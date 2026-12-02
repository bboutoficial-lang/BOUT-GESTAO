'use strict';
// BOUT CRM: funil padrão, negociações (lead e cliente), Kanban (mover, ganho, perda com motivo, reabrir),
// follow-ups, propostas com itens, venda ganha vira cliente e conta a receber (uma vez só), metas, relatórios e escopo.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let S, own, setup, pipe, stage;
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });
const T = new Date(Date.now() - 3 * 36e5).toISOString().slice(0, 10);
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);

before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'essential' });
  own = client(S.base);
  await signup(own, 'Vera Vendas', 'vera@crm.com', 'Agência X');
  for (const k of ['customers', 'crm', 'finance']) assert.equal((await own.post(`/modules/${k}/toggle`, { enabled: true })).status, 200, k);
  setup = (await own.get('/crm/setup')).data;
  pipe = setup.pipelines[0].id;
  stage = n => setup.stages.find(s => s.name === n).id;
});
after(() => S && S.stop());

test('funil padrão com as etapas do prompt', async () => {
  assert.equal(setup.pipelines[0].name, 'Vendas');
  assert.deepEqual(setup.stages.map(s => s.name), ['Novo lead', 'Contato', 'Qualificação', 'Reunião', 'Proposta', 'Negociação', 'Venda realizada', 'Venda perdida']);
  assert.equal(setup.can.settings, true);
});

test('negociação de lead, mover no Kanban, follow-up e histórico', async () => {
  assert.equal((await own.post('/crm/deals', { title: 'Sem contato' })).status, 400, 'precisa de lead ou cliente');
  const d = await own.post('/crm/deals', { title: 'Site institucional', lead_name: 'Ana Lima', lead_company: 'Padaria Sol', lead_phone: '(11) 95555-0000', value_cents: 500000, source: 'Instagram', followup_date: addDays(T, -1), commission_pct: 10 });
  assert.equal(d.status, 200);
  let x = (await own.get('/crm/deals/' + d.data.id)).data;
  assert.equal(x.stage, 'Novo lead'); assert.equal(x.next_followup, addDays(T, -1)); assert.equal(x.commission_bp, 1000);
  const f = (await own.get('/crm/followups')).data;
  assert.equal(f.overdue.length, 1, 'follow-up vencido em destaque');
  assert.equal((await own.post(`/crm/deals/${d.data.id}/move`, { stage_id: stage('Reunião') })).status, 200);
  await own.post(`/crm/deals/${d.data.id}/activities`, { kind: 'call', body: 'Ligou, gostou da proposta' });
  await own.post(`/crm/deals/${d.data.id}/activities`, { kind: 'followup', due_date: addDays(T, 3), body: 'Enviar proposta' });
  const fu = (await own.get('/crm/deals/' + d.data.id)).data.activities.filter(a => a.kind === 'followup');
  await own.post(`/crm/activities/${fu.find(a => a.due_date === addDays(T, -1)).id}/done`, {});
  x = (await own.get('/crm/deals/' + d.data.id)).data;
  assert.equal(x.stage, 'Reunião'); assert.equal(x.next_followup, addDays(T, 3), 'próximo follow-up recalculado');
  assert.ok(x.activities.some(a => a.kind === 'stage' && /Reunião/.test(a.body)));
  assert.equal((await own.get('/crm/followups')).data.overdue.length, 0);
});

test('proposta com itens, aceite, venda ganha vira cliente e conta a receber uma vez só', async () => {
  const d = (await own.post('/crm/deals', { title: 'Consultoria anual', lead_name: 'Bruno Alves', lead_email: 'bruno@ex.com', source: 'Indicação', commission_pct: 5 })).data.id;
  assert.equal((await own.post(`/crm/deals/${d}/proposals`, { title: 'Proposta', items: [] })).status, 400);
  assert.equal((await own.post(`/crm/deals/${d}/proposals`, { title: 'P', items: [{ description: 'A', quantity: 1, unit_cents: 100 }], discount_cents: 200 })).status, 400, 'desconto maior que total');
  const p = await own.post(`/crm/deals/${d}/proposals`, { kind: 'proposal', title: 'Consultoria 12 meses', items: [{ description: 'Mensalidade', quantity: 12, unit_cents: 150000 }, { description: 'Implantação', quantity: 1, unit_cents: 200000 }], discount_cents: 100000, valid_until: addDays(T, 15), terms: 'Pagamento mensal.' });
  assert.equal(p.status, 200);
  const pr = (await own.get('/crm/proposals/' + p.data.id)).data;
  assert.equal(pr.number, 1); assert.equal(pr.subtotal_cents, 2000000); assert.equal(pr.total_cents, 1900000);
  assert.equal((await own.get('/crm/deals/' + d)).data.value_cents, 1900000, 'valor da negociação vem da proposta');
  await own.post(`/crm/proposals/${p.data.id}/status`, { status: 'accepted' });
  assert.equal((await own.put(`/crm/proposals/${p.data.id}`, { title: 'x', items: [{ description: 'a', quantity: 1, unit_cents: 1 }] })).status, 409, 'aceita não muda');
  const w = await own.post(`/crm/deals/${d}/move`, { stage_id: stage('Venda realizada'), receivable: { due_date: addDays(T, 10) } });
  assert.equal(w.status, 200); assert.ok(w.data.customer_id); assert.ok(w.data.fin_entry_id);
  const cust = (await own.get('/customers/' + w.data.customer_id)).data;
  assert.equal(cust.name, 'Bruno Alves'); assert.equal(cust.email, 'bruno@ex.com');
  const fe = (await own.get('/finance/entries/' + w.data.fin_entry_id)).data;
  assert.equal(fe.amount_cents, 1900000); assert.equal(fe.due_date, addDays(T, 10));
  assert.equal((await own.post(`/crm/deals/${d}/won`, {})).status, 409, 'não registra duas vezes');
  // reabrir e ganhar de novo não duplica a conta a receber
  await own.post(`/crm/deals/${d}/move`, { stage_id: stage('Negociação') });
  const w2 = await own.post(`/crm/deals/${d}/won`, { receivable: { due_date: T } });
  assert.equal(w2.data.fin_entry_id, null);
  assert.equal((await own.get('/finance/entries?status=all&q=Consultoria')).data.total, 1);
});

