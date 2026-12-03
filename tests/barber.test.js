'use strict';
// BOUT Barber: fila (avulso e agendamento, uma vez só), atendimento, comanda com serviço e produto (baixa no estoque),
// fechamento com pagamento dividido (soma obrigatória), clube de assinatura (cobertura e limite mensal, cobrança do mês
// uma vez só), comissões + gorjetas pagas pelo Finance, cancelamento, clientes sumidos, indicadores, permissões e isolamento.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let S, own, rec, barb, fin, other, RES, BB, SV1, SV2, PROD, T1, CUST;
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });
const day = (n = 0) => new Date(Date.now() - 3 * 36e5 + n * 864e5).toISOString().slice(0, 10);
async function invite(role, email, name) {
  const roles = (await own.get('/team')).data.roles, inv = await own.post('/invites', { email, roleId: roles.find(r => r.key === role).id });
  const c = client(S.base); await signup(c, name, email, null, { invite: inv.data.link.split('#convite/')[1] }); return c;
}
before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth' });
  own = client(S.base);
  await signup(own, 'Beto Barbeiro', 'beto@bb.com', 'Barbearia do Beto');
  for (const m of ['barber', 'finance', 'stock']) assert.equal((await own.post(`/modules/${m}/toggle`, { enabled: true, withDependencies: true })).status, 200, m);
  rec = await invite('reception', 'rec@bb.com', 'Recepção');
  barb = await invite('professional', 'lu@bb.com', 'Lucas Barbeiro');
  fin = await invite('finance', 'fin@bb.com', 'Financeiro');
  other = client(S.base); await signup(other, 'Outro', 'outro@bb.com', 'Outra');
  RES = (await own.get('/schedule/setup')).data.resources.find(r => r.kind === 'professional').id;
  SV1 = (await own.post('/schedule/services', { name: 'Corte', duration_min: 30, price_cents: 5000 })).data.id;
  SV2 = (await own.post('/schedule/services', { name: 'Barba', duration_min: 30, price_cents: 4000 })).data.id;
  PROD = (await own.post('/stock/products', { name: 'Pomada', sku: 'POM-1', unit: 'UN', price_cents: 3000, initial_qty_m: 5000, initial_cost_cents: 1000 })).data.id;
});
after(() => S && S.stop());

test('barbeiros e comissões', async () => {
  const st = (await own.get('/barber/setup')).data;
  BB = st.barbers.find(b => b.resource_id === RES).id; assert.ok(BB, 'barbeiro criado a partir da agenda');
  assert.equal(st.products.length, 1); assert.equal(st.services.length, 2);
  assert.equal((await rec.put('/barber/barbers/' + BB, { service_bp: 5000 })).status, 403, 'recepção não muda comissão');
  assert.equal((await own.put('/barber/barbers/' + BB, { service_bp: 5000, product_bp: 1000 })).status, 200);
  // visão do barbeiro: o usuário ligado ao profissional da agenda é reconhecido como barbeiro
  assert.equal((await barb.get('/barber/setup')).data.me_barber_id, null);
  const lu = (await barb.get('/bootstrap')).data.user.id, R2 = (await own.post('/schedule/resources', { kind: 'professional', name: 'Lucas', user_id: lu })).data.id;
  const S2 = (await barb.get('/barber/setup')).data; assert.equal(S2.barbers.find(b => b.id === S2.me_barber_id).resource_id, R2);
  const w = (await barb.post('/barber/tickets', { new_customer: { name: 'Teste Lucas' }, barber_id: S2.me_barber_id })).data.id;
  assert.equal((await barb.post(`/barber/tickets/${w}/start`, {})).status, 200, 'barbeiro inicia o próprio atendimento');
  assert.equal((await barb.post(`/barber/tickets/${w}/cancel`, { reason: 'teste' })).status, 200);
});

