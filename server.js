// BOUT Business — servidor
// Serve o app (public/), a API do BOUT Business (server/) e mantém as integrações com as plataformas de venda
// herdadas do BOUT Gestão v7 (OAuth, webhooks e sincronização), que serão usadas pelo módulo Commerce.
// Sem dependências: Node 22.13+ (fetch e SQLite nativos).
'use strict';
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const PUBLIC_URL = (process.env.PUBLIC_URL || `http://localhost:${PORT}`).replace(/\/$/, '');
const APP_KEY = process.env.APP_KEY || '';
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const PUBLIC_DIR = path.join(__dirname, 'public');
const env = k => process.env[k] || '';

/* ---------- banco das integrações (arquivo, herdado da v7) ---------- */
fs.mkdirSync(DATA_DIR, { recursive: true });
let db = { acc: {}, orders: {}, states: {}, log: [], users: [], sessions: {} };
try { db = { ...db, ...JSON.parse(fs.readFileSync(DB_FILE, 'utf8')) }; } catch (e) {}

/* ---------- BOUT Business: banco principal, catálogo, autenticação e API ---------- */
const ONE_DB = require('./server/db');
const ONE_SEED = require('./server/seed');
const ONE_AUTH = require('./server/auth');
const ONE_API = require('./server/api');
const ONE_BILLING = require('./server/billing');
const ONE_SITE = require('./server/site');
const ONE_JOBS = require('./server/jobs');
const { HttpError, SECURITY_HEADERS } = require('./server/http');
ONE_DB.open(DATA_DIR);
ONE_SEED.syncCatalog();
if (ONE_SEED.migrateLegacyUsers(db.users)) {
  // O dono da v7 é quem opera o servidor: vira administrador da plataforma (acesso às integrações herdadas)
  const owner = (db.users.find(u => u.papel === 'dono') || db.users[0]);
  ONE_DB.run('UPDATE users SET is_platform_admin=1 WHERE email=?', owner.email);
}
ONE_JOBS.init(DATA_DIR);
let saveT;
const save = () => { clearTimeout(saveT); saveT = setTimeout(() => fs.writeFile(DB_FILE, JSON.stringify(db), () => {}), 300); };
const log = (ch, msg) => { db.log.unshift({ t: Date.now(), ch, msg }); db.log = db.log.slice(0, 200); save(); console.log(`[${ch}] ${msg}`); };

/* ---------- utilidades ---------- */
async function j(url, opt = {}) {
  const r = await fetch(url, opt);
  const txt = await r.text();
  let body; try { body = txt ? JSON.parse(txt) : {}; } catch (e) { body = { raw: txt }; }
  if (!r.ok) { const e = new Error(`${r.status} ${url.split('?')[0]}: ${(body.message || body.error_description || body.error || txt || '').toString().slice(0, 200)}`); e.status = r.status; throw e; }
  return body;
}
const form = o => new URLSearchParams(o).toString();
const iso = ms => new Date(ms).toISOString();
const num = v => +(+v || 0).toFixed(2);
const hmacHex = (key, s) => crypto.createHmac('sha256', key).update(s).digest('hex');
const hmacB64 = (key, s) => crypto.createHmac('sha256', key).update(s).digest('base64');
const safeEq = (a, b) => { try { return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b)); } catch (e) { return false; } };
const newState = (ch, extra) => { const s = crypto.randomBytes(16).toString('hex'); db.states[s] = { ch, t: Date.now(), ...extra }; save(); return s; };
const takeState = s => { const v = db.states[s]; delete db.states[s]; save(); return v && Date.now() - v.t < 15 * 60e3 ? v : null; };
const cb = ch => `${PUBLIC_URL}/api/${ch}/callback`;
const hook = ch => `${PUBLIC_URL}/api/${ch}/webhook`;

// pedido no formato que o app entende
// { ext, ch, id, t, status: pago|pendente|cancelado, cli, items:[{sku,titulo,q,unit}], total,
//   com (comissão+tarifas da plataforma ou null = app calcula pela tabela), frete (frete pago pelo vendedor), liberacao (ms|null) }
function upsert(o) {
  o.upd = Date.now();
  const old = db.orders[o.ext];
  if (old && JSON.stringify({ ...old, upd: 0 }) === JSON.stringify({ ...o, upd: 0 })) return;
  db.orders[o.ext] = o; save();
  log(o.ch, `${old ? 'Atualizado' : 'Novo'} pedido ${o.id} · ${o.status} · R$ ${o.total}`);
}

/* ---------- adaptadores ---------- */
const A = {};

