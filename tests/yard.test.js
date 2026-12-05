'use strict';
// Oficina · fila e pátio: tempo por tarefa (40 min ativos + 20 de pausa + 30 ativos = 70 produtivos), pausa com motivo,
// repetir não duplica, a mesma pessoa não fica em duas tarefas, conflito de box, promessa com motivo e histórico,
// impedimento (manual e falta de peça), próxima ação e responsável na fila, "minhas", isolamento.
// Dados fictícios só neste teste local.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let S, own, other, mech, MECH_ID, P_OK, P_FALTA;
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });
const ago = min => new Date(Date.now() - min * 6e4).toISOString();
const local = min => new Date(Date.now() - 3 * 36e5 + min * 6e4).toISOString().slice(0, 16);
async function order(plate, items, approve = true) {
  const c = (await own.post('/operations/orders', { new_customer: { name: 'Cliente ' + plate + ' (fictício)' }, vehicle: { plate, model: 'Uno' }, items })).data;
  if (approve) assert.equal((await own.post(`/operations/orders/${c.id}/approve`, { how: 'Presencial (fictício)' })).status, 200);
  return (await own.get('/operations/orders/' + c.id)).data;
}
const card = async (id, c = own, mine = false) => (await c.get('/workshop/yard' + (mine ? '?mine=1' : ''))).data.cards.find(x => x.id === id);
const work = (o, i, body, c = own) => c.post(`/workshop/orders/${o}/items/${i}/work`, body);

before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth' });
  own = client(S.base); await signup(own, 'Dono', 'dono@ya.com', 'Oficina YA (fictícia)');
  other = client(S.base); await signup(other, 'Outra', 'outra@ya.com', 'Outra YA (fictícia)');
  for (const m of ['operations', 'stock']) assert.equal((await own.post(`/modules/${m}/toggle`, { enabled: true, withDependencies: true })).status, 200, m);
  assert.equal((await other.post('/modules/operations/toggle', { enabled: true, withDependencies: true })).status, 200);
  P_OK = (await own.post('/stock/products', { name: 'Óleo (fictício)', sku: 'OL-1', price_cents: 5000, initial_qty_m: 10000, initial_cost_cents: 2000 })).data.id;
  P_FALTA = (await own.post('/stock/products', { name: 'Embreagem (fictícia)', sku: 'EB-1', price_cents: 30000 })).data.id;
  const roles = (await own.get('/team')).data.roles, inv = await own.post('/invites', { email: 'mec@ya.com', roleId: roles.find(r => r.key === 'professional').id });
  mech = client(S.base); await signup(mech, 'Mecânico (fictício)', 'mec@ya.com', null, { invite: inv.data.link.split('#convite/')[1] });
  MECH_ID = (await own.get('/team')).data.members.find(m => m.email === 'mec@ya.com').user_id;
});
after(() => S && S.stop());

test('tarefa com 40 min ativos, 20 de pausa e 30 ativos mostra 70 minutos produtivos', async () => {
  const o = await order('AAA1A11', [{ kind: 'service', description: 'Troca de embreagem', price_cents: 20000 }]), t = o.items[0].id;
  assert.equal((await work(o.id, t, { action: 'pause' })).status, 409, 'não pausa o que não começou');
  assert.equal((await work(o.id, t, { action: 'start', at: ago(90) })).status, 200);
  assert.equal((await work(o.id, t, { action: 'start', at: ago(89) })).data.already, true, 'repetir não reinicia');
  assert.equal((await work(o.id, t, { action: 'pause', at: ago(50) })).status, 400, 'pausa pede motivo');
  assert.equal((await work(o.id, t, { action: 'pause', reason: 'parts', at: ago(50) })).data.task.productive_min, 40);
  assert.equal((await work(o.id, t, { action: 'resume', at: ago(60) })).status, 409, 'horário anterior ao último registro');
  assert.equal((await work(o.id, t, { action: 'resume', at: ago(30) })).status, 200);
  const f = (await work(o.id, t, { action: 'finish' })).data;
  assert.equal(f.task.productive_min, 70, '40 + 30, sem os 20 de pausa'); assert.equal(f.task.work_state, 'done');
  assert.equal((await work(o.id, t, { action: 'finish' })).data.already, true, 'concluir de novo não muda nada');
  const y = (await own.get(`/workshop/orders/${o.id}/yard`)).data;
  assert.deepEqual(y.logs.map(l => l.kind), ['start', 'pause', 'resume', 'finish']); assert.equal(y.logs[1].reason_label, 'Aguardando peça');
  const od = (await own.get('/operations/orders/' + o.id)).data;
  assert.equal(od.status, 'in_progress'); assert.ok(od.items[0].executed_at); assert.equal(od.items[0].hours_m, 1167, '1,167 h');
  assert.equal((await card(o.id)).next, 'Conferir e concluir a OS');
});

