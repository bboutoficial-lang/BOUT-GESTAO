'use strict';
// Onboarding guiado: áreas e palavras-chave para achar a profissão, perguntas do perfil (como os clientes chegam,
// como cobra, onde atende, o que atrapalha) que mudam a recomendação e ficam guardadas por empresa.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let S, own, other;
const signup = (c, name, email, companyName) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true });
const base = { name: 'Oficina Guiada (fictícia)', segment: 'oficina', team_mode: 'team', theme: 'bout-original', colorMode: 'light' };

before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth' });
  own = client(S.base); await signup(own, 'Dono', 'dono@og.com', 'Oficina Guiada (fictícia)');
  other = client(S.base); await signup(other, 'Outra', 'outra@og.com', 'Outra (fictícia)');
});
after(() => S && S.stop());

test('opções trazem áreas, palavras-chave, o que cada profissão faz e as perguntas do perfil', async () => {
  const o = (await own.get('/onboarding/options')).data;
  assert.ok(o.areas.some(a => a.key === 'automotivo'));
  const of = o.segments.find(s => s.key === 'oficina');
  assert.equal(of.area, 'automotivo'); assert.match(of.keywords, /mecanico/);
  assert.ok(of.flags.includes('provides_services') && of.flags.includes('has_inventory'));
  assert.ok(o.segments.every(s => o.areas.some(a => a.key === s.area)), 'toda profissão tem uma área');
  for (const k of ['channels', 'billing', 'where', 'pains']) assert.ok(o.questions[k].length >= 3, k);
  assert.ok(o.questions.pains.find(p => p[0] === 'agenda')[2].includes('organizar_agenda'));
});

test('respostas do perfil mudam os módulos recomendados', async () => {
  const keys = async profile => (await own.post('/onboarding/recommend', { ...base, profile })).data.modules.map(m => m.key);
  const plain = await keys({});
  assert.ok(!plain.includes('inbox') && !plain.includes('commerce'));
  const r = await keys({ channels: ['whatsapp', 'marketplace', 'redes'], billing: ['contrato'] });
  for (const k of ['inbox', 'commerce', 'marketing', 'documents']) assert.ok(r.includes(k), k);
  const health = (await own.post('/onboarding/recommend', { ...base, segment: 'odontologia', profile: { billing: ['orcamento'] } })).data.modules.map(m => m.key);
  assert.ok(!health.includes('operations'), 'orçamento do dentista fica no Health, não em OS');
  assert.ok((await keys({ billing: ['balcao'] })).includes('pdv'));
});

test('concluir guarda o perfil montado só com valores conhecidos', async () => {
  const r = await own.post('/onboarding/complete', { ...base, modules: ['operations', 'stock', 'finance'], provides_services: true, has_inventory: true, goals: ['organizar_agenda', 'inexistente'],
    profile: { channels: ['indicacao', 'whatsapp', 'pombo-correio'], billing: ['orcamento'], where: 'local', pains: ['agenda', 'xyz'], search: 'mecanico', specialty: 'Troca de óleo e freios' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const a = (await own.get('/onboarding/answers')).data;
  assert.equal(a.segment, 'oficina');
  assert.deepEqual(a.profile.channels, ['indicacao', 'whatsapp'], 'valor desconhecido fica de fora');
  assert.deepEqual(a.profile.pains, ['agenda']);
  assert.equal(a.profile.where, 'local'); assert.equal(a.profile.specialty, 'Troca de óleo e freios'); assert.equal(a.profile.search, 'mecanico');
  assert.deepEqual(a.goals, ['organizar_agenda']);
  assert.equal(a.flags.provides_services, true); assert.equal(a.flags.sells_online, false);
  assert.equal((await own.post('/onboarding/complete', { ...base, profile: { where: 'marte' } })).status, 200);
  assert.equal((await own.get('/onboarding/answers')).data.profile.where, null, 'refazer o onboarding atualiza o perfil');
  assert.equal((await other.get('/onboarding/answers')).data, null, 'cada empresa vê só o próprio perfil');
});

test('só quem configura a empresa lê o perfil do onboarding', async () => {
  const roles = (await own.get('/team')).data.roles, inv = await own.post('/invites', { email: 'vend@og.com', roleId: roles.find(r => r.key === 'sales').id });
  const v = client(S.base); await v.post('/api/auth/signup', { name: 'Vend', email: 'vend@og.com', password: 'SenhaSegura123', remember: true, invite: inv.data.link.split('#convite/')[1] });
  assert.equal((await v.get('/onboarding/answers')).status, 403);
});

test('até 2 profissões: soma os módulos, guarda a segunda e aplica os dois perfis sem trocar o principal', async () => {
  const keys = async b => (await own.post('/onboarding/recommend', { ...base, ...b })).data.modules.map(m => m.key);
  const both = await keys({ segment: 'autopecas', segment2: 'oficina' });
  for (const k of ['stock', 'pdv', 'operations', 'finance']) assert.ok(both.includes(k), k);
  assert.ok(!(await keys({ segment: 'autopecas' })).includes('operations'), 'só autopeças não traz OS');
  assert.equal((await own.post('/onboarding/recommend', { ...base, segment2: 'marte' })).status, 400, 'segunda profissão desconhecida');
  const r = await own.post('/onboarding/complete', { ...base, segment: 'autopecas', segment2: 'oficina', modules: ['stock', 'pdv', 'operations', 'finance'] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const a = (await own.get('/onboarding/answers')).data;
  assert.equal(a.segment, 'autopecas'); assert.equal(a.segment2, 'oficina');
  assert.equal((await own.get('/company')).data.segment, 'autopecas', 'a primeira é a principal');
  const p = (await own.get('/profiles')).data;
  assert.ok(p.history.some(h => h.profile_key === 'oficina' && h.source === 'onboarding'), 'segundo perfil fica no histórico');
  const cats = (await own.get('/finance/setup')).data.categories.filter(c => c.kind === 'income').map(c => c.name);
  for (const n of ['Venda de peças', 'Mão de obra', 'Peças']) assert.ok(cats.includes(n), n);
  // nomes de menu: a segunda só acrescenta o que a primeira não definiu
  assert.equal((await own.post('/onboarding/complete', { ...base, segment: 'oficina', segment2: 'odontologia' })).status, 200);
  assert.equal((await own.get('/profiles')).data.current.labels.customers, 'Pacientes');
  // repetir a mesma profissão ou usar "Outro segmento" ignora a segunda
  assert.equal((await own.post('/onboarding/complete', { ...base, segment: 'oficina', segment2: 'oficina' })).status, 200);
  assert.equal((await own.get('/onboarding/answers')).data.segment2, null);
});
