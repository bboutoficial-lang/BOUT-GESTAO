// BOUT Estética (perfil Esteticista): painel Hoje, avaliações → propostas, pacotes com saldo de sessões e saldo financeiro
// separados, agenda de salas e equipamentos (conflito mostra alternativas), imagens com autorização, importação conferida
// e indicadores. A recepção agenda e cobra; o profissional avalia e conclui sessões; o gestor vê receita e indicadores.
import { get, post, put } from '../api.js';
import { $, $$, esc, icon, empty, errorBox, skeleton, drawer, modal, toast, toastError, busy, opts, badge, fmtDateFull, fmtDateTime, confirmDialog } from '../ui.js';

const brl = c => (c === null || c === undefined ? '—' : (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
function parseMoney(v) {
  let s = String(v ?? '').replace(/[R$\s]/g, '').trim(); if (!s) return 0;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.'); if (!/^\d+(\.\d{1,2})?$/.test(s)) return NaN;
  const [i, d = ''] = s.split('.'); return Number(i) * 100 + Number((d + '00').slice(0, 2));
}
const hm = s => (s ? s.slice(11, 16) : '');
const PB = { proposal: 'warning', active: 'accent', finished: 'success', canceled: 'neutral' };

// Cliente: buscar pelo nome/telefone ou cadastrar rápido
function customerPicker(el, canNew) {
  el.innerHTML = `<input class="input" type="search" data-q placeholder="Buscar cliente por nome ou telefone"><select class="select" name="customer_id" style="margin-top:6px"><option value="">Digite para buscar…</option></select>
    ${canNew ? '<details style="margin-top:6px"><summary class="hint">Cliente novo</summary><div class="form-grid" style="margin-top:6px"><label class="field"><span>Nome</span><input class="input" name="nc_name" maxlength="120"></label><label class="field"><span>WhatsApp</span><input class="input" name="nc_phone" inputmode="tel" maxlength="30"></label></div></details>' : ''}`;
  const q = $('[data-q]', el), sel = $('select', el); let tm;
  const load = async term => { try { const r = await get('/customers?q=' + encodeURIComponent(term)); sel.innerHTML = r.rows.length ? opts([['', 'Escolha o cliente'], ...r.rows.map(c => [c.id, c.name + (c.phone ? ' · ' + c.phone : '')])], '') : '<option value="">Nenhum cliente encontrado</option>'; } catch (x) { toastError(x); } };
  q.oninput = () => { clearTimeout(tm); tm = setTimeout(() => load(q.value.trim()), 250); }; load('');
  return async () => { const n = el.querySelector('[name=nc_name]'); if (n && n.value.trim()) return (await post('/customers', { name: n.value.trim(), phone: el.querySelector('[name=nc_phone]').value })).id; return sel.value || null; };
}

export default async function render({ root, query, app, route }) {
  let S; try { S = await get('/aesthetics/setup'); } catch (e) { root.innerHTML = errorBox(e, false); return; }
  const TABS = [['hoje', 'Hoje', 'layout-dashboard'], ...(S.can.clinical || S.can.manage ? [['avaliacoes', 'Avaliações', 'file-text']] : []), ['pacotes', 'Pacotes', 'package'], ['salas', 'Agenda de salas', 'calendar'],
    ...(S.can.import ? [['importacao', 'Importação', 'upload']] : []), ...(S.can.finance ? [['indicadores', 'Indicadores', 'bar-chart']] : [])];
  const st = { tab: TABS.some(t => t[0] === query.get('aba')) ? query.get('aba') : 'hoje', pst: query.get('status') || '', expiring: query.get('vencer') === '1', date: S.today, from: S.today.slice(0, 8) + '01', to: S.today };
  root.innerHTML = `<div class="ph"><div><h2>${esc(app.label(route))}</h2><p>Avaliações, pacotes com saldo de sessões e pagamentos, salas e equipamentos.</p></div>
    <div class="actions">${S.can.clinical ? `<button class="btn secondary" id="nE">${icon('file-text')}Nova avaliação</button>` : ''}${S.can.manage ? `<button class="btn primary" id="nP">${icon('plus')}Vender pacote</button>` : ''}</div></div>
    ${S.import_in_review ? `<div class="callout" style="margin-bottom:14px">${icon('alert-triangle')}<div>Há uma importação em conferência. Confira pacotes, sessões e imagens importados antes de liberar a clínica para operar${S.can.import ? ` em <a href="#/estetica?aba=importacao" style="color:var(--primary-text);font-weight:600">Importação</a>` : ''}.</div></div>` : ''}
    <div class="seg fin-tabs" style="margin-bottom:18px">${TABS.map(([k, t, ic]) => `<button data-tab="${k}">${icon(ic)}${t}</button>`).join('')}</div><div id="esB">${skeleton(6)}</div>`;
  const box = $('#esB', root);
  const show = async () => {
    $$('[data-tab]', root).forEach(b => b.classList.toggle('on', b.dataset.tab === st.tab));
    history.replaceState(null, '', `#/${route.path}?aba=${st.tab}${st.tab === 'pacotes' && st.expiring ? '&vencer=1' : ''}`);
    try { await ({ hoje, avaliacoes, pacotes, salas, importacao, indicadores })[st.tab](); } catch (e) { box.innerHTML = errorBox(e); const r = $('[data-retry]', box); if (r) r.onclick = show; }
  };
  root.addEventListener('click', e => { const t = e.target.closest('[data-tab]'); if (t) { st.tab = t.dataset.tab; show(); } });
  const nE = $('#nE', root); if (nE) nE.onclick = () => evalForm(null);
  const nP = $('#nP', root); if (nP) nP.onclick = () => pkgForm(null);

  /* ----- Hoje ----- */
  async function hoje() {
    const H = await get('/aesthetics/today');
    const sess = s => `<div class="click" data-pk="${s.package_id}"><span class="t1"><b>${hm(s.starts_at)} · ${esc(s.customer || '')}</b><br><span class="hint">${esc(s.procedure)} · ${esc(s.professional || '')}${s.room ? ' · ' + esc(s.room) : ''}${s.equipment ? ' · ' + esc(s.equipment) : ''}</span></span>${badge(s.status_label, s.status === 'done' ? 'success' : 'accent')}</div>`;
    box.innerHTML = `<div class="grid" style="margin-bottom:14px;grid-template-columns:repeat(auto-fit,minmax(min(100%,190px),1fr))">
        <div class="card kpi click" id="kR" tabindex="0"><div class="l">Salas ocupadas agora</div><div class="v num">${H.rooms_busy} de ${H.rooms.length}</div><div class="hint">${H.rooms.filter(r => r.busy).map(r => `${esc(r.name)} até ${r.until}`).join(', ') || (H.rooms.length ? 'Todas livres' : 'Cadastre as salas na Agenda')}</div></div>
        <div class="card kpi"><div class="l">Sessões do dia</div><div class="v num">${H.done} de ${H.sessions.length}</div><div class="hint">realizadas</div></div>
        <div class="card kpi click" id="kV" tabindex="0"><div class="l">Pacotes a vencer (15 dias)</div><div class="v num">${H.expiring.length}</div><div class="hint">${H.expiring.slice(0, 3).map(p => esc(p.customer)).join(', ') || 'Nenhum'}</div></div></div>
      <section class="card"><div class="card-h"><h3>Sessões de hoje</h3><span class="hint">Atualizado às ${new Date(H.updated_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span></div>
        ${H.sessions.length ? `<div class="list">${H.sessions.map(sess).join('')}</div>` : empty('calendar', 'Nenhuma sessão hoje', S.can.manage ? 'Venda um pacote e agende a primeira sessão em sala e equipamento.' : '', S.can.manage ? '<button class="btn primary" id="hFirst">Vender o primeiro pacote</button>' : '')}</section>`;
    $('#kR', box).onclick = () => { st.tab = 'salas'; show(); };
    $('#kV', box).onclick = () => { st.tab = 'pacotes'; st.expiring = true; show(); };
    const hf = $('#hFirst', box); if (hf) hf.onclick = () => pkgForm(null);
    $$('[data-pk]', box).forEach(el => el.onclick = () => pkgDetail(el.dataset.pk));
  }

  /* ----- Avaliações ----- */
  async function avaliacoes() {
    const r = await get('/aesthetics/evaluations');
    box.innerHTML = r.rows.length ? `<div class="list card">${r.rows.map(e => `<div class="${S.can.clinical ? 'click' : ''}" data-ev="${e.id}"><span class="t1"><b>${esc(e.customer)}</b><br><span class="hint">${fmtDateTime(e.created_at)}${e.professional ? ' · ' + esc(e.professional) : ''}${e.complaint ? ' · ' + esc(e.complaint.slice(0, 80)) : ''}</span></span>
        ${badge(e.status === 'done' ? 'Concluída' : 'Rascunho', e.status === 'done' ? 'success' : 'warning')}${e.proposals ? badge(`${e.proposals} proposta(s)`, 'accent') : ''}
        <button class="btn secondary sm" data-pr="${e.id}">Montar proposta</button></div>`).join('')}</div>`
      : empty('file-text', 'Nenhuma avaliação', 'A avaliação do profissional vira uma proposta com o número de sessões.', S.can.clinical ? '<button class="btn primary" id="eFirst">Registrar avaliação</button>' : '');
    const ef = $('#eFirst', box); if (ef) ef.onclick = () => evalForm(null);
    $$('[data-pr]', box).forEach(b => b.onclick = e => { e.stopPropagation(); pkgForm(null, b.dataset.pr); });
    if (S.can.clinical) $$('[data-ev]', box).forEach(el => el.onclick = () => evalForm(r.rows.find(x => x.id === el.dataset.ev)));
  }
  function evalForm(ev) {
    const ro = ev && ev.status === 'done';
    const d = drawer({ title: ev ? (ro ? 'Avaliação concluída' : 'Editar avaliação') : 'Nova avaliação', body: `<form id="evF" class="form-grid" novalidate>
      ${ev ? `<p class="full" style="margin:0"><b>${esc(ev.customer)}</b> · ${fmtDateTime(ev.created_at)}</p>` : '<div class="field full"><span>Cliente *</span><div id="evC"></div></div>'}
      <label class="field full"><span>Queixa principal</span><textarea class="textarea" name="complaint" rows="2" maxlength="2000" ${ro ? 'disabled' : ''}>${esc(ev ? ev.complaint || '' : '')}</textarea></label>
      <label class="field full"><span>Avaliação do profissional</span><textarea class="textarea" name="findings" rows="4" maxlength="4000" ${ro ? 'disabled' : ''}>${esc(ev ? ev.findings || '' : '')}</textarea></label>
      <label class="field full"><span>Procedimento sugerido</span><textarea class="textarea" name="suggestion" rows="2" maxlength="2000" ${ro ? 'disabled' : ''}>${esc(ev ? ev.suggestion || '' : '')}</textarea></label>
      <label class="field full"><span>Profissional</span><select class="select" name="professional_id" ${ro ? 'disabled' : ''}>${opts([['', S.me_professional_id ? 'Eu' : '—'], ...S.professionals.map(p => [p.id, p.name])], ev ? ev.professional_id || '' : '')}</select></label>
      <p class="hint full" style="margin:0">O sistema não faz recomendação clínica automática: a avaliação é sempre do profissional.</p></form>`,
      footer: ro ? '<span class="grow"></span><button class="btn secondary" data-close>Fechar</button>' : '<button class="btn secondary" id="evD">Salvar rascunho</button><span class="grow"></span><button class="btn primary" id="evOk">Concluir avaliação</button>' });
    if (ro) return;
    const pick = ev ? null : customerPicker($('#evC', d.el), true), f = $('#evF', d.el);
    const save = async (finish, btn) => {
      const b = { complaint: f.complaint.value, findings: f.findings.value, suggestion: f.suggestion.value, professional_id: f.professional_id.value || null, finish };
      busy(btn, true);
      try { if (ev) await put('/aesthetics/evaluations/' + ev.id, b); else { const c = await pick(); if (!c) { busy(btn, false); return toast('Escolha o cliente', { tone: 'error' }); } await post('/aesthetics/evaluations', { ...b, customer_id: c }); }
        toast(finish ? 'Avaliação concluída' : 'Rascunho salvo', { tone: 'success' }); d.close(); if (st.tab === 'avaliacoes') show(); else { st.tab = 'avaliacoes'; show(); } } catch (x) { toastError(x); } finally { busy(btn, false); }
    };
    $('#evD', d.el).onclick = e => save(false, e.currentTarget); $('#evOk', d.el).onclick = e => save(true, e.currentTarget);
  }

  /* ----- Pacotes ----- */
  function pkgForm(p, evalId) {
    const d = drawer({ title: evalId ? 'Proposta a partir da avaliação' : 'Vender pacote', body: `<form id="pF" class="form-grid" novalidate>
      ${evalId ? '' : '<div class="field full"><span>Cliente *</span><div id="pC"></div></div>'}
      <label class="field full"><span>Serviço da agenda</span><select class="select" name="service_id">${opts([['', '—'], ...S.services.map(s => [s.id, `${s.name} · ${s.duration_min} min`])], '')}</select></label>
      <label class="field full"><span>Procedimento *</span><input class="input" name="procedure" maxlength="120" placeholder="Ex.: Limpeza de pele"></label>
      <label class="field"><span>Sessões *</span><input class="input num" name="total" inputmode="numeric" value="5"></label>
      <label class="field"><span>Valor do pacote (R$)</span><input class="input num" name="price" inputmode="decimal" placeholder="0,00"></label>
      <label class="field"><span>Sala padrão</span><select class="select" name="room_id">${opts([['', '—'], ...S.rooms.map(r => [r.id, r.name])], '')}</select></label>
      <label class="field"><span>Equipamento padrão</span><select class="select" name="equipment_id">${opts([['', '—'], ...S.equipment.map(r => [r.id, r.name])], '')}</select></label>
      <label class="field full"><span>Validade</span><input class="input" type="date" name="valid_until"></label></form>`,
      footer: `<span class="grow"></span><button class="btn primary" id="pOk">${evalId ? 'Salvar proposta' : 'Vender'}</button>` });
    const f = $('#pF', d.el), pick = evalId ? null : customerPicker($('#pC', d.el), true);
    f.service_id.onchange = () => { const s = S.services.find(x => x.id === f.service_id.value); if (s && !f.procedure.value) f.procedure.value = s.name; };
    $('#pOk', d.el).onclick = async e => {
      const btn = e.currentTarget, price = parseMoney(f.price.value); if (Number.isNaN(price)) return toast('Valor inválido', { tone: 'error' });
      const b = { service_id: f.service_id.value || null, procedure: f.procedure.value, total_sessions: f.total.value, price_cents: price, room_id: f.room_id.value || null, equipment_id: f.equipment_id.value || null, valid_until: f.valid_until.value || null };
      busy(btn, true);
      try { let id; if (evalId) id = (await post(`/aesthetics/evaluations/${evalId}/proposal`, b)).id; else { const c = await pick(); if (!c) { busy(btn, false); return toast('Escolha o cliente', { tone: 'error' }); } id = (await post('/aesthetics/packages', { ...b, customer_id: c })).id; }
        toast(evalId ? 'Proposta criada' : 'Pacote vendido', { tone: 'success' }); d.close(); st.tab = 'pacotes'; await show(); pkgDetail(id); } catch (x) { toastError(x); } finally { busy(btn, false); }
    };
  }
  async function pacotes() {
    const r = await get(`/aesthetics/packages?${st.expiring ? 'expiring=1' : st.pst ? 'status=' + st.pst : ''}`);
    box.innerHTML = `<div class="toolbar"><select class="select" id="ps" style="width:auto">${opts([['', 'Propostas e ativos'], ['proposal', 'Propostas'], ['active', 'Ativos'], ['finished', 'Concluídos'], ['canceled', 'Cancelados']], st.expiring ? '' : st.pst)}</select>
        ${st.expiring ? `<button class="btn secondary sm" id="clrV">${icon('x')}A vencer em 15 dias</button>` : ''}<span class="grow"></span><span class="hint">${r.rows.length} pacote(s)</span></div>
      ${r.rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Cliente</th><th>Procedimento</th><th>Sessões</th><th class="hm">Pago</th><th>A pagar</th><th class="hm">Validade</th><th></th></tr></thead><tbody>${r.rows.map(p => `<tr class="click" data-pk="${p.id}">
        <td><b style="font-weight:550">${esc(p.customer)}</b></td><td>${esc(p.procedure)}</td><td class="num">${p.remaining} de ${p.total_sessions}${p.scheduled ? ` <span class="hint">(${p.scheduled} agend.)</span>` : ''}</td>
        <td class="num hm">${brl(p.paid_cents)}</td><td class="num">${brl(p.due_cents)}</td><td class="hm">${p.valid_until ? fmtDateFull(p.valid_until) : '—'}${p.expired ? ' ' + badge('Vencido', 'warning') : p.expiring ? ' ' + badge('A vencer', 'warning') : ''}</td><td>${badge(p.status_label, PB[p.status])}</td></tr>`).join('')}</tbody></table></div>`
        : empty('package', 'Nenhum pacote aqui', 'Venda um pacote ou monte uma proposta a partir de uma avaliação.')}
      <p class="hint" style="margin-top:8px">Sessões = saldo de sessões (só a sessão realizada baixa; reagendar não gasta). A pagar = saldo financeiro (pagamentos). Os dois saldos são independentes.</p>`;
    $('#ps', box).onchange = e => { st.pst = e.target.value; st.expiring = false; pacotes(); };
    const cv = $('#clrV', box); if (cv) cv.onclick = () => { st.expiring = false; show(); };
    $$('[data-pk]', box).forEach(tr => tr.onclick = () => pkgDetail(tr.dataset.pk));
  }
  async function pkgDetail(id) {
    let P; try { P = await get('/aesthetics/packages/' + id); } catch (x) { return toastError(x); }
    const d = drawer({ title: `${P.procedure} · ${P.customer}`, body: '<div id="pd"></div>', footer: '<span class="grow"></span><button class="btn secondary" data-close>Fechar</button>' });
    const reload = async () => { P = await get('/aesthetics/packages/' + id); draw(); if (box.isConnected) show(); };
    const draw = () => {
      $('#pd', d.el).innerHTML = `<div class="grid g2" style="margin-bottom:12px">
          <div class="card kpi"><div class="l">Saldo de sessões</div><div class="v num">${P.remaining} de ${P.total_sessions}</div><div class="hint">${P.done} realizada(s) · ${P.scheduled} agendada(s)</div></div>
          <div class="card kpi"><div class="l">Saldo financeiro</div><div class="v num">${brl(P.due_cents)}</div><div class="hint">pago ${brl(P.paid_cents)} de ${brl(P.price_cents)}</div></div></div>
        <p style="margin:0 0 10px">${badge(P.status_label, PB[P.status])}${P.valid_until ? ` <span class="hint">· validade ${fmtDateFull(P.valid_until)}</span>` : ''}${P.origin === 'import' ? ' ' + badge('Importado', 'neutral') : ''}</p>
        <div class="row" style="gap:6px;flex-wrap:wrap;margin-bottom:12px">
          ${P.status === 'proposal' && S.can.manage ? '<button class="btn primary sm" id="aAcc">Cliente aceitou</button>' : ''}
          ${P.status === 'active' && S.can.manage && P.bookable > 0 ? `<button class="btn primary sm" id="aBook">${icon('calendar')}Agendar sessão</button>` : ''}
          ${['proposal', 'active'].includes(P.status) && S.can.manage && P.due_cents > 0 ? `<button class="btn secondary sm" id="aPay">${icon('wallet')}Registrar pagamento</button>` : ''}
          ${['proposal', 'active'].includes(P.status) && S.can.manage ? '<button class="btn ghost sm" id="aCan">Cancelar pacote</button>' : ''}</div>
        <h4 style="margin:6px 0">Sessões</h4>
        ${P.sessions.length ? `<div class="list">${P.sessions.map(s => `<div style="flex-wrap:wrap;gap:6px"><span class="t1" style="flex:1 1 200px">${s.starts_at ? `${fmtDateFull(s.starts_at.slice(0, 10))} ${hm(s.starts_at)}` : s.done_on ? fmtDateFull(s.done_on) : '—'}<br><span class="hint">${esc(s.professional || '')}${s.room ? ' · ' + esc(s.room) : ''}${s.equipment ? ' · ' + esc(s.equipment) : ''}${s.origin === 'import' ? ' · importada' : ''}</span></span>${badge(s.status_label, s.status === 'done' ? 'success' : s.status === 'canceled' ? 'neutral' : 'accent')}
          ${s.status === 'scheduled' ? `${S.can.clinical || S.can.manage ? `<button class="btn primary sm" data-sd="${s.id}">Realizada</button>` : ''}${S.can.manage ? `<button class="btn secondary sm" data-sr="${s.id}">Reagendar</button><button class="btn ghost sm" data-sc="${s.id}">Cancelar</button>` : ''}` : ''}</div>`).join('')}</div>` : '<p class="hint">Nenhuma sessão agendada ainda.</p>'}
        <h4 style="margin:14px 0 6px">Pagamentos</h4>
        ${P.payments.length ? `<div class="list">${P.payments.map(y => `<div><span class="t1">${fmtDateFull(y.paid_on)} · ${esc(y.method_label)}${y.origin === 'import' ? ' · importado' : ''}</span><b class="num">${brl(y.amount_cents)}</b></div>`).join('')}</div>` : '<p class="hint">Nenhum pagamento.</p>'}
        <h4 style="margin:14px 0 6px">Imagens e autorização</h4>
        <p class="hint" style="margin:0 0 6px">Autorizado: ${P.consents.length ? P.consents.map(c => esc(S.purposes[c.purpose])).join(', ') : 'nenhuma finalidade'}.</p>
        ${S.can.manage || S.can.clinical ? `<div class="row" style="gap:6px;flex-wrap:wrap;margin-bottom:8px">${Object.entries(S.purposes).map(([k, t]) => P.consents.some(c => c.purpose === k) ? `<button class="btn ghost sm" data-rv="${k}">Revogar: ${esc(t)}</button>` : `<button class="btn secondary sm" data-gr="${k}">Autorizar: ${esc(t)}</button>`).join('')}</div>` : ''}
        ${P.images ? (P.images.length ? `<div class="list">${P.images.map(im => `<div class="click" data-im="${im.id}"><span class="t1">${esc(im.name || 'Imagem')}<br><span class="hint">${fmtDateFull(im.taken_on)} · ${esc(S.purposes[im.purpose])}${im.origin === 'import' ? ' · importada' : ''}</span></span>${icon('eye-off')}</div>`).join('')}</div>` : '<p class="hint">Nenhuma imagem.</p>')
          + (P.consents.length ? `<label class="btn secondary sm" style="margin-top:8px">${icon('camera')}Adicionar imagem<input type="file" accept="image/png,image/jpeg,image/webp" id="imIn" hidden></label>` : '') : '<p class="hint">Imagens ficam visíveis só para os profissionais.</p>'}`;
      const on = (sel, fn) => { const el = $(sel, d.el); if (el) el.onclick = fn; };
      on('#aAcc', async () => { try { await post(`/aesthetics/packages/${id}/accept`, {}); toast('Proposta aceita: pacote ativo', { tone: 'success' }); reload(); } catch (x) { toastError(x); } });
      on('#aBook', () => bookForm(P, null, reload));
      on('#aPay', () => payForm(P, reload));
      on('#aCan', async () => { if (!await confirmDialog({ title: 'Cancelar pacote?', message: 'As sessões agendadas saem da Agenda. Pagamentos já feitos continuam registrados.', confirm: 'Cancelar pacote', tone: 'danger' })) return; try { await post(`/aesthetics/packages/${id}/cancel`, {}); reload(); } catch (x) { toastError(x); } });
      $$('[data-sd]', d.el).forEach(b => b.onclick = async () => { if (!await confirmDialog({ title: 'Sessão realizada?', message: 'Baixa uma sessão do saldo do pacote.', confirm: 'Confirmar' })) return; busy(b, true); try { const r = await post(`/aesthetics/sessions/${b.dataset.sd}/done`, {}); toast(`Sessão realizada · saldo ${r.remaining} de ${P.total_sessions}`, { tone: 'success' }); reload(); } catch (x) { toastError(x); busy(b, false); } });
      $$('[data-sr]', d.el).forEach(b => b.onclick = () => bookForm(P, P.sessions.find(s => s.id === b.dataset.sr), reload));
      $$('[data-sc]', d.el).forEach(b => b.onclick = async () => { if (!await confirmDialog({ title: 'Cancelar sessão?', message: 'O horário sai da Agenda e a sessão volta para o saldo para agendar de novo.', confirm: 'Cancelar sessão', tone: 'danger' })) return; try { await post(`/aesthetics/sessions/${b.dataset.sc}/cancel`, {}); reload(); } catch (x) { toastError(x); } });
      $$('[data-gr]', d.el).forEach(b => b.onclick = () => {
        const m = modal({ title: `Autorizar: ${S.purposes[b.dataset.gr]}`, size: 'sm', body: `<label class="field"><span>Nome de quem autorizou (cliente ou responsável)</span><input class="input" id="gn" maxlength="120" value="${esc(P.customer)}"></label>`, actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn primary" data-ok>Registrar autorização</button>' });
        $('[data-ok]', m.el).onclick = async () => { try { await post(`/aesthetics/customers/${P.customer_id}/consents`, { purpose: b.dataset.gr, granted_by_name: $('#gn', m.el).value }); m.close(); reload(); } catch (x) { toastError(x); } };
      });
      $$('[data-rv]', d.el).forEach(b => b.onclick = async () => { if (!await confirmDialog({ title: 'Revogar autorização?', message: 'As imagens desta finalidade deixam de ser exibidas.', confirm: 'Revogar', tone: 'danger' })) return; try { await post(`/aesthetics/customers/${P.customer_id}/consents`, { purpose: b.dataset.rv, revoke: true }); reload(); } catch (x) { toastError(x); } });
      $$('[data-im]', d.el).forEach(el => el.onclick = async () => { try { const im = await get('/aesthetics/images/' + el.dataset.im); modal({ title: S.purposes[im.purpose], body: `<img src="${esc(im.data)}" alt="" style="max-width:100%;border-radius:10px">`, actions: '<button class="btn secondary" data-close>Fechar</button>' }); } catch (x) { toastError(x); } });
      const inp = $('#imIn', d.el); if (inp) inp.onchange = async e => {
        const file = e.target.files[0]; if (!file) return; const purpose = P.consents[0].purpose;
        const data = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(file); });
        try { await post(`/aesthetics/packages/${id}/images`, { purpose, data, name: file.name }); toast('Imagem salva', { tone: 'success' }); reload(); } catch (x) { toastError(x); }
      };
    };
    draw();
  }
  function payForm(P, done) {
    const m = modal({ title: 'Registrar pagamento', size: 'sm', body: `<form id="yF" class="form-grid" novalidate><label class="field"><span>Valor (R$)</span><input class="input num" name="v" inputmode="decimal" value="${(P.due_cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}"></label>
      <label class="field"><span>Forma</span><select class="select" name="m">${opts(Object.entries(S.methods), 'pix')}</select></label></form><p class="hint">Saldo a pagar: ${brl(P.due_cents)}. ${S.can.fin_module ? 'Entra no Financeiro como recebido.' : ''}</p>`, actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Registrar</button>' });
    $('[data-ok]', m.el).onclick = async e => { const f = $('#yF', m.el), v = parseMoney(f.v.value); if (!v || Number.isNaN(v)) return toast('Informe o valor', { tone: 'error' }); busy(e.currentTarget, true); try { await post(`/aesthetics/packages/${P.id}/payments`, { amount_cents: v, method: f.m.value }); toast('Pagamento registrado', { tone: 'success' }); m.close(); done(); } catch (x) { toastError(x); busy(e.currentTarget, false); } };
  }
  // Agendar ou reagendar: profissional, sala e equipamento; se estiver ocupado, mostra alternativas para tocar
  function bookForm(P, sess, done) {
    const m = modal({ title: sess ? 'Reagendar sessão' : 'Agendar sessão', body: `<form id="bF" class="form-grid" novalidate>
      <label class="field"><span>Data</span><input class="input" type="date" name="date" value="${sess && sess.starts_at ? sess.starts_at.slice(0, 10) : S.today}"></label>
      <label class="field"><span>Horário</span><input class="input" type="time" name="time" step="900" value="${sess && sess.starts_at ? hm(sess.starts_at) : '09:00'}"></label>
      <label class="field full"><span>Profissional</span><select class="select" name="resource_id">${opts(S.professionals.map(p => [p.id, p.name]), (sess && sess.resource_id) || S.me_professional_id || (S.professionals[0] || {}).id)}</select></label>
      <label class="field"><span>Sala</span><select class="select" name="room_id">${opts([['', '—'], ...S.rooms.map(r => [r.id, r.name])], sess ? sess.room_id || '' : P.room_id || '')}</select></label>
      <label class="field"><span>Equipamento</span><select class="select" name="equipment_id">${opts([['', '—'], ...S.equipment.map(r => [r.id, r.name])], sess ? sess.equipment_id || '' : P.equipment_id || '')}</select></label>
      <div class="full" id="alt"></div></form>${sess ? '<p class="hint">Reagendar não gasta sessão do pacote.</p>' : ''}`, actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Salvar</button>' });
    const f = $('#bF', m.el), alt = $('#alt', m.el);
    const send = async btn => {
      const b = { date: f.date.value, time: f.time.value, resource_id: f.resource_id.value, room_id: f.room_id.value || null, equipment_id: f.equipment_id.value || null };
      busy(btn, true);
      try { if (sess) await post(`/aesthetics/sessions/${sess.id}/reschedule`, b); else await post(`/aesthetics/packages/${P.id}/book`, b); toast(sess ? 'Sessão reagendada' : 'Sessão agendada', { tone: 'success' }); m.close(); done(); }
      catch (x) {
        const A = x.status === 409 && x.data && x.data.alternatives; if (!A) return toastError(x);
        alt.innerHTML = `<div class="callout">${icon('alert-triangle')}<div><b>${esc(x.message)}</b>
          ${A.equipment.length ? `<div style="margin-top:6px">Outro equipamento livre neste horário: ${A.equipment.map(e => `<button type="button" class="btn secondary sm" data-ae="${e.id}">${esc(e.name)}</button>`).join(' ')}</div>` : ''}
          ${A.rooms.length ? `<div style="margin-top:6px">Outra sala livre: ${A.rooms.map(e => `<button type="button" class="btn secondary sm" data-ar="${e.id}">${esc(e.name)}</button>`).join(' ')}</div>` : ''}
          ${A.times.length ? `<div style="margin-top:6px">Próximos horários livres: ${A.times.map(t => `<button type="button" class="btn secondary sm" data-at="${t}">${t}</button>`).join(' ')}</div>` : ''}
          ${!A.equipment.length && !A.rooms.length && !A.times.length ? '<div style="margin-top:6px">Nenhuma alternativa neste dia. Escolha outra data.</div>' : ''}</div></div>`;
        // escolher uma alternativa só preenche o campo (dá para trocar sala e aparelho juntos); depois é só salvar
        const pickAlt = (attr, field) => $$(`[${attr}]`, alt).forEach(b2 => b2.onclick = () => { f[field].value = b2.getAttribute(attr); $$(`[${attr}]`, alt).forEach(x => { x.classList.toggle('primary', x === b2); x.classList.toggle('secondary', x !== b2); }); });
        pickAlt('data-ae', 'equipment_id'); pickAlt('data-ar', 'room_id'); pickAlt('data-at', 'time');
      } finally { busy(btn, false); }
    };
    $('[data-ok]', m.el).onclick = e => send(e.currentTarget);
  }

  /* ----- Agenda de salas ----- */
  async function salas() {
    const r = await get(`/schedule/appointments?from=${st.date}&to=${st.date}`).catch(() => ({ rows: [] }));
    const rows = (r.rows || r.appointments || r || []).filter(a => a.status !== 'canceled');
    const col = (title, list) => `<div class="crm-col"><header><b>${esc(title)}</b><span class="hint">${list.length}</span></header>${list.map(a => `<div class="crm-card" style="cursor:default"><b>${hm(a.starts_at)}–${hm(a.ends_at)}</b><span class="hint">${esc(a.title)}${a.customer ? ' · ' + esc(a.customer) : ''}</span>${a.equipment ? `<span class="hint">${icon('zap')} ${esc(a.equipment)}</span>` : ''}</div>`).join('') || '<p class="hint" style="padding:6px">Livre o dia todo.</p>'}</div>`;
    box.innerHTML = `<div class="toolbar"><input class="input" type="date" id="sd" value="${st.date}" style="width:auto"><button class="btn secondary sm" id="sT">Hoje</button><span class="grow"></span><a class="btn ghost sm" href="#/agenda">Abrir a Agenda completa</a></div>
      ${S.rooms.length ? `<div class="crm-board">${S.rooms.map(rm => col(rm.name, rows.filter(a => a.room_id === rm.id))).join('')}</div>` : empty('calendar', 'Nenhuma sala cadastrada', 'Cadastre salas e equipamentos na Agenda (Configurar › Profissionais e recursos).', '<a class="btn primary" href="#/agenda">Abrir a Agenda</a>')}`;
    $('#sd', box).onchange = e => { if (e.target.value) { st.date = e.target.value; salas(); } };
    $('#sT', box).onclick = () => { st.date = S.today; salas(); };
  }

  /* ----- Importação conferida ----- */
  async function importacao() {
    const I = S.last_import_id ? await get('/aesthetics/imports/' + S.last_import_id).catch(() => null) : null;
    const KL = { package: 'Pacotes e créditos', session: 'Sessões', image: 'Imagens' };
    box.innerHTML = `<section class="card" style="margin-bottom:14px"><div class="card-h"><h3>Importar dados de outro sistema</h3></div>
        <p class="hint">Envie um arquivo JSON com <b>packages</b> (ref, customer_name, procedure, total_sessions, price_cents, paid_cents, valid_until), <b>sessions</b> (package_ref, date) e <b>images</b> (package_ref, purpose, name, data em base64). Cada linha é conferida: o que falhar aparece com o motivo e pode ser reprocessado sozinho.</p>
        <label class="btn primary sm">${icon('upload')}Escolher arquivo<input type="file" accept="application/json,.json" id="imF" hidden></label></section>
      ${I ? `<section class="card"><div class="card-h"><h3>Conferência</h3>${badge(I.status === 'released' ? 'Liberada para operar' : 'Em conferência', I.status === 'released' ? 'success' : 'warning')}<span class="hint">${fmtDateTime(I.created_at)}</span></div>
        <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(min(100%,170px),1fr));margin-bottom:12px">${Object.entries(I.counts).map(([k, c]) => `<div class="card kpi"><div class="l">${KL[k]}</div><div class="v num">${c.ok}</div><div class="hint">${c.error ? `<span class="dn">${c.error} com erro</span>` : 'sem erros'}</div></div>`).join('')}</div>
        ${I.items.filter(i => i.status === 'error').length ? `<div class="list">${I.items.filter(i => i.status === 'error').map(i => `<div><span class="t1"><b>${esc(KL[i.kind])}</b> · ${esc(i.ref || '')}<br><span class="hint dn">${esc(i.error)}</span>${i.attempts > 1 ? ` <span class="hint">(${i.attempts} tentativas)</span>` : ''}</span>
          ${i.kind === 'image' ? `<label class="btn secondary sm">Reenviar só esta imagem<input type="file" accept="image/png,image/jpeg,image/webp" data-rt="${i.id}" hidden></label>` : `<button class="btn secondary sm" data-rj="${i.id}">Tentar de novo</button>`}</div>`).join('')}</div>` : '<p class="hint">Nenhum item com erro.</p>'}
        ${I.status === 'review' ? `<div class="row" style="margin-top:12px"><span class="grow"></span><button class="btn primary" id="rel">Conferi: liberar a clínica para operar</button></div>` : ''}</section>` : ''}`;
    const f = $('#imF', box); f.onchange = async e => {
      const file = e.target.files[0]; if (!file) return;
      try { const data = JSON.parse(await file.text()); const r = await post('/aesthetics/imports', data); S.last_import_id = r.id; S.import_in_review = true; toast(`Importado: ${r.counts.package.ok} pacote(s), ${r.counts.session.ok} sessão(ões), ${r.counts.image.ok} imagem(ns)${r.errors ? ` · ${r.errors} com erro` : ''}`, { tone: r.errors ? 'error' : 'success' }); importacao(); }
      catch (x) { toastError(x.message ? x : { message: 'Arquivo inválido (use JSON)' }); }
    };
    $$('[data-rt]', box).forEach(inp => inp.onchange = async e => { const file = e.target.files[0]; if (!file) return; const data = await new Promise(res => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(file); });
      const it = I.items.find(i => i.id === inp.dataset.rt); try { await post(`/aesthetics/imports/${I.id}/items/${it.id}/retry`, { data, purpose: 'tracking', name: file.name }); toast('Item reprocessado'); importacao(); } catch (x) { toastError(x); } });
    $$('[data-rj]', box).forEach(b => b.onclick = () => toast('Corrija a linha no arquivo e importe só ela de novo', { tone: 'error' }));
    const rel = $('#rel', box); if (rel) rel.onclick = async () => {
      if (!await confirmDialog({ title: 'Liberar a clínica para operar?', message: `Conferido: ${I.counts.package.ok} pacote(s), ${I.counts.session.ok} sessão(ões) e ${I.counts.image.ok} imagem(ns).${I.errors ? `<br><b>${I.errors} item(ns) continuam com erro.</b>` : ''}`, confirm: 'Liberar' })) return;
      try { await post(`/aesthetics/imports/${I.id}/release`, {}); S.import_in_review = false; toast('Clínica liberada para operar', { tone: 'success' }); importacao(); } catch (x) { toastError(x); }
    };
  }

  /* ----- Indicadores (gestor) ----- */
  async function indicadores() {
    const r = await get(`/aesthetics/indicators?from=${st.from}&to=${st.to}`);
    box.innerHTML = `<div class="toolbar"><input class="input" type="date" id="f1" value="${st.from}" style="width:auto"><span class="hint">até</span><input class="input" type="date" id="f2" value="${st.to}" style="width:auto"><span class="grow"></span><span class="hint">${r.unit ? esc(r.unit) : ''}</span></div>
      <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(min(100%,190px),1fr));margin-bottom:14px">
        <div class="card kpi"><div class="l">Sessões realizadas ÷ vendidas</div><div class="v num">${r.ratio === null ? '<span class="nb">sem base no período</span>' : r.ratio.toLocaleString('pt-BR', { style: 'percent' })}</div><div class="hint">${r.sessions_done} de ${r.sessions_sold} sessão(ões)</div></div>
        <div class="card kpi"><div class="l">Receita recebida</div><div class="v num">${brl(r.revenue_cents)}</div><div class="hint">${r.payments} pagamento(s)</div></div></div>
      ${r.packages.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Cliente</th><th>Procedimento</th><th>Realizadas</th><th>Vendidas</th><th>%</th></tr></thead><tbody>${r.packages.map(p => `<tr class="click" data-pk="${p.id}"><td>${esc(p.customer || '')}${p.origin === 'import' ? ' ' + badge('Importado', 'neutral') : ''}</td><td>${esc(p.procedure)}</td><td class="num">${p.done}</td><td class="num">${p.sold}</td><td class="num">${p.ratio.toLocaleString('pt-BR', { style: 'percent' })}</td></tr>`).join('')}</tbody></table></div>` : empty('bar-chart', 'Nenhum pacote vendido no período')}`;
    const ch = () => { const a = $('#f1', box).value, b = $('#f2', box).value; if (a && b) { st.from = a; st.to = b; indicadores(); } };
    $('#f1', box).onchange = ch; $('#f2', box).onchange = ch;
    $$('[data-pk]', box).forEach(tr => tr.onclick = () => pkgDetail(tr.dataset.pk));
  }

  await show();
}
