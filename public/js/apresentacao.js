// Apresentação da BOUT: números, segmentos e o editor de segmentos.
// Script comum (sem import) para funcionar também na cópia baixada, que leva este código, o estilo e os dados juntos.
// - No site, logado: "minha seleção" fica na conta (usuário + empresa); a equipe BOUT também salva o oficial.
// - No site sem login ou na cópia baixada: "Salvar neste navegador" e "Baixar cópia atualizada".
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const seed = JSON.parse($('seed').textContent);
  const UNSORTED = 'Perfis a classificar';
  const clean = v => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, 60);
  const nkey = v => clean(v).normalize('NFD').replace(/[̀-ͯ]/g, '').toLocaleLowerCase('pt-BR');
  const LS = 'bout.apresentacao.v2.' + (seed.copy_id || 'site');
  const st = { profiles: seed.profiles, goal: seed.goal, official: seed.official, layout: seed.official, mode: seed.copy_id ? 'local' : 'site', canOfficial: false, hasMine: false };

  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);
  function valid(l) {
    if (!l || typeof l !== 'object' || !l.groups || typeof l.groups !== 'object') return null;
    const keys = st.profiles.map(p => p.key), groups = {}, canon = new Map();
    for (const k of keys) { const g = clean(l.groups[k] || st.official.groups[k] || UNSORTED) || UNSORTED; if (!canon.has(nkey(g))) canon.set(nkey(g), g); groups[k] = canon.get(nkey(g)); }
    const hidden = Array.isArray(l.hidden) ? l.hidden.filter(k => keys.includes(k)) : [];
    return { groups, order: Array.isArray(l.order) ? l.order.map(clean).filter(Boolean) : st.official.order.slice(), hidden: hidden.length < keys.length ? hidden : [] };
  }
  // Mesma conta do servidor (server/presentation.js › view)
  function view(l) {
    const n = st.profiles.length, hidden = new Set(l.hidden || []), all = new Set(), vis = new Map();
    for (const p of st.profiles) {
      const g = l.groups[p.key] || UNSORTED; all.add(nkey(g));
      if (hidden.has(p.key)) continue;
      if (!vis.has(g)) vis.set(g, []); vis.get(g).push(p.name);
    }
    const ix = g => { const i = l.order.indexOf(g); return i < 0 ? l.order.length : i; };
    return { n, segs: all.size, list: [...vis].sort((a, b) => ix(a[0]) - ix(b[0]) || a[0].localeCompare(b[0], 'pt-BR')), partial: hidden.size > 0, shown: n - hidden.size, left: Math.max(0, st.goal.profiles - n) };
  }
  function render() {
    const v = view(st.layout), goal = st.goal.profiles;
    $('now').textContent = v.n;
    $('currentLabel').textContent = (v.n === 1 ? 'perfil' : 'perfis') + ' em ' + plural(v.segs, 'segmento', 'segmentos');
    $('fill').style.width = Math.min(100, v.n / goal * 100).toFixed(2) + '%';
    $('fill').parentNode.setAttribute('aria-valuenow', v.n);
    $('fill').closest('.growth').classList.toggle('done', !v.left);
    $('progress').textContent = v.left ? (v.left === 1 ? 'Falta 1 perfil' : 'Faltam ' + v.left + ' perfis') + ' para chegar à meta.' : 'Meta de ' + goal + ' perfis alcançada.';
    $('groupTitle').textContent = plural(v.list.length, 'segmento atendido', 'segmentos atendidos');
    $('mine').hidden = !v.partial;
    $('mine').textContent = v.partial ? 'Minha seleção: ' + plural(v.shown, 'perfil', 'perfis') + ' de ' + v.n : '';
    $('list').replaceChildren(...v.list.map(([g, ns]) => { const li = document.createElement('li'), b = document.createElement('b'), s = document.createElement('small'); b.textContent = g; s.textContent = ns.join(' · '); li.append(b, s); return li; }));
  }

  /* ---------- editor ---------- */
  let draft = null, extra = [];
  const groupsOf = () => { const seen = new Map(); for (const g of [...draft.order, ...st.profiles.map(p => draft.groups[p.key]), ...extra]) if (g && !seen.has(nkey(g)) && (extra.includes(g) || st.profiles.some(p => draft.groups[p.key] === g))) seen.set(nkey(g), g); return [...seen.values()]; };
  const el = (tag, props, kids) => { const e = document.createElement(tag); Object.assign(e, props || {}); for (const k of kids || []) e.append(k); return e; };
  function note(t) { $('note').textContent = t || ''; }
  function drawEditor() {
    const gs = groupsOf(), body = $('dBody'), canHide = true;
    const count = g => st.profiles.filter(p => draft.groups[p.key] === g).length;
    const nw = el('input', { type: 'text', maxLength: 60, placeholder: 'Ex.: Centro automotivo', id: 'newG' }); nw.setAttribute('aria-label', 'Nome do novo segmento');
    const add = el('button', { type: 'button', textContent: 'Criar' });
    add.onclick = () => { const n = clean(nw.value); if (!n) return note('Digite o nome do segmento.'); const ex = gs.find(g => nkey(g) === nkey(n)); if (ex) return note('O segmento “' + ex + '” já existe.'); extra.push(n); note('Segmento criado. Agora escolha os perfis dele.'); drawEditor(); };
    nw.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); add.click(); } };
    const segRows = gs.map(g => {
      const inp = el('input', { type: 'text', value: g, maxLength: 60 }); inp.setAttribute('aria-label', 'Nome do segmento ' + g);
      inp.onchange = () => {
        const n = clean(inp.value); if (!n) { inp.value = g; return note('O segmento precisa de um nome.'); }
        const target = gs.find(x => x !== g && nkey(x) === nkey(n)) || n;      // mesmo nome de outro segmento: junta os dois
        for (const p of st.profiles) if (draft.groups[p.key] === g) draft.groups[p.key] = target;
        draft.order = draft.order.map(x => (x === g ? target : x)); extra = extra.map(x => (x === g ? target : x));
        note(target !== n ? 'Segmentos juntados em “' + target + '”.' : ''); drawEditor();
      };
      return el('div', { className: 'grp' }, [inp, el('small', { textContent: plural(count(g), 'perfil', 'perfis') })]);
    });
    const profRows = st.profiles.map(p => {
      const sel = el('select'); sel.setAttribute('aria-label', 'Segmento de ' + p.name);
      for (const g of gs) sel.append(el('option', { value: g, textContent: g, selected: draft.groups[p.key] === g }));
      // segmento novo entra na lista no lugar de onde o perfil saiu (ex.: Centro automotivo onde ficava Autopeças)
      sel.onchange = () => { const prev = draft.groups[p.key]; if (!draft.order.includes(sel.value)) { const i = draft.order.indexOf(prev); draft.order.splice(i < 0 ? draft.order.length : i, 0, sel.value); } draft.groups[p.key] = sel.value; note(''); drawEditor(); };
      const kids = [el('b', { textContent: p.name }), sel];
      if (canHide) {
        const cb = el('input', { type: 'checkbox', checked: !draft.hidden.includes(p.key) });
        cb.onchange = () => { draft.hidden = cb.checked ? draft.hidden.filter(k => k !== p.key) : [...draft.hidden, p.key]; if (draft.hidden.length >= st.profiles.length) { draft.hidden.pop(); cb.checked = true; note('Deixe pelo menos um perfil visível.'); } };
        kids.push(el('label', {}, [cb, 'Mostrar']));
      }
      return el('div', { className: 'row' }, kids);
    });
    body.replaceChildren(el('h3', { textContent: 'Segmentos' }), ...segRows, el('div', { className: 'newg' }, [nw, add]), el('h3', { textContent: 'Perfis (' + st.profiles.length + ')' }), ...profRows);
  }
  function result() { const used = groupsOf().filter(g => st.profiles.some(p => draft.groups[p.key] === g)); return { groups: { ...draft.groups }, order: used, hidden: draft.hidden.slice() }; }
  function button(text, fn, primary) { const b = el('button', { type: 'button', textContent: text, className: primary ? 'primary' : '' }); b.onclick = async () => { b.disabled = true; try { await fn(); } finally { b.disabled = false; } }; return b; }
  async function api(method, path, body) {
    const r = await fetch('/api/v1' + path, { method, credentials: 'same-origin', headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.erro || 'Não foi possível salvar. Tente de novo.'); return d;
  }
  function fromServer(d) { st.profiles = d.profiles; st.goal = d.goal; st.official = d.official; st.hasMine = !!d.mine; st.layout = d.mine || d.official; }
  function openEditor() {
    const l = st.layout; draft = { groups: { ...l.groups }, order: l.order.slice(), hidden: (l.hidden || []).slice() }; extra = [];
    const acts = [];
    if (st.mode === 'account') {
      acts.push(button('Salvar para mim', async () => { try { fromServer(await api('PUT', '/apresentacao/minha', { layout: result() })); render(); $('dlg').close(); } catch (e) { note(e.message); } }, true));
      if (st.canOfficial) acts.push(button('Salvar como oficial', async () => {
        if (draft.hidden.length) return note('O oficial mostra todos os perfis lançados. Marque “Mostrar” em todos para salvar como oficial.');
        try { const d = await api('PUT', '/apresentacao/oficial', { layout: result() }); fromServer(d); if (d.mine) note('Oficial salvo. Você ainda vê a sua seleção; use “Voltar ao oficial” para ver o oficial.'); else $('dlg').close(); render(); } catch (e) { note(e.message); }
      }));
      if (st.hasMine) acts.push(button('Voltar ao oficial', async () => { try { fromServer(await api('PUT', '/apresentacao/minha', { layout: null })); render(); $('dlg').close(); } catch (e) { note(e.message); } }));
    } else {
      acts.push(button('Salvar neste navegador', () => { st.layout = result(); render(); let ok = true; try { localStorage.setItem(LS, JSON.stringify(st.layout)); } catch (_) { ok = false; } if (ok) $('dlg').close(); else note('Painel atualizado. Este navegador não deixou guardar: baixe a cópia para conservar a sua organização.'); }, true));
    }
    acts.push(button('Baixar cópia atualizada', async () => { st.layout = result(); render(); try { await download(); } catch (e) { note(e.message); } }));
    acts.push(button('Fechar', () => $('dlg').close()));
    $('dAct').replaceChildren(...acts); note(''); drawEditor(); $('dlg').showModal();
  }

  /* ---------- cópia independente (um arquivo .html com estilo, código, símbolo e a organização escolhida) ---------- */
  const text = async u => { const r = await fetch(u, { cache: 'no-cache' }); if (!r.ok) throw new Error('Não foi possível montar a cópia. Tente de novo.'); return r.text(); };
  const dataUrl = src => (src.startsWith('data:') ? Promise.resolve(src) : fetch(src).then(r => r.blob()).then(b => new Promise((ok, no) => { const f = new FileReader(); f.onload = () => ok(f.result); f.onerror = no; f.readAsDataURL(b); })));
  async function download() {
    const copy = document.documentElement.cloneNode(true), css = document.querySelector('link[rel=stylesheet]'), js = document.querySelector('script[src]');
    const style = document.createElement('style'), code = document.createElement('script');
    style.textContent = css ? await text(css.href) : document.querySelector('style').textContent;
    code.textContent = js ? await text(js.src) : [...document.scripts].find(s => !s.id && !s.src).textContent;
    copy.querySelector('#logo').setAttribute('src', await dataUrl($('logo').getAttribute('src')));
    for (const x of copy.querySelectorAll('link[rel=stylesheet], style, script:not(#seed)')) x.remove();
    copy.querySelector('head').append(style);
    copy.querySelector('#seed').textContent = JSON.stringify({ goal: st.goal, profiles: st.profiles, official: st.layout, mine: null, copy_id: Date.now().toString(36) }).replace(/</g, '\\u003c');
    copy.querySelector('#dlg').removeAttribute('open');
    for (const id of ['dBody', 'dAct', 'note']) copy.querySelector('#' + id).replaceChildren();   // o editor é montado de novo ao abrir
    copy.querySelector('body').append(code);
    const url = URL.createObjectURL(new Blob(['<!DOCTYPE html>\n' + copy.outerHTML], { type: 'text/html;charset=utf-8' }));
    const a = document.createElement('a'); a.href = url; a.download = 'BOUT_Apresentacao_Atualizada.html'; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    note('Cópia baixada: BOUT_Apresentacao_Atualizada.html');
  }

  /* ---------- início ---------- */
  $('edit').onclick = openEditor;
  function loadLocal() { try { const l = valid(JSON.parse(localStorage.getItem(LS))); if (l) st.layout = l; } catch (_) { /* sem nada guardado */ } }
  if (st.mode === 'local' || location.protocol === 'file:') { st.mode = 'local'; loadLocal(); render(); }
  else fetch('/api/v1/apresentacao', { credentials: 'same-origin' }).then(r => (r.ok ? r.json() : null)).then(d => {
    if (d) { st.mode = 'account'; st.canOfficial = !!d.can_official; fromServer(d); } else { st.mode = 'local'; loadLocal(); }
    render();
  }).catch(() => { st.mode = 'local'; loadLocal(); render(); });
})();
