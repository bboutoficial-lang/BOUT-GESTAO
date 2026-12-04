'use strict';
// BOUT Marketing: planejamento estratégico, campanhas, investimento lançado pela empresa (opcionalmente no Finance),
// resultados informados com a fonte, atribuição de negócios do CRM, calendário editorial com roteiro e aprovação,
// e indicadores CPL, CAC, LTV, ROI, ROAS, CTR e conversão. Nenhuma métrica é inventada: sem dado registrado, o
// indicador fica vazio. O Instagram conectado no Atendimento mostra as métricas do perfil (rota em instagram.js);
// as plataformas de anúncios ainda não estão conectadas.
const D = require('./db');
const { fail, readJson, ipOf, V } = require('./http');
const { can, need } = require('./access');
const audit = require('./audit');

const TZ = -3 * 36e5;
const today = () => new Date(Date.now() + TZ).toISOString().slice(0, 10);
const LOG = (ctx, req, action, entity, id, changes) => audit.log({ companyId: ctx.company.id, userId: ctx.user.id, action, entity, entityId: id, changes, ip: ipOf(req) });
const qs = req => new URL(req.url, 'http://x').searchParams;
const int = (v, name, { min = 0, max = 1e12, def = null } = {}) => { if (v === undefined || v === null || v === '') return def; const n = Number(v); if (!Number.isInteger(n) || n < min || n > max) fail(400, `${name} inválido`); return n; };

const CHANNELS = { instagram: 'Instagram', facebook: 'Facebook', google: 'Google', tiktok: 'TikTok', linkedin: 'LinkedIn', youtube: 'YouTube', whatsapp: 'WhatsApp', email: 'E-mail', site: 'Site', offline: 'Offline', other: 'Outro' };
const OBJECTIVES = { awareness: 'Reconhecimento', engagement: 'Engajamento', leads: 'Geração de leads', sales: 'Vendas', retention: 'Retenção', other: 'Outro' };
const CSTATUS = { planned: 'Planejada', active: 'Ativa', paused: 'Pausada', finished: 'Encerrada', canceled: 'Cancelada' };
const FORMATS = { post: 'Post', carousel: 'Carrossel', reels: 'Reels', story: 'Story', video: 'Vídeo', article: 'Artigo', email: 'E-mail', ad: 'Anúncio', other: 'Outro' };
const PSTATUS = { idea: 'Ideia', draft: 'Roteiro', review: 'Em aprovação', approved: 'Aprovado', scheduled: 'Agendado', published: 'Publicado', canceled: 'Cancelado' };
const PNEXT = { idea: ['draft', 'canceled'], draft: ['review', 'idea', 'canceled'], review: ['approved', 'draft'], approved: ['scheduled', 'published', 'draft'], scheduled: ['published', 'approved'], published: [], canceled: ['idea'] };
const INTEGRATIONS = [['Meta Ads (Instagram e Facebook)', 'Investimento e resultados dos anúncios'],['Google Ads', 'Investimento, cliques e conversões'], ['TikTok Ads', 'Investimento e resultados'], ['LinkedIn', 'Publicações da página']];

const campaign = (ctx, id) => { const c = D.get('SELECT * FROM mkt_campaigns WHERE id=? AND company_id=?', id, ctx.company.id); if (!c) fail(404, 'Campanha não encontrada'); return c; };
const post = (ctx, id) => { const p = D.get('SELECT * FROM mkt_posts WHERE id=? AND company_id=?', id, ctx.company.id); if (!p) fail(404, 'Publicação não encontrada'); return p; };
const userOk = (ctx, uid) => { if (uid && !D.get("SELECT 1 FROM memberships WHERE company_id=? AND user_id=? AND status='active'", ctx.company.id, uid)) fail(400, 'Responsável inválido'); return uid || null; };

