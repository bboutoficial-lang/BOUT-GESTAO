'use strict';
// BOUT Commerce · Shopee direto do BOUT (Shopee Open Platform v2, app parceiro da BOUT: SHOPEE_PARTNER_ID/SHOPEE_PARTNER_KEY).
// Cada empresa autoriza a própria loja (OAuth da Shopee). Pedidos (com taxas reais do repasse quando a Shopee informa),
// importar anúncios, publicar com fotos, preço/situação/estoque e estoque automático. Sem as chaves ou sem a loja
// autorizada, as rotas recusam com a explicação — nada é simulado.
const crypto = require('crypto');
const D = require('./db');
const { fail, readJson, rateLimit, ipOf, send, V, HttpError } = require('./http');
const { need, companyModules } = require('./access');
const audit = require('./audit');

let K = null; // internos do commerce.js
const c100 = v => Math.round((Number(v) || 0) * 100);
const TZ = -3 * 36e5;
const SP = {
  configured: () => !!(process.env.SHOPEE_PARTNER_ID && process.env.SHOPEE_PARTNER_KEY),
  host: () => (process.env.SHOPEE_HOST || 'https://partner.shopeemobile.com').replace(/\/$/, ''),
  redirect: () => (process.env.PUBLIC_URL || '').replace(/\/$/, '') + '/api/public/commerce/shopee/callback',
  // assinatura oficial: HMAC-SHA256(partner_key, partner_id + caminho + timestamp [+ access_token + shop_id])
  signed(path, shop) {
    const ts = Math.floor(Date.now() / 1000), pid = process.env.SHOPEE_PARTNER_ID;
    const base = pid + path + ts + (shop ? shop.token + shop.id : '');
    return { partner_id: pid, timestamp: String(ts), sign: crypto.createHmac('sha256', process.env.SHOPEE_PARTNER_KEY).update(base).digest('hex'), ...(shop ? { access_token: shop.token, shop_id: String(shop.id) } : {}) };
  },
  async call(path, { shop, method = 'GET', query = {}, json, body } = {}) {
    const q = new URLSearchParams(SP.signed(path, shop));
    for (const [k, v] of Object.entries(query)) for (const x of [].concat(v)) q.append(k, String(x));
    let r;
    try { r = await fetch(`${SP.host()}${path}?${q}`, { method, headers: { accept: 'application/json', ...(json ? { 'content-type': 'application/json' } : {}) }, body: json ? JSON.stringify(json) : body, signal: AbortSignal.timeout(30000) }); }
    catch (_) { throw new HttpError(502, 'Não foi possível falar com a Shopee. Tente de novo em instantes.'); }
    let j = {}; try { j = await r.json(); } catch (_) {}
    if (!r.ok || j.error) throw Object.assign(new HttpError(502, `Shopee recusou: ${String(j.message || j.error || r.status).slice(0, 300)}`), { code: j.error || r.status });
    return j;
  },
};

async function shopOf(ch) {
  const t = K.tokensOf(ch); if (!t) throw new HttpError(409, 'A conexão com a Shopee não abre mais. Conecte de novo.');
  if (!(ch.token_expires_at && ch.token_expires_at > new Date().toISOString())) {
    // a Shopee troca também o refresh_token a cada renovação: o novo é guardado
    const n = await SP.call('/api/v2/auth/access_token/get', { method: 'POST', json: { refresh_token: t.refresh, shop_id: Number(ch.ext_user_id), partner_id: Number(process.env.SHOPEE_PARTNER_ID) } });
    K.saveTokens(ch, { access_token: n.access_token, refresh_token: n.refresh_token || t.refresh, expires_in: n.expire_in });
    return { id: ch.ext_user_id, token: n.access_token };
  }
  return { id: ch.ext_user_id, token: t.access };
}
function spChannel(ctx, id) {
  const ch = K.chanOf(ctx, id);
  if (ch.kind !== 'shopee') fail(400, 'Este canal não é da Shopee');
  if (!SP.configured()) fail(409, 'A integração com a Shopee ainda não foi configurada pela BOUT. Enquanto isso, lance os pedidos à mão ou importe a planilha.');
  if (!ch.token_enc || !ch.ext_user_id) fail(409, 'Conecte a loja da Shopee primeiro (aba Canais).');
  return ch;
}

