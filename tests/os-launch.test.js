'use strict';
// OS · ⋮ da lista: lançar e estornar o estoque e a conta a receber da ordem de serviço. O estoque nunca sai ou volta
// duas vezes (lançamento antecipado, conclusão e cancelamento se acertam). Dados fictícios.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let S, own, other, cust, prod, os1;
const signup = (c, name, email, companyName) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true });
const balance = async () => (await own.get(`/stock/products/${prod}`)).data.balances.reduce((s, b) => s + b.qty_m, 0);
const newOs = async (qty = 2000) => {
  const id = (await own.post('/operations/orders', { customer_id: cust, title: 'Troca de pastilhas (fictícia)' })).data.id;
  const pi = await own.post(`/operations/orders/${id}/items`, { kind: 'product', product_id: prod, description: 'Pastilha (fictícia)', qty_m: qty, price_cents: 15000 }); assert.equal(pi.status, 200, JSON.stringify(pi.data));
  assert.equal((await own.post(`/operations/orders/${id}/items`, { kind: 'service', description: 'Mão de obra (fictícia)', qty_m: 1000, price_cents: 10000 })).status, 200);
  return id;
};

before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth' });
  own = client(S.base); await signup(own, 'Dono', 'dono@oslanca.com', 'Oficina Lança (fictícia)');
  other = client(S.base); await signup(other, 'Outra', 'outra@oslanca.com', 'Outra Oficina (fictícia)');
  for (const m of ['finance', 'stock', 'operations']) assert.equal((await own.post(`/modules/${m}/toggle`, { enabled: true, withDependencies: true })).status, 200, m);
  assert.equal((await other.post('/modules/operations/toggle', { enabled: true, withDependencies: true })).status, 200);
  cust = (await own.post('/customers', { name: 'Cliente OS (fictício)' })).data.id;
  prod = (await own.post('/stock/products', { name: 'Pastilha (fictícia)', sku: 'PA-1', unit: 'UN', price_cents: 15000, initial_qty_m: 10000 })).data.id;
  os1 = await newOs();
});
after(() => S && S.stop());

test('lança o estoque pelo ⋮ só depois da aprovação; conclusão não baixa de novo e acerta o que mudou', async () => {
  assert.equal((await own.post(`/operations/orders/${os1}/stock`, { apply: true })).status, 409, 'orçamento ainda não aprovado');
  assert.equal((await own.post(`/operations/orders/${os1}/approve`, { how: 'por telefone (fictício)' })).status, 200);
  assert.equal((await other.post(`/operations/orders/${os1}/stock`, { apply: true })).status, 404, 'outra empresa não vê a OS');
  assert.equal((await own.post(`/operations/orders/${os1}/stock`, { apply: true })).status, 200);
  assert.equal(await balance(), 8000);
  assert.equal((await own.post(`/operations/orders/${os1}/stock`, { apply: true })).status, 409, 'não lança duas vezes');
  const list = (await own.get('/operations/orders?status=open')).data.rows.find(r => r.id === os1);
  assert.ok(list.stock_applied_at, 'a lista sabe que o estoque foi lançado');
  assert.equal((await own.post(`/operations/orders/${os1}/status`, { status: 'in_progress' })).status, 200);
  const it = (await own.get(`/operations/orders/${os1}`)).data.items.find(i => i.product_id === prod);
  assert.equal((await own.put(`/operations/orders/${os1}/items/${it.id}`, { description: it.description, qty_m: 3000, price_cents: 15000 })).status, 200);
  await own.post(`/operations/orders/${os1}/approve`, { how: 'por telefone (fictício)' });
  assert.equal((await own.post(`/operations/orders/${os1}/status`, { status: 'done' })).status, 200);
  assert.equal(await balance(), 7000, 'concluir baixa só a diferença (2 já tinham saído, agora são 3)');
});

