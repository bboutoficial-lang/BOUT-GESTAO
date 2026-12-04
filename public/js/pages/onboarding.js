// Onboarding guiado: acha a profissão (até 2, ex.: autopeças e oficina) pela busca, pela área ou por perguntas, monta o perfil da empresa
// (como os clientes chegam, como cobra, onde atende e o que mais atrapalha) e recomenda módulos, objetivos e tema.
import { get, post } from '../api.js';
import { $, $$, esc, icon, BOUT_MARK, toastError, busy, badge, opts } from '../ui.js';
import { applyBranding, currentBranding } from '../theme.js';
import { deriveTokens } from '../theme-core.js';

const YN = [['sells_products', 'Vende produtos?'], ['provides_services', 'Presta serviços?'], ['uses_scheduling', 'Trabalha com agendamentos?'], ['has_inventory', 'Controla estoque?'], ['sells_online', 'Vende pela internet?'], ['has_sales_team', 'Tem equipe comercial?']];
const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

// Perguntas para quem não sabe qual perfil escolher: cada resposta leva a outra pergunta ou a uma lista curta de perfis.
const QUIZ = {
  start: { q: 'O que você mais faz no dia a dia?', o: [['Atendo pessoas com hora marcada', 'hora'], ['Vendo produtos', 'vendo'], ['Conserto, instalo ou faço manutenção', 'conserto'], ['Preparo comida e bebida', ['restaurante']], ['Atendo clientes em escritório (contas, processos, projetos)', 'escr'], ['Cuido de animais', ['veterinaria', 'petshop']]] },
  hora: { q: 'Que tipo de atendimento?', o: [['Saúde (consulta, sessão ou tratamento)', 'saude'], ['Beleza e estética', ['estetica', 'barbearia']], ['Treino e atividade física', ['personal', 'academia']], ['Animais', ['veterinaria', 'petshop']], ['Outro serviço com hora marcada', ['servicos']]] },
  saude: { q: 'Qual é a sua área na saúde?', o: [['Medicina', ['clinica']], ['Odontologia', ['odontologia']], ['Fisioterapia', ['fisioterapia']], ['Psicologia', ['psicologia']], ['Nutrição', ['nutricao']]] },
  vendo: { q: 'Onde você vende mais?', o: [['Na minha loja física', 'loja'], ['Pela internet ou em marketplaces', ['ecommerce']], ['Comida e bebida', ['restaurante']]] },
  loja: { q: 'O que você vende?', o: [['Roupas, calçados e acessórios', ['vestuario']], ['Peças de carro ou moto', ['autopecas']], ['Produtos para pets', ['petshop']], ['Outros produtos', ['comercio']]] },
  conserto: { q: 'Em quê?', o: [['Carros e motos', ['oficina']], ['Casas, empresas e equipamentos', ['servicos']]] },
  escr: { q: 'Com o que você trabalha?', o: [['Contabilidade e impostos', ['contabil']], ['Processos e direito', ['juridico']], ['Projetos, mentoria e consultoria', ['consultoria']], ['Marketing, redes sociais e criação', ['agencia']]] },
};