/* ---------- pedidos ---------- */
const SP_STATUS = { UNPAID: 'pending', READY_TO_SHIP: 'paid', PROCESSED: 'paid', RETRY_SHIP: 'paid', SHIPPED: 'shipped', TO_CONFIRM_RECEIVE: 'shipped', COMPLETED: 'delivered', CANCELLED: 'canceled', TO_RETURN: 'returned' };
async function syncOrders(ctx, ch) {
  const cid = ctx.company.id, startedAt = new Date().toISOString(), now = Math.floor(Date.now() / 1000);
  // a Shopee aceita janelas de até 15 dias; primeira vez: últimos 30 dias em duas janelas
  const since = Math.max(ch.last_sync_at ? Math.floor(Date.parse(ch.last_sync_at) / 1000) - 86400 : now - 30 * 86400, now - 30 * 86400);
  let created = 0, updated = 0, warnings = 0, stock = { pushed: 0, errors: 0 };
  try {
    const shop = await shopOf(ch), fresh = D.get('SELECT * FROM cm_channels WHERE id=?', ch.id), seen = new Set();
    for (let from = since; from < now; from += 15 * 86400) {
      const to = Math.min(now, from + 15 * 86400); let cursor = '';
      for (let page = 0; page < 20; page++) {
        const r = (await SP.call('/api/v2/order/get_order_list', { shop, query: { time_range_field: 'update_time', time_from: from, time_to: to, page_size: 50, cursor } })).response || {};
        for (const o of r.order_list || []) if (o.order_sn) seen.add(String(o.order_sn));
        if (!r.more || !r.next_cursor) break; cursor = r.next_cursor;
      }
    }
    const sns = [...seen];
    for (let i = 0; i < sns.length; i += 50) {
      const det = ((await SP.call('/api/v2/order/get_order_detail', { shop, query: { order_sn_list: sns.slice(i, i + 50).join(','), response_optional_fields: 'buyer_username,item_list,total_amount' } })).response || {}).order_list || [];
      for (const so of det) {
        const st = SP_STATUS[so.order_status]; if (!st || !so.order_sn) continue;   // IN_CANCEL etc.: espera a Shopee decidir
        const ext = String(so.order_sn).slice(0, 60);
        const existing = D.get('SELECT * FROM cm_orders WHERE company_id=? AND channel_id=? AND external_id=?', cid, ch.id, ext);
        if (existing) {
          if (existing.status === st || !K.NEXT[existing.status].includes(st)) continue;
          D.tx(() => { warnings += K.transition(ctx, existing, st, { soft: true, reason: st === 'canceled' ? 'Cancelado na Shopee' : st === 'returned' ? 'Devolução na Shopee' : null }).warnings.length; }); updated++;
          continue;
        }
        const items = (so.item_list || []).map(it => {
          const sku = String(it.model_sku || it.item_sku || '').trim().slice(0, 60) || null;
          const listing = it.item_id ? D.get('SELECT id FROM cm_listings WHERE company_id=? AND channel_id=? AND external_id=? AND archived_at IS NULL', cid, ch.id, String(it.item_id)) : null;
          const prod = !listing && sku ? D.get('SELECT id FROM stk_products WHERE company_id=? AND sku=? AND archived_at IS NULL', cid, sku) : null;
          return { listing_id: listing ? listing.id : null, product_id: listing ? null : prod ? prod.id : null, title: String(it.item_name || 'Item da Shopee').slice(0, 200), sku, qty: Math.max(1, Number(it.model_quantity_purchased) || 1), unit_price_cents: c100(it.model_discounted_price || it.model_original_price) };
        });
        if (!items.length) continue;
        // taxas reais do repasse (quando a Shopee já calculou); se não, fica a comissão cadastrada no canal
        let fees = {};
        if (st !== 'pending' && st !== 'canceled') {
          try { const inc = ((await SP.call('/api/v2/payment/get_escrow_detail', { shop, query: { order_sn: so.order_sn } })).response || {}).order_income || {};
            if (inc.commission_fee !== undefined) fees = { commission_cents: c100(inc.commission_fee) + c100(inc.service_fee), fees_cents: c100(inc.seller_transaction_fee || inc.transaction_fee) };
          } catch (_) {}
        }
        D.tx(() => {
          const built = K.buildOrder(ctx, fresh, items, fees);
          const o = K.insertOrder(ctx, fresh, built, { status: 'pending', order_date: new Date((Number(so.create_time) || now) * 1000 + TZ).toISOString().slice(0, 10), customer_name: so.buyer_username ? String(so.buyer_username).slice(0, 160) : null, external_id: ext, source: 'shopee' });
          warnings += K.walk(ctx, o, st, { soft: true, reason: st === 'canceled' ? 'Cancelado na Shopee' : st === 'returned' ? 'Devolução na Shopee' : null }).length;
        });
        created++;
      }
    }
    stock = await pushStock(ctx, fresh, shop);
    D.run("UPDATE cm_channels SET sync_status='connected', last_sync_at=?, last_error=NULL, updated_at=? WHERE id=?", startedAt, D.now(), ch.id);
  } catch (e) {
    D.run("UPDATE cm_channels SET sync_status='error', last_error=?, updated_at=? WHERE id=?", String(e.message).slice(0, 300), D.now(), ch.id);
    throw e;
  }
  return { created, updated, warnings, stock_pushed: stock.pushed, stock_errors: stock.errors };
}