/* ---------- indicadores (só com dados registrados) ---------- */
const ratio = (a, b) => (b ? a / b : null);
function kpis(t) {
  return { ...t, cpl_cents: t.leads ? Math.round(t.spend_cents / t.leads) : null, cac_cents: t.sales ? Math.round(t.spend_cents / t.sales) : null,
    roas: t.spend_cents ? Math.round(ratio(t.revenue_cents, t.spend_cents) * 100) / 100 : null, roi_pct: t.spend_cents ? Math.round((t.revenue_cents - t.spend_cents) / t.spend_cents * 1000) / 10 : null,
    conversion_pct: t.leads ? Math.round(t.sales / t.leads * 1000) / 10 : null, ctr_pct: t.impressions ? Math.round(t.clicks / t.impressions * 10000) / 100 : null };
}
function campaignMetrics(ctx, from, to) {
  const cid = ctx.company.id, crm = ctx.modules.active.has('crm');
  const spend = Object.fromEntries(D.all('SELECT campaign_id, sum(amount_cents) v FROM mkt_spend WHERE company_id=? AND archived_at IS NULL AND date BETWEEN ? AND ? GROUP BY campaign_id', cid, from, to).map(r => [r.campaign_id, r.v]));
  const res = Object.fromEntries(D.all('SELECT campaign_id, sum(impressions) imp, sum(clicks) clk, sum(leads) leads, sum(sales) sales, sum(revenue_cents) rev FROM mkt_results WHERE company_id=? AND archived_at IS NULL AND date BETWEEN ? AND ? GROUP BY campaign_id', cid, from, to).map(r => [r.campaign_id, r]));
  const dl = crm ? Object.fromEntries(D.all("SELECT campaign_id, count(*) n FROM crm_deals WHERE company_id=? AND campaign_id IS NOT NULL AND date(created_at,'-3 hours') BETWEEN ? AND ? GROUP BY campaign_id", cid, from, to).map(r => [r.campaign_id, r.n])) : {};
  const dw = crm ? Object.fromEntries(D.all("SELECT campaign_id, count(*) n, sum(value_cents) v FROM crm_deals WHERE company_id=? AND campaign_id IS NOT NULL AND status='won' AND substr(won_at,1,10) BETWEEN ? AND ? GROUP BY campaign_id", cid, from, to).map(r => [r.campaign_id, r])) : {};
  return id => {
    const r = res[id] || {}, w = dw[id] || {};
    return kpis({ spend_cents: spend[id] || 0, impressions: r.imp || 0, clicks: r.clk || 0, leads_informed: r.leads || 0, leads_crm: dl[id] || 0, sales_informed: r.sales || 0, sales_crm: w.n || 0,
      revenue_informed_cents: r.rev || 0, revenue_crm_cents: w.v || 0, leads: (r.leads || 0) + (dl[id] || 0), sales: (r.sales || 0) + (w.n || 0), revenue_cents: (r.rev || 0) + (w.v || 0) });
  };
}
const SUM_KEYS = ['spend_cents', 'impressions', 'clicks', 'leads', 'sales', 'revenue_cents', 'leads_crm', 'sales_crm', 'revenue_crm_cents'];
const sumAll = rows => kpis(Object.fromEntries(SUM_KEYS.map(k => [k, rows.reduce((a, r) => a + (r[k] || 0), 0)])));
// LTV: receita média recebida por cliente (BOUT Finance), de todo o histórico
function ltv(ctx) {
  if (!ctx.modules.active.has('finance')) return null;
  const r = D.get("SELECT sum(amount_cents) v, count(DISTINCT customer_id) n FROM fin_entries WHERE company_id=? AND kind='income' AND customer_id IS NOT NULL AND paid_date IS NOT NULL AND canceled_at IS NULL", ctx.company.id);
  return r.n ? { ltv_cents: Math.round(r.v / r.n), customers: r.n } : null;
}

// Resumo do CRM para a IA: só números agregados e descrições do que é vendido (sem nome, telefone ou e-mail de cliente)
function crmInsights(ctx) {
  const cid = ctx.company.id, since = new Date(Date.now() + TZ - 90 * 864e5).toISOString().slice(0, 10);
  const base = "company_id=? AND archived_at IS NULL AND date(created_at,'-3 hours') >= ?";
  const t = D.get(`SELECT count(*) total, sum(status='won') won, sum(status='lost') lost, sum(status='open') open, avg(CASE WHEN status='won' THEN value_cents END) avg_won FROM crm_deals WHERE ${base}`, cid, since);
  const brl = c => (c == null ? null : 'R$ ' + (Math.round(c) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 }));
  return {
    negocios_90d: { total: t.total || 0, ganhos: t.won || 0, perdidos: t.lost || 0, em_aberto: t.open || 0, ticket_medio_ganho: brl(t.avg_won) },
    por_origem: D.all(`SELECT COALESCE(NULLIF(trim(source),''),'não informada') origem, count(*) leads, sum(status='won') ganhos FROM crm_deals WHERE ${base} GROUP BY 1 ORDER BY leads DESC LIMIT 8`, cid, since),
    mais_vendidos: D.all(`SELECT i.description item, sum(i.quantity) qtd FROM crm_proposal_items i JOIN crm_proposals p ON p.id=i.proposal_id
      WHERE p.company_id=? AND p.status='accepted' AND p.archived_at IS NULL AND date(p.created_at,'-3 hours') >= ? GROUP BY lower(i.description) ORDER BY qtd DESC LIMIT 8`, cid, since),
    negocios_ganhos: D.all(`SELECT title negocio FROM crm_deals WHERE ${base} AND status='won' ORDER BY value_cents DESC LIMIT 8`, cid, since).map(r => r.negocio),
    motivos_de_perda: D.all(`SELECT lost_reason motivo, count(*) n FROM crm_deals WHERE ${base} AND status='lost' AND lost_reason IS NOT NULL AND trim(lost_reason)<>'' GROUP BY lower(lost_reason) ORDER BY n DESC LIMIT 6`, cid, since),
    em_aberto_por_etapa: D.all(`SELECT s.name etapa, count(*) n FROM crm_deals d JOIN crm_stages s ON s.id=d.stage_id WHERE d.company_id=? AND d.archived_at IS NULL AND d.status='open' GROUP BY s.id ORDER BY s.sort LIMIT 10`, cid),
  };
}

