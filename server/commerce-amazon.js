'use strict';
// BOUT Commerce · Amazon direto do BOUT (Selling Partner API, app da BOUT: AMAZON_APP_ID/AMAZON_CLIENT_ID/AMAZON_CLIENT_SECRET;
// AMAZON_BETA=1 enquanto o app estiver em rascunho). Cada empresa autoriza a própria conta de vendedor (Amazon Brasil).
// Pedidos (com as taxas reais lançadas pela Amazon depois do envio), importar anúncios pelo SKU, vender em produto do
// catálogo da Amazon, preço/estoque e estoque automático (FBA: o estoque é da Amazon e não é mexido).
// Sem as chaves ou sem a conta autorizada, as rotas recusam com a explicação — nada é simulado.
const crypto = require('crypto');
const D = require('./db');
const { fail, readJson, rateLimit, ipOf, V, HttpError } = require('./http');
const { need, companyModules } = require('./access');
const audit = require('./audit');

let K = null; // internos do commerce.js
const c100 = v => Math.round((Number(v) || 0) * 100);
const TZ = -3 * 36e5;
const enc = encodeURIComponent;
const AZ = {
  configured: () => !!(process.env.AMAZON_APP_ID && process.env.AMAZON_CLIENT_ID && process.env.AMAZON_CLIENT_SECRET),
  api: () => (process.env.AMAZON_API_URL || 'https://sellingpartnerapi-na.amazon.com').replace(/\/$/, ''),
  lwaUrl: () => process.env.AMAZON_LWA_URL || 'https://api.amazon.com/auth/o2/token',
  consent: () => (process.env.AMAZON_CONSENT_URL || 'https://sellercentral.amazon.com.br').replace(/\/$/, ''),
  redirect: () => (process.env.PUBLIC_URL || '').replace(/\/$/, '') + '/api/public/commerce/amazon/callback',
  mkt: () => process.env.AMAZON_MARKETPLACE_ID || 'A2Q3Y263D00KWC',   // Amazon.com.br
  async lwa(form) {
    let r;
    try { r = await fetch(AZ.lwaUrl(), { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body: new URLSearchParams({ ...form, client_id: process.env.AMAZON_CLIENT_ID, client_secret: process.env.AMAZON_CLIENT_SECRET }).toString(), signal: AbortSignal.timeout(30000) }); }
    catch (_) { throw new HttpError(502, 'Não foi possível falar com a Amazon. Tente de novo em instantes.'); }
    let j = {}; try { j = await r.json(); } catch (_) {}
    if (!r.ok || !j.access_token) throw new HttpError(502, `Amazon recusou o acesso: ${String(j.error_description || j.error || r.status).slice(0, 200)}`);
    return j;
  },
  async call(path, { token, method = 'GET', query, json } = {}) {
    let r;
    try {
      r = await fetch(`${AZ.api()}${path}${query ? '?' + new URLSearchParams(query) : ''}`, { method, headers: { 'x-amz-access-token': token, accept: 'application/json', 'user-agent': 'BOUT-Business/1.0 (Language=JavaScript)', ...(json ? { 'content-type': 'application/json' } : {}) }, body: json ? JSON.stringify(json) : undefined, signal: AbortSignal.timeout(30000) });
    } catch (_) { throw new HttpError(502, 'Não foi possível falar com a Amazon. Tente de novo em instantes.'); }
    let j = {}; try { j = await r.json(); } catch (_) {}
    if (r.status === 429) throw new HttpError(502, 'A Amazon pediu para esperar (limite de chamadas). Tente de novo em alguns minutos.');
    if (!r.ok) { const e = (j.errors || [])[0] || {}; throw Object.assign(new HttpError(502, `Amazon recusou: ${String(e.message || e.code || r.status).slice(0, 200)}${e.details ? ' — ' + String(e.details).slice(0, 200) : ''}`), { code: r.status }); }
    return j;
  },
};

