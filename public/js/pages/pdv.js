// BOUT PDV: vender (leitor de código de barras, carrinho, desconto, pagamentos com troco), caixa, vendas, relatórios.
import { get, post, put } from '../api.js';
import { listView, downloadCsv, printList } from '../listview.js';
import { $, $$, esc, icon, empty, errorBox, skeleton, modal, toast, toastError, busy, opts, badge, fmtDateFull, fmtDateTime, localToday, confirmDialog } from '../ui.js';

const brl = c => (c === null || c === undefined ? '—' : (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
function parseMoney(v) {
  let s = String(v ?? '').replace(/[R$\s]/g, '').trim(); if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.'); else if ((s.match(/\./g) || []).length > 1) s = s.replace(/\./g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return NaN;
  const [i, d = ''] = s.split('.'); return Number(i) * 100 + Number((d + '00').slice(0, 2));
}
function parseQty(v) { let s = String(v ?? '').trim(); if (!s) return null; if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.'); if (!/^\d+(\.\d{1,3})?$/.test(s)) return NaN; const [i, d = ''] = s.split('.'); return Number(i) * 1000 + Number((d + '000').slice(0, 3)); }
const fq = q => (q / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
const moneyVal = c => (c === null || c === undefined ? '' : (c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 }));
const changed = () => window.dispatchEvent(new CustomEvent('bout:data'));

function printReceipt(s) {
  const w = window.open('', '_blank', 'width=420,height=700'); if (!w) return toast('Permita pop-ups para imprimir', { tone: 'error' });
  const M = { cash: 'Dinheiro', pix: 'Pix', debit: 'Débito', credit: 'Crédito', other: 'Outro' };
  const paid = s.payments.reduce((a, p) => a + p.received_cents, 0);
  w.document.write(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Comprovante ${s.number}</title><style>
    body{font:12px/1.4 ui-monospace,Menlo,Consolas,monospace;width:300px;margin:10px auto;color:#000}h1{font-size:14px;text-align:center;margin:4px 0}.c{text-align:center}hr{border:0;border-top:1px dashed #000;margin:8px 0}
    table{width:100%;border-collapse:collapse}td{vertical-align:top;padding:1px 0}td.r{text-align:right;white-space:nowrap}.b{font-weight:700}@media print{body{margin:0}}</style></head><body>
    <h1>${esc(s.company.name)}</h1>${s.company.legal_name ? `<div class="c">${esc(s.company.legal_name)}${s.company.document ? '<br>' + esc(s.company.document) : ''}</div>` : ''}
    <hr><div class="c b">COMPROVANTE DE VENDA Nº ${s.number}</div><div class="c">${fmtDateTime(s.created_at)} · ${esc(s.unit_name)}</div><div class="c b">NÃO É DOCUMENTO FISCAL</div><hr>
    <table>${s.items.map(i => `<tr><td colspan="2">${esc(i.description)}</td></tr><tr><td>${fq(i.qty_m)} × ${brl(i.unit_price_cents)}</td><td class="r">${brl(i.total_cents)}</td></tr>`).join('')}</table><hr>
    <table><tr><td>Subtotal</td><td class="r">${brl(s.subtotal_cents)}</td></tr>${s.discount_cents ? `<tr><td>Desconto</td><td class="r">− ${brl(s.discount_cents)}</td></tr>` : ''}<tr class="b"><td>TOTAL</td><td class="r">${brl(s.total_cents)}</td></tr>
    ${s.payments.map(p => `<tr><td>${M[p.method]}${p.installments > 1 ? ` (${p.installments}x)` : ''}</td><td class="r">${brl(p.received_cents)}</td></tr>`).join('')}${paid > s.total_cents ? `<tr><td>Troco</td><td class="r">${brl(paid - s.total_cents)}</td></tr>` : ''}</table><hr>
    ${s.customer ? `<div>Cliente: ${esc(s.customer)}</div>` : ''}<div>Vendedor: ${esc(s.seller || '')} · Operador: ${esc(s.operator || '')}</div>${s.status === 'canceled' ? '<div class="c b">VENDA CANCELADA</div>' : ''}
    ${s.footer ? `<hr><div class="c">${esc(s.footer)}</div>` : ''}</body></html>`);
  w.document.close(); w.focus(); setTimeout(() => w.print(), 300);
}

export default async function render({ root, query, app, route }) {
  let ST;
  try { ST = await get('/pdv/state'); } catch (e) { root.innerHTML = errorBox(e, false); return; }
  const M = ST.can.manage;
  const VT = ST.profile === 'vestuario' ? await import('./vestuario.js') : null;   // perfil Lojista de vestuário
  const NF = app.moduleActive('fiscal') && app.can('fiscal.view');
  const TABS = [...(VT ? [['hoje', 'Hoje', 'calendar']] : []), ['vender', 'Vender', 'scan-barcode'], ...(VT ? [['grade', 'Grade de produtos', 'layers'], ['trocas', 'Trocas', 'rotate-ccw']] : []), ['vendas', 'Vendas', 'file-text'], ['pedidos', 'Pedidos de venda', 'shopping-bag'], ['propostas', 'Propostas comerciais', 'file-text'], ...(NF ? [['notas', 'Notas fiscais de saída', 'receipt']] : []), ['reversa', 'Logística reversa', 'rotate-ccw'], ['caixas', 'Caixas', 'wallet'], ...(M ? [['relatorios', 'Relatórios', 'bar-chart'], ['config', 'Configurar', 'settings']] : [])];
  const st = { tab: TABS.some(t => t[0] === query.get('aba')) ? query.get('aba') : VT ? 'hoje' : 'vender', cart: [], discount: 0, pays: [], customer: null, seller: app.S.boot.user.id, date: localToday() };
  const VX = VT && { state: {}, go: tab => { st.tab = tab; box.innerHTML = skeleton(5); show(); }, refresh: () => show(), refreshState: () => refreshState(), openSale: id => openSale(id).catch(toastError) };
  root.innerHTML = `<div class="ph"><div><h2>${esc(app.label(route))}</h2><p>Vendas no balcão com baixa no estoque e entrada no financeiro.</p></div><div class="actions" id="regBar"></div></div>
    <div class="seg fin-tabs" style="margin-bottom:18px">${TABS.map(([k, t, ic]) => `<button data-tab="${k}" class="${k === st.tab ? 'on' : ''}">${icon(ic)}${t}</button>`).join('')}</div><div id="pdv">${skeleton(5)}</div>`;
  const box = $('#pdv', root);
  const refreshState = async () => { ST = await get('/pdv/state'); drawBar(); };
  function drawBar() {
    const r = ST.register;
    $('#regBar', root).innerHTML = r ? `<span class="hint">Caixa aberto ${fmtDateTime(r.opened_at)} · ${r.sales_count} venda${r.sales_count === 1 ? '' : 's'} · dinheiro esperado <b class="num">${brl(r.expected_cash_cents)}</b></span>
      <button class="btn secondary sm" data-cash="supply">Suprimento</button><button class="btn secondary sm" data-cash="withdrawal">Sangria</button><button class="btn secondary sm" id="closeReg">${icon('lock')}Fechar caixa</button>` : '';
  }
  async function show() {
    $$('[data-tab]', root).forEach(b => b.classList.toggle('on', b.dataset.tab === st.tab));
    history.replaceState(null, '', `#/${route.path}?aba=${st.tab}`);
    drawBar();
    if (LV) { LV.destroy(); LV = null; }
    try { if (VT && ['hoje', 'grade', 'trocas'].includes(st.tab)) await VT[st.tab](box, VX);
      else if (st.tab === 'pedidos' || st.tab === 'propostas') LV = await (await import('./pedidos.js')).ordersPanel(box, app, st.tab === 'pedidos' ? 'order' : 'quote');
      else if (st.tab === 'notas') LV = await (await import('./fiscal.js')).notesPanel(box);
      else if (st.tab === 'reversa') LV = (await import('./reversa.js')).returnsPanel(box, app);
      else await ({ vender, vendas, caixas, relatorios, config })[st.tab](); } catch (e) { box.innerHTML = errorBox(e); const r = $('[data-retry]', box); if (r) r.onclick = show; }
  }

  /* ----- vender ----- */
  const subtotal = () => st.cart.reduce((a, l) => a + Math.round(l.price * l.qty / 1000), 0);
  const total = () => Math.max(0, subtotal() - st.discount);
  const paid = () => st.pays.reduce((a, p) => a + p.amount, 0);
  async function vender() {
    if (!ST.register) {
      box.innerHTML = `<section class="card" style="max-width:460px"><div class="card-h">${icon('wallet')}<h3>Abrir caixa</h3></div><form id="opF" class="form-grid">
        ${ST.units.length > 1 ? `<label class="field full"><span>Unidade</span><select class="select" name="unit_id">${opts(ST.units.map(u => [u.id, u.name]), '')}</select></label>` : ''}
        <label class="field full"><span>Fundo de troco (R$)</span><input class="input num" name="opening" inputmode="decimal" value="0,00"></label>
        <div class="full"><button class="btn primary">Abrir caixa</button></div></form></section>`;
      $('#opF', box).onsubmit = async e => { e.preventDefault(); const v = parseMoney(e.target.opening.value) || 0; if (Number.isNaN(v)) return toast('Valor inválido', { tone: 'error' }); try { await post('/pdv/registers/open', { opening_cents: v, unit_id: e.target.unit_id ? e.target.unit_id.value : null }); await refreshState(); show(); } catch (x) { toastError(x); } };
      return;
    }
    box.innerHTML = `<div class="pdv">
      <section class="card pdv-left"><form id="scF" class="pdv-scan">${icon('scan-barcode')}<input class="input" id="scan" placeholder="Leia o código de barras ou digite nome/SKU e Enter" autocomplete="off" autofocus><input class="input num" id="sq" value="1" inputmode="decimal" title="Quantidade" aria-label="Quantidade" style="width:70px"></form>
        <div id="sr" class="list"></div><div id="cart"></div></section>
      <section class="card pdv-right" id="side"></section></div>`;
    drawCart(); drawSide();
    const scan = $('#scan', box); scan.focus();
    let tm;
    scan.oninput = () => { clearTimeout(tm); const q = scan.value.trim(); if (q.length < 2) { $('#sr', box).innerHTML = ''; return; } tm = setTimeout(async () => { try { const r = await get('/pdv/products?q=' + encodeURIComponent(q)); $('#sr', box).innerHTML = r.rows.slice(0, 6).map(p => `<a href="#" data-add="${p.id}"><span class="t1">${esc(p.name)}<span class="hint"> · ${esc(p.sku)} · ${fq(p.available_m)} ${esc(p.unit)} disp.</span></span><b class="num">${brl(p.price_cents)}</b></a>`).join(''); box._found = r.rows; } catch (_) {} }, 200); };
    $('#scF', box).onsubmit = async e => {
      e.preventDefault(); const q = scan.value.trim(); if (!q) return;
      try { const p = await get('/pdv/lookup?code=' + encodeURIComponent(q)); addItem(p); }
      catch (x) { const f = (box._found || []).filter(p => p.name.toLowerCase().includes(q.toLowerCase()) || p.sku.toLowerCase() === q.toLowerCase()); if (f.length === 1) addItem(f[0]); else toast(f.length ? 'Escolha o produto na lista' : x.message, { tone: 'error' }); }
    };
  }
  function addItem(p) {
    if (p.price_cents === null) return toast(`${p.name} não tem preço de venda cadastrado`, { tone: 'error' });
    const q = parseQty($('#sq', box).value) || 1000;
    const l = st.cart.find(x => x.id === p.id); if (l) l.qty += q; else st.cart.push({ id: p.id, name: p.name, sku: p.sku, unit: p.unit, price: p.price_cents, list: p.price_cents, qty: q, avail: p.available_m });
    $('#scan', box).value = ''; $('#sq', box).value = '1'; $('#sr', box).innerHTML = ''; drawCart(); drawSide(); $('#scan', box).focus();
  }
  function drawCart() {
    const c = $('#cart', box); if (!c) return;
    c.innerHTML = st.cart.length ? `<table class="t pdv-cart"><thead><tr><th>Item</th><th class="r">Qtd.</th><th class="r">Preço</th><th class="r">Total</th><th></th></tr></thead><tbody>
      ${st.cart.map((l, i) => `<tr><td><b style="font-weight:550">${esc(l.name)}</b><div class="hint">${esc(l.sku)}${l.qty > l.avail ? ` · <span class="dn">acima do estoque (${fq(l.avail)})</span>` : ''}</div></td>
        <td class="r"><input class="input num" data-q="${i}" value="${fq(l.qty)}" inputmode="decimal" style="width:76px;text-align:right"></td>
        <td class="r"><input class="input num" data-p="${i}" value="${moneyVal(l.price)}" inputmode="decimal" style="width:96px;text-align:right" ${M ? '' : 'title="Preço abaixo do cadastrado conta como desconto"'}></td>
        <td class="r num">${brl(Math.round(l.price * l.qty / 1000))}</td><td><button class="icon-btn" data-rm="${i}" aria-label="Remover">${icon('x')}</button></td></tr>`).join('')}</tbody></table>`
      : empty('scan-barcode', 'Carrinho vazio', 'Leia o código de barras ou busque o produto.');
  }
  function drawSide() {
    const sd = $('#side', box); if (!sd) return;
    const t = total(), p = paid(), troco = Math.max(0, p - t), falta = Math.max(0, t - p);
    sd.innerHTML = `<div class="pdv-total"><span>Total</span><b class="num">${brl(t)}</b></div>
      <div class="list"><div><span class="t1">Subtotal</span><b class="num">${brl(subtotal())}</b></div>
        <div><span class="t1">Desconto</span><input class="input num" id="disc" value="${moneyVal(st.discount)}" inputmode="decimal" style="width:110px;text-align:right" placeholder="0,00"></div></div>
      <label class="field"><span>Cliente (opcional)</span><input class="input" id="cust" list="cDl" value="${esc(st.customer ? st.customer.name : '')}" placeholder="Buscar cliente" autocomplete="off"><datalist id="cDl"></datalist></label>
      <label class="field"><span>Vendedor</span><select class="select" id="sel">${opts(ST.sellers.map(s => [s.id, s.name]), st.seller)}</select></label>
      <div class="field"><span>Pagamento</span><div class="pdv-meth">${Object.entries(ST.methods).map(([k, l]) => `<button type="button" class="btn secondary sm" data-m="${k}">${l}</button>`).join('')}</div></div>
      ${st.pays.length ? `<div class="list">${st.pays.map((x, i) => `<div><span class="t1">${ST.methods[x.method]}${x.method === 'credit' ? ` <select class="select" data-inst="${i}" style="width:auto;height:28px">${opts(Array.from({ length: 12 }, (_, k) => [k + 1, `${k + 1}x`]), x.installments)}</select>` : ''}</span><input class="input num" data-pa="${i}" value="${moneyVal(x.amount)}" inputmode="decimal" style="width:110px;text-align:right"><button class="icon-btn" data-prm="${i}">${icon('x')}</button></div>`).join('')}</div>` : ''}
      ${falta ? `<p class="hint">Falta: <b class="num dn">${brl(falta)}</b></p>` : troco ? `<p class="pdv-troco">Troco: <b class="num">${brl(troco)}</b></p>` : ''}
      <button class="btn primary pdv-go" id="go" ${st.cart.length && !falta ? '' : 'disabled'}>Finalizar venda (F2)</button>
      ${st.cart.length ? '<button class="btn ghost sm" id="clr" style="justify-self:center">Limpar</button>' : ''}`;
    let tm, map = new Map();
    const cu = $('#cust', sd);
    cu.oninput = () => { st.customer = map.get(cu.value) || null; clearTimeout(tm); const q = cu.value.trim(); if (q.length < 2 || map.has(cu.value)) return; tm = setTimeout(async () => { try { const r = await get('/customers?q=' + encodeURIComponent(q)); map = new Map(r.rows.map(c => [c.name, c])); $('#cDl', sd).innerHTML = r.rows.map(c => `<option value="${esc(c.name)}">`).join(''); st.customer = map.get(cu.value) || null; } catch (_) {} }, 200); };
    $('#sel', sd).onchange = e => { st.seller = e.target.value; };
    $('#disc', sd).onchange = e => { const v = parseMoney(e.target.value) || 0; if (Number.isNaN(v) || v > subtotal()) { toast('Desconto inválido', { tone: 'error' }); e.target.value = moneyVal(st.discount); return; } st.discount = v; st.pays = []; drawSide(); };
  }
  async function finish(authorizer = null) {
    const btn = $('#go', box); if (!btn || btn.disabled) return;
    busy(btn, true);
    try {
      const r = await post('/pdv/sales', { register_id: ST.register.id, items: st.cart.map(l => ({ product_id: l.id, qty_m: l.qty, unit_price_cents: l.price })), discount_cents: st.discount,
        payments: st.pays.map(p => ({ method: p.method, amount_cents: p.amount, installments: p.installments || 1 })), customer_id: st.customer ? st.customer.id : null, seller_user_id: st.seller, authorizer });
      st.cart = []; st.discount = 0; st.pays = []; st.customer = null;
      await refreshState(); vender();
      const m = modal({ title: `Venda nº ${r.number} concluída`, body: `<div class="pdv-done"><b class="num">${brl(r.total_cents)}</b>${r.change_cents ? `<p>Troco: <b class="num">${brl(r.change_cents)}</b></p>` : ''}</div>`, actions: '<button class="btn secondary" id="prt">Imprimir comprovante</button><button class="btn primary" data-close>Nova venda</button>' });
      $('#prt', m.el).onclick = async () => printReceipt(await get('/pdv/sales/' + r.id));
      m.el.addEventListener('close', () => { const s = $('#scan', box); s && s.focus(); });
      changed();
    } catch (x) {
      busy(btn, false);
      if (x.data && x.data.needs_authorization) {
        const m = modal({ title: 'Autorizar desconto', body: `<p class="muted" style="margin-bottom:12px">O desconto passou do limite de ${(ST.settings.max_discount_bp / 100).toLocaleString('pt-BR')}%. Um gestor precisa autorizar.</p><form id="auF" class="form-grid"><label class="field full"><span>E-mail do gestor</span><input class="input" type="email" name="email" required></label><label class="field full"><span>Senha</span><input class="input" type="password" name="password" required autocomplete="off"></label></form>`,
          actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="auF">Autorizar e finalizar</button>' });
        $('#auF', m.el).onsubmit = e => { e.preventDefault(); const a = { email: e.target.email.value, password: e.target.password.value }; m.close(); finish(a); };
      } else toastError(x);
    }
  }

  /* ----- vendas ----- */
  let LV = null;
  async function vendas() {
    const MN = { cash: 'Dinheiro', pix: 'Pix', debit: 'Débito', credit: 'Crédito', other: 'Outro' };
    if (LV) LV.destroy();
    box.innerHTML = '<div id="pvl"></div>';
    let shown = [];
    LV = listView($('#pvl', box), {
      filters: [
        { id: 'status', label: 'Situação', type: 'radio', options: [['', 'Todas'], ['completed', 'Concluídas'], ['canceled', 'Canceladas']], def: '' },
        { id: 'method', label: 'Forma de pagamento', type: 'select', options: [['', 'Todas as formas'], ...Object.entries(MN)], def: '' },
      ],
      search: { id: 'q', placeholder: 'Nº da venda, cliente ou vendedor' },
      period: { from: 'from', to: 'to', label: 'Período', defFrom: localToday(), defTo: localToday() },
      state: { from: st.date, to: st.dateTo || st.date },
      onState: L => { st.date = L.from || localToday(); st.dateTo = L.to || st.date; },
      load: async L => {
        const r = await get(`/pdv/sales?from=${L.from || localToday()}&to=${L.to || L.from || localToday()}`), q = L.q.toLowerCase();
        shown = r.rows.filter(s => (!L.status || s.status === L.status) && (!L.method || (s.methods || '').split(',').includes(L.method))
          && (!q || String(s.number) === q || (s.customer || '').toLowerCase().includes(q) || (s.seller || '').toLowerCase().includes(q)));
        box._sales = shown; const ok = shown.filter(s => s.status === 'completed'), tot = ok.reduce((x, s) => x + s.total_cents, 0);
        const html = shown.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Nº</th><th>Quando</th><th class="hm">Cliente</th><th class="hm">Vendedor</th><th class="hm">Pagamento</th><th class="r">Total</th><th></th></tr></thead><tbody>
          ${shown.map(s => `<tr class="click" data-sale="${s.id}"><td class="num">${s.number}</td><td class="sub">${L.from === L.to ? new Date(s.created_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : fmtDateTime(s.created_at)}</td><td class="sub hm">${esc(s.customer || '—')}</td><td class="sub hm">${esc(s.seller || '')}</td><td class="sub hm">${(s.methods || '').split(',').filter(Boolean).map(m => MN[m]).join(', ')}</td><td class="r num">${brl(s.total_cents)}</td><td class="r" style="white-space:nowrap">${s.status === 'canceled' ? badge('Cancelada', 'muted') : ''}<button class="icon-btn" data-sk="${s.id}" aria-label="Ações da venda">${icon('more-horizontal')}</button></td></tr>`).join('')}</tbody></table></div>`
          : empty('file-text', 'Nenhuma venda encontrada', 'Mude o período ou os filtros.');
        return { html, rows: [], info: [['Vendas', shown.length], ['Total concluído', brl(tot)], ['Ticket médio', ok.length ? brl(Math.round(tot / ok.length)) : '—'], ['Canceladas', shown.length - ok.length], ...(r.rows.length >= 300 ? [['Atenção', 'mostrando as 300 vendas mais recentes do período']] : [])] };
      },
      tools: [
        { label: 'Exportar CSV', icon: 'download', run: () => { if (!shown.length) return toast('Nada para exportar', { tone: 'error' }); downloadCsv(`vendas-pdv-${localToday()}.csv`, ['Nº', 'Quando', 'Cliente', 'Vendedor', 'Pagamento', 'Total', 'Situação'], shown.map(s => [s.number, fmtDateTime(s.created_at), s.customer, s.seller, (s.methods || '').split(',').filter(Boolean).map(m => MN[m]).join(', '), (s.total_cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 }), s.status === 'canceled' ? 'Cancelada' : 'Concluída'])); } },
        { label: 'Imprimir lista', icon: 'printer', run: () => printList('Vendas do PDV', $('#pvl', box)) },
      ],
    });
    await LV.reload();
  }
  // ⋮ da venda: só o que existe de verdade
  function saleMenu(btn) {
    document.querySelectorAll('.fin-rm').forEach(x => x.remove());
    const s = (box._sales || []).find(x => x.id === btn.dataset.sk); if (!s) return;
    const ok = s.status === 'completed', fis = app.moduleActive('fiscal') && app.can('fiscal.emit'), it = (k, ic, t) => `<button role="menuitem" data-a="${k}">${icon(ic)}${t}</button>`;
    const m = document.createElement('div'); m.className = 'fin-rm'; m.setAttribute('role', 'menu');
    m.innerHTML = [it('open', 'file-text', 'Abrir venda'), it('print', 'printer', 'Imprimir comprovante'), ok && fis ? it('nfce', 'receipt', 'Emitir NFC-e') + it('nfe', 'receipt', 'Emitir NF-e') : '',
      ok && M ? '<div style="border-top:1px solid var(--border);margin:4px 0"></div>' + it('return', 'rotate-ccw', 'Troca / devolução') + it('cancel', 'x', 'Cancelar venda') : ''].join('');
    document.body.appendChild(m); const r = btn.getBoundingClientRect();
    m.style.top = `${Math.max(8, Math.min(window.innerHeight - m.offsetHeight - 8, r.bottom + 4))}px`; m.style.left = `${Math.max(8, r.right - m.offsetWidth)}px`;
    const close = ev => { if (!m.contains(ev.target)) { m.remove(); document.removeEventListener('click', close, true); } };
    setTimeout(() => document.addEventListener('click', close, true), 0);
    m.addEventListener('click', async ev => {
      const b = ev.target.closest('[data-a]'); if (!b) return; m.remove(); document.removeEventListener('click', close, true);
      const a = b.dataset.a;
      if (a === 'nfce' || a === 'nfe') { location.hash = `#/fiscal?emitir=pdv:${s.id}:${a}`; return; }
      if (a === 'print') { try { printReceipt(await get('/pdv/sales/' + s.id)); } catch (x) { toastError(x); } return; }
      openSale(s.id, a).catch(toastError);
    });
  }
  async function openSale(id, then) {
    const s = await get('/pdv/sales/' + id);
    const MN = { cash: 'Dinheiro', pix: 'Pix', debit: 'Débito', credit: 'Crédito', other: 'Outro' };
    const m = modal({ title: `Venda nº ${s.number}`, size: 'lg', body: `<div style="display:grid;gap:12px"><div style="display:flex;gap:8px;flex-wrap:wrap">${s.status === 'canceled' ? badge('Cancelada', 'muted') : badge('Concluída', 'success')}<span class="hint">${fmtDateTime(s.created_at)} · ${esc(s.unit_name)} · vendedor ${esc(s.seller || '')}${s.customer ? ' · cliente ' + esc(s.customer) : ''}</span></div>
      <div class="list">${s.items.map(i => `<div><span class="t1">${esc(i.description)}${i.returned_m ? ` <span class="hint">· devolvido ${fq(i.returned_m)}</span>` : ''}</span><span class="hint num">${fq(i.qty_m)} × ${brl(i.unit_price_cents)}</span><b class="num">${brl(i.total_cents)}</b></div>`).join('')}
        ${s.discount_cents ? `<div><span class="t1">Desconto${s.discount_authorized_by ? ' (autorizado)' : ''}</span><b class="num">− ${brl(s.discount_cents)}</b></div>` : ''}<div><span class="t1"><b>Total</b></span><b class="num">${brl(s.total_cents)}</b></div>
        ${s.payments.map(p => `<div><span class="t1">${MN[p.method]}${p.installments > 1 ? ` ${p.installments}x` : ''}</span><b class="num">${brl(p.amount_cents)}</b></div>`).join('')}</div>
      ${s.returns.length ? `<div class="list">${s.returns.map(r => `<div><span class="t1">${r.kind === 'exchange' ? 'Troca' : 'Devolução'} ${fmtDateTime(r.created_at)} · ${r.items.map(i => `${fq(i.qty_m)} ${esc(i.description)}`).join(', ')}</span><b class="num">${brl(r.amount_cents)}</b></div>`).join('')}</div>` : ''}
      ${s.cancel_reason ? `<p class="hint">Cancelada: ${esc(s.cancel_reason)}</p>` : ''}</div>`,
      actions: `<button class="btn secondary" id="sp">Imprimir comprovante</button>${app.moduleActive('fiscal') && app.can('fiscal.emit') && s.status === 'completed' && !s.returns.length ? `<a class="btn secondary" data-close href="#/fiscal?emitir=pdv:${s.id}:nfce">${icon('receipt')}Emitir NFC-e</a>` : ''}${M && s.status === 'completed' ? `<button class="btn secondary" id="sr">Troca / devolução</button>${s.returns.length ? '' : '<button class="btn ghost" id="sc">Cancelar venda</button>'}` : ''}<span class="grow"></span><button class="btn primary" data-close>Fechar</button>` });
    $('#sp', m.el).onclick = () => printReceipt(s);
    const sc = $('#sc', m.el); if (sc) sc.onclick = async () => {
      const r = prompt('Motivo do cancelamento:'); if (!r || !r.trim()) return;
      try { await post(`/pdv/sales/${id}/cancel`, { reason: r.trim() }); m.close(); toast('Venda cancelada: estoque e financeiro ajustados'); changed(); show(); } catch (x) { toastError(x); }
    };
    const srb = $('#sr', m.el); if (srb) srb.onclick = () => {
      m.close();
      const items = s.items.filter(i => i.qty_m > i.returned_m);
      const d = modal({ title: `Troca ou devolução · venda nº ${s.number}`, body: `<form id="rtF" class="form-grid">
        <label class="field"><span>Tipo</span><select class="select" name="kind">${opts([['return', 'Devolução'], ['exchange', 'Troca (cliente leva outro produto)']], 'return')}</select></label>
        <label class="field"><span>Como devolver o valor</span><select class="select" name="refund">${opts([['cash', 'Dinheiro do caixa'], ['pix', 'Pix'], ['card', 'Estorno no cartão'], ['credit_note', 'Vale-troca'], ['none', 'Sem devolução de valor']], 'cash')}</select></label>
        <div class="full">${items.map(i => `<label class="pdv-ret"><span>${esc(i.description)}<span class="hint"> · pode devolver ${fq(i.qty_m - i.returned_m)}</span></span><input class="input num" data-it="${i.id}" data-max="${i.qty_m - i.returned_m}" placeholder="0" inputmode="decimal" style="width:90px"></label>`).join('')}</div>
        <label class="field full"><span>Observação</span><input class="input" name="note" maxlength="300"></label><p class="hint full">Os itens voltam ao estoque. Numa troca, registre a nova venda normalmente.</p></form>`,
        actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="rtF">Confirmar</button>' });
      $('#rtF', d.el).onsubmit = async e => {
        e.preventDefault(); const f = e.target;
        const its = $$('[data-it]', f).map(i => ({ item_id: i.dataset.it, qty_m: parseQty(i.value) })).filter(x => x.qty_m);
        if (!its.length || its.some(x => Number.isNaN(x.qty_m))) return toast('Informe as quantidades', { tone: 'error' });
        try { const r = await post(`/pdv/sales/${id}/return`, { kind: f.kind.value, refund_method: f.refund.value, items: its, note: f.note.value || null }); d.close(); toast(`Registrado. Valor: ${brl(r.amount_cents)}`, { tone: 'success' }); await refreshState(); changed(); show(); } catch (x) { toastError(x); }
      };
    };
    if (then === 'return') { if (srb) srb.click(); else toast('Esta venda não aceita troca ou devolução', { tone: 'error' }); }
    if (then === 'cancel') { if (sc) sc.click(); else toast('Venda com troca ou devolução não pode ser cancelada', { tone: 'error' }); }
  }

  /* ----- caixas ----- */
  async function caixas() {
    const L = await get('/pdv/registers');
    box.innerHTML = L.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Abertura</th><th class="hm">Operador</th><th class="r">Vendas</th><th class="r">Esperado (dinheiro)</th><th class="r">Contado</th><th class="r">Diferença</th><th>Situação</th></tr></thead><tbody>
      ${L.map(r => { const d = r.counted_cents === null ? null : r.counted_cents - r.expected_cents; return `<tr><td class="sub">${fmtDateTime(r.opened_at)}${ST.units.length > 1 ? `<div class="hint">${esc(r.unit_name)}</div>` : ''}</td><td class="sub hm">${esc(r.operator)}</td><td class="r num">${brl(r.sales_cents)}<div class="hint">${r.sales_count} venda${r.sales_count === 1 ? '' : 's'}</div></td><td class="r num">${brl(r.status === 'open' ? r.expected_cash_cents : r.expected_cents)}</td><td class="r num">${r.counted_cents === null ? '—' : brl(r.counted_cents)}</td><td class="r num ${d < 0 ? 'dn' : d > 0 ? 'up' : ''}">${d === null ? '—' : brl(d)}</td><td>${r.status === 'open' ? badge('Aberto', 'success') : badge('Fechado', 'neutral')}</td></tr>`; }).join('')}</tbody></table></div>` : empty('wallet', 'Nenhum caixa ainda');
  }

  /* ----- relatórios ----- */
  async function relatorios() {
    const t = localToday(), from = st.rfrom || t.slice(0, 8) + '01', to = st.rto || t;
    const r = await get(`/pdv/reports?from=${from}&to=${to}`);
    const MN = { cash: 'Dinheiro', pix: 'Pix', debit: 'Débito', credit: 'Crédito', other: 'Outro' };
    box.innerHTML = `<div class="toolbar"><label class="fin-inl">De <input class="input" type="date" id="rf" value="${from}"></label><label class="fin-inl">Até <input class="input" type="date" id="rt" value="${to}"></label></div>
      <div class="dash"><section class="card kpi"><div class="l">Vendido</div><div class="v num up">${brl(r.total_cents)}</div><div class="d"><span>${r.count} venda${r.count === 1 ? '' : 's'}</span></div></section>
        <section class="card kpi"><div class="l">Ticket médio</div><div class="v num">${brl(r.avg_ticket_cents)}</div><div class="d"><span>por venda</span></div></section>
        <section class="card kpi"><div class="l">Descontos</div><div class="v num">${brl(r.discount_cents)}</div><div class="d"><span>concedidos</span></div></section>
        <section class="card kpi"><div class="l">Devoluções</div><div class="v num">${brl(r.returns_cents)}</div><div class="d"><span>no período</span></div></section>
        <section class="card w2"><div class="card-h"><h3>Por forma de pagamento</h3></div>${r.by_method.length ? `<div class="list">${r.by_method.map(x => `<div><span class="t1">${MN[x.method]}</span><span class="hint">${x.n}</span><b class="num">${brl(x.v)}</b></div>`).join('')}</div>` : empty('wallet', 'Sem vendas')}</section>
        <section class="card w2"><div class="card-h"><h3>Por vendedor</h3><span class="hint">com comissão</span></div>${r.by_seller.length ? `<div class="list">${r.by_seller.map(x => `<div><span class="t1">${esc(x.seller || '—')}</span><span class="hint">${x.n} · comissão ${brl(x.commission_cents)}</span><b class="num">${brl(x.v)}</b></div>`).join('')}</div>` : empty('users', 'Sem vendas')}</section>
        <section class="card w4"><div class="card-h"><h3>Produtos mais vendidos</h3></div>${r.top_products.length ? `<div class="list">${r.top_products.map(x => `<div><span class="t1">${esc(x.description)}</span><span class="hint num">${fq(x.qty_m)}</span><b class="num">${brl(x.v)}</b></div>`).join('')}</div>` : empty('package', 'Sem vendas')}</section></div>`;
    $('#rf', box).onchange = e => { st.rfrom = e.target.value; show(); }; $('#rt', box).onchange = e => { st.rto = e.target.value; show(); };
  }

  /* ----- configurar ----- */
  async function config() {
    const S = ST.settings;
    box.innerHTML = `<section class="card" style="max-width:760px"><form id="cfF" class="form-grid">
      <label class="field"><span>Desconto máximo sem autorização (%)</span><input class="input num" name="max_discount_pct" inputmode="decimal" value="${(S.max_discount_bp / 100).toLocaleString('pt-BR')}"></label>
      <label class="field"><span>Comissão dos vendedores (%)</span><input class="input num" name="commission_pct" inputmode="decimal" value="${(S.commission_bp / 100).toLocaleString('pt-BR')}"></label>
      <label class="check full"><input type="checkbox" name="allow_negative_stock" ${S.allow_negative_stock ? 'checked' : ''}> <span>Permitir vender mesmo sem saldo no estoque (o saldo fica negativo até corrigir)</span></label>
      <label class="field full"><span>Rodapé do comprovante</span><input class="input" name="receipt_footer" maxlength="300" value="${esc(S.receipt_footer || '')}" placeholder="Ex.: Trocas em até 30 dias com este comprovante."></label>
      <div class="full"><div class="field"><span>Financeiro: em que conta entra cada forma de pagamento e em quantos dias</span></div>
        ${Object.entries(ST.methods).map(([k, l]) => `<div class="pdv-mrow"><b>${l}</b><select class="select" data-macc="${k}">${opts([['', 'Conta padrão (Caixa)'], ...ST.accounts.map(a => [a.id, a.name])], S.methods[k].account_id)}</select><input class="input num" data-mdays="${k}" type="number" min="0" max="120" value="${S.methods[k].days}" style="width:80px"><span class="hint">dias</span></div>`).join('')}
        <p class="hint">0 dias = já entra como recebido. Cartões normalmente caem depois (débito ~1 dia, crédito ~30 dias).</p></div>
      <p class="hint full">Este PDV emite comprovante <b>não fiscal</b>. A emissão de NFC-e/NF-e só será liberada com integração fiscal autorizada.</p>
      <div class="full"><button class="btn primary">Salvar</button></div></form></section>`;
    $('#cfF', box).onsubmit = async e => {
      e.preventDefault(); const f = e.target;
      const methods = Object.fromEntries(Object.keys(ST.methods).map(k => [k, { account_id: $(`[data-macc="${k}"]`, f).value || null, days: $(`[data-mdays="${k}"]`, f).value }]));
      try { await put('/pdv/settings', { max_discount_pct: Number(f.max_discount_pct.value.replace(',', '.')), commission_pct: Number(f.commission_pct.value.replace(',', '.')), allow_negative_stock: f.allow_negative_stock.checked, receipt_footer: f.receipt_footer.value || null, methods }); toast('Configurações salvas', { tone: 'success' }); await refreshState(); } catch (x) { toastError(x); }
    };
  }

  root.addEventListener('click', async e => {
    const tb = e.target.closest('[data-tab]'); if (tb) { st.tab = tb.dataset.tab; box.innerHTML = skeleton(5); return show(); }
    const ad = e.target.closest('[data-add]'); if (ad) { e.preventDefault(); const p = (box._found || []).find(x => x.id === ad.dataset.add); if (p) addItem(p); return; }
    const rm = e.target.closest('[data-rm]'); if (rm) { st.cart.splice(Number(rm.dataset.rm), 1); st.pays = []; drawCart(); drawSide(); return; }
    const mb = e.target.closest('[data-m]'); if (mb) { const falta = total() - paid(); st.pays.push({ method: mb.dataset.m, amount: Math.max(0, falta), installments: 1 }); drawSide(); const inp = $$('[data-pa]', box).pop(); if (inp) { inp.focus(); inp.select(); } return; }
    const pr = e.target.closest('[data-prm]'); if (pr) { st.pays.splice(Number(pr.dataset.prm), 1); drawSide(); return; }
    if (e.target.closest('#go')) return finish();
    if (e.target.closest('#clr')) { if (await confirmDialog({ title: 'Limpar a venda?', message: 'Os itens do carrinho serão removidos.', confirm: 'Limpar' })) { st.cart = []; st.pays = []; st.discount = 0; st.customer = null; drawCart(); drawSide(); } return; }
    const sk = e.target.closest('[data-sk]'); if (sk) { e.stopPropagation(); return saleMenu(sk); }
    const sl = e.target.closest('[data-sale]'); if (sl) return openSale(sl.dataset.sale).catch(toastError);
    const cs = e.target.closest('[data-cash]');
    if (cs) { const k = cs.dataset.cash; const m = modal({ title: k === 'supply' ? 'Suprimento (colocar dinheiro no caixa)' : 'Sangria (retirar dinheiro do caixa)', body: `<form id="csF" class="form-grid"><label class="field"><span>Valor (R$)</span><input class="input num" name="v" inputmode="decimal" required></label><label class="field"><span>Observação</span><input class="input" name="note" maxlength="300"></label></form>`, actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="csF">Registrar</button>' });
      $('#csF', m.el).onsubmit = async ev => { ev.preventDefault(); const v = parseMoney(ev.target.v.value); if (!(v > 0)) return toast('Valor inválido', { tone: 'error' }); try { await post(`/pdv/registers/${ST.register.id}/cash`, { kind: k, amount_cents: v, note: ev.target.note.value || null }); m.close(); toast('Registrado', { tone: 'success' }); await refreshState(); } catch (x) { toastError(x); } }; return; }
    if (e.target.closest('#closeReg')) {
      const r = ST.register;
      const m = modal({ title: 'Fechar caixa', body: `<div class="list" style="margin-bottom:12px"><div><span class="t1">Fundo de troco</span><b class="num">${brl(r.opening_cents)}</b></div>${r.by_method.map(x => `<div><span class="t1">${ST.methods[x.method]}</span><b class="num">${brl(x.v)}</b></div>`).join('')}<div><span class="t1">Suprimentos</span><b class="num">${brl(r.supply_cents)}</b></div><div><span class="t1">Sangrias</span><b class="num">− ${brl(r.withdrawal_cents)}</b></div>${r.cash_refunds_cents ? `<div><span class="t1">Devoluções em dinheiro</span><b class="num">− ${brl(r.cash_refunds_cents)}</b></div>` : ''}<div><span class="t1"><b>Dinheiro esperado</b></span><b class="num">${brl(r.expected_cash_cents)}</b></div></div>
        <form id="clF" class="form-grid"><label class="field"><span>Dinheiro contado na gaveta (R$)</span><input class="input num" name="v" inputmode="decimal" required></label><label class="field"><span>Observação</span><input class="input" name="note" maxlength="300"></label></form>`,
        actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="clF">Fechar caixa</button>' });
      $('#clF', m.el).onsubmit = async ev => { ev.preventDefault(); const v = parseMoney(ev.target.v.value); if (v === null || Number.isNaN(v)) return toast('Informe o valor contado', { tone: 'error' }); try { const x = await post(`/pdv/registers/${r.id}/close`, { counted_cents: v, note: ev.target.note.value || null }); m.close(); toast(x.difference_cents ? `Caixa fechado com diferença de ${brl(x.difference_cents)}` : 'Caixa fechado sem diferença', { tone: x.difference_cents ? 'error' : 'success', timeout: 7000 }); await refreshState(); show(); } catch (er) { toastError(er); } };
    }
  });
  root.addEventListener('change', e => {
    const q = e.target.closest('[data-q]'); if (q) { const v = parseQty(q.value); if (!(v > 0)) { toast('Quantidade inválida', { tone: 'error' }); } else st.cart[Number(q.dataset.q)].qty = v; st.pays = []; drawCart(); drawSide(); }
    const p = e.target.closest('[data-p]'); if (p) { const v = parseMoney(p.value); if (v === null || Number.isNaN(v)) toast('Preço inválido', { tone: 'error' }); else st.cart[Number(p.dataset.p)].price = v; st.pays = []; drawCart(); drawSide(); }
    const pa = e.target.closest('[data-pa]'); if (pa) { const v = parseMoney(pa.value); st.pays[Number(pa.dataset.pa)].amount = v > 0 ? v : 0; drawSide(); }
    const ins = e.target.closest('[data-inst]'); if (ins) st.pays[Number(ins.dataset.inst)].installments = Number(ins.value);
  });
  const onKey = e => { if (e.key === 'F2' && st.tab === 'vender') { e.preventDefault(); finish(); } };
  document.addEventListener('keydown', onKey);
  await show();
  return () => document.removeEventListener('keydown', onKey);
}
