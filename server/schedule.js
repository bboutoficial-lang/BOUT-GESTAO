'use strict';
// BOUT Schedule: agenda por profissional, sala e equipamento; serviços (preço e duração); horários de funcionamento;
// bloqueios, férias e feriados; agendamentos (recorrentes, confirmação, remarcação, cancelamento e falta);
// lista de espera; histórico por cliente; cobrança no BOUT Finance sem duplicar; página pública de agendamento.
// Horários no horário local da empresa (Brasília), formato AAAA-MM-DDTHH:MM. Conflitos barrados no banco (gatilhos).
const crypto = require('crypto');
const D = require('./db');
const { fail, readJson, ipOf, rateLimit, send, V, HttpError } = require('./http');
const { can, need } = require('./access');
const audit = require('./audit');
const captcha = require('./captcha');
const mail = require('./mail');

const TZ = -3 * 36e5;
const nowLocal = () => new Date(Date.now() + TZ).toISOString().slice(0, 16);
const todayLocal = () => nowLocal().slice(0, 10);
const LOG = (ctx, req, action, entity, id, changes) => audit.log({ companyId: ctx.company.id, userId: ctx.user ? ctx.user.id : null, action, entity, entityId: id, changes, ip: ipOf(req) });
const notify = (companyId, userId, n) => D.run('INSERT OR IGNORE INTO notifications (id, company_id, user_id, kind, title, body, link, dedupe_key, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
  D.uuid(), companyId, userId, n.kind, n.title, n.body || null, n.link || null, n.dedupe || null, D.now());
const qs = req => new URL(req.url, 'http://x').searchParams;

/* ---------- horário ---------- */
const isDate = v => /^\d{4}-\d{2}-\d{2}$/.test(v || '') && !isNaN(Date.parse(v + 'T00:00:00Z'));
const isTime = v => /^([01]\d|2[0-3]):[0-5]\d$/.test(v || '');
const ts = (date, min) => new Date(Date.parse(date + 'T00:00:00Z') + min * 6e4).toISOString().slice(0, 16);
const addMin = (stamp, min) => new Date(Date.parse(stamp + ':00Z') + min * 6e4).toISOString().slice(0, 16);
const toMin = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const hhmm = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const weekday = date => new Date(date + 'T12:00:00Z').getUTCDay();
const addDays = (date, n) => new Date(Date.parse(date + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
function addMonths(date, n) {
  const [y, m, d] = date.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, 1)), last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(d, last)); return t.toISOString().slice(0, 10);
}
const fmtBr = stamp => `${stamp.slice(8, 10)}/${stamp.slice(5, 7)}/${stamp.slice(0, 4)} às ${stamp.slice(11, 16)}`;
const conflictMsg = 'Esse horário já está ocupado (profissional, sala ou equipamento). Escolha outro horário.';
function runSafe(fn) {
  try { return fn(); } catch (e) { if (/sch_conflict/.test(e.message || '')) fail(409, conflictMsg); throw e; }
}

/* ---------- estrutura inicial ---------- */
function ensureSetup(ctx) {
  const cid = ctx.company.id;
  if (D.get('SELECT 1 FROM sch_settings WHERE company_id=?', cid)) return;
  D.tx(() => {
    if (D.get('SELECT 1 FROM sch_settings WHERE company_id=?', cid)) return;
    const t = D.now();
    D.run('INSERT INTO sch_settings (company_id, title, updated_at) VALUES (?,?,?)', cid, ctx.company.name.slice(0, 80), t);
    // Horário padrão (editável): segunda a sexta 08:00–18:00, sábado 08:00–12:00
    for (const wd of [1, 2, 3, 4, 5]) D.run('INSERT INTO sch_hours (id, company_id, resource_id, weekday, start_min, end_min) VALUES (?,?,?,?,?,?)', D.uuid(), cid, null, wd, 480, 1080);
    D.run('INSERT INTO sch_hours (id, company_id, resource_id, weekday, start_min, end_min) VALUES (?,?,?,?,?,?)', D.uuid(), cid, null, 6, 480, 720);
    // Primeiro profissional: quem ativou a agenda (pode renomear, arquivar ou ligar a outra pessoa)
    if (!D.get("SELECT 1 FROM sch_resources WHERE company_id=? AND kind='professional'", cid) && ctx.user)
      D.run('INSERT INTO sch_resources (id, company_id, kind, name, user_id, color, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)', D.uuid(), cid, 'professional', ctx.user.name.slice(0, 80), ctx.user.id, '#2563eb', t, t);
  });
}

/* ---------- escopo: quem só vê a própria agenda ---------- */
function myResourceIds(ctx) { return D.all("SELECT id FROM sch_resources WHERE company_id=? AND kind='professional' AND user_id=?", ctx.company.id, ctx.user.id).map(r => r.id); }
function resourceScope(ctx) {
  if (can(ctx, 'schedule.view_all')) return null;
  return new Set(myResourceIds(ctx));
}
function loadAppt(ctx, id) {
  const a = D.get('SELECT * FROM sch_appointments WHERE id=? AND company_id=?', id, ctx.company.id);
  const sc = resourceScope(ctx);
  if (!a || (sc && !sc.has(a.resource_id))) fail(404, 'Agendamento não encontrado');
  return a;
}

/* ---------- disponibilidade ---------- */
function hoursFor(cid, resourceId, wd) {
  const own = D.all('SELECT start_min, end_min FROM sch_hours WHERE company_id=? AND resource_id=? AND weekday=? ORDER BY start_min', cid, resourceId, wd);
  if (own.length || D.get('SELECT 1 FROM sch_hours WHERE company_id=? AND resource_id=? LIMIT 1', cid, resourceId)) return own; // tem horário próprio (mesmo que não trabalhe nesse dia)
  return D.all('SELECT start_min, end_min FROM sch_hours WHERE company_id=? AND resource_id IS NULL AND weekday=? ORDER BY start_min', cid, wd);
}
function busyFor(cid, resourceId, from, to) {
  const appts = D.all("SELECT starts_at s, ends_at e FROM sch_appointments WHERE company_id=? AND status<>'canceled' AND (resource_id=? OR room_id=? OR equipment_id=?) AND starts_at < ? AND ends_at > ?", cid, resourceId, resourceId, resourceId, to, from);
  const blocks = D.all('SELECT starts_at s, ends_at e FROM sch_blocks WHERE company_id=? AND archived_at IS NULL AND (resource_id IS NULL OR resource_id=?) AND starts_at < ? AND ends_at > ?', cid, resourceId, to, from);
  return { appts, blocks };
}
// Checa um intervalo para um profissional: dentro do expediente, sem bloqueio. (Conflito com outros agendamentos fica com o banco.)
function availabilityIssues(cid, resourceId, start, end) {
  const date = start.slice(0, 10), issues = [];
  if (end.slice(0, 10) !== date && end.slice(11) !== '00:00') issues.push('passa da meia-noite');
  const hrs = hoursFor(cid, resourceId, weekday(date));
  const s = toMin(start.slice(11)), e = end.slice(0, 10) === date ? toMin(end.slice(11)) : 1440;
  if (!hrs.some(h => h.start_min <= s && h.end_min >= e)) issues.push('fora do horário de atendimento');
  if (busyFor(cid, resourceId, start, end).blocks.length) issues.push('em um bloqueio, férias ou feriado');
  return issues;
}
function freeSlots(cid, date, duration, resourceIds, step, minStart) {
  const out = new Map(); // HH:MM -> [resourceIds]
  for (const rid of resourceIds) {
    const hrs = hoursFor(cid, rid, weekday(date));
    if (!hrs.length) continue;
    const { appts, blocks } = busyFor(cid, rid, ts(date, 0), ts(date, 1440));
    const taken = [...appts, ...blocks];
    for (const h of hrs) {
      for (let m = Math.ceil(h.start_min / step) * step; m + duration <= h.end_min; m += step) {
        const s = ts(date, m), e = ts(date, m + duration);
        if (minStart && s < minStart) continue;
        if (taken.some(x => x.s < e && x.e > s)) continue;
        const k = hhmm(m); if (!out.has(k)) out.set(k, []); out.get(k).push(rid);
      }
    }
  }
  return [...out.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([time, resources]) => ({ time, resources }));
}