async function tokenOf(ch) {
  const t = K.tokensOf(ch); if (!t) throw new HttpError(409, 'A conexão com a Amazon não abre mais. Conecte de novo.');
  if (ch.token_expires_at && ch.token_expires_at > new Date().toISOString()) return t.access;
  const n = await AZ.lwa({ grant_type: 'refresh_token', refresh_token: t.refresh });
  K.saveTokens(ch, { access_token: n.access_token, refresh_token: n.refresh_token || t.refresh, expires_in: n.expires_in });
  return n.access_token;
}
const notConfigured = () => fail(409, 'A integração com a Amazon ainda não foi configurada pela BOUT. Enquanto isso, lance os pedidos à mão ou importe a planilha.');
function azChannel(ctx, id) {
  const ch = K.chanOf(ctx, id);
  if (ch.kind !== 'amazon') fail(400, 'Este canal não é da Amazon');
  if (!AZ.configured()) notConfigured();
  if (!ch.token_enc || !ch.ext_user_id) fail(409, 'Conecte a conta de vendedor da Amazon primeiro (aba Canais).');
  return ch;
}
const itemsPath = (ch, sku) => `/listings/2021-08-01/items/${enc(ch.ext_user_id)}${sku ? '/' + enc(sku) : ''}`;
const issues = r => (r.issues || []).filter(i => i.severity !== 'WARNING').map(i => i.message).filter(Boolean).slice(0, 3).join(' · ').slice(0, 300) || String(r.status || 'envio inválido');
const offerVal = cents => [{ marketplace_id: AZ.mkt(), currency: 'BRL', our_price: [{ schedule: [{ value_with_tax: cents / 100 }] }] }];
const availVal = q => [{ fulfillment_channel_code: 'DEFAULT', quantity: q }];
const qtyOf = (cid, pid) => require('./commerce-ml').qtyOf(cid, pid);
const pushErr = (l, e) => D.run('UPDATE cm_listings SET last_push_error=?, updated_at=? WHERE id=?', String(e.message).slice(0, 300), D.now(), l.id);

