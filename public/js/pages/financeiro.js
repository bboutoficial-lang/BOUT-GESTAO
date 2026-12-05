// BOUT Finance: resumo do mês, lançamentos (a pagar e a receber), fluxo de caixa, DRE gerencial, contas e categorias.
import { get, post, put } from '../api.js';
import { listView, downloadCsv, printList } from '../listview.js';
import { delBtn, bindDelete } from '../trash.js';
import { openNfImport, readBoleto, printGrouped, printReceipts } from './fin-nf.js';
import { teamFinance, teamRules, teamClosings } from './equipe.js';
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

/* ---------- formulário de conta a pagar / a receber ---------- */
function quickContact(inc, f) {
  const m = modal({ title: inc ? 'Cadastrar cliente' : 'Cadastrar fornecedor', size: 'sm', body: `<form id="qcF" class="form-grid"><label class="field full"><span>Nome ou razão social *</span><input class="input" name="name" maxlength="120" value="${esc(f.customer_name.value || '')}"></label>
    <label class="field full"><span>CPF ou CNPJ</span><input class="input" name="document" inputmode="numeric" maxlength="18"></label><label class="field"><span>Telefone</span><input class="input" name="phone" inputmode="tel" maxlength="30"></label><label class="field"><span>E-mail</span><input class="input" type="email" name="email" maxlength="120"></label></form>`,
    actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" id="qcOk">Cadastrar</button>' });
  $('#qcOk', m.el).onclick = async ev => { const q = $('#qcF', m.el), doc = q.document.value.replace(/\D/g, ''); if (q.name.value.trim().length < 2) return toast('Digite o nome', { tone: 'error' });
    busy(ev.currentTarget, true);
    try { const r = await post('/customers', { name: q.name.value.trim(), kind: doc.length === 14 ? 'pj' : 'pf', document: doc || null, phone: q.phone.value || null, email: q.email.value || null });
      f.customer_name.value = q.name.value.trim(); f.customer_id.value = r.id; m.close(); toast(inc ? 'Cliente cadastrado' : 'Fornecedor cadastrado', { tone: 'success' }); }
    catch (x) { toastError(x); busy(ev.currentTarget, false); } };
}
const pctIn = v => { const s = String(v ?? '').trim().replace(',', '.'); if (!s) return null; const n = Number(s); return Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n * 100) : NaN; };
const pctOut = bp => (bp === null || bp === undefined ? '' : (bp / 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 }));
function readFile(file) {
  return new Promise((res, rej) => {
    if (file.size > 3 * 1024 * 1024) return rej(new Error('Arquivo maior que 3 MB'));
    const r = new FileReader(); r.onerror = () => rej(new Error('Não foi possível ler o arquivo'));
    r.onload = () => res({ data: String(r.result).split(',')[1], mime: file.type || (/\.xml$/i.test(file.name) ? 'text/xml' : 'application/octet-stream') }); r.readAsDataURL(file);
  });
}
async function downloadAtt(id) {
  try { const a = await get('/finance/attachments/' + id), bin = Uint8Array.from(atob(a.data), ch => ch.charCodeAt(0)), url = URL.createObjectURL(new Blob([bin], { type: a.mime }));
    const l = document.createElement('a'); l.href = url; l.download = a.name; document.body.appendChild(l); l.click(); l.remove(); setTimeout(() => URL.revokeObjectURL(url), 4000);
  } catch (x) { toastError(x); }
}
// Busca de cliente/fornecedor no cadastro único de Clientes
function bindCustomer(f, el) {
  const cn = f.customer_name; if (!cn) return;
  let tm, map = new Map();
  cn.oninput = () => {
    f.customer_id.value = map.get(cn.value) || '';
    clearTimeout(tm); const q = cn.value.trim(); if (q.length < 2 || map.has(cn.value)) return;
    tm = setTimeout(async () => { try { const r = await get('/customers?q=' + encodeURIComponent(q)); map = new Map(r.rows.map(c => [c.name, c.id])); $('#custDl', el).innerHTML = r.rows.map(c => `<option value="${esc(c.name)}">`).join(''); f.customer_id.value = map.get(cn.value) || ''; } catch (_) {} }, 200);
  };
}
const attBox = (e, editable) => `<div class="stack" style="gap:8px">${e.id ? `${(e.attachments || []).length ? `<div class="list">${e.attachments.map(a => `<div><span class="t1">${icon('file-text')} <a href="javascript:void 0" data-att="${a.id}">${esc(a.name)}</a> <span class="hint">· ${Math.ceil(a.size / 1024)} KB</span></span>${editable ? `<button type="button" class="btn ghost sm" data-attx="${a.id}" aria-label="Retirar anexo">${icon('archive')}</button>` : ''}</div>`).join('')}</div>` : '<p class="hint" style="margin:0">Nenhum anexo.</p>'}
  ${editable ? `<label class="fin-drop">${icon('upload')}<span>Clique para anexar boleto, nota fiscal (PDF ou XML), comprovante ou foto · até 3 MB</span><input type="file" id="attUp" hidden accept=".pdf,.xml,.jpg,.jpeg,.png,.webp,.doc,.docx,.xls,.xlsx,.txt"></label>` : ''}` : '<p class="hint" style="margin:0">Salve o lançamento para anexar boletos, notas fiscais e comprovantes.</p>'}</div>`;
function bindAtts(el, e, after) {
  $$('[data-att]', el).forEach(a => a.onclick = () => downloadAtt(a.dataset.att));
  $$('[data-attx]', el).forEach(b => b.onclick = async () => { if (!(await confirmDialog({ title: 'Retirar anexo?', message: 'O arquivo sai do lançamento. Fica registrado no histórico.', confirm: 'Retirar' }))) return; try { await post(`/finance/attachments/${b.dataset.attx}/archive`, {}); after(); } catch (x) { toastError(x); } });
  const up = $('#attUp', el); if (up) up.onchange = async () => { const file = up.files[0]; if (!file) return; try { const { data, mime } = await readFile(file); await post(`/finance/entries/${e.id}/attachments`, { name: file.name.slice(0, 160), mime, data }); toast(`${file.name} anexado`, { tone: 'success' }); after(); } catch (x) { toastError(x); } };
}

