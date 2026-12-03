'use strict';
// BOUT CRM: funis e etapas, negociações (lead ou cliente), Kanban com arrastar, histórico de contatos, follow-ups,
// propostas/orçamentos/contratos, ganho/perda com motivo, comissões, metas comerciais e relatórios de conversão.
const D = require('./db');
const { fail, readJson, ipOf, V } = require('./http');
const { can, need } = require('./access');
const audit = require('./audit');

const TZ = -3 * 36e5;
const today = () => new Date(Date.now() + TZ).toISOString().slice(0, 10);
const LOG = (ctx, req, action, entity, id, changes) => audit.log({ companyId: ctx.company.id, userId: ctx.user.id, action, entity, entityId: id, changes, ip: ipOf(req) });
const notify = (companyId, userId, n) => D.run('INSERT OR IGNORE INTO notifications (id, company_id, user_id, kind, title, body, link, dedupe_key, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
  D.uuid(), companyId, userId, n.kind, n.title, n.body || null, n.link || null, n.dedupe || null, D.now());
const qs = req => new URL(req.url, 'http://x').searchParams;
const isDate = v => /^\d{4}-\d{2}-\d{2}$/.test(v || '') && !isNaN(Date.parse(v + 'T00:00:00Z'));
const isMember = (cid, uid) => !!D.get("SELECT 1 FROM memberships WHERE company_id=? AND user_id=? AND status='active'", cid, uid);
const money = (v, name, def = 0) => { if (v === undefined || v === null || v === '') return def; const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > 1e11) fail(400, `${name} inválido`); return n; };

const DEFAULT_STAGES = [['Novo lead', 'open', 10], ['Contato', 'open', 20], ['Qualificação', 'open', 30], ['Reunião', 'open', 50], ['Proposta', 'open', 60], ['Negociação', 'open', 80], ['Venda realizada', 'won', 100], ['Venda perdida', 'lost', 0]];
function createPipeline(cid, name, stages) {
  const id = D.uuid(), t = D.now();
  const n = D.get('SELECT count(*) n FROM crm_pipelines WHERE company_id=?', cid).n;
  D.run('INSERT INTO crm_pipelines (id, company_id, name, sort, created_at, updated_at) VALUES (?,?,?,?,?,?)', id, cid, name, n, t, t);
  stages.forEach(([nm, kind, p], i) => D.run('INSERT INTO crm_stages (id, company_id, pipeline_id, name, kind, probability, sort, created_at) VALUES (?,?,?,?,?,?,?,?)', D.uuid(), cid, id, nm, kind, p, i, t));
  return id;
}
function ensureSetup(ctx) {
  const cid = ctx.company.id;
  if (D.get('SELECT 1 FROM crm_pipelines WHERE company_id=? LIMIT 1', cid)) return;
  D.tx(() => { if (!D.get('SELECT 1 FROM crm_pipelines WHERE company_id=? LIMIT 1', cid)) createPipeline(cid, 'Vendas', DEFAULT_STAGES); });
}

/* ---------- escopo ---------- */
const scope = (ctx, a = 'd') => (can(ctx, 'crm.view_all') ? { sql: '', args: [] } : { sql: ` AND (${a}.owner_user_id=? OR ${a}.created_by=?)`, args: [ctx.user.id, ctx.user.id] });
function loadDeal(ctx, id) {
  const s = scope(ctx);
  const d = D.get(`SELECT d.* FROM crm_deals d WHERE d.id=? AND d.company_id=?${s.sql}`, id, ctx.company.id, ...s.args);
  if (!d) fail(404, 'Negociação não encontrada');
  return d;
}
function refreshFollowup(dealId) {
  const r = D.get("SELECT min(due_date) d FROM crm_activities WHERE deal_id=? AND kind='followup' AND done_at IS NULL", dealId);
  D.run('UPDATE crm_deals SET next_followup=? WHERE id=?', r.d, dealId);
}
const addActivity = (ctx, dealId, kind, body, due = null) => D.run('INSERT INTO crm_activities (id, company_id, deal_id, kind, body, due_date, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)',
  D.uuid(), ctx.company.id, dealId, kind, body, due, ctx.user.id, D.now());
const stageOf = (cid, id) => D.get('SELECT * FROM crm_stages WHERE id=? AND company_id=? AND archived_at IS NULL', id, cid);

