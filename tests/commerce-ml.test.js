'use strict';
// BOUT Commerce · Mercado Livre direto do BOUT (servidor falso da API oficial): importar anúncios ligando pelo SKU e
// criando produtos, estoque automático só quando ligado, publicar com fotos/categoria/atributos, erro do ML repassado,
// atualizar preço, perguntas e respostas, permissões, isolamento e recusa sem conexão.
const http = require('node:http');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let S, ML, own, sales, other, CH, P1, P2, P3;
const calls = [];
const last = (m, re) => [...calls].reverse().find(c => c.method === m && re.test(c.url));
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });
const PIC = 'data:image/jpeg;base64,' + Buffer.from('jpeg-falso').toString('base64');

before(async () => {
  ML = http.createServer((req, res) => {
    const chunks = []; req.on('data', d => chunks.push(d)); req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8'); calls.push({ method: req.method, url: req.url, body, type: req.headers['content-type'] || '' });
      const j = (s, o) => { res.writeHead(s, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
      const u = req.url;
      if (u === '/oauth/token') return j(200, { access_token: 'AT-1', refresh_token: 'RT-1', expires_in: 21600, user_id: 777 });
      if (u === '/users/me') return j(200, { id: 777, nickname: 'LOJA-ML' });
      if (u.startsWith('/orders/search')) return j(200, { results: [] });
      if (u.startsWith('/users/777/items/search')) return j(200, { results: ['MLB111', 'MLB999'] });
      if (u.startsWith('/items?ids=')) return j(200, [
        { code: 200, body: { id: 'MLB111', title: 'Camiseta preta', price: 59.9, status: 'active', available_quantity: 3, permalink: 'https://produto.mercadolivre.com.br/MLB111', seller_custom_field: 'CAM-1' } },
        { code: 200, body: { id: 'MLB999', title: 'Caneca branca', price: 25, status: 'paused', attributes: [{ id: 'SELLER_SKU', value_name: 'CAN-9' }] } },
      ]);
      if (u.startsWith('/sites/MLB/domain_discovery/search')) return j(200, [{ domain_id: 'MLB-HATS', domain_name: 'Bonés', category_id: 'MLB1234', category_name: 'Bonés' }]);
      if (u === '/pictures/items/upload' && req.method === 'POST') return /multipart\/form-data/.test(req.headers['content-type'] || '') ? j(201, { id: 'PIC-1' }) : j(400, { message: 'sem arquivo' });
      if (u === '/items' && req.method === 'POST') { const b = JSON.parse(body); return b.category_id === 'MLB0000' ? j(400, { message: 'Validation error', cause: [{ code: 'item.attributes.missing_required', message: 'Atributo BRAND obrigatório' }] }) : j(201, { id: 'MLB555', title: b.title, status: 'active', permalink: 'https://produto.mercadolivre.com.br/MLB555' }); }
      if (/^\/items\/MLB\d+\/description$/.test(u)) return j(201, {});
      if (/^\/items\/MLB\d+$/.test(u) && req.method === 'PUT') { const b = JSON.parse(body); return j(200, { id: u.split('/')[2], status: b.status || 'active' }); }
      if (u.startsWith('/questions/search')) return j(200, { questions: [{ id: 9001, text: 'Tem tamanho G?', item_id: 'MLB111', date_created: new Date().toISOString() }] });
      if (u === '/answers' && req.method === 'POST') return j(200, { id: 9001, status: 'ANSWERED' });
      j(404, { message: 'not found' });
    });
  });
  await new Promise(r => ML.listen(0, r));
  const url = `http://localhost:${ML.address().port}`;
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth', ML_CLIENT_ID: 'app123', ML_CLIENT_SECRET: 'segredo', ML_API_URL: url, ML_AUTH_URL: url });
  own = client(S.base); await signup(own, 'Gil', 'gil@cmml.com', 'Loja ML');
  assert.equal((await own.post('/modules/commerce/toggle', { enabled: true, withDependencies: true })).status, 200);
  P1 = (await own.post('/stock/products', { name: 'Camiseta', sku: 'CAM-1', price_cents: 5990, initial_qty_m: 10000, initial_cost_cents: 2000 })).data.id;
  P2 = (await own.post('/stock/products', { name: 'Boné aba reta', sku: 'BON-1', barcode: '7891234567895', price_cents: 4500, initial_qty_m: 5000, initial_cost_cents: 1500 })).data.id;
  P3 = (await own.post('/stock/products', { name: 'Chaveiro', sku: 'CHA-1', price_cents: 900 })).data.id;
  CH = (await own.post('/commerce/channels', { kind: 'mercadolivre', name: 'Mercado Livre', commission_bp: 1600 })).data.id;
  const roles = (await own.get('/team')).data.roles;
  const inv = await own.post('/invites', { email: 'ven@cmml.com', roleId: roles.find(r => r.key === 'sales').id });
  sales = client(S.base); await signup(sales, 'Vendedor', 'ven@cmml.com', null, { invite: inv.data.link.split('#convite/')[1] });
  other = client(S.base); await signup(other, 'Outro', 'outro@cmml.com', 'Outra ML'); await other.post('/modules/commerce/toggle', { enabled: true, withDependencies: true });
});
after(() => { ML && (ML.closeAllConnections(), ML.close()); S && S.stop(); });

