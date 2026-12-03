'use strict';
// BOUT Automations: gatilhos (sobre dados reais dos módulos ativos) → ação (criar tarefa ou avisar no sino).
// Prevenção de duplicidade: cada assunto gera uma execução por regra e chave (UNIQUE rule_id+dedupe_key).
// Erros ficam registrados e podem ser reprocessados manualmente (até 5 tentativas). Roda a cada hora (jobs.js)
// e no botão "Executar agora". Integrações automáticas que já existem nos módulos (venda baixa estoque, pagamento
// confirmado atualiza o financeiro) aparecem como informação, sem regra duplicada.
const D = require('./db');
const { fail, readJson, ipOf, V } = require('./http');
const { can, need, companyModules } = require('./access');
const audit = require('./audit');

const TZ = -3 * 36e5;
const today = () => new Date(Date.now() + TZ).toISOString().slice(0, 10);
const nowLocal = () => new Date(Date.now() + TZ).toISOString().slice(0, 16);
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const br = d => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : '');
const brl = c => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const week = d => { const t = new Date(d + 'T00:00:00Z'), w = (t.getUTCDay() + 6) % 7; return addDays(d, -w); };
const notify = (cid, uid, n) => D.run('INSERT OR IGNORE INTO notifications (id, company_id, user_id, kind, title, body, link, dedupe_key, created_at) VALUES (?,?,?,?,?,?,?,?,?)', D.uuid(), cid, uid, 'automation', n.title, n.body || null, n.link || null, n.dedupe || null, D.now());

