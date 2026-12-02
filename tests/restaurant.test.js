'use strict';
// BOUT Restaurant: cardápio, mesas, comanda única por mesa, itens com adicionais, cozinha, taxa de serviço, desconto,
// pagamento dividido com troco, fechamento no Finance uma vez, cancelamentos, permissões e isolamento.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let S, own, waiter, cook, other, CAT, BURGER, SODA, BACON, T1, T2, ORD;
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });
async function invite(role, email, name) {
  const roles = (await own.get('/team')).data.roles, inv = await own.post('/invites', { email, roleId: roles.find(r => r.key === role).id });
  const c = client(S.base); await signup(c, name, email, null, { invite: inv.data.link.split('#convite/')[1] }); return c;
}
before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth' });
  own = client(S.base);
  await signup(own, 'Rui Dono', 'rui@rst.com', 'Restaurante do Rui');
  assert.equal((await own.post('/modules/restaurant/toggle', { enabled: true, withDependencies: true })).status, 200);
  assert.equal((await own.post('/modules/finance/toggle', { enabled: true, withDependencies: true })).status, 200);
  waiter = await invite('reception', 'gar@rst.com', 'Garçom');
  cook = await invite('professional', 'coz@rst.com', 'Cozinha');
  other = client(S.base); await signup(other, 'Outro', 'outro@rst.com', 'Outro');
});
after(() => S && S.stop());

test('cardápio e mesas', async () => {
  CAT = (await own.post('/restaurant/categories', { name: 'Lanches' })).data.id;
  BURGER = (await own.post('/restaurant/items', { name: 'X-Burger', category_id: CAT, price_cents: 3000 })).data.id;
  SODA = (await own.post('/restaurant/items', { name: 'Refrigerante', price_cents: 800, kitchen: false })).data.id;
  BACON = (await own.post('/restaurant/addons', { name: 'Bacon', price_cents: 500 })).data.id;
  T1 = (await own.post('/restaurant/tables', { name: '1', seats: 4 })).data.id;
  T2 = (await own.post('/restaurant/tables', { name: '2' })).data.id;
  assert.equal((await own.post('/restaurant/tables', { name: '1' })).status, 409);
  assert.equal((await waiter.post('/restaurant/items', { name: 'X', price_cents: 1 })).status, 403, 'garçom não mexe no cardápio');
  assert.equal((await own.post('/restaurant/items', { name: 'Sem preço' })).status, 400);
});

