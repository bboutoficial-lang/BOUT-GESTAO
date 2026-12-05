'use strict';
// PDV · Pedidos de venda e propostas comerciais (padrão Bling, sem unidade de negócio).
// Cliente, vendedor, itens do estoque com desconto, frete, comissão, condição de pagamento com parcelas, categoria,
// transportador e observações. O pedido lança/estorna o estoque e as contas a receber só quando a pessoa pede (cada
// coisa uma vez); a proposta vira pedido; cancelar estorna o que estava lançado. A NF-e sai pelo módulo Fiscal.
const D = require('./db');
const { fail, readJson, ipOf, V } = require('./http');
const { can, need } = require('./access');
const audit = require('./audit');

const METHODS = { pix: 'Pix', boleto: 'Boleto', cash: 'Dinheiro', credit_card: 'Cartão de crédito', debit_card: 'Cartão de débito', transfer: 'Transferência', check: 'Cheque', other: 'Outra' };
const KIND = { order: 'Pedido de venda', quote: 'Proposta comercial' };
const ST = { order: { open: 'Em aberto', attended: 'Atendido', canceled: 'Cancelado' }, quote: { open: 'Em aberto', approved: 'Aprovada', rejected: 'Não aprovada', canceled: 'Cancelada' } };
const FREIGHT = { none: 'Sem frete', sender: 'Por conta do remetente (CIF)', recipient: 'Por conta do destinatário (FOB)' };
const today = () => new Date(Date.now() - 3 * 36e5).toISOString().slice(0, 10);
const isDate = v => /^\d{4}-\d{2}-\d{2}$/.test(v || '') && !isNaN(Date.parse(v + 'T00:00:00Z'));
const qs = req => new URL(req.url, 'http://x').searchParams;
const int = (v, name, max = 1e11) => { const n = Number(v ?? 0); if (!Number.isInteger(n) || n < 0 || n > max) fail(400, `${name} inválido`); return n; };
const LOG = (ctx, req, action, id, changes) => audit.log({ companyId: ctx.company.id, userId: ctx.user.id, action, entity: 'sal_order', entityId: id, changes, ip: ipOf(req) });
const getO = (ctx, id) => D.get('SELECT * FROM sal_orders WHERE id=? AND company_id=?', id, ctx.company.id) || fail(404, 'Pedido não encontrado');
const name = o => `${o.kind === 'quote' ? 'Proposta' : 'Pedido'} nº ${o.number}`;
const brl = c => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const primaryUnit = cid => (D.get('SELECT id FROM units WHERE company_id=? AND archived_at IS NULL ORDER BY is_primary DESC, name LIMIT 1', cid) || {}).id;
function commissionOf(cid, seller) {
  const sp = seller && D.get('SELECT commission_bp FROM pdv_sellers WHERE company_id=? AND user_id=?', cid, seller);
  if (sp && sp.commission_bp !== null) return sp.commission_bp;
  return (D.get('SELECT commission_bp FROM pdv_settings WHERE company_id=?', cid) || {}).commission_bp || 0;
}
const parseInst = o => { try { const a = JSON.parse(o.installments_json || '[]'); return Array.isArray(a) ? a : []; } catch (_) { return []; } };

