'use strict';
// BOUT People: colaboradores, cargos, organograma, jornada/disponibilidade, metas individuais e coletivas,
// comissões e repasses (pagamento vira despesa paga no Finance, uma vez só), reuniões individuais, feedbacks,
// treinamentos, histórico de entregas e indicadores calculados das tarefas, metas e módulos ativos.
const D = require('./db');
const { fail, readJson, ipOf, V } = require('./http');
const { can, need } = require('./access');
const audit = require('./audit');

const TZ = -3 * 36e5;
const today = () => new Date(Date.now() + TZ).toISOString().slice(0, 10);
const LOG = (ctx, req, action, entity, id, changes) => audit.log({ companyId: ctx.company.id, userId: ctx.user.id, action, entity, entityId: id, changes, ip: ipOf(req) });
const qs = req => new URL(req.url, 'http://x').searchParams;
const int = (v, name, { min = 0, max = 1e12, def = null } = {}) => { if (v === undefined || v === null || v === '') return def; const n = Number(v); if (!Number.isInteger(n) || n < min || n > max) fail(400, `${name} inválido`); return n; };
const STATUS = { active: 'Ativo', vacation: 'Férias', leave: 'Afastado', terminated: 'Desligado' };
const CONTRACT = { clt: 'CLT', pj: 'PJ', intern: 'Estágio', freelancer: 'Freelancer', partner: 'Sócio', other: 'Outro' };
const KIND = { commission: 'Comissão', transfer: 'Repasse', bonus: 'Bônus' };
const FB = { positive: 'Positivo', constructive: 'Construtivo', neutral: 'Neutro' };

const getEmp = (ctx, id) => { const e = D.get('SELECT * FROM ppl_employees WHERE id=? AND company_id=?', id, ctx.company.id); if (!e) fail(404, 'Colaborador não encontrado'); return e; };
function readEmployee(ctx, b, id = null) {
  const cid = ctx.company.id;
  const o = { name: V.str(b.name, { name: 'Nome', required: true, max: 120 }), user_id: b.user_id || null, position_id: b.position_id || null, manager_id: b.manager_id || null, unit_id: b.unit_id || null,
    email: b.email ? V.email(b.email, false) : null, phone: V.str(b.phone, { name: 'Telefone', max: 30 }), hire_date: V.date(b.hire_date, 'Admissão'),
    status: V.oneOf(b.status, Object.keys(STATUS), 'Situação', 'active'), contract: b.contract ? V.oneOf(b.contract, Object.keys(CONTRACT), 'Vínculo') : null,
    weekly_hours: int(b.weekly_hours, 'Horas por semana', { max: 80 }), schedule: V.str(b.schedule, { name: 'Jornada', max: 500 }), availability: V.str(b.availability, { name: 'Disponibilidade', max: 500 }),
    commission_bp: int(b.commission_bp, 'Comissão', { max: 10000, def: 0 }), notes: V.str(b.notes, { name: 'Observações', max: 4000 }) };
  if (o.user_id && !D.get("SELECT 1 FROM memberships WHERE company_id=? AND user_id=? AND status='active'", cid, o.user_id)) fail(400, 'Usuário inválido');
  if (o.position_id && !D.get('SELECT 1 FROM ppl_positions WHERE id=? AND company_id=?', o.position_id, cid)) fail(400, 'Cargo inválido');
  if (o.unit_id && !D.get('SELECT 1 FROM units WHERE id=? AND company_id=?', o.unit_id, cid)) fail(400, 'Unidade inválida');
  if (o.manager_id) {
    if (!D.get('SELECT 1 FROM ppl_employees WHERE id=? AND company_id=? AND archived_at IS NULL', o.manager_id, cid)) fail(400, 'Gestor inválido');
    // organograma sem ciclos: o gestor não pode estar abaixo desta pessoa
    let cur = o.manager_id; const seen = new Set();
    while (cur && !seen.has(cur)) { if (cur === id) fail(409, 'Isso criaria um ciclo no organograma'); seen.add(cur); cur = (D.get('SELECT manager_id FROM ppl_employees WHERE id=?', cur) || {}).manager_id; }
  }
  return o;
}
const ECOLS = ['name', 'user_id', 'position_id', 'manager_id', 'unit_id', 'email', 'phone', 'hire_date', 'status', 'contract', 'weekly_hours', 'schedule', 'availability', 'commission_bp', 'notes'];
function readGoal(ctx, b) {
  const o = { employee_id: b.employee_id || null, title: V.str(b.title, { name: 'Meta', required: true, max: 160 }), unit: V.oneOf(b.unit, ['number', 'money', 'percent'], 'Tipo', 'number'),
    target_value: int(b.target_value, 'Alvo', { min: 1 }), current_value: int(b.current_value, 'Realizado', { def: 0 }), start_date: V.date(b.start_date, 'Início'), end_date: V.date(b.end_date, 'Fim') };
  if (!o.target_value) fail(400, 'Informe o alvo da meta'); if (!o.start_date || !o.end_date) fail(400, 'Informe o período da meta'); if (o.end_date < o.start_date) fail(400, 'O fim precisa ser depois do início');
  if (o.employee_id) getEmp(ctx, o.employee_id);
  return o;
}
const goalRow = g => ({ ...g, pct: Math.round((g.current_value / g.target_value) * 100), done: g.current_value >= g.target_value, late: g.end_date < today() && g.current_value < g.target_value });

