'use strict';
// Agenda individual, ganhos por profissional e visão exclusiva da proprietária (testes obrigatórios do complemento).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let S, bout, own, ana, bruno, ownB, rec, A, B, R = {}, SVC;
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });
const day = n => new Date(Date.now() - 3 * 36e5 + n * 864e5).toISOString().slice(0, 10);
const TODAY = day(0), FUT = day(7);
async function invite(owner, role, email, name) {
  const roles = (await owner.get('/team')).data.roles, inv = await owner.post('/invites', { email, roleId: roles.find(r => r.key === role).id });
  const c = client(S.base); assert.equal((await signup(c, name, email, null, { invite: inv.data.link.split('#convite/')[1] })).status, 200); return c;
}
const sum = rows => rows.reduce((a, r) => a + r.amount_cents, 0);
before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth' });
  bout = client(S.base); await signup(bout, 'Equipe BOUT', 'equipe@bout.com', 'BOUT');
  own = client(S.base); await signup(own, 'Carla Dona', 'carla@salao.com', 'Salão A');
  A = (await own.get('/api/auth/me')).data.activeCompanyId;
  assert.equal((await own.post('/modules/schedule/toggle', { enabled: true, withDependencies: true })).status, 200);
  ana = await invite(own, 'professional', 'ana@salao.com', 'Ana');
  bruno = await invite(own, 'professional', 'bruno@salao.com', 'Bruno');
  rec = await invite(own, 'reception', 'rec@salao.com', 'Recepção');
  const users = (await own.get('/members')).data, uid = n => users.find(u => u.name === n).id;
  await own.get('/schedule/setup');
  for (const [k, kind, name, user] of [['ana', 'professional', 'Ana', uid('Ana')], ['bruno', 'professional', 'Bruno', uid('Bruno')], ['s1', 'room', 'Sala 1'], ['s2', 'room', 'Sala 2']]) {
    const r = await own.post('/schedule/resources', { kind, name, user_id: user }); assert.equal(r.status, 200, JSON.stringify(r.data)); R[k] = r.data.id;
  }
  SVC = (await own.post('/schedule/services', { name: 'Coloração', duration_min: 60, price_cents: 20000 })).data.id;
  ownB = client(S.base); await signup(ownB, 'Dona B', 'dona@b.com', 'Empresa B');
  B = (await ownB.get('/api/auth/me')).data.activeCompanyId;
  await ownB.post('/modules/schedule/toggle', { enabled: true, withDependencies: true }); await ownB.get('/schedule/setup');
});
after(() => S && S.stop());