// Mercado Livre
A.ml = {
  nome: 'Mercado Livre', tipo: 'oauth', ok: () => env('ML_CLIENT_ID') && env('ML_CLIENT_SECRET'),
  authUrl: st => `https://auth.mercadolivre.com.br/authorization?${form({ response_type: 'code', client_id: env('ML_CLIENT_ID'), redirect_uri: cb('ml'), state: st })}`,
  async callback(q) {
    const t = await j('https://api.mercadolibre.com/oauth/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body: form({ grant_type: 'authorization_code', client_id: env('ML_CLIENT_ID'), client_secret: env('ML_CLIENT_SECRET'), code: q.code, redirect_uri: cb('ml') }) });
    const me = await j('https://api.mercadolibre.com/users/me', { headers: { authorization: `Bearer ${t.access_token}` } });
    return { access: t.access_token, refresh: t.refresh_token, exp: Date.now() + t.expires_in * 1000, uid: String(t.user_id), conta: me.nickname };
  },
  async refresh(a) {
    const t = await j('https://api.mercadolibre.com/oauth/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form({ grant_type: 'refresh_token', client_id: env('ML_CLIENT_ID'), client_secret: env('ML_CLIENT_SECRET'), refresh_token: a.refresh }) });
    Object.assign(a, { access: t.access_token, refresh: t.refresh_token || a.refresh, exp: Date.now() + t.expires_in * 1000 });
  },
  api: (a, p) => j(`https://api.mercadolibre.com${p}`, { headers: { authorization: `Bearer ${a.access}` } }),
  async order(a, id) {
    const o = await this.api(a, `/orders/${id}`);
    let frete = 0;
    if (o.shipping && o.shipping.id) { try { const c = await this.api(a, `/shipments/${o.shipping.id}/costs`); frete = num((c.senders || []).reduce((s, x) => s + (x.cost || 0), 0)); } catch (e) {} }
    const items = (o.order_items || []).map(i => ({ sku: i.item.seller_sku || i.item.seller_custom_field || i.item.id, titulo: i.item.title, q: i.quantity, unit: i.unit_price, fee: i.sale_fee }));
    const pay = (o.payments || []).find(p => p.status === 'approved');
    return {
      ext: `ml:${o.id}`, ch: 'ml', id: String(o.id), t: Date.parse(o.date_created),
      status: o.status === 'cancelled' ? 'cancelado' : o.status === 'paid' ? 'pago' : 'pendente',
      cli: o.buyer ? (o.buyer.nickname || `${o.buyer.first_name || ''} ${o.buyer.last_name || ''}`.trim()) : 'Cliente Mercado Livre',
      items, total: num(o.total_amount), com: num(items.reduce((s, i) => s + (i.fee || 0) * i.q, 0)), frete,
      liberacao: pay && pay.money_release_date ? Date.parse(pay.money_release_date) : null,
    };
  },
  async recent(a, since) {
    const r = await this.api(a, `/orders/search?${form({ seller: a.uid, 'order.date_last_updated.from': iso(since), sort: 'date_desc', limit: 50 })}`);
    return (r.results || []).map(o => o.id);
  },
  // notificação: { resource:'/orders/123', user_id, topic:'orders_v2' }
  webhook(b) { if (!/^orders/.test(b.topic || '')) return []; const id = (b.resource || '').split('/').pop(); return id ? [{ match: a => a.uid === String(b.user_id), id }] : []; },
};

// Shopee (Open Platform v2)
const SHP = () => env('SHOPEE_HOST') || 'https://partner.shopeemobile.com';
function shpSign(p, a) { const ts = Math.floor(Date.now() / 1000), pid = env('SHOPEE_PARTNER_ID'); const base = pid + p + ts + (a ? a.access + a.uid : ''); return { partner_id: pid, timestamp: ts, sign: hmacHex(env('SHOPEE_PARTNER_KEY'), base), ...(a ? { access_token: a.access, shop_id: a.uid } : {}) }; }
A.sh = {
  nome: 'Shopee', tipo: 'oauth', ok: () => env('SHOPEE_PARTNER_ID') && env('SHOPEE_PARTNER_KEY'),
  authUrl: st => { const p = '/api/v2/shop/auth_partner'; return `${SHP()}${p}?${form({ ...shpSign(p), redirect: `${cb('sh')}?state=${st}` })}`; },
  async callback(q) {
    const p = '/api/v2/auth/token/get';
    const t = await j(`${SHP()}${p}?${form(shpSign(p))}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: q.code, shop_id: +q.shop_id, partner_id: +env('SHOPEE_PARTNER_ID') }) });
    if (t.error) throw new Error(`Shopee: ${t.message || t.error}`);
    return { access: t.access_token, refresh: t.refresh_token, exp: Date.now() + t.expire_in * 1000, uid: String(q.shop_id), conta: `Loja ${q.shop_id}` };
  },
  async refresh(a) {
    const p = '/api/v2/auth/access_token/get';
    const t = await j(`${SHP()}${p}?${form(shpSign(p))}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ refresh_token: a.refresh, shop_id: +a.uid, partner_id: +env('SHOPEE_PARTNER_ID') }) });
    if (t.error) throw new Error(`Shopee: ${t.message || t.error}`);
    Object.assign(a, { access: t.access_token, refresh: t.refresh_token, exp: Date.now() + t.expire_in * 1000 });
  },
  async api(a, p, q = {}) { const r = await j(`${SHP()}${p}?${form({ ...shpSign(p, a), ...q })}`); if (r.error) throw new Error(`Shopee ${p}: ${r.message || r.error}`); return r.response || {}; },
  async order(a, sn) {
    const d = (await this.api(a, '/api/v2/order/get_order_detail', { order_sn_list: sn, response_optional_fields: 'buyer_username,item_list,total_amount,pay_time' })).order_list[0];
    let com = null, frete = 0;
    try {
      const inc = (await this.api(a, '/api/v2/payment/get_escrow_detail', { order_sn: sn })).order_income || {};
      com = num((inc.commission_fee || 0) + (inc.service_fee || 0) + (inc.seller_transaction_fee || inc.transaction_fee || 0));
      if (inc.escrow_amount != null) frete = Math.max(0, num((d.total_amount || 0) - com - inc.escrow_amount));
    } catch (e) {}
    return {
      ext: `sh:${sn}`, ch: 'sh', id: sn, t: (d.create_time || 0) * 1000,
      status: d.order_status === 'CANCELLED' || d.order_status === 'IN_CANCEL' ? 'cancelado' : d.order_status === 'UNPAID' ? 'pendente' : 'pago',
      cli: d.buyer_username || 'Cliente Shopee',
      items: (d.item_list || []).map(i => ({ sku: i.model_sku || i.item_sku || String(i.item_id), titulo: i.item_name, q: i.model_quantity_purchased, unit: i.model_discounted_price })),
      total: num(d.total_amount), com, frete, liberacao: null,
    };
  },
  async recent(a, since) {
    const now = Math.floor(Date.now() / 1000), from = Math.max(Math.floor(since / 1000), now - 14 * 86400);
    const r = await this.api(a, '/api/v2/order/get_order_list', { time_range_field: 'update_time', time_from: from, time_to: now, page_size: 50 });
    return (r.order_list || []).map(o => o.order_sn);
  },
  // push: { shop_id, code: 3, data: { ordersn, status } }
  webhook(b, raw, h) {
    const ok = !h.authorization || safeEq(h.authorization, hmacHex(env('SHOPEE_PARTNER_KEY'), `${hook('sh')}|${raw}`));
    if (!ok || b.code !== 3 || !b.data) return [];
    return [{ match: a => a.uid === String(b.shop_id), id: b.data.ordersn }];
  },
};