/* ---------- pedidos ---------- */
// Pending (pagamento não confirmado) não vira pedido: a Amazon ainda não informa preço; entra quando passar a "a enviar".
const AZ_STATUS = { Unshipped: 'paid', PartiallyShipped: 'paid', InvoiceUnconfirmed: 'paid', Shipped: 'shipped', Canceled: 'canceled' };
const PER_SYNC = () => Number(process.env.AMAZON_ORDERS_PER_SYNC) || 25; // pedidos novos por rodada (limite de chamadas da Amazon); o resto vem na próxima
async function feesOf(token, orderId) {
  const ev = ((await AZ.call(`/finances/v0/orders/${enc(orderId)}/financialEvents`, { token })).payload || {}).FinancialEvents || {};
  let commission = 0, other = 0, seen = false;
  for (const se of ev.ShipmentEventList || []) for (const si of se.ShipmentItemList || []) for (const f of si.ItemFeeList || []) {
    const v = -c100(f.FeeAmount && f.FeeAmount.CurrencyAmount); seen = true;
    if (f.FeeType === 'Commission') commission += v; else other += v;
  }
  return seen ? { commission_cents: Math.max(0, commission), fees_cents: Math.max(0, other) } : {};
}
async function syncOrders(ctx, ch) {
  const cid = ctx.company.id, startedAt = new Date().toISOString();
  const since = new Date(ch.last_sync_at ? Date.parse(ch.last_sync_at) - 864e5 : Date.now() - 30 * 864e5).toISOString();
  let created = 0, updated = 0, warnings = 0, waiting = 0, stock = { pushed: 0, errors: 0 };
  try {
    const token = await tokenOf(ch), fresh = D.get('SELECT * FROM cm_channels WHERE id=?', ch.id);
    let next = null, budget = PER_SYNC();
    for (let page = 0; page < 10; page++) {
      const r = (await AZ.call('/orders/v0/orders', { token, query: next ? { MarketplaceIds: AZ.mkt(), NextToken: next } : { MarketplaceIds: AZ.mkt(), LastUpdatedAfter: since, MaxResultsPerPage: 100 } })).payload || {};
      for (const ao of r.Orders || []) {
        const st = AZ_STATUS[ao.OrderStatus]; if (!st || !ao.AmazonOrderId) continue;
        const ext = String(ao.AmazonOrderId).slice(0, 60);
        const existing = D.get('SELECT * FROM cm_orders WHERE company_id=? AND channel_id=? AND external_id=?', cid, ch.id, ext);
        if (existing) {
          if (existing.status === st || !K.NEXT[existing.status].includes(st)) continue;
          D.tx(() => { warnings += K.transition(ctx, existing, st, { soft: true, reason: st === 'canceled' ? 'Cancelado na Amazon' : null }).warnings.length; }); updated++;
          continue;
        }
        if (st === 'canceled') continue;           // cancelado antes de virar venda: nada a registrar
        if (budget <= 0) { waiting++; continue; }
        budget--;
        const its = (((await AZ.call(`/orders/v0/orders/${enc(ao.AmazonOrderId)}/orderItems`, { token })).payload || {}).OrderItems || []).filter(it => Number(it.QuantityOrdered) > 0);
        let ship = 0, disc = 0;
        const items = its.map(it => {
          const qty = Number(it.QuantityOrdered), sku = String(it.SellerSKU || '').trim().slice(0, 60) || null, amt = x => c100(x && x.Amount);
          ship += amt(it.ShippingPrice); disc += amt(it.PromotionDiscount) + amt(it.ShippingDiscount);
          const listing = sku ? D.get('SELECT id FROM cm_listings WHERE company_id=? AND channel_id=? AND external_id=? AND archived_at IS NULL', cid, ch.id, sku) : null;
          const prod = !listing && sku ? D.get('SELECT id FROM stk_products WHERE company_id=? AND sku=? AND archived_at IS NULL', cid, sku) : null;
          return { listing_id: listing ? listing.id : null, product_id: listing ? null : prod ? prod.id : null, title: String(it.Title || 'Item da Amazon').slice(0, 200), sku, qty, unit_price_cents: Math.round(amt(it.ItemPrice) / qty) };
        });
        if (!items.length) continue;
        let fees = { shipping_charged_cents: ship, discount_cents: disc };
        if (st === 'shipped') { try { fees = { ...fees, ...(await feesOf(token, ao.AmazonOrderId)) }; } catch (_) {} }
        D.tx(() => {
          const built = K.buildOrder(ctx, fresh, items, fees);
          const o = K.insertOrder(ctx, fresh, built, { status: 'pending', order_date: new Date(Date.parse(ao.PurchaseDate || startedAt) + TZ).toISOString().slice(0, 10), customer_name: null, external_id: ext, source: 'amazon',
            notes: ao.FulfillmentChannel === 'AFN' ? 'Enviado pela Amazon (FBA)' : null });
          warnings += K.walk(ctx, o, st, { soft: true }).length;
        });
        created++;
      }
      next = r.NextToken; if (!next) break;
    }
    stock = await pushStock(ctx, fresh, token);
    // se sobrou pedido novo para a próxima rodada, a janela não avança (os já trazidos são reconhecidos e pulados)
    D.run("UPDATE cm_channels SET sync_status='connected', last_sync_at=CASE WHEN ? THEN last_sync_at ELSE ? END, last_error=NULL, updated_at=? WHERE id=?", waiting ? 1 : 0, startedAt, D.now(), ch.id);
  } catch (e) {
    D.run("UPDATE cm_channels SET sync_status='error', last_error=?, updated_at=? WHERE id=?", String(e.message).slice(0, 300), D.now(), ch.id);
    throw e;
  }
  return { created, updated, warnings, waiting, stock_pushed: stock.pushed, stock_errors: stock.errors };
}

