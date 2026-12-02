// BOUT Pet: atendimentos do dia (banho, tosa, consulta...), pets por tutor, carteira de vacinas, lembretes e serviços.
import { get, post, put } from '../api.js';
import { $, $$, esc, icon, empty, errorBox, skeleton, drawer, modal, toast, toastError, busy, opts, badge, fmtDateFull, localToday, confirmDialog } from '../ui.js';

const brl = c => (c === null || c === undefined ? '—' : (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
function parseMoney(v) {
  let s = String(v ?? '').replace(/[R$\s]/g, '').trim(); if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.'); else if ((s.match(/\./g) || []).length > 1) s = s.replace(/\./g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return NaN; const [i, d = ''] = s.split('.'); return Number(i) * 100 + Number((d + '00').slice(0, 2));
}
const moneyVal = c => (c === null || c === undefined ? '' : (c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 }));
const kgVal = g => (g ? (g / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 3 }) : '');
const parseKg = v => { const s = String(v ?? '').trim().replace(',', '.'); if (!s) return null; const n = Number(s); return Number.isFinite(n) && n > 0 && n <= 200 ? Math.round(n * 1000) : NaN; };
const age = m => (m === null || m === undefined ? '' : m < 12 ? `${m} ${m === 1 ? 'mês' : 'meses'}` : `${Math.floor(m / 12)} ano${Math.floor(m / 12) > 1 ? 's' : ''}`);
const wa = (phone, text) => { const d = String(phone || '').replace(/\D/g, ''); if (d.length < 10) return null; return `https://wa.me/${d.length <= 11 ? '55' + d : d}?text=${encodeURIComponent(text)}`; };
const TONE = { scheduled: 'neutral', checked_in: 'accent', in_progress: 'warning', ready: 'success', delivered: 'success', canceled: 'neutral', no_show: 'destructive' };
const COLS = ['scheduled', 'checked_in', 'in_progress', 'ready', 'delivered'];
const ACT = { checked_in: 'Chegou', in_progress: 'Iniciar', ready: 'Pronto', delivered: 'Entregar', canceled: 'Cancelar', no_show: 'Não veio', scheduled: 'Reagendar' };
const changed = () => window.dispatchEvent(new CustomEvent('bout:data'));
let SET = null;
async function setup(force) { if (!SET || force) SET = await get('/pet/setup'); return SET; }

/* ---------- seletor de tutor (clientes) ---------- */
function tutorPicker(el, app, selected) {
  el.innerHTML = `<div class="row" style="gap:6px"><input class="input" type="search" data-q placeholder="Buscar tutor por nome ou telefone" style="flex:1">${app.can('customers.manage') ? `<button type="button" class="btn secondary sm" data-new>${icon('plus')}Novo tutor</button>` : ''}</div>
    <select class="select" name="customer_id" style="margin-top:6px">${selected ? opts([[selected.id, selected.name]], selected.id) : '<option value="">Digite para buscar…</option>'}</select>`;
  const q = $('[data-q]', el), sel = $('select', el); let tm;
  const load = async term => { try { const r = await get('/customers?q=' + encodeURIComponent(term)); sel.innerHTML = r.rows.length ? opts(r.rows.map(c => [c.id, c.name + (c.phone ? ' · ' + c.phone : '')]), sel.value) : '<option value="">Nenhum cliente encontrado</option>'; } catch (x) { toastError(x); } };
  q.oninput = () => { clearTimeout(tm); tm = setTimeout(() => load(q.value.trim()), 250); };
  const nb = $('[data-new]', el); if (nb) nb.onclick = async () => (await import('./clientes.js')).openCustomerForm(app, null, () => load(q.value.trim()));
  if (!selected) load('');
}