// Indicadores e entregas: tarefas do usuário vinculado e dados dos módulos ativos (só leitura)
function performance(ctx, e, from, to) {
  const cid = ctx.company.id, out = { from, to };
  if (e.user_id) {
    const t = D.get(`SELECT sum(status='done' AND date(completed_at,\'-3 hours\') BETWEEN ? AND ?) done, sum(status='done' AND date(completed_at,\'-3 hours\') BETWEEN ? AND ? AND due_date IS NOT NULL AND date(completed_at,\'-3 hours\') <= due_date) on_time,
      sum(status IN ('open','in_progress') AND due_date < ?) overdue, sum(status IN ('open','in_progress')) open FROM tasks WHERE company_id=? AND assignee_user_id=? AND archived_at IS NULL`, from, to, from, to, today(), cid, e.user_id);
    out.tasks = { done: t.done || 0, on_time: t.on_time || 0, overdue: t.overdue || 0, open: t.open || 0 };
    out.deliveries = D.all("SELECT title, completed_at FROM tasks WHERE company_id=? AND assignee_user_id=? AND status='done' AND archived_at IS NULL AND date(completed_at,\'-3 hours\') BETWEEN ? AND ? ORDER BY completed_at DESC LIMIT 30", cid, e.user_id, from, to);
    if (ctx.modules.active.has('pdv')) out.pdv = D.get("SELECT count(*) n, COALESCE(sum(total_cents),0) total FROM pdv_sales WHERE company_id=? AND seller_user_id=? AND status='completed' AND date(created_at,\'-3 hours\') BETWEEN ? AND ?", cid, e.user_id, from, to);
    if (ctx.modules.active.has('operations')) out.service_orders = D.get("SELECT count(*) n FROM ops_orders WHERE company_id=? AND assigned_to=? AND status='delivered' AND date(delivered_at,'-3 hours') BETWEEN ? AND ?", cid, e.user_id, from, to).n;
  }
  out.goals = D.all('SELECT * FROM ppl_goals WHERE company_id=? AND employee_id=? AND archived_at IS NULL AND end_date >= ? AND start_date <= ? ORDER BY end_date', cid, e.id, from, to).map(goalRow);
  return out;
}

