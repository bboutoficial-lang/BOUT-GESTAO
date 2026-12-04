'use strict';
// Universo BOUT: central dos serviços (estado por plano, módulo e permissão), Meus serviços e solicitações,
// Benefícios da assinatura, inscrição em lives e compromissos BOUT na Agenda. Isolamento entre empresas.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let S, bout, own, rec, other, A, B, LV;
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });
const day = n => new Date(Date.now() - 3 * 36e5 + n * 864e5).toISOString().slice(0, 10);
const later = h => new Date(Date.now() - 3 * 36e5 + h * 36e5).toISOString().slice(0, 16);
async function invite(owner, role, email, name) {
  const roles = (await owner.get('/team')).data.roles, inv = await owner.post('/invites', { email, roleId: roles.find(r => r.key === role).id });
  const c = client(S.base); assert.equal((await signup(c, name, email, null, { invite: inv.data.link.split('#convite/')[1] })).status, 200); return c;
}
const svc = (U, k) => U.services.find(s => s.key === k);

before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth' });
  bout = client(S.base); await signup(bout, 'Equipe BOUT', 'equipe@uv.com', 'BOUT');
  own = client(S.base); await signup(own, 'Dona A', 'dona@a.com', 'Empresa A');
  A = (await own.get('/api/auth/me')).data.activeCompanyId;
  for (const m of ['consulting', 'live', 'schedule', 'academy']) assert.equal((await own.post(`/modules/${m}/toggle`, { enabled: true, withDependencies: true })).status, 200, m);
  rec = await invite(own, 'reception', 'rec@a.com', 'Recepção');
  other = client(S.base); await signup(other, 'Dona B', 'dona@b.com', 'Empresa B');
  B = (await other.get('/api/auth/me')).data.activeCompanyId;
  await other.post('/modules/consulting/toggle', { enabled: true, withDependencies: true });
});
after(() => S && S.stop());

test('cards: liberado, outro plano, desligado e sem permissão', async () => {
  const U = (await own.get('/universe')).data;
  assert.deepEqual(U.services.map(s => s.key), ['consulting', 'academy', 'live', 'legal', 'accounting'], 'cinco serviços');
  assert.equal(svc(U, 'consulting').state, 'ok'); assert.ok(svc(U, 'consulting').info.quota, 'consultoria mostra o que o plano inclui');
  assert.equal(svc(U, 'legal').state, 'plan'); assert.equal(svc(U, 'legal').min_plan, 'BOUT ENTERPRISE'); assert.equal(svc(U, 'legal').info, null);
  assert.equal(svc(U, 'accounting').state, 'plan');
  assert.equal(U.live_now, false, 'sem live no ar, sem indicador');
  const R = (await rec.get('/universe')).data;
  assert.equal(svc(R, 'consulting').state, 'noperm', 'recepção não tem consulting.view');
  assert.equal(svc(R, 'consulting').info, null, 'nada da consultoria vaza para quem não tem permissão');
  assert.equal(svc(R, 'live').state, 'ok');
  assert.equal((await bout.put(`/admin/companies/${B}/plan`, { planId: 'start' })).status, 200);
  const Bs = (await other.get('/universe')).data;
  assert.equal(svc(Bs, 'live').state, 'plan', 'Start não tem Lives'); assert.equal(svc(Bs, 'live').min_plan, 'BOUT GROWTH');
  assert.equal(svc(Bs, 'academy').state, 'off', 'Academy está no plano mas o módulo está desligado');
});

