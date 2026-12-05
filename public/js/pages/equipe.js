// Equipe: visão exclusiva da conta proprietária. Agenda da equipe (colunas lado a lado no notebook, lista com seletor
// de pessoa no celular) e Financeiro da equipe (comissões, regras, atendimentos, fechamentos e contestações).
// O servidor recusa tudo isto para qualquer outra função; a tela só aparece para a proprietária.
import { get, post, put, download } from '../api.js';
import { $, $$, esc, icon, empty, errorBox, skeleton, toast, toastError, modal, badge, busy, formData, opts, confirmDialog } from '../ui.js';
import { brl, br, APPT, STATE, tiles } from './meu-trabalho.js';

const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const today = () => new Date(Date.now() - 3 * 36e5).toISOString().slice(0, 10);
const monthRange = m => ({ from: m + '-01', to: addDays(new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 1)).toISOString().slice(0, 10), -1) });
const toCents = v => { const s = String(v ?? '').trim().replace(/[^\d,.-]/g, ''); if (!s) return null; const n = Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s); return Number.isFinite(n) ? Math.round(n * 100) : null; };
const TABS = [['agenda', 'calendar', 'Agenda da equipe'], ['financeiro', 'wallet', 'Financeiro da equipe'], ['atendimentos', 'scissors', 'Atendimentos'], ['regras', 'sliders', 'Regras'], ['fechamentos', 'check-square', 'Fechamentos'], ['contestacoes', 'message-circle', 'Contestações'], ['ajustes', 'settings', 'Ajustes']];
const ruleText = r => `${r.kind === 'percent' ? `${(r.rate_bp / 100).toLocaleString('pt-BR')}%` : `${brl(r.fixed_cents)} por serviço`}${r.kind === 'percent' ? (r.base === 'net' ? ' sobre o valor menos descontos' : ' sobre o valor cheio') : ''}${r.trigger_on === 'received' ? ', apurada a cada valor recebido (proporcional)' : ', apurada quando o serviço é concluído'}`;
const mobile = () => matchMedia('(max-width:760px)').matches;

export default async function render({ root, query, app }) {
  const tab = TABS.some(t => t[0] === query.get('aba')) ? query.get('aba') : 'agenda';
  root.innerHTML = `<div class="ph"><div><h2>Equipe</h2><p>Agenda e ganhos de todos os profissionais. Só a conta proprietária vê esta área; cada funcionário vê só o próprio em Meu trabalho.</p></div></div>
    <div class="seg fin-tabs" style="margin-bottom:18px">${TABS.map(([k, ic, t]) => `<a href="#/equipe?aba=${k}" class="${tab === k ? 'on' : ''}">${icon(ic)}${t}</a>`).join('')}</div><div id="eq">${skeleton(6)}</div>`;
  const box = $('#eq', root);
  const run = async fn => { try { await fn(); } catch (e) { box.innerHTML = errorBox(e); const r = $('[data-retry]', box); if (r) r.onclick = () => run(fn); } };
  const T = { agenda: () => teamAgenda(box, query), financeiro: () => finance(box), atendimentos: () => tickets(box), regras: () => rules(box), fechamentos: () => closings(box), contestacoes: () => disputes(box), ajustes: () => settings(box) };
  await run(T[tab]);
}

