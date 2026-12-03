'use strict';
// Pagamentos (assinatura mensal e cobrança única), webhooks, rotinas automáticas e página pública para o Google.
// O Asaas é substituído por um servidor falso local que imita os endpoints usados (o app não sabe a diferença).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { startServer, client } = require('./helpers');

const KEY = 'chave-de-teste-asaas';
const HOOK = 'token-do-webhook-com-mais-de-32-caracteres-123';

/* ---------- Asaas falso ---------- */
const fake = { customers: {}, subs: {}, payments: {}, n: 0 };
const newPay = (o) => { const id = `pay_${++fake.n}`; fake.payments[id] = { object: 'payment', id, status: 'PENDING', invoiceUrl: `https://sandbox.asaas.com/i/${id}`, deleted: false, ...o }; return fake.payments[id]; };
let fakeServer, fakeUrl;
function startFake() {
  return new Promise(res => {
    fakeServer = http.createServer(async (req, r) => {
      let body = ''; for await (const c of req) body += c;
      const b = body ? JSON.parse(body) : {};
      const json = (code, o) => { r.writeHead(code, { 'content-type': 'application/json' }); r.end(JSON.stringify(o)); };
      if (req.headers.access_token !== KEY) return json(401, { errors: [{ code: 'invalid_access_token', description: 'A chave de API fornecida é inválida' }] });
      const u = req.url.replace(/^\/v3/, ''); let m;
      if (req.method === 'POST' && u === '/customers') { const id = `cus_${++fake.n}`; fake.customers[id] = b; return json(200, { id, ...b }); }
      if (req.method === 'PUT' && (m = u.match(/^\/customers\/(\w+)$/))) { Object.assign(fake.customers[m[1]], b); return json(200, { id: m[1] }); }
      if (req.method === 'POST' && u === '/subscriptions') {
        const id = `sub_${++fake.n}`; fake.subs[id] = { id, status: 'ACTIVE', ...b };
        newPay({ customer: b.customer, subscription: id, value: b.value, dueDate: b.nextDueDate, billingType: 'UNDEFINED' });
        return json(200, fake.subs[id]);
      }
      if (req.method === 'GET' && (m = u.match(/^\/subscriptions\/(\w+)\/payments$/))) return json(200, { data: Object.values(fake.payments).filter(p => p.subscription === m[1]) });
      if (req.method === 'PUT' && (m = u.match(/^\/subscriptions\/(\w+)$/))) { Object.assign(fake.subs[m[1]], b); return json(200, fake.subs[m[1]]); }
      if (req.method === 'DELETE' && (m = u.match(/^\/subscriptions\/(\w+)$/))) { fake.subs[m[1]].deleted = true; return json(200, { deleted: true, id: m[1] }); }
      if (req.method === 'POST' && u === '/payments') return json(200, newPay(b));
      if (req.method === 'GET' && (m = u.match(/^\/payments\/(\w+)$/))) return fake.payments[m[1]] ? json(200, fake.payments[m[1]]) : json(404, { errors: [{ description: 'not found' }] });
      json(404, { errors: [{ description: 'rota falsa inexistente ' + u }] });
    }).listen(0, () => { fakeUrl = `http://localhost:${fakeServer.address().port}/v3`; res(); });
    fakeServer.unref();
  });
}

let S, own;
const wait = ms => new Promise(r => setTimeout(r, ms));
const hook = (body, token = HOOK) => fetch(S.base + '/api/billing/webhook', { method: 'POST', headers: { 'content-type': 'application/json', 'asaas-access-token': token, connection: 'close' }, body: JSON.stringify(body) });
const sql = (q, ...a) => { const db = new DatabaseSync(path.join(S.dir, 'bout-one.db')); try { return db.prepare(q).run(...a); } finally { db.close(); } };

before(async () => {
  await startFake();
  S = await startServer({ ALLOW_SIGNUP: '1', ASAAS_API_KEY: KEY, ASAAS_BASE_URL: fakeUrl, ASAAS_WEBHOOK_TOKEN: HOOK, GOOGLE_SITE_VERIFICATION: 'abc123verif', CONTACT_WHATSAPP: '(11) 99999-0000' });
  own = client(S.base);
  await own.post('/api/auth/signup', { name: 'Dono', email: 'dono@pag.com', password: 'SenhaSegura123', companyName: 'Paga Bem', remember: true });
});
after(() => { S && S.stop(); fakeServer && fakeServer.close(); });

