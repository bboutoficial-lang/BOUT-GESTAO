'use strict';
// BOUT Schedule: estrutura inicial, conflitos barrados no banco, expediente e bloqueios, recorrência, status,
// remarcação, horários livres, cobrança no financeiro sem duplicar, escopo do profissional e página pública.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { startServer, client } = require('./helpers');

let S, own;
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });
const local = () => new Date(Date.now() - 3 * 36e5).toISOString().slice(0, 10);
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
// Próxima segunda-feira a partir de daqui a 2 dias (dia útil dentro do horário padrão)
function nextMonday() { let d = addDays(local(), 2); while (new Date(d + 'T12:00:00Z').getUTCDay() !== 1) d = addDays(d, 1); return d; }
const MON = nextMonday();
let prof, svc, room;

before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'essential', CAPTCHA: 'off' });
  own = client(S.base);
  await signup(own, 'Clara Dona', 'clara@ag.com', 'Clínica Ágil');
  for (const k of ['customers', 'schedule', 'finance']) await own.post(`/modules/${k}/toggle`, { enabled: true });
});
after(() => S && S.stop());

test('estrutura inicial: horário padrão e a dona como primeira profissional', async () => {
  const s = (await own.get('/schedule/setup')).data;
  assert.equal(s.resources.length, 1); assert.equal(s.resources[0].kind, 'professional'); assert.equal(s.resources[0].name, 'Clara Dona');
  assert.equal(s.hours.filter(h => h.resource_id === null).length, 6, 'seg a sáb');
  assert.equal(s.can.settings, true);
  prof = s.resources[0].id;
  svc = (await own.post('/schedule/services', { name: 'Fisioterapia', duration_min: 50, price_cents: 15000 })).data.id;
  room = (await own.post('/schedule/resources', { kind: 'room', name: 'Sala 1' })).data.id;
  assert.equal((await own.post('/schedule/services', { name: 'X', duration_min: 2 })).status, 400);
});

test('agendar, conflito barrado (servidor e banco), expediente e encaixe', async () => {
  const base = { resource_id: prof, service_id: svc, date: MON, time: '09:00', new_customer: { name: 'Paulo Paciente', phone: '(11) 98888-7777' } };
  const a = await own.post('/schedule/appointments', base);
  assert.equal(a.status, 200);
  const det = (await own.get('/schedule/appointments/' + a.data.ids[0])).data;
  assert.equal(det.ends_at, `${MON}T09:50`, 'duração do serviço'); assert.equal(det.price_cents, 15000); assert.equal(det.customer, 'Paulo Paciente');
  const c = await own.post('/schedule/appointments', { ...base, time: '09:30', new_customer: undefined, customer_id: det.customer_id });
  assert.equal(c.status, 409, 'conflito com o mesmo profissional');
  // Sala ocupada por outro profissional
  const prof2 = (await own.post('/schedule/resources', { kind: 'professional', name: 'Bruno' })).data.id;
  await own.put(`/schedule/appointments/${a.data.ids[0]}`, { resource_id: prof, service_id: svc, date: MON, time: '09:00', room_id: room, customer_id: det.customer_id });
  assert.equal((await own.post('/schedule/appointments', { resource_id: prof2, date: MON, time: '09:10', duration_min: 30, room_id: room })).status, 409, 'sala ocupada');
  assert.equal((await own.post('/schedule/appointments', { resource_id: prof2, date: MON, time: '09:10', duration_min: 30 })).status, 200, 'outro profissional, sem sala: ok');
  // Fora do expediente pede confirmação
  const out = await own.post('/schedule/appointments', { resource_id: prof, date: MON, time: '20:00', duration_min: 30 });
  assert.equal(out.status, 409); assert.equal(out.data.needs_force, true);
  assert.equal((await own.post('/schedule/appointments', { resource_id: prof, date: MON, time: '20:00', duration_min: 30, force: true })).status, 200);
  // O banco barra mesmo que o servidor seja contornado (gatilho)
  const db = new DatabaseSync(path.join(S.dir, 'bout-one.db'));
  const row = db.prepare('SELECT * FROM sch_appointments WHERE id=?').get(a.data.ids[0]);
  assert.throws(() => db.prepare(`INSERT INTO sch_appointments (id, company_id, resource_id, title, starts_at, ends_at, status, source, created_at, updated_at) VALUES ('x', ?, ?, 'Burla', ?, ?, 'scheduled', 'internal', 'a', 'a')`)
    .run(row.company_id, prof, `${MON}T09:20`, `${MON}T09:40`), /sch_conflict/);
  db.close();
});

