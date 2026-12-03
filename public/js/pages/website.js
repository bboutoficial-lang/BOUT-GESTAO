// BOUT Website: editor da página pública da empresa (rascunho, prévia, publicar), contatos recebidos e configurações
// (endereço da página, envio ao CRM com autorização do visitante e domínio próprio para o suporte futuro).
import { get, post, put } from '../api.js';
import { $, $$, esc, icon, empty, errorBox, skeleton, toast, toastError, busy, badge, fmtDateTime, confirmDialog } from '../ui.js';

const toCents = v => { const s = String(v || '').trim().replace(/[R$\s]/g, ''); if (!s) return null; const n = Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s); return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : NaN; };
const fromCents = c => (c === null || c === undefined ? '' : (c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 }));
function shrink(file) {
  return new Promise((ok, no) => { const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => { const k = Math.min(1, 900 / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url); let q = 0.82, d = c.toDataURL('image/jpeg', q); while (d.length > 380000 && q > 0.4) { q -= 0.1; d = c.toDataURL('image/jpeg', q); } ok(d); };
    img.onerror = () => no(new Error('Imagem inválida')); img.src = url; });
}

export default async function render({ root, query, app, route }) {
  let W, tab = ['conteudo', 'contatos', 'config'].includes(query.get('aba')) ? query.get('aba') : 'conteudo', D;
  root.innerHTML = `<div class="ph"><div><h2>${esc(app.label(route))}</h2><p>Monte a página da sua empresa sem programar: serviços, produtos, horários, WhatsApp, contato e orçamento.</p></div><div class="row" style="gap:8px;flex-wrap:wrap" id="wAct"></div></div>
    <div id="wTabs"></div><div id="wB">${skeleton(6)}</div>`;
  const box = $('#wB', root);
  async function show() {
    box.innerHTML = skeleton(6);
    try { W = await get('/website'); } catch (e) { box.innerHTML = errorBox(e); const r = $('[data-retry]', box); if (r) r.onclick = show; return; }
    const S = W.site, M = W.can.manage;
    if (!S) { box.innerHTML = empty('globe', 'A página ainda não foi criada', 'Peça a um administrador para criar a página da empresa.'); return; }
    D = JSON.parse(JSON.stringify(S.draft));
    $('#wAct', root).innerHTML = `${S.published ? badge(S.changed ? 'Publicada · com alterações não publicadas' : 'Publicada', S.changed ? 'warning' : 'success') : badge('Rascunho (fora do ar)', 'neutral')}
      <a class="btn secondary" href="/site/${esc(S.slug)}?previa=1" target="_blank" rel="noopener">${icon('globe')}Ver prévia</a>
      ${S.published ? `<a class="btn secondary" href="/site/${esc(S.slug)}" target="_blank" rel="noopener">${icon('link')}Abrir página</a>` : ''}
      ${M ? `<button class="btn primary" id="pub">${icon('upload')}${S.published ? 'Publicar alterações' : 'Publicar'}</button>` : ''}`;
    const tabs = [['conteudo', 'Conteúdo'], ['contatos', `Contatos recebidos${W.leads_new ? ` (${W.leads_new})` : ''}`], ['config', 'Configurações']];
    $('#wTabs', root).innerHTML = `<div class="seg fin-tabs" style="margin-bottom:18px">${tabs.map(([k, t]) => `<button data-tab="${k}" class="${tab === k ? 'on' : ''}">${t}</button>`).join('')}</div>`;
    $$('[data-tab]', root).forEach(b => b.onclick = () => { tab = b.dataset.tab; show(); });
    const pb = $('#pub', root); if (pb) pb.onclick = async ev => {
      if (tab === 'conteudo' && !await save(true)) return;
      busy(ev.currentTarget, true);
      try { const r = await post('/website/publish', {}); toast('Página publicada: ' + r.url, { tone: 'success', timeout: 7000 }); show(); } catch (x) { toastError(x); busy(ev.currentTarget, false); }
    };
    ({ conteudo, contatos, config })[tab]();
  }

  /* ----- conteúdo ----- */
  const row = (kind, x, i) => `<div class="card" style="padding:12px;margin-bottom:8px" data-row="${kind}" data-i="${i}"><div class="form-grid">
      <label class="field"><span>Nome</span><input class="input" data-f="name" maxlength="120" value="${esc(x.name || '')}"></label>
      <label class="field"><span>Preço (R$, opcional)</span><input class="input num" data-f="price" inputmode="decimal" value="${esc(fromCents(x.price_cents))}" placeholder="Sob consulta"></label>
      <label class="field full"><span>Descrição</span><input class="input" data-f="description" maxlength="400" value="${esc(x.description || '')}"></label>
      ${kind === 'products' ? `<div class="field full"><span>Foto</span><div class="row" style="gap:10px;align-items:center">${x.image ? `<img src="${esc(x.image)}" alt="" style="width:64px;height:48px;object-fit:cover;border-radius:8px;border:1px solid var(--border)">` : ''}
        <label class="btn secondary sm" style="cursor:pointer">${icon('upload')}${x.image ? 'Trocar' : 'Enviar foto'}<input type="file" accept="image/png,image/jpeg,image/webp" data-img hidden></label>${x.image ? '<button type="button" class="btn ghost sm" data-noimg>Remover foto</button>' : ''}</div></div>` : ''}
    </div><div class="row" style="justify-content:flex-end;margin-top:6px"><button type="button" class="btn ghost sm" data-del>${icon('trash')}Remover</button></div></div>`;
  function conteudo() {
    const M = W.can.manage, dis = M ? '' : 'disabled';
    box.innerHTML = `<form id="cF" novalidate><div class="stack">
      <div class="card"><h3 style="font-size:15px;margin:0 0 4px">Apresentação</h3><p class="hint" style="margin:0 0 12px">Logo e cor vêm da identidade da empresa (Configurações › Aparência e identidade).</p><div class="form-grid">
        <label class="field"><span>Nome na página</span><input class="input" name="title" maxlength="120" value="${esc(D.title || '')}" ${dis}></label>
        <label class="field"><span>Chamada (uma frase)</span><input class="input" name="tagline" maxlength="160" value="${esc(D.tagline || '')}" placeholder="Ex.: Pintura residencial com acabamento impecável" ${dis}></label>
        <label class="field full"><span>Descrição (sobre a empresa)</span><textarea class="textarea" name="about" rows="5" maxlength="3000" ${dis}>${esc(D.about || '')}</textarea></label></div></div>
      <div class="card"><div class="row" style="align-items:center;margin-bottom:10px"><h3 style="font-size:15px;margin:0" class="grow">Serviços</h3>${M ? `<button type="button" class="btn secondary sm" data-add="services">${icon('plus')}Adicionar serviço</button>` : ''}</div>
        <div id="lst-services">${(D.services || []).map((x, i) => row('services', x, i)).join('') || '<p class="hint" style="margin:0">Nenhum serviço cadastrado.</p>'}</div></div>
      <div class="card"><div class="row" style="align-items:center;margin-bottom:10px"><h3 style="font-size:15px;margin:0" class="grow">Produtos (catálogo)</h3>${M ? `<button type="button" class="btn secondary sm" data-add="products">${icon('plus')}Adicionar produto</button>` : ''}</div>
        <div id="lst-products">${(D.products || []).map((x, i) => row('products', x, i)).join('') || '<p class="hint" style="margin:0">Nenhum produto cadastrado.</p>'}</div></div>
      <div class="card"><div class="row" style="align-items:center;margin-bottom:10px"><h3 style="font-size:15px;margin:0" class="grow">Horários</h3>${M ? `<button type="button" class="btn secondary sm" data-addh>${icon('plus')}Adicionar linha</button>` : ''}</div>
        <div id="lst-hours">${(D.hours || []).map((h, i) => `<div class="row" style="gap:8px;margin-bottom:8px" data-h="${i}"><input class="input" data-f="label" maxlength="40" value="${esc(h.label)}" placeholder="Seg a Sex" ${dis}><input class="input" data-f="time" maxlength="60" value="${esc(h.time)}" placeholder="9h às 18h" ${dis}>${M ? `<button type="button" class="btn ghost sm" data-delh aria-label="Remover">${icon('trash')}</button>` : ''}</div>`).join('') || '<p class="hint" style="margin:0">Sem horários.</p>'}</div></div>
      <div class="card"><h3 style="font-size:15px;margin:0 0 12px">Endereço e contatos</h3><div class="form-grid">
        <label class="field full"><span>Endereço</span><input class="input" name="address" maxlength="300" value="${esc(D.address || '')}" ${dis}></label>
        <label class="field full"><span>Link do mapa (opcional, https://)</span><input class="input" name="map_url" maxlength="300" value="${esc(D.map_url || '')}" placeholder="https://maps.app.goo.gl/..." ${dis}></label>
        <label class="field"><span>Telefone</span><input class="input" name="phone" maxlength="30" value="${esc(D.phone || '')}" ${dis}></label>
        <label class="field"><span>E-mail</span><input class="input" name="email" type="email" maxlength="160" value="${esc(D.email || '')}" ${dis}></label>
        <label class="field"><span>WhatsApp (com DDD)</span><input class="input" name="whatsapp" inputmode="tel" maxlength="20" value="${esc(D.whatsapp || '')}" placeholder="11 99999-0000" ${dis}></label>
        <label class="field"><span>Instagram</span><input class="input" name="instagram" maxlength="60" value="${esc(D.instagram || '')}" placeholder="@suaempresa" ${dis}></label>
        <label class="field full"><span>Mensagem pronta do WhatsApp</span><input class="input" name="whatsapp_text" maxlength="200" value="${esc(D.whatsapp_text || '')}" placeholder="Olá! Vim pelo site e quero saber mais." ${dis}></label></div></div>
      <div class="card"><h3 style="font-size:15px;margin:0 0 12px">Na página</h3><div class="stack" style="gap:10px">
        <label class="check"><input type="checkbox" name="show_contact" ${D.show_contact !== false ? 'checked' : ''} ${dis}> Formulário de contato</label>
        <label class="check"><input type="checkbox" name="show_quote" ${D.show_quote ? 'checked' : ''} ${dis}> Pedido de orçamento (inclusive em cada serviço e produto)</label>
        <label class="check"><input type="checkbox" name="show_booking" ${D.show_booking ? 'checked' : ''} ${dis || (W.booking_available ? '' : 'disabled')}> Botão "Agendar horário"${W.booking_available ? '' : ' <span class="hint">(ative a página de agendamento em Agenda › Página pública)</span>'}</label>
        <span class="hint">O botão do WhatsApp aparece quando o número está preenchido.</span></div></div>
      ${M ? '<div class="row" style="justify-content:flex-end"><button type="button" class="btn primary" id="svD">Salvar rascunho</button></div>' : ''}</div></form>`;
    if (!M) return;
    const f = $('#cF', box);
    $$('[data-add]', box).forEach(b => b.onclick = () => { collect(); (D[b.dataset.add] = D[b.dataset.add] || []).push({ name: '', description: '', price_cents: null }); conteudo(); });
    $('[data-addh]', box).onclick = () => { collect(); (D.hours = D.hours || []).push({ label: '', time: '' }); conteudo(); };
    $$('[data-del]', box).forEach(b => b.onclick = () => { collect(); const r = b.closest('[data-row]'); D[r.dataset.row].splice(+r.dataset.i, 1); conteudo(); });
    $$('[data-delh]', box).forEach(b => b.onclick = () => { collect(); D.hours.splice(+b.closest('[data-h]').dataset.h, 1); conteudo(); });
    $$('[data-img]', box).forEach(inp => inp.onchange = async () => { const r = inp.closest('[data-row]'); try { collect(); D.products[+r.dataset.i].image = await shrink(inp.files[0]); conteudo(); } catch (x) { toastError(x); } });
    $$('[data-noimg]', box).forEach(b => b.onclick = () => { collect(); D.products[+b.closest('[data-row]').dataset.i].image = null; conteudo(); });
    $('#svD', box).onclick = () => save();
    void f;
  }
  // Lê os campos da tela para o rascunho em memória
  function collect() {
    const f = $('#cF', box); if (!f) return true;
    for (const k of ['title', 'tagline', 'about', 'address', 'map_url', 'phone', 'email', 'whatsapp', 'instagram', 'whatsapp_text']) D[k] = f[k].value.trim();
    for (const k of ['show_contact', 'show_quote', 'show_booking']) D[k] = f[k].checked;
    for (const kind of ['services', 'products']) for (const r of $$(`[data-row="${kind}"]`, f)) {
      const x = D[kind][+r.dataset.i], price = toCents($('[data-f=price]', r).value);
      x.name = $('[data-f=name]', r).value.trim(); x.description = $('[data-f=description]', r).value.trim();
      if (Number.isNaN(price)) { toastError({ message: `Preço inválido em "${x.name || 'item'}"` }); return false; } x.price_cents = price;
    }
    D.hours = $$('[data-h]', f).map(r => ({ label: $('[data-f=label]', r).value.trim(), time: $('[data-f=time]', r).value.trim() }));
    return true;
  }
  async function save(quiet) {
    if (!collect()) return false;
    const btn = $('#svD', box); busy(btn, true);
    try { await put('/website', { draft: D }); if (!quiet) { toast('Rascunho salvo. Veja a prévia e publique quando quiser.', { tone: 'success' }); show(); } return true; }
    catch (x) { toastError(x); return false; } finally { busy(btn, false); }
  }

  /* ----- contatos ----- */
  async function contatos() {
    const r = await get('/website/leads'), M = W.can.manage, crm = W.crm_active && app.can('crm.manage');
    box.innerHTML = r.rows.length ? `<div class="stack">${r.rows.map(l => `<div class="card" style="padding:14px 16px"><div class="row" style="gap:8px;align-items:center;flex-wrap:wrap">
        <b style="font-weight:600">${esc(l.name)}</b>${badge(l.kind === 'quote' ? 'Orçamento' : 'Contato', l.kind === 'quote' ? 'accent' : 'neutral')}${l.status === 'new' ? badge('Novo', 'warning') : badge('Respondido', 'success')}
        ${l.consent ? badge('Autorizou contato comercial', 'success') : '<span class="hint">só para responder este pedido</span>'}${l.crm_deal_id ? '<a class="hint" href="#/crm">no CRM</a>' : ''}<span class="grow"></span><span class="hint">${fmtDateTime(l.created_at)}</span></div>
        <p class="hint" style="margin:6px 0 0">${l.phone ? `${esc(l.phone)} · ` : ''}${l.email ? esc(l.email) : ''}${l.item ? ` · ${esc(l.item)}` : ''}</p>${l.message ? `<p style="margin:6px 0 0;white-space:pre-line">${esc(l.message)}</p>` : ''}
        ${M ? `<div class="row" style="gap:8px;margin-top:10px;flex-wrap:wrap"><button class="btn secondary sm" data-st="${l.id}" data-v="${l.status === 'new' ? 'handled' : 'new'}">${l.status === 'new' ? 'Marcar como respondido' : 'Marcar como novo'}</button>
          ${crm && l.consent && !l.crm_deal_id ? `<button class="btn secondary sm" data-crm="${l.id}">Enviar ao CRM</button>` : ''}<button class="btn ghost sm" data-ar="${l.id}" aria-label="Arquivar">${icon('archive')}</button></div>` : ''}</div>`).join('')}</div>`
      : empty('mail', 'Nenhum contato ainda', W.site.published ? 'Os contatos e pedidos de orçamento da página aparecem aqui.' : 'Publique a página para começar a receber contatos.');
    $$('[data-st]', box).forEach(b => b.onclick = async () => { try { await put('/website/leads/' + b.dataset.st, { status: b.dataset.v }); contatos(); } catch (x) { toastError(x); } });
    $$('[data-crm]', box).forEach(b => b.onclick = async ev => { busy(ev.currentTarget, true); try { await post(`/website/leads/${b.dataset.crm}/crm`, {}); toast('Enviado ao CRM', { tone: 'success' }); contatos(); } catch (x) { toastError(x); busy(ev.currentTarget, false); } });
    $$('[data-ar]', box).forEach(b => b.onclick = async () => { if (!await confirmDialog({ title: 'Arquivar contato?', message: 'Ele sai da lista; o registro fica guardado.', confirm: 'Arquivar' })) return; try { await put('/website/leads/' + b.dataset.ar, { archive: true }); contatos(); } catch (x) { toastError(x); } });
  }

  /* ----- configurações ----- */
  function config() {
    const S = W.site, M = W.can.manage, dis = M ? '' : 'disabled', base = S.url.replace(/\/site\/[^/]+$/, '/site/');
    box.innerHTML = `<div class="stack">
      <div class="card"><h3 style="font-size:15px;margin:0 0 6px">Endereço da página</h3><p class="hint" style="margin:0 0 10px">${esc(base)}<b>${esc(S.slug)}</b></p>
        <div class="row" style="gap:8px"><input class="input grow" id="slug" maxlength="40" value="${esc(S.slug)}" ${dis}>${M ? '<button class="btn secondary" id="svSlug">Salvar endereço</button>' : ''}</div>
        <p class="hint" style="margin:8px 0 0">Se mudar o endereço, o link antigo deixa de funcionar.</p></div>
      <div class="card"><h3 style="font-size:15px;margin:0 0 6px">Contatos no CRM</h3>
        <label class="check"><input type="checkbox" id="crm" ${S.crm_enabled ? 'checked' : ''} ${dis || (W.crm_active ? '' : 'disabled')}> Criar negociação no CRM quando o visitante autorizar o contato comercial</label>
        <p class="hint" style="margin:8px 0 0">${W.crm_active ? 'Sem a autorização, o contato fica só em "Contatos recebidos" para você responder.' : 'Ative o BOUT CRM para usar esta opção.'}</p></div>
      <div class="card"><h3 style="font-size:15px;margin:0 0 6px">Domínio próprio</h3><p class="hint" style="margin:0 0 10px">Em breve: usar um endereço como www.suaempresa.com.br. Ainda não é ativado automaticamente; você pode deixar o domínio anotado aqui.</p>
        <div class="row" style="gap:8px"><input class="input grow" id="dom" maxlength="253" value="${esc(S.custom_domain || '')}" placeholder="www.suaempresa.com.br" ${dis}>${M ? '<button class="btn secondary" id="svDom">Guardar</button>' : ''}</div></div>
      ${M && S.published ? `<div class="card"><h3 style="font-size:15px;margin:0 0 6px">Tirar a página do ar</h3><p class="hint" style="margin:0 0 10px">O conteúdo continua salvo; você pode publicar de novo quando quiser.</p><button class="btn danger-ghost" id="off">Tirar do ar</button></div>` : ''}</div>`;
    if (!M) return;
    $('#svSlug', box).onclick = async ev => { busy(ev.currentTarget, true); try { await put('/website', { slug: $('#slug', box).value.trim().toLowerCase() }); toast('Endereço salvo', { tone: 'success' }); show(); } catch (x) { toastError(x); busy(ev.currentTarget, false); } };
    $('#crm', box).onchange = async e => { try { await put('/website', { crm_enabled: e.target.checked }); toast('Preferência salva', { tone: 'success' }); } catch (x) { e.target.checked = !e.target.checked; toastError(x); } };
    $('#svDom', box).onclick = async ev => { busy(ev.currentTarget, true); try { await put('/website', { custom_domain: $('#dom', box).value.trim() }); toast('Domínio anotado. Avisaremos quando a ativação estiver disponível.', { tone: 'success' }); show(); } catch (x) { toastError(x); busy(ev.currentTarget, false); } };
    const off = $('#off', box); if (off) off.onclick = async () => { if (!await confirmDialog({ title: 'Tirar a página do ar?', message: 'Os visitantes verão "página não encontrada" até você publicar de novo.', confirm: 'Tirar do ar', tone: 'danger' })) return; try { await post('/website/unpublish', {}); toast('Página fora do ar'); show(); } catch (x) { toastError(x); } };
  }

  show();
}
