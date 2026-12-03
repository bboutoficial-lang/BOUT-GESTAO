'use strict';
// BOUT Legal: solicitação, encaminhamento pela equipe BOUT (sem ver o sigiloso), proposta, contratação com aceite
// explícito (sem cobrança), prazos, mensagens, arquivos criptografados, documentos vinculados, status, permissões e isolamento.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startServer, client } = require('./helpers');

let S, admin, own, mgr, lawyer, other, PRO, RID;
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });
const day = n => new Date(Date.now() - 3 * 36e5 + n * 864e5).toISOString().slice(0, 10);

before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'enterprise' });
  admin = client(S.base); await signup(admin, 'Equipe BOUT', 'bout@lg.com', 'BOUT');           // primeiro usuário = equipe BOUT
  own = client(S.base); await signup(own, 'Dona', 'dona@lg.com', 'Empresa LG');
  for (const k of ['legal', 'documents']) assert.equal((await own.post(`/modules/${k}/toggle`, { enabled: true, withDependencies: true })).status, 200);
  const roles = (await own.get('/team')).data.roles, inv = await own.post('/invites', { email: 'ger@lg.com', roleId: roles.find(r => r.key === 'manager').id });
  mgr = client(S.base); await signup(mgr, 'Gerente', 'ger@lg.com', null, { invite: inv.data.link.split('#convite/')[1] });
  lawyer = client(S.base); await signup(lawyer, 'Dra. Ana', 'ana@adv.com', 'Escritório Ana');
  other = client(S.base); await signup(other, 'Outro', 'outro@lg.com', 'Outra LG'); await other.post('/modules/legal/toggle', { enabled: true, withDependencies: true });
});
after(() => S && S.stop());

test('empresa abre solicitação; equipe BOUT cadastra profissional e encaminha sem ver o sigiloso', async () => {
  assert.equal((await mgr.get('/legal')).status, 403, 'gestor não tem acesso por padrão');
  assert.equal((await own.post('/legal/requests', { title: 'Contrato', area: 'contratos', summary: 'curto' })).status, 400);
  const r = await own.post('/legal/requests', { title: 'Revisar contrato com fornecedor', area: 'contratos', urgency: 'high', summary: 'Revisão de contrato de fornecimento de insumos', details: 'Valor de R$ 80 mil, multa de 30% e foro em outra cidade' });
  assert.equal(r.status, 200, JSON.stringify(r.data)); RID = r.data.id;
  // equipe BOUT
  assert.equal((await lawyer.get('/legal-pro')).status, 403);
  assert.equal((await own.post('/admin/legal/professionals', { email: 'ana@adv.com', name: 'Ana', oab_number: '123456', oab_uf: 'SP', areas: ['contratos'] })).status, 403);
  assert.equal((await admin.post('/admin/legal/professionals', { email: 'ninguem@adv.com', name: 'Xavier', oab_number: '1', oab_uf: 'SP', areas: ['contratos'] })).status, 404);
  assert.equal((await admin.post('/admin/legal/professionals', { email: 'ana@adv.com', name: 'Ana', oab_number: 'abc', oab_uf: 'SP', areas: ['contratos'] })).status, 400);
  const p = await admin.post('/admin/legal/professionals', { email: 'ana@adv.com', name: 'Dra. Ana Souza', oab_number: '123456', oab_uf: 'SP', areas: ['contratos', 'societario'] });
  assert.equal(p.status, 200, JSON.stringify(p.data)); PRO = p.data.id;
  const q = (await admin.get('/legal-pro')).data; const item = q.queue.find(x => x.id === RID);
  assert.ok(item); assert.equal(item.summary, 'Revisão de contrato de fornecimento de insumos');
  assert.ok(!JSON.stringify(q).includes('multa de 30%'), 'equipe BOUT não vê os detalhes');
  assert.equal((await admin.get('/legal-pro/requests/' + RID)).status, 403, 'equipe BOUT (sem ser o profissional) não abre o caso');
  assert.equal((await admin.post(`/admin/legal/requests/${RID}/assign`, { professional_id: PRO })).status, 200);
  const boot = (await lawyer.get('/bootstrap')).data; assert.equal(boot.user.legalPro, true);
});