function read(ctx, b) {
  const cid = ctx.company.id;
  const customer = (D.get('SELECT id FROM customers WHERE id=? AND company_id=?', b.customer_id || '', cid) || fail(400, 'Escolha o cliente')).id;
  const seller = b.seller_user_id || ctx.user.id;
  if (!D.get("SELECT 1 FROM memberships WHERE company_id=? AND user_id=? AND status='active'", cid, seller)) fail(400, 'Vendedor inválido');
  const unit = b.unit_id ? (D.get('SELECT id FROM units WHERE id=? AND company_id=? AND archived_at IS NULL', b.unit_id, cid) || fail(400, 'Unidade inválida')).id : primaryUnit(cid);
  const issue = b.issue_date ? (isDate(b.issue_date) ? b.issue_date : fail(400, 'Data da venda inválida')) : today();
  const opt = (v, n) => (v ? (isDate(v) ? v : fail(400, `${n} inválida`)) : null);
  const items = Array.isArray(b.items) ? b.items : []; if (!items.length) fail(400, 'Inclua ao menos um item'); if (items.length > 200) fail(400, 'No máximo 200 itens');
  const lines = items.map((x, i) => {
    const p = D.get('SELECT id, name, unit FROM stk_products WHERE id=? AND company_id=?', x.product_id || '', cid) || fail(400, `Produto do item ${i + 1} inválido`);
    const q = int(x.qty_m, `Quantidade do item ${i + 1}`, 1e9); if (!q) fail(400, `Quantidade do item ${i + 1} inválida`);
    const price = int(x.unit_price_cents, `Preço do item ${i + 1}`), gross = Math.round(q * price / 1000), disc = int(x.discount_cents, `Desconto do item ${i + 1}`);
    if (disc > gross) fail(400, `Desconto maior que o valor em ${p.name}`);
    return { product_id: p.id, description: V.str(x.description, { name: 'Descrição', max: 160 }) || p.name.slice(0, 160), unit: p.unit, qty_m: q, unit_price_cents: price, discount_cents: disc, total_cents: gross - disc };
  });
  const itemsCents = lines.reduce((a, l) => a + l.total_cents, 0), discount = int(b.discount_cents, 'Desconto'), freight = int(b.freight_cents, 'Frete');
  if (discount > itemsCents) fail(400, 'Desconto maior que o total dos itens');
  const total = itemsCents - discount + freight;
  const pct = b.commission_pct === undefined || b.commission_pct === null || String(b.commission_pct).trim() === '' ? null : Number(String(b.commission_pct).replace(',', '.'));
  if (pct !== null && !(pct >= 0 && pct <= 100)) fail(400, 'Comissão inválida (0 a 100%)');
  const method = b.payment_method ? V.oneOf(b.payment_method, Object.keys(METHODS), 'Forma de pagamento') : null;
  const inst = (Array.isArray(b.installments) ? b.installments : []).slice(0, 49).map((x, i) => ({ due_date: isDate(x.due_date) ? x.due_date : fail(400, `Vencimento da parcela ${i + 1} inválido`),
    amount_cents: int(x.amount_cents, `Valor da parcela ${i + 1}`) || fail(400, `Valor da parcela ${i + 1} inválido`), method: x.method ? V.oneOf(x.method, Object.keys(METHODS), 'Forma de pagamento') : method }));
  if (inst.length > 48) fail(400, 'No máximo 48 parcelas');
  const sum = inst.reduce((a, x) => a + x.amount_cents, 0); if (inst.length && sum !== total) fail(400, `As parcelas somam ${brl(sum)}, mas o total é ${brl(total)}: gere as parcelas de novo`);
  const cat = b.category_id ? (D.get("SELECT id FROM fin_categories WHERE id=? AND company_id=? AND kind='income'", b.category_id, cid) || fail(400, 'Categoria inválida')).id : null;
  return { o: { customer_id: customer, seller_user_id: seller, unit_id: unit, issue_date: issue, expected_date: opt(b.expected_date, 'Data prevista'), valid_until: opt(b.valid_until, 'Validade'),
    items_cents: itemsCents, discount_cents: discount, freight_cents: freight, total_cents: total, commission_bp: pct === null ? commissionOf(cid, seller) : Math.round(pct * 100),
    payment_method: method, payment_condition: V.str(b.payment_condition, { name: 'Condição de pagamento', max: 60 }), installments_json: JSON.stringify(inst), category_id: cat,
    carrier_name: V.str(b.carrier_name, { name: 'Transportador', max: 120 }), freight_mode: b.freight_mode ? V.oneOf(b.freight_mode, Object.keys(FREIGHT), 'Frete por conta') : 'none',
    notes: V.str(b.notes, { name: 'Observações', max: 2000 }), internal_notes: V.str(b.internal_notes, { name: 'Observações internas', max: 2000 }) }, lines };
}
const COLS = ['customer_id', 'seller_user_id', 'unit_id', 'issue_date', 'expected_date', 'valid_until', 'items_cents', 'discount_cents', 'freight_cents', 'total_cents', 'commission_bp', 'payment_method', 'payment_condition', 'installments_json', 'category_id', 'carrier_name', 'freight_mode', 'notes', 'internal_notes'];
function saveItems(cid, id, lines) {
  D.run('DELETE FROM sal_order_items WHERE order_id=?', id);
  lines.forEach((l, i) => D.run('INSERT INTO sal_order_items (id, company_id, order_id, position, product_id, description, unit, qty_m, unit_price_cents, discount_cents, total_cents) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    D.uuid(), cid, id, i + 1, l.product_id, l.description, l.unit, l.qty_m, l.unit_price_cents, l.discount_cents, l.total_cents));
}
function insert(ctx, kind, o, lines, extra = {}) {
  const cid = ctx.company.id, id = D.uuid(), t = D.now();
  const number = D.get('SELECT COALESCE(max(number),0)+1 n FROM sal_orders WHERE company_id=? AND kind=?', cid, kind).n;
  D.run(`INSERT INTO sal_orders (id, company_id, kind, number, ${COLS.join(',')}, source_id, created_by, created_at, updated_at) VALUES (?,?,?,?,${COLS.map(() => '?').join(',')},?,?,?,?)`,
    id, cid, kind, number, ...COLS.map(k => o[k]), extra.source_id || null, ctx.user.id, t, t);
  saveItems(cid, id, lines);
  return { id, number };
}
const linesOf = id => D.all('SELECT product_id, description, unit, qty_m, unit_price_cents, discount_cents, total_cents FROM sal_order_items WHERE order_id=? ORDER BY position', id);

// Estoque: baixa (venda) ou estorno (devolve). Cada coisa uma vez.
function applyStock(ctx, o, on) {
  const St = require('./stock'), unit = o.unit_id || primaryUnit(ctx.company.id);
  const neg = !!(D.get('SELECT allow_negative_stock FROM pdv_settings WHERE company_id=?', ctx.company.id) || {}).allow_negative_stock;
  for (const l of linesOf(o.id)) St.move(ctx, { product_id: l.product_id, unit_id: unit, kind: on ? 'sale' : 'return', qty_m: on ? -l.qty_m : l.qty_m, unit_value_cents: on ? l.unit_price_cents : null, ref_type: 'sal_order', ref_id: o.id, note: `${on ? '' : 'Estorno · '}Pedido de venda nº ${o.number}`, allowNegative: neg });
  D.run(`UPDATE sal_orders SET stock_applied_at=${on ? '?' : 'NULL'}, updated_at=? WHERE id=?`, ...(on ? [D.now()] : []), D.now(), o.id);
}
// Contas a receber: uma por parcela (ou uma só, na data da venda). Estornar cancela as que não foram recebidas.
function applyFinance(ctx, o, on) {
  const cid = ctx.company.id, t = D.now();
  if (!on) {
    const L = D.all('SELECT e.id, e.paid_date FROM sal_order_entries x JOIN fin_entries e ON e.id=x.entry_id WHERE x.order_id=? AND e.canceled_at IS NULL', o.id);
    if (L.some(e => e.paid_date)) fail(409, 'Há parcela já recebida: estorne o recebimento no Financeiro antes');
    for (const e of L) D.run('UPDATE fin_entries SET canceled_at=?, updated_at=? WHERE id=?', t, t, e.id);
    D.run('UPDATE sal_orders SET fin_applied_at=NULL, updated_at=? WHERE id=?', t, o.id); return L.length;
  }
  require('./finance').ensureSetup(ctx);
  const inst = parseInst(o), parts = inst.length ? inst : [{ due_date: o.issue_date, amount_cents: o.total_cents, method: o.payment_method }];
  if (!o.total_cents) fail(400, 'Pedido sem valor: nada a receber');
  const cat = o.category_id || (D.get("SELECT id FROM fin_categories WHERE company_id=? AND kind='income' AND name='Vendas de produtos' AND archived_at IS NULL", cid) || {}).id || null;
  parts.forEach((p, i) => {
    const id = D.uuid(), many = parts.length > 1;
    D.run(`INSERT INTO fin_entries (id, company_id, unit_id, kind, description, amount_cents, due_date, competence_date, issue_date, payment_method, category_id, customer_id, seller_user_id, document, notes, group_id, group_kind, group_index, group_total, created_by, created_at, updated_at)
      VALUES (?,?,?, 'income', ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, id, cid, o.unit_id, `Ref. ao pedido de venda nº ${o.number}`, p.amount_cents, p.due_date, o.issue_date, o.issue_date, p.method || o.payment_method || null, cat, o.customer_id, o.seller_user_id,
      `PV ${o.number}${many ? '/' + (i + 1) : ''}`, `Gerado pelo pedido de venda nº ${o.number}${many ? ` · parcela ${i + 1}/${parts.length}` : ''}`, many ? o.id : null, many ? 'installment' : null, many ? i + 1 : null, many ? parts.length : null, ctx.user.id, t, t);
    D.run('INSERT INTO sal_order_entries (company_id, order_id, entry_id) VALUES (?,?,?)', cid, o.id, id);
  });
  D.run('UPDATE sal_orders SET fin_applied_at=?, updated_at=? WHERE id=?', t, t, o.id); return parts.length;
}

function detail(ctx, o) {
  const cid = ctx.company.id;
  const items = D.all(`SELECT i.*, p.sku, p.barcode, p.price_cents AS list_price_cents FROM sal_order_items i JOIN stk_products p ON p.id=i.product_id WHERE i.order_id=? ORDER BY i.position`, o.id);
  const c = o.customer_id ? D.get('SELECT id, name, document, email, phone, street, number, complement, district, city, state, zip FROM customers WHERE id=?', o.customer_id) : null;
  return { ...o, kind_label: KIND[o.kind], status_label: ST[o.kind][o.status], items, installments: parseInst(o), customer: c,
    seller: (D.get('SELECT name FROM users WHERE id=?', o.seller_user_id) || {}).name || null,
    entries: D.all('SELECT e.id, e.due_date, e.amount_cents, e.paid_date, e.canceled_at FROM sal_order_entries x JOIN fin_entries e ON e.id=x.entry_id WHERE x.order_id=? ORDER BY e.canceled_at IS NOT NULL, e.due_date', o.id),
    notes_fiscal: D.all("SELECT id, kind, status, number FROM fiscal_notes WHERE company_id=? AND origin='order' AND origin_id=? ORDER BY created_at DESC", cid, o.id),
    source: o.source_id ? D.get('SELECT id, kind, number FROM sal_orders WHERE id=?', o.source_id) : null,
    converted: o.converted_order_id ? D.get('SELECT id, number FROM sal_orders WHERE id=?', o.converted_order_id) : null,
    commission_cents: Math.round((o.total_cents - o.freight_cents) * o.commission_bp / 10000) };
}

function register(on) {
  on('GET', '/sales/setup', ctx => {
    need(ctx, 'pdv.sell'); const cid = ctx.company.id, fin = ctx.modules.active.has('finance');
    return { today: today(), methods: METHODS, freight: FREIGHT, statuses: ST,
      sellers: D.all("SELECT u.id, u.name FROM memberships m JOIN users u ON u.id=m.user_id LEFT JOIN pdv_sellers ps ON ps.company_id=m.company_id AND ps.user_id=m.user_id WHERE m.company_id=? AND m.status='active' AND (COALESCE(ps.active,1)=1 OR u.id=?) ORDER BY u.name", cid, ctx.user.id),
      categories: fin ? D.all("SELECT id, name FROM fin_categories WHERE company_id=? AND kind='income' AND archived_at IS NULL ORDER BY name", cid) : [],
      units: D.all('SELECT id, name FROM units WHERE company_id=? AND archived_at IS NULL ORDER BY is_primary DESC, name', cid),
      commission: Object.fromEntries(D.all("SELECT m.user_id FROM memberships m WHERE m.company_id=? AND m.status='active'", cid).map(r => [r.user_id, commissionOf(cid, r.user_id)])),
      can: { manage: can(ctx, 'pdv.manage'), stock: ctx.modules.active.has('stock'), finance: fin, fiscal: ctx.modules.active.has('fiscal') && can(ctx, 'fiscal.emit'), customers: can(ctx, 'customers.manage') } };
  });
  on('GET', '/sales/orders', (ctx, req) => {
    need(ctx, 'pdv.sell'); const q = qs(req), cid = ctx.company.id, kind = V.oneOf(q.get('kind') || 'order', ['order', 'quote'], 'Tipo');
    const w = ['o.company_id=?', 'o.kind=?'], a = [cid, kind], status = q.get('status') || 'all', term = (q.get('q') || '').trim().slice(0, 60);
    if (status !== 'all') { w.push('o.status=?'); a.push(V.oneOf(status, Object.keys(ST[kind]), 'Situação')); }
    if (isDate(q.get('from'))) { w.push('o.issue_date>=?'); a.push(q.get('from')); }
    if (isDate(q.get('to'))) { w.push('o.issue_date<=?'); a.push(q.get('to')); }
    if (q.get('seller')) { w.push('o.seller_user_id=?'); a.push(q.get('seller')); }
    if (term) { if (/^\d+$/.test(term)) { w.push('(o.number=? OR bout_fold(c.name) LIKE ?)'); a.push(Number(term), `%${D.fold(term)}%`); } else { w.push('(bout_fold(c.name) LIKE ? OR c.document LIKE ?)'); a.push(`%${D.fold(term)}%`, `%${term}%`); } }
    const where = w.join(' AND '), page = Math.max(1, parseInt(q.get('page'), 10) || 1);
    const tot = D.get(`SELECT count(*) n, COALESCE(sum(o.total_cents),0) v FROM sal_orders o LEFT JOIN customers c ON c.id=o.customer_id WHERE ${where}`, ...a);
    const rows = D.all(`SELECT o.id, o.number, o.kind, o.issue_date, o.expected_date, o.valid_until, o.status, o.total_cents, o.stock_applied_at, o.fin_applied_at, o.customer_id, o.converted_order_id, c.name AS customer, c.phone AS customer_phone, u.name AS seller,
        (SELECT count(*) FROM sal_order_items i WHERE i.order_id=o.id) AS items, (SELECT number FROM sal_orders x WHERE x.id=o.converted_order_id) AS converted_number,
        (SELECT n.status FROM fiscal_notes n WHERE n.company_id=o.company_id AND n.origin='order' AND n.origin_id=o.id ORDER BY n.created_at DESC LIMIT 1) AS fiscal_status
      FROM sal_orders o LEFT JOIN customers c ON c.id=o.customer_id LEFT JOIN users u ON u.id=o.seller_user_id WHERE ${where} ORDER BY o.issue_date DESC, o.number DESC LIMIT 50 OFFSET ?`, ...a, (page - 1) * 50);
    return { rows: rows.map(r => ({ ...r, status_label: ST[kind][r.status] })), total: tot.n, total_cents: tot.v, page, pages: Math.max(1, Math.ceil(tot.n / 50)) };
  });
  on('GET', '/sales/orders/:id', (ctx, req, P) => { need(ctx, 'pdv.sell'); return detail(ctx, getO(ctx, P.id)); });

  on('POST', '/sales/orders', async (ctx, req) => {
    need(ctx, 'pdv.sell'); const b = await readJson(req), kind = V.oneOf(b.kind || 'order', ['order', 'quote'], 'Tipo'), { o, lines } = read(ctx, b);
    const r = D.tx(() => insert(ctx, kind, o, lines));
    LOG(ctx, req, 'create', r.id, { tipo: [null, KIND[kind]], numero: [null, r.number], total_cents: [null, o.total_cents] }); return r;
  });
  on('PUT', '/sales/orders/:id', async (ctx, req, P) => {
    need(ctx, 'pdv.sell'); const old = getO(ctx, P.id);
    if (old.status !== 'open') fail(409, `Só ${old.kind === 'quote' ? 'propostas' : 'pedidos'} em aberto podem ser alterados`);
    if (old.stock_applied_at || old.fin_applied_at) fail(409, 'Estorne o estoque e as contas antes de alterar o pedido');
    const { o, lines } = read(ctx, await readJson(req));
    D.tx(() => { D.run(`UPDATE sal_orders SET ${COLS.map(k => k + '=?').join(',')}, updated_at=? WHERE id=?`, ...COLS.map(k => o[k]), D.now(), old.id); saveItems(ctx.company.id, old.id, lines); });
    LOG(ctx, req, 'update', old.id, audit.diff(old, o)); return { ok: true };
  });

  on('POST', '/sales/orders/:id/stock', async (ctx, req, P) => {
    need(ctx, 'pdv.sell'); const o = getO(ctx, P.id), b = await readJson(req), apply = !!b.apply;
    if (o.kind !== 'order') fail(400, 'Só o pedido de venda mexe no estoque');
    if (!ctx.modules.active.has('stock')) fail(400, 'Ative o BOUT Stock para lançar o estoque');
    if (!apply) need(ctx, 'pdv.manage');
    if (apply && o.status === 'canceled') fail(409, 'Pedido cancelado');
    if (apply === !!o.stock_applied_at) return { ok: true, already: true };
    D.tx(() => applyStock(ctx, o, apply)); LOG(ctx, req, apply ? 'stock' : 'stock_reverse', o.id, { estoque: [null, apply ? 'lançado' : 'estornado'] }); return { ok: true };
  });
  on('POST', '/sales/orders/:id/finance', async (ctx, req, P) => {
    need(ctx, 'pdv.sell'); const o = getO(ctx, P.id), b = await readJson(req), apply = !!b.apply;
    if (o.kind !== 'order') fail(400, 'Só o pedido de venda lança contas');
    if (!ctx.modules.active.has('finance')) fail(400, 'Ative o BOUT Finance para lançar as contas');
    if (!apply) need(ctx, 'pdv.manage');
    if (apply && o.status === 'canceled') fail(409, 'Pedido cancelado');
    if (apply === !!o.fin_applied_at) return { ok: true, already: true };
    const n = D.tx(() => applyFinance(ctx, o, apply)); LOG(ctx, req, apply ? 'finance' : 'finance_reverse', o.id, { contas: [null, `${n} ${apply ? 'lançada(s)' : 'estornada(s)'}`] }); return { ok: true, count: n };
  });
  on('POST', '/sales/orders/:id/status', async (ctx, req, P) => {
    need(ctx, 'pdv.sell'); const o = getO(ctx, P.id), b = await readJson(req);
    const allowed = o.kind === 'order' ? ['open', 'attended'] : ['open', 'rejected'];
    const status = V.oneOf(b.status, allowed, 'Situação');
    if (o.status === 'canceled') fail(409, 'Cancelado: não muda mais de situação');
    if (o.kind === 'quote' && o.status === 'approved') fail(409, 'Proposta já virou pedido');
    D.run('UPDATE sal_orders SET status=?, updated_at=? WHERE id=?', status, D.now(), o.id); LOG(ctx, req, 'status', o.id, { situacao: [ST[o.kind][o.status], ST[o.kind][status]] }); return { ok: true };
  });
  on('POST', '/sales/orders/:id/cancel', async (ctx, req, P) => {
    need(ctx, 'pdv.manage'); const o = getO(ctx, P.id), b = await readJson(req);
    if (o.status === 'canceled') return { ok: true, already: true };
    const reason = V.str(b.reason, { name: 'Motivo', required: true, max: 300 }), done = [];
    D.tx(() => {
      if (o.stock_applied_at) { applyStock(ctx, o, false); done.push('estoque estornado'); }
      if (o.fin_applied_at) { applyFinance(ctx, o, false); done.push('contas estornadas'); }
      D.run("UPDATE sal_orders SET status='canceled', cancel_reason=?, canceled_at=?, updated_at=? WHERE id=?", reason, D.now(), D.now(), o.id);
    });
    LOG(ctx, req, 'cancel', o.id, { motivo: [null, reason], estornos: [null, done.join(', ') || 'nenhum'] }); return { ok: true, reversed: done };
  });
  on('POST', '/sales/orders/:id/clone', async (ctx, req, P) => {
    need(ctx, 'pdv.sell'); const o = getO(ctx, P.id), copy = { ...o, issue_date: today(), expected_date: null, valid_until: null, installments_json: '[]' };
    const r = D.tx(() => insert(ctx, o.kind, copy, linesOf(o.id), { source_id: o.id }));
    LOG(ctx, req, 'clone', r.id, { de: [null, name(o)] }); return r;
  });
  on('POST', '/sales/orders/:id/convert', async (ctx, req, P) => {
    need(ctx, 'pdv.sell'); const q = getO(ctx, P.id);
    if (q.kind !== 'quote') fail(400, 'Só a proposta vira pedido');
    if (q.converted_order_id) return { id: q.converted_order_id, number: D.get('SELECT number FROM sal_orders WHERE id=?', q.converted_order_id).number, already: true };
    if (['canceled', 'rejected'].includes(q.status)) fail(409, 'Proposta cancelada ou não aprovada');
    const r = D.tx(() => {
      const x = insert(ctx, 'order', { ...q, issue_date: today(), valid_until: null }, linesOf(q.id), { source_id: q.id });
      D.run("UPDATE sal_orders SET status='approved', converted_order_id=?, updated_at=? WHERE id=?", x.id, D.now(), q.id); return x;
    });
    LOG(ctx, req, 'convert', q.id, { pedido: [null, r.number] }); return r;
  });
}

module.exports = { register };