/* ---------- anúncios ---------- */
async function importListings(ctx, ch, createProducts) {
  const cid = ctx.company.id, token = await tokenOf(ch), all = [];
  let pageToken = null;
  for (let page = 0; page < 50; page++) {
    const r = await AZ.call(itemsPath(ch), { token, query: { marketplaceIds: AZ.mkt(), includedData: 'summaries,offers,fulfillmentAvailability', pageSize: 20, ...(pageToken ? { pageToken } : {}) } });
    all.push(...(r.items || [])); pageToken = r.pagination && r.pagination.nextToken; if (!pageToken) break;
  }
  let created = 0, updated = 0, products = 0; const unmatched = [];
  for (const it of all) {
    const sku = String(it.sku || '').trim().slice(0, 60); if (!sku) continue;
    const sm = (it.summaries || []).find(s => s.marketplaceId === AZ.mkt()) || (it.summaries || [])[0] || {};
    const title = String(sm.itemName || sku).slice(0, 160), of = (it.offers || []).find(o => o.offerType !== 'B2B') || {}, price = c100(of.price && of.price.amount);
    const sts = Array.isArray(sm.status) ? sm.status : [], status = sts.includes('BUYABLE') ? 'active' : 'paused', extSt = sts.join(',').slice(0, 30) || null;
    const link = sm.asin ? `https://www.amazon.com.br/dp/${enc(sm.asin)}` : null;
    const fa = (it.fulfillmentAvailability || []).find(f => f.fulfillmentChannelCode === 'DEFAULT'), qty = fa && Number.isInteger(fa.quantity) ? fa.quantity : null;
    D.tx(() => {
      const ex = D.get('SELECT id FROM cm_listings WHERE company_id=? AND channel_id=? AND external_id=?', cid, ch.id, sku);
      if (ex) { D.run('UPDATE cm_listings SET title=?, price_cents=CASE WHEN ?>0 THEN ? ELSE price_cents END, status=?, ext_status=?, permalink=COALESCE(?, permalink), archived_at=NULL, updated_at=? WHERE id=?', title, price, price, status, extSt, link, D.now(), ex.id); updated++; return; }
      let p = D.get('SELECT id FROM stk_products WHERE company_id=? AND sku=? AND archived_at IS NULL', cid, sku);
      if (!p && createProducts && price > 0 && !D.get('SELECT 1 FROM stk_products WHERE company_id=? AND sku=?', cid, sku)) {
        p = { id: D.uuid() }; const t = D.now();
        D.run("INSERT INTO stk_products (id, company_id, name, sku, unit, price_cents, avg_cost_cents, notes, created_at, updated_at) VALUES (?,?,?,?,'UN',?,0,?,?,?)", p.id, cid, title, sku, price, 'Criado ao importar da Amazon: informe o custo e dê entrada no estoque', t, t);
        products++;
      }
      if (!p || price <= 0) { unmatched.push({ id: sku, title, sku }); return; }
      const t = D.now();
      D.run('INSERT INTO cm_listings (id, company_id, channel_id, product_id, title, external_id, price_cents, status, ext_status, permalink, sync_stock, pushed_qty, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,0,?,?,?)',
        D.uuid(), cid, ch.id, p.id, title, sku, price, status, extSt, link, qty, t, t);
      created++;
    });
  }
  return { found: all.length, created, updated, products_created: products, unmatched: unmatched.slice(0, 50), unmatched_total: unmatched.length };
}
// tipo do produto (exigido pela Amazon em cada alteração) e se o estoque é da Amazon (FBA)
async function itemInfo(ch, token, sku) {
  const r = await AZ.call(itemsPath(ch, sku), { token, query: { marketplaceIds: AZ.mkt(), includedData: 'summaries,fulfillmentAvailability' } });
  const sm = (r.summaries || [])[0] || {}, fa = r.fulfillmentAvailability || [];
  return { productType: sm.productType || 'PRODUCT', fba: fa.length > 0 && !fa.some(f => f.fulfillmentChannelCode === 'DEFAULT') };
}
async function patchItem(ch, token, sku, productType, patches) {
  const r = await AZ.call(itemsPath(ch, sku), { token, method: 'PATCH', query: { marketplaceIds: AZ.mkt(), issueLocale: 'pt_BR' }, json: { productType, patches } });
  if (r.status !== 'ACCEPTED') throw new HttpError(502, 'Amazon recusou: ' + issues(r));
}
async function pushListing(ctx, ch, l, token) {
  const info = await itemInfo(ch, token, l.external_id), patches = [{ op: 'replace', path: '/attributes/purchasable_offer', value: offerVal(l.price_cents) }], warnings = [];
  let qty = null;
  if (info.fba) { if (l.status !== 'active') warnings.push('Anúncio com estoque na Amazon (FBA): para pausar, use o Seller Central.'); }
  else if (l.status !== 'active') qty = 0;                       // a Amazon não tem "pausar": anúncio sem estoque não vende
  else if (l.sync_stock) qty = qtyOf(ctx.company.id, l.product_id);
  if (qty !== null) patches.push({ op: 'replace', path: '/attributes/fulfillment_availability', value: availVal(qty) });
  try {
    await patchItem(ch, token, l.external_id, info.productType, patches);
    D.run('UPDATE cm_listings SET pushed_qty=COALESCE(?, pushed_qty), last_push_at=?, last_push_error=NULL, updated_at=? WHERE id=?', qty, D.now(), D.now(), l.id);
    return { qty, warnings };
  } catch (e) { pushErr(l, e); throw e; }
}
async function pushStock(ctx, ch, token) {
  const cid = ctx.company.id; let pushed = 0, errors = 0;
  const L = D.all("SELECT * FROM cm_listings WHERE company_id=? AND channel_id=? AND external_id IS NOT NULL AND archived_at IS NULL AND sync_stock=1 AND status<>'closed'", cid, ch.id);
  if (!L.length) return { pushed, errors };
  token = token || await tokenOf(ch);
  for (const l of L) {
    const q = l.status === 'active' ? qtyOf(cid, l.product_id) : 0; if (q === l.pushed_qty) continue;
    try {
      const info = await itemInfo(ch, token, l.external_id);
      if (info.fba) { D.run('UPDATE cm_listings SET sync_stock=0, last_push_error=?, updated_at=? WHERE id=?', 'Estoque na Amazon (FBA): o estoque automático foi desligado neste anúncio.', D.now(), l.id); errors++; continue; }
      await patchItem(ch, token, l.external_id, info.productType, [{ op: 'replace', path: '/attributes/fulfillment_availability', value: availVal(q) }]);
      D.run('UPDATE cm_listings SET pushed_qty=?, last_push_at=?, last_push_error=NULL WHERE id=?', q, D.now(), l.id); pushed++;
    } catch (e) { pushErr(l, e); errors++; }
  }
  return { pushed, errors };
}

