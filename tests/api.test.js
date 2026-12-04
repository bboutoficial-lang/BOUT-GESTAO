'use strict';
// Testes de integração da API do BOUT Business (node --test). Sobem um servidor real com banco temporário.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const totp = require('../server/totp');

const { startServer, client } = require('./helpers');
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });

/* ===================================================================== */
let S;
before(async () => { S = await startServer({ ALLOW_SIGNUP: '1' }); });
after(() => S && S.stop());

test('cadastro cria empresa, funções, unidade e assinatura', async () => {
  const a = client(S.base);
  const r = await signup(a, 'Ana', 'ana@a.com', 'Empresa A');
  assert.equal(r.status, 200);
  assert.equal(r.data.user.platformAdmin, true, 'primeiro usuário administra a plataforma');
  const b = await a.get('/bootstrap');
  assert.equal(b.data.company.name, 'Empresa A');
  assert.equal(b.data.role.key, 'owner');
  assert.equal(b.data.company.onboarded, false);
  assert.ok(b.data.permissions.includes('team.manage'));
  assert.equal(b.data.units.length, 1);
  assert.equal(b.data.plan.id, 'start');
  const dup = await signup(client(S.base), 'X', 'ANA@a.com', 'Outra');
  assert.equal(dup.status, 409, 'e-mail duplicado (sem diferenciar maiúsculas)');
});

test('isolamento entre empresas', async () => {
  const a = client(S.base), b = client(S.base);
  await signup(a, 'Dono A', 'dono@iso-a.com', 'Iso A');
  await signup(b, 'Dono B', 'dono@iso-b.com', 'Iso B');
  const c = await a.post('/customers', { name: 'Cliente secreto', email: 'segredo@a.com' });
  assert.equal(c.status, 200);
  const t = await a.post('/tasks', { title: 'Tarefa de A' });
  assert.equal((await b.get('/customers/' + c.data.id)).status, 404);
  assert.equal((await b.put('/customers/' + c.data.id, { name: 'hack' })).status, 404);
  assert.equal((await b.post(`/customers/${c.data.id}/archive`, {})).status, 404);
  assert.equal((await b.get('/tasks/' + t.data.id)).status, 404);
  assert.equal((await b.get('/customers')).data.total, 0);
  assert.equal((await b.get('/search?q=secreto')).data.customers.length, 0);
  assert.equal((await b.get('/dashboard')).data.data.customers.total, 0);
  // B não consegue usar a empresa de A nem vincular registros de A
  const aBoot = await a.get('/bootstrap');
  assert.equal((await b.post('/api/auth/switch', { companyId: aBoot.data.company.id })).status, 403);
  assert.equal((await b.post('/tasks', { title: 'x', customer_id: c.data.id })).status, 400);
  // Unidade de A não serve para B
  assert.equal((await b.post('/customers', { name: 'y', unit_id: aBoot.data.units[0].id })).status, 400);
});

