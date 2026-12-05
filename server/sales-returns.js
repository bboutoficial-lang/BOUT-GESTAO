'use strict';
// PDV · Logística reversa: devolução de itens de um pedido de venda. Solicitada → em trânsito (transportadora e código
// de rastreio/postagem) → recebida (volta ao estoque se o pedido tinha baixado o estoque e a pessoa marcar) →
// finalizada (reembolso lançado em contas a pagar, ou sem reembolso). Nunca devolve mais do que foi vendido.
const D = require('./db');
const { fail, readJson, ipOf, V } = require('./http');
const { need } = require('./access');
const audit = require('./audit');

const ST = { requested: 'Solicitada', in_transit: 'Em trânsito', received: 'Recebida', finished: 'Finalizada', canceled: 'Cancelada' };
const REFUND = { none: 'Sem reembolso', pix: 'Pix', transfer: 'Transferência', cash: 'Dinheiro', credit_card: 'Estorno no cartão', credit_note: 'Vale-crédito' };
const FIN = { pix: 'pix', transfer: 'transfer', cash: 'cash', credit_card: 'credit_card' };
const today = () => new Date(Date.now() - 3 * 36e5).toISOString().slice(0, 10);
const qs = req => new URL(req.url, 'http://x').searchParams;
const LOG = (ctx, req, action, id, changes) => audit.log({ companyId: ctx.company.id, userId: ctx.user.id, action, entity: 'sal_return', entityId: id, changes, ip: ipOf(req) });
const getR = (ctx, id) => D.get('SELECT * FROM sal_returns WHERE id=? AND company_id=?', id, ctx.company.id) || fail(404, 'Devolução não encontrada');
// quanto de cada item do pedido ainda pode voltar (devoluções não canceladas já contam)
const remaining = orderId => D.all(`SELECT i.id, i.product_id, i.description, i.unit, i.qty_m, i.unit_price_cents, i.discount_cents,
    i.qty_m - COALESCE((SELECT sum(ri.qty_m) FROM sal_return_items ri JOIN sal_returns r ON r.id=ri.return_id WHERE ri.order_item_id=i.id AND r.status<>'canceled'),0) AS left_m
  FROM sal_order_items i WHERE i.order_id=? ORDER BY i.position`, orderId);

function detail(ctx, r) {
  const o = D.get('SELECT id, number, stock_applied_at, unit_id FROM sal_orders WHERE id=?', r.order_id);
  return { ...r, status_label: ST[r.status], refund_label: r.refund_method ? REFUND[r.refund_method] : null, order: o,
    customer: r.customer_id ? (D.get('SELECT name, phone FROM customers WHERE id=?', r.customer_id) || {}).name : null,
    customer_info: r.customer_id ? D.get('SELECT name, document, phone, email, street, number, complement, district, city, state, zip FROM customers WHERE id=?', r.customer_id) : null,
    items: D.all('SELECT * FROM sal_return_items WHERE return_id=?', r.id),
    entry: r.fin_entry_id ? D.get('SELECT id, amount_cents, due_date, paid_date, canceled_at FROM fin_entries WHERE id=?', r.fin_entry_id) : null };
}

