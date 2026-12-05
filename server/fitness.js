'use strict';
// BOUT Personal (perfil Personal trainer): alunos, fichas A/B com versão (publicar uma versão nova nunca altera o que já
// foi executado), treinos previstos por data e execução registrada pelo aluno no link dele ou pelo personal.
// Cada série guarda a carga prescrita e a carga feita lado a lado. O link do aluno só enxerga o treino dele.
// A gravação de cada série é idempotente (mesmo id do celular = mesma série): reenviar depois de cair a internet não duplica.
const crypto = require('crypto');
const D = require('./db');
const { fail, readJson, ipOf, rateLimit, send, V } = require('./http');
const { can, need } = require('./access');
const audit = require('./audit');

const TZ = -3 * 36e5;
const today = () => new Date(Date.now() + TZ).toISOString().slice(0, 10);
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const sha = t => crypto.createHash('sha256').update(t).digest('hex');
const LOG = (ctx, req, action, entity, id, changes) => audit.log({ companyId: ctx.company.id, userId: ctx.user.id, action, entity, entityId: id, changes, ip: ipOf(req) });
const qs = req => new URL(req.url, 'http://x').searchParams;
const UNITS = { kg: 'kg', lb: 'lb', placa: 'placa', corporal: 'peso corporal' };
const isUuid = v => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
// carga digitada ("16", "16,5", "16.5") → × 100
function load(v, name = 'Carga') {
  if (v === undefined || v === null || v === '') return null;
  const s = String(v).trim().replace(',', '.'); if (!/^\d{1,4}(\.\d{1,2})?$/.test(s)) fail(400, `${name} inválida`);
  return Math.round(Number(s) * 100);
}
const fmtLoad = (x, u) => (x === null || x === undefined ? (u === 'corporal' ? 'peso corporal' : '—') : `${(x / 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 })} ${UNITS[u] || u}`);

/* ---------- leitura ---------- */
const getStudent = (ctx, id) => { const s = D.get('SELECT st.*, c.name, c.phone FROM fit_students st JOIN customers c ON c.id=st.customer_id WHERE st.id=? AND st.company_id=?', id, ctx.company.id); if (!s) fail(404, 'Aluno não encontrado'); return s; };
const getPlan = (ctx, id) => { const p = D.get('SELECT * FROM fit_plans WHERE id=? AND company_id=?', id, ctx.company.id); if (!p) fail(404, 'Ficha não encontrada'); return p; };
function planFull(p) {
  const workouts = D.all('SELECT * FROM fit_workouts WHERE plan_id=? ORDER BY sort, label', p.id).map(w => ({ ...w,
    exercises: D.all('SELECT * FROM fit_exercises WHERE workout_id=? ORDER BY sort', w.id).map(e => ({ ...e, load_label: fmtLoad(e.load_x100, e.load_unit) })) }));
  return { ...p, workouts };
}
const currentPlan = studentId => D.get("SELECT * FROM fit_plans WHERE student_id=? AND status='published' ORDER BY version DESC LIMIT 1", studentId);
function execFull(e) {
  if (!e) return null;
  const sets = D.all('SELECT * FROM fit_execution_sets WHERE execution_id=? ORDER BY saved_at', e.id);
  const ex = D.all('SELECT * FROM fit_exercises WHERE workout_id=? ORDER BY sort', e.workout_id).map(x => ({ id: x.id, name: x.name, sets: x.sets, reps: x.reps, load_x100: x.load_x100, load_unit: x.load_unit, load_label: fmtLoad(x.load_x100, x.load_unit),
    done: sets.filter(s => s.exercise_id === x.id).sort((a, b) => a.set_no - b.set_no).map(s => ({ set_no: s.set_no, reps_done: s.reps_done, load_done_x100: s.load_done_x100, prescribed_load_x100: s.prescribed_load_x100, prescribed_reps: s.prescribed_reps,
      load_done_label: fmtLoad(s.load_done_x100, s.load_unit), prescribed_label: fmtLoad(s.prescribed_load_x100, s.load_unit), done: !!s.done, note: s.note, saved_at: s.saved_at })) }));
  const w = D.get('SELECT label, name FROM fit_workouts WHERE id=?', e.workout_id) || {};
  return { ...e, workout_label: w.label, workout_name: w.name, exercises: ex, sets_done: sets.filter(s => s.done).length, sets_total: ex.reduce((a, x) => a + x.sets, 0) };
}

