'use strict';
// BOUT Barber (barbearias): atendimentos do dia na visão do barbeiro (quem chega sem horário e agendamentos que chegaram),
// comanda com serviços da agenda, produtos do BOUT Stock, desconto e pagamento dividido (recebimento no BOUT Finance), barbeiros da agenda com
// comissão em serviços e produtos, comissões e gorjetas pagas pelo Finance, clube de assinatura (planos mensais com usos
// inclusos e cobrança mensal gerada no Finance), clientes que não voltam e indicadores. Nada é cobrado automaticamente.
const D = require('./db');
const { fail, readJson, ipOf, V } = require('./http');
const { can, need } = require('./access');
const audit = require('./audit');

const TZ = -3 * 36e5;
const today = () => new Date(Date.now() + TZ).toISOString().slice(0, 10);
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const LOG = (ctx, req, action, entity, id, changes) => audit.log({ companyId: ctx.company.id, userId: ctx.user.id, action, entity, entityId: id, changes, ip: ipOf(req) });
const qs = req => new URL(req.url, 'http://x').searchParams;
const int = (v, name, { min = 0, max = 1e12, def = null } = {}) => { if (v === undefined || v === null || v === '') return def; const n = Number(v); if (!Number.isInteger(n) || n < min || n > max) fail(400, `${name} inválido`); return n; };
const STATUS = { waiting: 'Na fila', in_service: 'Em atendimento', closed: 'Fechada', canceled: 'Cancelada' };
const METHODS = { cash: 'Dinheiro', pix: 'Pix', debit: 'Cartão de débito', credit: 'Cartão de crédito', other: 'Outro' };
const CARD_DAYS = { debit: 1, credit: 30 };
const fmtD = d => d.split('-').reverse().join('/');

/* ---------- barbeiros (profissionais da agenda) ---------- */
function syncBarbers(ctx) {
  const cid = ctx.company.id, t = D.now();
  for (const r of D.all("SELECT id FROM sch_resources WHERE company_id=? AND kind='professional' AND archived_at IS NULL AND id NOT IN (SELECT resource_id FROM brb_barbers WHERE company_id=?)", cid, cid))
    D.run('INSERT OR IGNORE INTO brb_barbers (id, company_id, resource_id, created_at, updated_at) VALUES (?,?,?,?,?)', D.uuid(), cid, r.id, t, t);
}
const barbers = cid => D.all('SELECT b.*, r.name, r.user_id, r.archived_at AS res_archived FROM brb_barbers b JOIN sch_resources r ON r.id=b.resource_id WHERE b.company_id=? ORDER BY (b.archived_at IS NOT NULL OR r.archived_at IS NOT NULL), r.name COLLATE NOCASE', cid);
const getBarber = (ctx, id) => { const b = D.get('SELECT b.*, r.name FROM brb_barbers b JOIN sch_resources r ON r.id=b.resource_id WHERE b.id=? AND b.company_id=? AND b.archived_at IS NULL AND r.archived_at IS NULL', id, ctx.company.id); if (!b) fail(400, 'Barbeiro inválido'); return b; };
const getTicket = (ctx, id) => { const t = D.get('SELECT * FROM brb_tickets WHERE id=? AND company_id=?', id, ctx.company.id); if (!t) fail(404, 'Comanda não encontrada'); return t; };
const openTicket = (ctx, id) => { const t = getTicket(ctx, id); if (!['waiting', 'in_service'].includes(t.status)) fail(409, 'Esta comanda já foi fechada ou cancelada'); return t; };
const recalc = ticketId => { const s = D.get('SELECT COALESCE(sum(total_cents),0) s FROM brb_ticket_items WHERE ticket_id=?', ticketId).s; D.run('UPDATE brb_tickets SET subtotal_cents=?, total_cents=max(0, ?-discount_cents+tip_cents), updated_at=? WHERE id=?', s, s, D.now(), ticketId); };
const primaryUnit = cid => (D.get('SELECT id FROM units WHERE company_id=? AND archived_at IS NULL ORDER BY is_primary DESC, created_at LIMIT 1', cid) || {}).id;

/* ---------- clube ---------- */
const month = (d = today()) => d.slice(0, 7);
const nextMonth = (m = month()) => { const [y, mm] = m.split('-').map(Number); return mm === 12 ? `${y + 1}-01` : `${y}-${String(mm + 1).padStart(2, '0')}`; };
const planServices = p => { try { return JSON.parse(p.service_ids_json || '[]'); } catch (_) { return []; } };
// Regras do clube alteradas pelo gestor entram em vigor no ciclo seguinte (mês): ao virar o ciclo, passam a valer
function settlePlans(cid) {
  for (const p of D.all('SELECT id, pending_json FROM brb_plans WHERE company_id=? AND pending_from IS NOT NULL AND pending_from <= ?', cid, month())) {
    const n = JSON.parse(p.pending_json || '{}');
    D.run('UPDATE brb_plans SET price_cents=?, uses_per_month=?, service_ids_json=?, pending_json=NULL, pending_from=NULL, pending_by=NULL, updated_at=? WHERE id=?', n.price_cents, n.uses_per_month, n.service_ids_json, D.now(), p.id);
  }
}
// Benefício do clube no ciclo: plano, usos do mês e quantos ainda restam (nulo = ilimitado)
function clubOf(cid, customerId) {
  const s = activeSub(cid, customerId); if (!s) return null;
  const used = usedInMonth(s.id, month()), left = s.uses_per_month === null ? null : Math.max(0, s.uses_per_month - used);
  return { subscription_id: s.id, plan: s.plan_name, uses_per_month: s.uses_per_month, used, left, available: left === null || left > 0 };
}
const QK = "COALESCE(t.queue_pos, (julianday(t.queued_at)-2440587.5)*86400000)";   // ordem da fila (organizada pelo atendente ou por chegada)
const activeSub = (cid, customerId) => customerId ? (settlePlans(cid), D.get("SELECT s.*, p.name AS plan_name, p.uses_per_month, p.service_ids_json, p.price_cents FROM brb_subscriptions s JOIN brb_plans p ON p.id=s.plan_id WHERE s.company_id=? AND s.customer_id=? AND s.status='active'", cid, customerId)) : null;
const usedInMonth = (subId, m) => D.get("SELECT COALESCE(sum(i.qty),0) n FROM brb_ticket_items i JOIN brb_tickets t ON t.id=i.ticket_id WHERE t.subscription_id=? AND t.status='closed' AND i.covered=1 AND substr(t.day,1,7)=?", subId, m).n;