test('convites, funções e autorização por registro', async () => {
  const owner = client(S.base);
  await signup(owner, 'Dona', 'dona@perm.com', 'Perm Ltda');
  const team = await owner.get('/team');
  const reception = team.data.roles.find(r => r.key === 'reception');
  const inv = await owner.post('/invites', { email: 'recep@perm.com', roleId: reception.id });
  assert.equal(inv.status, 200);
  assert.match(inv.data.link, /#convite\//);
  const token = inv.data.link.split('#convite/')[1];
  const info = await client(S.base).get('/api/auth/invite?token=' + token);
  assert.equal(info.data.company, 'Perm Ltda');
  assert.equal(info.data.hasAccount, false);

  const r = client(S.base);
  const wrong = await signup(r, 'Rita', 'outra@perm.com', null, { invite: token });
  assert.equal(wrong.status, 400, 'convite só vale para o e-mail convidado');
  const ok = await signup(r, 'Rita', 'recep@perm.com', null, { invite: token });
  assert.equal(ok.status, 200);
  assert.equal((await signup(client(S.base), 'R2', 'recep2@perm.com', null, { invite: token })).status, 400, 'convite de uso único');

  const boot = await r.get('/bootstrap');
  assert.equal(boot.data.role.key, 'reception');
  assert.equal((await r.get('/team')).status, 403);
  assert.equal((await r.post('/tasks', { title: 'não pode' })).status, 403);
  assert.equal((await r.post('/customers', { name: 'Cliente da recepção' })).status, 200);
  assert.equal((await r.put('/company', { name: 'hack' })).status, 403);
  assert.equal((await r.post('/modules/tasks/toggle', { enabled: false })).status, 403);

  // Tarefa da dona: invisível para a recepção; tarefa atribuída à recepção: visível e concluível
  const members = await owner.get('/members');
  const ritaId = members.data.find(m => m.name === 'Rita').id;
  const t1 = await owner.post('/tasks', { title: 'Só da dona' });
  const t2 = await owner.post('/tasks', { title: 'Para a Rita', assignee_user_id: ritaId, due_date: '2020-01-01' });
  assert.equal((await r.get('/tasks/' + t1.data.id)).status, 404);
  assert.equal((await r.get('/tasks/' + t2.data.id)).status, 200);
  assert.equal((await r.put('/tasks/' + t2.data.id, { title: 'edit' })).status, 403);
  assert.equal((await r.post(`/tasks/${t2.data.id}/complete`, { done: true })).status, 200);
  const list = await r.get('/tasks?filter=done');
  assert.deepEqual(list.data.rows.map(x => x.title), ['Para a Rita']);
  const notes = await r.get('/notifications');
  assert.ok(notes.data.some(n => n.kind === 'task_assigned'), 'notificação de tarefa atribuída');

  // Permissão individual: negar clientes para a Rita
  const m = (await owner.get('/team')).data.members.find(x => x.email === 'recep@perm.com');
  assert.equal((await owner.put('/members/' + m.id, { overrides: [{ permission_key: 'customers.manage', effect: 'deny' }] })).status, 200);
  assert.equal((await r.post('/customers', { name: 'bloqueado' })).status, 403);
  // Suspensão remove o acesso
  await owner.put('/members/' + m.id, { status: 'suspended' });
  assert.equal((await r.get('/customers')).status, 403);
  // Proprietária não pode se rebaixar nem ficar sem proprietário
  const me = (await owner.get('/team')).data.members.find(x => x.email === 'dona@perm.com');
  assert.equal((await owner.put('/members/' + me.id, { status: 'suspended' })).status, 400);
});

test('módulos: dependências, desativação sem perda de dados e itens em desenvolvimento', async () => {
  const a = client(S.base);
  await signup(a, 'Mod', 'mod@m.com', 'Mod SA');
  const t = await a.post('/tasks', { title: 'Preservar' });
  let r = await a.post('/modules/tasks/toggle', { enabled: false });
  assert.equal(r.status, 409, 'Meu Dia depende de Tarefas');
  assert.ok(r.data.dependents.some(d => d.key === 'my_day'));
  assert.equal((await a.post('/modules/my_day/toggle', { enabled: false })).status, 200);
  assert.equal((await a.post('/modules/tasks/toggle', { enabled: false })).status, 200);
  assert.equal((await a.get('/tasks')).status, 403, 'rota do módulo bloqueada');
  assert.ok(!(await a.get('/bootstrap')).data.permissions.includes('tasks.view'));
  assert.equal((await a.get('/dashboard')).data.data.tasks, undefined, 'indicadores do módulo somem');
  r = await a.post('/modules/my_day/toggle', { enabled: true });
  assert.equal(r.status, 409);
  assert.deepEqual(r.data.missing.map(x => x.key), ['tasks']);
  assert.equal((await a.post('/modules/my_day/toggle', { enabled: true, withDependencies: true })).status, 200);
  assert.equal((await a.get('/tasks/' + t.data.id)).data.title, 'Preservar', 'dados preservados');
  assert.equal((await a.post('/modules/white_label/toggle', { enabled: true })).status, 402, 'módulo fora do plano');
  assert.equal((await a.post('/modules/dashboard/toggle', { enabled: false })).status, 400, 'núcleo sempre ativo');
  assert.equal((await a.put('/modules/customers/label', { label: 'Pacientes' })).status, 200);
  assert.equal((await a.get('/bootstrap')).data.labels.customers, 'Pacientes');
});

test('onboarding recomenda e ativa só módulos prontos do plano', async () => {
  const a = client(S.base);
  await signup(a, 'On', 'on@b.com', 'On Clínica');
  await a.post('/modules/my_day/toggle', { enabled: false });
  const rec = await a.post('/onboarding/recommend', { segment: 'fisioterapia', uses_scheduling: true, goals: ['organizar_financeiro'] });
  assert.equal(rec.data.theme, 'clinic-minimal');
  assert.ok(rec.data.modules.some(m => m.key === 'schedule' && m.inPlan === true), 'agenda recomendada e incluída no START (todas as profissões em todos os planos)');
  const done = await a.post('/onboarding/complete', { name: 'On Clínica Ltda', segment: 'fisioterapia', theme: 'clinic-minimal', colorMode: 'light', modules: ['my_day', 'finance'], goals: ['organizar_financeiro', 'invalido'] });
  assert.equal(done.status, 200);
  const b = (await a.get('/bootstrap')).data;
  assert.equal(b.company.onboarded, true);
  assert.equal(b.company.name, 'On Clínica Ltda');
  assert.equal(b.branding.presetKey, 'clinic-minimal');
  assert.equal(b.branding.colorMode, 'light');
  const active = b.modules.filter(m => m.active).map(m => m.key).sort();
  assert.deepEqual(active, ['dashboard', 'finance', 'inbox', 'my_day', 'reports', 'tasks'], 'Meu Dia trouxe Tarefas; Financeiro ativado (agora vem no Start); Clientes ficou desligado; Atendimento e Relatórios sempre ligados; Automações só a partir do Growth');
  assert.equal((await a.post('/onboarding/recommend', { segment: 'nao-existe' })).status, 400);
});

// Segundo servidor: o limite de cadastros por IP (10 por hora) já foi usado pelos testes acima
let S2;
test('temas: validação de cores, contraste, predefinidos e identidade', async () => {
  S2 = await startServer({ ALLOW_SIGNUP: '1' });
  const a = client(S2.base);
  await signup(a, 'Tema', 'tema@t.com', 'Tema Co');
  const base = { background: '#FFFFFF', foreground: '#111111', card: '#FFFFFF', sidebar: '#111111', primary: '#3167C6', secondary: '#EEEEEE', accent: '#3167C6' };
  assert.equal((await a.post('/themes', { name: 'Ruim', light: { ...base, foreground: '#EEEEEE' }, dark: base })).status, 400, 'contraste insuficiente');
  assert.equal((await a.post('/themes', { name: 'Ruim', light: { ...base, primary: 'red' }, dark: base })).status, 400, 'HEX inválido');
  const ok = await a.post('/themes', { name: 'Azul', light: base, dark: { ...base, background: '#101010', foreground: '#F5F5F5', card: '#1A1A1A' } });
  assert.equal(ok.status, 200);
  assert.equal((await a.put('/themes/preset:bout-original', { name: 'x', light: base, dark: base })).status, 400, 'predefinido é imutável');
  assert.equal((await a.put('/branding', { themeId: ok.data.id, colorMode: 'dark', displayName: 'Marca Azul' })).status, 200);
  assert.equal((await a.del('/themes/' + ok.data.id)).status, 409, 'tema em uso');
  const dup = await a.post(`/themes/${ok.data.id}/duplicate`);
  assert.equal(dup.data.name, 'Azul (cópia)');
  assert.equal((await a.put('/branding', { logo: 'data:text/html;base64,PHNjcmlwdD4=' })).status, 400);
  const evil = 'data:image/svg+xml;base64,' + Buffer.from('<svg onload="alert(1)"></svg>').toString('base64');
  assert.equal((await a.put('/branding', { logo: evil })).status, 400, 'SVG com script bloqueado');
  const png = 'data:image/png;base64,' + Buffer.from('fakepng').toString('base64');
  assert.equal((await a.put('/branding', { logo: png })).status, 200);
  // outra empresa continua com a identidade padrão
  const b = client(S2.base); await signup(b, 'Outro', 'outro@t.com', 'Outro Co');
  const bb = (await b.get('/bootstrap')).data.branding;
  assert.equal(bb.presetKey, 'bout-original');
  assert.equal(bb.logo, null);
  assert.equal((await b.put('/branding', { themeId: ok.data.id })).status, 404, 'tema de outra empresa');
  const rs = await a.post('/branding/reset');
  assert.equal(rs.data.presetKey, 'bout-original');
  assert.equal(rs.data.displayName, 'Marca Azul', 'restaurar padrão mantém o nome comercial');
});

test('MFA, senha, sessão e proteções', async () => {
  const S = S2;
  const a = client(S.base);
  await signup(a, 'Seg', 'seg@s.com', 'Seg Co');
  const setup = await a.post('/api/auth/mfa/setup');
  assert.equal((await a.post('/api/auth/mfa/enable', { code: '000000' })).status, 400);
  assert.equal((await a.post('/api/auth/mfa/enable', { code: totp.codeAt(setup.data.secret, Math.floor(Date.now() / 30000)) })).status, 200);
  await a.post('/api/auth/logout');
  assert.equal((await a.get('/bootstrap')).status, 401);
  const l = await a.post('/api/auth/login', { email: 'seg@s.com', password: 'SenhaSegura123' });
  assert.equal(l.data.mfa, true);
  assert.equal((await a.get('/bootstrap')).status, 401, 'sem sessão antes do código');
  assert.equal((await a.post('/api/auth/mfa', { ticket: l.data.ticket, code: '123456' })).status, 401);
  assert.equal((await a.post('/api/auth/mfa', { ticket: l.data.ticket, code: totp.codeAt(setup.data.secret, Math.floor(Date.now() / 30000)) })).status, 200);
  assert.equal((await a.get('/bootstrap')).status, 200);
  assert.equal((await a.post('/api/auth/login', { email: 'seg@s.com', password: 'errada' })).status, 401);
  assert.equal((await a.post('/api/auth/password', { current: 'errada', next: 'NovaSenha123' })).status, 401);
  assert.equal((await a.post('/api/auth/password', { current: 'SenhaSegura123', next: 'NovaSenha123' })).status, 200);
  // origem estranha e content-type errado
  assert.equal((await a.raw('POST', '/customers', { name: 'x' }, { origin: 'https://site-malicioso.com' })).status, 403);
  const form = await fetch(S.base + '/api/v1/customers', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'name=x' });
  assert.equal(form.status, 415);
  // recuperação de senha sem provedor de e-mail: resposta honesta
  assert.equal((await client(S.base).post('/api/auth/forgot', { email: 'seg@s.com' })).status, 503);
  // arquivos internos não são servidos
  for (const p of ['/server.js', '/package.json', '/js/package.json', '/../server.js', '/db/migrations/001_core.sql']) assert.equal((await fetch(S.base + p)).status, 404, p);
  const html = await fetch(S.base + '/');
  assert.match(html.headers.get('content-security-policy'), /default-src 'self'/);
});