/* ---------- vender em produto do catálogo da Amazon ---------- */
const CONDS = ['new_new', 'used_like_new', 'used_very_good', 'used_good', 'used_acceptable'];
async function publish(ctx, req, l, b) {
  const cid = ctx.company.id, ch = azChannel(ctx, l.channel_id);
  if (l.external_id) fail(409, 'Este anúncio já está ligado a um anúncio da Amazon. Use "Atualizar na Amazon".');
  const asin = String(b.asin || '').trim().toUpperCase(); if (!/^[A-Z0-9]{10}$/.test(asin)) fail(400, 'Escolha o produto no catálogo da Amazon');
  const cond = V.oneOf(b.condition || 'new_new', CONDS, 'Condição');
  const p = D.get('SELECT * FROM stk_products WHERE id=? AND company_id=?', l.product_id, cid);
  if (!p.sku) fail(400, 'Cadastre o SKU do produto no estoque: é ele que liga o anúncio da Amazon ao BOUT.');
  if (D.get('SELECT 1 FROM cm_listings WHERE company_id=? AND channel_id=? AND external_id=? AND archived_at IS NULL AND id<>?', cid, ch.id, p.sku, l.id)) fail(409, `Já existe um anúncio da Amazon com o SKU ${p.sku} neste canal.`);
  const qty = qtyOf(cid, l.product_id); if (qty < 1) fail(409, `Sem saldo de ${p.name} no estoque. Dê entrada no produto antes de anunciar.`);
  const token = await tokenOf(ch);
  const r = await AZ.call(itemsPath(ch, p.sku), { token, method: 'PUT', query: { marketplaceIds: AZ.mkt(), issueLocale: 'pt_BR' }, json: { productType: 'PRODUCT', requirements: 'LISTING_OFFER_ONLY', attributes: {
    merchant_suggested_asin: [{ value: asin, marketplace_id: AZ.mkt() }], condition_type: [{ value: cond, marketplace_id: AZ.mkt() }],
    purchasable_offer: offerVal(l.price_cents), fulfillment_availability: availVal(qty) } } });
  if (r.status !== 'ACCEPTED') fail(502, 'Amazon recusou: ' + issues(r));
  const link = `https://www.amazon.com.br/dp/${asin}`;
  D.run("UPDATE cm_listings SET external_id=?, permalink=?, ext_status='ENVIADO', sync_stock=1, pushed_qty=?, last_push_at=?, last_push_error=NULL, updated_at=? WHERE id=?", p.sku, link, qty, D.now(), D.now(), l.id);
  K.LOG(ctx, req, 'commerce.amazon_publish', 'cm_listing', l.id, { asin, sku: p.sku, qty, submission: r.submissionId || null });
  return { sku: p.sku, permalink: link, warnings: ['A Amazon leva alguns minutos para mostrar a oferta no produto.'] };
}

