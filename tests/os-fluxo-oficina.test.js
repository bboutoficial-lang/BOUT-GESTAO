'use strict';
// Fluxo da oficina na ordem do dono, cada um com o próprio login:
// 1) o carro chega: o mecânico salva a OS só com cliente, telefone, placa, cor e foto (sem peça, sem aprovação);
// 2) depois do diagnóstico, o mecânico fala o que precisa e a anotação entra na OS já aberta;
// 3) a autopeças (papel Estoquista) vê "Montar pedido", inclui a peça e o serviço e marca o pedido como montado;
// 4) o mecânico executa e conclui; 5) o caixa entrega e recebe; 6) cada um vê as vendas certas. Dados fictícios só aqui.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let S, own, mec, pecas, other, PROD, SV, OS;
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
async function invite(role, email, name) {
  const roles = (await own.get('/team')).data.roles, inv = await own.post('/invites', { email, roleId: roles.find(r => r.key === role).id });
  const c = client(S.base); await signup(c, name, email, null, { invite: inv.data.link.split('#convite/')[1] }); return c;
}
before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth' });
  own = client(S.base); await signup(own, 'Dono', 'dono@fluxo.com', 'Oficina Fluxo (fictícia)');
  assert.equal((await own.post('/onboarding/complete', { name: 'Oficina Fluxo (fictícia)', segment: 'oficina', team_mode: 'team', theme: 'carbon-black', colorMode: 'dark', modules: ['operations', 'stock', 'finance'] })).status, 200);
  PROD = (await own.post('/stock/products', { name: 'Pastilha de freio dianteira', sku: 'PF-100', price_cents: 18000, initial_qty_m: 5000, initial_cost_cents: 9000 })).data.id;
  SV = (await own.post('/operations/services', { name: 'Troca de pastilha', price_cents: 15000 })).data.id;
  mec = await invite('professional', 'mec@fluxo.com', 'Mecânico Zé');
  pecas = await invite('stock', 'pecas@fluxo.com', 'Autopeças Ana');
  other = client(S.base); await signup(other, 'Outra', 'outra@fluxo.com', 'Outra (fictícia)');
});
after(() => S && S.stop());

test('1) o carro chega: o mecânico salva a OS só com cliente, telefone, placa, cor e foto', async () => {
  assert.equal((await mec.get('/operations/setup')).data.profile, 'oficina');
  const r = await mec.post('/operations/orders', { new_customer: { name: 'João da Silva (fictício)', phone: '11 97777-0000' }, vehicle: { plate: 'FLX1A23', model: 'Gol', color: 'Prata', km: '85.400' }, no_approval: true });
  assert.equal(r.status, 200, JSON.stringify(r.data)); OS = r.data.id;
  assert.equal((await mec.post(`/operations/orders/${OS}/attachments`, { name: 'chegada.png', mime: 'image/png', data: PNG, stage: 'entry' })).status, 200);
  const o = (await mec.get('/operations/orders/' + OS)).data;
  assert.equal(o.status, 'in_progress'); assert.equal(o.items.length, 0); assert.equal(o.vehicle.plate, 'FLX1A23'); assert.equal(o.attachments[0].stage, 'entry');
});

test('2) depois do diagnóstico, o mecânico fala e a anotação entra na OS já aberta', async () => {
  const text = 'cliente João da Silva placa FLX1A23 preciso de pastilha de freio dianteira e troca de pastilha';
  const v = (await mec.post('/operations/voice', { text })).data;
  assert.deepEqual(v.open_orders.map(x => x.id), [OS], 'acha a OS aberta pela placa');
  assert.equal((await mec.post(`/operations/orders/${OS}/voice-note`, { text })).status, 200, 'só a anotação, sem itens');
  const o = (await own.get('/operations/orders/' + OS)).data;
  assert.ok(o.note_pending_at); assert.match(o.reported, /Mecânico Zé\] cliente João/); assert.equal(o.status, 'in_progress');
});

test('3) a autopeças vê "Montar pedido", inclui a peça e o serviço e marca o pedido como montado', async () => {
  const st = (await pecas.get('/operations/setup')).data;
  assert.equal(st.can.parts, true); assert.equal(st.can.manage, false); assert.equal(st.can.close, false);
  assert.ok((await pecas.get('/operations/orders?status=notes')).data.rows.some(x => x.id === OS));
  const cat = (await pecas.get('/operations/catalog?q=pastilha%20dianteira&kind=product')).data; assert.equal(cat.products[0].id, PROD);
  assert.equal((await pecas.post(`/operations/orders/${OS}/items`, { kind: 'product', product_id: PROD, qty_m: 1000 })).status, 200);
  assert.equal((await pecas.post(`/operations/orders/${OS}/items`, { kind: 'service', service_id: SV, qty_m: 1000 })).status, 200);
  assert.equal((await pecas.post(`/operations/orders/${OS}/note-done`, {})).status, 200);
  const o = (await pecas.get('/operations/orders/' + OS)).data;
  assert.equal(o.status, 'in_progress', 'continua em execução'); assert.equal(o.note_pending_at, null); assert.equal(o.totals.total_cents, 33000);
  assert.ok(o.items.every(i => i.approval === 'approved'));
  // a autopeças não abre OS, não entrega e não cobra
  assert.equal((await pecas.post('/operations/orders', { new_customer: { name: 'x' } })).status, 403);
  assert.equal((await pecas.post(`/operations/orders/${OS}/status`, { status: 'done' })).status, 403);
  assert.equal((await pecas.post(`/operations/orders/${OS}/payments`, { amount_cents: 100, method: 'pix' })).status, 403);
  assert.equal((await pecas.get('/parts/setup')).data.can.os, true, 'na autopeças aparece "Pôr na ordem de serviço"');
});

test('4) o mecânico executa os itens e conclui', async () => {
  const o = (await mec.get('/operations/orders/' + OS)).data;
  for (const i of o.items) assert.equal((await mec.post(`/workshop/orders/${OS}/items/${i.id}/execute`, {})).status, 200, i.description);
  assert.equal((await own.post(`/operations/orders/${OS}/status`, { status: 'done' })).status, 200);
  assert.equal((await own.get('/stock/products/' + PROD)).data.balances[0].qty_m, 4000, 'a peça saiu do estoque ao concluir');
});

test('5) o caixa entrega e recebe; 6) vendas do mecânico', async () => {
  const d = await own.post(`/operations/orders/${OS}/status`, { status: 'delivered', pay: { method: 'pix' } });
  assert.equal(d.status, 200, JSON.stringify(d.data));
  const o = (await own.get('/operations/orders/' + OS)).data; assert.equal(o.cash.balance_cents, 0); assert.equal(o.cash.paid_cents, 33000);
  const cash = (await own.get('/operations/cash')).data; assert.ok(JSON.stringify(cash).includes('33000'));
  const me = (await mec.get('/operations/setup')).data.me;
  const m = (await mec.get('/operations/sales')).data; assert.equal(m.scope, 'mine'); assert.equal(m.rows[0].user_id, me); assert.equal(m.rows[0].revenue_cents, 33000, 'quem abriu a OS fica como responsável');
  const all = (await own.get('/operations/sales')).data; assert.equal(all.scope, 'all'); assert.equal(all.rows.find(x => x.user_id === me).delivered, 1);
  assert.notEqual((await other.get('/operations/orders/' + OS)).status, 200, 'outra empresa não vê');
});
