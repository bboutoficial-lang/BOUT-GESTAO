// BOUT People: colaboradores, organograma, metas, comissões/repasses e cargos.
import { get, post, put } from '../api.js';
import { $, $$, esc, icon, empty, errorBox, skeleton, drawer, modal, toast, toastError, busy, opts, badge, fmtDateFull, fmtDateTime, localToday, confirmDialog } from '../ui.js';

const brl = c => (c === null || c === undefined ? '—' : (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
function parseMoney(v) {
  let s = String(v ?? '').replace(/[R$\s]/g, '').trim(); if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.'); else if ((s.match(/\./g) || []).length > 1) s = s.replace(/\./g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return NaN; const [i, d = ''] = s.split('.'); return Number(i) * 100 + Number((d + '00').slice(0, 2));
}
const moneyVal = c => (c === null || c === undefined ? '' : (c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 }));
const pctVal = bp => (bp ? (bp / 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 }) : '');
const parsePct = v => { const s = String(v ?? '').trim().replace(',', '.'); if (!s) return null; const n = Number(s); return Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n * 100) : NaN; };
const STONE = { active: 'success', vacation: 'accent', leave: 'warning', terminated: 'neutral' };
const FBT = { positive: 'success', constructive: 'warning', neutral: 'neutral' };
const gVal = (g, v) => (g.unit === 'money' ? brl(v) : g.unit === 'percent' ? `${v}%` : v.toLocaleString('pt-BR'));
const bar = pct => `<div style="height:6px;border-radius:99px;background:var(--muted);overflow:hidden"><div style="height:100%;width:${Math.min(100, pct)}%;background:${pct >= 100 ? 'var(--success)' : 'var(--primary)'}"></div></div>`;
const changed = () => window.dispatchEvent(new CustomEvent('bout:data'));
let SET = null;
async function setup(force) { if (!SET || force) SET = await get('/people/setup'); return SET; }

