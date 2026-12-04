'use strict';
// Configuração do app recomendada pela consultoria: rascunho invisível para a empresa, envio, aplicação com um clique
// (ativa o recomendado com dependências, desativa o resto sem apagar dados, não ativa nada fora do plano),
// nomes no menu, desfazer, permissões e isolamento. Tudo continua podendo ser ligado/desligado em Módulos.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let S, bout, own, mgr, other, CID, BASE, SID;
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });
const active = async c => new Set((await c.get('/api/v1/bootstrap')).data.modules.filter(m => m.active).map(m => m.key));
before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth' });
  bout = client(S.base); await signup(bout, 'Consultor BOUT', 'consultor@bout.com', 'BOUT');   // primeiro usuário = equipe BOUT
  own = client(S.base); await signup(own, 'Dona Cliente', 'dona@set.com', 'Cliente Set');
  CID = (await own.get('/api/auth/me')).data.activeCompanyId; BASE = `/admin/consulting/c/${CID}`;
  for (const k of ['consulting', 'crm', 'finance']) assert.equal((await own.post(`/modules/${k}/toggle`, { enabled: true, withDependencies: true })).status, 200, k);
  const roles = (await own.get('/team')).data.roles, inv = await own.post('/invites', { email: 'gestor@set.com', roleId: roles.find(r => r.key === 'manager').id });
  mgr = client(S.base); await signup(mgr, 'Gestor', 'gestor@set.com', null, { invite: inv.data.link.split('#convite/')[1] });
  other = client(S.base); await signup(other, 'Outro', 'outro@set.com', 'Outra Set');
});
after(() => S && S.stop());

test('consultor monta rascunho; empresa só vê depois de enviado', async () => {
  assert.equal((await own.post('/consulting/setups', { title: 'X', modules: [] })).status, 403, 'só o consultor recomenda');
  assert.equal((await bout.post(`${BASE}/setups`, { title: 'X', modules: ['nao_existe'] })).status, 400);
  assert.equal((await bout.post(`${BASE}/setups`, { title: 'X', modules: ['dashboard'] })).status, 400, 'núcleo não entra na lista');
  const r = await bout.post(`${BASE}/setups`, { title: 'Clínica enxuta', modules: ['pdv', 'schedule', 'white_label'], labels: { customers: 'Pacientes' }, note: 'Foco em agenda e caixa' });
  assert.equal(r.status, 200); SID = r.data.id;
  assert.equal((await own.get('/consulting/setups')).data.rows.length, 0, 'rascunho invisível');
  assert.equal((await own.post(`/consulting/setups/${SID}/apply`, {})).status, 404);
  const b = (await bout.get(`${BASE}/setups`)).data, s = b.rows[0];
  assert.equal(s.status, 'draft'); assert.equal(b.can.edit, true);
  assert.deepEqual(s.preview.out_of_plan.map(m => m.key), ['white_label'], 'Marca própria é Enterprise: não ativa e não cobra');
  assert.ok(s.preview.dependencies.some(m => m.key === 'stock'), 'dependência do PDV entra junto');
  assert.ok(!s.preview.dependencies.some(m => m.key === 'finance'), 'Financeiro já estava ativo: não aparece como dependência nova');
  assert.ok(s.preview.disable.some(m => m.key === 'crm'), 'CRM não recomendado sai');
  assert.ok(!s.preview.disable.some(m => m.key === 'consulting'), 'a consultoria nunca sai');
  assert.equal((await bout.post(`${BASE}/setups/${SID}/send`, {})).status, 200);
  assert.equal((await bout.post(`${BASE}/setups/${SID}/send`, {})).status, 409);
  assert.equal((await own.get('/consulting/setup')).data.setups, 1);
  assert.equal((await own.get('/dashboard')).data.data.consulting.setup_pending, 1);
});

test('aplicar: dono aplica, gestor não; dados preservados; plano não muda', async () => {
  // dado no CRM para conferir que nada é apagado ao desativar
  const deal = await own.post('/crm/deals', { title: 'Negócio guardado', lead_name: 'Ana Lima' });
  assert.equal(deal.status, 200, JSON.stringify(deal.data));
  assert.equal((await mgr.post(`/consulting/setups/${SID}/apply`, {})).status, 403, 'gestor sem permissão de módulos');
  const plan = (await own.get('/api/v1/bootstrap')).data.plan.id;
  const r = await own.post(`/consulting/setups/${SID}/apply`, {});
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const on = await active(own);
  for (const k of ['pdv', 'stock', 'finance', 'schedule', 'consulting']) assert.ok(on.has(k), k + ' ativo');
  assert.ok(!on.has('crm'), 'CRM desativado'); assert.ok(!on.has('white_label'), 'fora do plano não ativa');
  const boot = (await own.get('/api/v1/bootstrap')).data;
  assert.equal(boot.plan.id, plan, 'plano igual'); assert.equal(boot.labels.customers, 'Pacientes');
  const s = (await own.get('/consulting/setups')).data.rows[0];
  assert.equal(s.status, 'applied'); assert.equal(s.can_revert, true);
  assert.equal((await bout.put(`${BASE}/setups/${SID}`, { title: 'Mudar' })).status, 409, 'aplicada não muda');
  // continua tudo podendo ser adicionado ou retirado em Módulos
  assert.equal((await own.post('/modules/crm/toggle', { enabled: true })).status, 200);
  assert.equal((await own.get('/crm/deals/' + deal.data.id)).data.title, 'Negócio guardado', 'dados do CRM voltaram');
  assert.ok((await own.get('/consulting/history')).data.rows.some(h => h.action === 'apply' && h.entity === 'setup'));
});

test('voltar à configuração anterior e reaplicar pelo consultor', async () => {
  const r = await own.post(`/consulting/setups/${SID}/revert`, {});
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const on = await active(own);
  assert.ok(on.has('crm') && on.has('finance') && on.has('consulting'));
  assert.ok(!on.has('pdv') && !on.has('schedule') && !on.has('stock'), 'volta ao que era antes');
  assert.equal((await own.get('/api/v1/bootstrap')).data.labels.customers, undefined, 'nome do menu volta ao padrão');
  assert.equal((await own.post(`/consulting/setups/${SID}/revert`, {})).status, 409, 'nada para desfazer');
  assert.equal((await bout.post(`${BASE}/setups/${SID}/apply`, {})).status, 200, 'consultor também aplica');
  assert.ok((await active(own)).has('pdv'));
});

test('isolamento e arquivo', async () => {
  assert.equal((await other.post(`/consulting/setups/${SID}/apply`, {})).status === 200, false);
  assert.equal((await own.get(BASE + '/setups')).status, 403, 'só a equipe BOUT usa a rota de consultor');
  assert.equal((await bout.put(`${BASE}/setups/${SID}`, { archive: true })).status, 200);
  assert.equal((await own.get('/consulting/setups')).data.rows.length, 0);
});
