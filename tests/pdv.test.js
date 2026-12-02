'use strict';
// BOUT PDV: caixa, venda com troco (baixa no estoque e recebimento no financeiro), desconto com autorização,
// cartão a receber, sangria/suprimento e fechamento, devolução e cancelamento, relatórios e permissões.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let S, own, seller, reg, P1, P2;
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });
const stockOf = async (c, id) => (await c.get('/stock/products/' + id)).data.balances.reduce((a, b) => a + b.qty_m, 0);
before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth' });
  own = client(S.base);
  await signup(own, 'Gerente Gil', 'gil@pdv.com', 'Loja do Gil');
  assert.equal((await own.post('/modules/pdv/toggle', { enabled: true, withDependencies: true })).status, 200);
  P1 = (await own.post('/stock/products', { name: 'Camiseta', sku: 'CAM-1', barcode: '7890000000017', price_cents: 5000, initial_qty_m: 10000, initial_cost_cents: 2000 })).data.id;
  P2 = (await own.post('/stock/products', { name: 'Boné', sku: 'BON-1', price_cents: 3000, initial_qty_m: 5000, initial_cost_cents: 1000 })).data.id;
  const roles = (await own.get('/team')).data.roles;
  const inv = await own.post('/invites', { email: 'sara@pdv.com', roleId: roles.find(r => r.key === 'sales').id });
  seller = client(S.base);
  await signup(seller, 'Sara Vendas', 'sara@pdv.com', null, { invite: inv.data.link.split('#convite/')[1] });
});
after(() => S && S.stop());

test('caixa: sem caixa não vende; abre com fundo de troco', async () => {
  assert.equal((await seller.post('/pdv/sales', { items: [{ product_id: P1, qty_m: 1000 }], payments: [{ method: 'cash', amount_cents: 5000 }] })).status, 409);
  reg = (await seller.post('/pdv/registers/open', { opening_cents: 10000 })).data.id;
  assert.equal((await seller.post('/pdv/registers/open', {})).status, 409, 'um caixa aberto por pessoa');
  const st = (await seller.get('/pdv/state')).data;
  assert.equal(st.register.id, reg); assert.equal(st.register.expected_cash_cents, 10000);
});

test('venda em dinheiro com troco: estoque baixa e financeiro recebe só o valor da venda', async () => {
  const r = await seller.post('/pdv/sales', { register_id: reg, items: [{ product_id: P1, qty_m: 2000 }, { product_id: P2, qty_m: 1000 }], payments: [{ method: 'cash', amount_cents: 15000 }] });
  assert.equal(r.status, 200); assert.equal(r.data.total_cents, 13000); assert.equal(r.data.change_cents, 2000); assert.equal(r.data.number, 1);
  assert.equal(await stockOf(own, P1), 8000);
  const sale = (await seller.get('/pdv/sales/' + r.data.id)).data;
  assert.equal(sale.payments[0].amount_cents, 13000); assert.equal(sale.payments[0].received_cents, 15000);
  const fe = (await own.get('/finance/entries?status=all&q=PDV')).data.rows;
  assert.equal(fe.length, 1); assert.equal(fe[0].amount_cents, 13000); assert.equal(fe[0].status, 'paid');
  assert.equal((await seller.get('/pdv/state')).data.register.expected_cash_cents, 10000 + 13000);
});

test('pagamento insuficiente, troco em cartão e saldo insuficiente são barrados', async () => {
  assert.equal((await seller.post('/pdv/sales', { register_id: reg, items: [{ product_id: P1, qty_m: 1000 }], payments: [{ method: 'pix', amount_cents: 4000 }] })).status, 400);
  assert.equal((await seller.post('/pdv/sales', { register_id: reg, items: [{ product_id: P1, qty_m: 1000 }], payments: [{ method: 'debit', amount_cents: 6000 }] })).status, 400, 'troco só em dinheiro');
  const r = await seller.post('/pdv/sales', { register_id: reg, items: [{ product_id: P2, qty_m: 50000 }], payments: [{ method: 'pix', amount_cents: 150000 }] });
  assert.equal(r.status, 409); assert.match(r.data.erro, /Saldo insuficiente/);
});

test('desconto acima do limite exige autorização de gestor; cartão de crédito fica a receber', async () => {
  const base = { register_id: reg, items: [{ product_id: P1, qty_m: 1000 }], discount_cents: 1000, payments: [{ method: 'credit', amount_cents: 4000, installments: 2 }] };
  const no = await seller.post('/pdv/sales', base);
  assert.equal(no.status, 403); assert.equal(no.data.needs_authorization, true);
  assert.equal((await seller.post('/pdv/sales', { ...base, authorizer: { email: 'gil@pdv.com', password: 'errada' } })).status, 403);
  const ok = await seller.post('/pdv/sales', { ...base, authorizer: { email: 'gil@pdv.com', password: 'SenhaSegura123' } });
  assert.equal(ok.status, 200);
  const sale = (await own.get('/pdv/sales/' + ok.data.id)).data;
  assert.ok(sale.discount_authorized_by); assert.equal(sale.total_cents, 4000);
  const fe = (await own.get('/finance/entries?status=open&q=Cartão de crédito')).data.rows;
  assert.equal(fe.length, 1, 'crédito vira conta a receber'); assert.equal(fe[0].amount_cents, 4000);
  // desconto pequeno (até 5%) não precisa de autorização
  assert.equal((await seller.post('/pdv/sales', { register_id: reg, items: [{ product_id: P1, qty_m: 1000 }], discount_cents: 200, payments: [{ method: 'pix', amount_cents: 4800 }] })).status, 200);
});