/* ---------- pet ---------- */
export async function openPet(app, id = null, onSaved, preset = {}) {
  const S = await setup(true);
  let p = { species: 'dog', ...preset }; if (id) { try { p = await get('/pet/pets/' + id); } catch (x) { return toastError(x); } }
  const M = S.can.manage, dis = M ? '' : 'disabled';
  const d = drawer({ title: id ? p.name : 'Novo pet', body: `<div class="stack">
    <form id="pF" class="form-grid" novalidate>
      <label class="field"><span>Nome *</span><input class="input" name="name" maxlength="80" value="${esc(p.name)}" ${dis}></label>
      <label class="field"><span>Espécie</span><select class="select" name="species" ${dis}>${opts(Object.entries(S.species), p.species)}</select></label>
      <div class="field full"><span>Tutor *</span><div id="tutor"></div></div>
      <label class="field"><span>Raça</span><input class="input" name="breed" maxlength="80" value="${esc(p.breed)}" ${dis}></label>
      <label class="field"><span>Porte</span><select class="select" name="size" ${dis}>${opts([['', '—'], ...Object.entries(S.sizes)], p.size)}</select></label>
      <label class="field"><span>Sexo</span><select class="select" name="sex" ${dis}>${opts([['', '—'], ['m', 'Macho'], ['f', 'Fêmea']], p.sex)}</select></label>
      <label class="field"><span>Nascimento</span><input class="input" type="date" name="birth_date" max="${S.today}" value="${esc(p.birth_date)}" ${dis}></label>
      <label class="field"><span>Peso (kg)</span><input class="input num" name="weight" inputmode="decimal" value="${esc(kgVal(p.weight_g))}" ${dis}></label>
      <label class="field"><span>Castrado</span><select class="select" name="neutered" ${dis}>${opts([['', '—'], ['1', 'Sim'], ['0', 'Não']], p.neutered ?? '')}</select></label>
      <label class="field"><span>Pelagem / cor</span><input class="input" name="coat" maxlength="80" value="${esc(p.coat)}" ${dis}></label>
      <label class="field full"><span>Alergias</span><input class="input" name="allergies" maxlength="1000" value="${esc(p.allergies)}" placeholder="Ex.: shampoo com perfume, frango" ${dis}></label>
      <label class="field full"><span>Temperamento</span><input class="input" name="temperament" maxlength="500" value="${esc(p.temperament)}" placeholder="Ex.: medroso com secador, morde nas patas" ${dis}></label>
      <label class="field full"><span>Observações</span><textarea class="textarea" name="notes" maxlength="4000" ${dis}>${esc(p.notes)}</textarea></label>
    </form>
    ${id ? petDetail(p, S) : ''}</div>`,
    footer: M ? `${id ? `<button class="btn secondary" id="pArc">${icon('archive')}Arquivar</button><span class="grow"></span>` : ''}<button class="btn secondary" data-close>Fechar</button><button class="btn primary" id="pSave">Salvar</button>` : '<button class="btn secondary" data-close>Fechar</button>' });
  const f = $('#pF', d.el);
  if (M) tutorPicker($('#tutor', d.el), app, p.tutor || (p.customer_id && preset.tutor_name ? { id: p.customer_id, name: preset.tutor_name } : null));
  else $('#tutor', d.el).innerHTML = `<p>${esc(p.tutor ? p.tutor.name : '')}</p>`;
  const sv = $('#pSave', d.el);
  if (sv) sv.onclick = async ev => {
    const w = parseKg(f.weight.value); if (Number.isNaN(w)) return toast('Peso inválido', { tone: 'error' });
    const b = { name: f.name.value, species: f.species.value, customer_id: f.customer_id.value || null, breed: f.breed.value, size: f.size.value || null, sex: f.sex.value || null, birth_date: f.birth_date.value || null,
      weight_g: w, neutered: f.neutered.value === '' ? null : f.neutered.value, coat: f.coat.value, allergies: f.allergies.value, temperament: f.temperament.value, notes: f.notes.value };
    busy(ev.currentTarget, true);
    try { if (id) await put('/pet/pets/' + id, b); else await post('/pet/pets', b); toast('Pet salvo'); d.close(); changed(); onSaved && onSaved(); }
    catch (x) { toastError(x); } finally { busy(ev.currentTarget, false); }
  };
  const ar = $('#pArc', d.el);
  if (ar) ar.onclick = async () => { if (!await confirmDialog({ title: 'Arquivar pet', message: 'Sai das listas. O histórico de atendimentos e vacinas fica guardado.', confirm: 'Arquivar' })) return; try { await put('/pet/pets/' + id, { archive: true }); toast('Pet arquivado'); d.close(); changed(); onSaved && onSaved(); } catch (x) { toastError(x); } };
  if (!id) return;
  const reopen = () => { d.close(); openPet(app, id, onSaved); };
  const hb = $('#aHe', d.el);
  if (hb) hb.onclick = () => {
    const m = modal({ title: 'Registrar na carteira', body: `<form id="hF" class="form-grid" novalidate>
      <label class="field"><span>Tipo</span><select class="select" name="kind">${opts(Object.entries(S.health_kinds), 'vaccine')}</select></label>
      <label class="field"><span>Nome *</span><input class="input" name="name" maxlength="120" placeholder="Ex.: V10, Antirrábica"></label>
      <label class="field"><span>Aplicação</span><input class="input" type="date" name="applied_date" value="${localToday()}"></label>
      <label class="field"><span>Próxima dose</span><input class="input" type="date" name="next_date"></label>
      <label class="field full"><span>Veterinário / clínica</span><input class="input" name="vet" maxlength="120"></label>
      <label class="field full"><span>Observações</span><input class="input" name="notes" maxlength="1000"></label></form>`,
      actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Salvar</button>' });
    $('[data-ok]', m.el).onclick = async ev => { const h = $('#hF', m.el); busy(ev.currentTarget, true); try { await post(`/pet/pets/${id}/health`, { kind: h.kind.value, name: h.name.value, applied_date: h.applied_date.value || null, next_date: h.next_date.value || null, vet: h.vet.value, notes: h.notes.value }); toast('Registrado'); m.close(); reopen(); } catch (x) { toastError(x); } finally { busy(ev.currentTarget, false); } };
  };
  $$('[data-harc]', d.el).forEach(b => b.onclick = async () => { if (!await confirmDialog({ title: 'Retirar registro', message: 'O registro deixa de aparecer na carteira. Fica guardado na auditoria.', confirm: 'Retirar', tone: 'destructive' })) return; try { await post(`/pet/health/${b.dataset.harc}/archive`); reopen(); } catch (x) { toastError(x); } });
  const kb = $('#aPk', d.el);
  if (kb) kb.onclick = () => {
    const m = modal({ title: 'Vender pacote', body: `<form id="kF" class="form-grid" novalidate>
      <label class="field full"><span>Pacote *</span><input class="input" name="name" maxlength="120" placeholder="Ex.: 4 banhos no mês"></label>
      <label class="field"><span>Serviço</span><select class="select" name="service_id">${opts([['', '—'], ...S.services.filter(s => !s.archived_at).map(s => [s.id, s.name])], '')}</select></label>
      <label class="field"><span>Sessões *</span><input class="input num" name="total_sessions" inputmode="numeric" value="4"></label>
      <label class="field"><span>Valor (R$)</span><input class="input num" name="price" inputmode="decimal"></label>
      <label class="field"><span>Validade</span><input class="input" type="date" name="valid_until"></label>
      ${S.can.finance ? `<label class="field full"><span>Financeiro</span><select class="select" name="charge">${opts([['', 'Não lançar'], ['open', 'Lançar a receber'], ['paid', 'Lançar como recebido']], 'paid')}</select></label>
      ${S.accounts.length ? `<label class="field full"><span>Conta</span><select class="select" name="account_id">${opts(S.accounts.map(a => [a.id, a.name]), '')}</select></label>` : ''}` : ''}</form>`,
      actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Salvar</button>' });
    $('[data-ok]', m.el).onclick = async ev => {
      const k = $('#kF', m.el), price = parseMoney(k.price.value); if (Number.isNaN(price)) return toast('Valor inválido', { tone: 'error' });
      const ch = k.charge ? k.charge.value : '';
      busy(ev.currentTarget, true);
      try { await post(`/pet/pets/${id}/packages`, { name: k.name.value, service_id: k.service_id.value || null, total_sessions: k.total_sessions.value, price_cents: price || 0, valid_until: k.valid_until.value || null, charge: !!ch, paid: ch === 'paid', account_id: k.account_id ? k.account_id.value : null }); toast('Pacote registrado'); m.close(); reopen(); }
      catch (x) { toastError(x); } finally { busy(ev.currentTarget, false); }
    };
  };
  $$('[data-kcan]', d.el).forEach(b => b.onclick = async () => { if (!await confirmDialog({ title: 'Cancelar pacote', message: 'As sessões restantes deixam de poder ser usadas. Se houver valor a devolver, faça o estorno no financeiro.', confirm: 'Cancelar pacote', tone: 'destructive' })) return; try { await post(`/pet/packages/${b.dataset.kcan}/cancel`); reopen(); } catch (x) { toastError(x); } });
  const nv = $('#aVi', d.el); if (nv) nv.onclick = () => { d.close(); openVisit(app, null, onSaved, { pet_id: id }); };
}
function petDetail(p, S) {
  const M = S.can.manage, link = p.tutor && wa(p.tutor.phone, `Olá, ${p.tutor.name}! Aqui é do petshop, sobre o(a) ${p.name}.`);
  return `<section class="card"><div class="card-h"><h3>Tutor</h3>${link ? `<a class="btn secondary sm" href="${link}" target="_blank" rel="noopener">${icon('mail')}WhatsApp</a>` : ''}</div>
      <p><b>${esc(p.tutor.name)}</b>${p.tutor.phone ? ` · ${esc(p.tutor.phone)}` : ''}${p.age_months !== null ? ` · <span class="hint">${S.species[p.species]}, ${age(p.age_months)}</span>` : ''}</p>
      ${p.siblings.length ? `<p class="hint">Outros pets do tutor: ${p.siblings.map(s => esc(s.name)).join(', ')}</p>` : ''}</section>
    <section class="card"><div class="card-h"><h3>Carteira de vacinas e cuidados</h3>${M ? `<button class="btn secondary sm" id="aHe">${icon('plus')}Registrar</button>` : ''}</div>
      <div class="list">${p.health.map(h => `<div><span class="t1">${badge(h.kind_label, 'neutral')} ${esc(h.name)}<br><span class="hint">aplicada ${fmtDateFull(h.applied_date)}${h.vet ? ' · ' + esc(h.vet) : ''}</span></span>${h.next_date ? badge((h.overdue ? 'Vencida ' : 'Próxima ') + fmtDateFull(h.next_date), h.overdue ? 'destructive' : h.due_soon ? 'warning' : 'neutral') : ''}${M ? `<button class="icon-btn" data-harc="${h.id}" aria-label="Retirar">${icon('trash')}</button>` : ''}</div>`).join('') || '<p class="hint">Nada registrado.</p>'}</div></section>
    <section class="card"><div class="card-h"><h3>Pacotes</h3>${S.can.settings ? `<button class="btn secondary sm" id="aPk">${icon('plus')}Vender pacote</button>` : ''}</div>
      <div class="list">${p.packages.map(k => `<div><span class="t1">${esc(k.name)}${k.service ? ` <span class="hint">· ${esc(k.service)}</span>` : ''}<br><span class="hint">${k.used_sessions} de ${k.total_sessions} usadas${k.valid_until ? ' · válido até ' + fmtDateFull(k.valid_until) : ''}</span></span>${badge(k.status === 'active' ? `${k.total_sessions - k.used_sessions} restante(s)` : k.status === 'finished' ? 'Concluído' : 'Cancelado', k.status === 'active' ? 'success' : 'neutral')}${k.status === 'active' && S.can.settings ? `<button class="icon-btn" data-kcan="${k.id}" aria-label="Cancelar pacote">${icon('trash')}</button>` : ''}</div>`).join('') || '<p class="hint">Nenhum pacote.</p>'}</div></section>
    <section class="card"><div class="card-h"><h3>Histórico de atendimentos</h3>${M ? `<button class="btn secondary sm" id="aVi">${icon('plus')}Agendar</button>` : ''}</div>
      <div class="list">${p.visits.map(v => `<div><span class="t1">nº ${v.number} · ${esc(v.title)}<br><span class="hint">${fmtDateFull(v.scheduled_at.slice(0, 10))} ${v.scheduled_at.slice(11)}${v.professional ? ' · ' + esc(v.professional) : ''}</span></span>${badge(v.status_label, TONE[v.status])}<b class="num">${v.package_id ? 'pacote' : brl(v.price_cents)}</b></div>`).join('') || '<p class="hint">Nenhum atendimento.</p>'}</div></section>`;
}

/* ---------- atendimento ---------- */
export async function openVisit(app, v = null, onSaved, preset = {}) {
  const S = await setup(true);
  const pets = (await get('/pet/pets')).rows;
  if (!pets.length) { toast('Cadastre o pet antes de agendar'); return openPet(app, null, onSaved); }
  const cur = v || { pet_id: preset.pet_id || '', scheduled_at: preset.scheduled_at || `${localToday()}T${String(new Date().getHours() + 1).padStart(2, '0')}:00`.replace('T24', 'T23') };
  const m = modal({ title: v ? `Atendimento nº ${v.number}` : 'Novo atendimento', size: 'lg', body: `<form id="vF" class="form-grid" novalidate>
      <label class="field full"><span>Pet *</span><select class="select" name="pet_id">${opts([['', 'Escolha o pet'], ...pets.map(p => [p.id, `${p.name} · ${p.tutor}`])], cur.pet_id)}</select></label>
      <label class="field"><span>Serviço</span><select class="select" name="service_id">${opts([['', '—'], ...S.services.filter(s => !s.archived_at || s.id === cur.service_id).map(s => [s.id, `${s.name} · ${brl(s.price_cents)}`])], cur.service_id)}</select></label>
      <label class="field"><span>Data e hora *</span><input class="input" type="datetime-local" name="scheduled_at" value="${esc(cur.scheduled_at)}"></label>
      <label class="field full"><span>Descrição</span><input class="input" name="title" maxlength="120" value="${esc(v ? v.title : '')}" placeholder="Se vazio, usa o nome do serviço"></label>
      <label class="field"><span>Profissional</span><select class="select" name="professional_user_id">${opts([['', '—'], ...S.users.map(u => [u.id, u.name])], cur.professional_user_id)}</select></label>
      <label class="field"><span>Valor (R$)</span><input class="input num" name="price" inputmode="decimal" value="${esc(v ? moneyVal(v.price_cents) : '')}" placeholder="Preço do serviço"></label>
      <label class="field"><span>Usar pacote</span><select class="select" name="package_id"><option value="">Não</option></select></label>
      <label class="field"><span>Leva e traz</span><select class="select" name="pickup">${opts([['0', 'Não'], ['1', 'Sim']], cur.pickup ? '1' : '0')}</select></label>
      <label class="field full"><span>Observações</span><textarea class="textarea" name="notes" maxlength="2000" placeholder="Ex.: tosa na máquina 4, laço azul">${esc(cur.notes)}</textarea></label></form>`,
    actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Salvar</button>' });
  const f = $('#vF', m.el);
  const loadPk = async () => { if (!f.pet_id.value) { f.package_id.innerHTML = '<option value="">Não</option>'; return; } try { const p = await get('/pet/pets/' + f.pet_id.value); f.package_id.innerHTML = opts([['', 'Não'], ...p.packages.filter(k => k.status === 'active').map(k => [k.id, `${k.name} (${k.total_sessions - k.used_sessions} restante)`])], cur.package_id); } catch (x) { toastError(x); } };
  f.pet_id.onchange = loadPk; loadPk();
  f.service_id.onchange = () => { const s = S.services.find(x => x.id === f.service_id.value); if (s && !f.price.value) f.price.value = moneyVal(s.price_cents); };
  $('[data-ok]', m.el).onclick = async ev => {
    const price = parseMoney(f.price.value); if (Number.isNaN(price)) return toast('Valor inválido', { tone: 'error' });
    const b = { pet_id: f.pet_id.value, service_id: f.service_id.value || null, scheduled_at: f.scheduled_at.value, title: f.title.value, professional_user_id: f.professional_user_id.value || null, price_cents: price, package_id: f.package_id.value || null, pickup: f.pickup.value, notes: f.notes.value };
    busy(ev.currentTarget, true);
    try { if (v) await put('/pet/visits/' + v.id, b); else await post('/pet/visits', b); toast('Atendimento salvo'); m.close(); changed(); onSaved && onSaved(); }
    catch (x) { toastError(x); } finally { busy(ev.currentTarget, false); }
  };
}
async function moveVisit(v, to, S, done) {
  if (to === 'canceled' && !await confirmDialog({ title: 'Cancelar atendimento', message: `Cancelar o atendimento nº ${v.number} de ${v.pet}?`, confirm: 'Cancelar atendimento', tone: 'destructive' })) return;
  if (to === 'delivered' && !v.package_id && S.can.settings && S.can.finance && v.price_cents) {
    const m = modal({ title: `Entregar ${v.pet}`, body: `<form id="dF" class="form-grid" novalidate><p class="full">Valor do atendimento: <b>${brl(v.price_cents)}</b></p>
      <label class="field full"><span>Financeiro</span><select class="select" name="charge">${opts([['paid', 'Recebido agora'], ['open', 'Fica a receber'], ['', 'Não lançar']], 'paid')}</select></label>
      ${S.accounts.length ? `<label class="field full"><span>Conta</span><select class="select" name="account_id">${opts(S.accounts.map(a => [a.id, a.name]), '')}</select></label>` : ''}</form>`,
      actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn primary" data-ok>Entregar</button>' });
    $('[data-ok]', m.el).onclick = async ev => { const f = $('#dF', m.el); busy(ev.currentTarget, true); try { await post(`/pet/visits/${v.id}/status`, { status: 'delivered', charge: !!f.charge.value, paid: f.charge.value === 'paid', account_id: f.account_id ? f.account_id.value : null }); toast('Pet entregue'); m.close(); changed(); done(); } catch (x) { toastError(x); } finally { busy(ev.currentTarget, false); } };
    return;
  }
  try { await post(`/pet/visits/${v.id}/status`, { status: to }); toast(S.statuses[to]); changed(); done(); } catch (x) { toastError(x); }
}

/* ---------- página ---------- */
export default async function render({ root, query, app, route }) {
  let S; try { S = await setup(true); } catch (e) { root.innerHTML = errorBox(e, false); return; }
  const TABS = [['hoje', 'Atendimentos', 'calendar'], ['pets', 'Pets', 'paw-print'], ['lembretes', 'Vacinas e lembretes', 'bell'], ['servicos', 'Serviços', 'sliders']];
  const st = { tab: TABS.some(t => t[0] === query.get('aba')) ? query.get('aba') : 'hoje', date: S.today, q: '' };
  root.innerHTML = `<div class="ph"><div><h2>${esc(app.label(route))}</h2><p>Banho, tosa e consultas do dia, pets por tutor, vacinas e pacotes.</p></div>
    <div class="actions">${S.can.manage ? `<button class="btn secondary" id="nP">${icon('plus')}Novo pet</button><button class="btn primary" id="nV">${icon('plus')}Novo atendimento</button>` : ''}</div></div>
    <div class="seg fin-tabs" style="margin-bottom:18px">${TABS.map(([k, t, ic]) => `<button data-tab="${k}">${icon(ic)}${t}</button>`).join('')}</div><div id="ptB">${skeleton(6)}</div>`;
  const box = $('#ptB', root);
  async function show() {
    $$('[data-tab]', root).forEach(b => b.classList.toggle('on', b.dataset.tab === st.tab));
    history.replaceState(null, '', `#/${route.path}?aba=${st.tab}`);
    try { S = await setup(true); await ({ hoje, pets, lembretes, servicos })[st.tab](); } catch (e) { box.innerHTML = errorBox(e); const r = $('[data-retry]', box); if (r) r.onclick = show; }
  }
  async function hoje() {
    const r = await get('/pet/visits?date=' + st.date), by = s => r.rows.filter(v => v.status === s), closed = r.rows.filter(v => ['canceled', 'no_show'].includes(v.status));
    const card = v => `<div class="crm-card" style="cursor:default"><div class="row" style="justify-content:space-between;gap:6px"><b>${esc(v.scheduled_at.slice(11))} · ${esc(v.pet)}</b>${v.late ? badge('Atrasado', 'destructive') : ''}</div>
      <span class="hint">${esc(v.title)} · ${esc(v.tutor)}${v.professional ? ' · ' + esc(v.professional) : ''}</span>
      ${v.allergies ? `<span class="hint dn">Alergia: ${esc(v.allergies)}</span>` : ''}${v.temperament ? `<span class="hint">${esc(v.temperament)}</span>` : ''}${v.notes ? `<span class="hint">${esc(v.notes)}</span>` : ''}
      <div class="row" style="gap:4px;flex-wrap:wrap;margin-top:4px">${v.pickup ? badge('Leva e traz', 'accent') : ''}${v.package_id ? badge(`Pacote ${v.used_sessions}/${v.total_sessions}`, 'neutral') : `<span class="num hint">${brl(v.price_cents)}</span>`}</div>
      ${S.can.manage ? `<div class="row" style="gap:4px;flex-wrap:wrap;margin-top:6px">${S.next[v.status].map(to => `<button class="btn ${['canceled', 'no_show'].includes(to) ? 'secondary' : 'primary'} sm" data-mv="${v.id}" data-to="${to}">${ACT[to]}</button>`).join('')}
        ${v.status === 'ready' && wa(v.tutor_phone, `Olá, ${v.tutor}! O(a) ${v.pet} já está pronto(a) para buscar. 🐾`) ? `<a class="btn secondary sm" target="_blank" rel="noopener" href="${wa(v.tutor_phone, `Olá, ${v.tutor}! O(a) ${v.pet} já está pronto(a) para buscar. 🐾`)}">Avisar tutor</a>` : ''}
        ${['scheduled', 'checked_in', 'in_progress', 'ready'].includes(v.status) ? `<button class="btn secondary sm" data-ed="${v.id}">Editar</button>` : ''}</div>` : ''}</div>`;
    box.innerHTML = `<div class="toolbar"><input class="input" type="date" id="dd" value="${st.date}" style="width:auto"><button class="btn secondary sm" id="dT">Hoje</button><span class="grow"></span><span class="hint">${r.rows.length} atendimento(s)</span></div>
      ${r.rows.length ? `<div class="crm-board">${COLS.map(s => `<div class="crm-col"><header><b>${S.statuses[s]}</b><span class="hint">${by(s).length}</span></header>${by(s).map(card).join('')}</div>`).join('')}</div>
        ${closed.length ? `<details style="margin-top:10px"><summary class="hint">Cancelados e faltas (${closed.length})</summary><div class="list">${closed.map(v => `<div><span class="t1">${esc(v.scheduled_at.slice(11))} · ${esc(v.pet)} · ${esc(v.title)}</span>${badge(v.status_label, TONE[v.status])}${S.can.manage ? `<button class="btn secondary sm" data-mv="${v.id}" data-to="scheduled">Reagendar</button>` : ''}</div>`).join('')}</div></details>` : ''}`
        : empty('paw-print', 'Nenhum atendimento nesta data', 'Agende banho, tosa ou consulta para os pets.', S.can.manage ? `<button class="btn primary" id="nV2">${icon('plus')}Novo atendimento</button>` : '')}`;
    $('#dd', box).onchange = e => { if (e.target.value) { st.date = e.target.value; hoje(); } };
    $('#dT', box).onclick = () => { st.date = S.today; hoje(); };
    $$('[data-mv]', box).forEach(b => b.onclick = () => moveVisit(r.rows.find(v => v.id === b.dataset.mv), b.dataset.to, S, hoje));
    $$('[data-ed]', box).forEach(b => b.onclick = () => openVisit(app, r.rows.find(v => v.id === b.dataset.ed), hoje));
    const n2 = $('#nV2', box); if (n2) n2.onclick = () => openVisit(app, null, hoje, { scheduled_at: `${st.date}T09:00` });
  }
  async function pets() {
    const r = await get('/pet/pets?q=' + encodeURIComponent(st.q));
    box.innerHTML = `<div class="toolbar"><input class="input" type="search" id="qq" placeholder="Pet, tutor, telefone ou raça" value="${esc(st.q)}"></div>
      ${r.rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Pet</th><th>Tutor</th><th class="hm">Último atendimento</th><th class="hm">Próxima dose</th></tr></thead><tbody>${r.rows.map(p => `<tr class="click" data-id="${p.id}" tabindex="0"><td><b style="font-weight:550">${esc(p.name)}</b><div class="hint">${esc(p.species_label)}${p.breed ? ' · ' + esc(p.breed) : ''}${p.age_months !== null ? ' · ' + age(p.age_months) : ''}</div></td><td>${esc(p.tutor)}${p.tutor_phone ? `<div class="hint">${esc(p.tutor_phone)}</div>` : ''}</td><td class="hm">${p.last_visit ? fmtDateFull(p.last_visit.slice(0, 10)) : '—'}</td><td class="hm">${p.next_dose ? badge(fmtDateFull(p.next_dose), p.next_dose < S.today ? 'destructive' : 'neutral') : '—'}</td></tr>`).join('')}</tbody></table></div>`
        : empty('paw-print', st.q ? 'Nenhum pet encontrado' : 'Nenhum pet cadastrado', 'Cadastre os pets ligados ao tutor (cliente).', S.can.manage && !st.q ? `<button class="btn primary" id="nP2">${icon('plus')}Cadastrar pet</button>` : '')}`;
    let tm; $('#qq', box).oninput = e => { clearTimeout(tm); tm = setTimeout(() => { st.q = e.target.value.trim(); pets().then(() => { const i = $('#qq', box); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }); }, 300); };
    $$('tr[data-id]', box).forEach(tr => { const go = () => openPet(app, tr.dataset.id, show); tr.onclick = go; tr.onkeydown = e => { if (e.key === 'Enter') go(); }; });
    const n2 = $('#nP2', box); if (n2) n2.onclick = () => openPet(app, null, show);
  }
  async function lembretes() {
    const r = await get('/pet/reminders?days=30');
    box.innerHTML = `<p class="hint" style="margin-bottom:10px">Doses vencidas e que vencem nos próximos 30 dias (a última aplicação de cada vacina ou cuidado).</p>
      ${r.rows.length ? `<div class="list card">${r.rows.map(h => { const link = wa(h.tutor_phone, `Olá, ${h.tutor}! Passando para lembrar que a ${h.kind_label.toLowerCase()} ${h.name} do(a) ${h.pet} ${h.overdue ? 'venceu' : 'vence'} em ${fmtDateFull(h.next_date)}. Quer agendar?`);
        return `<div><span class="t1"><b>${esc(h.pet)}</b> · ${esc(h.kind_label)} ${esc(h.name)}<br><span class="hint">${esc(h.tutor)}${h.reminded_at ? ' · avisado em ' + fmtDateFull(h.reminded_at.slice(0, 10)) : ''}</span></span>${badge((h.overdue ? 'Vencida ' : 'Vence ') + fmtDateFull(h.next_date), h.overdue ? 'destructive' : 'warning')}
          ${S.can.manage && link ? `<a class="btn secondary sm" target="_blank" rel="noopener" href="${link}" data-rem="${h.id}">Avisar no WhatsApp</a>` : S.can.manage ? '<span class="hint">sem telefone</span>' : ''}</div>`; }).join('')}</div>`
        : empty('bell', 'Nenhuma dose a vencer', 'Registre vacinas, vermífugos e antipulgas com a próxima dose na ficha do pet.')}`;
    $$('[data-rem]', box).forEach(a => a.addEventListener('click', () => { post(`/pet/health/${a.dataset.rem}/reminded`).catch(() => {}); }));
  }
  async function servicos() {
    const L = S.services;
    box.innerHTML = `<div class="toolbar"><span class="grow"></span>${S.can.settings ? `<button class="btn primary sm" id="nS">${icon('plus')}Novo serviço</button>` : ''}</div>
      ${L.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Serviço</th><th>Tipo</th><th>Duração</th><th>Preço</th><th></th></tr></thead><tbody>${L.map(s => `<tr${S.can.settings ? ` class="click" data-s="${s.id}"` : ''}><td><b style="font-weight:550">${esc(s.name)}</b></td><td>${esc(S.kinds[s.kind])}</td><td>${s.duration_min} min</td><td class="num">${brl(s.price_cents)}</td><td>${s.archived_at ? badge('Arquivado', 'neutral') : ''}</td></tr>`).join('')}</tbody></table></div>`
        : empty('sliders', 'Nenhum serviço', 'Cadastre banho, tosa, consulta, creche ou hotel com preço e duração.')}`;
    const form = s => {
      const m = modal({ title: s ? s.name : 'Novo serviço', body: `<form id="sF" class="form-grid" novalidate>
        <label class="field full"><span>Nome *</span><input class="input" name="name" maxlength="100" value="${esc(s ? s.name : '')}" placeholder="Ex.: Banho porte pequeno"></label>
        <label class="field"><span>Tipo</span><select class="select" name="kind">${opts(Object.entries(S.kinds), s ? s.kind : 'bath')}</select></label>
        <label class="field"><span>Duração (min)</span><input class="input num" name="duration_min" inputmode="numeric" value="${s ? s.duration_min : 60}"></label>
        <label class="field"><span>Preço (R$)</span><input class="input num" name="price" inputmode="decimal" value="${s ? moneyVal(s.price_cents) : ''}"></label></form>`,
        actions: `${s ? `<button class="btn secondary" data-arc>${s.archived_at ? 'Restaurar' : 'Arquivar'}</button><span class="grow"></span>` : ''}<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Salvar</button>` });
      $('[data-ok]', m.el).onclick = async ev => {
        const f = $('#sF', m.el), price = parseMoney(f.price.value); if (Number.isNaN(price)) return toast('Preço inválido', { tone: 'error' });
        const b = { name: f.name.value, kind: f.kind.value, duration_min: f.duration_min.value, price_cents: price || 0 };
        busy(ev.currentTarget, true); try { if (s) await put('/pet/services/' + s.id, b); else await post('/pet/services', b); toast('Serviço salvo'); m.close(); show(); } catch (x) { toastError(x); } finally { busy(ev.currentTarget, false); }
      };
      const a = $('[data-arc]', m.el); if (a) a.onclick = async () => { try { await put('/pet/services/' + s.id, { archive: !s.archived_at }); m.close(); show(); } catch (x) { toastError(x); } };
    };
    const n = $('#nS', box); if (n) n.onclick = () => form(null);
    $$('[data-s]', box).forEach(tr => tr.onclick = () => form(L.find(s => s.id === tr.dataset.s)));
  }
  $$('[data-tab]', root).forEach(b => b.onclick = () => { st.tab = b.dataset.tab; show(); });
  const nP = $('#nP', root); if (nP) nP.onclick = () => openPet(app, null, show);
  const nV = $('#nV', root); if (nV) nV.onclick = () => openVisit(app, null, show, { scheduled_at: `${st.date}T09:00` });
  if (query.get('novo') === '1' && S.can.manage) openVisit(app, null, show);
  show();
}
