'use strict';
// BOUT Commerce · Shopee direto do BOUT (servidor falso da Open Platform v2 que confere a assinatura de cada chamada):
// conectar a loja, importar anúncios (variações, SKU, produto criado), pedidos com status e taxas reais do repasse,
// baixa no estoque, estoque automático, publicar com fotos/categoria/envio, erro da Shopee repassado, atualizar preço,
// recusa em anúncio com variações, permissões, isolamento e loja já conectada em outra empresa.
const http = require('node:http');
const crypto = require('node:crypto');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

const PID = '2001234', KEY = 'chave-parceiro-teste', SHOP = '12345';
let S, SP, own, sales, other, CH, P1, P3;
const calls = [];
const last = (p) => [...calls].reverse().find(c => c.path === p);
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });
const PIC = 'data:image/jpeg;base64,' + Buffer.from('jpeg-falso').toString('base64');
const sign = (path, ts, at = '', shop = '') => crypto.createHmac('sha256', KEY).update(PID + path + ts + at + shop).digest('hex');
let s2Status = 'UNPAID';

before(async () => {
  SP = http.createServer((req, res) => {
    const chunks = []; req.on('data', d => chunks.push(d)); req.on('end', () => {
      const u = new URL(req.url, 'http://x'), q = u.searchParams, path = u.pathname, body = Buffer.concat(chunks).toString('utf8');
      calls.push({ method: req.method, path, q, body, type: req.headers['content-type'] || '' });
      const j = (s, o) => { res.writeHead(s, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
      if (q.get('partner_id') !== PID || q.get('sign') !== sign(path, q.get('timestamp'), q.get('access_token') || '', q.get('shop_id') || '')) return j(403, { error: 'error_sign', message: 'Wrong sign' });
      const shopCall = !!q.get('access_token');
      if (shopCall && (q.get('access_token') !== 'SAT-1' || q.get('shop_id') !== SHOP)) return j(403, { error: 'error_auth', message: 'Invalid access_token' });
      if (path === '/api/v2/auth/token/get') { const b = JSON.parse(body); return b.code === 'bom' ? j(200, { access_token: 'SAT-1', refresh_token: 'SRT-1', expire_in: 14400, error: '' }) : j(400, { error: 'error_code', message: 'Invalid code' }); }
      if (path === '/api/v2/shop/get_shop_info') return j(200, { shop_name: 'LOJA-SHP', error: '' });
      if (path === '/api/v2/product/get_item_list') return j(200, { response: { item: [{ item_id: 111 }, { item_id: 222 }, { item_id: 333 }, { item_id: 444 }], has_next_page: false } });
      if (path === '/api/v2/product/get_item_base_info') return j(200, { response: { item_list: [
        { item_id: 111, item_name: 'Camiseta preta', item_sku: 'CAM-1', item_status: 'NORMAL', has_model: false, price_info: [{ current_price: 59.9, original_price: 59.9 }] },
        { item_id: 222, item_name: 'Caneca branca', item_sku: 'NOVO-1', item_status: 'UNLIST', has_model: false, price_info: [{ current_price: 25 }] },
        { item_id: 333, item_name: 'Camiseta com tamanhos', item_sku: 'CAM-1', item_status: 'NORMAL', has_model: true, price_info: [{ current_price: 69.9 }] },
        { item_id: 444, item_name: 'Meia com cores', item_sku: '', item_status: 'NORMAL', has_model: true, price_info: [{ current_price: 15 }] },
      ] } });
      if (path === '/api/v2/order/get_order_list') return j(200, { response: { order_list: [{ order_sn: 'S1' }, { order_sn: 'S2' }, { order_sn: 'S3' }], more: false } });
      if (path === '/api/v2/order/get_order_detail') return j(200, { response: { order_list: [
        { order_sn: 'S1', order_status: 'COMPLETED', create_time: Math.floor(Date.now() / 1000), buyer_username: 'comprador1', item_list: [{ item_id: 111, item_name: 'Camiseta preta', item_sku: 'CAM-1', model_quantity_purchased: 2, model_discounted_price: 59.9 }] },
        { order_sn: 'S2', order_status: s2Status, create_time: Math.floor(Date.now() / 1000), buyer_username: 'comprador2', item_list: [{ item_id: 999, item_name: 'Chaveiro', model_sku: 'CHA-1', model_quantity_purchased: 1, model_discounted_price: 9 }] },
        { order_sn: 'S3', order_status: 'IN_CANCEL', create_time: Math.floor(Date.now() / 1000), item_list: [{ item_id: 111, item_name: 'Camiseta preta', model_quantity_purchased: 1, model_discounted_price: 59.9 }] },
      ] } });
      if (path === '/api/v2/payment/get_escrow_detail') return j(200, { response: { order_sn: q.get('order_sn'), order_income: { commission_fee: 10, service_fee: 2, seller_transaction_fee: 1.5 } } });
      if (path === '/api/v2/product/update_stock' || path === '/api/v2/product/update_price' || path === '/api/v2/product/unlist_item') return j(200, { response: {}, error: '' });
      if (path === '/api/v2/product/category_recommend') return j(200, { response: { category_id: [100017] } });
      if (path === '/api/v2/product/get_category') return j(200, { response: { category_list: [{ category_id: 100017, display_category_name: 'Chaveiros' }] } });
      if (path === '/api/v2/logistics/get_channel_list') return j(200, { response: { logistics_channel_list: [{ logistics_channel_id: 90001, enabled: true }, { logistics_channel_id: 90002, enabled: false }] } });
      if (path === '/api/v2/media_space/upload_image') return /multipart\/form-data/.test(req.headers['content-type'] || '') && !shopCall ? j(200, { response: { image_info: { image_id: 'IMG-1' } } }) : j(400, { error: 'error_param', message: 'sem arquivo' });
      if (path === '/api/v2/product/add_item') { const b = JSON.parse(body); return b.category_id === 999 ? j(200, { error: 'product.error_param', message: 'A categoria exige o atributo Material' }) : j(200, { response: { item_id: 555, item_status: 'NORMAL' } }); }
      j(404, { error: 'not_found', message: 'not found' });
    });
  });
  await new Promise(r => SP.listen(0, r));
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth', SHOPEE_PARTNER_ID: PID, SHOPEE_PARTNER_KEY: KEY, SHOPEE_HOST: `http://localhost:${SP.address().port}` });
  own = client(S.base); await signup(own, 'Gil', 'gil@cmsp.com', 'Loja Shopee');
  assert.equal((await own.post('/modules/commerce/toggle', { enabled: true, withDependencies: true })).status, 200);
  P1 = (await own.post('/stock/products', { name: 'Camiseta', sku: 'CAM-1', price_cents: 5990, initial_qty_m: 10000, initial_cost_cents: 2000 })).data.id;
  P3 = (await own.post('/stock/products', { name: 'Chaveiro', sku: 'CHA-1', price_cents: 900, initial_qty_m: 3000, initial_cost_cents: 300 })).data.id;
  CH = (await own.post('/commerce/channels', { kind: 'shopee', name: 'Shopee', commission_bp: 2000 })).data.id;
  const roles = (await own.get('/team')).data.roles;
  const inv = await own.post('/invites', { email: 'ven@cmsp.com', roleId: roles.find(r => r.key === 'sales').id });
  sales = client(S.base); await signup(sales, 'Vendedor', 'ven@cmsp.com', null, { invite: inv.data.link.split('#convite/')[1] });
  other = client(S.base); await signup(other, 'Outro', 'outro@cmsp.com', 'Outra Shopee'); await other.post('/modules/commerce/toggle', { enabled: true, withDependencies: true });
});
after(() => { SP && (SP.closeAllConnections(), SP.close()); S && S.stop(); });

test('conectar a loja: link assinado, retorno valida o state e guarda a loja', async () => {
  const setup = (await own.get('/commerce/setup')).data;
  assert.equal(setup.shopee_configured, true);
  assert.deepEqual(setup.channels.find(c => c.id === CH).integration.connected, false);
  assert.equal((await own.post(`/commerce/channels/${CH}/shopee/import-listings`, {})).status, 409, 'sem a loja conectada, nada é enviado');
  assert.equal((await sales.post(`/commerce/channels/${CH}/shopee/connect`, {})).status, 403, 'vendedor não conecta');
  const url = new URL((await own.post(`/commerce/channels/${CH}/shopee/connect`, {})).data.url);
  assert.equal(url.pathname, '/api/v2/shop/auth_partner');
  assert.equal(url.searchParams.get('sign'), sign('/api/v2/shop/auth_partner', url.searchParams.get('timestamp')));
  const back = new URL(url.searchParams.get('redirect')), state = back.searchParams.get('state');
  assert.equal(back.pathname, '/api/public/commerce/shopee/callback');
  const bad = await fetch(`${S.base}/api/public/commerce/shopee/callback?state=errado&code=bom&shop_id=${SHOP}`, { redirect: 'manual' });
  assert.match(bad.headers.get('location'), /erro=/);
  const r = await fetch(`${S.base}/api/public/commerce/shopee/callback?state=${state}&code=bom&shop_id=${SHOP}`, { redirect: 'manual' });
  assert.match(r.headers.get('location'), /ok=shopee/);
  assert.deepEqual(JSON.parse(last('/api/v2/auth/token/get').body), { code: 'bom', shop_id: Number(SHOP), partner_id: Number(PID) });
  const I = (await own.get('/commerce/setup')).data.channels.find(c => c.id === CH).integration;
  assert.equal(I.connected, true); assert.equal(I.account, 'LOJA-SHP');
  const r2 = await fetch(`${S.base}/api/public/commerce/shopee/callback?state=${state}&code=bom&shop_id=${SHOP}`, { redirect: 'manual' });
  assert.match(r2.headers.get('location'), /erro=/, 'state só vale uma vez');
  assert.equal((await own.put('/commerce/channels/' + CH, { archived: true })).status, 409, 'conectado não arquiva');
});

test('a mesma loja não conecta em outra empresa', async () => {
  const och = (await other.post('/commerce/channels', { kind: 'shopee', name: 'Shopee' })).data.id;
  const state = new URL(new URL((await other.post(`/commerce/channels/${och}/shopee/connect`, {})).data.url).searchParams.get('redirect')).searchParams.get('state');
  const r = await fetch(`${S.base}/api/public/commerce/shopee/callback?state=${state}&code=bom&shop_id=${SHOP}`, { redirect: 'manual' });
  assert.match(decodeURIComponent(r.headers.get('location')), /já está conectada/);
  assert.equal((await other.post(`/commerce/channels/${CH}/shopee/sync`, {})).status, 400, 'canal de outra empresa');
});

test('importar anúncios: liga pelo SKU, marca variações, cria produto e não duplica', async () => {
  assert.equal((await sales.post(`/commerce/channels/${CH}/shopee/import-listings`, {})).status, 403, 'vendedor não importa');
  const r = (await own.post(`/commerce/channels/${CH}/shopee/import-listings`, { create_products: true })).data;
  assert.equal(r.found, 4); assert.equal(r.created, 3); assert.equal(r.products_created, 1); assert.equal(r.unmatched_total, 1);
  assert.equal(r.unmatched[0].variations, true);
  const L = (await own.get('/commerce/listings')).data.rows;
  const cam = L.find(l => l.external_id === '111'); assert.equal(cam.product_id, P1); assert.equal(cam.price_cents, 5990); assert.equal(cam.sync_stock, 0); assert.equal(cam.ext_variations, 0);
  const can = L.find(l => l.external_id === '222'); assert.equal(can.status, 'paused'); assert.equal(can.sku, 'NOVO-1');
  const vari = L.find(l => l.external_id === '333'); assert.equal(vari.ext_variations, 1); assert.equal(vari.product_id, P1);
  const r2 = (await own.post(`/commerce/channels/${CH}/shopee/import-listings`, {})).data; assert.equal(r2.created, 0); assert.equal(r2.updated, 3);
});

test('pedidos: status da Shopee, taxas reais do repasse, baixa no estoque e cancelamento depois', async () => {
  const r = (await own.post(`/commerce/channels/${CH}/shopee/sync`, {})).data;
  assert.equal(r.created, 2, 'IN_CANCEL espera a Shopee decidir'); assert.equal(r.updated, 0);
  const rows = (await own.get('/commerce/orders?status=')).data.rows;
  const s1 = rows.find(o => o.external_id === 'S1'), s2 = rows.find(o => o.external_id === 'S2');
  assert.equal(s1.status, 'delivered'); assert.equal(s1.source, 'shopee'); assert.equal(s1.customer_name, 'comprador1');
  assert.equal(s1.items_cents, 11980); assert.equal(s1.commission_cents, 1200); assert.equal(s1.fees_cents, 150);
  assert.equal(s1.stock_applied, 1);
  assert.equal(s2.status, 'pending'); assert.equal(s2.commission_cents, 180, 'sem repasse ainda: comissão do canal');
  const det = (await own.get('/commerce/orders/' + s2.id)).data; assert.equal(det.items[0].product_id, P3, 'ligado pelo SKU da variação');
  assert.ok(calls.filter(c => c.path === '/api/v2/order/get_order_list').every(c => Number(c.q.get('time_to')) - Number(c.q.get('time_from')) <= 15 * 86400), 'janelas de até 15 dias');
  s2Status = 'CANCELLED';
  const r2 = (await own.post(`/commerce/channels/${CH}/shopee/sync`, {})).data; assert.equal(r2.created, 0); assert.equal(r2.updated, 1);
  assert.equal((await own.get('/commerce/orders/' + s2.id)).data.status, 'canceled');
});

test('estoque automático: só envia quando ligado, o saldo certo e nunca em anúncio com variações', async () => {
  const L = (await own.get('/commerce/listings')).data.rows, cam = L.find(l => l.external_id === '111'), vari = L.find(l => l.external_id === '333');
  assert.equal((await own.post(`/commerce/channels/${CH}/shopee/push-stock`, {})).data.pushed, 0, 'desligado: não mexe');
  assert.equal((await own.put('/commerce/listings/' + cam.id, { sync_stock: true })).status, 200);
  assert.equal((await own.put('/commerce/listings/' + vari.id, { sync_stock: true })).status, 200);
  assert.equal((await own.post(`/commerce/channels/${CH}/shopee/push-stock`, {})).data.pushed, 1);
  assert.deepEqual(JSON.parse(last('/api/v2/product/update_stock').body), { item_id: 111, stock_list: [{ seller_stock: [{ stock: 8 }] }] }, '10 − 2 vendidos');
  assert.equal((await own.post(`/commerce/channels/${CH}/shopee/push-stock`, {})).data.pushed, 0, 'saldo igual: não reenvia');
  const pv = await own.post(`/commerce/listings/${vari.id}/shopee/push`, {});
  assert.equal(pv.status, 409); assert.match(pv.data.erro || pv.data.error || JSON.stringify(pv.data), /variações/);
});

test('atualizar preço e situação na Shopee', async () => {
  const cam = (await own.get('/commerce/listings')).data.rows.find(l => l.external_id === '111');
  assert.equal((await own.put('/commerce/listings/' + cam.id, { price_cents: 6490, status: 'paused' })).status, 200);
  const r = await own.post(`/commerce/listings/${cam.id}/shopee/push`, {});
  assert.equal(r.status, 200); assert.equal(r.data.qty, 8);
  assert.deepEqual(JSON.parse(last('/api/v2/product/update_price').body), { item_id: 111, price_list: [{ original_price: 64.9 }] });
  assert.deepEqual(JSON.parse(last('/api/v2/product/unlist_item').body), { item_list: [{ item_id: 111, unlist: true }] });
});

test('publicar: categoria sugerida, fotos, envio ativo da loja e erro da Shopee repassado', async () => {
  const lid = (await own.post('/commerce/listings', { channel_id: CH, product_id: P3, title: 'Chaveiro de metal', price_cents: 1500 })).data.id;
  const cats = (await own.get(`/commerce/channels/${CH}/shopee/categories?q=Chaveiro%20de%20metal`)).data.rows;
  assert.deepEqual(cats, [{ id: '100017', name: 'Chaveiros' }]);
  const base = { category_id: '100017', weight_kg: '0,1', description: 'Chaveiro de metal resistente, 5 cm.', pictures: [PIC] };
  assert.equal((await own.post(`/commerce/listings/${lid}/shopee/publish`, { ...base, weight_kg: '' })).status, 400, 'peso obrigatório');
  assert.equal((await own.post(`/commerce/listings/${lid}/shopee/publish`, { ...base, description: 'curta' })).status, 400, 'descrição curta');
  assert.equal((await sales.post(`/commerce/listings/${lid}/shopee/publish`, base)).status, 403);
  const err = await own.post(`/commerce/listings/${lid}/shopee/publish`, { ...base, category_id: '999' });
  assert.equal(err.status, 502); assert.match(JSON.stringify(err.data), /atributo Material/);
  const r = await own.post(`/commerce/listings/${lid}/shopee/publish`, base);
  assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.item_id, '555');
  const b = JSON.parse(last('/api/v2/product/add_item').body);
  assert.equal(b.original_price, 15); assert.equal(b.weight, 0.1); assert.equal(b.category_id, 100017); assert.equal(b.item_sku, 'CHA-1');
  assert.deepEqual(b.seller_stock, [{ stock: 3 }], 'saldo do estoque (o pedido cancelado devolveu/nem baixou)');
  assert.deepEqual(b.logistic_info, [{ logistic_id: 90001, enabled: true }], 'só envios ativos');
  assert.deepEqual(b.image, { image_id_list: ['IMG-1'] });
  const l = (await own.get('/commerce/listings')).data.rows.find(x => x.id === lid);
  assert.equal(l.external_id, '555'); assert.equal(l.sync_stock, 1);
  assert.equal((await own.post(`/commerce/listings/${lid}/shopee/publish`, base)).status, 409, 'não publica duas vezes');
});

test('desconectar libera o arquivamento e as rotas voltam a recusar', async () => {
  assert.equal((await sales.post(`/commerce/channels/${CH}/shopee/disconnect`, {})).status, 403);
  assert.equal((await own.post(`/commerce/channels/${CH}/shopee/disconnect`, {})).status, 200);
  assert.equal((await own.post(`/commerce/channels/${CH}/shopee/sync`, {})).status, 409);
  assert.equal((await own.put('/commerce/channels/' + CH, { archived: true })).status, 200);
});
