'use strict';
// Perfil Mecânico automotivo: entrada do veículo (placa, km, queixa), vistoria com linhas confirmadas e foto pendente
// recuperadas ao reabrir, orçamento de R$ 800 com R$ 500 aprovados libera só R$ 500 (peças de serviços recusados não
// saem do estoque; caixa cobra o autorizado), execução por item, indicador aprovado ÷ orçado, papéis e isolamento.
// Dados fictícios só neste teste local.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let S, own, cons, mec, cx, other, OS, P_ok, P_no, IT, LINE;
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });
const day = (n = 0) => new Date(Date.now() - 3 * 36e5 + n * 864e5).toISOString().slice(0, 10);
async function invite(role, email, name) {
  const roles = (await own.get('/team')).data.roles, inv = await own.post('/invites', { email, roleId: roles.find(r => r.key === role).id });
  const c = client(S.base); await signup(c, name, email, null, { invite: inv.data.link.split('#convite/')[1] }); return c;
}
const stockOf = async id => (await own.get('/stock/products/' + id)).data.balances.reduce((a, b) => a + b.qty_m, 0);

before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth' });
  own = client(S.base); await signup(own, 'Dono Oficina', 'dono@of.com', 'Oficina Teste (fictícia)');
  for (const m of ['operations', 'stock', 'finance']) assert.equal((await own.post(`/modules/${m}/toggle`, { enabled: true, withDependencies: true })).status, 200, m);
  cons = await invite('reception', 'cons@of.com', 'Consultor');
  mec = await invite('professional', 'mec@of.com', 'Mecânico');
  cx = await invite('finance', 'cx@of.com', 'Caixa');
  other = client(S.base); await signup(other, 'Outra', 'outra@of.com', 'Outra Oficina (fictícia)');
  await other.post('/modules/operations/toggle', { enabled: true, withDependencies: true });
  P_ok = (await own.post('/stock/products', { name: 'Pastilha de freio (fictícia)', sku: 'PF-1', price_cents: 20000, initial_qty_m: 4000, initial_cost_cents: 9000 })).data.id;
  P_no = (await own.post('/stock/products', { name: 'Correia (fictícia)', sku: 'CR-1', price_cents: 15000, initial_qty_m: 2000, initial_cost_cents: 7000 })).data.id;
});
after(() => S && S.stop());

test('entrada do veículo: placa, km e queixa abrem a OS; vistoria com linhas confirmadas e foto pendente', async () => {
  assert.equal((await cons.post('/workshop/entries', { plate: 'XX', complaint: 'x', new_customer: { name: 'A' } })).status, 400, 'placa inválida');
  const e = await cons.post('/workshop/entries', { plate: 'abc-1d23', model: 'Gol 1.0 (fictício)', year: 2015, km: '85.400', complaint: 'Barulho ao frear (fictício)', new_customer: { name: 'Cliente Carro (fictício)', phone: '11966665555' } });
  assert.equal(e.status, 200, JSON.stringify(e.data)); OS = e.data.id;
  assert.equal((await cons.post('/workshop/entries', { plate: 'ABC1D23', km: 1000, complaint: 'x' })).status, 409, 'km menor que a última');
  let O = (await cons.get('/operations/orders/' + OS)).data;
  assert.equal(O.vehicle.plate, 'ABC1D23'); assert.equal(O.km, 85400); assert.equal(O.reported, 'Barulho ao frear (fictício)');
  // duas linhas confirmadas, uma com foto; a aba fecha antes de a foto subir
  const l1 = await cons.post(`/workshop/orders/${OS}/inspection/lines`, { client_ref: 'linha-0001-ficticia', area: 'Freios', finding: 'Pastilhas gastas (fictício)', severity: 'urgent', photos: [{ client_ref: 'foto-0001-ficticia', name: 'pastilha.jpg' }] });
  assert.equal(l1.status, 200); LINE = l1.data.id;
  assert.equal((await cons.post(`/workshop/orders/${OS}/inspection/lines`, { client_ref: 'linha-0002-ficticia', area: 'Correia', finding: 'Ressecada (fictício)', severity: 'attention' })).status, 200);
  // reenvio da mesma linha (o aparelho não soube se chegou) não duplica
  assert.equal((await cons.post(`/workshop/orders/${OS}/inspection/lines`, { client_ref: 'linha-0001-ficticia', area: 'Freios', finding: 'Pastilhas gastas (fictício)', photos: [{ client_ref: 'foto-0001-ficticia' }] })).data.already, true);
  // "reabrir a OS": linhas confirmadas voltam e a foto aparece pendente de envio
  let I = (await cons.get(`/workshop/orders/${OS}/inspection`)).data;
  assert.equal(I.lines.length, 2); assert.equal(I.pending_photos, 1); assert.equal(I.lines[0].photos[0].status, 'pending');
  assert.equal((await cons.post(`/workshop/orders/${OS}/inspection/photos/foto-0001-ficticia`, { data: PNG })).status, 200);
  I = (await cons.get(`/workshop/orders/${OS}/inspection`)).data; assert.equal(I.pending_photos, 0); assert.ok(I.lines[0].photos[0].attachment_id);
  assert.equal((await cx.post(`/workshop/orders/${OS}/inspection/lines`, { client_ref: 'linha-0003-ficticia', area: 'x', finding: 'y' })).status, 403, 'caixa não faz vistoria');
});

