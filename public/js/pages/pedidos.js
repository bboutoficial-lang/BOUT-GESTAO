// PDV · Pedidos de venda e propostas comerciais no padrão Bling (sem unidade de negócio): lista com filtros e menu ⋮ só
// com as ações que existem de verdade, e o formulário com cliente, vendedor, itens, totais, comissão, pagamento com
// parcelas, transportador e observações.
import { get, post, put } from '../api.js';
import { listView, downloadCsv, printList } from '../listview.js';
import { $, $$, esc, icon, empty, drawer, modal, toast, toastError, busy, opts, badge, fmtDateFull, localToday, confirmDialog } from '../ui.js';
import { printPage } from './fin-nf.js';

const brl = c => (c === null || c === undefined ? '—' : (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
const money = c => (c ? (c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '');
const toCents = v => { const s = String(v ?? '').trim(); if (!s) return 0; const n = Number(s.replace(/[^\d,.-]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')); return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : NaN; };
const toQty = v => { const n = Number(String(v ?? '').trim().replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')); return Number.isFinite(n) && n > 0 ? Math.round(n * 1000) : NaN; };
const qtyTxt = q => (q / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const TONE = { open: 'warning', attended: 'success', approved: 'success', rejected: 'muted', canceled: 'muted' };
const WORD = { order: { one: 'pedido', One: 'Pedido de venda', new: 'Incluir pedido', empty: 'Nenhum pedido de venda' }, quote: { one: 'proposta', One: 'Proposta comercial', new: 'Incluir proposta', empty: 'Nenhuma proposta comercial' } };
let SETUP = null;
export const salesSetup = async (force) => (SETUP && !force ? SETUP : (SETUP = await get('/sales/setup')));

/* ---------- lista ---------- */
export async function ordersPanel(box, app, kind) {
  const S = await salesSetup(true), W = WORD[kind], ST = S.statuses[kind];
  box.innerHTML = '<div id="lvb"></div>';
  const host = $('#lvb', box);
  const LV = listView(host, {
    filters: [
      { id: 'status', label: 'Situação', type: 'radio', options: [['all', 'Todas'], ...Object.entries(ST)], def: 'all' },
      { id: 'seller', label: 'Vendedor', type: 'select', options: [['', 'Todos'], ...S.sellers.map(s => [s.id, s.name])], def: '' },
    ],
    period: { from: 'from', to: 'to', label: 'Data' },
    search: { id: 'q', placeholder: 'Nº, cliente ou CPF/CNPJ' },
    state: { page: 1 },
    top: `<button class="btn primary sm" id="soNew">${icon('plus')}${W.new}</button>`,
    load: async L => {
      const r = await get(`/sales/orders?kind=${kind}&status=${L.status}&seller=${L.seller || ''}&from=${L.from || ''}&to=${L.to || ''}&q=${encodeURIComponent(L.q || '')}&page=${L.page || 1}`);
      const html = r.rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Nº</th><th>Data</th><th>Cliente</th><th class="hm">Vendedor</th><th class="r">Total</th><th>Situação</th><th class="r"></th></tr></thead><tbody>
        ${r.rows.map(o => `<tr class="click" data-id="${o.id}" tabindex="0"><td class="num">${o.number}</td><td class="sub">${fmtDateFull(o.issue_date)}</td><td><b style="font-weight:550">${esc(o.customer || '—')}</b>${kind === 'quote' && o.valid_until ? `<div class="hint">válida até ${fmtDateFull(o.valid_until)}</div>` : ''}${kind === 'quote' && o.converted_number ? `<div class="hint">virou o pedido nº ${o.converted_number}</div>` : ''}</td>
          <td class="sub hm">${esc(o.seller || '—')}</td><td class="r num">${brl(o.total_cents)}</td>
          <td>${badge(o.status_label, TONE[o.status])}${o.stock_applied_at ? ' ' + badge('Estoque', 'neutral') : ''}${o.fin_applied_at ? ' ' + badge('Contas', 'neutral') : ''}${o.fiscal_status === 'authorized' ? ' ' + badge('NF-e', 'success') : o.fiscal_status === 'processing' ? ' ' + badge('NF-e em processamento', 'warning') : ''}</td>
          <td class="r"><button class="icon-btn" data-so="${o.id}" aria-label="Ações">${icon('more-horizontal')}</button></td></tr>`).join('')}</tbody></table></div>
        ${r.pages > 1 ? `<div class="pager"><span>Página ${r.page} de ${r.pages}</span><button class="btn secondary sm" data-pg="-1" ${r.page <= 1 ? 'disabled' : ''}>Anterior</button><button class="btn secondary sm" data-pg="1" ${r.page >= r.pages ? 'disabled' : ''}>Próxima</button></div>` : ''}`
        : empty(kind === 'quote' ? 'file-text' : 'shopping-bag', W.empty, L.q || L.status !== 'all' || L.seller || L.from ? 'Mude a busca ou os filtros.' : `Inclua ${kind === 'quote' ? 'a primeira proposta' : 'o primeiro pedido'} com cliente, itens e pagamento.`);
      return { html, rows: r.rows, info: [[kind === 'quote' ? 'Propostas' : 'Pedidos', r.total], ['Valor total', brl(r.total_cents)]] };
    },
    tools: [
      { label: 'Exportar CSV da página', icon: 'download', run: () => { const rs = LV.rows(); if (!rs.length) return toast('Nada para exportar', { tone: 'error' }); downloadCsv(`${kind === 'quote' ? 'propostas' : 'pedidos'}-${localToday()}.csv`, ['Nº', 'Data', 'Cliente', 'Vendedor', 'Total', 'Situação'], rs.map(o => [o.number, o.issue_date, o.customer, o.seller, o.total_cents / 100, o.status_label])); } },
      { label: 'Imprimir lista', icon: 'printer', run: () => printList(W.One + 's', host) },
    ],
  });
  const reload = () => LV.reload({ keep: true });
  host.addEventListener('click', e => {
    if (e.target.closest('#soNew')) return openOrderForm(app, kind, null, reload);
    const pg = e.target.closest('[data-pg]'); if (pg) { LV.S.page += Number(pg.dataset.pg); return LV.reload(); }
    const kb = e.target.closest('[data-so]'); if (kb) { e.stopPropagation(); return rowMenu(app, kind, kb, LV.rows().find(r => r.id === kb.dataset.so), reload); }
    const tr = e.target.closest('tr[data-id]'); if (tr && !e.target.closest('.lv-ck')) openOrderForm(app, kind, tr.dataset.id, reload);
  });
  host.addEventListener('keydown', e => { const tr = e.key === 'Enter' && e.target.closest('tr[data-id]'); if (tr) openOrderForm(app, kind, tr.dataset.id, reload); });
  LV.reload();
  return LV;
}

/* ---------- menu ⋮: só o essencial e que funciona ---------- */
function rowMenu(app, kind, btn, o, reload) {
  document.querySelectorAll('.fin-rm').forEach(x => x.remove()); if (!o) return;
  const S = SETUP, live = o.status !== 'canceled', M = S.can.manage, it = (k, ic, t) => `<button role="menuitem" data-a="${k}">${icon(ic)}${t}</button>`, sep = '<div style="border-top:1px solid var(--border);margin:4px 0"></div>';
  const L = kind === 'order' ? [
    it('open', 'edit', o.status === 'open' && !o.stock_applied_at && !o.fin_applied_at ? 'Editar' : 'Abrir'),
    live && S.can.fiscal && o.fiscal_status !== 'authorized' && o.fiscal_status !== 'processing' ? it('nfe', 'receipt', 'Gerar nota fiscal (NF-e)') : '',
    live && S.can.stock && !o.stock_applied_at ? it('stock1', 'package', 'Lançar estoque') : '', S.can.stock && o.stock_applied_at && M ? it('stock0', 'rotate-ccw', 'Estornar estoque') : '',
    live && S.can.finance && !o.fin_applied_at ? it('fin1', 'wallet', 'Lançar contas a receber') : '', S.can.finance && o.fin_applied_at && M ? it('fin0', 'rotate-ccw', 'Estornar contas') : '',
    o.status === 'open' ? it('attended', 'check', 'Marcar como atendido') : o.status === 'attended' ? it('reopen', 'rotate-ccw', 'Voltar para em aberto') : '',
    live ? it('reverse', 'rotate-ccw', 'Gerar logística reversa') : '',
    sep, it('clone', 'copy', 'Clonar pedido'), it('print', 'printer', 'Imprimir pedido'), o.customer_phone ? it('wa', 'message-circle', 'Enviar por WhatsApp') : '',
    live && M ? sep + it('cancel', 'x', 'Cancelar pedido') : '',
  ] : [
    it('open', 'edit', o.status === 'open' ? 'Editar' : 'Abrir'),
    live && o.status !== 'rejected' ? it('convert', 'shopping-bag', o.converted_order_id ? 'Abrir o pedido gerado' : 'Gerar pedido de venda') : '',
    o.status === 'open' ? it('reject', 'x', 'Marcar como não aprovada') : o.status === 'rejected' ? it('reopen', 'rotate-ccw', 'Voltar para em aberto') : '',
    sep, it('clone', 'copy', 'Clonar proposta'), it('print', 'printer', 'Imprimir proposta'), o.customer_phone ? it('wa', 'message-circle', 'Enviar por WhatsApp') : '',
    live && M && o.status !== 'approved' ? sep + it('cancel', 'x', 'Cancelar proposta') : '',
  ];
  const m = document.createElement('div'); m.className = 'fin-rm'; m.setAttribute('role', 'menu'); m.innerHTML = L.join('');
  document.body.appendChild(m); const r = btn.getBoundingClientRect();
  m.style.top = `${Math.max(8, Math.min(window.innerHeight - m.offsetHeight - 8, r.bottom + 4))}px`; m.style.left = `${Math.max(8, r.right - m.offsetWidth)}px`;
  const close = ev => { if (!m.contains(ev.target)) { m.remove(); document.removeEventListener('click', close, true); } };
  setTimeout(() => document.addEventListener('click', close, true), 0);
  m.addEventListener('click', async ev => {
    const b = ev.target.closest('[data-a]'); if (!b) return; m.remove(); document.removeEventListener('click', close, true);
    const a = b.dataset.a, base = `/sales/orders/${o.id}`, run = async (fn, msg) => { try { const x = await fn(); if (msg) toast(typeof msg === 'function' ? msg(x) : msg, { tone: 'success' }); reload(); return x; } catch (e) { toastError(e); } };
    if (a === 'open') return openOrderForm(app, kind, o.id, reload);
    if (a === 'reverse') return (await import('./reversa.js')).openReturnForm(o.id, () => reload());
    if (a === 'stock1') return run(() => post(base + '/stock', { apply: true }), 'Estoque lançado: os itens saíram do saldo');
    if (a === 'stock0') { if (await confirmDialog({ title: 'Estornar estoque?', message: 'Os itens voltam para o saldo.', confirm: 'Estornar' })) run(() => post(base + '/stock', { apply: false }), 'Estoque estornado'); return; }
    if (a === 'fin1') return run(() => post(base + '/finance', { apply: true }), x => `${x.count} conta${x.count === 1 ? '' : 's'} a receber lançada${x.count === 1 ? '' : 's'}`);
    if (a === 'fin0') { if (await confirmDialog({ title: 'Estornar contas?', message: 'As contas a receber deste pedido que ainda não foram recebidas são canceladas.', confirm: 'Estornar' })) run(() => post(base + '/finance', { apply: false }), 'Contas estornadas'); return; }
    if (a === 'attended') return run(() => post(base + '/status', { status: 'attended' }), 'Pedido atendido');
    if (a === 'reopen') return run(() => post(base + '/status', { status: 'open' }), 'Voltou para em aberto');
    if (a === 'reject') return run(() => post(base + '/status', { status: 'rejected' }), 'Proposta marcada como não aprovada');
    if (a === 'clone') { const x = await run(() => post(base + '/clone', {}), x => `${kind === 'quote' ? 'Proposta' : 'Pedido'} nº ${x.number} criado`); if (x) openOrderForm(app, kind, x.id, reload); return; }
    if (a === 'convert') { const x = await run(() => post(base + '/convert', {}), x => x.already ? `Pedido nº ${x.number}` : `Pedido de venda nº ${x.number} criado`); if (x) openOrderForm(app, 'order', x.id, reload); return; }
    if (a === 'print' || a === 'wa') { try { const d = await get(base); return a === 'print' ? printOrder(d) : whatsapp(d); } catch (e) { return toastError(e); } }
    if (a === 'nfe') {
      if (!(await confirmDialog({ title: 'Gerar NF-e do pedido?', message: `A NF-e do pedido nº ${o.number} (${brl(o.total_cents)}) é enviada para a SEFAZ pela Focus NFe, no ambiente configurado no Fiscal. O cliente precisa de CPF/CNPJ e endereço, e os produtos de NCM.`, confirm: 'Gerar NF-e' }))) return;
      return run(() => post('/fiscal/notes', { kind: 'nfe', origin: 'order', origin_id: o.id }), x => `NF-e ${x.status === 'authorized' ? 'autorizada' : 'enviada: acompanhe em Fiscal'}`);
    }
    if (a === 'cancel') {
      const mm = modal({ title: `Cancelar ${kind === 'quote' ? 'proposta' : 'pedido'} nº ${o.number}`, size: 'sm', body: `<form id="soC" class="form-grid"><label class="field full"><span>Motivo</span><input class="input" name="reason" maxlength="300" required></label>${kind === 'order' && (o.stock_applied_at || o.fin_applied_at) ? `<p class="hint full" style="margin:0">O que estava lançado é estornado: ${[o.stock_applied_at ? 'estoque' : '', o.fin_applied_at ? 'contas a receber' : ''].filter(Boolean).join(' e ')}.</p>` : ''}</form>`,
        actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn danger" form="soC">Cancelar</button>' });
      $('#soC', mm.el).onsubmit = async e => { e.preventDefault(); mm.close(); run(() => post(base + '/cancel', { reason: e.target.reason.value }), x => `Cancelado${x.reversed && x.reversed.length ? ' · ' + x.reversed.join(', ') : ''}`); };
    }
  });
}

function whatsapp(d) {
  const ph = String((d.customer && d.customer.phone) || '').replace(/\D/g, ''); if (ph.length < 10) return toast('O cliente não tem telefone com DDD', { tone: 'error' });
  const t = `${d.kind === 'quote' ? 'Proposta comercial' : 'Pedido de venda'} nº ${d.number}\n` + d.items.map(i => `• ${qtyTxt(i.qty_m)} ${i.unit || ''} ${i.description}: ${brl(i.total_cents)}`).join('\n')
    + `${d.discount_cents ? `\nDesconto: ${brl(d.discount_cents)}` : ''}${d.freight_cents ? `\nFrete: ${brl(d.freight_cents)}` : ''}\nTotal: ${brl(d.total_cents)}${d.installments.length ? '\nParcelas: ' + d.installments.map(p => `${fmtDateFull(p.due_date)} ${brl(p.amount_cents)}`).join(' · ') : ''}${d.notes ? '\n' + d.notes : ''}`;
  window.open(`https://wa.me/${ph.length <= 11 ? '55' + ph : ph}?text=${encodeURIComponent(t)}`, '_blank', 'noopener');
}
function printOrder(d) {
  const S = SETUP;
  printPage(`${d.kind_label} nº ${d.number}`, `<h1>${esc(d.kind_label)} nº ${d.number}</h1>
    <p>Data: ${fmtDateFull(d.issue_date)}${d.expected_date ? ` · Previsão: ${fmtDateFull(d.expected_date)}` : ''}${d.valid_until ? ` · Válida até ${fmtDateFull(d.valid_until)}` : ''} · Vendedor: ${esc(d.seller || '—')}</p>
    <h2>Cliente</h2><p><b>${esc(d.customer ? d.customer.name : '—')}</b>${d.customer && d.customer.document ? ` · ${esc(d.customer.document)}` : ''}${d.customer && d.customer.phone ? ` · ${esc(d.customer.phone)}` : ''}${d.customer && d.customer.city ? ` · ${esc(d.customer.city)}${d.customer.state ? '/' + esc(d.customer.state) : ''}` : ''}</p>
    <table><thead><tr><th>Código</th><th>Descrição</th><th class="r">Qtd.</th><th class="r">Preço un.</th><th class="r">Desc.</th><th class="r">Total</th></tr></thead><tbody>
    ${d.items.map(i => `<tr><td>${esc(i.sku)}</td><td>${esc(i.description)}</td><td class="r">${qtyTxt(i.qty_m)} ${esc(i.unit || '')}</td><td class="r">${brl(i.unit_price_cents)}</td><td class="r">${i.discount_cents ? brl(i.discount_cents) : ''}</td><td class="r">${brl(i.total_cents)}</td></tr>`).join('')}</tbody></table>
    <p class="r">Itens: ${brl(d.items_cents)}${d.discount_cents ? ` · Desconto: ${brl(d.discount_cents)}` : ''}${d.freight_cents ? ` · Frete: ${brl(d.freight_cents)}` : ''}</p><h2 class="r">Total: ${brl(d.total_cents)}</h2>
    ${d.payment_method || d.installments.length ? `<h2>Pagamento</h2><p>${d.payment_method ? esc(S.methods[d.payment_method]) : ''}${d.payment_condition ? ` · Condição: ${esc(d.payment_condition)}` : ''}</p>${d.installments.length ? `<table><thead><tr><th>Parcela</th><th>Vencimento</th><th class="r">Valor</th></tr></thead><tbody>${d.installments.map((p, i) => `<tr><td>${i + 1}/${d.installments.length}</td><td>${fmtDateFull(p.due_date)}</td><td class="r">${brl(p.amount_cents)}</td></tr>`).join('')}</tbody></table>` : ''}` : ''}
    ${d.carrier_name || d.freight_mode !== 'none' ? `<h2>Transporte</h2><p>${esc(d.carrier_name || '')}${d.freight_mode !== 'none' ? ` · Frete ${esc(S.freight[d.freight_mode]).toLowerCase()}` : ''}</p>` : ''}
    ${d.notes ? `<h2>Observações</h2><p>${esc(d.notes).replace(/\n/g, '<br>')}</p>` : ''}`);
}

/* ---------- formulário ---------- */
export async function openOrderForm(app, kind, id, onSaved) {
  let S, d = null;
  try { S = await salesSetup(); if (id) d = await get(`/sales/orders/${id}`); } catch (e) { return toastError(e); }
  const W = WORD[kind], me = app.S.boot.user.id;
  const editable = !d || (d.status === 'open' && !d.stock_applied_at && !d.fin_applied_at);
  const st = { customer: d && d.customer ? { id: d.customer.id, name: d.customer.name } : null, seller: d ? d.seller_user_id : (S.sellers.some(s => s.id === me) ? me : (S.sellers[0] || {}).id),
    items: d ? d.items.map(i => ({ product_id: i.product_id, name: i.description, sku: i.sku, unit: i.unit, qty_m: i.qty_m, price: i.unit_price_cents, disc: i.discount_cents })) : [],
    inst: d ? d.installments.map(p => ({ ...p })) : [] };
  const ro = editable ? '' : 'disabled';
  const dw = drawer({ title: d ? `${W.One} nº ${d.number}` : `Novo ${kind === 'quote' ? 'proposta comercial' : 'pedido de venda'}`.replace('Novo proposta', 'Nova proposta'), body: `<form id="soF" class="stack" novalidate>
      ${d && !editable ? `<div class="callout">${icon('info')}<span>${d.status !== 'open' ? `${esc(d.status_label)}${d.cancel_reason ? ': ' + esc(d.cancel_reason) : ''}.` : 'Com estoque ou contas lançados.'} Para alterar, ${d.status === 'open' ? 'estorne pelo menu ⋮ da lista' : 'clone pelo menu ⋮ da lista'}.</span></div>` : ''}
      ${d && d.source ? `<p class="hint" style="margin:0">Gerado a partir ${d.source.kind === 'quote' ? 'da proposta' : 'do pedido'} nº ${d.source.number}.</p>` : ''}
      <div class="fin-r2"><label class="field"><span>Cliente *</span><div class="row" style="gap:6px"><input class="input grow" id="soCu" list="soCuL" value="${esc(st.customer ? st.customer.name : '')}" placeholder="Pesquise pelo nome, CPF ou CNPJ" autocomplete="off" ${ro}>${editable && S.can.customers ? `<button type="button" class="btn secondary" id="soCuN" title="Cadastrar cliente">${icon('plus')}</button>` : ''}</div><datalist id="soCuL"></datalist></label>
        <label class="field"><span>Vendedor</span><select class="select" name="seller" ${ro}>${opts(S.sellers.map(s => [s.id, s.name]), st.seller)}</select></label></div>
      <div class="fin-r3"><label class="field"><span>Data da venda</span><input class="input" type="date" name="issue_date" value="${esc(d ? d.issue_date : S.today)}" ${ro}></label>
        ${kind === 'order' ? `<label class="field"><span>Data prevista</span><input class="input" type="date" name="expected_date" value="${esc(d ? d.expected_date || '' : '')}" ${ro}></label>` : `<label class="field"><span>Válida até</span><input class="input" type="date" name="valid_until" value="${esc(d ? d.valid_until || '' : addDays(S.today, 15))}" ${ro}></label>`}
        ${S.units.length > 1 ? `<label class="field"><span>Estoque da unidade</span><select class="select" name="unit_id" ${ro}>${opts(S.units.map(u => [u.id, u.name]), d ? d.unit_id : S.units[0].id)}</select></label>` : '<span></span>'}</div>
      <h3 style="margin:6px 0 0">Itens</h3>
      <div class="table-wrap"><table class="t"><thead><tr><th>Produto</th><th class="r" style="width:90px">Qtd.</th><th class="r" style="width:110px">Preço un.</th><th class="r" style="width:100px">Desc. (R$)</th><th class="r">Total</th>${editable ? '<th></th>' : ''}</tr></thead><tbody id="soIt"></tbody></table></div>
      ${editable ? `<div class="row" style="gap:6px"><input class="input grow" id="soPq" list="soPqL" placeholder="Adicionar produto: nome, SKU ou código de barras (Enter)" autocomplete="off"><datalist id="soPqL"></datalist></div>` : ''}
      <div class="fin-r3"><label class="field"><span>Desconto no total (R$)</span><input class="input num" name="discount" inputmode="decimal" value="${money(d ? d.discount_cents : 0)}" ${ro}></label>
        <label class="field"><span>Frete (R$)</span><input class="input num" name="freight" inputmode="decimal" value="${money(d ? d.freight_cents : 0)}" ${ro}></label>
        <div class="field"><span>Total</span><b class="num" id="soTot" style="font-size:1.25em;padding-top:6px"></b><span class="hint" id="soSub"></span></div></div>
      <h3 style="margin:6px 0 0">Comissão</h3>
      <div class="fin-r3"><label class="field"><span>Comissão do vendedor (%)</span><input class="input num" name="commission_pct" inputmode="decimal" value="${d ? (d.commission_bp / 100).toLocaleString('pt-BR') : ''}" placeholder="padrão do vendedor" ${ro}></label><div class="field"><span>Valor da comissão</span><b class="num" id="soCom" style="padding-top:6px"></b><span class="hint">sobre o total sem o frete</span></div><span></span></div>
      <h3 style="margin:6px 0 0">Pagamento</h3>
      <div class="fin-r3"><label class="field"><span>Forma de pagamento</span><select class="select" name="payment_method" ${ro}>${opts([['', '—'], ...Object.entries(S.methods)], d ? d.payment_method || '' : '')}</select></label>
        <label class="field"><span>Condição (dias)</span><div class="row" style="gap:6px"><input class="input grow" name="payment_condition" value="${esc(d ? d.payment_condition || '' : '')}" placeholder="Ex.: 0 ou 30 60 90" maxlength="60" ${ro}>${editable ? '<button type="button" class="btn secondary" id="soGen">Gerar parcelas</button>' : ''}</div></label>
        ${S.can.finance ? `<label class="field"><span>Categoria</span><select class="select" name="category_id" ${ro}>${opts([['', 'Vendas de produtos'], ...S.categories.filter(c => c.name !== 'Vendas de produtos').map(c => [c.id, c.name])], d ? d.category_id || '' : '')}</select></label>` : '<span></span>'}</div>
      <div id="soIn"></div>
      <h3 style="margin:6px 0 0">Transportador</h3>
      <div class="fin-r2"><label class="field"><span>Transportador</span><input class="input" name="carrier_name" value="${esc(d ? d.carrier_name || '' : '')}" maxlength="120" ${ro}></label>
        <label class="field"><span>Frete por conta</span><select class="select" name="freight_mode" ${ro}>${opts(Object.entries(S.freight), d ? d.freight_mode : 'none')}</select></label></div>
      <label class="field"><span>Observações (saem na impressão)</span><textarea class="textarea" name="notes" maxlength="2000" rows="2" ${ro}>${esc(d ? d.notes || '' : '')}</textarea></label>
      <label class="field"><span>Observações internas</span><textarea class="textarea" name="internal_notes" maxlength="2000" rows="2" ${ro}>${esc(d ? d.internal_notes || '' : '')}</textarea></label>
      ${d && d.entries.length ? `<div><h3 style="margin:6px 0 4px">Contas a receber</h3><div class="list">${d.entries.map(e => `<div><span class="t1">${fmtDateFull(e.due_date)}</span><span class="hint">${e.canceled_at ? 'estornada' : e.paid_date ? 'recebida em ' + fmtDateFull(e.paid_date) : 'em aberto'}</span><b class="num">${brl(e.amount_cents)}</b></div>`).join('')}</div></div>` : ''}
      ${d && d.notes_fiscal.length ? `<p class="hint" style="margin:0">Notas fiscais: ${d.notes_fiscal.map(n => `${n.kind.toUpperCase()} ${n.number || ''} (${n.status === 'authorized' ? 'autorizada' : n.status === 'processing' ? 'em processamento' : n.status === 'canceled' ? 'cancelada' : 'com erro'})`).join(' · ')}</p>` : ''}
    </form>`,
    footer: editable ? `<span class="grow"></span><button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="soF" id="soSv">Salvar</button>` : '<span class="grow"></span><button class="btn secondary" data-close>Fechar</button>' });
  dw.el.querySelector('.drawer').classList.add('wide');
  const F = $('#soF', dw.el), f = n => F.elements[n];
  const totals = () => {
    const items = st.items.reduce((a, i) => a + Math.max(0, Math.round(i.qty_m * i.price / 1000) - (i.disc || 0)), 0);
    const disc = toCents(f('discount').value) || 0, fr = toCents(f('freight').value) || 0, total = Math.max(0, items - disc + fr);
    const pct = f('commission_pct').value.trim() ? Number(f('commission_pct').value.replace(',', '.')) : (S.commission[f('seller').value] || 0) / 100;
    $('#soTot', dw.el).textContent = brl(total); $('#soSub', dw.el).textContent = `itens ${brl(items)}`;
    $('#soCom', dw.el).textContent = Number.isFinite(pct) ? `${brl(Math.round((total - fr) * pct / 100))} (${pct.toLocaleString('pt-BR')}%)` : '—';
    f('commission_pct').placeholder = `padrão ${((S.commission[f('seller').value] || 0) / 100).toLocaleString('pt-BR')}%`;
    return total;
  };
  const drawItems = () => {
    $('#soIt', dw.el).innerHTML = st.items.length ? st.items.map((i, k) => `<tr><td><b style="font-weight:550">${esc(i.name)}</b><div class="hint">${esc(i.sku || '')}${i.unit ? ' · ' + esc(i.unit) : ''}${i.available_m !== undefined ? ` · saldo ${qtyTxt(i.available_m)}` : ''}</div></td>
      <td class="r"><input class="input num" data-q="${k}" value="${qtyTxt(i.qty_m)}" inputmode="decimal" style="text-align:right" ${ro}></td><td class="r"><input class="input num" data-p="${k}" value="${money(i.price)}" inputmode="decimal" style="text-align:right" ${ro}></td>
      <td class="r"><input class="input num" data-d="${k}" value="${money(i.disc)}" inputmode="decimal" style="text-align:right" ${ro}></td><td class="r num">${brl(Math.max(0, Math.round(i.qty_m * i.price / 1000) - (i.disc || 0)))}</td>
      ${editable ? `<td><button type="button" class="icon-btn" data-rm="${k}" aria-label="Tirar item">${icon('x')}</button></td>` : ''}</tr>`).join('') : `<tr><td colspan="6" class="hint">Nenhum item ainda.</td></tr>`;
    totals();
  };
  const drawInst = () => {
    const box = $('#soIn', dw.el);
    box.innerHTML = st.inst.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Parcela</th><th>Vencimento</th><th class="r">Valor</th><th>Forma</th></tr></thead><tbody>${st.inst.map((p, i) => `<tr><td class="num">${i + 1}/${st.inst.length}</td>
      <td><input class="input" type="date" data-iv="${i}" value="${esc(p.due_date)}" ${ro}></td><td class="r"><input class="input num" data-ia="${i}" value="${money(p.amount_cents)}" inputmode="decimal" style="text-align:right;max-width:130px" ${ro}></td>
      <td><select class="select" data-im="${i}" ${ro}>${opts([['', '—'], ...Object.entries(S.methods)], p.method || '')}</select></td></tr>`).join('')}</tbody></table></div><p class="hint" id="soIs" style="margin:4px 0 0"></p>` : '<p class="hint" style="margin:0">Sem parcelas: vale um recebimento na data da venda. Use "Gerar parcelas" com a condição (ex.: 30 60 90).</p>';
    instSum();
  };
  const instSum = () => { const p = $('#soIs', dw.el); if (!p) return; const s = st.inst.reduce((a, x) => a + (x.amount_cents || 0), 0), t = totals(); p.innerHTML = s === t ? `Parcelas somam ${brl(s)}.` : `<span class="dn">Parcelas somam ${brl(s)}; o total é ${brl(t)}. Gere de novo ou ajuste.</span>`; };
  drawItems(); drawInst();
  if (!editable) return;

  // cliente
  const cmap = new Map(); let ctm;
  if (st.customer) cmap.set(st.customer.name, st.customer.id);
  $('#soCu', dw.el).oninput = e => {
    const v = e.target.value; st.customer = cmap.has(v) ? { id: cmap.get(v), name: v } : null; clearTimeout(ctm);
    if (v.trim().length < 2 || cmap.has(v)) return;
    ctm = setTimeout(async () => { try { const r = await get(`/customers?q=${encodeURIComponent(v.trim())}&page=1`); r.rows.forEach(c => cmap.set(c.name, c.id)); $('#soCuL', dw.el).innerHTML = r.rows.map(c => `<option value="${esc(c.name)}">${esc([c.document, c.phone, c.city].filter(Boolean).join(' · '))}</option>`).join(''); if (cmap.has(e.target.value)) st.customer = { id: cmap.get(e.target.value), name: e.target.value }; } catch (_) {} }, 220);
  };
  const cn = $('#soCuN', dw.el);
  if (cn) cn.onclick = () => {
    const mm = modal({ title: 'Cadastrar cliente', size: 'sm', body: '<form id="qcF" class="form-grid"><label class="field full"><span>Nome *</span><input class="input" name="name" maxlength="120" required></label><label class="field"><span>CPF ou CNPJ</span><input class="input" name="document" maxlength="30"></label><label class="field"><span>Telefone</span><input class="input" name="phone" maxlength="30"></label></form>',
      actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="qcF">Cadastrar</button>' });
    $('#qcF', mm.el).onsubmit = async e => { e.preventDefault(); const b = Object.fromEntries(new FormData(e.target)); try { const r = await post('/customers', b); cmap.set(b.name, r.id); st.customer = { id: r.id, name: b.name }; $('#soCu', dw.el).value = b.name; mm.close(); toast('Cliente cadastrado', { tone: 'success' }); } catch (x) { toastError(x); } };
  };
  // produtos
  const pmap = new Map(); let ptm;
  const add = p => { const ex = st.items.find(i => i.product_id === p.id); if (ex) ex.qty_m += 1000; else st.items.push({ product_id: p.id, name: p.name, sku: p.sku, unit: p.unit, qty_m: 1000, price: p.price_cents || 0, disc: 0, available_m: p.available_m }); $('#soPq', dw.el).value = ''; drawItems(); instSum(); };
  const pq = $('#soPq', dw.el);
  pq.oninput = () => {
    const v = pq.value; if (pmap.has(v)) return add(pmap.get(v)); clearTimeout(ptm); if (v.trim().length < 2) return;
    ptm = setTimeout(async () => { try { const r = await get(`/pdv/products?q=${encodeURIComponent(v.trim())}`); r.rows.forEach(p => pmap.set(`${p.name} · ${p.sku}`, p)); $('#soPqL', dw.el).innerHTML = r.rows.map(p => `<option value="${esc(p.name)} · ${esc(p.sku)}">${brl(p.price_cents)} · saldo ${qtyTxt(p.available_m)}</option>`).join(''); if (pmap.has(pq.value)) add(pmap.get(pq.value)); } catch (_) {} }, 200);
  };
  pq.onkeydown = async e => { if (e.key !== 'Enter') return; e.preventDefault(); const v = pq.value.trim(); if (!v) return; if (pmap.has(pq.value)) return add(pmap.get(pq.value)); try { add(await get('/pdv/lookup?code=' + encodeURIComponent(v))); } catch (x) { toastError(x); } };
  $('#soIt', dw.el).addEventListener('change', e => {
    const t = e.target, k = Number(t.dataset.q ?? t.dataset.p ?? t.dataset.d); if (Number.isNaN(k) || !st.items[k]) return;
    if (t.dataset.q !== undefined) { const q = toQty(t.value); if (Number.isNaN(q)) return toast('Quantidade inválida', { tone: 'error' }); st.items[k].qty_m = q; }
    if (t.dataset.p !== undefined) { const c = toCents(t.value); if (Number.isNaN(c)) return toast('Preço inválido', { tone: 'error' }); st.items[k].price = c; }
    if (t.dataset.d !== undefined) { const c = toCents(t.value); if (Number.isNaN(c)) return toast('Desconto inválido', { tone: 'error' }); st.items[k].disc = c; }
    drawItems(); instSum();
  });
  $('#soIt', dw.el).addEventListener('click', e => { const b = e.target.closest('[data-rm]'); if (b) { st.items.splice(Number(b.dataset.rm), 1); drawItems(); instSum(); } });
  ['discount', 'freight', 'commission_pct'].forEach(n => f(n).addEventListener('input', () => { totals(); instSum(); }));
  f('seller').addEventListener('change', totals);
  // parcelas: "30 60 90" a partir da data da venda; a diferença de centavos fica na primeira
  $('#soGen', dw.el).onclick = () => {
    const days = (f('payment_condition').value.match(/\d+/g) || ['0']).map(Number).slice(0, 48), total = totals(), base = f('issue_date').value || S.today;
    if (!total) return toast('Inclua os itens antes de gerar as parcelas', { tone: 'error' });
    const each = Math.floor(total / days.length), rest = total - each * days.length;
    st.inst = days.map((n, i) => ({ due_date: addDays(base, n), amount_cents: each + (i === 0 ? rest : 0), method: f('payment_method').value || null })); drawInst();
  };
  $('#soIn', dw.el).addEventListener('change', e => {
    const t = e.target; if (t.dataset.iv !== undefined) st.inst[t.dataset.iv].due_date = t.value;
    if (t.dataset.ia !== undefined) { const c = toCents(t.value); if (Number.isNaN(c)) return toast('Valor inválido', { tone: 'error' }); st.inst[t.dataset.ia].amount_cents = c; instSum(); }
    if (t.dataset.im !== undefined) st.inst[t.dataset.im].method = t.value || null;
  });
  F.onsubmit = async e => {
    e.preventDefault();
    if (!st.customer) return toast('Escolha o cliente da lista (ou cadastre no +)', { tone: 'error' });
    if (!st.items.length) return toast('Inclua ao menos um item', { tone: 'error' });
    const disc = toCents(f('discount').value), fr = toCents(f('freight').value);
    if (Number.isNaN(disc) || Number.isNaN(fr)) return toast('Desconto ou frete inválido', { tone: 'error' });
    const body = { kind, customer_id: st.customer.id, seller_user_id: f('seller').value, issue_date: f('issue_date').value, expected_date: f('expected_date') ? f('expected_date').value || null : null, valid_until: f('valid_until') ? f('valid_until').value || null : null,
      unit_id: f('unit_id') ? f('unit_id').value : null, items: st.items.map(i => ({ product_id: i.product_id, qty_m: i.qty_m, unit_price_cents: i.price, discount_cents: i.disc || 0 })), discount_cents: disc, freight_cents: fr,
      commission_pct: f('commission_pct').value.trim() ? f('commission_pct').value.replace(',', '.') : null, payment_method: f('payment_method').value || null, payment_condition: f('payment_condition').value, installments: st.inst,
      category_id: f('category_id') ? f('category_id').value || null : null, carrier_name: f('carrier_name').value, freight_mode: f('freight_mode').value, notes: f('notes').value, internal_notes: f('internal_notes').value };
    const btn = $('#soSv', dw.el); busy(btn, true);
    try { const r = d ? await put(`/sales/orders/${d.id}`, body) : await post('/sales/orders', body); dw.close(); toast(d ? 'Salvo' : `${W.One} nº ${r.number} incluído${kind === 'quote' ? 'a' : ''}`, { tone: 'success' }); onSaved && onSaved(); }
    catch (x) { toastError(x); busy(btn, false); }
  };
}
