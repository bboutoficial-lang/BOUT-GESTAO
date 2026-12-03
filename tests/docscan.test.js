'use strict';
// Sala de arquivo: escanear foto/PDF (BOUT IA lê os dados; 1 crédito só quando lê), guardar com data,
// filtrar por período/categoria/texto, editar dados e isolamento. A API da Anthropic é um servidor falso local.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { startServer, client } = require('./helpers');

const fake = { calls: [], mode: 'ok' };
let fakeServer, fakeUrl, S, own, other;
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const signup = (c, name, email, companyName) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true });
function startFake() {
  return new Promise(res => {
    fakeServer = http.createServer(async (req, r) => {
      let body = ''; for await (const c of req) body += c;
      const b = JSON.parse(body); fake.calls.push(b);
      const json = (code, o) => { r.writeHead(code, { 'content-type': 'application/json' }); r.end(JSON.stringify(o)); };
      if (fake.mode === 'down') return json(500, { error: { message: 'overloaded' } });
      const input = fake.mode === 'blur' ? { titulo: 'Ilegível', categoria: 'other' }
        : { titulo: 'Nota fiscal de serviço', categoria: 'receipt', data_documento: '2026-11-10', vencimento: '2026-12-10', emitente: 'Fornecedor Alfa Ltda', numero: 'NF 1234', valor_centavos: 154990, resumo: 'Serviço de manutenção.', extra: 'ignorado' };
      json(200, { stop_reason: 'tool_use', usage: { input_tokens: 900, output_tokens: 60 }, content: [{ type: 'tool_use', id: 'x1', name: 'dados_do_documento', input }] });
    }).listen(0, () => { fakeUrl = `http://localhost:${fakeServer.address().port}`; res(); });
    fakeServer.unref();
  });
}
before(async () => {
  await startFake();
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth', ANTHROPIC_API_KEY: 'chave-ia-teste', ANTHROPIC_BASE_URL: fakeUrl });
  own = client(S.base); await signup(own, 'Dona', 'dona@scan.com', 'Escritório Scan');
  assert.equal((await own.post('/modules/documents/toggle', { enabled: true, withDependencies: true })).status, 200);
  other = client(S.base); await signup(other, 'Outro', 'outro@scan.com', 'Outra Scan');
  assert.equal((await other.post('/modules/documents/toggle', { enabled: true, withDependencies: true })).status, 200);
});
after(() => { S && S.stop(); fakeServer && fakeServer.close(); });

test('escanear: lê os dados, gasta 1 crédito, não gasta em erro', async () => {
  const setup = (await own.get('/documents/setup')).data;
  assert.equal(setup.scan.ready, true);
  const before = (await own.get('/ai')).data.credits.used;
  assert.equal((await own.post('/documents-scan', { mime: 'text/plain', data: 'b2k=' })).status, 400, 'só foto ou PDF');
  const r = await own.post('/documents-scan', { mime: 'image/png', data: PNG });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.fields, { title: 'Nota fiscal de serviço', category: 'receipt', doc_date: '2026-11-10', due_date: '2026-12-10', party: 'Fornecedor Alfa Ltda', ref_number: 'NF 1234', amount_cents: 154990, summary: 'Serviço de manutenção.' });
  const call = fake.calls.at(-1);
  assert.equal(call.tool_choice.name, 'dados_do_documento');
  assert.equal(call.messages[0].content[0].type, 'image'); assert.equal(call.messages[0].content[0].source.data, PNG);
  assert.equal(r.data.credits.used, before + 1, '1 crédito por leitura');
  assert.equal((await own.post('/documents-scan', { mime: 'application/pdf', data: PNG })).status, 200);
  assert.equal(fake.calls.at(-1).messages[0].content[0].type, 'document', 'PDF vai como documento');
  fake.mode = 'blur'; assert.equal((await own.post('/documents-scan', { mime: 'image/png', data: PNG })).status, 422, 'ilegível pede outra foto');
  fake.mode = 'down'; assert.equal((await own.post('/documents-scan', { mime: 'image/png', data: PNG })).status, 502);
  fake.mode = 'ok';
  assert.equal((await own.get('/ai')).data.credits.used, before + 2, 'erro não gasta crédito');
});

test('arquivo por data: guarda, filtra por período, categoria e texto, edita e isola', async () => {
  const up = (o) => own.post('/documents-files', { name: 'a.png', mime: 'image/png', data: PNG, ...o });
  assert.equal((await up({ doc_date: '10/11/2026' })).status, 400, 'data inválida');
  const A = (await up({ title: 'Nota fiscal de serviço', category: 'receipt', doc_date: '2026-11-10', party: 'Fornecedor Alfa Ltda', ref_number: 'NF 1234', amount_cents: 154990, scanned: true })).data.id;
  const B = (await up({ title: 'Alvará de funcionamento', category: 'company', doc_date: '2026-01-15', due_date: '2027-01-15' })).data.id;
  const C = (await up({ title: 'Recibo aluguel', category: 'receipt', doc_date: '2026-11-25', amount_cents: 300000 })).data.id;
  assert.ok(A && B && C);
  let r = (await own.get('/documents-files?from=2026-11-01&to=2026-11-30')).data;
  assert.deepEqual(r.rows.map(f => f.id), [C, A], 'só o período, mais recente primeiro');
  assert.deepEqual(r.total, { count: 2, amount_cents: 454990 });
  assert.equal(r.rows[1].scanned, 1); assert.equal(r.rows[1].party, 'Fornecedor Alfa Ltda');
  assert.deepEqual((await own.get('/documents-files?category=company')).data.rows.map(f => f.id), [B]);
  assert.deepEqual((await own.get('/documents-files?q=alfa')).data.rows.map(f => f.id), [A], 'busca pelo emitente');
  assert.equal((await own.get('/documents-files?from=2026-12-01&to=2026-11-01')).status, 400);
  assert.equal((await own.put('/documents-files/' + B, { name: 'alvara.png', category: 'company', doc_date: '2025-12-20', title: 'Alvará 2026' })).status, 200);
  assert.equal((await own.get('/documents-files?from=2025-12-01&to=2025-12-31')).data.rows[0].title, 'Alvará 2026');
  assert.equal((await other.put('/documents-files/' + B, { name: 'x', doc_date: '2026-01-01' })).status, 404, 'outra empresa não edita');
  assert.equal((await other.get('/documents-files')).data.rows.length, 0, 'outra empresa não vê');
  const sem = (await own.post('/documents-files', { name: 'b.png', mime: 'image/png', data: PNG })).data.id;
  assert.ok((await own.get('/documents-files')).data.rows.find(f => f.id === sem).doc_date, 'sem data usa hoje');
});