test('profissional vê o caso, envia proposta; empresa contrata só com confirmação', async () => {
  const mine = (await lawyer.get('/legal-pro')).data.mine; assert.equal(mine.length, 1);
  const d = (await lawyer.get('/legal-pro/requests/' + RID)).data; assert.match(d.request.details, /multa de 30%/); assert.equal(d.request.company, 'Empresa LG');
  assert.equal((await lawyer.post(`/legal-pro/requests/${RID}/status`, { status: 'in_progress' })).status, 409, 'só depois da contratação');
  assert.equal((await lawyer.post(`/legal-pro/requests/${RID}/proposals`, { scope: 'Revisão completa com parecer', fee_cents: -1 })).status, 400);
  const pr = await lawyer.post(`/legal-pro/requests/${RID}/proposals`, { scope: 'Revisão completa do contrato com parecer escrito', fee_cents: 150000, fee_terms: '50% na contratação', valid_until: day(10) });
  assert.equal(pr.status, 200, JSON.stringify(pr.data));
  assert.equal((await own.get('/legal')).data.summary.proposals, 1);
  const n = (await own.get('/notifications')).data; assert.ok(JSON.stringify(n).includes('Proposta recebida'));
  assert.equal((await own.post(`/legal/requests/${RID}/proposals/${pr.data.id}/decide`, { decision: 'accept' })).status, 400, 'exige confirmação explícita');
  assert.equal((await lawyer.post(`/legal/requests/${RID}/proposals/${pr.data.id}/decide`, { decision: 'accept', confirm: true })).status, 403, 'profissional não aceita pela empresa');
  assert.equal((await own.post(`/legal/requests/${RID}/proposals/${pr.data.id}/decide`, { decision: 'accept', confirm: true })).status, 200);
  const d2 = (await own.get('/legal/requests/' + RID)).data; assert.equal(d2.request.status, 'hired'); assert.equal(d2.proposals[0].status, 'accepted');
  assert.ok(d2.messages.some(m => /o BOUT não faz cobrança/.test(m.body)));
});

test('acompanhamento: mensagens, prazos, arquivos criptografados, documentos, status e isolamento', async () => {
  assert.equal((await own.post(`/legal/requests/${RID}/messages`, { body: 'Segue o contrato assinado pela outra parte' })).status, 200);
  assert.equal((await lawyer.post(`/legal-pro/requests/${RID}/messages`, { body: 'Recebido, analiso até sexta' })).status, 200);
  assert.equal((await own.get('/legal')).data.summary.unread, 1);
  assert.equal((await lawyer.post(`/legal-pro/requests/${RID}/events`, { kind: 'deadline', title: 'Prazo para resposta', due_at: day(2) })).status, 200);
  assert.equal((await lawyer.post(`/legal-pro/requests/${RID}/events`, { kind: 'meeting', title: 'Reunião', due_at: day(3) + 'T10:00', meeting_url: 'http://inseguro' })).status, 400);
  assert.equal((await own.get('/legal')).data.summary.deadlines_soon, 1);
  const f = await own.post(`/legal/requests/${RID}/files`, { name: 'contrato.pdf', mime: 'application/pdf', data: Buffer.from('%PDF-1.4 conteudo secreto do contrato').toString('base64') });
  assert.equal(f.status, 200, JSON.stringify(f.data));
  assert.equal((await own.post(`/legal/requests/${RID}/files`, { name: 'x.exe', mime: 'application/x-msdownload', data: 'AAAA' })).status, 400);
  const got = (await lawyer.get(`/legal-pro/requests/${RID}/files/${f.data.id}`)).data; assert.match(Buffer.from(got.data, 'base64').toString(), /conteudo secreto/);
  // nada sigiloso em texto puro no banco
  const files = fs.readdirSync(S.dir).filter(x => /\.db(-wal)?$/.test(x)); assert.ok(files.length);
  { const raw = files.map(x => fs.readFileSync(path.join(S.dir, x)).toString('latin1')).join(''); assert.ok(raw.includes('fornecimento de insumos'), 'leu o banco');
    assert.ok(!raw.includes('multa de 30%') && !raw.includes('analiso at') && !raw.includes('conteudo secreto'), 'conteúdo sigiloso criptografado'); }
  const doc = await own.post('/documents', { title: 'Contrato de fornecimento', kind: 'contract', body: 'Cláusula 1: objeto do contrato.' });
  assert.equal(doc.status, 200, JSON.stringify(doc.data));
  assert.equal((await own.post(`/legal/requests/${RID}/docs`, { document_id: doc.data.id })).status, 200);
  const vd = (await lawyer.get(`/legal-pro/requests/${RID}/docs/${doc.data.id}`)).data; assert.match(vd.body, /Cláusula 1/);
  assert.equal((await lawyer.post(`/legal-pro/requests/${RID}/status`, { status: 'canceled' })).status, 400);
  assert.equal((await lawyer.post(`/legal-pro/requests/${RID}/status`, { status: 'in_progress' })).status, 200);
  // isolamento
  assert.equal((await other.get('/legal/requests/' + RID)).status, 404);
  assert.equal((await other.get('/legal-pro/requests/' + RID)).status, 403);
  assert.equal((await lawyer.get('/legal/requests/' + RID)).status, 403, 'profissional não acessa pela rota da empresa');
  // empresa não encerra (só cancela); profissional encerra
  assert.equal((await own.post(`/legal/requests/${RID}/status`, { status: 'closed' })).status, 400);
  assert.equal((await lawyer.post(`/legal-pro/requests/${RID}/status`, { status: 'closed' })).status, 200);
  assert.equal((await own.post(`/legal/requests/${RID}/messages`, { body: 'mais uma' })).status, 409, 'encerrado');
  // profissional desativado perde o acesso
  assert.equal((await admin.put('/admin/legal/professionals/' + PRO, { active: false })).status, 200);
  assert.equal((await lawyer.get('/legal-pro/requests/' + RID)).status, 403);
});