test('comanda de mesa: pedidos, cozinha, taxa, desconto e fechamento', async () => {
  ORD = (await waiter.post('/restaurant/orders', { kind: 'table', table_id: T1, people: 2 })).data.id;
  assert.equal((await waiter.post('/restaurant/orders', { kind: 'table', table_id: T1 })).status, 409, 'uma comanda por mesa');
  assert.equal((await waiter.post(`/restaurant/orders/${ORD}/items`, { items: [{ item_id: BURGER, qty: 2, addon_ids: [BACON], notes: 'sem cebola' }, { item_id: SODA, qty: 2 }] })).status, 200);
  let k = (await cook.get('/restaurant/kitchen')).data.rows;
  assert.equal(k.length, 1, 'bebida não vai para a cozinha'); assert.equal(k[0].where, 'Mesa 1'); assert.equal(k[0].addons[0].name, 'Bacon');
  assert.equal((await waiter.post(`/restaurant/order-items/${k[0].id}/status`, { status: 'preparing' })).status, 403, 'garçom não opera a cozinha');
  assert.equal((await cook.post(`/restaurant/order-items/${k[0].id}/status`, { status: 'served' })).status, 409, 'não pula para servido');
  assert.equal((await cook.post(`/restaurant/order-items/${k[0].id}/status`, { status: 'preparing' })).status, 200);
  assert.equal((await cook.post(`/restaurant/orders/${ORD}/close`, { payments: [{ method: 'pix', amount_cents: 1 }] })).status, 403, 'cozinha não fecha conta');
  let o = (await own.get('/restaurant/orders/' + ORD)).data;
  assert.equal(o.subtotal_cents, 2 * 3500 + 2 * 800); assert.equal(o.service_cents, 860); assert.equal(o.total_cents, 8600 + 860);
  assert.equal((await own.put('/restaurant/orders/' + ORD, { discount_cents: 99999 })).status, 400);
  assert.equal((await cook.put('/restaurant/orders/' + ORD, { discount_cents: 100 })).status, 403, 'desconto só no caixa');
  o = (await own.put('/restaurant/orders/' + ORD, { discount_cents: 460 })).data;
  assert.equal(o.total_cents, 9000);
  assert.equal((await own.post(`/restaurant/orders/${ORD}/close`, { payments: [{ method: 'pix', amount_cents: 9000 }] })).status, 409, 'item ainda em preparo');
  assert.equal((await own.post(`/restaurant/orders/${ORD}/close`, { force: true, payments: [{ method: 'pix', amount_cents: 5000 }] })).status, 400, 'pago a menos');
  assert.equal((await own.post(`/restaurant/orders/${ORD}/close`, { force: true, payments: [{ method: 'pix', amount_cents: 10000 }] })).status, 400, 'troco só em dinheiro');
  const c = await own.post(`/restaurant/orders/${ORD}/close`, { force: true, payments: [{ method: 'pix', amount_cents: 5000 }, { method: 'cash', amount_cents: 5000 }] });
  assert.equal(c.status, 200); assert.equal(c.data.change_cents, 1000); assert.ok(c.data.fin_entry_id);
  const fin = (await own.get('/finance/entries/' + c.data.fin_entry_id)).data;
  assert.equal(fin.amount_cents, 9000); assert.ok(fin.paid_date);
  assert.equal((await own.post(`/restaurant/orders/${ORD}/close`, { payments: [{ method: 'pix', amount_cents: 9000 }] })).status, 409, 'não fecha duas vezes');
  assert.equal((await waiter.post('/restaurant/orders', { kind: 'table', table_id: T1 })).status, 200, 'mesa liberada');
  assert.equal((await cook.get('/restaurant/kitchen')).data.rows.length, 0, 'cozinha limpa após fechar');
});

test('delivery, cancelamentos, em falta e relatório', async () => {
  assert.equal((await waiter.post('/restaurant/orders', { kind: 'delivery', customer_name: 'Ana' })).status, 400, 'endereço obrigatório');
  const d = (await waiter.post('/restaurant/orders', { kind: 'delivery', customer_name: 'Ana', customer_phone: '11999990000', address: 'Rua A, 10', delivery_fee_cents: 700 })).data.id;
  await waiter.post(`/restaurant/orders/${d}/items`, { item_id: BURGER });
  let o = (await own.get('/restaurant/orders/' + d)).data;
  assert.equal(o.delivery_status, 'preparing'); assert.equal(o.service_cents, 0); assert.equal(o.total_cents, 3700);
  const it = o.items[0].id;
  assert.equal((await waiter.post(`/restaurant/order-items/${it}/cancel`, { reason: 'x' })).status, 200, 'recepção tem restaurant.close');
  assert.equal((await cook.post(`/restaurant/order-items/${it}/cancel`, { reason: 'x' })).status, 403);
  o = (await own.get('/restaurant/orders/' + d)).data; assert.equal(o.total_cents, 700);
  assert.equal((await own.post(`/restaurant/orders/${d}/cancel`, {})).status, 400, 'motivo obrigatório');
  assert.equal((await own.post(`/restaurant/orders/${d}/cancel`, { reason: 'Cliente desistiu' })).status, 200);
  await own.put('/restaurant/items/' + SODA, { available: false });
  const cnt = (await waiter.post('/restaurant/orders', { kind: 'counter' })).data.id;
  assert.equal((await waiter.post(`/restaurant/orders/${cnt}/items`, { item_id: SODA })).status, 409, 'item em falta');
  const h = (await own.get('/restaurant/history')).data;
  assert.equal(h.orders, 1); assert.equal(h.total_cents, 9000); assert.equal(h.rows.length, 2);
  assert.equal((await cook.get('/restaurant/history')).status, 403);
  assert.equal((await own.get('/dashboard')).data.data.restaurant.revenue_today_cents, 9000);
  assert.equal((await other.get('/restaurant/orders/' + ORD)).status === 200, false, 'isolamento');
  assert.equal((await other.post(`/restaurant/orders/${cnt}/items`, { item_id: BURGER })).status === 200, false);
});
