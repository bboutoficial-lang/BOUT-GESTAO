'use strict';
// Oficina · fila e pátio (perfil 13): fila de trabalho por prazo combinado e impedimento (cada cartão diz a próxima
// ação, quem precisa agir e há quanto tempo está parado), quadro do pátio por fase e por box com conflito sinalizado,
// promessa de entrega com histórico (quem mudou e por quê), impedimento da OS e tempo por tarefa: iniciar, pausar com
// motivo, retomar e concluir. Tempo em pausa não soma horas produtivas. A fase da OS é separada do estado de cada
// tarefa: um veículo pode estar em execução e ainda aguardar autorização de um adicional.
const D = require('./db');
const { fail, readJson, ipOf, V } = require('./http');
const { need } = require('./access');
const audit = require('./audit');

const Ops = () => require('./operations');
const BLOCK = { parts: 'Aguardando peça', approval: 'Aguardando aprovação do cliente', customer: 'Aguardando o cliente', third_party: 'Serviço de terceiro', tool: 'Ferramenta ou equipamento', other: 'Outro motivo' };
const NEXT_BLOCK = { parts: 'Comprar ou receber a peça', approval: 'Pedir a aprovação ao cliente', customer: 'Falar com o cliente', third_party: 'Cobrar o serviço do terceiro', tool: 'Liberar a ferramenta ou o equipamento', other: 'Resolver o impedimento' };
const PAUSE = { parts: 'Aguardando peça', approval: 'Aguardando aprovação', break: 'Intervalo', other_job: 'Outro serviço', tool: 'Ferramenta ou equipamento', end_of_day: 'Fim do expediente', other: 'Outro' };
const BOXK = { box: 'Box', elevador: 'Elevador', vaga: 'Vaga', externo: 'Terceiro / externo' };
const STATE = { todo: 'A fazer', doing: 'Em execução', paused: 'Pausada', done: 'Concluída' };
const PHASE = { approval: 'Aguardando aprovação', queue: 'Na fila', doing: 'Em execução', blocked: 'Parado', ready: 'Pronto para retirada' };
const TZ = -3 * 36e5;
const nowLocal = () => new Date(Date.now() + TZ).toISOString().slice(0, 16);
const today = () => nowLocal().slice(0, 10);
const LOG = (ctx, req, action, id, changes) => audit.log({ companyId: ctx.company.id, userId: ctx.user.id, action, entity: 'ops_order', entityId: id, changes, ip: ipOf(req) });
const qs = req => new URL(req.url, 'http://x').searchParams;
const fmtP = p => (p ? p.slice(8, 10) + '/' + p.slice(5, 7) + ' ' + p.slice(11, 16) : 'sem promessa');
const liveMs = (i, now = Date.now()) => i.active_ms + (i.work_state === 'doing' && i.run_since ? Math.max(0, now - Date.parse(i.run_since)) : 0);
const member = (cid, uid) => !!D.get("SELECT 1 FROM memberships WHERE company_id=? AND user_id=? AND status='active'", cid, uid);

