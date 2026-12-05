// BOUT Operations: ordens de serviço com orçamento, aprovação do cliente, execução, checklist, custos, anexos e histórico.
import { get, post, put } from '../api.js';
import { listView, downloadCsv, printList } from '../listview.js';
import { delBtn, bindDelete } from '../trash.js';
import { budgetsPanel, openNewBudget } from './orcamento-oficina.js';
import { queuePanel, yardPanel, taskControls, bindTaskControls, orderYard } from './patio.js';
import { $, $$, esc, icon, empty, errorBox, skeleton, drawer, modal, toast, toastError, busy, opts, badge, fmtDateFull, fmtDateTime, localToday, confirmDialog, actionMenu , printSheet, custBox } from '../ui.js';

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
const stBadge = o => badge(o.status_label, TONE[o.status]) + (o.late ? ' ' + badge('Atrasada', 'destructive') : '') + (o.note_pending_at ? ' ' + badge('Montar pedido', 'warning') : '');
const lastNote = r => String(r || '').split('\n\n').pop();
// Entrada direta (sem aprovação do cliente): oficina já começa marcada; a última escolha fica lembrada neste aparelho
const DIRECT = 'bout.os.direct';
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

/* ---------- busca do pedido: serviços do catálogo e peças do estoque/autopeças ---------- */
// Pedido em duas abas na mesma OS: Serviços (mão de obra) e Peças e produtos
const KT = [['service', 'wrench', 'Serviços'], ['product', 'package', 'Peças e produtos']];
const ktabs = (sel, items) => KT.map(([k, ic, l]) => `<button type="button" role="tab" data-kt="${k}" class="${sel === k ? 'on' : ''}" aria-selected="${sel === k}">${icon(ic)}${l} (${items.filter(x => x.kind === k).length})</button>`).join('');
function catalogPicker(box, { onPick, onFree, kind }) {
  const ph = kind === 'service' ? 'Digite o serviço (ex.: troca de óleo, alinhamento)' : kind === 'product' ? 'Digite a peça ou o produto (nome, código ou equivalente)' : 'Digite o serviço ou a peça (nome ou código)';
  box.innerHTML = `<div class="os-pick"><input class="input" type="search" placeholder="${ph}" autocomplete="off" aria-label="${kind === 'product' ? 'Buscar peça ou produto' : kind === 'service' ? 'Buscar serviço' : 'Buscar serviço ou peça'}"><div class="os-pick-r" hidden></div></div>`;
  const inp = $('input', box), out = $('.os-pick-r', box); let tm, seq = 0, rows = [];
  const close = () => { out.hidden = true; };
  const draw = (q, r) => {
    rows = [...r.services.map(s => ({ kind: 'service', service_id: s.id, description: s.name, price_cents: s.price_cents, sub: `Serviço${s.minutes ? ` · ${s.minutes} min` : ''}` })),
      ...r.products.map(p => ({ kind: 'product', product_id: p.id, description: p.name, price_cents: p.price_cents || 0, available_m: p.available_m, similar: !!p.similar_of,
        sub: [p.sku, p.similar_of ? 'similar de ' + p.similar_of : '', (x => x ? `serve ${x.make} ${x.model} ${x.year_from}${x.year_to !== x.year_from ? '–' + x.year_to : ''}` : '')(p.fits), p.ref_hit ? 'equivale a ' + p.ref_hit : '', p.location ? 'prateleira ' + p.location : '', p.available_m > 0 ? `${fq(p.available_m)} em estoque` : 'sem estoque'].filter(Boolean).join(' · ') }))];
    out.innerHTML = rows.map((x, i) => `<button type="button" data-pk="${i}"><span class="t1"><span>${badge(x.kind === 'service' ? 'Serviço' : 'Peça', x.kind === 'service' ? 'accent' : 'neutral')}${x.similar ? ' ' + badge('Similar', 'warning') : ''} ${esc(x.description)}</span><span class="hint">${esc(x.sub)}</span></span><b class="num">${brl(x.price_cents)}</b></button>`).join('')
      + `<button type="button" data-free><span class="t1"><span>${icon('plus')} Incluir “${esc(q)}” como ${kind === 'product' ? 'peça avulsa' : kind === 'service' ? 'serviço avulso' : 'item avulso'}</span>${rows.length ? '' : '<span class="hint">Nada no cadastro com esse nome</span>'}</span></button>`;
    out.hidden = false;
  };
  inp.oninput = () => { clearTimeout(tm); const q = inp.value.trim(); if (q.length < 2) return close(); const my = ++seq;
    tm = setTimeout(async () => { try { const r = await get('/operations/catalog?q=' + encodeURIComponent(q) + (kind ? '&kind=' + kind : '')); if (my === seq && inp.value.trim()) draw(q, r); } catch (_) {} }, 200); };
  out.onclick = e => { const b = e.target.closest('button'); if (!b) return; const q = inp.value.trim(); inp.value = ''; close(); if (b.hasAttribute('data-free')) onFree(q); else onPick(rows[Number(b.dataset.pk)]); };
  inp.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); const f = out.hidden ? null : out.querySelector('button'); if (f) f.click(); } if (e.key === 'Escape' && !out.hidden) { e.stopPropagation(); close(); } };
  inp.onblur = () => setTimeout(() => { if (!box.contains(document.activeElement)) close(); }, 150);
}
// Item que não está no cadastro: serviço pode entrar no catálogo com o preço digitado
const freeItem = (S, description, kind = 'service') => new Promise(res => {
  let val = null;
  const m = modal({ title: 'Item avulso', body: `<form id="fiF" class="form-grid" novalidate>
      <label class="field"><span>Tipo</span><select class="select" name="kind">${opts([['service', 'Serviço'], ['product', 'Peça ou produto avulso']], kind)}</select></label>
      <label class="field"><span>Quantidade</span><input class="input num" name="qty" inputmode="decimal" value="1"></label>
      <label class="field full"><span>Descrição *</span><input class="input" name="description" maxlength="200" value="${esc(description || '')}"></label>
      <label class="field"><span>Preço unitário (R$) *</span><input class="input num" name="price" inputmode="decimal" placeholder="0,00"></label>
      <label class="field"><span>Custo unitário (R$)</span><input class="input num" name="cost" inputmode="decimal" placeholder="Opcional"></label>
      ${S.can.manage ? `<label class="check full" id="fiSv" ${kind === 'service' ? '' : 'hidden'}><input type="checkbox" name="save" checked> Salvar no catálogo de serviços com este preço</label>` : ''}</form>`,
    actions: `<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Incluir</button>` });
  const f = $('#fiF', m.el), sv = $('#fiSv', m.el); f.kind.onchange = () => { if (sv) sv.hidden = f.kind.value !== 'service'; };
  setTimeout(() => (description ? f.price : f.description).focus(), 50);
  $('[data-ok]', m.el).onclick = async e => {
    const qty = parseQty(f.qty.value), price = parseMoney(f.price.value), cost = parseMoney(f.cost.value), d = f.description.value.trim();
    if (!d) return toast('Escreva a descrição', { tone: 'error' }); if (Number.isNaN(qty) || !qty) return toast('Quantidade inválida', { tone: 'error' });
    if (price === null || Number.isNaN(price) || Number.isNaN(cost)) return toast('Informe o preço', { tone: 'error' });
    const it = { kind: f.kind.value, description: d, qty_m: qty, price_cents: price, cost_cents: cost || 0 };
    if (it.kind === 'service' && f.save && f.save.checked) {
      busy(e.currentTarget, true);
      try { it.service_id = (await post('/operations/services', { name: d, price_cents: price, cost_cents: cost || 0 })).id; toast('Serviço salvo no catálogo'); }
      catch (x) { if (x.status !== 409) { busy(e.currentTarget, false); return toastError(x); } }
    }
    val = it; m.close();
  };
  m.el.addEventListener('close', () => res(val));
});
const BLANK_PLATE = v => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/* ---------- nova OS: cliente, veículo, pedido e fotos de entrada ---------- */
// pre: dados vindos do pedido falado ou de um veículo já cadastrado
export async function openNewOrder(app, onSaved, pre = {}) {
  let S; try { S = await setup(true); } catch (e) { return toastError(e); }
  const W = S.profile === 'oficina' || !!(pre.vehicle && pre.vehicle.plate), V = pre.vehicle || {}, items = (pre.items || []).map(x => ({ ...x })), photos = [];
  const d = drawer({ title: 'Nova ordem de serviço', body: `${pre.note ? `<div class="callout" style="margin-bottom:14px">${icon('info')}<div>${esc(pre.note)}</div></div>` : ''}
    <form id="osF" class="form-grid" novalidate>
      <h4 class="full os-sec">Cliente</h4>
      <label class="field full"><span>Cliente *</span><input class="input" name="customer_name" list="osCl" placeholder="Digite para buscar ou escreva o nome de um cliente novo" autocomplete="off" value="${esc(pre.customer ? pre.customer.name : pre.new_customer ? pre.new_customer.name : '')}"><datalist id="osCl">${(pre.candidates || []).map(c => `<option value="${esc(c.name)}">${esc(c.phone || '')}</option>`).join('')}</datalist><input type="hidden" name="customer_id" value="${esc(pre.customer ? pre.customer.id : '')}"></label>
      <label class="field" id="osPh" hidden><span>Telefone do cliente novo</span><input class="input" name="phone" inputmode="tel" maxlength="30" value="${esc(pre.new_customer && pre.new_customer.phone || '')}"></label>
      <p class="hint full" id="osNw" hidden style="margin:0">${pre.candidates && pre.candidates.length > 1 && !pre.customer ? 'Há clientes com nome parecido: escolha da lista ou siga para cadastrar um novo.' : 'Cliente novo: será cadastrado ao abrir a OS.'}</p>
      <details class="full os-det" ${W ? 'open' : ''}><summary>${icon('wrench')} Veículo: placa, modelo, ano, cor e km</summary>
        <div class="form-grid" style="margin-top:8px">
          <label class="field"><span>Placa</span><input class="input" name="plate" maxlength="8" placeholder="ABC1D23" autocapitalize="characters" style="text-transform:uppercase" value="${esc(V.plate || '')}"></label>
          <label class="field"><span>Quilometragem</span><input class="input num" name="km" inputmode="numeric" placeholder="Ex.: 85.400" value="${V.km !== null && V.km !== undefined ? esc(V.km.toLocaleString('pt-BR')) : ''}"></label>
          <label class="field"><span>Veículo</span><input class="input" name="model" maxlength="120" placeholder="Ex.: Gol 1.0" value="${esc(V.model || '')}"></label>
          <label class="field"><span>Ano</span><input class="input num" name="year" inputmode="numeric" maxlength="4" value="${esc(V.year || '')}"></label>
          <label class="field"><span>Cor</span><input class="input" name="color" maxlength="40" value="${esc(V.color || '')}"></label>
          ${pre.plate_heard ? `<p class="hint full" style="margin:0">Placa ouvida: “${esc(pre.plate_heard)}”. Confira e digite no formato ABC1D23.</p>` : ''}
        </div></details>
      ${W ? '' : '<label class="field full"><span>Equipamento ou local</span><input class="input" name="equipment" maxlength="200" placeholder="Ex.: iPhone 12 · Ar-condicionado sala 2 · Rua X, 100"></label>'}
      <label class="field full"><span>Problema relatado pelo cliente</span><textarea class="textarea" name="reported" maxlength="4000" placeholder="O que o cliente pediu ou reclamou">${esc(pre.reported || '')}</textarea></label>
      <h4 class="full os-sec">Fotos de entrada</h4>
      <div class="full"><div class="toolbar"><label class="btn secondary sm os-file">${icon('camera')}Tirar foto<input type="file" accept="image/*" capture="environment" multiple data-ph></label><label class="btn secondary sm os-file">${icon('upload')}Escolher fotos<input type="file" accept="image/*" multiple data-ph></label></div>
        <div class="os-ph" id="osPv" style="margin-top:10px"></div><p class="hint" style="margin:6px 0 0">Como o veículo ou equipamento chegou: amassados, riscos, painel com a km. Ficam na OS com data, hora e quem tirou.</p></div>
      <h4 class="full os-sec">Pedido</h4>
      <div class="full seg os-tabs" role="tablist" id="osKt"></div>
      <div class="full" id="osPk"></div>
      <div class="full" id="osIt"></div>
      <label class="check full"><input type="checkbox" name="direct" ${(localStorage.getItem(DIRECT) || (W ? '1' : '0')) === '1' ? 'checked' : ''}> Já entra em execução, sem aprovação do cliente (peças e serviços podem ser anotados depois)</label>
      <details class="full os-det"><summary>${icon('settings')} Mais opções: título, responsável, prazo e checklist</summary>
        <div class="form-grid" style="margin-top:8px">
          <label class="field full"><span>Título</span><input class="input" name="title" maxlength="160" placeholder="Se ficar vazio, usamos o problema relatado" value="${esc(pre.title || '')}"></label>
          <label class="field"><span>Responsável</span><select class="select" name="assigned_to">${opts([['', '—'], ...S.team.map(u => [u.id, u.name])], S.team.some(u => u.id === S.me) ? S.me : '')}</select></label>
          <label class="field"><span>Prazo</span><input class="input" type="date" name="due_date"></label>
          ${S.units.length > 1 ? `<label class="field"><span>Unidade</span><select class="select" name="unit_id">${opts(S.units.map(u => [u.id, u.name]), '')}</select></label>` : ''}
          <label class="field full"><span>Checklist (um item por linha)</span><textarea class="textarea" name="checklist" placeholder="Ex.: Testar freio&#10;Lavar peças"></textarea></label>
        </div></details>
    </form>`, footer: `<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" id="osSave">${icon('plus')}Abrir OS</button>` });
  const f = $('#osF', d.el); customerPicker(f, d.el);
  const ci = f.customer_name, ph = $('#osPh', d.el), nw = $('#osNw', d.el), ci0 = ci.oninput;
  const isNew = () => { const n = !!ci.value.trim() && !f.customer_id.value; ph.hidden = !n; nw.hidden = !n; };
  ci.oninput = () => { ci0(); setTimeout(isNew, 260); }; isNew();
  // placa já cadastrada: puxa o cliente e o veículo
  f.plate.onchange = async () => {
    const p = BLANK_PLATE(f.plate.value); if (p.length !== 7) return;
    try { const r = await get('/workshop/vehicles?q=' + p), v = r.rows.find(x => x.plate === p); if (!v) return;
      if (!f.customer_id.value) { ci.value = v.customer; f.customer_id.value = v.customer_id; isNew(); }
      if (!f.model.value) f.model.value = v.model || ''; if (!f.year.value) f.year.value = v.year || ''; if (!f.color.value) f.color.value = v.color || '';
      toast(`Veículo já cadastrado · ${v.customer}${v.last_km !== null ? ` · última km ${v.last_km.toLocaleString('pt-BR')}` : ''}`); } catch (_) {}
  };
  const box = $('#osIt', d.el), kt = $('#osKt', d.el);
  let ktab = items.length && !items.some(x => x.kind === 'service') ? 'product' : 'service';
  const sum = k => items.filter(x => !k || x.kind === k).reduce((a, x) => a + Math.round(x.qty_m * (x.price_cents || 0) / 1000), 0);
  const drawItems = () => {
    kt.innerHTML = ktabs(ktab, items); $$('[data-kt]', kt).forEach(b => b.onclick = () => { ktab = b.dataset.kt; mountPick(); drawItems(); });
    const mine = items.map((x, i) => [x, i]).filter(([x]) => x.kind === ktab);
    box.innerHTML = (mine.length ? `<div class="list">${mine.map(([x, i]) => `<div class="os-li"><span class="t1" style="white-space:normal">${badge(x.kind === 'service' ? 'Serviço' : 'Peça', x.kind === 'service' ? 'accent' : 'neutral')} ${esc(x.description)}
        ${x.kind === 'product' && x.available_m !== undefined && x.available_m < x.qty_m ? ` ${badge(x.available_m > 0 ? `só ${fq(x.available_m)} em estoque` : 'sem estoque', 'warning')}` : ''}${x.found === false ? ` ${badge(x.price_cents ? 'fora do cadastro' : 'fora do cadastro: confira o preço', 'warning')}` : ''}${x.price_said ? ` ${badge('preço falado', 'accent')}` : ''}${x.heard && x.heard.toLowerCase() !== x.description.toLowerCase() ? `<span class="hint"> · ouvido: “${esc(x.heard)}”</span>` : ''}</span>
        <span class="os-lc"><input class="input num" data-q="${i}" value="${fq(x.qty_m)}" inputmode="decimal" aria-label="Quantidade"><input class="input num" data-p="${i}" value="${moneyVal(x.price_cents || 0)}" inputmode="decimal" aria-label="Preço unitário"><button type="button" class="icon-btn" data-rm="${i}" aria-label="Retirar">${icon('trash')}</button></span></div>`).join('')}</div>
` : `<p class="hint" style="margin:0">${ktab === 'service' ? 'Nenhum serviço ainda. Busque acima: o preço vem do cadastro de serviços.' : 'Nenhuma peça ainda. Busque acima pelo nome, código ou equivalente: o preço vem do estoque.'}</p>`) + (items.length ? `<p style="margin:8px 0 0;text-align:right"><span class="hint">Serviços ${brl(sum('service'))} · Peças ${brl(sum('product'))} ·</span> Total do pedido: <b class="num">${brl(sum())}</b></p>` : '');
    $$('[data-q]', box).forEach(el => el.onchange = () => { const q = parseQty(el.value); if (Number.isNaN(q) || !q) { toast('Quantidade inválida', { tone: 'error' }); return drawItems(); } items[el.dataset.q].qty_m = q; drawItems(); });
    $$('[data-p]', box).forEach(el => el.onchange = () => { const p = parseMoney(el.value); if (p === null || Number.isNaN(p)) { toast('Preço inválido', { tone: 'error' }); return drawItems(); } items[el.dataset.p].price_cents = p; items[el.dataset.p].found = true; drawItems(); });
    $$('[data-rm]', box).forEach(el => el.onclick = () => { items.splice(Number(el.dataset.rm), 1); drawItems(); });
  };
  const mountPick = () => catalogPicker($('#osPk', d.el), { kind: ktab, onPick: x => { items.push({ ...x, qty_m: 1000 }); drawItems(); }, onFree: async q => { const it = await freeItem(S, q, ktab); if (it) { items.push(it); if (it.kind !== ktab) { ktab = it.kind; mountPick(); } drawItems(); } } });
  mountPick(); drawItems();
  const pv = $('#osPv', d.el);
  const drawPhotos = () => { pv.innerHTML = photos.map((p, i) => `<figure><span class="os-th"><img src="${p.url}" alt="Foto ${i + 1}"></span><button type="button" class="btn secondary sm" data-prm="${i}" style="margin-top:4px">Tirar</button></figure>`).join('');
    $$('[data-prm]', pv).forEach(b => b.onclick = () => { photos.splice(Number(b.dataset.prm), 1); drawPhotos(); }); };
  $$('[data-ph]', d.el).forEach(inp => inp.onchange = async () => {
    for (const file of inp.files) { if (photos.length >= 20) { toast('Até 20 fotos de entrada por vez', { tone: 'error' }); break; } try { const r = await readFile(file); photos.push({ name: file.name || `foto-${photos.length + 1}.jpg`, ...r, url: `data:${r.mime};base64,${r.data}` }); } catch (x) { toastError(x); } }
    inp.value = ''; drawPhotos();
  });
  const send = async (btn, force) => {
    const name = ci.value.trim();
    if (!f.customer_id.value && !name) return toast('Informe o cliente', { tone: 'error' });
    const plate = f.plate.value.trim();
    const b = { ...(f.customer_id.value ? { customer_id: f.customer_id.value } : { new_customer: { name, phone: f.phone.value } }), title: f.title.value, equipment: f.equipment ? f.equipment.value : '', reported: f.reported.value,
      assigned_to: f.assigned_to.value || null, due_date: f.due_date.value || null, unit_id: f.unit_id ? f.unit_id.value : null, checklist: f.checklist.value.split('\n').map(s => s.trim()).filter(Boolean),
      items: items.map(x => ({ kind: x.kind, service_id: x.service_id || null, product_id: x.product_id || null, description: x.description, qty_m: x.qty_m, price_cents: x.price_cents || 0, ...(x.service_id || x.product_id ? {} : { cost_cents: x.cost_cents || 0 }) })),
      ...(plate ? { vehicle: { plate, model: f.model.value, year: f.year.value || null, color: f.color.value, km: f.km.value } } : {}), force, no_approval: f.direct.checked };
    localStorage.setItem(DIRECT, f.direct.checked ? '1' : '0');
    busy(btn, true);
    try {
      const r = await post('/operations/orders', b); let sent = 0;
      for (const p of photos) { try { await post(`/operations/orders/${r.id}/attachments`, { name: p.name.slice(0, 160), mime: p.mime, data: p.data, stage: 'entry' }); sent++; } catch (x) { toastError(x); } }
      toast(`OS nº ${r.number} aberta${b.no_approval ? ' em execução' : ''}${sent ? ` · ${sent} foto${sent > 1 ? 's' : ''} de entrada` : ''}`); d.close(); changed(); onSaved && onSaved(); openOrder(app, r.id, onSaved);
    } catch (x) {
      if (x.data && x.data.km_lower && !force && await confirmDialog({ title: 'Quilometragem menor', message: x.message, confirm: 'Abrir assim mesmo' })) return send(btn, true);
      toastError(x);
    } finally { if (btn.isConnected) busy(btn, false); }
  };
  $('#osSave', d.el).onclick = e => send(e.currentTarget, false);
}