test('recorrência tudo-ou-nada, status, remarcação e cancelamento das próximas', async () => {
  const r = await own.post('/schedule/appointments', { resource_id: prof, date: MON, time: '14:00', duration_min: 60, title: 'Sessão semanal', repeat: { mode: 'weekly', count: 4 } });
  assert.equal(r.status, 200); assert.equal(r.data.ids.length, 4);
  const d3 = (await own.get('/schedule/appointments/' + r.data.ids[2])).data;
  assert.equal(d3.starts_at, `${addDays(MON, 14)}T14:00`);
  // conflito em uma das datas: nada é criado
  const before_ = (await own.get(`/schedule/appointments?from=${MON}&to=${addDays(MON, 40)}`)).data.appointments.length;
  const bad = await own.post('/schedule/appointments', { resource_id: prof, date: addDays(MON, -14), time: '14:30', duration_min: 30, repeat: { mode: 'weekly', count: 4 } });
  assert.equal(bad.status, 409); assert.match(bad.data.erro, /Nenhum agendamento foi criado/);
  assert.equal((await own.get(`/schedule/appointments?from=${MON}&to=${addDays(MON, 40)}`)).data.appointments.length, before_);

  assert.equal((await own.post(`/schedule/appointments/${r.data.ids[0]}/status`, { status: 'confirmed' })).status, 200);
  const mv = await own.put(`/schedule/appointments/${r.data.ids[0]}`, { resource_id: prof, date: MON, time: '15:00', duration_min: 60, title: 'Sessão semanal' });
  assert.equal(mv.data.moved, true);
  const after1 = (await own.get('/schedule/appointments/' + r.data.ids[0])).data;
  assert.equal(after1.status, 'scheduled', 'remarcado volta a aguardar confirmação');
  assert.ok(after1.log.some(l => l.action === 'reschedule'), 'histórico da remarcação');
  const cx = await own.post(`/schedule/appointments/${r.data.ids[1]}/status`, { status: 'canceled', scope: 'future', reason: 'Alta' });
  assert.equal(cx.data.count, 3, 'cancela esta e as próximas');
  // horário liberado pode ser reutilizado
  assert.equal((await own.post('/schedule/appointments', { resource_id: prof, date: addDays(MON, 7), time: '14:00', duration_min: 60 })).status, 200);
  assert.equal((await own.post(`/schedule/appointments/${r.data.ids[0]}/status`, { status: 'no_show' })).status, 200);
});

test('bloqueios/feriados e horários livres', async () => {
  const day = addDays(MON, 21);
  let sl = (await own.get(`/schedule/slots?date=${day}&service=${svc}&resource=${prof}`)).data.slots;
  assert.ok(sl.some(x => x.time === '08:00')); assert.ok(!sl.some(x => x.time === '17:30'), 'serviço de 50 min não cabe às 17:30');
  const bl = await own.post('/schedule/blocks', { kind: 'holiday', start_date: day, end_date: day, reason: 'Feriado municipal' });
  assert.equal(bl.status, 200);
  sl = (await own.get(`/schedule/slots?date=${day}&service=${svc}&resource=${prof}`)).data.slots;
  assert.equal(sl.length, 0, 'feriado sem horários');
  const x = await own.post('/schedule/appointments', { resource_id: prof, date: day, time: '10:00', duration_min: 30 });
  assert.equal(x.status, 409); assert.match(x.data.erro, /bloqueio/);
  // horário próprio do profissional: só terças
  assert.equal((await own.put('/schedule/hours', { resource_id: prof, intervals: [{ weekday: 2, start: '13:00', end: '19:00' }] })).status, 200);
  assert.equal((await own.get(`/schedule/slots?date=${addDays(MON, 28)}&service=${svc}&resource=${prof}`)).data.slots.length, 0, 'segunda: não atende');
  assert.ok((await own.get(`/schedule/slots?date=${addDays(MON, 29)}&service=${svc}&resource=${prof}`)).data.slots.some(s => s.time === '13:00'));
  assert.equal((await own.put('/schedule/hours', { resource_id: prof, intervals: [{ weekday: 2, start: '13:00', end: '19:00' }, { weekday: 2, start: '18:00', end: '20:00' }] })).status, 400, 'sobreposição');
  assert.equal((await own.put('/schedule/hours', { resource_id: prof, intervals: [] })).status, 200, 'volta ao padrão');
});

test('cobrança no financeiro uma vez só e histórico do cliente', async () => {
  const a = (await own.post('/schedule/appointments', { resource_id: prof, service_id: svc, date: addDays(MON, 1), time: '10:00', new_customer: { name: 'Paulo Paciente', phone: '11 98888-7777' } })).data.ids[0];
  const det = (await own.get('/schedule/appointments/' + a)).data;
  assert.equal(det.history.length >= 1, true, 'mesmo cliente reconhecido pelo telefone');
  await own.post(`/schedule/appointments/${a}/status`, { status: 'done' });
  const ch = await own.post(`/schedule/appointments/${a}/charge`, {});
  assert.equal(ch.status, 200);
  assert.equal((await own.post(`/schedule/appointments/${a}/charge`, {})).status, 409, 'não duplica');
  const e = (await own.get('/finance/entries/' + ch.data.fin_entry_id)).data;
  assert.equal(e.amount_cents, 15000); assert.equal(e.kind, 'income'); assert.equal(e.customer_id, det.customer_id);
  const h = (await own.get('/schedule/customer/' + det.customer_id)).data;
  assert.ok(h.done >= 1);
  const cust = (await own.get('/customers?q=Paulo')).data;
  assert.equal(cust.total, 1, 'cadastro único: não criou cliente duplicado');
});

