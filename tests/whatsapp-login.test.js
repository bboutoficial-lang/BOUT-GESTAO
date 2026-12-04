'use strict';
// WhatsApp Business pelo login da Meta no Atendimento: endereço do login com estado de uso único, código recusado,
// estado reaproveitado, canal criado sozinho (número, conta e acesso criptografado), recebimento ligado
// (subscribed_apps), mensagem recebida pelo webhook do Atendimento, número de outra empresa recusado, estado do
// WhatsApp não vale no login do Instagram e permissão. A API da Meta é um servidor falso local.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');
const { startServer, client } = require('./helpers');

const APP_SECRET = 'wasecret' + 'a'.repeat(24), WABA = '1100000000001', PHONE = '2200000000001', TOKEN = 'WATOKEN' + 'y'.repeat(40);
const G = { subs: 0 };
let S, GS, own, other, rec;
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });
const listen = h => new Promise(res => { const s = http.createServer(h); s.listen(0, () => res(s)); s.unref(); });
function meta(req, r) {
  const u = new URL(req.url, 'http://x'), json = (o, code = 200) => { r.writeHead(code, { 'content-type': 'application/json' }); r.end(JSON.stringify(o)); };
  if (u.pathname === '/v21.0/oauth/access_token') {
    if (u.searchParams.get('client_secret') !== APP_SECRET || u.searchParams.get('code') !== 'BOM' || !/\/api\/public\/inbox\/whatsapp-login$/.test(u.searchParams.get('redirect_uri'))) return json({ error: { message: 'Invalid verification code format.' } }, 400);
    return json({ access_token: TOKEN, token_type: 'bearer' });
  }
  if (u.pathname === '/v21.0/debug_token') return json({ data: { granular_scopes: [{ scope: 'whatsapp_business_management', target_ids: [WABA] }, { scope: 'whatsapp_business_messaging', target_ids: [WABA] }] } });
  if (req.headers.authorization !== 'Bearer ' + TOKEN) return json({ error: { message: 'Invalid OAuth access token' } }, 401);
  if (u.pathname === `/v21.0/${WABA}/phone_numbers`) return json({ data: [{ id: PHONE, display_phone_number: '+55 11 90000-0001', verified_name: 'Studio Teste' }] });
  if (u.pathname === `/v21.0/${WABA}/subscribed_apps` && req.method === 'POST') { G.subs++; return json({ success: true }); }
  json({ error: { message: 'not found' } }, 404);
}
const loc = r => decodeURIComponent(r.headers.get('location') || '');
const cb = qs => fetch(`${S.base}/api/public/inbox/whatsapp-login?${qs}`, { redirect: 'manual' });

before(async () => {
  GS = await listen(meta); const url = `http://localhost:${GS.address().port}/v21.0`;
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth', META_APP_ID: '424242', META_APP_SECRET: APP_SECRET, WA_CONFIG_ID: '999000', WA_GRAPH_URL: url, IG_GRAPH_URL: `http://localhost:${GS.address().port}`, IG_CONFIG_ID: '777' });
  own = client(S.base); await signup(own, 'Dona', 'dona@walogin.com', 'Studio WA (fictício)');
  other = client(S.base); await signup(other, 'Outro', 'outro@walogin.com', 'Outra WA (fictícia)');
  for (const c of [own, other]) assert.equal((await c.post('/modules/inbox/toggle', { enabled: true, withDependencies: true })).status, 200);
  const roles = (await own.get('/team')).data.roles, inv = await own.post('/invites', { email: 'rec@walogin.com', roleId: roles.find(r => r.key === 'reception').id });
  rec = client(S.base); await signup(rec, 'Recepção', 'rec@walogin.com', null, { invite: inv.data.link.split('#convite/')[1] });
});
after(() => { if (S) S.stop(); if (GS) GS.close(); });