test('2) agenda da equipe: duas reservas às 14h em salas diferentes; sala dupla não ocupa duas vezes', async () => {
  const a1 = await own.post('/schedule/appointments', { resource_id: R.ana, room_id: R.s1, date: FUT, time: '14:00', duration_min: 60, title: 'Corte', price_cents: 9000, force: true });
  const b1 = await own.post('/schedule/appointments', { resource_id: R.bruno, room_id: R.s2, date: FUT, time: '14:00', duration_min: 60, title: 'Escova', price_cents: 6000, force: true });
  assert.equal(a1.status, 200); assert.equal(b1.status, 200);
  R.a1 = a1.data.ids[0]; R.b1 = b1.data.ids[0];
  const team = (await own.get(`/team/agenda?from=${FUT}&to=${FUT}`)).data;
  assert.deepEqual(team.appointments.map(x => x.resource_id).sort(), [R.ana, R.bruno].sort(), 'a proprietária vê as duas');
  assert.ok(team.appointments.every(x => !('notes' in x)), 'visão administrativa sem anotações');
  const mineA = (await ana.get(`/me/agenda?from=${FUT}&to=${FUT}`)).data.appointments, mineB = (await bruno.get(`/me/agenda?from=${FUT}&to=${FUT}`)).data.appointments;
  assert.deepEqual(mineA.map(x => x.id), [R.a1]); assert.deepEqual(mineB.map(x => x.id), [R.b1]);
  // mesma sala, mesmo horário, ao mesmo tempo: só uma reserva entra e a outra não revela quem ocupa
  const [x, y] = await Promise.all([
    own.post('/schedule/appointments', { resource_id: R.ana, room_id: R.s1, date: FUT, time: '16:00', duration_min: 30, title: 'X', force: true }),
    own.post('/schedule/appointments', { resource_id: R.bruno, room_id: R.s1, date: FUT, time: '16:00', duration_min: 30, title: 'Y', force: true })]);
  assert.deepEqual([x.status, y.status].sort(), [200, 409]);
  const fail = [x, y].find(r => r.status === 409);
  assert.ok(!/Ana|Bruno/.test(fail.data.erro), 'indisponível sem dizer quem ocupa');
  const busy = (await own.get(`/team/agenda?from=${FUT}&to=${FUT}`)).data.appointments.filter(a => a.starts_at.endsWith('16:00'));
  assert.equal(busy.length, 1);
  // funcionário não agenda na agenda do colega
  assert.equal((await ana.post('/schedule/appointments', { resource_id: R.bruno, date: FUT, time: '18:00', duration_min: 30, title: 'Z', force: true })).status, 403);
  // proprietária redistribui um compromisso futuro e só os envolvidos são avisados
  const z = (await own.post('/schedule/appointments', { resource_id: R.ana, date: FUT, time: '09:00', duration_min: 30, title: 'Manicure', force: true })).data.ids[0];
  const mv = await own.post('/team/agenda/reassign', { ids: [z], to_resource_id: R.bruno });
  assert.equal(mv.data.moved, 1);
  assert.ok((await bruno.get(`/me/agenda?from=${FUT}&to=${FUT}`)).data.appointments.some(a => a.id === z));
  assert.ok(!(await ana.get(`/me/agenda?from=${FUT}&to=${FUT}`)).data.appointments.some(a => a.id === z));
});

test('1) isolamento: Ana não vê agenda nem ganhos de Bruno; cargo não dá visão da equipe; empresa B separada', async () => {
  assert.equal((await ana.get('/schedule/appointments/' + R.b1)).status, 404, 'URL direta');
  const list = (await ana.get(`/schedule/appointments?from=${FUT}&to=${FUT}`)).data.appointments;
  assert.ok(list.every(a => a.resource_id === R.ana), 'API da agenda só devolve os dela');
  for (const p of ['/team/agenda', '/team/overview', '/team/earnings', '/team/rules', '/team/tickets', '/team/closings', '/team/disputes', '/team/earnings/export'])
    for (const c of [ana, rec]) assert.equal((await c.get(p)).status, 403, p);
  assert.equal((await bout.get('/team/overview')).data.rows.some(r => r.id === R.ana), false, 'equipe BOUT não ganha a visão do Salão A');
  assert.equal((await bout.post('/api/auth/switch', { companyId: A })).status, 403, 'nem entra na empresa sem vínculo');
  const tb = (await ownB.get(`/team/agenda?from=${FUT}&to=${FUT}`)).data;
  assert.equal(tb.appointments.length, 0); assert.ok(!tb.resources.some(r => r.id === R.ana), 'proprietária de B sem registros de A');
  const w = (await ana.get('/me/work')).data; assert.equal(w.owner, false); assert.equal(w.professional, true);
  assert.equal((await own.get('/me/work')).data.owner, true);
});

