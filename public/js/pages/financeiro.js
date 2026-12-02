// BOUT Finance: resumo do mês, lançamentos (a pagar e a receber), fluxo de caixa, DRE gerencial, contas e categorias.
import { get, post, put } from '../api.js';
import { $, $$, esc, icon, empty, errorBox, skeleton, drawer, modal, toast, toastError, busy, opts, badge, fmtDate, fmtDateFull, localToday, confirmDialog } from '../ui.js';

/* ---------- dinheiro (sempre centavos inteiros) ---------- */
export const brl = c => (c === null || c === undefined ? '—' : (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
export function parseMoney(v) {
  let s = String(v ?? '').replace(/[R$\s]/g, '').trim();
  if (!s) return null;
  const neg = /^-|\($/.test(s) || /^\(/.test(s); s = s.replace(/[-()]/g, '');
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');           // 1.234,56
  else if ((s.match(/\./g) || []).length > 1) s = s.replace(/\./g, '');       // 1.234.567
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return NaN;
  const [i, d = ''] = s.split('.');
  const c = Number(i) * 100 + Number((d + '00').slice(0, 2));
  return neg ? -c : c;
}
const moneyVal = c => (c === null || c === undefined ? '' : (c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const KIND = { income: ['Receita', 'A receber', 'Recebido', 'Receber'], expense: ['Despesa', 'A pagar', 'Pago', 'Pagar'] };
const ST = { pending: ['Em aberto', 'neutral'], overdue: ['Atrasado', 'destructive'], paid: ['', 'success'], canceled: ['Cancelado', 'muted'] };
const stBadge = (e) => e.status === 'paid' ? badge(KIND[e.kind][2], 'success') : badge(ST[e.status][0], ST[e.status][1]);
const ACC = { bank: 'Conta bancária', cash: 'Caixa (dinheiro)', card: 'Cartão de crédito', wallet: 'Carteira digital', other: 'Outra' };
const monthName = m => new Date(m + '-15T12:00:00').toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
const changed = () => window.dispatchEvent(new CustomEvent('bout:data'));

let SETUP = null;
async function loadSetup(force) { if (!SETUP || force) SETUP = await get('/finance/setup'); return SETUP; }

/* ---------- formulário de lançamento ---------- */
export async function openEntryForm(app, { id = null, kind = 'expense', onSaved } = {}) {
  const { can } = app;
  let S; try { S = await loadSetup(true); } catch (e) { return toastError(e); }
  let e = { kind, due_date: localToday() };
  if (id) { try { e = await get('/finance/entries/' + id); } catch (x) { return toastError(x); } }
  kind = e.kind;
  const editable = can('finance.manage') && !e.canceled_at;
  const ro = editable ? '' : 'disabled';
  const accs = S.accounts.filter(a => !a.archived_at || a.id === e.account_id);
  const cats = S.categories.filter(c => c.kind === kind && (!c.archived_at || c.id === e.category_id));
  const ccs = S.cost_centers.filter(c => !c.archived_at || c.id === e.cost_center_id);
  const withCustomers = can('customers.view');
  let customerName = '';
  if (e.customer_id && withCustomers) { try { customerName = (await get('/customers/' + e.customer_id)).name; } catch (_) {} }
  const title = id ? e.description : kind === 'income' ? 'Nova receita (a receber)' : 'Nova despesa (a pagar)';
  const d = drawer({ title,
    body: `<form id="entF" class="form-grid" novalidate>
      ${id ? `<div class="full" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">${badge(KIND[kind][0], kind === 'income' ? 'success' : 'warning')}${stBadge(e)}${e.paid_date ? `<span class="hint">em ${fmtDateFull(e.paid_date)}${e.account_id ? ' · ' + esc((S.accounts.find(a => a.id === e.account_id) || {}).name || '') : ''}</span>` : ''}</div>` : ''}
      <label class="field full"><span>Descrição *</span><input class="input" name="description" value="${esc(e.description)}" maxlength="200" required ${ro} placeholder="${kind === 'income' ? 'Ex.: Venda para Maria' : 'Ex.: Aluguel da loja'}"></label>
      <label class="field"><span>Valor (R$) *</span><input class="input num" name="amount" inputmode="decimal" value="${moneyVal(e.amount_cents)}" placeholder="0,00" required ${ro}></label>
      <label class="field"><span>Vencimento *</span><input class="input" type="date" name="due_date" value="${esc(e.due_date)}" required ${ro}></label>
      <label class="field"><span>Categoria</span><select class="select" name="category_id" ${ro}>${opts([['', '—'], ...cats.map(c => [c.id, c.name])], e.category_id)}</select></label>
      <label class="field"><span>Conta</span><select class="select" name="account_id" ${ro}>${opts([['', '—'], ...accs.map(a => [a.id, a.name])], e.account_id)}</select></label>
      ${withCustomers ? `<label class="field full"><span>${kind === 'income' ? 'Cliente' : 'Cliente ligado (opcional)'}</span><input class="input" name="customer_name" list="custDl" value="${esc(customerName)}" placeholder="Digite para buscar" autocomplete="off" ${ro}><datalist id="custDl"></datalist><input type="hidden" name="customer_id" value="${esc(e.customer_id || '')}"></label>` : ''}
      <details class="full fin-more" ${e.competence_date && e.competence_date !== e.due_date || e.cost_center_id || e.document || e.notes ? 'open' : ''}><summary>Mais detalhes</summary><div class="form-grid" style="margin-top:12px">
        <label class="field"><span>Competência</span><input class="input" type="date" name="competence_date" value="${esc(e.competence_date && e.competence_date !== e.due_date ? e.competence_date : '')}" ${ro}><small class="hint">Mês a que o valor pertence (DRE). Vazio = vencimento.</small></label>
        <label class="field"><span>Centro de custo</span><select class="select" name="cost_center_id" ${ro}>${opts([['', '—'], ...ccs.map(c => [c.id, c.name])], e.cost_center_id)}</select></label>
        <label class="field"><span>Nº do documento</span><input class="input" name="document" value="${esc(e.document)}" maxlength="60" ${ro} placeholder="NF, boleto…"></label>
        <label class="field full"><span>Observações</span><textarea class="textarea" name="notes" maxlength="2000" ${ro}>${esc(e.notes)}</textarea></label>
      </div></details>
      ${!id && editable ? `
      <label class="field"><span>Repetir</span><select class="select" name="repeat_mode">${opts([['', 'Não repetir'], ['installments', 'Parcelar o valor'], ['monthly', 'Repetir todo mês']], '')}</select></label>
      <label class="field" id="repN" hidden><span id="repL">Quantas parcelas?</span><input class="input num" type="number" name="repeat_count" min="2" max="120" value="2"></label>
      <p class="hint full" id="repHint" hidden></p>
      <label class="check full"><input type="checkbox" name="paid" id="paidCb"> <span>${kind === 'income' ? 'Já recebi este valor' : 'Já paguei esta conta'}</span></label>
      <label class="field" id="paidD" hidden><span>Data</span><input class="input" type="date" name="paid_date" value="${localToday()}"></label>` : ''}
      ${e.group && e.group.length ? `<div class="full"><div class="field"><span>${e.group_kind === 'installment' ? 'Parcelas' : 'Repetições'}</span></div><div class="list">${e.group.map(g => `<div><span class="t1">${g.group_index}/${e.group_total} · ${fmtDateFull(g.due_date)}</span><b class="num">${brl(g.amount_cents)}</b>${g.canceled_at ? badge('Cancelado', 'muted') : g.paid_date ? badge(KIND[kind][2], 'success') : ''}</div>`).join('')}</div></div>` : ''}
    </form>`,
    footer: editable ? `${id ? `${e.paid_date ? `<button class="btn secondary" type="button" id="unpay">${icon('rotate-ccw')}Desfazer ${kind === 'income' ? 'recebimento' : 'pagamento'}</button>` : `<button class="btn secondary" type="button" id="pay">${icon('check')}${KIND[kind][3]}</button><button class="btn danger-ghost" type="button" id="cancel">${icon('archive')}Cancelar</button>`}` : ''}<span class="grow"></span><button class="btn secondary" data-close>Fechar</button><button class="btn primary" form="entF" id="es">Salvar</button>`
      : `${can('finance.manage') && e.canceled_at ? '<button class="btn secondary" type="button" id="restore">Restaurar</button>' : ''}<span class="grow"></span><button class="btn secondary" data-close>Fechar</button>` });
  const f = $('#entF', d.el);
  const done = msg => { d.close(); toast(msg, { tone: 'success' }); SETUP = null; changed(); onSaved && onSaved(); };
  // busca de clientes
  const cn = f.customer_name;
  if (cn) {
    let tm, map = new Map();
    cn.oninput = () => {
      f.customer_id.value = map.get(cn.value) || '';
      clearTimeout(tm); const q = cn.value.trim(); if (q.length < 2 || map.has(cn.value)) return;
      tm = setTimeout(async () => { try { const r = await get('/customers?q=' + encodeURIComponent(q)); map = new Map(r.rows.map(c => [c.name, c.id])); $('#custDl', d.el).innerHTML = r.rows.map(c => `<option value="${esc(c.name)}">`).join(''); f.customer_id.value = map.get(cn.value) || ''; } catch (_) {} }, 200);
    };
  }
  if (f.repeat_mode) {
    const hint = () => {
      const m = f.repeat_mode.value, n = parseInt(f.repeat_count.value, 10) || 0, v = parseMoney(f.amount.value);
      $('#repN', d.el).hidden = !m; $('#repHint', d.el).hidden = !m;
      $('#repL', d.el).textContent = m === 'installments' ? 'Quantas parcelas?' : 'Quantos meses?';
      if (m && n >= 2 && v > 0) $('#repHint', d.el).textContent = m === 'installments' ? `${n} parcelas mensais de cerca de ${brl(Math.floor(v / n))} (total ${brl(v)}).` : `${n} lançamentos mensais de ${brl(v)} (total ${brl(v * n)}).`;
    };
    f.repeat_mode.onchange = f.repeat_count.oninput = f.amount.oninput = hint;
    f.paid.onchange = () => { $('#paidD', d.el).hidden = !f.paid.checked; };
  }
  if (!editable) { const r = $('#restore', d.el); if (r) r.onclick = async () => { try { await post(`/finance/entries/${id}/cancel`, { restore: true }); done('Lançamento restaurado'); } catch (x) { toastError(x); } }; return; }
  f.onsubmit = async ev => {
    ev.preventDefault();
    const b = Object.fromEntries(new FormData(f)), btn = $('#es', d.el);
    const cents = parseMoney(b.amount);
    if (!b.description.trim()) return toast('Digite a descrição', { tone: 'error' });
    if (!(cents > 0)) return toast('Digite um valor válido, ex.: 1.250,00', { tone: 'error' });
    if (f.customer_name && f.customer_name.value.trim() && !b.customer_id) return toast('Escolha o cliente na lista (ou deixe em branco)', { tone: 'error' });
    const body = { kind, description: b.description, amount_cents: cents, due_date: b.due_date, competence_date: b.competence_date || null, category_id: b.category_id || null,
      account_id: b.account_id || null, cost_center_id: b.cost_center_id || null, customer_id: b.customer_id || null, document: b.document || null, notes: b.notes || null };
    if (!id) {
      if (b.repeat_mode) body.repeat = { mode: b.repeat_mode, count: parseInt(b.repeat_count, 10) };
      if (b.paid) { body.paid = true; body.paid_date = b.paid_date; if (!body.account_id) return toast('Escolha a conta em que o dinheiro ' + (kind === 'income' ? 'entrou' : 'saiu'), { tone: 'error' }); }
    }
    busy(btn, true);
    try { id ? await put('/finance/entries/' + id, body) : await post('/finance/entries', body); done(id ? 'Lançamento atualizado' : 'Lançamento criado'); }
    catch (x) { toastError(x); busy(btn, false); }
  };
  const pb = $('#pay', d.el); if (pb) pb.onclick = () => openPay(app, e, S, () => done(kind === 'income' ? 'Recebimento registrado' : 'Pagamento registrado'));
  const ub = $('#unpay', d.el); if (ub) ub.onclick = async () => {
    if (!(await confirmDialog({ title: 'Desfazer ' + (kind === 'income' ? 'recebimento' : 'pagamento') + '?', message: 'O lançamento volta a ficar em aberto e sai do saldo da conta.', confirm: 'Desfazer' }))) return;
    try { await post(`/finance/entries/${id}/unpay`, {}); done('Lançamento em aberto de novo'); } catch (x) { toastError(x); }
  };
  const cb = $('#cancel', d.el); if (cb) cb.onclick = async () => {
    let scope = 'one';
    if (e.group_id) {
      const m = modal({ title: 'Cancelar lançamento', body: `<p>Este lançamento faz parte de ${e.group_kind === 'installment' ? 'um parcelamento' : 'uma repetição mensal'}.</p>`,
        actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn secondary" data-s="one">Só este</button><button class="btn primary" data-s="open_in_group">Este e os próximos em aberto</button>' });
      scope = await new Promise(r => { m.el.addEventListener('click', ev => { const s = ev.target.closest('[data-s]'); if (s) { m.close(); r(s.dataset.s); } if (ev.target.closest('[data-close]')) r(null); }); });
      if (!scope) return;
    } else if (!(await confirmDialog({ title: 'Cancelar lançamento?', message: 'Ele sai dos totais e relatórios, mas continua no histórico (filtro "Cancelados") e pode ser restaurado.', confirm: 'Cancelar lançamento' }))) return;
    try { const r = await post(`/finance/entries/${id}/cancel`, { scope }); done(r.count > 1 ? `${r.count} lançamentos cancelados` : 'Lançamento cancelado'); } catch (x) { toastError(x); }
  };
}

function openPay(app, e, S, after) {
  const accs = S.accounts.filter(a => !a.archived_at);
  const m = modal({ title: e.kind === 'income' ? 'Registrar recebimento' : 'Registrar pagamento',
    body: `<p style="margin-bottom:14px"><b>${esc(e.description)}</b> · <span class="num">${brl(e.amount_cents)}</span></p><form id="payF" class="form-grid">
      <label class="field"><span>Data</span><input class="input" type="date" name="paid_date" value="${localToday()}" required></label>
      <label class="field"><span>Conta</span><select class="select" name="account_id" required>${opts([['', 'Escolha'], ...accs.map(a => [a.id, a.name])], e.account_id)}</select></label></form>`,
    actions: `<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="payF" id="pOk">${e.kind === 'income' ? 'Confirmar recebimento' : 'Confirmar pagamento'}</button>` });
  $('#payF', m.el).onsubmit = async ev => {
    ev.preventDefault(); const b = Object.fromEntries(new FormData(ev.target));
    if (!b.account_id) return toast('Escolha a conta', { tone: 'error' });
    busy($('#pOk', m.el), true);
    try { await post(`/finance/entries/${e.id}/pay`, b); m.close(); after(); } catch (x) { toastError(x); busy($('#pOk', m.el), false); }
  };
}

/* ---------- abas ---------- */
const TABS = [['resumo', 'Resumo', 'pie-chart'], ['lancamentos', 'Lançamentos', 'file-text'], ['fluxo', 'Fluxo de caixa', 'activity'], ['dre', 'DRE', 'bar-chart'], ['contas', 'Contas e categorias', 'wallet']];

export default async function render({ root, query, app, route }) {
  const { can } = app;
  const M = can('finance.manage');
  let tab = TABS.some(t => t[0] === query.get('aba')) ? query.get('aba') : 'resumo';
  root.innerHTML = `<div class="ph"><div><h2>${esc(app.label(route))}</h2><p>Contas a pagar e a receber, fluxo de caixa e resultado da empresa.</p></div>
    <div class="actions">${M ? `<button class="btn secondary" id="nIn">${icon('arrow-down-right')}Nova receita</button><button class="btn primary" id="nOut">${icon('arrow-up-right')}Nova despesa</button>` : ''}</div></div>
    <div class="seg fin-tabs" role="tablist" style="margin-bottom:18px">${TABS.map(([k, t, ic]) => `<button role="tab" data-tab="${k}" class="${k === tab ? 'on' : ''}">${icon(ic)}${t}</button>`).join('')}</div>
    <div id="fin">${skeleton(5)}</div>`;
  const box = $('#fin', root);
  let cleanupTab = null;
  const state = { month: localToday().slice(0, 7), kind: query.get('tipo') || '', status: query.get('status') || 'open', q: '', from: '', to: '', page: 1,
    cfGroup: 'day', cfFrom: '', cfTo: '', dreFrom: localToday().slice(0, 8) + '01', dreTo: localToday(), basis: 'competence' };

  async function show() {
    $$('[data-tab]', root).forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
    history.replaceState(null, '', `#/${route.path}?aba=${tab}`);
    box.innerHTML = skeleton(5);
    try { await ({ resumo, lancamentos, fluxo, dre, contas })[tab](); }
    catch (e) { box.innerHTML = errorBox(e); const r = $('[data-retry]', box); if (r) r.onclick = show; }
  }

  /* ----- Resumo ----- */
  async function resumo() {
    const s = await get('/finance/summary?month=' + state.month);
    const pct = (a, b) => (b ? Math.min(100, Math.round((a / b) * 100)) : 0);
    const g = s.goal, lst = (l, kind, emptyT) => l.length ? `<div class="list">${l.map(x => `<a href="#" data-open="${x.id}"><span class="t1">${esc(x.description)}${x.customer ? `<span class="hint"> · ${esc(x.customer)}</span>` : ''}</span><span class="hint">${fmtDate(x.due_date)}</span><b class="num ${kind === 'expense' ? '' : 'up'}">${brl(x.amount_cents)}</b></a>`).join('')}</div>` : `<p class="hint" style="padding:8px 0">${emptyT}</p>`;
    const mx = Math.max(1, ...s.top_expenses.map(x => x.cents));
    box.innerHTML = `<div class="toolbar"><label class="fin-inl"><span>Mês</span><input class="input" type="month" id="mon" value="${s.month}"></label><span class="hint">Previsto = pelo vencimento · Realizado = pago ou recebido no mês</span></div>
      <div class="dash">
        <section class="card kpi"><div class="l">${icon('arrow-down-right')}Receitas</div><div class="v num up">${brl(s.income.realized_cents)}</div><div class="d"><span>recebido de ${brl(s.income.forecast_cents)} previsto</span></div></section>
        <section class="card kpi"><div class="l">${icon('arrow-up-right')}Despesas</div><div class="v num">${brl(s.expense.realized_cents)}</div><div class="d"><span>pago de ${brl(s.expense.forecast_cents)} previsto</span></div></section>
        <section class="card kpi"><div class="l">${icon('trending-up')}Resultado do mês</div><div class="v num ${s.result_realized_cents < 0 ? 'dn' : ''}">${brl(s.result_realized_cents)}</div><div class="d"><span>previsto: ${brl(s.result_forecast_cents)}</span></div></section>
        <section class="card kpi"><div class="l">${icon('wallet')}Saldo nas contas</div><div class="v num ${s.balance_cents < 0 ? 'dn' : ''}">${brl(s.balance_cents)}</div><div class="d"><span>${s.accounts.length} conta${s.accounts.length > 1 ? 's' : ''} ativa${s.accounts.length > 1 ? 's' : ''}</span></div></section>
        ${s.income.overdue_count || s.expense.overdue_count ? `<div class="w4"><div class="callout warning">${icon('alert-triangle')}<span class="grow">${[s.expense.overdue_count ? `<b>${s.expense.overdue_count}</b> conta${s.expense.overdue_count > 1 ? 's' : ''} a pagar vencida${s.expense.overdue_count > 1 ? 's' : ''} (${brl(s.expense.overdue_cents)})` : '', s.income.overdue_count ? `<b>${s.income.overdue_count}</b> recebimento${s.income.overdue_count > 1 ? 's' : ''} em atraso (${brl(s.income.overdue_cents)})` : ''].filter(Boolean).join(' · ')}</span><button class="btn secondary sm" data-go="overdue">Ver atrasados</button></div></div>` : ''}
        <section class="card w2"><div class="card-h">${icon('target')}<h3>Metas de ${esc(monthName(s.month))}</h3>${M ? '<button class="btn ghost sm" id="goal" style="margin-left:auto">Definir metas</button>' : ''}</div>
          ${g.revenue_goal_cents || g.expense_limit_cents ? `<div class="prio">
            ${g.revenue_goal_cents ? `<div><span>Faturamento</span><span class="bar"><i style="width:${pct(s.income.realized_cents, g.revenue_goal_cents)}%;background:var(--success)"></i></span><b class="num">${pct(s.income.realized_cents, g.revenue_goal_cents)}%</b></div><p class="hint" style="margin:-4px 0 6px">${brl(s.income.realized_cents)} de ${brl(g.revenue_goal_cents)}</p>` : ''}
            ${g.expense_limit_cents ? `<div><span>Despesas</span><span class="bar"><i style="width:${pct(s.expense.realized_cents, g.expense_limit_cents)}%;background:${s.expense.realized_cents > g.expense_limit_cents ? 'var(--destructive)' : 'var(--warning)'}"></i></span><b class="num">${pct(s.expense.realized_cents, g.expense_limit_cents)}%</b></div><p class="hint" style="margin:-4px 0 0">${brl(s.expense.realized_cents)} de um limite de ${brl(g.expense_limit_cents)}${s.expense.realized_cents > g.expense_limit_cents ? ' · <b class="dn">limite ultrapassado</b>' : ''}</p>` : ''}
          </div>` : empty('target', 'Nenhuma meta para este mês', M ? 'Defina uma meta de faturamento e um limite de despesas.' : '')}</section>
        <section class="card w2"><div class="card-h">${icon('pie-chart')}<h3>Maiores despesas do mês</h3><span class="hint">por categoria</span></div>
          ${s.top_expenses.length ? `<div class="prio fin-bars">${s.top_expenses.map(x => `<div><span title="${esc(x.category)}">${esc(x.category)}</span><span class="bar"><i style="width:${(x.cents / mx) * 100}%"></i></span><b class="num">${brl(x.cents)}</b></div>`).join('')}</div>` : empty('pie-chart', 'Sem despesas neste mês')}</section>
        <section class="card w2"><div class="card-h">${icon('arrow-up-right')}<h3>A pagar</h3><a class="hint" href="#" data-go="pay">ver todas</a></div>
          ${s.overdue_payables.length ? `<div class="hint dn" style="margin-bottom:2px">Vencidas</div>${lst(s.overdue_payables, 'expense', '')}<div class="hint" style="margin:12px 0 2px">Próximas</div>` : ''}
          ${lst(s.next_payables, 'expense', 'Nenhuma conta a pagar pela frente.')}</section>
        <section class="card w2"><div class="card-h">${icon('arrow-down-right')}<h3>A receber</h3><a class="hint" href="#" data-go="rec">ver todos</a></div>
          ${s.overdue_receivables.length ? `<div class="hint dn" style="margin-bottom:2px">Em atraso</div>${lst(s.overdue_receivables, 'income', '')}<div class="hint" style="margin:12px 0 2px">Próximos</div>` : ''}
          ${lst(s.next_receivables, 'income', 'Nenhum recebimento pela frente.')}</section>
        <section class="card w4"><div class="card-h">${icon('wallet')}<h3>Saldo por conta</h3><a class="hint" href="#" data-tabgo="contas">gerenciar contas</a></div>
          <div class="list">${s.accounts.map(a => `<div><span class="t1">${esc(a.name)} <span class="hint">· ${ACC[a.kind]}</span></span><b class="num ${a.balance_cents < 0 ? 'dn' : ''}">${brl(a.balance_cents)}</b></div>`).join('')}</div></section>
      </div>`;
    $('#mon', box).onchange = e => { if (e.target.value) { state.month = e.target.value; show(); } };
    const gb = $('#goal', box); if (gb) gb.onclick = () => {
      const m = modal({ title: 'Metas de ' + monthName(s.month), body: `<form id="gF" class="form-grid">
        <label class="field"><span>Meta de faturamento (R$)</span><input class="input num" name="rev" inputmode="decimal" value="${moneyVal(g.revenue_goal_cents)}" placeholder="0,00"></label>
        <label class="field"><span>Limite de despesas (R$)</span><input class="input num" name="exp" inputmode="decimal" value="${moneyVal(g.expense_limit_cents)}" placeholder="0,00"></label>
        <p class="hint full">Deixe em branco para não usar. Faturamento conta o que foi recebido no mês.</p></form>`,
        actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="gF">Salvar metas</button>' });
      $('#gF', m.el).onsubmit = async ev => {
        ev.preventDefault(); const r = parseMoney(ev.target.rev.value), x = parseMoney(ev.target.exp.value);
        if (Number.isNaN(r) || Number.isNaN(x) || r < 0 || x < 0) return toast('Valor inválido', { tone: 'error' });
        try { await put('/finance/goals', { month: s.month, revenue_goal_cents: r, expense_limit_cents: x }); m.close(); toast('Metas salvas', { tone: 'success' }); show(); } catch (er) { toastError(er); }
      };
    };
  }

  /* ----- Lançamentos ----- */
  async function lancamentos() {
    if (!$('#lst', box)) {
      box.innerHTML = `<div class="toolbar">
        <div class="seg" id="fk">${[['', 'Todos'], ['income', 'A receber'], ['expense', 'A pagar']].map(([k, t]) => `<button data-k="${k}" class="${state.kind === k ? 'on' : ''}">${t}</button>`).join('')}</div>
        <div class="seg" id="fs">${[['open', 'Em aberto'], ['overdue', 'Atrasados'], ['paid', 'Pagos e recebidos'], ['all', 'Todos'], ['canceled', 'Cancelados']].map(([k, t]) => `<button data-s="${k}" class="${state.status === k ? 'on' : ''}">${t}</button>`).join('')}</div></div>
        <div class="toolbar"><input class="input" type="search" id="fq" placeholder="Buscar descrição, documento ou cliente" value="${esc(state.q)}">
          <label class="fin-inl"><span>De</span><input class="input" type="date" id="ff" value="${state.from}"></label>
          <label class="fin-inl"><span>Até</span><input class="input" type="date" id="ft" value="${state.to}"></label>
          <span class="grow"></span>${M ? `<button class="btn secondary sm" id="imp">${icon('upload')}Importar planilha</button>` : ''}<button class="btn secondary sm" id="exp">${icon('file-text')}Exportar CSV</button></div>
        <div id="lst">${skeleton(6)}</div>`;
      $('#fk', box).onclick = e => { const b = e.target.closest('[data-k]'); if (!b) return; state.kind = b.dataset.k; state.page = 1; $$('#fk button', box).forEach(x => x.classList.toggle('on', x === b)); list(); };
      $('#fs', box).onclick = e => { const b = e.target.closest('[data-s]'); if (!b) return; state.status = b.dataset.s; state.page = 1; $$('#fs button', box).forEach(x => x.classList.toggle('on', x === b)); list(); };
      let tm; $('#fq', box).oninput = e => { clearTimeout(tm); tm = setTimeout(() => { state.q = e.target.value.trim(); state.page = 1; list(); }, 250); };
      $('#ff', box).onchange = e => { state.from = e.target.value; state.page = 1; list(); };
      $('#ft', box).onchange = e => { state.to = e.target.value; state.page = 1; list(); };
      $('#exp', box).onclick = exportCsv;
      const ib = $('#imp', box); if (ib) ib.onclick = openImport;
    }
    await list();
  }
  const filterQs = () => `kind=${state.kind}&status=${state.status}&q=${encodeURIComponent(state.q)}&from=${state.from}&to=${state.to}`;
  async function list() {
    const L = $('#lst', box); if (!L) return;
    try {
      const r = await get(`/finance/entries?${filterQs()}&page=${state.page}`);
      if (!r.rows.length) { L.innerHTML = empty('file-text', 'Nenhum lançamento aqui', state.status === 'open' ? 'Contas em aberto aparecem nesta lista.' : 'Mude os filtros para ver outros lançamentos.', M && state.status === 'open' ? `<button class="btn primary" data-new="expense">${icon('plus')}Lançar despesa</button>` : ''); return; }
      L.innerHTML = `<div class="table-wrap"><table class="t"><thead><tr><th>${state.status === 'paid' ? 'Pago em' : 'Vencimento'}</th><th>Descrição</th><th class="hm">Conta</th><th class="r">Valor</th><th class="hm">Situação</th>${M ? '<th></th>' : ''}</tr></thead><tbody>
        ${r.rows.map(e => `<tr class="click" data-id="${e.id}" tabindex="0"><td class="num ${e.status === 'overdue' ? 'dn' : ''}">${fmtDateFull(state.status === 'paid' ? e.paid_date : e.due_date)}</td>
          <td><b style="font-weight:550">${esc(e.description)}</b><div class="hint">${[e.category, e.customer, e.document].filter(Boolean).map(esc).join(' · ') || (e.kind === 'income' ? 'Receita' : 'Despesa')}</div></td>
          <td class="sub hm">${esc(e.account || '—')}</td><td class="r num ${e.kind === 'income' ? 'up' : ''}" style="font-weight:600;white-space:nowrap">${e.kind === 'income' ? '+' : '−'} ${brl(e.amount_cents)}</td>
          <td class="hm">${stBadge(e)}</td>${M ? `<td class="r">${e.status === 'pending' || e.status === 'overdue' ? `<button class="btn secondary sm" data-pay="${e.id}">${KIND[e.kind][3]}</button>` : ''}</td>` : ''}</tr>`).join('')}
        </tbody></table></div>
        <div class="pager"><span>${r.total} lançamento${r.total > 1 ? 's' : ''} · entradas <b class="num up">${brl(r.income_cents)}</b> · saídas <b class="num">${brl(r.expense_cents)}</b></span>${r.pages > 1 ? `<button class="btn secondary sm" data-pg="-1" ${r.page <= 1 ? 'disabled' : ''}>Anterior</button><button class="btn secondary sm" data-pg="1" ${r.page >= r.pages ? 'disabled' : ''}>Próxima</button>` : ''}</div>`;
      L._rows = r.rows;
    } catch (e) { L.innerHTML = errorBox(e); const b = $('[data-retry]', L); if (b) b.onclick = list; }
  }
  async function exportCsv() {
    try {
      const r = await get(`/finance/entries?${filterQs()}&export=1`);
      const cell = v => { const s = String(v ?? ''); return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
      const lines = [['Tipo', 'Descrição', 'Valor', 'Vencimento', 'Competência', 'Pago em', 'Situação', 'Categoria', 'Conta', 'Centro de custo', 'Cliente', 'Documento'].join(';'),
        ...r.rows.map(e => [KIND[e.kind][0], e.description, moneyVal(e.kind === 'expense' ? -e.amount_cents : e.amount_cents), fmtDateFull(e.due_date), fmtDateFull(e.competence_date), e.paid_date ? fmtDateFull(e.paid_date) : '',
          e.status === 'paid' ? KIND[e.kind][2] : ST[e.status][0], e.category, e.account, e.cost_center, e.customer, e.document].map(cell).join(';'))];
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
      a.download = `financeiro-${localToday()}.csv`; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      toast(`${r.rows.length} lançamento${r.rows.length === 1 ? '' : 's'} exportado${r.rows.length === 1 ? '' : 's'}`, { tone: 'success' });
    } catch (e) { toastError(e); }
  }
  async function openImport() {
    const S = await loadSetup(true);
    const m = modal({ title: 'Importar planilha (CSV)', size: 'lg', body: `<div style="display:grid;gap:14px">
      <p class="hint">Salve a planilha como <b>CSV</b> (no Excel: Arquivo › Salvar como › CSV). Colunas reconhecidas pelo título: <b>data</b>, <b>descrição</b>, <b>valor</b> e, se tiver, <b>tipo</b> (receita/despesa), <b>categoria</b>, <b>pago</b> (sim/não) e <b>documento</b>. Sem coluna "tipo", valor negativo vira despesa. Linhas já importadas antes são ignoradas.</p>
      <input type="file" class="input" id="csv" accept=".csv,text/csv">
      <label class="field"><span>Conta (para lançamentos já pagos)</span><select class="select" id="iacc">${opts([['', '—'], ...S.accounts.filter(a => !a.archived_at).map(a => [a.id, a.name])], '')}</select></label>
      <div id="prev"></div></div>`,
      actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" id="iOk" disabled>Importar</button>' });
    let rows = [];
    $('#csv', m.el).onchange = async ev => {
      const file = ev.target.files[0]; if (!file) return;
      const text = await file.text();
      try { rows = parseCsv(text); } catch (e) { rows = []; $('#prev', m.el).innerHTML = `<div class="callout warning">${icon('alert-triangle')}<span>${esc(e.message)}</span></div>`; $('#iOk', m.el).disabled = true; return; }
      const bad = rows.filter(r => r.error);
      $('#prev', m.el).innerHTML = `<div class="callout">${icon('info')}<span><b>${rows.length - bad.length}</b> linha${rows.length - bad.length === 1 ? '' : 's'} pronta${rows.length - bad.length === 1 ? '' : 's'} para importar${bad.length ? ` · <b class="dn">${bad.length}</b> com problema (ex.: linha ${bad[0].line}: ${esc(bad[0].error)})` : ''}.</span></div>
        ${rows.filter(r => !r.error).slice(0, 5).map(r => `<div class="hint">${fmtDateFull(r.date)} · ${esc(r.description)} · ${r.kind === 'income' ? '+' : '−'} ${brl(r.amount_cents)}${r.category ? ' · ' + esc(r.category) : ''}</div>`).join('')}`;
      $('#iOk', m.el).disabled = !(rows.length - bad.length);
    };
    $('#iOk', m.el).onclick = async () => {
      const good = rows.filter(r => !r.error), btn = $('#iOk', m.el);
      if (good.some(r => r.paid) && !$('#iacc', m.el).value) return toast('Escolha a conta para os lançamentos já pagos', { tone: 'error' });
      busy(btn, true);
      try {
        let created = 0, dup = 0, errs = [];
        for (let i = 0; i < good.length; i += 2000) {
          const r = await post('/finance/import', { account_id: $('#iacc', m.el).value || null, rows: good.slice(i, i + 2000) });
          created += r.created; dup += r.duplicates; errs = errs.concat(r.errors);
        }
        m.close(); SETUP = null; changed();
        toast(`${created} importado${created === 1 ? '' : 's'}${dup ? ` · ${dup} já existia${dup === 1 ? '' : 'm'}` : ''}${errs.length ? ` · ${errs.length} com erro` : ''}`, { tone: errs.length ? 'error' : 'success', timeout: 7000 });
        list();
      } catch (e) { toastError(e); busy(btn, false); }
    };
  }

  /* ----- Fluxo de caixa ----- */
  async function fluxo() {
    const t = localToday();
    if (!state.cfFrom) { state.cfFrom = t.slice(0, 8) + '01'; const d = new Date(t + 'T12:00:00'); state.cfTo = new Date(d.getFullYear(), d.getMonth() + 1, 0, 12).toISOString().slice(0, 10); }
    const r = await get(`/finance/cashflow?group=${state.cfGroup}&from=${state.cfFrom}&to=${state.cfTo}`);
    const rows = r.rows, mx = Math.max(1, ...rows.map(x => Math.max(x.income_cents + x.projected_income_cents, x.expense_cents + x.projected_expense_cents)));
    const lbl = k => state.cfGroup === 'month' ? new Date(k + '-15T12:00:00').toLocaleDateString('pt-BR', { month: 'short', year: '2-digit' }).replace('.', '') : fmtDate(k);
    const step = Math.max(1, Math.ceil(rows.length / 12));
    const minBal = rows.reduce((a, x) => (a === null || x.balance_cents < a.balance_cents ? x : a), null);
    const tot = k => rows.reduce((a, x) => a + x[k], 0);
    box.innerHTML = `<div class="toolbar"><div class="seg" id="cg">${[['day', 'Por dia'], ['month', 'Por mês']].map(([k, l]) => `<button data-g="${k}" class="${state.cfGroup === k ? 'on' : ''}">${l}</button>`).join('')}</div>
        <label class="fin-inl"><span>De</span><input class="input" type="date" id="cf" value="${r.from}"></label>
        <label class="fin-inl"><span>Até</span><input class="input" type="date" id="ct" value="${r.to}"></label>
        <span class="hint">Até hoje: realizado. Depois: projetado pelo que está em aberto (atrasados contam hoje).</span></div>
      <div class="dash" style="margin-bottom:16px">
        <section class="card kpi"><div class="l">Saldo inicial</div><div class="v num">${brl(r.start_balance_cents)}</div><div class="d"><span>em ${fmtDateFull(r.from)}</span></div></section>
        <section class="card kpi"><div class="l">Entradas</div><div class="v num up">${brl(tot('income_cents') + tot('projected_income_cents'))}</div><div class="d"><span>${brl(tot('projected_income_cents'))} ainda a receber</span></div></section>
        <section class="card kpi"><div class="l">Saídas</div><div class="v num">${brl(tot('expense_cents') + tot('projected_expense_cents'))}</div><div class="d"><span>${brl(tot('projected_expense_cents'))} ainda a pagar</span></div></section>
        <section class="card kpi"><div class="l">Saldo final previsto</div><div class="v num ${rows.length && rows[rows.length - 1].balance_cents < 0 ? 'dn' : ''}">${brl(rows.length ? rows[rows.length - 1].balance_cents : r.start_balance_cents)}</div><div class="d">${minBal && minBal.balance_cents < 0 ? `<span class="dn">${icon('alert-triangle')}fica negativo em ${lbl(minBal.key)}</span>` : '<span>sem saldo negativo no período</span>'}</div></section>
      </div>
      <section class="card" style="margin-bottom:16px"><div class="card-h">${icon('activity')}<h3>Entradas e saídas</h3><span class="hint"><i class="cf-dot in"></i>entradas <i class="cf-dot out"></i>saídas <i class="cf-dot proj"></i>projetado</span></div>
        ${rows.some(x => x.income_cents || x.expense_cents || x.projected_income_cents || x.projected_expense_cents) ? `<div class="cf-chart" role="img" aria-label="Gráfico de entradas e saídas">${rows.map((x, i) => `<div title="${lbl(x.key)} · entradas ${brl(x.income_cents + x.projected_income_cents)} · saídas ${brl(x.expense_cents + x.projected_expense_cents)} · saldo ${brl(x.balance_cents)}"><span class="pair"><span class="col in"><i style="height:${(x.income_cents / mx) * 100}%"></i><i class="proj" style="height:${(x.projected_income_cents / mx) * 100}%"></i></span><span class="col out"><i style="height:${(x.expense_cents / mx) * 100}%"></i><i class="proj" style="height:${(x.projected_expense_cents / mx) * 100}%"></i></span></span><small>${i % step === 0 ? lbl(x.key) : '&nbsp;'}</small></div>`).join('')}</div>` : empty('activity', 'Sem movimento no período')}</section>
      <div class="table-wrap"><table class="t"><thead><tr><th>${state.cfGroup === 'month' ? 'Mês' : 'Dia'}</th><th class="r">Entradas</th><th class="r">Saídas</th><th class="r">Saldo</th></tr></thead><tbody>
        ${rows.filter(x => state.cfGroup === 'month' || x.income_cents || x.expense_cents || x.projected_income_cents || x.projected_expense_cents).map(x => `<tr><td>${lbl(x.key)}${x.key > r.today.slice(0, state.cfGroup === 'month' ? 7 : 10) ? ' <span class="hint">projetado</span>' : ''}</td><td class="r num up">${brl(x.income_cents + x.projected_income_cents)}</td><td class="r num">${brl(x.expense_cents + x.projected_expense_cents)}</td><td class="r num ${x.balance_cents < 0 ? 'dn' : ''}" style="font-weight:600">${brl(x.balance_cents)}</td></tr>`).join('') || `<tr><td colspan="4" class="sub">Sem movimento no período.</td></tr>`}
      </tbody></table></div>`;
    $('#cg', box).onclick = e => { const b = e.target.closest('[data-g]'); if (!b) return; state.cfGroup = b.dataset.g; if (state.cfGroup === 'month') { const y = localToday().slice(0, 4); state.cfFrom = y + '-01-01'; state.cfTo = y + '-12-31'; } else state.cfFrom = ''; show(); };
    $('#cf', box).onchange = e => { if (e.target.value) { state.cfFrom = e.target.value; show(); } };
    $('#ct', box).onchange = e => { if (e.target.value) { state.cfTo = e.target.value; show(); } };
  }

  /* ----- DRE gerencial ----- */
  async function dre() {
    const r = await get(`/finance/dre?from=${state.dreFrom}&to=${state.dreTo}&basis=${state.basis}`);
    const pct = c => (r.revenue_cents > 0 ? ` <span class="hint">${(Math.round((c / r.revenue_cents) * 1000) / 10).toLocaleString('pt-BR')}%</span>` : '');
    const line = (label, c, cls = '', sub = false) => `<tr class="${cls}"><td style="${sub ? 'padding-left:30px;color:var(--muted-foreground)' : ''}">${label}</td><td class="r num">${brl(c)}${pct(Math.abs(c))}</td></tr>`;
    box.innerHTML = `<div class="toolbar"><div class="seg" id="db">${[['competence', 'Competência'], ['cash', 'Caixa']].map(([k, l]) => `<button data-b="${k}" class="${state.basis === k ? 'on' : ''}">${l}</button>`).join('')}</div>
        <label class="fin-inl"><span>De</span><input class="input" type="date" id="df" value="${r.from}"></label>
        <label class="fin-inl"><span>Até</span><input class="input" type="date" id="dt" value="${r.to}"></label>
        <span class="hint">${state.basis === 'cash' ? 'Caixa: pelo dia em que o dinheiro entrou ou saiu.' : 'Competência: pelo mês a que o valor pertence (pago ou não).'}</span></div>
      ${r.revenue_cents || r.variable_cents || r.fixed_cents ? `<div class="dash" style="margin-bottom:16px">
        <section class="card kpi"><div class="l">Margem de contribuição</div><div class="v num">${r.contribution_margin_pct === null ? '—' : r.contribution_margin_pct.toLocaleString('pt-BR') + '%'}</div><div class="d"><span>${brl(r.contribution_margin_cents)}</span></div></section>
        <section class="card kpi"><div class="l">Resultado</div><div class="v num ${r.result_cents < 0 ? 'dn' : 'up'}">${brl(r.result_cents)}</div><div class="d"><span>${r.result_pct === null ? '' : r.result_pct.toLocaleString('pt-BR') + '% da receita'}</span></div></section>
        <section class="card kpi w2"><div class="l">Ponto de equilíbrio</div><div class="v num">${r.break_even_cents === null ? '—' : brl(r.break_even_cents)}</div><div class="d"><span>${r.break_even_cents === null ? 'É preciso ter receita com margem positiva para calcular.' : 'faturamento necessário no período para cobrir as despesas fixas com a margem atual'}</span></div></section></div>
      <div class="table-wrap"><table class="t fin-dre"><tbody>
        ${line('<b>Receita bruta</b>', r.revenue_cents, 'tot')}${r.income.map(x => line(esc(x.category), x.cents, '', true)).join('')}
        ${line('<b>(−) Custos variáveis</b>', -r.variable_cents, 'tot')}${r.variable.map(x => line(esc(x.category), -x.cents, '', true)).join('')}
        ${line('<b>= Margem de contribuição</b>', r.contribution_margin_cents, 'res')}
        ${line('<b>(−) Despesas fixas</b>', -r.fixed_cents, 'tot')}${r.fixed.map(x => line(esc(x.category), -x.cents, '', true)).join('')}
        ${line('<b>= Resultado do período</b>', r.result_cents, 'res ' + (r.result_cents < 0 ? 'neg' : ''))}
      </tbody></table></div><p class="hint" style="margin-top:10px">Categorias de despesa marcadas como <b>variáveis</b> entram nos custos variáveis; as demais, nas despesas fixas. Ajuste em Contas e categorias.</p>`
      : empty('bar-chart', 'Sem lançamentos no período', 'A DRE é montada a partir das receitas e despesas lançadas.')}`;
    $('#db', box).onclick = e => { const b = e.target.closest('[data-b]'); if (!b) return; state.basis = b.dataset.b; show(); };
    $('#df', box).onchange = e => { if (e.target.value) { state.dreFrom = e.target.value; show(); } };
    $('#dt', box).onchange = e => { if (e.target.value) { state.dreTo = e.target.value; show(); } };
  }

  /* ----- Contas, categorias, centros de custo e transferências ----- */
  async function contas() {
    const S = await loadSetup(true);
    const act = (path, x) => M ? `<button class="icon-btn" data-ed="${path}|${x.id}" aria-label="Editar">${icon('edit')}</button><button class="icon-btn" data-ar="${path}|${x.id}|${x.archived_at ? 1 : 0}" aria-label="${x.archived_at ? 'Restaurar' : 'Arquivar'}" title="${x.archived_at ? 'Restaurar' : 'Arquivar'}">${icon(x.archived_at ? 'rotate-ccw' : 'archive')}</button>` : '';
    const catList = kind => S.categories.filter(c => c.kind === kind).map(c => `<div class="${c.archived_at ? 'muted-row' : ''}"><span class="t1">${esc(c.name)}</span>${kind === 'expense' ? badge(c.nature === 'variable' ? 'Variável' : 'Fixa', c.nature === 'variable' ? 'accent' : 'neutral') : ''}${c.archived_at ? badge('Arquivada', 'muted') : ''}${act('categories', c)}</div>`).join('');
    box.innerHTML = `<div class="dash">
      <section class="card w4"><div class="card-h">${icon('wallet')}<h3>Contas</h3>${M ? `<button class="btn secondary sm" id="tr" style="margin-left:auto">${icon('arrow-up-right')}Transferir</button><button class="btn primary sm" data-add="accounts">${icon('plus')}Nova conta</button>` : ''}</div>
        <div class="list">${S.accounts.map(a => `<div class="${a.archived_at ? 'muted-row' : ''}"><span class="t1"><b style="font-weight:550">${esc(a.name)}</b> <span class="hint">· ${ACC[a.kind]}${a.archived_at ? ' · arquivada' : ''}</span></span><b class="num ${a.balance_cents < 0 ? 'dn' : ''}">${brl(a.balance_cents)}</b>${act('accounts', a)}</div>`).join('')}</div>
        ${S.transfers.length ? `<details style="margin-top:12px"><summary class="hint">Transferências recentes</summary><div class="list">${S.transfers.map(t => `<div class="${t.canceled_at ? 'muted-row' : ''}"><span class="t1">${fmtDateFull(t.date)} · ${esc(t.from_name)} → ${esc(t.to_name)}${t.description ? ' · ' + esc(t.description) : ''}</span><b class="num">${brl(t.amount_cents)}</b>${t.canceled_at ? badge('Cancelada', 'muted') : M ? `<button class="btn ghost sm" data-trc="${t.id}">Cancelar</button>` : ''}</div>`).join('')}</div></details>` : ''}</section>
      <section class="card w2"><div class="card-h">${icon('arrow-down-right')}<h3>Categorias de receita</h3>${M ? `<button class="btn ghost sm" data-add="categories|income" style="margin-left:auto">${icon('plus')}Nova</button>` : ''}</div><div class="list">${catList('income')}</div></section>
      <section class="card w2"><div class="card-h">${icon('arrow-up-right')}<h3>Categorias de despesa</h3>${M ? `<button class="btn ghost sm" data-add="categories|expense" style="margin-left:auto">${icon('plus')}Nova</button>` : ''}</div><div class="list">${catList('expense')}</div></section>
      <section class="card w2"><div class="card-h">${icon('layers')}<h3>Centros de custo</h3>${M ? `<button class="btn ghost sm" data-add="cost-centers" style="margin-left:auto">${icon('plus')}Novo</button>` : ''}</div>
        ${S.cost_centers.length ? `<div class="list">${S.cost_centers.map(c => `<div class="${c.archived_at ? 'muted-row' : ''}"><span class="t1">${esc(c.name)}</span>${c.archived_at ? badge('Arquivado', 'muted') : ''}${act('cost-centers', c)}</div>`).join('')}</div>` : '<p class="hint">Opcional: separe resultados por área, projeto ou loja.</p>'}</section>
    </div>`;
  }
  function openSimple(path, item, kind) {
    const isAcc = path === 'accounts', isCat = path === 'categories';
    const k = item ? item.kind : kind;
    const m = modal({ title: (item ? 'Editar ' : 'Nova ') + (isAcc ? 'conta' : isCat ? (k === 'income' ? 'categoria de receita' : 'categoria de despesa') : 'centro de custo'),
      body: `<form id="sF" class="form-grid">
        <label class="field full"><span>Nome *</span><input class="input" name="name" value="${esc(item && item.name)}" maxlength="80" required></label>
        ${isAcc ? `<label class="field"><span>Tipo</span><select class="select" name="kind">${opts(Object.entries(ACC), item ? item.kind : 'bank')}</select></label>
          <label class="field"><span>Saldo inicial (R$)</span><input class="input num" name="opening" inputmode="decimal" value="${moneyVal(item ? item.opening_balance_cents : 0)}"><small class="hint">Saldo no dia em que começou a usar. Pode ser negativo.</small></label>` : ''}
        ${isCat && k === 'expense' ? `<label class="field full"><span>Natureza</span><select class="select" name="nature">${opts([['fixed', 'Fixa (aluguel, salários…)'], ['variable', 'Variável (impostos, comissões, mercadoria…)']], item ? item.nature || 'fixed' : 'fixed')}</select></label>` : ''}
      </form>`,
      actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="sF" id="sOk">Salvar</button>' });
    $('#sF', m.el).onsubmit = async ev => {
      ev.preventDefault(); const b = Object.fromEntries(new FormData(ev.target)), body = { name: b.name };
      if (isAcc) { const o = parseMoney(b.opening); if (Number.isNaN(o)) return toast('Saldo inicial inválido', { tone: 'error' }); body.kind = b.kind; body.opening_balance_cents = o || 0; }
      if (isCat) { body.kind = k; if (b.nature) body.nature = b.nature; }
      busy($('#sOk', m.el), true);
      try { item ? await put(`/finance/${path}/${item.id}`, body) : await post(`/finance/${path}`, body); m.close(); toast('Salvo', { tone: 'success' }); SETUP = null; show(); }
      catch (x) { toastError(x); busy($('#sOk', m.el), false); }
    };
  }
  function openTransfer() {
    const accs = SETUP.accounts.filter(a => !a.archived_at);
    if (accs.length < 2) return toast('Cadastre pelo menos duas contas para transferir', { tone: 'error' });
    const m = modal({ title: 'Transferir entre contas', body: `<form id="tF" class="form-grid">
      <label class="field"><span>De</span><select class="select" name="from_account_id">${opts(accs.map(a => [a.id, a.name]), accs[0].id)}</select></label>
      <label class="field"><span>Para</span><select class="select" name="to_account_id">${opts(accs.map(a => [a.id, a.name]), accs[1].id)}</select></label>
      <label class="field"><span>Valor (R$)</span><input class="input num" name="amount" inputmode="decimal" placeholder="0,00" required></label>
      <label class="field"><span>Data</span><input class="input" type="date" name="date" value="${localToday()}"></label>
      <label class="field full"><span>Descrição</span><input class="input" name="description" maxlength="200" placeholder="Ex.: Depósito do caixa"></label></form>
      <p class="hint" style="margin-top:10px">Transferências mudam o saldo das contas, mas não entram como receita nem despesa.</p>`,
      actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="tF" id="tOk">Transferir</button>' });
    $('#tF', m.el).onsubmit = async ev => {
      ev.preventDefault(); const b = Object.fromEntries(new FormData(ev.target)), v = parseMoney(b.amount);
      if (!(v > 0)) return toast('Valor inválido', { tone: 'error' });
      busy($('#tOk', m.el), true);
      try { await post('/finance/transfers', { ...b, amount_cents: v }); m.close(); toast('Transferência registrada', { tone: 'success' }); SETUP = null; show(); }
      catch (x) { toastError(x); busy($('#tOk', m.el), false); }
    };
  }

  root.addEventListener('click', async e => {
    const tb = e.target.closest('[data-tab]'); if (tb) { tab = tb.dataset.tab; return show(); }
    if (e.target.closest('#nIn')) return openEntryForm(app, { kind: 'income' });
    if (e.target.closest('#nOut')) return openEntryForm(app, { kind: 'expense' });
    const nw = e.target.closest('[data-new]'); if (nw) return openEntryForm(app, { kind: nw.dataset.new });
    const op = e.target.closest('[data-open]'); if (op) { e.preventDefault(); return openEntryForm(app, { id: op.dataset.open }); }
    const go = e.target.closest('[data-go]');
    if (go) { e.preventDefault(); const g = go.dataset.go; state.kind = g === 'pay' ? 'expense' : g === 'rec' ? 'income' : ''; state.status = g === 'overdue' ? 'overdue' : 'open'; state.page = 1; tab = 'lancamentos'; box.innerHTML = ''; return show(); }
    const tg = e.target.closest('[data-tabgo]'); if (tg) { e.preventDefault(); tab = tg.dataset.tabgo; return show(); }
    const pay = e.target.closest('[data-pay]');
    if (pay) { e.stopPropagation(); const row = ($('#lst', box)._rows || []).find(r => r.id === pay.dataset.pay); const S = await loadSetup(); return openPay(app, row, S, () => { toast(row.kind === 'income' ? 'Recebimento registrado' : 'Pagamento registrado', { tone: 'success' }); SETUP = null; changed(); }); }
    const pg = e.target.closest('[data-pg]'); if (pg) { state.page += Number(pg.dataset.pg); return list(); }
    const tr = e.target.closest('tr[data-id]'); if (tr) return openEntryForm(app, { id: tr.dataset.id });
    const add = e.target.closest('[data-add]'); if (add) { const [p, k] = add.dataset.add.split('|'); return openSimple(p, null, k); }
    const ed = e.target.closest('[data-ed]');
    if (ed) { const [p, id] = ed.dataset.ed.split('|'); const list_ = p === 'accounts' ? SETUP.accounts : p === 'categories' ? SETUP.categories : SETUP.cost_centers; return openSimple(p, list_.find(x => x.id === id)); }
    const ar = e.target.closest('[data-ar]');
    if (ar) {
      const [p, id, archived] = ar.dataset.ar.split('|'), restore = archived === '1';
      if (!restore && !(await confirmDialog({ title: 'Arquivar?', message: 'Some das listas de escolha, mas os lançamentos antigos continuam ligados. Você pode restaurar depois.', confirm: 'Arquivar' }))) return;
      try { await post(`/finance/${p}/${id}/archive`, { restore }); SETUP = null; show(); } catch (x) { toastError(x); }
      return;
    }
    if (e.target.closest('#tr')) return openTransfer();
    const trc = e.target.closest('[data-trc]');
    if (trc) { if (!(await confirmDialog({ title: 'Cancelar transferência?', message: 'Os saldos das duas contas voltam ao que eram.', confirm: 'Cancelar transferência' }))) return; try { await post(`/finance/transfers/${trc.dataset.trc}/cancel`, {}); SETUP = null; show(); } catch (x) { toastError(x); } }
  });
  root.addEventListener('keydown', e => { const tr = e.target.closest('tr[data-id]'); if (tr && e.key === 'Enter') openEntryForm(app, { id: tr.dataset.id }); });
  const onData = () => { if (tab === 'lancamentos') list(); else show(); };
  window.addEventListener('bout:data', onData);
  await show();
  if (M && query.get('novo')) openEntryForm(app, { kind: query.get('novo') === 'receita' ? 'income' : 'expense' });
  return () => { window.removeEventListener('bout:data', onData); cleanupTab && cleanupTab(); };
}

/* ---------- leitura de CSV (aceita ; ou , e aspas) ---------- */
function parseCsv(text) {
  text = text.replace(/^﻿/, '');
  const first = text.split(/\r?\n/)[0] || '';
  const sep = (first.match(/;/g) || []).length >= (first.match(/,/g) || []).length ? ';' : ',';
  const rows = []; let cur = [''], q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cur[cur.length - 1] += '"'; i++; } else q = false; } else cur[cur.length - 1] += ch; }
    else if (ch === '"') q = true;
    else if (ch === sep) cur.push('');
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; rows.push(cur); cur = ['']; }
    else cur[cur.length - 1] += ch;
  }
  if (cur.length > 1 || cur[0]) rows.push(cur);
  const data = rows.filter(r => r.some(c => c.trim()));
  if (data.length < 2) throw new Error('A planilha precisa ter uma linha de títulos e pelo menos uma linha de dados.');
  const norm = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  const head = data[0].map(norm);
  const col = (...names) => head.findIndex(h => names.some(n => h === n || h.startsWith(n)));
  const C = { date: col('data', 'vencimento', 'date'), desc: col('descricao', 'historico', 'description'), val: col('valor', 'value', 'amount'), kind: col('tipo', 'natureza'), cat: col('categoria'), paid: col('pago', 'situacao', 'status'), doc: col('documento', 'doc', 'nf') };
  if (C.date < 0 || C.desc < 0 || C.val < 0) throw new Error('Não encontrei as colunas "data", "descrição" e "valor" na primeira linha.');
  if (data.length - 1 > 10000) throw new Error('Planilha muito grande: importe até 10.000 linhas por vez.');
  return data.slice(1).map((r, i) => {
    const line = i + 2, g = k => (C[k] >= 0 ? (r[C[k]] || '').trim() : '');
    let date = g('date'); const m = date.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
    if (m) date = `${m[3].length === 2 ? '20' + m[3] : m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { line, error: 'data inválida' };
    const v = parseMoney(g('val')); if (v === null || Number.isNaN(v) || v === 0) return { line, error: 'valor inválido' };
    const t = norm(g('kind'));
    const kind = t ? (/^(receita|entrada|credito|income|r$)/.test(t) ? 'income' : /^(despesa|saida|debito|expense|d$)/.test(t) ? 'expense' : null) : v < 0 ? 'expense' : 'income';
    if (!kind) return { line, error: 'tipo deve ser receita ou despesa' };
    const desc = g('desc'); if (!desc) return { line, error: 'descrição vazia' };
    const p = norm(g('paid'));
    return { line, kind, date, description: desc.slice(0, 200), amount_cents: Math.abs(v), category: g('cat') || null, paid: /^(sim|s|pago|paga|recebido|recebida|yes|1|quitado)$/.test(p), document: g('doc') || null };
  });
}
