// Cardápio digital (QR Code): fotos, categorias, preços; na mesa, pedido pelo celular (se o restaurante ativar),
// "chamar garçom" e "minha conta". Preços e totais sempre calculados pelo servidor.
const token = location.pathname.split('/').filter(Boolean)[1];
const root = document.getElementById('ag');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const brl = c => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const api = async (path, body) => {
  const r = await fetch(`/api/public/cardapio/${token}${path}`, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
  const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.erro || 'Não foi possível concluir. Tente de novo.'); return d;
};
function brand(hex) {
  if (!/^#[0-9a-fA-F]{6}$/.test(hex || '')) return;
  const n = parseInt(hex.slice(1), 16), lum = (0.2126 * (n >> 16) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
  document.documentElement.style.setProperty('--brand', hex); document.documentElement.style.setProperty('--on-brand', lum > 0.6 ? '#141414' : '#ffffff');
}
let I, cart = [];
function sheet(html) {
  const el = document.createElement('div'); el.className = 'mn-sheet'; el.innerHTML = `<div role="dialog" aria-modal="true">${html}</div>`;
  el.onclick = e => { if (e.target === el) el.remove(); }; document.body.appendChild(el); return el;
}
function toast(msg, ok = true) { const s = sheet(`<div class="${ok ? 'ag-ok' : 'ag-err'}" style="padding:14px;border-radius:12px">${esc(msg)}</div><button class="ag-btn sec" style="margin-top:12px">OK</button>`); s.querySelector('button').onclick = () => s.remove(); }
function bar() {
  let b = document.querySelector('.mn-bar'); if (!b) { b = document.createElement('div'); b.className = 'mn-bar'; document.body.appendChild(b); }
  const n = cart.reduce((a, c) => a + c.qty, 0), tot = cart.reduce((a, c) => a + c.qty * c.unit, 0);
  b.innerHTML = `${I.can_call ? '<button class="ag-btn sec" id="call" style="flex:1">Chamar garçom</button><button class="ag-btn sec" id="bill" style="flex:1">Minha conta</button>' : ''}${n ? `<button class="ag-btn" id="cart" style="flex:1.4">Pedido (${n}) · ${brl(tot)}</button>` : ''}`;
  if (!I.can_call && !n) b.remove();
  const c = b.querySelector('#call'); if (c) c.onclick = async () => { c.disabled = true; try { await api('/garcom', {}); toast('Pronto! O garçom foi avisado.'); } catch (e) { toast(e.message, false); } finally { c.disabled = false; } };
  const bl = b.querySelector('#bill'); if (bl) bl.onclick = showBill;
  const ct = b.querySelector('#cart'); if (ct) ct.onclick = showCart;
}
function pick(it) {
  let qty = 1;
  const s = sheet(`${it.photo ? `<img class="big" src="${esc(it.photo)}" alt="">` : ''}<h2 style="margin:0 0 4px">${esc(it.name)}</h2>${it.description ? `<p style="color:var(--muted);margin:0 0 6px">${esc(it.description)}</p>` : ''}<b>${brl(it.price_cents)}</b>
    ${I.can_order ? `${I.addons.length ? `<p style="margin:14px 0 2px"><b>Adicionais</b></p>${I.addons.map(a => `<label class="mn-chk"><input type="checkbox" value="${a.id}"> ${esc(a.name)} <span style="margin-left:auto;color:var(--muted)">${a.price_cents ? '+ ' + brl(a.price_cents) : ''}</span></label>`).join('')}` : ''}
      <div class="ag-f" style="margin-top:10px"><span>Observação</span><input id="obs" maxlength="200" placeholder="Ex.: sem cebola"></div>
      <div class="mn-qty"><button type="button" id="m">−</button><b id="q">1</b><button type="button" id="p">+</button></div><button class="ag-btn" id="add">Adicionar ao pedido</button>`
    : `<button class="ag-btn sec" id="x" style="margin-top:14px">Voltar</button>`}`);
  const x = s.querySelector('#x'); if (x) return void (x.onclick = () => s.remove());
  const q = s.querySelector('#q'); s.querySelector('#m').onclick = () => { qty = Math.max(1, qty - 1); q.textContent = qty; }; s.querySelector('#p').onclick = () => { qty = Math.min(20, qty + 1); q.textContent = qty; };
  s.querySelector('#add').onclick = () => {
    const ids = [...s.querySelectorAll('input[type=checkbox]:checked')].map(c => c.value), ad = I.addons.filter(a => ids.includes(a.id));
    cart.push({ item_id: it.id, name: it.name, qty, addon_ids: ids, addon_names: ad.map(a => a.name), notes: s.querySelector('#obs').value.trim(), unit: it.price_cents + ad.reduce((a, b) => a + b.price_cents, 0) });
    s.remove(); bar();
  };
}
function showCart() {
  const s = sheet(`<h2 style="margin:0 0 10px">Seu pedido · Mesa ${esc(I.table)}</h2>${cart.map((c, k) => `<div class="mn-row"><span>${c.qty}x ${esc(c.name)}${c.addon_names.length ? `<br><small style="color:var(--muted)">+ ${c.addon_names.map(esc).join(', ')}</small>` : ''}${c.notes ? `<br><small style="color:var(--muted)">${esc(c.notes)}</small>` : ''}</span><span style="white-space:nowrap">${brl(c.qty * c.unit)} <button data-rm="${k}" aria-label="Remover" style="border:0;background:none;cursor:pointer;font-size:18px">×</button></span></div>`).join('')}
    <div class="ag-f" style="margin:14px 0"><span>Seu nome (opcional)</span><input id="nm" maxlength="60"></div>
    <p style="color:var(--muted);font-size:13px;margin:0 0 12px">${I.service_pct ? `A conta terá taxa de serviço de ${I.service_pct.toLocaleString('pt-BR')}%. ` : ''}O pagamento é feito com a equipe ao fechar a conta.</p>
    <button class="ag-btn" id="send">Enviar pedido para a cozinha</button><button class="ag-btn sec" id="back" style="margin-top:8px">Continuar escolhendo</button>`);
  s.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { cart.splice(Number(b.dataset.rm), 1); s.remove(); bar(); if (cart.length) showCart(); });
  s.querySelector('#back').onclick = () => s.remove();
  const send = s.querySelector('#send');
  send.onclick = async () => {
    send.disabled = true;
    try { await api('/pedido', { name: s.querySelector('#nm').value.trim(), items: cart.map(c => ({ item_id: c.item_id, qty: c.qty, addon_ids: c.addon_ids, notes: c.notes })) }); cart = []; s.remove(); bar(); toast('Pedido enviado! Já está na cozinha.'); }
    catch (e) { toast(e.message, false); } finally { send.disabled = false; }
  };
}
async function showBill() {
  let c; try { c = await api('/conta'); } catch (e) { return toast(e.message, false); }
  if (!c.open) return toast('A mesa ainda não tem pedidos.');
  const s = sheet(`<h2 style="margin:0 0 10px">Minha conta · Mesa ${esc(I.table)}</h2>${c.items.map(i => `<div class="mn-row"><span>${i.qty}x ${esc(i.name)}${i.addons.length ? `<br><small style="color:var(--muted)">+ ${i.addons.map(esc).join(', ')}</small>` : ''}${i.status ? `<br><small style="color:var(--muted)">${esc(i.status)}</small>` : ''}</span><span>${brl(i.line_cents)}</span></div>`).join('')}
    <div class="mn-row"><span>Subtotal</span><span>${brl(c.subtotal_cents)}</span></div>${c.service_cents ? `<div class="mn-row"><span>Taxa de serviço</span><span>${brl(c.service_cents)}</span></div>` : ''}${c.discount_cents ? `<div class="mn-row"><span>Desconto</span><span>− ${brl(c.discount_cents)}</span></div>` : ''}
    <div class="mn-row" style="border:0"><b>Total</b><b>${brl(c.total_cents)}</b></div><button class="ag-btn sec" style="margin-top:10px">Fechar</button>`);
  s.querySelector('button').onclick = () => s.remove();
}
(async () => {
  try { I = await api(''); } catch (e) { root.innerHTML = `<div class="ag-step"><h2>Cardápio indisponível</h2><p>${esc(e.message)}</p></div>`; return; }
  brand(I.primary); document.title = `${I.company} · Cardápio`;
  const groups = [...I.categories.map(c => ({ ...c, items: I.items.filter(i => i.category_id === c.id) })), { id: 'outros', name: 'Outros', items: I.items.filter(i => !I.categories.some(c => c.id === i.category_id)) }].filter(g => g.items.length);
  root.innerHTML = `<div class="ag-head">${I.logo ? `<img src="${esc(I.logo)}" alt="">` : `<div class="mk">${esc((I.company || '?')[0])}</div>`}<div><h1>${esc(I.company)}</h1><div class="ag-intro" style="margin:2px 0 0">${I.table ? `Mesa ${esc(I.table)}${I.can_order ? ' · toque no prato para pedir' : ''}` : 'Cardápio'}</div></div></div>
    ${groups.length > 1 ? `<nav class="mn-cats">${groups.map(g => `<a href="#c-${g.id}">${esc(g.name)}</a>`).join('')}</nav>` : ''}
    ${groups.map(g => `<h2 class="mn-sec" id="c-${g.id}">${esc(g.name)}</h2>${g.items.map(i => `<button class="mn-item" data-i="${i.id}">${i.photo ? `<img src="${esc(i.photo)}" alt="" loading="lazy">` : ''}<div><b>${esc(i.name)}</b>${i.description ? `<small>${esc(i.description)}</small>` : ''}<span class="p">${brl(i.price_cents)}</span></div></button>`).join('')}`).join('') || '<p class="ag-empty">O cardápio ainda está vazio.</p>'}`;
  root.querySelectorAll('[data-i]').forEach(b => b.onclick = () => pick(I.items.find(i => i.id === b.dataset.i)));
  bar();
})();
