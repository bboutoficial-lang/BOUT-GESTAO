// BOUT Marketing: calendário editorial (roteiro, legenda, aprovação), campanhas (investimento e resultados reais),
// planejamento estratégico, métricas do Instagram conectado, relatórios (CPL, CAC, LTV, ROI, ROAS, CTR, conversão) e integrações.
import { get, post, put } from '../api.js';
import { $, $$, esc, icon, empty, errorBox, skeleton, drawer, modal, toast, toastError, busy, opts, badge, fmtDateFull, fmtDateTime, localToday, confirmDialog } from '../ui.js';

const brl = c => (c === null || c === undefined ? '—' : (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
function parseMoney(v) {
  let s = String(v ?? '').replace(/[R$\s]/g, '').trim(); if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.'); else if ((s.match(/\./g) || []).length > 1) s = s.replace(/\./g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return NaN; const [i, d = ''] = s.split('.'); return Number(i) * 100 + Number((d + '00').slice(0, 2));
}
const moneyVal = c => (c === null || c === undefined ? '' : (c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 }));
const intOrNull = v => { const s = String(v ?? '').replace(/\./g, '').trim(); if (!s) return null; const n = Number(s); return Number.isInteger(n) && n >= 0 ? n : NaN; };
const num = v => (v === null || v === undefined ? '—' : v.toLocaleString('pt-BR'));
const pct = v => (v === null || v === undefined ? '—' : `${v.toLocaleString('pt-BR')}%`);
const roas = v => (v === null || v === undefined ? '—' : `${v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}x`);
const PT = { idea: 'neutral', draft: 'neutral', review: 'warning', approved: 'success', scheduled: 'accent', published: 'success', canceled: 'neutral' };
const CT = { planned: 'neutral', active: 'success', paused: 'warning', finished: 'neutral', canceled: 'neutral' };
const COLS = ['idea', 'draft', 'review', 'approved', 'scheduled', 'published'];
const changed = () => window.dispatchEvent(new CustomEvent('bout:data'));
let SET = null;
async function setup(force) { if (!SET || force) SET = await get('/marketing/setup'); return SET; }
const monthStart = d => d.slice(0, 8) + '01';
const monthEnd = d => { const [y, m] = d.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
const addMonths = (d, n) => { const [y, m] = d.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 10); };

/* ---------- publicação ---------- */
export async function openPost(app, id, onDone, preset = {}) {
  const S = await setup(true); let p = { channel: 'instagram', format: 'post', status: 'idea', ...preset };
  if (id) { try { p = await get('/marketing/posts/' + id); } catch (x) { return toastError(x); } }
  const E = S.can.manage && p.status !== 'published', dis = E ? '' : 'disabled';
  const d = drawer({ title: id ? p.title : 'Nova publicação', body: `<div class="stack">
    ${id ? `<div class="row" style="gap:6px;flex-wrap:wrap">${badge(p.status_label, PT[p.status])}${p.approved_by_name ? `<span class="hint">aprovado por ${esc(p.approved_by_name)} em ${fmtDateTime(p.approved_at)}</span>` : ''}${p.published_url ? `<a class="hint" href="${esc(p.published_url)}" target="_blank" rel="noopener">ver publicação</a>` : ''}</div>` : ''}
    ${p.review_note && ['draft', 'idea'].includes(p.status) ? `<div class="callout"><b>Ajustes pedidos:</b> ${esc(p.review_note)}</div>` : ''}
    <form id="pF" class="form-grid" novalidate>
      <label class="field full"><span>Título *</span><input class="input" name="title" maxlength="160" value="${esc(p.title)}" placeholder="Ex.: 3 erros ao escolher um contador" ${dis}></label>
      <label class="field"><span>Canal</span><select class="select" name="channel" ${dis}>${opts(Object.entries(S.channels), p.channel)}</select></label>
      <label class="field"><span>Formato</span><select class="select" name="format" ${dis}>${opts(Object.entries(S.formats), p.format)}</select></label>
      <label class="field"><span>Data e hora</span><input class="input" type="datetime-local" name="planned_at" value="${esc(p.planned_at)}" ${dis}></label>
      <label class="field"><span>Responsável</span><select class="select" name="assignee_user_id" ${dis}>${opts([['', '—'], ...S.users.map(u => [u.id, u.name])], p.assignee_user_id)}</select></label>
      <label class="field full"><span>Campanha</span><select class="select" name="campaign_id" ${dis}>${opts([['', '—'], ...S.campaigns.filter(c => !c.archived_at || c.id === p.campaign_id).map(c => [c.id, c.name])], p.campaign_id)}</select></label>
      <label class="field full"><span>Roteiro</span><textarea class="textarea" name="script" maxlength="8000" rows="8" placeholder="Gancho, desenvolvimento, chamada para ação, cenas…" ${dis}>${esc(p.script)}</textarea></label>
      <label class="field full"><span>Legenda</span><textarea class="textarea" name="caption" maxlength="4000" rows="4" ${dis}>${esc(p.caption)}</textarea></label>
    </form>
    ${id && E && ['approved', 'scheduled'].includes(p.status) ? '<p class="hint">Se mudar título, roteiro ou legenda, a publicação volta para aprovação.</p>' : ''}</div>`,
    footer: `${id && S.can.manage ? `<button class="btn secondary" id="pArc">${icon('archive')}Arquivar</button>` : ''}<span class="grow"></span>${id ? statusButtons(S, p) : ''}${E ? '<button class="btn primary" id="pSv">Salvar</button>' : '<button class="btn secondary" data-close>Fechar</button>'}` });
  const f = $('#pF', d.el), done = () => { d.close(); changed(); onDone && onDone(); };
  const sv = $('#pSv', d.el);
  if (sv) sv.onclick = async ev => {
    const b = { title: f.title.value, channel: f.channel.value, format: f.format.value, planned_at: f.planned_at.value || null, assignee_user_id: f.assignee_user_id.value || null, campaign_id: f.campaign_id.value || null, script: f.script.value, caption: f.caption.value };
    busy(ev.currentTarget, true);
    try { const r = id ? await put('/marketing/posts/' + id, b) : await post('/marketing/posts', b); toast(r.back_to_review ? 'Salvo · voltou para aprovação' : 'Publicação salva'); done(); }
    catch (x) { toastError(x); } finally { busy(ev.currentTarget, false); }
  };
  const ar = $('#pArc', d.el); if (ar) ar.onclick = async () => { if (!await confirmDialog({ title: 'Arquivar publicação', message: 'Sai do calendário. Fica guardada no histórico.', confirm: 'Arquivar' })) return; try { await put('/marketing/posts/' + id, { archive: true }); done(); } catch (x) { toastError(x); } };
  $$('[data-to]', d.el).forEach(b => b.onclick = () => moveTo(p, b.dataset.to, done));
}
const LABEL = { draft: 'Escrever roteiro', review: 'Enviar para aprovação', approved: 'Aprovar', scheduled: 'Agendar', published: 'Marcar como publicado', idea: 'Voltar para ideia', canceled: 'Cancelar' };
function statusButtons(S, p) {
  return S.post_next[p.status].filter(to => (p.status === 'review' && ['approved', 'draft'].includes(to) ? S.can.approve : S.can.manage))
    .map(to => `<button class="btn ${['approved', 'published', 'review'].includes(to) ? 'primary' : 'secondary'}" data-to="${to}">${p.status === 'review' && to === 'draft' ? 'Pedir ajustes' : LABEL[to]}</button>`).join('');
}
async function moveTo(p, to, done) {
  if (p.status === 'review' && to === 'draft') {
    const m = modal({ title: 'Pedir ajustes', body: '<label class="field"><span>O que precisa mudar? *</span><textarea class="textarea" id="nt" maxlength="1000" rows="4"></textarea></label>', actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn primary" data-ok>Enviar</button>' });
    $('[data-ok]', m.el).onclick = async () => { try { await post(`/marketing/posts/${p.id}/status`, { status: 'draft', note: $('#nt', m.el).value }); m.close(); toast('Ajustes pedidos'); done(); } catch (x) { toastError(x); } };
    return;
  }
  if (to === 'published') {
    const m = modal({ title: 'Marcar como publicado', body: '<label class="field"><span>Link da publicação (opcional)</span><input class="input" id="url" maxlength="500" placeholder="https://"></label>', actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn primary" data-ok>Confirmar</button>' });
    $('[data-ok]', m.el).onclick = async () => { try { await post(`/marketing/posts/${p.id}/status`, { status: 'published', url: $('#url', m.el).value.trim() || null }); m.close(); toast('Publicado'); done(); } catch (x) { toastError(x); } };
    return;
  }
  if (to === 'canceled' && !await confirmDialog({ title: 'Cancelar publicação', message: `Cancelar "${p.title}"?`, confirm: 'Cancelar publicação', tone: 'destructive' })) return;
  try { await post(`/marketing/posts/${p.id}/status`, { status: to }); toast(LABEL[to]); done(); } catch (x) { toastError(x); }
}

/* ---------- campanha ---------- */
async function campaignForm(S, c, done) {
  const m = modal({ title: c ? c.name : 'Nova campanha', size: 'lg', body: `<form id="cF" class="form-grid" novalidate>
      <label class="field full"><span>Nome *</span><input class="input" name="name" maxlength="120" value="${esc(c ? c.name : '')}"></label>
      <label class="field"><span>Canal</span><select class="select" name="channel">${opts(Object.entries(S.channels), c ? c.channel : 'instagram')}</select></label>
      <label class="field"><span>Objetivo</span><select class="select" name="objective">${opts(Object.entries(S.objectives), c ? c.objective : 'leads')}</select></label>
      <label class="field"><span>Situação</span><select class="select" name="status">${opts(Object.entries(S.campaign_statuses), c ? c.status : 'planned')}</select></label>
      <label class="field"><span>Orçamento previsto (R$)</span><input class="input num" name="budget" inputmode="decimal" value="${esc(moneyVal(c && c.budget_cents))}"></label>
      <label class="field"><span>Início</span><input class="input" type="date" name="start_date" value="${esc(c && c.start_date)}"></label>
      <label class="field"><span>Fim</span><input class="input" type="date" name="end_date" value="${esc(c && c.end_date)}"></label>
      <label class="field full"><span>Planejamento</span><select class="select" name="plan_id">${opts([['', '—'], ...S.plans.map(p => [p.id, p.title])], c && c.plan_id)}</select></label>
      <label class="field full"><span>Observações</span><textarea class="textarea" name="notes" maxlength="2000">${esc(c && c.notes)}</textarea></label></form>`,
    actions: `${c ? `<button class="btn secondary" data-arc>${c.archived_at ? 'Restaurar' : 'Arquivar'}</button><span class="grow"></span>` : ''}<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Salvar</button>` });
  $('[data-ok]', m.el).onclick = async ev => {
    const f = $('#cF', m.el), bud = parseMoney(f.budget.value); if (Number.isNaN(bud)) return toast('Orçamento inválido', { tone: 'error' });
    const b = { name: f.name.value, channel: f.channel.value, objective: f.objective.value, status: f.status.value, budget_cents: bud, start_date: f.start_date.value || null, end_date: f.end_date.value || null, plan_id: f.plan_id.value || null, notes: f.notes.value };
    busy(ev.currentTarget, true); try { if (c) await put('/marketing/campaigns/' + c.id, b); else await post('/marketing/campaigns', b); toast('Campanha salva'); m.close(); changed(); done(); } catch (x) { toastError(x); } finally { busy(ev.currentTarget, false); }
  };
  const a = $('[data-arc]', m.el); if (a) a.onclick = async () => { try { await put('/marketing/campaigns/' + c.id, { archive: !c.archived_at }); m.close(); done(); } catch (x) { toastError(x); } };
}
const kpiGrid = m => `<div class="grid g4" style="margin-bottom:14px">${[['Investimento', brl(m.spend_cents)], ['Leads', num(m.leads)], ['CPL', brl(m.cpl_cents)], ['Vendas', num(m.sales)], ['CAC', brl(m.cac_cents)], ['Receita', brl(m.revenue_cents)], ['ROAS', roas(m.roas)], ['ROI', pct(m.roi_pct)], ['Conversão', pct(m.conversion_pct)], ['CTR', pct(m.ctr_pct)]]
  .map(([l, v]) => `<div class="card kpi"><div class="l">${l}</div><div class="v num" style="font-size:20px">${v}</div></div>`).join('')}</div>`;
export async function openCampaign(app, id, onDone) {
  const S = await setup(true); let c;
  try { c = await get('/marketing/campaigns/' + id); } catch (x) { return toastError(x); }
  const d = drawer({ title: c.name, body: `<div class="stack">
    <div class="row" style="gap:6px;flex-wrap:wrap">${badge(c.status_label, CT[c.status])}${badge(c.channel_label, 'neutral')}${badge(c.objective_label, 'neutral')}${c.start_date ? `<span class="hint">${fmtDateFull(c.start_date)}${c.end_date ? ' a ' + fmtDateFull(c.end_date) : ''}</span>` : ''}${c.budget_cents ? `<span class="hint">orçamento ${brl(c.budget_cents)}</span>` : ''}</div>
    ${kpiGrid(c.m)}
    <p class="hint">Leads: ${num(c.m.leads_informed)} informados + ${num(c.m.leads_crm)} do CRM. Vendas: ${num(c.m.sales_informed)} informadas + ${num(c.m.sales_crm)} ganhas no CRM. Sem dado registrado, o indicador fica vazio.</p>
    <section class="card"><div class="card-h"><h3>Investimento</h3>${S.can.spend ? `<button class="btn secondary sm" id="aSp">${icon('plus')}Lançar</button>` : ''}</div>
      <div class="list">${c.spend.map(s => `<div><span class="t1">${fmtDateFull(s.date)}${s.notes ? ` · ${esc(s.notes)}` : ''}<br><span class="hint">${esc(s.author || '')}${s.fin_entry_id ? ' · no financeiro' : ''}</span></span><b class="num">${brl(s.amount_cents)}</b>${S.can.spend && !s.fin_entry_id ? `<button class="icon-btn" data-xs="${s.id}" aria-label="Retirar">${icon('trash')}</button>` : ''}</div>`).join('') || '<p class="hint">Nenhum investimento lançado.</p>'}</div></section>
    <section class="card"><div class="card-h"><h3>Resultados informados</h3>${S.can.spend ? `<button class="btn secondary sm" id="aRs">${icon('plus')}Lançar</button>` : ''}</div>
      <div class="list">${c.results.map(r => `<div><span class="t1">${fmtDateFull(r.date)} · <span class="hint">fonte: ${esc(r.source)}</span><br><span class="hint">${[r.impressions !== null ? `${num(r.impressions)} impressões` : '', r.clicks !== null ? `${num(r.clicks)} cliques` : '', r.leads !== null ? `${num(r.leads)} leads` : '', r.sales !== null ? `${num(r.sales)} vendas` : '', r.revenue_cents !== null ? brl(r.revenue_cents) : ''].filter(Boolean).join(' · ')}</span></span>${S.can.spend ? `<button class="icon-btn" data-xr="${r.id}" aria-label="Retirar">${icon('trash')}</button>` : ''}</div>`).join('') || '<p class="hint">Nada lançado. Copie os números do relatório da plataforma de anúncios.</p>'}</div></section>
    ${c.deals ? `<section class="card"><div class="card-h"><h3>Negócios do CRM</h3></div><div class="list">${c.deals.map(x => `<a href="#/crm?id=${x.id}"><span class="t1">${esc(x.title)}</span>${badge(x.status === 'won' ? 'Ganho' : x.status === 'lost' ? 'Perdido' : 'Aberto', x.status === 'won' ? 'success' : 'neutral')}<b class="num">${brl(x.value_cents)}</b></a>`).join('') || '<p class="hint">Escolha esta campanha no campo "Campanha" ao criar negócios no CRM.</p>'}</div></section>` : ''}
    <section class="card"><div class="card-h"><h3>Publicações</h3></div><div class="list">${c.posts.map(p => `<div><span class="t1">${esc(p.title)}<br><span class="hint">${p.planned_at ? fmtDateTime(p.planned_at) : 'sem data'}</span></span>${badge(p.status_label, PT[p.status])}</div>`).join('') || '<p class="hint">Nenhuma publicação ligada.</p>'}</div></section></div>`,
    footer: `${S.can.manage ? '<button class="btn secondary" id="cEd">Editar campanha</button>' : ''}<span class="grow"></span><button class="btn secondary" data-close>Fechar</button>` });
  const reopen = () => { d.close(); changed(); onDone && onDone(); openCampaign(app, id, onDone); };
  const ed = $('#cEd', d.el); if (ed) ed.onclick = () => { d.close(); campaignForm(S, c, () => openCampaign(app, id, onDone)); };
  const sp = $('#aSp', d.el);
  if (sp) sp.onclick = () => {
    const m = modal({ title: 'Lançar investimento', body: `<form id="sF" class="form-grid" novalidate><label class="field"><span>Data</span><input class="input" type="date" name="date" value="${localToday()}" max="${localToday()}"></label>
      <label class="field"><span>Valor investido (R$) *</span><input class="input num" name="amount" inputmode="decimal"></label>
      <label class="field full"><span>Observação</span><input class="input" name="notes" maxlength="300" placeholder="Ex.: fatura do Meta Ads de novembro"></label>
      ${S.can.finance ? `<label class="field full"><span>Financeiro</span><select class="select" name="fin">${opts([['paid', 'Lançar despesa paga'], ['open', 'Lançar despesa a pagar'], ['', 'Não lançar (já está no financeiro)']], 'paid')}</select></label>${S.accounts.length ? `<label class="field full"><span>Conta</span><select class="select" name="account_id">${opts(S.accounts.map(a => [a.id, a.name]), '')}</select></label>` : ''}` : ''}</form>`,
      actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Lançar</button>' });
    $('[data-ok]', m.el).onclick = async ev => {
      const f = $('#sF', m.el), v = parseMoney(f.amount.value); if (!v || Number.isNaN(v)) return toast('Informe o valor', { tone: 'error' });
      const fin = f.fin ? f.fin.value : '';
      busy(ev.currentTarget, true); try { await post(`/marketing/campaigns/${id}/spend`, { date: f.date.value, amount_cents: v, notes: f.notes.value, finance: !!fin, paid: fin === 'paid', account_id: f.account_id ? f.account_id.value : null }); m.close(); reopen(); } catch (x) { toastError(x); } finally { busy(ev.currentTarget, false); }
    };
  };
  const rs = $('#aRs', d.el);
  if (rs) rs.onclick = () => {
    const m = modal({ title: 'Lançar resultados', body: `<form id="rF" class="form-grid" novalidate><label class="field"><span>Data</span><input class="input" type="date" name="date" value="${localToday()}" max="${localToday()}"></label>
      <label class="field"><span>Fonte do número *</span><input class="input" name="source" maxlength="120" placeholder="Ex.: Gerenciador de Anúncios do Meta"></label>
      <label class="field"><span>Impressões</span><input class="input num" name="impressions" inputmode="numeric"></label><label class="field"><span>Cliques</span><input class="input num" name="clicks" inputmode="numeric"></label>
      <label class="field"><span>Leads</span><input class="input num" name="leads" inputmode="numeric"></label><label class="field"><span>Vendas</span><input class="input num" name="sales" inputmode="numeric"></label>
      <label class="field"><span>Receita (R$)</span><input class="input num" name="revenue" inputmode="decimal"></label>
      <p class="hint full">Deixe em branco o que não souber. Leads e vendas registrados no CRM com esta campanha já entram sozinhos; não lance de novo aqui.</p></form>`,
      actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Lançar</button>' });
    $('[data-ok]', m.el).onclick = async ev => {
      const f = $('#rF', m.el), vals = { impressions: intOrNull(f.impressions.value), clicks: intOrNull(f.clicks.value), leads: intOrNull(f.leads.value), sales: intOrNull(f.sales.value), revenue_cents: parseMoney(f.revenue.value) };
      if (Object.values(vals).some(v => Number.isNaN(v))) return toast('Número inválido', { tone: 'error' });
      busy(ev.currentTarget, true); try { await post(`/marketing/campaigns/${id}/results`, { date: f.date.value, source: f.source.value, ...vals }); m.close(); reopen(); } catch (x) { toastError(x); } finally { busy(ev.currentTarget, false); }
    };
  };
  $$('[data-xs]', d.el).forEach(b => b.onclick = async () => { if (!await confirmDialog({ title: 'Retirar investimento', message: 'O lançamento deixa de contar nos indicadores.', confirm: 'Retirar', tone: 'destructive' })) return; try { await post(`/marketing/spend/${b.dataset.xs}/archive`); reopen(); } catch (x) { toastError(x); } });
  $$('[data-xr]', d.el).forEach(b => b.onclick = async () => { if (!await confirmDialog({ title: 'Retirar resultado', message: 'O lançamento deixa de contar nos indicadores.', confirm: 'Retirar', tone: 'destructive' })) return; try { await post(`/marketing/results/${b.dataset.xr}/archive`); reopen(); } catch (x) { toastError(x); } });
}

/* ---------- página ---------- */
export default async function render({ root, query, app, route }) {
  let S; try { S = await setup(true); } catch (e) { root.innerHTML = errorBox(e, false); return; }
  const TABS = [['calendario', 'Calendário', 'calendar'], ['ideias', 'Ideias com IA', 'sparkles'], ['campanhas', 'Campanhas', 'megaphone'], ['planejamento', 'Planejamento', 'target'], ['instagram', 'Instagram', 'instagram'], ['relatorios', 'Relatórios', 'bar-chart'], ['integracoes', 'Integrações', 'link']];
  const st = { tab: TABS.some(t => t[0] === query.get('aba')) ? query.get('aba') : 'calendario', view: 'board', month: monthStart(localToday()), from: monthStart(localToday()), to: localToday(), ideas: null, based: null, form: { focus: '', channel: '', format: '', count: '3' } };
  root.innerHTML = `<div class="ph"><div><h2>${esc(app.label(route))}</h2><p>Calendário editorial, campanhas, investimento e resultados com números reais.</p></div>
    <div class="actions">${S.can.manage ? `<button class="btn secondary" id="nC">${icon('plus')}Nova campanha</button><button class="btn primary" id="nP">${icon('plus')}Nova publicação</button>` : ''}</div></div>
    <div class="seg fin-tabs" style="margin-bottom:18px">${TABS.map(([k, t, ic]) => `<button data-tab="${k}">${icon(ic)}${t}</button>`).join('')}</div><div id="mkB">${skeleton(6)}</div>`;
  const box = $('#mkB', root);
  async function show() {
    $$('[data-tab]', root).forEach(b => b.classList.toggle('on', b.dataset.tab === st.tab));
    history.replaceState(null, '', `#/${route.path}?aba=${st.tab}`);
    try { S = await setup(true); await ({ calendario, ideias, campanhas, planejamento, instagram, relatorios, integracoes })[st.tab](); } catch (e) { box.innerHTML = errorBox(e); const r = $('[data-retry]', box); if (r) r.onclick = show; }
  }
  async function calendario() {
    const from = st.month, to = monthEnd(st.month), r = await get(`/marketing/posts?from=${from}&to=${to}`), now = new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 16);
    const late = p => p.planned_at && p.planned_at < now && !['published', 'canceled'].includes(p.status);
    const card = p => `<div class="crm-card" data-p="${p.id}" tabindex="0"><b>${esc(p.title)}</b><span class="hint">${esc(p.channel_label)} · ${esc(p.format_label)}${p.planned_at ? ' · ' + fmtDateTime(p.planned_at) : ' · sem data'}</span>${p.campaign ? `<span class="hint">${esc(p.campaign)}</span>` : ''}<div class="row" style="gap:4px;flex-wrap:wrap">${late(p) ? badge('Atrasada', 'destructive') : ''}${p.assignee ? `<span class="hint">${esc(p.assignee)}</span>` : ''}</div></div>`;
    const mL = new Date(st.month + 'T12:00:00').toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }), mLabel = mL.charAt(0).toUpperCase() + mL.slice(1);
    let body;
    if (!r.rows.length) body = empty('calendar', 'Nada planejado neste mês', 'Crie ideias, escreva roteiros e mande para aprovação.', S.can.manage ? `<button class="btn primary" id="nP2">${icon('plus')}Nova publicação</button>` : '');
    else if (st.view === 'board') body = `<div class="crm-board">${COLS.map(s => `<div class="crm-col"><header><b>${esc(S.post_statuses[s])}</b><span class="hint">${r.rows.filter(p => p.status === s).length}</span></header>${r.rows.filter(p => p.status === s).map(card).join('')}</div>`).join('')}</div>`;
    else {
      const [y, m] = st.month.split('-').map(Number), first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay(), days = new Date(Date.UTC(y, m, 0)).getUTCDate(), cells = [];
      for (let i = 0; i < first; i++) cells.push('<div></div>');
      for (let dd = 1; dd <= days; dd++) { const ds = `${st.month.slice(0, 8)}${String(dd).padStart(2, '0')}`, L = r.rows.filter(p => p.planned_at && p.planned_at.slice(0, 10) === ds);
        cells.push(`<div class="card" style="min-height:92px;padding:6px;${ds === localToday() ? 'box-shadow:inset 0 0 0 2px var(--primary)' : ''}"><div class="hint" style="font-weight:600">${dd}</div>${L.map(p => `<div data-p="${p.id}" style="cursor:pointer;font-size:12px;margin-top:3px;display:flex;gap:4px;align-items:center">${badge(p.status_label, late(p) ? 'destructive' : PT[p.status])}<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(p.title)}</span></div>`).join('')}</div>`); }
      const undated = r.rows.filter(p => !p.planned_at);
      body = `<div style="display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:6px">${['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'].map(w => `<div class="hint" style="text-align:center">${w}</div>`).join('')}${cells.join('')}</div>${undated.length ? `<p class="hint" style="margin-top:12px">Sem data: ${undated.map(p => `<a href="javascript:void 0" data-p="${p.id}">${esc(p.title)}</a>`).join(', ')}</p>` : ''}`;
    }
    box.innerHTML = `<div class="toolbar"><button class="btn secondary sm" id="mPrev" aria-label="Mês anterior">‹</button><b>${esc(mLabel)}</b><button class="btn secondary sm" id="mNext" aria-label="Próximo mês">›</button><span class="grow"></span>
      <div class="seg"><button data-v="board" class="${st.view === 'board' ? 'on' : ''}">Etapas</button><button data-v="month" class="${st.view === 'month' ? 'on' : ''}">Mês</button></div></div>${body}`;
    $('#mPrev', box).onclick = () => { st.month = addMonths(st.month, -1); calendario(); };
    $('#mNext', box).onclick = () => { st.month = addMonths(st.month, 1); calendario(); };
    $$('[data-v]', box).forEach(b => b.onclick = () => { st.view = b.dataset.v; calendario(); });
    $$('[data-p]', box).forEach(el => { const go = () => openPost(app, el.dataset.p, calendario); el.onclick = go; el.onkeydown = e => { if (e.key === 'Enter') go(); }; });
    const n2 = $('#nP2', box); if (n2) n2.onclick = () => openPost(app, null, calendario);
  }
  // Ideias e roteiros de vídeo criados pela BOUT IA a partir do CRM (o que vende, de onde vêm os clientes, por que se perde)
  async function ideias() {
    const F = st.form, blocked = !S.ai.ready ? 'A BOUT IA ainda não foi configurada neste servidor.' : !S.can.crm ? 'Ligue o BOUT CRM em Módulos: as ideias saem das suas vendas, origens de clientes e motivos de perda.' : !S.can.manage ? 'Você não tem permissão para criar conteúdo.' : '';
    box.innerHTML = `<section class="card" style="margin-bottom:16px"><div class="card-h">${icon('sparkles')}<h3>Ideias e roteiros de vídeo para o seu negócio</h3>${S.ai.ready ? `<span class="hint" style="margin-left:auto">${S.ai.left} crédito${S.ai.left === 1 ? '' : 's'} da IA no mês · 1 por geração</span>` : ''}</div>
      <p class="hint" style="margin:0 0 12px">A IA olha o seu CRM dos últimos 90 dias (o que mais vende, de onde vêm os clientes, por que negócios se perdem e onde eles param) e cria vídeos que respondem a isso, com gancho, cenas e legenda. Nenhum dado pessoal de cliente é enviado.</p>
      ${blocked ? `<div class="callout">${icon('info')}<div>${esc(blocked)}</div></div>` : `<form id="iF" class="form-grid" novalidate>
        <label class="field full"><span>Foco (opcional)</span><input class="input" name="focus" maxlength="300" value="${esc(F.focus)}" placeholder="Ex.: vender mais o plano mensal, responder a objeção de preço, lançar o novo serviço"></label>
        <label class="field"><span>Canal</span><select class="select" name="channel">${opts([['', 'A IA escolhe'], ...['instagram', 'tiktok', 'youtube', 'facebook', 'linkedin', 'whatsapp'].map(k => [k, S.channels[k]])], F.channel)}</select></label>
        <label class="field"><span>Formato</span><select class="select" name="format">${opts([['', 'A IA escolhe'], ...['reels', 'video', 'story', 'carousel'].map(k => [k, S.formats[k]])], F.format)}</select></label>
        <label class="field"><span>Quantas ideias</span><select class="select" name="count">${opts([['3', '3 ideias'], ['5', '5 ideias'], ['1', '1 ideia']], F.count)}</select></label>
        <div class="field" style="justify-content:flex-end"><button class="btn primary" id="iGo">${icon('sparkles')}Gerar ideias</button></div></form>`}</section>
      <div id="iOut">${st.ideas ? ideasHtml() : ''}</div>`;
    const f = $('#iF', box); if (!f) return;
    f.oninput = f.onchange = () => Object.assign(st.form, { focus: f.focus.value, channel: f.channel.value, format: f.format.value, count: f.count.value });
    f.onsubmit = e => e.preventDefault();
    $('#iGo', box).onclick = async ev => {
      ev.preventDefault(); const btn = ev.currentTarget; busy(btn, true);
      $('#iOut', box).innerHTML = `<div class="callout">${icon('sparkles')}<div>Lendo o seu CRM e escrevendo os roteiros… leva alguns segundos.</div></div>`;
      try {
        const r = await post('/marketing/ideas', { focus: F.focus, channel: F.channel || null, format: F.format || null, count: Number(F.count) });
        st.ideas = r.ideas; st.based = r.based_on; S.ai.left = r.credits.left; ideias();
      } catch (x) { $('#iOut', box).innerHTML = ''; toastError(x); } finally { busy(btn, false); }
    };
    bindIdeas();
  }
  const ideasHtml = () => `${st.based ? `<p class="hint" style="margin:0 0 10px">Baseado em ${st.based.deals} negócio${st.based.deals === 1 ? '' : 's'} do CRM (${st.based.won} ganho${st.based.won === 1 ? '' : 's'})${st.based.deals ? '' : ': cadastre negócios no CRM para ideias mais certeiras'}.</p>` : ''}
    <div class="stack">${st.ideas.map((x, i) => `<section class="card"><div class="card-h"><h3>${esc(x.title)}</h3><span class="row" style="gap:6px;margin-left:auto">${badge(S.channels[x.channel] || x.channel, 'accent')}${badge(S.formats[x.format] || x.format, 'neutral')}</span></div>
      ${x.why ? `<p class="hint" style="margin:0 0 8px">${icon('bar-chart')} ${esc(x.why)}</p>` : ''}
      ${x.hook ? `<p style="margin:0 0 8px"><b>Gancho:</b> ${esc(x.hook)}</p>` : ''}
      <pre style="white-space:pre-wrap;font:inherit;margin:0 0 8px">${esc(x.script)}</pre>
      ${x.caption ? `<p class="hint" style="margin:0 0 10px;white-space:pre-wrap"><b>Legenda:</b> ${esc(x.caption)}</p>` : ''}
      <div class="row" style="gap:6px">${x.saved ? badge('No calendário', 'success') : `<button class="btn primary sm" data-isave="${i}">${icon('calendar')}Salvar no calendário</button>`}<button class="btn secondary sm" data-icopy="${i}">${icon('copy')}Copiar roteiro</button></div></section>`).join('')}</div>`;
  function bindIdeas() {
    $$('[data-icopy]', box).forEach(b => b.onclick = async () => { const x = st.ideas[b.dataset.icopy];
      try { await navigator.clipboard.writeText(`${x.title}\n\nGancho: ${x.hook}\n\n${x.script}\n\nLegenda: ${x.caption}`); toast('Roteiro copiado'); } catch (_) { toastError(new Error('Não foi possível copiar')); } });
    $$('[data-isave]', box).forEach(b => b.onclick = async () => {
      const x = st.ideas[b.dataset.isave]; busy(b, true);
      try {
        const r = await post('/marketing/posts', { title: x.title, channel: x.channel, format: x.format, script: `${x.hook ? `GANCHO: ${x.hook}\n\n` : ''}${x.script}${x.why ? `\n\nPOR QUÊ: ${x.why}` : ''}`.slice(0, 8000), caption: x.caption });
        await post(`/marketing/posts/${r.id}/status`, { status: 'draft' });
        x.saved = true; toast('Salvo no calendário como roteiro', { tone: 'success' }); changed(); $('#iOut', box).innerHTML = ideasHtml(); bindIdeas();
      } catch (e) { toastError(e); busy(b, false); }
    });
  }
  async function campanhas() {
    const r = await get('/marketing/campaigns');
    box.innerHTML = r.rows.length ? `${kpiGrid(r.total)}<div class="table-wrap"><table class="t"><thead><tr><th>Campanha</th><th class="hm">Canal</th><th>Investimento</th><th>Leads</th><th>CPL</th><th class="hm">Vendas</th><th class="hm">ROAS</th></tr></thead><tbody>${r.rows.map(c => `<tr class="click" data-c="${c.id}" tabindex="0"><td><b style="font-weight:550">${esc(c.name)}</b><div>${badge(c.status_label, CT[c.status])}</div></td><td class="hm">${esc(c.channel_label)}</td><td class="num">${brl(c.m.spend_cents)}</td><td class="num">${num(c.m.leads)}</td><td class="num">${brl(c.m.cpl_cents)}</td><td class="num hm">${num(c.m.sales)}</td><td class="num hm">${roas(c.m.roas)}</td></tr>`).join('')}</tbody></table></div><p class="hint" style="margin-top:8px">Valores de todo o período de cada campanha.</p>`
      : empty('megaphone', 'Nenhuma campanha', 'Crie campanhas por canal e objetivo e lance investimento e resultados reais.', S.can.manage ? `<button class="btn primary" id="nC2">${icon('plus')}Nova campanha</button>` : '');
    $$('[data-c]', box).forEach(tr => { const go = () => openCampaign(app, tr.dataset.c, campanhas); tr.onclick = go; tr.onkeydown = e => { if (e.key === 'Enter') go(); }; });
    const n2 = $('#nC2', box); if (n2) n2.onclick = () => campaignForm(S, null, campanhas);
  }
  async function planejamento() {
    const r = await get('/marketing/plans');
    box.innerHTML = `<div class="toolbar"><span class="grow"></span>${S.can.manage ? `<button class="btn primary sm" id="nPl">${icon('plus')}Novo planejamento</button>` : ''}</div>
      ${r.rows.length ? r.rows.map(p => `<section class="card" style="margin-bottom:12px"><div class="card-h"><h3>${esc(p.title)} <span class="hint">· ${fmtDateFull(p.period_start)} a ${fmtDateFull(p.period_end)}</span></h3>${S.can.manage ? `<button class="btn secondary sm" data-pl="${p.id}">Editar</button>` : ''}</div>
        <div class="grid g3">${[['Objetivos', p.objectives], ['Público', p.audience], ['Mensagem e posicionamento', p.positioning]].map(([l, v]) => `<div><p class="hint" style="margin:0 0 4px"><b>${l}</b></p><p style="white-space:pre-wrap;margin:0">${esc(v || '—')}</p></div>`).join('')}</div>
        <p class="hint" style="margin-top:10px">Canais: ${esc(p.channels || '—')} · Orçamento: ${brl(p.budget_cents)} · Metas: ${p.target_leads !== null ? num(p.target_leads) + ' leads' : '—'}${p.target_cpl_cents !== null ? ' · CPL ' + brl(p.target_cpl_cents) : ''}${p.target_roas_bp !== null ? ' · ROAS ' + roas(p.target_roas_bp / 10000) : ''}</p></section>`).join('')
        : empty('target', 'Nenhum planejamento', 'Registre objetivos, público, mensagem, canais, orçamento e metas do período.')}`;
    const form = p => {
      const m = modal({ title: p ? p.title : 'Novo planejamento', size: 'lg', body: `<form id="lF" class="form-grid" novalidate>
        <label class="field full"><span>Título *</span><input class="input" name="title" maxlength="120" value="${esc(p && p.title)}" placeholder="Ex.: Plano do 1º trimestre"></label>
        <label class="field"><span>Início *</span><input class="input" type="date" name="period_start" value="${esc(p && p.period_start)}"></label><label class="field"><span>Fim *</span><input class="input" type="date" name="period_end" value="${esc(p && p.period_end)}"></label>
        <label class="field full"><span>Objetivos</span><textarea class="textarea" name="objectives" maxlength="4000">${esc(p && p.objectives)}</textarea></label>
        <label class="field full"><span>Público</span><textarea class="textarea" name="audience" maxlength="4000">${esc(p && p.audience)}</textarea></label>
        <label class="field full"><span>Mensagem e posicionamento</span><textarea class="textarea" name="positioning" maxlength="4000">${esc(p && p.positioning)}</textarea></label>
        <label class="field full"><span>Canais</span><input class="input" name="channels" maxlength="2000" value="${esc(p && p.channels)}" placeholder="Ex.: Instagram, Google, WhatsApp"></label>
        <label class="field"><span>Orçamento (R$)</span><input class="input num" name="budget" inputmode="decimal" value="${esc(moneyVal(p && p.budget_cents))}"></label>
        <label class="field"><span>Meta de leads</span><input class="input num" name="tl" inputmode="numeric" value="${esc(p && p.target_leads)}"></label>
        <label class="field"><span>Meta de CPL (R$)</span><input class="input num" name="tc" inputmode="decimal" value="${esc(moneyVal(p && p.target_cpl_cents))}"></label>
        <label class="field"><span>Meta de ROAS (ex.: 3)</span><input class="input num" name="tr" inputmode="decimal" value="${p && p.target_roas_bp !== null ? (p.target_roas_bp / 10000).toLocaleString('pt-BR') : ''}"></label></form>`,
        actions: `${p ? '<button class="btn secondary" data-arc>Arquivar</button><span class="grow"></span>' : ''}<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Salvar</button>` });
      $('[data-ok]', m.el).onclick = async ev => {
        const f = $('#lF', m.el), bud = parseMoney(f.budget.value), tc = parseMoney(f.tc.value), tl = intOrNull(f.tl.value), trS = f.tr.value.trim().replace(',', '.'), tr = trS ? Math.round(Number(trS) * 10000) : null;
        if ([bud, tc, tl, tr].some(v => Number.isNaN(v))) return toast('Valor inválido', { tone: 'error' });
        const b = { title: f.title.value, period_start: f.period_start.value || null, period_end: f.period_end.value || null, objectives: f.objectives.value, audience: f.audience.value, positioning: f.positioning.value, channels: f.channels.value, budget_cents: bud, target_leads: tl, target_cpl_cents: tc, target_roas_bp: tr };
        busy(ev.currentTarget, true); try { if (p) await put('/marketing/plans/' + p.id, b); else await post('/marketing/plans', b); toast('Planejamento salvo'); m.close(); show(); } catch (x) { toastError(x); } finally { busy(ev.currentTarget, false); }
      };
      const a = $('[data-arc]', m.el); if (a) a.onclick = async () => { try { await put('/marketing/plans/' + p.id, { archive: true }); m.close(); show(); } catch (x) { toastError(x); } };
    };
    const n = $('#nPl', box); if (n) n.onclick = () => form(null);
    $$('[data-pl]', box).forEach(b => b.onclick = () => form(r.rows.find(p => p.id === b.dataset.pl)));
  }
  async function relatorios() {
    const r = await get(`/marketing/report?from=${st.from}&to=${st.to}`), T = r.total;
    box.innerHTML = `<div class="toolbar"><input class="input" type="date" id="f1" value="${st.from}" style="width:auto"><span class="hint">até</span><input class="input" type="date" id="f2" value="${st.to}" style="width:auto"><span class="grow"></span><button class="btn secondary sm" id="pr">${icon('file-text')}Imprimir</button></div>
      ${kpiGrid(T)}
      <div class="grid g3" style="margin-bottom:14px"><div class="card kpi"><div class="l">LTV médio por cliente</div><div class="v num" style="font-size:20px">${r.ltv ? brl(r.ltv.ltv_cents) : '—'}</div><div class="hint">${r.ltv ? `${r.ltv.customers} cliente(s) com recebimentos no financeiro` : 'Precisa do BOUT Finance com recebimentos por cliente'}</div></div>
        <div class="card kpi"><div class="l">LTV ÷ CAC</div><div class="v num" style="font-size:20px">${r.ltv && T.cac_cents ? (r.ltv.ltv_cents / T.cac_cents).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + 'x' : '—'}</div></div>
        <div class="card kpi"><div class="l">Publicações no período</div><div class="v num" style="font-size:20px">${r.posts.published || 0}</div><div class="hint">publicadas · ${r.posts.review || 0} em aprovação</div></div></div>
      ${r.plans.map(p => { const L = p.target_leads !== null ? `Leads ${num(T.leads)} de ${num(p.target_leads)}` : '', C = p.target_cpl_cents !== null ? `CPL ${brl(T.cpl_cents)} (meta ${brl(p.target_cpl_cents)})` : '', R = p.target_roas_bp !== null ? `ROAS ${roas(T.roas)} (meta ${roas(p.target_roas_bp / 10000)})` : '', B = p.budget_cents !== null ? `Investido ${brl(T.spend_cents)} de ${brl(p.budget_cents)}` : '';
        return `<div class="callout" style="margin-bottom:10px"><b>${esc(p.title)}</b> · ${[B, L, C, R].filter(Boolean).join(' · ') || 'sem metas numéricas'}</div>`; }).join('')}
      ${r.campaigns.length ? `<section class="card" style="margin-bottom:14px"><div class="card-h"><h3>Por campanha</h3></div><div class="table-wrap"><table class="t"><thead><tr><th>Campanha</th><th>Investimento</th><th>Leads</th><th>CPL</th><th>Vendas</th><th>CAC</th><th>Receita</th><th>ROAS</th><th>ROI</th></tr></thead><tbody>${r.campaigns.map(c => `<tr><td>${esc(c.name)}<div class="hint">${esc(c.channel_label)}</div></td><td class="num">${brl(c.m.spend_cents)}</td><td class="num">${num(c.m.leads)}</td><td class="num">${brl(c.m.cpl_cents)}</td><td class="num">${num(c.m.sales)}</td><td class="num">${brl(c.m.cac_cents)}</td><td class="num">${brl(c.m.revenue_cents)}</td><td class="num">${roas(c.m.roas)}</td><td class="num">${pct(c.m.roi_pct)}</td></tr>`).join('')}</tbody></table></div></section>` : ''}
      ${r.by_channel.length ? `<section class="card"><div class="card-h"><h3>Por canal</h3></div><div class="list">${r.by_channel.map(c => `<div><span class="t1">${esc(c.label)}</span><span class="hint">${num(c.m.leads)} leads · CPL ${brl(c.m.cpl_cents)} · ROAS ${roas(c.m.roas)}</span><b class="num">${brl(c.m.spend_cents)}</b></div>`).join('')}</div></section>` : ''}
      ${!r.campaigns.length ? empty('bar-chart', 'Sem dados no período', 'Lance investimento e resultados nas campanhas ou ligue negócios do CRM a elas.') : ''}
      <p class="hint" style="margin-top:10px">${esc(r.note)}</p>`;
    const ch = () => { const a = $('#f1', box).value, b = $('#f2', box).value; if (a && b) { st.from = a; st.to = b; relatorios(); } };
    $('#f1', box).onchange = ch; $('#f2', box).onchange = ch; $('#pr', box).onclick = () => window.print();
  }
  async function instagram(refresh) {
    const r = await get('/marketing/instagram' + (refresh ? '?atualizar=1' : ''));
    if (!r.connected) {
      box.innerHTML = empty('instagram', 'Instagram não conectado', 'Conecte a conta Profissional da empresa em Atendimento › Configurar. As métricas do perfil aparecem aqui sozinhas.')
        + (r.can_connect ? '<div class="row" style="justify-content:center;margin-top:10px"><a class="btn primary" href="#/atendimento?aba=configurar">Conectar Instagram</a></div>' : '');
      return;
    }
    const A = r.account, P = r.posts, I = r.insights || {}, kpi = (l, v, h) => `<div class="card kpi"><div class="l">${l}</div><div class="v num" style="font-size:20px">${v}</div>${h ? `<div class="hint">${h}</div>` : ''}</div>`;
    const kind = { reels: 'Reels', image: 'Foto', carousel_album: 'Carrossel', video: 'Vídeo' };
    box.innerHTML = `<div class="toolbar"><b>${icon('instagram')} @${esc(A.username)}</b>${A.name ? `<span class="hint">${esc(A.name)}</span>` : ''}<span class="grow"></span><span class="hint">atualizado ${fmtDateTime(r.fetched_at)}</span><button class="btn secondary sm" id="igR">Atualizar</button></div>
      <div class="grid g4" style="margin-bottom:14px">${kpi('Seguidores', num(A.followers))}${kpi('Seguindo', num(A.follows))}${kpi('Publicações', num(A.media_count))}${kpi('Engajamento médio', pct(P.engagement_pct), P.sample ? `curtidas e comentários por post ÷ seguidores · últimos ${P.sample} posts` : 'sem posts com curtidas visíveis')}</div>
      <section class="card" style="margin-bottom:14px"><div class="card-h"><h3>Últimos ${r.period_days} dias</h3></div>
        ${r.insights ? `<div class="grid g4">${kpi('Alcance', num(I.reach), 'contas que viram o conteúdo')}${kpi('Contas com engajamento', num(I.accounts_engaged))}${kpi('Interações', num(I.total_interactions), 'curtidas, comentários, salvos e envios')}${kpi('Visitas ao perfil', num(I.profile_views))}</div>${I.website_clicks !== undefined ? `<p class="hint" style="margin:8px 0 0">Cliques no link do perfil: ${num(I.website_clicks)}</p>` : ''}`
          : `<div class="callout">${esc(r.insights_error)}</div>`}</section>
      <section class="card"><div class="card-h"><h3>Últimas publicações</h3><span class="hint">${num(P.likes)} curtidas · ${num(P.comments)} comentários</span></div>
        ${r.media.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Publicação</th><th class="hm">Tipo</th><th>Curtidas</th><th>Comentários</th></tr></thead><tbody>${r.media.map(m => `<tr><td>${m.permalink ? `<a href="${esc(m.permalink)}" target="_blank" rel="noopener">${esc(m.caption || 'sem legenda')}</a>` : esc(m.caption || 'sem legenda')}<div class="hint">${m.timestamp ? fmtDateTime(m.timestamp) : ''}</div></td><td class="hm">${esc(kind[m.type] || m.type)}</td><td class="num">${num(m.likes)}</td><td class="num">${num(m.comments)}</td></tr>`).join('')}</tbody></table></div>`
          : empty('instagram', 'Nenhuma publicação', 'Quando a conta publicar, os números aparecem aqui.')}</section>
      <p class="hint" style="margin-top:10px">Números lidos da Meta para a conta conectada no Atendimento. Sem dado da Meta, o indicador fica vazio.</p>`;
    $('#igR', box).onclick = async ev => { busy(ev.currentTarget, true); try { await instagram(true); } catch (x) { toastError(x); busy(ev.currentTarget, false); } };
  }
  async function integracoes() {
    const ig = S.instagram || {};
    box.innerHTML = `<div class="callout" style="margin-bottom:14px">As plataformas de anúncios ainda não estão conectadas. Até lá, investimento e resultados são lançados nas campanhas com a fonte do número (ex.: relatório do Gerenciador de Anúncios), e leads e vendas do CRM entram sozinhos quando o negócio tem a campanha.</div>
      <div class="grid g2"><div class="card"><div class="row" style="justify-content:space-between"><b>Instagram (perfil)</b>${ig.connected ? badge('Conectado · ' + ig.account, 'success') : badge('Não conectado', 'neutral')}</div><p class="hint" style="margin:6px 0 0">Seguidores, publicações, alcance e engajamento na aba Instagram. A conexão é feita em Atendimento › Configurar.</p></div>
      ${S.integrations.map(([n, d]) => `<div class="card"><div class="row" style="justify-content:space-between"><b>${esc(n)}</b>${badge('Não conectado', 'neutral')}</div><p class="hint" style="margin:6px 0 0">${esc(d)}</p></div>`).join('')}</div>`;
  }
  $$('[data-tab]', root).forEach(b => b.onclick = () => { st.tab = b.dataset.tab; show(); });
  const nP = $('#nP', root); if (nP) nP.onclick = () => openPost(app, null, show);
  const nC = $('#nC', root); if (nC) nC.onclick = () => campaignForm(S, null, show);
  show();
}