/* ---------- anúncios ---------- */
const FROM_SP = { NORMAL: 'active', UNLIST: 'paused' };
const qtyOf = (cid, pid) => require('./commerce-ml').qtyOf(cid, pid);
const pushErr = (l, e) => D.run('UPDATE cm_listings SET last_push_error=?, updated_at=? WHERE id=?', String(e.message).slice(0, 300), D.now(), l.id);
const variationsErr = () => fail(409, 'Anúncio com variações (tamanho, cor…): ajuste preço e estoque de cada variação na Shopee.');

async function importListings(ctx, ch, createProducts) {
  const cid = ctx.company.id, shop = await shopOf(ch), ids = [];
  for (let off = 0, page = 0; page < 20; page++) {
    const r = (await SP.call('/api/v2/product/get_item_list', { shop, query: { offset: off, page_size: 100, item_status: ['NORMAL', 'UNLIST'] } })).response || {};
    for (const it of r.item || []) if (it.item_id) ids.push(String(it.item_id));
    if (!r.has_next_page) break; off = r.next_offset;
  }
  let created = 0, updated = 0, products = 0; const unmatched = [];
  for (let i = 0; i < ids.length; i += 50) {
    const list = ((await SP.call('/api/v2/product/get_item_base_info', { shop, query: { item_id_list: ids.slice(i, i + 50).join(',') } })).response || {}).item_list || [];
    for (const it of list) {
      const ext = String(it.item_id).slice(0, 60), title = String(it.item_name || ext).slice(0, 160), sku = String(it.item_sku || '').trim().slice(0, 60) || null;
      const pi = (it.price_info || [])[0] || {}, price = c100(pi.current_price || pi.original_price), vari = it.has_model ? 1 : 0;
      const status = FROM_SP[it.item_status] || 'closed', qty = ((it.stock_info_v2 || {}).summary_info || {}).total_available_stock;
      D.tx(() => {
        const ex = D.get('SELECT id FROM cm_listings WHERE company_id=? AND channel_id=? AND external_id=?', cid, ch.id, ext);
        if (ex) { D.run('UPDATE cm_listings SET title=?, price_cents=CASE WHEN ?>0 THEN ? ELSE price_cents END, status=?, ext_status=?, ext_variations=?, archived_at=NULL, updated_at=? WHERE id=?', title, price, price, status, String(it.item_status || '').slice(0, 30) || null, vari, D.now(), ex.id); updated++; return; }
        let p = sku ? D.get('SELECT id FROM stk_products WHERE company_id=? AND sku=? AND archived_at IS NULL', cid, sku) : null;
        if (!p && createProducts && !vari) {
          const psku = sku || 'SHP-' + ext;
          if (!D.get('SELECT 1 FROM stk_products WHERE company_id=? AND sku=?', cid, psku)) {
            p = { id: D.uuid() }; const t = D.now();
            D.run("INSERT INTO stk_products (id, company_id, name, sku, unit, price_cents, avg_cost_cents, notes, created_at, updated_at) VALUES (?,?,?,?,'UN',?,0,?,?,?)", p.id, cid, title, psku, price || null, 'Criado ao importar da Shopee: informe o custo e dê entrada no estoque', t, t);
            products++;
          }
        }
        if (!p || price <= 0) { unmatched.push({ id: ext, title, sku, variations: !!vari }); return; }
        const t = D.now();
        D.run('INSERT INTO cm_listings (id, company_id, channel_id, product_id, title, external_id, price_cents, status, ext_status, ext_variations, sync_stock, pushed_qty, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,0,?,?,?)',
          D.uuid(), cid, ch.id, p.id, title, ext, price, status, String(it.item_status || '').slice(0, 30) || null, vari, Number.isInteger(qty) ? qty : null, t, t);
        created++;
      });
    }
  }
  return { found: ids.length, created, updated, products_created: products, unmatched: unmatched.slice(0, 50), unmatched_total: unmatched.length };
}
async function pushListing(ctx, l, shop) {
  if (l.ext_variations) variationsErr();
  const item_id = Number(l.external_id), qty = l.sync_stock ? qtyOf(ctx.company.id, l.product_id) : null;
  try {
    await SP.call('/api/v2/product/update_price', { shop, method: 'POST', json: { item_id, price_list: [{ original_price: l.price_cents / 100 }] } });
    if (qty !== null) await SP.call('/api/v2/product/update_stock', { shop, method: 'POST', json: { item_id, stock_list: [{ seller_stock: [{ stock: qty }] }] } });
    await SP.call('/api/v2/product/unlist_item', { shop, method: 'POST', json: { item_list: [{ item_id, unlist: l.status !== 'active' }] } });
    D.run('UPDATE cm_listings SET pushed_qty=COALESCE(?, pushed_qty), ext_status=?, last_push_at=?, last_push_error=NULL, updated_at=? WHERE id=?', qty, l.status === 'active' ? 'NORMAL' : 'UNLIST', D.now(), D.now(), l.id);
    return { qty };
  } catch (e) { pushErr(l, e); throw e; }
}
async function pushStock(ctx, ch, shop) {
  const cid = ctx.company.id; let pushed = 0, errors = 0;
  const L = D.all("SELECT * FROM cm_listings WHERE company_id=? AND channel_id=? AND external_id IS NOT NULL AND archived_at IS NULL AND sync_stock=1 AND ext_variations=0 AND status<>'closed'", cid, ch.id);
  if (!L.length) return { pushed, errors };
  shop = shop || await shopOf(ch);
  for (const l of L) {
    const q = qtyOf(cid, l.product_id); if (q === l.pushed_qty) continue;
    try { await SP.call('/api/v2/product/update_stock', { shop, method: 'POST', json: { item_id: Number(l.external_id), stock_list: [{ seller_stock: [{ stock: q }] }] } }); D.run('UPDATE cm_listings SET pushed_qty=?, last_push_at=?, last_push_error=NULL WHERE id=?', q, D.now(), l.id); pushed++; }
    catch (e) { pushErr(l, e); errors++; }
  }
  return { pushed, errors };
}

