'use strict';
// Instagram Direct no Atendimento: login do Instagram (OAuth com "state" de uso único), token de longa duração
// guardado criptografado, webhook assinado, conversa com origem Instagram, resposta da equipe e do funcionário IA
// (respostas rápidas), eco do app do Instagram pausando a IA, isolamento entre empresas e a migration 046
// preservando conversas antigas. API do Instagram e Anthropic são servidores falsos locais.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { startServer, client } = require('./helpers');

const APP_SECRET = 'igsecret' + 'f'.repeat(24), IG_ID = '17841400000000001', LONG = 'IGLONG' + 'x'.repeat(40);
const G = { sent: [], subs: 0, codes: [] }, AI = { calls: [] };
let S, GS, AS, own, other;

function listen(handler) { return new Promise(res => { const s = http.createServer(handler); s.listen(0, () => res(s)); s.unref(); }); }
const body = req => new Promise(r => { let b = ''; req.on('data', c => { b += c; }); req.on('end', () => r(b)); });
async function ig(req, r) {
  const b = await body(req), u = new URL(req.url, 'http://x'), json = (o, code = 200) => { r.writeHead(code, { 'content-type': 'application/json' }); r.end(JSON.stringify(o)); };
  if (u.pathname === '/oauth/access_token' && req.method === 'POST') {
    const f = new URLSearchParams(b); G.codes.push(f.get('code'));
    if (f.get('client_secret') !== APP_SECRET || f.get('code') !== 'CODE1') return json({ error_type: 'OAuthException', code: 400, error_message: 'Invalid code' }, 400);
    return json({ data: [{ access_token: 'IGSHORT', user_id: IG_ID, permissions: 'instagram_business_basic' }] });
  }
  if (u.pathname === '/access_token') return u.searchParams.get('access_token') === 'IGSHORT' && u.searchParams.get('client_secret') === APP_SECRET ? json({ access_token: LONG, token_type: 'bearer', expires_in: 5184000 }) : json({ error: { message: 'bad' } }, 400);
  if (req.headers.authorization !== 'Bearer ' + LONG) return json({ error: { message: 'Invalid OAuth access token' } }, 401);
  if (u.pathname === '/v21.0/me') return json({ id: '999', user_id: IG_ID, username: 'studio.ig', account_type: 'BUSINESS', followers_count: 1200, media_count: 34 });
  if (u.pathname === '/v21.0/me/subscribed_apps' && req.method === 'POST') { G.subs++; return json({ success: true }); }
  if (u.pathname === '/v21.0/me/messages' && req.method === 'POST') { const m = JSON.parse(b); G.sent.push(m); return json({ recipient_id: m.recipient.id, message_id: 'igmid.OUT' + (G.n = (G.n || 0) + 1) }); }
  if (/^\/v21\.0\/\d+$/.test(u.pathname)) return json({ name: 'Ana Souza', username: 'ana.souza' });
  json({ error: { message: 'not found' } }, 404);
}
async function anthropic(req, r) {
  const b = JSON.parse(await body(req)); AI.calls.push(b);
  const json = o => { r.writeHead(200, { 'content-type': 'application/json' }); r.end(JSON.stringify(o)); };
  const usage = { input_tokens: 200, output_tokens: 30 };
  let i = b.messages.length - 1; while (i >= 0 && !(b.messages[i].role === 'user' && typeof b.messages[i].content === 'string')) i--;
  const text = i >= 0 ? b.messages[i].content : '', rounds = b.messages.slice(i + 1).filter(m => m.role === 'user').length;
  if (/menu/i.test(text) && rounds === 0) return json({ stop_reason: 'tool_use', usage, content: [{ type: 'tool_use', id: 'tu' + AI.calls.length, name: 'mostrar_opcoes', input: { pergunta: 'Como posso te ajudar?', opcoes: ['Agendar', 'Preços', 'Falar com alguém'] } }] });
  if (/longas/i.test(text) && rounds === 0) return json({ stop_reason: 'tool_use', usage, content: [{ type: 'tool_use', id: 'tu' + AI.calls.length, name: 'mostrar_opcoes', input: { pergunta: 'Qual horário?', opcoes: ['Sexta 04/12 às 08:30 com a Ana', 'Sexta 04/12 às 09:00 com a Ana'] } }] });
  json({ stop_reason: 'end_turn', usage, content: [{ type: 'text', text: rounds ? '' : 'Olá! Sou a Bia, da *Studio IG*.' }] });
}
const hook = async (payload, secret = APP_SECRET) => {
  const raw = JSON.stringify(payload);
  return fetch(S.base + '/api/public/instagram/webhook', { method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': 'sha256=' + crypto.createHmac('sha256', secret).update(raw).digest('hex') }, body: raw });
};
const dm = (from, mid, message) => ({ object: 'instagram', entry: [{ id: IG_ID, time: Date.now(), messaging: [{ sender: { id: from }, recipient: { id: IG_ID }, timestamp: Date.now(), message: { mid, ...message } }] }] });
async function waitFor(fn, ms = 10000) { const t = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) throw new Error('tempo esgotado'); await new Promise(r => setTimeout(r, 100)); } }
const convs = async () => (await own.get('/inbox/conversations?status=all')).data.rows.filter(c => c.origin === 'instagram');