test('perda exige motivo; relatórios de conversão, origem, vendedor e comissão; metas', async () => {
  const d = (await own.post('/crm/deals', { title: 'Loja virtual', lead_name: 'Carla', source: 'Instagram', value_cents: 300000 })).data.id;
  const r1 = await own.post(`/crm/deals/${d}/move`, { stage_id: stage('Venda perdida') });
  assert.equal(r1.status, 400); assert.equal(r1.data.needs_reason, true);
  assert.equal((await own.post(`/crm/deals/${d}/move`, { stage_id: stage('Venda perdida'), reason: 'Preço' })).status, 200);
  assert.equal((await own.put('/crm/goals', { month: T.slice(0, 7), target_cents: 5000000 })).status, 200);
  const r = (await own.get(`/crm/reports?from=${T.slice(0, 8)}01&to=${T}`)).data;
  assert.equal(r.won_count, 1); assert.equal(r.won_cents, 1900000); assert.equal(r.lost_count, 1);
  assert.equal(r.conversion_pct, 50);
  const ig = r.by_source.find(x => x.source === 'Instagram');
  assert.equal(ig.leads, 2); assert.equal(ig.lost, 1);
  assert.equal(r.by_owner[0].commission_cents, 95000, '5% de 19.000,00');
  assert.equal(r.lost_reasons[0].reason, 'Preço');
  assert.equal(r.team_goal_cents, 5000000);
  assert.ok(r.pipeline.find(x => x.name === 'Reunião').n >= 1);
  const dash = (await own.get('/dashboard')).data.data.crm;
  assert.equal(dash.goal.target_cents, 5000000);
});

test('funis e etapas personalizados; vendedor vê só as suas; outra empresa não acessa', async () => {
  const p2 = (await own.post('/crm/pipelines', { name: 'Parcerias' })).data.id;
  const st = (await own.post('/crm/stages', { pipeline_id: p2, name: 'Apresentação', probability: 40 })).data.id;
  const stages = (await own.get('/crm/setup')).data.stages.filter(s => s.pipeline_id === p2).map(s => s.name);
  assert.deepEqual(stages, ['Novo', 'Em andamento', 'Apresentação', 'Ganho', 'Perdido'], 'nova etapa antes de ganho/perdido');
  await own.post(`/crm/stages/${st}/move`, { dir: -1 });
  assert.equal((await own.get('/crm/setup')).data.stages.filter(s => s.pipeline_id === p2)[1].name, 'Apresentação');
  const ws = (await own.get('/crm/setup')).data.stages.find(s => s.pipeline_id === p2 && s.kind === 'won');
  assert.equal((await own.post(`/crm/stages/${ws.id}/archive`, {})).status, 400, 'ganho/perdido são fixas');

  const roles = (await own.get('/team')).data.roles;
  const inv = await own.post('/invites', { email: 'seller@crm.com', roleId: roles.find(r => r.key === 'sales').id });
  const sl = client(S.base);
  await signup(sl, 'Sid Seller', 'seller@crm.com', null, { invite: inv.data.link.split('#convite/')[1] });
  const mine = await sl.post('/crm/deals', { title: 'Do vendedor', lead_name: 'Zé' });
  assert.equal(mine.status, 200);
  const board = (await sl.get('/crm/board')).data;
  const all = board.stages.flatMap(s => s.deals);
  assert.ok(all.length === 1 && all[0].title === 'Do vendedor', 'vendedor só vê as próprias');
  const ownerDeal = (await own.get('/crm/deals?status=all')).data.rows.find(d => d.title === 'Site institucional');
  assert.equal((await sl.get('/crm/deals/' + ownerDeal.id)).status, 404);
  assert.equal((await sl.post('/crm/pipelines', { name: 'X' })).status, 403);

  const other = client(S.base);
  await signup(other, 'O', 'o@crm.com', 'Outra');
  await other.post('/modules/crm/toggle', { enabled: true, withDependencies: true });
  assert.equal((await other.get('/crm/deals/' + ownerDeal.id)).status, 404);
  assert.equal((await other.post(`/crm/deals/${ownerDeal.id}/move`, { stage_id: stage('Contato') })).status, 404);
});