test('estorna o estoque e cancela sem devolver duas vezes', async () => {
  const id = await newOs(3000), base = await balance();
  await own.post(`/operations/orders/${id}/approve`, { how: 'no balcão (fictício)' });
  await own.post(`/operations/orders/${id}/stock`, { apply: true }); assert.equal(await balance(), base - 3000);
  assert.equal((await own.post(`/operations/orders/${id}/stock`, { apply: false })).status, 200); assert.equal(await balance(), base);
  assert.equal((await own.post(`/operations/orders/${id}/stock`, { apply: false })).status, 409, 'nada para estornar');
  await own.post(`/operations/orders/${id}/stock`, { apply: true }); assert.equal(await balance(), base - 3000);
  assert.equal((await own.post(`/operations/orders/${id}/status`, { status: 'canceled', reason: 'Cliente desistiu (fictício)' })).status, 200);
  assert.equal(await balance(), base, 'cancelar devolve só o que saiu');
  assert.equal((await own.post(`/operations/orders/${id}/stock`, { apply: false })).status, 409);
});

test('áudio acha a OS aberta pelo nome completo, nome e sobrenome, placa falada com espaço ou carro', async () => {
  const c = await own.post('/operations/orders', { new_customer: { name: 'Marcos Antônio da Silva (fictício)' }, vehicle: { plate: 'QWE4R56', model: 'Onix Plus', color: 'Prata' }, no_approval: true });
  assert.equal(c.status, 200, JSON.stringify(c.data));
  const find = async text => (await own.post('/operations/voice', { text })).data.open_orders;
  let r = await find('anota pro Marcos Antônio da Silva fictício, precisa trocar a pastilha');
  assert.equal(r[0].id, c.data.id); assert.ok(r[0].why.includes('nome completo'));
  r = await find('o Marcos fictício voltou com barulho na roda');
  assert.equal(r[0].id, c.data.id, 'nome e sobrenome'); assert.ok(r[0].why.includes('nome e sobrenome'));
  r = await find('Onix Plus placa QWE 4R56 precisa de óleo');
  assert.equal(r[0].id, c.data.id); assert.deepEqual(r[0].why, ['placa', 'carro']);
  r = await find('aquele onix plus prata precisa alinhar');
  assert.ok(r.some(x => x.id === c.data.id && x.why.includes('carro')), 'só pelo carro também aparece para escolher');
  assert.equal((await find('o Pedro Souza precisa de óleo no Gol')).some(x => x.id === c.data.id), false, 'outra pessoa e outro carro não acham');
  assert.equal((await other.post('/operations/voice', { text: 'Marcos Antônio da Silva fictício placa QWE4R56' })).data.open_orders.length, 0, 'outra empresa não acha');
});

test('lança a conta a receber pelo ⋮ e estorna enquanto não foi recebida', async () => {
  const r = await own.post(`/operations/orders/${os1}/finance`, { apply: true, due_date: '2027-01-10', payment_method: 'pix' });
  assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.amount_cents, 55000);
  const fe = (await own.get(`/operations/orders/${os1}`)).data.fin_entry;
  assert.equal(fe.amount_cents, 55000); assert.equal(fe.due_date, '2027-01-10'); assert.equal(fe.paid_date, null, 'fica em contas a receber');
  assert.equal((await own.post(`/operations/orders/${os1}/finance`, { apply: true })).status, 409, 'não lança duas vezes');
  assert.equal((await own.post(`/operations/orders/${os1}/finance`, { apply: false })).status, 200);
  assert.ok((await own.get(`/operations/orders/${os1}`)).data.fin_entry === null, 'conta desligada da OS');
  assert.equal((await own.post(`/operations/orders/${os1}/finance`, { apply: true, due_date: '2027-01-10' })).status, 200, 'lança de novo');
  // recebida na OS: baixa a mesma conta (não lança outra) e o estorno fica bloqueado
  assert.equal((await own.post(`/operations/orders/${os1}/payments`, { amount_cents: 55000, method: 'pix' })).status, 200);
  assert.ok((await own.get(`/operations/orders/${os1}`)).data.fin_entry.paid_date, 'a conta lançada foi baixada');
  assert.equal((await own.post(`/operations/orders/${os1}/finance`, { apply: false })).status, 409, 'recebida não estorna');
  const quote = (await own.post('/operations/orders', { customer_id: cust, title: 'Orçamento (fictício)' })).data.id;
  assert.equal((await own.post(`/operations/orders/${quote}/finance`, { apply: true })).status, 409, 'orçamento ainda não aprovado');
});