test('3) corte R$ 90 (Ana 40%) e escova R$ 60 (Bruno 50%): cada um vê o seu; pagar só Ana', async () => {
  assert.equal((await ana.post('/team/rules', { resource_id: R.ana, kind: 'percent', rate_bp: 4000 })).status, 403, 'funcionária não cria regra');
  assert.equal((await own.post('/team/rules', { resource_id: R.ana, kind: 'percent', rate_bp: 4000 })).status, 200);
  assert.equal((await own.post('/team/rules', { resource_id: R.bruno, kind: 'percent', rate_bp: 5000 })).status, 200);
  const t = await own.post('/team/tickets', { date: TODAY, status: 'done', items: [
    { description: 'Corte', gross_cents: 9000, parts: [{ resource_id: R.ana }] }, { description: 'Escova', gross_cents: 6000, parts: [{ resource_id: R.bruno }] }] });
  assert.equal(t.status, 200, JSON.stringify(t.data)); R.t3 = t.data.id;
  const ea = (await ana.get(`/me/earnings?from=${TODAY}&to=${TODAY}`)).data, eb = (await bruno.get(`/me/earnings?from=${TODAY}&to=${TODAY}`)).data;
  assert.equal(ea.summary.accrued_cents, 3600); assert.equal(eb.summary.accrued_cents, 3000);
  assert.ok(ea.rows.every(r => r.resource_id === R.ana) && !JSON.stringify(ea).includes('Escova'), 'Ana não vê o valor do Bruno');
  const csv = await ana.raw('GET', `/me/earnings/export?from=${TODAY}&to=${TODAY}`);
  assert.equal(csv.status, 200);
  const ov = (await own.get(`/team/overview?from=${TODAY}&to=${TODAY}`)).data;
  assert.equal(ov.totals.services_cents, 15000); assert.equal(ov.totals.commission_cents, 6600);
  const rows = (await own.get(`/team/earnings?from=${TODAY}&to=${TODAY}`)).data.rows;
  assert.equal((await own.post('/team/earnings/approve', { ids: rows.map(r => r.id) })).data.approved, 2);
  const cl = await own.post('/team/closings', { resource_id: R.ana, to: TODAY });
  assert.equal(cl.status, 200); const cId = cl.data.closings[0].id;
  assert.equal((await ana.post(`/team/closings/${cId}/pay`, { ref: 'PIX' })).status, 403, 'funcionária não marca a própria comissão como paga');
  assert.equal((await own.post(`/team/closings/${cId}/pay`, {})).status, 400, 'sem financeiro: exige referência');
  assert.equal((await own.post(`/team/closings/${cId}/pay`, { ref: 'PIX 123', paid_on: TODAY })).status, 200);
  assert.equal((await own.post(`/team/closings/${cId}/pay`, { ref: 'PIX 123' })).status, 409, 'pagar de novo não duplica');
  const pa = (await ana.get(`/me/earnings?from=${TODAY}&to=${TODAY}`)).data.summary, pb = (await bruno.get(`/me/earnings?from=${TODAY}&to=${TODAY}`)).data.summary;
  assert.equal(pa.paid_cents, 3600); assert.equal(pb.approved_cents, 3000); assert.equal(pb.paid_cents, 0);
  // contestação: apontamento privado, não muda o cálculo
  const d = await bruno.post('/me/disputes', { entry_id: rows.find(r => r.resource_id === R.bruno).id, message: 'A escova foi com hidratação' });
  assert.equal(d.status, 200);
  assert.equal((await ana.post('/me/disputes', { entry_id: rows.find(r => r.resource_id === R.bruno).id, message: 'oi' })).status, 404, 'não contesta lançamento do colega');
  assert.equal((await own.get('/team/disputes')).data.rows.length, 1);
  assert.equal((await bruno.get(`/me/earnings?from=${TODAY}&to=${TODAY}`)).data.summary.approved_cents, 3000);
});

