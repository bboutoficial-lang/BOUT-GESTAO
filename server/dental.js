'use strict';
// Perfil Dentista (dentro do BOUT Health): odontograma por dente (numeração FDI), dentição e face; plano de
// tratamento com orçamento versionado; aceite por item amarrado à versão; agendamento só dos itens aprovados;
// execução que trata o achado do dente; exportação com manifesto, contagens e somas de verificação, validável antes
// de migrar; indicador valor aprovado ÷ valor proposto na mesma safra de orçamentos.
// Dentista (health.clinical) altera odontograma e plano; recepção (health.manage) registra o aceite do paciente e agenda.
const crypto = require('crypto');
const D = require('./db');
const { fail, readJson, ipOf, V } = require('./http');
const { can, need } = require('./access');
const audit = require('./audit');
const HC = require('./health-clinical');

const TZ = -3 * 36e5;
const today = () => new Date(Date.now() + TZ).toISOString().slice(0, 10);
const LOG = (ctx, req, action, entity, id, changes) => audit.log({ companyId: ctx.company.id, userId: ctx.user.id, action, entity, entityId: id, changes, ip: ipOf(req) });
const qs = req => new URL(req.url, 'http://x').searchParams;
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const FACES = { O: 'Oclusal/incisal', M: 'Mesial', D: 'Distal', V: 'Vestibular', L: 'Lingual/palatina' };
const CONDITIONS = { caries: 'Cárie', restoration: 'Restauração', fracture: 'Fratura', missing: 'Ausente', endo: 'Tratamento de canal', crown: 'Coroa', implant: 'Implante', extraction: 'Extração indicada', sealant: 'Selante', other: 'Outro' };
const ITEM_STATUS = { proposed: 'Proposto', approved: 'Aprovado · a agendar', declined: 'Não aprovado', scheduled: 'Agendado', done: 'Concluído', canceled: 'Cancelado' };
const validTooth = n => (n >= 11 && n <= 18) || (n >= 21 && n <= 28) || (n >= 31 && n <= 38) || (n >= 41 && n <= 48) || (n >= 51 && n <= 55) || (n >= 61 && n <= 65) || (n >= 71 && n <= 75) || (n >= 81 && n <= 85);
const readTooth = (v, required = true) => { if ((v === null || v === undefined || v === '') && !required) return null; const n = Number(v); if (!Number.isInteger(n) || !validTooth(n)) fail(400, 'Dente inválido (numeração FDI: 11–48 permanentes, 51–85 decíduos)'); return n; };
const readFace = v => (v === null || v === undefined || v === '' ? null : V.oneOf(String(v).toUpperCase(), Object.keys(FACES), 'Face'));
const money = v => { const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > 1e10) fail(400, 'Valor inválido'); return n; };
const getPatient = (ctx, id) => { const p = D.get('SELECT p.*, c.name, c.document FROM hlt_patients p JOIN customers c ON c.id=p.customer_id WHERE p.id=? AND p.company_id=?', id, ctx.company.id); if (!p) fail(404, 'Paciente não encontrado'); return p; };
const getPlan = (ctx, id) => { const p = D.get('SELECT * FROM dnt_plans WHERE id=? AND company_id=?', id, ctx.company.id); if (!p) fail(404, 'Plano de tratamento não encontrado'); return p; };
const curVersion = plan => D.get('SELECT * FROM dnt_plan_versions WHERE plan_id=? AND version=?', plan.id, plan.current_version);

