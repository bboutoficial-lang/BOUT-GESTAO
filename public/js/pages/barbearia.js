// BOUT Barber: atendimentos do dia na visão do barbeiro (o barbeiro logado vê os dele, inicia e finaliza), comandas
// (serviços, produtos, desconto, pagamento dividido), clube de assinatura, clientes que não voltam, comissões e indicadores.
import { get, post, put } from '../api.js';
import { $, $$, esc, icon, empty, errorBox, skeleton, drawer, modal, toast, toastError, busy, opts, badge, fmtDateFull, fmtDateTime, confirmDialog } from '../ui.js';

const brl = c => (c === null || c === undefined ? '—' : (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
function parseMoney(v) {
  let s = String(v ?? '').replace(/[R$\s]/g, '').trim(); if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.'); else if ((s.match(/\./g) || []).length > 1) s = s.replace(/\./g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return NaN; const [i, d = ''] = s.split('.'); return Number(i) * 100 + Number((d + '00').slice(0, 2));
}
const moneyVal = c => (c === null || c === undefined ? '' : (c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 }));
const pctVal = bp => (bp / 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 });
const parsePct = v => { const s = String(v ?? '').trim().replace(',', '.'); if (!s) return 0; const n = Number(s); return Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n * 100) : NaN; };
const wa = (phone, text) => { const d = String(phone || '').replace(/\D/g, ''); if (d.length < 10) return null; return `https://wa.me/${d.length <= 11 ? '55' + d : d}?text=${encodeURIComponent(text)}`; };
const hm = s => (s ? new Date(s).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '');
const changed = () => window.dispatchEvent(new CustomEvent('bout:data'));
let SET = null;
async function setup(force) { if (!SET || force) SET = await get('/barber/setup'); return SET; }
const activeBarbers = S => S.barbers.filter(b => !b.archived_at && !b.res_archived);

/* ---------- cliente: buscar ou cadastrar rápido ---------- */
function customerPicker(el, S) {
  el.innerHTML = `<div class="row" style="gap:6px"><input class="input" type="search" data-q placeholder="Buscar cliente por nome ou telefone" style="flex:1"></div>
    <select class="select" name="customer_id" style="margin-top:6px"><option value="">Digite para buscar…</option></select>
    ${S.can.customers ? `<details style="margin-top:6px"><summary class="hint">Cliente novo</summary><div class="form-grid" style="margin-top:6px"><label class="field"><span>Nome</span><input class="input" name="nc_name" maxlength="120"></label><label class="field"><span>WhatsApp</span><input class="input" name="nc_phone" inputmode="tel" maxlength="30"></label></div></details>` : ''}`;
  const q = $('[data-q]', el), sel = $('select', el); let tm;
  const load = async term => { try { const r = await get('/customers?q=' + encodeURIComponent(term)); sel.innerHTML = r.rows.length ? opts([['', 'Escolha o cliente'], ...r.rows.map(c => [c.id, c.name + (c.phone ? ' · ' + c.phone : '')])], '') : '<option value="">Nenhum cliente encontrado</option>'; } catch (x) { toastError(x); } };
  q.oninput = () => { clearTimeout(tm); tm = setTimeout(() => load(q.value.trim()), 250); }; load('');
  return () => { const n = el.querySelector('[name=nc_name]'); if (n && n.value.trim()) return { new_customer: { name: n.value, phone: el.querySelector('[name=nc_phone]').value } }; return sel.value ? { customer_id: sel.value } : null; };
}

