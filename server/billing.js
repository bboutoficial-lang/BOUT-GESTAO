'use strict';
// Pagamentos do BOUT Business: assinatura mensal (plano) e cobrança única (serviços avulsos criados pela BOUT).
// Regras: o plano só muda para pago após confirmação do gateway consultada no servidor; nenhuma cobrança
// é criada sem confirmação explícita; dados de cartão nunca passam por aqui.
const crypto = require('crypto');
const D = require('./db');
const gw = require('./asaas');
const audit = require('./audit');
const { fail, send, readBody, readJson, ipOf, V } = require('./http');
const { need } = require('./access');

const today = () => new Date().toISOString().slice(0, 10);
const ANNUAL_DISCOUNT = 0.10;
const annualCents = c => (c == null ? null : Math.round(c * 12 * (1 - ANNUAL_DISCOUNT)));
const addYear = d => { const x = new Date(d + 'T12:00:00Z'); x.setUTCFullYear(x.getUTCFullYear() + 1); return x.toISOString().slice(0, 10); };
const addMonth = d => { const x = new Date(d + 'T12:00:00Z'); x.setUTCMonth(x.getUTCMonth() + 1); return x.toISOString().slice(0, 10); };
const cents = v => Math.round(Number(v) * 100);
const MODE = { manual: 'UNDEFINED', card_auto: 'CREDIT_CARD' };
const STATUS = { PENDING: 'pending', AWAITING_RISK_ANALYSIS: 'pending', CONFIRMED: 'paid', RECEIVED: 'paid', RECEIVED_IN_CASH: 'paid', OVERDUE: 'overdue', REFUNDED: 'refunded', REFUND_REQUESTED: 'refunded', CHARGEBACK_REQUESTED: 'refunded' };

/* ---------- validação de CPF/CNPJ ---------- */
function validDoc(raw) {
  const d = String(raw || '').replace(/\D/g, '');
  if (/^(\d)\1+$/.test(d)) return null;
  const calc = (s, w) => { const r = s.split('').reduce((a, c, i) => a + +c * w[i], 0) % 11; return r < 2 ? 0 : 11 - r; };
  if (d.length === 11) {
    const v1 = (d.slice(0, 9).split('').reduce((a, c, i) => a + +c * (10 - i), 0) * 10) % 11 % 10;
    const v2 = (d.slice(0, 10).split('').reduce((a, c, i) => a + +c * (11 - i), 0) * 10) % 11 % 10;
    return v1 === +d[9] && v2 === +d[10] ? d : null;
  }
  if (d.length === 14) {
    const w1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2], w2 = [6, ...w1];
    return calc(d.slice(0, 12), w1) === +d[12] && calc(d.slice(0, 13), w2) === +d[13] ? d : null;
  }
  return null;
}

/* ---------- avisos para quem cuida do financeiro da empresa ---------- */
function notifyBilling(companyId, n) {
  const users = D.all(`SELECT DISTINCT m.user_id FROM memberships m JOIN role_permissions rp ON rp.role_id=m.role_id
    WHERE m.company_id=? AND m.status='active' AND rp.permission_key='billing.manage'`, companyId);
  for (const u of users) D.run('INSERT OR IGNORE INTO notifications (id, company_id, user_id, kind, title, body, link, dedupe_key, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
    D.uuid(), companyId, u.user_id, 'billing', n.title, n.body || null, '#/configuracoes/plano', n.dedupe ? `${n.dedupe}:${u.user_id}` : null, D.now());
}