/* ---------- ficha: leitura e gravação ---------- */
function readWorkouts(b) {
  const W = Array.isArray(b.workouts) ? b.workouts.slice(0, 7) : [];
  if (!W.length) fail(400, 'Monte pelo menos um treino (ex.: A)');
  return W.map((w, i) => {
    const label = V.str(w.label, { name: 'Treino', required: true, max: 10 }), ex = Array.isArray(w.exercises) ? w.exercises.slice(0, 40) : [];
    if (!ex.length) fail(400, `O treino ${label} precisa de pelo menos um exercício`);
    return { label, name: V.str(w.name, { name: 'Nome do treino', max: 80 }), sort: i, exercises: ex.map((e, j) => {
      const sets = Number(e.sets); if (!Number.isInteger(sets) || sets < 1 || sets > 20) fail(400, `Séries inválidas em ${e.name || 'exercício'}`);
      return { name: V.str(e.name, { name: 'Exercício', required: true, max: 120 }), sets, reps: V.str(String(e.reps ?? ''), { name: 'Repetições', required: true, max: 20 }),
        load_x100: load(e.load, `Carga de ${e.name || 'exercício'}`), load_unit: V.oneOf(e.load_unit || 'kg', Object.keys(UNITS), 'Unidade da carga'),
        rest_s: e.rest_s === undefined || e.rest_s === null || e.rest_s === '' ? null : Math.max(0, Math.min(900, parseInt(e.rest_s, 10) || 0)), notes: V.str(e.notes, { name: 'Observação', max: 300 }), sort: j };
    }) };
  });
}
function writeWorkouts(cid, planId, W) {
  D.run('DELETE FROM fit_workouts WHERE plan_id=?', planId);   // só em rascunho: versões publicadas nunca mudam
  for (const w of W) {
    const wid = D.uuid(); D.run('INSERT INTO fit_workouts (id, company_id, plan_id, label, name, sort) VALUES (?,?,?,?,?,?)', wid, cid, planId, w.label, w.name, w.sort);
    for (const e of w.exercises) D.run('INSERT INTO fit_exercises (id, company_id, workout_id, name, sets, reps, load_x100, load_unit, rest_s, notes, sort) VALUES (?,?,?,?,?,?,?,?,?,?,?)', D.uuid(), cid, wid, e.name, e.sets, e.reps, e.load_x100, e.load_unit, e.rest_s, e.notes, e.sort);
  }
}