// Amazon (Selling Partner API — Brasil fica na região NA)
const AMZ_MKT = 'A2Q3Y263D00KWC';
A.am = {
  nome: 'Amazon', tipo: 'oauth', ok: () => env('AMAZON_APP_ID') && env('AMAZON_CLIENT_ID') && env('AMAZON_CLIENT_SECRET'),
  authUrl: st => `https://sellercentral.amazon.com.br/apps/authorize/consent?${form({ application_id: env('AMAZON_APP_ID'), state: st, redirect_uri: cb('am'), ...(env('AMAZON_BETA') ? { version: 'beta' } : {}) })}`,
  async lwa(body) { return j('https://api.amazon.com/auth/o2/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form({ client_id: env('AMAZON_CLIENT_ID'), client_secret: env('AMAZON_CLIENT_SECRET'), ...body }) }); },
  async callback(q) {
    const t = await this.lwa({ grant_type: 'authorization_code', code: q.spapi_oauth_code, redirect_uri: cb('am') });
    return { access: t.access_token, refresh: t.refresh_token, exp: Date.now() + t.expires_in * 1000, uid: q.selling_partner_id, conta: `Seller ${q.selling_partner_id}` };
  },
  async refresh(a) { const t = await this.lwa({ grant_type: 'refresh_token', refresh_token: a.refresh }); Object.assign(a, { access: t.access_token, exp: Date.now() + t.expires_in * 1000 }); },
  api: (a, p) => j(`https://sellingpartnerapi-na.amazon.com${p}`, { headers: { 'x-amz-access-token': a.access, accept: 'application/json' } }),
  async order(a, id) {
    const o = (await this.api(a, `/orders/v0/orders/${id}`)).payload;
    const it = ((await this.api(a, `/orders/v0/orders/${id}/orderItems`)).payload || {}).OrderItems || [];
    let com = null;
    try {
      const fe = ((await this.api(a, `/finances/v0/orders/${id}/financialEvents`)).payload || {}).FinancialEvents || {};
      let s = 0, any = false;
      (fe.ShipmentEventList || []).forEach(ev => (ev.ShipmentItemList || []).forEach(si => (si.ItemFeeList || []).forEach(f => { any = true; s += Math.abs(+f.FeeAmount.CurrencyAmount || 0); })));
      if (any) com = num(s);
    } catch (e) {}
    return {
      ext: `am:${id}`, ch: 'am', id, t: Date.parse(o.PurchaseDate),
      status: o.OrderStatus === 'Canceled' ? 'cancelado' : o.OrderStatus === 'Pending' ? 'pendente' : 'pago',
      cli: (o.BuyerInfo && o.BuyerInfo.BuyerName) || 'Cliente Amazon',
      items: it.map(i => ({ sku: i.SellerSKU, titulo: i.Title, q: i.QuantityOrdered, unit: num((+(i.ItemPrice || {}).Amount || 0) / (i.QuantityOrdered || 1)) })),
      total: num((o.OrderTotal || {}).Amount), com, frete: 0, liberacao: null,
    };
  },
  async recent(a, since) {
    const r = await this.api(a, `/orders/v0/orders?${form({ MarketplaceIds: AMZ_MKT, LastUpdatedAfter: iso(Math.max(since, Date.now() - 30 * 86400e3)) })}`);
    return ((r.payload || {}).Orders || []).map(o => o.AmazonOrderId);
  },
  webhook: () => [], // Amazon usa sincronização a cada 5 min
};

// Shopify
const SPF_V = '2024-10';
A.shopify = {
  nome: 'Shopify', tipo: 'oauth', pede: 'shop', ok: () => env('SHOPIFY_CLIENT_ID') && env('SHOPIFY_CLIENT_SECRET'),
  authUrl: (st, q) => `https://${q.shop}/admin/oauth/authorize?${form({ client_id: env('SHOPIFY_CLIENT_ID'), scope: 'read_orders,read_products', redirect_uri: cb('shopify'), state: st })}`,
  async callback(q) {
    if (!/^[a-z0-9-]+\.myshopify\.com$/.test(q.shop || '')) throw new Error('Loja Shopify inválida');
    const t = await j(`https://${q.shop}/admin/oauth/access_token`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_id: env('SHOPIFY_CLIENT_ID'), client_secret: env('SHOPIFY_CLIENT_SECRET'), code: q.code }) });
    const a = { access: t.access_token, uid: q.shop, conta: q.shop };
    for (const topic of ['orders/create', 'orders/updated']) { try { await j(`https://${q.shop}/admin/api/${SPF_V}/webhooks.json`, { method: 'POST', headers: { 'x-shopify-access-token': a.access, 'content-type': 'application/json' }, body: JSON.stringify({ webhook: { topic, address: hook('shopify'), format: 'json' } }) }); } catch (e) {} }
    return a;
  },
  norm(o) {
    return {
      ext: `shopify:${o.id}`, ch: 'shopify', id: o.name || String(o.id), t: Date.parse(o.created_at),
      status: o.cancelled_at ? 'cancelado' : /paid|partially_refunded/.test(o.financial_status) ? 'pago' : 'pendente',
      cli: o.customer ? `${o.customer.first_name || ''} ${o.customer.last_name || ''}`.trim() : 'Cliente Shopify',
      items: (o.line_items || []).map(i => ({ sku: i.sku, titulo: i.title, q: i.quantity, unit: +i.price })),
      total: num(o.total_price), com: null, frete: 0, liberacao: null,
    };
  },
  async order(a, id) { return this.norm((await j(`https://${a.uid}/admin/api/${SPF_V}/orders/${id}.json`, { headers: { 'x-shopify-access-token': a.access } })).order); },
  async recent(a, since) {
    const r = await j(`https://${a.uid}/admin/api/${SPF_V}/orders.json?${form({ status: 'any', updated_at_min: iso(since), limit: 50 })}`, { headers: { 'x-shopify-access-token': a.access } });
    return (r.orders || []).map(o => this.norm(o));
  },
  webhook(b, raw, h) {
    if (!safeEq(h['x-shopify-hmac-sha256'] || '', hmacB64(env('SHOPIFY_CLIENT_SECRET'), raw))) return [];
    return [{ match: a => a.uid === h['x-shopify-shop-domain'], order: this.norm(b) }];
  },
};

