// Perfil Lojista de vestuário (abas do PDV): Hoje, Grade de produtos e Trocas. O modelo é cadastrado uma vez e
// vira uma variante por cor e tamanho; o recebimento é em grade (divergência corrigida variante a variante) e a
// troca entrega o SKU correto com a diferença de preço acertada no caixa.
import { get, post, put } from '../api.js';
import { $, $$, esc, icon, errorBox, skeleton, drawer, modal, toast, toastError, busy, opts, badge, fmtDateFull, fmtDateTime, localToday } from '../ui.js';

const brl = c => (c === null || c === undefined ? '—' : (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
const un = q => (q / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
const money = v => { let s = String(v ?? '').replace(/[R$\s]/g, '').trim(); if (!s) return null; if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.'); if (!/^\d+(\.\d{1,2})?$/.test(s)) return NaN; const [i, d = ''] = s.split('.'); return Number(i) * 100 + Number((d + '00').slice(0, 2)); };
const int = v => { const s = String(v ?? '').trim(); if (!s) return 0; return /^\d+$/.test(s) ? Number(s) : NaN; };
const newRef = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2, 12));
const changed = () => window.dispatchEvent(new CustomEvent('bout:data'));
const list = v => String(v || '').split(/[,;\n]/).map(s => s.trim()).filter(Boolean);
let AS = null;
async function setup(force) { if (!AS || force) AS = await get('/apparel/setup'); return AS; }
const readData = file => new Promise((res, rej) => { const r = new FileReader(); r.onerror = () => rej(new Error('Não foi possível ler a foto')); r.onload = () => res(String(r.result)); r.readAsDataURL(file); });
const open = (el, fn) => { el.onclick = fn; el.onkeydown = e => { if (e.key === 'Enter') fn(); }; };

/* ---------- Painel Hoje ---------- */
export async function hoje(box, X) {
  const [S, r] = await Promise.all([setup(true), get('/apparel/today')]), I = r.indicator;
  const sec = (t, n, body) => `<section class="card"><div class="card-h"><h3>${t}</h3><span class="hint">${n}</span></div>${body}</section>`;
  box.innerHTML = `<div class="grid g4" style="margin-bottom:16px">
      <div class="card kpi"><div class="l">${icon('wallet')}Vendas do turno</div><div class="v num">${r.shift ? `${r.shift.sales} · ${brl(r.shift.total_cents)}` : 'caixa fechado'}</div></div>
      <button class="card kpi" id="vtI" style="text-align:left;cursor:pointer"><div class="l">${icon('bar-chart')}Peças vendidas no mês</div><div class="v num">${I.base || un(I.total_m)}</div></button>
      <div class="card kpi"><div class="l">${icon('alert-triangle')}Variantes em ruptura</div><div class="v num ${r.rupture.length ? 'dn' : ''}">${r.rupture.length}</div></div>
      <div class="card kpi"><div class="l">${icon('rotate-ccw')}Trocas hoje</div><div class="v num">${r.exchanges.length}</div></div></div>
    <div class="stack">
      ${S.can.sell ? `<section class="card"><div class="row" style="flex-wrap:wrap;gap:8px"><button class="btn primary" data-vgo="vender">${icon('scan-barcode')}Vender</button><button class="btn secondary" id="vtX">${icon('rotate-ccw')}Nova troca</button>${S.can.stock ? `<button class="btn secondary" id="vtM">${icon('plus')}Cadastrar modelo</button>` : ''}</div></section>` : ''}
      ${r.divergent.length ? sec('Recebimentos com divergência', r.divergent.length, r.divergent.map(d => `<div class="hc-rec click" data-rc="${d.receipt_id}" tabindex="0" style="cursor:pointer"><div class="row" style="flex-wrap:wrap;gap:8px;align-items:center"><b>${esc(d.model)}</b>${badge(`${d.color} ${d.size}`, 'accent')}${badge('Divergente', 'destructive')}</div><div class="hint">Recebimento nº ${d.number} · esperado ${un(d.expected_m)}, contado ${un(d.counted_m)}${S.can.approve ? ' · toque para autorizar' : ' · aguardando o gestor'}</div></div>`).join('')) : ''}
      ${sec('Variantes em ruptura', r.rupture.length, r.rupture.length ? r.rupture.slice(0, 40).map(v => `<div class="hc-rec click" data-md="${v.model_id}" tabindex="0" style="cursor:pointer"><div class="row" style="flex-wrap:wrap;gap:8px;align-items:center"><b>${esc(v.model)}</b>${badge(`${v.color} ${v.size}`, 'accent')}${badge('Sem saldo', 'destructive')}</div><div class="hint">${esc(v.sku)}${v.model_has_stock ? ' · o modelo ainda tem saldo em outras cores e tamanhos' : ' · modelo todo sem saldo'}</div></div>`).join('') : '<p class="hint">Nenhuma variante sem saldo.</p>')}
      ${sec('Trocas de hoje', r.exchanges.length, r.exchanges.length ? r.exchanges.map(e => `<div class="hc-rec"><div class="row" style="flex-wrap:wrap;gap:8px;align-items:center"><b>Troca nº ${e.number}</b><span>${esc(e.model || '')}</span>${badge(`${e.rc} ${e.rs} → ${e.nc} ${e.ns}`, 'accent')}</div><div class="hint">${esc(e.reason)} · ${e.diff_cents ? (e.diff_cents > 0 ? 'cliente pagou ' : 'devolvido ') + brl(Math.abs(e.diff_cents)) + ' · ' : ''}${fmtDateTime(e.created_at)}</div></div>`).join('') : '<p class="hint">Nenhuma troca hoje.</p>')}
    </div>`;
  $$('[data-vgo]', box).forEach(b => b.onclick = () => X.go(b.dataset.vgo));
  $$('[data-rc]', box).forEach(el => open(el, () => openReceipt(el.dataset.rc, X)));
  $$('[data-md]', box).forEach(el => open(el, () => openModel(el.dataset.md, X)));
  const x = $('#vtX', box); if (x) x.onclick = () => exchangeModal(X);
  const m = $('#vtM', box); if (m) m.onclick = () => modelForm(X);
  $('#vtI', box).onclick = () => indicatorModal(S, X);
}
function indicatorModal(S, X) {
  const t = localToday(); let from = t.slice(0, 8) + '01', to = t, unit = '';
  const m = modal({ title: 'Unidades vendidas por cor e tamanho', size: 'lg', body: `<div class="toolbar"><label class="field"><span>De</span><input class="input" type="date" id="iF" value="${from}"></label><label class="field"><span>Até</span><input class="input" type="date" id="iT" value="${to}"></label>
      ${S.units.length > 1 ? `<label class="field"><span>Unidade</span><select class="select" id="iU">${opts([['', 'Todas'], ...S.units.map(u => [u.id, u.name])], '')}</select></label>` : ''}</div><div id="iB">${skeleton(3)}</div>`, actions: '<button class="btn secondary" data-close>Fechar</button>' });
  const B = $('#iB', m.el);
  const draw = async () => {
    try { const r = await get(`/apparel/indicator?from=${from}&to=${to}${unit ? '&unit=' + unit : ''}`);
      B.innerHTML = r.base ? `<p><b class="num" style="font-size:20px">${r.base}</b></p><p class="hint">Nenhuma venda ou troca de peças com grade entre ${fmtDateFull(r.from)} e ${fmtDateFull(r.to)}.</p>`
        : `<p style="margin:0 0 8px"><b class="num" style="font-size:20px">${un(r.total_m)} peça(s)</b> <span class="hint">em ${r.records} registro(s) de venda e troca · ${fmtDateFull(r.from)} a ${fmtDateFull(r.to)}</span></p>
          <div class="list">${r.cells.map(c => `<div style="flex-wrap:wrap"><span class="t1" style="white-space:normal">${badge(`${c.color} ${c.size}`, 'accent')} <span class="hint">${c.sources.map(s => s.kind === 'sale' ? `<a href="#" data-sl="${s.id}">venda nº ${s.number}</a>` : `troca nº ${s.number}`).join(', ')}</span></span><b class="num">${un(c.units_m)}</b></div>`).join('')}</div>`;
      $$('[data-sl]', B).forEach(a => a.onclick = e => { e.preventDefault(); m.close(); X.openSale(a.dataset.sl); }); }
    catch (x) { B.innerHTML = errorBox(x, false); }
  };
  $('#iF', m.el).onchange = e => { from = e.target.value; draw(); }; $('#iT', m.el).onchange = e => { to = e.target.value; draw(); };
  const u = $('#iU', m.el); if (u) u.onchange = e => { unit = e.target.value; draw(); };
  draw();
}

/* ---------- Grade de produtos ---------- */
export async function grade(box, X) {
  const S = await setup();
  const r = await get('/apparel/models?q=' + encodeURIComponent(X.state.q || ''));
  box.innerHTML = `<div class="toolbar"><input class="input" type="search" id="vq" placeholder="Modelo, referência ou categoria" value="${esc(X.state.q || '')}"><span class="grow"></span>${S.can.stock ? `<button class="btn primary sm" id="vtM">${icon('plus')}Cadastrar modelo</button>` : ''}</div>
    ${r.rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Modelo</th><th class="hm">Cores</th><th class="hm">Tamanhos</th><th class="r">Saldo</th><th class="r">Ruptura</th><th class="r hm">Preço</th></tr></thead><tbody>
      ${r.rows.map(m => `<tr class="click" data-md="${m.id}" tabindex="0"><td><b style="font-weight:550">${esc(m.name)}</b><div class="hint">${esc(m.ref_code)}${m.category ? ' · ' + esc(m.category) : ''}</div></td><td class="hm">${esc(m.colors.join(', '))}</td><td class="hm">${esc(m.sizes.join(', '))}</td><td class="r num">${un(m.total_m)}</td><td class="r">${m.rupture ? badge(String(m.rupture), 'destructive') : '—'}</td><td class="r num hm">${brl(m.price_cents)}</td></tr>`).join('')}</tbody></table></div>`
      : `<section class="card"><p class="hint">${X.state.q ? 'Nenhum modelo encontrado.' : 'Nenhum modelo ainda.' + (S.can.stock ? ' Cadastre o modelo uma vez com as cores e os tamanhos: cada combinação vira uma variante com SKU e código de barras.' : '')}</p></section>`}`;
  let tm; $('#vq', box).oninput = e => { clearTimeout(tm); tm = setTimeout(() => { X.state.q = e.target.value.trim(); grade(box, X).then(() => { const i = $('#vq', box); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }); }, 300); };
  $$('[data-md]', box).forEach(el => open(el, () => openModel(el.dataset.md, X)));
  const m = $('#vtM', box); if (m) m.onclick = () => modelForm(X);
}
function modelForm(X) {
  const m = modal({ title: 'Cadastrar modelo', body: `<form id="mdF" class="form-grid" novalidate>
      <label class="field full"><span>Modelo *</span><input class="input" name="name" maxlength="120" placeholder="Ex.: Camiseta básica"></label>
      <label class="field"><span>Referência *</span><input class="input" name="ref_code" maxlength="30" placeholder="Ex.: CAM01"></label><label class="field"><span>Categoria</span><input class="input" name="category" maxlength="60"></label>
      <label class="field"><span>Preço de venda (R$) *</span><input class="input num" name="price" inputmode="decimal"></label><label class="field"><span>Custo (R$)</span><input class="input num" name="cost" inputmode="decimal"></label>
      <label class="field full"><span>Cores (separe por vírgula) *</span><input class="input" name="colors" placeholder="Azul, Preta, Branca"></label>
      <label class="field full"><span>Tamanhos (separe por vírgula) *</span><input class="input" name="sizes" placeholder="P, M, G, GG"></label>
      <label class="field full"><span>Foto do modelo (opcional)</span><input type="file" name="photo" accept="image/jpeg,image/png,image/webp"></label>
      <p class="hint full" id="mdN" style="margin:0"></p></form>`, actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Cadastrar e gerar grade</button>' });
  const f = $('#mdF', m.el), n = () => { const c = list(f.colors.value).length, s = list(f.sizes.value).length; $('#mdN', m.el).textContent = c && s ? `${c} cor(es) × ${s} tamanho(s) = ${c * s} variante(s), cada uma com SKU próprio.` : ''; };
  f.colors.oninput = f.sizes.oninput = n;
  $('[data-ok]', m.el).onclick = async e => {
    const btn = e.currentTarget, price = money(f.price.value), cost = money(f.cost.value);
    if (!f.name.value.trim() || !f.ref_code.value.trim()) return toast('Preencha modelo e referência', { tone: 'error' });
    if (price === null || Number.isNaN(price) || Number.isNaN(cost)) return toast('Preço inválido', { tone: 'error' });
    if (!list(f.colors.value).length || !list(f.sizes.value).length) return toast('Informe cores e tamanhos', { tone: 'error' });
    let photo = null; const fl = f.photo.files[0]; if (fl) { if (fl.size > 2 * 1024 * 1024) return toast('Foto maior que 2 MB', { tone: 'error' }); try { photo = await readData(fl); } catch (x) { return toastError(x); } }
    busy(btn, true);
    try { const r = await post('/apparel/models', { name: f.name.value, ref_code: f.ref_code.value, category: f.category.value, price_cents: price, cost_cents: cost || 0, colors: list(f.colors.value), sizes: list(f.sizes.value), photo });
      m.close(); toast(`Modelo cadastrado com ${r.variants} variante(s)`); changed(); X.refresh(); openModel(r.id, X); }
    catch (x) { toastError(x); } finally { if (btn.isConnected) busy(btn, false); }
  };
}
export async function openModel(id, X) {
  const S = await setup();
  const d = drawer({ title: 'Modelo', body: skeleton(5) }); const body = $('.drawer-b', d.el), title = $('.drawer-h h2', d.el);
  async function load() {
    let m; try { m = await get('/apparel/models/' + id); } catch (e) { body.innerHTML = errorBox(e, false); return; }
    title.textContent = `${m.ref_code} · ${m.name}`;
    const cell = (c, s) => m.variants.find(v => v.color === c && v.size === s);
    body.innerHTML = `<div class="stack">
      <div class="row" style="flex-wrap:wrap;gap:8px;align-items:center">${badge(`${un(m.total_m)} em estoque`, m.total_m > 0 ? 'success' : 'destructive')}${m.rupture ? badge(`${m.rupture} variante(s) sem saldo`, 'destructive') : ''}<span class="hint">${brl(m.price_cents)}${m.cost_cents !== undefined ? ' · custo ' + brl(m.cost_cents) : ''}${m.category ? ' · ' + esc(m.category) : ''}</span>${m.has_photo ? `<button class="btn secondary sm" id="mdP">${icon('camera')}Ver foto</button>` : ''}</div>
      <section class="card"><div class="card-h"><h3>Grade (saldo disponível)</h3></div>
        <div class="table-wrap"><table class="t"><thead><tr><th>Cor</th>${m.sizes.map(s => `<th class="r">${esc(s)}</th>`).join('')}</tr></thead><tbody>
          ${m.colors.map(c => `<tr><td><b>${esc(c)}</b></td>${m.sizes.map(s => { const v = cell(c, s); return v ? `<td class="r num ${v.available_m <= 0 ? 'dn' : ''}">${S.can.stock ? `<a href="#" data-vv="${v.id}" title="${esc(v.sku)}${v.barcode ? ' · ' + esc(v.barcode) : ''}">${un(v.available_m)}</a>` : un(v.available_m)}</td>` : '<td class="r hint">—</td>'; }).join('')}</tr>`).join('')}
        </tbody></table></div>
        ${S.can.stock ? `<div class="row" style="flex-wrap:wrap;gap:8px;margin-top:10px"><button class="btn primary sm" id="mdR">${icon('package')}Receber em grade</button><button class="btn secondary sm" id="mdV">${icon('plus')}Nova cor ou tamanho</button></div><p class="hint" style="margin:6px 0 0">Toque no número para ver o SKU, o código de barras e o preço da variante.</p>` : ''}</section>
      <section class="card"><div class="card-h"><h3>Recebimentos</h3></div>
        ${m.receipts.length ? m.receipts.map(r => `<div class="hc-rec click" data-rc="${r.id}" tabindex="0" style="cursor:pointer"><div class="row" style="flex-wrap:wrap;gap:8px;align-items:center"><b>Recebimento nº ${r.number}</b>${badge(r.status === 'done' ? 'Concluído' : `${r.divergent} divergente(s)`, r.status === 'done' ? 'success' : 'destructive')}</div><div class="hint">${esc(r.author || '')} · ${fmtDateTime(r.created_at)}${r.note ? ' · ' + esc(r.note) : ''}</div></div>`).join('') : '<p class="hint">Nenhum recebimento ainda.</p>'}</section>
    </div>`;
    const ph = $('#mdP', body); if (ph) ph.onclick = async () => { busy(ph, true); try { const p = await get(`/apparel/models/${id}/photo`); modal({ title: m.name, body: `<img src="data:${esc(p.mime)};base64,${p.data}" alt="${esc(m.name)}" style="max-width:100%;border-radius:12px">`, actions: '<button class="btn secondary" data-close>Fechar</button>' }); } catch (x) { toastError(x); } finally { busy(ph, false); } };
    $$('[data-rc]', body).forEach(el => open(el, () => openReceipt(el.dataset.rc, { refresh: () => { load(); X.refresh(); } })));
    const rb = $('#mdR', body); if (rb) rb.onclick = () => receiptForm(m, () => { load(); X.refresh(); });
    const vb = $('#mdV', body); if (vb) vb.onclick = () => {
      const mm = modal({ title: 'Nova cor ou tamanho', size: 'sm', body: `<form id="nvF" class="form-grid" novalidate><label class="field"><span>Cor</span><input class="input" name="color" maxlength="40" list="nvC"><datalist id="nvC">${m.colors.map(c => `<option value="${esc(c)}">`).join('')}</datalist></label><label class="field"><span>Tamanho</span><input class="input" name="size" maxlength="12"></label><label class="field full"><span>Código de barras</span><input class="input" name="barcode" maxlength="60"></label></form>`, actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Incluir</button>' });
      $('[data-ok]', mm.el).onclick = async e => { const f = $('#nvF', mm.el), btn = e.currentTarget; busy(btn, true); try { await post(`/apparel/models/${id}/variants`, { color: f.color.value, size: f.size.value, barcode: f.barcode.value || null }); mm.close(); toast('Variante incluída'); changed(); load(); X.refresh(); } catch (x) { toastError(x); } finally { if (btn.isConnected) busy(btn, false); } };
    };
    $$('[data-vv]', body).forEach(a => a.onclick = e => {
      e.preventDefault(); const v = m.variants.find(x => x.id === a.dataset.vv);
      const mm = modal({ title: `${v.color} ${v.size}`, size: 'sm', body: `<form id="vvF" class="form-grid" novalidate><p class="full hint" style="margin:0">SKU ${esc(v.sku)} · saldo ${un(v.qty_m)}${v.avg_cost_cents !== undefined ? ' · custo médio ' + brl(v.avg_cost_cents) : ''}</p><label class="field full"><span>Código de barras</span><input class="input" name="barcode" maxlength="60" value="${esc(v.barcode || '')}"></label><label class="field full"><span>Preço (R$)</span><input class="input num" name="price" value="${((v.price_cents || 0) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}"></label></form>`, actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Salvar</button>' });
      $('[data-ok]', mm.el).onclick = async ev => { const f = $('#vvF', mm.el), p = money(f.price.value), btn = ev.currentTarget; if (p === null || Number.isNaN(p)) return toast('Preço inválido', { tone: 'error' }); busy(btn, true); try { await put(`/apparel/variants/${v.id}`, { barcode: f.barcode.value || null, price_cents: p }); mm.close(); toast('Variante salva'); load(); } catch (x) { toastError(x); } finally { if (btn.isConnected) busy(btn, false); } };
    });
  }
  await load();
}
function receiptForm(m, after) {
  const ref = newRef();   // mesma referência até dar certo: repetir não lança duas vezes
  const mm = modal({ title: `Receber em grade · ${m.ref_code}`, size: 'lg', body: `<form id="rcF" novalidate><p class="hint" style="margin:0 0 8px">Para cada cor e tamanho: quanto a nota diz (esperado) e quanto chegou (contado). Se bater, entra no estoque; se não, fica como divergência para o gestor autorizar.</p>
      <div class="table-wrap"><table class="t"><thead><tr><th>Variante</th><th class="r">Esperado</th><th class="r">Contado</th></tr></thead><tbody>
        ${m.variants.slice().sort((a, b) => a.color.localeCompare(b.color, 'pt-BR')).map(v => `<tr><td>${esc(v.color)} ${esc(v.size)}</td><td class="r"><input class="input num" data-e="${v.id}" inputmode="numeric" style="width:80px;text-align:right"></td><td class="r"><input class="input num" data-c="${v.id}" inputmode="numeric" style="width:80px;text-align:right"></td></tr>`).join('')}
      </tbody></table></div><label class="field" style="margin-top:10px"><span>Nota fiscal / observação</span><input class="input" name="note" maxlength="300"></label></form>`,
    actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Confirmar recebimento</button>' });
  $$('[data-e]', mm.el).forEach(i => i.onchange = () => { const c = $(`[data-c="${i.dataset.e}"]`, mm.el); if (!c.value) c.value = i.value; });
  $('[data-ok]', mm.el).onclick = async e => {
    const btn = e.currentTarget, lines = [];
    for (const v of m.variants) { const ex = int($(`[data-e="${v.id}"]`, mm.el).value), c = int($(`[data-c="${v.id}"]`, mm.el).value); if (Number.isNaN(ex) || Number.isNaN(c)) return toast(`Quantidade inválida em ${v.color} ${v.size}`, { tone: 'error' }); if (ex || c) lines.push({ product_id: v.id, expected_m: ex * 1000, counted_m: c * 1000 }); }
    if (!lines.length) return toast('Informe as quantidades', { tone: 'error' });
    busy(btn, true);
    try { const r = await post('/apparel/receipts', { model_id: m.id, client_ref: ref, lines, note: $('#rcF', mm.el).note.value });
      const dv = r.lines.filter(l => l.status === 'divergent').length; mm.close(); toast(dv ? `Recebido · ${dv} variante(s) com divergência aguardando o gestor` : 'Recebido sem divergência', { tone: dv ? 'error' : 'success', timeout: 6000 }); changed(); after(); }
    catch (x) { toastError(x); } finally { if (btn.isConnected) busy(btn, false); }
  };
}
export async function openReceipt(id, X) {
  const S = await setup();
  const d = drawer({ title: 'Recebimento', body: skeleton(4) }); const body = $('.drawer-b', d.el), title = $('.drawer-h h2', d.el);
  async function load() {
    let r; try { r = await get('/apparel/receipts/' + id); } catch (e) { body.innerHTML = errorBox(e, false); return; }
    title.textContent = `Recebimento nº ${r.number} · ${r.model.ref_code || ''}`;
    body.innerHTML = `<div class="stack"><div class="row" style="flex-wrap:wrap;gap:8px;align-items:center">${badge(r.status === 'done' ? 'Concluído' : 'Com divergência', r.status === 'done' ? 'success' : 'destructive')}<span class="hint">${esc(r.model.name || '')} · ${fmtDateTime(r.created_at)}${r.note ? ' · ' + esc(r.note) : ''}</span></div>
      <section class="card">${r.lines.map(l => `<div class="hc-rec"><div class="row" style="flex-wrap:wrap;gap:8px;align-items:center">${badge(`${l.color} ${l.size}`, 'accent')}${badge({ ok: 'Conferido', divergent: 'Divergente', corrected: 'Corrigido' }[l.status], { ok: 'success', divergent: 'destructive', corrected: 'warning' }[l.status])}<span class="num">esperado ${un(l.expected_m)} · contado ${un(l.counted_m)} · entrou ${un(l.applied_m)}</span></div>
        ${l.status === 'corrected' ? `<div class="hint">Autorizado por ${esc(l.resolved_by_name || '')} · ${fmtDateTime(l.resolved_at)} · ${esc(l.resolve_note || '')}</div>` : ''}
        ${l.status === 'divergent' && S.can.approve ? `<div class="row" style="flex-wrap:wrap;gap:8px;margin-top:6px"><input class="input num" data-q="${l.id}" value="${un(l.counted_m)}" inputmode="numeric" style="width:90px"><input class="input" data-n="${l.id}" maxlength="300" placeholder="Motivo (ex.: faltou 1 na caixa)" style="flex:1;min-width:160px"><button class="btn primary sm" data-fx="${l.id}">Autorizar só esta variante</button></div>` : l.status === 'divergent' ? '<div class="hint">Aguardando o gestor autorizar.</div>' : ''}</div>`).join('')}</section></div>`;
    $$('[data-fx]', body).forEach(b => b.onclick = async () => {
      const q = int($(`[data-q="${b.dataset.fx}"]`, body).value), n = $(`[data-n="${b.dataset.fx}"]`, body).value.trim();
      if (Number.isNaN(q)) return toast('Quantidade inválida', { tone: 'error' }); if (!n) return toast('Conte o motivo', { tone: 'error' });
      busy(b, true); try { await post(`/apparel/receipt-lines/${b.dataset.fx}/resolve`, { qty_m: q * 1000, note: n }); toast('Variante corrigida; as demais não mudaram'); changed(); await load(); X.refresh(); } catch (x) { toastError(x); } finally { if (b.isConnected) busy(b, false); }
    });
  }
  await load();
}

/* ---------- Trocas ---------- */
export async function trocas(box, X) {
  const S = await setup(), t = localToday(), from = X.state.from || t, to = X.state.to || t;
  const r = await get(`/apparel/exchanges?from=${from}&to=${to}`);
  box.innerHTML = `<div class="toolbar"><label class="field"><span>De</span><input class="input" type="date" id="xf" value="${from}"></label><label class="field"><span>Até</span><input class="input" type="date" id="xt" value="${to}"></label><span class="grow"></span>${S.can.sell ? `<button class="btn primary sm" id="vtX">${icon('rotate-ccw')}Nova troca</button>` : ''}</div>
    ${r.rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Nº</th><th>Troca</th><th class="hm">Motivo</th><th class="r">Diferença</th></tr></thead><tbody>${r.rows.map(e => `<tr><td class="num">${e.number}</td><td><b style="font-weight:550">${esc(e.model || '')}</b><div class="hint">${esc(e.returned_color)} ${esc(e.returned_size)} → ${esc(e.new_color)} ${esc(e.new_size)} · ${un(e.qty_m)} un${e.sale_number ? ' · venda nº ' + e.sale_number : ''} · ${esc(e.author || '')} · ${fmtDateTime(e.created_at)}</div></td><td class="hm">${esc(e.reason)}</td><td class="r num">${e.diff_cents ? (e.diff_cents > 0 ? '+ ' : '− ') + brl(Math.abs(e.diff_cents)) : '—'}</td></tr>`).join('')}</tbody></table></div>`
      : '<section class="card"><p class="hint">Nenhuma troca no período.</p></section>'}`;
  $('#xf', box).onchange = e => { X.state.from = e.target.value; X.refresh(); }; $('#xt', box).onchange = e => { X.state.to = e.target.value; X.refresh(); };
  const x = $('#vtX', box); if (x) x.onclick = () => exchangeModal(X);
}
// Troca pelo SKU correto: escolhe o modelo, a variante que volta e a que sai; mostra a diferença antes de confirmar
async function exchangeModal(X) {
  const S = await setup(); let models; try { models = (await get('/apparel/models')).rows; } catch (x) { return toastError(x); }
  if (!models.length) return toast('Cadastre um modelo primeiro', { tone: 'error' });
  const ref = newRef(); let M = null;
  const mm = modal({ title: 'Troca', body: `<form id="exF" class="form-grid" novalidate>
      <label class="field full"><span>Modelo</span><select class="select" name="model">${opts([['', 'Escolha'], ...models.map(m => [m.id, `${m.ref_code} · ${m.name}`])], '')}</select></label>
      <label class="field"><span>Volta (cor e tamanho)</span><select class="select" name="back" disabled></select></label><label class="field"><span>Sai (cor e tamanho)</span><select class="select" name="out" disabled></select></label>
      <label class="field"><span>Nº da venda (opcional)</span><input class="input num" name="sale" inputmode="numeric"></label><label class="field"><span>Quantidade</span><input class="input num" name="qty" inputmode="numeric" value="1"></label>
      <label class="field full"><span>Motivo da troca *</span><input class="input" name="reason" maxlength="300" placeholder="Ex.: ficou apertada"></label>
      <p class="full" id="exD" style="margin:0"></p>
      <label class="field full" id="exMw" hidden><span>Acerto da diferença</span><select class="select" name="method"></select></label></form>`,
    actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Confirmar troca</button>' });
  const f = $('#exF', mm.el);
  const calc = () => {
    if (!M || !f.back.value || !f.out.value) { $('#exD', mm.el).textContent = ''; $('#exMw', mm.el).hidden = true; return 0; }
    const b = M.variants.find(v => v.id === f.back.value), o = M.variants.find(v => v.id === f.out.value), q = int(f.qty.value) || 1, diff = ((o.price_cents || 0) - (b.price_cents || 0)) * q;
    $('#exD', mm.el).innerHTML = `${o.available_m <= 0 ? `<span class="dn">${esc(o.color)} ${esc(o.size)} está sem saldo.</span> ` : ''}${diff > 0 ? `Cliente paga <b>${brl(diff)}</b>` : diff < 0 ? `Devolver <b>${brl(-diff)}</b> ao cliente` : 'Sem diferença de preço'}${f.sale.value ? ' (calculado pelo preço da venda ao confirmar)' : ''}.`;
    $('#exMw', mm.el).hidden = !diff; f.method.innerHTML = opts(Object.entries(S.methods).filter(([k]) => diff > 0 ? k !== 'credit_note' : true), 'cash'); return diff;
  };
  f.model.onchange = async () => {
    M = null; f.back.disabled = f.out.disabled = true; if (!f.model.value) return calc();
    try { M = await get('/apparel/models/' + f.model.value); const o = M.variants.map(v => [v.id, `${v.color} ${v.size} · ${un(v.available_m)} disp. · ${brl(v.price_cents)}`]);
      f.back.innerHTML = opts([['', 'Escolha'], ...o], ''); f.out.innerHTML = opts([['', 'Escolha'], ...o], ''); f.back.disabled = f.out.disabled = false; } catch (x) { toastError(x); }
    calc();
  };
  f.back.onchange = f.out.onchange = f.qty.oninput = f.sale.oninput = calc;
  $('[data-ok]', mm.el).onclick = async e => {
    const btn = e.currentTarget; if (!M || !f.back.value || !f.out.value) return toast('Escolha o que volta e o que sai', { tone: 'error' });
    if (f.back.value === f.out.value) return toast('Escolha uma variante diferente', { tone: 'error' }); if (!f.reason.value.trim()) return toast('Informe o motivo da troca', { tone: 'error' });
    const q = int(f.qty.value) || 1; busy(btn, true);
    try { const r = await post('/apparel/exchanges', { client_ref: ref, returned_product_id: f.back.value, new_product_id: f.out.value, qty_m: q * 1000, reason: f.reason.value, sale_number: f.sale.value ? Number(f.sale.value) : null, diff_method: f.method.value || null });
      mm.close(); toast(`Troca nº ${r.number} registrada · ${r.message}`, { timeout: 7000 }); changed(); X.refreshState && X.refreshState(); X.refresh(); }
    catch (x) { toastError(x); } finally { if (btn.isConnected) busy(btn, false); }
  };
}
