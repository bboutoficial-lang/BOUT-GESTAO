'use strict';
// BOUT Academy: vídeo enviado direto na aula (em partes, retomável, limite de tamanho, só quem tem acesso assiste,
// avanço/retrocesso por Range, isolamento entre empresas) e cursos-guia "como usar o BOUT" por profissão.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let S, admin, own, staff, other, IC, VID;
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });
const VIDEO = Buffer.concat([Buffer.from('fictício-mp4-'), Buffer.alloc(9 * 1024 * 1024 + 123, 7)]);   // ~9 MB = 3 partes
const chunk = (c, base, id, offset, buf, headers = {}) => fetch(`${S.base}/api/v1${base}/videos/${id}/chunk?offset=${offset}`, { method: 'PUT', headers: { cookie: c.cookie(), 'content-type': 'application/octet-stream', 'x-bout-upload': '1', ...headers }, body: buf }).then(async r => ({ status: r.status, data: await r.json() }));
const stream = (c, id, range) => fetch(`${S.base}/api/v1/academy/videos/${id}/stream`, { headers: { cookie: c.cookie(), ...(range ? { range } : {}) } });

before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'start', ACADEMY_VIDEO_MAX_MB: '20' });
  admin = client(S.base); await signup(admin, 'Equipe BOUT', 'bout@av.com', 'BOUT');
  own = client(S.base); await signup(own, 'Dona', 'dona@av.com', 'Barbearia AV (fictícia)');
  assert.equal((await own.post('/onboarding/complete', { name: 'Barbearia AV (fictícia)', segment: 'barbearia', team_mode: 'team', theme: 'bout-original', colorMode: 'auto', modules: ['academy'] })).status, 200);
  assert.equal((await own.post('/modules/academy/toggle', { enabled: true, withDependencies: true })).status, 200);
  const roles = (await own.get('/team')).data.roles, inv = await own.post('/invites', { email: 'func@av.com', roleId: roles.find(r => r.key === 'reception').id });
  staff = client(S.base); await signup(staff, 'Funcionário', 'func@av.com', null, { invite: inv.data.link.split('#convite/')[1] });
  other = client(S.base); await signup(other, 'Outro', 'outro@av.com', 'Outra AV'); await other.post('/modules/academy/toggle', { enabled: true, withDependencies: true });
});
after(() => S && S.stop());

test('cursos-guia por profissão: o da empresa e o geral em destaque, os outros na categoria', async () => {
  const A = (await own.get('/academy')).data, guides = A.courses.filter(c => c.guide);
  assert.equal(guides.length, 10, 'geral + 9 profissões'); assert.ok(guides.every(g => g.category === 'sistema' && !g.locked && g.lessons >= 4));
  assert.equal(A.profile, 'barbearia');
  assert.equal(A.courses[0].title, 'BOUT para Barbeiros', 'o do perfil vem primeiro'); assert.equal(A.courses[0].for_profile, true);
  assert.equal(A.courses.find(c => c.title === 'Primeiros passos no BOUT Business').for_profile, true);
  assert.equal(A.courses.find(c => c.title === 'BOUT para Dentistas').other_profile, true);
  const d = (await own.get('/academy/courses/' + A.courses[0].id)).data;
  assert.match(d.lessons[0].body, /Fila de hoje/); assert.equal(A.categories.sistema, 'Como usar o BOUT');
  assert.equal((await admin.get('/admin/academy/courses')).data.courses.filter(c => c.guide_key).length, 10, 'equipe BOUT vê e pode enviar os vídeos dos guias');
});

test('envio de vídeo em partes, retomável, e aula com o vídeo enviado', async () => {
  const base = '/academy/edit';
  IC = (await own.post(base + '/courses', { title: 'Padrão de atendimento (fictício)' })).data.id;
  assert.equal((await staff.post(base + '/videos', { name: 'x.mp4', mime: 'video/mp4', size: 100 })).status, 403, 'recepção não envia');
  assert.equal((await own.post(base + '/videos', { name: 'x.exe', mime: 'application/x-msdownload', size: 100 })).status, 400);
  assert.equal((await own.post(base + '/videos', { name: 'grande.mp4', mime: 'video/mp4', size: 21 * 1024 * 1024 })).status, 413, 'limite de tamanho');
  const st = (await own.get(base + '/storage')).data; assert.equal(st.max_label, '20 MB'); assert.ok(st.free > 0);
  const v = (await own.post(base + '/videos', { name: 'Boas-vindas (fictício).mp4', mime: 'video/mp4', size: VIDEO.length })).data; VID = v.id;
  // sem o cabeçalho do app o servidor recusa corpo binário
  const bad = await fetch(`${S.base}/api/v1${base}/videos/${VID}/chunk?offset=0`, { method: 'PUT', headers: { cookie: own.cookie(), 'content-type': 'application/octet-stream' }, body: VIDEO.subarray(0, 10) });
  assert.equal(bad.status, 415);
  let r = await chunk(own, base, VID, 0, VIDEO.subarray(0, v.chunk)); assert.equal(r.data.received, v.chunk);
  // a conexão caiu e o app reenviou a mesma parte: o servidor avisa onde parou
  r = await chunk(own, base, VID, 0, VIDEO.subarray(0, v.chunk)); assert.equal(r.status, 409); assert.equal(r.data.received, v.chunk);
  assert.equal((await own.get(`${base}/videos/${VID}`)).data.received, v.chunk, 'retomar de onde parou');
  assert.equal((await own.post(`${base}/courses/${IC}/lessons`, { title: 'Aula 1', video_id: VID })).status, 409, 'envio ainda não terminou');
  for (let at = v.chunk; at < VIDEO.length; at += v.chunk) r = await chunk(own, base, VID, at, VIDEO.subarray(at, at + v.chunk));
  assert.equal(r.data.status, 'ready');
  assert.equal((await own.post(`${base}/courses/${IC}/lessons`, { title: 'Boas-vindas', video_id: VID, duration_min: 3 })).status, 200);
  assert.equal((await own.put(`${base}/courses/${IC}`, { status: 'published' })).status, 200);
  const d = (await staff.get('/academy/courses/' + IC)).data; assert.equal(d.lessons[0].video, `/api/v1/academy/videos/${VID}/stream`);
});