// Nuvemshop
const NS_API = 'https://api.nuvemshop.com.br/v1';
const nsH = a => ({ authentication: `bearer ${a.access}`, 'user-agent': `BOUT Gestao (${env('NUVEM_EMAIL') || 'contato@bout.com.br'})`, 'content-type': 'application/json' });
A.nuvem = {
  nome: 'Nuvemshop', tipo: 'oauth', ok: () => env('NUVEM_APP_ID') && env('NUVEM_CLIENT_SECRET'),
  authUrl: st => `https://www.nuvemshop.com.br/apps/${env('NUVEM_APP_ID')}/authorize?state=${st}`,
  async callback(q) {
    const t = await j('https://www.tiendanube.com/apps/authorize/token', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_id: env('NUVEM_APP_ID'), client_secret: env('NUVEM_CLIENT_SECRET'), grant_type: 'authorization_code', code: q.code }) });
    const a = { access: t.access_token, uid: String(t.user_id), conta: `Loja ${t.user_id}` };
    for (const event of ['order/created', 'order/paid', 'order/updated', 'order/cancelled']) { try { await j(`${NS_API}/${a.uid}/webhooks`, { method: 'POST', headers: nsH(a), body: JSON.stringify({ event, url: hook('nuvem') }) }); } catch (e) {} }
    return a;
  },
  norm(o) {
    return {
      ext: `nuvem:${o.id}`, ch: 'nuvem', id: String(o.number || o.id), t: Date.parse(o.created_at),
      status: o.status === 'cancelled' ? 'cancelado' : o.payment_status === 'paid' ? 'pago' : 'pendente',
      cli: (o.customer && o.customer.name) || 'Cliente Nuvemshop',
      items: (o.products || []).map(i => ({ sku: i.sku, titulo: i.name, q: +i.quantity, unit: +i.price })),
      total: num(o.total), com: null, frete: 0, liberacao: null,
    };
  },
  async order(a, id) { return this.norm(await j(`${NS_API}/${a.uid}/orders/${id}`, { headers: nsH(a) })); },
  async recent(a, since) { const r = await j(`${NS_API}/${a.uid}/orders?${form({ updated_at_min: iso(since), per_page: 50 })}`, { headers: nsH(a) }); return (r || []).map(o => this.norm(o)); },
  webhook(b, raw, h) {
    const sig = h['x-linkedstore-hmac-sha256'];
    if (sig && !safeEq(sig, hmacHex(env('NUVEM_CLIENT_SECRET'), raw))) return [];
    return b.id ? [{ match: a => a.uid === String(b.store_id), id: b.id }] : [];
  },
};

