'use strict';
// App pré-montado pela profissão: a recomendação marca o pacote da profissão (vem primeiro) e o /bootstrap devolve o
// pacote para o menu nascer na ordem da profissão. Dados fictícios só neste teste local.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let S, own;
before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'enterprise' });
  own = client(S.base);
  await own.post('/api/auth/signup', { name: 'Barbeiro Teste', email: 'barbeiro@pacote.com', password: 'SenhaSegura123', companyName: 'Barbearia Pacote (fictícia)', remember: true });
});
after(() => S && S.stop());

test('barbearia: pacote marcado na recomendação e menu da profissão no bootstrap', async () => {
  assert.equal((await own.get('/bootstrap')).data.pkg, null, 'antes do onboarding não há pacote');
  const rec = (await own.post('/onboarding/recommend', { segment: 'barbearia', team_mode: 'team' })).data;
  assert.equal(rec.name, 'Barbearia');
  const pkg = rec.modules.filter(m => m.pkg).map(m => m.key);
  for (const k of ['schedule', 'barber', 'finance', 'stock']) assert.ok(pkg.includes(k), 'pacote inclui ' + k);
  const firstOther = rec.modules.findIndex(m => !m.pkg);
  assert.ok(firstOther === -1 || rec.modules.slice(firstOther).every(m => !m.pkg), 'pacote vem primeiro');
  const done = await own.post('/onboarding/complete', { name: 'Barbearia Pacote (fictícia)', segment: 'barbearia', team_mode: 'team', theme: 'carbon-black', colorMode: 'dark', modules: rec.modules.map(m => m.key) });
  assert.equal(done.status, 200, JSON.stringify(done.data));
  const b = (await own.get('/bootstrap')).data;
  assert.equal(b.pkg.key, 'barbearia');
  assert.deepEqual(b.pkg.modules, ['schedule', 'barber', 'finance', 'stock']);
  for (const k of b.pkg.modules) assert.ok(b.modules.find(m => m.key === k).active, k + ' ligado');
});