test('dados de cobrança e confirmação explícita', async () => {
  const b = (await own.get('/billing')).data;
  assert.equal(b.configured, true);
  assert.equal(b.environment, 'sandbox');
  assert.equal((await own.post('/billing/subscribe', { planId: 'essential', confirm: true, expectedCents: 59421 })).status, 400, 'sem dados de cobrança');
  assert.equal((await own.put('/billing/profile', { legal_name: 'Paga Bem Ltda', cpf_cnpj: '111.111.111-11', email: 'fin@pag.com' })).status, 400, 'CPF inválido');
  assert.equal((await own.put('/billing/profile', { legal_name: 'Paga Bem Ltda', cpf_cnpj: '529.982.247-25', email: 'fin@pag.com', phone: '(11) 98888-7777' })).status, 200);
  assert.equal((await own.post('/billing/subscribe', { planId: 'essential' })).status, 400, 'sem confirmação');
  assert.equal((await own.post('/billing/subscribe', { planId: 'essential', confirm: true, expectedCents: 100 })).status, 400, 'valor divergente');
  assert.equal((await own.post('/billing/subscribe', { planId: 'enterprise', confirm: true, expectedCents: 0 })).status, 400, 'Enterprise é sob consulta');
});

test('assinatura mensal: plano só ativa com pagamento confirmado no gateway', async () => {
  const r = await own.post('/billing/subscribe', { planId: 'essential', confirm: true, expectedCents: 59421 });
  assert.equal(r.status, 200);
  assert.match(r.data.invoiceUrl, /^https:\/\/sandbox\.asaas\.com\/i\/pay_/);
  const sub = Object.values(fake.subs)[0];
  assert.equal(sub.value, 594.21); assert.equal(sub.cycle, 'MONTHLY'); assert.equal(sub.billingType, 'CREDIT_CARD', 'assinatura só no cartão');
  assert.equal(Object.values(fake.customers)[0].cpfCnpj, '52998224725');
  let b = (await own.get('/billing')).data;
  assert.equal(b.subscription.plan_id, 'start', 'ainda não pago');
  assert.equal(b.subscription.pending_plan_id, 'essential');
  assert.equal(b.charges[0].status, 'pending');
  const pay = Object.values(fake.payments)[0];

  assert.equal((await hook({ id: 'evt_x', event: 'PAYMENT_RECEIVED', payment: { ...pay, status: 'RECEIVED' } }, 'errado')).status, 401, 'token inválido');
  // Corpo diz "recebido", mas o gateway diz "pendente": nada muda
  assert.equal((await hook({ id: 'evt_1', event: 'PAYMENT_RECEIVED', payment: { ...pay, status: 'RECEIVED' } })).status, 200);
  await wait(300);
  assert.equal((await own.get('/billing')).data.subscription.status, 'manual', 'evento forjado não ativa o plano');

  pay.status = 'RECEIVED'; pay.paymentDate = new Date().toISOString().slice(0, 10);
  assert.equal((await (await hook({ id: 'evt_2', event: 'PAYMENT_RECEIVED', payment: pay })).json()).duplicate, false);
  await wait(300);
  b = (await own.get('/billing')).data;
  assert.equal(b.subscription.status, 'active');
  assert.equal(b.subscription.plan_id, 'essential');
  assert.ok(b.subscription.current_period_end > new Date().toISOString().slice(0, 10));
  assert.equal(b.charges[0].status, 'paid');
  assert.equal((await (await hook({ id: 'evt_2', event: 'PAYMENT_RECEIVED', payment: pay })).json()).duplicate, true, 'evento repetido é ignorado');
  assert.ok((await own.get('/notifications')).data.some(n => n.title === 'Pagamento confirmado'));
  assert.ok((await own.get('/bootstrap')).data.modules.some(m => m.key === 'dashboard' && m.inPlan));
});