/* ---------- entrada na fila ---------- */
export async function newTicket(app, done) {
  const S = await setup(true);
  const m = modal({ title: 'Novo atendimento', body: `<div id="cP"></div><form id="qF" class="form-grid" novalidate style="margin-top:10px">
      <label class="field"><span>Barbeiro</span><select class="select" name="barber_id">${opts([['', 'Qualquer barbeiro (primeiro livre)'], ...activeBarbers(S).map(b => [b.id, b.name])], S.me_barber_id || '')}</select></label>
      <label class="field"><span>Observação</span><input class="input" name="notes" maxlength="500" placeholder="Ex.: corte + barba, degradê"></label>
      <div class="field full"><span>Serviços</span><div class="row" style="gap:10px;flex-wrap:wrap">${S.services.map(s => `<label class="row" style="gap:6px"><input type="checkbox" name="svc" value="${s.id}">${esc(s.name)} <span class="hint">${s.price_cents !== null ? brl(s.price_cents) : ''}</span></label>`).join('') || '<span class="hint">Cadastre os serviços na Agenda.</span>'}</div></div></form>`,
    actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Adicionar</button>' });
  const pick = customerPicker($('#cP', m.el), S);
  $('[data-ok]', m.el).onclick = async ev => {
    const btn = ev.currentTarget, c = pick(), f = $('#qF', m.el); if (!c) return toast('Escolha ou cadastre o cliente', { tone: 'error' });
    busy(btn, true);
    try { const r = await post('/barber/tickets', { ...c, barber_id: f.barber_id.value || null, notes: f.notes.value, service_ids: $$('[name=svc]:checked', f).map(i => i.value) }); toast(`Atendimento nº ${r.number} adicionado`); m.close(); changed(); done && done(); }
    catch (x) { toastError(x); } finally { busy(btn, false); }
  };
}

/* ---------- comanda ---------- */
async function openTicket(S, id, done) {
  const d = drawer({ title: 'Comanda', body: skeleton(4) });
  const body = $('.drawer-b', d.el);
  const load = async () => {
    let t; try { t = await get('/barber/tickets/' + id); } catch (x) { body.innerHTML = errorBox(x, false); return; }
    const open = ['waiting', 'in_service'].includes(t.status) && S.can.operate;
    $('.drawer-h h2', d.el).textContent = `Atendimento nº ${t.number} · ${t.customer_name}`;
    body.innerHTML = `<div class="stack">
      <div class="row" style="gap:6px;flex-wrap:wrap">${badge(t.status_label, t.status === 'closed' ? 'success' : t.status === 'canceled' ? 'neutral' : t.status === 'in_service' ? 'accent' : 'warning')}<span class="hint">${t.barber ? 'Barbeiro: ' + esc(t.barber) + ' · ' : ''}chegou ${hm(t.queued_at)}${t.started_at ? ' · iniciou ' + hm(t.started_at) : ''}${t.closed_at ? ' · fechada ' + hm(t.closed_at) : ''}</span></div>
      ${open ? `<form id="tF" class="form-grid" novalidate><label class="field"><span>Barbeiro</span><select class="select" name="barber_id">${opts([['', 'Qualquer barbeiro'], ...activeBarbers(S).map(b => [b.id, b.name])], t.barber_id || '')}</select></label>
        <label class="field"><span>Observação</span><input class="input" name="notes" maxlength="500" value="${esc(t.notes)}"></label></form>` : `<p class="hint">${t.barber ? 'Barbeiro: ' + esc(t.barber) : ''}${t.notes ? ' · ' + esc(t.notes) : ''}</p>`}
      <section class="card"><div class="card-h"><h3>Itens</h3></div>
        <div class="list">${t.items.map(i => `<div><span class="t1">${i.qty > 1 ? i.qty + '× ' : ''}${esc(i.name)} <span class="hint">· ${i.kind === 'service' ? 'serviço' : 'produto'}</span></span>${i.covered ? badge('Clube', 'accent') : ''}<b class="num">${brl(i.total_cents)}</b>${open ? `<button class="icon-btn" data-rm="${i.id}" aria-label="Remover">${icon('trash')}</button>` : ''}</div>`).join('') || '<p class="hint">Nenhum item.</p>'}</div>
        ${open ? `<div class="row" style="gap:6px;margin-top:10px;flex-wrap:wrap"><select class="select" id="aS" style="flex:1;min-width:160px">${opts([['', 'Adicionar serviço…'], ...S.services.map(s => [s.id, `${s.name}${s.price_cents !== null ? ' · ' + brl(s.price_cents) : ''}`])], '')}</select>
          ${S.can.stock ? `<select class="select" id="aP" style="flex:1;min-width:160px">${opts([['', 'Adicionar produto…'], ...S.products.map(p => [p.id, `${p.name}${p.price_cents !== null ? ' · ' + brl(p.price_cents) : ''}`])], '')}</select><input class="input num" id="aQ" value="1" inputmode="numeric" style="width:60px" aria-label="Quantidade">` : ''}</div>` : ''}
        <div class="row" style="justify-content:space-between;margin-top:10px"><span class="hint">${t.discount_cents ? `desconto ${brl(t.discount_cents)}` : ''}</span><b class="num">${brl(t.total_cents)}</b></div></section>
      ${t.payments.length ? `<section class="card"><div class="card-h"><h3>Pagamentos</h3></div><div class="list">${t.payments.map(p => `<div><span class="t1">${esc(S.methods[p.method])}</span><b class="num">${brl(p.amount_cents)}</b></div>`).join('')}</div></section>` : ''}</div>`;
    const foot = $('.drawer-f', d.el); if (foot) foot.remove();
    if (open) {
      const f = document.createElement('div'); f.className = 'drawer-f';
      f.innerHTML = `<button class="btn secondary" id="tC">Cancelar</button><span class="grow"></span><button class="btn secondary" id="tS">Salvar</button>${t.status === 'waiting' ? '<button class="btn secondary" id="tGo">Iniciar atendimento</button>' : ''}<button class="btn primary" id="tX">Finalizar e receber</button>`;
      $('.drawer', d.el).append(f);
      const reload = () => { load(); done && done(); };
      $$('[data-rm]', body).forEach(b => b.onclick = async () => { try { await post(`/barber/items/${b.dataset.rm}/remove`); reload(); } catch (x) { toastError(x); } });
      $('#aS', body).onchange = async e => { if (!e.target.value) return; try { await post(`/barber/tickets/${t.id}/items`, { kind: 'service', service_id: e.target.value }); reload(); } catch (x) { toastError(x); } };
      const aP = $('#aP', body); if (aP) aP.onchange = async e => { if (!e.target.value) return; try { await post(`/barber/tickets/${t.id}/items`, { kind: 'product', product_id: e.target.value, qty: $('#aQ', body).value || 1 }); reload(); } catch (x) { toastError(x); } };
      const save = async () => { const tf = $('#tF', body); await put('/barber/tickets/' + t.id, { barber_id: tf.barber_id.value || null, notes: tf.notes.value }); };
      $('#tS', f).onclick = async ev => { const btn = ev.currentTarget; busy(btn, true); try { await save(); toast('Comanda salva'); reload(); } catch (x) { toastError(x); } finally { busy(btn, false); } };
      const go = $('#tGo', f); if (go) go.onclick = async () => { try { await post(`/barber/tickets/${t.id}/start`, { barber_id: $('#tF', body).barber_id.value || S.me_barber_id || null }); toast('Atendimento iniciado'); reload(); } catch (x) { toastError(x); } };
      $('#tC', f).onclick = () => cancelTicket(t, () => { d.close(); done && done(); });
      $('#tX', f).onclick = async () => { try { await save(); } catch (x) { return toastError(x); } closeTicket(S, t, () => { d.close(); done && done(); }); };
    }
  };
  load();
}
function cancelTicket(t, done) {
  const m = modal({ title: `Cancelar atendimento nº ${t.number}`, body: '<p class="hint">O atendimento sai da lista do dia. Nada foi cobrado ainda.</p><label class="field" style="margin-top:8px"><span>Motivo</span><input class="input" id="cr" maxlength="300" placeholder="Ex.: desistiu de esperar"></label>', actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn primary" data-ok>Cancelar atendimento</button>' });
  $('[data-ok]', m.el).onclick = async () => { try { await post(`/barber/tickets/${t.id}/cancel`, { reason: $('#cr', m.el).value }); m.close(); changed(); done(); } catch (x) { toastError(x); } };
}
async function closeTicket(S, t, done) {
  const st = { discount: 0, tip: 0, use: true };
  const m = modal({ title: `Finalizar atendimento nº ${t.number} · ${t.customer_name}`, body: `<div id="pv">${skeleton(2)}</div>
      <form id="cF" class="form-grid" novalidate style="margin-top:10px"><label class="field"><span>Desconto (R$)</span><input class="input num" name="discount" inputmode="decimal"></label></form>
      <div id="pays" class="stack" style="gap:6px;margin-top:10px"></div><button class="btn secondary sm" id="addP" style="margin-top:6px">${icon('plus')}Dividir pagamento</button>`,
    actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn primary" data-ok>Receber e finalizar</button>' });
  let total = 0, rows = [{ method: 'pix', amount: null }];
  const paysEl = $('#pays', m.el);
  const drawPays = () => {
    paysEl.innerHTML = rows.map((r, i) => `<div class="row" style="gap:6px"><select class="select" data-pm="${i}" style="flex:1">${opts(Object.entries(S.methods), r.method)}</select><input class="input num" data-pa="${i}" inputmode="decimal" style="width:130px" value="${esc(moneyVal(r.amount))}">${rows.length > 1 ? `<button class="icon-btn" data-pr="${i}" aria-label="Remover">${icon('x')}</button>` : ''}</div>`).join('');
    $$('[data-pm]', paysEl).forEach(s => s.onchange = () => { rows[+s.dataset.pm].method = s.value; });
    $$('[data-pa]', paysEl).forEach(s => s.oninput = () => { rows[+s.dataset.pa].amount = parseMoney(s.value); });
    $$('[data-pr]', paysEl).forEach(b => b.onclick = () => { rows.splice(+b.dataset.pr, 1); if (rows.length === 1) rows[0].amount = total; drawPays(); });
  };
  const preview = async () => {
    try {
      const p = await post(`/barber/tickets/${t.id}/preview`, { discount_cents: st.discount, tip_cents: st.tip, use_subscription: st.use }); total = p.total_cents;
      $('#pv', m.el).innerHTML = `${p.subscription ? `<div class="callout"><label class="row" style="gap:8px"><input type="checkbox" id="useS" ${st.use ? 'checked' : ''}>Usar o clube (${esc(p.subscription.plan)}): ${p.subscription.covered_items} serviço(s) coberto(s)${p.subscription.uses_left_after !== null ? ` · restam ${p.subscription.uses_left_after} uso(s) no mês` : ''}</label></div>` : ''}
        <div class="row" style="justify-content:space-between;margin-top:8px"><span class="hint">Itens ${brl(p.subtotal_cents)}${p.discount_cents ? ` − desconto ${brl(p.discount_cents)}` : ''}</span><b class="num" style="font-size:20px">${brl(p.total_cents)}</b></div>`;
      const u = $('#useS', m.el); if (u) u.onchange = () => { st.use = u.checked; preview(); };
      if (rows.length === 1) rows[0].amount = total; drawPays();
    } catch (x) { $('#pv', m.el).innerHTML = `<p class="hint">${esc(x.message)}</p>`; }
  };
  const f = $('#cF', m.el), num = v => { const n = parseMoney(v); return Number.isNaN(n) || n === null ? 0 : n; };
  f.discount.onchange = () => { st.discount = num(f.discount.value); preview(); };
  $('#addP', m.el).onclick = () => { const paid = rows.reduce((a, r) => a + (r.amount || 0), 0); rows.push({ method: 'cash', amount: Math.max(0, total - paid) }); drawPays(); };
  $('[data-ok]', m.el).onclick = async ev => {
    const btn = ev.currentTarget; if (rows.some(r => Number.isNaN(r.amount))) return toast('Valor de pagamento inválido', { tone: 'error' });
    busy(btn, true);
    try { const r = await post(`/barber/tickets/${t.id}/close`, { discount_cents: st.discount, tip_cents: st.tip, use_subscription: st.use, payments: total ? rows.map(r => ({ method: r.method, amount_cents: r.amount })) : [] }); toast(`Atendimento finalizado · ${brl(r.total_cents)}`); m.close(); changed(); done(); }
    catch (x) { toastError(x); } finally { busy(btn, false); }
  };
  preview();
}

/* ---------- página ---------- */
export default async function render({ root, query, app, route }) {
  let S; try { S = await setup(true); } catch (e) { root.innerHTML = errorBox(e, false); return; }
  const TABS = [['fila', 'Fila de hoje', 'scissors'], ['comandas', 'Comandas', 'file-text'], ['clube', 'Clube', 'star'], ['retorno', 'Clientes sumidos', 'history'], ...(S.can.finance ? [['comissoes', 'Comissões', 'dollar-sign'], ['indicadores', 'Indicadores', 'bar-chart']] : []), ['barbeiros', 'Barbeiros', 'id-card']];
  const st = { tab: TABS.some(t => t[0] === query.get('aba')) ? query.get('aba') : 'fila', mine: !!S.me_barber_id, date: S.today, days: 30, sst: 'active', from: S.today.slice(0, 8) + '01', to: S.today };
  root.innerHTML = `<div class="ph"><div><h2>${esc(app.label(route))}</h2><p>Atendimentos do dia, comandas, clube de assinatura, comissões e clientes que não voltam.</p></div>
    <div class="actions">${S.can.operate ? `<button class="btn primary" id="nT">${icon('plus')}Novo atendimento</button>` : ''}</div></div>
    <div class="seg fin-tabs" style="margin-bottom:18px">${TABS.map(([k, t, ic]) => `<button data-tab="${k}">${icon(ic)}${t}</button>`).join('')}</div><div id="bbB">${skeleton(6)}</div>`;
  const box = $('#bbB', root);
  async function show() {
    $$('[data-tab]', root).forEach(b => b.classList.toggle('on', b.dataset.tab === st.tab));
    history.replaceState(null, '', `#/${route.path}?aba=${st.tab}`);
    try { S = await setup(true); await ({ fila, comandas, clube, retorno, comissoes, indicadores, barbeiros })[st.tab](); } catch (e) { box.innerHTML = errorBox(e); const r = $('[data-retry]', box); if (r) r.onclick = show; }
  }
  // Benefício do clube no ciclo (quem pode usar o plano hoje)
  const clubB = c => c ? (c.available ? badge(c.left === null ? 'Clube · ilimitado' : `Clube · ${c.left} de ${c.uses_per_month} no ciclo`, 'success') : badge('Clube · usos do ciclo esgotados', 'warning')) : '';
  let tick = null;   // atualização automática da fila
  async function fila() {
    clearTimeout(tick);
    const isToday = st.date === S.today;
    const [r, H] = await Promise.all([get('/barber/day?date=' + st.date), isToday ? get('/barber/today') : null]), ME = S.me_barber_id, mine = st.mine && ME;
    if (st.tab !== 'fila' || !box.isConnected) return;
    // visão do barbeiro: os atendimentos dele + quem chegou sem barbeiro definido
    let tickets = mine ? r.tickets.filter(t => t.barber_id === ME || (t.status === 'waiting' && !t.barber_id)) : r.tickets;
    let appts = mine ? r.appointments.filter(a => a.barber_id === ME) : r.appointments;
    // filtro vindo do painel Hoje: só quem tem benefício do clube disponível
    if (st.onlyClub) { tickets = tickets.filter(t => !['waiting', 'in_service'].includes(t.status) || (t.club && t.club.available)); appts = appts.filter(a => a.club && a.club.available); }
    const by = s => tickets.filter(t => t.status === s), closed = by('closed'), canceled = by('canceled');
    const items = t => t.items.map(i => esc(i.name)).join(' + ') || 'sem serviço';
    const start = async (t, barber, force) => {
      try { await post(`/barber/tickets/${t.id}/start`, { barber_id: barber, force }); }
      catch (x) { if (x.status === 409 && /já foi chamado/.test(x.message)) { toastError(x); return fila(); } throw x; }   // outro barbeiro chamou antes: só atualiza a fila
      toast('Atendimento iniciado'); fila();
    };
    const card = t => `<div class="crm-card click" data-tk="${t.id}" tabindex="0"><div class="row" style="justify-content:space-between;gap:6px"><b>${t.position ? `${t.position}º · ` : ''}${esc(t.customer_name)}</b><span class="hint">nº ${t.number}</span></div>
      ${t.club ? `<div>${clubB(t.club)}</div>` : ''}
      <span class="hint">${items(t)}${t.appointment_id ? ' · agendado' : ''}</span>${!mine ? `<span class="hint">${icon('scissors')} ${esc(t.barber || 'Sem barbeiro definido')}${t.chair ? ' · ' + esc(t.chair) : ''}</span>` : !t.barber_id ? '<span class="hint">Sem barbeiro definido</span>' : ''}${t.notes ? `<span class="hint">${esc(t.notes)}</span>` : ''}
      <div class="row" style="gap:4px;justify-content:space-between;margin-top:4px"><span class="hint">${t.status === 'in_service' ? `iniciou ${hm(t.started_at)}${t.started_by_name ? ' · chamado por ' + esc(t.started_by_name) : ''}` : 'chegou ' + hm(t.queued_at)}</span><span class="num">${brl(t.total_cents)}</span></div>
      ${S.can.operate ? `<div class="row" style="gap:4px;margin-top:6px">${t.status === 'waiting' ? `<button class="btn primary sm" data-go="${t.id}">Chamar</button><span class="grow"></span><button class="btn ghost sm" data-mv="${t.id}|up" aria-label="Subir na fila" title="Subir na fila">${icon('chevron-up')}</button><button class="btn ghost sm" data-mv="${t.id}|down" aria-label="Descer na fila" title="Descer na fila">${icon('chevron-down')}</button>` : `<button class="btn primary sm" data-cl="${t.id}">Finalizar</button>`}</div>` : ''}</div>`;
    // Painel Hoje: próximo da fila, benefícios do clube disponíveis e cadeiras livres (cada um abre o registro filtrado)
    const hoje = H ? `<div class="grid" style="margin-bottom:14px;grid-template-columns:repeat(auto-fit,minmax(min(100%,190px),1fr))">
      <div class="card kpi click" ${H.next ? `data-tk="${H.next.id}"` : ''} tabindex="0"><div class="l">Próximo da fila</div><div class="v" style="font-size:18px">${H.next ? esc(H.next.customer_name) : 'Ninguém aguardando'}</div><div class="hint">${H.next ? `${H.waiting} aguardando · chegou ${hm(H.next.queued_at)}${H.next.club && H.next.club.available ? ' · tem clube' : ''}` : S.can.operate ? '<a href="#" id="hNew">Registrar a primeira chegada</a>' : ''}</div></div>
      <div class="card kpi click" id="hClub" tabindex="0"><div class="l">Benefícios do clube disponíveis</div><div class="v num">${H.benefits.length}</div><div class="hint">${H.benefits.length ? H.benefits.slice(0, 3).map(x => esc(x.name)).join(', ') + (H.benefits.length > 3 ? '…' : '') : 'Ninguém da fila ou da agenda de hoje com uso disponível'}</div></div>
      <div class="card kpi click" id="hChairs" tabindex="0"><div class="l">Cadeiras livres</div><div class="v num">${H.free_chairs} de ${H.chairs.length}</div><div class="hint">${H.chairs.filter(c => c.free).map(c => esc(c.chair || c.barber)).join(', ') || 'Todas ocupadas'}</div></div></div>` : '';
    const canCall = S.can.operate && isToday && (ME || activeBarbers(S).length);
    box.innerHTML = `${hoje}<div class="toolbar">${ME ? `<div class="seg"><button data-mine="1" class="${mine ? 'on' : ''}">Meus atendimentos</button><button data-mine="0" class="${mine ? '' : 'on'}">Todos os barbeiros</button></div>` : ''}<input class="input" type="date" id="dd" value="${st.date}" style="width:auto"><button class="btn secondary sm" id="dT">Hoje</button>
        ${st.onlyClub ? `<button class="btn secondary sm" id="clrF">${icon('x')}Só clube</button>` : ''}<span class="grow"></span>
        <span class="hint" title="A fila atualiza sozinha a cada 20 segundos">Atualizado às ${hm(r.updated_at)}</span><button class="btn ghost sm" id="rf" aria-label="Atualizar agora">${icon('rotate-ccw')}</button>
        ${canCall ? `<button class="btn primary sm" id="cN">${icon('scissors')}Chamar próximo</button>` : ''}</div>
      <p class="hint" style="margin:-4px 0 10px">${closed.length} finalizado(s) · ${brl(closed.reduce((a, t) => a + t.total_cents, 0))}</p>
      <div class="crm-board">
        <div class="crm-col"><header><b>Agendados</b><span class="hint">${appts.length}</span></header>${appts.map(a => `<div class="crm-card" style="cursor:default"><b>${esc(a.starts_at.slice(11))} · ${esc(a.customer || 'Sem cliente')}</b>${a.club ? `<div>${clubB(a.club)}</div>` : ''}<span class="hint">${esc(a.service || 'Atendimento')}${mine ? '' : ' · ' + esc(a.barber)}</span>${S.can.operate && a.customer ? `<div class="row" style="gap:4px;margin-top:6px"><button class="btn secondary sm" data-ar="${a.id}">Cliente chegou</button>${wa(a.phone, '') ? `<a class="btn secondary sm" target="_blank" rel="noopener" href="${wa(a.phone, `Olá, ${(a.customer || '').split(' ')[0]}! Confirmando seu horário hoje às ${a.starts_at.slice(11)} com ${a.barber}.`)}">Confirmar</a>` : ''}</div>` : ''}</div>`).join('') || '<p class="hint" style="padding:6px">Nenhum horário marcado.</p>'}</div>
        <div class="crm-col"><header><b>Aguardando</b><span class="hint">${by('waiting').length}</span></header>${by('waiting').map(card).join('') || '<p class="hint" style="padding:6px">Ninguém aguardando.</p>'}</div>
        <div class="crm-col"><header><b>${mine ? 'Atendendo agora' : 'Em atendimento'}</b><span class="hint">${by('in_service').length}</span></header>${by('in_service').map(card).join('') || '<p class="hint" style="padding:6px">Nenhum.</p>'}</div></div>
      ${closed.length || canceled.length ? `<details style="margin-top:10px" open><summary class="hint">Finalizados (${closed.length})${canceled.length ? ` e cancelados (${canceled.length})` : ''}</summary><div class="list">${[...closed, ...canceled].map(t => `<div class="click" data-tk="${t.id}"><span class="t1">nº ${t.number} · ${esc(t.customer_name)}<br><span class="hint">${mine ? '' : esc(t.barber || '') + ' · '}${items(t)}</span></span>${badge(t.status === 'closed' ? 'Finalizado' : 'Cancelado', t.status === 'closed' ? 'success' : 'neutral')}<b class="num">${brl(t.total_cents)}</b></div>`).join('')}</div></details>` : ''}
      ${!tickets.length && !appts.length ? empty('scissors', mine ? 'Nenhum atendimento seu hoje ainda' : 'Nenhum atendimento hoje ainda', 'Use "Novo atendimento" para quem chegar sem horário. Os horários da Agenda aparecem aqui para marcar a chegada.') : ''}`;
    $$('[data-mine]', box).forEach(b => b.onclick = () => { st.mine = b.dataset.mine === '1'; fila(); });
    $('#dd', box).onchange = e => { if (e.target.value) { st.date = e.target.value; fila(); } };
    $('#dT', box).onclick = () => { st.date = S.today; fila(); };
    $$('[data-tk]', box).forEach(el => { const go = () => openTicket(S, el.dataset.tk, fila); el.onclick = e => { if (!e.target.closest('button')) go(); }; el.onkeydown = e => { if (e.key === 'Enter') go(); }; });
    $$('[data-ar]', box).forEach(b => b.onclick = async () => { try { await post('/barber/tickets', { appointment_id: b.dataset.ar }); toast('Cliente chegou'); fila(); } catch (x) { toastError(x); } });
    $$('[data-go]', box).forEach(b => b.onclick = async () => {
      const t = tickets.find(x => x.id === b.dataset.go);
      const busyMsg = async x => x.status === 409 && /atendendo/.test(x.message) && await confirmDialog({ title: 'Atendimento em andamento', message: x.message + '. Iniciar mesmo assim?', confirm: 'Iniciar' });
      // o barbeiro logado inicia o atendimento para ele mesmo; quem não é barbeiro escolhe o barbeiro
      if (ME && (mine || t.barber_id === ME)) { try { await start(t, ME); } catch (x) { if (await busyMsg(x)) start(t, ME, true).catch(toastError); else if (!/atendendo/.test(x.message)) toastError(x); } return; }
      const m = modal({ title: `Iniciar atendimento · ${t.customer_name}`, size: 'sm', body: `<label class="field"><span>Barbeiro</span><select class="select" id="gb">${opts(activeBarbers(S).map(x => [x.id, x.name]), t.barber_id || (activeBarbers(S)[0] || {}).id)}</select></label>`, actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn primary" data-ok>Iniciar</button>' });
      $('[data-ok]', m.el).onclick = async () => { const bb = $('#gb', m.el).value; try { await start(t, bb); m.close(); } catch (x) { if (await busyMsg(x)) { try { await start(t, bb, true); m.close(); } catch (y) { toastError(y); } } else toastError(x); } };
    });
    $$('[data-cl]', box).forEach(b => b.onclick = () => closeTicket(S, tickets.find(x => x.id === b.dataset.cl), fila));
    // organizar a fila (atendente)
    $$('[data-mv]', box).forEach(b => b.onclick = async e => { e.stopPropagation(); const [id, dir] = b.dataset.mv.split('|'); try { await post(`/barber/tickets/${id}/move`, { dir }); fila(); } catch (x) { toastError(x); } });
    // chamar o próximo: o barbeiro logado chama para ele; quem não é barbeiro escolhe a cadeira
    const call = async (barber, force) => { const r2 = await post('/barber/call-next', { barber_id: barber, force }); toast(`Chamado: ${r2.customer_name}${r2.club && r2.club.available ? ' · tem clube' : ''}`, { tone: 'success' }); fila(); };
    const cN = $('#cN', box); if (cN) cN.onclick = async () => {
      const busyAsk = async (x, b2) => { if (x.status === 409 && /atendendo/.test(x.message) && await confirmDialog({ title: 'Atendimento em andamento', message: esc(x.message) + '. Chamar o próximo mesmo assim?', confirm: 'Chamar' })) return call(b2, true); if (x.status === 409 || x.status === 404) { toastError(x); return fila(); } toastError(x); };
      if (ME) { busy(cN, true); try { await call(ME); } catch (x) { await busyAsk(x, ME); } finally { busy(cN, false); } return; }
      const m = modal({ title: 'Chamar próximo', size: 'sm', body: `<label class="field"><span>Barbeiro (cadeira)</span><select class="select" id="cb">${opts(activeBarbers(S).map(x => [x.id, x.chair ? `${x.name} · ${x.chair}` : x.name]), (activeBarbers(S)[0] || {}).id)}</select></label>`, actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn primary" data-ok>Chamar</button>' });
      $('[data-ok]', m.el).onclick = async () => { const bb = $('#cb', m.el).value; try { await call(bb); m.close(); } catch (x) { m.close(); await busyAsk(x, bb); } };
    };
    const rf = $('#rf', box); if (rf) rf.onclick = () => fila();
    const clr = $('#clrF', box); if (clr) clr.onclick = () => { st.onlyClub = false; fila(); };
    const hc = $('#hClub', box); if (hc) hc.onclick = () => { st.onlyClub = true; fila(); };
    const hch = $('#hChairs', box); if (hch) hch.onclick = () => { st.tab = 'barbeiros'; show(); };
    const hn = $('#hNew', box); if (hn) hn.onclick = e => { e.preventDefault(); newTicket(app, fila); };
    // a fila atualiza sozinha enquanto a tela está aberta (sem atrapalhar quem está com uma janela aberta)
    if (isToday) tick = setTimeout(() => { if (box.isConnected && st.tab === 'fila' && !document.querySelector('.modal-backdrop, .drawer, dialog[open]')) fila().catch(() => {}); else if (box.isConnected) tick = setTimeout(() => fila().catch(() => {}), 20000); }, 20000);
  }
  async function comandas() {
    const r = await get(`/barber/tickets?from=${st.from}&to=${st.to}`);
    box.innerHTML = `<div class="toolbar"><input class="input" type="date" id="f1" value="${st.from}" style="width:auto"><span class="hint">até</span><input class="input" type="date" id="f2" value="${st.to}" style="width:auto"><span class="grow"></span><span class="hint">${r.rows.length} comanda(s) · ${brl(r.rows.reduce((a, t) => a + t.total_cents, 0))}</span></div>
      ${r.rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Nº</th><th>Data</th><th>Cliente</th><th class="hm">Barbeiro</th><th class="hm">Itens</th><th class="hm">Pagamento</th><th>Total</th></tr></thead><tbody>${r.rows.map(t => `<tr class="click" data-tk="${t.id}"><td class="num">${t.number}</td><td>${fmtDateFull(t.day)}</td><td>${esc(t.customer_name)}</td><td class="hm">${esc(t.barber || '')}</td><td class="hm">${t.items.map(i => esc(i.name) + (i.covered ? ' (clube)' : '')).join(', ')}</td><td class="hm">${t.payments.map(p => esc(S.methods[p.method])).join(' + ') || '—'}</td><td class="num">${brl(t.total_cents)}</td></tr>`).join('')}</tbody></table></div>` : empty('file-text', 'Nenhuma comanda fechada no período')}`;
    const ch = () => { const a = $('#f1', box).value, b = $('#f2', box).value; if (a && b) { st.from = a; st.to = b; comandas(); } };
    $('#f1', box).onchange = ch; $('#f2', box).onchange = ch;
    $$('[data-tk]', box).forEach(tr => tr.onclick = () => openTicket(S, tr.dataset.tk, comandas));
  }
  async function clube() {
    const r = await get('/barber/subscriptions?status=' + st.sst), plans = S.plans, svc = id => (S.services.find(s => s.id === id) || {}).name || 'serviço';
    box.innerHTML = `<section class="card" style="margin-bottom:14px"><div class="card-h"><h3>Planos</h3>${S.can.settings ? `<button class="btn secondary sm" id="nPl">${icon('plus')}Novo plano</button>` : ''}</div>
        <div class="list">${plans.map(p => `<div${S.can.settings ? ` class="click" data-pl="${p.id}"` : ''}><span class="t1"><b>${esc(p.name)}</b><br><span class="hint">${p.uses_per_month ? p.uses_per_month + ' uso(s) por ciclo' : 'Uso ilimitado'} · ${p.service_ids.map(svc).map(esc).join(', ')} · ${p.subscribers} assinante(s)</span>
          ${p.pending ? `<br><span class="hint">${icon('clock')} A partir de ${p.pending.from.split('-').reverse().join('/')}: ${brl(p.pending.price_cents)}/mês · ${p.pending.uses_per_month ? p.pending.uses_per_month + ' uso(s)' : 'ilimitado'} · ${p.pending.service_ids.map(svc).map(esc).join(', ')}</span>` : ''}</span>
          ${p.pending ? badge('Muda no próximo ciclo', 'warning') : ''}${p.archived_at ? badge('Arquivado', 'neutral') : ''}<b class="num">${brl(p.price_cents)}/mês</b></div>`).join('') || '<p class="hint">Crie um plano (ex.: "Corte ilimitado", R$ 89,90/mês) para vender assinaturas.</p>'}</div></section>
      <div class="toolbar"><select class="select" id="ss" style="width:auto">${opts([['active', 'Assinaturas ativas'], ['canceled', 'Canceladas']], st.sst)}</select><span class="grow"></span>
        ${S.can.finance && S.can.fin_module && st.sst === 'active' ? `<button class="btn secondary" id="gC">Gerar cobranças de ${r.month.split('-').reverse().join('/')}</button>` : ''}${S.can.operate ? `<button class="btn primary" id="nS">${icon('plus')}Nova assinatura</button>` : ''}</div>
      ${r.rows.length ? `<div class="list card">${r.rows.map(s => `<div><span class="t1"><b>${esc(s.customer)}</b><br><span class="hint">${esc(s.plan)} · desde ${fmtDateFull(s.started_on)}${s.status === 'active' ? ` · usou ${s.used}${s.uses_per_month ? '/' + s.uses_per_month : ''} este mês` : s.cancel_reason ? ' · ' + esc(s.cancel_reason) : ''}</span></span>
          ${s.status === 'active' ? (s.charged ? badge('Cobrado no mês', 'success') : badge('Mês não cobrado', 'warning')) : badge('Cancelada', 'neutral')}<b class="num">${brl(s.price_cents)}</b>${s.status === 'active' && S.can.operate ? `<button class="btn secondary sm" data-sc="${s.id}">Cancelar</button>` : ''}</div>`).join('')}</div>`
        : empty('star', st.sst === 'active' ? 'Nenhuma assinatura ativa' : 'Nenhuma assinatura cancelada', 'Clientes do clube usam os serviços do plano sem pagar na comanda (até o limite do mês).')}
      <p class="hint" style="margin-top:8px">A mensalidade não é debitada automaticamente: "Gerar cobranças" cria as contas a receber do mês no Financeiro, uma por assinatura. O cliente pode cancelar a qualquer momento.</p>`;
    $('#ss', box).onchange = e => { st.sst = e.target.value; clube(); };
    const gC = $('#gC', box); if (gC) gC.onclick = async () => { if (!await confirmDialog({ title: 'Gerar cobranças do mês', message: `Cria uma conta a receber para cada assinatura ativa ainda não cobrada em ${r.month.split('-').reverse().join('/')}. Nada é debitado do cliente.`, confirm: 'Gerar' })) return; try { const x = await post('/barber/subscriptions/charge', { month: r.month }); toast(x.charges ? `${x.charges} cobrança(s) · ${brl(x.total_cents)}` : 'Todas já estavam cobradas'); clube(); } catch (y) { toastError(y); } };
    $$('[data-sc]', box).forEach(b => b.onclick = () => {
      const m = modal({ title: 'Cancelar assinatura', body: '<p class="hint">O cliente deixa de ter os serviços inclusos a partir de agora. Cobranças já geradas continuam no Financeiro.</p><label class="field" style="margin-top:8px"><span>Motivo</span><input class="input" id="cr" maxlength="300"></label>', actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn primary" data-ok>Cancelar assinatura</button>' });
      $('[data-ok]', m.el).onclick = async () => { try { await post(`/barber/subscriptions/${b.dataset.sc}/cancel`, { reason: $('#cr', m.el).value }); m.close(); clube(); } catch (x) { toastError(x); } };
    });
    const nS = $('#nS', box); if (nS) nS.onclick = () => {
      const act = plans.filter(p => !p.archived_at); if (!act.length) return toast('Crie um plano primeiro', { tone: 'error' });
      const m = modal({ title: 'Nova assinatura do clube', body: `<div id="cP"></div><label class="field" style="margin-top:10px"><span>Plano</span><select class="select" id="sp">${opts(act.map(p => [p.id, `${p.name} · ${brl(p.price_cents)}/mês`]), act[0].id)}</select></label>`, actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Assinar</button>' });
      const pick = customerPicker($('#cP', m.el), S);
      $('[data-ok]', m.el).onclick = async () => { const c = pick(); if (!c) return toast('Escolha o cliente', { tone: 'error' }); try { await post('/barber/subscriptions', { ...c, plan_id: $('#sp', m.el).value }); toast('Assinatura criada'); m.close(); clube(); } catch (x) { toastError(x); } };
    };
    const planForm = p => {
      const m = modal({ title: p ? 'Editar plano' : 'Novo plano', body: `<form id="pF" class="form-grid" novalidate><label class="field full"><span>Nome *</span><input class="input" name="name" maxlength="80" value="${esc(p ? p.name : '')}" placeholder="Ex.: Corte ilimitado"></label>
        <label class="field"><span>Mensalidade (R$) *</span><input class="input num" name="price" inputmode="decimal" value="${p ? esc(moneyVal(p.pending ? p.pending.price_cents : p.price_cents)) : ''}"></label>
        <label class="field"><span>Usos por mês</span><input class="input num" name="uses" inputmode="numeric" value="${p ? ((p.pending ? p.pending.uses_per_month : p.uses_per_month) || '') : ''}" placeholder="Vazio = ilimitado"></label>
        <div class="field full"><span>Serviços inclusos *</span><div class="row" style="gap:10px;flex-wrap:wrap">${S.services.map(s => `<label class="row" style="gap:6px"><input type="checkbox" name="svc" value="${s.id}" ${p && (p.pending ? p.pending.service_ids : p.service_ids).includes(s.id) ? 'checked' : ''}>${esc(s.name)}</label>`).join('') || '<span class="hint">Cadastre os serviços na Agenda.</span>'}</div></div>
        ${p && p.subscribers ? `<p class="hint full" style="margin:0">${icon('clock')} Este plano tem ${p.subscribers} assinante(s): mudanças na mensalidade, nos usos e nos serviços valem a partir do próximo ciclo. O ciclo atual segue como foi vendido.</p>` : ''}</form>`,
        actions: `${p ? `<button class="btn secondary" data-arch>${p.archived_at ? 'Restaurar' : 'Arquivar'}</button><span class="grow"></span>` : ''}<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Salvar</button>` });
      const ar = $('[data-arch]', m.el); if (ar) ar.onclick = async () => { try { await put('/barber/plans/' + p.id, { archive: !p.archived_at }); m.close(); show(); } catch (x) { toastError(x); } };
      $('[data-ok]', m.el).onclick = async () => {
        const f = $('#pF', m.el), price = parseMoney(f.price.value); if (!price || Number.isNaN(price)) return toast('Informe a mensalidade', { tone: 'error' });
        const b = { name: f.name.value, price_cents: price, uses_per_month: f.uses.value || null, service_ids: $$('[name=svc]:checked', f).map(i => i.value) };
        try { const r2 = p ? await put('/barber/plans/' + p.id, b) : await post('/barber/plans', b); toast(r2.applies_from ? `Plano salvo. As regras novas valem a partir de ${r2.applies_from.split('-').reverse().join('/')}` : 'Plano salvo', { tone: 'success' }); m.close(); show(); } catch (x) { toastError(x); }
      };
    };
    const nPl = $('#nPl', box); if (nPl) nPl.onclick = () => planForm(null);
    $$('[data-pl]', box).forEach(el => el.onclick = () => planForm(plans.find(p => p.id === el.dataset.pl)));
  }
  async function retorno() {
    const r = await get('/barber/lost?days=' + st.days);
    box.innerHTML = `<div class="toolbar"><span class="hint">Sem voltar há mais de</span><select class="select" id="ld" style="width:auto">${opts([[30, '30 dias'], [45, '45 dias'], [60, '60 dias'], [90, '90 dias']], st.days)}</select><span class="grow"></span><span class="hint">${r.rows.length} cliente(s)</span></div>
      ${r.rows.length ? `<div class="list card">${r.rows.map(c => { const w = wa(c.phone, `Olá, ${c.name.split(' ')[0]}! Faz um tempinho que você não aparece por aqui. Bora dar um trato no visual? Responda esta mensagem para agendar.`);
        return `<div><span class="t1"><b>${esc(c.name)}</b><br><span class="hint">última visita ${fmtDateFull(c.last_visit)} · ${c.visits} visita(s)${c.barber ? ' · ' + esc(c.barber) : ''}</span></span>${w ? `<a class="btn secondary sm" target="_blank" rel="noopener" href="${w}">Chamar no WhatsApp</a>` : '<span class="hint">sem WhatsApp</span>'}</div>`; }).join('')}</div>`
        : empty('history', 'Nenhum cliente sumido', 'Clientes com comanda fechada que não voltaram no período aparecem aqui.')}`;
    $('#ld', box).onchange = e => { st.days = +e.target.value; retorno(); };
  }
  async function comissoes() {
    const r = await get('/barber/payouts');
    box.innerHTML = `<section class="card" style="margin-bottom:14px"><div class="card-h"><h3>A pagar</h3></div>
      <div class="list">${r.pending.map(p => `<div><span class="t1"><b>${esc(p.name)}</b><br><span class="hint">${p.items} item(ns)</span></span><b class="num">${brl(p.amount_cents)}</b><button class="btn primary sm" data-pay="${p.id}">Pagar</button></div>`).join('') || '<p class="hint">Nada pendente. Defina a comissão de cada barbeiro na aba Barbeiros.</p>'}</div></section>
      <section class="card"><div class="card-h"><h3>Pagos</h3></div><div class="list">${r.paid.map(p => `<div><span class="t1">${esc(p.name)} <span class="hint">· até ${fmtDateFull(p.until_date)}</span></span><span class="hint">${fmtDateTime(p.created_at)}</span><b class="num">${brl(p.amount_cents)}</b></div>`).join('') || '<p class="hint">Nenhum.</p>'}</div></section>`;
    $$('[data-pay]', box).forEach(b => b.onclick = async () => {
      const p = r.pending.find(x => x.id === b.dataset.pay);
      if (!await confirmDialog({ title: 'Pagar comissão', message: `Pagar ${brl(p.amount_cents)} para ${p.name}?${S.can.fin_module ? ' A despesa paga será lançada no Financeiro.' : ''}`, confirm: 'Pagar' })) return;
      try { await post('/barber/payouts', { barber_id: p.id, until: r.until }); toast('Pago'); comissoes(); } catch (x) { toastError(x); }
    });
  }
  async function indicadores() {
    const r = await get(`/barber/indicators?from=${st.from}&to=${st.to}`);
    box.innerHTML = `<div class="toolbar"><input class="input" type="date" id="f1" value="${st.from}" style="width:auto"><span class="hint">até</span><input class="input" type="date" id="f2" value="${st.to}" style="width:auto"></div>
      <div class="grid g4" style="margin-bottom:14px">${[['Faturamento', brl(r.revenue_cents)], ['Atendimentos', r.tickets], ['Ticket médio', brl(r.avg_ticket_cents)], ['Espera média', r.avg_wait_min === null ? '—' : r.avg_wait_min + ' min'], ['Clientes atendidos', r.customers], ['Descontos', brl(r.discounts_cents)], ['Clube', `${r.club_active} · ${brl(r.club_monthly_cents)}/mês`]].map(([l, v]) => `<div class="card kpi"><div class="l">${l}</div><div class="v num" style="font-size:20px">${v}</div></div>`).join('')}</div>
      ${r.by_barber.length ? `<div class="table-wrap" style="margin-bottom:14px"><table class="t"><thead><tr><th>Barbeiro</th><th>Atendimentos</th><th>Serviços</th><th class="hm">Produtos</th><th class="hm">Comissão</th></tr></thead><tbody>${r.by_barber.map(b => `<tr><td><b style="font-weight:550">${esc(b.name)}</b></td><td class="num">${b.tickets}</td><td class="num">${brl(b.services_cents)}</td><td class="num hm">${brl(b.products_cents)}</td><td class="num hm">${brl(b.commission_cents)}</td></tr>`).join('')}</tbody></table></div>` : empty('bar-chart', 'Sem atendimentos no período')}
      ${(u => `<section class="card" style="margin-bottom:14px"><div class="card-h"><h3>Utilizações do clube por assinante ativo</h3><span class="hint">${fmtDateFull(r.from)} a ${fmtDateFull(r.to)}${u.unit ? ' · ' + esc(u.unit) : ''}</span></div>
        <div class="row" style="gap:16px;flex-wrap:wrap;align-items:baseline"><b class="num" style="font-size:22px">${u.per_subscriber === null ? '<span class="nb">sem base no período</span>' : u.per_subscriber.toLocaleString('pt-BR')}</b><span class="hint">${u.uses} utilização(ões) ÷ ${u.subscribers} assinante(s) ativo(s) no período</span></div>
        ${u.origin.length ? `<details style="margin-top:8px"><summary class="hint">Comandas de origem (${u.origin.length})</summary><div class="list">${u.origin.map(o => `<div class="click" data-tk="${o.id}"><span class="t1">nº ${o.number} · ${esc(o.customer_name)}<br><span class="hint">${fmtDateFull(o.day)}${o.plan ? ' · ' + esc(o.plan) : ''}</span></span><span class="num">${o.uses}×</span></div>`).join('')}</div></details>` : ''}</section>`)(r.club_usage)}
      ${r.top.length ? `<section class="card"><div class="card-h"><h3>Mais vendidos</h3></div><div class="list">${r.top.map(x => `<div><span class="t1">${esc(x.name)} <span class="hint">· ${x.kind === 'service' ? 'serviço' : 'produto'}</span></span><span class="num hint">${x.qty}×</span><b class="num">${brl(x.total_cents)}</b></div>`).join('')}</div></section>` : ''}
      <p class="hint" style="margin-top:8px">Faturamento = atendimentos finalizados (já sem descontos). Serviços do clube entram com valor zero na comanda; a mensalidade entra pelas cobranças do clube no Financeiro.</p>`;
    const ch = () => { const a = $('#f1', box).value, b = $('#f2', box).value; if (a && b) { st.from = a; st.to = b; indicadores(); } };
    $('#f1', box).onchange = ch; $('#f2', box).onchange = ch;
    $$('[data-tk]', box).forEach(el => el.onclick = () => openTicket(S, el.dataset.tk, indicadores));
  }
  async function barbeiros() {
    const L = S.barbers.filter(b => !b.res_archived);
    box.innerHTML = `<p class="hint" style="margin-bottom:10px">Os barbeiros vêm da Agenda (profissionais). Aqui fica a comissão de cada um. Para cada barbeiro ver os próprios atendimentos, ligue o usuário dele ao profissional na Agenda. A comissão do serviço usa o preço de tabela, inclusive nos cortes do clube.</p>
      ${L.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Barbeiro</th><th>Cadeira</th><th>Comissão em serviços</th><th>Comissão em produtos</th></tr></thead><tbody>${L.map(b => `<tr${S.can.settings ? ` class="click" data-bb="${b.id}"` : ''}><td><b style="font-weight:550">${esc(b.name)}</b></td><td>${esc(b.chair || '—')}</td><td class="num">${pctVal(b.service_bp)}%</td><td class="num">${pctVal(b.product_bp)}%</td></tr>`).join('')}</tbody></table></div>`
        : empty('id-card', 'Nenhum barbeiro', 'Cadastre os barbeiros como profissionais na Agenda.', '<a class="btn primary" href="#/agenda">Abrir a Agenda</a>')}`;
    $$('[data-bb]', box).forEach(tr => tr.onclick = () => {
      const b = S.barbers.find(x => x.id === tr.dataset.bb);
      const m = modal({ title: b.name, size: 'sm', body: `<form id="bF" class="form-grid" novalidate><label class="field full"><span>Cadeira</span><input class="input" name="c" maxlength="40" value="${esc(b.chair || '')}" placeholder="Ex.: Cadeira 1"></label><label class="field"><span>Serviços (%)</span><input class="input num" name="s" inputmode="decimal" value="${pctVal(b.service_bp)}"></label><label class="field"><span>Produtos (%)</span><input class="input num" name="p" inputmode="decimal" value="${pctVal(b.product_bp)}"></label></form>`, actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Salvar</button>' });
      $('[data-ok]', m.el).onclick = async () => { const f = $('#bF', m.el), s = parsePct(f.s.value), p = parsePct(f.p.value); if (Number.isNaN(s) || Number.isNaN(p)) return toast('Comissão de 0 a 100%', { tone: 'error' }); try { await put('/barber/barbers/' + b.id, { service_bp: s, product_bp: p, chair: f.c.value }); m.close(); show(); } catch (x) { toastError(x); } };
    });
  }
  $$('[data-tab]', root).forEach(b => b.onclick = () => { st.tab = b.dataset.tab; show(); });
  const nT = $('#nT', root); if (nT) nT.onclick = () => newTicket(app, () => { if (st.tab === 'fila') fila(); });
  await show();
  if (query.get('novo') === '1' && S.can.operate) newTicket(app, () => { if (st.tab === 'fila') fila(); });
}