function readItems(ctx, patientId, list) {
  if (!Array.isArray(list) || !list.length) fail(400, 'Inclua ao menos um procedimento');
  if (list.length > 80) fail(400, 'No máximo 80 procedimentos por orçamento');
  return list.map((x, i) => {
    const f = x.finding_id ? D.get('SELECT * FROM dnt_findings WHERE id=? AND company_id=? AND patient_id=? AND archived_at IS NULL', x.finding_id, ctx.company.id, patientId) : null;
    if (x.finding_id && !f) fail(400, `Achado inválido no item ${i + 1}`);
    return { finding_id: f ? f.id : null, tooth: f ? f.tooth : readTooth(x.tooth, false), face: f ? f.face : readFace(x.face),
      procedure: V.str(x.procedure, { name: `Procedimento do item ${i + 1}`, required: true, max: 160 }), price_cents: money(x.price_cents ?? 0), sort: i };
  });
}
function insertItems(ctx, plan, versionId, items) {
  const t = D.now();
  for (const it of items) D.run('INSERT INTO dnt_plan_items (id, company_id, plan_id, version_id, patient_id, finding_id, tooth, face, procedure, price_cents, sort, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
    D.uuid(), ctx.company.id, plan.id, versionId, plan.patient_id, it.finding_id, it.tooth, it.face, it.procedure, it.price_cents, it.sort, t, t);
  D.run('UPDATE dnt_plan_versions SET total_cents=? WHERE id=?', items.reduce((a, x) => a + x.price_cents, 0), versionId);
}
function planOut(plan) {
  const versions = D.all('SELECT * FROM dnt_plan_versions WHERE plan_id=? ORDER BY version DESC', plan.id).map(v => ({ ...v,
    items: D.all('SELECT * FROM dnt_plan_items WHERE version_id=? ORDER BY sort', v.id).map(i => ({ ...i, status_label: ITEM_STATUS[i.status] })) }));
  const prof = plan.professional_id ? D.get('SELECT r.name FROM hlt_professionals h JOIN sch_resources r ON r.id=h.resource_id WHERE h.id=?', plan.professional_id) : null;
  return { ...plan, professional: prof ? prof.name : null, current: versions.find(v => v.version === plan.current_version), versions };
}

/* ---------- indicador: valor aprovado ÷ valor proposto na mesma safra ---------- */
// Safra = orçamentos enviados no período (data de envio da versão vigente). Aprovado = itens dessas versões aprovados,
// agendados ou concluídos. Sem orçamento enviado no período: pct nulo ("sem base no período").
function approval(ctx, from, to, unit) {
  const rows = D.all(`SELECT p.id, p.title, p.patient_id, c.name AS patient, v.version, date(v.sent_at,'-3 hours') AS sent_on, v.total_cents AS proposed_cents,
      (SELECT COALESCE(sum(price_cents),0) FROM dnt_plan_items i WHERE i.version_id=v.id AND i.status IN ('approved','scheduled','done')) AS approved_cents,
      (SELECT count(*) FROM dnt_plan_items i WHERE i.version_id=v.id AND i.status='proposed') AS undecided
    FROM dnt_plans p JOIN dnt_plan_versions v ON v.plan_id=p.id AND v.version=p.current_version JOIN hlt_patients hp ON hp.id=p.patient_id JOIN customers c ON c.id=hp.customer_id
    WHERE p.company_id=? AND p.status<>'canceled' AND v.sent_at IS NOT NULL AND date(v.sent_at,'-3 hours') BETWEEN ? AND ? ${unit ? 'AND p.unit_id=?' : ''} ORDER BY v.sent_at DESC`, ctx.company.id, from, to, ...(unit ? [unit] : []));
  const proposed = rows.reduce((a, r) => a + r.proposed_cents, 0), approved = rows.reduce((a, r) => a + r.approved_cents, 0);
  return { from, to, unit, plans: rows.length, proposed_cents: proposed, approved_cents: approved, pct: proposed ? Math.round(approved / proposed * 1000) / 10 : null, rows };
}

