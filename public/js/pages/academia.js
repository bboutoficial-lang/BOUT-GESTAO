// BOUT Academy: catálogo de cursos (BOUT e treinamentos internos), trilhas, aulas com vídeo incorporado, materiais,
// progresso, histórico, favoritos e avaliações. #/academia-bout: a equipe BOUT mantém o catálogo da BOUT.
import { get, post, put } from '../api.js';
import { $, $$, esc, icon, empty, errorBox, skeleton, modal, toast, toastError, busy, opts, badge, fmtDateTime, confirmDialog } from '../ui.js';

const readFile = f => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(f); });
const nl = s => esc(s).replace(/\n/g, '<br>');
const stars = n => '★'.repeat(Math.round(n || 0)) + '☆'.repeat(5 - Math.round(n || 0));
function cover(file) {
  return new Promise((ok, no) => { const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => { const k = Math.min(1, 960 / img.width), c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
      let q = 0.8, d = c.toDataURL('image/jpeg', q); while (d.length > 380000 && q > 0.4) { q -= 0.1; d = c.toDataURL('image/jpeg', q); } ok(d); };
    img.onerror = () => no(new Error('Imagem inválida')); img.src = url; });
}
const download = async (path) => { try { const f = await get(path); const bin = atob(f.data), u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  const url = URL.createObjectURL(new Blob([u8], { type: f.mime })), l = document.createElement('a'); l.href = url; l.download = f.name; document.body.append(l); l.click(); l.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000); } catch (x) { toastError(x); } };