/* ---------- pedido falado ---------- */
export async function voiceOrder(app, onSaved) {
  let S; try { S = await setup(); } catch (e) { return toastError(e); }
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const m = modal({ title: 'Falar o pedido', body: `<p class="muted" style="margin-top:0">Fale do seu jeito, por exemplo: “OS pro João, placa ABC1D23, Gol 2015, barulho na roda. Troca de vela 120 reais, preciso da vela NGK do Gol”. A fala inteira vai para o relato da OS e o pedido já vem montado, com os preços ditos.</p>
      <p class="muted">Para anotar numa OS que já existe, fale o nome completo do cliente, ou o carro e a placa (ex.: “Gol placa ABC1D23, precisa de pastilha de freio”).</p>
      ${SR ? `<div class="os-mic"><button type="button" class="btn primary" id="vMic">${icon('mic')}<span>Toque e fale</span></button><span class="hint" id="vSt"></span></div>` : `<div class="callout" style="margin-bottom:12px">${icon('info')}<div>Este navegador não reconhece voz. No celular, use o microfone do teclado; no computador, use o Google Chrome ou, no Windows, clique no campo abaixo e aperte Windows + H.</div></div>`}
      <label class="field"><span>O que foi dito (dá para corrigir)</span><textarea class="textarea" id="vTx" maxlength="2000" rows="4"></textarea></label>
      <p class="hint" style="margin:8px 0 0">${S.ai ? 'A BOUT IA organiza os campos (1 crédito por pedido).' : 'O pedido é montado pelo que você fala: cliente, placa, veículo, o que trocar, colocar ou fazer e os preços.'} Nada é salvo antes de você conferir.</p>`,
    actions: `<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>${icon('check')}Montar a OS</button>` });
  const tx = $('#vTx', m.el); let rec = null, base = '';
  const mic = $('#vMic', m.el), stt = $('#vSt', m.el);
  const stop = () => { if (rec) { try { rec.stop(); } catch (_) {} } };
  // No computador o reconhecimento costuma falhar calado (microfone bloqueado, sem microfone ou navegador sem o serviço
  // de voz): pede o microfone antes e mostra o motivo exato. No Windows, Windows + H dita em qualquer campo.
  const desk = !/Android|iPhone|iPad|iPod/i.test(navigator.userAgent), win = /Windows/i.test(navigator.userAgent);
  const tip = win ? ' Ou clique no campo abaixo e aperte Windows + H para ditar.' : '';
  const MSG = { 'not-allowed': 'O microfone está bloqueado para este site. Clique no cadeado ao lado do endereço, permita o Microfone e tente de novo.', 'service-not-allowed': 'Este navegador não liberou o serviço de voz. No computador, use o Google Chrome.',
    'audio-capture': 'Nenhum microfone encontrado. Confira se o microfone está ligado e escolhido no computador.', network: 'O serviço de voz do navegador não respondeu. No computador, use o Google Chrome (Edge, Brave e Opera costumam falhar).',
    'no-speech': 'Não ouvi nada. Confira o microfone escolhido no computador e fale de novo.', 'language-not-supported': 'Este navegador não reconhece português. Use o Google Chrome.' };
  const fail = t => { stt.textContent = t + tip; };
  if (mic) mic.onclick = async () => {
    if (rec) return stop();
    stt.textContent = 'Pedindo o microfone…';
    if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
      try { const s = await navigator.mediaDevices.getUserMedia({ audio: true }); s.getTracks().forEach(t => t.stop()); }
      catch (x) { return fail(x && x.name === 'NotFoundError' ? MSG['audio-capture'] : x && (x.name === 'NotAllowedError' || x.name === 'SecurityError') ? MSG['not-allowed'] : 'Não foi possível abrir o microfone.'); }
    }
    let heard = false, err = false;
    rec = new SR(); rec.lang = 'pt-BR'; rec.interimResults = true; rec.continuous = true; base = tx.value.trim();
    rec.onresult = ev => { heard = true; let fin = '', tmp = ''; for (const r of ev.results) (r.isFinal ? (fin += r[0].transcript + ' ') : (tmp += r[0].transcript)); tx.value = [base, fin.trim(), tmp].filter(Boolean).join(' '); };
    rec.onerror = ev => { if (ev.error === 'aborted') return; err = true; fail(MSG[ev.error] || `O reconhecimento de voz parou (${ev.error}). Toque e fale de novo.`); };
    rec.onend = () => { rec = null; mic.classList.remove('rec'); mic.querySelector('span').textContent = 'Toque e fale'; if (!err) stt.textContent = heard || tx.value.trim() ? 'Pronto. Confira o texto e toque em Montar a OS.' : 'Não ouvi nada.' + tip; };
    try { rec.start(); mic.classList.add('rec'); mic.querySelector('span').textContent = 'Parar'; stt.textContent = 'Ouvindo… fale o pedido e toque em Parar.'; } catch (_) { rec = null; fail('Não foi possível usar o microfone.'); }
  };
  if (!SR && desk && win) tx.placeholder = 'Clique aqui e aperte Windows + H para ditar';
  m.el.addEventListener('close', stop);
  $('[data-ok]', m.el).onclick = async e => {
    stop(); const text = tx.value.trim(); if (!text) return toast('Fale ou escreva o pedido', { tone: 'error' });
    const btn = e.currentTarget; busy(btn, true);
    try {
      const r = await post('/operations/voice', { text }), F = r.fields, M = r.match, Vh = M.vehicle || {};
      m.close();
      const fresh = () => openNewOrder(app, onSaved, { note: `${r.source === 'ai' ? 'Montado pela BOUT IA' : 'Montado pelas palavras ditas'}. Confira tudo antes de abrir a OS.${r.note ? ' ' + r.note : ''}`,
        customer: M.customer, candidates: M.candidates, new_customer: !M.customer && F.customer ? { name: F.customer, phone: F.phone } : null,
        vehicle: { plate: F.plate || Vh.plate || '', model: F.model || Vh.model || '', year: F.year || Vh.year || '', color: F.color || Vh.color || '', km: F.km }, plate_heard: F.plate ? null : F.plate_heard,
        reported: text, title: (F.problem || (M.items[0] && M.items[0].description) || '').slice(0, 80), items: M.items });
      if (r.open_orders && r.open_orders.length) attachNote(app, onSaved, text, r, fresh); else fresh();
    } catch (x) { toastError(x); } finally { if (btn.isConnected) busy(btn, false); }
  };
}