/* ---------- aplica o estado de uma cobrança CONSULTADA no gateway ---------- */
function applyPayment(p) {
  if (!p || !p.id) return null;
  return D.tx(() => {
    let ch = D.get('SELECT * FROM charges WHERE gateway_payment_id=?', p.id);
    const ref = String(p.externalReference || '');
    if (!ch && ref.startsWith('charge:')) ch = D.get('SELECT * FROM charges WHERE id=?', ref.slice(7));
    let sub = p.subscription ? D.get('SELECT * FROM subscriptions WHERE gateway_subscription_id=?', p.subscription) : null;
    if (!ch && sub) {
      const plan = D.get('SELECT * FROM plans WHERE id=?', sub.pending_plan_id || sub.plan_id);
      const id = D.uuid();
      D.run(`INSERT INTO charges (id, company_id, kind, description, amount_cents, status, due_date, plan_id, gateway, gateway_payment_id, gateway_subscription_id, invoice_url, created_at, updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, id, sub.company_id, 'subscription', `${sub.cycle === 'yearly' ? 'Anuidade' : 'Mensalidade'} ${plan.name}`, cents(p.value), 'pending', p.dueDate || today(), plan.id, 'asaas', p.id, p.subscription, p.invoiceUrl || null, D.now(), D.now());
      ch = D.get('SELECT * FROM charges WHERE id=?', id);
    }
    if (!ch) { console.warn('[billing] cobrança sem vínculo no BOUT Business:', p.id); return null; }
    if (!sub && ch.gateway_subscription_id) sub = D.get('SELECT * FROM subscriptions WHERE gateway_subscription_id=?', ch.gateway_subscription_id);
    const status = p.deleted ? 'canceled' : STATUS[p.status] || ch.status;
    const wasPaid = ch.status === 'paid';
    D.run(`UPDATE charges SET status=?, amount_cents=?, due_date=?, invoice_url=COALESCE(?, invoice_url), gateway_payment_id=?, paid_at=?, last_checked_at=?, updated_at=?, card_refused_at=CASE WHEN ?='paid' THEN NULL ELSE card_refused_at END WHERE id=?`,
      status, p.value ? cents(p.value) : ch.amount_cents, p.dueDate || ch.due_date, p.invoiceUrl || null, p.id,
      status === 'paid' ? (ch.paid_at || p.clientPaymentDate || p.paymentDate || D.now()) : null, D.now(), D.now(), status, ch.id);
    if (status !== ch.status) audit.log({ companyId: ch.company_id, action: 'status', entity: 'charge', entityId: ch.id, changes: { status: [ch.status, status] } });

    if (ch.kind === 'subscription' && sub) {
      if (status === 'paid' && !wasPaid) {
        const plan = ch.plan_id || sub.pending_plan_id || sub.plan_id;
        D.run(`UPDATE subscriptions SET status='active', plan_id=?, pending_plan_id=NULL, past_due_since=NULL, current_period_end=?, updated_at=? WHERE id=?`,
          plan, (sub.cycle === 'yearly' ? addYear : addMonth)(p.dueDate || today()), D.now(), sub.id);
        notifyBilling(ch.company_id, { title: 'Pagamento confirmado', body: `${ch.description}: obrigado! Seu plano está ativo e o acesso está liberado.`, dedupe: `paid:${ch.id}` });
      }
      if (status === 'overdue' && sub.status !== 'canceled') {
        D.run("UPDATE subscriptions SET status=CASE WHEN status='active' THEN 'past_due' ELSE status END, past_due_since=COALESCE(past_due_since, ?), updated_at=? WHERE id=?", D.now(), D.now(), sub.id);
        notifyBilling(ch.company_id, { title: 'Mensalidade em atraso', body: `${ch.description} venceu em ${ch.due_date.split('-').reverse().join('/')}. O acesso aos módulos fica pausado até o pagamento ser confirmado.`, dedupe: `overdue:${ch.id}` });
      }
    }
    if (ch.kind === 'one_time' && status === 'paid' && !wasPaid)
      notifyBilling(ch.company_id, { title: 'Pagamento confirmado', body: ch.description, dedupe: `paid:${ch.id}` });
    return D.get('SELECT * FROM charges WHERE id=?', ch.id);
  });
}

/* ---------- webhook (sem sessão; autenticado pelo token configurado no Asaas) ---------- */
async function processEvent(id) {
  const ev = D.get('SELECT * FROM billing_events WHERE id=?', id);
  if (!ev || ev.processed_at) return;
  try {
    const body = JSON.parse(ev.payload);
    if (body.payment && body.payment.id) {
      // Nunca confia no corpo recebido: consulta a cobrança diretamente no gateway
      const fresh = await gw.getPayment(body.payment.id).catch(e => { if (/não encontrad|not found|404/i.test(e.message)) return { ...body.payment, deleted: true }; throw e; });
      const ch = applyPayment(ev.event === 'PAYMENT_DELETED' ? { ...fresh, deleted: true } : fresh);
      if (ch && ev.event === 'PAYMENT_CREDIT_CARD_CAPTURE_REFUSED' && ch.status !== 'paid') {
        D.run('UPDATE charges SET card_refused_at=?, updated_at=? WHERE id=?', D.now(), D.now(), ch.id);
        notifyBilling(ch.company_id, { title: 'Não conseguimos cobrar no seu cartão', body: `${ch.description}: atualize o cartão em Plano e pagamentos para manter o plano ativo.`, dedupe: `cardref:${ch.id}` });
      }
    } else if (body.subscription && body.subscription.id && /SUBSCRIPTION_(DELETED|INACTIVATED)/.test(ev.event)) {
      D.run('UPDATE subscriptions SET canceled_at=COALESCE(canceled_at, ?), updated_at=? WHERE gateway_subscription_id=?', D.now(), D.now(), body.subscription.id);
    }
    D.run('UPDATE billing_events SET processed_at=?, attempts=attempts+1, error=NULL WHERE id=?', D.now(), id);
  } catch (e) {
    D.run('UPDATE billing_events SET attempts=attempts+1, error=? WHERE id=?', String(e.message).slice(0, 300), id);
    console.error('[billing] falha ao processar evento', id, e.message);
  }
}

async function webhook(req, res) {
  const expected = process.env.ASAAS_WEBHOOK_TOKEN || '';
  if (!expected) return send(res, 503, { erro: 'Webhook de pagamentos não configurado' });
  const got = String(req.headers['asaas-access-token'] || '');
  const a = Buffer.from(got), b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) { console.warn('[billing] webhook com token inválido de', ipOf(req)); return send(res, 401, { erro: 'Token inválido' }); }
  let body; try { body = JSON.parse(await readBody(req, 5e5)); } catch (_) { return send(res, 400, { erro: 'JSON inválido' }); }
  if (!body || !body.id || !body.event) return send(res, 400, { erro: 'Evento inválido' });
  const r = D.run('INSERT OR IGNORE INTO billing_events (id, gateway, event, payload, received_at) VALUES (?,?,?,?,?)', String(body.id), 'asaas', String(body.event), JSON.stringify(body), D.now());
  send(res, 200, { received: true, duplicate: !r.changes });
  if (r.changes) setImmediate(() => processEvent(String(body.id)));
}

/* ---------- consultas ---------- */
const profileOf = cid => D.get('SELECT * FROM billing_profiles WHERE company_id=?', cid);
const subOf = cid => D.get('SELECT * FROM subscriptions WHERE company_id=?', cid);
const pubProfile = p => p && { legal_name: p.legal_name, cpf_cnpj: p.cpf_cnpj, email: p.email, phone: p.phone, linked: !!p.gateway_customer_id };
const plansOut = () => D.all('SELECT id, name, price_cents FROM plans WHERE active=1 ORDER BY sort').map(p => ({ ...p, annual_cents: annualCents(p.price_cents), limits: require('./limits').forPlan(p.id) }));
const chargesOf = cid => D.all('SELECT id, kind, description, amount_cents, status, due_date, paid_at, invoice_url, created_at FROM charges WHERE company_id=? ORDER BY due_date DESC, created_at DESC LIMIT 60', cid);

async function ensureCustomer(profile, companyId) {
  if (profile.gateway_customer_id) return profile.gateway_customer_id;
  const c = await gw.createCustomer({ ...profile, company_id: companyId });
  D.run('UPDATE billing_profiles SET gateway_customer_id=? WHERE company_id=?', c.id, companyId);
  return c.id;
}

/* ---------- rotas ---------- */
function register(on) {
  on('GET', '/billing', ctx => {
    need(ctx, 'billing.manage');
    const s = subOf(ctx.company.id);
    return { configured: gw.configured(), environment: gw.environment(), profile: pubProfile(profileOf(ctx.company.id)),
      subscription: s && { plan_id: s.plan_id, plan: (D.get('SELECT name FROM plans WHERE id=?', s.plan_id) || {}).name, status: s.status, pending_plan_id: s.pending_plan_id,
        current_period_end: s.current_period_end, canceled_at: s.canceled_at, past_due_since: s.past_due_since, recurring: !!s.gateway_subscription_id && !s.canceled_at, payment_mode: s.payment_mode || 'manual', cycle: s.cycle || 'monthly' },
      plans: plansOut(), usage: require('./limits').usage(ctx.company.id), charges: chargesOf(ctx.company.id), annual_discount_pct: ANNUAL_DISCOUNT * 100,
      card_problem: D.get("SELECT id, description, invoice_url, due_date FROM charges WHERE company_id=? AND kind='subscription' AND status IN ('pending','overdue') AND invoice_url IS NOT NULL AND (card_refused_at IS NOT NULL OR status='overdue') ORDER BY due_date LIMIT 1", ctx.company.id) };
  });

  on('PUT', '/billing/profile', async (ctx, req) => {
    need(ctx, 'billing.manage');
    const b = await readJson(req);
    const doc = validDoc(b.cpf_cnpj); if (!doc) fail(400, 'CPF ou CNPJ inválido');
    const p = { legal_name: V.str(b.legal_name, { name: 'Nome ou razão social', required: true, min: 2, max: 120 }), cpf_cnpj: doc,
      email: V.email(b.email), phone: V.str(String(b.phone || '').replace(/\D/g, ''), { name: 'Telefone', max: 15 }) };
    const old = profileOf(ctx.company.id);
    if (old && old.gateway_customer_id && gw.configured()) await gw.updateCustomer(old.gateway_customer_id, p);
    D.run(`INSERT INTO billing_profiles (company_id, legal_name, cpf_cnpj, email, phone, updated_at, updated_by) VALUES (?,?,?,?,?,?,?)
      ON CONFLICT(company_id) DO UPDATE SET legal_name=excluded.legal_name, cpf_cnpj=excluded.cpf_cnpj, email=excluded.email, phone=excluded.phone, updated_at=excluded.updated_at, updated_by=excluded.updated_by`,
      ctx.company.id, p.legal_name, p.cpf_cnpj, p.email, p.phone, D.now(), ctx.user.id);
    audit.log({ companyId: ctx.company.id, userId: ctx.user.id, action: 'update', entity: 'billing_profile', ip: ipOf(req), changes: { legal_name: p.legal_name, email: p.email } });
    return pubProfile(profileOf(ctx.company.id));
  });

  on('POST', '/billing/subscribe', async (ctx, req) => {
    need(ctx, 'billing.manage');
    if (!gw.configured()) fail(503, 'Pagamentos ainda não configurados neste servidor');
    const b = await readJson(req);
    const plan = D.get('SELECT * FROM plans WHERE id=? AND active=1', String(b.planId || ''));
    if (!plan) fail(400, 'Plano inválido');
    if (plan.price_cents == null) fail(400, `${plan.name} tem condições personalizadas. Fale com a equipe BOUT.`);
    const cycle = b.cycle === 'yearly' ? 'yearly' : 'monthly';
    const price = cycle === 'yearly' ? annualCents(plan.price_cents) : plan.price_cents;
    if (b.confirm !== true || Number(b.expectedCents) !== price) fail(400, 'Confirme o plano e o valor antes de continuar');
    const profile = profileOf(ctx.company.id); if (!profile) fail(400, 'Preencha os dados de cobrança antes');
    const sub = subOf(ctx.company.id);
    const desc = `${plan.name} · BOUT Business · ${ctx.company.name}`.slice(0, 300);
    if (sub.gateway_subscription_id && !sub.canceled_at) {
      // Troca de plano: vale a partir da próxima mensalidade, sem cobrança proporcional (nada é cobrado duas vezes)
      if ((sub.pending_plan_id || sub.plan_id) === plan.id) fail(400, 'Este já é o seu plano');
      if ((sub.cycle || 'monthly') === 'yearly' || cycle === 'yearly') fail(409, 'Mudanças em plano anual (ou de mensal para anual) são feitas com a equipe BOUT, para ajustar o valor proporcional certinho. Fale com a gente.');
      await gw.updateSubscription(sub.gateway_subscription_id, { cents: plan.price_cents, description: desc });
      D.tx(() => {
        if (sub.status === 'active' || sub.status === 'past_due') D.run('UPDATE subscriptions SET plan_id=?, pending_plan_id=NULL, updated_at=? WHERE id=?', plan.id, D.now(), sub.id);
        else D.run('UPDATE subscriptions SET pending_plan_id=?, updated_at=? WHERE id=?', plan.id, D.now(), sub.id);
        D.run("UPDATE charges SET amount_cents=?, plan_id=?, description=?, updated_at=? WHERE company_id=? AND kind='subscription' AND status IN ('pending','overdue')", plan.price_cents, plan.id, `Mensalidade ${plan.name}`, D.now(), ctx.company.id);
        audit.log({ companyId: ctx.company.id, userId: ctx.user.id, action: 'change_plan', entity: 'subscription', entityId: sub.id, ip: ipOf(req), changes: { plan: [sub.plan_id, plan.id] } });
      });
      const open = D.get("SELECT invoice_url FROM charges WHERE company_id=? AND kind='subscription' AND status IN ('pending','overdue') ORDER BY due_date LIMIT 1", ctx.company.id);
      return { changed: true, invoiceUrl: open ? open.invoice_url : null };
    }
    // Assinaturas novas: somente cartão de crédito com cobrança automática
    const mode = 'card_auto';
    const customer = await ensureCustomer(profile, ctx.company.id);
    const created = await gw.createSubscription({ customer, cents: price, dueDate: today(), description: `${desc}${cycle === 'yearly' ? ' · anual' : ''}`, ref: ctx.company.id, billingType: MODE[mode], cycle: cycle === 'yearly' ? 'YEARLY' : 'MONTHLY' });
    D.run("UPDATE subscriptions SET gateway='asaas', gateway_subscription_id=?, pending_plan_id=?, payment_mode=?, cycle=?, canceled_at=NULL, updated_at=? WHERE id=?", created.id, plan.id, mode, cycle, D.now(), sub.id);
    audit.log({ companyId: ctx.company.id, userId: ctx.user.id, action: 'subscribe', entity: 'subscription', entityId: sub.id, ip: ipOf(req), changes: { plan: plan.id, amount_cents: price, cycle, payment_mode: mode } });
    let invoiceUrl = null;
    try {
      const pays = await gw.subscriptionPayments(created.id);
      for (const p of (pays.data || [])) { const c = applyPayment(p); if (c && !invoiceUrl && c.status !== 'paid') invoiceUrl = c.invoice_url; }
    } catch (e) { console.error('[billing] não foi possível buscar a primeira mensalidade agora:', e.message); }
    return { created: true, invoiceUrl };
  });

  // Troca a forma de cobrança da assinatura existente (cartão automático ⇄ Pix/boleto/cartão a cada fatura). Não gera cobrança extra.
  on('PUT', '/billing/payment-mode', async (ctx, req) => {
    need(ctx, 'billing.manage');
    if (!gw.configured()) fail(503, 'Pagamentos ainda não configurados neste servidor');
    const b = await readJson(req);
    if (b.mode !== 'card_auto') fail(400, 'As assinaturas são cobradas no cartão de crédito');
    const mode = 'card_auto';
    const sub = subOf(ctx.company.id);
    if (!sub.gateway_subscription_id || sub.canceled_at) fail(400, 'Não há assinatura recorrente ativa');
    if ((sub.payment_mode || 'manual') === mode) fail(400, 'Esta já é a forma de cobrança da assinatura');
    if (b.confirm !== true) fail(400, 'Confirme a troca da forma de cobrança');
    await gw.updateSubscription(sub.gateway_subscription_id, { billingType: MODE[mode] });
    D.run('UPDATE subscriptions SET payment_mode=?, updated_at=? WHERE id=?', mode, D.now(), sub.id);
    audit.log({ companyId: ctx.company.id, userId: ctx.user.id, action: 'payment_mode', entity: 'subscription', entityId: sub.id, ip: ipOf(req), changes: { payment_mode: [sub.payment_mode || 'manual', mode] } });
    const open = D.get("SELECT invoice_url FROM charges WHERE company_id=? AND kind='subscription' AND status IN ('pending','overdue') ORDER BY due_date LIMIT 1", ctx.company.id);
    return { ok: true, mode, invoiceUrl: open ? open.invoice_url : null };
  });

  on('POST', '/billing/cancel', async (ctx, req) => {
    need(ctx, 'billing.manage');
    const b = await readJson(req);
    if (b.confirm !== true) fail(400, 'Confirme o cancelamento');
    const sub = subOf(ctx.company.id);
    if (!sub.gateway_subscription_id || sub.canceled_at) fail(400, 'Não há assinatura recorrente ativa');
    await gw.cancelSubscription(sub.gateway_subscription_id);
    D.tx(() => {
      // O acesso continua até o fim do período já pago; a rotina diária encerra depois
      D.run('UPDATE subscriptions SET canceled_at=?, pending_plan_id=NULL, updated_at=? WHERE id=?', D.now(), D.now(), sub.id);
      D.run("UPDATE charges SET status='canceled', updated_at=? WHERE company_id=? AND kind='subscription' AND status='pending'", D.now(), ctx.company.id);
      audit.log({ companyId: ctx.company.id, userId: ctx.user.id, action: 'cancel', entity: 'subscription', entityId: sub.id, ip: ipOf(req) });
    });
    return { ok: true, accessUntil: sub.current_period_end };
  });

  /* ----- Painel BOUT (administradores da plataforma). Sem acesso a dados operacionais das empresas. ----- */
  const admin = ctx => { if (!ctx.user.is_platform_admin) fail(403, 'Área exclusiva da equipe BOUT'); };
  on('GET', '/admin/overview', ctx => {
    admin(ctx);
    const all = D.all(`SELECT c.id, c.name, c.segment, c.created_at, c.archived_at, c.ai_monthly_limit AS ai_custom, s.plan_id, s.cycle, p.name AS plan, p.price_cents, s.status, s.gateway_subscription_id IS NOT NULL AND s.canceled_at IS NULL AS recurring,
      s.past_due_since, (SELECT count(*) FROM memberships m WHERE m.company_id=c.id AND m.status='active') AS members, bp.legal_name IS NOT NULL AS has_profile
      FROM companies c JOIN subscriptions s ON s.company_id=c.id JOIN plans p ON p.id=s.plan_id LEFT JOIN billing_profiles bp ON bp.company_id=c.id ORDER BY c.created_at DESC`);
    const ai = require('./ai');
    for (const c of all) c.ai = ai.credits(c.id);
    const companies = all.filter(c => !c.archived_at), archived = all.filter(c => c.archived_at);
    const paying = companies.filter(c => c.status === 'active' && c.recurring && c.price_cents);
    const mrr = paying.reduce((a, c) => a + (c.cycle === 'yearly' ? Math.round(annualCents(c.price_cents) / 12) : c.price_cents), 0);
    const month = today().slice(0, 7);
    const oneTime = D.get("SELECT COALESCE(sum(amount_cents),0) v FROM charges WHERE kind='one_time' AND status='paid' AND substr(paid_at,1,7)=?", month).v;
    return { configured: gw.configured(), environment: gw.environment(), companies, archived, plans: plansOut(),
      metrics: { companies: companies.length, paying: paying.length, mrr_cents: mrr, arr_cents: mrr * 12, past_due: companies.filter(c => c.status === 'past_due').length, one_time_month_cents: oneTime },
      jobs: D.all('SELECT job, max(started_at) AS last, (SELECT ok FROM job_runs j2 WHERE j2.job=j.job ORDER BY id DESC LIMIT 1) AS ok FROM job_runs j GROUP BY job') };
  });
  on('PUT', '/admin/companies/:id/plan', async (ctx, req, P) => {
    admin(ctx);
    const b = await readJson(req);
    const plan = D.get('SELECT * FROM plans WHERE id=?', String(b.planId || '')); if (!plan) fail(400, 'Plano inválido');
    const sub = subOf(P.id); if (!sub) fail(404, 'Empresa não encontrada');
    if (sub.gateway_subscription_id && !sub.canceled_at) {
      // Assinatura recorrente: o acesso muda na hora. A mensalidade no cartão nunca sobe por aqui (sem cobrança extra
      // sem o aceite da empresa); só baixa quando o novo plano é mais barato (mensal). Subir o valor: a empresa troca em Plano e pagamentos.
      const cur = D.get('SELECT * FROM plans WHERE id=?', sub.plan_id);
      const lower = (sub.cycle || 'monthly') === 'monthly' && plan.price_cents != null && cur && cur.price_cents != null && plan.price_cents < cur.price_cents;
      if (lower) await gw.updateSubscription(sub.gateway_subscription_id, { cents: plan.price_cents, description: `${plan.name} · BOUT Business · ${(D.get('SELECT name FROM companies WHERE id=?', P.id) || {}).name || ''}`.slice(0, 300) });
      D.tx(() => {
        D.run('UPDATE subscriptions SET plan_id=?, pending_plan_id=NULL, updated_at=? WHERE id=?', plan.id, D.now(), sub.id);
        D.run(`UPDATE charges SET plan_id=?, description=?${lower ? ', amount_cents=' + Number(plan.price_cents) : ''}, updated_at=? WHERE company_id=? AND kind='subscription' AND status IN ('pending','overdue')`,
          plan.id, `${sub.cycle === 'yearly' ? 'Anuidade' : 'Mensalidade'} ${plan.name}`, D.now(), P.id);
        audit.log({ companyId: P.id, userId: ctx.user.id, action: 'admin_plan', entity: 'subscription', entityId: sub.id, ip: ipOf(req), changes: { plan: [sub.plan_id, plan.id], recurring: true, price_lowered: lower } });
      });
      return { ok: true, recurring: true, price_lowered: lower };
    }
    D.run("UPDATE subscriptions SET plan_id=?, status='manual', updated_at=? WHERE id=?", plan.id, D.now(), sub.id);
    audit.log({ companyId: P.id, userId: ctx.user.id, action: 'admin_plan', entity: 'subscription', entityId: sub.id, ip: ipOf(req), changes: { plan: [sub.plan_id, plan.id] } });
    return { ok: true };
  });
  on('POST', '/admin/companies/:id/archive', async (ctx, req, P) => {
    admin(ctx);
    const co = D.get('SELECT * FROM companies WHERE id=?', P.id); if (!co) fail(404, 'Empresa não encontrada');
    const b = await readJson(req);
    if (b.restore) {
      if (!co.archived_at) fail(400, 'Esta empresa não está arquivada');
      D.run('UPDATE companies SET archived_at=NULL, updated_at=? WHERE id=?', D.now(), co.id);
      audit.log({ companyId: co.id, userId: ctx.user.id, action: 'restore', entity: 'company', entityId: co.id, ip: ipOf(req) });
      return { ok: true };
    }
    if (co.archived_at) fail(400, 'Esta empresa já está arquivada');
    if (b.confirm !== true) fail(400, 'Confirme o arquivamento');
    const sub = subOf(co.id);
    if (sub && sub.gateway_subscription_id && !sub.canceled_at) fail(409, 'Esta empresa tem assinatura recorrente ativa. Cancele a assinatura antes de arquivar.');
    if (D.get("SELECT 1 FROM charges WHERE company_id=? AND status IN ('pending','overdue') AND gateway_payment_id IS NOT NULL", co.id)) fail(409, 'Esta empresa tem cobranças em aberto no Asaas. Resolva-as antes de arquivar.');
    D.tx(() => {
      D.run('UPDATE companies SET archived_at=?, updated_at=? WHERE id=?', D.now(), D.now(), co.id);
      D.run('UPDATE sessions SET active_company_id=NULL WHERE active_company_id=?', co.id);
      audit.log({ companyId: co.id, userId: ctx.user.id, action: 'archive', entity: 'company', entityId: co.id, ip: ipOf(req) });
    });
    return { ok: true };
  });
  on('GET', '/admin/companies/:id/charges', (ctx, req, P) => { admin(ctx); return { charges: chargesOf(P.id), profile: pubProfile(profileOf(P.id)) }; });
  on('POST', '/admin/companies/:id/charges', async (ctx, req, P) => {
    admin(ctx);
    if (!gw.configured()) fail(503, 'Pagamentos ainda não configurados neste servidor');
    const co = D.get('SELECT * FROM companies WHERE id=?', P.id); if (!co) fail(404, 'Empresa não encontrada');
    const profile = profileOf(co.id); if (!profile) fail(400, 'A empresa ainda não preencheu os dados de cobrança');
    const b = await readJson(req);
    const description = V.str(b.description, { name: 'Descrição', required: true, max: 300 });
    const amount = Math.round(Number(b.amountCents)); if (!Number.isInteger(amount) || amount < 500 || amount > 10000000) fail(400, 'Valor inválido (mínimo R$ 5,00)');
    const due = V.date(b.dueDate, 'Vencimento') || today(); if (due < today()) fail(400, 'O vencimento não pode estar no passado');
    if (b.confirm !== true) fail(400, 'Confirme a cobrança');
    const id = D.uuid();
    D.run(`INSERT INTO charges (id, company_id, kind, description, amount_cents, status, due_date, gateway, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      id, co.id, 'one_time', description, amount, 'pending', due, 'asaas', ctx.user.id, D.now(), D.now());
    try {
      const customer = await ensureCustomer(profile, co.id);
      const p = await gw.createPayment({ customer, cents: amount, dueDate: due, description, ref: 'charge:' + id });
      D.run('UPDATE charges SET gateway_payment_id=?, invoice_url=?, updated_at=? WHERE id=?', p.id, p.invoiceUrl || null, D.now(), id);
    } catch (e) { D.run('DELETE FROM charges WHERE id=?', id); throw e; }
    audit.log({ companyId: co.id, userId: ctx.user.id, action: 'create', entity: 'charge', entityId: id, ip: ipOf(req), changes: { description, amount_cents: amount, due } });
    notifyBilling(co.id, { title: 'Nova cobrança da BOUT', body: `${description} · vence em ${due.split('-').reverse().join('/')}` });
    return D.get('SELECT id, status, invoice_url FROM charges WHERE id=?', id);
  });
}

module.exports = { register, webhook, applyPayment, processEvent, validDoc, notifyBilling, annualCents };