// Banco "de antes": migrations até a 045 com um canal do WhatsApp, conversa, mensagem e modelo gravados
function oldDb(dir) {
  const db = new DatabaseSync(path.join(dir, 'bout-one.db')), mig = path.join(__dirname, '..', 'db', 'migrations');
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; CREATE TABLE schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
  for (const f of fs.readdirSync(mig).filter(f => /^\d+_.+\.sql$/.test(f)).sort()) {
    if (f >= '046') break;
    db.exec('BEGIN'); db.exec(fs.readFileSync(path.join(mig, f), 'utf8')); db.prepare('INSERT INTO schema_migrations VALUES (?,?)').run(f.replace(/\.sql$/, ''), new Date().toISOString()); db.exec('COMMIT');
  }
  db.exec('PRAGMA foreign_keys = OFF');   // empresa "solta" só para o teste: a migration não pode piorar as chaves
  const t = new Date().toISOString();
  db.prepare("INSERT INTO ibx_channels (id, company_id, kind, name, phone_number_id, secret_enc, status, created_at, updated_at) VALUES ('chOld','coOld','whatsapp','WA','555000111','v1.x','active',?,?)").run(t, t);
  db.prepare("INSERT INTO ibx_conversations (id, company_id, channel_id, origin, contact_name, contact_handle, status, last_message_at, created_at, updated_at, ai_paused, followups_sent) VALUES ('cvOld','coOld','chOld','whatsapp','Cliente Antigo','5511900000000','open',?,?,?,1,2)").run(t, t, t);
  db.prepare("INSERT INTO ibx_messages (id, company_id, conversation_id, direction, body, delivery, created_at) VALUES ('mOld','coOld','cvOld','in','mensagem antiga','received',?)").run(t);
  db.close();
}

before(async () => {
  GS = await listen(ig); AS = await listen(anthropic);
  const url = `http://localhost:${GS.address().port}`;
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth', IG_APP_ID: '123456', IG_APP_SECRET: APP_SECRET, IG_GRAPH_URL: url, IG_OAUTH_URL: url, IG_AUTHORIZE_URL: url + '/oauth/authorize',
    IG_ECHO_DELAY_MS: '0', WA_VERIFY_TOKEN: 'vtok', ANTHROPIC_API_KEY: 'chave-ia-teste', ANTHROPIC_BASE_URL: `http://localhost:${AS.address().port}`, AGENT_DELAY_MS: '0' }, oldDb);
  own = client(S.base); await own.post('/api/auth/signup', { name: 'Dona', email: 'dona@ig.com', password: 'SenhaSegura123', companyName: 'Studio IG', remember: true });
  other = client(S.base); await other.post('/api/auth/signup', { name: 'Outro', email: 'outro@ig.com', password: 'SenhaSegura123', companyName: 'Outra IG', remember: true });
  for (const k of ['inbox', 'schedule']) assert.equal((await own.post(`/modules/${k}/toggle`, { enabled: true, withDependencies: true })).status, 200, k);
  await other.post('/modules/inbox/toggle', { enabled: true, withDependencies: true });
});
after(() => { S && S.stop(); GS && GS.close(); AS && AS.close(); });

test('migration 046: conversas antigas do WhatsApp continuam iguais e o Instagram passa a valer', () => {
  const db = new DatabaseSync(path.join(S.dir, 'bout-one.db'));
  try {
    assert.ok(db.prepare("SELECT 1 FROM schema_migrations WHERE version='046_instagram'").get());
    const c = db.prepare("SELECT * FROM ibx_conversations WHERE id='cvOld'").get();
    assert.equal(c.contact_name, 'Cliente Antigo'); assert.equal(c.ai_paused, 1); assert.equal(c.followups_sent, 2); assert.equal(c.channel_id, 'chOld');
    assert.equal(db.prepare("SELECT body FROM ibx_messages WHERE conversation_id='cvOld'").get().body, 'mensagem antiga');
    assert.equal(db.prepare("SELECT kind FROM ibx_channels WHERE id='chOld'").get().kind, 'whatsapp');
    assert.ok(db.prepare('PRAGMA foreign_key_list(ibx_messages)').all().some(f => f.table === 'ibx_conversations'), 'mensagens continuam ligadas às conversas');
    assert.ok(/'instagram'/.test(db.prepare("SELECT sql FROM sqlite_master WHERE name='ibx_conversations'").get().sql));
    assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE name='ibx_conv_followup'").get(), 'índice do follow-up recriado');
  } finally { db.close(); }
});

