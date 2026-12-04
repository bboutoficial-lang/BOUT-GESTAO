'use strict';
// BOUT Marketing: agenda individual (cada responsável vê a sua), foto e vídeo da publicação (envio em partes,
// arquivo conferido, link público com código aleatório) e publicação automática no Instagram pelo agendador, no
// horário marcado: vídeo processando, publicado com link, erro de permissão com aviso e "Tentar de novo".
// A API do Instagram é um servidor falso local. Dados fictícios só aqui.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { startServer, client } = require('./helpers');

const APP_SECRET = 'mksecret' + 'f'.repeat(24), IG_ID = '17841400000000077', TOKEN = 'IGMK' + 'x'.repeat(40);
const G = { created: [], published: [], status: {}, deny: true, n: 0 };
let S, GS, own, gestor, other, GID, REEL, FOTO, LATER;
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });
const local = min => new Date(Date.now() - 3 * 36e5 + min * 6e4).toISOString().slice(0, 16);
const listen = h => new Promise(res => { const s = http.createServer(h); s.listen(0, () => res(s)); s.unref(); });
const bodyOf = req => new Promise(r => { let b = ''; req.on('data', c => { b += c; }); req.on('end', () => r(b)); });
async function graph(req, r) {
  const raw = await bodyOf(req), u = new URL(req.url, 'http://x'), json = (o, code = 200) => { r.writeHead(code, { 'content-type': 'application/json' }); r.end(JSON.stringify(o)); };
  if (u.pathname === '/v21.0/oauth/access_token') return json({ access_token: TOKEN, token_type: 'bearer' });
  if (req.headers.authorization !== 'Bearer ' + TOKEN) return json({ error: { message: 'Invalid OAuth access token' } }, 401);
  if (u.pathname === '/v21.0/me/assigned_instagram_accounts') return json({ data: [{ id: IG_ID, username: 'agencia.mk' }] });
  if (u.pathname === `/v21.0/${IG_ID}/subscribed_apps`) return json({ success: true });
  if (u.pathname === `/v21.0/${IG_ID}/media` && req.method === 'POST') {
    const b = JSON.parse(raw || '{}');
    if (b.image_url && G.deny) return json({ error: { message: '(#10) Application does not have permission for this action', code: 10 } }, 403);
    const id = String(5000 + ++G.n); G.created.push({ id, ...b }); G.status[id] = b.video_url ? ['IN_PROGRESS', 'FINISHED'] : ['FINISHED']; return json({ id });
  }
  if (u.pathname === `/v21.0/${IG_ID}/media_publish` && req.method === 'POST') { const b = JSON.parse(raw); G.published.push(b.creation_id); return json({ id: '9' + b.creation_id }); }
  const m = /^\/v21\.0\/(\d+)$/.exec(u.pathname);
  if (m && u.searchParams.get('fields') === 'status_code') { const q = G.status[m[1]] || ['ERROR']; return json({ status_code: q.length > 1 ? q.shift() : q[0] }); }
  if (m && u.searchParams.get('fields') === 'permalink') return json({ permalink: `https://www.instagram.com/reel/${m[1]}/` });
  json({ error: { message: 'not found' } }, 404);
}
// envio em partes, como a tela faz
async function upload(c, postId, mime, buf, name) {
  const v = await c.post(`/marketing/posts/${postId}/media`, { name, mime, size: buf.length }); if (v.status !== 200) return v;
  let at = 0;
  while (at < buf.length) {
    const r = await fetch(`${S.base}/api/v1/marketing/media/${v.data.id}/chunk?offset=${at}`, { method: 'PUT', headers: { connection: 'close', cookie: c.cookie(), 'content-type': 'application/octet-stream', 'x-bout-upload': '1' }, body: buf.subarray(at, at + v.data.chunk) });
    const j = await r.json(); if (!r.ok) return { status: r.status, data: j };
    at = j.received;
  }
  return { status: 200, data: { id: v.data.id } };
}
const VIDEO = (() => { const b = Buffer.alloc(4 * 1048576 + 1000, 7); b.write('ftypisom', 4, 'latin1'); return b; })();
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2000, 1)]);
async function waitFor(fn, ms = 15000) { const t = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) throw new Error('tempo esgotado'); await new Promise(r => setTimeout(r, 150)); } }
async function approve(id) { for (const s of ['draft', 'review', 'approved']) assert.equal((await own.post(`/marketing/posts/${id}/status`, { status: s })).status, 200, s); }

