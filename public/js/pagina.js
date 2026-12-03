// Página pública da empresa (BOUT Website): /site/<endereço>. Com ?previa=1 mostra o rascunho (exige login no app).
const slug = location.pathname.split('/').filter(Boolean)[1];
const PREVIEW = new URLSearchParams(location.search).has('previa');
const root = document.getElementById('ag');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const brl = c => (c === null || c === undefined ? '' : (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
const API = '/api/public/site/' + slug;
async function call(path, body) {
  let r; try { r = await fetch(path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : { credentials: 'same-origin' }); }
  catch (e) { throw new Error('Sem conexão. Verifique a internet e tente de novo.'); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(d.erro || 'Não foi possível concluir.'), { status: r.status });
  return d;
}
function brand(hex) {
  if (!/^#[0-9a-fA-F]{6}$/.test(hex || '')) return;
  const n = parseInt(hex.slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255, lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  document.documentElement.style.setProperty('--brand', hex); document.documentElement.style.setProperty('--on-brand', lum > 0.6 ? '#141414' : '#ffffff');
}
const WA_ICON = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2c-1.5 0-3-.4-4.3-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.3-.4.8-1.4.1-.2 0-.3 0-.5l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2c0 1.3.9 2.5 1.1 2.7.1.2 1.8 2.8 4.4 3.9 1.6.7 2.3.8 3.1.6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.2-1.2-.1-.1-.3-.2-.5-.3Z"/></svg>';
let I, cap = null, quoteItem = '';

async function start() {
  try { I = PREVIEW ? await call('/api/v1/website/preview') : await call(API); }
  catch (e) {
    root.innerHTML = `<div class="ag-step ag-ok"><div class="ic">!</div><h2>${PREVIEW && e.status === 401 ? 'Entre no BOUT para ver a prévia' : 'Página não encontrada'}</h2><p>${PREVIEW && e.status === 401 ? 'A prévia mostra o rascunho e só aparece para quem está logado.' : 'Este endereço não existe ou a página ainda não foi publicada.'}</p></div>`;
    document.title = 'Página não encontrada'; return;
  }
  if (PREVIEW) document.getElementById('pv').innerHTML = '<div class="pg-pv">Prévia do rascunho · os visitantes só veem depois que você publicar</div>';
  brand(I.primary);
  const name = I.title || I.company;
  document.title = name; const md = document.querySelector('meta[name=description]'); if (md) md.content = (I.tagline || I.about || '').slice(0, 160);
  const wa = I.whatsapp ? `https://wa.me/${I.whatsapp.length <= 11 ? '55' + I.whatsapp : I.whatsapp}${I.whatsapp_text ? '?text=' + encodeURIComponent(I.whatsapp_text) : ''}` : null;
  const ig = I.instagram ? I.instagram.replace(/^@/, '').replace(/^https?:\/\/(www\.)?instagram\.com\//, '').replace(/\/.*$/, '') : null;
  const forms = I.show_contact !== false || I.show_quote;
  const items = (list, kind) => `<div class="pg-grid">${list.map((x, i) => `<div class="pg-item">${x.image ? `<img src="${esc(x.image)}" alt="${esc(x.name)}" loading="lazy">` : ''}<b>${esc(x.name)}</b>${x.description ? `<small>${esc(x.description)}</small>` : ''}${x.price_cents !== null && x.price_cents !== undefined ? `<span class="p">${brl(x.price_cents)}</span>` : ''}${I.show_quote ? `<button type="button" class="q" data-q="${kind}:${i}">Pedir orçamento</button>` : ''}</div>`).join('')}</div>`;
  root.innerHTML = `<header class="pg-hero">${I.logo && /^data:image\/(png|jpeg|webp|svg\+xml);base64,/.test(I.logo) ? `<img src="${esc(I.logo)}" alt="${esc(name)}">` : `<span class="mk">${esc((name.trim()[0] || 'B').toUpperCase())}</span>`}
      <div><h1>${esc(name)}</h1>${I.tagline ? `<p>${esc(I.tagline)}</p>` : ''}</div></header>
    <div class="pg-cta">${wa ? `<a class="pri" href="${esc(wa)}" target="_blank" rel="noopener">Falar no WhatsApp</a>` : ''}${I.booking ? `<a class="${wa ? '' : 'pri'}" href="${esc(I.booking)}">Agendar horário</a>` : ''}${I.show_quote ? '<button type="button" data-go="quote">Pedir orçamento</button>' : ''}${I.show_contact !== false ? '<button type="button" data-go="contact">Entrar em contato</button>' : ''}</div>
    ${I.about ? `<section class="pg-sec"><h2>Sobre</h2><p class="pg-about">${esc(I.about)}</p></section>` : ''}
    ${(I.services || []).length ? `<section class="pg-sec"><h2>Serviços</h2>${items(I.services, 's')}</section>` : ''}
    ${(I.products || []).length ? `<section class="pg-sec"><h2>Produtos</h2>${items(I.products, 'p')}</section>` : ''}
    ${(I.hours || []).length || I.address || I.phone || I.email || ig ? `<div class="pg-two pg-wrap2">
      ${(I.hours || []).length ? `<section class="pg-sec"><h2>Horários</h2><ul class="pg-hours">${I.hours.map(h => `<li><span>${esc(h.label)}</span><b>${esc(h.time)}</b></li>`).join('')}</ul></section>` : ''}
      ${I.address || I.phone || I.email || ig ? `<section class="pg-sec"><h2>Onde estamos e contatos</h2><div class="pg-contact">
        ${I.address ? `<span>${esc(I.address)}${I.map_url ? ` · <a href="${esc(I.map_url)}" target="_blank" rel="noopener">ver no mapa</a>` : ''}</span>` : ''}
        ${I.phone ? `<span>Telefone: <a href="tel:${esc(I.phone.replace(/[^\d+]/g, ''))}">${esc(I.phone)}</a></span>` : ''}
        ${I.email ? `<span>E-mail: <a href="mailto:${esc(I.email)}">${esc(I.email)}</a></span>` : ''}
        ${ig ? `<span>Instagram: <a href="https://instagram.com/${esc(ig)}" target="_blank" rel="noopener">@${esc(ig)}</a></span>` : ''}</div></section>` : ''}</div>` : ''}
    ${forms ? `<section class="pg-sec" id="fale"><h2 id="fTitle"></h2>${I.show_contact !== false && I.show_quote ? '<div class="pg-tabs"><button type="button" data-k="contact">Contato</button><button type="button" data-k="quote">Orçamento</button></div>' : ''}<div id="fBox"></div></section>` : ''}
    ${wa ? `<a class="pg-wa" href="${esc(wa)}" target="_blank" rel="noopener" aria-label="Falar no WhatsApp">${WA_ICON}</a>` : ''}`;
  root.querySelectorAll('[data-go]').forEach(b => b.onclick = () => form(b.dataset.go, true));
  root.querySelectorAll('[data-k]').forEach(b => b.onclick = () => form(b.dataset.k));
  root.querySelectorAll('[data-q]').forEach(b => b.onclick = () => { const [k, i] = b.dataset.q.split(':'); quoteItem = (k === 's' ? I.services : I.products)[+i].name; form('quote', true); });
  if (forms) form(I.show_contact !== false ? 'contact' : 'quote');
}
async function loadCap() { try { cap = await call('/api/auth/captcha'); const im = document.getElementById('capImg'); if (im) im.src = cap.image; } catch (_) {} }
function form(kind, scroll) {
  const box = document.getElementById('fBox'); if (!box) return;
  document.getElementById('fTitle').textContent = kind === 'quote' ? 'Pedir orçamento' : 'Entre em contato';
  root.querySelectorAll('[data-k]').forEach(b => b.classList.toggle('on', b.dataset.k === kind));
  const opts = [...(I.services || []), ...(I.products || [])].map(x => x.name);
  box.innerHTML = `<form class="ag-form" id="lf" novalidate>
      <label class="ag-f"><span>Nome</span><input name="name" autocomplete="name" maxlength="120" required></label>
      <label class="ag-f"><span>WhatsApp ou telefone</span><input name="phone" autocomplete="tel" inputmode="tel" maxlength="30"></label>
      <label class="ag-f"><span>E-mail</span><input name="email" type="email" autocomplete="email" maxlength="160"></label>
      ${kind === 'quote' && opts.length ? `<label class="ag-f"><span>O que você quer orçar</span><select class="ag-sel" name="item"><option value="">Escolha (opcional)</option>${opts.map(o => `<option ${o === quoteItem ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select></label>` : ''}
      <label class="ag-f"><span>${kind === 'quote' ? 'Detalhes do pedido' : 'Mensagem'}</span><textarea name="message" maxlength="2000"></textarea></label>
      <input class="pg-hp" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">
      <label class="os-check"><input type="checkbox" name="consent"> <span>Autorizo ${esc(I.title || I.company)} a usar meus dados para entrar em contato sobre produtos e serviços. Sem marcar, meus dados são usados só para responder este pedido.</span></label>
      ${I.captcha ? `<div class="ag-f"><span>Verificação: quanto é a conta?</span><div class="ag-cap"><img id="capImg" alt="Conta de verificação"><button type="button" id="capNew" aria-label="Outra conta">↻</button></div><input name="captchaAnswer" inputmode="numeric" maxlength="4" placeholder="Resultado" autocomplete="off"></div>` : ''}
      <div id="fErr"></div><button class="ag-btn" type="submit">${kind === 'quote' ? 'Enviar pedido de orçamento' : 'Enviar mensagem'}</button></form>`;
  if (I.captcha) { loadCap(); document.getElementById('capNew').onclick = loadCap; }
  if (scroll) document.getElementById('fale').scrollIntoView({ behavior: 'smooth', block: 'start' });
  const f = document.getElementById('lf'), err = m => { document.getElementById('fErr').innerHTML = m ? `<div class="ag-err">${esc(m)}</div>` : ''; };
  f.onsubmit = async e => {
    e.preventDefault(); err('');
    if (PREVIEW) return err('Na prévia o envio fica desligado. Publique a página para receber contatos.');
    if ((f.name.value || '').trim().length < 2) return err('Informe seu nome.');
    if (!f.phone.value.trim() && !f.email.value.trim()) return err('Informe WhatsApp, telefone ou e-mail para o retorno.');
    const btn = f.querySelector('button[type=submit]'); btn.disabled = true;
    try {
      await call(API + '/lead', { kind, name: f.name.value.trim(), phone: f.phone.value.trim(), email: f.email.value.trim(), message: f.message.value.trim(), item: f.item ? f.item.value : '', consent: f.consent.checked, website: f.website.value,
        captchaToken: cap && cap.token, captchaAnswer: f.captchaAnswer && f.captchaAnswer.value.trim() });
      box.innerHTML = `<div class="ag-ok"><div class="ic">✓</div><h2>Recebemos seu ${kind === 'quote' ? 'pedido' : 'contato'}!</h2><p>${esc(I.title || I.company)} vai responder em breve.</p></div>`;
    } catch (x) { err(x.message); btn.disabled = false; if (I.captcha) { if (f.captchaAnswer) f.captchaAnswer.value = ''; loadCap(); } }
  };
}
start();
