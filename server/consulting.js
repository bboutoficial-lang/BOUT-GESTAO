'use strict';
// BOUT Consulting: central de consultoria da BOUT para cada empresa cliente.
// - Agenda de consultoria própria (cns_meetings), separada da agenda operacional (BOUT Schedule).
// - A empresa pede reuniões (online ou presencial) dentro do que o plano inclui; o consultor BOUT agenda,
//   informa o link ou o endereço, registra a ata e marca como realizada ou falta. Nada é cobrado à parte.
// - Diagnóstico empresarial (feito e publicado pelo consultor), planejamento estratégico com metas,
//   planos de ação (5W2H, podem virar tarefas), entregas, mensagens, relatório e histórico.
// As mesmas rotas existem para a empresa (/consulting/...) e para a equipe BOUT (/admin/consulting/c/:cid/...).
// Link de reunião online é sempre informado pelo consultor (nenhuma videochamada é criada automaticamente).
const D = require('./db');
const { fail, readJson, ipOf, V } = require('./http');
const { can, need, companyModules } = require('./access');
const audit = require('./audit');

const TZ = -3 * 36e5;
const today = () => new Date(Date.now() + TZ).toISOString().slice(0, 10);
const nowLocal = () => new Date(Date.now() + TZ).toISOString().slice(0, 16);
const qs = req => new URL(req.url, 'http://x').searchParams;

const MODES = { online: 'Online', in_person: 'Presencial' };
const MSTATUS = { requested: 'Solicitada', scheduled: 'Agendada', done: 'Realizada', no_show: 'Ausência', canceled: 'Cancelada' };
const AREAS = { management: 'Gestão e processos', finance: 'Finanças', sales: 'Comercial e vendas', marketing: 'Marketing', people: 'Pessoas e equipe', operations: 'Operação e entrega', customers: 'Atendimento ao cliente', technology: 'Tecnologia e dados' };
const GSTATUS = { open: 'Em andamento', achieved: 'Atingida', missed: 'Não atingida', canceled: 'Cancelada' };
const ASTATUS = { todo: 'A fazer', doing: 'Fazendo', done: 'Concluída', canceled: 'Cancelada' };
const KINDS = { report: 'Relatório', plan: 'Plano', presentation: 'Apresentação', spreadsheet: 'Planilha', document: 'Documento', other: 'Outro' };
// O que cada plano inclui de consultoria (seção 37 do PROMPT_MASTER). Enterprise: conforme contrato.
const QUOTA = { start: { n: 1, per: 'month', label: '1 consultoria por mês' }, essential: { n: 2, per: 'month', label: '2 consultorias por mês' }, growth: { n: 1, per: 'week', label: 'Consultoria estratégica semanal' } };
const ENTITY = { meeting: 'consulting_meeting', diagnostic: 'consulting_diagnostic', plan: 'consulting_plan', goal: 'consulting_goal', action: 'consulting_action', deliverable: 'consulting_deliverable', message: 'consulting_message', setup: 'consulting_setup' };
const SSTATUS = { draft: 'Rascunho', sent: 'Recomendada', applied: 'Aplicada' };

const LOG = (S, req, action, entity, id, changes) => audit.log({ companyId: S.cid, userId: S.uid, action, entity: ENTITY[entity], entityId: id, changes: { ...(changes || {}), by_bout: S.bout || undefined }, ip: ipOf(req) });
const int = (v, name, { min = 0, max = 1e12 } = {}) => { if (v === undefined || v === null || v === '') return null; const n = Number(v); if (!Number.isInteger(n) || n < min || n > max) fail(400, `${name} inválido`); return n; };
const real = (v, name) => { if (v === undefined || v === null || v === '') return null; const n = Number(v); if (!Number.isFinite(n) || Math.abs(n) > 1e13) fail(400, `${name} inválido`); return n; };
const url = (v, name = 'Link') => { const s = V.str(v, { name, max: 500 }); if (s && !/^https:\/\/[^\s]+$/i.test(s)) fail(400, `${name} precisa começar com https://`); return s; };
const localDT = (v, name = 'Data e hora') => { if (v === undefined || v === null || v === '') return null; if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v) || isNaN(Date.parse(v + ':00Z'))) fail(400, `${name} inválida`); return v; };
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);

/* ---------- escopo: empresa ou equipe BOUT ---------- */
function companyScope(ctx, perm) { need(ctx, perm); return { cid: ctx.company.id, uid: ctx.user.id, bout: false, ctx }; }
function boutScope(ctx, cid) {
  if (!ctx.user.is_platform_admin) fail(403, 'Área exclusiva da equipe BOUT');
  if (!D.get('SELECT 1 FROM companies WHERE id=? AND archived_at IS NULL', cid)) fail(404, 'Empresa não encontrada');
  if (!companyModules(cid).inPlan.has('consulting')) fail(400, 'O plano desta empresa não inclui consultoria');
  return { cid, uid: ctx.user.id, bout: true, ctx };
}
const canManage = S => S.bout || can(S.ctx, 'consulting.manage');
const needManage = S => { if (!canManage(S)) fail(403, 'Você não tem permissão para esta ação'); };
const needBout = S => { if (!S.bout) fail(403, 'Só o consultor BOUT pode fazer isso'); };
const memberOk = (S, uid) => { if (uid && !D.get("SELECT 1 FROM memberships WHERE company_id=? AND user_id=? AND status='active'", S.cid, uid)) fail(400, 'Responsável inválido'); return uid || null; };
const consultantOk = uid => { if (uid && !D.get('SELECT 1 FROM users WHERE id=? AND is_platform_admin=1', uid)) fail(400, 'Consultor inválido'); return uid || null; };
const row = (S, table, id, msg) => { const r = D.get(`SELECT * FROM ${table} WHERE id=? AND company_id=?`, id, S.cid); if (!r) fail(404, msg); return r; };

/* ---------- consultorias incluídas no plano ---------- */
function period(per, d) {
  if (per === 'month') { const [y, m] = d.split('-').map(Number); return { from: d.slice(0, 8) + '01', to: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) }; }
  const wd = (new Date(d + 'T00:00:00Z').getUTCDay() + 6) % 7, from = addDays(d, -wd); return { from, to: addDays(from, 6) };
}
function quota(cid, d = today()) {
  const sub = D.get('SELECT plan_id FROM subscriptions WHERE company_id=?', cid), q = sub && QUOTA[sub.plan_id];
  const plan = sub ? D.get('SELECT name FROM plans WHERE id=?', sub.plan_id) : null;
  if (!q) return { plan: plan && plan.name, n: null, per: null, label: 'Conforme contrato', used: null, left: null };
  const p = period(q.per, d);
  // Conta pedidos e reuniões não cancelados do período (pela data agendada ou, se ainda sem data, pela data do pedido)
  const used = D.get(`SELECT count(*) n FROM cns_meetings WHERE company_id=? AND status IN ('requested','scheduled','done','no_show')
    AND COALESCE(substr(starts_at,1,10), date(created_at,'-3 hours')) BETWEEN ? AND ?`, cid, p.from, p.to).n;
  return { plan: plan && plan.name, n: q.n, per: q.per, label: q.label, from: p.from, to: p.to, used, left: Math.max(0, q.n - used) };
}

