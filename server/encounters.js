'use strict';
// Perfil Médico de consultório (dentro do BOUT Health): recepção faz o check-in (chegada), o médico abre o encontro a
// partir da fila (início), registra a consulta com salvamento automático protegido e conclui uma vez só (encerramento,
// sessão para a cobrança e retorno). A fila e o indicador de espera (mediana da chegada ao início) não têm conteúdo
// clínico. Importação de agenda com conferência por dia (o que veio no arquivo × o que está na agenda).
const D = require('./db');
const { fail, readJson, ipOf, V } = require('./http');
const { can, need } = require('./access');
const audit = require('./audit');
const HC = require('./health-clinical');

const TZ = -3 * 36e5;
const today = () => new Date(Date.now() + TZ).toISOString().slice(0, 10);
const localDay = iso => new Date(Date.parse(iso) + TZ).toISOString().slice(0, 10);
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const LOG = (ctx, req, action, entity, id, changes) => audit.log({ companyId: ctx.company.id, userId: ctx.user.id, action, entity, entityId: id, changes, ip: ipOf(req) });
const qs = req => new URL(req.url, 'http://x').searchParams;
const MODALITY = { in_person: 'Presencial', telehealth: 'Teleconsulta', home: 'Domiciliar' };
const STATUS = { waiting: 'Aguardando', in_progress: 'Em atendimento', done: 'Concluído', canceled: 'Cancelado' };
const mins = (a, b) => Math.max(0, Math.round((Date.parse(b) - Date.parse(a)) / 6e4));
const median = a => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2 * 10) / 10; };
const mineProfs = ctx => D.all('SELECT h.id, h.resource_id FROM hlt_professionals h JOIN sch_resources r ON r.id=h.resource_id WHERE h.company_id=? AND r.user_id=? AND h.archived_at IS NULL', ctx.company.id, ctx.user.id);
const getEnc = (ctx, id) => { const e = D.get('SELECT * FROM hlt_encounters WHERE id=? AND company_id=?', id, ctx.company.id); if (!e) fail(404, 'Atendimento não encontrado'); return e; };
// só o médico do atendimento (ou quem tem visão geral do prontuário) abre e conclui
function ownEnc(ctx, e) {
  need(ctx, 'health.clinical');
  if (!can(ctx, 'health.clinical_all') && !mineProfs(ctx).some(m => m.id === e.professional_id)) fail(403, 'Este atendimento é de outro profissional');
}
const ENC_SELECT = `SELECT e.*, c.name AS patient, r.name AS professional, a.starts_at AS scheduled_at, u.name AS unit
  FROM hlt_encounters e JOIN hlt_patients p ON p.id=e.patient_id JOIN customers c ON c.id=p.customer_id JOIN hlt_professionals h ON h.id=e.professional_id JOIN sch_resources r ON r.id=h.resource_id
  LEFT JOIN sch_appointments a ON a.id=e.appointment_id LEFT JOIN units u ON u.id=e.unit_id`;
// visão administrativa (sem conteúdo clínico): serve para recepção, financeiro e fila
const encOut = e => ({ id: e.id, patient_id: e.patient_id, patient: e.patient, professional_id: e.professional_id, professional: e.professional, appointment_id: e.appointment_id, scheduled_at: e.scheduled_at,
  unit_id: e.unit_id, unit: e.unit, modality: e.modality, modality_label: MODALITY[e.modality], status: e.status, status_label: STATUS[e.status], arrived_at: e.arrived_at, started_at: e.started_at, ended_at: e.ended_at,
  wait_min: e.started_at ? mins(e.arrived_at, e.started_at) : e.status === 'waiting' ? mins(e.arrived_at, new Date().toISOString()) : null, has_record: !!e.record_id, return_id: e.return_id, session_id: e.session_id });

/* ---------- indicador: mediana de minutos da chegada ao início ---------- */
function waitStats(ctx, from, to, unit, profIds) {
  const ph = a => a.map(() => '?').join(',');
  const rows = D.all(`${ENC_SELECT} WHERE e.company_id=? AND e.status IN ('in_progress','done') AND e.started_at IS NOT NULL AND date(e.arrived_at,'-3 hours') BETWEEN ? AND ?
    ${unit ? 'AND e.unit_id=?' : ''}${profIds ? ` AND e.professional_id IN (${ph(profIds) || "''"})` : ''} ORDER BY e.arrived_at DESC LIMIT 2000`, ctx.company.id, from, to, ...(unit ? [unit] : []), ...(profIds || [])).map(encOut);
  return { from, to, unit, count: rows.length, median_min: median(rows.map(r => r.wait_min)), rows };
}

