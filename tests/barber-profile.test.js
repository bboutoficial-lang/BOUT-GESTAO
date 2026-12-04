'use strict';
// Perfil Barbeiro (ficha 02): clube com usos por ciclo (2 resgates, o 3º vira comanda avulsa, reenvio não gasta saldo),
// dois barbeiros chamando a mesma pessoa (só um assume, a fila segue), chamar o próximo, fila organizada pelo atendente,
// regras do clube mudadas pelo gestor valendo no próximo ciclo, painel Hoje, indicador por assinante, perfil v2,
// papéis e isolamento entre empresas.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let S, own, rec, b1, b2, other, SV, PLAN, SUB, CUST, B1, B2;
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });
async function invite(role, email, name) {
  const roles = (await own.get('/team')).data.roles, inv = await own.post('/invites', { email, roleId: roles.find(r => r.key === role).id });
  const c = client(S.base); await signup(c, name, email, null, { invite: inv.data.link.split('#convite/')[1] }); return c;
}
const ticket = async (c, name, extra = {}) => { const r = await c.post('/barber/tickets', { new_customer: { name }, service_ids: [SV], ...extra }); assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data.id; };
const closeCovered = async (id, key) => own.post(`/barber/tickets/${id}/close`, { payments: [] }, key ? { 'idempotency-key': key } : undefined);

before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth' });
  own = client(S.base); await signup(own, 'Dono Barbearia', 'dono@barbeiro.com', 'Barbearia Teste (fictícia)');
  for (const m of ['barber', 'finance']) assert.equal((await own.post(`/modules/${m}/toggle`, { enabled: true, withDependencies: true })).status, 200, m);
  rec = await invite('reception', 'rec@barbeiro.com', 'Atendente');
  b1 = await invite('professional', 'b1@barbeiro.com', 'Barbeiro Um');
  b2 = await invite('professional', 'b2@barbeiro.com', 'Barbeiro Dois');
  other = client(S.base); await signup(other, 'Outra', 'outra@barbeiro.com', 'Outra Barbearia (fictícia)');
  const u1 = (await b1.get('/bootstrap')).data.user.id, u2 = (await b2.get('/bootstrap')).data.user.id;
  await own.post('/schedule/resources', { kind: 'professional', name: 'Barbeiro Um', user_id: u1 });
  await own.post('/schedule/resources', { kind: 'professional', name: 'Barbeiro Dois', user_id: u2 });
  SV = (await own.post('/schedule/services', { name: 'Corte', duration_min: 30, price_cents: 5000 })).data.id;
  B1 = (await b1.get('/barber/setup')).data.me_barber_id; B2 = (await b2.get('/barber/setup')).data.me_barber_id;
  assert.ok(B1 && B2);
  assert.equal((await own.put('/barber/barbers/' + B1, { chair: 'Cadeira 1' })).status, 200);
  assert.equal((await rec.put('/barber/barbers/' + B2, { chair: 'Cadeira 2' })).status, 403, 'atendente não mexe no cadastro do barbeiro');
  await own.put('/barber/barbers/' + B2, { chair: 'Cadeira 2' });
});
after(() => S && S.stop());