test('4) comissão de 20% por recebimento em serviço de R$ 200: parciais, reimportação, estorno e nova taxa', async () => {
  assert.equal((await own.post('/team/rules', { resource_id: R.ana, service_id: SVC, kind: 'percent', rate_bp: 2000, trigger_on: 'received' })).status, 200);
  const t = (await own.post('/team/tickets', { date: TODAY, status: 'done', items: [{ service_id: SVC, gross_cents: 20000, parts: [{ resource_id: R.ana }] }] })).data.id;
  const mine = async () => sum((await own.get(`/team/earnings?from=${TODAY}&to=${TODAY}&resource=${R.ana}`)).data.rows.filter(r => r.ticket_id === t));
  assert.equal(await mine(), 0, 'sem recebimento, nada apurado');
  assert.equal((await own.post(`/team/tickets/${t}/receipts`, { amount_cents: 8000, ref: 'baixa-1' })).status, 200);
  assert.equal(await mine(), 1600);
  assert.equal((await own.post(`/team/tickets/${t}/receipts`, { amount_cents: 12000, ref: 'baixa-2' })).status, 200);
  assert.equal(await mine(), 4000);
  const again = await own.post(`/team/tickets/${t}/receipts`, { amount_cents: 8000, ref: 'baixa-1' });
  assert.equal(again.data.duplicate, true); assert.equal(await mine(), 4000, 'reimportar a primeira baixa conserva R$ 40');
  // amanhã a taxa passa a 25%: o que já foi apurado não muda
  const nr = await own.post('/team/rules', { resource_id: R.ana, service_id: SVC, kind: 'percent', rate_bp: 2500, trigger_on: 'received', valid_from: day(1) });
  assert.equal(nr.data.version, 2);
  assert.equal(await mine(), 4000);
  const rules = (await own.get('/team/rules')).data.rows.filter(r => r.service_id === SVC);
  assert.equal(rules.find(r => r.version === 1).valid_to, TODAY);
  assert.equal((await own.post('/team/rules', { resource_id: R.ana, kind: 'percent', rate_bp: 3000, valid_from: day(-10) })).status, 400, 'retroativa exige motivo');
  // estorno de recebimento ainda não fechado: anula a parte apurada daquela baixa
  const rc = (await own.get(`/team/tickets?from=${TODAY}&to=${TODAY}`)).data.rows.find(x => x.id === t).receipts.find(r => r.ref === 'baixa-2');
  assert.equal((await own.post(`/team/receipts/${rc.id}/reverse`, { reason: 'cartão contestado' })).status, 200);
  assert.equal(await mine(), 1600);
  // cancelamento antes do gatilho não gera comissão
  const t2 = (await own.post('/team/tickets', { date: TODAY, status: 'open', items: [{ service_id: SVC, gross_cents: 20000, parts: [{ resource_id: R.ana }] }] })).data.id;
  assert.equal((await own.post(`/team/tickets/${t2}/cancel`, { reason: 'cliente desistiu' })).status, 200);
  assert.equal((await own.get(`/team/earnings?from=${TODAY}&to=${TODAY}`)).data.rows.filter(r => r.ticket_id === t2).length, 0);
});

test('agenda concluída vira atendimento uma vez só; estorno depois de pago vira ajuste identificado', async () => {
  const id = (await own.post('/schedule/appointments', { resource_id: R.bruno, date: TODAY, time: '07:00', duration_min: 30, title: 'Barba', price_cents: 4000, force: true })).data.ids[0];
  assert.equal((await own.post(`/schedule/appointments/${id}/status`, { status: 'done' })).status, 200);
  assert.equal((await own.post(`/schedule/appointments/${id}/status`, { status: 'done' })).status, 200);
  const rows = (await own.get(`/team/earnings?from=${TODAY}&to=${TODAY}&resource=${R.bruno}`)).data.rows.filter(r => r.service === 'Barba');
  assert.equal(rows.length, 1); assert.equal(rows[0].amount_cents, 2000, 'Bruno 50% de R$ 40, sem duplicar');
  await own.post('/team/earnings/approve', { ids: [rows[0].id] });
  const cl = (await own.post('/team/closings', { resource_id: R.bruno, to: TODAY })).data.closings[0];
  assert.equal(cl.total_cents, 5000, 'escova aprovada + barba');
  await own.post(`/team/closings/${cl.id}/pay`, { ref: 'PIX 456' });
  // depois de pago, o atendimento é cancelado: vira ajuste negativo, nada é apagado
  assert.equal((await own.post(`/schedule/appointments/${id}/status`, { status: 'canceled', reason: 'serviço refeito' })).status, 200);
  const after = (await own.get(`/team/earnings?from=${TODAY}&to=${TODAY}&resource=${R.bruno}`)).data.rows;
  const adj = after.find(r => r.kind === 'adjustment');
  assert.ok(adj && adj.amount_cents === -2000 && /cancelado/.test(adj.reason)); assert.equal(adj.state, 'accrued');
  assert.ok(after.some(r => r.service === 'Barba' && r.state === 'paid'), 'o pago continua no histórico');
});