test('assistir: arquivo íntegro, avanço por Range, só quem tem acesso', async () => {
  let r = await stream(staff, VID); assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'video/mp4');
  const all = Buffer.from(await r.arrayBuffer()); assert.equal(all.length, VIDEO.length); assert.ok(all.equals(VIDEO), 'arquivo íntegro');
  r = await stream(staff, VID, 'bytes=5-14'); assert.equal(r.status, 206); assert.equal(r.headers.get('content-range'), `bytes 5-14/${VIDEO.length}`);
  assert.ok(Buffer.from(await r.arrayBuffer()).equals(VIDEO.subarray(5, 15)));
  assert.equal((await stream(other, VID)).status, 404, 'outra empresa não assiste');
  assert.equal((await chunk(other, '/academy/edit', VID, 0, Buffer.from('x'))).status, 404, 'outra empresa não envia no vídeo');
  // vídeo da BOUT na aula de um guia: todos os clientes assistem
  const g = (await admin.get('/admin/academy/courses')).data.courses.find(c => c.guide_key === 'guia-barbeiro'), gl = (await admin.get(`/admin/academy/courses/${g.id}`)).data.lessons[0];
  const bv = (await admin.post('/admin/academy/videos', { name: 'Fila de hoje.mp4', mime: 'video/mp4', size: 20 })).data;
  assert.equal((await chunk(admin, '/admin/academy', bv.id, 0, Buffer.alloc(20, 1))).data.status, 'ready');
  assert.equal((await admin.put(`/admin/academy/lessons/${gl.id}`, { title: gl.title, body: gl.body, video_id: bv.id, duration_min: 4 })).status, 200);
  assert.equal((await own.put(`/admin/academy/lessons/${gl.id}`, { title: 'x', body: 'y' })).status, 403);
  assert.equal((await stream(other, bv.id)).status, 200, 'vídeo do guia para qualquer cliente');
  assert.equal((await own.post('/academy/edit/courses/' + IC + '/lessons', { title: 'Aula com vídeo da BOUT', video_id: bv.id })).status, 400, 'empresa não usa vídeo de outro dono');
});

test('aula em vídeo de cada área: equipe BOUT envia, todos que abrem a área assistem', async () => {
  const av = (await admin.post('/admin/academy/videos', { name: 'Financeiro.mp4', mime: 'video/mp4', size: 30 })).data;
  assert.equal((await admin.put('/admin/academy/area-videos/financeiro', { video_id: av.id, title: 'Como usar o Financeiro' })).status, 409, 'envio não terminou');
  await chunk(admin, '/admin/academy', av.id, 0, Buffer.alloc(30, 2));
  assert.equal((await own.put('/admin/academy/area-videos/financeiro', { video_id: av.id, title: 'x' })).status, 403, 'só a equipe BOUT');
  assert.equal((await admin.put('/admin/academy/area-videos/../x', { video_id: av.id, title: 'x' })).status === 200, false);
  assert.equal((await admin.put('/admin/academy/area-videos/financeiro', { video_id: VID, title: 'Vídeo de empresa' })).status, 400, 'só vídeo da BOUT');
  assert.equal((await admin.put('/admin/academy/area-videos/financeiro', { video_id: av.id, title: 'Como usar o Financeiro', duration_min: 6 })).status, 200);
  const B = (await staff.get('/bootstrap')).data; assert.equal(B.areaVideos.financeiro.title, 'Como usar o Financeiro'); assert.equal(B.areaVideos.financeiro.duration_min, 6);
  // quem não tem a BOUT Academy também assiste a aula da área (é ajuda de uso)
  assert.equal((await stream(other, av.id)).status, 200);
  assert.equal((await admin.put('/admin/academy/area-videos/financeiro', { video_id: null })).status, 200);
  assert.equal((await staff.get('/bootstrap')).data.areaVideos.financeiro, undefined, 'tirado da área');
  assert.equal((await stream(other, av.id)).status, 404, 'sem área e sem aula, cliente não abre');
});
