// Meu Dia: produtividade individual (só dados autorizados e de módulos ativos).
import { get, post, put, del } from '../api.js';
import { $, esc, icon, empty, errorBox, skeleton, toastError, fmtRel } from '../ui.js';
import { taskRow, tickHandler, openTaskForm } from './tarefas.js';

export default async function render({ root, app, route }) {
  const { can, moduleActive } = app;
  root.innerHTML = `<div class="ph"><div><p class="greet">${new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })}</p><h2>${esc(app.label(route))}</h2></div>
    <div class="actions">${can('tasks.manage') ? `<button class="btn primary" id="new">${icon('plus')}Nova tarefa</button>` : ''}</div></div><div id="md">${skeleton(5)}</div>`;
  async function load() {
    const box = $('#md', root);
    try {
      const d = await get('/my-day');
      const open = d.overdue.length + d.dueToday.length;
      box.innerHTML = `<div class="grid" style="grid-template-columns:minmax(0,1.6fr) minmax(0,1fr);align-items:start" id="mdg">
        <div class="stack">
          <section class="card"><div class="card-h">${icon('sun')}<h3>Para hoje</h3><span class="hint">${open ? `${open} pendente${open > 1 ? 's' : ''}` : ''}</span></div>
            ${d.overdue.length ? `<div class="hint" style="margin:-4px 0 4px;color:var(--destructive)">Atrasadas</div>${d.overdue.map(t => taskRow(t, d.today, { showAssignee: false })).join('')}` : ''}
            ${d.dueToday.length ? `${d.overdue.length ? '<div class="hint" style="margin:12px 0 4px">Vencem hoje</div>' : ''}${d.dueToday.map(t => taskRow(t, d.today, { showAssignee: false })).join('')}` : ''}
            ${!open ? empty('check', 'Nada pendente para hoje', d.doneToday.length ? `Você concluiu ${d.doneToday.length} tarefa${d.doneToday.length > 1 ? 's' : ''} hoje.` : 'Tarefas com prazo para hoje aparecem aqui.') : ''}
          </section>
          ${d.priority.length ? `<section class="card"><div class="card-h">${icon('zap')}<h3>Prioridades próximas</h3></div>${d.priority.map(t => taskRow(t, d.today, { showAssignee: false })).join('')}</section>` : ''}
          ${d.doneToday.length ? `<section class="card"><div class="card-h">${icon('check-square')}<h3>Concluídas hoje</h3></div>${d.doneToday.map(t => taskRow({ ...t, status: 'done' }, d.today)).join('')}</section>` : ''}
        </div>
        <div class="stack">
          <section class="card"><div class="card-h">${icon('sticky-note')}<h3>Anotações rápidas</h3></div>
            <form class="note-in" id="nf"><input class="input" name="body" placeholder="Anotar algo…" maxlength="1000" aria-label="Nova anotação"><button class="btn secondary" aria-label="Adicionar">${icon('plus')}</button></form>
            ${d.notes.length ? d.notes.map(n => `<div class="task-row ${n.done_at ? 'done' : ''}"><button class="tick ${n.done_at ? 'on' : ''}" data-note="${n.id}" data-done="${n.done_at ? 1 : 0}" aria-label="Marcar anotação">${icon('check')}</button><span class="tt"><b style="font-weight:450">${esc(n.body)}</b><small>${fmtRel(n.created_at)}</small></span><button class="icon-btn" data-ndel="${n.id}" aria-label="Apagar anotação">${icon('trash')}</button></div>`).join('') : '<p class="hint">Suas anotações são visíveis só para você.</p>'}
          </section>
          <section class="card"><div class="card-h">${icon('bell')}<h3>Notificações</h3></div>
            ${d.notifications.length ? `<div class="list">${d.notifications.map(n => `<a href="${esc(n.link || '#/meu-dia')}"><span class="t1"><b style="font-weight:550">${esc(n.title)}</b><br><span class="hint">${esc(n.body || '')}</span></span><span class="hint">${fmtRel(n.created_at)}</span></a>`).join('')}</div>` : '<p class="hint">Nenhuma notificação nova.</p>'}
          </section>
          ${!moduleActive('schedule') ? `<section class="card"><div class="card-h">${icon('calendar')}<h3>Compromissos e contas</h3></div><p class="hint">Atendimentos, reuniões e contas a vencer aparecem aqui quando os módulos BOUT Schedule e BOUT Finance estiverem ativos.</p></section>` : ''}
        </div></div>`;
      if (matchMedia('(max-width: 900px)').matches) $('#mdg', box).style.gridTemplateColumns = 'minmax(0,1fr)';
      $('#nf', box).onsubmit = async e => { e.preventDefault(); const v = e.target.body.value.trim(); if (!v) return; try { await post('/notes', { body: v }); load(); } catch (x) { toastError(x); } };
    } catch (e) { box.innerHTML = errorBox(e); $('[data-retry]', box).onclick = load; }
  }
  root.addEventListener('click', async e => {
    if (await tickHandler(e, () => setTimeout(load, 350))) return;
    const n = e.target.closest('[data-note]');
    if (n) { try { await put('/notes/' + n.dataset.note, { done: n.dataset.done !== '1' }); load(); } catch (x) { toastError(x); } return; }
    const nd = e.target.closest('[data-ndel]');
    if (nd) { try { await del('/notes/' + nd.dataset.ndel); load(); } catch (x) { toastError(x); } return; }
    if (e.target.closest('#new')) return openTaskForm(app);
    const o = e.target.closest('[data-open]'); if (o) return openTaskForm(app, o.dataset.open);
  });
  const onData = () => load(); window.addEventListener('bout:data', onData);
  await load();
  return () => window.removeEventListener('bout:data', onData);
}
