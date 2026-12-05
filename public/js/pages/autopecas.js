// Perfil Comerciante de autopeças (abas do Estoque): Hoje, Balcão e Aplicações. Código equivalente, aplicação
// confirmada e saldo são três verificações separadas; a peça só é reservada depois de localizada na prateleira.
import { get, post, put } from '../api.js';
import { $, $$, esc, icon, errorBox, skeleton, drawer, modal, toast, toastError, busy, opts, badge, fmtDateFull, fmtDateTime, localToday, confirmDialog } from '../ui.js';

const brl = c => (c === null || c === undefined ? '—' : (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
const fq = (q, u = '') => `${(q / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 3 })}${u ? ' ' + u : ''}`;
const toQ = v => { let s = String(v ?? '').trim().replace(/\s/g, ''); if (!s) return null; if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.'); if (!/^\d+(\.\d{1,3})?$/.test(s)) return NaN; const [i, d = ''] = s.split('.'); return Number(i) * 1000 + Number((d + '000').slice(0, 3)); };
const newRef = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2, 12));
const changed = () => window.dispatchEvent(new CustomEvent('bout:data'));
const RT = { draft: 'neutral', pending: 'warning', done: 'success', canceled: 'muted' }, LT = { reserved: 'warning', missing: 'destructive', delivered: 'success', released: 'muted' };
let PS = null;
export async function partsSetup(force) { if (!PS || force) PS = await get('/parts/setup'); return PS; }
const years = a => (a.year_from === a.year_to ? a.year_from : `${a.year_from}–${a.year_to}`);
const appLine = a => `${esc(a.make)} ${esc(a.model)} ${years(a)}${a.engine ? ' · motor ' + esc(a.engine) : ''}${a.position ? ' · ' + esc(a.position) : ''}${a.qty_m !== 1000 ? ' · ' + fq(a.qty_m) + ' por veículo' : ''}`;
function readData(file) { return new Promise((res, rej) => { const r = new FileReader(); r.onerror = () => rej(new Error('Não foi possível ler o arquivo')); r.onload = () => res(String(r.result)); r.readAsDataURL(file); }); }
async function openFile(id, btn) {
  busy(btn, true);
  try { const f = await get('/parts/files/' + id); const bin = Uint8Array.from(atob(f.data), c => c.charCodeAt(0)); window.open(URL.createObjectURL(new Blob([bin], { type: f.mime })), '_blank', 'noopener'); }
  catch (x) { toastError(x); } finally { busy(btn, false); }
}

/* ---------- Painel Hoje ---------- */
export async function hoje(box, X) {
  const [S, r] = await Promise.all([partsSetup(true), get('/parts/today')]), I = r.indicator;
  const sec = (t, n, body) => `<section class="card"><div class="card-h"><h3>${t}</h3><span class="hint">${n}</span></div>${body}</section>`;
  box.innerHTML = `<div class="grid g4" style="margin-bottom:16px">
      <button class="card kpi" id="apI" style="text-align:left;cursor:pointer"><div class="l">${icon('bar-chart')}Linhas atendidas de imediato (mês)</div><div class="v num">${I.pct === null ? '<span class="nb">sem base no período</span>' : I.pct.toLocaleString('pt-BR') + '%'}</div></button>
      ${[['Reservas abertas', r.reservations.length, 'clock', 'balcao'], ['Reposições', r.replenish.length + r.missing.length, 'package', 'rep'], ['Divergências com canais', r.divergences.length, 'alert-triangle', 'div']].map(([l, v, ic, k]) => `<button class="card kpi" data-go="${k}" style="text-align:left;cursor:pointer"><div class="l">${icon(ic)}${l}</div><div class="v num ${k === 'div' && v ? 'dn' : ''}">${v}</div></button>`).join('')}</div>
    <div class="stack">
      <section class="card"><div class="card-h"><h3>Busca por veículo</h3></div>
        <form id="vhF" class="form-grid" novalidate><label class="field"><span>Marca</span><input class="input" name="make" maxlength="60" placeholder="Ex.: Fiat"></label><label class="field"><span>Modelo</span><input class="input" name="model" maxlength="80" placeholder="Ex.: Uno"></label>
          <label class="field"><span>Ano</span><input class="input num" name="year" inputmode="numeric" maxlength="4"></label><label class="field"><span>Motor</span><input class="input" name="engine" maxlength="40" placeholder="Ex.: 1.0 8V"></label>
          <div class="full"><button class="btn primary sm" type="submit">${icon('search')}Buscar peças que servem</button></div></form></section>
      ${sec('Reservas abertas', r.reservations.length, r.reservations.length ? r.reservations.map(q => `<div class="hc-rec click" data-req="${q.id}" tabindex="0" style="cursor:pointer"><div class="row" style="flex-wrap:wrap;gap:8px;align-items:center"><b>Pedido nº ${q.number}</b>${badge(q.status_label, RT[q.status])}${q.missing ? badge(`${q.missing} em falta`, 'destructive') : ''}</div><div class="hint">${esc(q.requester)}${q.vehicle ? ' · ' + esc(q.vehicle) : ''} · ${q.reserved} reservada(s) · ${fmtDateTime(q.created_at)}</div></div>`).join('') : '<p class="hint">Nenhuma reserva aberta.</p>')}
      <div id="apDiv">${sec('Divergências com canais', r.divergences.length, r.divergences.length ? r.divergences.map(d => divHtml(d)).join('') : '<p class="hint">Saldo dos canais conferido com o balcão.</p>')}</div>
      ${r.adjustments.length ? sec('Ajustes de saldo aguardando o gestor', r.adjustments.length, r.adjustments.map(a => `<div class="hc-rec"><div class="row" style="flex-wrap:wrap;gap:8px;align-items:center"><b>${esc(a.sku)}</b><span>${esc(a.name)}</span></div><div class="hint">Sistema ${fq(a.system_m)} → contado ${fq(a.counted_m)} · ${esc(a.reason)} · ${fmtDateTime(a.requested_at)}</div>
        ${S.can.approve ? `<div class="row" style="gap:8px;margin-top:6px"><button class="btn primary sm" data-adj="${a.id}" data-ok="1">Aprovar ajuste</button><button class="btn secondary sm" data-adj="${a.id}">Recusar</button></div>` : ''}</div>`).join('')) : ''}
      <div id="apRep">${sec('Reposição', r.replenish.length + r.missing.length, (r.replenish.length || r.missing.length ? [...r.replenish.map(p => `<div class="hc-rec click" data-part="${p.id}" tabindex="0" style="cursor:pointer"><div class="row" style="flex-wrap:wrap;gap:8px;align-items:center"><b>${esc(p.sku)}</b><span>${esc(p.name)}</span>${badge('Abaixo do mínimo', 'warning')}</div><div class="hint">Disponível ${fq(p.available_m, p.unit)} · mínimo ${fq(p.min_qty_m)}${p.incoming_m ? ' · a receber ' + fq(p.incoming_m) : ''}</div></div>`),
        ...r.missing.map(p => `<div class="hc-rec click" data-part="${p.id}" tabindex="0" style="cursor:pointer"><div class="row" style="flex-wrap:wrap;gap:8px;align-items:center"><b>${esc(p.sku)}</b><span>${esc(p.name)}</span>${badge('Pedida em falta', 'destructive')}</div><div class="hint">${p.times} pedido(s) sem saldo nos últimos 30 dias · ${fq(p.qty_m, p.unit)}</div></div>`)].join('')
        + (S.can.purchase ? `<div style="margin-top:10px"><button class="btn secondary sm" data-go="compras">${icon('shopping-bag')}Abrir pedido de compra</button></div>` : '') : '<p class="hint">Nada para repor agora.</p>'))}</div>
    </div>`;
  $('#vhF', box).onsubmit = e => { e.preventDefault(); const f = e.target; X.go('aplicacoes', { make: f.make.value.trim(), model: f.model.value.trim(), year: f.year.value.trim(), engine: f.engine.value.trim() }); };
  $$('[data-go]', box).forEach(b => b.onclick = () => { const k = b.dataset.go; if (k === 'balcao' || k === 'compras') X.go(k); else $(k === 'div' ? '#apDiv' : '#apRep', box).scrollIntoView({ behavior: 'smooth', block: 'start' }); });
  $$('[data-req]', box).forEach(el => { const go = () => openRequest(el.dataset.req, X); el.onclick = go; el.onkeydown = e => { if (e.key === 'Enter') go(); }; });
  $$('[data-part]', box).forEach(el => { const go = () => openPart(el.dataset.part, X); el.onclick = go; el.onkeydown = e => { if (e.key === 'Enter') go(); }; });
  $$('[data-adj]', box).forEach(b => b.onclick = () => decideAdj(b.dataset.adj, !!b.dataset.ok, b, X));
  $('#apI', box).onclick = () => indicatorModal(S);
}
const divHtml = d => `<div class="hc-rec click" data-part="${d.product_id}" tabindex="0" style="cursor:pointer"><div class="row" style="flex-wrap:wrap;gap:8px;align-items:center"><b>${esc(d.sku)}</b><span>${esc(d.name)}</span>${badge(d.channel, 'accent')}${badge(`${d.diff_m > 0 ? '+' : ''}${fq(d.diff_m)} no canal`, d.diff_m > 0 ? 'destructive' : 'warning')}</div>
  <div class="hint">Canal ${fq(d.channel_m)} × balcão ${fq(d.available_m)} disponível${d.reserved_m ? ` (${fq(d.reserved_m)} reservada)` : ''} · ${esc(d.source_label)} · ${fmtDateTime(d.informed_at)}</div><p style="margin:6px 0 0">${icon('info')} ${esc(d.fix)}</p></div>`;
async function decideAdj(id, ok, btn, X) {
  let note = null;
  if (!ok) { note = await new Promise(res => { let v = null; const m = modal({ title: 'Recusar ajuste', size: 'sm', body: '<label class="field"><span>Motivo</span><input class="input" id="rjN" maxlength="300"></label>', actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn primary" data-ok>Recusar</button>' });
    $('[data-ok]', m.el).onclick = () => { v = $('#rjN', m.el).value.trim(); if (!v) return toast('Conte o motivo', { tone: 'error' }); m.close(); }; m.el.addEventListener('close', () => res(v)); }); if (!note) return; }
  busy(btn, true); try { await post(`/parts/adjustments/${id}/decide`, { approve: ok, note }); toast(ok ? 'Ajuste aprovado: saldo corrigido' : 'Ajuste recusado'); changed(); X.refresh(); } catch (x) { toastError(x); } finally { if (btn.isConnected) busy(btn, false); }
}
function indicatorModal(S) {
  const t = localToday(); let from = t.slice(0, 8) + '01', to = t, unit = '';
  const m = modal({ title: 'Linhas atendidas de imediato ÷ solicitadas', body: `<div class="toolbar"><label class="field"><span>De</span><input class="input" type="date" id="iF" value="${from}"></label><label class="field"><span>Até</span><input class="input" type="date" id="iT" value="${to}"></label>
      ${S.units.length > 1 ? `<label class="field"><span>Unidade</span><select class="select" id="iU">${opts([['', 'Todas'], ...S.units.map(u => [u.id, u.name])], '')}</select></label>` : ''}</div><div id="iB">${skeleton(3)}</div>`, actions: '<button class="btn secondary" data-close>Fechar</button>' });
  const B = $('#iB', m.el);
  const draw = async () => {
    try { const r = await get(`/parts/indicator?from=${from}&to=${to}${unit ? '&unit=' + unit : ''}`);
      B.innerHTML = `<p style="margin:0 0 8px"><b class="num" style="font-size:20px">${r.pct === null ? '<span class="nb">sem base no período</span>' : r.pct.toLocaleString('pt-BR') + '%'}</b></p><p class="hint" style="margin:0 0 10px">${r.served} de ${r.requested} linha(s) de pedido atendidas na hora (com saldo e reservadas) entre ${fmtDateFull(r.from)} e ${fmtDateFull(r.to)}.</p>
        ${r.rows.length ? `<div class="list">${r.rows.map(l => `<div><span class="t1" style="white-space:normal">Pedido nº ${l.number} · ${esc(l.sku)} ${esc(l.name)} <span class="hint">· ${esc(l.requester)} · ${fmtDateFull(l.day)}</span></span>${badge(l.immediate ? 'Atendida' : 'Em falta', l.immediate ? 'success' : 'destructive')}</div>`).join('')}</div>` : '<p class="hint">Nenhuma linha de pedido no período.</p>'}`; }
    catch (x) { B.innerHTML = errorBox(x, false); }
  };
  $('#iF', m.el).onchange = e => { from = e.target.value; draw(); }; $('#iT', m.el).onchange = e => { to = e.target.value; draw(); };
  const u = $('#iU', m.el); if (u) u.onchange = e => { unit = e.target.value; draw(); };
  draw();
}

/* ---------- Aplicações (busca por código ou veículo) ---------- */
export async function aplicacoes(box, X, P = {}) {
  const S = await partsSetup();
  box.innerHTML = `<div class="stack"><section class="card"><form id="seF" class="form-grid" novalidate>
      <label class="field full"><span>Código ou nome da peça com o veículo</span><input class="input" name="code" maxlength="60" value="${esc(P.code || '')}" placeholder="Ex.: 7788, OR-55.001 ou amor gol g4 2001"></label>
      <label class="field"><span>Marca</span><input class="input" name="make" maxlength="60" value="${esc(P.make || '')}"></label><label class="field"><span>Modelo</span><input class="input" name="model" maxlength="80" value="${esc(P.model || '')}"></label>
      <label class="field"><span>Ano</span><input class="input num" name="year" inputmode="numeric" maxlength="4" value="${esc(P.year || '')}"></label><label class="field"><span>Motor</span><input class="input" name="engine" maxlength="40" value="${esc(P.engine || '')}"></label>
      <div class="full"><button class="btn primary sm" type="submit">${icon('search')}Buscar</button></div></form></section><div id="seR"></div></div>`;
  const f = $('#seF', box), R = $('#seR', box);
  const run = async () => {
    const q = { code: f.code.value.trim(), make: f.make.value.trim(), model: f.model.value.trim(), year: f.year.value.trim(), engine: f.engine.value.trim() };
    X.remember(q);
    if (!q.code && !q.make && !q.model && !q.year && !q.engine) { R.innerHTML = '<section class="card"><p class="hint">Digite um código ou os dados do veículo.</p></section>'; return; }
    R.innerHTML = skeleton(3);
    try {
      const r = await get('/parts/search?' + new URLSearchParams(Object.entries(q).filter(([, v]) => v)).toString());
      R.innerHTML = `<section class="card"><div class="card-h"><h3>${r.vehicle ? 'Servem neste veículo (aplicação confirmada)' : 'Peças encontradas'}</h3><span class="hint">${r.rows.length}</span></div>
          ${r.rows.length ? r.rows.map(p => partCard(p, r.vehicle)).join('') : `<p class="hint">${r.vehicle ? 'Nenhuma peça com aplicação confirmada para este veículo.' : 'Nenhuma peça encontrada.'}</p>`}</section>
        ${r.similar && r.similar.length ? `<section class="card"><div class="card-h"><h3>Similares</h3><span class="hint">${r.similar.length}</span></div><p class="hint">Outras marcas com o mesmo código equivalente.</p>
          ${r.similar.map(p => `<div class="hc-rec click" data-part="${p.id}" tabindex="0" style="cursor:pointer"><div class="row" style="flex-wrap:wrap;gap:8px;align-items:center"><b>${esc(p.sku)}</b><span>${esc(p.name)}</span>${badge('Similar', 'accent')}${badge(p.available_m > 0 ? `${fq(p.available_m, p.unit)} disponível` : 'Sem saldo', p.available_m > 0 ? 'success' : 'destructive')}</div><div class="hint">${p.manufacturer ? esc(p.manufacturer) + ' · ' : ''}${brl(p.price_cents)}${p.similar_of ? ' · similar de ' + esc(p.similar_of) : ''}</div></div>`).join('')}</section>` : ''}
        ${r.unconfirmed && r.unconfirmed.length ? `<section class="card"><div class="card-h"><h3>Aplicação a confirmar</h3><span class="hint">${r.unconfirmed.length}</span></div><p class="hint">Cadastradas para este veículo, mas ainda sem confirmação. Confira a fonte antes de vender.</p>
          ${r.unconfirmed.map(p => `<div class="hc-rec click" data-part="${p.id}" tabindex="0" style="cursor:pointer"><div class="row" style="flex-wrap:wrap;gap:8px;align-items:center"><b>${esc(p.sku)}</b><span>${esc(p.name)}</span>${badge('Não confirmada', 'warning')}</div><div class="hint">${p.to_confirm.map(appLine).join(' · ')}</div></div>`).join('')}</section>` : ''}`;
      $$('[data-part]', R).forEach(el => { const go = () => openPart(el.dataset.part, X); el.onclick = go; el.onkeydown = e => { if (e.key === 'Enter') go(); }; });
    } catch (x) { R.innerHTML = errorBox(x, false); }
  };
  f.onsubmit = e => { e.preventDefault(); run(); };
  if (Object.values(P).some(Boolean)) run(); else R.innerHTML = '';
}
const partCard = (p, veh) => `<div class="hc-rec click" data-part="${p.id}" tabindex="0" style="cursor:pointer"><div class="row" style="flex-wrap:wrap;gap:8px;align-items:center"><b>${esc(p.sku)}</b><span>${esc(p.name)}</span>
    ${badge(p.available_m > 0 ? `${fq(p.available_m, p.unit)} disponível` : 'Sem saldo', p.available_m > 0 ? 'success' : 'destructive')}${p.location ? badge('Prateleira ' + p.location, 'neutral') : ''}${p.divergences.length ? badge('Divergência com canal', 'destructive') : ''}</div>
  <div class="hint">${p.manufacturer ? esc(p.manufacturer) + ' · ' : ''}${brl(p.price_cents)}${p.reserved_m ? ` · ${fq(p.reserved_m)} reservada` : ''}${p.refs.length ? ' · códigos: ' + p.refs.map(r => esc(r.code)).join(', ') : ''}</div>
  ${p.fits.length ? `<div class="hint">${icon('badge-check')} ${p.fits.map(appLine).join(' · ')}</div>` : ''}${!veh && p.to_confirm.length ? `<div class="hint">A confirmar: ${p.to_confirm.map(appLine).join(' · ')}</div>` : ''}</div>`;

/* ---------- ficha da peça ---------- */
// Oficina e autopeças juntas: a peça vai para o pedido de uma OS aberta (sai do estoque quando a OS é concluída)
async function partToOrder(p) {
  let r; try { r = await get('/operations/orders?status=open'); } catch (x) { return toastError(x); }
  const L = r.rows.filter(o => ['quote', 'awaiting', 'approved', 'rejected', 'in_progress'].includes(o.status));
  if (!L.length) return toast('Nenhuma OS aberta para receber a peça. Abra a OS em Ordens de serviço.', { tone: 'error' });
  const m = modal({ title: 'Pôr na ordem de serviço', body: `<form id="poF" class="form-grid" novalidate><p class="full" style="margin:0"><b>${esc(p.sku)}</b> · ${esc(p.name)} · ${brl(p.price_cents)}</p>
      <label class="field full"><span>Ordem de serviço</span><select class="select" name="os">${opts(L.map(o => [o.id, `nº ${o.number} · ${o.customer}${o.equipment ? ' · ' + o.equipment : ''}`]), L[0].id)}</select></label>
      <label class="field"><span>Quantidade</span><input class="input num" name="qty" inputmode="decimal" value="1"></label>
      <p class="hint full" style="margin:0">Entra no pedido com o preço do cadastro. O saldo sai do estoque quando a OS for concluída.${['approved', 'in_progress'].includes(L[0].status) ? '' : ''}</p></form>`,
    actions: `<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Incluir na OS</button>` });
  $('[data-ok]', m.el).onclick = async e => {
    const f = $('#poF', m.el), q = toQ(f.qty.value); if (!q || Number.isNaN(q)) return toast('Quantidade inválida', { tone: 'error' });
    const o = L.find(x => x.id === f.os.value); busy(e.currentTarget, true);
    try { await post(`/operations/orders/${o.id}/items`, { kind: 'product', product_id: p.id, qty_m: q }); toast(`Peça incluída na OS nº ${o.number}${['approved', 'in_progress', 'awaiting'].includes(o.status) ? ' · o cliente precisa aprovar de novo' : ''}`); m.close(); changed(); }
    catch (x) { toastError(x); } finally { if (e.currentTarget && e.currentTarget.isConnected) busy(e.currentTarget, false); }
  };
}
export async function openPart(id, X) {
  const S = await partsSetup();
  const d = drawer({ title: 'Peça', body: skeleton(6) }); const body = $('.drawer-b', d.el), title = $('.drawer-h h2', d.el);
  const act = async (fn, msg, btn) => { if (btn) busy(btn, true); try { const r = await fn(); if (msg) toast(msg); changed(); await load(); X.refresh(); return r; } catch (x) { toastError(x); } finally { if (btn && btn.isConnected) busy(btn, false); } };
  async function load() {
    let p; try { p = await get('/parts/products/' + id); } catch (e) { body.innerHTML = errorBox(e, false); return; }
    title.textContent = `${p.sku} · ${p.name}`; const M = S.can.manage;
    body.innerHTML = `<div class="stack">
      <div class="row" style="flex-wrap:wrap;gap:8px;align-items:center">${badge(`${fq(p.available_m, p.unit)} disponível`, p.available_m > 0 ? 'success' : 'destructive')}${p.reserved_m ? badge(`${fq(p.reserved_m)} reservada`, 'warning') : ''}<span class="hint">Saldo ${fq(p.qty_m, p.unit)} · ${brl(p.price_cents)}</span></div>
      ${S.can.os ? `<div class="chips"><button class="btn primary sm" id="toOs">${icon('wrench')}Pôr na ordem de serviço</button></div>` : ''}
      ${p.divergences.map(dv => `<div class="callout">${icon('alert-triangle')}<div><b>${esc(dv.channel)}</b> anuncia ${fq(dv.channel_m)} e o balcão tem ${fq(dv.available_m)} disponível. ${esc(dv.fix)}</div></div>`).join('')}
      <section class="card"><div class="card-h"><h3>Fabricante e prateleira</h3></div>
        <form id="inF" class="form-grid" novalidate><label class="field"><span>Fabricante</span><input class="input" name="manufacturer" maxlength="80" value="${esc(p.manufacturer || '')}" ${M ? '' : 'disabled'}></label>
          <label class="field"><span>Prateleira / posição física</span><input class="input" name="location" maxlength="60" value="${esc(p.location || '')}" placeholder="Ex.: A-12" ${M ? '' : 'disabled'}></label>
          ${M ? `<div class="full"><button type="button" class="btn secondary sm" id="inS">Salvar</button></div>` : ''}</form></section>
      <section class="card"><div class="card-h"><h3>Códigos equivalentes</h3></div>
        ${p.refs.length ? `<div class="list">${p.refs.map(r => `<div><span class="t1">${esc(r.code)} <span class="hint">· ${esc(r.kind_label)}${r.brand ? ' · ' + esc(r.brand) : ''}</span></span>${M ? `<button class="icon-btn" data-rr="${r.id}" aria-label="Retirar">${icon('trash')}</button>` : ''}</div>`).join('')}</div>` : '<p class="hint">Nenhum código cadastrado além do SKU.</p>'}
        ${M ? `<form id="rfF" class="form-grid" style="margin-top:10px" novalidate><label class="field"><span>Código</span><input class="input" name="code" maxlength="60"></label><label class="field"><span>Tipo</span><select class="select" name="kind">${opts(Object.entries(S.kinds), 'parallel')}</select></label>
          <label class="field"><span>Marca</span><input class="input" name="brand" maxlength="80"></label><div class="field"><span>&nbsp;</span><button type="button" class="btn secondary sm" id="rfA">${icon('plus')}Incluir código</button></div></form>` : ''}</section>
      <section class="card"><div class="card-h"><h3>Aplicação por veículo</h3></div>
        ${p.applications.length ? p.applications.map(a => `<div class="hc-rec"><div class="row" style="flex-wrap:wrap;gap:8px;align-items:center">${badge(a.status === 'confirmed' ? 'Confirmada' : 'A confirmar', a.status === 'confirmed' ? 'success' : 'warning')}<b>${appLine(a)}</b></div>
          <div class="hint">Fonte: ${esc(a.source_label)}${a.source_note ? ' · ' + esc(a.source_note) : ''}${a.confirmed_at ? ' · confirmada em ' + fmtDateTime(a.confirmed_at) : ''}</div>
          ${a.files.length || M ? `<div class="row" style="flex-wrap:wrap;gap:8px;margin-top:6px">${a.files.map(f => `<button class="btn secondary sm" data-f="${f.id}">${icon('file-text')}${esc(f.name)}</button>`).join('')}
            ${M ? `${a.status !== 'confirmed' ? `<button class="btn primary sm" data-cf="${a.id}">${icon('badge-check')}Confirmar aplicação</button>` : `<button class="btn secondary sm" data-ucf="${a.id}">Desfazer confirmação</button>`}<button class="icon-btn" data-ra="${a.id}" aria-label="Retirar">${icon('trash')}</button>` : ''}</div>` : ''}</div>`).join('') : '<p class="hint">Nenhuma aplicação cadastrada.</p>'}
        ${M ? `<form id="apF" class="form-grid" style="margin-top:10px" novalidate>
          <label class="field"><span>Marca *</span><input class="input" name="make" maxlength="60"></label><label class="field"><span>Modelo *</span><input class="input" name="model" maxlength="80"></label>
          <label class="field"><span>Ano inicial *</span><input class="input num" name="year_from" inputmode="numeric" maxlength="4"></label><label class="field"><span>Ano final</span><input class="input num" name="year_to" inputmode="numeric" maxlength="4"></label>
          <label class="field"><span>Motor</span><input class="input" name="engine" maxlength="40" placeholder="Ex.: 1.0 8V"></label><label class="field"><span>Posição no veículo</span><input class="input" name="position" maxlength="60" placeholder="Ex.: dianteira esquerda"></label>
          <label class="field"><span>Quantidade por veículo</span><input class="input num" name="qty" inputmode="decimal" value="1"></label><label class="field"><span>Fonte da aplicação</span><select class="select" name="source">${opts(Object.entries(S.sources).filter(([k]) => k !== 'licensed'), 'manual')}</select></label>
          <label class="field full"><span>Detalhe da fonte</span><input class="input" name="source_note" maxlength="300" placeholder="Ex.: catálogo do fabricante, página 12"></label>
          <label class="field full"><span>Comprovante (foto ou PDF, opcional)</span><input type="file" name="file" accept="image/jpeg,image/png,image/webp,application/pdf"></label>
          <label class="check full"><input type="checkbox" name="confirmed"> Aplicação conferida na fonte (confirmada)</label>
          <div class="full"><button type="button" class="btn secondary sm" id="apA">${icon('plus')}Incluir aplicação</button></div></form>` : ''}</section>
      <section class="card"><div class="card-h"><h3>Saldo nos canais de venda</h3></div><p class="hint">Sem integração configurada: o saldo do canal é informado à mão e fica marcado como manual.</p>
        ${p.channels.length ? `<div class="list">${p.channels.map(c => `<div><span class="t1">${esc(c.channel)} <span class="hint">· ${c.source === 'manual' ? 'manual' : 'integração'} · ${esc(c.informed_by_name || '')} · ${fmtDateTime(c.informed_at)}</span></span><b class="num">${fq(c.qty_m, p.unit)}</b></div>`).join('')}</div>` : '<p class="hint">Nenhum canal informado.</p>'}
        ${M ? `<form id="chF" class="form-grid" style="margin-top:10px" novalidate><label class="field"><span>Canal</span><input class="input" name="channel" maxlength="60" list="chL" placeholder="Ex.: Mercado Livre"><datalist id="chL">${S.channels.map(c => `<option value="${esc(c)}">`).join('')}</datalist></label>
          <label class="field"><span>Saldo anunciado</span><input class="input num" name="qty" inputmode="decimal"></label><div class="full"><button type="button" class="btn secondary sm" id="chS">Registrar saldo do canal</button></div></form>` : ''}</section>
      ${M || p.adjustments.length ? `<section class="card"><div class="card-h"><h3>Contagem e ajuste de saldo</h3></div>
        ${p.adjustments.length ? `<div class="list">${p.adjustments.map(a => `<div><span class="t1" style="white-space:normal">${fq(a.system_m)} → ${fq(a.counted_m)} · ${esc(a.reason)} <span class="hint">· ${esc(a.requested_by_name || '')} · ${fmtDateTime(a.requested_at)}${a.decision_note ? ' · ' + esc(a.decision_note) : ''}</span></span>${badge({ pending: 'Aguardando gestor', approved: 'Aprovado', rejected: 'Recusado' }[a.status], { pending: 'warning', approved: 'success', rejected: 'muted' }[a.status])}${a.status === 'pending' && S.can.approve ? `<button class="btn primary sm" data-adj="${a.id}" data-ok="1">Aprovar</button><button class="btn secondary sm" data-adj="${a.id}">Recusar</button>` : ''}</div>`).join('')}</div>` : ''}
        ${M ? `<form id="adF" class="form-grid" style="margin-top:10px" novalidate>${S.units.length > 1 ? `<label class="field"><span>Unidade</span><select class="select" name="unit">${opts(S.units.map(u => [u.id, u.name]), '')}</select></label>` : ''}
          <label class="field"><span>Quantidade contada na prateleira</span><input class="input num" name="counted" inputmode="decimal"></label><label class="field full"><span>Motivo</span><input class="input" name="reason" maxlength="300" placeholder="Ex.: contagem física na prateleira A-12"></label>
          <div class="full"><button type="button" class="btn secondary sm" id="adS">Enviar para aprovação do gestor</button></div></form>` : ''}</section>` : ''}
    </div>`;
    const tO = $('#toOs', body); if (tO) tO.onclick = () => partToOrder(p);
    const inS = $('#inS', body); if (inS) inS.onclick = () => { const f = $('#inF', body); act(() => put(`/parts/products/${id}/info`, { manufacturer: f.manufacturer.value, location: f.location.value }), 'Dados salvos', inS); };
    const rfA = $('#rfA', body); if (rfA) rfA.onclick = () => { const f = $('#rfF', body); if (!f.code.value.trim()) return toast('Informe o código', { tone: 'error' }); act(() => post(`/parts/products/${id}/refs`, { code: f.code.value, kind: f.kind.value, brand: f.brand.value }), 'Código incluído', rfA); };
    $$('[data-rr]', body).forEach(b => b.onclick = async () => { if (await confirmDialog({ title: 'Retirar código', message: 'O código deixa de achar esta peça na busca. Fica registrado na auditoria.', confirm: 'Retirar', tone: 'destructive' })) act(() => post(`/parts/refs/${b.dataset.rr}/archive`), 'Código retirado'); });
    $$('[data-f]', body).forEach(b => b.onclick = () => openFile(b.dataset.f, b));
    $$('[data-cf]', body).forEach(b => b.onclick = () => act(() => post(`/parts/applications/${b.dataset.cf}/confirm`, { confirmed: true }), 'Aplicação confirmada', b));
    $$('[data-ucf]', body).forEach(b => b.onclick = () => act(() => post(`/parts/applications/${b.dataset.ucf}/confirm`, { confirmed: false }), 'Confirmação desfeita', b));
    $$('[data-ra]', body).forEach(b => b.onclick = async () => { if (await confirmDialog({ title: 'Retirar aplicação', message: 'A aplicação deixa de aparecer na busca por veículo. Fica registrado na auditoria.', confirm: 'Retirar', tone: 'destructive' })) act(() => post(`/parts/applications/${b.dataset.ra}/archive`), 'Aplicação retirada'); });
    const apA = $('#apA', body);
    if (apA) apA.onclick = async () => {
      const f = $('#apF', body), qty = toQ(f.qty.value); if (Number.isNaN(qty) || qty === 0) return toast('Quantidade inválida', { tone: 'error' });
      if (!f.make.value.trim() || !f.model.value.trim() || !f.year_from.value.trim()) return toast('Preencha marca, modelo e ano inicial', { tone: 'error' });
      let file = null; const fl = f.file.files[0]; if (fl) { if (fl.size > 3 * 1024 * 1024) return toast('Arquivo maior que 3 MB', { tone: 'error' }); try { file = { name: fl.name.slice(0, 160), data: await readData(fl) }; } catch (x) { return toastError(x); } }
      act(() => post(`/parts/products/${id}/applications`, { make: f.make.value, model: f.model.value, year_from: Number(f.year_from.value), year_to: f.year_to.value ? Number(f.year_to.value) : null, engine: f.engine.value, position: f.position.value, qty_m: qty || 1000, source: f.source.value, source_note: f.source_note.value, confirmed: f.confirmed.checked, file }), 'Aplicação incluída', apA);
    };
    const chS = $('#chS', body); if (chS) chS.onclick = () => { const f = $('#chF', body), q = toQ(f.qty.value); if (!f.channel.value.trim()) return toast('Informe o canal', { tone: 'error' }); if (q === null || Number.isNaN(q)) return toast('Informe o saldo anunciado', { tone: 'error' }); act(() => post(`/parts/products/${id}/channel-stock`, { channel: f.channel.value, qty_m: q }), 'Saldo do canal registrado', chS); };
    const adS = $('#adS', body); if (adS) adS.onclick = () => { const f = $('#adF', body), q = toQ(f.counted.value); if (q === null || Number.isNaN(q)) return toast('Informe a quantidade contada', { tone: 'error' }); if (!f.reason.value.trim()) return toast('Conte o motivo', { tone: 'error' }); act(() => post('/parts/adjustments', { product_id: id, unit_id: f.unit ? f.unit.value : null, counted_m: q, reason: f.reason.value }), 'Contagem enviada ao gestor', adS); };
    $$('[data-adj]', body).forEach(b => b.onclick = () => decideAdj(b.dataset.adj, !!b.dataset.ok, b, { refresh: () => { load(); X.refresh(); } }));
  }
  await load();
}

/* ---------- Balcão: pedidos e reserva ---------- */
export async function balcao(box, X) {
  const S = await partsSetup(), r = await get('/parts/requests?status=' + (X.state.rst || 'open'));
  box.innerHTML = `<div class="toolbar"><select class="select" id="rst" style="width:auto">${opts([['open', 'Em aberto'], ['done', 'Concluídos'], ['canceled', 'Cancelados'], ['all', 'Todos']], X.state.rst || 'open')}</select><span class="grow"></span>${S.can.counter ? `<button class="btn primary sm" id="nRq">${icon('plus')}Novo pedido de balcão</button>` : ''}</div>
    ${r.rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Nº</th><th>Para</th><th class="hm">Veículo</th><th>Situação</th><th class="r">Linhas</th></tr></thead><tbody>${r.rows.map(q => `<tr class="click" data-req="${q.id}" tabindex="0"><td class="num">${q.number}</td><td>${esc(q.requester)}<div class="hint">${fmtDateTime(q.created_at)}</div></td><td class="hm">${esc(q.vehicle || '—')}</td><td>${badge(q.status_label, RT[q.status])}${q.missing ? ' ' + badge(`${q.missing} em falta`, 'destructive') : ''}</td><td class="r num">${q.reserved}/${q.lines}</td></tr>`).join('')}</tbody></table></div>`
      : `<section class="card"><p class="hint">Nenhum pedido ${X.state.rst && X.state.rst !== 'open' ? 'nesta situação' : 'em aberto'}.${S.can.counter ? ' Comece um pedido para a oficina ou cliente do balcão.' : ''}</p></section>`}`;
  $('#rst', box).onchange = e => { X.state.rst = e.target.value; X.refresh(); };
  $$('[data-req]', box).forEach(el => { const go = () => openRequest(el.dataset.req, X); el.onclick = go; el.onkeydown = e => { if (e.key === 'Enter') go(); }; });
  const n = $('#nRq', box);
  if (n) n.onclick = () => {
    const m = modal({ title: 'Novo pedido de balcão', body: `<form id="nqF" class="form-grid" novalidate><label class="field full"><span>Para quem (oficina ou cliente) *</span><input class="input" name="requester" maxlength="120"></label>
        <label class="field full"><span>Veículo</span><input class="input" name="vehicle" maxlength="160" placeholder="Ex.: Uno 2014 1.0 8V"></label>${S.units.length > 1 ? `<label class="field full"><span>Unidade</span><select class="select" name="unit">${opts(S.units.map(u => [u.id, u.name]), '')}</select></label>` : ''}</form>`,
      actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Abrir pedido</button>' });
    $('[data-ok]', m.el).onclick = async e => { const f = $('#nqF', m.el), btn = e.currentTarget; if (!f.requester.value.trim()) return toast('Informe para quem é o pedido', { tone: 'error' });
      busy(btn, true); try { const q = await post('/parts/requests', { requester: f.requester.value, vehicle: f.vehicle.value, unit_id: f.unit ? f.unit.value : null }); m.close(); toast(`Pedido nº ${q.number} aberto`); X.refresh(); openRequest(q.id, X); } catch (x) { toastError(x); } finally { if (btn.isConnected) busy(btn, false); } };
  };
}
export async function openRequest(id, X) {
  const S = await partsSetup();
  const d = drawer({ title: 'Pedido de balcão', body: skeleton(5) }); const body = $('.drawer-b', d.el), title = $('.drawer-h h2', d.el);
  let pick = null, ref = null;   // peça escolhida e referência do envio (a mesma até dar certo: repetir não reserva duas vezes)
  const act = async (fn, msg, btn) => { if (btn) busy(btn, true); try { const r = await fn(); if (msg) toast(msg); changed(); await load(); X.refresh(); return r; } catch (x) { toastError(x); } finally { if (btn && btn.isConnected) busy(btn, false); } };
  // Entregar: escolhe como foi pago (o dinheiro entra no financeiro) antes de baixar o estoque
  function deliver(q, btn) {
    const tot = q.lines.filter(l => l.status === 'reserved').reduce((a, l) => a + Math.round(l.qty_m * l.price_cents / 1000), 0), F = S.finance && tot > 0;
    const m = modal({ title: 'Entregar peças', size: 'sm', body: `<p class="muted" style="margin-top:0">As peças reservadas saem do estoque como venda de balcão${F ? ` e o valor de <b>${brl(tot)}</b> entra no financeiro` : ''}.</p>
      ${F ? `<form id="dvF" class="form-grid"><div class="field full"><span>Como foi pago</span><div class="lv-opts">${Object.entries(S.pay).map(([k, t]) => `<label class="check"><input type="radio" name="payment" value="${k}" ${k === 'now' ? 'checked' : ''}>${esc(t)}</label>`).join('')}</div></div>
        <label class="field" data-w="method"><span>Forma de pagamento</span><select class="select" name="method">${opts(Object.entries(S.methods), 'pix')}</select></label>
        ${S.accounts.length ? `<label class="field" data-w="now"><span>Entrou na conta</span><select class="select" name="account_id">${opts(S.accounts.map(a => [a.id, a.name]), S.accounts[0].id)}</select></label>` : ''}
        <label class="field" data-w="later" hidden><span>Vencimento</span><input class="input" type="date" name="due_date" value="${localToday()}"></label></form>` : ''}`,
      actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn primary" data-ok>Entregar</button>' });
    const f = $('#dvF', m.el);
    const sync = () => { if (!f) return; const p = f.payment.value; $$('[data-w]', f).forEach(x => { x.hidden = x.dataset.w === 'method' ? p === 'none' : x.dataset.w !== p; }); };
    if (f) { $$('[name=payment]', f).forEach(r => r.onchange = sync); sync(); }
    $('[data-ok]', m.el).onclick = e => {
      const body = f ? { payment: f.payment.value, method: f.payment.value === 'none' ? null : f.method.value, account_id: f.account_id ? f.account_id.value : null, due_date: f.due_date.value || null } : {};
      if (body.payment === 'later' && !body.due_date) return toast('Informe o vencimento', { tone: 'error' });
      m.close(); act(() => post(`/parts/requests/${id}/deliver`, body), body.payment === 'later' ? 'Peças entregues · conta a receber criada' : body.payment === 'now' ? 'Peças entregues · recebimento lançado' : 'Peças entregues', btn);
    };
  }
  async function load() {
    let q; try { q = await get('/parts/requests/' + id); } catch (e) { body.innerHTML = errorBox(e, false); return; }
    title.textContent = `Pedido nº ${q.number} · ${q.requester}`; const open = ['draft', 'pending'].includes(q.status), C = S.can.counter;
    body.innerHTML = `<div class="stack">
      <div class="row" style="flex-wrap:wrap;gap:8px;align-items:center">${badge(q.status_label, RT[q.status])}<span class="hint">${q.vehicle ? esc(q.vehicle) + ' · ' : ''}${esc(q.unit_name || '')} · ${fmtDateTime(q.created_at)}</span></div>
      ${q.status === 'canceled' ? `<div class="callout">${icon('alert-triangle')}<div>Cancelado: ${esc(q.cancel_reason || '')}</div></div>` : ''}
      ${q.status === 'done' ? `<div class="callout">${icon('check')}<div>Entregue em ${fmtDateTime(q.done_at)}${q.total_cents !== null && q.total_cents !== undefined ? ` · ${brl(q.total_cents)}` : ''}${q.payment_label ? ` · ${esc(q.payment_label)}${q.method_label ? ' (' + esc(q.method_label) + ')' : ''}` : ''}${q.fin_entry_id ? ' · lançado no financeiro' : ''}</div></div>
        ${S.can.fiscal ? `<div class="chips"><a class="btn secondary sm" data-close href="#/fiscal?emitir=balcao:${q.id}:nfce">${icon('receipt')}Emitir NFC-e</a><a class="btn secondary sm" data-close href="#/fiscal?emitir=balcao:${q.id}:nfe">${icon('receipt')}Emitir NF-e</a></div>` : ''}` : ''}
      ${C && open ? `<div class="chips">${q.lines.some(l => l.status === 'reserved') ? `<button class="btn primary sm" id="rqD">${icon('handshake')}Entregar peças reservadas</button>` : ''}<button class="btn secondary sm" id="rqC">${icon('archive')}Cancelar pedido</button></div>` : ''}
      <section class="card"><div class="card-h"><h3>Peças</h3><b class="num">${brl(q.total_cents)}</b></div>
        ${q.lines.length ? q.lines.map(l => `<div class="hc-rec"><div class="row" style="flex-wrap:wrap;gap:8px;align-items:center">${badge(l.status_label, LT[l.status])}<b>${esc(l.sku)}</b><span>${esc(l.name)}</span><span class="num">${fq(l.qty_m, l.unit)} × ${brl(l.price_cents)}</span></div>
          ${l.error ? `<div class="hint dn">${esc(l.error)}</div>` : ''}${l.located_at ? `<div class="hint">Localizada na prateleira ${esc(l.location || '')} por ${esc(l.located_by_name || '')} · ${fmtDateTime(l.located_at)}</div>` : ''}
          ${C && open && l.status === 'reserved' ? `<div style="margin-top:6px"><button class="btn secondary sm" data-rl="${l.id}">Liberar reserva</button></div>` : ''}</div>`).join('') : '<p class="hint">Nenhuma peça ainda.</p>'}
      </section>
      ${C && open ? `<section class="card"><div class="card-h"><h3>Incluir peça</h3></div>
        <div class="toolbar"><input class="input" type="search" id="pq" placeholder="Código, SKU ou nome com o veículo (ex.: amor gol g4)" maxlength="60"><button class="btn secondary sm" id="pqB">${icon('search')}Buscar</button></div>
        <div id="pqR"></div></section>` : ''}
    </div>`;
    const D2 = $('#rqD', body); if (D2) D2.onclick = () => deliver(q, D2);
    const C2 = $('#rqC', body); if (C2) C2.onclick = () => { const m = modal({ title: 'Cancelar pedido', size: 'sm', body: '<label class="field"><span>Motivo</span><input class="input" id="cxR" maxlength="300"></label>', actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn primary" data-ok>Cancelar pedido</button>' });
      $('[data-ok]', m.el).onclick = () => { const v = $('#cxR', m.el).value.trim(); if (!v) return toast('Conte o motivo', { tone: 'error' }); m.close(); act(() => post(`/parts/requests/${id}/cancel`, { reason: v }), 'Pedido cancelado: reservas liberadas'); }; };
    $$('[data-rl]', body).forEach(b => b.onclick = () => act(() => post(`/parts/lines/${b.dataset.rl}/release`), 'Reserva liberada', b));
    const pq = $('#pq', body);
    if (pq) {
      const find = async () => {
        const R = $('#pqR', body); if (!pq.value.trim()) return; R.innerHTML = skeleton(2);
        try { const r = await get('/parts/search?code=' + encodeURIComponent(pq.value.trim()) + (q.unit_id ? '&unit=' + q.unit_id : ''));
          R.innerHTML = r.rows.length ? r.rows.map(p => `<div class="hc-rec"><div class="row" style="flex-wrap:wrap;gap:8px;align-items:center"><b>${esc(p.sku)}</b><span>${esc(p.name)}</span>${badge(p.available_m > 0 ? `${fq(p.available_m, p.unit)} disponível` : 'Sem saldo', p.available_m > 0 ? 'success' : 'destructive')}${p.divergences.length ? badge('Divergência com canal', 'destructive') : ''}</div>
              <div class="hint">${p.location ? 'Prateleira ' + esc(p.location) + ' · ' : ''}${brl(p.price_cents)}${p.fits.length ? ' · serve: ' + p.fits.map(appLine).join(' · ') : ' · nenhuma aplicação confirmada'}</div>
              <div style="margin-top:6px"><button class="btn secondary sm" data-pk="${p.id}">Escolher</button></div></div>`).join('') : '<p class="hint">Nenhuma peça encontrada.</p>';
          if (r.similar && r.similar.length) R.innerHTML += `<p class="os-sec">Similares (mesmo código equivalente)</p>${r.similar.map(p => `<div class="hc-rec"><div class="row" style="flex-wrap:wrap;gap:8px;align-items:center"><b>${esc(p.sku)}</b><span>${esc(p.name)}</span>${badge('Similar', 'accent')}${badge(p.available_m > 0 ? `${fq(p.available_m, p.unit)} disponível` : 'Sem saldo', p.available_m > 0 ? 'success' : 'destructive')}</div><div class="hint">${brl(p.price_cents)}${p.similar_of ? ' · similar de ' + esc(p.similar_of) : ''}</div><div style="margin-top:6px"><button class="btn secondary sm" data-pk="${p.id}">Escolher</button></div></div>`).join('')}`;
          $$('[data-pk]', R).forEach(b => b.onclick = () => { pick = r.rows.find(x => x.id === b.dataset.pk) || { ...r.similar.find(x => x.id === b.dataset.pk), fits: [], divergences: [] }; ref = newRef(); choose(R); }); }
        catch (x) { R.innerHTML = errorBox(x, false); }
      };
      $('#pqB', body).onclick = find; pq.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); find(); } };
    }
  }
  function choose(R) {
    const p = pick;
    R.innerHTML = `<form id="lnF" class="form-grid" novalidate><p class="full" style="margin:0"><b>${esc(p.sku)}</b> ${esc(p.name)} · ${fq(p.available_m, p.unit)} disponível</p>
      <label class="field"><span>Quantidade</span><input class="input num" name="qty" inputmode="decimal" value="1"></label>
      ${p.fits.length ? `<label class="field"><span>Aplicação</span><select class="select" name="app">${opts([['', '—'], ...p.fits.map(a => [a.id, `${a.make} ${a.model} ${years(a)}${a.engine ? ' ' + a.engine : ''}`])], p.fits.length === 1 ? p.fits[0].id : '')}</select></label>` : ''}
      ${p.location ? `<label class="check full"><input type="checkbox" name="located"> Localizei a peça na prateleira <b>${esc(p.location)}</b></label>` : ''}
      ${p.divergences.length ? `<div class="callout full">${icon('alert-triangle')}<div>${p.divergences.map(dv => esc(dv.fix)).join(' ')}</div></div>` : ''}
      <div class="full"><button type="button" class="btn primary sm" id="lnS">${icon('check')}Reservar</button> <button type="button" class="btn secondary sm" id="lnX">Voltar</button></div></form>`;
    $('#lnX', R).onclick = () => { pick = null; R.innerHTML = ''; };
    $('#lnS', R).onclick = async e => {
      const f = $('#lnF', R), qty = toQ(f.qty.value); if (!qty || Number.isNaN(qty)) return toast('Quantidade inválida', { tone: 'error' });
      if (p.location && !f.located.checked) return toast(`Confirme que localizou a peça na prateleira ${p.location}`, { tone: 'error' });
      const r = await act(() => post(`/parts/requests/${id}/lines`, { client_ref: ref, product_id: p.id, qty_m: qty, located: !!(f.located && f.located.checked), application_id: f.app ? f.app.value || null : null }), null, e.currentTarget);
      if (r) { pick = null; ref = null; toast(r.line_status === 'reserved' ? 'Peça reservada' : `Em falta: ${r.line_error}`, { tone: r.line_status === 'reserved' ? 'success' : 'error' }); }
    };
  }
  await load();
}
