// Meu trabalho: Hoje, Minha agenda e Meus ganhos. Tudo vem do servidor já filtrado para a conta e a empresa ativas:
// nada da equipe é carregado aqui. Nada fica guardado no navegador (sem rascunho ou cache por conta).
import { get, post, put, download } from '../api.js';
import { $, $$, esc, icon, empty, errorBox, skeleton, toast, toastError, modal, badge, busy, formData, opts } from '../ui.js';

export const brl = c => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
export const br = d => (d ? d.slice(0, 10).split('-').reverse().join('/') : '');
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const WD = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
const wd = d => WD[new Date(d + 'T12:00:00Z').getUTCDay()];
const hm = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
export const APPT = { scheduled: ['Agendado', 'neutral'], confirmed: ['Confirmado', 'success'], done: ['Concluído', 'success'], canceled: ['Cancelado', 'muted'], no_show: ['Faltou', 'warning'] };
export const STATE = { accrued: ['Apurada · aguardando aprovação', 'warning'], approved: ['Aprovada · a pagar', 'neutral'], paid: ['Paga', 'success'], void: ['Anulada', 'muted'] };
const BLOCK = { block: 'Bloqueio', vacation: 'Férias', holiday: 'Feriado' };
export const tiles = (list) => `<div class="grid g4" style="gap:10px;margin-bottom:16px">${list.map(([l, v, h]) => `<div class="card" style="padding:14px"><span class="hint">${esc(l)}</span><div style="font-size:20px;font-weight:700;margin-top:2px">${v}</div>${h ? `<span class="hint">${esc(h)}</span>` : ''}</div>`).join('')}</div>`;
export const apptRow = (a, extra = '') => `<div class="row" style="gap:10px;padding:10px 0;border-top:1px solid var(--border);align-items:flex-start;flex-wrap:wrap">
  <b style="min-width:92px;font-variant-numeric:tabular-nums">${a.starts_at.slice(11, 16)}–${a.ends_at.slice(11, 16)}</b>
  <span class="grow" style="min-width:160px"><b style="font-weight:600">${esc(a.service || a.title)}</b>${a.customer ? ` · ${esc(a.customer)}` : ''}
  <span class="hint" style="display:block">${[a.unit, a.room && `Sala: ${a.room}`, a.equipment && `Equipamento: ${a.equipment}`].filter(Boolean).map(esc).join(' · ')}</span></span>${badge(...(APPT[a.status] || ['—', 'muted']))}${extra}</div>`;
const blockRow = (b, mine) => `<div class="row" style="gap:10px;padding:10px 0;border-top:1px solid var(--border);align-items:center;flex-wrap:wrap;color:var(--muted-foreground)">
  <b style="min-width:92px">${b.starts_at.slice(11, 16)}–${b.ends_at.slice(0, 10) > b.starts_at.slice(0, 10) && b.ends_at.slice(11, 16) === '00:00' ? '24:00' : b.ends_at.slice(11, 16)}</b>
  <span class="grow">${icon('lock')} ${esc(BLOCK[b.kind] || 'Bloqueio')}${b.reason ? ` · ${esc(b.reason)}` : ''}${b.resource_id ? '' : ' · empresa toda'}</span>
  ${mine && b.resource_id ? `<button class="btn ghost sm" data-unblock="${b.id}">Liberar</button>` : ''}</div>`;

export default async function render({ root, query, app }) {
  const tab = ['hoje', 'agenda', 'ganhos'].includes(query.get('aba')) ? query.get('aba') : 'hoje';
  root.innerHTML = `<div class="ph"><div><h2>Meu trabalho</h2><p>Sua agenda e seus ganhos. Só você vê estes valores${app.S.boot.work && app.S.boot.work.owner ? '; a visão da equipe fica em <a href="#/equipe" style="color:var(--primary-text);font-weight:600">Equipe</a>' : ''}.</p></div></div>
    <div class="seg fin-tabs" style="margin-bottom:18px">${[['hoje', 'sun', 'Hoje'], ['agenda', 'calendar', 'Minha agenda'], ['ganhos', 'wallet', 'Meus ganhos']].map(([k, ic, t]) => `<a href="#/meu-trabalho?aba=${k}" class="${tab === k ? 'on' : ''}">${icon(ic)}${t}</a>`).join('')}</div>
    <div id="mt">${skeleton(5)}</div>`;
  const box = $('#mt', root);
  let W;
  try { W = await get('/me/work'); } catch (e) { box.innerHTML = errorBox(e); return; }
  if (!W.professional) {
    box.innerHTML = empty('user', 'Sua conta ainda não está ligada a um profissional da agenda', W.owner ? 'Ligue sua conta a um profissional em <a href="#/equipe?aba=ajustes" style="color:var(--primary-text);font-weight:600">Equipe › Ajustes</a> ou na configuração da Agenda.' : 'Peça à proprietária da empresa para ligar sua conta ao seu nome na agenda.');
    return;
  }
  if (tab === 'ganhos') return earnings(box, W);
  return agenda(box, W, tab, query);
}

