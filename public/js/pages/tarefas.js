// Tarefas com responsável, prazo, prioridade e vínculo com cliente.
import { get, post, put } from '../api.js';
import { $, esc, icon, empty, errorBox, skeleton, drawer, toast, toastError, busy, opts, fmtDate, badge, PRIORITY, STATUS, localToday, confirmDialog } from '../ui.js';

const changed = () => window.dispatchEvent(new CustomEvent('bout:data'));

export async function openTaskForm(app, id = null) {
  const { S, can } = app;
  let t = { priority: 'medium', status: 'open', assignee_user_id: S.boot.user.id };
  const [members, customers] = await Promise.all([get('/members').catch(() => []), can('customers.view') ? get('/customers?page=1').then(r => r.rows).catch(() => []) : []]);
  if (id) { try { t = await get('/tasks/' + id); } catch (e) { return toastError(e); } }
  if (t.customer_id && !customers.some(c => c.id === t.customer_id)) customers.unshift({ id: t.customer_id, name: 'Cliente vinculado' });
  const editable = can('tasks.manage');
  const ro = editable ? '' : 'disabled';
  const d = drawer({ title: id ? 'Tarefa' : 'Nova tarefa',
    body: `<form id="taskF" class="form-grid" novalidate>
      <label class="field full"><span>Título *</span><input class="input" name="title" value="${esc(t.title)}" maxlength="200" required ${ro}></label>
      <label class="field"><span>Prazo</span><input class="input" type="date" name="due_date" value="${esc(t.due_date)}" ${ro}></label>
      <label class="field"><span>Prioridade</span><select class="select" name="priority" ${ro}>${opts(Object.entries(PRIORITY).map(([k, v]) => [k, v[0]]), t.priority)}</select></label>
      <label class="field"><span>Responsável</span><select class="select" name="assignee_user_id" ${ro}>${opts(members.map(m => [m.id, m.name]), t.assignee_user_id)}</select></label>
      <label class="field"><span>Situação</span><select class="select" name="status" ${ro}>${opts(Object.entries(STATUS), t.status)}</select></label>
      ${can('customers.view') ? `<label class="field full"><span>Cliente</span><select class="select" name="customer_id" ${ro}>${opts([['', '—'], ...customers.map(c => [c.id, c.name])], t.customer_id)}</select></label>` : ''}
      <label class="field full"><span>Descrição</span><textarea class="textarea" name="description" maxlength="4000" ${ro}>${esc(t.description)}</textarea></label>
    </form>`,
    footer: editable ? `${id ? `<button class="btn danger-ghost" type="button" id="tArch">${icon('archive')}Arquivar</button>` : ''}<span class="grow"></span><button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="taskF" id="ts">Salvar</button>`
      : `${id && t.assignee_user_id === S.boot.user.id && t.status !== 'done' ? `<button class="btn primary" id="tDone">${icon('check')}Concluir</button>` : ''}<button class="btn secondary" data-close>Fechar</button>` });
  const dn = $('#tDone', d.el);
  if (dn) dn.onclick = async () => { try { await post(`/tasks/${id}/complete`, { done: true }); d.close(); toast('Tarefa concluída', { tone: 'success' }); changed(); } catch (x) { toastError(x); } };
  if (!editable) return;
  $('#taskF', d.el).onsubmit = async e => {
    e.preventDefault();
    const btn = $('#ts', d.el), body = Object.fromEntries(new FormData(e.target));
    if (!body.title.trim()) return toast('Digite o título da tarefa', { tone: 'error' });
    busy(btn, true);
    try { id ? await put('/tasks/' + id, body) : await post('/tasks', body); d.close(); toast(id ? 'Tarefa atualizada' : 'Tarefa criada', { tone: 'success' }); changed(); }
    catch (x) { toastError(x); busy(btn, false); }
  };
  const ar = $('#tArch', d.el);
  if (ar) ar.onclick = async () => {
    if (!(await confirmDialog({ title: 'Arquivar tarefa?', message: 'A tarefa sai das listas e do Meu Dia. O histórico é preservado no registro de alterações.', confirm: 'Arquivar' }))) return;
    try { await post(`/tasks/${id}/archive`); d.close(); toast('Tarefa arquivada'); changed(); } catch (x) { toastError(x); }
  };
}

