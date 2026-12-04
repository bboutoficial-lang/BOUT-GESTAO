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
// Quem só tem operations.view enxerga tudo; quem executa precisa de manage
function setStatus(ctx, o, to, extra = {}, text) {
  const cols = { status: to, updated_at: D.now(), ...extra }, k = Object.keys(cols);
  D.run(`UPDATE ops_orders SET ${k.map(c => c + '=?').join(',')} WHERE id=?`, ...k.map(c => cols[c]), o.id);
  event(ctx, o.id, 'status', text || `${STATUS[o.status]} → ${STATUS[to]}`);
}
// Alterar itens/desconto depois da aprovação exige nova aprovação do cliente
function invalidateApproval(ctx, o) {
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
  const c = D.get('SELECT id, name, phone, email, document FROM customers WHERE id=?', o.customer_id) || {};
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
  else if (status === 'late') { where += " AND o.status IN ('approved','in_progress') AND o.due_date < ?"; a.push(today()); }
  else if (STATUS[status]) { where += ' AND o.status=?'; a.push(status); }
  if (mine) { where += ' AND o.assigned_to=?'; a.push(ctx.user.id); }
  if (customer) { where += ' AND o.customer_id=?'; a.push(customer); }
  if (q) { const n = parseInt(q, 10); where += ' AND (c.name LIKE ? OR o.title LIKE ? OR o.equipment LIKE ? OR o.number=?)'; a.push(`%${q}%`, `%${q}%`, `%${q}%`, Number.isFinite(n) ? n : -1); }
  const from = 'FROM ops_orders o JOIN customers c ON c.id=o.customer_id LEFT JOIN users u ON u.id=o.assigned_to';
  const total = D.get(`SELECT count(*) n ${from} WHERE ${where}`, ...a).n;
  const rows = D.all(`SELECT o.id, o.number, o.title, o.equipment, o.status, o.due_date, o.created_at, o.discount_cents, c.name AS customer, u.name AS assigned ${from} WHERE ${where}
    ORDER BY CASE o.status WHEN 'in_progress' THEN 0 WHEN 'approved' THEN 1 WHEN 'awaiting' THEN 2 WHEN 'quote' THEN 3 WHEN 'done' THEN 4 ELSE 5 END, o.due_date IS NULL, o.due_date, o.number DESC LIMIT ? OFFSET ?`, ...a, size, (page - 1) * size)
    .map(r => ({ ...r, status_label: STATUS[r.status], total_cents: totals(r.id, r.discount_cents).total_cents, late: !!(r.due_date && r.due_date < today() && ['approved', 'in_progress'].includes(r.status)) }));
  return { total, rows, page, pages: Math.max(1, Math.ceil(total / size)) };
}
function summary(ctx) {
  const cid = ctx.company.id, cnt = st => D.get(`SELECT count(*) n FROM ops_orders WHERE company_id=? AND archived_at IS NULL AND status IN (${st})`, cid).n;
  return { quote: cnt("'quote','rejected'"), awaiting: cnt("'awaiting'"), approved: cnt("'approved'"), in_progress: cnt("'in_progress'"), done: cnt("'done'"),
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

/* ---------- pedido falado ---------- */
const VOICE_TOOL = { name: 'abrir_ordem_de_servico', description: 'Registra os dados da ordem de serviço ditada.', input_schema: { type: 'object', properties: {
  cliente: { type: 'string', description: 'Nome do cliente, como foi dito' }, telefone: { type: 'string' },
  placa: { type: 'string', description: 'Placa do veículo, só letras e números (ex.: ABC1D23)' }, veiculo: { type: 'string', description: 'Marca e modelo (ex.: Gol 1.0)' },
  ano: { type: 'integer' }, cor: { type: 'string' }, km: { type: 'integer', description: 'Quilometragem' },
  problema: { type: 'string', description: 'Problema ou pedido do cliente, em uma ou duas frases' },
  itens: { type: 'array', items: { type: 'object', properties: { tipo: { type: 'string', enum: ['servico', 'peca'] }, descricao: { type: 'string' }, quantidade: { type: 'number' } }, required: ['tipo', 'descricao'] } } } } };
const cut = (v, n) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : null);
const plateNorm = v => { const p = String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); return /^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/.test(p) ? p : null; };
const intIn = (v, a, b) => { const n = Number(v); return Number.isInteger(n) && n >= a && n <= b ? n : null; };
function fromAi(i) {
  const items = (Array.isArray(i.itens) ? i.itens : []).slice(0, 30).map(x => ({ kind: x && x.tipo === 'peca' ? 'product' : 'service', description: cut(x && x.descricao, 200), qty: Number(x && x.quantidade) > 0 && Number(x.quantidade) <= 10000 ? Number(x.quantidade) : 1 })).filter(x => x.description);
  return { customer: cut(i.cliente, 120), phone: cut(i.telefone, 30), plate: plateNorm(i.placa), plate_heard: cut(i.placa, 20), model: cut(i.veiculo, 120), year: intIn(i.ano, 1900, 2100), color: cut(i.cor, 40), km: intIn(i.km, 0, 5e6), problem: cut(i.problema, 4000), items };
}
const NUMS = { um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10 };
const KEYS = [['customer', 'para o cliente|pro cliente|para a cliente|pra cliente|do cliente|da cliente|cliente'], ['phone', 'telefone|celular|whatsapp|zap'], ['plate', 'placa'],
  ['model', 'veiculo|carro|moto|modelo|caminhonete|caminhao'], ['year', 'ano'], ['color', 'cor'], ['km', 'quilometragem|quilometros|km'],
  ['problem', 'problema|defeito|reclamacao|queixa|reclamando de'], ['product', 'pecas|peca|produtos|produto'], ['service', 'servicos|servico|mao de obra']];