/* ---------- Hoje e Minha agenda ---------- */
async function agenda(box, W, tab, query) {
  const st = { date: query.get('data') || W.today, view: tab === 'hoje' ? 'day' : (query.get('ver') === 'dia' ? 'day' : 'week') };
  if (tab === 'hoje') st.date = W.today;
  async function load() {
    box.innerHTML = skeleton(4);
    const from = st.view === 'week' ? addDays(st.date, -((new Date(st.date + 'T12:00:00Z').getUTCDay() + 6) % 7)) : st.date, to = st.view === 'week' ? addDays(from, 6) : from;
    let A, E = null;
    try { [A, E] = await Promise.all([get(`/me/agenda?from=${from}&to=${to}`), tab === 'hoje' ? get('/me/earnings') : null]); }
    catch (e) { box.innerHTML = errorBox(e); $('[data-retry]', box).onclick = load; return; }
    const days = []; for (let d = from; d <= to; d = addDays(d, 1)) days.push(d);
    const dayHtml = d => {
      const ap = A.appointments.filter(a => a.starts_at.slice(0, 10) === d), bl = A.blocks.filter(b => b.starts_at.slice(0, 10) <= d && b.ends_at > d + 'T00:00');
      const items = [...ap.map(a => [a.starts_at, apptRow(a)]), ...bl.map(b => [b.starts_at, blockRow(b, true)])].sort((x, y) => x[0].localeCompare(y[0]));
      return `<section class="card" style="margin-bottom:12px"><div class="card-h">${icon('calendar')}<h3>${wd(d)}, ${br(d)}</h3><span class="hint">${ap.filter(a => a.status !== 'canceled').length} compromisso(s)</span></div>
        ${items.length ? items.map(x => x[1]).join('') : '<p class="hint" style="margin:0">Nada marcado.</p>'}</section>`;
    };
    const nav = tab === 'agenda' ? `<div class="toolbar" style="margin-bottom:12px;flex-wrap:wrap;gap:8px">
        <div class="seg">${[['day', 'Dia'], ['week', 'Semana']].map(([k, t]) => `<button data-view="${k}" class="${st.view === k ? 'on' : ''}">${t}</button>`).join('')}</div>
        <button class="icon-btn" data-step="-1" aria-label="Anterior">${icon('chevron-left')}</button><input class="input" type="date" id="mtD" value="${st.date}" style="width:auto" aria-label="Data"><button class="icon-btn" data-step="1" aria-label="Próximo" style="transform:rotate(180deg)">${icon('chevron-left')}</button>
        <span class="grow"></span>
        ${W.can.block ? `<button class="btn secondary sm" id="mtHours">${icon('clock')}Meus horários</button><button class="btn secondary sm" id="mtBlock">${icon('lock')}Bloquear horário</button>` : ''}
        ${W.can.book ? `<a class="btn primary sm" href="#/agenda?novo=1">${icon('plus')}Novo compromisso</a>` : ''}</div>` : '';
    const s = E && E.summary;
    box.innerHTML = `${tab === 'hoje' ? `${A.next ? `<div class="callout accent" style="margin-bottom:14px">${icon('clock')}<span>Próximo: <b>${esc(A.next.title)}</b> · ${br(A.next.starts_at)} às ${A.next.starts_at.slice(11, 16)}</span></div>` : ''}
      ${s ? tiles([['Prevista', brl(s.forecast_cents), 'agenda e recebimentos'], ['Aguardando aprovação', brl(s.accrued_cents)], ['Aprovada a pagar', brl(s.approved_cents)], ['Paga no mês', brl(s.paid_cents)]]) : ''}` : ''}
      ${nav}${days.map(dayHtml).join('')}`;
    $$('[data-view]', box).forEach(b => b.onclick = () => { st.view = b.dataset.view; load(); });
    $$('[data-step]', box).forEach(b => b.onclick = () => { st.date = addDays(st.date, Number(b.dataset.step) * (st.view === 'week' ? 7 : 1)); load(); });
    const di = $('#mtD', box); if (di) di.onchange = () => { if (di.value) { st.date = di.value; load(); } };
    $$('[data-unblock]', box).forEach(b => b.onclick = async () => { busy(b, true); try { await post(`/me/blocks/${b.dataset.unblock}/archive`); toast('Horário liberado', { tone: 'success' }); load(); } catch (e) { toastError(e); busy(b, false); } });
    const bb = $('#mtBlock', box); if (bb) bb.onclick = () => blockForm(W, st.date, load);
    const hb = $('#mtHours', box); if (hb) hb.onclick = () => hoursForm(W, A.hours, load);
  }
  await load();
}
function blockForm(W, date, done) {
  const m = modal({ title: 'Bloquear horário', size: 'sm', body: `<form id="bf" class="form-grid">
    ${W.resources.filter(r => !r.archived_at).length > 1 ? `<label class="field full"><span>Agenda</span><select class="select" name="resource_id">${opts(W.resources.filter(r => !r.archived_at).map(r => [r.id, r.name]))}</select></label>` : ''}
    <label class="field"><span>Tipo</span><select class="select" name="kind">${opts([['block', 'Bloqueio'], ['vacation', 'Férias']])}</select></label>
    <label class="field"><span>De</span><input class="input" type="date" name="date" value="${date}" required></label>
    <label class="field"><span>Até (dia)</span><input class="input" type="date" name="end_date" value="${date}"></label>
    <label class="field"><span>Início</span><input class="input" type="time" name="start" value="12:00"></label>
    <label class="field"><span>Fim</span><input class="input" type="time" name="end" value="13:00"></label>
    <label class="field full"><span>Motivo (opcional)</span><input class="input" name="reason" maxlength="200" placeholder="Ex.: almoço, consulta médica"></label>
    <p class="hint full">Sem início e fim, o dia inteiro fica bloqueado. Compromissos já marcados não são cancelados.</p></form>`,
    actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="bf">Bloquear</button>' });
  $('#bf', m.el).onsubmit = async e => {
    e.preventDefault(); const b = m.el.querySelector('.btn.primary'); busy(b, true);
    try { const r = await post('/me/blocks', formData(e.target)); m.close(); toast(r.appointments_in_period ? `Bloqueado. Atenção: ${r.appointments_in_period} compromisso(s) já marcado(s) nesse período.` : 'Horário bloqueado', { tone: 'success' }); done(); }
    catch (x) { toastError(x); busy(b, false); }
  };
}
function hoursForm(W, hours, done) {
  const rid = W.resources.filter(r => !r.archived_at)[0].id, own = hours.filter(h => h.resource_id === rid), base = own.length ? own : hours.filter(h => !h.resource_id);
  const first = wd => base.find(h => h.weekday === wd);
  const m = modal({ title: 'Meus horários de atendimento', body: `<form id="hf" class="stack" style="gap:6px">
    ${[1, 2, 3, 4, 5, 6, 0].map(d => { const h = first(d); return `<div class="row" style="gap:8px;align-items:center;flex-wrap:wrap"><label class="check" style="min-width:110px"><input type="checkbox" name="on${d}" ${h ? 'checked' : ''}> ${WD[d]}</label>
      <input class="input" type="time" name="s${d}" value="${h ? hm(h.start_min) : '08:00'}" style="width:auto" aria-label="Início ${WD[d]}"> até <input class="input" type="time" name="e${d}" value="${h ? (h.end_min === 1440 ? '23:59' : hm(h.end_min)) : '18:00'}" style="width:auto" aria-label="Fim ${WD[d]}"></div>`; }).join('')}
    <p class="hint">Vale para novos agendamentos na sua agenda. Para pausa no meio do dia, use "Bloquear horário".</p></form>`,
    actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="hf">Salvar</button>' });
  $('#hf', m.el).onsubmit = async e => {
    e.preventDefault(); const f = formData(e.target), b = m.el.querySelector('.btn.primary'); busy(b, true);
    const intervals = [0, 1, 2, 3, 4, 5, 6].filter(d => f['on' + d]).map(d => ({ weekday: d, start: f['s' + d], end: f['e' + d] }));
    try { await put('/me/hours', { resource_id: rid, intervals }); m.close(); toast('Horários salvos', { tone: 'success' }); done(); } catch (x) { toastError(x); busy(b, false); }
  };
}

/* ---------- Meus ganhos ---------- */
async function earnings(box, W) {
  let month = W.today.slice(0, 7);
  async function load() {
    box.innerHTML = skeleton(5);
    const from = month + '-01', to = addDays(new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7), 1)).toISOString().slice(0, 10), -1);
    let E; try { E = await get(`/me/earnings?from=${from}&to=${to}`); } catch (e) { box.innerHTML = errorBox(e); $('[data-retry]', box).onclick = load; return; }
    const s = E.summary;
    box.innerHTML = `<div class="toolbar" style="margin-bottom:12px;gap:8px;flex-wrap:wrap"><input class="input" type="month" id="mtM" value="${month}" style="width:auto" aria-label="Mês">
        <span class="grow"></span><button class="btn secondary sm" id="mtCsv">${icon('download')}Baixar extrato</button></div>
      ${tiles([['Prevista', brl(s.forecast_cents), 'agenda e recebimentos'], ['Apurada · aguardando aprovação', brl(s.accrued_cents)], ['Aprovada · a pagar', brl(s.approved_cents)], ['Paga', brl(s.paid_cents)]])}
      <section class="card" style="margin-bottom:14px"><div class="card-h">${icon('file-text')}<h3>Extrato do mês</h3></div>
        ${E.rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Data</th><th>Serviço</th><th class="r">Sua base</th><th>Taxa</th><th class="r">Valor</th><th>Situação</th><th></th></tr></thead><tbody>
          ${E.rows.map(r => `<tr><td class="sub">${br(r.ref_date)}</td><td>${r.kind === 'adjustment' ? `<b>Ajuste</b><span class="hint" style="display:block">${esc(r.reason || '')}</span>` : `${esc(r.service || '')}${r.share_bp && r.share_bp < 10000 ? `<span class="hint" style="display:block">sua parcela ${(r.share_bp / 100).toLocaleString('pt-BR')}%${r.role ? ' · ' + esc(r.role) : ''}</span>` : ''}`}</td>
            <td class="r num">${r.kind === 'adjustment' ? '—' : brl(r.base_cents)}</td><td class="sub">${esc(r.rate || '—')}</td><td class="r num"><b>${brl(r.amount_cents)}</b></td><td>${badge(...STATE[r.state])}</td>
            <td class="r"><button class="btn ghost sm" data-dispute="${r.id}">Contestar</button></td></tr>`).join('')}</tbody></table></div>` : '<p class="hint" style="margin:0">Nenhum lançamento neste mês.</p>'}</section>
      ${E.forecast.length ? `<section class="card" style="margin-bottom:14px"><div class="card-h">${icon('trending-up')}<h3>Previsto</h3><span class="hint">pela regra atual; muda se o atendimento mudar</span></div>
        ${E.forecast.map(f => `<div class="row" style="gap:10px;padding:8px 0;border-top:1px solid var(--border)"><span class="sub" style="min-width:86px">${br(f.date)}${f.time ? ' ' + f.time : ''}</span><span class="grow">${esc(f.description)}</span><b>${brl(f.amount_cents)}</b></div>`).join('')}</section>` : ''}
      ${E.closings.length ? `<section class="card" style="margin-bottom:14px"><div class="card-h">${icon('check-square')}<h3>Fechamentos</h3></div>
        ${E.closings.map(c => `<div class="row" style="gap:10px;padding:8px 0;border-top:1px solid var(--border);flex-wrap:wrap"><span class="grow">${c.period_from ? br(c.period_from) + ' a ' : 'até '}${br(c.period_to)}</span><b>${brl(c.total_cents)}</b>${c.status === 'paid' ? badge(`Pago em ${br(c.paid_on)}`, 'success') : badge('Fechado · a pagar', 'neutral')}</div>`).join('')}</section>` : ''}
      <section class="card"><div class="card-h">${icon('message-circle')}<h3>Minhas contestações</h3><button class="btn ghost sm" data-dispute="" style="margin-left:auto">Nova contestação</button></div>
        ${E.disputes.length ? E.disputes.map(d => `<div style="padding:8px 0;border-top:1px solid var(--border)"><span class="hint">${br(d.created_at)}</span> ${esc(d.message)}${d.answer ? `<div class="callout" style="margin-top:6px">${icon('check')}<span><b>Resposta:</b> ${esc(d.answer)}</span></div>` : `<span class="hint" style="display:block">Aguardando a proprietária</span>`}</div>`).join('') : '<p class="hint" style="margin:0">Se algo no extrato não bate, conteste: a proprietária recebe o aviso e o cálculo não muda até ela revisar.</p>'}</section>`;
    const mi = $('#mtM', box); mi.onchange = () => { if (mi.value) { month = mi.value; load(); } };
    $('#mtCsv', box).onclick = async e => { busy(e.currentTarget, true); try { await download(`/me/earnings/export?from=${from}&to=${to}`, 'meus-ganhos.csv'); } catch (x) { toastError(x); } busy(e.currentTarget, false); };
    $$('[data-dispute]', box).forEach(b => b.onclick = () => {
      const m = modal({ title: 'Contestar', size: 'sm', body: `<form id="df" class="stack"><p class="hint">Vai só para a proprietária. O cálculo não muda até ela revisar.</p><textarea class="input" name="message" rows="4" maxlength="1000" required placeholder="Explique o que não bate"></textarea></form>`,
        actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="df">Enviar</button>' });
      $('#df', m.el).onsubmit = async e => { e.preventDefault(); const k = m.el.querySelector('.btn.primary'); busy(k, true);
        try { await post('/me/disputes', { entry_id: b.dataset.dispute || null, message: formData(e.target).message }); m.close(); toast('Contestação enviada', { tone: 'success' }); load(); } catch (x) { toastError(x); busy(k, false); } };
    });
  }
  await load();
}