// Gatilhos: módulo exigido, parâmetro numérico (rótulo, padrão, limites), ação sugerida e varredura.
// scan(cid, p, since) → [{ key, subject, link, owner }]; "since" evita disparar para o que já existia antes da regra.
const TRIGGERS = {
  crm_new_lead: { module: 'crm', name: 'Novo lead no CRM', hint: 'Quando entrar um negócio novo, cria tarefa de primeiro contato para o vendedor.', action: 'task', title: 'Fazer primeiro contato: {assunto}',
    scan: (cid, p, since) => D.all("SELECT id, title, owner_user_id FROM crm_deals WHERE company_id=? AND archived_at IS NULL AND status='open' AND created_at >= ? ORDER BY created_at LIMIT 200", cid, since)
      .map(d => ({ key: d.id, subject: d.title, link: '#/crm', owner: d.owner_user_id })) },
  crm_followup_late: { module: 'crm', name: 'Follow-up vencido', hint: 'Avisa o vendedor quando a data de follow-up de um negócio aberto passou.', action: 'notify', title: 'Follow-up vencido: {assunto}',
    scan: cid => D.all("SELECT id, title, owner_user_id, next_followup FROM crm_deals WHERE company_id=? AND archived_at IS NULL AND status='open' AND next_followup IS NOT NULL AND next_followup < ? LIMIT 200", cid, today())
      .map(d => ({ key: d.id + ':' + d.next_followup, subject: `${d.title} (era ${br(d.next_followup)})`, link: '#/crm', owner: d.owner_user_id })) },
  stock_low: { module: 'stock', name: 'Estoque baixo', hint: 'Sugere compra quando o disponível fica abaixo do mínimo (uma vez por semana por produto).', action: 'task', title: 'Comprar: {assunto}',
    scan: cid => D.all(`SELECT p.id, p.name, p.sku, p.min_qty_m, COALESCE(sum(b.qty_m - b.reserved_m),0) av FROM stk_products p LEFT JOIN stk_balances b ON b.product_id=p.id WHERE p.company_id=? AND p.archived_at IS NULL AND p.min_qty_m > 0 GROUP BY p.id HAVING av < p.min_qty_m LIMIT 200`, cid)
      .map(x => ({ key: x.id + ':' + week(today()), subject: `${x.name} (${x.sku}) · disponível ${x.av / 1000}, mínimo ${x.min_qty_m / 1000}`, link: '#/estoque?aba=relatorios', owner: null })) },
  sch_upcoming: { module: 'schedule', name: 'Agendamento próximo', hint: 'Lembra o profissional antes do atendimento.', action: 'notify', title: 'Atendimento em breve: {assunto}', param: ['Horas antes', 24, 1, 168],
    scan: (cid, p) => { const n = nowLocal(), lim = new Date(Date.now() + TZ + p.n * 36e5).toISOString().slice(0, 16);
      return D.all("SELECT a.id, a.title, a.starts_at, r.user_id, c.name customer FROM sch_appointments a JOIN sch_resources r ON r.id=a.resource_id LEFT JOIN customers c ON c.id=a.customer_id WHERE a.company_id=? AND a.status IN ('scheduled','confirmed') AND a.starts_at BETWEEN ? AND ? LIMIT 200", cid, n, lim)
        .map(a => ({ key: a.id + ':' + a.starts_at, subject: `${a.title}${a.customer ? ' · ' + a.customer : ''} em ${br(a.starts_at)} às ${a.starts_at.slice(11, 16)}`, link: '#/agenda', owner: a.user_id })); } },
  hlt_package_end: { module: 'health', name: 'Pacote de sessões acabando', hint: 'Avisa quando um pacote ativo está com poucas sessões restantes.', action: 'notify', title: 'Pacote acabando: {assunto}', param: ['Sessões restantes (ou menos)', 1, 0, 50],
    scan: (cid, p) => D.all("SELECT k.id, k.name, k.total_sessions, k.used_sessions, c.name patient FROM hlt_packages k JOIN hlt_patients pt ON pt.id=k.patient_id LEFT JOIN customers c ON c.id=pt.customer_id WHERE k.company_id=? AND k.status='active' AND k.total_sessions - k.used_sessions <= ? LIMIT 200", cid, p.n)
      .map(k => ({ key: k.id + ':' + k.used_sessions, subject: `${k.patient || 'Paciente'} · ${k.name} (${k.total_sessions - k.used_sessions} restante(s))`, link: '#/saude', owner: null })) },
  doc_due: { module: 'documents', name: 'Contrato perto do vencimento', hint: 'Cria tarefa para renovar ou encerrar documentos com prazo chegando.', action: 'task', title: 'Renovar ou encerrar: {assunto}', param: ['Dias antes do prazo', 15, 1, 120],
    scan: (cid, p) => D.all("SELECT id, number, title, due_date, created_by FROM doc_documents WHERE company_id=? AND archived_at IS NULL AND status<>'canceled' AND due_date BETWEEN ? AND ? LIMIT 200", cid, today(), addDays(today(), p.n))
      .map(d => ({ key: d.id + ':' + d.due_date, subject: `nº ${d.number} · ${d.title} (prazo ${br(d.due_date)})`, link: '#/documentos?id=' + d.id, owner: d.created_by, due: d.due_date })) },
  fin_receivable_late: { module: 'finance', name: 'Recebimento atrasado', hint: 'Avisa quando uma conta a receber passou do vencimento sem ser recebida.', action: 'notify', title: 'Recebimento atrasado: {assunto}',
    scan: cid => D.all("SELECT e.id, e.description, e.amount_cents, e.due_date, c.name customer FROM fin_entries e LEFT JOIN customers c ON c.id=e.customer_id WHERE e.company_id=? AND e.kind='income' AND e.canceled_at IS NULL AND e.paid_date IS NULL AND e.due_date < ? LIMIT 200", cid, today())
      .map(e => ({ key: e.id, subject: `${e.customer ? e.customer + ' · ' : ''}${e.description} · ${brl(e.amount_cents)} (venceu ${br(e.due_date)})`, link: '#/financeiro?aba=receber', owner: null })) },
  fin_goal_reached: { module: 'finance', name: 'Meta de faturamento atingida', hint: 'Avisa quando a receita recebida no mês alcança a meta do Financeiro.', action: 'notify', title: 'Meta atingida: {assunto}',
    scan: cid => { const m = today().slice(0, 7), g = D.get('SELECT revenue_goal_cents v FROM fin_goals WHERE company_id=? AND month=?', cid, m); if (!g || !g.v) return [];
      const got = D.get("SELECT COALESCE(sum(amount_cents),0) v FROM fin_entries WHERE company_id=? AND kind='income' AND canceled_at IS NULL AND paid_date LIKE ?", cid, m + '%').v;
      return got >= g.v ? [{ key: m, subject: `${brl(got)} recebidos em ${m.slice(5)}/${m.slice(0, 4)} (meta ${brl(g.v)})`, link: '#/financeiro', owner: null }] : []; } },
};
const BUILTIN = ['Venda concluída no PDV, na barbearia ou no restaurante baixa o estoque (BOUT Stock)', 'Pagamento recebido baixa a conta no BOUT Finance e atualiza o saldo', 'Negócio ganho no CRM vira cliente e conta a receber', 'Agendamento realizado atualiza pacote de sessões (BOUT Health)'];