test('clube: dois cortes no ciclo = dois resgates; o terceiro abre comanda avulsa; reenvio do 2º não gasta saldo', async () => {
  assert.equal((await rec.post('/barber/plans', { name: 'Dois cortes', price_cents: 8990, uses_per_month: 2, service_ids: [SV] })).status, 403, 'atendente não cria regra do clube');
  PLAN = (await own.post('/barber/plans', { name: 'Dois cortes', price_cents: 8990, uses_per_month: 2, service_ids: [SV] })).data.id;
  const s = await rec.post('/barber/subscriptions', { new_customer: { name: 'Assinante Fictício', phone: '11900001111' }, plan_id: PLAN });
  assert.equal(s.status, 200); SUB = s.data.id;
  CUST = (await own.get('/barber/subscriptions')).data.rows.find(x => x.id === SUB).customer_id;
  const t1 = await ticket(rec, 'x', { new_customer: undefined, customer_id: CUST, barber_id: B1 });
  // a fila mostra o benefício disponível no ciclo
  let day = (await rec.get('/barber/day')).data;
  const q = day.tickets.find(t => t.id === t1);
  assert.deepEqual([q.club.left, q.club.uses_per_month, q.club.available], [2, 2, true]);
  assert.ok(day.updated_at, 'fila com o horário da última atualização');
  assert.equal((await closeCovered(t1)).status, 200, '1º resgate');
  const t2 = await ticket(rec, 'x', { new_customer: undefined, customer_id: CUST, barber_id: B1 });
  const r2 = await closeCovered(t2, 'resgate-2-assinante'), r2b = await closeCovered(t2, 'resgate-2-assinante');
  assert.equal(r2.status, 200); assert.equal(r2b.status, 200); assert.deepEqual(r2b.data, r2.data, 'reenvio devolve o mesmo resultado');
  assert.equal((await closeCovered(t2)).status, 409, 'sem a chave, fechar de novo é recusado');
  let sub = (await own.get('/barber/subscriptions')).data.rows.find(x => x.id === SUB);
  assert.equal(sub.used, 2, 'saldo conservado: dois usos');
  // terceiro: o clube não cobre mais, vira comanda avulsa
  const t3 = await ticket(rec, 'x', { new_customer: undefined, customer_id: CUST, barber_id: B1 });
  day = (await rec.get('/barber/day')).data;
  assert.equal(day.tickets.find(t => t.id === t3).club.available, false);
  assert.equal((await own.post(`/barber/tickets/${t3}/preview`, {})).data.total_cents, 5000);
  assert.equal((await closeCovered(t3)).status, 400, 'precisa de pagamento');
  assert.equal((await own.post(`/barber/tickets/${t3}/close`, { payments: [{ method: 'pix', amount_cents: 5000 }] })).status, 200);
  sub = (await own.get('/barber/subscriptions')).data.rows.find(x => x.id === SUB);
  assert.equal(sub.used, 2);
});

test('dois barbeiros chamam a mesma pessoa ao mesmo tempo: só um assume e a fila segue', async () => {
  const a = await ticket(rec, 'Cliente A (fictício)'), b = await ticket(rec, 'Cliente B (fictício)');
  const [x, y] = await Promise.all([b1.post(`/barber/tickets/${a}/start`, { barber_id: B1 }), b2.post(`/barber/tickets/${a}/start`, { barber_id: B2 })]);
  assert.deepEqual([x.status, y.status].sort(), [200, 409], 'só um assume');
  assert.match((x.status === 409 ? x : y).data.erro, /já foi chamado/);
  const day = (await rec.get('/barber/day')).data;
  const A = day.tickets.find(t => t.id === a), B = day.tickets.find(t => t.id === b);
  assert.equal(A.status, 'in_service'); assert.ok(A.started_by, 'autoria de quem chamou');
  assert.equal(B.status, 'waiting'); assert.equal(B.position, 1, 'o seguinte continua na fila, agora em 1º');
  // quem perdeu a disputa chama o próximo: recebe B; tocar de novo não chama ninguém duas vezes
  const loser = x.status === 409 ? b1 : b2;
  const n1 = await loser.post('/barber/call-next', {}, { 'idempotency-key': 'chamar-proximo-0001' });
  const n2 = await loser.post('/barber/call-next', {}, { 'idempotency-key': 'chamar-proximo-0001' });
  assert.equal(n1.status, 200); assert.equal(n1.data.id, b); assert.deepEqual(n2.data, n1.data, 'repetição devolve o mesmo cliente');
  assert.equal((await rec.post('/barber/call-next', { barber_id: B1, force: true })).status, 404, 'ninguém mais aguardando');
  for (const id of [a, b]) await own.post(`/barber/tickets/${id}/cancel`, { reason: 'teste' });
});

test('atendente organiza a fila; painel Hoje mostra próximo, benefícios e cadeiras', async () => {
  const c1 = await ticket(rec, 'Primeiro (fictício)'), c2 = await ticket(rec, 'Segundo (fictício)');
  const c3 = await ticket(rec, 'Assinante na fila', { new_customer: undefined, customer_id: CUST, barber_id: B1 });
  assert.equal((await rec.post(`/barber/tickets/${c2}/move`, { dir: 'up' })).status, 200);
  let w = (await rec.get('/barber/day')).data.tickets.filter(t => t.status === 'waiting');
  assert.deepEqual(w.map(t => t.id), [c2, c1, c3]);
  const H = (await b1.get('/barber/today')).data;
  assert.equal(H.next.id, c2); assert.equal(H.waiting, 3);
  assert.deepEqual(H.benefits, [], 'assinante já usou os dois cortes do ciclo');
  assert.equal(H.chairs.length >= 2, true); assert.ok(H.chairs.some(c => c.chair === 'Cadeira 1' && c.free));
  // barbeiro chama: vai o primeiro da fila organizada; cadeira dele fica ocupada
  assert.equal((await b1.post('/barber/call-next', {})).data.id, c2);
  const H2 = (await rec.get('/barber/today')).data;
  assert.equal(H2.chairs.find(c => c.barber_id === B1).free, false); assert.equal(H2.free_chairs, H.free_chairs - 1);
  for (const id of [c1, c2, c3]) await own.post(`/barber/tickets/${id}/cancel`, { reason: 'teste' });
});