/* ---------- execução (aluno ou personal) ---------- */
// Grava uma série; cria a execução do dia se ainda não existir. Repetir o mesmo envio não duplica nada.
function saveSet(cid, st, b, source) {
  const date = V.date(b.date, 'Data') || fail(400, 'Data obrigatória');
  if (date > today()) fail(400, 'Não dá para registrar treino de um dia que ainda não chegou');
  if (date < addDays(today(), -60)) fail(400, 'Registro muito antigo');
  let ex = D.get('SELECT * FROM fit_executions WHERE student_id=? AND date=? AND workout_id=?', st.id, date, b.workout_id);
  if (!ex && b.execution_id && isUuid(b.execution_id)) ex = D.get('SELECT * FROM fit_executions WHERE id=? AND student_id=?', b.execution_id, st.id);
  let plan;
  if (ex) plan = D.get('SELECT * FROM fit_plans WHERE id=?', ex.plan_id);   // execução já começada segue a versão em que começou
  else {
    plan = currentPlan(st.id); if (!plan) fail(409, 'Nenhuma ficha publicada para este aluno');
    if (!D.get('SELECT 1 FROM fit_workouts WHERE id=? AND plan_id=?', b.workout_id, plan.id)) fail(404, 'Treino não encontrado na ficha atual');
  }
  const exercise = D.get('SELECT e.* FROM fit_exercises e JOIN fit_workouts w ON w.id=e.workout_id WHERE e.id=? AND w.id=? AND w.plan_id=?', b.exercise_id, ex ? ex.workout_id : b.workout_id, plan.id);
  if (!exercise) fail(404, 'Exercício não encontrado neste treino');
  const setNo = Number(b.set_no); if (!Number.isInteger(setNo) || setNo < 1 || setNo > exercise.sets) fail(400, 'Série inválida');
  const reps = b.reps_done === undefined || b.reps_done === null || b.reps_done === '' ? null : Number(b.reps_done);
  if (reps !== null && !(Number.isInteger(reps) && reps >= 0 && reps <= 500)) fail(400, 'Repetições inválidas');
  const loadDone = load(b.load_done), t = D.now();
  D.tx(() => {
    if (!ex) {
      const id = b.execution_id && isUuid(b.execution_id) && !D.get('SELECT 1 FROM fit_executions WHERE id=?', b.execution_id) ? b.execution_id : D.uuid();
      const sch = D.get("SELECT id FROM fit_schedule WHERE student_id=? AND date=? AND workout_id=? AND status<>'canceled'", st.id, date, b.workout_id);
      D.run("INSERT INTO fit_executions (id, company_id, student_id, plan_id, plan_version, workout_id, schedule_id, date, status, source, started_at, updated_at) VALUES (?,?,?,?,?,?,?,?,'in_progress',?,?,?)", id, cid, st.id, plan.id, plan.version, b.workout_id, sch ? sch.id : null, date, source, t, t);
      ex = D.get('SELECT * FROM fit_executions WHERE id=?', id);
    }
    // prescrito fica congelado na primeira gravação da série; o feito pode ser corrigido
    D.run(`INSERT INTO fit_execution_sets (id, company_id, execution_id, exercise_id, set_no, prescribed_reps, prescribed_load_x100, load_unit, reps_done, load_done_x100, done, note, saved_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(execution_id, exercise_id, set_no) DO UPDATE SET reps_done=excluded.reps_done, load_done_x100=excluded.load_done_x100, done=excluded.done, note=excluded.note, saved_at=excluded.saved_at`,
      D.uuid(), cid, ex.id, exercise.id, setNo, exercise.reps, exercise.load_x100, exercise.load_unit, reps, loadDone, b.done === false ? 0 : 1, V.str(b.note, { name: 'Observação', max: 300 }), t);
    D.run('UPDATE fit_executions SET updated_at=? WHERE id=?', t, ex.id);
  });
  return { execution_id: ex.id, saved_at: t, date, set_no: setNo, exercise_id: exercise.id, load_done_x100: loadDone, prescribed_load_x100: exercise.load_x100 };
}
function finish(cid, st, b) {
  const ex = b.execution_id ? D.get('SELECT * FROM fit_executions WHERE id=? AND student_id=?', b.execution_id, st.id) : D.get('SELECT * FROM fit_executions WHERE student_id=? AND date=? AND workout_id=?', st.id, b.date, b.workout_id);
  if (!ex) fail(404, 'Registre pelo menos uma série antes de concluir');
  D.tx(() => {
    D.run("UPDATE fit_executions SET status='done', finished_at=COALESCE(finished_at, ?), notes=COALESCE(?, notes), updated_at=? WHERE id=?", D.now(), V.str(b.notes, { name: 'Observação', max: 1000 }), D.now(), ex.id);
    D.run("UPDATE fit_schedule SET status='done' WHERE student_id=? AND date=? AND workout_id=? AND status='planned'", st.id, ex.date, ex.workout_id);
  });
  return execFull(D.get('SELECT * FROM fit_executions WHERE id=?', ex.id));
}

