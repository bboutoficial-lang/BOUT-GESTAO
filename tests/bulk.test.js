'use strict';
// Listas no padrão com seleção em massa: baixa, cancelamento, conferência e troca de categoria no Financeiro;
// arquivar, restaurar e trocar responsável em Clientes; filtros novos da lista de clientes; papéis e isolamento.
// Dados fictícios só neste teste local.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let S, own, other, vend, ACC, OACC, CAT_IN, CAT_OUT, OWNER;
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });
const day = (n = 0) => new Date(Date.now() - 3 * 36e5 + n * 864e5).toISOString().slice(0, 10);
const entry = async (c, kind, desc, cents, due) => { const r = await c.post('/finance/entries', { kind, description: desc, amount_cents: cents, due_date: due }); assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data.ids[0]; };

before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth' });
  own = client(S.base); await signup(own, 'Dona', 'dona@bk.com', 'Empresa BK (fictícia)');
  other = client(S.base); await signup(other, 'Outra', 'outra@bk.com', 'Outra BK (fictícia)');
  for (const c of [own, other]) assert.equal((await c.post('/modules/finance/toggle', { enabled: true, withDependencies: true })).status, 200);
  const st = (await own.get('/finance/setup')).data; OWNER = st.users[0].id;
  CAT_IN = st.categories.find(c => c.kind === 'income').id; CAT_OUT = st.categories.find(c => c.kind === 'expense').id;
  ACC = (await own.post('/finance/accounts', { name: 'Banco (fictício)', kind: 'bank', opening_balance_cents: 0 })).data.id;
  OACC = (await other.post('/finance/accounts', { name: 'Banco da outra', kind: 'bank', opening_balance_cents: 0 })).data.id;
  const roles = (await own.get('/team')).data.roles, inv = await own.post('/invites', { email: 'vend@bk.com', roleId: roles.find(r => r.key === 'stock').id });
  vend = client(S.base); await signup(vend, 'Estoquista', 'vend@bk.com', null, { invite: inv.data.link.split('#convite/')[1] });
});
after(() => S && S.stop());

test('financeiro: pagar, conferir, trocar categoria e cancelar em massa', async () => {
  const a = await entry(own, 'expense', 'Aluguel (fictício)', 100000, day(-2)), b = await entry(own, 'expense', 'Luz (fictícia)', 25000, day(3)), c = await entry(own, 'expense', 'Internet (fictícia)', 12000, day(5));
  const foreign = await entry(other, 'expense', 'Da outra empresa', 999, day(1));

  assert.equal((await own.post('/finance/entries/bulk', { ids: [], action: 'pay', account_id: ACC })).status, 400, 'seleção vazia');
  assert.equal((await own.post('/finance/entries/bulk', { ids: [a], action: 'pay' })).status, 400, 'baixa exige conta');
  assert.equal((await own.post('/finance/entries/bulk', { ids: [a], action: 'pay', account_id: OACC })).status, 400, 'conta de outra empresa');
  assert.equal((await own.post('/finance/entries/bulk', { ids: [a], action: 'apagar' })).status, 400, 'ação inválida');
  assert.equal((await vend.post('/finance/entries/bulk', { ids: [a], action: 'cancel' })).status, 403, 'estoquista não mexe no financeiro');

  const p = await own.post('/finance/entries/bulk', { ids: [a, b, foreign], action: 'pay', account_id: ACC, paid_date: day() });
  assert.equal(p.status, 200, JSON.stringify(p.data)); assert.equal(p.data.done, 2);
  assert.deepEqual(p.data.skipped, [{ id: foreign, reason: 'Lançamento não encontrado' }], 'item de outra empresa é ignorado');
  assert.ok((await other.get('/finance/entries/' + foreign)).data.paid_date === null, 'a outra empresa não foi tocada');
  const again = (await own.post('/finance/entries/bulk', { ids: [a], action: 'pay', account_id: ACC })).data;
  assert.equal(again.done, 0); assert.equal(again.skipped[0].reason, 'Já baixado', 'repetir não baixa duas vezes');
  const bal = (await own.get('/finance/setup')).data.accounts.find(x => x.id === ACC).balance_cents;
  assert.equal(bal, -125000, 'saldo da conta caiu o valor das duas contas pagas');

  const rc = (await own.post('/finance/entries/bulk', { ids: [a, b, c], action: 'reconcile' })).data;
  assert.equal(rc.done, 2); assert.equal(rc.skipped[0].reason, 'Só movimentações pagas ou recebidas');
  assert.equal((await own.get(`/finance/movements?account=${ACC}&from=${day(-10)}&to=${day(10)}&recon=no`)).data.rows.length, 0);
  assert.equal((await own.post('/finance/entries/bulk', { ids: [a], action: 'unreconcile' })).data.done, 1);

  assert.equal((await own.post('/finance/entries/bulk', { ids: [a], action: 'category', category_id: 'nao-existe' })).status, 400);
  const ct = (await own.post('/finance/entries/bulk', { ids: [b, c], action: 'category', category_id: CAT_OUT })).data;
  assert.equal(ct.done, 2);
  assert.equal((await own.post('/finance/entries/bulk', { ids: [c], action: 'category', category_id: CAT_IN })).data.skipped[0].reason, 'Categoria é de entrada');
  assert.equal((await own.get('/finance/entries/' + c)).data.category_id, CAT_OUT);

  const cn = (await own.post('/finance/entries/bulk', { ids: [a, c], action: 'cancel' })).data;
  assert.equal(cn.done, 1, 'só a conta em aberto é cancelada'); assert.equal(cn.skipped[0].reason, 'Pago: desfaça o pagamento antes');
  assert.ok((await own.get('/finance/entries/' + c)).data.canceled_at);
  const log = (await own.get('/audit')).data.rows;
  assert.ok(log.some(r => r.action === 'cancel' && r.entity_id === c && r.changes && r.changes.bulk), 'ação em massa fica na auditoria');
});

