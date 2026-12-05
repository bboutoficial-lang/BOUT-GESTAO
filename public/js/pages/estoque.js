// BOUT Stock: produtos, movimentações, compras, inventário, relatórios (ABC, giro, reposição) e cadastros.
import { get, post, put } from '../api.js';
import { listView, downloadCsv, printList } from '../listview.js';
import { delBtn, delBtnText, bindDelete, bulkDelete } from '../trash.js';
import { nfeEntryPanel } from './nfe-entrada.js';
import { $, $$, esc, icon, empty, errorBox, skeleton, drawer, modal, toast, toastError, busy, opts, badge, fmtDateFull, fmtDateTime, localToday, confirmDialog , textMatch } from '../ui.js';

const brl = c => (c === null || c === undefined ? '—' : (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
function parseMoney(v) {
  let s = String(v ?? '').replace(/[R$\s]/g, '').trim(); if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.'); else if ((s.match(/\./g) || []).length > 1) s = s.replace(/\./g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return NaN;
  const [i, d = ''] = s.split('.'); return Number(i) * 100 + Number((d + '00').slice(0, 2));
}
const moneyVal = c => (c === null || c === undefined ? '' : (c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 }));
// quantidades em milésimos: "1,5" → 1500
export function parseQty(v, neg = false) {
  let s = String(v ?? '').trim().replace(/\s/g, ''); if (!s) return null;
  const n = neg && s.startsWith('-'); if (n) s = s.slice(1);
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  if (!/^\d+(\.\d{1,3})?$/.test(s)) return NaN;
  const [i, d = ''] = s.split('.'); const q = Number(i) * 1000 + Number((d + '000').slice(0, 3)); return n ? -q : q;
}
export const fmtQty = (q, unit = '') => `${(q / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 3 })}${unit ? ' ' + unit : ''}`;
const qVal = q => (q === null || q === undefined ? '' : (q / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 3 }));
const KIND = { in: 'Entrada', out: 'Saída', adjust: 'Ajuste', purchase: 'Compra', sale: 'Venda', return: 'Devolução', loss: 'Perda', transfer_in: 'Transferência (entrada)', transfer_out: 'Transferência (saída)', inventory: 'Inventário' };
const PST = { ordered: ['Em aberto', 'warning'], received: ['Recebido', 'success'], canceled: ['Cancelado', 'muted'], draft: ['Rascunho', 'neutral'] };
const changed = () => window.dispatchEvent(new CustomEvent('bout:data'));
let SET = null;
async function setup(force) { if (!SET || force) SET = await get('/stock/setup'); return SET; }

async function pickProduct(ctx, input, hidden, onPick) {
  let map = new Map(), tm;
  input.oninput = () => {
    hidden.value = (map.get(input.value) || {}).id || ''; if (hidden.value && onPick) onPick(map.get(input.value));
    clearTimeout(tm); const q = input.value.trim(); if (q.length < 2 || map.has(input.value)) return;
    tm = setTimeout(async () => { try { const r = await get('/stock/products?q=' + encodeURIComponent(q)); map = new Map(r.rows.map(p => [`${p.name} · ${p.sku}`, p])); input.list.innerHTML = r.rows.map(p => `<option value="${esc(p.name)} · ${esc(p.sku)}">`).join(''); const hit = map.get(input.value); hidden.value = hit ? hit.id : ''; if (hit && onPick) onPick(hit); } catch (_) {} }, 200);
  };
  input.addEventListener('keydown', async e => { // leitor de código de barras: digita e dá Enter
    if (e.key !== 'Enter' || !input.value.trim() || hidden.value) return; e.preventDefault();
    try { const p = await get('/stock/lookup?code=' + encodeURIComponent(input.value.trim())); const k = `${p.name} · ${p.sku}`; map.set(k, p); input.value = k; hidden.value = p.id; onPick && onPick(p); } catch (x) { toastError(x); }
  });
}

