'use strict';
// BOUT Reports: só relatórios dos módulos ativos e com permissão, números reais, comparação de períodos,
// relatórios personalizados salvos e isolamento entre empresas.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let S, own, fin, rec, other;
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });
const day = (n = 0) => new Date(Date.now() - 3 * 36e5 + n * 864e5).toISOString().slice(0, 10);
async function invite(role, email, name) {
  const roles = (await own.get('/team')).data.roles, inv = await own.post('/invites', { email, roleId: roles.find(r => r.key === role).id });
  const c = client(S.base); await signup(c, name, email, null, { invite: inv.data.link.split('#convite/')[1] }); return c;
}
before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth' });
  own = client(S.base); await signup(own, 'Dona', 'dona@rp.com', 'Empresa RP');
  assert.equal((await own.post('/modules/reports/toggle', { enabled: false })).status, 400, 'relatórios fazem parte do núcleo');
  for (const k of ['finance', 'schedule']) assert.equal((await own.post(`/modules/${k}/toggle`, { enabled: true, withDependencies: true })).status, 200);
  fin = await invite('finance', 'fin@rp.com', 'Financeiro');
  rec = await invite('reception', 'rec@rp.com', 'Recepção');
  other = client(S.base); await signup(other, 'Outro', 'outro@rp.com', 'Outra');
  const cat = (await own.get('/finance/setup')).data.categories.find(c => c.kind === 'income');
  await own.post('/finance/entries', { kind: 'income', description: 'Venda', amount_cents: 30000, due_date: day(), category_id: cat.id });
  await own.post('/finance/entries', { kind: 'income', description: 'Venda antiga', amount_cents: 10000, due_date: day(-40), competence_date: day(-40), category_id: cat.id });
  await own.post('/finance/entries', { kind: 'expense', description: 'Aluguel', amount_cents: 12000, due_date: day() });
});
after(() => S && S.stop());

test('catálogo respeita módulos ativos e permissões', async () => {
  const c = (await own.get('/reports/catalog')).data;
  assert.ok(c.reports.some(r => r.key === 'fin_categories')); assert.ok(!c.reports.some(r => r.key === 'crm_owners'), 'CRM desligado');
  assert.ok(c.unavailable_groups.includes('Comercial'));
  assert.equal((await own.get('/reports/run/crm_owners')).status, 404);
  const rc = (await rec.get('/reports/catalog')).data;   // sem reports.view: vê só os relatórios das áreas que acessa
  assert.ok(rc.reports.some(r => r.key === 'sch_daily'), 'agenda do dia'); assert.ok(!rc.reports.some(r => r.group === 'Financeiro'), 'sem financeiro');
  assert.equal((await rec.get('/reports/run/fin_daily')).status, 404);
  const f = (await fin.get('/reports/catalog')).data; assert.ok(f.reports.some(r => r.key === 'fin_accounts')); assert.equal(f.can.save, false);
});

test('números reais, totais e comparação com período anterior', async () => {
  const r = (await own.get(`/reports/run/fin_categories?from=${day(-20)}&to=${day()}&compare=1`)).data;
  const inc = r.rows.find(x => x.kind === 'Receita'); assert.equal(inc.amount, 30000); assert.equal(inc.share, 100);
  assert.equal(r.totals.amount, 42000); assert.equal(r.prev.totals.amount, 10000, 'período anterior de 21 dias pega a venda antiga');
  assert.equal(inc.prev.amount, 10000);
  const o = (await own.get(`/reports/run/fin_open?from=${day(-60)}&to=${day(5)}`)).data;
  assert.equal(o.rows.find(x => x.kind === 'A receber').late, 10000);
  assert.equal((await own.get(`/reports/run/fin_units?from=${day()}&to=${day(-1)}`)).status, 400);
  assert.equal((await other.get('/reports/run/fin_categories')).status === 200, false, 'outra empresa sem o módulo');
  const empty = (await other.post('/modules/finance/toggle', { enabled: true, withDependencies: true })) && (await other.get('/reports/run/fin_categories')).data;
  assert.equal(empty.rows.length, 0, 'isolamento: não vê dados da outra empresa');
});

test('relatório personalizado salvo', async () => {
  assert.equal((await fin.post('/reports/saved', { name: 'X', report_key: 'fin_accounts' })).status, 403);
  assert.equal((await own.post('/reports/saved', { name: 'X', report_key: 'nada' })).status, 400);
  const id = (await own.post('/reports/saved', { name: 'Receitas do ano', report_key: 'fin_categories', params: { preset: 'year', compare: true, cols: ['amount', 'zzz'] } })).data.id;
  const s = (await fin.get('/reports/catalog')).data.saved.find(x => x.id === id);
  assert.equal(s.params.preset, 'year'); assert.deepEqual(s.params.cols, ['amount']); assert.equal(s.mine, false);
  assert.equal((await own.put('/reports/saved/' + id, { archive: true })).status, 200);
  assert.equal((await own.get('/reports/catalog')).data.saved.length, 0);
});

test('relatórios do dia e contas a pagar/receber dentro de cada área', async () => {
  const k = (await own.get('/reports/catalog?keys=fin_payables,fin_daily,zzz')).data;
  assert.deepEqual(k.reports.map(r => r.key).sort(), ['fin_daily', 'fin_payables']);
  const pay = (await own.get(`/reports/run/fin_payables?from=${day()}&to=${day()}`)).data;
  assert.equal(pay.rows.length, 1); assert.equal(pay.rows[0].description, 'Aluguel'); assert.equal(pay.rows[0].amount, 12000); assert.equal(pay.rows[0].status, 'Em aberto');
  const recv = (await own.get(`/reports/run/fin_receivables?from=${day(-60)}&to=${day()}`)).data;
  assert.equal(recv.totals.amount, 40000); assert.ok(recv.rows.some(r => r.status === 'Atrasada'));
  const e = (await own.get('/finance/entries?kind=expense')).data; const id = e.rows.find(x => x.description === 'Aluguel').id;
  assert.equal((await own.post(`/finance/entries/${id}/pay`, { paid_date: day(), account_id: (await own.get("/finance/setup")).data.accounts[0].id })).status, 200);
  const d = (await own.get(`/reports/run/fin_daily?from=${day()}&to=${day()}`)).data;
  assert.equal(d.rows.length, 1); assert.equal(d.rows[0].expense, 12000); assert.equal(d.rows[0].net, -12000);
  assert.match((await own.get(`/reports/run/fin_payables?from=${day()}&to=${day()}`)).data.rows[0].status, /^Paga em/);
  assert.equal((await own.get(`/reports/run/sch_daily?from=${day()}&to=${day()}`)).status, 200);
});
