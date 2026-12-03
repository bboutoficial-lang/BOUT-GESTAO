// Meu Dia: o dia da pessoa num lugar só. Aba "Hoje" (tarefas do dia, agenda, anotações rápidas com dia e hora,
// notificações) e aba "Tarefas" (a lista completa de tarefas, que saiu do menu lateral).
import { get, post, put, del } from '../api.js';
import { $, $$, esc, icon, empty, errorBox, skeleton, toast, toastError, fmtRel } from '../ui.js';
import { taskRow, tickHandler, openTaskForm } from './tarefas.js';

const pad = n => String(n).padStart(2, '0');
const localNow = () => new Date(Date.now() - 3 * 36e5);
const iso = d => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const WEEK = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
// Entende "amanhã 14h", "hoje às 9:30", "sexta 10h", "15/12 16h" e devolve AAAA-MM-DDTHH:MM (ou null)
export function parseWhen(txt) {
  const s = ` ${String(txt || '').toLowerCase()} `, n = localNow();
  let day = null, hh = null, mm = 0;
  const add = k => { const d = new Date(n); d.setUTCDate(d.getUTCDate() + k); return iso(d); };
  if (/depois de amanh[ãa]/.test(s)) day = add(2); else if (/\bamanh[ãa]\b/.test(s)) day = add(1); else if (/\bhoje\b/.test(s)) day = add(0);
  const dm = s.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/);
  if (!day && dm) {
    const y = dm[3] ? (dm[3].length === 2 ? '20' + dm[3] : dm[3]) : String(n.getUTCFullYear());
    let c = `${y}-${pad(dm[2])}-${pad(dm[1])}`; if (!dm[3] && c < iso(n)) c = `${Number(y) + 1}-${pad(dm[2])}-${pad(dm[1])}`;
    if (!isNaN(Date.parse(c))) day = c;
  }
  if (!day) { const w = WEEK.findIndex(x => new RegExp(`\\b${x}(-feira)?\\b`).test(s)); if (w >= 0) { let k = (w - n.getUTCDay() + 7) % 7; if (k === 0) k = 7; day = add(k); } }
  const tm = s.match(/(?:\bàs?\s*|\bas\s*|\s)(\d{1,2})(?:h(\d{2})?|:(\d{2}))(?=\W)/);
  if (tm && Number(tm[1]) < 24) { hh = Number(tm[1]); mm = Number(tm[2] || tm[3] || 0); if (mm > 59) mm = 0; }
  if (!day && hh === null) return null;
  if (!day) { day = add(0); if (`${pad(hh)}:${pad(mm)}` <= `${pad(n.getUTCHours())}:${pad(n.getUTCMinutes())}`) day = add(1); }
  return `${day}T${hh === null ? '09:00' : `${pad(hh)}:${pad(mm)}`}`;
}
const when = (s, today) => `${s.slice(0, 10) === today ? 'hoje' : `${s.slice(8, 10)}/${s.slice(5, 7)}`} ${s.slice(11, 16)}`;