test('devolução parcial volta ao estoque e sai do caixa; cancelamento devolve tudo', async () => {
  const s = (await seller.post('/pdv/sales', { register_id: reg, items: [{ product_id: P1, qty_m: 2000 }], payments: [{ method: 'cash', amount_cents: 10000 }] })).data;
  const before_ = await stockOf(own, P1);
  assert.equal((await seller.post(`/pdv/sales/${s.id}/return`, {})).status, 403, 'troca/devolução só com gestor');
  const ownReg = (await own.post('/pdv/registers/open', { opening_cents: 0 })).data.id;
  const item = (await own.get('/pdv/sales/' + s.id)).data.items[0];
  const rt = await own.post(`/pdv/sales/${s.id}/return`, { kind: 'return', refund_method: 'cash', items: [{ item_id: item.id, qty_m: 1000 }] });
  assert.equal(rt.status, 200); assert.equal(rt.data.amount_cents, 5000);
  assert.equal(await stockOf(own, P1), before_ + 1000);
  assert.equal((await own.post(`/pdv/sales/${s.id}/return`, { kind: 'return', refund_method: 'cash', items: [{ item_id: item.id, qty_m: 2000 }] })).status, 400, 'não devolve mais do que vendeu');
  assert.equal((await own.post(`/pdv/sales/${s.id}/cancel`, { reason: 'x' })).status, 409, 'com devolução não cancela');
  const s2 = (await seller.post('/pdv/sales', { register_id: reg, items: [{ product_id: P2, qty_m: 1000 }], payments: [{ method: 'pix', amount_cents: 3000 }] })).data;
  const b2 = await stockOf(own, P2);
  assert.equal((await own.post(`/pdv/sales/${s2.id}/cancel`, {})).status, 400, 'motivo obrigatório');
  assert.equal((await own.post(`/pdv/sales/${s2.id}/cancel`, { reason: 'Cliente desistiu' })).status, 200);
  assert.equal(await stockOf(own, P2), b2 + 1000);
  const fe = (await own.get(`/finance/entries?status=canceled&q=PDV nº ${s2.number}`)).data.rows;
  assert.equal(fe.length, 1, 'recebimento cancelado no financeiro');
  await own.post(`/pdv/registers/${ownReg}/close`, { counted_cents: 0 });
});

test('sangria, suprimento e fechamento com diferença; relatórios e comissão', async () => {
  await own.put('/pdv/settings', { commission_pct: 2, max_discount_pct: 5 });
  assert.equal((await seller.post(`/pdv/registers/${reg}/cash`, { kind: 'withdrawal', amount_cents: 999999 })).status, 409);
  await seller.post(`/pdv/registers/${reg}/cash`, { kind: 'supply', amount_cents: 5000, note: 'Moedas' });
  await seller.post(`/pdv/registers/${reg}/cash`, { kind: 'withdrawal', amount_cents: 20000, note: 'Cofre' });
  const exp = (await seller.get('/pdv/state')).data.register.expected_cash_cents;
  const c = await seller.post(`/pdv/registers/${reg}/close`, { counted_cents: exp - 100 });
  assert.equal(c.status, 200); assert.equal(c.data.difference_cents, -100);
  assert.equal((await seller.get('/pdv/state')).data.register, null);
  assert.equal((await seller.get('/pdv/reports')).status, 403, 'relatórios só gestor');
  const r = (await own.get('/pdv/reports')).data;
  assert.ok(r.count >= 3); assert.ok(r.by_method.some(m => m.method === 'cash'));
  assert.ok(r.by_seller.find(x => x.seller === 'Sara Vendas').v > 0);
  assert.equal(r.top_products[0].description.includes('Camiseta'), true);
});

test('vendedor sem acesso ao estoque busca produto e lê código de barras pelo PDV', async () => {
  assert.equal((await seller.get('/stock/products?q=Cam')).status, 403);
  const r = await seller.get('/pdv/products?q=Cam');
  assert.equal(r.status, 200); assert.equal(r.data.rows[0].name, 'Camiseta'); assert.equal(r.data.rows[0].price_cents, 5000);
  assert.equal(r.data.rows[0].cost_cents, undefined, 'não expõe custo ao vendedor');
  const l = await seller.get('/pdv/lookup?code=7890000000017');
  assert.equal(l.status, 200); assert.equal(l.data.id, P1);
  assert.equal((await seller.get('/pdv/lookup?code=000')).status, 404);
});
