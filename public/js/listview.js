// Lista padrão dos módulos: filtro recolhível à esquerda, busca e período no topo com os filtros aplicados
// em chips, seleção em massa e barra lateral recolhível à direita (ações nos selecionados, informações e
// ferramentas de apoio). A página só monta a tabela; o componente cuida do resto.
import { $, $$, esc, icon, skeleton, errorBox, toast, toastError, confirmDialog, fmtDateFull, printLogo, printFooter } from './ui.js';

const PREF = 'bout-lv';
const overlay = () => matchMedia('(max-width: 1100px)').matches;
const prefs = () => { try { return JSON.parse(localStorage.getItem(PREF)) || {}; } catch { return {}; } };
const savePrefs = p => { try { localStorage.setItem(PREF, JSON.stringify(p)); } catch { /* sem armazenamento */ } };
const brl = c => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
let SEQ = 0;

/**
 * cfg: {
 *   filters: [{ id, label, type: 'radio'|'select'|'check'|'text', options: [[valor, texto]], def }],
 *   search: { id, placeholder }, period: { from, to, label },
 *   state: valores iniciais, onState(S),
 *   load: async S => ({ html, rows, info: [[rótulo, html]] }),
 *   amount: linha => centavos (soma dos selecionados),
 *   actions: [{ label, icon, tone, when: linha => bool, confirm: n => texto, run: async (ids, linhas) => texto }],
 *   tools: [{ label, icon, run: async S => {} }],
 * }
 */
