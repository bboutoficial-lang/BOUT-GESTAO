'use strict';
// BOUT Automations: gatilhos sobre dados reais, ação tarefa/aviso, sem duplicidade, só o que surgiu depois da regra,
// ativar/desativar, erro registrado e reprocessamento, permissões e isolamento.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let S, own, sales, other, RULE;
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });
const day = (n = 0) => new Date(Date.now() - 3 * 36e5 + n * 864e5).toISOString().slice(0, 10);
async function invite(role, email, name) {
  const roles = (await own.get('/team')).data.roles, inv = await own.post('/invites', { email, roleId: roles.find(r => r.key === role).id });
  const c = client(S.base); await signup(c, name, email, null, { invite: inv.data.link.split('#convite/')[1] }); return c;
}
before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth' });
  own = client(S.base); await signup(own, 'Dona', 'dona@au.com', 'Empresa AU');
  assert.equal((await own.post('/modules/automations/toggle', { enabled: false })).status, 400, 'automações são configuração do app: sempre ligadas');
  for (const k of ['crm', 'finance', 'tasks']) assert.equal((await own.post(`/modules/${k}/toggle`, { enabled: true, withDependencies: true })).status, 200);
  sales = await invite('sales', 'ven@au.com', 'Vendedor');
  other = client(S.base); await signup(other, 'Outro', 'outro@au.com', 'Outra');
});
after(() => S && S.stop());

test('novo lead cria tarefa para o vendedor, uma vez só e só depois da regra', async () => {
  const mk = async (c, title) => (await c.post('/crm/deals', { title, lead_name: 'Contato ' + title, value_cents: 1000 }));
  assert.equal((await mk(sales, 'Antes da regra')).status, 200);
  await new Promise(r => setTimeout(r, 20));
  assert.equal((await sales.post('/automations', { trigger_key: 'crm_new_lead' })).status, 403);
  assert.equal((await own.post('/automations', { trigger_key: 'stock_low' })).status, 400, 'módulo desligado');
  RULE = (await own.post('/automations', { trigger_key: 'crm_new_lead', action: 'task', action_cfg: { to: 'owner', priority: 'high', days: 2 } })).data.id;
  await new Promise(r => setTimeout(r, 20));
  assert.equal((await mk(sales, 'Lead Maria')).status, 200);
  const r1 = (await own.post(`/automations/${RULE}/run`, {})).data; assert.equal(r1.created, 1);
  const r2 = (await own.post(`/automations/${RULE}/run`, {})).data; assert.equal(r2.created, 0, 'sem duplicidade');
  const tasks = (await sales.get('/tasks?filter=open')).data.rows; const t = tasks.find(x => /Lead Maria/.test(x.title));
  assert.ok(t); assert.equal(t.priority, 'high'); assert.ok(!tasks.some(x => /Antes da regra/.test(x.title)));
  const h = (await own.get('/automations-runs')).data.rows; assert.equal(h.length, 1); assert.equal(h[0].status, 'done');
  assert.equal((await other.get('/automations-runs')).data.rows.length, 0, 'isolamento');
});

test('aviso de recebimento atrasado, desativar, erro e reprocessamento', async () => {
  const fe = await own.post('/finance/entries', { kind: 'income', description: 'Cliente devendo', amount_cents: 5000, due_date: day(-3) }); assert.equal(fe.status, 200, JSON.stringify(fe.data));
  const id = (await own.post('/automations', { trigger_key: 'fin_receivable_late', action: 'notify', action_cfg: { to: 'managers' } })).data.id;
  assert.equal((await own.put('/automations/' + id, { active: false })).status, 200);
  assert.equal((await own.post(`/automations/${id}/run`, {})).status, 409, 'desativada não roda');
  await own.put('/automations/' + id, { active: true });
  const rr = (await own.post(`/automations/${id}/run`, {})).data; assert.equal(rr.created, 1, JSON.stringify(rr) + JSON.stringify((await own.get('/automations-runs')).data));
  const n = (await own.get('/notifications')).data; const list = n.rows || n.items || n;
  assert.ok(JSON.stringify(list).includes('Recebimento atrasado'));
  // erro: tarefa com Tarefas desligado
  const tid = (await own.post('/automations', { trigger_key: 'doc_due', action: 'notify', params: { n: 10 } })).status;
  assert.equal(tid, 400, 'documents desligado');
  assert.equal((await own.post('/automations', { trigger_key: 'fin_receivable_late', action: 'task', action_cfg: { to: 'user' } })).status, 400, 'pessoa obrigatória');
  const er = (await own.post('/automations', { trigger_key: 'fin_receivable_late', name: 'Tarefa atraso', action: 'task' })).data.id;
  assert.equal((await own.post('/modules/my_day/toggle', { enabled: false })).status, 200);
  const off = await own.post('/modules/tasks/toggle', { enabled: false }); assert.equal(off.status, 200, JSON.stringify(off.data));
  const x = (await own.post(`/automations/${er}/run`, {})).data; assert.equal(x.errors, 1);
  const run = (await own.get('/automations-runs?rule=' + er)).data.rows[0]; assert.equal(run.status, 'error'); assert.match(run.detail, /Tarefas/);
  assert.equal((await own.post(`/automations-runs/${run.id}/retry`, {})).status, 409);
  await own.post('/modules/tasks/toggle', { enabled: true, withDependencies: true });
  assert.equal((await own.post(`/automations-runs/${run.id}/retry`, {})).status, 200);
  assert.equal((await own.get('/automations-runs?rule=' + er)).data.rows[0].status, 'done');
});