test('limite de tentativas de login', async () => {
  const c = client(S2.base);
  let last;
  for (let i = 0; i < 10; i++) last = await c.post('/api/auth/login', { email: 'ninguem@x.com', password: 'errada' + i });
  assert.equal(last.status, 429);
});

/* ===================================================================== */
test('primeiro acesso sem APP_KEY, com captcha; cadastro fecha após o primeiro usuário', async () => {
  const s = await startServer({ APP_KEY: 'chave-super-secreta', CAPTCHA: '', ALLOW_SIGNUP: '0' });
  try {
    const me = await client(s.base).get('/api/auth/me');
    assert.equal(me.data.firstAccess, true);
    assert.equal(me.data.captcha, true);
    assert.equal((await signup(client(s.base), 'X', 'x@x.com', 'X')).status, 400, 'sem captcha não cadastra');
    const c = await client(s.base).get('/api/auth/captcha');
    assert.equal(c.status, 200);
    assert.match(c.data.image, /^data:image\/svg\+xml;base64,/);
    const svg = Buffer.from(c.data.image.split(',')[1], 'base64').toString();
    const chars = [...svg.matchAll(/>([^<])<\/text>/g)].map(m => m[1]).join('');
    const [, a, o, b] = /^(\d+)([+-])(\d+)=\?$/.exec(chars);
    const answer = o === '+' ? +a + +b : a - b;
    assert.equal((await signup(client(s.base), 'X', 'x@x.com', 'X', { captchaToken: c.data.token, captchaAnswer: String(answer + 1) })).status, 400, 'resposta errada');
    assert.equal((await signup(client(s.base), 'X', 'x@x.com', 'X', { captchaToken: c.data.token, captchaAnswer: String(answer) })).status, 400, 'desafio é de uso único');
    const c2 = await client(s.base).get('/api/auth/captcha');
    const chars2 = [...Buffer.from(c2.data.image.split(',')[1], 'base64').toString().matchAll(/>([^<])<\/text>/g)].map(m => m[1]).join('');
    const [, a2, o2, b2] = /^(\d+)([+-])(\d+)=\?$/.exec(chars2);
    const ok = await signup(client(s.base), 'Dono', 'dono@x.com', 'X', { captchaToken: c2.data.token, captchaAnswer: String(o2 === '+' ? +a2 + +b2 : a2 - b2), key: undefined });
    assert.equal(ok.status, 200, 'primeiro acesso não pede APP_KEY');
    assert.equal((await signup(client(s.base), 'Y', 'y@x.com', 'Y')).status, 403, 'cadastro público fechado');
  } finally { s.stop(); }
});