test('fila, agendamento, atendimento e fechamento', async () => {
  const w = await rec.post('/barber/tickets', { new_customer: { name: 'Caio Avulso', phone: '11966665555' }, service_ids: [SV1] });
  assert.equal(w.status, 200);
  await own.put('/schedule/hours', { resource_id: RES, intervals: [0, 1, 2, 3, 4, 5, 6].map(w => ({ weekday: w, start: '00:00', end: '23:59' })) });
  const ap = await own.post('/schedule/appointments', { resource_id: RES, date: day(), time: '10:00', duration_min: 30, service_id: SV1, new_customer: { name: 'Davi Agendado', phone: '11955554444' } });
  assert.equal(ap.status, 200, JSON.stringify(ap.data)); const A = ap.data.ids[0];
  let D0 = (await rec.get('/barber/day')).data;
  const live = x => x.tickets.filter(t => t.status !== 'canceled');
  assert.equal(D0.appointments.length, 1); assert.equal(live(D0).length, 1); assert.equal(live(D0)[0].position, 1);
  const a = await rec.post('/barber/tickets', { appointment_id: A });
  assert.equal(a.status, 200); T1 = a.data.id;
  assert.equal((await rec.post('/barber/tickets', { appointment_id: A })).status, 409, 'agendamento entra na fila uma vez');
  D0 = (await rec.get('/barber/day')).data; assert.equal(D0.appointments.length, 0); assert.equal(live(D0).length, 2);
  assert.equal((await rec.post(`/barber/tickets/${T1}/start`)).status, 200, 'barbeiro vem do agendamento');
  assert.equal((await rec.post(`/barber/tickets/${T1}/items`, { kind: 'product', product_id: PROD, qty: 2 })).status, 200);
  const pv = (await rec.post(`/barber/tickets/${T1}/preview`, { tip_cents: 1000 })).data;
  assert.equal(pv.subtotal_cents, 11000); assert.equal(pv.total_cents, 11000, 'barbearia não usa gorjeta');
  assert.equal((await rec.post(`/barber/tickets/${T1}/close`, { payments: [{ method: 'pix', amount_cents: 5000 }] })).status, 400, 'pagamentos precisam somar o total');
  assert.equal((await rec.post(`/barber/tickets/${T1}/close`, { discount_cents: 20000, payments: [] })).status, 400, 'desconto maior que os itens');
  const c = await rec.post(`/barber/tickets/${T1}/close`, { payments: [{ method: 'pix', amount_cents: 6000 }, { method: 'credit', amount_cents: 5000 }] });
  assert.equal(c.status, 200); assert.equal(c.data.total_cents, 11000);
  assert.equal((await rec.post(`/barber/tickets/${T1}/close`, { payments: [] })).status, 409, 'não fecha duas vezes');
  assert.equal((await own.get('/schedule/appointments/' + A)).data.status, 'done', 'agenda marcada como realizada');
  const p = (await own.get('/stock/products')).data.rows.find(x => x.id === PROD); assert.equal(p.qty_m, 3000, 'baixa de 2 pomadas no estoque');
  const t = (await rec.get('/barber/tickets/' + T1)).data; assert.equal(t.payments.length, 2); assert.equal(t.status, 'closed');
  CUST = t.customer_id;
  // cancela o avulso
  assert.equal((await rec.post(`/barber/tickets/${w.data.id}/cancel`, { reason: 'Desistiu' })).status, 200);
  assert.equal((await rec.post(`/barber/tickets/${w.data.id}/start`, { barber_id: BB })).status, 409);
  assert.notEqual((await other.get('/barber/tickets/' + T1)).status, 200, 'isolamento entre empresas');
});

test('clube de assinatura: cobertura, limite do mês e cobrança', async () => {
  assert.equal((await rec.post('/barber/plans', { name: 'Clube', price_cents: 8990, uses_per_month: 1, service_ids: [SV2] })).status, 403, 'recepção não cria plano');
  const PL = (await own.post('/barber/plans', { name: 'Barba do mês', price_cents: 8990, uses_per_month: 1, service_ids: [SV2] })).data.id;
  assert.equal((await rec.post('/barber/subscriptions', { customer_id: CUST, plan_id: PL })).status, 200, 'recepção vende assinatura');
  assert.equal((await rec.post('/barber/subscriptions', { customer_id: CUST, plan_id: PL })).status, 409, 'uma assinatura ativa por cliente');
  const t2 = (await rec.post('/barber/tickets', { customer_id: CUST, barber_id: BB, service_ids: [SV2] })).data.id;
  const pv = (await rec.post(`/barber/tickets/${t2}/preview`, {})).data;
  assert.equal(pv.total_cents, 0); assert.equal(pv.subscription.covered_items, 1); assert.equal(pv.subscription.uses_left_after, 0);
  assert.equal((await rec.post(`/barber/tickets/${t2}/close`, { payments: [] })).status, 200);
  const t3 = (await rec.post('/barber/tickets', { customer_id: CUST, barber_id: BB, service_ids: [SV2] })).data.id;
  assert.equal((await rec.post(`/barber/tickets/${t3}/preview`, {})).data.total_cents, 4000, 'limite do mês atingido');
  assert.equal((await rec.post(`/barber/tickets/${t3}/close`, { payments: [{ method: 'cash', amount_cents: 4000 }] })).status, 200);
  const subs = (await rec.get('/barber/subscriptions')).data.rows; assert.equal(subs[0].used, 1); assert.equal(subs[0].charged, false);
  assert.equal((await rec.post('/barber/subscriptions/charge', {})).status, 403, 'recepção não gera cobrança');
  const ch = (await fin.post('/barber/subscriptions/charge', {})).data; assert.equal(ch.charges, 1); assert.equal(ch.total_cents, 8990);
  assert.equal((await fin.post('/barber/subscriptions/charge', {})).data.charges, 0, 'cobra uma vez por mês');
  assert.equal((await rec.get('/barber/subscriptions')).data.rows[0].charged, true);
  assert.equal((await rec.post(`/barber/subscriptions/${subs[0].id}/cancel`, { reason: 'Mudou de cidade' })).status, 200, 'cancelamento simples');
});

test('comissões, indicadores e clientes sumidos', async () => {
  const P = (await fin.get('/barber/payouts')).data.pending.find(x => x.id === BB);
  // T1: corte 50% de 5000 + pomadas 10% de 6000; clube: barba 50% de 4000 (preço de tabela); avulsa: 50% de 4000
  assert.equal(P.commission_cents, 2500 + 600 + 2000 + 2000); assert.equal(P.amount_cents, 7100);
  assert.equal((await rec.get('/barber/payouts')).status, 403);
  const pay = await fin.post('/barber/payouts', { barber_id: BB }); assert.equal(pay.status, 200); assert.ok(pay.data.fin_entry_id);
  assert.equal((await fin.post('/barber/payouts', { barber_id: BB })).status, 409, 'não paga duas vezes');
  const I = (await fin.get('/barber/indicators')).data;
  assert.equal(I.tickets, 3); assert.equal(I.revenue_cents, 11000 + 0 + 4000); assert.equal(I.tips_cents, 0); assert.equal(I.club_active, 0);
  assert.equal((await rec.get('/barber/lost?days=30')).data.rows.length, 0, 'todos vieram hoje');
  assert.equal((await rec.get('/barber/indicators')).status, 403);
});
