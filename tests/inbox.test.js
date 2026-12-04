'use strict';
// BOUT Inbox: registro manual (nada enviado), anotações, etiquetas, respostas rápidas, status e indicadores;
// WhatsApp oficial contra um servidor falso da Graph API (conexão conferida, webhook assinado, recebimento,
// envio, janela de 24 h, status de entrega), rodízio, vínculo com cliente, permissões e isolamento.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');
const { startServer, client } = require('./helpers');

const TOKEN = 'EAAG' + 'x'.repeat(40), SECRET = 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6', VERIFY = 'verifica-bout-123';
let S, G, own, rec, other, sent = [], CH;
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });
async function invite(role, email, name) {
  const roles = (await own.get('/team')).data.roles, inv = await own.post('/invites', { email, roleId: roles.find(r => r.key === role).id });
  const c = client(S.base); await signup(c, name, email, null, { invite: inv.data.link.split('#convite/')[1] }); return c;
}
// Graph API falsa: confere o token e guarda o que foi enviado
function fakeGraph() {
  return new Promise(res => {
    const s = http.createServer((req, r) => {
      let b = ''; req.on('data', c => { b += c; }); req.on('end', () => {
        r.setHeader('content-type', 'application/json');
        if (req.headers.authorization !== 'Bearer ' + TOKEN) { r.statusCode = 401; return r.end(JSON.stringify({ error: { message: 'Invalid OAuth access token' } })); }
        if (req.method === 'GET' && /^\/1234567890\?/.test(req.url)) return r.end(JSON.stringify({ verified_name: 'Loja Teste', display_phone_number: '+55 11 99999-0000', id: '1234567890' }));
        if (req.method === 'GET' && /^\/5550001111\?/.test(req.url)) return r.end(JSON.stringify({ verified_name: 'Loja Oficial', display_phone_number: '+55 18 98888-0000', id: '5550001111' }));
        if (req.method === 'POST' && req.url === '/1234567890/messages') { sent.push(JSON.parse(b)); return r.end(JSON.stringify({ messages: [{ id: 'wamid.OUT' + sent.length }] })); }
        r.statusCode = 404; r.end(JSON.stringify({ error: { message: 'not found' } }));
      });
    });
    s.listen(0, () => res(s));
  });
}
const hook = async (payload, secret = SECRET) => {
  const raw = JSON.stringify(payload), sig = 'sha256=' + crypto.createHmac('sha256', secret).update(raw).digest('hex');
  const r = await fetch(S.base + '/api/public/inbox/whatsapp', { method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': sig }, body: raw });
  return r.status;
};
const msg = (from, id, text, name, ts = Math.floor(Date.now() / 1000)) => ({ object: 'whatsapp_business_account', entry: [{ id: 'WABA', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { phone_number_id: '1234567890' },
  contacts: [{ wa_id: from, profile: { name } }], messages: [{ from, id, timestamp: String(ts), type: 'text', text: { body: text } }] } }] }] });

before(async () => {
  G = await fakeGraph();
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth', WA_GRAPH_URL: `http://localhost:${G.address().port}`, WA_VERIFY_TOKEN: VERIFY });
  own = client(S.base); await signup(own, 'Dona', 'dona@ib.com', 'Empresa IB');
  assert.equal((await own.get('/inbox')).status, 200, 'Atendimento já vem ativo na empresa nova');
  rec = await invite('reception', 'rec@ib.com', 'Recepção');
  other = client(S.base); await signup(other, 'Outro', 'outro@ib.com', 'Outra IB');
});
after(() => { S && S.stop(); G && G.close(); });