// Horário informado pelo aparelho (registro feito sem internet e enviado depois) ou agora
function atOf(v, last) {
  if (v === undefined || v === null || v === '') return D.now();
  const t = Date.parse(v); if (!Number.isFinite(t)) fail(400, 'Horário inválido');
  if (t > Date.now() + 2 * 6e4) fail(400, 'Horário no futuro');
  if (t < Date.now() - 24 * 36e5) fail(400, 'Horário com mais de 24 horas: registre pela OS com observação');
  if (last && t < Date.parse(last)) fail(409, 'Horário anterior ao último registro desta tarefa');
  return new Date(t).toISOString();
}
function logItem(ctx, it, kind, at, extra = {}) {
  D.run('INSERT INTO ops_item_logs (id, company_id, order_id, item_id, kind, reason, note, active_ms, user_id, at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    D.uuid(), it.company_id, it.order_id, it.id, kind, extra.reason || null, extra.note || null, extra.active_ms ?? null, ctx.user.id, at, D.now());
}
function taskOut(i, names) {
  const ms = liveMs(i);
  return { id: i.id, description: i.description, kind: i.kind, approval: i.approval, work_state: i.work_state, state_label: STATE[i.work_state], technician_id: i.technician_id,
    technician: names.get(i.technician_id) || null, productive_ms: ms, productive_min: Math.round(ms / 6e4), run_since: i.run_since, pause_reason: i.pause_reason,
    pause_label: i.pause_reason ? PAUSE[i.pause_reason] : null, executed_at: i.executed_at };
}

/* ---------- fila e pátio ---------- */
function yard(ctx, { mine }) {
  const cid = ctx.company.id, me = ctx.user.id, now = Date.now(), nl = nowLocal(), td = today();
  const orders = D.all(`SELECT o.*, c.name AS customer, c.phone, v.plate, v.model, bx.name AS box_name, u.name AS assigned_name,
      (SELECT max(e.created_at) FROM ops_events e WHERE e.order_id=o.id) AS last_event,
      (SELECT max(l.at) FROM ops_item_logs l WHERE l.order_id=o.id) AS last_work
    FROM ops_orders o JOIN customers c ON c.id=o.customer_id LEFT JOIN ops_vehicles v ON v.id=o.vehicle_id LEFT JOIN ops_boxes bx ON bx.id=o.box_id LEFT JOIN users u ON u.id=o.assigned_to
    WHERE o.company_id=? AND o.archived_at IS NULL AND o.status IN ('quote','awaiting','approved','rejected','in_progress','done') ORDER BY o.created_at`, cid);
  const ids = orders.map(o => o.id);
  const items = ids.length ? D.all(`SELECT i.*, (SELECT COALESCE(sum(b.qty_m - b.reserved_m),0) FROM stk_balances b WHERE b.product_id=i.product_id) AS available_m
    FROM ops_items i WHERE i.company_id=? AND i.archived_at IS NULL AND i.order_id IN (${ids.map(() => '?').join(',')}) ORDER BY i.position, i.rowid`, cid, ...ids) : [];
  const names = new Map(D.all("SELECT u.id, u.name FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.company_id=? AND m.status='active'", cid).map(r => [r.id, r.name]));
  const cards = orders.map(o => {
    const its = items.filter(i => i.order_id === o.id), tasks = its.filter(i => i.approval === 'approved');
    const doing = tasks.filter(i => i.work_state === 'doing'), paused = tasks.filter(i => i.work_state === 'paused'), todo = tasks.filter(i => i.work_state === 'todo'), done = tasks.filter(i => i.work_state === 'done');
    const pendingApproval = its.filter(i => i.approval === 'pending').length;
    const shortage = !o.stock_applied_at && ['approved', 'in_progress'].includes(o.status) ? tasks.filter(i => i.kind === 'product' && i.product_id && i.work_state !== 'done' && i.available_m < i.qty_m) : [];
    const exec = ['approved', 'in_progress'].includes(o.status);
    let block = null;
    if (o.block_reason) block = { reason: o.block_reason, label: BLOCK[o.block_reason], note: o.block_note, since: o.blocked_at, manual: true };
    else if (exec && shortage.length && !doing.length) block = { reason: 'parts', label: `Falta peça: ${shortage.map(i => i.description).slice(0, 2).join(', ')}`, since: null, manual: false };
    else if (exec && o.note_pending_at && !doing.length) block = { reason: 'other', label: 'Anotação do mecânico esperando montar o pedido', since: o.note_pending_at, manual: false };
    const phase = o.status === 'done' ? 'ready' : ['quote', 'awaiting', 'rejected'].includes(o.status) ? 'approval' : block && !doing.length ? 'blocked' : doing.length || done.length || paused.length ? 'doing' : 'queue';
    // próxima tarefa: mão de obra antes de peça; peça em falta não é sugerida
    const shortIds = new Set(shortage.map(i => i.id));
    const nextTask = [...paused, ...todo].filter(i => !shortIds.has(i.id)).sort((a, b) => (a.kind === 'service' ? 0 : 1) - (b.kind === 'service' ? 0 : 1))[0] || null;
    let next, who;
    if (phase === 'approval') { if (o.status === 'awaiting') { next = 'Cobrar a resposta do cliente'; who = 'Recepção'; } else if (o.status === 'rejected') { next = 'Falar com o cliente: recusou o orçamento'; who = o.assigned_name || 'Consultor'; } else { next = its.length ? 'Enviar o orçamento para aprovação' : 'Montar o orçamento'; who = o.assigned_name || 'Consultor'; } }
    else if (phase === 'ready') { next = 'Avisar o cliente e entregar'; who = 'Recepção / caixa'; }
    else if (phase === 'blocked') { next = o.block_reason ? (o.block_reason === 'other' && o.block_note ? o.block_note : NEXT_BLOCK[o.block_reason]) : block.reason === 'parts' ? 'Comprar ou receber a peça' : 'Montar o pedido pela anotação'; who = block.reason === 'parts' ? 'Estoque / compras' : block.reason === 'customer' || block.reason === 'approval' ? 'Recepção' : o.assigned_name || 'Responsável'; }
    else if (doing.length) { next = `Em execução: ${doing[0].description}`; who = names.get(doing[0].technician_id) || 'Mecânico'; }
    else if (nextTask) { next = `${nextTask.kind === 'product' ? 'Instalar' : nextTask.work_state === 'paused' ? 'Retomar' : 'Começar'}: ${nextTask.description}`; who = names.get(nextTask.technician_id) || 'Mecânico'; }
    else { next = tasks.length ? 'Conferir e concluir a OS' : 'Incluir os serviços autorizados'; who = o.assigned_name || 'Responsável'; }
    const lastAct = [o.last_event, o.last_work, o.updated_at].filter(Boolean).sort().pop();
    const stopped_min = doing.length ? 0 : Math.max(0, Math.round((now - Date.parse(lastAct)) / 6e4));
    const late = o.status !== 'done' && ((o.promised_at && o.promised_at < nl) || (!o.promised_at && o.due_date && o.due_date < td));
    return { id: o.id, number: o.number, title: o.title, status: o.status, status_label: Ops().STATUS[o.status], phase, phase_label: PHASE[phase], plate: o.plate, model: o.model, customer: o.customer, phone: o.phone,
      box_id: o.box_id, box: o.box_name, assigned_to: o.assigned_to, assigned: o.assigned_name, promised_at: o.promised_at, due_date: o.due_date, late: !!late, block, next, who, stopped_min,
      pending_approval: pendingApproval, tasks: tasks.map(i => taskOut(i, names)), counts: { tasks: tasks.length, done: done.length, doing: doing.length, paused: paused.length, todo: todo.length },
      next_task: nextTask ? taskOut(nextTask, names) : null, mine: o.assigned_to === me || tasks.some(i => i.technician_id === me) || (exec && tasks.some(i => i.work_state !== 'done' && !i.technician_id)), conflicts: [] };
  });
  // conflito: duas OS com tarefa em execução no mesmo box, ou a mesma pessoa em duas tarefas ao mesmo tempo
  const byBox = new Map(); for (const c of cards) if (c.box_id && c.counts.doing) (byBox.get(c.box_id) || byBox.set(c.box_id, []).get(c.box_id)).push(c);
  for (const L of byBox.values()) if (L.length > 1) for (const c of L) c.conflicts.push(`Box ${c.box} com ${L.length} OS em execução (nº ${L.map(x => x.number).join(', ')})`);
  const byTech = new Map(); for (const c of cards) for (const t of c.tasks) if (t.work_state === 'doing' && t.technician_id) (byTech.get(t.technician_id) || byTech.set(t.technician_id, []).get(t.technician_id)).push(c);
  for (const [tid, L] of byTech) if (L.length > 1) for (const c of L) c.conflicts.push(`${names.get(tid) || 'Mecânico'} está em ${L.length} tarefas ao mesmo tempo`);
  const rank = c => (c.late ? 0 : 1);
  const out = cards.filter(c => !mine || c.mine).sort((a, b) => rank(a) - rank(b) || String(a.promised_at || (a.due_date ? a.due_date + 'T23:59' : '9999')).localeCompare(String(b.promised_at || (b.due_date ? b.due_date + 'T23:59' : '9999'))) || a.number - b.number);
  const boxes = D.all('SELECT id, name, kind FROM ops_boxes WHERE company_id=? AND archived_at IS NULL ORDER BY position, name COLLATE NOCASE', cid);
  return { now: nl, cards: out, boxes, phases: PHASE, block_reasons: BLOCK, pause_reasons: PAUSE,
    totals: Object.fromEntries(Object.keys(PHASE).map(k => [k, cards.filter(c => c.phase === k).length])), late: cards.filter(c => c.late).length,
    promised_today: cards.filter(c => c.phase !== 'ready' && ((c.promised_at || '').slice(0, 10) === td || (!c.promised_at && c.due_date === td))).length };
}

function register(on) {
  on('GET', '/workshop/yard', (ctx, req) => { need(ctx, 'operations.view'); return yard(ctx, { mine: qs(req).get('mine') === '1' }); });

  // Pátio de uma OS: box, promessa (com histórico), impedimento e tempo de cada tarefa
  on('GET', '/workshop/orders/:id/yard', (ctx, req, P) => {
    need(ctx, 'operations.view'); const o = Ops().getOrder(ctx, P.id), cid = ctx.company.id;
    const names = new Map(D.all("SELECT u.id, u.name FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.company_id=?", cid).map(r => [r.id, r.name]));
    const tasks = D.all("SELECT * FROM ops_items WHERE order_id=? AND company_id=? AND archived_at IS NULL AND approval='approved' ORDER BY position, rowid", o.id, cid).map(i => taskOut(i, names));
    return { box_id: o.box_id, promised_at: o.promised_at, due_date: o.due_date, block: o.block_reason ? { reason: o.block_reason, label: BLOCK[o.block_reason], note: o.block_note, since: o.blocked_at } : null,
      boxes: D.all('SELECT id, name, kind FROM ops_boxes WHERE company_id=? AND archived_at IS NULL ORDER BY position, name COLLATE NOCASE', cid), tasks,
      promises: D.all('SELECT p.old_value, p.new_value, p.reason, p.created_at, u.name AS user FROM ops_promises p LEFT JOIN users u ON u.id=p.user_id WHERE p.order_id=? AND p.company_id=? ORDER BY p.created_at, p.rowid', o.id, cid),
      logs: D.all('SELECT l.item_id, l.kind, l.reason, l.note, l.active_ms, l.at, u.name AS user FROM ops_item_logs l LEFT JOIN users u ON u.id=l.user_id WHERE l.order_id=? AND l.company_id=? ORDER BY l.at, l.rowid', o.id, cid)
        .map(l => ({ ...l, reason_label: l.reason ? PAUSE[l.reason] : null })),
      block_reasons: BLOCK, pause_reasons: PAUSE };
  });

  // Promessa de entrega (data e hora combinadas com o cliente): mudar exige motivo e fica no histórico
  on('POST', '/workshop/orders/:id/promise', async (ctx, req, P) => {
    need(ctx, 'operations.manage'); const o = Ops().getOrder(ctx, P.id), b = await readJson(req);
    if (['delivered', 'canceled'].includes(o.status)) fail(409, 'OS encerrada');
    const v = b.promised_at ? String(b.promised_at).slice(0, 16) : null;
    if (v && !(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v) && Number.isFinite(Date.parse(v + ':00Z')))) fail(400, 'Data e hora da promessa inválidas');
    if (v === o.promised_at) return { ok: true, already: true };
    const reason = V.str(b.reason, { name: 'Motivo da mudança', max: 300 });
    if (o.promised_at && (!reason || reason.length < 3)) fail(400, 'Conte o motivo da mudança da promessa (o cliente foi avisado?)');
    D.tx(() => {
      D.run('UPDATE ops_orders SET promised_at=?, due_date=?, updated_at=? WHERE id=?', v, v ? v.slice(0, 10) : o.due_date, D.now(), o.id);
      D.run('INSERT INTO ops_promises (id, company_id, order_id, old_value, new_value, reason, user_id, created_at) VALUES (?,?,?,?,?,?,?,?)', D.uuid(), ctx.company.id, o.id, o.promised_at, v, reason, ctx.user.id, D.now());
      Ops().event(ctx, o.id, 'status', o.promised_at ? `Promessa de entrega: ${fmtP(o.promised_at)} → ${fmtP(v)}${reason ? ` (${reason})` : ''}` : `Entrega prometida para ${fmtP(v)}`);
    });
    LOG(ctx, req, 'promise', o.id, { promessa: [o.promised_at, v], motivo: [null, reason] }); return { ok: true };
  });

  // Impedimento: por que o carro está parado (peça, cliente, terceiro…). Sem motivo = libera.
  on('POST', '/workshop/orders/:id/block', async (ctx, req, P) => {
    need(ctx, 'operations.manage'); const o = Ops().getOrder(ctx, P.id), b = await readJson(req);
    const reason = b.reason ? V.oneOf(b.reason, Object.keys(BLOCK), 'Impedimento') : null, note = V.str(b.note, { name: 'Observação', max: 300 });
    if (reason === 'other' && !note) fail(400, 'Descreva o impedimento');
    D.tx(() => {
      D.run('UPDATE ops_orders SET block_reason=?, block_note=?, blocked_at=?, updated_at=? WHERE id=?', reason, reason ? note : null, reason ? (o.block_reason === reason ? o.blocked_at : D.now()) : null, D.now(), o.id);
      Ops().event(ctx, o.id, 'status', reason ? `Parado: ${BLOCK[reason]}${note ? ' · ' + note : ''}` : `Impedimento resolvido${o.block_reason ? ` (${BLOCK[o.block_reason]})` : ''}`);
    });
    LOG(ctx, req, reason ? 'block' : 'unblock', o.id, { impedimento: [o.block_reason, reason] }); return { ok: true };
  });

  // Box da OS: avisa (não impede) quando outro veículo já está em execução no mesmo box
  on('POST', '/workshop/orders/:id/box', async (ctx, req, P) => {
    need(ctx, 'operations.manage'); const o = Ops().getOrder(ctx, P.id), b = await readJson(req), cid = ctx.company.id;
    const box = b.box_id ? D.get('SELECT * FROM ops_boxes WHERE id=? AND company_id=? AND archived_at IS NULL', b.box_id, cid) || fail(400, 'Box inválido') : null;
    D.tx(() => { D.run('UPDATE ops_orders SET box_id=?, updated_at=? WHERE id=?', box ? box.id : null, D.now(), o.id); Ops().event(ctx, o.id, 'status', box ? `Veículo no ${BOXK[box.kind].toLowerCase()} ${box.name}` : 'Saiu do box'); });
    const other = box ? D.get(`SELECT o.number FROM ops_orders o WHERE o.company_id=? AND o.box_id=? AND o.id<>? AND o.archived_at IS NULL AND o.status IN ('approved','in_progress')
      AND EXISTS (SELECT 1 FROM ops_items i WHERE i.order_id=o.id AND i.work_state='doing')`, cid, box.id, o.id) : null;
    LOG(ctx, req, 'box', o.id, { box: [o.box_id, box ? box.id : null] });
    return { ok: true, conflict: other ? `A OS nº ${other.number} já está em execução no ${box.name}` : null };
  });

  /* ----- boxes ----- */
  on('GET', '/workshop/boxes', ctx => { need(ctx, 'operations.view'); return { rows: D.all('SELECT * FROM ops_boxes WHERE company_id=? ORDER BY archived_at IS NOT NULL, position, name COLLATE NOCASE', ctx.company.id), kinds: BOXK }; });
  on('POST', '/workshop/boxes', async (ctx, req) => {
    need(ctx, 'operations.manage'); const b = await readJson(req), cid = ctx.company.id, t = D.now(), id = D.uuid();
    const name = V.str(b.name, { name: 'Nome do box', required: true, max: 60 }), kind = V.oneOf(b.kind || 'box', Object.keys(BOXK), 'Tipo');
    try { D.run('INSERT INTO ops_boxes (id, company_id, name, kind, position, created_at, updated_at) VALUES (?,?,?,?,(SELECT COALESCE(max(position),0)+1 FROM ops_boxes WHERE company_id=?),?,?)', id, cid, name, kind, cid, t, t); }
    catch (e) { if (/UNIQUE/.test(e.message)) fail(409, 'Já existe um box com esse nome'); throw e; }
    audit.log({ companyId: cid, userId: ctx.user.id, action: 'create', entity: 'ops_box', entityId: id, changes: { name: [null, name] }, ip: ipOf(req) }); return { id };
  });
  on('POST', '/workshop/boxes/:id/archive', async (ctx, req, P) => {
    need(ctx, 'operations.manage'); const b = await readJson(req), bx = D.get('SELECT * FROM ops_boxes WHERE id=? AND company_id=?', P.id, ctx.company.id) || fail(404, 'Box não encontrado');
    D.run('UPDATE ops_boxes SET archived_at=?, updated_at=? WHERE id=?', b.restore ? null : D.now(), D.now(), bx.id);
    audit.log({ companyId: ctx.company.id, userId: ctx.user.id, action: b.restore ? 'restore' : 'archive', entity: 'ops_box', entityId: bx.id, ip: ipOf(req) }); return { ok: true };
  });

  /* ----- tempo por tarefa ----- */
  // Iniciar, pausar (com motivo), retomar, concluir ou desfazer. Repetir a mesma ação não muda nada. A mesma pessoa não
  // fica em duas tarefas ao mesmo tempo: ao começar outra, a anterior é pausada como "outro serviço".
  on('POST', '/workshop/orders/:id/items/:item/work', async (ctx, req, P) => {
    need(ctx, 'operations.manage'); const o = Ops().getOrder(ctx, P.id), cid = ctx.company.id;
    if (!['approved', 'in_progress'].includes(o.status)) fail(409, 'A OS precisa estar aprovada para trabalhar nas tarefas');
    const it = D.get('SELECT * FROM ops_items WHERE id=? AND order_id=? AND archived_at IS NULL', P.item, o.id) || fail(404, 'Tarefa não encontrada');
    if (it.approval !== 'approved') fail(409, 'Este item não foi autorizado pelo cliente');
    const b = await readJson(req), action = V.oneOf(b.action, ['start', 'pause', 'resume', 'finish', 'undo'], 'Ação');
    const target = { start: 'doing', pause: 'paused', resume: 'doing', finish: 'done', undo: 'todo' }[action];
    const allowed = { start: ['todo'], pause: ['doing'], resume: ['paused'], finish: ['doing', 'paused', 'todo'], undo: ['done'] }[action];
    if (!allowed.includes(it.work_state)) {
      if (it.work_state === target || (action === 'start' && it.work_state === 'doing')) return { ok: true, already: true, task: taskOut(it, new Map()) };
      fail(409, `Esta tarefa está "${STATE[it.work_state]}"`);
    }
    const last = D.get('SELECT at FROM ops_item_logs WHERE item_id=? ORDER BY at DESC, rowid DESC LIMIT 1', it.id), at = atOf(b.at, last && last.at), T = Date.parse(at);
    const reason = action === 'pause' ? V.oneOf(b.reason, Object.keys(PAUSE), 'Motivo da pausa') : null, note = V.str(b.note, { name: 'Observação', max: 300 });
    const tech = b.technician_id || it.technician_id || ctx.user.id; if (!member(cid, tech)) fail(400, 'Mecânico inválido');
    let pausedOther = null;
    D.tx(() => {
      if (action === 'start' || action === 'resume') {
        const other = D.get("SELECT i.*, o.number FROM ops_items i JOIN ops_orders o ON o.id=i.order_id WHERE i.company_id=? AND i.technician_id=? AND i.work_state='doing' AND i.id<>? AND i.archived_at IS NULL", cid, tech, it.id);
        if (other) {
          const add = Math.max(0, T - Date.parse(other.run_since));
          D.run("UPDATE ops_items SET work_state='paused', active_ms=active_ms+?, run_since=NULL, pause_reason='other_job' WHERE id=?", add, other.id);
          logItem(ctx, other, 'pause', at, { reason: 'other_job', active_ms: other.active_ms + add, note: `Começou outra tarefa (OS nº ${o.number})` });
          Ops().event({ company: ctx.company, user: ctx.user }, other.order_id, 'item', `Pausada: ${other.description} (outro serviço, OS nº ${o.number})`);
          pausedOther = { order_number: other.number, description: other.description };
        }
        D.run("UPDATE ops_items SET work_state='doing', run_since=?, work_started_at=COALESCE(work_started_at, ?), technician_id=?, pause_reason=NULL WHERE id=?", at, at, tech, it.id);
        if (o.status === 'approved') D.run("UPDATE ops_orders SET status='in_progress', started_at=COALESCE(started_at, ?), updated_at=? WHERE id=?", at, D.now(), o.id);
        logItem(ctx, it, action, at, { note });
      } else if (action === 'pause') {
        const total = it.active_ms + Math.max(0, T - Date.parse(it.run_since));
        D.run("UPDATE ops_items SET work_state='paused', active_ms=?, run_since=NULL, pause_reason=? WHERE id=?", total, reason, it.id);
        logItem(ctx, it, 'pause', at, { reason, note, active_ms: total });
      } else if (action === 'finish') {
        const total = it.active_ms + (it.work_state === 'doing' && it.run_since ? Math.max(0, T - Date.parse(it.run_since)) : 0);
        D.run("UPDATE ops_items SET work_state='done', active_ms=?, run_since=NULL, pause_reason=NULL, executed_at=?, executed_by=?, technician_id=?, hours_m=? WHERE id=?", total, at, ctx.user.id, tech, total ? Math.round(total / 3600) : it.hours_m, it.id);
        if (o.status === 'approved') D.run("UPDATE ops_orders SET status='in_progress', started_at=COALESCE(started_at, ?), updated_at=? WHERE id=?", at, D.now(), o.id);
        logItem(ctx, it, 'finish', at, { note, active_ms: total });
      } else {
        D.run('UPDATE ops_items SET work_state=?, executed_at=NULL, executed_by=NULL, hours_m=NULL, pause_reason=NULL WHERE id=?', it.active_ms > 0 ? 'paused' : 'todo', it.id);
        logItem(ctx, it, 'undo', at, { note });
      }
      const mins = m => `${Math.round(m / 6e4)} min`;
      const now = D.get('SELECT * FROM ops_items WHERE id=?', it.id);
      Ops().event(ctx, o.id, 'item', { start: `Iniciada: ${it.description}`, resume: `Retomada: ${it.description}`, pause: `Pausada: ${it.description} (${PAUSE[reason]}) · ${mins(now.active_ms)} produtivos`, finish: `Concluída: ${it.description} · ${mins(now.active_ms)} produtivos`, undo: `Conclusão desfeita: ${it.description}` }[action]);
    });
    LOG(ctx, req, 'task_' + action, o.id, { tarefa: [null, it.description], ...(reason ? { motivo: [null, reason] } : {}) });
    const names = new Map(D.all("SELECT u.id, u.name FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.company_id=?", cid).map(r => [r.id, r.name]));
    return { ok: true, task: taskOut(D.get('SELECT * FROM ops_items WHERE id=?', it.id), names), paused_other: pausedOther };
  });
}

module.exports = { register, yard, BLOCK, PAUSE };
