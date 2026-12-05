// BOUT Schedule: agenda (dia, semana, mês e lista), agendamentos, lista de espera e configurações (serviços,
// profissionais, salas, equipamentos, horários, bloqueios e página pública).
import { delBtn, bindDelete } from '../trash.js';
import { get, post, put } from '../api.js';
import { $, $$, esc, icon, empty, errorBox, skeleton, drawer, modal, toast, toastError, busy, opts, badge, fmtDateFull, localToday, confirmDialog } from '../ui.js';

const brl = c => (c === null || c === undefined ? '—' : (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
function parseMoney(v) {
  let s = String(v ?? '').replace(/[R$\s]/g, '').trim(); if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return NaN;
  const [i, d = ''] = s.split('.'); return Number(i) * 100 + Number((d + '00').slice(0, 2));
}
const moneyVal = c => (c === null || c === undefined ? '' : (c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 }));
const ST = { scheduled: ['Agendado', 'neutral'], confirmed: ['Confirmado', 'success'], done: ['Atendido', 'accent'], no_show: ['Faltou', 'destructive'], canceled: ['Cancelado', 'muted'] };
const WD = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
const KINDS = { professional: 'Profissional', room: 'Sala', equipment: 'Equipamento' };
const BLK = { block: 'Bloqueio', vacation: 'Férias', holiday: 'Feriado' };
const COLORS = ['#2563eb', '#16a34a', '#db2777', '#ea580c', '#7c3aed', '#0891b2', '#ca8a04', '#475569'];
const addDays = (d, n) => { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };
const toMin = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const hhmm = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const dayLabel = d => new Date(d + 'T12:00:00').toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' }).replace('.', '');
const cap1 = t => t.charAt(0).toUpperCase() + t.slice(1);
const longDay = d => cap1(new Date(d + 'T12:00:00').toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' }));
const startOfWeek = d => { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x.toISOString().slice(0, 10); };
const when = a => `${fmtDateFull(a.starts_at.slice(0, 10))} · ${a.starts_at.slice(11)}–${a.ends_at.slice(11)}`;
const dm = d => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
function blkTxt(b) {
  const s = b.starts_at, e = b.ends_at;
  if (s.endsWith('00:00') && e.endsWith('00:00')) { const last = addDays(e.slice(0, 10), -1); return last === s.slice(0, 10) ? `${dm(s)} (dia inteiro)` : `${dm(s)} a ${dm(last)} (dias inteiros)`; }
  return s.slice(0, 10) === e.slice(0, 10) ? `${dm(s)} das ${s.slice(11)} às ${e.slice(11)}` : `${dm(s)} ${s.slice(11)} até ${dm(e)} ${e.slice(11)}`;
}
const changed = () => window.dispatchEvent(new CustomEvent('bout:data'));
const waLink = (phone, text) => { let d = String(phone || '').replace(/\D/g, ''); if (d.length < 10) return null; if (!d.startsWith('55')) d = '55' + d; return `https://wa.me/${d}?text=${encodeURIComponent(text)}`; };

let SET = null;
async function setup(force) { if (!SET || force) SET = await get('/schedule/setup'); return SET; }
const profs = (S, all = false) => S.resources.filter(r => r.kind === 'professional' && (all || !r.archived_at) && (S.can.all || S.my_resources.includes(r.id)));

/* ---------- formulário de agendamento ---------- */
export async function openApptForm(app, { id = null, date, time, resource_id, waitlist = null, onSaved } = {}) {
  let S; try { S = await setup(true); } catch (e) { return toastError(e); }
  let a = { date: date || localToday(), time: time || '', resource_id: resource_id || (S.my_resources[0] || (profs(S)[0] || {}).id), service_id: waitlist && waitlist.service_id || '' };
  if (waitlist && waitlist.resource_id) a.resource_id = waitlist.resource_id;
  if (id) { try { const x = await get('/schedule/appointments/' + id); a = { ...x, date: x.starts_at.slice(0, 10), time: x.starts_at.slice(11), duration_min: (Date.parse(x.ends_at + ':00Z') - Date.parse(x.starts_at + ':00Z')) / 6e4 }; } catch (e) { return toastError(e); } }
  const P = profs(S), svcs = S.services.filter(s => !s.archived_at || s.id === a.service_id);
  const rooms = S.resources.filter(r => r.kind === 'room' && (!r.archived_at || r.id === a.room_id)), eqs = S.resources.filter(r => r.kind === 'equipment' && (!r.archived_at || r.id === a.equipment_id));
  if (!P.length) return toast('Cadastre um profissional em Agenda › Configurar', { tone: 'error' });
  const custName = a.customer || (waitlist ? waitlist.customer || waitlist.name : '');
  const d = drawer({ title: id ? 'Remarcar ou editar' : 'Novo agendamento',
    body: `<form id="apF" class="form-grid" novalidate>
      <label class="field"><span>Profissional *</span><select class="select" name="resource_id">${opts(P.map(r => [r.id, r.name]), a.resource_id)}</select></label>
      <label class="field"><span>Serviço</span><select class="select" name="service_id">${opts([['', 'Outro / sem serviço'], ...svcs.map(s => [s.id, `${s.name} · ${s.duration_min} min`])], a.service_id)}</select></label>
      <label class="field"><span>Data *</span><input class="input" type="date" name="date" value="${esc(a.date)}" required></label>
      <label class="field"><span>Horário *</span><input class="input" type="time" name="time" value="${esc(a.time)}" step="300" required></label>
      <div class="full"><div class="hint" id="slH">Horários livres</div><div class="sch-chips" id="slots"></div></div>
      <label class="field"><span>Duração (min)</span><input class="input num" type="number" name="duration_min" min="5" max="720" step="5" value="${esc(a.duration_min || '')}" placeholder="do serviço"></label>
      <label class="field"><span>Valor (R$)</span><input class="input num" name="price" inputmode="decimal" value="${esc(moneyVal(a.price_cents))}" placeholder="do serviço"></label>
      <label class="field full"><span>Cliente</span><input class="input" name="customer_name" list="apDl" value="${esc(custName)}" placeholder="Digite para buscar ou cadastrar" autocomplete="off"><datalist id="apDl"></datalist><input type="hidden" name="customer_id" value="${esc(a.customer_id || (waitlist && waitlist.customer_id) || '')}"></label>
      <label class="field full" id="newPh" hidden><span>WhatsApp do novo cliente</span><input class="input" name="new_phone" type="tel" value="${esc(waitlist && waitlist.phone || '')}" placeholder="(11) 99999-9999"><small class="hint">Cliente novo: vamos cadastrar com este nome e telefone.</small></label>
      ${rooms.length ? `<label class="field"><span>Sala</span><select class="select" name="room_id">${opts([['', '—'], ...rooms.map(r => [r.id, r.name])], a.room_id)}</select></label>` : ''}
      ${eqs.length ? `<label class="field"><span>Equipamento</span><select class="select" name="equipment_id">${opts([['', '—'], ...eqs.map(r => [r.id, r.name])], a.equipment_id)}</select></label>` : ''}
      <label class="field full"><span>Título</span><input class="input" name="title" maxlength="160" value="${esc(id ? a.title : '')}" placeholder="Usa o nome do serviço se ficar vazio"></label>
      <label class="field full"><span>Observações</span><textarea class="textarea" name="notes" maxlength="2000">${esc(a.notes)}</textarea></label>
      ${!id ? `<label class="field"><span>Repetir</span><select class="select" name="repeat_mode">${opts([['', 'Não repetir'], ['weekly', 'Toda semana'], ['biweekly', 'A cada 2 semanas'], ['monthly', 'Todo mês']], '')}</select></label>
      <label class="field" id="repN" hidden><span>Quantas vezes (total)</span><input class="input num" type="number" name="repeat_count" min="2" max="52" value="4"></label>` : ''}
    </form>`,
    footer: `<span class="grow"></span><button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="apF" id="apS">${id ? 'Salvar' : 'Agendar'}</button>` });
  const f = $('#apF', d.el);
  // horários livres
  let tm;
  async function loadSlots() {
    const box = $('#slots', d.el); if (!f.date.value || !f.resource_id.value) { box.innerHTML = ''; return; }
    const dur = f.duration_min.value || '';
    try {
      const r = await get(`/schedule/slots?date=${f.date.value}&resource=${f.resource_id.value}${f.service_id.value ? '&service=' + f.service_id.value : `&duration=${dur || 30}`}`);
      box.innerHTML = r.slots.length ? r.slots.slice(0, 48).map(s => `<button type="button" class="sch-chip ${f.time.value === s.time ? 'on' : ''}" data-t="${s.time}">${s.time}</button>`).join('') : '<span class="hint">Sem horários livres neste dia (você ainda pode encaixar digitando o horário).</span>';
    } catch (e) { box.innerHTML = `<span class="hint">${esc(e.message)}</span>`; }
  }
  $('#slots', d.el).onclick = e => { const b = e.target.closest('[data-t]'); if (!b) return; f.time.value = b.dataset.t; $$('.sch-chip', d.el).forEach(x => x.classList.toggle('on', x === b)); };
  const reload = () => { clearTimeout(tm); tm = setTimeout(loadSlots, 150); };
  f.date.onchange = f.resource_id.onchange = f.duration_min.oninput = reload;
  f.service_id.onchange = () => { const s = S.services.find(x => x.id === f.service_id.value); if (s) { f.duration_min.placeholder = s.duration_min; f.price.placeholder = moneyVal(s.price_cents) || 'do serviço'; } reload(); };
  f.service_id.onchange.call(null);
  loadSlots();
  if (f.repeat_mode) f.repeat_mode.onchange = () => { $('#repN', d.el).hidden = !f.repeat_mode.value; };
  // clientes
  let map = new Map(), ct;
  const cn = f.customer_name;
  const syncNew = () => { $('#newPh', d.el).hidden = !(cn.value.trim() && !f.customer_id.value); };
  cn.oninput = () => {
    f.customer_id.value = map.get(cn.value) || ''; syncNew();
    clearTimeout(ct); const q = cn.value.trim(); if (q.length < 2 || map.has(cn.value) || !app.can('customers.view')) return;
    ct = setTimeout(async () => { try { const r = await get('/customers?q=' + encodeURIComponent(q)); map = new Map(r.rows.map(c => [c.name, c.id])); $('#apDl', d.el).innerHTML = r.rows.map(c => `<option value="${esc(c.name)}">${esc(c.phone || c.email || '')}</option>`).join(''); f.customer_id.value = map.get(cn.value) || ''; syncNew(); } catch (_) {} }, 200);
  };
  syncNew();
  async function save(force) {
    const b = Object.fromEntries(new FormData(f)), btn = $('#apS', d.el);
    if (!b.time) return toast('Escolha o horário', { tone: 'error' });
    const price = b.price.trim() ? parseMoney(b.price) : undefined;
    if (Number.isNaN(price)) return toast('Valor inválido', { tone: 'error' });
    const body = { resource_id: b.resource_id, service_id: b.service_id || null, date: b.date, time: b.time, duration_min: b.duration_min || null, room_id: b.room_id || null, equipment_id: b.equipment_id || null,
      title: b.title || null, notes: b.notes || null, customer_id: b.customer_id || null, force: !!force };
    if (price !== undefined) body.price_cents = price;
    if (!b.customer_id && b.customer_name.trim()) body.new_customer = { name: b.customer_name.trim(), phone: b.new_phone || null };
    if (b.repeat_mode) body.repeat = { mode: b.repeat_mode, count: parseInt(b.repeat_count, 10) };
    busy(btn, true);
    try {
      const r = id ? await put('/schedule/appointments/' + id, body) : await post('/schedule/appointments', body);
      if (waitlist && !id) await post(`/schedule/waitlist/${waitlist.id}/status`, { status: 'scheduled', appointment_id: r.ids[0] }).catch(() => {});
      d.close(); toast(id ? (r.moved ? 'Agendamento remarcado' : 'Agendamento atualizado') : (body.repeat ? `${r.ids.length} agendamentos criados` : 'Agendamento criado'), { tone: 'success' });
      SET = null; changed(); onSaved && onSaved();
    } catch (x) {
      busy(btn, false);
      if (x.data && x.data.needs_force && await confirmDialog({ title: 'Encaixar mesmo assim?', message: esc(x.message), confirm: 'Encaixar' })) return save(true);
      if (!(x.data && x.data.needs_force)) toastError(x);
    }
  }
  f.onsubmit = e => { e.preventDefault(); save(false); };
}

/* ---------- detalhes do agendamento ---------- */
export async function openAppt(app, id, onChange) {
  let a, S;
  try { [a, S] = await Promise.all([get('/schedule/appointments/' + id), setup()]); } catch (e) { return toastError(e); }
  const M = S.can.manage, st = ST[a.status];
  const msg = `Olá${a.customer ? ', ' + a.customer.split(' ')[0] : ''}! Confirmando seu horário: ${a.service || a.title} em ${fmtDateFull(a.starts_at.slice(0, 10))} às ${a.starts_at.slice(11)}${a.resource ? ' com ' + a.resource : ''}. Podemos confirmar?`;
  const wa = waLink(a.customer_phone, msg);
  const act = (s, label, ic, cls = 'secondary') => `<button class="btn ${cls} sm" data-st="${s}">${icon(ic)}${label}</button>`;
  const d = drawer({ title: a.title,
    body: `<div style="display:grid;gap:14px">
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">${badge(st[0], st[1])}${a.source === 'public' ? badge('Pela página pública', 'accent') : ''}${a.recurrence_id ? badge('Recorrente', 'neutral') : ''}${a.fin_entry_id ? badge('Cobrança lançada', 'success') : ''}</div>
      <div class="list">
        <div><span class="t1">${icon('calendar')} ${esc(when(a))}</span></div>
        <div><span class="t1">${icon('user')} ${esc(a.resource)}${a.room ? ' · ' + esc(a.room) : ''}${a.equipment ? ' · ' + esc(a.equipment) : ''}</span></div>
        ${a.customer ? `<div><span class="t1">${icon('users')} ${esc(a.customer)}${a.customer_phone ? ` · ${esc(a.customer_phone)}` : ''}</span>${app.can('customers.view') ? `<a class="hint" href="#/clientes?id=${a.customer_id}" data-close>ficha</a>` : ''}</div>` : ''}
        ${a.service ? `<div><span class="t1">${icon('layers')} ${esc(a.service)}</span><b class="num">${brl(a.price_cents)}</b></div>` : a.price_cents ? `<div><span class="t1">Valor</span><b class="num">${brl(a.price_cents)}</b></div>` : ''}
        ${a.notes ? `<div><span class="t1" style="white-space:normal">${esc(a.notes)}</span></div>` : ''}
        ${a.cancel_reason ? `<div><span class="t1 hint" style="white-space:normal">Motivo: ${esc(a.cancel_reason)}</span></div>` : ''}
      </div>
      ${M ? `<div style="display:flex;gap:8px;flex-wrap:wrap">
        ${a.status === 'scheduled' ? act('confirmed', 'Confirmar', 'check', 'primary') : ''}
        ${['scheduled', 'confirmed'].includes(a.status) ? act('done', 'Atendido', 'badge-check') + act('no_show', 'Faltou', 'x') + `<button class="btn secondary sm" id="mv">${icon('calendar')}Remarcar</button>` + act('canceled', 'Cancelar', 'archive') : ''}
        ${['done', 'no_show'].includes(a.status) ? act('scheduled', 'Desfazer', 'rotate-ccw') : ''}
        ${a.status === 'canceled' ? act('scheduled', 'Reativar', 'rotate-ccw') : ''}
        ${wa && ['scheduled', 'confirmed'].includes(a.status) ? `<a class="btn secondary sm" href="${esc(wa)}" target="_blank" rel="noopener">${icon('mail')}Pedir confirmação no WhatsApp</a>` : ''}
        ${S.can.charge && app.moduleActive('finance') && !a.fin_entry_id && a.price_cents && a.status !== 'canceled' ? `<button class="btn secondary sm" id="chg">${icon('dollar-sign')}Lançar cobrança</button>` : ''}
      </div>` : ''}
      ${a.history.length ? `<div><div class="field"><span>Atendimentos anteriores do cliente</span></div><div class="list">${a.history.map(h => `<div><span class="t1">${esc(fmtDateFull(h.starts_at.slice(0, 10)))} · ${esc(h.title)}</span>${badge(ST[h.status][0], ST[h.status][1])}</div>`).join('')}</div></div>` : ''}
      ${a.log.length ? `<details><summary class="hint">Histórico de alterações</summary><div class="list">${a.log.map(l => `<div><span class="t1 hint">${new Date(l.created_at).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })} · ${esc(l.user || 'Cliente (página pública)')} · ${esc({ create: 'criou', update: 'editou', reschedule: 'remarcou', status: 'mudou a situação', charge: 'lançou cobrança' }[l.action] || l.action)}${l.changes && l.changes.status ? `: ${esc((ST[l.changes.status[1]] || [l.changes.status[1]])[0])}` : ''}${l.changes && l.changes.starts_at && Array.isArray(l.changes.starts_at) ? `: ${esc(l.changes.starts_at[0].replace('T', ' '))} → ${esc(l.changes.starts_at[1].replace('T', ' '))}` : ''}</span></div>`).join('')}</div></details>` : ''}
    </div>`,
    footer: '<span class="grow"></span><button class="btn secondary" data-close>Fechar</button>' });
  const after = (m) => { d.close(); toast(m, { tone: 'success' }); SET = null; changed(); onChange && onChange(); };
  d.el.addEventListener('click', async e => {
    const b = e.target.closest('[data-st]');
    if (b) {
      const s = b.dataset.st; let body = { status: s };
      if (s === 'canceled') {
        const m = modal({ title: 'Cancelar agendamento', body: `<form id="cxF" class="form-grid"><label class="field full"><span>Motivo (opcional)</span><input class="input" name="reason" maxlength="300" placeholder="Ex.: cliente pediu para desmarcar"></label>
          ${a.recurrence_id ? `<label class="field full"><span>Cancelar</span><select class="select" name="scope">${opts([['one', 'Só este'], ['future', 'Este e os próximos da série']], 'one')}</select></label>` : ''}</form>`,
          actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn primary" form="cxF">Cancelar agendamento</button>' });
        body = await new Promise(r => { $('#cxF', m.el).onsubmit = ev => { ev.preventDefault(); const x = Object.fromEntries(new FormData(ev.target)); m.close(); r({ status: 'canceled', reason: x.reason || null, scope: x.scope || 'one' }); }; m.el.addEventListener('close', () => r(null)); });
        if (!body) return;
      }
      try { const r = await post(`/schedule/appointments/${id}/status`, body); after(r.count > 1 ? `${r.count} agendamentos cancelados` : { confirmed: 'Confirmado', done: 'Marcado como atendido', no_show: 'Falta registrada', canceled: 'Agendamento cancelado', scheduled: 'Agendamento reativado' }[s]); }
      catch (x) { toastError(x); }
    }
    if (e.target.closest('#mv')) { d.close(); openApptForm(app, { id, onSaved: onChange }); }
    if (e.target.closest('#chg')) {
      const acc = app.moduleActive('finance') ? await get('/finance/setup').catch(() => null) : null;
      const m = modal({ title: 'Lançar cobrança no financeiro', body: `<p style="margin-bottom:12px"><b>${esc(a.title)}</b> · ${brl(a.price_cents)}</p><form id="chF" class="form-grid">
        <label class="check full"><input type="checkbox" name="paid" id="chP"> <span>O cliente já pagou</span></label>
        <label class="field full" id="chA" hidden><span>Conta</span><select class="select" name="account_id">${opts([['', 'Escolha'], ...((acc && acc.accounts) || []).filter(x => !x.archived_at).map(x => [x.id, x.name])], '')}</select></label></form>
        <p class="hint" style="margin-top:10px">Cria uma receita em Financeiro (categoria Prestação de serviços). Cada atendimento só é lançado uma vez.</p>`,
        actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="chF">Lançar</button>' });
      $('#chP', m.el).onchange = ev => { $('#chA', m.el).hidden = !ev.target.checked; };
      $('#chF', m.el).onsubmit = async ev => { ev.preventDefault(); const x = Object.fromEntries(new FormData(ev.target)); try { await post(`/schedule/appointments/${id}/charge`, { paid: !!x.paid, account_id: x.account_id || null }); m.close(); after('Cobrança lançada no financeiro'); } catch (er) { toastError(er); } };
    }
  });
}

/* ---------- página ---------- */
export default async function render({ root, query, app, route }) {
  let S;
  try { S = await setup(true); } catch (e) { root.innerHTML = errorBox(e, false); return; }
  const mobile = matchMedia('(max-width: 760px)').matches;
  // Monte seu app: só as partes que a empresa deixou ligadas (Configurar fica sempre para quem pode)
  const TB = [...app.area.visible('schedule', [['agenda', 'Agenda', 'calendar'], ['espera', 'Lista de espera', 'clock']]), ...(S.can.settings ? [['config', 'Configurar', 'settings']] : [])];
  const st = { tab: TB.some(t => t[0] === query.get('aba')) ? query.get('aba') : TB[0][0], view: mobile ? 'list' : 'week', date: query.get('data') || localToday(), res: '' };
  if (!S.can.all && S.my_resources.length) st.res = S.my_resources[0];
  root.innerHTML = `<div class="ph"><div><h2>${esc(app.label(route))}</h2><p>${S.can.all ? 'Agenda de todos os profissionais.' : 'Sua agenda.'}</p></div>
    <div class="actions">${app.area.button(route)}${S.can.manage ? `<button class="btn primary" id="nAp">${icon('plus')}Novo agendamento</button>` : ''}</div></div>
    <div class="seg fin-tabs" style="margin-bottom:18px">${TB.map(([k, t, ic]) => `<button data-tab="${k}" class="${k === st.tab ? 'on' : ''}">${icon(ic)}${t}</button>`).join('')}</div>
    <div id="sch">${skeleton(6)}</div>`;
  const box = $('#sch', root);
  async function show() {
    $$('[data-tab]', root).forEach(b => b.classList.toggle('on', b.dataset.tab === st.tab));
    history.replaceState(null, '', `#/${route.path}?aba=${st.tab}`);
    window.dispatchEvent(new CustomEvent('bout:subnav'));
    try { if (st.tab === 'agenda') await agenda(); else if (st.tab === 'espera') await espera(); else await config(); }
    catch (e) { box.innerHTML = errorBox(e); const r = $('[data-retry]', box); if (r) r.onclick = show; }
  }

  /* ----- agenda ----- */
  function range() {
    if (st.view === 'day') return [st.date, st.date];
    if (st.view === 'week') { const a = startOfWeek(st.date); return [a, addDays(a, 6)]; }
    if (st.view === 'list') return [st.date, addDays(st.date, 6)];
    const d = new Date(st.date + 'T12:00:00'), first = new Date(d.getFullYear(), d.getMonth(), 1, 12).toISOString().slice(0, 10);
    const a = startOfWeek(first); return [a, addDays(a, 41)];
  }
  // Compromissos BOUT do período: só leitura aqui; cada um abre na área de origem (Universo BOUT)
  function boutStrip(list) {
    if (!list || !list.length) return '';
    return `<div class="bout-strip"><b>${icon('orbit')}Compromissos BOUT</b>${list.map(x => `<span class="bout-ev"><a href="${esc(x.href)}"><span class="num">${x.starts_at.slice(8, 10)}/${x.starts_at.slice(5, 7)} ${x.starts_at.slice(11, 16)}</span> ${esc(x.label)} · ${esc(x.title)}${x.where ? `<span class="hint"> · ${esc(x.where)}</span>` : ''}</a>${x.url ? ` <a class="btn ghost sm" href="${esc(x.url)}" target="_blank" rel="noopener noreferrer">${icon('video')}Entrar</a>` : ''}</span>`).join('')}</div>`;
  }
  async function agenda() {
    const [from, to] = range();
    const P = profs(S);
    const r = await get(`/schedule/appointments?from=${from}&to=${to}${st.res ? '&resource=' + st.res : ''}`);
    const title = st.view === 'month' ? cap1(new Date(st.date + 'T12:00:00').toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })) : st.view === 'day' ? longDay(st.date) : `${fmtDateFull(from)} – ${fmtDateFull(to)}`;
    box.innerHTML = `<div class="toolbar">
        <div class="seg" id="vw">${[['day', 'Dia'], ['week', 'Semana'], ['month', 'Mês'], ['list', 'Lista']].map(([k, t]) => `<button data-v="${k}" class="${st.view === k ? 'on' : ''}">${t}</button>`).join('')}</div>
        <div class="sch-nav"><button class="icon-btn" data-nav="-1" aria-label="Anterior">${icon('chevron-left')}</button><button class="btn secondary sm" data-nav="0">Hoje</button><button class="icon-btn" data-nav="1" aria-label="Próximo">${icon('chevron-right')}</button></div>
        <b class="sch-title">${esc(title)}</b><span class="grow"></span>
        ${S.can.all && S.resources.filter(x => !x.archived_at).length > 1 ? `<select class="select" id="rf" style="width:auto" aria-label="Filtrar agenda">${opts([['', 'Todos os profissionais'], ...S.resources.filter(x => !x.archived_at).map(x => [x.id, `${x.name}${x.kind !== 'professional' ? ' (' + KINDS[x.kind].toLowerCase() + ')' : ''}`])], st.res)}</select>` : ''}
      </div>
      ${!P.length ? `<div class="callout warning" style="margin-bottom:14px">${icon('alert-triangle')}<span>${S.can.settings ? 'Cadastre os profissionais em <b>Configurar</b> para começar a agendar.' : 'Você ainda não está ligado(a) a um profissional da agenda. Peça para o administrador fazer isso em Agenda › Configurar.'}</span></div>` : ''}
      ${boutStrip(r.bout)}<div id="cal"></div>`;
    const cal = $('#cal', box);
    if (st.view === 'month') return month(cal, r, from);
    if (st.view === 'list') return list(cal, r, from, to);
    grid(cal, r, from, to);
  }
  function hoursRange(items) {
    const hs = S.hours; let a = 8 * 60, b = 18 * 60;
    if (hs.length) { a = Math.min(...hs.map(h => h.start_min)); b = Math.max(...hs.map(h => h.end_min)); }
    // Agendamento fora do expediente (ex.: marcado antes de mudar o horário) também aparece inteiro na grade
    for (const x of items || []) { a = Math.min(a, toMin(x.starts_at.slice(11))); if (x.ends_at.slice(0, 10) === x.starts_at.slice(0, 10)) b = Math.max(b, toMin(x.ends_at.slice(11))); }
    return [Math.max(0, Math.floor(a / 60) * 60 - 60), Math.min(1440, Math.ceil(b / 60) * 60 + 60)];
  }
  function lanes(items) {
    const sorted = [...items].sort((x, y) => x.starts_at.localeCompare(y.starts_at)), ends = [];
    for (const it of sorted) { let i = ends.findIndex(e => e <= it.starts_at); if (i < 0) { i = ends.length; ends.push(''); } ends[i] = it.ends_at; it._lane = i; }
    for (const it of sorted) it._lanes = ends.length;
    return sorted;
  }
  function grid(cal, r, from, to) {
    const [h0, h1] = hoursRange(r.appointments), H = 100; // px por hora: 30 min = 50 px, cabem as duas linhas com folga para qualquer fonte
    let cols;
    if (st.view === 'day' && !st.res) cols = profs(S).map(p => ({ key: p.id, label: p.name, date: st.date, res: p.id }));
    else { const n = st.view === 'day' ? 1 : 7; cols = Array.from({ length: n }, (_, i) => { const d = addDays(from, i); return { key: d, label: dayLabel(d), date: d, res: st.res || null }; }); }
    if (!cols.length) cols = [{ key: st.date, label: dayLabel(st.date), date: st.date, res: null }];
    const now = r.now || '', top = m => ((m - h0) / 60) * H;
    const colItems = c => r.appointments.filter(a => a.starts_at.slice(0, 10) === c.date && (!c.res || a.resource_id === c.res || a.room_id === c.res || a.equipment_id === c.res));
    const colBlocks = c => r.blocks.filter(b => b.starts_at.slice(0, 10) <= c.date && b.ends_at.slice(0, 10) >= c.date && (!b.resource_id || !c.res || b.resource_id === c.res));
    cal.innerHTML = `<div class="sch-grid" style="--cols:${cols.length}">
      <div class="sch-head"><div></div>${cols.map(c => `<div class="${c.date === localToday() ? 'today' : ''}">${esc(c.label)}</div>`).join('')}</div>
      <div class="sch-body" style="height:${((h1 - h0) / 60) * H}px">
        <div class="sch-times">${Array.from({ length: (h1 - h0) / 60 }, (_, i) => `<div style="top:${i * H}px">${hhmm(h0 + i * 60)}</div>`).join('')}</div>
        ${cols.map(c => `<div class="sch-col" data-date="${c.date}" data-res="${c.res || ''}">
          ${Array.from({ length: ((h1 - h0) / 60) * 2 }, (_, i) => `<button class="sch-slot" data-time="${hhmm(h0 + i * 30)}" aria-label="${dayLabel(c.date)} ${hhmm(h0 + i * 30)}" style="top:${(i * H) / 2}px;height:${H / 2}px" tabindex="-1"></button>`).join('')}
          ${colBlocks(c).map(b => { const s = b.starts_at.slice(0, 10) < c.date ? h0 : Math.max(h0, toMin(b.starts_at.slice(11))), e = b.ends_at.slice(0, 10) > c.date ? h1 : Math.min(h1, toMin(b.ends_at.slice(11))); return e > s ? `<div class="sch-block" style="top:${top(s)}px;height:${top(e) - top(s)}px" title="${esc(BLK[b.kind])}${b.reason ? ': ' + esc(b.reason) : ''}"><span>${esc(BLK[b.kind])}${b.resource && !c.res ? ' · ' + esc(b.resource) : ''}</span></div>` : ''; }).join('')}
          ${lanes(colItems(c)).map(a => { const s = Math.max(h0, toMin(a.starts_at.slice(11))), e = Math.min(h1, a.ends_at.slice(0, 10) > c.date ? h1 : toMin(a.ends_at.slice(11))); const w = 100 / a._lanes, h = Math.max(24, top(e) - top(s) - 2), tiny = h < 46;
            return `<button class="sch-ev st-${a.status}${tiny ? ' tiny' : ''}" data-id="${a.id}" title="${esc(`${a.starts_at.slice(11)} ${a.customer || a.title}${a.customer ? ' · ' + a.title : ''}`)}" style="top:${top(s)}px;height:${h}px;left:calc(${a._lane * w}% + 2px);width:calc(${w}% - 4px);--c:${esc(a.color || 'var(--accent)')}">
              <b>${a.starts_at.slice(11)} ${esc(a.customer || a.title)}${tiny && a.customer ? ` · ${esc(a.title)}` : ''}</b><small>${esc(a.customer ? a.title : '')}${!c.res || st.view === 'week' ? `${a.customer ? ' · ' : ''}${esc(a.resource)}` : ''}</small></button>`; }).join('')}
          ${c.date === now.slice(0, 10) && toMin(now.slice(11)) >= h0 && toMin(now.slice(11)) <= h1 ? `<div class="sch-now" style="top:${top(toMin(now.slice(11)))}px"></div>` : ''}
        </div>`).join('')}
      </div></div>
      ${r.appointments.length ? '' : `<p class="hint" style="margin-top:10px">${S.can.manage ? 'Nenhum agendamento no período. Clique em um horário vazio para agendar.' : 'Nenhum agendamento no período.'}</p>`}`;
    const body = $('.sch-body', cal), firstAppt = r.appointments[0];
    body.parentElement.scrollTop = 0;
    const startScroll = firstAppt ? toMin(firstAppt.starts_at.slice(11)) - 60 : 8 * 60;
    cal.querySelector('.sch-grid').scrollTop = Math.max(0, top(startScroll));
  }
  function month(cal, r, from) {
    const m = st.date.slice(0, 7);
    const by = new Map(); for (const a of r.appointments) { const k = a.starts_at.slice(0, 10); if (!by.has(k)) by.set(k, []); by.get(k).push(a); }
    const blk = d => r.blocks.some(b => !b.resource_id && b.starts_at.slice(0, 10) <= d && b.ends_at.slice(0, 10) >= d && b.kind === 'holiday');
    cal.innerHTML = `<div class="sch-month"><div class="sch-mh">${['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'].map(x => `<div>${x}</div>`).join('')}</div>
      <div class="sch-mg">${Array.from({ length: 42 }, (_, i) => { const d = addDays(from, i), L = by.get(d) || [];
        return `<button class="sch-md ${d.slice(0, 7) !== m ? 'out' : ''} ${d === localToday() ? 'today' : ''} ${blk(d) ? 'hol' : ''}" data-day="${d}"><span class="n">${Number(d.slice(8))}</span>
          ${L.slice(0, 3).map(a => `<span class="sch-mi st-${a.status}" style="--c:${esc(a.color || 'var(--accent)')}">${a.starts_at.slice(11)} ${esc(a.customer || a.title)}</span>`).join('')}${L.length > 3 ? `<span class="hint">+${L.length - 3}</span>` : ''}</button>`; }).join('')}</div></div>`;
  }
  function list(cal, r, from, to) {
    const days = []; for (let d = from; d <= to; d = addDays(d, 1)) days.push(d);
    cal.innerHTML = days.map(d => { const L = r.appointments.filter(a => a.starts_at.slice(0, 10) === d), B = r.blocks.filter(b => b.starts_at.slice(0, 10) <= d && b.ends_at.slice(0, 10) >= d);
      return `<section class="card" style="margin-bottom:12px"><div class="card-h">${icon('calendar')}<h3>${esc(longDay(d))}</h3>${S.can.manage ? `<button class="btn ghost sm" data-newday="${d}" style="margin-left:auto">${icon('plus')}Agendar</button>` : ''}</div>
        ${B.map(b => `<div class="callout" style="margin-bottom:8px">${icon('lock')}<span>${esc(BLK[b.kind])}${b.resource ? ' · ' + esc(b.resource) : ''}${b.reason ? ': ' + esc(b.reason) : ''}</span></div>`).join('')}
        ${L.length ? `<div class="list">${L.map(a => `<a href="#" data-id="${a.id}" class="sch-li"><span class="sch-dot" style="--c:${esc(a.color || 'var(--accent)')}"></span><b class="num">${a.starts_at.slice(11)}</b><span class="t1">${esc(a.customer || a.title)}<span class="hint"> · ${esc(a.customer ? a.title : '')}${S.can.all ? ' · ' + esc(a.resource) : ''}</span></span>${badge(ST[a.status][0], ST[a.status][1])}</a>`).join('')}</div>` : '<p class="hint">Nenhum agendamento.</p>'}</section>`; }).join('');
  }

  /* ----- lista de espera ----- */
  async function espera() {
    const L = await get('/schedule/waitlist');
    box.innerHTML = `<div class="toolbar"><p class="hint grow">Pessoas aguardando um horário. Quando abrir uma vaga, clique em Agendar.</p>${S.can.manage ? `<button class="btn primary sm" id="wAdd">${icon('plus')}Adicionar</button>` : ''}</div>
      ${L.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Nome</th><th class="hm">Serviço</th><th class="hm">Preferência</th><th class="hm">Desde</th>${S.can.manage ? '<th></th>' : ''}</tr></thead><tbody>
        ${L.map(w => `<tr><td><b style="font-weight:550">${esc(w.customer || w.name)}</b><div class="hint">${esc(w.phone || '')}</div></td><td class="sub hm">${esc(w.service || '—')}${w.resource ? ' · ' + esc(w.resource) : ''}</td><td class="sub hm">${esc(w.preference || '—')}</td><td class="sub hm">${fmtDateFull(w.created_at.slice(0, 10))}</td>
          ${S.can.manage ? `<td class="r" style="white-space:nowrap"><button class="btn primary sm" data-wsch="${w.id}">Agendar</button> <button class="btn ghost sm" data-wrm="${w.id}">Remover</button></td>` : ''}</tr>`).join('')}</tbody></table></div>`
        : empty('clock', 'Ninguém na lista de espera')}`;
    box._wl = L;
  }
  function addWait() {
    const m = modal({ title: 'Adicionar à lista de espera', body: `<form id="wF" class="form-grid">
      <label class="field full"><span>Nome *</span><input class="input" name="name" maxlength="120" required></label>
      <label class="field"><span>WhatsApp</span><input class="input" name="phone" type="tel" maxlength="30"></label>
      <label class="field"><span>Serviço</span><select class="select" name="service_id">${opts([['', '—'], ...S.services.filter(s => !s.archived_at).map(s => [s.id, s.name])], '')}</select></label>
      <label class="field full"><span>Profissional</span><select class="select" name="resource_id">${opts([['', 'Qualquer um'], ...profs(S).map(p => [p.id, p.name])], '')}</select></label>
      <label class="field full"><span>Preferência de horário</span><input class="input" name="preference" maxlength="300" placeholder="Ex.: terças à tarde"></label></form>`,
      actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="wF">Adicionar</button>' });
    $('#wF', m.el).onsubmit = async e => { e.preventDefault(); try { await post('/schedule/waitlist', Object.fromEntries(new FormData(e.target))); m.close(); toast('Adicionado à lista de espera', { tone: 'success' }); show(); } catch (x) { toastError(x); } };
  }

  /* ----- configurar ----- */
  async function config() {
    S = await setup(true);
    const res = k => S.resources.filter(r => r.kind === k);
    const resRow = r => `<div class="${r.archived_at ? 'muted-row' : ''}"><span class="sch-dot" style="--c:${esc(r.color || 'var(--muted-foreground)')}"></span><span class="t1"><b style="font-weight:550">${esc(r.name)}</b>${r.user_name ? `<span class="hint"> · acesso de ${esc(r.user_name)}</span>` : ''}${r.kind === 'professional' && !r.public_booking ? '<span class="hint"> · fora da página pública</span>' : ''}</span>${r.archived_at ? badge('Arquivado', 'muted') : ''}
      ${r.kind === 'professional' ? `<button class="btn ghost sm" data-hrs="${r.id}">Horários</button>` : ''}<button class="icon-btn" data-red="${r.id}" aria-label="Editar">${icon('edit')}</button><button class="icon-btn" data-rar="${r.id}|${r.archived_at ? 1 : 0}" aria-label="${r.archived_at ? 'Restaurar' : 'Arquivar'}">${icon(r.archived_at ? 'rotate-ccw' : 'archive')}</button>${r.archived_at && S.can.settings !== false ? delBtn('sch_resource', r.id, r.name) : ''}</div>`;
    const comp = S.hours.filter(h => h.resource_id === null);
    const hoursTxt = list => [0, 1, 2, 3, 4, 5, 6].map(wd => { const L = list.filter(h => h.weekday === wd); return `<div><span class="t1">${WD[wd]}</span><span class="hint">${L.length ? L.map(h => `${hhmm(h.start_min)}–${hhmm(h.end_min)}`).join(', ') : 'fechado'}</span></div>`; }).join('');
    const ps = S.settings;
    box.innerHTML = `<div class="dash">
      <section class="card w2"><div class="card-h">${icon('user')}<h3>Profissionais</h3><button class="btn ghost sm" data-radd="professional" style="margin-left:auto">${icon('plus')}Novo</button></div><div class="list">${res('professional').map(resRow).join('') || '<p class="hint">Nenhum profissional.</p>'}</div></section>
      <section class="card w2"><div class="card-h">${icon('building')}<h3>Salas e equipamentos</h3><button class="btn ghost sm" data-radd="room" style="margin-left:auto">${icon('plus')}Sala</button><button class="btn ghost sm" data-radd="equipment">${icon('plus')}Equipamento</button></div>
        ${[...res('room'), ...res('equipment')].length ? `<div class="list">${[...res('room'), ...res('equipment')].map(r => resRow(r).replace('<span class="t1">', `<span class="t1"><span class="hint">${KINDS[r.kind]} · </span>`)).join('')}</div>` : '<p class="hint">Opcional: cadastre salas e equipamentos para que não sejam usados por duas pessoas ao mesmo tempo.</p>'}</section>
      <section class="card w4"><div class="card-h">${icon('layers')}<h3>Serviços</h3><button class="btn primary sm" data-sadd style="margin-left:auto">${icon('plus')}Novo serviço</button></div>
        ${S.services.length ? `<div class="list">${S.services.map(s => `<div class="${s.archived_at ? 'muted-row' : ''}"><span class="t1"><b style="font-weight:550">${esc(s.name)}</b><span class="hint"> · ${s.duration_min} min${s.resource_ids.length ? ` · ${s.resource_ids.length} profissional(is)` : ' · todos os profissionais'}${s.public_booking ? '' : ' · fora da página pública'}</span></span><b class="num">${s.price_cents === null ? '—' : brl(s.price_cents)}</b>${s.archived_at ? badge('Arquivado', 'muted') : ''}<button class="icon-btn" data-sed="${s.id}" aria-label="Editar">${icon('edit')}</button><button class="icon-btn" data-sar="${s.id}|${s.archived_at ? 1 : 0}" aria-label="Arquivar">${icon(s.archived_at ? 'rotate-ccw' : 'archive')}</button>${s.archived_at ? delBtn('sch_service', s.id, s.name) : ''}</div>`).join('')}</div>` : empty('layers', 'Nenhum serviço', 'Cadastre os serviços com duração e preço. Eles agilizam o agendamento e aparecem na página pública.')}</section>
      <section class="card w2"><div class="card-h">${icon('clock')}<h3>Horário de funcionamento</h3><button class="btn ghost sm" data-hrs="" style="margin-left:auto">Editar</button></div><div class="list">${hoursTxt(comp)}</div><p class="hint" style="margin-top:8px">Vale para quem não tem horário próprio (botão "Horários" em cada profissional).</p></section>
      <section class="card w2"><div class="card-h">${icon('lock')}<h3>Bloqueios, férias e feriados</h3><button class="btn ghost sm" data-badd style="margin-left:auto">${icon('plus')}Novo</button></div>
        ${S.blocks.length ? `<div class="list">${S.blocks.map(b => `<div><span class="t1">${badge(BLK[b.kind], b.kind === 'holiday' ? 'warning' : 'neutral')} ${esc(blkTxt(b))}<span class="hint"> · ${esc(b.resource || 'Empresa toda')}${b.reason ? ' · ' + esc(b.reason) : ''}</span></span><button class="btn ghost sm" data-bar="${b.id}">Remover</button></div>`).join('')}</div>` : '<p class="hint">Nenhum bloqueio futuro.</p>'}</section>
      <section class="card w4"><div class="card-h">${icon('globe')}<h3>Página pública de agendamento</h3>${ps.public_enabled && S.public_url ? badge('No ar', 'success') : badge('Desligada', 'muted')}</div>
        <form id="pF" class="form-grid">
          <label class="check full"><input type="checkbox" name="public_enabled" ${ps.public_enabled ? 'checked' : ''}> <span>Permitir que clientes agendem sozinhos pela internet</span></label>
          <label class="field"><span>Endereço</span><div class="sch-slug"><span class="hint">${esc(location.origin)}/agendar/</span><input class="input" name="slug" value="${esc(ps.slug || '')}" maxlength="40" placeholder="nome-da-empresa"></div></label>
          <label class="field"><span>Título</span><input class="input" name="title" value="${esc(ps.title || '')}" maxlength="80"></label>
          <label class="field full"><span>Apresentação</span><textarea class="textarea" name="intro" maxlength="500" placeholder="Ex.: Escolha o serviço e o melhor horário. Confirmamos pelo WhatsApp.">${esc(ps.intro || '')}</textarea></label>
          <label class="field"><span>Antecedência mínima</span><select class="select" name="min_notice_min">${opts([[0, 'Nenhuma'], [60, '1 hora'], [120, '2 horas'], [240, '4 horas'], [720, '12 horas'], [1440, '1 dia'], [2880, '2 dias']], ps.min_notice_min)}</select></label>
          <label class="field"><span>Agendar até</span><select class="select" name="max_days_ahead">${opts([[7, '7 dias à frente'], [15, '15 dias'], [30, '30 dias'], [60, '60 dias'], [90, '90 dias'], [180, '180 dias']], ps.max_days_ahead)}</select></label>
          <label class="field"><span>Intervalo entre horários</span><select class="select" name="slot_step_min">${opts([[15, '15 min'], [20, '20 min'], [30, '30 min'], [45, '45 min'], [60, '1 hora']], ps.slot_step_min)}</select></label>
          <label class="check"><input type="checkbox" name="auto_confirm" ${ps.auto_confirm ? 'checked' : ''}> <span>Confirmar automaticamente</span></label>
          <div class="full" style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">${S.public_url && ps.public_enabled ? `<a class="btn secondary sm" href="/agendar/${esc(ps.slug)}" target="_blank" rel="noopener">${icon('link')}Abrir página</a><button type="button" class="btn secondary sm" id="cpL">${icon('copy')}Copiar link</button>` : ''}<span class="grow"></span><button class="btn primary sm">Salvar página</button></div>
        </form></section>
    </div>`;
    $('#pF', box).onsubmit = async e => {
      e.preventDefault(); const b = Object.fromEntries(new FormData(e.target));
      b.public_enabled = !!b.public_enabled; b.auto_confirm = !!b.auto_confirm; b.slug = (b.slug || '').trim().toLowerCase() || null;
      try { await put('/schedule/settings', b); toast('Página salva', { tone: 'success' }); SET = null; show(); } catch (x) { toastError(x); }
    };
    const cp = $('#cpL', box); if (cp) cp.onclick = () => { navigator.clipboard.writeText(location.origin + '/agendar/' + ps.slug).then(() => toast('Link copiado', { tone: 'success' }), () => toast(location.origin + '/agendar/' + ps.slug)); };
  }
  function editResource(kind, r) {
    const k = r ? r.kind : kind;
    const m = modal({ title: (r ? 'Editar ' : 'Novo ') + KINDS[k].toLowerCase(), body: `<form id="rF" class="form-grid">
      <label class="field full"><span>Nome *</span><input class="input" name="name" value="${esc(r && r.name)}" maxlength="80" required></label>
      ${k === 'professional' ? `<label class="field full"><span>Acesso ao app</span><select class="select" name="user_id">${opts([['', 'Sem acesso (só aparece na agenda)'], ...S.members.map(x => [x.id, x.name])], r && r.user_id)}</select><small class="hint">Ligado a um colaborador, ele vê a própria agenda e recebe avisos.</small></label>
        <label class="check full"><input type="checkbox" name="public_booking" ${!r || r.public_booking ? 'checked' : ''}> <span>Aparece na página pública</span></label>` : ''}
      <div class="field full"><span>Cor</span><div class="sch-colors">${COLORS.map((c, i) => `<label><input type="radio" name="color" value="${c}" ${(r ? r.color === c : i === S.resources.length % COLORS.length) ? 'checked' : ''}><i style="--c:${c}"></i></label>`).join('')}</div></div></form>`,
      actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="rF">Salvar</button>' });
    $('#rF', m.el).onsubmit = async e => {
      e.preventDefault(); const b = Object.fromEntries(new FormData(e.target)); b.kind = k; b.public_booking = k === 'professional' ? !!b.public_booking : true;
      try { r ? await put('/schedule/resources/' + r.id, b) : await post('/schedule/resources', b); m.close(); toast('Salvo', { tone: 'success' }); SET = null; show(); } catch (x) { toastError(x); }
    };
  }
  function editService(s) {
    const P = profs(S);
    const m = modal({ title: s ? 'Editar serviço' : 'Novo serviço', size: 'lg', body: `<form id="sF" class="form-grid">
      <label class="field full"><span>Nome *</span><input class="input" name="name" value="${esc(s && s.name)}" maxlength="100" required></label>
      <label class="field"><span>Duração (min) *</span><input class="input num" type="number" name="duration_min" min="5" max="720" step="5" value="${esc(s ? s.duration_min : 60)}" required></label>
      <label class="field"><span>Preço (R$)</span><input class="input num" name="price" inputmode="decimal" value="${esc(s ? moneyVal(s.price_cents) : '')}" placeholder="opcional"></label>
      <label class="field full"><span>Descrição</span><textarea class="textarea" name="description" maxlength="500">${esc(s && s.description)}</textarea></label>
      ${P.length > 1 ? `<div class="field full"><span>Quem faz este serviço</span><div class="sch-checks">${P.map(p => `<label class="check"><input type="checkbox" name="res" value="${p.id}" ${s && s.resource_ids.includes(p.id) ? 'checked' : ''}> ${esc(p.name)}</label>`).join('')}</div><small class="hint">Nenhum marcado = todos.</small></div>` : ''}
      <label class="check full"><input type="checkbox" name="public_booking" ${!s || s.public_booking ? 'checked' : ''}> <span>Aparece na página pública</span></label></form>`,
      actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="sF">Salvar</button>' });
    $('#sF', m.el).onsubmit = async e => {
      e.preventDefault(); const f = e.target, price = f.price.value.trim() ? parseMoney(f.price.value) : null;
      if (Number.isNaN(price)) return toast('Preço inválido', { tone: 'error' });
      const body = { name: f.name.value, duration_min: f.duration_min.value, price_cents: price, description: f.description.value || null, public_booking: f.public_booking.checked, resource_ids: $$('[name=res]:checked', f).map(x => x.value) };
      try { s ? await put('/schedule/services/' + s.id, body) : await post('/schedule/services', body); m.close(); toast('Serviço salvo', { tone: 'success' }); SET = null; show(); } catch (x) { toastError(x); }
    };
  }
  function editHours(rid) {
    const r = rid ? S.resources.find(x => x.id === rid) : null;
    const own_ = S.hours.filter(h => h.resource_id === (rid || null));
    const usesDefault = rid && !own_.length;
    const base = usesDefault ? S.hours.filter(h => h.resource_id === null) : own_;
    const row = wd => { const L = base.filter(h => h.weekday === wd); return `<div class="sch-hr" data-wd="${wd}"><b>${WD[wd]}</b><div class="iv">${L.map(h => iv(h.start_min, h.end_min)).join('')}</div><button type="button" class="btn ghost sm" data-addiv>${icon('plus')}Intervalo</button></div>`; };
    const iv = (s, e) => `<span class="ivr"><input class="input" type="time" value="${hhmm(s)}" step="300"> às <input class="input" type="time" value="${e === 1440 ? '23:59' : hhmm(e)}" step="300"><button type="button" class="icon-btn" data-rmiv aria-label="Remover">${icon('x')}</button></span>`;
    const m = modal({ title: r ? `Horários de ${r.name}` : 'Horário de funcionamento', size: 'lg', body: `${rid ? `<label class="check" style="margin-bottom:12px"><input type="checkbox" id="useDef" ${usesDefault ? 'checked' : ''}> <span>Usar o horário de funcionamento da empresa</span></label>` : ''}
      <div id="hrs" ${usesDefault ? 'class="dis"' : ''}>${[1, 2, 3, 4, 5, 6, 0].map(row).join('')}</div><p class="hint" style="margin-top:8px">Dia sem intervalo = fechado. Use dois intervalos para a pausa do almoço.</p>`,
      actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" id="hOk">Salvar horários</button>' });
    m.el.addEventListener('click', e => {
      const a = e.target.closest('[data-addiv]'); if (a) a.previousElementSibling.insertAdjacentHTML('beforeend', iv(480, 1080));
      const x = e.target.closest('[data-rmiv]'); if (x) x.parentElement.remove();
    });
    const ud = $('#useDef', m.el); if (ud) ud.onchange = () => $('#hrs', m.el).classList.toggle('dis', ud.checked);
    $('#hOk', m.el).onclick = async () => {
      const intervals = ud && ud.checked ? [] : $$('.sch-hr', m.el).flatMap(rw => $$('.ivr', rw).map(s => { const [a, b] = $$('input', s).map(i => i.value); return { weekday: Number(rw.dataset.wd), start: a, end: b === '23:59' ? '24:00' : b }; }));
      if (!rid && !intervals.length && !(await confirmDialog({ title: 'Fechar todos os dias?', message: 'Sem nenhum intervalo, a empresa fica sem horários livres para agendar.', confirm: 'Salvar assim' }))) return;
      try { await put('/schedule/hours', { resource_id: rid || null, intervals }); m.close(); toast('Horários salvos', { tone: 'success' }); SET = null; show(); } catch (x) { toastError(x); }
    };
  }
  function addBlock() {
    const m = modal({ title: 'Novo bloqueio, férias ou feriado', body: `<form id="bF" class="form-grid">
      <label class="field"><span>Tipo</span><select class="select" name="kind">${opts(Object.entries(BLK), 'block')}</select></label>
      <label class="field"><span>Para</span><select class="select" name="resource_id">${opts([['', 'Empresa toda'], ...S.resources.filter(r => !r.archived_at).map(r => [r.id, `${r.name} (${KINDS[r.kind].toLowerCase()})`])], '')}</select></label>
      <label class="field"><span>De</span><input class="input" type="date" name="start_date" value="${localToday()}" required></label>
      <label class="field"><span>Hora (opcional)</span><input class="input" type="time" name="start_time" step="300"></label>
      <label class="field"><span>Até</span><input class="input" type="date" name="end_date" value="${localToday()}" required></label>
      <label class="field"><span>Hora (opcional)</span><input class="input" type="time" name="end_time" step="300"></label>
      <label class="field full"><span>Motivo</span><input class="input" name="reason" maxlength="200" placeholder="Ex.: Natal, curso, manutenção"></label>
      <p class="hint full">Sem horas, vale o dia inteiro. Agendamentos já marcados no período não são cancelados automaticamente.</p></form>`,
      actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="bF">Salvar</button>' });
    $('#bF', m.el).onsubmit = async e => {
      e.preventDefault();
      try { const r = await post('/schedule/blocks', Object.fromEntries(new FormData(e.target))); m.close(); toast(r.appointments_in_period ? `Bloqueio salvo. Atenção: há ${r.appointments_in_period} agendamento(s) nesse período.` : 'Bloqueio salvo', { tone: r.appointments_in_period ? 'error' : 'success', timeout: 7000 }); SET = null; show(); }
      catch (x) { toastError(x); }
    };
  }

  root.addEventListener('click', async e => {
    const tb = e.target.closest('[data-tab]'); if (tb) { st.tab = tb.dataset.tab; box.innerHTML = skeleton(6); return show(); }
    if (e.target.closest('#nAp')) return openApptForm(app, { date: st.date, resource_id: st.res || undefined });
    const v = e.target.closest('[data-v]'); if (v) { st.view = v.dataset.v; return show(); }
    const n = e.target.closest('[data-nav]');
    if (n) { const k = Number(n.dataset.nav); if (!k) st.date = localToday(); else if (st.view === 'month') { const d = new Date(st.date + 'T12:00:00'); st.date = new Date(d.getFullYear(), d.getMonth() + k, 1, 12).toISOString().slice(0, 10); } else st.date = addDays(st.date, k * (st.view === 'day' ? 1 : 7)); return show(); }
    const ev = e.target.closest('.sch-ev,[data-id].sch-li'); if (ev) { e.preventDefault(); return openAppt(app, ev.dataset.id, show); }
    const sl = e.target.closest('.sch-slot');
    if (sl && S.can.manage) { const c = sl.closest('.sch-col'); return openApptForm(app, { date: c.dataset.date, time: sl.dataset.time, resource_id: c.dataset.res || st.res || undefined }); }
    const md = e.target.closest('[data-day]'); if (md) { st.date = md.dataset.day; st.view = 'day'; return show(); }
    const nd = e.target.closest('[data-newday]'); if (nd) return openApptForm(app, { date: nd.dataset.newday, resource_id: st.res || undefined });
    if (e.target.closest('#wAdd')) return addWait();
    const ws = e.target.closest('[data-wsch]'); if (ws) { const w = box._wl.find(x => x.id === ws.dataset.wsch); return openApptForm(app, { waitlist: w, onSaved: show }); }
    const wr = e.target.closest('[data-wrm]'); if (wr) { if (await confirmDialog({ title: 'Remover da lista de espera?', message: 'A pessoa sai da lista (o registro fica no histórico).', confirm: 'Remover' })) { await post(`/schedule/waitlist/${wr.dataset.wrm}/status`, { status: 'canceled' }).catch(toastError); show(); } return; }
    const ra = e.target.closest('[data-radd]'); if (ra) return editResource(ra.dataset.radd);
    const re = e.target.closest('[data-red]'); if (re) return editResource(null, S.resources.find(x => x.id === re.dataset.red));
    const rar = e.target.closest('[data-rar]');
    if (rar) { const [id, arch] = rar.dataset.rar.split('|'); if (arch === '0' && !(await confirmDialog({ title: 'Arquivar?', message: 'Sai das listas de escolha. Os agendamentos já feitos continuam na agenda.', confirm: 'Arquivar' }))) return; try { await post(`/schedule/resources/${id}/archive`, { restore: arch === '1' }); SET = null; show(); } catch (x) { toastError(x); } return; }
    if (e.target.closest('[data-sadd]')) return editService(null);
    const se = e.target.closest('[data-sed]'); if (se) return editService(S.services.find(x => x.id === se.dataset.sed));
    const sa = e.target.closest('[data-sar]');
    if (sa) { const [id, arch] = sa.dataset.sar.split('|'); try { await post(`/schedule/services/${id}/archive`, { restore: arch === '1' }); SET = null; show(); } catch (x) { toastError(x); } return; }
    const hr = e.target.closest('[data-hrs]'); if (hr) return editHours(hr.dataset.hrs || null);
    if (e.target.closest('[data-badd]')) return addBlock();
    const ba = e.target.closest('[data-bar]'); if (ba) { try { await post(`/schedule/blocks/${ba.dataset.bar}/archive`, {}); SET = null; show(); } catch (x) { toastError(x); } }
  });
  root.addEventListener('change', e => { if (e.target.id === 'rf') { st.res = e.target.value; show(); } });
  bindDelete(root, () => { SET = null; show(); });
  const onData = () => { if (st.tab !== 'config') show(); };
  window.addEventListener('bout:data', onData);
  await show();
  if (query.get('id')) openAppt(app, query.get('id'), show);
  if (query.get('novo') && S.can.manage) openApptForm(app, { date: st.date });
  const unwire = app.area.wire(root, route, k => { if (TB.some(t => t[0] === k)) { st.tab = k; box.innerHTML = skeleton(6); show(); } });
  return () => { window.removeEventListener('bout:data', onData); unwire(); };
}