/* ---------- publicar ---------- */
const DATA_IMG = /^data:(image\/(?:jpeg|png));base64,([A-Za-z0-9+/=]+)$/;
async function publish(ctx, req, l, b) {
  const cid = ctx.company.id, ch = spChannel(ctx, l.channel_id);
  if (l.external_id) fail(409, 'Este anúncio já está ligado a um anúncio da Shopee. Use "Atualizar na Shopee".');
  const p = D.get('SELECT * FROM stk_products WHERE id=? AND company_id=?', l.product_id, cid);
  const category = Number(b.category_id); if (!Number.isInteger(category) || category <= 0) fail(400, 'Escolha a categoria');
  const weight = Number(String(b.weight_kg ?? '').replace(',', '.')); if (!(weight > 0 && weight <= 300)) fail(400, 'Informe o peso do pacote em kg (ex.: 0,3)');
  const desc = V.str(b.description, { name: 'Descrição', min: 20, max: 5000, required: true });
  const brand = V.str(b.brand, { name: 'Marca', max: 60 });
  const pics = Array.isArray(b.pictures) ? b.pictures : []; if (!pics.length || pics.length > 9) fail(400, 'Envie de 1 a 9 fotos');
  const files = pics.map((s, i) => { const m = DATA_IMG.exec(String(s)); if (!m) fail(400, `Foto ${i + 1} inválida (use JPG ou PNG)`); const buf = Buffer.from(m[2], 'base64'); if (buf.length > 2e6) fail(400, `Foto ${i + 1} muito grande`); return { type: m[1], buf }; });
  const qty = qtyOf(cid, l.product_id); if (qty < 1) fail(409, `Sem saldo de ${p.name} no estoque. Dê entrada no produto antes de anunciar.`);
  const shop = await shopOf(ch), warnings = [];
  const logistics = (((await SP.call('/api/v2/logistics/get_channel_list', { shop })).response || {}).logistics_channel_list || []).filter(x => x.enabled).map(x => ({ logistic_id: x.logistics_channel_id, enabled: true }));
  if (!logistics.length) fail(409, 'A loja não tem nenhuma forma de envio ativa na Shopee. Ative uma em Configurações de envio da Shopee.');
  const images = [];
  for (const f of files) {
    const fd = new FormData(); fd.append('image', new Blob([f.buf], { type: f.type }), 'foto.' + f.type.split('/')[1]);
    const r = (await SP.call('/api/v2/media_space/upload_image', { method: 'POST', body: fd })).response || {};
    const id = r.image_info && r.image_info.image_id; if (!id) fail(502, 'A Shopee não aceitou a foto'); images.push(id);
  }
  const it = (await SP.call('/api/v2/product/add_item', { shop, method: 'POST', json: {
    item_name: l.title.slice(0, 120), description: desc, original_price: l.price_cents / 100, seller_stock: [{ stock: qty }], weight, category_id: category, image: { image_id_list: images },
    logistic_info: logistics, item_sku: p.sku, condition: 'NEW', item_status: 'NORMAL', brand: brand ? { brand_id: 0, original_brand_name: brand } : { brand_id: 0, original_brand_name: 'NoBrand' } } })).response || {};
  if (!it.item_id) fail(502, 'A Shopee não devolveu o código do anúncio');
  D.run("UPDATE cm_listings SET external_id=?, ext_status='NORMAL', ext_variations=0, sync_stock=1, pushed_qty=?, last_push_at=?, last_push_error=NULL, updated_at=? WHERE id=?", String(it.item_id), qty, D.now(), D.now(), l.id);
  K.LOG(ctx, req, 'commerce.shopee_publish', 'cm_listing', l.id, { item: it.item_id, category, qty });
  if (l.title.length > 120) warnings.push('O título foi cortado em 120 caracteres (limite da Shopee).');
  return { item_id: String(it.item_id), warnings };
}

