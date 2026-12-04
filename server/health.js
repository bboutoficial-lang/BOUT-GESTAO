'use strict';
// BOUT Health (gestão administrativa de clínicas): pacientes, profissionais ligados à agenda (BOUT Schedule) com repasse,
// pacotes de sessões (usadas e restantes), registro de sessões e faltas a partir dos agendamentos (uma vez só),
// pagamentos (cobrança no BOUT Finance), retornos, repasses pagos pelo Finance, taxa de ocupação, taxa de ausência,
// receita por profissional, histórico administrativo e portal individual do paciente (link sem login).
// Separação rigorosa: este arquivo só trata dados administrativos. O prontuário (anamnese, evolução, fotos) fica em
// server/health-clinical.js, criptografado e com permissões próprias. A BOUT IA recebe só números agregados.
const crypto = require('crypto');
const D = require('./db');
const { fail, readJson, ipOf, rateLimit, send, V } = require('./http');
const { can, need } = require('./access');
const audit = require('./audit');

const TZ = -3 * 36e5;
const today = () => new Date(Date.now() + TZ).toISOString().slice(0, 10);
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
// mesmo dia nos meses seguintes; dia 31 em mês curto vira o último dia do mês
const addMonths = (d, n) => { const [y, m, dd] = d.split('-').map(Number), last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate(); return new Date(Date.UTC(y, m - 1 + n, Math.min(dd, last))).toISOString().slice(0, 10); };
const sha = t => crypto.createHash('sha256').update(t).digest('hex');
const LOG = (ctx, req, action, entity, id, changes) => audit.log({ companyId: ctx.company.id, userId: ctx.user.id, action, entity, entityId: id, changes, ip: ipOf(req) });
const qs = req => new URL(req.url, 'http://x').searchParams;
const int = (v, name, { min = 0, max = 1e12, def = null } = {}) => { if (v === undefined || v === null || v === '') return def; const n = Number(v); if (!Number.isInteger(n) || n < min || n > max) fail(400, `${name} inválido`); return n; };
const RSTATUS = { pending: 'Pendente', scheduled: 'Agendado', done: 'Realizado', canceled: 'Cancelado' };
const PUBLIC_URL = () => (process.env.PUBLIC_URL || '').replace(/\/$/, '');

