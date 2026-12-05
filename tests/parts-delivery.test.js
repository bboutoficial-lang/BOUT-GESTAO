'use strict';
// Autopeças · entrega do pedido de balcão: o dinheiro entra no financeiro (recebido agora na conta escolhida, a prazo
// como conta a receber, ou sem cobrança), o estoque baixa uma vez só e a nota fiscal pode sair com os produtos entregues.
// Dados fictícios só neste teste local.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let S, own, P, ACC;
const signup = (c, name, email, companyName) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true });
const day = (n = 0) => new Date(Date.now() - 3 * 36e5 + n * 864e5).toISOString().slice(0, 10);
async function request(qty = 2000) {
  const r = (await own.post('/parts/requests', { requester: 'Oficina do Zé (fictícia)', vehicle: 'Uno 2014' })).data;
  const l = await own.post(`/parts/requests/${r.id}/lines`, { client_ref: 'ref-' + Math.random().toString(36).slice(2, 12), product_id: P, qty_m: qty });
  assert.equal(l.data.line_status, 'reserved', JSON.stringify(l.data)); return r.id;
}
const balance = async () => (await own.get('/stock/products/' + P)).data.balances.reduce((a, b) => a + b.qty_m, 0);

before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth' });
  own = client(S.base); await signup(own, 'Dona', 'dona@pd.com', 'Autopeças PD (fictícia)');
  for (const m of ['stock', 'finance', 'fiscal']) assert.equal((await own.post(`/modules/${m}/toggle`, { enabled: true, withDependencies: true })).status, 200, m);
  P = (await own.post('/stock/products', { name: 'Filtro de óleo (fictício)', sku: 'FO-9', price_cents: 3490, ncm: '84212300', initial_qty_m: 10000, initial_cost_cents: 1500 })).data.id;
  ACC = (await own.post('/finance/accounts', { name: 'Banco (fictício)', kind: 'bank', opening_balance_cents: 0 })).data.id;
});
after(() => S && S.stop());

test('recebido na entrega: lança pago na conta escolhida e baixa o estoque uma vez', async () => {
  const id = await request(2000);
  assert.equal((await own.post(`/parts/requests/${id}/deliver`, {})).status, 400, 'pergunta como foi pago');
  assert.equal((await own.post(`/parts/requests/${id}/deliver`, { payment: 'now' })).status, 400, 'pede a forma de pagamento');
  const r = await own.post(`/parts/requests/${id}/deliver`, { payment: 'now', method: 'pix', account_id: ACC });
  assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.total_cents, 6980); assert.ok(r.data.fin_entry_id);
  const e = (await own.get('/finance/entries/' + r.data.fin_entry_id)).data;
  assert.equal(e.kind, 'income'); assert.equal(e.amount_cents, 6980); assert.equal(e.paid_date, day()); assert.equal(e.account_id, ACC); assert.equal(e.payment_method, 'pix');
  assert.equal(await balance(), 8000, '2 filtros saíram');
  const again = (await own.post(`/parts/requests/${id}/deliver`, { payment: 'now', method: 'pix' })).data;
  assert.equal(again.already, true); assert.equal(await balance(), 8000, 'repetir não baixa de novo');
  const q = (await own.get('/parts/requests/' + id)).data;
  assert.equal(q.status, 'done'); assert.equal(q.payment_label, 'Recebido na entrega'); assert.equal(q.method_label, 'Pix');
  const src = (await own.get(`/fiscal/sources?type=parts&id=${id}`)).data;
  assert.equal(src.lines.length, 1); assert.equal(src.lines[0].qty_m, 2000); assert.equal(src.lines[0].ncm, '84212300', 'a nota sai com os produtos entregues');
});

test('a prazo vira conta a receber; sem cobrança não lança nada', async () => {
  const a = await request(1000);
  assert.equal((await own.post(`/parts/requests/${a}/deliver`, { payment: 'later' })).status, 400, 'pede o vencimento');
  assert.equal((await own.post(`/parts/requests/${a}/deliver`, { payment: 'later', due_date: day(-1) })).status, 400, 'vencimento no passado');
  const r = (await own.post(`/parts/requests/${a}/deliver`, { payment: 'later', due_date: day(15) })).data;
  const e = (await own.get('/finance/entries/' + r.fin_entry_id)).data;
  assert.equal(e.paid_date, null); assert.equal(e.due_date, day(15)); assert.equal(e.amount_cents, 3490); assert.equal(e.payment_method, 'boleto');
  const b = await request(1000);
  const n = (await own.post(`/parts/requests/${b}/deliver`, { payment: 'none' })).data;
  assert.equal(n.fin_entry_id, null); assert.equal((await own.get('/parts/requests/' + b)).data.payment, 'none');
  assert.equal(await balance(), 6000);
});
