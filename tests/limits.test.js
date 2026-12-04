'use strict';
// Planos 0.72.0: todas as profissões em todos os planos, módulos fortes só nos planos de cima
// e limites de equipe, profissionais na agenda, unidades e clientes (só barram o que é novo).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { startServer, client } = require('./helpers');

let S, bout, own, other, CID;
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });
const roleId = async key => (await own.get('/team')).data.roles.find(r => r.key === key).id;
before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'start' });
  bout = client(S.base); await signup(bout, 'Equipe BOUT', 'equipe@bout.com', 'BOUT');   // primeiro usuário = equipe BOUT
  own = client(S.base); await signup(own, 'Dona Start', 'dona@start.com', 'Studio Start');
  other = client(S.base); await signup(other, 'Outra', 'outra@x.com', 'Outra Ltda');
  CID = (await own.get('/api/auth/me')).data.activeCompanyId;
});
after(() => S && S.stop());

test('Start tem todas as profissões e relatórios, sem BOUT IA, Automações, Site e Lives', async () => {
  const M = Object.fromEntries((await own.get('/modules')).data.map(m => [m.key, m]));
  for (const k of ['pet', 'barber', 'aesthetics', 'fitness', 'restaurant', 'health', 'schedule', 'finance', 'stock', 'pdv', 'commerce', 'marketing', 'people', 'operations', 'documents', 'inbox'])
    assert.equal(M[k].inPlan, true, k + ' no Start');
  assert.equal(M.reports.inPlan, true, 'relatórios em todos os planos');
  for (const k of ['intelligence', 'automations', 'website', 'live', 'legal', 'accounting', 'white_label'])
    assert.equal(M[k].inPlan, false, k + ' fora do Start');
  const P = (await own.get('/plans')).data;
  const lim = id => Object.fromEntries(P.plans.find(p => p.id === id).limits.map(l => [l.key, l.max]));
  assert.deepEqual(lim('start'), { team: 2, professionals: 1, units: 1, customers: 300 });
  assert.deepEqual(lim('essential'), { team: 5, professionals: 3, units: 1, customers: 2000 });
  assert.deepEqual(lim('growth'), { team: 15, professionals: 10, units: 3, customers: null });
  assert.deepEqual(lim('enterprise'), { team: null, professionals: null, units: null, customers: null });
  const team = P.usage.find(u => u.key === 'team'); assert.equal(team.used, 1); assert.equal(team.max, 2);
  assert.ok(P.plans.find(p => p.id === 'start').benefits.some(b => /300 clientes/.test(b)));
});

test('equipe: convite conta como vaga e o limite barra o próximo', async () => {
  const r1 = await own.post('/invites', { email: 'gestor@start.com', roleId: await roleId('manager') });
  assert.equal(r1.status, 200);
  const r2 = await own.post('/invites', { email: 'mais@start.com', roleId: await roleId('manager') });
  assert.equal(r2.status, 402); assert.match(r2.data.erro, /permite até 2 pessoas na equipe/);
  assert.equal((await own.post('/invites', { email: 'gestor@start.com', roleId: await roleId('manager') })).status, 200, 'reenviar o mesmo convite não gasta vaga');
  const c = client(S.base);
  const tk = (await own.post('/invites', { email: 'gestor@start.com', roleId: await roleId('manager') })).data.link.split('#convite/')[1];
  assert.equal((await signup(c, 'Gestor', 'gestor@start.com', null, { invite: tk })).status, 200, 'aceitar o convite que já tinha vaga');
  assert.equal((await own.get('/plans')).data.usage.find(u => u.key === 'team').used, 2);
});

test('unidades e profissionais na agenda', async () => {
  const u = await own.post('/units', { name: 'Filial' });
  assert.equal(u.status, 402); assert.match(u.data.erro, /permite até 1 unidade\./);
  assert.equal((await own.post('/modules/schedule/toggle', { enabled: true, withDependencies: true })).status, 200);
  const p = await own.post('/schedule/resources', { kind: 'professional', name: 'Segunda profissional' });
  assert.equal(p.status, 402, 'o primeiro profissional já vem com a agenda'); assert.match(p.data.erro, /1 profissional na agenda/);
  assert.equal((await own.post('/schedule/resources', { kind: 'room', name: 'Sala 1' })).status, 200, 'sala não conta');
});