function register(on) {
  on('GET', '/fitness/setup', ctx => { need(ctx, 'fitness.view'); return { today: today(), units: UNITS, can: { manage: can(ctx, 'fitness.manage') } }; });

  // Painel Hoje: alunos do dia, treinos concluídos e execuções pendentes (cada um abre o registro filtrado)
  on('GET', '/fitness/today', ctx => {
    need(ctx, 'fitness.view'); const cid = ctx.company.id, d = today();
    const day = D.all(`SELECT s.id, s.student_id, s.status, w.label, w.name AS workout, c.name AS student, (SELECT e.id FROM fit_executions e WHERE e.student_id=s.student_id AND e.date=s.date AND e.workout_id=s.workout_id) AS execution_id,
      (SELECT e.status FROM fit_executions e WHERE e.student_id=s.student_id AND e.date=s.date AND e.workout_id=s.workout_id) AS exec_status
      FROM fit_schedule s JOIN fit_workouts w ON w.id=s.workout_id JOIN fit_students st ON st.id=s.student_id JOIN customers c ON c.id=st.customer_id WHERE s.company_id=? AND s.date=? AND s.status<>'canceled' ORDER BY c.name COLLATE NOCASE`, cid, d);
    const pending = D.all(`SELECT e.id, e.date, e.student_id, c.name AS student, w.label FROM fit_executions e JOIN fit_students st ON st.id=e.student_id JOIN customers c ON c.id=st.customer_id JOIN fit_workouts w ON w.id=e.workout_id
      WHERE e.company_id=? AND e.status='in_progress' ORDER BY e.date DESC LIMIT 50`, cid);
    const done = D.all(`SELECT e.id, e.student_id, c.name AS student, w.label FROM fit_executions e JOIN fit_students st ON st.id=e.student_id JOIN customers c ON c.id=st.customer_id JOIN fit_workouts w ON w.id=e.workout_id
      WHERE e.company_id=? AND e.status='done' AND e.date=?`, cid, d);
    return { day: d, updated_at: D.now(), students_today: day, done, pending };
  });

  /* ----- alunos ----- */
  on('GET', '/fitness/students', (ctx, req) => {
    need(ctx, 'fitness.view'); const cid = ctx.company.id, term = (qs(req).get('q') || '').trim().slice(0, 80);
    return { rows: D.all(`SELECT st.id, st.customer_id, st.goal, st.status, st.token_created_at, c.name, c.phone,
        (SELECT version FROM fit_plans p WHERE p.student_id=st.id AND p.status='published' ORDER BY version DESC LIMIT 1) AS plan_version,
        (SELECT count(*) FROM fit_plans p WHERE p.student_id=st.id AND p.status='draft') AS drafts,
        (SELECT max(date) FROM fit_executions e WHERE e.student_id=st.id) AS last_workout
      FROM fit_students st JOIN customers c ON c.id=st.customer_id WHERE st.company_id=? AND st.archived_at IS NULL ${term ? 'AND ' + D.matchSql('c.name', 'c.phone') : ''} ORDER BY c.name COLLATE NOCASE LIMIT 500`, cid, ...(term ? [term] : [])) };
  });
  on('POST', '/fitness/students', async (ctx, req) => {
    need(ctx, 'fitness.manage'); const cid = ctx.company.id, b = await readJson(req), t = D.now();
    let customer = b.customer_id ? D.get('SELECT id, name FROM customers WHERE id=? AND company_id=?', b.customer_id, cid) : null;
    if (b.customer_id && !customer) fail(400, 'Cliente inválido');
    if (!customer) { const name = V.str(b.name, { name: 'Nome do aluno', required: true, max: 120 }); customer = { id: D.uuid(), name };
      D.run('INSERT INTO customers (id, company_id, name, phone, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?)', customer.id, cid, name, V.str(b.phone, { name: 'WhatsApp', max: 30 }), ctx.user.id, t, t); }
    if (D.get('SELECT 1 FROM fit_students WHERE company_id=? AND customer_id=?', cid, customer.id)) fail(409, 'Este cliente já é aluno');
    const id = D.uuid();
    D.run('INSERT INTO fit_students (id, company_id, customer_id, trainer_user_id, goal, notes, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)', id, cid, customer.id, ctx.user.id, V.str(b.goal, { name: 'Objetivo', max: 300 }), V.str(b.notes, { name: 'Observações', max: 2000 }), ctx.user.id, t, t);
    LOG(ctx, req, 'create', 'fit_student', id, { aluno: customer.name }); return { id };
  });
  on('GET', '/fitness/students/:id', (ctx, req, P) => {
    need(ctx, 'fitness.view'); const st = getStudent(ctx, P.id), cur = currentPlan(st.id);
    return { ...st, token_hash: undefined, has_link: !!st.token_hash,
      plans: D.all('SELECT id, name, version, status, published_at, created_at, based_on FROM fit_plans WHERE student_id=? ORDER BY version DESC, created_at DESC', st.id),
      current: cur ? planFull(cur) : null,
      schedule: D.all("SELECT s.id, s.date, s.status, w.label FROM fit_schedule s JOIN fit_workouts w ON w.id=s.workout_id WHERE s.student_id=? AND s.date BETWEEN ? AND ? ORDER BY s.date", st.id, addDays(today(), -14), addDays(today(), 28)),
      executions: D.all('SELECT id FROM fit_executions WHERE student_id=? ORDER BY date DESC, started_at DESC LIMIT 20', st.id).map(e => execFull(D.get('SELECT * FROM fit_executions WHERE id=?', e.id))) };
  });
  // Link do aluno: gera um link novo (o anterior deixa de funcionar). O link só é mostrado nesta resposta.
  on('POST', '/fitness/students/:id/link', (ctx, req, P) => {
    need(ctx, 'fitness.manage'); const st = getStudent(ctx, P.id), tk = crypto.randomBytes(24).toString('base64url');
    D.run('UPDATE fit_students SET token_hash=?, token_created_at=?, updated_at=? WHERE id=?', sha(tk), D.now(), D.now(), st.id);
    LOG(ctx, req, 'link', 'fit_student', st.id); return { url: `${(process.env.PUBLIC_URL || '').replace(/\/$/, '')}/treino/${tk}`, token: tk };
  });

  /* ----- fichas: rascunho → publicar (versão nova); editar cria rascunho a partir da publicada ----- */
  on('POST', '/fitness/students/:id/plans', async (ctx, req, P) => {
    need(ctx, 'fitness.manage'); const st = getStudent(ctx, P.id), b = await readJson(req), W = readWorkouts(b), id = D.uuid(), t = D.now();
    const version = (D.get('SELECT max(version) v FROM fit_plans WHERE student_id=?', st.id).v || 0) + 1;
    D.tx(() => { D.run("INSERT INTO fit_plans (id, company_id, student_id, name, version, status, notes, created_by, created_at, updated_at) VALUES (?,?,?,?,?,'draft',?,?,?,?)", id, ctx.company.id, st.id, V.str(b.name, { name: 'Nome da ficha', required: true, max: 120 }), version, V.str(b.notes, { name: 'Observações', max: 2000 }), ctx.user.id, t, t); writeWorkouts(ctx.company.id, id, W); });
    LOG(ctx, req, 'create', 'fit_plan', id, { aluno: st.name, versao: version }); return { id, version };
  });
  on('GET', '/fitness/plans/:id', (ctx, req, P) => { need(ctx, 'fitness.view'); return planFull(getPlan(ctx, P.id)); });
  on('PUT', '/fitness/plans/:id', async (ctx, req, P) => {
    need(ctx, 'fitness.manage'); const p = getPlan(ctx, P.id); if (p.status !== 'draft') fail(409, 'Ficha publicada não muda. Use "Editar" para criar a próxima versão.');
    const b = await readJson(req), W = readWorkouts(b);
    D.tx(() => { D.run('UPDATE fit_plans SET name=?, notes=?, updated_at=? WHERE id=?', V.str(b.name, { name: 'Nome da ficha', required: true, max: 120 }), V.str(b.notes, { name: 'Observações', max: 2000 }), D.now(), p.id); writeWorkouts(ctx.company.id, p.id, W); });
    LOG(ctx, req, 'update', 'fit_plan', p.id); return { ok: true };
  });
  on('POST', '/fitness/plans/:id/publish', (ctx, req, P) => {
    need(ctx, 'fitness.manage'); const p = getPlan(ctx, P.id); if (p.status !== 'draft') fail(409, 'Só um rascunho pode ser publicado');
    D.tx(() => {
      D.run("UPDATE fit_plans SET status='replaced', updated_at=? WHERE student_id=? AND status='published'", D.now(), p.student_id);
      D.run("UPDATE fit_plans SET status='published', published_at=?, published_by=?, updated_at=? WHERE id=?", D.now(), ctx.user.id, D.now(), p.id);
      // treinos previstos daqui para frente passam para a ficha nova (mesmo rótulo A/B); o que já passou fica como estava
      for (const s of D.all("SELECT s.id, w.label FROM fit_schedule s JOIN fit_workouts w ON w.id=s.workout_id WHERE s.student_id=? AND s.status='planned' AND s.date >= ?", p.student_id, today())) {
        const nw = D.get('SELECT id FROM fit_workouts WHERE plan_id=? AND label=?', p.id, s.label);
        if (nw && !D.get("SELECT 1 FROM fit_executions e JOIN fit_schedule x ON x.id=? WHERE e.student_id=x.student_id AND e.date=x.date AND e.workout_id=x.workout_id", s.id)) D.run('UPDATE OR IGNORE fit_schedule SET plan_id=?, workout_id=? WHERE id=?', p.id, nw.id, s.id);
      }
    });
    LOG(ctx, req, 'publish', 'fit_plan', p.id, { versao: p.version }); return { ok: true, version: p.version };
  });
  on('POST', '/fitness/plans/:id/edit', (ctx, req, P) => {
    need(ctx, 'fitness.manage'); const p = getPlan(ctx, P.id); if (p.status === 'draft') return { id: p.id, version: p.version };
    const ex = D.get("SELECT id, version FROM fit_plans WHERE student_id=? AND status='draft' LIMIT 1", p.student_id); if (ex) return ex;
    const full = planFull(p), id = D.uuid(), t = D.now(), version = (D.get('SELECT max(version) v FROM fit_plans WHERE student_id=?', p.student_id).v || 0) + 1;
    D.tx(() => { D.run("INSERT INTO fit_plans (id, company_id, student_id, name, version, status, based_on, notes, created_by, created_at, updated_at) VALUES (?,?,?,?,?,'draft',?,?,?,?,?)", id, ctx.company.id, p.student_id, p.name, version, p.id, p.notes, ctx.user.id, t, t);
      writeWorkouts(ctx.company.id, id, full.workouts.map(w => ({ ...w, exercises: w.exercises }))); });
    LOG(ctx, req, 'new_version', 'fit_plan', id, { a_partir_de: p.version, versao: version }); return { id, version };
  });

  /* ----- treinos previstos ----- */
  on('POST', '/fitness/students/:id/schedule', async (ctx, req, P) => {
    need(ctx, 'fitness.manage'); const st = getStudent(ctx, P.id), b = await readJson(req), plan = currentPlan(st.id); if (!plan) fail(409, 'Publique a ficha antes de marcar os treinos');
    const items = Array.isArray(b.items) ? b.items.slice(0, 120) : []; if (!items.length) fail(400, 'Escolha os dias e os treinos');
    let n = 0;
    D.tx(() => { for (const it of items) {
      const date = V.date(it.date, 'Data') || fail(400, 'Data inválida'); const w = D.get('SELECT id FROM fit_workouts WHERE plan_id=? AND (id=? OR label=?)', plan.id, it.workout_id || '', it.label || ''); if (!w) fail(400, 'Treino inválido');
      n += D.run('INSERT OR IGNORE INTO fit_schedule (id, company_id, student_id, plan_id, workout_id, date, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)', D.uuid(), ctx.company.id, st.id, plan.id, w.id, date, ctx.user.id, D.now()).changes;
    } });
    LOG(ctx, req, 'schedule', 'fit_student', st.id, { treinos: n }); return { created: n };
  });
  on('POST', '/fitness/schedule/:id/cancel', (ctx, req, P) => {
    need(ctx, 'fitness.manage'); const r = D.run("UPDATE fit_schedule SET status='canceled' WHERE id=? AND company_id=? AND status='planned'", P.id, ctx.company.id);
    if (!r.changes) fail(404, 'Treino previsto não encontrado'); LOG(ctx, req, 'cancel', 'fit_schedule', P.id); return { ok: true };
  });

  /* ----- execuções (o personal acompanha e também pode registrar) ----- */
  on('GET', '/fitness/executions', (ctx, req) => {
    need(ctx, 'fitness.view'); const q = qs(req), cid = ctx.company.id, args = [cid]; let where = 'e.company_id=?';
    if (q.get('student')) { where += ' AND e.student_id=?'; args.push(q.get('student')); }
    if (['in_progress', 'done'].includes(q.get('status'))) { where += ' AND e.status=?'; args.push(q.get('status')); }
    const from = V.date(q.get('from'), 'De'), to = V.date(q.get('to'), 'Até'); if (from) { where += ' AND e.date>=?'; args.push(from); } if (to) { where += ' AND e.date<=?'; args.push(to); }
    return { rows: D.all(`SELECT e.*, c.name AS student FROM fit_executions e JOIN fit_students st ON st.id=e.student_id JOIN customers c ON c.id=st.customer_id WHERE ${where} ORDER BY e.date DESC, e.started_at DESC LIMIT 200`, ...args).map(e => ({ ...execFull(e), student: e.student })) };
  });
  on('GET', '/fitness/executions/:id', (ctx, req, P) => {
    need(ctx, 'fitness.view'); const e = D.get('SELECT * FROM fit_executions WHERE id=? AND company_id=?', P.id, ctx.company.id); if (!e) fail(404, 'Execução não encontrada'); return execFull(e);
  });
  on('POST', '/fitness/students/:id/sets', async (ctx, req, P) => { need(ctx, 'fitness.manage'); const st = getStudent(ctx, P.id); return saveSet(ctx.company.id, st, await readJson(req), 'trainer'); });
  on('POST', '/fitness/students/:id/finish', async (ctx, req, P) => { need(ctx, 'fitness.manage'); const st = getStudent(ctx, P.id), r = finish(ctx.company.id, st, await readJson(req)); LOG(ctx, req, 'finish', 'fit_execution', r.id); return r; });

  /* ----- indicador: treinos concluídos ÷ previstos ----- */
  on('GET', '/fitness/indicators', (ctx, req) => {
    need(ctx, 'fitness.manage'); const q = qs(req), cid = ctx.company.id, to = V.date(q.get('to'), 'Até') || today(), from = V.date(q.get('from'), 'De') || to.slice(0, 8) + '01';
    if (from > to) fail(400, 'Período inválido'); const sid = q.get('student');
    const rows = D.all(`SELECT s.id, s.date, s.status, s.student_id, c.name AS student, w.label, (SELECT e.id FROM fit_executions e WHERE e.student_id=s.student_id AND e.date=s.date AND e.workout_id=s.workout_id AND e.status='done') AS execution_id
      FROM fit_schedule s JOIN fit_students st ON st.id=s.student_id JOIN customers c ON c.id=st.customer_id JOIN fit_workouts w ON w.id=s.workout_id
      WHERE s.company_id=? AND s.status<>'canceled' AND s.date BETWEEN ? AND ? ${sid ? 'AND s.student_id=?' : ''} ORDER BY s.date DESC`, cid, from, to, ...(sid ? [sid] : []));
    const planned = rows.length, done = rows.filter(r => r.execution_id).length;
    const unit = D.get('SELECT name FROM units WHERE company_id=? AND archived_at IS NULL ORDER BY is_primary DESC, created_at LIMIT 1', cid);
    return { from, to, unit: unit ? unit.name : null, planned, done, ratio: planned ? Math.round(done / planned * 100) / 100 : null, rows };
  });
}