before(async () => {
  GS = await listen(graph); const url = `http://localhost:${GS.address().port}`;
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth', META_APP_ID: '123456', META_APP_SECRET: APP_SECRET, IG_CONFIG_ID: '777888', IG_GRAPH_URL: url, IG_AUTHORIZE_URL: url + '/dialog/oauth',
    JOBS_ENABLED: '1', MKT_PUBLISH_MS: '300', AGENT_CATCHUP_FIRST_MS: '600000', AGENT_CATCHUP_MS: '600000' });
  own = client(S.base); await signup(own, 'Dona Agência', 'dona@mkag.com', 'Agência MK (fictícia)');
  for (const k of ['marketing']) assert.equal((await own.post(`/modules/${k}/toggle`, { enabled: true, withDependencies: true })).status, 200, k);
  const roles = (await own.get('/team')).data.roles, inv = await own.post('/invites', { email: 'trafego@mkag.com', roleId: roles.find(r => r.key === 'marketing').id });
  gestor = client(S.base); await signup(gestor, 'Gestor de Tráfego', 'trafego@mkag.com', null, { invite: inv.data.link.split('#convite/')[1] });
  GID = (await gestor.get('/marketing/setup')).data.me;
  other = client(S.base); await signup(other, 'Outra', 'outra@mkag.com', 'Outra MK (fictícia)');
  assert.equal((await other.post('/modules/marketing/toggle', { enabled: true, withDependencies: true })).status, 200);
  const st = new URL((await own.post('/inbox/instagram/connect', {})).data.url).searchParams.get('state');
  const cb = await fetch(`${S.base}/api/public/instagram/callback?code=CODE1&state=${st}`, { redirect: 'manual' });
  assert.match(cb.headers.get('location'), /[?&]ig=agencia\.mk/);
});
after(() => { S && S.stop(); GS && GS.close(); });

test('agenda individual: cada responsável vê a sua', async () => {
  const s = (await gestor.get('/marketing/setup')).data;
  assert.deepEqual(s.instagram, { connected: true, account: '@agencia.mk' }); assert.ok(s.auto_formats.includes('reels'));
  REEL = (await own.post('/marketing/posts', { title: 'Reels bastidores', channel: 'instagram', format: 'reels', planned_at: local(-1), assignee_user_id: GID, caption: 'Bastidores da agência', auto_publish: true })).data.id;
  FOTO = (await own.post('/marketing/posts', { title: 'Post depoimento', channel: 'instagram', format: 'post', planned_at: local(-1), assignee_user_id: GID, auto_publish: true })).data.id;
  LATER = (await gestor.post('/marketing/posts', { title: 'Reels semana que vem', channel: 'instagram', format: 'reels', planned_at: local(60 * 24 * 7), assignee_user_id: GID, auto_publish: true })).data.id;
  const mine = (await own.post('/marketing/posts', { title: 'Da dona', planned_at: local(120) })).data.id;
  const g = (await gestor.get('/marketing/posts?assignee=me')).data.rows.map(r => r.id);
  assert.ok(g.includes(REEL) && g.includes(FOTO) && g.includes(LATER)); assert.ok(!g.includes(mine), 'só as do gestor');
  assert.deepEqual((await own.get('/marketing/posts?assignee=' + GID)).data.rows.map(r => r.id).sort(), [REEL, FOTO, LATER].sort());
  assert.ok((await own.get('/marketing/posts?assignee=none')).data.rows.some(r => r.id === mine));
  const row = (await gestor.get('/marketing/posts?assignee=me')).data.rows.find(r => r.id === REEL);
  assert.equal(row.auto_publish, 1); assert.equal(row.media_count, 0);
});

test('Agendar sem o vídeo não deixa; sem Instagram conectado também não', async () => {
  await approve(REEL);
  const r = await gestor.post(`/marketing/posts/${REEL}/status`, { status: 'scheduled' });
  assert.equal(r.status, 400); assert.match(r.data.erro, /Anexe o vídeo/);
  const o = (await other.post('/marketing/posts', { title: 'Sem IG', channel: 'instagram', format: 'post', planned_at: local(30), auto_publish: true })).data.id;
  for (const s of ['draft', 'review', 'approved']) await other.post(`/marketing/posts/${o}/status`, { status: s });
  const x = await other.post(`/marketing/posts/${o}/status`, { status: 'scheduled' });
  assert.equal(x.status, 400); assert.match(x.data.erro, /Conecte o Instagram/);
  // sem publicar sozinho, agenda normal (lembrete na agenda)
  assert.equal((await other.put(`/marketing/posts/${o}`, { title: 'Sem IG', channel: 'instagram', format: 'post', planned_at: local(30), auto_publish: false })).status, 200);
  assert.equal((await other.post(`/marketing/posts/${o}/status`, { status: 'scheduled' })).status, 200);
});

