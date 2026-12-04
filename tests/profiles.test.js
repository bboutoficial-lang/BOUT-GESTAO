'use strict';
// Base modular: perfis profissionais com versão, onboarding (profissão, solo/equipe, módulos), troca de perfil,
// papéis (só a função autoriza), módulo desligado e reativado sem perder nada, efeito de desligar e repetição segura.
// Duas empresas e dois papéis; e a migration 048 aplicada sobre uma base com dados anteriores.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { startServer, client } = require('./helpers');
const P = require('../server/profiles');

let S, own, mgr, other;
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });
const boot = async c => (await c.get('/bootstrap')).data;
const activeOf = async c => new Set((await boot(c)).modules.filter(m => m.active).map(m => m.key));
const cats = async c => (await c.get('/finance/setup')).data.categories.filter(x => x.kind === 'income').map(x => x.name);

before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth' });
  own = client(S.base); await signup(own, 'Dona Clínica', 'dona@perfil.com', 'Clínica Perfil');
  other = client(S.base); await signup(other, 'Outro Dono', 'outro@perfil.com', 'Outra Empresa');
});
after(() => S && S.stop());

test('registro de perfis: versão e estado; perfil só fica disponível com todos os módulos prontos', async () => {
  const o = (await own.get('/onboarding/options')).data;
  assert.ok(o.segments.length >= 20);
  const cl = o.segments.find(s => s.key === 'clinica');
  assert.equal(cl.version, 2, 'v2: perfil Médico de consultório'); assert.equal(cl.status, 'available');
  assert.deepEqual(Object.keys(o.team_modes), ['solo', 'team']);
  // regra pura do estado: perfil 'planned' ou com módulo em desenvolvimento não libera
  assert.equal(P.effectiveStatus({ status: 'available', modules: ['crm'] }, { crm: 'available' }), 'available');
  assert.equal(P.effectiveStatus({ status: 'available', modules: ['crm', 'x'] }, { crm: 'available', x: 'planned' }), 'planned');
  assert.equal(P.effectiveStatus({ status: 'planned', modules: [] }, {}), 'planned');
  // solo não recebe a gestão de equipe na recomendação
  const solo = (await own.post('/onboarding/recommend', { segment: 'academia', team_mode: 'solo', goals: ['gerir_equipe'] })).data.modules.map(m => m.key);
  const team = (await own.post('/onboarding/recommend', { segment: 'academia', team_mode: 'team', goals: ['gerir_equipe'] })).data.modules.map(m => m.key);
  assert.ok(!solo.includes('people') && team.includes('people'));
});