const managers = cid => D.all("SELECT m.user_id FROM memberships m JOIN roles r ON r.id=m.role_id WHERE m.company_id=? AND m.status='active' AND r.key IN ('owner','admin','manager')", cid).map(r => r.user_id);
const activeMember = (cid, uid) => !!uid && !!D.get("SELECT 1 FROM memberships WHERE company_id=? AND user_id=? AND status='active'", cid, uid);
function recipients(cid, rule, subj) {
  const a = JSON.parse(rule.action_json || '{}');
  if (a.to === 'user' && activeMember(cid, a.user_id)) return [a.user_id];
  if (a.to !== 'managers' && activeMember(cid, subj.owner)) return [subj.owner];
  return managers(cid);
}
function act(cid, rule, subj) {
  const T = TRIGGERS[rule.trigger_key], a = JSON.parse(rule.action_json || '{}'), title = (T.title.replace('{assunto}', subj.subject)).slice(0, 200), to = recipients(cid, rule, subj);
  if (!to.length) throw new Error('Ninguém para receber (defina um responsável na regra)');
  if (rule.action === 'task') {
    if (!companyModules(cid).active.has('tasks')) throw new Error('Módulo Tarefas desligado');
    const id = D.uuid(), t = D.now(), due = subj.due && subj.due >= today() ? subj.due : addDays(today(), a.days ?? 1);
    D.run("INSERT INTO tasks (id, company_id, title, description, status, priority, due_date, assignee_user_id, created_by, created_at, updated_at) VALUES (?,?,?,?,'open',?,?,?,NULL,?,?)",
      id, cid, title, `Criada pela automação "${rule.name}".`, ['low', 'medium', 'high', 'urgent'].includes(a.priority) ? a.priority : 'medium', due, to[0], t, t);
    notify(cid, to[0], { title: 'Nova tarefa automática', body: title, link: '#/tarefas' });
    return id;
  }
  for (const u of to) notify(cid, u, { title, body: `Automação: ${rule.name}`, link: subj.link });
  return null;
}
// Executa uma regra; cada assunto novo vira uma execução (sucesso ou erro), nunca duas vezes
function runRule(rule) {
  const cid = rule.company_id, T = TRIGGERS[rule.trigger_key], mods = companyModules(cid).active;
  if (!T || !mods.has('automations') || !mods.has(T.module)) return { created: 0, errors: 0, skipped: true };
  const p = JSON.parse(rule.params_json || '{}'); if (T.param) p.n = Number.isInteger(p.n) ? p.n : T.param[1];
  let created = 0, errors = 0;
  for (const s of T.scan(cid, p, rule.created_at)) {
    const k = String(s.key).slice(0, 200);
    if (D.get('SELECT 1 FROM aut_runs WHERE rule_id=? AND dedupe_key=?', rule.id, k)) continue;
    const id = D.uuid(), t = D.now();
    try { const res = D.tx(() => { const r = act(cid, rule, s); D.run("INSERT INTO aut_runs (id, company_id, rule_id, dedupe_key, subject, link, status, result_id, created_at, updated_at) VALUES (?,?,?,?,?,?,'done',?,?,?)", id, cid, rule.id, k, s.subject.slice(0, 300), s.link || null, r, t, t); return r; }); created++; void res; }
    catch (e) { D.run("INSERT OR IGNORE INTO aut_runs (id, company_id, rule_id, dedupe_key, subject, link, status, detail, created_at, updated_at) VALUES (?,?,?,?,?,?,'error',?,?,?)", id, cid, rule.id, k, s.subject.slice(0, 300), s.link || null, String(e.message).slice(0, 300), t, t); errors++; }
  }
  D.run('UPDATE aut_rules SET last_run_at=? WHERE id=?', D.now(), rule.id);
  return { created, errors };
}
function runAll() {
  let c = 0, e = 0;
  for (const r of D.all('SELECT r.* FROM aut_rules r JOIN companies co ON co.id=r.company_id WHERE r.active=1 AND r.archived_at IS NULL AND co.archived_at IS NULL')) {
    try { const x = runRule(r); c += x.created; e += x.errors; } catch (err) { console.error('[automations]', r.id, err.message); e++; }
  }
  return `${c} ação(ões), ${e} erro(s)`;
}

