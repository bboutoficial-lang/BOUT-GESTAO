'use strict';
// Monte seu app: ligar/desligar partes de um módulo (ex.: Financeiro só com Contas a pagar). Uma parte fica sempre
// ligada, quem não gerencia módulos não mexe, outra empresa não é afetada e tudo fica no registro de alterações.
// Dados fictícios só neste teste local.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let S, own, other;
const signup = (c, name, email, companyName) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true });
before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth' });
  own = client(S.base); await signup(own, 'Dona Partes', 'dona@partes.com', 'Loja Partes (fictícia)');
  assert.equal((await own.post('/onboarding/complete', { name: 'Loja Partes (fictícia)', segment: 'autopecas', team_mode: 'team', theme: 'carbon-black', colorMode: 'dark', modules: ['finance'] })).status, 200);
  other = client(S.base); await signup(other, 'Outra', 'outra@partes.com', 'Outra (fictícia)');
});
after(() => S && S.stop());

const fin = async c => (await c.get('/modules')).data.find(m => m.key === 'finance');

test('Financeiro só com Contas a pagar', async () => {
  let f = await fin(own);
  assert.equal(f.sections.length, 7); assert.ok(f.sections.every(s => s.enabled));
  for (const k of ['resumo', 'caixas', 'receber', 'fluxo', 'dre', 'contas']) {
    const r = await own.put(`/modules/finance/sections/${k}`, { enabled: false });
    assert.equal(r.status, 200, k + ' ' + JSON.stringify(r.data));
  }
  const last = await own.put('/modules/finance/sections/pagar', { enabled: false });
  assert.equal(last.status, 409, 'a última parte não desliga');
  f = await fin(own);
  assert.deepEqual(f.sections.filter(s => s.enabled).map(s => s.key), ['pagar']);
  const b = (await own.get('/bootstrap')).data;
  assert.deepEqual(b.hiddenSections.finance.sort(), ['caixas', 'contas', 'dre', 'fluxo', 'receber', 'resumo']);
  assert.deepEqual(b.sections.finance.map(s => s[0]), ['resumo', 'caixas', 'pagar', 'receber', 'fluxo', 'dre', 'contas'], 'partes vão para o modo foco');
  assert.equal((await own.put('/modules/finance/sections/dre', { enabled: true })).status, 200);
  assert.ok(!(await own.get('/bootstrap')).data.hiddenSections.finance.includes('dre'));
  const audit = (await own.get('/audit')).data.rows.filter(r => r.entity === 'module_section');
  assert.ok(audit.length >= 7, 'cada troca fica no registro');
});

test('Agenda, Estoque e CRM têm partes; as de uma profissão só aparecem para ela', async () => {
  for (const k of ['schedule', 'stock', 'crm']) assert.equal((await own.post(`/modules/${k}/toggle`, { enabled: true, withDependencies: true })).status, 200, k);
  const mods = (await own.get('/modules')).data, secs = k => mods.find(m => m.key === k).sections.map(s => s.key);
  assert.deepEqual(secs('schedule'), ['agenda', 'espera']);
  assert.deepEqual(secs('crm'), ['funil', 'lista', 'followups', 'relatorios']);
  assert.ok(secs('stock').includes('balcao') && !secs('stock').includes('grade'), 'autopeças vê Balcão e não vê a grade de vestuário');
  assert.ok(!(await other.get('/bootstrap')).data.sections.stock.some(s => s[0] === 'balcao'), 'empresa sem autopeças não vê Balcão');
  assert.equal((await other.put('/modules/stock/sections/balcao', { enabled: false })).status, 404);
  assert.equal((await own.put('/modules/schedule/sections/agenda', { enabled: false })).status, 200);
  assert.equal((await own.put('/modules/schedule/sections/espera', { enabled: false })).status, 409, 'Agenda fica com pelo menos uma parte');
  assert.equal((await own.put('/modules/crm/sections/relatorios', { enabled: false })).status, 200);
  assert.deepEqual((await own.get('/bootstrap')).data.hiddenSections.crm, ['relatorios']);
});

test('validação, permissão e isolamento', async () => {
  assert.equal((await own.put('/modules/finance/sections/nada', { enabled: false })).status, 404);
  assert.equal((await own.put('/modules/crm/sections/resumo', { enabled: false })).status, 404, 'módulo sem partes');
  assert.equal((await own.put('/modules/finance/sections/dre', {})).status, 400);
  assert.deepEqual((await other.get('/bootstrap')).data.hiddenSections, {}, 'outra empresa não é afetada');
  const roles = (await own.get('/team')).data.roles;
  const inv = await own.post('/invites', { email: 'vend@partes.com', roleId: roles.find(r => r.key === 'reception').id });
  const v = client(S.base); await v.post('/api/auth/signup', { name: 'Recepção', email: 'vend@partes.com', password: 'SenhaSegura123', remember: true, invite: inv.data.link.split('#convite/')[1] });
  assert.equal((await v.put('/modules/finance/sections/dre', { enabled: false })).status, 403);
});
