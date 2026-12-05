// BOUT CRM: funil Kanban (arrastar), lista, follow-ups, relatórios e configuração (funis, etapas e metas).
import { get, post, put } from '../api.js';
import { delBtn, delBtnText, bindDelete } from '../trash.js';
import { $, $$, esc, icon, empty, errorBox, skeleton, drawer, modal, toast, toastError, busy, opts, badge, fmtDate, fmtDateFull, localToday, confirmDialog } from '../ui.js';

const brl = c => (c === null || c === undefined ? '—' : (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
const brlShort = c => (c >= 100000000 ? `R$ ${(c / 100000000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi` : c >= 100000 ? `R$ ${(c / 100000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil` : brl(c));
function parseMoney(v) {
  let s = String(v ?? '').replace(/[R$\s]/g, '').trim(); if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.'); else if ((s.match(/\./g) || []).length > 1) s = s.replace(/\./g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return NaN;
  const [i, d = ''] = s.split('.'); return Number(i) * 100 + Number((d + '00').slice(0, 2));
}
const moneyVal = c => (c === null || c === undefined || c === '' ? '' : (c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 }));
const STATUS = { open: ['Em aberto', 'neutral'], won: ['Venda realizada', 'success'], lost: ['Perdida', 'destructive'] };
const ACT = { note: ['Anotação', 'sticky-note'], call: ['Ligação', 'bell'], whatsapp: ['WhatsApp', 'mail'], email: ['E-mail', 'mail'], meeting: ['Reunião', 'users'], followup: ['Follow-up', 'clock'], stage: ['Etapa', 'arrow-up-right'], won: ['Venda', 'badge-check'], lost: ['Perda', 'x'], proposal: ['Proposta', 'file-text'], reopen: ['Reaberta', 'rotate-ccw'] };
const PKIND = { proposal: 'Proposta', quote: 'Orçamento', contract: 'Contrato' };
const PST = { draft: ['Rascunho', 'neutral'], sent: ['Enviada', 'accent'], accepted: ['Aceita', 'success'], rejected: ['Recusada', 'destructive'] };
const SOURCES = ['Indicação', 'Instagram', 'Facebook', 'Google', 'Site', 'WhatsApp', 'TikTok', 'LinkedIn', 'Evento', 'Ligação', 'Outro'];
const contact = d => d.customer || [d.lead_name, d.lead_company].filter(Boolean).join(' · ');
const initials = n => String(n || '?').split(' ').filter(Boolean).slice(0, 2).map(x => x[0]).join('').toUpperCase();
const waLink = (phone, text = '') => { let d = String(phone || '').replace(/\D/g, ''); if (d.length < 10) return null; if (!d.startsWith('55')) d = '55' + d; return `https://wa.me/${d}${text ? '?text=' + encodeURIComponent(text) : ''}`; };
const changed = () => window.dispatchEvent(new CustomEvent('bout:data'));

let SET = null;
async function setup(force) { if (!SET || force) SET = await get('/crm/setup'); return SET; }

/* ---------- formulário de negociação ---------- */
export async function openDealForm(app, { id = null, pipeline_id, stage_id, onSaved } = {}) {
  let S; try { S = await setup(true); } catch (e) { return toastError(e); }
  let d = { pipeline_id: pipeline_id || (S.pipelines.find(p => !p.archived_at) || {}).id, stage_id, owner_user_id: S.members.length ? app.S.boot.user.id : null };
  if (id) { try { d = await get('/crm/deals/' + id); } catch (e) { return toastError(e); } }
  const stages = S.stages.filter(s => s.pipeline_id === d.pipeline_id && s.kind === 'open');
  const dr = drawer({ title: id ? 'Editar negociação' : 'Nova negociação',
    body: `<form id="dF" class="form-grid" novalidate>
      <label class="field full"><span>Título *</span><input class="input" name="title" value="${esc(d.title)}" maxlength="160" required placeholder="Ex.: Site para a Padaria Sol"></label>
      <label class="field"><span>Valor (R$)</span><input class="input num" name="value" inputmode="decimal" value="${esc(moneyVal(d.value_cents))}" placeholder="0,00"></label>
      <label class="field"><span>Previsão de fechamento</span><input class="input" type="date" name="expected_close" value="${esc(d.expected_close || '')}"></label>
      ${!id ? `<label class="field"><span>Funil</span><select class="select" name="pipeline_id">${opts(S.pipelines.filter(p => !p.archived_at).map(p => [p.id, p.name]), d.pipeline_id)}</select></label>
      <label class="field"><span>Etapa</span><select class="select" name="stage_id">${opts(stages.map(s => [s.id, s.name]), d.stage_id || (stages[0] || {}).id)}</select></label>` : ''}
      <div class="full seg" id="who" style="justify-self:start"><button type="button" data-w="lead" class="${d.customer_id ? '' : 'on'}">Lead (novo contato)</button><button type="button" data-w="cust" class="${d.customer_id ? 'on' : ''}">Cliente cadastrado</button></div>
      <div class="full form-grid" id="wLead" ${d.customer_id ? 'hidden' : ''}>
        <label class="field"><span>Nome do contato *</span><input class="input" name="lead_name" value="${esc(d.lead_name)}" maxlength="120"></label>
        <label class="field"><span>Empresa</span><input class="input" name="lead_company" value="${esc(d.lead_company)}" maxlength="120"></label>
        <label class="field"><span>WhatsApp</span><input class="input" type="tel" name="lead_phone" value="${esc(d.lead_phone)}" maxlength="30"></label>
        <label class="field"><span>E-mail</span><input class="input" type="email" name="lead_email" value="${esc(d.lead_email)}" maxlength="160"></label></div>
      <div class="full" id="wCust" ${d.customer_id ? '' : 'hidden'}><label class="field"><span>Cliente *</span><input class="input" name="customer_name" list="dDl" value="${esc(d.customer || '')}" placeholder="Digite para buscar" autocomplete="off"><datalist id="dDl"></datalist><input type="hidden" name="customer_id" value="${esc(d.customer_id || '')}"></label></div>
      <label class="field"><span>Origem</span><input class="input" name="source" list="srcDl" value="${esc(d.source)}" maxlength="60" placeholder="Ex.: Instagram"><datalist id="srcDl">${[...new Set([...S.sources, ...SOURCES])].map(s => `<option value="${esc(s)}">`).join('')}</datalist></label>
      ${S.campaigns && S.campaigns.length ? `<label class="field"><span>Campanha (marketing)</span><select class="select" name="campaign_id">${opts([['', '—'], ...S.campaigns.map(c => [c.id, c.name])], d.campaign_id)}</select></label>` : ''}
      <label class="field"><span>Responsável</span><select class="select" name="owner_user_id" ${S.can.all ? '' : 'disabled'}>${opts(S.members.map(m => [m.id, m.name]), d.owner_user_id)}</select></label>
      <label class="field"><span>Comissão (%)</span><input class="input num" name="commission_pct" inputmode="decimal" value="${d.commission_bp === null || d.commission_bp === undefined ? '' : (d.commission_bp / 100).toLocaleString('pt-BR')}" placeholder="opcional"></label>
      ${!id ? `<label class="field"><span>Próximo follow-up</span><input class="input" type="date" name="followup_date" value="${localToday()}"></label>` : ''}
      <label class="field full"><span>Observações</span><textarea class="textarea" name="notes" maxlength="4000">${esc(d.notes)}</textarea></label>
    </form>`,
    footer: `<span class="grow"></span><button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="dF" id="dS">Salvar</button>` });
  const f = $('#dF', dr.el);
  let who = d.customer_id ? 'cust' : 'lead';
  $('#who', dr.el).onclick = e => { const b = e.target.closest('[data-w]'); if (!b) return; who = b.dataset.w; $$('#who button', dr.el).forEach(x => x.classList.toggle('on', x === b)); $('#wLead', dr.el).hidden = who !== 'lead'; $('#wCust', dr.el).hidden = who !== 'cust'; };
  if (f.pipeline_id) f.pipeline_id.onchange = () => { f.stage_id.innerHTML = opts(S.stages.filter(s => s.pipeline_id === f.pipeline_id.value && s.kind === 'open').map(s => [s.id, s.name]), ''); };
  let map = new Map(), tm;
  f.customer_name.oninput = () => {
    f.customer_id.value = map.get(f.customer_name.value) || '';
    clearTimeout(tm); const q = f.customer_name.value.trim(); if (q.length < 2 || map.has(f.customer_name.value)) return;
    tm = setTimeout(async () => { try { const r = await get('/customers?q=' + encodeURIComponent(q)); map = new Map(r.rows.map(c => [c.name, c.id])); $('#dDl', dr.el).innerHTML = r.rows.map(c => `<option value="${esc(c.name)}">`).join(''); f.customer_id.value = map.get(f.customer_name.value) || ''; } catch (_) {} }, 200);
  };
  f.onsubmit = async e => {
    e.preventDefault();
    const b = Object.fromEntries(new FormData(f)), btn = $('#dS', dr.el), v = b.value.trim() ? parseMoney(b.value) : 0;
    if (Number.isNaN(v)) return toast('Valor inválido', { tone: 'error' });
    if (who === 'cust' && !b.customer_id) return toast('Escolha o cliente na lista', { tone: 'error' });
    if (who === 'lead' && !b.lead_name.trim()) return toast('Digite o nome do contato', { tone: 'error' });
    const com = b.commission_pct.trim() ? Number(b.commission_pct.replace(',', '.')) : null;
    if (com !== null && !(com >= 0 && com <= 100)) return toast('Comissão entre 0 e 100%', { tone: 'error' });
    const body = { title: b.title, value_cents: v, expected_close: b.expected_close || null, source: b.source || null, ...(b.campaign_id !== undefined ? { campaign_id: b.campaign_id || null } : {}), owner_user_id: b.owner_user_id || d.owner_user_id, commission_pct: com, notes: b.notes || null,
      ...(who === 'cust' ? { customer_id: b.customer_id } : { customer_id: null, lead_name: b.lead_name, lead_company: b.lead_company || null, lead_phone: b.lead_phone || null, lead_email: b.lead_email || null }) };
    if (!id) Object.assign(body, { pipeline_id: b.pipeline_id, stage_id: b.stage_id, followup_date: b.followup_date || null });
    busy(btn, true);
    try { const r = id ? await put('/crm/deals/' + id, body) : await post('/crm/deals', body); dr.close(); toast(id ? 'Negociação atualizada' : 'Negociação criada', { tone: 'success' }); changed(); onSaved && onSaved(id || r.id); }
    catch (x) { toastError(x); busy(btn, false); }
  };
}

/* ---------- registrar venda / perda ---------- */
async function askWon(app, d) {
  const S = await setup();
  const m = modal({ title: 'Registrar venda', body: `<form id="wF" class="form-grid"><p class="full"><b>${esc(d.title)}</b> · ${brl(d.value_cents)}</p>
    ${!d.customer_id ? `<label class="check full"><input type="checkbox" name="create_customer" checked> <span>Cadastrar ${esc(d.lead_company || d.lead_name)} como cliente</span></label>` : ''}
    ${S.can.finance && !d.fin_entry_id && d.value_cents > 0 ? `<label class="check full"><input type="checkbox" name="rec" id="wRec"> <span>Lançar a receber no Financeiro</span></label><label class="field" id="wDue" hidden><span>Vencimento</span><input class="input" type="date" name="due" value="${localToday()}"></label>` : ''}
    </form>`, actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="wF">Registrar venda</button>' });
  const rc = $('#wRec', m.el); if (rc) rc.onchange = () => { $('#wDue', m.el).hidden = !rc.checked; };
  return new Promise(res => {
    $('#wF', m.el).onsubmit = e => { e.preventDefault(); const f = e.target; m.close(); res({ create_customer: f.create_customer ? f.create_customer.checked : undefined, receivable: f.rec && f.rec.checked ? { due_date: f.due.value } : null }); };
    m.el.addEventListener('close', () => res(null));
  });
}
async function askLost(d) {
  const S = await setup();
  const m = modal({ title: 'Venda perdida', body: `<form id="lF" class="form-grid"><p class="full"><b>${esc(d.title)}</b></p><label class="field full"><span>Motivo da perda *</span><input class="input" name="reason" list="lrDl" maxlength="160" required placeholder="Ex.: Preço, Escolheu concorrente, Sem retorno"><datalist id="lrDl">${[...new Set([...S.lost_reasons, 'Preço', 'Escolheu concorrente', 'Sem retorno', 'Sem orçamento', 'Momento errado', 'Não era o perfil'])].map(r => `<option value="${esc(r)}">`).join('')}</datalist></label></form>`,
    actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="lF">Marcar como perdida</button>' });
  return new Promise(res => { $('#lF', m.el).onsubmit = e => { e.preventDefault(); const r = e.target.reason.value.trim(); if (!r) return; m.close(); res(r); }; m.el.addEventListener('close', () => res(null)); });
}
async function moveDeal(app, d, stage, before_id = null) {
  const body = { stage_id: stage.id, before_id };
  if (stage.kind === 'won' && d.status !== 'won') { const w = await askWon(app, d); if (!w) return false; Object.assign(body, w); }
  if (stage.kind === 'lost' && d.status !== 'lost') { const r = await askLost(d); if (!r) return false; body.reason = r; }
  try { await post(`/crm/deals/${d.id}/move`, body); if (stage.kind === 'won') toast('Venda registrada! 🎉', { tone: 'success' }); changed(); return true; } catch (x) { toastError(x); return false; }
}

/* ---------- detalhes da negociação ---------- */
export async function openDeal(app, id) {
  let d, S;
  try { [d, S] = await Promise.all([get('/crm/deals/' + id), setup()]); } catch (e) { return toastError(e); }
  const M = S.can.manage, t = localToday(), phone = d.customer_phone || d.lead_phone, wa = waLink(phone);
  const stages = S.stages.filter(s => s.pipeline_id === d.pipeline_id);
  const pendFu = d.activities.filter(a => a.kind === 'followup' && !a.done_at).sort((a, b) => a.due_date.localeCompare(b.due_date));
  const dr = drawer({ title: d.title, body: `<div style="display:grid;gap:16px">
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">${badge(STATUS[d.status][0], STATUS[d.status][1])}${d.status === 'open' ? badge(d.stage, 'accent') : ''}${d.source ? badge(d.source, 'neutral') : ''}${d.fin_entry_id ? badge('A receber lançado', 'success') : ''}</div>
      <div class="list">
        <div><span class="t1">${icon('dollar-sign')} Valor</span><b class="num">${brl(d.value_cents)}</b></div>
        <div><span class="t1">${icon('user')} ${esc(contact(d))}${phone ? ' · ' + esc(phone) : ''}</span>${d.customer_id && app.can('customers.view') ? `<a class="hint" href="#/clientes?id=${d.customer_id}" data-close>ficha</a>` : ''}</div>
        ${d.lead_email || d.customer_email ? `<div><span class="t1">${icon('mail')} ${esc(d.lead_email || d.customer_email)}</span></div>` : ''}
        <div><span class="t1">${icon('users')} Responsável: ${esc(d.owner || '—')}${d.commission_bp ? ` · comissão ${(d.commission_bp / 100).toLocaleString('pt-BR')}%` : ''}</span></div>
        ${d.expected_close ? `<div><span class="t1">${icon('target')} Previsão de fechamento: ${fmtDateFull(d.expected_close)}</span></div>` : ''}
        ${d.lost_reason ? `<div><span class="t1 dn">${icon('x')} Motivo da perda: ${esc(d.lost_reason)}</span></div>` : ''}
        ${d.notes ? `<div><span class="t1" style="white-space:normal">${esc(d.notes)}</span></div>` : ''}
      </div>
      ${M ? `<div style="display:flex;gap:8px;flex-wrap:wrap">
        ${d.status === 'open' ? `<button class="btn primary sm" id="won">${icon('badge-check')}Ganhou</button><button class="btn secondary sm" id="lost">${icon('x')}Perdeu</button>` : `<button class="btn secondary sm" id="reopen">${icon('rotate-ccw')}Reabrir</button>`}
        <button class="btn secondary sm" id="edit">${icon('edit')}Editar</button>
        ${wa ? `<a class="btn secondary sm" href="${esc(wa)}" target="_blank" rel="noopener">${icon('mail')}WhatsApp</a>` : ''}
        <button class="btn ghost sm" id="arch">${icon('archive')}${d.archived_at ? 'Restaurar' : 'Arquivar'}</button>${d.archived_at ? delBtnText('crm_deal', id, d.title).replace('btn danger-ghost', 'btn danger-ghost sm') : ''}</div>
        ${d.status === 'open' ? `<label class="field"><span>Etapa</span><select class="select" id="stSel">${opts(stages.map(s => [s.id, s.name]), d.stage_id)}</select></label>` : ''}` : ''}
      <section><div class="card-h" style="margin-bottom:8px">${icon('clock')}<h3>Follow-ups</h3></div>
        ${pendFu.length ? `<div class="list">${pendFu.map(a => `<div><span class="t1 ${a.due_date < t ? 'dn' : ''}">${fmtDateFull(a.due_date)} · ${esc(a.body || '')}</span>${M ? `<button class="btn secondary sm" data-done="${a.id}">${icon('check')}Feito</button>` : ''}</div>`).join('')}</div>` : '<p class="hint">Nenhum follow-up pendente.</p>'}
        ${M && d.status === 'open' ? `<form id="fuF" style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap"><input class="input" type="date" name="due_date" value="${localToday()}" style="width:auto"><input class="input" name="body" maxlength="300" placeholder="O que fazer" style="flex:1;min-width:140px"><button class="btn secondary sm">${icon('plus')}Agendar</button></form>` : ''}</section>
      <section><div class="card-h" style="margin-bottom:8px">${icon('file-text')}<h3>Propostas, orçamentos e contratos</h3>${M ? `<button class="btn ghost sm" id="newP" style="margin-left:auto">${icon('plus')}Nova</button>` : ''}</div>
        ${d.proposals.length ? `<div class="list">${d.proposals.map(p => `<div><span class="t1">${PKIND[p.kind]} nº ${p.number} · ${esc(p.title)}</span><b class="num">${brl(p.total_cents)}</b>${badge(...PST[p.status])}<button class="icon-btn" data-prop="${p.id}" aria-label="Abrir">${icon('chevron-right')}</button></div>`).join('')}</div>` : '<p class="hint">Nenhuma ainda.</p>'}</section>
      <section><div class="card-h" style="margin-bottom:8px">${icon('history')}<h3>Histórico de contatos</h3></div>
        ${M ? `<form id="acF" class="crm-act"><select class="select" name="kind">${opts(['note', 'call', 'whatsapp', 'email', 'meeting'].map(k => [k, ACT[k][0]]), 'note')}</select><textarea class="textarea" name="body" maxlength="4000" placeholder="O que foi conversado?" required></textarea><button class="btn secondary sm">Registrar</button></form>` : ''}
        <div class="crm-tl">${d.activities.filter(a => a.kind !== 'followup' || a.done_at).map(a => `<div class="crm-tli k-${a.kind}">${icon(ACT[a.kind][1])}<div><b>${ACT[a.kind][0]}</b><span class="hint"> · ${esc(a.user || '')} · ${new Date(a.created_at).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</span><p>${esc(a.kind === 'followup' ? `Follow-up feito: ${a.body}` : a.body || '')}</p></div></div>`).join('') || '<p class="hint">Sem registros.</p>'}</div></section>
    </div>`, footer: '<span class="grow"></span><button class="btn secondary" data-close>Fechar</button>' });
  const reload = () => { dr.close(); openDeal(app, id); };
  const el = dr.el;
  bindDelete(el, () => { dr.close(); changed(); });
  el.addEventListener('click', async e => {
    if (e.target.closest('#won')) { const w = await askWon(app, d); if (!w) return; try { await post(`/crm/deals/${id}/won`, w); toast('Venda registrada! 🎉', { tone: 'success' }); changed(); reload(); } catch (x) { toastError(x); } }
    if (e.target.closest('#lost')) { const r = await askLost(d); if (!r) return; try { await post(`/crm/deals/${id}/lost`, { reason: r }); toast('Marcada como perdida'); changed(); reload(); } catch (x) { toastError(x); } }
    if (e.target.closest('#reopen')) { const st = stages.find(s => s.kind === 'open'); try { await post(`/crm/deals/${id}/move`, { stage_id: st.id }); toast('Negociação reaberta'); changed(); reload(); } catch (x) { toastError(x); } }
    if (e.target.closest('#edit')) { dr.close(); openDealForm(app, { id, onSaved: () => openDeal(app, id) }); }
    if (e.target.closest('#arch')) { if (!d.archived_at && !(await confirmDialog({ title: 'Arquivar negociação?', message: 'Sai do funil e das listas; o histórico fica guardado e você pode restaurar.', confirm: 'Arquivar' }))) return; try { await post(`/crm/deals/${id}/archive`, { restore: !!d.archived_at }); dr.close(); changed(); } catch (x) { toastError(x); } }
    const dn = e.target.closest('[data-done]'); if (dn) { try { await post(`/crm/activities/${dn.dataset.done}/done`, {}); changed(); reload(); } catch (x) { toastError(x); } }
    if (e.target.closest('#newP')) openProposal(app, d, null, reload);
    const pp = e.target.closest('[data-prop]'); if (pp) openProposal(app, d, pp.dataset.prop, reload);
  });
  const ss = $('#stSel', el); if (ss) ss.onchange = async () => { const st = stages.find(s => s.id === ss.value); if (await moveDeal(app, d, st)) reload(); else ss.value = d.stage_id; };
  const fu = $('#fuF', el); if (fu) fu.onsubmit = async e => { e.preventDefault(); const b = Object.fromEntries(new FormData(fu)); try { await post(`/crm/deals/${id}/activities`, { kind: 'followup', due_date: b.due_date, body: b.body || null }); changed(); reload(); } catch (x) { toastError(x); } };
  const ac = $('#acF', el); if (ac) ac.onsubmit = async e => { e.preventDefault(); const b = Object.fromEntries(new FormData(ac)); if (!b.body.trim()) return; try { await post(`/crm/deals/${id}/activities`, b); reload(); } catch (x) { toastError(x); } };
}

/* ---------- propostas ---------- */
async function openProposal(app, deal, pid, after) {
  let p = { kind: 'proposal', title: deal.title, items: [{ description: deal.title, quantity: 1, unit_cents: deal.value_cents || 0 }], discount_cents: 0, status: 'draft' };
  if (pid) { try { p = await get('/crm/proposals/' + pid); } catch (e) { return toastError(e); } }
  const ro = p.status === 'accepted' ? 'disabled' : '';
  const row = it => `<div class="crm-it"><input class="input" name="d" value="${esc(it.description)}" maxlength="300" placeholder="Descrição" ${ro}><input class="input num" name="q" type="number" min="1" value="${esc(it.quantity)}" ${ro}><input class="input num" name="u" inputmode="decimal" value="${esc(moneyVal(it.unit_cents))}" placeholder="0,00" ${ro}><b class="num tot"></b>${ro ? '' : `<button type="button" class="icon-btn" data-rm aria-label="Remover">${icon('x')}</button>`}</div>`;
  const m = modal({ title: pid ? `${PKIND[p.kind]} nº ${p.number}` : 'Nova proposta', size: 'lg', body: `<form id="pF" class="form-grid">
      <label class="field"><span>Tipo</span><select class="select" name="kind" ${ro}>${opts(Object.entries(PKIND), p.kind)}</select></label>
      <label class="field"><span>Válida até</span><input class="input" type="date" name="valid_until" value="${esc(p.valid_until || '')}" ${ro}></label>
      <label class="field full"><span>Título *</span><input class="input" name="title" value="${esc(p.title)}" maxlength="160" ${ro}></label>
      <div class="full"><div class="crm-it head"><span>Item</span><span>Qtd.</span><span>Valor unit.</span><span>Total</span><span></span></div><div id="its">${p.items.map(row).join('')}</div>${ro ? '' : `<button type="button" class="btn ghost sm" id="addIt">${icon('plus')}Adicionar item</button>`}</div>
      <label class="field"><span>Desconto (R$)</span><input class="input num" name="discount" inputmode="decimal" value="${esc(moneyVal(p.discount_cents))}" placeholder="0,00" ${ro}></label>
      <div class="field"><span>Total</span><b class="num" id="ptot" style="font-size:20px"></b></div>
      <label class="field full"><span>${p.kind === 'contract' ? 'Cláusulas do contrato' : 'Condições (pagamento, prazo, garantia…)'}</span><textarea class="textarea" name="terms" maxlength="20000" rows="6" ${ro}>${esc(p.terms)}</textarea></label>
    </form>`,
    actions: `${pid ? `<button class="btn ghost" id="pPrint">${icon('file-text')}Imprimir / PDF</button><select class="select" id="pSt" style="width:auto">${opts(Object.entries(PST).map(([k, v]) => [k, v[0]]), p.status)}</select>` : ''}<span class="grow"></span><button class="btn secondary" data-close>Fechar</button>${ro ? '' : '<button class="btn primary" form="pF">Salvar</button>'}` });
  const f = $('#pF', m.el);
  const calc = () => { let sub = 0; $$('.crm-it:not(.head)', f).forEach(r => { const q = parseInt($('[name=q]', r).value, 10) || 0, u = parseMoney($('[name=u]', r).value) || 0; $('.tot', r).textContent = brl(q * u); sub += q * u; }); const dsc = parseMoney(f.discount.value) || 0; $('#ptot', m.el).textContent = brl(sub - dsc); };
  f.addEventListener('input', calc); calc();
  f.addEventListener('click', e => { if (e.target.closest('[data-rm]') && $$('.crm-it:not(.head)', f).length > 1) { e.target.closest('.crm-it').remove(); calc(); } if (e.target.closest('#addIt')) { $('#its', f).insertAdjacentHTML('beforeend', row({ description: '', quantity: 1, unit_cents: null })); calc(); } });
  f.onsubmit = async e => {
    e.preventDefault();
    const items = $$('.crm-it:not(.head)', f).map(r => ({ description: $('[name=d]', r).value.trim(), quantity: parseInt($('[name=q]', r).value, 10), unit_cents: parseMoney($('[name=u]', r).value) }));
    if (items.some(i => !i.description || !(i.quantity >= 1) || Number.isNaN(i.unit_cents) || i.unit_cents === null)) return toast('Confira descrição, quantidade e valor de cada item', { tone: 'error' });
    const disc = parseMoney(f.discount.value) || 0; if (Number.isNaN(disc)) return toast('Desconto inválido', { tone: 'error' });
    const body = { kind: f.kind.value, title: f.title.value, valid_until: f.valid_until.value || null, terms: f.terms.value || null, discount_cents: disc, items };
    try { pid ? await put('/crm/proposals/' + pid, body) : await post(`/crm/deals/${deal.id}/proposals`, body); m.close(); toast('Proposta salva', { tone: 'success' }); after && after(); } catch (x) { toastError(x); }
  };
  const ps = $('#pSt', m.el); if (ps) ps.onchange = async () => { try { await post(`/crm/proposals/${pid}/status`, { status: ps.value }); toast('Situação atualizada', { tone: 'success' }); m.close(); after && after(); } catch (x) { toastError(x); } };
  const pr = $('#pPrint', m.el); if (pr) pr.onclick = () => printProposal(p);
}
function printProposal(p) {
  const w = window.open('', '_blank'); if (!w) return toast('Permita pop-ups para imprimir', { tone: 'error' });
  const c = p.company, logo = c.logo && /^data:image\/(png|jpeg|webp|svg\+xml);base64,/.test(c.logo) ? `<img src="${c.logo}" style="max-height:56px;max-width:180px">` : '';
  w.document.write(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(PKIND[p.kind])} nº ${p.number}</title><style>
    body{font:14px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#111;max-width:780px;margin:32px auto;padding:0 24px}
    header{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #111;padding-bottom:14px;margin-bottom:20px}
    h1{font-size:22px;margin:0}h2{font-size:15px;margin:22px 0 8px}table{width:100%;border-collapse:collapse}th,td{padding:8px;border-bottom:1px solid #ddd;text-align:left}
    td.r,th.r{text-align:right}.tot td{font-weight:700;border-bottom:0}.muted{color:#666}pre{white-space:pre-wrap;font:inherit}.sign{display:flex;gap:40px;margin-top:60px}.sign div{flex:1;border-top:1px solid #111;padding-top:6px;text-align:center}
    @media print{body{margin:0}}</style></head><body>
    <header><div>${logo}<h1>${esc(c.name)}</h1>${c.profile ? `<div class="muted">${esc(c.profile.legal_name)}${c.profile.document ? ' · ' + esc(c.profile.document) : ''}<br>${esc(c.profile.email || '')}${c.profile.phone ? ' · ' + esc(c.profile.phone) : ''}</div>` : ''}</div>
      <div style="text-align:right"><b>${esc(PKIND[p.kind])} nº ${p.number}</b><div class="muted">Emitida em ${fmtDateFull(p.created_at.slice(0, 10))}${p.valid_until ? `<br>Válida até ${fmtDateFull(p.valid_until)}` : ''}</div></div></header>
    <p><b>Para:</b> ${esc(p.deal.customer || '')}${p.deal.contact && p.deal.contact !== p.deal.customer ? ` (A/C ${esc(p.deal.contact)})` : ''}${p.deal.email ? ' · ' + esc(p.deal.email) : ''}${p.deal.phone ? ' · ' + esc(p.deal.phone) : ''}</p>
    <h2>${esc(p.title)}</h2>
    <table><thead><tr><th>Item</th><th class="r">Qtd.</th><th class="r">Valor unit.</th><th class="r">Total</th></tr></thead><tbody>
    ${p.items.map(i => `<tr><td>${esc(i.description)}</td><td class="r">${i.quantity}</td><td class="r">${brl(i.unit_cents)}</td><td class="r">${brl(i.quantity * i.unit_cents)}</td></tr>`).join('')}
    ${p.discount_cents ? `<tr><td colspan="3" class="r">Subtotal</td><td class="r">${brl(p.subtotal_cents)}</td></tr><tr><td colspan="3" class="r">Desconto</td><td class="r">− ${brl(p.discount_cents)}</td></tr>` : ''}
    <tr class="tot"><td colspan="3" class="r">Total</td><td class="r">${brl(p.total_cents)}</td></tr></tbody></table>
    ${p.terms ? `<h2>${p.kind === 'contract' ? 'Cláusulas' : 'Condições'}</h2><pre>${esc(p.terms)}</pre>` : ''}
    ${p.kind === 'contract' ? `<div class="sign"><div>${esc(c.name)}</div><div>${esc(p.deal.customer || '')}</div></div>` : `<p class="muted" style="margin-top:30px">Responsável: ${esc(p.deal.owner || '')}</p>`}
    </body></html>`);
  w.document.close(); w.focus(); setTimeout(() => w.print(), 300);
}

/* ---------- página ---------- */
export default async function render({ root, query, app, route }) {
  let S; try { S = await setup(true); } catch (e) { root.innerHTML = errorBox(e, false); return; }
  // Monte seu app: só as partes que a empresa deixou ligadas (Configurar fica sempre para quem pode)
  const TABS = [...app.area.visible('crm', [['funil', 'Funil', 'kanban'], ['lista', 'Lista', 'file-text'], ['followups', 'Follow-ups', 'clock'], ['relatorios', 'Relatórios', 'bar-chart']]), ...(S.can.settings ? [['config', 'Configurar', 'settings']] : [])];
  const st = { tab: TABS.some(t => t[0] === query.get('aba')) ? query.get('aba') : TABS[0][0], pipeline: (S.pipelines.find(p => !p.archived_at) || {}).id, owner: '', q: '', status: 'open', page: 1, preset: 'month' };
  root.innerHTML = `<div class="ph"><div><h2>${esc(app.label(route))}</h2><p>${S.can.all ? 'Negociações de toda a equipe.' : 'Suas negociações.'}</p></div>
    <div class="actions">${app.area.button(route)}${S.can.manage ? `<button class="btn primary" id="nD">${icon('plus')}Nova negociação</button>` : ''}</div></div>
    <div class="seg fin-tabs" style="margin-bottom:18px">${TABS.map(([k, t, ic]) => `<button data-tab="${k}" class="${k === st.tab ? 'on' : ''}">${icon(ic)}${t}</button>`).join('')}</div>
    <div id="crm">${skeleton(6)}</div>`;
  const box = $('#crm', root);
  async function show() {
    $$('[data-tab]', root).forEach(b => b.classList.toggle('on', b.dataset.tab === st.tab));
    history.replaceState(null, '', `#/${route.path}?aba=${st.tab}`);
    window.dispatchEvent(new CustomEvent('bout:subnav'));
    try { await ({ funil, lista, followups, relatorios, config })[st.tab](); }
    catch (e) { box.innerHTML = errorBox(e); const r = $('[data-retry]', box); if (r) r.onclick = show; }
  }
  const filters = () => `<div class="toolbar">${S.pipelines.filter(p => !p.archived_at).length > 1 ? `<select class="select" id="pp" style="width:auto">${opts(S.pipelines.filter(p => !p.archived_at).map(p => [p.id, p.name]), st.pipeline)}</select>` : ''}
    ${S.can.all ? `<select class="select" id="ow" style="width:auto">${opts([['', 'Toda a equipe'], ...S.members.map(m => [m.id, m.name])], st.owner)}</select>` : ''}
    <input class="input" type="search" id="qq" placeholder="Buscar negociação ou contato" value="${esc(st.q)}"></div>`;

  /* ----- Kanban ----- */
  async function funil() {
    const r = await get(`/crm/board?pipeline=${st.pipeline || ''}&owner=${st.owner}&q=${encodeURIComponent(st.q)}`);
    const t = r.today, all = r.stages.flatMap(s => s.deals);
    const openTotal = r.stages.filter(s => s.kind === 'open').reduce((a, s) => a + s.total_cents, 0);
    box.innerHTML = `${filters()}<p class="hint" style="margin:-4px 0 12px">${all.filter(d => d.status === 'open').length} em aberto · ${brl(openTotal)} no funil${S.can.manage ? ' · arraste os cartões entre as etapas' : ''}. Ganhas e perdidas mostram os últimos 30 dias.</p>
      <div class="crm-board">${r.stages.map(s => `<section class="crm-col k-${s.kind}" data-stage="${s.id}"><header><b>${esc(s.name)}</b><span class="hint">${s.deals.length} · ${brlShort(s.total_cents)}</span></header>
        <div class="crm-cards">${s.deals.map(d => `<article class="crm-card ${d.next_followup && d.next_followup < t && d.status === 'open' ? 'late' : ''}" data-id="${d.id}" ${S.can.manage ? 'draggable="true"' : ''} tabindex="0">
          <b>${esc(d.title)}</b><span class="hint">${esc(contact(d))}</span>
          <div class="ft"><b class="num">${brl(d.value_cents)}</b>${d.next_followup && d.status === 'open' ? `<span class="fu ${d.next_followup < t ? 'dn' : d.next_followup === t ? 'today' : ''}">${icon('clock')}${d.next_followup === t ? 'hoje' : fmtDate(d.next_followup)}</span>` : ''}<span class="av" title="${esc(d.owner || '')}">${esc(initials(d.owner))}</span></div></article>`).join('') || '<p class="hint crm-empty">Vazio</p>'}</div></section>`).join('')}</div>`;
    if (S.can.manage) bindDrag(r);
  }
  function bindDrag(r) {
    const all = r.stages.flatMap(s => s.deals);
    let dragId = null;
    box.querySelectorAll('.crm-card[draggable]').forEach(c => {
      c.addEventListener('dragstart', e => { dragId = c.dataset.id; c.classList.add('drag'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', dragId); });
      c.addEventListener('dragend', () => { c.classList.remove('drag'); box.querySelectorAll('.over').forEach(x => x.classList.remove('over')); });
    });
    box.querySelectorAll('.crm-col').forEach(col => {
      col.addEventListener('dragover', e => { if (!dragId) return; e.preventDefault(); col.classList.add('over'); });
      col.addEventListener('dragleave', e => { if (!col.contains(e.relatedTarget)) col.classList.remove('over'); });
      col.addEventListener('drop', async e => {
        e.preventDefault(); col.classList.remove('over'); if (!dragId) return;
        const d = all.find(x => x.id === dragId), stage = r.stages.find(s => s.id === col.dataset.stage);
        const tgt = e.target.closest('.crm-card'); const before = tgt && tgt.dataset.id !== dragId ? tgt.dataset.id : null;
        dragId = null;
        if (!d || (stage.id === d.stage_id && !before)) return;
        if (await moveDeal(app, d, stage, before)) show();
      });
    });
  }

  /* ----- lista ----- */
  async function lista() {
    const r = await get(`/crm/deals?status=${st.status}&owner=${st.owner}&q=${encodeURIComponent(st.q)}&page=${st.page}`);
    box.innerHTML = `${filters()}<div class="toolbar"><div class="seg" id="ls">${[['open', 'Em aberto'], ['won', 'Ganhas'], ['lost', 'Perdidas'], ['all', 'Todas'], ['archived', 'Arquivadas']].map(([k, l]) => `<button data-ls="${k}" class="${st.status === k ? 'on' : ''}">${l}</button>`).join('')}</div><span class="grow"></span><button class="btn secondary sm" id="exp">${icon('file-text')}Exportar CSV</button></div>
      ${r.rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Negociação</th><th class="hm">Etapa</th><th class="r">Valor</th><th class="hm">Responsável</th><th class="hm">${st.status === 'won' ? 'Fechada em' : st.status === 'lost' ? 'Perdida em' : 'Follow-up'}</th></tr></thead><tbody>
        ${r.rows.map(d => `<tr class="click" data-id="${d.id}" tabindex="0"><td><b style="font-weight:550">${esc(d.title)}</b><div class="hint">${esc(contact(d))}${d.source ? ' · ' + esc(d.source) : ''}</div></td><td class="hm">${d.status === 'open' ? esc(d.stage) : badge(...STATUS[d.status])}</td><td class="r num">${brl(d.value_cents)}</td><td class="sub hm">${esc(d.owner || '—')}</td>
          <td class="sub hm ${d.status === 'open' && d.next_followup && d.next_followup < r.today ? 'dn' : ''}">${st.status === 'won' ? fmtDateFull(d.won_at) : st.status === 'lost' ? `${fmtDateFull(d.lost_at)}<div class="hint">${esc(d.lost_reason || '')}</div>` : d.next_followup ? fmtDateFull(d.next_followup) : '—'}</td></tr>`).join('')}</tbody></table></div>
        <div class="pager"><span>${r.total} negociação${r.total === 1 ? '' : 'ões'} · ${brl(r.value_cents)}</span>${r.pages > 1 ? `<button class="btn secondary sm" data-pg="-1" ${r.page <= 1 ? 'disabled' : ''}>Anterior</button><button class="btn secondary sm" data-pg="1" ${r.page >= r.pages ? 'disabled' : ''}>Próxima</button>` : ''}</div>`
        : empty('kanban', 'Nenhuma negociação aqui')}`;
  }
  async function exportCsv() {
    try {
      const r = await get(`/crm/deals?status=${st.status}&owner=${st.owner}&q=${encodeURIComponent(st.q)}&export=1`);
      const cell = v => { const s = String(v ?? ''); return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
      const lines = [['Negociação', 'Contato', 'Empresa', 'Telefone', 'E-mail', 'Origem', 'Etapa', 'Situação', 'Valor', 'Responsável', 'Criada em', 'Fechada em', 'Motivo da perda'].join(';'),
        ...r.rows.map(d => [d.title, d.customer || d.lead_name, d.lead_company, d.customer_phone || d.lead_phone, d.customer_email || d.lead_email, d.source, d.stage, STATUS[d.status][0], moneyVal(d.value_cents), d.owner, fmtDateFull(d.created_at.slice(0, 10)), d.won_at || d.lost_at ? fmtDateFull(d.won_at || d.lost_at) : '', d.lost_reason].map(cell).join(';'))];
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' })); a.download = `crm-${localToday()}.csv`; document.body.appendChild(a); a.click(); a.remove();
    } catch (e) { toastError(e); }
  }

  /* ----- follow-ups ----- */
  async function followups() {
    const r = await get('/crm/followups');
    const grp = (title, L, cls) => `<section class="card" style="margin-bottom:14px"><div class="card-h">${icon('clock')}<h3 class="${cls}">${title}</h3><span class="hint">${L.length}</span></div>
      ${L.length ? `<div class="list">${L.map(f => { const wa = waLink(f.phone, `Olá${f.contact ? ', ' + f.contact.split(' ')[0] : ''}! Tudo bem?`); return `<div><span class="t1"><a href="#" data-open="${f.deal_id}"><b style="font-weight:550">${esc(f.title)}</b></a><span class="hint"> · ${esc(f.contact || '')} · ${esc(f.body || '')}${S.can.all ? ' · ' + esc(f.owner || '') : ''}</span></span><span class="hint ${cls}">${fmtDateFull(f.due_date)}</span>${wa ? `<a class="btn ghost sm" href="${esc(wa)}" target="_blank" rel="noopener">WhatsApp</a>` : ''}${S.can.manage ? `<button class="btn secondary sm" data-fdone="${f.id}">${icon('check')}Feito</button>` : ''}</div>`; }).join('')}</div>` : '<p class="hint">Nada aqui.</p>'}</section>`;
    box.innerHTML = grp('Vencidos', r.overdue, 'dn') + grp('Hoje', r.today_list, '') + grp('Próximos', r.upcoming, '');
  }

  /* ----- relatórios ----- */
  function presetRange(p) {
    const t = localToday(), d = new Date(t + 'T12:00:00'), iso = x => x.toISOString().slice(0, 10);
    if (p === 'last_month') return [iso(new Date(d.getFullYear(), d.getMonth() - 1, 1, 12)), iso(new Date(d.getFullYear(), d.getMonth(), 0, 12))];
    if (p === '90d') { const x = new Date(d); x.setDate(x.getDate() - 89); return [iso(x), t]; }
    if (p === 'year') return [t.slice(0, 4) + '-01-01', t];
    return [t.slice(0, 8) + '01', t];
  }
  async function relatorios() {
    const [from, to] = presetRange(st.preset);
    const r = await get(`/crm/reports?from=${from}&to=${to}`);
    const goal = r.team_goal_cents, goalPct = goal ? Math.min(100, Math.round((r.won_cents / goal) * 100)) : 0;
    const mx = Math.max(1, ...r.pipeline.map(x => x.v));
    box.innerHTML = `<div class="toolbar"><div class="seg" id="rp">${[['month', 'Este mês'], ['last_month', 'Mês passado'], ['90d', '90 dias'], ['year', 'Este ano']].map(([k, l]) => `<button data-rp="${k}" class="${st.preset === k ? 'on' : ''}">${l}</button>`).join('')}</div><span class="hint">${fmtDateFull(from)} a ${fmtDateFull(to)}${r.scope === 'mine' ? ' · só as suas' : ''}</span></div>
      <div class="dash">
        <section class="card kpi"><div class="l">${icon('badge-check')}Vendas</div><div class="v num up">${brl(r.won_cents)}</div><div class="d"><span>${r.won_count} venda${r.won_count === 1 ? '' : 's'}${r.avg_ticket_cents ? ' · ticket médio ' + brl(r.avg_ticket_cents) : ''}</span></div></section>
        <section class="card kpi"><div class="l">${icon('target')}Taxa de conversão</div><div class="v num">${r.conversion_pct === null ? '—' : r.conversion_pct.toLocaleString('pt-BR') + '%'}</div><div class="d"><span>${r.won_count} ganhas × ${r.lost_count} perdidas</span></div></section>
        <section class="card kpi"><div class="l">${icon('users')}Novas negociações</div><div class="v num">${r.created}</div><div class="d"><span>${r.avg_cycle_days !== null ? `ciclo médio de ${r.avg_cycle_days.toLocaleString('pt-BR')} dias` : 'criadas no período'}</span></div></section>
        <section class="card kpi"><div class="l">${icon('target')}Meta da equipe (${r.goal_month.split('-').reverse().join('/')})</div><div class="v num">${goal ? goalPct + '%' : '—'}</div><div class="d">${goal ? `<span>${brl(r.won_cents)} de ${brl(goal)}</span>` : `<span>${S.can.settings ? 'defina em Configurar' : 'sem meta definida'}</span>`}</div></section>
        <section class="card w2"><div class="card-h">${icon('layers')}<h3>Funil em aberto</h3><span class="hint">valor e valor ponderado pela chance</span></div>
          ${r.pipeline.length ? `<div class="prio fin-bars">${r.pipeline.map(x => `<div><span title="${esc(x.pipeline)}">${esc(x.name)} (${x.n})</span><span class="bar"><i style="width:${(x.v / mx) * 100}%"></i></span><b class="num">${brlShort(x.v)}</b></div>`).join('')}</div><p class="hint" style="margin-top:8px">Ponderado: ${brl(r.pipeline.reduce((a, x) => a + x.weighted, 0))}</p>` : empty('layers', 'Sem negociações em aberto')}</section>
        <section class="card w2"><div class="card-h">${icon('x')}<h3>Motivos de perda</h3></div>
          ${r.lost_reasons.length ? `<div class="list">${r.lost_reasons.map(x => `<div><span class="t1">${esc(x.reason)}</span><b class="num">${x.n}</b></div>`).join('')}</div>` : empty('check', 'Nenhuma perda no período')}</section>
        <section class="card w4"><div class="card-h">${icon('globe')}<h3>Por origem do lead</h3></div>
          ${r.by_source.length ? `<div class="table-wrap" style="border:0"><table class="t"><thead><tr><th>Origem</th><th class="r">Leads</th><th class="r">Ganhas</th><th class="r">Perdidas</th><th class="r">Conversão</th><th class="r">Vendido</th></tr></thead><tbody>${r.by_source.map(x => `<tr><td>${esc(x.source)}</td><td class="r num">${x.leads}</td><td class="r num">${x.won}</td><td class="r num">${x.lost}</td><td class="r num">${x.conversion_pct === null ? '—' : x.conversion_pct.toLocaleString('pt-BR') + '%'}</td><td class="r num">${brl(x.won_cents)}</td></tr>`).join('')}</tbody></table></div>` : empty('globe', 'Sem leads no período')}</section>
        <section class="card w4"><div class="card-h">${icon('users')}<h3>Por vendedor</h3><span class="hint">comissões sobre vendas fechadas</span></div>
          ${r.by_owner.length ? `<div class="table-wrap" style="border:0"><table class="t"><thead><tr><th>Vendedor</th><th class="r">Vendas</th><th class="r">Valor</th><th class="r">Comissão</th><th class="r">Meta do mês</th></tr></thead><tbody>${r.by_owner.map(x => `<tr><td>${esc(x.owner || '—')}</td><td class="r num">${x.n}</td><td class="r num">${brl(x.won_cents)}</td><td class="r num">${brl(x.commission_cents)}</td><td class="r num">${x.goal_cents ? brl(x.goal_cents) : '—'}</td></tr>`).join('')}</tbody></table></div>` : empty('users', 'Nenhuma venda no período')}</section>
      </div>`;
  }

  /* ----- configurar ----- */
  async function config() {
    S = await setup(true);
    const m = localToday().slice(0, 7);
    const goals = S.goals;
    bindDelete(box, async () => { SET = null; S = await setup(true); st.pipeline = (S.pipelines.find(p => !p.archived_at) || {}).id; show(); });
    box.innerHTML = `<div class="dash">${S.pipelines.map(p => `<section class="card w2 ${p.archived_at ? 'muted-row' : ''}"><div class="card-h">${icon('kanban')}<h3>${esc(p.name)}</h3>${p.archived_at ? badge('Arquivado', 'muted') : ''}<span class="grow"></span><button class="icon-btn" data-pe="${p.id}" aria-label="Renomear">${icon('edit')}</button><button class="icon-btn" data-pa="${p.id}|${p.archived_at ? 1 : 0}" aria-label="Arquivar">${icon(p.archived_at ? 'rotate-ccw' : 'archive')}</button>${p.archived_at ? delBtn('crm_pipeline', p.id, p.name) : ''}</div>
        <div class="list">${S.stages.filter(s => s.pipeline_id === p.id).map(s => `<div><span class="t1">${esc(s.name)}<span class="hint"> · ${s.kind === 'won' ? 'venda realizada' : s.kind === 'lost' ? 'venda perdida' : s.probability + '% de chance'}</span></span>${s.kind === 'open' ? `<button class="icon-btn" data-sm="${s.id}|-1" aria-label="Subir">${icon('chevron-up')}</button><button class="icon-btn" data-sm="${s.id}|1" aria-label="Descer">${icon('chevron-down')}</button>` : ''}<button class="icon-btn" data-se="${s.id}" aria-label="Editar">${icon('edit')}</button>${s.kind === 'open' ? `<button class="icon-btn" data-sa="${s.id}" aria-label="Remover">${icon('trash')}</button>` : ''}</div>`).join('')}</div>
        ${p.archived_at ? '' : `<button class="btn ghost sm" data-sadd="${p.id}" style="margin-top:8px">${icon('plus')}Nova etapa</button>`}</section>`).join('')}
      <section class="card w2"><div class="card-h">${icon('plus')}<h3>Novo funil</h3></div><p class="hint">Ex.: Parcerias, Renovações, Pós-venda. Começa com as etapas Novo, Em andamento, Ganho e Perdido.</p><form id="npF" style="display:flex;gap:8px;margin-top:10px"><input class="input" name="name" maxlength="80" placeholder="Nome do funil" required><button class="btn primary sm">Criar</button></form></section>
      <section class="card w4"><div class="card-h">${icon('target')}<h3>Metas de vendas de ${m.split('-').reverse().join('/')}</h3></div>
        <form id="gF" class="form-grid"><label class="field"><span>Meta da equipe (R$)</span><input class="input num" name="team" inputmode="decimal" value="${esc(moneyVal((goals.find(g => !g.user_id) || {}).target_cents))}" placeholder="0,00"></label>
        ${S.members.map(u => `<label class="field"><span>${esc(u.name)} (R$)</span><input class="input num" data-u="${u.id}" inputmode="decimal" value="${esc(moneyVal((goals.find(g => g.user_id === u.id) || {}).target_cents))}" placeholder="opcional"></label>`).join('')}
        <div class="full"><button class="btn primary sm">Salvar metas</button></div></form></section></div>`;
    $('#npF', box).onsubmit = async e => { e.preventDefault(); try { await post('/crm/pipelines', { name: e.target.name.value }); SET = null; show(); } catch (x) { toastError(x); } };
    $('#gF', box).onsubmit = async e => {
      e.preventDefault(); const f = e.target;
      const list = [[null, f.team.value], ...$$('[data-u]', f).map(i => [i.dataset.u, i.value])];
      for (const [, v] of list) if (v.trim() && Number.isNaN(parseMoney(v))) return toast('Valor de meta inválido', { tone: 'error' });
      try { for (const [u, v] of list) await put('/crm/goals', { month: m, user_id: u, target_cents: v.trim() ? parseMoney(v) : null }); toast('Metas salvas', { tone: 'success' }); SET = null; show(); } catch (x) { toastError(x); }
    };
  }
  async function editStage(s, pipeline_id) {
    const m = modal({ title: s ? 'Editar etapa' : 'Nova etapa', body: `<form id="sF" class="form-grid"><label class="field full"><span>Nome</span><input class="input" name="name" value="${esc(s && s.name)}" maxlength="60" required></label>
      ${!s || s.kind === 'open' ? `<label class="field"><span>Chance de fechar (%)</span><input class="input num" type="number" name="probability" min="0" max="100" value="${s ? s.probability : 50}"></label>` : ''}</form>`,
      actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="sF">Salvar</button>' });
    $('#sF', m.el).onsubmit = async e => { e.preventDefault(); const b = Object.fromEntries(new FormData(e.target)); try { s ? await put('/crm/stages/' + s.id, b) : await post('/crm/stages', { ...b, pipeline_id }); m.close(); SET = null; show(); } catch (x) { toastError(x); } };
  }

  root.addEventListener('click', async e => {
    const tb = e.target.closest('[data-tab]'); if (tb) { st.tab = tb.dataset.tab; st.page = 1; box.innerHTML = skeleton(6); return show(); }
    if (e.target.closest('#nD')) return openDealForm(app, { pipeline_id: st.pipeline, onSaved: id => { show(); openDeal(app, id); } });
    const card = e.target.closest('.crm-card,tr[data-id]'); if (card) return openDeal(app, card.dataset.id);
    const op = e.target.closest('[data-open]'); if (op) { e.preventDefault(); return openDeal(app, op.dataset.open); }
    const ls = e.target.closest('[data-ls]'); if (ls) { st.status = ls.dataset.ls; st.page = 1; return show(); }
    const pg = e.target.closest('[data-pg]'); if (pg) { st.page += Number(pg.dataset.pg); return show(); }
    if (e.target.closest('#exp')) return exportCsv();
    const fd = e.target.closest('[data-fdone]'); if (fd) { try { await post(`/crm/activities/${fd.dataset.fdone}/done`, {}); show(); } catch (x) { toastError(x); } return; }
    const rp = e.target.closest('[data-rp]'); if (rp) { st.preset = rp.dataset.rp; return show(); }
    const pe = e.target.closest('[data-pe]'); if (pe) { const p = S.pipelines.find(x => x.id === pe.dataset.pe); const m = modal({ title: 'Renomear funil', body: `<form id="rnF"><input class="input" name="name" value="${esc(p.name)}" maxlength="80" required></form>`, actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="rnF">Salvar</button>' }); $('#rnF', m.el).onsubmit = async ev => { ev.preventDefault(); try { await put('/crm/pipelines/' + p.id, { name: ev.target.name.value }); m.close(); SET = null; show(); } catch (x) { toastError(x); } }; return; }
    const pa = e.target.closest('[data-pa]'); if (pa) { const [id, a] = pa.dataset.pa.split('|'); try { await post(`/crm/pipelines/${id}/archive`, { restore: a === '1' }); SET = null; S = await setup(true); st.pipeline = (S.pipelines.find(p => !p.archived_at) || {}).id; show(); } catch (x) { toastError(x); } return; }
    const sm = e.target.closest('[data-sm]'); if (sm) { const [id, d] = sm.dataset.sm.split('|'); try { await post(`/crm/stages/${id}/move`, { dir: Number(d) }); SET = null; show(); } catch (x) { toastError(x); } return; }
    const se = e.target.closest('[data-se]'); if (se) return editStage(S.stages.find(s => s.id === se.dataset.se));
    const sa = e.target.closest('[data-sa]'); if (sa) { if (!(await confirmDialog({ title: 'Remover etapa?', message: 'Só é possível se não houver negociações nela.', confirm: 'Remover' }))) return; try { await post(`/crm/stages/${sa.dataset.sa}/archive`, {}); SET = null; show(); } catch (x) { toastError(x); } return; }
    const sd = e.target.closest('[data-sadd]'); if (sd) return editStage(null, sd.dataset.sadd);
  });
  root.addEventListener('keydown', e => { const c = e.target.closest('.crm-card,tr[data-id]'); if (c && e.key === 'Enter') openDeal(app, c.dataset.id); });
  let tm;
  root.addEventListener('input', e => { if (e.target.id === 'qq') { clearTimeout(tm); tm = setTimeout(() => { st.q = e.target.value.trim(); st.page = 1; show().then(() => { const q = $('#qq', box); if (q) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); } }); }, 300); } });
  root.addEventListener('change', e => { if (e.target.id === 'pp') { st.pipeline = e.target.value; show(); } if (e.target.id === 'ow') { st.owner = e.target.value; show(); } });
  const onData = () => { if (st.tab !== 'config') show(); };
  window.addEventListener('bout:data', onData);
  await show();
  if (query.get('id')) openDeal(app, query.get('id'));
  if (query.get('novo') && S.can.manage) openDealForm(app, { pipeline_id: st.pipeline, onSaved: () => show() });
  const unwire = app.area.wire(root, route, k => { if (TABS.some(t => t[0] === k)) { st.tab = k; st.page = 1; box.innerHTML = skeleton(6); show(); } });
  return () => { window.removeEventListener('bout:data', onData); unwire(); };
}