/* ---------- consultas ---------- */
const MEET_SQL = `SELECT m.*, c.name AS consultant, r.name AS requested_by_name FROM cns_meetings m LEFT JOIN users c ON c.id=m.consultant_user_id LEFT JOIN users r ON r.id=m.requested_by`;
const meetOut = m => ({ ...m, mode_label: MODES[m.mode], status_label: MSTATUS[m.status] });
function goalOut(g) {
  let progress = null;
  if (g.target !== null && g.current !== null) {
    const base = g.baseline ?? 0, span = g.target - base;
    progress = span ? Math.max(0, Math.min(100, Math.round((g.current - base) / span * 100))) : (g.current >= g.target ? 100 : 0);
  }
  return { ...g, area_label: AREAS[g.area] || g.area, status_label: GSTATUS[g.status], progress_pct: progress, late: g.status === 'open' && !!g.due_date && g.due_date < today() };
}
const actOut = a => ({ ...a, status_label: ASTATUS[a.status], late: ['todo', 'doing'].includes(a.status) && !!a.due_date && a.due_date < today() });
const diagOut = d => ({ ...d, scores: JSON.parse(d.scores_json || '{}'), scores_json: undefined });

function report(cid, from, to) {
  const meet = D.all(`SELECT status, mode, count(*) n, COALESCE(sum(duration_min),0) mins FROM cns_meetings WHERE company_id=? AND substr(starts_at,1,10) BETWEEN ? AND ? GROUP BY status, mode`, cid, from, to);
  const sumM = st => meet.filter(m => m.status === st).reduce((a, m) => a + m.n, 0);
  const goals = D.all('SELECT * FROM cns_goals WHERE company_id=? AND archived_at IS NULL', cid).map(goalOut);
  const acts = D.all('SELECT * FROM cns_actions WHERE company_id=? AND archived_at IS NULL', cid).map(actOut);
  const doneIn = D.get("SELECT count(*) n FROM cns_actions WHERE company_id=? AND status='done' AND date(done_at,'-3 hours') BETWEEN ? AND ?", cid, from, to).n;
  const deliv = D.get("SELECT count(*) n FROM cns_deliverables WHERE company_id=? AND archived_at IS NULL AND date(created_at,'-3 hours') BETWEEN ? AND ?", cid, from, to).n;
  const diag = D.get("SELECT * FROM cns_diagnostics WHERE company_id=? AND status='published' AND archived_at IS NULL ORDER BY published_at DESC LIMIT 1", cid);
  const actsOpen = acts.filter(a => ['todo', 'doing'].includes(a.status)), actsTot = acts.filter(a => a.status !== 'canceled');
  return { from, to,
    meetings: { done: sumM('done'), no_show: sumM('no_show'), canceled: sumM('canceled'), scheduled: sumM('scheduled'), hours: Math.round(meet.filter(m => m.status === 'done').reduce((a, m) => a + m.mins, 0) / 6) / 10,
      online: meet.filter(m => m.status === 'done' && m.mode === 'online').reduce((a, m) => a + m.n, 0), in_person: meet.filter(m => m.status === 'done' && m.mode === 'in_person').reduce((a, m) => a + m.n, 0),
      list: D.all(`${MEET_SQL} WHERE m.company_id=? AND m.status='done' AND substr(m.starts_at,1,10) BETWEEN ? AND ? ORDER BY m.starts_at`, cid, from, to).map(m => ({ id: m.id, starts_at: m.starts_at, topic: m.topic, mode_label: MODES[m.mode], consultant: m.consultant, has_minutes: !!m.minutes })) },
    goals: { total: goals.filter(g => g.status !== 'canceled').length, achieved: goals.filter(g => g.status === 'achieved').length, open: goals.filter(g => g.status === 'open').length, missed: goals.filter(g => g.status === 'missed').length, late: goals.filter(g => g.late).length,
      list: goals.filter(g => g.status !== 'canceled').map(g => ({ title: g.title, area_label: g.area_label, status_label: g.status_label, progress_pct: g.progress_pct, due_date: g.due_date, late: g.late })) },
    actions: { total: actsTot.length, done: acts.filter(a => a.status === 'done').length, open: actsOpen.length, late: actsOpen.filter(a => a.late).length, done_in_period: doneIn,
      completion_pct: actsTot.length ? Math.round(acts.filter(a => a.status === 'done').length / actsTot.length * 100) : null },
    deliverables: deliv,
    diagnostic: diag ? { title: diag.title, published_at: diag.published_at, scores: JSON.parse(diag.scores_json || '{}') } : null };
}

/* ---------- configuração recomendada (módulos do app conforme o diagnóstico) ---------- */
// A consultoria sempre continua ativa: é por ela que a empresa recebe e desfaz recomendações.
const KEEP = ['consulting'];
const catalogMods = () => D.all('SELECT key, name, icon, category, status, always_on FROM modules ORDER BY sort');
const enabledSet = cid => new Set(D.all('SELECT module_key FROM company_modules WHERE company_id=? AND enabled=1', cid).map(r => r.module_key));
const labelMap = cid => Object.fromEntries(D.all('SELECT module_key, label FROM module_labels WHERE company_id=?', cid).map(r => [r.module_key, r.label]));
// O que muda ao aplicar: ativa o recomendado que está no plano (com dependências), desativa o resto. Nunca muda o plano.
function setupPreview(cid, keys) {
  const cm = companyModules(cid), mods = catalogMods(), deps = D.all('SELECT module_key, depends_on FROM module_dependencies');
  const on = enabledSet(cid);
  const want = new Set([...keys, ...KEEP]), asked = new Set(keys);
  for (let grew = true; grew;) { grew = false; for (const d of deps) if (want.has(d.module_key) && !want.has(d.depends_on)) { want.add(d.depends_on); grew = true; } }
  const usable = k => cm.inPlan.has(k) && deps.filter(d => d.module_key === k).every(d => cm.inPlan.has(d.depends_on));
  const out = { enable: [], disable: [], keep: [], out_of_plan: [], dependencies: [] };
  for (const m of mods.filter(x => x.status === 'available' && !x.always_on)) {
    const item = { key: m.key, name: m.name };
    if (want.has(m.key)) {
      if (!usable(m.key)) out.out_of_plan.push(item);
      else if (on.has(m.key)) out.keep.push(item);
      else { out.enable.push(item); if (!asked.has(m.key) && !KEEP.includes(m.key)) out.dependencies.push(item); }
    } else if (on.has(m.key)) out.disable.push(item);
  }
  return out;
}
const setupOut = (s, withPreview) => {
  const modules = JSON.parse(s.modules_json || '[]'), labels = JSON.parse(s.labels_json || '{}');
  return { id: s.id, title: s.title, note: s.note, status: s.status, status_label: SSTATUS[s.status], diagnostic_id: s.diagnostic_id, diagnostic: s.diagnostic || null, modules, labels,
    sent_at: s.sent_at, applied_at: s.applied_at, applied_by_name: s.applied_by_name || null, reverted_at: s.reverted_at, can_revert: s.status === 'applied' && !!s.previous_json,
    author: s.author || null, created_at: s.created_at, updated_at: s.updated_at, preview: withPreview ? setupPreview(s.company_id, modules) : undefined };
};
const SETUP_SQL = 'SELECT s.*, u.name AS author, a.name AS applied_by_name, d.title AS diagnostic FROM cns_setups s LEFT JOIN users u ON u.id=s.created_by LEFT JOIN users a ON a.id=s.applied_by LEFT JOIN cns_diagnostics d ON d.id=s.diagnostic_id';
// Grava ativação/desativação e nomes no menu; dados dos módulos nunca são apagados
function writeModules(cid, uid, enable, disable) {
  const t = D.now(), up = `INSERT INTO company_modules (company_id, module_key, enabled, changed_at, changed_by) VALUES (?,?,?,?,?)
    ON CONFLICT(company_id, module_key) DO UPDATE SET enabled=excluded.enabled, changed_at=excluded.changed_at, changed_by=excluded.changed_by`;
  for (const k of enable) D.run(up, cid, k, 1, t, uid);
  for (const k of disable) D.run(up, cid, k, 0, t, uid);
}
function writeLabels(cid, labels) {
  for (const [k, v] of Object.entries(labels)) {
    if (v) D.run('INSERT INTO module_labels (company_id, module_key, label) VALUES (?,?,?) ON CONFLICT(company_id, module_key) DO UPDATE SET label=excluded.label', cid, k, v);
    else D.run('DELETE FROM module_labels WHERE company_id=? AND module_key=?', cid, k);
  }
}