test('a mesma pessoa não fica em duas tarefas; conflito de box é sinalizado', async () => {
  const a = await order('BBB2B22', [{ kind: 'service', description: 'Alinhamento', price_cents: 8000 }]);
  const b = await order('CCC3C33', [{ kind: 'service', description: 'Balanceamento', price_cents: 6000 }]);
  const box = (await own.post('/workshop/boxes', { name: 'Box 1', kind: 'box' })).data.id;
  assert.equal((await own.post('/workshop/boxes', { name: 'Box 1' })).status, 409);
  assert.equal((await own.post(`/workshop/orders/${a.id}/box`, { box_id: box })).data.conflict, null);
  await work(a.id, a.items[0].id, { action: 'start', technician_id: MECH_ID });
  assert.match((await own.post(`/workshop/orders/${b.id}/box`, { box_id: box })).data.conflict, /OS nº \d+ já está em execução/);
  const r = (await work(b.id, b.items[0].id, { action: 'start' }, mech)).data;
  assert.equal(r.paused_other.description, 'Alinhamento', 'a tarefa anterior do mecânico foi pausada');
  assert.equal((await card(a.id)).tasks[0].work_state, 'paused'); assert.equal((await card(a.id)).tasks[0].pause_label, 'Outro serviço');
  await work(a.id, a.items[0].id, { action: 'resume', technician_id: (await own.get('/team')).data.members.find(m => m.role_key === 'owner').user_id });
  const ca = await card(a.id);
  assert.ok(ca.conflicts.some(x => /Box 1 com 2 OS em execução/.test(x)), 'duas OS em execução no mesmo box');
  assert.equal((await own.post(`/workshop/orders/${a.id}/box`, { box_id: 'nao-existe' })).status, 400);
});

test('promessa com motivo e histórico; atrasada sobe na fila', async () => {
  const o = await order('DDD4D44', [{ kind: 'service', description: 'Revisão', price_cents: 30000 }]);
  assert.equal((await own.post(`/workshop/orders/${o.id}/promise`, { promised_at: '2026-13-40T10:00' })).status, 400);
  assert.equal((await own.post(`/workshop/orders/${o.id}/promise`, { promised_at: local(-60) })).status, 200);
  assert.equal((await own.post(`/workshop/orders/${o.id}/promise`, { promised_at: local(120) })).status, 400, 'mudar pede motivo');
  assert.equal((await own.post(`/workshop/orders/${o.id}/promise`, { promised_at: local(-30), reason: 'Peça chegou depois; cliente avisado' })).status, 200);
  const y = (await own.get(`/workshop/orders/${o.id}/yard`)).data;
  assert.equal(y.promises.length, 2); assert.equal(y.promises[1].reason, 'Peça chegou depois; cliente avisado'); assert.equal(y.promises[1].old_value, local(-60).slice(0, 16));
  const Y = (await own.get('/workshop/yard')).data, c = Y.cards.find(x => x.id === o.id);
  assert.equal(c.late, true); assert.equal(Y.cards[0].late, true, 'atrasadas primeiro');
});

test('impedimento, falta de peça, próxima ação e quem responde; "minhas" e isolamento', async () => {
  const falta = await order('EEE5E55', [{ kind: 'product', product_id: P_FALTA, qty_m: 1000, price_cents: 30000 }, { kind: 'service', description: 'Troca', price_cents: 20000 }]);
  let c = await card(falta.id);
  assert.equal(c.phase, 'blocked'); assert.match(c.block.label, /Falta peça: Embreagem/); assert.equal(c.next, 'Comprar ou receber a peça'); assert.equal(c.who, 'Estoque / compras');
  const ok = await order('FFF6F66', [{ kind: 'product', product_id: P_OK, qty_m: 1000, price_cents: 5000 }]);
  c = await card(ok.id); assert.equal(c.phase, 'queue'); assert.match(c.next, /^Instalar: Óleo/, 'peça é instalada, não cronometrada');
  assert.equal((await own.post(`/workshop/orders/${ok.id}/block`, { reason: 'other' })).status, 400, 'outro motivo pede descrição');
  assert.equal((await own.post(`/workshop/orders/${ok.id}/block`, { reason: 'customer', note: 'Cliente vai trazer a chave' })).status, 200);
  c = await card(ok.id); assert.equal(c.phase, 'blocked'); assert.equal(c.who, 'Recepção'); assert.equal(c.block.note, 'Cliente vai trazer a chave');
  await own.post(`/workshop/orders/${ok.id}/block`, {}); assert.equal((await card(ok.id)).phase, 'queue', 'impedimento resolvido volta para a fila');
  const aguard = await order('GGG7G77', [{ kind: 'service', description: 'Diagnóstico', price_cents: 10000 }], false);
  await own.post(`/operations/orders/${aguard.id}/send`, {});
  c = await card(aguard.id); assert.equal(c.phase, 'approval'); assert.equal(c.next, 'Cobrar a resposta do cliente'); assert.equal(c.who, 'Recepção');
  // o mecânico vê as dele e as tarefas sem dono; não vê orçamento esperando cliente
  const mine = (await mech.get('/workshop/yard?mine=1')).data.cards.map(x => x.id);
  assert.ok(mine.includes(ok.id)); assert.ok(!mine.includes(aguard.id));
  assert.equal((await other.get(`/workshop/orders/${ok.id}/yard`)).status, 404, 'outra oficina não vê');
  assert.equal((await other.get('/workshop/yard')).data.cards.length, 0);
  assert.equal((await mech.post('/workshop/boxes', { name: 'Box do mecânico' })).status, 200, 'mecânico (operations.manage) pode cadastrar box');
});