test('conectar: só quem gerencia, state de uso único e conta guardada sem expor o token', async () => {
  const g = (await own.get('/inbox')).data;
  assert.equal(g.instagram.configured, true); assert.match(g.instagram.webhook, /\/api\/public\/instagram\/webhook$/);
  const r = await own.post('/inbox/instagram/connect', {}); assert.equal(r.status, 200);
  const u = new URL(r.data.url), st = u.searchParams.get('state');
  assert.equal(u.searchParams.get('client_id'), '123456'); assert.match(u.searchParams.get('scope'), /instagram_business_manage_messages/);
  assert.match(u.searchParams.get('redirect_uri'), /\/api\/public\/instagram\/callback$/);
  // código errado: volta com erro e o state não serve mais
  let cb = await fetch(`${S.base}/api/public/instagram/callback?code=ERRADO&state=${st}`, { redirect: 'manual' });
  assert.equal(cb.status, 302); assert.match(decodeURIComponent(cb.headers.get('location')), /ig_erro=.*Invalid code/);
  cb = await fetch(`${S.base}/api/public/instagram/callback?code=CODE1&state=${st}`, { redirect: 'manual' });
  assert.match(decodeURIComponent(cb.headers.get('location')), /ig_erro=Sessão expirada/, 'state usado não vale de novo');
  const st2 = new URL((await own.post('/inbox/instagram/connect', {})).data.url).searchParams.get('state');
  cb = await fetch(`${S.base}/api/public/instagram/callback?code=CODE1%23_&state=${st2}`, { redirect: 'manual' });
  assert.equal(cb.headers.get('location'), '/entrar#/atendimento?aba=configurar&ig=studio.ig');
  assert.equal(G.subs, 1, 'liga o aviso do Direct (subscribed_apps)');
  const ch = (await own.get('/inbox')).data.channels.find(c => c.kind === 'instagram');
  assert.equal(ch.display_phone, '@studio.ig'); assert.equal(ch.status, 'active');
  assert.ok(!JSON.stringify(ch).includes(LONG), 'token não aparece');
  const db = new DatabaseSync(path.join(S.dir, 'bout-one.db'));
  try { const row = db.prepare("SELECT secret_enc, token_expires_at FROM ibx_channels WHERE kind='instagram'").get(); assert.ok(!row.secret_enc.includes(LONG)); assert.ok(row.token_expires_at > new Date(Date.now() + 50 * 864e5).toISOString()); } finally { db.close(); }
  assert.equal((await own.put('/inbox/channels/' + ch.id, { test: true })).data.display_phone, '@studio.ig');
  assert.equal((await own.put('/inbox/channels/' + ch.id, { access_token: 'x' })).status, 400, 'Instagram não se edita por chave');
  // outra empresa não consegue ligar a mesma conta
  const st3 = new URL((await other.post('/inbox/instagram/connect', {})).data.url).searchParams.get('state');
  cb = await fetch(`${S.base}/api/public/instagram/callback?code=CODE1&state=${st3}`, { redirect: 'manual' });
  assert.match(decodeURIComponent(cb.headers.get('location')), /já está conectado em outra empresa/);
  assert.equal((await other.get('/inbox')).data.channels.length, 0);
});