test('troca de plano sem cobrança dupla, atraso e conciliação automática', async () => {
  const r = await own.post('/billing/subscribe', { planId: 'growth', confirm: true, expectedCents: 119894 });
  assert.equal(r.status, 200); assert.equal(r.data.changed, true);
  const sub = Object.values(fake.subs)[0];
  assert.equal(sub.value, 1198.94); assert.equal(sub.updatePendingPayments, true);
  assert.equal(Object.keys(fake.subs).length, 1, 'não criou outra assinatura');
  assert.equal((await own.get('/billing')).data.subscription.plan_id, 'growth');
  assert.equal((await own.post('/billing/subscribe', { planId: 'growth', confirm: true, expectedCents: 119894 })).status, 400, 'já é o plano');

  // Mês seguinte: o gateway gera a mensalidade e ela vence sem webhook (perdido); a rotina diária descobre
  newPay({ subscription: sub.id, customer: sub.customer, value: 1198.94, dueDate: '2026-01-10', status: 'OVERDUE' });
  const run = await own.post('/admin/jobs/billing-subscriptions/run');
  assert.equal(run.data.ok, true);
  const b = (await own.get('/billing')).data;
  assert.equal(b.subscription.status, 'past_due');
  assert.ok(b.charges.some(c => c.status === 'overdue' && c.amount_cents === 119894));
  const boot = (await own.get('/bootstrap')).data;
  assert.match(boot.plan.status, /past_due/);

  // Em atraso: módulos pausados até pagar; plano e configurações continuam abertos
  assert.equal(boot.blocked, true);
  assert.ok(boot.modules.every(m => !m.active), 'nenhum módulo ativo enquanto em atraso');
  assert.equal((await own.get('/customers')).status, 403, 'clientes bloqueado');
  assert.equal((await own.get('/billing')).status, 200, 'plano e faturas continuam acessíveis');

  // Pagou: a conciliação confirma e o acesso volta na hora
  const late = Object.values(fake.payments).find(p => p.status === 'OVERDUE' && p.subscription === sub.id);
  late.status = 'RECEIVED'; late.paymentDate = '2026-01-12';
  assert.equal((await own.post('/admin/jobs/billing-subscriptions/run')).data.ok, true);
  const boot2 = (await own.get('/bootstrap')).data;
  assert.equal(boot2.blocked, false);
  assert.equal(boot2.plan.status, 'active');
  assert.equal((await own.get('/customers')).status, 200, 'clientes liberado após o pagamento');
});

test('cobrança única criada pela BOUT e confirmada pela conciliação', async () => {
  const co = (await own.get('/bootstrap')).data.company.id;
  const outsider = client(S.base);
  await outsider.post('/api/auth/signup', { name: 'Fora', email: 'fora@x.com', password: 'SenhaSegura123', companyName: 'Fora SA' });
  assert.equal((await outsider.get('/admin/overview')).status, 403, 'só a equipe BOUT');
  assert.equal((await outsider.post(`/admin/companies/${co}/charges`, { description: 'x', amountCents: 1000, confirm: true })).status, 403);
  assert.equal((await outsider.get('/billing')).data.charges.length, 0, 'faturas isoladas por empresa');

  assert.equal((await own.post(`/admin/companies/${co}/charges`, { description: 'Implantação', amountCents: 150000 })).status, 400, 'exige confirmação');
  assert.equal((await own.post(`/admin/companies/${co}/charges`, { description: 'Implantação', amountCents: 100, confirm: true })).status, 400, 'valor mínimo');
  const c = await own.post(`/admin/companies/${co}/charges`, { description: 'Implantação e treinamento', amountCents: 150000, dueDate: '2099-01-10', confirm: true });
  assert.equal(c.status, 200);
  const p = Object.values(fake.payments).find(x => x.externalReference === 'charge:' + c.data.id);
  assert.equal(p.value, 1500); assert.equal(p.billingType, 'UNDEFINED');
  p.status = 'CONFIRMED';
  assert.equal((await own.post('/admin/jobs/billing-reconcile/run')).data.ok, true);
  const ch = (await own.get('/billing')).data.charges.find(x => x.id === c.data.id);
  assert.equal(ch.status, 'paid'); assert.equal(ch.kind, 'one_time');
  const ov = (await own.get('/admin/overview')).data;
  assert.equal(ov.metrics.one_time_month_cents >= 0, true);
  assert.ok(ov.companies.length >= 2);
  assert.equal(ov.companies.find(x => x.id === co).recurring, 1);
  // recorrente: o acesso muda na hora; a mensalidade nunca sobe pelo painel, só baixa para um plano mais barato
  const orig = ov.companies.find(x => x.id === co).plan_id, sub0 = Object.values(fake.subs)[0], v0 = sub0.value;
  let rp = await own.put(`/admin/companies/${co}/plan`, { planId: 'enterprise' });
  assert.equal(rp.status, 200); assert.equal(rp.data.price_lowered, false); assert.equal(sub0.value, v0, 'valor no cartão não sobe');
  assert.equal((await own.get('/admin/overview')).data.companies.find(x => x.id === co).plan_id, 'enterprise');
  assert.equal((await own.put(`/admin/companies/${co}/plan`, { planId: orig })).status, 200);
  if (orig !== 'start') {
    rp = await own.put(`/admin/companies/${co}/plan`, { planId: 'start' });
    assert.equal(rp.data.price_lowered, true); assert.equal(sub0.value, 298.12, 'mensalidade reduzida no Asaas');
  }
});