export default async function render({ root, query, app, route }) {
  const { can, moduleActive } = app;
  const tasksOn = moduleActive('tasks') && can('tasks.view');
  const tab = tasksOn && query.get('aba') === 'tarefas' ? 'tarefas' : 'hoje';
  const tabs = tasksOn ? `<div class="seg fin-tabs" style="margin-bottom:18px"><a href="#/meu-dia" class="${tab === 'hoje' ? 'on' : ''}">${icon('sun')}Hoje</a><a href="#/meu-dia?aba=tarefas" class="${tab === 'tarefas' ? 'on' : ''}">${icon('check-square')}Tarefas</a></div>` : '';
  if (tab === 'tarefas') {
    root.innerHTML = `${tabs}<div id="mdT"></div>`;
    return (await import('./tarefas.js')).default({ root: $('#mdT', root), query, app, route: { path: 'tarefas', title: 'Tarefas', module: 'tasks' } });
  }
  root.innerHTML = `<div class="ph"><div><p class="greet">${new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })}</p><h2>${esc(app.label(route))}</h2></div>
    <div class="actions">${can('tasks.manage') ? `<button class="btn primary" id="new">${icon('plus')}Nova tarefa</button>` : ''}</div></div>${tabs}<div id="md">${skeleton(5)}</div>`;
  let manualWhen = false;
  async function load() {
    const box = $('#md', root);
    try {
      const d = await get('/my-day');
      const open = d.overdue.length + d.dueToday.length;
      box.innerHTML = `<div class="grid" style="grid-template-columns:minmax(0,1.6fr) minmax(0,1fr);align-items:start" id="mdg">
        <div class="stack">
          <section class="card"><div class="card-h">${icon('sticky-note')}<h3>Anotação rápida</h3><span class="hint">só você vê</span></div>
            <form id="nf" class="stack" style="gap:8px">
              <div class="note-in"><input class="input" name="body" placeholder="Ex.: ligar para o João amanhã 14h" maxlength="1000" aria-label="Nova anotação" autocomplete="off"><button class="btn primary" aria-label="Adicionar">${icon('plus')}</button></div>
              <div class="row" style="gap:10px;align-items:center;flex-wrap:wrap">
                <label class="row" style="gap:6px;align-items:center">${icon('clock')}<input class="input" type="datetime-local" name="remind_at" style="width:auto" aria-label="Dia e hora do lembrete"></label>
                ${d.can_block ? `<label class="check"><input type="checkbox" name="agenda"> Bloquear o horário na Agenda</label>` : ''}
                <span class="hint" id="nfHint">Escreva o dia e a hora no texto (hoje, amanhã, sexta, 15/12, 14h) ou escolha ao lado.</span></div></form>
            ${d.notes.length ? d.notes.map(n => `<div class="task-row ${n.done_at ? 'done' : ''}"><button class="tick ${n.done_at ? 'on' : ''}" data-note="${n.id}" data-done="${n.done_at ? 1 : 0}" aria-label="Marcar anotação">${icon('check')}</button>
              <span class="tt"><b style="font-weight:450">${esc(n.body)}</b><small>${n.remind_at ? `${icon('clock')} ${when(n.remind_at, d.today)}${n.block_id ? ' · na Agenda' : ''}` : fmtRel(n.created_at)}</small></span>
              <button class="icon-btn" data-ndel="${n.id}" aria-label="Apagar anotação">${icon('trash')}</button></div>`).join('') : ''}
          </section>
          <section class="card"><div class="card-h">${icon('sun')}<h3>Tarefas para hoje</h3><span class="hint">${open ? `${open} pendente${open > 1 ? 's' : ''}` : ''}</span>${tasksOn ? '<a class="hint" href="#/meu-dia?aba=tarefas" style="margin-left:auto">todas as tarefas</a>' : ''}</div>
            ${d.overdue.length ? `<div class="hint" style="margin:-4px 0 4px;color:var(--destructive)">Atrasadas</div>${d.overdue.map(t => taskRow(t, d.today, { showAssignee: false })).join('')}` : ''}
            ${d.dueToday.length ? `${d.overdue.length ? '<div class="hint" style="margin:12px 0 4px">Vencem hoje</div>' : ''}${d.dueToday.map(t => taskRow(t, d.today, { showAssignee: false })).join('')}` : ''}
            ${!open ? empty('check', 'Nada pendente para hoje', d.doneToday.length ? `Você concluiu ${d.doneToday.length} tarefa${d.doneToday.length > 1 ? 's' : ''} hoje.` : 'Tarefas com prazo para hoje aparecem aqui.') : ''}
          </section>
          ${d.priority.length ? `<section class="card"><div class="card-h">${icon('zap')}<h3>Prioridades próximas</h3></div>${d.priority.map(t => taskRow(t, d.today, { showAssignee: false })).join('')}</section>` : ''}
          ${d.doneToday.length ? `<section class="card"><div class="card-h">${icon('check-square')}<h3>Concluídas hoje</h3></div>${d.doneToday.map(t => taskRow({ ...t, status: 'done' }, d.today)).join('')}</section>` : ''}
        </div>
        <div class="stack">
          <section class="card"><div class="card-h">${icon('calendar')}<h3>Minha agenda de hoje</h3>${moduleActive('schedule') && can('schedule.view') ? '<a class="hint" href="#/agenda" style="margin-left:auto">abrir agenda</a>' : ''}</div>
            ${d.agenda.length ? `<div class="list">${d.agenda.map(a => `<a href="${a.kind === 'appointment' ? '#/agenda' : '#/meu-dia'}"><span class="t1">${icon(a.kind === 'appointment' ? 'calendar' : 'sticky-note')} ${esc(a.title)}${a.blocked ? ' <span class="hint">· bloqueado</span>' : ''}</span><b class="num">${a.starts_at.slice(11, 16)}</b></a>`).join('')}</div>`
              : '<p class="hint">Nada marcado para hoje. Anote algo com horário e ele aparece aqui.</p>'}
          </section>
          <section class="card"><div class="card-h">${icon('bell')}<h3>Notificações</h3></div>
            ${d.notifications.length ? `<div class="list">${d.notifications.map(n => `<a href="${esc(n.link || '#/meu-dia')}"><span class="t1"><b style="font-weight:550">${esc(n.title)}</b><br><span class="hint">${esc(n.body || '')}</span></span><span class="hint">${fmtRel(n.created_at)}</span></a>`).join('')}</div>` : '<p class="hint">Nenhuma notificação nova.</p>'}
          </section>
        </div></div>`;
      if (matchMedia('(max-width: 900px)').matches) $('#mdg', box).style.gridTemplateColumns = 'minmax(0,1fr)';
      const f = $('#nf', box), hint = $('#nfHint', box);
      manualWhen = false;
      f.body.oninput = () => { if (manualWhen) return; const w = parseWhen(f.body.value); f.remind_at.value = w || ''; hint.textContent = w ? `Lembrete: ${when(w, d.today)}` : 'Escreva o dia e a hora no texto (hoje, amanhã, sexta, 15/12, 14h) ou escolha ao lado.'; };
      f.remind_at.oninput = () => { manualWhen = !!f.remind_at.value; };
      f.onsubmit = async e => {
        e.preventDefault(); const v = f.body.value.trim(); if (!v) return;
        try { await post('/notes', { body: v, remind_at: f.remind_at.value || null, agenda: !!(f.agenda && f.agenda.checked) }); if (f.remind_at.value) toast(`Lembrete marcado: ${when(f.remind_at.value, d.today)}`, { tone: 'success' }); load(); } catch (x) { toastError(x); }
      };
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
