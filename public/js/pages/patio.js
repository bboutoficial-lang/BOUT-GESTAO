// Oficina · fila e pátio. Fila de trabalho (Hoje): cada cartão diz a próxima ação, quem precisa agir, há quanto tempo
// está parado e a promessa de entrega; o mecânico começa, pausa e conclui a tarefa ali mesmo. Pátio: quadro por fase,
// por box ou lista compacta, com conflitos sinalizados. Na OS: box, promessa com histórico, impedimento e tempos.
import { get, post } from '../api.js';
import { $, $$, esc, icon, badge, modal, toast, toastError, busy, opts, skeleton, empty, fmtDateTime, errorBox } from '../ui.js';

export const PAUSE = { parts: 'Aguardando peça', approval: 'Aguardando aprovação', break: 'Intervalo', other_job: 'Outro serviço', tool: 'Ferramenta ou equipamento', end_of_day: 'Fim do expediente', other: 'Outro' };
const BLOCK = { parts: 'Aguardando peça', approval: 'Aguardando aprovação do cliente', customer: 'Aguardando o cliente', third_party: 'Serviço de terceiro', tool: 'Ferramenta ou equipamento', other: 'Outro motivo' };
const PT = { approval: 'warning', queue: 'neutral', doing: 'accent', blocked: 'destructive', ready: 'success' };
const fmtP = p => (p ? `${p.slice(8, 10)}/${p.slice(5, 7)} às ${p.slice(11, 16)}` : '');
const dur = m => (m < 60 ? `${m} min` : m < 1440 ? `${Math.floor(m / 60)} h${m % 60 ? ' ' + (m % 60) + ' min' : ''}` : `${Math.floor(m / 1440)} d ${Math.floor((m % 1440) / 60)} h`);
const liveMin = i => Math.round(((i.active_ms ?? i.productive_ms ?? 0) + (i.work_state === 'doing' && i.run_since && i.active_ms !== undefined ? Date.now() - Date.parse(i.run_since) : 0)) / 6e4);
const pref = (k, d) => { try { return localStorage.getItem(k) ?? d; } catch (_) { return d; } };
const setPref = (k, v) => { try { localStorage.setItem(k, v); } catch (_) { /* sem armazenamento */ } };

