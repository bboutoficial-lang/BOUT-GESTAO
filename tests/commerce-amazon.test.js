'use strict';
// BOUT Commerce · Amazon direto do BOUT (servidor falso do Login with Amazon e da Selling Partner API):
// conectar a conta (consentimento, troca do código, Amazon Brasil), importar anúncios pelo SKU com paginação,
// pedidos com taxas reais do financeiro e limite por rodada, estoque automático (FBA não é mexido), preço/pausa,
// vender em produto do catálogo, recusa da Amazon repassada, permissões, isolamento e conta já conectada.
const http = require('node:http');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

const MKT = 'A2Q3Y263D00KWC', SELLER = 'A1SELLER99';
let S, AZ, own, sales, other, CH, P1, P3;
const calls = [];
const last = (m, p) => [...calls].reverse().find(c => c.method === m && c.path === p);
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });
let o2Status = 'Unshipped';
const now = new Date().toISOString();
const LIST = `/listings/2021-08-01/items/${SELLER}`;

before(async () => {
  AZ = http.createServer((req, res) => {
    const chunks = []; req.on('data', d => chunks.push(d)); req.on('end', () => {
      const u = new URL(req.url, 'http://x'), q = u.searchParams, path = u.pathname, body = Buffer.concat(chunks).toString('utf8');
      calls.push({ method: req.method, path, q, body });
      const j = (s, o) => { res.writeHead(s, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
      if (path === '/auth/o2/token') {
        const f = new URLSearchParams(body);
        if (f.get('client_id') !== 'cliente-amz' || f.get('client_secret') !== 'segredo-amz') return j(401, { error: 'invalid_client' });
        return f.get('code') === 'bom' ? j(200, { access_token: 'AAT-1', refresh_token: 'ART-1', expires_in: 3600, token_type: 'bearer' }) : j(400, { error: 'invalid_grant', error_description: 'código inválido' });
      }
      if (req.headers['x-amz-access-token'] !== 'AAT-1') return j(403, { errors: [{ code: 'Unauthorized', message: 'Access to requested resource is denied.' }] });
      if (path !== '/sellers/v1/marketplaceParticipations' && !path.startsWith('/orders/') && !path.startsWith('/finances/') && q.get('marketplaceIds') !== MKT) return j(400, { errors: [{ code: 'InvalidInput', message: 'marketplaceIds' }] });
      if (path === '/sellers/v1/marketplaceParticipations') return j(200, { payload: [{ marketplace: { id: 'ATVPDKIKX0DER', name: 'Amazon.com' }, participation: { isParticipating: false } }, { marketplace: { id: MKT, name: 'Amazon.com.br' }, participation: { isParticipating: true }, storeName: 'LOJA-AMZ' }] });
      if (path === LIST && req.method === 'GET') return q.get('pageToken') === 'p2'
        ? j(200, { items: [{ sku: 'PAI-1', summaries: [{ marketplaceId: MKT, asin: 'B0PAI00001', itemName: 'Camiseta (pai das variações)', status: ['DISCOVERABLE'] }] }] })
        : j(200, { pagination: { nextToken: 'p2' }, items: [
          { sku: 'CAM-1', summaries: [{ marketplaceId: MKT, asin: 'B0CAM00001', productType: 'SHIRT', itemName: 'Camiseta preta', status: ['BUYABLE', 'DISCOVERABLE'] }], offers: [{ marketplaceId: MKT, offerType: 'B2C', price: { currencyCode: 'BRL', amount: '59.90' } }], fulfillmentAvailability: [{ fulfillmentChannelCode: 'DEFAULT', quantity: 3 }] },
          { sku: 'NOVO-1', summaries: [{ marketplaceId: MKT, asin: 'B0NOV00001', productType: 'MUG', itemName: 'Caneca branca', status: ['DISCOVERABLE'] }], offers: [{ marketplaceId: MKT, offerType: 'B2C', price: { currencyCode: 'BRL', amount: 25 } }], fulfillmentAvailability: [{ fulfillmentChannelCode: 'AMAZON_NA', quantity: 7 }] },
        ] });
      const m = path.match(/^\/listings\/2021-08-01\/items\/A1SELLER99\/([^/]+)$/);
      if (m) {
        const sku = decodeURIComponent(m[1]);
        if (req.method === 'GET') return sku === 'NOVO-1' ? j(200, { sku, summaries: [{ productType: 'MUG' }], fulfillmentAvailability: [{ fulfillmentChannelCode: 'AMAZON_NA', quantity: 7 }] })
          : j(200, { sku, summaries: [{ productType: sku === 'CAM-1' ? 'SHIRT' : 'PRODUCT' }], fulfillmentAvailability: [{ fulfillmentChannelCode: 'DEFAULT', quantity: 1 }] });
        if (req.method === 'PATCH') return j(200, { sku, status: 'ACCEPTED', submissionId: 'sub-1', issues: [] });
        if (req.method === 'PUT') { const b = JSON.parse(body); return b.attributes.merchant_suggested_asin[0].value === 'B0BAD00000' ? j(200, { sku, status: 'INVALID', submissionId: 'sub-2', issues: [{ code: '90220', severity: 'ERROR', message: 'Este produto não aceita ofertas de novos vendedores' }] }) : j(200, { sku, status: 'ACCEPTED', submissionId: 'sub-3', issues: [] }); }
      }
      if (path === '/orders/v0/orders') return q.get('NextToken') === 'n2'
        ? j(200, { payload: { Orders: [{ AmazonOrderId: '701-3', OrderStatus: 'Pending', PurchaseDate: now }, { AmazonOrderId: '701-4', OrderStatus: 'Canceled', PurchaseDate: now }] } })
        : j(200, { payload: { NextToken: 'n2', Orders: [{ AmazonOrderId: '701-1', OrderStatus: 'Shipped', FulfillmentChannel: 'MFN', PurchaseDate: now }, { AmazonOrderId: '701-2', OrderStatus: o2Status, FulfillmentChannel: 'MFN', PurchaseDate: now }] } });
      if (path === '/orders/v0/orders/701-1/orderItems') return j(200, { payload: { OrderItems: [{ SellerSKU: 'CAM-1', Title: 'Camiseta preta', QuantityOrdered: 2, ItemPrice: { CurrencyCode: 'BRL', Amount: '119.80' }, ShippingPrice: { Amount: '10.00' }, PromotionDiscount: { Amount: '5.00' } }] } });
      if (path === '/orders/v0/orders/701-2/orderItems') return j(200, { payload: { OrderItems: [{ SellerSKU: 'CHA-1', Title: 'Chaveiro', QuantityOrdered: 1, ItemPrice: { Amount: '9.00' } }] } });
      if (path === '/finances/v0/orders/701-1/financialEvents') return j(200, { payload: { FinancialEvents: { ShipmentEventList: [{ ShipmentItemList: [{ ItemFeeList: [{ FeeType: 'Commission', FeeAmount: { CurrencyCode: 'BRL', CurrencyAmount: -14.38 } }, { FeeType: 'FixedClosingFee', FeeAmount: { CurrencyAmount: -2 } }] }] }] } } });
      if (path === '/catalog/2022-04-01/items') return j(200, { items: q.get('identifiers') === '7891234567895' && q.get('identifiersType') === 'EAN' ? [{ asin: 'B0CHA00001', summaries: [{ itemName: 'Chaveiro de metal', brand: 'Genérica' }] }] : [] });
      j(404, { errors: [{ code: 'NotFound', message: 'not found' }] });
    });
  });
  await new Promise(r => AZ.listen(0, r));
  const url = `http://localhost:${AZ.address().port}`;
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth', AMAZON_APP_ID: 'amzn1.sp.solution.teste', AMAZON_CLIENT_ID: 'cliente-amz', AMAZON_CLIENT_SECRET: 'segredo-amz', AMAZON_BETA: '1',
    AMAZON_API_URL: url, AMAZON_LWA_URL: url + '/auth/o2/token', AMAZON_CONSENT_URL: url, AMAZON_ORDERS_PER_SYNC: '1' });
  own = client(S.base); await signup(own, 'Gil', 'gil@cmaz.com', 'Loja Amazon');
  assert.equal((await own.post('/modules/commerce/toggle', { enabled: true, withDependencies: true })).status, 200);
  P1 = (await own.post('/stock/products', { name: 'Camiseta', sku: 'CAM-1', price_cents: 5990, initial_qty_m: 10000, initial_cost_cents: 2000 })).data.id;
  P3 = (await own.post('/stock/products', { name: 'Chaveiro', sku: 'CHA-1', price_cents: 900, initial_qty_m: 3000, initial_cost_cents: 300 })).data.id;
  CH = (await own.post('/commerce/channels', { kind: 'amazon', name: 'Amazon', commission_bp: 1500 })).data.id;
  const roles = (await own.get('/team')).data.roles;
  const inv = await own.post('/invites', { email: 'ven@cmaz.com', roleId: roles.find(r => r.key === 'sales').id });
  sales = client(S.base); await signup(sales, 'Vendedor', 'ven@cmaz.com', null, { invite: inv.data.link.split('#convite/')[1] });
  other = client(S.base); await signup(other, 'Outro', 'outro@cmaz.com', 'Outra Amazon'); await other.post('/modules/commerce/toggle', { enabled: true, withDependencies: true });
});
after(() => { AZ && (AZ.closeAllConnections(), AZ.close()); S && S.stop(); });

