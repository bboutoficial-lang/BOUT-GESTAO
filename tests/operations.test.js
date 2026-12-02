'use strict';
// BOUT Operations: OS com orçamento, aprovação por link público e interna, alteração exige nova aprovação,
// checklist, custos e margem, anexos, baixa no estoque ao concluir, conta a receber ao entregar, cancelamento,
// histórico imutável, permissões e isolamento entre empresas.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let S, own, tech, other, C1, P1, OS;
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });
const pub = async (path, body) => { const r = await fetch(S.base + path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}); return { status: r.status, data: await r.json() }; };
const stockOf = async id => (await own.get('/stock/products/' + id)).data.balances.reduce((a, b) => a + b.qty_m, 0);
before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth' });
  own = client(S.base);
  await signup(own, 'Oscar Oficina', 'oscar@os.com', 'Oficina do Oscar');
  assert.equal((await own.post('/modules/operations/toggle', { enabled: true, withDependencies: true })).status, 200);
  assert.equal((await own.post('/modules/stock/toggle', { enabled: true, withDependencies: true })).status, 200);
  assert.equal((await own.post('/modules/finance/toggle', { enabled: true, withDependencies: true })).status, 200);
  C1 = (await own.post('/customers', { name: 'Carla Cliente', phone: '(11) 98888-7777' })).data.id;
  P1 = (await own.post('/stock/products', { name: 'Pastilha de freio', sku: 'PF-1', price_cents: 12000, initial_qty_m: 4000, initial_cost_cents: 6000 })).data.id;
  const roles = (await own.get('/team')).data.roles;
  const inv = await own.post('/invites', { email: 'tito@os.com', roleId: roles.find(r => r.key === 'professional').id });
  tech = client(S.base);
  await signup(tech, 'Tito Técnico', 'tito@os.com', null, { invite: inv.data.link.split('#convite/')[1] });
  other = client(S.base);
  await signup(other, 'Outra', 'outra@os.com', 'Outra Empresa');
});
after(() => S && S.stop());

test('cria OS numerada com serviço, produto do estoque e checklist; calcula total, custo e margem', async () => {
  const r = await tech.post('/operations/orders', { customer_id: C1, title: 'Troca de pastilhas', equipment: 'Gol 2015 · ABC1D23', reported: 'Barulho ao frear', due_date: '2099-01-10',
    items: [{ kind: 'service', description: 'Mão de obra', qty_m: 1000, price_cents: 15000 }, { kind: 'product', product_id: P1, qty_m: 2000 }], checklist: ['Testar freio', 'Lavar roda'] });
  assert.equal(r.status, 200); assert.equal(r.data.number, 1); OS = r.data.id;
  const o = (await tech.get('/operations/orders/' + OS)).data;
  assert.equal(o.status, 'quote'); assert.equal(o.items.length, 2); assert.equal(o.checklist.length, 2);
  assert.equal(o.items[1].price_cents, 12000, 'preço vem do produto'); assert.equal(o.items[1].cost_cents, 6000, 'custo médio do estoque');
  assert.equal(o.totals.total_cents, 39000); assert.equal(o.totals.cost_cents, 12000);
  assert.equal((await tech.post('/operations/orders/' + OS + '/costs', { description: 'Retífica terceirizada', amount_cents: 5000 })).status, 200);
  const t = (await tech.get('/operations/orders/' + OS)).data.totals;
  assert.equal(t.cost_cents, 17000); assert.equal(t.margin_cents, 22000);
  assert.equal((await tech.post('/operations/orders', { title: 'Sem cliente' })).status, 400);
});

