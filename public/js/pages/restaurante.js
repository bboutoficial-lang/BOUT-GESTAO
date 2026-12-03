// BOUT Restaurant: salão (mesas e comandas), cozinha, cardápio, configurações e relatório do dia.
import { get, post, put } from '../api.js';
import { qrSvg } from '../qr.js';
import { bindCep, fmtCep } from '../cep.js';
import { $, $$, esc, icon, empty, errorBox, skeleton, drawer, modal, toast, toastError, busy, opts, badge, fmtDateTime, localToday, confirmDialog } from '../ui.js';

const brl = c => (c === null || c === undefined ? '—' : (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
function parseMoney(v) {
  let s = String(v ?? '').replace(/[R$\s]/g, '').trim(); if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.'); else if ((s.match(/\./g) || []).length > 1) s = s.replace(/\./g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return NaN; const [i, d = ''] = s.split('.'); return Number(i) * 100 + Number((d + '00').slice(0, 2));
}
const moneyVal = c => (c === null || c === undefined ? '' : (c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 }));
const pctVal = bp => (bp / 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 });
const parsePct = v => { const s = String(v ?? '').trim().replace(',', '.'); if (!s) return 0; const n = Number(s); return Number.isFinite(n) && n >= 0 && n <= 30 ? Math.round(n * 100) : NaN; };
const KT = { new: 'warning', preparing: 'accent', ready: 'success', served: 'neutral', canceled: 'neutral' };
const mins = iso => Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 6e4));
const changed = () => window.dispatchEvent(new CustomEvent('bout:data'));
const photoUrl = i => (i.has_photo ? `/api/public/cardapio-foto/${i.id}?v=${encodeURIComponent(i.updated_at)}` : null);
// Reduz a foto no navegador (máx. 900 px, JPEG) antes de enviar
function compress(file) {
  return new Promise((ok, bad) => {
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return bad(new Error('Use uma foto JPG, PNG ou WEBP'));
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => { const k = Math.min(1, 900 / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url); let q = 0.82, d = c.toDataURL('image/jpeg', q); while (d.length > 440000 && q > 0.4) { q -= 0.1; d = c.toDataURL('image/jpeg', q); } ok(d); };
    img.onerror = () => { URL.revokeObjectURL(url); bad(new Error('Não foi possível ler a foto')); };
    img.src = url;
  });
}
let SET = null;
async function setup(force) { if (!SET || force) SET = await get('/restaurant/setup'); return SET; }
const where = o => (o.kind === 'table' ? `Mesa ${o.table || o.table_name || ''}` : `${o.kind_label}${o.customer_name ? ' · ' + o.customer_name : ''}`);

