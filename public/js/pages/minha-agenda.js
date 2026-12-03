// Minha agenda: o consultor, contador ou advogado define os dias e horários em que atende, a duração da reunião e o
// link fixo da sala. Os clientes escolhem um horário livre. Aqui ele vê todas as reuniões marcadas, de todas as empresas.
import { get, post, put } from '../api.js';
import { $, $$, esc, icon, errorBox, skeleton, toast, toastError, busy, badge, modal } from '../ui.js';

const dt = x => `${x.slice(8, 10)}/${x.slice(5, 7)} às ${x.slice(11, 16)}`;
const ORDER = [1, 2, 3, 4, 5, 6, 0]; // segunda a domingo

export default async function render({ root, app, route }) {
  root.innerHTML = `<div class="ph"><div><h2>${esc(app.label(route))}</h2><p>Defina quando você atende. Os clientes escolhem um horário livre e você recebe o aviso no sino.</p></div><div class="row" id="maAct"></div></div><div id="maB">${skeleton(4)}</div>`;
  const box = $('#maB', root);
  async function show() { box.innerHTML = skeleton(4); try { await draw(); } catch (e) { box.innerHTML = errorBox(e); const r = $('[data-retry]', box); if (r) r.onclick = show; } }

  async function draw() {
    const M = await get('/my-agenda'), WD = M.weekdays;
    // Contador e advogado enviam relatórios e veem os clientes em Parceiros · profissional
    $('#maAct', root).innerHTML = M.roles.some(r => r.kind !== 'consulting') ? `<a class="btn secondary" href="#/parceiros-pro">${icon('file-text')}Clientes e relatórios</a>` : '';
    const up = M.upcoming.length ? M.upcoming.map((m, i) => `<div class="row" style="gap:10px;align-items:center;padding:10px 0;border-bottom:1px solid var(--border);flex-wrap:wrap">${icon('video')}
        <span class="grow"><b style="font-weight:600">${esc(m.company)}</b> <span class="hint">· ${esc(m.title)}</span><br><span class="hint">${esc(WD[new Date(m.starts_at.slice(0, 10) + 'T12:00:00Z').getUTCDay()])}, ${dt(m.starts_at)} · ${m.duration_min} min</span></span>
        ${M.roles.length > 1 ? badge(m.label, 'neutral') : ''}${m.starts_at <= M.now ? '<span class="badge destructive">AGORA</span>' : ''}
        ${m.meeting_url ? `<a class="btn primary sm" href="${esc(m.meeting_url)}" target="_blank" rel="noopener noreferrer">${icon('external-link')}Entrar</a>` : '<span class="hint">sem link</span>'}
        <button class="btn ghost sm" data-done="${i}">Realizada</button><button class="btn ghost sm" data-cx="${i}">Cancelar</button></div>`).join('')
      : '<p class="hint" style="margin:4px 0 0">Nenhuma reunião marcada. Quando um cliente marcar, ela aparece aqui.</p>';
    box.innerHTML = `<div class="stack"><div class="card"><h3 style="font-size:15px;margin:0 0 4px">Próximas reuniões</h3>${up}</div>
      ${M.roles.map((r, i) => roleCard(r, i, WD)).join('')}</div>`;
    M.roles.forEach((r, i) => wireRole(r, i, WD));
    $$('[data-done]', box).forEach(b => b.onclick = () => setStatus(M.upcoming[b.dataset.done], 'done'));
    $$('[data-cx]', box).forEach(b => b.onclick = () => cancel(M.upcoming[b.dataset.cx]));
  }

  async function setStatus(m, status, reason) {
    try { await post(`/my-agenda/meetings/${m.kind}/${m.id}/status`, { status, reason }); toast(status === 'done' ? 'Reunião marcada como realizada' : 'Reunião cancelada. O cliente foi avisado.', { tone: 'success' }); show(); }
    catch (x) { toastError(x); }
  }
  function cancel(m) {
    const md = modal({ title: 'Cancelar a reunião?', body: `<div class="stack"><p style="margin:0"><b>${esc(m.company)}</b> · ${esc(m.title)} · ${dt(m.starts_at)}</p>
      <label class="field"><span>Motivo (o cliente vê)</span><input class="input" id="cxR" maxlength="300" placeholder="Ex.: Imprevisto, vamos remarcar"></label></div>`,
      actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn danger" data-ok>Cancelar reunião</button>' });
    $('[data-ok]', md.el).onclick = async ev => { const reason = $('#cxR', md.el).value.trim(); busy(ev.currentTarget, true); md.close(); await setStatus(m, 'canceled', reason); };
  }

  function roleCard(r, i, WD) {
    const a = r.agenda || { meeting_url: '', slot_min: 60, notice_hours: 12, horizon_days: 30 };
    return `<div class="card" id="role${i}"><div class="row" style="gap:10px;align-items:center;flex-wrap:wrap"><h3 style="margin:0;font-size:16px" class="grow">${esc(r.label)} <span class="hint">· ${esc(r.professional.name)} · ${esc(r.professional.credential)}</span></h3>
        ${r.hours.length ? badge('Agenda aberta', 'success') : badge('Defina seus horários', 'warning')}</div>
      <p class="hint" style="margin:6px 0 12px">${r.hours.length ? 'Os clientes já podem marcar nos horários abaixo.' : 'Enquanto não houver horários, os clientes veem você como "sem horários abertos".'}</p>
      <div class="row" style="gap:10px;flex-wrap:wrap">
        <label class="field grow" style="min-width:240px"><span>Link fixo da sala (Meet, Zoom, Teams)</span><input class="input" data-f="meeting_url" maxlength="500" value="${esc(a.meeting_url || '')}" placeholder="https://meet.google.com/..."></label>
        <label class="field" style="width:150px"><span>Duração (min)</span><select class="input" data-f="slot_min">${[15, 20, 30, 45, 60, 90, 120].map(n => `<option value="${n}" ${n === a.slot_min ? 'selected' : ''}>${n} min</option>`).join('')}${[15, 20, 30, 45, 60, 90, 120].includes(a.slot_min) ? '' : `<option value="${a.slot_min}" selected>${a.slot_min} min</option>`}</select></label>
        <label class="field" style="width:170px"><span>Antecedência mínima (h)</span><input class="input" type="number" min="0" max="168" data-f="notice_hours" value="${a.notice_hours}"></label>
        <label class="field" style="width:150px"><span>Marcar até (dias)</span><input class="input" type="number" min="1" max="90" data-f="horizon_days" value="${a.horizon_days}"></label></div>
      <h3 style="font-size:14px;margin:14px 0 6px">Dias e horários de atendimento</h3>
      <div data-days></div>
      <div class="row" style="gap:8px;margin-top:12px;flex-wrap:wrap"><button class="btn secondary sm" data-copy>${icon('copy')}Copiar segunda para terça a sexta</button><span class="grow"></span><button class="btn primary" data-save>Salvar agenda</button></div></div>`;
  }

  function wireRole(r, i, WD) {
    const card = $('#role' + i, box), daysBox = $('[data-days]', card);
    const hours = {}; ORDER.forEach(d => { hours[d] = r.hours.filter(h => h.weekday === d).map(h => ({ start: h.start, end: h.end })); });
    const read = () => $$('[data-win]', daysBox).forEach(el => { const [d, j] = el.dataset.win.split('|'); hours[d][j] = { start: $('[data-s]', el).value, end: $('[data-e]', el).value }; });
    function paint() {
      daysBox.innerHTML = ORDER.map(d => `<div class="row" style="gap:10px;align-items:center;padding:8px 0;border-bottom:1px solid var(--border);flex-wrap:wrap">
          <b style="font-weight:600;width:80px">${esc(WD[d])}</b>
          <span class="row grow" style="gap:8px;flex-wrap:wrap;align-items:center">${hours[d].length ? hours[d].map((h, j) => `<span class="row" data-win="${d}|${j}" style="gap:4px;align-items:center">
              <input class="input" type="time" step="900" data-s value="${esc(h.start)}" aria-label="${esc(WD[d])}: início" style="width:110px"><span class="hint">até</span><input class="input" type="time" step="900" data-e value="${esc(h.end)}" aria-label="${esc(WD[d])}: fim" style="width:110px">
              <button class="btn ghost sm" data-del="${d}|${j}" aria-label="Remover horário">${icon('trash')}</button></span>`).join('') : '<span class="hint">Não atende</span>'}</span>
          <button class="btn ghost sm" data-add="${d}">${icon('plus')}Horário</button></div>`).join('');
      $$('[data-add]', daysBox).forEach(b => b.onclick = () => { read(); const d = b.dataset.add, last = hours[d][hours[d].length - 1];
        hours[d].push(last ? { start: last.end, end: last.end < '18:00' ? '18:00' : '23:00' } : { start: '09:00', end: '12:00' }); paint(); });
      $$('[data-del]', daysBox).forEach(b => b.onclick = () => { read(); const [d, j] = b.dataset.del.split('|'); hours[d].splice(Number(j), 1); paint(); });
    }
    paint();
    $('[data-copy]', card).onclick = () => { read(); [2, 3, 4, 5].forEach(d => { hours[d] = hours[1].map(h => ({ ...h })); }); paint(); toast('Horários de segunda copiados para terça a sexta', { tone: 'success' }); };
    $('[data-save]', card).onclick = async ev => {
      read();
      const f = n => $(`[data-f="${n}"]`, card).value.trim();
      const body = { meeting_url: f('meeting_url'), slot_min: Number(f('slot_min')), notice_hours: Number(f('notice_hours')), horizon_days: Number(f('horizon_days')),
        hours: ORDER.flatMap(d => hours[d].filter(h => h.start || h.end).map(h => ({ weekday: d, start: h.start, end: h.end }))) };
      busy(ev.currentTarget, true);
      try { await put('/my-agenda/' + r.kind, body); toast('Agenda salva', { tone: 'success' }); show(); }
      catch (x) { toastError(x); busy(ev.currentTarget, false); }
    };
  }

  await show();
}
