// BOUT Commerce: pedidos (custos, lucro, expedição, cancelamento e devolução), anúncios, precificação, relatórios
// e canais (taxas e conexão oficial com o Mercado Livre). Importação de pedidos por planilha.
import { get, post, put } from '../api.js';
import { listView, downloadCsv, printList } from '../listview.js';
import { $, $$, esc, icon, empty, errorBox, skeleton, drawer, modal, toast, toastError, busy, opts, badge, fmtDateFull, fmtDateTime, localToday, confirmDialog, actionMenu } from '../ui.js';
import { printPage } from './fin-nf.js';

const brl = c => (c === null || c === undefined ? '—' : (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
function parseMoney(v) {
  let s = String(v ?? '').replace(/[R$\s]/g, '').trim(); if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.'); else if ((s.match(/\./g) || []).length > 1) s = s.replace(/\./g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return NaN;
  const [i, d = ''] = s.split('.'); return Number(i) * 100 + Number((d + '00').slice(0, 2));
}
const parsePct = v => parseMoney(v);   // "16,5" → 1650 (centésimos de %)
const moneyVal = c => (c === null || c === undefined ? '' : (c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 }));
const pctVal = b => (b === null || b === undefined ? '' : (b / 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 }));
const pct = b => (b === null || b === undefined ? '—' : `${(b / 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`);
const TONE = { pending: 'neutral', paid: 'warning', shipped: 'neutral', delivered: 'success', canceled: 'muted', returned: 'destructive' };
const tone = s => TONE[s];
// ⋮ do pedido: próximos passos que o servidor aceita (mesma regra de commerce.js)
const NEXT_UI = { pending: ['paid', 'canceled'], paid: ['shipped', 'canceled', 'returned'], shipped: ['delivered', 'returned'], delivered: ['returned'] };
const STEP = { paid: ['check', 'Marcar como pago'], shipped: ['package', 'Marcar como enviado'], delivered: ['check-square', 'Marcar como entregue'] };
const changed = () => window.dispatchEvent(new CustomEvent('bout:data'));
const COSTS = [['commission_cents', 'Comissão do canal'], ['fees_cents', 'Tarifas'], ['shipping_cost_cents', 'Frete pago pelo vendedor'], ['tax_cents', 'Impostos'], ['packaging_cents', 'Embalagem'], ['ads_cents', 'Publicidade']];
let S = null;
async function setup() { S = await get('/commerce/setup'); return S; }
const activeChannels = () => S.channels.filter(c => !c.archived_at);

/* ---------- busca de produto do estoque ---------- */
function productPicker(input, onPick) {
  let map = new Map(), tm;
  input.oninput = () => {
    const hit = map.get(input.value); onPick(hit || null); clearTimeout(tm);
    const q = input.value.trim(); if (q.length < 2 || hit) return;
    tm = setTimeout(async () => { try { const r = await get('/stock/products?q=' + encodeURIComponent(q)); map = new Map(r.rows.map(p => [`${p.name} · ${p.sku}`, p])); input.list.innerHTML = r.rows.map(p => `<option value="${esc(p.name)} · ${esc(p.sku)}">`).join(''); const h = map.get(input.value); if (h) onPick(h); } catch (_) {} }, 200);
  };
}

/* ---------- novo pedido ---------- */
async function openOrderForm(onSaved) {
  if (!activeChannels().length) return toast('Cadastre um canal de venda primeiro (aba Canais)', { tone: 'error' });
  const d = drawer({ title: 'Lançar pedido', body: `<form id="oF" class="form-grid" novalidate>
      <label class="field"><span>Canal *</span><select class="select" name="channel_id">${opts(activeChannels().map(c => [c.id, c.name]), '')}</select></label>
      <label class="field"><span>Data do pedido</span><input class="input" type="date" name="order_date" value="${localToday()}" max="${localToday()}"></label>
      <label class="field"><span>Nº do pedido no canal</span><input class="input" name="external_id" maxlength="60" placeholder="Opcional"></label>
      <label class="field"><span>Situação</span><select class="select" name="status">${opts([['paid', 'Pago · a enviar'], ['pending', 'Aguardando pagamento'], ['shipped', 'Enviado'], ['delivered', 'Entregue']], 'paid')}</select></label>
      <label class="field full"><span>Cliente</span><input class="input" name="customer_name" maxlength="160" placeholder="Nome ou apelido do comprador"></label>
      <div class="full"><div class="field"><span>Itens *</span></div><div id="its" class="list"></div><button class="btn secondary sm" type="button" id="addIt" style="margin-top:8px">${icon('plus')}Adicionar item</button></div>
      <details class="full"><summary class="hint">Custos da venda (em branco = calcula pelo canal e pelos anúncios)</summary><div class="form-grid" style="margin-top:10px">
        ${[['shipping_charged_cents', 'Frete cobrado do comprador'], ['discount_cents', 'Desconto'], ...COSTS].map(([k, t]) => `<label class="field"><span>${t} (R$)</span><input class="input num" name="${k}" inputmode="decimal" placeholder="automático"></label>`).join('')}
      </div></details>
      <label class="field"><span>Transportadora</span><input class="input" name="carrier" maxlength="60"></label>
      <label class="field"><span>Código de rastreio</span><input class="input" name="tracking_code" maxlength="60"></label>
      <label class="field full"><span>Observações</span><textarea class="textarea" name="notes" maxlength="2000"></textarea></label>
    </form>`, footer: '<span class="grow"></span><button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="oF" id="oS">Salvar pedido</button>' });
  const f = $('#oF', d.el), box = $('#its', d.el); let listings = [];
  const loadListings = async () => { try { listings = (await get('/commerce/listings?channel=' + f.channel_id.value)).rows; } catch (_) { listings = []; } };
  f.channel_id.onchange = loadListings; await loadListings();
  const addRow = () => {
    const row = document.createElement('div'); row.className = 'it-row'; row.style.cssText = 'display:grid;grid-template-columns:minmax(0,1fr) 80px 120px auto;gap:8px;align-items:center';
    const lid = 'pl' + Math.random().toString(36).slice(2);
    row.innerHTML = `<input class="input" placeholder="Produto do estoque (nome ou SKU)" list="${lid}"><datalist id="${lid}"></datalist><input class="input num" data-q inputmode="numeric" value="1" aria-label="Quantidade"><input class="input num" data-p inputmode="decimal" placeholder="Preço un." aria-label="Preço unitário"><button class="icon-btn" type="button" aria-label="Remover item">${icon('x')}</button>`;
    productPicker(row.querySelector('input'), p => {
      row.dataset.product = p ? p.id : ''; const l = p && listings.find(x => x.product_id === p.id && x.status === 'active');
      row.dataset.listing = l ? l.id : ''; if (p && !row.querySelector('[data-p]').value) row.querySelector('[data-p]').value = moneyVal(l ? l.price_cents : p.price_cents);
    });
    row.querySelector('button').onclick = () => { if ($$('.it-row', box).length > 1) row.remove(); };
    box.appendChild(row);
  };
  addRow(); $('#addIt', d.el).onclick = addRow;
  f.onsubmit = async e => {
    e.preventDefault();
    const b = Object.fromEntries(new FormData(f)), items = [];
    for (const r of $$('.it-row', box)) {
      const name = r.querySelector('input').value.trim(), qty = Number(r.querySelector('[data-q]').value), price = parseMoney(r.querySelector('[data-p]').value);
      if (!name && !r.dataset.product) continue;
      if (!Number.isInteger(qty) || qty < 1 || Number.isNaN(price)) return toast('Confira quantidade e preço dos itens', { tone: 'error' });
      items.push({ listing_id: r.dataset.listing || undefined, product_id: r.dataset.listing ? undefined : r.dataset.product || undefined, title: r.dataset.product ? undefined : name, qty, unit_price_cents: price ?? undefined });
    }
    if (!items.length) return toast('Adicione pelo menos um item', { tone: 'error' });
    const body = { channel_id: b.channel_id, order_date: b.order_date, external_id: b.external_id, status: b.status, customer_name: b.customer_name, carrier: b.carrier, tracking_code: b.tracking_code, notes: b.notes, items };
    for (const k of ['shipping_charged_cents', 'discount_cents', ...COSTS.map(c => c[0])]) { const v = parseMoney(b[k]); if (Number.isNaN(v)) return toast('Confira os valores dos custos', { tone: 'error' }); if (v !== null) body[k] = v; }
    const btn = $('#oS', d.el); busy(btn, true);
    try { const r = await post('/commerce/orders', body); d.close(); toast(`Pedido nº ${r.number} lançado`, { tone: 'success' }); (r.warnings || []).forEach(w => toast(w, { tone: 'error' })); changed(); onSaved && onSaved(); }
    catch (x) { toastError(x); } finally { busy(btn, false); }
  };
}