function register(on) {
  // Registra a mesma rota para a empresa e para a equipe BOUT
  const R = (method, sub, fn, perm = 'consulting.view') => {
    on(method, '/consulting' + sub, (ctx, req, P) => fn(companyScope(ctx, perm), req, P));
    on(method, '/admin/consulting/c/:cid' + sub, (ctx, req, P) => fn(boutScope(ctx, P.cid), req, P));
  };

  R('GET', '/setup', S => {
    const co = D.get('SELECT id, name FROM companies WHERE id=?', S.cid);
    const setups = D.get(`SELECT count(*) n FROM cns_setups WHERE company_id=? AND archived_at IS NULL AND status=${S.bout ? "'draft'" : "'sent'"}`, S.cid).n;
    const unread = D.get('SELECT count(*) n FROM cns_messages WHERE company_id=? AND from_bout=? AND read_at IS NULL', S.cid, S.bout ? 0 : 1).n;
    return { today: today(), now: nowLocal(), company: co, quota: quota(S.cid), modes: MODES, meeting_statuses: MSTATUS, areas: AREAS, goal_statuses: GSTATUS, action_statuses: ASTATUS, kinds: KINDS, unread, setups,
      users: D.all("SELECT u.id, u.name FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.company_id=? AND m.status='active' ORDER BY u.name COLLATE NOCASE", S.cid),
      consultants: S.bout ? D.all('SELECT id, name FROM users WHERE is_platform_admin=1 ORDER BY name COLLATE NOCASE') : [],
      can: { manage: canManage(S), bout: S.bout, tasks: !S.bout && S.ctx.modules.active.has('tasks') && can(S.ctx, 'tasks.manage') } };
  });

  /* ----- agenda de consultoria ----- */
  R('GET', '/meetings', S => ({ rows: D.all(`${MEET_SQL} WHERE m.company_id=? ORDER BY m.status IN ('requested','scheduled') DESC, CASE WHEN m.status IN ('requested','scheduled') THEN COALESCE(m.starts_at,'9') END ASC, COALESCE(m.starts_at, m.created_at) DESC LIMIT 300`, S.cid).map(meetOut) }));
  R('GET', '/meetings/:id', (S, req, P) => meetOut(D.get(`${MEET_SQL} WHERE m.id=? AND m.company_id=?`, P.id, S.cid) || fail(404, 'Reunião não encontrada')));
  const readSchedule = b => {
    const o = { starts_at: localDT(b.starts_at), duration_min: int(b.duration_min, 'Duração', { min: 15, max: 480 }) || 60, location: V.str(b.location, { name: 'Endereço', max: 300 }), meeting_url: url(b.meeting_url, 'Link da reunião'), consultant_user_id: consultantOk(V.str(b.consultant_user_id, { max: 60 })) };
    if (!o.starts_at) fail(400, 'Informe a data e a hora');
    return o;
  };
  R('POST', '/meetings', async (S, req) => {
    needManage(S); const b = await readJson(req);
    const o = { mode: V.oneOf(b.mode, Object.keys(MODES), 'Formato'), topic: V.str(b.topic, { name: 'Assunto', required: true, max: 300 }), preferred: V.str(b.preferred, { name: 'Sugestão de datas', max: 500 }) };
    const id = D.uuid(), t = D.now();
    if (S.bout) {
      // Consultor agenda direto (pode passar do que o plano inclui; o aviso aparece na tela)
      const s = readSchedule(b); if (o.mode === 'in_person' && !s.location) fail(400, 'Informe o endereço da reunião presencial');
      D.run(`INSERT INTO cns_meetings (id, company_id, mode, status, topic, preferred, starts_at, duration_min, location, meeting_url, consultant_user_id, requested_by, created_at, updated_at)
        VALUES (?,?,?,'scheduled',?,?,?,?,?,?,?,?,?,?)`, id, S.cid, o.mode, o.topic, o.preferred, s.starts_at, s.duration_min, o.mode === 'in_person' ? s.location : null, o.mode === 'online' ? s.meeting_url : null, s.consultant_user_id || S.uid, S.uid, t, t);
      LOG(S, req, 'create', 'meeting', id, { status: 'scheduled', starts_at: s.starts_at });
      return { id };
    }
    const q = quota(S.cid);
    if (q.n !== null && q.used >= q.n) {
      const used = q.per === 'week' ? 'a desta semana já foi usada' : q.n > 1 ? 'elas já foram usadas neste mês' : 'ela já foi usada neste mês';
      fail(409, `Seu plano inclui ${q.label.toLowerCase()} e ${used}. Fale com o consultor em Mensagens para combinar uma reunião extra.`);
    }
    if (D.get("SELECT count(*) n FROM cns_meetings WHERE company_id=? AND status='requested'", S.cid).n >= 3) fail(409, 'Já existem 3 pedidos aguardando agendamento');
    D.run("INSERT INTO cns_meetings (id, company_id, mode, status, topic, preferred, requested_by, created_at, updated_at) VALUES (?,?,?,'requested',?,?,?,?,?)", id, S.cid, o.mode, o.topic, o.preferred, S.uid, t, t);
    LOG(S, req, 'request', 'meeting', id, { mode: o.mode });
    return { id };
  }, 'consulting.manage');
  R('PUT', '/meetings/:id/schedule', async (S, req, P) => {
    needBout(S); const m = row(S, 'cns_meetings', P.id, 'Reunião não encontrada');
    if (!['requested', 'scheduled'].includes(m.status)) fail(409, 'Esta reunião não pode mais ser agendada');
    const b = await readJson(req), s = readSchedule(b), mode = b.mode ? V.oneOf(b.mode, Object.keys(MODES), 'Formato') : m.mode;
    if (mode === 'in_person' && !s.location) fail(400, 'Informe o endereço da reunião presencial');
    D.run("UPDATE cns_meetings SET status='scheduled', mode=?, starts_at=?, duration_min=?, location=?, meeting_url=?, consultant_user_id=?, updated_at=? WHERE id=?",
      mode, s.starts_at, s.duration_min, mode === 'in_person' ? s.location : null, mode === 'online' ? s.meeting_url : null, s.consultant_user_id || m.consultant_user_id || S.uid, D.now(), m.id);
    LOG(S, req, m.status === 'scheduled' ? 'reschedule' : 'schedule', 'meeting', m.id, { starts_at: [m.starts_at, s.starts_at] });
    return { ok: true };
  });
  R('POST', '/meetings/:id/cancel', async (S, req, P) => {
    needManage(S); const m = row(S, 'cns_meetings', P.id, 'Reunião não encontrada');
    if (!['requested', 'scheduled'].includes(m.status)) fail(409, 'Esta reunião não pode ser cancelada');
    const reason = V.str((await readJson(req)).reason, { name: 'Motivo', max: 300 });
    D.run("UPDATE cns_meetings SET status='canceled', cancel_reason=?, canceled_by=?, canceled_at=?, updated_at=? WHERE id=?", reason, S.uid, D.now(), D.now(), m.id);
    // O consultor da reunião recebe o aviso no sino (na empresa principal dele)
    if (m.status === 'scheduled' && m.consultant_user_id && m.consultant_user_id !== S.uid) {
      const home = D.get("SELECT company_id FROM memberships WHERE user_id=? AND status='active' ORDER BY created_at LIMIT 1", m.consultant_user_id), co = D.get('SELECT name FROM companies WHERE id=?', S.cid);
      if (home) D.run('INSERT OR IGNORE INTO notifications (id, company_id, user_id, kind, title, body, link, dedupe_key, created_at) VALUES (?,?,?,?,?,?,?,?,?)', D.uuid(), home.company_id, m.consultant_user_id, 'agenda', 'Reunião cancelada pelo cliente · Consultoria',
        `${co ? co.name : ''}: ${m.topic} · ${m.starts_at.slice(8, 10)}/${m.starts_at.slice(5, 7)} às ${m.starts_at.slice(11, 16)}${reason ? ' · ' + reason : ''}`, '#/minha-agenda', 'agdx:' + m.id, D.now());
    }
    LOG(S, req, 'cancel', 'meeting', m.id, { reason });
    return { ok: true };
  }, 'consulting.manage');
  R('POST', '/meetings/:id/finish', async (S, req, P) => {
    needBout(S); const m = row(S, 'cns_meetings', P.id, 'Reunião não encontrada');
    if (m.status !== 'scheduled') fail(409, 'Só reuniões agendadas podem ser concluídas');
    if (m.starts_at > nowLocal()) fail(400, 'A reunião ainda não aconteceu');
    const b = await readJson(req), st = V.oneOf(b.status, ['done', 'no_show'], 'Resultado'), minutes = st === 'done' ? V.str(b.minutes, { name: 'Ata', max: 20000 }) : null;
    D.run('UPDATE cns_meetings SET status=?, minutes=?, minutes_at=?, updated_at=? WHERE id=?', st, minutes, minutes ? D.now() : null, D.now(), m.id);
    LOG(S, req, st === 'done' ? 'finish' : 'no_show', 'meeting', m.id);
    return { ok: true };
  });
  R('PUT', '/meetings/:id/minutes', async (S, req, P) => {
    needBout(S); const m = row(S, 'cns_meetings', P.id, 'Reunião não encontrada');
    if (m.status !== 'done') fail(409, 'A ata é registrada em reuniões realizadas');
    const minutes = V.str((await readJson(req)).minutes, { name: 'Ata', required: true, max: 20000 });
    D.run('UPDATE cns_meetings SET minutes=?, minutes_at=?, updated_at=? WHERE id=?', minutes, D.now(), D.now(), m.id);
    LOG(S, req, m.minutes ? 'update_minutes' : 'minutes', 'meeting', m.id);
    return { ok: true };
  });

  /* ----- diagnóstico empresarial (feito pelo consultor; a empresa vê os publicados) ----- */
  R('GET', '/diagnostics', S => ({ rows: D.all(`SELECT d.*, u.name AS author FROM cns_diagnostics d LEFT JOIN users u ON u.id=d.created_by WHERE d.company_id=? AND d.archived_at IS NULL ${S.bout ? '' : "AND d.status='published'"} ORDER BY COALESCE(d.published_at, d.created_at) DESC`, S.cid).map(diagOut) }));
  const readDiag = b => {
    const scores = {}, src = b.scores && typeof b.scores === 'object' ? b.scores : {};
    for (const k of Object.keys(src)) {
      if (!AREAS[k]) fail(400, 'Área inválida'); const s = src[k] || {};
      const score = int(s.score, `Nota de ${AREAS[k]}`, { min: 0, max: 10 }), note = V.str(s.note, { name: `Comentário de ${AREAS[k]}`, max: 1000 });
      if (score !== null || note) scores[k] = { score, note };
    }
    return { title: V.str(b.title, { name: 'Título', required: true, max: 120 }), scores_json: JSON.stringify(scores), summary: V.str(b.summary, { name: 'Resumo', max: 8000 }),
      strengths: V.str(b.strengths, { name: 'Forças', max: 4000 }), weaknesses: V.str(b.weaknesses, { name: 'Fraquezas', max: 4000 }), opportunities: V.str(b.opportunities, { name: 'Oportunidades', max: 4000 }),
      threats: V.str(b.threats, { name: 'Ameaças', max: 4000 }), recommendations: V.str(b.recommendations, { name: 'Recomendações', max: 8000 }) };
  };
  R('POST', '/diagnostics', async (S, req) => {
    needBout(S); const o = readDiag(await readJson(req)), id = D.uuid(), t = D.now(), cols = Object.keys(o);
    D.run(`INSERT INTO cns_diagnostics (id, company_id, ${cols.join(',')}, created_by, created_at, updated_at) VALUES (?,?,${cols.map(() => '?').join(',')},?,?,?)`, id, S.cid, ...cols.map(k => o[k]), S.uid, t, t);
    LOG(S, req, 'create', 'diagnostic', id, { title: o.title }); return { id };
  });
  R('PUT', '/diagnostics/:id', async (S, req, P) => {
    needBout(S); const d = row(S, 'cns_diagnostics', P.id, 'Diagnóstico não encontrado'), b = await readJson(req);
    if (b.archive) { D.run('UPDATE cns_diagnostics SET archived_at=?, updated_at=? WHERE id=?', D.now(), D.now(), d.id); LOG(S, req, 'archive', 'diagnostic', d.id); return { ok: true }; }
    if (d.status === 'published') fail(409, 'Diagnóstico publicado não muda. Crie um novo diagnóstico.');
    const o = readDiag(b), cols = Object.keys(o);
    D.run(`UPDATE cns_diagnostics SET ${cols.map(c => c + '=?').join(',')}, updated_at=? WHERE id=?`, ...cols.map(k => o[k]), D.now(), d.id);
    LOG(S, req, 'update', 'diagnostic', d.id); return { ok: true };
  });
  R('POST', '/diagnostics/:id/publish', (S, req, P) => {
    needBout(S); const d = row(S, 'cns_diagnostics', P.id, 'Diagnóstico não encontrado');
    if (d.status === 'published') fail(409, 'Já publicado'); if (d.archived_at) fail(409, 'Diagnóstico arquivado');
    D.run("UPDATE cns_diagnostics SET status='published', published_at=?, updated_at=? WHERE id=?", D.now(), D.now(), d.id);
    LOG(S, req, 'publish', 'diagnostic', d.id); return { ok: true };
  });

  /* ----- planejamento estratégico ----- */
  const readPlan = b => {
    const o = { title: V.str(b.title, { name: 'Título', required: true, max: 120 }), period_start: V.date(b.period_start, 'Início'), period_end: V.date(b.period_end, 'Fim'),
      mission: V.str(b.mission, { name: 'Missão', max: 2000 }), vision: V.str(b.vision, { name: 'Visão', max: 2000 }), values_text: V.str(b.values_text, { name: 'Valores', max: 2000 }), priorities: V.str(b.priorities, { name: 'Prioridades', max: 6000 }) };
    if (!o.period_start || !o.period_end) fail(400, 'Informe o período'); if (o.period_end < o.period_start) fail(400, 'O fim precisa ser depois do início');
    return o;
  };
  R('GET', '/plans', S => ({ rows: D.all('SELECT * FROM cns_plans WHERE company_id=? AND archived_at IS NULL ORDER BY period_start DESC', S.cid) }));
  R('POST', '/plans', async (S, req) => {
    needManage(S); const o = readPlan(await readJson(req)), id = D.uuid(), t = D.now(), cols = Object.keys(o);
    D.run(`INSERT INTO cns_plans (id, company_id, ${cols.join(',')}, created_by, created_at, updated_at) VALUES (?,?,${cols.map(() => '?').join(',')},?,?,?)`, id, S.cid, ...cols.map(k => o[k]), S.uid, t, t);
    LOG(S, req, 'create', 'plan', id, { title: o.title }); return { id };
  }, 'consulting.manage');
  R('PUT', '/plans/:id', async (S, req, P) => {
    needManage(S); const p = row(S, 'cns_plans', P.id, 'Planejamento não encontrado'), b = await readJson(req);
    if (b.archive) { D.run('UPDATE cns_plans SET archived_at=?, updated_at=? WHERE id=?', D.now(), D.now(), p.id); LOG(S, req, 'archive', 'plan', p.id); return { ok: true }; }
    const o = readPlan(b), cols = Object.keys(o);
    D.run(`UPDATE cns_plans SET ${cols.map(c => c + '=?').join(',')}, updated_at=? WHERE id=?`, ...cols.map(k => o[k]), D.now(), p.id);
    LOG(S, req, 'update', 'plan', p.id); return { ok: true };
  }, 'consulting.manage');

  /* ----- metas ----- */
  R('GET', '/goals', S => ({ rows: D.all('SELECT g.*, u.name AS owner, p.title AS plan FROM cns_goals g LEFT JOIN users u ON u.id=g.owner_user_id LEFT JOIN cns_plans p ON p.id=g.plan_id WHERE g.company_id=? AND g.archived_at IS NULL ORDER BY g.status=\'open\' DESC, g.due_date IS NULL, g.due_date', S.cid).map(goalOut) }));
  const readGoal = (S, b) => {
    const plan = V.str(b.plan_id, { max: 60 }); if (plan) row(S, 'cns_plans', plan, 'Planejamento não encontrado');
    return { plan_id: plan, title: V.str(b.title, { name: 'Meta', required: true, max: 160 }), area: V.oneOf(b.area, Object.keys(AREAS), 'Área', 'management'), indicator: V.str(b.indicator, { name: 'Indicador', max: 120 }),
      baseline: real(b.baseline, 'Valor inicial'), target: real(b.target, 'Valor da meta'), current: real(b.current, 'Valor atual'), due_date: V.date(b.due_date, 'Prazo'),
      status: V.oneOf(b.status, Object.keys(GSTATUS), 'Situação', 'open'), owner_user_id: memberOk(S, V.str(b.owner_user_id, { max: 60 })) };
  };
  R('POST', '/goals', async (S, req) => {
    needManage(S); const o = readGoal(S, await readJson(req)), id = D.uuid(), t = D.now(), cols = Object.keys(o);
    D.run(`INSERT INTO cns_goals (id, company_id, ${cols.join(',')}, created_by, created_at, updated_at) VALUES (?,?,${cols.map(() => '?').join(',')},?,?,?)`, id, S.cid, ...cols.map(k => o[k]), S.uid, t, t);
    LOG(S, req, 'create', 'goal', id, { title: o.title }); return { id };
  }, 'consulting.manage');
  R('PUT', '/goals/:id', async (S, req, P) => {
    needManage(S); const g = row(S, 'cns_goals', P.id, 'Meta não encontrada'), b = await readJson(req);
    if (b.archive) { D.run('UPDATE cns_goals SET archived_at=?, updated_at=? WHERE id=?', D.now(), D.now(), g.id); LOG(S, req, 'archive', 'goal', g.id); return { ok: true }; }
    const o = readGoal(S, b), cols = Object.keys(o);
    D.run(`UPDATE cns_goals SET ${cols.map(c => c + '=?').join(',')}, updated_at=? WHERE id=?`, ...cols.map(k => o[k]), D.now(), g.id);
    LOG(S, req, 'update', 'goal', g.id, g.status !== o.status ? { status: [g.status, o.status] } : g.current !== o.current ? { current: [g.current, o.current] } : null); return { ok: true };
  }, 'consulting.manage');

  /* ----- planos de ação (5W2H) ----- */
  R('GET', '/actions', S => ({ rows: D.all(`SELECT a.*, u.name AS owner, g.title AS goal, t.status AS task_status FROM cns_actions a LEFT JOIN users u ON u.id=a.owner_user_id LEFT JOIN cns_goals g ON g.id=a.goal_id
    LEFT JOIN tasks t ON t.id=a.task_id WHERE a.company_id=? AND a.archived_at IS NULL ORDER BY a.status IN ('done','canceled'), a.due_date IS NULL, a.due_date, a.created_at`, S.cid).map(actOut) }));
  const readAction = (S, b) => {
    const goal = V.str(b.goal_id, { max: 60 }), meet = V.str(b.meeting_id, { max: 60 });
    if (goal) row(S, 'cns_goals', goal, 'Meta não encontrada'); if (meet) row(S, 'cns_meetings', meet, 'Reunião não encontrada');
    return { goal_id: goal, meeting_id: meet, title: V.str(b.title, { name: 'Ação', required: true, max: 200 }), why: V.str(b.why, { name: 'Por quê', max: 2000 }), how: V.str(b.how, { name: 'Como', max: 4000 }),
      owner_user_id: memberOk(S, V.str(b.owner_user_id, { max: 60 })), due_date: V.date(b.due_date, 'Prazo'), cost_cents: int(b.cost_cents, 'Custo') };
  };
  R('POST', '/actions', async (S, req) => {
    needManage(S); const o = readAction(S, await readJson(req)), id = D.uuid(), t = D.now(), cols = Object.keys(o);
    D.run(`INSERT INTO cns_actions (id, company_id, ${cols.join(',')}, created_by, created_at, updated_at) VALUES (?,?,${cols.map(() => '?').join(',')},?,?,?)`, id, S.cid, ...cols.map(k => o[k]), S.uid, t, t);
    LOG(S, req, 'create', 'action', id, { title: o.title }); return { id };
  }, 'consulting.manage');
  R('PUT', '/actions/:id', async (S, req, P) => {
    needManage(S); const a = row(S, 'cns_actions', P.id, 'Ação não encontrada'), b = await readJson(req);
    if (b.archive) { D.run('UPDATE cns_actions SET archived_at=?, updated_at=? WHERE id=?', D.now(), D.now(), a.id); LOG(S, req, 'archive', 'action', a.id); return { ok: true }; }
    if (b.status !== undefined && Object.keys(b).length === 1) {
      const st = V.oneOf(b.status, Object.keys(ASTATUS), 'Situação');
      D.run('UPDATE cns_actions SET status=?, done_at=?, updated_at=? WHERE id=?', st, st === 'done' ? (a.done_at || D.now()) : null, D.now(), a.id);
      LOG(S, req, 'status', 'action', a.id, { status: [a.status, st] }); return { ok: true };
    }
    const o = readAction(S, b), cols = Object.keys(o);
    D.run(`UPDATE cns_actions SET ${cols.map(c => c + '=?').join(',')}, updated_at=? WHERE id=?`, ...cols.map(k => o[k]), D.now(), a.id);
    LOG(S, req, 'update', 'action', a.id); return { ok: true };
  }, 'consulting.manage');
  // Vira tarefa no módulo Tarefas da empresa (só pela própria empresa)
  on('POST', '/consulting/actions/:id/task', (ctx, req, P) => {
    const S = companyScope(ctx, 'consulting.manage'); need(ctx, 'tasks.manage');
    const a = row(S, 'cns_actions', P.id, 'Ação não encontrada');
    if (a.task_id && D.get('SELECT 1 FROM tasks WHERE id=? AND company_id=? AND archived_at IS NULL', a.task_id, S.cid)) fail(409, 'Esta ação já virou tarefa');
    if (['done', 'canceled'].includes(a.status)) fail(409, 'Ação encerrada');
    const id = D.uuid(), t = D.now(), desc = [a.why && `Por quê: ${a.why}`, a.how && `Como: ${a.how}`, 'Plano de ação da consultoria BOUT'].filter(Boolean).join('\n\n').slice(0, 4000);
    D.tx(() => {
      D.run("INSERT INTO tasks (id, company_id, title, description, status, priority, due_date, assignee_user_id, created_by, created_at, updated_at) VALUES (?,?,?,?,'open','medium',?,?,?,?,?)", id, S.cid, a.title, desc, a.due_date, a.owner_user_id, S.uid, t, t);
      D.run("UPDATE cns_actions SET task_id=?, status=CASE WHEN status='todo' THEN 'doing' ELSE status END, updated_at=? WHERE id=?", id, t, a.id);
      audit.log({ companyId: S.cid, userId: S.uid, action: 'create', entity: 'task', entityId: id, ip: ipOf(req), changes: { from: 'consulting_action' } });
      LOG(S, req, 'task', 'action', a.id, { task_id: id });
    });
    return { task_id: id };
  });

  /* ----- entregas dos consultores ----- */
  R('GET', '/deliverables', S => ({ rows: D.all('SELECT d.*, u.name AS delivered_by_name, r.name AS received_by_name, m.topic AS meeting FROM cns_deliverables d LEFT JOIN users u ON u.id=d.delivered_by LEFT JOIN users r ON r.id=d.received_by LEFT JOIN cns_meetings m ON m.id=d.meeting_id WHERE d.company_id=? AND d.archived_at IS NULL ORDER BY d.created_at DESC', S.cid).map(d => ({ ...d, kind_label: KINDS[d.kind] })) }));
  const readDeliv = (S, b) => {
    const meet = V.str(b.meeting_id, { max: 60 }); if (meet) row(S, 'cns_meetings', meet, 'Reunião não encontrada');
    const o = { meeting_id: meet, title: V.str(b.title, { name: 'Título', required: true, max: 160 }), kind: V.oneOf(b.kind, Object.keys(KINDS), 'Tipo', 'report'), description: V.str(b.description, { name: 'Conteúdo', max: 20000 }), url: url(b.url) };
    if (!o.description && !o.url) fail(400, 'Escreva o conteúdo ou informe o link do arquivo');
    return o;
  };
  R('POST', '/deliverables', async (S, req) => {
    needBout(S); const o = readDeliv(S, await readJson(req)), id = D.uuid(), t = D.now(), cols = Object.keys(o);
    D.run(`INSERT INTO cns_deliverables (id, company_id, ${cols.join(',')}, delivered_by, created_at, updated_at) VALUES (?,?,${cols.map(() => '?').join(',')},?,?,?)`, id, S.cid, ...cols.map(k => o[k]), S.uid, t, t);
    LOG(S, req, 'deliver', 'deliverable', id, { title: o.title }); return { id };
  });
  R('PUT', '/deliverables/:id', async (S, req, P) => {
    needBout(S); const d = row(S, 'cns_deliverables', P.id, 'Entrega não encontrada'), b = await readJson(req);
    if (b.archive) { D.run('UPDATE cns_deliverables SET archived_at=?, updated_at=? WHERE id=?', D.now(), D.now(), d.id); LOG(S, req, 'archive', 'deliverable', d.id); return { ok: true }; }
    const o = readDeliv(S, b), cols = Object.keys(o);
    D.run(`UPDATE cns_deliverables SET ${cols.map(c => c + '=?').join(',')}, updated_at=? WHERE id=?`, ...cols.map(k => o[k]), D.now(), d.id);
    LOG(S, req, 'update', 'deliverable', d.id); return { ok: true };
  });
  on('POST', '/consulting/deliverables/:id/received', (ctx, req, P) => {
    const S = companyScope(ctx, 'consulting.view'), d = row(S, 'cns_deliverables', P.id, 'Entrega não encontrada');
    if (d.received_at) return { ok: true };
    D.run('UPDATE cns_deliverables SET received_at=?, received_by=?, updated_at=? WHERE id=?', D.now(), S.uid, D.now(), d.id);
    LOG(S, req, 'received', 'deliverable', d.id); return { ok: true };
  });

  /* ----- mensagens com os consultores ----- */
  R('GET', '/messages', S => {
    D.run('UPDATE cns_messages SET read_at=? WHERE company_id=? AND from_bout=? AND read_at IS NULL', D.now(), S.cid, S.bout ? 0 : 1);
    return { rows: D.all('SELECT m.id, m.from_bout, m.body, m.read_at, m.created_at, u.name AS author FROM cns_messages m LEFT JOIN users u ON u.id=m.author_user_id WHERE m.company_id=? ORDER BY m.created_at DESC LIMIT 200', S.cid).reverse() };
  });
  R('POST', '/messages', async (S, req) => {
    needManage(S); const body = V.str((await readJson(req)).body, { name: 'Mensagem', required: true, max: 4000 }), id = D.uuid();
    D.run('INSERT INTO cns_messages (id, company_id, from_bout, author_user_id, body, created_at) VALUES (?,?,?,?,?,?)', id, S.cid, S.bout ? 1 : 0, S.uid, body, D.now());
    LOG(S, req, 'send', 'message', id); return { id };
  }, 'consulting.manage');

  /* ----- configuração do app recomendada pela consultoria ----- */
  // A empresa vê as recomendações enviadas; rascunhos só o consultor. Aplicar: dono/admin (modules.manage) ou o consultor BOUT.
  R('GET', '/setups', S => {
    const cm = companyModules(S.cid), on = enabledSet(S.cid), labels = labelMap(S.cid);
    const plans = D.all('SELECT pm.module_key, p.name FROM plan_modules pm JOIN plans p ON p.id=pm.plan_id ORDER BY p.sort');
    return { rows: D.all(`${SETUP_SQL} WHERE s.company_id=? AND s.archived_at IS NULL ${S.bout ? '' : "AND s.status<>'draft'"} ORDER BY s.created_at DESC`, S.cid).map(s => setupOut(s, true)),
      catalog: catalogMods().filter(m => m.status === 'available').map(m => ({ key: m.key, name: m.name, icon: m.icon, category: m.category, always_on: !!m.always_on, keep: KEEP.includes(m.key),
        in_plan: cm.inPlan.has(m.key), active: !!m.always_on || on.has(m.key), label: labels[m.key] || null, min_plan: (plans.find(p => p.module_key === m.key) || {}).name || null })),
      diagnostics: D.all("SELECT id, title FROM cns_diagnostics WHERE company_id=? AND archived_at IS NULL AND status='published' ORDER BY published_at DESC", S.cid),
      can: { apply: S.bout || can(S.ctx, 'modules.manage'), edit: S.bout } };
  });
  const readSetup = (S, b) => {
    const mods = catalogMods(), ok = new Set(mods.filter(m => m.status === 'available' && !m.always_on).map(m => m.key));
    const list = Array.isArray(b.modules) ? [...new Set(b.modules)] : [];
    for (const k of list) if (typeof k !== 'string' || !ok.has(k)) fail(400, 'Módulo inválido na configuração');
    const labels = {}, src = b.labels && typeof b.labels === 'object' && !Array.isArray(b.labels) ? b.labels : {};
    for (const [k, v] of Object.entries(src)) { if (!mods.some(m => m.key === k)) fail(400, 'Módulo inválido nos nomes do menu'); const s = V.str(v, { name: 'Nome no menu', max: 40 }); if (s) labels[k] = s; }
    const diag = V.str(b.diagnostic_id, { max: 60 }); if (diag) row(S, 'cns_diagnostics', diag, 'Diagnóstico não encontrado');
    return { diagnostic_id: diag, title: V.str(b.title, { name: 'Título', required: true, max: 120 }), modules_json: JSON.stringify(list), labels_json: JSON.stringify(labels), note: V.str(b.note, { name: 'Observações', max: 4000 }) };
  };
  R('POST', '/setups', async (S, req) => {
    needBout(S); const o = readSetup(S, await readJson(req)), id = D.uuid(), t = D.now(), cols = Object.keys(o);
    D.run(`INSERT INTO cns_setups (id, company_id, ${cols.join(',')}, created_by, created_at, updated_at) VALUES (?,?,${cols.map(() => '?').join(',')},?,?,?)`, id, S.cid, ...cols.map(k => o[k]), S.uid, t, t);
    LOG(S, req, 'create', 'setup', id, { title: o.title }); return { id };
  });
  R('PUT', '/setups/:id', async (S, req, P) => {
    needBout(S); const s = row(S, 'cns_setups', P.id, 'Configuração não encontrada'), b = await readJson(req);
    if (b.archive) { D.run('UPDATE cns_setups SET archived_at=?, updated_at=? WHERE id=?', D.now(), D.now(), s.id); LOG(S, req, 'archive', 'setup', s.id); return { ok: true }; }
    if (s.archived_at) fail(409, 'Configuração arquivada');
    if (s.status === 'applied') fail(409, 'Configuração já aplicada não muda. Crie uma nova recomendação.');
    const o = readSetup(S, b), cols = Object.keys(o);
    D.run(`UPDATE cns_setups SET ${cols.map(c => c + '=?').join(',')}, updated_at=? WHERE id=?`, ...cols.map(k => o[k]), D.now(), s.id);
    LOG(S, req, 'update', 'setup', s.id); return { ok: true };
  });
  R('POST', '/setups/:id/send', (S, req, P) => {
    needBout(S); const s = row(S, 'cns_setups', P.id, 'Configuração não encontrada');
    if (s.archived_at) fail(409, 'Configuração arquivada'); if (s.status !== 'draft') fail(409, 'Já enviada');
    D.run("UPDATE cns_setups SET status='sent', sent_at=?, updated_at=? WHERE id=?", D.now(), D.now(), s.id);
    LOG(S, req, 'send_setup', 'setup', s.id); return { ok: true };
  });
  R('POST', '/setups/:id/apply', (S, req, P) => {
    if (!S.bout) need(S.ctx, 'modules.manage');
    const s = row(S, 'cns_setups', P.id, 'Configuração não encontrada');
    if (s.archived_at) fail(409, 'Configuração arquivada'); if (!S.bout && s.status === 'draft') fail(404, 'Configuração não encontrada');
    const pv = setupPreview(S.cid, JSON.parse(s.modules_json || '[]')), labels = JSON.parse(s.labels_json || '{}');
    const before = { modules: [...enabledSet(S.cid)], labels: labelMap(S.cid) };
    const prevLabels = Object.fromEntries(Object.keys(labels).map(k => [k, before.labels[k] || null]));
    D.tx(() => {
      const t = D.now();
      writeModules(S.cid, S.uid, pv.enable.map(m => m.key), pv.disable.map(m => m.key));
      writeLabels(S.cid, labels);
      D.run("UPDATE cns_setups SET status='applied', sent_at=COALESCE(sent_at, ?), applied_at=?, applied_by=?, reverted_at=NULL, previous_json=?, updated_at=? WHERE id=?",
        t, t, S.uid, JSON.stringify({ modules: before.modules, labels: prevLabels }), t, s.id);
      const changes = { enabled: pv.enable.map(m => m.key), disabled: pv.disable.map(m => m.key), out_of_plan: pv.out_of_plan.map(m => m.key) };
      LOG(S, req, 'apply', 'setup', s.id, { title: s.title, ...changes });
      audit.log({ companyId: S.cid, userId: S.uid, action: 'apply_setup', entity: 'module', entityId: s.id, changes: { ...changes, by_bout: S.bout || undefined }, ip: ipOf(req) });
    });
    return { ok: true, enabled: pv.enable, disabled: pv.disable, out_of_plan: pv.out_of_plan };
  });
  R('POST', '/setups/:id/revert', (S, req, P) => {
    if (!S.bout) need(S.ctx, 'modules.manage');
    const s = row(S, 'cns_setups', P.id, 'Configuração não encontrada');
    if (s.status !== 'applied' || !s.previous_json) fail(409, 'Não há configuração anterior para voltar');
    const prev = JSON.parse(s.previous_json), was = new Set(prev.modules || []), cm = companyModules(S.cid), on = enabledSet(S.cid);
    const toggle = catalogMods().filter(m => m.status === 'available' && !m.always_on).map(m => m.key);
    const enable = toggle.filter(k => was.has(k) && !on.has(k) && cm.inPlan.has(k)), disable = toggle.filter(k => !was.has(k) && on.has(k) && !KEEP.includes(k));
    D.tx(() => {
      const t = D.now();
      writeModules(S.cid, S.uid, enable, disable);
      writeLabels(S.cid, prev.labels || {});
      D.run("UPDATE cns_setups SET status='sent', reverted_at=?, previous_json=NULL, updated_at=? WHERE id=?", t, t, s.id);
      LOG(S, req, 'revert', 'setup', s.id, { title: s.title, enabled: enable, disabled: disable });
      audit.log({ companyId: S.cid, userId: S.uid, action: 'revert_setup', entity: 'module', entityId: s.id, changes: { enabled: enable, disabled: disable, by_bout: S.bout || undefined }, ip: ipOf(req) });
    });
    return { ok: true, enabled: enable, disabled: disable };
  });

  /* ----- relatório e histórico ----- */
  R('GET', '/report', (S, req) => {
    const q = qs(req), to = V.date(q.get('to'), 'Fim') || today(), from = V.date(q.get('from'), 'Início') || to.slice(0, 8) + '01';
    if (to < from) fail(400, 'Período inválido');
    return { company: D.get('SELECT name FROM companies WHERE id=?', S.cid).name, quota: quota(S.cid), areas: AREAS, ...report(S.cid, from, to) };
  });
  R('GET', '/history', S => ({ rows: D.all(`SELECT a.action, a.entity, a.entity_id, a.changes_json, a.created_at, u.name AS user, u.is_platform_admin AS bout FROM audit_logs a LEFT JOIN users u ON u.id=a.user_id
    WHERE a.company_id=? AND a.entity LIKE 'consulting_%' ORDER BY a.id DESC LIMIT 200`, S.cid).map(h => {
      let title = null; try { const c = JSON.parse(h.changes_json || '{}'); title = c.title || null; } catch { /* sem detalhes */ }
      const tb = { consulting_meeting: ['cns_meetings', 'topic'], consulting_diagnostic: ['cns_diagnostics', 'title'], consulting_plan: ['cns_plans', 'title'], consulting_goal: ['cns_goals', 'title'], consulting_action: ['cns_actions', 'title'], consulting_deliverable: ['cns_deliverables', 'title'], consulting_setup: ['cns_setups', 'title'] }[h.entity];
      if (!title && tb) { const r = D.get(`SELECT ${tb[1]} AS t FROM ${tb[0]} WHERE id=?`, h.entity_id); title = r && r.t; }
      return { action: h.action, entity: h.entity.replace('consulting_', ''), title, user: h.user, bout: !!h.bout, created_at: h.created_at };
    }) }));

  /* ----- painel da equipe BOUT: empresas atendidas e agenda dos consultores ----- */
  on('GET', '/admin/consulting/overview', ctx => {
    if (!ctx.user.is_platform_admin) fail(403, 'Área exclusiva da equipe BOUT');
    const companies = D.all("SELECT c.id, c.name, p.name AS plan FROM companies c JOIN subscriptions s ON s.company_id=c.id JOIN plans p ON p.id=s.plan_id JOIN plan_modules pm ON pm.plan_id=s.plan_id AND pm.module_key='consulting' WHERE c.archived_at IS NULL ORDER BY c.name COLLATE NOCASE")
      .map(c => ({ ...c, quota: quota(c.id),
        requested: D.get("SELECT count(*) n FROM cns_meetings WHERE company_id=? AND status='requested'", c.id).n,
        unread: D.get('SELECT count(*) n FROM cns_messages WHERE company_id=? AND from_bout=0 AND read_at IS NULL', c.id).n,
        next: (D.get("SELECT starts_at FROM cns_meetings WHERE company_id=? AND status='scheduled' AND starts_at >= ? ORDER BY starts_at LIMIT 1", c.id, nowLocal().slice(0, 10)) || {}).starts_at || null,
        last_done: (D.get("SELECT max(starts_at) v FROM cns_meetings WHERE company_id=? AND status='done'", c.id) || {}).v || null,
        actions_late: D.get("SELECT count(*) n FROM cns_actions WHERE company_id=? AND archived_at IS NULL AND status IN ('todo','doing') AND due_date < ?", c.id, today()).n }));
    const ids = new Set(companies.map(c => c.id));
    const agenda = D.all(`SELECT m.id, m.company_id, co.name AS company, m.mode, m.status, m.topic, m.preferred, m.starts_at, m.duration_min, m.location, m.meeting_url, u.name AS consultant, m.created_at
      FROM cns_meetings m JOIN companies co ON co.id=m.company_id LEFT JOIN users u ON u.id=m.consultant_user_id
      WHERE m.status='requested' OR (m.status='scheduled' AND m.starts_at >= ?) ORDER BY m.status='requested' DESC, m.starts_at, m.created_at LIMIT 300`, addDays(today(), -7) + 'T00:00')
      .filter(m => ids.has(m.company_id)).map(m => ({ ...m, mode_label: MODES[m.mode], status_label: MSTATUS[m.status], late: m.status === 'scheduled' && m.starts_at < nowLocal() }));
    return { now: nowLocal(), companies, agenda };
  });
}

