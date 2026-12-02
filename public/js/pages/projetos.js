// BOUT Projects: lista de projetos com progresso, Kanban por projeto (arrastar entre colunas), tarefa com subtarefas,
// dependências, checklist, comentários, arquivos e histórico; calendário de prazos.
import { get, post, put } from '../api.js';
import { $, $$, esc, icon, empty, errorBox, skeleton, drawer, modal, toast, toastError, busy, opts, badge, fmtDate, fmtDateFull, fmtDateTime, localToday, confirmDialog, PRIORITY } from '../ui.js';

const COLS = [['open', 'A fazer'], ['in_progress', 'Em andamento'], ['done', 'Concluído']];
const PTONE = { planning: 'neutral', active: 'accent', paused: 'warning', done: 'success', canceled: 'destructive' };
const changed = () => window.dispatchEvent(new CustomEvent('bout:data'));
let SET = null;
async function setup(force) { if (!SET || force) SET = await get('/projects/setup'); return SET; }
const ini = n => String(n || '?').split(' ').map(s => s[0]).slice(0, 2).join('').toUpperCase();
const bar = pct => `<div style="height:6px;border-radius:99px;background:var(--muted);overflow:hidden"><div style="height:100%;width:${pct}%;background:var(--primary)"></div></div>`;

/* ---------- projeto (criar/editar) ---------- */
export async function openProjectForm(app, id = null, onSaved) {
  let S; try { S = await setup(true); } catch (e) { return toastError(e); }
  let p = { status: 'active' }; if (id) { try { p = await get('/projects/p/' + id); } catch (e) { return toastError(e); } }
  const d = drawer({ title: id ? 'Editar projeto' : 'Novo projeto', body: `<form id="pF" class="form-grid" novalidate>
      <label class="field full"><span>Nome *</span><input class="input" name="name" maxlength="160" value="${esc(p.name)}" required></label>
      <label class="field full"><span>Descrição</span><textarea class="textarea" name="description" maxlength="4000">${esc(p.description)}</textarea></label>
      <label class="field full"><span>Cliente (opcional)</span><input class="input" name="customer_name" list="pjCl" value="${esc(p.customer ? p.customer.name : '')}" autocomplete="off" placeholder="Digite para buscar"><datalist id="pjCl"></datalist><input type="hidden" name="customer_id" value="${esc(p.customer_id)}"></label>
      <label class="field"><span>Responsável</span><select class="select" name="owner_user_id">${opts([['', 'Eu'], ...S.team.map(u => [u.id, u.name])], p.owner_user_id)}</select></label>
      <label class="field"><span>Situação</span><select class="select" name="status">${opts(Object.entries(S.statuses), p.status)}</select></label>
      <label class="field"><span>Início</span><input class="input" type="date" name="start_date" value="${esc(p.start_date)}"></label>
      <label class="field"><span>Prazo</span><input class="input" type="date" name="due_date" value="${esc(p.due_date)}"></label>
      <label class="field"><span>Cor</span><input class="input" type="color" name="color" value="${esc(p.color || '#6366f1')}" style="height:40px;padding:4px"></label>
    </form>`, footer: `${id ? `<button class="btn secondary" id="pArc">${icon('archive')}Arquivar</button><span class="grow"></span>` : ''}<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" id="pSave">Salvar</button>` });
  const f = $('#pF', d.el); let map = new Map(), tm;
  f.customer_name.oninput = () => { f.customer_id.value = map.get(f.customer_name.value) || ''; clearTimeout(tm); const q = f.customer_name.value.trim(); if (q.length < 2) return;
    tm = setTimeout(async () => { try { const r = await get('/customers?q=' + encodeURIComponent(q)); map = new Map(r.rows.map(c => [c.name, c.id])); $('#pjCl', d.el).innerHTML = r.rows.map(c => `<option value="${esc(c.name)}">`).join(''); f.customer_id.value = map.get(f.customer_name.value) || ''; } catch (_) {} }, 200); };
  $('#pSave', d.el).onclick = async e => {
    const b = { name: f.name.value, description: f.description.value, customer_id: f.customer_name.value.trim() ? f.customer_id.value || null : null, owner_user_id: f.owner_user_id.value || null, status: f.status.value, start_date: f.start_date.value || null, due_date: f.due_date.value || null, color: f.color.value };
    if (f.customer_name.value.trim() && !b.customer_id) return toast('Escolha o cliente da lista ou deixe em branco', { tone: 'error' });
    busy(e.currentTarget, true);
    try { const r = id ? await put('/projects/p/' + id, b) : await post('/projects', b); toast('Projeto salvo'); d.close(); changed(); onSaved && onSaved(id || r.id); }
    catch (x) { toastError(x); } finally { busy(e.currentTarget, false); }
  };
  const arc = $('#pArc', d.el);
  if (arc) arc.onclick = async () => { if (!await confirmDialog({ title: 'Arquivar projeto', message: 'O projeto sai da lista. Tarefas e histórico ficam guardados.', confirm: 'Arquivar' })) return; try { await post(`/projects/p/${id}/archive`); toast('Projeto arquivado'); d.close(); changed(); onSaved && onSaved(null); } catch (x) { toastError(x); } };
}