test('5) funcionária dona de outra empresa e plano Essential', async () => {
  // Ana abre a própria empresa: lá é proprietária; de volta ao Salão A, continua só com a visão dela
  const nc = await ana.post('/api/auth/companies', { name: 'Studio da Ana' });
  assert.equal(nc.status, 200);
  assert.equal((await ana.get('/team/overview')).status, 200, 'proprietária na empresa dela');
  assert.equal((await ana.get('/team/overview')).data.rows.some(r => r.id === R.bruno), false, 'sem dados do Salão A');
  assert.equal((await ana.post('/api/auth/switch', { companyId: A })).status, 200);
  assert.equal((await ana.get('/team/overview')).status, 403, 'no Salão A não é proprietária');
  // Essential: regra simples e fechamento por profissional funcionam; divisão, regra por serviço e lote são do Growth
  assert.equal((await bout.put(`/admin/companies/${A}/plan`, { planId: 'essential' })).status, 200);
  assert.equal((await own.post('/team/tickets', { date: TODAY, items: [{ description: 'Mechas', gross_cents: 10000, parts: [{ resource_id: R.ana, share_bp: 5000 }, { resource_id: R.bruno, share_bp: 5000 }] }] })).status, 402);
  assert.equal((await own.post('/team/rules', { service_id: SVC, kind: 'percent', rate_bp: 1000 })).status, 402);
  assert.equal((await own.post('/team/closings', { all: true })).status, 402);
  const t = await own.post('/team/tickets', { date: TODAY, status: 'done', items: [{ description: 'Corte simples', gross_cents: 5000, parts: [{ resource_id: R.ana }] }] });
  assert.equal(t.status, 200);
  const rows = (await own.get(`/team/earnings?from=${TODAY}&to=${TODAY}&resource=${R.ana}&status=accrued`)).data.rows;
  assert.equal(rows.find(r => r.service === 'Corte simples').amount_cents, 2000, 'confere a comissão');
  await own.post('/team/earnings/approve', { ids: rows.map(r => r.id) });
  const cl = await own.post('/team/closings', { resource_id: R.ana, to: TODAY });
  assert.equal(cl.status, 200, 'fecha por profissional no Essential');
  assert.equal((await bout.put(`/admin/companies/${A}/plan`, { planId: 'growth' })).status, 200);
});

test('divisão de atendimento soma 100% e cada participante vê só a sua parcela', async () => {
  const bad = await own.post('/team/tickets', { date: TODAY, items: [{ description: 'Noiva', gross_cents: 30001, parts: [{ resource_id: R.ana, share_bp: 6000 }, { resource_id: R.bruno, share_bp: 3000 }] }] });
  assert.equal(bad.status, 400); assert.match(bad.data.erro, /100%/);
  const t = await own.post('/team/tickets', { date: TODAY, status: 'done', items: [{ description: 'Noiva', gross_cents: 30001, parts: [{ resource_id: R.ana, share_bp: 6667, role: 'Penteado' }, { resource_id: R.bruno, share_bp: 3333, role: 'Maquiagem' }] }] });
  assert.equal(t.status, 200);
  const all = (await own.get(`/team/earnings?from=${TODAY}&to=${TODAY}`)).data.rows.filter(r => r.ticket_id === t.data.id);
  assert.equal(all.reduce((a, r) => a + r.base_cents, 0), 30001, 'bases somam o total; a sobra do arredondamento vai na última parcela');
  const mine = (await ana.get(`/me/earnings?from=${TODAY}&to=${TODAY}`)).data.rows.filter(r => r.ticket_id === t.data.id);
  assert.equal(mine.length, 1); assert.equal(mine[0].role, 'Penteado');
  // ajuste manual exige motivo; política da agenda dos funcionários
  assert.equal((await own.post('/team/adjustments', { resource_id: R.ana, amount_cents: 1000 })).status, 400);
  assert.equal((await own.post('/team/adjustments', { resource_id: R.ana, amount_cents: 1000, reason: 'Bônus de meta' })).status, 200);
  assert.equal((await own.put('/team/settings', { staff_book: false })).status, 200);
  assert.equal((await ana.post('/schedule/appointments', { resource_id: R.ana, date: FUT, time: '19:00', duration_min: 30, title: 'Q', force: true })).status, 403);
  assert.equal((await ana.post('/me/blocks', { date: FUT, start: '12:00', end: '13:00', reason: 'Almoço' })).status, 200, 'bloqueio próprio continua liberado');
  await own.put('/team/settings', { staff_book: true });
});
