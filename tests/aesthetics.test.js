'use strict';
// Perfil Esteticista (ficha 04) / BOUT Estética: avaliação → proposta → pacote; pacote de cinco: concluir uma sessão deixa
// quatro, reagendar mantém quatro, o mesmo aparelho no mesmo horário mostra alternativas; saldo financeiro separado;
// importação de cinco sessões e quatro imagens com uma inválida (contagem por tipo, motivo, reprocessar só a rejeitada);
// imagens só com autorização; papéis (recepção, profissional, gestor) e isolamento entre empresas; perfil v2.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const BAD = 'data:image/png;base64,QUJDREVGR0g=';
let S, own, rec, pro, mgr, other, PRO, ROOM, LASER_A, LASER_B, CUST, CUST2, EV, PK, PK2, SESS1, SESS2, IMP;
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });
async function invite(role, email, name) {
  const roles = (await own.get('/team')).data.roles, inv = await own.post('/invites', { email, roleId: roles.find(r => r.key === role).id });
  const c = client(S.base); await signup(c, name, email, null, { invite: inv.data.link.split('#convite/')[1] }); return c;
}
const tomorrow = new Date(Date.now() - 3 * 36e5 + 864e5).toISOString().slice(0, 10);
const today = new Date(Date.now() - 3 * 36e5).toISOString().slice(0, 10);

before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth' });
  own = client(S.base); await signup(own, 'Dona Estética', 'dona@estetica.com', 'Estética Teste (fictícia)');
  for (const m of ['aesthetics', 'finance']) assert.equal((await own.post(`/modules/${m}/toggle`, { enabled: true, withDependencies: true })).status, 200, m);
  rec = await invite('reception', 'rec@estetica.com', 'Recepção');
  pro = await invite('professional', 'pro@estetica.com', 'Esteticista');
  mgr = await invite('manager', 'gestor@estetica.com', 'Gestor');
  other = client(S.base); await signup(other, 'Outra', 'outra@estetica.com', 'Outra Estética (fictícia)');
  const uid = (await pro.get('/bootstrap')).data.user.id;
  PRO = (await own.post('/schedule/resources', { kind: 'professional', name: 'Esteticista', user_id: uid })).data.id;
  ROOM = (await own.post('/schedule/resources', { kind: 'room', name: 'Sala 1' })).data.id;
  LASER_A = (await own.post('/schedule/resources', { kind: 'equipment', name: 'Laser A' })).data.id;
  LASER_B = (await own.post('/schedule/resources', { kind: 'equipment', name: 'Laser B' })).data.id;
  CUST = (await own.post('/customers', { name: 'Cliente Pacote (fictício)', phone: '11911112222' })).data.id;
  CUST2 = (await own.post('/customers', { name: 'Cliente Dois (fictício)' })).data.id;
  assert.ok(PRO && ROOM && LASER_A && LASER_B && CUST && CUST2);
});
after(() => S && S.stop());

test('avaliação vira proposta; recepção aceita; pacote de cinco: concluir deixa quatro, reagendar mantém quatro', async () => {
  assert.equal((await rec.post('/aesthetics/evaluations', { customer_id: CUST, findings: 'x' })).status, 403, 'recepção não registra avaliação');
  const e = await pro.post('/aesthetics/evaluations', { customer_id: CUST, complaint: 'Manchas', findings: 'Pele mista', suggestion: 'Laser', finish: true });
  assert.equal(e.status, 200, JSON.stringify(e.data)); EV = e.data.id;
  assert.equal((await pro.put('/aesthetics/evaluations/' + EV, { findings: 'mudar' })).status, 409, 'avaliação concluída não muda');
  const lr = (await rec.get('/aesthetics/evaluations')).data.rows[0];
  assert.equal(lr.findings, undefined, 'recepção não vê o conteúdo clínico');
  PK = (await pro.post(`/aesthetics/evaluations/${EV}/proposal`, { procedure: 'Laser facial', total_sessions: 5, price_cents: 50000, room_id: ROOM, equipment_id: LASER_A })).data.id;
  assert.equal((await rec.post(`/aesthetics/packages/${PK}/book`, { resource_id: PRO, date: tomorrow, time: '10:00' })).status, 409, 'proposta não agenda');
  assert.equal((await pro.post(`/aesthetics/packages/${PK}/accept`, {})).status, 403, 'profissional não fecha a venda');
  assert.equal((await rec.post(`/aesthetics/packages/${PK}/accept`, {})).status, 200);
  const b1 = await rec.post(`/aesthetics/packages/${PK}/book`, { resource_id: PRO, date: tomorrow, time: '10:00' });
  assert.equal(b1.status, 200, JSON.stringify(b1.data)); SESS1 = b1.data.id;
  const ap = (await own.get(`/schedule/appointments?from=${tomorrow}&to=${tomorrow}`)).data.appointments.find(a => a.id === b1.data.appointment_id);
  assert.equal(ap.room_id, ROOM); assert.equal(ap.equipment_id, LASER_A, 'sessão ocupa sala e aparelho na Agenda');
  const d1 = await pro.post(`/aesthetics/sessions/${SESS1}/done`, {});
  assert.equal(d1.status, 200); assert.equal(d1.data.remaining, 4);
  const d1b = await pro.post(`/aesthetics/sessions/${SESS1}/done`, {});
  assert.equal(d1b.data.remaining, 4, 'repetir "realizada" não baixa de novo');
  SESS2 = (await rec.post(`/aesthetics/packages/${PK}/book`, { resource_id: PRO, date: tomorrow, time: '11:00' })).data.id;
  assert.equal((await rec.post(`/aesthetics/sessions/${SESS2}/reschedule`, { date: tomorrow, time: '14:00' })).status, 200);
  const P = (await rec.get('/aesthetics/packages/' + PK)).data;
  assert.equal(P.remaining, 4, 'reagendar mantém quatro'); assert.equal(P.scheduled, 1); assert.equal(P.bookable, 3);
  assert.equal(P.sessions.find(s => s.id === SESS2).starts_at, `${tomorrow}T14:00`);
});