const stateOf = async (c, ch) => new URL((await c.post(`/commerce/channels/${ch}/amazon/connect`, {})).data.url).searchParams.get('state');

test('conectar a conta: consentimento da Amazon, troca do código e conta da Amazon Brasil', async () => {
  const setup = (await own.get('/commerce/setup')).data;
  assert.equal(setup.amazon_configured, true); assert.equal(setup.channels.find(c => c.id === CH).integration.connected, false);
  assert.equal((await own.post(`/commerce/channels/${CH}/amazon/sync`, {})).status, 409, 'sem conta conectada, nada é enviado');
  assert.equal((await sales.post(`/commerce/channels/${CH}/amazon/connect`, {})).status, 403);
  const url = new URL((await own.post(`/commerce/channels/${CH}/amazon/connect`, {})).data.url);
  assert.equal(url.pathname, '/apps/authorize/consent'); assert.equal(url.searchParams.get('application_id'), 'amzn1.sp.solution.teste');
  assert.equal(url.searchParams.get('version'), 'beta'); assert.match(url.searchParams.get('redirect_uri'), /\/api\/public\/commerce\/amazon\/callback$/);
  const state = url.searchParams.get('state');
  const bad = await fetch(`${S.base}/api/public/commerce/amazon/callback?state=${state}&selling_partner_id=${SELLER}&spapi_oauth_code=ruim`, { redirect: 'manual' });
  assert.match(decodeURIComponent(bad.headers.get('location')), /erro=Amazon recusou o acesso/);
  const st2 = await stateOf(own, CH);
  const r = await fetch(`${S.base}/api/public/commerce/amazon/callback?state=${st2}&selling_partner_id=${SELLER}&spapi_oauth_code=bom`, { redirect: 'manual' });
  assert.match(r.headers.get('location'), /ok=amazon/);
  const f = new URLSearchParams(last('POST', '/auth/o2/token').body);
  assert.equal(f.get('grant_type'), 'authorization_code'); assert.match(f.get('redirect_uri'), /amazon\/callback$/);
  const I = (await own.get('/commerce/setup')).data.channels.find(c => c.id === CH).integration;
  assert.equal(I.connected, true); assert.equal(I.account, 'LOJA-AMZ');
  assert.equal((await own.put('/commerce/channels/' + CH, { archived: true })).status, 409, 'conectado não arquiva');
});