test('cancelamento mantém acesso até o fim do período e a rotina encerra depois', async () => {
  assert.equal((await own.post('/billing/cancel', {})).status, 400, 'exige confirmação');
  assert.equal((await own.post('/billing/cancel', { confirm: true })).status, 200);
  assert.equal(Object.values(fake.subs)[0].deleted, true);
  let b = (await own.get('/billing')).data;
  assert.ok(b.subscription.canceled_at); assert.equal(b.subscription.recurring, false);
  assert.ok((await own.get('/bootstrap')).data.modules.find(m => m.key === 'dashboard').active, 'acesso mantido');
  sql("UPDATE subscriptions SET current_period_end='2020-01-01'");
  assert.equal((await own.post('/admin/jobs/subscriptions-lifecycle/run')).data.ok, true);
  b = (await own.get('/billing')).data;
  assert.equal(b.subscription.status, 'canceled');
  assert.equal((await own.get('/bootstrap')).data.modules.find(m => m.key === 'dashboard').active, false, 'sem plano ativo, módulos desligados (dados preservados)');
});

test('rotinas automáticas: backup verificado, limpeza e avisos', async () => {
  for (const j of ['backup', 'cleanup', 'tasks-overdue']) {
    const r = await own.post(`/admin/jobs/${j}/run`);
    assert.equal(r.data.ok, true, j + ': ' + r.data.detail);
  }
  const jobs = (await own.get('/admin/jobs')).data;
  assert.ok(jobs.find(j => j.name === 'backup').last.ok);
  assert.equal((await fetch(S.base + '/healthz')).status, 200);
});

