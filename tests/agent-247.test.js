'use strict';
// Funcionário IA 24 horas (sem depender do app aberto): mensagem que ficou sem resposta é respondida pela rotina
// (uma vez só); a equipe assume e some → a IA volta sozinha depois do tempo escolhido; pausa manual e pausa por limite
// não voltam; sem volta automática configurada, nada muda. WhatsApp e IA são servidores falsos locais.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { startServer, client } = require('./helpers');

const TOKEN = 'EAAG' + 'z'.repeat(40), SECRET = 'f1e2d3c4b5a6f7e8d9c0b1a2f3e4d5c6', PHONE_ID = '5550001112', WABA = '887766';
const G = { sent: [] }, AI = { calls: 0 };
let S, GS, AS, own;
const listen = h => new Promise(res => { const s = http.createServer(h); s.listen(0, () => res(s)); s.unref(); });
const body = req => new Promise(r => { let b = ''; req.on('data', c => { b += c; }); req.on('end', () => r(b)); });
async function graph(req, r) {
  const b = await body(req); r.setHeader('content-type', 'application/json');
  if (req.headers.authorization !== 'Bearer ' + TOKEN) { r.statusCode = 401; return r.end(JSON.stringify({ error: { message: 'Invalid OAuth access token' } })); }
  if (req.method === 'GET' && req.url.startsWith(`/${PHONE_ID}?`)) return r.end(JSON.stringify({ verified_name: 'Studio 24h', display_phone_number: '+55 11 90000-2424' }));
  if (req.method === 'POST' && req.url === `/${PHONE_ID}/messages`) { G.sent.push(JSON.parse(b)); return r.end(JSON.stringify({ messages: [{ id: 'wamid.OUT' + G.sent.length }] })); }
  if (req.method === 'POST' && req.url === `/${WABA}/subscribed_apps`) return r.end(JSON.stringify({ success: true }));
  r.statusCode = 404; r.end('{}');
}
async function anthropic(req, r) { await body(req); AI.calls++; r.writeHead(200, { 'content-type': 'application/json' }); r.end(JSON.stringify({ stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 5 }, content: [{ type: 'text', text: 'Oi! Sou a assistente, posso ajudar.' }] })); }
const hook = async (from, id, text) => {
  const raw = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: WABA, changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { phone_number_id: PHONE_ID },
    contacts: [{ wa_id: from, profile: { name: 'Cliente ' + from.slice(-4) } }], messages: [{ from, id, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: text } }] } }] }] });
  const r = await fetch(S.base + '/api/public/inbox/whatsapp', { method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': 'sha256=' + crypto.createHmac('sha256', SECRET).update(raw).digest('hex') }, body: raw });
  assert.equal(r.status, 200);
};
const conv = async phone => { const r = (await own.get('/inbox/conversations?status=all&q=' + phone)).data.rows; return r[0] ? (await own.get('/inbox/conversations/' + r[0].id)).data : null; };
const aiOut = d => d.messages.filter(m => m.by_ai).length;
const tick = () => own.post('/admin/jobs/ai-agent-catchup/run');
const sleep = ms => new Promise(r => setTimeout(r, ms));
// volta o relógio das mensagens e da pausa (simula o tempo passando sem esperar de verdade)
function age(convId, minutes) {
  const db = new DatabaseSync(path.join(S.dir, 'bout-one.db')); const past = m => new Date(Date.now() - m * 6e4).toISOString();
  db.prepare("UPDATE ibx_messages SET created_at=? WHERE conversation_id=? AND direction='in' AND rowid=(SELECT max(rowid) FROM ibx_messages WHERE conversation_id=? AND direction='in')").run(past(minutes), convId, convId);
  db.prepare('UPDATE ibx_conversations SET ai_paused_at=? WHERE id=? AND ai_paused=1').run(past(minutes + 5), convId);
  db.close();
}

before(async () => {
  GS = await listen(graph); AS = await listen(anthropic);
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth', WA_GRAPH_URL: `http://localhost:${GS.address().port}`, WA_VERIFY_TOKEN: 'v',
    ANTHROPIC_API_KEY: 'chave-ia-teste', ANTHROPIC_BASE_URL: `http://localhost:${AS.address().port}`, AGENT_DELAY_MS: '0', AGENT_CATCHUP_GRACE_MS: '0' });
  own = client(S.base); await own.post('/api/auth/signup', { name: 'Dona', email: 'dona@a247.com', password: 'SenhaSegura123', companyName: 'Studio 24h (fictício)', remember: true });
  assert.equal((await own.post('/modules/inbox/toggle', { enabled: true, withDependencies: true })).status, 200);
  assert.equal((await own.post('/inbox/channels', { name: 'Studio', phone_number_id: PHONE_ID, waba_id: WABA, access_token: TOKEN, app_secret: SECRET })).status, 200);
});
after(() => { S && S.stop(); GS && GS.close(); AS && AS.close(); });