test('link público: cliente vê orçamento sem login e aprova com nome; alteração depois exige nova aprovação', async () => {
  const s = await tech.post('/operations/orders/' + OS + '/send', {});
  assert.equal(s.status, 200); assert.match(s.data.link, /\/os\/[A-Za-z0-9_-]+$/); assert.match(s.data.whatsapp, /^https:\/\/wa\.me\/5511988887777\?/);
  const token = s.data.link.split('/os/')[1];
  const v = await pub('/api/public/os/' + token);
  assert.equal(v.status, 200); assert.equal(v.data.total_cents, 39000); assert.equal(v.data.status, 'awaiting'); assert.equal(v.data.items.length, 2);
  assert.equal(v.data.items[0].cost_cents, undefined, 'custo interno não aparece para o cliente');
  assert.equal((await pub('/api/public/os/' + token + '/approve', { name: 'Carla' })).status, 400, 'precisa confirmar');
  const a = await pub('/api/public/os/' + token + '/approve', { name: 'Carla Cliente', accept: true });
  assert.equal(a.status, 200); assert.equal(a.data.status, 'approved');
  assert.equal((await pub('/api/public/os/' + token + '/approve', { name: 'Carla Cliente', accept: true })).status, 409, 'não aprova duas vezes');
  const o = (await own.get('/operations/orders/' + OS)).data;
  assert.equal(o.approved_via, 'link'); assert.equal(o.approved_total_cents, 39000);
  // mudou o orçamento → volta a orçamento e o link antigo deixa de valer
  assert.equal((await tech.post('/operations/orders/' + OS + '/items', { kind: 'service', description: 'Sangria do fluido', price_cents: 4000 })).status, 200);
  const o2 = (await own.get('/operations/orders/' + OS)).data;
  assert.equal(o2.status, 'quote'); assert.equal(o2.approved_at, null); assert.equal(o2.totals.total_cents, 43000);
  assert.equal((await pub('/api/public/os/' + token)).status, 404);
  // aprovação registrada pela equipe (ex.: por telefone)
  assert.equal((await tech.post('/operations/orders/' + OS + '/approve', {})).status, 400);
  assert.equal((await tech.post('/operations/orders/' + OS + '/approve', { how: 'Por telefone com Carla' })).status, 200);
  assert.equal((await own.get('/operations/orders/' + OS)).data.status, 'approved');
});

test('recusa pelo link e reenvio', async () => {
  const id = (await own.post('/operations/orders', { customer_id: C1, title: 'Revisão', items: [{ kind: 'service', description: 'Revisão', price_cents: 20000 }] })).data.id;
  const token = (await own.post('/operations/orders/' + id + '/send', {})).data.link.split('/os/')[1];
  const r = await pub('/api/public/os/' + token + '/reject', { name: 'Carla', reason: 'Achei caro' });
  assert.equal(r.status, 200); assert.equal(r.data.status, 'rejected');
  const o = (await own.get('/operations/orders/' + id)).data;
  assert.equal(o.reject_reason, 'Achei caro'); assert.ok(o.events.some(e => /recusou/.test(e.text)));
  assert.equal((await own.post('/operations/orders/' + id + '/send', {})).status, 200, 'pode reenviar');
  assert.equal((await pub('/api/public/os/AAAAAAAAAAAAAAAAAAAAAAAA')).status, 404);
});

test('execução: checklist pendente bloqueia conclusão; concluir baixa estoque; entregar gera conta a receber uma vez', async () => {
  assert.equal((await tech.post('/operations/orders/' + OS + '/status', { status: 'delivered' })).status, 403, 'técnico não entrega/cobra');
  assert.equal((await tech.post('/operations/orders/' + OS + '/status', { status: 'in_progress' })).status, 200);
  const d = await tech.post('/operations/orders/' + OS + '/status', { status: 'done' });
  assert.equal(d.status, 409); assert.equal(d.data.pending_checklist, 2);
  const o = (await tech.get('/operations/orders/' + OS)).data;
  for (const k of o.checklist) assert.equal((await tech.post(`/operations/orders/${OS}/checklist/${k.id}`, { done: true })).status, 200);
  assert.equal((await tech.post('/operations/orders/' + OS + '/status', { status: 'done' })).status, 200);
  assert.equal(await stockOf(P1), 2000, '2 pastilhas baixadas');
  assert.equal((await tech.post('/operations/orders/' + OS + '/items', { kind: 'service', description: 'Extra', price_cents: 1 })).status, 409, 'concluída não muda itens');
  const e = await own.post('/operations/orders/' + OS + '/status', { status: 'delivered', charge: true, due_date: '2099-02-01' });
  assert.equal(e.status, 200); assert.ok(e.data.fin_entry_id);
  const fe = (await own.get('/finance/entries?status=all&q=OS')).data.rows;
  assert.equal(fe.length, 1); assert.equal(fe[0].amount_cents, 43000);
  const o2 = (await own.get('/operations/orders/' + OS)).data;
  assert.equal(o2.status, 'delivered'); assert.equal(o2.fin_entry.amount_cents, 43000);
  assert.equal((await own.post('/operations/orders/' + OS + '/status', { status: 'delivered', charge: true })).status, 409);
});