test('sem a conta conectada, nada é enviado ao Mercado Livre', async () => {
  assert.equal((await own.post(`/commerce/channels/${CH}/ml/import-listings`, {})).status, 409);
  assert.equal((await own.get(`/commerce/channels/${CH}/ml/questions`)).status, 409);
  const state = new URL((await own.post(`/commerce/channels/${CH}/ml/connect`, {})).data.url).searchParams.get('state');
  const r = await fetch(`${S.base}/api/public/commerce/ml/callback?code=bom&state=${state}`, { redirect: 'manual' });
  assert.match(r.headers.get('location'), /ok=ml/);
});

test('importar anúncios: liga pelo SKU, cria o produto que falta e não duplica', async () => {
  assert.equal((await sales.post(`/commerce/channels/${CH}/ml/import-listings`, {})).status, 403, 'vendedor não importa');
  const r = (await own.post(`/commerce/channels/${CH}/ml/import-listings`, { create_products: true })).data;
  assert.equal(r.found, 2); assert.equal(r.created, 2); assert.equal(r.products_created, 1); assert.equal(r.unmatched_total, 0);
  const L = (await own.get('/commerce/listings')).data.rows;
  const cam = L.find(l => l.external_id === 'MLB111'); assert.equal(cam.product_id, P1); assert.equal(cam.price_cents, 5990); assert.equal(cam.sync_stock, 0, 'importado chega sem estoque automático');
  assert.equal(cam.permalink, 'https://produto.mercadolivre.com.br/MLB111');
  const can = L.find(l => l.external_id === 'MLB999'); assert.equal(can.status, 'paused'); assert.equal(can.sku, 'CAN-9');
  const r2 = (await own.post(`/commerce/channels/${CH}/ml/import-listings`, {})).data; assert.equal(r2.created, 0); assert.equal(r2.updated, 2);
});

test('estoque automático: só envia quando ligado e quando o saldo mudou', async () => {
  const cam = (await own.get('/commerce/listings')).data.rows.find(l => l.external_id === 'MLB111');
  assert.equal((await own.post(`/commerce/channels/${CH}/ml/push-stock`, {})).data.pushed, 0, 'desligado: não mexe');
  assert.equal((await own.put('/commerce/listings/' + cam.id, { sync_stock: true })).status, 200);
  assert.equal((await own.post(`/commerce/channels/${CH}/ml/push-stock`, {})).data.pushed, 1);
  assert.deepEqual(JSON.parse(last('PUT', /^\/items\/MLB111$/).body), { available_quantity: 10 });
  assert.equal((await own.post(`/commerce/channels/${CH}/ml/push-stock`, {})).data.pushed, 0, 'saldo igual ao último enviado');
  const s = (await own.post(`/commerce/channels/${CH}/ml/sync`, {})).data; assert.equal(s.stock_pushed, 0);
});

