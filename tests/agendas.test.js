'use strict';
// Agenda de cada profissional: consultor, contador e advogado definem horários; o cliente escolhe o profissional e
// marca um horário livre; sem conflito de horário; cancelamentos; permissões e isolamento.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let S, admin, cons, cons2, acc, own, other, CONS, CONS2, ACC;
const signup = (c, name, email, companyName) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true });
const day = n => new Date(Date.now() - 3 * 36e5 + n * 864e5).toISOString().slice(0, 10);
const ALL = (start, end) => [0, 1, 2, 3, 4, 5, 6].map(weekday => ({ weekday, start, end }));

before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'enterprise' });
  admin = client(S.base); await signup(admin, 'Equipe BOUT', 'bout@ag.com', 'BOUT');
  cons = client(S.base); await signup(cons, 'Paula Consultora', 'paula@ag.com', 'Paula ME');
  cons2 = client(S.base); await signup(cons2, 'Rui Consultor', 'rui@ag.com', 'Rui ME');
  acc = client(S.base); await signup(acc, 'Carlos Contador', 'carlos@ag.com', 'Escritório Carlos');
  own = client(S.base); await signup(own, 'Dona', 'dona@ag.com', 'Empresa AG');
  other = client(S.base); await signup(other, 'Outro', 'outro@ag.com', 'Outra AG');
  for (const c of [own, other]) for (const k of ['consulting', 'accounting']) assert.equal((await c.post(`/modules/${k}/toggle`, { enabled: true, withDependencies: true })).status, 200, k);
  assert.equal((await own.post('/admin/consultants', { email: 'paula@ag.com', name: 'Paula' })).status, 403, 'só a equipe BOUT cadastra');
  assert.equal((await admin.post('/admin/consultants', { email: 'ninguem@ag.com', name: 'Xavier' })).status, 404, 'precisa ter conta');
  CONS = (await admin.post('/admin/consultants', { email: 'paula@ag.com', name: 'Paula Souza', headline: 'Finanças e precificação' })).data.id;
  CONS2 = (await admin.post('/admin/consultants', { email: 'rui@ag.com', name: 'Rui Lima', headline: 'Vendas' })).data.id;
  assert.equal((await admin.post('/admin/consultants', { email: 'paula@ag.com', name: 'Paula' })).status, 409);
  ACC = (await admin.post('/admin/accounting/professionals', { email: 'carlos@ag.com', name: 'Carlos Lima', crc_number: '1SP123456', crc_uf: 'SP' })).data.id;
  assert.ok(CONS && CONS2 && ACC);
});
after(() => S && S.stop());

test('profissional define a própria agenda (com validação) e vê no login', async () => {
  assert.equal((await own.get('/my-agenda')).status, 403, 'quem não é profissional não tem agenda');
  assert.equal((await cons.get('/bootstrap')).data.user.agendaPro, true);
  const bad = async (b, msg) => assert.equal((await cons.put('/my-agenda/consulting', { slot_min: 60, hours: ALL('09:00', '12:00'), ...b })).status, 400, msg);
  await bad({ meeting_url: 'http://meet.x' }, 'link precisa ser https');
  await bad({ hours: [{ weekday: 1, start: '12:00', end: '09:00' }] }, 'fim antes do início');
  await bad({ hours: [{ weekday: 1, start: '09:00', end: '12:00' }, { weekday: 1, start: '11:00', end: '13:00' }] }, 'sobreposição');
  await bad({ hours: [{ weekday: 1, start: '09:00', end: '09:30' }] }, 'não cabe uma reunião');
  await bad({ slot_min: 5 }, 'duração mínima');
  assert.equal((await cons.put('/my-agenda/consulting', { meeting_url: 'https://meet.google.com/abc-defg-hij', slot_min: 60, notice_hours: 0, horizon_days: 30, hours: ALL('09:00', '12:00') })).status, 200);
  assert.equal((await cons.put('/my-agenda/legal', { hours: [] })).status, 403, 'não é advogado');
  const M = (await cons.get('/my-agenda')).data;
  assert.equal(M.roles.length, 1); assert.equal(M.roles[0].kind, 'consulting'); assert.equal(M.roles[0].hours.length, 7);
  assert.equal(M.roles[0].agenda.meeting_url, 'https://meet.google.com/abc-defg-hij');
  assert.equal((await acc.put('/my-agenda/accounting', { slot_min: 30, notice_hours: 0, hours: ALL('14:00', '16:00') })).status, 200);
});