test('registro manual: nada é enviado, resposta registrada, anotação, etiquetas, status e indicadores', async () => {
  assert.equal((await own.post('/inbox/conversations', { origin: 'phone', contact_name: '' , body: 'x' })).status, 400);
  const c = await rec.post('/inbox/conversations', { origin: 'phone', contact_name: 'João Cliente', contact_handle: '(11) 98888-7777', subject: 'Orçamento', body: 'Quer saber o preço' });
  assert.equal(c.status, 200, JSON.stringify(c.data)); const id = c.data.id;
  const r = await rec.post(`/inbox/conversations/${id}/messages`, { kind: 'reply', body: 'Passei o valor por telefone' });
  assert.equal(r.data.delivery, 'recorded', 'registro manual nunca vira "enviada"');
  assert.equal((await rec.post(`/inbox/conversations/${id}/messages`, { kind: 'note', body: 'Cliente pediu desconto' })).status, 200);
  assert.equal((await rec.post('/inbox/tags', { name: 'Orçamento' })).status, 403, 'recepção não configura');
  const tg = (await own.post('/inbox/tags', { name: 'Orçamento', tone: 'accent' })).data.id;
  assert.equal((await own.post('/inbox/tags', { name: 'orçamento' })).status, 409);
  assert.equal((await own.post('/inbox/quick-replies', { shortcut: 'horario', body: 'Abrimos das 9h às 18h.' })).status, 200);
  assert.equal((await rec.put('/inbox/conversations/' + id, { tags: [tg], status: 'resolved' })).status, 200);
  const d = (await own.get('/inbox/conversations/' + id)).data;
  assert.equal(d.conversation.status, 'resolved'); assert.equal(d.conversation.tags[0].name, 'Orçamento'); assert.equal(d.conversation.contact_handle, '11988887777');
  assert.ok(d.messages.some(m => m.direction === 'note')); assert.ok(d.messages.some(m => m.direction === 'event' && /Resolvida/.test(m.body)));
  assert.ok(d.conversation.first_response_at);
  const rp = (await own.get('/inbox/report')).data; assert.equal(rp.conversations, 1); assert.equal(rp.resolved, 1); assert.equal(rp.by_tag[0].conversations, 1);
  assert.equal((await other.get('/inbox/conversations/' + id)).status, 404, 'isolamento');
  assert.equal((await other.get('/inbox/conversations?status=all')).data.rows.length, 0);
});

test('conectar WhatsApp: confere com a Meta, chaves não voltam para a tela, número único', async () => {
  assert.equal((await own.post('/inbox/channels', { phone_number_id: 'abc', access_token: TOKEN, app_secret: SECRET })).status, 400);
  const bad = await own.post('/inbox/channels', { phone_number_id: '1234567890', access_token: 'EAAG' + 'y'.repeat(40), app_secret: SECRET });
  assert.equal(bad.status, 502); assert.match(bad.data.erro, /WhatsApp recusou/);
  assert.equal((await rec.post('/inbox/channels', { phone_number_id: '1234567890', access_token: TOKEN, app_secret: SECRET })).status, 403);
  const ok = await own.post('/inbox/channels', { name: 'Loja', phone_number_id: '1234567890', access_token: TOKEN, app_secret: SECRET });
  assert.equal(ok.status, 200, JSON.stringify(ok.data)); CH = ok.data.id; assert.match(ok.data.display_phone, /Loja Teste/);
  const g = JSON.stringify((await own.get('/inbox')).data); assert.ok(!g.includes(TOKEN) && !g.includes(SECRET), 'nunca devolve as chaves');
  assert.equal((await other.post('/inbox/channels', { phone_number_id: '1234567890', access_token: TOKEN, app_secret: SECRET })).status, 409);
  assert.equal((await own.put('/inbox/channels/' + CH, { test: true })).status, 200);
  // trocar de número mantendo as chaves salvas (campos de chave em branco) e voltar
  const mv = await own.put('/inbox/channels/' + CH, { phone_number_id: '5550001111', access_token: '', app_secret: '' });
  assert.equal(mv.status, 200, JSON.stringify(mv.data)); assert.match(mv.data.display_phone, /Loja Oficial/);
  assert.equal((await own.get('/inbox')).data.channels.find(c => c.id === CH).phone_number_id, '5550001111');
  assert.equal((await own.put('/inbox/channels/' + CH, { phone_number_id: '1234567890' })).status, 200);
});