export function taskRow(t, today, { showAssignee = true } = {}) {
  const late = t.status !== 'done' && t.due_date && t.due_date < today;
  return `<div class="task-row ${t.status === 'done' ? 'done' : ''}" data-tid="${t.id}">
    <button class="tick ${t.status === 'done' ? 'on' : ''}" data-tick="${t.id}" data-done="${t.status === 'done' ? 1 : 0}" aria-label="${t.status === 'done' ? 'Reabrir tarefa' : 'Concluir tarefa'}">${icon('check')}</button>
    <span class="tt"><b style="font-weight:550">${esc(t.title)}</b><small>${[t.customer, showAssignee ? t.assignee : null].filter(Boolean).map(esc).join(' · ')}</small></span>
    ${t.priority === 'urgent' || t.priority === 'high' ? badge(PRIORITY[t.priority][0], PRIORITY[t.priority][1]) : ''}
    ${t.due_date ? `<span class="badge ${late ? 'destructive' : ''}">${icon('calendar')}${t.due_date === today ? 'Hoje' : fmtDate(t.due_date)}</span>` : ''}
    <button class="icon-btn" data-open="${t.id}" aria-label="Abrir tarefa">${icon('chevron-right')}</button></div>`;
}

export async function tickHandler(e, after) {
  const b = e.target.closest('[data-tick]'); if (!b) return false;
  const done = b.dataset.done !== '1';
  b.classList.toggle('on', done);
  try { await post(`/tasks/${b.dataset.tick}/complete`, { done }); toast(done ? 'Tarefa concluída' : 'Tarefa reaberta', { tone: done ? 'success' : 'default' }); after && after(); }
  catch (x) { b.classList.toggle('on', !done); toastError(x); }
  return true;
}

export default async function render({ root, query, app, route }) {
  const { can } = app;
  let filter = query.get('filtro') || 'open', page = 1, q = '', timer;
  const F = [['open', 'Abertas'], ['mine', 'Minhas'], ['overdue', 'Atrasadas'], ['done', 'Concluídas']];
  root.innerHTML = `<div class="ph"><div><h2>${esc(app.label(route))}</h2><p>${can('tasks.view_all') ? 'Tarefas de toda a equipe.' : 'Tarefas atribuídas a você ou criadas por você.'}</p></div>
    <div class="actions">${can('tasks.manage') ? `<button class="btn primary" id="new">${icon('plus')}Nova tarefa</button>` : ''}</div></div>
    <div class="toolbar"><div class="seg" role="group" aria-label="Filtro">${F.map(([k, t]) => `<button data-f="${k}" class="${filter === k ? 'on' : ''}">${t}</button>`).join('')}</div><input class="input" type="search" id="q" placeholder="Buscar tarefas" aria-label="Buscar tarefas"></div>
    <div class="card" id="list">${skeleton(5)}</div>`;
  async function load() {
    const box = $('#list', root);
    try {
      const r = await get(`/tasks?filter=${filter}&page=${page}&q=${encodeURIComponent(q)}`);
      box.innerHTML = r.rows.length ? r.rows.map(t => taskRow(t, r.today)).join('') + (r.pages > 1 ? `<div class="pager"><span>${r.total} tarefas</span><button class="btn secondary sm" data-pg="-1" ${r.page <= 1 ? 'disabled' : ''}>Anterior</button><button class="btn secondary sm" data-pg="1" ${r.page >= r.pages ? 'disabled' : ''}>Próxima</button></div>` : '')
        : q ? empty('search', 'Nenhuma tarefa encontrada')
          : filter === 'overdue' ? empty('check', 'Nada atrasado', 'Todas as tarefas estão em dia.')
            : filter === 'done' ? empty('check-square', 'Nenhuma tarefa concluída ainda')
              : empty('check-square', 'Nenhuma tarefa aberta', 'Crie tarefas com responsável e prazo para organizar a equipe.', can('tasks.manage') ? `<button class="btn primary" data-new>${icon('plus')}Criar tarefa</button>` : '');
    } catch (e) { box.innerHTML = errorBox(e); $('[data-retry]', box).onclick = load; }
  }
  root.addEventListener('click', async e => {
    if (await tickHandler(e, () => setTimeout(load, 350))) return;
    if (e.target.closest('#new,[data-new]')) return openTaskForm(app);
    const o = e.target.closest('[data-open]'); if (o) return openTaskForm(app, o.dataset.open);
    const row = e.target.closest('[data-tid]'); if (row && !e.target.closest('button')) return openTaskForm(app, row.dataset.tid);
    const f = e.target.closest('[data-f]'); if (f) { filter = f.dataset.f; page = 1; root.querySelectorAll('[data-f]').forEach(b => b.classList.toggle('on', b === f)); load(); }
    const pg = e.target.closest('[data-pg]'); if (pg) { page += Number(pg.dataset.pg); load(); }
  });
  $('#q', root).oninput = e => { clearTimeout(timer); timer = setTimeout(() => { q = e.target.value.trim(); page = 1; load(); }, 250); };
  const onData = () => load(); window.addEventListener('bout:data', onData);
  await load();
  if (query.get('novo') && can('tasks.manage')) openTaskForm(app);
  if (query.get('id')) openTaskForm(app, query.get('id'));
  return () => window.removeEventListener('bout:data', onData);
}
export { localToday };
