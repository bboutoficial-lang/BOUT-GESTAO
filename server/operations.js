'use strict';
// BOUT Operations: ordens de serviço com orçamento (serviços e produtos), aprovação do cliente por link público ou
// registro interno, responsável, prazo, checklist, custos internos, fotos/anexos, status e histórico imutável.
// Concluir baixa os produtos no BOUT Stock; entregar pode gerar a conta a receber no BOUT Finance (sem duplicar).
const crypto = require('crypto');
const D = require('./db');
const { fail, readJson, ipOf, rateLimit, send, V } = require('./http');
const { can, need } = require('./access');
const audit = require('./audit');
const Bulk = require('./bulk');

const TZ = -3 * 36e5;
const today = () => new Date(Date.now() + TZ).toISOString().slice(0, 10);
const LOG = (ctx, req, action, id, changes) => audit.log({ companyId: ctx.company.id, userId: ctx.user.id, action, entity: 'ops_order', entityId: id, changes, ip: ipOf(req) });
const qs = req => new URL(req.url, 'http://x').searchParams;
const sha = t => crypto.createHash('sha256').update(t).digest('hex');
const money = (v, name, def = null) => { if (v === undefined || v === null || v === '') return def; const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > 1e10) fail(400, `${name} inválido`); return n; };
const qtyM = v => { const n = Number(v); if (!Number.isInteger(n) || n <= 0 || n > 1e12) fail(400, 'Quantidade inválida'); return n; };
const STATUS = { quote: 'Orçamento', awaiting: 'Aguardando aprovação', approved: 'Aprovada', rejected: 'Recusada', in_progress: 'Em execução', done: 'Concluída', delivered: 'Entregue', canceled: 'Cancelada' };
const EDITABLE = ['quote', 'awaiting', 'approved', 'rejected', 'in_progress'];   // itens podem mudar
const OPEN = ['quote', 'awaiting', 'approved', 'rejected', 'in_progress', 'done'];
const MAX_FILE = 3 * 1024 * 1024;
const METHODS = { pix: 'Pix', cash: 'Dinheiro', debit_card: 'Cartão de débito', credit_card: 'Cartão de crédito', transfer: 'Transferência', boleto: 'Boleto', check: 'Cheque', other: 'Outro' };
const brlS = c => 'R$ ' + (c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const LOGS = (ctx, req, action, id, changes) => audit.log({ companyId: ctx.company.id, userId: ctx.user.id, action, entity: 'ops_service', entityId: id, changes, ip: ipOf(req) });
const MIMES = /^(image\/(png|jpeg|webp|gif)|application\/pdf|text\/plain|application\/(msword|vnd\.openxmlformats-officedocument\.(wordprocessingml\.document|spreadsheetml\.sheet))|application\/vnd\.ms-excel)$/;

function event(ctx, orderId, kind, text, userId) {
  D.run('INSERT INTO ops_events (id, company_id, order_id, kind, text, user_id, created_at) VALUES (?,?,?,?,?,?,?)', D.uuid(), ctx.company.id, orderId, kind, String(text).slice(0, 1000), userId === undefined ? (ctx.user ? ctx.user.id : null) : userId, D.now());
}
function totals(orderId, discount = 0) {
  const it = D.all('SELECT kind, qty_m, price_cents, cost_cents FROM ops_items WHERE order_id=? AND archived_at IS NULL', orderId);
  const line = (i, f) => Math.round(i.qty_m * i[f] / 1000);
  const services = it.filter(i => i.kind === 'service').reduce((a, i) => a + line(i, 'price_cents'), 0);
  const products = it.filter(i => i.kind === 'product').reduce((a, i) => a + line(i, 'price_cents'), 0);
  const itemCost = it.reduce((a, i) => a + line(i, 'cost_cents'), 0);
  const extra = D.get('SELECT COALESCE(sum(amount_cents),0) v FROM ops_costs WHERE order_id=? AND archived_at IS NULL', orderId).v;
  const total = Math.max(0, services + products - discount), cost = itemCost + extra;
  // autorizado pelo cliente (aprovação por item): é o que pode ser executado, baixa estoque e é cobrado
  const ap = D.all("SELECT qty_m, price_cents, approval FROM ops_items WHERE order_id=? AND archived_at IS NULL", orderId);
  const approvedGross = ap.filter(i => i.approval === 'approved').reduce((a, i) => a + line(i, 'price_cents'), 0), decided = ap.some(i => i.approval !== 'pending');
  return { services_cents: services, products_cents: products, discount_cents: discount, total_cents: total, cost_cents: cost, margin_cents: total - cost,
    approved_cents: decided ? Math.max(0, approvedGross - discount) : null, declined_cents: decided ? ap.filter(i => i.approval === 'declined').reduce((a, i) => a + line(i, 'price_cents'), 0) : null };
}
// Aprovação: lista de itens autorizados (null = todos). Os demais ficam recusados e não são executados nem cobrados.
function decideItems(o, approveIds) {
  const t = D.now(), all = D.all('SELECT id FROM ops_items WHERE order_id=? AND archived_at IS NULL', o.id).map(r => r.id);
  const ok = approveIds ? [...new Set(approveIds)] : all;
  if (ok.some(id => !all.includes(id))) fail(400, 'Item que não pertence a este orçamento');
  if (!ok.length) fail(400, 'Marque ao menos um item autorizado (ou recuse o orçamento)');
  for (const id of all) D.run('UPDATE ops_items SET approval=?, decided_at=? WHERE id=?', ok.includes(id) ? 'approved' : 'declined', t, id);
  return { approved: ok.length, declined: all.length - ok.length, total: totals(o.id, o.discount_cents).approved_cents };
}
const chargeTotal = o => { const t = totals(o.id, o.discount_cents); return t.approved_cents === null ? t.total_cents : t.approved_cents; };
// Recebido na OS: pagamentos registrados aqui + a conta a receber da entrega quando foi baixada direto no Financeiro
function paidOf(o) {
  const p = D.get('SELECT COALESCE(sum(amount_cents),0) v FROM ops_payments WHERE order_id=? AND archived_at IS NULL', o.id).v;
  const fe = o.fin_entry_id ? D.get('SELECT amount_cents, paid_date, canceled_at FROM fin_entries WHERE id=?', o.fin_entry_id) : null;
  const viaFin = fe && fe.paid_date && !fe.canceled_at && !D.get('SELECT 1 FROM ops_payments WHERE fin_entry_id=? AND archived_at IS NULL', o.fin_entry_id) ? fe.amount_cents : 0;
  return p + viaFin;
}
function cashOf(o) { const total = chargeTotal(o), paid = paidOf(o); return { total_cents: total, paid_cents: paid, balance_cents: total - paid }; }
// Receber na OS: fica na OS e, com o BOUT Finance, entra recebido na conta escolhida (padrão: Caixa). Se a OS já
// tem conta a receber em aberto, ela é baixada (sem lançar duas vezes).
function addPayment(ctx, o, p) {
  const cid = ctx.company.id, id = D.uuid(), t = D.now(); let fin = null, acc = null;
  if (ctx.modules.active.has('finance')) {
    require('./finance').ensureSetup(ctx);
    if (p.account_id) { acc = (D.get('SELECT id FROM fin_accounts WHERE id=? AND company_id=? AND archived_at IS NULL', p.account_id, cid) || {}).id; if (!acc) fail(400, 'Conta inválida'); }
    if (!acc) acc = (D.get("SELECT id FROM fin_accounts WHERE company_id=? AND archived_at IS NULL ORDER BY kind='cash' DESC, created_at LIMIT 1", cid) || {}).id || null;
    const open = o.fin_entry_id && D.get('SELECT id, amount_cents FROM fin_entries WHERE id=? AND paid_date IS NULL AND canceled_at IS NULL', o.fin_entry_id);
    if (open) {
      if (open.amount_cents !== p.amount) fail(409, `Esta OS tem uma conta a receber de ${brlS(open.amount_cents)} no Financeiro. Receba esse valor inteiro ou ajuste a conta no Financeiro.`);
      D.run('UPDATE fin_entries SET paid_date=?, account_id=?, payment_method=?, updated_at=? WHERE id=?', p.date, acc, p.method, t, open.id); fin = open.id;
    } else {
      const cat = D.get("SELECT id FROM fin_categories WHERE company_id=? AND kind='income' AND name='Prestação de serviços' AND archived_at IS NULL", cid);
      fin = D.uuid();
      D.run(`INSERT INTO fin_entries (id, company_id, unit_id, kind, description, amount_cents, due_date, competence_date, paid_date, account_id, category_id, customer_id, document, notes, payment_method, created_by, created_at, updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, fin, cid, o.unit_id, 'income', `OS nº ${o.number} · ${o.title}`.slice(0, 200), p.amount, p.date, p.date, p.date, acc, cat ? cat.id : null, o.customer_id, `OS ${o.number}`, 'Recebido na ordem de serviço', p.method, ctx.user.id, t, t);
    }
  }
  D.run('INSERT INTO ops_payments (id, company_id, order_id, amount_cents, method, paid_date, account_id, fin_entry_id, note, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)', id, cid, o.id, p.amount, p.method, p.date, acc, fin, p.note || null, ctx.user.id, t);
  event(ctx, o.id, 'payment', `Pagamento recebido: ${brlS(p.amount)} · ${METHODS[p.method]}${fin ? ' · lançado no financeiro' : ''}`);
  return { id, fin_entry_id: fin };
}
const getOrder = (ctx, id) => { const o = D.get('SELECT * FROM ops_orders WHERE id=? AND company_id=?', id, ctx.company.id); if (!o) fail(404, 'Ordem de serviço não encontrada'); return o; };
const touch = id => D.run('UPDATE ops_orders SET updated_at=? WHERE id=?', D.now(), id);
// Estoque da OS: acerta o que já saiu (movimentos da OS) com as peças autorizadas. zero = devolve tudo o que saiu.
// Assim o lançamento antecipado (⋮ da OS), a conclusão e o cancelamento nunca baixam ou devolvem duas vezes.
function stockSync(ctx, o, zero) {
  const St = require('./stock'), want = new Map(), price = new Map(), out = new Map();
  if (!zero) for (const i of D.all("SELECT product_id, qty_m, price_cents FROM ops_items WHERE order_id=? AND product_id IS NOT NULL AND archived_at IS NULL AND approval<>'declined'", o.id)) { want.set(i.product_id, (want.get(i.product_id) || 0) + i.qty_m); price.set(i.product_id, i.price_cents); }
  for (const m of D.all("SELECT product_id, -sum(qty_m) q FROM stk_moves WHERE company_id=? AND ref_type='ops_order' AND ref_id=? GROUP BY product_id", ctx.company.id, o.id)) out.set(m.product_id, m.q);
  let n = 0;
  for (const pid of new Set([...want.keys(), ...out.keys()])) {
    const d = (want.get(pid) || 0) - (out.get(pid) || 0); if (!d) continue;
    St.move(ctx, d > 0 ? { product_id: pid, unit_id: o.unit_id, kind: 'out', qty_m: -d, unit_value_cents: price.get(pid) ?? null, ref_type: 'ops_order', ref_id: o.id, note: `OS nº ${o.number}` }
      : { product_id: pid, unit_id: o.unit_id, kind: 'return', qty_m: -d, ref_type: 'ops_order', ref_id: o.id, note: `Estorno OS nº ${o.number}` });
    n++;
  }
  return n;
}
// Quem só tem operations.view enxerga tudo; quem executa precisa de manage
function setStatus(ctx, o, to, extra = {}, text) {
  const cols = { status: to, updated_at: D.now(), ...extra }, k = Object.keys(cols);
  D.run(`UPDATE ops_orders SET ${k.map(c => c + '=?').join(',')} WHERE id=?`, ...k.map(c => cols[c]), o.id);
  event(ctx, o.id, 'status', text || `${STATUS[o.status]} → ${STATUS[to]}`);
}
// Alterar itens/desconto depois da aprovação exige nova aprovação do cliente
// Incluir, alterar e retirar itens: quem cria e executa a OS ou quem monta o pedido (autopeças)
const needItems = ctx => { if (!can(ctx, 'operations.parts')) need(ctx, 'operations.manage'); };
function invalidateApproval(ctx, o) {
  // OS aberta direto (sem aprovação do cliente): o que entra no pedido já vale e a OS não volta para orçamento
  if (o.no_approval) { D.run("UPDATE ops_items SET approval='approved', decided_at=? WHERE order_id=? AND approval='pending' AND archived_at IS NULL", D.now(), o.id); return; }
  if (['approved', 'in_progress'].includes(o.status) || o.status === 'awaiting') {
    D.run("UPDATE ops_orders SET status='quote', approved_at=NULL, approved_name=NULL, approved_via=NULL, approved_total_cents=NULL, approval_token_hash=NULL, approval_sent_at=NULL, updated_at=? WHERE id=?", D.now(), o.id);
    D.run("UPDATE ops_items SET approval='pending', decided_at=NULL WHERE order_id=? AND executed_at IS NULL", o.id);
    event(ctx, o.id, 'status', `Orçamento alterado (${STATUS[o.status]} → Orçamento): precisa de nova aprovação do cliente`);
  }
}

function readOrder(ctx, b, partial) {
  const cid = ctx.company.id;
  const o = {
    customer_id: b.customer_id, title: V.str(b.title, { name: 'Título', required: true, max: 160 }),
    equipment: V.str(b.equipment, { name: 'Equipamento/veículo', max: 200 }), reported: V.str(b.reported, { name: 'Problema relatado', max: 4000 }),
    diagnosis: V.str(b.diagnosis, { name: 'Diagnóstico', max: 4000 }), internal_notes: V.str(b.internal_notes, { name: 'Observações internas', max: 4000 }),
    assigned_to: b.assigned_to || null, due_date: V.date(b.due_date, 'Prazo'), quote_valid_until: V.date(b.quote_valid_until, 'Validade do orçamento'),
    discount_cents: money(b.discount_cents, 'Desconto', 0), unit_id: b.unit_id || null,
  };
  if (!o.customer_id || !D.get('SELECT 1 FROM customers WHERE id=? AND company_id=?', o.customer_id, cid)) fail(400, 'Escolha o cliente');
  if (o.assigned_to && !D.get("SELECT 1 FROM memberships WHERE company_id=? AND user_id=? AND status='active'", cid, o.assigned_to)) fail(400, 'Responsável inválido');
  if (o.unit_id && !D.get('SELECT 1 FROM units WHERE id=? AND company_id=? AND archived_at IS NULL', o.unit_id, cid)) fail(400, 'Unidade inválida');
  if (!o.unit_id) o.unit_id = (D.get('SELECT id FROM units WHERE company_id=? AND archived_at IS NULL ORDER BY is_primary DESC, name LIMIT 1', cid) || {}).id || null;
  return o;
}
const OCOLS = ['customer_id', 'title', 'equipment', 'reported', 'diagnosis', 'internal_notes', 'assigned_to', 'due_date', 'quote_valid_until', 'discount_cents', 'unit_id'];

function readItem(ctx, b) {
  const kind = V.oneOf(b.kind, ['service', 'product'], 'Tipo do item');
  let product_id = null, service_id = null, description = V.str(b.description, { name: 'Descrição', max: 200 }), cost = money(b.cost_cents, 'Custo', 0), price = money(b.price_cents, 'Preço', null);
  // serviço do catálogo (ex.: Troca de óleo): descrição, preço e custo vêm do cadastro, a menos que venham no pedido
  if (kind === 'service' && b.service_id) {
    const s = D.get('SELECT * FROM ops_services WHERE id=? AND company_id=?', b.service_id, ctx.company.id); if (!s) fail(400, 'Serviço inválido');
    service_id = s.id; description = description || s.name; if (price === null) price = s.price_cents;
    if (b.cost_cents === undefined || b.cost_cents === null || b.cost_cents === '') cost = s.cost_cents;
  }
  if (kind === 'product' && b.product_id) {
    if (!ctx.modules.active.has('stock')) fail(400, 'Ative o BOUT Stock para usar produtos do estoque');
    const p = D.get('SELECT * FROM stk_products WHERE id=? AND company_id=? AND archived_at IS NULL', b.product_id, ctx.company.id); if (!p) fail(400, 'Produto inválido');
    product_id = p.id; description = description || p.name; cost = p.avg_cost_cents; if (price === null) price = p.price_cents || 0;
  }
  if (!description) fail(400, 'Descrição é obrigatória');
  return { kind, product_id, service_id, description, qty_m: qtyM(b.qty_m ?? 1000), price_cents: price ?? 0, cost_cents: cost };
}

function detail(ctx, o) {
  const cid = ctx.company.id;
  const c = D.get('SELECT id, name, phone, email, document, street, number, complement, district, city, state, zip FROM customers WHERE id=?', o.customer_id) || {};
  return { ...o, approval_token_hash: undefined, vehicle: o.vehicle_id ? D.get('SELECT id, plate, model, year, color, last_km FROM ops_vehicles WHERE id=?', o.vehicle_id) : null, has_link: !!o.approval_token_hash, status_label: STATUS[o.status], customer: c,
    assigned: o.assigned_to ? (D.get('SELECT id, name FROM users WHERE id=?', o.assigned_to) || null) : null,
    items: D.all('SELECT i.*, p.sku, p.location, (SELECT COALESCE(sum(b.qty_m - b.reserved_m),0) FROM stk_balances b WHERE b.product_id=i.product_id) AS available_m FROM ops_items i LEFT JOIN stk_products p ON p.id=i.product_id WHERE i.order_id=? AND i.archived_at IS NULL ORDER BY i.position, i.rowid', o.id),
    costs: D.all('SELECT c.*, u.name AS user FROM ops_costs c LEFT JOIN users u ON u.id=c.created_by WHERE c.order_id=? AND c.archived_at IS NULL ORDER BY c.created_at', o.id),
    checklist: D.all('SELECT k.*, u.name AS done_by_name FROM ops_checklist k LEFT JOIN users u ON u.id=k.done_by WHERE k.order_id=? AND k.archived_at IS NULL ORDER BY k.position, k.rowid', o.id),
    attachments: D.all('SELECT a.id, a.name, a.mime, a.size, a.is_public, a.stage, a.created_at, u.name AS user FROM ops_attachments a LEFT JOIN users u ON u.id=a.created_by WHERE a.order_id=? AND a.company_id=? AND a.archived_at IS NULL ORDER BY a.created_at', o.id, cid),
    payments: D.all('SELECT p.id, p.amount_cents, p.method, p.paid_date, p.note, p.fin_entry_id, p.archived_at, p.archive_reason, p.created_at, u.name AS user, a.name AS account FROM ops_payments p LEFT JOIN users u ON u.id=p.created_by LEFT JOIN fin_accounts a ON a.id=p.account_id WHERE p.order_id=? ORDER BY p.created_at', o.id).map(p => ({ ...p, method_label: METHODS[p.method] })),
    cash: cashOf(o),
    events: D.all('SELECT e.kind, e.text, e.created_at, u.name AS user FROM ops_events e LEFT JOIN users u ON u.id=e.user_id WHERE e.order_id=? ORDER BY e.created_at DESC, e.rowid DESC', o.id),
    totals: totals(o.id, o.discount_cents),
    fin_entry: o.fin_entry_id ? D.get('SELECT id, amount_cents, due_date, paid_date, canceled_at FROM fin_entries WHERE id=?', o.fin_entry_id) : null };
}
function listRows(ctx, { status = 'open', q = '', mine = false, customer = null, page = 1, size = 50 } = {}) {
  const cid = ctx.company.id; let where = 'o.company_id=? AND o.archived_at IS NULL'; const a = [cid];
  if (status === 'open') where += " AND o.status IN ('quote','awaiting','approved','rejected','in_progress','done')";
  else if (status === 'notes') where += " AND o.note_pending_at IS NOT NULL AND o.status IN ('quote','awaiting','approved','rejected','in_progress','done')";
  else if (status === 'late') { where += " AND o.status IN ('approved','in_progress') AND o.due_date < ?"; a.push(today()); }
  else if (STATUS[status]) { where += ' AND o.status=?'; a.push(status); }
  if (mine) { where += ' AND o.assigned_to=?'; a.push(ctx.user.id); }
  if (customer) { where += ' AND o.customer_id=?'; a.push(customer); }
  if (q) { const n = parseInt(q, 10); where += ' AND (' + D.matchSql('c.name', 'o.title', 'o.equipment', 'v.plate', 'v.model') + ' OR o.number=?)'; a.push(q, Number.isFinite(n) ? n : -1); }
  const from = 'FROM ops_orders o JOIN customers c ON c.id=o.customer_id LEFT JOIN users u ON u.id=o.assigned_to LEFT JOIN ops_vehicles v ON v.id=o.vehicle_id';
  const total = D.get(`SELECT count(*) n ${from} WHERE ${where}`, ...a).n;
  const rows = D.all(`SELECT o.id, o.number, o.title, o.equipment, o.status, o.due_date, o.created_at, o.discount_cents, o.note_pending_at, o.stock_applied_at, o.fin_entry_id, c.name AS customer, u.name AS assigned ${from} WHERE ${where}
    ORDER BY CASE o.status WHEN 'in_progress' THEN 0 WHEN 'approved' THEN 1 WHEN 'awaiting' THEN 2 WHEN 'quote' THEN 3 WHEN 'done' THEN 4 ELSE 5 END, o.due_date IS NULL, o.due_date, o.number DESC LIMIT ? OFFSET ?`, ...a, size, (page - 1) * size)
    .map(r => ({ ...r, status_label: STATUS[r.status], total_cents: totals(r.id, r.discount_cents).total_cents, late: !!(r.due_date && r.due_date < today() && ['approved', 'in_progress'].includes(r.status)) }));
  return { total, rows, page, pages: Math.max(1, Math.ceil(total / size)) };
}
function summary(ctx) {
  const cid = ctx.company.id, cnt = st => D.get(`SELECT count(*) n FROM ops_orders WHERE company_id=? AND archived_at IS NULL AND status IN (${st})`, cid).n;
  return { notes: D.get("SELECT count(*) n FROM ops_orders WHERE company_id=? AND archived_at IS NULL AND note_pending_at IS NOT NULL AND status IN ('quote','awaiting','approved','rejected','in_progress','done')", cid).n, quote: cnt("'quote','rejected'"), awaiting: cnt("'awaiting'"), approved: cnt("'approved'"), in_progress: cnt("'in_progress'"), done: cnt("'done'"),
    late: D.get("SELECT count(*) n FROM ops_orders WHERE company_id=? AND archived_at IS NULL AND status IN ('approved','in_progress') AND due_date < ?", cid, today()).n };
}
// Relatório do período: OS entregues, faturamento, custo, margem, tempo médio e por responsável
function report(ctx, from, to) {
  const cid = ctx.company.id;
  const rows = D.all("SELECT o.id, o.discount_cents, o.created_at, o.delivered_at, o.assigned_to, u.name AS assigned FROM ops_orders o LEFT JOIN users u ON u.id=o.assigned_to WHERE o.company_id=? AND o.status='delivered' AND date(o.delivered_at,'-3 hours') BETWEEN ? AND ?", cid, from, to);
  const by = new Map(); let rev = 0, cost = 0, days = 0;
  for (const r of rows) {
    const t = totals(r.id, r.discount_cents); rev += t.total_cents; cost += t.cost_cents; days += (Date.parse(r.delivered_at) - Date.parse(r.created_at)) / 864e5;
    const k = r.assigned || 'Sem responsável', x = by.get(k) || { name: k, orders: 0, revenue_cents: 0 }; x.orders++; x.revenue_cents += t.total_cents; by.set(k, x);
  }
  const created = D.get('SELECT count(*) n FROM ops_orders WHERE company_id=? AND date(created_at,\'-3 hours\') BETWEEN ? AND ?', cid, from, to).n;
  const approved = D.get("SELECT count(*) n FROM ops_orders WHERE company_id=? AND approved_at IS NOT NULL AND date(created_at,'-3 hours') BETWEEN ? AND ?", cid, from, to).n;
  const rejected = D.get("SELECT count(*) n FROM ops_orders WHERE company_id=? AND status='rejected' AND date(created_at,\'-3 hours\') BETWEEN ? AND ?", cid, from, to).n;
  return { from, to, delivered: rows.length, revenue_cents: rev, cost_cents: cost, margin_cents: rev - cost, avg_ticket_cents: rows.length ? Math.round(rev / rows.length) : 0,
    avg_days: rows.length ? Math.round((days / rows.length) * 10) / 10 : null, created, approved, rejected, approval_rate_pct: approved + rejected ? Math.round((approved / (approved + rejected)) * 100) : null,
    by_assignee: [...by.values()].sort((a, b) => b.revenue_cents - a.revenue_cents) };
}

// Vendas por mecânico: OS entregues no período, pelo Responsável da OS (quem abre já fica como responsável).
// Quem cuida do caixa (operations.close) vê todos; o mecânico, com o próprio login, vê só as dele.
function sales(ctx, from, to, mine) {
  const cid = ctx.company.id, by = new Map(), me = ctx.user.id;
  const row = (uid, name) => { const k = uid || ''; if (!by.has(k)) by.set(k, { user_id: uid || null, name: name || 'Sem responsável', delivered: 0, services_cents: 0, products_cents: 0, revenue_cents: 0, open_orders: 0, open_cents: 0 }); return by.get(k); };
  if (mine) row(me, (D.get('SELECT name FROM users WHERE id=?', me) || {}).name);
  const who = mine ? ' AND o.assigned_to=?' : '', wa = mine ? [me] : [];
  for (const r of D.all(`SELECT o.id, o.discount_cents, o.assigned_to, u.name FROM ops_orders o LEFT JOIN users u ON u.id=o.assigned_to WHERE o.company_id=? AND o.status='delivered' AND date(o.delivered_at,'-3 hours') BETWEEN ? AND ?${who}`, cid, from, to, ...wa)) {
    const t = totals(r.id, r.discount_cents), x = row(r.assigned_to, r.name); x.delivered++; x.services_cents += t.services_cents; x.products_cents += t.products_cents; x.revenue_cents += t.total_cents;
  }
  for (const r of D.all(`SELECT o.id, o.discount_cents, o.assigned_to, u.name FROM ops_orders o LEFT JOIN users u ON u.id=o.assigned_to WHERE o.company_id=? AND o.archived_at IS NULL AND o.status IN ('approved','in_progress','done')${who}`, cid, ...wa)) {
    const t = totals(r.id, r.discount_cents), x = row(r.assigned_to, r.name); x.open_orders++; x.open_cents += t.approved_cents === null ? t.total_cents : t.approved_cents;
  }
  const rows = [...by.values()].sort((a, b) => b.revenue_cents - a.revenue_cents || b.open_cents - a.open_cents || a.name.localeCompare(b.name));
  return { from, to, scope: mine ? 'mine' : 'all', rows, total_cents: rows.reduce((a, x) => a + x.revenue_cents, 0) };
}

/* ---------- pedido falado ---------- */
// A fala vira OS: cliente, veículo, problema e o pedido (serviços e peças) com quantidade e preço quando ditos.
// Quem fala não precisa dizer "peça" ou "serviço": "trocar o óleo e colocar filtro 40 reais" já vira dois itens.
const VOICE_TOOL = { name: 'abrir_ordem_de_servico', description: 'Registra os dados da ordem de serviço ditada.', input_schema: { type: 'object', properties: {
  cliente: { type: 'string', description: 'Nome do cliente, como foi dito' }, telefone: { type: 'string' },
  placa: { type: 'string', description: 'Placa do veículo, só letras e números (ex.: ABC1D23)' }, veiculo: { type: 'string', description: 'Marca e modelo (ex.: Gol 1.0)' },
  ano: { type: 'integer' }, cor: { type: 'string' }, km: { type: 'integer', description: 'Quilometragem' },
  problema: { type: 'string', description: 'Só a reclamação ou o defeito relatado (ex.: barulho na roda). Não repita aqui os itens do pedido.' },
  itens: { type: 'array', description: 'Tudo o que foi pedido para trocar, colocar, fazer, vender ou cobrar, mesmo sem dizer "peça" ou "serviço"', items: { type: 'object', properties: {
    tipo: { type: 'string', enum: ['servico', 'peca'], description: 'servico = mão de obra (troca, alinhamento, revisão); peca = produto (filtro, pastilha, óleo)' },
    descricao: { type: 'string', description: 'Nome do item. Se estiver na lista de serviços cadastrados, use o nome da lista' },
    quantidade: { type: 'number' },
    preco_unitario: { type: 'number', description: 'Preço em reais de UMA unidade, só se foi dito (ex.: "150 reais" = 150; "4 pneus por 1200 no total" = 300)' } }, required: ['tipo', 'descricao'] } } } } };
const cut = (v, n) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : null);
const plateNorm = v => { const p = String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); return /^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/.test(p) ? p : null; };
const intIn = (v, a, b) => { const n = Number(v); return Number.isInteger(n) && n >= a && n <= b ? n : null; };
function fromAi(i) {
  const items = (Array.isArray(i.itens) ? i.itens : []).slice(0, 30).map(x => { const pr = Number(x && x.preco_unitario);
    return { kind: x && x.tipo === 'peca' ? 'product' : 'service', description: cut(x && x.descricao, 200), heard: cut(x && x.descricao, 200), noun: '', guess: false,
      qty: Number(x && x.quantidade) > 0 && Number(x.quantidade) <= 10000 ? Number(x.quantidade) : 1, price_cents: pr > 0 && pr < 1e7 ? Math.round(pr * 100) : null }; }).filter(x => x.description);
  return { customer: cut(i.cliente, 120), phone: cut(i.telefone, 30), plate: plateNorm(i.placa), plate_heard: cut(i.placa, 20), model: cut(i.veiculo, 120), year: intIn(i.ano, 1900, 2100), color: cut(i.cor, 40), km: intIn(i.km, 0, 5e6), problem: cut(i.problema, 4000), items };
}
// Palavras que não identificam um item (artigos, preposições, muletas da fala) e verbos do pedido
const STOPW = new Set('a o as os um uma uns umas de do da dos das no na nos nas em com para pra pro por pelo pela e ou que ele ela isso esse essa este esta tambem ai entao tipo ja bom ok favor la aqui'.split(' '));
const FILLW = new Set('abre abra abrir cria criar crie monta montar nova novo os ordem servico pedido cliente oi ola precisa preciso precisando tem vai vamos pode quero quer'.split(' '));
const VERBW = new Set('trocar troca troque trocou substituir substitua substitui colocar coloca coloque colocou botar bote bota instalar instale instala fazer faca vender usar cobrar cobra cobre'.split(' '));
const sing = w => (w.length > 3 && /[^s]s$/.test(w) ? w.slice(0, -1) : w);
const wordsOf = d => (D.fold(d || '').match(/[a-z0-9]+/g) || []).filter(w => !STOPW.has(w) && !/^\d+$/.test(w)).map(sing);
const sig = d => wordsOf(d).some(w => !VERBW.has(w) && !FILLW.has(w));
const NUMS = { um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10 };
const NW = { zero: 0, um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, onze: 11, doze: 12, treze: 13, quatorze: 14, catorze: 14, quinze: 15,
  dezesseis: 16, dezessete: 17, dezoito: 18, dezenove: 19, vinte: 20, trinta: 30, quarenta: 40, cinquenta: 50, sessenta: 60, setenta: 70, oitenta: 80, noventa: 90, cem: 100, cento: 100,
  duzentos: 200, duzentas: 200, trezentos: 300, trezentas: 300, quatrocentos: 400, quatrocentas: 400, quinhentos: 500, quinhentas: 500, seiscentos: 600, seiscentas: 600,
  setecentos: 700, setecentas: 700, oitocentos: 800, oitocentas: 800, novecentos: 900, novecentas: 900 };
const NWA = Object.keys(NW).concat('mil').sort((a, b) => b.length - a.length).join('|');
const WNUM = `(?:${NWA})(?:\\s+(?:e\\s+)?(?:${NWA}))*`, DNUM = '\\d{1,3}(?:\\.\\d{3})+(?:,\\d{1,2})?|\\d+(?:[.,]\\d{1,2})?';
// "R$ 150", "150 reais", "cento e vinte reais", "por 80", "valor 1.200,00", "... e 50 centavos" (busca no texto sem acento)
const PRICE = new RegExp(`(?:r\\$\\s*(${DNUM})(?:\\s*(?:reais|real)(?![a-z]))?|(?<![a-z0-9])(${DNUM}|${WNUM})\\s*(?:reais|real|contos?|pilas?)(?![a-z])`
  + `|(?<![a-z0-9])(?:por|valor(?: de)?|preco(?: de)?|custa(?:ndo)?|cobra(?:r|ndo)?|sai por|fica por|fica em|no valor de)\\s+(${DNUM})(?:\\s*(?:reais|real)(?![a-z]))?(?![\\d.,]|\\s*(?:x|vez|vezes|unidades?|litros?|km|mil|metros?|anos?)(?![a-z])))`
  + `(?:\\s+e\\s+(\\d{1,2}|${WNUM})\\s+centavos?)?`, 'g');
function wordsNum(s) {
  let total = 0, cur = 0, any = false;
  for (const w of s.split(/\s+/)) { if (!w || w === 'e') continue; if (w === 'mil') { total += (cur || 1) * 1000; cur = 0; any = true; } else if (Object.hasOwn(NW, w)) { cur += NW[w]; any = true; } else return null; }
  return any ? total + cur : null;
}
function toCents(n) {
  if (!n) return null;
  if (/\d/.test(n)) { let s = n; if (/^\d{1,3}(?:\.\d{3})+/.test(s)) s = s.replace(/\./g, ''); const v = Number(s.replace(',', '.')); return Number.isFinite(v) && v > 0 && v < 1e7 ? Math.round(v * 100) : null; }
  const w = wordsNum(n); return w ? w * 100 : null;
}
const srcOf = (t, f) => (f.length === t.length ? t : f); // a busca é feita sem acento; o texto devolvido é o original
function takePrice(part) {
  const f = D.fold(part), src = srcOf(part, f); PRICE.lastIndex = 0; const m = PRICE.exec(f);
  if (!m) return { rest: part, cents: null };
  let c = toCents(m[1] || m[2] || m[3]); if (c === null) return { rest: part, cents: null };
  if (m[4]) { const cc = /\d/.test(m[4]) ? Number(m[4]) : wordsNum(m[4]); if (cc !== null && cc < 100) c += cc; }
  const rest = (src.slice(0, m.index) + ' ' + src.slice(m.index + m[0].length))
    .replace(/(?<![\p{L}\d])(?:cada(?: um| uma)?|a unidade|no total|o total|ao todo|total)(?![\p{L}\d])/giu, ' ')
    .replace(/^\s*(?:cobra|cobrar|cobre|cobrando|valor|pre[cç]o)(?![\p{L}\d])/iu, ' ')
    .replace(/\s+(?:por|pelo|pela|de|a|no valor de|valor de|valor|pre[cç]o|custa|custando|cobra|cobrar|cobrando|fica|sai)\s*$/i, ' ');
  return { rest, cents: c, total: /(?<![a-z])(?:total|ao todo|tudo|todos|todas)(?![a-z])/.test(f), each: /(?<![a-z])cada(?![a-z])/.test(f) };
}
// Corta depois de cada preço: "pastilha 150 reais filtro 40 reais" são dois itens
function splitPrices(part) {
  const f = D.fold(part), src = srcOf(part, f), out = []; let last = 0, m; PRICE.lastIndex = 0;
  while ((m = PRICE.exec(f))) { out.push(src.slice(last, m.index + m[0].length)); last = m.index + m[0].length; if (!m[0]) PRICE.lastIndex++; }
  const tail = src.slice(last);
  if (out.length && /^\s*(?:cada(?: um| uma)?|a unidade|unidade|no total|o total|total|ao todo|tudo)?[\s.,;]*$/.test(D.fold(tail))) out[out.length - 1] += tail; else out.push(tail);
  return out.filter(s => s.trim());
}
const pieces = v => String(v).split(/[,;]|\.\s/).flatMap(splitPrices).filter(s => s.trim());
// Verbos que abrem um item: o grupo diz como nomear o item fora do cadastro e se costuma ser serviço ou peça
const ACTS = [['trocar|troca|troque|substituir|substitua', 'Troca de ', 'service'], ['instalar|instale', 'Instalação de ', 'service'], ['fazer|faca', '', 'service'],
  ['colocar|coloca|coloque|botar|bote|vender|usar|preciso d[aeo]s?|precisa d[aeo]s?|precisando d[aeo]s?', '', 'product']];
const ACT_RE = new RegExp(`^(?:(?:precisa|tem que|vai|vamos|pode|quero|quer)(?: de)?\\s+)?(${ACTS.map(a => a[0]).join('|')})(?![a-z])`);
const KEYS = [['skip', 'ordem de servico|ordem servico'],
  ['customer', 'para o cliente|pro cliente|para a cliente|pra cliente|do cliente|da cliente|cliente|(?:os|ordem de servico|pedido) (?:para o|para a|para|pra|pro)'],
  ['phone', 'telefone|celular|whatsapp|zap'], ['plate', 'placa'],
  ['model', 'veiculo|carro|moto|modelo|caminhonete|caminhao'], ['year', 'ano'], ['color', 'cor'], ['km', 'quilometragem|quilometros|km'],
  ['problem', 'problema|defeito|reclamacao|queixa|reclamando de'], ['product', 'pecas|peca|produtos|produto'], ['service', 'servicos|servico|mao de obra'],
  ['act', ACTS.map(a => a[0]).join('|')]];
const SHORT = new Set(['customer', 'phone', 'plate', 'model', 'year', 'color', 'km']);
const tidy = s => { let v = String(s || ''), prev; do { prev = v; v = v.replace(/^[\s,:;.-]+|[\s,:;.-]+$/g, '').replace(/^(?:e|é|com|de|do|da|o|a|os|as|um|uma|tal|que|é a|é o|também|tambem|aí|ai|então|entao)\s+/i, '').replace(/\s+(?:com|e|de|do|da|o|a|os|as|no|na|tal|um|uma|que|ele|ela|precisa|preciso|tem que|vai|vamos|pode|quero|quer|também|tambem|aí|ai|então|entao|pro|pra|para)$/i, ''); } while (v !== prev); return v.trim(); };
// "placa ABC1D23 gol 2015 barulho na roda" (sem vírgulas): separa a placa, o modelo com ano e o resto
function splitPlate(v) {
  const toks = String(v).trim().split(/\s+/); let acc = '';
  for (let i = 0; i < toks.length && i < 9; i++) { acc += toks[i].replace(/[^A-Za-z0-9]/g, ''); const p = plateNorm(acc); if (p) return { plate: p, rest: toks.slice(i + 1).join(' ') }; if (acc.length >= 7) break; }
  return null;
}
const NOT_MODEL = /^(?:esta|ta|estava|com|faz|fazendo|nao|ficou|fica|tem|deu|apresenta\w*|parou|quebrou|precisa|preciso|vai|veio|chegou|que|ele|e|esquentando|batendo|falhando|morrendo|puxando|vazando)(?![a-z])/;
function mkItem(text, heardPre, kind, prefer, noun, P, guess) {
  text = String(text).replace(/\s+/g, ' '); heardPre = String(heardPre || '').replace(/\s+/g, ' ');
  let part = tidy(text), qty = 1;
  const m = part.match(/^(\d+)\s*x?\s+(.+)$/i) || (() => { const w = part.split(' '), n = NUMS[D.fold(w[0])]; return n && w.length > 1 ? [null, String(n), w.slice(1).join(' ')] : null; })();
  if (m) { qty = Number(m[1]); part = tidy(m[2]); }
  part = tidy(part.replace(/^(?:litros?|unidades?)\s+de\s+/i, ''));
  let cents = P ? P.cents : null; if (cents !== null && P.total && !P.each && qty > 1) cents = Math.round(cents / qty);
  return { kind, prefer, noun: noun || '', description: part.slice(0, 200), heard: tidy((heardPre ? heardPre + ' ' : '') + text).replace(/\s+/g, ' ').slice(0, 200),
    qty: qty > 0 && qty <= 10000 ? qty : 1, price_cents: cents, guess: !!guess };
}
// Sem IA: separa o texto pelas palavras-chave e pelos verbos ditos (a busca ignora acentos; o valor é copiado do texto original)
function parseSpoken(text) {
  const T = ' ' + String(text).replace(/\s+/g, ' ').trim() + ' ', F = D.fold(T), hits = [];
  for (const [k, alt] of KEYS) for (const m of F.matchAll(new RegExp(`(?<![a-z0-9])(?:${alt})(?![a-z0-9])`, 'g'))) hits.push({ k, s: m.index, e: m.index + m[0].length });
  hits.sort((a, b) => a.s - b.s || b.e - a.e);
  // "para o cliente Cliente Novo": o segundo "cliente" já é parte do nome
  const clean = []; for (const h of hits) { const L = clean[clean.length - 1]; if (L && (h.s < L.e || (h.k === 'customer' && L.k === 'customer' && /^\s*(?:(?:o|a|do|da) )?(?:cliente)?\s*$/.test(F.slice(L.e, h.s))))) continue; clean.push(h); }
  const segs = [{ k: 'free', v: T.slice(0, clean.length ? clean[0].s : T.length) }];
  clean.forEach((h, i) => segs.push({ k: h.k, kw: T.slice(h.s, h.e), v: T.slice(h.k === 'act' ? h.s : h.e, i + 1 < clean.length ? clean[i + 1].s : T.length) }));
  const one = {}, items = [], prob = [];
  const push = it => {
    if (!it) return;
    if (!sig(it.description)) { if (it.price_cents !== null) { const prev = [...items].reverse().find(x => x.price_cents === null && !x.guess); if (prev) prev.price_cents = it.price_cents; } return; }
    items.push(it);
  };
  const addAct = piece => {
    const P = takePrice(piece), rest = tidy(P.rest), m = D.fold(rest).match(ACT_RE);
    if (!m) return push(mkItem(rest, '', null, 'service', '', P, false));
    const g = ACTS.find(a => new RegExp(`^(?:${a[0]})$`).test(m[1])), verb = rest.slice(0, m[0].length), subs = rest.slice(m[0].length).split(/\s+e\s+|\s+mais\s+/i);
    subs.forEach((s, j) => push(mkItem(s, j ? '' : verb, null, g[2], g[1], j === subs.length - 1 ? P : null, false)));
  };
  const freeText = v => { for (const p of pieces(v)) {
    const P = takePrice(p), t = tidy(P.rest);
    if (ACT_RE.test(D.fold(t))) addAct(p);
    else if (P.cents !== null) push(mkItem(t, '', null, 'service', '', P, false));
    else if (sig(t)) { prob.push(t.replace(/\s+/g, ' ')); push(mkItem(t, '', null, null, '', null, true)); }
  } };
  for (const sg of segs) {
    if (SHORT.has(sg.k)) {
      const [head, ...rest] = sg.v.split(/[,;]|\.\s/); let v = tidy(head);
      if (sg.k === 'plate') { const sp = splitPlate(v); if (sp) { v = sp.plate; const my = sp.rest.match(/^\s*(.{2,40}?)\s+((?:19|20)\d{2})(?!\d)(.*)$/);
        if (my && !NOT_MODEL.test(D.fold(tidy(my[1])))) { if (!one.model) one.model = tidy(my[1]); if (!one.year) one.year = my[2]; if (my[3].trim()) freeText(my[3]); } else if (sp.rest.trim()) freeText(sp.rest); } }
      // "o carro está com barulho": é o relato, não o modelo
      if (sg.k === 'model' && v && (NOT_MODEL.test(D.fold(v)) || v.split(' ').length > 5)) { freeText(sg.kw + ' ' + head); v = ''; }
      if (sg.k === 'customer') { const c = v.replace(/^(?:(?:o|a) )?cliente\s+/i, ''); if (c.trim()) v = tidy(c); }
      if (v && !one[sg.k]) one[sg.k] = v; if (rest.length) freeText(rest.join(', ')); continue;
    }
    if (sg.k === 'product' || sg.k === 'service') { for (const p of pieces(sg.v)) { const P = takePrice(p); for (const [j, s, all] of tidy(P.rest).split(/\s+e\s+|\s+mais\s+/i).map((s, j, a) => [j, s, a])) push(mkItem(s, '', sg.k, sg.k, '', j === all.length - 1 ? P : null, false)); } continue; }
    if (sg.k === 'act') { const [first, ...rest] = sg.v.split(/[,;]|\.\s/); for (const p of splitPrices(first)) (ACT_RE.test(D.fold(tidy(p))) ? addAct(p) : freeText(p)); if (rest.length) freeText(rest.join(', ')); continue; }
    freeText(sg.v); // problema, abertura ("abre uma OS") e o que sobrou
  }
  const anyPlate = (T.toUpperCase().match(/\b[A-Z]{3}[\s-]?\d[A-Z0-9][\s-]?\d{2}\b/) || [])[0];
  const plate = plateNorm(one.plate && one.plate.replace(/\s/g, '').slice(0, 10)) || plateNorm(anyPlate);
  let model = one.model || null, year = one.year ? intIn((one.year.match(/\d{4}/) || [])[0], 1900, 2100) : null;
  if (model) { const y = model.match(/\b(19|20)\d{2}\b/); if (y && !year) year = Number(y[0]); if (y) model = tidy(model.replace(y[0], '')); }
  let km = null; if (one.km) { const m = D.fold(one.km).match(/(\d[\d.]*)\s*(mil)?/); if (m) km = intIn(Number(m[1].replace(/\./g, '')) * (m[2] ? 1000 : 1), 0, 5e6); }
  return { customer: cut(one.customer, 120), phone: one.phone ? cut(one.phone.replace(/[^\d()+\s-]/g, '').trim(), 30) : null, plate, plate_heard: plate ? null : cut(one.plate, 20), model: cut(model, 120), year,
    color: cut(one.color && one.color.split(' ')[0], 40), km, problem: cut(prob.join(', '), 4000), items: items.slice(0, 30) };
}
const likeAll = (col, ws) => ws.map(() => `bout_fold(${col}) LIKE ?`).join(' AND ');
// Áudio numa OS que já existe: procura nas OS em aberto o nº dito, a placa (mesmo falada com espaços), o nome completo
// do cliente (ou nome e sobrenome) e o carro (modelo). Cada OS volta com o motivo; a mais certa vem primeiro.
function openOrdersSpoken(cid, text, { num, vid, cus }) {
  const T = ' ' + D.fold(text).replace(/[^a-z0-9]+/g, ' ').trim() + ' ', TA = T.replace(/ /g, '');
  const has = ws => ws.length && T.includes(' ' + ws.join(' ') + ' ');
  const rows = D.all(`SELECT o.id, o.number, o.title, o.status, o.customer_id, o.vehicle_id, c.name AS customer, v.plate, v.model FROM ops_orders o JOIN customers c ON c.id=o.customer_id LEFT JOIN ops_vehicles v ON v.id=o.vehicle_id
    WHERE o.company_id=? AND o.archived_at IS NULL AND o.status IN ('quote','awaiting','approved','rejected','in_progress') ORDER BY o.number DESC LIMIT 500`, cid);
  const out = [];
  for (const r of rows) {
    const nw = D.fold(r.customer).replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
    const mw = D.fold(r.model || '').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(w => w.length >= 2 && !/^(19|20)\d{2}$/.test(w));
    const why = []; let score = 0;
    if (num && r.number === num) { score += 100; why.push('nº da OS'); }
    const plate = r.plate && String(r.plate).toLowerCase();
    if ((vid && r.vehicle_id === vid) || (plate && plate.length >= 7 && TA.includes(plate))) { score += 90; why.push('placa'); }
    if (nw.length >= 2 && has(nw)) { score += 80; why.push('nome completo'); }
    else if (nw.length >= 2 && has([nw[0], nw[nw.length - 1]])) { score += 70; why.push('nome e sobrenome'); }
    else if (cus && r.customer_id === cus && !why.includes('placa')) { score += 60; why.push('cliente'); }
    if (mw.length && has(mw)) { score += why.length ? 20 : 30; why.push('carro'); }
    if (score) out.push({ id: r.id, number: r.number, title: r.title, status: r.status, customer: r.customer, plate: r.plate, model: r.model, status_label: STATUS[r.status], why, score });
  }
  return out.sort((a, b) => b.score - a.score || b.number - a.number).slice(0, 6);
}
const cap = s => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
// Liga o que foi dito ao cadastro: veículo pela placa (e seu dono), cliente pelo nome, serviços e peças pelas palavras do nome
function matchSpoken(ctx, f) {
  const cid = ctx.company.id, out = { vehicle: null, customer: null, candidates: [], items: [] };
  if (f.plate) { const v = D.get('SELECT v.id, v.plate, v.model, v.year, v.color, v.last_km, v.customer_id, c.name AS customer FROM ops_vehicles v JOIN customers c ON c.id=v.customer_id WHERE v.company_id=? AND v.plate=?', cid, f.plate); if (v) { out.vehicle = v; out.customer = { id: v.customer_id, name: v.customer }; } }
  if (!out.customer && f.customer) {
    const n = D.fold(f.customer), rows = D.all('SELECT id, name, phone FROM customers WHERE company_id=? AND archived_at IS NULL AND bout_fold(name) LIKE ? ORDER BY name LIMIT 6', cid, `%${n}%`);
    const exact = rows.find(r => D.fold(r.name) === n); out.customer = exact || (rows.length === 1 ? rows[0] : null); out.candidates = rows;
  }
  const stock = ctx.modules.active.has('stock');
  // "pastilhas freio" acha "Pastilha de freio": todas as palavras precisam estar no nome
  const svc = ws => (ws.length ? D.get(`SELECT id, name, price_cents FROM ops_services WHERE company_id=? AND archived_at IS NULL AND ${likeAll('name', ws)} ORDER BY length(name) LIMIT 1`, cid, ...ws.map(w => `%${w}%`)) : null);
  const prod = ws => (stock && ws.length ? D.get(`SELECT p.id, p.name, p.sku, p.price_cents, p.location, (SELECT COALESCE(sum(b.qty_m - b.reserved_m),0) FROM stk_balances b WHERE b.product_id=p.id) AS available_m
      FROM stk_products p WHERE p.company_id=? AND p.archived_at IS NULL AND ((${likeAll('p.name', ws)})${ws.length === 1 ? ' OR bout_fold(p.sku)=?' : ''}) ORDER BY length(p.name) LIMIT 1`,
    cid, ...ws.map(w => `%${w}%`), ...(ws.length === 1 ? [ws[0]] : [])) : null);
  for (const it of f.items || []) {
    const w2 = wordsOf(it.description).filter(w => !VERBW.has(w) && !FILLW.has(w)), w1 = wordsOf((it.noun || '') + ' ' + it.description).filter(w => !FILLW.has(w));
    if (!w2.length) continue;
    let tries;
    if (it.guess) { if (!w2.some(w => w.length >= 4)) continue; tries = [[svc, w1], [prod, w1]]; }
    else if (it.kind === 'product') tries = [[prod, w1], [prod, w2], [svc, w1]];
    else if (it.kind === 'service') tries = [[svc, w1], [svc, w2], [prod, w1]];
    else if (it.prefer === 'product') tries = [[prod, w1], [prod, w2], [svc, w1], [svc, w2]];
    else tries = [[svc, w1], [svc, w2], [prod, w2]];
    let hit = null, type = null; for (const [fn, ws] of tries) { const r = fn(ws); if (r) { hit = r; type = fn === svc ? 'service' : 'product'; break; } }
    if (!hit && it.guess) continue;
    const said = it.price_cents !== null && it.price_cents !== undefined, qty_m = Math.round(it.qty * 1000), heard = it.heard || it.description;
    out.items.push(type === 'service' ? { kind: 'service', service_id: hit.id, description: hit.name, heard, qty_m, price_cents: said ? it.price_cents : hit.price_cents, price_said: said, found: true }
      : type === 'product' ? { kind: 'product', product_id: hit.id, description: hit.name, sku: hit.sku, location: hit.location, available_m: hit.available_m, heard, qty_m, price_cents: said ? it.price_cents : hit.price_cents || 0, price_said: said, found: true }
      : { kind: it.kind || it.prefer || 'service', description: cap((it.noun || '') + it.description).slice(0, 200), heard, qty_m, price_cents: said ? it.price_cents : null, price_said: said, found: false });
  }
  return out;
}

function register(on) {
  on('GET', '/operations/setup', ctx => {
    need(ctx, 'operations.view');
    const cid = ctx.company.id;
    return { today: today(), statuses: STATUS, summary: summary(ctx), profile: (D.get('SELECT profile_key FROM company_profiles WHERE company_id=?', cid) || {}).profile_key || null,
      team: D.all("SELECT u.id, u.name FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.company_id=? AND m.status='active' ORDER BY u.name COLLATE NOCASE", cid),
      units: D.all('SELECT id, name FROM units WHERE company_id=? AND archived_at IS NULL ORDER BY is_primary DESC, name', cid),
      accounts: ctx.modules.active.has('finance') && can(ctx, 'operations.close') ? D.all('SELECT id, name FROM fin_accounts WHERE company_id=? AND archived_at IS NULL ORDER BY name', cid) : [],
      methods: METHODS, me: ctx.user.id, team_manage: can(ctx, 'team.manage'), ai: require('./ai').configured(), services: D.get('SELECT count(*) n FROM ops_services WHERE company_id=? AND archived_at IS NULL', cid).n,
      can: { manage: can(ctx, 'operations.manage'), close: can(ctx, 'operations.close'), parts: can(ctx, 'operations.parts'), stock: ctx.modules.active.has('stock'), finance: ctx.modules.active.has('finance') && can(ctx, 'operations.close') } };
  });
  on('GET', '/operations/orders', (ctx, req) => {
    need(ctx, 'operations.view');
    const q = qs(req);
    return listRows(ctx, { status: q.get('status') || 'open', q: (q.get('q') || '').trim().slice(0, 80), mine: q.get('mine') === '1', customer: q.get('customer') || null, page: Math.max(1, parseInt(q.get('page'), 10) || 1) });
  });
  on('GET', '/operations/report', (ctx, req) => {
    need(ctx, 'operations.close');
    const q = qs(req), to = V.date(q.get('to'), 'Até') || today(), from = V.date(q.get('from'), 'De') || to.slice(0, 8) + '01';
    return report(ctx, from <= to ? from : to, from <= to ? to : from);
  });
  on('GET', '/operations/sales', (ctx, req) => {
    need(ctx, 'operations.view');
    const q = qs(req), to = V.date(q.get('to'), 'Até') || today(), from = V.date(q.get('from'), 'De') || to.slice(0, 8) + '01';
    return sales(ctx, from <= to ? from : to, from <= to ? to : from, !can(ctx, 'operations.close'));
  });
  on('GET', '/operations/orders/:id', (ctx, req, P) => { need(ctx, 'operations.view'); return detail(ctx, getOrder(ctx, P.id)); });

  on('POST', '/operations/orders', async (ctx, req) => {
    need(ctx, 'operations.manage');
    const b = await readJson(req), cid = ctx.company.id, id = D.uuid(), t = D.now(), W = require('./workshop');
    // quem abre a OS fica como responsável (é por ele que as vendas contam), a não ser que escolham outro ou "—"
    if (b.assigned_to === undefined) b.assigned_to = ctx.user.id;
    const veh = b.vehicle && typeof b.vehicle === 'object' && String(b.vehicle.plate || '').trim() ? b.vehicle : null;
    // cliente: escolhido na lista, dono do veículo já cadastrado (pela placa) ou cliente novo digitado na hora
    if (!b.customer_id && veh) { const v = W.vehicleByPlate(cid, veh.plate); if (v) b.customer_id = v.customer_id; }
    const nc = !b.customer_id && b.new_customer && String(b.new_customer.name || '').trim()
      ? { name: V.str(b.new_customer.name, { name: 'Nome do cliente', required: true, max: 120 }), phone: V.str(b.new_customer.phone, { name: 'Telefone', max: 30 }) } : null;
    const items = Array.isArray(b.items) ? b.items.slice(0, 200).map(i => readItem(ctx, i)) : [];
    const checklist = Array.isArray(b.checklist) ? b.checklist.slice(0, 100).map(x => V.str(x, { name: 'Item do checklist', max: 200 })).filter(Boolean) : [];
    // sem título: usa o problema relatado, o 1º item ou a placa
    if (!String(b.title || '').trim()) b.title = String(b.reported || '').trim().split('\n')[0].slice(0, 80).trim() || (items[0] && items[0].description.slice(0, 160)) || (veh ? `Veículo ${String(veh.plate).toUpperCase()}` : 'Ordem de serviço');
    let number, o, vh = null;
    D.tx(() => {
      if (nc) { b.customer_id = D.uuid(); D.run('INSERT INTO customers (id, company_id, name, phone, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?)', b.customer_id, cid, nc.name, nc.phone, ctx.user.id, t, t); }
      o = readOrder(ctx, b);
      if (veh) { vh = W.upsertVehicle(ctx, o.customer_id, veh, !!b.force); if (!o.equipment) o.equipment = `${vh.vehicle.model || 'Veículo'} · ${vh.vehicle.plate}`.slice(0, 200); }
      number = D.get('SELECT COALESCE(max(number),0)+1 n FROM ops_orders WHERE company_id=?', cid).n;
      D.run(`INSERT INTO ops_orders (id, company_id, number, ${OCOLS.join(',')}, vehicle_id, km, status, created_by, created_at, updated_at) VALUES (?,?,?,${OCOLS.map(() => '?').join(',')},?,?,'quote',?,?,?)`, id, cid, number, ...OCOLS.map(k => o[k]), vh ? vh.vehicle.id : null, vh ? vh.km : null, ctx.user.id, t, t);
      items.forEach((i, n) => D.run('INSERT INTO ops_items (id, company_id, order_id, kind, product_id, service_id, description, qty_m, price_cents, cost_cents, position) VALUES (?,?,?,?,?,?,?,?,?,?,?)', D.uuid(), cid, id, i.kind, i.product_id, i.service_id, i.description, i.qty_m, i.price_cents, i.cost_cents, n));
      checklist.forEach((x, n) => D.run('INSERT INTO ops_checklist (id, company_id, order_id, text, position) VALUES (?,?,?,?,?)', D.uuid(), cid, id, x, n));
      if (b.no_approval) {
        const tt = totals(id, o.discount_cents || 0), who = (D.get('SELECT name FROM users WHERE id=?', ctx.user.id) || {}).name || null;
        D.run("UPDATE ops_orders SET no_approval=1, status='in_progress', started_at=?, approved_at=?, approved_name=?, approved_via='internal', approved_total_cents=? WHERE id=?", t, t, who, tt.total_cents, id);
        D.run("UPDATE ops_items SET approval='approved', decided_at=? WHERE order_id=?", t, id);
      }
      event(ctx, id, 'created', `OS nº ${number} aberta${b.no_approval ? ' direto em execução, sem aprovação do cliente' : ''}${vh ? ` · veículo ${vh.vehicle.plate}${vh.km !== null ? ` · ${vh.km.toLocaleString('pt-BR')} km` : ''}` : ''}${nc ? ' · cliente novo cadastrado' : ''}`);
    });
    LOG(ctx, req, 'create', id, audit.diff(null, { ...o, ...(vh ? { placa: vh.vehicle.plate } : {}) })); return { id, number, customer_id: o.customer_id, vehicle_id: vh ? vh.vehicle.id : null };
  });
  // Ações em massa na lista de OS: definir responsável ou prazo das OS em aberto (fica no histórico de cada OS).
  on('POST', '/operations/orders/bulk', async (ctx, req) => {
    need(ctx, 'operations.manage');
    const b = await readJson(req), list = Bulk.ids(b.ids), cid = ctx.company.id;
    const action = V.oneOf(b.action, ['assign', 'due'], 'Ação');
    let who = null, due = null;
    if (action === 'assign' && b.assigned_to) { who = String(b.assigned_to); if (!D.get("SELECT 1 FROM memberships WHERE company_id=? AND user_id=? AND status='active'", cid, who)) fail(400, 'Responsável inválido'); }
    if (action === 'due') due = V.date(b.due_date, 'Prazo') || null;
    const name = who ? (D.get('SELECT name FROM users WHERE id=?', who) || {}).name : null;
    return D.tx(() => Bulk.each(list, id => {
      const o = D.get('SELECT id, status, assigned_to, due_date FROM ops_orders WHERE id=? AND company_id=?', id, cid);
      if (!o) return 'OS não encontrada';
      if (!OPEN.includes(o.status)) return 'OS já encerrada';
      if (action === 'assign') {
        if (o.assigned_to === who) return 'Já tem esse responsável';
        D.run('UPDATE ops_orders SET assigned_to=?, updated_at=? WHERE id=?', who, D.now(), id);
        event(ctx, id, 'assigned', who ? `Responsável: ${name}` : 'Responsável removido');
        LOG(ctx, req, 'update', id, { assigned_to: [o.assigned_to, who], bulk: [null, true] });
      } else {
        if (o.due_date === due) return 'Já tem esse prazo';
        D.run('UPDATE ops_orders SET due_date=?, updated_at=? WHERE id=?', due, D.now(), id);
        event(ctx, id, 'due', due ? `Prazo alterado para ${due.split('-').reverse().join('/')}` : 'Prazo removido');
        LOG(ctx, req, 'update', id, { due_date: [o.due_date, due], bulk: [null, true] });
      }
      return true;
    }));
  });
  on('PUT', '/operations/orders/:id', async (ctx, req, P) => {
    need(ctx, 'operations.manage');
    const old = getOrder(ctx, P.id); if (!OPEN.includes(old.status)) fail(409, 'Esta OS já foi encerrada');
    const o = readOrder(ctx, await readJson(req));
    D.tx(() => {
      D.run(`UPDATE ops_orders SET ${OCOLS.map(k => k + '=?').join(',')}, updated_at=? WHERE id=?`, ...OCOLS.map(k => o[k]), D.now(), old.id);
      if (o.discount_cents !== old.discount_cents) { if (!EDITABLE.includes(old.status)) fail(409, 'Não é possível mudar o desconto de uma OS concluída'); invalidateApproval(ctx, old); }
      if (o.assigned_to !== old.assigned_to) event(ctx, old.id, 'assigned', o.assigned_to ? `Responsável: ${(D.get('SELECT name FROM users WHERE id=?', o.assigned_to) || {}).name}` : 'Responsável removido');
      if (o.due_date !== old.due_date) event(ctx, old.id, 'due', o.due_date ? `Prazo alterado para ${o.due_date.split('-').reverse().join('/')}` : 'Prazo removido');
    });
    LOG(ctx, req, 'update', old.id, audit.diff(old, o)); return { ok: true };
  });

  /* ----- itens do orçamento ----- */
  on('POST', '/operations/orders/:id/items', async (ctx, req, P) => {
    needItems(ctx);
    const o = getOrder(ctx, P.id); if (!EDITABLE.includes(o.status)) fail(409, 'Não é possível alterar itens de uma OS concluída, entregue ou cancelada');
    const i = readItem(ctx, await readJson(req)), id = D.uuid();
    D.tx(() => {
      D.run('INSERT INTO ops_items (id, company_id, order_id, kind, product_id, service_id, description, qty_m, price_cents, cost_cents, position) VALUES (?,?,?,?,?,?,?,?,?,?,(SELECT COALESCE(max(position),0)+1 FROM ops_items WHERE order_id=?))', id, ctx.company.id, o.id, i.kind, i.product_id, i.service_id, i.description, i.qty_m, i.price_cents, i.cost_cents, o.id);
      invalidateApproval(ctx, o); event(ctx, o.id, 'item', `Item incluído: ${i.description}`); touch(o.id);
    });
    LOG(ctx, req, 'item_add', o.id, { item: [null, i.description] }); return { id };
  });
  on('PUT', '/operations/orders/:id/items/:item', async (ctx, req, P) => {
    needItems(ctx);
    const o = getOrder(ctx, P.id); if (!EDITABLE.includes(o.status)) fail(409, 'Não é possível alterar itens desta OS');
    const old = D.get('SELECT * FROM ops_items WHERE id=? AND order_id=? AND archived_at IS NULL', P.item, o.id); if (!old) fail(404, 'Item não encontrado');
    const b = await readJson(req), i = readItem(ctx, { kind: old.kind, product_id: old.product_id, ...b });
    D.tx(() => {
      D.run('UPDATE ops_items SET description=?, qty_m=?, price_cents=?, cost_cents=? WHERE id=?', i.description, i.qty_m, i.price_cents, old.product_id ? old.cost_cents : i.cost_cents, old.id);
      invalidateApproval(ctx, o); event(ctx, o.id, 'item', `Item alterado: ${i.description}`); touch(o.id);
    });
    LOG(ctx, req, 'item_update', o.id, audit.diff(old, i)); return { ok: true };
  });
  on('POST', '/operations/orders/:id/items/:item/archive', (ctx, req, P) => {
    needItems(ctx);
    const o = getOrder(ctx, P.id); if (!EDITABLE.includes(o.status)) fail(409, 'Não é possível alterar itens desta OS');
    const it = D.get('SELECT * FROM ops_items WHERE id=? AND order_id=? AND archived_at IS NULL', P.item, o.id); if (!it) fail(404, 'Item não encontrado');
    D.tx(() => { D.run('UPDATE ops_items SET archived_at=? WHERE id=?', D.now(), it.id); invalidateApproval(ctx, o); event(ctx, o.id, 'item', `Item retirado do orçamento: ${it.description}`); touch(o.id); });
    LOG(ctx, req, 'item_remove', o.id, { item: [it.description, null] }); return { ok: true };
  });

  /* ----- custos internos ----- */
  on('POST', '/operations/orders/:id/costs', async (ctx, req, P) => {
    need(ctx, 'operations.manage');
    const o = getOrder(ctx, P.id); if (!OPEN.includes(o.status)) fail(409, 'Esta OS já foi encerrada');
    const b = await readJson(req), d = V.str(b.description, { name: 'Descrição', required: true, max: 200 }), v = money(b.amount_cents, 'Valor');
    if (!v) fail(400, 'Informe o valor');
    const id = D.uuid();
    D.tx(() => { D.run('INSERT INTO ops_costs (id, company_id, order_id, description, amount_cents, created_by, created_at) VALUES (?,?,?,?,?,?,?)', id, ctx.company.id, o.id, d, v, ctx.user.id, D.now()); event(ctx, o.id, 'cost', `Custo lançado: ${d}`); touch(o.id); });
    LOG(ctx, req, 'cost_add', o.id, { cost: [null, `${d} (${v})`] }); return { id };
  });
  on('POST', '/operations/orders/:id/costs/:cost/archive', (ctx, req, P) => {
    need(ctx, 'operations.manage');
    const o = getOrder(ctx, P.id); if (!OPEN.includes(o.status)) fail(409, 'Esta OS já foi encerrada');
    const c = D.get('SELECT * FROM ops_costs WHERE id=? AND order_id=? AND archived_at IS NULL', P.cost, o.id); if (!c) fail(404, 'Custo não encontrado');
    D.tx(() => { D.run('UPDATE ops_costs SET archived_at=? WHERE id=?', D.now(), c.id); event(ctx, o.id, 'cost', `Custo retirado: ${c.description}`); });
    LOG(ctx, req, 'cost_archive', o.id); return { ok: true };
  });

  /* ----- checklist ----- */
  on('POST', '/operations/orders/:id/checklist', async (ctx, req, P) => {
    need(ctx, 'operations.manage');
    const o = getOrder(ctx, P.id); if (!OPEN.includes(o.status)) fail(409, 'Esta OS já foi encerrada');
    const b = await readJson(req), list = (Array.isArray(b.items) ? b.items : [b.text]).slice(0, 100).map(x => V.str(x, { name: 'Item do checklist', max: 200 })).filter(Boolean);
    if (!list.length) fail(400, 'Escreva o item do checklist');
    D.tx(() => list.forEach(x => D.run('INSERT INTO ops_checklist (id, company_id, order_id, text, position) VALUES (?,?,?,?,(SELECT COALESCE(max(position),0)+1 FROM ops_checklist WHERE order_id=?))', D.uuid(), ctx.company.id, o.id, x, o.id)));
    touch(o.id); return { ok: true };
  });
  on('POST', '/operations/orders/:id/checklist/:item', async (ctx, req, P) => {
    need(ctx, 'operations.manage');
    const o = getOrder(ctx, P.id); if (!OPEN.includes(o.status)) fail(409, 'Esta OS já foi encerrada');
    const k = D.get('SELECT * FROM ops_checklist WHERE id=? AND order_id=? AND archived_at IS NULL', P.item, o.id); if (!k) fail(404, 'Item não encontrado');
    const b = await readJson(req);
    if (b.archive) { D.run('UPDATE ops_checklist SET archived_at=? WHERE id=?', D.now(), k.id); return { ok: true }; }
    const done = !!b.done;
    D.tx(() => { D.run('UPDATE ops_checklist SET done_at=?, done_by=? WHERE id=?', done ? D.now() : null, done ? ctx.user.id : null, k.id); event(ctx, o.id, 'checklist', `${done ? 'Feito' : 'Reaberto'}: ${k.text}`); touch(o.id); });
    return { ok: true };
  });

  /* ----- fotos e anexos ----- */
  on('POST', '/operations/orders/:id/attachments', async (ctx, req, P) => {
    need(ctx, 'operations.manage');
    const o = getOrder(ctx, P.id);
    const b = await readJson(req, 4.5e6);
    const name = V.str(b.name, { name: 'Nome do arquivo', required: true, max: 160 }), mime = String(b.mime || '');
    if (!MIMES.test(mime)) fail(400, 'Tipo de arquivo não aceito. Envie foto (JPG, PNG, WEBP), PDF, Word, Excel ou texto');
    const data = String(b.data || '').replace(/^data:[^,]*,/, '');
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(data)) fail(400, 'Arquivo inválido');
    const size = Buffer.byteLength(data, 'base64'); if (!size) fail(400, 'Arquivo vazio'); if (size > MAX_FILE) fail(413, 'Arquivo maior que 3 MB');
    if (D.get('SELECT count(*) n FROM ops_attachments WHERE order_id=? AND archived_at IS NULL', o.id).n >= 30) fail(409, 'Limite de 30 anexos por OS');
    const id = D.uuid();
    const stage = b.stage ? V.oneOf(b.stage, ['entry', 'service', 'delivery'], 'Momento da foto') : null;
    D.tx(() => { D.run('INSERT INTO ops_attachments (id, company_id, order_id, name, mime, size, data, is_public, stage, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)', id, ctx.company.id, o.id, name, mime, size, data, V.bool(b.is_public) ? 1 : 0, stage, ctx.user.id, D.now()); event(ctx, o.id, 'attachment', `${stage === 'entry' ? 'Foto de entrada' : 'Anexo'} incluído: ${name}`); });
    LOG(ctx, req, 'attachment_add', o.id, { file: [null, name] }); return { id };
  });
  on('GET', '/operations/orders/:id/attachments/:att', (ctx, req, P) => {
    need(ctx, 'operations.view');
    const o = getOrder(ctx, P.id), a = D.get('SELECT name, mime, size, data FROM ops_attachments WHERE id=? AND order_id=? AND company_id=? AND archived_at IS NULL', P.att, o.id, ctx.company.id);
    if (!a) fail(404, 'Anexo não encontrado'); return a;
  });
  on('POST', '/operations/orders/:id/attachments/:att/archive', (ctx, req, P) => {
    need(ctx, 'operations.manage');
    const o = getOrder(ctx, P.id), a = D.get('SELECT name FROM ops_attachments WHERE id=? AND order_id=? AND archived_at IS NULL', P.att, o.id); if (!a) fail(404, 'Anexo não encontrado');
    D.tx(() => { D.run('UPDATE ops_attachments SET archived_at=? WHERE id=?', D.now(), P.att); event(ctx, o.id, 'attachment', `Anexo retirado: ${a.name}`); });
    LOG(ctx, req, 'attachment_archive', o.id); return { ok: true };
  });

  /* ----- anotação no histórico ----- */
  // Anotação do mecânico numa OS já aberta (do pedido falado): entra no relato com data, hora e nome e a OS fica
  // "para montar o pedido" até alguém (autopeças/caixa) incluir as peças e serviços e marcar como montado.
  on('POST', '/operations/orders/:id/voice-note', async (ctx, req, P) => {
    need(ctx, 'operations.manage');
    const o = getOrder(ctx, P.id); if (!EDITABLE.includes(o.status)) fail(409, 'Esta OS já foi concluída, entregue ou cancelada');
    const b = await readJson(req), text = V.str(b.text, { name: 'Anotação', required: true, max: 2000 });
    const items = Array.isArray(b.items) ? b.items.slice(0, 30).map(i => readItem(ctx, i)) : [];
    const who = (D.get('SELECT name FROM users WHERE id=?', ctx.user.id) || {}).name || '', br = new Date(Date.now() - 3 * 3600e3).toISOString();
    const add = `[${br.slice(8, 10)}/${br.slice(5, 7)} ${br.slice(11, 16)} · ${who}] ${text}`, rep = (o.reported ? o.reported + '\n\n' : '') + add;
    if (rep.length > 4000) fail(400, 'O relato desta OS já está cheio (4.000 letras). Escreva a anotação no Histórico da OS.');
    D.tx(() => {
      D.run('UPDATE ops_orders SET reported=?, note_pending_at=?, updated_at=? WHERE id=?', rep, D.now(), D.now(), o.id);
      for (const i of items) { const id = D.uuid(); D.run('INSERT INTO ops_items (id, company_id, order_id, kind, product_id, service_id, description, qty_m, price_cents, cost_cents, position) VALUES (?,?,?,?,?,?,?,?,?,?,(SELECT COALESCE(max(position),0)+1 FROM ops_items WHERE order_id=?))', id, ctx.company.id, o.id, i.kind, i.product_id, i.service_id, i.description, i.qty_m, i.price_cents, i.cost_cents, o.id); event(ctx, o.id, 'item', `Item incluído pela anotação: ${i.description}`); }
      if (items.length) invalidateApproval(ctx, o);
      event(ctx, o.id, 'note', `Anotação do mecânico: ${text}`.slice(0, 1000));
    });
    LOG(ctx, req, 'voice_note', o.id, { anotacao: [null, text.slice(0, 200)], itens: [null, items.length] }); return { ok: true, number: o.number };
  });
  on('POST', '/operations/orders/:id/note-done', async (ctx, req, P) => {
    if (!can(ctx, 'operations.close')) needItems(ctx);
    const o = getOrder(ctx, P.id); if (!o.note_pending_at) return { ok: true };
    D.tx(() => { D.run('UPDATE ops_orders SET note_pending_at=NULL, updated_at=? WHERE id=?', D.now(), o.id); event(ctx, o.id, 'note', 'Pedido montado a partir da anotação do mecânico'); });
    LOG(ctx, req, 'note_done', o.id, { note_pending_at: [o.note_pending_at, null] }); return { ok: true };
  });
  on('POST', '/operations/orders/:id/notes', async (ctx, req, P) => {
    need(ctx, 'operations.manage');
    const o = getOrder(ctx, P.id), t = V.str((await readJson(req)).text, { name: 'Anotação', required: true, max: 1000 });
    event(ctx, o.id, 'note', t); touch(o.id); return { ok: true };
  });

  /* ----- aprovação do cliente ----- */
  on('POST', '/operations/orders/:id/send', (ctx, req, P) => {
    need(ctx, 'operations.manage');
    const o = getOrder(ctx, P.id); if (!['quote', 'rejected', 'awaiting'].includes(o.status)) fail(409, 'Só orçamentos ainda não aprovados podem ser enviados');
    if (!D.get('SELECT 1 FROM ops_items WHERE order_id=? AND archived_at IS NULL', o.id)) fail(400, 'Inclua pelo menos um serviço ou produto no orçamento');
    const token = crypto.randomBytes(24).toString('base64url');
    D.tx(() => {
      D.run('UPDATE ops_orders SET approval_token_hash=?, approval_sent_at=?, rejected_at=NULL, reject_reason=NULL WHERE id=?', sha(token), D.now(), o.id);
      if (o.status !== 'awaiting') setStatus(ctx, o, 'awaiting', {}, 'Orçamento enviado para aprovação do cliente'); else event(ctx, o.id, 'status', 'Novo link de aprovação gerado (o anterior deixou de valer)');
    });
    LOG(ctx, req, 'send_quote', o.id);
    const c = D.get('SELECT phone FROM customers WHERE id=?', o.customer_id) || {}, link = `${(process.env.PUBLIC_URL || '').replace(/\/$/, '')}/os/${token}`;
    const phone = String(c.phone || '').replace(/\D/g, ''), wa = phone.length >= 10 ? `https://wa.me/${phone.length <= 11 ? '55' + phone : phone}?text=${encodeURIComponent(`Olá! Segue o orçamento da OS nº ${o.number} para sua aprovação: ${link}`)}` : null;
    return { link, whatsapp: wa };
  });
  on('POST', '/operations/orders/:id/approve', async (ctx, req, P) => {
    need(ctx, 'operations.manage');
    const o = getOrder(ctx, P.id); if (!['quote', 'awaiting', 'rejected'].includes(o.status)) fail(409, 'Esta OS não está aguardando aprovação');
    if (!D.get('SELECT 1 FROM ops_items WHERE order_id=? AND archived_at IS NULL', o.id)) fail(400, 'Inclua pelo menos um serviço ou produto no orçamento');
    const b = await readJson(req), how = V.str(b.how, { name: 'Como o cliente aprovou', required: true, max: 120 }); let r;
    // b.items: aprovação parcial (só os itens marcados); sem lista, o orçamento inteiro
    D.tx(() => { r = decideItems(o, Array.isArray(b.items) ? b.items : null);
      setStatus(ctx, o, 'approved', { approved_at: D.now(), approved_name: how, approved_via: 'internal', approved_total_cents: r.total, approval_token_hash: null, rejected_at: null, reject_reason: null },
        `Aprovação registrada pela equipe (${how})${r.declined ? ` · ${r.approved} item(ns) autorizado(s), ${r.declined} recusado(s)` : ''}`); });
    LOG(ctx, req, 'approve', o.id, { autorizados: r.approved, recusados: r.declined, valor: r.total }); return { ok: true, ...r };
  });
  on('POST', '/operations/orders/:id/status', async (ctx, req, P) => {
    const o = getOrder(ctx, P.id), b = await readJson(req), to = V.oneOf(b.status, ['in_progress', 'done', 'delivered', 'canceled', 'quote'], 'Situação');
    need(ctx, ['delivered', 'canceled'].includes(to) ? 'operations.close' : 'operations.manage');
    const cid = ctx.company.id;
    const allowed = { in_progress: ['approved'], done: ['in_progress', 'approved'], delivered: ['done'], canceled: OPEN, quote: ['rejected', 'canceled'] };
    if (!allowed[to].includes(o.status)) fail(409, `Não é possível passar de "${STATUS[o.status]}" para "${STATUS[to]}"`);
    let out = { ok: true };
    D.tx(() => {
      if (to === 'in_progress') setStatus(ctx, o, to, { started_at: D.now() });
      if (to === 'quote') setStatus(ctx, o, to, { canceled_at: null, cancel_reason: null, rejected_at: null, reject_reason: null }, 'OS reaberta como orçamento');
      if (to === 'canceled') {
        const reason = V.str(b.reason, { name: 'Motivo do cancelamento', required: true, max: 500 });
        // Se o estoque já tinha baixado (OS concluída), os produtos voltam
        if (o.stock_applied_at && ctx.modules.active.has('stock')) stockSync(ctx, o, true);
        setStatus(ctx, o, to, { canceled_at: D.now(), cancel_reason: reason, stock_applied_at: null, approval_token_hash: null }, `Cancelada: ${reason}`);
      }
      if (to === 'done') {
        const pending = D.get('SELECT count(*) n FROM ops_checklist WHERE order_id=? AND archived_at IS NULL AND done_at IS NULL', o.id).n;
        if (pending && !b.force) fail(409, `Ainda há ${pending} item${pending > 1 ? 's' : ''} do checklist sem marcar`, { pending_checklist: pending });
        let applied = null, synced = 0;
        // só peças de itens autorizados saem do estoque; as de serviços recusados ficam. Se o estoque já foi lançado
        // antes (⋮ da OS), só o que mudou nos itens é acertado.
        const prods = D.all("SELECT 1 FROM ops_items WHERE order_id=? AND product_id IS NOT NULL AND archived_at IS NULL AND approval<>'declined'", o.id);
        if (ctx.modules.active.has('stock') && (prods.length || o.stock_applied_at)) { synced = stockSync(ctx, o); if (prods.length && !o.stock_applied_at) applied = D.now(); }
        const stk = applied ? { stock_applied_at: applied } : o.stock_applied_at && !prods.length ? { stock_applied_at: null } : {};
        setStatus(ctx, o, to, { done_at: D.now(), ...stk }, `Serviço concluído${applied ? ' · produtos baixados do estoque' : synced ? ' · estoque acertado com os itens' : ''}${pending ? ` · ${pending} item(ns) do checklist sem marcar` : ''}`);
      }
      if (to === 'delivered') {
        let fin = null;
        const C = cashOf(o), rest = C.balance_cents;
        // "receber agora" (b.pay ou o antigo "já recebido"): registra o pagamento do que falta, na forma escolhida
        if ((b.pay || (b.charge && b.paid)) && rest > 0) {
          const pay = b.pay && typeof b.pay === 'object' ? b.pay : {};
          const r = addPayment(ctx, o, { amount: rest, method: V.oneOf(pay.method || b.method || 'other', Object.keys(METHODS), 'Forma de pagamento'), date: today(), account_id: pay.account_id || b.account_id || null, note: 'Na entrega' });
          out = { ok: true, payment_id: r.id, fin_entry_id: r.fin_entry_id }; if (r.fin_entry_id && !o.fin_entry_id) fin = r.fin_entry_id;
        } else if (b.charge && rest > 0) {
          if (!ctx.modules.active.has('finance')) fail(400, 'Ative o BOUT Finance para gerar a conta a receber');
          if (o.fin_entry_id) fail(409, 'Esta OS já tem lançamento no financeiro');
          const total = rest;
          const F = require('./finance'); F.ensureSetup(ctx);
          const due = V.date(b.due_date, 'Vencimento') || today(), paid = false;
          let acc = b.account_id && D.get('SELECT id FROM fin_accounts WHERE id=? AND company_id=? AND archived_at IS NULL', b.account_id, cid) ? b.account_id : null;
          if (!acc) acc = (D.get("SELECT id FROM fin_accounts WHERE company_id=? AND archived_at IS NULL ORDER BY kind='cash' DESC, created_at LIMIT 1", cid) || {}).id || null;
          const cat = D.get("SELECT id FROM fin_categories WHERE company_id=? AND kind='income' AND name='Prestação de serviços' AND archived_at IS NULL", cid);
          fin = D.uuid(); const t = D.now();
          D.run(`INSERT INTO fin_entries (id, company_id, unit_id, kind, description, amount_cents, due_date, competence_date, paid_date, account_id, category_id, customer_id, document, notes, created_by, created_at, updated_at)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, fin, cid, o.unit_id, 'income', `OS nº ${o.number} · ${o.title}${C.paid_cents ? ' (saldo)' : ''}`.slice(0, 200), total, due, today(), paid ? today() : null, acc, cat ? cat.id : null, o.customer_id, `OS ${o.number}`, 'Gerado pelo BOUT Operations', ctx.user.id, t, t);
          out = { ok: true, fin_entry_id: fin };
        } else if (b.charge && !C.total_cents) fail(400, 'A OS está sem valor autorizado para cobrar');
        setStatus(ctx, o, to, { delivered_at: D.now(), ...(fin ? { fin_entry_id: fin } : {}) }, `Entregue ao cliente${fin ? ' · conta a receber gerada no financeiro' : out.payment_id ? ' · pagamento recebido' : rest > 0 ? ` · falta receber ${brlS(rest)}` : ''}`);
      }
    });
    LOG(ctx, req, 'status_' + to, o.id, { status: [o.status, to] });
    return out;
  });
  // ⋮ da OS: lançar o estoque antes de concluir (as peças autorizadas saem agora) ou estornar o que saiu
  const LAUNCH = ['approved', 'in_progress', 'done', 'delivered'];
  on('POST', '/operations/orders/:id/stock', async (ctx, req, P) => {
    const o = getOrder(ctx, P.id), b = await readJson(req), apply = V.bool(b.apply);
    need(ctx, apply ? 'operations.manage' : 'operations.close');
    if (!ctx.modules.active.has('stock')) fail(400, 'Ative o BOUT Stock para lançar o estoque da OS');
    if (apply) {
      if (o.stock_applied_at) fail(409, 'O estoque desta OS já foi lançado');
      if (!LAUNCH.includes(o.status)) fail(409, 'Lance o estoque depois que o cliente aprovar a OS');
      if (!D.get("SELECT 1 FROM ops_items WHERE order_id=? AND product_id IS NOT NULL AND archived_at IS NULL AND approval<>'declined'", o.id)) fail(409, 'Esta OS não tem produtos do estoque');
    } else {
      if (!o.stock_applied_at) fail(409, 'O estoque desta OS não foi lançado');
      if (o.status === 'canceled') fail(409, 'A OS cancelada já devolveu os produtos ao estoque');
    }
    let n = 0;
    D.tx(() => {
      n = stockSync(ctx, o, !apply);
      D.run('UPDATE ops_orders SET stock_applied_at=?, updated_at=? WHERE id=?', apply ? D.now() : null, D.now(), o.id);
      event(ctx, o.id, 'stock', apply ? 'Estoque lançado: produtos baixados do estoque' : 'Estoque estornado: produtos devolvidos ao estoque');
    });
    LOG(ctx, req, apply ? 'stock_apply' : 'stock_reverse', o.id, { estoque: [apply ? null : 'lançado', apply ? 'lançado' : null] });
    return { ok: true, moves: n };
  });
  // ⋮ da OS: lançar o que falta receber direto em Contas a receber ou estornar (cancelar) essa conta
  on('POST', '/operations/orders/:id/finance', async (ctx, req, P) => {
    need(ctx, 'operations.close');
    const o = getOrder(ctx, P.id), b = await readJson(req), apply = V.bool(b.apply), cid = ctx.company.id, t = D.now();
    if (!ctx.modules.active.has('finance')) fail(400, 'Ative o BOUT Finance para lançar a conta a receber');
    if (apply) {
      if (o.fin_entry_id) fail(409, 'Esta OS já tem lançamento no financeiro');
      if (!LAUNCH.includes(o.status)) fail(409, 'Lance a conta depois que o cliente aprovar a OS');
      const C = cashOf(o); if (C.balance_cents <= 0) fail(409, C.total_cents ? 'Esta OS já está paga' : 'A OS está sem valor para cobrar');
      const due = V.date(b.due_date, 'Vencimento') || today();
      const method = b.payment_method ? V.oneOf(b.payment_method, ['pix', 'boleto', 'cash', 'credit_card', 'debit_card', 'transfer', 'check', 'other'], 'Forma de pagamento') : null;
      require('./finance').ensureSetup(ctx);
      const acc = (D.get("SELECT id FROM fin_accounts WHERE company_id=? AND archived_at IS NULL ORDER BY kind='cash' DESC, created_at LIMIT 1", cid) || {}).id || null;
      const cat = D.get("SELECT id FROM fin_categories WHERE company_id=? AND kind='income' AND name='Prestação de serviços' AND archived_at IS NULL", cid);
      const fin = D.uuid();
      D.tx(() => {
        D.run(`INSERT INTO fin_entries (id, company_id, unit_id, kind, description, amount_cents, due_date, competence_date, account_id, category_id, customer_id, document, notes, payment_method, created_by, created_at, updated_at)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, fin, cid, o.unit_id, 'income', `OS nº ${o.number} · ${o.title}${C.paid_cents ? ' (saldo)' : ''}`.slice(0, 200), C.balance_cents, due, today(), acc, cat ? cat.id : null, o.customer_id, `OS ${o.number}`, 'Lançado pela ordem de serviço', method, ctx.user.id, t, t);
        D.run('UPDATE ops_orders SET fin_entry_id=?, updated_at=? WHERE id=?', fin, t, o.id);
        event(ctx, o.id, 'payment', `Conta a receber lançada no financeiro: ${brlS(C.balance_cents)} com vencimento em ${due.split('-').reverse().join('/')}`);
      });
      LOG(ctx, req, 'finance_apply', o.id, { conta_a_receber: [null, C.balance_cents] });
      return { ok: true, fin_entry_id: fin, amount_cents: C.balance_cents, due_date: due };
    }
    if (!o.fin_entry_id) fail(409, 'Esta OS não tem conta lançada no financeiro');
    const fe = D.get('SELECT id, paid_date, canceled_at FROM fin_entries WHERE id=? AND company_id=?', o.fin_entry_id, cid);
    if (fe && fe.paid_date && !fe.canceled_at) fail(409, 'A conta desta OS já foi recebida: estorne o recebimento antes');
    D.tx(() => {
      if (fe && !fe.canceled_at) D.run('UPDATE fin_entries SET canceled_at=?, updated_at=? WHERE id=?', t, t, fe.id);
      D.run('UPDATE ops_orders SET fin_entry_id=NULL, updated_at=? WHERE id=?', t, o.id);
      event(ctx, o.id, 'payment', 'Conta a receber estornada: cancelada no financeiro');
    });
    LOG(ctx, req, 'finance_reverse', o.id, { conta_a_receber: ['lançada', null] });
    return { ok: true };
  });
  /* ----- catálogo de serviços com preço (ex.: Troca de óleo, Alinhamento) ----- */
  const readService = b => {
    const minutes = b.minutes === undefined || b.minutes === null || b.minutes === '' ? null : Number(b.minutes);
    if (minutes !== null && !(Number.isInteger(minutes) && minutes >= 1 && minutes <= 10000)) fail(400, 'Tempo estimado inválido');
    return { name: V.str(b.name, { name: 'Nome do serviço', required: true, max: 160 }), price_cents: money(b.price_cents, 'Preço', 0), cost_cents: money(b.cost_cents, 'Custo', 0), minutes };
  };
  const dupService = (cid, name, except) => { if (D.get('SELECT 1 FROM ops_services WHERE company_id=? AND archived_at IS NULL AND bout_fold(name)=? AND id<>?', cid, D.fold(name), except || '')) fail(409, 'Já existe um serviço com esse nome'); };
  on('GET', '/operations/services', (ctx, req) => {
    need(ctx, 'operations.view');
    const q = qs(req), arch = q.get('archived') === '1', s = D.fold((q.get('q') || '').trim().slice(0, 80));
    return { rows: D.all(`SELECT s.*, (SELECT count(*) FROM ops_items i WHERE i.service_id=s.id AND i.archived_at IS NULL) AS uses FROM ops_services s
      WHERE s.company_id=? AND s.archived_at IS ${arch ? 'NOT ' : ''}NULL ${s ? 'AND ' + D.matchSql('s.name') : ''} ORDER BY s.name COLLATE NOCASE LIMIT 500`, ctx.company.id, ...(s ? [s] : [])) };
  });
  on('POST', '/operations/services', async (ctx, req) => {
    need(ctx, 'operations.manage');
    const s = readService(await readJson(req)), cid = ctx.company.id, id = D.uuid(), t = D.now(); dupService(cid, s.name);
    D.run('INSERT INTO ops_services (id, company_id, name, price_cents, cost_cents, minutes, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)', id, cid, s.name, s.price_cents, s.cost_cents, s.minutes, ctx.user.id, t, t);
    LOGS(ctx, req, 'create', id, audit.diff(null, s)); return { id };
  });
  on('PUT', '/operations/services/:id', async (ctx, req, P) => {
    need(ctx, 'operations.manage');
    const old = D.get('SELECT * FROM ops_services WHERE id=? AND company_id=?', P.id, ctx.company.id); if (!old) fail(404, 'Serviço não encontrado');
    const s = readService(await readJson(req)); dupService(ctx.company.id, s.name, old.id);
    D.run('UPDATE ops_services SET name=?, price_cents=?, cost_cents=?, minutes=?, updated_at=? WHERE id=?', s.name, s.price_cents, s.cost_cents, s.minutes, D.now(), old.id);
    LOGS(ctx, req, 'update', old.id, audit.diff(old, s)); return { ok: true };
  });
  on('POST', '/operations/services/:id/archive', async (ctx, req, P) => {
    need(ctx, 'operations.manage');
    const old = D.get('SELECT * FROM ops_services WHERE id=? AND company_id=?', P.id, ctx.company.id); if (!old) fail(404, 'Serviço não encontrado');
    const restore = !!(await readJson(req)).restore; if (restore) dupService(ctx.company.id, old.name, old.id);
    D.run('UPDATE ops_services SET archived_at=?, updated_at=? WHERE id=?', restore ? null : D.now(), D.now(), old.id);
    LOGS(ctx, req, restore ? 'restore' : 'archive', old.id); return { ok: true };
  });
  // Busca do pedido: serviços do catálogo e, com o estoque ligado, produtos e peças (nome, SKU, código de barras ou
  // código equivalente da autopeças), com saldo e prateleira. Custo só para quem vê o estoque.
  on('GET', '/operations/catalog', (ctx, req) => {
    need(ctx, 'operations.view');
    const cid = ctx.company.id, Q = qs(req), raw = (Q.get('q') || '').trim().slice(0, 80), f = D.fold(raw), kind = Q.get('kind');
    if (f.length < 2) return { services: [], products: [] };
    // regra padrão do BOUT: "corte cabe" acha "Corte de cabelo", "amor gol g4 2001" acha o amortecedor que serve no
    // Gol G4 2001 (aplicação), com parecidos ("pastilia") e, depois, os similares (mesmo código equivalente)
    const services = kind === 'product' ? [] : D.all(`SELECT id, name, price_cents, cost_cents, minutes FROM ops_services WHERE company_id=? AND archived_at IS NULL AND ${D.matchSql('name')} LIMIT 60`, cid, raw)
      .map(s => ({ ...s, sc: D.score(s.name, raw) + (D.fold(s.name).startsWith(f) ? 5 : 0) })).sort((a, b) => b.sc - a.sc || a.name.localeCompare(b.name, 'pt-BR')).slice(0, 12).map(({ sc, ...s }) => s);
    let products = [];
    if (kind !== 'service' && ctx.modules.active.has('stock')) {
      const code = raw.toUpperCase().replace(/[^A-Z0-9]/g, ''), seeCost = can(ctx, 'stock.view'), St = require('./stock');
      const hits = (St.productSearch(cid, raw, { limit: 400 }) || []).slice(0, 15), sim = St.similarProducts(cid, hits.map(h => h.id), 6);
      const ids = [...hits.map(h => h.id), ...sim.map(s => s.id)], H = new Map(hits.map(h => [h.id, h])), names = new Map(hits.map(h => [h.id, h.name]));
      const rows = ids.length ? D.all(`SELECT p.id, p.name, p.sku, p.unit, p.price_cents, p.avg_cost_cents, p.location, p.manufacturer,
          (SELECT COALESCE(sum(b.qty_m - b.reserved_m),0) FROM stk_balances b WHERE b.product_id=p.id) AS available_m,
          (SELECT r.code FROM ap_cross_refs r WHERE r.product_id=p.id AND r.archived_at IS NULL AND length(?) >= 3 AND r.code_norm LIKE ? LIMIT 1) AS ref_hit
        FROM stk_products p WHERE p.id IN (${ids.map(() => '?').join(',')})`, code, code + '%', ...ids) : [];
      const byId = new Map(rows.map(r => [r.id, r]));
      products = ids.map(id => byId.get(id)).filter(Boolean).map(p => {
        const s = sim.find(x => x.id === p.id), h = H.get(p.id);
        return { ...p, avg_cost_cents: seeCost ? p.avg_cost_cents : undefined, ...(h && h.app ? { fits: h.app } : {}), ...(s ? { similar_of: names.get(s.similar_of) || '' } : {}) };
      });
    }
    return { services, products };
  });

  /* ----- veículo da OS (placa, modelo, ano, cor, km) ----- */
  on('PUT', '/operations/orders/:id/vehicle', async (ctx, req, P) => {
    need(ctx, 'operations.manage');
    const o = getOrder(ctx, P.id); if (!OPEN.includes(o.status)) fail(409, 'Esta OS já foi encerrada');
    const b = await readJson(req), W = require('./workshop'); let vh;
    D.tx(() => {
      vh = W.upsertVehicle(ctx, o.customer_id, b, !!b.force);
      const equip = o.equipment || `${vh.vehicle.model || 'Veículo'} · ${vh.vehicle.plate}`.slice(0, 200);
      D.run('UPDATE ops_orders SET vehicle_id=?, km=?, equipment=?, updated_at=? WHERE id=?', vh.vehicle.id, vh.km !== null ? vh.km : o.km, equip, D.now(), o.id);
      event(ctx, o.id, 'vehicle', `Veículo: ${vh.vehicle.plate}${vh.vehicle.model ? ' · ' + vh.vehicle.model : ''}${vh.km !== null ? ` · ${vh.km.toLocaleString('pt-BR')} km` : ''}`);
    });
    LOG(ctx, req, 'vehicle', o.id, { placa: [null, vh.vehicle.plate], km: [o.km, vh.km] }); return { ok: true, vehicle_id: vh.vehicle.id };
  });

  /* ----- pagamentos recebidos na OS (caixa) ----- */
  on('POST', '/operations/orders/:id/payments', async (ctx, req, P) => {
    need(ctx, 'operations.close');
    const o = getOrder(ctx, P.id); if (o.status === 'canceled') fail(409, 'OS cancelada não recebe pagamento');
    const b = await readJson(req), amount = money(b.amount_cents, 'Valor'); if (!amount) fail(400, 'Informe o valor recebido');
    const method = V.oneOf(b.method, Object.keys(METHODS), 'Forma de pagamento'), date = V.date(b.paid_date, 'Data') || today();
    if (date > today()) fail(400, 'A data do pagamento não pode ser no futuro');
    const note = V.str(b.note, { name: 'Observação', max: 200 }); let r;
    D.tx(() => {
      const C = cashOf(o); if (!C.total_cents) fail(400, 'Inclua serviços ou produtos no pedido antes de receber');
      if (amount > C.balance_cents) fail(409, C.balance_cents > 0 ? `O valor passa do que falta receber (${brlS(C.balance_cents)})` : 'Esta OS já está paga');
      r = addPayment(ctx, o, { amount, method, date, account_id: b.account_id || null, note }); touch(o.id);
    });
    LOG(ctx, req, 'payment_add', o.id, { valor: [null, amount], forma: [null, method] }); return { ok: true, ...r, cash: cashOf(getOrder(ctx, o.id)) };
  });
  // Estorno: o pagamento fica no histórico como estornado; no Financeiro a entrada é cancelada (ou volta a ficar em aberto,
  // se era a conta a receber da entrega)
  on('POST', '/operations/orders/:id/payments/:pid/archive', async (ctx, req, P) => {
    need(ctx, 'operations.close');
    const o = getOrder(ctx, P.id), p = D.get('SELECT * FROM ops_payments WHERE id=? AND order_id=? AND archived_at IS NULL', P.pid, o.id); if (!p) fail(404, 'Pagamento não encontrado');
    const reason = V.str((await readJson(req)).reason, { name: 'Motivo do estorno', required: true, max: 300 }), t = D.now();
    D.tx(() => {
      D.run('UPDATE ops_payments SET archived_at=?, archive_reason=?, archived_by=? WHERE id=?', t, reason, ctx.user.id, p.id);
      if (p.fin_entry_id) {
        if (p.fin_entry_id === o.fin_entry_id) D.run('UPDATE fin_entries SET paid_date=NULL, updated_at=? WHERE id=?', t, p.fin_entry_id);
        else D.run('UPDATE fin_entries SET canceled_at=?, updated_at=? WHERE id=? AND canceled_at IS NULL', t, t, p.fin_entry_id);
      }
      event(ctx, o.id, 'payment', `Pagamento estornado: ${brlS(p.amount_cents)} · ${METHODS[p.method]} · ${reason}`); touch(o.id);
    });
    LOG(ctx, req, 'payment_archive', o.id, { valor: [p.amount_cents, null], motivo: [null, reason] }); return { ok: true };
  });
  // Caixa da OS: o que entrou no período (por forma de pagamento) e o que falta receber. Serve como financeiro de quem
  // usa só a ordem de serviço.
  on('GET', '/operations/cash', (ctx, req) => {
    need(ctx, 'operations.close');
    const q = qs(req), cid = ctx.company.id, t = today(), to0 = V.date(q.get('to'), 'Até') || t, from0 = V.date(q.get('from'), 'De') || t.slice(0, 8) + '01';
    const from = from0 <= to0 ? from0 : to0, to = from0 <= to0 ? to0 : from0;
    const rows = D.all(`SELECT p.id, p.amount_cents, p.method, p.paid_date, p.note, p.created_at, o.id AS order_id, o.number, o.title, c.name AS customer, u.name AS user
      FROM ops_payments p JOIN ops_orders o ON o.id=p.order_id JOIN customers c ON c.id=o.customer_id LEFT JOIN users u ON u.id=p.created_by
      WHERE p.company_id=? AND p.archived_at IS NULL AND p.paid_date BETWEEN ? AND ? ORDER BY p.paid_date DESC, p.created_at DESC LIMIT 500`, cid, from, to).map(r => ({ ...r, method_label: METHODS[r.method] }));
    const by = {}; for (const r of rows) by[r.method] = (by[r.method] || 0) + r.amount_cents;
    const open = D.all(`SELECT o.*, c.name AS customer FROM ops_orders o JOIN customers c ON c.id=o.customer_id WHERE o.company_id=? AND o.archived_at IS NULL
      AND o.status IN ('quote','awaiting','rejected','approved','in_progress','done','delivered') ORDER BY o.updated_at DESC LIMIT 400`, cid)
      .map(o => ({ id: o.id, number: o.number, title: o.title, customer: o.customer, status: o.status, status_label: STATUS[o.status], delivered_at: o.delivered_at, ...cashOf(o) }))
      .filter(o => o.balance_cents > 0 && (!['quote', 'awaiting', 'rejected'].includes(o.status) || o.paid_cents > 0)).sort((a, b) => (a.status === 'delivered' ? 0 : 1) - (b.status === 'delivered' ? 0 : 1) || b.balance_cents - a.balance_cents);
    return { from, to, received_cents: rows.reduce((a, r) => a + r.amount_cents, 0), by_method: Object.entries(by).map(([k, v]) => ({ method: k, label: METHODS[k], amount_cents: v })).sort((a, b) => b.amount_cents - a.amount_cents),
      rows, open: open.slice(0, 200), open_cents: open.reduce((a, o) => a + o.balance_cents, 0), delivered_open_cents: open.filter(o => o.status === 'delivered').reduce((a, o) => a + o.balance_cents, 0) };
  });

  /* ----- pedido falado: "abra uma OS para o cliente tal, placa tal, problema tal, peça tal" ----- */
  // O texto vem do microfone do aparelho (ou digitado). Com a BOUT IA configurada, ela organiza os campos (1 crédito);
  // sem IA, as palavras-chave (cliente, placa, veículo, problema, peça, serviço) fazem o trabalho. Nada é gravado aqui:
  // a OS só é aberta depois que a pessoa confere o formulário.
  on('POST', '/operations/voice', async (ctx, req) => {
    need(ctx, 'operations.manage');
    rateLimit('osvoice:' + ctx.user.id, 20, 6e4);
    const b = await readJson(req), text = V.str(b.text, { name: 'Pedido falado', required: true, max: 2000 }), cid = ctx.company.id, AI = require('./ai');
    let fields = null, source = 'rules', note = null, credits = null;
    if (AI.configured() && AI.credits(cid).left > 0) {
      const names = D.all('SELECT name FROM ops_services WHERE company_id=? AND archived_at IS NULL ORDER BY name COLLATE NOCASE LIMIT 120', cid).map(r => r.name.replace(/[;\n]/g, ' '));
      try {
        const res = await AI.anthropic({ max_tokens: 900, tools: [VOICE_TOOL], tool_choice: { type: 'tool', name: VOICE_TOOL.name },
          system: 'Você organiza pedidos ditados por mecânicos e técnicos brasileiros numa ordem de serviço. Interprete a fala como um atendente experiente: tudo o que foi pedido para trocar, colocar, fazer, vender ou cobrar vira item do pedido, mesmo sem as palavras "peça" ou "serviço" (ex.: "troca de vela 120 reais, precisa da vela NGK do Gol" = serviço Troca de vela a R$ 120 e peça Vela NGK). Preço e quantidade ditos vão no item a que se referem. Não invente cliente, placa, item nem preço que não foi dito; deixe vazio o que não foi dito. Problema é só a reclamação do cliente. Placa só com letras e números.'
            + (names.length ? ' Serviços cadastrados: ' + names.join('; ') + '.' : ''),
          messages: [{ role: 'user', content: text }] });
        const i = AI.toolInput(res);
        if (i) { fields = fromAi(i); AI.spendCredit(ctx, 'os_voice', res); source = 'ai'; credits = AI.credits(cid); }
      } catch (e) { note = 'A BOUT IA não respondeu agora; o pedido foi montado pelas palavras-chave.'; }
    } else if (AI.configured()) note = 'Os créditos da BOUT IA acabaram; o pedido foi montado pelas palavras-chave.';
    if (!fields) fields = parseSpoken(text);
    const match = matchSpoken(ctx, fields), vid = match.vehicle && match.vehicle.id, cus = match.customer && match.customer.id;
    const num = (D.fold(text).match(/(?:ordem de servico|ordem|os|o s)\s+(?:numero|n[o.º°]*)\s*(\d{1,6})|ordem de servico\s+(\d{1,6})/) || []).slice(1).find(Boolean);
    const open_orders = openOrdersSpoken(cid, text, { num: num ? Number(num) : null, vid, cus });
    return { source, note, credits, fields, match, open_orders };
  });
  on('POST', '/operations/orders/:id/archive', async (ctx, req, P) => {
    need(ctx, 'operations.close');
    const o = getOrder(ctx, P.id), b = await readJson(req);
    if (!b.restore && !['delivered', 'canceled'].includes(o.status)) fail(409, 'Só OS entregues ou canceladas podem ser arquivadas');
    D.run('UPDATE ops_orders SET archived_at=?, updated_at=? WHERE id=?', b.restore ? null : D.now(), D.now(), o.id);
    LOG(ctx, req, b.restore ? 'restore' : 'archive', o.id); return { ok: true };
  });
}

/* ---------- link público de aprovação (sem login) ---------- */
function byToken(token) {
  if (!/^[A-Za-z0-9_-]{20,60}$/.test(token || '')) fail(404, 'Link inválido ou expirado');
  const o = D.get('SELECT o.*, c.name AS company FROM ops_orders o JOIN companies c ON c.id=o.company_id WHERE o.approval_token_hash=? AND c.archived_at IS NULL', sha(token));
  if (!o) fail(404, 'Link inválido ou expirado. Peça um novo link à empresa.');
  if (!require('./access').companyModules(o.company_id).active.has('operations')) fail(404, 'Link indisponível');
  return o;
}
function pubView(o) {
  const br = D.get('SELECT b.display_name, b.logo_data, t.tokens_light FROM company_branding b LEFT JOIN themes t ON t.id=b.theme_id WHERE b.company_id=?', o.company_id) || {};
  let primary = null; try { primary = JSON.parse(br.tokens_light || '{}').primary || null; } catch (_) {}
  const c = D.get('SELECT name FROM customers WHERE id=?', o.customer_id) || {}, t = totals(o.id, o.discount_cents);
  return { footer: require('./whitelabel').footer(o.company_id), company: br.display_name || o.company, logo: br.logo_data || null, primary, number: o.number, title: o.title, equipment: o.equipment, reported: o.reported, diagnosis: o.diagnosis,
    customer: c.name, status: o.status, status_label: STATUS[o.status], due_date: o.due_date, quote_valid_until: o.quote_valid_until, expired: !!(o.quote_valid_until && o.quote_valid_until < today()),
    items: D.all('SELECT id, kind, description, qty_m, price_cents, approval FROM ops_items WHERE order_id=? AND archived_at IS NULL ORDER BY position, rowid', o.id), approved_cents: t.approved_cents,
    photos: D.all("SELECT name, mime, data FROM ops_attachments WHERE order_id=? AND is_public=1 AND archived_at IS NULL AND mime LIKE 'image/%' ORDER BY created_at LIMIT 12", o.id),
    services_cents: t.services_cents, products_cents: t.products_cents, discount_cents: t.discount_cents, total_cents: t.total_cents, approved_at: o.approved_at, rejected_at: o.rejected_at };
}
async function publicApi(req, res, p) {
  const ip = ipOf(req);
  try {
    const m = p.match(/^\/api\/public\/os\/([A-Za-z0-9_-]{20,60})(\/approve|\/reject)?$/); if (!m) fail(404, 'Não encontrado');
    rateLimit('pubos:' + ip, 120, 15 * 6e4);
    const o = byToken(m[1]);
    if (req.method === 'GET' && !m[2]) return send(res, 200, pubView(o));
    if (req.method !== 'POST' || !m[2]) fail(405, 'Método não permitido');
    rateLimit('pubos-act:' + ip, 20, 15 * 6e4);
    if (o.status !== 'awaiting') fail(409, 'Este orçamento não está mais aguardando resposta');
    if (o.quote_valid_until && o.quote_valid_until < today()) fail(409, 'Este orçamento venceu. Peça um novo à empresa.');
    const b = await readJson(req), ctx = { company: { id: o.company_id }, user: null };
    const name = V.str(b.name, { name: 'Seu nome', required: true, min: 2, max: 120 });
    if (m[2] === '/approve') {
      if (!b.accept) fail(400, 'Confirme que leu e aprova o orçamento');
      let r;
      D.tx(() => { r = decideItems(o, Array.isArray(b.items) ? b.items : null);
        setStatus(ctx, o, 'approved', { approved_at: D.now(), approved_name: name, approved_via: 'link', approved_total_cents: r.total }, `Cliente aprovou pelo link (${name}, IP ${ip})${r.declined ? ` · ${r.approved} item(ns) autorizado(s), ${r.declined} recusado(s)` : ''}`); });
      audit.log({ companyId: o.company_id, userId: null, action: 'approve_link', entity: 'ops_order', entityId: o.id, changes: { approved_name: [null, name], autorizados: r.approved, recusados: r.declined }, ip });
    } else {
      const reason = V.str(b.reason, { name: 'Motivo', max: 500 });
      D.tx(() => setStatus(ctx, o, 'rejected', { rejected_at: D.now(), reject_reason: reason }, `Cliente recusou pelo link (${name})${reason ? ': ' + reason : ''}`));
      audit.log({ companyId: o.company_id, userId: null, action: 'reject_link', entity: 'ops_order', entityId: o.id, changes: { reject_reason: [null, reason] }, ip });
    }
    return send(res, 200, pubView(D.get('SELECT o.*, c.name AS company FROM ops_orders o JOIN companies c ON c.id=o.company_id WHERE o.id=?', o.id)));
  } catch (e) {
    if (e && e.status) return send(res, e.status, { erro: e.message });
    console.error(e); return send(res, 500, { erro: 'Erro inesperado' });
  }
}

function dashboardData(ctx) {
  const s = summary(ctx);
  const next = D.all(`SELECT o.id, o.number, o.title, o.status, o.due_date, c.name AS customer FROM ops_orders o JOIN customers c ON c.id=o.customer_id
    WHERE o.company_id=? AND o.archived_at IS NULL AND o.status IN ('approved','in_progress') ORDER BY o.due_date IS NULL, o.due_date LIMIT 6`, ctx.company.id).map(r => ({ ...r, status_label: STATUS[r.status], late: !!(r.due_date && r.due_date < today()) }));
  return { ...s, next };
}

module.exports = { register, publicApi, listRows, report, summary, dashboardData, totals, STATUS, METHODS, today, event, getOrder, chargeTotal, cashOf, parseSpoken, readItem };