test('mensagem que ficou sem resposta (IA desligada no momento / servidor reiniciando) é respondida pela rotina, uma vez só', async () => {
  await hook('5511900000001', 'wamid.L1', 'Oi, vocês abrem amanhã?');   // IA ainda desligada: ninguém responde
  await sleep(300); let d = await conv('5511900000001'); assert.equal(aiOut(d), 0);
  assert.equal((await own.put('/agent/settings', { enabled: true, name: 'Bia' })).status, 200);
  assert.match((await tick()).data.detail, /1 retomada/);
  for (let i = 0; i < 50 && aiOut(d = await conv('5511900000001')) === 0; i++) await sleep(100);
  assert.equal(aiOut(d), 1, 'a IA respondeu a mensagem que tinha ficado sem resposta');
  const calls = AI.calls; await tick(); await sleep(300);
  assert.equal(AI.calls, calls, 'não responde de novo a mesma mensagem');
});

test('a equipe assume e não responde: a IA volta sozinha depois do tempo escolhido', async () => {
  await hook('5511900000002', 'wamid.H1', 'Bom dia');
  let d; for (let i = 0; i < 50 && !((d = await conv('5511900000002')) && aiOut(d)); i++) await sleep(100);
  // pessoa da equipe responde: a IA pausa nesta conversa
  assert.equal((await own.post(`/inbox/conversations/${d.conversation.id}/messages`, { body: 'Oi, aqui é a Dona!' })).status, 200);
  d = await conv('5511900000002'); assert.equal(d.conversation.ai_paused, 1);
  await hook('5511900000002', 'wamid.H2', 'Ainda está aí? Quero marcar');
  await sleep(300); const before = aiOut(await conv('5511900000002'));
  // sem volta automática configurada: continua com a equipe
  age(d.conversation.id, 30); await tick(); await sleep(300);
  assert.equal((await conv('5511900000002')).conversation.ai_paused, 1, 'sem a opção, nada muda');
  // com volta automática de 15 min: o cliente esperou 30 min sem resposta → a IA volta e responde
  assert.equal((await own.put('/agent/settings', { resume_after_min: 15 })).status, 200);
  assert.equal((await own.get('/agent')).data.settings.resume_after_min, 15);
  assert.match((await tick()).data.detail, /1 volta/);
  for (let i = 0; i < 50 && aiOut(d = await conv('5511900000002')) === before; i++) await sleep(100);
  assert.equal(d.conversation.ai_paused, 0); assert.equal(aiOut(d), before + 1, 'a IA respondeu o cliente');
  assert.equal((await own.put('/agent/settings', { resume_after_min: 3 })).status, 400, 'mínimo de 5 minutos');
});

test('pausa manual ("Pausar IA") e cliente que ainda não esperou o tempo não fazem a IA voltar', async () => {
  await hook('5511900000003', 'wamid.M1', 'Olá');
  let d; for (let i = 0; i < 50 && !((d = await conv('5511900000003')) && aiOut(d)); i++) await sleep(100);
  assert.equal((await own.put(`/inbox/conversations/${d.conversation.id}/ai`, { paused: true })).status, 200);
  await hook('5511900000003', 'wamid.M2', 'Alô?'); await sleep(200);
  age(d.conversation.id, 60); await tick(); await sleep(300);
  assert.equal((await conv('5511900000003')).conversation.ai_paused, 1, 'pausa manual só volta quando alguém devolver');
  // equipe assumiu, cliente escreveu agora (menos de 15 min): ainda não volta
  await hook('5511900000004', 'wamid.N1', 'Oi');
  for (let i = 0; i < 50 && !((d = await conv('5511900000004')) && aiOut(d)); i++) await sleep(100);
  await own.post(`/inbox/conversations/${d.conversation.id}/messages`, { body: 'Já te atendo' });
  await hook('5511900000004', 'wamid.N2', 'Ok'); await sleep(200); await tick(); await sleep(300);
  assert.equal((await conv('5511900000004')).conversation.ai_paused, 1, 'cliente ainda não esperou o tempo escolhido');
});