// Já existe OS aberta deste cliente ou placa: o mecânico só anota o que precisa. A anotação entra no relato com data,
// hora e nome, e a OS fica "para montar o pedido" para quem cuida da autopeças/caixa incluir as peças e serviços.
function attachNote(app, onSaved, text, r, fresh) {
  const items = r.match.items, O = r.open_orders;
  const m = modal({ title: 'Anotar na OS já aberta', body: `<p class="muted" style="margin-top:0">${O.length > 1 ? 'Achei estas OS abertas pelo que você falou: confira qual é.' : 'Achei esta OS aberta pelo que você falou.'} A anotação entra no relato com data, hora e seu nome, e a OS fica marcada para montar o pedido.</p>
      <label class="field"><span>Ordem de serviço</span><select class="select" id="aoS">${opts(O.map(o => [o.id, `nº ${o.number} · ${o.customer}${o.model ? ' · ' + o.model : ''}${o.plate ? ' · ' + o.plate : ''} · ${o.status_label}${o.why && o.why.length ? ' · achada por ' + o.why.join(' e ') : ''}`]), O[0].id)}</select></label>
      <label class="field" style="margin-top:10px"><span>Anotação</span><textarea class="textarea" id="aoT" maxlength="2000" rows="4">${esc(text)}</textarea></label>
      ${items.length ? `<p class="os-sec">Também incluir no pedido</p><div class="list">${items.map((x, i) => `<div><label class="check t1" style="white-space:normal"><input type="checkbox" data-ai="${i}" ${x.found || x.price_said ? 'checked' : ''}> ${badge(x.kind === 'service' ? 'Serviço' : 'Peça', x.kind === 'service' ? 'accent' : 'neutral')} ${esc(x.description)} <span class="hint">· ${fq(x.qty_m)} × ${x.price_cents === null || x.price_cents === undefined ? 'sem preço' : brl(x.price_cents)}${x.found ? '' : ' · fora do cadastro'}</span></label></div>`).join('')}</div>
        <p class="hint" style="margin:6px 0 0">O que ficar desmarcado fica só na anotação, para quem monta o pedido escolher a peça certa.</p>` : ''}`,
    actions: `<button class="btn secondary" data-new>Abrir nova OS</button><button class="btn primary" data-ok>${icon('check')}Salvar anotação</button>` });
  $('[data-new]', m.el).onclick = () => { m.close(); fresh(); };
  $('[data-ok]', m.el).onclick = async e => {
    const btn = e.currentTarget, t = $('#aoT', m.el).value.trim(), id = $('#aoS', m.el).value; if (!t) return toast('Escreva a anotação', { tone: 'error' });
    const sel = items.filter((x, i) => { const c = $(`[data-ai="${i}"]`, m.el); return c && c.checked; })
      .map(x => ({ kind: x.kind, service_id: x.service_id || null, product_id: x.product_id || null, description: x.description, qty_m: x.qty_m, price_cents: x.price_cents || 0 }));
    busy(btn, true);
    try { const res = await post(`/operations/orders/${id}/voice-note`, { text: t, items: sel }); toast(`Anotado na OS nº ${res.number}`); m.close(); changed(); onSaved && onSaved(); openOrder(app, id, onSaved); }
    catch (x) { toastError(x); } finally { if (btn.isConnected) busy(btn, false); }
  };
}