test('profissional vê só a própria agenda; outra empresa não acessa', async () => {
  const roles = (await own.get('/team')).data.roles;
  const inv = await own.post('/invites', { email: 'bia@ag.com', roleId: roles.find(r => r.key === 'professional').id });
  const bia = client(S.base);
  await signup(bia, 'Bia', 'bia@ag.com', null, { invite: inv.data.link.split('#convite/')[1] });
  const team = (await own.get('/team')).data.members;
  const biaId = team.find(m => m.email === 'bia@ag.com').user_id;
  const rb = (await own.post('/schedule/resources', { kind: 'professional', name: 'Bia', user_id: biaId })).data.id;
  await own.post('/schedule/appointments', { resource_id: rb, date: addDays(MON, 2), time: '09:00', duration_min: 30, title: 'Da Bia' });
  const list = (await bia.get(`/schedule/appointments?from=${MON}&to=${addDays(MON, 40)}`)).data;
  assert.equal(list.scope, 'mine'); assert.ok(list.appointments.length >= 1); assert.ok(list.appointments.every(x => x.resource_id === rb));
  assert.equal((await bia.post('/schedule/appointments', { resource_id: prof, date: addDays(MON, 2), time: '11:00', duration_min: 30 })).status, 403, 'não agenda para outra pessoa');
  assert.equal((await bia.post('/schedule/services', { name: 'X', duration_min: 30 })).status, 403, 'não configura');
  const notif = (await bia.get('/notifications')).data;
  assert.ok(notif.some(n => n.title === 'Novo agendamento'), 'profissional avisada');

  const other = client(S.base);
  await signup(other, 'Outro', 'outro@ag.com', 'Outra');
  await other.post('/modules/schedule/toggle', { enabled: true, withDependencies: true });
  const any = (await own.get(`/schedule/appointments?from=${MON}&to=${addDays(MON, 40)}`)).data.appointments[0];
  assert.equal((await other.get('/schedule/appointments/' + any.id)).status, 404);
});

test('página pública: endereço, horários, reserva, conflito e cancelamento pelo link', async () => {
  assert.equal((await own.put('/schedule/settings', { public_enabled: true, slug: 'Com Espaço' })).status, 400);
  assert.equal((await own.put('/schedule/settings', { public_enabled: true, slug: 'clinica-agil', min_notice_min: 0, max_days_ahead: 60 })).status, 200);
  const pub = client(S.base);
  const info = await pub.get('/api/public/agenda/clinica-agil');
  assert.equal(info.status, 200); assert.equal(info.data.services[0].name, 'Fisioterapia');
  assert.equal((await pub.get('/api/public/agenda/nao-existe')).status, 404);
  const day = addDays(MON, 35);
  const slots = (await pub.get(`/api/public/agenda/clinica-agil/slots?service=${svc}&date=${day}`)).data.slots;
  assert.ok(slots.length > 0);
  const pick = slots[0].time;
  const book = await pub.post('/api/public/agenda/clinica-agil/book', { service_id: svc, date: day, time: pick, name: 'Rita Nova', phone: '(21) 97777-1111', email: 'rita@ex.com' });
  assert.equal(book.status, 200); assert.ok(book.data.cancel_token);
  // o mesmo horário com o único profissional que atende já não está livre
  const again = await client(S.base).post('/api/public/agenda/clinica-agil/book', { service_id: svc, date: day, time: pick, name: 'Outra Pessoa', phone: '(21) 96666-2222' });
  if (slots[0].resources.length === 1) assert.equal(again.status, 409);
  assert.equal((await pub.post('/api/public/agenda/clinica-agil/cancel', { token: 'errado' })).status, 404);
  assert.equal((await pub.post('/api/public/agenda/clinica-agil/cancel', { token: book.data.cancel_token })).status, 200);
  assert.equal((await pub.post('/api/public/agenda/clinica-agil/cancel', { token: book.data.cancel_token })).status, 404, 'não cancela duas vezes');
  const page = await fetch(S.base + '/agendar/clinica-agil');
  assert.equal(page.status, 200); assert.match(await page.text(), /agendar\.js/);
  await own.put('/schedule/settings', { public_enabled: false, slug: 'clinica-agil' });
  assert.equal((await pub.get('/api/public/agenda/clinica-agil')).status, 404, 'desligada');
});