test('clientes: limite no cadastro e na restauração; nada é apagado', async () => {
  const db = new DatabaseSync(path.join(S.dir, 'bout-one.db')), t = new Date().toISOString();
  const ins = db.prepare('INSERT INTO customers (id, company_id, name, created_at, updated_at) VALUES (?,?,?,?,?)');
  for (let i = 0; i < 300; i++) ins.run('lim-' + i, CID, 'Cliente ' + i, t, t);
  db.close();
  const r = await own.post('/customers', { kind: 'pf', name: 'Cliente 301' });
  assert.equal(r.status, 402); assert.match(r.data.erro, /até 300 clientes cadastrados/);
  assert.equal((await own.post('/customers/lim-0/archive', {})).status, 200);
  assert.equal((await own.post('/customers', { kind: 'pf', name: 'Cliente novo' })).status, 200, 'arquivar libera a vaga');
  assert.equal((await own.post('/customers/lim-0/archive', { restore: true })).status, 402, 'restaurar respeita o limite');
  assert.equal((await own.post('/customers/bulk', { action: 'restore', ids: ['lim-0'] })).status, 402);
  assert.equal((await own.get('/customers/lim-0')).status, 200, 'o cliente arquivado continua guardado');
  assert.equal((await other.post('/customers', { kind: 'pf', name: 'Outra empresa' })).status, 200, 'limite é por empresa');
});

test('subir de plano libera módulos e limites', async () => {
  assert.equal((await bout.put(`/admin/companies/${CID}/plan`, { planId: 'growth' })).status, 200);
  const M = Object.fromEntries((await own.get('/modules')).data.map(m => [m.key, m]));
  for (const k of ['intelligence', 'automations', 'reports', 'website', 'live']) assert.equal(M[k].inPlan, true, k + ' no Growth');
  assert.equal(M.legal.inPlan, false, 'Jurídico só no Enterprise');
  assert.equal((await own.post('/units', { name: 'Filial' })).status, 200);
  assert.equal((await own.post('/customers/lim-0/archive', { restore: true })).status, 200, 'Growth: clientes sem limite');
  assert.equal((await own.post('/schedule/resources', { kind: 'professional', name: 'Segunda profissional' })).status, 200);
});

test('migração 068 atualiza um banco com os planos antigos sem desligar nada da empresa', async () => {
  const fs = require('node:fs'), os = require('node:os');
  const T = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'start' });
  const c = client(T.base); await signup(c, 'Dono', 'dono@antigo.com', 'Antiga');
  const cid = (await c.get('/api/auth/me')).data.activeCompanyId;
  let db = new DatabaseSync(path.join(T.dir, 'bout-one.db'));
  // como era antes: IA e Automações no Start, profissões só a partir do Growth, benefícios antigos
  db.exec(`INSERT OR IGNORE INTO plan_modules VALUES ('start','intelligence'),('start','automations'),('essential','intelligence');
    DELETE FROM plan_modules WHERE plan_id IN ('start','essential') AND module_key IN ('pet','barber','marketing','stock');
    DELETE FROM plan_benefits WHERE plan_id='start'; INSERT INTO plan_benefits VALUES ('start','BOUT IA: 30 perguntas por mês',0);
    DELETE FROM schema_migrations WHERE version='068_plan_limits';`);
  db.prepare("INSERT OR REPLACE INTO company_modules (company_id, module_key, enabled, changed_at) VALUES (?, 'intelligence', 1, ?)").run(cid, new Date().toISOString());
  db.close();
  const saved = fs.mkdtempSync(path.join(os.tmpdir(), 'bout-068-')); fs.cpSync(T.dir, saved, { recursive: true }); T.stop();
  const T2 = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'start' }, d => fs.cpSync(saved, d, { recursive: true }));
  try {
    db = new DatabaseSync(path.join(T2.dir, 'bout-one.db'));
    const has = (p, k) => !!db.prepare('SELECT 1 FROM plan_modules WHERE plan_id=? AND module_key=?').get(p, k);
    for (const k of ['pet', 'barber', 'marketing', 'stock']) { assert.ok(has('start', k), k + ' no Start'); assert.ok(has('essential', k)); }
    assert.ok(!has('start', 'intelligence') && !has('start', 'automations') && !has('essential', 'intelligence'));
    assert.ok(has('growth', 'intelligence') && has('enterprise', 'intelligence'));
    assert.equal(db.prepare("SELECT enabled FROM company_modules WHERE company_id=? AND module_key='intelligence'").get(cid).enabled, 1, 'a escolha da empresa fica guardada');
    assert.ok(db.prepare("SELECT 1 FROM plan_benefits WHERE plan_id='start' AND benefit LIKE '%300 clientes%'").get());
    db.close();
  } finally { T2.stop(); fs.rmSync(saved, { recursive: true, force: true }); }
});