/* ---------- tarefa ---------- */
function taskForm(S, t = {}) {
  return `<label class="field full"><span>Título *</span><input class="input" name="title" maxlength="200" value="${esc(t.title)}" required></label>
    <label class="field full"><span>Descrição</span><textarea class="textarea" name="description" maxlength="4000">${esc(t.description)}</textarea></label>
    <label class="field"><span>Responsável</span><select class="select" name="assignee_user_id">${opts([['', '—'], ...S.team.map(u => [u.id, u.name])], t.assignee_user_id)}</select></label>
    <label class="field"><span>Prioridade</span><select class="select" name="priority">${opts(Object.entries(PRIORITY).map(([k, v]) => [k, v[0]]), t.priority || 'medium')}</select></label>
    <label class="field"><span>Início</span><input class="input" type="date" name="start_date" value="${esc(t.start_date)}"></label>
    <label class="field"><span>Prazo</span><input class="input" type="date" name="due_date" value="${esc(t.due_date)}"></label>
    <label class="field"><span>Repetir</span><select class="select" name="recurrence">${opts([['', 'Não repete'], ...Object.entries(S.recurrences)], t.recurrence)}</select></label>
    <label class="field"><span>Repetir até</span><input class="input" type="date" name="recurrence_until" value="${esc(t.recurrence_until)}"></label>`;
}
const taskBody = f => ({ title: f.title.value, description: f.description.value, assignee_user_id: f.assignee_user_id.value || null, priority: f.priority.value, start_date: f.start_date.value || null, due_date: f.due_date.value || null, recurrence: f.recurrence.value || null, recurrence_until: f.recurrence_until.value || null });
async function newTask(app, projectId, { status = 'open', parent = null } = {}, onSaved) {
  const S = await setup();
  const d = drawer({ title: parent ? 'Nova subtarefa' : 'Nova tarefa', body: `<form id="tF" class="form-grid" novalidate>${taskForm(S)}
    <label class="field full"><span>Checklist (um item por linha)</span><textarea class="textarea" name="checklist"></textarea></label></form>`,
    footer: `<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" id="tSave">${icon('plus')}Criar</button>` });
  const f = $('#tF', d.el);
  $('#tSave', d.el).onclick = async e => {
    busy(e.currentTarget, true);
    try { await post(`/projects/p/${projectId}/tasks`, { ...taskBody(f), status, parent_task_id: parent, checklist: f.checklist.value.split('\n').map(s => s.trim()).filter(Boolean) }); toast('Tarefa criada'); d.close(); changed(); onSaved && onSaved(); }
    catch (x) { toastError(x); } finally { busy(e.currentTarget, false); }
  };
}
export async function openTask(app, id, onChange) {
  const S = await setup();
  const d = drawer({ title: 'Tarefa', body: skeleton(6) }), body = $('.drawer-b', d.el), title = $('.drawer-h h2', d.el);
  const base = '/projects/tasks/' + id;
  const act = async (fn, msg, btn) => { if (btn) busy(btn, true); try { await fn(); if (msg) toast(msg); changed(); onChange && onChange(); await load(); } catch (x) { toastError(x); } finally { if (btn && btn.isConnected) busy(btn, false); } };
  async function load() {
    let t; try { t = await get(base); } catch (e) { body.innerHTML = errorBox(e, false); return; }
    title.textContent = t.title; const M = S.can.manage, mine = M || t.assignee_user_id === app.S.boot.user.id;
    body.innerHTML = `<div class="stack">
      <div class="row" style="flex-wrap:wrap;gap:8px;align-items:center"><span class="hint">${esc(t.project.name)}</span>${t.parent_task_id ? badge('Subtarefa') : ''}${t.blocked ? badge('Bloqueada', 'warning') : ''}${t.late ? badge('Atrasada', 'destructive') : ''}${t.recurrence ? badge(S.recurrences[t.recurrence], 'accent') : ''}</div>
      ${mine ? `<div class="chips">${COLS.map(([k, l]) => `<button class="btn ${t.status === k ? 'primary' : 'secondary'} sm" data-st="${k}" ${t.status === k ? 'disabled' : ''}>${l}</button>`).join('')}</div>` : badge(COLS.find(c => c[0] === t.status)?.[1] || t.status)}
      ${t.blocked ? `<div class="callout warning">${icon('alert-triangle')}<div>Só pode ser concluída depois de: ${t.depends_on.filter(x => x.status !== 'done').map(x => esc(x.title)).join(', ')}</div></div>` : ''}
      <section class="card"><div class="card-h"><h3>Detalhes</h3></div>${M ? `<form id="eF" class="form-grid" novalidate>${taskForm(S, t)}<div class="full"><button type="button" class="btn secondary sm" id="eSave">Salvar</button></div></form>`
        : `<p>${esc(t.description || 'Sem descrição.')}</p><p class="hint">${t.assignee ? 'Responsável: ' + esc(t.assignee) + ' · ' : ''}${t.due_date ? 'Prazo: ' + fmtDateFull(t.due_date) : ''}</p>`}</section>
      ${t.parent_task_id ? '' : `<section class="card"><div class="card-h"><h3>Subtarefas</h3>${M ? `<button class="btn secondary sm" id="sAdd">${icon('plus')}Subtarefa</button>` : ''}</div>
        <div class="list">${t.subtasks.map(s => `<div><label class="check t1"><input type="checkbox" data-sub="${s.id}" ${s.status === 'done' ? 'checked' : ''} ${M || s.assignee_user_id === app.S.boot.user.id ? '' : 'disabled'}> ${esc(s.title)}</label><span class="hint">${esc(s.assignee || '')}${s.due_date ? ' · ' + fmtDate(s.due_date) : ''}</span><button class="icon-btn" data-open="${s.id}" aria-label="Abrir">${icon('arrow-up-right')}</button></div>`).join('') || '<p class="hint">Nenhuma.</p>'}</div></section>`}
      <section class="card"><div class="card-h"><h3>Depende de</h3></div>
        <div class="list">${t.depends_on.map(x => `<div><span class="t1">${esc(x.title)}</span>${badge(x.status === 'done' ? 'Concluída' : 'Pendente', x.status === 'done' ? 'success' : 'warning')}${M ? `<button class="icon-btn" data-dep="${x.dep_id}" aria-label="Retirar">${icon('trash')}</button>` : ''}</div>`).join('') || '<p class="hint">Nenhuma dependência.</p>'}</div>
        ${M && t.candidates.length ? `<div class="toolbar" style="margin-top:10px"><select class="select" id="dSel">${opts([['', 'Escolha a tarefa…'], ...t.candidates.filter(c => !t.depends_on.some(x => x.id === c.id)).map(c => [c.id, c.title])], '')}</select><button class="btn secondary sm" id="dAdd">Adicionar</button></div>` : ''}
        ${t.blocking.length ? `<p class="hint" style="margin-top:8px">Esta tarefa libera: ${t.blocking.map(x => esc(x.title)).join(', ')}</p>` : ''}</section>
      <section class="card"><div class="card-h"><h3>Checklist</h3>${t.check_total ? `<span class="hint">${t.check_done}/${t.check_total}</span>` : ''}</div>
        <div class="list">${t.checklist.map(k => `<div><label class="check t1"><input type="checkbox" data-ck="${k.id}" ${k.done_at ? 'checked' : ''} ${mine ? '' : 'disabled'}> ${esc(k.text)}</label>${k.done_at ? `<span class="hint">${esc(k.done_by_name || '')}</span>` : ''}${mine ? `<button class="icon-btn" data-cka="${k.id}" aria-label="Retirar">${icon('trash')}</button>` : ''}</div>`).join('') || '<p class="hint">Sem itens.</p>'}</div>
        ${mine ? `<div class="toolbar" style="margin-top:10px"><input class="input" id="ckT" maxlength="200" placeholder="Novo item"><button class="btn secondary sm" id="ckAdd">${icon('plus')}Incluir</button></div>` : ''}</section>
      <section class="card"><div class="card-h"><h3>Comentários</h3></div>
        <div class="list">${t.comments.map(c => `<div><span class="t1" style="white-space:normal"><b>${esc(c.user)}</b> ${esc(c.body)}<br><span class="hint">${fmtDateTime(c.created_at)}</span></span>${M || c.user_id === app.S.boot.user.id ? `<button class="icon-btn" data-cm="${c.id}" aria-label="Retirar">${icon('trash')}</button>` : ''}</div>`).join('') || '<p class="hint">Nenhum comentário.</p>'}</div>
        <div class="toolbar" style="margin-top:10px"><input class="input" id="cmT" maxlength="4000" placeholder="Escreva um comentário"><button class="btn secondary sm" id="cmAdd">Comentar</button></div></section>
      <section class="card"><div class="card-h"><h3>Arquivos</h3></div>
        <div class="list">${t.attachments.map(a => `<div><span class="t1">${icon('file-text')} ${esc(a.name)} <span class="hint">· ${Math.ceil(a.size / 1024)} KB</span></span><button class="btn secondary sm" data-at="${a.id}">Abrir</button>${M ? `<button class="icon-btn" data-ata="${a.id}" aria-label="Retirar">${icon('trash')}</button>` : ''}</div>`).join('') || '<p class="hint">Nenhum arquivo.</p>'}</div>
        ${mine ? `<div class="toolbar" style="margin-top:10px"><input type="file" id="atF" multiple></div><p class="hint">Até 3 MB por arquivo.</p>` : ''}</section>
      <section class="card"><div class="card-h"><h3>Histórico</h3></div><div class="list">${t.events.map(e => `<div><span class="t1" style="white-space:normal">${esc(e.text)}</span><span class="hint">${esc(e.user || 'Sistema')} · ${fmtDateTime(e.created_at)}</span></div>`).join('') || '<p class="hint">—</p>'}</div></section>
      ${M ? `<div><button class="btn secondary sm" id="tArc">${icon('archive')}Arquivar tarefa</button></div>` : ''}
    </div>`;
    $$('[data-st]', body).forEach(b => b.onclick = () => act(() => post(base + '/move', { status: b.dataset.st }), 'Tarefa movida', b));
    const es = $('#eSave', body); if (es) es.onclick = () => act(() => put(base, taskBody($('#eF', body))), 'Tarefa salva', es);
    const sa = $('#sAdd', body); if (sa) sa.onclick = () => newTask(app, t.project_id, { parent: t.id }, () => { onChange && onChange(); load(); });
    $$('[data-sub]', body).forEach(c => c.onchange = () => act(() => post(`/projects/tasks/${c.dataset.sub}/move`, { status: c.checked ? 'done' : 'open' })));
    $$('[data-open]', body).forEach(b => b.onclick = () => openTask(app, b.dataset.open, onChange));
    const da = $('#dAdd', body); if (da) da.onclick = () => { const v = $('#dSel', body).value; if (v) act(() => post(base + '/dependencies', { depends_on_id: v }), 'Dependência incluída', da); };
    $$('[data-dep]', body).forEach(b => b.onclick = () => act(() => post(`${base}/dependencies/${b.dataset.dep}/archive`), 'Dependência retirada'));
    $$('[data-ck]', body).forEach(c => c.onchange = () => act(() => post(`${base}/checklist/${c.dataset.ck}`, { done: c.checked })));
    $$('[data-cka]', body).forEach(c => c.onclick = () => act(() => post(`${base}/checklist/${c.dataset.cka}`, { archive: true })));
    const ck = $('#ckAdd', body); if (ck) ck.onclick = () => { const v = $('#ckT', body).value.trim(); if (v) act(() => post(base + '/checklist', { text: v }), null, ck); };
    const cm = $('#cmAdd', body); cm.onclick = () => { const v = $('#cmT', body).value.trim(); if (v) act(() => post(base + '/comments', { body: v }), null, cm); };
    $$('[data-cm]', body).forEach(b => b.onclick = async () => { if (await confirmDialog({ title: 'Retirar comentário', message: 'O comentário deixa de aparecer.', confirm: 'Retirar', tone: 'destructive' })) act(() => post(`${base}/comments/${b.dataset.cm}/archive`)); });
    $$('[data-at]', body).forEach(b => b.onclick = async () => {
      busy(b, true);
      try { const a = await get(`${base}/attachments/${b.dataset.at}`), url = URL.createObjectURL(new Blob([Uint8Array.from(atob(a.data), ch => ch.charCodeAt(0))], { type: a.mime }));
        if (a.mime.startsWith('image/') || a.mime === 'application/pdf') window.open(url, '_blank', 'noopener'); else { const l = document.createElement('a'); l.href = url; l.download = a.name; document.body.append(l); l.click(); l.remove(); } }
      catch (x) { toastError(x); } finally { busy(b, false); }
    });
    $$('[data-ata]', body).forEach(b => b.onclick = async () => { if (await confirmDialog({ title: 'Retirar arquivo', message: 'O arquivo deixa de aparecer na tarefa.', confirm: 'Retirar', tone: 'destructive' })) act(() => post(`${base}/attachments/${b.dataset.ata}/archive`), 'Arquivo retirado'); });
    const af = $('#atF', body);
    if (af) af.onchange = async () => { for (const file of af.files) { try { const data = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(file); }); await post(base + '/attachments', { name: file.name.slice(0, 160), mime: file.type || 'application/octet-stream', data }); toast(`${file.name} anexado`); } catch (x) { toastError(x); } } load(); };
    const ta = $('#tArc', body); if (ta) ta.onclick = async () => { if (!await confirmDialog({ title: 'Arquivar tarefa', message: 'A tarefa e as subtarefas saem do quadro. O histórico fica guardado.', confirm: 'Arquivar' })) return; await act(() => post(base + '/archive'), 'Tarefa arquivada'); d.close(); };
  }
  await load();
}

