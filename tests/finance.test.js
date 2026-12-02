'use strict';
// BOUT Finance: lançamentos, parcelas, recorrência, baixa, saldos, transferências, metas, fluxo de caixa, DRE,
// importação sem duplicar, permissões e isolamento entre empresas.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let S, own;
const signup = (c, name, email, companyName) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true });
before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'essential' });
  own = client(S.base);
  await signup(own, 'Dona', 'dona@fin.com', 'Fin Ltda');
  assert.equal((await own.post('/modules/finance/toggle', { enabled: true })).status, 200);
});
after(() => S && S.stop());

const T = new Date(Date.now() - 3 * 36e5).toISOString().slice(0, 10);
const M = T.slice(0, 7);

test('estrutura inicial: conta Caixa e categorias padrão', async () => {
  const s = (await own.get('/finance/setup')).data;
  assert.equal(s.accounts.length, 1); assert.equal(s.accounts[0].name, 'Caixa'); assert.equal(s.accounts[0].balance_cents, 0);
  assert.ok(s.categories.some(c => c.kind === 'income')); assert.ok(s.categories.some(c => c.nature === 'variable'));
  assert.equal(s.can_manage, true);
  assert.equal((await own.get('/finance/setup')).data.accounts.length, 1, 'não duplica na segunda vez');
});

test('lançamentos, baixa, saldos, transferência, resumo, fluxo e DRE', async () => {
  const s = (await own.get('/finance/setup')).data;
  const caixa = s.accounts[0].id;
  const banco = (await own.post('/finance/accounts', { name: 'Banco', kind: 'bank', opening_balance_cents: 100000 })).data.id;
  const catVenda = s.categories.find(c => c.name === 'Vendas de produtos').id;
  const catImposto = s.categories.find(c => c.name === 'Impostos sobre vendas').id;
  const catAluguel = s.categories.find(c => c.name === 'Aluguel').id;

  assert.equal((await own.post('/finance/entries', { kind: 'income', description: 'X', amount_cents: 0, due_date: T })).status, 400, 'valor zero');
  assert.equal((await own.post('/finance/entries', { kind: 'income', description: 'X', amount_cents: 10.5, due_date: T })).status, 400, 'centavos inteiros');
  assert.equal((await own.post('/finance/entries', { kind: 'income', description: 'X', amount_cents: 100, due_date: T, category_id: catAluguel })).status, 400, 'categoria de outro tipo');

  // Venda recebida no banco: R$ 1.000,00
  const v = await own.post('/finance/entries', { kind: 'income', description: 'Venda balcão', amount_cents: 100000, due_date: T, category_id: catVenda, paid: true, account_id: banco, paid_date: T });
  assert.equal(v.status, 200);
  // Imposto (variável) R$ 100,00 a pagar hoje; aluguel (fixo) R$ 300,00 pago no caixa
  const imp = (await own.post('/finance/entries', { kind: 'expense', description: 'Simples', amount_cents: 10000, due_date: T, category_id: catImposto })).data.ids[0];
  await own.post('/finance/entries', { kind: 'expense', description: 'Aluguel', amount_cents: 30000, due_date: T, category_id: catAluguel, paid: true, account_id: caixa });
  assert.equal((await own.post(`/finance/entries/${imp}/pay`, {})).status, 400, 'pagar exige conta');
  assert.equal((await own.post(`/finance/entries/${imp}/pay`, { account_id: banco, paid_date: T })).status, 200);
  assert.equal((await own.post(`/finance/entries/${imp}/pay`, { account_id: banco })).status, 409, 'não paga duas vezes');

  // Transferência de R$ 200,00 do banco para o caixa
  assert.equal((await own.post('/finance/transfers', { from_account_id: banco, to_account_id: banco, amount_cents: 100 })).status, 400);
  assert.equal((await own.post('/finance/transfers', { from_account_id: banco, to_account_id: caixa, amount_cents: 20000, date: T })).status, 200);
  const acc = Object.fromEntries((await own.get('/finance/setup')).data.accounts.map(a => [a.name, a.balance_cents]));
  assert.equal(acc.Banco, 100000 + 100000 - 10000 - 20000);
  assert.equal(acc.Caixa, -30000 + 20000);

  const sum = (await own.get('/finance/summary?month=' + M)).data;
  assert.equal(sum.income.realized_cents, 100000);
  assert.equal(sum.expense.realized_cents, 40000);
  assert.equal(sum.result_realized_cents, 60000);
  assert.equal(sum.balance_cents, 170000 - 10000);

  const d = (await own.get(`/finance/dre?from=${M}-01&to=${T}`)).data;
  assert.equal(d.revenue_cents, 100000); assert.equal(d.variable_cents, 10000); assert.equal(d.contribution_margin_cents, 90000);
  assert.equal(d.fixed_cents, 30000); assert.equal(d.result_cents, 60000); assert.equal(d.contribution_margin_pct, 90);
  assert.equal(d.break_even_cents, 33333, 'ponto de equilíbrio = fixas / margem (30000 / 0,9)');

  const cf = (await own.get(`/finance/cashflow?from=${T}&to=${T}`)).data;
  assert.equal(cf.rows.length, 1); assert.equal(cf.rows[0].income_cents, 100000); assert.equal(cf.rows[0].expense_cents, 40000);
  assert.equal(cf.rows[cf.rows.length - 1].balance_cents, 160000, 'saldo final do fluxo = saldo das contas');

  // Desfazer pagamento e cancelar
  assert.equal((await own.post(`/finance/entries/${imp}/cancel`, {})).status, 409, 'cancelar pago exige desfazer');
  assert.equal((await own.post(`/finance/entries/${imp}/unpay`, {})).status, 200);
  assert.equal((await own.post(`/finance/entries/${imp}/cancel`, {})).status, 200);
  assert.equal((await own.get('/finance/summary?month=' + M)).data.expense.forecast_cents, 30000, 'cancelado sai dos totais');
  assert.equal((await own.get('/finance/entries?status=canceled')).data.total, 1, 'cancelado continua no histórico');
});

