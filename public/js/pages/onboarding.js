// Onboarding inteligente: configura a empresa em poucas etapas e recomenda módulos e tema.
import { get, post } from '../api.js';
import { $, esc, icon, BOUT_MARK, toastError, busy, badge, opts } from '../ui.js';
import { applyBranding, currentBranding } from '../theme.js';
import { deriveTokens } from '../theme-core.js';

const YN = [['sells_products', 'Vende produtos?'], ['provides_services', 'Presta serviços?'], ['uses_scheduling', 'Trabalha com agendamentos?'], ['has_inventory', 'Controla estoque?'], ['sells_online', 'Vende pela internet?'], ['has_sales_team', 'Tem equipe comercial?']];

export default async function render({ root, app }) {
  const { S } = app;
  const original = currentBranding();
  let o;
  try { o = await get('/onboarding/options'); } catch (e) { root.innerHTML = `<div class="ob">${esc(e.message)}</div>`; return; }
  const A = { name: S.boot.company.name, segment: null, team_mode: 'team', employees_range: '', units_planned: 1, goals: [], modules: null, theme: null, colorMode: null };
  YN.forEach(([k]) => { A[k] = false; });
  let step = 0, rec = null;
  const STEPS = 5;

  const shell = (title, lead, inner, { next = 'Continuar', canSkip = false } = {}) => `<div class="ob"><div class="ob-box">
    <div class="ob-top"><span class="co-logo">${BOUT_MARK}</span><b>BOUT Business</b><div class="steps" aria-label="Etapa ${step + 1} de ${STEPS}">${Array.from({ length: STEPS }, (_, i) => `<i class="${i <= step ? 'on' : ''}"></i>`).join('')}</div></div>
    <h2>${title}</h2><p class="lead">${lead}</p>${inner}
    <div class="ob-f">${step ? `<button class="btn ghost" id="back">${icon('chevron-left')}Voltar</button>` : ''}${canSkip ? '<button class="btn ghost" id="skip">Pular</button>' : ''}<button class="btn primary" id="next">${next}${step < STEPS - 1 ? icon('chevron-right') : ''}</button></div>
  </div></div>`;

  function preview(key, mode) {
    const p = o.presets.find(x => x.key === key);
    applyBranding({ light: p.light, dark: p.dark, colorMode: mode });
  }

  async function draw() {
    if (step === 0) {
      // Perfis profissionais: os disponíveis podem ser escolhidos; os em desenvolvimento aparecem, mas ainda não liberam
      const solo = A.team_mode === 'solo';
      root.innerHTML = shell('Vamos configurar sua empresa', 'Leva menos de dois minutos. Tudo pode ser alterado depois em Configurações.',
        `<div class="stack"><label class="field"><span>Nome da empresa</span><input class="input" id="nm" value="${esc(A.name)}" maxlength="120"></label>
        <div class="field"><span>Profissão ou segmento</span><div class="opts" role="radiogroup">${o.segments.map(s => s.status === 'available'
          ? `<button class="opt ${A.segment === s.key ? 'on' : ''}" data-seg="${s.key}" role="radio" aria-checked="${A.segment === s.key}" title="Perfil versão ${s.version}">${esc(s.name)}</button>`
          : `<button class="opt" disabled aria-disabled="true" title="Em desenvolvimento">${esc(s.name)} <span class="hint">· em desenvolvimento</span></button>`).join('')}</div></div>
        <div class="field"><span>Você trabalha</span><div class="opts" role="radiogroup" aria-label="Solo ou equipe" style="grid-template-columns:1fr 1fr">${Object.entries(o.team_modes).map(([k, t]) => `<button type="button" class="opt ${A.team_mode === k ? 'on' : ''}" data-tm="${k}" role="radio" aria-checked="${A.team_mode === k}">${esc(t)}</button>`).join('')}</div></div>
        <div class="form-grid">${solo ? '' : `<label class="field"><span>Número de colaboradores</span><select class="select" id="emp">${opts([['', 'Selecione'], ['2-5', '2 a 5'], ['6-20', '6 a 20'], ['21-50', '21 a 50'], ['51-200', '51 a 200'], ['200+', 'Mais de 200']], A.employees_range)}</select></label>`}
        <label class="field ${solo ? 'full' : ''}"><span>Número de unidades</span><input class="input" type="number" min="1" max="999" id="un" value="${A.units_planned}"></label></div></div>`);
      root.querySelectorAll('[data-seg]').forEach(b => b.onclick = () => { A.segment = b.dataset.seg; root.querySelectorAll('[data-seg]').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-checked', x === b); }); });
      root.querySelectorAll('[data-tm]').forEach(b => b.onclick = () => { A.name = $('#nm', root).value; A.units_planned = Math.max(1, parseInt($('#un', root).value, 10) || 1); A.team_mode = b.dataset.tm; if (A.team_mode === 'solo') A.employees_range = '1'; else if (A.employees_range === '1') A.employees_range = ''; draw(); });
    }
    if (step === 1) {
      root.innerHTML = shell('Como a empresa funciona?', 'Isso ajuda a recomendar os módulos certos.',
        `<div class="yn">${YN.map(([k, t]) => `<div><span>${t}</span><label class="switch"><input type="checkbox" data-yn="${k}" ${A[k] ? 'checked' : ''} aria-label="${t}"><i></i></label></div>`).join('')}</div>`);
      root.querySelectorAll('[data-yn]').forEach(i => i.onchange = () => { A[i.dataset.yn] = i.checked; });
    }
    if (step === 2) {
      root.innerHTML = shell('Quais são seus principais objetivos?', 'Escolha quantos quiser.',
        `<div class="opts">${o.goals.map(g => `<button class="opt ${A.goals.includes(g.key) ? 'on' : ''}" data-goal="${g.key}" aria-pressed="${A.goals.includes(g.key)}">${esc(g.name)}</button>`).join('')}</div>`, { canSkip: true });
      root.querySelectorAll('[data-goal]').forEach(b => b.onclick = () => { const k = b.dataset.goal; A.goals = A.goals.includes(k) ? A.goals.filter(x => x !== k) : [...A.goals, k]; b.classList.toggle('on'); b.setAttribute('aria-pressed', A.goals.includes(k)); });
    }
    if (step === 3) {
      root.innerHTML = shell('Módulos recomendados', 'Com base nas suas respostas. Nenhum segmento limita os módulos: você pode ativar outros quando quiser.', '<div id="rl" class="stack"></div>');
      try { rec = await post('/onboarding/recommend', A); } catch (e) { toastError(e); step = 2; return draw(); }
      if (!A.modules) A.modules = rec.modules.filter(m => m.status === 'available' && m.inPlan).map(m => m.key);
      if (!A.theme) A.theme = rec.theme;
      const avail = rec.modules.filter(m => m.status === 'available'), soon = rec.modules.filter(m => m.status !== 'available');
      $('#rl', root).innerHTML = `<div class="lib">${avail.map(m => `<label class="${m.inPlan ? '' : 'dis'}"><input type="checkbox" class="cb" data-mod="${m.key}" ${A.modules.includes(m.key) ? 'checked' : ''} ${m.inPlan ? '' : 'disabled'}>${icon(m.icon)}<span class="grow"><b>${esc(m.name)}</b><small>${esc(m.description)}</small></span>${m.inPlan ? badge('Pronto para usar', 'success') : badge('Fora do plano', 'warning')}</label>`).join('')}</div>
        ${soon.length ? `<p class="hint" style="margin-top:8px">Também combinam com a sua empresa e serão liberados quando ficarem prontos:</p><div class="chips">${soon.map(m => `<span class="badge">${icon(m.icon)}${esc(m.name)}</span>`).join('')}</div>` : ''}`;
      root.querySelectorAll('[data-mod]').forEach(i => i.onchange = () => { A.modules = i.checked ? [...A.modules, i.dataset.mod] : A.modules.filter(k => k !== i.dataset.mod); });
    }
    if (step === 4) {
      const mode0 = A.colorMode || (o.presets.find(p => p.key === A.theme) || o.presets[0]).mode;
      A.colorMode = mode0;
      root.innerHTML = shell('Escolha a identidade visual', 'Recomendamos um tema para o seu segmento. Logo, cores próprias e nomes dos módulos ficam em Configurações › Aparência e identidade.',
        `<div class="stack"><div class="themes">${o.presets.map(p => { const t = deriveTokens(p[mode0 === 'dark' ? 'dark' : 'light']); return `<button class="th ${A.theme === p.key ? 'on' : ''}" data-th="${p.key}"><span class="sw"><i style="background:${t.sidebar}"></i><i style="background:${t.background}"></i><i style="background:${t.card}"></i><i style="background:${t.primary}"></i></span><b>${esc(p.name)}</b>${p.key === rec.theme ? '<small>Recomendado</small>' : ''}</button>`; }).join('')}</div>
        <div class="field"><span>Modo</span><div class="seg" id="md">${[['light', 'Claro', 'sun'], ['dark', 'Escuro', 'moon'], ['auto', 'Automático', 'monitor']].map(([k, t, ic]) => `<button data-md="${k}" class="${mode0 === k ? 'on' : ''}">${icon(ic)}${t}</button>`).join('')}</div></div></div>`, { next: 'Concluir configuração' });
      preview(A.theme, A.colorMode);
      root.querySelectorAll('[data-th]').forEach(b => b.onclick = () => { A.theme = b.dataset.th; root.querySelectorAll('[data-th]').forEach(x => x.classList.toggle('on', x === b)); preview(A.theme, A.colorMode); });
      root.querySelectorAll('[data-md]').forEach(b => b.onclick = () => { A.colorMode = b.dataset.md; draw(); });
    }
    const back = $('#back', root); if (back) back.onclick = () => { step--; draw(); };
    const skip = $('#skip', root); if (skip) skip.onclick = () => { step++; draw(); };
    $('#next', root).onclick = next;
    const f = root.querySelector('.ob-box input, .ob-box .opt'); f && f.focus();
  }

  async function next() {
    if (step === 0) {
      A.name = $('#nm', root).value.trim(); A.employees_range = A.team_mode === 'solo' ? '1' : $('#emp', root).value; A.units_planned = Math.max(1, parseInt($('#un', root).value, 10) || 1);
      if (!A.name) return toastError({ message: 'Digite o nome da empresa' });
      if (!A.segment) return toastError({ message: 'Escolha o segmento (ou “Outro segmento”)' });
    }
    if (step < STEPS - 1) { step++; return draw(); }
    const btn = $('#next', root); busy(btn, true);
    try {
      await post('/onboarding/complete', A);
      await app.refresh(false);
      // perfis com painel próprio abrem direto nele (ex.: Barbeiro → Fila de hoje)
      const seg = o.segments.find(s => s.key === A.segment) || {};
      if (seg.home && app.S.boot.modules.some(m => m.key === seg.home_module && m.active)) location.hash = '#/' + seg.home;
      else app.navigate('inicio');
    } catch (e) { toastError(e); busy(btn, false); }
  }

  await draw();
  return () => { if (!S.boot.company.onboarded && original) applyBranding(original); };
}
