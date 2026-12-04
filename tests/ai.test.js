'use strict';
// BOUT IA: créditos por plano, ferramentas com as permissões da pessoa e nenhum crédito usado em erro.
// A API da Anthropic é substituída por um servidor falso local.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { startServer, client } = require('./helpers');

const fake = { calls: [] };
let fakeServer, fakeUrl;
function startFake() {
  return new Promise(res => {
    fakeServer = http.createServer(async (req, r) => {
      let body = ''; for await (const c of req) body += c;
      const b = JSON.parse(body);
      fake.calls.push(b);
      const json = (code, o) => { r.writeHead(code, { 'content-type': 'application/json' }); r.end(JSON.stringify(o)); };
      if (req.headers['x-api-key'] !== 'chave-ia-teste') return json(401, { error: { message: 'invalid key' } });
      const last = b.messages[b.messages.length - 1];
      const q = typeof last.content === 'string' ? last.content : '';
      if (q.includes('falha')) return json(500, { error: { message: 'overloaded' } });
      if (typeof last.content === 'string') {
        const want = b.tools.some(t => t.name === 'listar_tarefas') ? [{ type: 'tool_use', id: 't1', name: 'listar_tarefas', input: { filtro: 'abertas' } }] : [];
        return json(200, { stop_reason: 'tool_use', usage: { input_tokens: 100, output_tokens: 10 }, content: [...want, { type: 'tool_use', id: 't2', name: 'calcular', input: { expressao: '(150-90)/150*100' } }] });
      }
      const results = last.content.map(x => JSON.parse(x.content));
      const calc = results.find(x => x.resultado !== undefined);
      return json(200, { stop_reason: 'end_turn', usage: { input_tokens: 200, output_tokens: 30 }, content: [{ type: 'text', text: `Margem de **${calc.resultado}%**.` }] });
    }).listen(0, () => { fakeUrl = `http://localhost:${fakeServer.address().port}`; res(); });
    fakeServer.unref();
  });
}

let S, own;
before(async () => {
  await startFake();
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth', ANTHROPIC_API_KEY: 'chave-ia-teste', ANTHROPIC_BASE_URL: fakeUrl });
  own = client(S.base);
  await own.post('/api/auth/signup', { name: 'Dona', email: 'dona@ia.com', password: 'SenhaSegura123', companyName: 'IA Ltda', remember: true });
});
after(() => { S && S.stop(); fakeServer && fakeServer.close(); });

test('BOUT IA ativa no GROWTH com 300 créditos, responde com ferramentas e consome 1 crédito', async () => {
  const boot = (await own.get('/bootstrap')).data;
  assert.ok(boot.modules.find(m => m.key === 'intelligence' && m.active), 'IA ativa no plano GROWTH (saiu do Start na 0.72.0)');
  const a = (await own.get('/ai')).data;
  assert.equal(a.configured, true);
  assert.deepEqual([a.credits.limit, a.credits.used], [300, 0]);
  await own.post('/tasks', { title: 'Ligar para fornecedor', priority: 'high' });
  const r = await own.post('/ai/ask', { question: 'Qual é a minha margem?' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.message.content, 'Margem de **40%**.', 'conta feita pelo servidor');
  assert.deepEqual(r.data.message.tools_used.sort(), ['calcular', 'listar_tarefas']);
  assert.equal(r.data.credits.used, 1);
  const toolMsg = fake.calls[fake.calls.length - 1].messages.at(-1).content;
  assert.ok(toolMsg.some(x => x.content.includes('Ligar para fornecedor')), 'a IA recebe os dados reais da empresa');
  assert.ok(fake.calls[0].system.includes('Nunca invente'), 'instrução de não inventar dados');
  // continua a mesma conversa
  const r2 = await own.post('/ai/ask', { question: 'E se o custo for 100?', conversationId: r.data.conversationId });
  assert.equal(r2.status, 200);
  const c = (await own.get(`/ai/conversations/${r.data.conversationId}`)).data;
  assert.equal(c.messages.length, 4);
  assert.equal((await own.get('/ai')).data.credits.used, 2);
});

test('erro da IA não consome crédito; créditos acabam e renovam', async () => {
  const before = (await own.get('/ai')).data.credits.used;
  const f = await own.post('/ai/ask', { question: 'isso vai dar falha' });
  assert.equal(f.status, 502);
  assert.equal((await own.get('/ai')).data.credits.used, before, 'nenhum crédito usado em erro');
  // admin da plataforma (primeira conta) define limite sob medida
  const ov = (await own.get('/admin/overview')).data;
  const co = ov.companies.find(c => c.name === 'IA Ltda');
  assert.equal((await own.put(`/admin/companies/${co.id}/ai-limit`, { limit: before })).status, 200);
  const blocked = await own.post('/ai/ask', { question: 'mais uma?' });
  assert.equal(blocked.status, 402);
  assert.match(blocked.data.erro, /renovam em/);
  assert.equal((await own.put(`/admin/companies/${co.id}/ai-limit`, { limit: null })).status, 200, 'volta ao limite do plano');
  assert.equal((await own.get('/ai')).data.credits.limit, 300);
});

test('IA respeita permissões e empresas', async () => {
  const team = (await own.get('/team')).data;
  const reception = team.roles.find(r => r.key === 'reception');
  const inv = await own.post('/invites', { email: 'recep@ia.com', roleId: reception.id });
  const token = inv.data.link.split('#convite/')[1];
  const rc = client(S.base);
  await rc.post('/api/auth/signup', { name: 'Rec', email: 'recep@ia.com', password: 'SenhaSegura123', invite: token });
  assert.equal((await rc.get('/ai')).status, 403, 'recepção não tem BOUT IA por padrão');
  const other = client(S.base);
  await other.post('/api/auth/signup', { name: 'Outro', email: 'o@ia2.com', password: 'SenhaSegura123', companyName: 'Outra' });
  const list = (await own.get('/ai')).data.conversations;
  assert.equal((await other.get(`/ai/conversations/${list[0].id}`)).status, 404, 'conversa de outra empresa é invisível');
  assert.equal((await other.get('/ai')).data.credits.used, 0, 'créditos separados por empresa');
});