export async function openEntryForm(app, { id = null, kind = 'expense', onSaved, tab: startTab = 'pag' } = {}) {
  const { can } = app;
  let S; try { S = await loadSetup(true); } catch (e) { return toastError(e); }
  let e = { kind, due_date: '', issue_date: localToday(), competence_date: localToday() };
  if (id) { try { e = await get('/finance/entries/' + id); } catch (x) { return toastError(x); } }
  kind = e.kind;
  const inc = kind === 'income', editable = can('finance.manage') && !e.canceled_at, ro = editable ? '' : 'disabled';
  const accs = S.accounts.filter(a => !a.archived_at || a.id === e.account_id);
  const cats = S.categories.filter(c => c.kind === kind && (!c.archived_at || c.id === e.category_id));
  const ccs = S.cost_centers.filter(c => !c.archived_at || c.id === e.cost_center_id);
  const withCustomers = can('customers.view');
  let customerName = '';
  if (e.customer_id && withCustomers) { try { customerName = (await get('/customers/' + e.customer_id)).name; } catch (_) {} }
  const L = e.late || { days: 0, interest_cents: 0, fine_cents: 0, total_cents: e.amount_cents || 0 };
  const d = drawer({ title: id ? (inc ? 'Conta a receber' : 'Conta a pagar') : inc ? 'Nova conta a receber' : 'Nova conta a pagar',
    body: `<form id="entF" class="form-grid" novalidate>
      ${id ? `<div class="full" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">${stBadge(e)}${e.paid_date ? `<span class="hint">${inc ? 'recebido' : 'pago'} em ${fmtDateFull(e.paid_date)}${e.account_id ? ' · ' + esc((S.accounts.find(a => a.id === e.account_id) || {}).name || '') : ''}</span>` : ''}${e.reconciled_at ? badge('Conferido no extrato', 'success') : ''}</div>` : ''}
      <div class="full fin-r2">${withCustomers ? `<label class="field"><span>${inc ? 'Cliente' : 'Fornecedor'} *</span><div class="fin-sup"><input class="input" name="customer_name" list="custDl" value="${esc(customerName)}" placeholder="Nome do ${inc ? 'cliente' : 'fornecedor'}" autocomplete="off" ${ro}>${editable ? `<button type="button" class="icon-btn" id="supAdd" title="Cadastrar ${inc ? 'cliente' : 'fornecedor'}" aria-label="Cadastrar ${inc ? 'cliente' : 'fornecedor'}">${icon('plus')}</button>` : ''}</div><datalist id="custDl"></datalist><input type="hidden" name="customer_id" value="${esc(e.customer_id || '')}"></label>` : '<span></span>'}
        <label class="field"><span>Valor (R$) *</span><input class="input num" name="amount" inputmode="decimal" value="${moneyVal(e.amount_cents)}" placeholder="0,00" ${ro}></label></div>
      <div class="full fin-r3"><label class="field"><span>Emissão *</span><input class="input" type="date" name="issue_date" value="${esc(e.issue_date || '')}" ${ro}></label>
        <label class="field"><span>Competência *</span><input class="input" type="date" name="competence_date" value="${esc(e.competence_date || '')}" ${ro} title="Mês a que o valor pertence no DRE"></label>
        <label class="field"><span>Vencimento *</span><input class="input" type="date" name="due_date" value="${esc(e.due_date || '')}" ${ro}></label></div>
      ${!inc && editable ? `<div class="full"><button type="button" class="btn ghost sm" id="bolR">${icon('scan-barcode')}Preencher pelo código de barras do boleto</button></div>` : ''}
      <label class="field full"><span>Histórico *</span><textarea class="textarea" name="description" maxlength="200" rows="3" ${ro} placeholder="${inc ? 'Ex.: Venda de serviço para Maria' : 'Ex.: Ref. a NF nº 017285'}">${esc(e.description || '')}</textarea><small class="hint" id="hCnt"></small></label>
      <div class="full seg" id="eTabs" style="margin-top:4px">${[['pag', 'Pagamento', 'credit-card'], ['oco', 'Ocorrência', 'calendar'], ['anx', `Anexos${(e.attachments || []).length ? ` (${e.attachments.length})` : ''}`, 'upload']].map(([k, t, ic]) => `<button type="button" data-et="${k}">${icon(ic)}${t}</button>`).join('')}</div>
      <div class="full" data-ep="pag"><div class="form-grid">
        <label class="field"><span>Forma de pagamento</span><select class="select" name="payment_method" ${ro}>${opts([['', 'Selecione'], ...Object.entries(S.methods)], e.payment_method)}</select></label>
        <label class="field"><span>Conta financeira</span><select class="select" name="account_id" ${ro}>${opts([['', 'Selecione'], ...accs.map(a => [a.id, a.name])], e.account_id)}</select></label>
        <label class="field"><span>Categoria</span><select class="select" name="category_id" ${ro}>${opts([['', 'Sem categoria'], ...cats.map(c => [c.id, c.name])], e.category_id)}</select></label>
        <label class="field"><span>Nº documento</span><input class="input" name="document" value="${esc(e.document || '')}" maxlength="60" ${ro} placeholder="NF, boleto, pedido…"></label>
        ${inc ? `<label class="field"><span>Vendedor</span><select class="select" name="seller_user_id" ${ro}>${opts([['', '—'], ...S.users.map(u => [u.id, u.name])], e.seller_user_id)}</select></label>
        <label class="field"><span>Nº no banco</span><input class="input" name="bank_ref" value="${esc(e.bank_ref || '')}" maxlength="60" ${ro} placeholder="Nosso número do boleto"></label>` : ''}
        <label class="field"><span>Centro de custo</span><select class="select" name="cost_center_id" ${ro}>${opts([['', '—'], ...ccs.map(c => [c.id, c.name])], e.cost_center_id)}</select></label>
        <label class="field"><span>Juros mensal (%)</span><input class="input num" name="interest" inputmode="decimal" value="${esc(pctOut(e.interest_bp))}" placeholder="0" ${ro}></label>
        <label class="field"><span>Multa (%)</span><input class="input num" name="fine" inputmode="decimal" value="${esc(pctOut(e.fine_bp))}" placeholder="0" ${ro}></label>
        <div class="full fin-sum" id="eSum"></div>
        <label class="field full"><span>Observações</span><textarea class="textarea" name="notes" maxlength="2000" rows="2" ${ro}>${esc(e.notes || '')}</textarea></label>
      </div></div>
      <div class="full" data-ep="oco" hidden>${id ? (e.group && e.group.length ? `<div class="field"><span>${e.group_kind === 'installment' ? 'Parcelas' : 'Repetições mensais'}</span></div><div class="list">${e.group.map(g => `<div><span class="t1">${g.group_index}/${e.group_total} · vence ${fmtDateFull(g.due_date)}</span><b class="num">${brl(g.amount_cents)}</b>${g.canceled_at ? badge('Cancelado', 'muted') : g.paid_date ? badge(KIND[kind][2], 'success') : badge('Em aberto', 'neutral')}</div>`).join('')}</div>` : '<p class="hint">Lançamento único (sem parcelas nem repetição).</p>')
        : `<div class="form-grid"><label class="field"><span>Ocorrência</span><select class="select" name="repeat_mode">${opts([['', 'Única'], ['installments', 'Parcelada (divide o valor)'], ['monthly', 'Mensal (repete o valor)']], '')}</select></label>
          <label class="field" id="repN" hidden><span id="repL">Quantas parcelas?</span><input class="input num" type="number" name="repeat_count" min="2" max="120" value="2"></label><p class="hint full" id="repHint" hidden></p></div>`}</div>
      <div class="full" data-ep="anx" hidden>${attBox(e, editable)}</div>
      ${!id && editable ? `<label class="field" id="paidD" hidden><span>Data do ${inc ? 'recebimento' : 'pagamento'}</span><input class="input" type="date" name="paid_date" value="${localToday()}"></label>` : ''}
    </form>`,
    footer: editable ? `${id ? `${e.paid_date ? `<button class="btn secondary" type="button" id="unpay">${icon('rotate-ccw')}Desfazer ${inc ? 'recebimento' : 'pagamento'}</button>` : `<button class="btn danger-ghost" type="button" id="cancel">${icon('archive')}Cancelar conta</button><button class="btn secondary" type="button" id="pay">${icon('check')}${inc ? 'Dar baixa (receber)' : 'Dar baixa (pagar)'}</button>`}` : ''}<span class="grow"></span>${!id ? '<button class="btn ghost" type="button" data-close>Cancelar</button><button class="btn secondary" type="button" id="esb">Salvar e dar baixa</button>' : ''}<button class="btn primary" form="entF" id="es">Salvar</button>`
      : `${can('finance.manage') && e.canceled_at ? '<button class="btn secondary" type="button" id="restore">Restaurar</button>' : ''}<span class="grow"></span><button class="btn secondary" data-close>Fechar</button>` });
  const f = $('#entF', d.el);
  const done = msg => { d.close(); toast(msg, { tone: 'success' }); SETUP = null; changed(); onSaved && onSaved(); };
  const reopen = () => { d.close(); SETUP = null; changed(); onSaved && onSaved(); openEntryForm(app, { id, onSaved, tab: 'anx' }); };
  const setTab = k => { $$('[data-et]', d.el).forEach(b => b.classList.toggle('on', b.dataset.et === k)); $$('[data-ep]', d.el).forEach(p => { p.hidden = p.dataset.ep !== k; }); };
  $$('[data-et]', d.el).forEach(b => b.onclick = () => setTab(b.dataset.et)); setTab(startTab);
  bindAtts(d.el, e, reopen); bindCustomer(f, d.el);
  const cnt = () => { const h = $('#hCnt', d.el); if (h) h.textContent = `${f.description.value.length} de 200 caracteres`; }; f.description.addEventListener('input', cnt); cnt();
  const sa = $('#supAdd', d.el); if (sa) sa.onclick = () => quickContact(inc, f);
  const br = $('#bolR', d.el); if (br) br.onclick = () => readBoleto((r, raw) => {
    if (r.value_cents) f.amount.value = moneyVal(r.value_cents); if (r.due_date) f.due_date.value = r.due_date; f.payment_method.value = 'boleto';
    if (!f.description.value.trim()) f.description.value = r.kind === 'utility' ? 'Conta de consumo' : `Boleto banco ${r.bank_code}`;
    f.notes.value = (f.notes.value ? f.notes.value + '\n' : '') + 'Linha digitável: ' + raw; cnt(); sum();
    toast(r.due_date ? 'Valor e vencimento preenchidos pelo boleto' : 'Valor preenchido: informe o vencimento', { tone: 'success' }); });
  // Quadro como no extrato: vencimento original, valor original, juros, multa e total (juros e multa só informativos)
  const sum = () => {
    const v = parseMoney(f.amount.value) || 0, due = f.due_date.value, ib = pctIn(f.interest.value) || 0, fb = pctIn(f.fine.value) || 0, t = localToday();
    const days = !e.paid_date && due && due < t ? Math.round((Date.parse(t) - Date.parse(due)) / 864e5) : 0;
    const fine = days ? Math.round(v * fb / 10000) : 0, jur = days ? Math.round(v * ib / 10000 * days / 30) : 0;
    $('#eSum', d.el).innerHTML = `<div class="fin-sum-grid">${[['Vencimento original', due ? fmtDateFull(due) : '—'], ['Valor original', brl(v)], ['Juros', brl(jur)], ['Multa', brl(fine)], ['Valor total', `<b>${brl(v + jur + fine)}</b>`]].map(([l, x]) => `<div><span class="hint">${l}</span><div class="num">${x}</div></div>`).join('')}</div>
      <p class="hint" style="margin:8px 0 0">${days ? `${days} dia(s) de atraso. Juros e multa são calculados para conferência; o valor lançado continua ${brl(v)}.` : 'Juros e multa só aparecem quando a conta passa do vencimento.'}</p>`;
  };
  [f.amount, f.due_date, f.interest, f.fine].forEach(x => x && x.addEventListener('input', sum)); sum();
  if (f.repeat_mode) {
    const hint = () => {
      const m = f.repeat_mode.value, n = parseInt(f.repeat_count.value, 10) || 0, v = parseMoney(f.amount.value);
      $('#repN', d.el).hidden = !m; $('#repHint', d.el).hidden = !m;
      $('#repL', d.el).textContent = m === 'installments' ? 'Quantas parcelas?' : 'Quantos meses?';
      if (m && n >= 2 && v > 0) $('#repHint', d.el).textContent = m === 'installments' ? `${n} parcelas mensais de cerca de ${brl(Math.floor(v / n))} (total ${brl(v)}).` : `${n} lançamentos mensais de ${brl(v)} (total ${brl(v * n)}).`;
    };
    f.repeat_mode.onchange = f.repeat_count.oninput = hint; f.amount.addEventListener('input', hint);
  }
  if (!editable) { const r = $('#restore', d.el); if (r) r.onclick = async () => { try { await post(`/finance/entries/${id}/cancel`, { restore: true }); done('Lançamento restaurado'); } catch (x) { toastError(x); } }; return; }
  const save = async withPay => {
    const b = Object.fromEntries(new FormData(f)), btn = $(withPay ? '#esb' : '#es', d.el), cents = parseMoney(b.amount), ib = pctIn(b.interest), fb = pctIn(b.fine);
    if (!(cents > 0)) { setTab('pag'); return toast('Digite um valor válido, ex.: 1.250,00', { tone: 'error' }); }
    if (!b.due_date) return toast('Informe o vencimento', { tone: 'error' });
    if (!b.description.trim()) return toast('Escreva o histórico (do que se trata a conta)', { tone: 'error' });
    if (Number.isNaN(ib) || Number.isNaN(fb)) { setTab('pag'); return toast('Juros e multa: use um percentual entre 0 e 100', { tone: 'error' }); }
    if (f.customer_name && f.customer_name.value.trim() && !b.customer_id) return toast(`Escolha o ${inc ? 'cliente' : 'fornecedor'} na lista ou cadastre no +`, { tone: 'error' });
    if (!id && f.customer_name && !b.customer_id) return toast(`Informe o ${inc ? 'cliente' : 'fornecedor'} (busque pelo nome ou cadastre no +)`, { tone: 'error' });
    if (!b.issue_date || !b.competence_date) return toast('Informe a emissão e a competência', { tone: 'error' });
    const body = { kind, description: b.description, amount_cents: cents, due_date: b.due_date, issue_date: b.issue_date || null, competence_date: b.competence_date || null, category_id: b.category_id || null,
      account_id: b.account_id || null, cost_center_id: b.cost_center_id || null, customer_id: b.customer_id || null, document: b.document || null, notes: b.notes || null,
      payment_method: b.payment_method || null, interest_bp: ib, fine_bp: fb, seller_user_id: b.seller_user_id || null, bank_ref: b.bank_ref || null };
    if (!id) {
      if (b.repeat_mode) body.repeat = { mode: b.repeat_mode, count: parseInt(b.repeat_count, 10) };
      if (withPay) { body.paid = true; body.paid_date = localToday(); if (!body.account_id) { setTab('pag'); return toast('Escolha a conta financeira em que o dinheiro ' + (inc ? 'entrou' : 'saiu'), { tone: 'error' }); } }
    }
    busy(btn, true);
    try { id ? await put('/finance/entries/' + id, body) : await post('/finance/entries', body); done(withPay ? (inc ? 'Salvo e recebido' : 'Salvo e pago') : id ? 'Conta atualizada' : 'Conta criada'); }
    catch (x) { toastError(x); busy(btn, false); }
  };
  f.onsubmit = ev => { ev.preventDefault(); save(false); };
  const sb = $('#esb', d.el); if (sb) sb.onclick = () => save(true);
  const pb = $('#pay', d.el); if (pb) pb.onclick = () => openPay(app, e, S, () => done(inc ? 'Recebimento registrado' : 'Pagamento registrado'));
  const ub = $('#unpay', d.el); if (ub) ub.onclick = async () => {
    if (!(await confirmDialog({ title: 'Desfazer ' + (inc ? 'recebimento' : 'pagamento') + '?', message: 'A conta volta a ficar em aberto e sai do saldo da conta financeira.', confirm: 'Desfazer' }))) return;
    try { await post(`/finance/entries/${id}/unpay`, {}); done('Conta em aberto de novo'); } catch (x) { toastError(x); }
  };
  const cb = $('#cancel', d.el); if (cb) cb.onclick = async () => {
    let scope = 'one';
    if (e.group_id) {
      const m = modal({ title: 'Cancelar conta', body: `<p>Esta conta faz parte de ${e.group_kind === 'installment' ? 'um parcelamento' : 'uma repetição mensal'}.</p>`,
        actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn secondary" data-s="one">Só esta</button><button class="btn primary" data-s="open_in_group">Esta e as próximas em aberto</button>' });
      scope = await new Promise(r => { m.el.addEventListener('click', ev => { const s = ev.target.closest('[data-s]'); if (s) { m.close(); r(s.dataset.s); } if (ev.target.closest('[data-close]')) r(null); }); });
      if (!scope) return;
    } else if (!(await confirmDialog({ title: 'Cancelar conta?', message: 'Ela sai dos totais e relatórios, mas continua no histórico (filtro "Canceladas") e pode ser restaurada.', confirm: 'Cancelar conta' }))) return;
    try { const r = await post(`/finance/entries/${id}/cancel`, { scope }); done(r.count > 1 ? `${r.count} contas canceladas` : 'Conta cancelada'); } catch (x) { toastError(x); }
  };
}

/* ---------- lançamento de caixa (movimentação já realizada na conta) ---------- */
export async function openCashForm(app, { accountId = '', onSaved } = {}) {
  let S; try { S = await loadSetup(true); } catch (e) { return toastError(e); }
  const accs = S.accounts.filter(a => !a.archived_at), withCustomers = app.can('customers.view');
  if (!accs.length) return toast('Cadastre uma conta (banco, caixa ou carteira) em "Contas e categorias"', { tone: 'error' });
  const d = drawer({ title: 'Lançamento no caixa ou banco', body: `<form id="cxF" class="form-grid" novalidate>
    <p class="hint full" style="margin:0">Use para registrar o que já entrou ou saiu da conta (tarifa, depósito, retirada, venda à vista). Para contas com vencimento, use Contas a pagar ou a receber.</p>
    <label class="field"><span>Tipo *</span><select class="select" name="kind">${opts([['expense', 'Saída'], ['income', 'Entrada']], 'expense')}</select></label>
    <label class="field"><span>Conta financeira *</span><select class="select" name="account_id">${opts(accs.map(a => [a.id, a.name]), accountId || accs[0].id)}</select></label>
    <label class="field"><span>Data *</span><input class="input" type="date" name="date" value="${localToday()}" max="${localToday()}"></label>
    <label class="field"><span>Valor (R$) *</span><input class="input num" name="amount" inputmode="decimal" placeholder="0,00"></label>
    <label class="field"><span>Competência</span><input class="input" type="date" name="competence_date" value="${localToday()}"></label>
    <label class="field"><span>Categoria</span><select class="select" name="category_id"></select></label>
    <label class="field full"><span>Histórico *</span><textarea class="textarea" name="description" maxlength="200" rows="3" placeholder="Ex.: Tarifa bancária de dezembro"></textarea></label>
    ${withCustomers ? `<label class="field full"><span>Cliente ou fornecedor</span><input class="input" name="customer_name" list="custDl" placeholder="Digite para buscar no cadastro" autocomplete="off"><datalist id="custDl"></datalist><input type="hidden" name="customer_id"></label>` : ''}
    <label class="field"><span>Forma de pagamento</span><select class="select" name="payment_method">${opts([['', 'Selecione'], ...Object.entries(S.methods)], '')}</select></label>
    <label class="field"><span>Nº documento</span><input class="input" name="document" maxlength="60"></label>
    <p class="hint full" style="margin:0">Depois de salvar, abra o lançamento para anexar o comprovante.</p></form>`,
    footer: '<button class="btn secondary" data-close>Cancelar</button><span class="grow"></span><button class="btn primary" id="cxS">Salvar</button>' });
  const f = $('#cxF', d.el);
  const cats = () => { f.category_id.innerHTML = opts([['', 'Sem categoria'], ...S.categories.filter(c => c.kind === f.kind.value && !c.archived_at).map(c => [c.id, c.name])], ''); };
  f.kind.onchange = cats; cats(); bindCustomer(f, d.el);
  $('#cxS', d.el).onclick = async ev => {
    const btn = ev.currentTarget, b = Object.fromEntries(new FormData(f)), v = parseMoney(b.amount);
    if (!(v > 0)) return toast('Digite um valor válido, ex.: 150,00', { tone: 'error' });
    if (!b.description.trim()) return toast('Escreva o histórico', { tone: 'error' });
    if (f.customer_name && f.customer_name.value.trim() && !b.customer_id) return toast('Escolha o cliente ou fornecedor na lista (ou deixe em branco)', { tone: 'error' });
    busy(btn, true);
    try {
      await post('/finance/entries', { kind: b.kind, description: b.description.trim().slice(0, 200), amount_cents: v, due_date: b.date, issue_date: b.date, competence_date: b.competence_date || b.date, account_id: b.account_id,
        category_id: b.category_id || null, customer_id: b.customer_id || null, payment_method: b.payment_method || null, document: b.document || null, paid: true, paid_date: b.date });
      d.close(); toast('Lançamento registrado', { tone: 'success' }); SETUP = null; changed(); onSaved && onSaved();
    } catch (x) { toastError(x); } finally { busy(btn, false); }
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
const TABS = [['resumo', 'Resumo', 'pie-chart'], ['caixas', 'Caixas e bancos', 'wallet'], ['pagar', 'Contas a pagar', 'arrow-up-right'], ['receber', 'Contas a receber', 'arrow-down-right'], ['comissoes', 'Comissões', 'users'], ['fluxo', 'Fluxo de caixa', 'activity'], ['dre', 'DRE', 'bar-chart'], ['contas', 'Contas e categorias', 'wallet']];

export default async function render({ root, query, app, route }) {
  const { can } = app;
  const M = can('finance.manage');
  const qa = query.get('aba') === 'lancamentos' ? (query.get('tipo') === 'income' ? 'receber' : 'pagar') : query.get('aba');
  // Monte seu app: abas que a empresa escondeu não aparecem (os dados continuam guardados)
  const hid = ((app.S.boot.hiddenSections || {}).finance) || [], ON = TABS.filter(t => !hid.includes(t[0]) && (t[0] !== 'comissoes' || !!(app.S.boot.work && app.S.boot.work.owner))), on = k => !hid.includes(k);
  let tab = ON.some(t => t[0] === qa) ? qa : (ON[0] || TABS[0])[0];
  root.innerHTML = `<div class="ph"><div><h2>${esc(app.label(route))}</h2><p>Caixas e bancos, contas a pagar e a receber, fluxo de caixa e resultado da empresa.</p></div>
    <div class="actions">${app.focus && app.focus.can(route.path) ? `<button class="btn ghost" type="button" id="fcs" aria-pressed="${app.focus.on(route.path)}">${icon('target')}<span>${app.focus.on(route.path) ? 'Sair do foco' : 'Focar no Financeiro'}</span></button>` : ''}${M ? `${on('caixas') ? `<button class="btn secondary" id="nCx">${icon('wallet')}Lançamento no caixa</button>` : ''}${on('receber') ? `<button class="btn ${on('pagar') ? 'secondary' : 'primary'}" id="nIn">${icon('arrow-down-right')}Conta a receber</button>` : ''}${on('pagar') ? `<button class="btn primary" id="nOut">${icon('arrow-up-right')}Conta a pagar</button>` : ''}` : ''}</div></div>
    <div class="seg fin-tabs" role="tablist" style="margin-bottom:18px" ${ON.length < 2 ? 'hidden' : ''}>${ON.map(([k, t, ic]) => `<button role="tab" data-tab="${k}" class="${k === tab ? 'on' : ''}">${icon(ic)}${t}</button>`).join('')}</div>
    <div id="fin">${skeleton(5)}</div>`;
  const box = $('#fin', root);
  let cleanupTab = null;
  const state = { month: localToday().slice(0, 7), kind: query.get('tipo') || '', status: query.get('status') || 'open', q: '', from: '', to: '', page: 1,
    cxAcc: '', cxView: 'all', cxFrom: localToday().slice(0, 8) + '01', cxTo: localToday(), cxQ: '', cat: '', method: '',
    cfGroup: 'day', cfFrom: '', cfTo: '', dreFrom: localToday().slice(0, 8) + '01', dreTo: localToday(), basis: 'competence' };

  async function show() {
    $$('[data-tab]', root).forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
    history.replaceState(null, '', `#/${route.path}?aba=${tab}`);
    window.dispatchEvent(new CustomEvent('bout:subnav'));
    box.innerHTML = skeleton(5); if (LV) { LV.destroy(); LV = null; }
    try { await ({ resumo, caixas, pagar, receber, comissoes, fluxo, dre, contas })[tab](); }
    catch (e) { box.innerHTML = errorBox(e); const r = $('[data-retry]', box); if (r) r.onclick = show; }
  }

  /* ----- Comissões (as mesmas da Equipe: apuração por profissional, regras e fechamentos) ----- */
  async function comissoes() {
    const SUB = [['apuracao', 'Apuração do mês'], ['regras', 'Regras'], ['fechamentos', 'Fechamentos e pagamentos']];
    const sub = SUB.some(s => s[0] === state.comSub) ? state.comSub : 'apuracao';
    box.innerHTML = `<div class="toolbar" style="margin-bottom:12px"><div class="seg">${SUB.map(([k, t]) => `<button data-cs="${k}" class="${k === sub ? 'on' : ''}">${t}</button>`).join('')}</div><span class="grow"></span><span class="hint">Só a conta proprietária vê. Cada profissional vê os próprios ganhos em Meu trabalho.</span></div><div id="comB"></div>`;
    $$('[data-cs]', box).forEach(b => b.onclick = () => { state.comSub = b.dataset.cs; comissoes(); });
    await ({ apuracao: teamFinance, regras: teamRules, fechamentos: teamClosings })[sub]($('#comB', box));
  }

  /* ----- Resumo ----- */
  async function resumo() {
    const s = await get('/finance/summary?month=' + state.month);
    const pct = (a, b) => (b ? Math.min(100, Math.round((a / b) * 100)) : 0);
    const g = s.goal, lst = (l, kind, emptyT) => l.length ? `<div class="list">${l.map(x => `<a href="#" data-open="${x.id}"><span class="t1">${esc(x.description)}${x.customer ? `<span class="hint"> · ${esc(x.customer)}</span>` : ''}</span><span class="hint">${fmtDate(x.due_date)}</span><b class="num ${kind === 'expense' ? '' : 'up'}">${brl(x.amount_cents)}</b></a>`).join('')}</div>` : empty(kind === 'expense' ? 'arrow-up-right' : 'arrow-down-right', emptyT);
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

  /* ----- Caixas e bancos ----- */
  let LV = null;
  const askBulk = (title, body, ok) => new Promise(res => {
    const m = modal({ title, body: `<form id="bkF" class="form-grid">${body}</form>`, actions: `<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="bkF">${esc(ok)}</button>` });
    let done = false;
    $('#bkF', m.el).onsubmit = ev => { ev.preventDefault(); done = true; const b = Object.fromEntries(new FormData(ev.target)); m.close(); res(b); };
    m.el.addEventListener('close', () => { if (!done) res(null); });
  });
  const bulk = async (ids, action, extra = {}) => {
    const r = await post('/finance/entries/bulk', { ids, action, ...extra }); SETUP = null;
    return `${r.done} ${r.done === 1 ? 'item atualizado' : 'itens atualizados'}${r.skipped.length ? ` · ${r.skipped.length} pulado${r.skipped.length > 1 ? 's' : ''} (${esc(r.skipped[0].reason)})` : ''}`;
  };
  const catAction = kind => ({ label: 'Alterar categoria', icon: 'layers', when: e => e.src !== 'transfer' && e.status !== 'canceled', run: async (ids, rows) => {
    const S = await loadSetup(), k = kind || rows[0].kind, cats = S.categories.filter(c => c.kind === k && !c.archived_at);
    if (!kind && rows.some(r => r.kind !== k)) { toast('Selecione só entradas ou só saídas para trocar a categoria', { tone: 'error' }); return false; }
    const b = await askBulk('Alterar categoria', `<label class="field full"><span>Nova categoria para ${ids.length} ${ids.length === 1 ? 'lançamento' : 'lançamentos'}</span><select class="select" name="category_id" required>${opts([['', 'Escolha'], ...cats.map(c => [c.id, c.name])], '')}</select></label>`, 'Alterar');
    if (!b || !b.category_id) return false;
    return bulk(ids, 'category', { category_id: b.category_id });
  } });
  async function caixas() {
    const S = await loadSetup(true), accs = S.accounts.filter(a => !a.archived_at);
    if (!accs.length) { box.innerHTML = empty('wallet', 'Nenhuma conta cadastrada', 'Cadastre seus bancos, caixa e carteiras digitais para acompanhar o saldo de cada um.', M ? '<button class="btn primary" data-tabgo="contas">Cadastrar conta</button>' : ''); return; }
    if (state.cxAcc && !accs.some(a => a.id === state.cxAcc)) state.cxAcc = '';
    const total = accs.reduce((a, x) => a + x.balance_cents, 0), accName = id => (accs.find(a => a.id === id) || {}).name;
    box.innerHTML = `<div class="fin-accs"><button data-acc="" class="${!state.cxAcc ? 'on' : ''}"><span class="hint">Todas as contas</span><div class="v num ${total < 0 ? 'dn' : ''}">${brl(total)}</div></button>
        ${accs.map(a => `<button data-acc="${a.id}" class="${state.cxAcc === a.id ? 'on' : ''}"><span class="hint">${esc(a.name)} · ${esc(ACC[a.kind] || '')}</span><div class="v num ${a.balance_cents < 0 ? 'dn' : ''}">${brl(a.balance_cents)}</div></button>`).join('')}</div><div id="cxl"></div>`;
    const view = { all: ['', ''], in: ['in', ''], out: ['out', ''], recon: ['', 'no'] }[state.cxView] || ['', ''];
    LV = listView($('#cxl', box), {
      filters: [
        { id: 'acc', label: 'Conta', type: 'select', options: [['', 'Todas as contas'], ...accs.map(a => [a.id, a.name])], def: '' },
        { id: 'type', label: 'Tipo', type: 'radio', options: [['', 'Entradas e saídas'], ['in', 'Só entradas'], ['out', 'Só saídas']], def: '' },
        { id: 'recon', label: 'Conferência com o extrato', type: 'radio', options: [['', 'Todas'], ['no', 'A conferir'], ['yes', 'Conferidas']], def: '' },
        { id: 'cat', label: 'Categoria', type: 'select', options: [['', 'Todas as categorias'], ...S.categories.filter(c => !c.archived_at).map(c => [c.id, `${c.kind === 'income' ? 'Entrada' : 'Saída'} · ${c.name}`])], def: '' },
      ],
      search: { id: 'q', placeholder: 'Buscar por histórico, cliente, fornecedor ou nº' },
      period: { from: 'from', to: 'to', label: 'Período', defFrom: localToday().slice(0, 8) + '01', defTo: localToday() },
      state: { acc: state.cxAcc, type: view[0], recon: view[1], cat: state.cat, q: state.cxQ, from: state.cxFrom, to: state.cxTo },
      top: M ? `<button class="btn secondary sm" id="cxTr">${icon('rotate-ccw')}<span class="hm">Transferir</span></button><button class="btn primary sm" id="cxN">${icon('plus')}Novo lançamento</button>` : '',
      onState: L => {
        Object.assign(state, { cxAcc: L.acc, cat: L.cat, cxQ: L.q, cxFrom: L.from, cxTo: L.to, cxView: L.recon === 'no' ? 'recon' : L.type || 'all' });
        $$('[data-acc]', box).forEach(b => b.classList.toggle('on', b.dataset.acc === L.acc));
      },
      amount: m => (m.kind === 'income' ? m.amount_cents : -m.amount_cents),
      load: async L => {
        const r = await get(`/finance/movements?account=${L.acc}&from=${L.from}&to=${L.to}&type=${L.type}&recon=${L.recon}&q=${encodeURIComponent(L.q)}&category=${L.cat}`);
        const html = (L.recon === 'no' ? `<div class="callout" style="margin-bottom:12px">${icon('info')}<span>Confira cada movimentação com o extrato do banco e marque "Conferido". O BOUT ainda não importa o extrato direto do banco: a conferência é feita por você.</span></div>` : '')
          + (r.rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Data</th><th>Histórico</th><th class="hm">Categoria</th>${L.acc ? '' : '<th class="hm">Conta</th>'}<th class="r">Valor</th>${r.opening_cents !== null ? '<th class="r hm">Saldo</th>' : ''}<th>Extrato</th></tr></thead><tbody>
          ${r.rows.map(m => `<tr ${m.src === 'entry' ? `class="click" data-id="${m.id}" tabindex="0"` : ''}><td class="num" style="white-space:nowrap">${fmtDateFull(m.date)}</td><td><b style="font-weight:550">${esc(m.description)}</b><div class="hint">${[m.customer, m.payment_method && S.methods[m.payment_method], m.document && 'nº ' + m.document, m.attachments ? `${m.attachments} anexo(s)` : ''].filter(Boolean).map(esc).join(' · ')}</div></td>
            <td class="sub hm">${esc(m.category || '—')}</td>${L.acc ? '' : `<td class="sub hm">${esc(m.account || '—')}</td>`}<td class="r num ${m.kind === 'income' ? 'up' : ''}" style="font-weight:600;white-space:nowrap">${m.kind === 'income' ? '+' : '−'} ${brl(m.amount_cents)}</td>
            ${r.opening_cents !== null ? `<td class="r num hm ${m.balance_cents < 0 ? 'dn' : ''}">${brl(m.balance_cents)}</td>` : ''}
            <td>${m.src === 'transfer' ? '<span class="hint">transferência</span>' : M ? `<label class="check" style="white-space:nowrap"><input type="checkbox" data-rec="${m.id}" ${m.reconciled_at ? 'checked' : ''}> Conferido</label>` : m.reconciled_at ? badge('Conferido', 'success') : '<span class="hint">—</span>'}</td></tr>`).join('')}</tbody></table></div>`
          : empty('wallet', L.recon === 'no' ? 'Tudo conferido neste período' : 'Nenhuma movimentação no período', L.acc ? `Nada entrou ou saiu de ${esc(accName(L.acc))} entre ${fmtDateFull(L.from)} e ${fmtDateFull(L.to)}.` : 'Pagamentos, recebimentos e lançamentos de caixa aparecem aqui.'));
        const money = (v, c = '') => (v === null ? '—' : `<span class="num ${c}">${brl(v)}</span>`);
        return { html, rows: r.rows.filter(m => m.src === 'entry'), all: r.rows, info: [['Movimentações', r.rows.length], ['Saldo inicial', money(r.opening_cents)], ['Entradas', money(r.income_cents, 'up')], ['Saídas', money(r.expense_cents)], ['Saldo final', money(r.closing_cents, r.closing_cents < 0 ? 'dn' : '')], ['A conferir na conta', r.pending_recon]] };
      },
      actions: M ? [
        { label: 'Marcar como conferido', icon: 'check', when: m => !m.reconciled_at, run: ids => bulk(ids, 'reconcile') },
        { label: 'Desfazer conferência', icon: 'rotate-ccw', when: m => !!m.reconciled_at, run: ids => bulk(ids, 'unreconcile') },
        catAction(''),
      ] : [],
      tools: [
        { label: 'Exportar CSV', icon: 'download', run: L => { const rs = LV.rows(); if (!rs.length) return toast('Nada para exportar', { tone: 'error' }); downloadCsv(`caixas-${L.from}-a-${L.to}.csv`, ['Data', 'Histórico', 'Categoria', 'Conta', 'Tipo', 'Valor', 'Conferido'], rs.map(m => [fmtDateFull(m.date), m.description, m.category || '', m.account || '', m.kind === 'income' ? 'Entrada' : 'Saída', moneyVal(m.kind === 'income' ? m.amount_cents : -m.amount_cents), m.reconciled_at ? 'sim' : 'não'])); } },
        { label: 'Imprimir lista', icon: 'printer', run: () => printList('Caixas e bancos', $('#cxl', box)) },
        ...(M ? [{ label: 'Transferir entre contas', icon: 'rotate-ccw', run: () => openTransfer() }] : []),
      ],
    });
    $$('[data-acc]', box).forEach(b => b.onclick = () => LV.set('acc', b.dataset.acc));
    $('#cxl', box).addEventListener('change', async e => {
      const c = e.target.closest('[data-rec]'); if (!c) return;
      try { await post(`/finance/entries/${c.dataset.rec}/reconcile`, { reconciled: c.checked }); toast(c.checked ? 'Marcado como conferido' : 'Conferência desfeita', { tone: 'success' }); LV.reload({ keep: true }); } catch (x) { c.checked = !c.checked; toastError(x); }
    });
    $('#cxl', box).addEventListener('click', e => { if (e.target.closest('label.check')) e.stopPropagation(); });
    const n = $('#cxN', box); if (n) n.onclick = () => openCashForm(app, { accountId: state.cxAcc });
    const t = $('#cxTr', box); if (t) t.onclick = () => openTransfer();
    await LV.reload();
  }
  async function pagar() { await lancamentos('expense'); }
  async function receber() { await lancamentos('income'); }
  async function lancamentos(kind) {
    if (state.kind !== kind) { state.kind = kind; state.page = 1; state.cat = ''; state.account = ''; }
    const S = await loadSetup(), inc = kind === 'income', accs = S.accounts.filter(a => !a.archived_at);
    const cats = S.categories.filter(c => c.kind === kind && !c.archived_at).map(c => [c.id, c.name]);
    const company = (app.S.boot.branding && app.S.boot.branding.displayName) || app.S.boot.company.name;
    const accLabel = v => (v === 'none' ? 'Sem conta financeira' : v ? (accs.find(a => a.id === v) || {}).name || 'Conta' : 'Todas as contas financeiras');
    box.innerHTML = `<div class="fin-lhead"><h3>${inc ? 'Contas a receber' : 'Contas a pagar'}</h3>
        <div class="fin-acsel"><button type="button" class="fin-acbtn" id="acB" aria-haspopup="listbox">${esc(accLabel(state.account))}${icon('chevron-down')}</button>
          <div class="fin-acpop" id="acP" hidden><input class="input" id="acQ" placeholder="Buscar conta financeira" autocomplete="off"><div id="acL" role="listbox"></div></div></div>
        <span class="grow"></span>${M ? `${inc ? '' : `<button class="btn secondary" id="nfIn">${icon('file-text')}Lançar NF</button>`}<button class="btn primary" data-new="${kind}">${icon('plus')}Incluir conta</button>` : ''}</div><div id="lst"></div>`;
    // "Todas as contas financeiras": escolhe a conta (ou "Sem conta financeira"), com busca
    const pop = $('#acP', box), accBtn = $('#acB', box);
    const drawAcc = q => { const L = [['', 'Todas as contas financeiras'], ['none', 'Sem conta financeira'], ...accs.map(a => [a.id, a.name])].filter(([, n]) => !q || n.toLowerCase().includes(q.toLowerCase()));
      $('#acL', box).innerHTML = L.map(([v, n]) => `<button type="button" role="option" data-acv="${v}" class="${v === (state.account || '') ? 'on' : ''}">${esc(n)}</button>`).join('') || '<p class="hint" style="margin:6px">Nenhuma conta</p>'; };
    accBtn.onclick = e => { e.stopPropagation(); pop.hidden = !pop.hidden; if (!pop.hidden) { drawAcc(''); const q = $('#acQ', box); q.value = ''; q.focus(); } };
    $('#acQ', box).oninput = e => drawAcc(e.target.value);
    $('#acQ', box).onkeydown = e => { if (e.key === 'Escape') { pop.hidden = true; accBtn.focus(); } if (e.key === 'Enter') { e.preventDefault(); const b = $('#acL [data-acv]', box); if (b) b.click(); } };
    pop.addEventListener('click', e => { const b = e.target.closest('[data-acv]'); if (!b) return; e.stopPropagation(); state.account = b.dataset.acv; pop.hidden = true; accBtn.innerHTML = `${esc(accLabel(state.account))}${icon('chevron-down')}`; LV.S.page = 1; LV.reload({ keep: true }); });
    pop.addEventListener('focusout', e => { if (!pop.contains(e.relatedTarget) && e.relatedTarget !== accBtn) setTimeout(() => { if (!pop.contains(document.activeElement)) pop.hidden = true; }, 120); });
    const nfB = $('#nfIn', box); if (nfB) nfB.onclick = () => openNfImport(S, () => { SETUP = null; changed(); list(); });
    LV = listView($('#lst', box), {
      filters: [
        { id: 'status', label: 'Opção', type: 'select', options: [['open', 'Em aberto'], ['overdue', 'Atrasadas'], ['paid', inc ? 'Recebidas' : 'Pagas'], ['all', 'Todas'], ['canceled', 'Canceladas']], def: 'open' },
        { id: 'cat', label: 'Categoria', type: 'select', options: [['', 'Todas categorias'], ...cats], def: '' },
        { id: 'group', label: 'Tipo de pagamento', type: 'select', options: [['', 'Todas'], ['single', 'Única'], ['installment', 'Parcelada'], ['recurrence', 'Recorrente']], def: '' },
        { id: 'method', label: 'Forma de pagamento', type: 'select', options: [['', 'Todas'], ...Object.entries(S.methods)], def: '' },
        ...(inc ? [{ id: 'seller', label: 'Vendedor', type: 'select', options: [['', 'Todos'], ...S.users.map(u => [u.id, u.name])], def: '' }] : []),
        { id: 'amount', label: 'Valor', type: 'text', placeholder: '0,00', def: '' },
        ...(inc ? [] : [{ id: 'document', label: 'Nº documento', type: 'text', placeholder: 'Ex.: 017285', def: '' }]),
        ...(S.cost_centers.some(c => !c.archived_at) ? [{ id: 'cc', label: 'Centro de custo', type: 'select', options: [['', 'Todos'], ...S.cost_centers.filter(c => !c.archived_at).map(c => [c.id, c.name])], def: '' }] : []),
      ],
      search: { id: 'q', placeholder: 'Pesquise por nome, e-mail, CPF/CNPJ ou histórico' },
      period: { from: 'from', to: 'to', label: 'Vencimento' },
      state: { status: state.status, cat: state.cat, method: state.method, q: state.q, from: state.from, to: state.to, page: state.page },
      onState: L => Object.assign(state, { status: L.status, cat: L.cat, method: L.method, q: L.q, from: L.from, to: L.to, page: L.page }),
      amount: e => e.amount_cents,
      load: async L => {
        const r = await get(`/finance/entries?${filterQs()}&page=${L.page}`);
        const sit = e => (e.status === 'overdue' ? badge('Atrasada', 'destructive') : e.status === 'paid' ? badge(inc ? 'Recebida' : 'Paga', 'success') : e.status === 'canceled' ? badge('Cancelada', 'muted') : badge('Em aberto', 'neutral'));
        const html = !r.rows.length ? empty(inc ? 'arrow-down-right' : 'arrow-up-right', inc ? 'Nenhuma conta a receber aqui' : 'Nenhuma conta a pagar aqui', L.status === 'open' ? (inc ? 'Vendas a prazo, boletos e cobranças em aberto aparecem nesta lista.' : 'Lance pela NF do fornecedor, pelo boleto ou em "Incluir conta".') : 'Mude os filtros para ver outras contas.')
          : `<div class="table-wrap"><table class="t fin-bl"><thead><tr><th class="c-who">${inc ? 'Cliente' : 'Fornecedor'}</th><th class="c-hist">Histórico</th><th class="hm">Forma de pagamento</th>${inc ? '' : '<th class="hm">Nº documento</th>'}<th>${L.status === 'paid' ? (inc ? 'Recebido em' : 'Pago em') : 'Vencimento'}</th><th class="r">Valor</th><th>Situação</th><th></th></tr></thead><tbody>
          ${r.rows.map(e => `<tr class="click" data-id="${e.id}" tabindex="0"><td class="c-who">${esc(e.customer || 'Consumidor final')}${e.seller ? `<div class="hint">vend. ${esc(e.seller)}</div>` : ''}</td>
            <td class="c-hist">${esc(e.description)}${e.group_total ? ` <span class="hint">· ${e.group_index}/${e.group_total}</span>` : ''}${e.category ? `<div class="hint">${esc(e.category)}</div>` : ''}</td>
            <td class="hm">${e.payment_method ? esc(S.methods[e.payment_method]) : '<span class="hint">—</span>'}${e.account ? `<div class="hint">${icon('wallet')} ${esc(e.account)}</div>` : ''}</td>
            ${inc ? '' : `<td class="hm num">${esc(e.document || '')}</td>`}
            <td class="num ${e.status === 'overdue' ? 'dn' : ''}" style="white-space:nowrap">${fmtDateFull(L.status === 'paid' ? e.paid_date : e.due_date)}</td>
            <td class="r num" style="white-space:nowrap">${moneyVal(e.amount_cents)}</td>
            <td style="white-space:nowrap">${sit(e)}${e.group_kind === 'recurrence' ? ` <span title="Recorrente">${icon('rotate-ccw')}</span>` : ''}${e.attachments ? ` <span class="hint" title="${e.attachments} anexo(s)">${icon('file-text')}</span>` : ''}</td>
            <td class="r"><button class="icon-btn" data-kb="${e.id}" aria-label="Ações da conta">${icon('more-horizontal')}</button></td></tr>`).join('')}
          </tbody></table></div>
          ${r.pages > 1 ? `<div class="pager"><span>Página ${r.page} de ${r.pages}</span><button class="btn secondary sm" data-pg="-1" ${r.page <= 1 ? 'disabled' : ''}>Anterior</button><button class="btn secondary sm" data-pg="1" ${r.page >= r.pages ? 'disabled' : ''}>Próxima</button></div>` : ''}`;
        return { html, rows: r.rows, info: [[inc ? 'Quantidade de contas a receber' : 'Quantidade de contas a pagar', r.total], ['Valor total', `<span class="num ${inc ? 'up' : ''}" style="font-size:18px;font-weight:650">${moneyVal(inc ? r.income_cents : r.expense_cents)}</span>`]] };
      },
      actions: M ? [
        { label: 'Baixar selecionados', icon: 'check', when: e => e.status === 'pending' || e.status === 'overdue', run: async ids => {
          const b = await askBulk(inc ? 'Registrar recebimentos' : 'Registrar pagamentos', `<p class="full">${ids.length} ${ids.length === 1 ? 'conta' : 'contas'} ${inc ? 'recebidas' : 'pagas'} de uma vez, na mesma data e conta.</p>
            <label class="field"><span>Data</span><input class="input" type="date" name="paid_date" value="${localToday()}" required></label>
            <label class="field"><span>Conta financeira</span><select class="select" name="account_id" required>${opts([['', 'Escolha'], ...accs.map(a => [a.id, a.name])], state.account && state.account !== 'none' ? state.account : '')}</select></label>`, inc ? 'Confirmar recebimentos' : 'Confirmar pagamentos');
          if (!b) return false;
          return bulk(ids, 'pay', b);
        } },
        { ...catAction(kind), label: 'Alterar categorias' },
        { label: inc ? 'Imprimir agrupado por cliente' : 'Imprimir agrupado por fornecedor', icon: 'printer', run: (ids, rows) => { printGrouped(rows, inc); return false; } },
        { label: 'Gerar recibos', icon: 'file-text', when: e => !!e.paid_date, run: (ids, rows) => { printReceipts(rows, company); return false; } },
        { label: 'Cancelar selecionadas', icon: 'x', tone: 'danger', when: e => e.status === 'pending' || e.status === 'overdue', confirm: n => `${n} ${n === 1 ? 'conta em aberto será cancelada' : 'contas em aberto serão canceladas'}. Elas saem das listas, mas podem ser restauradas uma a uma.`, run: ids => bulk(ids, 'cancel') },
      ] : [],
      tools: [
        { label: inc ? 'Gerenciar recebimentos' : 'Gerenciar pagamentos', icon: 'wallet', run: () => { tab = 'caixas'; show(); } },
        { label: 'Gerenciar contas recorrentes', icon: 'rotate-ccw', run: () => LV.set('group', 'recurrence') },
        { label: 'Gerenciar categorias', icon: 'layers', run: () => { tab = 'contas'; show(); } },
        ...(M ? [{ label: 'Importação de registros financeiros', icon: 'upload', run: openImport }] : []),
        ...(M && !inc ? [{ label: 'Lançar NF do fornecedor (XML)', icon: 'file-text', run: () => openNfImport(S, () => { SETUP = null; changed(); list(); }) }] : []),
        { label: 'Exportar CSV', icon: 'download', run: exportCsv },
        { label: 'Imprimir lista', icon: 'printer', run: () => printList(inc ? 'Contas a receber' : 'Contas a pagar', $('#lst', box)) },
      ],
    });
    await LV.reload();
  }
  const filterQs = () => { const L = LV ? LV.S : state, amt = L.amount ? parseMoney(L.amount) : null;
    return `kind=${state.kind}&status=${L.status}&q=${encodeURIComponent(L.q || '')}&from=${L.from || ''}&to=${L.to || ''}&category=${L.cat || ''}&method=${L.method || ''}&account=${state.account || ''}&cost_center=${L.cc || ''}&group=${L.group || ''}&seller=${L.seller || ''}&document=${encodeURIComponent(L.document || '')}${amt > 0 ? `&amount=${amt}` : ''}`; };
  const list = () => (LV ? LV.reload({ keep: true }) : show());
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
    const act = (path, x) => M ? `<button class="icon-btn" data-ed="${path}|${x.id}" aria-label="Editar">${icon('edit')}</button><button class="icon-btn" data-ar="${path}|${x.id}|${x.archived_at ? 1 : 0}" aria-label="${x.archived_at ? 'Restaurar' : 'Arquivar'}" title="${x.archived_at ? 'Restaurar' : 'Arquivar'}">${icon(x.archived_at ? 'rotate-ccw' : 'archive')}</button>${x.archived_at ? delBtn(path === 'accounts' ? 'fin_account' : path === 'categories' ? 'fin_category' : 'fin_cost_center', x.id, x.name) : ''}` : '';
    bindDelete(box, () => { SETUP = null; show(); });
    const catList = kind => S.categories.filter(c => c.kind === kind).map(c => `<div class="${c.archived_at ? 'muted-row' : ''}"><span class="t1">${esc(c.name)}</span>${kind === 'expense' ? badge(c.nature === 'variable' ? 'Variável' : 'Fixa', c.nature === 'variable' ? 'accent fin-nat' : 'neutral fin-nat') : ''}${c.archived_at ? badge('Arquivada', 'muted') : ''}${act('categories', c)}</div>`).join('');
    box.innerHTML = `<div class="dash">
      <section class="card w4"><div class="card-h">${icon('wallet')}<h3>Contas</h3>${M ? `<button class="btn secondary sm" id="tr" style="margin-left:auto">${icon('arrow-up-right')}Transferir</button><button class="btn primary sm" data-add="accounts">${icon('plus')}Nova conta</button>` : ''}</div>
        <div class="list">${S.accounts.map(a => `<div class="${a.archived_at ? 'muted-row' : ''}"><span class="t1"><b style="font-weight:550">${esc(a.name)}</b> <span class="hint">· ${ACC[a.kind]}${a.archived_at ? ' · arquivada' : ''}</span></span><b class="num ${a.balance_cents < 0 ? 'dn' : ''}">${brl(a.balance_cents)}</b>${act('accounts', a)}</div>`).join('')}</div>
        ${S.transfers.length ? `<details style="margin-top:12px"><summary class="hint">Transferências recentes</summary><div class="list">${S.transfers.map(t => `<div class="${t.canceled_at ? 'muted-row' : ''}"><span class="t1">${fmtDateFull(t.date)} · ${esc(t.from_name)} → ${esc(t.to_name)}${t.description ? ' · ' + esc(t.description) : ''}</span><b class="num">${brl(t.amount_cents)}</b>${t.canceled_at ? badge('Cancelada', 'muted') : M ? `<button class="btn ghost sm" data-trc="${t.id}">Cancelar</button>` : ''}</div>`).join('')}</div></details>` : ''}</section>
    </div>
    <div class="fin-cats"><div>
      <section class="card w2"><div class="card-h">${icon('arrow-down-right')}<h3>Categorias de receita</h3>${M ? `<button class="btn ghost sm" data-add="categories|income" style="margin-left:auto">${icon('plus')}Nova</button>` : ''}</div><div class="list">${catList('income')}</div></section>
      <section class="card w2"><div class="card-h">${icon('layers')}<h3>Centros de custo</h3>${M ? `<button class="btn ghost sm" data-add="cost-centers" style="margin-left:auto">${icon('plus')}Novo</button>` : ''}</div>
        ${S.cost_centers.length ? `<div class="list">${S.cost_centers.map(c => `<div class="${c.archived_at ? 'muted-row' : ''}"><span class="t1">${esc(c.name)}</span>${c.archived_at ? badge('Arquivado', 'muted') : ''}${act('cost-centers', c)}</div>`).join('')}</div>` : '<p class="hint">Opcional: separe resultados por área, projeto ou loja.</p>'}</section>
    </div><div>
      <section class="card w2"><div class="card-h">${icon('arrow-up-right')}<h3>Categorias de despesa</h3>${M ? `<button class="btn ghost sm" data-add="categories|expense" style="margin-left:auto">${icon('plus')}Nova</button>` : ''}</div><div class="list">${catList('expense')}</div></section>
    </div></div>`;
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

  function rowMenu(btn) {
    document.querySelectorAll('.fin-rm').forEach(x => x.remove());
    const row = (LV ? LV.rows() : []).find(r => r.id === btn.dataset.kb); if (!row) return;
    const open = row.status === 'pending' || row.status === 'overdue', inc = row.kind === 'income';
    const m = document.createElement('div'); m.className = 'fin-rm'; m.setAttribute('role', 'menu');
    m.innerHTML = [open && M ? `<button role="menuitem" data-pay="${row.id}">${icon('check')}${inc ? 'Receber (dar baixa)' : 'Pagar (dar baixa)'}</button>` : '', `<button role="menuitem" data-open="${row.id}">${icon('edit')}${M ? 'Editar' : 'Abrir'}</button>`,
      open && M ? `<button role="menuitem" data-c1="${row.id}">${icon('x')}Cancelar conta</button>` : ''].join('');
    document.body.appendChild(m); const r = btn.getBoundingClientRect();
    m.style.top = `${Math.min(window.innerHeight - m.offsetHeight - 8, r.bottom + 4)}px`; m.style.left = `${Math.max(8, r.right - m.offsetWidth)}px`;
    const close = ev => { if (!m.contains(ev.target)) { m.remove(); document.removeEventListener('click', close, true); } };
    setTimeout(() => document.addEventListener('click', close, true), 0);
    m.addEventListener('click', async ev => {
      const b = ev.target.closest('button'); if (!b) return; m.remove(); document.removeEventListener('click', close, true);
      if (b.dataset.open) return openEntryForm(app, { id: b.dataset.open });
      if (b.dataset.pay) { const S = await loadSetup(); return openPay(app, row, S, () => { toast(inc ? 'Recebimento registrado' : 'Pagamento registrado', { tone: 'success' }); SETUP = null; changed(); }); }
      if (b.dataset.c1) { if (!(await confirmDialog({ title: 'Cancelar conta?', message: 'A conta sai das listas em aberto. Pode ser restaurada depois.', confirm: 'Cancelar conta', tone: 'danger' }))) return; try { await post(`/finance/entries/${row.id}/cancel`, {}); toast('Conta cancelada'); SETUP = null; changed(); list(); } catch (x) { toastError(x); } }
    });
  }
  root.addEventListener('click', async e => {
    const tb = e.target.closest('[data-tab]'); if (tb) { tab = tb.dataset.tab; return show(); }
    if (e.target.closest('#fcs')) return app.focus.set(app.focus.on(route.path) ? '' : route.path);
    if (e.target.closest('#nCx')) return openCashForm(app, { accountId: state.cxAcc });
    if (e.target.closest('#nIn')) return openEntryForm(app, { kind: 'income' });
    if (e.target.closest('#nOut')) return openEntryForm(app, { kind: 'expense' });
    const nw = e.target.closest('[data-new]'); if (nw) return openEntryForm(app, { kind: nw.dataset.new });
    const op = e.target.closest('[data-open]'); if (op) { e.preventDefault(); return openEntryForm(app, { id: op.dataset.open }); }
    const go = e.target.closest('[data-go]');
    if (go) { e.preventDefault(); const g = go.dataset.go; state.kind = g === 'rec' ? 'income' : 'expense'; state.status = g === 'overdue' ? 'overdue' : 'open'; state.page = 1; tab = g === 'rec' ? 'receber' : 'pagar'; box.innerHTML = ''; return show(); }
    const tg = e.target.closest('[data-tabgo]'); if (tg) { e.preventDefault(); tab = tg.dataset.tabgo; return show(); }
    const pay = e.target.closest('[data-pay]');
    if (pay) { e.stopPropagation(); const row = (LV ? LV.rows() : []).find(r => r.id === pay.dataset.pay); const S = await loadSetup(); return openPay(app, row, S, () => { toast(row.kind === 'income' ? 'Recebimento registrado' : 'Pagamento registrado', { tone: 'success' }); SETUP = null; changed(); }); }
    const pg = e.target.closest('[data-pg]'); if (pg && LV) { LV.S.page = (LV.S.page || 1) + Number(pg.dataset.pg); return LV.reload(); }
    const kb = e.target.closest('[data-kb]'); if (kb) { e.stopPropagation(); return rowMenu(kb); }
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
  const onData = () => { if (tab === 'pagar' || tab === 'receber') list(); else show(); };
  window.addEventListener('bout:data', onData);
  // modo foco: a lateral troca a aba sem recarregar; o botão do topo acompanha se o foco está ligado
  const onArea = e => { if (TABS.some(t => t[0] === e.detail)) { tab = e.detail; show(); } };
  const onFocus = () => { const f = $('#fcs', root); if (f) { const y = app.focus.on(route.path); f.setAttribute('aria-pressed', y); f.lastElementChild.textContent = y ? 'Sair do foco' : 'Focar no Financeiro'; } };
  window.addEventListener('bout:area-tab', onArea); window.addEventListener('bout:focus', onFocus);
  await show();
  if (M && query.get('novo')) openEntryForm(app, { kind: query.get('novo') === 'receita' ? 'income' : 'expense' });
  return () => { window.removeEventListener('bout:data', onData); window.removeEventListener('bout:area-tab', onArea); window.removeEventListener('bout:focus', onFocus); cleanupTab && cleanupTab(); };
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
