'use strict';
// BOUT Commerce: vendas em marketplaces e loja própria. Canais com comissão, tarifa fixa, impostos e prazo de repasse;
// anúncios ligados aos produtos do BOUT Stock (preço, frete, embalagem e publicidade por venda); pedidos com custos da
// venda e lucro real (custo médio do estoque), expedição, cancelamentos e devoluções; precificação; ranking e relatórios.
// Cadastro manual e importação por planilha. Sincronização real só com o Mercado Livre e só depois da autorização da
// conta do vendedor (OAuth oficial com o app da BOUT: ML_CLIENT_ID/ML_CLIENT_SECRET) e com a Shopee (commerce-shopee.js,
// SHOPEE_PARTNER_ID/SHOPEE_PARTNER_KEY) e com a Amazon (commerce-amazon.js, AMAZON_APP_ID/AMAZON_CLIENT_ID/AMAZON_CLIENT_SECRET).
// TikTok Shop e lojas próprias: manual/planilha — nada de sincronização simulada.
const crypto = require('crypto');
const D = require('./db');
const { fail, readJson, ipOf, send, rateLimit, V, HttpError } = require('./http');
const { can, need, companyModules } = require('./access');
const audit = require('./audit');
const Bulk = require('./bulk');
const { sealer } = require('./seal');

const SEAL = sealer('bout-commerce');
const TZ = -3 * 36e5;
const today = () => new Date(Date.now() + TZ).toISOString().slice(0, 10);
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const qs = req => new URL(req.url, 'http://x').searchParams;
const isDate = v => /^\d{4}-\d{2}-\d{2}$/.test(v || '') && !isNaN(Date.parse(v + 'T00:00:00Z')) && new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) === v;
const LOG = (ctx, req, action, entity, id, changes) => audit.log({ companyId: ctx.company.id, userId: ctx.user ? ctx.user.id : null, action, entity, entityId: id, changes, ip: req ? ipOf(req) : null });

const KINDS = { mercadolivre: 'Mercado Livre', shopee: 'Shopee', amazon: 'Amazon', tiktok: 'TikTok Shop', own: 'Loja própria', other: 'Outro canal' };
const STATUS = { pending: 'Aguardando pagamento', paid: 'Pago · a enviar', shipped: 'Enviado', delivered: 'Entregue', canceled: 'Cancelado', returned: 'Devolvido' };
const LSTATUS = { active: 'Ativo', paused: 'Pausado', closed: 'Encerrado' };
const SOLD = ['paid', 'shipped', 'delivered'];
// transições permitidas (canceled/returned são finais)
const NEXT = { pending: ['paid', 'canceled'], paid: ['shipped', 'canceled', 'returned'], shipped: ['delivered', 'returned'], delivered: ['returned'], canceled: [], returned: [] };

const money = (v, name, def = 0) => { if (v === undefined || v === null || v === '') return def; const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > 1e10) fail(400, `${name} inválido`); return n; };
const bp = (v, name, def = 0) => { if (v === undefined || v === null || v === '') return def; const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > 10000) fail(400, `${name} inválido (0 a 100%)`); return n; };
const pct = (part, total) => (total > 0 ? Math.round(part * 10000 / total) : null);   // em bp
const profitOf = o => o.items_cents + o.shipping_charged_cents - o.discount_cents - o.commission_cents - o.fees_cents - o.shipping_cost_cents - o.tax_cents - o.packaging_cents - o.ads_cents - o.cost_cents;
const revenueOf = o => o.items_cents + o.shipping_charged_cents - o.discount_cents;
const payoutOf = o => o.items_cents + o.shipping_charged_cents - o.discount_cents - o.commission_cents - o.fees_cents - o.shipping_cost_cents;
const primaryUnit = cid => (D.get('SELECT id FROM units WHERE company_id=? AND archived_at IS NULL ORDER BY is_primary DESC, name LIMIT 1', cid) || {}).id || null;

/* ---------- Mercado Livre (API oficial) ---------- */
const ML = {
  configured: () => !!(process.env.ML_CLIENT_ID && process.env.ML_CLIENT_SECRET),
  api: () => (process.env.ML_API_URL || 'https://api.mercadolibre.com').replace(/\/$/, ''),
  auth: () => (process.env.ML_AUTH_URL || 'https://auth.mercadolivre.com.br').replace(/\/$/, ''),
  redirect: () => (process.env.PUBLIC_URL || '').replace(/\/$/, '') + '/api/public/commerce/ml/callback',
  async call(path, { token, method = 'GET', form, json, body } = {}) {
    let r;
    try {
      r = await fetch(ML.api() + path, { method, headers: { accept: 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...(form ? { 'content-type': 'application/x-www-form-urlencoded' } : json ? { 'content-type': 'application/json' } : {}) },
        body: form ? new URLSearchParams(form).toString() : json ? JSON.stringify(json) : body, signal: AbortSignal.timeout(30000) });
    } catch (_) { throw new HttpError(502, 'Não foi possível falar com o Mercado Livre. Tente de novo em instantes.'); }
    let j = {}; try { j = await r.json(); } catch (_) {}
    if (!r.ok) {
      // o ML detalha o que falta (ex.: atributo obrigatório da categoria) em "cause"
      const cause = Array.isArray(j.cause) ? j.cause.map(c => c && (c.message || c.code)).filter(Boolean).slice(0, 3).join(' · ') : '';
      throw Object.assign(new HttpError(502, `Mercado Livre recusou: ${String(j.message || j.error || r.status).slice(0, 200)}${cause ? ' — ' + cause.slice(0, 300) : ''}`), { code: r.status });
    }
    return j;
  },
};
const tokensOf = ch => { const s = SEAL.dec(ch.token_enc, 'cm:' + ch.id); try { return s ? JSON.parse(s) : null; } catch (_) { return null; } };
function saveTokens(ch, t) {
  const exp = new Date(Date.now() + Math.max(60, (Number(t.expires_in) || 21600) - 300) * 1000).toISOString();
  D.run('UPDATE cm_channels SET token_enc=?, token_expires_at=?, updated_at=? WHERE id=?', SEAL.enc(JSON.stringify({ access: t.access_token, refresh: t.refresh_token }), 'cm:' + ch.id), exp, D.now(), ch.id);
}
async function accessToken(ch) {
  const t = tokensOf(ch); if (!t) throw new HttpError(409, 'A conexão com o Mercado Livre não abre mais. Conecte de novo.');
  if (ch.token_expires_at && ch.token_expires_at > new Date().toISOString()) return t.access;
  const n = await ML.call('/oauth/token', { method: 'POST', form: { grant_type: 'refresh_token', client_id: process.env.ML_CLIENT_ID, client_secret: process.env.ML_CLIENT_SECRET, refresh_token: t.refresh } });
  saveTokens(ch, { ...n, refresh_token: n.refresh_token || t.refresh });
  return n.access_token;
}
const ML_STATUS = { paid: 'paid', cancelled: 'canceled', confirmed: 'pending', payment_required: 'pending', payment_in_process: 'pending', partially_paid: 'pending', partially_refunded: 'paid' };
const c100 = v => Math.round((Number(v) || 0) * 100);

/* ---------- apoio ---------- */
function chanOf(ctx, id, { archived = false } = {}) {
  const c = D.get(`SELECT * FROM cm_channels WHERE id=? AND company_id=?${archived ? '' : ' AND archived_at IS NULL'}`, id, ctx.company.id); if (!c) fail(400, 'Canal inválido'); return c;
}
const INTEGRATED = { mercadolivre: () => ML.configured(), shopee: () => require('./commerce-shopee').configured(), amazon: () => require('./commerce-amazon').configured() };
const pubChannel = c => ({ id: c.id, kind: c.kind, kind_label: KINDS[c.kind], name: c.name, commission_bp: c.commission_bp, fixed_fee_cents: c.fixed_fee_cents, tax_bp: c.tax_bp, payout_days: c.payout_days,
  integration: INTEGRATED[c.kind] ? { available: true, configured: INTEGRATED[c.kind](), connected: !!c.token_enc, account: c.ext_account, status: c.sync_status, last_sync_at: c.last_sync_at, last_error: c.last_error } : { available: false },
  archived_at: c.archived_at });
