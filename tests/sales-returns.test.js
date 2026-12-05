'use strict';
// PDV · Logística reversa: devolução de itens do pedido de venda com rastreio, volta ao estoque e reembolso em contas a
// pagar; nunca devolve mais do que foi vendido. Dados fictícios.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let S, own, sel, cust, prod, order, item, retId;
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });
const balance = async () => (await own.get(`/stock/products/${prod}`)).data.balances[0].qty_m;

before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth' });
  own = client(S.base); await signup(own, 'Dona', 'dona@reversa.com', 'Loja Reversa (fictícia)');
  for (const m of ['finance', 'stock', 'pdv']) assert.equal((await own.post(`/modules/${m}/toggle`, { enabled: true, withDependencies: true })).status, 200, m);
  const roles = (await own.get('/team')).data.roles, inv = await own.post('/invites', { email: 'v@reversa.com', roleId: roles.find(r => r.key === 'sales').id });
  sel = client(S.base); await signup(sel, 'Vendedor', 'v@reversa.com', null, { invite: inv.data.link.split('#convite/')[1] });
  cust = (await own.post('/customers', { name: 'Cliente Devolução (fictício)' })).data.id;
  prod = (await own.post('/stock/products', { name: 'Amortecedor (fictício)', sku: 'AM-1', unit: 'UN', price_cents: 20000, initial_qty_m: 10000 })).data.id;
  order = (await own.post('/sales/orders', { customer_id: cust, items: [{ product_id: prod, qty_m: 4000, unit_price_cents: 20000, discount_cents: 4000 }] })).data;
  await own.post(`/sales/orders/${order.id}/stock`, { apply: true });
  item = (await own.get(`/sales/orders/${order.id}/returnable`)).data.items[0];
});
after(() => S && S.stop());

test('solicita devolução de parte do pedido com valor líquido; não passa do que foi vendido', async () => {
  assert.equal(item.left_m, 4000); assert.equal(await balance(), 6000);
  assert.equal((await sel.post('/sales/returns', { order_id: order.id, items: [{ order_item_id: item.id, qty_m: 1000 }] })).status, 400, 'motivo obrigatório');
  assert.equal((await sel.post('/sales/returns', { order_id: order.id, reason: 'Defeito', items: [{ order_item_id: item.id, qty_m: 5000 }] })).status, 400, 'mais do que foi vendido');
  const r = (await sel.post('/sales/returns', { order_id: order.id, reason: 'Peça com defeito de fábrica', items: [{ order_item_id: item.id, qty_m: 1000 }] })).data;
  retId = r.id; assert.equal(r.number, 1); assert.equal(r.total_cents, 19000, '(4 x 200 − 40) / 4 = 190 por unidade');
  assert.equal((await own.get(`/sales/orders/${order.id}/returnable`)).data.items[0].left_m, 3000);
});

test('rastreio, recebimento com volta ao estoque e reembolso em contas a pagar', async () => {
  assert.equal((await sel.put(`/sales/returns/${retId}/shipping`, { carrier: 'Correios', tracking_code: 'AB123456789BR', shipped: true })).data.ok, true);
  let d = (await own.get(`/sales/returns/${retId}`)).data; assert.equal(d.status_label, 'Em trânsito'); assert.equal(d.tracking_code, 'AB123456789BR');
  assert.equal((await own.post(`/sales/returns/${retId}/finish`, { refund_method: 'pix' })).status, 409, 'finaliza só depois de receber');
  assert.equal((await sel.post(`/sales/returns/${retId}/receive`, { restock: true })).status, 403, 'quem recebe é quem gerencia');
  assert.equal((await own.post(`/sales/returns/${retId}/receive`, { restock: true })).data.restocked, true);
  assert.equal(await balance(), 7000);
  assert.equal((await own.post(`/sales/returns/${retId}/receive`, { restock: true })).data.already, true); assert.equal(await balance(), 7000, 'não soma duas vezes');
  assert.equal((await own.post(`/sales/returns/${retId}/cancel`, { reason: 'x' })).status, 409, 'recebida não cancela');
  assert.equal((await own.post(`/sales/returns/${retId}/finish`, { refund_method: 'pix', refund_cents: 99999 })).status, 400, 'reembolso não passa do valor');
  const f = (await own.post(`/sales/returns/${retId}/finish`, { refund_method: 'pix', refund_cents: 19000 })).data; assert.ok(f.fin_entry_id);
  const e = (await own.get('/finance/entries?kind=expense&status=open')).data.rows.find(x => x.id === f.fin_entry_id);
  assert.equal(e.amount_cents, 19000); assert.equal(e.payment_method, 'pix');
  d = (await own.get(`/sales/returns/${retId}`)).data; assert.equal(d.status, 'finished'); assert.equal(d.refund_label, 'Pix');
});

test('cancelar libera a quantidade; lista filtra por situação e busca', async () => {
  const r = (await sel.post('/sales/returns', { order_id: order.id, reason: 'Cliente desistiu', items: [{ order_item_id: item.id, qty_m: 3000 }] })).data;
  assert.equal((await own.get(`/sales/orders/${order.id}/returnable`)).data.items[0].left_m, 0);
  assert.equal((await own.post(`/sales/returns/${r.id}/cancel`, { reason: 'Aberta por engano' })).data.ok, true);
  assert.equal((await own.get(`/sales/orders/${order.id}/returnable`)).data.items[0].left_m, 3000);
  assert.equal((await own.get('/sales/returns?status=finished')).data.rows.length, 1);
  assert.equal((await own.get('/sales/returns?q=AB1234')).data.rows[0].number, 1);
  assert.equal((await own.get(`/sales/returns?q=${order.number}`)).data.rows.length, 2, 'busca pelo nº do pedido');
});