function register(on) {
  on('GET', '/sales/returns', (ctx, req) => {
    need(ctx, 'pdv.sell'); const q = qs(req), w = ['r.company_id=?'], a = [ctx.company.id], status = q.get('status') || 'all', term = (q.get('q') || '').trim().slice(0, 60);
    if (status === 'open') w.push("r.status IN ('requested','in_transit','received')"); else if (status !== 'all') { w.push('r.status=?'); a.push(V.oneOf(status, Object.keys(ST), 'Situação')); }
    if (term) { if (/^\d+$/.test(term)) { w.push('(r.number=? OR o.number=?)'); a.push(Number(term), Number(term)); } else { w.push('(bout_fold(c.name) LIKE ? OR r.tracking_code LIKE ?)'); a.push(`%${D.fold(term)}%`, `%${term}%`); } }
    const rows = D.all(`SELECT r.id, r.number, r.status, r.reason, r.tracking_code, r.carrier, r.total_cents, r.refund_cents, r.refund_method, r.restocked, r.created_at, o.number AS order_number, c.name AS customer
      FROM sal_returns r JOIN sal_orders o ON o.id=r.order_id LEFT JOIN customers c ON c.id=r.customer_id WHERE ${w.join(' AND ')} ORDER BY r.created_at DESC LIMIT 300`, ...a);
    return { rows: rows.map(r => ({ ...r, status_label: ST[r.status] })), statuses: ST, refunds: REFUND };
  });
  on('GET', '/sales/returns/:id', (ctx, req, P) => { need(ctx, 'pdv.sell'); return detail(ctx, getR(ctx, P.id)); });
  // o que ainda pode voltar de um pedido (para montar a devolução)
  on('GET', '/sales/orders/:id/returnable', (ctx, req, P) => {
    need(ctx, 'pdv.sell'); const o = D.get("SELECT id, number, status, kind FROM sal_orders WHERE id=? AND company_id=?", P.id, ctx.company.id) || fail(404, 'Pedido não encontrado');
    if (o.kind !== 'order') fail(400, 'Só pedido de venda tem logística reversa');
    return { order: o, items: remaining(o.id) };
  });

  on('POST', '/sales/returns', async (ctx, req) => {
    need(ctx, 'pdv.sell'); const b = await readJson(req), cid = ctx.company.id;
    const o = D.get("SELECT * FROM sal_orders WHERE id=? AND company_id=? AND kind='order'", b.order_id || '', cid) || fail(404, 'Pedido não encontrado');
    if (o.status === 'canceled') fail(409, 'Pedido cancelado não tem devolução');
    const reason = V.str(b.reason, { name: 'Motivo da devolução', required: true, max: 300 });
    const left = new Map(remaining(o.id).map(i => [i.id, i]));
    const lines = (Array.isArray(b.items) ? b.items : []).map(x => ({ it: left.get(x.order_item_id), q: Number(x.qty_m) })).filter(x => x.q);
    if (!lines.length) fail(400, 'Informe a quantidade de ao menos um item');
    for (const l of lines) { if (!l.it) fail(400, 'Item não é deste pedido'); if (!Number.isInteger(l.q) || l.q <= 0) fail(400, 'Quantidade inválida'); if (l.q > l.it.left_m) fail(400, `${l.it.description}: só ${l.it.left_m / 1000} pode voltar`); }
    const id = D.uuid(), t = D.now();
    const out = D.tx(() => {
      const number = D.get('SELECT COALESCE(max(number),0)+1 n FROM sal_returns WHERE company_id=?', cid).n;
      let total = 0;
      const rows = lines.map(l => { const unitNet = Math.round((Math.round(l.it.qty_m * l.it.unit_price_cents / 1000) - l.it.discount_cents) * 1000 / l.it.qty_m); const v = Math.round(l.q * unitNet / 1000); total += v; return { ...l, unitNet, v }; });
      D.run(`INSERT INTO sal_returns (id, company_id, number, order_id, customer_id, reason, carrier, tracking_code, total_cents, notes, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        id, cid, number, o.id, o.customer_id, reason, V.str(b.carrier, { name: 'Transportadora', max: 120 }), V.str(b.tracking_code, { name: 'Código de rastreio', max: 60 }), total, V.str(b.notes, { name: 'Observações', max: 2000 }), ctx.user.id, t, t);
      for (const r of rows) D.run('INSERT INTO sal_return_items (id, company_id, return_id, order_item_id, product_id, description, qty_m, unit_price_cents, total_cents) VALUES (?,?,?,?,?,?,?,?,?)', D.uuid(), cid, id, r.it.id, r.it.product_id, r.it.description, r.q, r.unitNet, r.v);
      return { id, number, total_cents: total };
    });
    LOG(ctx, req, 'create', id, { pedido: [null, o.number], motivo: [null, reason], valor: [null, out.total_cents] }); return out;
  });
  on('PUT', '/sales/returns/:id/shipping', async (ctx, req, P) => {
    need(ctx, 'pdv.sell'); const r = getR(ctx, P.id), b = await readJson(req);
    if (!['requested', 'in_transit'].includes(r.status)) fail(409, 'Devolução já recebida ou encerrada');
    const carrier = V.str(b.carrier, { name: 'Transportadora', max: 120 }), code = V.str(b.tracking_code, { name: 'Código de rastreio', max: 60 });
    const sent = !!b.shipped;
    D.run(`UPDATE sal_returns SET carrier=?, tracking_code=?, status=?, shipped_at=${sent ? 'COALESCE(shipped_at, ?)' : 'shipped_at'}, updated_at=? WHERE id=?`, carrier, code, sent ? 'in_transit' : r.status, ...(sent ? [D.now()] : []), D.now(), r.id);
    LOG(ctx, req, 'shipping', r.id, audit.diff({ carrier: r.carrier, tracking_code: r.tracking_code, status: r.status }, { carrier, tracking_code: code, status: sent ? 'in_transit' : r.status })); return { ok: true };
  });
  // Recebida: confere e, se pedido, devolve ao estoque (só se o pedido tinha dado baixa)
  on('POST', '/sales/returns/:id/receive', async (ctx, req, P) => {
    need(ctx, 'pdv.manage'); const r = getR(ctx, P.id), b = await readJson(req);
    if (r.status === 'received' || r.status === 'finished') return { ok: true, already: true };
    if (r.status === 'canceled') fail(409, 'Devolução cancelada');
    const o = D.get('SELECT number, stock_applied_at, unit_id FROM sal_orders WHERE id=?', r.order_id);
    const restock = !!b.restock && !!o.stock_applied_at && ctx.modules.active.has('stock');
    if (b.restock && !o.stock_applied_at) fail(400, 'O pedido não deu baixa no estoque: não há o que devolver ao estoque');
    D.tx(() => {
      if (restock) { const St = require('./stock'); for (const i of D.all('SELECT * FROM sal_return_items WHERE return_id=?', r.id)) St.move(ctx, { product_id: i.product_id, unit_id: o.unit_id || (D.get('SELECT id FROM units WHERE company_id=? AND archived_at IS NULL ORDER BY is_primary DESC LIMIT 1', ctx.company.id) || {}).id, kind: 'return', qty_m: i.qty_m, unit_value_cents: null, ref_type: 'sal_return', ref_id: r.id, note: `Logística reversa nº ${r.number} · pedido nº ${o.number}` }); }
      D.run("UPDATE sal_returns SET status='received', restocked=?, received_at=?, updated_at=? WHERE id=?", restock ? 1 : 0, D.now(), D.now(), r.id);
    });
    LOG(ctx, req, 'receive', r.id, { estoque: [null, restock ? 'devolvido ao estoque' : 'não voltou ao estoque'] }); return { ok: true, restocked: restock };
  });
  // Finalizar: reembolso (contas a pagar) ou sem reembolso
  on('POST', '/sales/returns/:id/finish', async (ctx, req, P) => {
    need(ctx, 'pdv.manage'); const r = getR(ctx, P.id), b = await readJson(req), cid = ctx.company.id;
    if (r.status === 'finished') return { ok: true, already: true };
    if (r.status !== 'received') fail(409, 'Marque a devolução como recebida antes de finalizar');
    const method = V.oneOf(b.refund_method || 'none', Object.keys(REFUND), 'Reembolso');
    const amount = method === 'none' ? 0 : Number(b.refund_cents ?? r.total_cents);
    if (method !== 'none' && (!Number.isInteger(amount) || amount <= 0 || amount > r.total_cents)) fail(400, `Reembolso de R$ 0,01 até ${(r.total_cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}`);
    let entry = null;
    D.tx(() => {
      if (method !== 'none' && method !== 'credit_note' && ctx.modules.active.has('finance')) {
        require('./finance').ensureSetup(ctx); const o = D.get('SELECT number, unit_id FROM sal_orders WHERE id=?', r.order_id), t = D.now(); entry = D.uuid();
        D.run(`INSERT INTO fin_entries (id, company_id, unit_id, kind, description, amount_cents, due_date, competence_date, issue_date, payment_method, customer_id, document, notes, created_by, created_at, updated_at)
          VALUES (?,?,?, 'expense', ?,?,?,?,?,?,?,?,?,?,?,?)`, entry, cid, o.unit_id, `Reembolso da devolução nº ${r.number} (pedido nº ${o.number})`, amount, today(), today(), today(), FIN[method] || 'other', r.customer_id, `DEV ${r.number}`, `Logística reversa nº ${r.number} · ${r.reason}`.slice(0, 2000), ctx.user.id, t, t);
      }
      D.run("UPDATE sal_returns SET status='finished', refund_method=?, refund_cents=?, fin_entry_id=?, finished_at=?, updated_at=? WHERE id=?", method, amount, entry, D.now(), D.now(), r.id);
    });
    LOG(ctx, req, 'finish', r.id, { reembolso: [null, `${REFUND[method]}${amount ? ' ' + amount : ''}`] }); return { ok: true, fin_entry_id: entry };
  });
  on('POST', '/sales/returns/:id/cancel', async (ctx, req, P) => {
    need(ctx, 'pdv.manage'); const r = getR(ctx, P.id), b = await readJson(req);
    if (r.status === 'canceled') return { ok: true, already: true };
    if (['received', 'finished'].includes(r.status)) fail(409, 'Devolução já recebida: não pode ser cancelada');
    const reason = V.str(b.reason, { name: 'Motivo', required: true, max: 300 });
    D.run("UPDATE sal_returns SET status='canceled', cancel_reason=?, canceled_at=?, updated_at=? WHERE id=?", reason, D.now(), D.now(), r.id);
    LOG(ctx, req, 'cancel', r.id, { motivo: [null, reason] }); return { ok: true };
  });
}

module.exports = { register, REFUND };