test('orçamento de R$ 800 com R$ 500 aprovados: executa e cobra só R$ 500; peça recusada não sai do estoque', async () => {
  const add = b => cons.post(`/operations/orders/${OS}/items`, b);
  const s1 = (await add({ kind: 'service', description: 'Troca de pastilhas (fictício)', price_cents: 30000 })).data.id;
  const p1 = (await add({ kind: 'product', product_id: P_ok, qty_m: 1000, price_cents: 20000 })).data.id;
  const s2 = (await add({ kind: 'service', description: 'Troca de correia (fictício)', price_cents: 15000 })).data.id;
  const p2 = (await add({ kind: 'product', product_id: P_no, qty_m: 1000, price_cents: 15000 })).data.id;
  let O = (await cons.get('/operations/orders/' + OS)).data; assert.equal(O.totals.total_cents, 80000); assert.equal(O.totals.approved_cents, null);
  assert.equal((await mec.post(`/workshop/orders/${OS}/items/${s1}/execute`, {})).status, 409, 'sem aprovação não executa');
  const ap = await cons.post(`/operations/orders/${OS}/approve`, { how: 'Por telefone (fictício)', items: [s1, p1] });
  assert.equal(ap.status, 200); assert.equal(ap.data.total, 50000); assert.equal(ap.data.declined, 2);
  O = (await cons.get('/operations/orders/' + OS)).data; assert.equal(O.approved_total_cents, 50000); assert.equal(O.totals.approved_cents, 50000);
  assert.deepEqual(O.items.map(i => i.approval), ['approved', 'approved', 'declined', 'declined']);
  assert.equal((await mec.post(`/workshop/orders/${OS}/items/${s2}/execute`, {})).status, 409, 'serviço recusado não é executado');
  assert.equal((await mec.post(`/workshop/orders/${OS}/items/${s1}/execute`, { hours: '1,5' })).status, 200);
  O = (await cons.get('/operations/orders/' + OS)).data; assert.equal(O.status, 'in_progress'); assert.equal(O.items[0].hours_m, 1500); assert.ok(O.items[0].executed_at);
  const before = [await stockOf(P_ok), await stockOf(P_no)];
  assert.equal((await mec.post(`/operations/orders/${OS}/status`, { status: 'done' })).status, 200);
  assert.equal(await stockOf(P_ok), before[0] - 1000, 'peça autorizada sai do estoque');
  assert.equal(await stockOf(P_no), before[1], 'peça do serviço recusado fica no estoque');
  // caixa fecha o valor autorizado; mecânico não entrega
  assert.equal((await mec.post(`/operations/orders/${OS}/status`, { status: 'delivered', charge: true })).status, 403);
  const dl = await cx.post(`/operations/orders/${OS}/status`, { status: 'delivered', charge: true, paid: true });
  assert.equal(dl.status, 200, JSON.stringify(dl.data));
  const fin = (await own.get('/operations/orders/' + OS)).data.fin_entry; assert.equal(fin.amount_cents, 50000, 'cobra só o autorizado');
  IT = s1;
});