test('consultoria na Agenda e em Meus serviços; isolamento entre empresas', async () => {
  const m = await own.post('/consulting/meetings', { mode: 'online', topic: 'Precificação' }); assert.equal(m.status, 200, JSON.stringify(m.data));
  const mb = await other.post('/consulting/meetings', { mode: 'online', topic: 'Segredo da B' }); assert.equal(mb.status, 200);
  assert.equal((await bout.put(`/admin/consulting/c/${A}/meetings/${m.data.id}/schedule`, { starts_at: day(2) + 'T10:00', meeting_url: 'https://meet.google.com/abc-defg-hij' })).status, 200);
  const ag = (await own.get(`/schedule/appointments?from=${day(0)}&to=${day(6)}`)).data;
  const it = ag.bout.find(x => x.kind === 'consulting'); assert.ok(it, 'reunião de consultoria aparece na Agenda');
  assert.equal(it.starts_at, day(2) + 'T10:00'); assert.equal(it.url, 'https://meet.google.com/abc-defg-hij'); assert.equal(it.href, '#/consultoria?aba=reunioes');
  assert.ok(!(await rec.get(`/schedule/appointments?from=${day(0)}&to=${day(6)}`)).data.bout.some(x => x.kind === 'consulting'), 'recepção não vê a consultoria na agenda');
  const Sv = (await own.get('/universe/services')).data;
  assert.ok(Sv.consulting.some(x => x.title === 'Precificação' && x.status === 'Agendada'));
  assert.ok(!JSON.stringify(Sv).includes('Segredo da B'), 'nada da empresa B');
  assert.ok(!JSON.stringify((await own.get('/universe')).data).includes('Segredo da B'));
  assert.deepEqual((await rec.get('/universe/services')).data.consulting, [], 'sem permissão, sem consultorias');
  const U = (await own.get('/universe')).data; assert.equal(svc(U, 'consulting').info.next.topic, 'Precificação');
});

test('lives: inscrição vai para a Agenda, não duplica, cancela; ao vivo acende o indicador', async () => {
  const r = await bout.post('/admin/live', { title: 'Mentoria coletiva', starts_at: later(3), host: 'Pedro', min_plan: 'growth' }); assert.equal(r.status, 200); LV = r.data.id;
  assert.equal((await own.post(`/live/${LV}/register`, {})).data.registered, true);
  assert.equal((await own.post(`/live/${LV}/register`, {})).status, 200, 'repetir não falha');
  const L = (await own.get('/live')).data; assert.equal(L.upcoming.find(e => e.id === LV).registered, true);
  const from = later(3).slice(0, 10), ag = (await own.get(`/schedule/appointments?from=${from}&to=${from}`)).data;
  assert.equal(ag.bout.filter(x => x.kind === 'live').length, 1, 'live inscrita na Agenda, uma vez só');
  assert.ok(!(await rec.get(`/schedule/appointments?from=${from}&to=${from}`)).data.bout.some(x => x.kind === 'live'), 'inscrição é de cada pessoa');
  assert.equal((await other.post(`/live/${LV}/register`, {})).status, 403, 'Start sem Lives');
  assert.equal((await own.post(`/live/${LV}/register`, { on: false })).data.registered, false);
  assert.ok(!(await own.get(`/schedule/appointments?from=${from}&to=${from}`)).data.bout.some(x => x.kind === 'live'), 'cancelou, saiu da Agenda');
  await bout.put('/admin/live/' + LV, { title: 'Mentoria coletiva', starts_at: later(3), host: 'Pedro', min_plan: 'growth', stream_url: 'https://www.youtube.com/live/abcdefghijk' });
  assert.equal((await bout.put('/admin/live/' + LV, { action: 'start' })).status, 200);
  const U = (await own.get('/universe')).data; assert.equal(U.live_now, true); assert.equal(svc(U, 'live').info.live.id, LV);
  assert.equal((await other.get('/universe')).data.live_now, false, 'quem não tem Lives não vê o indicador');
});

test('benefícios da assinatura', async () => {
  const Bn = (await own.get('/universe/benefits')).data;
  assert.equal(Bn.plan.id, 'growth'); assert.ok(Bn.benefits.length > 0);
  assert.ok(Bn.included.find(s => s.key === 'consulting').detail.includes('Consultoria'), 'consultoria do plano');
  assert.equal(Bn.included.find(s => s.key === 'legal').state, 'plan');
  assert.ok(Array.isArray(Bn.usage)); assert.equal(Bn.next_plan, 'BOUT ENTERPRISE');
  assert.equal((await other.get('/universe/benefits')).data.plan.id, 'start');
});
