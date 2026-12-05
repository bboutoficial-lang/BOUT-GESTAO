// BOUT Personal (perfil Personal trainer): painel Hoje, alunos, fichas A/B com versão (rascunho → publicar; editar cria a
// próxima versão e preserva a anterior), treinos previstos, link do aluno e execuções com carga prescrita × feita.
import { get, post, put } from '../api.js';
import { $, $$, esc, icon, empty, errorBox, skeleton, drawer, modal, toast, toastError, busy, opts, badge, fmtDateFull, fmtDateTime, confirmDialog } from '../ui.js';

const PS = { draft: ['Rascunho', 'warning'], published: ['Publicada', 'success'], replaced: ['Versão anterior', 'neutral'], archived: ['Arquivada', 'neutral'] };
const num = x => (x === null || x === undefined ? '' : String(x / 100).replace('.', ','));
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const WD = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

export default async function render({ root, query, app, route }) {
  let S; try { S = await get('/fitness/setup'); } catch (e) { root.innerHTML = errorBox(e, false); return; }
  const M = S.can.manage;
  const TABS = [['hoje', 'Hoje', 'layout-dashboard'], ['alunos', 'Alunos', 'users'], ['execucoes', 'Execuções', 'activity'], ...(M ? [['indicadores', 'Indicadores', 'bar-chart']] : [])];
  const st = { tab: TABS.some(t => t[0] === query.get('aba')) ? query.get('aba') : 'hoje', est: query.get('status') || '', from: addDays(S.today, -27), to: S.today };
  root.innerHTML = `<div class="ph"><div><h2>${esc(app.label(route))}</h2><p>Alunos, fichas de treino com versão e o que cada aluno executou.</p></div>
    <div class="actions">${M ? `<button class="btn primary" id="nA">${icon('plus')}Novo aluno</button>` : ''}</div></div>
    <div class="seg fin-tabs" style="margin-bottom:18px">${TABS.map(([k, t, ic]) => `<button data-tab="${k}">${icon(ic)}${t}</button>`).join('')}</div><div id="ptB">${skeleton(6)}</div>`;
  const box = $('#ptB', root);
  const show = async () => {
    $$('[data-tab]', root).forEach(b => b.classList.toggle('on', b.dataset.tab === st.tab));
    history.replaceState(null, '', `#/${route.path}?aba=${st.tab}${st.est ? '&status=' + st.est : ''}`);
    try { await ({ hoje, alunos, execucoes, indicadores })[st.tab](); } catch (e) { box.innerHTML = errorBox(e); const r = $('[data-retry]', box); if (r) r.onclick = show; }
  };
  root.addEventListener('click', e => { const t = e.target.closest('[data-tab]'); if (t) { st.tab = t.dataset.tab; st.est = ''; show(); } });
  const nA = $('#nA', root); if (nA) nA.onclick = () => newStudent();

  /* ----- Hoje ----- */
  async function hoje() {
    const H = await get('/fitness/today');
    box.innerHTML = `<div class="grid" style="margin-bottom:14px;grid-template-columns:repeat(auto-fit,minmax(min(100%,190px),1fr))">
        <div class="card kpi"><div class="l">Alunos do dia</div><div class="v num">${H.students_today.length}</div><div class="hint">${H.students_today.slice(0, 3).map(s => esc(s.student)).join(', ') || 'Nenhum treino previsto hoje'}</div></div>
        <div class="card kpi"><div class="l">Treinos concluídos hoje</div><div class="v num">${H.done.length}</div><div class="hint">${H.done.slice(0, 3).map(s => esc(s.student)).join(', ') || '—'}</div></div>
        <div class="card kpi click" id="kP" tabindex="0"><div class="l">Execuções pendentes</div><div class="v num">${H.pending.length}</div><div class="hint">começadas e não concluídas</div></div></div>
      <section class="card"><div class="card-h"><h3>Treinos de hoje</h3><span class="hint">Atualizado às ${new Date(H.updated_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span></div>
        ${H.students_today.length ? `<div class="list">${H.students_today.map(s => `<div class="click" data-st="${s.student_id}"><span class="t1"><b>${esc(s.student)}</b><br><span class="hint">Treino ${esc(s.label)}${s.workout ? ' · ' + esc(s.workout) : ''}</span></span>${badge(s.exec_status === 'done' ? 'Concluído' : s.exec_status === 'in_progress' ? 'Em andamento' : 'Previsto', s.exec_status === 'done' ? 'success' : s.exec_status ? 'warning' : 'accent')}</div>`).join('')}</div>`
          : empty('activity', 'Nenhum treino previsto hoje', M ? 'Cadastre um aluno, monte a ficha A/B, publique e marque os dias de treino.' : '', M ? '<button class="btn primary" id="hFirst">Cadastrar o primeiro aluno</button>' : '')}</section>`;
    $('#kP', box).onclick = () => { st.tab = 'execucoes'; st.est = 'in_progress'; show(); };
    const hf = $('#hFirst', box); if (hf) hf.onclick = () => newStudent();
    $$('[data-st]', box).forEach(el => el.onclick = () => studentDrawer(el.dataset.st));
  }

  /* ----- Alunos ----- */
  async function alunos() {
    const r = await get('/fitness/students');
    box.innerHTML = r.rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Aluno</th><th class="hm">Objetivo</th><th>Ficha</th><th>Último treino</th></tr></thead><tbody>${r.rows.map(s => `<tr class="click" data-st="${s.id}">
        <td><b style="font-weight:550">${esc(s.name)}</b>${s.token_created_at ? '' : ' ' + badge('Sem link', 'neutral')}</td><td class="hm">${esc(s.goal || '—')}</td><td>${s.plan_version ? `versão ${s.plan_version}` : 'sem ficha publicada'}${s.drafts ? ' ' + badge('Rascunho', 'warning') : ''}</td><td>${s.last_workout ? fmtDateFull(s.last_workout) : '—'}</td></tr>`).join('')}</tbody></table></div>`
      : empty('users', 'Nenhum aluno ainda', 'Cadastre o aluno, monte a ficha e mande o link para ele registrar os treinos no celular.', M ? '<button class="btn primary" id="aFirst">Cadastrar aluno</button>' : '');
    const af = $('#aFirst', box); if (af) af.onclick = () => newStudent();
    $$('[data-st]', box).forEach(tr => tr.onclick = () => studentDrawer(tr.dataset.st));
  }
  function newStudent() {
    const m = modal({ title: 'Novo aluno', body: `<form id="sF" class="form-grid" novalidate><label class="field full"><span>Nome *</span><input class="input" name="name" maxlength="120"></label><label class="field"><span>WhatsApp</span><input class="input" name="phone" inputmode="tel" maxlength="30"></label><label class="field"><span>Objetivo</span><input class="input" name="goal" maxlength="300" placeholder="Ex.: hipertrofia"></label></form>`, actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Cadastrar</button>' });
    $('[data-ok]', m.el).onclick = async e => { const f = $('#sF', m.el); busy(e.currentTarget, true); try { const r = await post('/fitness/students', { name: f.name.value, phone: f.phone.value, goal: f.goal.value }); m.close(); toast('Aluno cadastrado', { tone: 'success' }); if (st.tab === 'alunos') alunos(); studentDrawer(r.id); } catch (x) { toastError(x); busy(e.currentTarget, false); } };
  }
  async function studentDrawer(id) {
    let A; try { A = await get('/fitness/students/' + id); } catch (x) { return toastError(x); }
    const d = drawer({ title: A.name, body: '<div id="sd"></div>', footer: '<span class="grow"></span><button class="btn secondary" data-close>Fechar</button>' });
    const reload = async () => { A = await get('/fitness/students/' + id); draw(); };
    const draw = () => {
      const cur = A.current, draft = A.plans.find(p => p.status === 'draft');
      $('#sd', d.el).innerHTML = `<p style="margin:0 0 10px">${A.goal ? `Objetivo: <b>${esc(A.goal)}</b>` : ''}</p>
        ${M ? `<div class="row" style="gap:6px;flex-wrap:wrap;margin-bottom:12px"><button class="btn secondary sm" id="lk">${icon('link')}${A.has_link ? 'Gerar link novo' : 'Gerar link do aluno'}</button>
          ${draft ? `<button class="btn primary sm" data-pe="${draft.id}">Continuar rascunho (versão ${draft.version})</button>` : cur ? `<button class="btn secondary sm" data-ed="${cur.id}">${icon('edit')}Editar ficha (cria a versão ${(A.plans[0] || {}).version + 1})</button>` : '<button class="btn primary sm" id="np">Montar a ficha</button>'}
          ${cur ? '<button class="btn secondary sm" id="sc">Marcar treinos</button>' : ''}</div>` : ''}
        <div id="lkOut"></div>
        <h4 style="margin:6px 0">Ficha publicada</h4>
        ${cur ? `<p class="hint" style="margin:0 0 8px">${esc(cur.name)} · versão ${cur.version} · publicada em ${fmtDateTime(cur.published_at)}</p>${cur.workouts.map(w => `<div class="card" style="margin-bottom:8px;padding:10px 12px"><b>Treino ${esc(w.label)}${w.name ? ' · ' + esc(w.name) : ''}</b>
          <div class="list">${w.exercises.map(e => `<div><span class="t1">${esc(e.name)}<br><span class="hint">${e.sets} × ${esc(e.reps)} · ${esc(e.load_label)}${e.rest_s ? ` · ${e.rest_s}s` : ''}</span></span></div>`).join('')}</div></div>`).join('')}` : '<p class="hint">Nenhuma ficha publicada ainda.</p>'}
        <h4 style="margin:14px 0 6px">Próximos treinos</h4>
        ${A.schedule.filter(s => s.date >= S.today).length ? `<div class="chips">${A.schedule.filter(s => s.date >= S.today).slice(0, 12).map(s => badge(`${fmtDateFull(s.date)} · ${s.label}${s.status === 'done' ? ' ✓' : ''}`, s.status === 'done' ? 'success' : s.status === 'canceled' ? 'neutral' : 'accent')).join('')}</div>` : '<p class="hint">Nenhum treino marcado.</p>'}
        <h4 style="margin:14px 0 6px">Execuções recentes</h4>
        ${A.executions.length ? `<div class="list">${A.executions.map(e => `<div class="click" data-ex="${e.id}"><span class="t1">${fmtDateFull(e.date)} · Treino ${esc(e.workout_label)}<br><span class="hint">${e.sets_done} de ${e.sets_total} séries · ficha versão ${e.plan_version} · ${e.source === 'student' ? 'registrado pelo aluno' : 'registrado pelo personal'}</span></span>${badge(e.status === 'done' ? 'Concluído' : 'Em andamento', e.status === 'done' ? 'success' : 'warning')}</div>`).join('')}</div>` : '<p class="hint">Nenhuma execução ainda.</p>'}
        <h4 style="margin:14px 0 6px">Versões da ficha</h4>
        <div class="list">${A.plans.map(p => `<div><span class="t1">Versão ${p.version} · ${esc(p.name)}<br><span class="hint">${p.published_at ? 'publicada em ' + fmtDateTime(p.published_at) : 'criada em ' + fmtDateTime(p.created_at)}</span></span>${badge(...PS[p.status])}</div>`).join('') || '<p class="hint">Nenhuma.</p>'}</div>`;
      const on = (s, fn) => { const el = $(s, d.el); if (el) el.onclick = fn; };
      on('#lk', async () => { if (A.has_link && !await confirmDialog({ title: 'Gerar link novo?', message: 'O link anterior deixa de funcionar. Mande o novo para o aluno.', confirm: 'Gerar' })) return;
        try { const r = await post(`/fitness/students/${id}/link`, {}); A.has_link = true; const wa = A.phone && A.phone.replace(/\D/g, '').length >= 10 ? `https://wa.me/${A.phone.replace(/\D/g, '').length <= 11 ? '55' : ''}${A.phone.replace(/\D/g, '')}?text=${encodeURIComponent(`Olá, ${A.name.split(' ')[0]}! Este é o seu link para ver a ficha e registrar os treinos: ${r.url}`)}` : null;
          $('#lkOut', d.el).innerHTML = `<div class="callout" style="margin-bottom:12px">${icon('link')}<div><b>Link do aluno</b> (aparece só agora; copie e envie):<br><input class="input" id="lkU" readonly value="${esc(r.url)}" style="margin-top:6px"><div class="row" style="gap:6px;margin-top:6px"><button class="btn secondary sm" id="cp">Copiar</button>${wa ? `<a class="btn primary sm" target="_blank" rel="noopener" href="${esc(wa)}">Enviar no WhatsApp</a>` : ''}</div></div></div>`;
          on('#cp', () => { navigator.clipboard.writeText(r.url).then(() => toast('Link copiado')); }); const u = $('#lkU', d.el); if (u) u.onclick = () => u.select(); } catch (x) { toastError(x); } });
      on('#np', () => planEditor(A, null, reload));
      $$('[data-pe]', d.el).forEach(b => b.onclick = async () => { try { planEditor(A, await get('/fitness/plans/' + b.dataset.pe), reload); } catch (x) { toastError(x); } });
      $$('[data-ed]', d.el).forEach(b => b.onclick = async () => { try { const r = await post(`/fitness/plans/${b.dataset.ed}/edit`, {}); planEditor(A, await get('/fitness/plans/' + r.id), reload); } catch (x) { toastError(x); } });
      on('#sc', () => scheduleForm(A, reload));
      $$('[data-ex]', d.el).forEach(el => el.onclick = () => execModal(el.dataset.ex));
    };
    draw();
  }
  // Editor da ficha: treinos A/B com exercícios; salvar rascunho ou publicar (versão nova; a anterior fica guardada)
  function planEditor(A, plan, done) {
    const W = plan ? plan.workouts.map(w => ({ label: w.label, name: w.name || '', exercises: w.exercises.map(e => ({ name: e.name, sets: e.sets, reps: e.reps, load: num(e.load_x100), load_unit: e.load_unit, rest_s: e.rest_s ?? '', notes: e.notes || '' })) }))
      : [{ label: 'A', name: '', exercises: [{ name: '', sets: 3, reps: '12', load: '', load_unit: 'kg', rest_s: 60, notes: '' }] }, { label: 'B', name: '', exercises: [{ name: '', sets: 3, reps: '12', load: '', load_unit: 'kg', rest_s: 60, notes: '' }] }];
    const d = drawer({ title: plan ? `Ficha · versão ${plan.version} (rascunho)` : 'Nova ficha', body: `<label class="field"><span>Nome da ficha *</span><input class="input" id="pn" maxlength="120" value="${esc(plan ? plan.name : 'Ficha de treino')}"></label><div id="ws" style="margin-top:10px"></div>
      <button class="btn secondary sm" id="aw" style="margin-top:6px">${icon('plus')}Adicionar treino</button>`, footer: '<button class="btn secondary" id="sv">Salvar rascunho</button><span class="grow"></span><button class="btn primary" id="pb">Publicar para o aluno</button>' });
    const ws = $('#ws', d.el);
    const read = () => { $$('[data-w]', ws).forEach(wEl => { const w = W[+wEl.dataset.w]; w.name = $('[data-wn]', wEl).value; $$('[data-e]', wEl).forEach(eEl => { const e = w.exercises[+eEl.dataset.e]; for (const k of ['name', 'sets', 'reps', 'load', 'load_unit', 'rest_s']) e[k] = $(`[data-k="${k}"]`, eEl).value; }); }); };
    const drawW = () => {
      ws.innerHTML = W.map((w, i) => `<div class="card" data-w="${i}" style="margin-bottom:10px;padding:10px 12px"><div class="row" style="gap:8px;align-items:center;margin-bottom:6px"><b>Treino ${esc(w.label)}</b><input class="input" data-wn style="flex:1" maxlength="80" placeholder="Ex.: Superiores" value="${esc(w.name)}">${W.length > 1 ? `<button class="btn ghost sm" data-rw="${i}" aria-label="Remover treino">${icon('trash')}</button>` : ''}</div>
        ${w.exercises.map((e, j) => `<div data-e="${j}" style="padding:8px 0;border-top:1px solid var(--border)">
          <div class="row" style="gap:6px;align-items:end"><label class="field" style="flex:1"><span>Exercício ${j + 1}</span><input class="input" data-k="name" maxlength="120" value="${esc(e.name)}" placeholder="Ex.: Supino reto"></label><button class="btn ghost sm" data-re="${i}|${j}" aria-label="Remover exercício">${icon('x')}</button></div>
          <div class="form-grid" style="grid-template-columns:repeat(5,minmax(0,1fr));gap:6px;margin-top:6px">
            <label class="field"><span>Séries</span><input class="input num" data-k="sets" inputmode="numeric" value="${esc(e.sets)}"></label><label class="field"><span>Repetições</span><input class="input" data-k="reps" maxlength="20" value="${esc(e.reps)}"></label>
            <label class="field"><span>Carga</span><input class="input num" data-k="load" inputmode="decimal" value="${esc(e.load)}"></label><label class="field"><span>Unidade</span><select class="select" data-k="load_unit">${opts(Object.entries(S.units), e.load_unit)}</select></label>
            <label class="field"><span title="Descanso entre séries, em segundos">Pausa (s)</span><input class="input num" data-k="rest_s" inputmode="numeric" value="${esc(e.rest_s)}"></label></div></div>`).join('')}
        <button class="btn ghost sm" data-ae="${i}">${icon('plus')}Exercício</button></div>`).join('');
      $$('[data-ae]', ws).forEach(b => b.onclick = () => { read(); W[+b.dataset.ae].exercises.push({ name: '', sets: 3, reps: '12', load: '', load_unit: 'kg', rest_s: 60, notes: '' }); drawW(); });
      $$('[data-re]', ws).forEach(b => b.onclick = () => { read(); const [i, j] = b.dataset.re.split('|').map(Number); if (W[i].exercises.length > 1) W[i].exercises.splice(j, 1); drawW(); });
      $$('[data-rw]', ws).forEach(b => b.onclick = () => { read(); W.splice(+b.dataset.rw, 1); drawW(); });
    };
    drawW();
    $('#aw', d.el).onclick = () => { read(); W.push({ label: String.fromCharCode(65 + W.length), name: '', exercises: [{ name: '', sets: 3, reps: '12', load: '', load_unit: 'kg', rest_s: 60, notes: '' }] }); drawW(); };
    let pid = plan ? plan.id : null;
    const save = async () => { read(); const b = { name: $('#pn', d.el).value, workouts: W.map(w => ({ ...w, exercises: w.exercises.map(e => ({ ...e, sets: Number(e.sets) })) })) };
      if (pid) await put('/fitness/plans/' + pid, b); else pid = (await post(`/fitness/students/${A.id}/plans`, b)).id; };
    $('#sv', d.el).onclick = async e => { busy(e.currentTarget, true); try { await save(); toast('Rascunho salvo'); d.close(); done(); } catch (x) { toastError(x); } finally { busy(e.currentTarget, false); } };
    $('#pb', d.el).onclick = async e => {
      if (!await confirmDialog({ title: 'Publicar a ficha?', message: 'O aluno passa a ver esta versão no link dele. A versão anterior e tudo que ele já executou ficam guardados como estavam.', confirm: 'Publicar' })) return;
      busy(e.currentTarget, true); try { await save(); const r = await post(`/fitness/plans/${pid}/publish`, {}); toast(`Ficha publicada (versão ${r.version})`, { tone: 'success' }); d.close(); done(); } catch (x) { toastError(x); busy(e.currentTarget, false); }
    };
  }
  // Marcar treinos: dias da semana com o treino de cada dia, por algumas semanas
  function scheduleForm(A, done) {
    const labels = A.current.workouts.map(w => w.label);
    const m = modal({ title: 'Marcar treinos', body: `<p class="hint" style="margin-top:0">Escolha o treino de cada dia da semana. Os dias sem treino ficam em branco.</p>
      <div class="form-grid" style="grid-template-columns:repeat(auto-fit,minmax(min(100%,90px),1fr))">${[1, 2, 3, 4, 5, 6, 0].map(wd => `<label class="field"><span>${WD[wd]}</span><select class="select" data-wd="${wd}">${opts([['', '—'], ...labels.map(l => [l, l])], '')}</select></label>`).join('')}</div>
      <label class="field" style="margin-top:8px"><span>Por quantas semanas</span><select class="select" id="wk">${opts([[1, '1 semana'], [2, '2 semanas'], [4, '4 semanas'], [8, '8 semanas']], 4)}</select></label>`, actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Marcar</button>' });
    $('[data-ok]', m.el).onclick = async e => {
      const pat = Object.fromEntries($$('[data-wd]', m.el).filter(s => s.value).map(s => [+s.dataset.wd, s.value])); if (!Object.keys(pat).length) return toast('Escolha pelo menos um dia', { tone: 'error' });
      const items = []; for (let i = 0; i < +$('#wk', m.el).value * 7; i++) { const dt = addDays(S.today, i), wd = new Date(dt + 'T12:00:00Z').getUTCDay(); if (pat[wd]) items.push({ date: dt, label: pat[wd] }); }
      busy(e.currentTarget, true); try { const r = await post(`/fitness/students/${A.id}/schedule`, { items }); toast(`${r.created} treino(s) marcado(s)`, { tone: 'success' }); m.close(); done(); } catch (x) { toastError(x); busy(e.currentTarget, false); }
    };
  }
  // Execução: prescrito e feito lado a lado, série por série
  async function execModal(id) {
    let E; try { E = await get('/fitness/executions/' + id); } catch (x) { return toastError(x); }
    modal({ title: `${fmtDateFull(E.date)} · Treino ${E.workout_label}`, size: 'lg', body: `<p class="hint" style="margin-top:0">${E.status === 'done' ? 'Concluído' : 'Em andamento'} · ficha versão ${E.plan_version} · ${E.source === 'student' ? 'registrado pelo aluno' : 'registrado pelo personal'}${E.notes ? ` · "${esc(E.notes)}"` : ''}</p>
      <div class="table-wrap"><table class="t"><thead><tr><th>Exercício</th><th>Série</th><th>Prescrito</th><th>Feito</th><th class="hm">Salvo</th></tr></thead><tbody>${E.exercises.flatMap(x => x.done.length ? x.done.map(s => `<tr><td>${esc(x.name)}</td><td class="num">${s.set_no}</td><td>${esc(s.prescribed_reps || x.reps)} × ${esc(s.prescribed_label)}</td>
        <td><b>${s.reps_done ?? '—'} × ${esc(s.load_done_label)}</b>${s.load_done_x100 !== null && s.prescribed_load_x100 !== null && s.load_done_x100 !== s.prescribed_load_x100 ? ' ' + badge(s.load_done_x100 < s.prescribed_load_x100 ? 'abaixo' : 'acima', 'warning') : ''}</td><td class="hm">${fmtDateTime(s.saved_at)}</td></tr>`) : [`<tr><td>${esc(x.name)}</td><td class="num">—</td><td>${x.sets} × ${esc(x.reps)} · ${esc(x.load_label)}</td><td class="hint">não registrado</td><td class="hm"></td></tr>`]).join('')}</tbody></table></div>`,
      actions: '<button class="btn secondary" data-close>Fechar</button>' });
  }

  /* ----- Execuções ----- */
  async function execucoes() {
    const r = await get(`/fitness/executions?${st.est ? 'status=' + st.est : ''}`);
    box.innerHTML = `<div class="toolbar"><select class="select" id="es" style="width:auto">${opts([['', 'Todas'], ['in_progress', 'Pendentes (em andamento)'], ['done', 'Concluídas']], st.est)}</select><span class="grow"></span><span class="hint">${r.rows.length} execução(ões)</span></div>
      ${r.rows.length ? `<div class="list card">${r.rows.map(e => `<div class="click" data-ex="${e.id}"><span class="t1"><b>${esc(e.student)}</b> · ${fmtDateFull(e.date)} · Treino ${esc(e.workout_label)}<br><span class="hint">${e.sets_done} de ${e.sets_total} séries · ficha versão ${e.plan_version}</span></span>${badge(e.status === 'done' ? 'Concluído' : 'Em andamento', e.status === 'done' ? 'success' : 'warning')}</div>`).join('')}</div>` : empty('activity', 'Nenhuma execução aqui', 'Quando o aluno registrar o treino pelo link, aparece aqui.')}`;
    $('#es', box).onchange = e => { st.est = e.target.value; show(); };
    $$('[data-ex]', box).forEach(el => el.onclick = () => execModal(el.dataset.ex));
  }

  /* ----- Indicadores ----- */
  async function indicadores() {
    const r = await get(`/fitness/indicators?from=${st.from}&to=${st.to}`);
    box.innerHTML = `<div class="toolbar"><input class="input" type="date" id="f1" value="${st.from}" style="width:auto"><span class="hint">até</span><input class="input" type="date" id="f2" value="${st.to}" style="width:auto"><span class="grow"></span><span class="hint">${r.unit ? esc(r.unit) : ''}</span></div>
      <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr));margin-bottom:14px"><div class="card kpi"><div class="l">Treinos concluídos ÷ previstos</div><div class="v num">${r.ratio === null ? '<span class="nb">sem base no período</span>' : r.ratio.toLocaleString('pt-BR', { style: 'percent' })}</div><div class="hint">${r.done} de ${r.planned} treino(s) previsto(s)</div></div></div>
      ${r.rows.length ? `<div class="list card">${r.rows.map(x => `<div class="${x.execution_id ? 'click' : ''}" ${x.execution_id ? `data-ex="${x.execution_id}"` : ''}><span class="t1">${esc(x.student)} · ${fmtDateFull(x.date)} · Treino ${esc(x.label)}</span>${badge(x.execution_id ? 'Concluído' : x.date < S.today ? 'Não feito' : 'Previsto', x.execution_id ? 'success' : x.date < S.today ? 'warning' : 'accent')}</div>`).join('')}</div>` : empty('bar-chart', 'Nenhum treino previsto no período')}`;
    const ch = () => { const a = $('#f1', box).value, b = $('#f2', box).value; if (a && b) { st.from = a; st.to = b; indicadores(); } };
    $('#f1', box).onchange = ch; $('#f2', box).onchange = ch;
    $$('[data-ex]', box).forEach(el => el.onclick = () => execModal(el.dataset.ex));
  }

  await show();
}
