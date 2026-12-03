'use strict';
// Marketing · Ideias com IA: roteiros de vídeo a partir do CRM (agregado, sem dados pessoais), 1 crédito por geração,
// nenhum crédito em erro, exige CRM e permissão. A API da Anthropic é um servidor falso local.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { startServer, client } = require('./helpers');

const fake = { calls: [], mode: 'ok' };
let fakeServer, fakeUrl, S, own, other;
const signup = (c, name, email, companyName) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true });
function startFake() {
  return new Promise(res => {
    fakeServer = http.createServer(async (req, r) => {
      let body = ''; for await (const c of req) body += c;
      fake.calls.push(JSON.parse(body));
      const json = (code, o) => { r.writeHead(code, { 'content-type': 'application/json' }); r.end(JSON.stringify(o)); };
      if (fake.mode === 'down') return json(500, { error: { message: 'overloaded' } });
      const ideias = fake.mode === 'empty' ? [] : [
        { titulo: 'Por que o site sai mais barato do que parece', formato: 'reels', canal: 'instagram', por_que: 'Preço é o principal motivo de perda', gancho: 'Você acha caro? Veja isto.', roteiro: 'Cena 1: ...\nCena 2: ...', legenda: 'Chame no direct!' },
        { titulo: 'Bastidores', formato: 'invalido', canal: 'orkut', por_que: 'x', gancho: 'y', roteiro: 'z', legenda: 'w' }];
      json(200, { stop_reason: 'tool_use', usage: { input_tokens: 1200, output_tokens: 800 }, content: [{ type: 'tool_use', id: 'i1', name: 'ideias_de_conteudo', input: { ideias } }] });
    }).listen(0, () => { fakeUrl = `http://localhost:${fakeServer.address().port}`; res(); });
    fakeServer.unref();
  });
}
before(async () => {
  await startFake();
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth', ANTHROPIC_API_KEY: 'chave-ia-teste', ANTHROPIC_BASE_URL: fakeUrl });
  own = client(S.base); await signup(own, 'Dona', 'dona@mi.com', 'Agência MI');
  other = client(S.base); await signup(other, 'Outro', 'outro@mi.com', 'Outra MI');
  for (const c of [own, other]) assert.equal((await c.post('/modules/marketing/toggle', { enabled: true, withDependencies: true })).status, 200);
});
after(() => { S && S.stop(); fakeServer && fakeServer.close(); });

test('sem CRM explica o que falta; com CRM gera roteiros do que vende e perde', async () => {
  const crmOn = (await own.get('/bootstrap')).data.modules.find(m => m.key === 'crm' && m.active);
  if (crmOn) assert.ok(true); else {
    const r = await own.post('/marketing/ideas', {});
    assert.equal(r.status, 400); assert.match(JSON.stringify(r.data), /CRM/);
    assert.equal((await own.post('/modules/crm/toggle', { enabled: true, withDependencies: true })).status, 200);
  }
  const st = (await own.get('/crm/setup')).data, stage = n => st.stages.find(s => s.name === n).id;
  const d1 = (await own.post('/crm/deals', { title: 'Site institucional', lead_name: 'Ana Lima', lead_phone: '11999990000', source: 'Instagram', value_cents: 250000 })).data.id;
  const d2 = (await own.post('/crm/deals', { title: 'Loja virtual', lead_name: 'Bruno Segredo', lead_email: 'bruno@segredo.com', source: 'Indicação', value_cents: 500000 })).data.id;
  assert.equal((await own.post(`/crm/deals/${d1}/won`, {})).status, 200);
  assert.equal((await own.post(`/crm/deals/${d2}/move`, { stage_id: stage('Venda perdida'), reason: 'Preço' })).status, 200);
  assert.equal((await own.get('/marketing/setup')).data.ai.ready, true);
  const used = (await own.get('/ai')).data.credits.used;
  assert.equal((await own.post('/marketing/ideas', { count: 9 })).status, 400, 'no máximo 5');
  const r = await own.post('/marketing/ideas', { focus: 'objeção de preço', channel: 'instagram', format: 'reels', count: 2 });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.ideas.length, 2);
  assert.deepEqual(r.data.ideas[0], { title: 'Por que o site sai mais barato do que parece', format: 'reels', channel: 'instagram', why: 'Preço é o principal motivo de perda', hook: 'Você acha caro? Veja isto.', script: 'Cena 1: ...\nCena 2: ...', caption: 'Chame no direct!' });
  assert.deepEqual([r.data.ideas[1].format, r.data.ideas[1].channel], ['reels', 'instagram'], 'valores fora da lista viram o padrão');
  assert.deepEqual(r.data.based_on, { deals: 2, won: 1, sources: 2, lost_reasons: 1 });
  assert.equal(r.data.credits.used, used + 1, '1 crédito por geração');
  const sent = JSON.stringify(fake.calls.at(-1).messages);
  assert.match(sent, /Site institucional/); assert.match(sent, /Preço/); assert.match(sent, /Instagram/); assert.match(sent, /objeção de preço/);
  assert.ok(!/Ana Lima|Bruno Segredo|bruno@segredo|11999990000/.test(sent), 'nenhum dado pessoal vai para a IA');
  fake.mode = 'down'; assert.equal((await own.post('/marketing/ideas', {})).status, 502);
  fake.mode = 'empty'; assert.equal((await own.post('/marketing/ideas', {})).status, 502);
  fake.mode = 'ok';
  assert.equal((await own.get('/ai')).data.credits.used, used + 1, 'erro não gasta crédito');
});

test('ideia salva no calendário como roteiro; permissão e isolamento', async () => {
  const x = (await own.post('/marketing/ideas', { count: 1 })).data.ideas[0];
  const id = (await own.post('/marketing/posts', { title: x.title, channel: x.channel, format: x.format, script: x.script, caption: x.caption })).data.id;
  assert.equal((await own.post(`/marketing/posts/${id}/status`, { status: 'draft' })).status, 200);
  assert.equal((await own.get('/marketing/posts/' + id)).data.status, 'draft');
  assert.equal((await other.post('/marketing/ideas', {})).status, (await other.get('/bootstrap')).data.modules.find(m => m.key === 'crm' && m.active) ? 200 : 400);
  const anon = client(S.base); assert.equal((await anon.post('/marketing/ideas', {})).status, 401);
});
