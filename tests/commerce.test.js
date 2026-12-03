'use strict';
// BOUT Commerce: canais com taxas, anúncios com margem, pedido com custos e lucro real (baixa no estoque e repasse a
// receber no Finance), expedição, cancelamento e devolução com volta ao estoque, precificação, importação por planilha,
// relatório e ranking, permissões, isolamento por empresa e conexão real com o Mercado Livre (servidor falso da API).
const http = require('node:http');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let S, ML, own, seller, other, CH, CH_ML, P1, P2, L1;
const mlCalls = [];
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });
const stockOf = async (c, id) => (await c.get('/stock/products/' + id)).data.balances.reduce((a, b) => a + b.qty_m, 0);
const today = () => new Date(Date.now() - 3 * 36e5).toISOString().slice(0, 10);

before(async () => {
  // API falsa do Mercado Livre (só para o teste): token, conta e pedidos
  ML = http.createServer((req, res) => {
    let body = ''; req.on('data', d => { body += d; }); req.on('end', () => {
      mlCalls.push({ method: req.method, url: req.url, body, auth: req.headers.authorization });
      const j = (s, o) => { res.writeHead(s, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
      if (req.url === '/oauth/token') return /code=bom/.test(body) || /refresh_token/.test(body) ? j(200, { access_token: 'AT-1', refresh_token: 'RT-1', expires_in: 21600, user_id: 777 }) : j(400, { message: 'invalid_grant' });
      if (req.url === '/users/me') return req.headers.authorization === 'Bearer AT-1' ? j(200, { id: 777, nickname: 'LOJADOGIL' }) : j(401, { message: 'invalid token' });
      if (req.url.startsWith('/orders/search')) return j(200, { results: [
        { id: 2000001, status: 'paid', date_created: new Date().toISOString(), buyer: { nickname: 'COMPRADOR1' }, order_items: [{ item: { id: 'MLB111', title: 'Camiseta preta', seller_sku: 'CAM-1' }, quantity: 2, unit_price: 50, sale_fee: 7.5 }] },
        { id: 2000002, status: 'cancelled', date_created: new Date().toISOString(), buyer: { nickname: 'COMPRADOR2' }, order_items: [{ item: { id: 'MLB222', title: 'Boné', seller_sku: 'BON-1' }, quantity: 1, unit_price: 30, sale_fee: 4 }] },
        { id: 2000003, status: 'paid', date_created: new Date().toISOString(), buyer: { nickname: 'COMPRADOR3' }, order_items: [{ item: { id: 'MLB333', title: 'Produto sem cadastro', seller_sku: 'XYZ' }, quantity: 1, unit_price: 20, sale_fee: 2 }] },
      ] });
      j(404, { message: 'not found' });
    });
  });
  await new Promise(r => ML.listen(0, r));
  const mlUrl = `http://localhost:${ML.address().port}`;
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth', ML_CLIENT_ID: 'app123', ML_CLIENT_SECRET: 'segredo', ML_API_URL: mlUrl, ML_AUTH_URL: mlUrl });
  own = client(S.base); await signup(own, 'Gil', 'gil@cm.com', 'Loja do Gil');
  assert.equal((await own.post('/modules/commerce/toggle', { enabled: true, withDependencies: true })).status, 200);
  assert.equal((await own.post('/modules/finance/toggle', { enabled: true, withDependencies: true })).status, 200);
  P1 = (await own.post('/stock/products', { name: 'Camiseta', sku: 'CAM-1', price_cents: 5000, initial_qty_m: 10000, initial_cost_cents: 2000 })).data.id;
  P2 = (await own.post('/stock/products', { name: 'Boné', sku: 'BON-1', price_cents: 3000, initial_qty_m: 1000, initial_cost_cents: 1000 })).data.id;
  const roles = (await own.get('/team')).data.roles;
  const inv = await own.post('/invites', { email: 'sara@cm.com', roleId: roles.find(r => r.key === 'sales').id });
  seller = client(S.base); await signup(seller, 'Sara', 'sara@cm.com', null, { invite: inv.data.link.split('#convite/')[1] });
  other = client(S.base); await signup(other, 'Outro', 'o@cm.com', 'Outra Loja');
  await other.post('/modules/commerce/toggle', { enabled: true, withDependencies: true });
});
after(() => { S && S.stop(); ML && ML.close(); });

test('canais e anúncios com margem calculada', async () => {
  assert.equal((await own.post('/commerce/channels', { kind: 'shopee', name: 'Shopee', commission_bp: 20000 })).status, 400, 'comissão acima de 100%');
  const r = await own.post('/commerce/channels', { kind: 'shopee', name: 'Shopee', commission_bp: 2000, fixed_fee_cents: 300, tax_bp: 600, payout_days: 14 }); assert.equal(r.status, 200); CH = r.data.id;
  assert.equal((await seller.post('/commerce/channels', { kind: 'own', name: 'Site' })).status, 403, 'comercial não configura canais');
  const l = await own.post('/commerce/listings', { channel_id: CH, product_id: P1, price_cents: 5000, shipping_cost_cents: 500, packaging_cents: 100 }); assert.equal(l.status, 200); L1 = l.data.id;
  const rows = (await own.get('/commerce/listings')).data.rows, x = rows.find(r => r.id === L1);
  // 5000 − 2000 custo − 300 tarifa − 500 frete − 100 embalagem − 1000 comissão − 300 impostos = 800
  assert.equal(x.title, 'Camiseta'); assert.equal(x.profit_cents, 800); assert.equal(x.margin_bp, 1600);
  assert.equal((await other.get('/commerce/listings')).data.rows.length, 0, 'outra empresa não vê');
  assert.equal((await other.post('/commerce/listings', { channel_id: CH, product_id: P1, price_cents: 100 })).status, 400, 'canal de outra empresa');
});

test('pedido pago: custos, lucro, baixa no estoque e repasse a receber', async () => {
  const r = await own.post('/commerce/orders', { channel_id: CH, items: [{ listing_id: L1, qty: 2 }], customer_name: 'Ana', external_id: 'SHP-1' }); assert.equal(r.status, 200, JSON.stringify(r.data));
  const o = (await own.get('/commerce/orders/' + r.data.id)).data;
  assert.equal(o.status, 'paid'); assert.equal(o.items_cents, 10000); assert.equal(o.commission_cents, 2000); assert.equal(o.fees_cents, 600); assert.equal(o.tax_cents, 600);
  assert.equal(o.shipping_cost_cents, 1000); assert.equal(o.packaging_cents, 200); assert.equal(o.cost_cents, 4000); assert.equal(o.profit_cents, 1600);
  assert.equal(await stockOf(own, P1), 8000, 'baixa no estoque');
  assert.equal(o.finance.amount_cents, 10000 - 2000 - 600 - 1000, 'repasse líquido do canal'); assert.equal(o.finance.paid_date, null);
  assert.equal((await own.post('/commerce/orders', { channel_id: CH, items: [{ listing_id: L1, qty: 1 }], external_id: 'SHP-1' })).status, 409, 'número repetido no canal');
  assert.equal((await own.post('/commerce/orders', { channel_id: CH, items: [{ product_id: P2, qty: 5 }] })).status, 409, 'sem saldo não vende');
  assert.equal(await stockOf(own, P2), 1000, 'nada mexido');
  // expedição e entrega
  assert.equal((await own.post(`/commerce/orders/${o.id}/status`, { status: 'shipped', carrier: 'Correios', tracking_code: 'BR123' })).status, 200);
  assert.equal((await own.post(`/commerce/orders/${o.id}/status`, { status: 'paid' })).status, 409, 'não volta');
  assert.equal((await own.post(`/commerce/orders/${o.id}/status`, { status: 'delivered' })).status, 200);
  // devolução: motivo obrigatório, volta ao estoque e cancela o recebimento em aberto
  assert.equal((await own.post(`/commerce/orders/${o.id}/status`, { status: 'returned' })).status, 400);
  assert.equal((await own.post(`/commerce/orders/${o.id}/status`, { status: 'returned', reason: 'Tamanho errado' })).status, 200);
  assert.equal(await stockOf(own, P1), 10000);
  assert.ok((await own.get('/commerce/orders/' + o.id)).data.finance.canceled_at, 'recebimento cancelado');
  assert.equal((await seller.post(`/commerce/orders/${o.id}/status`, { status: 'canceled', reason: 'x' })).status, 403, 'comercial só vê');
  assert.equal((await seller.get('/commerce/orders')).status, 200);
  assert.equal((await other.get('/commerce/orders/' + o.id)).status, 404, 'isolado por empresa');
});

test('ajuste de custos atualiza o repasse; cancelamento devolve ao estoque', async () => {
  const id = (await own.post('/commerce/orders', { channel_id: CH, items: [{ product_id: P1, qty: 1, unit_price_cents: 6000 }], status: 'paid' })).data.id;
  assert.equal((await own.put('/commerce/orders/' + id, { shipping_cost_cents: 1500 })).status, 200);
  const o = (await own.get('/commerce/orders/' + id)).data; assert.equal(o.finance.amount_cents, 6000 - 1200 - 300 - 1500);
  assert.equal((await own.post(`/commerce/orders/${id}/status`, { status: 'canceled', reason: 'Desistiu' })).status, 200);
  assert.equal(await stockOf(own, P1), 10000);
});

test('precificação: preço sugerido para a margem desejada', async () => {
  const r = (await own.post('/commerce/pricing', { product_id: P1, commission_bp: 2000, fixed_fee_cents: 300, shipping_cost_cents: 500, tax_bp: 600, target_margin_bp: 1000 })).data;
  // (2000+300+500)/(1−0,20−0,06−0,10) = 4375
  assert.equal(r.suggested.price_cents, 4375); assert.ok(Math.abs(r.suggested.margin_bp - 1000) <= 2); assert.equal(r.break_even_cents, 3784);
  assert.ok((await own.post('/commerce/pricing', { cost_cents: 100, commission_bp: 6000, tax_bp: 3000, target_margin_bp: 1000 })).data.impossible);
});

test('importação por planilha sem duplicar', async () => {
  const rows = [
    { pedido: 'P-10', data: '01/11/2026', cliente: 'Bia', sku: 'CAM-1', quantidade: 1, preco_cents: 5000, status: 'entregue', comissao_cents: 900 },
    { pedido: 'P-10', data: '01/11/2026', cliente: 'Bia', sku: 'BON-1', quantidade: 1, preco_cents: 3000, status: 'entregue' },
    { pedido: 'P-11', data: '02/11/2026', sku: 'NAO-EXISTE', produto: 'Item avulso', quantidade: 2, preco_cents: 1000, status: 'pago' },
    { pedido: 'P-12', data: '31/02/2026', sku: 'CAM-1', quantidade: 1, preco_cents: 5000 },
    { pedido: 'P-13', data: '03/11/2026', sku: 'CAM-1', quantidade: 1, preco_cents: 5000, status: 'esquisito' },
  ];
  const r = (await own.post('/commerce/import', { channel_id: CH, rows })).data;
  assert.equal(r.created, 2); assert.equal(r.errors.length, 2);
  assert.equal((await own.post('/commerce/import', { channel_id: CH, rows: rows.slice(0, 3) })).data.skipped, 2, 'não duplica');
  const list = (await own.get('/commerce/orders?q=P-10')).data.rows; assert.equal(list.length, 1);
  assert.equal(list[0].status, 'delivered'); assert.equal(list[0].commission_cents, 900); assert.equal(list[0].fin_entry_id, null, 'sem lançar no Finance por padrão');
  assert.equal(await stockOf(own, P2), 0, 'baixa feita');
  const p11 = (await own.get('/commerce/orders?q=P-11')).data.rows[0]; assert.equal(p11.stock_pending, false, 'item sem produto não pede baixa');
});

test('relatório e ranking', async () => {
  const r = (await own.get(`/commerce/report?from=2026-01-01&to=${today()}`)).data;
  assert.ok(r.orders >= 2); assert.ok(r.returned >= 1); assert.ok(r.canceled >= 1);
  assert.ok(r.ranking.find(p => p.name === 'Camiseta')); assert.equal(r.by_channel[0].name, 'Shopee');
  const dash = (await own.get('/dashboard')).data; assert.ok(dash.data.commerce);
});

test('Mercado Livre: conexão oficial e sincronização de pedidos', async () => {
  CH_ML = (await own.post('/commerce/channels', { kind: 'mercadolivre', name: 'Mercado Livre', commission_bp: 1500 })).data.id;
  assert.equal((await own.post(`/commerce/channels/${CH}/ml/connect`, {})).status, 400, 'só canal ML');
  assert.equal((await own.post(`/commerce/channels/${CH_ML}/ml/sync`, {})).status, 409, 'sem conexão não sincroniza');
  const c = (await own.post(`/commerce/channels/${CH_ML}/ml/connect`, {})).data; const u = new URL(c.url);
  assert.equal(u.searchParams.get('client_id'), 'app123'); const state = u.searchParams.get('state');
  // retorno com estado inválido
  let r = await fetch(`${S.base}/api/public/commerce/ml/callback?code=bom&state=xxx`, { redirect: 'manual' });
  assert.match(r.headers.get('location'), /erro=/);
  r = await fetch(`${S.base}/api/public/commerce/ml/callback?code=bom&state=${state}`, { redirect: 'manual' });
  assert.match(r.headers.get('location'), /ok=ml/);
  r = await fetch(`${S.base}/api/public/commerce/ml/callback?code=bom&state=${state}`, { redirect: 'manual' });
  assert.match(r.headers.get('location'), /erro=/, 'estado usado só uma vez');
  const set = (await own.get('/commerce/setup')).data, ch = set.channels.find(x => x.id === CH_ML);
  assert.equal(ch.integration.connected, true); assert.equal(ch.integration.account, 'LOJADOGIL');
  assert.ok(!JSON.stringify(set).includes('AT-1'), 'token não sai do servidor');
  // outra empresa não conecta a mesma conta
  const och = (await other.post('/commerce/channels', { kind: 'mercadolivre', name: 'ML' })).data.id;
  const st2 = new URL((await other.post(`/commerce/channels/${och}/ml/connect`, {})).data.url).searchParams.get('state');
  r = await fetch(`${S.base}/api/public/commerce/ml/callback?code=bom&state=${st2}`, { redirect: 'manual' });
  assert.match(decodeURIComponent(r.headers.get('location')), /já está conectada/);
  // sincronização
  const s = (await own.post(`/commerce/channels/${CH_ML}/ml/sync`, {})).data; assert.equal(s.created, 3, JSON.stringify(s));
  assert.ok(mlCalls.some(x => x.url.startsWith('/orders/search?seller=777') && x.auth === 'Bearer AT-1'));
  const L = (await own.get('/commerce/orders?channel=' + CH_ML)).data.rows;
  const paid = L.find(o => o.external_id === '2000001'); assert.equal(paid.status, 'paid'); assert.equal(paid.commission_cents, 1500); assert.equal(paid.source, 'mercadolivre');
  assert.equal(L.find(o => o.external_id === '2000002').status, 'canceled');
  assert.equal(await stockOf(own, P1), 7000, 'baixa do pedido pago');
  // de novo: nada duplicado
  assert.equal((await own.post(`/commerce/channels/${CH_ML}/ml/sync`, {})).data.created, 0);
  // item sem produto: liga ao produto e dá baixa
  const o3 = (await own.get('/commerce/orders/' + L.find(o => o.external_id === '2000003').id)).data;
  assert.equal((await own.post(`/commerce/orders/${o3.id}/stock`, {})).status, 409, 'sem produto ligado');
  assert.equal((await own.put(`/commerce/orders/${o3.id}/items/${o3.items[0].id}`, { product_id: P1 })).status, 200);
  assert.equal((await own.post(`/commerce/orders/${o3.id}/stock`, {})).status, 200);
  assert.equal(await stockOf(own, P1), 6000);
  assert.equal((await own.post(`/commerce/channels/${CH_ML}/ml/disconnect`, {})).status, 200);
  assert.equal((await own.get('/commerce/setup')).data.channels.find(x => x.id === CH_ML).integration.connected, false);
});

test('sem as chaves da BOUT, o Mercado Livre não finge conexão', async () => {
  const S2 = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth' });
  try {
    const c = client(S2.base); await signup(c, 'Zé', 'ze@cm.com', 'Loja Zé');
    await c.post('/modules/commerce/toggle', { enabled: true, withDependencies: true });
    const id = (await c.post('/commerce/channels', { kind: 'mercadolivre', name: 'ML' })).data.id;
    assert.equal((await c.get('/commerce/setup')).data.ml_configured, false);
    const r = await c.post(`/commerce/channels/${id}/ml/connect`, {}); assert.equal(r.status, 409); assert.match(r.data.erro, /ainda não foi configurada/);
  } finally { S2.stop(); }
});