/* ---------- colaborador ---------- */
export async function openEmployee(app, id = null, onSaved) {
  const S = await setup(true);
  let e = { status: 'active', commission_bp: 0 }; if (id) { try { e = await get('/people/employees/' + id); } catch (x) { return toastError(x); } }
  const M = S.can.manage, dis = M ? '' : 'disabled';
  const d = drawer({ title: id ? e.name : 'Novo colaborador', body: `<div class="stack">
    <form id="eF" class="form-grid" novalidate>
      <label class="field full"><span>Nome *</span><input class="input" name="name" maxlength="120" value="${esc(e.name)}" ${dis}></label>
      <label class="field"><span>Cargo</span><select class="select" name="position_id" ${dis}>${opts([['', '—'], ...S.positions.filter(p => !p.archived_at || p.id === e.position_id).map(p => [p.id, p.name])], e.position_id)}</select></label>
      <label class="field"><span>Gestor direto</span><select class="select" name="manager_id" ${dis}>${opts([['', '—'], ...S.employees.filter(x => x.id !== id).map(x => [x.id, x.name])], e.manager_id)}</select></label>
      <label class="field"><span>Situação</span><select class="select" name="status" ${dis}>${opts(Object.entries(S.statuses), e.status)}</select></label>
      <label class="field"><span>Vínculo</span><select class="select" name="contract" ${dis}>${opts([['', '—'], ...Object.entries(S.contracts)], e.contract)}</select></label>
      <label class="field"><span>Admissão</span><input class="input" type="date" name="hire_date" value="${esc(e.hire_date)}" ${dis}></label>
      <label class="field"><span>Acesso ao sistema</span><select class="select" name="user_id" ${dis}>${opts([['', 'Sem acesso'], ...S.users.map(u => [u.id, u.name])], e.user_id)}</select></label>
      <label class="field"><span>E-mail</span><input class="input" name="email" type="email" maxlength="160" value="${esc(e.email)}" ${dis}></label>
      <label class="field"><span>Telefone</span><input class="input" name="phone" maxlength="30" value="${esc(e.phone)}" ${dis}></label>
      <label class="field"><span>Horas por semana</span><input class="input num" name="weekly_hours" inputmode="numeric" value="${esc(e.weekly_hours ?? '')}" ${dis}></label>
      <label class="field"><span>Comissão padrão (%)</span><input class="input num" name="commission" inputmode="decimal" value="${esc(pctVal(e.commission_bp))}" ${dis}></label>
      <label class="field full"><span>Jornada</span><input class="input" name="schedule" maxlength="500" value="${esc(e.schedule)}" placeholder="Ex.: seg a sex, 8h às 18h" ${dis}></label>
      <label class="field full"><span>Disponibilidade</span><input class="input" name="availability" maxlength="500" value="${esc(e.availability)}" placeholder="Ex.: sábados pela manhã" ${dis}></label>
      <label class="field full"><span>Observações</span><textarea class="textarea" name="notes" maxlength="4000" ${dis}>${esc(e.notes)}</textarea></label>
    </form>
    ${id ? detail(e, S) : ''}</div>`,
    footer: M ? `${id ? `<button class="btn secondary" id="eArc">${icon('archive')}Arquivar</button><span class="grow"></span>` : ''}<button class="btn secondary" data-close>Fechar</button><button class="btn primary" id="eSave">Salvar</button>` : `<button class="btn secondary" data-close>Fechar</button>` });
  const f = $('#eF', d.el);
  const sv = $('#eSave', d.el);
  if (sv) sv.onclick = async ev => {
    const pct = parsePct(f.commission.value); if (Number.isNaN(pct)) return toast('Comissão inválida (0 a 100)', { tone: 'error' });
    const b = { name: f.name.value, position_id: f.position_id.value || null, manager_id: f.manager_id.value || null, status: f.status.value, contract: f.contract.value || null, hire_date: f.hire_date.value || null, user_id: f.user_id.value || null,
      email: f.email.value || null, phone: f.phone.value, weekly_hours: f.weekly_hours.value || null, commission_bp: pct || 0, schedule: f.schedule.value, availability: f.availability.value, notes: f.notes.value };
    busy(ev.currentTarget, true);
    try { if (id) await put('/people/employees/' + id, b); else await post('/people/employees', b); toast('Colaborador salvo'); d.close(); changed(); onSaved && onSaved(); }
    catch (x) { toastError(x); } finally { busy(ev.currentTarget, false); }
  };
  const ar = $('#eArc', d.el);
  if (ar) ar.onclick = async () => { if (!await confirmDialog({ title: 'Arquivar colaborador', message: 'Sai das listas e do organograma (a equipe dele passa para o gestor acima). O histórico fica guardado.', confirm: 'Arquivar' })) return; try { await post(`/people/employees/${id}/archive`); toast('Colaborador arquivado'); d.close(); changed(); onSaved && onSaved(); } catch (x) { toastError(x); } };
  if (!id) return;
  const reopen = () => { d.close(); openEmployee(app, id, onSaved); };
  const addSub = (path, title, fields, map) => {
    const m = modal({ title, body: `<form id="sF" class="form-grid" novalidate>${fields}</form>`, actions: `<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Salvar</button>` });
    $('[data-ok]', m.el).onclick = async ev => { busy(ev.currentTarget, true); try { await post(`/people/employees/${id}/${path}`, map($('#sF', m.el))); toast('Registrado'); m.close(); reopen(); } catch (x) { toastError(x); } finally { busy(ev.currentTarget, false); } };
  };
  const bm = $('#aMt', d.el); if (bm) bm.onclick = () => addSub('meetings', 'Reunião individual', `<label class="field"><span>Data</span><input class="input" type="date" name="date" value="${localToday()}"></label><label class="field full"><span>Anotações</span><textarea class="textarea" name="notes" maxlength="4000"></textarea></label><label class="field full"><span>Próximos passos</span><textarea class="textarea" name="next_steps" maxlength="2000"></textarea></label>`, f => ({ date: f.date.value, notes: f.notes.value, next_steps: f.next_steps.value }));
  const bf = $('#aFb', d.el); if (bf) bf.onclick = () => addSub('feedbacks', 'Feedback', `<label class="field"><span>Tipo</span><select class="select" name="kind">${opts(Object.entries(S.feedback_kinds), 'positive')}</select></label><label class="field full"><span>Feedback *</span><textarea class="textarea" name="text" maxlength="2000"></textarea></label>`, f => ({ kind: f.kind.value, text: f.text.value }));
  const bt = $('#aTr', d.el); if (bt) bt.onclick = () => addSub('trainings', 'Treinamento', `<label class="field full"><span>Treinamento *</span><input class="input" name="title" maxlength="160"></label><label class="field"><span>Instituição</span><input class="input" name="provider" maxlength="120"></label><label class="field"><span>Carga horária (h)</span><input class="input num" name="hours" inputmode="numeric"></label><label class="field"><span>Conclusão</span><input class="input" type="date" name="completed_date"></label><label class="field"><span>Validade</span><input class="input" type="date" name="expires_date"></label>`, f => ({ title: f.title.value, provider: f.provider.value, hours: f.hours.value || null, completed_date: f.completed_date.value || null, expires_date: f.expires_date.value || null }));
  $$('[data-arc]', d.el).forEach(b => b.onclick = async () => { if (!await confirmDialog({ title: 'Retirar registro', message: 'O registro deixa de aparecer. Fica guardado na auditoria.', confirm: 'Retirar', tone: 'destructive' })) return; try { await post(`/people/${b.dataset.arc}/archive`); reopen(); } catch (x) { toastError(x); } });
}
function detail(e, S) {
  const P = e.performance, M = S.can.manage, rm = (path, id) => (M ? `<button class="icon-btn" data-arc="${path}/${id}" aria-label="Retirar">${icon('trash')}</button>` : '');
  return `${e.position ? `<section class="card"><div class="card-h"><h3>${esc(e.position.name)}${e.position.department ? ' · ' + esc(e.position.department) : ''}</h3></div>${e.position.responsibilities ? `<p style="white-space:pre-wrap">${esc(e.position.responsibilities)}</p>` : '<p class="hint">Sem responsabilidades descritas no cargo.</p>'}</section>` : ''}
    ${e.reports.length ? `<section class="card"><div class="card-h"><h3>Equipe direta</h3></div><p>${e.reports.map(r => esc(r.name)).join(', ')}</p></section>` : ''}
    <section class="card"><div class="card-h"><h3>Desempenho · últimos 90 dias</h3></div>
      ${P.tasks ? `<div class="grid g4" style="margin-bottom:10px">${[['Tarefas entregues', P.tasks.done], ['No prazo', P.tasks.on_time], ['Em aberto', P.tasks.open], ['Atrasadas', P.tasks.overdue]].map(([l, v]) => `<div class="kpi"><div class="l">${l}</div><div class="v num" style="font-size:22px">${v}</div></div>`).join('')}</div>
        ${P.pdv ? `<p class="hint">Vendas no PDV: ${P.pdv.n} · ${brl(P.pdv.total)}</p>` : ''}${P.service_orders !== undefined ? `<p class="hint">Ordens de serviço entregues: ${P.service_orders}</p>` : ''}` : '<p class="hint">Ligue o colaborador a um usuário do sistema para ver tarefas e entregas.</p>'}
      ${P.goals.length ? `<div class="list" style="margin-top:8px">${P.goals.map(g => `<div><span class="t1">${esc(g.title)}<br>${bar(g.pct)}</span><b class="num">${gVal(g, g.current_value)} / ${gVal(g, g.target_value)}</b></div>`).join('')}</div>` : ''}
      ${P.deliveries && P.deliveries.length ? `<details style="margin-top:8px"><summary class="hint">Histórico de entregas (${P.deliveries.length})</summary><div class="list">${P.deliveries.map(t => `<div><span class="t1">${esc(t.title)}</span><span class="hint">${fmtDateFull(t.completed_at)}</span></div>`).join('')}</div></details>` : ''}</section>
    <section class="card"><div class="card-h"><h3>Reuniões individuais</h3>${M ? `<button class="btn secondary sm" id="aMt">${icon('plus')}Registrar</button>` : ''}</div>
      <div class="list">${e.meetings.map(m => `<div><span class="t1" style="white-space:normal"><b>${fmtDateFull(m.date)}</b> ${esc(m.notes || '')}${m.next_steps ? `<br><span class="hint">Próximos passos: ${esc(m.next_steps)}</span>` : ''}</span>${rm('meetings', m.id)}</div>`).join('') || '<p class="hint">Nenhuma.</p>'}</div></section>
    <section class="card"><div class="card-h"><h3>Feedbacks</h3>${M ? `<button class="btn secondary sm" id="aFb">${icon('plus')}Registrar</button>` : ''}</div>
      <div class="list">${e.feedbacks.map(f => `<div><span class="t1" style="white-space:normal">${badge(S.feedback_kinds[f.kind], FBT[f.kind])} ${esc(f.text)}<br><span class="hint">${esc(f.author || '')} · ${fmtDateTime(f.created_at)}</span></span>${rm('feedbacks', f.id)}</div>`).join('') || '<p class="hint">Nenhum.</p>'}</div></section>
    <section class="card"><div class="card-h"><h3>Treinamentos</h3>${M ? `<button class="btn secondary sm" id="aTr">${icon('plus')}Registrar</button>` : ''}</div>
      <div class="list">${e.trainings.map(t => `<div><span class="t1">${esc(t.title)}${t.provider ? ` <span class="hint">· ${esc(t.provider)}</span>` : ''}${t.hours ? ` <span class="hint">· ${t.hours} h</span>` : ''}</span><span class="hint">${t.completed_date ? fmtDateFull(t.completed_date) : 'em andamento'}</span>${t.expires_date ? badge(t.expired ? 'Vencido' : 'Vence ' + fmtDateFull(t.expires_date), t.expired ? 'destructive' : 'neutral') : ''}${rm('trainings', t.id)}</div>`).join('') || '<p class="hint">Nenhum.</p>'}</div></section>
    ${e.commissions ? `<section class="card"><div class="card-h"><h3>Comissões e repasses</h3></div><div class="list">${e.commissions.map(c => `<div><span class="t1">${esc(c.description)} <span class="hint">· ${fmtDateFull(c.reference_date)}</span></span>${badge(c.status === 'paid' ? 'Pago' : c.status === 'pending' ? 'Pendente' : 'Cancelado', c.status === 'paid' ? 'success' : c.status === 'pending' ? 'warning' : 'neutral')}<b class="num">${brl(c.amount_cents)}</b></div>`).join('') || '<p class="hint">Nenhum lançamento.</p>'}</div></section>` : ''}`;
}

