// Aprovação de orçamento pelo cliente (sem login): vê serviços, produtos e total; aprova com o nome ou recusa com motivo.
const token = location.pathname.split('/').filter(Boolean)[1];
const root = document.getElementById('ag');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const brl = c => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const fq = q => (q / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
const fd = d => (d ? d.split('-').reverse().join('/') : '');
// /os/:token = orçamento dentro da OS; /orc/:token = orçamento da oficina antes da OS (mesma página)
const BUDGET = location.pathname.startsWith('/orc/');
const API = (BUDGET ? '/api/public/orc/' : '/api/public/os/') + token;
async function call(path, body) {
  let r; try { r = await fetch(path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}); }
  catch (e) { throw new Error('Sem conexão. Verifique a internet e tente de novo.'); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.erro || 'Não foi possível concluir.');
  return d;
}
function brand(hex) {
  if (!/^#[0-9a-fA-F]{6}$/.test(hex || '')) return;
  const n = parseInt(hex.slice(1), 16), lum = (0.2126 * (n >> 16) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
  document.documentElement.style.setProperty('--brand', hex); document.documentElement.style.setProperty('--on-brand', lum > 0.6 ? '#141414' : '#ffffff');
}
const MSG = { approved: ['✓', 'Orçamento aprovado', 'Obrigado! A empresa já foi avisada e vai seguir com o serviço.'], rejected: ['✕', 'Orçamento recusado', 'Sua resposta foi enviada para a empresa.'] };
let typed = '', pick = null;   // itens que o cliente autoriza (todos marcados no início)
const lineOf = i => Math.round(i.qty_m * i.price_cents / 1000);
function draw(I, err = '') {
  brand(I.primary);
  const head = `<div class="ag-head">${I.logo ? `<img src="${esc(I.logo)}" alt="">` : `<div class="mk">${esc((I.company || '?')[0])}</div>`}<div><h1>${esc(I.company)}</h1><div class="ag-intro" style="margin:2px 0 0">${BUDGET ? `Orçamento nº ${I.number}` : `Orçamento da OS nº ${I.number}`}</div></div></div>`;
  const done = MSG[I.status], open = I.status === 'awaiting' && !I.expired;
  if (!pick) pick = new Set(I.items.map(i => i.id));
  const sel = I.items.filter(i => pick.has(i.id)).reduce((a, i) => a + lineOf(i), 0), selTotal = Math.max(0, sel - (sel ? I.discount_cents : 0));
  const tag = i => (i.approval === 'approved' ? ' · <b>autorizado</b>' : i.approval === 'declined' ? ' · não autorizado' : '');
  const items = I.items.map(i => `<tr><td>${open ? `<label class="os-check" style="margin:0"><input type="checkbox" data-it="${esc(i.id)}" ${pick.has(i.id) ? 'checked' : ''}> ${esc(i.description)}</label>` : esc(i.description) + '<br>'}<small>${i.kind === 'service' ? 'Serviço' : 'Produto'} · ${fq(i.qty_m)} × ${brl(i.price_cents)}${tag(i)}</small></td><td class="r">${brl(lineOf(i))}</td></tr>`).join('');
  root.innerHTML = `${head}
    ${done ? `<div class="ag-step ag-ok"><div class="ic">${done[0]}</div><h2>${done[1]}</h2><p>${done[2]}</p></div>` : ''}
    <div class="ag-step"><h2>${esc(I.title)}</h2>
      <p style="margin:0 0 6px">Cliente: <b>${esc(I.customer)}</b>${I.equipment ? `<br>Equipamento: <b>${esc(I.equipment)}</b>` : ''}${I.due_date ? `<br>Prazo previsto: <b>${fd(I.due_date)}</b>` : ''}</p>
      ${I.reported ? `<p style="margin:6px 0;color:var(--muted)">Problema relatado: ${esc(I.reported)}</p>` : ''}${I.diagnosis ? `<p style="margin:6px 0">Diagnóstico: ${esc(I.diagnosis)}</p>` : ''}</div>
    ${I.photos.length ? `<div class="ag-step"><h2>Fotos</h2><div class="os-photos">${I.photos.map(p => `<img src="data:${esc(p.mime)};base64,${p.data}" alt="${esc(p.name)}">`).join('')}</div></div>` : ''}
    <div class="ag-step"><h2>Itens</h2><table class="os-items"><tbody>${items}</tbody></table>
      <div class="os-tot"><span>Serviços</span><span>${brl(I.services_cents)}</span></div><div class="os-tot"><span>Produtos</span><span>${brl(I.products_cents)}</span></div>
      ${I.discount_cents ? `<div class="os-tot"><span>Desconto</span><span>− ${brl(I.discount_cents)}</span></div>` : ''}
      <div class="os-tot big"><span>Total</span><span>${brl(I.total_cents)}</span></div>
      ${I.approved_cents !== null && I.approved_cents !== undefined && !open ? `<div class="os-tot big"><span>Autorizado</span><span>${brl(I.approved_cents)}</span></div>` : ''}
      ${open && I.items.length > 1 ? '<p class="ag-empty">Desmarque o que não quer fazer agora: só os itens marcados serão executados e cobrados.</p>' : ''}
      ${I.quote_valid_until ? `<p class="ag-empty">Válido até ${fd(I.quote_valid_until)}.</p>` : ''}</div>
    ${open ? `<div class="ag-step"><h2>Sua resposta</h2><form class="ag-form" id="f" novalidate>
      <label class="ag-f"><span>Seu nome completo</span><input name="name" maxlength="120" autocomplete="name" required></label>
      <label class="os-check"><input type="checkbox" name="accept"> Li o orçamento e autorizo a execução ${pick.size < I.items.length ? `de ${pick.size} de ${I.items.length} itens` : 'do serviço'} no valor de ${brl(selTotal)}.</label>
      ${err ? `<div class="ag-err">${esc(err)}</div>` : ''}
      <div class="os-acts"><button class="ag-btn" type="submit">Aprovar orçamento</button><button class="ag-btn sec" type="button" id="rj">Recusar</button></div></form></div>`
      : I.status === 'awaiting' ? `<div class="ag-step"><div class="ag-err">Este orçamento venceu. Peça um novo à empresa.</div></div>` : ''}`;
  document.querySelectorAll('[data-it]').forEach(c => c.onchange = () => { c.checked ? pick.add(c.dataset.it) : pick.delete(c.dataset.it); draw(I); });
  const f = document.getElementById('f'); if (!f) return;
  f.name.value = typed; f.name.oninput = () => { typed = f.name.value; };
  const go = async (path, body, btn) => {
    btn.disabled = true;
    try { draw(await call(API + path, body)); window.scrollTo(0, 0); } catch (e) { draw(I, e.message); }
  };
  f.onsubmit = e => {
    e.preventDefault();
    if (f.name.value.trim().length < 2) return draw(I, 'Digite seu nome');
    if (!pick.size) return draw(I, 'Marque ao menos um item, ou use "Recusar"');
    if (!f.accept.checked) return draw(I, 'Marque a caixa confirmando que leu e aprova o orçamento');
    go('/approve', { name: f.name.value.trim(), accept: true, items: [...pick] }, f.querySelector('[type=submit]'));
  };
  document.getElementById('rj').onclick = e => {
    if (f.name.value.trim().length < 2) return draw(I, 'Digite seu nome para recusar');
    const reason = prompt('Quer contar o motivo? (opcional)') || '';
    go('/reject', { name: f.name.value.trim(), reason: reason.slice(0, 500) }, e.currentTarget);
  };
}
(async () => {
  try { draw(await call(API)); }
  catch (e) { root.innerHTML = `<div class="ag-step ag-ok"><div class="ic">!</div><h2>Link indisponível</h2><p>${esc(e.message)}</p></div>`; }
})();