/* ---------- produto ---------- */
export async function openProductForm(app, id = null, onSaved) {
  let S; try { S = await setup(true); } catch (e) { return toastError(e); }
  let p = { unit: 'UN', min_qty_m: 0 };
  if (id) { try { p = await get('/stock/products/' + id); } catch (e) { return toastError(e); } }
  const d = drawer({ title: id ? p.name : 'Novo produto', body: `<form id="pF" class="form-grid" novalidate>
      <label class="field full"><span>Nome *</span><input class="input" name="name" value="${esc(p.name)}" maxlength="160" required></label>
      <label class="field"><span>SKU (código interno) *</span><input class="input" name="sku" value="${esc(p.sku)}" maxlength="60" required></label>
      <label class="field"><span>Código de barras</span><input class="input" name="barcode" value="${esc(p.barcode)}" maxlength="60" inputmode="numeric" placeholder="Use o leitor"></label>
      <label class="field"><span>Unidade de medida</span><select class="select" name="unit">${opts(S.measure_units.map(u => [u, u]), p.unit)}</select></label>
      <label class="field"><span>Estoque mínimo</span><input class="input num" name="min" inputmode="decimal" value="${esc(qVal(p.min_qty_m))}"></label>
      <label class="field"><span>Preço de venda (R$)</span><input class="input num" name="price" inputmode="decimal" value="${esc(moneyVal(p.price_cents))}" placeholder="0,00"></label>
      ${id ? `<div class="field"><span>Custo médio</span><b class="num" style="padding-top:10px">${brl(p.avg_cost_cents)}</b></div>` : `<label class="field"><span>Custo unitário (R$)</span><input class="input num" name="cost" inputmode="decimal" placeholder="0,00"></label>`}
      <label class="field"><span>Categoria</span><select class="select" name="category_id">${opts([['', '—'], ...S.categories.filter(c => !c.archived_at || c.id === p.category_id).map(c => [c.id, c.name])], p.category_id)}</select></label>
      <label class="field"><span>Fornecedor</span><select class="select" name="supplier_id">${opts([['', '—'], ...S.suppliers.filter(c => !c.archived_at || c.id === p.supplier_id).map(c => [c.id, c.name])], p.supplier_id)}</select></label>
      ${!id ? `<label class="field"><span>Estoque inicial</span><input class="input num" name="initial" inputmode="decimal" placeholder="0"></label>
        ${S.units_list.length > 1 ? `<label class="field"><span>Na unidade</span><select class="select" name="unit_id">${opts(S.units_list.map(u => [u.id, u.name]), '')}</select></label>` : ''}` : ''}
      <label class="field full"><span>Observações</span><textarea class="textarea" name="notes" maxlength="2000">${esc(p.notes)}</textarea></label>
      <details class="full"><summary class="hint" style="cursor:pointer">Dados fiscais (NF-e e NFC-e)${p.ncm ? ` · NCM ${esc(p.ncm)}` : ' · sem NCM'}</summary><div class="form-grid" style="margin-top:10px">
        <label class="field"><span>NCM (8 números)</span><input class="input" name="ncm" value="${esc(p.ncm || '')}" inputmode="numeric" maxlength="10" placeholder="Ex.: 87089990"></label>
        <label class="field"><span>CEST (se tiver)</span><input class="input" name="cest" value="${esc(p.cest || '')}" inputmode="numeric" maxlength="9"></label>
        <label class="field"><span>Origem da mercadoria</span><select class="select" name="fiscal_origin">${opts([['', 'Padrão da configuração fiscal'], ['0', '0 · Nacional'], ['1', '1 · Estrangeira (importação direta)'], ['2', '2 · Estrangeira (mercado interno)'], ['3', '3 · Nacional, importação 40% a 70%'], ['4', '4 · Nacional, processos básicos'], ['5', '5 · Nacional, importação até 40%'], ['6', '6 · Estrangeira sem similar, direta'], ['7', '7 · Estrangeira sem similar, interna'], ['8', '8 · Nacional, importação acima de 70%']], p.fiscal_origin ?? '')}</select></label>
        <label class="field"><span>CFOP próprio (vazio = padrão)</span><input class="input" name="cfop" value="${esc(p.cfop || '')}" inputmode="numeric" maxlength="4"></label>
        <p class="hint full" style="margin:0">O NCM é obrigatório para emitir nota deste produto. Confira com o seu contador.</p></div></details>
      ${id ? `<div class="full"><div class="field"><span>Saldo por unidade</span></div><div class="list">${p.balances.map(b => `<div><span class="t1">${esc(b.unit_name)}</span><span class="hint">${b.reserved_m ? `reservado ${fmtQty(b.reserved_m)} · ` : ''}</span><b class="num">${fmtQty(b.qty_m, p.unit)}</b></div>`).join('') || '<p class="hint">Sem saldo.</p>'}${p.incoming_m ? `<div><span class="t1">A receber (pedidos em aberto)</span><b class="num">${fmtQty(p.incoming_m, p.unit)}</b></div>` : ''}</div></div>
      ${p.cost_history.length ? `<details class="full"><summary class="hint">Histórico de custos</summary><div class="list">${p.cost_history.map(c => `<div><span class="t1">${fmtDateFull(c.date)} · ${KIND[c.kind]} de ${fmtQty(c.qty_m)}</span><b class="num">${brl(c.unit_value_cents)}</b></div>`).join('')}</div></details>` : ''}
      <details class="full" open><summary class="hint">Movimentações</summary><div class="list">${p.moves.map(m => `<div><span class="t1">${fmtDateTime(m.created_at)} · ${KIND[m.kind]}${m.note ? ' · ' + esc(m.note) : ''}<span class="hint"> · ${esc(m.unit_name)}${m.user ? ' · ' + esc(m.user) : ''}</span></span><b class="num ${m.qty_m < 0 ? 'dn' : 'up'}">${m.qty_m > 0 ? '+' : ''}${fmtQty(m.qty_m)}</b><span class="hint num">= ${fmtQty(m.balance_after_m)}</span></div>`).join('') || '<p class="hint">Nenhuma.</p>'}</div></details>` : ''}
    </form>`,
    footer: S.can.manage ? `${id ? `<button class="btn secondary" type="button" id="mv">${icon('arrow-up-right')}Movimentar</button><button class="btn danger-ghost" type="button" id="ar">${icon('archive')}${p.archived_at ? 'Restaurar' : 'Arquivar'}</button>${p.archived_at ? delBtnText('product', id, p.name) : ''}` : ''}<span class="grow"></span><button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="pF" id="pS">Salvar</button>` : '<span class="grow"></span><button class="btn secondary" data-close>Fechar</button>' });
  if (!S.can.manage) return;
  const f = $('#pF', d.el);
  f.onsubmit = async e => {
    e.preventDefault();
    const b = Object.fromEntries(new FormData(f)), price = b.price.trim() ? parseMoney(b.price) : null, min = b.min.trim() ? parseQty(b.min) : 0;
    if (Number.isNaN(price) || Number.isNaN(min)) return toast('Confira preço e estoque mínimo', { tone: 'error' });
    const body = { name: b.name, sku: b.sku, barcode: b.barcode || null, unit: b.unit, min_qty_m: min, price_cents: price, category_id: b.category_id || null, supplier_id: b.supplier_id || null, notes: b.notes || null, ncm: b.ncm || null, cest: b.cest || null, fiscal_origin: b.fiscal_origin === '' ? null : Number(b.fiscal_origin), cfop: b.cfop || null };
    if (!id) { const ini = b.initial ? parseQty(b.initial) : 0, cost = b.cost ? parseMoney(b.cost) : 0; if (Number.isNaN(ini) || Number.isNaN(cost)) return toast('Confira estoque inicial e custo', { tone: 'error' }); Object.assign(body, { initial_qty_m: ini || 0, initial_cost_cents: cost || 0, unit_id: b.unit_id || null }); }
    busy($('#pS', d.el), true);
    try { id ? await put('/stock/products/' + id, body) : await post('/stock/products', body); d.close(); toast('Produto salvo', { tone: 'success' }); changed(); onSaved && onSaved(); }
    catch (x) { toastError(x); busy($('#pS', d.el), false); }
  };
  bindDelete(d.el, () => { d.close(); changed(); onSaved && onSaved(); });
  const mv = $('#mv', d.el); if (mv) mv.onclick = () => { d.close(); openMove(app, p); };
  const ar = $('#ar', d.el); if (ar) ar.onclick = async () => { if (!p.archived_at && !(await confirmDialog({ title: 'Arquivar produto?', message: 'Sai das listas e do PDV. O histórico continua guardado.', confirm: 'Arquivar' }))) return; try { await post(`/stock/products/${id}/archive`, { restore: !!p.archived_at }); d.close(); changed(); } catch (x) { toastError(x); } };
}