test('webhook: assinatura, verificação, conversa do Instagram e resposta da equipe pelo Direct', async () => {
  assert.equal((await fetch(`${S.base}/api/public/instagram/webhook?hub.mode=subscribe&hub.verify_token=vtok&hub.challenge=42`).then(r => r.text())), '42');
  assert.equal((await hook(dm('5550001', 'igmid.1', { text: 'Oi' }), 'errado')).status, 401, 'assinatura errada');
  assert.equal((await hook(dm('5550001', 'igmid.1', { text: 'Oi, tudo bem?' }))).status, 200);
  await hook(dm('5550001', 'igmid.1', { text: 'Oi, tudo bem?' }));                                     // repetido pela Meta
  await hook(dm('5550001', 'igmid.2', { text: '', attachments: [{ type: 'image', payload: { url: 'https://x' } }] }));
  const c = (await waitFor(convs))[0];
  assert.equal(c.contact_name, 'Ana Souza (@ana.souza)'); assert.equal(c.origin_label, 'Instagram'); assert.equal(c.can_send, true);
  const d = (await own.get('/inbox/conversations/' + c.id)).data;
  assert.deepEqual(d.messages.filter(m => m.direction === 'in').map(m => m.body), ['Oi, tudo bem?', '[imagem]']);
  assert.equal(d.conversation.customer_id, null, 'ID do Instagram não é telefone: não liga a cliente por engano');
  const r = await own.post(`/inbox/conversations/${c.id}/messages`, { kind: 'reply', body: 'Olá! *Tudo ótimo*. ' + 'a'.repeat(1100) });
  assert.equal(r.status, 200); assert.equal(r.data.delivery, 'sent');
  const out = G.sent.filter(m => m.recipient.id === '5550001');
  assert.equal(out.length, 2, 'texto acima de 1.000 letras vai em duas partes'); assert.ok(out.every(m => m.message.text.length <= 1000));
  assert.ok(out[0].message.text.startsWith('Olá! Tudo ótimo.'), 'sem asteriscos no Direct');
  assert.equal((await other.get('/inbox/conversations/' + c.id)).status, 404, 'outra empresa não vê');
});

test('funcionário IA responde no Direct com respostas rápidas e para quando alguém responde pelo app', async () => {
  assert.equal((await own.put('/agent/settings', { enabled: true, name: 'Bia' })).status, 200, 'liga só com o Instagram conectado');
  G.sent.length = 0;
  await hook(dm('5550002', 'igmid.10', { text: 'menu' }));
  await waitFor(() => G.sent.some(m => m.message.quick_replies));
  const q = G.sent.find(m => m.message.quick_replies);
  assert.deepEqual(q.message.quick_replies.map(x => x.title), ['Agendar', 'Preços', 'Falar com alguém']);
  assert.equal(q.message.quick_replies[0].payload, 'Agendar');
  const sys = AI.calls[AI.calls.length - 1].system;
  assert.match(sys, /Direct do Instagram/); assert.match(sys, /não use \*negrito\*/); assert.match(sys, /celular com DDD/);
  // opções longas demais para o Direct: vira lista numerada no texto
  G.sent.length = 0;
  await hook(dm('5550002', 'igmid.11', { text: 'opções longas', quick_reply: undefined }));
  const t = await waitFor(() => G.sent.find(m => /1\. Sexta 04\/12/.test(m.message.text || '')));
  assert.ok(!t.message.quick_replies);
  // cliente toca numa resposta rápida: chega a opção inteira (payload)
  await hook(dm('5550002', 'igmid.12', { text: 'Preços', quick_reply: { payload: 'Preços' } }));
  const c = (await convs()).find(x => x.contact_handle === '5550002');
  // espera a IA responder ao toque antes do eco (a contagem de mensagens precisa parar de mudar)
  await waitFor(async () => { const ms = (await own.get('/inbox/conversations/' + c.id)).data.messages.filter(m => m.direction !== 'event'); const i = ms.findIndex(m => m.body === 'Preços'); return i >= 0 && ms.slice(i + 1).some(m => m.by_ai); });
  // alguém responde pelo app do Instagram (eco): entra no histórico e a IA pausa
  await hook({ object: 'instagram', entry: [{ id: IG_ID, messaging: [{ sender: { id: IG_ID }, recipient: { id: '5550002' }, timestamp: Date.now(), message: { mid: 'igmid.ECHO', text: 'Oi, aqui é a Dona!', is_echo: true } }] }] });
  const d = await waitFor(async () => { const x = (await own.get('/inbox/conversations/' + c.id)).data; return x.conversation.ai_paused && x; });
  assert.ok(d.messages.some(m => m.direction === 'out' && m.body === 'Oi, aqui é a Dona!' && !m.by_ai));
  // eco de mensagem que o próprio BOUT mandou não duplica
  const mine = d.messages.find(m => m.by_ai), before = d.messages.length;
  const db = new DatabaseSync(path.join(S.dir, 'bout-one.db')); let ext; try { ext = db.prepare('SELECT external_id FROM ibx_messages WHERE id=?').get(mine.id).external_id; } finally { db.close(); }
  await hook({ object: 'instagram', entry: [{ id: IG_ID, messaging: [{ sender: { id: IG_ID }, recipient: { id: '5550002' }, timestamp: Date.now(), message: { mid: ext, text: 'x', is_echo: true } }] }] });
  assert.equal((await own.get('/inbox/conversations/' + c.id)).data.messages.length, before);
});

test('modelos, lembretes e resumo do dia seguem só pelo WhatsApp', async () => {
  const r = await own.get('/agent');
  assert.equal(r.data.channel, null, 'modelos, lembretes e resumo do dia seguem só pelo WhatsApp');
});