function readDeal(ctx, b, old) {
  const cid = ctx.company.id;
  const pipeline_id = b.pipeline_id || (old && old.pipeline_id);
  if (!pipeline_id || !D.get('SELECT 1 FROM crm_pipelines WHERE id=? AND company_id=? AND archived_at IS NULL', pipeline_id, cid)) fail(400, 'Funil inválido');
  let stage_id = b.stage_id || (old && old.stage_id);
  if (!stage_id) stage_id = (D.get("SELECT id FROM crm_stages WHERE pipeline_id=? AND kind='open' AND archived_at IS NULL ORDER BY sort LIMIT 1", pipeline_id) || {}).id;
  const st = stageOf(cid, stage_id); if (!st || st.pipeline_id !== pipeline_id) fail(400, 'Etapa inválida');
  const customer_id = b.customer_id || null;
  if (customer_id && !D.get('SELECT 1 FROM customers WHERE id=? AND company_id=?', customer_id, cid)) fail(400, 'Cliente inválido');
  const o = { pipeline_id, stage_id, title: V.str(b.title, { name: 'Título', required: true, max: 160 }), value_cents: money(b.value_cents, 'Valor'),
    customer_id, lead_name: customer_id ? null : V.str(b.lead_name, { name: 'Nome do lead', max: 120 }), lead_company: V.str(b.lead_company, { name: 'Empresa', max: 120 }),
    lead_phone: V.str(b.lead_phone, { name: 'Telefone', max: 30 }), lead_email: b.lead_email ? V.email(b.lead_email, false) : null, source: V.str(b.source, { name: 'Origem', max: 60 }), campaign_id: b.campaign_id === undefined ? (old ? old.campaign_id || null : null) : (b.campaign_id || null),
    owner_user_id: b.owner_user_id || ctx.user.id, expected_close: V.date(b.expected_close, 'Previsão de fechamento'),
    commission_bp: b.commission_pct === undefined || b.commission_pct === null || b.commission_pct === '' ? (old ? old.commission_bp : null) : Math.round(Number(b.commission_pct) * 100),
    notes: V.str(b.notes, { name: 'Observações', max: 4000 }), unit_id: b.unit_id || null };
  if (!o.customer_id && !o.lead_name) fail(400, 'Informe o cliente ou o nome do lead');
  if (o.campaign_id && (!old || o.campaign_id !== old.campaign_id) && !D.get('SELECT 1 FROM mkt_campaigns WHERE id=? AND company_id=? AND archived_at IS NULL', o.campaign_id, cid)) fail(400, 'Campanha inválida');
  if (o.commission_bp !== null && !(o.commission_bp >= 0 && o.commission_bp <= 10000)) fail(400, 'Comissão entre 0% e 100%');
  if (!isMember(cid, o.owner_user_id)) fail(400, 'Responsável inválido');
  if (!can(ctx, 'crm.view_all') && o.owner_user_id !== ctx.user.id) fail(403, 'Você só pode criar negociações para você');
  if (o.unit_id && !D.get('SELECT 1 FROM units WHERE id=? AND company_id=?', o.unit_id, cid)) fail(400, 'Unidade inválida');
  return { o, st };
}
const DEAL_COLS = ['pipeline_id', 'stage_id', 'title', 'value_cents', 'customer_id', 'lead_name', 'lead_company', 'lead_phone', 'lead_email', 'source', 'campaign_id', 'owner_user_id', 'expected_close', 'commission_bp', 'notes', 'unit_id'];
const DEAL_SELECT = `SELECT d.*, c.name AS customer, c.phone AS customer_phone, c.email AS customer_email, u.name AS owner, s.name AS stage, s.kind AS stage_kind, s.probability
  FROM crm_deals d LEFT JOIN customers c ON c.id=d.customer_id LEFT JOIN users u ON u.id=d.owner_user_id JOIN crm_stages s ON s.id=d.stage_id`;