function register(on) {
  on('GET', '/people/setup', ctx => {
    need(ctx, 'people.view'); const cid = ctx.company.id;
    return { today: today(), statuses: STATUS, contracts: CONTRACT, kinds: KIND, feedback_kinds: FB,
      positions: D.all('SELECT * FROM ppl_positions WHERE company_id=? ORDER BY archived_at IS NOT NULL, name COLLATE NOCASE', cid),
      employees: D.all("SELECT id, name, status FROM ppl_employees WHERE company_id=? AND archived_at IS NULL ORDER BY name COLLATE NOCASE", cid),
      users: D.all("SELECT u.id, u.name FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.company_id=? AND m.status='active' ORDER BY u.name COLLATE NOCASE", cid),
      units: D.all('SELECT id, name FROM units WHERE company_id=? AND archived_at IS NULL ORDER BY is_primary DESC, name', cid),
      can: { manage: can(ctx, 'people.manage'), pay: can(ctx, 'people.pay'), finance: ctx.modules.active.has('finance') } };
  });
  /* ----- cargos ----- */
  const readPos = b => ({ name: V.str(b.name, { name: 'Cargo', required: true, max: 100 }), department: V.str(b.department, { name: 'Área', max: 80 }), description: V.str(b.description, { name: 'Descrição', max: 2000 }), responsibilities: V.str(b.responsibilities, { name: 'Responsabilidades', max: 4000 }) });
  on('POST', '/people/positions', async (ctx, req) => {
    need(ctx, 'people.manage'); const o = readPos(await readJson(req)), id = D.uuid(), t = D.now();
    try { D.run('INSERT INTO ppl_positions (id, company_id, name, department, description, responsibilities, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)', id, ctx.company.id, o.name, o.department, o.description, o.responsibilities, t, t); }
    catch (e) { if (/UNIQUE/.test(e.message)) fail(409, 'Já existe um cargo com esse nome'); throw e; }
    LOG(ctx, req, 'create', 'ppl_position', id, audit.diff(null, o)); return { id };
  });
  on('PUT', '/people/positions/:id', async (ctx, req, P) => {
    need(ctx, 'people.manage'); const old = D.get('SELECT * FROM ppl_positions WHERE id=? AND company_id=?', P.id, ctx.company.id); if (!old) fail(404, 'Cargo não encontrado');
    const b = await readJson(req);
    if (b.archive !== undefined) { D.run('UPDATE ppl_positions SET archived_at=?, updated_at=? WHERE id=?', b.archive ? D.now() : null, D.now(), old.id); LOG(ctx, req, b.archive ? 'archive' : 'restore', 'ppl_position', old.id); return { ok: true }; }
    const o = readPos(b);
    try { D.run('UPDATE ppl_positions SET name=?, department=?, description=?, responsibilities=?, updated_at=? WHERE id=?', o.name, o.department, o.description, o.responsibilities, D.now(), old.id); }
    catch (e) { if (/UNIQUE/.test(e.message)) fail(409, 'Já existe um cargo com esse nome'); throw e; }
    LOG(ctx, req, 'update', 'ppl_position', old.id, audit.diff(old, o)); return { ok: true };
  });

  /* ----- colaboradores ----- */
  on('GET', '/people/employees', (ctx, req) => {
    need(ctx, 'people.view'); const q = qs(req), cid = ctx.company.id, term = (q.get('q') || '').trim().slice(0, 80), st = q.get('status') || 'current';
    let where = 'e.company_id=? AND e.archived_at IS NULL'; const a = [cid];
    if (st === 'current') where += " AND e.status <> 'terminated'"; else if (STATUS[st]) { where += ' AND e.status=?'; a.push(st); }
    if (term) { where += ' AND (e.name LIKE ? OR p.name LIKE ? OR p.department LIKE ?)'; a.push(`%${term}%`, `%${term}%`, `%${term}%`); }
    return { rows: D.all(`SELECT e.*, p.name AS position, p.department, m.name AS manager, u.name AS user_name FROM ppl_employees e LEFT JOIN ppl_positions p ON p.id=e.position_id LEFT JOIN ppl_employees m ON m.id=e.manager_id LEFT JOIN users u ON u.id=e.user_id WHERE ${where} ORDER BY e.name COLLATE NOCASE`, ...a).map(e => ({ ...e, status_label: STATUS[e.status] })) };
  });
  on('GET', '/people/org', ctx => {
    need(ctx, 'people.view');
    return { rows: D.all("SELECT e.id, e.name, e.manager_id, e.status, p.name AS position, p.department FROM ppl_employees e LEFT JOIN ppl_positions p ON p.id=e.position_id WHERE e.company_id=? AND e.archived_at IS NULL AND e.status <> 'terminated' ORDER BY e.name COLLATE NOCASE", ctx.company.id) };
  });
  on('GET', '/people/employees/:id', (ctx, req, P) => {
    need(ctx, 'people.view'); const e = getEmp(ctx, P.id), cid = ctx.company.id, q = qs(req);
    const to = V.date(q.get('to'), 'Até') || today(), from = V.date(q.get('from'), 'De') || new Date(Date.parse(to) - 89 * 864e5).toISOString().slice(0, 10);
    return { ...e, status_label: STATUS[e.status], position: e.position_id ? D.get('SELECT * FROM ppl_positions WHERE id=?', e.position_id) : null,
      manager: e.manager_id ? D.get('SELECT id, name FROM ppl_employees WHERE id=?', e.manager_id) : null,
      reports: D.all('SELECT id, name FROM ppl_employees WHERE manager_id=? AND archived_at IS NULL ORDER BY name', e.id),
      meetings: D.all('SELECT m.*, u.name AS author FROM ppl_meetings m LEFT JOIN users u ON u.id=m.created_by WHERE m.company_id=? AND m.employee_id=? AND m.archived_at IS NULL ORDER BY m.date DESC LIMIT 30', cid, e.id),
      feedbacks: D.all('SELECT f.*, u.name AS author FROM ppl_feedbacks f LEFT JOIN users u ON u.id=f.created_by WHERE f.company_id=? AND f.employee_id=? AND f.archived_at IS NULL ORDER BY f.created_at DESC LIMIT 50', cid, e.id),
      trainings: D.all('SELECT * FROM ppl_trainings WHERE company_id=? AND employee_id=? AND archived_at IS NULL ORDER BY completed_date DESC', cid, e.id).map(t => ({ ...t, expired: !!(t.expires_date && t.expires_date < today()) })),
      commissions: can(ctx, 'people.pay') ? D.all('SELECT * FROM ppl_commissions WHERE company_id=? AND employee_id=? ORDER BY reference_date DESC LIMIT 50', cid, e.id) : null,
      performance: performance(ctx, e, from, to) };
  });
  on('POST', '/people/employees', async (ctx, req) => {
    need(ctx, 'people.manage'); const o = readEmployee(ctx, await readJson(req)), id = D.uuid(), t = D.now();
    try { D.run(`INSERT INTO ppl_employees (id, company_id, ${ECOLS.join(',')}, created_at, updated_at) VALUES (?,?,${ECOLS.map(() => '?').join(',')},?,?)`, id, ctx.company.id, ...ECOLS.map(k => o[k]), t, t); }
    catch (e) { if (/UNIQUE/.test(e.message)) fail(409, 'Esse usuário já está ligado a outro colaborador'); throw e; }
    LOG(ctx, req, 'create', 'ppl_employee', id, audit.diff(null, o)); return { id };
  });
  on('PUT', '/people/employees/:id', async (ctx, req, P) => {
    need(ctx, 'people.manage'); const old = getEmp(ctx, P.id), o = readEmployee(ctx, await readJson(req), old.id);
    try { D.run(`UPDATE ppl_employees SET ${ECOLS.map(k => k + '=?').join(',')}, updated_at=? WHERE id=?`, ...ECOLS.map(k => o[k]), D.now(), old.id); }
    catch (e) { if (/UNIQUE/.test(e.message)) fail(409, 'Esse usuário já está ligado a outro colaborador'); throw e; }
    LOG(ctx, req, 'update', 'ppl_employee', old.id, audit.diff(old, o)); return { ok: true };
  });
  on('POST', '/people/employees/:id/archive', async (ctx, req, P) => {
    need(ctx, 'people.manage'); const e = getEmp(ctx, P.id), b = await readJson(req);
    D.tx(() => { D.run('UPDATE ppl_employees SET archived_at=?, updated_at=? WHERE id=?', b.restore ? null : D.now(), D.now(), e.id); if (!b.restore) D.run('UPDATE ppl_employees SET manager_id=?, updated_at=? WHERE manager_id=?', e.manager_id, D.now(), e.id); });
    LOG(ctx, req, b.restore ? 'restore' : 'archive', 'ppl_employee', e.id); return { ok: true };
  });

  /* ----- reuniões, feedbacks e treinamentos ----- */
  const sub = {
    meetings: { table: 'ppl_meetings', read: b => ({ date: V.date(b.date, 'Data') || today(), notes: V.str(b.notes, { name: 'Anotações', max: 4000 }), next_steps: V.str(b.next_steps, { name: 'Próximos passos', max: 2000 }) }) },
    feedbacks: { table: 'ppl_feedbacks', read: b => ({ kind: V.oneOf(b.kind, Object.keys(FB), 'Tipo', 'neutral'), text: V.str(b.text, { name: 'Feedback', required: true, max: 2000 }) }) },
    trainings: { table: 'ppl_trainings', read: b => { const o = { title: V.str(b.title, { name: 'Treinamento', required: true, max: 160 }), provider: V.str(b.provider, { name: 'Instituição', max: 120 }), hours: int(b.hours, 'Carga horária', { max: 10000 }), completed_date: V.date(b.completed_date, 'Conclusão'), expires_date: V.date(b.expires_date, 'Validade') }; if (o.completed_date && o.expires_date && o.expires_date < o.completed_date) fail(400, 'A validade precisa ser depois da conclusão'); return o; } },
  };
  for (const [path, S] of Object.entries(sub)) {
    on('POST', `/people/employees/:id/${path}`, async (ctx, req, P) => {
      need(ctx, 'people.manage'); const e = getEmp(ctx, P.id), o = S.read(await readJson(req)), id = D.uuid(), cols = Object.keys(o);
      D.run(`INSERT INTO ${S.table} (id, company_id, employee_id, ${cols.join(',')}, created_by, created_at) VALUES (?,?,?,${cols.map(() => '?').join(',')},?,?)`, id, ctx.company.id, e.id, ...cols.map(k => o[k]), ctx.user.id, D.now());
      LOG(ctx, req, 'create', S.table, id, audit.diff(null, o)); return { id };
    });
    on('POST', `/people/${path}/:id/archive`, (ctx, req, P) => {
      need(ctx, 'people.manage'); const r = D.run(`UPDATE ${S.table} SET archived_at=? WHERE id=? AND company_id=? AND archived_at IS NULL`, D.now(), P.id, ctx.company.id); if (!r.changes) fail(404, 'Registro não encontrado');
      LOG(ctx, req, 'archive', S.table, P.id); return { ok: true };
    });
  }

  /* ----- metas ----- */
  on('GET', '/people/goals', (ctx, req) => {
    need(ctx, 'people.view'); const q = qs(req), st = q.get('status') || 'current', a = [ctx.company.id];
    let where = 'g.company_id=? AND g.archived_at IS NULL';
    if (st === 'current') { where += ' AND g.end_date >= ?'; a.push(today()); } else if (st === 'past') { where += ' AND g.end_date < ?'; a.push(today()); }
    return { rows: D.all(`SELECT g.*, e.name AS employee FROM ppl_goals g LEFT JOIN ppl_employees e ON e.id=g.employee_id WHERE ${where} ORDER BY g.employee_id IS NOT NULL, g.end_date, g.title`, ...a).map(goalRow) };
  });
  on('POST', '/people/goals', async (ctx, req) => {
    need(ctx, 'people.manage'); const o = readGoal(ctx, await readJson(req)), id = D.uuid(), t = D.now(), cols = Object.keys(o);
    D.run(`INSERT INTO ppl_goals (id, company_id, ${cols.join(',')}, created_by, created_at, updated_at) VALUES (?,?,${cols.map(() => '?').join(',')},?,?,?)`, id, ctx.company.id, ...cols.map(k => o[k]), ctx.user.id, t, t);
    LOG(ctx, req, 'create', 'ppl_goal', id, audit.diff(null, o)); return { id };
  });
  on('PUT', '/people/goals/:id', async (ctx, req, P) => {
    need(ctx, 'people.manage'); const old = D.get('SELECT * FROM ppl_goals WHERE id=? AND company_id=?', P.id, ctx.company.id); if (!old) fail(404, 'Meta não encontrada');
    const b = await readJson(req);
    if (b.archive) { D.run('UPDATE ppl_goals SET archived_at=?, updated_at=? WHERE id=?', D.now(), D.now(), old.id); LOG(ctx, req, 'archive', 'ppl_goal', old.id); return { ok: true }; }
    const o = readGoal(ctx, { ...old, ...b }), cols = Object.keys(o);
    D.run(`UPDATE ppl_goals SET ${cols.map(k => k + '=?').join(',')}, updated_at=? WHERE id=?`, ...cols.map(k => o[k]), D.now(), old.id);
    LOG(ctx, req, 'update', 'ppl_goal', old.id, audit.diff(old, o)); return { ok: true };
  });

  /* ----- comissões e repasses ----- */
  on('GET', '/people/commissions', (ctx, req) => {
    need(ctx, 'people.pay'); const q = qs(req), st = q.get('status') || 'pending', a = [ctx.company.id];
    let where = 'c.company_id=?'; if (['pending', 'paid', 'canceled'].includes(st)) { where += ' AND c.status=?'; a.push(st); }
    const rows = D.all(`SELECT c.*, e.name AS employee FROM ppl_commissions c JOIN ppl_employees e ON e.id=c.employee_id WHERE ${where} ORDER BY c.reference_date DESC, c.created_at DESC LIMIT 300`, ...a);
    return { rows: rows.map(r => ({ ...r, kind_label: KIND[r.kind] })), pending_cents: D.get("SELECT COALESCE(sum(amount_cents),0) v FROM ppl_commissions WHERE company_id=? AND status='pending'", ctx.company.id).v,
      accounts: ctx.modules.active.has('finance') ? D.all('SELECT id, name FROM fin_accounts WHERE company_id=? AND archived_at IS NULL ORDER BY name', ctx.company.id) : [] };
  });
  on('POST', '/people/commissions', async (ctx, req) => {
    need(ctx, 'people.pay'); const b = await readJson(req), e = getEmp(ctx, b.employee_id);
    const o = { employee_id: e.id, kind: V.oneOf(b.kind, Object.keys(KIND), 'Tipo', 'commission'), description: V.str(b.description, { name: 'Descrição', required: true, max: 200 }),
      reference_date: V.date(b.reference_date, 'Referência') || today(), base_cents: int(b.base_cents, 'Base'), rate_bp: int(b.rate_bp, 'Percentual', { max: 10000 }), amount_cents: int(b.amount_cents, 'Valor') };
    // com base e percentual, o valor é calculado pelo sistema
    if (o.base_cents !== null && o.rate_bp !== null) o.amount_cents = Math.round(o.base_cents * o.rate_bp / 10000);
    if (!o.amount_cents) fail(400, 'Informe o valor (ou a base e o percentual)');
    const id = D.uuid(), cols = Object.keys(o);
    D.run(`INSERT INTO ppl_commissions (id, company_id, ${cols.join(',')}, created_by, created_at) VALUES (?,?,${cols.map(() => '?').join(',')},?,?)`, id, ctx.company.id, ...cols.map(k => o[k]), ctx.user.id, D.now());
    LOG(ctx, req, 'create', 'ppl_commission', id, audit.diff(null, o)); return { id, amount_cents: o.amount_cents };
  });
  on('POST', '/people/commissions/:id/pay', async (ctx, req, P) => {
    need(ctx, 'people.pay'); const cid = ctx.company.id, c = D.get('SELECT c.*, e.name AS employee FROM ppl_commissions c JOIN ppl_employees e ON e.id=c.employee_id WHERE c.id=? AND c.company_id=?', P.id, cid);
    if (!c) fail(404, 'Lançamento não encontrado'); if (c.status !== 'pending') fail(409, 'Este lançamento não está pendente');
    const b = await readJson(req), date = V.date(b.date, 'Data do pagamento') || today();
    let fin = null;
    D.tx(() => {
      if (ctx.modules.active.has('finance') && b.finance !== false) {
        const F = require('./finance'); F.ensureSetup(ctx);
        let acc = b.account_id && D.get('SELECT id FROM fin_accounts WHERE id=? AND company_id=? AND archived_at IS NULL', b.account_id, cid) ? b.account_id : null;
        if (!acc) acc = (D.get("SELECT id FROM fin_accounts WHERE company_id=? AND archived_at IS NULL ORDER BY kind='cash' DESC, created_at LIMIT 1", cid) || {}).id || null;
        const cat = D.get("SELECT id FROM fin_categories WHERE company_id=? AND kind='expense' AND (name LIKE 'Comiss%' OR name LIKE 'Salár%' OR name LIKE 'Pessoal%') AND archived_at IS NULL ORDER BY name LIKE 'Comiss%' DESC LIMIT 1", cid);
        fin = D.uuid(); const t = D.now();
        D.run(`INSERT INTO fin_entries (id, company_id, kind, description, amount_cents, due_date, competence_date, paid_date, account_id, category_id, document, notes, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          fin, cid, 'expense', `${KIND[c.kind]} · ${c.employee} · ${c.description}`.slice(0, 200), c.amount_cents, date, c.reference_date, date, acc, cat ? cat.id : null, 'People', 'Gerado pelo BOUT People', ctx.user.id, t, t);
      }
      D.run("UPDATE ppl_commissions SET status='paid', paid_at=?, fin_entry_id=? WHERE id=?", D.now(), fin, c.id);
    });
    LOG(ctx, req, 'pay', 'ppl_commission', c.id, { status: ['pending', 'paid'] }); return { ok: true, fin_entry_id: fin };
  });
  on('POST', '/people/commissions/:id/cancel', (ctx, req, P) => {
    need(ctx, 'people.pay'); const r = D.run("UPDATE ppl_commissions SET status='canceled' WHERE id=? AND company_id=? AND status='pending'", P.id, ctx.company.id); if (!r.changes) fail(409, 'Só lançamentos pendentes podem ser cancelados');
    LOG(ctx, req, 'cancel', 'ppl_commission', P.id); return { ok: true };
  });
}

function summary(ctx) {
  const cid = ctx.company.id, t = today();
  const st = D.all("SELECT status, count(*) n FROM ppl_employees WHERE company_id=? AND archived_at IS NULL GROUP BY status", cid);
  const goals = D.all('SELECT * FROM ppl_goals WHERE company_id=? AND archived_at IS NULL AND start_date <= ? AND end_date >= ?', cid, t, t).map(goalRow);
  return { employees: Object.fromEntries(st.map(r => [r.status, r.n])), goals_active: goals.length, goals_done: goals.filter(g => g.done).length,
    trainings_expired: D.get("SELECT count(*) n FROM ppl_trainings tr JOIN ppl_employees e ON e.id=tr.employee_id WHERE tr.company_id=? AND tr.archived_at IS NULL AND e.archived_at IS NULL AND e.status <> 'terminated' AND tr.expires_date < ?", cid, t).n,
    commissions_pending_cents: D.get("SELECT COALESCE(sum(amount_cents),0) v FROM ppl_commissions WHERE company_id=? AND status='pending'", cid).v };
}
module.exports = { register, summary, today };