const getPatient = (ctx, id) => { const p = D.get('SELECT p.*, c.name, c.phone, c.email, c.document FROM hlt_patients p JOIN customers c ON c.id=p.customer_id WHERE p.id=? AND p.company_id=?', id, ctx.company.id); if (!p) fail(404, 'Paciente não encontrado'); return p; };
const getProf = (ctx, id) => { const p = D.get('SELECT h.*, r.name FROM hlt_professionals h JOIN sch_resources r ON r.id=h.resource_id WHERE h.id=? AND h.company_id=?', id, ctx.company.id); if (!p) fail(404, 'Profissional não encontrado'); return p; };
// garante o cadastro de paciente para um cliente (pacientes são clientes do núcleo)
function ensurePatient(ctx, customerId) {
  const cid = ctx.company.id;
  if (!D.get('SELECT 1 FROM customers WHERE id=? AND company_id=?', customerId, cid)) fail(400, 'Cliente inválido');
  let p = D.get('SELECT id FROM hlt_patients WHERE company_id=? AND customer_id=?', cid, customerId);
  if (!p) { const id = D.uuid(), t = D.now(); D.run('INSERT INTO hlt_patients (id, company_id, customer_id, created_at, updated_at) VALUES (?,?,?,?,?)', id, cid, customerId, t, t); p = { id }; }
  return p.id;
}
function profByResource(ctx, resourceId) {
  const cid = ctx.company.id; let p = D.get('SELECT id FROM hlt_professionals WHERE company_id=? AND resource_id=?', cid, resourceId);
  if (!p) {
    if (!D.get("SELECT 1 FROM sch_resources WHERE id=? AND company_id=? AND kind='professional'", resourceId, cid)) fail(400, 'Profissional da agenda inválido');
    const id = D.uuid(), t = D.now(); D.run('INSERT INTO hlt_professionals (id, company_id, resource_id, created_at, updated_at) VALUES (?,?,?,?,?)', id, cid, resourceId, t, t); p = { id };
  }
  return p.id;
}
function income(ctx, { amount, description, customer_id, document, paid, due, account_id }) {
  const cid = ctx.company.id, F = require('./finance'); F.ensureSetup(ctx);
  let acc = account_id && D.get('SELECT id FROM fin_accounts WHERE id=? AND company_id=? AND archived_at IS NULL', account_id, cid) ? account_id : null;
  if (!acc) acc = (D.get("SELECT id FROM fin_accounts WHERE company_id=? AND archived_at IS NULL ORDER BY kind='cash' DESC, created_at LIMIT 1", cid) || {}).id || null;
  const cat = D.get("SELECT id FROM fin_categories WHERE company_id=? AND kind='income' AND name='Prestação de serviços' AND archived_at IS NULL", cid);
  const id = D.uuid(), t = D.now();
  D.run(`INSERT INTO fin_entries (id, company_id, kind, description, amount_cents, due_date, competence_date, paid_date, account_id, category_id, customer_id, document, notes, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    id, cid, 'income', description.slice(0, 200), amount, due || today(), today(), paid ? today() : null, acc, cat ? cat.id : null, customer_id, document, 'Gerado pelo BOUT Health', ctx.user.id, t, t);
  return id;
}

/* ---------- indicadores: ocupação, ausência e receita ---------- */
function indicators(ctx, from, to) {
  const cid = ctx.company.id, Sch = require('./schedule');
  const profs = D.all('SELECT h.id, h.resource_id, h.repasse_bp, h.specialty, r.name FROM hlt_professionals h JOIN sch_resources r ON r.id=h.resource_id WHERE h.company_id=? AND h.archived_at IS NULL AND r.archived_at IS NULL ORDER BY r.name', cid);
  const rows = profs.map(p => {
    let avail = 0;
    for (let d = from; d <= to; d = addDays(d, 1)) {
      const wd = new Date(d + 'T12:00:00Z').getUTCDay(), iv = Sch.hoursFor(cid, p.resource_id, wd); if (!iv.length) continue;
      let m = iv.reduce((a, h) => a + h.end_min - h.start_min, 0);
      // bloqueios, férias e feriados (do profissional ou da empresa toda) descontam o tempo disponível
      for (const b of D.all('SELECT starts_at, ends_at FROM sch_blocks WHERE company_id=? AND archived_at IS NULL AND (resource_id=? OR resource_id IS NULL) AND starts_at < ? AND ends_at > ?', cid, p.resource_id, addDays(d, 1) + 'T00:00', d + 'T00:00')) {
        const bs = b.starts_at.slice(0, 10) < d ? 0 : toMin(b.starts_at.slice(11)), be = b.ends_at.slice(0, 10) > d ? 1440 : toMin(b.ends_at.slice(11));
        for (const h of iv) m -= Math.max(0, Math.min(be, h.end_min) - Math.max(bs, h.start_min));
      }
      avail += Math.max(0, m);
    }
    const ap = D.get(`SELECT sum(status<>'canceled') booked_n, sum(CASE WHEN status<>'canceled' THEN (julianday(ends_at)-julianday(starts_at))*1440 ELSE 0 END) booked_min,
      sum(status='done') done, sum(status='no_show') no_show, sum(status='canceled') canceled FROM sch_appointments WHERE company_id=? AND resource_id=? AND substr(starts_at,1,10) BETWEEN ? AND ?`, cid, p.resource_id, from, to);
    // presença e falta: a agenda é a fonte; sessões avulsas (sem agendamento) somam
    const se = D.get("SELECT sum(status='attended' AND appointment_id IS NULL) attended, sum(status='no_show' AND appointment_id IS NULL) missed, COALESCE(sum(CASE WHEN status='attended' THEN price_cents END),0) revenue, COALESCE(sum(repasse_cents),0) repasse FROM hlt_sessions WHERE company_id=? AND professional_id=? AND canceled_at IS NULL AND date BETWEEN ? AND ?", cid, p.id, from, to);
    const attended = (ap.done || 0) + (se.attended || 0), missed = (ap.no_show || 0) + (se.missed || 0), booked = Math.round(ap.booked_min || 0);
    return { id: p.id, name: p.name, specialty: p.specialty, available_min: avail, booked_min: booked, occupancy_pct: avail ? Math.round(booked / avail * 1000) / 10 : null,
      appointments: ap.booked_n || 0, attended, no_show: missed, canceled: ap.canceled || 0, absence_pct: attended + missed ? Math.round(missed / (attended + missed) * 1000) / 10 : null,
      revenue_cents: se.revenue, repasse_cents: se.repasse };
  });
  const sum = k => rows.reduce((a, r) => a + (r[k] || 0), 0), av = sum('available_min'), at = sum('attended'), ns = sum('no_show');
  return { from, to, rows, total: { available_min: av, booked_min: sum('booked_min'), occupancy_pct: av ? Math.round(sum('booked_min') / av * 1000) / 10 : null, attended: at, no_show: ns,
    absence_pct: at + ns ? Math.round(ns / (at + ns) * 1000) / 10 : null, revenue_cents: sum('revenue_cents'), repasse_cents: sum('repasse_cents') } };
}
const toMin = hm => { const [h, m] = hm.split(':').map(Number); return h * 60 + m; };

/* ---------- faltas ÷ sessões previstas ---------- */
// Previstas = agendamentos de pacientes (não cancelados) do período até hoje + sessões avulsas registradas;
// faltas = agendamentos marcados como falta + faltas avulsas. Sem sessão prevista: pct nulo ("sem base no período").
function absence(ctx, from, to, unit, rIds, pIds, withRows) {
  const cid = ctx.company.id, end = to < today() ? to : today(), ph = a => a.map(() => '?').join(',') || "''";
  if (from > end) return { from, to: end, unit, expected: 0, missed: 0, pct: null, rows: withRows ? [] : undefined };
  const aw = `a.company_id=? AND a.status IN ('scheduled','confirmed','done','no_show') AND substr(a.starts_at,1,10) BETWEEN ? AND ?
    AND EXISTS (SELECT 1 FROM hlt_patients p WHERE p.company_id=a.company_id AND p.customer_id=a.customer_id)${unit ? ' AND a.unit_id=?' : ''}${rIds ? ` AND a.resource_id IN (${ph(rIds)})` : ''}`;
  const aa = [cid, from, end, ...(unit ? [unit] : []), ...(rIds || [])];
  const ap = D.get(`SELECT count(*) n, sum(a.status='no_show') m FROM sch_appointments a WHERE ${aw}`, ...aa);
  const sw = `s.company_id=? AND s.appointment_id IS NULL AND s.canceled_at IS NULL AND s.date BETWEEN ? AND ?${pIds ? ` AND s.professional_id IN (${ph(pIds)})` : ''}`, sa = [cid, from, end, ...(pIds || [])];
  const se = unit ? { n: 0, m: 0 } : D.get(`SELECT count(*) n, sum(s.status='no_show') m FROM hlt_sessions s WHERE ${sw}`, ...sa);
  const expected = (ap.n || 0) + (se.n || 0), missed = (ap.m || 0) + (se.m || 0);
  const out = { from, to: end, unit, expected, missed, pct: expected ? Math.round(missed / expected * 1000) / 10 : null };
  if (withRows) out.rows = [
    ...D.all(`SELECT a.id, substr(a.starts_at,1,10) AS date, a.starts_at, c.name AS patient, r.name AS professional, 'agenda' AS origin,
        (SELECT p.id FROM hlt_patients p WHERE p.company_id=a.company_id AND p.customer_id=a.customer_id) AS patient_id
      FROM sch_appointments a JOIN customers c ON c.id=a.customer_id JOIN sch_resources r ON r.id=a.resource_id WHERE ${aw} AND a.status='no_show'`, ...aa),
    ...(unit ? [] : D.all(`SELECT s.id, s.date, s.date AS starts_at, c.name AS patient, r.name AS professional, 'avulsa' AS origin, s.patient_id FROM hlt_sessions s JOIN hlt_patients p ON p.id=s.patient_id JOIN customers c ON c.id=p.customer_id
      JOIN hlt_professionals h ON h.id=s.professional_id JOIN sch_resources r ON r.id=h.resource_id WHERE ${sw} AND s.status='no_show'`, ...sa))].sort((x, y) => y.starts_at.localeCompare(x.starts_at));
  return out;
}

function register(on) {
  on('GET', '/health/setup', ctx => {
    need(ctx, 'health.view'); const cid = ctx.company.id;
    // todo profissional da agenda ganha cadastro no Health (para repasse e indicadores)
    D.all("SELECT id FROM sch_resources WHERE company_id=? AND kind='professional' AND archived_at IS NULL", cid).forEach(r => profByResource(ctx, r.id));
    return { today: today(), return_statuses: RSTATUS, profile: (D.get('SELECT profile_key FROM company_profiles WHERE company_id=?', cid) || {}).profile_key || null,
      professionals: D.all('SELECT h.*, r.name, r.user_id FROM hlt_professionals h JOIN sch_resources r ON r.id=h.resource_id WHERE h.company_id=? ORDER BY h.archived_at IS NOT NULL, r.name COLLATE NOCASE', cid),
      accounts: ctx.modules.active.has('finance') ? D.all('SELECT id, name FROM fin_accounts WHERE company_id=? AND archived_at IS NULL ORDER BY name', cid) : [],
      can: { manage: can(ctx, 'health.manage'), finance: can(ctx, 'health.finance'), clinical: can(ctx, 'health.clinical'), clinical_all: can(ctx, 'health.clinical_all'), fin_module: ctx.modules.active.has('finance'), schedule: ctx.modules.active.has('schedule') } };
  });

  /* ----- profissionais ----- */
  on('PUT', '/health/professionals/:id', async (ctx, req, P) => {
    need(ctx, 'health.finance'); const old = getProf(ctx, P.id), b = await readJson(req);
    const o = { specialty: V.str(b.specialty, { name: 'Especialidade', max: 80 }), council: V.str(b.council, { name: 'Registro no conselho', max: 40 }), repasse_bp: int(b.repasse_bp, 'Repasse', { max: 10000, def: 0 }) };
    D.run('UPDATE hlt_professionals SET specialty=?, council=?, repasse_bp=?, updated_at=? WHERE id=?', o.specialty, o.council, o.repasse_bp, D.now(), old.id);
    LOG(ctx, req, 'update', 'hlt_professional', old.id, audit.diff(old, o)); return { ok: true };
  });

  /* ----- pacientes ----- */
  on('GET', '/health/patients', (ctx, req) => {
    need(ctx, 'health.view'); const q = qs(req), term = (q.get('q') || '').trim().slice(0, 80), a = [ctx.company.id];
    let where = 'p.company_id=? AND p.archived_at IS NULL';
    if (term) { where += ' AND (c.name LIKE ? OR c.phone LIKE ? OR c.document LIKE ? OR p.insurance LIKE ?)'; a.push(...Array(4).fill(`%${term}%`)); }
    return { rows: D.all(`SELECT p.id, p.customer_id, p.insurance, p.birth_date, c.name, c.phone,
        (SELECT max(date) FROM hlt_sessions s WHERE s.patient_id=p.id AND s.status='attended' AND s.canceled_at IS NULL) AS last_session,
        (SELECT COALESCE(sum(total_sessions-used_sessions),0) FROM hlt_packages k WHERE k.patient_id=p.id AND k.status='active') AS sessions_left,
        (SELECT min(due_date) FROM hlt_returns r WHERE r.patient_id=p.id AND r.status='pending') AS next_return
      FROM hlt_patients p JOIN customers c ON c.id=p.customer_id WHERE ${where} ORDER BY c.name COLLATE NOCASE LIMIT 500`, ...a) };
  });
  const readPatient = b => ({ birth_date: V.date(b.birth_date, 'Nascimento'), insurance: V.str(b.insurance, { name: 'Convênio', max: 80 }), insurance_number: V.str(b.insurance_number, { name: 'Carteirinha', max: 40 }),
    emergency_name: V.str(b.emergency_name, { name: 'Contato de emergência', max: 120 }), emergency_phone: V.str(b.emergency_phone, { name: 'Telefone de emergência', max: 30 }), admin_notes: V.str(b.admin_notes, { name: 'Observações administrativas', max: 1000 }),
    // valor por sessão e responsável financeiro (quem paga e recebe o recibo; ex.: pais de paciente menor)
    session_price_cents: int(b.session_price_cents, 'Valor por sessão', { max: 1e10 }), payer_name: V.str(b.payer_name, { name: 'Responsável financeiro', max: 120 }),
    payer_document: (v => { if (!v) return null; const d = v.replace(/\D/g, ''); if (d.length !== 11 && d.length !== 14) fail(400, 'CPF/CNPJ do responsável inválido'); return d; })(V.str(b.payer_document, { name: 'CPF/CNPJ do responsável', max: 20 })),
    payer_phone: V.str(b.payer_phone, { name: 'Telefone do responsável', max: 30 }),
    payer_email: (v => { if (v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) fail(400, 'E-mail do responsável inválido'); return v; })(V.str(b.payer_email, { name: 'E-mail do responsável', max: 160 })) });
  const PCOLS = ['birth_date', 'insurance', 'insurance_number', 'emergency_name', 'emergency_phone', 'admin_notes', 'session_price_cents', 'payer_name', 'payer_document', 'payer_phone', 'payer_email'];
  on('POST', '/health/patients', async (ctx, req) => {
    need(ctx, 'health.manage'); const b = await readJson(req), o = readPatient(b);
    if (!b.customer_id) fail(400, 'Escolha o cliente');
    if (D.get('SELECT 1 FROM hlt_patients WHERE company_id=? AND customer_id=?', ctx.company.id, b.customer_id)) fail(409, 'Este cliente já é paciente');
    const id = ensurePatient(ctx, b.customer_id);
    D.run(`UPDATE hlt_patients SET ${PCOLS.map(k => k + '=?').join(',')}, updated_at=? WHERE id=?`, ...PCOLS.map(k => o[k]), D.now(), id);
    LOG(ctx, req, 'create', 'hlt_patient', id, audit.diff(null, o)); return { id };
  });
  on('PUT', '/health/patients/:id', async (ctx, req, P) => {
    need(ctx, 'health.manage'); const old = getPatient(ctx, P.id), b = await readJson(req);
    if (b.archive !== undefined) { D.run('UPDATE hlt_patients SET archived_at=?, portal_token_hash=CASE WHEN ? THEN NULL ELSE portal_token_hash END, updated_at=? WHERE id=?', b.archive ? D.now() : null, b.archive ? 1 : 0, D.now(), old.id); LOG(ctx, req, b.archive ? 'archive' : 'restore', 'hlt_patient', old.id); return { ok: true }; }
    const o = readPatient(b);
    D.run(`UPDATE hlt_patients SET ${PCOLS.map(k => k + '=?').join(',')}, updated_at=? WHERE id=?`, ...PCOLS.map(k => o[k]), D.now(), old.id);
    LOG(ctx, req, 'update', 'hlt_patient', old.id, audit.diff(old, o)); return { ok: true };
  });
  on('GET', '/health/patients/:id', (ctx, req, P) => {
    need(ctx, 'health.view'); const p = getPatient(ctx, P.id), cid = ctx.company.id, t = today();
    const fin = can(ctx, 'health.finance');
    return { ...p, portal_token_hash: undefined, portal_active: !!p.portal_token_hash,
      consent_active: !!D.get('SELECT 1 FROM hlt_consents WHERE company_id=? AND patient_id=? AND revoked_at IS NULL', cid, p.id), consent_terms: require('./health-clinical').consentTerms(cid),
      packages: D.all('SELECT k.*, r.name AS professional FROM hlt_packages k LEFT JOIN hlt_professionals h ON h.id=k.professional_id LEFT JOIN sch_resources r ON r.id=h.resource_id WHERE k.company_id=? AND k.patient_id=? ORDER BY k.status=\'active\' DESC, k.created_at DESC', cid, p.id)
        .map(k => ({ ...k, goal_enc: undefined, remaining: k.total_sessions - k.used_sessions, expired: !!(k.valid_until && k.valid_until < t), reeval_late: !!(k.status === 'active' && k.reeval_due && k.reeval_due < t) })),
      sessions: D.all('SELECT s.id, s.date, s.status, s.price_cents, s.package_id, s.appointment_id, s.fin_entry_id, s.admin_notes, s.canceled_at, r.name AS professional FROM hlt_sessions s JOIN hlt_professionals h ON h.id=s.professional_id JOIN sch_resources r ON r.id=h.resource_id WHERE s.company_id=? AND s.patient_id=? ORDER BY s.date DESC, s.created_at DESC LIMIT 100', cid, p.id),
      returns: D.all('SELECT x.*, r.name AS professional FROM hlt_returns x LEFT JOIN hlt_professionals h ON h.id=x.professional_id LEFT JOIN sch_resources r ON r.id=h.resource_id WHERE x.company_id=? AND x.patient_id=? ORDER BY x.due_date DESC LIMIT 50', cid, p.id).map(x => ({ ...x, status_label: RSTATUS[x.status], late: x.status === 'pending' && x.due_date < t })),
      upcoming: D.all("SELECT a.id, a.starts_at, a.status, r.name AS professional, sv.name AS service FROM sch_appointments a JOIN sch_resources r ON r.id=a.resource_id LEFT JOIN sch_services sv ON sv.id=a.service_id WHERE a.company_id=? AND a.customer_id=? AND a.status IN ('scheduled','confirmed') AND substr(a.starts_at,1,10) >= ? ORDER BY a.starts_at LIMIT 20", cid, p.customer_id, t),
      receivables: fin && ctx.modules.active.has('finance') ? D.all("SELECT id, description, amount_cents, due_date, paid_date FROM fin_entries WHERE company_id=? AND customer_id=? AND kind='income' AND canceled_at IS NULL ORDER BY due_date DESC LIMIT 30", cid, p.customer_id) : null,
      history: D.all("SELECT a.action, a.entity, a.created_at, u.name AS author FROM audit_logs a LEFT JOIN users u ON u.id=a.user_id WHERE a.company_id=? AND a.entity LIKE 'hlt_%' AND (a.entity_id=? OR a.entity_id IN (SELECT id FROM hlt_sessions WHERE patient_id=?) OR a.entity_id IN (SELECT id FROM hlt_packages WHERE patient_id=?) OR a.entity_id IN (SELECT id FROM hlt_returns WHERE patient_id=?)) ORDER BY a.created_at DESC LIMIT 50", cid, p.id, p.id, p.id, p.id) };
  });
  // Portal do paciente: link individual (o código só aparece uma vez; gerar de novo invalida o anterior)
  on('POST', '/health/patients/:id/portal', async (ctx, req, P) => {
    need(ctx, 'health.manage'); const p = getPatient(ctx, P.id), b = await readJson(req);
    if (b.revoke) { D.run('UPDATE hlt_patients SET portal_token_hash=NULL, updated_at=? WHERE id=?', D.now(), p.id); LOG(ctx, req, 'portal_revoke', 'hlt_patient', p.id); return { ok: true }; }
    const token = crypto.randomBytes(24).toString('base64url');
    D.run('UPDATE hlt_patients SET portal_token_hash=?, portal_created_at=?, updated_at=? WHERE id=?', sha(token), D.now(), D.now(), p.id);
    LOG(ctx, req, 'portal_link', 'hlt_patient', p.id); return { link: `${PUBLIC_URL()}/paciente/${token}`, phone: p.phone };
  });

  /* ----- pacotes ----- */
  on('POST', '/health/patients/:id/packages', async (ctx, req, P) => {
    need(ctx, 'health.finance'); const p = getPatient(ctx, P.id), b = await readJson(req);
    const o = { professional_id: b.professional_id || null, name: V.str(b.name, { name: 'Pacote', required: true, max: 120 }), total_sessions: int(b.total_sessions, 'Sessões', { min: 1, max: 500 }), price_cents: int(b.price_cents, 'Valor', { def: 0 }), valid_until: V.date(b.valid_until, 'Validade') };
    if (!o.total_sessions) fail(400, 'Informe o número de sessões');
    if (o.professional_id) getProf(ctx, o.professional_id);
    if (b.charge && !ctx.modules.active.has('finance')) fail(400, 'Ative o BOUT Finance para lançar a cobrança');
    if (b.charge && !o.price_cents) fail(400, 'Informe o valor do pacote para cobrar');
    // parcelas: um lançamento por mês a partir do 1º vencimento; o resto dos centavos fica na 1ª; só a 1ª pode entrar paga
    const n = int(b.installments, 'Parcelas', { min: 1, max: 24, def: 1 }), due1 = V.date(b.due_date, 'Vencimento') || today();
    const id = D.uuid();
    D.tx(() => {
      let fin = null;
      if (b.charge) for (let i = 0; i < n; i++) {
        const part = Math.floor(o.price_cents / n) + (i === 0 ? o.price_cents % n : 0);
        const e = income(ctx, { amount: part, description: `Pacote ${o.name} · ${p.name}${n > 1 ? ` · ${i + 1}/${n}` : ''}`, customer_id: p.customer_id, document: 'Pacote', paid: i === 0 && !!b.paid, due: addMonths(due1, i), account_id: b.account_id });
        if (!fin) fin = e;
      }
      D.run('INSERT INTO hlt_packages (id, company_id, patient_id, professional_id, name, total_sessions, price_cents, valid_until, fin_entry_id, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)', id, ctx.company.id, p.id, o.professional_id, o.name, o.total_sessions, o.price_cents, o.valid_until, fin, ctx.user.id, D.now());
    });
    LOG(ctx, req, 'create', 'hlt_package', id, audit.diff(null, o)); return { id };
  });
  on('POST', '/health/packages/:id/cancel', (ctx, req, P) => {
    need(ctx, 'health.finance'); const r = D.run("UPDATE hlt_packages SET status='canceled' WHERE id=? AND company_id=? AND status='active'", P.id, ctx.company.id); if (!r.changes) fail(409, 'Só pacotes ativos podem ser cancelados');
    LOG(ctx, req, 'cancel', 'hlt_package', P.id); return { ok: true };
  });

  /* ----- agendamentos a registrar e sessões ----- */
  on('GET', '/health/pending', (ctx, req) => {
    need(ctx, 'health.view'); const cid = ctx.company.id, q = qs(req), to = V.date(q.get('to'), 'Até') || today(), from = V.date(q.get('from'), 'De') || addDays(to, -14);
    return { from, to, rows: D.all(`SELECT a.id, a.starts_at, a.status, a.price_cents, a.customer_id, c.name AS patient, r.name AS professional, a.resource_id, sv.name AS service,
        (SELECT p.id FROM hlt_patients p WHERE p.company_id=a.company_id AND p.customer_id=a.customer_id) AS patient_id
      FROM sch_appointments a JOIN sch_resources r ON r.id=a.resource_id JOIN customers c ON c.id=a.customer_id LEFT JOIN sch_services sv ON sv.id=a.service_id
      WHERE a.company_id=? AND a.customer_id IS NOT NULL AND a.status IN ('scheduled','confirmed','done','no_show') AND substr(a.starts_at,1,10) BETWEEN ? AND ?
        AND NOT EXISTS (SELECT 1 FROM hlt_sessions s WHERE s.appointment_id=a.id AND s.canceled_at IS NULL) ORDER BY a.starts_at LIMIT 300`, cid, from, to).map(a => ({ ...a,
      packages: a.patient_id ? D.all("SELECT id, name, total_sessions-used_sessions AS remaining FROM hlt_packages WHERE patient_id=? AND status='active' AND (valid_until IS NULL OR valid_until >= ?)", a.patient_id, a.starts_at.slice(0, 10)) : [] })) };
  });
  on('POST', '/health/sessions', async (ctx, req) => {
    need(ctx, 'health.manage'); const cid = ctx.company.id, b = await readJson(req), status = V.oneOf(b.status, ['attended', 'no_show'], 'Situação', 'attended');
    let appt = null, patientId, profId, date;
    if (b.appointment_id) {
      appt = D.get('SELECT * FROM sch_appointments WHERE id=? AND company_id=?', b.appointment_id, cid); if (!appt) fail(404, 'Agendamento não encontrado');
      if (appt.status === 'canceled') fail(409, 'Agendamento cancelado'); if (!appt.customer_id) fail(400, 'O agendamento está sem paciente');
      patientId = ensurePatient(ctx, appt.customer_id); profId = profByResource(ctx, appt.resource_id); date = appt.starts_at.slice(0, 10);
    } else {
      patientId = getPatient(ctx, b.patient_id).id; profId = getProf(ctx, b.professional_id).id; date = V.date(b.date, 'Data') || today();
    }
    if (date > today()) fail(400, 'Só é possível registrar sessões de hoje ou de datas passadas');
    const prof = D.get('SELECT * FROM hlt_professionals WHERE id=?', profId), pat = D.get('SELECT p.*, c.name FROM hlt_patients p JOIN customers c ON c.id=p.customer_id WHERE p.id=?', patientId);
    // valor: o informado, o do agendamento ou o valor por sessão do paciente
    let pkg = null, price = int(b.price_cents, 'Valor', { def: appt && appt.price_cents !== null ? appt.price_cents : pat.session_price_cents || 0 });
    if (status === 'attended' && b.package_id) {
      pkg = D.get('SELECT * FROM hlt_packages WHERE id=? AND company_id=? AND patient_id=?', b.package_id, cid, patientId); if (!pkg) fail(400, 'Pacote inválido para este paciente');
      if (pkg.status !== 'active') fail(409, 'Este pacote não está ativo'); if (pkg.valid_until && pkg.valid_until < date) fail(409, 'Este pacote estava vencido nessa data');
      price = Math.round(pkg.price_cents / pkg.total_sessions);       // valor proporcional da sessão do pacote
    }
    if (status === 'no_show') price = int(b.price_cents, 'Valor', { def: 0 });   // falta só gera valor se a clínica cobrar
    if (b.charge) { need(ctx, 'health.finance'); if (!ctx.modules.active.has('finance')) fail(400, 'Ative o BOUT Finance para lançar a cobrança'); if (pkg) fail(400, 'Sessão de pacote já foi cobrada na venda do pacote'); if (!price) fail(400, 'Informe o valor para cobrar'); }
    const repasse = status === 'attended' ? Math.round(price * prof.repasse_bp / 10000) : 0, id = D.uuid();
    D.tx(() => {
      if (pkg) { const r = D.run("UPDATE hlt_packages SET used_sessions=used_sessions+1, status=CASE WHEN used_sessions+1>=total_sessions THEN 'finished' ELSE status END WHERE id=? AND status='active' AND used_sessions<total_sessions", pkg.id); if (!r.changes) fail(409, 'O pacote não tem sessões disponíveis'); }
      const fin = b.charge ? income(ctx, { amount: price, description: `${status === 'attended' ? 'Sessão' : 'Falta'} · ${pat.name} · ${date.split('-').reverse().join('/')}`, customer_id: pat.customer_id, document: 'Health', paid: !!b.paid, due: V.date(b.due_date, 'Vencimento'), account_id: b.account_id }) : null;
      try {
        D.run('INSERT INTO hlt_sessions (id, company_id, patient_id, professional_id, appointment_id, package_id, date, status, price_cents, repasse_cents, fin_entry_id, admin_notes, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
          id, cid, patientId, profId, appt ? appt.id : null, pkg ? pkg.id : null, date, status, price, repasse, fin, V.str(b.admin_notes, { name: 'Observação', max: 500 }), ctx.user.id, D.now());
      } catch (e) { if (/UNIQUE/.test(e.message)) fail(409, 'Este agendamento já foi registrado'); throw e; }
      if (appt && ['scheduled', 'confirmed'].includes(appt.status)) D.run('UPDATE sch_appointments SET status=?, updated_at=? WHERE id=?', status === 'attended' ? 'done' : 'no_show', D.now(), appt.id);
    });
    // retorno opcional já agendado como pendência
    if (status === 'attended' && b.return_days) {
      const days = int(b.return_days, 'Retorno em dias', { min: 1, max: 730 }), rid = D.uuid(), t = D.now();
      D.run('INSERT INTO hlt_returns (id, company_id, patient_id, professional_id, due_date, reason, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)', rid, cid, patientId, profId, addDays(date, days), `Retorno de ${days} dias`, ctx.user.id, t, t);
    }
    LOG(ctx, req, 'create', 'hlt_session', id, { status: [null, status], price_cents: [null, price], package: [null, pkg ? pkg.name : null] }); return { id, price_cents: price, repasse_cents: repasse };
  });
  // Honorários de uma sessão já registrada pela recepção (presença): o financeiro lança uma vez só
  on('POST', '/health/sessions/:id/charge', async (ctx, req, P) => {
    need(ctx, 'health.finance'); if (!ctx.modules.active.has('finance')) fail(400, 'Ative o BOUT Finance para lançar honorários');
    const s = D.get('SELECT s.*, c.name AS patient, p.customer_id FROM hlt_sessions s JOIN hlt_patients p ON p.id=s.patient_id JOIN customers c ON c.id=p.customer_id WHERE s.id=? AND s.company_id=?', P.id, ctx.company.id);
    if (!s) fail(404, 'Sessão não encontrada'); if (s.canceled_at) fail(409, 'Sessão estornada'); if (s.package_id) fail(409, 'Sessão de pacote já foi cobrada na venda do pacote');
    const b = await readJson(req), price = int(b.price_cents, 'Valor', { def: s.price_cents }); if (!price) fail(400, 'Informe o valor dos honorários');
    let fin;
    D.tx(() => {
      if (D.get('SELECT fin_entry_id FROM hlt_sessions WHERE id=?', s.id).fin_entry_id) fail(409, 'Os honorários desta sessão já foram lançados');
      fin = income(ctx, { amount: price, description: `${s.status === 'attended' ? 'Sessão' : 'Falta'} · ${s.patient} · ${s.date.split('-').reverse().join('/')}`, customer_id: s.customer_id, document: 'Health', paid: !!b.paid, due: V.date(b.due_date, 'Vencimento') || s.date, account_id: b.account_id });
      D.run('UPDATE hlt_sessions SET fin_entry_id=?, price_cents=? WHERE id=?', fin, price, s.id);
    });
    LOG(ctx, req, 'charge', 'hlt_session', s.id, { price_cents: [s.price_cents, price] }); return { fin_entry_id: fin };
  });
  on('POST', '/health/sessions/:id/cancel', async (ctx, req, P) => {
    need(ctx, 'health.finance'); const s = D.get('SELECT * FROM hlt_sessions WHERE id=? AND company_id=?', P.id, ctx.company.id); if (!s) fail(404, 'Sessão não encontrada');
    if (s.canceled_at) fail(409, 'Sessão já estornada'); if (s.payout_id) fail(409, 'O repasse desta sessão já foi pago'); if (s.fin_entry_id) fail(409, 'Estorne primeiro o lançamento no financeiro');
    const reason = V.str((await readJson(req)).reason, { name: 'Motivo', required: true, max: 300 });
    D.tx(() => {
      D.run('UPDATE hlt_sessions SET canceled_at=? WHERE id=?', D.now(), s.id);
      if (s.package_id) D.run("UPDATE hlt_packages SET used_sessions=used_sessions-1, status=CASE WHEN status='finished' THEN 'active' ELSE status END WHERE id=? AND used_sessions>0", s.package_id);
    });
    LOG(ctx, req, 'cancel', 'hlt_session', s.id, { motivo: reason }); return { ok: true };
  });

  /* ----- retornos ----- */
  on('GET', '/health/returns', (ctx, req) => {
    need(ctx, 'health.view'); const st = qs(req).get('status') || 'pending', a = [ctx.company.id]; let where = 'x.company_id=?';
    if (RSTATUS[st]) { where += ' AND x.status=?'; a.push(st); }
    return { rows: D.all(`SELECT x.*, c.name AS patient, c.phone, r.name AS professional FROM hlt_returns x JOIN hlt_patients p ON p.id=x.patient_id JOIN customers c ON c.id=p.customer_id LEFT JOIN hlt_professionals h ON h.id=x.professional_id LEFT JOIN sch_resources r ON r.id=h.resource_id
      WHERE ${where} ORDER BY x.due_date LIMIT 300`, ...a).map(x => ({ ...x, status_label: RSTATUS[x.status], late: x.status === 'pending' && x.due_date < today() })) };
  });
  on('POST', '/health/patients/:id/returns', async (ctx, req, P) => {
    need(ctx, 'health.manage'); const p = getPatient(ctx, P.id), b = await readJson(req);
    const o = { professional_id: b.professional_id || null, due_date: V.date(b.due_date, 'Data do retorno'), reason: V.str(b.reason, { name: 'Motivo', max: 200 }) };
    if (!o.due_date) fail(400, 'Informe a data do retorno'); if (o.professional_id) getProf(ctx, o.professional_id);
    const id = D.uuid(), t = D.now();
    D.run('INSERT INTO hlt_returns (id, company_id, patient_id, professional_id, due_date, reason, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)', id, ctx.company.id, p.id, o.professional_id, o.due_date, o.reason, ctx.user.id, t, t);
    LOG(ctx, req, 'create', 'hlt_return', id, audit.diff(null, o)); return { id };
  });
  on('POST', '/health/returns/:id/status', async (ctx, req, P) => {
    need(ctx, 'health.manage'); const x = D.get('SELECT * FROM hlt_returns WHERE id=? AND company_id=?', P.id, ctx.company.id); if (!x) fail(404, 'Retorno não encontrado');
    const to = V.oneOf((await readJson(req)).status, Object.keys(RSTATUS), 'Situação');
    D.run('UPDATE hlt_returns SET status=?, updated_at=? WHERE id=?', to, D.now(), x.id);
    LOG(ctx, req, 'status_' + to, 'hlt_return', x.id, { status: [x.status, to] }); return { ok: true };
  });

  /* ----- repasses ----- */
  on('GET', '/health/payouts', (ctx, req) => {
    need(ctx, 'health.finance'); const cid = ctx.company.id, until = V.date(qs(req).get('until'), 'Até') || today();
    return { until, pending: D.all(`SELECT h.id, r.name, h.repasse_bp, count(s.id) sessions, COALESCE(sum(s.repasse_cents),0) amount_cents FROM hlt_professionals h JOIN sch_resources r ON r.id=h.resource_id
        JOIN hlt_sessions s ON s.professional_id=h.id AND s.canceled_at IS NULL AND s.payout_id IS NULL AND s.repasse_cents > 0 AND s.date <= ? WHERE h.company_id=? GROUP BY h.id ORDER BY r.name`, until, cid),
      paid: D.all('SELECT p.*, r.name FROM hlt_payouts p JOIN hlt_professionals h ON h.id=p.professional_id JOIN sch_resources r ON r.id=h.resource_id WHERE p.company_id=? ORDER BY p.created_at DESC LIMIT 50', cid) };
  });
  on('POST', '/health/payouts', async (ctx, req) => {
    need(ctx, 'health.finance'); const cid = ctx.company.id, b = await readJson(req), prof = getProf(ctx, b.professional_id), until = V.date(b.until, 'Até') || today();
    const id = D.uuid(); let out;
    D.tx(() => {
      const ss = D.all('SELECT id, repasse_cents FROM hlt_sessions WHERE company_id=? AND professional_id=? AND canceled_at IS NULL AND payout_id IS NULL AND repasse_cents > 0 AND date <= ?', cid, prof.id, until);
      if (!ss.length) fail(409, 'Nenhum repasse pendente para este profissional');
      const amount = ss.reduce((a, s) => a + s.repasse_cents, 0);
      let fin = null;
      if (ctx.modules.active.has('finance') && b.finance !== false) {
        const F = require('./finance'); F.ensureSetup(ctx);
        let acc = b.account_id && D.get('SELECT id FROM fin_accounts WHERE id=? AND company_id=? AND archived_at IS NULL', b.account_id, cid) ? b.account_id : null;
        if (!acc) acc = (D.get("SELECT id FROM fin_accounts WHERE company_id=? AND archived_at IS NULL ORDER BY kind='cash' DESC, created_at LIMIT 1", cid) || {}).id || null;
        const cat = D.get("SELECT id FROM fin_categories WHERE company_id=? AND kind='expense' AND (name LIKE 'Comiss%' OR name LIKE 'Servi%terceir%' OR name LIKE 'Pessoal%') AND archived_at IS NULL ORDER BY name LIKE 'Comiss%' DESC LIMIT 1", cid);
        fin = D.uuid(); const t = D.now();
        D.run(`INSERT INTO fin_entries (id, company_id, kind, description, amount_cents, due_date, competence_date, paid_date, account_id, category_id, document, notes, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          fin, cid, 'expense', `Repasse · ${prof.name} · até ${until.split('-').reverse().join('/')}`.slice(0, 200), amount, today(), until, today(), acc, cat ? cat.id : null, 'Health', `Gerado pelo BOUT Health · ${ss.length} sessão(ões)`, ctx.user.id, t, t);
      }
      D.run('INSERT INTO hlt_payouts (id, company_id, professional_id, until_date, sessions, amount_cents, fin_entry_id, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)', id, cid, prof.id, until, ss.length, amount, fin, ctx.user.id, D.now());
      for (const s of ss) D.run('UPDATE hlt_sessions SET payout_id=? WHERE id=?', id, s.id);
      out = { id, sessions: ss.length, amount_cents: amount, fin_entry_id: fin };
    });
    LOG(ctx, req, 'pay', 'hlt_payout', id, { amount_cents: [null, out.amount_cents] }); return out;
  });

  /* ----- Painel Hoje: próxima sessão, evolução pendente e reavaliações vencidas ----- */
  // Recepção vê agenda e reavaliações vencidas (datas, sem conteúdo clínico); evolução pendente só aparece para quem
  // tem acesso clínico. Profissional sem visão geral vê só os próprios pacientes.
  on('GET', '/health/today', ctx => {
    need(ctx, 'health.view'); const cid = ctx.company.id, t = today(), now = new Date(Date.now() + TZ).toISOString().slice(0, 16);
    // profissional ligado à agenda e sem visão geral do prontuário vê só os próprios; recepção (sem agenda própria) vê todos
    const clinical = can(ctx, 'health.clinical'), all = can(ctx, 'health.clinical_all');
    const mine = D.all('SELECT h.id, h.resource_id FROM hlt_professionals h JOIN sch_resources r ON r.id=h.resource_id WHERE h.company_id=? AND r.user_id=? AND h.archived_at IS NULL', cid, ctx.user.id);
    const onlyMine = !all && mine.length > 0, rIds = mine.map(m => m.resource_id), pIds = mine.map(m => m.id), ph = a => a.map(() => '?').join(',') || "''";
    // sessões de hoje (todas, com a presença) e as que ainda vão acontecer
    const sessions = D.all(`SELECT a.id, a.starts_at, a.ends_at, a.status, c.name AS patient, r.name AS professional, sv.name AS service,
        (SELECT p.id FROM hlt_patients p WHERE p.company_id=a.company_id AND p.customer_id=a.customer_id) AS patient_id,
        (SELECT s.status FROM hlt_sessions s WHERE s.appointment_id=a.id AND s.canceled_at IS NULL) AS presence
      FROM sch_appointments a JOIN sch_resources r ON r.id=a.resource_id LEFT JOIN customers c ON c.id=a.customer_id LEFT JOIN sch_services sv ON sv.id=a.service_id
      WHERE a.company_id=? AND a.status<>'canceled' AND substr(a.starts_at,1,10)=? ${onlyMine ? `AND a.resource_id IN (${ph(rIds)})` : ''} ORDER BY a.starts_at LIMIT 80`, cid, t, ...(onlyMine ? rIds : []));
    const next = sessions.filter(a => ['scheduled', 'confirmed'].includes(a.status) && a.ends_at >= now);
    const returns = D.all(`SELECT x.id, x.due_date, x.reason, x.patient_id, c.name AS patient FROM hlt_returns x JOIN hlt_patients p ON p.id=x.patient_id JOIN customers c ON c.id=p.customer_id
      WHERE x.company_id=? AND x.status='pending' AND x.due_date <= ? ${onlyMine ? `AND x.professional_id IN (${ph(pIds)})` : ''} ORDER BY x.due_date LIMIT 50`, cid, addDays(t, 7), ...(onlyMine ? pIds : []))
      .map(x => ({ ...x, late: x.due_date < t }));
    // honorários em aberto: só para quem cuida do financeiro da clínica
    const fees = can(ctx, 'health.finance') && ctx.modules.active.has('finance') ? D.all(`SELECT e.id, e.description, e.amount_cents, e.due_date, p.id AS patient_id, c.name AS patient FROM fin_entries e
        JOIN hlt_patients p ON p.company_id=e.company_id AND p.customer_id=e.customer_id JOIN customers c ON c.id=e.customer_id
      WHERE e.company_id=? AND e.kind='income' AND e.paid_date IS NULL AND e.canceled_at IS NULL AND e.document IN ('Health','Pacote') AND e.due_date <= ? ORDER BY e.due_date LIMIT 50`, cid, t)
      .map(e => ({ ...e, late: e.due_date < t })) : null;
    const prof = (D.get('SELECT profile_key FROM company_profiles WHERE company_id=?', cid) || {}).profile_key || null;
    const pending = clinical ? D.all(`SELECT s.id AS session_id, s.date, s.patient_id, c.name AS patient, r.name AS professional FROM hlt_sessions s JOIN hlt_patients p ON p.id=s.patient_id JOIN customers c ON c.id=p.customer_id
        JOIN hlt_professionals h ON h.id=s.professional_id JOIN sch_resources r ON r.id=h.resource_id
      WHERE s.company_id=? AND s.status='attended' AND s.canceled_at IS NULL AND s.date >= ? AND NOT EXISTS (SELECT 1 FROM hlt_records x WHERE x.session_id=s.id AND x.archived_at IS NULL)
        ${can(ctx, 'health.clinical_all') ? '' : `AND s.professional_id IN (${ph(pIds)})`} ORDER BY s.date DESC LIMIT 50`, cid, addDays(t, -30), ...(can(ctx, 'health.clinical_all') ? [] : pIds)) : null;
    const scope = onlyMine ? `AND (k.professional_id IN (${ph(pIds)}) OR k.patient_id IN (SELECT patient_id FROM hlt_sessions WHERE professional_id IN (${ph(pIds)})))` : '', sa = onlyMine ? [...pIds, ...pIds] : [];
    const reeval = D.all(`SELECT k.id, k.name, k.reeval_due, k.total_sessions-k.used_sessions AS remaining, k.patient_id, c.name AS patient FROM hlt_packages k JOIN hlt_patients p ON p.id=k.patient_id JOIN customers c ON c.id=p.customer_id
      WHERE k.company_id=? AND k.status='active' AND k.reeval_due IS NOT NULL AND k.reeval_due < ? ${scope} ORDER BY k.reeval_due LIMIT 50`, cid, t, ...sa);
    // indicador: planos com reavaliação vencida ÷ planos ativos (sem plano ativo = sem base no período)
    const active = D.get(`SELECT count(*) n FROM hlt_packages k WHERE k.company_id=? AND k.status='active' ${scope}`, cid, ...sa).n;
    const late = D.get(`SELECT count(*) n FROM hlt_packages k WHERE k.company_id=? AND k.status='active' AND k.reeval_due IS NOT NULL AND k.reeval_due < ? ${scope}`, cid, t, ...sa).n;
    return { today: t, profile: prof, sessions, next, pending_records: pending, reeval_late: reeval, returns, fees, scope: onlyMine ? 'mine' : 'all',
      indicator: { label: 'Planos com reavaliação vencida', late, active, pct: active ? Math.round(late / active * 1000) / 10 : null },
      absence: absence(ctx, t.slice(0, 8) + '01', t, null, onlyMine ? rIds : null, onlyMine ? pIds : null, false) };
  });

  /* ----- faltas ÷ sessões previstas no período (por unidade), com os registros de origem ----- */
  on('GET', '/health/absence', (ctx, req) => {
    need(ctx, 'health.view'); const q = qs(req), to = V.date(q.get('to'), 'Até') || today(), from = V.date(q.get('from'), 'De') || to.slice(0, 8) + '01';
    if (from > to) fail(400, 'Período inválido'); if (Date.parse(to) - Date.parse(from) > 370 * 864e5) fail(400, 'Período muito longo (máximo de um ano)');
    const unit = q.get('unit') ? (D.get('SELECT id FROM units WHERE id=? AND company_id=?', q.get('unit'), ctx.company.id) || fail(400, 'Unidade inválida')).id : null;
    const mine = !can(ctx, 'health.clinical_all') ? D.all('SELECT h.id, h.resource_id FROM hlt_professionals h JOIN sch_resources r ON r.id=h.resource_id WHERE h.company_id=? AND r.user_id=? AND h.archived_at IS NULL', ctx.company.id, ctx.user.id) : [];
    return absence(ctx, from, to, unit, mine.length ? mine.map(m => m.resource_id) : null, mine.length ? mine.map(m => m.id) : null, true);
  });

  /* ----- honorários: lista, relatório financeiro (sem conteúdo clínico) e recibo ----- */
  const feeRows = (ctx, from, to, status) => D.all(`SELECT e.id, e.description, e.amount_cents, e.due_date, e.paid_date, e.document, p.id AS patient_id, c.name AS patient, p.payer_name, p.payer_document
      FROM fin_entries e JOIN hlt_patients p ON p.company_id=e.company_id AND p.customer_id=e.customer_id JOIN customers c ON c.id=e.customer_id
      WHERE e.company_id=? AND e.kind='income' AND e.canceled_at IS NULL AND e.document IN ('Health','Pacote') AND e.due_date BETWEEN ? AND ?
        ${status === 'open' ? 'AND e.paid_date IS NULL' : status === 'paid' ? 'AND e.paid_date IS NOT NULL' : ''} ORDER BY e.due_date, c.name LIMIT 2000`, ctx.company.id, from, to);
  const feePeriod = req => { const q = qs(req), to = V.date(q.get('to'), 'Até') || addDays(today(), 31), from = V.date(q.get('from'), 'De') || today().slice(0, 8) + '01'; if (from > to) fail(400, 'Período inválido'); return { from, to, status: V.oneOf(q.get('status') || 'all', ['all', 'open', 'paid'], 'Situação') }; };
  on('GET', '/health/fees', (ctx, req) => {
    need(ctx, 'health.finance'); if (!ctx.modules.active.has('finance')) fail(400, 'Ative o BOUT Finance para lançar honorários');
    const f = feePeriod(req), rows = feeRows(ctx, f.from, f.to, f.status).map(r => ({ ...r, late: !r.paid_date && r.due_date < today() }));
    return { ...f, rows, total_cents: rows.reduce((a, r) => a + r.amount_cents, 0), open_cents: rows.filter(r => !r.paid_date).reduce((a, r) => a + r.amount_cents, 0) };
  });
  on('GET', '/health/fees/export', (ctx, req, P, res) => {
    need(ctx, 'health.finance'); if (!ctx.modules.active.has('finance')) fail(400, 'Ative o BOUT Finance');
    const f = feePeriod(req), rows = feeRows(ctx, f.from, f.to, f.status), br = d => d ? d.split('-').reverse().join('/') : '';
    const cell = v => { const s = String(v ?? ''); return /[;"\n\r]/.test(s) || /^[=+\-@]/.test(s) ? `"${s.replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"` : s; };
    const lines = [['Vencimento', 'Pago em', 'Paciente', 'Responsável financeiro', 'CPF/CNPJ do responsável', 'Descrição', 'Valor (R$)', 'Situação'].join(';'),
      ...rows.map(r => [br(r.due_date), br(r.paid_date), r.patient, r.payer_name || '', r.payer_document || '', r.description, (r.amount_cents / 100).toFixed(2).replace('.', ','), r.paid_date ? 'Pago' : r.due_date < today() ? 'Atrasado' : 'Em aberto'].map(cell).join(';'))];
    LOG(ctx, req, 'export', 'hlt_fees', ctx.company.id, { de: f.from, ate: f.to, linhas: rows.length });
    require('./http').sendFile(res, Buffer.from('﻿' + lines.join('\r\n') + '\r\n', 'utf8'), 'text/csv; charset=utf-8', `honorarios-${f.from}-a-${f.to}.csv`);
  });
  // Recibo só de pagamento confirmado; emitido em nome do responsável financeiro (ou do paciente) e sem conteúdo clínico
  on('GET', '/health/fees/:id/receipt', (ctx, req, P, res) => {
    need(ctx, 'health.finance'); const cid = ctx.company.id;
    const e = D.get(`SELECT e.*, p.id AS patient_id, c.name AS patient, c.document AS patient_document, p.payer_name, p.payer_document FROM fin_entries e JOIN hlt_patients p ON p.company_id=e.company_id AND p.customer_id=e.customer_id
      JOIN customers c ON c.id=e.customer_id WHERE e.id=? AND e.company_id=? AND e.kind='income' AND e.document IN ('Health','Pacote')`, P.id, cid);
    if (!e) fail(404, 'Lançamento não encontrado'); if (e.canceled_at) fail(409, 'Lançamento cancelado');
    if (!e.paid_date) fail(409, 'O recibo só pode ser emitido depois de o pagamento ser confirmado');
    const s = D.get('SELECT s.date, r.name AS professional, h.council FROM hlt_sessions s JOIN hlt_professionals h ON h.id=s.professional_id JOIN sch_resources r ON r.id=h.resource_id WHERE s.fin_entry_id=?', e.id);
    const co = D.get('SELECT c.name, b.display_name FROM companies c LEFT JOIN company_branding b ON b.company_id=c.id WHERE c.id=?', cid) || {};
    const br = d => d.split('-').reverse().join('/'), money = c => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\s/g, ' ');
    const doc = d => !d ? '' : d.length === 11 ? d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4') : d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5');
    const who = e.payer_name || e.patient, whoDoc = e.payer_name ? e.payer_document : e.patient_document;
    const PDF = require('./pdf'), prep = PDF.prepare([
      { text: co.display_name || co.name || '', bold: true },
      { text: 'RECIBO', bold: true, gap: true }, { text: `Valor: ${money(e.amount_cents)}`, bold: true },
      { text: `Recebemos de ${who}${whoDoc ? ' (CPF/CNPJ ' + doc(whoDoc) + ')' : ''} a importância de ${money(e.amount_cents)}, referente a ${s ? 'atendimento' : 'pacote de atendimentos'} de ${e.patient}${s ? ' em ' + br(s.date) : ''}.`, gap: true },
      ...(s ? [{ text: `Profissional: ${s.professional}${s.council ? ' · ' + s.council : ''}` }] : []),
      { text: `Pagamento confirmado em ${br(e.paid_date)}. Recibo nº ${e.id.slice(0, 8).toUpperCase()}.`, gap: true },
      { text: `Emitido em ${br(today())}.` }]);
    LOG(ctx, req, 'receipt', 'fin_entry', e.id, { paciente: e.patient_id });
    require('./http').sendFile(res, PDF.render(prep, { title: 'Recibo', footer: co.display_name || co.name || '' }), 'application/pdf', `recibo-${e.patient}-${e.paid_date}.pdf`);
  });

  /* ----- indicadores ----- */
  on('GET', '/health/indicators', (ctx, req) => {
    need(ctx, 'health.finance'); const q = qs(req), to = V.date(q.get('to'), 'Até') || today(), from = V.date(q.get('from'), 'De') || to.slice(0, 8) + '01';
    if (from > to) fail(400, 'Período inválido'); if (Date.parse(to) - Date.parse(from) > 370 * 864e5) fail(400, 'Período muito longo (máximo de um ano)');
    return indicators(ctx, from, to);
  });
}