test('mesmo aparelho no mesmo horário: recusa e mostra alternativas (outro aparelho e próximos horários)', async () => {
  PK2 = (await rec.post('/aesthetics/packages', { customer_id: CUST2, procedure: 'Laser corporal', total_sessions: 3, price_cents: 30000, equipment_id: LASER_A })).data.id;
  const ROOM2 = (await own.post('/schedule/resources', { kind: 'room', name: 'Sala 2' })).data.id;
  const PRO2 = (await own.post('/schedule/resources', { kind: 'professional', name: 'Outra profissional' })).data.id;
  const r = await rec.post(`/aesthetics/packages/${PK2}/book`, { resource_id: PRO2, room_id: ROOM2, date: tomorrow, time: '14:00' });
  assert.equal(r.status, 409);
  assert.ok(r.data.alternatives.equipment.some(e => e.id === LASER_B), 'sugere o Laser B livre no mesmo horário');
  assert.ok(r.data.alternatives.times.length > 0, 'sugere próximos horários livres');
  assert.ok(!r.data.alternatives.times.includes('14:00'));
  const ok = await rec.post(`/aesthetics/packages/${PK2}/book`, { resource_id: PRO2, room_id: ROOM2, equipment_id: LASER_B, date: tomorrow, time: '14:00' });
  assert.equal(ok.status, 200, 'com a alternativa, agenda');
  assert.equal((await rec.get('/aesthetics/packages/' + PK2)).data.remaining, 3, 'agendar não gasta sessão');
});

test('saldo financeiro separado do saldo de sessões; pagamento vai ao Financeiro', async () => {
  const y = await rec.post(`/aesthetics/packages/${PK}/payments`, { amount_cents: 10000, method: 'pix' });
  assert.equal(y.status, 200); assert.equal(y.data.due_cents, 40000); assert.equal(y.data.remaining, 4, 'pagar não mexe nas sessões');
  assert.equal((await rec.post(`/aesthetics/packages/${PK}/payments`, { amount_cents: 40001, method: 'pix' })).status, 400, 'não paga mais que o saldo');
  const fe = (await own.get('/finance/entries?status=all&q=Est%C3%A9tica')).data;
  assert.ok(JSON.stringify(fe).includes('10000'), 'recebimento lançado no Financeiro');
});

test('imagens só com autorização por finalidade; recepção não vê; leitura registrada; revogar bloqueia', async () => {
  assert.equal((await pro.post(`/aesthetics/packages/${PK}/images`, { purpose: 'tracking', data: PNG })).status, 403, 'sem autorização');
  assert.equal((await rec.post(`/aesthetics/customers/${CUST}/consents`, { purpose: 'tracking', granted_by_name: 'Cliente Pacote' })).status, 200);
  const im = await pro.post(`/aesthetics/packages/${PK}/images`, { purpose: 'tracking', data: PNG, name: 'antes.png' });
  assert.equal(im.status, 200, JSON.stringify(im.data));
  assert.equal((await pro.post(`/aesthetics/packages/${PK}/images`, { purpose: 'marketing', data: PNG })).status, 403, 'outra finalidade precisa de outra autorização');
  assert.equal((await rec.get('/aesthetics/images/' + im.data.id)).status, 403, 'recepção não vê imagens');
  assert.equal((await rec.get('/aesthetics/packages/' + PK)).data.images, null);
  assert.match((await pro.get('/aesthetics/images/' + im.data.id)).data.data, /^data:image\/png;base64,/);
  assert.ok((await own.get('/audit')).data.rows.some(a => a.action === 'view' && a.entity === 'est_image'), 'leitura registrada');
  await rec.post(`/aesthetics/customers/${CUST}/consents`, { purpose: 'tracking', revoke: true });
  assert.equal((await pro.get('/aesthetics/images/' + im.data.id)).status, 403, 'revogada: não exibe');
  await rec.post(`/aesthetics/customers/${CUST}/consents`, { purpose: 'tracking', granted_by_name: 'Cliente Pacote' });
});