test('onboarding grava perfil, versão, solo/equipe, menu e dados iniciais', async () => {
  const r = await own.post('/onboarding/complete', { name: 'Clínica Perfil', segment: 'clinica', team_mode: 'solo', employees_range: '6-20', theme: 'clinic-minimal', colorMode: 'light', modules: ['schedule', 'finance', 'customers'] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const b = await boot(own);
  assert.equal(b.labels.customers, 'Pacientes', 'menu do perfil');
  assert.equal(b.company.segment, 'clinica');
  const c = (await own.get('/company')).data; assert.equal(c.employees_range, '1', 'solo = só eu');
  const ic = await cats(own);
  for (const n of ['Consultas', 'Procedimentos', 'Vendas de produtos', 'Prestação de serviços']) assert.ok(ic.includes(n), n + ' (perfil + padrão do Financeiro)');
  const pr = (await own.get('/profiles')).data;
  assert.equal(pr.current.key, 'clinica'); assert.equal(pr.current.version, 2); assert.equal(pr.current.team_mode, 'solo');
  assert.equal(pr.history.length, 1); assert.equal(pr.history[0].source, 'onboarding');
});

test('dois papéis: gestor não troca o perfil; o perfil nunca muda permissões', async () => {
  const roles = (await own.get('/team')).data.roles, inv = await own.post('/invites', { email: 'gestor@perfil.com', roleId: roles.find(r => r.key === 'manager').id });
  mgr = client(S.base); await signup(mgr, 'Gestor', 'gestor@perfil.com', null, { invite: inv.data.link.split('#convite/')[1] });
  const roleSets = async () => Object.fromEntries((await own.get('/roles')).data.map(r => [r.key, r.permissions.sort().join(',')]));
  const rolesBefore = await roleSets();
  assert.equal((await mgr.put('/company/profile', { profile: 'barbearia' })).status, 403);
  const g = (await mgr.get('/profiles')).data;
  assert.equal(g.can.manage, false); assert.deepEqual(g.history, [], 'histórico só para quem configura a empresa');
  assert.equal(g.current.key, 'clinica', 'o gestor vê o perfil atual');
  assert.equal((await own.put('/company/profile', { profile: 'barbearia', team_mode: 'team' })).status, 200);
  assert.deepEqual(await roleSets(), rolesBefore, 'troca de perfil não muda nenhuma função');
  // o que vale para cada pessoa continua sendo só o que a função dela permite (nos módulos ligados)
  const mgrRole = (await own.get('/roles')).data.find(r => r.key === 'manager').permissions;
  assert.ok((await boot(mgr)).permissions.every(p => mgrRole.includes(p)));
  assert.ok(!(await boot(mgr)).permissions.includes('modules.manage'));
  assert.equal((await mgr.get('/modules/crm/impact')).status, 403, 'efeito de desligar é de quem gerencia módulos');
});

test('troca de perfil: liga o que falta, não desliga nada e preserva nomes escolhidos à mão', async () => {
  // estado vindo do teste anterior: barbearia aplicada por cima da clínica
  let b = await boot(own), on = await activeOf(own);
  for (const k of ['schedule', 'barber', 'finance', 'stock']) assert.ok(on.has(k), k + ' ligado pelo perfil');
  assert.equal(b.labels.customers, undefined, '"Pacientes" era do perfil anterior: sai');
  // nome escolhido à mão fica
  assert.equal((await own.put('/modules/customers/label', { label: 'Clientes VIP' })).status, 200);
  const r = (await own.put('/company/profile', { profile: 'petshop', team_mode: 'team', enable_modules: false })).data;
  assert.deepEqual(r.enabled, [], 'sem ligar módulos'); assert.ok(r.labels_kept.includes('customers'));
  b = await boot(own); assert.equal(b.labels.customers, 'Clientes VIP');
  const after = await activeOf(own);
  for (const k of on) assert.ok(after.has(k), k + ' continua ligado');
  assert.ok((await cats(own)).includes('Banho e tosa'));
  // aplicar de novo não duplica categoria
  await own.put('/company/profile', { profile: 'petshop', team_mode: 'team' });
  assert.equal((await cats(own)).filter(n => n === 'Banho e tosa').length, 1);
  const h = (await own.get('/profiles')).data.history;
  assert.deepEqual(h.slice(0, 4).map(x => x.profile_key), ['petshop', 'petshop', 'barbearia', 'clinica']);
  const ver = Object.fromEntries((await own.get('/profiles')).data.profiles.map(p => [p.key, p.version]));
  assert.ok(h.every(x => x.profile_version === ver[x.profile_key]), 'cada troca guarda a versão do perfil aplicada');
  assert.equal((await own.put('/company/profile', { profile: 'nao_existe' })).status, 404);
  assert.equal((await own.put('/company/profile', { profile: 'petshop', team_mode: 'x' })).status, 400);
  assert.ok((await own.get('/audit')).data.rows.some(a => a.action === 'apply_profile'));
});

test('módulo desligado e reativado: dados, nome e histórico voltam; efeito de desligar avisa o que está em aberto', async () => {
  assert.equal((await own.post('/modules/crm/toggle', { enabled: true, withDependencies: true })).status, 200);
  const deal = await own.post('/crm/deals', { title: 'Pacote anual', lead_name: 'Ana' }); assert.equal(deal.status, 200, JSON.stringify(deal.data));
  assert.equal((await own.put('/modules/crm/label', { label: 'Vendas' })).status, 200);
  const imp = (await own.get('/modules/crm/impact')).data;
  assert.ok(imp.open.some(x => x.count === 1 && /negocia/.test(x.label)), JSON.stringify(imp));
  const fin = (await own.get('/modules/finance/impact')).data; assert.ok(Array.isArray(fin.dependents));
  assert.equal((await own.post('/modules/crm/toggle', { enabled: false })).status, 200);
  assert.notEqual((await own.get('/crm/deals/' + deal.data.id)).status, 200, 'módulo desligado some');
  assert.equal((await own.post('/modules/crm/toggle', { enabled: true })).status, 200);
  assert.equal((await own.get('/crm/deals/' + deal.data.id)).data.title, 'Pacote anual', 'dado volta');
  assert.equal((await boot(own)).labels.crm, 'Vendas', 'nome escolhido volta');
  const a = (await own.get('/audit')).data.rows.filter(x => x.entity === 'module' && x.entity_id === 'crm').map(x => x.action);
  assert.ok(a.includes('enable') && a.includes('disable'), 'histórico de ligar/desligar');
});

test('repetição segura: o mesmo evento enviado duas vezes grava uma vez só', async () => {
  const K = { 'idempotency-key': 'venda-0001-abc' };
  const count = async () => (await own.get('/crm/deals?status=all')).data;
  const n0 = JSON.stringify(await count()).split('"Repetido"').length;
  const a = await own.post('/crm/deals', { title: 'Repetido', lead_name: 'Bia' }, K);
  const b = await own.post('/crm/deals', { title: 'Repetido', lead_name: 'Bia' }, K);
  assert.equal(a.status, 200); assert.equal(b.status, 200);
  assert.equal(a.data.id, b.data.id, 'mesma resposta da primeira vez');
  assert.equal(JSON.stringify(await count()).split('"Repetido"').length, n0 + 1, 'um registro só');
  assert.equal((await own.post('/tasks', { title: 'Outra' }, K)).status, 409, 'mesma chave em outra operação');
  assert.equal((await own.post('/crm/deals', { title: 'X' }, { 'idempotency-key': 'curta' })).status, 400);
  // erro não "gasta" a chave: corrigido, o reenvio grava
  const K2 = { 'idempotency-key': 'lanc-0002-xyz' };
  assert.equal((await own.post('/finance/entries', { kind: 'income', description: 'Consulta', amount_cents: -5, due_date: '2026-12-10' }, K2)).status, 400);
  const e = await own.post('/finance/entries', { kind: 'income', description: 'Consulta', amount_cents: 15000, due_date: '2026-12-10' }, K2);
  assert.equal(e.status, 200, JSON.stringify(e.data));
  // baixa financeira repetida com a mesma chave: as duas respostas iguais, uma baixa só
  const id = e.data.id || (e.data.ids || [])[0], K3 = { 'idempotency-key': 'baixa-0003-qwe' };
  const acc = (await own.get('/finance/setup')).data.accounts[0].id;
  const p1 = await own.post(`/finance/entries/${id}/pay`, { account_id: acc }, K3), p2 = await own.post(`/finance/entries/${id}/pay`, { account_id: acc }, K3);
  assert.equal(p1.status, 200, JSON.stringify(p1.data)); assert.equal(p2.status, 200);
  assert.equal((await own.post(`/finance/entries/${id}/pay`, { account_id: acc })).status, 409, 'sem chave: baixa repetida é recusada');
  // chave é de cada empresa: a outra empresa com a mesma chave não recebe a resposta desta
  await other.post('/modules/crm/toggle', { enabled: true, withDependencies: true });
  const o = await other.post('/crm/deals', { title: 'Da outra', lead_name: 'Caio' }, K);
  assert.equal(o.status, 200); assert.notEqual(o.data.id, a.data.id);
});

test('isolamento: cada empresa vê e muda só o próprio perfil', async () => {
  const before = (await own.get('/profiles')).data.current.key;
  assert.equal((await other.get('/profiles')).data.current, null, 'outra empresa ainda sem perfil');
  assert.equal((await other.put('/company/profile', { profile: 'restaurante', team_mode: 'team' })).status, 200);
  assert.equal((await other.get('/profiles')).data.current.key, 'restaurante');
  assert.equal((await own.get('/profiles')).data.current.key, before);
  assert.equal((await other.get('/profiles')).data.history.length, 1);
});

// Migration 048 sobre uma base com dados anteriores (criada com as migrations 001–047)
test('migration 048 sobre base com dados anteriores preserva as escolhas das empresas', async () => {
  const MIG = path.join(__dirname, '..', 'db', 'migrations');
  let S2;
  try {
    S2 = await startServer({}, dir => {
      const db = new DatabaseSync(path.join(dir, 'bout-one.db'));
      db.exec('CREATE TABLE schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
      for (const f of fs.readdirSync(MIG).filter(f => /^\d+_.+\.sql$/.test(f)).sort()) {
        if (f >= '048') break;
        const sql = fs.readFileSync(path.join(MIG, f), 'utf8'), off = /^-- fk-off/.test(sql);
        if (off) db.exec('PRAGMA foreign_keys = OFF');
        db.exec(sql); if (off) db.exec('PRAGMA foreign_keys = ON');
        db.prepare('INSERT INTO schema_migrations VALUES (?,?)').run(f.replace(/\.sql$/, ''), new Date().toISOString());
      }
      const t = '2026-11-01T10:00:00.000Z';
      const co = db.prepare('INSERT INTO companies (id, name, segment, employees_range, onboarding_completed_at, created_at, updated_at) VALUES (?,?,?,?,?,?,?)');
      co.run('c-antiga-1', 'Clínica Antiga', 'clinica', '1', t, t, t);
      co.run('c-antiga-2', 'Loja Antiga', 'comercio', '6-20', t, t, t);
      co.run('c-antiga-3', 'Sem onboarding', null, null, null, t, t);
      db.exec("INSERT INTO modules (key, name, description, icon, category, status, is_core, always_on, sort) VALUES ('customers','Clientes','x','users','Núcleo','available',1,0,0)");
      db.prepare('INSERT INTO module_labels (company_id, module_key, label) VALUES (?,?,?)').run('c-antiga-1', 'customers', 'Meus pacientes');
      db.close();
    });
    const db = new DatabaseSync(path.join(S2.dir, 'bout-one.db'), { readOnly: true });
    const cp = db.prepare('SELECT * FROM company_profiles ORDER BY company_id').all();
    assert.equal(cp.length, 2, 'só quem já tinha segmento');
    assert.deepEqual(cp.map(x => [x.company_id, x.profile_key, x.profile_version, x.team_mode]), [['c-antiga-1', 'clinica', 1, 'solo'], ['c-antiga-2', 'comercio', 1, 'team']]);
    assert.equal(db.prepare("SELECT count(*) n FROM company_profile_history WHERE source='migration'").get().n, 2);
    assert.equal(db.prepare("SELECT label FROM module_labels WHERE company_id='c-antiga-1'").get().label, 'Meus pacientes', 'nome escolhido intacto');
    assert.equal(db.prepare("SELECT segment FROM companies WHERE id='c-antiga-2'").get().segment, 'comercio');
    assert.ok(db.prepare('SELECT count(*) n FROM profiles').get().n >= 20);
    assert.equal(db.prepare('SELECT count(*) n FROM profile_versions').get().n, db.prepare("SELECT count(*) n FROM profiles WHERE status='available'").get().n);
    assert.equal(db.prepare("SELECT count(*) n FROM schema_migrations WHERE version='048_profiles'").get().n, 1);
    db.close();
  } finally { if (S2) S2.stop(); }
});
