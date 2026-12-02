// BOUT Operations: ordens de serviço com orçamento, aprovação do cliente, execução, checklist, custos, anexos e histórico.
import { get, post, put } from '../api.js';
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
    const itemRows = o.items.map(i => `<tr><td>${badge(i.kind === 'service' ? 'Serviço' : 'Produto', i.kind === 'service' ? 'accent' : 'neutral')} ${esc(i.description)}${i.sku ? `<div class="hint">${esc(i.sku)}</div>` : ''}</td><td class="r num">${fq(i.qty_m)}</td><td class="r num">${brl(i.price_cents)}</td><td class="r num">${brl(Math.round(i.qty_m * i.price_cents / 1000))}</td>
      ${M && editable ? `<td class="r" style="white-space:nowrap"><button class="icon-btn" data-ei="${i.id}" aria-label="Alterar">${icon('edit')}</button><button class="icon-btn" data-ri="${i.id}" aria-label="Retirar">${icon('trash')}</button></td>` : ''}</tr>`).join('');
    body.innerHTML = `<div class="stack">
      <div class="row" style="flex-wrap:wrap;gap:8px;align-items:center">${stBadge(o)}<span class="hint">${esc(o.customer.name || '')}${o.customer.phone ? ' · ' + esc(o.customer.phone) : ''}</span></div>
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
          <div><span class="t1"><b>Total para o cliente</b></span><b class="num" style="font-size:17px">${brl(T.total_cents)}</b></div>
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
      if (a === 'approve') { const how = await ask('Registrar aprovação', 'Como o cliente aprovou? (ex.: por telefone com Carla)'); if (how) act(() => post(base + '/approve', { how }), 'Aprovação registrada'); }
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
    function deliver(o) {
      const m = modal({ title: 'Entregar ao cliente', body: `<form id="dF" class="form-grid" novalidate>
        ${S.can.finance && !o.fin_entry_id ? `<label class="check full"><input type="checkbox" name="charge" checked> Lançar ${brl(o.totals.total_cents)} no financeiro (conta a receber)</label>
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
  const st = { tab: query.get('aba') === 'relatorio' && S.can.close ? 'relatorio' : 'ordens', status: FILTERS.some(f => f[0] === query.get('status')) ? query.get('status') : 'open', q: '', mine: false, page: 1 };
  root.innerHTML = `<div class="ph"><div><h2>${esc(app.label(route))}</h2><p>Orçamento, aprovação do cliente, execução e entrega com histórico completo.</p></div>
    <div class="actions">${S.can.manage ? `<button class="btn primary" id="nO">${icon('plus')}Nova OS</button>` : ''}</div></div>
    <div class="grid g4" id="osK" style="margin-bottom:16px"></div>
    ${S.can.close ? `<div class="seg fin-tabs" style="margin-bottom:18px"><button data-tab="ordens">${icon('wrench')}Ordens de serviço</button><button data-tab="relatorio">${icon('bar-chart')}Relatório</button></div>` : ''}
    <div id="osB">${skeleton(6)}</div>`;
  const box = $('#osB', root);
  const kpis = s => { $('#osK', root).innerHTML = [['Orçamentos', s.quote, 'file-text', 'open'], ['Aguardando aprovação', s.awaiting, 'clock', 'awaiting'], ['Em execução', s.in_progress + s.approved, 'wrench', 'in_progress'], ['Atrasadas', s.late, 'alert-triangle', 'late']]
    .map(([l, v, ic, f]) => `<button class="card kpi" data-kf="${f}" style="text-align:left;cursor:pointer"><div class="l">${icon(ic)}${l}</div><div class="v num ${f === 'late' && v ? 'dn' : ''}">${v}</div></button>`).join('');
    $$('[data-kf]', root).forEach(b => b.onclick = () => { st.tab = 'ordens'; st.status = b.dataset.kf; st.page = 1; show(); }); };
  kpis(S.summary);
  async function show() {
    $$('[data-tab]', root).forEach(b => b.classList.toggle('on', b.dataset.tab === st.tab));
    history.replaceState(null, '', `#/${route.path}?${st.tab === 'relatorio' ? 'aba=relatorio' : 'status=' + st.status}`);
    try { if (st.tab === 'relatorio') await report(); else await orders(); }
    catch (e) { box.innerHTML = errorBox(e); const r = $('[data-retry]', box); if (r) r.onclick = show; }
  }
  async function orders() {
    const r = await get(`/operations/orders?status=${st.status}&q=${encodeURIComponent(st.q)}&mine=${st.mine ? 1 : 0}&page=${st.page}`);
    box.innerHTML = `<div class="toolbar"><input class="input" type="search" id="qq" placeholder="Cliente, título, equipamento ou nº" value="${esc(st.q)}"><select class="select" id="fs" style="width:auto">${opts(FILTERS, st.status)}</select><label class="check"><input type="checkbox" id="mn" ${st.mine ? 'checked' : ''}> Só as minhas</label></div>
      ${r.rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Nº</th><th>Serviço</th><th class="hm">Cliente</th><th class="hm">Responsável</th><th>Prazo</th><th>Situação</th><th class="r">Total</th></tr></thead><tbody>
        ${r.rows.map(o => `<tr class="click" data-id="${o.id}" tabindex="0"><td class="num">${o.number}</td><td><b style="font-weight:550">${esc(o.title)}</b>${o.equipment ? `<div class="hint">${esc(o.equipment)}</div>` : ''}</td><td class="hm">${esc(o.customer)}</td><td class="hm">${esc(o.assigned || '—')}</td>
          <td class="${o.late ? 'dn' : ''}">${o.due_date ? fmtDateFull(o.due_date) : '—'}</td><td>${stBadge(o)}</td><td class="r num">${brl(o.total_cents)}</td></tr>`).join('')}</tbody></table></div>
        <div class="pager"><span>${r.total} OS</span>${r.pages > 1 ? `<button class="btn secondary sm" data-pg="-1" ${r.page <= 1 ? 'disabled' : ''}>Anterior</button><button class="btn secondary sm" data-pg="1" ${r.page >= r.pages ? 'disabled' : ''}>Próxima</button>` : ''}</div>`
      : empty('wrench', st.q || st.status !== 'open' ? 'Nenhuma OS encontrada' : 'Nenhuma ordem de serviço em aberto', 'Abra uma OS, monte o orçamento e envie o link para o cliente aprovar.', S.can.manage && !st.q ? `<button class="btn primary" id="nO2">${icon('plus')}Nova OS</button>` : '')}`;
    let tm; $('#qq', box).oninput = e => { clearTimeout(tm); tm = setTimeout(() => { st.q = e.target.value.trim(); st.page = 1; orders().then(() => { const i = $('#qq', box); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }); }, 300); };
    $('#fs', box).onchange = e => { st.status = e.target.value; st.page = 1; show(); };
    $('#mn', box).onchange = e => { st.mine = e.target.checked; st.page = 1; orders(); };
    $$('[data-pg]', box).forEach(b => b.onclick = () => { st.page += Number(b.dataset.pg); orders(); });
    $$('tr[data-id]', box).forEach(tr => { const go = () => openOrder(app, tr.dataset.id, reload); tr.onclick = go; tr.onkeydown = e => { if (e.key === 'Enter') go(); }; });
    const n2 = $('#nO2', box); if (n2) n2.onclick = () => openNewOrder(app, reload);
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
  async function reload() { try { kpis((await setup(true)).summary); } catch (_) {} if (st.tab === 'ordens') orders().catch(() => {}); }
  $$('[data-tab]', root).forEach(b => b.onclick = () => { st.tab = b.dataset.tab; show(); });
  const n = $('#nO', root); if (n) n.onclick = () => openNewOrder(app, reload);
  await show();
  if (query.get('novo') === '1' && S.can.manage) openNewOrder(app, reload);
}
