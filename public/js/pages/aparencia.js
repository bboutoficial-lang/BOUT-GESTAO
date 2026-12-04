// BOUT Studio — Aparência e identidade (por empresa, com prévia em tempo real e validação de contraste).
import { get, post, put, del } from '../api.js';
import { $, esc, icon, BOUT_MARK, toast, toastError, busy, confirmDialog } from '../ui.js';
import { BASE_KEYS, BASE_LABELS, deriveTokens, checkContrast, isHex, hexToRgb, rgbToHex, contrast, onColor } from '../theme-core.js';
import { applyTokens, applyBranding, resolveMode } from '../theme.js';

const clone = o => JSON.parse(JSON.stringify(o));
// Paleta do próprio app: funciona igual em qualquer navegador e no iPhone (não depende do seletor de cor do sistema)
const PALETTE = ['#FFD500', '#F59E0B', '#F97316', '#EF4444', '#E11D48', '#EC4899', '#A855F7', '#7C3AED', '#4F46E5', '#3167C6', '#0EA5E9', '#06B6D4',
  '#14B8A6', '#10B981', '#557B6B', '#84CC16', '#101010', '#242424', '#454545', '#6B7280', '#BDBDBD', '#E1E1E1', '#F7F8FA', '#FFFFFF'];

export default async function render({ box, app }) {
  let { themes, branding } = await get('/themes');
  let saved, draft, editMode, pvMode;
  const reset = () => {
    const th = themes.find(t => t.id === branding.themeId) || themes[0];
    saved = { themeId: th.id, name: th.name, custom: th.custom, light: clone(th.light), dark: clone(th.dark), colorMode: branding.colorMode, displayName: branding.displayName || '', logo: branding.logo || null, icon: branding.icon || null, isNew: false };
    draft = clone(saved);
    editMode = pvMode = resolveMode(draft.colorMode);
  };
  reset();
  const dirty = () => JSON.stringify(draft) !== JSON.stringify(saved);

  // Lista de temas + o tema "Personalizado" sempre no fim: escolhido, cada cor pode ser trocada uma a uma
  function drawThemes() {
    const tile = (t, sub) => { const k = deriveTokens(t[editMode]); return `<button class="th ${draft.themeId === t.id ? 'on' : ''}" data-th="${t.id}" aria-pressed="${draft.themeId === t.id}"><span class="sw"><i style="background:${k.sidebar}"></i><i style="background:${k.background}"></i><i style="background:${k.card}"></i><i style="background:${k.primary}"></i></span><b>${esc(t.name)}</b><small>${sub}${t.id === saved.themeId ? ' · em uso' : ''}</small></button>`; };
    const custom = draft.isNew ? { id: '__new', name: draft.name || 'Personalizado', light: draft.light, dark: draft.dark } : { id: '__custom', name: themes.some(t => t.custom) ? 'Novo personalizado' : 'Personalizado', light: draft.light, dark: draft.dark };
    $('#ths', box).innerHTML = themes.map(t => tile(t, t.custom ? 'Personalizado · cores editáveis' : 'Predefinido')).join('') + tile(custom, draft.isNew ? 'Não salvo · edite as cores abaixo' : 'Monte suas cores');
  }
  let openPal = null;   // cor com a paleta aberta
  function drawColors() {
    const base = draft[editMode];
    $('#cols', box).innerHTML = BASE_KEYS.map(k => { const [r, g, b] = hexToRgb(base[k]); return `<div class="color-row"><span>${BASE_LABELS[k]}</span><button type="button" class="swb" data-pk="${k}" style="background:${base[k]}" aria-expanded="${openPal === k}" aria-label="Escolher ${BASE_LABELS[k]}"></button><input class="input" value="${base[k]}" data-hex="${k}" maxlength="7" aria-label="${BASE_LABELS[k]} em HEX" spellcheck="false"><input class="input rgb" value="${r}, ${g}, ${b}" data-rgb="${k}" aria-label="${BASE_LABELS[k]} em RGB" spellcheck="false">
      ${openPal === k ? `<div class="pal" role="group" aria-label="Cores para ${BASE_LABELS[k]}">${PALETTE.map(h => `<button type="button" data-pc="${k}|${h}" class="${base[k] === h ? 'on' : ''}" style="background:${h}" aria-label="${h}" title="${h}"></button>`).join('')}
        <span class="more">Outra cor:<input type="color" value="${base[k].toLowerCase()}" data-c="${k}" aria-label="${BASE_LABELS[k]}: outra cor">ou digite o código (ex.: #FFD500) no campo ao lado.</span></div>` : ''}</div>`; }).join('');
    const checks = checkContrast(base);
    $('#ct', box).innerHTML = checks.map(c => `<div>${icon(c.ok ? 'check' : c.block ? 'x' : 'alert-triangle', c.ok ? 'ok' : c.block ? 'bad' : 'warn')}<span class="grow">${c.label}</span><span class="num muted">${c.ratio}:1</span></div>`).join('');
  }
  function drawPreview() {
    const tk = deriveTokens(draft[pvMode], pvMode);
    const pv = $('#pv', box);
    applyTokens(tk, pvMode, pv);
    const logo = draft.logo ? `<img src="${esc(draft.logo)}" alt="">` : draft.icon ? `<img src="${esc(draft.icon)}" alt="">` : BOUT_MARK;
    pv.innerHTML = `<div class="pv"><div class="pv-sb"><div class="lg"><span>${logo}</span>${esc(draft.displayName || app.S.boot.company.name)}</div><a class="on">${icon('layout-dashboard')}Início</a><a>${icon('sun')}Meu Dia</a><a>${icon('users')}Clientes</a><a>${icon('check-square')}Tarefas</a></div>
      <div class="pv-m"><h4>Visão geral</h4><div class="pv-k"><div class="pv-c"><small>Clientes ativos</small><b>148</b></div><div class="pv-c"><small>Tarefas abertas</small><b>12</b></div></div>
      <div class="pv-c"><small>Texto de exemplo sobre o card, com <a style="color:var(--primary-text);font-weight:600">link</a>.</small></div>
      <div class="pv-b"><span style="background:var(--primary);color:var(--primary-foreground)">Principal</span><span style="background:var(--secondary);color:var(--secondary-foreground)">Secundário</span><span style="background:var(--accent-soft);color:var(--foreground)">Destaque</span></div>
      <div class="pv-b"><span style="background:color-mix(in srgb,var(--success) 14%,transparent);color:var(--success)">Confirmado</span><span style="background:color-mix(in srgb,var(--warning) 14%,transparent);color:var(--warning)">Atenção</span><span style="background:color-mix(in srgb,var(--destructive) 12%,transparent);color:var(--destructive)">Erro</span></div>
      <p style="font-size:10.5px;color:var(--muted-foreground)">Valores ilustrativos da prévia</p></div></div>`;
    // Salvar nunca fica travado sem explicação: se algum texto ficaria ilegível, avisa e ajusta ao salvar
    const bad = unreadable();
    $('#save', box).disabled = !dirty();
    $('#cancel', box).disabled = !dirty();
    $('#dirty', box).hidden = !dirty();
    const why = $('#why', box);
    why.hidden = !(dirty() && bad.length);
    why.innerHTML = bad.length ? `${icon('alert-triangle')}<span>${bad.map(x => `${esc(x.label)} no modo ${x.mode === 'dark' ? 'escuro' : 'claro'} (${x.ratio}:1)`).join('; ')} ficaria difícil de ler. Ao salvar, ajustamos a cor dos textos.</span>` : '';
  }
  // Pontos que impedem salvar (texto sobre fundo e sobre cards abaixo de 4,5:1), nos dois modos
  const unreadable = () => ['light', 'dark'].flatMap(m => checkContrast(draft[m]).filter(c => c.block && !c.ok).map(c => ({ ...c, mode: m })));
  // Ajuste automático: textos em preto ou branco (o que funcionar no fundo e nos cards); se nenhum servir, cards = fundo
  function fixReadable(base) {
    const ok = fg => contrast(fg, base.background) >= 4.5 && contrast(fg, base.card) >= 4.5;
    if (ok(base.foreground)) return;
    const fg = ['#101010', '#FFFFFF'].find(ok);
    if (fg) { base.foreground = fg; return; }
    base.card = base.background; base.foreground = onColor(base.background);
  }
  const redraw = () => { drawThemes(); drawColors(); drawPreview(); box.querySelectorAll('[data-cm]').forEach(b => b.classList.toggle('on', b.dataset.cm === draft.colorMode)); box.querySelectorAll('[data-em]').forEach(b => b.classList.toggle('on', b.dataset.em === editMode)); box.querySelectorAll('[data-pm]').forEach(b => b.classList.toggle('on', b.dataset.pm === pvMode)); $('#delT', box).hidden = !(draft.custom && !draft.isNew && draft.themeId !== saved.themeId); };

  // Ao editar uma cor de um tema predefinido, nasce um tema personalizado (o original nunca muda)
  function ensureEditable() {
    if (draft.custom || draft.isNew) return;
    draft.isNew = true; draft.custom = true; draft.themeId = '__new'; draft.name = 'Tema personalizado';
  }
  function setColor(k, v) {
    if (!isHex(v) || draft[editMode][k] === v.toUpperCase()) return;
    ensureEditable();
    draft[editMode][k] = v.toUpperCase();
    drawThemes(); drawPreview();
    const base = draft[editMode], [r, g, b] = hexToRgb(base[k]);
    const c = box.querySelector(`[data-c="${k}"]`), h = box.querySelector(`[data-hex="${k}"]`), rg = box.querySelector(`[data-rgb="${k}"]`), sb = box.querySelector(`[data-pk="${k}"]`);
    if (sb) sb.style.background = base[k];
    box.querySelectorAll(`[data-pc^="${k}|"]`).forEach(x => x.classList.toggle('on', x.dataset.pc === `${k}|${base[k]}`));
    if (c && document.activeElement !== c) c.value = base[k].toLowerCase();
    if (h && document.activeElement !== h) h.value = base[k];
    if (rg && document.activeElement !== rg) rg.value = `${r}, ${g}, ${b}`;
    const checks = checkContrast(base);
    $('#ct', box).innerHTML = checks.map(x => `<div>${icon(x.ok ? 'check' : x.block ? 'x' : 'alert-triangle', x.ok ? 'ok' : x.block ? 'bad' : 'warn')}<span class="grow">${x.label}</span><span class="num muted">${x.ratio}:1</span></div>`).join('');
  }

  async function readImage(file, max) {
    if (!/^image\/(png|jpeg|webp|svg\+xml)$/.test(file.type)) throw new Error('Use uma imagem PNG, JPG, WEBP ou SVG');
    const url = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(file); });
    if (file.type === 'image/svg+xml') { if (url.length > max) throw new Error('Arquivo muito grande'); return url; }
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Imagem inválida')); i.src = url; });
    const s = Math.min(1, 512 / Math.max(img.width, img.height));
    const cv = document.createElement('canvas'); cv.width = Math.round(img.width * s); cv.height = Math.round(img.height * s);
    cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
    const out = cv.toDataURL('image/png');
    if (out.length > max) throw new Error('Imagem muito grande mesmo após reduzir. Use uma versão mais simples.');
    return out;
  }

  box.innerHTML = `<div class="sec"><div class="sec-h"><h3>Aparência e identidade</h3><p>Personalize o ambiente da sua empresa. Isso não altera outras empresas nem a identidade da BOUT.</p></div>
    <div class="appear"><div class="stack">
      <section class="card stack"><div class="card-h" style="margin:0">${icon('building')}<h3>Marca</h3></div>
        <label class="field"><span>Nome comercial</span><input class="input" id="dn" value="${esc(draft.displayName)}" placeholder="${esc(app.S.boot.company.name)}" maxlength="80"></label>
        <div class="form-grid">
          <div class="field"><span>Logo</span><div class="logo-drop"><span class="logo-box" id="lgPrev"></span><div class="stack" style="gap:6px"><label class="btn secondary sm">${icon('upload')}Enviar<input type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" id="lgIn" hidden></label><button class="btn ghost sm" id="lgRm" type="button">Remover</button></div></div></div>
          <div class="field"><span>Ícone da empresa</span><div class="logo-drop"><span class="logo-box" id="icPrev"></span><div class="stack" style="gap:6px"><label class="btn secondary sm">${icon('upload')}Enviar<input type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" id="icIn" hidden></label><button class="btn ghost sm" id="icRm" type="button">Remover</button></div></div></div>
        </div><p class="hint">PNG, JPG, WEBP ou SVG. Imagens grandes são reduzidas automaticamente.</p></section>
      <section class="card stack"><div class="card-h" style="margin:0">${icon('palette')}<h3>Tema</h3><span class="hint">Tema claro, escuro ou automático</span></div>
        <div class="seg" role="group" aria-label="Modo de cor">${[['light', 'Claro', 'sun'], ['dark', 'Escuro', 'moon'], ['auto', 'Automático', 'monitor']].map(([k, t, ic]) => `<button data-cm="${k}">${icon(ic)}${t}</button>`).join('')}</div>
        <div class="themes" id="ths"></div>
        <div class="row" style="flex-wrap:wrap"><button class="btn secondary sm" id="dup">${icon('copy')}Duplicar tema</button><button class="btn danger-ghost sm" id="delT" hidden>${icon('trash')}Excluir tema</button><button class="btn ghost sm" id="rst" style="margin-left:auto">${icon('rotate-ccw')}Restaurar padrão BOUT</button></div></section>
      <section class="card stack"><div class="card-h" style="margin:0">${icon('sliders')}<h3>Cores</h3><div class="seg" style="margin-left:auto" role="group" aria-label="Editar cores do modo">${[['light', 'Modo claro'], ['dark', 'Modo escuro']].map(([k, t]) => `<button data-em="${k}">${t}</button>`).join('')}</div></div>
        <p class="hint" id="lockNote">Clique no quadrado de uma cor e escolha na paleta (ou digite o código). Temas predefinidos não mudam: ao trocar uma cor, nasce o tema Personalizado a partir deste.</p>
        <label class="field" id="tnWrap"><span>Nome do tema</span><input class="input" id="tn" maxlength="60"></label>
        <div class="colors" id="cols"></div>
        <div><div class="field" style="margin-bottom:6px"><span>Contraste e legibilidade (WCAG)</span></div><div class="ct" id="ct"></div><p class="hint" style="margin-top:6px">Cores de confirmação, alerta e erro são preservadas automaticamente em todos os temas.</p></div></section>
      <section class="card stack"><div class="card-h" style="margin:0">${icon('layers')}<h3>Onde esta identidade aparece</h3></div>
        <p class="hint">No aplicativo da sua equipe e nas páginas públicas (agendamento online, portal do paciente, orçamentos, cardápio, petshop e página da empresa). A nomenclatura dos módulos é ajustada em <a href="#/modulos" style="color:var(--primary-text)">Módulos › Nome</a>. A identificação discreta “Powered by BOUT” pode ser removida com o White Label (plano ENTERPRISE), em <a href="#/marca" style="color:var(--primary-text)">Marca própria</a>.</p></section>
    </div>
    <div class="preview" aria-label="Prévia em tempo real"><div class="row" style="padding:10px 12px;border-bottom:1px solid var(--border);background:var(--card)"><b style="font-size:13px">Prévia</b><span class="badge accent" id="dirty" hidden>Alterações não salvas</span><div class="seg" style="margin-left:auto">${[['light', 'Claro'], ['dark', 'Escuro']].map(([k, t]) => `<button data-pm="${k}">${t}</button>`).join('')}</div></div>
      <div id="pv"></div>
      <div class="callout" id="why" hidden style="margin:0;border-radius:0;border-left:0;border-right:0"></div>
      <div class="row" style="padding:12px;border-top:1px solid var(--border);background:var(--card)"><button class="btn secondary" id="cancel">Cancelar</button><button class="btn primary" id="save" style="margin-left:auto">Salvar e aplicar</button></div></div>
    </div></div>`;

  const drawLogos = () => {
    $('#lgPrev', box).innerHTML = draft.logo ? `<img src="${esc(draft.logo)}" alt="Logo">` : icon('upload');
    $('#icPrev', box).innerHTML = draft.icon ? `<img src="${esc(draft.icon)}" alt="Ícone">` : icon('upload');
    $('#lgRm', box).hidden = !draft.logo; $('#icRm', box).hidden = !draft.icon;
    $('#tn', box).value = draft.name; $('#tnWrap', box).hidden = !(draft.custom || draft.isNew);
  };
  const full = () => { drawLogos(); redraw(); };

  // Cor: o seletor avisa enquanto arrasta ("input") em alguns navegadores e só ao fechar ("change") em outros
  // (janela de cores do Windows, iPhone/Safari). Os dois avisos aplicam a cor; repetir a mesma cor não muda nada.
  const onColorEdit = e => {
    const t = e.target;
    if (t.dataset.c) setColor(t.dataset.c, t.value.toUpperCase());
    if (t.dataset.hex) { let v = t.value.trim(); if (!v.startsWith('#')) v = '#' + v; if (isHex(v)) setColor(t.dataset.hex, v.toUpperCase()); }
    if (t.dataset.rgb) { const m = t.value.match(/^\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*$/); if (m && m.slice(1).every(x => +x <= 255)) setColor(t.dataset.rgb, rgbToHex(+m[1], +m[2], +m[3])); }
  };
  box.addEventListener('input', e => {
    const t = e.target;
    onColorEdit(e);
    if (t.id === 'dn') { draft.displayName = t.value; drawPreview(); }
    if (t.id === 'tn') { draft.name = t.value; drawThemes(); drawPreview(); }
  });
  box.addEventListener('change', onColorEdit);
  box.addEventListener('click', async e => {
    const pk = e.target.closest('[data-pk]');
    if (pk) { openPal = openPal === pk.dataset.pk ? null : pk.dataset.pk; return drawColors(); }
    const pc = e.target.closest('[data-pc]');
    if (pc) { const [k, h] = pc.dataset.pc.split('|'); return setColor(k, h); }
    const th = e.target.closest('[data-th]');
    if (th) {
      if (th.dataset.th === '__new') return;
      // Personalizado: começa das cores que estão na tela e libera trocar cada uma
      if (th.dataset.th === '__custom') { const n = themes.filter(t => t.custom).length; Object.assign(draft, { isNew: true, custom: true, themeId: '__new', name: n ? `Personalizado ${n + 1}` : 'Personalizado' }); openPal = 'primary'; full(); const cs = $('#cols', box); if (cs) cs.scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
      const t = themes.find(x => x.id === th.dataset.th);
      Object.assign(draft, { themeId: t.id, name: t.name, custom: t.custom, isNew: false, light: clone(t.light), dark: clone(t.dark) });
      return full();
    }
    const md = e.target.closest('[data-cm]'); if (md) { draft.colorMode = md.dataset.cm; if (draft.colorMode !== 'auto') pvMode = editMode = draft.colorMode; return redraw(); }
    const em = e.target.closest('[data-em]'); if (em) { editMode = pvMode = em.dataset.em; return redraw(); }
    const pm = e.target.closest('[data-pm]'); if (pm) { pvMode = pm.dataset.pm; return redraw(); }
  });
  const upload = (inId, key, max) => { $(inId, box).onchange = async e => { const f = e.target.files[0]; if (!f) return; try { draft[key] = await readImage(f, max); drawLogos(); drawPreview(); } catch (x) { toastError(x); } e.target.value = ''; }; };
  upload('#lgIn', 'logo', 400000); upload('#icIn', 'icon', 200000);
  $('#lgRm', box).onclick = () => { draft.logo = null; drawLogos(); drawPreview(); };
  $('#icRm', box).onclick = () => { draft.icon = null; drawLogos(); drawPreview(); };
  $('#cancel', box).onclick = () => { reset(); full(); };
  $('#dup', box).onclick = async () => {
    if (draft.isNew) return toast('Salve o tema personalizado antes de duplicar');
    try { const t = await post(`/themes/${draft.themeId}/duplicate`); themes.push(t); Object.assign(draft, { themeId: t.id, name: t.name, custom: true, isNew: false, light: clone(t.light), dark: clone(t.dark) }); full(); toast('Tema duplicado. Edite as cores e salve para aplicar.'); }
    catch (x) { toastError(x); }
  };
  $('#delT', box).onclick = async () => {
    if (!(await confirmDialog({ title: 'Excluir tema?', message: `O tema “${esc(draft.name)}” será excluído. O tema em uso não é afetado.`, confirm: 'Excluir', tone: 'danger' }))) return;
    try { await del('/themes/' + draft.themeId); themes = themes.filter(t => t.id !== draft.themeId); const keep = clone(draft); reset(); Object.assign(draft, { displayName: keep.displayName, logo: keep.logo, icon: keep.icon }); full(); toast('Tema excluído'); }
    catch (x) { toastError(x); }
  };
  $('#rst', box).onclick = async () => {
    if (!(await confirmDialog({ title: 'Restaurar padrão BOUT?', message: 'O tema volta para BOUT Original no modo automático. Logo, nome comercial e temas personalizados são mantidos.', confirm: 'Restaurar' }))) return;
    try { branding = await post('/branding/reset'); applyBranding(branding); app.S.boot.branding = branding; reset(); full(); toast('Padrão BOUT restaurado', { tone: 'success' }); }
    catch (x) { toastError(x); }
  };
  $('#save', box).onclick = async () => {
    const btn = $('#save', box);
    const bad = unreadable();
    if (bad.length) {
      if (!await confirmDialog({ title: 'Ajustar a cor dos textos?', message: `Com essas cores, ${bad.map(x => `<b>${esc(x.label.toLowerCase())}</b> no modo ${x.mode === 'dark' ? 'escuro' : 'claro'}`).join(' e ')} ficaria difícil de ler.<br><br>Ajustamos a cor dos textos (preto ou branco, o que ficar legível) e salvamos. As outras cores ficam como você escolheu.`, confirm: 'Ajustar e salvar' })) return;
      ensureEditable(); fixReadable(draft.light); fixReadable(draft.dark); drawColors(); drawPreview();
    }
    busy(btn, true);
    try {
      let themeId = draft.themeId;
      if (draft.isNew) { const t = await post('/themes', { name: draft.name || 'Tema personalizado', light: draft.light, dark: draft.dark }); themes.push(t); themeId = t.id; }
      else if (draft.custom) { const t = await put('/themes/' + themeId, { name: draft.name, light: draft.light, dark: draft.dark }); themes = themes.map(x => (x.id === t.id ? t : x)); }
      const body = { themeId, colorMode: draft.colorMode, displayName: draft.displayName };
      if (draft.logo !== saved.logo) body.logo = draft.logo;
      if (draft.icon !== saved.icon) body.icon = draft.icon;
      branding = await put('/branding', body);
      app.S.boot.branding = branding; applyBranding(branding);
      reset(); await app.refresh(false); full();
      toast('Identidade visual aplicada para toda a empresa', { tone: 'success' });
    } catch (x) { toastError(x); }
    finally { busy(btn, false); drawPreview(); }
  };
  full();
}