/* ---------- conexão (rota pública de retorno) ---------- */
async function callback(req, res) {
  rateLimit('cmsp:' + ipOf(req), 30, 6e4);
  const q = new URL(req.url, 'http://x').searchParams, back = (k, v) => { res.writeHead(302, { location: `/entrar#/vendas-online?aba=canais&${k}=${encodeURIComponent(v)}` }); res.end(); };
  const st = q.get('state') && D.get('SELECT * FROM cm_oauth_states WHERE state=?', String(q.get('state')));
  if (st) D.run('DELETE FROM cm_oauth_states WHERE state=?', st.state);
  if (!st || st.expires_at < new Date().toISOString()) return back('erro', 'Sessão expirada. Clique em Conectar de novo.');
  const code = q.get('code'), shopId = q.get('shop_id');
  if (!code || !/^\d{1,20}$/.test(shopId || '')) return back('erro', 'A Shopee não autorizou a conexão.');
  const ch = D.get("SELECT * FROM cm_channels WHERE id=? AND company_id=? AND kind='shopee' AND archived_at IS NULL", st.channel_id, st.company_id);
  if (!ch) return back('erro', 'Canal não encontrado.');
  try {
    const other = D.get("SELECT 1 FROM cm_channels WHERE kind='shopee' AND ext_user_id=? AND archived_at IS NULL AND id<>?", shopId, ch.id);
    if (other) return back('erro', 'Essa loja da Shopee já está conectada em outra empresa ou canal.');
    const t = await SP.call('/api/v2/auth/token/get', { method: 'POST', json: { code, shop_id: Number(shopId), partner_id: Number(process.env.SHOPEE_PARTNER_ID) } });
    if (!t.access_token) throw new Error('A Shopee não devolveu o acesso.');
    let name = `Loja ${shopId}`;
    try { const info = await SP.call('/api/v2/shop/get_shop_info', { shop: { id: shopId, token: t.access_token } }); name = String((info.response || info).shop_name || name); } catch (_) {}
    D.run("UPDATE cm_channels SET ext_user_id=?, ext_account=?, sync_status='connected', last_error=NULL, updated_at=? WHERE id=?", shopId, name.slice(0, 80), D.now(), ch.id);
    K.saveTokens(ch, { access_token: t.access_token, refresh_token: t.refresh_token, expires_in: t.expire_in });
    audit.log({ companyId: st.company_id, userId: st.user_id, action: 'commerce.shopee_connect', entity: 'cm_channel', entityId: ch.id, changes: { shop: shopId, name }, ip: ipOf(req) });
    return back('ok', 'shopee');
  } catch (e) { return back('erro', e.message); }
}

