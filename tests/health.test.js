'use strict';
// BOUT Health: pacientes, sessões a partir dos agendamentos (uma vez só), faltas, pacotes, cobrança, repasses pagos pelo
// Finance, retornos, indicadores (ocupação/ausência/receita), portal do paciente, permissões, isolamento e IA sem pacientes.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let S, own, rec, fin, other, PROF, RES, CUST, PAT, A1, A2, A3;
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });
const day = (n = 0) => new Date(Date.now() - 3 * 36e5 + n * 864e5).toISOString().slice(0, 10);
async function invite(role, email, name) {
  const roles = (await own.get('/team')).data.roles, inv = await own.post('/invites', { email, roleId: roles.find(r => r.key === role).id });
  const c = client(S.base); await signup(c, name, email, null, { invite: inv.data.link.split('#convite/')[1] }); return c;
}
before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'enterprise' });
  own = client(S.base);
  await signup(own, 'Clara Clínica', 'clara@hl.com', 'Clínica Clara');
  assert.equal((await own.post('/modules/health/toggle', { enabled: true, withDependencies: true })).status, 200);
  assert.equal((await own.post('/modules/finance/toggle', { enabled: true, withDependencies: true })).status, 200);
  rec = await invite('reception', 'rec@hl.com', 'Recepção');
  fin = await invite('finance', 'fin@hl.com', 'Financeiro');
  other = client(S.base); await signup(other, 'Outro', 'outro@hl.com', 'Outra');
  RES = (await own.get('/schedule/setup')).data.resources.find(r => r.kind === 'professional').id;
  // agenda todos os dias, 8h às 18h, para o cálculo de ocupação
  await own.put('/schedule/hours', { resource_id: RES, intervals: [0, 1, 2, 3, 4, 5, 6].map(w => ({ weekday: w, start: '08:00', end: '18:00' })) });
  const mk = async (d, time) => (await own.post('/schedule/appointments', { resource_id: RES, date: d, time, duration_min: 60, price_cents: 20000, ...(CUST ? { customer_id: CUST } : { new_customer: { name: 'Paulo Paciente', phone: '11977776666' } }) })).data.ids[0];
  A1 = await mk(day(-2), '09:00');
  CUST = (await own.get('/schedule/appointments/' + A1)).data.customer_id;
  A2 = await mk(day(-1), '10:00'); A3 = await mk(day(-1), '11:00');
});
after(() => S && S.stop());

test('profissionais e pacientes', async () => {
  const st = (await own.get('/health/setup')).data;
  PROF = st.professionals.find(p => p.resource_id === RES).id;
  assert.equal((await rec.put('/health/professionals/' + PROF, { repasse_bp: 4000 })).status, 403, 'repasse só com health.finance');
  assert.equal((await own.put('/health/professionals/' + PROF, { specialty: 'Fisioterapia', council: 'CREFITO 1234', repasse_bp: 4000 })).status, 200);
  PAT = (await rec.post('/health/patients', { customer_id: CUST, insurance: 'Particular', emergency_name: 'Maria', emergency_phone: '11955554444' })).data.id;
  assert.equal((await rec.post('/health/patients', { customer_id: CUST })).status, 409);
  assert.equal((await rec.get('/health/patients?q=Paulo')).data.rows.length, 1);
  assert.equal((await other.get('/health/patients/' + PAT)).status === 200, false, 'isolamento');
});