async function openMove(app, product = null) {
  const S = await setup();
  const m = modal({ title: 'Movimentar estoque', body: `<form id="mF" class="form-grid">
    <label class="field full"><span>Produto *</span><input class="input" name="pname" list="mpDl" value="${product ? esc(`${product.name} · ${product.sku}`) : ''}" placeholder="Nome, SKU ou leia o código de barras" autocomplete="off"><datalist id="mpDl"></datalist><input type="hidden" name="product_id" value="${product ? product.id : ''}"></label>
    <label class="field"><span>Tipo</span><select class="select" name="kind">${opts([['in', 'Entrada'], ['out', 'Saída'], ['loss', 'Perda / avaria'], ['return', 'Devolução de cliente'], ['adjust', 'Ajuste (+ ou −)']], 'in')}</select></label>
    <label class="field"><span>Quantidade *</span><input class="input num" name="qty" inputmode="decimal" required></label>
    <label class="field" id="mC"><span>Custo unitário (R$)</span><input class="input num" name="cost" inputmode="decimal" placeholder="atualiza o custo médio"></label>
    ${S.units_list.length > 1 ? `<label class="field"><span>Unidade</span><select class="select" name="unit_id">${opts(S.units_list.map(u => [u.id, u.name]), '')}</select></label>` : ''}
    <label class="field full"><span>Observação</span><input class="input" name="note" maxlength="300" placeholder="Obrigatória em ajuste e perda"></label></form>`,
    actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="mF">Registrar</button>' });
  const f = $('#mF', m.el);
  pickProduct(app, f.pname, f.product_id);
  f.kind.onchange = () => { $('#mC', m.el).hidden = !['in', 'return'].includes(f.kind.value); };
  f.onsubmit = async e => {
    e.preventDefault(); const b = Object.fromEntries(new FormData(f));
    if (!b.product_id) return toast('Escolha o produto na lista', { tone: 'error' });
    const q = parseQty(b.qty, b.kind === 'adjust'), cost = b.cost ? parseMoney(b.cost) : null;
    if (!q || Number.isNaN(q) || Number.isNaN(cost)) return toast('Confira quantidade e custo', { tone: 'error' });
    try { const r = await post('/stock/moves', { product_id: b.product_id, kind: b.kind, qty_m: q, unit_cost_cents: cost, unit_id: b.unit_id || null, note: b.note || null }); m.close(); toast(`Registrado. Saldo: ${fmtQty(r.balance_m)}`, { tone: 'success' }); changed(); } catch (x) { toastError(x); }
  };
}

async function openPurchase(app, id = null, after) {
  const S = await setup(true);
  let p = { items: [], freight_cents: 0, status: 'ordered' };
  if (id) { try { p = await get('/stock/purchases/' + id); } catch (e) { return toastError(e); } }
  const ro = p.status !== 'ordered' ? 'disabled' : '';
  const row = it => `<div class="stk-it"><input class="input" name="pn" list="ppDl" value="${it ? esc(`${it.name} · ${it.sku}`) : ''}" placeholder="Produto" ${ro}><input type="hidden" name="pid" value="${it ? it.product_id : ''}"><input class="input num" name="q" inputmode="decimal" value="${it ? qVal(it.qty_m) : ''}" placeholder="Qtd." ${ro}><input class="input num" name="c" inputmode="decimal" value="${it ? moneyVal(it.cost_cents) : ''}" placeholder="Custo unit." ${ro}>${ro ? '' : `<button type="button" class="icon-btn" data-rm>${icon('x')}</button>`}</div>`;
  const m = modal({ title: id ? `Pedido de compra nº ${p.number}` : 'Novo pedido de compra', size: 'lg', body: `<form id="cF" class="form-grid">
    <label class="field"><span>Fornecedor</span><select class="select" name="supplier_id" ${ro}>${opts([['', '—'], ...S.suppliers.filter(s => !s.archived_at || s.id === p.supplier_id).map(s => [s.id, s.name])], p.supplier_id)}</select></label>
    <label class="field"><span>Previsão de entrega</span><input class="input" type="date" name="expected_date" value="${esc(p.expected_date || '')}" ${ro}></label>
    ${S.units_list.length > 1 ? `<label class="field"><span>Receber na unidade</span><select class="select" name="unit_id" ${ro}>${opts(S.units_list.map(u => [u.id, u.name]), p.unit_id)}</select></label>` : ''}
    <label class="field"><span>Frete (R$)</span><input class="input num" name="freight" inputmode="decimal" value="${esc(moneyVal(p.freight_cents))}" ${ro}></label>
    <div class="full"><datalist id="ppDl"></datalist><div id="its">${(p.items.length ? p.items : [null]).map(row).join('')}</div>${ro ? '' : `<button type="button" class="btn ghost sm" id="addI">${icon('plus')}Adicionar produto</button>`}</div>
    <label class="field full"><span>Observações</span><textarea class="textarea" name="notes" maxlength="2000" ${ro}>${esc(p.notes)}</textarea></label>
    <p class="full"><b>Total: <span id="ctot" class="num"></span></b></p></form>`,
    actions: `${id && p.status === 'ordered' ? `<button class="btn ghost" id="cCancel">Cancelar pedido</button><button class="btn secondary" id="cRecv">${icon('package')}Receber mercadoria</button>` : ''}<span class="grow"></span><button class="btn secondary" data-close>Fechar</button>${ro ? '' : '<button class="btn primary" form="cF">Salvar pedido</button>'}` });
  const f = $('#cF', m.el);
  const bindRow = r => pickProduct(app, $('[name=pn]', r), $('[name=pid]', r), prod => { const c = $('[name=c]', r); if (!c.value) c.value = moneyVal(prod.avg_cost_cents); calc(); });
  const calc = () => { let t = parseMoney(f.freight.value) || 0; $$('.stk-it', f).forEach(r => { const q = parseQty($('[name=q]', r).value) || 0, c = parseMoney($('[name=c]', r).value) || 0; t += Math.round(q * c / 1000); }); $('#ctot', m.el).textContent = brl(t); };
  $$('.stk-it', f).forEach(bindRow); f.addEventListener('input', calc); calc();
  f.addEventListener('click', e => { if (e.target.closest('[data-rm]') && $$('.stk-it', f).length > 1) { e.target.closest('.stk-it').remove(); calc(); } if (e.target.closest('#addI')) { $('#its', f).insertAdjacentHTML('beforeend', row(null)); bindRow($$('.stk-it', f).pop()); } });
  f.onsubmit = async e => {
    e.preventDefault();
    const items = $$('.stk-it', f).map(r => ({ product_id: $('[name=pid]', r).value, qty_m: parseQty($('[name=q]', r).value), cost_cents: parseMoney($('[name=c]', r).value) || 0 })).filter(i => i.product_id || i.qty_m);
    if (!items.length || items.some(i => !i.product_id || !(i.qty_m > 0) || Number.isNaN(i.cost_cents))) return toast('Escolha os produtos na lista e informe quantidade e custo', { tone: 'error' });
    const fr = parseMoney(f.freight.value) || 0;
    const body = { supplier_id: f.supplier_id.value || null, expected_date: f.expected_date.value || null, unit_id: f.unit_id ? f.unit_id.value : null, freight_cents: fr, notes: f.notes.value || null, items };
    try { id ? await put('/stock/purchases/' + id, body) : await post('/stock/purchases', body); m.close(); toast('Pedido salvo', { tone: 'success' }); after && after(); } catch (x) { toastError(x); }
  };
  const cc = $('#cCancel', m.el); if (cc) cc.onclick = async () => { if (!(await confirmDialog({ title: 'Cancelar pedido?', message: 'O pedido fica no histórico como cancelado.', confirm: 'Cancelar pedido' }))) return; try { await post(`/stock/purchases/${id}/cancel`, {}); m.close(); after && after(); } catch (x) { toastError(x); } };
  const cr = $('#cRecv', m.el); if (cr) cr.onclick = async () => {
    const r = modal({ title: 'Receber mercadoria', body: `<form id="rF" class="form-grid"><p class="full">Os produtos entram no estoque com o custo do pedido (frete rateado) e o custo médio é atualizado.</p>
      ${S.can.finance && !p.fin_entry_id ? `<label class="check full"><input type="checkbox" name="pay" id="rP" checked> <span>Lançar a pagar no Financeiro (${esc($('#ctot', m.el).textContent)})</span></label><label class="field" id="rD"><span>Vencimento</span><input class="input" type="date" name="due" value="${localToday()}"></label>` : ''}</form>`,
      actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn primary" form="rF">Confirmar recebimento</button>' });
    const rp = $('#rP', r.el); if (rp) rp.onchange = () => { $('#rD', r.el).hidden = !rp.checked; };
    $('#rF', r.el).onsubmit = async ev => { ev.preventDefault(); const x = ev.target; try { await post(`/stock/purchases/${id}/receive`, { payable: x.pay && x.pay.checked ? { due_date: x.due.value } : null }); r.close(); m.close(); toast('Mercadoria recebida', { tone: 'success' }); changed(); after && after(); } catch (er) { toastError(er); } };
  };
}

/* ---------- página ---------- */
export default async function render({ root, query, app, route }) {
  let S, full = true;
  try { S = await setup(true); }
  catch (e) {
    // Balconista (só stock.counter) no perfil autopeças: vê Hoje, Balcão e Aplicações, sem o estoque completo nem custos
    let P = null; if (e.status === 403) { try { P = await get('/parts/setup'); } catch (_) {} }
    if (!P || P.profile !== 'autopecas' || !P.can.counter) { root.innerHTML = errorBox(e, false); return; }
    full = false; S = { profile: P.profile, units_list: P.units, categories: [], suppliers: [], can: { manage: false, purchase: false, counter: true, approve: false, finance: false } };
  }
  const AP = S.profile === 'autopecas' ? await import('./autopecas.js') : null;   // perfil Comerciante de autopeças
  const VT = S.profile === 'vestuario' ? await import('./vestuario.js') : null;   // perfil Lojista de vestuário: grade para o estoquista receber
  const VX = VT && { state: {}, go: () => {}, refresh: () => show(), openSale: () => {} };
  // Monte seu app: só as partes que a empresa deixou ligadas
  const TABS = app.area.visible('stock', [...(AP ? [['hoje', 'Hoje', 'calendar'], ['balcao', 'Balcão', 'handshake'], ['aplicacoes', 'Aplicações', 'search']] : []), ...(VT ? [['grade', 'Grade de produtos', 'layers']] : []),
    ...(full ? [['produtos', AP ? 'Estoque' : 'Produtos', 'package'], ['movimentos', 'Movimentações', 'history'], ['compras', 'Compras', 'shopping-bag'], ['nfe', 'NF de entrada', 'receipt'], ['inventario', 'Inventário', 'check-square'], ['relatorios', 'Relatórios', 'bar-chart'], ['cadastros', 'Fornecedores e categorias', 'layers']] : [])]);
  const st = { tab: TABS.some(t => t[0] === query.get('aba')) ? query.get('aba') : (TABS.find(t => t[0] === (AP ? 'hoje' : VT ? 'grade' : 'produtos')) || TABS[0] || ['produtos'])[0], q: '', unit: '', low: false, page: 1, pst: 'ordered', kind: '', range: '90' };
  const APX = AP && { state: {}, find: {}, go: (tab, params) => { if (params) APX.find = params; st.tab = tab; show(); }, refresh: () => show(), remember: q => { APX.find = q; } };
  root.innerHTML = `<div class="ph"><div><h2>${esc(app.label(route))}</h2><p>${AP ? 'Balcão com código equivalente, aplicação confirmada e saldo; reservas, reposição e conciliação com os canais.' : 'Produtos, saldos, compras e inventário com histórico que não pode ser alterado.'}</p></div>
    <div class="actions">${app.area.button(route)}${S.can.manage ? `<button class="btn secondary" id="nMv">${icon('arrow-up-right')}Movimentar</button><button class="btn primary" id="nP">${icon('plus')}Novo produto</button>` : ''}</div></div>
    <div class="seg fin-tabs" style="margin-bottom:18px">${TABS.map(([k, t, ic]) => `<button data-tab="${k}" class="${k === st.tab ? 'on' : ''}">${icon(ic)}${t}</button>`).join('')}</div><div id="stk">${skeleton(6)}</div>`;
  const box = $('#stk', root);
  async function show() {
    $$('[data-tab]', root).forEach(b => b.classList.toggle('on', b.dataset.tab === st.tab));
    history.replaceState(null, '', `#/${route.path}?aba=${st.tab}`);
    window.dispatchEvent(new CustomEvent('bout:subnav'));
    if (LV) { LV.destroy(); LV = null; }
    try { if (VT && st.tab === 'grade') await VT.grade(box, VX); else if (AP && st.tab === 'hoje') await AP.hoje(box, APX); else if (AP && st.tab === 'balcao') await AP.balcao(box, APX); else if (AP && st.tab === 'aplicacoes') await AP.aplicacoes(box, APX, APX.find);
      else if (st.tab === 'nfe') LV = nfeEntryPanel(box, S, () => changed());
      else await ({ produtos, movimentos, compras, inventario, relatorios, cadastros })[st.tab](); }
    catch (e) { box.innerHTML = errorBox(e); const r = $('[data-retry]', box); if (r) r.onclick = show; }
  }
  const unitSel = () => S.units_list.length > 1 ? `<select class="select" id="un" style="width:auto">${opts([['', 'Todas as unidades'], ...S.units_list.map(u => [u.id, u.name])], st.unit)}</select>` : '';
  let LV = null;
  const unitOpts = () => [['', 'Todas as unidades'], ...S.units_list.map(u => [u.id, u.name])];
  const askOne = (title, field, ok) => new Promise(res => {
    const m = modal({ title, body: `<form id="bkF" class="form-grid">${field}</form>`, actions: `<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="bkF">${esc(ok)}</button>` });
    let done = false;
    $('#bkF', m.el).onsubmit = ev => { ev.preventDefault(); done = true; const b = Object.fromEntries(new FormData(ev.target)); m.close(); res(b); };
    m.el.addEventListener('close', () => { if (!done) res(null); });
  });
  const bulk = async (ids, action, extra = {}) => {
    const r = await post('/stock/products/bulk', { ids, action, ...extra }); SET = null;
    return `${r.done} produto${r.done === 1 ? '' : 's'} atualizado${r.done === 1 ? '' : 's'}${r.skipped.length ? ` · ${r.skipped.length} pulado${r.skipped.length > 1 ? 's' : ''} (${r.skipped[0].reason})` : ''}`;
  };
  async function produtos() {
    box.innerHTML = '<div id="lvb"></div>';
    LV = listView($('#lvb', box), {
      filters: [
        { id: 'arch', label: 'Situação', type: 'radio', options: [['0', 'Ativos'], ['1', 'Arquivados']], def: '0' },
        { id: 'low', label: 'Saldo', type: 'radio', options: [['', 'Todos'], ['1', 'Abaixo do mínimo']], def: '' },
        { id: 'category', label: 'Categoria', type: 'select', options: [['', 'Todas as categorias'], ...S.categories.filter(c => !c.archived_at).map(c => [c.id, c.name])], def: '' },
        { id: 'supplier', label: 'Fornecedor', type: 'select', options: [['', 'Todos os fornecedores'], ...S.suppliers.filter(c => !c.archived_at).map(c => [c.id, c.name])], def: '' },
        ...(S.units_list.length > 1 ? [{ id: 'unit', label: 'Unidade', type: 'select', options: unitOpts(), def: '' }] : []),
      ],
      search: { id: 'q', placeholder: 'Nome, SKU ou código de barras' },
      state: { q: st.q, unit: st.unit, low: st.low ? '1' : '', page: st.page, ...(st.pf || {}) },
      onState: L => { st.q = L.q; st.unit = L.unit || ''; st.low = L.low === '1'; st.page = L.page; st.pf = { arch: L.arch, category: L.category, supplier: L.supplier }; },
      load: async L => {
        const r = await get(`/stock/products?q=${encodeURIComponent(L.q)}&unit=${L.unit || ''}&low=${L.low ? 1 : 0}&page=${L.page}&category=${L.category}&supplier=${L.supplier}&archived=${L.arch}`);
        const filtered = L.q || L.low || L.category || L.supplier || L.arch === '1';
        const html = r.rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Produto</th><th class="r">Disponível</th><th class="r hm">Reservado</th><th class="r hm">A receber</th><th class="r hm">Mínimo</th><th class="r hm">Custo médio</th><th class="r">Preço</th></tr></thead><tbody>
          ${r.rows.map(p => { const low = p.min_qty_m > 0 && p.available_m <= p.min_qty_m; return `<tr class="click" data-id="${p.id}" tabindex="0"><td><b style="font-weight:550">${esc(p.name)}</b><div class="hint">${esc(p.sku)}${p.barcode ? ' · ' + esc(p.barcode) : ''}${p.category ? ' · ' + esc(p.category) : ''}${p.supplier ? ' · ' + esc(p.supplier) : ''}</div></td>
            <td class="r num ${low ? 'dn' : ''}" style="font-weight:600">${fmtQty(p.available_m, p.unit)}${low ? ` ${icon('alert-triangle')}` : ''}</td><td class="r num hm">${p.reserved_m ? fmtQty(p.reserved_m) : '—'}</td><td class="r num hm">${p.incoming_m ? fmtQty(p.incoming_m) : '—'}</td><td class="r num hm">${p.min_qty_m ? fmtQty(p.min_qty_m) : '—'}</td><td class="r num hm">${brl(p.avg_cost_cents)}</td><td class="r num">${brl(p.price_cents)}</td></tr>`; }).join('')}</tbody></table></div>
          ${r.pages > 1 ? `<div class="pager"><span>Página ${r.page} de ${r.pages}</span><button class="btn secondary sm" data-pg="-1" ${r.page <= 1 ? 'disabled' : ''}>Anterior</button><button class="btn secondary sm" data-pg="1" ${r.page >= r.pages ? 'disabled' : ''}>Próxima</button></div>` : ''}`
          : empty('package', filtered ? 'Nenhum produto encontrado' : 'Nenhum produto ainda', filtered ? 'Mude a busca ou os filtros.' : 'Cadastre produtos com SKU, código de barras, preço e estoque mínimo.', S.can.manage && !filtered ? `<button class="btn primary" id="nP2">${icon('plus')}Cadastrar produto</button>` : '');
        const low = r.rows.filter(p => p.min_qty_m > 0 && p.available_m <= p.min_qty_m).length;
        const stockCost = r.rows.reduce((a, p) => a + Math.max(0, p.qty_m) * (p.avg_cost_cents || 0) / 1000, 0);
        return { html, rows: r.rows, info: [['Produtos', r.total], ['Abaixo do mínimo nesta página', low ? `<span class="dn">${low}</span>` : '0'], ['Estoque a custo nesta página', brl(Math.round(stockCost))]] };
      },
      actions: S.can.manage ? [
        { label: 'Reajustar preço', icon: 'trending-up', when: p => !p.archived_at && p.price_cents > 0, run: async ids => {
          const b = await askOne('Reajustar preço de venda', `<label class="field full"><span>Reajuste em % para ${ids.length} produto${ids.length > 1 ? 's' : ''} (use negativo para baixar)</span><input class="input num" name="pct" inputmode="decimal" placeholder="Ex.: 10 ou -5" required></label><p class="hint full">O novo preço é arredondado para o centavo. O custo não muda.</p>`, 'Reajustar');
          if (!b) return false; const pct = Number(String(b.pct).replace(',', '.'));
          if (!Number.isFinite(pct) || !pct) { toast('Reajuste inválido', { tone: 'error' }); return false; }
          return bulk(ids, 'price_pct', { pct });
        } },
        { label: 'Trocar categoria', icon: 'layers', run: async ids => {
          const b = await askOne('Trocar categoria', `<label class="field full"><span>Categoria de ${ids.length} produto${ids.length > 1 ? 's' : ''}</span><select class="select" name="v">${opts([['', 'Sem categoria'], ...S.categories.filter(c => !c.archived_at).map(c => [c.id, c.name])], '')}</select></label>`, 'Salvar');
          return b ? bulk(ids, 'category', { category_id: b.v || null }) : false;
        } },
        { label: 'Trocar fornecedor', icon: 'briefcase', run: async ids => {
          const b = await askOne('Trocar fornecedor', `<label class="field full"><span>Fornecedor de ${ids.length} produto${ids.length > 1 ? 's' : ''}</span><select class="select" name="v">${opts([['', 'Sem fornecedor'], ...S.suppliers.filter(c => !c.archived_at).map(c => [c.id, c.name])], '')}</select></label>`, 'Salvar');
          return b ? bulk(ids, 'supplier', { supplier_id: b.v || null }) : false;
        } },
        { label: 'Arquivar', icon: 'archive', tone: 'danger', when: p => !p.archived_at, confirm: n => `${n} produto${n > 1 ? 's saem' : ' sai'} das listas e do PDV. O histórico de movimentações continua e dá para restaurar depois.`, run: ids => bulk(ids, 'archive') },
        { label: 'Restaurar', icon: 'rotate-ccw', when: p => !!p.archived_at, run: ids => bulk(ids, 'restore') },
        bulkDelete('product', 'produto'),
      ] : [],
      tools: [
        { label: 'Exportar CSV (todos)', icon: 'download', run: () => exportCsv() },
        { label: 'Imprimir lista', icon: 'printer', run: () => printList('Produtos em estoque', $('#lvb', box)) },
        ...(S.can.manage ? [{ label: 'Movimentar estoque', icon: 'arrow-up-right', run: () => openMove(app) }] : []),
      ],
    });
    await LV.reload();
  }
  async function exportCsv() {
    const r = await get(`/stock/products?unit=${st.unit}&export=1`);
    downloadCsv(`estoque-${localToday()}.csv`, ['Produto', 'SKU', 'Código de barras', 'Unidade', 'Categoria', 'Fornecedor', 'Saldo', 'Reservado', 'Disponível', 'A receber', 'Mínimo', 'Custo médio', 'Preço'],
      r.rows.map(p => [p.name, p.sku, p.barcode, p.unit, p.category, p.supplier, qVal(p.qty_m), qVal(p.reserved_m), qVal(p.available_m), qVal(p.incoming_m), qVal(p.min_qty_m), moneyVal(p.avg_cost_cents), moneyVal(p.price_cents)]));
  }
  async function movimentos() {
    box.innerHTML = '<div id="lvb"></div>';
    LV = listView($('#lvb', box), {
      filters: [
        { id: 'kind', label: 'Tipo', type: 'select', options: [['', 'Todos os tipos'], ...Object.entries(KIND)], def: '' },
        ...(S.units_list.length > 1 ? [{ id: 'unit', label: 'Unidade', type: 'select', options: unitOpts(), def: '' }] : []),
      ],
      period: { from: 'from', to: 'to', label: 'Período' },
      state: { kind: st.kind, unit: st.unit, page: st.page },
      onState: L => { st.kind = L.kind; st.unit = L.unit || ''; st.page = L.page; },
      top: S.can.manage && S.units_list.length > 1 ? `<button class="btn secondary sm" id="trf">${icon('arrow-up-right')}Transferir entre unidades</button>` : '',
      load: async L => {
        const r = await get(`/stock/moves?kind=${L.kind}&unit=${L.unit || ''}&page=${L.page}&from=${L.from}&to=${L.to}`);
        const html = r.rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Quando</th><th>Produto</th><th>Tipo</th><th class="r">Qtd.</th><th class="r hm">Saldo</th><th class="hm">Por</th></tr></thead><tbody>
          ${r.rows.map(m => `<tr><td class="sub">${fmtDateTime(m.created_at)}</td><td><b style="font-weight:550">${esc(m.product)}</b><div class="hint">${esc(m.sku)}${S.units_list.length > 1 ? ' · ' + esc(m.unit_name) : ''}${m.note ? ' · ' + esc(m.note) : ''}</div></td><td>${esc(KIND[m.kind])}</td><td class="r num ${m.qty_m < 0 ? 'dn' : 'up'}">${m.qty_m > 0 ? '+' : ''}${fmtQty(m.qty_m, m.unit)}</td><td class="r num hm">${fmtQty(m.balance_after_m)}</td><td class="sub hm">${esc(m.user || '—')}</td></tr>`).join('')}</tbody></table></div>
          ${r.pages > 1 ? `<div class="pager"><span>Página ${r.page} de ${r.pages}</span><button class="btn secondary sm" data-pg="-1" ${r.page <= 1 ? 'disabled' : ''}>Anterior</button><button class="btn secondary sm" data-pg="1" ${r.page >= r.pages ? 'disabled' : ''}>Próxima</button></div>` : ''}` : empty('history', 'Nenhuma movimentação', 'Mude o período ou os filtros.');
        LV._moves = r.rows;
        return { html, rows: [], info: [['Movimentações', r.total], ['Entradas nesta página', r.rows.filter(m => m.qty_m > 0).length], ['Saídas nesta página', r.rows.filter(m => m.qty_m < 0).length], ['Histórico', 'não pode ser editado nem apagado']] };
      },
      tools: [
        { label: 'Exportar CSV da página', icon: 'download', run: () => { const rs = LV._moves || []; if (!rs.length) return toast('Nada para exportar', { tone: 'error' }); downloadCsv(`movimentacoes-${localToday()}.csv`, ['Quando', 'Produto', 'SKU', 'Tipo', 'Quantidade', 'Saldo', 'Unidade', 'Por', 'Observação'], rs.map(m => [fmtDateTime(m.created_at), m.product, m.sku, KIND[m.kind], qVal(m.qty_m), qVal(m.balance_after_m), m.unit_name, m.user, m.note])); } },
        { label: 'Imprimir lista', icon: 'printer', run: () => printList('Movimentações de estoque', $('#lvb', box)) },
      ],
    });
    await LV.reload();
  }
  async function compras() {
    box.innerHTML = '<div id="lvb"></div>';
    LV = listView($('#lvb', box), {
      filters: [{ id: 'pst', label: 'Situação', type: 'radio', options: [['ordered', 'Em aberto'], ['received', 'Recebidos'], ['canceled', 'Cancelados'], ['all', 'Todos']], def: 'ordered' }],
      state: { pst: st.pst },
      onState: L => { st.pst = L.pst; },
      top: S.can.purchase ? `<button class="btn primary sm" id="nPc">${icon('plus')}Novo pedido de compra</button>` : '',
      load: async L => {
        const rows = await get('/stock/purchases?status=' + L.pst);
        const html = rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Nº</th><th>Fornecedor</th><th class="hm">Itens</th><th class="hm">Previsão</th><th class="r">Total</th><th>Situação</th></tr></thead><tbody>
          ${rows.map(p => `<tr class="click" data-pc="${p.id}"><td class="num">${p.number}</td><td>${esc(p.supplier || '—')}${S.units_list.length > 1 ? `<div class="hint">${esc(p.unit_name)}</div>` : ''}</td><td class="hm">${p.items}</td><td class="sub hm">${p.expected_date ? fmtDateFull(p.expected_date) : '—'}</td><td class="r num">${brl(p.total_cents)}</td><td>${badge(...PST[p.status])}${p.fin_entry_id ? ' ' + badge('A pagar lançado', 'success') : ''}</td></tr>`).join('')}</tbody></table></div>` : empty('shopping-bag', 'Nenhum pedido aqui');
        return { html, rows: [], info: [['Pedidos', rows.length], ['Valor total', brl(rows.reduce((a, p) => a + (p.total_cents || 0), 0))]] };
      },
      tools: [{ label: 'Imprimir lista', icon: 'printer', run: () => printList('Pedidos de compra', $('#lvb', box)) }],
    });
    await LV.reload();
  }
  async function inventario() {
    const L = await get('/stock/inventories');
    const open = L.find(i => i.status === 'open');
    if (open && !st.invClosed) {
      const inv = await get('/stock/inventories/' + open.id);
      box.innerHTML = `<div class="callout accent" style="margin-bottom:14px">${icon('check-square')}<span class="grow">Inventário aberto em ${esc(inv.unit_name)} desde ${fmtDateTime(inv.created_at)}. Conte os produtos e digite a quantidade encontrada. Ao fechar, as diferenças viram ajustes no histórico.</span></div>
        <div class="toolbar"><input class="input" type="search" id="iq" placeholder="Filtrar ou ler código de barras"><span class="grow"></span>${S.can.manage ? `<button class="btn secondary sm" id="iSave">Salvar contagem</button><button class="btn primary sm" id="iClose">Fechar inventário</button><button class="btn ghost sm" id="iCancel">Cancelar</button>` : ''}</div>
        <div class="table-wrap"><table class="t" id="itab"><thead><tr><th>Produto</th><th class="r">No sistema</th><th class="r">Contado</th><th class="r">Diferença</th></tr></thead><tbody>
        ${inv.items.map(it => `<tr data-p="${it.product_id}" data-k="${esc((it.name + ' ' + it.sku + ' ' + (it.barcode || '')).toLowerCase())}"><td><b style="font-weight:550">${esc(it.name)}</b><div class="hint">${esc(it.sku)}</div></td><td class="r num">${fmtQty(it.expected_m, it.unit)}</td><td class="r"><input class="input num" style="width:110px;text-align:right" data-exp="${it.expected_m}" value="${it.counted_m === null ? '' : qVal(it.counted_m)}" inputmode="decimal" ${S.can.manage ? '' : 'disabled'}></td><td class="r num diff"></td></tr>`).join('')}</tbody></table></div>`;
      const upd = () => $$('#itab tbody tr', box).forEach(r => { const i = $('input', r), v = parseQty(i.value); const d = i.value.trim() && !Number.isNaN(v) ? v - Number(i.dataset.exp) : null; const c = $('.diff', r); c.textContent = d === null ? '' : (d > 0 ? '+' : '') + fmtQty(d); c.className = 'r num diff ' + (d < 0 ? 'dn' : d > 0 ? 'up' : ''); });
      upd(); box.addEventListener('input', e => { if (e.target.closest('#itab')) upd(); });
      $('#iq', box).oninput = e => { const q = e.target.value.trim().toLowerCase(); $$('#itab tbody tr', box).forEach(r => { r.hidden = q && !textMatch(r.dataset.k, q); }); };
      const counts = () => $$('#itab tbody tr', box).map(r => { const i = $('input', r); return { product_id: r.dataset.p, counted_m: i.value.trim() ? parseQty(i.value) : null }; });
      const save = async () => { const c = counts(); if (c.some(x => Number.isNaN(x.counted_m))) { toast('Há quantidades inválidas', { tone: 'error' }); return false; } await put(`/stock/inventories/${open.id}/count`, { counts: c }); return true; };
      if ($('#iSave', box)) {
        $('#iSave', box).onclick = async () => { try { if (await save()) toast('Contagem salva', { tone: 'success' }); } catch (x) { toastError(x); } };
        $('#iClose', box).onclick = async () => { if (!(await confirmDialog({ title: 'Fechar inventário?', message: 'Produtos contados com diferença serão ajustados. Produtos sem contagem ficam como estão.', confirm: 'Fechar e ajustar' }))) return; try { if (!(await save())) return; const r = await post(`/stock/inventories/${open.id}/close`, {}); toast(`Inventário fechado: ${r.adjusted} ajuste${r.adjusted === 1 ? '' : 's'}`, { tone: 'success' }); changed(); show(); } catch (x) { toastError(x); } };
        $('#iCancel', box).onclick = async () => { if (!(await confirmDialog({ title: 'Cancelar inventário?', message: 'Nada será ajustado.', confirm: 'Cancelar inventário' }))) return; await post(`/stock/inventories/${open.id}/close`, { cancel: true }).catch(toastError); show(); };
      }
      return;
    }
    box.innerHTML = `<div class="toolbar"><p class="hint grow">Faça a contagem física periodicamente para corrigir diferenças.</p>${S.can.manage ? `${S.units_list.length > 1 ? `<select class="select" id="iu" style="width:auto">${opts(S.units_list.map(u => [u.id, u.name]), '')}</select>` : ''}<button class="btn primary sm" id="nInv">${icon('plus')}Iniciar inventário</button>` : ''}</div>
      ${L.length ? `<div class="list card">${L.map(i => `<div><span class="t1">${fmtDateTime(i.created_at)} · ${esc(i.unit_name)}</span><span class="hint">${i.counted}/${i.items} contados</span>${badge(i.status === 'closed' ? 'Fechado' : i.status === 'open' ? 'Aberto' : 'Cancelado', i.status === 'closed' ? 'success' : 'neutral')}</div>`).join('')}</div>` : empty('check-square', 'Nenhum inventário ainda')}`;
  }
  async function relatorios() {
    const t = localToday(), from = st.range === 'month' ? t.slice(0, 8) + '01' : new Date(Date.parse(t) - (Number(st.range) - 1) * 864e5).toISOString().slice(0, 10);
    const r = await get(`/stock/reports?from=${from}&to=${t}`);
    const cls = { A: 'success', B: 'warning', C: 'neutral' };
    box.innerHTML = `<div class="toolbar"><div class="seg" id="rg">${[['30', '30 dias'], ['90', '90 dias'], ['180', '180 dias'], ['365', '12 meses']].map(([k, l]) => `<button data-rg="${k}" class="${st.range === k ? 'on' : ''}">${l}</button>`).join('')}</div><span class="hint">Saídas consideradas: vendas, saídas e perdas.</span></div>
      <div class="dash">
        <section class="card kpi"><div class="l">${icon('package')}Valor em estoque</div><div class="v num">${brl(r.stock_value_cents)}</div><div class="d"><span>pelo custo médio</span></div></section>
        <section class="card kpi"><div class="l">${icon('alert-triangle')}Para repor</div><div class="v num ${r.restock.length ? 'dn' : ''}">${r.restock.length}</div><div class="d"><span>produto${r.restock.length === 1 ? '' : 's'}</span></div></section>
        <section class="card w4"><div class="card-h">${icon('shopping-bag')}<h3>Sugestões de reposição</h3>${S.can.purchase && r.restock.length ? '<button class="btn primary sm" id="mkPc" style="margin-left:auto">Criar pedido de compra</button>' : ''}</div>
          ${r.restock.length ? `<div class="table-wrap" style="border:0"><table class="t"><thead><tr><th>Produto</th><th class="r">Disponível</th><th class="r">A receber</th><th class="r">Mínimo</th><th class="r">Saída/dia</th><th class="r">Sugestão</th></tr></thead><tbody>${r.restock.map(x => `<tr><td>${esc(x.name)}<div class="hint">${esc(x.sku)}${x.supplier ? ' · ' + esc(x.supplier) : ''}</div></td><td class="r num dn">${fmtQty(x.available_m, x.unit)}</td><td class="r num">${fmtQty(x.incoming_m)}</td><td class="r num">${fmtQty(x.min_qty_m)}</td><td class="r num">${fmtQty(x.daily_out_m)}</td><td class="r num" style="font-weight:600">${fmtQty(x.suggested_m, x.unit)}</td></tr>`).join('')}</tbody></table></div>` : empty('check', 'Nada para repor agora')}</section>
        <section class="card w2"><div class="card-h">${icon('pie-chart')}<h3>Curva ABC</h3><span class="hint">valor das saídas</span></div>
          ${r.abc.length ? `<div class="list">${r.abc.slice(0, 30).map(x => `<div>${badge(x.class, cls[x.class])}<span class="t1">${esc(x.name)}</span><span class="hint">${x.share_pct.toLocaleString('pt-BR')}%</span><b class="num">${brl(x.value_cents)}</b></div>`).join('')}</div><p class="hint" style="margin-top:8px">A: ~80% do valor · B: próximos 15% · C: restante</p>` : empty('pie-chart', 'Sem saídas no período')}</section>
        <section class="card w2"><div class="card-h">${icon('activity')}<h3>Giro de estoque</h3><span class="hint">saídas ÷ estoque médio</span></div>
          ${r.turnover.length ? `<div class="list">${r.turnover.slice(0, 30).map(x => `<div><span class="t1">${esc(x.name)}</span><span class="hint">${x.coverage_days === null ? 'sem saídas' : `cobre ~${x.coverage_days} dia${x.coverage_days === 1 ? '' : 's'}`}</span><b class="num">${x.turnover === null ? '—' : x.turnover.toLocaleString('pt-BR') + '×'}</b></div>`).join('')}</div>` : empty('activity', 'Sem dados')}</section>
      </div>`;
    const mk = $('#mkPc', box); if (mk) mk.onclick = async () => {
      // agrupa por fornecedor; produtos sem fornecedor vão juntos
      const groups = new Map(); for (const x of r.restock) { const k = x.supplier_id || ''; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(x); }
      try { let n = 0; for (const [sup, L] of groups) { await post('/stock/purchases', { supplier_id: sup || null, items: L.filter(x => x.suggested_m > 0).map(x => ({ product_id: x.product_id, qty_m: x.suggested_m, cost_cents: x.avg_cost_cents })) }); n++; } toast(`${n} pedido${n === 1 ? '' : 's'} de compra criado${n === 1 ? '' : 's'} (em aberto, revise antes de enviar)`, { tone: 'success', timeout: 6000 }); st.tab = 'compras'; show(); } catch (x) { toastError(x); }
    };
  }
  async function cadastros() {
    S = await setup(true);
    const list = (rows, kind) => rows.map(x => `<div class="${x.archived_at ? 'muted-row' : ''}"><span class="t1"><b style="font-weight:550">${esc(x.name)}</b>${kind === 'suppliers' ? `<span class="hint">${[x.document, x.phone, x.email].filter(Boolean).map(v => ' · ' + esc(v)).join('')}</span>` : ''}</span>${x.archived_at ? badge('Arquivado', 'muted') : ''}${(kind === 'suppliers' ? S.can.purchase : S.can.manage) ? `<button class="icon-btn" data-ced="${kind}|${x.id}">${icon('edit')}</button><button class="icon-btn" data-car="${kind}|${x.id}|${x.archived_at ? 1 : 0}">${icon(x.archived_at ? 'rotate-ccw' : 'archive')}</button>${x.archived_at ? delBtn(kind === 'suppliers' ? 'supplier' : 'stock_category', x.id, x.name) : ''}` : ''}</div>`).join('');
    bindDelete(box, () => { SET = null; show(); });
    box.innerHTML = `<div class="dash"><section class="card w2"><div class="card-h">${icon('building')}<h3>Fornecedores</h3>${S.can.purchase ? `<button class="btn ghost sm" data-cadd="suppliers" style="margin-left:auto">${icon('plus')}Novo</button>` : ''}</div>${S.suppliers.length ? `<div class="list">${list(S.suppliers, 'suppliers')}</div>` : '<p class="hint">Nenhum fornecedor.</p>'}</section>
      <section class="card w2"><div class="card-h">${icon('layers')}<h3>Categorias</h3>${S.can.manage ? `<button class="btn ghost sm" data-cadd="categories" style="margin-left:auto">${icon('plus')}Nova</button>` : ''}</div>${S.categories.length ? `<div class="list">${list(S.categories, 'categories')}</div>` : '<p class="hint">Nenhuma categoria.</p>'}</section></div>`;
  }
  function editCad(kind, x) {
    const sup = kind === 'suppliers';
    const m = modal({ title: (x ? 'Editar ' : 'Novo ') + (sup ? 'fornecedor' : 'categoria'), body: `<form id="kF" class="form-grid"><label class="field full"><span>Nome *</span><input class="input" name="name" value="${esc(x && x.name)}" maxlength="120" required></label>
      ${sup ? `<label class="field"><span>CNPJ/CPF</span><input class="input" name="document" value="${esc(x && x.document)}" maxlength="30"></label><label class="field"><span>Telefone</span><input class="input" name="phone" value="${esc(x && x.phone)}" maxlength="30"></label><label class="field full"><span>E-mail</span><input class="input" type="email" name="email" value="${esc(x && x.email)}" maxlength="160"></label><label class="field full"><span>Observações</span><textarea class="textarea" name="notes" maxlength="2000">${esc(x && x.notes)}</textarea></label>` : ''}</form>`,
      actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="kF">Salvar</button>' });
    $('#kF', m.el).onsubmit = async e => { e.preventDefault(); const b = Object.fromEntries(new FormData(e.target)); try { x ? await put(`/stock/${kind}/${x.id}`, b) : await post(`/stock/${kind}`, b); m.close(); SET = null; show(); } catch (er) { toastError(er); } };
  }
  function transfer() {
    const m = modal({ title: 'Transferir entre unidades', body: `<form id="tF" class="form-grid">
      <label class="field"><span>De</span><select class="select" name="from">${opts(S.units_list.map(u => [u.id, u.name]), S.units_list[0].id)}</select></label>
      <label class="field"><span>Para</span><select class="select" name="to">${opts(S.units_list.map(u => [u.id, u.name]), S.units_list[1].id)}</select></label>
      <label class="field full"><span>Produto</span><input class="input" name="pn" list="tDl" autocomplete="off" placeholder="Nome, SKU ou código"><datalist id="tDl"></datalist><input type="hidden" name="pid"></label>
      <label class="field"><span>Quantidade</span><input class="input num" name="q" inputmode="decimal"></label>
      <label class="field"><span>Observação</span><input class="input" name="note" maxlength="300"></label></form>`,
      actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="tF">Transferir</button>' });
    const f = $('#tF', m.el); pickProduct(app, f.pn, f.pid);
    f.onsubmit = async e => { e.preventDefault(); const q = parseQty(f.q.value); if (!f.pid.value || !(q > 0)) return toast('Escolha o produto e a quantidade', { tone: 'error' }); try { await post('/stock/transfers', { from_unit_id: f.from.value, to_unit_id: f.to.value, items: [{ product_id: f.pid.value, qty_m: q }], note: f.note.value || null }); m.close(); toast('Transferência registrada', { tone: 'success' }); changed(); } catch (x) { toastError(x); } };
  }

  root.addEventListener('click', async e => {
    const tb = e.target.closest('[data-tab]'); if (tb) { st.tab = tb.dataset.tab; st.page = 1; box.innerHTML = skeleton(6); return show(); }
    if (e.target.closest('#nP,#nP2')) return openProductForm(app, null, show);
    if (e.target.closest('#nMv')) return openMove(app);
    const tr = e.target.closest('tr[data-id]'); if (tr) return openProductForm(app, tr.dataset.id, show);
    const pg = e.target.closest('[data-pg]'); if (pg && LV) { LV.S.page = (LV.S.page || 1) + Number(pg.dataset.pg); return LV.reload(); }
    if (e.target.closest('#exp')) return exportCsv().catch(toastError);
        if (e.target.closest('#nPc')) return openPurchase(app, null, show);
    const pc = e.target.closest('[data-pc]'); if (pc) return openPurchase(app, pc.dataset.pc, show);
    if (e.target.closest('#nInv')) { const u = $('#iu', box); try { await post('/stock/inventories', { unit_id: u ? u.value : null }); show(); } catch (x) { toastError(x); } return; }
    const rg = e.target.closest('[data-rg]'); if (rg) { st.range = rg.dataset.rg; return show(); }
    if (e.target.closest('#trf')) return transfer();
    const ca = e.target.closest('[data-cadd]'); if (ca) return editCad(ca.dataset.cadd);
    const ce = e.target.closest('[data-ced]'); if (ce) { const [k, id] = ce.dataset.ced.split('|'); return editCad(k, S[k].find(x => x.id === id)); }
    const car = e.target.closest('[data-car]'); if (car) { const [k, id, a] = car.dataset.car.split('|'); try { await post(`/stock/${k}/${id}/archive`, { restore: a === '1' }); SET = null; show(); } catch (x) { toastError(x); } }
  });
  root.addEventListener('keydown', e => { const tr = e.target.closest('tr[data-id]'); if (tr && e.key === 'Enter') openProductForm(app, tr.dataset.id, show); });
  let tm;
  root.addEventListener('input', e => { if (e.target.id === 'qq') { clearTimeout(tm); tm = setTimeout(() => { st.q = e.target.value.trim(); st.page = 1; show().then(() => { const q = $('#qq', box); if (q) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); } }); }, 300); } });
  root.addEventListener('change', e => { if (e.target.id === 'un') { st.unit = e.target.value; st.page = 1; show(); } if (e.target.id === 'low') { st.low = e.target.checked; st.page = 1; show(); } if (e.target.id === 'mk') { st.kind = e.target.value; st.page = 1; show(); } });
  const onData = () => { if (LV) LV.reload({ keep: true }); else if (st.tab !== 'inventario') show(); };
  window.addEventListener('bout:data', onData);
  await show();
  if (query.get('id')) openProductForm(app, query.get('id'), show);
  const unwire = app.area.wire(root, route, k => { if (TABS.some(t => t[0] === k)) { st.tab = k; st.page = 1; box.innerHTML = skeleton(6); show(); } });
  return () => { window.removeEventListener('bout:data', onData); unwire(); };
}