export default async function render({ root, app }) {
  const { S } = app;
  const original = currentBranding();
  let o;
  try { o = await get('/onboarding/options'); } catch (e) { root.innerHTML = `<div class="ob">${esc(e.message)}</div>`; return; }
  const A = { name: S.boot.company.name, segment: null, segment2: null, team_mode: 'team', employees_range: '', units_planned: 1, goals: [], modules: null, theme: null, colorMode: null,
    profile: { channels: [], billing: [], where: null, pains: [], search: '', specialty: '' } };
  YN.forEach(([k]) => { A[k] = false; });
  let step = 0, rec = null, ynTouched = false, goalsTouched = false;
  const UI = { q: '', area: '', quiz: null, path: [] };
  const STEPS = 6;
  const seg = k => o.segments.find(s => s.key === k);
  const chosen = () => [A.segment, A.segment2].filter(Boolean);
  const chosenNames = sep => chosen().map(k => (seg(k) || {}).name).filter(Boolean).join(sep);
  const Q = o.questions || { channels: [], billing: [], where: [], pains: [] };

  const shell = (title, lead, inner, { next = 'Continuar', canSkip = false } = {}) => `<div class="ob"><div class="ob-box">
    <div class="ob-top"><span class="co-logo">${BOUT_MARK}</span><b>BOUT Business</b><div class="steps" aria-label="Etapa ${step + 1} de ${STEPS}">${Array.from({ length: STEPS }, (_, i) => `<i class="${i <= step ? 'on' : ''}"></i>`).join('')}</div></div>
    <h2>${title}</h2><p class="lead">${lead}</p>${inner}
    <div class="ob-f">${step ? `<button class="btn ghost" id="back">${icon('chevron-left')}Voltar</button>` : ''}${canSkip ? '<button class="btn ghost" id="skip">Pular</button>' : ''}<button class="btn primary" id="next">${next}${step < STEPS - 1 ? icon('chevron-right') : ''}</button></div>
  </div></div>`;

  function preview(key, mode) {
    const p = o.presets.find(x => x.key === key);
    applyBranding({ light: p.light, dark: p.dark, colorMode: mode });
  }
  const segBtn = s => s.status === 'available'
    ? `<button class="opt ${chosen().includes(s.key) ? 'on' : ''}" data-seg="${s.key}" aria-pressed="${chosen().includes(s.key)}" title="Perfil versão ${s.version}">${esc(s.name)}</button>`
    : `<button class="opt" disabled aria-disabled="true" title="Em desenvolvimento">${esc(s.name)} <span class="hint">· em desenvolvimento</span></button>`;
  // Busca tolerante: ignora "de", "e", "para"…, aceita variações ("loja" acha "lojista", "roupa" acha "roupas").
  // Mostra os perfis que batem com todas as palavras; se nenhum bater, os que batem com mais palavras.
  const STOP = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'em', 'para', 'com', 'a', 'o', 'as', 'os', 'um', 'uma', 'eu', 'sou', 'tenho', 'trabalho', 'minha', 'meu', 'no', 'na', 'nos', 'nas', 'vendo', 'faco', 'atendo', 'loja']);
  const matches = () => {
    const inArea = o.segments.filter(s => !UI.area || s.area === UI.area);
    const words = norm(UI.q).split(/[^a-z0-9]+/).filter(w => w.length > 2 && !STOP.has(w));
    if (!words.length) return inArea;
    const hit = (hay, w) => hay.includes(w) || (w.length > 3 && hay.includes(w.slice(0, -1))) || (w.length > 5 && hay.includes(w.slice(0, -2)));
    const scored = inArea.map(s => { const hay = norm(s.name + ' ' + s.keywords); return [s, words.filter(w => hit(hay, w)).length]; });
    const all = scored.filter(x => x[1] === words.length);
    return (all.length ? all : scored.filter(x => x[1] > 0).sort((p, q) => q[1] - p[1])).map(x => x[0]);
  };
  function segList() {
    const box = $('#segs', root); if (!box) return;
    if (UI.quiz) {
      const node = QUIZ[UI.quiz];
      box.innerHTML = `<div class="ob-quiz"><div class="ob-quiz-h"><b>${esc(node.q)}</b><button class="btn ghost sm" data-qx>${icon('x')}Fechar perguntas</button></div>
        <div class="opts">${node.o.map(([t], i) => `<button class="opt" data-qa="${i}">${esc(t)}</button>`).join('')}</div>
        ${UI.path.length ? `<button class="btn ghost sm" data-qb>${icon('chevron-left')}Pergunta anterior</button>` : ''}</div>`;
      return;
    }
    if (Array.isArray(UI.result)) {
      const list = UI.result.map(seg).filter(Boolean);
      box.innerHTML = `<div class="ob-quiz"><div class="ob-quiz-h"><b>${list.length > 1 ? 'Estes perfis combinam com você:' : 'Este perfil combina com você:'}</b><button class="btn ghost sm" data-qr>${icon('rotate-ccw')}Refazer perguntas</button></div>
        <div class="opts" role="group">${list.map(segBtn).join('')}</div></div>`;
      return;
    }
    const list = matches();
    box.innerHTML = list.length ? `<div class="opts" role="group">${list.map(segBtn).join('')}</div>`
      : `<div class="callout">${icon('search')}<span class="grow">Nada encontrado para "${esc(UI.q)}". Responda algumas perguntas ou escolha "Outro segmento".</span><button class="btn secondary sm" data-qs>Me ajude a escolher</button><button class="btn ghost sm" data-seg="outro">Outro segmento</button></div>`;
  }
  // Até 2 profissões: tocar de novo tira; a terceira troca a segunda. "Outro segmento" fica sozinho.
  const pickSeg = k => {
    const s = seg(k); if (!s || s.status !== 'available') return;
    if (k === A.segment) { A.segment = A.segment2; A.segment2 = null; }
    else if (k === A.segment2) A.segment2 = null;
    else if (!A.segment || k === 'outro' || A.segment === 'outro') { A.segment = k; A.segment2 = null; }
    else A.segment2 = k;
    ynTouched = false;
    const on = chosen();
    $$('[data-seg]', root).forEach(x => { const v = on.includes(x.dataset.seg); x.classList.toggle('on', v); x.setAttribute('aria-pressed', v); });
    const sel = $('#segSel', root); if (sel) sel.innerHTML = on.length ? `${icon('check')}Perfil escolhido: <b>${esc(chosenNames(' + '))}</b>` : '';
  };

  // Marca o que a empresa faz a partir do perfil escolhido e das respostas (a pessoa ainda pode ajustar).
  function prefill() {
    const P = A.profile;
    if (!ynTouched) {
      const f = new Set(chosen().flatMap(k => (seg(k) || {}).flags || []));
      if (P.billing.includes('balcao')) f.add('sells_products');
      if (P.billing.some(b => b === 'atendimento' || b === 'orcamento' || b === 'contrato')) f.add('provides_services');
      if (P.channels.includes('marketplace')) { f.add('sells_online'); f.add('sells_products'); }
      if (A.team_mode === 'solo') f.delete('has_sales_team');
      YN.forEach(([k]) => { A[k] = f.has(k); });
    }
    if (!goalsTouched) A.goals = [...new Set(P.pains.flatMap(p => ((Q.pains.find(x => x[0] === p) || [])[2] || [])))];
  }
  const label = (list, k) => (list.find(x => x[0] === k) || [k, k])[1];
  const summary = () => {
    const P = A.profile;
    const parts = [chosenNames(' + '), P.specialty, P.channels.length && 'clientes chegam por: ' + P.channels.map(k => label(Q.channels, k).toLowerCase()).join(', '),
      P.billing.length && 'cobra: ' + P.billing.map(k => label(Q.billing, k).toLowerCase()).join(', '), P.where && 'atende: ' + label(Q.where, P.where).toLowerCase(),
      P.pains.length && 'quer resolver: ' + P.pains.map(k => label(Q.pains, k).toLowerCase()).join(', ')].filter(Boolean);
    return parts.length ? `<div class="callout" style="margin-bottom:12px">${icon('user')}<span><b>Perfil montado:</b> ${parts.map(esc).join(' · ')}</span></div>` : '';
  };
  const multi = (key, list) => `<div class="opts">${list.map(([k, t]) => `<button type="button" class="opt ${A.profile[key].includes(k) ? 'on' : ''}" data-pm="${key}|${k}" aria-pressed="${A.profile[key].includes(k)}">${esc(t)}</button>`).join('')}</div>`;

  async function draw() {
    if (step === 0) {
      const solo = A.team_mode === 'solo', cur = chosenNames(' + ');
      root.innerHTML = shell('Vamos configurar sua empresa', 'Leva poucos minutos. Tudo pode ser alterado depois em Configurações.',
        `<div class="stack"><label class="field"><span>Nome da empresa</span><input class="input" id="nm" value="${esc(A.name)}" maxlength="120"></label>
        <div class="field"><span>Qual é a sua profissão ou negócio?</span>
          <div class="ob-find"><input class="input" type="search" id="sq" placeholder="Ex.: dentista, oficina, loja de roupas, contador" value="${esc(UI.q)}" autocomplete="off"><button class="btn secondary" type="button" data-qs>${icon('help-circle')}Não sei qual escolher</button></div>
          <div class="ob-areas" role="group" aria-label="Filtrar por área"><button type="button" data-area="" class="${!UI.area ? 'on' : ''}">Todas</button>${o.areas.map(a => `<button type="button" data-area="${a.key}" class="${UI.area === a.key ? 'on' : ''}">${esc(a.name)}</button>`).join('')}</div>
          <div id="segs"></div>
          <p class="hint" id="segSel">${cur ? `${icon('check')}Perfil escolhido: <b>${esc(cur)}</b>` : ''}</p></div>
        <div class="field"><span>Você trabalha</span><div class="opts" role="radiogroup" aria-label="Solo ou equipe" style="grid-template-columns:1fr 1fr">${Object.entries(o.team_modes).map(([k, t]) => `<button type="button" class="opt ${A.team_mode === k ? 'on' : ''}" data-tm="${k}" role="radio" aria-checked="${A.team_mode === k}">${esc(t)}</button>`).join('')}</div></div>
        <div class="form-grid"><label class="field" id="empF" ${solo ? 'hidden' : ''}><span>Número de colaboradores (com você)</span><select class="select" id="emp">${opts([['', 'Selecione'], ['2-5', '2 a 5 pessoas'], ['6-20', '6 a 20 pessoas'], ['21-50', '21 a 50 pessoas'], ['51-200', '51 a 200 pessoas'], ['200+', 'Mais de 200 pessoas']], A.employees_range)}</select></label>
        <label class="field ${solo ? 'full' : ''}" id="unF"><span>Número de unidades</span><input class="input" type="number" min="1" max="999" id="un" value="${A.units_planned}"></label></div></div>`);
      segList();
      let tm; $('#sq', root).oninput = e => { clearTimeout(tm); tm = setTimeout(() => { UI.q = e.target.value; UI.quiz = null; UI.result = null; segList(); }, 120); };
      root.querySelector('.ob-box').addEventListener('click', e => {
        const sb = e.target.closest('[data-seg]'); if (sb) return pickSeg(sb.dataset.seg);
        const ar = e.target.closest('[data-area]'); if (ar) { UI.area = ar.dataset.area; UI.quiz = null; UI.result = null; $$('[data-area]', root).forEach(x => x.classList.toggle('on', x === ar)); return segList(); }
        if (e.target.closest('[data-qs]') || e.target.closest('[data-qr]')) { UI.quiz = 'start'; UI.path = []; UI.result = null; return segList(); }
        if (e.target.closest('[data-qx]')) { UI.quiz = null; return segList(); }
        if (e.target.closest('[data-qb]')) { UI.quiz = UI.path.pop(); return segList(); }
        const qa = e.target.closest('[data-qa]');
        if (qa) {
          const nx = QUIZ[UI.quiz].o[qa.dataset.qa][1];
          if (Array.isArray(nx)) { UI.quiz = null; UI.result = nx; segList(); const av = nx.filter(k => (seg(k) || {}).status === 'available'); if (av.length === 1 && !chosen().includes(av[0])) pickSeg(av[0]); }
          else { UI.path.push(UI.quiz); UI.quiz = nx; segList(); }
        }
      });
      // Só eu / Com equipe: troca no lugar, sem redesenhar (antes a página voltava ao topo e o número escolhido se perdia)
      $('#emp', root).onchange = e => { A.employees_range = e.target.value; };
      $$('[data-tm]', root).forEach(b => b.onclick = () => {
        A.team_mode = b.dataset.tm; const solo = A.team_mode === 'solo';
        if (solo) { if (A.employees_range && A.employees_range !== '1') UI.emp = A.employees_range; A.employees_range = '1'; }
        else if (A.employees_range === '1' || !A.employees_range) A.employees_range = UI.emp || '';   // volta o número que já tinha escolhido
        $$('[data-tm]', root).forEach(x => { const on = x === b; x.classList.toggle('on', on); x.setAttribute('aria-checked', on); });
        $('#empF', root).hidden = solo; $('#unF', root).classList.toggle('full', solo);
        const emp = $('#emp', root); emp.value = solo ? '' : A.employees_range; if (!solo && !emp.value) emp.focus();
      });
    }
    if (step === 1) {
      const nm = chosenNames(' e ');
      root.innerHTML = shell('Conte um pouco do seu trabalho', `Com isso montamos o perfil de ${esc(nm ? nm.toLowerCase() : 'sua empresa')} e já deixamos o sistema no jeito. Marque quantas quiser.`,
        `<div class="stack">
          <label class="field"><span>O que você mais faz ou sua especialidade (opcional)</span><input class="input" id="spc" maxlength="120" value="${esc(A.profile.specialty)}" placeholder="Ex.: ortodontia, troca de óleo, moda feminina, direito trabalhista"></label>
          <div class="field"><span>Como os clientes chegam até você?</span>${multi('channels', Q.channels)}</div>
          <div class="field"><span>Como você cobra?</span>${multi('billing', Q.billing)}</div>
          <div class="field"><span>Onde você atende?</span><div class="opts" role="radiogroup">${Q.where.map(([k, t]) => `<button type="button" class="opt ${A.profile.where === k ? 'on' : ''}" data-pw="${k}" role="radio" aria-checked="${A.profile.where === k}">${esc(t)}</button>`).join('')}</div></div>
          <div class="field"><span>O que mais atrapalha hoje?</span>${multi('pains', Q.pains)}</div></div>`, { canSkip: true });
      $$('[data-pm]', root).forEach(b => b.onclick = () => {
        const [key, k] = b.dataset.pm.split('|'), L = A.profile[key], on = !L.includes(k);
        A.profile[key] = on ? [...L, k] : L.filter(x => x !== k); b.classList.toggle('on', on); b.setAttribute('aria-pressed', on);
      });
      $$('[data-pw]', root).forEach(b => b.onclick = () => { A.profile.where = A.profile.where === b.dataset.pw ? null : b.dataset.pw; $$('[data-pw]', root).forEach(x => { const on = x.dataset.pw === A.profile.where; x.classList.toggle('on', on); x.setAttribute('aria-checked', on); }); });
      $('#spc', root).oninput = e => { A.profile.specialty = e.target.value; };
    }
    if (step === 2) {
      prefill();
      root.innerHTML = shell('Como a empresa funciona?', 'Já marcamos pelo seu perfil. Confira e ajuste se precisar.',
        `<div class="yn">${YN.map(([k, t]) => `<div><span>${t}</span><label class="switch"><input type="checkbox" data-yn="${k}" ${A[k] ? 'checked' : ''} aria-label="${t}"><i></i></label></div>`).join('')}</div>`);
      root.querySelectorAll('[data-yn]').forEach(i => i.onchange = () => { A[i.dataset.yn] = i.checked; ynTouched = true; });
    }
    if (step === 3) {
      root.innerHTML = shell('Quais são seus principais objetivos?', A.profile.pains.length ? 'Já marcamos pelo que mais atrapalha hoje. Escolha quantos quiser.' : 'Escolha quantos quiser.',
        `<div class="opts">${o.goals.map(g => `<button class="opt ${A.goals.includes(g.key) ? 'on' : ''}" data-goal="${g.key}" aria-pressed="${A.goals.includes(g.key)}">${esc(g.name)}</button>`).join('')}</div>`, { canSkip: true });
      root.querySelectorAll('[data-goal]').forEach(b => b.onclick = () => { goalsTouched = true; const k = b.dataset.goal; A.goals = A.goals.includes(k) ? A.goals.filter(x => x !== k) : [...A.goals, k]; b.classList.toggle('on'); b.setAttribute('aria-pressed', A.goals.includes(k)); });
    }
    if (step === 4) {
      root.innerHTML = shell('Seu app já vem montado', 'Já marcamos tudo do pacote da sua profissão e o que combina com as suas respostas. Desmarque o que não quiser; depois é só ligar mais coisas em Módulos.', `${summary()}<div id="rl" class="stack"></div>`);
      try { rec = await post('/onboarding/recommend', A); } catch (e) { toastError(e); step = 3; return draw(); }
      const h2 = $('h2', root) || $('h1', root); if (h2 && rec.name && A.segment !== 'outro') h2.textContent = `Seu app de ${rec.name}${rec.name2 ? ' e ' + rec.name2 : ''} já vem montado`;
      A.modules = rec.modules.filter(m => m.status === 'available' && m.inPlan).map(m => m.key).filter(k => !A._off || !A._off.includes(k));
      if (!A.theme) A.theme = rec.theme;
      const avail = rec.modules.filter(m => m.status === 'available'), soon = rec.modules.filter(m => m.status !== 'available');
      $('#rl', root).innerHTML = `<div class="lib">${avail.map(m => `<label class="${m.inPlan ? '' : 'dis'}"><input type="checkbox" class="cb" data-mod="${m.key}" ${A.modules.includes(m.key) ? 'checked' : ''} ${m.inPlan ? '' : 'disabled'}>${icon(m.icon)}<span class="grow"><b>${esc(m.name)}</b><small>${esc(m.description)}</small></span>${!m.inPlan ? badge('Fora do plano', 'warning') : m.pkg ? badge('Pacote da profissão', 'success') : badge('Pelas suas respostas', 'neutral')}</label>`).join('')}</div>
        ${soon.length ? `<p class="hint" style="margin-top:8px">Também combinam com a sua empresa e serão liberados quando ficarem prontos:</p><div class="chips">${soon.map(m => `<span class="badge">${icon(m.icon)}${esc(m.name)}</span>`).join('')}</div>` : ''}`;
      root.querySelectorAll('[data-mod]').forEach(i => i.onchange = () => {
        A._off = (A._off || []).filter(k => k !== i.dataset.mod); if (!i.checked) A._off.push(i.dataset.mod);
        A.modules = i.checked ? [...A.modules, i.dataset.mod] : A.modules.filter(k => k !== i.dataset.mod);
      });
    }
    if (step === 5) {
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
      A.profile.search = UI.q.trim().slice(0, 80);
      if (!A.name) return toastError({ message: 'Digite o nome da empresa' });
      if (!A.segment) return toastError({ message: 'Escolha a profissão: busque pelo nome, filtre pela área ou use "Não sei qual escolher"' });
    }
    if (step < STEPS - 1) { step++; return draw(); }
    const btn = $('#next', root); busy(btn, true);
    try {
      const { _off, ...body } = A;
      await post('/onboarding/complete', body);
      await app.refresh(false);
      // perfis com painel próprio abrem direto nele (ex.: Barbeiro → Fila de hoje)
      const sg = seg(A.segment) || {};
      if (sg.home && app.S.boot.modules.some(m => m.key === sg.home_module && m.active)) location.hash = '#/' + sg.home;
      else app.navigate('inicio');
    } catch (e) { toastError(e); busy(btn, false); }
  }

  await draw();
  return () => { if (!S.boot.company.onboarded && original) applyBranding(original); };
}