async function syncAll() {
  if (!SP.configured()) return 'Shopee não configurada';
  let n = 0;
  for (const ch of D.all("SELECT * FROM cm_channels WHERE kind='shopee' AND token_enc IS NOT NULL AND archived_at IS NULL")) {
    const mods = companyModules(ch.company_id); if (!mods.active.has('commerce')) continue;
    try { await syncOrders({ company: { id: ch.company_id }, user: null, modules: mods }, ch); n++; } catch (e) { console.error('[commerce] shopee sync', ch.id, e.message); }
  }
  return `${n} loja(s) da Shopee sincronizada(s)`;
}

function register(on, internals) {
  K = internals;
  on('POST', '/commerce/channels/:id/shopee/connect', (ctx, req, P) => {
    need(ctx, 'commerce.settings'); const ch = K.chanOf(ctx, P.id);
    if (ch.kind !== 'shopee') fail(400, 'Este canal não é da Shopee');
    if (!SP.configured()) fail(409, 'A integração com a Shopee ainda não foi configurada pela BOUT. Enquanto isso, lance os pedidos à mão ou importe a planilha.');
    D.run('DELETE FROM cm_oauth_states WHERE expires_at < ?', new Date().toISOString());
    const state = crypto.randomBytes(24).toString('base64url');
    D.run('INSERT INTO cm_oauth_states (state, company_id, channel_id, user_id, expires_at) VALUES (?,?,?,?,?)', state, ctx.company.id, ch.id, ctx.user.id, new Date(Date.now() + 15 * 6e4).toISOString());
    const path = '/api/v2/shop/auth_partner';
    return { url: `${SP.host()}${path}?${new URLSearchParams({ ...SP.signed(path), redirect: `${SP.redirect()}?state=${state}` })}` };
  });
  on('POST', '/commerce/channels/:id/shopee/disconnect', async (ctx, req, P) => {
    need(ctx, 'commerce.settings'); const ch = K.chanOf(ctx, P.id); if (ch.kind !== 'shopee') fail(400, 'Este canal não é da Shopee');
    D.run("UPDATE cm_channels SET ext_user_id=NULL, ext_account=NULL, token_enc=NULL, token_expires_at=NULL, sync_status='none', last_error=NULL, updated_at=? WHERE id=?", D.now(), ch.id);
    K.LOG(ctx, req, 'commerce.shopee_disconnect', 'cm_channel', ch.id); return { ok: true };
  });
  on('POST', '/commerce/channels/:id/shopee/sync', async (ctx, req, P) => {
    need(ctx, 'commerce.manage'); rateLimit('cmsync:' + ctx.company.id, 6, 6e4);
    const ch = spChannel(ctx, P.id), r = await syncOrders(ctx, ch); K.LOG(ctx, req, 'commerce.shopee_sync', 'cm_channel', ch.id, r); return r;
  });
  on('POST', '/commerce/channels/:id/shopee/import-listings', async (ctx, req, P) => {
    need(ctx, 'commerce.manage'); rateLimit('cmimp:' + ctx.company.id, 4, 6e4);
    const ch = spChannel(ctx, P.id), r = await importListings(ctx, ch, (await readJson(req)).create_products !== false);
    K.LOG(ctx, req, 'commerce.shopee_import_listings', 'cm_channel', ch.id, { found: r.found, created: r.created, updated: r.updated, products: r.products_created }); return r;
  });
  on('POST', '/commerce/channels/:id/shopee/push-stock', async (ctx, req, P) => {
    need(ctx, 'commerce.manage'); rateLimit('cmpush:' + ctx.company.id, 6, 6e4);
    const ch = spChannel(ctx, P.id), r = await pushStock(ctx, ch); K.LOG(ctx, req, 'commerce.shopee_push_stock', 'cm_channel', ch.id, r); return r;
  });
  on('GET', '/commerce/channels/:id/shopee/categories', async (ctx, req, P) => {
    need(ctx, 'commerce.manage'); const ch = spChannel(ctx, P.id), shop = await shopOf(ch);
    const name = (new URL(req.url, 'http://x').searchParams.get('q') || '').trim().slice(0, 120); if (name.length < 3) fail(400, 'Digite o título do produto para sugerir a categoria');
    const ids = (((await SP.call('/api/v2/product/category_recommend', { shop, query: { item_name: name } })).response || {}).category_id || []).map(Number).slice(0, 6);
    let names = new Map();
    if (ids.length) { try { names = new Map((((await SP.call('/api/v2/product/get_category', { shop, query: { language: 'pt-br' } })).response || {}).category_list || []).map(c => [Number(c.category_id), c.display_category_name || c.original_category_name])); } catch (_) {} }
    return { rows: ids.map(id => ({ id: String(id), name: String(names.get(id) || 'Categoria ' + id) })) };
  });
  on('POST', '/commerce/listings/:id/shopee/publish', async (ctx, req, P) => {
    need(ctx, 'commerce.manage'); rateLimit('cmpub:' + ctx.company.id, 10, 6e4);
    const l = D.get('SELECT * FROM cm_listings WHERE id=? AND company_id=? AND archived_at IS NULL', P.id, ctx.company.id); if (!l) fail(404, 'Anúncio não encontrado');
    return publish(ctx, req, l, await readJson(req, 12e6));
  });
  on('POST', '/commerce/listings/:id/shopee/push', async (ctx, req, P) => {
    need(ctx, 'commerce.manage'); rateLimit('cmpush1:' + ctx.company.id, 30, 6e4);
    const l = D.get('SELECT * FROM cm_listings WHERE id=? AND company_id=? AND archived_at IS NULL', P.id, ctx.company.id); if (!l) fail(404, 'Anúncio não encontrado');
    const ch = spChannel(ctx, l.channel_id); if (!l.external_id) fail(409, 'Este anúncio ainda não está na Shopee');
    const r = await pushListing(ctx, l, await shopOf(ch)); K.LOG(ctx, req, 'commerce.shopee_push', 'cm_listing', l.id, { price_cents: l.price_cents, status: l.status, qty: r.qty }); return { ok: true, qty: r.qty };
  });
}

module.exports = { register, callback, syncAll, configured: SP.configured };