// Card do Início da empresa: a consultoria é conduzida pela BOUT (painel BOUT); a empresa vê aqui as prioridades
// (planos de ação) que o consultor definiu e só segue, marcando o andamento.
function summary(ctx) {
  const cid = ctx.company.id;
  const priorities = D.all(`SELECT a.id, a.title, a.why, a.how, a.due_date, a.status, u.name AS owner FROM cns_actions a LEFT JOIN users u ON u.id=a.owner_user_id
    WHERE a.company_id=? AND a.archived_at IS NULL AND a.status IN ('todo','doing') ORDER BY a.due_date IS NULL, a.due_date, a.created_at LIMIT 10`, cid).map(actOut);
  const next = D.get("SELECT id, mode, topic, starts_at, meeting_url, location FROM cns_meetings WHERE company_id=? AND status='scheduled' AND starts_at >= ? ORDER BY starts_at LIMIT 1", cid, nowLocal().slice(0, 10) + 'T00:00');
  return { priorities, done_week: D.get("SELECT count(*) n FROM cns_actions WHERE company_id=? AND archived_at IS NULL AND status='done' AND done_at >= ?", cid, new Date(Date.now() - 7 * 864e5).toISOString()).n,
    next: next ? { ...next, mode_label: MODES[next.mode] } : null, quota: quota(cid),
    requested: D.get("SELECT count(*) n FROM cns_meetings WHERE company_id=? AND status='requested'", cid).n,
    unread: D.get('SELECT count(*) n FROM cns_messages WHERE company_id=? AND from_bout=1 AND read_at IS NULL', cid).n,
    new_deliverables: D.get('SELECT count(*) n FROM cns_deliverables WHERE company_id=? AND archived_at IS NULL AND received_at IS NULL', cid).n,
    setup_pending: D.get("SELECT count(*) n FROM cns_setups WHERE company_id=? AND archived_at IS NULL AND status='sent'", cid).n,
    actions_open: D.get("SELECT count(*) n FROM cns_actions WHERE company_id=? AND archived_at IS NULL AND status IN ('todo','doing')", cid).n,
    actions_late: D.get("SELECT count(*) n FROM cns_actions WHERE company_id=? AND archived_at IS NULL AND status IN ('todo','doing') AND due_date < ?", cid, today()).n };
}

module.exports = { register, summary, report, quota, today, MODES, MSTATUS, AREAS };
