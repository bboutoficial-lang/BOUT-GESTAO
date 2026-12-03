'use strict';
// BOUT Documents: modelos com variáveis, numeração, versões imutáveis, situação e assinatura registrada,
// prazos, restritos, arquivos, permissões e isolamento entre empresas.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let S, own, sales, rec, other, CUS, TPL, DOC;
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });
const day = (n = 0) => new Date(Date.now() - 3 * 36e5 + n * 864e5).toISOString().slice(0, 10);
async function invite(role, email, name) {
  const roles = (await own.get('/team')).data.roles, inv = await own.post('/invites', { email, roleId: roles.find(r => r.key === role).id });
  const c = client(S.base); await signup(c, name, email, null, { invite: inv.data.link.split('#convite/')[1] }); return c;
}
before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth' });
  own = client(S.base); await signup(own, 'Dona', 'dona@doc.com', 'Escritório Dona');
  assert.equal((await own.post('/modules/documents/toggle', { enabled: true, withDependencies: true })).status, 200);
  sales = await invite('sales', 'ven@doc.com', 'Vendedor');
  rec = await invite('reception', 'rec@doc.com', 'Recepção');
  other = client(S.base); await signup(other, 'Outro', 'outro@doc.com', 'Outra');
  CUS = (await own.post('/customers', { name: 'Maria Cliente', kind: 'pf', document: '12345678900', email: 'maria@x.com' })).data.id;
});
after(() => S && S.stop());

test('modelo com variáveis vira documento numerado', async () => {
  assert.equal((await rec.post('/documents-templates', { name: 'X', body: 'y' })).status, 403);
  TPL = (await sales.post('/documents-templates', { name: 'Contrato padrão', kind: 'contract', body: 'CONTRATANTE: {{cliente.nome}}, doc {{cliente.documento}}.\nCONTRATADA: {{empresa.nome}} {{empresa.cnpj}}\nValor: {{documento.valor}} até {{documento.prazo}}. Nº {{documento.numero}} {{x.y}}' })).data.id;
  assert.equal((await sales.post('/documents-templates', { name: 'contrato PADRÃO', body: 'z' })).status, 409);
  assert.equal((await sales.post('/documents', { title: 'Vazio' })).status, 400, 'sem texto e sem modelo');
  const r = await sales.post('/documents', { title: 'Contrato Maria', template_id: TPL, customer_id: CUS, value_cents: 150000, due_date: day(10) });
  assert.equal(r.status, 200); DOC = r.data.id;
  const d = (await own.get('/documents/' + DOC)).data;
  assert.equal(d.number, 1); assert.equal(d.kind, 'contract'); assert.equal(d.version, 1);
  assert.match(d.body, /CONTRATANTE: Maria Cliente, doc 12345678900/); assert.match(d.body, /Escritório Dona ________________/, 'sem CNPJ cadastrado: linha em branco');
  assert.match(d.body, /R\$\s?1\.500,00/); assert.match(d.body, /Nº 1 \{\{x\.y\}\}/, 'variável desconhecida fica como está');
  assert.equal((await sales.post('/documents', { title: 'Recibo', kind: 'receipt', body: 'Recebi' })).data && (await own.get('/documents')).data.rows.length, 2);
  assert.equal((await other.get('/documents/' + DOC)).status === 200, false, 'isolamento');
  assert.equal((await rec.get('/documents/' + DOC)).status, 200, 'recepção vê');
  assert.equal((await rec.put('/documents/' + DOC, { title: 'x', body: 'y' })).status, 403);
});

test('versões: cada mudança do texto cria versão e as antigas não mudam', async () => {
  const d = (await own.get('/documents/' + DOC)).data;
  assert.equal((await own.put('/documents/' + DOC, { title: 'Contrato Maria', kind: 'contract', customer_id: CUS, body: d.body, due_date: day(10) })).status, 200);
  assert.equal((await own.get('/documents/' + DOC)).data.version, 1, 'mesmo texto: sem versão nova');
  assert.equal((await own.put('/documents/' + DOC, { title: 'Contrato Maria', kind: 'contract', customer_id: CUS, body: d.body + '\nCláusula nova', note: 'cláusula', due_date: day(10) })).status, 200);
  const d2 = (await own.get('/documents/' + DOC)).data;
  assert.equal(d2.version, 2); assert.equal(d2.versions.length, 2); assert.equal(d2.versions[0].note, 'cláusula');
  assert.doesNotMatch((await own.get(`/documents/${DOC}/versions/1`)).data.body, /Cláusula nova/);
});

test('situação, assinatura registrada e bloqueio após assinar; duplicar', async () => {
  assert.equal((await own.post(`/documents/${DOC}/status`, { status: 'sent' })).status, 200);
  assert.equal((await own.post(`/documents/${DOC}/status`, { status: 'signed' })).status, 400, 'quem assinou é obrigatório');
  assert.equal((await own.post(`/documents/${DOC}/status`, { status: 'signed', note: 'Maria, em papel', signed_on: day(1) })).status, 400, 'data futura');
  assert.equal((await own.post(`/documents/${DOC}/status`, { status: 'signed', note: 'Maria, em papel' })).status, 200);
  assert.equal((await own.put('/documents/' + DOC, { title: 'x', body: 'y' })).status, 409);
  assert.equal((await own.post(`/documents/${DOC}/status`, { status: 'draft' })).status, 409);
  const c = await own.post(`/documents/${DOC}/duplicate`, {}); assert.equal(c.status, 200); assert.equal(c.data.number, 3);
  const cp = (await own.get('/documents/' + c.data.id)).data; assert.equal(cp.status, 'draft'); assert.match(cp.body, /Cláusula nova/);
});

test('prazos, restritos, arquivos e dashboard', async () => {
  const late = (await own.post('/documents', { title: 'Alvará', kind: 'company', body: 'Alvará de funcionamento', due_date: day(-2) })).data.id;
  assert.ok((await own.get('/documents?due=late')).data.rows.some(r => r.id === late));
  const dash = (await own.get('/dashboard')).data.data.documents; assert.equal(dash.late, 1);
  const priv = (await sales.post('/documents', { title: 'Comissões', kind: 'company', body: 'segredo', restricted: true })).data.id;
  assert.equal((await rec.get('/documents/' + priv)).status, 404, 'restrito: recepção não vê');
  assert.equal((await own.get('/documents/' + priv)).status, 200, 'dona vê restritos');
  assert.equal((await sales.get('/documents/' + priv)).status, 200, 'quem criou vê');
  const tiny = Buffer.from('%PDF-1.4 teste').toString('base64');
  assert.equal((await own.post('/documents-files', { name: 'a.exe', mime: 'application/x-msdownload', data: tiny })).status, 400);
  const f = (await own.post('/documents-files', { name: 'contrato-assinado.pdf', mime: 'application/pdf', data: tiny, document_id: DOC })).data.id;
  assert.equal((await own.get('/documents-files/' + f)).data.data, tiny);
  assert.equal((await own.get('/documents/' + DOC)).data.files.length, 1);
  const pf = (await sales.post('/documents-files', { name: 'p.pdf', mime: 'application/pdf', data: tiny, restricted: true })).data.id;
  assert.equal((await rec.get('/documents-files/' + pf)).status, 404);
  assert.equal((await other.get('/documents-files/' + f)).status === 200, false);
  assert.equal((await own.post(`/documents-files/${f}/archive`, {})).status, 200);
  assert.equal((await own.get('/documents/' + DOC)).data.files.length, 0);
});
