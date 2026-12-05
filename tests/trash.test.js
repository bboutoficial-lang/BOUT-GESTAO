'use strict';
// Excluir de vez itens arquivados: só arquivado, só sem histórico ligado (o motivo diz onde), configuração do próprio
// item sai junto, permissão de cada área, isolamento entre empresas, exclusão em massa e auditoria.
// Dados fictícios só neste teste local.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let S, own, other, stockUser;
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });

before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth' });
  own = client(S.base); await signup(own, 'Dona', 'dona@tr.com', 'Empresa TR (fictícia)');
  other = client(S.base); await signup(other, 'Outra', 'outra@tr.com', 'Outra TR (fictícia)');
  for (const m of ['stock', 'schedule', 'finance']) assert.equal((await own.post(`/modules/${m}/toggle`, { enabled: true, withDependencies: true })).status, 200, m);
  const roles = (await own.get('/team')).data.roles, inv = await own.post('/invites', { email: 'est@tr.com', roleId: roles.find(r => r.key === 'stock').id });
  stockUser = client(S.base); await signup(stockUser, 'Estoquista', 'est@tr.com', null, { invite: inv.data.link.split('#convite/')[1] });
});
after(() => S && S.stop());

test('cliente: só arquivado, sem histórico; com tarefa ligada continua arquivado', async () => {
  const a = (await own.post('/customers', { name: 'Sem histórico (fictício)' })).data.id;
  const b = (await own.post('/customers', { name: 'Com tarefa (fictício)' })).data.id;
  assert.equal((await own.post('/tasks', { title: 'Ligar para o cliente', customer_id: b })).status, 200);
  assert.equal((await own.post(`/trash/customer/${a}/delete`)).status, 409, 'precisa arquivar antes');
  for (const id of [a, b]) assert.equal((await own.post(`/customers/${id}/archive`, {})).status, 200);
  assert.equal((await other.post(`/trash/customer/${a}/delete`)).status, 404, 'outra empresa não exclui');
  assert.equal((await stockUser.post(`/trash/customer/${a}/delete`)).status, 403, 'estoquista não mexe em clientes');
  const ck = (await own.get(`/trash/check/customer/${b}`)).data; assert.equal(ck.can_delete, false); assert.match(ck.reason, /tarefas/);
  const blocked = await own.post(`/trash/customer/${b}/delete`);
  assert.equal(blocked.status, 409); assert.match(blocked.data.erro, /1 em tarefas/); assert.match(blocked.data.erro, /Continua arquivado/);
  assert.equal((await own.post(`/trash/customer/${a}/delete`)).status, 200);
  assert.equal((await own.get('/customers/' + a)).status, 404, 'saiu de vez');
  assert.ok((await own.get('/customers/' + b)).data.archived_at, 'o que tem histórico continua arquivado');
  const log = (await own.get('/audit?entity=customers')).data;
  assert.ok(JSON.stringify(log).includes('delete'), 'exclusão registrada na auditoria');
});

test('produto: com movimentação fica; sem movimentação sai (o saldo zerado sai junto); em massa', async () => {
  const moved = (await own.post('/stock/products', { name: 'Com estoque (fictício)', sku: 'TR-1', initial_qty_m: 1000, initial_cost_cents: 100 })).data.id;
  const p1 = (await own.post('/stock/products', { name: 'Nunca usado 1 (fictício)', sku: 'TR-2' })).data.id;
  const p2 = (await own.post('/stock/products', { name: 'Nunca usado 2 (fictício)', sku: 'TR-3' })).data.id;
  assert.equal((await own.post('/stock/products/bulk', { ids: [moved, p1, p2], action: 'archive' })).status, 200);
  const r = (await own.post('/trash/product/bulk-delete', { ids: [moved, p1, p2] })).data;
  assert.equal(r.done, 2); assert.equal(r.skipped.length, 1); assert.equal(r.skipped[0].id, moved); assert.match(r.skipped[0].reason, /estoque/);
  assert.equal((await own.get('/stock/products/' + p1)).status, 404);
  assert.equal((await own.get('/stock/products/' + moved)).status, 200);
  assert.equal((await stockUser.post('/trash/product/bulk-delete', { ids: [moved] })).status, 200, 'estoquista exclui produto (permissão do estoque)');
});

test('agenda e financeiro: configuração do próprio item sai junto; categoria usada fica', async () => {
  const st = (await own.get('/schedule/setup')).data;
  const res = (await own.post('/schedule/resources', { kind: 'room', name: 'Sala sem uso (fictícia)' })).data.id;
  assert.equal((await own.post(`/schedule/resources/${res}/archive`, {})).status, 200);
  assert.equal((await own.post(`/trash/sch_resource/${res}/delete`)).status, 200, JSON.stringify(st.services ? 'ok' : ''));
  const fs = (await own.get('/finance/setup')).data, cat = fs.categories.find(c => c.kind === 'expense');
  assert.equal((await own.post('/finance/entries', { kind: 'expense', description: 'Conta (fictícia)', amount_cents: 1000, due_date: '2099-01-10', category_id: cat.id })).status, 200);
  assert.equal((await own.post(`/finance/categories/${cat.id}/archive`, {})).status, 200);
  const r = await own.post(`/trash/fin_category/${cat.id}/delete`);
  assert.equal(r.status, 409); assert.match(r.data.erro, /financeiro/);
  assert.equal((await own.post('/trash/nao_existe/x/delete')).status, 400);
});