/* ---------- conexão (rota pública de retorno) ---------- */
async function callback(req, res) {
  rateLimit('cmaz:' + ipOf(req), 30, 6e4);
  const q = new URL(req.url, 'http://x').searchParams, back = (k, v) => { res.writeHead(302, { location: `/entrar#/vendas-online?aba=canais&${k}=${encodeURIComponent(v)}` }); res.end(); };
  const st = q.get('state') && D.get('SELECT * FROM cm_oauth_states WHERE state=?', String(q.get('state')));
  if (st) D.run('DELETE FROM cm_oauth_states WHERE state=?', st.state);
  if (!st || st.expires_at < new Date().toISOString()) return back('erro', 'Sessão expirada. Clique em Conectar de novo.');
  const code = q.get('spapi_oauth_code'), seller = q.get('selling_partner_id');
  if (!code || !/^[A-Z0-9]{8,20}$/.test(seller || '')) return back('erro', 'A Amazon não autorizou a conexão.');
  const ch = D.get("SELECT * FROM cm_channels WHERE id=? AND company_id=? AND kind='amazon' AND archived_at IS NULL", st.channel_id, st.company_id);
  if (!ch) return back('erro', 'Canal não encontrado.');
  try {
    if (D.get("SELECT 1 FROM cm_channels WHERE kind='amazon' AND ext_user_id=? AND archived_at IS NULL AND id<>?", seller, ch.id)) return back('erro', 'Essa conta da Amazon já está conectada em outra empresa ou canal.');
    const t = await AZ.lwa({ grant_type: 'authorization_code', code, redirect_uri: AZ.redirect() });
    const parts = (await AZ.call('/sellers/v1/marketplaceParticipations', { token: t.access_token })).payload || [];
    const br = parts.find(x => x.marketplace && x.marketplace.id === AZ.mkt());
    if (!br || (br.participation && br.participation.isParticipating === false)) return back('erro', 'Esta conta de vendedor não vende na Amazon Brasil.');
    const name = String(br.storeName || seller).slice(0, 80);
    D.run("UPDATE cm_channels SET ext_user_id=?, ext_account=?, sync_status='connected', last_error=NULL, updated_at=? WHERE id=?", seller, name, D.now(), ch.id);
    K.saveTokens(ch, t);
    audit.log({ companyId: st.company_id, userId: st.user_id, action: 'commerce.amazon_connect', entity: 'cm_channel', entityId: ch.id, changes: { seller, name }, ip: ipOf(req) });
    return back('ok', 'amazon');
  } catch (e) { return back('erro', e.message); }
}

async function syncAll() {
  if (!AZ.configured()) return 'Amazon não configurada';
  let n = 0;
  for (const ch of D.all("SELECT * FROM cm_channels WHERE kind='amazon' AND token_enc IS NOT NULL AND archived_at IS NULL")) {
    const mods = companyModules(ch.company_id); if (!mods.active.has('commerce')) continue;
    try { await syncOrders({ company: { id: ch.company_id }, user: null, modules: mods }, ch); n++; } catch (e) { console.error('[commerce] amazon sync', ch.id, e.message); }
  }
  return `${n} conta(s) da Amazon sincronizada(s)`;
}