test('importação: cinco sessões e quatro imagens com uma inválida; contagem, motivo e reprocessar só a rejeitada', async () => {
  const C = (await own.post('/customers', { name: 'Cliente Importada (fictícia)' })).data.id;
  await own.post(`/aesthetics/customers/${C}/consents`, { purpose: 'tracking', granted_by_name: 'Cliente Importada' });
  assert.equal((await rec.post('/aesthetics/imports', {})).status, 403, 'só quem importa');
  const r = await own.post('/aesthetics/imports', {
    packages: [{ ref: 'P1', customer_name: 'Cliente Importada (fictícia)', procedure: 'Drenagem', total_sessions: 10, price_cents: 80000, paid_cents: 30000 }],
    sessions: [1, 2, 3, 4, 5].map(n => ({ package_ref: 'P1', date: `2026-11-0${n}` })),
    images: [{ package_ref: 'P1', purpose: 'tracking', name: 'a.png', data: PNG }, { package_ref: 'P1', purpose: 'tracking', name: 'b.png', data: PNG }, { package_ref: 'P1', purpose: 'tracking', name: 'c.png', data: PNG }, { package_ref: 'P1', purpose: 'tracking', name: 'quebrada.png', data: BAD }] });
  assert.equal(r.status, 200, JSON.stringify(r.data)); IMP = r.data.id;
  assert.deepEqual(r.data.counts, { package: { ok: 1, error: 0 }, session: { ok: 5, error: 0 }, image: { ok: 3, error: 1 } });
  const bad = r.data.items.find(i => i.status === 'error');
  assert.equal(bad.kind, 'image'); assert.equal(bad.ref, 'quebrada.png'); assert.match(bad.error, /corrompido|inválido/);
  assert.equal((await own.get('/aesthetics/setup')).data.import_in_review, true, 'clínica em conferência até liberar');
  const rr = await own.post(`/aesthetics/imports/${IMP}/items/${bad.id}/retry`, { data: PNG, purpose: 'tracking', name: 'quebrada.png' });
  assert.deepEqual(rr.data.counts, { package: { ok: 1, error: 0 }, session: { ok: 5, error: 0 }, image: { ok: 4, error: 0 } }, 'só o anexo rejeitado foi reprocessado');
  const pk = (await own.get(`/aesthetics/packages?customer=${C}`)).data.rows[0];
  assert.equal(pk.origin, 'import'); assert.equal(pk.remaining, 5, 'cinco sessões importadas, sem duplicar'); assert.equal(pk.due_cents, 50000);
  assert.equal((await own.post(`/aesthetics/imports/${IMP}/release`, {})).data.released, true);
  assert.equal((await own.get('/aesthetics/setup')).data.import_in_review, false);
});

test('painel Hoje e indicador sessões realizadas ÷ vendidas (gestor); sem base no período', async () => {
  const H = (await rec.get('/aesthetics/today')).data;
  assert.ok(Array.isArray(H.rooms) && H.rooms.length >= 1); assert.ok(H.updated_at);
  assert.equal((await rec.get('/aesthetics/indicators')).status, 403, 'recepção não vê receita');
  const I = (await mgr.get(`/aesthetics/indicators?from=${today}&to=${tomorrow}`)).data;
  assert.equal(I.sessions_sold, 5 + 3 + 10); assert.equal(I.sessions_done, 1 + 0 + 5);
  assert.equal(I.ratio, Math.round(6 / 18 * 100) / 100); assert.equal(I.revenue_cents, 10000);
  assert.ok(I.packages.every(p => p.id && p.sold), 'acesso aos pacotes de origem');
  await other.post('/modules/aesthetics/toggle', { enabled: true, withDependencies: true });
  assert.equal((await other.get('/aesthetics/indicators')).data.ratio, null, 'sem base no período');
});

test('isolamento: outra empresa não vê pacote, imagem, avaliação nem importação', async () => {
  const img = (await pro.get('/aesthetics/packages/' + PK)).data.images[0].id;
  assert.equal((await other.get('/aesthetics/packages/' + PK)).status, 404);
  assert.equal((await other.get('/aesthetics/images/' + img)).status, 404);
  assert.equal((await other.post(`/aesthetics/packages/${PK}/payments`, { amount_cents: 1, method: 'pix' })).status, 404);
  assert.equal((await other.post(`/aesthetics/sessions/${SESS2}/done`, {})).status, 404);
  assert.equal((await other.get('/aesthetics/imports/' + IMP)).status, 404);
  assert.equal((await other.get('/aesthetics/evaluations')).data.rows.length, 0);
});

test('perfil Esteticista v2: abre no painel Hoje da Estética', async () => {
  const o = (await other.get('/onboarding/options')).data.segments.find(s => s.key === 'estetica');
  assert.equal(o.name, 'Esteticista'); assert.equal(o.version, 2); assert.equal(o.home_module, 'aesthetics'); assert.equal(o.status, 'available');
  const r = await other.post('/onboarding/complete', { name: 'Outra Estética (fictícia)', segment: 'estetica', team_mode: 'team', theme: 'pure-white', colorMode: 'light', modules: ['aesthetics', 'schedule', 'finance'] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await other.get('/profiles')).data.current.version, 2);
});
