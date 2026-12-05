'use strict';
// PDV · Pedidos de venda e propostas comerciais: proposta → pedido, estoque e contas lançados/estornados uma vez só,
// cancelamento estornando, clonar e permissões. Dados fictícios.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let S, own, sel, cust, prod, quoteId, orderId;
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });
const base = () => ({ customer_id: cust, items: [{ product_id: prod, qty_m: 3000, unit_price_cents: 10000, discount_cents: 1000 }], discount_cents: 900, freight_cents: 2000, payment_method: 'boleto', carrier_name: 'Transportadora Fictícia', freight_mode: 'recipient', notes: 'Entregar pela manhã' });
const balance = async () => (await own.get(`/stock/products/${prod}`)).data.balances[0].qty_m;

before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth' });
  own = client(S.base); await signup(own, 'Dona', 'dona@pedidos.com', 'Loja Pedidos (fictícia)');
  for (const m of ['finance', 'stock', 'pdv']) assert.equal((await own.post(`/modules/${m}/toggle`, { enabled: true, withDependencies: true })).status, 200, m);
  const roles = (await own.get('/team')).data.roles, inv = await own.post('/invites', { email: 'v@pedidos.com', roleId: roles.find(r => r.key === 'sales').id });
  sel = client(S.base); await signup(sel, 'Vendedor', 'v@pedidos.com', null, { invite: inv.data.link.split('#convite/')[1] });
  cust = (await own.post('/customers', { name: 'Cliente Atacado (fictício)' })).data.id;
  prod = (await own.post('/stock/products', { name: 'Filtro de óleo (fictício)', sku: 'F-1', unit: 'UN', price_cents: 10000, initial_qty_m: 10000 })).data.id;
  await own.put('/pdv/settings', { commission_pct: 2 });
});
after(() => S && S.stop());

test('proposta comercial: totais, comissão padrão e conversão em pedido (uma vez)', async () => {
  assert.equal((await own.post('/sales/orders', { kind: 'quote', items: [] })).status, 400);
  assert.equal((await own.post('/sales/orders', { kind: 'quote', ...base(), customer_id: null })).status, 400, 'cliente obrigatório');
  const q = (await own.post('/sales/orders', { kind: 'quote', ...base(), valid_until: '2026-12-31' })).data; quoteId = q.id; assert.equal(q.number, 1);
  const d = (await own.get(`/sales/orders/${quoteId}`)).data;
  assert.equal(d.items_cents, 29000); assert.equal(d.total_cents, 29000 - 900 + 2000); assert.equal(d.commission_bp, 200); assert.equal(d.status_label, 'Em aberto');
  const c = (await own.post(`/sales/orders/${quoteId}/convert`, {})).data; orderId = c.id; assert.equal(c.number, 1, 'numeração do pedido é separada');
  assert.equal((await own.post(`/sales/orders/${quoteId}/convert`, {})).data.id, orderId, 'converter de novo devolve o mesmo pedido');
  const q2 = (await own.get(`/sales/orders/${quoteId}`)).data; assert.equal(q2.status, 'approved'); assert.equal(q2.converted.number, 1);
  assert.equal((await own.get('/sales/orders?kind=quote&status=approved')).data.rows[0].converted_number, 1);
});

test('parcelas precisam somar o total; editar só em aberto e sem lançamentos', async () => {
  const bad = { ...base(), installments: [{ due_date: '2026-12-20', amount_cents: 1000 }] };
  assert.equal((await own.put(`/sales/orders/${orderId}`, bad)).status, 400);
  const ok = { ...base(), payment_condition: '30 60', installments: [{ due_date: '2027-01-04', amount_cents: 15050 }, { due_date: '2027-02-03', amount_cents: 15050 }] };
  assert.equal((await own.put(`/sales/orders/${orderId}`, ok)).data.ok, true);
  assert.equal((await own.get(`/sales/orders/${orderId}`)).data.installments.length, 2);
});

test('estoque e contas: lança uma vez, estorno só para quem gerencia, cancelar estorna tudo', async () => {
  assert.equal(await balance(), 10000);
  assert.equal((await sel.post(`/sales/orders/${orderId}/stock`, { apply: true })).data.ok, true, 'vendedor lança o estoque');
  assert.equal(await balance(), 7000);
  assert.equal((await own.post(`/sales/orders/${orderId}/stock`, { apply: true })).data.already, true); assert.equal(await balance(), 7000);
  assert.equal((await sel.post(`/sales/orders/${orderId}/stock`, { apply: false })).status, 403, 'vendedor não estorna');
  const f = (await own.post(`/sales/orders/${orderId}/finance`, { apply: true })).data; assert.equal(f.count, 2);
  const L = (await own.get('/finance/entries?kind=income&status=open')).data.rows.filter(e => e.description === 'Ref. ao pedido de venda nº 1');
  assert.deepEqual(L.map(e => e.amount_cents), [15050, 15050]); assert.equal(L[0].payment_method, 'boleto');
  assert.equal((await own.put(`/sales/orders/${orderId}`, base())).status, 409, 'com lançamentos não edita');
  assert.equal((await own.post(`/sales/orders/${orderId}/status`, { status: 'attended' })).data.ok, true);
  assert.equal((await own.post(`/sales/orders/${orderId}/cancel`, {})).status, 400, 'motivo obrigatório');
  assert.equal((await sel.post(`/sales/orders/${orderId}/cancel`, { reason: 'x' })).status, 403);
  const c = (await own.post(`/sales/orders/${orderId}/cancel`, { reason: 'Cliente desistiu' })).data;
  assert.deepEqual(c.reversed, ['estoque estornado', 'contas estornadas']);
  assert.equal(await balance(), 10000);
  assert.equal((await own.get('/finance/entries?kind=income&status=open')).data.rows.filter(e => e.description === 'Ref. ao pedido de venda nº 1').length, 0);
  const d = (await own.get(`/sales/orders/${orderId}`)).data; assert.equal(d.status_label, 'Cancelado'); assert.equal(d.stock_applied_at, null);
  assert.equal((await own.post(`/sales/orders/${orderId}/stock`, { apply: true })).status, 409);
});

test('clonar cria um pedido novo em aberto; busca por número e cliente', async () => {
  const c = (await sel.post(`/sales/orders/${orderId}/clone`, {})).data; assert.equal(c.number, 2);
  const d = (await own.get(`/sales/orders/${c.id}`)).data; assert.equal(d.status, 'open'); assert.equal(d.items.length, 1); assert.equal(d.installments.length, 0); assert.equal(d.source.number, 1);
  assert.equal((await own.get('/sales/orders?kind=order&q=2')).data.rows[0].number, 2);
  assert.equal((await own.get('/sales/orders?kind=order&q=atacado')).data.total, 2);
  assert.equal((await own.get('/sales/orders?kind=order&status=canceled')).data.total, 1);
});

test('NF-e do pedido usa a origem "pedido de venda" no Fiscal', async () => {
  // sem o módulo Fiscal configurado a emissão é recusada pela configuração, não pela origem
  await own.post('/modules/fiscal/toggle', { enabled: true, withDependencies: true });
  const r = await own.post('/fiscal/notes', { kind: 'nfe', origin: 'order', origin_id: orderId });
  assert.equal(r.status, 400); assert.match(r.data.erro, /Configurar/);
  assert.equal((await own.post('/fiscal/notes', { kind: 'nfce', origin: 'order', origin_id: orderId })).status, 400);
});