function register(on, internals) {
  K = internals;
  const listingOf = (ctx, id) => { const l = D.get('SELECT * FROM cm_listings WHERE id=? AND company_id=? AND archived_at IS NULL', id, ctx.company.id); if (!l) fail(404, 'Anúncio não encontrado'); return l; };
  on('POST', '/commerce/channels/:id/amazon/connect', (ctx, req, P) => {
    need(ctx, 'commerce.settings'); const ch = K.chanOf(ctx, P.id);
    if (ch.kind !== 'amazon') fail(400, 'Este canal não é da Amazon');
    if (!AZ.configured()) notConfigured();
    D.run('DELETE FROM cm_oauth_states WHERE expires_at < ?', new Date().toISOString());
    const state = crypto.randomBytes(24).toString('base64url');
    D.run('INSERT INTO cm_oauth_states (state, company_id, channel_id, user_id, expires_at) VALUES (?,?,?,?,?)', state, ctx.company.id, ch.id, ctx.user.id, new Date(Date.now() + 15 * 6e4).toISOString());
    return { url: `${AZ.consent()}/apps/authorize/consent?${new URLSearchParams({ application_id: process.env.AMAZON_APP_ID, state, redirect_uri: AZ.redirect(), ...(process.env.AMAZON_BETA ? { version: 'beta' } : {}) })}` };
  });
  on('POST', '/commerce/channels/:id/amazon/disconnect', async (ctx, req, P) => {
    need(ctx, 'commerce.settings'); const ch = K.chanOf(ctx, P.id); if (ch.kind !== 'amazon') fail(400, 'Este canal não é da Amazon');
    D.run("UPDATE cm_channels SET ext_user_id=NULL, ext_account=NULL, token_enc=NULL, token_expires_at=NULL, sync_status='none', last_error=NULL, updated_at=? WHERE id=?", D.now(), ch.id);
    K.LOG(ctx, req, 'commerce.amazon_disconnect', 'cm_channel', ch.id); return { ok: true };
  });
  on('POST', '/commerce/channels/:id/amazon/sync', async (ctx, req, P) => {
    need(ctx, 'commerce.manage'); rateLimit('cmsync:' + ctx.company.id, 6, 6e4);
    const ch = azChannel(ctx, P.id), r = await syncOrders(ctx, ch); K.LOG(ctx, req, 'commerce.amazon_sync', 'cm_channel', ch.id, r); return r;
  });
  on('POST', '/commerce/channels/:id/amazon/import-listings', async (ctx, req, P) => {
    need(ctx, 'commerce.manage'); rateLimit('cmimp:' + ctx.company.id, 4, 6e4);
    const ch = azChannel(ctx, P.id), r = await importListings(ctx, ch, (await readJson(req)).create_products !== false);
    K.LOG(ctx, req, 'commerce.amazon_import_listings', 'cm_channel', ch.id, { found: r.found, created: r.created, updated: r.updated, products: r.products_created }); return r;
  });
  on('POST', '/commerce/channels/:id/amazon/push-stock', async (ctx, req, P) => {
    need(ctx, 'commerce.manage'); rateLimit('cmpush:' + ctx.company.id, 6, 6e4);
    const ch = azChannel(ctx, P.id), r = await pushStock(ctx, ch); K.LOG(ctx, req, 'commerce.amazon_push_stock', 'cm_channel', ch.id, r); return r;
  });
  on('GET', '/commerce/channels/:id/amazon/catalog', async (ctx, req, P) => {
    need(ctx, 'commerce.manage'); rateLimit('cmcat:' + ctx.company.id, 30, 6e4); const ch = azChannel(ctx, P.id);
    const q = (new URL(req.url, 'http://x').searchParams.get('q') || '').trim().slice(0, 120); if (q.length < 3) fail(400, 'Digite o código de barras ou o nome do produto');
    const code = /^\d{8,14}$/.test(q);
    const r = await AZ.call('/catalog/2022-04-01/items', { token: await tokenOf(ch), query: { marketplaceIds: AZ.mkt(), includedData: 'summaries', pageSize: 10, ...(code ? { identifiers: q, identifiersType: q.length === 12 ? 'UPC' : 'EAN' } : { keywords: q }) } });
    return { rows: (r.items || []).filter(it => it.asin).map(it => { const sm = (it.summaries || [])[0] || {};
      return { asin: String(it.asin), title: String(sm.itemName || it.asin).slice(0, 200), brand: sm.brand || sm.brandName || null }; }) };
  });
  on('POST', '/commerce/listings/:id/amazon/publish', async (ctx, req, P) => {
    need(ctx, 'commerce.manage'); rateLimit('cmpub:' + ctx.company.id, 10, 6e4);
    return publish(ctx, req, listingOf(ctx, P.id), await readJson(req));
  });
  on('POST', '/commerce/listings/:id/amazon/push', async (ctx, req, P) => {
    need(ctx, 'commerce.manage'); rateLimit('cmpush1:' + ctx.company.id, 30, 6e4);
    const l = listingOf(ctx, P.id), ch = azChannel(ctx, l.channel_id); if (!l.external_id) fail(409, 'Este anúncio ainda não está na Amazon');
    const r = await pushListing(ctx, ch, l, await tokenOf(ch)); K.LOG(ctx, req, 'commerce.amazon_push', 'cm_listing', l.id, { price_cents: l.price_cents, status: l.status, qty: r.qty });
    return { ok: true, qty: r.qty, warnings: r.warnings };
  });
}

module.exports = { register, callback, syncAll, configured: AZ.configured };