/* ---------- nova comanda ---------- */
export async function openNewOrder(app, preset = {}, onDone) {
  const S = await setup(true);
  const free = (await get('/restaurant/floor')).tables.filter(t => !t.order);
  const m = modal({ title: 'Nova comanda', body: `<form id="nF" class="form-grid" novalidate>
      <label class="field full"><span>Tipo</span><select class="select" name="kind">${opts(Object.entries(S.kinds), preset.kind || (free.length ? 'table' : 'counter'))}</select></label>
      <label class="field" data-k="table"><span>Mesa *</span><select class="select" name="table_id">${opts(free.map(t => [t.id, 'Mesa ' + t.name]), preset.table_id)}</select></label>
      <label class="field" data-k="table"><span>Pessoas</span><input class="input num" name="people" inputmode="numeric"></label>
      <label class="field" data-k="counter delivery"><span>Nome do cliente</span><input class="input" name="customer_name" maxlength="120"></label>
      <label class="field" data-k="counter delivery"><span>Telefone</span><input class="input" name="customer_phone" maxlength="30"></label>
      <label class="field" data-k="delivery"><span>CEP</span><input class="input" name="zip" placeholder="00000-000"></label>
      <label class="field" data-k="delivery"><span>Taxa de entrega (R$)</span><input class="input num" name="fee" inputmode="decimal" value="${moneyVal(S.settings.delivery_fee_cents)}"></label>
      <label class="field full" data-k="delivery"><span>Endereço de entrega *</span><input class="input" name="address" maxlength="300"></label>
      <label class="field full"><span>Observações</span><input class="input" name="notes" maxlength="1000"></label></form>`,
    actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Abrir comanda</button>' });
  const f = $('#nF', m.el), sync = () => $$('[data-k]', m.el).forEach(el => { el.style.display = el.dataset.k.split(' ').includes(f.kind.value) ? '' : 'none'; });
  f.kind.onchange = sync; sync();
  // CEP preenche o endereço e seleciona o "nº" para o atendente digitar o número por cima
  bindCep(f.zip, a => {
    const head = a.street ? a.street + ', ' : '', mark = a.street ? 'nº' : 'Rua e número';
    const rest = [a.district, [a.city, a.state].filter(Boolean).join('/'), 'CEP ' + fmtCep(a.zip)].filter(Boolean);
    f.address.value = `${head}${mark} - ${rest.join(' - ')}`.slice(0, 300);
    f.address.focus(); f.address.setSelectionRange(head.length, head.length + mark.length);
  });
  if (!free.length) f.table_id.innerHTML = '<option value="">Nenhuma mesa livre</option>';
  $('[data-ok]', m.el).onclick = async ev => {
    const fee = parseMoney(f.fee.value); if (Number.isNaN(fee)) return toast('Taxa inválida', { tone: 'error' });
    busy(ev.currentTarget, true);
    try { const r = await post('/restaurant/orders', { kind: f.kind.value, table_id: f.table_id.value || null, people: f.people.value || null, customer_name: f.customer_name.value, customer_phone: f.customer_phone.value, address: f.address.value, delivery_fee_cents: fee, notes: f.notes.value });
      m.close(); changed(); onDone && onDone(); openOrder(app, r.id, onDone); }
    catch (x) { toastError(x); } finally { busy(ev.currentTarget, false); }
  };
}

/* ---------- comanda ---------- */
export async function openOrder(app, id, onDone) {
  let S, o; try { S = await setup(true); o = await get('/restaurant/orders/' + id); } catch (x) { return toastError(x); }
  const open = o.status === 'open', C = S.can;
  const d = drawer({ title: `Comanda nº ${o.number} · ${where(o)}`, body: `<div class="stack">
    ${o.kind === 'delivery' ? `<section class="card"><p><b>${esc(o.customer_name)}</b>${o.customer_phone ? ' · ' + esc(o.customer_phone) : ''}<br>${esc(o.address)}</p>
      ${open ? `<label class="field"><span>Situação da entrega</span><select class="select" id="oDs">${opts(Object.entries(S.delivery_statuses), o.delivery_status)}</select></label>` : `<p class="hint">${esc(o.delivery_label || '')}</p>`}</section>` : ''}
    ${o.status !== 'open' ? `<div class="callout">${o.status === 'closed' ? `Fechada em ${fmtDateTime(o.closed_at)}${o.change_cents ? ` · troco ${brl(o.change_cents)}` : ''}` : `Cancelada: ${esc(o.cancel_reason)}`}</div>` : ''}
    <section class="card"><div class="card-h"><h3>Pedidos</h3>${open && C.order ? `<button class="btn primary sm" id="oAdd">${icon('plus')}Adicionar</button>` : ''}</div>
      <div class="list">${o.items.map(i => `<div><span class="t1" style="white-space:normal"><b>${i.qty}x ${esc(i.name)}</b>${i.source === 'qr' ? ' ' + badge('QR', 'accent') : ''}${i.addons.length ? ` <span class="hint">+ ${i.addons.map(a => esc(a.name)).join(', ')}</span>` : ''}${i.notes ? `<br><span class="hint">${esc(i.notes)}</span>` : ''}${i.cancel_reason ? `<br><span class="hint dn">Cancelado: ${esc(i.cancel_reason)}</span>` : ''}</span>
        ${i.kitchen ? badge(i.status_label, KT[i.kitchen_status]) : ''}<b class="num">${brl(i.line_cents)}</b>
        ${open && C.order && i.kitchen_status === 'ready' ? `<button class="btn secondary sm" data-srv="${i.id}">Servido</button>` : ''}
        ${open && C.close && i.kitchen_status !== 'canceled' ? `<button class="icon-btn" data-cit="${i.id}" aria-label="Cancelar item">${icon('trash')}</button>` : ''}</div>`).join('') || '<p class="hint">Nenhum pedido ainda.</p>'}</div></section>
    <section class="card"><div class="list">
      <div><span class="t1">Subtotal</span><b class="num">${brl(o.subtotal_cents)}</b></div>
      ${o.kind === 'table' ? `<div><span class="t1">Taxa de serviço (${pctVal(o.service_bp)}%)</span>${open && C.close ? '<button class="btn secondary sm" id="oSvc">Alterar</button>' : ''}<b class="num">${brl(o.service_cents)}</b></div>` : ''}
      ${o.delivery_fee_cents ? `<div><span class="t1">Taxa de entrega</span><b class="num">${brl(o.delivery_fee_cents)}</b></div>` : ''}
      <div><span class="t1">Desconto</span>${open && C.close ? '<button class="btn secondary sm" id="oDsc">Alterar</button>' : ''}<b class="num">${o.discount_cents ? '− ' + brl(o.discount_cents) : '—'}</b></div>
      <div><span class="t1"><b>Total</b></span><b class="num" style="font-size:20px">${brl(o.total_cents)}</b></div>
      ${o.payments.length ? o.payments.map(p => `<div><span class="t1 hint">${esc(p.method_label)}</span><span class="num hint">${brl(p.amount_cents)}</span></div>`).join('') : ''}</div></section>
    ${open && o.kind === 'table' && C.order ? `<section class="card"><div class="form-grid"><label class="field"><span>Pessoas</span><input class="input num" id="oPpl" inputmode="numeric" value="${esc(o.people ?? '')}"></label>
      <label class="field"><span>Trocar de mesa</span><select class="select" id="oTbl">${opts([['', '—'], ...S.tables.filter(t => !t.archived_at && t.id !== o.table_id).map(t => [t.id, 'Mesa ' + t.name])], '')}</select></label></div>
      ${o.people && o.total_cents ? `<p class="hint" style="margin-top:6px">Por pessoa: ${brl(Math.ceil(o.total_cents / o.people))}</p>` : ''}</section>` : ''}</div>`,
    footer: `${open && C.close ? `<button class="btn secondary" id="oCan">Cancelar comanda</button>` : ''}<span class="grow"></span><button class="btn secondary" id="oPrt">${icon('file-text')}Comprovante</button>${open && C.close ? `<button class="btn primary" id="oCls">Fechar conta</button>` : '<button class="btn secondary" data-close>Fechar</button>'}` });
  const reopen = () => { d.close(); changed(); onDone && onDone(); openOrder(app, id, onDone); };
  const upd = async b => { try { await put('/restaurant/orders/' + id, b); reopen(); } catch (x) { toastError(x); } };
  const ds = $('#oDs', d.el); if (ds) ds.onchange = () => upd({ delivery_status: ds.value });
  const pp = $('#oPpl', d.el); if (pp) pp.onchange = () => upd({ people: pp.value || null });
  const tb = $('#oTbl', d.el); if (tb) tb.onchange = () => tb.value && upd({ table_id: tb.value });
  $$('[data-srv]', d.el).forEach(b => b.onclick = async () => { try { await post(`/restaurant/order-items/${b.dataset.srv}/status`, { status: 'served' }); reopen(); } catch (x) { toastError(x); } });
  $$('[data-cit]', d.el).forEach(b => b.onclick = () => askReason('Cancelar item', 'Motivo do cancelamento *', async r => { await post(`/restaurant/order-items/${b.dataset.cit}/cancel`, { reason: r }); reopen(); }));
  const sv = $('#oSvc', d.el); if (sv) sv.onclick = () => askValue('Taxa de serviço (%)', pctVal(o.service_bp), parsePct, v => upd({ service_bp: v }));
  const dc = $('#oDsc', d.el); if (dc) dc.onclick = () => askValue('Desconto (R$)', moneyVal(o.discount_cents), v => parseMoney(v) ?? 0, v => upd({ discount_cents: v }));
  const ad = $('#oAdd', d.el); if (ad) ad.onclick = () => addItems(S, id, reopen);
  const cn = $('#oCan', d.el); if (cn) cn.onclick = () => askReason('Cancelar comanda', 'Motivo *', async r => { await post(`/restaurant/orders/${id}/cancel`, { reason: r }); toast('Comanda cancelada'); d.close(); changed(); onDone && onDone(); });
  const cl = $('#oCls', d.el); if (cl) cl.onclick = () => closeOrder(S, o, () => { d.close(); changed(); onDone && onDone(); });
  $('#oPrt', d.el).onclick = () => receipt(o, app);
}
function askReason(title, label, fn) {
  const m = modal({ title, body: `<label class="field"><span>${label}</span><input class="input" id="rsn" maxlength="300"></label>`, actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn primary" data-ok>Confirmar</button>' });
  $('[data-ok]', m.el).onclick = async ev => { busy(ev.currentTarget, true); try { await fn($('#rsn', m.el).value); m.close(); } catch (x) { toastError(x); } finally { busy(ev.currentTarget, false); } };
}
function askValue(title, val, parse, fn) {
  const m = modal({ title, body: `<label class="field"><span>${title}</span><input class="input num" id="val" inputmode="decimal" value="${esc(val)}"></label>`, actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn primary" data-ok>Salvar</button>' });
  $('[data-ok]', m.el).onclick = () => { const v = parse($('#val', m.el).value); if (Number.isNaN(v)) return toast('Valor inválido', { tone: 'error' }); m.close(); fn(v); };
}
function addItems(S, orderId, done) {
  const items = S.items.filter(i => !i.archived_at), addons = S.addons.filter(a => !a.archived_at), cart = [];
  const cats = [...S.categories.filter(c => !c.archived_at), { id: null, name: 'Outros' }];
  const m = modal({ title: 'Adicionar pedidos', size: 'lg', body: `<div class="stack"><input class="input" type="search" id="mq" placeholder="Buscar no cardápio">
      <div id="menu" style="max-height:46vh;overflow:auto"></div><section class="card"><div class="card-h"><h3>Pedido</h3></div><div class="list" id="cart"><p class="hint">Toque nos itens do cardápio.</p></div></section></div>`,
    actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Enviar pedido</button>' });
  const drawMenu = () => {
    const q = $('#mq', m.el).value.trim().toLowerCase(), list = items.filter(i => !q || i.name.toLowerCase().includes(q));
    $('#menu', m.el).innerHTML = list.length ? cats.map(c => { const L = list.filter(i => (i.category_id || null) === c.id || (c.id === null && i.category_id && !S.categories.some(x => x.id === i.category_id && !x.archived_at))); return L.length ? `<p class="hint" style="margin:8px 0 4px"><b>${esc(c.name)}</b></p><div class="grid g3">${L.map(i => `<button class="card" data-it="${i.id}" ${i.available ? '' : 'disabled'} style="text-align:left;cursor:pointer;padding:10px">${photoUrl(i) ? `<img src="${photoUrl(i)}" alt="" loading="lazy" style="width:100%;height:84px;object-fit:cover;border-radius:8px;margin-bottom:6px">` : ''}<b>${esc(i.name)}</b><br><span class="num hint">${i.available ? brl(i.price_cents) : 'Em falta'}</span></button>`).join('')}</div>` : ''; }).join('')
      : empty('utensils', 'Nenhum item', 'Cadastre o cardápio na aba Cardápio.');
    $$('[data-it]', m.el).forEach(b => b.onclick = () => pick(items.find(i => i.id === b.dataset.it)));
  };
  const drawCart = () => {
    $('#cart', m.el).innerHTML = cart.length ? cart.map((c, k) => `<div><span class="t1">${c.qty}x ${esc(c.name)}${c.addon_names.length ? ` <span class="hint">+ ${c.addon_names.map(esc).join(', ')}</span>` : ''}${c.notes ? `<br><span class="hint">${esc(c.notes)}</span>` : ''}</span><b class="num">${brl(c.qty * c.unit)}</b><button class="icon-btn" data-rm="${k}" aria-label="Remover">${icon('trash')}</button></div>`).join('') : '<p class="hint">Toque nos itens do cardápio.</p>';
    $$('[data-rm]', m.el).forEach(b => b.onclick = () => { cart.splice(Number(b.dataset.rm), 1); drawCart(); });
  };
  const pick = it => {
    const p = modal({ title: it.name, body: `<form id="pk" class="form-grid" novalidate><label class="field"><span>Quantidade</span><input class="input num" name="qty" inputmode="numeric" value="1"></label>
      ${addons.length ? `<div class="field full"><span>Adicionais</span>${addons.map(a => `<label class="row" style="gap:6px"><input type="checkbox" value="${a.id}"> ${esc(a.name)} <span class="hint">${a.price_cents ? '+ ' + brl(a.price_cents) : ''}</span></label>`).join('')}</div>` : ''}
      <label class="field full"><span>Observação</span><input class="input" name="notes" maxlength="300" placeholder="Ex.: sem cebola, ponto da carne"></label></form>`,
      actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn primary" data-ok>Incluir</button>' });
    $('[data-ok]', p.el).onclick = () => {
      const f = $('#pk', p.el), qty = Number(f.qty.value); if (!Number.isInteger(qty) || qty < 1 || qty > 999) return toast('Quantidade inválida', { tone: 'error' });
      const ids = $$('input[type=checkbox]:checked', p.el).map(x => x.value), sel = addons.filter(a => ids.includes(a.id));
      cart.push({ item_id: it.id, name: it.name, qty, addon_ids: ids, addon_names: sel.map(a => a.name), notes: f.notes.value, unit: it.price_cents + sel.reduce((s, a) => s + a.price_cents, 0) });
      p.close(); drawCart();
    };
  };
  $('#mq', m.el).oninput = drawMenu; drawMenu();
  $('[data-ok]', m.el).onclick = async ev => {
    if (!cart.length) return toast('Escolha pelo menos um item', { tone: 'error' });
    busy(ev.currentTarget, true);
    try { await post(`/restaurant/orders/${orderId}/items`, { items: cart.map(c => ({ item_id: c.item_id, qty: c.qty, addon_ids: c.addon_ids, notes: c.notes })) }); toast('Pedido enviado'); m.close(); done(); }
    catch (x) { toastError(x); } finally { busy(ev.currentTarget, false); }
  };
}
function closeOrder(S, o, done) {
  const rows = [{ method: 'pix', amount: moneyVal(o.total_cents) }];
  const m = modal({ title: `Fechar conta · ${brl(o.total_cents)}`, body: `<div class="stack"><div id="pays"></div><button class="btn secondary sm" id="addPay" style="justify-self:start">${icon('plus')}Dividir pagamento</button><p id="sum" class="hint"></p>
      ${S.can.finance && S.accounts.length ? `<label class="field"><span>Conta que recebe</span><select class="select" id="acc">${opts(S.accounts.map(a => [a.id, a.name]), '')}</select></label>` : ''}
      <p class="hint">Comprovante não fiscal. Para NFC-e é preciso integração com emissor fiscal (ainda não disponível).</p></div>`,
    actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn primary" data-ok>Confirmar recebimento</button>' });
  const draw = () => {
    $('#pays', m.el).innerHTML = rows.map((r, k) => `<div class="row" style="gap:6px;margin-bottom:6px"><select class="select" data-m="${k}" style="width:auto">${opts(Object.entries(S.methods), r.method)}</select><input class="input num" data-v="${k}" inputmode="decimal" value="${esc(r.amount)}" style="flex:1">${rows.length > 1 ? `<button class="icon-btn" data-x="${k}" aria-label="Remover">${icon('trash')}</button>` : ''}</div>`).join('');
    $$('[data-m]', m.el).forEach(s => s.onchange = () => { rows[s.dataset.m].method = s.value; sum(); });
    $$('[data-v]', m.el).forEach(i => i.oninput = () => { rows[i.dataset.v].amount = i.value; sum(); });
    $$('[data-x]', m.el).forEach(b => b.onclick = () => { rows.splice(Number(b.dataset.x), 1); draw(); });
    sum();
  };
  const sum = () => { const p = rows.reduce((a, r) => a + (parseMoney(r.amount) || 0), 0), dif = p - o.total_cents; $('#sum', m.el).innerHTML = dif >= 0 ? `Pago ${brl(p)}${dif ? ` · <b>troco ${brl(dif)}</b>` : ''}` : `<span class="dn">Faltam ${brl(-dif)}</span>`; };
  $('#addPay', m.el).onclick = () => { const p = rows.reduce((a, r) => a + (parseMoney(r.amount) || 0), 0); rows.push({ method: 'cash', amount: moneyVal(Math.max(0, o.total_cents - p)) }); draw(); };
  draw();
  const send = async (btn, force) => {
    const pays = rows.map(r => ({ method: r.method, amount_cents: parseMoney(r.amount) })); if (pays.some(p => !p.amount_cents || Number.isNaN(p.amount_cents))) return toast('Valor inválido', { tone: 'error' });
    busy(btn, true);
    try { const r = await post(`/restaurant/orders/${o.id}/close`, { payments: pays, force, account_id: $('#acc', m.el) ? $('#acc', m.el).value : null }); toast(r.change_cents ? `Conta fechada · troco ${brl(r.change_cents)}` : 'Conta fechada'); m.close(); done(); }
    catch (x) { if (x.status === 409 && /preparo/.test(x.message) && await confirmDialog({ title: 'Itens em preparo', message: x.message, confirm: 'Fechar assim mesmo' })) return send(btn, true); toastError(x); }
    finally { busy(btn, false); }
  };
  $('[data-ok]', m.el).onclick = ev => send(ev.currentTarget, false);
}
function receipt(o, app) {
  const w = window.open('', '_blank', 'width=380,height=640'); if (!w) return toast('Permita pop-ups para imprimir', { tone: 'error' });
  const company = (app.S.boot.company && app.S.boot.company.name) || '';
  w.document.write(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Comanda ${o.number}</title><style>body{font:13px monospace;margin:16px;color:#000}h1{font-size:15px;margin:0 0 4px}table{width:100%;border-collapse:collapse}td{padding:2px 0;vertical-align:top}td.r{text-align:right;white-space:nowrap}hr{border:0;border-top:1px dashed #000}</style></head><body>
    <h1>${esc(company)}</h1><div>Comanda nº ${o.number} · ${esc(where(o))}</div><div>${new Date().toLocaleString('pt-BR')}</div><hr>
    <table>${o.items.filter(i => i.kitchen_status !== 'canceled').map(i => `<tr><td>${i.qty}x ${esc(i.name)}${i.addons.length ? '<br>&nbsp;+ ' + i.addons.map(a => esc(a.name)).join(', ') : ''}</td><td class="r">${brl(i.line_cents)}</td></tr>`).join('')}</table><hr>
    <table><tr><td>Subtotal</td><td class="r">${brl(o.subtotal_cents)}</td></tr>${o.service_cents ? `<tr><td>Serviço (${pctVal(o.service_bp)}%)</td><td class="r">${brl(o.service_cents)}</td></tr>` : ''}${o.delivery_fee_cents ? `<tr><td>Entrega</td><td class="r">${brl(o.delivery_fee_cents)}</td></tr>` : ''}${o.discount_cents ? `<tr><td>Desconto</td><td class="r">− ${brl(o.discount_cents)}</td></tr>` : ''}
    <tr><td><b>TOTAL</b></td><td class="r"><b>${brl(o.total_cents)}</b></td></tr>${o.people && o.status === 'open' ? `<tr><td>Por pessoa (${o.people})</td><td class="r">${brl(Math.ceil(o.total_cents / o.people))}</td></tr>` : ''}
    ${o.payments.map(p => `<tr><td>${esc(p.method_label)}</td><td class="r">${brl(p.amount_cents)}</td></tr>`).join('')}${o.change_cents ? `<tr><td>Troco</td><td class="r">${brl(o.change_cents)}</td></tr>` : ''}</table><hr>
    <div style="text-align:center">DOCUMENTO SEM VALOR FISCAL</div><script>window.onload=()=>window.print()<\/script></body></html>`);
  w.document.close();
}

function printQr(S) {
  const w = window.open('', '_blank'); if (!w) return toast('Permita pop-ups para imprimir', { tone: 'error' });
  const card = (title, url, sub) => `<div class="c"><h2>${esc(title)}</h2>${qrSvg(url, 220)}<p>${esc(sub)}</p></div>`;
  const tables = S.tables.filter(t => !t.archived_at && t.qr_token);
  w.document.write(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>QR Codes do cardápio</title><style>body{font:14px system-ui,sans-serif;margin:16px;color:#000}main{display:grid;grid-template-columns:repeat(3,1fr);gap:14px}.c{border:1px dashed #999;border-radius:12px;padding:14px;text-align:center;break-inside:avoid}h2{margin:0 0 8px;font-size:20px}p{margin:8px 0 0;font-size:13px}@media print{.np{display:none}}</style></head><body>
    <p class="np">Recorte e coloque cada QR na mesa correspondente. <button onclick="print()">Imprimir</button></p>
    <main>${card('Cardápio', S.menu_url, 'Aponte a câmera do celular')}${tables.map(t => card('Mesa ' + t.name, S.menu_base + t.qr_token, S.settings.qr_orders ? 'Veja o cardápio, peça e chame o garçom' : 'Veja o cardápio e chame o garçom')).join('')}</main></body></html>`);
  w.document.close();
}

/* ---------- página ---------- */
export default async function render({ root, query, app, route }) {
  let S; try { S = await setup(true); } catch (e) { root.innerHTML = errorBox(e, false); return; }
  const TABS = [['salao', 'Salão', 'grid'], ['cozinha', 'Cozinha', 'clock'], ['cardapio', 'Cardápio e mesas', 'utensils'], ...(S.can.close ? [['caixa', 'Fechamentos', 'dollar-sign']] : [])];
  const st = { tab: TABS.some(t => t[0] === query.get('aba')) ? query.get('aba') : 'salao', date: localToday() };
  let timer = null;
  root.innerHTML = `<div class="ph"><div><h2>${esc(app.label(route))}</h2><p>Mesas, comandas, cozinha, delivery próprio e fechamento de conta.</p></div>
    <div class="actions">${S.can.order ? `<button class="btn primary" id="nO">${icon('plus')}Nova comanda</button>` : ''}</div></div>
    <div class="seg fin-tabs" style="margin-bottom:18px">${TABS.map(([k, t, ic]) => `<button data-tab="${k}">${icon(ic)}${t}</button>`).join('')}</div><div id="rsB">${skeleton(6)}</div>`;
  const box = $('#rsB', root);
  async function show() {
    clearInterval(timer); timer = null;
    $$('[data-tab]', root).forEach(b => b.classList.toggle('on', b.dataset.tab === st.tab));
    history.replaceState(null, '', `#/${route.path}?aba=${st.tab}`);
    try { S = await setup(true); await ({ salao, cozinha, cardapio, caixa })[st.tab](); } catch (e) { box.innerHTML = errorBox(e); const r = $('[data-retry]', box); if (r) r.onclick = show; }
  }
  const live = fn => { timer = setInterval(() => { if (!document.body.contains(box)) { clearInterval(timer); return; } fn().catch(() => {}); }, 15000); };
  async function salao() {
    const r = await get('/restaurant/floor'), others = r.orders.filter(o => o.kind !== 'table');
    box.innerHTML = `${r.tables.length ? `<div class="grid g4">${r.tables.map(t => `<button class="card" data-t="${t.id}" style="text-align:left;cursor:pointer;display:grid;gap:4px;${t.order ? 'box-shadow:inset 0 0 0 2px var(--primary)' : ''}">
        <div class="row" style="justify-content:space-between"><b>Mesa ${esc(t.name)}</b>${t.call_at ? badge('Chamando', 'destructive') : t.order ? badge('Ocupada', 'accent') : badge('Livre', 'neutral')}</div>
        ${t.order && t.order.qr_new ? `<span>${badge(`${t.order.qr_new} pedido(s) pelo QR`, 'warning')}</span>` : ''}${t.call_at && S.can.order ? `<span class="btn secondary sm" data-ans="${t.id}" role="button">Atendido</span>` : ''}
        ${t.order ? `<span class="num">${brl(t.order.total_cents)}</span><span class="hint">nº ${t.order.number} · ${mins(t.order.opened_at)} min${t.order.ready ? ` · <b>${t.order.ready} pronto(s)</b>` : ''}${t.order.pending ? ` · ${t.order.pending} na cozinha` : ''}</span>` : `<span class="hint">${t.seats ? t.seats + ' lugares' : '&nbsp;'}</span>`}</button>`).join('')}</div>`
        : empty('grid', 'Nenhuma mesa cadastrada', 'Cadastre as mesas na aba "Cardápio e mesas". Balcão e delivery funcionam sem mesa.')}
      <section class="card" style="margin-top:16px"><div class="card-h"><h3>Balcão e delivery</h3></div>
        <div class="list">${others.map(o => `<a href="javascript:void 0" data-o="${o.id}"><span class="t1">nº ${o.number} · ${esc(o.kind_label)}${o.customer_name ? ' · ' + esc(o.customer_name) : ''}${o.ready ? ` · <b>${o.ready} pronto(s)</b>` : ''}</span>${o.delivery_label ? badge(o.delivery_label, o.delivery_status === 'out' ? 'accent' : 'neutral') : ''}<b class="num">${brl(o.total_cents)}</b></a>`).join('') || '<p class="hint">Nenhuma comanda de balcão ou delivery aberta.</p>'}</div></section>`;
    $$('[data-ans]', box).forEach(b => b.onclick = async e => { e.stopPropagation(); try { await post(`/restaurant/tables/${b.dataset.ans}/answer-call`); salao(); } catch (x) { toastError(x); } });
    $$('[data-t]', box).forEach(b => b.onclick = () => { const t = r.tables.find(x => x.id === b.dataset.t); if (t.order) openOrder(app, t.order.id, salao); else if (S.can.order) openNewOrder(app, { kind: 'table', table_id: t.id }, salao); });
    $$('[data-o]', box).forEach(a => a.onclick = () => openOrder(app, a.dataset.o, salao));
    if (!timer) live(salao);
  }
  async function cozinha() {
    const r = await get('/restaurant/kitchen'), cols = [['new', 'Novos'], ['preparing', 'Preparando'], ['ready', 'Prontos']];
    box.innerHTML = `<div class="toolbar"><span class="hint">Atualiza sozinho a cada 15 segundos.</span></div>${r.rows.length ? `<div class="crm-board">${cols.map(([k, t]) => `<div class="crm-col"><header><b>${t}</b><span class="hint">${r.rows.filter(i => i.kitchen_status === k).length}</span></header>
      ${r.rows.filter(i => i.kitchen_status === k).map(i => `<div class="crm-card" style="cursor:default"><div class="row" style="justify-content:space-between;gap:6px"><b>${i.qty}x ${esc(i.name)}</b><span class="hint ${mins(i.created_at) >= 20 && k !== 'ready' ? 'dn' : ''}">${mins(i.created_at)} min</span></div>
        <span class="hint">${esc(i.where)} · nº ${i.number}${i.source === 'qr' ? ' · pedido pelo QR' : ''}</span>${i.addons.length ? `<span class="hint">+ ${i.addons.map(a => esc(a.name)).join(', ')}</span>` : ''}${i.notes ? `<b class="dn" style="font-size:13px">${esc(i.notes)}</b>` : ''}
        ${S.can.kitchen && k !== 'ready' ? `<div class="row" style="gap:4px;margin-top:6px">${k === 'new' ? `<button class="btn secondary sm" data-ks="${i.id}" data-to="preparing">Preparar</button>` : ''}<button class="btn primary sm" data-ks="${i.id}" data-to="ready">Pronto</button></div>` : ''}</div>`).join('')}</div>`).join('')}</div>`
      : empty('clock', 'Nenhum pedido na cozinha', 'Os pedidos lançados nas comandas aparecem aqui.')}`;
    $$('[data-ks]', box).forEach(b => b.onclick = async () => { try { await post(`/restaurant/order-items/${b.dataset.ks}/status`, { status: b.dataset.to }); cozinha(); } catch (x) { toastError(x); } });
    if (!timer) live(cozinha);
  }
  async function cardapio() {
    const E = S.can.settings, cat = id => (S.categories.find(c => c.id === id) || {}).name || 'Sem categoria';
    box.innerHTML = `<div class="grid g3" style="align-items:start">
      <section class="card" style="grid-column:span 2"><div class="card-h"><h3>Itens do cardápio</h3>${E ? `<button class="btn primary sm" id="nI">${icon('plus')}Novo item</button>` : ''}</div>
        ${S.items.length ? `<div class="list">${S.items.map(i => `<div${E ? ` class="click" data-i="${i.id}" style="cursor:pointer"` : ''}>${photoUrl(i) ? `<img src="${photoUrl(i)}" alt="" loading="lazy" style="width:44px;height:44px;object-fit:cover;border-radius:8px;flex:none">` : ''}<span class="t1">${esc(i.name)} <span class="hint">· ${esc(cat(i.category_id))}${i.kitchen ? '' : ' · sai direto'}</span></span>${i.archived_at ? badge('Arquivado', 'neutral') : i.available ? '' : badge('Em falta', 'warning')}<b class="num">${brl(i.price_cents)}</b></div>`).join('')}</div>` : '<p class="hint">Nenhum item.</p>'}</section>
      <div class="stack">
        <section class="card"><div class="card-h"><h3>Categorias</h3>${E ? `<button class="btn secondary sm" id="nC">${icon('plus')}</button>` : ''}</div><div class="list">${S.categories.map(c => `<div${E ? ` data-c="${c.id}" style="cursor:pointer"` : ''}><span class="t1">${esc(c.name)}</span>${c.archived_at ? badge('Arquivada', 'neutral') : ''}</div>`).join('') || '<p class="hint">Nenhuma.</p>'}</div></section>
        <section class="card"><div class="card-h"><h3>Adicionais</h3>${E ? `<button class="btn secondary sm" id="nA">${icon('plus')}</button>` : ''}</div><div class="list">${S.addons.map(a => `<div${E ? ` data-a="${a.id}" style="cursor:pointer"` : ''}><span class="t1">${esc(a.name)}</span>${a.archived_at ? badge('Arquivado', 'neutral') : ''}<span class="num hint">${brl(a.price_cents)}</span></div>`).join('') || '<p class="hint">Nenhum.</p>'}</div></section>
        <section class="card"><div class="card-h"><h3>Mesas</h3>${E ? `<button class="btn secondary sm" id="nT">${icon('plus')}</button>` : ''}</div><div class="list">${S.tables.map(t => `<div${E ? ` data-tb="${t.id}" style="cursor:pointer"` : ''}><span class="t1">Mesa ${esc(t.name)}</span>${t.archived_at ? badge('Arquivada', 'neutral') : ''}<span class="hint">${t.seats ? t.seats + ' lugares' : ''}</span></div>`).join('') || '<p class="hint">Nenhuma.</p>'}</div>${E && S.tables.length ? '<p class="hint" style="margin-top:6px">Abra a mesa para trocar o QR Code (se um QR for copiado ou perdido).</p>' : ''}</section>
        <section class="card"><div class="card-h"><h3>Cardápio digital (QR)</h3></div>
          <p class="hint">O cliente abre o cardápio com fotos pelo QR Code. Na mesa, pode chamar o garçom, ver a conta e, se ativado, pedir pelo celular.</p>
          <p style="margin:8px 0">Pedidos pelo QR da mesa: <b>${S.settings.qr_orders ? 'ativados' : 'desativados'}</b></p>
          <div class="row" style="gap:6px;flex-wrap:wrap"><a class="btn secondary sm" href="${esc(S.menu_url)}" target="_blank" rel="noopener">Abrir cardápio</a><button class="btn primary sm" id="qrP">${icon('file-text')}Imprimir QR Codes</button>${E ? `<button class="btn secondary sm" id="qrO">${S.settings.qr_orders ? 'Desativar pedidos' : 'Ativar pedidos'}</button>` : ''}</div></section>
        <section class="card"><div class="card-h"><h3>Taxas</h3>${E ? '<button class="btn secondary sm" id="eS">Alterar</button>' : ''}</div><p>Serviço nas mesas: <b>${pctVal(S.settings.service_bp)}%</b><br>Entrega padrão: <b>${brl(S.settings.delivery_fee_cents)}</b></p></section>
      </div></div>`;
    $('#qrP', box).onclick = () => printQr(S);
    if (!E) return;
    $('#qrO', box).onclick = async () => {
      if (!S.settings.qr_orders && !await confirmDialog({ title: 'Receber pedidos pelo QR', message: 'Os clientes poderão mandar pedidos direto para a comanda da mesa e para a cozinha. Os preços seguem o cardápio e o pagamento continua com a equipe.', confirm: 'Ativar' })) return;
      try { await put('/restaurant/settings', { qr_orders: !S.settings.qr_orders }); show(); } catch (x) { toastError(x); }
    };
    const form = (title, path, row, fields, read, init) => {
      const m = modal({ title, body: `<form id="cf" class="form-grid" novalidate>${fields(row || {})}</form>`, actions: `${row ? `<button class="btn secondary" data-arc>${row.archived_at ? 'Restaurar' : 'Arquivar'}</button><span class="grow"></span>` : ''}<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Salvar</button>` });
      $('[data-ok]', m.el).onclick = async ev => { const b = read($('#cf', m.el)); if (!b) return; busy(ev.currentTarget, true); try { if (row) await put(`/restaurant/${path}/${row.id}`, b); else await post(`/restaurant/${path}`, b); toast('Salvo'); m.close(); show(); } catch (x) { toastError(x); } finally { busy(ev.currentTarget, false); } };
      const a = $('[data-arc]', m.el); if (a) a.onclick = async () => { try { await put(`/restaurant/${path}/${row.id}`, { archive: !row.archived_at }); m.close(); show(); } catch (x) { toastError(x); } };
      if (init) init($('#cf', m.el), m);
    };
    const money = (f, n) => { const v = parseMoney(f[n].value); if (Number.isNaN(v)) { toast('Valor inválido', { tone: 'error' }); return undefined; } return v; };
    const item = r => form(r ? r.name : 'Novo item', 'items', r, i => `<label class="field full"><span>Nome *</span><input class="input" name="name" maxlength="120" value="${esc(i.name)}"></label>
      <label class="field"><span>Categoria</span><select class="select" name="category_id">${opts([['', '—'], ...S.categories.filter(c => !c.archived_at || c.id === i.category_id).map(c => [c.id, c.name])], i.category_id)}</select></label>
      <label class="field"><span>Preço (R$) *</span><input class="input num" name="price" inputmode="decimal" value="${esc(moneyVal(i.price_cents))}"></label>
      <label class="field"><span>Vai para a cozinha</span><select class="select" name="kitchen">${opts([['1', 'Sim'], ['0', 'Não (sai direto, ex.: bebidas)']], i.kitchen === 0 ? '0' : '1')}</select></label>
      <label class="field"><span>Disponível</span><select class="select" name="available">${opts([['1', 'Sim'], ['0', 'Em falta']], i.available === 0 ? '0' : '1')}</select></label>
      <label class="field full"><span>Descrição</span><input class="input" name="description" maxlength="500" value="${esc(i.description)}"></label>
      <div class="field full"><span>Foto do prato</span><div class="row" style="gap:10px;align-items:center"><img data-ph src="${photoUrl(i) || ''}" alt="" style="width:88px;height:88px;object-fit:cover;border-radius:10px;${photoUrl(i) ? '' : 'display:none'}">
        <label class="btn secondary sm">${icon('upload')}Escolher foto<input type="file" accept="image/png,image/jpeg,image/webp" data-file hidden></label>${photoUrl(i) ? '<button type="button" class="btn secondary sm" data-rmph>Remover</button>' : ''}</div></div>`,
      f => { const p = money(f, 'price'); if (p === undefined) return null; const b = { name: f.name.value, category_id: f.category_id.value || null, price_cents: p, kitchen: f.kitchen.value, available: f.available.value, description: f.description.value }; if (f.dataset.photo !== undefined) b.photo = f.dataset.photo || null; return b; },
      f => {
        const img = $('[data-ph]', f);
        $('[data-file]', f).onchange = async e => { const file = e.target.files[0]; if (!file) return; try { const d = await compress(file); f.dataset.photo = d; img.src = d; img.style.display = ''; } catch (x) { toastError(x); } };
        const rm = $('[data-rmph]', f); if (rm) rm.onclick = () => { f.dataset.photo = ''; img.style.display = 'none'; rm.remove(); };
      });
    $('#nI', box).onclick = () => item(null); $$('[data-i]', box).forEach(el => el.onclick = () => item(S.items.find(x => x.id === el.dataset.i)));
    const catF = r => form(r ? r.name : 'Nova categoria', 'categories', r, c => `<label class="field"><span>Nome *</span><input class="input" name="name" maxlength="80" value="${esc(c.name)}"></label><label class="field"><span>Ordem</span><input class="input num" name="sort" inputmode="numeric" value="${esc(c.sort ?? 0)}"></label>`, f => ({ name: f.name.value, sort: f.sort.value || 0 }));
    $('#nC', box).onclick = () => catF(null); $$('[data-c]', box).forEach(el => el.onclick = () => catF(S.categories.find(x => x.id === el.dataset.c)));
    const adF = r => form(r ? r.name : 'Novo adicional', 'addons', r, a => `<label class="field"><span>Nome *</span><input class="input" name="name" maxlength="80" value="${esc(a.name)}"></label><label class="field"><span>Preço (R$)</span><input class="input num" name="price" inputmode="decimal" value="${esc(moneyVal(a.price_cents))}"></label>`, f => { const p = money(f, 'price'); if (p === undefined) return null; return { name: f.name.value, price_cents: p || 0 }; });
    $('#nA', box).onclick = () => adF(null); $$('[data-a]', box).forEach(el => el.onclick = () => adF(S.addons.find(x => x.id === el.dataset.a)));
    const tbF = r => form(r ? 'Mesa ' + r.name : 'Nova mesa', 'tables', r, t => `<label class="field"><span>Número ou nome *</span><input class="input" name="name" maxlength="40" value="${esc(t.name)}"></label><label class="field"><span>Lugares</span><input class="input num" name="seats" inputmode="numeric" value="${esc(t.seats ?? '')}"></label>
      ${t.qr_token ? `<div class="field full"><span>QR Code da mesa</span><div class="row" style="gap:10px;align-items:center"><div style="width:110px">${qrSvg(S.menu_base + t.qr_token, 110)}</div><button type="button" class="btn secondary sm" data-qrr>Gerar novo QR</button></div><span class="hint">O QR antigo deixa de funcionar; imprima de novo.</span></div>` : ''}`,
      f => ({ name: f.name.value, seats: f.seats.value || null }),
      (f, m) => { const b = $('[data-qrr]', f); if (b) b.onclick = async () => { if (!await confirmDialog({ title: 'Gerar novo QR', message: 'O QR Code impresso desta mesa vai parar de funcionar.', confirm: 'Gerar novo' })) return; try { await post(`/restaurant/tables/${r.id}/qr-reset`); toast('Novo QR gerado'); m.close(); show(); } catch (x) { toastError(x); } }; });
    $('#nT', box).onclick = () => tbF(null); $$('[data-tb]', box).forEach(el => el.onclick = () => tbF(S.tables.find(x => x.id === el.dataset.tb)));
    $('#eS', box).onclick = () => {
      const m = modal({ title: 'Taxas', body: `<form id="tx" class="form-grid" novalidate><label class="field"><span>Taxa de serviço nas mesas (%)</span><input class="input num" name="svc" inputmode="decimal" value="${pctVal(S.settings.service_bp)}"></label><label class="field"><span>Taxa de entrega padrão (R$)</span><input class="input num" name="fee" inputmode="decimal" value="${moneyVal(S.settings.delivery_fee_cents)}"></label></form>`, actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Salvar</button>' });
      $('[data-ok]', m.el).onclick = async () => { const f = $('#tx', m.el), s = parsePct(f.svc.value), fee = parseMoney(f.fee.value); if (Number.isNaN(s) || Number.isNaN(fee)) return toast('Valor inválido (serviço até 30%)', { tone: 'error' }); try { await put('/restaurant/settings', { service_bp: s, delivery_fee_cents: fee || 0 }); m.close(); show(); } catch (x) { toastError(x); } };
    };
  }
  async function caixa() {
    const r = await get(`/restaurant/history?from=${st.date}&to=${st.date}`);
    box.innerHTML = `<div class="toolbar"><input class="input" type="date" id="hd" value="${st.date}" style="width:auto"></div>
      <div class="grid g4" style="margin-bottom:14px">${[['Faturamento', brl(r.total_cents)], ['Comandas', r.orders], ['Ticket médio', brl(r.ticket_cents)], ['Por forma', r.by_method.map(m => `${esc(m.label)} ${brl(m.v)}`).join('<br>') || '—']].map(([l, v]) => `<div class="card kpi"><div class="l">${l}</div><div class="v num" style="font-size:${String(v).length > 18 ? 13 : 22}px">${v}</div></div>`).join('')}</div>
      ${r.top_items.length ? `<section class="card" style="margin-bottom:14px"><div class="card-h"><h3>Mais vendidos</h3></div><div class="list">${r.top_items.map(i => `<div><span class="t1">${esc(i.name)}</span><span class="hint">${i.qty} un.</span><b class="num">${brl(i.v)}</b></div>`).join('')}</div></section>` : ''}
      <section class="card"><div class="card-h"><h3>Comandas encerradas</h3></div><div class="list">${r.rows.map(o => `<a href="javascript:void 0" data-o="${o.id}"><span class="t1">nº ${o.number} · ${o.kind === 'table' ? 'Mesa ' + esc(o.table_name) : esc(o.kind_label)}${o.customer_name ? ' · ' + esc(o.customer_name) : ''}${o.cancel_reason ? ` <span class="hint">· ${esc(o.cancel_reason)}</span>` : ''}</span><span class="hint">${fmtDateTime(o.closed_at)}</span>${o.status === 'closed' ? `<b class="num">${brl(o.total_cents)}</b>` : badge('Cancelada', 'neutral')}</a>`).join('') || '<p class="hint">Nenhuma comanda encerrada nesta data.</p>'}</div></section>`;
    $('#hd', box).onchange = e => { if (e.target.value) { st.date = e.target.value; caixa(); } };
    $$('[data-o]', box).forEach(a => a.onclick = () => openOrder(app, a.dataset.o, caixa));
  }
  $$('[data-tab]', root).forEach(b => b.onclick = () => { st.tab = b.dataset.tab; show(); });
  const nO = $('#nO', root); if (nO) nO.onclick = () => openNewOrder(app, {}, show);
  if (query.get('nova') === '1' && S.can.order) openNewOrder(app, {}, show);
  show();
  return () => clearInterval(timer);
}