// WooCommerce (chaves da própria loja)
const wooH = a => ({ authorization: 'Basic ' + Buffer.from(`${a.ck}:${a.cs}`).toString('base64') });
A.woo = {
  nome: 'WooCommerce', tipo: 'chaves', ok: () => true,
  campos: [['url', 'Endereço da loja (https://...)'], ['ck', 'Consumer key'], ['cs', 'Consumer secret']],
  async keys(k) {
    const url = (k.url || '').replace(/\/$/, '');
    if (!/^https:\/\//.test(url)) throw new Error('Use o endereço com https://');
    const a = { url, ck: k.ck, cs: k.cs, uid: url, conta: url.replace(/^https:\/\//, ''), wsec: crypto.randomBytes(16).toString('hex') };
    await j(`${url}/wp-json/wc/v3/orders?per_page=1`, { headers: wooH(a) });
    for (const topic of ['order.created', 'order.updated']) { try { await j(`${url}/wp-json/wc/v3/webhooks`, { method: 'POST', headers: { ...wooH(a), 'content-type': 'application/json' }, body: JSON.stringify({ name: `BOUT ${topic}`, topic, delivery_url: hook('woo'), secret: a.wsec }) }); } catch (e) {} }
    return a;
  },
  norm(o) {
    return {
      ext: `woo:${o.id}`, ch: 'woo', id: String(o.number || o.id), t: Date.parse(o.date_created_gmt ? o.date_created_gmt + 'Z' : o.date_created),
      status: /cancelled|refunded|failed/.test(o.status) ? 'cancelado' : /processing|completed/.test(o.status) ? 'pago' : 'pendente',
      cli: o.billing ? `${o.billing.first_name || ''} ${o.billing.last_name || ''}`.trim() : 'Cliente WooCommerce',
      items: (o.line_items || []).map(i => ({ sku: i.sku, titulo: i.name, q: i.quantity, unit: +i.price })),
      total: num(o.total), com: null, frete: 0, liberacao: null,
    };
  },
  async order(a, id) { return this.norm(await j(`${a.url}/wp-json/wc/v3/orders/${id}`, { headers: wooH(a) })); },
  async recent(a, since) { const r = await j(`${a.url}/wp-json/wc/v3/orders?${form({ modified_after: iso(since), per_page: 50 })}`, { headers: wooH(a) }); return (r || []).map(o => this.norm(o)); },
  webhook(b, raw, h, accs) {
    const a = accs.woo; if (!a || !b.id) return [];
    if (!safeEq(h['x-wc-webhook-signature'] || '', hmacB64(a.wsec, raw))) return [];
    return [{ match: () => true, order: this.norm(b) }];
  },
};

// VTEX (chaves da conta)
const vtH = a => ({ 'x-vtex-api-appkey': a.ak, 'x-vtex-api-apptoken': a.at, accept: 'application/json' });
A.vtex = {
  nome: 'VTEX', tipo: 'chaves', ok: () => true,
  campos: [['conta', 'Nome da conta VTEX'], ['ak', 'App Key'], ['at', 'App Token']],
  async keys(k) {
    if (!/^[a-z0-9-]+$/i.test(k.conta || '')) throw new Error('Nome da conta inválido');
    const a = { uid: k.conta, conta: k.conta, ak: k.ak, at: k.at };
    await j(`https://${a.uid}.vtexcommercestable.com.br/api/oms/pvt/orders?per_page=1`, { headers: vtH(a) });
    return a;
  },
  async order(a, id) {
    const o = await j(`https://${a.uid}.vtexcommercestable.com.br/api/oms/pvt/orders/${id}`, { headers: vtH(a) });
    const c = o.clientProfileData || {};
    return {
      ext: `vtex:${o.orderId}`, ch: 'vtex', id: o.orderId, t: Date.parse(o.creationDate),
      status: /cancel/.test(o.status) ? 'cancelado' : /payment-pending|order-created/.test(o.status) ? 'pendente' : 'pago',
      cli: `${c.firstName || ''} ${c.lastName || ''}`.trim() || 'Cliente VTEX',
      items: (o.items || []).map(i => ({ sku: i.refId || i.id, titulo: i.name, q: i.quantity, unit: (i.sellingPrice || i.price || 0) / 100 })),
      total: num((o.value || 0) / 100), com: null, frete: 0, liberacao: null,
    };
  },
  async recent(a, since) {
    const r = await j(`https://${a.uid}.vtexcommercestable.com.br/api/oms/pvt/orders?${form({ f_creationDate: `creationDate:[${iso(since)} TO ${iso(Date.now())}]`, per_page: 50 })}`, { headers: vtH(a) });
    return (r.list || []).map(o => o.orderId);
  },
  webhook: () => [],
};

// TikTok Shop (Partner API 202309)
const TTS = 'https://open-api.tiktokglobalshop.com';
function ttsSign(p, q, body) {
  const base = Object.keys(q).filter(k => k !== 'sign' && k !== 'access_token').sort().map(k => k + q[k]).join('');
  const sec = env('TIKTOK_APP_SECRET');
  return hmacHex(sec, sec + p + base + (body || '') + sec);
}
A.tk = {
  nome: 'TikTok Shop', tipo: 'oauth', ok: () => env('TIKTOK_APP_KEY') && env('TIKTOK_APP_SECRET') && env('TIKTOK_SERVICE_ID'),
  authUrl: st => `https://services.tiktokshop.com/open/authorize?${form({ service_id: env('TIKTOK_SERVICE_ID'), state: st })}`,
  async tok(q) { const t = await j(`https://auth.tiktok-shops.com/api/v2/token/get?${form({ app_key: env('TIKTOK_APP_KEY'), app_secret: env('TIKTOK_APP_SECRET'), ...q })}`); if (t.code) throw new Error(`TikTok Shop: ${t.message}`); return t.data; },
  async callback(q) {
    const t = await this.tok({ auth_code: q.code, grant_type: 'authorized_code' });
    const a = { access: t.access_token, refresh: t.refresh_token, exp: t.access_token_expire_in * 1000, uid: t.open_id, conta: t.seller_name || 'TikTok Shop' };
    const sh = (await this.api(a, 'GET', '/authorization/202309/shops')).shops || [];
    if (!sh[0]) throw new Error('Nenhuma loja do TikTok Shop autorizada');
    a.cipher = sh[0].cipher; a.conta = sh[0].name || a.conta;
    return a;
  },
  async refresh(a) { const t = await this.tok({ refresh_token: a.refresh, grant_type: 'refresh_token' }); Object.assign(a, { access: t.access_token, refresh: t.refresh_token, exp: t.access_token_expire_in * 1000 }); },
  async api(a, method, p, q = {}, body) {
    const qs = { app_key: env('TIKTOK_APP_KEY'), timestamp: Math.floor(Date.now() / 1000), ...(a.cipher && !p.startsWith('/authorization') ? { shop_cipher: a.cipher } : {}), ...q };
    const b = body ? JSON.stringify(body) : '';
    qs.sign = ttsSign(p, qs, b);
    const r = await j(`${TTS}${p}?${form(qs)}`, { method, headers: { 'x-tts-access-token': a.access, 'content-type': 'application/json' }, ...(b ? { body: b } : {}) });
    if (r.code) throw new Error(`TikTok Shop ${p}: ${r.message}`);
    return r.data || {};
  },
  norm(o) {
    const pay = o.payment || {};
    return {
      ext: `tk:${o.id}`, ch: 'tk', id: String(o.id), t: (o.create_time || 0) * 1000,
      status: o.status === 'CANCELLED' ? 'cancelado' : o.status === 'UNPAID' ? 'pendente' : 'pago',
      cli: (o.recipient_address && o.recipient_address.name) || 'Cliente TikTok Shop',
      items: (o.line_items || []).map(i => ({ sku: i.seller_sku || i.sku_id, titulo: i.product_name, q: 1, unit: +i.sale_price || 0 })),
      total: num(pay.total_amount), com: null, frete: 0, liberacao: null,
    };
  },
  async order(a, id) { return this.norm(((await this.api(a, 'GET', '/order/202309/orders', { ids: id })).orders || [])[0]); },
  async recent(a, since) {
    const r = await this.api(a, 'POST', '/order/202309/orders/search', { page_size: 50 }, { update_time_ge: Math.floor(since / 1000) });
    return (r.orders || []).map(o => this.norm(o));
  },
  // webhook: { type: 1 (pedido), shop_id, data: { order_id } }
  webhook(b, raw, h) {
    const sig = h.authorization;
    if (sig && !safeEq(sig, hmacHex(env('TIKTOK_APP_SECRET'), env('TIKTOK_APP_KEY') + raw))) return [];
    return b.data && b.data.order_id ? [{ match: () => true, id: b.data.order_id }] : [];
  },
};

// WhatsApp Business (Meta · cadastro incorporado / Login for Business)
const GV = 'v21.0', G = `https://graph.facebook.com/${GV}`;
A.wpp = {
  nome: 'WhatsApp Business', tipo: 'oauth', volta: 'expansoes', vendas: false,
  ok: () => env('META_APP_ID') && env('META_APP_SECRET') && env('META_CONFIG_ID'),
  authUrl: st => `https://www.facebook.com/${GV}/dialog/oauth?${form({ client_id: env('META_APP_ID'), redirect_uri: cb('wpp'), state: st, response_type: 'code', config_id: env('META_CONFIG_ID'), override_default_response_type: 'true', extras: JSON.stringify({ setup: {}, featureType: '', sessionInfoVersion: '3' }) })}`,
  async callback(q) {
    const t = await j(`${G}/oauth/access_token?${form({ client_id: env('META_APP_ID'), client_secret: env('META_APP_SECRET'), redirect_uri: cb('wpp'), code: q.code })}`);
    const dbg = await j(`${G}/debug_token?${form({ input_token: t.access_token, access_token: `${env('META_APP_ID')}|${env('META_APP_SECRET')}` })}`);
    const sc = ((dbg.data || {}).granular_scopes || []).find(x => x.scope === 'whatsapp_business_management');
    const waba = sc && sc.target_ids && sc.target_ids[0];
    if (!waba) throw new Error('Nenhuma conta do WhatsApp Business foi autorizada');
    const ph = ((await j(`${G}/${waba}/phone_numbers?access_token=${t.access_token}`)).data || [])[0];
    if (!ph) throw new Error('A conta do WhatsApp Business não tem número cadastrado');
    try { await j(`${G}/${waba}/subscribed_apps`, { method: 'POST', headers: { authorization: `Bearer ${t.access_token}` } }); } catch (e) {}
    return { access: t.access_token, uid: waba, phone: ph.id, conta: `${ph.verified_name || 'WhatsApp'} · ${ph.display_phone_number || ''}`.trim() };
  },
  async send(a, to, text) {
    const num = String(to).replace(/\D/g, '');
    const body = text ? { messaging_product: 'whatsapp', to: num, type: 'text', text: { body: text } }
                      : { messaging_product: 'whatsapp', to: num, type: 'template', template: { name: 'hello_world', language: { code: 'en_US' } } };
    return j(`${G}/${a.phone}/messages`, { method: 'POST', headers: { authorization: `Bearer ${a.access}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  },
  recent: async () => [],
  webhook(b, raw, h) {
    if (env('META_APP_SECRET') && h['x-hub-signature-256'] && !safeEq(h['x-hub-signature-256'], 'sha256=' + hmacHex(env('META_APP_SECRET'), raw))) return [];
    (b.entry || []).forEach(en => (en.changes || []).forEach(c => ((c.value || {}).messages || []).forEach(m => {
      db.msgs = [{ t: Date.now(), de: m.from, texto: (m.text || {}).body || `[${m.type}]` }, ...(db.msgs || [])].slice(0, 100);
      log('wpp', `Mensagem recebida de ${m.from}`);
    })));
    save(); return [];
  },
};

/* ---------- motor de sincronização ---------- */
async function ensure(ch, a) { if (a.exp && a.exp - Date.now() < 5 * 60e3 && A[ch].refresh) { await A[ch].refresh(a); save(); } }
async function pull(ch, id) {
  const a = db.acc[ch]; if (!a) return;
  try { await ensure(ch, a); upsert(await A[ch].order(a, id)); a.err = ''; }
  catch (e) { a.err = e.message; log(ch, `Erro no pedido ${id}: ${e.message}`); }
}
async function sync(ch, full) {
  const a = db.acc[ch]; if (!a) return 0;
  const since = full || !a.last ? Date.now() - 30 * 86400e3 : a.last - 10 * 60e3;
  try {
    await ensure(ch, a);
    const list = await A[ch].recent(a, since);
    for (const x of list) { if (typeof x === 'object') upsert(x); else await pull(ch, x); }
    a.last = Date.now(); a.err = ''; save(); return list.length;
  } catch (e) { a.err = e.message; save(); log(ch, `Erro na sincronização: ${e.message}`); return 0; }
}
const vend = () => Object.keys(db.acc).filter(ch => A[ch] && A[ch].vendas !== false);
setInterval(() => vend().forEach(ch => sync(ch)), 5 * 60e3);
setTimeout(() => vend().forEach(ch => sync(ch)), 5e3);

/* ---------- acesso às integrações herdadas ----------
   Os dados de pedidos da v7 ainda não são separados por empresa. Até o módulo Commerce, só o
   administrador da plataforma (ou uma chamada com APP_KEY) acessa estas rotas. */
const platformAdmin = req => { const s = ONE_AUTH.session(req); return !!(s && s.user.is_platform_admin); };

/* ---------- http ---------- */
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8' };
const send = (res, code, body, h = {}) => { if (res.headersSent) return; res.writeHead(code, { 'content-type': 'application/json', ...h }); res.end(typeof body === 'string' ? body : JSON.stringify(body)); };
const redirect = (res, to) => { res.writeHead(302, { location: to, 'cache-control': 'no-store' }); res.end(); };
const readBody = req => new Promise(r => { let d = ''; req.on('data', c => { d += c; if (d.length > 2e6) req.destroy(); }); req.on('end', () => r(d)); });
const authed = (req, q) => platformAdmin(req) || (APP_KEY ? safeEq(req.headers['x-bout-key'] || q.key || '', APP_KEY) : false);

function status() {
  const out = {};
  for (const [ch, ad] of Object.entries(A)) {
    const a = db.acc[ch];
    out[ch] = { nome: ad.nome, tipo: ad.tipo, vendas: ad.vendas !== false, campos: ad.campos || null, pede: ad.pede || null, configurado: !!ad.ok(), conectado: !!a, conta: a ? a.conta : '', ultima: a ? a.last || 0 : 0, erro: a ? a.err || '' : '' };
  }
  return out;
}

http.createServer(async (req, res) => {
  const u = new URL(req.url, PUBLIC_URL), q = Object.fromEntries(u.searchParams), p = u.pathname;
  try {
    if (p.startsWith('/api/')) {
      const [, , ch, act] = p.split('/');
      // rotas públicas (vêm das plataformas)
      if (A[ch] && act === 'callback') {
        const st = takeState(q.state);
        if (!st || st.ch !== ch) return redirect(res, `/entrar#conexoes?erro=${encodeURIComponent('Sessão expirada, tente conectar de novo')}`);
        try { db.acc[ch] = await A[ch].callback({ ...q, ...(st.shop ? { shop: q.shop || st.shop } : {}) }); save(); log(ch, `Conectado: ${db.acc[ch].conta}`); sync(ch, true); return redirect(res, `/entrar#${A[ch].volta || 'conexoes'}?ok=${ch}`); }
        catch (e) { log(ch, `Falha ao conectar: ${e.message}`); return redirect(res, `/entrar#${A[ch].volta || 'conexoes'}?erro=${encodeURIComponent(e.message)}`); }
      }
      if (A[ch] && act === 'webhook' && req.method === 'GET') {
        const ok = q['hub.mode'] === 'subscribe' && env('WA_VERIFY_TOKEN') && q['hub.verify_token'] === env('WA_VERIFY_TOKEN');
        res.writeHead(ok ? 200 : 403, { 'content-type': 'text/plain' }); return res.end(ok ? q['hub.challenge'] : 'forbidden');
      }
      if (A[ch] && act === 'webhook') {
        const raw = await readBody(req); send(res, 200, { ok: 1 });
        let b = {}; try { b = JSON.parse(raw || '{}'); } catch (e) {}
        const jobs = A[ch].webhook(b, raw, Object.fromEntries(Object.entries(req.headers)), db.acc) || [];
        for (const jb of jobs) { const a = db.acc[ch]; if (!a || !jb.match(a)) continue; if (jb.order) upsert(jb.order); else await pull(ch, jb.id); }
        return;
      }
      // Página pública de agendamento (sem login; captcha e limite de tentativas)
      if (p.startsWith('/api/public/agenda/')) return await require('./server/schedule').publicApi(req, res, p);
      // Foto e vídeo de publicação agendada: a Meta baixa por este link (código aleatório) para publicar no Instagram
      if (p.startsWith('/api/public/midia/')) return await require('./server/marketing-media').publicApi(req, res, p);
      // Link público de aprovação de orçamento (BOUT Operations)
      if (p.startsWith('/api/public/os/')) return await require('./server/operations').publicApi(req, res, p);
    if (p.startsWith('/api/public/orc/')) return await require('./server/budgets').publicApi(req, res, p);
      // Portal do paciente (BOUT Health)
      // BOUT Pet: acompanhamento, fotos e agendamento online
      if (/^\/api\/public\/(pet-foto|pet-avatar|acompanhar-pet|petshop)\//.test(p)) return await require('./server/pet').publicApi(req, res, p);
      // Cardápio digital por QR (BOUT Restaurant)
      if (p.startsWith('/api/public/cardapio')) return await require('./server/restaurant').publicApi(req, res, p);
      if (p.startsWith('/api/public/paciente/')) return await require('./server/health').publicApi(req, res, p);
      if (p.startsWith('/api/public/anamnese/')) return await require('./server/health-clinical').publicApi(req, res, p);
      // Link do aluno (BOUT Personal): ficha publicada e registro do próprio treino
      if (p.startsWith('/api/public/treino/')) return await require('./server/fitness').publicApi(req, res, p);
      // Plano alimentar do paciente (BOUT Health · Nutricionista): só a versão liberada, com o PDF
      if (p.startsWith('/api/public/plano/')) return await require('./server/nutrition').publicApi(req, res, p);
      // Link do tutor (BOUT Pet · Veterinário): documentos liberados e carteira de vacinas dos seus animais
      if (p.startsWith('/api/public/tutor/')) return await require('./server/vet').publicApi(req, res, p);
      // BOUT Inbox: webhook oficial do WhatsApp Business (Cloud API), assinado com o app secret de cada canal
      // Volta do login do WhatsApp Business (Atendimento): cria o canal da empresa
      if (p === '/api/public/inbox/whatsapp-login') { try { return await require('./server/whatsapp-login').callback(req, res); } catch (e) { return send(res, e.status || 500, { erro: e.status ? e.message : 'Erro interno' }); } }
      if (p === '/api/public/inbox/whatsapp') { try { return await require('./server/inbox').webhook(req, res); } catch (e) { return send(res, e.status || 500, { erro: e.status ? e.message : 'Erro interno' }); } }
      // Instagram: retorno do login (OAuth) e webhook do Direct, assinado com a chave secreta do app
      if (p.startsWith('/api/public/instagram/')) { try { return await require('./server/instagram').publicApi(req, res, p); } catch (e) { return send(res, e.status || 500, { erro: e.status ? e.message : 'Erro interno' }); } }
      // BOUT Website: página pública da empresa e formulários (contato / orçamento)
      // BOUT Commerce: retorno da autorização da conta do Mercado Livre (OAuth)
      if (p.startsWith('/api/public/commerce/')) return await require('./server/commerce').publicApi(req, res, p);
      if (p.startsWith('/api/public/site/')) return await require('./server/website').publicApi(req, res, p);
      if (p === '/api/public/apresentacao') return await require('./server/presentation').publicApi(req, res, p);
      // Pagamentos: aviso do gateway (autenticado por token, sem sessão)
      if (p === '/api/billing/webhook' && req.method === 'POST') return await ONE_BILLING.webhook(req, res);
      // BOUT Business: autenticação e API (com proteção contra requisições de outros sites)
      if (p.startsWith('/api/auth/') || p.startsWith('/api/v1/')) {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          const origin = req.headers.origin;
          if (origin && new URL(origin).host !== req.headers.host) return send(res, 403, { erro: 'Origem não permitida' });
          // única exceção ao JSON: partes de vídeo da BOUT Academy e da mídia do Marketing (binário, só PUT, com cabeçalho próprio do app)
          const videoChunk = req.method === 'PUT' && (/^\/api\/v1\/(academy\/edit|admin\/academy)\/videos\/[0-9a-f-]{36}\/chunk$/.test(p) || /^\/api\/v1\/marketing\/media\/[0-9a-f-]{36}\/chunk$/.test(p)) && req.headers['content-type'] === 'application/octet-stream' && req.headers['x-bout-upload'] === '1';
          if (!videoChunk && !/application\/json/.test(req.headers['content-type'] || '') && req.headers['content-length'] !== '0' && req.method !== 'DELETE') return send(res, 415, { erro: 'Use JSON' });
        }
        try { return p.startsWith('/api/auth/') ? await ONE_AUTH.routes(req, res, p) : await ONE_API.handle(req, res, p); }
        catch (e) {
          if (e instanceof HttpError) return send(res, e.status, { erro: e.message, ...(e.extra || {}) });
          if (/constraint/i.test(e.message || '')) { console.error(e); return send(res, 409, { erro: 'Os dados não passaram na validação do banco' }); }
          throw e;
        }
      }
      if (!authed(req, q)) return send(res, 401, { erro: 'Faça login para continuar' });
      if (p === '/api/status') { const s = ONE_AUTH.session(req); return send(res, 200, { server: true, protegido: !!APP_KEY, user: s ? ONE_AUTH.pubUser(s.user) : null, canais: status() }); }
      if (p === '/api/orders') { const since = +q.since || 0; return send(res, 200, { agora: Date.now(), pedidos: Object.values(db.orders).filter(o => o.upd > since) }); }
      if (p === '/api/log') return send(res, 200, db.log.slice(0, 50));
      if (A[ch] && act === 'connect') {
        if (!A[ch].ok()) return redirect(res, `/entrar#conexoes?erro=${encodeURIComponent(`Credenciais da ${A[ch].nome} não configuradas no servidor`)}`);
        if (A[ch].pede === 'shop' && !/^[a-z0-9-]+\.myshopify\.com$/.test(q.shop || '')) return redirect(res, `/entrar#conexoes?erro=${encodeURIComponent('Informe a loja no formato sualoja.myshopify.com')}`);
        return redirect(res, A[ch].authUrl(newState(ch, q.shop ? { shop: q.shop } : {}), q));
      }
      if (A[ch] && act === 'keys' && req.method === 'POST') {
        try { db.acc[ch] = await A[ch].keys(JSON.parse(await readBody(req))); save(); log(ch, `Conectado: ${db.acc[ch].conta}`); sync(ch, true); return send(res, 200, { ok: 1, conta: db.acc[ch].conta }); }
        catch (e) { return send(res, 400, { erro: e.message }); }
      }
      if (ch === 'wpp' && act === 'send' && req.method === 'POST') {
        const a = db.acc.wpp; if (!a) return send(res, 400, { erro: 'WhatsApp Business não conectado' });
        try { const b = JSON.parse(await readBody(req)); await A.wpp.send(a, b.to, b.text); log('wpp', `Mensagem enviada para ${b.to}`); return send(res, 200, { ok: 1 }); }
        catch (e) { return send(res, 400, { erro: e.message }); }
      }
      if (ch === 'wpp' && act === 'msgs') return send(res, 200, db.msgs || []);
      if (A[ch] && act === 'sync' && req.method === 'POST') return send(res, 200, { ok: 1, n: await sync(ch, q.full === '1') });
      if (A[ch] && act === 'disconnect' && req.method === 'POST') { delete db.acc[ch]; save(); log(ch, 'Desconectado'); return send(res, 200, { ok: 1 }); }
      return send(res, 404, { erro: 'Rota não encontrada' });
    }
    // página pública (Google), app em /entrar, robots, sitemap e verificação de saúde
    if (p === '/' && req.method === 'GET') { if (ONE_AUTH.session(req)) return redirect(res, '/entrar'); return ONE_SITE.home(req, res); }
    if (p === '/robots.txt') return ONE_SITE.robots(req, res);
    if (p === '/sitemap.xml') return ONE_SITE.sitemap(req, res);
    if (p === '/privacidade' && req.method === 'GET') return ONE_SITE.privacy(req, res);
    if (p === '/healthz') { ONE_DB.get('SELECT 1'); return send(res, 200, { ok: true }); }
    if (p === '/index.html') return redirect(res, '/entrar');
    // Apresentação da BOUT: história, expansão e segmentos atendidos (já com os números do catálogo)
    if (p === '/apresentacao.html') return redirect(res, '/apresentacao');
    if (p === '/apresentacao' || p === '/apresentacao/') return fs.readFile(path.join(PUBLIC_DIR, 'apresentacao.html'), 'utf8', (e, tpl) => {
      if (e) return send(res, 404, 'not found', { 'content-type': 'text/plain' });
      let html; try { html = require('./server/presentation').pageHtml(tpl); } catch (x) { console.error(x); return send(res, 500, 'erro', { 'content-type': 'text/plain' }); }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache', ...SECURITY_HEADERS,
        'content-security-policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'" });
      res.end(html);
    });
    // BOUT Website: /site/<endereço> (pode ser indexada pelo Google; a prévia usa ?previa=1 e exige login)
    if (/^\/site\/[a-z0-9-]{3,40}\/?$/.test(p)) return fs.readFile(path.join(PUBLIC_DIR, 'pagina.html'), (e, data) => {
      if (e) return send(res, 404, 'not found', { 'content-type': 'text/plain' });
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache', ...SECURITY_HEADERS, ...(q.previa ? { 'x-robots-tag': 'noindex' } : {}),
        'content-security-policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'" });
      res.end(data);
    });
    // Página pública de agendamento de cada empresa: /agendar/<endereço>
    // Aprovação de orçamento: /os/<código>
    const pubPage = /^\/agendar\/[a-z0-9-]{3,40}\/?$/.test(p) ? 'agendar.html' : /^\/(os|orc)\/[A-Za-z0-9_-]{20,60}\/?$/.test(p) ? 'os.html' : /^\/paciente\/[A-Za-z0-9_-]{20,60}\/?$/.test(p) ? 'paciente.html' : /^\/anamnese\/[A-Za-z0-9_-]{20,60}\/?$/.test(p) ? 'anamnese.html' : /^\/treino\/[A-Za-z0-9_-]{20,60}\/?$/.test(p) ? 'treino.html' : /^\/plano\/[A-Za-z0-9_-]{20,60}\/?$/.test(p) ? 'plano.html' : /^\/tutor\/[A-Za-z0-9_-]{20,60}\/?$/.test(p) ? 'tutor.html' : /^\/cardapio\/[A-Za-z0-9_-]{16,40}\/?$/.test(p) ? 'cardapio.html' : /^\/acompanhar-pet\/[A-Za-z0-9_-]{16,40}\/?$/.test(p) ? 'acompanhar-pet.html' : /^\/petshop\/[a-z0-9-]{3,40}\/?$/.test(p) ? 'petshop.html' : null;
    if (pubPage) return fs.readFile(path.join(PUBLIC_DIR, pubPage), (e, data) => {
      if (e) return send(res, 404, 'not found', { 'content-type': 'text/plain' });
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache', ...SECURITY_HEADERS, 'x-robots-tag': 'noindex',
        'content-security-policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'" });
      res.end(data);
    });
    // arquivos do app
    let f; try { f = path.normalize(path.join(PUBLIC_DIR, p === '/entrar' ? 'index.html' : decodeURIComponent(p))); } catch (e) { return send(res, 400, 'bad request', { 'content-type': 'text/plain' }); }
    if (!f.startsWith(PUBLIC_DIR + path.sep) || /package\.json$/.test(f)) return send(res, 404, 'not found', { 'content-type': 'text/plain' });
    fs.readFile(f, (e, data) => {
      if (e) return send(res, 404, 'not found', { 'content-type': 'text/plain' });
      res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'cache-control': /\.(html|js|css|webmanifest)$/.test(f) ? 'no-cache' : 'public, max-age=3600', ...SECURITY_HEADERS,
        ...(p === '/entrar' ? { 'x-robots-tag': 'noindex, nofollow' } : {}),
        ...(/\.html$/.test(f) ? { 'content-security-policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self'; frame-src https://www.youtube-nocookie.com https://player.vimeo.com; frame-ancestors 'none'; base-uri 'self'; form-action 'self'" } : {}) });
      res.end(data);
    });
  } catch (e) { console.error(e); send(res, 500, { erro: 'Erro interno. Tente de novo em instantes.' }); }
}).listen(PORT, () => { ONE_JOBS.start(DATA_DIR); console.log(`BOUT Business em ${PUBLIC_URL} (porta ${PORT})${APP_KEY ? '' : ' — ATENÇÃO: defina APP_KEY para proteger o primeiro cadastro'}`); });
