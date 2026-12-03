'use strict';
// CEP: busca real (aqui contra um ViaCEP falso via CEP_API_URL), validação, endereço completo no cadastro de
// clientes, variáveis de endereço nos Documentos, login obrigatório e isolamento entre empresas.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { startServer, client } = require('./helpers');

let S, F, own, other, hits = 0;
const signup = (c, name, email, companyName) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true });
const VIA = {
  '01310100': { cep: '01310-100', logradouro: 'Avenida Paulista', complemento: 'de 612 a 1510 - lado par', bairro: 'Bela Vista', localidade: 'São Paulo', uf: 'SP' },
  '99999999': { erro: 'true' },
};

before(async () => {
  F = http.createServer((req, res) => {
    hits++;
    const m = req.url.match(/^\/ws\/(\d{8})\/json\/$/);
    if (m && m[1] === '50000000') { res.writeHead(500); return res.end('falhou'); }
    res.writeHead(m ? 200 : 400, { 'content-type': 'application/json' });
    res.end(JSON.stringify(m ? VIA[m[1]] || { erro: true } : { erro: true }));
  });
  await new Promise(r => F.listen(0, r));
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth', CEP_API_URL: `http://localhost:${F.address().port}` });
  own = client(S.base); await signup(own, 'Dona', 'dona@cep.com', 'Loja CEP');
  other = client(S.base); await signup(other, 'Outro', 'outro@cep.com', 'Outra CEP');
});
after(() => { F && (F.closeAllConnections(), F.close()); S && S.stop(); });

test('busca o endereço pelo CEP (com ou sem traço) e guarda em cache', async () => {
  const r = await own.get('/cep/01310-100');
  assert.equal(r.status, 200);
  assert.deepEqual(r.data, { zip: '01310100', street: 'Avenida Paulista', district: 'Bela Vista', city: 'São Paulo', state: 'SP' });
  const n = hits; assert.equal((await own.get('/cep/01310100')).status, 200); assert.equal(hits, n, 'segunda busca vem do cache');
});

test('CEP inválido, inexistente, serviço fora do ar e sem login', async () => {
  assert.equal((await own.get('/cep/123')).status, 400);
  const nf = await own.get('/cep/99999999'); assert.equal(nf.status, 404); assert.match(nf.data.erro, /não encontrado/);
  const down = await own.get('/cep/50000000'); assert.equal(down.status, 503); assert.match(down.data.erro, /à mão/, 'nada inventado: pede para preencher');
  assert.equal((await client(S.base).get('/cep/01310100')).status, 401);
});

test('cliente com endereço completo: salva, valida e aparece na lista', async () => {
  const base = { name: 'Ana Endereço', zip: '01310-100', street: 'Avenida Paulista', number: '1000', complement: 'Sala 5', district: 'Bela Vista', city: 'São Paulo', state: 'sp' };
  assert.equal((await own.post('/customers', { ...base, zip: '0131' })).status, 400, 'CEP curto');
  assert.equal((await own.post('/customers', { ...base, state: 'XX' })).status, 400, 'UF inválida');
  const id = (await own.post('/customers', base)).data.id;
  const c = (await own.get('/customers/' + id)).data;
  assert.equal(c.zip, '01310100'); assert.equal(c.state, 'SP'); assert.equal(c.number, '1000'); assert.equal(c.complement, 'Sala 5');
  const row = (await own.get('/customers?q=Ana')).data.rows[0]; assert.equal(row.state, 'SP'); assert.equal(row.district, 'Bela Vista');
  assert.equal((await own.put('/customers/' + id, { ...base, number: '1001', zip: '' })).status, 200);
  const c2 = (await own.get('/customers/' + id)).data; assert.equal(c2.number, '1001'); assert.equal(c2.zip, null);
  assert.equal((await other.get('/customers/' + id)).status, 404, 'outra empresa não vê');
  // sem endereço continua funcionando
  assert.equal((await own.post('/customers', { name: 'Sem endereço' })).status, 200);
});

test('documento usa {{cliente.endereco}} e {{cliente.cep}}', async () => {
  assert.equal((await own.post('/modules/documents/toggle', { enabled: true, withDependencies: true })).status, 200);
  const cus = (await own.post('/customers', { name: 'Bia', zip: '01310100', street: 'Avenida Paulista', number: '50', district: 'Bela Vista', city: 'São Paulo', state: 'SP' })).data.id;
  const tpl = (await own.post('/documents-templates', { name: 'Endereço', kind: 'contract', body: 'Endereço: {{cliente.endereco}} | CEP {{cliente.cep}}' })).data.id;
  const doc = (await own.post('/documents', { title: 'Contrato Bia', template_id: tpl, customer_id: cus })).data.id;
  const d = (await own.get('/documents/' + doc)).data;
  assert.match(d.body, /Endereço: Avenida Paulista, 50 - Bela Vista - São Paulo\/SP - CEP 01310-100 \| CEP 01310-100/);
});
