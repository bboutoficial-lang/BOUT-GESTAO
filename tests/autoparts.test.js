'use strict';
// Perfil Comerciante de autopeças: busca por código original/paralelo, aplicação confirmada por motor, reserva com
// prateleira conferida, última unidade reservada some do balcão, divergência com o saldo do canal impede a segunda
// reserva, ajuste de saldo aprovado pelo gestor, indicador linhas atendidas de imediato ÷ solicitadas, papéis e isolamento.
// Dados fictícios só neste teste local.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let S, own, balc, est, ger, other, P10, P16, PL, REQ, APPID;
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });
const ref = () => 'ref-' + Math.random().toString(36).slice(2, 14);
async function invite(role, email, name) {
  const roles = (await own.get('/team')).data.roles, inv = await own.post('/invites', { email, roleId: roles.find(r => r.key === role).id });
  const c = client(S.base); await signup(c, name, email, null, { invite: inv.data.link.split('#convite/')[1] }); return c;
}

before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth' });
  own = client(S.base); await signup(own, 'Dono Autopeças', 'dono@ap.com', 'Autopeças Teste (fictícia)');
  assert.equal((await own.post('/onboarding/complete', { name: 'Autopeças Teste (fictícia)', segment: 'autopecas', team_mode: 'team', theme: 'carbon-black', colorMode: 'dark', modules: ['stock', 'pdv', 'finance'] })).status, 200);
  balc = await invite('reception', 'balc@ap.com', 'Balconista');
  est = await invite('stock', 'est@ap.com', 'Estoquista');
  ger = await invite('manager', 'ger@ap.com', 'Gestor');
  other = client(S.base); await signup(other, 'Outra', 'outra@ap.com', 'Outra Loja (fictícia)');
  await other.post('/modules/stock/toggle', { enabled: true, withDependencies: true });
  P10 = (await est.post('/stock/products', { name: 'Filtro de óleo motor 1.0 (fictício)', sku: 'FO-100', price_cents: 3590, initial_qty_m: 3000, initial_cost_cents: 1800 })).data.id;
  P16 = (await est.post('/stock/products', { name: 'Filtro de óleo motor 1.6 (fictício)', sku: 'FO-160', price_cents: 4290, initial_qty_m: 2000, initial_cost_cents: 2100 })).data.id;
  PL = (await est.post('/stock/products', { name: 'Sensor de rotação (fictício)', sku: 'SR-9', price_cents: 18990, initial_qty_m: 1000, initial_cost_cents: 9000 })).data.id;
  assert.ok(P10 && P16 && PL);
});
after(() => S && S.stop());

test('perfil v2 abre no painel Hoje do estoque', async () => {
  const pr = (await own.get('/profiles')).data;
  assert.equal(pr.current.key, 'autopecas');
  const p = pr.profiles.find(x => x.key === 'autopecas'); assert.equal(p.version, 2); assert.equal(p.home, 'estoque?aba=hoje');
  assert.equal((await own.get('/stock/setup')).data.profile, 'autopecas');
});