test('vídeo: envio em partes, arquivo conferido, leitura com intervalo e isolamento', async () => {
  const bad = await upload(gestor, REEL, 'image/jpeg', Buffer.from('não é foto'), 'falsa.jpg');
  assert.equal(bad.status, 400); assert.match(bad.data.erro, /JPG válida/);
  assert.equal((await gestor.post(`/marketing/posts/${REEL}/media`, { name: 'x.webm', mime: 'video/webm', size: 10 })).status, 400);
  // parte fora de ordem devolve o que já chegou
  const v = (await gestor.post(`/marketing/posts/${REEL}/media`, { name: 'bastidores.mp4', mime: 'video/mp4', size: VIDEO.length })).data;
  const wrong = await fetch(`${S.base}/api/v1/marketing/media/${v.id}/chunk?offset=99`, { method: 'PUT', headers: { connection: 'close', cookie: gestor.cookie(), 'content-type': 'application/octet-stream', 'x-bout-upload': '1' }, body: VIDEO.subarray(0, 10) });
  assert.equal(wrong.status, 409); assert.equal((await wrong.json()).received, 0);
  assert.equal((await gestor.post(`/marketing/media/${v.id}/archive`, {})).status, 200);
  const up = await upload(gestor, REEL, 'video/mp4', VIDEO, 'bastidores.mp4'); assert.equal(up.status, 200, JSON.stringify(up.data));
  const list = (await gestor.get(`/marketing/posts/${REEL}/media`)).data.rows;
  assert.equal(list.length, 1); assert.equal(list[0].status, 'ready'); assert.equal(list[0].kind, 'video'); assert.equal(list[0].token, undefined, 'código do link não aparece');
  const f = await fetch(`${S.base}/api/v1/marketing/media/${up.data.id}/file`, { headers: { cookie: gestor.cookie(), range: 'bytes=0-11', connection: 'close' } });
  assert.equal(f.status, 206); assert.equal(Buffer.from(await f.arrayBuffer()).toString('latin1', 4, 8), 'ftyp');
  assert.notEqual((await other.get(`/marketing/media/${up.data.id}`)).status, 200, 'outra empresa não vê');
  assert.equal((await fetch(`${S.base}/api/public/midia/${'a'.repeat(48)}.mp4`)).status, 404);
});

test('agendador publica o Reels sozinho no horário (vídeo processando → publicado com link)', async () => {
  const r = await gestor.post(`/marketing/posts/${REEL}/status`, { status: 'scheduled' }); assert.equal(r.status, 200, JSON.stringify(r.data));
  const p = await waitFor(async () => { const x = (await gestor.get('/marketing/posts/' + REEL)).data; return x.status === 'published' && x; });
  assert.match(p.published_url, /^https:\/\/www\.instagram\.com\/reel\//);
  const c = G.created.find(x => x.media_type === 'REELS'); assert.ok(c); assert.equal(c.caption, 'Bastidores da agência'); assert.equal(c.share_to_feed, true);
  assert.ok(G.published.includes(c.id), 'publicou depois de terminar o processamento');
  // a Meta baixa o vídeo pelo link público
  const pub = await fetch(c.video_url); assert.equal(pub.status, 200); assert.equal(Number(pub.headers.get('content-length')), VIDEO.length);
  // o da semana que vem continua esperando
  assert.equal((await upload(gestor, LATER, 'video/mp4', VIDEO, 'semana.mp4')).status, 200);
  await approve(LATER); assert.equal((await gestor.post(`/marketing/posts/${LATER}/status`, { status: 'scheduled' })).status, 200);
  await new Promise(res => setTimeout(res, 1200));
  const l = (await gestor.get('/marketing/posts/' + LATER)).data; assert.equal(l.status, 'scheduled'); assert.equal(l.publish_state, null);
  // desagendar volta para aprovado
  assert.equal((await gestor.post(`/marketing/posts/${LATER}/status`, { status: 'approved' })).status, 200);
});

test('sem permissão de publicar: não finge; marca o motivo, avisa e "Tentar de novo" publica', async () => {
  assert.equal((await upload(gestor, FOTO, 'image/jpeg', JPG, 'depoimento.jpg')).status, 200);
  await approve(FOTO); assert.equal((await gestor.post(`/marketing/posts/${FOTO}/status`, { status: 'scheduled' })).status, 200);
  const p = await waitFor(async () => { const x = (await gestor.get('/marketing/posts/' + FOTO)).data; return x.publish_state === 'error' && x; });
  assert.equal(p.status, 'scheduled', 'continua agendada, não publicada'); assert.match(p.publish_error, /permissão de publicar/);
  const n = (await gestor.get('/notifications')).data; assert.ok(JSON.stringify(n).includes('não saiu no Instagram'), 'o responsável recebe o aviso');
  assert.equal((await gestor.get('/marketing/posts?assignee=me')).data.rows.find(r => r.id === FOTO).publish_state, 'error');
  G.deny = false;
  const t = await gestor.post(`/marketing/posts/${FOTO}/publish-retry`, {}); assert.equal(t.status, 200, JSON.stringify(t.data));
  assert.equal(t.data.status, 'published'); assert.match(t.data.published_url, /instagram\.com/);
  assert.equal((await gestor.put(`/marketing/posts/${FOTO}`, { title: 'x' })).status, 409, 'publicada não muda');
  assert.equal((await gestor.post(`/marketing/posts/${FOTO}/media`, { name: 'y.jpg', mime: 'image/jpeg', size: 10 })).status, 409);
});