/* ---------- exportação com manifesto ---------- */
function exportData(ctx, p) {
  const cid = ctx.company.id, uname = id => (D.get('SELECT name FROM users WHERE id=?', id) || {}).name || null;
  const findings = D.all('SELECT * FROM dnt_findings WHERE company_id=? AND patient_id=? AND archived_at IS NULL ORDER BY tooth, face', cid, p.id).map(f => ({ id: f.id, tooth: f.tooth, dentition: f.dentition, face: f.face,
    condition: f.condition, condition_label: CONDITIONS[f.condition], notes: f.notes_enc ? (HC.dec(f.notes_enc, 'dnt_finding:' + f.id) || {}).text || null : null, status: f.status, author: uname(f.created_by), created_at: f.created_at }));
  const plans = D.all('SELECT * FROM dnt_plans WHERE company_id=? AND patient_id=? ORDER BY created_at', cid, p.id).map(pl => ({ id: pl.id, title: pl.title, status: pl.status, current_version: pl.current_version,
    versions: D.all('SELECT * FROM dnt_plan_versions WHERE plan_id=? ORDER BY version', pl.id).map(v => ({ version: v.version, total_cents: v.total_cents, sent_at: v.sent_at, decided_at: v.decided_at, signer_name: v.signer_name,
      items: D.all('SELECT * FROM dnt_plan_items WHERE version_id=? ORDER BY sort', v.id).map(i => ({ id: i.id, tooth: i.tooth, face: i.face, procedure: i.procedure, price_cents: i.price_cents, status: i.status, finding_id: i.finding_id, done_at: i.done_at })) })) }));
  const records = D.all("SELECT * FROM hlt_records WHERE company_id=? AND patient_id=? AND archived_at IS NULL AND status='signed' AND (private=0 OR created_by=?) ORDER BY date, COALESCE(seq,0), created_at", cid, p.id, ctx.user.id)
    .map(x => ({ id: x.id, date: x.date, kind: x.kind, signer_name: x.signer_name, signed_at: x.signed_at, content: HC.dec(x.content_enc, 'record:' + x.id) }));
  const attachments = D.all('SELECT * FROM hlt_clinical_photos WHERE company_id=? AND patient_id=? AND archived_at IS NULL AND (record_id IS NULL OR record_id NOT IN (SELECT id FROM hlt_records WHERE private=1 AND created_by<>?)) ORDER BY created_at', cid, p.id, ctx.user.id)
    .map(f => { const data = HC.dec(f.photo_enc, 'photo:' + f.id); return { id: f.id, record_id: f.record_id, kind: f.kind, taken_on: f.taken_on, sha256: sha(data || ''), data }; });
  return { patient: { id: p.id, name: p.name, birth_date: p.birth_date, document: p.document || null }, findings, plans, records, attachments };
}
function countsOf(d) {
  const items = d.plans.flatMap(pl => pl.versions.flatMap(v => v.items));
  return { findings: d.findings.length, teeth: new Set(d.findings.map(f => f.tooth)).size, faces: d.findings.filter(f => f.face).length, plans: d.plans.length,
    versions: d.plans.reduce((a, pl) => a + pl.versions.length, 0), items: items.length, procedures_done: items.filter(i => i.status === 'done').length, records: d.records.length, attachments: d.attachments.length };
}
const digest = d => sha(JSON.stringify({ patient: d.patient, findings: d.findings, plans: d.plans, records: d.records, attachments: d.attachments.map(a => ({ ...a, data: undefined })) }));

