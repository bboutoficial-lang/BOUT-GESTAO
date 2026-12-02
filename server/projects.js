'use strict';
// BOUT Projects: projetos com Kanban (tarefas da tabela `tasks`), subtarefas, dependências, checklists, comentários,
// arquivos, tarefas recorrentes, calendário de prazos, progresso e histórico imutável.
const D = require('./db');
const { fail, readJson, ipOf, V } = require('./http');
const { can, need } = require('./access');
const audit = require('./audit');

const TZ = -3 * 36e5;
const today = () => new Date(Date.now() + TZ).toISOString().slice(0, 10);
const LOG = (ctx, req, action, entity, id, changes) => audit.log({ companyId: ctx.company.id, userId: ctx.user.id, action, entity, entityId: id, changes, ip: ipOf(req) });
const qs = req => new URL(req.url, 'http://x').searchParams;
const PSTATUS = { planning: 'Planejamento', active: 'Em andamento', paused: 'Pausado', done: 'Concluído', canceled: 'Cancelado' };
const TSTATUS = ['open', 'in_progress', 'done'];
const REC = { daily: 'Todo dia', weekly: 'Toda semana', monthly: 'Todo mês' };
const MAX_FILE = 3 * 1024 * 1024;
const MIMES = /^(image\/(png|jpeg|webp|gif)|application\/pdf|text\/(plain|csv)|application\/(msword|zip|vnd\.openxmlformats-officedocument\.(wordprocessingml\.document|spreadsheetml\.sheet|presentationml\.presentation))|application\/vnd\.ms-(excel|powerpoint))$/;
const isMember = (cid, uid) => !!D.get("SELECT 1 FROM memberships WHERE company_id=? AND user_id=? AND status='active'", cid, uid);
const notify = (cid, uid, n) => D.run('INSERT OR IGNORE INTO notifications (id, company_id, user_id, kind, title, body, link, dedupe_key, created_at) VALUES (?,?,?,?,?,?,?,?,?)', D.uuid(), cid, uid, n.kind, n.title, n.body || null, n.link || null, null, D.now());

function event(ctx, projectId, taskId, text) {
  D.run('INSERT INTO prj_events (id, company_id, project_id, task_id, text, user_id, created_at) VALUES (?,?,?,?,?,?,?)', D.uuid(), ctx.company.id, projectId, taskId, String(text).slice(0, 1000), ctx.user ? ctx.user.id : null, D.now());
}
const getProject = (ctx, id) => { const p = D.get('SELECT * FROM prj_projects WHERE id=? AND company_id=?', id, ctx.company.id); if (!p) fail(404, 'Projeto não encontrado'); return p; };
const getTask = (ctx, id) => { const t = D.get('SELECT * FROM tasks WHERE id=? AND company_id=? AND project_id IS NOT NULL AND archived_at IS NULL', id, ctx.company.id); if (!t) fail(404, 'Tarefa não encontrada'); return t; };

