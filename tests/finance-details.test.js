'use strict';
// BOUT Finance · detalhes: emissão, forma de pagamento, juros e multa informativos, vendedor e nº no banco,
// caixas e bancos (movimentações com saldo), conciliação manual e anexos dos lançamentos.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let S, own, other, ACC, ACC2, UID;
const signup = (c, name, email, companyName) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true });
const day = (n = 0) => new Date(Date.now() - 3 * 36e5 + n * 864e5).toISOString().slice(0, 10);
before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth' });
  own = client(S.base); await signup(own, 'Dona', 'dona@fd.com', 'Loja FD');
  other = client(S.base); await signup(other, 'Outro', 'outro@fd.com', 'Outra');
  assert.equal((await own.post('/modules/finance/toggle', { enabled: true, withDependencies: true })).status, 200);
  const st = (await own.get('/finance/setup')).data; UID = st.users[0].id; assert.ok(st.methods.pix);
  ACC = (await own.post('/finance/accounts', { name: 'Mercado Pago', kind: 'wallet', opening_balance_cents: 10000 })).data.id;
  ACC2 = (await own.post('/finance/accounts', { name: 'Caixa', kind: 'cash', opening_balance_cents: 0 })).data.id;
});
after(() => S && S.stop());

test('conta a receber com detalhes e juros/multa informativos', async () => {
  assert.equal((await own.post('/finance/entries', { kind: 'income', description: 'X', amount_cents: 100, due_date: day(), payment_method: 'bitcoin' })).status, 400);
  assert.equal((await own.post('/finance/entries', { kind: 'income', description: 'X', amount_cents: 100, due_date: day(), interest_bp: 20000 })).status, 400);
  const r = await own.post('/finance/entries', { kind: 'income', description: 'Venda a prazo', amount_cents: 100000, due_date: day(-15), issue_date: day(-20), payment_method: 'boleto', interest_bp: 300, fine_bp: 200, seller_user_id: UID, bank_ref: '000123' });
  assert.equal(r.status, 200);
  const e = (await own.get('/finance/entries/' + r.data.ids[0])).data;
  assert.equal(e.payment_method, 'boleto'); assert.equal(e.bank_ref, '000123'); assert.equal(e.seller_user_id, UID); assert.equal(e.issue_date, day(-20));
  assert.equal(e.late.days, 15); assert.equal(e.late.fine_cents, 2000); assert.equal(e.late.interest_cents, 1500); assert.equal(e.late.total_cents, 103500); assert.equal(e.amount_cents, 100000, 'valor lançado não muda');
  const l = (await own.get('/finance/entries?kind=income&status=open&method=boleto')).data.rows; assert.equal(l.length, 1); assert.equal(l[0].seller, 'Dona');
  assert.equal((await own.get('/finance/entries?kind=income&status=open&method=pix')).data.rows.length, 0);
});

test('caixas e bancos: movimentações com saldo, transferência e conciliação', async () => {
  await own.post('/finance/entries', { kind: 'expense', description: 'Tarifa', amount_cents: 1500, due_date: day(), account_id: ACC, paid: true, paid_date: day() });
  const inc = (await own.post('/finance/entries', { kind: 'income', description: 'Venda pix', amount_cents: 5000, due_date: day(), account_id: ACC, paid: true, paid_date: day() })).data.ids[0];
  await own.post('/finance/entries', { kind: 'expense', description: 'Aberta', amount_cents: 999, due_date: day(), account_id: ACC });
  assert.equal((await own.post('/finance/transfers', { from_account_id: ACC, to_account_id: ACC2, amount_cents: 2000, date: day() })).status, 200);
  const m = (await own.get(`/finance/movements?account=${ACC}&from=${day(-1)}&to=${day()}`)).data;
  assert.equal(m.opening_cents, 10000); assert.equal(m.income_cents, 5000); assert.equal(m.expense_cents, 3500); assert.equal(m.closing_cents, 11500);
  assert.equal(m.rows.length, 3, 'conta em aberto não entra'); assert.equal(m.rows.find(x => x.src === 'transfer').kind, 'expense');
  assert.equal(m.accounts.find(a => a.id === ACC).balance_cents, 11500);
  assert.equal((await own.get(`/finance/movements?account=${ACC}&type=in`)).data.rows.length, 1);
  assert.equal(m.pending_recon, 2);
  assert.equal((await own.post(`/finance/entries/${inc}/reconcile`, { reconciled: true })).status, 200);
  assert.equal((await own.get(`/finance/movements?account=${ACC}&recon=no`)).data.rows.length, 1);
  const open = (await own.get('/finance/entries?kind=expense&status=open')).data.rows.find(x => x.description === 'Aberta');
  assert.equal((await own.post(`/finance/entries/${open.id}/reconcile`, {})).status, 409, 'em aberto não concilia');
  assert.equal((await other.get(`/finance/movements?account=${ACC}`)).status === 200, false, 'isolamento');
});

test('anexos do lançamento', async () => {
  const id = (await own.get('/finance/entries?kind=expense&status=open')).data.rows[0].id, data = Buffer.from('%PDF-1.4 boleto').toString('base64');
  assert.equal((await own.post(`/finance/entries/${id}/attachments`, { name: 'x.exe', mime: 'application/x-msdownload', data })).status, 400);
  const a = (await own.post(`/finance/entries/${id}/attachments`, { name: 'boleto.pdf', mime: 'application/pdf', data })).data.id;
  assert.equal((await own.post(`/finance/entries/${id}/attachments`, { name: 'nf.xml', mime: 'text/xml', data: Buffer.from('<nfe/>').toString('base64') })).status, 200);
  assert.equal((await own.get('/finance/entries/' + id)).data.attachments.length, 2);
  assert.equal((await own.get('/finance/attachments/' + a)).data.data, data);
  assert.equal((await other.get('/finance/attachments/' + a)).status === 200, false);
  assert.equal((await own.post(`/finance/attachments/${a}/archive`, {})).status, 200);
  assert.equal((await own.get('/finance/entries/' + id)).data.attachments.length, 1);
});