/* ---------- detalhe da OS ---------- */
export async function openOrder(app, id, onChange, then) {
  let S; try { S = await setup(true); } catch (e) { return toastError(e); }
  const d = drawer({ title: 'Ordem de serviço', body: skeleton(6) });
  let otab = 'pedido', ptab = 'service';
  const body = $('.drawer-b', d.el), title = $('.drawer-h h2', d.el);
  const refresh = () => { changed(); onChange && onChange(); return load(); };
  const act = async (fn, okMsg, btn) => { if (btn) busy(btn, true); try { const r = await fn(); if (okMsg) toast(okMsg); await refresh(); return r; } catch (x) { toastError(x); } finally { if (btn && btn.isConnected) busy(btn, false); } };
  async function load() {
    let o; try { o = await get('/operations/orders/' + id); } catch (e) { body.innerHTML = errorBox(e, false); return; }
    title.textContent = `OS nº ${o.number} · ${o.title}`;
    const editable = ['quote', 'awaiting', 'approved', 'rejected', 'in_progress'].includes(o.status), open = editable || o.status === 'done', M = S.can.manage, T = o.totals, IT = M || S.can.parts;
    const actions = [];
    if (M && ['quote', 'rejected', 'awaiting'].includes(o.status)) actions.push(`<button class="btn primary sm" data-a="send">${icon('link')}${o.status === 'awaiting' ? 'Gerar novo link' : 'Enviar para aprovação'}</button>`, `<button class="btn secondary sm" data-a="approve">${icon('check-square')}Registrar aprovação</button>`);
    if (M && o.status === 'approved') actions.push(`<button class="btn primary sm" data-a="in_progress">${icon('wrench')}Iniciar serviço</button>`);
    if (M && ['approved', 'in_progress'].includes(o.status)) actions.push(`<button class="btn ${o.status === 'in_progress' ? 'primary' : 'secondary'} sm" data-a="done">${icon('badge-check')}Concluir</button>`);
    if (S.can.close && o.status === 'done') actions.push(`<button class="btn primary sm" data-a="delivered">${icon('handshake')}Entregar ao cliente</button>`);
    if (S.can.close && open) actions.push(`<button class="btn secondary sm" data-a="cancel">${icon('archive')}Cancelar OS</button>`);
    if (M && ['rejected', 'canceled'].includes(o.status)) actions.push(`<button class="btn secondary sm" data-a="reopen">${icon('rotate-ccw')}Reabrir como orçamento</button>`);
    if (S.can.close && ['delivered', 'canceled'].includes(o.status) && !o.archived_at) actions.push(`<button class="btn secondary sm" data-a="archive">${icon('archive')}Arquivar</button>`);
    actions.push(`<button class="btn secondary sm" data-a="print">${icon('file-text')}Imprimir</button>`);
    // BOUT Fiscal: NFS-e da OS concluída ou entregue (abre a emissão já com esta OS)
    if (app && app.moduleActive && app.moduleActive('fiscal') && app.can('fiscal.emit') && ['done', 'delivered'].includes(o.status)) actions.push(`<a class="btn secondary sm" data-close href="#/fiscal?emitir=os:${o.id}:nfse">${icon('receipt')}Emitir NFS-e</a>`);
    const exec = M && ['approved', 'in_progress'].includes(o.status), team = new Map(S.team.map(u => [u.id, u.name]));
    const apTag = i => (o.no_approval ? '' : i.approval === 'approved' ? ' ' + badge('Autorizado', 'success') : i.approval === 'declined' ? ' ' + badge('Não autorizado', 'muted') : '');
    const exTag = i => (i.executed_at ? `<div class="hint">Executado${i.technician_id && team.get(i.technician_id) ? ' por ' + esc(team.get(i.technician_id)) : ''}${i.hours_m ? ` · ${(i.hours_m / 1000).toLocaleString('pt-BR')} h` : ''} · ${fmtDateTime(i.executed_at)}</div>` : '');
    const itemRows = o.items.filter(i => i.kind === ptab).map(i => `<tr><td>${badge(i.kind === 'service' ? 'Serviço' : 'Produto', i.kind === 'service' ? 'accent' : 'neutral')} ${esc(i.description)}${apTag(i)}${i.product_id ? `<div class="hint">${esc([i.sku, i.location ? 'prateleira ' + i.location : ''].filter(Boolean).join(' · '))}${!o.stock_applied_at && editable ? ` · ${fq(i.available_m)} em estoque` : ''}</div>${!o.stock_applied_at && editable && i.available_m < i.qty_m ? badge(i.available_m > 0 ? 'Estoque menor que a quantidade' : 'Sem estoque', 'warning') : ''}` : ''}${exTag(i)}
        ${exec && i.approval === 'approved' ? `<div class="row" style="margin-top:6px;gap:6px;flex-wrap:wrap;align-items:center">${taskControls(i)}</div>` : ''}</td><td class="r num">${fq(i.qty_m)}</td><td class="r num">${brl(i.price_cents)}</td><td class="r num">${brl(Math.round(i.qty_m * i.price_cents / 1000))}</td>
      ${IT && editable ? `<td class="r" style="white-space:nowrap"><button class="icon-btn" data-ei="${i.id}" aria-label="Alterar">${icon('edit')}</button><button class="icon-btn" data-ri="${i.id}" aria-label="Retirar">${icon('trash')}</button></td>` : ''}</tr>`).join('');
    let insp = null; if (o.vehicle_id) { try { insp = await get(`/workshop/orders/${id}/inspection`); } catch (_) { insp = null; } }
    const V = o.vehicle;
    const C = o.cash, ent = o.attachments.filter(a => a.stage === 'entry'), oth = o.attachments.filter(a => a.stage !== 'entry'), dis = M && open ? '' : 'disabled';
    const payTag = C.total_cents ? (C.balance_cents <= 0 ? badge('Pago', 'success') : C.paid_cents ? badge(`Falta ${brl(C.balance_cents)}`, 'warning') : badge(`A receber ${brl(C.balance_cents)}`, 'neutral')) : '';
    const OT = [['pedido', 'file-text', 'Pedido'], ...(S.profile === 'oficina' ? [['patio', 'layers', 'Pátio e tempo']] : []), ['veiculo', 'user', V || S.profile === 'oficina' ? 'Cliente e veículo' : 'Cliente e dados'], ['fotos', 'camera', `Fotos${o.attachments.length ? ` (${o.attachments.length})` : ''}`],
      ['pagamento', 'wallet', 'Pagamento'], ['checklist', 'check-square', `Checklist${o.checklist.length ? ` (${o.checklist.filter(k => k.done_at).length}/${o.checklist.length})` : ''}`], ['historico', 'clock', 'Histórico']];
    body.innerHTML = `<div class="stack">
      <div class="row" style="flex-wrap:wrap;gap:8px;align-items:center">${stBadge(o)}${payTag}<span class="hint">${esc(o.customer.name || '')}${o.customer.phone ? ' · ' + esc(o.customer.phone) : ''}</span></div>
      ${V ? `<div class="row" style="flex-wrap:wrap;gap:8px;align-items:center">${badge(V.plate, 'accent')}<span class="hint">${esc([V.model, V.year, V.color].filter(Boolean).join(' · '))}${o.km !== null && o.km !== undefined ? ` · ${o.km.toLocaleString('pt-BR')} km na entrada` : ''}</span></div>` : ''}
      ${o.status === 'awaiting' ? `<div class="callout">${icon('info')}<div>Orçamento enviado em ${fmtDateTime(o.approval_sent_at)}. O cliente responde pelo link; se aprovar por telefone, use "Registrar aprovação".</div></div>` : ''}
      ${o.note_pending_at ? `<div class="callout">${icon('alert-triangle')}<div style="flex:1"><b>Anotação do mecânico para montar o pedido</b><div style="white-space:pre-wrap;margin:4px 0 8px">${esc(lastNote(o.reported))}</div>${IT || S.can.close ? `<button class="btn primary sm" id="oNd">${icon('check')}Pedido montado</button>` : ''}</div></div>` : ''}
      ${o.no_approval ? `<div class="callout">${icon('wrench')}<div>Aberta direto em execução, sem aprovação do cliente. O que entra no pedido já vale.</div></div>` : ''}
      ${o.approved_at && !o.no_approval ? `<div class="callout">${icon('badge-check')}<div>Aprovado em ${fmtDateTime(o.approved_at)} ${o.approved_via === 'link' ? `pelo cliente no link (${esc(o.approved_name)})` : `pela equipe (${esc(o.approved_name)})`} · ${brl(o.approved_total_cents)}</div></div>` : ''}
      ${o.status === 'rejected' ? `<div class="callout">${icon('alert-triangle')}<div>Recusado pelo cliente${o.reject_reason ? ': ' + esc(o.reject_reason) : ''}. Ajuste o orçamento e envie de novo.</div></div>` : ''}
      ${o.status === 'canceled' ? `<div class="callout">${icon('alert-triangle')}<div>Cancelada: ${esc(o.cancel_reason || '')}${C.paid_cents ? ` · há ${brl(C.paid_cents)} recebidos: se devolver ao cliente, estorne na aba Pagamento.` : ''}</div></div>` : ''}
      <div class="chips">${actions.join('')}</div>
      <div class="seg os-tabs" role="tablist">${OT.map(([k, ic, l]) => `<button type="button" role="tab" data-ot="${k}" class="${otab === k ? 'on' : ''}" aria-selected="${otab === k}">${icon(ic)}${l}</button>`).join('')}</div>
      <div class="stack" data-op="pedido" ${otab === 'pedido' ? '' : 'hidden'}>
      <section class="card"><div class="card-h"><h3>Pedido</h3><span class="hint">serviços e peças</span></div>
        <div class="seg os-tabs" role="tablist" style="margin-bottom:12px">${ktabs(ptab, o.items)}</div>
        ${itemRows ? `<div class="table-wrap"><table class="t"><thead><tr><th>Item</th><th class="r">Qtd.</th><th class="r">Unitário</th><th class="r">Total</th>${IT && editable ? '<th></th>' : ''}</tr></thead><tbody>${itemRows}</tbody></table></div>` : `<p class="hint">${ptab === 'service' ? 'Nenhum serviço ainda.' : 'Nenhuma peça ainda.'}${IT && editable ? ` Busque abaixo ${ptab === 'service' ? 'o serviço: o preço vem do cadastro de serviços.' : 'a peça pelo nome, código ou equivalente: o preço vem do estoque.'}` : ''}</p>`}
        ${IT && editable ? `<div id="oPk" style="margin-top:12px"></div>${!o.no_approval && ['approved', 'in_progress', 'awaiting'].includes(o.status) ? '<p class="hint" style="margin:6px 0 0">Mudar o pedido pede nova aprovação do cliente.</p>' : ''}` : ''}
        <div class="list" style="margin-top:12px">
          <div><span class="t1">Serviços</span><b class="num">${brl(T.services_cents)}</b></div><div><span class="t1">Peças e produtos</span><b class="num">${brl(T.products_cents)}</b></div>
          ${T.discount_cents ? `<div><span class="t1">Desconto</span><b class="num">− ${brl(T.discount_cents)}</b></div>` : ''}
          <div><span class="t1"><b>Total orçado</b></span><b class="num" style="font-size:17px">${brl(T.total_cents)}</b></div>
          ${!o.no_approval && T.approved_cents !== null && T.approved_cents !== undefined ? `<div><span class="t1"><b>Autorizado pelo cliente</b>${T.declined_cents ? ` <span class="hint">· ${brl(T.declined_cents)} não autorizado</span>` : ''}</span><b class="num" style="font-size:17px">${brl(T.approved_cents)}</b></div>` : ''}
          <div><span class="t1 hint">Custo (itens + custos internos)</span><span class="num hint">${brl(T.cost_cents)}</span></div>
          <div><span class="t1 hint">Margem</span><span class="num ${T.margin_cents < 0 ? 'dn' : 'up'}">${brl(T.margin_cents)}</span></div>
        </div></section>
      <section class="card"><div class="card-h"><h3>Custos internos</h3></div><p class="hint">Terceiros, deslocamento, peças compradas fora do estoque. O cliente não vê.</p>
        <div class="list">${o.costs.map(c => `<div><span class="t1">${esc(c.description)} <span class="hint">· ${esc(c.user || '')} · ${fmtDateFull(c.created_at)}</span></span><b class="num">${brl(c.amount_cents)}</b>${M && open ? `<button class="icon-btn" data-cr="${c.id}" aria-label="Retirar">${icon('trash')}</button>` : ''}</div>`).join('') || '<p class="hint">Nenhum custo lançado.</p>'}</div>
        ${M && open ? `<div class="toolbar" style="margin-top:10px"><input class="input" id="cD" maxlength="200" placeholder="Descrição"><input class="input num" id="cV" inputmode="decimal" placeholder="R$ 0,00" style="max-width:140px"><button class="btn secondary sm" id="cAdd">${icon('plus')}Lançar</button></div>` : ''}</section>
      </div>
      <div class="stack" data-op="veiculo" ${otab === 'veiculo' ? '' : 'hidden'}>
      <section class="card"><div class="card-h"><h3>Veículo</h3></div>
        <form id="oV" class="form-grid" novalidate>
          <label class="field"><span>Placa</span><input class="input" name="plate" maxlength="8" placeholder="ABC1D23" autocapitalize="characters" style="text-transform:uppercase" value="${esc(V ? V.plate : '')}" ${dis}></label>
          <label class="field"><span>Quilometragem</span><input class="input num" name="km" inputmode="numeric" value="${o.km !== null && o.km !== undefined ? esc(o.km.toLocaleString('pt-BR')) : ''}" ${dis}></label>
          <label class="field"><span>Veículo</span><input class="input" name="model" maxlength="120" placeholder="Ex.: Gol 1.0" value="${esc(V ? V.model || '' : '')}" ${dis}></label>
          <label class="field"><span>Ano</span><input class="input num" name="year" inputmode="numeric" maxlength="4" value="${esc(V ? V.year || '' : '')}" ${dis}></label>
          <label class="field"><span>Cor</span><input class="input" name="color" maxlength="40" value="${esc(V ? V.color || '' : '')}" ${dis}></label>
          ${M && open ? `<div class="full"><button type="button" class="btn secondary sm" id="oVs">${V ? 'Salvar veículo' : 'Vincular veículo'}</button></div>` : ''}
        </form>${!V ? '<p class="hint" style="margin:8px 0 0">Sem veículo nesta OS. Se for um carro ou moto, informe a placa: o histórico fica no veículo.</p>' : ''}</section>
      <section class="card"><div class="card-h"><h3>Cliente e dados</h3></div>
        <form id="oD" class="form-grid" novalidate>
          <label class="field full"><span>Cliente</span><input class="input" name="customer_name" list="osCl" value="${esc(o.customer.name)}" autocomplete="off" ${dis}><datalist id="osCl"></datalist><input type="hidden" name="customer_id" value="${esc(o.customer_id)}"></label>
          <label class="field full"><span>Título</span><input class="input" name="title" maxlength="160" value="${esc(o.title)}" ${dis}></label>
          <label class="field full"><span>Equipamento, veículo ou local</span><input class="input" name="equipment" maxlength="200" value="${esc(o.equipment)}" ${dis}></label>
          <label class="field full"><span>Problema relatado</span><textarea class="textarea" name="reported" maxlength="4000" ${dis}>${esc(o.reported)}</textarea></label>
          <label class="field full"><span>Diagnóstico / serviço realizado</span><textarea class="textarea" name="diagnosis" maxlength="4000" ${dis}>${esc(o.diagnosis)}</textarea></label>
          <label class="field"><span>Responsável</span><select class="select" name="assigned_to" ${dis}>${opts([['', '—'], ...S.team.map(u => [u.id, u.name])], o.assigned_to)}</select></label>
          <label class="field"><span>Prazo</span><input class="input" type="date" name="due_date" value="${esc(o.due_date)}" ${dis}></label>
          <label class="field"><span>Validade do orçamento</span><input class="input" type="date" name="quote_valid_until" value="${esc(o.quote_valid_until)}" ${dis}></label>
          <label class="field"><span>Desconto (R$)</span><input class="input num" name="discount" inputmode="decimal" value="${esc(moneyVal(o.discount_cents))}" ${M && editable ? '' : 'disabled'}></label>
          <label class="field full"><span>Observações internas (o cliente não vê)</span><textarea class="textarea" name="internal_notes" maxlength="4000" ${dis}>${esc(o.internal_notes)}</textarea></label>
          ${M && open ? `<div class="full"><button type="button" class="btn secondary sm" id="oSave">Salvar dados</button></div>` : ''}
        </form></section>
      </div>
      <div class="stack" data-op="fotos" ${otab === 'fotos' ? '' : 'hidden'}>
      <section class="card"><div class="card-h"><h3>Fotos de entrada</h3><span class="hint">como chegou</span></div>
        ${ent.length ? `<div class="os-ph">${ent.map(a => `<figure><button type="button" class="os-th" data-at="${a.id}" data-th="${a.mime.startsWith('image/') ? a.id : ''}" aria-label="Abrir ${esc(a.name)}">${a.mime.startsWith('image/') ? '' : icon('file-text')}</button><figcaption class="hint">${fmtDateTime(a.created_at)}${a.user ? ' · ' + esc(a.user) : ''}${M ? ` <button type="button" class="icon-btn" data-ata="${a.id}" aria-label="Retirar foto">${icon('trash')}</button>` : ''}</figcaption></figure>`).join('')}</div>`
          : '<p class="hint">Nenhuma foto de entrada. Fotografe quando chegar: amassados, riscos, painel com a km. Se o cliente reclamar depois, está tudo aqui com data e hora.</p>'}
        ${M ? `<div class="toolbar" style="margin-top:10px"><label class="btn primary sm os-file">${icon('camera')}Tirar foto<input type="file" accept="image/*" capture="environment" multiple data-eph></label><label class="btn secondary sm os-file">${icon('upload')}Escolher fotos<input type="file" accept="image/*" multiple data-eph></label></div>` : ''}</section>
      ${insp ? inspectionHtml(insp, M && open) : ''}
      <section class="card"><div class="card-h"><h3>Outros anexos</h3></div>
        <div class="list">${oth.map(a => `<div><span class="t1">${icon('file-text')} ${esc(a.name)} <span class="hint">· ${Math.ceil(a.size / 1024)} KB${a.is_public ? ' · visível no link do cliente' : ''}</span></span><button class="btn secondary sm" data-at="${a.id}">Abrir</button>${M ? `<button class="icon-btn" data-ata="${a.id}" aria-label="Retirar">${icon('trash')}</button>` : ''}</div>`).join('') || '<p class="hint">Nenhum anexo.</p>'}</div>
        ${M ? `<div class="toolbar" style="margin-top:10px"><input type="file" id="atF" accept="image/*,application/pdf,.doc,.docx,.xls,.xlsx,.txt" multiple><label class="check"><input type="checkbox" id="atP"> Mostrar fotos no link do cliente</label></div><p class="hint">Até 3 MB por arquivo. Fotos grandes são reduzidas automaticamente.</p>` : ''}</section>
      </div>
      <div class="stack" data-op="pagamento" ${otab === 'pagamento' ? '' : 'hidden'}>
      <section class="card"><div class="card-h"><h3>Pagamento</h3>${payTag}</div>
        <div class="list" style="margin-bottom:12px">${[[!o.no_approval && T.approved_cents !== null && T.approved_cents !== undefined ? 'Total autorizado' : 'Total', C.total_cents], ['Recebido', C.paid_cents], [C.balance_cents < 0 ? 'Recebido a mais' : 'Falta receber', Math.abs(C.balance_cents)]].map(([l, v], i) => `<div><span class="t1">${i === 2 ? `<b>${l}</b>` : l}</span><b class="num ${i === 2 && C.balance_cents > 0 ? 'dn' : ''}" style="${i === 2 ? 'font-size:17px' : ''}">${brl(v)}</b></div>`).join('')}</div>
        <div class="list">${o.payments.map(p => `<div><span class="t1" style="white-space:normal">${p.archived_at ? `<s>${esc(p.method_label)}</s> ${badge('Estornado', 'muted')}` : esc(p.method_label)} <span class="hint">· ${fmtDateFull(p.paid_date)}${p.account ? ' · ' + esc(p.account) : ''}${p.user ? ' · ' + esc(p.user) : ''}${p.note ? ' · ' + esc(p.note) : ''}${p.archived_at ? ' · ' + esc(p.archive_reason || '') : ''}</span></span><b class="num">${p.archived_at ? `<s>${brl(p.amount_cents)}</s>` : brl(p.amount_cents)}</b>${S.can.close && !p.archived_at ? `<button class="btn secondary sm" data-pz="${p.id}">Estornar</button>` : ''}</div>`).join('') || '<p class="hint">Nenhum pagamento registrado.</p>'}</div>
        ${S.can.close && o.status !== 'canceled' && C.balance_cents > 0 ? `<form id="pF" class="form-grid" novalidate style="margin-top:14px">
          <label class="field"><span>Valor recebido (R$)</span><input class="input num" name="amount" inputmode="decimal" value="${moneyVal(C.balance_cents)}"></label>
          <label class="field"><span>Forma de pagamento</span><select class="select" name="method">${opts(Object.entries(S.methods || {}), 'pix')}</select></label>
          ${S.accounts.length ? `<label class="field"><span>Entra na conta</span><select class="select" name="account_id">${opts(S.accounts.map(a => [a.id, a.name]), '')}</select></label>` : ''}
          <label class="field"><span>Data</span><input class="input" type="date" name="paid_date" value="${localToday()}" max="${localToday()}"></label>
          <label class="field full"><span>Observação</span><input class="input" name="note" maxlength="200" placeholder="Ex.: sinal, 1ª parcela"></label>
          <div class="full"><button type="button" class="btn primary sm" id="pAdd">${icon('wallet')}Registrar recebimento</button></div></form>` : ''}
        ${!S.can.close ? '<p class="hint" style="margin:10px 0 0">Quem cuida do caixa registra os recebimentos.</p>' : S.can.finance ? '<p class="hint" style="margin:10px 0 0">Cada recebimento entra no Financeiro como recebido, na conta escolhida (padrão: Caixa).</p>' : '<p class="hint" style="margin:10px 0 0">Os recebimentos ficam no Caixa das OS. Com o BOUT Finance ligado, também entram no financeiro.</p>'}
        ${o.fin_entry ? `<div class="list" style="margin-top:10px"><div><span class="t1">Financeiro · ${o.fin_entry.paid_date ? 'recebido em ' + fmtDateFull(o.fin_entry.paid_date) : 'vence ' + fmtDateFull(o.fin_entry.due_date)}</span>${badge(o.fin_entry.canceled_at ? 'Cancelada' : o.fin_entry.paid_date ? 'Recebida' : 'Em aberto', o.fin_entry.paid_date ? 'success' : 'warning')}<b class="num">${brl(o.fin_entry.amount_cents)}</b></div></div>` : ''}
      </section></div>
      <div class="stack" data-op="checklist" ${otab === 'checklist' ? '' : 'hidden'}>
      <section class="card"><div class="card-h"><h3>Checklist</h3></div>
        <div class="list">${o.checklist.map(k => `<div><label class="check t1"><input type="checkbox" data-ck="${k.id}" ${k.done_at ? 'checked' : ''} ${dis}> ${esc(k.text)}</label>${k.done_at ? `<span class="hint">${esc(k.done_by_name || '')} · ${fmtDateTime(k.done_at)}</span>` : ''}${M && open ? `<button class="icon-btn" data-cka="${k.id}" aria-label="Retirar">${icon('trash')}</button>` : ''}</div>`).join('') || '<p class="hint">Sem itens.</p>'}</div>
        ${M && open ? `<div class="toolbar" style="margin-top:10px"><input class="input" id="ckT" maxlength="200" placeholder="Novo item do checklist"><button class="btn secondary sm" id="ckAdd">${icon('plus')}Incluir</button></div>` : ''}</section>
      </div>
      <div class="stack" data-op="patio" ${otab === 'patio' ? '' : 'hidden'}><div class="stack" id="oYd"></div></div>
      <div class="stack" data-op="historico" ${otab === 'historico' ? '' : 'hidden'}>
      <section class="card"><div class="card-h"><h3>Histórico</h3></div>
        ${M ? `<div class="toolbar" style="margin-bottom:10px"><input class="input" id="nT" maxlength="1000" placeholder="Escreva uma anotação"><button class="btn secondary sm" id="nAdd">Anotar</button></div>` : ''}
        <div class="list">${o.events.map(e => `<div><span class="t1" style="white-space:normal">${esc(e.text)}</span><span class="hint">${esc(e.user || 'Cliente/sistema')} · ${fmtDateTime(e.created_at)}</span></div>`).join('')}</div></section>
      </div>
    </div>`;
    const nd = $('#oNd', body); if (nd) nd.onclick = () => act(() => post(base + '/note-done', {}), 'Pedido marcado como montado', nd);
    $$('[data-ot]', body).forEach(b => b.onclick = () => { otab = b.dataset.ot; $$('[data-ot]', body).forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-selected', x === b); }); $$('[data-op]', body).forEach(p => { p.hidden = p.dataset.op !== otab; }); if (otab === 'patio') orderYard($('#oYd', body), id, S, () => { changed(); onChange && onChange(); }); });
    if (otab === 'patio' && $('#oYd', body)) orderYard($('#oYd', body), id, S, () => { changed(); onChange && onChange(); });
    // miniaturas das fotos de entrada
    $$('[data-th]', body).forEach(async el => { if (!el.dataset.th) return; try { const a = await get(`/operations/orders/${id}/attachments/${el.dataset.th}`); if (el.isConnected) el.innerHTML = `<img src="data:${a.mime};base64,${a.data}" alt="${esc(a.name)}">`; } catch (_) {} });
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
    // aberta pelo ⋮ da lista: já dispara a ação escolhida (mesmas regras e janelas da OS)
    if (then) { const tb = $(`[data-a="${then}"]`, body); then = null; if (tb) tb.click(); }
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
      const C = o.cash, rest = C.balance_cents, canFin = S.can.finance && !o.fin_entry_id;
      const m = modal({ title: 'Entregar ao cliente', body: `<form id="dF" class="form-grid" novalidate>
        <p class="full" style="margin:0">Total ${brl(C.total_cents)} · Recebido ${brl(C.paid_cents)} · <b>${rest > 0 ? 'Falta ' + brl(rest) : 'Tudo pago'}</b></p>
        ${rest > 0 && S.can.close ? `<label class="check full"><input type="radio" name="how" value="pay" checked> Receber ${brl(rest)} agora</label>
          <label class="field" data-w="pay"><span>Forma de pagamento</span><select class="select" name="method">${opts(Object.entries(S.methods || {}), 'pix')}</select></label>
          ${S.accounts.length ? `<label class="field" data-w="pay"><span>Entra na conta</span><select class="select" name="account_id">${opts(S.accounts.map(a => [a.id, a.name]), '')}</select></label>` : ''}
          <label class="check full"><input type="radio" name="how" value="later"> Fica a receber</label>
          ${canFin ? `<label class="field" data-w="later" hidden><span>Vencimento</span><input class="input" type="date" name="due_date" value="${localToday()}"></label><p class="hint full" data-w="later" hidden style="margin:0">Lança ${brl(rest)} em Contas a receber no Financeiro.</p>`
            : `<p class="hint full" data-w="later" hidden style="margin:0">Fica no Caixa das OS como "a receber".</p>`}` : ''}
        </form>`, actions: `<button class="btn secondary" data-close>Voltar</button><button class="btn primary" data-ok>Confirmar entrega</button>` });
      const f = $('#dF', m.el);
      $$('[name="how"]', m.el).forEach(r => r.onchange = () => $$('[data-w]', m.el).forEach(x => { x.hidden = x.dataset.w !== f.how.value; }));
      $('[data-ok]', m.el).onclick = async e => {
        const b = { status: 'delivered' };
        if (f.how && f.how.value === 'pay') b.pay = { method: f.method.value, account_id: f.account_id ? f.account_id.value : null };
        else if (f.how && canFin) Object.assign(b, { charge: true, due_date: f.due_date.value || null });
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
    $$('[data-kt]', body).forEach(b => b.onclick = () => { ptab = b.dataset.kt; load(); });
    const pk = $('#oPk', body);
    if (pk) catalogPicker(pk, { kind: ptab,
      onPick: x => act(() => post(base + '/items', { kind: x.kind, service_id: x.service_id || null, product_id: x.product_id || null }), `${x.description} incluído`),
      onFree: async q => { const it = await freeItem(S, q, ptab); if (it) { ptab = it.kind; act(() => post(base + '/items', it), 'Item incluído'); } },
    });
    // veículo da OS
    const vs = $('#oVs', body);
    if (vs) vs.onclick = () => {
      const fv = $('#oV', body); if (!fv.plate.value.trim()) return toast('Informe a placa', { tone: 'error' });
      const b = { plate: fv.plate.value, model: fv.model.value, year: fv.year.value || null, color: fv.color.value, km: fv.km.value };
      const go = async force => { busy(vs, true); try { await put(base + '/vehicle', { ...b, force }); toast('Veículo salvo'); await refresh(); }
        catch (x) { if (x.data && x.data.km_lower && !force && await confirmDialog({ title: 'Quilometragem menor', message: x.message, confirm: 'Salvar assim mesmo' })) return go(true); toastError(x); } finally { if (vs.isConnected) busy(vs, false); } };
      go(false);
    };
    // recebimento e estorno
    const pa = $('#pAdd', body);
    if (pa) pa.onclick = () => {
      const fp = $('#pF', body), v = parseMoney(fp.amount.value); if (!v || Number.isNaN(v)) return toast('Informe o valor recebido', { tone: 'error' });
      act(() => post(base + '/payments', { amount_cents: v, method: fp.method.value, account_id: fp.account_id ? fp.account_id.value : null, paid_date: fp.paid_date.value || null, note: fp.note.value }), `Recebimento de ${brl(v)} registrado`, pa);
    };
    $$('[data-pz]', body).forEach(b => b.onclick = async () => { const reason = await ask('Estornar pagamento', 'Motivo do estorno', { area: true }); if (reason) act(() => post(`${base}/payments/${b.dataset.pz}/archive`, { reason }), 'Pagamento estornado'); });
    // fotos de entrada
    $$('[data-eph]', body).forEach(inp => inp.onchange = async () => {
      let n = 0; for (const file of inp.files) { try { const { data, mime } = await readFile(file); await post(base + '/attachments', { name: (file.name || 'foto.jpg').slice(0, 160), mime, data, stage: 'entry' }); n++; } catch (x) { toastError(x); } }
      if (n) toast(`${n} foto${n > 1 ? 's' : ''} de entrada salva${n > 1 ? 's' : ''}`); otab = 'fotos'; refresh();
    });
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
    bindTaskControls(body, id, () => refresh());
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
  const T = o.totals, V = o.vehicle;
  printSheet({ title: `Ordem de serviço nº ${o.number}`, sub: [esc(o.status_label), `Aberta em ${fmtDateFull(o.created_at)}${o.due_date ? ' · prazo ' + fmtDateFull(o.due_date) : ''}`],
    customer: custBox(o.customer, 'Cliente', [V ? `Veículo: ${[V.plate, V.model, V.year, V.color].filter(Boolean).join(' · ')}${o.km !== null && o.km !== undefined ? ` · ${o.km.toLocaleString('pt-BR')} km` : ''}` : '']),
    body: `<p><b>Serviço:</b> ${esc(o.title)}${o.equipment ? '<br><b>Equipamento:</b> ' + esc(o.equipment) : ''}</p>
    ${o.reported ? `<p><b>Problema relatado:</b> ${esc(o.reported)}</p>` : ''}${o.diagnosis ? `<p><b>Diagnóstico / serviço realizado:</b> ${esc(o.diagnosis)}</p>` : ''}
    <table><thead><tr><th>Item</th><th class="r">Qtd.</th><th class="r">Unitário</th><th class="r">Total</th></tr></thead><tbody>${o.items.map(i => `<tr><td>${esc(i.description)}</td><td class="r">${fq(i.qty_m)}</td><td class="r">${brl(i.price_cents)}</td><td class="r">${brl(Math.round(i.qty_m * i.price_cents / 1000))}</td></tr>`).join('')}</tbody></table>
    ${T.discount_cents ? `<p class="r">Desconto: − ${brl(T.discount_cents)}</p>` : ''}<p class="r"><b>Total: ${brl(T.total_cents)}</b></p>
    ${o.checklist.length ? `<p><b>Checklist:</b> ${o.checklist.map(k => `${k.done_at ? '☑' : '☐'} ${esc(k.text)}`).join(' · ')}</p>` : ''}
    <p class="m">Documento sem valor fiscal.</p><div class="sig"><div>Empresa</div><div>Cliente</div></div>` });
}

/* ---------- página ---------- */
export default async function render({ root, query, app, route }) {
  let S; try { S = await setup(true); } catch (e) { root.innerHTML = errorBox(e, false); return; }
  const FILTERS = [['open', 'Em aberto'], ['notes', 'Para montar pedido'], ['awaiting', 'Aguardando aprovação'], ['in_progress', 'Em execução'], ['late', 'Atrasadas'], ['done', 'Concluídas'], ['delivered', 'Entregues'], ['canceled', 'Canceladas'], ['all', 'Todas']];
  const W = S.profile === 'oficina', aba = query.get('aba');
  const TABS = [...(W ? [['hoje', 'calendar', 'Hoje'], ['patio', 'layers', 'Pátio'], ['orcamentos', 'file-text', 'Orçamentos'], ...(S.can.manage ? [['entrada', 'plus', 'Entrada de veículo']] : [])] : []), ['ordens', 'wrench', 'Ordens de serviço'], ['servicos', 'file-text', 'Serviços e preços'], ...(S.can.manage || S.can.close ? [['vendas', 'users', S.can.close ? 'Vendas por mecânico' : 'Minhas vendas']] : []), ...(S.can.close ? [['caixa', 'wallet', 'Caixa'], ['relatorio', 'bar-chart', 'Relatório']] : [])];
  const st = { tab: TABS.some(t => t[0] === aba) ? aba : W && !query.get('status') ? 'hoje' : 'ordens', status: FILTERS.some(f => f[0] === query.get('status')) ? query.get('status') : 'open', q: '', mine: false, page: 1 };
  root.innerHTML = `<div class="ph"><div><h2>${esc(app.label(route))}</h2><p>${W ? 'Entrada do veículo, pedido com serviços e peças, fotos, aprovação, execução, pagamento e entrega.' : 'Pedido com serviços e produtos, aprovação do cliente, execução, pagamento e entrega com histórico completo.'}</p></div>
    <div class="actions">${S.can.manage ? `<button class="btn secondary" id="vO">${icon('mic')}Falar pedido</button><button class="btn ${W ? 'secondary' : 'primary'}" id="nO">${icon('plus')}${W ? 'Entrada de veículo' : 'Nova OS'}</button>${W ? `<button class="btn primary" id="nB">${icon('file-text')}Novo orçamento</button>` : ''}` : ''}</div></div>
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
    $('#osK', root).hidden = ['hoje', 'patio', 'orcamentos', 'entrada', 'servicos', 'caixa', 'vendas'].includes(st.tab);
    history.replaceState(null, '', `#/${route.path}?${st.tab === 'ordens' ? 'status=' + st.status : 'aba=' + st.tab}`);
    const openY = (oid, cb) => openOrder(app, oid, () => { reload(); cb && cb(); });
    try { if (st.tab === 'patio') { if (LV) { LV.destroy(); LV = null; } await yardPanel(box, { S, openOrder: openY }); } else if (st.tab === 'orcamentos') { if (LV) { LV.destroy(); LV = null; } await budgetsPanel(box, app, id => openOrder(app, id, reload), S.can.manage); } else if (st.tab === 'relatorio') await report(); else if (st.tab === 'hoje') await todayPanel(); else if (st.tab === 'entrada') await entry(); else if (st.tab === 'servicos') await services(); else if (st.tab === 'caixa') await cashPanel(); else if (st.tab === 'vendas') await salesPanel(); else await orders(); }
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
  const LAUNCH = ['approved', 'in_progress', 'done', 'delivered'];
  // ⋮ Lançar contas: o que falta receber da OS vai direto para Contas a receber
  async function launchFinance(o) {
    let d; try { d = await get('/operations/orders/' + o.id); } catch (x) { return toastError(x); }
    const C = d.cash; if (C.balance_cents <= 0) return toast(C.total_cents ? 'Esta OS já está paga' : 'A OS está sem valor para cobrar', { tone: 'error' });
    const m = modal({ title: `Lançar contas · OS nº ${d.number}`, size: 'sm', body: `<form id="lfF" class="form-grid" novalidate>
        <p class="full" style="margin:0">Total ${brl(C.total_cents)}${C.paid_cents ? ` · recebido ${brl(C.paid_cents)}` : ''} · <b>vai para Contas a receber: ${brl(C.balance_cents)}</b></p>
        <label class="field"><span>Vencimento</span><input class="input" type="date" name="due_date" value="${localToday()}"></label>
        <label class="field"><span>Forma de pagamento</span><select class="select" name="payment_method">${opts([['', '—'], ['pix', 'Pix'], ['boleto', 'Boleto'], ['cash', 'Dinheiro'], ['credit_card', 'Cartão de crédito'], ['debit_card', 'Cartão de débito'], ['transfer', 'Transferência'], ['check', 'Cheque'], ['other', 'Outro']], '')}</select></label>
      </form>`, actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="lfF" id="lfS">Lançar em Contas a receber</button>' });
    $('#lfF', m.el).onsubmit = async e => {
      e.preventDefault(); const f = e.target, btn = $('#lfS', m.el); busy(btn, true);
      try { const r = await post(`/operations/orders/${o.id}/finance`, { apply: true, due_date: f.due_date.value || null, payment_method: f.payment_method.value || null }); m.close(); toast(`${brl(r.amount_cents)} lançado em Contas a receber`, { tone: 'success' }); reload(); }
      catch (x) { toastError(x); } finally { busy(btn, false); }
    };
  }
  // ⋮ da OS: só o que a OS aceita agora, com as mesmas permissões da tela da OS
  function osMenu(btn) {
    const o = LV && LV.rows().find(r => r.id === btn.dataset.om); if (!o) return;
    const M = S.can.manage, C = S.can.close, s = o.status, ask = ['quote', 'rejected', 'awaiting'].includes(s), fis = app.moduleActive && app.moduleActive('fiscal') && app.can('fiscal.emit');
    actionMenu(btn, [['open', 'file-text', 'Abrir OS'],
      M && ask && ['send', 'link', s === 'awaiting' ? 'Gerar novo link de aprovação' : 'Enviar para aprovação'],
      M && ask && ['approve', 'check-square', 'Registrar aprovação'],
      M && s === 'approved' && ['in_progress', 'wrench', 'Iniciar serviço'],
      M && ['approved', 'in_progress'].includes(s) && ['done', 'badge-check', 'Concluir'],
      C && s === 'done' && ['delivered', 'handshake', 'Entregar ao cliente'],
      fis && ['done', 'delivered'].includes(s) && ['nfse', 'receipt', 'Emitir NFS-e'],
      '-',
      S.can.stock && M && LAUNCH.includes(s) && !o.stock_applied_at && ['stk1', 'package', 'Lançar estoque'],
      S.can.stock && C && s !== 'canceled' && o.stock_applied_at && ['stk0', 'rotate-ccw', 'Estornar estoque'],
      S.can.finance && LAUNCH.includes(s) && !o.fin_entry_id && ['fin1', 'wallet', 'Lançar contas'],
      S.can.finance && o.fin_entry_id && ['fin0', 'rotate-ccw', 'Estornar contas'],
      '-',
      ['print', 'printer', 'Imprimir OS'],
      '-',
      M && ['rejected', 'canceled'].includes(s) && ['reopen', 'rotate-ccw', 'Reabrir como orçamento'],
      C && OPEN_ST.includes(s) && ['cancel', 'x', 'Cancelar OS'],
      C && ['delivered', 'canceled'].includes(s) && ['archive', 'archive', 'Arquivar'],
    ], async a => {
      if (a === 'nfse') { location.hash = `#/fiscal?emitir=os:${o.id}:nfse`; return; }
      if (a === 'stk1' || a === 'stk0') {
        if (a === 'stk0' && !await confirmDialog({ title: 'Estornar estoque', message: 'Os produtos que saíram por esta OS voltam ao estoque. Ao concluir a OS, eles saem de novo.', confirm: 'Estornar' })) return;
        try { await post(`/operations/orders/${o.id}/stock`, { apply: a === 'stk1' }); toast(a === 'stk1' ? 'Estoque lançado: produtos baixados' : 'Estoque estornado', { tone: 'success' }); reload(); } catch (x) { toastError(x); }
        return;
      }
      if (a === 'fin1') return launchFinance(o);
      if (a === 'fin0') {
        if (!await confirmDialog({ title: 'Estornar contas', message: 'A conta a receber desta OS é cancelada no Financeiro.', confirm: 'Estornar', tone: 'destructive' })) return;
        try { await post(`/operations/orders/${o.id}/finance`, { apply: false }); toast('Conta a receber estornada', { tone: 'success' }); reload(); } catch (x) { toastError(x); }
        return;
      }
      if (a === 'print') { try { printOrder(await get('/operations/orders/' + o.id)); } catch (x) { toastError(x); } return; }
      openOrder(app, o.id, reload, a === 'open' ? null : a);
    });
  }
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
        const html = r.rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Nº</th><th>Serviço</th><th class="hm">Cliente</th><th class="hm">Responsável</th><th>Prazo</th><th>Situação</th><th class="r">Total</th><th></th></tr></thead><tbody>
          ${r.rows.map(o => `<tr class="click" data-id="${o.id}" tabindex="0"><td class="num">${o.number}</td><td><b style="font-weight:550">${esc(o.title)}</b>${o.equipment ? `<div class="hint">${esc(o.equipment)}</div>` : ''}</td><td class="hm">${esc(o.customer)}</td><td class="hm">${esc(o.assigned || '—')}</td>
            <td class="${o.late ? 'dn' : ''}">${o.due_date ? fmtDateFull(o.due_date) : '—'}</td><td>${stBadge(o)}</td><td class="r num">${brl(o.total_cents)}</td><td class="r"><button class="icon-btn" data-om="${o.id}" aria-label="Ações da OS">${icon('more-horizontal')}</button></td></tr>`).join('')}</tbody></table></div>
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
      const om = e.target.closest('[data-om]'); if (om) { e.stopPropagation(); return osMenu(om); }
      const tr = e.target.closest('tr[data-id]'); if (tr) openOrder(app, tr.dataset.id, reload);
    });
    el.addEventListener('keydown', e => { const tr = e.target.closest('tr[data-id]'); if (tr && e.key === 'Enter' && !e.target.closest('.lv-ck, [data-om]')) openOrder(app, tr.dataset.id, reload); });
    await LV.reload();
  }
  /* ----- Vendas por mecânico (cada um com o próprio login vê as suas) ----- */
  async function salesPanel() {
    const t = localToday(), from = st.from || t.slice(0, 8) + '01', to = st.to || t;
    const r = await get(`/operations/sales?from=${from}&to=${to}`), all = r.scope === 'all';
    box.innerHTML = `<div class="toolbar"><label class="field"><span>De</span><input class="input" type="date" id="sf" value="${from}"></label><label class="field"><span>Até</span><input class="input" type="date" id="sT" value="${to}"></label></div>
      <section class="card"><div class="card-h"><h3>${all ? 'Vendas por mecânico' : 'Minhas vendas'}</h3><span class="hint">OS entregues no período</span></div>
        ${r.rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>${all ? 'Mecânico' : 'Você'}</th><th class="r">OS entregues</th><th class="r">Serviços</th><th class="r">Peças</th><th class="r">Total vendido</th><th class="r">Em aberto</th></tr></thead><tbody>
          ${r.rows.map(x => `<tr><td>${esc(x.name)}</td><td class="r num">${x.delivered}</td><td class="r num">${brl(x.services_cents)}</td><td class="r num">${brl(x.products_cents)}</td><td class="r num"><b>${brl(x.revenue_cents)}</b></td><td class="r num">${x.open_orders ? `${brl(x.open_cents)} <span class="hint">(${x.open_orders} OS)</span>` : '—'}</td></tr>`).join('')}</tbody></table></div>
          ${all ? `<p style="margin:8px 0 0;text-align:right">Total vendido no período: <b class="num">${brl(r.total_cents)}</b></p>` : ''}`
          : '<p class="hint">Nenhuma OS entregue ou em aberto no período.</p>'}
        <p class="hint" style="margin:10px 0 0">Conta pelo Responsável da OS: quem abre a OS já fica como responsável (dá para trocar na aba Cliente e veículo). Total vendido já tem o desconto. Em aberto são as OS aprovadas, em execução ou prontas, ainda não entregues.</p></section>
      ${all ? `<section class="card" style="margin-top:16px"><div class="card-h"><h3>Login de cada mecânico</h3></div><p class="hint" style="margin-top:0">Cada mecânico entra com o próprio e-mail e senha e vê só as vendas dele, em "Minhas vendas". Convide pela Equipe com o papel Profissional: ele abre e executa OS, mas não entrega, não cobra e não vê as vendas dos outros. Quem cuida da autopeças entra com o papel Estoquista: vê as OS e monta o pedido (peças e serviços), sem abrir, entregar ou cobrar.</p>${S.team_manage ? `<a class="btn secondary sm" href="#/equipe">${icon('users')}Convidar mecânico na Equipe</a>` : ''}</section>` : ''}`;
    $('#sf', box).onchange = e => { st.from = e.target.value; salesPanel(); }; $('#sT', box).onchange = e => { st.to = e.target.value; salesPanel(); };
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
    const r0 = await get('/workshop/today');
    return queuePanel(box, { S, indicator: r0.indicator, onIndicator: () => indicatorModal(), openOrder: (oid, cb) => openOrder(app, oid, () => { reload(); cb && cb(); }) });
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
        B.innerHTML = `<p style="margin:0 0 8px"><b class="num" style="font-size:20px">${r.pct === null ? '<span class="nb">sem base no período</span>' : r.pct.toLocaleString('pt-BR') + '%'}</b></p>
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
        <p class="hint" style="margin-top:0">Placa, km, cliente, problema, pedido com serviços e peças e as fotos de como o veículo chegou, numa tela só.</p>
        <div class="toolbar"><button class="btn primary" id="enNew">${icon('plus')}Nova entrada de veículo</button><button class="btn secondary" id="enVoice">${icon('mic')}Falar pedido</button></div></section>
      <section class="card"><div class="card-h"><h3>Veículos cadastrados</h3></div>
        <div class="toolbar" style="margin-bottom:8px"><input class="input" type="search" id="vq" placeholder="Placa, modelo ou cliente" value="${esc(q)}"></div>
        ${r.rows.length ? `<div class="list">${r.rows.map(v => `<div><span class="t1" style="white-space:normal">${badge(v.plate, 'accent')} ${esc(v.model || '')} <span class="hint">· ${esc(v.customer)}${v.last_km !== null ? ` · ${v.last_km.toLocaleString('pt-BR')} km` : ''} · ${v.orders} OS</span></span>
          ${v.open_order_id ? `<button class="btn secondary sm" data-vo="${v.open_order_id}">Ver OS aberta</button>` : `<button class="btn secondary sm" data-ve="${esc(v.plate)}">Nova entrada</button>`}</div>`).join('')}</div>` : `<p class="hint">${q ? 'Nenhum veículo encontrado.' : 'Nenhum veículo cadastrado ainda.'}</p>`}</section></div>`;
    $('#enNew', box).onclick = () => openNewOrder(app, reload);
    $('#enVoice', box).onclick = () => voiceOrder(app, reload);
    let tm; $('#vq', box).oninput = e => { clearTimeout(tm); tm = setTimeout(() => entry(e.target.value.trim()).then(() => { const i = $('#vq', box); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }), 300); };
    $$('[data-vo]', box).forEach(b => b.onclick = () => openOrder(app, b.dataset.vo, reload));
    $$('[data-ve]', box).forEach(b => b.onclick = () => { const v = r.rows.find(x => x.plate === b.dataset.ve); openNewOrder(app, reload, { customer: { id: v.customer_id, name: v.customer }, vehicle: { plate: v.plate, model: v.model, year: v.year, color: v.color } }); });
  }
  /* ----- catálogo de serviços com preço ----- */
  const SUGEST = ['Troca de óleo', 'Alinhamento', 'Balanceamento', 'Revisão', 'Troca de pastilhas de freio', 'Diagnóstico eletrônico', 'Higienização do ar-condicionado', 'Troca de correia dentada'];
  async function services() {
    const arch = !!st.svArch, r = await get(`/operations/services?archived=${arch ? 1 : 0}`), M = S.can.manage;
    box.innerHTML = `<div class="stack">
      ${M && !arch ? `<section class="card"><div class="card-h"><h3>Novo serviço</h3></div>
        <form id="svF" class="form-grid" novalidate>
          <label class="field full"><span>Nome do serviço *</span><input class="input" name="name" maxlength="160" placeholder="Ex.: Troca de óleo, Alinhamento, Revisão"></label>
          <label class="field"><span>Preço (R$) *</span><input class="input num" name="price" inputmode="decimal" placeholder="0,00"></label>
          <label class="field"><span>Custo (R$)</span><input class="input num" name="cost" inputmode="decimal" placeholder="Opcional"></label>
          <label class="field"><span>Tempo estimado (min)</span><input class="input num" name="minutes" inputmode="numeric" placeholder="Opcional"></label>
          <div class="full"><button type="button" class="btn primary sm" id="svOk">${icon('plus')}Cadastrar serviço</button></div>
          ${W && !r.rows.length ? `<div class="full"><span class="hint">Comece pelos mais comuns (você digita o preço):</span><div class="chips" style="margin-top:6px">${SUGEST.map(n => `<button type="button" class="btn secondary sm" data-sg="${esc(n)}">${esc(n)}</button>`).join('')}</div></div>` : ''}
        </form></section>` : ''}
      <section class="card"><div class="card-h"><h3>${arch ? 'Serviços arquivados' : 'Serviços e preços'}</h3><button class="btn secondary sm" id="svA">${arch ? 'Ver ativos' : 'Ver arquivados'}</button></div>
        ${r.rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Serviço</th><th class="r">Preço</th><th class="r hm">Custo</th><th class="r hm">Tempo</th><th class="r hm">Em OS</th>${M ? '<th></th>' : ''}</tr></thead><tbody>
          ${r.rows.map(s => `<tr><td>${esc(s.name)}</td><td class="r num">${brl(s.price_cents)}</td><td class="r num hm">${s.cost_cents ? brl(s.cost_cents) : '—'}</td><td class="r num hm">${s.minutes ? s.minutes + ' min' : '—'}</td><td class="r num hm">${s.uses}</td>
            ${M ? `<td class="r" style="white-space:nowrap">${arch ? `<button class="btn secondary sm" data-sr="${s.id}">Reativar</button>${delBtn('ops_service', s.id, s.name)}` : `<button class="icon-btn" data-se="${s.id}" aria-label="Alterar">${icon('edit')}</button><button class="icon-btn" data-sx="${s.id}" aria-label="Arquivar">${icon('archive')}</button>`}</td>` : ''}</tr>`).join('')}</tbody></table></div>`
          : `<p class="hint">${arch ? 'Nenhum serviço arquivado.' : 'Nenhum serviço cadastrado. Cadastre os trabalhos que você faz com o preço: na OS, é só digitar o nome.'}</p>`}
        <p class="hint" style="margin:10px 0 0">Na OS, digite o nome do serviço e o preço vem daqui. Peças e produtos vêm do estoque${S.can.stock ? ' (o mesmo da autopeças)' : ': ligue o BOUT Stock para usar'}.</p></section></div>`;
    $('#svA', box).onclick = () => { st.svArch = !arch; services(); };
    const f = $('#svF', box);
    if (f) {
      $$('[data-sg]', box).forEach(b => b.onclick = () => { f.name.value = b.dataset.sg; f.price.focus(); });
      $('#svOk', box).onclick = async e => {
        const price = parseMoney(f.price.value), cost = parseMoney(f.cost.value);
        if (!f.name.value.trim()) return toast('Escreva o nome do serviço', { tone: 'error' }); if (price === null || Number.isNaN(price)) return toast('Informe o preço', { tone: 'error' }); if (Number.isNaN(cost)) return toast('Custo inválido', { tone: 'error' });
        busy(e.currentTarget, true);
        try { await post('/operations/services', { name: f.name.value, price_cents: price, cost_cents: cost || 0, minutes: f.minutes.value.trim() || null }); toast('Serviço cadastrado'); await services(); $('#svF', box).name.focus(); }
        catch (x) { toastError(x); } finally { if (e.currentTarget && e.currentTarget.isConnected) busy(e.currentTarget, false); }
      };
    }
    $$('[data-se]', box).forEach(b => b.onclick = () => {
      const s = r.rows.find(x => x.id === b.dataset.se);
      const m = modal({ title: 'Alterar serviço', body: `<form id="seF" class="form-grid" novalidate><label class="field full"><span>Nome</span><input class="input" name="name" maxlength="160" value="${esc(s.name)}"></label>
          <label class="field"><span>Preço (R$)</span><input class="input num" name="price" value="${moneyVal(s.price_cents)}"></label><label class="field"><span>Custo (R$)</span><input class="input num" name="cost" value="${moneyVal(s.cost_cents)}"></label>
          <label class="field"><span>Tempo estimado (min)</span><input class="input num" name="minutes" value="${esc(s.minutes || '')}"></label><p class="hint full" style="margin:0">O preço novo vale para as próximas OS; as abertas ficam como estão.</p></form>`,
        actions: `<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Salvar</button>` });
      $('[data-ok]', m.el).onclick = async e => {
        const g = $('#seF', m.el), price = parseMoney(g.price.value), cost = parseMoney(g.cost.value); if (price === null || Number.isNaN(price) || Number.isNaN(cost)) return toast('Valor inválido', { tone: 'error' });
        busy(e.currentTarget, true); try { await put('/operations/services/' + s.id, { name: g.name.value, price_cents: price, cost_cents: cost || 0, minutes: g.minutes.value.trim() || null }); toast('Serviço alterado'); m.close(); services(); } catch (x) { toastError(x); } finally { busy(e.currentTarget, false); }
      };
    });
    $$('[data-sx]', box).forEach(b => b.onclick = async () => { if (!await confirmDialog({ title: 'Arquivar serviço', message: 'Ele sai da busca da OS. As OS que já usam continuam iguais. Dá para reativar depois.', confirm: 'Arquivar' })) return; try { await post(`/operations/services/${b.dataset.sx}/archive`, {}); toast('Serviço arquivado'); services(); } catch (x) { toastError(x); } });
    bindDelete(box, () => services());
    $$('[data-sr]', box).forEach(b => b.onclick = async () => { try { await post(`/operations/services/${b.dataset.sr}/archive`, { restore: true }); toast('Serviço reativado'); services(); } catch (x) { toastError(x); } });
  }
  /* ----- Caixa das OS: o financeiro de quem usa só a ordem de serviço ----- */
  async function cashPanel() {
    const t = localToday(), from = st.cf || t, to = st.ct || t;
    const r = await get(`/operations/cash?from=${from}&to=${to}`);
    box.innerHTML = `<div class="toolbar" style="flex-wrap:wrap"><label class="field"><span>De</span><input class="input" type="date" id="cf" value="${r.from}"></label><label class="field"><span>Até</span><input class="input" type="date" id="ct" value="${r.to}"></label>
        <button class="btn secondary sm" data-cp="d">Hoje</button><button class="btn secondary sm" data-cp="m">Este mês</button></div>
      <div class="grid g4" style="margin:12px 0 16px">${[['Recebido no período', brl(r.received_cents), 'wallet'], ['Recebimentos', r.rows.length, 'check-square'], ['A receber de OS entregues', brl(r.delivered_open_cents), 'alert-triangle'], ['A receber de OS em andamento', brl(r.open_cents - r.delivered_open_cents), 'clock']]
        .map(([l, v, ic], i) => `<div class="card kpi"><div class="l">${icon(ic)}${l}</div><div class="v num ${i === 2 && r.delivered_open_cents ? 'dn' : ''}">${v}</div></div>`).join('')}</div>
      <div class="stack">
        <section class="card"><div class="card-h"><h3>Por forma de pagamento</h3></div>${r.by_method.length ? `<div class="list">${r.by_method.map(m => `<div><span class="t1">${esc(m.label)}</span><b class="num">${brl(m.amount_cents)}</b></div>`).join('')}</div>` : '<p class="hint">Nada recebido no período.</p>'}</section>
        <section class="card"><div class="card-h"><h3>Recebimentos</h3></div>${r.rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Data</th><th>OS</th><th class="hm">Cliente</th><th>Forma</th><th class="hm">Quem recebeu</th><th class="r">Valor</th></tr></thead><tbody>
          ${r.rows.map(p => `<tr class="click" data-oid="${p.order_id}" tabindex="0"><td>${fmtDateFull(p.paid_date)}</td><td class="num">nº ${p.number}${p.note ? `<div class="hint">${esc(p.note)}</div>` : ''}</td><td class="hm">${esc(p.customer)}</td><td>${esc(p.method_label)}</td><td class="hm">${esc(p.user || '')}</td><td class="r num">${brl(p.amount_cents)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="hint">Nenhum recebimento no período.</p>'}</section>
        <section class="card"><div class="card-h"><h3>A receber</h3><span class="hint">${brl(r.open_cents)}</span></div>${r.open.length ? `<div class="list">${r.open.map(o => `<div class="click" data-oid="${o.id}" tabindex="0" style="cursor:pointer"><span class="t1" style="white-space:normal">OS nº ${o.number} · ${esc(o.customer)} <span class="hint">· ${esc(o.title)}</span></span>${badge(o.status_label, TONE[o.status])}<b class="num">${brl(o.balance_cents)}</b></div>`).join('')}</div>` : '<p class="hint">Nenhuma OS com valor a receber.</p>'}</section>
        <p class="hint">${S.can.finance ? 'Cada recebimento também está no Financeiro, na conta escolhida.' : 'Sem o BOUT Finance, este caixa é o seu financeiro: tudo o que você recebe nas OS aparece aqui.'}</p>
      </div>`;
    $('#cf', box).onchange = e => { st.cf = e.target.value; cashPanel(); }; $('#ct', box).onchange = e => { st.ct = e.target.value; cashPanel(); };
    $$('[data-cp]', box).forEach(b => b.onclick = () => { st.ct = t; st.cf = b.dataset.cp === 'd' ? t : t.slice(0, 8) + '01'; cashPanel(); });
    $$('[data-oid]', box).forEach(el => { const go = () => openOrder(app, el.dataset.oid, reload); el.onclick = go; el.onkeydown = e => { if (e.key === 'Enter') go(); }; });
  }
  async function reload() { try { kpis((await setup(true)).summary); } catch (_) {} if (st.tab === 'ordens') orders().catch(() => {}); if (st.tab === 'hoje') todayPanel().catch(() => {}); if (st.tab === 'caixa') cashPanel().catch(() => {}); }
  $$('[data-tab]', root).forEach(b => b.onclick = () => { st.tab = b.dataset.tab; show(); });
  const n = $('#nO', root); if (n) n.onclick = () => openNewOrder(app, reload);
  // orçamento antes da OS: receber o carro, montar valores e gerar a OS depois da autorização
  const nb = $('#nB', root); if (nb) nb.onclick = () => openNewBudget(app, () => { if (st.tab === 'orcamentos') show(); }, id => openOrder(app, id, reload));
  const vo = $('#vO', root); if (vo) vo.onclick = () => voiceOrder(app, reload);
  await show();
  if (query.get('novo') === '1' && S.can.manage) openNewOrder(app, reload);
}