test('webhook: verificação, assinatura, recebimento, rodízio, cliente, resposta real, status e janela de 24 h', async () => {
  const v = await fetch(`${S.base}/api/public/inbox/whatsapp?hub.mode=subscribe&hub.verify_token=${VERIFY}&hub.challenge=777`); assert.equal(await v.text(), '777');
  assert.equal((await fetch(`${S.base}/api/public/inbox/whatsapp?hub.mode=subscribe&hub.verify_token=errado&hub.challenge=1`)).status, 403);
  const users = (await own.get('/inbox')).data.users, recId = users.find(u => u.name === 'Recepção').id;
  assert.equal((await own.put('/inbox/settings', { distribution: 'round_robin', agents: [] })).status, 400);
  assert.equal((await own.put('/inbox/settings', { distribution: 'round_robin', agents: [recId] })).status, 200);
  const cu = await own.post('/customers', { name: 'Maria Silva', phone: '(11) 97777-6666' }); assert.equal(cu.status, 200, JSON.stringify(cu.data));
  // assinatura errada: ignorada
  assert.equal(await hook(msg('5511977776666', 'wamid.IN1', 'Oi', 'Maria'), 'segredo-errado-0000000'), 200);
  assert.equal((await own.get('/inbox/conversations?who=&status=open')).data.rows.length, 0);
  assert.equal(await hook(msg('5511977776666', 'wamid.IN1', 'Oi, tem horário amanhã?', 'Maria')), 200);
  assert.equal(await hook(msg('5511977776666', 'wamid.IN1', 'Oi, tem horário amanhã?', 'Maria')), 200, 'reenvio da Meta');
  const rows = (await own.get('/inbox/conversations?status=open')).data.rows; assert.equal(rows.length, 1);
  const c = rows[0]; assert.equal(c.origin, 'whatsapp'); assert.equal(c.assignee_user_id, recId, 'rodízio'); assert.equal(c.customer_id, cu.data.id, 'vinculou pelo telefone'); assert.equal(c.unread, 1); assert.ok(c.can_send);
  const n = (await rec.get('/notifications')).data; assert.ok(JSON.stringify(n).includes('Nova mensagem de Maria'));
  const det = (await rec.get('/inbox/conversations/' + c.id)).data; assert.equal(det.messages.filter(m => m.direction === 'in').length, 1, 'sem duplicar');
  const out = await rec.post(`/inbox/conversations/${c.id}/messages`, { kind: 'reply', body: 'Temos às 10h!' });
  assert.equal(out.status, 200, JSON.stringify(out.data)); assert.equal(out.data.delivery, 'sent');
  assert.equal(sent.length, 1); assert.equal(sent[0].to, '5511977776666'); assert.equal(sent[0].text.body, 'Temos às 10h!');
  // status de entrega
  await hook({ entry: [{ changes: [{ value: { metadata: { phone_number_id: '1234567890' }, statuses: [{ id: 'wamid.OUT1', status: 'read' }] } }] }] });
  const d2 = (await rec.get('/inbox/conversations/' + c.id)).data;
  assert.equal(d2.messages.find(m => m.direction === 'out').delivery, 'read'); assert.equal(d2.conversation.status, 'pending');
  // nova mensagem do cliente reabre como aguardando resposta
  await hook(msg('5511977776666', 'wamid.IN2', 'Fechado!', 'Maria'));
  assert.equal((await rec.get('/inbox/conversations/' + c.id)).data.conversation.status, 'open');
  // mensagem com mais de 24 h: não pode responder (regra do WhatsApp)
  await hook(msg('5511955554444', 'wamid.OLD', 'Mensagem antiga', 'Pedro', Math.floor(Date.now() / 1000) - 25 * 3600));
  const old = (await own.get('/inbox/conversations?q=Pedro')).data.rows[0]; assert.ok(old); assert.equal(old.can_send, false);
  const blocked = await own.post(`/inbox/conversations/${old.id}/messages`, { kind: 'reply', body: 'Oi' }); assert.equal(blocked.status, 409); assert.match(blocked.data.erro, /24 horas/);
  assert.equal(sent.length, 1, 'nada enviado fora da janela');
  assert.equal((await own.post(`/inbox/conversations/${old.id}/messages`, { kind: 'note', body: 'Ligar para ele' })).status, 200, 'anotação continua permitida');
  // canal desconectado: não envia
  assert.equal((await own.put('/inbox/channels/' + CH, { archive: true })).status, 200);
  assert.equal((await rec.post(`/inbox/conversations/${c.id}/messages`, { kind: 'reply', body: 'teste' })).status, 409);
  assert.equal(sent.length, 1);
});

test('permissões: Atendimento sempre ativo e perfil sem acesso', async () => {
  const fin = await invite('finance', 'fin@ib.com', 'Financeiro');
  assert.equal((await fin.get('/inbox')).status, 403);
  assert.equal((await own.post('/modules/inbox/toggle', { enabled: false })).status, 400, 'não dá para desligar');
  assert.equal((await own.get('/inbox')).status, 200);
  const m = (await own.get('/modules')).data.find(x => x.key === 'inbox');
  assert.ok(m.alwaysOn && m.active, 'sempre ativo');
  assert.equal(m.minPlan, 'BOUT START', 'incluído desde o Start');
});