test('cancelar OS concluída devolve produtos ao estoque; motivo obrigatório', async () => {
  const id = (await own.post('/operations/orders', { customer_id: C1, title: 'Pastilha avulsa', items: [{ kind: 'product', product_id: P1, qty_m: 1000 }] })).data.id;
  await own.post('/operations/orders/' + id + '/approve', { how: 'No balcão' });
  await own.post('/operations/orders/' + id + '/status', { status: 'done' });
  assert.equal(await stockOf(P1), 1000);
  assert.equal((await own.post('/operations/orders/' + id + '/status', { status: 'canceled' })).status, 400);
  assert.equal((await own.post('/operations/orders/' + id + '/status', { status: 'canceled', reason: 'Cliente desistiu' })).status, 200);
  assert.equal(await stockOf(P1), 2000);
  assert.equal((await own.post('/operations/orders/' + id + '/archive', {})).status, 200);
  assert.equal((await own.get('/operations/orders?status=all')).data.rows.some(r => r.id === id), false, 'arquivada sai da lista');
});

test('anexos: aceita foto, recusa tipo inválido; foto marcada aparece no link do cliente', async () => {
  const id = (await own.post('/operations/orders', { customer_id: C1, title: 'Celular', items: [{ kind: 'service', description: 'Troca de tela', price_cents: 30000 }] })).data.id;
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
  assert.equal((await own.post(`/operations/orders/${id}/attachments`, { name: 'x.exe', mime: 'application/x-msdownload', data: png })).status, 400);
  const a = await own.post(`/operations/orders/${id}/attachments`, { name: 'tela.png', mime: 'image/png', data: 'data:image/png;base64,' + png, is_public: true });
  assert.equal(a.status, 200);
  assert.equal((await own.get(`/operations/orders/${id}/attachments/${a.data.id}`)).data.data, png);
  const token = (await own.post('/operations/orders/' + id + '/send', {})).data.link.split('/os/')[1];
  assert.equal((await pub('/api/public/os/' + token)).data.photos.length, 1);
  assert.equal((await own.post(`/operations/orders/${id}/attachments/${a.data.id}/archive`, {})).status, 200);
  assert.equal((await own.get('/operations/orders/' + id)).data.attachments.length, 0);
});

test('isolamento, histórico, relatório e BOUT IA', async () => {
  assert.equal((await other.get('/operations/orders/' + OS)).status, 403, 'outra empresa sem o módulo');
  assert.equal((await other.post('/modules/operations/toggle', { enabled: true, withDependencies: true })).status, 200);
  assert.equal((await other.get('/operations/orders/' + OS)).status, 404);
  assert.equal((await other.post('/operations/orders', { customer_id: C1, title: 'X' })).status, 400, 'cliente de outra empresa');
  const o = (await own.get('/operations/orders/' + OS)).data;
  assert.ok(o.events.length >= 8); assert.ok(o.events.some(e => /aprovou pelo link/.test(e.text)));
  const r = (await own.get('/operations/report')).data;
  assert.equal(r.delivered, 1); assert.equal(r.revenue_cents, 43000);
  assert.equal((await tech.get('/operations/report')).status, 403);
  const d = (await own.get('/dashboard')).data;
  assert.ok(d.cards.includes('service_orders')); assert.ok(d.data.operations);
});