test('operação principal: código paralelo, motor filtra só a aplicação confirmada, prateleira e última unidade', async () => {
  // estoquista cadastra prateleira, códigos e aplicações (mesmos anos, motores diferentes)
  assert.equal((await est.put(`/parts/products/${P10}/info`, { manufacturer: 'Marca X (fictícia)', location: 'A-12' })).status, 200);
  assert.equal((await est.post(`/parts/products/${P10}/refs`, { code: 'OR-55.001', kind: 'original' })).status, 200);
  assert.equal((await est.post(`/parts/products/${P10}/refs`, { code: 'PX 7788', kind: 'parallel', brand: 'Paralela (fictícia)' })).status, 200);
  assert.equal((await est.post(`/parts/products/${P10}/refs`, { code: 'px-7788' })).status, 409, 'código repetido');
  await est.post(`/parts/products/${P16}/refs`, { code: 'OR-55.001', kind: 'original' });
  const a10 = await est.post(`/parts/products/${P10}/applications`, { make: 'Fiat', model: 'Uno (fictício)', year_from: 2012, year_to: 2016, engine: '1.0 8V', source: 'manufacturer', source_note: 'Catálogo pág. 12', confirmed: true, file: { name: 'catalogo.png', data: PNG } });
  assert.equal(a10.status, 200, JSON.stringify(a10.data)); APPID = a10.data.id;
  await est.post(`/parts/products/${P16}/applications`, { make: 'Fiat', model: 'Uno (fictício)', year_from: 2012, year_to: 2016, engine: '1.6 16V', confirmed: true });
  await est.post(`/parts/products/${PL}/applications`, { make: 'Fiat', model: 'Uno (fictício)', year_from: 2012, year_to: 2016, engine: '1.0 8V' });   // não confirmada
  assert.equal((await balc.post(`/parts/products/${P10}/applications`, { make: 'X', model: 'Y', year_from: 2000 })).status, 403, 'balconista não cadastra aplicação');

  // busca pelo código paralelo (com outra pontuação) acha a peça
  let r = (await balc.get('/parts/search?code=px7788')).data; assert.deepEqual(r.rows.map(x => x.id), [P10]);
  // código original serve aos dois; filtrar motor deixa só a confirmada para aquele motor
  r = (await balc.get('/parts/search?code=OR55001')).data; assert.equal(r.rows.length, 2);
  r = (await balc.get('/parts/search?make=Fiat&model=Uno&year=2014&engine=1.0%208v')).data;
  assert.deepEqual(r.rows.map(x => x.id), [P10], 'só a peça com aplicação confirmada para o motor 1.0');
  assert.deepEqual(r.unconfirmed.map(x => x.id), [PL], 'a não confirmada aparece à parte, para conferir');
  assert.equal(r.rows[0].fits[0].files.length, 1);
  r = (await balc.get('/parts/search?make=Fiat&model=Uno&year=2014&engine=1.6-16V')).data; assert.deepEqual(r.rows.map(x => x.id), [P16]);
  r = (await balc.get('/parts/search?make=Fiat&model=Uno&year=2019&engine=1.0 8V')).data; assert.equal(r.rows.length, 0, 'fora dos anos');

  // reserva exige a prateleira conferida
  REQ = (await balc.post('/parts/requests', { requester: 'Oficina do Zé (fictícia)', vehicle: 'Uno 2014 1.0' })).data.id;
  assert.equal((await balc.post(`/parts/requests/${REQ}/lines`, { client_ref: ref(), product_id: P10, qty_m: 1000 })).status, 400, 'sem conferir a prateleira A-12');
  const cr = ref();
  let l = await balc.post(`/parts/requests/${REQ}/lines`, { client_ref: cr, product_id: P10, qty_m: 3000, located: true, application_id: APPID });
  assert.equal(l.status, 200, JSON.stringify(l.data)); assert.equal(l.data.line_status, 'reserved'); assert.equal(l.data.request.status_label, 'Pendente (reservado)');
  // repetir o envio (rede caiu) não reserva duas vezes
  l = await balc.post(`/parts/requests/${REQ}/lines`, { client_ref: cr, product_id: P10, qty_m: 3000, located: true });
  assert.equal(l.data.already, true);
  r = (await balc.get('/parts/search?code=px7788')).data; assert.equal(r.rows[0].available_m, 0, 'última unidade reservada deixa de estar disponível no balcão');
  const l2 = await balc.post(`/parts/requests/${REQ}/lines`, { client_ref: ref(), product_id: P10, qty_m: 1000, located: true });
  assert.equal(l2.data.line_status, 'missing'); assert.match(l2.data.line_error, /Sem saldo disponível/);
  assert.equal((await own.get(`/stock/products/${P10}`)).data.balances[0].reserved_m, 3000);
});

test('regressão: última peça vendida no balcão com o canal informando saldo um', async () => {
  // canal externo (sem integração: informado à mão) anuncia 1 unidade do sensor; balcão tem 1
  const c = await est.post(`/parts/products/${PL}/channel-stock`, { channel: 'Mercado Livre', qty_m: 1000 });
  assert.equal(c.status, 200); assert.equal(c.data.divergences.length, 0, 'sem divergência antes da venda');
  const rq = (await balc.post('/parts/requests', { requester: 'Balcão (fictício)' })).data.id;
  const v = await balc.post(`/parts/requests/${rq}/lines`, { client_ref: ref(), product_id: PL, qty_m: 1000 });
  assert.equal(v.data.line_status, 'reserved');
  assert.equal((await balc.post(`/parts/requests/${rq}/deliver`)).status, 400, 'com o financeiro ativo, pergunta como foi pago');
  assert.equal((await balc.post(`/parts/requests/${rq}/deliver`, { payment: 'now', method: 'cash' })).status, 200);
  assert.equal((await balc.post(`/parts/requests/${rq}/deliver`)).data.already, true, 'repetir a entrega não baixa duas vezes');
  // a tela mostra a divergência: SKU, canal, quanto e como corrigir
  const d = (await balc.get('/parts/divergences')).data.rows.find(x => x.product_id === PL);
  assert.ok(d, 'divergência apontada'); assert.equal(d.sku, 'SR-9'); assert.equal(d.channel, 'Mercado Livre'); assert.equal(d.channel_m, 1000); assert.equal(d.available_m, 0); assert.equal(d.diff_m, 1000);
  assert.match(d.fix, /Atualize o anúncio no Mercado Livre para 0/); assert.match(d.source_label, /manualmente/);
  // a segunda reserva local é impedida (fica "em falta", nada reservado)
  const rq2 = (await balc.post('/parts/requests', { requester: 'Outro cliente (fictício)' })).data.id;
  const s = await balc.post(`/parts/requests/${rq2}/lines`, { client_ref: ref(), product_id: PL, qty_m: 1000 });
  assert.equal(s.data.line_status, 'missing'); assert.equal(s.data.divergences.length, 1);
  const bal = (await own.get(`/stock/products/${PL}`)).data.balances[0]; assert.equal(bal.qty_m, 0); assert.equal(bal.reserved_m, 0);
  assert.ok((await own.get('/parts/today')).data.divergences.some(x => x.product_id === PL));
  // canal corrigido → some a divergência
  await est.post(`/parts/products/${PL}/channel-stock`, { channel: 'Mercado Livre', qty_m: 0 });
  assert.equal((await balc.get('/parts/divergences')).data.rows.filter(x => x.product_id === PL).length, 0);
});