test('migração das contas do BOUT Gestão v7 e acesso às integrações herdadas', async () => {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync('senha-antiga-123', salt, 64).toString('hex');
  const s = await startServer({ APP_KEY: 'k' }, dir => fs.writeFileSync(path.join(dir, 'db.json'), JSON.stringify({
    users: [{ nome: 'João', email: 'joao@bout.com', salt, hash, papel: 'dono', t: Date.now() }, { nome: 'Equipe', email: 'eq@bout.com', salt, hash, papel: 'equipe', t: Date.now() }],
    acc: {}, orders: { 'ml:1': { ext: 'ml:1', ch: 'ml', id: '1', total: 10, upd: Date.now() } }, states: {}, log: [], sessions: {} })));
  try {
    assert.match(s.log(), /2 conta\(s\) do BOUT Gestão v7 migrada/);
    const j = client(s.base);
    const l = await j.post('/api/auth/login', { email: 'joao@bout.com', password: 'senha-antiga-123' });
    assert.equal(l.status, 200, 'senha antiga continua valendo');
    assert.equal(l.data.user.platformAdmin, true);
    const b = (await j.get('/bootstrap')).data;
    assert.equal(b.role.key, 'owner');
    assert.equal((await j.get('/api/orders')).status, 200, 'pedidos das integrações preservados');
    const e = client(s.base);
    await e.post('/api/auth/login', { email: 'eq@bout.com', password: 'senha-antiga-123' });
    assert.equal((await e.get('/bootstrap')).data.role.key, 'admin');
    assert.equal((await e.get('/api/orders')).status, 401, 'integrações herdadas só para o administrador da plataforma');
  } finally { s.stop(); }
});

