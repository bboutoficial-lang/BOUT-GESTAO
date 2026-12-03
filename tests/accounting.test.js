'use strict';
// BOUT Accounting: contratação pela rede (proposta + aceite explícito, sem cobrança), convite do próprio contador,
// arquivos criptografados, guias (paga e contas a pagar), obrigações mensais, solicitações, mensagens, encerrar
// vínculo, permissões e isolamento.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let S, admin, own, fin, acc, acc2, other, PRO, PRO2;
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });
const day = n => new Date(Date.now() - 3 * 36e5 + n * 864e5).toISOString().slice(0, 10);
const pdf = t => Buffer.from('%PDF-1.4 ' + t).toString('base64');
let CID;

before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'enterprise' });
  admin = client(S.base); await signup(admin, 'Equipe BOUT', 'bout@ac.com', 'BOUT');
  own = client(S.base); await signup(own, 'Dona', 'dona@ac.com', 'Empresa AC');
  for (const k of ['accounting', 'finance']) assert.equal((await own.post(`/modules/${k}/toggle`, { enabled: true, withDependencies: true })).status, 200);
  CID = (await own.get('/bootstrap')).data.company.id;
  const roles = (await own.get('/team')).data.roles, inv = await own.post('/invites', { email: 'fin@ac.com', roleId: roles.find(r => r.key === 'reception').id });
  fin = client(S.base); await signup(fin, 'Financeiro', 'fin@ac.com', null, { invite: inv.data.link.split('#convite/')[1] });
  acc = client(S.base); await signup(acc, 'Carlos Contador', 'carlos@cont.com', 'Escritório Carlos');
  acc2 = client(S.base); await signup(acc2, 'Bia Contadora', 'bia@cont.com', 'Escritório Bia');
  other = client(S.base); await signup(other, 'Outro', 'outro@ac.com', 'Outra AC'); await other.post('/modules/accounting/toggle', { enabled: true, withDependencies: true });
  PRO = (await admin.post('/admin/accounting/professionals', { email: 'carlos@cont.com', name: 'Carlos Lima', crc_number: '1SP123456', crc_uf: 'SP', firm: 'Lima Contábil' })).data.id;
  PRO2 = (await admin.post('/admin/accounting/professionals', { email: 'bia@cont.com', name: 'Bia Souza', crc_number: 'RJ-098765', crc_uf: 'RJ' })).data.id;
  assert.ok(PRO && PRO2);
});
after(() => S && S.stop());

test('contratação pela rede: pedido, encaminhamento, proposta e aceite com confirmação', async () => {
  assert.equal((await admin.post('/admin/accounting/professionals', { email: 'carlos@cont.com', name: 'Carlos', crc_number: '999999', crc_uf: 'SP' })).status, 409);
  assert.equal((await own.get('/accounting/w/overview')).status, 409, 'sem contador ainda');
  const h = await own.post('/accounting/hire', { regime: 'simples', employees: 3, notes: 'Comércio' }); assert.equal(h.status, 200, JSON.stringify(h.data));
  assert.equal((await own.post('/accounting/hire', { regime: 'simples' })).status, 409);
  assert.equal((await acc.post(`/admin/accounting/hires/${h.data.id}/assign`, { professional_id: PRO })).status, 403);
  assert.equal((await admin.post(`/admin/accounting/hires/${h.data.id}/assign`, { professional_id: PRO })).status, 200);
  assert.equal((await acc2.post(`/accounting-pro/hires/${h.data.id}/proposals`, { scope: 'Contabilidade completa', monthly_fee_cents: 50000 })).status, 404, 'só o contador encaminhado');
  const pr = await acc.post(`/accounting-pro/hires/${h.data.id}/proposals`, { scope: 'Contabilidade, fiscal e folha até 5 funcionários', monthly_fee_cents: 65000, terms: 'Todo dia 10' });
  assert.equal(pr.status, 200);
  const A = (await own.get('/accounting')).data; assert.equal(A.hires[0].proposals[0].monthly_fee_cents, 65000); assert.equal(A.summary.proposals, 1);
  assert.equal((await own.post(`/accounting/proposals/${pr.data.id}/decide`, { decision: 'accept' })).status, 400, 'confirmação explícita');
  assert.equal((await fin.post(`/accounting/proposals/${pr.data.id}/decide`, { decision: 'accept', confirm: true })).status, 403);
  assert.equal((await own.post(`/accounting/proposals/${pr.data.id}/decide`, { decision: 'accept', confirm: true })).status, 200);
  const O = (await own.get('/accounting/w/overview')).data; assert.equal(O.link.monthly_fee_cents, 65000); assert.equal(O.link.professional.name, 'Carlos Lima');
});

