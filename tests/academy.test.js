'use strict';
// BOUT Academy: catálogo BOUT por plano, treinamento interno, aulas com vídeo (só YouTube/Vimeo), publicar,
// progresso, histórico, favoritos, avaliações, materiais, trilhas, equipe, permissões e isolamento.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let S, admin, own, staff, other, BC, BC2, IC, L1, L2;
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });

before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'start' });
  admin = client(S.base); await signup(admin, 'Equipe BOUT', 'bout@ad.com', 'BOUT');
  own = client(S.base); await signup(own, 'Dona', 'dona@ad.com', 'Empresa AD');
  assert.equal((await own.post('/modules/academy/toggle', { enabled: true, withDependencies: true })).status, 200);
  const roles = (await own.get('/team')).data.roles, inv = await own.post('/invites', { email: 'func@ad.com', roleId: roles.find(r => r.key === 'reception').id });
  staff = client(S.base); await signup(staff, 'Funcionária', 'func@ad.com', null, { invite: inv.data.link.split('#convite/')[1] });
  other = client(S.base); await signup(other, 'Outro', 'outro@ad.com', 'Outra AD'); await other.post('/modules/academy/toggle', { enabled: true, withDependencies: true });
});
after(() => S && S.stop());

test('equipe BOUT cria cursos; catálogo respeita publicação e plano', async () => {
  assert.equal((await own.post('/admin/academy/courses', { title: 'Vendas', category: 'vendas' })).status, 403);
  BC = (await admin.post('/admin/academy/courses', { title: 'Vendas consultivas', category: 'vendas', min_plan: 'start', description: 'Do primeiro contato ao fechamento' })).data.id;
  BC2 = (await admin.post('/admin/academy/courses', { title: 'Finanças avançadas', category: 'financas', min_plan: 'growth' })).data.id;
  assert.equal((await admin.post(`/admin/academy/courses/${BC}/lessons`, { title: 'Aula 1', video_url: 'https://evil.com/v.mp4' })).status, 400, 'só YouTube/Vimeo');
  assert.equal((await admin.put(`/admin/academy/courses/${BC}`, { status: 'published' })).status, 400, 'sem aulas');
  L1 = (await admin.post(`/admin/academy/courses/${BC}/lessons`, { title: 'Prospecção', video_url: 'https://youtu.be/dQw4w9WgXcQ', duration_min: 12 })).data.id;
  L2 = (await admin.post(`/admin/academy/courses/${BC}/lessons`, { title: 'Fechamento', body: 'Texto da aula sobre fechamento.' })).data.id;
  await admin.post(`/admin/academy/courses/${BC2}/lessons`, { title: 'DRE', video_url: 'https://vimeo.com/123456789' });
  assert.equal((await own.get('/academy')).data.courses.filter(c => !c.guide).length, 0, 'rascunhos não aparecem');
  await admin.put(`/admin/academy/courses/${BC}`, { status: 'published' }); await admin.put(`/admin/academy/courses/${BC2}`, { status: 'published' });
  const A = (await own.get('/academy')).data; assert.equal(A.courses.filter(c => !c.guide).length, 2);
  const locked = A.courses.find(c => c.id === BC2); assert.equal(locked.locked, true, 'plano START não acessa curso GROWTH');
  const d2 = (await own.get('/academy/courses/' + BC2)).data; assert.ok(!d2.lessons[0].embed_url, 'conteúdo bloqueado não vai para a tela');
  const d = (await own.get('/academy/courses/' + BC)).data; assert.match(d.lessons[0].embed_url, /youtube-nocookie\.com\/embed\/dQw4w9WgXcQ/);
  // Curso novo publicado: todos com plano ativo e o Academy ligado são avisados (uma vez); plano menor vê qual plano libera
  const N = (await own.get('/notifications')).data, N2 = (await staff.get('/notifications')).data;
  assert.equal(N.filter(n => n.title === 'Curso novo no Academy: Vendas consultivas').length, 1);
  assert.ok(N2.some(n => n.title === 'Curso novo no Academy: Vendas consultivas'), 'equipe da empresa também');
  assert.match(N.find(n => n.title === 'Curso novo no Academy: Finanças avançadas').body, /Disponível a partir do plano BOUT GROWTH/);
  await admin.put(`/admin/academy/courses/${BC}`, { status: 'draft' }); await admin.put(`/admin/academy/courses/${BC}`, { status: 'published' });
  assert.equal((await own.get('/notifications')).data.filter(n => n.title === 'Curso novo no Academy: Vendas consultivas').length, 1, 'republicar não avisa de novo');
});