test('indicador valor aprovado ÷ valor orçado e Painel Hoje', async () => {
  const I = (await cons.get(`/workshop/indicator?from=${day(-1)}&to=${day(1)}`)).data;
  assert.equal(I.orders, 1); assert.equal(I.quoted_cents, 80000); assert.equal(I.approved_cents, 50000); assert.equal(I.pct, 62.5); assert.equal(I.rows[0].id, OS);
  assert.equal((await cons.get('/workshop/indicator?from=2001-01-01&to=2001-01-31')).data.pct, null, 'sem base no período');
  const e2 = (await cons.post('/workshop/entries', { plate: 'DEF4G56', km: 1200, complaint: 'Revisão (fictício)', new_customer: { name: 'Outro Cliente (fictício)' } })).data.id;
  await cons.post(`/operations/orders/${e2}/items`, { kind: 'service', description: 'Revisão', price_cents: 25000 }); await cons.post(`/operations/orders/${e2}/send`);
  const T = (await cons.get('/workshop/today')).data;
  assert.ok(T.yard.some(o => o.id === e2 && o.plate === 'DEF4G56')); assert.ok(T.approvals.some(o => o.id === e2)); assert.equal(T.indicator.orders >= 1, true);
  // aprovação parcial também pelo link do cliente
  const link = (await cons.post(`/operations/orders/${e2}/send`)).data.link.split('/os/')[1];
  const pv = await (await fetch(`${S.base}/api/public/os/${link}`)).json();
  const r = await fetch(`${S.base}/api/public/os/${link}/approve`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Outro Cliente', accept: true, items: [pv.items[0].id] }) });
  assert.equal(r.status, 200); assert.equal((await cons.get('/operations/orders/' + e2)).data.items[0].approval, 'approved');
});

test('isolamento: outra empresa não acessa OS, vistoria, foto nem veículos', async () => {
  assert.notEqual((await other.get('/operations/orders/' + OS)).status, 200);
  assert.notEqual((await other.get(`/workshop/orders/${OS}/inspection`)).status, 200);
  const att = (await cons.get(`/workshop/orders/${OS}/inspection`)).data.lines[0].photos[0].attachment_id;
  assert.notEqual((await other.get(`/operations/orders/${OS}/attachments/${att}`)).status, 200);
  assert.notEqual((await other.post(`/workshop/orders/${OS}/items/${IT}/execute`, {})).status, 200);
  assert.equal((await other.get('/workshop/vehicles')).data.rows.length, 0);
  assert.equal((await cons.get('/workshop/vehicles?q=abc1')).data.rows[0].plate, 'ABC1D23');
});

test('perfil Mecânico automotivo v2 abre no Painel Hoje das OS', async () => {
  const c = client(S.base); await signup(c, 'Nova', 'nova@of.com', 'Oficina Nova (fictícia)');
  const o = (await c.get('/onboarding/options')).data.segments.find(s => s.key === 'oficina');
  assert.equal(o.name, 'Mecânico automotivo'); assert.equal(o.version, 2); assert.equal(o.home, 'os?aba=hoje');
  assert.equal((await c.post('/onboarding/complete', { name: 'Oficina Nova (fictícia)', segment: 'oficina', team_mode: 'team', theme: 'carbon-black', colorMode: 'dark', modules: ['operations', 'stock', 'finance'] })).status, 200);
  assert.equal((await c.get('/operations/setup')).data.profile, 'oficina');
});
