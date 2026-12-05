'use strict';
// Cadastros · Vendedores: comissão própria vale na venda do PDV, meta do mês e quem aparece no caixa. Dados fictícios.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let S, own, sel, selId, prod;
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });

before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth' });
  own = client(S.base); await signup(own, 'Dona', 'dona@vend.com', 'Loja Vendedores (fictícia)');
  for (const m of ['stock', 'pdv']) assert.equal((await own.post(`/modules/${m}/toggle`, { enabled: true, withDependencies: true })).status, 200, m);
  const roles = (await own.get('/team')).data.roles, inv = await own.post('/invites', { email: 'ana@vend.com', roleId: roles.find(r => r.key === 'sales').id });
  sel = client(S.base); await signup(sel, 'Ana Vendedora', 'ana@vend.com', null, { invite: inv.data.link.split('#convite/')[1] });
  prod = (await own.post('/stock/products', { name: 'Camiseta (fictícia)', sku: 'CAM-1', unit: 'UN', price_cents: 10000, initial_qty_m: 10000 })).data.id;
  await own.put('/pdv/settings', { commission_pct: 3 });
});
after(() => S && S.stop());

test('lista a equipe como vendedores; só quem gerencia o PDV edita', async () => {
  assert.equal((await sel.get('/pdv/sellers')).status, 403);
  const r = (await own.get('/pdv/sellers')).data;
  assert.equal(r.default_commission_bp, 300); assert.equal(r.rows.length, 2);
  selId = r.rows.find(x => x.name === 'Ana Vendedora').id;
  assert.equal(r.rows.find(x => x.id === selId).commission_bp, null);
  assert.equal((await sel.put(`/pdv/sellers/${selId}`, { commission_pct: 50 })).status, 403);
  assert.equal((await own.put(`/pdv/sellers/${selId}`, { commission_pct: 150 })).status, 400);
  assert.equal((await own.put('/pdv/sellers/nao-existe', { commission_pct: 5 })).status, 404);
  assert.equal((await own.put(`/pdv/sellers/${selId}`, { commission_pct: '10', goal_cents: 500000 })).data.ok, true);
});

test('a comissão própria vale na venda; fora do caixa some da lista e não pode ser escolhido', async () => {
  const reg = (await own.post('/pdv/registers/open', { opening_cents: 0 })).data.id;
  const sale = await own.post('/pdv/sales', { register_id: reg, seller_user_id: selId, items: [{ product_id: prod, qty_m: 1000 }], payments: [{ method: 'cash', amount_cents: 10000 }] });
  assert.equal(sale.status, 200, JSON.stringify(sale.data));
  const mine = await own.post('/pdv/sales', { register_id: reg, items: [{ product_id: prod, qty_m: 1000 }], payments: [{ method: 'cash', amount_cents: 10000 }] });
  assert.equal(mine.status, 200);
  const r = (await own.get('/pdv/sellers')).data, ana = r.rows.find(x => x.id === selId), dona = r.rows.find(x => x.id !== selId);
  assert.equal(ana.month_n, 1); assert.equal(ana.month_cents, 10000); assert.equal(ana.month_commission_cents, 1000, '10% da Ana');
  assert.equal(dona.month_commission_cents, 300, 'padrão 3%'); assert.equal(ana.goal_cents, 500000);
  await own.put(`/pdv/sellers/${selId}`, { commission_pct: '10', goal_cents: 500000, active: false });
  assert.ok(!(await own.get('/pdv/state')).data.sellers.some(s => s.id === selId), 'fora do caixa');
  assert.ok((await sel.get('/pdv/state')).data.sellers.some(s => s.id === selId), 'a própria pessoa ainda se vê');
  assert.equal((await own.post('/pdv/sales', { register_id: reg, seller_user_id: selId, items: [{ product_id: prod, qty_m: 1000 }], payments: [{ method: 'cash', amount_cents: 10000 }] })).status, 400);
  // comissão em branco volta para a padrão
  await own.put(`/pdv/sellers/${selId}`, { commission_pct: '', active: true });
  assert.equal((await own.get('/pdv/sellers')).data.rows.find(x => x.id === selId).commission_bp, null);
});