function register(on) {
  const MM = require('./marketing-media'); MM.register(on);
  on('GET', '/marketing/setup', ctx => {
    need(ctx, 'marketing.view'); const cid = ctx.company.id;
    return { today: today(), channels: CHANNELS, objectives: OBJECTIVES, campaign_statuses: CSTATUS, formats: FORMATS, post_statuses: PSTATUS, post_next: PNEXT, integrations: INTEGRATIONS,
      campaigns: D.all('SELECT id, name, channel, status, archived_at FROM mkt_campaigns WHERE company_id=? ORDER BY archived_at IS NOT NULL, status IN (\'finished\',\'canceled\'), name COLLATE NOCASE', cid),
      plans: D.all('SELECT id, title, period_start, period_end FROM mkt_plans WHERE company_id=? AND archived_at IS NULL ORDER BY period_start DESC', cid),
      users: D.all("SELECT u.id, u.name FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.company_id=? AND m.status='active' ORDER BY u.name COLLATE NOCASE", cid),
      accounts: ctx.modules.active.has('finance') ? D.all('SELECT id, name FROM fin_accounts WHERE company_id=? AND archived_at IS NULL ORDER BY name', cid) : [],
      can: { manage: can(ctx, 'marketing.manage'), approve: can(ctx, 'marketing.approve'), spend: can(ctx, 'marketing.spend'), finance: ctx.modules.active.has('finance'), crm: ctx.modules.active.has('crm') },
      ai: (() => { const ai = require('./ai'); return ai.configured() ? { ready: true, left: ai.credits(cid).left } : { ready: false, left: 0 }; })(),
      instagram: (() => { const ch = require('./instagram').igChannel(cid); return ch ? { connected: true, account: ch.display_phone } : { connected: false }; })(),
      me: ctx.user.id, auto_formats: MM.AUTO_FORMATS };
  });

  /* ----- planejamento estratégico ----- */
  const readPlan = b => {
    const o = { title: V.str(b.title, { name: 'Título', required: true, max: 120 }), period_start: V.date(b.period_start, 'Início'), period_end: V.date(b.period_end, 'Fim'),
      objectives: V.str(b.objectives, { name: 'Objetivos', max: 4000 }), audience: V.str(b.audience, { name: 'Público', max: 4000 }), positioning: V.str(b.positioning, { name: 'Mensagem e posicionamento', max: 4000 }),
      channels: V.str(b.channels, { name: 'Canais', max: 2000 }), budget_cents: int(b.budget_cents, 'Orçamento'), target_leads: int(b.target_leads, 'Meta de leads', { max: 1e9 }),
      target_cpl_cents: int(b.target_cpl_cents, 'Meta de CPL'), target_roas_bp: int(b.target_roas_bp, 'Meta de ROAS', { max: 1e7 }) };
    if (!o.period_start || !o.period_end) fail(400, 'Informe o período'); if (o.period_end < o.period_start) fail(400, 'O fim precisa ser depois do início');
    return o;
  };
  on('GET', '/marketing/plans', ctx => { need(ctx, 'marketing.view'); return { rows: D.all('SELECT * FROM mkt_plans WHERE company_id=? AND archived_at IS NULL ORDER BY period_start DESC', ctx.company.id) }; });
  on('POST', '/marketing/plans', async (ctx, req) => {
    need(ctx, 'marketing.manage'); const o = readPlan(await readJson(req)), id = D.uuid(), t = D.now(), cols = Object.keys(o);
    D.run(`INSERT INTO mkt_plans (id, company_id, ${cols.join(',')}, created_by, created_at, updated_at) VALUES (?,?,${cols.map(() => '?').join(',')},?,?,?)`, id, ctx.company.id, ...cols.map(k => o[k]), ctx.user.id, t, t);
    LOG(ctx, req, 'create', 'mkt_plan', id, audit.diff(null, o)); return { id };
  });
  on('PUT', '/marketing/plans/:id', async (ctx, req, P) => {
    need(ctx, 'marketing.manage'); const old = D.get('SELECT * FROM mkt_plans WHERE id=? AND company_id=?', P.id, ctx.company.id); if (!old) fail(404, 'Planejamento não encontrado');
    const b = await readJson(req);
    if (b.archive !== undefined) { D.run('UPDATE mkt_plans SET archived_at=?, updated_at=? WHERE id=?', b.archive ? D.now() : null, D.now(), old.id); LOG(ctx, req, b.archive ? 'archive' : 'restore', 'mkt_plan', old.id); return { ok: true }; }
    const o = readPlan(b), cols = Object.keys(o);
    D.run(`UPDATE mkt_plans SET ${cols.map(k => k + '=?').join(',')}, updated_at=? WHERE id=?`, ...cols.map(k => o[k]), D.now(), old.id);
    LOG(ctx, req, 'update', 'mkt_plan', old.id, audit.diff(old, o)); return { ok: true };
  });

  /* ----- campanhas ----- */
  const readCampaign = (ctx, b) => {
    const o = { plan_id: b.plan_id || null, name: V.str(b.name, { name: 'Nome', required: true, max: 120 }), objective: V.oneOf(b.objective, Object.keys(OBJECTIVES), 'Objetivo', 'leads'),
      channel: V.oneOf(b.channel, Object.keys(CHANNELS), 'Canal', 'instagram'), status: V.oneOf(b.status, Object.keys(CSTATUS), 'Situação', 'planned'),
      start_date: V.date(b.start_date, 'Início'), end_date: V.date(b.end_date, 'Fim'), budget_cents: int(b.budget_cents, 'Orçamento'), notes: V.str(b.notes, { name: 'Observações', max: 2000 }) };
    if (o.plan_id && !D.get('SELECT 1 FROM mkt_plans WHERE id=? AND company_id=?', o.plan_id, ctx.company.id)) fail(400, 'Planejamento inválido');
    if (o.start_date && o.end_date && o.end_date < o.start_date) fail(400, 'O fim precisa ser depois do início');
    return o;
  };
  on('GET', '/marketing/campaigns', (ctx, req) => {
    need(ctx, 'marketing.view'); const q = qs(req), to = V.date(q.get('to'), 'Até') || today(), from = V.date(q.get('from'), 'De') || '2000-01-01', M = campaignMetrics(ctx, from, to);
    const rows = D.all('SELECT * FROM mkt_campaigns WHERE company_id=? AND (archived_at IS NULL OR ?) ORDER BY status IN (\'finished\',\'canceled\'), start_date DESC, name COLLATE NOCASE', ctx.company.id, q.get('archived') === '1' ? 1 : 0)
      .map(c => ({ ...c, channel_label: CHANNELS[c.channel], objective_label: OBJECTIVES[c.objective], status_label: CSTATUS[c.status], m: M(c.id) }));
    return { from, to, rows, total: sumAll(rows.filter(r => !r.archived_at).map(r => r.m)) };
  });
  on('GET', '/marketing/campaigns/:id', (ctx, req, P) => {
    need(ctx, 'marketing.view'); const c = campaign(ctx, P.id), cid = ctx.company.id;
    return { ...c, channel_label: CHANNELS[c.channel], objective_label: OBJECTIVES[c.objective], status_label: CSTATUS[c.status], m: campaignMetrics(ctx, '2000-01-01', '2999-12-31')(c.id),
      spend: D.all('SELECT s.*, u.name AS author FROM mkt_spend s LEFT JOIN users u ON u.id=s.created_by WHERE s.company_id=? AND s.campaign_id=? AND s.archived_at IS NULL ORDER BY s.date DESC', cid, c.id),
      results: D.all('SELECT r.*, u.name AS author FROM mkt_results r LEFT JOIN users u ON u.id=r.created_by WHERE r.company_id=? AND r.campaign_id=? AND r.archived_at IS NULL ORDER BY r.date DESC', cid, c.id),
      deals: ctx.modules.active.has('crm') && can(ctx, 'crm.view') ? D.all('SELECT id, title, status, value_cents, created_at, won_at FROM crm_deals WHERE company_id=? AND campaign_id=? ORDER BY created_at DESC LIMIT 100', cid, c.id) : null,
      posts: D.all('SELECT id, title, status, planned_at, channel, format FROM mkt_posts WHERE company_id=? AND campaign_id=? AND archived_at IS NULL ORDER BY planned_at', cid, c.id).map(p => ({ ...p, status_label: PSTATUS[p.status] })) };
  });
  on('POST', '/marketing/campaigns', async (ctx, req) => {
    need(ctx, 'marketing.manage'); const o = readCampaign(ctx, await readJson(req)), id = D.uuid(), t = D.now(), cols = Object.keys(o);
    try { D.run(`INSERT INTO mkt_campaigns (id, company_id, ${cols.join(',')}, created_by, created_at, updated_at) VALUES (?,?,${cols.map(() => '?').join(',')},?,?,?)`, id, ctx.company.id, ...cols.map(k => o[k]), ctx.user.id, t, t); }
    catch (e) { if (/UNIQUE/.test(e.message)) fail(409, 'Já existe uma campanha com esse nome'); throw e; }
    LOG(ctx, req, 'create', 'mkt_campaign', id, audit.diff(null, o)); return { id };
  });
  on('PUT', '/marketing/campaigns/:id', async (ctx, req, P) => {
    need(ctx, 'marketing.manage'); const old = campaign(ctx, P.id), b = await readJson(req);
    if (b.archive !== undefined) { D.run('UPDATE mkt_campaigns SET archived_at=?, updated_at=? WHERE id=?', b.archive ? D.now() : null, D.now(), old.id); LOG(ctx, req, b.archive ? 'archive' : 'restore', 'mkt_campaign', old.id); return { ok: true }; }
    const o = readCampaign(ctx, b), cols = Object.keys(o);
    try { D.run(`UPDATE mkt_campaigns SET ${cols.map(k => k + '=?').join(',')}, updated_at=? WHERE id=?`, ...cols.map(k => o[k]), D.now(), old.id); }
    catch (e) { if (/UNIQUE/.test(e.message)) fail(409, 'Já existe uma campanha com esse nome'); throw e; }
    LOG(ctx, req, 'update', 'mkt_campaign', old.id, audit.diff(old, o)); return { ok: true };
  });

  /* ----- investimento e resultados ----- */
  on('POST', '/marketing/campaigns/:id/spend', async (ctx, req, P) => {
    need(ctx, 'marketing.spend'); const c = campaign(ctx, P.id), b = await readJson(req), cid = ctx.company.id;
    const o = { date: V.date(b.date, 'Data') || today(), amount_cents: int(b.amount_cents, 'Valor', { min: 1 }), notes: V.str(b.notes, { name: 'Observação', max: 300 }) };
    if (!o.amount_cents) fail(400, 'Informe o valor investido'); if (o.date > today()) fail(400, 'Lance só investimentos já feitos');
    if (b.finance && !ctx.modules.active.has('finance')) fail(400, 'Ative o BOUT Finance para lançar a despesa');
    const id = D.uuid(); let fin = null;
    D.tx(() => {
      if (b.finance) {
        const F = require('./finance'); F.ensureSetup(ctx);
        let acc = b.account_id && D.get('SELECT id FROM fin_accounts WHERE id=? AND company_id=? AND archived_at IS NULL', b.account_id, cid) ? b.account_id : null;
        if (!acc) acc = (D.get("SELECT id FROM fin_accounts WHERE company_id=? AND archived_at IS NULL ORDER BY created_at LIMIT 1", cid) || {}).id || null;
        const cat = D.get("SELECT id FROM fin_categories WHERE company_id=? AND kind='expense' AND (name LIKE 'Marketing%' OR name LIKE 'Publicidade%' OR name LIKE 'Propaganda%') AND archived_at IS NULL LIMIT 1", cid);
        fin = D.uuid(); const t = D.now();
        D.run(`INSERT INTO fin_entries (id, company_id, kind, description, amount_cents, due_date, competence_date, paid_date, account_id, category_id, document, notes, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          fin, cid, 'expense', `Marketing · ${c.name}`.slice(0, 200), o.amount_cents, o.date, o.date, b.paid === false ? null : o.date, acc, cat ? cat.id : null, 'Marketing', 'Gerado pelo BOUT Marketing' + (o.notes ? ' · ' + o.notes : ''), ctx.user.id, t, t);
      }
      D.run('INSERT INTO mkt_spend (id, company_id, campaign_id, date, amount_cents, notes, fin_entry_id, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)', id, cid, c.id, o.date, o.amount_cents, o.notes, fin, ctx.user.id, D.now());
    });
    LOG(ctx, req, 'spend', 'mkt_campaign', c.id, { valor_centavos: o.amount_cents, data: o.date }); return { id, fin_entry_id: fin };
  });
  on('POST', '/marketing/campaigns/:id/results', async (ctx, req, P) => {
    need(ctx, 'marketing.spend'); const c = campaign(ctx, P.id), b = await readJson(req);
    const o = { date: V.date(b.date, 'Data') || today(), impressions: int(b.impressions, 'Impressões', { max: 1e12 }), clicks: int(b.clicks, 'Cliques', { max: 1e12 }), leads: int(b.leads, 'Leads', { max: 1e9 }),
      sales: int(b.sales, 'Vendas', { max: 1e9 }), revenue_cents: int(b.revenue_cents, 'Receita'), source: V.str(b.source, { name: 'Fonte', required: true, max: 120 }) };
    if (o.date > today()) fail(400, 'Lance só resultados já acontecidos');
    if ([o.impressions, o.clicks, o.leads, o.sales, o.revenue_cents].every(v => v === null)) fail(400, 'Informe pelo menos um resultado');
    if (o.clicks !== null && o.impressions !== null && o.clicks > o.impressions) fail(400, 'Cliques não podem passar das impressões');
    const id = D.uuid(), cols = Object.keys(o);
    D.run(`INSERT INTO mkt_results (id, company_id, campaign_id, ${cols.join(',')}, created_by, created_at) VALUES (?,?,?,${cols.map(() => '?').join(',')},?,?)`, id, ctx.company.id, c.id, ...cols.map(k => o[k]), ctx.user.id, D.now());
    LOG(ctx, req, 'results', 'mkt_campaign', c.id, audit.diff(null, o)); return { id };
  });
  for (const [path, table] of [['spend', 'mkt_spend'], ['results', 'mkt_results']]) {
    on('POST', `/marketing/${path}/:id/archive`, (ctx, req, P) => {
      need(ctx, 'marketing.spend'); const r = D.get(`SELECT * FROM ${table} WHERE id=? AND company_id=? AND archived_at IS NULL`, P.id, ctx.company.id); if (!r) fail(404, 'Lançamento não encontrado');
      if (r.fin_entry_id) fail(409, 'Este investimento foi lançado no financeiro: estorne por lá e depois retire aqui');
      D.run(`UPDATE ${table} SET archived_at=? WHERE id=?`, D.now(), r.id); LOG(ctx, req, 'archive', table, r.id); return { ok: true };
    });
  }

  /* ----- calendário editorial ----- */
  const readPost = (ctx, b) => {
    const o = { campaign_id: b.campaign_id || null, title: V.str(b.title, { name: 'Título', required: true, max: 160 }), channel: V.oneOf(b.channel, Object.keys(CHANNELS), 'Canal', 'instagram'),
      format: V.oneOf(b.format, Object.keys(FORMATS), 'Formato', 'post'), planned_at: b.planned_at ? String(b.planned_at).slice(0, 16) : null, script: V.str(b.script, { name: 'Roteiro', max: 8000 }),
      caption: V.str(b.caption, { name: 'Legenda', max: 4000 }), assignee_user_id: userOk(ctx, b.assignee_user_id), auto_publish: V.bool(b.auto_publish) ? 1 : 0 };
    if (o.planned_at && (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(o.planned_at) || Number.isNaN(Date.parse(o.planned_at + ':00Z')))) fail(400, 'Data da publicação inválida');
    if (o.campaign_id) campaign(ctx, o.campaign_id);
    return o;
  };
  on('GET', '/marketing/posts', (ctx, req) => {
    need(ctx, 'marketing.view'); const q = qs(req), a = [ctx.company.id]; let where = 'p.company_id=? AND p.archived_at IS NULL';
    const from = V.date(q.get('from'), 'De'), to = V.date(q.get('to'), 'Até');
    if (from && to) { where += ' AND (p.planned_at IS NULL OR substr(p.planned_at,1,10) BETWEEN ? AND ?)'; a.push(from, to); }
    if (q.get('status') && PSTATUS[q.get('status')]) { where += ' AND p.status=?'; a.push(q.get('status')); }
    const who = q.get('assignee'); if (who) { where += who === 'none' ? ' AND p.assignee_user_id IS NULL' : ' AND p.assignee_user_id=?'; if (who !== 'none') a.push(who === 'me' ? ctx.user.id : who); }
    return { rows: D.all(`SELECT p.id, p.campaign_id, p.title, p.channel, p.format, p.planned_at, p.status, p.assignee_user_id, p.review_note, p.published_url, p.auto_publish, p.publish_state, p.publish_error, u.name AS assignee, c.name AS campaign,
        (SELECT count(*) FROM mkt_post_media f WHERE f.post_id=p.id AND f.archived_at IS NULL AND f.status='ready') AS media_count, (SELECT count(*) FROM mkt_post_media f WHERE f.post_id=p.id AND f.archived_at IS NULL AND f.kind='video' AND f.status='ready') AS video_count
      FROM mkt_posts p LEFT JOIN users u ON u.id=p.assignee_user_id LEFT JOIN mkt_campaigns c ON c.id=p.campaign_id WHERE ${where} ORDER BY p.planned_at IS NULL, p.planned_at LIMIT 500`, ...a)
      .map(p => ({ ...p, status_label: PSTATUS[p.status], channel_label: CHANNELS[p.channel], format_label: FORMATS[p.format] })) };
  });
  on('GET', '/marketing/posts/:id', (ctx, req, P) => { need(ctx, 'marketing.view'); const p = post(ctx, P.id); return { ...p, status_label: PSTATUS[p.status], approved_by_name: p.approved_by ? (D.get('SELECT name FROM users WHERE id=?', p.approved_by) || {}).name : null }; });
  on('POST', '/marketing/posts', async (ctx, req) => {
    need(ctx, 'marketing.manage'); const o = readPost(ctx, await readJson(req)), id = D.uuid(), t = D.now(), cols = Object.keys(o);
    D.run(`INSERT INTO mkt_posts (id, company_id, ${cols.join(',')}, created_by, created_at, updated_at) VALUES (?,?,${cols.map(() => '?').join(',')},?,?,?)`, id, ctx.company.id, ...cols.map(k => o[k]), ctx.user.id, t, t);
    LOG(ctx, req, 'create', 'mkt_post', id, audit.diff(null, o)); return { id };
  });
  on('PUT', '/marketing/posts/:id', async (ctx, req, P) => {
    need(ctx, 'marketing.manage'); const old = post(ctx, P.id), b = await readJson(req);
    if (b.archive !== undefined) { D.run('UPDATE mkt_posts SET archived_at=?, updated_at=? WHERE id=?', b.archive ? D.now() : null, D.now(), old.id); LOG(ctx, req, b.archive ? 'archive' : 'restore', 'mkt_post', old.id); return { ok: true }; }
    if (old.status === 'published') fail(409, 'Publicação já publicada não pode ser alterada');
    if (old.publish_state === 'processing') fail(409, 'A Meta está processando esta publicação. Aguarde um instante.');
    const o = readPost(ctx, b), cols = Object.keys(o);
    // conteúdo alterado depois de aprovado volta para revisão
    const contentChanged = ['script', 'caption', 'title'].some(k => (old[k] || null) !== (o[k] || null));
    const back = contentChanged && ['approved', 'scheduled'].includes(old.status);
    // agendada para publicar sozinha: confere de novo (data, canal, formato, mídia) e recomeça sem o erro antigo
    if (!back && old.status === 'scheduled' && o.auto_publish) MM.assertReady(ctx.company.id, { ...old, ...o });
    MM.resetPublish(old.id);
    D.run(`UPDATE mkt_posts SET ${cols.map(k => k + '=?').join(',')}, status=?, approved_by=?, approved_at=?, updated_at=? WHERE id=?`, ...cols.map(k => o[k]), back ? 'review' : old.status, back ? null : old.approved_by, back ? null : old.approved_at, D.now(), old.id);
    LOG(ctx, req, 'update', 'mkt_post', old.id, audit.diff(old, o)); return { ok: true, back_to_review: back };
  });
  on('POST', '/marketing/posts/:id/status', async (ctx, req, P) => {
    const p = post(ctx, P.id), b = await readJson(req), to = V.oneOf(b.status, Object.keys(PSTATUS), 'Situação');
    need(ctx, p.status === 'review' && ['approved', 'draft'].includes(to) ? 'marketing.approve' : 'marketing.manage');
    if (!PNEXT[p.status].includes(to)) fail(409, `Não é possível passar de "${PSTATUS[p.status]}" para "${PSTATUS[to]}"`);
    const note = V.str(b.note, { name: 'Comentário', max: 1000 });
    if (p.status === 'review' && to === 'draft' && !note) fail(400, 'Explique o que precisa mudar');
    if (to === 'scheduled' && !p.planned_at) fail(400, 'Defina a data da publicação antes de agendar');
    if (to === 'scheduled' && p.auto_publish) MM.assertReady(ctx.company.id, p);
    if (p.publish_state === 'processing') fail(409, 'A Meta está processando esta publicação. Aguarde um instante.');
    const url = to === 'published' ? V.str(b.url, { name: 'Link da publicação', max: 500 }) : p.published_url;
    if (url && !/^https?:\/\//i.test(url)) fail(400, 'O link precisa começar com http');
    D.run('UPDATE mkt_posts SET status=?, review_note=?, approved_by=?, approved_at=?, published_url=?, published_at=?, updated_at=? WHERE id=?', to,
      p.status === 'review' ? note : p.review_note, to === 'approved' ? ctx.user.id : (to === 'draft' || to === 'idea' ? null : p.approved_by), to === 'approved' ? D.now() : (to === 'draft' || to === 'idea' ? null : p.approved_at),
      url || null, to === 'published' ? D.now() : p.published_at, D.now(), p.id);
    MM.resetPublish(p.id);
    LOG(ctx, req, 'status_' + to, 'mkt_post', p.id, { status: [p.status, to], ...(note ? { comentario: note } : {}) }); return { ok: true };
  });

  /* ----- ideias e roteiros de vídeo com IA, a partir do que o CRM mostra ----- */
  on('POST', '/marketing/ideas', async (ctx, req) => {
    need(ctx, 'marketing.manage');
    if (!ctx.modules.active.has('crm')) fail(400, 'Ligue o BOUT CRM: as ideias são criadas a partir das suas vendas, origens dos clientes e motivos de perda.');
    const b = await readJson(req);
    const o = { focus: V.str(b.focus, { name: 'Foco', max: 300 }), channel: b.channel ? CHANNELS[V.oneOf(b.channel, Object.keys(CHANNELS), 'Canal')] : null,
      format: b.format ? FORMATS[V.oneOf(b.format, Object.keys(FORMATS), 'Formato')] : null, count: int(b.count, 'Quantidade', { min: 1, max: 5, def: 3 }) };
    const ins = crmInsights(ctx);
    const r = await require('./ai').contentIdeas(ctx, ins, o);
    LOG(ctx, req, 'ai_ideas', 'mkt_post', null, { ideias: r.ideas.length });
    return { ...r, based_on: { deals: ins.negocios_90d.total, won: ins.negocios_90d.ganhos, sources: ins.por_origem.length, lost_reasons: ins.motivos_de_perda.length } };
  });

  /* ----- relatório ----- */
  on('GET', '/marketing/report', (ctx, req) => {
    need(ctx, 'marketing.view'); const cid = ctx.company.id, q = qs(req), to = V.date(q.get('to'), 'Até') || today(), from = V.date(q.get('from'), 'De') || to.slice(0, 8) + '01';
    if (from > to) fail(400, 'Período inválido');
    const M = campaignMetrics(ctx, from, to), camps = D.all('SELECT id, name, channel, status FROM mkt_campaigns WHERE company_id=? AND archived_at IS NULL', cid).map(c => ({ ...c, channel_label: CHANNELS[c.channel], status_label: CSTATUS[c.status], m: M(c.id) }));
    const active = camps.filter(c => c.m.spend_cents || c.m.leads || c.m.sales || c.m.impressions || c.m.revenue_cents);
    const byChannel = Object.keys(CHANNELS).map(k => ({ channel: k, label: CHANNELS[k], m: sumAll(active.filter(c => c.channel === k).map(c => c.m)) })).filter(r => r.m.spend_cents || r.m.leads || r.m.sales || r.m.revenue_cents);
    const plans = D.all('SELECT * FROM mkt_plans WHERE company_id=? AND archived_at IS NULL AND period_start <= ? AND period_end >= ? ORDER BY period_start', cid, to, from);
    const posts = D.all("SELECT status, count(*) n FROM mkt_posts WHERE company_id=? AND archived_at IS NULL AND substr(COALESCE(planned_at, created_at),1,10) BETWEEN ? AND ? GROUP BY status", cid, from, to);
    return { from, to, total: sumAll(active.map(c => c.m)), campaigns: active, by_channel: byChannel, ltv: ltv(ctx), plans, posts: Object.fromEntries(posts.map(p => [p.status, p.n])),
      note: 'Indicadores calculados só com investimentos, resultados e negócios registrados no BOUT. Sem dado, o indicador fica vazio.' };
  });
}

function summary(ctx) {
  const cid = ctx.company.id, t = today(), wk = new Date(Date.parse(t + 'T00:00:00Z') + 7 * 864e5).toISOString().slice(0, 10);
  return { review: D.get("SELECT count(*) n FROM mkt_posts WHERE company_id=? AND archived_at IS NULL AND status='review'", cid).n,
    week: D.get("SELECT count(*) n FROM mkt_posts WHERE company_id=? AND archived_at IS NULL AND status NOT IN ('canceled') AND substr(planned_at,1,10) BETWEEN ? AND ?", cid, t, wk).n,
    late: D.get("SELECT count(*) n FROM mkt_posts WHERE company_id=? AND archived_at IS NULL AND status IN ('idea','draft','review','approved','scheduled') AND planned_at < ?", cid, new Date(Date.now() + TZ).toISOString().slice(0, 16)).n,
    active_campaigns: D.get("SELECT count(*) n FROM mkt_campaigns WHERE company_id=? AND archived_at IS NULL AND status='active'", cid).n };
}
module.exports = { register, summary, campaignMetrics, sumAll, ltv, today, CHANNELS, PSTATUS };
