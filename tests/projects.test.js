'use strict';
// BOUT Projects: projeto, Kanban com posição, subtarefas, dependências (bloqueio e ciclo, também pela tela de Tarefas),
// recorrência (uma vez só), checklist, comentários, arquivos, calendário, progresso, permissões e isolamento.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let S, own, dev, other, PJ, T1, T2, T3, devId;
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });
before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth' });
  own = client(S.base);
  await signup(own, 'Paula Projetos', 'paula@pj.com', 'Agência Paula');
  assert.equal((await own.post('/modules/projects/toggle', { enabled: true, withDependencies: true })).status, 200);
  const roles = (await own.get('/team')).data.roles;
  const inv = await own.post('/invites', { email: 'dani@pj.com', roleId: roles.find(r => r.key === 'professional').id });
  dev = client(S.base);
  await signup(dev, 'Dani Dev', 'dani@pj.com', null, { invite: inv.data.link.split('#convite/')[1] });
  devId = (await own.get('/projects/setup')).data.team.find(u => u.name === 'Dani Dev').id;
  other = client(S.base);
  await signup(other, 'Outro', 'outro@pj.com', 'Outra');
});
after(() => S && S.stop());

test('cria projeto e tarefas no Kanban; ordem e colunas', async () => {
  const r = await own.post('/projects', { name: 'Site novo', due_date: '2099-03-01', color: '#22aa55' });
  assert.equal(r.status, 200); PJ = r.data.id;
  assert.equal((await own.post('/projects', { name: 'X', color: 'red' })).status, 400);
  T1 = (await own.post(`/projects/p/${PJ}/tasks`, { title: 'Briefing', due_date: '2000-01-01', checklist: ['Reunião', 'Ata'] })).data.id;
  T2 = (await own.post(`/projects/p/${PJ}/tasks`, { title: 'Layout', assignee_user_id: devId })).data.id;
  T3 = (await own.post(`/projects/p/${PJ}/tasks`, { title: 'Publicar' })).data.id;
  assert.equal((await own.post(`/projects/tasks/${T3}/move`, { status: 'open', before_id: T1 })).status, 200);
  const p = (await own.get('/projects/p/' + PJ)).data;
  assert.deepEqual(p.tasks.filter(t => t.status === 'open').sort((a, b) => a.position - b.position).map(t => t.title), ['Publicar', 'Briefing', 'Layout']);
  assert.equal(p.progress.total, 3); assert.equal(p.progress.late, 1);
  assert.ok((await own.get('/tasks?filter=open')).data.rows.some(t => t.id === T1), 'aparece em Tarefas');
});

test('subtarefas e dependências: bloqueia conclusão (Kanban e Tarefas) e recusa ciclo', async () => {
  const sub = await own.post(`/projects/p/${PJ}/tasks`, { title: 'Wireframe', parent_task_id: T2 });
  assert.equal(sub.status, 200);
  assert.equal((await own.post(`/projects/p/${PJ}/tasks`, { title: 'Neta', parent_task_id: sub.data.id })).status, 400);
  assert.equal((await own.post(`/projects/tasks/${T3}/dependencies`, { depends_on_id: T2 })).status, 200);
  assert.equal((await own.post(`/projects/tasks/${T2}/dependencies`, { depends_on_id: T3 })).status, 409, 'ciclo');
  const m = await own.post(`/projects/tasks/${T3}/move`, { status: 'done' });
  assert.equal(m.status, 409); assert.match(m.data.erro, /Layout/);
  assert.equal((await own.post(`/tasks/${T3}/complete`, {})).status, 409, 'também pela tela de Tarefas');
  const t2 = (await own.get('/projects/tasks/' + T2)).data;
  assert.equal(t2.subtasks.length, 1); assert.equal(t2.blocking[0].title, 'Publicar');
  assert.equal((await dev.post(`/projects/tasks/${T2}/move`, { status: 'done' })).status, 200, 'responsável move a própria tarefa');
  assert.equal((await own.post(`/projects/tasks/${T3}/move`, { status: 'done' })).status, 200);
});

test('recorrência: concluir cria a próxima uma vez, com checklist zerado e respeitando o limite', async () => {
  const id = (await own.post(`/projects/p/${PJ}/tasks`, { title: 'Relatório mensal', due_date: '2099-01-31', recurrence: 'monthly', recurrence_until: '2099-03-15', checklist: ['Números'] })).data.id;
  assert.equal((await own.post(`/projects/p/${PJ}/tasks`, { title: 'Sem prazo', recurrence: 'weekly' })).status, 400);
  const k = (await own.get('/projects/tasks/' + id)).data.checklist[0];
  await own.post(`/projects/tasks/${id}/checklist/${k.id}`, { done: true });
  assert.equal((await own.post(`/tasks/${id}/complete`, {})).status, 200);
  let rows = (await own.get('/projects/p/' + PJ)).data.tasks.filter(t => t.title === 'Relatório mensal' && t.status === 'open');
  assert.equal(rows.length, 1); assert.equal(rows[0].due_date, '2099-02-28', 'fim de mês ajustado'); assert.equal(rows[0].check_done, 0); assert.equal(rows[0].check_total, 1);
  await own.post(`/tasks/${id}/complete`, { done: false }); await own.post(`/tasks/${id}/complete`, {});
  assert.equal((await own.get('/projects/p/' + PJ)).data.tasks.filter(t => t.title === 'Relatório mensal' && t.status === 'open').length, 1, 'não duplica');
  await own.post(`/projects/tasks/${rows[0].id}/move`, { status: 'done' });
  rows = (await own.get('/projects/p/' + PJ)).data.tasks.filter(t => t.title === 'Relatório mensal' && t.status === 'open');
  assert.equal(rows.length, 0, 'próxima passaria do limite');
});

test('comentários, arquivos, calendário, histórico, dashboard e isolamento', async () => {
  const c = await dev.post(`/projects/tasks/${T1}/comments`, { body: 'Cliente mandou o logo' });
  assert.equal(c.status, 200);
  assert.equal((await own.post(`/projects/tasks/${T1}/comments/${c.data.id}/archive`, {})).status, 200, 'gestor pode retirar');
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
  const a = await own.post(`/projects/tasks/${T1}/attachments`, { name: 'logo.png', mime: 'image/png', data: png });
  assert.equal(a.status, 200); assert.equal((await own.get(`/projects/tasks/${T1}/attachments/${a.data.id}`)).data.data, png);
  const cal = (await own.get('/projects/calendar?from=2099-01-01&to=2099-12-31')).data;
  assert.ok(cal.rows.some(t => t.title === 'Relatório mensal'));
  const p = (await own.get('/projects/p/' + PJ)).data;
  assert.ok(p.events.some(e => /depende de/.test(e.text)));
  assert.ok((await own.get('/dashboard')).data.data.projects.active >= 1);
  assert.equal((await other.get('/projects/p/' + PJ)).status, 403);
  await other.post('/modules/projects/toggle', { enabled: true, withDependencies: true });
  assert.equal((await other.get('/projects/p/' + PJ)).status, 404);
  assert.equal((await other.get('/projects/tasks/' + T1)).status, 404);
  assert.equal((await own.post(`/projects/tasks/${T1}/archive`, {})).status, 200);
  assert.equal((await own.get('/projects/p/' + PJ)).data.tasks.some(t => t.id === T1), false);
});