test('parcelamento divide centavos e recorrência repete; cancelar parcelas em aberto', async () => {
  const r = await own.post('/finance/entries', { kind: 'expense', description: 'Notebook', amount_cents: 100000, due_date: '2026-01-31', repeat: { mode: 'installments', count: 3 } });
  assert.equal(r.status, 200); assert.equal(r.data.ids.length, 3);
  const e1 = (await own.get('/finance/entries/' + r.data.ids[0])).data;
  assert.deepEqual(e1.group.map(g => g.amount_cents), [33334, 33333, 33333]);
  assert.deepEqual(e1.group.map(g => g.due_date), ['2026-01-31', '2026-02-28', '2026-03-31'], 'fim de mês respeitado');
  assert.match(e1.description, /\(1\/3\)/);
  const rec = await own.post('/finance/entries', { kind: 'income', description: 'Mensalidade cliente', amount_cents: 5000, due_date: '2026-05-10', repeat: { mode: 'monthly', count: 12 } });
  assert.equal(rec.data.ids.length, 12);
  const e2 = (await own.get('/finance/entries/' + rec.data.ids[2])).data;
  assert.equal(e2.amount_cents, 5000); assert.equal(e2.due_date, '2026-07-10');
  const c = await own.post(`/finance/entries/${rec.data.ids[2]}/cancel`, { scope: 'open_in_group' });
  assert.equal(c.data.count, 10, 'cancela da 3ª em diante');
  assert.equal((await own.post('/finance/entries', { kind: 'income', description: 'X', amount_cents: 100, due_date: T, repeat: { mode: 'monthly', count: 500 } })).status, 400);
});

test('importação de planilha não duplica e metas do mês', async () => {
  const rows = [
    { kind: 'income', date: T, description: 'Venda importada', amount_cents: 2500, category: 'vendas de produtos' },
    { kind: 'expense', date: T, description: 'Frete', amount_cents: 1200, category: 'Fretes e entregas' },
    { kind: 'expense', date: 'data ruim', description: 'Erro', amount_cents: 1 },
  ];
  const a = (await own.post('/finance/import', { rows })).data;
  assert.equal(a.created, 2); assert.equal(a.errors.length, 1); assert.equal(a.errors[0].line, 3);
  const b = (await own.post('/finance/import', { rows })).data;
  assert.equal(b.created, 0); assert.equal(b.duplicates, 2, 'mesma planilha de novo não duplica');
  const l = (await own.get('/finance/entries?status=all&q=importada')).data;
  assert.equal(l.total, 1); assert.equal(l.rows[0].category, 'Vendas de produtos');

  assert.equal((await own.put('/finance/goals', { month: '2026-13', revenue_goal_cents: 1 })).status, 400);
  assert.equal((await own.put('/finance/goals', { month: M, revenue_goal_cents: 500000, expense_limit_cents: 200000 })).status, 200);
  assert.equal((await own.get('/finance/summary?month=' + M)).data.goal.revenue_goal_cents, 500000);
});

test('dashboard e permissões: quem não tem financeiro não vê; outra empresa não acessa', async () => {
  const dash = (await own.get('/dashboard')).data;
  assert.ok(dash.data.finance, 'cards financeiros com dados reais');
  assert.equal(typeof dash.data.finance.revenue_cents, 'number');

  const other = client(S.base);
  await signup(other, 'Outro', 'outro@fin.com', 'Outra SA');
  assert.equal((await other.get('/finance/setup')).status, 403, 'módulo não ativo na outra empresa');
  await other.post('/modules/finance/toggle', { enabled: true });
  const mine = (await own.get('/finance/entries?status=all')).data.rows[0];
  assert.equal((await other.get('/finance/entries/' + mine.id)).status, 404, 'isolamento entre empresas');
  assert.equal((await other.post(`/finance/entries/${mine.id}/pay`, { account_id: 'x' })).status, 404);
  assert.equal((await other.get('/finance/entries?status=all')).data.total, 0);

  // Recepção (sem permissão financeira) e Financeiro (com permissão)
  const roles = (await own.get('/team')).data.roles;
  for (const [key, email, expected] of [['reception', 'rec@fin.com', 403], ['finance', 'fin@fin.com', 200]]) {
    const inv = await own.post('/invites', { email, roleId: roles.find(r => r.key === key).id });
    assert.equal(inv.status, 200);
    const u = client(S.base);
    assert.equal((await u.post('/api/auth/signup', { name: 'Pessoa', email, password: 'SenhaSegura123', invite: inv.data.link.split('#convite/')[1], remember: true })).status, 200);
    assert.equal((await u.get('/finance/summary')).status, expected, key);
  }
});