test('ajuste de saldo identificado: estoquista conta, gestor aprova; indicador atendidas ÷ solicitadas', async () => {
  assert.equal((await balc.post('/parts/adjustments', { product_id: P16, counted_m: 1000, reason: 'x' })).status, 403, 'balconista não ajusta');
  const a = await est.post('/parts/adjustments', { product_id: P16, counted_m: 1000, reason: 'Contagem na prateleira B-3 (fictícia)' });
  assert.equal(a.status, 200, JSON.stringify(a.data));
  assert.equal((await est.post(`/parts/adjustments/${a.data.id}/decide`, { approve: true })).status, 403, 'estoquista não aprova');
  assert.equal((await ger.post(`/parts/adjustments/${a.data.id}/decide`, { approve: true })).status, 200);
  assert.equal((await ger.post(`/parts/adjustments/${a.data.id}/decide`, { approve: true })).data.already, true);
  assert.equal((await own.get(`/stock/products/${P16}`)).data.balances[0].qty_m, 1000);
  // indicador: 3 linhas solicitadas hoje (P10 reservada, P10 em falta, sensor reservado, sensor em falta) → 2 de 4
  const t = (await own.get('/parts/today')).data;
  assert.equal(t.indicator.requested, 4); assert.equal(t.indicator.served, 2); assert.equal(t.indicator.pct, 50);
  assert.ok(t.reservations.some(r => r.id === REQ)); assert.ok(t.missing.some(m => m.id === P10));
  const old = (await own.get('/parts/indicator?from=2020-01-01&to=2020-01-31')).data; assert.equal(old.pct, null, 'sem base no período');
  assert.equal((await own.get('/parts/indicator?from=2020-02-01&to=2020-01-01')).status, 400);
  // liberar a reserva devolve ao balcão
  const req = (await balc.get(`/parts/requests/${REQ}`)).data, line = req.lines.find(l => l.status === 'reserved');
  assert.equal((await balc.post(`/parts/lines/${line.id}/release`)).status, 200);
  assert.equal((await balc.get('/parts/search?code=px7788')).data.rows[0].available_m, 3000);
  assert.ok((await own.get('/audit')).data.rows.some(x => x.action === 'adjust_approve'));
});

test('isolamento entre empresas e papéis', async () => {
  const pr = (await est.get(`/parts/products/${P10}`)).data; const fileId = pr.applications[0].files[0].id;
  assert.equal((await balc.get(`/parts/files/${fileId}`)).status, 200);
  assert.equal((await other.get(`/parts/files/${fileId}`)).status, 404, 'anexo de outra empresa');
  assert.equal((await other.get(`/parts/products/${P10}`)).status, 404);
  assert.equal((await other.get(`/parts/requests/${REQ}`)).status, 404);
  assert.equal((await other.post(`/parts/requests/${REQ}/lines`, { client_ref: ref(), product_id: P10, located: true })).status, 404, 'pedido de outra empresa');
  assert.equal((await other.post(`/parts/products/${P10}/channel-stock`, { channel: 'X', qty_m: 1 })).status, 404);
  assert.ok(!(await other.get('/parts/divergences')).data.rows.length);
  assert.equal((await other.get('/parts/search?code=px7788')).data.rows.length, 0);
  assert.equal((await est.post(`/parts/requests/${REQ}/cancel`, { reason: 'x' })).status, 200, 'estoquista também atende o balcão');
  // balconista: consulta e reserva no balcão, mas não abre o estoque completo nem vê custo
  assert.equal((await balc.get('/stock/products')).status, 403);
  assert.equal((await balc.get('/stock/setup')).status, 403);
  const bp = (await balc.get(`/parts/products/${P10}`)).data; assert.equal(bp.avg_cost_cents, undefined, 'sem custo para o balcão');
  assert.ok((await est.get(`/parts/products/${P10}`)).data.avg_cost_cents > 0);
  assert.equal((await balc.get('/parts/setup')).data.can.counter, true);
  assert.equal((await balc.get('/parts/adjustments')).status, 403);
});
