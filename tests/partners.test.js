'use strict';
// Jurídico e contábil com profissional parceiro: o consultor BOUT vincula; o profissional marca reuniões com o link
// e envia relatórios; a empresa vê só o que está ativo; isolamento entre empresas e entre profissionais.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let S, admin, own, other, adv, cont, cont2, CID, OID, LEG, ACC, ACC2, M1;
const signup = (c, name, email, companyName) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true });
const at = (days, hh = '10:00') => new Date(Date.now() - 3 * 36e5 + days * 864e5).toISOString().slice(0, 10) + 'T' + hh;

before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'enterprise' });
  admin = client(S.base); await signup(admin, 'Consultor BOUT', 'bout@pt.com', 'BOUT');
  own = client(S.base); await signup(own, 'Dona', 'dona@pt.com', 'Empresa PT');
  CID = (await own.get('/bootstrap')).data.company.id;
  other = client(S.base); await signup(other, 'Outro', 'outro@pt.com', 'Outra PT');
  OID = (await other.get('/bootstrap')).data.company.id;
  adv = client(S.base); await signup(adv, 'Ana Advogada', 'ana@adv.com', 'Escritório Ana');
  cont = client(S.base); await signup(cont, 'Carlos Contador', 'carlos@ct.com', 'Escritório Carlos');
  cont2 = client(S.base); await signup(cont2, 'Bia Contadora', 'bia@ct.com', 'Escritório Bia');
  LEG = (await admin.post('/admin/legal/professionals', { email: 'ana@adv.com', name: 'Ana Souza', oab_uf: 'SP', oab_number: '123456', areas: ['contratos'] })).data.id;
  ACC = (await admin.post('/admin/accounting/professionals', { email: 'carlos@ct.com', name: 'Carlos Lima', crc_number: '1SP123456', crc_uf: 'SP' })).data.id;
  ACC2 = (await admin.post('/admin/accounting/professionals', { email: 'bia@ct.com', name: 'Bia Souza', crc_number: 'RJ-098765', crc_uf: 'RJ' })).data.id;
  assert.ok(LEG && ACC && ACC2);
});
after(() => S && S.stop());

test('sem serviço ativo nada aparece; consultor vincula e a empresa vê', async () => {
  assert.equal((await own.get('/partners')).status, 403, 'serviço desligado não aparece');
  assert.equal((await own.post('/modules/accounting/toggle', { enabled: true, withDependencies: true })).status, 200);
  let P = (await own.get('/partners')).data;
  assert.deepEqual(P.services.map(s => s.service), ['accounting'], 'só o que está ativo');
  assert.equal(P.services[0].professional, null);
  assert.equal((await own.post('/admin/partners/link', { company_id: CID, service: 'accounting', professional_id: ACC })).status, 403, 'só a equipe BOUT vincula');
  assert.equal((await admin.post('/admin/partners/link', { company_id: CID, service: 'accounting', professional_id: LEG })).status, 400, 'advogado não vira contador');
  assert.equal((await admin.post('/admin/partners/link', { company_id: CID, service: 'accounting', professional_id: ACC })).status, 200);
  assert.equal((await admin.post('/admin/partners/link', { company_id: CID, service: 'accounting', professional_id: ACC })).status, 409);
  P = (await own.get('/partners')).data;
  assert.equal(P.services[0].professional.name, 'Carlos Lima'); assert.match(P.services[0].professional.credential, /CRC\/SP/);
  assert.ok(JSON.stringify((await own.get('/notifications')).data).includes('Carlos Lima'), 'empresa avisada');
  assert.equal((await own.post('/modules/legal/toggle', { enabled: true, withDependencies: true })).status, 200);
  assert.deepEqual((await own.get('/partners')).data.services.map(s => s.service).sort(), ['accounting', 'legal'], 'os dois quando os dois estão ativos');
});