/* ---------- link do aluno (sem login): vê a última ficha publicada e registra só o próprio treino ---------- */
async function publicApi(req, res, p) {
  const ip = ipOf(req);
  try {
    const m = p.match(/^\/api\/public\/treino\/([A-Za-z0-9_-]{20,60})(?:\/(sets|finish))?$/); if (!m) fail(404, 'Não encontrado');
    rateLimit('pubtreino:' + ip, 300, 15 * 6e4);
    const st = D.get('SELECT st.*, c.name, co.name AS company, co.archived_at AS co_arch FROM fit_students st JOIN customers c ON c.id=st.customer_id JOIN companies co ON co.id=st.company_id WHERE st.token_hash=?', sha(m[1]));
    if (!st || st.archived_at || st.co_arch || st.status !== 'active') fail(404, 'Link inválido ou desativado. Peça um novo ao seu personal.');
    if (!D.get("SELECT 1 FROM company_modules WHERE company_id=? AND module_key='fitness' AND enabled=1", st.company_id)) fail(404, 'Indisponível no momento.');
    const cid = st.company_id;
    if (req.method === 'GET' && !m[2]) {
      const date = V.date(new URL(req.url, 'http://x').searchParams.get('date'), 'Data') || today();
      const cur = currentPlan(st.id);
      const br = D.get('SELECT b.display_name, b.logo_data, t.tokens_light FROM company_branding b LEFT JOIN themes t ON t.id=b.theme_id WHERE b.company_id=?', cid) || {};
      let primary = null; try { primary = JSON.parse(br.tokens_light || '{}').primary || null; } catch (_) {}
      return send(res, 200, { company: br.display_name || st.company, logo: br.logo_data || null, primary, student: String(st.name).split(' ')[0], today: today(), date,
        plan: cur ? planFull(cur) : null, units: UNITS,
        schedule: D.all("SELECT s.date, s.status, w.id AS workout_id, w.label FROM fit_schedule s JOIN fit_workouts w ON w.id=s.workout_id WHERE s.student_id=? AND s.status<>'canceled' AND s.date BETWEEN ? AND ? ORDER BY s.date", st.id, addDays(today(), -14), addDays(today(), 14)),
        executions: D.all('SELECT * FROM fit_executions WHERE student_id=? AND date=?', st.id, date).map(execFull), server_time: D.now() });
    }
    if (req.method !== 'POST') fail(405, 'Método não permitido');
    const b = await readJson(req, 50000);
    if (m[2] === 'sets') return send(res, 200, saveSet(cid, st, b, 'student'));
    if (m[2] === 'finish') return send(res, 200, finish(cid, st, b));
    fail(404, 'Não encontrado');
  } catch (e) { return send(res, e.status || 500, { erro: e.status ? e.message : 'Erro interno' }); }
}

function summary(ctx) { const cid = ctx.company.id; return { today: D.get("SELECT count(*) n FROM fit_schedule WHERE company_id=? AND date=? AND status<>'canceled'", cid, today()).n, pending: D.get("SELECT count(*) n FROM fit_executions WHERE company_id=? AND status='in_progress'", cid).n }; }
module.exports = { register, publicApi, summary, UNITS };