test('página pública para o Google, robots, sitemap e app fora do índice', async () => {
  const anon = await fetch(S.base + '/', { redirect: 'manual' });
  assert.equal(anon.status, 200);
  const html = await anon.text();
  assert.match(html, /<h1>Sistema de gestão empresarial/);
  assert.match(html, /<link rel="canonical" href="http:\/\/localhost:\d+\/">/);
  assert.match(html, /google-site-verification" content="abc123verif"/);
  assert.match(html, /"@type":"SoftwareApplication"/);
  assert.match(html, /R\$\s?298,12/);
  assert.match(html, /https:\/\/wa\.me\/11999990000/);
  assert.doesNotMatch(html, /<script>(?!.*ld\+json)/, 'sem script inline executável');
  const robots = await (await fetch(S.base + '/robots.txt')).text();
  assert.match(robots, /Disallow: \/entrar/); assert.match(robots, /Sitemap: http:\/\/localhost:\d+\/sitemap\.xml/);
  assert.match(await (await fetch(S.base + '/sitemap.xml')).text(), /<loc>http:\/\/localhost:\d+\/<\/loc>/);
  assert.match(await (await fetch(S.base + '/sitemap.xml')).text(), /<loc>http:\/\/localhost:\d+\/privacidade<\/loc>/);
  assert.match(html, /href="\/privacidade"/);
  // Política de Privacidade (LGPD), endereço usado no app da Meta
  const priv = await fetch(S.base + '/privacidade');
  assert.equal(priv.status, 200); assert.match(priv.headers.get('content-security-policy'), /img-src 'self' data:/);
  const ph = await priv.text();
  assert.match(ph, /<h1>Política de Privacidade<\/h1>/); assert.match(ph, /id="exclusao"/); assert.match(ph, /LGPD/);
  assert.match(ph, /<link rel="canonical" href="http:\/\/localhost:\d+\/privacidade">/);
  assert.doesNotMatch(ph, /<script/, 'sem script');
  const app = await fetch(S.base + '/entrar');
  assert.equal(app.status, 200); assert.equal(app.headers.get('x-robots-tag'), 'noindex, nofollow');
  // Quem já está logado vai direto para o app
  const logged = await fetch(S.base + '/', { redirect: 'manual', headers: { cookie: own.cookie() } });
  assert.equal(logged.status, 302); assert.equal(logged.headers.get('location'), '/entrar');
});

test('plano anual com 10% de desconto, só no cartão, aviso de 10 dias e cartão recusado', async () => {
  const c = client(S.base);
  await c.post('/api/auth/signup', { name: 'Anual', email: 'dono@anual.com', password: 'SenhaSegura123', companyName: 'Anual Ltda', remember: true });
  assert.equal((await c.put('/billing/profile', { legal_name: 'Anual Ltda', cpf_cnpj: '529.982.247-25', email: 'fin@anual.com' })).status, 200);
  const B = (await c.get('/billing')).data;
  const growth = B.plans.find(p => p.id === 'growth');
  assert.equal(growth.annual_cents, Math.round(119894 * 12 * 0.9), '10% de desconto no anual');
  assert.equal(B.annual_discount_pct, 10);
  assert.equal((await c.post('/billing/subscribe', { planId: 'growth', confirm: true, cycle: 'yearly', expectedCents: 119894 })).status, 400, 'valor anual tem que bater');
  const r = await c.post('/billing/subscribe', { planId: 'growth', confirm: true, cycle: 'yearly', expectedCents: growth.annual_cents });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const subId = Object.keys(fake.subs).pop(), sub = fake.subs[subId];
  assert.deepEqual([sub.cycle, sub.billingType, sub.value], ['YEARLY', 'CREDIT_CARD', growth.annual_cents / 100]);
  assert.ok(!JSON.stringify(sub).includes('creditCard"'), 'nenhum dado de cartão passa pelo BOUT Business');
  const pay = Object.values(fake.payments).find(p => p.subscription === subId);
  // cartão recusado: aviso + botão para atualizar o cartão
  assert.equal((await hook({ id: 'evt_ref', event: 'PAYMENT_CREDIT_CARD_CAPTURE_REFUSED', payment: pay })).status, 200);
  await wait(300);
  let b = (await c.get('/billing')).data;
  assert.ok(b.card_problem && b.card_problem.invoice_url, 'mostra Atualizar cartão');
  assert.ok((await c.get('/notifications')).data.some(n => n.title === 'Não conseguimos cobrar no seu cartão'));
  // pagamento confirmado: período de 1 ano e aviso some
  pay.status = 'CONFIRMED'; pay.paymentDate = new Date().toISOString().slice(0, 10);
  await hook({ id: 'evt_ok_anual', event: 'PAYMENT_CONFIRMED', payment: pay }); await wait(300);
  b = (await c.get('/billing')).data;
  assert.equal(b.subscription.status, 'active');
  assert.equal(b.subscription.cycle, 'yearly');
  const end = new Date(pay.dueDate + 'T12:00:00Z'); end.setUTCFullYear(end.getUTCFullYear() + 1);
  assert.equal(b.subscription.current_period_end, end.toISOString().slice(0, 10), 'pago por 1 ano');
  assert.equal(b.card_problem, null);
  assert.equal(b.charges[0].description, 'Anuidade BOUT GROWTH');
  assert.equal((await c.post('/billing/subscribe', { planId: 'essential', confirm: true, expectedCents: 59421 })).status, 409, 'troca de plano anual é com a equipe BOUT');
  assert.equal((await c.put('/billing/payment-mode', { mode: 'manual', confirm: true })).status, 400, 'não volta para Pix/boleto');
  // aviso prévio de 10 dias (só informa a data)
  const in10 = new Date(Date.now() - 3 * 36e5 + 10 * 864e5).toISOString().slice(0, 10);
  sql('UPDATE subscriptions SET current_period_end=? WHERE gateway_subscription_id=?', in10, subId);
  const j = await own.post('/admin/jobs/renewal-notice/run');
  assert.equal(j.data.ok, true, j.data.detail);
  const n = (await c.get('/notifications')).data.find(x => x.title === 'Faltam 10 dias para a renovação do seu plano');
  assert.ok(n, 'aviso de 10 dias');
  assert.match(n.body, new RegExp(in10.split('-').reverse().join('/')));
  assert.doesNotMatch(n.body, /cancel/i, 'o aviso não sugere cancelar');
  await own.post('/admin/jobs/renewal-notice/run');
  assert.equal((await c.get('/notifications')).data.filter(x => x.title === n.title).length, 1, 'um aviso por período');
});
