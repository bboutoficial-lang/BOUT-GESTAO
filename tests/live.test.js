'use strict';
// BOUT Live: agenda da equipe BOUT, aviso aos assinantes com plano, "ao vivo" só por início manual (com link
// real) e expiração, transmissão bloqueada por plano, gravação, histórico e permissões.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let S, admin, grow, start, LV;
const signup = (c, name, email, companyName) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true });
const later = h => new Date(Date.now() - 3 * 36e5 + h * 36e5).toISOString().slice(0, 16);

before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth' });
  admin = client(S.base); await signup(admin, 'Equipe BOUT', 'bout@lv.com', 'BOUT');
  grow = client(S.base); await signup(grow, 'Growth', 'g@lv.com', 'Empresa Growth');
  assert.equal((await grow.post('/modules/live/toggle', { enabled: true, withDependencies: true })).status, 200);
  start = client(S.base); await signup(start, 'Start', 's@lv.com', 'Empresa Start');
  await start.post('/modules/live/toggle', { enabled: true, withDependencies: true });
});
after(() => S && S.stop());

test('agendar, avisar, iniciar de verdade e encerrar', async () => {
  assert.equal((await grow.post('/admin/live', { title: 'Live', starts_at: later(2) })).status, 403);
  assert.equal((await admin.post('/admin/live', { title: 'Vendas no WhatsApp', starts_at: later(-1) })).status, 400, 'horário passado');
  assert.equal((await admin.post('/admin/live', { title: 'Vendas no WhatsApp', starts_at: later(2), stream_url: 'https://twitch.tv/x' })).status, 400, 'só YouTube/Vimeo');
  const r = await admin.post('/admin/live', { title: 'Vendas no WhatsApp', starts_at: later(2), host: 'Pedro', min_plan: 'growth' }); assert.equal(r.status, 200); LV = r.data.id;
  assert.ok(JSON.stringify((await grow.get('/notifications')).data).includes('Live agendada'), 'assinante avisado');
  const L = (await grow.get('/live')).data; assert.equal(L.upcoming.length, 1); assert.equal(L.live.length, 0);
  assert.equal((await admin.put('/admin/live/' + LV, { action: 'start' })).status, 400, 'sem link não inicia');
  assert.equal((await grow.get('/bootstrap')).data.liveNow, false, 'nada de ao vivo pelo horário');
  assert.equal((await admin.put('/admin/live/' + LV, { title: 'Vendas no WhatsApp', starts_at: later(2), host: 'Pedro', min_plan: 'growth', stream_url: 'https://www.youtube.com/live/abcdefghijk' })).status, 200);
  assert.equal((await admin.put('/admin/live/' + LV, { action: 'start' })).status, 200);
  assert.equal((await grow.get('/bootstrap')).data.liveNow, true);
  const tv = (await grow.get('/tv')).data; assert.equal(tv.live, true); assert.equal(tv.live_now.id, LV, 'BOUT TV mostra a live no ar');
  const lv = (await grow.get('/live/' + LV)).data; assert.equal(lv.status, 'live'); assert.match(lv.embed_url, /youtube-nocookie\.com\/embed\/abcdefghijk/);
  assert.equal((await grow.post(`/live/${LV}/watch`, {})).status, 200);
  assert.equal((await admin.put('/admin/live/' + LV, { recording_url: 'https://youtu.be/abcdefghijk' })).status, 409, 'gravação só depois');
  assert.equal((await admin.put('/admin/live/' + LV, { action: 'end' })).status, 200);
  assert.equal((await grow.get('/bootstrap')).data.liveNow, false);
});

test('plano menor fica bloqueado; gravação e histórico', async () => {
  const ent = (await admin.post('/admin/live', { title: 'Mentoria Enterprise', starts_at: later(3), min_plan: 'enterprise', stream_url: 'https://youtu.be/abcdefghijk' })).data.id;
  const nt = (await grow.get('/notifications')).data.find(n => n.title.includes('Mentoria Enterprise'));
  assert.ok(nt, 'plano ativo menor também é avisado'); assert.match(nt.body, /Disponível a partir do plano BOUT ENTERPRISE/);
  await admin.put('/admin/live/' + ent, { action: 'start' });
  const ls = (await grow.get('/live/' + ent)).data; assert.equal(ls.locked, true); assert.ok(!('embed_url' in ls), 'transmissão não vai para plano menor');
  assert.equal((await grow.get('/bootstrap')).data.liveNow, false, 'sem indicador para live bloqueada');
  assert.equal((await grow.post(`/live/${ent}/watch`, {})).status, 403);
  await admin.put('/admin/live/' + ent, { action: 'end' });
  // empresa sem o módulo ligado não acessa
  assert.equal((await start.post('/modules/live/toggle', { enabled: false })).status, 200);
  assert.equal((await start.get('/live')).status, 403);
  const st = await start.get('/tv'); assert.ok(st.status === 403 || st.data.live === false, 'BOUT TV sem lives quando o módulo está desligado');
  assert.equal((await admin.put('/admin/live/' + LV, { recording_url: 'https://vimeo.com/123456789' })).status, 200);
  const rec = (await grow.get('/live')).data.recordings.find(x => x.id === LV); assert.match(rec.recording_embed, /player\.vimeo\.com/);
  assert.equal((await grow.post(`/live/${LV}/watch`, {})).status, 200);
  const h = (await grow.get('/live-history')).data.rows; assert.deepEqual(h.map(x => x.kind).sort(), ['live', 'recording']);
});

test('lembretes: falta 1 hora e faltam 30 minutos, cada um uma vez só e só quando é verdade', async () => {
  const h1 = (await admin.post('/admin/live', { title: 'Live da uma hora', starts_at: later(55 / 60), stream_url: 'https://youtu.be/abcdefghijk' })).data.id;
  const m30 = (await admin.post('/admin/live', { title: 'Live da meia hora', starts_at: later(25 / 60), stream_url: 'https://youtu.be/abcdefghijk' })).data.id;
  const m45 = (await admin.post('/admin/live', { title: 'Live dos 45 minutos', starts_at: later(45 / 60), stream_url: 'https://youtu.be/abcdefghijk' })).data.id;
  assert.equal((await admin.post('/admin/jobs/live-reminders/run')).data.ok, true);
  await admin.post('/admin/jobs/live-reminders/run');
  const N = (await grow.get('/notifications')).data, has = t => N.filter(n => n.title === t).length;
  assert.equal(has('Falta 1 hora: Live da uma hora'), 1, '1 hora antes, uma vez');
  assert.equal(has('Faltam 30 minutos: Live da meia hora'), 1, '30 minutos antes, uma vez');
  assert.equal(N.filter(n => n.title.includes('Live dos 45 minutos') && /Falta/.test(n.title)).length, 0, 'aos 45 min não diz "1 hora" nem "30 minutos"');
  assert.match(N.find(n => n.title === 'Falta 1 hora: Live da uma hora').body, /A live começa às \d{2}:\d{2} \(horário de Brasília\)/);
  for (const id of [h1, m30, m45]) await admin.put('/admin/live/' + id, { action: 'cancel' });
});

test('cancelar e não editar live encerrada', async () => {
  const id = (await admin.post('/admin/live', { title: 'Gestão financeira', starts_at: later(30), stream_url: 'https://youtu.be/abcdefghijk' })).data.id;
  assert.equal((await admin.put('/admin/live/' + id, { action: 'cancel' })).status, 200);
  assert.equal((await grow.get('/live')).data.upcoming.length, 0);
  assert.equal((await admin.put('/admin/live/' + LV, { title: 'Outro', starts_at: later(5) })).status, 409);
});