function register(on) {
  const LOG = (ctx, req, action, id, changes) => audit.log({ companyId: ctx.company.id, userId: ctx.user.id, action, entity: 'automation', entityId: id, changes, ip: ipOf(req) });
  const ruleOf = (ctx, id) => { const r = D.get('SELECT * FROM aut_rules WHERE id=? AND company_id=? AND archived_at IS NULL', id, ctx.company.id); if (!r) fail(404, 'Automação não encontrada'); return r; };
  on('GET', '/automations', ctx => {
    need(ctx, 'automations.view'); const cid = ctx.company.id, act = ctx.modules.active;
    const rules = D.all(`SELECT r.*, (SELECT count(*) FROM aut_runs x WHERE x.rule_id=r.id AND x.status='done') done, (SELECT count(*) FROM aut_runs x WHERE x.rule_id=r.id AND x.status='error') errors
      FROM aut_rules r WHERE r.company_id=? AND r.archived_at IS NULL ORDER BY r.created_at`, cid).map(r => ({ ...r, params: JSON.parse(r.params_json), action_cfg: JSON.parse(r.action_json), params_json: undefined, action_json: undefined,
        trigger: TRIGGERS[r.trigger_key] ? TRIGGERS[r.trigger_key].name : r.trigger_key, available: !!TRIGGERS[r.trigger_key] && act.has(TRIGGERS[r.trigger_key].module) }));
    return { triggers: Object.entries(TRIGGERS).map(([k, t]) => ({ key: k, name: t.name, hint: t.hint, module: t.module, action: t.action, param: t.param || null, available: act.has(t.module) })),
      builtin: BUILTIN, rules, tasks_active: act.has('tasks'), can: { manage: can(ctx, 'automations.manage') },
      users: D.all("SELECT u.id, u.name FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.company_id=? AND m.status='active' ORDER BY u.name COLLATE NOCASE", cid) };
  });
  const readRule = (ctx, b) => {
    const key = V.oneOf(b.trigger_key, Object.keys(TRIGGERS), 'Gatilho'), T = TRIGGERS[key];
    if (!ctx.modules.active.has(T.module)) fail(400, 'O módulo deste gatilho está desligado');
    const action = V.oneOf(b.action, ['task', 'notify'], 'Ação', T.action);
    if (action === 'task' && !ctx.modules.active.has('tasks')) fail(400, 'Para criar tarefas, ative o módulo Tarefas');
    const p = {}; if (T.param) { const n = Number(b.params && b.params.n); if (!Number.isInteger(n) || n < T.param[2] || n > T.param[3]) fail(400, `${T.param[0]}: entre ${T.param[2]} e ${T.param[3]}`); p.n = n; }
    const a = b.action_cfg || {}, to = V.oneOf(a.to, ['owner', 'managers', 'user'], 'Para quem', 'owner');
    if (to === 'user' && !activeMember(ctx.company.id, a.user_id)) fail(400, 'Escolha a pessoa que recebe');
    const cfg = { to, user_id: to === 'user' ? a.user_id : null, priority: ['low', 'medium', 'high', 'urgent'].includes(a.priority) ? a.priority : 'medium', days: Number.isInteger(Number(a.days)) && a.days >= 0 && a.days <= 60 ? Number(a.days) : 1 };
    return { trigger_key: key, name: V.str(b.name, { name: 'Nome', max: 120 }) || T.name, action, params_json: JSON.stringify(p), action_json: JSON.stringify(cfg) };
  };
  on('POST', '/automations', async (ctx, req) => {
    need(ctx, 'automations.manage'); const o = readRule(ctx, await readJson(req)), id = D.uuid(), t = D.now();
    D.run('INSERT INTO aut_rules (id, company_id, trigger_key, name, active, params_json, action, action_json, created_by, created_at, updated_at) VALUES (?,?,?,?,1,?,?,?,?,?,?)', id, ctx.company.id, o.trigger_key, o.name, o.params_json, o.action, o.action_json, ctx.user.id, t, t);
    LOG(ctx, req, 'create', id, { trigger: o.trigger_key }); return { id };
  });
  on('PUT', '/automations/:id', async (ctx, req, P) => {
    need(ctx, 'automations.manage'); const r = ruleOf(ctx, P.id), b = await readJson(req);
    if (b.archive) { D.run('UPDATE aut_rules SET archived_at=?, active=0, updated_at=? WHERE id=?', D.now(), D.now(), r.id); LOG(ctx, req, 'archive', r.id); return { ok: true }; }
    if (b.active !== undefined && Object.keys(b).length === 1) { const v = b.active ? 1 : 0; D.run('UPDATE aut_rules SET active=?, updated_at=? WHERE id=?', v, D.now(), r.id); LOG(ctx, req, v ? 'activate' : 'deactivate', r.id); return { ok: true }; }
    const o = readRule(ctx, { ...b, trigger_key: r.trigger_key });
    D.run('UPDATE aut_rules SET name=?, params_json=?, action=?, action_json=?, updated_at=? WHERE id=?', o.name, o.params_json, o.action, o.action_json, D.now(), r.id);
    LOG(ctx, req, 'update', r.id); return { ok: true };
  });
  on('POST', '/automations/:id/run', (ctx, req, P) => {
    need(ctx, 'automations.manage'); const r = ruleOf(ctx, P.id); if (!r.active) fail(409, 'Ative a automação antes de executar');
    const x = runRule(r); LOG(ctx, req, 'run', r.id, { created: x.created, errors: x.errors }); return x;
  });
  on('GET', '/automations-runs', (ctx, req) => {
    need(ctx, 'automations.view'); const rule = new URL(req.url, 'http://x').searchParams.get('rule');
    return { rows: D.all(`SELECT x.*, r.name rule FROM aut_runs x JOIN aut_rules r ON r.id=x.rule_id WHERE x.company_id=?${rule ? ' AND x.rule_id=?' : ''} ORDER BY x.updated_at DESC LIMIT 300`, ctx.company.id, ...(rule ? [rule] : [])) };
  });
  on('POST', '/automations-runs/:id/retry', (ctx, req, P) => {
    need(ctx, 'automations.manage');
    const x = D.get("SELECT x.*, r.trigger_key FROM aut_runs x JOIN aut_rules r ON r.id=x.rule_id WHERE x.id=? AND x.company_id=?", P.id, ctx.company.id); if (!x) fail(404, 'Execução não encontrada');
    if (x.status !== 'error') fail(409, 'Só execuções com erro podem ser reprocessadas');
    if (x.attempts >= 5) fail(409, 'Limite de 5 tentativas atingido. Corrija a regra e crie uma nova execução.');
    const rule = D.get('SELECT * FROM aut_rules WHERE id=?', x.rule_id);
    try { const res = D.tx(() => act(ctx.company.id, rule, { key: x.dedupe_key, subject: x.subject, link: x.link, owner: null }));
      D.run("UPDATE aut_runs SET status='done', detail=NULL, result_id=?, attempts=attempts+1, updated_at=? WHERE id=?", res, D.now(), x.id); LOG(ctx, req, 'retry', x.rule_id, { ok: true }); return { ok: true }; }
    catch (e) { D.run('UPDATE aut_runs SET detail=?, attempts=attempts+1, updated_at=? WHERE id=?', String(e.message).slice(0, 300), D.now(), x.id); fail(409, 'Falhou de novo: ' + e.message); }
  });
}

module.exports = { register, runAll, runRule, TRIGGERS };