/* ---------- validações ---------- */
const own = (table, id, cid, label, extra = '') => {
  if (!id) return null;
  if (!D.get(`SELECT 1 FROM ${table} WHERE id=? AND company_id=? ${extra}`, id, cid)) fail(400, `${label} inválido(a)`);
  return id;
};
function findOrCreateCustomer(cid, c, userId, unitId) {
  const name = V.str(c.name, { name: 'Nome do cliente', required: true, max: 120 });
  const email = c.email ? V.email(c.email, false) : null;
  const phone = V.str(c.phone, { name: 'Telefone', max: 30 });
  const digits = phone ? phone.replace(/\D/g, '') : '';
  let found = email ? D.get('SELECT id FROM customers WHERE company_id=? AND archived_at IS NULL AND lower(email)=?', cid, email) : null;
  if (!found && digits.length >= 8) found = D.all('SELECT id, phone FROM customers WHERE company_id=? AND archived_at IS NULL AND phone IS NOT NULL', cid).find(x => x.phone.replace(/\D/g, '').endsWith(digits.slice(-8)));
  if (found) return found.id;
  const id = D.uuid(), t = D.now();
  D.run('INSERT INTO customers (id, company_id, unit_id, kind, name, email, phone, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)', id, cid, unitId || null, 'pf', name, email, phone, userId || null, t, t);
  return id;
}

