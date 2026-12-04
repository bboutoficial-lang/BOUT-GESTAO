// BOUT Operations: ordens de serviço com orçamento, aprovação do cliente, execução, checklist, custos, anexos e histórico.
import { get, post, put } from '../api.js';
import { listView, downloadCsv, printList } from '../listview.js';
import { $, $$, esc, icon, empty, errorBox, skeleton, drawer, modal, toast, toastError, busy, opts, badge, fmtDateFull, fmtDateTime, localToday, confirmDialog } from '../ui.js';

const brl = c => (c === null || c === undefined ? '—' : (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
function parseMoney(v) {
  let s = String(v ?? '').replace(/[R$\s]/g, '').trim(); if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.'); else if ((s.match(/\./g) || []).length > 1) s = s.replace(/\./g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return NaN;
  const [i, d = ''] = s.split('.'); return Number(i) * 100 + Number((d + '00').slice(0, 2));
}
function parseQty(v) {
  let s = String(v ?? '').trim().replace(/\s/g, ''); if (!s) return 1000;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  if (!/^\d+(\.\d{1,3})?$/.test(s)) return NaN;
  const [i, d = ''] = s.split('.'); return Number(i) * 1000 + Number((d + '000').slice(0, 3));
}
const moneyVal = c => (c === null || c === undefined ? '' : (c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 }));
const fq = q => (q / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
const TONE = { quote: 'neutral', awaiting: 'warning', approved: 'accent', rejected: 'destructive', in_progress: 'accent', done: 'success', delivered: 'success', canceled: 'muted' };
const stBadge = o => badge(o.status_label, TONE[o.status]) + (o.late ? ' ' + badge('Atrasada', 'destructive') : '');
const changed = () => window.dispatchEvent(new CustomEvent('bout:data'));
let SET = null;
async function setup(force) { if (!SET || force) SET = await get('/operations/setup'); return SET; }
const ask = (title, label, { required = true, area = false } = {}) => new Promise(res => {
  let val = null;
  const m = modal({ title, size: 'sm', body: `<label class="field"><span>${esc(label)}</span>${area ? '<textarea class="textarea" id="askV" maxlength="500"></textarea>' : '<input class="input" id="askV" maxlength="120">'}</label>`,
    actions: `<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Confirmar</button>` });
  m.el.querySelector('[data-ok]').onclick = () => { const v = $('#askV', m.el).value.trim(); if (required && !v) { toast('Preencha o campo', { tone: 'error' }); return; } val = v; m.close(); };
  m.el.addEventListener('close', () => res(val));
});

function customerPicker(f, el) {
  let map = new Map(), tm; const inp = f.customer_name;
  inp.oninput = () => {
    f.customer_id.value = map.get(inp.value) || ''; clearTimeout(tm); const q = inp.value.trim(); if (q.length < 2) return;
    tm = setTimeout(async () => { try { const r = await get('/customers?q=' + encodeURIComponent(q)); map = new Map(r.rows.map(c => [c.name, c.id])); $('#osCl', el).innerHTML = r.rows.map(c => `<option value="${esc(c.name)}">${esc(c.phone || c.email || '')}</option>`).join(''); f.customer_id.value = map.get(inp.value) || ''; } catch (_) {} }, 200);
  };
}

/* ---------- nova OS ---------- */
export async function openNewOrder(app, onSaved) {
  let S; try { S = await setup(true); } catch (e) { return toastError(e); }
  const d = drawer({ title: 'Nova ordem de serviço', body: `<form id="osF" class="form-grid" novalidate>
      <label class="field full"><span>Cliente *</span><input class="input" name="customer_name" list="osCl" placeholder="Digite para buscar" autocomplete="off" required><datalist id="osCl"></datalist><input type="hidden" name="customer_id"></label>
      <label class="field full"><span>Título *</span><input class="input" name="title" maxlength="160" placeholder="Ex.: Troca de pastilhas, Conserto de tela" required></label>
      <label class="field full"><span>Equipamento, veículo ou local</span><input class="input" name="equipment" maxlength="200" placeholder="Ex.: Gol 2015 placa ABC1D23 · iPhone 12 · Rua X, 100"></label>
      <label class="field full"><span>Problema relatado pelo cliente</span><textarea class="textarea" name="reported" maxlength="4000"></textarea></label>
      <label class="field"><span>Responsável</span><select class="select" name="assigned_to">${opts([['', '—'], ...S.team.map(u => [u.id, u.name])], '')}</select></label>
      <label class="field"><span>Prazo</span><input class="input" type="date" name="due_date"></label>
      ${S.units.length > 1 ? `<label class="field"><span>Unidade</span><select class="select" name="unit_id">${opts(S.units.map(u => [u.id, u.name]), '')}</select></label>` : ''}
      <label class="field full"><span>Checklist (um item por linha)</span><textarea class="textarea" name="checklist" placeholder="Ex.: Testar freio&#10;Lavar peças"></textarea></label>
    </form>`, footer: `<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" id="osSave">${icon('plus')}Abrir OS</button>` });
  const f = $('#osF', d.el); customerPicker(f, d.el);
  $('#osSave', d.el).onclick = async e => {
    if (!f.customer_id.value) return toast('Escolha um cliente da lista (cadastre em Clientes se for novo)', { tone: 'error' });
    const b = { customer_id: f.customer_id.value, title: f.title.value, equipment: f.equipment.value, reported: f.reported.value, assigned_to: f.assigned_to.value || null, due_date: f.due_date.value || null,
      unit_id: f.unit_id ? f.unit_id.value : null, checklist: f.checklist.value.split('\n').map(s => s.trim()).filter(Boolean) };
    busy(e.currentTarget, true);
    try { const r = await post('/operations/orders', b); toast(`OS nº ${r.number} aberta`); d.close(); changed(); onSaved && onSaved(); openOrder(app, r.id, onSaved); }
    catch (x) { toastError(x); } finally { busy(e.currentTarget, false); }
  };
}

/* ---------- detalhe da OS ---------- */
export async function openOrder(app, id, onChange) {
  let S; try { S = await setup(true); } catch (e) { return toastError(e); }
  const d = drawer({ title: 'Ordem de serviço', body: skeleton(6) });
  const body = $('.drawer-b', d.el), title = $('.drawer-h h2', d.el);
  const refresh = () => { changed(); onChange && onChange(); return load(); };
  const act = async (fn, okMsg, btn) => { if (btn) busy(btn, true); try { const r = await fn(); if (okMsg) toast(okMsg); await refresh(); return r; } catch (x) { toastError(x); } finally { if (btn && btn.isConnected) busy(btn, false); } };
  async function load() {
    let o; try { o = await get('/operations/orders/' + id); } catch (e) { body.innerHTML = errorBox(e, false); return; }
    title.textContent = `OS nº ${o.number} · ${o.title}`;
    const editable = ['quote', 'awaiting', 'approved', 'rejected', 'in_progress'].includes(o.status), open = editable || o.status === 'done', M = S.can.manage, T = o.totals;
    const actions = [];
    if (M && ['quote', 'rejected', 'awaiting'].includes(o.status)) actions.push(`<button class="btn primary sm" data-a="send">${icon('link')}${o.status === 'awaiting' ? 'Gerar novo link' : 'Enviar para aprovação'}</button>`, `<button class="btn secondary sm" data-a="approve">${icon('check-square')}Registrar aprovação</button>`);
    if (M && o.status === 'approved') actions.push(`<button class="btn primary sm" data-a="in_progress">${icon('wrench')}Iniciar serviço</button>`);
    if (M && ['approved', 'in_progress'].includes(o.status)) actions.push(`<button class="btn ${o.status === 'in_progress' ? 'primary' : 'secondary'} sm" data-a="done">${icon('badge-check')}Concluir</button>`);
    if (S.can.close && o.status === 'done') actions.push(`<button class="btn primary sm" data-a="delivered">${icon('handshake')}Entregar ao cliente</button>`);
    if (S.can.close && open) actions.push(`<button class="btn secondary sm" data-a="cancel">${icon('archive')}Cancelar OS</button>`);
    if (M && ['rejected', 'canceled'].includes(o.status)) actions.push(`<button class="btn secondary sm" data-a="reopen">${icon('rotate-ccw')}Reabrir como orçamento</button>`);
    if (S.can.close && ['delivered', 'canceled'].includes(o.status) && !o.archived_at) actions.push(`<button class="btn secondary sm" data-a="archive">${icon('archive')}Arquivar</button>`);
    actions.push(`<button class="btn secondary sm" data-a="print">${icon('file-text')}Imprimir</button>`);
    const exec = M && ['approved', 'in_progress'].includes(o.status), team = new Map(S.team.map(u => [u.id, u.name]));
    const apTag = i => (i.approval === 'approved' ? ' ' + badge('Autorizado', 'success') : i.approval === 'declined' ? ' ' + badge('Não autorizado', 'muted') : '');
    const exTag = i => (i.executed_at ? `<div class="hint">Executado${i.technician_id && team.get(i.technician_id) ? ' por ' + esc(team.get(i.technician_id)) : ''}${i.hours_m ? ` · ${(i.hours_m / 1000).toLocaleString('pt-BR')} h` : ''} · ${fmtDateTime(i.executed_at)}</div>` : '');
    const itemRows = o.items.map(i => `<tr><td>${badge(i.kind === 'service' ? 'Serviço' : 'Produto', i.kind === 'service' ? 'accent' : 'neutral')} ${esc(i.description)}${apTag(i)}${i.sku ? `<div class="hint">${esc(i.sku)}</div>` : ''}${exTag(i)}
        ${exec && i.approval === 'approved' ? `<div style="margin-top:6px">${i.executed_at ? `<button class="btn secondary sm" data-ux="${i.id}">Desfazer execução</button>` : `<button class="btn primary sm" data-x="${i.id}">${icon('wrench')}Executar</button>`}</div>` : ''}</td><td class="r num">${fq(i.qty_m)}</td><td class="r num">${brl(i.price_cents)}</td><td class="r num">${brl(Math.round(i.qty_m * i.price_cents / 1000))}</td>
      ${M && editable ? `<td class="r" style="white-space:nowrap"><button class="icon-btn" data-ei="${i.id}" aria-label="Alterar">${icon('edit')}</button><button class="icon-btn" data-ri="${i.id}" aria-label="Retirar">${icon('trash')}</button></td>` : ''}</tr>`).join('');
    let insp = null; if (o.vehicle_id) { try { insp = await get(`/workshop/orders/${id}/inspection`); } catch (_) { insp = null; } }
    const V = o.vehicle;
    body.innerHTML = `<div class="stack">
      <div class="row" style="flex-wrap:wrap;gap:8px;align-items:center">${stBadge(o)}<span class="hint">${esc(o.customer.name || '')}${o.customer.phone ? ' · ' + esc(o.customer.phone) : ''}</span></div>
      ${V ? `<div class="row" style="flex-wrap:wrap;gap:8px;align-items:center">${badge(V.plate, 'accent')}<span class="hint">${esc([V.model, V.year, V.color].filter(Boolean).join(' · '))}${o.km !== null && o.km !== undefined ? ` · ${o.km.toLocaleString('pt-BR')} km na entrada` : ''}</span></div>` : ''}
      ${o.status === 'awaiting' ? `<div class="callout">${icon('info')}<div>Orçamento enviado em ${fmtDateTime(o.approval_sent_at)}. O cliente responde pelo link; se aprovar por telefone, use "Registrar aprovação".</div></div>` : ''}
      ${o.approved_at ? `<div class="callout">${icon('badge-check')}<div>Aprovado em ${fmtDateTime(o.approved_at)} ${o.approved_via === 'link' ? `pelo cliente no link (${esc(o.approved_name)})` : `pela equipe (${esc(o.approved_name)})`} · ${brl(o.approved_total_cents)}</div></div>` : ''}
      ${o.status === 'rejected' ? `<div class="callout">${icon('alert-triangle')}<div>Recusado pelo cliente${o.reject_reason ? ': ' + esc(o.reject_reason) : ''}. Ajuste o orçamento e envie de novo.</div></div>` : ''}
      ${o.status === 'canceled' ? `<div class="callout">${icon('alert-triangle')}<div>Cancelada: ${esc(o.cancel_reason || '')}</div></div>` : ''}
      <div class="chips">${actions.join('')}</div>
      <section class="card"><div class="card-h"><h3>Dados</h3></div>
        <form id="oD" class="form-grid" novalidate>
          <label class="field full"><span>Cliente</span><input class="input" name="customer_name" list="osCl" value="${esc(o.customer.name)}" autocomplete="off" ${M && open ? '' : 'disabled'}><datalist id="osCl"></datalist><input type="hidden" name="customer_id" value="${esc(o.customer_id)}"></label>
          <label class="field full"><span>Título</span><input class="input" name="title" maxlength="160" value="${esc(o.title)}" ${M && open ? '' : 'disabled'}></label>
          <label class="field full"><span>Equipamento, veículo ou local</span><input class="input" name="equipment" maxlength="200" value="${esc(o.equipment)}" ${M && open ? '' : 'disabled'}></label>
          <label class="field full"><span>Problema relatado</span><textarea class="textarea" name="reported" maxlength="4000" ${M && open ? '' : 'disabled'}>${esc(o.reported)}</textarea></label>
          <label class="field full"><span>Diagnóstico / serviço realizado</span><textarea class="textarea" name="diagnosis" maxlength="4000" ${M && open ? '' : 'disabled'}>${esc(o.diagnosis)}</textarea></label>
          <label class="field"><span>Responsável</span><select class="select" name="assigned_to" ${M && open ? '' : 'disabled'}>${opts([['', '—'], ...S.team.map(u => [u.id, u.name])], o.assigned_to)}</select></label>
          <label class="field"><span>Prazo</span><input class="input" type="date" name="due_date" value="${esc(o.due_date)}" ${M && open ? '' : 'disabled'}></label>
          <label class="field"><span>Validade do orçamento</span><input class="input" type="date" name="quote_valid_until" value="${esc(o.quote_valid_until)}" ${M && open ? '' : 'disabled'}></label>
          <label class="field"><span>Desconto (R$)</span><input class="input num" name="discount" inputmode="decimal" value="${esc(moneyVal(o.discount_cents))}" ${M && editable ? '' : 'disabled'}></label>
          <label class="field full"><span>Observações internas (o cliente não vê)</span><textarea class="textarea" name="internal_notes" maxlength="4000" ${M && open ? '' : 'disabled'}>${esc(o.internal_notes)}</textarea></label>
          ${M && open ? `<div class="full"><button type="button" class="btn secondary sm" id="oSave">Salvar dados</button></div>` : ''}
        </form></section>
      ${insp ? inspectionHtml(insp, M && open) : ''}
      <section class="card"><div class="card-h"><h3>Orçamento</h3></div>
        ${o.items.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Item</th><th class="r">Qtd.</th><th class="r">Unitário</th><th class="r">Total</th>${M && editable ? '<th></th>' : ''}</tr></thead><tbody>${itemRows}</tbody></table></div>` : '<p class="hint">Nenhum item ainda. Inclua serviços e produtos.</p>'}
        ${M && editable ? `<form id="oI" class="form-grid" style="margin-top:12px" novalidate>
          <label class="field"><span>Tipo</span><select class="select" name="kind">${opts([['service', 'Serviço'], ['product', 'Produto / peça']], 'service')}</select></label>
          <label class="field" id="oProdF" hidden><span>Produto do estoque</span><input class="input" name="pname" list="osPl" placeholder="${S.can.stock ? 'Nome, SKU ou código' : 'Ative o BOUT Stock para usar o estoque'}" autocomplete="off" ${S.can.stock ? '' : 'disabled'}><datalist id="osPl"></datalist><input type="hidden" name="product_id"></label>
          <label class="field full"><span>Descrição</span><input class="input" name="description" maxlength="200" placeholder="Ex.: Mão de obra, Peça avulsa"></label>
          <label class="field"><span>Quantidade</span><input class="input num" name="qty" inputmode="decimal" value="1"></label>
          <label class="field"><span>Preço unitário (R$)</span><input class="input num" name="price" inputmode="decimal" placeholder="0,00"></label>
          <label class="field"><span>Custo unitário (R$)</span><input class="input num" name="cost" inputmode="decimal" placeholder="Opcional"></label>
          <div class="full"><button type="button" class="btn secondary sm" id="oAdd">${icon('plus')}Incluir item</button>${['approved', 'in_progress', 'awaiting'].includes(o.status) ? ' <span class="hint">Mudar o orçamento pede nova aprovação do cliente.</span>' : ''}</div>
        </form>` : ''}
        <div class="list" style="margin-top:12px">
          <div><span class="t1">Serviços</span><b class="num">${brl(T.services_cents)}</b></div><div><span class="t1">Produtos</span><b class="num">${brl(T.products_cents)}</b></div>
          ${T.discount_cents ? `<div><span class="t1">Desconto</span><b class="num">− ${brl(T.discount_cents)}</b></div>` : ''}
          <div><span class="t1"><b>Total orçado</b></span><b class="num" style="font-size:17px">${brl(T.total_cents)}</b></div>
          ${T.approved_cents !== null && T.approved_cents !== undefined ? `<div><span class="t1"><b>Autorizado pelo cliente</b>${T.declined_cents ? ` <span class="hint">· ${brl(T.declined_cents)} não autorizado</span>` : ''}</span><b class="num" style="font-size:17px">${brl(T.approved_cents)}</b></div>` : ''}
          <div><span class="t1 hint">Custo (itens + custos internos)</span><span class="num hint">${brl(T.cost_cents)}</span></div>
          <div><span class="t1 hint">Margem</span><span class="num ${T.margin_cents < 0 ? 'dn' : 'up'}">${brl(T.margin_cents)}</span></div>
        </div></section>
      <section class="card"><div class="card-h"><h3>Checklist</h3></div>
        <div class="list">${o.checklist.map(k => `<div><label class="check t1"><input type="checkbox" data-ck="${k.id}" ${k.done_at ? 'checked' : ''} ${M && open ? '' : 'disabled'}> ${esc(k.text)}</label>${k.done_at ? `<span class="hint">${esc(k.done_by_name || '')} · ${fmtDateTime(k.done_at)}</span>` : ''}${M && open ? `<button class="icon-btn" data-cka="${k.id}" aria-label="Retirar">${icon('trash')}</button>` : ''}</div>`).join('') || '<p class="hint">Sem itens.</p>'}</div>
        ${M && open ? `<div class="toolbar" style="margin-top:10px"><input class="input" id="ckT" maxlength="200" placeholder="Novo item do checklist"><button class="btn secondary sm" id="ckAdd">${icon('plus')}Incluir</button></div>` : ''}</section>
      <section class="card"><div class="card-h"><h3>Custos internos</h3></div><p class="hint">Terceiros, deslocamento, peças compradas fora do estoque. O cliente não vê.</p>
        <div class="list">${o.costs.map(c => `<div><span class="t1">${esc(c.description)} <span class="hint">· ${esc(c.user || '')} · ${fmtDateFull(c.created_at)}</span></span><b class="num">${brl(c.amount_cents)}</b>${M && open ? `<button class="icon-btn" data-cr="${c.id}" aria-label="Retirar">${icon('trash')}</button>` : ''}</div>`).join('') || '<p class="hint">Nenhum custo lançado.</p>'}</div>
        ${M && open ? `<div class="toolbar" style="margin-top:10px"><input class="input" id="cD" maxlength="200" placeholder="Descrição"><input class="input num" id="cV" inputmode="decimal" placeholder="R$ 0,00" style="max-width:140px"><button class="btn secondary sm" id="cAdd">${icon('plus')}Lançar</button></div>` : ''}</section>
      <section class="card"><div class="card-h"><h3>Fotos e anexos</h3></div>
        <div class="list">${o.attachments.map(a => `<div><span class="t1">${icon('file-text')} ${esc(a.name)} <span class="hint">· ${Math.ceil(a.size / 1024)} KB${a.is_public ? ' · visível no link do cliente' : ''}</span></span><button class="btn secondary sm" data-at="${a.id}">Abrir</button>${M ? `<button class="icon-btn" data-ata="${a.id}" aria-label="Retirar">${icon('trash')}</button>` : ''}</div>`).join('') || '<p class="hint">Nenhum anexo.</p>'}</div>
        ${M ? `<div class="toolbar" style="margin-top:10px"><input type="file" id="atF" accept="image/*,application/pdf,.doc,.docx,.xls,.xlsx,.txt" multiple><label class="check"><input type="checkbox" id="atP"> Mostrar fotos no link do cliente</label></div><p class="hint">Até 3 MB por arquivo. Fotos grandes são reduzidas automaticamente.</p>` : ''}</section>
      ${o.fin_entry ? `<section class="card"><div class="card-h"><h3>Financeiro</h3></div><div class="list"><div><span class="t1">Conta a receber · vence ${fmtDateFull(o.fin_entry.due_date)}</span>${badge(o.fin_entry.canceled_at ? 'Cancelada' : o.fin_entry.paid_date ? 'Recebida' : 'Em aberto', o.fin_entry.paid_date ? 'success' : 'warning')}<b class="num">${brl(o.fin_entry.amount_cents)}</b></div></div></section>` : ''}
      <section class="card"><div class="card-h"><h3>Histórico</h3></div>
        ${M ? `<div class="toolbar" style="margin-bottom:10px"><input class="input" id="nT" maxlength="1000" placeholder="Escreva uma anotação"><button class="btn secondary sm" id="nAdd">Anotar</button></div>` : ''}
        <div class="list">${o.events.map(e => `<div><span class="t1" style="white-space:normal">${esc(e.text)}</span><span class="hint">${esc(e.user || 'Cliente/sistema')} · ${fmtDateTime(e.created_at)}</span></div>`).join('')}</div></section>
    </div>`;
    const base = '/operations/orders/' + id;
    $$('[data-a]', body).forEach(b => b.onclick = async () => {
      const a = b.dataset.a;
      if (a === 'send') {
        const r = await act(() => post(base + '/send'), null, b); if (!r) return;
        const m = modal({ title: 'Link de aprovação', body: `<p class="muted">Envie para o cliente. Ele vê o orçamento e aprova ou recusa, sem precisar de login.</p><div class="code" style="word-break:break-all;margin:12px 0">${esc(r.link)}</div>`,
          actions: `${r.whatsapp ? `<a class="btn secondary" href="${esc(r.whatsapp)}" target="_blank" rel="noopener">Enviar no WhatsApp</a>` : ''}<button class="btn primary" data-cp>${icon('copy')}Copiar link</button>` });
        $('[data-cp]', m.el).onclick = async () => { try { await navigator.clipboard.writeText(r.link); toast('Link copiado'); } catch (_) { toast('Selecione e copie o link', { tone: 'error' }); } };
      }
      if (a === 'approve') approveModal(o);
      if (a === 'in_progress') act(() => post(base + '/status', { status: 'in_progress' }), 'Serviço iniciado', b);
      if (a === 'done') {
        busy(b, true);
        try { await post(base + '/status', { status: 'done' }); toast('OS concluída'); await refresh(); }
        catch (x) {
          if (x.data && x.data.pending_checklist && await confirmDialog({ title: 'Checklist incompleto', message: `${x.message}. Concluir mesmo assim? Fica registrado no histórico.`, confirm: 'Concluir assim mesmo' })) act(() => post(base + '/status', { status: 'done', force: true }), 'OS concluída');
          else if (!(x.data && x.data.pending_checklist)) toastError(x);
        } finally { if (b.isConnected) busy(b, false); }
      }
      if (a === 'delivered') deliver(o);
      if (a === 'cancel') { const reason = await ask('Cancelar OS', 'Motivo do cancelamento', { area: true }); if (reason) act(() => post(base + '/status', { status: 'canceled', reason }), 'OS cancelada' + (o.stock_applied_at ? ' · produtos devolvidos ao estoque' : '')); }
      if (a === 'reopen') act(() => post(base + '/status', { status: 'quote' }), 'OS reaberta', b);
      if (a === 'archive') { await act(() => post(base + '/archive'), 'OS arquivada', b); d.close(); }
      if (a === 'print') printOrder(o);
    });
    // Aprovação registrada pela equipe: o cliente pode autorizar só parte do orçamento
    function approveModal(o) {
      const line = i => Math.round(i.qty_m * i.price_cents / 1000);
      const m = modal({ title: 'Registrar aprovação', body: `<form id="apF" class="form-grid" novalidate>
          <label class="field full"><span>Como o cliente aprovou? *</span><input class="input" name="how" maxlength="120" placeholder="Ex.: por telefone com Carla"></label>
          ${o.items.length > 1 ? `<div class="field full"><span>Itens autorizados</span><div class="list">${o.items.map(i => `<div><label class="check t1" style="white-space:normal"><input type="checkbox" data-ap="${i.id}" checked> ${esc(i.description)}</label><b class="num">${brl(line(i))}</b></div>`).join('')}</div></div>` : ''}
          <p class="full" style="margin:0">Valor autorizado: <b class="num" id="apT"></b></p></form>`,
        actions: `<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Registrar</button>` });
      const sum = () => { const ids = $$('[data-ap]', m.el).filter(c => c.checked).map(c => c.dataset.ap), g = o.items.filter(i => !$$('[data-ap]', m.el).length || ids.includes(i.id)).reduce((a, i) => a + line(i), 0);
        $('#apT', m.el).textContent = brl(g ? Math.max(0, g - (o.discount_cents || 0)) : 0); return ids; };
      sum(); $$('[data-ap]', m.el).forEach(c => c.onchange = sum);
      $('[data-ok]', m.el).onclick = async e => {
        const how = $('#apF', m.el).how.value.trim(), ids = sum(), boxes = $$('[data-ap]', m.el).length;
        if (!how) return toast('Conte como o cliente aprovou', { tone: 'error' });
        if (boxes && !ids.length) return toast('Marque ao menos um item autorizado', { tone: 'error' });
        const btn = e.currentTarget; busy(btn, true);
        try { const r = await post(base + '/approve', { how, ...(boxes ? { items: ids } : {}) }); toast(r.declined ? `Aprovação parcial: ${brl(r.total)}` : 'Aprovação registrada'); m.close(); await refresh(); }
        catch (x) { toastError(x); } finally { if (btn.isConnected) busy(btn, false); }
      };
    }
    function deliver(o) {
      const due = o.totals.approved_cents !== null && o.totals.approved_cents !== undefined ? o.totals.approved_cents : o.totals.total_cents;
      const m = modal({ title: 'Entregar ao cliente', body: `<form id="dF" class="form-grid" novalidate>
        ${S.can.finance && !o.fin_entry_id ? `<label class="check full"><input type="checkbox" name="charge" checked> Lançar ${brl(due)} no financeiro (conta a receber)${due !== o.totals.total_cents ? ' · valor autorizado pelo cliente' : ''}</label>
          <label class="field"><span>Vencimento</span><input class="input" type="date" name="due_date" value="${localToday()}"></label>
          <label class="field"><span>Conta</span><select class="select" name="account_id">${opts(S.accounts.map(a => [a.id, a.name]), '')}</select></label>
          <label class="check full"><input type="checkbox" name="paid"> Já recebido</label>` : `<p class="hint full">${o.fin_entry_id ? 'Esta OS já está no financeiro.' : 'Ative o BOUT Finance para lançar a cobrança automaticamente.'}</p>`}
        </form>`, actions: `<button class="btn secondary" data-close>Voltar</button><button class="btn primary" data-ok>Confirmar entrega</button>` });
      $('[data-ok]', m.el).onclick = async e => {
        const f = $('#dF', m.el), b = { status: 'delivered', charge: !!(f.charge && f.charge.checked), due_date: f.due_date ? f.due_date.value : null, account_id: f.account_id ? f.account_id.value : null, paid: !!(f.paid && f.paid.checked) };
        busy(e.currentTarget, true); try { await post(base + '/status', b); toast('OS entregue'); m.close(); await refresh(); } catch (x) { toastError(x); } finally { busy(e.currentTarget, false); }
      };
    }
    const fD = $('#oD', body); if (fD && M && open) customerPicker(fD, body);
    const sv = $('#oSave', body);
    if (sv) sv.onclick = () => {
      const disc = parseMoney(fD.discount.value); if (Number.isNaN(disc)) return toast('Desconto inválido', { tone: 'error' });
      if (!fD.customer_id.value) return toast('Escolha um cliente da lista', { tone: 'error' });
      act(() => put(base, { customer_id: fD.customer_id.value, title: fD.title.value, equipment: fD.equipment.value, reported: fD.reported.value, diagnosis: fD.diagnosis.value, internal_notes: fD.internal_notes.value,
        assigned_to: fD.assigned_to.value || null, due_date: fD.due_date.value || null, quote_valid_until: fD.quote_valid_until.value || null, discount_cents: disc || 0, unit_id: o.unit_id }), 'Dados salvos', sv);
    };
    const fI = $('#oI', body);
    if (fI) {
      const pf = $('#oProdF', body); let map = new Map(), tm;
      fI.kind.onchange = () => { pf.hidden = fI.kind.value !== 'product'; };
      fI.pname.oninput = () => {
        const hit = map.get(fI.pname.value); fI.product_id.value = hit ? hit.id : '';
        if (hit) { fI.description.value = hit.name; fI.price.value = moneyVal(hit.price_cents); fI.cost.value = moneyVal(hit.avg_cost_cents); }
        clearTimeout(tm); const q = fI.pname.value.trim(); if (q.length < 2 || hit) return;
        tm = setTimeout(async () => { try { const r = await get('/stock/products?q=' + encodeURIComponent(q)); map = new Map(r.rows.map(p => [`${p.name} · ${p.sku}`, p])); $('#osPl', body).innerHTML = r.rows.map(p => `<option value="${esc(p.name)} · ${esc(p.sku)}">${esc(String(p.available_m / 1000))} disp.</option>`).join(''); } catch (_) {} }, 200);
      };
      $('#oAdd', body).onclick = e => {
        const qty = parseQty(fI.qty.value), price = parseMoney(fI.price.value), cost = parseMoney(fI.cost.value);
        if (Number.isNaN(qty) || !qty) return toast('Quantidade inválida', { tone: 'error' }); if (Number.isNaN(price) || Number.isNaN(cost)) return toast('Valor inválido', { tone: 'error' });
        act(() => post(base + '/items', { kind: fI.kind.value, product_id: fI.kind.value === 'product' ? fI.product_id.value || null : null, description: fI.description.value, qty_m: qty, price_cents: price, cost_cents: cost }), 'Item incluído', e.currentTarget);
      };
    }
    $$('[data-ri]', body).forEach(b => b.onclick = async () => { if (await confirmDialog({ title: 'Retirar item', message: 'O item sai do orçamento. Fica registrado no histórico.', confirm: 'Retirar', tone: 'destructive' })) act(() => post(`${base}/items/${b.dataset.ri}/archive`), 'Item retirado'); });
    $$('[data-ei]', body).forEach(b => b.onclick = () => {
      const it = o.items.find(x => x.id === b.dataset.ei);
      const m = modal({ title: 'Alterar item', body: `<form id="eF" class="form-grid" novalidate><label class="field full"><span>Descrição</span><input class="input" name="description" maxlength="200" value="${esc(it.description)}"></label>
        <label class="field"><span>Quantidade</span><input class="input num" name="qty" value="${fq(it.qty_m)}"></label><label class="field"><span>Preço unitário (R$)</span><input class="input num" name="price" value="${moneyVal(it.price_cents)}"></label>
        ${it.product_id ? '' : `<label class="field"><span>Custo unitário (R$)</span><input class="input num" name="cost" value="${moneyVal(it.cost_cents)}"></label>`}</form>`,
        actions: `<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Salvar</button>` });
      $('[data-ok]', m.el).onclick = async () => {
        const f = $('#eF', m.el), qty = parseQty(f.qty.value), price = parseMoney(f.price.value), cost = f.cost ? parseMoney(f.cost.value) : it.cost_cents;
        if (Number.isNaN(qty) || Number.isNaN(price) || Number.isNaN(cost)) return toast('Valor inválido', { tone: 'error' });
        m.close(); act(() => put(`${base}/items/${it.id}`, { description: f.description.value, qty_m: qty, price_cents: price, cost_cents: cost }), 'Item alterado');
      };
    });
    $$('[data-ck]', body).forEach(c => c.onchange = () => act(() => post(`${base}/checklist/${c.dataset.ck}`, { done: c.checked })));
    $$('[data-cka]', body).forEach(c => c.onclick = () => act(() => post(`${base}/checklist/${c.dataset.cka}`, { archive: true }), 'Item retirado'));
    const ck = $('#ckAdd', body); if (ck) ck.onclick = () => { const t = $('#ckT', body).value.trim(); if (t) act(() => post(base + '/checklist', { text: t }), null, ck); };
    const ca = $('#cAdd', body); if (ca) ca.onclick = () => { const v = parseMoney($('#cV', body).value); if (!v || Number.isNaN(v)) return toast('Informe o valor', { tone: 'error' }); act(() => post(base + '/costs', { description: $('#cD', body).value, amount_cents: v }), 'Custo lançado', ca); };
    $$('[data-cr]', body).forEach(b => b.onclick = async () => { if (await confirmDialog({ title: 'Retirar custo', message: 'O custo deixa de contar na margem. Fica registrado no histórico.', confirm: 'Retirar', tone: 'destructive' })) act(() => post(`${base}/costs/${b.dataset.cr}/archive`), 'Custo retirado'); });
    const na = $('#nAdd', body); if (na) na.onclick = () => { const t = $('#nT', body).value.trim(); if (t) act(() => post(base + '/notes', { text: t }), null, na); };
    $$('[data-at]', body).forEach(b => b.onclick = async () => {
      busy(b, true);
      try { const a = await get(`${base}/attachments/${b.dataset.at}`); const bin = Uint8Array.from(atob(a.data), ch => ch.charCodeAt(0)); const url = URL.createObjectURL(new Blob([bin], { type: a.mime }));
        if (a.mime.startsWith('image/') || a.mime === 'application/pdf') window.open(url, '_blank', 'noopener'); else { const l = document.createElement('a'); l.href = url; l.download = a.name; document.body.append(l); l.click(); l.remove(); } }
      catch (x) { toastError(x); } finally { busy(b, false); }
    });
    $$('[data-ata]', body).forEach(b => b.onclick = async () => { if (await confirmDialog({ title: 'Retirar anexo', message: 'O anexo deixa de aparecer na OS. Fica registrado no histórico.', confirm: 'Retirar', tone: 'destructive' })) act(() => post(`${base}/attachments/${b.dataset.ata}/archive`), 'Anexo retirado'); });
    $$('[data-x]', body).forEach(b => b.onclick = () => {
      const it = o.items.find(x => x.id === b.dataset.x);
      const m = modal({ title: 'Executar item', size: 'sm', body: `<form id="xF" class="form-grid" novalidate><p class="full" style="margin:0"><b>${esc(it.description)}</b></p>
          <label class="field"><span>Horas trabalhadas</span><input class="input num" name="hours" inputmode="decimal" placeholder="Ex.: 1,5"></label>
          <label class="field"><span>Técnico</span><select class="select" name="tech">${opts([['', 'Eu mesmo'], ...S.team.map(u => [u.id, u.name])], '')}</select></label></form>`,
        actions: `<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Confirmar execução</button>` });
      $('[data-ok]', m.el).onclick = () => {
        const f = $('#xF', m.el), h = f.hours.value.trim().replace(',', '.'); if (h && !(Number(h) >= 0)) return toast('Horas inválidas', { tone: 'error' });
        m.close(); act(() => post(`/workshop/orders/${id}/items/${it.id}/execute`, { hours: h || null, technician_id: f.tech.value || null }), 'Item executado');
      };
    });
    $$('[data-ux]', body).forEach(b => b.onclick = () => act(() => post(`/workshop/orders/${id}/items/${b.dataset.ux}/execute`, { done: false }), 'Execução desfeita', b));
    if (insp) bindInspection(body, id, act);
    const af = $('#atF', body);
    if (af) af.onchange = async () => {
      for (const file of af.files) {
        try { const { data, mime } = await readFile(file); await post(base + '/attachments', { name: file.name.slice(0, 160), mime, data, is_public: $('#atP', body).checked }); toast(`${file.name} anexado`); }
        catch (x) { toastError(x); }
      }
      refresh();
    };
  }
  await load();
}
/* ---------- vistoria (perfil Mecânico) ---------- */
// Cada linha é confirmada uma a uma e gravada no servidor; o rascunho em digitação fica no aparelho.
// A foto é registrada junto com a linha e enviada em seguida: a que não chegar fica "pendente de envio".
const SEVT = { ok: 'success', attention: 'warning', urgent: 'destructive' };
const newRef = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2, 12));
const draftKey = id => 'bout-vistoria:' + id;
function inspectionHtml(I, M) {
  const lines = I.lines.map(l => `<div class="hc-rec"><div class="row" style="flex-wrap:wrap;gap:8px;align-items:center">${badge(l.severity_label, SEVT[l.severity])}<b>${esc(l.area)}</b><span class="hint">${esc(l.author || '')} · ${fmtDateTime(l.created_at)}</span></div>
      <div style="white-space:pre-wrap;margin-top:4px">${esc(l.finding)}</div>
      ${l.photos.map(p => p.status === 'uploaded' ? `<div class="hint">${icon('check')} Foto enviada: ${esc(p.name || 'foto')}</div>`
        : `<div class="callout" style="margin-top:6px">${icon('alert-triangle')}<div>Foto pendente de envio: ${esc(p.name || 'foto')}${M ? `<div style="margin-top:6px"><label class="btn secondary sm">${icon('upload')}Enviar de novo<input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" data-rp="${esc(p.client_ref)}" hidden></label></div>` : ''}</div></div>`).join('')}</div>`).join('');
  return `<section class="card"><div class="card-h"><h3>Vistoria</h3>${I.pending_photos ? badge(`${I.pending_photos} foto(s) pendente(s)`, 'warning') : ''}</div>
    ${lines ? `<div class="stack">${lines}</div>` : '<p class="hint">Nenhum item vistoriado ainda.</p>'}
    ${M ? `<form id="vsF" class="form-grid" style="margin-top:12px" novalidate>
      <label class="field"><span>Item vistoriado *</span><input class="input" name="area" maxlength="80" placeholder="Ex.: Pneu dianteiro esquerdo"></label>
      <label class="field"><span>Gravidade</span><select class="select" name="severity">${opts([['ok', 'Ok'], ['attention', 'Atenção'], ['urgent', 'Urgente']], 'attention')}</select></label>
      <label class="field full"><span>Constatação *</span><textarea class="textarea" name="finding" maxlength="1000" placeholder="O que foi encontrado"></textarea></label>
      <label class="field full"><span>Fotos (até 10)</span><input type="file" name="photos" accept="image/jpeg,image/png,image/webp" capture="environment" multiple></label>
      <div class="full"><button type="button" class="btn primary sm" id="vsOk">${icon('check')}Confirmar item</button> <span class="hint">O texto em digitação fica salvo neste aparelho até confirmar.</span></div>
    </form>` : ''}</section>`;
}
async function sendPhoto(orderId, ref, file) {
  const { data, mime } = await readFile(file);
  if (!/^image\/(jpeg|png|webp)$/.test(mime)) throw new Error('Foto inválida (JPG, PNG ou WEBP)');
  return post(`/workshop/orders/${orderId}/inspection/photos/${encodeURIComponent(ref)}`, { data: `data:${mime};base64,${data}` });
}
function bindInspection(body, orderId, act) {
  const f = $('#vsF', body);
  if (f) {
    let dr = {}; try { dr = JSON.parse(localStorage.getItem(draftKey(orderId)) || '{}'); } catch (_) {}
    ['area', 'finding', 'severity'].forEach(k => { if (dr[k]) f[k].value = dr[k]; });
    const save = () => { dr = { ...dr, area: f.area.value, finding: f.finding.value, severity: f.severity.value, ref: dr.ref || newRef() }; try { localStorage.setItem(draftKey(orderId), JSON.stringify(dr)); } catch (_) {} };
    f.area.oninput = f.finding.oninput = f.severity.onchange = save;
    $('#vsOk', body).onclick = async e => {
      if (!f.area.value.trim() || !f.finding.value.trim()) return toast('Preencha o item e a constatação', { tone: 'error' });
      save(); const files = [...f.photos.files].slice(0, 10), photos = files.map(fl => ({ client_ref: newRef(), name: fl.name.slice(0, 160), file: fl }));
      const btn = e.currentTarget; busy(btn, true);
      try {
        await post(`/workshop/orders/${orderId}/inspection/lines`, { client_ref: dr.ref, area: f.area.value, finding: f.finding.value, severity: f.severity.value, photos: photos.map(p => ({ client_ref: p.client_ref, name: p.name })) });
        try { localStorage.removeItem(draftKey(orderId)); } catch (_) {}
        let fail = 0; for (const p of photos) { try { await sendPhoto(orderId, p.client_ref, p.file); } catch (_) { fail++; } }
        await act(async () => {}, fail ? `Item confirmado · ${fail} foto(s) pendente(s) de envio` : 'Item da vistoria confirmado');
      } catch (x) { toastError(x); } finally { if (btn.isConnected) busy(btn, false); }
    };
  }
  $$('[data-rp]', body).forEach(inp => inp.onchange = () => { const file = inp.files[0]; if (file) act(() => sendPhoto(orderId, inp.dataset.rp, file), 'Foto enviada'); });
}

// Lê o arquivo em base64; fotos maiores que 1600 px são reduzidas para caber no limite
function readFile(file) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onerror = () => rej(new Error('Não foi possível ler o arquivo'));
    r.onload = () => {
      const url = r.result, mime = file.type || 'application/octet-stream';
      if (!/^image\/(jpeg|png|webp)$/.test(mime) || file.size < 900 * 1024) return res({ data: String(url).split(',')[1], mime });
      const img = new Image();
      img.onload = () => { const k = Math.min(1, 1600 / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); res({ data: c.toDataURL('image/jpeg', 0.85).split(',')[1], mime: 'image/jpeg' }); };
      img.onerror = () => res({ data: String(url).split(',')[1], mime });
      img.src = url;
    };
    r.readAsDataURL(file);
  });
}
function printOrder(o) {
  const w = window.open('', '_blank', 'width=760,height=900'); if (!w) return toast('Permita pop-ups para imprimir', { tone: 'error' });
  const T = o.totals;
  w.document.write(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>OS nº ${o.number}</title><style>body{font:13px/1.45 system-ui,sans-serif;margin:24px;color:#111}h1{font-size:18px;margin:0 0 4px}table{width:100%;border-collapse:collapse;margin:12px 0}td,th{border-bottom:1px solid #ddd;padding:6px 4px;text-align:left}.r{text-align:right}.m{color:#666}.sig{margin-top:48px;display:flex;gap:40px}.sig div{flex:1;border-top:1px solid #333;padding-top:4px;text-align:center}</style></head><body>
    <h1>Ordem de serviço nº ${o.number} · ${esc(o.status_label)}</h1><p class="m">Aberta em ${fmtDateFull(o.created_at)}${o.due_date ? ' · prazo ' + fmtDateFull(o.due_date) : ''}</p>
    <p><b>Cliente:</b> ${esc(o.customer.name)}${o.customer.phone ? ' · ' + esc(o.customer.phone) : ''}${o.customer.document ? ' · ' + esc(o.customer.document) : ''}<br><b>Serviço:</b> ${esc(o.title)}${o.equipment ? '<br><b>Equipamento:</b> ' + esc(o.equipment) : ''}</p>
    ${o.reported ? `<p><b>Problema relatado:</b> ${esc(o.reported)}</p>` : ''}${o.diagnosis ? `<p><b>Diagnóstico / serviço realizado:</b> ${esc(o.diagnosis)}</p>` : ''}
    <table><thead><tr><th>Item</th><th class="r">Qtd.</th><th class="r">Unitário</th><th class="r">Total</th></tr></thead><tbody>${o.items.map(i => `<tr><td>${esc(i.description)}</td><td class="r">${fq(i.qty_m)}</td><td class="r">${brl(i.price_cents)}</td><td class="r">${brl(Math.round(i.qty_m * i.price_cents / 1000))}</td></tr>`).join('')}</tbody></table>
    ${T.discount_cents ? `<p class="r">Desconto: − ${brl(T.discount_cents)}</p>` : ''}<p class="r"><b>Total: ${brl(T.total_cents)}</b></p>
    ${o.checklist.length ? `<p><b>Checklist:</b> ${o.checklist.map(k => `${k.done_at ? '☑' : '☐'} ${esc(k.text)}`).join(' · ')}</p>` : ''}
    <p class="m">Documento sem valor fiscal.</p><div class="sig"><div>Empresa</div><div>Cliente</div></div></body></html>`);
  w.document.close(); w.focus(); setTimeout(() => w.print(), 300);
}

/* ---------- página ---------- */
export default async function render({ root, query, app, route }) {
  let S; try { S = await setup(true); } catch (e) { root.innerHTML = errorBox(e, false); return; }
  const FILTERS = [['open', 'Em aberto'], ['awaiting', 'Aguardando aprovação'], ['in_progress', 'Em execução'], ['late', 'Atrasadas'], ['done', 'Concluídas'], ['delivered', 'Entregues'], ['canceled', 'Canceladas'], ['all', 'Todas']];
  const W = S.profile === 'oficina', aba = query.get('aba');
  const TABS = [...(W ? [['hoje', 'calendar', 'Hoje'], ...(S.can.manage ? [['entrada', 'plus', 'Entrada de veículo']] : [])] : []), ['ordens', 'wrench', 'Ordens de serviço'], ...(S.can.close ? [['relatorio', 'bar-chart', 'Relatório']] : [])];
  const st = { tab: TABS.some(t => t[0] === aba) ? aba : W && !query.get('status') ? 'hoje' : 'ordens', status: FILTERS.some(f => f[0] === query.get('status')) ? query.get('status') : 'open', q: '', mine: false, page: 1 };
  root.innerHTML = `<div class="ph"><div><h2>${esc(app.label(route))}</h2><p>${W ? 'Entrada do veículo, vistoria, orçamento aprovado item a item, execução e entrega.' : 'Orçamento, aprovação do cliente, execução e entrega com histórico completo.'}</p></div>
    <div class="actions">${S.can.manage ? `<button class="btn primary" id="nO">${icon('plus')}${W ? 'Entrada de veículo' : 'Nova OS'}</button>` : ''}</div></div>
    <div class="grid g4" id="osK" style="margin-bottom:16px"></div>
    ${TABS.length > 1 ? `<div class="seg fin-tabs" style="margin-bottom:18px">${TABS.map(([k, ic, l]) => `<button data-tab="${k}">${icon(ic)}${l}</button>`).join('')}</div>` : ''}
    <div id="osB">${skeleton(6)}</div>`;
  const box = $('#osB', root);
  const kpis = s => { $('#osK', root).innerHTML = [['Orçamentos', s.quote, 'file-text', 'open'], ['Aguardando aprovação', s.awaiting, 'clock', 'awaiting'], ['Em execução', s.in_progress + s.approved, 'wrench', 'in_progress'], ['Atrasadas', s.late, 'alert-triangle', 'late']]
    .map(([l, v, ic, f]) => `<button class="card kpi" data-kf="${f}" style="text-align:left;cursor:pointer"><div class="l">${icon(ic)}${l}</div><div class="v num ${f === 'late' && v ? 'dn' : ''}">${v}</div></button>`).join('');
    $$('[data-kf]', root).forEach(b => b.onclick = () => { st.tab = 'ordens'; st.status = b.dataset.kf; st.page = 1; show(); }); };
  kpis(S.summary);
  async function show() {
    $$('[data-tab]', root).forEach(b => b.classList.toggle('on', b.dataset.tab === st.tab));
    $('#osK', root).hidden = st.tab === 'hoje' || st.tab === 'entrada';
    history.replaceState(null, '', `#/${route.path}?${st.tab === 'ordens' ? 'status=' + st.status : 'aba=' + st.tab}`);
    try { if (st.tab === 'relatorio') await report(); else if (st.tab === 'hoje') await todayPanel(); else if (st.tab === 'entrada') await entry(); else await orders(); }
    catch (e) { box.innerHTML = errorBox(e); const r = $('[data-retry]', box); if (r) r.onclick = show; }
  }
  let LV = null;
  const askOs = (title, field, ok) => new Promise(res => {
    const m = modal({ title, body: `<form id="bkF" class="form-grid">${field}</form>`, actions: `<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="bkF">${esc(ok)}</button>` });
    let done = false;
    $('#bkF', m.el).onsubmit = ev => { ev.preventDefault(); done = true; const v = Object.fromEntries(new FormData(ev.target)); m.close(); res(v); };
    m.el.addEventListener('close', () => { if (!done) res(null); });
  });
  const bulkOs = async (ids, action, extra) => {
    const r = await post('/operations/orders/bulk', { ids, action, ...extra });
    return `${r.done} OS atualizada${r.done === 1 ? '' : 's'}${r.skipped.length ? ` · ${r.skipped.length} pulada${r.skipped.length > 1 ? 's' : ''} (${r.skipped[0].reason})` : ''}`;
  };
  const OPEN_ST = ['quote', 'awaiting', 'approved', 'rejected', 'in_progress', 'done'];
  async function orders() {
    if (LV) LV.destroy();
    box.innerHTML = '<div id="osl"></div>';
    LV = listView($('#osl', box), {
      filters: [
        { id: 'status', label: 'Situação', type: 'radio', options: FILTERS, def: 'open' },
        { id: 'mine', label: 'Responsável', type: 'check', text: 'Só as minhas', def: false },
      ],
      search: { id: 'q', placeholder: 'Cliente, título, equipamento ou nº' },
      state: { status: st.status, q: st.q, mine: st.mine, page: st.page },
      onState: L => { Object.assign(st, { status: L.status, q: L.q, mine: !!L.mine, page: L.page }); history.replaceState(null, '', `#/${route.path}?status=${L.status}`); },
      amount: o => o.total_cents,
      load: async L => {
        const r = await get(`/operations/orders?status=${L.status}&q=${encodeURIComponent(L.q)}&mine=${L.mine ? 1 : 0}&page=${L.page}`);
        const html = r.rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Nº</th><th>Serviço</th><th class="hm">Cliente</th><th class="hm">Responsável</th><th>Prazo</th><th>Situação</th><th class="r">Total</th></tr></thead><tbody>
          ${r.rows.map(o => `<tr class="click" data-id="${o.id}" tabindex="0"><td class="num">${o.number}</td><td><b style="font-weight:550">${esc(o.title)}</b>${o.equipment ? `<div class="hint">${esc(o.equipment)}</div>` : ''}</td><td class="hm">${esc(o.customer)}</td><td class="hm">${esc(o.assigned || '—')}</td>
            <td class="${o.late ? 'dn' : ''}">${o.due_date ? fmtDateFull(o.due_date) : '—'}</td><td>${stBadge(o)}</td><td class="r num">${brl(o.total_cents)}</td></tr>`).join('')}</tbody></table></div>
          ${r.pages > 1 ? `<div class="pager"><span>Página ${r.page} de ${r.pages}</span><button class="btn secondary sm" data-pg="-1" ${r.page <= 1 ? 'disabled' : ''}>Anterior</button><button class="btn secondary sm" data-pg="1" ${r.page >= r.pages ? 'disabled' : ''}>Próxima</button></div>` : ''}`
          : empty('wrench', L.q || L.status !== 'open' ? 'Nenhuma OS encontrada' : 'Nenhuma ordem de serviço em aberto', 'Abra uma OS, monte o orçamento e envie o link para o cliente aprovar.', S.can.manage && !L.q ? `<button class="btn primary" id="nO2">${icon('plus')}Nova OS</button>` : '');
        const late = r.rows.filter(o => o.late).length;
        return { html, rows: r.rows, info: [['Ordens de serviço', r.total], ['Valor nesta página', brl(r.rows.reduce((s, o) => s + (o.total_cents || 0), 0))], ['Atrasadas nesta página', late ? `<span class="dn">${late}</span>` : '0']] };
      },
      actions: S.can.manage ? [
        { label: 'Definir responsável', icon: 'user', when: o => OPEN_ST.includes(o.status), run: async ids => {
          const v = await askOs('Definir responsável', `<label class="field full"><span>Responsável por ${ids.length} OS</span><select class="select" name="u">${opts([['', 'Sem responsável'], ...S.team.map(u => [u.id, u.name])], '')}</select></label>`, 'Salvar');
          return v ? bulkOs(ids, 'assign', { assigned_to: v.u || null }) : false;
        } },
        { label: 'Definir prazo', icon: 'calendar', when: o => OPEN_ST.includes(o.status), run: async ids => {
          const v = await askOs('Definir prazo', `<label class="field full"><span>Prazo de ${ids.length} OS (deixe vazio para tirar)</span><input class="input" type="date" name="d"></label>`, 'Salvar');
          return v ? bulkOs(ids, 'due', { due_date: v.d || null }) : false;
        } },
      ] : [],
      tools: [
        { label: 'Exportar CSV da página', icon: 'download', run: () => { const rs = LV.rows(); if (!rs.length) return toast('Nada para exportar', { tone: 'error' }); downloadCsv(`ordens-de-servico-${localToday()}.csv`, ['Nº', 'Serviço', 'Equipamento', 'Cliente', 'Responsável', 'Prazo', 'Situação', 'Total'], rs.map(o => [o.number, o.title, o.equipment, o.customer, o.assigned, o.due_date ? fmtDateFull(o.due_date) : '', o.status_label || o.status, (o.total_cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 })])); } },
        { label: 'Imprimir lista', icon: 'printer', run: () => printList('Ordens de serviço', $('#osl', box)) },
      ],
    });
    const el = $('#osl', box);
    el.addEventListener('click', e => {
      const pg = e.target.closest('[data-pg]'); if (pg) { LV.S.page += Number(pg.dataset.pg); return LV.reload(); }
      if (e.target.closest('#nO2')) return openNewOrder(app, reload);
      const tr = e.target.closest('tr[data-id]'); if (tr) openOrder(app, tr.dataset.id, reload);
    });
    el.addEventListener('keydown', e => { const tr = e.target.closest('tr[data-id]'); if (tr && e.key === 'Enter' && !e.target.closest('.lv-ck')) openOrder(app, tr.dataset.id, reload); });
    await LV.reload();
  }
  async function report() {
    const t = localToday(), from = st.from || t.slice(0, 8) + '01', to = st.to || t;
    const r = await get(`/operations/report?from=${from}&to=${to}`);
    box.innerHTML = `<div class="toolbar"><label class="field"><span>De</span><input class="input" type="date" id="rf" value="${from}"></label><label class="field"><span>Até</span><input class="input" type="date" id="rt" value="${to}"></label></div>
      <div class="grid g4" style="margin-bottom:16px">${[['OS entregues', r.delivered], ['Faturamento', brl(r.revenue_cents)], ['Margem', brl(r.margin_cents)], ['Ticket médio', brl(r.avg_ticket_cents)]].map(([l, v]) => `<div class="card kpi"><div class="l">${l}</div><div class="v num">${v}</div></div>`).join('')}</div>
      <div class="grid g4" style="margin-bottom:16px">${[['OS abertas no período', r.created], ['Taxa de aprovação', r.approval_rate_pct === null ? '—' : r.approval_rate_pct + '%'], ['Tempo médio até a entrega', r.avg_days === null ? '—' : r.avg_days.toLocaleString('pt-BR') + ' dias'], ['Custo', brl(r.cost_cents)]].map(([l, v]) => `<div class="card kpi"><div class="l">${l}</div><div class="v num">${v}</div></div>`).join('')}</div>
      <section class="card"><div class="card-h"><h3>Por responsável</h3></div>${r.by_assignee.length ? `<div class="list">${r.by_assignee.map(a => `<div><span class="t1">${esc(a.name)}</span><span class="hint">${a.orders} OS</span><b class="num">${brl(a.revenue_cents)}</b></div>`).join('')}</div>` : '<p class="hint">Nenhuma OS entregue no período.</p>'}</section>`;
    $('#rf', box).onchange = e => { st.from = e.target.value; report(); }; $('#rt', box).onchange = e => { st.to = e.target.value; report(); };
  }
  /* ----- Mecânico: Painel Hoje ----- */
  async function todayPanel() {
    const r = await get('/workshop/today'), I = r.indicator;
    const card = (o, extra = '') => `<div class="hc-rec click" data-oid="${o.id}" tabindex="0" style="cursor:pointer"><div class="row" style="flex-wrap:wrap;gap:8px;align-items:center">${o.plate ? badge(o.plate, 'accent') : ''}<b>OS nº ${o.number}</b>${badge(o.status_label, TONE[o.status])}${o.pending_photos ? badge(`${o.pending_photos} foto(s) pendente(s)`, 'warning') : ''}</div>
      <div class="hint">${esc(o.customer)}${o.model ? ' · ' + esc(o.model) : ''}${o.km !== null && o.km !== undefined ? ` · ${o.km.toLocaleString('pt-BR')} km` : ''}${extra}</div></div>`;
    const sec = (t, rows, emptyMsg, fn) => `<section class="card"><div class="card-h"><h3>${t}</h3><span class="hint">${rows.length}</span></div>${rows.length ? rows.map(fn).join('') : `<p class="hint">${emptyMsg}</p>`}</section>`;
    box.innerHTML = `<div class="grid g4" style="margin-bottom:16px">
        <button class="card kpi" id="wkI" style="text-align:left;cursor:pointer"><div class="l">${icon('bar-chart')}Aprovado ÷ orçado (mês)</div><div class="v num">${I.pct === null ? 'sem base no período' : I.pct.toLocaleString('pt-BR') + '%'}</div></button>
        ${[['No pátio', r.yard.length, 'wrench'], ['Aguardando aprovação', r.approvals.length, 'clock'], ['Prontos para entrega', r.ready.length, 'badge-check']].map(([l, v, ic]) => `<div class="card kpi"><div class="l">${icon(ic)}${l}</div><div class="v num">${v}</div></div>`).join('')}</div>
      <div class="stack">
        ${sec('Aguardando aprovação do cliente', r.approvals, 'Nenhum orçamento esperando resposta.', o => card(o, ` · orçado ${brl(o.total_cents)}${o.approval_sent_at ? ' · enviado ' + fmtDateTime(o.approval_sent_at) : ''}`))}
        ${sec('Prontos para entrega', r.ready, 'Nenhum veículo pronto.', o => card(o, ` · cobrar ${brl(o.approved_cents === null ? o.total_cents : o.approved_cents)}`))}
        ${sec('Veículos no pátio', r.yard, 'Pátio vazio. Registre a entrada de um veículo.', o => card(o, ' · entrou ' + fmtDateTime(o.created_at)))}
      </div>`;
    $$('[data-oid]', box).forEach(el => { const go = () => openOrder(app, el.dataset.oid, reload); el.onclick = go; el.onkeydown = e => { if (e.key === 'Enter') go(); }; });
    $('#wkI', box).onclick = () => indicatorModal();
  }
  // Indicador valor aprovado ÷ valor orçado: período, unidade e as OS que formam o número
  function indicatorModal() {
    const t = localToday(); let from = t.slice(0, 8) + '01', to = t, unit = '';
    const m = modal({ title: 'Valor aprovado ÷ valor orçado', body: `<div class="toolbar"><label class="field"><span>De</span><input class="input" type="date" id="iF" value="${from}"></label><label class="field"><span>Até</span><input class="input" type="date" id="iT" value="${to}"></label>
        ${S.units.length > 1 ? `<label class="field"><span>Unidade</span><select class="select" id="iU">${opts([['', 'Todas'], ...S.units.map(u => [u.id, u.name])], '')}</select></label>` : ''}</div><div id="iB">${skeleton(3)}</div>`,
      actions: '<button class="btn secondary" data-close>Fechar</button>' });
    const B = $('#iB', m.el);
    const draw = async () => {
      try {
        const r = await get(`/workshop/indicator?from=${from}&to=${to}${unit ? '&unit=' + unit : ''}`);
        B.innerHTML = `<p style="margin:0 0 8px"><b class="num" style="font-size:20px">${r.pct === null ? 'sem base no período' : r.pct.toLocaleString('pt-BR') + '%'}</b></p>
          <p class="hint" style="margin:0 0 10px">${brl(r.approved_cents)} aprovados de ${brl(r.quoted_cents)} orçados em ${r.orders} orçamento(s) decidido(s) (aprovados no todo ou em parte, ou recusados) entre ${fmtDateFull(r.from)} e ${fmtDateFull(r.to)}.</p>
          ${r.rows.length ? `<div class="list">${r.rows.map(o => `<div><span class="t1" style="white-space:normal">OS nº ${o.number} · ${esc(o.customer)}${o.equipment ? ' · ' + esc(o.equipment) : ''} <span class="hint">· ${fmtDateFull(o.decided_on)}</span></span><span class="num">${brl(o.approved_cents)} / ${brl(o.quoted_cents)}</span></div>`).join('')}</div>` : '<p class="hint">Nenhum orçamento aprovado ou recusado no período.</p>'}`;
      } catch (x) { B.innerHTML = errorBox(x, false); }
    };
    $('#iF', m.el).onchange = e => { from = e.target.value; draw(); }; $('#iT', m.el).onchange = e => { to = e.target.value; draw(); };
    const u = $('#iU', m.el); if (u) u.onchange = e => { unit = e.target.value; draw(); };
    draw();
  }
  /* ----- Mecânico: entrada de veículo ----- */
  async function entry(q = '') {
    const r = await get('/workshop/vehicles?q=' + encodeURIComponent(q));
    box.innerHTML = `<div class="stack">
      <section class="card"><div class="card-h"><h3>Registrar entrada</h3></div>
        <form id="enF" class="form-grid" novalidate>
          <label class="field"><span>Placa *</span><input class="input" name="plate" maxlength="8" placeholder="ABC1D23" autocapitalize="characters" style="text-transform:uppercase"></label>
          <label class="field"><span>Quilometragem</span><input class="input num" name="km" inputmode="numeric" placeholder="Ex.: 85.400"></label>
          <label class="field"><span>Veículo</span><input class="input" name="model" maxlength="120" placeholder="Ex.: Gol 1.0"></label>
          <label class="field"><span>Ano</span><input class="input num" name="year" inputmode="numeric" maxlength="4"></label>
          <label class="field full"><span>Cliente *</span><input class="input" name="customer_name" list="osCl" placeholder="Digite para buscar ou escreva o nome de um cliente novo" autocomplete="off"><datalist id="osCl"></datalist><input type="hidden" name="customer_id"></label>
          <label class="field" id="enPh" hidden><span>Telefone do cliente novo</span><input class="input" name="phone" inputmode="tel" maxlength="30"></label>
          <label class="field full"><span>Queixa do cliente *</span><textarea class="textarea" name="complaint" maxlength="4000" placeholder="O que o cliente relatou"></textarea></label>
          <div class="full"><button type="button" class="btn primary" id="enOk">${icon('plus')}Registrar entrada e abrir OS</button></div>
        </form></section>
      <section class="card"><div class="card-h"><h3>Veículos cadastrados</h3></div>
        <div class="toolbar" style="margin-bottom:8px"><input class="input" type="search" id="vq" placeholder="Placa, modelo ou cliente" value="${esc(q)}"></div>
        ${r.rows.length ? `<div class="list">${r.rows.map(v => `<div><span class="t1" style="white-space:normal">${badge(v.plate, 'accent')} ${esc(v.model || '')} <span class="hint">· ${esc(v.customer)}${v.last_km !== null ? ` · ${v.last_km.toLocaleString('pt-BR')} km` : ''} · ${v.orders} OS</span></span>
          ${v.open_order_id ? `<button class="btn secondary sm" data-vo="${v.open_order_id}">Ver OS aberta</button>` : `<button class="btn secondary sm" data-ve="${esc(v.plate)}">Nova entrada</button>`}</div>`).join('')}</div>` : `<p class="hint">${q ? 'Nenhum veículo encontrado.' : 'Nenhum veículo cadastrado ainda.'}</p>`}</section></div>`;
    const f = $('#enF', box); customerPicker(f, box);
    const ci = f.customer_name, ph = $('#enPh', box), ci0 = ci.oninput; ci.oninput = () => { ci0(); setTimeout(() => { ph.hidden = !ci.value.trim() || !!f.customer_id.value; }, 260); };
    let tm; $('#vq', box).oninput = e => { clearTimeout(tm); tm = setTimeout(() => entry(e.target.value.trim()).then(() => { const i = $('#vq', box); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }), 300); };
    $$('[data-vo]', box).forEach(b => b.onclick = () => openOrder(app, b.dataset.vo, reload));
    $$('[data-ve]', box).forEach(b => b.onclick = () => { const v = r.rows.find(x => x.plate === b.dataset.ve); f.plate.value = v.plate; f.model.value = v.model || ''; f.year.value = v.year || ''; f.customer_name.value = v.customer; f.customer_id.value = v.customer_id; ph.hidden = true; f.km.focus(); });
    $('#enOk', box).onclick = async e => {
      const btn = e.currentTarget, b = { plate: f.plate.value, km: f.km.value, model: f.model.value, year: f.year.value || null, complaint: f.complaint.value,
        ...(f.customer_id.value ? { customer_id: f.customer_id.value } : f.customer_name.value.trim() ? { new_customer: { name: f.customer_name.value.trim(), phone: f.phone.value } } : {}) };
      if (!b.plate.trim()) return toast('Informe a placa', { tone: 'error' });
      if (!b.customer_id && !b.new_customer) return toast('Informe o cliente', { tone: 'error' });
      if (!b.complaint.trim()) return toast('Descreva a queixa do cliente', { tone: 'error' });
      const send = async force => { busy(btn, true); try { const x = await post('/workshop/entries', { ...b, force }); toast(`OS nº ${x.number} aberta`); changed(); st.tab = 'hoje'; await show(); openOrder(app, x.id, reload); }
        catch (x) { if (x.status === 409 && !force && await confirmDialog({ title: 'Quilometragem menor', message: `${x.message}`, confirm: 'Registrar assim mesmo' })) return send(true); toastError(x); } finally { if (btn.isConnected) busy(btn, false); } };
      send(false);
    };
  }
  async function reload() { try { kpis((await setup(true)).summary); } catch (_) {} if (st.tab === 'ordens') orders().catch(() => {}); if (st.tab === 'hoje') todayPanel().catch(() => {}); }
  $$('[data-tab]', root).forEach(b => b.onclick = () => { st.tab = b.dataset.tab; show(); });
  const n = $('#nO', root); if (n) n.onclick = () => (W ? (st.tab = 'entrada', show()) : openNewOrder(app, reload));
  await show();
  if (query.get('novo') === '1' && S.can.manage) openNewOrder(app, reload);
}