test('a mesma conta não conecta em outra empresa e o canal é isolado', async () => {
  const och = (await other.post('/commerce/channels', { kind: 'amazon', name: 'Amazon' })).data.id;
  const r = await fetch(`${S.base}/api/public/commerce/amazon/callback?state=${await stateOf(other, och)}&selling_partner_id=${SELLER}&spapi_oauth_code=bom`, { redirect: 'manual' });
  assert.match(decodeURIComponent(r.headers.get('location')), /já está conectada/);
  assert.equal((await other.post(`/commerce/channels/${CH}/amazon/sync`, {})).status, 400);
});

test('importar anúncios: pagina, liga pelo SKU, cria produto e não duplica', async () => {
  assert.equal((await sales.post(`/commerce/channels/${CH}/amazon/import-listings`, {})).status, 403);
  const r = (await own.post(`/commerce/channels/${CH}/amazon/import-listings`, { create_products: true })).data;
  assert.equal(r.found, 3); assert.equal(r.created, 2); assert.equal(r.products_created, 1); assert.equal(r.unmatched_total, 1, 'pai das variações não tem preço');
  const L = (await own.get('/commerce/listings')).data.rows;
  const cam = L.find(l => l.external_id === 'CAM-1'); assert.equal(cam.product_id, P1); assert.equal(cam.price_cents, 5990); assert.equal(cam.status, 'active');
  assert.equal(cam.permalink, 'https://www.amazon.com.br/dp/B0CAM00001'); assert.equal(cam.sync_stock, 0);
  const nov = L.find(l => l.external_id === 'NOVO-1'); assert.equal(nov.status, 'paused'); assert.equal(nov.sku, 'NOVO-1');
  assert.equal((await own.post(`/commerce/channels/${CH}/amazon/import-listings`, {})).data.updated, 2);
});