/* ---------- regras de conclusão (também usadas pela tela de Tarefas) ---------- */
function blockers(taskId) {
  return D.all(`SELECT t.id, t.title FROM prj_dependencies d JOIN tasks t ON t.id=d.depends_on_id
    WHERE d.task_id=? AND d.archived_at IS NULL AND t.archived_at IS NULL AND t.status NOT IN ('done','canceled')`, taskId);
}
function beforeDone(ctx, task) {
  if (!task.project_id) return;
  const b = blockers(task.id);
  if (b.length) fail(409, `Conclua antes: ${b.map(x => x.title).join(', ')}`.slice(0, 300), { blocked_by: b });
}
const addInterval = (d, rec) => {
  const x = new Date(d + 'T12:00:00Z');
  if (rec === 'daily') x.setUTCDate(x.getUTCDate() + 1);
  if (rec === 'weekly') x.setUTCDate(x.getUTCDate() + 7);
  if (rec === 'monthly') { const day = x.getUTCDate(); x.setUTCDate(1); x.setUTCMonth(x.getUTCMonth() + 1); const last = new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 0)).getUTCDate(); x.setUTCDate(Math.min(day, last)); }
  return x.toISOString().slice(0, 10);
};
// Ao concluir uma tarefa recorrente, cria a próxima (uma vez só) com checklist zerado
function afterDone(ctx, task) {
  if (!task.recurrence) return null;
  const base = task.due_date || today(), next = addInterval(base, task.recurrence);
  if (task.recurrence_until && next > task.recurrence_until) return null;
  if (D.get('SELECT 1 FROM tasks WHERE recurred_from=?', task.id)) return null;
  const id = D.uuid(), t = D.now(), shift = task.start_date && task.due_date ? Math.round((Date.parse(task.due_date) - Date.parse(task.start_date)) / 864e5) : null;
  const start = shift !== null ? new Date(Date.parse(next) - shift * 864e5).toISOString().slice(0, 10) : null;
  D.run(`INSERT INTO tasks (id, company_id, unit_id, title, description, status, priority, due_date, assignee_user_id, customer_id, created_by, created_at, updated_at, project_id, parent_task_id, position, start_date, recurrence, recurrence_until, recurred_from)
    VALUES (?,?,?,?,?,'open',?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, id, task.company_id, task.unit_id, task.title, task.description, task.priority, next, task.assignee_user_id, task.customer_id, ctx.user ? ctx.user.id : task.created_by, t, t,
    task.project_id, task.parent_task_id, task.position, start, task.recurrence, task.recurrence_until, task.id);
  for (const k of D.all('SELECT text, position FROM prj_checklist WHERE task_id=? AND archived_at IS NULL ORDER BY position', task.id)) D.run('INSERT INTO prj_checklist (id, company_id, task_id, text, position) VALUES (?,?,?,?,?)', D.uuid(), task.company_id, id, k.text, k.position);
  if (task.project_id) event(ctx, task.project_id, id, `Próxima ocorrência criada (${REC[task.recurrence].toLowerCase()}): ${task.title}, prazo ${next.split('-').reverse().join('/')}`);
  return id;
}
function setTaskStatus(ctx, t, status) {
  if (status === t.status) return;
  if (status === 'done') beforeDone(ctx, t);
  D.run('UPDATE tasks SET status=?, completed_at=?, updated_at=? WHERE id=?', status, status === 'done' ? D.now() : null, D.now(), t.id);
  event(ctx, t.project_id, t.id, `${t.title}: ${{ open: 'A fazer', in_progress: 'Em andamento', done: 'Concluída' }[status]}`);
  if (status === 'done') afterDone(ctx, { ...t, status });
}

/* ---------- leitura ---------- */
function progress(cid, projectId) {
  const r = D.get(`SELECT count(*) total, sum(status='done') done, sum(status IN ('open','in_progress') AND due_date < ?) late FROM tasks WHERE company_id=? AND project_id=? AND archived_at IS NULL AND parent_task_id IS NULL AND status <> 'canceled'`, today(), cid, projectId);
  return { total: r.total || 0, done: r.done || 0, late: r.late || 0, pct: r.total ? Math.round(((r.done || 0) / r.total) * 100) : 0 };
}
function listProjects(ctx, { status = 'open', q = '' } = {}) {
  const cid = ctx.company.id; let where = 'p.company_id=? AND p.archived_at IS NULL'; const a = [cid];
  if (status === 'open') where += " AND p.status IN ('planning','active','paused')"; else if (PSTATUS[status]) { where += ' AND p.status=?'; a.push(status); }
  if (q) { where += ' AND (p.name LIKE ? OR c.name LIKE ?)'; a.push(`%${q}%`, `%${q}%`); }
  return D.all(`SELECT p.*, c.name AS customer, u.name AS owner FROM prj_projects p LEFT JOIN customers c ON c.id=p.customer_id LEFT JOIN users u ON u.id=p.owner_user_id WHERE ${where} ORDER BY p.due_date IS NULL, p.due_date, p.name COLLATE NOCASE`, ...a)
    .map(p => ({ ...p, status_label: PSTATUS[p.status], progress: progress(cid, p.id), late: !!(p.due_date && p.due_date < today() && !['done', 'canceled'].includes(p.status)) }));
}
const TASK_SEL = `SELECT t.id, t.title, t.description, t.status, t.priority, t.due_date, t.start_date, t.assignee_user_id, t.parent_task_id, t.position, t.recurrence, t.recurrence_until, t.completed_at, t.project_id, u.name AS assignee,
  (SELECT count(*) FROM prj_checklist k WHERE k.task_id=t.id AND k.archived_at IS NULL) AS check_total, (SELECT count(*) FROM prj_checklist k WHERE k.task_id=t.id AND k.archived_at IS NULL AND k.done_at IS NOT NULL) AS check_done,
  (SELECT count(*) FROM prj_comments m WHERE m.task_id=t.id AND m.archived_at IS NULL) AS comments, (SELECT count(*) FROM prj_attachments f WHERE f.task_id=t.id AND f.archived_at IS NULL) AS files,
  (SELECT count(*) FROM tasks s WHERE s.parent_task_id=t.id AND s.archived_at IS NULL AND s.status <> 'canceled') AS sub_total, (SELECT count(*) FROM tasks s WHERE s.parent_task_id=t.id AND s.archived_at IS NULL AND s.status='done') AS sub_done
  FROM tasks t LEFT JOIN users u ON u.id=t.assignee_user_id`;
const decorate = t => ({ ...t, late: !!(t.due_date && t.due_date < today() && ['open', 'in_progress'].includes(t.status)), blocked: blockers(t.id).length > 0 });

function readProject(ctx, b) {
  const cid = ctx.company.id;
  const o = { name: V.str(b.name, { name: 'Nome do projeto', required: true, max: 160 }), description: V.str(b.description, { name: 'Descrição', max: 4000 }),
    customer_id: b.customer_id || null, owner_user_id: b.owner_user_id || null, status: V.oneOf(b.status, Object.keys(PSTATUS), 'Situação', 'active'),
    color: b.color ? String(b.color) : null, start_date: V.date(b.start_date, 'Início'), due_date: V.date(b.due_date, 'Prazo') };
  if (o.color && !/^#[0-9a-fA-F]{6}$/.test(o.color)) fail(400, 'Cor inválida');
  if (o.customer_id && !D.get('SELECT 1 FROM customers WHERE id=? AND company_id=?', o.customer_id, cid)) fail(400, 'Cliente inválido');
  if (o.owner_user_id && !isMember(cid, o.owner_user_id)) fail(400, 'Responsável inválido');
  if (o.start_date && o.due_date && o.start_date > o.due_date) fail(400, 'O prazo precisa ser depois do início');
  return o;
}
const PCOLS = ['name', 'description', 'customer_id', 'owner_user_id', 'status', 'color', 'start_date', 'due_date'];
function readTask(ctx, b, project, old) {
  const cid = ctx.company.id;
  const o = { title: V.str(b.title, { name: 'Título', required: true, max: 200 }), description: V.str(b.description, { name: 'Descrição', max: 4000 }),
    priority: V.oneOf(b.priority, ['low', 'medium', 'high', 'urgent'], 'Prioridade', old ? old.priority : 'medium'),
    due_date: V.date(b.due_date, 'Prazo'), start_date: V.date(b.start_date, 'Início'), assignee_user_id: b.assignee_user_id || null,
    recurrence: b.recurrence ? V.oneOf(b.recurrence, Object.keys(REC), 'Repetição') : null, recurrence_until: V.date(b.recurrence_until, 'Repetir até') };
  if (o.assignee_user_id && !isMember(cid, o.assignee_user_id)) fail(400, 'Responsável inválido');
  if (o.start_date && o.due_date && o.start_date > o.due_date) fail(400, 'O prazo precisa ser depois do início');
  if (o.recurrence && !o.due_date) fail(400, 'Tarefa recorrente precisa de prazo');
  if (!o.recurrence) o.recurrence_until = null;
  return o;
}
const TCOLS = ['title', 'description', 'priority', 'due_date', 'start_date', 'assignee_user_id', 'recurrence', 'recurrence_until'];
function readFile(b) {
  const name = V.str(b.name, { name: 'Nome do arquivo', required: true, max: 160 }), mime = String(b.mime || '');
  if (!MIMES.test(mime)) fail(400, 'Tipo de arquivo não aceito');
  const data = String(b.data || '').replace(/^data:[^,]*,/, '');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(data)) fail(400, 'Arquivo inválido');
  const size = Buffer.byteLength(data, 'base64'); if (!size) fail(400, 'Arquivo vazio'); if (size > MAX_FILE) fail(413, 'Arquivo maior que 3 MB');
  return { name, mime, size, data };
}

function register(on) {
  on('GET', '/projects/setup', ctx => {
    need(ctx, 'projects.view');
    return { today: today(), statuses: PSTATUS, recurrences: REC, can: { manage: can(ctx, 'projects.manage') },
      team: D.all("SELECT u.id, u.name FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.company_id=? AND m.status='active' ORDER BY u.name COLLATE NOCASE", ctx.company.id) };
  });
  on('GET', '/projects', (ctx, req) => { need(ctx, 'projects.view'); const q = qs(req); return { rows: listProjects(ctx, { status: q.get('status') || 'open', q: (q.get('q') || '').trim().slice(0, 80) }) }; });
  on('POST', '/projects', async (ctx, req) => {
    need(ctx, 'projects.manage');
    const o = readProject(ctx, await readJson(req)), id = D.uuid(), t = D.now();
    if (!o.owner_user_id) o.owner_user_id = ctx.user.id;
    D.tx(() => { D.run(`INSERT INTO prj_projects (id, company_id, ${PCOLS.join(',')}, created_by, created_at, updated_at) VALUES (?,?,${PCOLS.map(() => '?').join(',')},?,?,?)`, id, ctx.company.id, ...PCOLS.map(k => o[k]), ctx.user.id, t, t); event(ctx, id, null, `Projeto criado: ${o.name}`); });
    LOG(ctx, req, 'create', 'prj_project', id, audit.diff(null, o)); return { id };
  });
  on('GET', '/projects/calendar', (ctx, req) => {
    need(ctx, 'projects.view');
    const q = qs(req), from = V.date(q.get('from'), 'De') || today().slice(0, 8) + '01', to = V.date(q.get('to'), 'Até') || from.slice(0, 8) + '31', a = [ctx.company.id, from, to];
    let extra = ''; if (q.get('project')) { extra += ' AND t.project_id=?'; a.push(q.get('project')); } if (q.get('mine') === '1') { extra += ' AND t.assignee_user_id=?'; a.push(ctx.user.id); }
    return { from, to, rows: D.all(`SELECT t.id, t.title, t.status, t.priority, t.due_date, t.project_id, p.name AS project, p.color, u.name AS assignee FROM tasks t JOIN prj_projects p ON p.id=t.project_id LEFT JOIN users u ON u.id=t.assignee_user_id
      WHERE t.company_id=? AND t.archived_at IS NULL AND p.archived_at IS NULL AND t.status <> 'canceled' AND t.due_date BETWEEN ? AND ?${extra} ORDER BY t.due_date, t.priority`, ...a) };
  });
  on('GET', '/projects/p/:id', (ctx, req, P) => {
    need(ctx, 'projects.view');
    const p = getProject(ctx, P.id), cid = ctx.company.id;
    const tasks = D.all(`${TASK_SEL} WHERE t.company_id=? AND t.project_id=? AND t.archived_at IS NULL AND t.status <> 'canceled' ORDER BY t.position, t.created_at`, cid, p.id).map(decorate);
    return { ...p, status_label: PSTATUS[p.status], progress: progress(cid, p.id),
      customer: p.customer_id ? D.get('SELECT id, name FROM customers WHERE id=?', p.customer_id) : null, owner: p.owner_user_id ? D.get('SELECT id, name FROM users WHERE id=?', p.owner_user_id) : null,
      tasks, events: D.all('SELECT e.text, e.created_at, u.name AS user FROM prj_events e LEFT JOIN users u ON u.id=e.user_id WHERE e.company_id=? AND e.project_id=? ORDER BY e.created_at DESC, e.rowid DESC LIMIT 60', cid, p.id) };
  });
  on('PUT', '/projects/p/:id', async (ctx, req, P) => {
    need(ctx, 'projects.manage');
    const old = getProject(ctx, P.id), o = readProject(ctx, await readJson(req));
    D.tx(() => { D.run(`UPDATE prj_projects SET ${PCOLS.map(k => k + '=?').join(',')}, updated_at=? WHERE id=?`, ...PCOLS.map(k => o[k]), D.now(), old.id); if (o.status !== old.status) event(ctx, old.id, null, `Situação do projeto: ${PSTATUS[o.status]}`); });
    LOG(ctx, req, 'update', 'prj_project', old.id, audit.diff(old, o)); return { ok: true };
  });
  on('POST', '/projects/p/:id/archive', async (ctx, req, P) => {
    need(ctx, 'projects.manage');
    const p = getProject(ctx, P.id), b = await readJson(req);
    D.run('UPDATE prj_projects SET archived_at=?, updated_at=? WHERE id=?', b.restore ? null : D.now(), D.now(), p.id);
    LOG(ctx, req, b.restore ? 'restore' : 'archive', 'prj_project', p.id); return { ok: true };
  });

  /* ----- tarefas ----- */
  on('POST', '/projects/p/:id/tasks', async (ctx, req, P) => {
    need(ctx, 'projects.manage');
    const p = getProject(ctx, P.id), b = await readJson(req), o = readTask(ctx, b, p), cid = ctx.company.id;
    const status = V.oneOf(b.status, TSTATUS, 'Coluna', 'open');
    let parent = null;
    if (b.parent_task_id) { parent = getTask(ctx, b.parent_task_id); if (parent.project_id !== p.id) fail(400, 'Tarefa principal de outro projeto'); if (parent.parent_task_id) fail(400, 'Subtarefas não podem ter subtarefas'); }
    const id = D.uuid(), t = D.now();
    D.tx(() => {
      const pos = D.get('SELECT COALESCE(max(position),0)+1 n FROM tasks WHERE company_id=? AND project_id=? AND status=?', cid, p.id, status).n;
      D.run(`INSERT INTO tasks (id, company_id, ${TCOLS.join(',')}, status, completed_at, project_id, parent_task_id, position, created_by, created_at, updated_at) VALUES (?,?,${TCOLS.map(() => '?').join(',')},?,?,?,?,?,?,?,?)`,
        id, cid, ...TCOLS.map(k => o[k]), status, status === 'done' ? t : null, p.id, parent ? parent.id : null, pos, ctx.user.id, t, t);
      (Array.isArray(b.checklist) ? b.checklist.slice(0, 100) : []).map(x => V.str(x, { name: 'Item do checklist', max: 200 })).filter(Boolean)
        .forEach((x, n) => D.run('INSERT INTO prj_checklist (id, company_id, task_id, text, position) VALUES (?,?,?,?,?)', D.uuid(), cid, id, x, n));
      event(ctx, p.id, id, `${parent ? 'Subtarefa' : 'Tarefa'} criada: ${o.title}`);
    });
    if (o.assignee_user_id && o.assignee_user_id !== ctx.user.id) notify(cid, o.assignee_user_id, { kind: 'task_assigned', title: 'Nova tarefa de projeto para você', body: `${p.name}: ${o.title}`, link: '#/projetos?id=' + p.id });
    LOG(ctx, req, 'create', 'task', id, audit.diff(null, o)); return { id };
  });
  on('GET', '/projects/tasks/:tid', (ctx, req, P) => {
    need(ctx, 'projects.view');
    const t = getTask(ctx, P.tid), cid = ctx.company.id;
    const row = decorate(D.get(`${TASK_SEL} WHERE t.id=?`, t.id));
    return { ...row, project: D.get('SELECT id, name FROM prj_projects WHERE id=?', t.project_id),
      subtasks: D.all(`${TASK_SEL} WHERE t.parent_task_id=? AND t.archived_at IS NULL AND t.status <> 'canceled' ORDER BY t.position, t.created_at`, t.id).map(decorate),
      depends_on: D.all('SELECT d.id AS dep_id, t.id, t.title, t.status FROM prj_dependencies d JOIN tasks t ON t.id=d.depends_on_id WHERE d.task_id=? AND d.archived_at IS NULL AND t.archived_at IS NULL', t.id),
      blocking: D.all('SELECT t.id, t.title, t.status FROM prj_dependencies d JOIN tasks t ON t.id=d.task_id WHERE d.depends_on_id=? AND d.archived_at IS NULL AND t.archived_at IS NULL', t.id),
      checklist: D.all('SELECT k.*, u.name AS done_by_name FROM prj_checklist k LEFT JOIN users u ON u.id=k.done_by WHERE k.task_id=? AND k.archived_at IS NULL ORDER BY k.position, k.rowid', t.id),
      comments: D.all('SELECT m.id, m.body, m.created_at, m.user_id, u.name AS user FROM prj_comments m LEFT JOIN users u ON u.id=m.user_id WHERE m.task_id=? AND m.archived_at IS NULL ORDER BY m.created_at', t.id),
      attachments: D.all('SELECT id, name, mime, size, created_at FROM prj_attachments WHERE task_id=? AND company_id=? AND archived_at IS NULL ORDER BY created_at', t.id, cid),
      events: D.all('SELECT e.text, e.created_at, u.name AS user FROM prj_events e LEFT JOIN users u ON u.id=e.user_id WHERE e.task_id=? ORDER BY e.created_at DESC, e.rowid DESC LIMIT 40', t.id),
      candidates: D.all("SELECT id, title FROM tasks WHERE company_id=? AND project_id=? AND id<>? AND archived_at IS NULL AND status <> 'canceled' ORDER BY title COLLATE NOCASE", cid, t.project_id, t.id) };
  });
  on('PUT', '/projects/tasks/:tid', async (ctx, req, P) => {
    need(ctx, 'projects.manage');
    const old = getTask(ctx, P.tid), o = readTask(ctx, await readJson(req), null, old);
    D.tx(() => { D.run(`UPDATE tasks SET ${TCOLS.map(k => k + '=?').join(',')}, updated_at=? WHERE id=?`, ...TCOLS.map(k => o[k]), D.now(), old.id); event(ctx, old.project_id, old.id, `Tarefa alterada: ${o.title}`); });
    if (o.assignee_user_id && o.assignee_user_id !== old.assignee_user_id && o.assignee_user_id !== ctx.user.id) notify(ctx.company.id, o.assignee_user_id, { kind: 'task_assigned', title: 'Tarefa de projeto atribuída a você', body: o.title, link: '#/projetos?id=' + old.project_id });
    LOG(ctx, req, 'update', 'task', old.id, audit.diff(old, o)); return { ok: true };
  });
  // Kanban: mover de coluna e/ou posição. O responsável pode mover a própria tarefa mesmo sem projects.manage.
  on('POST', '/projects/tasks/:tid/move', async (ctx, req, P) => {
    need(ctx, 'projects.view');
    const t = getTask(ctx, P.tid); if (!can(ctx, 'projects.manage') && t.assignee_user_id !== ctx.user.id) fail(403, 'Você não tem permissão para esta ação');
    const b = await readJson(req), status = V.oneOf(b.status, TSTATUS, 'Coluna', t.status), before = b.before_id || null;
    D.tx(() => {
      setTaskStatus(ctx, t, status);
      const col = D.all("SELECT id FROM tasks WHERE company_id=? AND project_id=? AND status=? AND archived_at IS NULL AND id<>? AND (parent_task_id IS NULL) = ? ORDER BY position, created_at", ctx.company.id, t.project_id, status, t.id, t.parent_task_id ? 0 : 1).map(r => r.id);
      const i = before ? col.indexOf(before) : -1; col.splice(i < 0 ? col.length : i, 0, t.id);
      col.forEach((id, n) => D.run('UPDATE tasks SET position=? WHERE id=?', n + 1, id));
    });
    LOG(ctx, req, 'move', 'task', t.id, { status: [t.status, status] }); return { ok: true };
  });
  on('POST', '/projects/tasks/:tid/archive', (ctx, req, P) => {
    need(ctx, 'projects.manage');
    const t = getTask(ctx, P.tid);
    D.tx(() => {
      D.run('UPDATE tasks SET archived_at=?, updated_at=? WHERE id=? OR parent_task_id=?', D.now(), D.now(), t.id, t.id);
      D.run('UPDATE prj_dependencies SET archived_at=? WHERE (task_id=? OR depends_on_id=?) AND archived_at IS NULL', D.now(), t.id, t.id);
      event(ctx, t.project_id, t.id, `Tarefa arquivada: ${t.title}`);
    });
    LOG(ctx, req, 'archive', 'task', t.id); return { ok: true };
  });

  /* ----- dependências ----- */
  on('POST', '/projects/tasks/:tid/dependencies', async (ctx, req, P) => {
    need(ctx, 'projects.manage');
    const t = getTask(ctx, P.tid), dep = getTask(ctx, (await readJson(req)).depends_on_id);
    if (dep.project_id !== t.project_id) fail(400, 'A dependência precisa ser do mesmo projeto'); if (dep.id === t.id) fail(400, 'A tarefa não pode depender dela mesma');
    // evita ciclo: a outra tarefa não pode depender (direta ou indiretamente) desta
    const seen = new Set(), stack = [dep.id];
    while (stack.length) { const x = stack.pop(); if (x === t.id) fail(409, 'Isso criaria uma dependência circular'); if (seen.has(x)) continue; seen.add(x); D.all('SELECT depends_on_id FROM prj_dependencies WHERE task_id=? AND archived_at IS NULL', x).forEach(r => stack.push(r.depends_on_id)); }
    try { D.tx(() => { D.run('INSERT INTO prj_dependencies (id, company_id, task_id, depends_on_id, created_at) VALUES (?,?,?,?,?)', D.uuid(), ctx.company.id, t.id, dep.id, D.now()); event(ctx, t.project_id, t.id, `${t.title} depende de ${dep.title}`); }); }
    catch (e) { if (/UNIQUE/.test(e.message)) fail(409, 'Essa dependência já existe'); throw e; }
    LOG(ctx, req, 'dependency_add', 'task', t.id, { depends_on: [null, dep.title] }); return { ok: true };
  });
  on('POST', '/projects/tasks/:tid/dependencies/:dep/archive', (ctx, req, P) => {
    need(ctx, 'projects.manage');
    const t = getTask(ctx, P.tid), d = D.get('SELECT d.id, x.title FROM prj_dependencies d JOIN tasks x ON x.id=d.depends_on_id WHERE d.id=? AND d.task_id=? AND d.archived_at IS NULL', P.dep, t.id); if (!d) fail(404, 'Dependência não encontrada');
    D.tx(() => { D.run('UPDATE prj_dependencies SET archived_at=? WHERE id=?', D.now(), d.id); event(ctx, t.project_id, t.id, `${t.title} não depende mais de ${d.title}`); });
    LOG(ctx, req, 'dependency_remove', 'task', t.id); return { ok: true };
  });

  /* ----- checklist, comentários e arquivos ----- */
  on('POST', '/projects/tasks/:tid/checklist', async (ctx, req, P) => {
    need(ctx, 'projects.view');
    const t = getTask(ctx, P.tid); if (!can(ctx, 'projects.manage') && t.assignee_user_id !== ctx.user.id) fail(403, 'Você não tem permissão para esta ação');
    const x = V.str((await readJson(req)).text, { name: 'Item do checklist', required: true, max: 200 });
    D.run('INSERT INTO prj_checklist (id, company_id, task_id, text, position) VALUES (?,?,?,?,(SELECT COALESCE(max(position),0)+1 FROM prj_checklist WHERE task_id=?))', D.uuid(), ctx.company.id, t.id, x, t.id); return { ok: true };
  });
  on('POST', '/projects/tasks/:tid/checklist/:item', async (ctx, req, P) => {
    need(ctx, 'projects.view');
    const t = getTask(ctx, P.tid); if (!can(ctx, 'projects.manage') && t.assignee_user_id !== ctx.user.id) fail(403, 'Você não tem permissão para esta ação');
    const k = D.get('SELECT * FROM prj_checklist WHERE id=? AND task_id=? AND archived_at IS NULL', P.item, t.id); if (!k) fail(404, 'Item não encontrado');
    const b = await readJson(req);
    if (b.archive) D.run('UPDATE prj_checklist SET archived_at=? WHERE id=?', D.now(), k.id);
    else D.run('UPDATE prj_checklist SET done_at=?, done_by=? WHERE id=?', b.done ? D.now() : null, b.done ? ctx.user.id : null, k.id);
    return { ok: true };
  });
  on('POST', '/projects/tasks/:tid/comments', async (ctx, req, P) => {
    need(ctx, 'projects.view');
    const t = getTask(ctx, P.tid), body = V.str((await readJson(req)).body, { name: 'Comentário', required: true, max: 4000 }), id = D.uuid();
    D.run('INSERT INTO prj_comments (id, company_id, task_id, user_id, body, created_at) VALUES (?,?,?,?,?,?)', id, ctx.company.id, t.id, ctx.user.id, body, D.now());
    if (t.assignee_user_id && t.assignee_user_id !== ctx.user.id) notify(ctx.company.id, t.assignee_user_id, { kind: 'task_comment', title: `Comentário em "${t.title}"`.slice(0, 120), body: `${ctx.user.name}: ${body}`.slice(0, 200), link: '#/projetos?id=' + t.project_id });
    LOG(ctx, req, 'comment', 'task', t.id); return { id };
  });
  on('POST', '/projects/tasks/:tid/comments/:cid/archive', (ctx, req, P) => {
    need(ctx, 'projects.view');
    const t = getTask(ctx, P.tid), m = D.get('SELECT * FROM prj_comments WHERE id=? AND task_id=? AND archived_at IS NULL', P.cid, t.id); if (!m) fail(404, 'Comentário não encontrado');
    if (m.user_id !== ctx.user.id && !can(ctx, 'projects.manage')) fail(403, 'Só quem escreveu pode retirar o comentário');
    D.run('UPDATE prj_comments SET archived_at=? WHERE id=?', D.now(), m.id); LOG(ctx, req, 'comment_archive', 'task', t.id); return { ok: true };
  });
  on('POST', '/projects/tasks/:tid/attachments', async (ctx, req, P) => {
    need(ctx, 'projects.view');
    const t = getTask(ctx, P.tid); if (!can(ctx, 'projects.manage') && t.assignee_user_id !== ctx.user.id) fail(403, 'Você não tem permissão para esta ação');
    const f = readFile(await readJson(req, 4.5e6)), id = D.uuid();
    if (D.get('SELECT count(*) n FROM prj_attachments WHERE task_id=? AND archived_at IS NULL', t.id).n >= 30) fail(409, 'Limite de 30 arquivos por tarefa');
    D.tx(() => { D.run('INSERT INTO prj_attachments (id, company_id, task_id, name, mime, size, data, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)', id, ctx.company.id, t.id, f.name, f.mime, f.size, f.data, ctx.user.id, D.now()); event(ctx, t.project_id, t.id, `Arquivo anexado: ${f.name}`); });
    LOG(ctx, req, 'attachment_add', 'task', t.id, { file: [null, f.name] }); return { id };
  });
  on('GET', '/projects/tasks/:tid/attachments/:att', (ctx, req, P) => {
    need(ctx, 'projects.view');
    const t = getTask(ctx, P.tid), a = D.get('SELECT name, mime, size, data FROM prj_attachments WHERE id=? AND task_id=? AND company_id=? AND archived_at IS NULL', P.att, t.id, ctx.company.id);
    if (!a) fail(404, 'Arquivo não encontrado'); return a;
  });
  on('POST', '/projects/tasks/:tid/attachments/:att/archive', (ctx, req, P) => {
    need(ctx, 'projects.manage');
    const t = getTask(ctx, P.tid), a = D.get('SELECT name FROM prj_attachments WHERE id=? AND task_id=? AND archived_at IS NULL', P.att, t.id); if (!a) fail(404, 'Arquivo não encontrado');
    D.tx(() => { D.run('UPDATE prj_attachments SET archived_at=? WHERE id=?', D.now(), P.att); event(ctx, t.project_id, t.id, `Arquivo retirado: ${a.name}`); });
    LOG(ctx, req, 'attachment_archive', 'task', t.id); return { ok: true };
  });
}

function dashboardData(ctx) {
  const rows = listProjects(ctx, { status: 'open' });
  return { active: rows.length, late_tasks: rows.reduce((a, p) => a + p.progress.late, 0), projects: rows.slice(0, 6).map(p => ({ id: p.id, name: p.name, pct: p.progress.pct, late: p.late, late_tasks: p.progress.late, due_date: p.due_date })) };
}

module.exports = { register, beforeDone, afterDone, listProjects, dashboardData, today };