function nextNumber(cid) { return (D.get('SELECT COALESCE(max(number),0)+1 n FROM cm_orders WHERE company_id=?', cid)).n; }
function productOf(cid, id) { const p = D.get('SELECT id, name, sku, avg_cost_cents, price_cents FROM stk_products WHERE id=? AND company_id=?', id, cid); if (!p) fail(400, 'Produto inválido'); return p; }

// Aplica a baixa no estoque (uma vez). Em sincronização/importação, falta de saldo não trava: fica "baixa pendente".
function applyStock(ctx, o, { soft = false } = {}) {
  if (o.stock_applied) return true;
  const items = D.all('SELECT * FROM cm_order_items WHERE order_id=? AND product_id IS NOT NULL', o.id);
  if (!items.length) return false;
  const unit = o.unit_id || primaryUnit(ctx.company.id); if (!unit) return false;
  // confere o saldo de todos os itens antes de mexer (evita baixa pela metade)
  const need_ = new Map(); for (const it of items) need_.set(it.product_id, (need_.get(it.product_id) || 0) + it.qty * 1000);
  for (const [pid, q] of need_) {
    const b = D.get('SELECT qty_m FROM stk_balances WHERE product_id=? AND unit_id=?', pid, unit), have = b ? b.qty_m : 0;
    if (have < q) { if (soft) return false; const p = D.get('SELECT name FROM stk_products WHERE id=?', pid); fail(409, `Saldo insuficiente de ${p.name} no estoque`); }
  }
  const S = require('./stock');
  D.tx(() => {
    for (const it of items) S.move(ctx, { product_id: it.product_id, unit_id: unit, kind: 'sale', qty_m: -it.qty * 1000, ref_type: 'commerce_order', ref_id: o.id, note: `Pedido nº ${o.number} (vendas online)` });
    D.run('UPDATE cm_orders SET stock_applied=1, unit_id=?, updated_at=? WHERE id=?', unit, D.now(), o.id);
  });
  o.stock_applied = 1; o.unit_id = unit; return true;
}
function restock(ctx, o) {
  if (!o.stock_applied) return false;
  const S = require('./stock');
  for (const it of D.all('SELECT * FROM cm_order_items WHERE order_id=? AND product_id IS NOT NULL', o.id))
    S.move(ctx, { product_id: it.product_id, unit_id: o.unit_id || primaryUnit(ctx.company.id), kind: 'return', qty_m: it.qty * 1000, unit_value_cents: it.unit_cost_cents || null, ref_type: 'commerce_order', ref_id: o.id, note: `Devolução do pedido nº ${o.number}` });
  D.run('UPDATE cm_orders SET restocked=1 WHERE id=?', o.id);
  return true;
}
// Conta a receber no BOUT Finance com o valor líquido que o canal repassa (venda − comissão, taxas e frete do vendedor)
function financeFor(ctx, o) {
  if (o.fin_entry_id || !ctx.modules.active.has('finance')) return null;
  const amount = payoutOf(o); if (amount <= 0) return null;
  const F = require('./finance'); if (ctx.user) F.ensureSetup(ctx);
  const cid = ctx.company.id, ch = D.get('SELECT * FROM cm_channels WHERE id=?', o.channel_id);
  const cat = D.get("SELECT id FROM fin_categories WHERE company_id=? AND kind='income' AND name='Vendas de produtos' AND archived_at IS NULL", cid);
  const id = D.uuid(), t = D.now();
  D.run(`INSERT INTO fin_entries (id, company_id, unit_id, kind, description, amount_cents, due_date, competence_date, category_id, document, notes, created_by, created_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, id, cid, o.unit_id, 'income', `${ch.name} · pedido nº ${o.number}`.slice(0, 200), amount, addDays(o.order_date, ch.payout_days), o.order_date, cat ? cat.id : null,
    `Commerce ${o.number}`, 'Repasse líquido do canal (gerado pelo BOUT Commerce)', ctx.user ? ctx.user.id : null, t, t);
  D.run('UPDATE cm_orders SET fin_entry_id=? WHERE id=?', id, o.id); o.fin_entry_id = id;
  return id;
}
// Muda o status com os efeitos: baixa no estoque, conta a receber, volta ao estoque e cancelamento do recebimento
function transition(ctx, o, to, { reason = null, restockItems = true, carrier, tracking, soft = false } = {}) {
  if (o.status === to) return { warnings: [] };
  if (!NEXT[o.status].includes(to)) fail(409, `Não dá para passar de "${STATUS[o.status]}" para "${STATUS[to]}"`);
  const warnings = [], t = D.now();
  if (SOLD.includes(to) && !o.stock_applied && !applyStock(ctx, o, { soft })) {
    if (D.get('SELECT 1 FROM cm_order_items WHERE order_id=? AND product_id IS NOT NULL', o.id)) warnings.push('Estoque insuficiente: a baixa ficou pendente neste pedido.');
  }
  if (SOLD.includes(to)) financeFor(ctx, o);
  if (to === 'shipped') D.run('UPDATE cm_orders SET carrier=COALESCE(?,carrier), tracking_code=COALESCE(?,tracking_code), shipped_at=? WHERE id=?', carrier || null, tracking || null, t, o.id);
  if (to === 'delivered') D.run('UPDATE cm_orders SET delivered_at=? WHERE id=?', t, o.id);
  if (to === 'canceled' || to === 'returned') {
    if (restockItems) restock(ctx, o);
    D.run('UPDATE cm_orders SET closed_at=?, close_reason=? WHERE id=?', t, reason, o.id);
    if (o.fin_entry_id) {
      const e = D.get('SELECT paid_date, canceled_at FROM fin_entries WHERE id=?', o.fin_entry_id);
      if (e && !e.paid_date && !e.canceled_at) D.run('UPDATE fin_entries SET canceled_at=?, updated_at=? WHERE id=?', t, t, o.fin_entry_id);
      else if (e && e.paid_date) warnings.push('O repasse deste pedido já foi baixado no Financeiro: registre o estorno lá.');
    }
  }
  D.run('UPDATE cm_orders SET status=?, updated_at=? WHERE id=?', to, t, o.id); o.status = to;
  return { warnings };
}

// Monta itens e custos de um pedido (manual ou importado). Padrões vêm do canal e dos anúncios; tudo pode ser ajustado.
function buildOrder(ctx, ch, rawItems, b) {
  const cid = ctx.company.id;
  if (!Array.isArray(rawItems) || !rawItems.length || rawItems.length > 50) fail(400, 'Informe de 1 a 50 itens');
  const items = rawItems.map((r, i) => {
    const qty = Number(r.qty); if (!Number.isInteger(qty) || qty < 1 || qty > 100000) fail(400, `Quantidade do item ${i + 1} inválida`);
    let listing = null, product = null;
    if (r.listing_id) { listing = D.get('SELECT * FROM cm_listings WHERE id=? AND company_id=? AND channel_id=?', r.listing_id, cid, ch.id); if (!listing) fail(400, `Anúncio do item ${i + 1} inválido`); product = productOf(cid, listing.product_id); }
    else if (r.product_id) product = productOf(cid, r.product_id);
    const price = money(r.unit_price_cents, `Preço do item ${i + 1}`, listing ? listing.price_cents : product ? product.price_cents : null);
    if (price === null) fail(400, `Informe o preço do item ${i + 1}`);
    const title = V.str(r.title, { name: 'Descrição do item', max: 200 }) || (listing ? listing.title : product ? product.name : null);
    if (!title) fail(400, `Informe o produto ou a descrição do item ${i + 1}`);
    return { listing, product, qty, unit_price_cents: price, title, sku: V.str(r.sku, { name: 'SKU', max: 60 }) || (product ? product.sku : null), unit_cost_cents: product ? product.avg_cost_cents || 0 : 0 };
  });
  const sum = f => items.reduce((s, it) => s + f(it), 0);
  const itemsCents = sum(it => it.qty * it.unit_price_cents), units = sum(it => it.qty);
  const o = {
    items_cents: itemsCents,
    shipping_charged_cents: money(b.shipping_charged_cents, 'Frete cobrado do comprador'),
    discount_cents: money(b.discount_cents, 'Desconto'),
    commission_cents: money(b.commission_cents, 'Comissão', Math.round(itemsCents * ch.commission_bp / 10000)),
    fees_cents: money(b.fees_cents, 'Tarifas', ch.fixed_fee_cents * units),
    shipping_cost_cents: money(b.shipping_cost_cents, 'Frete pago pelo vendedor', sum(it => (it.listing ? it.listing.shipping_cost_cents : 0) * it.qty)),
    tax_cents: money(b.tax_cents, 'Impostos', Math.round(itemsCents * ch.tax_bp / 10000)),
    packaging_cents: money(b.packaging_cents, 'Embalagem', sum(it => (it.listing ? it.listing.packaging_cents : 0) * it.qty)),
    ads_cents: money(b.ads_cents, 'Publicidade', sum(it => (it.listing ? it.listing.ads_cents : 0) * it.qty)),
    cost_cents: sum(it => it.qty * it.unit_cost_cents),
  };
  if (o.discount_cents > itemsCents + o.shipping_charged_cents) fail(400, 'Desconto maior que o pedido');
  return { items, o };
}
function insertOrder(ctx, ch, built, { status, order_date, customer_name, external_id = null, source = 'manual', notes = null }) {
  const cid = ctx.company.id, id = D.uuid(), t = D.now(), num = nextNumber(cid), o = built.o;
  D.run(`INSERT INTO cm_orders (id, company_id, number, channel_id, unit_id, external_id, source, customer_name, order_date, status, items_cents, shipping_charged_cents, discount_cents, commission_cents, fees_cents,
    shipping_cost_cents, tax_cents, packaging_cents, ads_cents, cost_cents, notes, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  id, cid, num, ch.id, primaryUnit(cid), external_id, source, customer_name, order_date, 'pending', o.items_cents, o.shipping_charged_cents, o.discount_cents, o.commission_cents, o.fees_cents,
  o.shipping_cost_cents, o.tax_cents, o.packaging_cents, o.ads_cents, o.cost_cents, notes, ctx.user ? ctx.user.id : null, t, t);
  for (const it of built.items) D.run('INSERT INTO cm_order_items (id, company_id, order_id, listing_id, product_id, title, sku, qty, unit_price_cents, unit_cost_cents) VALUES (?,?,?,?,?,?,?,?,?,?)',
    D.uuid(), cid, id, it.listing ? it.listing.id : null, it.product ? it.product.id : null, it.title, it.sku, it.qty, it.unit_price_cents, it.unit_cost_cents);
  return D.get('SELECT * FROM cm_orders WHERE id=?', id);
}
// Caminho de status até o destino (ex.: importar um pedido já entregue passa por pago e enviado)
const PATH = { pending: [], paid: ['paid'], shipped: ['paid', 'shipped'], delivered: ['paid', 'shipped', 'delivered'], canceled: ['canceled'], returned: ['paid', 'returned'] };
function walk(ctx, o, to, opts = {}) { const w = []; for (const s of PATH[to]) if (o.status !== s && NEXT[o.status].includes(s)) w.push(...transition(ctx, o, s, opts).warnings); return w; }

const orderOut = (o, extra = {}) => ({ ...o, status_label: STATUS[o.status], revenue_cents: revenueOf(o), payout_cents: payoutOf(o), profit_cents: profitOf(o), margin_bp: pct(profitOf(o), revenueOf(o)),
  stock_pending: SOLD.includes(o.status) && !o.stock_applied && !!D.get('SELECT 1 FROM cm_order_items WHERE order_id=? AND product_id IS NOT NULL', o.id), ...extra });

/* ---------- precificação ---------- */
// preço = (custo + tarifa fixa + frete + embalagem + publicidade) / (1 − comissão − impostos − margem desejada)
function pricing({ cost_cents, commission_bp, fixed_fee_cents, shipping_cost_cents, packaging_cents, ads_cents, tax_bp, target_margin_bp, price_cents }) {
  const fixed = cost_cents + fixed_fee_cents + shipping_cost_cents + packaging_cents + ads_cents;
  const denom = 10000 - commission_bp - tax_bp - target_margin_bp;
  const suggested = denom > 0 ? Math.ceil(fixed * 10000 / denom) : null;
  const at = p => { if (!p) return null; const commission = Math.round(p * commission_bp / 10000), tax = Math.round(p * tax_bp / 10000), profit = p - fixed - commission - tax; return { price_cents: p, commission_cents: commission, tax_cents: tax, costs_cents: fixed, profit_cents: profit, margin_bp: pct(profit, p) }; };
  return { suggested: at(suggested), current: at(price_cents || null), break_even_cents: 10000 - commission_bp - tax_bp > 0 ? Math.ceil(fixed * 10000 / (10000 - commission_bp - tax_bp)) : null,
    impossible: denom <= 0 ? 'Comissão, impostos e margem somam 100% ou mais: não existe preço que feche a conta.' : null };
}

/* ---------- relatório ---------- */
function report(ctx, from, to) {
  const cid = ctx.company.id;
  const rows = D.all('SELECT o.*, c.name channel_name, c.kind channel_kind FROM cm_orders o JOIN cm_channels c ON c.id=o.channel_id WHERE o.company_id=? AND o.order_date BETWEEN ? AND ?', cid, from, to);
  const sold = rows.filter(o => SOLD.includes(o.status));
  const tot = f => sold.reduce((s, o) => s + f(o), 0);
  const revenue = tot(revenueOf), profit = tot(profitOf);
  const byChannel = new Map();
  for (const o of rows) {
    const c = byChannel.get(o.channel_id) || { channel_id: o.channel_id, name: o.channel_name, kind: o.channel_kind, orders: 0, revenue_cents: 0, profit_cents: 0, canceled: 0, returned: 0 };
    if (SOLD.includes(o.status)) { c.orders++; c.revenue_cents += revenueOf(o); c.profit_cents += profitOf(o); }
    if (o.status === 'canceled') c.canceled++; if (o.status === 'returned') c.returned++;
    byChannel.set(o.channel_id, c);
  }
  const ids = sold.map(o => o.id);
  const prods = ids.length ? D.all(`SELECT i.product_id, COALESCE(p.name, i.title) name, COALESCE(p.sku, i.sku) sku, sum(i.qty) qty, sum(i.qty*i.unit_price_cents) revenue_cents, sum(i.qty*i.unit_cost_cents) cost_cents
      FROM cm_order_items i LEFT JOIN stk_products p ON p.id=i.product_id WHERE i.order_id IN (${ids.map(() => '?').join(',')}) GROUP BY COALESCE(i.product_id, i.title)`, ...ids) : [];
  // custos do pedido (comissão, taxas, fretes, impostos, embalagem, publicidade) rateados pelos itens proporcionalmente ao valor
  const share = new Map();
  for (const o of sold) {
    const its = D.all('SELECT product_id, title, qty, unit_price_cents FROM cm_order_items WHERE order_id=?', o.id), base = its.reduce((s, i) => s + i.qty * i.unit_price_cents, 0) || 1;
    const extra = o.commission_cents + o.fees_cents + o.shipping_cost_cents + o.tax_cents + o.packaging_cents + o.ads_cents + o.discount_cents - o.shipping_charged_cents;
    for (const i of its) { const k = i.product_id || i.title; share.set(k, (share.get(k) || 0) + Math.round(extra * i.qty * i.unit_price_cents / base)); }
  }
  const ranking = prods.map(p => { const pr = p.revenue_cents - p.cost_cents - (share.get(p.product_id || p.name) || 0); return { product_id: p.product_id, name: p.name, sku: p.sku, qty: p.qty, revenue_cents: p.revenue_cents, profit_cents: pr, margin_bp: pct(pr, p.revenue_cents) }; })
    .sort((a, b) => b.revenue_cents - a.revenue_cents);
  const closed = rows.filter(o => o.status === 'canceled' || o.status === 'returned');
  return {
    from, to, orders: sold.length, revenue_cents: revenue, profit_cents: profit, margin_bp: pct(profit, revenue), ticket_cents: sold.length ? Math.round(revenue / sold.length) : 0,
    costs: { cost_cents: tot(o => o.cost_cents), commission_cents: tot(o => o.commission_cents), fees_cents: tot(o => o.fees_cents), shipping_cost_cents: tot(o => o.shipping_cost_cents), tax_cents: tot(o => o.tax_cents), packaging_cents: tot(o => o.packaging_cents), ads_cents: tot(o => o.ads_cents) },
    canceled: rows.filter(o => o.status === 'canceled').length, returned: rows.filter(o => o.status === 'returned').length, lost_cents: closed.reduce((s, o) => s + revenueOf(o), 0),
    cancel_rate_bp: pct(closed.length, rows.filter(o => o.status !== 'pending').length),
    by_channel: [...byChannel.values()].map(c => ({ ...c, kind_label: KINDS[c.kind], margin_bp: pct(c.profit_cents, c.revenue_cents) })).sort((a, b) => b.revenue_cents - a.revenue_cents),
    ranking: ranking.slice(0, 50), worst_margin: ranking.filter(r => r.margin_bp !== null).sort((a, b) => a.margin_bp - b.margin_bp).slice(0, 5),
  };
}
function summary(ctx) {
  const cid = ctx.company.id, d = today(), m = d.slice(0, 8) + '01';
  const r = report(ctx, m, d);
  return { today: D.get("SELECT count(*) n FROM cm_orders WHERE company_id=? AND order_date=? AND status NOT IN ('canceled')", cid, d).n,
    to_ship: D.get("SELECT count(*) n FROM cm_orders WHERE company_id=? AND status='paid'", cid).n,
    pending_payment: D.get("SELECT count(*) n FROM cm_orders WHERE company_id=? AND status='pending'", cid).n,
    stock_pending: D.get(`SELECT count(*) n FROM cm_orders o WHERE o.company_id=? AND o.status IN ('paid','shipped','delivered') AND o.stock_applied=0 AND EXISTS (SELECT 1 FROM cm_order_items i WHERE i.order_id=o.id AND i.product_id IS NOT NULL)`, cid).n,
    month: { orders: r.orders, revenue_cents: r.revenue_cents, profit_cents: r.profit_cents, margin_bp: r.margin_bp } };
}

/* ---------- sincronização Mercado Livre ---------- */
async function syncML(ctx, ch) {
  if (!ML.configured()) fail(409, 'A integração com o Mercado Livre ainda não foi configurada pela BOUT.');
  if (!ch.token_enc || !ch.ext_user_id) fail(409, 'Conecte a conta do Mercado Livre primeiro.');
  const cid = ctx.company.id, startedAt = new Date().toISOString();
  const since = ch.last_sync_at ? new Date(Date.parse(ch.last_sync_at) - 864e5).toISOString() : new Date(Date.now() - 30 * 864e5).toISOString();
  let created = 0, updated = 0, warnings = 0, stock = { pushed: 0, errors: 0 };
  try {
    const token = await accessToken(ch);
    const fresh = D.get('SELECT * FROM cm_channels WHERE id=?', ch.id);
    for (let page = 0; page < 6; page++) {
      const r = await ML.call(`/orders/search?seller=${encodeURIComponent(fresh.ext_user_id)}&order.date_last_updated.from=${encodeURIComponent(since)}&sort=date_desc&limit=50&offset=${page * 50}`, { token });
      const list = Array.isArray(r.results) ? r.results : [];
      for (const mo of list) {
        const st = ML_STATUS[mo.status]; if (!st || !mo.id) continue;
        const ext = String(mo.id).slice(0, 60);
        const existing = D.get('SELECT * FROM cm_orders WHERE company_id=? AND channel_id=? AND external_id=?', cid, ch.id, ext);
        D.tx(() => {
          if (existing) {
            if (existing.status === st || !NEXT[existing.status].includes(st)) return;
            warnings += transition(ctx, existing, st, { soft: true, reason: st === 'canceled' ? 'Cancelado no Mercado Livre' : null }).warnings.length; updated++;
            return;
          }
          const items = (mo.order_items || []).map(oi => {
            const it = oi.item || {}, sku = it.seller_sku ? String(it.seller_sku).slice(0, 60) : null;
            const listing = it.id ? D.get('SELECT id, product_id FROM cm_listings WHERE company_id=? AND channel_id=? AND external_id=? AND archived_at IS NULL', cid, ch.id, String(it.id)) : null;
            const prod = !listing && sku ? D.get('SELECT id FROM stk_products WHERE company_id=? AND sku=? AND archived_at IS NULL', cid, sku) : null;
            return { listing_id: listing ? listing.id : null, product_id: listing ? null : prod ? prod.id : null, title: String(it.title || 'Item do Mercado Livre').slice(0, 200), sku, qty: Math.max(1, Number(oi.quantity) || 1), unit_price_cents: c100(oi.unit_price), _fee: c100(oi.sale_fee) * Math.max(1, Number(oi.quantity) || 1) };
          });
          if (!items.length) return;
          const commission = items.reduce((s, i) => s + i._fee, 0);
          const built = buildOrder(ctx, fresh, items, { commission_cents: commission, fees_cents: 0 });
          const o = insertOrder(ctx, fresh, built, { status: 'pending', order_date: new Date(Date.parse(mo.date_created || Date.now()) + TZ).toISOString().slice(0, 10), customer_name: mo.buyer && mo.buyer.nickname ? String(mo.buyer.nickname).slice(0, 160) : null, external_id: ext, source: 'mercadolivre' });
          warnings += walk(ctx, o, st, { soft: true, reason: st === 'canceled' ? 'Cancelado no Mercado Livre' : null }).length; created++;
        });
      }
      if (list.length < 50) break;
    }
    // depois dos pedidos (que baixam o estoque), envia o saldo dos anúncios com estoque automático
    stock = await require('./commerce-ml').pushStock(ctx, fresh, token);
    D.run("UPDATE cm_channels SET sync_status='connected', last_sync_at=?, last_error=NULL, updated_at=? WHERE id=?", startedAt, D.now(), ch.id);
  } catch (e) {
    D.run("UPDATE cm_channels SET sync_status='error', last_error=?, updated_at=? WHERE id=?", String(e.message).slice(0, 300), D.now(), ch.id);
    throw e;
  }
  return { created, updated, warnings, stock_pushed: stock.pushed, stock_errors: stock.errors };
}
// Rotina automática (jobs.js): sincroniza contas conectadas de empresas com o módulo ativo
async function syncAll() {
  const sp = (await require('./commerce-shopee').syncAll()) + ' · ' + (await require('./commerce-amazon').syncAll());
  if (!ML.configured()) return 'Mercado Livre não configurado · ' + sp;
  let n = 0;
  for (const ch of D.all("SELECT * FROM cm_channels WHERE kind='mercadolivre' AND token_enc IS NOT NULL AND archived_at IS NULL")) {
    const mods = companyModules(ch.company_id); if (!mods.active.has('commerce')) continue;
    try { await syncML({ company: { id: ch.company_id }, user: null, modules: mods }, ch); n++; } catch (e) { console.error('[commerce] sync', ch.id, e.message); }
  }
  return `${n} conta(s) do Mercado Livre sincronizada(s) · ${sp}`;
}

// Retorno do Mercado Livre depois que o vendedor autoriza (rota pública, validada pelo "state")
async function publicApi(req, res, p) {
  if (p === '/api/public/commerce/shopee/callback' && req.method === 'GET') return require('./commerce-shopee').callback(req, res);
  if (p === '/api/public/commerce/amazon/callback' && req.method === 'GET') return require('./commerce-amazon').callback(req, res);
  if (p !== '/api/public/commerce/ml/callback' || req.method !== 'GET') return send(res, 404, { erro: 'Não encontrado' });
  rateLimit('cmml:' + ipOf(req), 30, 6e4);
  const q = qs(req), back = (k, v) => { res.writeHead(302, { location: `/entrar#/vendas-online?aba=canais&${k}=${encodeURIComponent(v)}` }); res.end(); };
  const st = q.get('state') && D.get('SELECT * FROM cm_oauth_states WHERE state=?', String(q.get('state')));
  if (st) D.run('DELETE FROM cm_oauth_states WHERE state=?', st.state);
  if (!st || st.expires_at < new Date().toISOString()) return back('erro', 'Sessão expirada. Clique em Conectar de novo.');
  if (!q.get('code')) return back('erro', q.get('error_description') || 'O Mercado Livre não autorizou a conexão.');
  const ch = D.get('SELECT * FROM cm_channels WHERE id=? AND company_id=? AND archived_at IS NULL', st.channel_id, st.company_id);
  if (!ch) return back('erro', 'Canal não encontrado.');
  try {
    const t = await ML.call('/oauth/token', { method: 'POST', form: { grant_type: 'authorization_code', client_id: process.env.ML_CLIENT_ID, client_secret: process.env.ML_CLIENT_SECRET, code: q.get('code'), redirect_uri: ML.redirect() } });
    const me = await ML.call('/users/me', { token: t.access_token });
    const uid = String(me.id || t.user_id || '');
    if (!uid) throw new Error('O Mercado Livre não informou a conta.');
    const other = D.get("SELECT company_id FROM cm_channels WHERE kind='mercadolivre' AND ext_user_id=? AND archived_at IS NULL AND id<>?", uid, ch.id);
    if (other) return back('erro', 'Essa conta do Mercado Livre já está conectada em outra empresa ou canal.');
    D.run("UPDATE cm_channels SET ext_user_id=?, ext_account=?, sync_status='connected', last_error=NULL, updated_at=? WHERE id=?", uid, String(me.nickname || uid).slice(0, 80), D.now(), ch.id);
    saveTokens(ch, t);
    audit.log({ companyId: st.company_id, userId: st.user_id, action: 'commerce.ml_connect', entity: 'cm_channel', entityId: ch.id, changes: { account: me.nickname || uid }, ip: ipOf(req) });
    return back('ok', 'ml');
  } catch (e) { return back('erro', e.message); }
}

/* ---------- rotas ---------- */
function register(on) {
  require('./commerce-ml').register(on, { ML, accessToken, chanOf, LOG });
  const internals = { tokensOf, saveTokens, chanOf, LOG, NEXT, transition, buildOrder, insertOrder, walk };
  require('./commerce-shopee').register(on, internals);
  require('./commerce-amazon').register(on, internals);
  on('GET', '/commerce/setup', ctx => {
    need(ctx, 'commerce.view'); const cid = ctx.company.id;
    return { kinds: KINDS, status: STATUS, listing_status: LSTATUS, ml_configured: ML.configured(), shopee_configured: require('./commerce-shopee').configured(), amazon_configured: require('./commerce-amazon').configured(), finance: ctx.modules.active.has('finance'),
      channels: D.all('SELECT * FROM cm_channels WHERE company_id=? ORDER BY archived_at IS NOT NULL, name', cid).map(pubChannel),
      can: { manage: can(ctx, 'commerce.manage'), settings: can(ctx, 'commerce.settings') } };
  });

  /* canais */
  const readChannel = b => ({ kind: V.oneOf(b.kind, Object.keys(KINDS), 'Tipo de canal'), name: V.str(b.name, { name: 'Nome', max: 80, required: true }),
    commission_bp: bp(b.commission_bp, 'Comissão'), fixed_fee_cents: money(b.fixed_fee_cents, 'Tarifa fixa'), tax_bp: bp(b.tax_bp, 'Impostos'),
    payout_days: (() => { const n = Number(b.payout_days ?? 0); if (!Number.isInteger(n) || n < 0 || n > 120) fail(400, 'Prazo de repasse inválido (0 a 120 dias)'); return n; })() });
  on('POST', '/commerce/channels', async (ctx, req) => {
    need(ctx, 'commerce.settings'); const c = readChannel(await readJson(req)), id = D.uuid(), t = D.now();
    D.run('INSERT INTO cm_channels (id, company_id, kind, name, commission_bp, fixed_fee_cents, tax_bp, payout_days, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)', id, ctx.company.id, c.kind, c.name, c.commission_bp, c.fixed_fee_cents, c.tax_bp, c.payout_days, t, t);
    LOG(ctx, req, 'commerce.channel_create', 'cm_channel', id, c); return { id };
  });
  on('PUT', '/commerce/channels/:id', async (ctx, req, P) => {
    need(ctx, 'commerce.settings'); const ch = chanOf(ctx, P.id, { archived: true }), b = await readJson(req);
    if (b.archived !== undefined) {
      const a = !!b.archived;
      if (a && ch.token_enc) fail(409, `Desconecte a integração (${KINDS[ch.kind]}) antes de arquivar este canal`);
      D.run('UPDATE cm_channels SET archived_at=?, updated_at=? WHERE id=?', a ? D.now() : null, D.now(), ch.id); LOG(ctx, req, a ? 'commerce.channel_archive' : 'commerce.channel_restore', 'cm_channel', ch.id); return { ok: true };
    }
    const c = readChannel({ ...b, kind: ch.kind });
    D.run('UPDATE cm_channels SET name=?, commission_bp=?, fixed_fee_cents=?, tax_bp=?, payout_days=?, updated_at=? WHERE id=?', c.name, c.commission_bp, c.fixed_fee_cents, c.tax_bp, c.payout_days, D.now(), ch.id);
    LOG(ctx, req, 'commerce.channel_update', 'cm_channel', ch.id, c); return { ok: true };
  });
  on('POST', '/commerce/channels/:id/ml/connect', (ctx, req, P) => {
    need(ctx, 'commerce.settings'); const ch = chanOf(ctx, P.id);
    if (ch.kind !== 'mercadolivre') fail(400, 'Só canais do Mercado Livre têm conexão automática por enquanto');
    if (!ML.configured()) fail(409, 'A integração com o Mercado Livre ainda não foi configurada pela BOUT. Enquanto isso, lance os pedidos à mão ou importe a planilha.');
    D.run('DELETE FROM cm_oauth_states WHERE expires_at < ?', new Date().toISOString());
    const state = crypto.randomBytes(24).toString('base64url');
    D.run('INSERT INTO cm_oauth_states (state, company_id, channel_id, user_id, expires_at) VALUES (?,?,?,?,?)', state, ctx.company.id, ch.id, ctx.user.id, new Date(Date.now() + 15 * 6e4).toISOString());
    return { url: `${ML.auth()}/authorization?${new URLSearchParams({ response_type: 'code', client_id: process.env.ML_CLIENT_ID, redirect_uri: ML.redirect(), state })}` };
  });
  on('POST', '/commerce/channels/:id/ml/sync', async (ctx, req, P) => {
    need(ctx, 'commerce.manage'); rateLimit('cmsync:' + ctx.company.id, 6, 6e4);
    const ch = chanOf(ctx, P.id); if (ch.kind !== 'mercadolivre') fail(400, 'Canal sem sincronização');
    const r = await syncML(ctx, ch); LOG(ctx, req, 'commerce.ml_sync', 'cm_channel', ch.id, r); return r;
  });
  on('POST', '/commerce/channels/:id/ml/disconnect', async (ctx, req, P) => {
    need(ctx, 'commerce.settings'); const ch = chanOf(ctx, P.id);
    D.run("UPDATE cm_channels SET ext_user_id=NULL, ext_account=NULL, token_enc=NULL, token_expires_at=NULL, sync_status='none', last_error=NULL, updated_at=? WHERE id=?", D.now(), ch.id);
    LOG(ctx, req, 'commerce.ml_disconnect', 'cm_channel', ch.id); return { ok: true };
  });

  /* anúncios */
  const listingSql = `SELECT l.*, c.name channel_name, c.kind channel_kind, c.commission_bp, c.fixed_fee_cents, c.tax_bp, p.name product_name, p.sku, p.avg_cost_cents
    FROM cm_listings l JOIN cm_channels c ON c.id=l.channel_id JOIN stk_products p ON p.id=l.product_id WHERE l.company_id=?`;
  const listingOut = l => { const pr = pricing({ cost_cents: l.avg_cost_cents || 0, commission_bp: l.commission_bp, fixed_fee_cents: l.fixed_fee_cents, shipping_cost_cents: l.shipping_cost_cents, packaging_cents: l.packaging_cents, ads_cents: l.ads_cents, tax_bp: l.tax_bp, target_margin_bp: 0, price_cents: l.price_cents }).current;
    return { ...l, status_label: LSTATUS[l.status], profit_cents: pr.profit_cents, margin_bp: pr.margin_bp }; };
  on('GET', '/commerce/listings', (ctx, req) => {
    need(ctx, 'commerce.view'); const q = qs(req), args = [ctx.company.id]; let w = q.get('archived') === '1' ? ' AND l.archived_at IS NOT NULL' : ' AND l.archived_at IS NULL';
    if (q.get('channel')) { w += ' AND l.channel_id=?'; args.push(q.get('channel')); }
    const s = (q.get('q') || '').trim().slice(0, 60); if (s) { w += ' AND (l.title LIKE ? OR p.sku LIKE ? OR l.external_id=?)'; args.push(`%${s}%`, `%${s}%`, s); }
    return { rows: D.all(listingSql + w + ' ORDER BY l.title LIMIT 300', ...args).map(listingOut) };
  });
  const readListing = (ctx, b) => {
    const ch = chanOf(ctx, b.channel_id); const prod = productOf(ctx.company.id, b.product_id);
    return { channel_id: ch.id, product_id: prod.id, title: V.str(b.title, { name: 'Título', max: 160 }) || prod.name, external_id: V.str(b.external_id, { name: 'Código do anúncio', max: 60 }),
      price_cents: (() => { const n = money(b.price_cents, 'Preço', null); if (!n) fail(400, 'Informe o preço do anúncio'); return n; })(),
      shipping_cost_cents: money(b.shipping_cost_cents, 'Frete'), packaging_cents: money(b.packaging_cents, 'Embalagem'), ads_cents: money(b.ads_cents, 'Publicidade'), status: V.oneOf(b.status, Object.keys(LSTATUS), 'Situação', 'active'), sync_stock: V.bool(b.sync_stock) || 0 };
  };
  on('POST', '/commerce/listings', async (ctx, req) => {
    need(ctx, 'commerce.manage'); const l = readListing(ctx, await readJson(req)), id = D.uuid(), t = D.now();
    D.run('INSERT INTO cm_listings (id, company_id, channel_id, product_id, title, external_id, price_cents, shipping_cost_cents, packaging_cents, ads_cents, status, sync_stock, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      id, ctx.company.id, l.channel_id, l.product_id, l.title, l.external_id, l.price_cents, l.shipping_cost_cents, l.packaging_cents, l.ads_cents, l.status, l.sync_stock, t, t);
    LOG(ctx, req, 'commerce.listing_create', 'cm_listing', id, l); return { id };
  });
  on('PUT', '/commerce/listings/:id', async (ctx, req, P) => {
    need(ctx, 'commerce.manage'); const cur = D.get('SELECT * FROM cm_listings WHERE id=? AND company_id=?', P.id, ctx.company.id); if (!cur) fail(404, 'Anúncio não encontrado');
    const b = await readJson(req);
    if (b.archived !== undefined) { D.run('UPDATE cm_listings SET archived_at=?, updated_at=? WHERE id=?', b.archived ? D.now() : null, D.now(), cur.id); LOG(ctx, req, b.archived ? 'commerce.listing_archive' : 'commerce.listing_restore', 'cm_listing', cur.id); return { ok: true }; }
    const l = readListing(ctx, { ...cur, ...b });
    // trocar o código do anúncio zera o controle do último estoque enviado
    D.run('UPDATE cm_listings SET channel_id=?, product_id=?, title=?, external_id=?, price_cents=?, shipping_cost_cents=?, packaging_cents=?, ads_cents=?, status=?, sync_stock=?, pushed_qty=CASE WHEN external_id IS ? THEN pushed_qty ELSE NULL END, updated_at=? WHERE id=?',
      l.channel_id, l.product_id, l.title, l.external_id, l.price_cents, l.shipping_cost_cents, l.packaging_cents, l.ads_cents, l.status, l.sync_stock, l.external_id, D.now(), cur.id);
    LOG(ctx, req, 'commerce.listing_update', 'cm_listing', cur.id, l); return { ok: true };
  });

  /* pedidos */
  on('GET', '/commerce/orders', (ctx, req) => {
    need(ctx, 'commerce.view'); const q = qs(req), args = [ctx.company.id]; let w = '';
    const st = q.get('status');
    if (st === 'open') w += " AND o.status IN ('pending','paid')"; else if (STATUS[st]) { w += ' AND o.status=?'; args.push(st); }
    if (q.get('channel')) { w += ' AND o.channel_id=?'; args.push(q.get('channel')); }
    if (isDate(q.get('from'))) { w += ' AND o.order_date>=?'; args.push(q.get('from')); }
    if (isDate(q.get('to'))) { w += ' AND o.order_date<=?'; args.push(q.get('to')); }
    const s = (q.get('q') || '').trim().slice(0, 60);
    if (s) { w += ' AND (o.customer_name LIKE ? OR o.external_id=? OR o.tracking_code=? OR CAST(o.number AS TEXT)=? OR EXISTS (SELECT 1 FROM cm_order_items i WHERE i.order_id=o.id AND (i.title LIKE ? OR i.sku=?)))'; args.push(`%${s}%`, s, s, s, `%${s}%`, s); }
    const page = Math.max(1, Number(q.get('page')) || 1), size = 50;
    const total = D.get(`SELECT count(*) n FROM cm_orders o WHERE o.company_id=?${w}`, ...args).n;
    const rows = D.all(`SELECT o.*, c.name channel_name, c.kind channel_kind, (SELECT group_concat(i.qty || '× ' || i.title, ' · ') FROM cm_order_items i WHERE i.order_id=o.id) items_text
      FROM cm_orders o JOIN cm_channels c ON c.id=o.channel_id WHERE o.company_id=?${w} ORDER BY o.order_date DESC, o.number DESC LIMIT ? OFFSET ?`, ...args, size, (page - 1) * size);
    return { rows: rows.map(o => orderOut(o)), total, page, pages: Math.max(1, Math.ceil(total / size)) };
  });
  on('GET', '/commerce/orders/:id', (ctx, req, P) => {
    need(ctx, 'commerce.view');
    const o = D.get('SELECT o.*, c.name channel_name, c.kind channel_kind FROM cm_orders o JOIN cm_channels c ON c.id=o.channel_id WHERE o.id=? AND o.company_id=?', P.id, ctx.company.id); if (!o) fail(404, 'Pedido não encontrado');
    const fin = o.fin_entry_id ? D.get('SELECT id, amount_cents, due_date, paid_date, canceled_at FROM fin_entries WHERE id=?', o.fin_entry_id) : null;
    return orderOut(o, { items: D.all('SELECT * FROM cm_order_items WHERE order_id=?', o.id), finance: fin, next: NEXT[o.status].map(s => ({ key: s, label: STATUS[s] })) });
  });
  on('POST', '/commerce/orders', async (ctx, req) => {
    need(ctx, 'commerce.manage'); const b = await readJson(req), ch = chanOf(ctx, b.channel_id);
    const status = V.oneOf(b.status, ['pending', 'paid', 'shipped', 'delivered'], 'Situação', 'paid');
    const order_date = V.date(b.order_date, 'Data do pedido') || today(); if (order_date > today()) fail(400, 'A data do pedido não pode ser no futuro');
    const external_id = V.str(b.external_id, { name: 'Número no canal', max: 60 });
    if (external_id && D.get('SELECT 1 FROM cm_orders WHERE company_id=? AND channel_id=? AND external_id=?', ctx.company.id, ch.id, external_id)) fail(409, 'Já existe um pedido com esse número neste canal');
    const built = buildOrder(ctx, ch, b.items, b);
    let o, warnings;
    D.tx(() => {
      o = insertOrder(ctx, ch, built, { status, order_date, customer_name: V.str(b.customer_name, { name: 'Cliente', max: 160 }), external_id, notes: V.str(b.notes, { name: 'Observações', max: 2000 }) });
      warnings = walk(ctx, o, status, { carrier: V.str(b.carrier, { name: 'Transportadora', max: 60 }), tracking: V.str(b.tracking_code, { name: 'Rastreio', max: 60 }) });
    });
    LOG(ctx, req, 'commerce.order_create', 'cm_order', o.id, { number: o.number, status }); return { id: o.id, number: o.number, warnings };
  });
  // Ajuste dos custos da venda (frete real, taxas, publicidade…) — itens não mudam depois de lançados
  on('PUT', '/commerce/orders/:id', async (ctx, req, P) => {
    need(ctx, 'commerce.manage'); const o = D.get('SELECT * FROM cm_orders WHERE id=? AND company_id=?', P.id, ctx.company.id); if (!o) fail(404, 'Pedido não encontrado');
    const b = await readJson(req), f = {};
    for (const [k, n] of [['shipping_charged_cents', 'Frete cobrado'], ['discount_cents', 'Desconto'], ['commission_cents', 'Comissão'], ['fees_cents', 'Tarifas'], ['shipping_cost_cents', 'Frete pago'], ['tax_cents', 'Impostos'], ['packaging_cents', 'Embalagem'], ['ads_cents', 'Publicidade']])
      f[k] = money(b[k], n, o[k]);
    const notes = b.notes !== undefined ? V.str(b.notes, { name: 'Observações', max: 2000 }) : o.notes, customer = b.customer_name !== undefined ? V.str(b.customer_name, { name: 'Cliente', max: 160 }) : o.customer_name;
    const carrier = b.carrier !== undefined ? V.str(b.carrier, { name: 'Transportadora', max: 60 }) : o.carrier, tracking = b.tracking_code !== undefined ? V.str(b.tracking_code, { name: 'Rastreio', max: 60 }) : o.tracking_code;
    D.run(`UPDATE cm_orders SET ${Object.keys(f).map(k => k + '=?').join(', ')}, notes=?, customer_name=?, carrier=?, tracking_code=?, updated_at=? WHERE id=?`, ...Object.values(f), notes, customer, carrier, tracking, D.now(), o.id);
    const fin = o.fin_entry_id && D.get('SELECT paid_date, canceled_at FROM fin_entries WHERE id=?', o.fin_entry_id), n = { ...o, ...f }, warnings = [];
    if (fin && !fin.paid_date && !fin.canceled_at && payoutOf(n) > 0) D.run('UPDATE fin_entries SET amount_cents=?, updated_at=? WHERE id=?', payoutOf(n), D.now(), o.fin_entry_id);
    else if (fin && fin.paid_date && payoutOf(n) !== payoutOf(o)) warnings.push('O repasse já foi baixado no Financeiro com o valor anterior.');
    LOG(ctx, req, 'commerce.order_update', 'cm_order', o.id, f); return { ok: true, warnings };
  });
  // Ações em massa nos pedidos: avançar a situação (pago, enviado, entregue). Cancelar e devolver pedem motivo, um a um.
  on('POST', '/commerce/orders/bulk', async (ctx, req) => {
    need(ctx, 'commerce.manage');
    const b = await readJson(req), list = Bulk.ids(b.ids), cid = ctx.company.id;
    const to = V.oneOf(b.status, ['paid', 'shipped', 'delivered'], 'Situação');
    const warn = [];
    const r = D.tx(() => Bulk.each(list, id => {
      const o = D.get('SELECT * FROM cm_orders WHERE id=? AND company_id=?', id, cid);
      if (!o) return 'Pedido não encontrado';
      if (o.status === to) return 'Já está nessa situação';
      if (!NEXT[o.status].includes(to)) return `Não passa de "${STATUS[o.status]}" para "${STATUS[to]}"`;
      const x = transition(ctx, o, to, { soft: true });
      if (x.warnings && x.warnings.length) warn.push(o.number);
      LOG(ctx, req, 'commerce.order_status', 'cm_order', o.id, { to, bulk: true });
      return true;
    }));
    return { ...r, stock_pending: warn };
  });
  on('POST', '/commerce/orders/:id/status', async (ctx, req, P) => {
    need(ctx, 'commerce.manage'); const o = D.get('SELECT * FROM cm_orders WHERE id=? AND company_id=?', P.id, ctx.company.id); if (!o) fail(404, 'Pedido não encontrado');
    const b = await readJson(req), to = V.oneOf(b.status, Object.keys(STATUS), 'Situação');
    const reason = V.str(b.reason, { name: 'Motivo', max: 300 });
    if ((to === 'canceled' || to === 'returned') && !reason) fail(400, 'Informe o motivo');
    let r; D.tx(() => { r = transition(ctx, o, to, { reason, restockItems: b.restock !== false, carrier: V.str(b.carrier, { name: 'Transportadora', max: 60 }), tracking: V.str(b.tracking_code, { name: 'Rastreio', max: 60 }) }); });
    LOG(ctx, req, 'commerce.order_status', 'cm_order', o.id, { to, reason }); return { ok: true, warnings: r.warnings };
  });
  on('POST', '/commerce/orders/:id/stock', (ctx, req, P) => {
    need(ctx, 'commerce.manage'); const o = D.get('SELECT * FROM cm_orders WHERE id=? AND company_id=?', P.id, ctx.company.id); if (!o) fail(404, 'Pedido não encontrado');
    if (!SOLD.includes(o.status)) fail(409, 'Só pedidos pagos, enviados ou entregues baixam o estoque');
    if (o.stock_applied) fail(409, 'A baixa deste pedido já foi feita');
    if (!applyStock(ctx, o)) fail(409, 'Este pedido não tem itens ligados a produtos do estoque');
    LOG(ctx, req, 'commerce.order_stock', 'cm_order', o.id); return { ok: true };
  });
  // Liga um item (vindo do Mercado Livre ou da planilha) a um produto do estoque
  on('PUT', '/commerce/orders/:id/items/:item', async (ctx, req, P) => {
    need(ctx, 'commerce.manage'); const o = D.get('SELECT * FROM cm_orders WHERE id=? AND company_id=?', P.id, ctx.company.id); if (!o) fail(404, 'Pedido não encontrado');
    if (o.stock_applied) fail(409, 'O estoque deste pedido já foi baixado; o item não pode mais mudar');
    const it = D.get('SELECT * FROM cm_order_items WHERE id=? AND order_id=?', P.item, o.id); if (!it) fail(404, 'Item não encontrado');
    const prod = productOf(ctx.company.id, (await readJson(req)).product_id);
    D.run('UPDATE cm_order_items SET product_id=?, unit_cost_cents=? WHERE id=?', prod.id, prod.avg_cost_cents || 0, it.id);
    D.run('UPDATE cm_orders SET cost_cents=(SELECT COALESCE(sum(qty*unit_cost_cents),0) FROM cm_order_items WHERE order_id=?), updated_at=? WHERE id=?', o.id, D.now(), o.id);
    LOG(ctx, req, 'commerce.order_item_link', 'cm_order', o.id, { item: it.id, product: prod.id }); return { ok: true };
  });

  /* importação por planilha (linhas já lidas no navegador) */
  const IMPORT_STATUS = { pendente: 'pending', aguardando: 'pending', pago: 'paid', aprovado: 'paid', enviado: 'shipped', entregue: 'delivered', cancelado: 'canceled', devolvido: 'returned' };
  on('POST', '/commerce/import', async (ctx, req) => {
    need(ctx, 'commerce.manage'); const b = await readJson(req, 3e6), ch = chanOf(ctx, b.channel_id), cid = ctx.company.id;
    if (!Array.isArray(b.rows) || !b.rows.length) fail(400, 'A planilha está vazia'); if (b.rows.length > 2000) fail(400, 'Importe no máximo 2.000 linhas por vez');
    const groups = new Map(), errors = [];
    b.rows.forEach((r, i) => {
      const ext = String(r.pedido ?? '').trim().slice(0, 60); if (!ext) return errors.push({ line: i + 2, error: 'Sem número do pedido' });
      if (!groups.has(ext)) groups.set(ext, { line: i + 2, rows: [] }); groups.get(ext).rows.push(r);
    });
    let created = 0, skipped = 0, warnings = 0;
    for (const [ext, g] of groups) {
      if (D.get('SELECT 1 FROM cm_orders WHERE company_id=? AND channel_id=? AND external_id=?', cid, ch.id, ext)) { skipped++; continue; }
      try {
        const f = g.rows[0], st = IMPORT_STATUS[String(f.status || 'pago').trim().toLowerCase()];
        if (!st) throw Object.assign(new Error(`Situação "${f.status}" desconhecida`), { status: 400 });
        const date = /^\d{2}\/\d{2}\/\d{4}$/.test(String(f.data || '').trim()) ? String(f.data).trim().split('/').reverse().join('-') : String(f.data || '').trim();
        if (!isDate(date) || date > today()) throw Object.assign(new Error('Data inválida (use dd/mm/aaaa)'), { status: 400 });
        const items = g.rows.map(r => {
          const sku = String(r.sku ?? '').trim().slice(0, 60);
          const listing = sku ? D.get('SELECT id FROM cm_listings WHERE company_id=? AND channel_id=? AND external_id=? AND archived_at IS NULL', cid, ch.id, sku) : null;
          const prod = !listing && sku ? D.get('SELECT id FROM stk_products WHERE company_id=? AND sku=? AND archived_at IS NULL', cid, sku) : null;
          return { listing_id: listing ? listing.id : null, product_id: prod ? prod.id : null, sku: sku || null, title: String(r.produto || sku || 'Item').slice(0, 200), qty: Number(r.quantidade || 1), unit_price_cents: r.preco_cents };
        });
        const sumOpt = k => g.rows.some(r => r[k] !== undefined && r[k] !== null && r[k] !== '') ? g.rows.reduce((s, r) => s + money(r[k], k, 0), 0) : undefined;
        D.tx(() => {
          const built = buildOrder(ctx, ch, items, { shipping_charged_cents: sumOpt('frete_cobrado_cents'), commission_cents: sumOpt('comissao_cents'), fees_cents: sumOpt('taxas_cents'), shipping_cost_cents: sumOpt('frete_pago_cents'), tax_cents: sumOpt('impostos_cents') });
          const o = insertOrder(ctx, ch, built, { status: 'pending', order_date: date, customer_name: f.cliente ? String(f.cliente).slice(0, 160) : null, external_id: ext, source: 'import' });
          const fin = b.finance === true;
          const ctx2 = fin ? ctx : { ...ctx, modules: { ...ctx.modules, active: new Set([...ctx.modules.active].filter(m => m !== 'finance')) } };
          warnings += walk(ctx2, o, st, { soft: true, reason: st === 'canceled' || st === 'returned' ? 'Importado da planilha' : null }).length;
        });
        created++;
      } catch (e) { if (!e.status) throw e; errors.push({ line: g.line, pedido: ext, error: e.message }); }
    }
    LOG(ctx, req, 'commerce.import', 'cm_channel', ch.id, { created, skipped, errors: errors.length });
    return { created, skipped, warnings, errors: errors.slice(0, 50) };
  });

  /* precificação e relatórios */
  on('POST', '/commerce/pricing', async (ctx, req) => {
    need(ctx, 'commerce.view'); const b = await readJson(req);
    let cost = money(b.cost_cents, 'Custo', null);
    if (cost === null && b.product_id) cost = productOf(ctx.company.id, b.product_id).avg_cost_cents || 0;
    if (cost === null) fail(400, 'Informe o custo do produto');
    return pricing({ cost_cents: cost, commission_bp: bp(b.commission_bp, 'Comissão'), fixed_fee_cents: money(b.fixed_fee_cents, 'Tarifa fixa'), shipping_cost_cents: money(b.shipping_cost_cents, 'Frete'),
      packaging_cents: money(b.packaging_cents, 'Embalagem'), ads_cents: money(b.ads_cents, 'Publicidade'), tax_bp: bp(b.tax_bp, 'Impostos'), target_margin_bp: bp(b.target_margin_bp, 'Margem desejada'), price_cents: money(b.price_cents, 'Preço', null) });
  });
  on('GET', '/commerce/report', (ctx, req) => {
    need(ctx, 'commerce.view'); const q = qs(req);
    let to = isDate(q.get('to')) ? q.get('to') : today(), from = isDate(q.get('from')) ? q.get('from') : addDays(to, -29); if (from > to) [from, to] = [to, from];
    return report(ctx, from, to);
  });
  on('GET', '/commerce/summary', ctx => { need(ctx, 'commerce.view'); return summary(ctx); });
}

module.exports = { register, publicApi, summary, report, pricing, syncAll, STATUS, KINDS };