function register(on) {
  /* ----- odontograma (dentista) ----- */
  on('GET', '/dental/patients/:id/odontogram', (ctx, req, P) => {
    const p = HC.chartAccess(ctx, P.id), cid = ctx.company.id, uname = id => (D.get('SELECT name FROM users WHERE id=?', id) || {}).name || null;
    const findings = D.all('SELECT * FROM dnt_findings WHERE company_id=? AND patient_id=? AND archived_at IS NULL ORDER BY tooth, face, created_at', cid, p.id).map(f => ({ id: f.id, tooth: f.tooth, dentition: f.dentition, face: f.face,
      condition: f.condition, status: f.status, notes: f.notes_enc ? (HC.dec(f.notes_enc, 'dnt_finding:' + f.id) || {}).text || null : null, author: uname(f.created_by), mine: f.created_by === ctx.user.id, created_at: f.created_at }));
    const items = D.all(`SELECT i.id, i.tooth, i.face, i.procedure, i.status, i.price_cents, i.finding_id, p.title AS plan, v.version FROM dnt_plan_items i JOIN dnt_plans p ON p.id=i.plan_id JOIN dnt_plan_versions v ON v.id=i.version_id
      WHERE i.company_id=? AND i.patient_id=? AND v.version=p.current_version AND p.status<>'canceled' ORDER BY i.tooth, i.sort`, cid, p.id);
    LOG(ctx, req, 'view', 'dnt_odontogram', p.id);
    return { patient: { id: p.id, name: p.name }, faces: FACES, conditions: CONDITIONS, findings, items, today: today() };
  });
  on('POST', '/dental/patients/:id/findings', async (ctx, req, P) => {
    const p = HC.chartAccess(ctx, P.id), b = await readJson(req), cid = ctx.company.id; HC.needConsent(ctx, p);
    const tooth = readTooth(b.tooth), condition = V.oneOf(b.condition, Object.keys(CONDITIONS), 'Condição');
    const faces = Array.isArray(b.faces) && b.faces.length ? [...new Set(b.faces.map(readFace))] : [readFace(b.face)];
    const notes = V.str(b.notes, { name: 'Observação', max: 2000 }), t = D.now(), ids = [];
    D.tx(() => { for (const face of faces) {
      const id = D.uuid(); ids.push(id);
      D.run('INSERT INTO dnt_findings (id, company_id, patient_id, tooth, dentition, face, condition, notes_enc, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
        id, cid, p.id, tooth, tooth >= 51 ? 'deciduous' : 'permanent', face, condition, notes ? HC.enc({ text: notes }, 'dnt_finding:' + id) : null, ctx.user.id, t, t);
    } });
    LOG(ctx, req, 'create', 'dnt_finding', ids[0], { paciente: p.id, dente: tooth, faces: faces.join(',') || 'inteiro', condicao: condition }); return { ids };
  });
  on('POST', '/dental/findings/:id/archive', (ctx, req, P) => {
    need(ctx, 'health.clinical'); const f = D.get('SELECT * FROM dnt_findings WHERE id=? AND company_id=? AND archived_at IS NULL', P.id, ctx.company.id); if (!f) fail(404, 'Achado não encontrado');
    HC.chartAccess(ctx, f.patient_id); if (f.created_by !== ctx.user.id && !can(ctx, 'health.clinical_all')) fail(403, 'Só quem registrou o achado ou o gestor pode retirá-lo');
    if (D.get("SELECT 1 FROM dnt_plan_items WHERE finding_id=? AND status IN ('approved','scheduled','done')", f.id)) fail(409, 'Achado ligado a procedimento aprovado ou concluído não pode ser retirado');
    D.run('UPDATE dnt_findings SET archived_at=?, updated_at=? WHERE id=?', D.now(), D.now(), f.id); LOG(ctx, req, 'archive', 'dnt_finding', f.id, { paciente: f.patient_id }); return { ok: true };
  });

  /* ----- planos de tratamento e orçamento versionado ----- */
  on('GET', '/dental/patients/:id/plans', (ctx, req, P) => {
    need(ctx, 'health.view'); const p = getPatient(ctx, P.id);
    return { conditions: CONDITIONS, faces: FACES, statuses: ITEM_STATUS, rows: D.all("SELECT * FROM dnt_plans WHERE company_id=? AND patient_id=? ORDER BY status='canceled', created_at DESC", ctx.company.id, p.id).map(planOut) };
  });
  on('GET', '/dental/plans/:id', (ctx, req, P) => { need(ctx, 'health.view'); const pl = getPlan(ctx, P.id), p = getPatient(ctx, pl.patient_id); return { ...planOut(pl), patient: { id: p.id, name: p.name }, statuses: ITEM_STATUS, faces: FACES }; });
  on('POST', '/dental/patients/:id/plans', async (ctx, req, P) => {
    const p = HC.chartAccess(ctx, P.id), b = await readJson(req), cid = ctx.company.id;
    const title = V.str(b.title, { name: 'Título do plano', required: true, max: 120 }), items = readItems(ctx, p.id, b.items);
    const unit = b.unit_id ? (D.get('SELECT id FROM units WHERE id=? AND company_id=?', b.unit_id, cid) || fail(400, 'Unidade inválida')).id : null;
    const mine = HC.myProfs(ctx), id = D.uuid(), vid = D.uuid(), t = D.now();
    D.tx(() => {
      D.run('INSERT INTO dnt_plans (id, company_id, patient_id, professional_id, unit_id, title, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)', id, cid, p.id, mine.length ? mine[0].id : null, unit, title, ctx.user.id, t, t);
      D.run('INSERT INTO dnt_plan_versions (id, company_id, plan_id, version, created_by, created_at) VALUES (?,?,?,?,?,?)', vid, cid, id, 1, ctx.user.id, t);
      insertItems(ctx, { id, patient_id: p.id }, vid, items);
    });
    LOG(ctx, req, 'create', 'dnt_plan', id, { paciente: p.id, itens: items.length, total: items.reduce((a, x) => a + x.price_cents, 0) }); return { id, version: 1 };
  });
  // Editar: rascunho muda a própria versão; orçamento já enviado gera a versão seguinte (a anterior fica no histórico)
  on('PUT', '/dental/plans/:id', async (ctx, req, P) => {
    need(ctx, 'health.clinical'); const pl = getPlan(ctx, P.id); HC.chartAccess(ctx, pl.patient_id);
    if (!['draft', 'sent'].includes(pl.status)) fail(409, 'Orçamento já decidido pelo paciente. Crie um novo plano para outros procedimentos.');
    const b = await readJson(req), title = V.str(b.title, { name: 'Título do plano', required: true, max: 120 }), items = readItems(ctx, pl.patient_id, b.items), cur = curVersion(pl);
    let version = pl.current_version;
    D.tx(() => {
      if (pl.status === 'draft') { D.run('DELETE FROM dnt_plan_items WHERE version_id=?', cur.id); insertItems(ctx, pl, cur.id, items); }
      else { version++; const vid = D.uuid(); D.run('INSERT INTO dnt_plan_versions (id, company_id, plan_id, version, created_by, created_at) VALUES (?,?,?,?,?,?)', vid, ctx.company.id, pl.id, version, ctx.user.id, D.now()); insertItems(ctx, pl, vid, items); }
      D.run("UPDATE dnt_plans SET title=?, current_version=?, status='draft', updated_at=? WHERE id=?", title, version, D.now(), pl.id);
    });
    LOG(ctx, req, 'update', 'dnt_plan', pl.id, { versao: version, itens: items.length }); return { ok: true, version };
  });
  on('POST', '/dental/plans/:id/send', (ctx, req, P) => {
    need(ctx, 'health.clinical'); const pl = getPlan(ctx, P.id); HC.chartAccess(ctx, pl.patient_id);
    if (pl.status !== 'draft') fail(409, pl.status === 'sent' ? 'Esta versão já foi apresentada ao paciente' : 'Orçamento já decidido');
    D.tx(() => { D.run('UPDATE dnt_plan_versions SET sent_at=? WHERE plan_id=? AND version=?', D.now(), pl.id, pl.current_version); D.run("UPDATE dnt_plans SET status='sent', updated_at=? WHERE id=?", D.now(), pl.id); });
    LOG(ctx, req, 'send', 'dnt_plan', pl.id, { versao: pl.current_version }); return { ok: true, version: pl.current_version };
  });
  // Aceite do paciente (presencial, registrado pela recepção ou pelo dentista): itens identificados pela versão
  on('POST', '/dental/plans/:id/accept', async (ctx, req, P) => {
    if (!can(ctx, 'health.manage')) need(ctx, 'health.clinical');
    const pl = getPlan(ctx, P.id), b = await readJson(req), version = Number(b.version);
    if (pl.status === 'decided') fail(409, 'O paciente já decidiu esta versão do orçamento');
    if (pl.status !== 'sent') fail(409, 'Apresente o orçamento ao paciente antes de registrar o aceite');
    if (version !== pl.current_version) fail(409, `O orçamento mudou: a versão vigente é a ${pl.current_version}. Mostre a versão atual ao paciente.`);
    const cur = curVersion(pl), all = D.all('SELECT id FROM dnt_plan_items WHERE version_id=?', cur.id).map(x => x.id);
    const ok = Array.isArray(b.approve) ? [...new Set(b.approve)] : []; if (ok.some(id => !all.includes(id))) fail(400, 'Item que não pertence a esta versão do orçamento');
    const signer = V.str(b.signer_name, { name: 'Nome de quem aceitou', required: true, min: 2, max: 120 }), t = D.now();
    D.tx(() => {
      const r = D.run("UPDATE dnt_plans SET status='decided', updated_at=? WHERE id=? AND status='sent'", t, pl.id); if (!r.changes) fail(409, 'O paciente já decidiu esta versão do orçamento');
      for (const id of all) D.run('UPDATE dnt_plan_items SET status=?, decided_at=?, updated_at=? WHERE id=?', ok.includes(id) ? 'approved' : 'declined', t, t, id);
      D.run('UPDATE dnt_plan_versions SET decided_at=?, signer_name=? WHERE id=?', t, signer, cur.id);
    });
    LOG(ctx, req, 'accept', 'dnt_plan', pl.id, { versao: version, aprovados: ok.length, de: all.length, assinou: signer }); return { approved: ok.length, declined: all.length - ok.length };
  });
  // Agenda os itens aprovados ainda sem horário (em sequência no dia escolhido); nenhum outro item entra na agenda
  on('POST', '/dental/plans/:id/schedule', async (ctx, req, P) => {
    need(ctx, 'health.manage'); need(ctx, 'schedule.manage'); const pl = getPlan(ctx, P.id), b = await readJson(req), p = getPatient(ctx, pl.patient_id);
    const Sch = require('./schedule'), items = D.all("SELECT * FROM dnt_plan_items WHERE plan_id=? AND version_id=(SELECT id FROM dnt_plan_versions WHERE plan_id=? AND version=?) AND status='approved' AND appointment_id IS NULL ORDER BY sort", pl.id, pl.id, pl.current_version);
    const only = Array.isArray(b.item_ids) && b.item_ids.length ? items.filter(i => b.item_ids.includes(i.id)) : items;
    if (Array.isArray(b.item_ids) && b.item_ids.length && only.length !== b.item_ids.length) fail(409, 'Só itens aprovados e ainda sem horário podem ser agendados');
    if (!only.length) fail(409, 'Nenhum procedimento aprovado aguardando horário');
    const dur = Number(b.duration_min) || 30; if (!(dur >= 5 && dur <= 480)) fail(400, 'Duração entre 5 e 480 minutos');
    const ids = [];
    D.tx(() => only.forEach((it, i) => {
      const [h, m] = String(b.time || '').split(':').map(Number); if (!(h >= 0 && h < 24 && m >= 0 && m < 60)) fail(400, 'Horário inválido');
      const min = h * 60 + m + i * dur, time = `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
      const o = Sch.readAppt(ctx, { resource_id: b.resource_id, date: b.date, time, duration_min: dur, customer_id: p.customer_id, price_cents: it.price_cents, title: `${it.procedure}${it.tooth ? ` · dente ${it.tooth}${it.face || ''}` : ''}`.slice(0, 160) });
      let aid; try { aid = Sch.insertAppt(ctx.company.id, o, { created_by: ctx.user.id }); } catch (e) { if (/sch_conflict/.test(e.message)) fail(409, `Horário ${time} ocupado. Nenhum procedimento foi agendado.`); throw e; }
      D.run("UPDATE dnt_plan_items SET status='scheduled', appointment_id=?, updated_at=? WHERE id=? AND status='approved'", aid, D.now(), it.id); ids.push(aid);
    }));
    LOG(ctx, req, 'schedule', 'dnt_plan', pl.id, { procedimentos: ids.length, data: b.date }); return { appointment_ids: ids };
  });
  // Conclui o procedimento: mantém o vínculo com o dente/face e marca o achado como tratado
  on('POST', '/dental/items/:id/done', (ctx, req, P) => {
    need(ctx, 'health.clinical'); const it = D.get('SELECT * FROM dnt_plan_items WHERE id=? AND company_id=?', P.id, ctx.company.id); if (!it) fail(404, 'Procedimento não encontrado');
    HC.chartAccess(ctx, it.patient_id);
    if (!['approved', 'scheduled'].includes(it.status)) fail(409, it.status === 'done' ? 'Procedimento já concluído' : 'Só procedimentos aprovados podem ser concluídos');
    const t = D.now();
    D.tx(() => {
      const r = D.run("UPDATE dnt_plan_items SET status='done', done_at=?, done_by=?, updated_at=? WHERE id=? AND status IN ('approved','scheduled')", t, ctx.user.id, t, it.id); if (!r.changes) fail(409, 'Procedimento já concluído');
      if (it.finding_id) D.run("UPDATE dnt_findings SET status='treated', treated_item_id=?, updated_at=? WHERE id=?", it.id, t, it.finding_id);
      if (it.appointment_id) D.run("UPDATE sch_appointments SET status='done', updated_at=? WHERE id=? AND status IN ('scheduled','confirmed')", t, it.appointment_id);
      const pl = D.get('SELECT * FROM dnt_plans WHERE id=?', it.plan_id);
      if (!D.get("SELECT 1 FROM dnt_plan_items WHERE version_id=? AND status IN ('approved','scheduled')", it.version_id)) D.run("UPDATE dnt_plans SET status='closed', updated_at=? WHERE id=? AND status='decided'", t, pl.id);
    });
    LOG(ctx, req, 'done', 'dnt_item', it.id, { dente: it.tooth, face: it.face, procedimento: it.procedure }); return { ok: true };
  });
  on('POST', '/dental/plans/:id/cancel', async (ctx, req, P) => {
    need(ctx, 'health.clinical'); const pl = getPlan(ctx, P.id); HC.chartAccess(ctx, pl.patient_id);
    if (D.get("SELECT 1 FROM dnt_plan_items WHERE plan_id=? AND status IN ('scheduled','done')", pl.id)) fail(409, 'Plano com procedimentos agendados ou concluídos não pode ser cancelado');
    const reason = V.str((await readJson(req)).reason, { name: 'Motivo', required: true, max: 300 });
    D.run("UPDATE dnt_plans SET status='canceled', updated_at=? WHERE id=?", D.now(), pl.id); LOG(ctx, req, 'cancel', 'dnt_plan', pl.id, { motivo: reason }); return { ok: true };
  });

  /* ----- Painel Hoje e indicador ----- */
  on('GET', '/dental/today', ctx => {
    need(ctx, 'health.view'); const cid = ctx.company.id, t = today();
    const chair = D.all(`SELECT a.id, a.starts_at, a.ends_at, a.status, a.title, c.name AS patient, r.name AS professional, (SELECT p.id FROM hlt_patients p WHERE p.company_id=a.company_id AND p.customer_id=a.customer_id) AS patient_id,
        (SELECT i.id FROM dnt_plan_items i WHERE i.appointment_id=a.id) AS item_id FROM sch_appointments a JOIN sch_resources r ON r.id=a.resource_id LEFT JOIN customers c ON c.id=a.customer_id
      WHERE a.company_id=? AND a.status<>'canceled' AND substr(a.starts_at,1,10)=? ORDER BY a.starts_at LIMIT 80`, cid, t);
    const approvals = D.all(`SELECT p.id, p.title, p.patient_id, c.name AS patient, v.version, v.total_cents, date(v.sent_at,'-3 hours') AS sent_on FROM dnt_plans p JOIN dnt_plan_versions v ON v.plan_id=p.id AND v.version=p.current_version
        JOIN hlt_patients hp ON hp.id=p.patient_id JOIN customers c ON c.id=hp.customer_id WHERE p.company_id=? AND p.status='sent' ORDER BY v.sent_at LIMIT 50`, cid);
    const open = D.all(`SELECT i.id, i.tooth, i.face, i.procedure, i.status, i.plan_id, i.patient_id, c.name AS patient, a.starts_at FROM dnt_plan_items i JOIN hlt_patients hp ON hp.id=i.patient_id JOIN customers c ON c.id=hp.customer_id
        LEFT JOIN sch_appointments a ON a.id=i.appointment_id WHERE i.company_id=? AND i.status IN ('approved','scheduled') ORDER BY i.status='approved' DESC, a.starts_at LIMIT 80`, cid).map(i => ({ ...i, status_label: ITEM_STATUS[i.status] }));
    return { today: t, chair, approvals, open, indicator: approval(ctx, t.slice(0, 8) + '01', t, null) };
  });
  on('GET', '/dental/indicator', (ctx, req) => {
    need(ctx, 'health.view'); const q = qs(req), to = V.date(q.get('to'), 'Até') || today(), from = V.date(q.get('from'), 'De') || to.slice(0, 8) + '01';
    if (from > to) fail(400, 'Período inválido'); if (Date.parse(to) - Date.parse(from) > 370 * 864e5) fail(400, 'Período muito longo (máximo de um ano)');
    const unit = q.get('unit') ? (D.get('SELECT id FROM units WHERE id=? AND company_id=?', q.get('unit'), ctx.company.id) || fail(400, 'Unidade inválida')).id : null;
    return approval(ctx, from, to, unit);
  });

  /* ----- exportação (manifesto + contagens + somas) e validação antes de migrar ----- */
  on('GET', '/dental/patients/:id/export', (ctx, req, P, res) => {
    const p = HC.chartAccess(ctx, P.id), data = exportData(ctx, p), counts = countsOf(data);
    const manifest = { format: 'bout-odonto-v1', company: HC.companyName(ctx.company.id), exported_at: D.now(), exported_by: (D.get('SELECT name FROM users WHERE id=?', ctx.user.id) || {}).name,
      patient: { id: p.id, name: p.name }, counts, attachments: data.attachments.map(a => ({ id: a.id, sha256: a.sha256 })), digest: digest(data) };
    LOG(ctx, req, 'clinical_export', 'dnt_odontogram', p.id, counts);
    const body = Buffer.from(JSON.stringify({ manifest, ...data }, null, 1), 'utf8');
    require('./http').sendFile(res, body, 'application/json; charset=utf-8', `odontograma-${p.name}-${today()}.json`);
  });
  on('POST', '/dental/export/validate', async (ctx, req) => {
    need(ctx, 'health.clinical'); const b = await readJson(req, 25e6), checks = [], add = (name, expected, found) => checks.push({ name, expected, found, ok: JSON.stringify(expected) === JSON.stringify(found) });
    if (!b || !b.manifest || b.manifest.format !== 'bout-odonto-v1') fail(400, 'Arquivo não é uma exportação de odontograma do BOUT');
    const d = { patient: b.patient || {}, findings: b.findings || [], plans: b.plans || [], records: b.records || [], attachments: b.attachments || [] }, m = b.manifest, c = countsOf(d);
    add('Paciente', m.patient && m.patient.id, d.patient.id);
    for (const k of Object.keys(m.counts || {})) add(`Contagem: ${k}`, m.counts[k], c[k]);
    for (const a of m.attachments || []) { const f = d.attachments.find(x => x.id === a.id); add(`Anexo ${a.id.slice(0, 8)}`, a.sha256, f ? sha(f.data || '') : null); }
    add('Integridade do conteúdo', m.digest, digest(d));
    return { ok: checks.every(x => x.ok), patient: d.patient.name, counts: c, checks };
  });
}

module.exports = { register, CONDITIONS, FACES, ITEM_STATUS };