test('publicar no Mercado Livre com fotos, categoria e atributos', async () => {
  const cat = (await own.get(`/commerce/channels/${CH}/ml/categories?q=Boné aba reta`)).data.rows; assert.equal(cat[0].id, 'MLB1234');
  assert.equal((await own.get(`/commerce/channels/${CH}/ml/categories?q=ab`)).status, 400);
  const L2 = (await own.post('/commerce/listings', { channel_id: CH, product_id: P2, title: 'Boné aba reta preto', price_cents: 4990 })).data.id;
  const base = { category_id: 'MLB1234', listing_type: 'gold_special', condition: 'new', brand: 'BOUT', description: 'Boné de algodão', pictures: [PIC] };
  assert.equal((await own.post(`/commerce/listings/${L2}/ml/publish`, { ...base, pictures: [] })).status, 400, 'sem foto');
  assert.equal((await own.post(`/commerce/listings/${L2}/ml/publish`, { ...base, pictures: ['data:text/html;base64,AAAA'] })).status, 400, 'foto inválida');
  const bad = await own.post(`/commerce/listings/${L2}/ml/publish`, { ...base, category_id: 'MLB0000' });
  assert.equal(bad.status, 502); assert.match(bad.data.erro, /BRAND obrigatório/, 'a mensagem do ML chega ao usuário');
  const r = await own.post(`/commerce/listings/${L2}/ml/publish`, base); assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.item_id, 'MLB555');
  assert.match(last('POST', /^\/pictures\/items\/upload$/).type, /multipart\/form-data/);
  const item = JSON.parse(last('POST', /^\/items$/).body);
  assert.equal(item.price, 49.9); assert.equal(item.available_quantity, 5); assert.equal(item.currency_id, 'BRL'); assert.deepEqual(item.pictures, [{ id: 'PIC-1' }]);
  assert.deepEqual(item.attributes.find(a => a.id === 'SELLER_SKU'), { id: 'SELLER_SKU', value_name: 'BON-1' });
  assert.equal(item.attributes.find(a => a.id === 'GTIN').value_name, '7891234567895', 'código de barras do produto');
  assert.equal(JSON.parse(last('POST', /^\/items\/MLB555\/description$/).body).plain_text, 'Boné de algodão');
  const l = (await own.get('/commerce/listings')).data.rows.find(x => x.id === L2);
  assert.equal(l.external_id, 'MLB555'); assert.equal(l.sync_stock, 1); assert.equal(l.pushed_qty, 5);
  assert.equal((await own.post(`/commerce/listings/${L2}/ml/publish`, base)).status, 409, 'não publica duas vezes');
  // sem saldo não anuncia
  const L3 = (await own.post('/commerce/listings', { channel_id: CH, product_id: P3, price_cents: 990 })).data.id;
  assert.equal((await own.post(`/commerce/listings/${L3}/ml/publish`, base)).status, 409);
  // preço novo vai para o ML
  assert.equal((await own.put('/commerce/listings/' + L2, { price_cents: 5290 })).status, 200);
  assert.equal((await own.post(`/commerce/listings/${L2}/ml/push`, {})).status, 200);
  const put = JSON.parse(last('PUT', /^\/items\/MLB555$/).body); assert.equal(put.price, 52.9); assert.equal(put.available_quantity, 5); assert.equal(put.status, 'active');
  assert.equal((await other.post(`/commerce/listings/${L2}/ml/push`, {})).status, 404, 'outra empresa não mexe');
});

test('perguntas do Mercado Livre: ver e responder', async () => {
  const q = (await sales.get(`/commerce/channels/${CH}/ml/questions`)).data.rows;
  assert.equal(q[0].text, 'Tem tamanho G?'); assert.equal(q[0].item_title, 'Camiseta preta');
  assert.equal((await sales.post(`/commerce/channels/${CH}/ml/questions/9001/answer`, { text: 'Tem sim!' })).status, 403, 'vendedor só lê');
  assert.equal((await own.post(`/commerce/channels/${CH}/ml/questions/9001/answer`, { text: '' })).status, 400);
  assert.equal((await own.post(`/commerce/channels/${CH}/ml/questions/abc/answer`, { text: 'oi' })).status, 400);
  assert.equal((await own.post(`/commerce/channels/${CH}/ml/questions/9001/answer`, { text: 'Tem sim!' })).status, 200);
  assert.deepEqual(JSON.parse(last('POST', /^\/answers$/).body), { question_id: 9001, text: 'Tem sim!' });
  assert.equal((await other.get(`/commerce/channels/${CH}/ml/questions`)).status, 400, 'canal de outra empresa');
});
