'use strict';
// BOUT Marketing: planejamento, campanhas, investimento (com Finance), resultados informados, atribuição do CRM,
// indicadores só com dados reais, calendário com aprovação, permissões e isolamento.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let S, own, mkt, sales, other, CAMP, PLAN;
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });
const day = (n = 0) => new Date(Date.now() - 3 * 36e5 + n * 864e5).toISOString().slice(0, 10);
async function invite(role, email, name) {
  const roles = (await own.get('/team')).data.roles, inv = await own.post('/invites', { email, roleId: roles.find(r => r.key === role).id });
  const c = client(S.base); await signup(c, name, email, null, { invite: inv.data.link.split('#convite/')[1] }); return c;
}
before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth' });
  own = client(S.base);
  await signup(own, 'Mara Dona', 'mara@mk.com', 'Agência Mara');
  for (const k of ['marketing', 'finance', 'crm']) assert.equal((await own.post(`/modules/${k}/toggle`, { enabled: true, withDependencies: true })).status, 200);
  mkt = await invite('marketing', 'mkt@mk.com', 'Marketing');
  sales = await invite('sales', 'ven@mk.com', 'Vendas');
  other = client(S.base); await signup(other, 'Outro', 'outro@mk.com', 'Outra');
});
after(() => S && S.stop());

test('planejamento e campanhas', async () => {
  assert.equal((await mkt.post('/marketing/plans', { title: 'Q1', period_start: day(5), period_end: day(1) })).status, 400);
  PLAN = (await mkt.post('/marketing/plans', { title: 'Mês atual', period_start: day(-20), period_end: day(10), budget_cents: 100000, target_leads: 50, target_cpl_cents: 2000, target_roas_bp: 30000 })).data.id;
  CAMP = (await mkt.post('/marketing/campaigns', { name: 'Black Friday', channel: 'instagram', objective: 'leads', status: 'active', plan_id: PLAN, start_date: day(-10) })).data.id;
  assert.equal((await mkt.post('/marketing/campaigns', { name: 'Black Friday' })).status, 409);
  assert.equal((await sales.post('/marketing/campaigns', { name: 'X' })).status, 403);
  const r = (await mkt.get('/marketing/campaigns')).data.rows[0];
  assert.equal(r.m.spend_cents, 0); assert.equal(r.m.cpl_cents, null, 'sem dados: indicador vazio'); assert.equal(r.m.roas, null);
  assert.equal((await other.get('/marketing/campaigns/' + CAMP)).status === 200, false, 'isolamento');
});

test('investimento, resultados, CRM e indicadores reais', async () => {
  assert.equal((await mkt.post(`/marketing/campaigns/${CAMP}/spend`, { amount_cents: 1000, date: day(2) })).status, 400, 'não lança futuro');
  const sp = await mkt.post(`/marketing/campaigns/${CAMP}/spend`, { amount_cents: 50000, date: day(-3), finance: true, paid: true, notes: 'Meta Ads' });
  assert.equal(sp.status, 200); assert.ok(sp.data.fin_entry_id);
  const fin = (await own.get('/finance/entries/' + sp.data.fin_entry_id)).data; assert.equal(fin.kind, 'expense'); assert.equal(fin.amount_cents, 50000);
  assert.equal((await mkt.post(`/marketing/spend/${sp.data.id}/archive`)).status, 409, 'lançado no financeiro');
  assert.equal((await mkt.post(`/marketing/campaigns/${CAMP}/results`, { leads: 5 })).status, 400, 'fonte obrigatória');
  assert.equal((await mkt.post(`/marketing/campaigns/${CAMP}/results`, { source: 'Meta', impressions: 10, clicks: 20 })).status, 400);
  assert.equal((await mkt.post(`/marketing/campaigns/${CAMP}/results`, { date: day(-2), source: 'Gerenciador do Meta', impressions: 20000, clicks: 400, leads: 20 })).status, 200);
  // negócios do CRM ligados à campanha
  const st = (await sales.get('/crm/setup')).data;
  assert.ok(st.campaigns.some(c => c.id === CAMP));
  const pipeline_id = st.pipelines[0].id;
  const d1 = (await sales.post('/crm/deals', { pipeline_id, title: 'Cliente A', lead_name: 'A', value_cents: 80000, campaign_id: CAMP })).data.id;
  await sales.post('/crm/deals', { pipeline_id, title: 'Cliente B', lead_name: 'B', value_cents: 30000, campaign_id: CAMP });
  assert.equal((await sales.post('/crm/deals', { pipeline_id, title: 'C', lead_name: 'C', campaign_id: 'x' })).status, 400);
  await sales.put('/crm/deals/' + d1, { pipeline_id, title: 'Cliente A editado', lead_name: 'A', value_cents: 80000 });
  assert.equal((await sales.post(`/crm/deals/${d1}/won`, {})).status, 200);
  const c = (await mkt.get('/marketing/campaigns/' + CAMP)).data;
  assert.equal(c.m.leads_crm, 2, 'edição sem campaign_id mantém a campanha'); assert.equal(c.m.leads, 22);
  assert.equal(c.m.spend_cents, 50000); assert.equal(c.m.cpl_cents, Math.round(50000 / 22)); assert.equal(c.m.ctr_pct, 2);
  assert.equal(c.m.sales_crm, 1); assert.equal(c.m.revenue_cents, 80000); assert.equal(c.m.roas, 1.6); assert.equal(c.m.cac_cents, 50000); assert.equal(c.m.roi_pct, 60); assert.equal(c.m.conversion_pct, 4.5);
  const rep = (await mkt.get(`/marketing/report?from=${day(-30)}&to=${day()}`)).data;
  assert.equal(rep.total.spend_cents, 50000); assert.equal(rep.plans.length, 1); assert.equal(rep.by_channel[0].channel, 'instagram');
});