test('progresso, histórico, favoritos, avaliação e materiais', async () => {
  assert.equal((await staff.post(`/academy/courses/${BC}/review`, { rating: 5 })).status, 409, 'precisa fazer uma aula');
  assert.equal((await staff.post(`/academy/lessons/${L1}/complete`, {})).status, 200);
  assert.equal((await staff.get('/academy/courses/' + BC)).data.course.pct, 50);
  assert.equal((await staff.post(`/academy/lessons/${L2}/complete`, {})).status, 200);
  const h = (await staff.get('/academy/history')).data.rows; assert.equal(h.length, 1); assert.ok(h[0].completed_at);
  assert.equal((await staff.post(`/academy/courses/${BC}/favorite`, { on: true })).status, 200);
  assert.equal((await staff.get('/academy')).data.courses.find(c => c.id === BC).fav, true);
  assert.equal((await staff.post(`/academy/courses/${BC}/review`, { rating: 6 })).status, 400);
  assert.equal((await staff.post(`/academy/courses/${BC}/review`, { rating: 5, comment: 'Excelente' })).status, 200);
  assert.equal((await own.get('/academy')).data.courses.find(c => c.id === BC).rating, 5);
  const mt = await admin.post(`/admin/academy/courses/${BC}/materials`, { name: 'roteiro.pdf', mime: 'application/pdf', data: Buffer.from('%PDF roteiro').toString('base64') }); assert.equal(mt.status, 200);
  assert.match(Buffer.from((await staff.get('/academy/materials/' + mt.data.id)).data.data, 'base64').toString(), /roteiro/);
  assert.equal((await staff.post(`/academy/lessons/${L2}/complete`, { done: false })).status, 200);
  assert.equal((await staff.get('/academy/history')).data.rows[0].completed_at, null, 'desmarcar reabre');
  assert.equal((await staff.get('/academy/team')).status, 403);
  assert.equal((await own.get('/academy/team')).data.rows.length, 1);
});

test('treinamento interno só da empresa; trilhas; isolamento', async () => {
  assert.equal((await staff.post('/academy/edit/courses', { title: 'Atendimento' })).status, 403);
  IC = (await own.post('/academy/edit/courses', { title: 'Padrão de atendimento' })).data.id;
  await own.post(`/academy/edit/courses/${IC}/lessons`, { title: 'Boas-vindas', body: 'Como receber o cliente.' });
  assert.equal((await staff.get('/academy')).data.courses.some(c => c.id === IC), false, 'rascunho interno só para quem edita');
  await own.put(`/academy/edit/courses/${IC}`, { status: 'published' });
  assert.equal((await staff.get('/academy')).data.courses.find(c => c.id === IC).category, 'interno');
  assert.equal((await other.get('/academy')).data.courses.some(c => c.id === IC), false, 'outra empresa não vê');
  assert.equal((await other.get('/academy/courses/' + IC)).status, 404);
  assert.equal((await own.post('/academy/edit/tracks', { title: 'Integração', courses: [BC] })).status, 404, 'trilha interna só com cursos da empresa');
  const tr = await own.post('/academy/edit/tracks', { title: 'Integração de novos', courses: [IC], status: 'published' }); assert.equal(tr.status, 200);
  assert.equal((await staff.get('/academy')).data.tracks.length, 1);
  assert.equal((await own.put(`/academy/edit/courses/${BC}`, { archive: true })).status, 404, 'empresa não mexe em curso da BOUT');
});