test('endereço do login: app, configuração do WhatsApp e estado de uso único', async () => {
  assert.equal((await own.get('/inbox')).data.whatsapp_login.configured, true);
  assert.equal((await rec.post('/inbox/whatsapp/connect', {})).status, 403, 'recepção não conecta número');
  const u = new URL((await own.post('/inbox/whatsapp/connect', {})).data.url);
  assert.equal(u.searchParams.get('client_id'), '424242'); assert.equal(u.searchParams.get('config_id'), '999000');
  assert.match(u.searchParams.get('redirect_uri'), /\/api\/public\/inbox\/whatsapp-login$/); assert.match(u.searchParams.get('state'), /^wa:/);
  const st = u.searchParams.get('state');
  const bad = await cb(`state=${st}&code=RUIM`);
  assert.equal(bad.status, 302); assert.match(loc(bad), /wa_erro=.*Invalid verification code/);
  assert.match(loc(await cb(`state=${st}&code=BOM`)), /wa_erro=Sessão expirada/, 'estado usado não vale de novo');
  // estado do WhatsApp não serve no login do Instagram
  const st2 = new URL((await own.post('/inbox/whatsapp/connect', {})).data.url).searchParams.get('state');
  const ig = await fetch(`${S.base}/api/public/instagram/callback?state=${st2}&code=X`, { redirect: 'manual' });
  assert.match(loc(ig), /ig_erro=Sessão expirada/);
});

test('login certo cria o canal sozinho, liga o recebimento e as mensagens chegam ao Atendimento', async () => {
  const st = new URL((await own.post('/inbox/whatsapp/connect', {})).data.url).searchParams.get('state');
  const r = await cb(`state=${st}&code=BOM`);
  assert.equal(r.status, 302); assert.match(loc(r), /aba=configurar&wa=\+55 11 90000-0001/);
  const ch = (await own.get('/inbox')).data.channels.find(c => c.phone_number_id === PHONE);
  assert.ok(ch); assert.equal(ch.kind, 'whatsapp'); assert.equal(ch.status, 'active'); assert.equal(ch.waba_id, WABA);
  assert.equal(ch.display_phone, 'Studio Teste · +55 11 90000-0001'); assert.equal(G.subs, 1, 'recebimento ligado na conta');
  assert.ok((await own.get('/audit')).data.rows.some(a => a.action === 'inbox.whatsapp_connect'));
  // mensagem do cliente chega pelo webhook do Atendimento, conferida pela chave secreta do app
  const raw = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: WABA, changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { phone_number_id: PHONE, display_phone_number: '5511900000001' },
    contacts: [{ wa_id: '5511988887777', profile: { name: 'Cliente Fictício' } }], messages: [{ from: '5511988887777', id: 'wamid.TESTE1', timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: 'Oi, quero marcar' } }] } }] }] });
  const h = await fetch(S.base + '/api/public/inbox/whatsapp', { method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': 'sha256=' + crypto.createHmac('sha256', APP_SECRET).update(raw).digest('hex') }, body: raw });
  assert.equal(h.status, 200);
  const conv = (await own.get('/inbox/conversations')).data.rows;
  assert.ok(conv.some(c => /Oi, quero marcar/.test(c.last_preview || '')), 'conversa nova no Atendimento');
  // entrar de novo com o mesmo número atualiza o canal (não duplica)
  const st3 = new URL((await own.post('/inbox/whatsapp/connect', {})).data.url).searchParams.get('state');
  await cb(`state=${st3}&code=BOM`);
  assert.equal((await own.get('/inbox')).data.channels.filter(c => c.phone_number_id === PHONE).length, 1);
});

test('número já conectado em outra empresa é recusado; outra empresa não vê o canal', async () => {
  const st = new URL((await other.post('/inbox/whatsapp/connect', {})).data.url).searchParams.get('state');
  assert.match(loc(await cb(`state=${st}&code=BOM`)), /wa_erro=O número \+55 11 90000-0001 já está conectado em outra empresa/);
  assert.equal((await other.get('/inbox')).data.channels.length, 0);
});