/* ---------- página ---------- */
export default async function render({ root, query, app, route }) {
  let S; try { S = await setup(true); } catch (e) { root.innerHTML = errorBox(e, false); return; }
  const TABS = [['equipe', 'Colaboradores', 'users'], ['organograma', 'Organograma', 'layers'], ['metas', 'Metas', 'target'], ...(S.can.pay ? [['comissoes', 'Comissões e repasses', 'dollar-sign']] : []), ['cargos', 'Cargos', 'id-card']];
  const st = { tab: TABS.some(t => t[0] === query.get('aba')) ? query.get('aba') : 'equipe', q: '', status: 'current', gst: 'current', cst: 'pending' };
  root.innerHTML = `<div class="ph"><div><h2>${esc(app.label(route))}</h2><p>Equipe, organograma, metas, comissões, feedbacks e treinamentos.</p></div>
    <div class="actions">${S.can.manage ? `<button class="btn primary" id="nE">${icon('plus')}Novo colaborador</button>` : ''}</div></div>
    <div class="seg fin-tabs" style="margin-bottom:18px">${TABS.map(([k, t, ic]) => `<button data-tab="${k}">${icon(ic)}${t}</button>`).join('')}</div><div id="ppB">${skeleton(6)}</div>`;
  const box = $('#ppB', root);
  async function show() {
    $$('[data-tab]', root).forEach(b => b.classList.toggle('on', b.dataset.tab === st.tab));
    history.replaceState(null, '', `#/${route.path}?aba=${st.tab}`);
    try { S = await setup(true); await ({ equipe, organograma, metas, comissoes, cargos })[st.tab](); } catch (e) { box.innerHTML = errorBox(e); const r = $('[data-retry]', box); if (r) r.onclick = show; }
  }
  async function equipe() {
    const r = await get(`/people/employees?status=${st.status}&q=${encodeURIComponent(st.q)}`);
    box.innerHTML = `<div class="toolbar"><input class="input" type="search" id="qq" placeholder="Nome, cargo ou área" value="${esc(st.q)}"><select class="select" id="fs" style="width:auto">${opts([['current', 'Equipe atual'], ...Object.entries(S.statuses), ['all', 'Todos']], st.status)}</select></div>
      ${r.rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Nome</th><th>Cargo</th><th class="hm">Gestor</th><th class="hm">Jornada</th><th>Situação</th></tr></thead><tbody>${r.rows.map(e => `<tr class="click" data-id="${e.id}" tabindex="0"><td><b style="font-weight:550">${esc(e.name)}</b>${e.user_name ? `<div class="hint">acesso: ${esc(e.user_name)}</div>` : ''}</td><td>${esc(e.position || '—')}${e.department ? `<div class="hint">${esc(e.department)}</div>` : ''}</td><td class="hm">${esc(e.manager || '—')}</td><td class="hm">${esc(e.schedule || (e.weekly_hours ? e.weekly_hours + ' h/semana' : '—'))}</td><td>${badge(e.status_label, STONE[e.status])}</td></tr>`).join('')}</tbody></table></div>`
        : empty('users', st.q ? 'Ninguém encontrado' : 'Nenhum colaborador ainda', 'Cadastre a equipe com cargo, gestor e jornada.', S.can.manage && !st.q ? `<button class="btn primary" id="nE2">${icon('plus')}Cadastrar colaborador</button>` : '')}`;
    let tm; $('#qq', box).oninput = e => { clearTimeout(tm); tm = setTimeout(() => { st.q = e.target.value.trim(); equipe().then(() => { const i = $('#qq', box); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }); }, 300); };
    $('#fs', box).onchange = e => { st.status = e.target.value; equipe(); };
    $$('tr[data-id]', box).forEach(tr => { const go = () => openEmployee(app, tr.dataset.id, show); tr.onclick = go; tr.onkeydown = e => { if (e.key === 'Enter') go(); }; });
    const n2 = $('#nE2', box); if (n2) n2.onclick = () => openEmployee(app, null, show);
  }
  async function organograma() {
    const r = await get('/people/org'), kids = new Map(), ids = new Set(r.rows.map(e => e.id));
    r.rows.forEach(e => { const k = e.manager_id && ids.has(e.manager_id) ? e.manager_id : ''; if (!kids.has(k)) kids.set(k, []); kids.get(k).push(e); });
    const node = (e, lvl) => `<div style="margin-left:${lvl * 22}px;border-left:${lvl ? '2px solid var(--border)' : '0'};padding:6px 0 6px ${lvl ? 12 : 0}px">
      <button class="card" data-id="${e.id}" style="display:inline-flex;gap:10px;align-items:center;padding:10px 14px;cursor:pointer;text-align:left"><b>${esc(e.name)}</b><span class="hint">${esc(e.position || 'Sem cargo')}${e.department ? ' · ' + esc(e.department) : ''}</span>${e.status !== 'active' ? badge(S.statuses[e.status], STONE[e.status]) : ''}</button>
      ${(kids.get(e.id) || []).map(c => node(c, lvl + 1)).join('')}</div>`;
    box.innerHTML = r.rows.length ? `<section class="card">${(kids.get('') || []).map(e => node(e, 0)).join('')}</section><p class="hint" style="margin-top:8px">Defina o "Gestor direto" de cada colaborador para montar o organograma.</p>` : empty('layers', 'Organograma vazio', 'Cadastre colaboradores e indique o gestor direto de cada um.');
    $$('[data-id]', box).forEach(b => b.onclick = () => openEmployee(app, b.dataset.id, show));
  }
  async function metas() {
    const r = await get('/people/goals?status=' + st.gst);
    box.innerHTML = `<div class="toolbar"><select class="select" id="gs" style="width:auto">${opts([['current', 'Em andamento'], ['past', 'Encerradas'], ['all', 'Todas']], st.gst)}</select><span class="grow"></span>${S.can.manage ? `<button class="btn primary sm" id="nG">${icon('plus')}Nova meta</button>` : ''}</div>
      ${r.rows.length ? `<div class="grid g3">${r.rows.map(g => `<button class="card" data-g="${g.id}" style="text-align:left;display:grid;gap:8px;cursor:${S.can.manage ? 'pointer' : 'default'}"><div class="row" style="justify-content:space-between;gap:6px"><b>${esc(g.title)}</b>${g.done ? badge('Atingida', 'success') : g.late ? badge('Não atingida', 'destructive') : ''}</div>
        <span class="hint">${esc(g.employee || 'Meta coletiva')} · até ${fmtDateFull(g.end_date)}</span>${bar(g.pct)}<span class="num">${gVal(g, g.current_value)} de ${gVal(g, g.target_value)} · ${g.pct}%</span></button>`).join('')}</div>`
        : empty('target', 'Nenhuma meta', 'Crie metas individuais ou coletivas com alvo e prazo.')}`;
    $('#gs', box).onchange = e => { st.gst = e.target.value; metas(); };
    const n = $('#nG', box); if (n) n.onclick = () => goalForm(null);
    if (S.can.manage) $$('[data-g]', box).forEach(b => b.onclick = () => goalForm(r.rows.find(g => g.id === b.dataset.g)));
  }
  function goalForm(g) {
    const isM = v => (g && g.unit === 'money' ? moneyVal(v) : v ?? '');
    const m = modal({ title: g ? 'Meta' : 'Nova meta', body: `<form id="gF" class="form-grid" novalidate>
      <label class="field full"><span>Meta *</span><input class="input" name="title" maxlength="160" value="${esc(g ? g.title : '')}"></label>
      <label class="field"><span>De quem</span><select class="select" name="employee_id">${opts([['', 'Coletiva (empresa)'], ...S.employees.map(e => [e.id, e.name])], g ? g.employee_id : '')}</select></label>
      <label class="field"><span>Tipo</span><select class="select" name="unit">${opts([['number', 'Quantidade'], ['money', 'Valor (R$)'], ['percent', 'Percentual']], g ? g.unit : 'number')}</select></label>
      <label class="field"><span>Alvo *</span><input class="input num" name="target" value="${esc(isM(g && g.target_value))}"></label>
      <label class="field"><span>Realizado</span><input class="input num" name="current" value="${esc(isM(g ? g.current_value : 0))}"></label>
      <label class="field"><span>Início</span><input class="input" type="date" name="start_date" value="${esc(g ? g.start_date : localToday().slice(0, 8) + '01')}"></label>
      <label class="field"><span>Fim</span><input class="input" type="date" name="end_date" value="${esc(g ? g.end_date : '')}"></label></form>`,
      actions: `${g ? `<button class="btn secondary" data-arcg>${icon('archive')}Arquivar</button>` : ''}<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Salvar</button>` });
    $('[data-ok]', m.el).onclick = async ev => {
      const f = $('#gF', m.el), money = f.unit.value === 'money', num = v => (money ? parseMoney(v) : String(v).trim() === '' ? null : Number(String(v).replace(/\./g, '').replace(',', '.')));
      const t = num(f.target.value), c = num(f.current.value) || 0;
      if (!t || Number.isNaN(t) || Number.isNaN(c) || !Number.isInteger(t) || !Number.isInteger(c)) return toast('Use números inteiros (ou valores em R$ no tipo Valor)', { tone: 'error' });
      const b = { title: f.title.value, employee_id: f.employee_id.value || null, unit: f.unit.value, target_value: t, current_value: c, start_date: f.start_date.value, end_date: f.end_date.value };
      busy(ev.currentTarget, true); try { if (g) await put('/people/goals/' + g.id, b); else await post('/people/goals', b); toast('Meta salva'); m.close(); metas(); } catch (x) { toastError(x); } finally { busy(ev.currentTarget, false); }
    };
    const a = $('[data-arcg]', m.el); if (a) a.onclick = async () => { try { await put('/people/goals/' + g.id, { archive: true }); toast('Meta arquivada'); m.close(); metas(); } catch (x) { toastError(x); } };
  }
  async function comissoes() {
    const r = await get('/people/commissions?status=' + st.cst);
    box.innerHTML = `<div class="toolbar"><select class="select" id="cs" style="width:auto">${opts([['pending', 'Pendentes'], ['paid', 'Pagos'], ['canceled', 'Cancelados'], ['all', 'Todos']], st.cst)}</select><span class="hint">Pendente: <b>${brl(r.pending_cents)}</b></span><span class="grow"></span><button class="btn primary sm" id="nC">${icon('plus')}Lançar</button></div>
      ${r.rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Colaborador</th><th>Descrição</th><th class="hm">Referência</th><th>Situação</th><th class="r">Valor</th><th></th></tr></thead><tbody>${r.rows.map(c => `<tr><td>${esc(c.employee)}</td><td>${badge(c.kind_label)} ${esc(c.description)}${c.base_cents !== null && c.rate_bp !== null ? `<div class="hint">${pctVal(c.rate_bp)}% de ${brl(c.base_cents)}</div>` : ''}</td><td class="hm">${fmtDateFull(c.reference_date)}</td>
        <td>${badge(c.status === 'paid' ? 'Pago' : c.status === 'pending' ? 'Pendente' : 'Cancelado', c.status === 'paid' ? 'success' : c.status === 'pending' ? 'warning' : 'neutral')}</td><td class="r num">${brl(c.amount_cents)}</td>
        <td class="r" style="white-space:nowrap">${c.status === 'pending' ? `<button class="btn primary sm" data-pay="${c.id}">Pagar</button> <button class="btn secondary sm" data-cancel="${c.id}">Cancelar</button>` : ''}</td></tr>`).join('')}</tbody></table></div>`
        : empty('dollar-sign', 'Nada por aqui', 'Lance comissões, repasses e bônus da equipe.')}`;
    $('#cs', box).onchange = e => { st.cst = e.target.value; comissoes(); };
    $('#nC', box).onclick = () => {
      const m = modal({ title: 'Lançar comissão ou repasse', body: `<form id="cF" class="form-grid" novalidate>
        <label class="field"><span>Colaborador *</span><select class="select" name="employee_id">${opts(S.employees.map(e => [e.id, e.name]), '')}</select></label>
        <label class="field"><span>Tipo</span><select class="select" name="kind">${opts(Object.entries(S.kinds), 'commission')}</select></label>
        <label class="field full"><span>Descrição *</span><input class="input" name="description" maxlength="200" placeholder="Ex.: Vendas de novembro"></label>
        <label class="field"><span>Referência</span><input class="input" type="date" name="reference_date" value="${localToday()}"></label>
        <label class="field"><span>Base (R$)</span><input class="input num" name="base" placeholder="Opcional"></label>
        <label class="field"><span>Percentual (%)</span><input class="input num" name="rate" placeholder="Opcional"></label>
        <label class="field"><span>Valor (R$)</span><input class="input num" name="amount" placeholder="Ou informe base e %"></label></form>`,
        actions: `<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Lançar</button>` });
      $('[data-ok]', m.el).onclick = async ev => {
        const f = $('#cF', m.el), base = parseMoney(f.base.value), rate = parsePct(f.rate.value), amount = parseMoney(f.amount.value);
        if ([base, rate, amount].some(Number.isNaN)) return toast('Valor inválido', { tone: 'error' });
        busy(ev.currentTarget, true);
        try { const r2 = await post('/people/commissions', { employee_id: f.employee_id.value, kind: f.kind.value, description: f.description.value, reference_date: f.reference_date.value, base_cents: base, rate_bp: rate, amount_cents: amount }); toast(`Lançado: ${brl(r2.amount_cents)}`); m.close(); comissoes(); }
        catch (x) { toastError(x); } finally { busy(ev.currentTarget, false); }
      };
    };
    $$('[data-pay]', box).forEach(b => b.onclick = () => {
      const m = modal({ title: 'Registrar pagamento', body: `<form id="pF" class="form-grid" novalidate><label class="field"><span>Data do pagamento</span><input class="input" type="date" name="date" value="${localToday()}"></label>
        ${S.can.finance ? `<label class="field"><span>Conta</span><select class="select" name="account_id">${opts(r.accounts.map(a => [a.id, a.name]), '')}</select></label><p class="hint full">Vira uma despesa paga no BOUT Finance.</p>` : '<p class="hint full">Ative o BOUT Finance para lançar a despesa automaticamente.</p>'}</form>`,
        actions: `<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Confirmar pagamento</button>` });
      $('[data-ok]', m.el).onclick = async ev => { const f = $('#pF', m.el); busy(ev.currentTarget, true); try { await post(`/people/commissions/${b.dataset.pay}/pay`, { date: f.date.value, account_id: f.account_id ? f.account_id.value : null }); toast('Pagamento registrado'); m.close(); changed(); comissoes(); } catch (x) { toastError(x); } finally { busy(ev.currentTarget, false); } };
    });
    $$('[data-cancel]', box).forEach(b => b.onclick = async () => { if (!await confirmDialog({ title: 'Cancelar lançamento', message: 'O lançamento fica cancelado e não será pago.', confirm: 'Cancelar lançamento', tone: 'destructive' })) return; try { await post(`/people/commissions/${b.dataset.cancel}/cancel`); comissoes(); } catch (x) { toastError(x); } });
  }
  async function cargos() {
    const list = S.positions;
    box.innerHTML = `<div class="toolbar"><span class="grow"></span>${S.can.manage ? `<button class="btn primary sm" id="nPo">${icon('plus')}Novo cargo</button>` : ''}</div>
      ${list.length ? `<div class="grid g3">${list.map(p => `<button class="card" data-p="${p.id}" style="text-align:left;display:grid;gap:6px;cursor:${S.can.manage ? 'pointer' : 'default'};${p.archived_at ? 'opacity:.55' : ''}"><b>${esc(p.name)}</b><span class="hint">${esc(p.department || 'Sem área')}${p.archived_at ? ' · arquivado' : ''}</span>${p.responsibilities ? `<span class="hint" style="white-space:pre-wrap">${esc(p.responsibilities.slice(0, 200))}</span>` : ''}</button>`).join('')}</div>`
        : empty('id-card', 'Nenhum cargo', 'Cadastre cargos com área, funções e responsabilidades.')}`;
    const form = p => {
      const m = modal({ title: p ? 'Cargo' : 'Novo cargo', body: `<form id="oF" class="form-grid" novalidate><label class="field"><span>Cargo *</span><input class="input" name="name" maxlength="100" value="${esc(p ? p.name : '')}"></label><label class="field"><span>Área</span><input class="input" name="department" maxlength="80" value="${esc(p ? p.department : '')}"></label>
        <label class="field full"><span>Funções (descrição)</span><textarea class="textarea" name="description" maxlength="2000">${esc(p ? p.description : '')}</textarea></label><label class="field full"><span>Responsabilidades</span><textarea class="textarea" name="responsibilities" maxlength="4000">${esc(p ? p.responsibilities : '')}</textarea></label></form>`,
        actions: `${p ? `<button class="btn secondary" data-arcp>${p.archived_at ? 'Restaurar' : 'Arquivar'}</button>` : ''}<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Salvar</button>` });
      $('[data-ok]', m.el).onclick = async ev => { const f = $('#oF', m.el), b = { name: f.name.value, department: f.department.value, description: f.description.value, responsibilities: f.responsibilities.value }; busy(ev.currentTarget, true); try { if (p) await put('/people/positions/' + p.id, b); else await post('/people/positions', b); toast('Cargo salvo'); m.close(); show(); } catch (x) { toastError(x); } finally { busy(ev.currentTarget, false); } };
      const a = $('[data-arcp]', m.el); if (a) a.onclick = async () => { try { await put('/people/positions/' + p.id, { archive: !p.archived_at }); m.close(); show(); } catch (x) { toastError(x); } };
    };
    const n = $('#nPo', box); if (n) n.onclick = () => form(null);
    if (S.can.manage) $$('[data-p]', box).forEach(b => b.onclick = () => form(list.find(p => p.id === b.dataset.p)));
  }
  $$('[data-tab]', root).forEach(b => b.onclick = () => { st.tab = b.dataset.tab; show(); });
  const n = $('#nE', root); if (n) n.onclick = () => openEmployee(app, null, show);
  await show();
}