test('pedidos: taxas reais, frete e desconto, limite por rodada e cancelamento', async () => {
  const r1 = (await own.post(`/commerce/channels/${CH}/amazon/sync`, {})).data;
  assert.equal(r1.created, 1); assert.equal(r1.waiting, 1, 'o outro fica para a próxima rodada');
  assert.equal((await own.get('/commerce/setup')).data.channels.find(c => c.id === CH).integration.last_sync_at, null, 'a janela não avança enquanto sobra pedido');
  const page2 = calls.find(c => c.path === '/orders/v0/orders' && c.q.get('NextToken') === 'n2'); assert.equal(page2.q.get('LastUpdatedAfter'), null);
  const r2 = (await own.post(`/commerce/channels/${CH}/amazon/sync`, {})).data;
  assert.equal(r2.created, 1); assert.equal(r2.waiting, 0);
  assert.ok((await own.get('/commerce/setup')).data.channels.find(c => c.id === CH).integration.last_sync_at);
  const rows = (await own.get('/commerce/orders?status=')).data.rows;
  assert.equal(rows.length, 2, 'pendente e cancelado antes de virar venda não entram');
  const a1 = rows.find(o => o.external_id === '701-1'), a2 = rows.find(o => o.external_id === '701-2');
  assert.equal(a1.status, 'shipped'); assert.equal(a1.source, 'amazon'); assert.equal(a1.items_cents, 11980);
  assert.equal(a1.shipping_charged_cents, 1000); assert.equal(a1.discount_cents, 500); assert.equal(a1.commission_cents, 1438); assert.equal(a1.fees_cents, 200); assert.equal(a1.stock_applied, 1);
  assert.equal(a2.status, 'paid'); assert.equal(a2.commission_cents, 135, 'sem lançamento financeiro ainda: comissão do canal');
  assert.equal((await own.get('/commerce/orders/' + a2.id)).data.items[0].product_id, P3);
  o2Status = 'Canceled';
  const r3 = (await own.post(`/commerce/channels/${CH}/amazon/sync`, {})).data; assert.equal(r3.updated, 1); assert.equal(r3.created, 0);
  assert.equal((await own.get('/commerce/orders/' + a2.id)).data.status, 'canceled');
});

test('estoque automático: envia o saldo com o tipo do produto e desliga sozinho no FBA', async () => {
  const L = (await own.get('/commerce/listings')).data.rows, cam = L.find(l => l.external_id === 'CAM-1'), nov = L.find(l => l.external_id === 'NOVO-1');
  assert.equal((await own.post(`/commerce/channels/${CH}/amazon/push-stock`, {})).data.pushed, 0, 'desligado: não mexe');
  await own.put('/commerce/listings/' + cam.id, { sync_stock: true }); await own.put('/commerce/listings/' + nov.id, { sync_stock: true, status: 'active' });
  const r = (await own.post(`/commerce/channels/${CH}/amazon/push-stock`, {})).data; assert.equal(r.pushed, 1); assert.equal(r.errors, 1);
  assert.deepEqual(JSON.parse(last('PATCH', LIST + '/CAM-1').body), { productType: 'SHIRT', patches: [{ op: 'replace', path: '/attributes/fulfillment_availability', value: [{ fulfillment_channel_code: 'DEFAULT', quantity: 8 }] }] }, '10 − 2 vendidos');
  const nov2 = (await own.get('/commerce/listings')).data.rows.find(l => l.id === nov.id); assert.equal(nov2.sync_stock, 0); assert.match(nov2.last_push_error, /FBA/);
  assert.equal((await own.post(`/commerce/channels/${CH}/amazon/push-stock`, {})).data.pushed, 0, 'saldo igual: não reenvia');
});