/* ---------- detalhe do pedido ---------- */
async function openOrder(id, onChange) {
  let o; try { o = await get('/commerce/orders/' + id); } catch (e) { return toastError(e); }
  const M = S.can.manage, line = (t, v, cls = '') => `<div><span class="t1">${t}</span><b class="num ${cls}">${v}</b></div>`;
  const d = drawer({ title: `Pedido nº ${o.number} · ${o.channel_name}`, body: `<div class="list">
      ${line('Situação', badge(o.status_label, tone(o.status)))}
      ${line('Data', fmtDateFull(o.order_date))}${o.external_id ? line('Nº no canal', esc(o.external_id)) : ''}${o.customer_name ? line('Cliente', esc(o.customer_name)) : ''}
      ${o.carrier || o.tracking_code ? line('Envio', esc([o.carrier, o.tracking_code].filter(Boolean).join(' · '))) : ''}${o.shipped_at ? line('Enviado em', fmtDateTime(o.shipped_at)) : ''}${o.delivered_at ? line('Entregue em', fmtDateTime(o.delivered_at)) : ''}
      ${o.close_reason ? line(o.status === 'returned' ? 'Motivo da devolução' : 'Motivo do cancelamento', esc(o.close_reason)) : ''}
    </div>
    ${o.stock_pending ? `<p class="hint dn" style="margin-top:12px">${icon('alert-triangle')} A baixa no estoque deste pedido está pendente.</p>` : ''}
    ${M && (o.next.length || o.stock_pending) ? `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">${o.next.map(n => `<button class="btn ${['canceled', 'returned'].includes(n.key) ? 'danger-ghost' : 'secondary'} sm" type="button" data-to="${n.key}">${esc({ paid: 'Marcar como pago', shipped: 'Marcar como enviado', delivered: 'Marcar como entregue', canceled: 'Cancelar pedido', returned: 'Registrar devolução' }[n.key])}</button>`).join('')}${o.stock_pending ? `<button class="btn secondary sm" type="button" id="stk">${icon('package')}Dar baixa no estoque</button>` : ''}</div>` : ''}
    <div class="field" style="margin-top:16px"><span>Itens</span></div><div class="list">${o.items.map(i => `<div><span class="t1">${i.qty}× ${esc(i.title)}${i.sku ? `<span class="hint"> · ${esc(i.sku)}</span>` : ''}${!i.product_id ? `<span class="hint"> · sem produto do estoque</span>` : ''}</span><b class="num">${brl(i.qty * i.unit_price_cents)}</b>${M && !i.product_id && !o.stock_applied ? `<button class="btn ghost sm" data-link="${i.id}">Ligar ao produto</button>` : ''}</div>`).join('')}</div>
    <form id="cF" class="form-grid" style="margin-top:16px" novalidate>
      <div class="field full"><span>Resultado da venda</span></div>
      ${[['shipping_charged_cents', 'Frete cobrado do comprador'], ['discount_cents', 'Desconto'], ...COSTS].map(([k, t]) => `<label class="field"><span>${t} (R$)</span><input class="input num" name="${k}" inputmode="decimal" value="${moneyVal(o[k])}" ${M ? '' : 'disabled'}></label>`).join('')}
      <div class="full list">${line('Produtos', brl(o.items_cents))}${line('Custo dos produtos (custo médio)', '− ' + brl(o.cost_cents))}${line('Repasse do canal', brl(o.payout_cents))}${line('Lucro', `${brl(o.profit_cents)} · ${pct(o.margin_bp)}`, o.profit_cents < 0 ? 'dn' : 'up')}</div>
      ${o.finance ? `<p class="hint full">Financeiro: ${o.finance.canceled_at ? 'recebimento cancelado' : o.finance.paid_date ? `repasse recebido em ${fmtDateFull(o.finance.paid_date)}` : `repasse de ${brl(o.finance.amount_cents)} a receber em ${fmtDateFull(o.finance.due_date)}`}.</p>` : ''}
      <label class="field"><span>Transportadora</span><input class="input" name="carrier" maxlength="60" value="${esc(o.carrier)}" ${M ? '' : 'disabled'}></label>
      <label class="field"><span>Código de rastreio</span><input class="input" name="tracking_code" maxlength="60" value="${esc(o.tracking_code)}" ${M ? '' : 'disabled'}></label>
      <label class="field full"><span>Observações</span><textarea class="textarea" name="notes" maxlength="2000" ${M ? '' : 'disabled'}>${esc(o.notes)}</textarea></label>
    </form>`,
  footer: M ? '<span class="grow"></span><button class="btn secondary" data-close>Fechar</button><button class="btn primary" form="cF" id="cS">Salvar</button>' : '<span class="grow"></span><button class="btn secondary" data-close>Fechar</button>' });
  if (!M) return;
  const reload = () => { d.close(); changed(); onChange && onChange(); openOrder(id, onChange); };
  $('#cF', d.el).onsubmit = async e => {
    e.preventDefault(); const b = Object.fromEntries(new FormData(e.target)), body = { carrier: b.carrier, tracking_code: b.tracking_code, notes: b.notes };
    for (const k of ['shipping_charged_cents', 'discount_cents', ...COSTS.map(c => c[0])]) { const v = parseMoney(b[k]); if (Number.isNaN(v)) return toast('Confira os valores', { tone: 'error' }); body[k] = v ?? 0; }
    const btn = $('#cS', d.el); busy(btn, true);
    try { const r = await put('/commerce/orders/' + id, body); toast('Pedido salvo', { tone: 'success' }); (r.warnings || []).forEach(w => toast(w, { tone: 'error' })); reload(); } catch (x) { toastError(x); } finally { busy(btn, false); }
  };
  $$('[data-to]', d.el).forEach(btn => btn.onclick = () => changeStatus(o, btn.dataset.to, reload));
  const sb = $('#stk', d.el); if (sb) sb.onclick = async () => { busy(sb, true); try { await post(`/commerce/orders/${id}/stock`, {}); toast('Baixa feita no estoque', { tone: 'success' }); reload(); } catch (x) { toastError(x); } finally { busy(sb, false); } };
  $$('[data-link]', d.el).forEach(btn => btn.onclick = () => {
    const m = modal({ title: 'Ligar item a um produto do estoque', body: `<label class="field"><span>Produto</span><input class="input" id="lp" list="lpl" placeholder="Nome ou SKU"><datalist id="lpl"></datalist></label>`, actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" id="lpS" disabled>Ligar</button>' });
    let pick = null; productPicker($('#lp', m.el), p => { pick = p; $('#lpS', m.el).disabled = !p; });
    $('#lpS', m.el).onclick = async () => { try { await put(`/commerce/orders/${id}/items/${btn.dataset.link}`, { product_id: pick.id }); m.close(); toast('Item ligado ao produto', { tone: 'success' }); reload(); } catch (x) { toastError(x); } };
  });
}
function changeStatus(o, to, done) {
  const closing = to === 'canceled' || to === 'returned', ship = to === 'shipped';
  if (!closing && !ship) return post(`/commerce/orders/${o.id}/status`, { status: to }).then(r => { toast('Pedido atualizado', { tone: 'success' }); (r.warnings || []).forEach(w => toast(w, { tone: 'error' })); done(); }).catch(toastError);
  const m = modal({ title: { canceled: 'Cancelar pedido', returned: 'Registrar devolução', shipped: 'Marcar como enviado' }[to], body: `<form id="sF" class="form-grid" novalidate>
      ${ship ? `<label class="field"><span>Transportadora</span><input class="input" name="carrier" maxlength="60" value="${esc(o.carrier)}"></label><label class="field"><span>Código de rastreio</span><input class="input" name="tracking_code" maxlength="60" value="${esc(o.tracking_code)}"></label>`
    : `<label class="field full"><span>Motivo *</span><input class="input" name="reason" maxlength="300" required></label>
      ${o.stock_applied ? '<label class="check full"><input type="checkbox" name="restock" checked> Voltar os produtos ao estoque</label>' : ''}
      ${o.finance && !o.finance.canceled_at && !o.finance.paid_date ? '<p class="hint full">O repasse em aberto no Financeiro será cancelado.</p>' : ''}`}</form>`,
  actions: `<button class="btn secondary" data-close>Voltar</button><button class="btn ${closing ? 'danger' : 'primary'}" form="sF" id="sS">Confirmar</button>` });
  $('#sF', m.el).onsubmit = async e => {
    e.preventDefault(); const f = e.target, b = { status: to };
    if (ship) { b.carrier = f.carrier.value; b.tracking_code = f.tracking_code.value; } else { b.reason = f.reason.value.trim(); if (!b.reason) return toast('Informe o motivo', { tone: 'error' }); b.restock = f.restock ? f.restock.checked : true; }
    const btn = $('#sS', m.el); busy(btn, true);
    try { const r = await post(`/commerce/orders/${o.id}/status`, b); m.close(); toast('Pedido atualizado', { tone: 'success' }); (r.warnings || []).forEach(w => toast(w, { tone: 'error' })); done(); } catch (x) { toastError(x); } finally { busy(btn, false); }
  };
}

function printOnline(o) {
  printPage(`Pedido nº ${o.number}`, `<h1>Pedido nº ${o.number} · ${esc(o.channel_name)}</h1><p>${fmtDateFull(o.order_date)}${o.external_id ? ' · nº no canal ' + esc(o.external_id) : ''} · ${esc(o.status_label)}</p>
    ${o.customer_name ? `<p><b>Cliente:</b> ${esc(o.customer_name)}</p>` : ''}${o.carrier || o.tracking_code ? `<p><b>Envio:</b> ${esc([o.carrier, o.tracking_code].filter(Boolean).join(' · '))}</p>` : ''}
    <table><thead><tr><th>Item</th><th>SKU</th><th class="r">Qtd.</th><th class="r">Unitário</th><th class="r">Total</th></tr></thead><tbody>${o.items.map(i => `<tr><td>${esc(i.title)}</td><td>${esc(i.sku || '')}</td><td class="r">${i.qty}</td><td class="r">${brl(i.unit_price_cents)}</td><td class="r">${brl(i.qty * i.unit_price_cents)}</td></tr>`).join('')}</tbody></table>
    <p class="r">Produtos ${brl(o.items_cents)}${o.shipping_charged_cents ? ` · Frete ${brl(o.shipping_charged_cents)}` : ''}${o.discount_cents ? ` · Desconto − ${brl(o.discount_cents)}` : ''}</p>${o.notes ? `<p><b>Observações:</b> ${esc(o.notes)}</p>` : ''}`);
}

/* ---------- canal ---------- */
function openChannel(c, onSaved) {
  const d = drawer({ title: c ? c.name : 'Novo canal de venda', body: `<form id="chF" class="form-grid" novalidate>
      <label class="field"><span>Tipo</span><select class="select" name="kind" ${c ? 'disabled' : ''}>${opts(Object.entries(S.kinds), c ? c.kind : 'mercadolivre')}</select></label>
      <label class="field"><span>Nome *</span><input class="input" name="name" maxlength="80" required value="${esc(c ? c.name : 'Mercado Livre')}"></label>
      <label class="field"><span>Comissão do canal (%)</span><input class="input num" name="commission" inputmode="decimal" value="${c ? pctVal(c.commission_bp) : ''}" placeholder="Ex.: 16,5"></label>
      <label class="field"><span>Tarifa fixa por unidade (R$)</span><input class="input num" name="fixed" inputmode="decimal" value="${c ? moneyVal(c.fixed_fee_cents) : ''}" placeholder="0,00"></label>
      <label class="field"><span>Impostos sobre a venda (%)</span><input class="input num" name="tax" inputmode="decimal" value="${c ? pctVal(c.tax_bp) : ''}" placeholder="Ex.: 6"></label>
      <label class="field"><span>Prazo de repasse (dias)</span><input class="input num" name="payout_days" inputmode="numeric" value="${c ? c.payout_days : 0}"></label>
      <p class="hint full">Esses valores entram automaticamente nos pedidos e na calculadora de preço. Em cada pedido dá para ajustar.</p>
    </form>`, footer: `${c ? `<button class="btn danger-ghost" type="button" id="chA">${icon('archive')}${c.archived_at ? 'Restaurar' : 'Arquivar'}</button>` : ''}<span class="grow"></span><button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="chF" id="chS">Salvar</button>` });
  const f = $('#chF', d.el);
  f.kind.onchange = () => { if (!c) f.name.value = S.kinds[f.kind.value]; };
  f.onsubmit = async e => {
    e.preventDefault(); const b = Object.fromEntries(new FormData(f));
    const body = { kind: c ? c.kind : b.kind, name: b.name, commission_bp: parsePct(b.commission) ?? 0, fixed_fee_cents: parseMoney(b.fixed) ?? 0, tax_bp: parsePct(b.tax) ?? 0, payout_days: Number(b.payout_days || 0) };
    if ([body.commission_bp, body.fixed_fee_cents, body.tax_bp].some(Number.isNaN)) return toast('Confira os valores', { tone: 'error' });
    const btn = $('#chS', d.el); busy(btn, true);
    try { c ? await put('/commerce/channels/' + c.id, body) : await post('/commerce/channels', body); d.close(); toast('Canal salvo', { tone: 'success' }); onSaved(); } catch (x) { toastError(x); } finally { busy(btn, false); }
  };
  const ar = $('#chA', d.el); if (ar) ar.onclick = async () => { try { await put('/commerce/channels/' + c.id, { archived: !c.archived_at }); d.close(); onSaved(); } catch (x) { toastError(x); } };
}

/* ---------- anúncio ---------- */
function openListing(l, onSaved) {
  const d = drawer({ title: l ? l.title : 'Novo anúncio', body: `<form id="lF" class="form-grid" novalidate>
      <label class="field"><span>Canal *</span><select class="select" name="channel_id">${opts(activeChannels().map(c => [c.id, c.name]), l ? l.channel_id : '')}</select></label>
      <label class="field"><span>Produto do estoque *</span><input class="input" id="lpr" list="lprl" value="${l ? esc(`${l.product_name} · ${l.sku}`) : ''}" placeholder="Nome ou SKU"><datalist id="lprl"></datalist></label>
      <label class="field full"><span>Título do anúncio</span><input class="input" name="title" maxlength="160" value="${esc(l ? l.title : '')}" placeholder="Em branco = nome do produto"></label>
      <label class="field"><span>Código do anúncio no canal</span><input class="input" name="external_id" maxlength="60" value="${esc(l ? l.external_id : '')}" placeholder="Ex.: MLB123456"></label>
      <label class="field"><span>Preço (R$) *</span><input class="input num" name="price" inputmode="decimal" value="${l ? moneyVal(l.price_cents) : ''}"></label>
      <label class="field"><span>Frete pago por venda (R$)</span><input class="input num" name="ship" inputmode="decimal" value="${l ? moneyVal(l.shipping_cost_cents) : ''}" placeholder="0,00"></label>
      <label class="field"><span>Embalagem por venda (R$)</span><input class="input num" name="pack" inputmode="decimal" value="${l ? moneyVal(l.packaging_cents) : ''}" placeholder="0,00"></label>
      <label class="field"><span>Publicidade por venda (R$)</span><input class="input num" name="ads" inputmode="decimal" value="${l ? moneyVal(l.ads_cents) : ''}" placeholder="0,00"></label>
      <label class="field"><span>Situação</span><select class="select" name="status">${opts(Object.entries(S.listing_status), l ? l.status : 'active')}</select></label>
      <label class="field"><span>Estoque automático no canal</span><select class="select" name="sync_stock">${opts([['0', 'Desligado'], ['1', 'Ligado: envia o saldo do estoque']], l ? String(l.sync_stock || 0) : '0')}</select></label>
      <p class="hint full">O código do anúncio liga automaticamente os pedidos que chegam do canal (sincronização ou planilha) a este produto. Com o estoque automático, o saldo do BOUT Stock vai para o anúncio a cada sincronização.</p>
      ${l && (l.permalink || l.last_push_at || l.last_push_error) ? `<div class="full list">${l.permalink ? `<a href="${esc(l.permalink)}" target="_blank" rel="noopener"><span class="t1">${icon('link')} Ver anúncio no canal</span><span class="hint">${esc(l.ext_status || '')}</span></a>` : ''}${l.last_push_at ? `<div><span class="t1">Último envio ao canal</span><span class="hint">${fmtDateTime(l.last_push_at)}${l.pushed_qty !== null && l.pushed_qty !== undefined ? ` · estoque ${l.pushed_qty}` : ''}</span></div>` : ''}${l.last_push_error ? `<div><span class="t1 dn">Erro no último envio</span><span class="hint">${esc(l.last_push_error)}</span></div>` : ''}</div>` : ''}
      ${l && l.ext_variations ? '<p class="hint full">Anúncio com variações (tamanho, cor…) no canal: preço e estoque de cada variação são ajustados no próprio canal. Os pedidos continuam chegando aqui.</p>' : ''}
    </form>`, footer: `${l ? `<button class="btn danger-ghost" type="button" id="lA">${icon('archive')}${l.archived_at ? 'Restaurar' : 'Arquivar'}</button>` : ''}${l && !l.archived_at && mlOn(l.channel_id) && !l.ext_variations ? `<button class="btn secondary" type="button" id="lML">${icon('upload')}${l.external_id ? 'Atualizar' : 'Publicar'} ${pfOf(l.channel_id).on}</button>` : ''}<span class="grow"></span><button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="lF" id="lS">Salvar</button>` });
  const f = $('#lF', d.el); let pid = l ? l.product_id : null;
  const mb = $('#lML', d.el); if (mb) mb.onclick = async () => {
    if (!l.external_id) { d.close(); return openPublish(l, onSaved); }
    busy(mb, true);
    const pf = pfOf(l.channel_id);
    try { const r = await post(`/commerce/listings/${l.id}/${pf.slug}/push`, {}); toast(`Anúncio atualizado ${pf.on}${r.qty !== null ? ` · estoque ${r.qty}` : ''}`, { tone: 'success' }); (r.warnings || []).forEach(w => toast(w, { tone: 'error' })); d.close(); onSaved(); } catch (x) { toastError(x); busy(mb, false); }
  };
  productPicker($('#lpr', d.el), p => { pid = p ? p.id : null; if (p && !f.price.value) f.price.value = moneyVal(p.price_cents); });
  f.onsubmit = async e => {
    e.preventDefault(); const b = Object.fromEntries(new FormData(f));
    if (!pid) return toast('Escolha o produto do estoque', { tone: 'error' });
    const body = { channel_id: b.channel_id, product_id: pid, title: b.title, external_id: b.external_id, price_cents: parseMoney(b.price), shipping_cost_cents: parseMoney(b.ship) ?? 0, packaging_cents: parseMoney(b.pack) ?? 0, ads_cents: parseMoney(b.ads) ?? 0, status: b.status, sync_stock: b.sync_stock === '1' };
    if ([body.price_cents, body.shipping_cost_cents, body.packaging_cents, body.ads_cents].some(Number.isNaN)) return toast('Confira os valores', { tone: 'error' });
    const btn = $('#lS', d.el); busy(btn, true);
    try { l ? await put('/commerce/listings/' + l.id, body) : await post('/commerce/listings', body); d.close(); toast('Anúncio salvo', { tone: 'success' }); onSaved(); } catch (x) { toastError(x); } finally { busy(btn, false); }
  };
  const ar = $('#lA', d.el); if (ar) ar.onclick = async () => { try { await put('/commerce/listings/' + l.id, { archived: !l.archived_at }); d.close(); onSaved(); } catch (x) { toastError(x); } };
}

/* ---------- Mercado Livre e Shopee direto do BOUT ---------- */
const PF = { mercadolivre: { slug: 'ml', label: 'Mercado Livre', on: 'no Mercado Livre', art: 'o Mercado Livre', de: 'do Mercado Livre', acct: 'a conta do vendedor', max: 6 },
  shopee: { slug: 'shopee', label: 'Shopee', on: 'na Shopee', art: 'a Shopee', de: 'da Shopee', acct: 'a sua loja', max: 9 },
  amazon: { slug: 'amazon', label: 'Amazon', on: 'na Amazon', art: 'a Amazon', de: 'da Amazon', acct: 'a conta de vendedor' } };
const pfOf = chId => { const c = S.channels.find(x => x.id === chId); return c ? PF[c.kind] : null; };
const mlOn = chId => { const c = S.channels.find(x => x.id === chId); return !!(c && PF[c.kind] && c.integration.connected && !c.archived_at); };
// foto reduzida no navegador (máx. 1200 px, JPEG) antes de enviar
function toJpeg(file) {
  return new Promise((ok, bad) => {
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return bad(new Error('Use fotos JPG, PNG ou WEBP'));
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => { const k = Math.min(1, 1200 / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url); let q = 0.88, d = c.toDataURL('image/jpeg', q); while (d.length > 2.6e6 && q > 0.5) { q -= 0.1; d = c.toDataURL('image/jpeg', q); } ok(d); };
    img.onerror = () => { URL.revokeObjectURL(url); bad(new Error('Não foi possível ler a foto')); };
    img.src = url;
  });
}
// Amazon: vende num produto que já está no catálogo (busca por código de barras ou nome)
function openPublishAmazon(l, onDone) {
  const m = modal({ title: 'Vender na Amazon', size: 'lg', body: `<form id="paF" class="stack" novalidate>
      <p class="hint"><b>${esc(l.title)}</b> · ${brl(l.price_cents)} · SKU ${esc(l.sku || '—')}. Na Amazon você vende num produto que já está no catálogo: busque pelo código de barras ou pelo nome. A quantidade é o saldo do estoque e passa a ser atualizada sozinha.</p>
      <div style="display:flex;gap:8px"><input class="input" name="q" maxlength="120" value="${esc(l.title)}" placeholder="Código de barras (EAN) ou nome do produto"><button class="btn secondary" type="button" id="paB">${icon('search')}Buscar</button></div>
      <div id="paR"></div>
      <label class="field"><span>Condição</span><select class="select" name="condition">${opts([['new_new', 'Novo'], ['used_like_new', 'Usado · como novo'], ['used_very_good', 'Usado · muito bom'], ['used_good', 'Usado · bom'], ['used_acceptable', 'Usado · aceitável']], 'new_new')}</select></label>
      <p class="hint">Produto que ainda não existe na Amazon: cadastre uma vez no Seller Central com o mesmo SKU e depois use "Importar anúncios". Preço, estoque e pedidos passam a vir pelo BOUT.</p>
    </form>`, actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="paF" id="paS">Vender na Amazon</button>' });
  const f = $('#paF', m.el), res = $('#paR', m.el);
  const search = async () => {
    const btn = $('#paB', m.el); busy(btn, true);
    try {
      const r = await get(`/commerce/channels/${l.channel_id}/amazon/catalog?q=${encodeURIComponent(f.q.value.trim())}`);
      res.innerHTML = r.rows.length ? `<div class="list">${r.rows.map((x, i) => `<label class="check"><input type="radio" name="asin" value="${esc(x.asin)}"${i ? '' : ' checked'}><span><span class="t1">${esc(x.title)}</span> <span class="hint">${esc([x.brand, 'ASIN ' + x.asin].filter(Boolean).join(' · '))}</span></span></label>`).join('')}</div>` : empty('search', 'Nada encontrado no catálogo da Amazon');
    } catch (x) { toastError(x); } finally { busy(btn, false); }
  };
  $('#paB', m.el).onclick = search;
  f.q.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); search(); } };
  f.onsubmit = async e => {
    e.preventDefault(); const asin = (f.querySelector('input[name="asin"]:checked') || {}).value;
    if (!asin) return toast('Busque e escolha o produto do catálogo', { tone: 'error' });
    const btn = $('#paS', m.el); busy(btn, true);
    try { const r = await post(`/commerce/listings/${l.id}/amazon/publish`, { asin, condition: f.condition.value }); m.close(); toast('Oferta enviada à Amazon', { tone: 'success' }); (r.warnings || []).forEach(w => toast(w)); onDone(); }
    catch (x) { toastError(x); } finally { busy(btn, false); }
  };
}
function openPublish(l, onDone) {
  const pf = pfOf(l.channel_id), sp = pf.slug === 'shopee';
  if (pf.slug === 'amazon') return openPublishAmazon(l, onDone);
  const m = modal({ title: 'Publicar ' + pf.on, size: 'lg', body: `<form id="pbF" class="form-grid" novalidate>
      <p class="hint full"><b>${esc(l.title)}</b> · ${brl(l.price_cents)} · a quantidade anunciada é o saldo do estoque e passa a ser atualizada sozinha.</p>
      <label class="field full"><span>Categoria *</span><div style="display:flex;gap:8px"><select class="select" name="category_id"><option value="">Clique em "Sugerir" para buscar</option></select><button class="btn secondary" type="button" id="sug">${icon('search')}Sugerir</button></div></label>
      ${sp ? `<label class="field"><span>Peso do pacote (kg) *</span><input class="input num" name="weight_kg" inputmode="decimal" placeholder="Ex.: 0,3"></label>
      <label class="field"><span>Marca</span><input class="input" name="brand" maxlength="60" placeholder="Em branco = sem marca"></label>`
      : `<label class="field"><span>Tipo de anúncio</span><select class="select" name="listing_type">${opts([['gold_special', 'Clássico'], ['gold_pro', 'Premium (parcelado sem juros)']], 'gold_special')}</select></label>
      <label class="field"><span>Condição</span><select class="select" name="condition">${opts([['new', 'Novo'], ['used', 'Usado']], 'new')}</select></label>
      <label class="field"><span>Marca</span><input class="input" name="brand" maxlength="60"></label>
      <label class="field"><span>Modelo</span><input class="input" name="model" maxlength="60"></label>
      <label class="field"><span>Código de barras (GTIN)</span><input class="input" name="gtin" inputmode="numeric" maxlength="14" placeholder="Em branco = o do produto"></label>`}
      <label class="field"><span>Fotos * (1 a ${pf.max})</span><input class="input" type="file" name="pics" accept="image/jpeg,image/png,image/webp" multiple></label>
      <label class="field full"><span>Descrição${sp ? ' * (mínimo 20 letras)' : ''}</span><textarea class="textarea" name="description" maxlength="${sp ? 5000 : 50000}" rows="5" placeholder="Detalhes, medidas, o que vem na caixa…"></textarea></label>
      <p class="hint full">${sp ? 'O anúncio sai com as formas de envio ativas na sua loja da Shopee. Se a Shopee pedir outro dado obrigatório da categoria, a mensagem dela aparece aqui para você ajustar.' : 'Algumas categorias pedem outros dados obrigatórios: se o Mercado Livre recusar, a mensagem dele aparece aqui para você ajustar.'}</p>
    </form>`, actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="pbF" id="pbS">Publicar</button>' });
  const f = $('#pbF', m.el);
  $('#sug', m.el).onclick = async ev => {
    const btn = ev.currentTarget; busy(btn, true);
    try { const r = await get(`/commerce/channels/${l.channel_id}/${pf.slug}/categories?q=${encodeURIComponent(l.title)}`); if (!r.rows.length) toast('Nenhuma categoria sugerida: ajuste o título do anúncio', { tone: 'error' }); f.category_id.innerHTML = r.rows.map(c => `<option value="${esc(c.id)}">${esc(c.name)} · ${esc(c.id)}</option>`).join('') || '<option value="">—</option>'; }
    catch (x) { toastError(x); } finally { busy(btn, false); }
  };
  f.onsubmit = async e => {
    e.preventDefault(); const b = Object.fromEntries(new FormData(f)), files = [...f.pics.files];
    if (!b.category_id) return toast('Escolha a categoria (botão Sugerir)', { tone: 'error' });
    if (!files.length || files.length > pf.max) return toast(`Escolha de 1 a ${pf.max} fotos`, { tone: 'error' });
    if (sp && b.description.trim().length < 20) return toast('Escreva uma descrição com pelo menos 20 letras', { tone: 'error' });
    const btn = $('#pbS', m.el); busy(btn, true);
    try {
      const pictures = []; for (const fl of files) pictures.push(await toJpeg(fl));
      const r = await post(`/commerce/listings/${l.id}/${pf.slug}/publish`, sp ? { category_id: b.category_id, weight_kg: b.weight_kg, brand: b.brand, description: b.description, pictures }
        : { category_id: b.category_id, listing_type: b.listing_type, condition: b.condition, brand: b.brand, model: b.model, gtin: b.gtin, description: b.description, pictures });
      m.close(); toast('Anúncio publicado ' + pf.on, { tone: 'success' }); (r.warnings || []).forEach(w => toast(w, { tone: 'error' }));
      if (r.permalink) window.open(r.permalink, '_blank', 'noopener'); onDone();
    } catch (x) { toastError(x); } finally { busy(btn, false); }
  };
}
function openImportListings(ch, onDone) {
  const pf = PF[ch.kind];
  const m = modal({ title: 'Importar anúncios ' + pf.de, body: `<form id="ilF" class="stack" novalidate>
      <p>Traz todos os anúncios da conta <b>${esc(ch.integration.account)}</b>. Cada um é ligado ao produto do estoque com o mesmo SKU.</p>${pf.slug === 'shopee' ? '<p class="hint">Anúncios com variações (tamanho, cor…) só são ligados quando o SKU do anúncio já existe no estoque; preço e estoque deles continuam ajustados na Shopee.</p>' : ''}${pf.slug === 'amazon' ? '<p class="hint">Anúncios com estoque na Amazon (FBA) recebem só o preço: o estoque deles é da Amazon.</p>' : ''}
      <label class="check"><input type="checkbox" name="create" checked> Criar no estoque os produtos que ainda não existem (sem saldo e sem custo: complete depois)</label>
      <p class="hint">Os anúncios importados chegam com o estoque automático desligado: ligue em cada anúncio quando o saldo do BOUT estiver certo.</p>
      <div id="ilR"></div></form>`, actions: '<button class="btn secondary" data-close>Fechar</button><button class="btn primary" form="ilF" id="ilS">Importar</button>' });
  $('#ilF', m.el).onsubmit = async e => {
    e.preventDefault(); const btn = $('#ilS', m.el); busy(btn, true);
    try {
      const r = await post(`/commerce/channels/${ch.id}/${pf.slug}/import-listings`, { create_products: e.target.create.checked });
      $('#ilR', m.el).innerHTML = `<div class="list"><div><span class="t1">Anúncios na conta</span><b class="num">${r.found}</b></div><div><span class="t1">Novos no BOUT</span><b class="num up">${r.created}</b></div><div><span class="t1">Atualizados</span><b class="num">${r.updated}</b></div>${r.products_created ? `<div><span class="t1">Produtos criados no estoque</span><b class="num">${r.products_created}</b></div>` : ''}
        ${r.unmatched_total ? `<div><span class="t1 dn">Sem produto no estoque (${r.unmatched_total})</span><span class="hint">${r.unmatched.slice(0, 8).map(u => esc(u.title)).join(' · ')}</span></div>` : ''}</div>`;
      changed(); onDone();
    } catch (x) { toastError(x); } finally { busy(btn, false); }
  };
}
async function openQuestions(ch) {
  const m = modal({ title: 'Perguntas sem resposta · Mercado Livre', size: 'lg', body: `<div id="qB">${skeleton(3)}</div>`, actions: '<button class="btn secondary" data-close>Fechar</button>' });
  const box = $('#qB', m.el);
  const load = async () => {
    try {
      const r = await get(`/commerce/channels/${ch.id}/ml/questions`);
      box.innerHTML = r.rows.length ? `<div class="stack">${r.rows.map(q => `<div class="card" style="padding:14px 16px"><div class="hint">${esc(q.item_title || q.item_id || '')}${q.date ? ' · ' + fmtDateTime(q.date) : ''}${q.permalink ? ` · <a href="${esc(q.permalink)}" target="_blank" rel="noopener">ver anúncio</a>` : ''}</div><p style="margin:6px 0 10px">${esc(q.text)}</p>
          ${S.can.manage ? `<div style="display:flex;gap:8px"><textarea class="textarea" data-qa="${esc(q.id)}" rows="2" maxlength="2000" placeholder="Sua resposta"></textarea><button class="btn primary sm" data-qs="${esc(q.id)}">Responder</button></div>` : ''}</div>`).join('')}</div>`
        : empty('check', 'Nenhuma pergunta esperando resposta');
    } catch (x) { box.innerHTML = errorBox(x); const rt = $('[data-retry]', box); if (rt) rt.onclick = load; }
  };
  box.addEventListener('click', async e => {
    const b = e.target.closest('[data-qs]'); if (!b) return;
    const text = box.querySelector(`[data-qa="${b.dataset.qs}"]`).value.trim(); if (!text) return toast('Escreva a resposta', { tone: 'error' });
    busy(b, true); try { await post(`/commerce/channels/${ch.id}/ml/questions/${b.dataset.qs}/answer`, { text }); toast('Resposta enviada ao comprador', { tone: 'success' }); load(); } catch (x) { toastError(x); busy(b, false); }
  });
  load();
}

/* ---------- importação ---------- */
const COLS = ['pedido', 'data', 'cliente', 'sku', 'produto', 'quantidade', 'preco', 'frete_cobrado', 'comissao', 'taxas', 'frete_pago', 'impostos', 'status'];
function parseCsv(text) {
  text = text.replace(/^﻿/, ''); const sep = (text.split('\n')[0].match(/;/g) || []).length >= (text.split('\n')[0].match(/,/g) || []).length ? ';' : ',';
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; continue; }
    if (ch === '"') q = true; else if (ch === sep) { row.push(cell); cell = ''; } else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; } else if (ch !== '\r') cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(c => c.trim()));
}
function openImport(onDone) {
  if (!activeChannels().length) return toast('Cadastre um canal de venda primeiro (aba Canais)', { tone: 'error' });
  const m = modal({ title: 'Importar pedidos por planilha', size: 'lg', body: `<form id="iF" class="form-grid" novalidate>
      <label class="field"><span>Canal</span><select class="select" name="channel_id">${opts(activeChannels().map(c => [c.id, c.name]), '')}</select></label>
      <label class="field"><span>Arquivo CSV</span><input class="input" type="file" name="file" accept=".csv,text/csv"></label>
      ${S.finance ? '<label class="check full"><input type="checkbox" name="finance"> Lançar os repasses no Financeiro (contas a receber)</label>' : ''}
      <p class="hint full">Uma linha por item, separada por ponto e vírgula. Colunas: <b>${COLS.join(', ')}</b>. Data em dd/mm/aaaa; valores em reais; status: pendente, pago, enviado, entregue, cancelado ou devolvido. Pedidos já importados são ignorados; o SKU liga o item ao produto do estoque (ou ao código do anúncio).</p>
      <div class="full"><button class="btn ghost sm" type="button" id="tpl">${icon('file-text')}Baixar modelo</button></div>
      <div class="full" id="iR"></div>
    </form>`, actions: '<button class="btn secondary" data-close>Fechar</button><button class="btn primary" form="iF" id="iS">Importar</button>' });
  $('#tpl', m.el).onclick = () => {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + COLS.join(';') + '\r\n'], { type: 'text/csv;charset=utf-8' })); a.download = 'modelo-pedidos.csv'; document.body.appendChild(a); a.click(); a.remove();
  };
  $('#iF', m.el).onsubmit = async e => {
    e.preventDefault(); const f = e.target, file = f.file.files[0]; if (!file) return toast('Escolha o arquivo', { tone: 'error' });
    const t = parseCsv(await file.text()); if (t.length < 2) return toast('A planilha está vazia', { tone: 'error' });
    const head = t[0].map(h => h.trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, '_'));
    if (!head.includes('pedido')) return toast('A planilha precisa da coluna "pedido"', { tone: 'error' });
    const bad = [];
    const rows = t.slice(1).map((r, i) => {
      const o = {}; head.forEach((h, j) => { o[h] = (r[j] || '').trim(); });
      const out = { pedido: o.pedido, data: o.data, cliente: o.cliente, sku: o.sku, produto: o.produto, quantidade: Number(o.quantidade || 1), status: o.status };
      for (const [k, dst] of [['preco', 'preco_cents'], ['frete_cobrado', 'frete_cobrado_cents'], ['comissao', 'comissao_cents'], ['taxas', 'taxas_cents'], ['frete_pago', 'frete_pago_cents'], ['impostos', 'impostos_cents']]) {
        const v = parseMoney(o[k]); if (Number.isNaN(v)) bad.push(i + 2); else if (v !== null) out[dst] = v;
      }
      return out;
    });
    if (bad.length) return toast(`Valores inválidos na(s) linha(s) ${[...new Set(bad)].slice(0, 8).join(', ')}`, { tone: 'error' });
    const btn = $('#iS', m.el); busy(btn, true);
    try {
      const r = await post('/commerce/import', { channel_id: f.channel_id.value, rows, finance: f.finance ? f.finance.checked : false });
      $('#iR', m.el).innerHTML = `<div class="list"><div><span class="t1">Pedidos importados</span><b class="num up">${r.created}</b></div><div><span class="t1">Já existiam (ignorados)</span><b class="num">${r.skipped}</b></div>${r.warnings ? `<div><span class="t1">Com baixa no estoque pendente</span><b class="num dn">${r.warnings}</b></div>` : ''}
        ${r.errors.map(x => `<div><span class="t1 dn">Linha ${x.line}${x.pedido ? ` (pedido ${esc(x.pedido)})` : ''}</span><span class="hint">${esc(x.error)}</span></div>`).join('')}</div>`;
      changed(); onDone();
    } catch (x) { toastError(x); } finally { busy(btn, false); }
  };
}

export default async function render({ root, query, app, route }) {
  try { await setup(); } catch (e) { root.innerHTML = errorBox(e, false); return; }
  const TABS = [['pedidos', 'Pedidos', 'shopping-bag'], ['anuncios', 'Anúncios', 'layers'], ['preco', 'Precificação', 'calculator'], ['relatorios', 'Relatórios', 'bar-chart'], ['canais', 'Canais', 'settings']];
  const st = { tab: TABS.some(t => t[0] === query.get('aba')) ? query.get('aba') : 'pedidos', status: 'open', channel: '', q: '', page: 1, range: '30' };
  if (query.get('ok') === 'ml') toast('Conta do Mercado Livre conectada. Os pedidos já podem ser sincronizados.', { tone: 'success' });
  if (query.get('ok') === 'shopee') toast('Loja da Shopee conectada. Os pedidos já podem ser sincronizados.', { tone: 'success' });
  if (query.get('ok') === 'amazon') toast('Conta da Amazon conectada. Os pedidos já podem ser sincronizados.', { tone: 'success' });
  if (query.get('erro')) toast(query.get('erro'), { tone: 'error' });
  root.innerHTML = `<div class="ph"><div><h2>${esc(app.label(route))}</h2><p>Pedidos de marketplaces e loja própria com o lucro real de cada venda.</p></div>
    <div class="actions">${S.can.manage ? `<button class="btn secondary" id="imp">${icon('upload')}Importar planilha</button><button class="btn primary" id="nO">${icon('plus')}Lançar pedido</button>` : ''}</div></div>
    <div class="seg fin-tabs" style="margin-bottom:18px">${TABS.map(([k, t, ic]) => `<button data-tab="${k}" class="${k === st.tab ? 'on' : ''}">${icon(ic)}${t}</button>`).join('')}</div><div id="cm">${skeleton(6)}</div>`;
  const box = $('#cm', root);
  async function show() {
    $$('[data-tab]', root).forEach(b => b.classList.toggle('on', b.dataset.tab === st.tab));
    history.replaceState(null, '', `#/${route.path}?aba=${st.tab}`);
    try { await ({ pedidos, anuncios, preco, relatorios, canais })[st.tab](); }
    catch (e) { box.innerHTML = errorBox(e); const r = $('[data-retry]', box); if (r) r.onclick = show; }
  }
  const refresh = async () => { await setup(); show(); };
  const chanSel = () => activeChannels().length > 1 ? `<select class="select" id="chs" style="width:auto">${opts([['', 'Todos os canais'], ...activeChannels().map(c => [c.id, c.name])], st.channel)}</select>` : '';
  const noChannel = () => empty('shopping-bag', 'Cadastre seu primeiro canal de venda', 'Mercado Livre, Shopee, Amazon, TikTok Shop ou loja própria, com comissão, tarifas e impostos para calcular o lucro de cada pedido.', S.can.settings ? `<button class="btn primary" id="goCh">${icon('plus')}Cadastrar canal</button>` : '');

  let LV = null;
  // ⋮ do pedido on-line: só as ações que o pedido aceita agora
  function orderMenu(btn) {
    const o = LV && LV.rows().find(r => r.id === btn.dataset.vm); if (!o) return;
    const M = S.can.manage, nx = NEXT_UI[o.status] || [], again = () => { changed(); LV.reload(); };
    actionMenu(btn, [['open', 'file-text', 'Abrir pedido'],
      ...(M ? nx.filter(k => STEP[k]).map(k => [k, ...STEP[k]]) : []),
      M && o.stock_pending && ['stock', 'package', 'Dar baixa no estoque'],
      ['print', 'printer', 'Imprimir pedido'],
      o.tracking_code && ['track', 'copy', 'Copiar código de rastreio'],
      '-',
      ...(M ? nx.filter(k => !STEP[k]).map(k => (k === 'canceled' ? [k, 'x', 'Cancelar pedido'] : [k, 'rotate-ccw', 'Registrar devolução'])) : []),
    ], async a => {
      if (a === 'open') return openOrder(o.id, show);
      if (a === 'track') { try { await navigator.clipboard.writeText(o.tracking_code); toast('Código de rastreio copiado'); } catch (_) { toast('Rastreio: ' + o.tracking_code); } return; }
      if (a === 'stock') { try { await post(`/commerce/orders/${o.id}/stock`, {}); toast('Baixa feita no estoque', { tone: 'success' }); again(); } catch (x) { toastError(x); } return; }
      let full; try { full = await get('/commerce/orders/' + o.id); } catch (x) { return toastError(x); }
      if (a === 'print') return printOnline(full);
      if (!full.next.some(n => n.key === a)) return toast('O pedido mudou de situação: atualize a lista', { tone: 'error' });
      changeStatus(full, a, again);
    });
  }
  async function pedidos() {
    if (!S.channels.length) { box.innerHTML = noChannel(); return; }
    if (LV) LV.destroy();
    box.innerHTML = '<div id="cml"></div>';
    const chs = activeChannels();
    const bulkSt = (label, to, when) => ({ label, icon: 'check', when, run: async ids => {
      const r = await post('/commerce/orders/bulk', { ids, status: to });
      if (r.stock_pending.length) toast(`Pedido(s) nº ${r.stock_pending.join(', ')} ficaram com a baixa no estoque pendente`, { tone: 'error', timeout: 8000 });
      return `${r.done} pedido${r.done === 1 ? '' : 's'} atualizado${r.done === 1 ? '' : 's'}${r.skipped.length ? ` · ${r.skipped.length} pulado${r.skipped.length > 1 ? 's' : ''} (${r.skipped[0].reason})` : ''}`;
    } });
    LV = listView($('#cml', box), {
      filters: [
        { id: 'status', label: 'Situação', type: 'radio', options: [['open', 'Em aberto'], ['', 'Todos'], ['shipped', 'Enviados'], ['delivered', 'Entregues'], ['canceled', 'Cancelados'], ['returned', 'Devolvidos']], def: 'open' },
        ...(chs.length > 1 ? [{ id: 'channel', label: 'Canal', type: 'select', options: [['', 'Todos os canais'], ...chs.map(c => [c.id, c.name])], def: '' }] : []),
      ],
      search: { id: 'q', placeholder: 'Nº, cliente, produto, SKU ou rastreio' },
      state: { status: st.status, channel: st.channel, q: st.q, page: st.page },
      onState: L => Object.assign(st, { status: L.status, channel: L.channel || '', q: L.q, page: L.page }),
      amount: o => o.revenue_cents,
      load: async L => {
        const r = await get(`/commerce/orders?status=${L.status}&channel=${L.channel || ''}&q=${encodeURIComponent(L.q)}&page=${L.page}`);
        const html = r.rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Pedido</th><th>Itens</th><th>Situação</th><th class="r">Venda</th><th class="r">Lucro</th><th></th></tr></thead><tbody>
          ${r.rows.map(o => `<tr class="click" data-id="${o.id}" tabindex="0"><td><b style="font-weight:550">nº ${o.number}</b><div class="hint">${fmtDateFull(o.order_date)} · ${esc(o.channel_name)}${o.external_id ? ' · ' + esc(o.external_id) : ''}</div></td>
            <td>${esc(o.items_text || '')}<div class="hint">${esc(o.customer_name || '')}${o.tracking_code ? ' · rastreio ' + esc(o.tracking_code) : ''}</div></td>
            <td>${badge(o.status_label, tone(o.status))}${o.stock_pending ? `<div class="hint dn">${icon('alert-triangle')} sem baixa no estoque</div>` : ''}</td>
            <td class="r num">${brl(o.revenue_cents)}</td><td class="r num ${['canceled', 'returned'].includes(o.status) ? '' : o.profit_cents < 0 ? 'dn' : 'up'}">${['canceled', 'returned'].includes(o.status) ? '—' : `${brl(o.profit_cents)}<div class="hint">${pct(o.margin_bp)}</div>`}</td><td class="r"><button class="icon-btn" data-vm="${o.id}" aria-label="Ações do pedido">${icon('more-horizontal')}</button></td></tr>`).join('')}</tbody></table></div>
          ${r.pages > 1 ? `<div class="pager"><span>Página ${r.page} de ${r.pages}</span><button class="btn secondary sm" data-pg="-1" ${r.page <= 1 ? 'disabled' : ''}>Anterior</button><button class="btn secondary sm" data-pg="1" ${r.page >= r.pages ? 'disabled' : ''}>Próxima</button></div>` : ''}`
          : empty('shopping-bag', L.q || L.status !== 'open' ? 'Nenhum pedido encontrado' : 'Nenhum pedido em aberto', 'Lance os pedidos à mão, importe a planilha do canal ou conecte o canal na aba Canais.');
        const live = r.rows.filter(o => !['canceled', 'returned'].includes(o.status));
        return { html, rows: r.rows, info: [['Pedidos', r.total], ['Vendido nesta página', brl(live.reduce((s, o) => s + o.revenue_cents, 0))], ['Lucro nesta página', brl(live.reduce((s, o) => s + o.profit_cents, 0))], ['Sem baixa no estoque', r.rows.filter(o => o.stock_pending).length]] };
      },
      actions: S.can.manage ? [
        bulkSt('Marcar como pago', 'paid', o => o.status === 'pending'),
        bulkSt('Marcar como enviado', 'shipped', o => o.status === 'paid'),
        bulkSt('Marcar como entregue', 'delivered', o => o.status === 'shipped'),
      ] : [],
      tools: [
        ...(S.can.manage ? [{ label: 'Importar planilha do canal', icon: 'upload', run: () => openImport(show) }] : []),
        { label: 'Exportar CSV da página', icon: 'download', run: () => { const rs = LV.rows(); if (!rs.length) return toast('Nada para exportar', { tone: 'error' }); downloadCsv(`pedidos-${new Date().toISOString().slice(0, 10)}.csv`, ['Nº', 'Data', 'Canal', 'Código no canal', 'Cliente', 'Itens', 'Situação', 'Venda', 'Lucro', 'Rastreio'], rs.map(o => [o.number, fmtDateFull(o.order_date), o.channel_name, o.external_id, o.customer_name, o.items_text, o.status_label, (o.revenue_cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 }), (o.profit_cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 }), o.tracking_code])); } },
        { label: 'Imprimir lista', icon: 'printer', run: () => printList('Pedidos on-line', $('#cml', box)) },
      ],
    });
    await LV.reload();
  }
  async function anuncios() {
    if (!S.channels.length) { box.innerHTML = noChannel(); return; }
    const r = await get(`/commerce/listings?channel=${st.channel}&q=${encodeURIComponent(st.q)}`);
    box.innerHTML = `<div class="toolbar">${chanSel()}<input class="input" type="search" id="qq" placeholder="Título, SKU ou código do anúncio" value="${esc(st.q)}"><span class="grow"></span>${S.can.manage ? `<button class="btn primary sm" id="nL">${icon('plus')}Novo anúncio</button>` : ''}</div>
      ${r.rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Anúncio</th><th>Canal</th><th class="r">Preço</th><th class="r hm">Custo</th><th class="r">Lucro por venda</th><th>Situação</th></tr></thead><tbody>
        ${r.rows.map(l => `<tr class="click" data-lid="${l.id}" tabindex="0"><td><b style="font-weight:550">${esc(l.title)}</b><div class="hint">${esc(l.sku)}${l.external_id ? ' · ' + esc(l.external_id) : ''}${l.sync_stock ? ' · estoque automático' : ''}${l.last_push_error ? ` · <span class="dn">${icon('alert-triangle')} erro no envio</span>` : ''}</div></td><td>${esc(l.channel_name)}</td>
          <td class="r num">${brl(l.price_cents)}</td><td class="r num hm">${brl(l.avg_cost_cents)}</td><td class="r num ${l.profit_cents < 0 ? 'dn' : 'up'}">${brl(l.profit_cents)}<div class="hint">${pct(l.margin_bp)}</div></td><td>${badge(l.status_label, l.status === 'active' ? 'success' : 'muted')}</td></tr>`).join('')}</tbody></table></div>
        <p class="hint" style="margin-top:10px">Lucro por venda = preço − custo médio do estoque − comissão, tarifa e impostos do canal − frete, embalagem e publicidade do anúncio.</p>`
      : empty('layers', 'Nenhum anúncio', 'Ligue cada anúncio a um produto do estoque para ver a margem e puxar os custos nos pedidos.', S.can.manage && !st.q ? `<button class="btn primary" id="nL2">${icon('plus')}Cadastrar anúncio</button>` : '')}`;
  }
  async function preco() {
    const chs = activeChannels();
    box.innerHTML = `<div class="dash"><section class="card w2"><div class="card-h">${icon('calculator')}<h3>Calculadora de preço</h3></div>
        <form id="pF" class="form-grid" novalidate>
          <label class="field full"><span>Produto do estoque</span><input class="input" id="pp" list="ppl" placeholder="Opcional: usa o custo médio"><datalist id="ppl"></datalist></label>
          <label class="field"><span>Custo do produto (R$)</span><input class="input num" name="cost" inputmode="decimal"></label>
          ${chs.length ? `<label class="field"><span>Canal</span><select class="select" name="ch">${opts([['', '—'], ...chs.map(c => [c.id, c.name])], '')}</select></label>` : ''}
          <label class="field"><span>Comissão (%)</span><input class="input num" name="commission" inputmode="decimal"></label>
          <label class="field"><span>Tarifa fixa (R$)</span><input class="input num" name="fixed" inputmode="decimal"></label>
          <label class="field"><span>Impostos (%)</span><input class="input num" name="tax" inputmode="decimal"></label>
          <label class="field"><span>Frete pago (R$)</span><input class="input num" name="ship" inputmode="decimal"></label>
          <label class="field"><span>Embalagem (R$)</span><input class="input num" name="pack" inputmode="decimal"></label>
          <label class="field"><span>Publicidade (R$)</span><input class="input num" name="ads" inputmode="decimal"></label>
          <label class="field"><span>Margem desejada (%)</span><input class="input num" name="margin" inputmode="decimal" value="15"></label>
          <label class="field"><span>Preço atual (R$)</span><input class="input num" name="price" inputmode="decimal" placeholder="Opcional"></label>
          <div class="full"><button class="btn primary">Calcular</button></div>
        </form></section>
      <section class="card w2" id="pR"><div class="card-h">${icon('trending-up')}<h3>Resultado</h3></div>${empty('calculator', 'Preencha e calcule', 'O preço sugerido cobre custo, comissão, tarifas, impostos, frete, embalagem, publicidade e a margem que você quer.')}</section></div>`;
    const f = $('#pF', box);
    productPicker($('#pp', box), p => { if (p) f.cost.value = moneyVal(p.avg_cost_cents); if (p && !f.price.value) f.price.value = moneyVal(p.price_cents); });
    if (f.ch) f.ch.onchange = () => { const c = chs.find(x => x.id === f.ch.value); if (!c) return; f.commission.value = pctVal(c.commission_bp); f.fixed.value = moneyVal(c.fixed_fee_cents); f.tax.value = pctVal(c.tax_bp); };
    f.onsubmit = async e => {
      e.preventDefault(); const b = Object.fromEntries(new FormData(f));
      const body = { cost_cents: parseMoney(b.cost), commission_bp: parsePct(b.commission) ?? 0, fixed_fee_cents: parseMoney(b.fixed) ?? 0, tax_bp: parsePct(b.tax) ?? 0, shipping_cost_cents: parseMoney(b.ship) ?? 0, packaging_cents: parseMoney(b.pack) ?? 0, ads_cents: parseMoney(b.ads) ?? 0, target_margin_bp: parsePct(b.margin) ?? 0, price_cents: parseMoney(b.price) };
      if (Object.values(body).some(Number.isNaN)) return toast('Confira os valores', { tone: 'error' });
      if (body.cost_cents === null) return toast('Informe o custo do produto', { tone: 'error' });
      try {
        const r = await post('/commerce/pricing', body), row = (t, v, cls = '') => `<div><span class="t1">${t}</span><b class="num ${cls}">${v}</b></div>`;
        const blk = (t, x) => x ? `<div class="field"><span>${t}</span></div><div class="list">${row('Preço', brl(x.price_cents))}${row('Comissão', '− ' + brl(x.commission_cents))}${row('Impostos', '− ' + brl(x.tax_cents))}${row('Custo, tarifa, frete, embalagem e publicidade', '− ' + brl(x.costs_cents))}${row('Lucro', `${brl(x.profit_cents)} · ${pct(x.margin_bp)}`, x.profit_cents < 0 ? 'dn' : 'up')}</div>` : '';
        $('#pR', box).innerHTML = `<div class="card-h">${icon('trending-up')}<h3>Resultado</h3></div>${r.impossible ? `<p class="dn">${esc(r.impossible)}</p>` : `<div class="v num" style="font-size:28px;font-weight:650;margin-bottom:6px">${brl(r.suggested.price_cents)}</div><p class="hint">preço sugerido · ponto de equilíbrio ${brl(r.break_even_cents)}</p>`}
          ${blk('Com o preço sugerido', r.suggested)}${r.current ? `<div style="margin-top:14px">${blk('Com o preço atual', r.current)}</div>` : ''}`;
      } catch (x) { toastError(x); }
    };
  }
  async function relatorios() {
    const t = localToday(), from = st.range === 'month' ? t.slice(0, 8) + '01' : new Date(Date.parse(t) - (Number(st.range) - 1) * 864e5).toISOString().slice(0, 10);
    const r = await get(`/commerce/report?from=${from}&to=${t}`);
    const C = r.costs, kp = (ic, l, v, d, cls = '') => `<section class="card kpi"><div class="l">${icon(ic)}${l}</div><div class="v num ${cls}">${v}</div><div class="d"><span>${d}</span></div></section>`;
    box.innerHTML = `<div class="toolbar"><div class="seg" id="rg">${[['30', '30 dias'], ['90', '90 dias'], ['365', '12 meses'], ['month', 'Este mês']].map(([k, l]) => `<button data-rg="${k}" class="${st.range === k ? 'on' : ''}">${l}</button>`).join('')}</div><span class="grow"></span>${r.ranking.length ? `<button class="btn secondary sm" id="exp">${icon('file-text')}Exportar ranking</button>` : ''}</div>
      <div class="dash">
        ${kp('dollar-sign', 'Faturamento', brl(r.revenue_cents), `${r.orders} pedido${r.orders === 1 ? '' : 's'} · ticket ${brl(r.ticket_cents)}`)}
        ${kp('trending-up', 'Lucro real', brl(r.profit_cents), `margem ${pct(r.margin_bp)}`, r.profit_cents < 0 ? 'dn' : 'up')}
        ${kp('rotate-ccw', 'Cancelados e devolvidos', `${r.canceled + r.returned}`, `${r.canceled} cancelado(s) · ${r.returned} devolvido(s) · ${pct(r.cancel_rate_bp)}`)}
        ${kp('package', 'Custo dos produtos', brl(C.cost_cents), 'pelo custo médio do estoque')}
        <section class="card w2"><div class="card-h">${icon('pie-chart')}<h3>Para onde vai o dinheiro</h3></div><div class="list">${[['Comissões', C.commission_cents], ['Tarifas', C.fees_cents], ['Fretes', C.shipping_cost_cents], ['Impostos', C.tax_cents], ['Embalagens', C.packaging_cents], ['Publicidade', C.ads_cents]].map(([l, v]) => `<div><span class="t1">${l}</span><span class="hint">${pct(r.revenue_cents ? Math.round(v * 10000 / r.revenue_cents) : null)} da venda</span><b class="num">${brl(v)}</b></div>`).join('')}</div></section>
        <section class="card w2"><div class="card-h">${icon('shopping-bag')}<h3>Por canal</h3></div>${r.by_channel.length ? `<div class="list">${r.by_channel.map(c => `<div><span class="t1">${esc(c.name)}<span class="hint"> · ${c.orders} pedido(s)${c.canceled + c.returned ? ` · ${c.canceled + c.returned} cancel./devol.` : ''}</span></span><span class="hint">${pct(c.margin_bp)}</span><b class="num">${brl(c.revenue_cents)}</b></div>`).join('')}</div>` : '<p class="hint">Sem pedidos no período.</p>'}</section>
        <section class="card w4"><div class="card-h">${icon('bar-chart')}<h3>Ranking de vendas</h3><span class="hint">custos do pedido rateados pelo valor de cada item</span></div>
          ${r.ranking.length ? `<div class="table-wrap" style="border:0"><table class="t"><thead><tr><th>Produto</th><th class="r">Qtd.</th><th class="r">Faturamento</th><th class="r">Lucro</th><th class="r">Margem</th></tr></thead><tbody>${r.ranking.map(p => `<tr><td><b style="font-weight:550">${esc(p.name)}</b>${p.sku ? `<div class="hint">${esc(p.sku)}</div>` : ''}</td><td class="r num">${p.qty}</td><td class="r num">${brl(p.revenue_cents)}</td><td class="r num ${p.profit_cents < 0 ? 'dn' : ''}">${brl(p.profit_cents)}</td><td class="r num">${pct(p.margin_bp)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="hint">Sem vendas no período.</p>'}
        </section>
      </div>`;
    const ex = $('#exp', box); if (ex) ex.onclick = () => {
      const cell = v => { const s = String(v ?? ''); return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
      const lines = [['Produto', 'SKU', 'Quantidade', 'Faturamento', 'Lucro', 'Margem %'].join(';'), ...r.ranking.map(p => [p.name, p.sku, p.qty, moneyVal(p.revenue_cents), moneyVal(p.profit_cents), pctVal(p.margin_bp)].map(cell).join(';'))];
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' })); a.download = `ranking-vendas-online-${t}.csv`; document.body.appendChild(a); a.click(); a.remove();
    };
  }
  async function canais() {
    const L = S.channels;
    const integ = c => {
      const I = c.integration, pf = PF[c.kind];
      if (!I.available) return '<p class="hint">Sincronização automática ainda não disponível para este canal: lance os pedidos à mão ou importe a planilha.</p>';
      if (!I.configured) return `<p class="hint">Conexão automática com ${pf.art} aguardando a ativação pela BOUT. Enquanto isso, lance os pedidos à mão ou importe a planilha.</p>`;
      if (!I.connected) return `<p class="hint">Conecte ${pf.acct} para trazer os pedidos automaticamente (a cada hora e quando você pedir).</p>${S.can.settings && !c.archived_at ? `<button class="btn primary sm" data-ml="${c.id}">${icon('link')}Conectar com ${pf.art}</button>` : ''}`;
      return `<p class="hint">Conectado como <b>${esc(I.account)}</b>${I.last_sync_at ? ` · última sincronização ${fmtDateTime(I.last_sync_at)}` : ''}</p>${I.status === 'error' && I.last_error ? `<p class="hint dn">${esc(I.last_error)}</p>` : ''}
        <div style="display:flex;gap:8px;flex-wrap:wrap">${S.can.manage ? `<button class="btn secondary sm" data-sync="${c.id}">${icon('rotate-ccw')}Sincronizar agora</button><button class="btn secondary sm" data-iml="${c.id}">${icon('upload')}Importar anúncios</button><button class="btn secondary sm" data-pst="${c.id}">${icon('package')}Enviar estoque</button>` : ''}${pf.slug === 'ml' ? `<button class="btn secondary sm" data-qml="${c.id}">${icon('check')}Perguntas</button>` : ''}${S.can.settings ? `<button class="btn danger-ghost sm" data-unl="${c.id}">Desconectar</button>` : ''}</div>`;
    };
    box.innerHTML = `${S.can.settings ? `<div class="toolbar"><span class="grow"></span><button class="btn primary sm" id="nC">${icon('plus')}Novo canal</button></div>` : ''}
      ${L.length ? `<div class="dash">${L.map((c, i) => `<section class="card ${L.length % 2 && i === L.length - 1 ? 'w4' : 'w2'}"><div class="card-h">${icon('shopping-bag')}<h3>${esc(c.name)}</h3>${c.archived_at ? badge('Arquivado', 'muted') : ''}${c.kind_label !== c.name ? `<span class="hint">${esc(c.kind_label)}</span>` : ''}${S.can.settings ? `<button class="btn ghost sm" data-ed="${c.id}" style="margin-left:auto">${icon('edit')}Editar</button>` : ''}</div>
        <div class="list"><div><span class="t1">Comissão</span><b class="num">${pct(c.commission_bp)}</b></div><div><span class="t1">Tarifa fixa por unidade</span><b class="num">${brl(c.fixed_fee_cents)}</b></div><div><span class="t1">Impostos</span><b class="num">${pct(c.tax_bp)}</b></div><div><span class="t1">Repasse</span><b class="num">${c.payout_days ? `${c.payout_days} dia(s)` : 'na hora'}</b></div></div>
        <div style="margin-top:12px">${integ(c)}</div></section>`).join('')}</div>` : noChannel()}`;
  }

  root.addEventListener('click', async e => {
    const t = e.target.closest('button, tr.click'); if (!t || !root.contains(t)) return;
    if (t.dataset.tab) { st.tab = t.dataset.tab; st.page = 1; st.q = ''; return show(); }
    if (t.id === 'nO' || t.id === 'nO2') return openOrderForm(show);
    if (t.id === 'imp') return openImport(show);
    if (t.id === 'goCh' || t.id === 'nC') return openChannel(null, refresh);
    if (t.id === 'nL' || t.id === 'nL2') return openListing(null, show);
    if (t.dataset.st !== undefined) { st.status = t.dataset.st; st.page = 1; return show(); }
    if (t.dataset.pg) { if (LV && st.tab === 'pedidos') { LV.S.page += Number(t.dataset.pg); return LV.reload(); } st.page += Number(t.dataset.pg); return show(); }
    if (t.dataset.rg) { st.range = t.dataset.rg; return show(); }
    if (t.dataset.vm) return orderMenu(t);
    if (t.dataset.id) return openOrder(t.dataset.id, show);
    if (t.dataset.lid) { try { const l = (await get('/commerce/listings')).rows.find(x => x.id === t.dataset.lid) || (await get('/commerce/listings?archived=1')).rows.find(x => x.id === t.dataset.lid); if (l && S.can.manage) openListing(l, show); } catch (x) { toastError(x); } return; }
    if (t.dataset.ed) return openChannel(S.channels.find(c => c.id === t.dataset.ed), refresh);
    const sl = id => pfOf(id).slug;
    if (t.dataset.ml) { busy(t, true); try { location.href = (await post(`/commerce/channels/${t.dataset.ml}/${sl(t.dataset.ml)}/connect`, {})).url; } catch (x) { toastError(x); busy(t, false); } return; }
    if (t.dataset.sync) { busy(t, true); try { const r = await post(`/commerce/channels/${t.dataset.sync}/${sl(t.dataset.sync)}/sync`, {}); toast(`${r.created} pedido(s) novo(s), ${r.updated} atualizado(s)${r.stock_pushed ? ` · estoque enviado em ${r.stock_pushed} anúncio(s)` : ''}`, { tone: 'success' }); if (r.waiting) toast(`${r.waiting} pedido(s) novo(s) ficam para a próxima sincronização (limite de chamadas da Amazon)`); if (r.stock_errors) toast(`${r.stock_errors} anúncio(s) não aceitaram o estoque: veja o erro no anúncio`, { tone: 'error' }); if (r.warnings) toast(`${r.warnings} pedido(s) com baixa no estoque pendente`, { tone: 'error' }); changed(); } catch (x) { toastError(x); } busy(t, false); return refresh(); }
    if (t.dataset.iml) return openImportListings(S.channels.find(c => c.id === t.dataset.iml), show);
    if (t.dataset.qml) return openQuestions(S.channels.find(c => c.id === t.dataset.qml));
    if (t.dataset.pst) { busy(t, true); try { const r = await post(`/commerce/channels/${t.dataset.pst}/${sl(t.dataset.pst)}/push-stock`, {}); toast(r.pushed ? `Estoque enviado em ${r.pushed} anúncio(s)` : 'O estoque dos anúncios já estava em dia', { tone: 'success' }); if (r.errors) toast(`${r.errors} anúncio(s) recusaram: veja o erro no anúncio`, { tone: 'error' }); } catch (x) { toastError(x); } busy(t, false); return; }
    if (t.dataset.unl) { const pf = pfOf(t.dataset.unl); if (!(await confirmDialog({ title: `Desconectar ${pf.art}?`, message: 'Os pedidos já trazidos continuam aqui. Novos pedidos deixam de chegar até você conectar de novo.', confirm: 'Desconectar', tone: 'danger' }))) return; try { await post(`/commerce/channels/${t.dataset.unl}/${pf.slug}/disconnect`, {}); toast(`${pf.label} desconectado`, { tone: 'success' }); refresh(); } catch (x) { toastError(x); } }
  });
  root.addEventListener('keydown', e => { const tr = e.target.closest('tr.click'); if (tr && e.key === 'Enter') tr.click(); });
  let tm; root.addEventListener('input', e => { if (e.target.id !== 'qq') return; clearTimeout(tm); tm = setTimeout(() => { st.q = e.target.value.trim(); st.page = 1; const pos = e.target.selectionStart; show().then(() => { const i = $('#qq', root); if (i) { i.focus(); i.setSelectionRange(pos, pos); } }); }, 300); });
  root.addEventListener('change', e => { if (e.target.id === 'chs') { st.channel = e.target.value; st.page = 1; show(); } });
  await show();
  if (query.get('novo') === '1' && S.can.manage) openOrderForm(show);
}