test('calendário: roteiro, aprovação e publicação', async () => {
  const p = (await mkt.post('/marketing/posts', { title: '3 dicas', channel: 'instagram', format: 'reels', planned_at: `${day(3)}T10:00`, script: 'Gancho...', campaign_id: CAMP })).data.id;
  assert.equal((await mkt.post(`/marketing/posts/${p}/status`, { status: 'approved' })).status, 409, 'não pula etapas');
  await mkt.post(`/marketing/posts/${p}/status`, { status: 'draft' });
  await mkt.post(`/marketing/posts/${p}/status`, { status: 'review' });
  assert.equal((await mkt.post(`/marketing/posts/${p}/status`, { status: 'approved' })).status, 403, 'marketing não aprova');
  assert.equal((await own.post(`/marketing/posts/${p}/status`, { status: 'draft' })).status, 400, 'pedir ajuste exige comentário');
  assert.equal((await own.post(`/marketing/posts/${p}/status`, { status: 'draft', note: 'Gancho mais forte' })).status, 200);
  assert.equal((await mkt.get('/marketing/posts/' + p)).data.review_note, 'Gancho mais forte');
  await mkt.post(`/marketing/posts/${p}/status`, { status: 'review' });
  const dsh = await own.get('/dashboard'); assert.equal(dsh.status, 200, JSON.stringify(dsh.data)); assert.equal(dsh.data.data.marketing.review, 1);
  assert.equal((await own.post(`/marketing/posts/${p}/status`, { status: 'approved' })).status, 200);
  const r = await mkt.put('/marketing/posts/' + p, { title: '3 dicas', channel: 'instagram', format: 'reels', planned_at: `${day(3)}T10:00`, script: 'Gancho novo', campaign_id: CAMP });
  assert.equal(r.data.back_to_review, true, 'mudou o roteiro: volta para aprovação');
  await own.post(`/marketing/posts/${p}/status`, { status: 'approved' });
  assert.equal((await mkt.post(`/marketing/posts/${p}/status`, { status: 'published', url: 'javascript:alert(1)' })).status, 400);
  assert.equal((await mkt.post(`/marketing/posts/${p}/status`, { status: 'published', url: 'https://instagram.com/p/abc' })).status, 200);
  assert.equal((await mkt.put('/marketing/posts/' + p, { title: 'x' })).status, 409, 'publicado não muda');
  const cal = (await mkt.get(`/marketing/posts?from=${day()}&to=${day(10)}`)).data.rows; assert.equal(cal.length, 1);
  assert.equal((await sales.get("/marketing/posts")).status, 403, "comercial não vê marketing");
  assert.equal((await other.post(`/marketing/posts/${p}/status`, { status: 'canceled' })).status === 200, false, 'isolamento');
});
