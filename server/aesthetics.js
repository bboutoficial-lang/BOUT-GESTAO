'use strict';
// BOUT Estética (perfil Esteticista): avaliação do profissional → proposta com sessões → pacote. O pacote tem dois saldos
// separados: operacional (sessões: só a sessão realizada baixa; reagendar não gasta) e financeiro (pagamentos). Cada sessão
// ocupa profissional, sala e equipamento na Agenda (o banco impede conflito); no conflito, o app mostra alternativas.
// Imagens só com autorização do cliente para a finalidade. Importação conferida: contagem por tipo, motivo de cada falha,
// reprocessar só o item rejeitado e liberar a clínica para operar depois de conferir.
// Papéis: recepção (aesthetics.manage) agenda sala e consulta saldo; profissional (aesthetics.clinical) registra avaliação,
// conclui sessão e vê imagens; gestor (aesthetics.finance) vê receita agregada e indicadores.
const D = require('./db');
const { fail, readJson, ipOf, V } = require('./http');
const { can, need } = require('./access');
const audit = require('./audit');

const TZ = -3 * 36e5;
const nowLocal = () => new Date(Date.now() + TZ).toISOString().slice(0, 16);
const today = () => nowLocal().slice(0, 10);
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const addMin = (s, m) => new Date(Date.parse(s + ':00Z') + m * 6e4).toISOString().slice(0, 16);
const LOG = (ctx, req, action, entity, id, changes) => audit.log({ companyId: ctx.company.id, userId: ctx.user.id, action, entity, entityId: id, changes, ip: ipOf(req) });
const qs = req => new URL(req.url, 'http://x').searchParams;
const int = (v, name, { min = 0, max = 1e12, def = null } = {}) => { if (v === undefined || v === null || v === '') return def; const n = Number(v); if (!Number.isInteger(n) || n < min || n > max) fail(400, `${name} inválido`); return n; };
const needAny = (ctx, ...perms) => { if (!perms.some(p => can(ctx, p))) need(ctx, perms[0]); };

const PURPOSES = { tracking: 'Acompanhamento do tratamento', marketing: 'Divulgação', education: 'Ensino e estudos de caso' };
const PSTATUS = { proposal: 'Proposta', active: 'Ativo', finished: 'Concluído', canceled: 'Cancelado' };
const SSTATUS = { scheduled: 'Agendada', done: 'Realizada', canceled: 'Cancelada' };
const METHODS = { cash: 'Dinheiro', pix: 'Pix', debit: 'Cartão de débito', credit: 'Cartão de crédito', other: 'Outro' };
const IMG = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/;
const MAX_IMG = 3 * 1024 * 1024;

/* ---------- leitura ---------- */
const getCustomer = (ctx, id) => { const c = id && D.get('SELECT id, name FROM customers WHERE id=? AND company_id=?', id, ctx.company.id); if (!c) fail(400, 'Cliente inválido'); return c; };
const getRes = (ctx, id, kind, label) => { if (!id) return null; const r = D.get('SELECT id, name FROM sch_resources WHERE id=? AND company_id=? AND kind=? AND archived_at IS NULL', id, ctx.company.id, kind); if (!r) fail(400, `${label} inválido(a)`); return r; };
const getPkg = (ctx, id) => { const p = D.get('SELECT * FROM est_packages WHERE id=? AND company_id=?', id, ctx.company.id); if (!p) fail(404, 'Pacote não encontrado'); return p; };
function balances(p) {
  const s = D.get("SELECT sum(status='done') done, sum(status='scheduled') scheduled FROM est_sessions WHERE package_id=?", p.id);
  const paid = D.get('SELECT COALESCE(sum(amount_cents),0) n FROM est_payments WHERE package_id=?', p.id).n;
  const done = s.done || 0, scheduled = s.scheduled || 0;
  // saldo operacional (sessões) e saldo financeiro (pagamentos) nunca se misturam
  return { done, scheduled, remaining: p.total_sessions - done, bookable: p.total_sessions - done - scheduled, paid_cents: paid, due_cents: Math.max(0, p.price_cents - paid) };
}
function pkgOut(p) {
  const c = D.get('SELECT name, phone FROM customers WHERE id=?', p.customer_id) || {};
  const rn = id => id ? (D.get('SELECT name FROM sch_resources WHERE id=?', id) || {}).name : null;
  const b = balances(p), soon = p.valid_until && p.status === 'active' && b.remaining > 0 && p.valid_until <= addDays(today(), 15);
  return { ...p, customer: c.name, phone: c.phone, room: rn(p.room_id), equipment: rn(p.equipment_id), status_label: PSTATUS[p.status], ...b, expiring: !!soon, expired: !!(p.valid_until && p.valid_until < today() && p.status === 'active') };
}
const sessionRows = (cid, where, ...a) => D.all(`SELECT s.*, ap.starts_at, ap.ends_at, ap.resource_id, ap.room_id, ap.equipment_id, r.name AS professional, rm.name AS room, eq.name AS equipment, p.procedure, p.customer_id, c.name AS customer
  FROM est_sessions s JOIN est_packages p ON p.id=s.package_id LEFT JOIN customers c ON c.id=p.customer_id LEFT JOIN sch_appointments ap ON ap.id=s.appointment_id
  LEFT JOIN sch_resources r ON r.id=ap.resource_id LEFT JOIN sch_resources rm ON rm.id=ap.room_id LEFT JOIN sch_resources eq ON eq.id=ap.equipment_id
  WHERE s.company_id=? AND ${where} ORDER BY COALESCE(ap.starts_at, s.done_on || 'T00:00'), s.created_at`, cid, ...a).map(s => ({ ...s, status_label: SSTATUS[s.status] }));