function income(ctx, { amount, description, customer_id, document, paid, due }) {
  const cid = ctx.company.id, F = require('./finance'); F.ensureSetup(ctx);
  const acc = (D.get("SELECT id FROM fin_accounts WHERE company_id=? AND archived_at IS NULL ORDER BY kind='cash' DESC, created_at LIMIT 1", cid) || {}).id || null;
  const cat = D.get("SELECT id FROM fin_categories WHERE company_id=? AND kind='income' AND name='Prestação de serviços' AND archived_at IS NULL", cid);
  const id = D.uuid(), t = D.now();
  D.run(`INSERT INTO fin_entries (id, company_id, kind, description, amount_cents, due_date, competence_date, paid_date, account_id, category_id, customer_id, document, notes, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    id, cid, 'income', description.slice(0, 200), amount, due || today(), today(), paid ? today() : null, acc, cat ? cat.id : null, customer_id, document, 'Gerado pelo BOUT Barber', ctx.user.id, t, t);
  return id;
}
function findOrCreateCustomer(ctx, b) {
  const cid = ctx.company.id;
  if (b.customer_id) { const c = D.get('SELECT id, name FROM customers WHERE id=? AND company_id=?', b.customer_id, cid); if (!c) fail(400, 'Cliente inválido'); return c; }
  const n = b.new_customer || {}; const name = V.str(n.name, { name: 'Nome do cliente', required: true, max: 120 }), phone = V.str(n.phone, { name: 'Telefone', max: 30 });
  // cadastro rápido (nome e WhatsApp) liberado para quem opera a barbearia: o barbeiro atende quem chega sem horário
  if (phone) { const digits = phone.replace(/\D/g, ''); const ex = digits.length >= 8 && D.all('SELECT id, name, phone FROM customers WHERE company_id=? AND phone IS NOT NULL', cid).find(c => c.phone.replace(/\D/g, '').endsWith(digits.slice(-8))); if (ex) return ex; }
  const id = D.uuid(), t = D.now();
  D.run('INSERT INTO customers (id, company_id, name, phone, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?)', id, cid, name, phone, ctx.user.id, t, t);
  return { id, name };
}
function addService(ctx, ticket, serviceId, price) {
  const s = D.get('SELECT * FROM sch_services WHERE id=? AND company_id=? AND archived_at IS NULL', serviceId, ctx.company.id); if (!s) fail(400, 'Serviço inválido');
  const p = price !== null && price !== undefined ? price : s.price_cents || 0;
  D.run('INSERT INTO brb_ticket_items (id, company_id, ticket_id, kind, service_id, name, qty, unit_price_cents, total_cents, barber_id, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)', D.uuid(), ctx.company.id, ticket.id, 'service', s.id, s.name.slice(0, 120), 1, p, p, ticket.barber_id, D.now());
}
function ticketRows(cid, where, ...a) {
  return D.all(`SELECT t.*, ${QK} AS qk, c.phone, r.name AS barber, b.chair, u.name AS started_by_name FROM brb_tickets t LEFT JOIN customers c ON c.id=t.customer_id LEFT JOIN brb_barbers b ON b.id=t.barber_id LEFT JOIN sch_resources r ON r.id=b.resource_id LEFT JOIN users u ON u.id=t.started_by WHERE t.company_id=? AND ${where} ORDER BY qk`, cid, ...a)
    .map(t => ({ ...t, status_label: STATUS[t.status], items: D.all('SELECT id, kind, name, qty, unit_price_cents, total_cents, covered FROM brb_ticket_items WHERE ticket_id=? ORDER BY created_at', t.id), payments: t.status === 'closed' ? D.all('SELECT method, amount_cents FROM brb_payments WHERE ticket_id=?', t.id) : [] }));
}

function register(on) {
  on('GET', '/barber/setup', ctx => {
    need(ctx, 'barber.view'); const cid = ctx.company.id; syncBarbers(ctx); settlePlans(cid);
    const stock = ctx.modules.active.has('stock');
    const me = D.get('SELECT b.id FROM brb_barbers b JOIN sch_resources r ON r.id=b.resource_id WHERE b.company_id=? AND r.user_id=? AND b.archived_at IS NULL AND r.archived_at IS NULL', cid, ctx.user.id);
    return { today: today(), me_barber_id: me ? me.id : null, month: month(), statuses: STATUS, methods: METHODS, barbers: barbers(cid),
      services: D.all('SELECT id, name, price_cents, duration_min FROM sch_services WHERE company_id=? AND archived_at IS NULL ORDER BY name COLLATE NOCASE', cid),
      products: stock ? D.all('SELECT id, name, price_cents FROM stk_products WHERE company_id=? AND archived_at IS NULL ORDER BY name COLLATE NOCASE LIMIT 500', cid) : [],
      plans: D.all('SELECT * FROM brb_plans WHERE company_id=? ORDER BY archived_at IS NOT NULL, name COLLATE NOCASE', cid).map(p => { const n = p.pending_json ? JSON.parse(p.pending_json) : null;
        return { ...p, service_ids: planServices(p), service_ids_json: undefined, pending_json: undefined, pending: n ? { from: p.pending_from, price_cents: n.price_cents, uses_per_month: n.uses_per_month, service_ids: JSON.parse(n.service_ids_json) } : null,
          subscribers: D.get("SELECT count(*) n FROM brb_subscriptions WHERE plan_id=? AND status='active'", p.id).n }; }),
      can: { operate: can(ctx, 'barber.operate'), settings: can(ctx, 'barber.settings'), finance: can(ctx, 'barber.finance'), customers: can(ctx, 'barber.operate'), fin_module: ctx.modules.active.has('finance'), stock, schedule: ctx.modules.active.has('schedule') } };
  });

  /* ----- barbeiros ----- */
  on('PUT', '/barber/barbers/:id', async (ctx, req, P) => {
    need(ctx, 'barber.settings'); const old = D.get('SELECT * FROM brb_barbers WHERE id=? AND company_id=?', P.id, ctx.company.id); if (!old) fail(404, 'Barbeiro não encontrado');
    const b = await readJson(req), o = { service_bp: int(b.service_bp, 'Comissão em serviços', { max: 10000, def: old.service_bp }), product_bp: int(b.product_bp, 'Comissão em produtos', { max: 10000, def: old.product_bp }),
      chair: b.chair === undefined ? old.chair : V.str(b.chair, { name: 'Cadeira', max: 40 }) };
    D.run('UPDATE brb_barbers SET service_bp=?, product_bp=?, chair=?, updated_at=? WHERE id=?', o.service_bp, o.product_bp, o.chair, D.now(), old.id);
    LOG(ctx, req, 'update', 'brb_barber', old.id, audit.diff(old, o)); return { ok: true };
  });

  /* ----- dia: fila, atendimentos e agendamentos ----- */
  on('GET', '/barber/day', (ctx, req) => {
    need(ctx, 'barber.view'); const cid = ctx.company.id, day = V.date(qs(req).get('date'), 'Data') || today();
    const tickets = ticketRows(cid, 't.day=?', day);
    let pos = 0; for (const t of tickets) { if (t.status === 'waiting') t.position = ++pos; if (['waiting', 'in_service'].includes(t.status)) t.club = clubOf(cid, t.customer_id); }
    const appointments = D.all(`SELECT a.id, a.starts_at, a.status, a.price_cents, a.customer_id, c.name AS customer, c.phone, r.name AS barber, sv.name AS service, b.id AS barber_id
      FROM sch_appointments a JOIN brb_barbers b ON b.resource_id=a.resource_id AND b.company_id=a.company_id JOIN sch_resources r ON r.id=a.resource_id LEFT JOIN customers c ON c.id=a.customer_id LEFT JOIN sch_services sv ON sv.id=a.service_id
      WHERE a.company_id=? AND substr(a.starts_at,1,10)=? AND a.status IN ('scheduled','confirmed') AND NOT EXISTS (SELECT 1 FROM brb_tickets t WHERE t.appointment_id=a.id AND t.status<>'canceled') ORDER BY a.starts_at`, cid, day)
      .map(a => ({ ...a, club: clubOf(cid, a.customer_id) }));
    // fila e reservas na mesma resposta, com o horário em que foram lidas (a tela mostra "atualizado às")
    return { day, tickets, appointments, updated_at: D.now() };
  });

  // Painel Hoje: próximo da fila, quem tem benefício do clube disponível e cadeiras livres
  on('GET', '/barber/today', ctx => {
    need(ctx, 'barber.view'); const cid = ctx.company.id, d = today(); syncBarbers(ctx);
    const waiting = ticketRows(cid, "t.day=? AND t.status='waiting'", d).map(t => ({ id: t.id, number: t.number, customer_name: t.customer_name, barber: t.barber, barber_id: t.barber_id, queued_at: t.queued_at, club: clubOf(cid, t.customer_id) }));
    const appts = D.all(`SELECT a.id, a.starts_at, a.customer_id, c.name AS customer FROM sch_appointments a JOIN brb_barbers b ON b.resource_id=a.resource_id AND b.company_id=a.company_id LEFT JOIN customers c ON c.id=a.customer_id
      WHERE a.company_id=? AND substr(a.starts_at,1,10)=? AND a.status IN ('scheduled','confirmed') AND NOT EXISTS (SELECT 1 FROM brb_tickets t WHERE t.appointment_id=a.id AND t.status<>'canceled') ORDER BY a.starts_at`, cid, d)
      .map(a => ({ ...a, club: clubOf(cid, a.customer_id) }));
    const busy = new Set(D.all("SELECT barber_id FROM brb_tickets WHERE company_id=? AND status='in_service' AND barber_id IS NOT NULL", cid).map(r => r.barber_id));
    const chairs = barbers(cid).filter(b => !b.archived_at && !b.res_archived).map(b => ({ barber_id: b.id, barber: b.name, chair: b.chair, free: !busy.has(b.id) }));
    const benefits = [...waiting.filter(t => t.club && t.club.available).map(t => ({ kind: 'ticket', id: t.id, name: t.customer_name, club: t.club })),
      ...appts.filter(a => a.club && a.club.available).map(a => ({ kind: 'appointment', id: a.id, name: a.customer, at: a.starts_at.slice(11), club: a.club }))];
    return { day: d, updated_at: D.now(), next: waiting[0] || null, waiting: waiting.length, appointments: appts.length, benefits, chairs, free_chairs: chairs.filter(c => c.free).length };
  });

  // Barbeiro chama o próximo: o primeiro da fila que é dele ou sem barbeiro definido. A troca é atômica:
  // dois toques ao mesmo tempo nunca chamam a mesma pessoa duas vezes nem pulam o seguinte.
  on('POST', '/barber/call-next', async (ctx, req) => {
    need(ctx, 'barber.operate'); const cid = ctx.company.id, b = await readJson(req);
    const me = D.get('SELECT b.id FROM brb_barbers b JOIN sch_resources r ON r.id=b.resource_id WHERE b.company_id=? AND r.user_id=? AND b.archived_at IS NULL AND r.archived_at IS NULL', cid, ctx.user.id);
    const barber = b.barber_id ? getBarber(ctx, b.barber_id) : me ? getBarber(ctx, me.id) : null; if (!barber) fail(400, 'Escolha o barbeiro');
    if (D.get("SELECT 1 FROM brb_tickets WHERE company_id=? AND barber_id=? AND status='in_service'", cid, barber.id) && !b.force) fail(409, `${barber.name} já está atendendo outro cliente`);
    let got = null;
    D.tx(() => {
      const t = D.get(`SELECT t.id, t.number, t.customer_name FROM brb_tickets t WHERE t.company_id=? AND t.day=? AND t.status='waiting' AND (t.barber_id IS NULL OR t.barber_id=?) ORDER BY ${QK} LIMIT 1`, cid, today(), barber.id);
      if (!t) fail(404, 'Ninguém aguardando para este barbeiro');
      const r = D.run("UPDATE brb_tickets SET status='in_service', barber_id=?, started_at=?, started_by=?, updated_at=? WHERE id=? AND status='waiting'", barber.id, D.now(), ctx.user.id, D.now(), t.id);
      if (!r.changes) fail(409, 'Este cliente acabou de ser chamado. Toque de novo para chamar o próximo.');
      D.run("UPDATE brb_ticket_items SET barber_id=? WHERE ticket_id=? AND kind='service'", barber.id, t.id);
      got = { id: t.id, number: t.number, customer_name: t.customer_name, barber: barber.name, club: null };
    });
    got.club = clubOf(cid, (D.get('SELECT customer_id FROM brb_tickets WHERE id=?', got.id) || {}).customer_id);
    LOG(ctx, req, 'call', 'brb_ticket', got.id, { barbeiro: barber.name }); return got;
  });

  // Atendente organiza a fila: sobe ou desce um cliente (troca de lugar com o vizinho)
  on('POST', '/barber/tickets/:id/move', async (ctx, req, P) => {
    need(ctx, 'barber.operate'); const t = openTicket(ctx, P.id), dir = V.oneOf((await readJson(req)).dir, ['up', 'down'], 'Direção');
    if (t.status !== 'waiting') fail(409, 'Só quem está aguardando muda de lugar');
    const L = D.all(`SELECT t.id, ${QK} AS qk FROM brb_tickets t WHERE t.company_id=? AND t.day=? AND t.status='waiting' ORDER BY qk`, ctx.company.id, t.day);
    const i = L.findIndex(x => x.id === t.id), j = dir === 'up' ? i - 1 : i + 1;
    if (j < 0 || j >= L.length) return { ok: true, moved: false };
    D.tx(() => { D.run('UPDATE brb_tickets SET queue_pos=?, updated_at=? WHERE id=?', L[j].qk, D.now(), L[i].id); D.run('UPDATE brb_tickets SET queue_pos=?, updated_at=? WHERE id=?', L[i].qk === L[j].qk ? L[i].qk + (dir === 'up' ? 1 : -1) : L[i].qk, D.now(), L[j].id); });
    LOG(ctx, req, 'move', 'brb_ticket', t.id, { direcao: dir }); return { ok: true, moved: true };
  });
  on('POST', '/barber/tickets', async (ctx, req) => {
    need(ctx, 'barber.operate'); const cid = ctx.company.id, b = await readJson(req);
    let appt = null, cust, barber = b.barber_id ? getBarber(ctx, b.barber_id) : null, day = today();
    if (b.appointment_id) {
      appt = D.get("SELECT * FROM sch_appointments WHERE id=? AND company_id=? AND status IN ('scheduled','confirmed')", b.appointment_id, cid); if (!appt) fail(400, 'Agendamento inválido');
      if (!appt.customer_id) fail(400, 'O agendamento está sem cliente');
      cust = D.get('SELECT id, name FROM customers WHERE id=?', appt.customer_id);
      barber = D.get('SELECT b.*, r.name FROM brb_barbers b JOIN sch_resources r ON r.id=b.resource_id WHERE b.company_id=? AND b.resource_id=?', cid, appt.resource_id); if (!barber) { syncBarbers(ctx); barber = D.get('SELECT * FROM brb_barbers WHERE company_id=? AND resource_id=?', cid, appt.resource_id); }
      day = appt.starts_at.slice(0, 10);
    } else cust = findOrCreateCustomer(ctx, b);
    const services = Array.isArray(b.service_ids) ? b.service_ids.slice(0, 10) : [];
    const id = D.uuid(), t = D.now(); let number;
    D.tx(() => {
      number = (D.get('SELECT max(number) n FROM brb_tickets WHERE company_id=?', cid).n || 0) + 1;
      try {
        D.run('INSERT INTO brb_tickets (id, company_id, number, customer_id, customer_name, barber_id, appointment_id, day, notes, queued_at, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
          id, cid, number, cust.id, cust.name.slice(0, 120), barber ? barber.id : null, appt ? appt.id : null, day, V.str(b.notes, { name: 'Observação', max: 500 }), t, ctx.user.id, t, t);
      } catch (e) { if (/UNIQUE/.test(e.message) && appt) fail(409, 'Este agendamento já está na fila'); throw e; }
      const tk = { id, barber_id: barber ? barber.id : null };
      if (appt && appt.service_id) addService(ctx, tk, appt.service_id, appt.price_cents);
      for (const s of services) if (!appt || s !== appt.service_id) addService(ctx, tk, s, null);
      recalc(id);
    });
    LOG(ctx, req, 'create', 'brb_ticket', id, { numero: number, cliente: cust.name }); return { id, number };
  });
  on('PUT', '/barber/tickets/:id', async (ctx, req, P) => {
    need(ctx, 'barber.operate'); const t = openTicket(ctx, P.id), b = await readJson(req);
    const barber = b.barber_id ? getBarber(ctx, b.barber_id).id : null;
    if (t.status === 'in_service' && !barber) fail(400, 'Em atendimento precisa ter barbeiro');
    D.tx(() => {
      D.run('UPDATE brb_tickets SET barber_id=?, notes=?, updated_at=? WHERE id=?', barber, V.str(b.notes, { name: 'Observação', max: 500 }), D.now(), t.id);
      D.run("UPDATE brb_ticket_items SET barber_id=? WHERE ticket_id=? AND kind='service'", barber, t.id);
    });
    LOG(ctx, req, 'update', 'brb_ticket', t.id, { barbeiro: [t.barber_id, barber] }); return { ok: true };
  });
  on('POST', '/barber/tickets/:id/start', async (ctx, req, P) => {
    need(ctx, 'barber.operate'); const t = openTicket(ctx, P.id), b = await readJson(req);
    const calledBy = id => { const w = D.get('SELECT r.name FROM brb_tickets t LEFT JOIN brb_barbers b ON b.id=t.barber_id LEFT JOIN sch_resources r ON r.id=b.resource_id WHERE t.id=?', id); return `Este cliente já foi chamado${w && w.name ? ' por ' + w.name : ''}`; };
    if (t.status !== 'waiting') fail(409, calledBy(t.id));
    const barber = b.barber_id ? getBarber(ctx, b.barber_id).id : t.barber_id; if (!barber) fail(400, 'Escolha o barbeiro');
    if (D.get("SELECT 1 FROM brb_tickets WHERE company_id=? AND barber_id=? AND status='in_service' AND id<>?", ctx.company.id, barber, t.id) && !b.force) fail(409, 'Este barbeiro já está atendendo outro cliente');
    // só um assume: se outro barbeiro chamou no mesmo instante, este recebe o aviso e a fila segue intacta
    D.tx(() => {
      const r = D.run("UPDATE brb_tickets SET status='in_service', barber_id=?, started_at=?, started_by=?, updated_at=? WHERE id=? AND status='waiting'", barber, D.now(), ctx.user.id, D.now(), t.id);
      if (!r.changes) fail(409, calledBy(t.id));
      D.run("UPDATE brb_ticket_items SET barber_id=? WHERE ticket_id=? AND kind='service'", barber, t.id);
    });
    LOG(ctx, req, 'start', 'brb_ticket', t.id); return { ok: true };
  });
  on('POST', '/barber/tickets/:id/items', async (ctx, req, P) => {
    need(ctx, 'barber.operate'); const t = openTicket(ctx, P.id), b = await readJson(req), kind = V.oneOf(b.kind, ['service', 'product'], 'Tipo');
    const price = int(b.price_cents, 'Valor', { def: null });
    D.tx(() => {
      if (kind === 'service') addService(ctx, t, b.service_id, price);
      else {
        if (!ctx.modules.active.has('stock')) fail(400, 'Ative o BOUT Stock para vender produtos na comanda');
        const p = D.get('SELECT * FROM stk_products WHERE id=? AND company_id=? AND archived_at IS NULL', b.product_id, ctx.company.id); if (!p) fail(400, 'Produto inválido');
        const qty = int(b.qty, 'Quantidade', { min: 1, max: 99, def: 1 }), up = price !== null ? price : p.price_cents || 0;
        D.run('INSERT INTO brb_ticket_items (id, company_id, ticket_id, kind, product_id, name, qty, unit_price_cents, total_cents, barber_id, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)', D.uuid(), ctx.company.id, t.id, 'product', p.id, p.name.slice(0, 120), qty, up, up * qty, t.barber_id, D.now());
      }
      recalc(t.id);
    });
    LOG(ctx, req, 'add_item', 'brb_ticket', t.id, { tipo: kind }); return { ok: true };
  });
  on('POST', '/barber/items/:id/remove', (ctx, req, P) => {
    need(ctx, 'barber.operate'); const it = D.get('SELECT * FROM brb_ticket_items WHERE id=? AND company_id=?', P.id, ctx.company.id); if (!it) fail(404, 'Item não encontrado');
    openTicket(ctx, it.ticket_id);
    D.tx(() => { D.run('DELETE FROM brb_ticket_items WHERE id=?', it.id); recalc(it.ticket_id); });   // item de comanda aberta: ainda não gerou financeiro nem estoque
    LOG(ctx, req, 'remove_item', 'brb_ticket', it.ticket_id, { item: it.name }); return { ok: true };
  });
  on('POST', '/barber/tickets/:id/cancel', async (ctx, req, P) => {
    need(ctx, 'barber.operate'); const t = openTicket(ctx, P.id), reason = V.str((await readJson(req)).reason, { name: 'Motivo', max: 300 });
    D.run("UPDATE brb_tickets SET status='canceled', cancel_reason=?, updated_at=? WHERE id=?", reason, D.now(), t.id);
    LOG(ctx, req, 'cancel', 'brb_ticket', t.id, { motivo: reason }); return { ok: true };
  });
  // Prévia do fechamento: quanto o clube cobre e o total a pagar
  const closing = (ctx, t, b) => {
    const cid = ctx.company.id, items = D.all('SELECT * FROM brb_ticket_items WHERE ticket_id=? ORDER BY created_at', t.id);
    if (!items.length) fail(400, 'Adicione pelo menos um serviço ou produto');
    const sub = activeSub(cid, t.customer_id); let covered = new Set(), left = 0;
    if (sub && b.use_subscription !== false) {
      const svc = new Set(planServices(sub)); left = sub.uses_per_month === null ? Infinity : Math.max(0, sub.uses_per_month - usedInMonth(sub.id, month(t.day)));
      for (const it of items) if (it.kind === 'service' && svc.has(it.service_id) && left > 0) { covered.add(it.id); left -= it.qty; }
    }
    const subtotal = items.reduce((a, it) => a + (covered.has(it.id) ? 0 : it.total_cents), 0);
    const discount = int(b.discount_cents, 'Desconto', { def: 0 }), tip = 0;   // gorjeta não é usada na barbearia (pedido do proprietário)
    if (discount > subtotal) fail(400, 'O desconto não pode ser maior que o valor dos itens');
    return { items, sub, covered, subtotal, discount, tip, total: subtotal - discount + tip, uses_left: sub ? (sub.uses_per_month === null ? null : Math.max(0, left)) : null };
  };
  on('POST', '/barber/tickets/:id/preview', async (ctx, req, P) => {
    need(ctx, 'barber.view'); const t = openTicket(ctx, P.id), c = closing(ctx, t, await readJson(req));
    return { subtotal_cents: c.subtotal, discount_cents: c.discount, tip_cents: c.tip, total_cents: c.total, subscription: c.sub ? { plan: c.sub.plan_name, covered_items: [...c.covered].length, uses_left_after: c.uses_left } : null };
  });
  on('POST', '/barber/tickets/:id/close', async (ctx, req, P) => {
    need(ctx, 'barber.operate'); const cid = ctx.company.id, t = openTicket(ctx, P.id), b = await readJson(req);
    if (!t.barber_id) fail(400, 'Escolha o barbeiro que atendeu');
    const c = closing(ctx, t, b);
    const pays = (Array.isArray(b.payments) ? b.payments : []).filter(p => p && Number(p.amount_cents)).map(p => ({ method: V.oneOf(p.method, Object.keys(METHODS), 'Forma de pagamento'), amount: int(p.amount_cents, 'Valor pago', { min: 1 }) }));
    const paid = pays.reduce((a, p) => a + p.amount, 0);
    if (paid !== c.total) fail(400, `Os pagamentos (${(paid / 100).toFixed(2).replace('.', ',')}) precisam somar o total da comanda (${(c.total / 100).toFixed(2).replace('.', ',')})`);
    const barber = D.get('SELECT * FROM brb_barbers WHERE id=?', t.barber_id), fin = ctx.modules.active.has('finance'), unit = primaryUnit(cid), St = c.items.some(i => i.kind === 'product') ? require('./stock') : null;
    D.tx(() => {
      for (const it of c.items) {
        const bp = it.kind === 'service' ? barber.service_bp : barber.product_bp, base = it.kind === 'service' ? it.unit_price_cents * it.qty : it.total_cents;
        D.run('UPDATE brb_ticket_items SET covered=?, total_cents=?, barber_id=?, commission_cents=? WHERE id=?', c.covered.has(it.id) ? 1 : 0, c.covered.has(it.id) ? 0 : it.total_cents, barber.id, Math.round(base * bp / 10000), it.id);
        if (it.kind === 'product') St.move(ctx, { product_id: it.product_id, unit_id: unit, kind: 'sale', qty_m: -it.qty * 1000, unit_value_cents: it.unit_price_cents, ref_type: 'brb_ticket', ref_id: t.id, note: `Comanda nº ${t.number} (barbearia)` });
      }
      for (const p of pays) {
        const fe = fin ? income(ctx, { amount: p.amount, description: `Barbearia · comanda nº ${t.number} · ${t.customer_name} · ${METHODS[p.method]}`, customer_id: t.customer_id, document: `BRB ${t.number}`, paid: !CARD_DAYS[p.method], due: CARD_DAYS[p.method] ? addDays(today(), CARD_DAYS[p.method]) : today() }) : null;
        D.run('INSERT INTO brb_payments (id, company_id, ticket_id, method, amount_cents, fin_entry_id, created_at) VALUES (?,?,?,?,?,?,?)', D.uuid(), cid, t.id, p.method, p.amount, fe, D.now());
      }
      const r = D.run("UPDATE brb_tickets SET status='closed', subscription_id=?, subtotal_cents=?, discount_cents=?, tip_cents=?, total_cents=?, started_at=COALESCE(started_at, ?), closed_at=?, updated_at=? WHERE id=? AND status IN ('waiting','in_service')",
        c.covered.size ? c.sub.id : null, c.subtotal, c.discount, c.tip, c.total, D.now(), D.now(), D.now(), t.id);
      if (!r.changes) fail(409, 'Esta comanda já foi fechada');
      if (t.appointment_id) D.run("UPDATE sch_appointments SET status='done', updated_at=? WHERE id=? AND status IN ('scheduled','confirmed')", D.now(), t.appointment_id);
    });
    LOG(ctx, req, 'close', 'brb_ticket', t.id, { total_cents: c.total, clube: c.covered.size }); return { ok: true, total_cents: c.total, covered: c.covered.size };
  });
  on('GET', '/barber/tickets/:id', (ctx, req, P) => {
    need(ctx, 'barber.view'); const t = ticketRows(ctx.company.id, 't.id=?', P.id)[0]; if (!t) fail(404, 'Comanda não encontrada'); return t;
  });
  on('GET', '/barber/tickets', (ctx, req) => {
    need(ctx, 'barber.view'); const q = qs(req), to = V.date(q.get('to'), 'Até') || today(), from = V.date(q.get('from'), 'De') || addDays(to, -30);
    return { from, to, rows: ticketRows(ctx.company.id, "t.status='closed' AND t.day BETWEEN ? AND ?", from, to).reverse().slice(0, 300) };
  });

  /* ----- clientes que não voltam ----- */
  on('GET', '/barber/lost', (ctx, req) => {
    need(ctx, 'barber.view'); const days = int(qs(req).get('days'), 'Dias', { min: 7, max: 365, def: 30 }), lim = addDays(today(), -days);
    return { days, rows: D.all(`SELECT c.id, c.name, c.phone, max(t.day) AS last_visit, count(*) AS visits, (SELECT r.name FROM brb_tickets x JOIN brb_barbers b ON b.id=x.barber_id JOIN sch_resources r ON r.id=b.resource_id WHERE x.customer_id=c.id AND x.status='closed' ORDER BY x.day DESC LIMIT 1) AS barber
      FROM brb_tickets t JOIN customers c ON c.id=t.customer_id WHERE t.company_id=? AND t.status='closed' GROUP BY c.id HAVING max(t.day) < ?
        AND NOT EXISTS (SELECT 1 FROM brb_tickets w WHERE w.customer_id=c.id AND w.status IN ('waiting','in_service')) ORDER BY last_visit DESC LIMIT 300`, ctx.company.id, lim) };
  });

  /* ----- clube de assinatura ----- */
  const readPlan = (ctx, b) => {
    const ids = Array.isArray(b.service_ids) ? [...new Set(b.service_ids)] : [];
    if (!ids.length) fail(400, 'Escolha os serviços inclusos no plano');
    for (const s of ids) if (!D.get('SELECT 1 FROM sch_services WHERE id=? AND company_id=?', s, ctx.company.id)) fail(400, 'Serviço inválido');
    const o = { name: V.str(b.name, { name: 'Nome do plano', required: true, max: 80 }), price_cents: int(b.price_cents, 'Mensalidade', { min: 1 }), uses_per_month: int(b.uses_per_month, 'Usos por mês', { min: 1, max: 60 }), service_ids_json: JSON.stringify(ids) };
    if (!o.price_cents) fail(400, 'Informe a mensalidade'); return o;
  };
  on('POST', '/barber/plans', async (ctx, req) => {
    need(ctx, 'barber.settings'); const o = readPlan(ctx, await readJson(req)), id = D.uuid(), t = D.now();
    D.run('INSERT INTO brb_plans (id, company_id, name, price_cents, uses_per_month, service_ids_json, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)', id, ctx.company.id, o.name, o.price_cents, o.uses_per_month, o.service_ids_json, t, t);
    LOG(ctx, req, 'create', 'brb_plan', id, audit.diff(null, o)); return { id };
  });
  on('PUT', '/barber/plans/:id', async (ctx, req, P) => {
    need(ctx, 'barber.settings'); const old = D.get('SELECT * FROM brb_plans WHERE id=? AND company_id=?', P.id, ctx.company.id); if (!old) fail(404, 'Plano não encontrado');
    const b = await readJson(req);
    if (b.archive !== undefined) { D.run('UPDATE brb_plans SET archived_at=?, updated_at=? WHERE id=?', b.archive ? D.now() : null, D.now(), old.id); LOG(ctx, req, b.archive ? 'archive' : 'restore', 'brb_plan', old.id); return { ok: true }; }
    const o = readPlan(ctx, b);
    // Com assinantes ativos, mensalidade, usos e serviços mudam só no próximo ciclo (o ciclo atual segue como foi vendido);
    // sem assinantes, valem na hora. O nome muda sempre na hora.
    const rulesChanged = o.price_cents !== old.price_cents || o.uses_per_month !== old.uses_per_month || o.service_ids_json !== old.service_ids_json;
    const subs = D.get("SELECT count(*) n FROM brb_subscriptions WHERE plan_id=? AND status='active'", old.id).n;
    if (rulesChanged && subs) {
      const from = nextMonth();
      D.run('UPDATE brb_plans SET name=?, pending_json=?, pending_from=?, pending_by=?, updated_at=? WHERE id=?', o.name, JSON.stringify({ price_cents: o.price_cents, uses_per_month: o.uses_per_month, service_ids_json: o.service_ids_json }), from, ctx.user.id, D.now(), old.id);
      LOG(ctx, req, 'schedule_rules', 'brb_plan', old.id, { ...audit.diff(old, o), vale_a_partir_de: from }); return { ok: true, applies_from: from };
    }
    D.run('UPDATE brb_plans SET name=?, price_cents=?, uses_per_month=?, service_ids_json=?, pending_json=NULL, pending_from=NULL, pending_by=NULL, updated_at=? WHERE id=?', o.name, o.price_cents, o.uses_per_month, o.service_ids_json, D.now(), old.id);
    LOG(ctx, req, 'update', 'brb_plan', old.id, audit.diff(old, o)); return { ok: true, applies_from: null };
  });
  on('GET', '/barber/subscriptions', (ctx, req) => {
    need(ctx, 'barber.view'); const cid = ctx.company.id, st = qs(req).get('status') === 'canceled' ? 'canceled' : 'active', m = month(); settlePlans(cid);
    return { month: m, rows: D.all(`SELECT s.*, c.name AS customer, c.phone, p.name AS plan, p.price_cents, p.uses_per_month, EXISTS (SELECT 1 FROM brb_subscription_charges x WHERE x.subscription_id=s.id AND x.month=?) AS charged
      FROM brb_subscriptions s JOIN customers c ON c.id=s.customer_id JOIN brb_plans p ON p.id=s.plan_id WHERE s.company_id=? AND s.status=? ORDER BY c.name COLLATE NOCASE LIMIT 500`, m, cid, st)
      .map(s => ({ ...s, used: usedInMonth(s.id, m), charged: !!s.charged })) };
  });
  on('POST', '/barber/subscriptions', async (ctx, req) => {
    need(ctx, 'barber.operate'); const cid = ctx.company.id, b = await readJson(req), cust = findOrCreateCustomer(ctx, b);
    const plan = D.get('SELECT * FROM brb_plans WHERE id=? AND company_id=? AND archived_at IS NULL', b.plan_id, cid); if (!plan) fail(400, 'Escolha o plano');
    if (activeSub(cid, cust.id)) fail(409, 'Este cliente já tem uma assinatura ativa');
    const id = D.uuid();
    D.run('INSERT INTO brb_subscriptions (id, company_id, customer_id, plan_id, started_on, created_by, created_at) VALUES (?,?,?,?,?,?,?)', id, cid, cust.id, plan.id, today(), ctx.user.id, D.now());
    LOG(ctx, req, 'create', 'brb_subscription', id, { cliente: cust.name, plano: plan.name }); return { id };
  });
  on('POST', '/barber/subscriptions/:id/cancel', async (ctx, req, P) => {
    need(ctx, 'barber.operate'); const reason = V.str((await readJson(req)).reason, { name: 'Motivo', max: 300 });
    const r = D.run("UPDATE brb_subscriptions SET status='canceled', canceled_at=?, cancel_reason=? WHERE id=? AND company_id=? AND status='active'", D.now(), reason, P.id, ctx.company.id);
    if (!r.changes) fail(409, 'Assinatura não está ativa'); LOG(ctx, req, 'cancel', 'brb_subscription', P.id, { motivo: reason }); return { ok: true };
  });
  // Gera as cobranças do mês no Finance (contas a receber), uma por assinatura ativa; nada é debitado automaticamente
  on('POST', '/barber/subscriptions/charge', async (ctx, req) => {
    need(ctx, 'barber.finance'); if (!ctx.modules.active.has('finance')) fail(400, 'Ative o BOUT Finance para gerar as cobranças');
    const cid = ctx.company.id, b = await readJson(req), m = /^\d{4}-\d{2}$/.test(b.month || '') ? b.month : month(); settlePlans(cid);
    if (m > month()) fail(400, 'Só é possível gerar cobranças do mês atual ou de meses anteriores');
    const due = V.date(b.due_date, 'Vencimento') || (m === month() ? today() : m + '-10');
    let n = 0, total = 0;
    D.tx(() => {
      for (const s of D.all(`SELECT s.id, s.customer_id, c.name, p.name AS plan, p.price_cents FROM brb_subscriptions s JOIN brb_plans p ON p.id=s.plan_id JOIN customers c ON c.id=s.customer_id
          WHERE s.company_id=? AND s.status='active' AND substr(s.started_on,1,7) <= ? AND NOT EXISTS (SELECT 1 FROM brb_subscription_charges x WHERE x.subscription_id=s.id AND x.month=?)`, cid, m, m)) {
        const fe = income(ctx, { amount: s.price_cents, description: `Clube ${s.plan} · ${s.name} · ${m.split('-').reverse().join('/')}`, customer_id: s.customer_id, document: 'Clube', paid: false, due });
        D.run('INSERT INTO brb_subscription_charges (id, company_id, subscription_id, month, amount_cents, fin_entry_id, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)', D.uuid(), cid, s.id, m, s.price_cents, fe, ctx.user.id, D.now());
        n++; total += s.price_cents;
      }
    });
    LOG(ctx, req, 'charge', 'brb_subscription', null, { mes: m, cobrancas: n, total_cents: total }); return { month: m, charges: n, total_cents: total };
  });

  /* ----- comissões e gorjetas ----- */
  on('GET', '/barber/payouts', (ctx, req) => {
    need(ctx, 'barber.finance'); const cid = ctx.company.id, until = V.date(qs(req).get('until'), 'Até') || today();
    const pending = barbers(cid).map(b => {
      const it = D.get("SELECT count(*) n, COALESCE(sum(i.commission_cents),0) s FROM brb_ticket_items i JOIN brb_tickets t ON t.id=i.ticket_id WHERE i.company_id=? AND i.barber_id=? AND t.status='closed' AND i.payout_id IS NULL AND i.commission_cents>0 AND t.day<=?", cid, b.id, until);
      const tp = D.get("SELECT count(*) n, COALESCE(sum(tip_cents),0) s FROM brb_tickets WHERE company_id=? AND barber_id=? AND status='closed' AND tip_payout_id IS NULL AND tip_cents>0 AND day<=?", cid, b.id, until);
      return { id: b.id, name: b.name, service_bp: b.service_bp, product_bp: b.product_bp, items: it.n, commission_cents: it.s, tips: tp.n, tip_cents: tp.s, amount_cents: it.s + tp.s };
    }).filter(x => x.amount_cents > 0);
    return { until, pending, paid: D.all('SELECT p.*, r.name FROM brb_payouts p JOIN brb_barbers b ON b.id=p.barber_id JOIN sch_resources r ON r.id=b.resource_id WHERE p.company_id=? ORDER BY p.created_at DESC LIMIT 50', cid) };
  });
  on('POST', '/barber/payouts', async (ctx, req) => {
    need(ctx, 'barber.finance'); const cid = ctx.company.id, b = await readJson(req), until = V.date(b.until, 'Até') || today();
    const br = D.get('SELECT b.*, r.name FROM brb_barbers b JOIN sch_resources r ON r.id=b.resource_id WHERE b.id=? AND b.company_id=?', b.barber_id, cid); if (!br) fail(400, 'Barbeiro inválido');
    const id = D.uuid(); let out;
    D.tx(() => {
      const items = D.all("SELECT i.id, i.commission_cents FROM brb_ticket_items i JOIN brb_tickets t ON t.id=i.ticket_id WHERE i.company_id=? AND i.barber_id=? AND t.status='closed' AND i.payout_id IS NULL AND i.commission_cents>0 AND t.day<=?", cid, br.id, until);
      const tips = D.all("SELECT id, tip_cents FROM brb_tickets WHERE company_id=? AND barber_id=? AND status='closed' AND tip_payout_id IS NULL AND tip_cents>0 AND day<=?", cid, br.id, until);
      const amount = items.reduce((a, x) => a + x.commission_cents, 0) + tips.reduce((a, x) => a + x.tip_cents, 0);
      if (!amount) fail(409, 'Nada a pagar para este barbeiro');
      let fe = null;
      if (ctx.modules.active.has('finance')) {
        require('./finance').ensureSetup(ctx);
        const acc = (D.get("SELECT id FROM fin_accounts WHERE company_id=? AND archived_at IS NULL ORDER BY kind='cash' DESC, created_at LIMIT 1", cid) || {}).id || null;
        const cat = D.get("SELECT id FROM fin_categories WHERE company_id=? AND kind='expense' AND (name LIKE 'Comiss%' OR name LIKE 'Pessoal%') AND archived_at IS NULL ORDER BY name LIKE 'Comiss%' DESC LIMIT 1", cid);
        fe = D.uuid(); const t = D.now();
        D.run('INSERT INTO fin_entries (id, company_id, kind, description, amount_cents, due_date, competence_date, paid_date, account_id, category_id, document, notes, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
          fe, cid, 'expense', `Comissão · ${br.name} · até ${fmtD(until)}`.slice(0, 200), amount, today(), until, today(), acc, cat ? cat.id : null, 'Barber', `Gerado pelo BOUT Barber · ${items.length} item(ns)`, ctx.user.id, t, t);
      }
      D.run('INSERT INTO brb_payouts (id, company_id, barber_id, until_date, items, amount_cents, fin_entry_id, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)', id, cid, br.id, until, items.length + tips.length, amount, fe, ctx.user.id, D.now());
      for (const x of items) D.run('UPDATE brb_ticket_items SET payout_id=? WHERE id=?', id, x.id);
      for (const x of tips) D.run('UPDATE brb_tickets SET tip_payout_id=? WHERE id=?', id, x.id);
      out = { id, amount_cents: amount, fin_entry_id: fe };
    });
    LOG(ctx, req, 'pay', 'brb_payout', id, { amount_cents: [null, out.amount_cents] }); return out;
  });

  /* ----- indicadores ----- */
  on('GET', '/barber/indicators', (ctx, req) => {
    need(ctx, 'barber.finance'); const q = qs(req), to = V.date(q.get('to'), 'Até') || today(), from = V.date(q.get('from'), 'De') || to.slice(0, 8) + '01';
    if (from > to) fail(400, 'Período inválido'); return indicators(ctx.company.id, from, to);
  });
}

function indicators(cid, from, to) {
  const T = D.get("SELECT count(*) n, COALESCE(sum(total_cents),0) total, COALESCE(sum(tip_cents),0) tips, COALESCE(sum(discount_cents),0) disc, count(DISTINCT customer_id) customers FROM brb_tickets WHERE company_id=? AND status='closed' AND day BETWEEN ? AND ?", cid, from, to);
  const waitAvg = D.get("SELECT avg((julianday(started_at)-julianday(queued_at))*1440) m FROM brb_tickets WHERE company_id=? AND status='closed' AND appointment_id IS NULL AND started_at IS NOT NULL AND day BETWEEN ? AND ?", cid, from, to).m;
  const byBarber = D.all(`SELECT r.name, count(DISTINCT t.id) tickets, COALESCE(sum(CASE WHEN i.kind='service' THEN i.total_cents END),0) services_cents, COALESCE(sum(CASE WHEN i.kind='product' THEN i.total_cents END),0) products_cents,
      COALESCE(sum(i.commission_cents),0) commission_cents, (SELECT COALESCE(sum(tip_cents),0) FROM brb_tickets x WHERE x.barber_id=b.id AND x.status='closed' AND x.day BETWEEN ? AND ?) tip_cents
    FROM brb_barbers b JOIN sch_resources r ON r.id=b.resource_id JOIN brb_tickets t ON t.barber_id=b.id AND t.status='closed' AND t.day BETWEEN ? AND ? LEFT JOIN brb_ticket_items i ON i.ticket_id=t.id
    WHERE b.company_id=? GROUP BY b.id ORDER BY services_cents + products_cents DESC`, from, to, from, to, cid);
  const top = D.all("SELECT i.name, i.kind, sum(i.qty) qty, sum(i.total_cents) total_cents FROM brb_ticket_items i JOIN brb_tickets t ON t.id=i.ticket_id WHERE i.company_id=? AND t.status='closed' AND t.day BETWEEN ? AND ? GROUP BY i.kind, i.name ORDER BY qty DESC LIMIT 10", cid, from, to);
  const club = D.get("SELECT count(*) n, COALESCE(sum(p.price_cents),0) mrr FROM brb_subscriptions s JOIN brb_plans p ON p.id=s.plan_id WHERE s.company_id=? AND s.status='active'", cid);
  // Utilizações do clube por assinante ativo no período (assinantes que estiveram ativos em algum dia do período)
  const uses = D.get("SELECT COALESCE(sum(i.qty),0) n FROM brb_ticket_items i JOIN brb_tickets t ON t.id=i.ticket_id WHERE i.company_id=? AND i.covered=1 AND t.status='closed' AND t.day BETWEEN ? AND ?", cid, from, to).n;
  const subscribers = D.get("SELECT count(*) n FROM brb_subscriptions WHERE company_id=? AND started_on <= ? AND (status='active' OR substr(canceled_at,1,10) >= ?)", cid, to, from).n;
  const origin = D.all(`SELECT t.id, t.number, t.day, t.customer_name, p.name AS plan, sum(i.qty) AS uses FROM brb_ticket_items i JOIN brb_tickets t ON t.id=i.ticket_id LEFT JOIN brb_subscriptions s ON s.id=t.subscription_id LEFT JOIN brb_plans p ON p.id=s.plan_id
    WHERE i.company_id=? AND i.covered=1 AND t.status='closed' AND t.day BETWEEN ? AND ? GROUP BY t.id ORDER BY t.day DESC, t.number DESC LIMIT 200`, cid, from, to);
  const unit = D.get('SELECT name FROM units WHERE company_id=? AND archived_at IS NULL ORDER BY is_primary DESC, created_at LIMIT 1', cid);
  return { from, to, tickets: T.n, revenue_cents: T.total, tips_cents: T.tips, discounts_cents: T.disc, customers: T.customers, avg_ticket_cents: T.n ? Math.round(T.total / T.n) : null,
    avg_wait_min: waitAvg === null ? null : Math.round(waitAvg), by_barber: byBarber, top, club_active: club.n, club_monthly_cents: club.mrr,
    club_usage: { uses, subscribers, per_subscriber: subscribers ? Math.round(uses / subscribers * 100) / 100 : null, unit: unit ? unit.name : null, origin } };
}
function summary(ctx) {
  const cid = ctx.company.id, t = today();
  const d = D.get("SELECT sum(status='waiting') waiting, sum(status='in_service') in_service, sum(status='closed') closed, COALESCE(sum(CASE WHEN status='closed' THEN total_cents END),0) revenue FROM brb_tickets WHERE company_id=? AND day=?", cid, t);
  return { waiting: d.waiting || 0, in_service: d.in_service || 0, closed_today: d.closed || 0, revenue_today_cents: d.revenue, club_active: D.get("SELECT count(*) n FROM brb_subscriptions WHERE company_id=? AND status='active'", cid).n };
}
module.exports = { register, summary, indicators, today, STATUS, METHODS };