const tidy = s => { let v = String(s || ''), prev; do { prev = v; v = v.replace(/^[\s,:;.-]+|[\s,:;.-]+$/g, '').replace(/^(?:e|é|com|de|do|da|o|a|os|as|um|uma|tal|que|é a|é o)\s+/i, '').replace(/\s+(?:com|e|de|do|da|o|a|os|as|no|na|tal|um|uma|que|ele|ela)$/i, ''); } while (v !== prev); return v.trim(); };
// Sem IA: separa o texto pelas palavras-chave ditas (a busca ignora acentos; o valor é copiado do texto original)
function parseSpoken(text) {
  const T = ' ' + String(text).replace(/\s+/g, ' ').trim() + ' ', F = D.fold(T), hits = [];
  for (const [k, alt] of KEYS) for (const m of F.matchAll(new RegExp(`(?<![a-z0-9])(?:${alt})(?![a-z0-9])`, 'g'))) hits.push({ k, s: m.index, e: m.index + m[0].length });
  hits.sort((a, b) => a.s - b.s || b.e - a.e);
  const clean = []; for (const h of hits) { if (clean.length && h.s < clean[clean.length - 1].e) continue; clean.push(h); }
  const seg = {}; clean.forEach((h, i) => { const v = tidy(T.slice(h.e, i + 1 < clean.length ? clean[i + 1].s : T.length)); if (v && !seg[h.k]) seg[h.k] = v; });
  const anyPlate = (T.toUpperCase().match(/\b[A-Z]{3}[\s-]?\d[A-Z0-9][\s-]?\d{2}\b/) || [])[0];
  const plate = plateNorm(seg.plate && seg.plate.replace(/\s/g, '').slice(0, 10)) || plateNorm(anyPlate);
  let model = seg.model || null, year = seg.year ? intIn((seg.year.match(/\d{4}/) || [])[0], 1900, 2100) : null;
  if (model) { const y = model.match(/\b(19|20)\d{2}\b/); if (y && !year) year = Number(y[0]); if (y) model = tidy(model.replace(y[0], '')); }
  let km = null; if (seg.km) { const m = D.fold(seg.km).match(/(\d[\d.]*)\s*(mil)?/); if (m) km = intIn(Number(m[1].replace(/\./g, '')) * (m[2] ? 1000 : 1), 0, 5e6); }
  const items = [];
  for (const [k, kind] of [['product', 'product'], ['service', 'service']]) {
    if (!seg[k]) continue;
    for (let part of seg[k].split(/,|;|\s+e\s+|\s+mais\s+/i)) {
      part = tidy(part); if (!part) continue;
      let qty = 1; const m = part.match(/^(\d+)\s+(.+)$/) || (() => { const w = part.split(' '), n = NUMS[D.fold(w[0])]; return n && w.length > 1 ? [null, String(n), w.slice(1).join(' ')] : null; })();
      if (m) { qty = Number(m[1]); part = tidy(m[2]); }
      if (part) items.push({ kind, description: part.slice(0, 200), qty: qty > 0 && qty <= 10000 ? qty : 1 });
    }
  }
  return { customer: cut(seg.customer, 120), phone: seg.phone ? cut(seg.phone.replace(/[^\d()+\s-]/g, '').trim(), 30) : null, plate, plate_heard: plate ? null : cut(seg.plate, 20), model: cut(model, 120), year,
    color: cut(seg.color && seg.color.split(' ')[0], 40), km, problem: cut(seg.problem, 4000), items };
}
// Liga o que foi dito ao cadastro: veículo pela placa (e seu dono), cliente pelo nome, serviços e peças pelo catálogo
function matchSpoken(ctx, f) {
  const cid = ctx.company.id, out = { vehicle: null, customer: null, candidates: [], items: [] };
  if (f.plate) { const v = D.get('SELECT v.id, v.plate, v.model, v.year, v.color, v.last_km, v.customer_id, c.name AS customer FROM ops_vehicles v JOIN customers c ON c.id=v.customer_id WHERE v.company_id=? AND v.plate=?', cid, f.plate); if (v) { out.vehicle = v; out.customer = { id: v.customer_id, name: v.customer }; } }
  if (!out.customer && f.customer) {
    const n = D.fold(f.customer), rows = D.all('SELECT id, name, phone FROM customers WHERE company_id=? AND archived_at IS NULL AND bout_fold(name) LIKE ? ORDER BY name LIMIT 6', cid, `%${n}%`);
    const exact = rows.find(r => D.fold(r.name) === n); out.customer = exact || (rows.length === 1 ? rows[0] : null); out.candidates = rows;
  }
  const stock = ctx.modules.active.has('stock');
  // "pastilhas de freio" também acha "Pastilha de freio"
  const forms = d => { const a = D.fold(d), b = a.split(' ').map(w => (w.length > 3 ? w.replace(/s$/, '') : w)).join(' '); return a === b ? [a] : [a, b]; };
  const first = (d, fn) => { for (const x of forms(d)) { const r = fn(x); if (r) return r; } return null; };
  const svc0 = x => D.get('SELECT id, name, price_cents FROM ops_services WHERE company_id=? AND archived_at IS NULL AND bout_fold(name) LIKE ? ORDER BY length(name) LIMIT 1', cid, `%${x}%`), svc = d => first(d, svc0);
  const prod0 = x => D.get('SELECT p.id, p.name, p.sku, p.price_cents, p.location, (SELECT COALESCE(sum(b.qty_m - b.reserved_m),0) FROM stk_balances b WHERE b.product_id=p.id) AS available_m FROM stk_products p WHERE p.company_id=? AND p.archived_at IS NULL AND (bout_fold(p.name) LIKE ? OR bout_fold(p.sku)=?) ORDER BY length(p.name) LIMIT 1', cid, `%${x}%`, x), prod = d => (stock ? first(d, prod0) : null);
  for (const it of f.items || []) {
    const s = it.kind === 'service' ? svc(it.description) : null, p = !s ? prod(it.description) : null, s2 = !s && !p && it.kind === 'product' ? svc(it.description) : null, S = s || s2;
    out.items.push(S ? { kind: 'service', service_id: S.id, description: S.name, heard: it.description, qty_m: Math.round(it.qty * 1000), price_cents: S.price_cents, found: true }
      : p ? { kind: 'product', product_id: p.id, description: p.name, sku: p.sku, location: p.location, available_m: p.available_m, heard: it.description, qty_m: Math.round(it.qty * 1000), price_cents: p.price_cents || 0, found: true }
      : { kind: it.kind, description: it.description, heard: it.description, qty_m: Math.round(it.qty * 1000), price_cents: null, found: false });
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
      methods: METHODS, ai: require('./ai').configured(), services: D.get('SELECT count(*) n FROM ops_services WHERE company_id=? AND archived_at IS NULL', cid).n,
      can: { manage: can(ctx, 'operations.manage'), close: can(ctx, 'operations.close'), stock: ctx.modules.active.has('stock'), finance: ctx.modules.active.has('finance') && can(ctx, 'operations.close') } };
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
  on('GET', '/operations/orders/:id', (ctx, req, P) => { need(ctx, 'operations.view'); return detail(ctx, getOrder(ctx, P.id)); });

  on('POST', '/operations/orders', async (ctx, req) => {
    need(ctx, 'operations.manage');
    const b = await readJson(req), cid = ctx.company.id, id = D.uuid(), t = D.now(), W = require('./workshop');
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
      event(ctx, id, 'created', `OS nº ${number} aberta${vh ? ` · veículo ${vh.vehicle.plate}${vh.km !== null ? ` · ${vh.km.toLocaleString('pt-BR')} km` : ''}` : ''}${nc ? ' · cliente novo cadastrado' : ''}`);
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
    need(ctx, 'operations.manage');
    const o = getOrder(ctx, P.id); if (!EDITABLE.includes(o.status)) fail(409, 'Não é possível alterar itens de uma OS concluída, entregue ou cancelada');
    const i = readItem(ctx, await readJson(req)), id = D.uuid();
    D.tx(() => {
      D.run('INSERT INTO ops_items (id, company_id, order_id, kind, product_id, service_id, description, qty_m, price_cents, cost_cents, position) VALUES (?,?,?,?,?,?,?,?,?,?,(SELECT COALESCE(max(position),0)+1 FROM ops_items WHERE order_id=?))', id, ctx.company.id, o.id, i.kind, i.product_id, i.service_id, i.description, i.qty_m, i.price_cents, i.cost_cents, o.id);
      invalidateApproval(ctx, o); event(ctx, o.id, 'item', `Item incluído: ${i.description}`); touch(o.id);
    });
    LOG(ctx, req, 'item_add', o.id, { item: [null, i.description] }); return { id };
  });
  on('PUT', '/operations/orders/:id/items/:item', async (ctx, req, P) => {
    need(ctx, 'operations.manage');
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
    need(ctx, 'operations.manage');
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
        if (o.stock_applied_at && ctx.modules.active.has('stock')) {
          const St = require('./stock');
          for (const i of D.all("SELECT * FROM ops_items WHERE order_id=? AND product_id IS NOT NULL AND archived_at IS NULL AND approval<>'declined'", o.id)) St.move(ctx, { product_id: i.product_id, unit_id: o.unit_id, kind: 'return', qty_m: i.qty_m, ref_type: 'ops_order', ref_id: o.id, note: `Cancelamento OS nº ${o.number}` });
        }
        setStatus(ctx, o, to, { canceled_at: D.now(), cancel_reason: reason, stock_applied_at: null, approval_token_hash: null }, `Cancelada: ${reason}`);
      }
      if (to === 'done') {
        const pending = D.get('SELECT count(*) n FROM ops_checklist WHERE order_id=? AND archived_at IS NULL AND done_at IS NULL', o.id).n;
        if (pending && !b.force) fail(409, `Ainda há ${pending} item${pending > 1 ? 's' : ''} do checklist sem marcar`, { pending_checklist: pending });
        let applied = null;
        // só peças de itens autorizados saem do estoque; as de serviços recusados ficam
        const prods = D.all("SELECT * FROM ops_items WHERE order_id=? AND product_id IS NOT NULL AND archived_at IS NULL AND approval<>'declined'", o.id);
        if (prods.length && ctx.modules.active.has('stock') && !o.stock_applied_at) {
          const St = require('./stock');
          for (const i of prods) St.move(ctx, { product_id: i.product_id, unit_id: o.unit_id, kind: 'out', qty_m: -i.qty_m, unit_value_cents: i.price_cents, ref_type: 'ops_order', ref_id: o.id, note: `OS nº ${o.number}` });
          applied = D.now();
        }
        setStatus(ctx, o, to, { done_at: D.now(), ...(applied ? { stock_applied_at: applied } : {}) }, `Serviço concluído${applied ? ' · produtos baixados do estoque' : ''}${pending ? ` · ${pending} item(ns) do checklist sem marcar` : ''}`);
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
      WHERE s.company_id=? AND s.archived_at IS ${arch ? 'NOT ' : ''}NULL ${s ? 'AND bout_fold(s.name) LIKE ?' : ''} ORDER BY s.name COLLATE NOCASE LIMIT 500`, ctx.company.id, ...(s ? [`%${s}%`] : [])) };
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
    const cid = ctx.company.id, raw = (qs(req).get('q') || '').trim().slice(0, 80), f = D.fold(raw);
    if (f.length < 2) return { services: [], products: [] };
    const services = D.all('SELECT id, name, price_cents, cost_cents, minutes FROM ops_services WHERE company_id=? AND archived_at IS NULL AND bout_fold(name) LIKE ? ORDER BY bout_fold(name) LIKE ? DESC, name COLLATE NOCASE LIMIT 12', cid, `%${f}%`, f + '%');
    let products = [];
    if (ctx.modules.active.has('stock')) {
      const code = raw.toUpperCase().replace(/[^A-Z0-9]/g, ''), seeCost = can(ctx, 'stock.view');
      products = D.all(`SELECT p.id, p.name, p.sku, p.unit, p.price_cents, p.avg_cost_cents, p.location, p.manufacturer,
          (SELECT COALESCE(sum(b.qty_m - b.reserved_m),0) FROM stk_balances b WHERE b.product_id=p.id) AS available_m,
          (SELECT r.code FROM ap_cross_refs r WHERE r.product_id=p.id AND r.archived_at IS NULL AND length(?) >= 3 AND r.code_norm LIKE ? LIMIT 1) AS ref_hit
        FROM stk_products p WHERE p.company_id=? AND p.archived_at IS NULL AND (bout_fold(p.name) LIKE ? OR bout_fold(p.sku) LIKE ? OR p.barcode=?
          OR (length(?) >= 3 AND EXISTS (SELECT 1 FROM ap_cross_refs r WHERE r.product_id=p.id AND r.archived_at IS NULL AND r.code_norm LIKE ?)))
        ORDER BY bout_fold(p.name) LIKE ? DESC, p.name COLLATE NOCASE LIMIT 15`, code, code + '%', cid, `%${f}%`, f + '%', raw, code, code + '%', f + '%')
        .map(p => (seeCost ? p : { ...p, avg_cost_cents: undefined }));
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
      try {
        const res = await AI.anthropic({ max_tokens: 700, tools: [VOICE_TOOL], tool_choice: { type: 'tool', name: VOICE_TOOL.name },
          system: 'Você organiza pedidos ditados por mecânicos e técnicos brasileiros numa ordem de serviço. Copie só o que foi dito: não invente cliente, placa, peça, serviço nem preço; deixe vazio o que não foi dito. Serviços são mão de obra (ex.: troca de óleo, alinhamento, revisão); peças são produtos (ex.: filtro de óleo, pastilha de freio). Placa só com letras e números.',
          messages: [{ role: 'user', content: text }] });
        const i = AI.toolInput(res);
        if (i) { fields = fromAi(i); AI.spendCredit(ctx, 'os_voice', res); source = 'ai'; credits = AI.credits(cid); }
      } catch (e) { note = 'A BOUT IA não respondeu agora; o pedido foi montado pelas palavras-chave.'; }
    } else if (AI.configured()) note = 'Os créditos da BOUT IA acabaram; o pedido foi montado pelas palavras-chave.';
    if (!fields) fields = parseSpoken(text);
    return { source, note, credits, fields, match: matchSpoken(ctx, fields) };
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

module.exports = { register, publicApi, listRows, report, summary, dashboardData, totals, STATUS, METHODS, today, event, getOrder, chargeTotal, cashOf, parseSpoken };