function register(on) {
  /* ----- recepção: check-in e fila ----- */
  on('POST', '/health/encounters/checkin', async (ctx, req) => {
    need(ctx, 'health.manage'); const b = await readJson(req), cid = ctx.company.id, H = require('./health');
    let appt = null, patientId, profId;
    if (b.appointment_id) {
      appt = D.get('SELECT * FROM sch_appointments WHERE id=? AND company_id=?', b.appointment_id, cid); if (!appt) fail(404, 'Agendamento não encontrado');
      if (appt.status === 'canceled') fail(409, 'Agendamento cancelado'); if (!appt.customer_id) fail(400, 'O agendamento está sem paciente');
      patientId = H.ensurePatient(ctx, appt.customer_id); profId = H.profByResource(ctx, appt.resource_id);
    } else {
      const p = D.get('SELECT id FROM hlt_patients WHERE id=? AND company_id=? AND archived_at IS NULL', b.patient_id, cid); if (!p) fail(400, 'Escolha o paciente');
      const h = D.get('SELECT id FROM hlt_professionals WHERE id=? AND company_id=? AND archived_at IS NULL', b.professional_id, cid); if (!h) fail(400, 'Escolha o profissional');
      patientId = p.id; profId = h.id;
    }
    const unit = b.unit_id ? (D.get('SELECT id FROM units WHERE id=? AND company_id=?', b.unit_id, cid) || fail(400, 'Unidade inválida')).id : appt ? appt.unit_id : null;
    const modality = V.oneOf(b.modality, Object.keys(MODALITY), 'Modalidade', 'in_person'), id = D.uuid(), t = D.now();
    try {
      D.run('INSERT INTO hlt_encounters (id, company_id, patient_id, professional_id, appointment_id, unit_id, modality, arrived_at, arrived_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
        id, cid, patientId, profId, appt ? appt.id : null, unit, modality, t, ctx.user.id, t, t);
    } catch (e) { if (/UNIQUE/.test(e.message)) fail(409, 'A chegada deste agendamento já foi registrada'); throw e; }
    LOG(ctx, req, 'checkin', 'hlt_encounter', id, { paciente: patientId, agendamento: appt ? appt.id : null });
    return encOut(D.get(`${ENC_SELECT} WHERE e.id=?`, id));
  });
  on('GET', '/health/encounters', (ctx, req) => {
    need(ctx, 'health.view'); const q = qs(req), date = V.date(q.get('date'), 'Data') || today(), cid = ctx.company.id;
    const mine = !can(ctx, 'health.clinical_all') && can(ctx, 'health.clinical') ? mineProfs(ctx).map(m => m.id) : null, ph = a => a.map(() => '?').join(',') || "''";
    const rows = D.all(`${ENC_SELECT} WHERE e.company_id=? AND e.status<>'canceled' AND (date(e.arrived_at,'-3 hours')=? OR e.status IN ('waiting','in_progress'))${mine && mine.length ? ` AND e.professional_id IN (${ph(mine)})` : ''}
      ORDER BY CASE e.status WHEN 'in_progress' THEN 0 WHEN 'waiting' THEN 1 ELSE 2 END, e.arrived_at LIMIT 300`, cid, date, ...(mine && mine.length ? mine : [])).map(encOut);
    // agenda do dia ainda sem chegada (para o check-in)
    const pending = can(ctx, 'health.manage') ? D.all(`SELECT a.id, a.starts_at, a.title, c.name AS patient, r.name AS professional, a.unit_id FROM sch_appointments a JOIN sch_resources r ON r.id=a.resource_id JOIN customers c ON c.id=a.customer_id
        WHERE a.company_id=? AND a.status IN ('scheduled','confirmed') AND substr(a.starts_at,1,10)=? AND r.kind='professional'
          AND NOT EXISTS (SELECT 1 FROM hlt_encounters e WHERE e.appointment_id=a.id AND e.status<>'canceled') ORDER BY a.starts_at LIMIT 200`, cid, date) : null;
    return { date, modalities: MODALITY, rows, pending, scope: mine && mine.length ? 'mine' : 'all' };
  });
  on('GET', '/health/encounters/:id', (ctx, req, P) => { need(ctx, 'health.view'); const e = getEnc(ctx, P.id); return encOut(D.get(`${ENC_SELECT} WHERE e.id=?`, e.id)); });
  on('POST', '/health/encounters/:id/cancel', async (ctx, req, P) => {
    need(ctx, 'health.manage'); const e = getEnc(ctx, P.id); if (e.status !== 'waiting') fail(409, 'Só chegadas ainda não atendidas podem ser canceladas');
    const reason = V.str((await readJson(req)).reason, { name: 'Motivo', required: true, max: 300 });
    D.run("UPDATE hlt_encounters SET status='canceled', cancel_reason=?, updated_at=? WHERE id=? AND status='waiting'", reason, D.now(), e.id);
    LOG(ctx, req, 'cancel', 'hlt_encounter', e.id, { motivo: reason }); return { ok: true };
  });

  /* ----- médico: abrir, registrar (rascunho protegido) e concluir uma vez ----- */
  on('POST', '/health/encounters/:id/start', (ctx, req, P) => {
    const e = getEnc(ctx, P.id); ownEnc(ctx, e);
    if (e.status === 'in_progress' && e.started_by === ctx.user.id) return { ...encOut(D.get(`${ENC_SELECT} WHERE e.id=?`, e.id)), record_id: e.record_id };
    if (e.status !== 'waiting') fail(409, e.status === 'done' ? 'Atendimento já concluído' : e.status === 'canceled' ? 'Chegada cancelada' : 'Atendimento já aberto por outro usuário');
    const t = D.now(), rid = D.uuid();
    D.tx(() => {
      if (D.get('SELECT status FROM hlt_encounters WHERE id=?', e.id).status !== 'waiting') fail(409, 'Atendimento já aberto');
      const seq = (D.get('SELECT max(seq) s FROM hlt_records WHERE patient_id=?', e.patient_id).s || 0) + 1;
      D.run("INSERT INTO hlt_records (id, company_id, patient_id, professional_id, date, status, content_enc, created_by, created_at, updated_at, kind, seq, encounter_id) VALUES (?,?,?,?,?,'draft',?,?,?,?,'evolution',?,?)",
        rid, ctx.company.id, e.patient_id, e.professional_id, today(), HC.enc({}, 'record:' + rid), ctx.user.id, t, t, seq, e.id);
      const r = D.run("UPDATE hlt_encounters SET status='in_progress', started_at=?, started_by=?, record_id=?, updated_at=? WHERE id=? AND status='waiting'", t, ctx.user.id, rid, t, e.id);
      if (!r.changes) fail(409, 'Atendimento já aberto');
    });
    LOG(ctx, req, 'start', 'hlt_encounter', e.id, { espera_min: mins(e.arrived_at, t) });
    return { ...encOut(D.get(`${ENC_SELECT} WHERE e.id=?`, e.id)), record_id: rid };
  });
  // rascunho do atendimento: só quem está atendendo lê (recuperação protegida depois de queda ou recarga)
  on('GET', '/health/encounters/:id/record', (ctx, req, P) => {
    const e = getEnc(ctx, P.id); ownEnc(ctx, e); HC.chartAccess(ctx, e.patient_id); if (!e.record_id) fail(409, 'Abra o atendimento primeiro');
    const x = D.get('SELECT * FROM hlt_records WHERE id=?', e.record_id);
    if (x.status === 'draft' && x.created_by !== ctx.user.id) fail(403, 'O rascunho é de quem está atendendo');
    return { record_id: x.id, status: x.status, rev: x.draft_rev, saved_at: x.updated_at, content: HC.dec(x.content_enc, 'record:' + x.id) || {}, fields: HC.FIELDS };
  });
  on('POST', '/health/encounters/:id/finish', async (ctx, req, P) => {
    const e = getEnc(ctx, P.id); ownEnc(ctx, e); const b = await readJson(req), cid = ctx.company.id;
    if (e.status === 'done') return { ok: true, already: true, record_id: e.record_id, session_id: e.session_id, return_id: e.return_id };
    if (e.status !== 'in_progress') fail(409, 'Abra o atendimento antes de concluir');
    const x = D.get('SELECT * FROM hlt_records WHERE id=?', e.record_id);
    if (x.created_by !== ctx.user.id) fail(403, 'Só quem está atendendo conclui o registro');
    if (b.rev !== undefined && b.rev !== null && Number(b.rev) !== x.draft_rev) fail(409, 'O rascunho mudou em outro lugar. Confira antes de concluir.');
    const content = HC.readRecord(Object.keys(b).some(k => HC.FIELDS.some(([f]) => f === k)) ? b : (HC.dec(x.content_enc, 'record:' + x.id) || {}));
    const ret = b.return_days ? (() => { const n = Number(b.return_days); if (!Number.isInteger(n) || n < 1 || n > 730) fail(400, 'Retorno entre 1 e 730 dias'); return n; })() : null;
    const t = D.now(), appt = e.appointment_id ? D.get('SELECT * FROM sch_appointments WHERE id=?', e.appointment_id) : null;
    const pat = D.get('SELECT session_price_cents FROM hlt_patients WHERE id=?', e.patient_id), prof = D.get('SELECT * FROM hlt_professionals WHERE id=?', e.professional_id);
    let out;
    D.tx(() => {
      const r = D.run("UPDATE hlt_encounters SET status='done', ended_at=?, ended_by=?, updated_at=? WHERE id=? AND status='in_progress'", t, ctx.user.id, t, e.id);
      if (!r.changes) { const z = D.get('SELECT * FROM hlt_encounters WHERE id=?', e.id); out = { ok: true, already: true, record_id: z.record_id, session_id: z.session_id, return_id: z.return_id }; return; }
      D.run('UPDATE hlt_records SET content_enc=?, draft_rev=draft_rev+1, updated_at=? WHERE id=?', HC.enc(content, 'record:' + x.id), t, x.id);
      HC.sign(ctx, { id: x.id, patient_id: e.patient_id, date: x.date, professional_id: e.professional_id }, content);
      // sessão realizada (base da cobrança e do repasse); o agendamento vira atendido
      let sid = D.get('SELECT id FROM hlt_sessions WHERE appointment_id=? AND canceled_at IS NULL', e.appointment_id || '__')?.id;
      if (!sid) { sid = D.uuid(); const price = appt && appt.price_cents !== null ? appt.price_cents : pat.session_price_cents || 0;
        D.run("INSERT INTO hlt_sessions (id, company_id, patient_id, professional_id, appointment_id, date, status, price_cents, repasse_cents, created_by, created_at) VALUES (?,?,?,?,?,?,'attended',?,?,?,?)",
          sid, cid, e.patient_id, e.professional_id, e.appointment_id, x.date, price, Math.round(price * (prof.repasse_bp || 0) / 10000), ctx.user.id, t); }
      D.run('UPDATE hlt_records SET session_id=? WHERE id=? AND session_id IS NULL', sid, x.id);
      if (appt && ['scheduled', 'confirmed'].includes(appt.status)) D.run("UPDATE sch_appointments SET status='done', updated_at=? WHERE id=?", t, appt.id);
      let rid = null;
      if (ret) { rid = D.uuid(); D.run('INSERT INTO hlt_returns (id, company_id, patient_id, professional_id, due_date, reason, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)', rid, cid, e.patient_id, e.professional_id, addDays(today(), ret), V.str(b.return_reason, { name: 'Motivo do retorno', max: 200 }) || `Retorno de ${ret} dias`, ctx.user.id, t, t); }
      D.run('UPDATE hlt_encounters SET session_id=?, return_id=? WHERE id=?', sid, rid, e.id);
      out = { ok: true, already: false, record_id: x.id, session_id: sid, return_id: rid };
    });
    if (!out.already) LOG(ctx, req, 'finish', 'hlt_encounter', e.id, { retorno_dias: ret, duracao_min: mins(e.started_at, t) });
    return out;
  });

  /* ----- indicador de espera ----- */
  on('GET', '/health/wait', (ctx, req) => {
    need(ctx, 'health.view'); const q = qs(req), to = V.date(q.get('to'), 'Até') || today(), from = V.date(q.get('from'), 'De') || to.slice(0, 8) + '01';
    if (from > to) fail(400, 'Período inválido'); if (Date.parse(to) - Date.parse(from) > 370 * 864e5) fail(400, 'Período muito longo (máximo de um ano)');
    const unit = q.get('unit') ? (D.get('SELECT id FROM units WHERE id=? AND company_id=?', q.get('unit'), ctx.company.id) || fail(400, 'Unidade inválida')).id : null;
    const mine = !can(ctx, 'health.clinical_all') && can(ctx, 'health.clinical') ? mineProfs(ctx).map(m => m.id) : null;
    return waitStats(ctx, from, to, unit, mine && mine.length ? mine : null);
  });

  /* ----- importação de agenda com conferência por dia ----- */
  const findCustomer = (cid, name, phone, uid) => {
    const digits = String(phone || '').replace(/\D/g, '');
    let c = digits.length >= 10 ? D.get("SELECT id FROM customers WHERE company_id=? AND archived_at IS NULL AND replace(replace(replace(replace(replace(phone,' ',''),'-',''),'(',''),')',''),'+','') LIKE ?", cid, '%' + digits.slice(-10)) : null;
    if (!c) c = D.get('SELECT id FROM customers WHERE company_id=? AND archived_at IS NULL AND lower(name)=lower(?)', cid, name);
    if (c) return c.id;
    const id = D.uuid(), t = D.now(); D.run('INSERT INTO customers (id, company_id, name, phone, owner_user_id, created_at, updated_at) VALUES (?,?,?,?,?,?,?)', id, cid, name, phone || null, uid, t, t); return id;
  };
  function importRow(ctx, batchId, line, x, rowId) {
    const cid = ctx.company.id, Sch = require('./schedule'), t = D.now(), ref = V.str(x.external_ref, { name: 'Referência', max: 120 }) || null;
    const data = JSON.stringify(x).slice(0, 4000);
    try {
      return D.tx(() => {
        if (ref && D.get("SELECT 1 FROM sch_import_rows WHERE company_id=? AND external_ref=? AND status='imported'", cid, ref)) {
          if (!rowId) D.run("INSERT INTO sch_import_rows (id, company_id, batch_id, line, external_ref, date, time, data_json, status, error, updated_at) VALUES (?,?,?,?,?,?,?,?,'skipped','Já importado antes',?)", D.uuid(), cid, batchId, line, null, x.date || null, x.time || null, data, t);
          return 'skipped';
        }
        const name = V.str(x.patient_name, { name: 'Paciente', required: true, max: 120 }), profName = V.str(x.professional, { name: 'Profissional', required: true, max: 120 });
        const res = D.get("SELECT id FROM sch_resources WHERE company_id=? AND kind='professional' AND archived_at IS NULL AND lower(name)=lower(?)", cid, profName); if (!res) fail(400, `Profissional "${profName}" não existe na agenda`);
        const cust = findCustomer(cid, name, V.str(x.phone, { name: 'Telefone', max: 30 }), ctx.user.id);
        const o = Sch.readAppt(ctx, { resource_id: res.id, date: x.date, time: x.time, duration_min: x.duration_min || 30, customer_id: cust, title: V.str(x.title, { name: 'Título', max: 160 }) || 'Consulta', price_cents: x.price_cents ?? null });
        let aid; try { aid = Sch.insertAppt(cid, o, { created_by: ctx.user.id }); } catch (e) { if (/sch_conflict/.test(e.message)) fail(409, 'Horário já ocupado na agenda'); throw e; }
        if (rowId) D.run("UPDATE sch_import_rows SET external_ref=?, date=?, time=?, data_json=?, status='imported', error=NULL, appointment_id=?, updated_at=? WHERE id=?", ref, x.date, x.time, data, aid, t, rowId);
        else D.run("INSERT INTO sch_import_rows (id, company_id, batch_id, line, external_ref, date, time, data_json, status, appointment_id, updated_at) VALUES (?,?,?,?,?,?,?,?,'imported',?,?)", D.uuid(), cid, batchId, line, ref, x.date, x.time, data, aid, t);
        return 'imported';
      });
    } catch (e) {
      if (!e.status) throw e;
      const err = e.message.slice(0, 300);
      if (rowId) D.run("UPDATE sch_import_rows SET data_json=?, date=?, time=?, status='error', error=?, updated_at=? WHERE id=?", data, x.date || null, x.time || null, err, t, rowId);
      else D.run("INSERT INTO sch_import_rows (id, company_id, batch_id, line, external_ref, date, time, data_json, status, error, updated_at) VALUES (?,?,?,?,?,?,?,?,'error',?,?)", D.uuid(), cid, batchId, line, ref, /^\d{4}-\d{2}-\d{2}$/.test(x.date || '') ? x.date : null, x.time || null, data, err, t);
      return 'error';
    }
  }
  on('POST', '/schedule/import', async (ctx, req) => {
    need(ctx, 'schedule.manage'); require('./schedule').ensureSetup(ctx);
    const b = await readJson(req, 10e6), rows = Array.isArray(b.rows) ? b.rows.slice(0, 5000) : []; if (!rows.length) fail(400, 'Envie as linhas da agenda');
    const id = D.uuid(); D.run('INSERT INTO sch_import_batches (id, company_id, source_name, rows_total, created_by, created_at) VALUES (?,?,?,?,?,?)', id, ctx.company.id, V.str(b.source_name, { name: 'Origem', max: 80 }), rows.length, ctx.user.id, D.now());
    const n = { imported: 0, skipped: 0, error: 0 }; rows.forEach((x, i) => { n[importRow(ctx, id, i + 1, x || {})]++; });
    LOG(ctx, req, 'import', 'sch_import', id, n); return { id, ...n };
  });
  // Conferência por dia: linhas do arquivo × importadas × presentes hoje na agenda (não canceladas)
  on('GET', '/schedule/import/:id/check', (ctx, req, P) => {
    need(ctx, 'schedule.view'); const bt = D.get('SELECT * FROM sch_import_batches WHERE id=? AND company_id=?', P.id, ctx.company.id); if (!bt) fail(404, 'Importação não encontrada');
    const rows = D.all('SELECT r.*, a.status AS appt_status, a.starts_at FROM sch_import_rows r LEFT JOIN sch_appointments a ON a.id=r.appointment_id WHERE r.batch_id=? ORDER BY r.date, r.time, r.line', bt.id);
    const days = new Map();
    for (const r of rows) { const k = r.date || 'sem data', d = days.get(k) || { date: r.date, in_file: 0, imported: 0, skipped: 0, errors: 0, in_agenda: 0 }; d.in_file++;
      if (r.status === 'imported') { d.imported++; if (r.appt_status && r.appt_status !== 'canceled') d.in_agenda++; } else if (r.status === 'skipped') d.skipped++; else d.errors++; days.set(k, d); }
    const list = [...days.values()].map(d => ({ ...d, ok: d.errors === 0 && d.in_agenda === d.imported }));
    return { id: bt.id, source_name: bt.source_name, created_at: bt.created_at, rows_total: bt.rows_total, days: list, ok: list.every(d => d.ok),
      problems: rows.filter(r => r.status === 'error' || (r.status === 'imported' && (!r.appt_status || r.appt_status === 'canceled'))).map(r => ({ id: r.id, line: r.line, date: r.date, time: r.time, error: r.error || 'Agendamento removido da agenda depois da importação', data: JSON.parse(r.data_json) })) };
  });
  on('GET', '/schedule/imports', ctx => { need(ctx, 'schedule.view'); return { rows: D.all("SELECT b.*, (SELECT count(*) FROM sch_import_rows r WHERE r.batch_id=b.id AND r.status='error') AS errors FROM sch_import_batches b WHERE b.company_id=? ORDER BY b.created_at DESC LIMIT 30", ctx.company.id) }; });
  on('POST', '/schedule/import/:id/rows/:row/retry', async (ctx, req, P) => {
    need(ctx, 'schedule.manage'); const r = D.get('SELECT r.* FROM sch_import_rows r JOIN sch_import_batches b ON b.id=r.batch_id WHERE r.id=? AND r.batch_id=? AND b.company_id=?', P.row, P.id, ctx.company.id);
    if (!r) fail(404, 'Linha não encontrada'); if (r.status === 'imported') return { status: 'imported', already: true };
    const b = await readJson(req), st = importRow(ctx, P.id, r.line, { ...JSON.parse(r.data_json), ...(b.row || {}) }, r.id);
    const row = D.get('SELECT status, error FROM sch_import_rows WHERE id=?', r.id);
    LOG(ctx, req, 'import_retry', 'sch_import', P.id, { linha: r.line, resultado: st }); return row;
  });
}

module.exports = { register, MODALITY, STATUS, median };