test('clientes: filtros da lista e ações em massa', async () => {
  const mk = async (c, b) => (await c.post('/customers', b)).data.id;
  const x1 = await mk(own, { name: 'Ana PF (fictícia)', kind: 'pf', city: 'Campinas' });
  const x2 = await mk(own, { name: 'Loja PJ (fictícia)', kind: 'pj', city: 'Santos' });
  const x3 = await mk(own, { name: 'Bruno PF (fictício)', kind: 'pf', city: 'Campinas' });
  const ox = await mk(other, { name: 'Cliente da outra', kind: 'pf' });

  assert.deepEqual((await own.get('/customers?kind=pj')).data.rows.map(r => r.id), [x2]);
  assert.equal((await own.get('/customers?city=campinas')).data.total, 2);
  assert.equal((await own.get('/customers?owner=none')).data.total, 3);

  assert.equal((await vend.post('/customers/bulk', { ids: [x1], action: 'archive' })).status, 403, 'estoquista não arquiva cliente em massa');
  assert.equal((await own.post('/customers/bulk', { ids: [x1], action: 'owner', owner_user_id: 'ninguem' })).status, 400);
  const ow = (await own.post('/customers/bulk', { ids: [x1, x3, ox], action: 'owner', owner_user_id: OWNER })).data;
  assert.equal(ow.done, 2); assert.equal(ow.skipped[0].reason, 'Cliente não encontrado');
  assert.equal((await own.get(`/customers?owner=${OWNER}`)).data.total, 2);

  const ar = (await own.post('/customers/bulk', { ids: [x1, x2], action: 'archive' })).data;
  assert.equal(ar.done, 2);
  assert.equal((await own.get('/customers')).data.total, 1);
  assert.equal((await own.get('/customers?archived=1')).data.total, 2, 'arquivar não apaga');
  assert.equal((await own.post('/customers/bulk', { ids: [x1], action: 'restore' })).data.done, 1);
  assert.equal((await other.get('/customers')).data.total, 1, 'a outra empresa continua igual');
  const many = Array.from({ length: 501 }, (_, i) => 'id' + i);
  assert.equal((await own.post('/customers/bulk', { ids: many, action: 'archive' })).status, 400, 'limite de 500 por vez');
});

test('estoque: filtros e ações em massa nos produtos', async () => {
  for (const c of [own, other]) assert.equal((await c.post('/modules/stock/toggle', { enabled: true, withDependencies: true })).status, 200);
  const cat = (await own.post('/stock/categories', { name: 'Tecidos (fictício)' })).data.id;
  const sup = (await own.post('/stock/suppliers', { name: 'Fornecedor X (fictício)' })).data.id;
  const ocat = (await other.post('/stock/categories', { name: 'Da outra' })).data.id;
  const p = async (c, name, sku, price) => (await c.post('/stock/products', { name, sku, price_cents: price, initial_qty_m: 2000, initial_cost_cents: 500 })).data.id;
  const a = await p(own, 'Produto A (fictício)', 'A-1', 1000), b = await p(own, 'Produto B (fictício)', 'B-1', 2550), z = await p(own, 'Produto sem preço', 'Z-1', 0);
  const o = await p(other, 'Produto da outra', 'O-1', 999);

  assert.equal((await vend.post('/stock/products/bulk', { ids: [a], action: 'archive' })).status, 200, 'estoquista gerencia produtos');
  assert.equal((await vend.post('/stock/products/bulk', { ids: [a], action: 'restore' })).data.done, 1);
  assert.equal((await own.post('/stock/products/bulk', { ids: [a], action: 'category', category_id: ocat })).status, 400, 'categoria de outra empresa');
  assert.equal((await own.post('/stock/products/bulk', { ids: [a, b, o], action: 'category', category_id: cat })).data.done, 2);
  assert.equal((await own.post('/stock/products/bulk', { ids: [a], action: 'supplier', supplier_id: sup })).data.done, 1);
  assert.deepEqual((await own.get(`/stock/products?category=${cat}`)).data.rows.map(r => r.sku).sort(), ['A-1', 'B-1']);
  assert.deepEqual((await own.get(`/stock/products?supplier=${sup}`)).data.rows.map(r => r.sku), ['A-1']);

  assert.equal((await own.post('/stock/products/bulk', { ids: [a], action: 'price_pct', pct: 900 })).status, 400, 'reajuste fora do limite');
  const pr = (await own.post('/stock/products/bulk', { ids: [a, b, z, o], action: 'price_pct', pct: 10 })).data;
  assert.equal(pr.done, 2); assert.deepEqual(pr.skipped.map(s => s.reason).sort(), ['Produto não encontrado', 'Sem preço de venda']);
  assert.equal((await own.get('/stock/products/' + a)).data.price_cents, 1100);
  assert.equal((await own.get('/stock/products/' + b)).data.price_cents, 2805, '25,50 + 10% = 28,05');
  assert.equal((await other.get('/stock/products/' + o)).data.price_cents, 999, 'a outra empresa não muda');

  assert.equal((await own.post('/stock/products/bulk', { ids: [a, b], action: 'archive' })).data.done, 2);
  assert.equal((await own.get('/stock/products?archived=1')).data.total, 2, 'arquivar não apaga');
  assert.equal((await own.get('/stock/products/' + a)).data.balances.reduce((s, x) => s + x.qty_m, 0), 2000, 'saldo preservado');
});