test('gestor muda regras do clube: valem no próximo ciclo para quem já assina', async () => {
  assert.equal((await rec.put('/barber/plans/' + PLAN, { name: 'Dois cortes', price_cents: 9990, uses_per_month: 4, service_ids: [SV] })).status, 403);
  const r = await own.put('/barber/plans/' + PLAN, { name: 'Clube Corte', price_cents: 9990, uses_per_month: 4, service_ids: [SV] });
  assert.equal(r.status, 200); assert.match(r.data.applies_from, /^\d{4}-\d{2}$/);
  const p = (await own.get('/barber/setup')).data.plans.find(x => x.id === PLAN);
  assert.equal(p.name, 'Clube Corte', 'nome muda na hora');
  assert.equal(p.uses_per_month, 2); assert.equal(p.price_cents, 8990, 'ciclo atual segue como foi vendido');
  assert.equal(p.pending.uses_per_month, 4); assert.equal(p.pending.price_cents, 9990); assert.equal(p.pending.from, r.data.applies_from);
  const sub = (await own.get('/barber/subscriptions')).data.rows.find(x => x.id === SUB);
  assert.equal(sub.uses_per_month, 2);
  assert.ok((await own.get('/audit')).data.rows.some(a => a.action === 'schedule_rules'), 'mudança registrada com autor e horário');
});

test('indicador: utilizações do clube por assinante ativo, com origem; sem assinantes = sem base', async () => {
  const today = new Date(Date.now() - 3 * 36e5).toISOString().slice(0, 10);
  const I = (await own.get(`/barber/indicators?from=${today}&to=${today}`)).data.club_usage;
  assert.equal(I.uses, 2); assert.equal(I.subscribers, 1); assert.equal(I.per_subscriber, 2);
  assert.equal(I.origin.length, 2); assert.ok(I.origin.every(o => o.uses === 1 && o.number));
  assert.equal((await rec.get('/barber/indicators')).status, 403, 'atendente não vê indicadores financeiros');
  await other.post('/modules/barber/toggle', { enabled: true, withDependencies: true });
  assert.equal((await other.get('/barber/indicators')).data.club_usage.per_subscriber, null, 'sem base no período');
});

test('isolamento: outra empresa não vê nem mexe na fila, comandas e clube', async () => {
  const t = await ticket(rec, 'Isolado (fictício)');
  assert.equal((await other.get('/barber/tickets/' + t)).status, 404);
  assert.notEqual((await other.post(`/barber/tickets/${t}/start`, {})).status, 200);
  assert.notEqual((await other.post(`/barber/tickets/${t}/move`, { dir: 'up' })).status, 200);
  assert.equal((await other.get('/barber/day')).data.tickets.length, 0);
  assert.equal((await other.get('/barber/today')).data.waiting, 0);
  assert.equal((await other.put('/barber/plans/' + PLAN, { name: 'X', price_cents: 1, service_ids: [] })).status, 404);
});

test('perfil Barbeiro v2: abre na Fila de hoje, com versão e solo/equipe', async () => {
  const o = (await other.get('/onboarding/options')).data.segments.find(s => s.key === 'barbearia');
  assert.equal(o.version, 2); assert.equal(o.status, 'available'); assert.equal(o.home, 'barbearia?aba=fila'); assert.equal(o.home_module, 'barber');
  const r = await other.post('/onboarding/complete', { name: 'Outra Barbearia (fictícia)', segment: 'barbearia', team_mode: 'solo', theme: 'bout-original', colorMode: 'auto', modules: ['barber', 'schedule'] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const P = (await other.get('/profiles')).data.current;
  assert.equal(P.key, 'barbearia'); assert.equal(P.version, 2); assert.equal(P.team_mode, 'solo');
  assert.ok((await other.get('/bootstrap')).data.modules.find(m => m.key === 'barber').active);
});