/* ---------- tarefa: iniciar, pausar, retomar, concluir ---------- */
// Botões de uma tarefa no detalhe da OS (item autorizado)
export function taskControls(i) {
  // peça não tem cronômetro: é marcada como instalada
  if (i.kind === 'product') return i.work_state === 'done' ? `${badge('Instalada', 'success')} <button class="btn secondary sm" data-ux="${i.id}">Desfazer</button>` : `<button class="btn secondary sm" data-x="${i.id}">${icon('check')}Marcar instalada</button>`;
  const m = liveMin(i), t = m ? ` · ${dur(m)}` : '';
  if (i.work_state === 'done') return `${badge('Concluída' + t, 'success')} <button class="btn secondary sm" data-ux="${i.id}">Desfazer</button>`;
  if (i.work_state === 'doing') return `${badge('Em execução' + t, 'accent')} <button class="btn secondary sm" data-tw="pause|${i.id}">${icon('clock')}Pausar</button> <button class="btn primary sm" data-tw="finish|${i.id}">${icon('check')}Concluir</button>`;
  if (i.work_state === 'paused') return `${badge(`Pausada${i.pause_reason ? ': ' + PAUSE[i.pause_reason] : ''}${t}`, 'warning')} <button class="btn primary sm" data-tw="resume|${i.id}">${icon('wrench')}Retomar</button> <button class="btn secondary sm" data-tw="finish|${i.id}">Concluir</button>`;
  return `<button class="btn primary sm" data-tw="start|${i.id}">${icon('wrench')}Iniciar</button> <button class="btn ghost sm" data-x="${i.id}">Concluir direto</button>`;
}
function askPause() {
  return new Promise(res => {
    let done = false;
    const m = modal({ title: 'Pausar tarefa', size: 'sm', body: `<form id="paF" class="form-grid"><label class="field full"><span>Motivo *</span><select class="select" name="reason">${opts(Object.entries(PAUSE).filter(([k]) => k !== 'other_job'), 'parts')}</select></label>
      <label class="field full"><span>Observação</span><input class="input" name="note" maxlength="300" placeholder="Opcional (ex.: peça chega às 14h)"></label><p class="hint full" style="margin:0">O tempo em pausa não conta como hora produtiva.</p></form>`,
      actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn primary" id="paOk">Pausar</button>' });
    $('#paOk', m.el).onclick = () => { const f = $('#paF', m.el); done = true; m.close(); res({ reason: f.reason.value, note: f.note.value || null }); };
    m.el.addEventListener('close', () => { if (!done) res(null); });
  });
}
const MSG = { start: 'Tarefa iniciada', resume: 'Tarefa retomada', pause: 'Tarefa pausada', finish: 'Tarefa concluída' };
async function doWork(orderId, itemId, action) {
  let extra = {}; if (action === 'pause') { const p = await askPause(); if (!p) return false; extra = p; }
  const r = await post(`/workshop/orders/${orderId}/items/${itemId}/work`, { action, ...extra });
  if (r.paused_other) toast(`Pausada: ${r.paused_other.description} (OS nº ${r.paused_other.order_number}), para você começar esta`, { timeout: 6000 });
  toast(action === 'finish' && r.task ? `Tarefa concluída · ${dur(r.task.productive_min)} produtivos` : MSG[action], { tone: 'success' });
  return r;
}
// data-tw="ação|item" (detalhe) ou "ação|item|os" (cartões da fila)
export function bindTaskControls(el, orderId, after) {
  $$('[data-tw]', el).forEach(b => b.onclick = async e => {
    e.stopPropagation(); const [a, id, oid] = b.dataset.tw.split('|'); busy(b, true);
    try { if (await doWork(oid || orderId, id, a) !== false) after(); } catch (x) { toastError(x); } finally { if (b.isConnected) busy(b, false); }
  });
}

/* ---------- fila de trabalho (Hoje) ---------- */
function qCard(c, canWork) {
  const nt = c.next_task, doingT = c.tasks.find(t => t.work_state === 'doing');
  const btns = !canWork || !['queue', 'doing'].includes(c.phase) ? ''
    : doingT ? `<button class="btn secondary" data-tw="pause|${doingT.id}|${c.id}">${icon('clock')}Pausar</button><button class="btn primary" data-tw="finish|${doingT.id}|${c.id}">${icon('check')}Concluir ${esc(doingT.description)}</button>`
    : nt ? (nt.kind === 'product' ? `<button class="btn primary" data-tw="finish|${nt.id}|${c.id}">${icon('check')}Marcar instalada: ${esc(nt.description)}</button>`
      : `<button class="btn primary" data-tw="${nt.work_state === 'paused' ? 'resume' : 'start'}|${nt.id}|${c.id}">${icon('wrench')}${nt.work_state === 'paused' ? 'Retomar' : 'Começar'} ${esc(nt.description)}</button>`) : '';
  return `<article class="card q-card ${c.late ? 'late' : ''}" data-oid="${c.id}" tabindex="0">
    <div class="row" style="flex-wrap:wrap;gap:6px;align-items:center">${c.plate ? badge(c.plate, 'accent') : ''}<b>OS nº ${c.number}</b>${badge(c.phase_label, PT[c.phase])}${c.late ? badge('Atrasado', 'destructive') : ''}${c.box ? badge(c.box, 'neutral') : ''}</div>
    <div class="hint" style="margin-top:4px">${esc(c.customer)}${c.model ? ' · ' + esc(c.model) : ''}${c.assigned ? ' · resp. ' + esc(c.assigned) : ''}</div>
    <div class="q-next">${icon(c.phase === 'blocked' ? 'alert-triangle' : c.phase === 'ready' ? 'badge-check' : 'arrow-up-right')}<div><b>${esc(c.next)}</b><div class="hint">Quem: ${esc(c.who)}${c.block && c.block.note && c.block.reason !== 'other' ? ' · ' + esc(c.block.note) : ''}</div></div></div>
    <div class="hint q-meta">${c.promised_at ? `Prometido ${fmtP(c.promised_at)}` : c.due_date ? `Prazo ${c.due_date.split('-').reverse().join('/')}` : 'Sem promessa'}${c.stopped_min >= 30 ? ` · parado há ${dur(c.stopped_min)}` : ''}${c.counts.tasks ? ` · tarefas ${c.counts.done}/${c.counts.tasks}` : ''}${c.pending_approval ? ` · ${c.pending_approval} item(ns) aguardando aprovação` : ''}</div>
    ${c.conflicts.map(x => `<div class="hint dn">${icon('alert-triangle')} ${esc(x)}</div>`).join('')}
    ${btns ? `<div class="q-act">${btns}</div>` : ''}</article>`;
}
export async function queuePanel(box, X) {   // X: { S, openOrder, indicator, onIndicator }
  let mine = pref('bout-fila-mine', X.S.can.close ? '0' : '1') === '1';
  async function draw() {
    let r; try { r = await get('/workshop/yard' + (mine ? '?mine=1' : '')); } catch (e) { box.innerHTML = errorBox(e, false); return; }
    const I = X.indicator, T = r.totals;
    box.innerHTML = `<div class="grid g4" style="margin-bottom:14px">
        ${I ? `<button class="card kpi" id="wkI" style="text-align:left;cursor:pointer"><div class="l">${icon('bar-chart')}Aprovado ÷ orçado (mês)</div><div class="v num">${I.pct === null ? '<span class="nb">sem base no período</span>' : I.pct.toLocaleString('pt-BR') + '%'}</div></button>` : ''}
        <div class="card kpi"><div class="l">${icon('alert-triangle')}Atrasados</div><div class="v num ${r.late ? 'dn' : ''}">${r.late}</div></div>
        <div class="card kpi"><div class="l">${icon('clock')}Prometidos para hoje</div><div class="v num">${r.promised_today}</div></div>
        <div class="card kpi"><div class="l">${icon('wrench')}Parados</div><div class="v num ${T.blocked ? 'dn' : ''}">${T.blocked}</div></div></div>
      <div class="toolbar" style="margin-bottom:10px"><div class="seg"><button data-mn="0" class="${mine ? '' : 'on'}">Toda a oficina</button><button data-mn="1" class="${mine ? 'on' : ''}">Minhas</button></div><span class="grow"></span><span class="hint">${r.cards.length} veículo(s) · ordem: atrasados, depois a promessa mais próxima</span></div>
      ${r.cards.length ? `<div class="q-list">${r.cards.map(c => qCard(c, X.S.can.manage)).join('')}</div>` : empty('wrench', mine ? 'Nada com você agora' : 'Pátio vazio', mine ? 'As tarefas autorizadas que forem suas ou sem mecânico aparecem aqui.' : 'Registre a entrada de um veículo ou um novo orçamento.')}`;
    $$('[data-mn]', box).forEach(b => b.onclick = () => { mine = b.dataset.mn === '1'; setPref('bout-fila-mine', mine ? '1' : '0'); draw(); });
    const wk = $('#wkI', box); if (wk) wk.onclick = () => X.onIndicator && X.onIndicator();
    $$('[data-oid]', box).forEach(el => { const go = () => X.openOrder(el.dataset.oid, draw); el.onclick = e => { if (!e.target.closest('button')) go(); }; el.onkeydown = e => { if (e.key === 'Enter' && e.target === el) go(); }; });
    bindTaskControls(box, null, draw);
  }
  await draw();
}

/* ---------- pátio: por fase, por box ou lista ---------- */
export async function yardPanel(box, X) {
  let view = pref('bout-patio-view', 'fase');
  async function draw() {
    let r; try { r = await get('/workshop/yard'); } catch (e) { box.innerHTML = errorBox(e, false); return; }
    const mini = c => `<div class="yd-card ${c.late ? 'late' : ''}" data-oid="${c.id}" tabindex="0"><div class="row" style="gap:6px;flex-wrap:wrap;align-items:center">${c.plate ? badge(c.plate, 'accent') : ''}<b>nº ${c.number}</b>${c.late ? badge('Atrasado', 'destructive') : ''}</div>
      <div class="hint">${esc(c.model || c.title || '')}${c.assigned ? ' · ' + esc(c.assigned) : ''}</div><div style="margin-top:4px;font-size:13px">${esc(c.next)}</div>
      <div class="hint">${c.promised_at ? fmtP(c.promised_at) : 'sem promessa'}${c.stopped_min >= 30 ? ' · parado ' + dur(c.stopped_min) : ''}</div>${c.conflicts.length ? `<div class="hint dn">${icon('alert-triangle')} ${esc(c.conflicts[0])}</div>` : ''}</div>`;
    let content;
    if (view === 'lista') content = r.cards.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Veículo</th><th>Fase</th><th>Próxima ação</th><th class="hm">Box</th><th>Promessa</th><th class="hm">Parado</th></tr></thead><tbody>
      ${r.cards.map(c => `<tr class="click" data-oid="${c.id}" tabindex="0"><td>${c.plate ? badge(c.plate, 'accent') : ''} <b>nº ${c.number}</b><div class="hint">${esc(c.customer)}</div></td><td>${badge(c.phase_label, PT[c.phase])}</td>
        <td>${esc(c.next)}<div class="hint">${esc(c.who)}</div>${c.conflicts.length ? `<div class="hint dn">${esc(c.conflicts[0])}</div>` : ''}</td><td class="hm">${esc(c.box || '—')}</td><td class="${c.late ? 'dn' : ''}">${c.promised_at ? fmtP(c.promised_at) : '—'}</td><td class="hm">${c.stopped_min >= 30 ? dur(c.stopped_min) : '—'}</td></tr>`).join('')}</tbody></table></div>` : empty('wrench', 'Pátio vazio', '');
    else {
      const cols = view === 'box' ? [...r.boxes.map(b => [b.id, b.name]), ['', 'Sem box']] : Object.entries(r.phases);
      const of = k => r.cards.filter(c => (view === 'box' ? (c.box_id || '') === k : c.phase === k));
      content = view === 'box' && !r.boxes.length ? `<div class="callout">${icon('info')}<span>Cadastre os boxes (elevadores, vagas) no botão "Boxes" para ver o pátio por box.</span></div>`
        : `<div class="yd-cols">${cols.map(([k, l]) => { const L = of(k); return `<section class="yd-col"><div class="yd-h"><b>${esc(l)}</b><span class="hint">${L.length}</span></div>${L.map(mini).join('') || '<p class="hint" style="margin:6px 0">—</p>'}</section>`; }).join('')}</div>`;
    }
    box.innerHTML = `<div class="toolbar" style="margin-bottom:12px"><div class="seg">${[['fase', 'Por fase'], ['box', 'Por box'], ['lista', 'Lista']].map(([k, l]) => `<button data-vw="${k}" class="${view === k ? 'on' : ''}">${l}</button>`).join('')}</div><span class="grow"></span>
      ${X.S.can.manage ? `<button class="btn secondary sm" id="bxM">${icon('layers')}Boxes</button>` : ''}</div>${content}`;
    $$('[data-vw]', box).forEach(b => b.onclick = () => { view = b.dataset.vw; setPref('bout-patio-view', view); draw(); });
    $$('[data-oid]', box).forEach(el => { const go = () => X.openOrder(el.dataset.oid, draw); el.onclick = go; el.onkeydown = e => { if (e.key === 'Enter') go(); }; });
    const bm = $('#bxM', box); if (bm) bm.onclick = () => boxesModal(draw);
  }
  await draw();
}
async function boxesModal(after) {
  const m = modal({ title: 'Boxes da oficina', body: '<div id="bxB"></div>', actions: '<button class="btn secondary" data-close>Fechar</button>' });
  const B = $('#bxB', m.el);
  async function draw() {
    let r; try { r = await get('/workshop/boxes'); } catch (e) { B.innerHTML = errorBox(e, false); return; }
    B.innerHTML = `<div class="list">${r.rows.map(b => `<div class="${b.archived_at ? 'muted-row' : ''}"><span class="t1"><b style="font-weight:550">${esc(b.name)}</b> <span class="hint">· ${esc(r.kinds[b.kind])}</span></span><button class="btn ghost sm" data-ba="${b.id}|${b.archived_at ? 1 : 0}">${b.archived_at ? 'Restaurar' : 'Arquivar'}</button></div>`).join('') || '<p class="hint">Nenhum box ainda.</p>'}</div>
      <form id="bxF" class="toolbar" style="margin-top:12px"><input class="input" name="name" maxlength="60" placeholder="Ex.: Box 1, Elevador 2"><select class="select" name="kind" style="width:auto">${opts(Object.entries(r.kinds), 'box')}</select><button class="btn primary sm">${icon('plus')}Incluir</button></form>`;
    $('#bxF', B).onsubmit = async e => { e.preventDefault(); const f = e.target; if (!f.name.value.trim()) return; try { await post('/workshop/boxes', { name: f.name.value, kind: f.kind.value }); draw(); after(); } catch (x) { toastError(x); } };
    $$('[data-ba]', B).forEach(b => b.onclick = async () => { const [id, a] = b.dataset.ba.split('|'); try { await post(`/workshop/boxes/${id}/archive`, { restore: a === '1' }); draw(); after(); } catch (x) { toastError(x); } });
  }
  draw();
}

/* ---------- na OS: box, promessa, impedimento e tempos ---------- */
export async function orderYard(el, orderId, S, after) {
  el.innerHTML = skeleton(3);
  let y; try { y = await get(`/workshop/orders/${orderId}/yard`); } catch (e) { el.innerHTML = errorBox(e, false); return; }
  const M = S.can.manage, lg = y.logs;
  el.innerHTML = `<section class="card"><div class="card-h"><h3>Pátio</h3></div>
      <div class="form-grid">
        <label class="field"><span>Box</span><select class="select" id="yB" ${M ? '' : 'disabled'}>${opts([['', '— sem box —'], ...y.boxes.map(b => [b.id, b.name])], y.box_id || '')}</select></label>
        <label class="field"><span>Entrega prometida (data e hora)</span><input class="input" type="datetime-local" id="yP" value="${esc(y.promised_at || '')}" ${M ? '' : 'disabled'}></label>
        <label class="field"><span>Impedimento</span><select class="select" id="yK" ${M ? '' : 'disabled'}>${opts([['', 'Nenhum: pode seguir'], ...Object.entries(y.block_reasons)], y.block ? y.block.reason : '')}</select></label>
        <label class="field"><span>Observação do impedimento</span><input class="input" id="yN" maxlength="300" value="${esc(y.block ? y.block.note || '' : '')}" ${M ? '' : 'disabled'} placeholder="Ex.: peça chega amanhã às 10h"></label>
        ${M ? '<div class="full"><button class="btn secondary sm" type="button" id="yS">Salvar pátio</button></div>' : ''}</div>
      ${y.block ? `<p class="hint" style="margin:8px 0 0">Parado desde ${fmtDateTime(y.block.since)}</p>` : ''}</section>
    <section class="card"><div class="card-h"><h3>Promessa de entrega</h3></div>${y.promises.length ? `<div class="list">${y.promises.map(p => `<div><span class="t1" style="white-space:normal">${p.old_value ? `${fmtP(p.old_value)} → ` : ''}<b>${p.new_value ? fmtP(p.new_value) : 'sem promessa'}</b>${p.reason ? ` · ${esc(p.reason)}` : ''}</span><span class="hint">${esc(p.user || '')} · ${fmtDateTime(p.created_at)}</span></div>`).join('')}</div>` : '<p class="hint" style="margin:0">Nenhuma promessa registrada.</p>'}</section>
    <section class="card"><div class="card-h"><h3>Tempo das tarefas</h3><span class="hint">só o tempo ativo conta</span></div>
      ${y.tasks.length ? `<div class="list">${y.tasks.map(t => `<div><span class="t1" style="white-space:normal"><b style="font-weight:550">${esc(t.description)}</b> <span class="hint">· ${esc(t.state_label)}${t.technician ? ' · ' + esc(t.technician) : ''}${t.pause_label ? ' · ' + esc(t.pause_label) : ''}</span>
        <div class="hint">${lg.filter(l => l.item_id === t.id).map(l => `${({ start: 'início', pause: 'pausa', resume: 'retomada', finish: 'conclusão', undo: 'desfeito' })[l.kind]} ${fmtDateTime(l.at)}${l.reason_label ? ` (${esc(l.reason_label)})` : ''}`).join(' · ')}</div></span><b class="num">${dur(t.productive_min)}</b></div>`).join('')}</div>` : '<p class="hint" style="margin:0">Nenhum item autorizado ainda.</p>'}</section>`;
  const s = $('#yS', el);
  if (s) s.onclick = async () => {
    busy(s, true);
    try {
      const box = $('#yB', el).value || null, prom = $('#yP', el).value || null, blk = $('#yK', el).value || null, note = $('#yN', el).value.trim() || null;
      if (box !== (y.box_id || null)) { const r = await post(`/workshop/orders/${orderId}/box`, { box_id: box }); if (r.conflict) toast(r.conflict, { tone: 'error', timeout: 7000 }); }
      if ((prom || null) !== (y.promised_at || null)) {
        let reason = null;
        if (y.promised_at) { reason = prompt('Por que a promessa mudou? (fica no histórico; o cliente foi avisado?)'); if (!reason || reason.trim().length < 3) { toast('A promessa não foi alterada: conte o motivo', { tone: 'error' }); busy(s, false); return; } }
        await post(`/workshop/orders/${orderId}/promise`, { promised_at: prom, reason });
      }
      if ((blk || null) !== (y.block ? y.block.reason : null) || (blk && note !== (y.block ? y.block.note || null : null))) await post(`/workshop/orders/${orderId}/block`, { reason: blk, note });
      toast('Pátio salvo', { tone: 'success' }); after && after(); orderYard(el, orderId, S, after);
    } catch (x) { toastError(x); busy(s, false); }
  };
}
