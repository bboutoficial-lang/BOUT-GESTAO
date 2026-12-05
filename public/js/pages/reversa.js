// PDV · Logística reversa: devolução de itens de um pedido de venda. Solicitada → em trânsito (rastreio) → recebida
// (volta ao estoque) → finalizada (reembolso em contas a pagar). A devolução nasce no ⋮ do pedido.
import { get, post, put } from '../api.js';
import { listView, printList } from '../listview.js';
import { $, $$, esc, icon, empty, modal, toast, toastError, busy, opts, badge, fmtDateFull, fmtDateTime , custBox } from '../ui.js';
import { printPage } from './fin-nf.js';

const brl = c => (c === null || c === undefined ? '—' : (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
const qtyTxt = q => (q / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
const toQty = v => { const s = String(v ?? '').trim(); if (!s) return 0; const n = Number(s.replace(',', '.')); return Number.isFinite(n) && n >= 0 ? Math.round(n * 1000) : NaN; };
const toCents = v => { const s = String(v ?? '').trim(); if (!s) return null; const n = Number(s.replace(/[^\d,.-]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')); return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : NaN; };
const TONE = { requested: 'warning', in_transit: 'warning', received: 'neutral', finished: 'success', canceled: 'muted' };
const REFUND = { none: 'Sem reembolso', pix: 'Pix', transfer: 'Transferência', cash: 'Dinheiro', credit_card: 'Estorno no cartão', credit_note: 'Vale-crédito' };

/* ---------- nova devolução (do ⋮ do pedido) ---------- */
export async function openReturnForm(orderId, onDone) {
  let r; try { r = await get(`/sales/orders/${orderId}/returnable`); } catch (e) { return toastError(e); }
  const items = r.items.filter(i => i.left_m > 0);
  if (!items.length) return toast('Todos os itens deste pedido já estão em devolução', { tone: 'error' });
  const m = modal({ title: `Logística reversa · pedido nº ${r.order.number}`, size: 'lg', body: `<form id="rvF" class="form-grid">
      <label class="field full"><span>Motivo da devolução *</span><input class="input" name="reason" maxlength="300" required placeholder="Ex.: peça com defeito, produto errado, desistência"></label>
      <div class="full table-wrap"><table class="t"><thead><tr><th>Item</th><th class="r">Pode voltar</th><th class="r" style="width:110px">Devolver</th></tr></thead><tbody>
        ${items.map(i => `<tr><td>${esc(i.description)}</td><td class="r num">${qtyTxt(i.left_m)} ${esc(i.unit || '')}</td><td class="r"><input class="input num" data-ri="${i.id}" data-max="${i.left_m}" inputmode="decimal" placeholder="0" style="text-align:right"></td></tr>`).join('')}</tbody></table></div>
      <label class="field"><span>Transportadora</span><input class="input" name="carrier" maxlength="120" placeholder="Ex.: Correios"></label>
      <label class="field"><span>Código de postagem / rastreio</span><input class="input" name="tracking_code" maxlength="60"></label>
      <label class="field full"><span>Observações</span><input class="input" name="notes" maxlength="2000"></label></form>`,
    actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="rvF" id="rvS">Abrir devolução</button>' });
  $('#rvF', m.el).onsubmit = async e => {
    e.preventDefault(); const f = e.target;
    const its = $$('[data-ri]', f).map(i => ({ order_item_id: i.dataset.ri, qty_m: toQty(i.value), max: Number(i.dataset.max) })).filter(x => x.qty_m);
    if (!its.length || its.some(x => Number.isNaN(x.qty_m))) return toast('Informe quanto volta de cada item', { tone: 'error' });
    if (its.some(x => x.qty_m > x.max)) return toast('Quantidade maior do que pode voltar', { tone: 'error' });
    const btn = $('#rvS', m.el); busy(btn, true);
    try { const x = await post('/sales/returns', { order_id: orderId, reason: f.reason.value, carrier: f.carrier.value, tracking_code: f.tracking_code.value, notes: f.notes.value, items: its.map(({ order_item_id, qty_m }) => ({ order_item_id, qty_m })) });
      m.close(); toast(`Devolução nº ${x.number} aberta (${brl(x.total_cents)})`, { tone: 'success' }); onDone && onDone(x); }
    catch (x) { toastError(x); busy(btn, false); }
  };
}

/* ---------- ações ---------- */
async function act(a, r, M, done) {
  const base = `/sales/returns/${r.id}`, ok = msg => { toast(msg, { tone: 'success' }); done && done(); };
  if (a === 'ship') {
    const m = modal({ title: `Rastreio · devolução nº ${r.number}`, size: 'sm', body: `<form id="shF" class="form-grid"><label class="field full"><span>Transportadora</span><input class="input" name="carrier" maxlength="120" value="${esc(r.carrier || '')}"></label>
        <label class="field full"><span>Código de postagem / rastreio</span><input class="input" name="tracking_code" maxlength="60" value="${esc(r.tracking_code || '')}"></label>
        <label class="check full"><input type="checkbox" name="shipped" ${r.status === 'in_transit' ? 'checked' : ''}><span>O cliente já enviou (em trânsito)</span></label></form>`,
      actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="shF">Salvar</button>' });
    $('#shF', m.el).onsubmit = async e => { e.preventDefault(); const f = e.target; try { await put(base + '/shipping', { carrier: f.carrier.value, tracking_code: f.tracking_code.value, shipped: f.shipped.checked }); m.close(); ok('Rastreio salvo'); } catch (x) { toastError(x); } };
  }
  if (a === 'receive') {
    const d = await get(base); const can = !!(d.order && d.order.stock_applied_at);
    const m = modal({ title: `Receber devolução nº ${r.number}`, size: 'sm', body: `<form id="rcF" class="form-grid"><p class="full" style="margin:0">${d.items.map(i => `${qtyTxt(i.qty_m)} × ${esc(i.description)}`).join('<br>')}</p>
        ${can ? '<label class="check full"><input type="checkbox" name="restock" checked><span>Os itens voltam para o estoque (em bom estado)</span></label>' : '<p class="hint full" style="margin:0">O pedido não deu baixa no estoque: nada volta ao estoque.</p>'}</form>`,
      actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="rcF">Marcar como recebida</button>' });
    $('#rcF', m.el).onsubmit = async e => { e.preventDefault(); try { const x = await post(base + '/receive', { restock: !!(e.target.restock && e.target.restock.checked) }); m.close(); ok(x.restocked ? 'Recebida: itens de volta no estoque' : 'Recebida'); } catch (y) { toastError(y); } };
  }
  if (a === 'finish') {
    const m = modal({ title: `Finalizar devolução nº ${r.number}`, size: 'sm', body: `<form id="fnF" class="form-grid"><label class="field"><span>Reembolso</span><select class="select" name="refund_method">${opts(Object.entries(REFUND), 'pix')}</select></label>
        <label class="field"><span>Valor (R$)</span><input class="input num" name="refund" inputmode="decimal" value="${(r.total_cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}"></label>
        <p class="hint full" style="margin:0">Pix, transferência, dinheiro ou estorno no cartão viram uma conta a pagar para o cliente (com o Financeiro ligado). Vale-crédito fica só registrado aqui.</p></form>`,
      actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="fnF">Finalizar</button>' });
    $('#fnF', m.el).onsubmit = async e => { e.preventDefault(); const f = e.target, v = toCents(f.refund.value); if (f.refund_method.value !== 'none' && (Number.isNaN(v) || !v)) return toast('Valor inválido', { tone: 'error' });
      try { const x = await post(base + '/finish', { refund_method: f.refund_method.value, refund_cents: v }); m.close(); ok(x.fin_entry_id ? 'Finalizada: reembolso lançado em contas a pagar' : 'Finalizada'); } catch (y) { toastError(y); } };
  }
  if (a === 'cancel') {
    const m = modal({ title: `Cancelar devolução nº ${r.number}`, size: 'sm', body: '<form id="cnF" class="form-grid"><label class="field full"><span>Motivo</span><input class="input" name="reason" maxlength="300" required></label></form>',
      actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn danger" form="cnF">Cancelar devolução</button>' });
    $('#cnF', m.el).onsubmit = async e => { e.preventDefault(); try { await post(base + '/cancel', { reason: e.target.reason.value }); m.close(); ok('Devolução cancelada'); } catch (x) { toastError(x); } };
  }
  if (a === 'print') {
    const d = await get(base);
    printPage(`Logística reversa nº ${d.number}`, `<p>Motivo: ${esc(d.reason)}</p>${d.tracking_code ? `<p>${esc(d.carrier || 'Rastreio')}: <b>${esc(d.tracking_code)}</b></p>` : ''}
      <table><thead><tr><th>Item</th><th class="r">Qtd.</th><th class="r">Valor un.</th><th class="r">Total</th></tr></thead><tbody>${d.items.map(i => `<tr><td>${esc(i.description)}</td><td class="r">${qtyTxt(i.qty_m)}</td><td class="r">${brl(i.unit_price_cents)}</td><td class="r">${brl(i.total_cents)}</td></tr>`).join('')}</tbody></table>
      <h2 class="r">Total: ${brl(d.total_cents)}</h2>${d.refund_label ? `<p>Reembolso: ${esc(d.refund_label)}${d.refund_cents ? ' · ' + brl(d.refund_cents) : ''}</p>` : ''}${d.notes ? `<p>${esc(d.notes)}</p>` : ''}`, { customer: custBox(d.customer_info) || (d.customer ? { name: d.customer } : null),
      sub: [`Pedido de venda nº ${d.order.number} · aberta em ${fmtDateTime(d.created_at)}`, esc(d.status_label)] });
  }
}
function menuItems(r, M) {
  const it = (k, ic, t) => `<button role="menuitem" data-a="${k}">${icon(ic)}${t}</button>`;
  return [['requested', 'in_transit'].includes(r.status) ? it('ship', 'map-pin', 'Rastreio / enviado') : '', M && ['requested', 'in_transit'].includes(r.status) ? it('receive', 'package', 'Marcar como recebida') : '',
    M && r.status === 'received' ? it('finish', 'check', 'Finalizar (reembolso)') : '', it('print', 'printer', 'Imprimir'), M && ['requested', 'in_transit'].includes(r.status) ? '<div style="border-top:1px solid var(--border);margin:4px 0"></div>' + it('cancel', 'x', 'Cancelar devolução') : ''].join('');
}

/* ---------- lista ---------- */
export function returnsPanel(box, app) {
  const M = app.can('pdv.manage');
  box.innerHTML = '<div id="lvb"></div>';
  const host = $('#lvb', box);
  const LV = listView(host, {
    filters: [{ id: 'status', label: 'Situação', type: 'radio', options: [['open', 'Em andamento'], ['finished', 'Finalizadas'], ['canceled', 'Canceladas'], ['all', 'Todas']], def: 'open' }],
    search: { id: 'q', placeholder: 'Nº da devolução ou do pedido, cliente ou rastreio' },
    state: {},
    load: async L => {
      const r = await get(`/sales/returns?status=${L.status}&q=${encodeURIComponent(L.q || '')}`);
      const html = r.rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Nº</th><th>Pedido</th><th>Cliente</th><th class="hm">Motivo</th><th class="hm">Rastreio</th><th class="r">Valor</th><th>Situação</th><th></th></tr></thead><tbody>
        ${r.rows.map(x => `<tr data-id="${x.id}"><td class="num">${x.number}</td><td class="num">${x.order_number}</td><td>${esc(x.customer || '—')}<div class="hint">${fmtDateFull(x.created_at.slice(0, 10))}</div></td><td class="sub hm" style="max-width:220px;white-space:normal">${esc(x.reason)}</td>
          <td class="sub hm">${x.tracking_code ? `${esc(x.carrier || '')} <b class="num">${esc(x.tracking_code)}</b>` : '—'}</td><td class="r num">${brl(x.total_cents)}${x.refund_cents ? `<div class="hint">reembolso ${brl(x.refund_cents)}</div>` : ''}</td>
          <td>${badge(x.status_label, TONE[x.status])}${x.restocked ? ' ' + badge('No estoque', 'neutral') : ''}</td><td class="r"><button class="icon-btn" data-rv="${x.id}" aria-label="Ações">${icon('more-horizontal')}</button></td></tr>`).join('')}</tbody></table></div>`
        : empty('rotate-ccw', 'Nenhuma devolução aqui', 'Abra a devolução pelo menu ⋮ do pedido de venda (Gerar logística reversa).');
      LV._rows = r.rows;
      return { html, rows: [], info: [['Devoluções', r.rows.length], ['Valor', brl(r.rows.reduce((a, x) => a + x.total_cents, 0))]] };
    },
    tools: [{ label: 'Imprimir lista', icon: 'printer', run: () => printList('Logística reversa', host) }],
  });
  host.addEventListener('click', e => {
    const b = e.target.closest('[data-rv]'); if (!b) return; e.stopPropagation();
    document.querySelectorAll('.fin-rm').forEach(x => x.remove());
    const r = (LV._rows || []).find(x => x.id === b.dataset.rv); if (!r) return;
    const m = document.createElement('div'); m.className = 'fin-rm'; m.setAttribute('role', 'menu'); m.innerHTML = menuItems(r, M);
    document.body.appendChild(m); const rc = b.getBoundingClientRect();
    m.style.top = `${Math.max(8, Math.min(window.innerHeight - m.offsetHeight - 8, rc.bottom + 4))}px`; m.style.left = `${Math.max(8, rc.right - m.offsetWidth)}px`;
    const close = ev => { if (!m.contains(ev.target)) { m.remove(); document.removeEventListener('click', close, true); } };
    setTimeout(() => document.addEventListener('click', close, true), 0);
    m.addEventListener('click', ev => { const x = ev.target.closest('[data-a]'); if (!x) return; m.remove(); document.removeEventListener('click', close, true); act(x.dataset.a, r, M, () => LV.reload({ keep: true })).catch(toastError); });
  });
  LV.reload();
  return LV;
}