test('atualizar: preço e pausa (estoque zero); no FBA só o preço', async () => {
  const L = (await own.get('/commerce/listings')).data.rows, cam = L.find(l => l.external_id === 'CAM-1'), nov = L.find(l => l.external_id === 'NOVO-1');
  await own.put('/commerce/listings/' + cam.id, { price_cents: 6490, status: 'paused' });
  const r = await own.post(`/commerce/listings/${cam.id}/amazon/push`, {}); assert.equal(r.status, 200); assert.equal(r.data.qty, 0);
  const b = JSON.parse(last('PATCH', LIST + '/CAM-1').body);
  assert.deepEqual(b.patches[0].value, [{ marketplace_id: MKT, currency: 'BRL', our_price: [{ schedule: [{ value_with_tax: 64.9 }] }] }]);
  assert.equal(b.patches[1].value[0].quantity, 0);
  await own.put('/commerce/listings/' + nov.id, { status: 'paused' });
  const rn = await own.post(`/commerce/listings/${nov.id}/amazon/push`, {}); assert.equal(rn.data.qty, null); assert.match(rn.data.warnings[0], /Seller Central/);
  assert.equal(JSON.parse(last('PATCH', LIST + '/NOVO-1').body).patches.length, 1);
});

test('vender em produto do catálogo: busca por código de barras, recusa repassada e oferta enviada', async () => {
  const lid = (await own.post('/commerce/listings', { channel_id: CH, product_id: P3, title: 'Chaveiro de metal', price_cents: 1500 })).data.id;
  const cat = (await own.get(`/commerce/channels/${CH}/amazon/catalog?q=7891234567895`)).data.rows;
  assert.deepEqual(cat, [{ asin: 'B0CHA00001', title: 'Chaveiro de metal', brand: 'Genérica' }]);
  assert.equal((await own.post(`/commerce/listings/${lid}/amazon/publish`, { asin: 'x' })).status, 400);
  assert.equal((await sales.post(`/commerce/listings/${lid}/amazon/publish`, { asin: 'B0CHA00001' })).status, 403);
  const bad = await own.post(`/commerce/listings/${lid}/amazon/publish`, { asin: 'B0BAD00000' });
  assert.equal(bad.status, 502); assert.match(JSON.stringify(bad.data), /não aceita ofertas/);
  const r = await own.post(`/commerce/listings/${lid}/amazon/publish`, { asin: 'B0CHA00001' });
  assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.sku, 'CHA-1');
  const b = JSON.parse(last('PUT', LIST + '/CHA-1').body);
  assert.equal(b.productType, 'PRODUCT'); assert.equal(b.requirements, 'LISTING_OFFER_ONLY');
  assert.equal(b.attributes.merchant_suggested_asin[0].value, 'B0CHA00001'); assert.equal(b.attributes.condition_type[0].value, 'new_new');
  assert.equal(b.attributes.fulfillment_availability[0].quantity, 3, 'o cancelamento devolveu ao estoque');
  assert.equal(b.attributes.purchasable_offer[0].our_price[0].schedule[0].value_with_tax, 15);
  const l = (await own.get('/commerce/listings')).data.rows.find(x => x.id === lid);
  assert.equal(l.external_id, 'CHA-1'); assert.equal(l.permalink, 'https://www.amazon.com.br/dp/B0CHA00001'); assert.equal(l.sync_stock, 1);
  assert.equal((await own.post(`/commerce/listings/${lid}/amazon/publish`, { asin: 'B0CHA00001' })).status, 409);
});

test('desconectar libera o arquivamento e as rotas voltam a recusar', async () => {
  assert.equal((await sales.post(`/commerce/channels/${CH}/amazon/disconnect`, {})).status, 403);
  assert.equal((await own.post(`/commerce/channels/${CH}/amazon/disconnect`, {})).status, 200);
  assert.equal((await own.post(`/commerce/channels/${CH}/amazon/import-listings`, {})).status, 409);
  assert.equal((await own.put('/commerce/channels/' + CH, { archived: true })).status, 200);
});