test('profissional marca reunião, envia o link e o relatório; empresa entra pelo link', async () => {
  assert.equal((await own.get('/partners-pro')).status, 403);
  const L = (await cont.get('/partners-pro')).data; assert.equal(L.clients.length, 1); assert.equal(L.clients[0].company_id, CID);
  assert.equal((await cont.post(`/partners-pro/accounting/${CID}/meetings`, { title: 'Fechamento', starts_at: at(-1) })).status, 400, 'data passada');
  assert.equal((await cont.post(`/partners-pro/accounting/${CID}/meetings`, { title: 'Fechamento', starts_at: at(2), meeting_url: 'http://meet.x' })).status, 400, 'só https');
  assert.equal((await cont.post(`/partners-pro/legal/${CID}/meetings`, { title: 'X', starts_at: at(2) })).status, 403, 'contador não atua no jurídico');
  assert.equal((await cont.post(`/partners-pro/accounting/${OID}/meetings`, { title: 'X', starts_at: at(2) })).status, 404, 'empresa que não é cliente dele');
  const r = await cont.post(`/partners-pro/accounting/${CID}/meetings`, { title: 'Fechamento do mês', starts_at: at(2), duration_min: 45 });
  assert.equal(r.status, 200); M1 = r.data.id;
  let s = (await own.get('/partners')).data.services.find(x => x.service === 'accounting');
  assert.equal(s.upcoming[0].title, 'Fechamento do mês'); assert.equal(s.upcoming[0].meeting_url, null);
  assert.equal((await cont.put('/partners-pro/meetings/' + M1, { meeting_url: 'https://meet.google.com/abc-defg-hij' })).status, 200);
  s = (await own.get('/partners')).data.services.find(x => x.service === 'accounting');
  assert.equal(s.upcoming[0].meeting_url, 'https://meet.google.com/abc-defg-hij');
  assert.ok(JSON.stringify((await own.get('/notifications')).data).includes('Link da reunião enviado'));
  assert.equal((await cont2.put('/partners-pro/meetings/' + M1, { status: 'canceled' })).status, 404, 'outro contador não enxerga a reunião');
  assert.equal((await cont.post(`/partners-pro/accounting/${CID}/reports`, { title: 'Novembro' })).status, 400, 'resumo ou link');
  assert.equal((await cont.post(`/partners-pro/accounting/${CID}/reports`, { title: 'Relatório de novembro', period: '11/2026', summary: 'Impostos em dia.', url: 'https://drive.google.com/x' })).status, 200);
  s = (await own.get('/partners')).data.services.find(x => x.service === 'accounting');
  assert.equal(s.reports[0].title, 'Relatório de novembro');
  const dash = (await own.get('/dashboard')).data.data.partners.find(x => x.service === 'accounting');
  assert.equal(dash.next.id, M1); assert.equal(dash.report.title, 'Relatório de novembro');
  assert.equal((await other.get('/partners')).status, 403, 'outra empresa sem o serviço');
  assert.equal((await cont.put('/partners-pro/meetings/' + M1, { status: 'done' })).status, 200);
  s = (await own.get('/partners')).data.services.find(x => x.service === 'accounting');
  assert.equal(s.upcoming.length, 0); assert.equal(s.past[0].status, 'done');
});

test('troca de profissional e serviço desligado', async () => {
  assert.equal((await admin.post('/admin/partners/link', { company_id: CID, service: 'accounting', professional_id: ACC2 })).status, 200);
  assert.equal((await cont.get('/partners-pro')).data.clients.length, 0, 'o anterior deixa de ver');
  assert.equal((await cont2.get('/partners-pro')).data.clients.length, 1);
  assert.equal((await own.get('/partners')).data.services.find(x => x.service === 'accounting').reports.length, 1, 'histórico continua para a empresa');
  assert.equal((await own.post('/modules/accounting/toggle', { enabled: false })).status, 200);
  const c = (await cont2.get('/partners-pro')).data.clients[0]; assert.equal(c.active, false);
  assert.equal((await cont2.post(`/partners-pro/accounting/${CID}/meetings`, { title: 'X', starts_at: at(3) })).status, 409);
  assert.deepEqual((await own.get('/partners')).data.services.map(s => s.service), ['legal']);
  assert.equal((await admin.post('/admin/partners/unlink', { company_id: CID, service: 'accounting' })).status, 200);
  assert.equal((await cont2.get('/partners-pro')).data.clients.length, 0);
});
