// BOUT Consulting: central de consultoria. A mesma página atende a empresa (#/consultoria) e a equipe BOUT
// (#/consultoria-bout: agenda dos consultores, empresas atendidas e a central de cada empresa).
// Abas: visão geral, reuniões (agenda de consultoria separada da agenda da empresa, com ata), diagnóstico,
// planejamento e metas, planos de ação, entregas, mensagens, relatório e histórico.
import { get, post, put } from '../api.js';
import { $, $$, esc, icon, empty, errorBox, skeleton, drawer, modal, toast, toastError, busy, opts, badge, fmtDateFull, fmtDateTime, localToday, confirmDialog } from '../ui.js';

const brl = c => (c === null || c === undefined ? '—' : (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
function parseMoney(v) {
  let s = String(v ?? '').replace(/[R$\s]/g, '').trim(); if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.'); else if ((s.match(/\./g) || []).length > 1) s = s.replace(/\./g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return NaN; const [i, d = ''] = s.split('.'); return Number(i) * 100 + Number((d + '00').slice(0, 2));
}
const moneyVal = c => (c === null || c === undefined ? '' : (c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 }));
const numIn = v => { const s = String(v ?? '').trim(); if (!s) return null; const n = Number(s.replace(/\./g, '').replace(',', '.')); return Number.isFinite(n) ? n : NaN; };
const numOut = v => (v === null || v === undefined ? '' : String(v).replace('.', ','));
const numFmt = v => (v === null || v === undefined ? '—' : Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 2 }));
// Datas da consultoria ficam no horário de Brasília ("AAAA-MM-DDTHH:MM"); exibidas sem conversão de fuso
const dt = s => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)} às ${s.slice(11, 16)}` : '—');
const nl = s => `<p style="white-space:pre-wrap;margin:0">${esc(s || '—')}</p>`;
const MT = { requested: 'warning', scheduled: 'accent', done: 'success', no_show: 'destructive', canceled: 'neutral' };
const GT = { open: 'accent', achieved: 'success', missed: 'destructive', canceled: 'neutral' };
const AT = { todo: 'neutral', doing: 'accent', done: 'success', canceled: 'neutral' };
const ACT = { request: 'pediu a reunião', create: 'criou', schedule: 'agendou a reunião', reschedule: 'remarcou a reunião', cancel: 'cancelou', finish: 'registrou a reunião como realizada', no_show: 'registrou ausência na reunião', minutes: 'registrou a ata', update_minutes: 'atualizou a ata',
  update: 'atualizou', archive: 'arquivou', publish: 'publicou o diagnóstico', status: 'mudou a situação da ação', task: 'transformou a ação em tarefa', deliver: 'enviou a entrega', received: 'confirmou o recebimento da entrega', send: 'enviou uma mensagem',
  send_setup: 'enviou a configuração recomendada', apply: 'aplicou a configuração do app', revert: 'voltou à configuração anterior do app' };
const ENT = { meeting: 'reunião', diagnostic: 'diagnóstico', plan: 'planejamento', goal: 'meta', action: 'ação', deliverable: 'entrega', message: 'mensagem', setup: 'configuração do app' };
const changed = () => window.dispatchEvent(new CustomEvent('bout:data'));
const bar = p => `<div style="height:8px;border-radius:5px;background:var(--muted);overflow:hidden;flex:1"><i style="display:block;height:100%;width:${p}%;border-radius:5px;background:var(--foreground)"></i></div>`;
const progress = p => (p === null || p === undefined ? '<span class="hint">—</span>' : `<div style="display:flex;align-items:center;gap:8px;min-width:110px">${bar(p)}<span class="hint">${p}%</span></div>`);

// Relatório para imprimir ou salvar em PDF (documento à parte, como as propostas do CRM)
function printReport(R) {
  const w = window.open('', '_blank'); if (!w) return toastError(new Error('Permita pop-ups para imprimir'));
  const row = (l, v) => `<tr><td>${esc(l)}</td><td class="r">${v}</td></tr>`;
  w.document.write(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Relatório da consultoria · ${esc(R.company)}</title><style>body{font:14px/1.5 system-ui,sans-serif;color:#111;margin:32px}
    h1{font-size:22px;margin:0}h2{font-size:15px;margin:22px 0 8px}table{width:100%;border-collapse:collapse}td,th{padding:6px 8px;border-bottom:1px solid #ddd;text-align:left}td.r{text-align:right}.muted{color:#666}@media print{body{margin:0}}</style></head><body>
    <h1>Relatório da consultoria BOUT</h1><div class="muted">${esc(R.company)} · ${fmtDateFull(R.from)} a ${fmtDateFull(R.to)}</div>
    <h2>Resumo</h2><table>${row('Reuniões realizadas', R.meetings.done)}${row('Horas de consultoria', R.meetings.hours.toLocaleString('pt-BR'))}${row('Ausências', R.meetings.no_show)}${row('Entregas no período', R.deliverables)}
      ${row('Metas atingidas', `${R.goals.achieved} de ${R.goals.total}`)}${row('Metas atrasadas', R.goals.late)}${row('Ações concluídas', R.actions.completion_pct === null ? '—' : R.actions.completion_pct + '%')}${row('Ações atrasadas', R.actions.late)}</table>
    <h2>Reuniões realizadas</h2>${R.meetings.list.length ? `<table>${R.meetings.list.map(m => `<tr><td>${dt(m.starts_at)}</td><td>${esc(m.topic)}</td><td>${esc(m.mode_label)}</td></tr>`).join('')}</table>` : '<p class="muted">Nenhuma no período.</p>'}
    <h2>Metas</h2>${R.goals.list.length ? `<table>${R.goals.list.map(g => `<tr><td>${esc(g.title)}</td><td>${esc(g.area_label)}</td><td class="r">${g.progress_pct === null ? '—' : g.progress_pct + '%'}</td><td>${esc(g.late ? 'Atrasada' : g.status_label)}</td></tr>`).join('')}</table>` : '<p class="muted">Nenhuma meta cadastrada.</p>'}
    ${R.diagnostic ? `<h2>Último diagnóstico: ${esc(R.diagnostic.title)}</h2><table>${Object.entries(R.areas).filter(([k]) => R.diagnostic.scores[k] && R.diagnostic.scores[k].score !== null).map(([k, l]) => row(l, R.diagnostic.scores[k].score + '/10')).join('')}</table>` : ''}
    </body></html>`);
  w.document.close(); w.focus(); setTimeout(() => w.print(), 300);
}

/* ---------- equipe BOUT: agenda dos consultores e empresas atendidas ---------- */
async function boutOverview(root) {
  root.innerHTML = `<div class="ph"><div><h2>Consultoria BOUT</h2><p>Pedidos das empresas, agenda dos consultores e a central de consultoria de cada cliente.</p></div></div><div id="bo">${skeleton(6)}</div>`;
  let r; try { r = await get('/admin/consulting/overview'); } catch (e) { $('#bo', root).innerHTML = errorBox(e, false); return; }
  const go = (id, aba) => { location.hash = `#/consultoria-bout?empresa=${encodeURIComponent(id)}${aba ? '&aba=' + aba : ''}`; };
  $('#bo', root).innerHTML = `<div class="card" style="margin-bottom:16px"><div class="card-h">${icon('calendar')}<h3>Agenda dos consultores</h3><span class="hint">pedidos e próximas reuniões</span></div>
    ${r.agenda.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Quando</th><th>Empresa</th><th>Assunto</th><th class="hm">Formato</th><th class="hm">Consultor</th><th>Situação</th></tr></thead><tbody>
      ${r.agenda.map(m => `<tr class="click" tabindex="0" data-go="${m.company_id}"><td class="num">${m.starts_at ? dt(m.starts_at) : `<span class="hint">${esc(m.preferred || 'sem sugestão de data')}</span>`}</td><td>${esc(m.company)}</td><td>${esc(m.topic)}</td><td class="hm">${esc(m.mode_label)}</td><td class="hm">${esc(m.consultant || '—')}</td><td>${badge(m.late ? 'Registrar resultado' : m.status_label, m.late ? 'warning' : MT[m.status])}</td></tr>`).join('')}
    </tbody></table></div>` : empty('calendar', 'Nenhum pedido ou reunião agendada')}</div>
    <div class="card"><div class="card-h">${icon('building')}<h3>Empresas atendidas</h3><span class="hint">${r.companies.length}</span></div>
    ${r.companies.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Empresa</th><th class="hm">Plano</th><th>Incluídas no período</th><th>Pedidos</th><th>Mensagens</th><th class="hm">Próxima</th><th class="hm">Última realizada</th><th class="hm">Ações atrasadas</th></tr></thead><tbody>
      ${r.companies.map(c => `<tr class="click" tabindex="0" data-c="${c.id}"><td><b style="font-weight:550">${esc(c.name)}</b></td><td class="hm">${esc(c.plan)}</td><td class="num">${c.quota.n === null ? '<span class="hint">contrato</span>' : `${c.quota.used} de ${c.quota.n}${c.quota.per === 'week' ? ' na semana' : ' no mês'}`}</td>
        <td>${c.requested ? badge(c.requested, 'warning') : '<span class="hint">0</span>'}</td><td>${c.unread ? badge(`${c.unread} nova(s)`, 'accent') : '<span class="hint">—</span>'}</td><td class="hm num">${c.next ? dt(c.next) : '—'}</td><td class="hm num">${c.last_done ? dt(c.last_done) : '—'}</td><td class="hm">${c.actions_late ? badge(c.actions_late, 'destructive') : '<span class="hint">0</span>'}</td></tr>`).join('')}
    </tbody></table></div>` : empty('building', 'Nenhuma empresa com consultoria no plano')}</div>`;
  $$('[data-go]', root).forEach(el => { el.onclick = () => go(el.dataset.go, 'reunioes'); el.onkeydown = e => { if (e.key === 'Enter') go(el.dataset.go, 'reunioes'); }; });
  $$('[data-c]', root).forEach(el => { el.onclick = () => go(el.dataset.c); el.onkeydown = e => { if (e.key === 'Enter') go(el.dataset.c); }; });
}