/* ---------- Agenda da equipe ---------- */
async function teamAgenda(box, query) {
  const st = { date: query.get('data') || today(), view: 'day', resource: '', unit: '', service: '', person: '' };
  async function load() {
    box.innerHTML = skeleton(5);
    const from = st.view === 'week' ? addDays(st.date, -((new Date(st.date + 'T12:00:00Z').getUTCDay() + 6) % 7)) : st.date, to = st.view === 'week' ? addDays(from, 6) : from;
    const q = new URLSearchParams({ from, to }); for (const k of ['resource', 'unit', 'service']) if (st[k]) q.set(k, st[k]);
    const A = await get('/team/agenda?' + q);
    if (!A.schedule) { box.innerHTML = empty('calendar', 'A Agenda não está ativa', 'Ative a Agenda em Módulos para ver a equipe aqui.'); return; }
    const pros = A.resources.filter(r => !st.resource || r.id === st.resource), sm = mobile();
    if (sm && !pros.some(r => r.id === st.person)) st.person = (pros[0] || {}).id || '';
    const show = sm ? pros.filter(r => r.id === st.person) : pros;
    const card = a => `<label class="card" style="padding:8px 10px;margin:6px 0;display:block;box-shadow:none;border-left:3px solid ${a.status === 'canceled' ? 'var(--border)' : 'var(--primary)'}">
      <span class="row" style="gap:6px;align-items:center">${['scheduled', 'confirmed'].includes(a.status) && a.starts_at >= today() ? `<input type="checkbox" data-pick="${a.id}" aria-label="Selecionar">` : ''}<b style="font-variant-numeric:tabular-nums">${a.starts_at.slice(11, 16)}–${a.ends_at.slice(11, 16)}</b>${badge(...(APPT[a.status] || ['—', 'muted']))}</span>
      <span style="display:block;font-weight:600">${esc(a.service || a.title)}</span><span class="hint">${[a.customer, a.room && 'Sala: ' + a.room].filter(Boolean).map(esc).join(' · ')}</span></label>`;
    const days = []; for (let d = from; d <= to; d = addDays(d, 1)) days.push(d);
    const col = r => {
      const ap = A.appointments.filter(a => a.resource_id === r.id), bl = A.blocks.filter(b => !b.resource_id || b.resource_id === r.id);
      const wdH = A.hours.filter(h => h.resource_id === r.id); const hasOwn = wdH.length > 0;
      return `<section class="card" style="min-width:${sm ? '0' : '230px'};flex:1;padding:12px"><div class="card-h" style="margin-bottom:4px"><b>${esc(r.name)}</b>${r.user_id ? '' : badge('sem conta', 'warning')}</div>
        ${days.map(d => { const wd = new Date(d + 'T12:00:00Z').getUTCDay(), hrs = (hasOwn ? wdH : A.hours.filter(h => !h.resource_id)).filter(h => h.weekday === wd);
          const list = ap.filter(a => a.starts_at.slice(0, 10) === d), bls = bl.filter(b => b.starts_at.slice(0, 10) <= d && b.ends_at > d + 'T00:00');
          return `${days.length > 1 ? `<div class="hint" style="margin-top:8px;font-weight:600">${br(d)}</div>` : ''}<span class="hint">${hrs.length ? 'Atende ' + hrs.map(h => `${String(Math.floor(h.start_min / 60)).padStart(2, '0')}:${String(h.start_min % 60).padStart(2, '0')}–${String(Math.floor(h.end_min / 60)).padStart(2, '0')}:${String(h.end_min % 60).padStart(2, '0')}`).join(', ') : 'Não atende'}</span>
            ${bls.map(b => `<div class="hint" style="padding:4px 0">${icon('lock')} ${b.kind === 'vacation' ? 'Férias' : b.kind === 'holiday' ? 'Feriado' : 'Bloqueio'} ${b.starts_at.slice(11, 16)}–${b.ends_at.slice(11, 16)}${b.reason ? ' · ' + esc(b.reason) : ''}</div>`).join('')}
            ${list.map(card).join('') || '<p class="hint" style="margin:4px 0">Livre</p>'}`; }).join('')}</section>`;
    };
    const free = A.appointments.filter(a => a.status === 'no_show').length, canc = A.appointments.filter(a => a.status === 'canceled').length;
    box.innerHTML = `<div class="toolbar" style="margin-bottom:12px;flex-wrap:wrap;gap:8px">
        <div class="seg">${[['day', 'Dia'], ['week', 'Semana']].map(([k, t]) => `<button data-view="${k}" class="${st.view === k ? 'on' : ''}">${t}</button>`).join('')}</div>
        <button class="icon-btn" data-step="-1" aria-label="Anterior">${icon('chevron-left')}</button><input class="input" type="date" id="eqD" value="${st.date}" style="width:auto" aria-label="Data"><button class="icon-btn" data-step="1" aria-label="Próximo" style="transform:rotate(180deg)">${icon('chevron-left')}</button>
        <select class="select" id="eqR" style="width:auto" aria-label="Profissional">${opts([['', 'Todos'], ...A.resources.map(r => [r.id, r.name])], st.resource)}</select>
        ${A.units.length > 1 ? `<select class="select" id="eqU" style="width:auto" aria-label="Unidade">${opts([['', 'Todas as unidades'], ...A.units.map(u => [u.id, u.name])], st.unit)}</select>` : ''}
        ${A.services.length ? `<select class="select" id="eqS" style="width:auto" aria-label="Serviço">${opts([['', 'Todos os serviços'], ...A.services.map(u => [u.id, u.name])], st.service)}</select>` : ''}
        <span class="grow"></span><a class="btn primary sm" href="#/agenda?novo=1">${icon('plus')}Agendar</a><button class="btn secondary sm" id="eqBlock">${icon('lock')}Bloquear ou férias</button><a class="btn secondary sm" href="#/agenda?aba=config">${icon('clock')}Escala da semana</a></div>
      <p class="hint" style="margin:0 0 10px">${A.appointments.filter(a => a.status !== 'canceled').length} compromisso(s) · ${free} falta(s) · ${canc} cancelado(s). Marque compromissos futuros para passar a outra pessoa.</p>
      ${sm ? `<label class="field" style="margin-bottom:8px"><span>Pessoa</span><select class="select" id="eqP">${opts(pros.map(r => [r.id, r.name]), st.person)}</select></label>` : ''}
      <div style="display:flex;gap:12px;overflow-x:auto;align-items:flex-start;padding-bottom:6px">${show.map(col).join('') || empty('users', 'Nenhum profissional na agenda')}</div>
      <div class="card" id="eqMove" hidden style="position:sticky;bottom:12px;display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:10px"><b id="eqN"></b><span class="grow"></span>
        <select class="select" id="eqTo" style="width:auto" aria-label="Passar para">${opts(A.resources.map(r => [r.id, r.name]))}</select><button class="btn primary sm" id="eqGo">Passar para esta pessoa</button></div>`;
    $$('[data-view]', box).forEach(b => b.onclick = () => { st.view = b.dataset.view; load(); });
    $$('[data-step]', box).forEach(b => b.onclick = () => { st.date = addDays(st.date, Number(b.dataset.step) * (st.view === 'week' ? 7 : 1)); load(); });
    $('#eqD', box).onchange = e => { if (e.target.value) { st.date = e.target.value; load(); } };
    for (const [id, k] of [['#eqR', 'resource'], ['#eqU', 'unit'], ['#eqS', 'service'], ['#eqP', 'person']]) { const el = $(id, box); if (el) el.onchange = () => { st[k] = el.value; load(); }; }
    const picks = () => $$('[data-pick]:checked', box).map(x => x.dataset.pick);
    $$('[data-pick]', box).forEach(x => x.onchange = () => { const n = picks().length, bar = $('#eqMove', box); bar.hidden = !n; bar.style.display = n ? 'flex' : 'none'; $('#eqN', box).textContent = `${n} selecionado(s)`; });
    $('#eqMove', box).style.display = 'none';
    $('#eqGo', box).onclick = async e => {
      const to = $('#eqTo', box).value, name = A.resources.find(r => r.id === to).name;
      if (!(await confirmDialog({ title: 'Passar compromissos?', message: `Os ${picks().length} compromisso(s) futuros vão para <b>${esc(name)}</b>. Só as pessoas envolvidas são avisadas. Atendimentos já feitos não mudam.`, confirm: 'Passar' }))) return;
      busy(e.currentTarget, true);
      try { const r = await post('/team/agenda/reassign', { ids: picks(), to_resource_id: to }); toast(`${r.moved} passado(s)${r.skipped.length ? ` · ${r.skipped.length} não: ${r.skipped[0].motivo}` : ''}`, { tone: r.skipped.length ? 'default' : 'success' }); load(); }
      catch (x) { toastError(x); busy(e.currentTarget, false); }
    };
    $('#eqBlock', box).onclick = () => {
      const m = modal({ title: 'Bloquear horário ou férias', size: 'sm', body: `<form id="ebf" class="form-grid">
        <label class="field full"><span>Profissional</span><select class="select" name="resource_id">${opts(A.resources.map(r => [r.id, r.name]), st.resource)}</select></label>
        <label class="field"><span>Tipo</span><select class="select" name="kind">${opts([['vacation', 'Férias'], ['block', 'Bloqueio']])}</select></label><span></span>
        <label class="field"><span>De</span><input class="input" type="date" name="start_date" value="${st.date}" required></label><label class="field"><span>Até</span><input class="input" type="date" name="end_date" value="${st.date}" required></label>
        <label class="field"><span>Hora inicial (opcional)</span><input class="input" type="time" name="start_time"></label><label class="field"><span>Hora final (opcional)</span><input class="input" type="time" name="end_time"></label>
        <label class="field full"><span>Motivo</span><input class="input" name="reason" maxlength="200"></label></form>`,
        actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="ebf">Bloquear</button>' });
      $('#ebf', m.el).onsubmit = async e => { e.preventDefault(); const k = m.el.querySelector('.btn.primary'); busy(k, true); const f = formData(e.target);
        try { const r = await post('/schedule/blocks', f); m.close(); toast(r.appointments_in_period ? `Bloqueado. ${r.appointments_in_period} compromisso(s) já marcado(s) no período: redistribua se precisar.` : 'Bloqueado', { tone: 'success' }); load(); } catch (x) { toastError(x); busy(k, false); } };
    };
  }
  await load();
}

/* ---------- Financeiro da equipe ---------- */
async function finance(box) {
  const st = { month: today().slice(0, 7), resource: '', status: '' };
  async function load() {
    box.innerHTML = skeleton(5);
    const { from, to } = monthRange(st.month), q = new URLSearchParams({ from, to }); if (st.resource) q.set('resource', st.resource); if (st.status) q.set('status', st.status);
    const [O, E] = await Promise.all([get(`/team/overview?from=${from}&to=${to}`), get('/team/earnings?' + q)]);
    const t = O.totals;
    box.innerHTML = `<div class="toolbar" style="margin-bottom:12px;gap:8px;flex-wrap:wrap"><input class="input" type="month" id="fM" value="${st.month}" style="width:auto" aria-label="Mês"><span class="grow"></span>
        <button class="btn secondary sm" id="fAdj">${icon('plus')}Ajuste ou bônus</button><button class="btn secondary sm" id="fCsv">${icon('download')}Baixar extrato da equipe</button></div>
      ${O.open_disputes || O.unassigned ? `<div class="callout warning" style="margin-bottom:12px">${icon('alert-triangle')}<span>${O.open_disputes ? `<a href="#/equipe?aba=contestacoes" style="font-weight:600;color:inherit">${O.open_disputes} contestação(ões) para responder</a>. ` : ''}${O.unassigned ? `<a href="#/equipe?aba=ajustes" style="font-weight:600;color:inherit">${O.unassigned} profissional(is) sem conta ligada</a> na fila de atribuição.` : ''}</span></div>` : ''}
      ${tiles([['Serviços concluídos', brl(t.services_cents)], ['Comissão do mês', brl(t.commission_cents), `prevista: ${brl(t.forecast_cents)}`], ['Aguardando aprovação', brl(t.accrued_cents)], ['A pagar · pago', `${brl(t.approved_cents)} · ${brl(t.paid_cents)}`]])}
      <section class="card" style="margin-bottom:14px"><div class="card-h">${icon('users')}<h3>Por profissional</h3></div><div class="table-wrap"><table class="t"><thead><tr><th>Profissional</th><th class="r">Atendimentos</th><th class="r hm">Faltas</th><th class="r hm">Cancel.</th>${O.tier >= 3 ? '<th class="r hm">Ocupação</th>' : ''}<th class="r">Serviços</th><th class="r">Comissão</th><th class="r hm">Prevista</th></tr></thead><tbody>
        ${O.rows.map(r => `<tr><td><b>${esc(r.name)}</b>${r.user_id ? '' : ' ' + badge('sem conta', 'warning')}</td><td class="r num">${r.appointments.done}</td><td class="r num hm">${r.appointments.no_show}</td><td class="r num hm">${r.appointments.canceled}</td>${O.tier >= 3 ? `<td class="r num hm">${r.occupancy_pct == null ? '—' : r.occupancy_pct + '%'}</td>` : ''}<td class="r num">${brl(r.services_cents)}</td><td class="r num"><b>${brl(r.commission_cents)}</b></td><td class="r num hm">${brl(r.forecast_cents)}</td></tr>`).join('')}</tbody></table></div></section>
      <section class="card"><div class="card-h" style="flex-wrap:wrap;gap:8px">${icon('file-text')}<h3>Lançamentos</h3><span class="grow"></span>
          <select class="select" id="fR" style="width:auto" aria-label="Profissional">${opts([['', 'Todos'], ...O.rows.map(r => [r.id, r.name])], st.resource)}</select>
          <select class="select" id="fS" style="width:auto" aria-label="Situação">${opts([['', 'Todas as situações'], ['accrued', 'Aguardando aprovação'], ['approved', 'Aprovada a pagar'], ['paid', 'Paga']], st.status)}</select>
          <button class="btn primary sm" id="fAp" disabled>${icon('check')}Aprovar selecionados</button></div>
        ${E.rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th><input type="checkbox" id="fAll" aria-label="Selecionar todos"></th><th>Data</th><th>Profissional</th><th>Serviço</th><th class="r">Base</th><th class="hm">Taxa</th><th class="r">Valor</th><th>Situação</th><th></th></tr></thead><tbody>
          ${E.rows.map(r => `<tr><td>${r.state === 'accrued' ? `<input type="checkbox" data-e="${r.id}" aria-label="Selecionar">` : ''}</td><td class="sub">${br(r.ref_date)}</td><td>${esc(r.professional)}</td>
            <td>${r.kind === 'adjustment' ? `<b>Ajuste</b><span class="hint" style="display:block">${esc(r.reason || '')}</span>` : `${esc(r.service || '')}${r.share_bp && r.share_bp < 10000 ? `<span class="hint" style="display:block">${(r.share_bp / 100).toLocaleString('pt-BR')}%${r.role ? ' · ' + esc(r.role) : ''}</span>` : ''}`}</td>
            <td class="r num">${r.kind === 'adjustment' ? '—' : brl(r.base_cents)}</td><td class="sub hm">${esc(r.rate || '—')}</td><td class="r num"><b>${brl(r.amount_cents)}</b></td><td>${badge(...STATE[r.state])}</td>
            <td class="r">${['accrued', 'approved'].includes(r.state) && !r.closing_id ? `<button class="btn ghost sm" data-void="${r.id}">Anular</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : '<p class="hint" style="margin:0">Nenhum lançamento no período. As comissões aparecem quando há regra e o atendimento é concluído ou recebido.</p>'}</section>`;
    $('#fM', box).onchange = e => { if (e.target.value) { st.month = e.target.value; load(); } };
    $('#fR', box).onchange = e => { st.resource = e.target.value; load(); };
    $('#fS', box).onchange = e => { st.status = e.target.value; load(); };
    const sel = () => $$('[data-e]:checked', box).map(x => x.dataset.e), ap = $('#fAp', box);
    const upd = () => { ap.disabled = !sel().length; ap.lastChild.textContent = sel().length ? `Aprovar ${sel().length}` : 'Aprovar selecionados'; };
    $$('[data-e]', box).forEach(x => x.onchange = upd);
    const all = $('#fAll', box); if (all) all.onchange = () => { $$('[data-e]', box).forEach(x => { x.checked = all.checked; }); upd(); };
    ap.onclick = async () => { busy(ap, true); try { const r = await post('/team/earnings/approve', { ids: sel() }); toast(`${r.approved} aprovado(s)`, { tone: 'success' }); load(); } catch (x) { toastError(x); busy(ap, false); } };
    $$('[data-void]', box).forEach(b => b.onclick = () => reasonModal('Anular lançamento', 'Anular', async reason => { await post(`/team/earnings/${b.dataset.void}/void`, { reason }); toast('Lançamento anulado', { tone: 'success' }); load(); }));
    $('#fCsv', box).onclick = async e => { busy(e.currentTarget, true); try { await download(`/team/earnings/export?from=${from}&to=${to}`, 'comissoes-equipe.csv'); } catch (x) { toastError(x); } busy(e.currentTarget, false); };
    $('#fAdj', box).onclick = () => {
      const m = modal({ title: 'Ajuste ou bônus', size: 'sm', body: `<form id="af" class="form-grid">
        <label class="field full"><span>Profissional</span><select class="select" name="resource_id">${opts(O.rows.map(r => [r.id, r.name]))}</select></label>
        <label class="field"><span>Valor (R$; negativo para descontar)</span><input class="input" name="amount" inputmode="decimal" required placeholder="50,00"></label>
        <label class="field"><span>Data</span><input class="input" type="date" name="date" value="${today()}"></label>
        <label class="field full"><span>Motivo (fica no extrato do profissional)</span><input class="input" name="reason" required minlength="3" maxlength="300" placeholder="Ex.: bônus de meta de dezembro"></label></form>`,
        actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="af">Lançar</button>' });
      $('#af', m.el).onsubmit = async e => { e.preventDefault(); const f = formData(e.target), k = m.el.querySelector('.btn.primary'); busy(k, true);
        try { await post('/team/adjustments', { resource_id: f.resource_id, amount_cents: toCents(f.amount), date: f.date, reason: f.reason }); m.close(); toast('Ajuste lançado', { tone: 'success' }); load(); } catch (x) { toastError(x); busy(k, false); } };
    };
  }
  await load();
}
function reasonModal(title, confirm, fn) {
  const m = modal({ title, size: 'sm', body: '<form id="rf" class="stack"><label class="field"><span>Motivo</span><input class="input" name="reason" required minlength="3" maxlength="300"></label></form>',
    actions: `<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="rf">${esc(confirm)}</button>` });
  $('#rf', m.el).onsubmit = async e => { e.preventDefault(); const k = m.el.querySelector('.btn.primary'); busy(k, true); try { await fn(formData(e.target).reason); m.close(); } catch (x) { toastError(x); busy(k, false); } };
}

/* ---------- Atendimentos (serviços feitos e recebimentos) ---------- */
async function tickets(box) {
  let month = today().slice(0, 7);
  async function load() {
    box.innerHTML = skeleton(5);
    const { from, to } = monthRange(month), R = await get(`/team/tickets?from=${from}&to=${to}`);
    const ST = { open: ['Em aberto', 'warning'], done: ['Concluído', 'success'], canceled: ['Cancelado', 'muted'] };
    box.innerHTML = `<div class="toolbar" style="margin-bottom:12px;gap:8px;flex-wrap:wrap"><input class="input" type="month" id="tM" value="${month}" style="width:auto" aria-label="Mês"><span class="grow"></span>
        <button class="btn primary sm" id="tNew">${icon('plus')}Lançar atendimento</button></div>
      <p class="hint" style="margin:0 0 10px">Os agendamentos concluídos na Agenda entram aqui sozinhos. Registre aqui os recebimentos (inclusive parciais): cada baixa tem uma referência e repetir a mesma não duplica.</p>
      ${R.rows.length ? R.rows.map(t => `<section class="card" style="margin-bottom:10px"><div class="card-h" style="flex-wrap:wrap;gap:8px"><b>${br(t.date)}</b>${t.customer ? `<span>${esc(t.customer)}</span>` : ''}${badge(...ST[t.status])}${t.appointment_id ? badge('da agenda', 'neutral') : ''}<span class="grow"></span>
          <span class="hint">Total ${brl(t.total_cents)} · recebido ${brl(t.received_cents)}</span></div>
        ${t.items.map(i => `<div class="row" style="gap:10px;padding:6px 0;border-top:1px solid var(--border);flex-wrap:wrap"><span class="grow"><b style="font-weight:600">${esc(i.description)}</b> · ${i.parts.map(p => `${esc(p.professional)}${i.parts.length > 1 ? ` ${(p.share_bp / 100).toLocaleString('pt-BR')}%` : ''}${p.role ? ` (${esc(p.role)})` : ''}`).join(', ')}</span><span class="num">${brl(i.gross_cents - i.discount_cents)}${i.discount_cents ? ` <span class="hint">(desc. ${brl(i.discount_cents)})</span>` : ''}</span></div>`).join('')}
        ${t.receipts.length ? `<div class="hint" style="margin-top:6px">${t.receipts.map(r => `<span style="display:inline-flex;gap:6px;align-items:center;margin-right:12px;${r.reversed_at ? 'text-decoration:line-through' : ''}">${icon('dollar-sign')}${brl(r.amount_cents)} em ${br(r.received_on)}${r.ref ? ` · ${esc(r.ref)}` : ''}${r.source === 'finance' ? ' · Financeiro' : ''}${!r.reversed_at && r.source !== 'finance' ? ` <button class="btn ghost sm" data-rev="${r.id}">Estornar</button>` : ''}</span>`).join('')}</div>` : ''}
        ${t.status !== 'canceled' ? `<div class="row" style="gap:8px;margin-top:8px;flex-wrap:wrap">${t.status === 'open' ? `<button class="btn secondary sm" data-done="${t.id}">${icon('check')}Concluir</button>` : ''}${t.received_cents < t.total_cents ? `<button class="btn secondary sm" data-rcv="${t.id}" data-left="${t.total_cents - t.received_cents}">${icon('dollar-sign')}Registrar recebimento</button>` : ''}<span class="grow"></span><button class="btn ghost sm" data-cancel="${t.id}">Cancelar</button></div>` : `<p class="hint" style="margin:6px 0 0">Cancelado: ${esc(t.cancel_reason || '')}</p>`}</section>`).join('')
        : empty('scissors', 'Nenhum atendimento neste mês', 'Conclua agendamentos na Agenda ou lance um atendimento.')}`;
    $('#tM', box).onchange = e => { if (e.target.value) { month = e.target.value; load(); } };
    $('#tNew', box).onclick = () => ticketForm(R, load);
    $$('[data-done]', box).forEach(b => b.onclick = async () => { busy(b, true); try { await post(`/team/tickets/${b.dataset.done}/done`); toast('Atendimento concluído', { tone: 'success' }); load(); } catch (x) { toastError(x); busy(b, false); } });
    $$('[data-cancel]', box).forEach(b => b.onclick = () => reasonModal('Cancelar atendimento', 'Cancelar atendimento', async reason => { await post(`/team/tickets/${b.dataset.cancel}/cancel`, { reason }); toast('Atendimento cancelado. Comissão já fechada vira ajuste.', { tone: 'success' }); load(); }));
    $$('[data-rev]', box).forEach(b => b.onclick = () => reasonModal('Estornar recebimento', 'Estornar', async reason => { await post(`/team/receipts/${b.dataset.rev}/reverse`, { reason }); toast('Recebimento estornado', { tone: 'success' }); load(); }));
    $$('[data-rcv]', box).forEach(b => b.onclick = () => {
      const m = modal({ title: 'Registrar recebimento', size: 'sm', body: `<form id="rcf" class="form-grid">
        <label class="field"><span>Valor recebido (R$)</span><input class="input" name="amount" inputmode="decimal" required value="${(Number(b.dataset.left) / 100).toFixed(2).replace('.', ',')}"></label>
        <label class="field"><span>Data</span><input class="input" type="date" name="received_on" value="${today()}"></label>
        <label class="field full"><span>Referência da baixa (opcional)</span><input class="input" name="ref" maxlength="120" placeholder="Ex.: PIX E123..., NSU do cartão"></label>
        <p class="hint full">Pode ser parcial. A mesma referência registrada de novo não duplica.</p></form>`,
        actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="rcf">Registrar</button>' });
      $('#rcf', m.el).onsubmit = async e => { e.preventDefault(); const f = formData(e.target), k = m.el.querySelector('.btn.primary'); busy(k, true);
        try { const r = await post(`/team/tickets/${b.dataset.rcv}/receipts`, { amount_cents: toCents(f.amount), received_on: f.received_on, ref: f.ref || null }); m.close(); toast(r.duplicate ? 'Essa baixa já estava registrada' : 'Recebimento registrado', { tone: 'success' }); load(); } catch (x) { toastError(x); busy(k, false); } };
    });
  }
  await load();
}
function ticketForm(R, done) {
  const split = R.tier >= 2, pro = (sel = '') => `<select class="select" data-k="resource_id" aria-label="Profissional">${opts(R.resources.map(r => [r.id, r.name]), sel)}</select>`;
  const part = () => `<div class="row" data-part style="gap:6px;align-items:center;flex-wrap:wrap">${pro()}${split ? `<input class="input" data-k="share" inputmode="decimal" value="100" style="width:80px" aria-label="Fração em %"> %<input class="input" data-k="role" placeholder="Papel (opcional)" maxlength="60" style="width:150px">` : ''}</div>`;
  const item = () => `<div class="card" data-item style="padding:10px;box-shadow:none"><div class="form-grid">
    <label class="field"><span>Serviço</span><select class="select" data-k="service_id">${opts([['', 'Outro (descrever)'], ...R.services.map(s => [s.id, s.name])])}</select></label>
    <label class="field"><span>Descrição</span><input class="input" data-k="description" maxlength="160"></label>
    <label class="field"><span>Valor (R$)</span><input class="input" data-k="gross" inputmode="decimal" required></label>
    <label class="field"><span>Desconto (R$)</span><input class="input" data-k="discount" inputmode="decimal" value="0"></label></div>
    <div class="stack" style="gap:6px;margin-top:6px"><span class="hint">Quem fez${split ? ' (frações somam 100%)' : ''}</span><div data-parts>${part()}</div>${split ? '<button type="button" class="btn ghost sm" data-addp>+ participante</button>' : ''}</div></div>`;
  const m = modal({ title: 'Lançar atendimento', body: `<form id="tf" class="stack">
    <div class="form-grid"><label class="field"><span>Data</span><input class="input" type="date" name="date" value="${today()}"></label>
    <label class="field"><span>Situação</span><select class="select" name="status">${opts([['done', 'Concluído'], ['open', 'Em aberto']])}</select></label></div>
    <div class="stack" id="tItems">${item()}</div><button type="button" class="btn ghost sm" id="tAdd">+ serviço</button>
    ${split ? '' : '<p class="hint">Dividir um serviço entre profissionais faz parte do plano BOUT GROWTH.</p>'}</form>`,
    actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="tf">Lançar</button>' });
  const wire = el => {
    const s = $('[data-k=service_id]', el); s.onchange = () => { const sv = R.services.find(x => x.id === s.value); if (sv) { $('[data-k=description]', el).value = sv.name; if (sv.price_cents != null) $('[data-k=gross]', el).value = (sv.price_cents / 100).toFixed(2).replace('.', ','); } };
    const ap = $('[data-addp]', el); if (ap) ap.onclick = () => $('[data-parts]', el).insertAdjacentHTML('beforeend', part());
  };
  $$('[data-item]', m.el).forEach(wire);
  $('#tAdd', m.el).onclick = () => { $('#tItems', m.el).insertAdjacentHTML('beforeend', item()); wire($$('[data-item]', m.el).at(-1)); };
  $('#tf', m.el).onsubmit = async e => {
    e.preventDefault(); const k = m.el.querySelector('.btn.primary'), f = formData(e.target);
    const items = $$('[data-item]', m.el).map(el => ({ service_id: $('[data-k=service_id]', el).value || null, description: $('[data-k=description]', el).value, gross_cents: toCents($('[data-k=gross]', el).value), discount_cents: toCents($('[data-k=discount]', el).value) || 0,
      parts: $$('[data-part]', el).map(p => ({ resource_id: $('[data-k=resource_id]', p).value, share_bp: split ? Math.round((toCents($('[data-k=share]', p).value) || 0)) : 10000, role: split ? $('[data-k=role]', p).value : null })) }));
    busy(k, true);
    try { await post('/team/tickets', { date: f.date, status: f.status, items }); m.close(); toast('Atendimento lançado', { tone: 'success' }); done(); } catch (x) { toastError(x); busy(k, false); }
  };
}

/* ---------- Regras ---------- */
async function rules(box) {
  async function load() {
    box.innerHTML = skeleton(4);
    const R = await get('/team/rules'), active = R.rows.filter(r => !r.archived_at && (!r.valid_to || r.valid_to >= R.today)), old = R.rows.filter(r => !active.includes(r));
    const row = r => `<div class="row" style="gap:10px;padding:10px 0;border-top:1px solid var(--border);flex-wrap:wrap;align-items:center"><span class="grow" style="min-width:220px"><b>${esc(r.professional || 'Todos os profissionais')}</b>${r.service ? ` · ${esc(r.service)}` : ''}<span class="hint" style="display:block">${esc(r.text)}</span></span>
      <span class="hint">desde ${br(r.valid_from)}${r.valid_to ? ` até ${br(r.valid_to)}` : ''} · versão ${r.version}${r.reason ? ` · ${esc(r.reason)}` : ''}</span>${!r.archived_at && active.includes(r) ? `<button class="btn ghost sm" data-arch="${r.id}">Encerrar</button>` : r.archived_at ? badge('encerrada', 'muted') : ''}</div>`;
    box.innerHTML = `<div class="toolbar" style="margin-bottom:12px"><p class="hint" style="margin:0">A regra mais específica vale: profissional + serviço, depois serviço, depois profissional, depois a geral. Mudar a regra cria uma versão nova; o que já foi apurado mantém a versão aplicada.</p><span class="grow"></span><button class="btn primary sm" id="rNew">${icon('plus')}Nova regra</button></div>
      <section class="card" style="margin-bottom:14px"><div class="card-h">${icon('sliders')}<h3>Em vigor</h3></div>${active.map(row).join('') || '<p class="hint" style="margin:0">Nenhuma regra ainda. Sem regra, nada é apurado.</p>'}</section>
      ${old.length ? `<section class="card"><div class="card-h">${icon('history')}<h3>Histórico</h3></div>${old.map(row).join('')}</section>` : ''}`;
    $$('[data-arch]', box).forEach(b => b.onclick = () => reasonModal('Encerrar regra', 'Encerrar', async reason => { await post(`/team/rules/${b.dataset.arch}/archive`, { reason }); toast('Regra encerrada', { tone: 'success' }); load(); }));
    $('#rNew', box).onclick = () => {
      const m = modal({ title: 'Nova regra de comissão', body: `<form id="nrf" class="form-grid">
        <label class="field"><span>Profissional</span><select class="select" name="resource_id">${opts([['', 'Todos'], ...R.resources.map(r => [r.id, r.name])])}</select></label>
        <label class="field"><span>Serviço</span><select class="select" name="service_id" ${R.tier >= 2 ? '' : 'disabled'}>${opts([['', 'Qualquer serviço'], ...R.services.map(s => [s.id, s.name])])}</select></label>
        <label class="field"><span>Tipo</span><select class="select" name="kind">${opts([['percent', 'Percentual'], ['fixed', 'Valor fixo por serviço']])}</select></label>
        <label class="field"><span>Percentual ou valor</span><input class="input" name="value" inputmode="decimal" required placeholder="40 ou 25,00"></label>
        <label class="field"><span>Base</span><select class="select" name="base">${opts([['net', 'Valor menos descontos'], ['gross', 'Valor cheio']])}</select></label>
        <label class="field"><span>Quando apurar</span><select class="select" name="trigger_on">${opts([['done', 'Serviço concluído'], ['received', 'Valor recebido do cliente']])}</select></label>
        <label class="field"><span>Vale a partir de</span><input class="input" type="date" name="valid_from" value="${R.today}"></label>
        <label class="field"><span>Motivo (obrigatório se for retroativa)</span><input class="input" name="reason" maxlength="300"></label>
        ${R.tier >= 2 ? '' : '<p class="hint full">Regra por serviço faz parte do plano BOUT GROWTH.</p>'}</form>`,
        actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="nrf">Revisar e salvar</button>' });
      $('#nrf', m.el).onsubmit = async e => {
        e.preventDefault(); const f = formData(e.target), v = toCents(f.value);
        const body = { resource_id: f.resource_id || null, service_id: f.service_id || null, kind: f.kind, rate_bp: f.kind === 'percent' ? v : null, fixed_cents: f.kind === 'fixed' ? v : null, base: f.base, trigger_on: f.trigger_on, valid_from: f.valid_from, reason: f.reason || null };
        const who = (R.resources.find(r => r.id === f.resource_id) || { name: 'Todos os profissionais' }).name, what = (R.services.find(s => s.id === f.service_id) || { name: 'qualquer serviço' }).name;
        if (!(await confirmDialog({ title: 'Confira a regra', message: `<b>${esc(who)}</b> · ${esc(what)}<br>${esc(ruleText(body))}.<br>Vale a partir de ${br(f.valid_from)}.${f.valid_from < R.today ? '<br><b>Retroativa:</b> aplica só a atendimentos ainda não apurados desde essa data.' : ''}`, confirm: 'Salvar regra' }))) return;
        const k = m.el.querySelector('.btn.primary'); busy(k, true);
        try { const r = await post('/team/rules', body); m.close(); toast(`Regra salva (versão ${r.version})`, { tone: 'success' }); load(); } catch (x) { toastError(x); busy(k, false); }
      };
    };
  }
  await load();
}

/* ---------- Fechamentos ---------- */
async function closings(box) {
  async function load() {
    box.innerHTML = skeleton(4);
    const C = await get('/team/closings');
    box.innerHTML = `<section class="card" style="margin-bottom:14px"><div class="card-h" style="flex-wrap:wrap;gap:8px">${icon('check-square')}<h3>Prontos para fechar</h3><span class="hint">comissões aprovadas ainda não fechadas</span><span class="grow"></span>${C.tier >= 2 && C.ready.length > 1 ? `<button class="btn secondary sm" id="cAll">Fechar todos</button>` : ''}</div>
        ${C.ready.length ? C.ready.map(r => `<div class="row" style="gap:10px;padding:10px 0;border-top:1px solid var(--border);flex-wrap:wrap;align-items:center"><span class="grow"><b>${esc(r.professional)}</b><span class="hint" style="display:block">${r.n} lançamento(s) de ${br(r.first)} a ${br(r.last)}</span></span><b>${brl(r.total_cents)}</b><button class="btn primary sm" data-close-r="${r.resource_id}">Fechar</button></div>`).join('')
          : '<p class="hint" style="margin:0">Nada aprovado. Aprove os lançamentos em Financeiro da equipe.</p>'}
        <p class="hint" style="margin:8px 0 0">${C.finance ? 'Com o BOUT Financeiro ativo, cada fechamento gera um título a pagar em Comissões. Pagar o título no Financeiro confirma aqui.' : 'Sem o BOUT Financeiro, registre o pagamento aqui com data e referência.'}</p></section>
      <section class="card"><div class="card-h">${icon('history')}<h3>Fechamentos</h3></div>
        ${C.rows.length ? C.rows.map(c => `<div class="row" style="gap:10px;padding:10px 0;border-top:1px solid var(--border);flex-wrap:wrap;align-items:center"><span class="grow"><b>${esc(c.professional)}</b><span class="hint" style="display:block">${c.period_from ? br(c.period_from) + ' a ' : 'até '}${br(c.period_to)}${c.fin_entry_id ? ' · título no Financeiro' : ''}</span></span>
          <b>${brl(c.total_cents)}</b>${c.status === 'paid' ? badge(`Pago em ${br(c.paid_on)}${c.paid_ref ? ' · ' + c.paid_ref : ''}`, 'success') : `<button class="btn secondary sm" data-pay="${c.id}" data-fin="${c.fin_entry_id ? 1 : 0}">${icon('dollar-sign')}Registrar pagamento</button>`}</div>`).join('') : '<p class="hint" style="margin:0">Nenhum fechamento ainda.</p>'}</section>`;
    const close = async body => { try { const r = await post('/team/closings', body); toast(`${r.closings.length} fechamento(s) criado(s)`, { tone: 'success' }); load(); } catch (x) { toastError(x); } };
    $$('[data-close-r]', box).forEach(b => b.onclick = async () => { if (await confirmDialog({ title: 'Fechar comissões?', message: 'Os lançamentos aprovados até hoje entram no fechamento e não mudam mais (correções viram ajuste).', confirm: 'Fechar' })) { busy(b, true); close({ resource_id: b.dataset.closeR }); } });
    const ca = $('#cAll', box); if (ca) ca.onclick = async () => { if (await confirmDialog({ title: 'Fechar todos?', message: 'Fecha os aprovados de cada profissional, um fechamento por pessoa.', confirm: 'Fechar todos' })) { busy(ca, true); close({ all: true }); } };
    $$('[data-pay]', box).forEach(b => b.onclick = () => {
      const fin = b.dataset.fin === '1';
      const m = modal({ title: 'Registrar pagamento da comissão', size: 'sm', body: `<form id="pf" class="form-grid">
        <label class="field"><span>Pago em</span><input class="input" type="date" name="paid_on" value="${today()}"></label>
        ${fin ? `<label class="field"><span>Conta de onde saiu</span><select class="select" name="account_id" required>${opts(C.accounts.map(a => [a.id, a.name]))}</select></label>` : ''}
        <label class="field full"><span>Referência${fin ? ' (opcional)' : ''}</span><input class="input" name="ref" maxlength="120" ${fin ? '' : 'required'} placeholder="Ex.: PIX, comprovante"></label>
        <p class="hint full">O profissional é avisado. Ele não consegue marcar a própria comissão como paga.</p></form>`,
        actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="pf">Confirmar pagamento</button>' });
      $('#pf', m.el).onsubmit = async e => { e.preventDefault(); const k = m.el.querySelector('.btn.primary'); busy(k, true);
        try { await post(`/team/closings/${b.dataset.pay}/pay`, formData(e.target)); m.close(); toast('Pagamento registrado', { tone: 'success' }); load(); } catch (x) { toastError(x); busy(k, false); } };
    });
  }
  await load();
}

/* ---------- Contestações ---------- */
async function disputes(box) {
  async function load() {
    const R = await get('/team/disputes');
    box.innerHTML = R.rows.length ? R.rows.map(d => `<section class="card" style="margin-bottom:10px"><div class="card-h" style="flex-wrap:wrap;gap:8px"><b>${esc(d.professional)}</b><span class="hint">${esc(d.user_name)} · ${br(d.created_at)}</span>${d.status === 'open' ? badge('Aberta', 'warning') : badge('Respondida', 'success')}</div>
        ${d.entry_id ? `<p class="hint" style="margin:0 0 6px">Sobre: ${esc(d.service || 'ajuste')} · ${br(d.ref_date)} · ${brl(d.amount_cents || 0)}</p>` : ''}<p style="margin:0">${esc(d.message)}</p>
        ${d.answer ? `<div class="callout" style="margin-top:8px">${icon('check')}<span>${esc(d.answer)}</span></div>` : `<form class="row" data-ans="${d.id}" style="gap:8px;margin-top:8px"><input class="input grow" name="answer" required minlength="2" maxlength="1000" placeholder="Resposta (o profissional é avisado)"><button class="btn primary sm">Responder</button></form>`}</section>`).join('')
      : empty('message-circle', 'Nenhuma contestação', 'Quando um profissional contestar um lançamento, aparece aqui. Para corrigir, lance um ajuste com motivo.');
    $$('[data-ans]', box).forEach(f => f.onsubmit = async e => { e.preventDefault(); const k = f.querySelector('.btn'); busy(k, true);
      try { await post(`/team/disputes/${f.dataset.ans}/answer`, formData(f)); toast('Resposta enviada', { tone: 'success' }); load(); } catch (x) { toastError(x); busy(k, false); } });
  }
  await load();
}

/* ---------- Ajustes: política da agenda e fila de atribuição ---------- */
async function settings(box) {
  async function load() {
    const [Sx, U] = await Promise.all([get('/team/settings'), get('/team/unassigned')]);
    box.innerHTML = `<section class="card" style="margin-bottom:14px"><div class="card-h">${icon('settings')}<h3>O que os funcionários podem fazer na própria agenda</h3></div>
        <label class="check" style="display:flex;padding:6px 0"><input type="checkbox" id="sBook" ${Sx.staff_book ? 'checked' : ''}> Criar e remarcar os próprios compromissos</label>
        <label class="check" style="display:flex;padding:6px 0"><input type="checkbox" id="sBlock" ${Sx.staff_block ? 'checked' : ''}> Bloquear horários e definir os próprios horários de atendimento</label>
        <p class="hint" style="margin:6px 0 0">Ninguém consegue pegar para si o compromisso de outra pessoa. Só você redistribui.</p></section>
      <section class="card"><div class="card-h">${icon('users')}<h3>Fila de atribuição</h3><span class="hint">profissionais da agenda sem conta ligada</span></div>
        ${U.rows.length ? U.rows.map(r => `<form class="row" data-link="${r.id}" style="gap:8px;padding:10px 0;border-top:1px solid var(--border);flex-wrap:wrap;align-items:center"><span class="grow"><b>${esc(r.name)}</b><span class="hint" style="display:block">${r.appointments} compromisso(s) · ${r.services} serviço(s)</span></span>
          <select class="select" name="user_id" style="width:auto" aria-label="Pessoa da equipe">${opts(U.members.map(u => [u.id, u.name]))}</select><button class="btn secondary sm">Ligar</button></form>`).join('')
          : '<p class="hint" style="margin:0">Todos os profissionais estão ligados a uma conta.</p>'}
        <p class="hint" style="margin:8px 0 0">Ao ligar, a pessoa passa a ver a agenda e os ganhos desse profissional em Meu trabalho, inclusive o histórico.</p></section>`;
    const save = async () => { try { await put('/team/settings', { staff_book: $('#sBook', box).checked, staff_block: $('#sBlock', box).checked }); toast('Salvo', { tone: 'success' }); } catch (x) { toastError(x); load(); } };
    $('#sBook', box).onchange = save; $('#sBlock', box).onchange = save;
    $$('[data-link]', box).forEach(f => f.onsubmit = async e => { e.preventDefault(); const k = f.querySelector('.btn'); busy(k, true);
      try { await post(`/team/unassigned/${f.dataset.link}/link`, formData(f)); toast('Profissional ligado', { tone: 'success' }); load(); } catch (x) { toastError(x); busy(k, false); } });
  }
  await load();
}
// Comissões também aparecem no Financeiro (aba Comissões, só para a proprietária)
export { finance as teamFinance, rules as teamRules, closings as teamClosings };