export function listView(el, cfg) {
  const uid = 'lv' + (++SEQ);
  const F = cfg.filters || [], P = cfg.period, Q = cfg.search;
  const defs = {};
  for (const f of F) defs[f.id] = f.def ?? '';
  if (Q) defs[Q.id] = '';
  if (P) { defs[P.from] = P.defFrom ?? ''; defs[P.to] = P.defTo ?? ''; }
  const S = { ...defs, ...(cfg.state || {}) };
  const sel = new Set();
  let rows = [], info = [], seq = 0;
  const pf = prefs(), mob = overlay();
  let fOn = mob ? false : pf.f !== false, sOn = mob ? false : (pf.s ?? innerWidth >= 1440);

  const label = (f, v) => { const o = (f.options || []).find(x => String(x[0]) === String(v)); return o ? o[1] : v; };
  const fieldHtml = f => {
    const v = S[f.id] ?? '';
    if (f.type === 'radio') return `<div class="lv-opts" role="radiogroup" aria-label="${esc(f.label)}">${f.options.map(([k, t]) => `<label class="check"><input type="radio" name="${uid}-${f.id}" data-lvf="${f.id}" value="${esc(k)}" ${String(k) === String(v) ? 'checked' : ''}>${esc(t)}</label>`).join('')}</div>`;
    if (f.type === 'select') return `<select class="select" data-lvf="${f.id}" aria-label="${esc(f.label)}">${f.options.map(([k, t]) => `<option value="${esc(k)}" ${String(k) === String(v) ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
    if (f.type === 'check') return `<label class="check"><input type="checkbox" data-lvf="${f.id}" ${v ? 'checked' : ''}>${esc(f.text || f.label)}</label>`;
    return `<input class="input" data-lvf="${f.id}" value="${esc(v)}" placeholder="${esc(f.placeholder || '')}" aria-label="${esc(f.label)}">`;
  };

  el.innerHTML = `<div class="lv" id="${uid}">
    ${F.length ? `<aside class="lv-filt" aria-label="Filtros"><div class="lv-ph"><b>${icon('filter')}Filtrar</b><button class="btn ghost sm" data-lvt="f" aria-label="Esconder filtros">${icon('x')}</button></div>
      <div class="lv-fb">${F.map(f => `<section><h4>${esc(f.label)}</h4>${fieldHtml(f)}</section>`).join('')}</div></aside>` : ''}
    <div class="lv-main">
      <div class="lv-top">
        ${F.length ? `<button class="btn secondary sm" data-lvt="f" aria-label="Mostrar ou esconder filtros">${icon('filter')}<span>Filtrar</span><span class="lv-n" hidden></span></button>` : ''}
        ${Q ? `<input class="input lv-q" type="search" data-lvq placeholder="${esc(Q.placeholder || 'Buscar')}" aria-label="${esc(Q.placeholder || 'Buscar')}" value="${esc(S[Q.id])}">` : ''}
        ${P ? `<div class="lv-per"><span class="hint">${esc(P.label || 'Período')}</span><input class="input" type="date" data-lvp="${P.from}" value="${esc(S[P.from])}" aria-label="${esc(P.label || 'Período')}: de"><span class="hint">até</span><input class="input" type="date" data-lvp="${P.to}" value="${esc(S[P.to])}" aria-label="${esc(P.label || 'Período')}: até"></div>` : ''}
        <span class="grow"></span>${cfg.top || ''}
        <button class="btn secondary sm" data-lvt="s" aria-label="Mostrar ou esconder a barra lateral" title="Ações, informações e ferramentas">${icon('panel-right')}</button>
      </div>
      <div class="lv-chips" hidden></div>
      <div class="lv-bulk" hidden></div>
      <div class="lv-body">${skeleton(6)}</div>
    </div>
    <aside class="lv-side" aria-label="Ações e informações"><div class="lv-ph"><b>${icon('panel-right')}Ações e informações</b><button class="btn ghost sm" data-lvt="s" aria-label="Esconder barra lateral">${icon('x')}</button></div><div class="lv-sb"></div></aside>
    <div class="lv-back" data-lvt="close"></div></div>`;
  const R = $('#' + uid, el), body = $('.lv-body', R);

  const layout = () => { R.classList.toggle('f-on', fOn && !!F.length); R.classList.toggle('s-on', sOn); };
  const toggle = w => {
    if (w === 'close') { fOn = false; sOn = false; }
    else if (w === 'f') { fOn = !fOn; if (overlay() && fOn) sOn = false; }
    else { sOn = !sOn; if (overlay() && sOn) fOn = false; }
    if (!overlay()) savePrefs({ ...prefs(), f: fOn, s: sOn });
    layout();
  };

  const active = () => {
    const out = [];
    for (const f of F) if (String(S[f.id] ?? '') !== String(f.def ?? '') && S[f.id] !== '' && S[f.id] !== false) out.push([f.id, `${f.label}: ${f.type === 'check' ? 'sim' : label(f, S[f.id])}`]);
    if (P && (S[P.from] !== defs[P.from] || S[P.to] !== defs[P.to]) && (S[P.from] || S[P.to]))
      out.push(['__p', `${P.label || 'Período'}: ${S[P.from] ? fmtDateFull(S[P.from]) : '…'} a ${S[P.to] ? fmtDateFull(S[P.to]) : '…'}`]);
    if (Q && S[Q.id]) out.push([Q.id, `Busca: ${S[Q.id]}`]);
    return out;
  };
  const chips = () => {
    const a = active(), box = $('.lv-chips', R), n = $('.lv-n', R);
    box.hidden = !a.length;
    box.innerHTML = a.map(([k, t]) => `<span class="lv-chip">${esc(t)}<button data-lvx="${k}" aria-label="Remover filtro ${esc(t)}">${icon('x')}</button></span>`).join('') + (a.length ? '<button class="btn ghost sm" data-lvx="*">Limpar filtros</button>' : '');
    if (n) { const c = a.filter(x => x[0] !== Q?.id).length; n.hidden = !c; n.textContent = c; }
  };

  const picked = () => rows.filter(r => sel.has(String(r.id)));
  const side = () => {
    const pk = picked(), sum = cfg.amount ? pk.reduce((a, r) => a + (cfg.amount(r) || 0), 0) : null;
    const acts = (cfg.actions || []).map((a, i) => { const ok = pk.filter(r => !a.when || a.when(r)).length; return `<button class="btn ${a.tone === 'danger' ? 'danger-ghost' : 'secondary'} sm" data-lva="${i}" ${ok ? '' : 'disabled'}>${icon(a.icon || 'check')}<span class="grow">${esc(a.label)}</span>${pk.length ? `<span class="hint">${ok}</span>` : ''}</button>`; }).join('');
    $('.lv-sb', R).innerHTML = `
      ${cfg.actions && cfg.actions.length ? `<section><h4>Ações nos selecionados</h4><p class="hint">${pk.length ? `${pk.length} selecionado${pk.length > 1 ? 's' : ''}${sum !== null ? ` · ${brl(sum)}` : ''}` : 'Marque itens na lista para usar as ações.'}</p><div class="lv-acts">${acts}</div></section>` : ''}
      <section><h4>Informações</h4><dl class="lv-info">${info.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${v}</dd></div>`).join('')}${pk.length && sum !== null ? `<div><dt>Selecionados</dt><dd class="num">${brl(sum)}</dd></div>` : ''}</dl></section>
      ${cfg.tools && cfg.tools.length ? `<section><h4>Ferramentas de apoio</h4><div class="lv-acts">${cfg.tools.map((t, i) => `<button class="btn ghost sm" data-lvtool="${i}">${icon(t.icon || 'file-text')}<span class="grow">${esc(t.label)}</span></button>`).join('')}</div></section>` : ''}`;
    const bulk = $('.lv-bulk', R);
    bulk.hidden = !pk.length;
    bulk.innerHTML = pk.length ? `<b>${pk.length} selecionado${pk.length > 1 ? 's' : ''}</b>${sum !== null ? `<span class="num">${brl(sum)}</span>` : ''}<span class="grow"></span>${cfg.actions && cfg.actions.length ? `<button class="btn secondary sm" data-lvt="s1">${icon('check-square')}Ações</button>` : ''}<button class="btn ghost sm" data-lvclr>Limpar seleção</button>` : '';
    const all = $('[data-lvall]', body);
    if (all) { const ids = rows.map(r => String(r.id)); const n = ids.filter(i => sel.has(i)).length; all.checked = !!ids.length && n === ids.length; all.indeterminate = n > 0 && n < ids.length; }
  };

  // Coluna de seleção: entra em toda tabela da lista; linha sem data-id (ex.: transferência) fica sem caixa.
  const addChecks = () => {
    if (!rows.length || !(cfg.actions && cfg.actions.length)) return;
    for (const t of $$('table.t', body)) {
      const hr = t.tHead && t.tHead.rows[0];
      if (hr) hr.insertAdjacentHTML('afterbegin', '<th class="lv-ck"><input type="checkbox" data-lvall aria-label="Selecionar todos desta página"></th>');
      for (const tr of t.tBodies[0] ? t.tBodies[0].rows : []) {
        const id = tr.dataset.id, ok = id && rows.some(r => String(r.id) === id);
        tr.insertAdjacentHTML('afterbegin', ok ? `<td class="lv-ck"><input type="checkbox" data-lvs="${esc(id)}" aria-label="Selecionar" ${sel.has(id) ? 'checked' : ''}></td>` : '<td class="lv-ck"></td>');
        if (ok) tr.classList.toggle('lv-on', sel.has(id));
      }
    }
  };

  async function reload({ keep = false } = {}) {
    const my = ++seq;
    if (!keep) sel.clear();
    chips(); cfg.onState && cfg.onState(S);
    if (!body.firstElementChild || body.querySelector('.empty.error')) body.innerHTML = skeleton(6);
    try {
      const r = await cfg.load(S);
      if (my !== seq) return;
      rows = r.rows || []; info = r.info || [];
      const ids = new Set(rows.map(x => String(x.id))); for (const i of [...sel]) if (!ids.has(i)) sel.delete(i);
      body.innerHTML = r.html; addChecks(); side();
    } catch (e) {
      if (my !== seq) return;
      rows = []; body.innerHTML = errorBox(e); side();
      const b = $('[data-retry]', body); if (b) b.onclick = () => reload();
    }
  }

  let tm;
  // Mudou filtro: volta para a primeira página (quando a lista é paginada).
  const firstPage = () => { if ('page' in S) S.page = 1; };
  const set = (k, v) => { S[k] = v; firstPage(); reload(); };
  R.addEventListener('change', e => {
    const f = e.target.closest('[data-lvf]'); if (f) { const d = F.find(x => x.id === f.dataset.lvf); return set(d.id, d.type === 'check' ? f.checked : f.value); }
    const p = e.target.closest('[data-lvp]'); if (p) return set(p.dataset.lvp, p.value);
    if (e.target.matches('[data-lvall]')) { for (const r of rows) e.target.checked ? sel.add(String(r.id)) : sel.delete(String(r.id)); $$('[data-lvs]', body).forEach(c => { c.checked = e.target.checked; c.closest('tr').classList.toggle('lv-on', c.checked); }); return side(); }
    const s = e.target.closest('[data-lvs]'); if (s) { s.checked ? sel.add(s.dataset.lvs) : sel.delete(s.dataset.lvs); s.closest('tr').classList.toggle('lv-on', s.checked); side(); }
  });
  R.addEventListener('input', e => {
    if (e.target.matches('[data-lvq]')) { clearTimeout(tm); tm = setTimeout(() => set(Q.id, e.target.value.trim()), 300); }
    else if (e.target.matches('input.input[data-lvf]')) { clearTimeout(tm); const f = e.target; tm = setTimeout(() => set(f.dataset.lvf, f.value.trim()), 400); }
  });
  // Clique na caixa de seleção não abre o registro da linha.
  R.addEventListener('click', e => {
    const ck = e.target.closest('.lv-ck'); if (!ck) return;
    e.stopPropagation();
    const c = $('input', ck); if (c && e.target !== c) c.click();
  }, true);
  R.addEventListener('click', async e => {
    const t = e.target.closest('[data-lvt]'); if (t) { if (t.dataset.lvt === 's1') { if (!sOn) toggle('s'); } else toggle(t.dataset.lvt); return; }
    const x = e.target.closest('[data-lvx]');
    if (x) {
      const k = x.dataset.lvx;
      if (k === '*') Object.assign(S, defs); else if (k === '__p') { S[P.from] = defs[P.from]; S[P.to] = defs[P.to]; } else S[k] = defs[k];
      firstPage(); syncInputs(); return reload();
    }
    if (e.target.closest('[data-lvclr]')) { sel.clear(); $$('[data-lvs]', body).forEach(c => { c.checked = false; c.closest('tr').classList.remove('lv-on'); }); return side(); }
    const tb = e.target.closest('[data-lvtool]'); if (tb) { try { await cfg.tools[tb.dataset.lvtool].run(S, rows); } catch (er) { toastError(er); } return; }
    const ab = e.target.closest('[data-lva]');
    if (ab) {
      const a = cfg.actions[ab.dataset.lva], pk = picked().filter(r => !a.when || a.when(r));
      if (!pk.length) return;
      if (a.confirm && !(await confirmDialog({ title: a.label + '?', message: a.confirm(pk.length), confirm: a.label, tone: a.tone === 'danger' ? 'danger' : 'primary' }))) return;
      ab.disabled = true;
      try {
        const msg = await a.run(pk.map(r => String(r.id)), pk);
        if (msg === false) { ab.disabled = false; return; }
        if (msg) toast(msg, { tone: 'success', timeout: 6000 });
        if (overlay()) { sOn = false; layout(); }
        await reload();
        window.dispatchEvent(new CustomEvent('bout:data'));
      } catch (er) { toastError(er); ab.disabled = false; }
    }
  });
  function syncInputs() {
    for (const f of F) {
      const i = $$(`[data-lvf="${f.id}"]`, R);
      if (f.type === 'radio') i.forEach(r => { r.checked = String(r.value) === String(S[f.id]); });
      else if (f.type === 'check') i.forEach(c => { c.checked = !!S[f.id]; });
      else i.forEach(c => { c.value = S[f.id] ?? ''; });
    }
    if (P) { $(`[data-lvp="${P.from}"]`, R).value = S[P.from] || ''; $(`[data-lvp="${P.to}"]`, R).value = S[P.to] || ''; }
    if (Q) $('[data-lvq]', R).value = S[Q.id] || '';
  }
  const onKey = e => { if (e.key === 'Escape' && overlay() && (fOn || sOn)) toggle('close'); };
  document.addEventListener('keydown', onKey);
  layout();
  return { S, reload, rows: () => rows, set: (k, v) => { S[k] = v; firstPage(); syncInputs(); return reload(); }, destroy: () => document.removeEventListener('keydown', onKey) };
}

// CSV no padrão do Excel brasileiro (separador ";" e BOM).
export function downloadCsv(name, header, lines) {
  const cell = v => { const s = String(v ?? ''); return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿' + [header, ...lines].map(l => l.map(cell).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
  a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// Impressão da lista atual (só a tabela, sem menus).
export function printList(title, el) {
  const t = el.querySelector('table.t'); if (!t) return toast('Nada para imprimir nesta lista', { tone: 'error' });
  const c = t.cloneNode(true); c.querySelectorAll('.lv-ck,button,input').forEach(x => x.remove());
  const w = window.open('', '_blank'); if (!w) return toast('Permita pop-ups para imprimir', { tone: 'error' });
  w.document.write(`<!doctype html><meta charset="utf-8"><title>${esc(title)}</title><style>body{font:12px system-ui,sans-serif;margin:24px}h1{font-size:16px}table{width:100%;border-collapse:collapse}th,td{border-bottom:1px solid #ccc;padding:6px 8px;text-align:left}.r{text-align:right}.hint{color:#666;font-size:11px}</style>${printLogo()}<h1>${esc(title)}</h1>${c.outerHTML}<p class="hint">${printFooter()}</p>`);
  w.document.close(); w.focus(); setTimeout(() => w.print(), 300);
}