test('ordens de serviço: responsável e prazo em massa', async () => {
  for (const c of [own, other]) assert.equal((await c.post('/modules/operations/toggle', { enabled: true, withDependencies: true })).status, 200);
  const cu = (await own.post('/customers', { name: 'Cliente OS (fictício)' })).data.id, ocu = (await other.post('/customers', { name: 'Cliente da outra' })).data.id;
  const a = (await own.post('/operations/orders', { customer_id: cu, title: 'Revisão (fictícia)', assigned_to: null })).data.id;
  const b = (await own.post('/operations/orders', { customer_id: cu, title: 'Troca de óleo (fictícia)', assigned_to: null })).data.id;
  const o = (await other.post('/operations/orders', { customer_id: ocu, title: 'Da outra', assigned_to: null })).data.id;
  assert.equal((await own.post('/operations/orders/bulk', { ids: [a], action: 'assign', assigned_to: 'ninguem' })).status, 400);
  assert.equal((await vend.post('/operations/orders/bulk', { ids: [a], action: 'due', due_date: '2099-01-01' })).status, 403, 'estoquista não mexe em OS');
  const r = (await own.post('/operations/orders/bulk', { ids: [a, b, o], action: 'assign', assigned_to: OWNER })).data;
  assert.equal(r.done, 2); assert.equal(r.skipped[0].reason, 'OS não encontrada');
  const d = (await own.post('/operations/orders/bulk', { ids: [a, b], action: 'due', due_date: '2099-03-15' })).data;
  assert.equal(d.done, 2);
  const det = (await own.get('/operations/orders/' + a)).data;
  assert.equal(det.due_date, '2099-03-15'); assert.equal(det.assigned_to, OWNER);
  assert.ok(det.events.some(e => /Prazo alterado para 15\/03\/2099/.test(e.text)), 'fica no histórico da OS');
  assert.equal((await other.get('/operations/orders/' + o)).data.assigned_to, null, 'a outra empresa não muda');
});

test('pedidos on-line: avançar a situação em massa', async () => {
  for (const c of [own, other]) assert.equal((await c.post('/modules/commerce/toggle', { enabled: true, withDependencies: true })).status, 200);
  const ch = (await own.post('/commerce/channels', { kind: 'own', name: 'Site (fictício)' })).data.id, och = (await other.post('/commerce/channels', { kind: 'own', name: 'Site da outra' })).data.id;
  const ord = async (c, channel_id, status) => { const r = await c.post('/commerce/orders', { channel_id, status, items: [{ title: 'Item (fictício)', qty: 1, unit_price_cents: 5000 }] }); assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data.id; };
  const p1 = await ord(own, ch, 'pending'), p2 = await ord(own, ch, 'paid'), p3 = await ord(own, ch, 'paid'), o1 = await ord(other, och, 'paid');
  assert.equal((await own.post('/commerce/orders/bulk', { ids: [p2], status: 'canceled' })).status, 400, 'cancelar pede motivo, um a um');
  assert.equal((await vend.post('/commerce/orders/bulk', { ids: [p2], status: 'shipped' })).status, 403);
  const r = (await own.post('/commerce/orders/bulk', { ids: [p1, p2, p3, o1], status: 'shipped' })).data;
  assert.equal(r.done, 2, 'só os pagos vão para enviado');
  assert.deepEqual(r.skipped.map(s => s.reason).sort(), ['Não passa de "Aguardando pagamento" para "Enviado"', 'Pedido não encontrado'].sort());
  assert.equal((await own.get('/commerce/orders?status=shipped')).data.total, 2);
  assert.equal((await own.post('/commerce/orders/bulk', { ids: [p2, p3], status: 'delivered' })).data.done, 2);
  assert.equal((await other.get('/commerce/orders?status=')).data.rows[0].status, 'paid', 'a outra empresa não muda');
});