test('Painel BOUT arquiva e restaura empresa; troca de e-mail da conta', async () => {
  const s = await startServer({ ALLOW_SIGNUP: '1' });
  try {
    const adm = client(s.base);
    await signup(adm, 'Admin', 'admin@plat.com', 'Plataforma');
    const other = client(s.base);
    await signup(other, 'Cliente', 'cli@x.com', 'Empresa Teste');
    const ov = (await adm.get('/admin/overview')).data;
    const target = ov.companies.find(c => c.name === 'Empresa Teste');
    assert.equal((await other.get('/admin/overview')).status, 403, 'só admin da plataforma');
    assert.equal((await adm.post(`/admin/companies/${target.id}/archive`, {})).status, 400, 'exige confirmação');
    assert.equal((await adm.post(`/admin/companies/${target.id}/archive`, { confirm: true })).status, 200);
    const ov2 = (await adm.get('/admin/overview')).data;
    assert.ok(!ov2.companies.some(c => c.id === target.id), 'sai da lista e dos números');
    assert.ok(ov2.archived.some(c => c.id === target.id), 'aparece em arquivadas');
    assert.equal(ov2.metrics.companies, 1);
    assert.equal((await other.get('/api/auth/me')).data.companies.length, 0, 'membro perde o acesso');
    assert.equal((await adm.post(`/admin/companies/${target.id}/archive`, { restore: true })).status, 200);
    assert.equal((await other.get('/api/auth/me')).data.companies.length, 1, 'restaurada, sem perder dados');

    // e-mail
    assert.equal((await adm.post('/api/auth/email', { email: 'novo@plat.com', password: 'errada' })).status, 401);
    assert.equal((await adm.post('/api/auth/email', { email: 'cli@x.com', password: 'SenhaSegura123' })).status, 409, 'e-mail de outra conta');
    const ok = await adm.post('/api/auth/email', { email: 'Novo@Plat.com', password: 'SenhaSegura123' });
    assert.equal(ok.status, 200);
    assert.equal(ok.data.email, 'novo@plat.com');
    const relog = await client(s.base).post('/api/auth/login', { email: 'novo@plat.com', password: 'SenhaSegura123' });
    assert.equal(relog.status, 200, 'entra com o novo e-mail');
  } finally { s.stop(); }
});