export default async function render({ root, query, app, route }) {
  const BOUT = route.path === 'academia-bout';
  root.innerHTML = `<div class="ph"><div><h2>${esc(app.label(route))}</h2><p>${BOUT ? 'Catálogo de cursos da BOUT para os clientes, liberado conforme o plano.' : 'Cursos e trilhas para você e sua equipe aprenderem no seu ritmo.'}</p></div></div><div id="aTabs"></div><div id="aB">${skeleton(5)}</div>`;
  const box = $('#aB', root);
  let A, tab = BOUT ? 'editar' : (['catalogo', 'trilhas', 'historico', 'equipe', 'editar'].includes(query.get('aba')) ? query.get('aba') : 'catalogo'), filt = { cat: '', q: '', fav: false };
  const fail = e => { box.innerHTML = errorBox(e); const r = $('[data-retry]', box); if (r) r.onclick = show; };
  async function show() {
    box.innerHTML = skeleton(5);
    try {
      if (BOUT) { $('#aTabs', root).innerHTML = ''; return await editor('/admin/academy', true); }
      A = await get('/academy');
      const T = [['catalogo', 'Catálogo'], ['trilhas', 'Trilhas'], ['historico', 'Meu histórico'], ...(A.can.team ? [['equipe', 'Equipe'], ['editar', 'Cursos da empresa']] : [])];
      if (!T.some(t => t[0] === tab)) tab = 'catalogo';
      $('#aTabs', root).innerHTML = `<div class="seg fin-tabs" style="margin-bottom:18px">${T.map(([k, t]) => `<button data-tab="${k}" class="${tab === k ? 'on' : ''}">${t}</button>`).join('')}</div>`;
      $$('[data-tab]', root).forEach(b => b.onclick = () => { tab = b.dataset.tab; show(); });
      await ({ catalogo, trilhas, historico, equipe, editar: () => editor('/academy/edit', false) })[tab]();
    } catch (e) { fail(e); }
  }

  /* ----- aluno ----- */
  const card = c => `<a class="card" href="#" data-c="${c.id}" style="padding:0;overflow:hidden;display:flex;flex-direction:column;color:inherit;text-decoration:none">
      ${c.cover ? `<img src="${esc(c.cover)}" alt="" style="width:100%;aspect-ratio:16/9;object-fit:cover">` : `<div style="aspect-ratio:16/9;display:grid;place-items:center;background:var(--muted)">${icon('graduation-cap')}</div>`}
      <div style="padding:12px 14px;display:flex;flex-direction:column;gap:6px;flex:1"><div class="chips">${c.for_profile && c.profile_key ? badge('Para o seu perfil', 'success') : ''}${badge(c.category_label, c.own ? 'accent' : 'neutral')}${c.locked ? badge('Plano ' + c.min_plan_label.replace('BOUT ', ''), 'warning') : ''}${c.status === 'draft' ? badge('Rascunho', 'neutral') : ''}${c.fav ? badge('★ Favorito', 'neutral') : ''}</div>
        <b style="font-weight:600">${esc(c.title)}</b><span class="hint">${c.lessons} aula(s)${c.minutes ? ` · ${c.minutes} min` : ''} · ${esc(c.level_label)}${c.rating ? ` · ${c.rating.toLocaleString('pt-BR')} ★ (${c.ratings})` : ''}</span>
        ${c.done ? `<div style="margin-top:auto"><div style="height:6px;border-radius:99px;background:var(--muted);overflow:hidden"><i style="display:block;height:100%;width:${c.pct}%;background:var(--success)"></i></div><span class="hint">${c.completed_at ? 'Concluído' : c.pct + '% concluído'}</span></div>` : ''}</div></a>`;
  function catalogo() {
    // guias de outras profissões só aparecem ao escolher a categoria "Como usar o BOUT" (ou na busca)
    const list = A.courses.filter(c => (!filt.cat || c.category === filt.cat) && (!c.other_profile || filt.cat === 'sistema' || filt.q) && (!filt.fav || c.fav) && (!filt.q || (c.title + ' ' + (c.description || '')).toLowerCase().includes(filt.q.toLowerCase())));
    const cats = [...new Set(A.courses.map(c => c.category))];
    box.innerHTML = `${A.summary.continue ? `<div class="card" style="padding:12px 16px;margin-bottom:14px"><div class="row" style="gap:10px;align-items:center">${icon('graduation-cap')}<span class="grow">Continue de onde parou: <b>${esc(A.summary.continue.title)}</b></span><button class="btn primary sm" data-c="${A.summary.continue.id}">Continuar</button></div></div>` : ''}
      ${A.courses.length ? `<div class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:14px"><select class="select" id="fCat" style="width:auto">${opts([['', 'Todas as categorias'], ...cats.map(k => [k, A.categories[k]])], filt.cat)}</select>
        <label class="check"><input type="checkbox" id="fFav" ${filt.fav ? 'checked' : ''}> Só favoritos</label><input class="input grow" id="fQ" placeholder="Buscar curso" value="${esc(filt.q)}" style="min-width:180px"></div>
        ${list.length ? `<div class="grid g3">${list.map(card).join('')}</div>` : empty('search', 'Nenhum curso com esses filtros')}`
      : empty('graduation-cap', 'Nenhum curso disponível ainda', A.can.manage ? 'A BOUT publica cursos aqui. Você também pode criar treinamentos internos em "Cursos da empresa".' : 'Os cursos publicados pela BOUT e pela sua empresa aparecem aqui.')}`;
    const fc = $('#fCat', box); if (fc) { fc.onchange = e => { filt.cat = e.target.value; catalogo(); }; $('#fFav', box).onchange = e => { filt.fav = e.target.checked; catalogo(); }; let tm; $('#fQ', box).oninput = e => { clearTimeout(tm); tm = setTimeout(() => { filt.q = e.target.value; catalogo(); $('#fQ', box).focus(); }, 300); }; }
    $$('[data-c]', box).forEach(a => a.onclick = e => { e.preventDefault(); openCourse(a.dataset.c); });
  }
  function trilhas() {
    const byId = new Map(A.courses.map(c => [c.id, c]));
    box.innerHTML = A.tracks.length ? `<div class="stack">${A.tracks.map(t => { const cs = t.courses.map(i => byId.get(i)).filter(Boolean), done = cs.filter(c => c.completed_at).length;
        return `<div class="card"><div class="row" style="gap:8px;align-items:center;flex-wrap:wrap"><h3 style="font-size:15px;margin:0" class="grow">${esc(t.title)}</h3>${t.own ? badge('Da empresa', 'accent') : ''}${t.status === 'draft' ? badge('Rascunho', 'neutral') : ''}<span class="hint">${done} de ${cs.length} curso(s) concluído(s)</span></div>
          ${t.description ? `<p class="hint" style="margin:6px 0 10px">${esc(t.description)}</p>` : ''}<div class="list">${cs.map((c, i) => `<a href="#" data-c="${c.id}"><span class="t1">${i + 1}. ${esc(c.title)}</span><span class="hint">${c.locked ? 'plano ' + esc(c.min_plan_label) : c.completed_at ? 'concluído' : c.pct + '%'}</span></a>`).join('')}</div></div>`; }).join('')}</div>`
      : empty('layers', 'Nenhuma trilha ainda', 'Trilhas organizam cursos em sequência.');
    $$('[data-c]', box).forEach(a => a.onclick = e => { e.preventDefault(); openCourse(a.dataset.c); });
  }
  async function historico() {
    const r = await get('/academy/history');
    box.innerHTML = r.rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Curso</th><th>Última aula</th><th>Início</th><th>Último acesso</th><th>Situação</th></tr></thead><tbody>${r.rows.map(h => `<tr><td><a href="#" data-c="${h.course_id}">${esc(h.title)}</a></td><td>${esc(h.last_lesson || '—')}</td><td class="hint">${fmtDateTime(h.started_at)}</td><td class="hint">${fmtDateTime(h.last_at)}</td><td>${h.completed_at ? badge('Concluído', 'success') : badge('Em andamento', 'accent')}</td></tr>`).join('')}</tbody></table></div>`
      : empty('history', 'Você ainda não começou nenhum curso');
    $$('[data-c]', box).forEach(a => a.onclick = e => { e.preventDefault(); openCourse(a.dataset.c); });
  }
  async function equipe() {
    const r = await get('/academy/team');
    box.innerHTML = r.rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Pessoa</th><th>Curso</th><th>Progresso</th><th>Último acesso</th><th>Situação</th></tr></thead><tbody>${r.rows.map(x => `<tr><td>${esc(x.name)}</td><td>${esc(x.title)}</td><td class="num">${x.done}/${x.lessons}</td><td class="hint">${fmtDateTime(x.last_at)}</td><td>${x.completed_at ? badge('Concluído', 'success') : badge('Em andamento', 'accent')}</td></tr>`).join('')}</tbody></table></div>`
      : empty('users', 'Ninguém da equipe começou um curso ainda');
  }
  async function openCourse(id) {
    box.innerHTML = skeleton(5);
    let d; try { d = await get('/academy/courses/' + id); } catch (e) { box.innerHTML = errorBox(e, false); return; }
    const c = d.course; let cur = d.lessons.find(l => l.id === d.last_lesson_id) || d.lessons.find(l => !l.done) || d.lessons[0];
    const draw = () => {
      const done = d.lessons.filter(l => l.done).length, pct = d.lessons.length ? Math.round(done / d.lessons.length * 100) : 0;
      box.innerHTML = `<button class="btn ghost sm" data-back style="margin-bottom:10px">${icon('chevron-left')}Catálogo</button>
        <div class="card" style="margin-bottom:16px"><div class="row" style="gap:8px;align-items:center;flex-wrap:wrap"><h3 style="margin:0;font-size:18px" class="grow">${esc(c.title)}</h3>
          <button class="btn secondary sm" data-fav>${c.fav ? '★ Favorito' : '☆ Favoritar'}</button></div>
          <p class="hint" style="margin:6px 0 0">${esc(c.category_label)} · ${esc(c.level_label)}${c.instructor ? ' · ' + esc(c.instructor) : ''} · ${d.lessons.length} aula(s)${c.rating ? ` · ${c.rating.toLocaleString('pt-BR')} ★` : ''}</p>
          ${c.description ? `<p style="margin:10px 0 0">${nl(c.description)}</p>` : ''}
          ${c.locked ? `<p class="hint dn" style="margin:12px 0 0">${icon('lock')} Este curso faz parte do plano ${esc(c.min_plan_label)}. Veja os planos em Configurações › Plano.</p>`
            : `<div style="margin-top:12px"><div style="height:8px;border-radius:99px;background:var(--muted);overflow:hidden"><i style="display:block;height:100%;width:${pct}%;background:var(--success)"></i></div><span class="hint">${done} de ${d.lessons.length} aula(s) · ${pct}%</span></div>`}</div>
        ${c.locked ? `<div class="card"><h3 style="font-size:15px;margin:0 0 8px">Conteúdo</h3><div class="list">${d.lessons.map((l, i) => `<div class="row" style="padding:8px 0;border-bottom:1px solid var(--border)">${icon('lock')}<span class="grow">${i + 1}. ${esc(l.title)}</span>${l.duration_min ? `<span class="hint">${l.duration_min} min</span>` : ''}</div>`).join('')}</div></div>`
        : `<div class="ibx"><div class="card ibx-list">${d.lessons.map((l, i) => `<button class="ibx-it ${cur && l.id === cur.id ? 'on' : ''}" data-l="${l.id}"><span class="t1">${l.done ? '✓' : i + 1 + '.'} <span class="grow">${esc(l.title)}</span>${l.duration_min ? `<span class="hint" style="font-weight:400">${l.duration_min} min</span>` : ''}</span></button>`).join('')}</div>
          <div class="card">${cur ? `<h3 style="font-size:16px;margin:0 0 10px">${esc(cur.title)}</h3>
            ${cur.video ? `<video controls playsinline preload="metadata" src="${esc(cur.video)}" style="width:100%;aspect-ratio:16/9;border-radius:12px;background:var(--muted);display:block"></video>` : ''}
            ${!cur.video && cur.embed_url ? `<div style="position:relative;aspect-ratio:16/9;border-radius:12px;overflow:hidden;background:var(--muted)"><iframe src="${esc(cur.embed_url)}" title="${esc(cur.title)}" style="position:absolute;inset:0;width:100%;height:100%;border:0" allow="accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen" allowfullscreen loading="lazy" referrerpolicy="strict-origin-when-cross-origin"></iframe></div>` : ''}
            ${cur.body ? `<div style="margin-top:12px;white-space:pre-wrap">${esc(cur.body)}</div>` : ''}
            <div class="row" style="gap:8px;margin-top:14px;flex-wrap:wrap"><button class="btn ${cur.done ? 'secondary' : 'primary'}" data-done>${cur.done ? 'Desmarcar como concluída' : 'Marcar como concluída'}</button>${d.lessons.indexOf(cur) < d.lessons.length - 1 ? '<button class="btn secondary" data-next>Próxima aula</button>' : ''}</div>` : empty('graduation-cap', 'Sem aulas ainda')}</div></div>
          ${d.materials.length ? `<div class="card" style="margin-top:16px"><h3 style="font-size:15px;margin:0 0 8px">Materiais complementares</h3><div class="list">${d.materials.map(m => `<a href="#" data-m="${m.id}"><span class="t1">${icon('file-text')} ${esc(m.name)}</span><span class="hint">${(m.size / 1024).toFixed(0)} KB</span></a>`).join('')}</div></div>` : ''}
          <div class="card" style="margin-top:16px"><h3 style="font-size:15px;margin:0 0 8px">Avaliações</h3>
            ${done ? `<div class="row" style="gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:10px"><select class="select" id="rt" style="width:auto">${opts([['', 'Sua nota'], ...[5, 4, 3, 2, 1].map(n => [n, stars(n)])], d.my_review ? d.my_review.rating : '')}</select><input class="input grow" id="rc" maxlength="1000" placeholder="Comentário (opcional)" value="${esc(d.my_review && d.my_review.comment ? d.my_review.comment : '')}"><button class="btn secondary" data-rate>${d.my_review ? 'Atualizar avaliação' : 'Avaliar'}</button></div>` : '<p class="hint" style="margin:0 0 8px">Conclua uma aula para avaliar o curso.</p>'}
            ${d.reviews.length ? d.reviews.map(r => `<div style="padding:8px 0;border-top:1px solid var(--border)"><b style="font-weight:600">${esc(r.name)}</b> <span>${stars(r.rating)}</span>${r.comment ? `<p class="hint" style="margin:4px 0 0">${esc(r.comment)}</p>` : ''}</div>`).join('') : '<p class="hint" style="margin:0">Nenhuma avaliação ainda.</p>'}</div>`}`;
      $('[data-back]', box).onclick = () => show();
      $('[data-fav]', box).onclick = async () => { try { await post(`/academy/courses/${c.id}/favorite`, { on: !c.fav }); c.fav = !c.fav; draw(); } catch (x) { toastError(x); } };
      $$('[data-l]', box).forEach(b => b.onclick = () => { cur = d.lessons.find(l => l.id === b.dataset.l); post(`/academy/lessons/${cur.id}/open`, {}).catch(() => {}); draw(); });
      const dn = $('[data-done]', box); if (dn) dn.onclick = async ev => { busy(ev.currentTarget, true); try { await post(`/academy/lessons/${cur.id}/complete`, { done: !cur.done }); cur.done = !cur.done; draw(); } catch (x) { toastError(x); busy(ev.currentTarget, false); } };
      const nx = $('[data-next]', box); if (nx) nx.onclick = () => { cur = d.lessons[d.lessons.indexOf(cur) + 1]; post(`/academy/lessons/${cur.id}/open`, {}).catch(() => {}); draw(); };
      $$('[data-m]', box).forEach(a => a.onclick = e => { e.preventDefault(); download('/academy/materials/' + a.dataset.m); });
      const rb = $('[data-rate]', box); if (rb) rb.onclick = async () => { const n = Number($('#rt', box).value); if (!n) { toastError({ message: 'Escolha a nota' }); return; } try { await post(`/academy/courses/${c.id}/review`, { rating: n, comment: $('#rc', box).value }); toast('Avaliação salva', { tone: 'success' }); openCourse(c.id); } catch (x) { toastError(x); } };
    };
    if (cur && !c.locked) post(`/academy/lessons/${cur.id}/open`, {}).catch(() => {});
    draw();
  }

  /* ----- edição (empresa ou BOUT) ----- */
  async function editor(base, bout) {
    const E = await get(base + '/courses');
    box.innerHTML = `<div class="card" style="margin-bottom:16px"><div class="row" style="gap:8px;align-items:center"><h3 style="font-size:15px;margin:0" class="grow">${bout ? 'Cursos da BOUT' : 'Treinamentos internos da empresa'}</h3><button class="btn primary sm" data-new>${icon('plus')}Novo curso</button></div>
        ${E.courses.length ? `<div class="list" style="margin-top:8px">${E.courses.map(c => `<a href="#" data-ed="${c.id}"><span class="t1">${esc(c.title)}</span><span class="hint">${esc(c.category_label)} · ${c.lessons} aula(s)${bout ? ' · ' + esc(E.plans[c.min_plan]) : ''}</span>${badge(c.status === 'published' ? 'Publicado' : 'Rascunho', c.status === 'published' ? 'success' : 'neutral')}</a>`).join('')}</div>`
          : `<p class="hint" style="margin:8px 0 0">${bout ? 'Crie os cursos de marketing, vendas, gestão, finanças, e-commerce, liderança, IA e produtividade.' : 'Crie treinamentos para a sua equipe: atendimento, processos, produtos…'}</p>`}</div>
      <div class="card"><div class="row" style="gap:8px;align-items:center"><h3 style="font-size:15px;margin:0" class="grow">Trilhas</h3>${E.courses.length ? `<button class="btn secondary sm" data-tnew>${icon('plus')}Nova trilha</button>` : ''}</div>
        ${E.tracks.length ? `<div class="list" style="margin-top:8px">${E.tracks.map(t => `<a href="#" data-ted="${t.id}"><span class="t1">${esc(t.title)}</span><span class="hint">${t.courses.length} curso(s)</span>${badge(t.status === 'published' ? 'Publicada' : 'Rascunho', t.status === 'published' ? 'success' : 'neutral')}</a>`).join('')}</div>` : '<p class="hint" style="margin:8px 0 0">Trilhas juntam cursos em uma sequência recomendada.</p>'}</div>`;
    const again = () => editor(base, bout).catch(fail);
    $('[data-new]', box).onclick = () => courseForm(base, bout, E, null, again);
    $$('[data-ed]', box).forEach(a => a.onclick = e => { e.preventDefault(); courseEdit(base, bout, E, a.dataset.ed); });
    const tn = $('[data-tnew]', box); if (tn) tn.onclick = () => trackForm(base, E, null, again);
    $$('[data-ted]', box).forEach(a => a.onclick = e => { e.preventDefault(); trackForm(base, E, E.tracks.find(t => t.id === a.dataset.ted), again); });
  }
  function courseForm(base, bout, E, c, done) {
    let cv = c ? c.cover : null;
    const m = modal({ title: c ? 'Editar curso' : 'Novo curso', size: 'lg', body: `<form id="cF" class="form-grid" novalidate>
        <label class="field full"><span>Título</span><input class="input" name="title" maxlength="160" value="${esc(c ? c.title : '')}"></label>
        ${bout ? `<label class="field"><span>Categoria</span><select class="select" name="category">${opts(Object.entries(E.categories).filter(([k]) => k !== 'interno'), c ? c.category : 'gestao')}</select></label>` : ''}
        <label class="field"><span>Nível</span><select class="select" name="level">${opts(Object.entries(E.levels), c ? c.level : 'basic')}</select></label>
        ${bout ? `<label class="field"><span>Liberado a partir do plano</span><select class="select" name="min_plan">${opts(Object.entries(E.plans), c ? c.min_plan : 'start')}</select></label>` : ''}
        <label class="field"><span>Instrutor (opcional)</span><input class="input" name="instructor" maxlength="120" value="${esc(c && c.instructor ? c.instructor : '')}"></label>
        <label class="field full"><span>Descrição</span><textarea class="textarea" name="description" rows="4" maxlength="4000">${esc(c && c.description ? c.description : '')}</textarea></label>
        <div class="field full"><span>Capa (opcional)</span><div class="row" style="gap:10px;align-items:center"><img id="cvI" alt="" style="width:96px;aspect-ratio:16/9;object-fit:cover;border-radius:8px;border:1px solid var(--border);${cv ? '' : 'display:none'}" src="${esc(cv || '')}">
          <label class="btn secondary sm" style="cursor:pointer">${icon('upload')}Escolher imagem<input type="file" accept="image/png,image/jpeg,image/webp" id="cvF" hidden></label></div></div></form>`,
      actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn primary" data-ok>Salvar</button>' });
    $('#cvF', m.el).onchange = async e => { try { cv = await cover(e.target.files[0]); const i = $('#cvI', m.el); i.src = cv; i.style.display = ''; } catch (x) { toastError(x); } };
    $('[data-ok]', m.el).onclick = async ev => { const b = { ...Object.fromEntries(new FormData($('#cF', m.el)).entries()), cover: cv }, btn = ev.currentTarget; busy(btn, true);
      try { const r = c ? await put(`${base}/courses/${c.id}`, b) : await post(base + '/courses', b); m.close(); toast('Curso salvo', { tone: 'success' }); c ? done() : courseEdit(base, bout, E, r.id); } catch (x) { toastError(x); busy(btn, false); } };
  }
  async function courseEdit(base, bout, E, id) {
    box.innerHTML = skeleton(4);
    let d; try { d = await get(`${base}/courses/${id}`); } catch (e) { fail(e); return; }
    const c = d.course, again = () => courseEdit(base, bout, E, id);
    box.innerHTML = `<button class="btn ghost sm" data-back style="margin-bottom:10px">${icon('chevron-left')}Voltar</button>
      <div class="card" style="margin-bottom:16px"><div class="row" style="gap:8px;align-items:center;flex-wrap:wrap"><h3 style="margin:0;font-size:17px" class="grow">${esc(c.title)}</h3>${badge(c.status === 'published' ? 'Publicado' : 'Rascunho', c.status === 'published' ? 'success' : 'neutral')}
        <button class="btn secondary sm" data-edc>Editar dados</button><button class="btn ${c.status === 'published' ? 'secondary' : 'primary'} sm" data-pub>${c.status === 'published' ? 'Voltar para rascunho' : 'Publicar'}</button><button class="btn ghost sm" data-arc aria-label="Arquivar curso">${icon('archive')}</button></div>
        <p class="hint" style="margin:6px 0 0">${esc(E.categories[c.category])} · ${esc(E.levels[c.level])}${bout ? ' · a partir do ' + esc(E.plans[c.min_plan]) : ''}</p></div>
      <div class="card" style="margin-bottom:16px"><div class="row" style="gap:8px;align-items:center;margin-bottom:6px"><h3 style="font-size:15px;margin:0" class="grow">Aulas</h3><button class="btn primary sm" data-ln>${icon('plus')}Nova aula</button></div>
        ${d.lessons.length ? d.lessons.map((l, i) => `<div class="row" style="gap:8px;align-items:center;padding:8px 0;border-bottom:1px solid var(--border);flex-wrap:wrap"><span class="grow"><b style="font-weight:600">${i + 1}. ${esc(l.title)}</b> <span class="hint">${l.video_id ? (l.video_ready ? 'vídeo enviado' : 'vídeo em envio') : l.embed_url ? 'vídeo (link)' : 'texto'}${l.duration_min ? ' · ' + l.duration_min + ' min' : ''}</span></span>
            <button class="btn ghost sm" data-mv="${l.id}" data-v="up" ${i ? '' : 'disabled'} aria-label="Subir">↑</button><button class="btn ghost sm" data-mv="${l.id}" data-v="down" ${i < d.lessons.length - 1 ? '' : 'disabled'} aria-label="Descer">↓</button><button class="btn secondary sm" data-le="${l.id}">Editar</button><button class="btn ghost sm" data-la="${l.id}" aria-label="Arquivar aula">${icon('archive')}</button></div>`).join('') : '<p class="hint" style="margin:0">Nenhuma aula. Use links do YouTube ou do Vimeo para as videoaulas.</p>'}</div>
      <div class="card"><div class="row" style="gap:8px;align-items:center;margin-bottom:6px"><h3 style="font-size:15px;margin:0" class="grow">Materiais complementares</h3><label class="btn secondary sm" style="cursor:pointer">${icon('upload')}Enviar arquivo<input type="file" id="mF" hidden></label></div>
        ${d.materials.length ? d.materials.map(x => `<div class="row" style="gap:8px;align-items:center;padding:8px 0;border-bottom:1px solid var(--border)">${icon('file-text')}<span class="grow">${esc(x.name)} <span class="hint">${(x.size / 1024).toFixed(0)} KB</span></span><button class="btn ghost sm" data-ma="${x.id}" aria-label="Retirar material">${icon('archive')}</button></div>`).join('') : '<p class="hint" style="margin:0">PDFs, planilhas e apresentações de até 3 MB.</p>'}</div>`;
    $('[data-back]', box).onclick = () => editor(base, bout).catch(fail);
    $('[data-edc]', box).onclick = () => courseForm(base, bout, E, c, again);
    $('[data-pub]', box).onclick = async () => { try { await put(`${base}/courses/${c.id}`, { status: c.status === 'published' ? 'draft' : 'published' }); toast(c.status === 'published' ? 'Curso voltou para rascunho' : 'Curso publicado', { tone: 'success' }); again(); } catch (x) { toastError(x); } };
    $('[data-arc]', box).onclick = async () => { if (!await confirmDialog({ title: 'Arquivar o curso?', message: 'Ele some do catálogo. O progresso já feito fica guardado.', confirm: 'Arquivar' })) return; try { await put(`${base}/courses/${c.id}`, { archive: true }); editor(base, bout).catch(fail); } catch (x) { toastError(x); } };
    const lessonForm = l => {
      let videoId = l && l.video_id && l.video_ready ? l.video_id : null, uploading = false;
      const m = modal({ title: l ? 'Editar aula' : 'Nova aula', size: 'lg', body: `<form id="lF" class="form-grid" novalidate><label class="field full"><span>Título</span><input class="input" name="title" maxlength="160" value="${esc(l ? l.title : '')}"></label>
          <div class="field full"><span>Vídeo da aula</span>
            <div class="row" style="gap:8px;align-items:center;flex-wrap:wrap"><label class="btn secondary sm" style="cursor:pointer">${icon('upload')}Enviar vídeo do computador ou celular<input type="file" id="vF" accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov" hidden></label>
              <span class="hint" id="vN">${videoId ? `Vídeo enviado: ${esc(l.video_name || '')}` : 'MP4, WebM ou MOV'}</span>${videoId ? '<button class="btn ghost sm" type="button" id="vX">Tirar vídeo</button>' : ''}</div>
            <div id="vP" style="margin-top:8px;display:none"><div style="height:8px;border-radius:99px;background:var(--muted);overflow:hidden"><i id="vB" style="display:block;height:100%;width:0;background:var(--primary)"></i></div><span class="hint" id="vS"></span></div>
            <p class="hint" id="vQ" style="margin-top:4px"></p></div>
          <label class="field full"><span>Ou link do vídeo (YouTube ou Vimeo)</span><input class="input" name="video_url" maxlength="300" value="${esc(l && l.video_url ? l.video_url : '')}" placeholder="https://www.youtube.com/watch?v=..."></label>
          <label class="field"><span>Duração (min)</span><input class="input num" type="number" name="duration_min" min="1" max="600" value="${l && l.duration_min ? l.duration_min : ''}"></label>
          <label class="field full"><span>Texto da aula (opcional)</span><textarea class="textarea" name="body" rows="6" maxlength="20000">${esc(l && l.body ? l.body : '')}</textarea></label></form>`,
        actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn primary" data-ok>Salvar</button>' });
      const ok = $('[data-ok]', m.el), mb = n => (n >= 1073741824 ? (n / 1073741824).toFixed(1).replace('.', ',') + ' GB' : Math.round(n / 1048576) + ' MB');
      get(`${base}/storage`).then(s => { $('#vQ', m.el).textContent = `Até ${s.max_label} por vídeo${s.free_label ? ` · espaço livre no servidor: ${s.free_label}` : ''}. O vídeo fica guardado no BOUT e só quem tem acesso ao curso assiste.`; }).catch(() => {});
      const vx = $('#vX', m.el); if (vx) vx.onclick = () => { videoId = null; $('#vN', m.el).textContent = 'Sem vídeo enviado'; vx.remove(); };
      // envio em partes de 4 MB; se a internet cair, pergunta ao servidor o que já chegou e continua dali
      $('#vF', m.el).onchange = async e => {
        const f = e.target.files[0]; if (!f) return;
        const type = f.type || ({ mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime' })[(f.name.split('.').pop() || '').toLowerCase()] || '';
        uploading = true; busy(ok, true); $('#vP', m.el).style.display = ''; const bar = $('#vB', m.el), stx = $('#vS', m.el);
        const show = (n, extra = '') => { bar.style.width = Math.round(n / f.size * 100) + '%'; stx.textContent = `Enviando ${Math.round(n / f.size * 100)}% (${mb(n)} de ${mb(f.size)})${extra}`; };
        try {
          const v = await post(`${base}/videos`, { name: f.name.slice(0, 160), mime: type, size: f.size }); let at = 0, fails = 0; show(0);
          while (at < f.size) {
            try {
              const r = await fetch(`/api/v1${base}/videos/${v.id}/chunk?offset=${at}`, { method: 'PUT', credentials: 'same-origin', headers: { 'content-type': 'application/octet-stream', 'x-bout-upload': '1' }, body: f.slice(at, at + v.chunk) });
              const j = await r.json().catch(() => ({}));
              if (r.status === 409 && typeof j.received === 'number') { at = j.received; continue; }
              if (!r.ok) throw Object.assign(new Error(j.erro || 'Falha no envio'), { status: r.status });
              at = j.received; fails = 0; show(at);
            } catch (x) {
              if (x.status) throw x;
              if (++fails > 8) throw new Error('Sem conexão. Escolha o mesmo arquivo de novo mais tarde para enviar outra vez.');
              show(at, ' · sem conexão, tentando de novo…'); await new Promise(r => setTimeout(r, 3000));
              try { at = (await get(`${base}/videos/${v.id}`)).received; } catch (_) { /* tenta de novo */ }
            }
          }
          videoId = v.id; $('#vN', m.el).textContent = `Vídeo enviado: ${f.name}`; stx.textContent = 'Vídeo enviado. Salve a aula para publicar.'; bar.style.width = '100%';
          const vu = $('[name=video_url]', m.el); if (vu) vu.value = '';
        } catch (x) { toastError(x); stx.textContent = 'Envio interrompido: ' + x.message; }
        finally { uploading = false; busy(ok, false); e.target.value = ''; }
      };
      ok.onclick = async ev => { if (uploading) return toast('Aguarde o envio do vídeo terminar', { tone: 'error' });
        const b = { ...Object.fromEntries(new FormData($('#lF', m.el)).entries()), video_id: videoId }, btn = ev.currentTarget; busy(btn, true);
        try { l ? await put(`${base}/lessons/${l.id}`, b) : await post(`${base}/courses/${c.id}/lessons`, b); m.close(); again(); } catch (x) { toastError(x); busy(btn, false); } };
    };
    $('[data-ln]', box).onclick = () => lessonForm(null);
    $$('[data-le]', box).forEach(b => b.onclick = () => lessonForm(d.lessons.find(l => l.id === b.dataset.le)));
    $$('[data-mv]', box).forEach(b => b.onclick = async () => { try { await put(`${base}/lessons/${b.dataset.mv}`, { move: b.dataset.v }); again(); } catch (x) { toastError(x); } });
    $$('[data-la]', box).forEach(b => b.onclick = async () => { if (!await confirmDialog({ title: 'Arquivar a aula?', message: 'Ela sai do curso.', confirm: 'Arquivar' })) return; try { await put(`${base}/lessons/${b.dataset.la}`, { archive: true }); again(); } catch (x) { toastError(x); } });
    $('#mF', box).onchange = async e => { const f = e.target.files[0]; if (!f) return; if (f.size > 3145728) { toastError({ message: 'O arquivo pode ter até 3 MB' }); return; } try { await post(`${base}/courses/${c.id}/materials`, { name: f.name, mime: f.type || 'application/octet-stream', data: await readFile(f) }); toast('Material enviado', { tone: 'success' }); again(); } catch (x) { toastError(x); } };
    $$('[data-ma]', box).forEach(b => b.onclick = async () => { try { await put(`${base}/materials/${b.dataset.ma}`, {}); again(); } catch (x) { toastError(x); } });
  }
  function trackForm(base, E, t, done) {
    const sel = new Set(t ? t.courses : []);
    const m = modal({ title: t ? 'Editar trilha' : 'Nova trilha', size: 'lg', body: `<form id="tF" class="form-grid" novalidate><label class="field full"><span>Título</span><input class="input" name="title" maxlength="160" value="${esc(t ? t.title : '')}"></label>
        <label class="field full"><span>Descrição</span><textarea class="textarea" name="description" rows="3" maxlength="2000">${esc(t && t.description ? t.description : '')}</textarea></label>
        <label class="field"><span>Status</span><select class="select" name="status">${opts([['draft', 'Rascunho'], ['published', 'Publicada']], t ? t.status : 'draft')}</select></label>
        <div class="field full"><span>Cursos (na ordem em que aparecem)</span><div class="stack" style="gap:6px">${E.courses.map(c => `<label class="check"><input type="checkbox" value="${c.id}" ${sel.has(c.id) ? 'checked' : ''}> ${esc(c.title)}</label>`).join('')}</div></div></form>`,
      actions: `${t ? '<button class="btn ghost" data-ar>Arquivar</button>' : ''}<button class="btn secondary" data-close>Voltar</button><button class="btn primary" data-ok>Salvar</button>` });
    $('[data-ok]', m.el).onclick = async ev => { const f = $('#tF', m.el), b = { title: f.title.value, description: f.description.value, status: f.status.value, courses: $$('input[type=checkbox]:checked', m.el).map(i => i.value) }, btn = ev.currentTarget; busy(btn, true);
      try { t ? await put(`${base}/tracks/${t.id}`, b) : await post(base + '/tracks', b); m.close(); done(); } catch (x) { toastError(x); busy(btn, false); } };
    const ar = $('[data-ar]', m.el); if (ar) ar.onclick = async () => { try { await put(`${base}/tracks/${t.id}`, { archive: true }); m.close(); done(); } catch (x) { toastError(x); } };
  }

  // vindo da TV do topo ("Continuar"): abre o curso direto
  show().then(() => { const c = !BOUT && query.get('curso'); if (c) openCourse(c); });
}