test('pendentes, sessão, falta, pacote e cobrança', async () => {
  let pend = (await rec.get('/health/pending')).data.rows;
  assert.equal(pend.length, 3);
  const s1 = await rec.post('/health/sessions', { appointment_id: A1, status: 'attended', return_days: 30 });
  assert.equal(s1.status, 200); assert.equal(s1.data.price_cents, 20000); assert.equal(s1.data.repasse_cents, 8000);
  assert.equal((await rec.post('/health/sessions', { appointment_id: A1 })).status, 409, 'agendamento registrado uma vez');
  assert.equal((await own.get('/schedule/appointments/' + A1)).data.status, 'done', 'agenda marcada como realizada');
  assert.equal((await rec.post('/health/sessions', { appointment_id: A2, status: 'attended', charge: true })).status, 403, 'recepção não cobra');
  assert.equal((await rec.post('/health/sessions', { appointment_id: A2, status: 'no_show' })).status, 200);
  assert.equal((await own.get('/schedule/appointments/' + A2)).data.status, 'no_show');
  const K = (await own.post(`/health/patients/${PAT}/packages`, { name: '10 sessões', total_sessions: 10, price_cents: 150000, professional_id: PROF, charge: true, paid: true })).data.id;
  const s3 = await own.post('/health/sessions', { appointment_id: A3, status: 'attended', package_id: K, charge: true });
  assert.equal(s3.status, 400, 'sessão de pacote já foi cobrada');
  const s3b = await own.post('/health/sessions', { appointment_id: A3, status: 'attended', package_id: K });
  assert.equal(s3b.data.price_cents, 15000); assert.equal(s3b.data.repasse_cents, 6000);
  assert.equal((await own.post('/health/sessions', { patient_id: PAT, professional_id: PROF, date: day(3) })).status, 400, 'não registra futuro');
  const av = await own.post('/health/sessions', { patient_id: PAT, professional_id: PROF, date: day(), price_cents: 18000, charge: true });
  assert.equal(av.status, 200);
  pend = (await rec.get('/health/pending')).data.rows; assert.equal(pend.length, 0);
  const p = (await rec.get('/health/patients/' + PAT)).data;
  assert.equal(p.packages[0].remaining, 9); assert.equal(p.sessions.length, 4); assert.equal(p.returns.length, 1); assert.equal(p.returns[0].due_date, day(28));
  assert.equal(p.receivables, null, 'recepção não vê valores a receber');
  assert.ok(p.history.length >= 4, 'histórico administrativo');
  const pf = (await fin.get('/health/patients/' + PAT)).data; assert.equal(pf.receivables.length, 2);
});

test('repasses, estorno, retornos e indicadores', async () => {
  const P = (await fin.get('/health/payouts')).data.pending.find(x => x.id === PROF);
  assert.equal(P.amount_cents, 8000 + 6000 + 7200); assert.equal(P.sessions, 3);
  // estorno de sessão de pacote devolve a sessão
  const p0 = (await own.get('/health/patients/' + PAT)).data, pk = p0.sessions.find(s => s.package_id);
  assert.equal((await own.post(`/health/sessions/${pk.id}/cancel`, { reason: 'Registrada por engano' })).status, 200);
  assert.equal((await own.get('/health/patients/' + PAT)).data.packages[0].remaining, 10);
  const charged = p0.sessions.find(s => s.fin_entry_id);
  assert.equal((await own.post(`/health/sessions/${charged.id}/cancel`, { reason: 'x' })).status, 409, 'cobrada: estorna no financeiro antes');
  const pay = await fin.post('/health/payouts', { professional_id: PROF });
  assert.equal(pay.status, 200); assert.equal(pay.data.amount_cents, 8000 + 7200); assert.ok(pay.data.fin_entry_id);
  assert.equal((await fin.post('/health/payouts', { professional_id: PROF })).status, 409, 'não paga duas vezes');
  const first = (await own.get('/health/patients/' + PAT)).data.sessions.find(s => s.status === 'attended' && !s.canceled_at && !s.fin_entry_id);
  assert.equal((await own.post(`/health/sessions/${first.id}/cancel`, { reason: 'x' })).status, 409, 'repasse já pago');
  const r = (await rec.get('/health/returns')).data.rows; assert.equal(r.length, 1);
  assert.equal((await rec.post(`/health/returns/${r[0].id}/status`, { status: 'scheduled' })).status, 200);
  const I = (await fin.get(`/health/indicators?from=${day(-2)}&to=${day(-1)}`)).data.rows.find(x => x.id === PROF);
  assert.equal(I.available_min, 1200); assert.equal(I.booked_min, 180); assert.equal(I.occupancy_pct, 15);
  assert.equal(I.attended, 2, 'presença vem da agenda'); assert.equal(I.no_show, 1); assert.equal(I.absence_pct, 33.3);
  assert.equal(I.revenue_cents, 20000, 'receita só das sessões válidas no período');
  assert.equal((await rec.get('/health/indicators')).status, 403);
});

test('portal do paciente', async () => {
  await own.post('/schedule/appointments', { resource_id: RES, date: day(2), time: '15:00', duration_min: 60, customer_id: CUST });
  const l = (await rec.post(`/health/patients/${PAT}/portal`)).data.link, token = l.split('/paciente/')[1];
  const r = await fetch(`${S.base}/api/public/paciente/${token}`), d = await r.json();
  assert.equal(r.status, 200); assert.equal(d.patient, 'Paulo'); assert.equal(d.upcoming.length, 1); assert.equal(d.packages.length, 1);
  assert.equal(JSON.stringify(d).includes('CREFITO'), false);
  assert.equal((await fetch(`${S.base}/paciente/${token}`)).status, 200, 'página pública');
  await rec.post(`/health/patients/${PAT}/portal`, { revoke: true });
  assert.equal((await fetch(`${S.base}/api/public/paciente/${token}`)).status, 404, 'link revogado');
});