/* ---------- página ---------- */
export default async function render({ root, query, app, route }) {
  let S; try { S = await setup(true); } catch (e) { root.innerHTML = errorBox(e, false); return; }
  const st = { id: query.get('id') || null, tab: query.get('aba') === 'calendario' ? 'calendario' : 'projetos', status: 'open', q: '', month: localToday().slice(0, 7), mine: false };
  root.innerHTML = `<div class="ph"><div><h2>${esc(app.label(route))}</h2><p>Projetos com Kanban, subtarefas, dependências e prazos.</p></div><div class="actions" id="pjA"></div></div><div id="pjB">${skeleton(6)}</div>`;
  const box = $('#pjB', root), acts = $('#pjA', root);
  const nav = () => history.replaceState(null, '', `#/${route.path}${st.id ? '?id=' + st.id : st.tab === 'calendario' ? '?aba=calendario' : ''}`);
  async function show() { nav(); try { if (st.id) await board(); else if (st.tab === 'calendario') await calendar(); else await list(); } catch (e) { box.innerHTML = errorBox(e); const r = $('[data-retry]', box); if (r) r.onclick = show; } }
  const tabs = () => `<div class="seg fin-tabs" style="margin-bottom:18px"><button data-tab="projetos" class="${st.tab === 'projetos' ? 'on' : ''}">${icon('folder-kanban')}Projetos</button><button data-tab="calendario" class="${st.tab === 'calendario' ? 'on' : ''}">${icon('calendar')}Calendário</button></div>`;
  const bindTabs = () => $$('[data-tab]', box).forEach(b => b.onclick = () => { st.tab = b.dataset.tab; show(); });
  async function list() {
    acts.innerHTML = S.can.manage ? `<button class="btn primary" id="nP">${icon('plus')}Novo projeto</button>` : '';
    const n = $('#nP', acts); if (n) n.onclick = () => openProjectForm(app, null, id => { if (id) { st.id = id; } show(); });
    const r = await get(`/projects?status=${st.status}&q=${encodeURIComponent(st.q)}`);
    box.innerHTML = `${tabs()}<div class="toolbar"><input class="input" type="search" id="qq" placeholder="Projeto ou cliente" value="${esc(st.q)}"><select class="select" id="fs" style="width:auto">${opts([['open', 'Em aberto'], ['done', 'Concluídos'], ['canceled', 'Cancelados'], ['all', 'Todos']], st.status)}</select></div>
      ${r.rows.length ? `<div class="grid g3">${r.rows.map(p => `<button class="card" data-p="${p.id}" style="text-align:left;cursor:pointer;display:grid;gap:10px;border-top:3px solid ${esc(p.color || 'var(--border)')}">
        <div class="row" style="justify-content:space-between;gap:8px"><b style="font-size:15px">${esc(p.name)}</b>${badge(p.status_label, PTONE[p.status])}</div>
        <span class="hint">${esc(p.customer || 'Sem cliente')} · ${esc(p.owner || '')}</span>${bar(p.progress.pct)}
        <span class="hint">${p.progress.done}/${p.progress.total} tarefas · ${p.progress.pct}%${p.progress.late ? ` · <span class="dn">${p.progress.late} atrasada${p.progress.late > 1 ? 's' : ''}</span>` : ''}${p.due_date ? ` · prazo <span class="${p.late ? 'dn' : ''}">${fmtDateFull(p.due_date)}</span>` : ''}</span></button>`).join('')}</div>`
      : empty('folder-kanban', st.q || st.status !== 'open' ? 'Nenhum projeto encontrado' : 'Nenhum projeto ainda', 'Crie um projeto e organize as tarefas em colunas.', S.can.manage && !st.q ? `<button class="btn primary" id="nP2">${icon('plus')}Criar projeto</button>` : '')}`;
    bindTabs();
    let tm; $('#qq', box).oninput = e => { clearTimeout(tm); tm = setTimeout(() => { st.q = e.target.value.trim(); list().then(() => { const i = $('#qq', box); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }); }, 300); };
    $('#fs', box).onchange = e => { st.status = e.target.value; list(); };
    $$('[data-p]', box).forEach(b => b.onclick = () => { st.id = b.dataset.p; show(); });
    const n2 = $('#nP2', box); if (n2) n2.onclick = () => openProjectForm(app, null, id => { if (id) st.id = id; show(); });
  }
  async function board() {
    const p = await get('/projects/p/' + st.id);
    acts.innerHTML = `<button class="btn secondary" id="bk">${icon('chevron-left')}Projetos</button>${S.can.manage ? `<button class="btn secondary" id="eP">${icon('edit')}Editar</button><button class="btn primary" id="nT">${icon('plus')}Nova tarefa</button>` : ''}`;
    $('#bk', acts).onclick = () => { st.id = null; show(); };
    if (S.can.manage) { $('#eP', acts).onclick = () => openProjectForm(app, p.id, id => { if (!id) st.id = null; show(); }); $('#nT', acts).onclick = () => newTask(app, p.id, {}, board); }
    const top = p.tasks.filter(t => !t.parent_task_id), meId = app.S.boot.user.id;
    const card = t => `<article class="crm-card ${t.late ? 'late' : ''}" data-id="${t.id}" ${S.can.manage || t.assignee_user_id === meId ? 'draggable="true"' : ''} tabindex="0">
      <b>${esc(t.title)}</b>
      <div class="ft">${t.priority === 'urgent' || t.priority === 'high' ? badge(PRIORITY[t.priority][0], PRIORITY[t.priority][1]) : ''}${t.blocked ? `<span class="fu" title="Bloqueada por dependência">${icon('lock')}</span>` : ''}${t.recurrence ? `<span class="fu" title="Repete">${icon('rotate-ccw')}</span>` : ''}
        ${t.due_date ? `<span class="fu ${t.late ? 'dn' : ''}">${icon('clock')}${fmtDate(t.due_date)}</span>` : ''}${t.sub_total ? `<span class="fu">${icon('layers')}${t.sub_done}/${t.sub_total}</span>` : ''}${t.check_total ? `<span class="fu">${icon('check-square')}${t.check_done}/${t.check_total}</span>` : ''}${t.comments ? `<span class="fu">${icon('sticky-note')}${t.comments}</span>` : ''}
        ${t.assignee ? `<span class="av" title="${esc(t.assignee)}">${esc(ini(t.assignee))}</span>` : ''}</div></article>`;
    box.innerHTML = `<div class="card" style="margin-bottom:16px;display:grid;gap:8px"><div class="row" style="justify-content:space-between;gap:8px;flex-wrap:wrap"><b style="font-size:17px">${esc(p.name)}</b>${badge(p.status_label, PTONE[p.status])}</div>
        ${p.description ? `<p class="hint" style="white-space:pre-wrap">${esc(p.description)}</p>` : ''}${bar(p.progress.pct)}
        <span class="hint">${p.progress.done}/${p.progress.total} tarefas concluídas${p.progress.late ? ` · <span class="dn">${p.progress.late} atrasada${p.progress.late > 1 ? 's' : ''}</span>` : ''}${p.customer ? ' · ' + esc(p.customer.name) : ''}${p.owner ? ' · ' + esc(p.owner.name) : ''}${p.due_date ? ' · prazo ' + fmtDateFull(p.due_date) : ''}</span></div>
      <div class="crm-board">${COLS.map(([k, l]) => { const ts = top.filter(t => t.status === k).sort((a, b) => a.position - b.position); return `<section class="crm-col ${k === 'done' ? 'k-won' : ''}" data-col="${k}"><header><b>${l}</b><span class="hint">${ts.length}</span></header>
        <div class="crm-cards">${ts.map(card).join('') || '<p class="hint crm-empty">Arraste tarefas para cá</p>'}</div>${S.can.manage ? `<button class="btn secondary sm" data-add="${k}">${icon('plus')}Tarefa</button>` : ''}</section>`; }).join('')}</div>
      <section class="card" style="margin-top:16px"><div class="card-h"><h3>Histórico do projeto</h3></div><div class="list">${p.events.slice(0, 15).map(e => `<div><span class="t1" style="white-space:normal">${esc(e.text)}</span><span class="hint">${esc(e.user || 'Sistema')} · ${fmtDateTime(e.created_at)}</span></div>`).join('')}</div></section>`;
    $$('[data-add]', box).forEach(b => b.onclick = () => newTask(app, p.id, { status: b.dataset.add }, board));
    $$('.crm-card', box).forEach(c => { c.onclick = () => openTask(app, c.dataset.id, board); c.onkeydown = e => { if (e.key === 'Enter') openTask(app, c.dataset.id, board); }; });
    let dragId = null;
    $$('.crm-card[draggable]', box).forEach(c => {
      c.addEventListener('dragstart', e => { dragId = c.dataset.id; c.classList.add('drag'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', dragId); });
      c.addEventListener('dragend', () => { c.classList.remove('drag'); $$('.over', box).forEach(x => x.classList.remove('over')); });
    });
    $$('.crm-col', box).forEach(col => {
      col.addEventListener('dragover', e => { if (!dragId) return; e.preventDefault(); col.classList.add('over'); });
      col.addEventListener('dragleave', e => { if (!col.contains(e.relatedTarget)) col.classList.remove('over'); });
      col.addEventListener('drop', async e => {
        e.preventDefault(); col.classList.remove('over'); if (!dragId) return;
        const tgt = e.target.closest('.crm-card'), before = tgt && tgt.dataset.id !== dragId ? tgt.dataset.id : null, id = dragId; dragId = null;
        try { await post(`/projects/tasks/${id}/move`, { status: col.dataset.col, before_id: before }); changed(); } catch (x) { toastError(x); }
        board();
      });
    });
  }
  async function calendar() {
    acts.innerHTML = '';
    const [y, m] = st.month.split('-').map(Number), first = `${st.month}-01`, last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
    const r = await get(`/projects/calendar?from=${first}&to=${last}&mine=${st.mine ? 1 : 0}`);
    const by = new Map(); r.rows.forEach(t => { if (!by.has(t.due_date)) by.set(t.due_date, []); by.get(t.due_date).push(t); });
    const label = new Date(first + 'T12:00:00').toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }), td = localToday();
    box.innerHTML = `${tabs()}<div class="toolbar"><button class="btn secondary sm" data-mv="-1" aria-label="Mês anterior">${icon('chevron-left')}</button><b style="text-transform:capitalize;min-width:150px;text-align:center">${esc(label)}</b><button class="btn secondary sm" data-mv="1" aria-label="Próximo mês" style="transform:scaleX(-1)">${icon('chevron-left')}</button><label class="check"><input type="checkbox" id="mn" ${st.mine ? 'checked' : ''}> Só as minhas</label></div>
      ${by.size ? `<div class="stack">${[...by.entries()].map(([dte, ts]) => `<section class="card"><div class="card-h"><h3 class="${dte < td ? '' : ''}">${fmtDateFull(dte)}${dte === td ? ' · hoje' : ''}</h3></div><div class="list">${ts.map(t => `<a href="#" data-t="${t.id}"><span style="width:10px;height:10px;border-radius:50%;background:${esc(t.color || 'var(--muted-foreground)')};flex:none"></span><span class="t1">${esc(t.title)} <span class="hint">· ${esc(t.project)}</span></span><span class="hint">${esc(t.assignee || '')}</span>${badge(COLS.find(c => c[0] === t.status)[1], t.status === 'done' ? 'success' : t.due_date < td ? 'destructive' : 'neutral')}</a>`).join('')}</div></section>`).join('')}</div>`
      : empty('calendar', 'Nenhum prazo neste mês', 'As tarefas de projeto com prazo aparecem aqui.')}`;
    bindTabs();
    $$('[data-mv]', box).forEach(b => b.onclick = () => { const d = new Date(Date.UTC(y, m - 1 + Number(b.dataset.mv), 1)); st.month = d.toISOString().slice(0, 7); calendar(); });
    $('#mn', box).onchange = e => { st.mine = e.target.checked; calendar(); };
    $$('[data-t]', box).forEach(a => a.onclick = e => { e.preventDefault(); openTask(app, a.dataset.t, calendar); });
  }
  await show();
  if (query.get('novo') === '1' && S.can.manage && !st.id) openProjectForm(app, null, id => { if (id) st.id = id; show(); });
}