test('cliente escolhe o consultor, vê os horários livres e marca; o horário some e não dá para marcar duas vezes', async () => {
  const L = (await own.get('/agendas/consulting/professionals')).data;
  assert.deepEqual(L.rows.map(r => [r.name, r.open]), [['Paula Souza', true], ['Rui Lima', false]], 'quem tem agenda aparece primeiro');
  assert.equal(L.rows[0].credential, 'Finanças e precificação');
  const sl = (await own.get(`/agendas/consulting/${CONS}/slots?from=${day(1)}`)).data;
  assert.equal(sl.configured, true); assert.equal(sl.days.length, 7);
  assert.deepEqual(sl.days[0].slots, ['09:00', '10:00', '11:00']);
  assert.equal((await own.get(`/agendas/consulting/${CONS2}/slots`)).data.configured, false, 'sem horários definidos');
  const at = `${day(1)}T10:00`;
  assert.equal((await own.post(`/agendas/consulting/${CONS}/book`, { starts_at: `${day(1)}T10:30`, topic: 'Preços' })).status, 409, 'fora da grade');
  const r = await own.post(`/agendas/consulting/${CONS}/book`, { starts_at: at, topic: 'Revisar preços' });
  assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.meeting_url, 'https://meet.google.com/abc-defg-hij');
  assert.equal((await other.post(`/agendas/consulting/${CONS}/book`, { starts_at: at, topic: 'Outra' })).status, 409, 'outra empresa não pega o mesmo horário');
  assert.deepEqual((await own.get(`/agendas/consulting/${CONS}/slots?from=${day(1)}`)).data.days[0].slots, ['09:00', '11:00']);
  const A = (await own.get('/agendas')).data;
  assert.equal(A.kinds.find(k => k.kind === 'consulting').chosen.name, 'Paula Souza');
  assert.equal(A.consulting[0].starts_at, at); assert.equal(A.consulting[0].professional, 'Paula Consultora');
  const mine = (await cons.get('/my-agenda')).data.upcoming;
  assert.equal(mine.length, 1); assert.equal(mine[0].company, 'Empresa AG'); assert.equal(mine[0].title, 'Revisar preços');
  const n = (await cons.get('/notifications')).data; assert.ok(n.some(x => x.title.includes('Nova reunião')), 'consultor é avisado');
  // consultor cancela: a empresa é avisada e o horário volta
  assert.equal((await cons2.post(`/my-agenda/meetings/consulting/${r.data.id}/status`, { status: 'canceled' })).status, 404, 'só o próprio consultor');
  assert.equal((await cons.post(`/my-agenda/meetings/consulting/${r.data.id}/status`, { status: 'canceled', reason: 'Imprevisto' })).status, 200);
  assert.deepEqual((await own.get(`/agendas/consulting/${CONS}/slots?from=${day(1)}`)).data.days[0].slots, ['09:00', '10:00', '11:00']);
  assert.ok((await own.get('/notifications')).data.some(x => x.title.includes('cancelada')));
  // empresa cancela uma consultoria: o consultor é avisado
  const r2 = await own.post(`/agendas/consulting/${CONS}/book`, { starts_at: `${day(1)}T11:00`, topic: 'Estoque' });
  assert.equal(r2.status, 200, JSON.stringify(r2.data));
  assert.equal((await own.post(`/consulting/meetings/${r2.data.id}/cancel`, { reason: 'Viagem' })).status, 200);
  assert.ok((await cons.get('/notifications')).data.some(x => x.title.includes('cancelada pelo cliente')), 'consultor avisado do cancelamento');
});

test('contábil: escolher o contador vincula à empresa; reunião aparece nos parceiros; empresa cancela', async () => {
  const L = (await own.get('/agendas/accounting/professionals')).data;
  assert.equal(L.rows[0].name, 'Carlos Lima'); assert.match(L.rows[0].credential, /CRC\/SP/);
  const sl = (await own.get(`/agendas/accounting/${ACC}/slots?from=${day(2)}`)).data;
  assert.deepEqual(sl.days[0].slots, ['14:00', '14:30', '15:00', '15:30']);
  const r = await own.post(`/agendas/accounting/${ACC}/book`, { starts_at: `${day(2)}T14:30`, topic: 'Impostos do mês' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const P = (await own.get('/partners')).data.services.find(s => s.service === 'accounting');
  assert.equal(P.professional.name, 'Carlos Lima', 'virou o contador da empresa');
  assert.equal(P.upcoming[0].title, 'Impostos do mês'); assert.equal(P.upcoming[0].duration_min, 30);
  assert.ok((await acc.get('/partners-pro')).data.clients.some(c => c.company === 'Empresa AG'), 'contador vê a empresa nos clientes dele');
  assert.equal((await other.post(`/partners/meetings/${r.data.id}/cancel`, {})).status, 404, 'isolado');
  assert.equal((await own.post(`/partners/meetings/${r.data.id}/cancel`, { reason: 'Viagem' })).status, 200);
  assert.equal((await own.post(`/partners/meetings/${r.data.id}/cancel`, {})).status, 409);
  assert.ok((await acc.get('/notifications')).data.some(x => x.title.includes('cancelada pelo cliente')));
  assert.equal((await admin.put('/admin/consultants/' + CONS2, { name: 'Rui Lima', active: false })).status, 200);
  assert.equal((await own.get('/agendas/consulting/professionals')).data.rows.length, 1, 'consultor inativo some da lista');
});
