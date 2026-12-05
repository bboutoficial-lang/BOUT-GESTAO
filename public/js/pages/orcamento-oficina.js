// Oficina · orçamento antes da OS. Receber o carro (nome, placa, km e carro; fotos da chegada por último), montar
// itens e valores, enviar para autorização ou registrar o aceite presencial e gerar a OS uma única vez.
// Os quatro campos ficam guardados no aparelho até salvar; as fotos são registradas antes do envio (a que falhar
// pode ser enviada de novo, inclusive depois de reabrir).
import { get, post, put } from '../api.js';
import { listView } from '../listview.js';
import { $, $$, esc, icon, empty, errorBox, skeleton, drawer, modal, toast, toastError, busy, opts, badge, fmtDateFull, fmtDateTime } from '../ui.js';

const brl = c => (c === null || c === undefined ? '—' : (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
const fq = q => (q / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
const newRef = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2, 12));
const DRAFT = 'bout-orc-novo';
const TONE = { draft: 'neutral', awaiting: 'warning', approved: 'success', rejected: 'destructive', canceled: 'muted' };
const ATONE = { pending: 'neutral', approved: 'success', declined: 'muted' }, ALBL = { pending: 'Pendente', approved: 'Autorizado', declined: 'Recusado' };
const VIA = [['presencial', 'Presencial'], ['telefone', 'Telefone'], ['whatsapp', 'WhatsApp'], ['outro', 'Outro']];
function parseMoney(v) {
  let s = String(v ?? '').replace(/[R$\s]/g, '').trim(); if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.'); else if ((s.match(/\./g) || []).length > 1) s = s.replace(/\./g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return NaN; const [i, d = ''] = s.split('.'); return Number(i) * 100 + Number((d + '00').slice(0, 2));
}
const qtyM = v => { const n = Number(String(v ?? '').replace(',', '.')); return Number.isFinite(n) && n > 0 ? Math.round(n * 1000) : NaN; };
const loadDraft = () => { try { return JSON.parse(localStorage.getItem(DRAFT)) || {}; } catch (_) { return {}; } };
const saveDraft = d => { try { localStorage.setItem(DRAFT, JSON.stringify(d)); } catch (_) { /* sem armazenamento */ } };
const dropDraft = () => { try { localStorage.removeItem(DRAFT); } catch (_) { /* sem armazenamento */ } };

// Foto reduzida (até 1600 px) para caber no limite e subir rápido no celular
function compress(file) {
  return new Promise((res, rej) => {
    const r = new FileReader(); r.onerror = () => rej(new Error('Não foi possível ler a foto'));
    r.onload = () => {
      const url = String(r.result), mime = file.type || '';
      if (!/^image\/(jpeg|png|webp)$/.test(mime) && !/^image\//.test(mime)) return rej(new Error('Use uma foto JPG, PNG ou WEBP'));
      const img = new Image();
      img.onload = () => { const k = Math.min(1, 1600 / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); res(c.toDataURL('image/jpeg', 0.85)); };
      img.onerror = () => (/^image\/(jpeg|png|webp)$/.test(mime) ? res(url) : rej(new Error('Foto inválida')));
      img.src = url;
    };
    r.readAsDataURL(file);
  });
}

/* ---------- fotos (compartilhado entre a entrada e o orçamento aberto) ---------- */
// mem: client_ref → { file, url, state: 'sending'|'sent'|'failed' } (o arquivo fica na memória para reenviar)
function photoTiles(photos, mem, canEdit) {
  const server = photos.map(p => ({ ref: p.client_ref, id: p.id, name: p.name, status: p.status }));
  for (const [ref, m] of mem) if (!server.some(s => s.ref === ref)) server.push({ ref, name: m.file.name, status: 'pending' });
  if (!server.length) return '<p class="hint" style="margin:0">Nenhuma foto ainda.</p>';
  return `<div class="orc-ph">${server.map(p => { const m = mem.get(p.ref), st = m ? m.state : p.status === 'uploaded' ? 'sent' : 'lost';
    return `<figure data-ref="${esc(p.ref)}">${m && m.url ? `<img src="${m.url}" alt="">` : p.status === 'uploaded' ? `<img data-pid="${esc(p.id)}" alt="">` : `<div class="orc-ph-x">${icon('camera')}</div>`}
      <figcaption>${st === 'sent' ? `<span class="up">${icon('check')}Enviada</span>` : st === 'sending' ? 'Enviando…' : st === 'failed' ? `<span class="dn">Falhou</span>${canEdit ? ` <button class="btn secondary sm" type="button" data-retry="${esc(p.ref)}">Enviar de novo</button>` : ''}`
        : `<span class="dn">Pendente</span>${canEdit ? ` <label class="btn secondary sm">Tirar de novo<input type="file" accept="image/*" capture="environment" data-retake="${esc(p.ref)}" hidden></label>` : ''}`}</figcaption></figure>`; }).join('')}</div>`;
}
async function sendOne(budgetId, ref, mem, redraw) {
  const m = mem.get(ref); if (!m) return; m.state = 'sending'; redraw();
  try { await post(`/workshop/budgets/${budgetId}/photos/${encodeURIComponent(ref)}`, { data: await compress(m.file), name: m.file.name.slice(0, 160) }); m.state = 'sent'; }
  catch (_) { m.state = 'failed'; }
  redraw();
}
async function addPhotos(budgetId, files, mem, redraw) {
  const list = [...files].slice(0, 20).map(f => ({ ref: newRef(), file: f }));
  if (!list.length) return;
  for (const x of list) mem.set(x.ref, { file: x.file, url: URL.createObjectURL(x.file), state: 'sending' });
  redraw();
  try { await post(`/workshop/budgets/${budgetId}/photos`, { photos: list.map(x => ({ client_ref: x.ref, name: x.file.name.slice(0, 160) })) }); } catch (_) { /* o envio de cada foto registra de novo */ }
  for (const x of list) await sendOne(budgetId, x.ref, mem, redraw);
}
function bindPhotos(el, budgetId, mem, redraw) {
  $$('[data-retry]', el).forEach(b => b.onclick = () => sendOne(budgetId, b.dataset.retry, mem, redraw));
  $$('[data-retake]', el).forEach(i => i.onchange = () => { const f = i.files[0]; if (!f) return; mem.set(i.dataset.retake, { file: f, url: URL.createObjectURL(f), state: 'sending' }); sendOne(budgetId, i.dataset.retake, mem, redraw); });
  $$('img[data-pid]', el).forEach(async img => { try { const p = await get(`/workshop/budgets/${budgetId}/photos/${img.dataset.pid}`); img.src = `data:${p.mime};base64,${p.data}`; } catch (_) { /* sem miniatura */ } });
}

/* ---------- 1) receber o carro ---------- */
export async function openNewBudget(app, onDone, openOrder) {
  let D0 = loadDraft(); if (!D0.ref) { D0 = { ref: newRef() }; saveDraft(D0); }
  const d = drawer({ title: 'Novo orçamento', body: '<div id="nbB"></div>', footer: '<span class="hint" id="nbH"></span><span class="grow"></span><button class="btn primary" id="nbGo"></button>' });
  const el = d.el, B = $('#nbB', el), go = $('#nbGo', el), H = $('#nbH', el);
  const mem = new Map();
  function step1() {
    H.textContent = 'Os dados ficam guardados neste aparelho até salvar.';
    B.innerHTML = `<form id="nbF" class="form-grid" novalidate autocomplete="off">
      <label class="field full"><span>Nome do cliente *</span><input class="input" name="customer_name" maxlength="120" value="${esc(D0.customer_name || '')}" placeholder="Como o cliente se chama"></label>
      <div class="full" id="nbC"></div>
      <label class="field full"><span>Placa *</span><input class="input" name="plate" maxlength="8" value="${esc(D0.plate || '')}" placeholder="ABC1D23" style="text-transform:uppercase;letter-spacing:.05em"></label>
      <div class="full" id="nbP"></div>
      <label class="field full"><span>Quilometragem de entrada</span><input class="input num" name="km" inputmode="numeric" value="${esc(D0.km || '')}" placeholder="Ex.: 85.000"></label>
      <div class="full" id="nbK"></div>
      <label class="field full"><span>Carro</span><input class="input" name="car" maxlength="120" value="${esc(D0.car || '')}" placeholder="Modelo ou descrição (ex.: Uno 1.0 2014 prata)"></label>
      <p class="hint full" style="margin:0">Telefone, CPF, queixa, peças, valores e mecânico podem ser preenchidos depois. A última etapa são as fotos do carro.</p></form>`;
    go.innerHTML = `${icon('camera')}Continuar para as fotos`;
    const f = $('#nbF', el); let veh = null;
    const save = () => { Object.assign(D0, { customer_name: f.customer_name.value, plate: f.plate.value, km: f.km.value, car: f.car.value }); saveDraft(D0); };
    const custBox = () => { $('#nbC', el).innerHTML = D0.customer_id ? `<div class="callout">${icon('user')}<span>Cliente cadastrado: <b>${esc(D0.customer_label || '')}</b> <button class="btn ghost sm" type="button" id="nbCx">Trocar</button></span></div>` : ''; const x = $('#nbCx', el); if (x) x.onclick = () => { delete D0.customer_id; delete D0.use_vehicle_owner; delete D0.customer_label; saveDraft(D0); custBox(); }; };
    const kmCheck = () => { const k = Number(String(f.km.value).replace(/\D/g, '')); $('#nbK', el).innerHTML = veh && veh.last_km !== null && f.km.value && k < veh.last_km ? `<div class="callout warning">${icon('alert-triangle')}<span>Km menor que a última leitura deste carro (${veh.last_km.toLocaleString('pt-BR')} km). Confira o painel; se estiver certo, pode seguir.</span></div>` : ''; };
    // nome: sugere clientes já cadastrados, mas só usa um se a pessoa escolher (não une pelo nome)
    let tn; f.customer_name.oninput = () => { save(); if (D0.customer_id && !D0.use_vehicle_owner) { delete D0.customer_id; saveDraft(D0); custBox(); } clearTimeout(tn); tn = setTimeout(async () => {
      const q = f.customer_name.value.trim(); if (q.length < 3 || D0.customer_id) return;
      try { const r = await get('/customers?q=' + encodeURIComponent(q)); const L = (r.rows || []).slice(0, 4);
        $('#nbC', el).innerHTML = L.length ? `<div class="hint" style="margin-bottom:4px">Já é cliente? Toque para usar o cadastro:</div><div class="chips">${L.map(c => `<button type="button" class="btn secondary sm" data-cu="${c.id}" data-cl="${esc(c.name)}">${esc(c.name)}${c.phone ? ' · ' + esc(c.phone) : ''}</button>`).join('')}</div>` : '';
        $$('[data-cu]', el).forEach(b => b.onclick = () => { Object.assign(D0, { customer_id: b.dataset.cu, customer_label: b.dataset.cl, use_vehicle_owner: false }); f.customer_name.value = b.dataset.cl; save(); custBox(); });
      } catch (_) { /* sem sugestões */ } }, 350); };
    // placa: sugere o veículo já cadastrado (com confirmação)
    let tp; f.plate.oninput = () => { f.plate.value = f.plate.value.toUpperCase(); save(); clearTimeout(tp); tp = setTimeout(async () => {
      const p = f.plate.value.replace(/[^A-Z0-9]/g, ''); veh = null; $('#nbP', el).innerHTML = ''; kmCheck(); if (p.length < 7) return;
      try { const r = await get('/workshop/vehicles?q=' + encodeURIComponent(p)); veh = (r.rows || []).find(v => v.plate === p) || null; kmCheck();
        if (veh) { $('#nbP', el).innerHTML = `<div class="callout accent">${icon('info')}<span>Placa já cadastrada: <b>${esc(veh.model || 'veículo')}</b> · cliente <b>${esc(veh.customer)}</b>${veh.last_km !== null ? ` · último km ${veh.last_km.toLocaleString('pt-BR')}` : ''}. ${D0.use_vehicle_owner ? '<b>Usando este cliente.</b>' : `<button class="btn secondary sm" type="button" id="nbPu">Usar este cliente</button>`}</span></div>`;
          if (!f.car.value && veh.model) { f.car.value = veh.model; save(); }
          const u = $('#nbPu', el); if (u) u.onclick = () => { Object.assign(D0, { customer_id: veh.customer_id, customer_label: veh.customer, use_vehicle_owner: true }); f.customer_name.value = veh.customer; save(); custBox(); f.plate.dispatchEvent(new Event('input')); }; }
      } catch (_) { /* sem sugestão */ } }, 350); };
    f.km.oninput = () => { save(); kmCheck(); }; f.car.oninput = save;
    custBox(); if (f.plate.value) f.plate.dispatchEvent(new Event('input'));
    go.onclick = async () => {
      save(); if (f.customer_name.value.trim().length < 2) return toastError(new Error('Digite o nome do cliente'));
      if (f.plate.value.replace(/[^A-Za-z0-9]/g, '').length < 7) return toastError(new Error('Digite a placa (ex.: ABC1D23)'));
      busy(go, true);
      try { const r = await post('/workshop/budgets', { client_ref: D0.ref, customer_name: f.customer_name.value, customer_id: D0.use_vehicle_owner ? null : D0.customer_id || null, use_vehicle_owner: !!D0.use_vehicle_owner, plate: f.plate.value, km: f.km.value, car: f.car.value });
        Object.assign(D0, { budget_id: r.id, number: r.number }); saveDraft(D0); if (r.km_lower) toast(`Km abaixo da última leitura (${r.km_previous.toLocaleString('pt-BR')}): fica sinalizado para conferência`, { tone: 'error', timeout: 7000 });
        step2(); } catch (x) { toastError(x); } finally { busy(go, false); }
    };
  }
  // 2) fotos do carro na chegada (última etapa)
  async function step2() {
    $('.drawer-h h2', el).textContent = `Orçamento nº ${D0.number || ''} · fotos da chegada`;
    H.textContent = ''; go.innerHTML = `${icon('check')}Salvar orçamento`;
    let srv = []; try { srv = (await get('/workshop/budgets/' + D0.budget_id)).photos; } catch (x) { toastError(x); }
    const draw = () => {
      B.innerHTML = `<div class="stack"><div class="callout">${icon('info')}<span><b>${esc(D0.plate || '').toUpperCase()}</b>${D0.car ? ' · ' + esc(D0.car) : ''}${D0.km ? ' · ' + esc(D0.km) + ' km' : ''} · ${esc(D0.customer_name || '')}. Fotografe o carro como chegou: frente, laterais, traseira, painel e avarias.</span></div>
        <div class="toolbar"><label class="btn primary orc-cam">${icon('camera')}Tirar foto<input type="file" accept="image/*" capture="environment" multiple id="nbCam" hidden></label><label class="btn secondary">${icon('upload')}Da galeria<input type="file" accept="image/*" multiple id="nbGal" hidden></label></div>
        ${photoTiles(srv, mem, true)}</div>`;
      [$('#nbCam', el), $('#nbGal', el)].forEach(i => i.onchange = () => { addPhotos(D0.budget_id, i.files, mem, draw); i.value = ''; });
      bindPhotos(el, D0.budget_id, mem, draw);
      const bad = [...mem.values()].filter(m => m.state === 'failed').length; H.textContent = bad ? `${bad} foto(s) não enviada(s): toque em "Enviar de novo"` : '';
    };
    draw();
    go.onclick = () => {
      if ([...mem.values()].some(m => m.state === 'sending')) return toast('Espere as fotos terminarem de enviar', { tone: 'error' });
      const id = D0.budget_id, failed = [...mem.values()].filter(m => m.state === 'failed').length;
      dropDraft(); d.close(); toast(failed ? `Orçamento nº ${D0.number} salvo · ${failed} foto(s) pendente(s)` : `Orçamento nº ${D0.number} salvo`, { tone: failed ? 'error' : 'success' });
      onDone && onDone(); openBudget(app, id, onDone, openOrder);
    };
  }
  if (D0.budget_id) step2(); else step1();
}

/* ---------- 2) orçamento aberto: itens, autorização e OS ---------- */
export async function openBudget(app, id, onChange, openOrder) {
  const d = drawer({ title: 'Orçamento', body: skeleton(6), footer: '<div id="obF" style="display:flex;gap:8px;flex-wrap:wrap;width:100%"></div>' });
  const el = d.el, body = $('.drawer-b', el), title = $('.drawer-h h2', el), foot = $('#obF', el), mem = new Map();
  const changed = () => { onChange && onChange(); };
  let B = null;
  async function load(data) {
    try { B = data || await get('/workshop/budgets/' + id); } catch (e) { body.innerHTML = errorBox(e, false); return; }
    const E = B.can.edit, T = B.totals, conv = !!B.order;
    title.textContent = `Orçamento nº ${B.number}${B.plate ? ' · ' + B.plate : ''}`;
    body.innerHTML = `<div class="stack">
      <div class="row" style="flex-wrap:wrap;gap:8px;align-items:center">${badge(conv ? `OS nº ${B.order.number}` : B.status_label, conv ? 'accent' : TONE[B.status])}${B.version > 1 ? badge(`versão ${B.version}`, 'neutral') : ''}${B.pending_photos ? badge(`${B.pending_photos} foto(s) pendente(s)`, 'warning') : ''}<span class="hint">${fmtDateTime(B.created_at)}</span></div>
      ${B.km_lower ? `<div class="callout warning">${icon('alert-triangle')}<span>Km de entrada (${B.km.toLocaleString('pt-BR')}) menor que a última leitura (${B.km_previous.toLocaleString('pt-BR')}): conferir.</span></div>` : ''}
      ${B.status === 'rejected' ? `<div class="callout">${icon('info')}<span>Recusado por ${esc(B.decided_name || '')}${B.reject_reason ? ': ' + esc(B.reject_reason) : ''}</span></div>` : ''}
      ${B.decided_name && B.status === 'approved' ? `<div class="callout accent">${icon('check')}<span>Autorizado por <b>${esc(B.decided_name)}</b> (${esc(B.via_label || '')}) em ${fmtDateTime(B.decided_at)} · versão ${B.decided_version} · ${brl(B.approved_total_cents)}</span></div>` : ''}
      <section class="card"><div class="card-h"><h3>Cliente e carro</h3></div>
        <div class="form-grid" style="gap:10px"><div><span class="hint">Cliente</span><div><b>${esc(B.customer.name || '')}</b>${B.customer.phone ? ' · ' + esc(B.customer.phone) : ''}</div></div>
          <div><span class="hint">Carro</span><div>${badge(B.plate || '—', 'accent')} ${esc(B.car || '')}${B.km !== null ? ` · ${B.km.toLocaleString('pt-BR')} km` : ''}</div></div></div>
        ${E ? `<form id="obE" class="form-grid" style="margin-top:12px" novalidate>
          <label class="field full"><span>Queixa do cliente</span><textarea class="textarea" name="reported" rows="2" maxlength="4000">${esc(B.reported || '')}</textarea></label>
          <label class="field"><span>Prazo de entrega</span><input class="input" type="date" name="due_date" value="${esc(B.due_date || '')}"></label>
          <label class="field"><span>Validade do orçamento</span><input class="input" type="date" name="valid_until" value="${esc(B.valid_until || '')}"></label>
          <label class="field"><span>Desconto (R$)</span><input class="input num" name="discount" inputmode="decimal" value="${B.discount_cents ? (B.discount_cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 }) : ''}"></label>
          <div class="field" style="align-self:end"><button class="btn secondary sm" type="button" id="obEs">${icon('check')}Salvar dados</button></div></form>`
          : `${B.reported ? `<p style="margin:10px 0 0">Queixa: ${esc(B.reported)}</p>` : ''}${B.due_date ? `<p class="hint" style="margin:4px 0 0">Prazo: ${fmtDateFull(B.due_date)}</p>` : ''}`}</section>
      <section class="card"><div class="card-h"><h3>Fotos da chegada</h3>${E || conv ? `<label class="btn secondary sm" style="margin-left:auto">${icon('camera')}Tirar foto<input type="file" accept="image/*" capture="environment" multiple id="obCam" hidden></label>` : ''}</div>
        <div id="obPh">${photoTiles(B.photos, mem, B.can.edit || conv)}</div></section>
      <section class="card"><div class="card-h"><h3>Peças e serviços</h3><b class="num" style="margin-left:auto">${brl(T.total_cents)}</b></div>
        ${B.items.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Item</th><th class="r">Qtd.</th><th class="r">${E ? 'Preço un.' : 'Valor'}</th>${E ? '<th></th>' : ''}</tr></thead><tbody>
          ${B.items.map(i => `<tr><td>${badge(i.kind === 'service' ? 'Serviço' : 'Peça', i.kind === 'service' ? 'accent' : 'neutral')} ${esc(i.description)}${B.status !== 'draft' || conv ? ' ' + badge(ALBL[i.approval], ATONE[i.approval]) : ''}</td>
            <td class="r num">${fq(i.qty_m)}</td><td class="r num">${E ? `<input class="input num" style="width:110px;text-align:right" data-ip="${i.id}" value="${(i.price_cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}" inputmode="decimal">` : brl(Math.round(i.qty_m * i.price_cents / 1000))}</td>
            ${E ? `<td><button class="icon-btn" data-ix="${i.id}" aria-label="Retirar ${esc(i.description)}">${icon('x')}</button></td>` : ''}</tr>`).join('')}</tbody></table></div>` : '<p class="hint" style="margin:0">Nenhum item ainda. Inclua peças e serviços com quantidade e preço.</p>'}
        ${B.discount_cents ? `<div class="row" style="justify-content:space-between;margin-top:8px"><span class="hint">Desconto</span><span class="num">− ${brl(B.discount_cents)}</span></div>` : ''}
        ${T.approved_cents !== null ? `<div class="row" style="justify-content:space-between;margin-top:4px"><b>Autorizado</b><b class="num">${brl(T.approved_cents)}</b></div>` : ''}
        ${E ? `<form id="obI" class="form-grid" style="margin-top:12px" novalidate>
          <label class="field"><span>Tipo</span><select class="select" name="kind">${opts([['service', 'Serviço (mão de obra)'], ['product', 'Peça']], 'service')}</select></label>
          <label class="field full"><span>Descrição</span><input class="input" name="description" maxlength="200" placeholder="Digite para buscar no catálogo e no estoque" autocomplete="off"></label>
          <div class="full" id="obIs"></div>
          <label class="field"><span>Quantidade</span><input class="input num" name="qty" inputmode="decimal" value="1"></label>
          <label class="field"><span>Preço unitário (R$)</span><input class="input num" name="price" inputmode="decimal" placeholder="0,00"></label>
          <div class="full"><button class="btn secondary sm" type="button" id="obIa">${icon('plus')}Incluir item</button></div></form>` : ''}</section>
      <section class="card"><div class="card-h"><h3>Histórico</h3></div><div>${B.events.map(e => `<div style="padding:6px 0;border-bottom:1px solid var(--border)"><span class="hint">${fmtDateTime(e.created_at)}${e.user ? ' · ' + esc(e.user) : ''}</span><div>${esc(e.text)}</div></div>`).join('')}</div></section></div>`;
    // rodapé: próxima ação
    const A = [];
    if (conv) A.push(`<button class="btn primary" id="obO">${icon('wrench')}Abrir OS nº ${B.order.number}</button>`);
    if (B.can.convert) A.push(`<button class="btn primary" id="obC">${icon('wrench')}Gerar OS</button>`);
    if (B.can.decide) A.push(`<button class="btn ${B.can.convert || conv ? 'secondary' : 'primary'}" id="obD">${icon('check-square')}${conv ? 'Autorizar complemento' : 'Registrar autorização'}</button>`);
    if (B.can.send) A.push(`<button class="btn secondary" id="obS">${icon('link')}${B.status === 'awaiting' ? 'Enviar de novo' : 'Enviar para autorização'}</button>`);
    if (!conv && ['draft', 'awaiting'].includes(B.status) && B.can.edit) A.push(`<button class="btn ghost" id="obR">Registrar recusa</button>`);
    foot.innerHTML = A.join('') || '<span class="hint">Nada a fazer neste orçamento.</span>';
    bind();
  }
  const drawPh = () => { const box = $('#obPh', el); if (!box) return; box.innerHTML = photoTiles(B.photos, mem, B.can.edit || !!B.order); bindPhotos(box, id, mem, drawPh); };
  function bind() {
    const E = B.can.edit;
    bindPhotos($('#obPh', el), id, mem, drawPh);
    const cam = $('#obCam', el); if (cam) cam.onchange = () => { addPhotos(id, cam.files, mem, drawPh); cam.value = ''; };
    const fe = $('#obE', el); if (fe) $('#obEs', el).onclick = async e => {
      const disc = parseMoney(fe.discount.value); if (Number.isNaN(disc)) return toastError(new Error('Desconto inválido'));
      busy(e.currentTarget, true); try { await load(await put('/workshop/budgets/' + id, { reported: fe.reported.value, due_date: fe.due_date.value || null, valid_until: fe.valid_until.value || null, discount_cents: disc || 0 })); toast('Dados salvos'); changed(); } catch (x) { toastError(x); busy(e.currentTarget, false); } };
    $$('[data-ip]', el).forEach(i => i.onchange = async () => { const v = parseMoney(i.value); if (v === null || Number.isNaN(v)) return toastError(new Error('Preço inválido'));
      const it = B.items.find(x => x.id === i.dataset.ip); try { await load(await put(`/workshop/budgets/${id}/items/${it.id}`, { price_cents: v })); changed(); } catch (x) { toastError(x); } });
    $$('[data-ix]', el).forEach(b => b.onclick = async () => { try { await load(await post(`/workshop/budgets/${id}/items/${b.dataset.ix}/archive`)); changed(); } catch (x) { toastError(x); } });
    const fi = $('#obI', el);
    if (fi) {
      let pick = null, tm;
      fi.description.oninput = () => { pick = null; clearTimeout(tm); tm = setTimeout(async () => {
        const q = fi.description.value.trim(), box = $('#obIs', el); if (q.length < 2) { box.innerHTML = ''; return; }
        try { const r = await get(`/operations/catalog?q=${encodeURIComponent(q)}&kind=${fi.kind.value}`), L = fi.kind.value === 'product' ? r.products : r.services;
          box.innerHTML = L.length ? `<div class="chips">${L.slice(0, 6).map(x => `<button type="button" class="btn secondary sm" data-pk="${x.id}">${esc(x.name)} · ${brl(x.price_cents || 0)}${x.available_m !== undefined ? ` · ${fq(Math.max(0, x.available_m))} em estoque` : ''}</button>`).join('')}</div>` : '';
          $$('[data-pk]', box).forEach(b => b.onclick = () => { pick = L.find(x => x.id === b.dataset.pk); fi.description.value = pick.name; fi.price.value = ((pick.price_cents || 0) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 }); box.innerHTML = ''; });
        } catch (_) { box.innerHTML = ''; } }, 300); };
      fi.kind.onchange = () => { pick = null; $('#obIs', el).innerHTML = ''; };
      $('#obIa', el).onclick = async e => {
        const q = qtyM(fi.qty.value), p = parseMoney(fi.price.value), kind = fi.kind.value;
        if (!fi.description.value.trim()) return toastError(new Error('Descreva o item')); if (Number.isNaN(q)) return toastError(new Error('Quantidade inválida'));
        if (p === null || Number.isNaN(p)) return toastError(new Error('Informe o preço (pode salvar o rascunho e completar depois)'));
        if (kind === 'product' && !(pick && pick.id)) return toastError(new Error('Escolha a peça na lista do estoque'));
        busy(e.currentTarget, true);
        try { await load(await post(`/workshop/budgets/${id}/items`, { kind, description: fi.description.value, qty_m: q, price_cents: p, ...(kind === 'product' ? { product_id: pick.id } : pick ? { service_id: pick.id } : {}) })); changed(); $('#obI', el).description.focus(); }
        catch (x) { toastError(x); busy(e.currentTarget, false); }
      };
    }
    const O = $('#obO', el); if (O) O.onclick = () => { d.close(); openOrder && openOrder(B.order.id); };
    const C = $('#obC', el); if (C) C.onclick = async () => { busy(C, true); try { const r = await post(`/workshop/budgets/${id}/convert`); toast(`OS nº ${r.number} gerada`, { tone: 'success' }); changed(); await load(); } catch (x) { toastError(x); busy(C, false); } };
    const Sd = $('#obS', el); if (Sd) Sd.onclick = () => sendFlow();
    const Dd = $('#obD', el); if (Dd) Dd.onclick = () => decideFlow();
    const R = $('#obR', el); if (R) R.onclick = () => rejectFlow();
  }
  function sendFlow() {
    const hasPhone = String(B.customer.phone || '').replace(/\D/g, '').length >= 10;
    const m = modal({ title: 'Enviar para autorização', body: `<form id="sdF" class="form-grid">
      <div class="field full"><span>Como enviar</span><div class="lv-opts"><label class="check"><input type="radio" name="ch" value="whatsapp" checked>WhatsApp</label><label class="check"><input type="radio" name="ch" value="link">Só gerar o link</label></div></div>
      <label class="field full" id="sdP" ${hasPhone ? 'hidden' : ''}><span>WhatsApp do cliente</span><input class="input" name="phone" inputmode="tel" placeholder="(11) 99999-0000"></label>
      <p class="hint full" style="margin:0">O cliente abre o resumo no celular e autoriza item por item. Gerar o link não é aprovação. Se mudar um valor depois, o link antigo deixa de valer.</p></form><div id="sdR"></div>`,
      actions: '<button class="btn secondary" data-close>Fechar</button><button class="btn primary" id="sdOk">Gerar e enviar</button>' });
    const f = $('#sdF', m.el); $$('[name=ch]', f).forEach(r => r.onchange = () => { $('#sdP', m.el).hidden = f.ch.value !== 'whatsapp' || hasPhone; });
    $('#sdOk', m.el).onclick = async e => {
      busy(e.currentTarget, true);
      try { const r = await post(`/workshop/budgets/${id}/send`, { channel: f.ch.value, phone: f.phone.value || null });
        $('#sdR', m.el).innerHTML = `<div class="callout accent" style="margin-top:10px">${icon('link')}<span style="word-break:break-all">${esc(r.link)}</span></div><div class="toolbar" style="margin-top:8px"><button class="btn secondary sm" id="sdCp">${icon('copy')}Copiar link</button>${r.whatsapp ? `<a class="btn primary sm" href="${esc(r.whatsapp)}" target="_blank" rel="noopener">${icon('message-circle')}Abrir WhatsApp</a>` : ''}</div>`;
        $('#sdCp', m.el).onclick = () => navigator.clipboard.writeText(r.link).then(() => toast('Link copiado')).catch(() => toastError(new Error('Não deu para copiar')));
        e.currentTarget.hidden = true; changed(); load(); }
      catch (x) { toastError(x); busy(e.currentTarget, false); }
    };
  }
  function decideFlow() {
    const conv = !!B.order, list = conv ? B.items.filter(i => i.approval === 'pending') : B.items;
    if (!list.length) return toastError(new Error(conv ? 'Nenhum item pendente' : 'Inclua os itens antes'));
    const m = modal({ title: conv ? 'Autorizar complemento' : 'Registrar autorização', body: `<form id="dcF" class="form-grid">
      <div class="full">${list.map(i => `<div class="row" style="gap:8px;align-items:center;padding:6px 0;border-bottom:1px solid var(--border)"><span style="flex:1">${esc(i.description)} <span class="hint">· ${brl(Math.round(i.qty_m * i.price_cents / 1000))}</span></span>
        <select class="select" style="width:auto" data-dc="${i.id}">${opts(conv ? [['approved', 'Autorizado'], ['pending', 'Pendente']] : [['approved', 'Autorizado'], ['declined', 'Recusado'], ['pending', 'Pendente']], 'approved')}</select></div>`).join('')}</div>
      <label class="field"><span>Quem autorizou *</span><input class="input" name="who" maxlength="120" value="${esc(B.customer.name || '')}"></label>
      <label class="field"><span>Como</span><select class="select" name="via">${opts(VIA, 'presencial')}</select></label>
      <p class="hint full" style="margin:0">Fica registrado quem autorizou, como, a versão, os itens e o valor. Só os itens autorizados vão para a OS.</p></form>`,
      actions: `<button class="btn secondary" data-close>Voltar</button>${conv ? '<button class="btn primary" id="dcOk">Autorizar</button>' : '<button class="btn secondary" id="dcOk">Só registrar</button><button class="btn primary" id="dcGo">Registrar autorização e gerar OS</button>'}` });
    const run = async (generate, btn) => {
      const f = $('#dcF', m.el), sel = $$('[data-dc]', m.el).map(s => [s.dataset.dc, s.value]);
      const approve = sel.filter(x => x[1] === 'approved').map(x => x[0]), keep = sel.filter(x => x[1] === 'pending').map(x => x[0]);
      if (!approve.length) return toastError(new Error('Marque ao menos um item autorizado (ou registre a recusa)'));
      if (f.who.value.trim().length < 2) return toastError(new Error('Diga quem autorizou'));
      busy(btn, true);
      try { const r = await post(`/workshop/budgets/${id}/decide`, { approve, keep, who: f.who.value, via: f.via.value, generate });
        m.close(); toast(r.order ? `Autorizado · OS nº ${r.order.number} ${r.order.already ? 'já existia' : 'gerada'}` : r.complement ? `${r.complement} item(ns) entraram na OS` : 'Autorização registrada', { tone: 'success' }); changed(); load(r.budget || undefined); }
      catch (x) { toastError(x); busy(btn, false); }
    };
    $('#dcOk', m.el).onclick = e => run(false, e.currentTarget);
    const g = $('#dcGo', m.el); if (g) g.onclick = e => run(true, e.currentTarget);
  }
  function rejectFlow() {
    const m = modal({ title: 'Registrar recusa', size: 'sm', body: `<form id="rjF" class="form-grid"><label class="field full"><span>Quem recusou *</span><input class="input" name="who" maxlength="120" value="${esc(B.customer.name || '')}"></label>
      <label class="field full"><span>Como</span><select class="select" name="via">${opts(VIA, 'presencial')}</select></label><label class="field full"><span>Motivo</span><input class="input" name="reason" maxlength="500"></label></form>`,
      actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn primary" id="rjOk">Registrar recusa</button>' });
    $('#rjOk', m.el).onclick = async e => { const f = $('#rjF', m.el); busy(e.currentTarget, true);
      try { await load(await post(`/workshop/budgets/${id}/reject`, { who: f.who.value, via: f.via.value, reason: f.reason.value })); m.close(); toast('Recusa registrada'); changed(); } catch (x) { toastError(x); busy(e.currentTarget, false); } };
  }
  await load();
}

/* ---------- lista "Orçamentos" (aba da oficina) ---------- */
export async function budgetsPanel(box, app, openOrder, canManage) {
  box.innerHTML = '<div id="orcl"></div>';
  let LV = null;
  const reload = () => LV && LV.reload({ keep: true });
  LV = listView($('#orcl', box), {
    filters: [{ id: 'status', label: 'Situação', type: 'radio', options: [['open', 'Em aberto'], ['draft', 'Rascunho'], ['awaiting', 'Aguardando resposta'], ['approved', 'Autorizados (sem OS)'], ['converted', 'Viraram OS'], ['rejected', 'Recusados'], ['canceled', 'Cancelados'], ['all', 'Todos']], def: 'open' }],
    search: { id: 'q', placeholder: 'Nº, placa, carro ou cliente' }, state: { page: 1 },
    load: async L => {
      const r = await get(`/workshop/budgets?status=${L.status}&q=${encodeURIComponent(L.q || '')}&page=${L.page || 1}`);
      const html = r.rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Orçamento</th><th>Carro</th><th>Situação</th><th class="r">Total</th></tr></thead><tbody>
        ${r.rows.map(b => `<tr class="click" data-id="${b.id}" tabindex="0"><td><b style="font-weight:550">nº ${b.number}</b><div class="hint">${esc(b.customer)} · ${fmtDateTime(b.updated_at)}</div></td>
          <td>${badge(b.plate || '—', 'accent')} <span class="hint">${esc(b.car || '')}${b.photos ? ` · ${b.photos} foto(s)` : ''}${b.pending_photos ? ` · ${b.pending_photos} pendente(s)` : ''}</span></td>
          <td>${badge(b.status_label, b.order_id ? 'accent' : TONE[b.status])}</td><td class="r num">${b.order_id && b.approved_total_cents !== null ? `${brl(b.approved_total_cents)}<div class="hint">autorizado de ${brl(b.total_cents)}</div>` : brl(b.total_cents)}</td></tr>`).join('')}</tbody></table></div>
        ${r.pages > 1 ? `<div class="pager"><span>Página ${r.page} de ${r.pages}</span><button class="btn secondary sm" data-pg="-1" ${r.page <= 1 ? 'disabled' : ''}>Anterior</button><button class="btn secondary sm" data-pg="1" ${r.page >= r.pages ? 'disabled' : ''}>Próxima</button></div>` : ''}`
        : empty('file-text', L.q || L.status !== 'open' ? 'Nenhum orçamento encontrado' : 'Nenhum orçamento em aberto', 'Receba o carro com nome, placa, km e fotos; monte os valores e gere a OS depois da autorização.');
      return { html, rows: r.rows, info: [['Orçamentos', r.total], ['Total desta página', brl(r.rows.reduce((a, x) => a + x.total_cents, 0))]] };
    },
  });
  const el = $('#orcl', box);
  el.addEventListener('click', e => {
    if (e.target.closest('#orcN')) return openNewBudget(app, reload, openOrder);
    const pg = e.target.closest('[data-pg]'); if (pg) { LV.S.page = Math.max(1, (LV.S.page || 1) + Number(pg.dataset.pg)); LV.reload({ keep: true }); return; }
    const tr = e.target.closest('tr[data-id]'); if (tr && !e.target.closest('input,button,label')) openBudget(app, tr.dataset.id, reload, openOrder);
  });
  el.addEventListener('keydown', e => { const tr = e.target.closest('tr[data-id]'); if (tr && e.key === 'Enter') openBudget(app, tr.dataset.id, reload, openOrder); });
  await LV.reload();
  return LV;
}
