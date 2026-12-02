'use strict';
// BOUT People: cargos, colaboradores, organograma sem ciclo, metas individuais/coletivas, reuniões, feedbacks,
// treinamentos, indicadores pelas tarefas, comissões (cálculo e pagamento no Finance uma vez), permissões e isolamento.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let S, own, fin, other, POS, A, B, C, userId;
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });
before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth' });
  own = client(S.base);
  await signup(own, 'Rita RH', 'rita@pp.com', 'Empresa Rita');
  assert.equal((await own.post('/modules/people/toggle', { enabled: true, withDependencies: true })).status, 200);
  assert.equal((await own.post('/modules/finance/toggle', { enabled: true, withDependencies: true })).status, 200);
  const roles = (await own.get('/team')).data.roles;
  const inv = await own.post('/invites', { email: 'fabio@pp.com', roleId: roles.find(r => r.key === 'finance').id });
  fin = client(S.base);
  await signup(fin, 'Fábio Fin', 'fabio@pp.com', null, { invite: inv.data.link.split('#convite/')[1] });
  userId = (await own.get('/people/setup')).data.users.find(u => u.name === 'Rita RH').id;
  other = client(S.base);
  await signup(other, 'Outro', 'outro@pp.com', 'Outra');
});
after(() => S && S.stop());

test('cargos, colaboradores e organograma sem ciclo', async () => {
  POS = (await own.post('/people/positions', { name: 'Vendedor', department: 'Comercial', responsibilities: 'Atender e vender' })).data.id;
  assert.equal((await own.post('/people/positions', { name: 'Vendedor' })).status, 409);
  A = (await own.post('/people/employees', { name: 'Ana Gestora', user_id: userId, contract: 'clt', weekly_hours: 44, schedule: 'Seg a sex, 8h às 18h' })).data.id;
  B = (await own.post('/people/employees', { name: 'Bruno', position_id: POS, manager_id: A, commission_bp: 500 })).data.id;
  C = (await own.post('/people/employees', { name: 'Carla', manager_id: B })).data.id;
  assert.equal((await own.put('/people/employees/' + A, { name: 'Ana Gestora', user_id: userId, manager_id: C })).status, 409, 'ciclo no organograma');
  assert.equal((await own.post('/people/employees', { name: 'Dup', user_id: userId })).status, 409, 'usuário ligado a dois colaboradores');
  const org = (await own.get('/people/org')).data.rows;
  assert.equal(org.find(e => e.id === C).manager_id, B);
  assert.equal((await own.get('/people/employees?q=Comercial')).data.rows.length, 1);
  await own.post(`/people/employees/${B}/archive`, {});
  assert.equal((await own.get('/people/org')).data.rows.find(e => e.id === C).manager_id, A, 'subordinados sobem para o gestor de quem saiu');
  await own.post(`/people/employees/${B}/archive`, { restore: true });
});

test('metas, reuniões, feedbacks, treinamentos e indicadores pelas tarefas', async () => {
  const g = await own.post('/people/goals', { employee_id: B, title: 'Vendas do mês', unit: 'money', target_value: 1000000, current_value: 250000, start_date: '2026-01-01', end_date: '2099-12-31' });
  assert.equal(g.status, 200);
  await own.post('/people/goals', { title: 'NPS da empresa', unit: 'number', target_value: 80, current_value: 85, start_date: '2026-01-01', end_date: '2099-12-31' });
  assert.equal((await own.post('/people/goals', { title: 'X', target_value: 1, start_date: '2026-02-01', end_date: '2026-01-01' })).status, 400);
  const goals = (await own.get('/people/goals')).data.rows;
  assert.equal(goals.find(x => x.title === 'Vendas do mês').pct, 25); assert.equal(goals.find(x => x.title === 'NPS da empresa').done, true);
  assert.equal((await own.post(`/people/employees/${B}/meetings`, { date: '2026-12-01', notes: 'Alinhamento', next_steps: 'Treinar produto' })).status, 200);
  assert.equal((await own.post(`/people/employees/${B}/feedbacks`, { kind: 'positive', text: 'Ótimo atendimento' })).status, 200);
  assert.equal((await own.post(`/people/employees/${B}/trainings`, { title: 'NR-10', completed_date: '2020-01-01', expires_date: '2022-01-01' })).status, 200);
  const t = (await own.post('/tasks', { title: 'Entregar relatório', assignee_user_id: userId })).data.id;
  await own.post(`/tasks/${t}/complete`, {});
  const a = (await own.get('/people/employees/' + A)).data;
  assert.equal(a.performance.tasks.done, 1); assert.equal(a.performance.deliveries[0].title, 'Entregar relatório');
  const b = (await own.get('/people/employees/' + B)).data;
  assert.equal(b.meetings.length, 1); assert.equal(b.feedbacks[0].kind, 'positive'); assert.equal(b.trainings[0].expired, true); assert.equal(b.performance.goals.length, 1);
  assert.equal((await own.get('/dashboard')).data.data.people.trainings_expired, 1);
});

test('comissões: calcula pela base, paga uma vez no Finance; permissões', async () => {
  const c = await fin.post('/people/commissions', { employee_id: B, description: 'Vendas novembro', base_cents: 2000000, rate_bp: 500 });
  assert.equal(c.status, 200); assert.equal(c.data.amount_cents, 100000);
  assert.equal((await fin.post('/people/commissions', { employee_id: B, description: 'Sem valor' })).status, 400);
  assert.equal((await fin.get('/people/commissions')).data.pending_cents, 100000);
  const p = await fin.post(`/people/commissions/${c.data.id}/pay`, { date: '2026-12-02' });
  assert.equal(p.status, 200); assert.ok(p.data.fin_entry_id);
  assert.equal((await fin.post(`/people/commissions/${c.data.id}/pay`, {})).status, 409);
  const fe = (await own.get('/finance/entries?status=all&q=Bruno')).data.rows;
  assert.equal(fe.length, 1); assert.equal(fe[0].amount_cents, 100000); assert.equal(fe[0].kind, 'expense');
  assert.equal((await fin.post('/people/employees', { name: 'X' })).status, 403, 'financeiro não cadastra colaborador');
  assert.equal((await own.get('/people/employees/' + B)).data.commissions.length, 1);
});

test('isolamento e BOUT IA', async () => {
  assert.equal((await other.get('/people/employees/' + B)).status, 403);
  await other.post('/modules/people/toggle', { enabled: true, withDependencies: true });
  assert.equal((await other.get('/people/employees/' + B)).status, 404);
  assert.equal((await other.post('/people/employees', { name: 'Y', manager_id: A })).status, 400);
  assert.equal((await other.post(`/people/employees/${B}/feedbacks`, { text: 'x' })).status, 404);
});