/* ---------- cadastros (profissionais/salas/equipamentos e serviços) ---------- */
function readResource(ctx, b, old) {
  const cid = ctx.company.id;
  const o = { kind: old ? old.kind : V.oneOf(b.kind, ['professional', 'room', 'equipment'], 'Tipo'),
    name: V.str(b.name, { name: 'Nome', required: true, max: 80 }), unit_id: own('units', b.unit_id || null, cid, 'Unidade'),
    color: b.color ? (/^#[0-9a-fA-F]{6}$/.test(b.color) ? b.color : fail(400, 'Cor inválida')) : null,
    public_booking: V.bool(b.public_booking) ?? 1, user_id: null };
  if (o.kind === 'professional' && b.user_id) {
    if (!D.get("SELECT 1 FROM memberships WHERE company_id=? AND user_id=? AND status='active'", cid, b.user_id)) fail(400, 'Colaborador inválido');
    o.user_id = b.user_id;
  }
  return o;
}
function readService(ctx, b) {
  const dur = parseInt(b.duration_min, 10);
  if (!(dur >= 5 && dur <= 720)) fail(400, 'Duração entre 5 e 720 minutos');
  const price = b.price_cents === null || b.price_cents === undefined || b.price_cents === '' ? null : Number(b.price_cents);
  if (price !== null && !(Number.isInteger(price) && price >= 0 && price <= 1e10)) fail(400, 'Preço inválido');
  const ids = Array.isArray(b.resource_ids) ? [...new Set(b.resource_ids)].slice(0, 200) : [];
  for (const r of ids) own('sch_resources', r, ctx.company.id, 'Profissional', "AND kind='professional'");
  return { o: { name: V.str(b.name, { name: 'Nome do serviço', required: true, max: 100 }), duration_min: dur, price_cents: price,
    description: V.str(b.description, { name: 'Descrição', max: 500 }), public_booking: V.bool(b.public_booking) ?? 1 }, ids };
}

/* ---------- agendamento ---------- */
function readAppt(ctx, b, old) {
  const cid = ctx.company.id;
  const resource_id = own('sch_resources', b.resource_id || (old && old.resource_id), cid, 'Profissional', "AND kind='professional'") || fail(400, 'Escolha o profissional');
  const sc = resourceScope(ctx); if (sc && !sc.has(resource_id)) fail(403, 'Você só pode agendar na sua própria agenda');
  const service_id = own('sch_services', b.service_id || null, cid, 'Serviço');
  const svc = service_id ? D.get('SELECT * FROM sch_services WHERE id=?', service_id) : null;
  const date = V.date(b.date, 'Data') || fail(400, 'Escolha a data');
  if (!isTime(b.time)) fail(400, 'Horário inválido');
  const dur = b.duration_min ? parseInt(b.duration_min, 10) : svc ? svc.duration_min : 30;
  if (!(dur >= 5 && dur <= 720)) fail(400, 'Duração entre 5 e 720 minutos');
  const starts_at = ts(date, toMin(b.time)), ends_at = addMin(starts_at, dur);
  const room_id = own('sch_resources', b.room_id || null, cid, 'Sala', "AND kind='room'");
  const equipment_id = own('sch_resources', b.equipment_id || null, cid, 'Equipamento', "AND kind='equipment'");
  let price = b.price_cents === undefined ? (old ? old.price_cents : svc ? svc.price_cents : null) : b.price_cents === null || b.price_cents === '' ? null : Number(b.price_cents);
  if (price !== null && !(Number.isInteger(price) && price >= 0 && price <= 1e10)) fail(400, 'Valor inválido');
  let customer_id = own('customers', b.customer_id || null, cid, 'Cliente');
  const title = V.str(b.title, { name: 'Título', max: 160 }) || (svc ? svc.name : null) || (old && old.title) || 'Atendimento';
  return { resource_id, service_id, customer_id, room_id, equipment_id, starts_at, ends_at, price_cents: price, title,
    notes: V.str(b.notes, { name: 'Observações', max: 2000 }), unit_id: own('units', b.unit_id || null, cid, 'Unidade') };
}
const APPT_COLS = ['resource_id', 'service_id', 'customer_id', 'room_id', 'equipment_id', 'starts_at', 'ends_at', 'price_cents', 'title', 'notes', 'unit_id'];
function insertAppt(cid, o, extra) {
  const id = D.uuid(), t = D.now(), row = { status: 'scheduled', source: 'internal', recurrence_id: null, created_by: null, confirmed_at: null, cancel_token_hash: null, ...o, ...extra };
  const cols = [...APPT_COLS, 'status', 'source', 'recurrence_id', 'created_by', 'confirmed_at', 'cancel_token_hash'];
  D.run(`INSERT INTO sch_appointments (id, company_id, ${cols.join(',')}, created_at, updated_at) VALUES (?,?,${cols.map(() => '?').join(',')},?,?)`, id, cid, ...cols.map(k => row[k] ?? null), t, t);
  return id;
}
const APPT_SELECT = `SELECT a.id, a.title, a.starts_at, a.ends_at, a.status, a.price_cents, a.notes, a.source, a.resource_id, a.room_id, a.equipment_id, a.service_id, a.customer_id,
  a.recurrence_id, a.fin_entry_id, a.confirmed_at, a.cancel_reason, r.name AS resource, r.color, s.name AS service, c.name AS customer, c.phone AS customer_phone,
  rm.name AS room, eq.name AS equipment
  FROM sch_appointments a JOIN sch_resources r ON r.id=a.resource_id LEFT JOIN sch_services s ON s.id=a.service_id LEFT JOIN customers c ON c.id=a.customer_id
  LEFT JOIN sch_resources rm ON rm.id=a.room_id LEFT JOIN sch_resources eq ON eq.id=a.equipment_id`;

function register(on) {
  /* ----- configuração ----- */
  on('GET', '/schedule/setup', ctx => {
    need(ctx, 'schedule.view'); ensureSetup(ctx);
    const cid = ctx.company.id;
    const services = D.all('SELECT * FROM sch_services WHERE company_id=? ORDER BY archived_at IS NOT NULL, name COLLATE NOCASE', cid);
    const links = D.all('SELECT sr.service_id, sr.resource_id FROM sch_service_resources sr JOIN sch_services s ON s.id=sr.service_id WHERE s.company_id=?', cid);
    for (const s of services) s.resource_ids = links.filter(l => l.service_id === s.id).map(l => l.resource_id);
    const settings = D.get('SELECT * FROM sch_settings WHERE company_id=?', cid);
    return { today: todayLocal(), now: nowLocal(),
      resources: D.all('SELECT r.*, u.name AS user_name FROM sch_resources r LEFT JOIN users u ON u.id=r.user_id WHERE r.company_id=? ORDER BY r.kind, r.archived_at IS NOT NULL, r.name COLLATE NOCASE', cid),
      services, hours: D.all('SELECT resource_id, weekday, start_min, end_min FROM sch_hours WHERE company_id=? ORDER BY weekday, start_min', cid),
      blocks: D.all('SELECT b.*, r.name AS resource FROM sch_blocks b LEFT JOIN sch_resources r ON r.id=b.resource_id WHERE b.company_id=? AND b.archived_at IS NULL AND b.ends_at >= ? ORDER BY b.starts_at LIMIT 100', cid, nowLocal()),
      settings, public_url: settings.slug ? `${(process.env.PUBLIC_URL || '').replace(/\/$/, '')}/agendar/${settings.slug}` : null,
      members: can(ctx, 'schedule.settings') ? D.all("SELECT u.id, u.name FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.company_id=? AND m.status='active' ORDER BY u.name", cid) : [],
      my_resources: myResourceIds(ctx), can: { all: can(ctx, 'schedule.view_all'), manage: can(ctx, 'schedule.manage'), settings: can(ctx, 'schedule.settings'),
        charge: can(ctx, 'finance.manage') } };
  });
  on('POST', '/schedule/resources', async (ctx, req) => {
    need(ctx, 'schedule.settings'); ensureSetup(ctx);
    const o = readResource(ctx, await readJson(req)), id = D.uuid(), t = D.now();
    if (o.kind === 'professional') require('./limits').check(ctx.company.id, 'professionals');
    D.run('INSERT INTO sch_resources (id, company_id, unit_id, kind, name, user_id, color, public_booking, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)', id, ctx.company.id, o.unit_id, o.kind, o.name, o.user_id, o.color, o.public_booking, t, t);
    LOG(ctx, req, 'create', 'sch_resource', id, audit.diff(null, o)); return { id };
  });
  on('PUT', '/schedule/resources/:id', async (ctx, req, P) => {
    need(ctx, 'schedule.settings');
    const old = D.get('SELECT * FROM sch_resources WHERE id=? AND company_id=?', P.id, ctx.company.id); if (!old) fail(404, 'Registro não encontrado');
    const o = readResource(ctx, await readJson(req), old);
    D.run('UPDATE sch_resources SET name=?, unit_id=?, user_id=?, color=?, public_booking=?, updated_at=? WHERE id=?', o.name, o.unit_id, o.user_id, o.color, o.public_booking, D.now(), old.id);
    LOG(ctx, req, 'update', 'sch_resource', old.id, audit.diff(old, o)); return { ok: true };
  });
  on('POST', '/schedule/resources/:id/archive', async (ctx, req, P) => {
    need(ctx, 'schedule.settings');
    const b = await readJson(req);
    if (b.restore && D.get("SELECT 1 FROM sch_resources WHERE id=? AND company_id=? AND kind='professional' AND archived_at IS NOT NULL", P.id, ctx.company.id)) require('./limits').check(ctx.company.id, 'professionals');
    const r = D.run('UPDATE sch_resources SET archived_at=?, updated_at=? WHERE id=? AND company_id=?', b.restore ? null : D.now(), D.now(), P.id, ctx.company.id);
    if (!r.changes) fail(404, 'Registro não encontrado');
    LOG(ctx, req, b.restore ? 'restore' : 'archive', 'sch_resource', P.id); return { ok: true };
  });
  on('POST', '/schedule/services', async (ctx, req) => {
    need(ctx, 'schedule.settings'); ensureSetup(ctx);
    const { o, ids } = readService(ctx, await readJson(req)), id = D.uuid(), t = D.now();
    D.tx(() => {
      D.run('INSERT INTO sch_services (id, company_id, name, duration_min, price_cents, description, public_booking, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)', id, ctx.company.id, o.name, o.duration_min, o.price_cents, o.description, o.public_booking, t, t);
      for (const r of ids) D.run('INSERT INTO sch_service_resources (service_id, resource_id) VALUES (?,?)', id, r);
    });
    LOG(ctx, req, 'create', 'sch_service', id, audit.diff(null, o)); return { id };
  });
  on('PUT', '/schedule/services/:id', async (ctx, req, P) => {
    need(ctx, 'schedule.settings');
    const old = D.get('SELECT * FROM sch_services WHERE id=? AND company_id=?', P.id, ctx.company.id); if (!old) fail(404, 'Serviço não encontrado');
    const { o, ids } = readService(ctx, await readJson(req));
    D.tx(() => {
      D.run('UPDATE sch_services SET name=?, duration_min=?, price_cents=?, description=?, public_booking=?, updated_at=? WHERE id=?', o.name, o.duration_min, o.price_cents, o.description, o.public_booking, D.now(), old.id);
      D.run('DELETE FROM sch_service_resources WHERE service_id=?', old.id);
      for (const r of ids) D.run('INSERT INTO sch_service_resources (service_id, resource_id) VALUES (?,?)', old.id, r);
    });
    LOG(ctx, req, 'update', 'sch_service', old.id, audit.diff(old, o)); return { ok: true };
  });
  on('POST', '/schedule/services/:id/archive', async (ctx, req, P) => {
    need(ctx, 'schedule.settings');
    const b = await readJson(req);
    const r = D.run('UPDATE sch_services SET archived_at=?, updated_at=? WHERE id=? AND company_id=?', b.restore ? null : D.now(), D.now(), P.id, ctx.company.id);
    if (!r.changes) fail(404, 'Serviço não encontrado');
    LOG(ctx, req, b.restore ? 'restore' : 'archive', 'sch_service', P.id); return { ok: true };
  });
  // Substitui os horários de um profissional (ou o padrão da empresa, resource_id vazio). Lista vazia em profissional = volta a usar o padrão.
  on('PUT', '/schedule/hours', async (ctx, req) => {
    need(ctx, 'schedule.settings'); ensureSetup(ctx);
    const b = await readJson(req), cid = ctx.company.id;
    const rid = own('sch_resources', b.resource_id || null, cid, 'Profissional');
    const list = Array.isArray(b.intervals) ? b.intervals.slice(0, 50) : fail(400, 'Horários inválidos');
    const rows = list.map(x => {
      const wd = parseInt(x.weekday, 10); if (!(wd >= 0 && wd <= 6)) fail(400, 'Dia da semana inválido');
      if (!isTime(x.start) || !(isTime(x.end) || x.end === '24:00')) fail(400, 'Horário inválido');
      const s = toMin(x.start), e = x.end === '24:00' ? 1440 : toMin(x.end); if (e <= s) fail(400, 'O fim precisa ser depois do início');
      return { wd, s, e };
    });
    for (const a of rows) for (const c of rows) if (a !== c && a.wd === c.wd && a.s < c.e && c.s < a.e) fail(400, 'Há intervalos sobrepostos no mesmo dia');
    D.tx(() => {
      D.run(`DELETE FROM sch_hours WHERE company_id=? AND resource_id ${rid ? '=?' : 'IS NULL'}`, ...(rid ? [cid, rid] : [cid]));
      for (const r of rows) D.run('INSERT INTO sch_hours (id, company_id, resource_id, weekday, start_min, end_min) VALUES (?,?,?,?,?,?)', D.uuid(), cid, rid, r.wd, r.s, r.e);
    });
    LOG(ctx, req, 'update', 'sch_hours', rid, { intervals: [null, rows.length] }); return { ok: true };
  });
  on('POST', '/schedule/blocks', async (ctx, req) => {
    need(ctx, 'schedule.settings'); ensureSetup(ctx);
    const b = await readJson(req), cid = ctx.company.id;
    const o = { kind: V.oneOf(b.kind, ['block', 'vacation', 'holiday'], 'Tipo', 'block'), resource_id: own('sch_resources', b.resource_id || null, cid, 'Profissional, sala ou equipamento'),
      reason: V.str(b.reason, { name: 'Motivo', max: 200 }) };
    if (!isDate(b.start_date) || !isDate(b.end_date)) fail(400, 'Datas inválidas');
    o.starts_at = ts(b.start_date, b.start_time ? (isTime(b.start_time) ? toMin(b.start_time) : fail(400, 'Hora inicial inválida')) : 0);
    o.ends_at = b.end_time ? ts(b.end_date, isTime(b.end_time) ? toMin(b.end_time) : fail(400, 'Hora final inválida')) : ts(addDays(b.end_date, 1), 0);
    if (o.ends_at <= o.starts_at) fail(400, 'O fim precisa ser depois do início');
    const id = D.uuid();
    D.run('INSERT INTO sch_blocks (id, company_id, resource_id, kind, starts_at, ends_at, reason, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)', id, cid, o.resource_id, o.kind, o.starts_at, o.ends_at, o.reason, ctx.user.id, D.now());
    const clash = D.get("SELECT count(*) n FROM sch_appointments WHERE company_id=? AND status IN ('scheduled','confirmed') AND starts_at < ? AND ends_at > ?" + (o.resource_id ? ' AND (resource_id=? OR room_id=? OR equipment_id=?)' : ''), cid, o.ends_at, o.starts_at, ...(o.resource_id ? [o.resource_id, o.resource_id, o.resource_id] : [])).n;
    LOG(ctx, req, 'create', 'sch_block', id, audit.diff(null, o)); return { id, appointments_in_period: clash };
  });
  on('POST', '/schedule/blocks/:id/archive', async (ctx, req, P) => {
    need(ctx, 'schedule.settings');
    const r = D.run('UPDATE sch_blocks SET archived_at=? WHERE id=? AND company_id=? AND archived_at IS NULL', D.now(), P.id, ctx.company.id);
    if (!r.changes) fail(404, 'Bloqueio não encontrado');
    LOG(ctx, req, 'archive', 'sch_block', P.id); return { ok: true };
  });
  on('PUT', '/schedule/settings', async (ctx, req) => {
    need(ctx, 'schedule.settings'); ensureSetup(ctx);
    const b = await readJson(req), cid = ctx.company.id;
    const slug = b.slug ? String(b.slug).trim().toLowerCase() : null;
    if (slug && !/^[a-z0-9](?:[a-z0-9-]{1,38})[a-z0-9]$/.test(slug)) fail(400, 'Endereço inválido: use de 3 a 40 letras minúsculas, números e hífens');
    if (slug && ['admin', 'api', 'entrar', 'app', 'bout', 'agendar'].includes(slug)) fail(400, 'Esse endereço é reservado');
    if (slug && D.get('SELECT 1 FROM sch_settings WHERE slug=? AND company_id<>?', slug, cid)) fail(409, 'Esse endereço já está em uso por outra empresa');
    const int = (v, name, min, max, def) => { if (v === undefined || v === null || v === '') return def; const n = parseInt(v, 10); if (!(n >= min && n <= max)) fail(400, `${name} inválido`); return n; };
    const o = { public_enabled: V.bool(b.public_enabled) ?? 0, slug, title: V.str(b.title, { name: 'Título', max: 80 }), intro: V.str(b.intro, { name: 'Apresentação', max: 500 }),
      min_notice_min: int(b.min_notice_min, 'Antecedência mínima', 0, 20160, 120), max_days_ahead: int(b.max_days_ahead, 'Prazo máximo', 1, 365, 30),
      slot_step_min: [5, 10, 15, 20, 30, 45, 60].includes(parseInt(b.slot_step_min, 10)) ? parseInt(b.slot_step_min, 10) : 30, auto_confirm: V.bool(b.auto_confirm) ?? 0 };
    if (o.public_enabled && !o.slug) fail(400, 'Escolha o endereço da página de agendamento');
    const old = D.get('SELECT * FROM sch_settings WHERE company_id=?', cid);
    D.run('UPDATE sch_settings SET public_enabled=?, slug=?, title=?, intro=?, min_notice_min=?, max_days_ahead=?, slot_step_min=?, auto_confirm=?, updated_at=? WHERE company_id=?',
      o.public_enabled, o.slug, o.title, o.intro, o.min_notice_min, o.max_days_ahead, o.slot_step_min, o.auto_confirm, D.now(), cid);
    LOG(ctx, req, 'update', 'sch_settings', cid, audit.diff(old, o)); return { ok: true };
  });

  /* ----- agenda ----- */
  on('GET', '/schedule/appointments', (ctx, req) => {
    need(ctx, 'schedule.view'); ensureSetup(ctx);
    const q = qs(req), cid = ctx.company.id;
    const from = q.get('from') || todayLocal(), to = q.get('to') || from;
    if (!isDate(from) || !isDate(to) || to < from) fail(400, 'Período inválido');
    if (Date.parse(to) - Date.parse(from) > 62 * 864e5) fail(400, 'Escolha no máximo 2 meses');
    const sc = resourceScope(ctx);
    let where = 'a.company_id=? AND a.starts_at < ? AND a.ends_at > ?'; const args = [cid, ts(addDays(to, 1), 0), ts(from, 0)];
    const rid = q.get('resource'); if (rid) { where += ' AND (a.resource_id=? OR a.room_id=? OR a.equipment_id=?)'; args.push(rid, rid, rid); }
    if (sc) { if (!sc.size) return { from, to, appointments: [], blocks: [], scope: 'mine' }; where += ` AND a.resource_id IN (${[...sc].map(() => '?').join(',')})`; args.push(...sc); }
    if (q.get('canceled') !== '1') where += " AND a.status<>'canceled'";
    const appointments = D.all(`${APPT_SELECT} WHERE ${where} ORDER BY a.starts_at`, ...args);
    const blocks = D.all('SELECT b.id, b.kind, b.starts_at, b.ends_at, b.reason, b.resource_id, r.name AS resource FROM sch_blocks b LEFT JOIN sch_resources r ON r.id=b.resource_id WHERE b.company_id=? AND b.archived_at IS NULL AND b.starts_at < ? AND b.ends_at > ? ORDER BY b.starts_at', cid, ts(addDays(to, 1), 0), ts(from, 0));
    return { from, to, appointments, blocks, scope: sc ? 'mine' : 'all', now: nowLocal(), bout: require('./universe').agendaItems(ctx, from, to) };
  });
  on('GET', '/schedule/appointments/:id', (ctx, req, P) => {
    need(ctx, 'schedule.view');
    const a = loadAppt(ctx, P.id);
    const row = D.get(`${APPT_SELECT} WHERE a.id=?`, a.id);
    const history = a.customer_id ? D.all(`${APPT_SELECT} WHERE a.company_id=? AND a.customer_id=? AND a.id<>? ORDER BY a.starts_at DESC LIMIT 12`, ctx.company.id, a.customer_id, a.id) : [];
    const log = D.all("SELECT l.action, l.changes_json, l.created_at, u.name AS user FROM audit_logs l LEFT JOIN users u ON u.id=l.user_id WHERE l.company_id=? AND l.entity='sch_appointment' AND l.entity_id=? ORDER BY l.id DESC LIMIT 20", ctx.company.id, a.id)
      .map(r => ({ ...r, changes: r.changes_json ? JSON.parse(r.changes_json) : null, changes_json: undefined }));
    return { ...row, history, log };
  });
  on('GET', '/schedule/slots', (ctx, req) => {
    need(ctx, 'schedule.view'); ensureSetup(ctx);
    const q = qs(req), cid = ctx.company.id, date = q.get('date');
    if (!isDate(date)) fail(400, 'Data inválida');
    const svc = q.get('service') ? D.get('SELECT * FROM sch_services WHERE id=? AND company_id=?', q.get('service'), cid) : null;
    const dur = svc ? svc.duration_min : Math.min(720, Math.max(5, parseInt(q.get('duration'), 10) || 30));
    let rids = q.get('resource') ? [own('sch_resources', q.get('resource'), cid, 'Profissional', "AND kind='professional'")]
      : D.all("SELECT id FROM sch_resources WHERE company_id=? AND kind='professional' AND archived_at IS NULL", cid).map(r => r.id);
    const sc = resourceScope(ctx); if (sc) rids = rids.filter(r => sc.has(r));
    const st = D.get('SELECT slot_step_min FROM sch_settings WHERE company_id=?', cid);
    return { date, duration_min: dur, slots: freeSlots(cid, date, dur, rids, Math.min(st.slot_step_min, dur >= 15 ? 15 : 5), date === todayLocal() ? nowLocal() : null) };
  });
  on('POST', '/schedule/appointments', async (ctx, req) => {
    need(ctx, 'schedule.manage'); ensureSetup(ctx);
    if (!require('./earnings').canStaffBook(ctx)) fail(403, 'A proprietária não liberou que funcionários criem ou remarquem compromissos na própria agenda');
    const b = await readJson(req), cid = ctx.company.id;
    const o = readAppt(ctx, b);
    if (!o.customer_id && b.new_customer && b.new_customer.name) {
      if (!can(ctx, 'customers.manage') && !can(ctx, 'schedule.manage')) fail(403, 'Sem permissão para cadastrar cliente');
      o.customer_id = D.tx(() => findOrCreateCustomer(cid, b.new_customer, ctx.user.id, o.unit_id));
    }
    const rep = b.repeat && b.repeat.mode ? { mode: V.oneOf(b.repeat.mode, ['weekly', 'biweekly', 'monthly'], 'Repetição'), count: parseInt(b.repeat.count, 10) } : null;
    if (rep && !(rep.count >= 2 && rep.count <= 52)) fail(400, 'Repetições entre 2 e 52');
    const dates = [o.starts_at.slice(0, 10)];
    if (rep) for (let i = 1; i < rep.count; i++) dates.push(rep.mode === 'monthly' ? addMonths(dates[0], i) : addDays(dates[0], i * (rep.mode === 'weekly' ? 7 : 14)));
    const time = o.starts_at.slice(11), dur = (Date.parse(o.ends_at + ':00Z') - Date.parse(o.starts_at + ':00Z')) / 6e4;
    // Fora do expediente ou em bloqueio: só com confirmação explícita ("encaixe")
    if (!b.force) {
      const issues = dates.map(d => ({ d, i: availabilityIssues(cid, o.resource_id, ts(d, toMin(time)), addMin(ts(d, toMin(time)), dur)) })).filter(x => x.i.length);
      if (issues.length) throw Object.assign(new HttpError(409, `Horário ${issues[0].i.join(' e ')} em ${issues[0].d.split('-').reverse().join('/')}. Confirme para encaixar mesmo assim.`), { extra: { needs_force: true } });
    }
    const gid = rep ? D.uuid() : null;
    const ids = runSafe(() => D.tx(() => dates.map(d => {
      const s = ts(d, toMin(time));
      try { return insertAppt(cid, { ...o, starts_at: s, ends_at: addMin(s, dur) }, { recurrence_id: gid, created_by: ctx.user.id }); }
      catch (e) { if (/sch_conflict/.test(e.message)) fail(409, `Conflito em ${fmtBr(s)}: horário já ocupado. Nenhum agendamento foi criado.`); throw e; }
    })));
    const r = D.get('SELECT user_id FROM sch_resources WHERE id=?', o.resource_id);
    if (r.user_id && r.user_id !== ctx.user.id) notify(cid, r.user_id, { kind: 'sch_new', title: 'Novo agendamento', body: `${o.title} · ${fmtBr(o.starts_at)}`, link: '#/agenda?id=' + ids[0] });
    LOG(ctx, req, 'create', 'sch_appointment', ids[0], { ...audit.diff(null, o), ...(rep ? { repeat: [null, `${rep.mode} x${rep.count}`] } : {}) });
    return { ids };
  });
  on('PUT', '/schedule/appointments/:id', async (ctx, req, P) => {
    need(ctx, 'schedule.manage');
    if (!require('./earnings').canStaffBook(ctx)) fail(403, 'A proprietária não liberou que funcionários criem ou remarquem compromissos na própria agenda');
    const old = loadAppt(ctx, P.id), b = await readJson(req), cid = ctx.company.id;
    if (old.status === 'canceled') fail(409, 'Agendamento cancelado não pode ser editado');
    const o = readAppt(ctx, { ...b, customer_id: b.customer_id === undefined ? old.customer_id : b.customer_id }, old);
    if (!o.customer_id && b.new_customer && b.new_customer.name) o.customer_id = D.tx(() => findOrCreateCustomer(cid, b.new_customer, ctx.user.id, o.unit_id));
    const moved = o.starts_at !== old.starts_at || o.ends_at !== old.ends_at || o.resource_id !== old.resource_id;
    if (moved && !b.force) {
      const i = availabilityIssues(cid, o.resource_id, o.starts_at, o.ends_at);
      if (i.length) throw Object.assign(new HttpError(409, `Horário ${i.join(' e ')}. Confirme para encaixar mesmo assim.`), { extra: { needs_force: true } });
    }
    runSafe(() => D.run(`UPDATE sch_appointments SET ${APPT_COLS.map(k => k + '=?').join(',')}, rescheduled_from=?, status=?, updated_at=? WHERE id=?`,
      ...APPT_COLS.map(k => o[k]), moved ? old.starts_at : old.rescheduled_from, moved && old.status === 'confirmed' ? 'scheduled' : old.status, D.now(), old.id));
    LOG(ctx, req, moved ? 'reschedule' : 'update', 'sch_appointment', old.id, audit.diff(old, o));
    if (moved) { const r = D.get('SELECT user_id FROM sch_resources WHERE id=?', o.resource_id); if (r.user_id && r.user_id !== ctx.user.id) notify(cid, r.user_id, { kind: 'sch_moved', title: 'Agendamento remarcado', body: `${o.title} · ${fmtBr(o.starts_at)}`, link: '#/agenda?id=' + old.id }); }
    return { ok: true, moved };
  });
  on('POST', '/schedule/appointments/:id/status', async (ctx, req, P) => {
    need(ctx, 'schedule.manage');
    const a = loadAppt(ctx, P.id), b = await readJson(req);
    const status = V.oneOf(b.status, ['scheduled', 'confirmed', 'done', 'no_show', 'canceled'], 'Situação');
    const scope = V.oneOf(b.scope, ['one', 'future'], 'Abrangência', 'one');
    const reason = V.str(b.reason, { name: 'Motivo', max: 300 });
    if (a.status === 'canceled' && status !== 'scheduled') fail(409, 'Agendamento cancelado. Reative antes.');
    const t = D.now();
    let n = 0, ids = [];
    runSafe(() => D.tx(() => {
      const targets = status === 'canceled' && scope === 'future' && a.recurrence_id
        ? D.all("SELECT id FROM sch_appointments WHERE company_id=? AND recurrence_id=? AND starts_at>=? AND status IN ('scheduled','confirmed')", ctx.company.id, a.recurrence_id, a.starts_at).map(r => r.id) : [a.id];
      ids = targets;
      for (const id of targets) n += D.run(`UPDATE sch_appointments SET status=?, confirmed_at=CASE WHEN ?='confirmed' THEN ? ELSE confirmed_at END,
        canceled_at=CASE WHEN ?='canceled' THEN ? ELSE NULL END, cancel_reason=CASE WHEN ?='canceled' THEN ? ELSE NULL END, updated_at=? WHERE id=?`,
        status, status, t, status, t, status, reason, t, id).changes;
    }));
    LOG(ctx, req, 'status', 'sch_appointment', a.id, { status: [a.status, status], ...(reason ? { reason: [null, reason] } : {}), ...(n > 1 ? { count: [null, n] } : {}) });
    // concluído vira atendimento (ganhos da equipe); cancelado, falta ou reaberto cancela o atendimento. Repetir não duplica.
    for (const id of ids) require('./earnings').fromAppointment(ctx.company.id, id, ctx.user.id);
    return { ok: true, count: n };
  });
  // Gera a cobrança no BOUT Finance (uma vez só por agendamento)
  on('POST', '/schedule/appointments/:id/charge', async (ctx, req, P) => {
    need(ctx, 'schedule.manage'); need(ctx, 'finance.manage');
    const a = loadAppt(ctx, P.id), b = await readJson(req);
    if (a.fin_entry_id) fail(409, 'A cobrança deste atendimento já foi lançada no financeiro');
    if (a.status === 'canceled') fail(409, 'Agendamento cancelado');
    if (!a.price_cents) fail(400, 'Defina o valor do atendimento antes de cobrar');
    const F = require('./finance'); F.ensureSetup(ctx);
    const cat = D.get("SELECT id FROM fin_categories WHERE company_id=? AND kind='income' AND name='Prestação de serviços' AND archived_at IS NULL", ctx.company.id);
    const paid = !!b.paid, account = paid ? (D.get('SELECT id FROM fin_accounts WHERE id=? AND company_id=? AND archived_at IS NULL', b.account_id || '', ctx.company.id) || fail(400, 'Escolha a conta em que o dinheiro entrou')).id : null;
    const date = a.starts_at.slice(0, 10), id = D.uuid(), t = D.now();
    D.tx(() => {
      D.run(`INSERT INTO fin_entries (id, company_id, kind, description, amount_cents, due_date, competence_date, paid_date, account_id, category_id, customer_id, notes, created_by, created_at, updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, id, ctx.company.id, 'income', `${a.title} · ${fmtBr(a.starts_at)}`.slice(0, 200), a.price_cents, date, date, paid ? todayLocal() : null, account, cat ? cat.id : null, a.customer_id, 'Gerado pela agenda', ctx.user.id, t, t);
      const r = D.run('UPDATE sch_appointments SET fin_entry_id=?, updated_at=? WHERE id=? AND fin_entry_id IS NULL', id, t, a.id);
      if (!r.changes) fail(409, 'A cobrança deste atendimento já foi lançada no financeiro');
    });
    LOG(ctx, req, 'charge', 'sch_appointment', a.id, { fin_entry_id: [null, id], paid: [null, paid] });
    return { fin_entry_id: id };
  });

  /* ----- lista de espera ----- */
  on('GET', '/schedule/waitlist', (ctx, req) => {
    need(ctx, 'schedule.view');
    const st = qs(req).get('status') || 'waiting';
    return D.all(`SELECT w.*, s.name AS service, r.name AS resource, c.name AS customer FROM sch_waitlist w LEFT JOIN sch_services s ON s.id=w.service_id
      LEFT JOIN sch_resources r ON r.id=w.resource_id LEFT JOIN customers c ON c.id=w.customer_id WHERE w.company_id=? AND w.status=? ORDER BY w.created_at LIMIT 200`, ctx.company.id, V.oneOf(st, ['waiting', 'scheduled', 'canceled'], 'Situação'));
  });
  on('POST', '/schedule/waitlist', async (ctx, req) => {
    need(ctx, 'schedule.manage');
    const b = await readJson(req), cid = ctx.company.id;
    const customer_id = own('customers', b.customer_id || null, cid, 'Cliente');
    const name = customer_id ? D.get('SELECT name FROM customers WHERE id=?', customer_id).name : V.str(b.name, { name: 'Nome', required: true, max: 120 });
    const o = { customer_id, name, phone: V.str(b.phone, { name: 'Telefone', max: 30 }), service_id: own('sch_services', b.service_id || null, cid, 'Serviço'),
      resource_id: own('sch_resources', b.resource_id || null, cid, 'Profissional'), preference: V.str(b.preference, { name: 'Preferência', max: 300 }) };
    const id = D.uuid(), t = D.now();
    D.run('INSERT INTO sch_waitlist (id, company_id, customer_id, name, phone, service_id, resource_id, preference, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
      id, cid, o.customer_id, o.name, o.phone, o.service_id, o.resource_id, o.preference, ctx.user.id, t, t);
    LOG(ctx, req, 'create', 'sch_waitlist', id, audit.diff(null, o)); return { id };
  });
  on('POST', '/schedule/waitlist/:id/status', async (ctx, req, P) => {
    need(ctx, 'schedule.manage');
    const b = await readJson(req), status = V.oneOf(b.status, ['waiting', 'scheduled', 'canceled'], 'Situação');
    const appt = b.appointment_id ? own('sch_appointments', b.appointment_id, ctx.company.id, 'Agendamento') : null;
    const r = D.run('UPDATE sch_waitlist SET status=?, appointment_id=COALESCE(?, appointment_id), updated_at=? WHERE id=? AND company_id=?', status, appt, D.now(), P.id, ctx.company.id);
    if (!r.changes) fail(404, 'Registro não encontrado');
    LOG(ctx, req, 'status', 'sch_waitlist', P.id, { status: [null, status] }); return { ok: true };
  });

  /* ----- histórico de atendimentos do cliente ----- */
  on('GET', '/schedule/customer/:id', (ctx, req, P) => {
    need(ctx, 'schedule.view');
    const sc = resourceScope(ctx);
    const rows = D.all(`${APPT_SELECT} WHERE a.company_id=? AND a.customer_id=? ORDER BY a.starts_at DESC LIMIT 100`, ctx.company.id, P.id).filter(r => !sc || sc.has(r.resource_id));
    return { rows, done: rows.filter(r => r.status === 'done').length, no_show: rows.filter(r => r.status === 'no_show').length, canceled: rows.filter(r => r.status === 'canceled').length };
  });
}

/* ---------- página pública de agendamento (sem login) ---------- */
function pubSettings(slug) {
  const s = /^[a-z0-9-]{3,40}$/.test(slug || '') ? D.get(`SELECT st.*, c.name AS company FROM sch_settings st JOIN companies c ON c.id=st.company_id
    WHERE st.slug=? AND st.public_enabled=1 AND c.archived_at IS NULL`, slug) : null;
  if (!s) fail(404, 'Página de agendamento não encontrada');
  // A empresa precisa estar com o módulo ativo e o plano em dia
  const { companyModules } = require('./access');
  if (!companyModules(s.company_id).active.has('schedule')) fail(404, 'Página de agendamento indisponível');
  return s;
}
const pubServices = cid => D.all('SELECT id, name, duration_min, price_cents, description FROM sch_services WHERE company_id=? AND archived_at IS NULL AND public_booking=1 ORDER BY name COLLATE NOCASE', cid);
function pubResources(cid, serviceId) {
  const linked = serviceId ? D.all('SELECT resource_id FROM sch_service_resources WHERE service_id=?', serviceId).map(r => r.resource_id) : [];
  return D.all("SELECT id, name FROM sch_resources WHERE company_id=? AND kind='professional' AND archived_at IS NULL AND public_booking=1 ORDER BY name COLLATE NOCASE", cid)
    .filter(r => !linked.length || linked.includes(r.id));
}
async function publicApi(req, res, p) {
  const ip = ipOf(req);
  try {
    const m = p.match(/^\/api\/public\/agenda\/([a-z0-9-]{3,40})(\/slots|\/book|\/cancel)?$/);
    if (!m) fail(404, 'Não encontrado');
    rateLimit('pubagenda:' + ip, 300, 15 * 6e4);
    const s = pubSettings(m[1]), cid = s.company_id, act = m[2] || '';
    if (req.method === 'GET' && !act) {
      const br = D.get('SELECT b.display_name, b.logo_data, t.tokens_light FROM company_branding b LEFT JOIN themes t ON t.id=b.theme_id WHERE b.company_id=?', cid) || {};
      let primary = null; try { primary = JSON.parse(br.tokens_light || '{}').primary || null; } catch (_) {}
      return send(res, 200, { footer: require('./whitelabel').footer(cid), company: br.display_name || s.company, title: s.title || br.display_name || s.company, intro: s.intro, logo: br.logo_data || null, primary,
        max_days_ahead: s.max_days_ahead, today: todayLocal(), services: pubServices(cid).map(x => ({ ...x, resources: pubResources(cid, x.id) })), captcha: captcha.enabled() });
    }
    if (req.method === 'GET' && act === '/slots') {
      const q = qs(req), date = q.get('date');
      if (!isDate(date)) fail(400, 'Data inválida');
      const svc = pubServices(cid).find(x => x.id === q.get('service')); if (!svc) fail(400, 'Escolha o serviço');
      const minStart = addMin(nowLocal(), s.min_notice_min);
      if (date > addDays(todayLocal(), s.max_days_ahead) || date < todayLocal()) return send(res, 200, { date, slots: [] });
      let rids = pubResources(cid, svc.id).map(r => r.id);
      if (q.get('resource')) rids = rids.filter(r => r === q.get('resource'));
      return send(res, 200, { date, slots: freeSlots(cid, date, svc.duration_min, rids, s.slot_step_min, minStart).map(x => ({ time: x.time, resources: x.resources })) });
    }
    if (req.method === 'POST') {
      const origin = req.headers.origin;
      if (origin && new URL(origin).host !== req.headers.host) fail(403, 'Origem não permitida');
      if (!/application\/json/.test(req.headers['content-type'] || '')) fail(415, 'Use JSON');
      const b = await readJson(req);
      if (act === '/cancel') {
        rateLimit('pubcancel:' + ip, 20, 36e5);
        const h = crypto.createHash('sha256').update(String(b.token || '')).digest('hex');
        const a = D.get("SELECT * FROM sch_appointments WHERE company_id=? AND cancel_token_hash=? AND status IN ('scheduled','confirmed')", cid, h);
        if (!a) fail(404, 'Agendamento não encontrado ou já cancelado');
        if (a.starts_at <= nowLocal()) fail(409, 'Esse horário já passou');
        const t = D.now();
        D.run("UPDATE sch_appointments SET status='canceled', canceled_at=?, cancel_reason='Cancelado pelo cliente na página de agendamento', updated_at=? WHERE id=?", t, t, a.id);
        audit.log({ companyId: cid, action: 'status', entity: 'sch_appointment', entityId: a.id, changes: { status: [a.status, 'canceled'], by: [null, 'cliente'] }, ip });
        const r = D.get('SELECT user_id FROM sch_resources WHERE id=?', a.resource_id);
        const tell = r.user_id ? [r.user_id] : D.all("SELECT m.user_id FROM memberships m JOIN roles ro ON ro.id=m.role_id WHERE m.company_id=? AND m.status='active' AND ro.key IN ('owner','admin')", cid).map(x => x.user_id);
        for (const u of tell) notify(cid, u, { kind: 'sch_canceled', title: 'Cliente cancelou um agendamento', body: `${a.title} · ${fmtBr(a.starts_at)}`, link: '#/agenda?id=' + a.id });
        return send(res, 200, { ok: true });
      }
      if (act === '/book') {
        rateLimit('pubbook:' + ip, 10, 36e5);
        if (!captcha.check(b.captchaToken, b.captchaAnswer)) fail(400, 'Resposta da verificação incorreta. Responda a nova conta.');
        const svc = pubServices(cid).find(x => x.id === b.service_id); if (!svc) fail(400, 'Escolha o serviço');
        if (!isDate(b.date) || !isTime(b.time)) fail(400, 'Escolha o dia e o horário');
        const start = ts(b.date, toMin(b.time)), end = addMin(start, svc.duration_min);
        if (start < addMin(nowLocal(), s.min_notice_min) || b.date > addDays(todayLocal(), s.max_days_ahead)) fail(409, 'Esse horário não está mais disponível. Escolha outro.');
        let rids = pubResources(cid, svc.id).map(r => r.id);
        if (b.resource_id) rids = rids.filter(r => r === b.resource_id);
        const free = freeSlots(cid, b.date, svc.duration_min, rids, s.slot_step_min, null).find(x => x.time === b.time);
        if (!free) fail(409, 'Esse horário acabou de ser reservado. Escolha outro.');
        const name = V.str(b.name, { name: 'Nome', required: true, min: 2, max: 120 });
        const phone = V.str(b.phone, { name: 'WhatsApp', required: true, max: 30 });
        if (phone.replace(/\D/g, '').length < 10) fail(400, 'Digite o WhatsApp com DDD');
        const email = b.email ? V.email(b.email, false) : null;
        const token = crypto.randomBytes(18).toString('base64url');
        let id = null, resource = null;
        D.tx(() => {
          const customer_id = findOrCreateCustomer(cid, { name, phone, email }, null, null);
          for (const rid of free.resources) {
            try {
              id = insertAppt(cid, { resource_id: rid, service_id: svc.id, customer_id, room_id: null, equipment_id: null, starts_at: start, ends_at: end, price_cents: svc.price_cents, title: svc.name,
                notes: V.str(b.notes, { name: 'Observação', max: 500 }), unit_id: null }, { source: 'public', status: s.auto_confirm ? 'confirmed' : 'scheduled', confirmed_at: s.auto_confirm ? D.now() : null,
                cancel_token_hash: crypto.createHash('sha256').update(token).digest('hex') });
              resource = rid; break;
            } catch (e) { if (!/sch_conflict/.test(e.message)) throw e; }
          }
          if (!id) fail(409, 'Esse horário acabou de ser reservado. Escolha outro.');
        });
        audit.log({ companyId: cid, action: 'create', entity: 'sch_appointment', entityId: id, changes: { source: 'public', starts_at: start, service: svc.name }, ip });
        const r = D.get('SELECT name, user_id FROM sch_resources WHERE id=?', resource);
        const tell = r.user_id ? [r.user_id] : D.all("SELECT m.user_id FROM memberships m JOIN roles ro ON ro.id=m.role_id WHERE m.company_id=? AND m.status='active' AND ro.key IN ('owner','admin')", cid).map(x => x.user_id);
        for (const u of tell) notify(cid, u, { kind: 'sch_public', title: 'Novo agendamento pela página', body: `${name} · ${svc.name} · ${fmtBr(start)}`, link: '#/agenda?id=' + id });
        const cancelUrl = `${(process.env.PUBLIC_URL || '').replace(/\/$/, '')}/agendar/${s.slug}#cancelar/${token}`;
        if (email && mail.configured()) mail.sendMail({ to: email, subject: `Agendamento: ${svc.name} em ${fmtBr(start)}`,
          text: `Olá, ${name}!\n\nSeu agendamento em ${s.title || s.company} foi ${s.auto_confirm ? 'confirmado' : 'recebido'}:\n${svc.name} com ${r.name}\n${fmtBr(start)}\n\nPrecisa cancelar? Use este link: ${cancelUrl}\n` }).catch(() => {});
        return send(res, 200, { ok: true, status: s.auto_confirm ? 'confirmed' : 'scheduled', when: fmtBr(start), service: svc.name, professional: r.name, cancel_token: token });
      }
    }
    fail(404, 'Não encontrado');
  } catch (e) {
    if (e instanceof HttpError) return send(res, e.status, { erro: e.message });
    throw e;
  }
}

/* ---------- funcionário IA (WhatsApp): mesmas regras da página pública ---------- */
// Só serviços e profissionais liberados para agendamento online, com a antecedência e o prazo da agenda.
const aiRules = cid => D.get('SELECT * FROM sch_settings WHERE company_id=?', cid) || { min_notice_min: 120, max_days_ahead: 30, slot_step_min: 30, auto_confirm: 0 };
const aiService = (cid, id) => pubServices(cid).find(x => x.id === id) || fail(400, 'Serviço não encontrado. Consulte a lista de serviços.');
function aiSlots(cid, serviceId, date, resourceId) {
  const s = aiRules(cid), svc = aiService(cid, serviceId), last = addDays(todayLocal(), s.max_days_ahead);
  if (!isDate(date)) fail(400, 'Data inválida: use AAAA-MM-DD');
  let rs = pubResources(cid, svc.id); if (resourceId) rs = rs.filter(r => r.id === resourceId);
  const names = new Map(rs.map(r => [r.id, r.name]));
  const slots = date < todayLocal() || date > last ? [] : freeSlots(cid, date, svc.duration_min, rs.map(r => r.id), s.slot_step_min, addMin(nowLocal(), s.min_notice_min));
  return { data: date, servico: svc.name, duracao_min: svc.duration_min, marcar_ate: last, horarios: slots.map(x => ({ hora: x.time, profissionais: x.resources.map(id => ({ id, nome: names.get(id) })) })) };
}
function aiBook(cid, b) {
  const s = aiRules(cid), svc = aiService(cid, b.service_id);
  if (!isDate(b.date) || !isTime(b.time)) fail(400, 'Informe a data (AAAA-MM-DD) e a hora (HH:MM)');
  const start = ts(b.date, toMin(b.time)), end = addMin(start, svc.duration_min);
  if (start < addMin(nowLocal(), s.min_notice_min) || b.date > addDays(todayLocal(), s.max_days_ahead)) fail(409, 'Esse horário não está disponível. Consulte os horários livres de novo.');
  let rids = pubResources(cid, svc.id).map(r => r.id); if (b.resource_id) rids = rids.filter(r => r === b.resource_id);
  const free = freeSlots(cid, b.date, svc.duration_min, rids, s.slot_step_min, null).find(x => x.time === b.time);
  if (!free) fail(409, 'Esse horário não está livre. Consulte os horários livres de novo.');
  let id = null, rid = null;
  D.tx(() => {
    const customer_id = b.customer_id || findOrCreateCustomer(cid, { name: b.name, phone: b.phone }, null, null);
    for (const r of free.resources) {
      try {
        id = insertAppt(cid, { resource_id: r, service_id: svc.id, customer_id, room_id: null, equipment_id: null, starts_at: start, ends_at: end, price_cents: svc.price_cents, title: svc.name,
          notes: `Marcado pelo funcionário IA no ${b.channel || 'WhatsApp'}`, unit_id: null }, { source: 'public', status: s.auto_confirm ? 'confirmed' : 'scheduled', confirmed_at: s.auto_confirm ? D.now() : null });
        rid = r; break;
      } catch (e) { if (!/sch_conflict/.test(e.message)) throw e; }
    }
    if (!id) fail(409, 'Esse horário acabou de ser reservado. Consulte os horários livres de novo.');
  });
  const r = D.get('SELECT name, user_id FROM sch_resources WHERE id=?', rid);
  const tell = r.user_id ? [r.user_id] : D.all("SELECT m.user_id FROM memberships m JOIN roles ro ON ro.id=m.role_id WHERE m.company_id=? AND m.status='active' AND ro.key IN ('owner','admin')", cid).map(x => x.user_id);
  for (const u of tell) notify(cid, u, { kind: 'sch_public', title: 'Novo agendamento pelo funcionário IA', body: `${b.name} · ${svc.name} · ${fmtBr(start)}`, link: '#/agenda?id=' + id });
  audit.log({ companyId: cid, action: 'create', entity: 'sch_appointment', entityId: id, changes: { source: 'ai_agent', starts_at: start, service: svc.name } });
  return { id, quando: fmtBr(start), servico: svc.name, profissional: r.name, preco_centavos: svc.price_cents, situacao: s.auto_confirm ? 'confirmado' : 'marcado' };
}
const aiUpcoming = (cid, customerId) => (customerId ? D.all("SELECT a.id, a.title, a.starts_at, a.status, r.name professional FROM sch_appointments a JOIN sch_resources r ON r.id=a.resource_id WHERE a.company_id=? AND a.customer_id=? AND a.status IN ('scheduled','confirmed') AND a.starts_at >= ? ORDER BY a.starts_at LIMIT 10", cid, customerId, nowLocal()) : []);
function aiCancel(cid, customerId, apptId, reason) {
  const a = customerId && D.get("SELECT * FROM sch_appointments WHERE id=? AND company_id=? AND customer_id=? AND status IN ('scheduled','confirmed')", String(apptId || ''), cid, customerId);
  if (!a) fail(404, 'Agendamento não encontrado entre os horários deste cliente');
  if (a.starts_at <= nowLocal()) fail(409, 'Esse horário já passou');
  const t = D.now();
  D.run("UPDATE sch_appointments SET status='canceled', canceled_at=?, cancel_reason=?, updated_at=? WHERE id=?", t, ('Cancelado pelo cliente no WhatsApp (funcionário IA)' + (reason ? ': ' + reason : '')).slice(0, 300), t, a.id);
  audit.log({ companyId: cid, action: 'status', entity: 'sch_appointment', entityId: a.id, changes: { status: [a.status, 'canceled'], by: [null, 'ai_agent'] } });
  const r = D.get('SELECT user_id FROM sch_resources WHERE id=?', a.resource_id);
  const tell = r.user_id ? [r.user_id] : D.all("SELECT m.user_id FROM memberships m JOIN roles ro ON ro.id=m.role_id WHERE m.company_id=? AND m.status='active' AND ro.key IN ('owner','admin')", cid).map(x => x.user_id);
  for (const u of tell) notify(cid, u, { kind: 'sch_canceled', title: 'Cliente cancelou pelo WhatsApp', body: `${a.title} · ${fmtBr(a.starts_at)}`, link: '#/agenda?id=' + a.id });
  return { cancelado: true, era: fmtBr(a.starts_at), servico: a.title };
}
// Remarcar: tudo numa transação. O horário antigo é liberado, o novo é conferido e marcado; se o novo não estiver
// livre, nada muda (o antigo continua marcado).
function aiReschedule(cid, customerId, apptId, date, time) {
  const s = aiRules(cid);
  const a = customerId && D.get("SELECT * FROM sch_appointments WHERE id=? AND company_id=? AND customer_id=? AND status IN ('scheduled','confirmed')", String(apptId || ''), cid, customerId);
  if (!a) fail(404, 'Agendamento não encontrado entre os horários deste cliente');
  if (a.starts_at <= nowLocal()) fail(409, 'Esse horário já passou');
  const svc = aiService(cid, a.service_id);
  if (!isDate(date) || !isTime(time)) fail(400, 'Informe a nova data (AAAA-MM-DD) e a nova hora (HH:MM)');
  const start = ts(date, toMin(time)), end = addMin(start, svc.duration_min);
  if (start === a.starts_at) fail(409, 'Esse já é o horário marcado');
  if (start < addMin(nowLocal(), s.min_notice_min) || date > addDays(todayLocal(), s.max_days_ahead)) fail(409, 'Esse horário não está disponível. Consulte os horários livres de novo.');
  const rids = pubResources(cid, svc.id).map(r => r.id).sort((x, y) => (x === a.resource_id ? -1 : y === a.resource_id ? 1 : 0)); // mesmo profissional primeiro
  let id = null, rid = null; const t = D.now();
  D.tx(() => {
    D.run("UPDATE sch_appointments SET status='canceled', canceled_at=?, cancel_reason=?, updated_at=? WHERE id=?", t, `Remarcado pelo cliente no WhatsApp (funcionário IA) para ${fmtBr(start)}`.slice(0, 300), t, a.id);
    const free = freeSlots(cid, date, svc.duration_min, rids, s.slot_step_min, null).find(x => x.time === time);
    if (!free) fail(409, 'Esse horário não está livre. Consulte os horários livres de novo.');
    for (const r of rids.filter(x => free.resources.includes(x))) {
      try {
        id = insertAppt(cid, { resource_id: r, service_id: svc.id, customer_id: a.customer_id, room_id: null, equipment_id: null, starts_at: start, ends_at: end, price_cents: a.price_cents, title: a.title,
          notes: `Remarcado pelo funcionário IA no WhatsApp (era ${fmtBr(a.starts_at)})`, unit_id: null }, { source: 'public', status: s.auto_confirm ? 'confirmed' : 'scheduled', confirmed_at: s.auto_confirm ? D.now() : null });
        rid = r; break;
      } catch (e) { if (!/sch_conflict/.test(e.message)) throw e; }
    }
    if (!id) fail(409, 'Esse horário acabou de ser reservado. Consulte os horários livres de novo.');
  });
  audit.log({ companyId: cid, action: 'status', entity: 'sch_appointment', entityId: a.id, changes: { status: [a.status, 'canceled'], by: [null, 'ai_agent'], rescheduled_to: [null, id] } });
  audit.log({ companyId: cid, action: 'create', entity: 'sch_appointment', entityId: id, changes: { source: 'ai_agent', starts_at: start, service: svc.name, rescheduled_from: a.id } });
  const r = D.get('SELECT name, user_id FROM sch_resources WHERE id=?', rid);
  const tell = r.user_id ? [r.user_id] : D.all("SELECT m.user_id FROM memberships m JOIN roles ro ON ro.id=m.role_id WHERE m.company_id=? AND m.status='active' AND ro.key IN ('owner','admin')", cid).map(x => x.user_id);
  for (const u of tell) notify(cid, u, { kind: 'sch_public', title: 'Cliente remarcou pelo WhatsApp', body: `${a.title} · de ${fmtBr(a.starts_at)} para ${fmtBr(start)}`, link: '#/agenda?id=' + id });
  return { remarcado: true, id, servico: a.title, era: fmtBr(a.starts_at), quando: fmtBr(start), profissional: r.name, situacao: s.auto_confirm ? 'confirmado' : 'marcado' };
}

module.exports = { register, publicApi, ensureSetup, freeSlots, nowLocal, hoursFor, pubServices, pubResources, aiSlots, aiBook, aiUpcoming, aiCancel, aiReschedule, fmtBr, readAppt, insertAppt };