const consentOf = (cid, customerId, purpose) => D.get('SELECT * FROM est_image_consents WHERE company_id=? AND customer_id=? AND purpose=? AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 1', cid, customerId, purpose);

/* ---------- agenda: conflito com alternativas ---------- */
const busy = (cid, s, e, field, id, except) => !!id && !!D.get(`SELECT 1 FROM sch_appointments WHERE company_id=? AND status<>'canceled' AND starts_at < ? AND ends_at > ? AND (resource_id=? OR room_id=? OR equipment_id=?)${except ? ' AND id<>?' : ''} LIMIT 1`, cid, e, s, id, id, id, ...(except ? [except] : []));
function alternatives(cid, o, except) {
  const dur = (Date.parse(o.ends_at + ':00Z') - Date.parse(o.starts_at + ':00Z')) / 6e4;
  const free = (s, e) => !busy(cid, s, e, 'p', o.resource_id, except) && !busy(cid, s, e, 'r', o.room_id, except) && !busy(cid, s, e, 'e', o.equipment_id, except);
  const sameTime = kind => D.all("SELECT id, name FROM sch_resources WHERE company_id=? AND kind=? AND archived_at IS NULL ORDER BY name COLLATE NOCASE", cid, kind)
    .filter(r => r.id !== (kind === 'equipment' ? o.equipment_id : o.room_id) && !busy(cid, o.starts_at, o.ends_at, kind, r.id, except));
  const profFree = !busy(cid, o.starts_at, o.ends_at, 'p', o.resource_id, except);
  const out = { equipment: [], rooms: [], times: [] };
  // com o profissional livre, sugere o que resolve: outro aparelho e/ou outra sala livres no mesmo horário
  if (profFree && o.equipment_id && busy(cid, o.starts_at, o.ends_at, 'e', o.equipment_id, except)) out.equipment = sameTime('equipment');
  if (profFree && o.room_id && busy(cid, o.starts_at, o.ends_at, 'r', o.room_id, except)) out.rooms = sameTime('room');
  // próximos horários livres no mesmo dia com o mesmo profissional, sala e aparelho (de 15 em 15 minutos, até 22h)
  for (let s = addMin(o.starts_at, 15); out.times.length < 3 && s.slice(0, 10) === o.starts_at.slice(0, 10) && s.slice(11) <= '22:00'; s = addMin(s, 15))
    if (free(s, addMin(s, dur))) out.times.push(s.slice(11));
  return out;
}
const conflict = (cid, o, except) => { const alt = alternatives(cid, o, except); fail(409, 'Esse horário já está ocupado (profissional, sala ou equipamento). Veja as alternativas.', { alternatives: alt }); };