// Ganho: marca, registra e (opcionalmente) cria o cliente e a conta a receber — uma vez só
function markWon(ctx, req, d, b = {}) {
  const cid = ctx.company.id, t = D.now();
  const won = D.get("SELECT id FROM crm_stages WHERE pipeline_id=? AND kind='won' AND archived_at IS NULL ORDER BY sort LIMIT 1", d.pipeline_id);
  if (!won) fail(400, 'Este funil não tem etapa de venda realizada');
  let customer_id = d.customer_id, fin = null;
  D.tx(() => {
    if (!customer_id && b.create_customer !== false && d.lead_name) {
      customer_id = D.uuid();
      D.run('INSERT INTO customers (id, company_id, unit_id, kind, name, email, phone, owner_user_id, notes, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
        customer_id, cid, d.unit_id, d.lead_company ? 'pj' : 'pf', (d.lead_company || d.lead_name).slice(0, 120), d.lead_email, d.lead_phone, d.owner_user_id, d.lead_company ? `Contato: ${d.lead_name}` : null, ctx.user.id, t, t);
    }
    D.run("UPDATE crm_deals SET status='won', stage_id=?, won_at=?, lost_at=NULL, lost_reason=NULL, customer_id=?, updated_at=? WHERE id=?", won.id, today(), customer_id, t, d.id);
    if (b.receivable && can(ctx, 'finance.manage') && ctx.modules.active.has('finance') && !d.fin_entry_id && d.value_cents > 0) {
      const F = require('./finance'); F.ensureSetup(ctx);
      const due = V.date(b.receivable.due_date, 'Vencimento') || today();
      const cat = D.get("SELECT id FROM fin_categories WHERE company_id=? AND kind='income' AND name='Vendas de produtos' AND archived_at IS NULL", cid);
      fin = D.uuid();
      D.run(`INSERT INTO fin_entries (id, company_id, kind, description, amount_cents, due_date, competence_date, category_id, customer_id, notes, created_by, created_at, updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, fin, cid, 'income', `Venda: ${d.title}`.slice(0, 200), d.value_cents, due, today(), cat ? cat.id : null, customer_id, 'Gerado pelo CRM', ctx.user.id, t, t);
      D.run('UPDATE crm_deals SET fin_entry_id=? WHERE id=? AND fin_entry_id IS NULL', fin, d.id);
    }
    addActivity(ctx, d.id, 'won', `Venda realizada${d.value_cents ? ' · R$ ' + (d.value_cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 }) : ''}`);
    D.run("UPDATE crm_activities SET done_at=? WHERE deal_id=? AND kind='followup' AND done_at IS NULL", t, d.id);
    refreshFollowup(d.id);
  });
  LOG(ctx, req, 'won', 'crm_deal', d.id, { status: [d.status, 'won'], ...(fin ? { fin_entry_id: [null, fin] } : {}), ...(customer_id !== d.customer_id ? { customer_id: [null, customer_id] } : {}) });
  return { customer_id, fin_entry_id: fin };
}
function markLost(ctx, req, d, reason) {
  const r = V.str(reason, { name: 'Motivo da perda', required: true, max: 160 });
  const lost = D.get("SELECT id FROM crm_stages WHERE pipeline_id=? AND kind='lost' AND archived_at IS NULL ORDER BY sort LIMIT 1", d.pipeline_id);
  if (!lost) fail(400, 'Este funil não tem etapa de venda perdida');
  const t = D.now();
  D.tx(() => {
    D.run("UPDATE crm_deals SET status='lost', stage_id=?, lost_at=?, won_at=NULL, lost_reason=?, updated_at=? WHERE id=?", lost.id, today(), r, t, d.id);
    addActivity(ctx, d.id, 'lost', `Venda perdida: ${r}`);
    D.run("UPDATE crm_activities SET done_at=? WHERE deal_id=? AND kind='followup' AND done_at IS NULL", t, d.id);
    refreshFollowup(d.id);
  });
  LOG(ctx, req, 'lost', 'crm_deal', d.id, { status: [d.status, 'lost'], lost_reason: [null, r] });
}

function register(on) {
  on('GET', '/crm/setup', ctx => {
    need(ctx, 'crm.view'); ensureSetup(ctx);
    const cid = ctx.company.id, m = today().slice(0, 7);
    return { today: today(),
      pipelines: D.all('SELECT * FROM crm_pipelines WHERE company_id=? ORDER BY archived_at IS NOT NULL, sort, name', cid),
      stages: D.all('SELECT * FROM crm_stages WHERE company_id=? AND archived_at IS NULL ORDER BY pipeline_id, sort', cid),
      members: D.all("SELECT u.id, u.name FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.company_id=? AND m.status='active' ORDER BY u.name", cid),
      sources: D.all("SELECT DISTINCT source FROM crm_deals WHERE company_id=? AND source IS NOT NULL ORDER BY source LIMIT 50", cid).map(r => r.source),
      campaigns: ctx.modules.active.has('marketing') ? D.all("SELECT id, name FROM mkt_campaigns WHERE company_id=? AND archived_at IS NULL AND status IN ('planned','active','paused') ORDER BY name COLLATE NOCASE", cid) : [],
      lost_reasons: D.all("SELECT lost_reason r, count(*) n FROM crm_deals WHERE company_id=? AND lost_reason IS NOT NULL GROUP BY lost_reason ORDER BY n DESC LIMIT 20", cid).map(r => r.r),
      goals: D.all('SELECT g.*, u.name AS user FROM crm_goals g LEFT JOIN users u ON u.id=g.user_id WHERE g.company_id=? AND g.month=?', cid, m),
      can: { all: can(ctx, 'crm.view_all'), manage: can(ctx, 'crm.manage'), settings: can(ctx, 'crm.settings'), finance: can(ctx, 'finance.manage') && ctx.modules.active.has('finance') } };
  });

  /* ----- funis e etapas ----- */
  on('POST', '/crm/pipelines', async (ctx, req) => {
    need(ctx, 'crm.settings'); ensureSetup(ctx);
    const b = await readJson(req), name = V.str(b.name, { name: 'Nome do funil', required: true, max: 80 });
    const id = D.tx(() => createPipeline(ctx.company.id, name, [['Novo', 'open', 10], ['Em andamento', 'open', 50], ['Ganho', 'won', 100], ['Perdido', 'lost', 0]]));
    LOG(ctx, req, 'create', 'crm_pipeline', id, { name }); return { id };
  });
  on('PUT', '/crm/pipelines/:id', async (ctx, req, P) => {
    need(ctx, 'crm.settings');
    const b = await readJson(req), name = V.str(b.name, { name: 'Nome do funil', required: true, max: 80 });
    const r = D.run('UPDATE crm_pipelines SET name=?, updated_at=? WHERE id=? AND company_id=?', name, D.now(), P.id, ctx.company.id);
    if (!r.changes) fail(404, 'Funil não encontrado');
    LOG(ctx, req, 'update', 'crm_pipeline', P.id, { name }); return { ok: true };
  });
  on('POST', '/crm/pipelines/:id/archive', async (ctx, req, P) => {
    need(ctx, 'crm.settings');
    const b = await readJson(req), cid = ctx.company.id;
    if (!b.restore) {
      if (D.get("SELECT count(*) n FROM crm_pipelines WHERE company_id=? AND archived_at IS NULL", cid).n <= 1) fail(409, 'É preciso ter pelo menos um funil ativo');
      if (D.get("SELECT 1 FROM crm_deals WHERE pipeline_id=? AND status='open' AND archived_at IS NULL", P.id)) fail(409, 'Há negociações em aberto neste funil. Mova ou conclua antes de arquivar.');
    }
    const r = D.run('UPDATE crm_pipelines SET archived_at=?, updated_at=? WHERE id=? AND company_id=?', b.restore ? null : D.now(), D.now(), P.id, cid);
    if (!r.changes) fail(404, 'Funil não encontrado');
    LOG(ctx, req, b.restore ? 'restore' : 'archive', 'crm_pipeline', P.id); return { ok: true };
  });
  on('POST', '/crm/stages', async (ctx, req) => {
    need(ctx, 'crm.settings');
    const b = await readJson(req), cid = ctx.company.id;
    if (!D.get('SELECT 1 FROM crm_pipelines WHERE id=? AND company_id=?', b.pipeline_id, cid)) fail(400, 'Funil inválido');
    const name = V.str(b.name, { name: 'Nome da etapa', required: true, max: 60 }), prob = Math.min(100, Math.max(0, parseInt(b.probability, 10) || 0));
    const firstClosed = D.get("SELECT min(sort) s FROM crm_stages WHERE pipeline_id=? AND kind<>'open' AND archived_at IS NULL", b.pipeline_id).s;
    const id = D.uuid();
    D.tx(() => {
      const pos = firstClosed ?? (D.get('SELECT COALESCE(max(sort),-1)+1 s FROM crm_stages WHERE pipeline_id=?', b.pipeline_id).s);
      D.run('UPDATE crm_stages SET sort=sort+1 WHERE pipeline_id=? AND sort>=?', b.pipeline_id, pos);
      D.run('INSERT INTO crm_stages (id, company_id, pipeline_id, name, kind, probability, sort, created_at) VALUES (?,?,?,?,?,?,?,?)', id, cid, b.pipeline_id, name, 'open', prob, pos, D.now());
    });
    LOG(ctx, req, 'create', 'crm_stage', id, { name }); return { id };
  });
  on('PUT', '/crm/stages/:id', async (ctx, req, P) => {
    need(ctx, 'crm.settings');
    const b = await readJson(req), st = stageOf(ctx.company.id, P.id); if (!st) fail(404, 'Etapa não encontrada');
    const name = V.str(b.name, { name: 'Nome da etapa', required: true, max: 60 }), prob = st.kind === 'open' ? Math.min(100, Math.max(0, parseInt(b.probability, 10) || 0)) : st.probability;
    D.run('UPDATE crm_stages SET name=?, probability=? WHERE id=?', name, prob, st.id);
    LOG(ctx, req, 'update', 'crm_stage', st.id, audit.diff(st, { name, probability: prob })); return { ok: true };
  });
  on('POST', '/crm/stages/:id/move', async (ctx, req, P) => {
    need(ctx, 'crm.settings');
    const b = await readJson(req), st = stageOf(ctx.company.id, P.id); if (!st || st.kind !== 'open') fail(400, 'Só etapas em aberto podem ser reordenadas');
    const dir = b.dir === -1 ? -1 : 1;
    const other = D.get(`SELECT * FROM crm_stages WHERE pipeline_id=? AND kind='open' AND archived_at IS NULL AND sort ${dir < 0 ? '<' : '>'} ? ORDER BY sort ${dir < 0 ? 'DESC' : 'ASC'} LIMIT 1`, st.pipeline_id, st.sort);
    if (!other) return { ok: true };
    D.tx(() => { D.run('UPDATE crm_stages SET sort=? WHERE id=?', other.sort, st.id); D.run('UPDATE crm_stages SET sort=? WHERE id=?', st.sort, other.id); });
    return { ok: true };
  });
  on('POST', '/crm/stages/:id/archive', async (ctx, req, P) => {
    need(ctx, 'crm.settings');
    const st = stageOf(ctx.company.id, P.id); if (!st) fail(404, 'Etapa não encontrada');
    if (st.kind !== 'open') fail(400, 'As etapas de venda realizada e perdida são fixas');
    if (D.get("SELECT count(*) n FROM crm_stages WHERE pipeline_id=? AND kind='open' AND archived_at IS NULL", st.pipeline_id).n <= 1) fail(409, 'O funil precisa de pelo menos uma etapa em aberto');
    if (D.get("SELECT 1 FROM crm_deals WHERE stage_id=? AND archived_at IS NULL", st.id)) fail(409, 'Há negociações nesta etapa. Mova-as antes de remover.');
    D.run('UPDATE crm_stages SET archived_at=? WHERE id=?', D.now(), st.id);
    LOG(ctx, req, 'archive', 'crm_stage', st.id); return { ok: true };
  });

  /* ----- quadro e lista ----- */
  on('GET', '/crm/board', (ctx, req) => {
    need(ctx, 'crm.view'); ensureSetup(ctx);
    const q = qs(req), cid = ctx.company.id, s = scope(ctx);
    const pid = q.get('pipeline') || (D.get('SELECT id FROM crm_pipelines WHERE company_id=? AND archived_at IS NULL ORDER BY sort LIMIT 1', cid) || {}).id;
    if (!D.get('SELECT 1 FROM crm_pipelines WHERE id=? AND company_id=?', pid, cid)) fail(400, 'Funil inválido');
    let where = `d.company_id=? AND d.pipeline_id=? AND d.archived_at IS NULL${s.sql}`; const args = [cid, pid, ...s.args];
    const owner = q.get('owner'); if (owner) { where += ' AND d.owner_user_id=?'; args.push(owner); }
    const term = (q.get('q') || '').trim().slice(0, 80);
    if (term) { where += ' AND (d.title LIKE ? OR d.lead_name LIKE ? OR d.lead_company LIKE ? OR c.name LIKE ?)'; args.push(...Array(4).fill(`%${term}%`)); }
    // Fechadas: só as dos últimos 30 dias no quadro (o histórico completo fica na lista)
    const since = new Date(Date.parse(today()) - 30 * 864e5).toISOString().slice(0, 10);
    where += ` AND (d.status='open' OR COALESCE(d.won_at, d.lost_at) >= '${since}')`;
    const deals = D.all(`${DEAL_SELECT} WHERE ${where} ORDER BY d.position, d.created_at`, ...args);
    const stages = D.all('SELECT * FROM crm_stages WHERE pipeline_id=? AND archived_at IS NULL ORDER BY sort', pid);
    return { pipeline_id: pid, today: today(), stages: stages.map(st => { const L = deals.filter(d => d.stage_id === st.id); return { ...st, deals: L, total_cents: L.reduce((a, d) => a + d.value_cents, 0) }; }) };
  });
  on('GET', '/crm/deals', (ctx, req) => {
    need(ctx, 'crm.view');
    const q = qs(req), cid = ctx.company.id, s = scope(ctx);
    let where = `d.company_id=?${s.sql}`; const args = [cid, ...s.args];
    const st = q.get('status') || 'open';
    if (st === 'archived') where += ' AND d.archived_at IS NOT NULL'; else { where += ' AND d.archived_at IS NULL'; if (['open', 'won', 'lost'].includes(st)) { where += ' AND d.status=?'; args.push(st); } }
    for (const [p, col] of [['pipeline', 'pipeline_id'], ['owner', 'owner_user_id'], ['customer', 'customer_id']]) { const v = q.get(p); if (v) { where += ` AND d.${col}=?`; args.push(v); } }
    const src = q.get('source'); if (src) { where += ' AND d.source=?'; args.push(src); }
    const term = (q.get('q') || '').trim().slice(0, 80);
    if (term) { where += ' AND (d.title LIKE ? OR d.lead_name LIKE ? OR d.lead_company LIKE ? OR c.name LIKE ?)'; args.push(...Array(4).fill(`%${term}%`)); }
    const page = Math.max(1, parseInt(q.get('page'), 10) || 1), size = q.get('export') === '1' ? 5000 : 50;
    const base = `FROM crm_deals d LEFT JOIN customers c ON c.id=d.customer_id WHERE ${where}`;
    const tot = D.get(`SELECT count(*) n, COALESCE(sum(d.value_cents),0) v ${base}`, ...args);
    const rows = D.all(`${DEAL_SELECT} WHERE ${where} ORDER BY ${st === 'won' ? 'd.won_at DESC' : st === 'lost' ? 'd.lost_at DESC' : 'd.next_followup IS NULL, d.next_followup, d.created_at DESC'} LIMIT ? OFFSET ?`, ...args, size, (page - 1) * size);
    return { rows, total: tot.n, value_cents: tot.v, page, pages: Math.max(1, Math.ceil(tot.n / size)), today: today() };
  });
  on('GET', '/crm/deals/:id', (ctx, req, P) => {
    need(ctx, 'crm.view');
    const d = loadDeal(ctx, P.id);
    return { ...D.get(`${DEAL_SELECT} WHERE d.id=?`, d.id),
      activities: D.all('SELECT a.*, u.name AS user FROM crm_activities a LEFT JOIN users u ON u.id=a.created_by WHERE a.company_id=? AND a.deal_id=? ORDER BY a.created_at DESC LIMIT 200', ctx.company.id, d.id),
      proposals: D.all(`SELECT p.id, p.number, p.kind, p.title, p.status, p.valid_until, p.discount_cents, p.created_at, (SELECT COALESCE(sum(quantity*unit_cents),0) FROM crm_proposal_items WHERE proposal_id=p.id) - p.discount_cents AS total_cents
        FROM crm_proposals p WHERE p.company_id=? AND p.deal_id=? AND p.archived_at IS NULL ORDER BY p.number DESC`, ctx.company.id, d.id) };
  });
  on('POST', '/crm/deals', async (ctx, req) => {
    need(ctx, 'crm.manage'); ensureSetup(ctx);
    const b = await readJson(req);
    if (!b.pipeline_id) b.pipeline_id = (D.get('SELECT id FROM crm_pipelines WHERE company_id=? AND archived_at IS NULL ORDER BY sort LIMIT 1', ctx.company.id) || {}).id;
    const { o, st } = readDeal(ctx, b);
    if (st.kind !== 'open') fail(400, 'Crie a negociação em uma etapa em aberto');
    const id = D.uuid(), t = D.now();
    D.tx(() => {
      const pos = D.get('SELECT COALESCE(min(position),1)-1 p FROM crm_deals WHERE stage_id=?', o.stage_id).p;
      D.run(`INSERT INTO crm_deals (id, company_id, ${DEAL_COLS.join(',')}, position, created_by, created_at, updated_at) VALUES (?,?,${DEAL_COLS.map(() => '?').join(',')},?,?,?,?)`,
        id, ctx.company.id, ...DEAL_COLS.map(k => o[k]), pos, ctx.user.id, t, t);
      if (V.date(b.followup_date, 'Follow-up')) { addActivity(ctx, id, 'followup', V.str(b.followup_note, { name: 'Follow-up', max: 500 }) || 'Fazer contato', b.followup_date); refreshFollowup(id); }
    });
    if (o.owner_user_id !== ctx.user.id) notify(ctx.company.id, o.owner_user_id, { kind: 'crm_assigned', title: 'Nova negociação para você', body: o.title, link: '#/crm?id=' + id });
    LOG(ctx, req, 'create', 'crm_deal', id, audit.diff(null, o)); return { id };
  });
  on('PUT', '/crm/deals/:id', async (ctx, req, P) => {
    need(ctx, 'crm.manage');
    const old = loadDeal(ctx, P.id), b = await readJson(req);
    const { o } = readDeal(ctx, { ...b, pipeline_id: old.pipeline_id, stage_id: old.stage_id }, old);
    D.run(`UPDATE crm_deals SET ${DEAL_COLS.map(k => k + '=?').join(',')}, updated_at=? WHERE id=?`, ...DEAL_COLS.map(k => o[k]), D.now(), old.id);
    if (o.owner_user_id !== old.owner_user_id && o.owner_user_id !== ctx.user.id) notify(ctx.company.id, o.owner_user_id, { kind: 'crm_assigned', title: 'Negociação passada para você', body: o.title, link: '#/crm?id=' + old.id });
    LOG(ctx, req, 'update', 'crm_deal', old.id, audit.diff(old, o)); return { ok: true };
  });
  // Arrastar no Kanban: muda etapa e posição. Para "venda realizada" e "perdida" vale a mesma regra dos botões.
  on('POST', '/crm/deals/:id/move', async (ctx, req, P) => {
    need(ctx, 'crm.manage');
    const d = loadDeal(ctx, P.id), b = await readJson(req), cid = ctx.company.id;
    const st = stageOf(cid, b.stage_id); if (!st || st.pipeline_id !== d.pipeline_id) fail(400, 'Etapa inválida');
    const before = b.before_id ? D.get('SELECT position FROM crm_deals WHERE id=? AND company_id=? AND stage_id=?', b.before_id, cid, st.id) : null;
    if (st.kind === 'won') { if (d.status !== 'won') return { ...markWon(ctx, req, d, b), status: 'won' }; return { ok: true }; }
    if (st.kind === 'lost') { if (d.status !== 'lost') { if (!b.reason) fail(400, 'Informe o motivo da perda', { needs_reason: true }); markLost(ctx, req, d, b.reason); } return { ok: true, status: 'lost' }; }
    D.tx(() => {
      let pos;
      if (before) { D.run('UPDATE crm_deals SET position=position+1 WHERE stage_id=? AND position>=?', st.id, before.position); pos = before.position; }
      else pos = D.get('SELECT COALESCE(max(position),0)+1 p FROM crm_deals WHERE stage_id=?', st.id).p;
      const reopen = d.status !== 'open';
      D.run("UPDATE crm_deals SET stage_id=?, position=?, status='open', won_at=NULL, lost_at=NULL, lost_reason=CASE WHEN ? THEN NULL ELSE lost_reason END, updated_at=? WHERE id=?", st.id, pos, reopen ? 1 : 0, D.now(), d.id);
      if (st.id !== d.stage_id) addActivity(ctx, d.id, reopen ? 'reopen' : 'stage', `${reopen ? 'Reaberta em' : 'Movida para'} ${st.name}`);
    });
    if (st.id !== d.stage_id) LOG(ctx, req, 'move', 'crm_deal', d.id, { stage_id: [d.stage_id, st.id] });
    return { ok: true, status: 'open' };
  });
  on('POST', '/crm/deals/:id/won', async (ctx, req, P) => { need(ctx, 'crm.manage'); const d = loadDeal(ctx, P.id); if (d.status === 'won') fail(409, 'Esta venda já está registrada'); return markWon(ctx, req, d, await readJson(req)); });
  on('POST', '/crm/deals/:id/lost', async (ctx, req, P) => { need(ctx, 'crm.manage'); const d = loadDeal(ctx, P.id); if (d.status === 'lost') fail(409, 'Já marcada como perdida'); markLost(ctx, req, d, (await readJson(req)).reason); return { ok: true }; });
  on('POST', '/crm/deals/:id/archive', async (ctx, req, P) => {
    need(ctx, 'crm.manage');
    const d = loadDeal(ctx, P.id), b = await readJson(req);
    D.run('UPDATE crm_deals SET archived_at=?, updated_at=? WHERE id=?', b.restore ? null : D.now(), D.now(), d.id);
    LOG(ctx, req, b.restore ? 'restore' : 'archive', 'crm_deal', d.id); return { ok: true };
  });

  /* ----- histórico e follow-ups ----- */
  on('POST', '/crm/deals/:id/activities', async (ctx, req, P) => {
    need(ctx, 'crm.manage');
    const d = loadDeal(ctx, P.id), b = await readJson(req);
    const kind = V.oneOf(b.kind, ['note', 'call', 'whatsapp', 'email', 'meeting', 'followup'], 'Tipo');
    const body = V.str(b.body, { name: 'Descrição', required: kind !== 'followup', max: 4000 }) || (kind === 'followup' ? 'Fazer contato' : null);
    const due = kind === 'followup' ? (V.date(b.due_date, 'Data do follow-up') || fail(400, 'Escolha a data do follow-up')) : null;
    D.tx(() => { addActivity(ctx, d.id, kind, body, due); if (kind === 'followup') refreshFollowup(d.id); D.run('UPDATE crm_deals SET updated_at=? WHERE id=?', D.now(), d.id); });
    LOG(ctx, req, 'activity', 'crm_deal', d.id, { kind: [null, kind] }); return { ok: true };
  });
  on('POST', '/crm/activities/:id/done', async (ctx, req, P) => {
    need(ctx, 'crm.manage');
    const a = D.get("SELECT * FROM crm_activities WHERE id=? AND company_id=? AND kind='followup'", P.id, ctx.company.id); if (!a) fail(404, 'Follow-up não encontrado');
    loadDeal(ctx, a.deal_id);
    const b = await readJson(req);
    D.tx(() => { D.run('UPDATE crm_activities SET done_at=? WHERE id=?', b.undo ? null : D.now(), a.id); refreshFollowup(a.deal_id); });
    return { ok: true };
  });
  on('GET', '/crm/followups', (ctx, req) => {
    need(ctx, 'crm.view');
    const s = scope(ctx), t = today();
    const rows = D.all(`SELECT a.id, a.body, a.due_date, d.id AS deal_id, d.title, d.value_cents, COALESCE(c.name, d.lead_name) AS contact, COALESCE(c.phone, d.lead_phone) AS phone, u.name AS owner, s.name AS stage
      FROM crm_activities a JOIN crm_deals d ON d.id=a.deal_id LEFT JOIN customers c ON c.id=d.customer_id LEFT JOIN users u ON u.id=d.owner_user_id JOIN crm_stages s ON s.id=d.stage_id
      WHERE a.company_id=? AND a.kind='followup' AND a.done_at IS NULL AND d.archived_at IS NULL AND d.status='open'${s.sql} ORDER BY a.due_date LIMIT 300`, ctx.company.id, ...s.args);
    return { today: t, overdue: rows.filter(r => r.due_date < t), today_list: rows.filter(r => r.due_date === t), upcoming: rows.filter(r => r.due_date > t) };
  });

  /* ----- propostas, orçamentos e contratos ----- */
  function readProposal(b) {
    const items = Array.isArray(b.items) ? b.items.slice(0, 100) : [];
    if (!items.length) fail(400, 'Adicione pelo menos um item');
    const it = items.map((x, i) => ({ description: V.str(x.description, { name: `Item ${i + 1}`, required: true, max: 300 }), quantity: (() => { const n = parseInt(x.quantity, 10); if (!(n >= 1 && n <= 1e6)) fail(400, `Quantidade do item ${i + 1} inválida`); return n; })(), unit_cents: money(x.unit_cents, `Valor do item ${i + 1}`) }));
    const subtotal = it.reduce((a, x) => a + x.quantity * x.unit_cents, 0), discount = money(b.discount_cents, 'Desconto');
    if (discount > subtotal) fail(400, 'O desconto não pode ser maior que o total');
    return { o: { kind: V.oneOf(b.kind, ['proposal', 'quote', 'contract'], 'Tipo', 'proposal'), title: V.str(b.title, { name: 'Título', required: true, max: 160 }), discount_cents: discount,
      valid_until: V.date(b.valid_until, 'Validade'), terms: V.str(b.terms, { name: 'Condições', max: 20000 }) }, items: it, total: subtotal - discount };
  }
  const saveItems = (pid, items) => { D.run('DELETE FROM crm_proposal_items WHERE proposal_id=?', pid); items.forEach((x, i) => D.run('INSERT INTO crm_proposal_items (id, proposal_id, description, quantity, unit_cents, sort) VALUES (?,?,?,?,?,?)', D.uuid(), pid, x.description, x.quantity, x.unit_cents, i)); };
  function loadProposal(ctx, id) { const p = D.get('SELECT * FROM crm_proposals WHERE id=? AND company_id=?', id, ctx.company.id); if (!p) fail(404, 'Proposta não encontrada'); loadDeal(ctx, p.deal_id); return p; }
  on('POST', '/crm/deals/:id/proposals', async (ctx, req, P) => {
    need(ctx, 'crm.manage');
    const d = loadDeal(ctx, P.id), { o, items, total } = readProposal(await readJson(req)), id = D.uuid(), t = D.now();
    D.tx(() => {
      const n = D.get('SELECT COALESCE(max(number),0)+1 n FROM crm_proposals WHERE company_id=?', ctx.company.id).n;
      D.run('INSERT INTO crm_proposals (id, company_id, deal_id, number, kind, title, discount_cents, valid_until, terms, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
        id, ctx.company.id, d.id, n, o.kind, o.title, o.discount_cents, o.valid_until, o.terms, ctx.user.id, t, t);
      saveItems(id, items);
      addActivity(ctx, d.id, 'proposal', `${{ proposal: 'Proposta', quote: 'Orçamento', contract: 'Contrato' }[o.kind]} nº ${n} criada · R$ ${(total / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`);
      if (b_updateValue(d, total)) D.run('UPDATE crm_deals SET value_cents=?, updated_at=? WHERE id=?', total, t, d.id);
    });
    LOG(ctx, req, 'create', 'crm_proposal', id, { ...audit.diff(null, o), total: [null, total] }); return { id };
  });
  const b_updateValue = (d, total) => d.status === 'open' && (!d.value_cents || d.value_cents === 0) && total > 0;
  on('GET', '/crm/proposals/:id', (ctx, req, P) => {
    need(ctx, 'crm.view');
    const p = loadProposal(ctx, P.id), d = D.get(`${DEAL_SELECT} WHERE d.id=?`, p.deal_id);
    const items = D.all('SELECT description, quantity, unit_cents FROM crm_proposal_items WHERE proposal_id=? ORDER BY sort', p.id);
    const co = D.get('SELECT c.name, b.display_name, b.logo_data FROM companies c LEFT JOIN company_branding b ON b.company_id=c.id WHERE c.id=?', ctx.company.id);
    const prof = D.get('SELECT legal_name, cpf_cnpj AS document, email, phone FROM billing_profiles WHERE company_id=?', ctx.company.id) || null;
    const subtotal = items.reduce((a, x) => a + x.quantity * x.unit_cents, 0);
    return { ...p, items, subtotal_cents: subtotal, total_cents: subtotal - p.discount_cents, deal: { title: d.title, customer: d.customer || d.lead_company || d.lead_name, contact: d.lead_name, email: d.customer_email || d.lead_email, phone: d.customer_phone || d.lead_phone, owner: d.owner },
      company: { name: co.display_name || co.name, logo: co.logo_data, profile: prof } };
  });
  on('PUT', '/crm/proposals/:id', async (ctx, req, P) => {
    need(ctx, 'crm.manage');
    const p = loadProposal(ctx, P.id); if (p.status === 'accepted') fail(409, 'Proposta aceita não pode ser alterada. Crie uma nova versão.');
    const { o, items, total } = readProposal(await readJson(req));
    D.tx(() => { D.run('UPDATE crm_proposals SET kind=?, title=?, discount_cents=?, valid_until=?, terms=?, updated_at=? WHERE id=?', o.kind, o.title, o.discount_cents, o.valid_until, o.terms, D.now(), p.id); saveItems(p.id, items); });
    LOG(ctx, req, 'update', 'crm_proposal', p.id, { ...audit.diff(p, o), total: [null, total] }); return { ok: true };
  });
  on('POST', '/crm/proposals/:id/status', async (ctx, req, P) => {
    need(ctx, 'crm.manage');
    const p = loadProposal(ctx, P.id), b = await readJson(req), status = V.oneOf(b.status, ['draft', 'sent', 'accepted', 'rejected'], 'Situação');
    D.tx(() => {
      D.run('UPDATE crm_proposals SET status=?, updated_at=? WHERE id=?', status, D.now(), p.id);
      addActivity(ctx, p.deal_id, 'proposal', `${{ proposal: 'Proposta', quote: 'Orçamento', contract: 'Contrato' }[p.kind]} nº ${p.number}: ${{ draft: 'rascunho', sent: 'enviada', accepted: 'aceita', rejected: 'recusada' }[status]}`);
      if (status === 'accepted') { const tot = D.get('SELECT COALESCE(sum(quantity*unit_cents),0) v FROM crm_proposal_items WHERE proposal_id=?', p.id).v - p.discount_cents; D.run("UPDATE crm_deals SET value_cents=?, updated_at=? WHERE id=? AND status='open'", tot, D.now(), p.deal_id); }
    });
    LOG(ctx, req, 'status', 'crm_proposal', p.id, { status: [p.status, status] }); return { ok: true };
  });
  on('POST', '/crm/proposals/:id/archive', async (ctx, req, P) => {
    need(ctx, 'crm.manage'); const p = loadProposal(ctx, P.id);
    D.run('UPDATE crm_proposals SET archived_at=? WHERE id=?', D.now(), p.id); LOG(ctx, req, 'archive', 'crm_proposal', p.id); return { ok: true };
  });

  /* ----- metas ----- */
  on('PUT', '/crm/goals', async (ctx, req) => {
    need(ctx, 'crm.settings');
    const b = await readJson(req), cid = ctx.company.id;
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(b.month || '')) fail(400, 'Mês inválido');
    const uid = b.user_id || null; if (uid && !isMember(cid, uid)) fail(400, 'Vendedor inválido');
    const target = b.target_cents === null || b.target_cents === '' || b.target_cents === undefined ? null : money(b.target_cents, 'Meta');
    D.tx(() => {
      D.run(`DELETE FROM crm_goals WHERE company_id=? AND month=? AND ${uid ? 'user_id=?' : 'user_id IS NULL'}`, ...(uid ? [cid, b.month, uid] : [cid, b.month]));
      if (target !== null) D.run('INSERT INTO crm_goals (id, company_id, user_id, month, target_cents, updated_at) VALUES (?,?,?,?,?,?)', D.uuid(), cid, uid, b.month, target, D.now());
    });
    LOG(ctx, req, 'update', 'crm_goal', b.month, { user_id: [null, uid], target_cents: [null, target] }); return { ok: true };
  });

  /* ----- relatórios ----- */
  on('GET', '/crm/reports', (ctx, req) => {
    need(ctx, 'crm.view');
    const q = qs(req), t = today();
    const from = isDate(q.get('from')) ? q.get('from') : t.slice(0, 8) + '01', to = isDate(q.get('to')) ? q.get('to') : t;
    return report(ctx, from, to);
  });
}

function report(ctx, from, to) {
  const cid = ctx.company.id, s = scope(ctx);
  const base = `FROM crm_deals d LEFT JOIN users u ON u.id=d.owner_user_id WHERE d.company_id=? AND d.archived_at IS NULL${s.sql}`, a = [cid, ...s.args];
  const won = D.get(`SELECT count(*) n, COALESCE(sum(d.value_cents),0) v, COALESCE(avg(julianday(d.won_at)-julianday(date(d.created_at,'-3 hours'))),0) days ${base} AND d.status='won' AND d.won_at BETWEEN ? AND ?`, ...a, from, to);
  const lost = D.get(`SELECT count(*) n, COALESCE(sum(d.value_cents),0) v ${base} AND d.status='lost' AND d.lost_at BETWEEN ? AND ?`, ...a, from, to);
  const created = D.get(`SELECT count(*) n ${base} AND date(d.created_at,'-3 hours') BETWEEN ? AND ?`, ...a, from, to).n;
  const pct = (x, y) => (y ? Math.round((x / y) * 1000) / 10 : null);
  const bySource = D.all(`SELECT COALESCE(d.source,'Sem origem') source, count(*) leads, sum(d.status='won') won, sum(d.status='lost') lost, COALESCE(sum(CASE WHEN d.status='won' THEN d.value_cents END),0) won_cents
    ${base} AND date(d.created_at,'-3 hours') BETWEEN ? AND ? GROUP BY 1 ORDER BY leads DESC`, ...a, from, to).map(r => ({ ...r, conversion_pct: pct(r.won, r.won + r.lost) }));
  const month = to.slice(0, 7);
  const byOwner = D.all(`SELECT d.owner_user_id AS user_id, u.name AS owner, count(*) n, COALESCE(sum(d.value_cents),0) won_cents,
      COALESCE(sum(d.value_cents * COALESCE(d.commission_bp,0) / 10000),0) commission_cents
    ${base} AND d.status='won' AND d.won_at BETWEEN ? AND ? GROUP BY d.owner_user_id ORDER BY won_cents DESC`, ...a, from, to)
    .map(r => ({ ...r, goal_cents: (D.get('SELECT target_cents FROM crm_goals WHERE company_id=? AND month=? AND user_id=?', cid, month, r.user_id) || {}).target_cents ?? null }));
  const lostReasons = D.all(`SELECT d.lost_reason reason, count(*) n ${base} AND d.status='lost' AND d.lost_at BETWEEN ? AND ? GROUP BY d.lost_reason ORDER BY n DESC LIMIT 10`, ...a, from, to);
  const pipeline = D.all(`SELECT st.id, st.name, p.name AS pipeline, count(d.id) n, COALESCE(sum(d.value_cents),0) v, COALESCE(sum(d.value_cents*st.probability/100),0) weighted
    FROM crm_stages st JOIN crm_pipelines p ON p.id=st.pipeline_id LEFT JOIN crm_deals d ON d.stage_id=st.id AND d.status='open' AND d.archived_at IS NULL${s.sql}
    WHERE st.company_id=? AND st.kind='open' AND st.archived_at IS NULL AND p.archived_at IS NULL GROUP BY st.id ORDER BY p.sort, st.sort`, ...s.args, cid);
  const teamGoal = (D.get('SELECT target_cents FROM crm_goals WHERE company_id=? AND month=? AND user_id IS NULL', cid, month) || {}).target_cents ?? null;
  return { from, to, scope: s.sql ? 'mine' : 'all', created, won_count: won.n, won_cents: won.v, lost_count: lost.n, lost_cents: lost.v,
    conversion_pct: pct(won.n, won.n + lost.n), avg_ticket_cents: won.n ? Math.round(won.v / won.n) : null, avg_cycle_days: won.n ? Math.round(won.days * 10) / 10 : null,
    by_source: bySource, by_owner: byOwner, lost_reasons: lostReasons, pipeline, team_goal_cents: teamGoal, goal_month: month };
}

// Dashboard e BOUT IA
function dashboardData(ctx, from, to) {
  const r = report(ctx, from, to), s = scope(ctx), t = today();
  const overdue = D.get(`SELECT count(*) n FROM crm_activities a JOIN crm_deals d ON d.id=a.deal_id WHERE a.company_id=? AND a.kind='followup' AND a.done_at IS NULL AND a.due_date < ? AND d.status='open' AND d.archived_at IS NULL${s.sql}`, ctx.company.id, t, ...s.args).n;
  const next = D.all(`SELECT d.id, d.title, a.due_date, COALESCE(c.name, d.lead_name) AS contact FROM crm_activities a JOIN crm_deals d ON d.id=a.deal_id LEFT JOIN customers c ON c.id=d.customer_id
    WHERE a.company_id=? AND a.kind='followup' AND a.done_at IS NULL AND d.status='open' AND d.archived_at IS NULL${s.sql} ORDER BY a.due_date LIMIT 6`, ctx.company.id, ...s.args);
  const mStart = t.slice(0, 8) + '01', mr = report(ctx, mStart, t);
  return { won_count: r.won_count, won_cents: r.won_cents, conversion_pct: r.conversion_pct, lost_count: r.lost_count, followups_overdue: overdue, followups_next: next,
    goal: { month: mr.goal_month, target_cents: mr.team_goal_cents, won_cents: mr.won_cents }, scope: r.scope };
}

module.exports = { register, ensureSetup, report, dashboardData, today };