/* ---------- portal do paciente (sem login, só dados administrativos) ---------- */
async function publicApi(req, res, p) {
  const ip = ipOf(req);
  try {
    const m = p.match(/^\/api\/public\/paciente\/([A-Za-z0-9_-]{20,60})$/); if (!m) fail(404, 'Não encontrado');
    rateLimit('pubhlt:' + ip, 120, 15 * 6e4);
    if (req.method !== 'GET') fail(405, 'Método não permitido');
    const pt = D.get('SELECT p.*, c.name, c.company_id AS cid, co.name AS company FROM hlt_patients p JOIN customers c ON c.id=p.customer_id JOIN companies co ON co.id=p.company_id WHERE p.portal_token_hash=? AND p.archived_at IS NULL AND co.archived_at IS NULL', sha(m[1]));
    if (!pt) fail(404, 'Link inválido ou desativado. Peça um novo à clínica.');
    const active = D.get("SELECT 1 FROM company_modules WHERE company_id=? AND module_key='health' AND enabled=1", pt.company_id);
    if (!active) fail(404, 'Portal indisponível no momento.');
    const br = D.get('SELECT b.display_name, b.logo_data, t.tokens_light FROM company_branding b LEFT JOIN themes t ON t.id=b.theme_id WHERE b.company_id=?', pt.company_id) || {};
    let primary = null; try { primary = JSON.parse(br.tokens_light || '{}').primary || null; } catch (_) {}
    const t = today(), finOn = D.get("SELECT 1 FROM company_modules WHERE company_id=? AND module_key='finance' AND enabled=1", pt.company_id);
    return send(res, 200, { footer: require('./whitelabel').footer(pt.company_id), company: br.display_name || pt.company, logo: br.logo_data || null, primary, patient: String(pt.name).split(' ')[0],
      upcoming: D.all("SELECT a.starts_at, a.status, r.name AS professional, sv.name AS service FROM sch_appointments a JOIN sch_resources r ON r.id=a.resource_id LEFT JOIN sch_services sv ON sv.id=a.service_id WHERE a.company_id=? AND a.customer_id=? AND a.status IN ('scheduled','confirmed') AND substr(a.starts_at,1,10) >= ? ORDER BY a.starts_at LIMIT 20", pt.company_id, pt.customer_id, t),
      packages: D.all("SELECT name, total_sessions, used_sessions, valid_until FROM hlt_packages WHERE patient_id=? AND status='active' ORDER BY created_at", pt.id),
      returns: D.all("SELECT due_date, reason FROM hlt_returns WHERE patient_id=? AND status='pending' ORDER BY due_date LIMIT 10", pt.id),
      payments: finOn ? D.all("SELECT description, amount_cents, due_date FROM fin_entries WHERE company_id=? AND customer_id=? AND kind='income' AND paid_date IS NULL AND canceled_at IS NULL ORDER BY due_date LIMIT 20", pt.company_id, pt.customer_id) : [],
      sessions_done: D.get("SELECT count(*) n FROM hlt_sessions WHERE patient_id=? AND status='attended' AND canceled_at IS NULL", pt.id).n });
  } catch (e) {
    if (e && e.status) return send(res, e.status, { erro: e.message });
    console.error('[health public]', e); return send(res, 500, { erro: 'Erro interno' });
  }
}

function summary(ctx) {
  const cid = ctx.company.id, t = today();
  return { patients: D.get('SELECT count(*) n FROM hlt_patients WHERE company_id=? AND archived_at IS NULL', cid).n,
    returns_late: D.get("SELECT count(*) n FROM hlt_returns WHERE company_id=? AND status='pending' AND due_date < ?", cid, t).n,
    to_register: D.get("SELECT count(*) n FROM sch_appointments a WHERE a.company_id=? AND a.customer_id IS NOT NULL AND a.status IN ('scheduled','confirmed','done','no_show') AND substr(a.starts_at,1,10) BETWEEN ? AND ? AND a.ends_at <= ? AND NOT EXISTS (SELECT 1 FROM hlt_sessions s WHERE s.appointment_id=a.id AND s.canceled_at IS NULL)", cid, addDays(t, -14), t, new Date(Date.now() + TZ).toISOString().slice(0, 16)).n,
    packages_ending: D.get("SELECT count(*) n FROM hlt_packages WHERE company_id=? AND status='active' AND total_sessions-used_sessions <= 1", cid).n };
}
module.exports = { register, publicApi, summary, indicators, today, ensurePatient, profByResource, addDays };