test('arquivos, guias, obrigações, solicitações e mensagens entre empresa e contador', async () => {
  const W = '/accounting-pro/c/' + CID;
  const up = await own.post('/accounting/w/files', { kind: 'company_doc', name: 'extrato.pdf', mime: 'application/pdf', data: pdf('extrato secreto'), competence: '2026-11', category: 'Extrato bancário' });
  assert.equal(up.status, 200, JSON.stringify(up.data));
  assert.equal((await own.post('/accounting/w/files', { kind: 'guide', name: 'g.pdf', mime: 'application/pdf', data: pdf('x') })).status, 400, 'empresa não envia guia');
  const got = (await acc.get(`${W}/files/${up.data.id}`)).data; assert.match(Buffer.from(got.data, 'base64').toString(), /extrato secreto/);
  assert.equal((await acc.post(`${W}/files`, { kind: 'guide', name: 'das.pdf', mime: 'application/pdf', data: pdf('das') })).status, 400, 'guia precisa de vencimento e valor');
  const g = await acc.post(`${W}/files`, { kind: 'guide', name: 'das-11.pdf', mime: 'application/pdf', data: pdf('das'), category: 'DAS', competence: '2026-11', due_date: day(-1), amount_cents: 45678 });
  assert.equal(g.status, 200, JSON.stringify(g.data));
  assert.equal((await own.get('/accounting')).data.summary.guides_overdue, 1);
  // guia → contas a pagar (uma vez só)
  const fe = await own.post(`/accounting/w/files/${g.data.id}/finance`, {}); assert.equal(fe.status, 200, JSON.stringify(fe.data));
  assert.equal((await own.post(`/accounting/w/files/${g.data.id}/finance`, {})).status, 409);
  const ent = (await own.get('/finance/entries?kind=expense')).data; assert.ok(JSON.stringify(ent).includes('45678'));
  assert.equal((await acc.put(`${W}/files/${g.data.id}`, { paid: true })).status, 400, 'contador não marca como paga');
  assert.equal((await own.put(`/accounting/w/files/${g.data.id}`, { paid: true })).status, 200);
  assert.equal((await own.get('/accounting')).data.summary.guides_pending, 0);
  // obrigações (mensal renova ao cumprir)
  assert.equal((await own.post('/accounting/w/obligations', { title: 'DAS', due_date: day(5) })).status, 403);
  const ob = await acc.post(`${W}/obligations`, { title: 'DAS Simples Nacional', sphere: 'federal', due_date: '2026-01-31', monthly: true }); assert.equal(ob.status, 200);
  assert.equal((await acc.put(`${W}/obligations/${ob.data.id}`, { status: 'done' })).status, 200);
  const obs = (await own.get('/accounting/w/obligations')).data.rows; assert.ok(obs.some(o => o.due_date === '2026-02-28' && o.status === 'open'), 'próximo mês (fim de fevereiro)');
  // solicitações
  const tk = await own.post('/accounting/w/tickets', { title: 'Calcular férias da Ana', body: 'Férias a partir de 10/01' }); assert.equal(tk.status, 200);
  assert.equal((await acc.put(`${W}/tickets/${tk.data.id}`, { status: 'done' })).status, 400, 'precisa responder');
  assert.equal((await acc.put(`${W}/tickets/${tk.data.id}`, { status: 'done', answer: 'Valor líquido R$ 2.345,00; recibo enviado.' })).status, 200);
  assert.equal((await own.get('/accounting/w/tickets')).data.rows[0].status, 'done');
  // mensagens
  assert.equal((await acc.post(`${W}/messages`, { body: 'Preciso das notas de entrada de novembro' })).status, 200);
  assert.equal((await own.get('/accounting')).data.summary.unread, 1);
  const msgs = (await own.get('/accounting/w/messages')).data.rows; assert.ok(msgs.some(m => m.from_pro && /notas de entrada/.test(m.body))); assert.ok(msgs.some(m => m.kind === 'event'));
  // isolamento
  assert.equal((await acc2.get(`${W}/overview`)).status, 404, 'outro contador não acessa');
  assert.equal((await other.get('/accounting/w/files')).status, 409);
  assert.equal((await acc.get('/accounting-pro/c/' + (await other.get('/bootstrap')).data.company.id + '/overview')).status, 404);
  // recepção não acessa
  assert.equal((await fin.get('/accounting/w/overview')).status, 403, 'recepção sem acesso');
});

test('encerrar vínculo e conectar o próprio contador por convite', async () => {
  assert.equal((await own.post('/accounting/connect', { email: 'bia@cont.com' })).status, 409, 'já tem contador');
  assert.equal((await own.post('/accounting/end', {})).status, 400, 'confirmação');
  assert.equal((await own.post('/accounting/end', { confirm: true })).status, 200);
  assert.equal((await acc.get('/accounting-pro/c/' + CID + '/overview')).status, 404, 'contador perde acesso');
  assert.equal((await own.post('/accounting/connect', { email: 'naoexiste@x.com' })).status, 404);
  assert.equal((await own.post('/accounting/connect', { email: 'bia@cont.com' })).status, 200);
  const L = (await acc2.get('/accounting-pro')).data; const inv = L.clients.find(c => c.status === 'pending'); assert.ok(inv);
  assert.equal((await acc2.post(`/accounting-pro/links/${inv.id}/answer`, { action: 'accept' })).status, 200);
  const O = (await acc2.get('/accounting-pro/c/' + CID + '/overview')).data; assert.equal(O.company, 'Empresa AC');
  const files = (await acc2.get('/accounting-pro/c/' + CID + '/files')).data.rows; assert.equal(files.length, 0, 'novo contador não vê arquivos do vínculo anterior');
  assert.equal((await own.get('/accounting/w/files')).data.rows.length, 2, 'a empresa continua com tudo');
});
