'use strict';
// BOUT Pet: pets ligados ao tutor, serviços, fluxo do atendimento, pacote consumindo sessões, cobrança no Finance uma vez,
// carteira de vacinas e lembretes, permissões e isolamento entre empresas.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let S, own, rec, other, TUTOR, PET, SVC;
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });
const day = (n = 0) => new Date(Date.now() - 3 * 36e5 + n * 864e5).toISOString().slice(0, 10);
before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth' });
  own = client(S.base);
  await signup(own, 'Paula Pet', 'paula@pet.com', 'Petshop Paula');
  assert.equal((await own.post('/modules/pet/toggle', { enabled: true, withDependencies: true })).status, 200);
  assert.equal((await own.post('/modules/finance/toggle', { enabled: true, withDependencies: true })).status, 200);
  const roles = (await own.get('/team')).data.roles;
  const inv = await own.post('/invites', { email: 'rec@pet.com', roleId: roles.find(r => r.key === 'reception').id });
  rec = client(S.base);
  await signup(rec, 'Recepção', 'rec@pet.com', null, { invite: inv.data.link.split('#convite/')[1] });
  other = client(S.base);
  await signup(other, 'Outro', 'outro@pet.com', 'Outra');
  TUTOR = (await own.post('/customers', { name: 'Marcos Tutor', phone: '(11) 98888-7777' })).data.id;
});
after(() => S && S.stop());

test('pets e serviços', async () => {
  assert.equal((await own.post('/pet/pets', { name: 'Thor' })).status, 400, 'precisa do tutor');
  PET = (await own.post('/pet/pets', { name: 'Thor', customer_id: TUTOR, species: 'dog', breed: 'Shih-tzu', size: 'small', weight_g: 6500, allergies: 'Shampoo perfumado' })).data.id;
  assert.equal((await own.post('/pet/pets', { name: 'Futuro', customer_id: TUTOR, birth_date: day(5) })).status, 400);
  SVC = (await own.post('/pet/services', { name: 'Banho P', kind: 'bath', price_cents: 6000, duration_min: 60 })).data.id;
  assert.equal((await own.post('/pet/services', { name: 'Banho P' })).status, 409);
  assert.equal((await rec.post('/pet/services', { name: 'Tosa' })).status, 403, 'recepção não configura serviços');
  const l = (await rec.get('/pet/pets?q=Marcos')).data.rows;
  assert.equal(l.length, 1); assert.equal(l[0].tutor, 'Marcos Tutor');
  assert.equal((await other.get('/pet/pets/' + PET)).status === 200, false, 'isolamento');
});

test('atendimento: fluxo, cobrança uma vez e transições inválidas', async () => {
  const v = (await rec.post('/pet/visits', { pet_id: PET, service_id: SVC, scheduled_at: `${day()}T10:00` })).data;
  assert.equal(v.number, 1);
  let rows = (await rec.get('/pet/visits?date=' + day())).data.rows;
  assert.equal(rows[0].price_cents, 6000, 'preço do serviço'); assert.equal(rows[0].title, 'Banho P'); assert.equal(rows[0].allergies, 'Shampoo perfumado');
  assert.equal((await rec.post(`/pet/visits/${v.id}/status`, { status: 'ready' })).status, 409, 'não pula etapas');
  for (const s of ['checked_in', 'in_progress', 'ready']) assert.equal((await rec.post(`/pet/visits/${v.id}/status`, { status: s })).status, 200);
  assert.equal((await rec.post(`/pet/visits/${v.id}/status`, { status: 'delivered', charge: true })).status, 403, 'cobrar exige pet.settings');
  const d = await own.post(`/pet/visits/${v.id}/status`, { status: 'delivered', charge: true, paid: true });
  assert.equal(d.status, 200); assert.ok(d.data.fin_entry_id);
  const fin = (await own.get('/finance/entries/' + d.data.fin_entry_id)).data;
  assert.equal(fin.amount_cents, 6000); assert.ok(fin.paid_date);
  assert.equal((await own.post(`/pet/visits/${v.id}/status`, { status: 'delivered', charge: true })).status, 409, 'não entrega duas vezes');
  assert.equal((await own.put('/pet/visits/' + v.id, { pet_id: PET, scheduled_at: `${day()}T11:00` })).status, 409, 'encerrado não edita');
  const v2 = (await rec.post('/pet/visits', { pet_id: PET, title: 'Hidratação', scheduled_at: `${day()}T15:00` })).data;
  assert.equal(v2.number, 2);
  assert.equal((await rec.post(`/pet/visits/${v2.id}/status`, { status: 'no_show' })).status, 200);
  assert.equal((await rec.post(`/pet/visits/${v2.id}/status`, { status: 'scheduled' })).status, 200, 'reagenda falta');
});

test('pacote consome sessões e encerra', async () => {
  const k = (await own.post(`/pet/pets/${PET}/packages`, { name: '2 banhos', service_id: SVC, total_sessions: 2, price_cents: 10000, charge: true })).data.id;
  for (let i = 0; i < 2; i++) {
    const v = (await rec.post('/pet/visits', { pet_id: PET, service_id: SVC, package_id: k, scheduled_at: `${day()}T1${i}:30` })).data.id;
    for (const s of ['checked_in', 'in_progress', 'ready', 'delivered']) assert.equal((await rec.post(`/pet/visits/${v}/status`, { status: s })).status, 200);
  }
  const p = (await own.get('/pet/pets/' + PET)).data, pk = p.packages.find(x => x.id === k);
  assert.equal(pk.used_sessions, 2); assert.equal(pk.status, 'finished'); assert.ok(pk.fin_entry_id, 'venda do pacote no financeiro');
  assert.equal((await rec.post('/pet/visits', { pet_id: PET, package_id: k, title: 'Banho', scheduled_at: `${day(1)}T10:00` })).status, 409, 'pacote encerrado');
});

test('carteira de vacinas e lembretes', async () => {
  assert.equal((await rec.post(`/pet/pets/${PET}/health`, { kind: 'vaccine', name: 'V10', applied_date: day(-400), next_date: day(-35) })).status, 200);
  assert.equal((await rec.post(`/pet/pets/${PET}/health`, { kind: 'vaccine', name: 'Antirrábica', applied_date: day(-350), next_date: day(10) })).status, 200);
  assert.equal((await rec.post(`/pet/pets/${PET}/health`, { kind: 'vaccine', name: 'X', applied_date: day(), next_date: day(-1) })).status, 400);
  let r = (await rec.get('/pet/reminders?days=15')).data.rows;
  assert.deepEqual(r.map(h => h.name).sort(), ['Antirrábica', 'V10']);
  assert.ok(r.find(h => h.name === 'V10').overdue);
  assert.equal((await own.get('/dashboard')).data.data.pet.doses_overdue, 1);
  // nova aplicação da V10 tira a antiga dos lembretes
  await rec.post(`/pet/pets/${PET}/health`, { kind: 'vaccine', name: 'V10', applied_date: day(), next_date: day(365) });
  r = (await rec.get('/pet/reminders?days=15')).data.rows;
  assert.deepEqual(r.map(h => h.name), ['Antirrábica']);
  assert.equal((await rec.post(`/pet/health/${r[0].id}/reminded`)).status, 200);
  assert.equal((await other.post(`/pet/health/${r[0].id}/archive`)).status === 200, false, 'isolamento');
});