/* ---------- financeiro ---------- */
function income(ctx, { amount, description, customer_id }) {
  const cid = ctx.company.id; require('./finance').ensureSetup(ctx);
  const acc = (D.get("SELECT id FROM fin_accounts WHERE company_id=? AND archived_at IS NULL ORDER BY kind='cash' DESC, created_at LIMIT 1", cid) || {}).id || null;
  const cat = D.get("SELECT id FROM fin_categories WHERE company_id=? AND kind='income' AND name IN ('Pacotes de sessões','Procedimentos','Prestação de serviços') AND archived_at IS NULL ORDER BY name='Pacotes de sessões' DESC, name='Procedimentos' DESC LIMIT 1", cid);
  const id = D.uuid(), t = D.now();
  D.run('INSERT INTO fin_entries (id, company_id, kind, description, amount_cents, due_date, competence_date, paid_date, account_id, category_id, customer_id, document, notes, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    id, cid, 'income', description.slice(0, 200), amount, today(), today(), today(), acc, cat ? cat.id : null, customer_id, 'Estética', 'Gerado pelo BOUT Estética', ctx.user.id, t, t);
  return id;
}

/* ---------- importação ---------- */
function importPackage(ctx, x) {
  const cid = ctx.company.id, t = D.now();
  const name = V.str(x.customer_name, { name: 'Cliente', required: true, max: 120 });
  const procedure = V.str(x.procedure, { name: 'Procedimento', required: true, max: 120 });
  const total = int(x.total_sessions, 'Sessões vendidas', { min: 1, max: 200 }); if (!total) fail(400, 'Sessões vendidas obrigatórias');
  const price = int(x.price_cents, 'Valor', { def: 0 }), paid = int(x.paid_cents, 'Valor pago', { def: 0 });
  if (paid > price) fail(400, 'Valor pago maior que o valor do pacote');
  const valid = V.date(x.valid_until, 'Validade');
  let c = D.get('SELECT id FROM customers WHERE company_id=? AND lower(name)=lower(?) AND archived_at IS NULL', cid, name);
  if (!c) { c = { id: D.uuid() }; D.run('INSERT INTO customers (id, company_id, name, phone, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?)', c.id, cid, name, V.str(x.phone, { name: 'Telefone', max: 30 }), ctx.user.id, t, t); }
  const id = D.uuid();
  D.run("INSERT INTO est_packages (id, company_id, customer_id, procedure, total_sessions, price_cents, valid_until, status, origin, accepted_at, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,'active','import',?,?,?,?)", id, cid, c.id, procedure, total, price, valid, t, ctx.user.id, t, t);
  if (paid) D.run("INSERT INTO est_payments (id, company_id, package_id, amount_cents, method, paid_on, origin, created_by, created_at) VALUES (?,?,?,?,'other',?,'import',?,?)", D.uuid(), cid, id, paid, today(), ctx.user.id, t);
  return id;
}
function importSession(ctx, x, refs) {
  const p = refs.get(String(x.package_ref || '')); if (!p) fail(400, 'Pacote de referência não encontrado na importação');
  const pk = getPkg(ctx, p), b = balances(pk); if (b.remaining <= 0) fail(409, 'O pacote já não tem sessões');
  const day = V.date(x.date, 'Data') || fail(400, 'Data da sessão obrigatória');
  const id = D.uuid(), t = D.now();
  D.run("INSERT INTO est_sessions (id, company_id, package_id, status, origin, done_on, done_by, created_by, created_at, updated_at) VALUES (?,?,?,'done','import',?,?,?,?,?)", id, ctx.company.id, pk.id, day, ctx.user.id, ctx.user.id, t, t);
  if (b.remaining - 1 === 0) D.run("UPDATE est_packages SET status='finished', updated_at=? WHERE id=?", t, pk.id);
  return id;
}
function importImage(ctx, x, refs) {
  const p = refs.get(String(x.package_ref || '')); if (!p) fail(400, 'Pacote de referência não encontrado na importação');
  const pk = getPkg(ctx, p);
  const purpose = V.oneOf(x.purpose, Object.keys(PURPOSES), 'Finalidade');
  if (!consentOf(ctx.company.id, pk.customer_id, purpose)) fail(403, `Sem autorização do cliente para "${PURPOSES[purpose]}"`);
  const m = IMG.exec(String(x.data || '')); if (!m) fail(400, 'Arquivo inválido: use imagem PNG, JPG ou WEBP');
  const size = Math.floor(m[2].length * 3 / 4); if (size > MAX_IMG) fail(400, 'Imagem maior que 3 MB');
  const raw = Buffer.from(m[2], 'base64'), sig = raw.slice(0, 4).toString('hex');
  if (!(m[1] === 'image/png' ? sig === '89504e47' : m[1] === 'image/jpeg' ? sig.startsWith('ffd8') : raw.slice(8, 12).toString() === 'WEBP')) fail(400, 'Arquivo corrompido ou não é uma imagem');
  const id = D.uuid();
  D.run("INSERT INTO est_images (id, company_id, customer_id, package_id, purpose, name, mime, size, data, taken_on, origin, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,'import',?,?)",
    id, ctx.company.id, pk.customer_id, pk.id, purpose, V.str(x.name, { name: 'Nome', max: 160 }), m[1], raw.length, m[2], V.date(x.taken_on, 'Data') || today(), ctx.user.id, D.now());
  return id;
}
const IMPORTERS = { package: importPackage, session: importSession, image: importImage };
function importOut(cid, id) {
  const imp = D.get('SELECT * FROM est_imports WHERE id=? AND company_id=?', id, cid); if (!imp) fail(404, 'Importação não encontrada');
  const items = D.all('SELECT * FROM est_import_items WHERE import_id=? ORDER BY kind, rowid', id);
  const counts = {}; for (const k of ['package', 'session', 'image']) counts[k] = { ok: items.filter(i => i.kind === k && i.status === 'ok').length, error: items.filter(i => i.kind === k && i.status === 'error').length };
  return { ...imp, counts, errors: items.filter(i => i.status === 'error').length, items };
}

function register(on) {
  on('GET', '/aesthetics/setup', ctx => {
    need(ctx, 'aesthetics.view'); const cid = ctx.company.id; require('./schedule').ensureSetup(ctx);
    const res = kind => D.all('SELECT id, name, user_id FROM sch_resources WHERE company_id=? AND kind=? AND archived_at IS NULL ORDER BY name COLLATE NOCASE', cid, kind);
    const me = D.get("SELECT id FROM sch_resources WHERE company_id=? AND kind='professional' AND user_id=? AND archived_at IS NULL", cid, ctx.user.id);
    const imp = D.get("SELECT id, status FROM est_imports WHERE company_id=? ORDER BY created_at DESC LIMIT 1", cid);
    return { today: today(), professionals: res('professional'), rooms: res('room'), equipment: res('equipment'), me_professional_id: me ? me.id : null,
      services: D.all('SELECT id, name, duration_min, price_cents FROM sch_services WHERE company_id=? AND archived_at IS NULL ORDER BY name COLLATE NOCASE', cid),
      purposes: PURPOSES, methods: METHODS, statuses: PSTATUS, import_in_review: !!(imp && imp.status === 'review'), last_import_id: imp ? imp.id : null,
      can: { manage: can(ctx, 'aesthetics.manage'), clinical: can(ctx, 'aesthetics.clinical'), finance: can(ctx, 'aesthetics.finance'), import: can(ctx, 'aesthetics.import'), fin_module: ctx.modules.active.has('finance') } };
  });

  // Painel Hoje: salas ocupadas agora, sessões do dia e pacotes a vencer (cada item abre o registro filtrado)
  on('GET', '/aesthetics/today', ctx => {
    need(ctx, 'aesthetics.view'); const cid = ctx.company.id, d = today(), now = nowLocal();
    const sessions = sessionRows(cid, "s.status<>'canceled' AND substr(ap.starts_at,1,10)=?", d);
    const rooms = D.all("SELECT id, name FROM sch_resources WHERE company_id=? AND kind='room' AND archived_at IS NULL ORDER BY name COLLATE NOCASE", cid).map(r => {
      const a = D.get("SELECT a.id, a.title, a.ends_at, c.name AS customer FROM sch_appointments a LEFT JOIN customers c ON c.id=a.customer_id WHERE a.company_id=? AND a.room_id=? AND a.status IN ('scheduled','confirmed','done') AND a.starts_at <= ? AND a.ends_at > ?", cid, r.id, now, now);
      return { ...r, busy: !!a, until: a ? a.ends_at.slice(11) : null, customer: a ? a.customer : null };
    });
    const expiring = D.all("SELECT * FROM est_packages WHERE company_id=? AND status='active' AND valid_until IS NOT NULL AND valid_until <= ? ORDER BY valid_until", cid, addDays(d, 15)).map(pkgOut).filter(p => p.remaining > 0);
    return { day: d, updated_at: D.now(), sessions, done: sessions.filter(s => s.status === 'done').length, rooms, rooms_busy: rooms.filter(r => r.busy).length, expiring };
  });

  /* ----- avaliações (profissional) ----- */
  on('GET', '/aesthetics/evaluations', (ctx, req) => {
    needAny(ctx, 'aesthetics.clinical', 'aesthetics.manage'); const cid = ctx.company.id, clin = can(ctx, 'aesthetics.clinical'), cust = qs(req).get('customer');
    return { rows: D.all(`SELECT e.*, c.name AS customer, r.name AS professional, (SELECT count(*) FROM est_packages p WHERE p.evaluation_id=e.id) AS proposals FROM est_evaluations e JOIN customers c ON c.id=e.customer_id LEFT JOIN sch_resources r ON r.id=e.professional_id
      WHERE e.company_id=? AND e.archived_at IS NULL ${cust ? 'AND e.customer_id=?' : ''} ORDER BY e.created_at DESC LIMIT 300`, cid, ...(cust ? [cust] : []))
      // a recepção vê que houve avaliação e proposta, sem o conteúdo clínico
      .map(e => clin ? e : { id: e.id, customer_id: e.customer_id, customer: e.customer, professional: e.professional, status: e.status, proposals: e.proposals, created_at: e.created_at }) };
  });
  const readEval = (ctx, b) => ({ complaint: V.str(b.complaint, { name: 'Queixa', max: 2000 }), findings: V.str(b.findings, { name: 'Avaliação', max: 4000 }), suggestion: V.str(b.suggestion, { name: 'Sugestão', max: 2000 }),
    professional_id: b.professional_id ? getRes(ctx, b.professional_id, 'professional', 'Profissional').id : null });
  on('POST', '/aesthetics/evaluations', async (ctx, req) => {
    need(ctx, 'aesthetics.clinical'); const b = await readJson(req), c = getCustomer(ctx, b.customer_id), o = readEval(ctx, b), id = D.uuid(), t = D.now();
    if (!o.professional_id) { const me = D.get("SELECT id FROM sch_resources WHERE company_id=? AND kind='professional' AND user_id=? AND archived_at IS NULL", ctx.company.id, ctx.user.id); o.professional_id = me ? me.id : null; }
    const status = b.finish ? 'done' : 'draft';
    D.run('INSERT INTO est_evaluations (id, company_id, customer_id, professional_id, complaint, findings, suggestion, status, created_by, created_at, updated_by, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)', id, ctx.company.id, c.id, o.professional_id, o.complaint, o.findings, o.suggestion, status, ctx.user.id, t, ctx.user.id, t);
    LOG(ctx, req, 'create', 'est_evaluation', id, { cliente: c.name, situacao: status }); return { id, status };
  });
  on('PUT', '/aesthetics/evaluations/:id', async (ctx, req, P) => {
    need(ctx, 'aesthetics.clinical'); const e = D.get('SELECT * FROM est_evaluations WHERE id=? AND company_id=?', P.id, ctx.company.id); if (!e) fail(404, 'Avaliação não encontrada');
    if (e.status === 'done') fail(409, 'Avaliação concluída não muda. Registre uma nova avaliação.');
    const b = await readJson(req), o = readEval(ctx, b), status = b.finish ? 'done' : 'draft';
    D.run('UPDATE est_evaluations SET complaint=?, findings=?, suggestion=?, professional_id=COALESCE(?, professional_id), status=?, updated_by=?, updated_at=? WHERE id=?', o.complaint, o.findings, o.suggestion, o.professional_id, status, ctx.user.id, D.now(), e.id);
    LOG(ctx, req, 'update', 'est_evaluation', e.id, { situacao: [e.status, status] }); return { ok: true, status };
  });

  /* ----- pacotes: proposta, venda, saldos ----- */
  const readPkg = (ctx, b) => {
    const svc = b.service_id ? D.get('SELECT id, name FROM sch_services WHERE id=? AND company_id=? AND archived_at IS NULL', b.service_id, ctx.company.id) : null; if (b.service_id && !svc) fail(400, 'Serviço inválido');
    const total = int(b.total_sessions, 'Sessões', { min: 1, max: 200 }); if (!total) fail(400, 'Informe o número de sessões');
    return { service_id: svc ? svc.id : null, procedure: V.str(b.procedure, { name: 'Procedimento', max: 120 }) || (svc && svc.name) || fail(400, 'Informe o procedimento'),
      total_sessions: total, price_cents: int(b.price_cents, 'Valor', { def: 0 }), valid_until: V.date(b.valid_until, 'Validade'),
      room_id: b.room_id ? getRes(ctx, b.room_id, 'room', 'Sala').id : null, equipment_id: b.equipment_id ? getRes(ctx, b.equipment_id, 'equipment', 'Equipamento').id : null };
  };
  const insertPkg = (ctx, customerId, o, status, evalId) => {
    const id = D.uuid(), t = D.now();
    D.run('INSERT INTO est_packages (id, company_id, customer_id, evaluation_id, service_id, procedure, total_sessions, price_cents, room_id, equipment_id, valid_until, status, accepted_at, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      id, ctx.company.id, customerId, evalId || null, o.service_id, o.procedure, o.total_sessions, o.price_cents, o.room_id, o.equipment_id, o.valid_until, status, status === 'active' ? t : null, ctx.user.id, t, t);
    return id;
  };
  // Da avaliação sai uma proposta com sessões (o profissional ou a recepção monta; a recepção fecha a venda)
  on('POST', '/aesthetics/evaluations/:id/proposal', async (ctx, req, P) => {
    needAny(ctx, 'aesthetics.clinical', 'aesthetics.manage'); const e = D.get('SELECT * FROM est_evaluations WHERE id=? AND company_id=?', P.id, ctx.company.id); if (!e) fail(404, 'Avaliação não encontrada');
    const o = readPkg(ctx, await readJson(req)), id = insertPkg(ctx, e.customer_id, o, 'proposal', e.id);
    LOG(ctx, req, 'create', 'est_package', id, { proposta: o.procedure, sessoes: o.total_sessions, valor: o.price_cents }); return { id };
  });
  on('POST', '/aesthetics/packages', async (ctx, req) => {
    need(ctx, 'aesthetics.manage'); const b = await readJson(req), c = getCustomer(ctx, b.customer_id), o = readPkg(ctx, b), id = insertPkg(ctx, c.id, o, 'active');
    LOG(ctx, req, 'create', 'est_package', id, { cliente: c.name, sessoes: o.total_sessions, valor: o.price_cents }); return { id };
  });
  on('POST', '/aesthetics/packages/:id/accept', (ctx, req, P) => {
    need(ctx, 'aesthetics.manage'); const p = getPkg(ctx, P.id);
    const r = D.run("UPDATE est_packages SET status='active', accepted_at=?, updated_at=? WHERE id=? AND status='proposal'", D.now(), D.now(), p.id);
    if (!r.changes) fail(409, 'Só uma proposta pode ser aceita'); LOG(ctx, req, 'accept', 'est_package', p.id); return { ok: true };
  });
  on('POST', '/aesthetics/packages/:id/cancel', async (ctx, req, P) => {
    need(ctx, 'aesthetics.manage'); const p = getPkg(ctx, P.id), reason = V.str((await readJson(req)).reason, { name: 'Motivo', max: 300 });
    if (!['proposal', 'active'].includes(p.status)) fail(409, 'Pacote já encerrado');
    D.tx(() => {
      for (const s of D.all("SELECT * FROM est_sessions WHERE package_id=? AND status='scheduled'", p.id)) { D.run("UPDATE est_sessions SET status='canceled', updated_at=? WHERE id=?", D.now(), s.id); if (s.appointment_id) D.run("UPDATE sch_appointments SET status='canceled', cancel_reason=?, updated_at=? WHERE id=?", 'Pacote cancelado', D.now(), s.appointment_id); }
      D.run("UPDATE est_packages SET status='canceled', canceled_at=?, cancel_reason=?, updated_at=? WHERE id=?", D.now(), reason, D.now(), p.id);
    });
    LOG(ctx, req, 'cancel', 'est_package', p.id, { motivo: reason }); return { ok: true };
  });
  on('GET', '/aesthetics/packages', (ctx, req) => {
    need(ctx, 'aesthetics.view'); const q = qs(req), cid = ctx.company.id, st = q.get('status'), cust = q.get('customer'), exp = q.get('expiring') === '1';
    let where = 'company_id=?'; const a = [cid];
    if (st && PSTATUS[st]) { where += ' AND status=?'; a.push(st); } else if (!exp) where += " AND status IN ('proposal','active')";
    if (cust) { where += ' AND customer_id=?'; a.push(cust); }
    if (exp) { where += " AND status='active' AND valid_until IS NOT NULL AND valid_until <= ?"; a.push(addDays(today(), 15)); }
    return { rows: D.all(`SELECT * FROM est_packages WHERE ${where} ORDER BY created_at DESC LIMIT 300`, ...a).map(pkgOut).filter(p => !exp || p.remaining > 0) };
  });
  on('GET', '/aesthetics/packages/:id', (ctx, req, P) => {
    need(ctx, 'aesthetics.view'); const p = getPkg(ctx, P.id), cid = ctx.company.id;
    return { ...pkgOut(p), sessions: sessionRows(cid, 's.package_id=?', p.id), payments: D.all('SELECT id, amount_cents, method, paid_on, origin, created_at FROM est_payments WHERE package_id=? ORDER BY created_at', p.id).map(x => ({ ...x, method_label: METHODS[x.method] })),
      images: can(ctx, 'aesthetics.clinical') ? D.all('SELECT id, purpose, name, mime, size, taken_on, origin, created_at FROM est_images WHERE package_id=? AND archived_at IS NULL ORDER BY taken_on DESC', p.id) : null,
      consents: D.all('SELECT purpose, granted_by_name, created_at FROM est_image_consents WHERE company_id=? AND customer_id=? AND revoked_at IS NULL', cid, p.customer_id) };
  });

  /* ----- sessões: agendar (sala + equipamento), reagendar, concluir, cancelar ----- */
  on('POST', '/aesthetics/packages/:id/book', async (ctx, req, P) => {
    need(ctx, 'aesthetics.manage'); const cid = ctx.company.id, p = getPkg(ctx, P.id), b = await readJson(req);
    if (p.status !== 'active') fail(409, p.status === 'proposal' ? 'Aceite a proposta antes de agendar' : 'Pacote encerrado');
    if (balances(p).bookable <= 0) fail(409, 'Todas as sessões do pacote já estão agendadas ou realizadas');
    const Sch = require('./schedule');
    const o = Sch.readAppt(ctx, { ...b, service_id: b.service_id || p.service_id, customer_id: p.customer_id, room_id: b.room_id === undefined ? p.room_id : b.room_id, equipment_id: b.equipment_id === undefined ? p.equipment_id : b.equipment_id, title: `${p.procedure} (pacote)`, price_cents: 0 });
    const id = D.uuid(), t = D.now(); let appt;
    try {
      D.tx(() => {
        appt = Sch.insertAppt(cid, o, { created_by: ctx.user.id, status: 'confirmed', confirmed_at: t });
        D.run("INSERT INTO est_sessions (id, company_id, package_id, appointment_id, status, created_by, created_at, updated_at) VALUES (?,?,?,?,'scheduled',?,?,?)", id, cid, p.id, appt, ctx.user.id, t, t);
      });
    } catch (e) { if (/sch_conflict/.test(e.message || '')) conflict(cid, o); throw e; }
    LOG(ctx, req, 'book', 'est_session', id, { pacote: p.procedure, inicio: o.starts_at }); return { id, appointment_id: appt };
  });
  const getSession = (ctx, id) => { const s = D.get('SELECT * FROM est_sessions WHERE id=? AND company_id=?', id, ctx.company.id); if (!s) fail(404, 'Sessão não encontrada'); return s; };
  on('POST', '/aesthetics/sessions/:id/reschedule', async (ctx, req, P) => {
    need(ctx, 'aesthetics.manage'); const cid = ctx.company.id, s = getSession(ctx, P.id), b = await readJson(req);
    if (s.status !== 'scheduled' || !s.appointment_id) fail(409, 'Só sessões agendadas podem ser reagendadas');
    const a = D.get('SELECT * FROM sch_appointments WHERE id=?', s.appointment_id);
    const date = V.date(b.date, 'Data') || fail(400, 'Escolha a data'); if (!/^\d{2}:\d{2}$/.test(b.time || '')) fail(400, 'Horário inválido');
    const dur = (Date.parse(a.ends_at + ':00Z') - Date.parse(a.starts_at + ':00Z')) / 6e4, starts = `${date}T${b.time}`, ends = addMin(starts, dur);
    const o = { resource_id: b.resource_id ? getRes(ctx, b.resource_id, 'professional', 'Profissional').id : a.resource_id, room_id: b.room_id === undefined ? a.room_id : (b.room_id ? getRes(ctx, b.room_id, 'room', 'Sala').id : null),
      equipment_id: b.equipment_id === undefined ? a.equipment_id : (b.equipment_id ? getRes(ctx, b.equipment_id, 'equipment', 'Equipamento').id : null), starts_at: starts, ends_at: ends };
    try { D.run('UPDATE sch_appointments SET resource_id=?, room_id=?, equipment_id=?, starts_at=?, ends_at=?, updated_at=? WHERE id=?', o.resource_id, o.room_id, o.equipment_id, o.starts_at, o.ends_at, D.now(), a.id); }
    catch (e) { if (/sch_conflict/.test(e.message || '')) conflict(cid, o, a.id); throw e; }
    D.run('UPDATE est_sessions SET updated_at=? WHERE id=?', D.now(), s.id);
    LOG(ctx, req, 'reschedule', 'est_session', s.id, { de: a.starts_at, para: starts }); return { ok: true };   // reagendar não mexe no saldo
  });
  // Concluir a sessão baixa o saldo operacional; repetir o pedido não baixa duas vezes
  on('POST', '/aesthetics/sessions/:id/done', async (ctx, req, P) => {
    needAny(ctx, 'aesthetics.clinical', 'aesthetics.manage'); const s = getSession(ctx, P.id), b = await readJson(req);
    if (s.status === 'done') return { ok: true, already: true, ...balances(getPkg(ctx, s.package_id)) };
    if (s.status !== 'scheduled') fail(409, 'Sessão cancelada');
    const p = getPkg(ctx, s.package_id);
    D.tx(() => {
      const r = D.run("UPDATE est_sessions SET status='done', done_on=?, done_by=?, notes=?, updated_at=? WHERE id=? AND status='scheduled'", today(), ctx.user.id, V.str(b.notes, { name: 'Observação', max: 1000 }), D.now(), s.id);
      if (!r.changes) return;
      if (s.appointment_id) D.run("UPDATE sch_appointments SET status='done', updated_at=? WHERE id=? AND status<>'canceled'", D.now(), s.appointment_id);
      if (balances(p).remaining <= 0) D.run("UPDATE est_packages SET status='finished', updated_at=? WHERE id=? AND status='active'", D.now(), p.id);
    });
    LOG(ctx, req, 'done', 'est_session', s.id, { pacote: p.procedure }); return { ok: true, ...balances(getPkg(ctx, p.id)) };
  });
  on('POST', '/aesthetics/sessions/:id/cancel', async (ctx, req, P) => {
    need(ctx, 'aesthetics.manage'); const s = getSession(ctx, P.id), reason = V.str((await readJson(req)).reason, { name: 'Motivo', max: 300 });
    if (s.status !== 'scheduled') fail(409, 'Só sessões agendadas podem ser canceladas');
    D.tx(() => { D.run("UPDATE est_sessions SET status='canceled', notes=?, updated_at=? WHERE id=?", reason, D.now(), s.id); if (s.appointment_id) D.run("UPDATE sch_appointments SET status='canceled', cancel_reason=?, updated_at=? WHERE id=?", reason || 'Sessão cancelada', D.now(), s.appointment_id); });
    LOG(ctx, req, 'cancel', 'est_session', s.id, { motivo: reason }); return { ok: true };   // a sessão volta para o saldo agendável
  });

  /* ----- pagamentos (saldo financeiro) ----- */
  on('POST', '/aesthetics/packages/:id/payments', async (ctx, req, P) => {
    need(ctx, 'aesthetics.manage'); const p = getPkg(ctx, P.id), b = await readJson(req);
    if (p.status === 'canceled') fail(409, 'Pacote cancelado');
    const amount = int(b.amount_cents, 'Valor', { min: 1 }); if (!amount) fail(400, 'Informe o valor');
    if (amount > balances(p).due_cents) fail(400, 'O valor é maior que o saldo a pagar do pacote');
    const method = V.oneOf(b.method, Object.keys(METHODS), 'Forma de pagamento'), id = D.uuid();
    D.tx(() => {
      const fe = ctx.modules.active.has('finance') ? income(ctx, { amount, description: `Estética · ${p.procedure} · pagamento`, customer_id: p.customer_id }) : null;
      D.run('INSERT INTO est_payments (id, company_id, package_id, amount_cents, method, paid_on, fin_entry_id, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)', id, ctx.company.id, p.id, amount, method, today(), fe, ctx.user.id, D.now());
    });
    LOG(ctx, req, 'pay', 'est_package', p.id, { valor: amount, forma: method }); return { id, ...balances(getPkg(ctx, p.id)) };
  });

  /* ----- autorização e imagens ----- */
  on('POST', '/aesthetics/customers/:id/consents', async (ctx, req, P) => {
    needAny(ctx, 'aesthetics.manage', 'aesthetics.clinical'); const c = getCustomer(ctx, P.id), b = await readJson(req), purpose = V.oneOf(b.purpose, Object.keys(PURPOSES), 'Finalidade');
    if (b.revoke) { const r = D.run('UPDATE est_image_consents SET revoked_at=?, revoked_by=? WHERE company_id=? AND customer_id=? AND purpose=? AND revoked_at IS NULL', D.now(), ctx.user.id, ctx.company.id, c.id, purpose); LOG(ctx, req, 'revoke', 'est_consent', c.id, { finalidade: purpose }); return { ok: true, revoked: r.changes }; }
    if (consentOf(ctx.company.id, c.id, purpose)) return { ok: true, already: true };
    const id = D.uuid(); D.run('INSERT INTO est_image_consents (id, company_id, customer_id, purpose, granted_by_name, created_by, created_at) VALUES (?,?,?,?,?,?,?)', id, ctx.company.id, c.id, purpose, V.str(b.granted_by_name, { name: 'Quem autorizou', required: true, max: 120 }), ctx.user.id, D.now());
    LOG(ctx, req, 'grant', 'est_consent', c.id, { finalidade: purpose }); return { id };
  });
  on('POST', '/aesthetics/packages/:id/images', async (ctx, req, P) => {
    need(ctx, 'aesthetics.clinical'); const p = getPkg(ctx, P.id), b = await readJson(req, 5e6);
    const id = importImage(ctx, { ...b, package_ref: '__pkg' }, new Map([['__pkg', p.id]]));
    D.run("UPDATE est_images SET origin='manual', session_id=? WHERE id=?", b.session_id && getSession(ctx, b.session_id).package_id === p.id ? b.session_id : null, id);
    LOG(ctx, req, 'upload', 'est_image', id, { finalidade: b.purpose }); return { id };
  });
  on('GET', '/aesthetics/images/:id', (ctx, req, P) => {
    need(ctx, 'aesthetics.clinical'); const im = D.get('SELECT * FROM est_images WHERE id=? AND company_id=? AND archived_at IS NULL', P.id, ctx.company.id); if (!im) fail(404, 'Imagem não encontrada');
    if (!consentOf(ctx.company.id, im.customer_id, im.purpose)) fail(403, 'A autorização desta finalidade foi revogada pelo cliente');
    LOG(ctx, req, 'view', 'est_image', im.id); return { id: im.id, purpose: im.purpose, taken_on: im.taken_on, data: `data:${im.mime};base64,${im.data}` };
  });

  /* ----- importação conferida ----- */
  on('POST', '/aesthetics/imports', async (ctx, req) => {
    need(ctx, 'aesthetics.import'); const b = await readJson(req, 25e6), cid = ctx.company.id, id = D.uuid(), t = D.now(), refs = new Map();
    const rows = k => (Array.isArray(b[k]) ? b[k] : []).slice(0, 2000);
    D.run('INSERT INTO est_imports (id, company_id, created_by, created_at) VALUES (?,?,?,?)', id, cid, ctx.user.id, t);
    // cada linha é gravada sozinha: o que deu certo fica; o que falhou fica com o motivo para reprocessar
    for (const [kind, key] of [['package', 'packages'], ['session', 'sessions'], ['image', 'images']]) for (const x of rows(key)) {
      const ref = String((kind === 'package' ? x.ref : kind === 'image' ? x.name : x.date) || x.package_ref || '').slice(0, 160) || null, parent = kind === 'package' ? null : String(x.package_ref || '').slice(0, 160) || null;
      let created = null, err = null;
      try { D.tx(() => { created = IMPORTERS[kind](ctx, x, refs); }); if (kind === 'package' && x.ref) refs.set(String(x.ref), created); }
      catch (e) { err = (e.status ? e.message : 'Erro ao gravar').slice(0, 300); }
      D.run('INSERT INTO est_import_items (id, company_id, import_id, kind, ref, parent_ref, status, error, created_id, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)', D.uuid(), cid, id, kind, ref, parent, err ? 'error' : 'ok', err, created, D.now());
    }
    const out = importOut(cid, id); LOG(ctx, req, 'import', 'est_import', id, out.counts); return out;
  });
  on('GET', '/aesthetics/imports/:id', (ctx, req, P) => { need(ctx, 'aesthetics.import'); return importOut(ctx.company.id, P.id); });
  // Reprocessa só o item rejeitado (com o dado corrigido); os itens já gravados não são tocados
  on('POST', '/aesthetics/imports/:id/items/:item/retry', async (ctx, req, P) => {
    need(ctx, 'aesthetics.import'); const cid = ctx.company.id, imp = importOut(cid, P.id);
    const it = imp.items.find(i => i.id === P.item); if (!it) fail(404, 'Item não encontrado'); if (it.status === 'ok') return imp;
    const b = await readJson(req, 5e6), refs = new Map(imp.items.filter(i => i.kind === 'package' && i.status === 'ok').map(i => [i.ref, i.created_id]));
    let created = null, err = null;
    const fix = it.kind === 'package' ? { ...b, ref: it.ref } : it.kind === 'image' ? { ...b, package_ref: it.parent_ref, name: b.name || it.ref } : { ...b, package_ref: it.parent_ref, date: b.date || it.ref };
    try { D.tx(() => { created = IMPORTERS[it.kind](ctx, fix, refs); }); } catch (e) { err = (e.status ? e.message : 'Erro ao gravar').slice(0, 300); }
    D.run('UPDATE est_import_items SET status=?, error=?, created_id=?, attempts=attempts+1, updated_at=? WHERE id=?', err ? 'error' : 'ok', err, created, D.now(), it.id);
    LOG(ctx, req, 'retry', 'est_import', imp.id, { item: it.ref, resultado: err ? 'erro' : 'ok' }); return importOut(cid, imp.id);
  });
  on('POST', '/aesthetics/imports/:id/release', (ctx, req, P) => {
    need(ctx, 'aesthetics.import'); const imp = importOut(ctx.company.id, P.id);
    const r = D.run("UPDATE est_imports SET status='released', released_at=?, released_by=? WHERE id=? AND status='review'", D.now(), ctx.user.id, imp.id);
    LOG(ctx, req, 'release', 'est_import', imp.id, { ...imp.counts, erros_pendentes: imp.errors }); return { ok: true, released: !!r.changes, pending_errors: imp.errors };
  });

  /* ----- indicadores (gestor) ----- */
  on('GET', '/aesthetics/indicators', (ctx, req) => {
    need(ctx, 'aesthetics.finance'); const q = qs(req), cid = ctx.company.id, to = V.date(q.get('to'), 'Até') || today(), from = V.date(q.get('from'), 'De') || to.slice(0, 8) + '01';
    if (from > to) fail(400, 'Período inválido');
    // pacotes vendidos no período: sessões realizadas ÷ sessões vendidas, por pacote e no total
    const pk = D.all("SELECT * FROM est_packages WHERE company_id=? AND status IN ('active','finished') AND substr(COALESCE(accepted_at, created_at),1,10) BETWEEN ? AND ? ORDER BY created_at DESC", cid, from, to).map(p => {
      const done = D.get("SELECT count(*) n FROM est_sessions WHERE package_id=? AND status='done'", p.id).n;
      return { id: p.id, procedure: p.procedure, customer: (D.get('SELECT name FROM customers WHERE id=?', p.customer_id) || {}).name, sold: p.total_sessions, done, ratio: Math.round(done / p.total_sessions * 100) / 100, origin: p.origin };
    });
    const sold = pk.reduce((a, p) => a + p.sold, 0), done = pk.reduce((a, p) => a + p.done, 0);
    // receita do período: pagamentos registrados no app (saldos importados de outro sistema não são receita do período)
    const rev = D.get("SELECT COALESCE(sum(y.amount_cents),0) n, count(*) c FROM est_payments y WHERE y.company_id=? AND y.origin='manual' AND y.paid_on BETWEEN ? AND ?", cid, from, to);
    const unit = D.get('SELECT name FROM units WHERE company_id=? AND archived_at IS NULL ORDER BY is_primary DESC, created_at LIMIT 1', cid);
    return { from, to, unit: unit ? unit.name : null, sessions_sold: sold, sessions_done: done, ratio: sold ? Math.round(done / sold * 100) / 100 : null, packages: pk, revenue_cents: rev.n, payments: rev.c };
  });
}

function summary(ctx) {
  const cid = ctx.company.id;
  return { sessions_today: D.get("SELECT count(*) n FROM est_sessions s JOIN sch_appointments a ON a.id=s.appointment_id WHERE s.company_id=? AND s.status<>'canceled' AND substr(a.starts_at,1,10)=?", cid, today()).n,
    expiring: D.get("SELECT count(*) n FROM est_packages WHERE company_id=? AND status='active' AND valid_until IS NOT NULL AND valid_until <= ?", cid, addDays(today(), 15)).n };
}
module.exports = { register, summary, PURPOSES };