export default async function render({ root, query, app, route }) {
  const BOUT = route.path === 'consultoria-bout', cid = query.get('empresa');
  if (BOUT && !cid) return boutOverview(root);
  const base = BOUT ? `/admin/consulting/c/${encodeURIComponent(cid)}` : '/consulting';
  const A = { get: p => get(base + p), post: (p, b) => post(base + p, b), put: (p, b) => put(base + p, b) };
  let S; try { S = await A.get('/setup'); } catch (e) { root.innerHTML = errorBox(e, false); return; }
  const TABS = [['inicio', 'Visão geral', 'layout-dashboard'], ['reunioes', 'Reuniões', 'calendar'], ['diagnostico', 'Diagnóstico', 'activity'], ['configuracao', 'Configuração do app', 'sliders'], ['planejamento', 'Planejamento e metas', 'target'], ['acoes', 'Planos de ação', 'check-square'],
    ['entregas', 'Entregas', 'inbox'], ['mensagens', 'Mensagens', 'mail'], ['relatorio', 'Relatório', 'bar-chart'], ['historico', 'Histórico', 'history']];
  const st = { tab: TABS.some(t => t[0] === query.get('aba')) ? query.get('aba') : 'inicio', from: localToday().slice(0, 8) + '01', to: localToday() };
  const userOpts = sel => opts([['', '—'], ...S.users.map(u => [u.id, u.name])], sel);
  root.innerHTML = `<div class="ph"><div>${BOUT ? `<a class="hint" href="#/consultoria-bout">‹ Consultoria BOUT</a>` : ''}<h2>${BOUT ? esc(S.company.name) : esc(app.label(route))}</h2>
      <p>${BOUT ? 'Central de consultoria desta empresa (você está como consultor BOUT).' : 'Sua consultoria com a BOUT: reuniões, diagnóstico, metas, planos de ação e entregas. Esta agenda é separada da agenda da empresa.'}</p></div>
    <div class="actions">${S.can.manage ? `<button class="btn primary" id="nM">${icon('plus')}${BOUT ? 'Agendar reunião' : 'Pedir reunião'}</button>` : ''}</div></div>
    <div class="seg fin-tabs" style="margin-bottom:18px;flex-wrap:wrap">${TABS.map(([k, t, ic]) => `<button data-tab="${k}">${icon(ic)}${t}${k === 'mensagens' && S.unread ? ` <span class="badge accent">${S.unread}</span>` : ''}${k === 'configuracao' && S.setups ? ` <span class="badge ${BOUT ? 'warning' : 'accent'}">${S.setups}</span>` : ''}</button>`).join('')}</div><div id="csB">${skeleton(6)}</div>`;
  const box = $('#csB', root);
  async function show() {
    $$('[data-tab]', root).forEach(b => b.classList.toggle('on', b.dataset.tab === st.tab));
    history.replaceState(null, '', BOUT ? `#/consultoria-bout?empresa=${encodeURIComponent(cid)}&aba=${st.tab}` : `#/consultoria?aba=${st.tab}`);
    box.innerHTML = skeleton(5);
    try { S = await A.get('/setup');
      const tb = $('[data-tab="configuracao"]', root), bd = tb && $('.badge', tb);
      if (bd && !S.setups) bd.remove(); else if (bd) bd.textContent = S.setups; else if (tb && S.setups) tb.insertAdjacentHTML('beforeend', ` <span class="badge ${BOUT ? 'warning' : 'accent'}">${S.setups}</span>`);
      await ({ inicio, reunioes, diagnostico, configuracao, planejamento, acoes, entregas, mensagens, relatorio, historico })[st.tab](); }
    catch (e) { box.innerHTML = errorBox(e); const r = $('[data-retry]', box); if (r) r.onclick = show; }
  }
  $$('[data-tab]', root).forEach(b => b.onclick = () => { st.tab = b.dataset.tab; show(); });
  const nM = $('#nM', root); if (nM) nM.onclick = () => newMeeting();
  const quotaLine = q => (q.n === null ? `${esc(q.plan || 'Plano')}: consultoria conforme contrato.` : `${esc(q.plan)}: ${esc(q.label.toLowerCase())}. ${q.per === 'week' ? 'Nesta semana' : 'Neste mês'}: ${q.used} de ${q.n} usada${q.n > 1 ? 's' : ''}.`);

  /* ----- visão geral ----- */
  async function inicio() {
    const [M, Ac, Dl] = await Promise.all([A.get('/meetings'), A.get('/actions'), A.get('/deliverables')]);
    const next = M.rows.find(m => m.status === 'scheduled' && m.starts_at >= S.now.slice(0, 10)), req = M.rows.filter(m => m.status === 'requested');
    const open = Ac.rows.filter(a => ['todo', 'doing'].includes(a.status)), late = open.filter(a => a.late), newD = Dl.rows.filter(d => !d.received_at);
    box.innerHTML = `<div class="callout accent" style="margin-bottom:14px">${icon('handshake')}<div>${quotaLine(S.quota)}${!BOUT && S.quota.n !== null && S.quota.left === 0 ? ' Para uma reunião extra, fale com o consultor em Mensagens. Nada é cobrado sem a sua confirmação.' : ''}</div></div>
      <div class="grid g3" style="margin-bottom:14px">
        <div class="card"><div class="card-h">${icon('calendar')}<h3>Próxima reunião</h3></div>${next ? `<p style="margin:0 0 6px"><b>${dt(next.starts_at)}</b> · ${esc(next.mode_label)}</p><p class="hint" style="margin:0 0 8px">${esc(next.topic)}${next.consultant ? ' · ' + esc(next.consultant) : ''}</p>
          ${next.meeting_url ? `<a class="btn secondary sm" href="${esc(next.meeting_url)}" target="_blank" rel="noopener">${icon('link')}Entrar na reunião</a>` : next.location ? `<p class="hint" style="margin:0">${icon('map-pin')} ${esc(next.location)}</p>` : ''}`
          : req.length ? `<p class="hint" style="margin:0">${req.length} pedido(s) aguardando o consultor marcar a data.</p>` : `<p class="hint" style="margin:0">Nenhuma reunião marcada.</p>`}</div>
        <div class="card"><div class="card-h">${icon('check-square')}<h3>Planos de ação</h3></div><p style="margin:0"><b class="num" style="font-size:22px">${open.length}</b> <span class="hint">em aberto</span>${late.length ? ` · <span class="dn">${late.length} atrasada(s)</span>` : ''}</p></div>
        <div class="card"><div class="card-h">${icon('inbox')}<h3>Entregas</h3></div><p style="margin:0"><b class="num" style="font-size:22px">${Dl.rows.length}</b> <span class="hint">entrega(s)</span>${newD.length ? ` · ${badge(`${newD.length} nova(s)`, 'accent')}` : ''}</p>${S.unread ? `<p class="hint" style="margin:8px 0 0">${badge(`${S.unread} mensagem(ns) nova(s)`, 'accent')}</p>` : ''}</div>
      </div>
      ${req.length ? `<div class="card"><div class="card-h">${icon('clock')}<h3>Pedidos aguardando agendamento</h3></div><div class="list">${req.map(m => `<a href="javascript:void 0" data-m="${m.id}"><span class="t1">${esc(m.topic)}</span><span class="hint">${esc(m.mode_label)}${m.preferred ? ' · ' + esc(m.preferred) : ''}</span>${badge('Solicitada', 'warning')}</a>`).join('')}</div></div>` : ''}`;
    $$('[data-m]', box).forEach(el => el.onclick = () => openMeeting(el.dataset.m));
  }

  /* ----- reuniões ----- */
  async function reunioes() {
    const r = await A.get('/meetings');
    box.innerHTML = `<p class="hint" style="margin:0 0 10px">${quotaLine(S.quota)}</p>${r.rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Quando</th><th>Assunto</th><th class="hm">Formato</th><th class="hm">Consultor</th><th>Situação</th><th class="hm">Ata</th></tr></thead><tbody>
      ${r.rows.map(m => `<tr class="click" tabindex="0" data-m="${m.id}"><td class="num">${m.starts_at ? dt(m.starts_at) : '<span class="hint">a definir</span>'}</td><td>${esc(m.topic)}</td><td class="hm">${esc(m.mode_label)}</td><td class="hm">${esc(m.consultant || '—')}</td>
        <td>${BOUT && m.status === 'scheduled' && m.starts_at < S.now ? badge('Registrar resultado', 'warning') : badge(m.status_label, MT[m.status])}</td><td class="hm">${m.minutes ? badge('Ata', 'success') : '<span class="hint">—</span>'}</td></tr>`).join('')}</tbody></table></div>`
      : empty('calendar', 'Nenhuma reunião ainda', BOUT ? 'Agende a primeira reunião com esta empresa.' : 'Peça sua primeira reunião com o consultor BOUT, online ou presencial.', S.can.manage ? `<button class="btn primary" id="nM2">${icon('plus')}${BOUT ? 'Agendar reunião' : 'Pedir reunião'}</button>` : '')}`;
    $$('[data-m]', box).forEach(el => { const go = () => openMeeting(el.dataset.m); el.onclick = go; el.onkeydown = e => { if (e.key === 'Enter') go(); }; });
    const n2 = $('#nM2', box); if (n2) n2.onclick = () => newMeeting();
  }
  const scheduleFields = (m = {}) => `
    <label class="field"><span>Data e hora (Brasília) *</span><input class="input" type="datetime-local" name="starts_at" value="${esc(m.starts_at || '')}"></label>
    <label class="field"><span>Duração (min)</span><input class="input" type="number" name="duration_min" min="15" max="480" step="15" value="${m.duration_min || 60}"></label>
    <label class="field full" data-on="online"><span>Link da reunião (Google Meet, Zoom, Teams…)</span><input class="input" name="meeting_url" maxlength="500" placeholder="https://" value="${esc(m.meeting_url || '')}"></label>
    <label class="field full" data-on="in_person"><span>Endereço *</span><input class="input" name="location" maxlength="300" value="${esc(m.location || '')}"></label>
    <label class="field full"><span>Consultor</span><select class="select" name="consultant_user_id">${opts(S.consultants.map(u => [u.id, u.name]), m.consultant_user_id)}</select></label>`;
  const modeToggle = f => { const sync = () => $$('[data-on]', f).forEach(el => { el.style.display = el.dataset.on === f.mode.value ? '' : 'none'; }); f.mode.onchange = sync; sync(); };
  const schedBody = f => ({ mode: f.mode.value, starts_at: f.starts_at.value, duration_min: Number(f.duration_min.value) || 60, meeting_url: f.mode.value === 'online' ? f.meeting_url.value : null, location: f.mode.value === 'in_person' ? f.location.value : null, consultant_user_id: f.consultant_user_id.value || null });
  function newMeeting() {
    const q = S.quota, full = !BOUT && q.n !== null && q.left === 0;
    const m = modal({ title: BOUT ? 'Agendar reunião' : 'Pedir reunião com o consultor', size: 'lg', body: `<form id="mF" class="form-grid" novalidate>
      ${BOUT ? (q.n !== null && q.left === 0 ? `<div class="callout warning full">${icon('alert-triangle')}<div>O plano desta empresa já usou ${q.used} de ${q.n} no período. Agendar mais uma não gera cobrança.</div></div>` : '') : `<p class="hint full" style="margin:0">${quotaLine(q)} O consultor confirma a data e envia o link ou o endereço.</p>`}
      ${full ? `<div class="callout warning full">${icon('alert-triangle')}<div>As consultorias incluídas no período já foram usadas. Fale com o consultor em Mensagens para combinar uma reunião extra.</div></div>` : ''}
      <label class="field"><span>Formato *</span><select class="select" name="mode">${opts(Object.entries(S.modes), 'online')}</select></label>
      <label class="field full"><span>Assunto *</span><input class="input" name="topic" maxlength="300" placeholder="Ex.: organizar o fluxo de caixa e metas do trimestre"></label>
      <label class="field full"><span>${BOUT ? 'Observações' : 'Datas e horários que funcionam para você'}</span><input class="input" name="preferred" maxlength="500" placeholder="${BOUT ? '' : 'Ex.: terça ou quinta à tarde'}"></label>
      ${BOUT ? scheduleFields({ consultant_user_id: S.consultants.length ? undefined : '' }) : ''}</form>`,
      actions: `<button class="btn secondary" data-close>Voltar</button><button class="btn primary" data-ok ${full ? 'disabled' : ''}>${BOUT ? 'Agendar' : 'Enviar pedido'}</button>` });
    const f = $('#mF', m.el); if (BOUT) modeToggle(f);
    $('[data-ok]', m.el).onclick = async ev => {
      const btn = ev.currentTarget, b = { mode: f.mode.value, topic: f.topic.value, preferred: f.preferred.value, ...(BOUT ? schedBody(f) : {}) };
      busy(btn, true);
      try { await A.post('/meetings', b); m.close(); toast(BOUT ? 'Reunião agendada' : 'Pedido enviado ao consultor'); changed(); st.tab = 'reunioes'; show(); } catch (x) { toastError(x); } finally { busy(btn, false); }
    };
  }
  async function openMeeting(id) {
    let m; try { m = await A.get('/meetings/' + id); } catch (x) { return toastError(x); }
    const open = ['requested', 'scheduled'].includes(m.status), past = m.status === 'scheduled' && m.starts_at && m.starts_at <= S.now;
    const d = drawer({ title: m.topic, body: `<div class="stack">
      <div class="row" style="gap:6px;flex-wrap:wrap">${badge(m.status_label, MT[m.status])}<span class="hint">${esc(m.mode_label)}</span></div>
      <div class="grid g2"><div><p class="hint" style="margin:0 0 2px">Quando</p><b>${m.starts_at ? dt(m.starts_at) : 'A definir pelo consultor'}</b>${m.duration_min ? `<span class="hint"> · ${m.duration_min} min</span>` : ''}</div>
        <div><p class="hint" style="margin:0 0 2px">Consultor</p><b>${esc(m.consultant || '—')}</b></div></div>
      ${m.preferred ? `<div><p class="hint" style="margin:0 0 2px">Sugestão de datas</p>${nl(m.preferred)}</div>` : ''}
      ${m.meeting_url && m.status === 'scheduled' ? `<a class="btn secondary" href="${esc(m.meeting_url)}" target="_blank" rel="noopener">${icon('link')}Entrar na reunião</a>` : ''}
      ${m.status === 'scheduled' && m.mode === 'online' && !m.meeting_url ? '<p class="hint">O consultor ainda vai enviar o link da reunião.</p>' : ''}
      ${m.location ? `<div><p class="hint" style="margin:0 0 2px">Endereço</p>${nl(m.location)}</div>` : ''}
      ${m.status === 'canceled' ? `<div class="callout">${icon('info')}<div>Cancelada em ${fmtDateTime(m.canceled_at)}${m.cancel_reason ? ': ' + esc(m.cancel_reason) : ''}</div></div>` : ''}
      ${m.status === 'done' ? `<div><p class="hint" style="margin:0 0 4px"><b>Ata da reunião</b>${m.minutes_at ? ` · ${fmtDateTime(m.minutes_at)}` : ''}</p>${m.minutes ? nl(m.minutes) : '<p class="hint" style="margin:0">O consultor ainda vai registrar a ata.</p>'}</div>` : ''}
      <p class="hint" style="margin:0">Pedida por ${esc(m.requested_by_name || '—')} em ${fmtDateTime(m.created_at)}</p></div>`,
      footer: `${open && S.can.manage ? `<button class="btn secondary" id="mCx">Cancelar reunião</button>` : ''}<span class="grow"></span>
        ${BOUT && open ? `<button class="btn ${past ? 'secondary' : 'primary'}" id="mSc">${m.status === 'scheduled' ? 'Remarcar' : 'Agendar'}</button>` : ''}
        ${BOUT && past ? '<button class="btn primary" id="mFi">Registrar resultado</button>' : ''}
        ${BOUT && m.status === 'done' ? `<button class="btn primary" id="mMn">${m.minutes ? 'Editar ata' : 'Registrar ata'}</button>` : ''}
        ${!BOUT || !(open || m.status === 'done') ? '<button class="btn secondary" data-close>Fechar</button>' : ''}` });
    const done = msg => { d.close(); toast(msg); changed(); show(); };
    const cx = $('#mCx', d.el); if (cx) cx.onclick = () => {
      const k = modal({ title: 'Cancelar reunião', size: 'sm', body: '<label class="field"><span>Motivo (opcional)</span><input class="input" id="rs" maxlength="300"></label>', actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn primary" data-ok>Cancelar reunião</button>' });
      $('[data-ok]', k.el).onclick = async () => { try { await A.post(`/meetings/${m.id}/cancel`, { reason: $('#rs', k.el).value }); k.close(); done('Reunião cancelada'); } catch (x) { toastError(x); } };
    };
    const sc = $('#mSc', d.el); if (sc) sc.onclick = () => {
      const k = modal({ title: m.status === 'scheduled' ? 'Remarcar reunião' : 'Agendar reunião', size: 'lg', body: `<form id="sF" class="form-grid" novalidate><label class="field"><span>Formato</span><select class="select" name="mode">${opts(Object.entries(S.modes), m.mode)}</select></label>${scheduleFields(m)}</form>`,
        actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn primary" data-ok>Salvar</button>' });
      const f = $('#sF', k.el); modeToggle(f);
      $('[data-ok]', k.el).onclick = async ev => { const btn = ev.currentTarget; busy(btn, true); try { await A.put(`/meetings/${m.id}/schedule`, schedBody(f)); k.close(); done('Reunião agendada'); } catch (x) { toastError(x); } finally { busy(btn, false); } };
    };
    const fi = $('#mFi', d.el); if (fi) fi.onclick = () => {
      const k = modal({ title: 'Resultado da reunião', size: 'lg', body: `<form id="rF" class="form-grid" novalidate><label class="field"><span>Resultado</span><select class="select" name="status">${opts([['done', 'Realizada'], ['no_show', 'A empresa não compareceu']], 'done')}</select></label>
        <label class="field full"><span>Ata (pauta, decisões, próximos passos)</span><textarea class="textarea" name="minutes" rows="10" maxlength="20000"></textarea></label></form>`,
        actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn primary" data-ok>Salvar</button>' });
      const f = $('#rF', k.el);
      $('[data-ok]', k.el).onclick = async ev => { const btn = ev.currentTarget; busy(btn, true); try { await A.post(`/meetings/${m.id}/finish`, { status: f.status.value, minutes: f.minutes.value }); k.close(); done('Resultado registrado'); } catch (x) { toastError(x); } finally { busy(btn, false); } };
    };
    const mn = $('#mMn', d.el); if (mn) mn.onclick = () => {
      const k = modal({ title: 'Ata da reunião', size: 'lg', body: `<label class="field"><span>Ata *</span><textarea class="textarea" id="mt" rows="12" maxlength="20000">${esc(m.minutes || '')}</textarea></label>`,
        actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn primary" data-ok>Salvar ata</button>' });
      $('[data-ok]', k.el).onclick = async ev => { const btn = ev.currentTarget; busy(btn, true); try { await A.put(`/meetings/${m.id}/minutes`, { minutes: $('#mt', k.el).value }); k.close(); done('Ata salva'); } catch (x) { toastError(x); } finally { busy(btn, false); } };
    };
  }

  /* ----- diagnóstico ----- */
  async function diagnostico() {
    const r = await A.get('/diagnostics');
    const card = g => `<div class="card" style="margin-bottom:14px"><div class="card-h">${icon('activity')}<h3>${esc(g.title)}</h3>${g.status === 'published' ? badge(`Publicado em ${fmtDateFull(g.published_at)}`, 'success') : badge('Rascunho (a empresa ainda não vê)', 'warning')}
        ${BOUT ? `<span class="grow"></span>${g.status === 'draft' ? `<button class="btn secondary sm" data-ed="${g.id}">Editar</button><button class="btn primary sm" data-pub="${g.id}">Publicar</button>` : ''}<button class="btn secondary sm" data-ar="${g.id}" aria-label="Arquivar">${icon('archive')}</button>` : ''}</div>
      ${Object.keys(g.scores).length ? `<div class="grid g2" style="margin-bottom:12px">${Object.entries(S.areas).filter(([k]) => g.scores[k]).map(([k, l]) => { const s = g.scores[k]; return `<div><div class="row" style="justify-content:space-between"><b style="font-weight:550">${esc(l)}</b><span class="num">${s.score === null ? '—' : s.score + '/10'}</span></div>
        ${s.score === null ? '' : `<div style="display:flex;margin-top:4px">${bar(s.score * 10)}</div>`}${s.note ? `<p class="hint" style="margin:4px 0 0">${esc(s.note)}</p>` : ''}</div>`; }).join('')}</div>` : ''}
      ${g.summary ? `<div style="margin-bottom:12px"><p class="hint" style="margin:0 0 4px"><b>Resumo</b></p>${nl(g.summary)}</div>` : ''}
      <div class="grid g2">${[['Forças', g.strengths], ['Fraquezas', g.weaknesses], ['Oportunidades', g.opportunities], ['Ameaças', g.threats]].map(([l, v]) => `<div class="card" style="padding:12px"><p class="hint" style="margin:0 0 4px"><b>${l}</b></p>${nl(v)}</div>`).join('')}</div>
      ${g.recommendations ? `<div style="margin-top:12px"><p class="hint" style="margin:0 0 4px"><b>Recomendações</b></p>${nl(g.recommendations)}</div>` : ''}
      <p class="hint" style="margin:10px 0 0">Por ${esc(g.author || '—')}</p></div>`;
    box.innerHTML = `${BOUT ? `<div class="toolbar"><span class="grow"></span><button class="btn primary" id="nD">${icon('plus')}Novo diagnóstico</button></div>` : ''}
      ${r.rows.length ? r.rows.map(card).join('') : empty('activity', 'Nenhum diagnóstico ainda', BOUT ? 'Avalie cada área da empresa, aponte forças, fraquezas, oportunidades e ameaças e publique.' : 'O consultor BOUT faz o diagnóstico da sua empresa e publica aqui.')}`;
    const nD = $('#nD', box); if (nD) nD.onclick = () => diagForm();
    $$('[data-ed]', box).forEach(b => b.onclick = () => diagForm(r.rows.find(x => x.id === b.dataset.ed)));
    $$('[data-pub]', box).forEach(b => b.onclick = async () => { if (!await confirmDialog({ title: 'Publicar diagnóstico', message: 'A empresa passa a ver o diagnóstico. Depois de publicado ele não muda.', confirm: 'Publicar' })) return; try { await A.post(`/diagnostics/${b.dataset.pub}/publish`, {}); toast('Diagnóstico publicado'); show(); } catch (x) { toastError(x); } });
    $$('[data-ar]', box).forEach(b => b.onclick = async () => { if (!await confirmDialog({ title: 'Arquivar diagnóstico', message: 'Sai da lista. Fica guardado no histórico.', confirm: 'Arquivar' })) return; try { await A.put(`/diagnostics/${b.dataset.ar}`, { archive: true }); show(); } catch (x) { toastError(x); } });
  }
  function diagForm(g = { title: `Diagnóstico ${new Date().toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })}`, scores: {} }) {
    const d = drawer({ title: g.id ? 'Editar diagnóstico' : 'Novo diagnóstico', body: `<form id="dF" class="form-grid" novalidate>
      <label class="field full"><span>Título *</span><input class="input" name="title" maxlength="120" value="${esc(g.title)}"></label>
      <p class="hint full" style="margin:0">Nota de 0 a 10 para cada área avaliada (deixe em branco o que não foi avaliado).</p>
      ${Object.entries(S.areas).map(([k, l]) => `<label class="field"><span>${esc(l)}</span><select class="select" data-sc="${k}">${opts([['', '—'], ...Array.from({ length: 11 }, (_, i) => [i, String(i)])], g.scores[k] ? g.scores[k].score : '')}</select></label>
        <label class="field"><span>Comentário</span><input class="input" data-nt="${k}" maxlength="1000" value="${esc(g.scores[k] ? g.scores[k].note || '' : '')}"></label>`).join('')}
      <label class="field full"><span>Resumo</span><textarea class="textarea" name="summary" rows="4" maxlength="8000">${esc(g.summary || '')}</textarea></label>
      <label class="field"><span>Forças</span><textarea class="textarea" name="strengths" rows="4" maxlength="4000">${esc(g.strengths || '')}</textarea></label>
      <label class="field"><span>Fraquezas</span><textarea class="textarea" name="weaknesses" rows="4" maxlength="4000">${esc(g.weaknesses || '')}</textarea></label>
      <label class="field"><span>Oportunidades</span><textarea class="textarea" name="opportunities" rows="4" maxlength="4000">${esc(g.opportunities || '')}</textarea></label>
      <label class="field"><span>Ameaças</span><textarea class="textarea" name="threats" rows="4" maxlength="4000">${esc(g.threats || '')}</textarea></label>
      <label class="field full"><span>Recomendações</span><textarea class="textarea" name="recommendations" rows="5" maxlength="8000">${esc(g.recommendations || '')}</textarea></label></form>`,
      footer: '<span class="grow"></span><button class="btn primary" id="dSv">Salvar rascunho</button>' });
    const f = $('#dF', d.el);
    $('#dSv', d.el).onclick = async ev => {
      const btn = ev.currentTarget, scores = {};
      for (const k of Object.keys(S.areas)) { const sc = $(`[data-sc="${k}"]`, f).value, nt = $(`[data-nt="${k}"]`, f).value.trim(); if (sc !== '' || nt) scores[k] = { score: sc === '' ? null : Number(sc), note: nt || null }; }
      const b = { title: f.title.value, scores, summary: f.summary.value, strengths: f.strengths.value, weaknesses: f.weaknesses.value, opportunities: f.opportunities.value, threats: f.threats.value, recommendations: f.recommendations.value };
      busy(btn, true); try { g.id ? await A.put('/diagnostics/' + g.id, b) : await A.post('/diagnostics', b); d.close(); toast('Diagnóstico salvo como rascunho'); show(); } catch (x) { toastError(x); } finally { busy(btn, false); }
    };
  }

  /* ----- configuração do app recomendada pela consultoria ----- */
  // O consultor marca os módulos que a empresa deve usar (e como aparecem no menu) e envia. Aplicar ativa o recomendado
  // e desativa o resto, sem apagar dados e sem mudar o plano. Tudo continua podendo ser ativado ou desativado em Módulos.
  const SB = { draft: 'warning', sent: 'accent', applied: 'success' };
  const names = L => L.map(m => esc(m.name)).join(', ');
  async function configuracao() {
    const r = await A.get('/setups'), cat = r.catalog;
    const nm = k => { const m = cat.find(x => x.key === k); return m ? m.name : k; };
    const card = s => {
      const p = s.preview, changes = p.enable.length + p.disable.length;
      return `<div class="card" style="margin-bottom:14px"><div class="card-h">${icon('sliders')}<h3>${esc(s.title)}</h3>${badge(s.status === 'draft' ? 'Rascunho (a empresa ainda não vê)' : s.status_label, SB[s.status])}
        <span class="grow"></span>${BOUT && s.status !== 'applied' ? `<button class="btn secondary sm" data-sed="${s.id}">Editar</button>` : ''}${BOUT && s.status === 'draft' ? `<button class="btn secondary sm" data-ssn="${s.id}">Enviar à empresa</button>` : ''}
        ${BOUT ? `<button class="btn secondary sm" data-sar="${s.id}" aria-label="Arquivar">${icon('archive')}</button>` : ''}</div>
        ${s.diagnostic ? `<p class="hint" style="margin:0 0 8px">Com base no diagnóstico: <b>${esc(s.diagnostic)}</b></p>` : ''}
        ${s.note ? `<div style="margin-bottom:10px">${nl(s.note)}</div>` : ''}
        <p class="hint" style="margin:0 0 6px"><b>Módulos recomendados (${s.modules.length})</b></p>
        <div class="chips" style="margin-bottom:10px">${s.modules.length ? s.modules.map(k => badge(s.labels[k] ? `${s.labels[k]} (${nm(k)})` : nm(k), 'accent')).join('') : '<span class="hint">Só o núcleo do app</span>'}</div>
        ${Object.keys(s.labels).filter(k => !s.modules.includes(k)).length ? `<p class="hint" style="margin:0 0 10px">Nomes no menu: ${Object.entries(s.labels).filter(([k]) => !s.modules.includes(k)).map(([k, v]) => `${esc(nm(k))} → <b>${esc(v)}</b>`).join(' · ')}</p>` : ''}
        <div class="callout" style="margin-bottom:10px">${icon('info')}<div>${changes ? `Ao aplicar: ${p.enable.length ? `<b>ativa</b> ${names(p.enable)}` : ''}${p.enable.length && p.disable.length ? '; ' : ''}${p.disable.length ? `<b>desativa</b> ${names(p.disable)} (os dados ficam guardados)` : ''}.` : 'A configuração atual já está igual a esta recomendação.'}
          ${p.dependencies.length ? ` Entram junto por dependência: ${names(p.dependencies)}.` : ''}${p.out_of_plan.length ? ` <b>Fora do plano atual</b>: ${names(p.out_of_plan)}. Esses não são ativados e nada é cobrado; a troca de plano é feita à parte, com confirmação.` : ''}</div></div>
        <div class="row" style="gap:8px;flex-wrap:wrap;align-items:center"><span class="hint grow">${s.status === 'applied' ? `Aplicada em ${fmtDateTime(s.applied_at)}${s.applied_by_name ? ' por ' + esc(s.applied_by_name) : ''}` : s.reverted_at ? `Desfeita em ${fmtDateTime(s.reverted_at)}` : s.sent_at ? `Enviada em ${fmtDateTime(s.sent_at)}` : `Por ${esc(s.author || '—')}`}</span>
          ${s.can_revert && r.can.apply ? `<button class="btn secondary sm" data-srv="${s.id}">${icon('rotate-ccw')}Voltar à configuração anterior</button>` : ''}
          ${r.can.apply && (s.status !== 'draft' || BOUT) && changes ? `<button class="btn primary sm" data-sap="${s.id}">${s.status === 'applied' ? 'Aplicar de novo' : 'Aplicar configuração'}</button>` : ''}</div></div>`;
    };
    box.innerHTML = `<div class="callout accent" style="margin-bottom:14px">${icon('sliders')}<div>${BOUT ? 'Monte a configuração do app desta empresa conforme o diagnóstico: marque os módulos que ela deve usar e, se quiser, como eles aparecem no menu. Aplique você mesmo ou envie para a empresa aplicar (ela vê a recomendação na página Módulos).' : 'Aqui chegam as configurações do app recomendadas pela consultoria BOUT.'} Aplicar ativa os módulos recomendados e desativa os outros. <b>Nenhum dado é apagado</b>, o plano e a mensalidade não mudam, e qualquer módulo pode ser ativado ou desativado depois em <a href="#/modulos" style="color:var(--primary-text);font-weight:600">Módulos</a>.</div></div>
      ${BOUT ? `<div class="toolbar"><span class="grow"></span><button class="btn primary" id="nSt">${icon('plus')}Nova configuração</button></div>` : ''}
      ${r.rows.length ? r.rows.map(card).join('') : empty('sliders', 'Nenhuma configuração recomendada ainda', BOUT ? 'Depois do diagnóstico, marque os módulos que esta empresa deve usar.' : 'Depois do diagnóstico, o consultor BOUT recomenda aqui quais módulos usar.')}`;
    const nSt = $('#nSt', box); if (nSt) nSt.onclick = () => setupForm(r);
    $$('[data-sed]', box).forEach(b => b.onclick = () => setupForm(r, r.rows.find(x => x.id === b.dataset.sed)));
    $$('[data-ssn]', box).forEach(b => b.onclick = async () => { if (!await confirmDialog({ title: 'Enviar à empresa', message: 'A empresa passa a ver esta recomendação na página Módulos (dono ou administrador) e pode aplicá-la.', confirm: 'Enviar' })) return; try { await A.post(`/setups/${b.dataset.ssn}/send`, {}); toast('Recomendação enviada'); show(); } catch (x) { toastError(x); } });
    $$('[data-sar]', box).forEach(b => b.onclick = async () => { if (!await confirmDialog({ title: 'Arquivar configuração', message: 'Sai da lista. Os módulos da empresa não mudam.', confirm: 'Arquivar' })) return; try { await A.put(`/setups/${b.dataset.sar}`, { archive: true }); show(); } catch (x) { toastError(x); } });
    $$('[data-sap]', box).forEach(b => b.onclick = async () => {
      const s = r.rows.find(x => x.id === b.dataset.sap), p = s.preview;
      const msg = `${p.enable.length ? `<b>Ativa:</b> ${names(p.enable)}<br>` : ''}${p.disable.length ? `<b>Desativa:</b> ${names(p.disable)}<br>` : ''}${p.out_of_plan.length ? `<b>Fora do plano (não ativa):</b> ${names(p.out_of_plan)}<br>` : ''}<br>Os dados dos módulos desativados ficam guardados. Dá para voltar à configuração anterior aqui ou mudar qualquer módulo em Módulos.`;
      if (!await confirmDialog({ title: 'Aplicar configuração?', message: msg, confirm: 'Aplicar' })) return;
      busy(b, true);
      try { await A.post(`/setups/${s.id}/apply`, {}); toast('Configuração aplicada', { tone: 'success' }); changed(); if (!BOUT) await app.refresh(false); show(); } catch (x) { toastError(x); } finally { busy(b, false); }
    });
    $$('[data-srv]', box).forEach(b => b.onclick = async () => {
      if (!await confirmDialog({ title: 'Voltar à configuração anterior?', message: 'Os módulos e nomes do menu voltam a ficar como estavam antes de aplicar esta recomendação (mudanças feitas depois em Módulos também voltam). Nenhum dado é apagado.', confirm: 'Voltar' })) return;
      busy(b, true);
      try { await A.post(`/setups/${b.dataset.srv}/revert`, {}); toast('Configuração anterior restaurada', { tone: 'success' }); changed(); if (!BOUT) await app.refresh(false); show(); } catch (x) { toastError(x); } finally { busy(b, false); }
    });
  }
  function setupForm(r, s) {
    const cat = r.catalog, chosen = new Set(s ? s.modules : cat.filter(m => m.active && !m.always_on).map(m => m.key)), labels = s ? s.labels : Object.fromEntries(cat.filter(m => m.label).map(m => [m.key, m.label]));
    const cats = [...new Set(cat.map(m => m.category))];
    const line = m => `<div class="row" style="gap:10px;align-items:center;padding:6px 0;border-bottom:1px solid var(--border)">
      ${m.always_on ? `<span class="grow">${esc(m.name)} <span class="hint">· sempre ativo</span></span>` : `<label class="check grow"><input type="checkbox" data-mk="${m.key}" ${chosen.has(m.key) || m.keep ? 'checked' : ''} ${m.keep ? 'disabled' : ''}> ${esc(m.name)}${m.keep ? ' <span class="hint">· sempre fica (consultoria)</span>' : !m.in_plan ? ` <span class="hint">· fora do plano${m.min_plan ? ' (' + esc(m.min_plan) + ')' : ''}</span>` : ''}</label>`}
      <input class="input" style="max-width:190px" data-lb="${m.key}" maxlength="40" placeholder="Nome no menu" value="${esc(labels[m.key] || '')}" aria-label="Nome no menu para ${esc(m.name)}"></div>`;
    const d = drawer({ title: s ? 'Editar configuração' : 'Nova configuração do app', body: `<form id="stF" class="form-grid" novalidate>
      <label class="field full"><span>Título *</span><input class="input" name="title" maxlength="120" value="${esc(s ? s.title : 'Configuração recomendada')}"></label>
      <label class="field full"><span>Diagnóstico de referência</span><select class="select" name="diagnostic_id">${opts([['', '—'], ...r.diagnostics.map(g => [g.id, g.title])], s ? s.diagnostic_id : (r.diagnostics[0] || {}).id)}</select></label>
      <label class="field full"><span>Por que esta configuração (a empresa vê)</span><textarea class="textarea" name="note" rows="3" maxlength="4000">${esc(s ? s.note || '' : '')}</textarea></label>
      <p class="hint full" style="margin:0">Marque os módulos que a empresa deve usar. Os desmarcados serão desativados ao aplicar (dados guardados). “Nome no menu” é opcional, ex.: “Pacientes” em vez de “Clientes”.</p>
      <div class="full">${cats.map(c => `<p class="hint" style="margin:12px 0 2px"><b>${esc(c)}</b></p>${cat.filter(m => m.category === c).map(line).join('')}`).join('')}</div></form>`,
      footer: '<span class="grow"></span><button class="btn primary" id="stSv">Salvar rascunho</button>' });
    const f = $('#stF', d.el);
    $('#stSv', d.el).onclick = async ev => {
      const btn = ev.currentTarget, lb = {};
      $$('[data-lb]', f).forEach(i => { if (i.value.trim()) lb[i.dataset.lb] = i.value.trim(); });
      const b = { title: f.title.value, diagnostic_id: f.diagnostic_id.value || null, note: f.note.value, modules: $$('[data-mk]', f).filter(i => i.checked && !i.disabled).map(i => i.dataset.mk), labels: lb };
      busy(btn, true); try { s ? await A.put('/setups/' + s.id, b) : await A.post('/setups', b); d.close(); toast(s && s.status === 'sent' ? 'Configuração atualizada' : 'Configuração salva como rascunho'); show(); } catch (x) { toastError(x); } finally { busy(btn, false); }
    };
  }

  /* ----- planejamento estratégico e metas ----- */
  async function planejamento() {
    const [P, G] = await Promise.all([A.get('/plans'), A.get('/goals')]);
    box.innerHTML = `<div class="toolbar"><b>Planejamento estratégico</b><span class="grow"></span>${S.can.manage ? `<button class="btn secondary" id="nPl">${icon('plus')}Novo planejamento</button>` : ''}</div>
      ${P.rows.length ? P.rows.map(p => `<div class="card" style="margin-bottom:12px"><div class="card-h">${icon('target')}<h3>${esc(p.title)}</h3><span class="hint">${fmtDateFull(p.period_start)} a ${fmtDateFull(p.period_end)}</span>${S.can.manage ? `<span class="grow"></span><button class="btn secondary sm" data-pl="${p.id}">Editar</button>` : ''}</div>
        <div class="grid g3">${[['Missão', p.mission], ['Visão', p.vision], ['Valores', p.values_text]].map(([l, v]) => `<div><p class="hint" style="margin:0 0 4px"><b>${l}</b></p>${nl(v)}</div>`).join('')}</div>
        ${p.priorities ? `<div style="margin-top:12px"><p class="hint" style="margin:0 0 4px"><b>Prioridades</b></p>${nl(p.priorities)}</div>` : ''}</div>`).join('')
      : `<div style="margin-bottom:12px">${empty('target', 'Nenhum planejamento', 'Defina missão, visão, valores e as prioridades do período junto com o consultor.')}</div>`}
      <div class="toolbar" style="margin-top:18px"><b>Metas</b><span class="grow"></span>${S.can.manage ? `<button class="btn primary" id="nG">${icon('plus')}Nova meta</button>` : ''}</div>
      ${G.rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Meta</th><th class="hm">Área</th><th>Atual / meta</th><th>Progresso</th><th class="hm">Prazo</th><th>Situação</th></tr></thead><tbody>
        ${G.rows.map(g => `<tr class="${S.can.manage ? 'click' : ''}" tabindex="0" data-g="${g.id}"><td><b style="font-weight:550">${esc(g.title)}</b>${g.indicator ? `<div class="hint">${esc(g.indicator)}</div>` : ''}${g.owner ? `<div class="hint">${esc(g.owner)}</div>` : ''}</td><td class="hm">${esc(g.area_label)}</td>
          <td class="num">${numFmt(g.current)} / ${numFmt(g.target)}</td><td>${progress(g.progress_pct)}</td><td class="hm ${g.late ? 'dn' : ''}">${g.due_date ? fmtDateFull(g.due_date) : '—'}</td><td>${badge(g.late ? 'Atrasada' : g.status_label, g.late ? 'destructive' : GT[g.status])}</td></tr>`).join('')}</tbody></table></div>`
      : empty('target', 'Nenhuma meta', 'Cadastre metas com indicador, valor inicial, valor atual e prazo para acompanhar o progresso.')}`;
    const nPl = $('#nPl', box); if (nPl) nPl.onclick = () => planForm();
    $$('[data-pl]', box).forEach(b => b.onclick = () => planForm(P.rows.find(x => x.id === b.dataset.pl)));
    const nG = $('#nG', box); if (nG) nG.onclick = () => goalForm(null, P.rows);
    if (S.can.manage) $$('[data-g]', box).forEach(el => { const go = () => goalForm(G.rows.find(x => x.id === el.dataset.g), P.rows); el.onclick = go; el.onkeydown = e => { if (e.key === 'Enter') go(); }; });
  }
  function planForm(p = {}) {
    const y = localToday().slice(0, 4);
    const d = drawer({ title: p.id ? 'Editar planejamento' : 'Novo planejamento', body: `<form id="pF" class="form-grid" novalidate>
      <label class="field full"><span>Título *</span><input class="input" name="title" maxlength="120" value="${esc(p.title || `Planejamento ${y}`)}"></label>
      <label class="field"><span>Início *</span><input class="input" type="date" name="period_start" value="${esc(p.period_start || y + '-01-01')}"></label>
      <label class="field"><span>Fim *</span><input class="input" type="date" name="period_end" value="${esc(p.period_end || y + '-12-31')}"></label>
      <label class="field full"><span>Missão</span><textarea class="textarea" name="mission" rows="3" maxlength="2000">${esc(p.mission || '')}</textarea></label>
      <label class="field full"><span>Visão</span><textarea class="textarea" name="vision" rows="3" maxlength="2000">${esc(p.vision || '')}</textarea></label>
      <label class="field full"><span>Valores</span><textarea class="textarea" name="values_text" rows="3" maxlength="2000">${esc(p.values_text || '')}</textarea></label>
      <label class="field full"><span>Prioridades do período</span><textarea class="textarea" name="priorities" rows="6" maxlength="6000">${esc(p.priorities || '')}</textarea></label></form>`,
      footer: `${p.id ? `<button class="btn secondary" id="pAr">${icon('archive')}Arquivar</button>` : ''}<span class="grow"></span><button class="btn primary" id="pSv">Salvar</button>` });
    const f = $('#pF', d.el);
    $('#pSv', d.el).onclick = async ev => {
      const btn = ev.currentTarget, b = { title: f.title.value, period_start: f.period_start.value, period_end: f.period_end.value, mission: f.mission.value, vision: f.vision.value, values_text: f.values_text.value, priorities: f.priorities.value };
      busy(btn, true); try { p.id ? await A.put('/plans/' + p.id, b) : await A.post('/plans', b); d.close(); toast('Planejamento salvo'); show(); } catch (x) { toastError(x); } finally { busy(btn, false); }
    };
    const ar = $('#pAr', d.el); if (ar) ar.onclick = async () => { if (!await confirmDialog({ title: 'Arquivar planejamento', message: 'Sai da lista. Fica guardado no histórico.', confirm: 'Arquivar' })) return; try { await A.put('/plans/' + p.id, { archive: true }); d.close(); show(); } catch (x) { toastError(x); } };
  }
  function goalForm(g, plans) {
    g = g || { area: 'management', status: 'open' };
    const d = drawer({ title: g.id ? 'Editar meta' : 'Nova meta', body: `<form id="gF" class="form-grid" novalidate>
      <label class="field full"><span>Meta *</span><input class="input" name="title" maxlength="160" value="${esc(g.title || '')}" placeholder="Ex.: aumentar o faturamento mensal"></label>
      <label class="field"><span>Área</span><select class="select" name="area">${opts(Object.entries(S.areas), g.area)}</select></label>
      <label class="field"><span>Planejamento</span><select class="select" name="plan_id">${opts([['', '—'], ...plans.map(p => [p.id, p.title])], g.plan_id)}</select></label>
      <label class="field full"><span>Indicador</span><input class="input" name="indicator" maxlength="120" value="${esc(g.indicator || '')}" placeholder="Ex.: faturamento mensal (R$)"></label>
      <label class="field"><span>Valor inicial</span><input class="input" name="baseline" inputmode="decimal" value="${esc(numOut(g.baseline))}"></label>
      <label class="field"><span>Valor da meta</span><input class="input" name="target" inputmode="decimal" value="${esc(numOut(g.target))}"></label>
      <label class="field"><span>Valor atual</span><input class="input" name="current" inputmode="decimal" value="${esc(numOut(g.current))}"></label>
      <label class="field"><span>Prazo</span><input class="input" type="date" name="due_date" value="${esc(g.due_date || '')}"></label>
      <label class="field"><span>Responsável</span><select class="select" name="owner_user_id">${userOpts(g.owner_user_id)}</select></label>
      <label class="field"><span>Situação</span><select class="select" name="status">${opts(Object.entries(S.goal_statuses), g.status)}</select></label></form>`,
      footer: `${g.id ? `<button class="btn secondary" id="gAr">${icon('archive')}Arquivar</button>` : ''}<span class="grow"></span><button class="btn primary" id="gSv">Salvar</button>` });
    const f = $('#gF', d.el);
    $('#gSv', d.el).onclick = async ev => {
      const btn = ev.currentTarget, b = { title: f.title.value, area: f.area.value, plan_id: f.plan_id.value || null, indicator: f.indicator.value, baseline: numIn(f.baseline.value), target: numIn(f.target.value), current: numIn(f.current.value), due_date: f.due_date.value || null, owner_user_id: f.owner_user_id.value || null, status: f.status.value };
      if ([b.baseline, b.target, b.current].some(Number.isNaN)) return toastError(new Error('Use só números nos valores (ex.: 50000 ou 12,5)'));
      busy(btn, true); try { g.id ? await A.put('/goals/' + g.id, b) : await A.post('/goals', b); d.close(); toast('Meta salva'); show(); } catch (x) { toastError(x); } finally { busy(btn, false); }
    };
    const ar = $('#gAr', d.el); if (ar) ar.onclick = async () => { if (!await confirmDialog({ title: 'Arquivar meta', message: 'Sai da lista. Fica guardada no histórico.', confirm: 'Arquivar' })) return; try { await A.put('/goals/' + g.id, { archive: true }); d.close(); show(); } catch (x) { toastError(x); } };
  }

  /* ----- planos de ação ----- */
  async function acoes() {
    const [R, G, M] = await Promise.all([A.get('/actions'), A.get('/goals'), A.get('/meetings')]);
    box.innerHTML = `<div class="toolbar"><span class="hint">O quê, por quê, como, quem, quando e quanto. ${S.can.tasks ? 'Cada ação pode virar uma tarefa da equipe.' : ''}</span><span class="grow"></span>${S.can.manage ? `<button class="btn primary" id="nA">${icon('plus')}Nova ação</button>` : ''}</div>
      ${R.rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Ação</th><th class="hm">Responsável</th><th>Prazo</th><th class="hm">Custo</th><th>Situação</th><th></th></tr></thead><tbody>
        ${R.rows.map(a => `<tr><td class="${S.can.manage ? 'click' : ''}" data-a="${a.id}" tabindex="0"><b style="font-weight:550">${esc(a.title)}</b>${a.goal ? `<div class="hint">Meta: ${esc(a.goal)}</div>` : ''}${a.task_id ? `<div class="hint">${icon('check-square')} tarefa ${a.task_status === 'done' ? 'concluída' : 'criada'}</div>` : ''}</td>
          <td class="hm">${esc(a.owner || '—')}</td><td class="${a.late ? 'dn' : ''}">${a.due_date ? fmtDateFull(a.due_date) : '—'}</td><td class="hm num">${brl(a.cost_cents)}</td>
          <td>${S.can.manage ? `<select class="select" data-st="${a.id}" aria-label="Situação">${opts(Object.entries(S.action_statuses), a.status)}</select>` : badge(a.status_label, AT[a.status])}${a.late ? ` ${badge('Atrasada', 'destructive')}` : ''}</td>
          <td>${S.can.tasks && !a.task_id && ['todo', 'doing'].includes(a.status) ? `<button class="btn secondary sm" data-tk="${a.id}">Virar tarefa</button>` : ''}</td></tr>`).join('')}</tbody></table></div>`
      : empty('check-square', 'Nenhuma ação', 'Transforme as decisões das reuniões em ações com responsável e prazo.')}`;
    const nA = $('#nA', box); if (nA) nA.onclick = () => actionForm(null, G.rows, M.rows);
    if (S.can.manage) $$('[data-a]', box).forEach(el => { const go = () => actionForm(R.rows.find(x => x.id === el.dataset.a), G.rows, M.rows); el.onclick = go; el.onkeydown = e => { if (e.key === 'Enter') go(); }; });
    $$('[data-st]', box).forEach(s => s.onchange = async () => { try { await A.put('/actions/' + s.dataset.st, { status: s.value }); toast('Situação atualizada'); changed(); show(); } catch (x) { toastError(x); show(); } });
    $$('[data-tk]', box).forEach(b => b.onclick = async ev => { const btn = ev.currentTarget; busy(btn, true); try { await post(`/consulting/actions/${b.dataset.tk}/task`, {}); toast('Tarefa criada em Tarefas'); changed(); show(); } catch (x) { toastError(x); } finally { busy(btn, false); } });
  }
  function actionForm(a, goals, meetings) {
    a = a || {};
    const d = drawer({ title: a.id ? 'Editar ação' : 'Nova ação', body: `<form id="aF" class="form-grid" novalidate>
      <label class="field full"><span>O quê *</span><input class="input" name="title" maxlength="200" value="${esc(a.title || '')}"></label>
      <label class="field full"><span>Por quê</span><textarea class="textarea" name="why" rows="2" maxlength="2000">${esc(a.why || '')}</textarea></label>
      <label class="field full"><span>Como</span><textarea class="textarea" name="how" rows="3" maxlength="4000">${esc(a.how || '')}</textarea></label>
      <label class="field"><span>Quem</span><select class="select" name="owner_user_id">${userOpts(a.owner_user_id)}</select></label>
      <label class="field"><span>Quando (prazo)</span><input class="input" type="date" name="due_date" value="${esc(a.due_date || '')}"></label>
      <label class="field"><span>Quanto (custo)</span><input class="input" name="cost" inputmode="decimal" placeholder="R$ 0,00" value="${esc(moneyVal(a.cost_cents))}"></label>
      <label class="field"><span>Meta</span><select class="select" name="goal_id">${opts([['', '—'], ...goals.map(g => [g.id, g.title])], a.goal_id)}</select></label>
      <label class="field full"><span>Reunião de origem</span><select class="select" name="meeting_id">${opts([['', '—'], ...meetings.filter(m => m.status === 'done' || m.id === a.meeting_id).map(m => [m.id, `${m.starts_at ? dt(m.starts_at).slice(0, 10) + ' · ' : ''}${m.topic}`])], a.meeting_id)}</select></label></form>`,
      footer: `${a.id ? `<button class="btn secondary" id="aAr">${icon('archive')}Arquivar</button>` : ''}<span class="grow"></span><button class="btn primary" id="aSv">Salvar</button>` });
    const f = $('#aF', d.el);
    $('#aSv', d.el).onclick = async ev => {
      const btn = ev.currentTarget, cost = parseMoney(f.cost.value); if (Number.isNaN(cost)) return toastError(new Error('Custo inválido'));
      const b = { title: f.title.value, why: f.why.value, how: f.how.value, owner_user_id: f.owner_user_id.value || null, due_date: f.due_date.value || null, cost_cents: cost, goal_id: f.goal_id.value || null, meeting_id: f.meeting_id.value || null };
      busy(btn, true); try { a.id ? await A.put('/actions/' + a.id, b) : await A.post('/actions', b); d.close(); toast('Ação salva'); changed(); show(); } catch (x) { toastError(x); } finally { busy(btn, false); }
    };
    const ar = $('#aAr', d.el); if (ar) ar.onclick = async () => { if (!await confirmDialog({ title: 'Arquivar ação', message: 'Sai da lista. Fica guardada no histórico.', confirm: 'Arquivar' })) return; try { await A.put('/actions/' + a.id, { archive: true }); d.close(); changed(); show(); } catch (x) { toastError(x); } };
  }

  /* ----- entregas ----- */
  async function entregas() {
    const [R, M] = await Promise.all([A.get('/deliverables'), A.get('/meetings')]);
    box.innerHTML = `${BOUT ? `<div class="toolbar"><span class="grow"></span><button class="btn primary" id="nE">${icon('plus')}Nova entrega</button></div>` : ''}
      ${R.rows.length ? `<div class="list">${R.rows.map(e => `<a href="javascript:void 0" data-e="${e.id}"><span class="t1"><b style="font-weight:550">${esc(e.title)}</b> <span class="hint">· ${esc(e.kind_label)} · ${fmtDateFull(e.created_at.slice(0, 10))}${e.delivered_by_name ? ' · ' + esc(e.delivered_by_name) : ''}</span></span>${e.received_at ? badge('Recebida', 'success') : badge('Nova', 'accent')}</a>`).join('')}</div>`
      : empty('inbox', 'Nenhuma entrega ainda', BOUT ? 'Envie relatórios, planos e materiais para a empresa.' : 'Relatórios, planos e materiais do consultor aparecem aqui.')}`;
    const nE = $('#nE', box); if (nE) nE.onclick = () => delivForm(null, M.rows);
    $$('[data-e]', box).forEach(el => el.onclick = () => openDeliv(R.rows.find(x => x.id === el.dataset.e), M.rows));
  }
  function openDeliv(e, meetings) {
    const d = drawer({ title: e.title, body: `<div class="stack"><div class="row" style="gap:6px;flex-wrap:wrap">${badge(e.kind_label, 'neutral')}${e.received_at ? badge(`Recebida por ${e.received_by_name || '—'} em ${fmtDateTime(e.received_at)}`, 'success') : badge('Ainda não confirmada', 'warning')}</div>
      ${e.meeting ? `<p class="hint" style="margin:0">Reunião: ${esc(e.meeting)}</p>` : ''}
      ${e.url ? `<a class="btn secondary" href="${esc(e.url)}" target="_blank" rel="noopener">${icon('link')}Abrir arquivo</a>` : ''}
      ${e.description ? nl(e.description) : ''}<p class="hint" style="margin:0">Enviada por ${esc(e.delivered_by_name || '—')} em ${fmtDateTime(e.created_at)}</p></div>`,
      footer: `${BOUT ? `<button class="btn secondary" id="eAr">${icon('archive')}Arquivar</button><span class="grow"></span><button class="btn primary" id="eEd">Editar</button>` : `<span class="grow"></span>${e.received_at ? '<button class="btn secondary" data-close>Fechar</button>' : '<button class="btn primary" id="eOk">Confirmar recebimento</button>'}`}` });
    const ok = $('#eOk', d.el); if (ok) ok.onclick = async ev => { const btn = ev.currentTarget; busy(btn, true); try { await post(`/consulting/deliverables/${e.id}/received`, {}); d.close(); toast('Recebimento confirmado'); changed(); show(); } catch (x) { toastError(x); } finally { busy(btn, false); } };
    const ed = $('#eEd', d.el); if (ed) ed.onclick = () => { d.close(); delivForm(e, meetings); };
    const ar = $('#eAr', d.el); if (ar) ar.onclick = async () => { if (!await confirmDialog({ title: 'Arquivar entrega', message: 'Sai da lista da empresa. Fica guardada no histórico.', confirm: 'Arquivar' })) return; try { await A.put('/deliverables/' + e.id, { archive: true }); d.close(); show(); } catch (x) { toastError(x); } };
  }
  function delivForm(e, meetings) {
    e = e || { kind: 'report' };
    const d = drawer({ title: e.id ? 'Editar entrega' : 'Nova entrega', body: `<form id="eF" class="form-grid" novalidate>
      <label class="field full"><span>Título *</span><input class="input" name="title" maxlength="160" value="${esc(e.title || '')}"></label>
      <label class="field"><span>Tipo</span><select class="select" name="kind">${opts(Object.entries(S.kinds), e.kind)}</select></label>
      <label class="field"><span>Reunião</span><select class="select" name="meeting_id">${opts([['', '—'], ...meetings.filter(m => m.status === 'done' || m.id === e.meeting_id).map(m => [m.id, m.topic])], e.meeting_id)}</select></label>
      <label class="field full"><span>Link do arquivo (Google Drive, Dropbox…)</span><input class="input" name="url" maxlength="500" placeholder="https://" value="${esc(e.url || '')}"></label>
      <label class="field full"><span>Conteúdo</span><textarea class="textarea" name="description" rows="12" maxlength="20000">${esc(e.description || '')}</textarea></label>
      <p class="hint full" style="margin:0">Informe o link do arquivo, escreva o conteúdo ou os dois.</p></form>`,
      footer: '<span class="grow"></span><button class="btn primary" id="eSv">Enviar para a empresa</button>' });
    const f = $('#eF', d.el);
    $('#eSv', d.el).onclick = async ev => {
      const btn = ev.currentTarget, b = { title: f.title.value, kind: f.kind.value, meeting_id: f.meeting_id.value || null, url: f.url.value, description: f.description.value };
      busy(btn, true); try { e.id ? await A.put('/deliverables/' + e.id, b) : await A.post('/deliverables', b); d.close(); toast('Entrega salva'); show(); } catch (x) { toastError(x); } finally { busy(btn, false); }
    };
  }

  /* ----- mensagens ----- */
  async function mensagens() {
    const r = await A.get('/messages'); S.unread = 0; const tb = $('[data-tab="mensagens"] .badge', root); if (tb) tb.remove(); changed();
    const mine = m => (BOUT ? m.from_bout : !m.from_bout);
    box.innerHTML = `<div class="card"><div class="stack" id="thr" style="max-height:56vh;overflow:auto;gap:10px">${r.rows.length ? r.rows.map(m => `<div style="display:flex;justify-content:${mine(m) ? 'flex-end' : 'flex-start'}">
        <div style="max-width:78%;padding:10px 12px;border-radius:12px;border:1px solid var(--border);background:${mine(m) ? 'var(--accent-soft)' : 'var(--muted)'}"><div class="hint" style="margin-bottom:4px">${esc(m.author || '—')}${m.from_bout ? ' · Consultor BOUT' : ''} · ${fmtDateTime(m.created_at)}</div>${nl(m.body)}</div></div>`).join('')
      : empty('mail', 'Nenhuma mensagem', BOUT ? 'Escreva para a empresa.' : 'Tire dúvidas e combine próximos passos com os consultores BOUT.')}</div>
      ${S.can.manage ? `<div class="row" style="gap:8px;margin-top:12px;align-items:flex-end"><label class="field grow" style="margin:0"><textarea class="textarea" id="msg" aria-label="Mensagem" rows="3" maxlength="4000" placeholder="Escreva sua mensagem"></textarea></label><button class="btn primary" id="snd">Enviar</button></div>` : ''}</div>`;
    const t = $('#thr', box); t.scrollTop = t.scrollHeight;
    const sd = $('#snd', box); if (sd) sd.onclick = async ev => { const btn = ev.currentTarget, body = $('#msg', box).value; if (!body.trim()) return; busy(btn, true); try { await A.post('/messages', { body }); await mensagens(); } catch (x) { toastError(x); } finally { busy(btn, false); } };
  }

  /* ----- relatório ----- */
  async function relatorio() {
    const R = await A.get(`/report?from=${st.from}&to=${st.to}`), K = (l, v) => `<div class="card kpi"><div class="l">${l}</div><div class="v num" style="font-size:20px">${v}</div></div>`;
    box.innerHTML = `<div class="toolbar"><label class="field" style="margin:0"><span>De</span><input class="input" type="date" id="rF" value="${R.from}"></label><label class="field" style="margin:0"><span>Até</span><input class="input" type="date" id="rT" value="${R.to}"></label>
        <button class="btn secondary" id="rGo">Atualizar</button><span class="grow"></span><button class="btn secondary" id="rPr">${icon('file-text')}Imprimir</button></div>
      <h3 style="margin:8px 0 2px">Relatório da consultoria · ${esc(R.company)}</h3><p class="hint" style="margin:0 0 12px">${fmtDateFull(R.from)} a ${fmtDateFull(R.to)} · ${quotaLine(R.quota)}</p>
      <div class="grid g4" style="margin-bottom:14px">${K('Reuniões realizadas', R.meetings.done)}${K('Horas de consultoria', R.meetings.hours.toLocaleString('pt-BR'))}${K('Ausências', R.meetings.no_show)}${K('Entregas no período', R.deliverables)}
        ${K('Metas atingidas', `${R.goals.achieved} de ${R.goals.total}`)}${K('Metas atrasadas', R.goals.late)}${K('Ações concluídas', R.actions.completion_pct === null ? '—' : R.actions.completion_pct + '%')}${K('Ações atrasadas', R.actions.late)}</div>
      <div class="grid g2"><div class="card"><div class="card-h">${icon('calendar')}<h3>Reuniões realizadas</h3></div>${R.meetings.list.length ? `<div class="list">${R.meetings.list.map(m => `<div><span class="t1">${esc(m.topic)}</span><span class="hint">${dt(m.starts_at)} · ${esc(m.mode_label)}</span>${m.has_minutes ? badge('Ata', 'success') : ''}</div>`).join('')}</div>` : '<p class="hint" style="margin:0">Nenhuma no período.</p>'}</div>
        <div class="card"><div class="card-h">${icon('target')}<h3>Metas</h3></div>${R.goals.list.length ? `<div class="list">${R.goals.list.map(g => `<div><span class="t1">${esc(g.title)}</span>${progress(g.progress_pct)}${badge(g.late ? 'Atrasada' : g.status_label, g.late ? 'destructive' : 'neutral')}</div>`).join('')}</div>` : '<p class="hint" style="margin:0">Nenhuma meta cadastrada.</p>'}</div></div>
      ${R.diagnostic ? `<div class="card" style="margin-top:14px"><div class="card-h">${icon('activity')}<h3>Último diagnóstico: ${esc(R.diagnostic.title)}</h3><span class="hint">${fmtDateFull(R.diagnostic.published_at.slice(0, 10))}</span></div><div class="grid g4">${Object.entries(R.areas).filter(([k]) => R.diagnostic.scores[k] && R.diagnostic.scores[k].score !== null).map(([k, l]) => K(esc(l), R.diagnostic.scores[k].score + '/10')).join('')}</div></div>` : ''}`;
    $('#rGo', box).onclick = () => { st.from = $('#rF', box).value || st.from; st.to = $('#rT', box).value || st.to; relatorio().catch(toastError); };
    $('#rPr', box).onclick = () => printReport(R);
  }

  /* ----- histórico ----- */
  async function historico() {
    const r = await A.get('/history');
    box.innerHTML = r.rows.length ? `<div class="card"><div class="list">${r.rows.map(h => `<div><span class="t1"><b style="font-weight:550">${esc(h.user || '—')}</b>${h.bout ? ' <span class="hint">(BOUT)</span>' : ''} ${esc(ACT[h.action] || h.action)}${['create', 'update', 'archive', 'cancel'].includes(h.action) ? ' ' + esc(ENT[h.entity] || '') : ''}${h.title ? `: <span class="hint">${esc(h.title)}</span>` : ''}</span><span class="hint">${fmtDateTime(h.created_at)}</span></div>`).join('')}</div></div>`
      : empty('history', 'Nada registrado ainda');
  }

  if (!BOUT && query.get('novo') === '1' && S.can.manage) newMeeting();
  show();
}
