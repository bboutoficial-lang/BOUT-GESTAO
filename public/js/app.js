// Shell do aplicativo: navegação, rotas, busca universal, notificações, ações rápidas e troca de empresa.
import { api, get, post, put } from './api.js';
import { $, $$, esc, icon, BOUT_MARK, setPrintBrand, toast, toastError, fmtRel, modal, skeleton, errorBox, empty , textMatch } from './ui.js';
import { applyBranding, applyDefault } from './theme.js';

/* ---------- rotas ---------- */
export const ROUTES = [
  { path: 'inicio', title: 'Início', icon: 'layout-dashboard', module: 'dashboard', perm: 'dashboard.view', load: () => import('./pages/dashboard.js') },
  { path: 'meu-dia', title: 'Meu Dia', icon: 'sun', module: 'my_day', perm: 'my_day.view', load: () => import('./pages/meu-dia.js') },
  { path: 'clientes', title: 'Clientes', icon: 'users', module: 'customers', perm: 'customers.view', load: () => import('./pages/clientes.js') },
  { path: 'tarefas', title: 'Tarefas', icon: 'check-square', module: 'tasks', perm: 'tasks.view', load: () => import('./pages/tarefas.js') },
  { path: 'agenda', title: 'Agenda', icon: 'calendar', module: 'schedule', perm: 'schedule.view', load: () => import('./pages/agenda.js') },
  { path: 'meu-trabalho', title: 'Meu trabalho', icon: 'briefcase', work: 'professional', load: () => import('./pages/meu-trabalho.js') },
  { path: 'equipe', title: 'Equipe', icon: 'users', work: 'owner', load: () => import('./pages/equipe.js') },
  { path: 'crm', title: 'CRM', icon: 'kanban', module: 'crm', perm: 'crm.view', load: () => import('./pages/crm.js') },
  { path: 'pdv', title: 'PDV', icon: 'scan-barcode', module: 'pdv', perm: 'pdv.sell', load: () => import('./pages/pdv.js') },
  { path: 'projetos', title: 'Projetos', icon: 'folder-kanban', module: 'projects', perm: 'projects.view', load: () => import('./pages/projetos.js') },
  { path: 'pessoas', title: 'Pessoas', icon: 'id-card', module: 'people', perm: 'people.view', load: () => import('./pages/pessoas.js') },
  { path: 'barbearia', title: 'Barbearia', icon: 'scissors', module: 'barber', perm: 'barber.view', load: () => import('./pages/barbearia.js') },
  { path: 'estetica', title: 'Estética', icon: 'heart-pulse', module: 'aesthetics', perm: 'aesthetics.view', load: () => import('./pages/estetica.js') },
  { path: 'personal', title: 'Personal', icon: 'activity', module: 'fitness', perm: 'fitness.view', load: () => import('./pages/personal.js') },
  { path: 'pet', title: 'Pet', icon: 'paw-print', module: 'pet', perm: 'pet.view', load: () => import('./pages/pet.js') },
  { path: 'restaurante', title: 'Restaurante', icon: 'utensils', module: 'restaurant', perm: 'restaurant.view', load: () => import('./pages/restaurante.js') },
  { path: 'saude', title: 'Clínica', icon: 'heart-pulse', module: 'health', perm: 'health.view', load: () => import('./pages/saude.js') },
  { path: 'marketing', title: 'Marketing', icon: 'megaphone', module: 'marketing', perm: 'marketing.view', load: () => import('./pages/marketing.js') },
  { path: 'os', title: 'Ordens de serviço', icon: 'wrench', module: 'operations', perm: 'operations.view', load: () => import('./pages/os.js') },
  { path: 'vendas-online', title: 'Vendas online', icon: 'shopping-bag', module: 'commerce', perm: 'commerce.view', load: () => import('./pages/vendas-online.js') },
  { path: 'estoque', title: 'Estoque', icon: 'package', module: 'stock', perm: 'stock.view', alt: 'stock.counter', load: () => import('./pages/estoque.js') },
  { path: 'financeiro', title: 'Financeiro', icon: 'wallet', module: 'finance', perm: 'finance.view', load: () => import('./pages/financeiro.js') },
  { path: 'fiscal', title: 'Notas fiscais', icon: 'receipt', module: 'fiscal', perm: 'fiscal.view', load: () => import('./pages/fiscal.js') },
  { path: 'atendimento', title: 'Atendimento', icon: 'inbox', module: 'inbox', perm: 'inbox.view', load: () => import('./pages/atendimento.js') },
  { path: 'automacoes', title: 'Automações', icon: 'workflow', module: 'automations', perm: 'automations.view', load: () => import('./pages/automacoes.js') },
  { path: 'documentos', title: 'Documentos', icon: 'file-text', module: 'documents', perm: 'documents.view', load: () => import('./pages/documentos.js') },
  // Serviços BOUT: abrem pelo Universo BOUT (sem item próprio no menu; o menu marca o Universo BOUT)
  { path: 'consultoria', title: 'BOUT Consulting', icon: 'handshake', module: 'consulting', perm: 'consulting.view', hub: 'universo', load: () => import('./pages/consultoria.js') },
  { path: 'ia', title: 'BOUT IA', icon: 'sparkles', module: 'intelligence', perm: 'ai.use', load: () => import('./pages/ia.js') },
  { path: 'modulos', title: 'Monte seu app', icon: 'grid', fixed: true, load: () => import('./pages/modulos.js') },
  { path: 'universo', title: 'Universo BOUT', icon: 'orbit', fixed: true, load: () => import('./pages/universo.js') },
  { path: 'profissoes', title: 'Monte seu app', icon: 'layers', fixed: true, load: () => import('./pages/modulos.js') },
  { path: 'configuracoes', title: 'Configurações', icon: 'settings', fixed: true, load: () => import('./pages/configuracoes.js') },
  { path: 'ajuda', title: 'Central de ajuda', icon: 'help-circle', fixed: true, load: () => import('./pages/ajuda.js') },
  { path: 'conheca-a-bout', title: 'Conheça a BOUT', icon: 'info', fixed: true, load: () => import('./pages/conheca.js') },
  { path: 'admin', title: 'Painel BOUT', icon: 'shield', admin: true, load: () => import('./pages/admin.js') },
  // Jurídico e contábil: o profissional parceiro atende fora do BOUT; aqui ficam só agenda (com o link) e relatórios.
  // As telas antigas ficam só para a equipe BOUT (cadastro de advogados e contadores e histórico).
  { path: 'parceiros', title: 'Agendas e relatórios', icon: 'briefcase', partners: true, hub: 'universo', load: () => import('./pages/parceiros.js') },
  { path: 'parceiros-pro', title: 'Meus clientes (parceiro)', icon: 'briefcase', partnerPro: true, load: () => import('./pages/parceiros.js') },
  { path: 'minha-agenda', title: 'Minha agenda', icon: 'calendar', agendaPro: true, load: () => import('./pages/minha-agenda.js') },
  { path: 'juridico', title: 'BOUT Legal', icon: 'scale', module: 'legal', perm: 'legal.view', hub: 'universo', load: () => import('./pages/juridico.js') },
  { path: 'juridico-pro', title: 'Advocacia', icon: 'scale', admin: true, hub: 'profissionais-bout', load: () => import('./pages/juridico.js') },
  { path: 'contabil', title: 'BOUT Accounting', icon: 'calculator', module: 'accounting', perm: 'accounting.view', hub: 'universo', load: () => import('./pages/contabil.js') },
  { path: 'contabil-pro', title: 'Contábeis', icon: 'calculator', admin: true, hub: 'profissionais-bout', load: () => import('./pages/contabil.js') },
  { path: 'site', title: 'Página da empresa', icon: 'globe', module: 'website', perm: 'website.view', load: () => import('./pages/website.js') },
  { path: 'academia', title: 'BOUT Academy', icon: 'graduation-cap', module: 'academy', perm: 'academy.view', hub: 'universo', load: () => import('./pages/academia.js') },
  { path: 'academia-bout', title: 'BOUT Academy (catálogo)', icon: 'graduation-cap', admin: true, load: () => import('./pages/academia.js') },
  { path: 'live', title: 'BOUT Live', icon: 'radio', module: 'live', perm: 'live.view', hub: 'universo', load: () => import('./pages/live.js') },
  { path: 'live-bout', title: 'Lives BOUT (agenda)', icon: 'radio', admin: true, load: () => import('./pages/live.js') },
  { path: 'marca', title: 'Marca própria', icon: 'badge-check', module: 'white_label', perm: 'white_label.manage', load: () => import('./pages/marca.js') },
  { path: 'consultoria-bout', title: 'Consultoria', icon: 'handshake', admin: true, hub: 'profissionais-bout', load: () => import('./pages/consultoria.js') },
  // Equipe BOUT: um item só no menu para os profissionais (consultoria, advocacia e contábeis), com uma aba para cada
  { path: 'profissionais-bout', title: 'Profissionais', icon: 'handshake', admin: true, tabs: ['consultoria-bout', 'juridico-pro', 'contabil-pro'] },
];
const MAIN_NAV = ['inicio', 'meu-dia', 'atendimento', 'agenda', 'meu-trabalho', 'equipe', 'clientes', 'crm', 'tarefas', 'projetos', 'marketing', 'site', 'os', 'saude', 'barbearia', 'estetica', 'personal', 'pet', 'restaurante', 'pessoas', 'pdv', 'vendas-online', 'estoque', 'financeiro', 'fiscal', 'documentos', 'ia'];   // Cursos, Lives, Jurídico e Contábil ficam em botões do topo; Automações em Configurações

export const S = { boot: null };
let root, cleanup = null, renderSeq = 0;

export const can = p => !!S.boot && (S.boot.permissions || []).includes(p);
export const moduleActive = k => !!S.boot && (S.boot.modules || []).some(m => m.key === k && m.active);
const cadastrosPlus = () => (moduleActive('pdv') && can('pdv.manage')) || (moduleActive('stock') && can('stock.view'));   // Cadastros = clientes + vendedores/produtos
export const label = (r) => (r.path === 'clientes' && S.boot && cadastrosPlus() ? 'Cadastros' : (r.module && S.boot.labels && S.boot.labels[r.module]) || r.title);
const partnerSvcs = () => [['consulting', 'Consultoria'], ['legal', 'Jurídico'], ['accounting', 'Contábil']].filter(([m]) => moduleActive(m) && can(m + '.view'));
export const routeOk = r => (r.work ? !!(S.boot && S.boot.work && S.boot.work[r.work]) : r.partners ? partnerSvcs().length > 0 : r.agendaPro ? !!(S.boot && S.boot.user.agendaPro) : r.partnerPro ? !!(S.boot && (S.boot.user.platformAdmin || S.boot.user.legalPro || S.boot.user.accountingPro)) : r.admin ? !!(S.boot && S.boot.user.platformAdmin) : r.fixed || ((!r.module || moduleActive(r.module)) && (!r.perm || can(r.perm) || (r.alt && can(r.alt)))));
const routeBy = p => ROUTES.find(r => r.path === p);
export const navigate = h => { location.hash = '#/' + h.replace(/^#?\/?/, ''); };

function parseHash() {
  const h = location.hash.replace(/^#\/?/, '');
  const [pathPart, qs = ''] = h.split('?');
  const parts = pathPart.split('/').filter(Boolean);
  return { path: parts[0] || '', rest: parts.slice(1), query: new URLSearchParams(qs) };
}
function defaultRoute() { if (S.boot && S.boot.blocked && can('billing.manage')) return 'configuracoes/plano'; return (MAIN_NAV.map(routeBy).find(routeOk) || routeBy('modulos')).path; }

/* ---------- inicialização ---------- */
export async function loadBoot() {
  S.boot = await get('/bootstrap');
  if (S.boot.branding) applyBranding(S.boot.branding); else applyDefault();
  setPrintBrand({ ...(S.boot.whiteLabel || {}), logo: S.boot.branding && S.boot.branding.logo, company: S.boot.printCompany });
  return S.boot;
}
export async function refresh(rerender = true) {
  await loadBoot();
  renderShell();
  if (rerender) route();
}

export async function startApp() {
  root = document.getElementById('app');
  root.hidden = false;
  root.innerHTML = `<div class="page" style="padding-top:80px">${skeleton(4)}</div>`;
  try { await loadBoot(); }
  catch (e) { root.innerHTML = errorBox(e); root.querySelector('[data-retry]').onclick = startApp; return; }
  window.addEventListener('hashchange', route);
  document.addEventListener('keydown', globalKeys);
  renderShell();
  route();
}
export function stopApp() {
  window.removeEventListener('hashchange', route);
  document.removeEventListener('keydown', globalKeys);
  if (root) { root.innerHTML = ''; root.hidden = true; }
  S.boot = null;
}

function globalKeys(e) {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openCommand(); }
}

/* ---------- empresa sem vínculo ---------- */
function renderNoCompany() {
  const b = S.boot;
  root.innerHTML = `<div class="ob"><div class="ob-box card" style="max-width:520px;padding:28px">
    <div class="ob-top"><span class="co-logo">${BOUT_MARK}</span><b>BOUT Business</b></div>
    <h2>Você ainda não faz parte de uma empresa</h2>
    <p class="lead">Peça ao responsável pela sua empresa um convite para ${esc(b.user.email)}${b.canCreateCompany ? ', ou crie uma empresa agora' : ''}.</p>
    <form id="nc" class="stack">${b.canCreateCompany ? '<label class="field"><span>Nome da empresa</span><input class="input" name="name" required maxlength="120"></label>' : ''}
    <div class="row"><button class="btn secondary" type="button" id="ncOut">${icon('log-out')}Sair</button>${b.canCreateCompany ? '<button class="btn primary" style="margin-left:auto">Criar empresa</button>' : ''}</div></form></div></div>`;
  $('#ncOut').onclick = logout;
  $('#nc').onsubmit = async e => {
    e.preventDefault();
    try { await post('/api/auth/companies', { name: e.target.name.value }); await refresh(); } catch (x) { toastError(x); }
  };
}

/* ---------- shell ---------- */
function navPrefs() { return Object.assign({ favorites: [], order: [], collapsed: false }, S.boot.prefs && S.boot.prefs.nav); }
async function saveNav(p) { S.boot.prefs.nav = p; try { await put('/preferences/nav', p); } catch (e) { toastError(e); } }

function orderedNav() {
  const p = navPrefs();
  // Tarefas ficam dentro do Meu Dia (aba "Tarefas"); só aparecem no menu se o Meu Dia estiver desligado
  const items = MAIN_NAV.map(routeBy).filter(routeOk).filter(r => r.path !== 'tarefas' || !routeOk(routeBy('meu-dia')));
  const base = defaultNav();
  const idx = k => { const i = p.order.indexOf(k); return i < 0 ? 99 + base.indexOf(k) : i; };
  return items.sort((a, b) => idx(a.path) - idx(b.path));
}
// Menu pré-montado pela profissão: Início, o painel da profissão, os módulos do pacote, Clientes e Meu Dia; depois o resto.
// A ordem que a pessoa escolher em Organizar menu vale por cima disso.
function defaultNav() {
  const pk = S.boot.pkg; if (!pk) return MAIN_NAV;
  const pathOf = m => (ROUTES.find(r => r.module === m && MAIN_NAV.includes(r.path)) || {}).path;
  return [...new Set(['inicio', ...[pk.home_module, ...pk.modules].filter(Boolean).map(pathOf).filter(Boolean), 'clientes', 'meu-dia', ...MAIN_NAV])];
}

export function renderShell() {
  const b = S.boot;
  if (!b.company) return renderNoCompany();
  if (!b.company.onboarded && can('settings.company') && !location.hash.startsWith('#/onboarding')) navigate('onboarding');
  const p = navPrefs(), br = b.branding || {};
  const name = br.displayName || b.company.name;
  const logo = br.logo ? `<img src="${esc(br.logo)}" alt="">` : br.icon ? `<img src="${esc(br.icon)}" alt="">` : BOUT_MARK;
  const showMfaBanner = b.company.requireMfaAdmins && ['owner', 'admin'].includes(b.role.key) && !b.user.mfa;
  const showVerify = !b.user.emailVerified && b.mail;
  const keepPage = $('#page'); // preserva a página aberta ao redesenhar menu e topo
  const tab4 = moduleActive('intelligence') ? { href: '#/intelligence', ic: 'sparkles', t: 'Intelligence' } : null;
  root.innerHTML = `<div class="shell ${p.collapsed ? 'collapsed' : ''}" id="shell">
    <aside class="sb" id="sb" aria-label="Menu principal">
      <div class="sb-top"><button class="co-btn" id="coBtn" aria-haspopup="menu"><span class="co-logo">${logo}</span><span class="co-txt"><b>${esc(name)}</b><small>${esc(b.role.name)}${b.plan ? ' · ' + esc(b.plan.name) : ''}</small></span>${icon('chevrons-up-down')}</button></div>
      <nav class="sb-nav">${(focusShown = focusWanted()) ? focusHtml(focusShown) : menuNavHtml()}</nav>
      <div class="sb-foot">
        <a class="nav-item" href="#/configuracoes/menu" data-path="organizar-menu" title="Organizar menu">${icon('sliders')}<span class="nl">Organizar menu</span></a>
        ${S.boot.whiteLabel && S.boot.whiteLabel.hide_bout ? '' : `<div class="pw">${BOUT_MARK}<span>Powered by BOUT</span></div>`}
      </div>
    </aside>
    <div class="sb-scrim" id="sbScrim"></div>
    <div class="main">
      <header class="top">
        <button class="icon-btn mob-only" id="menuBtn" aria-label="Abrir menu">${icon('menu')}</button>
        <button class="icon-btn collapse-btn" id="colBtn" aria-label="${p.collapsed ? 'Expandir menu' : 'Recolher menu'}" title="Recolher menu">${icon('panel-left')}</button>
        <button class="icon-btn back-btn" id="backBtn" hidden aria-label="Voltar à página anterior" title="Voltar à página anterior">${icon('chevron-left')}</button>
        <h1 id="pageTitle"></h1>
        <button class="search-btn" id="searchBtn" aria-label="Buscar (Ctrl+K)">${icon('search')}<span>Buscar ou ir para…</span><kbd>${/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl'} K</kbd></button>
        <button class="icon-btn top-off" id="avBtn" hidden aria-label="Aula em vídeo desta área" title="Aula em vídeo desta área">${icon('video')}</button>
        ${routeOk(routeBy('ia')) ? `<a class="icon-btn" href="#/ia" aria-label="Pergunte à BOUT IA" title="Pergunte à BOUT IA">${icon('sparkles')}</a>` : ''}
        <button class="icon-btn" id="bellBtn" aria-label="Notificações">${icon('bell')}${b.unread ? `<span class="dot">${b.unread > 9 ? '9+' : b.unread}</span>` : ''}</button>
        <button class="icon-btn" id="moreBtn" aria-haspopup="menu" aria-label="Mais: módulos, Universo BOUT, Academy e atalhos" title="Mais">${icon('bars-v')}${b.liveNow ? '<span class="live-dot top-live" aria-hidden="true"></span>' : ''}</button>
        <button class="avatar" id="meBtn" aria-label="Sua conta">${esc(initials(b.user.name))}</button>
      </header>
      ${showMfaBanner ? `<div class="banner">${icon('shield')}<span>Sua empresa exige verificação em duas etapas para administradores.</span><a class="btn secondary sm" href="#/configuracoes/seguranca">Ativar agora</a></div>` : ''}
      ${b.blocked ? (can('billing.manage')
        ? `<div class="banner">${icon('alert-triangle')}<span>Acesso pausado: há mensalidade em atraso. Assim que o pagamento for confirmado, tudo volta a funcionar.</span><a class="btn secondary sm" href="#/configuracoes/plano">Pagar agora</a></div>`
        : `<div class="banner">${icon('alert-triangle')}<span>Acesso pausado por mensalidade em atraso. Fale com o responsável pela empresa.</span></div>`) : ''}
      ${showVerify ? `<div class="banner">${icon('mail')}<span>Confirme seu e-mail ${esc(b.user.email)} pelo link que enviamos.</span><button class="btn secondary sm" id="resendV">Reenviar</button></div>` : ''}
      <main id="page" tabindex="-1"></main>
    </div>
    <nav class="tabbar" aria-label="Navegação rápida">
      ${routeOk(routeBy('inicio')) ? `<a href="#/inicio" data-tab="inicio">${icon('layout-dashboard')}Início</a>` : `<a href="#/modulos" data-tab="modulos">${icon('grid')}Módulos</a>`}
      ${routeOk(routeBy('meu-dia')) ? `<a href="#/meu-dia" data-tab="meu-dia">${icon('sun')}Meu Dia</a>` : routeOk(routeBy('clientes')) ? `<a href="#/clientes" data-tab="clientes">${icon('users')}Clientes</a>` : `<a href="#/configuracoes" data-tab="configuracoes">${icon('settings')}Ajustes</a>`}
      ${quickActions().length ? `<button class="plus" id="qaTab" aria-label="Ações rápidas"><span>${icon('plus')}</span>Ações</button>` : `<a href="#/ajuda" data-tab="ajuda">${icon('help-circle')}Ajuda</a>`}
      ${tab4 ? `<a href="${tab4.href}">${icon(tab4.ic)}${tab4.t}</a>` : `<button id="searchTab">${icon('search')}Buscar</button>`}
      <button id="menuTab">${icon('menu')}Menu</button>
    </nav>
  </div>`;

  if (keepPage) { $('#page').replaceWith(keepPage); const r = routeBy(parseHash().path); if (r) $('#pageTitle').textContent = label(r); markActive(); }
  $('#avBtn').onclick = () => openAreaVideo(parseHash().path);
  $('#backBtn').onclick = () => { if (backTrail().length > 1) history.back(); };
  syncBack();
  areaBtn(parseHash().path);
  const shell = $('#shell');
  shell.classList.toggle('focus', !!focusShown);
  const closeMenu = () => shell.classList.remove('menu-open');
  $('#menuBtn').onclick = $('#menuTab').onclick = () => shell.classList.add('menu-open');
  $('#sbScrim').onclick = closeMenu;
  $('#sb').addEventListener('click', e => { if (e.target.closest('a.nav-item') && !e.target.closest('button')) closeMenu(); });
  $('#colBtn').onclick = () => { const np = { ...navPrefs(), collapsed: !navPrefs().collapsed }; shell.classList.toggle('collapsed', np.collapsed); saveNav(np); };
  $('#searchBtn').onclick = () => openCommand();
  const st = $('#searchTab'); if (st) st.onclick = () => openCommand();
  $('#bellBtn').onclick = e => openNotifications(e.currentTarget);
  $('#meBtn').onclick = e => openMe(e.currentTarget);
  $('#coBtn').onclick = e => openCompanies(e.currentTarget);
  $('#moreBtn').onclick = e => openMore(e.currentTarget);
  const qt = $('#qaTab'); if (qt) qt.onclick = e => openQuick(e.currentTarget, true);
  const rv = $('#resendV'); if (rv) rv.onclick = async () => { try { await post('/api/auth/verify/resend'); toast('Link reenviado. Confira seu e-mail.', { tone: 'success' }); } catch (x) { toastError(x); } };
  $('#sb').addEventListener('click', e => {
    if (e.target.closest('#focusOff')) { e.preventDefault(); setFocus(''); return; }
    // parte da área no modo foco: troca a aba sem recarregar a página
    const sub = e.target.closest('[data-sub]');
    if (sub && parseHash().path === sub.dataset.area) {
      // aba-botão: aperta a aba da página (sem recarregar); aba-link ou página ainda abrindo: segue o link
      const bar = areaBar(), t = bar && [...bar.children].find(b => b.dataset.tab === sub.dataset.sub);
      if (t) { e.preventDefault(); t.click(); return; }
    }
    const f = e.target.closest('[data-fav]');
    if (f) { e.preventDefault(); e.stopPropagation(); const np = navPrefs(); const k = f.dataset.fav; np.favorites = np.favorites.includes(k) ? np.favorites.filter(x => x !== k) : [...np.favorites, k]; saveNav(np).then(() => { renderShell(); markActive(); }); return; }
    const m = e.target.closest('[data-mv]');
    if (m) {
      e.preventDefault(); e.stopPropagation();
      const [k, d] = m.dataset.mv.split('|'); const order = orderedNav().map(r => r.path); const i = order.indexOf(k), j = i + Number(d);
      if (j < 0 || j >= order.length) return;
      [order[i], order[j]] = [order[j], order[i]];
      saveNav({ ...navPrefs(), order }).then(() => { renderShell(); markActive(); const nb = $(`[data-mv="${k}|${d}"]`); nb && nb.focus(); });
    }
  });
}
// Conteúdo normal do menu lateral: favoritos + Menu (módulos)
function menuNavHtml() {
  const b = S.boot, p = navPrefs(), nav = orderedNav(), favs = p.favorites.map(routeBy).filter(r => r && routeOk(r));
  const item = (r, opts = {}) => `<a class="nav-item" href="#/${r.path}" data-path="${r.path}" title="${esc(label(r))}">${icon(r.icon)}<span class="nl">${esc(label(r))}</span>${r.path === 'universo' && b.liveNow ? '<span class="live-dot" title="Live acontecendo agora" aria-label="Live acontecendo agora" style="margin-left:auto"></span>' : ''}${opts.fav !== false
    ? `<button class="fav ${p.favorites.includes(r.path) ? 'on' : ''}" data-fav="${r.path}" aria-label="${p.favorites.includes(r.path) ? 'Remover dos favoritos' : 'Adicionar aos favoritos'}">${icon('star')}</button>
       <span class="mv"><button data-mv="${r.path}|-1" aria-label="Mover para cima">${icon('chevron-up')}</button><button data-mv="${r.path}|1" aria-label="Mover para baixo">${icon('chevron-down')}</button></span>` : ''}</a>`;
  return `${favs.length ? `<div class="sb-sec">Favoritos</div>${favs.map(r => item(r, { fav: false })).join('')}` : ''}
        <div class="sb-sec">Menu</div>${nav.map(r => item(r)).join('') || '<p class="hint" style="padding:0 10px">Nenhum módulo liberado para você.</p>'}`;
}

/* ---------- modo foco ---------- */
// Dentro de uma área (Financeiro), o menu desliza para o lado e as partes da área (Contas a pagar, DRE...) entram na
// lateral, com "Voltar ao menu". Fica ligado (neste aparelho) até a pessoa voltar ao menu; vale só enquanto está na área.
// Vale para toda área do menu que tem abas (Financeiro, Agenda, Clínica, Barbearia, PDV...): a lateral mostra as abas
// que a página mostrou; antes de ela abrir, as do catálogo (Monte seu app).
let focusShown = '', areaSig = '';
const areaModule = path => (routeBy(path) || {}).module;
const focusKey = () => { try { return localStorage.getItem('bout.focus') || ''; } catch (_) { return ''; } };
const hiddenOf = m => ((S.boot.hiddenSections || {})[m]) || [];
const catalogParts = path => { const m = areaModule(path), hid = hiddenOf(m); return ((S.boot.sections || {})[m] || []).filter(s => !hid.includes(s[0])).map(([k, t, ic]) => [k, t, icon(ic)]); };
const areaBar = () => $('#page .fin-tabs');
// abas visíveis da página: [chave, nome, ícone, link (só nas abas que são links)]
const domParts = () => { const bar = areaBar(); if (!bar || bar.hidden) return []; return [...bar.children].filter(b => (b.matches('[data-tab]') || b.matches('a[href]')) && !b.hidden).map(b => [b.dataset.tab || b.getAttribute('href'), b.textContent.trim(), (b.querySelector('svg') || {}).outerHTML || '', b.dataset.tab ? null : b.getAttribute('href')]); };
const focusParts = path => { const page = $('#page'); if (page && page.dataset.area === path) { const L = domParts(); if (L.length) return L; } return catalogParts(path); };
const areaOk = path => { const r = routeBy(path); return !!(r && r.module && MAIN_NAV.includes(path) && routeOk(r)); };
function focusWanted() { const { path } = parseHash(); return areaOk(path) && focusKey() === path && focusParts(path).length > 1 ? path : ''; }
function focusHtml(path) {
  const r = routeBy(path);
  return `<button class="nav-item sb-back" type="button" id="focusOff" title="Voltar ao menu">${icon('chevron-left')}<span class="nl">Voltar ao menu</span></button>
    <div class="sb-sec">${esc(label(r))}</div>${focusParts(path).map(([k, t, svg, href]) => `<a class="nav-item" href="${esc(href || `#/${path}?aba=${k}`)}" data-sub="${esc(k)}" data-area="${path}" title="${esc(t)}">${svg}<span class="nl">${esc(t)}</span></a>`).join('')}`;
}
function syncFocus(anim, rebuild) {
  const nav = $('.sb-nav'), shell = $('#shell'); if (!nav || !shell) return;
  const want = focusWanted();
  shell.classList.toggle('focus', !!want);
  if (want !== focusShown || (rebuild && want)) {
    if (want === focusShown) anim = false;
    focusShown = want; nav.innerHTML = want ? focusHtml(want) : menuNavHtml();
    if (anim) { nav.classList.remove('sb-in', 'sb-out'); void nav.offsetWidth; nav.classList.add(want ? 'sb-in' : 'sb-out'); }
  }
  markActive();
}
function setFocus(path) { try { if (path) localStorage.setItem('bout.focus', path); else localStorage.removeItem('bout.focus'); } catch (_) {} syncFocus(true); window.dispatchEvent(new CustomEvent('bout:focus')); }
// parte aberta agora (aba da página) fica marcada na lateral
function markSub() {
  const { path, query } = parseHash();
  const bar = areaBar(), on = bar && [...bar.children].find(b => b.classList.contains('on'));
  const cur = on ? (on.dataset.tab || on.getAttribute('href')) : query.get('aba');
  $$('.sb-nav [data-sub]').forEach(a => { const y = a.dataset.area === path && a.dataset.sub === cur; a.classList.toggle('on', y); if (y) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
}
window.addEventListener('bout:subnav', markSub);
const focus = { on: p => focusWanted() === p, can: p => areaOk(p) && (catalogParts(p).length > 1 || domParts().length > 1), set: setFocus };
const focusLabel = (y, r) => y ? 'Sair do foco' : 'Focar em ' + label(r);
// Observa a página aberta: esconde as partes desligadas no Monte seu app, põe o botão de foco e mantém a lateral igual às abas
let areaObs = null, areaRaf = 0;
function areaTick() {
  areaRaf = 0;
  const { path } = parseHash(), page = $('#page'); if (!page || page.dataset.area !== path || !areaOk(path)) return;
  const bar = areaBar();
  if (bar) {
    const hid = hiddenOf(areaModule(path)), tabs = [...bar.children].filter(b => b.matches('[data-tab]'));
    if (hid.length && tabs.some(b => !hid.includes(b.dataset.tab))) {
      tabs.forEach(b => { const h = hid.includes(b.dataset.tab); if (b.hidden !== h) b.hidden = h; });
      const on = tabs.find(b => b.classList.contains('on'));
      if (on && on.hidden && !bar.dataset.moved) { bar.dataset.moved = '1'; const first = tabs.find(b => !b.hidden); first && first.click(); }
    }
  }
  // botão de foco (as páginas que já têm o próprio botão ficam como estão)
  const parts = domParts();
  if (parts.length > 1 && !page.querySelector('[data-focus-btn], #fcs, [data-focus-gen]')) {
    const ph = page.querySelector('.ph');
    if (ph) {
      let act = ph.querySelector(':scope > .actions'); if (!act) { act = document.createElement('div'); act.className = 'actions'; ph.append(act); }
      const y = focus.on(path), b = document.createElement('button');
      b.type = 'button'; b.className = 'btn ghost'; b.dataset.focusGen = '1'; b.setAttribute('aria-pressed', y); b.innerHTML = `${icon('target')}<span>${esc(focusLabel(y, routeBy(path)))}</span>`;
      b.onclick = () => setFocus(focus.on(path) ? '' : path);
      act.prepend(b);
    }
  }
  const sig = path + parts.map(p => p[0] + p[1]).join('|');
  if (focusShown === path && sig !== areaSig) { areaSig = sig; syncFocus(false, true); } else { areaSig = sig; markSub(); }
}
function watchArea() {
  if (areaObs) areaObs.disconnect();
  areaSig = '';
  const page = $('#page'); if (!page) return;
  areaObs = new MutationObserver(() => { if (!areaRaf) areaRaf = requestAnimationFrame(areaTick); });
  areaObs.observe(page, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  areaTick();
}
window.addEventListener('bout:focus', () => { const { path } = parseHash(); $$('#page [data-focus-gen]').forEach(b => { const y = focus.on(path); b.setAttribute('aria-pressed', y); b.lastElementChild.textContent = focusLabel(y, routeBy(path)); }); });
// Para as páginas com abas (Agenda, Estoque, CRM): abas que a empresa deixou ligadas, o botão de foco e a troca de aba pela lateral
const area = {
  visible: (m, tabs) => { const hid = ((S.boot.hiddenSections || {})[m]) || []; const v = tabs.filter(t => !hid.includes(t[0])); return v.length ? v : tabs; },
  button: route => focus.can(route.path) ? `<button class="btn ghost" type="button" data-focus-btn aria-pressed="${focus.on(route.path)}">${icon('target')}<span>${focus.on(route.path) ? 'Sair do foco' : 'Focar em ' + esc(label(route))}</span></button>` : '',
  wire: (root, route, go) => {
    const onTab = e => go(e.detail);
    const upd = () => $$('[data-focus-btn]', root).forEach(f => { const y = focus.on(route.path); f.setAttribute('aria-pressed', y); f.lastElementChild.textContent = y ? 'Sair do foco' : 'Focar em ' + label(route); });
    root.addEventListener('click', e => { if (e.target.closest('[data-focus-btn]')) focus.set(focus.on(route.path) ? '' : route.path); });
    window.addEventListener('bout:area-tab', onTab); window.addEventListener('bout:focus', upd);
    return () => { window.removeEventListener('bout:area-tab', onTab); window.removeEventListener('bout:focus', upd); };
  },
};

const initials = n => String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase();

function markActive() {
  const { path } = parseHash();
  const hub = (routeBy(path) || {}).hub;
  $$('.nav-item').forEach(a => a.classList.toggle('on', a.dataset.path === path || (!!hub && a.dataset.path === hub)));
  $$('.tabbar [data-tab]').forEach(a => a.classList.toggle('on', a.dataset.tab === path));
  $$('.top [data-top]').forEach(a => { if (a.dataset.top === path || (!!hub && a.dataset.top === hub)) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  markSub();
}

/* ---------- voltar à página anterior ---------- */
// Trilha das páginas abertas nesta aba (só a página, sem a aba interna). A seta do topo aparece quando há uma página
// anterior no app e volta como o botão do navegador (as abas internas trocam a URL sem criar histórico).
const BACK_KEY = 'bout.trail';
function backTrail() { try { return JSON.parse(sessionStorage.getItem(BACK_KEY)) || []; } catch (_) { return []; } }
function saveTrail(t) { try { sessionStorage.setItem(BACK_KEY, JSON.stringify(t.slice(-50))); } catch (_) { /* sem armazenamento */ } }
function trackBack(path) {
  const t = backTrail();
  if (t.length > 1 && t[t.length - 2] === path) t.pop();          // voltou (seta, botão do navegador ou link para a anterior)
  else if (t[t.length - 1] !== path) t.push(path);
  saveTrail(t); syncBack();
}
function syncBack() { const b = $('#backBtn'); if (b) b.hidden = backTrail().length < 2; }

/* ---------- roteador ---------- */
export async function route() {
  if (!S.boot || !S.boot.company) return;
  closePop();   // trocar de página fecha menus do topo abertos
  if (rptObs) { rptObs.disconnect(); rptObs = null; }
  const { path, rest, query } = parseHash();
  const seq = ++renderSeq;
  if (cleanup) { try { cleanup(); } catch (_) {} cleanup = null; }
  if (path === 'onboarding') {
    if (!can('settings.company')) return navigate(defaultRoute());
    const mod = await import('./pages/onboarding.js');
    if (seq !== renderSeq) return;
    root.innerHTML = '<div id="ob"></div>';
    cleanup = await mod.default({ root: $('#ob'), app: API });
    return;
  }
  if (!$('#shell')) renderShell();
  let r = routeBy(path);
  if (!r) return navigate(defaultRoute());
  trackBack(path);
  // Tarefas moram dentro do Meu Dia: links antigos (#/tarefas?id=...) abrem a aba Tarefas de lá
  if (path === 'tarefas' && routeOk(r) && routeOk(routeBy('meu-dia'))) { query.set('aba', 'tarefas'); location.replace('#/meu-dia?' + query.toString()); return; }
  // Item que agrupa abas (Profissionais): abre a primeira aba
  if (r.tabs && routeOk(r)) { location.replace('#/' + r.tabs[0]); return; }
  const page = $('#page');
  if (!routeOk(r)) {
    page.innerHTML = `<div class="page">${empty('lock', 'Página indisponível', r.module && S.boot.blocked ? 'O acesso está pausado até o pagamento da mensalidade em atraso.' : r.module && !moduleActive(r.module) ? 'Este módulo não está ativo na sua empresa.' : 'Você não tem permissão para acessar esta página.', `<a class="btn secondary" href="#/${defaultRoute()}">Voltar ao início</a>`)}</div>`;
    $('#pageTitle').textContent = label(r); markActive(); return;
  }
  const hubR = r.hub && routeBy(r.hub) && routeBy(r.hub).tabs ? routeBy(r.hub) : null;
  $('#pageTitle').textContent = hubR ? label(hubR) : label(r); areaBtn(path);
  syncFocus(true);
  document.title = `${label(r)} · ${(S.boot.branding && S.boot.branding.displayName) || S.boot.company.name}`;
  markActive();
  page.innerHTML = `<div class="page">${skeleton(5)}</div>`; page.dataset.area = '';
  try {
    const mod = await r.load();
    if (seq !== renderSeq) return;
    page.innerHTML = hubR
      ? `<div class="page"><nav class="seg" style="margin-bottom:18px" aria-label="${esc(label(hubR))}">${hubR.tabs.map(routeBy).filter(routeOk).map(t => `<a href="#/${t.path}" class="${t.path === r.path ? 'on' : ''}"${t.path === r.path ? ' aria-current="page"' : ''}>${icon(t.icon)}${esc(label(t))}</a>`).join('')}</nav><div></div></div>`
      : '<div class="page"></div>';
    cleanup = await mod.default({ root: hubR ? page.firstElementChild.lastElementChild : page.firstElementChild, rest, query, app: API, route: r });
    if (seq === renderSeq) { page.dataset.area = r.path; syncFocus(false, true); watchArea(); }   // modo foco e partes: lê as abas que a página mostrou
    areaReports(r.path, seq);
    if (seq === renderSeq && document.activeElement === document.body) page.focus({ preventScroll: true });
  } catch (e) {
    if (seq !== renderSeq) return;
    console.error(e);
    page.innerHTML = `<div class="page">${errorBox(e)}</div>`;
    page.querySelector('[data-retry]').onclick = route;
  }
}

/* ---------- aula em vídeo de cada área ---------- */
// Quem usa a área vê o botão quando há vídeo; a equipe BOUT vê sempre, para enviar ou trocar o vídeo daquela área.
const AREA_SKIP = ['onboarding', 'conheca-a-bout', 'admin', 'academia-bout', 'live-bout', 'profissionais-bout', 'consultoria-bout', 'juridico-pro', 'contabil-pro'];
function areaBtn(path) {
  const b = $('#avBtn'); if (!b || !S.boot) return;
  const has = !!(S.boot.areaVideos || {})[path], admin = !!S.boot.user.platformAdmin && !AREA_SKIP.includes(path) && !!routeBy(path);
  b.hidden = !(has || admin);
  b.classList.toggle('av-on', has);
  b.title = has ? `Aula em vídeo: ${S.boot.areaVideos[path].title}` : 'Enviar a aula em vídeo desta área'; b.setAttribute('aria-label', b.title);
}
async function openAreaVideo(path) {
  const r = routeBy(path); if (!r) return;
  const cur = (S.boot.areaVideos || {})[path], admin = !!S.boot.user.platformAdmin, area = label(r);
  const player = cur ? `<video controls playsinline autoplay preload="metadata" src="${esc(cur.url)}" style="width:100%;aspect-ratio:16/9;border-radius:12px;background:var(--muted);display:block"></video>
    <p class="hint" style="margin-top:6px">${cur.duration_min ? cur.duration_min + ' min · ' : ''}Mais aulas na BOUT Academy.</p>` : '';
  if (!admin) { modal({ title: cur.title, size: 'lg', body: player, actions: `${routeOk(routeBy('academia')) ? '<a class="btn secondary" href="#/academia" data-close>BOUT Academy</a>' : ''}<button class="btn primary" data-close>Fechar</button>` }); return; }
  const { uploadVideo, mb, VIDEO_ACCEPT } = await import('./video-upload.js');
  let vid = cur ? cur.video_id : null, busyUp = false;
  const m = modal({ title: `Aula em vídeo · ${area}`, size: 'lg', body: `${player || `<p class="hint">Esta área ainda não tem aula em vídeo. O vídeo enviado aparece para todos os clientes que abrirem <b>${esc(area)}</b>.</p>`}
      <form id="avF" class="form-grid" novalidate style="margin-top:12px"><label class="field full"><span>Título da aula *</span><input class="input" name="title" maxlength="160" value="${esc(cur ? cur.title : 'Como usar ' + area)}"></label>
        <label class="field"><span>Duração (min)</span><input class="input num" type="number" name="duration_min" min="1" max="600" value="${cur && cur.duration_min ? cur.duration_min : ''}"></label>
        <div class="field full"><span>Vídeo</span><div class="row" style="gap:8px;align-items:center;flex-wrap:wrap"><label class="btn secondary sm" style="cursor:pointer">${icon('upload')}${cur ? 'Trocar vídeo' : 'Enviar vídeo'}<input type="file" id="avFile" accept="${VIDEO_ACCEPT}" hidden></label><span class="hint" id="avN">${cur ? 'Vídeo atual mantido' : 'MP4, WebM ou MOV'}</span></div>
          <div id="avP" style="margin-top:8px;display:none"><div style="height:8px;border-radius:99px;background:var(--muted);overflow:hidden"><i id="avB" style="display:block;height:100%;width:0;background:var(--primary)"></i></div><span class="hint" id="avS"></span></div></div></form>`,
    actions: `${cur ? '<button class="btn ghost" data-rm>Tirar vídeo da área</button>' : ''}<button class="btn secondary" data-close>Fechar</button><button class="btn primary" data-ok>Salvar</button>` });
  const ok = $('[data-ok]', m.el), done = () => { areaBtn(parseHash().path); };
  $('#avFile', m.el).onchange = async e => {
    const f = e.target.files[0]; if (!f) return; busyUp = true; ok.disabled = true; $('#avP', m.el).style.display = '';
    try { vid = await uploadVideo('/admin/academy', f, (n, t, off) => { $('#avB', m.el).style.width = Math.round(n / t * 100) + '%'; $('#avS', m.el).textContent = `Enviando ${Math.round(n / t * 100)}% (${mb(n)} de ${mb(t)})${off ? ' · sem conexão, tentando de novo…' : ''}`; });
      $('#avN', m.el).textContent = `Novo vídeo: ${f.name}`; $('#avS', m.el).textContent = 'Vídeo enviado. Salve para publicar nesta área.'; }
    catch (x) { toastError(x); $('#avS', m.el).textContent = 'Envio interrompido: ' + x.message; }
    finally { busyUp = false; ok.disabled = false; e.target.value = ''; }
  };
  ok.onclick = async () => { if (busyUp) return; if (!vid) return toastError({ message: 'Envie o vídeo da aula' });
    const f = $('#avF', m.el);
    try { await put(`/admin/academy/area-videos/${path}`, { video_id: vid, title: f.title.value, duration_min: f.duration_min.value || null });
      const rows = (await get('/academy/area-videos')).rows; S.boot.areaVideos = rows; m.close(); toast(`Aula em vídeo publicada em ${area}`, { tone: 'success' }); done(); } catch (x) { toastError(x); } };
  const rm = $('[data-rm]', m.el); if (rm) rm.onclick = async () => { try { await put(`/admin/academy/area-videos/${path}`, { video_id: null }); delete S.boot.areaVideos[path]; m.close(); toast('Vídeo retirado da área'); done(); } catch (x) { toastError(x); } };
}

/* ---------- popovers ---------- */
let openPop = null;
function popover(anchor, html, { align = 'right', onMount } = {}) {
  closePop();
  const p = document.createElement('div');
  p.className = 'pop'; p.innerHTML = html; p.setAttribute('role', 'menu');
  document.body.append(p);
  const r = anchor.getBoundingClientRect(), pw = p.offsetWidth, ph = p.offsetHeight;
  let left = align === 'right' ? r.right - pw : r.left;
  left = Math.max(12, Math.min(left, innerWidth - pw - 12));
  let top = r.bottom + 8;
  if (top + ph > innerHeight - 12) top = Math.max(12, r.top - ph - 8);
  p.style.left = left + 'px'; p.style.top = top + 'px';
  const off = e => { if (!p.contains(e.target) && !anchor.contains(e.target)) closePop(); };
  const key = e => { if (e.key === 'Escape') { closePop(); anchor.focus(); } };
  setTimeout(() => { document.addEventListener('pointerdown', off); document.addEventListener('keydown', key); });
  openPop = { el: p, off, key };
  const first = p.querySelector('button,a'); first && first.focus();
  onMount && onMount(p);
  return p;
}
function closePop() {
  if (!openPop) return;
  document.removeEventListener('pointerdown', openPop.off); document.removeEventListener('keydown', openPop.key);
  openPop.el.remove(); openPop = null;
}

// BOUT TV: BOUT Academy e lives num botão do topo (no lugar de dois itens do menu)
function openCompanies(anchor) {
  const b = S.boot;
  popover(anchor, `<div class="pop-h">Suas empresas</div>${b.companies.map(c => `<button class="pop-item ${c.id === b.company.id ? 'on' : ''}" data-co="${c.id}">${icon('building')}<span class="grow">${esc(c.name)}<small>${esc(c.role)}</small></span>${c.id === b.company.id ? icon('check', 'check') : ''}</button>`).join('')}
    ${b.canCreateCompany ? `<div class="pop-sep"></div><button class="pop-item" data-new>${icon('plus')}Criar outra empresa</button>` : ''}`, { align: 'left', onMount: p => {
    p.addEventListener('click', async e => {
      const c = e.target.closest('[data-co]');
      if (c && c.dataset.co !== b.company.id) { closePop(); try { await post('/api/auth/switch', { companyId: c.dataset.co }); location.hash = '#/'; await refresh(); toast('Empresa alterada'); } catch (x) { toastError(x); } }
      if (e.target.closest('[data-new]')) { closePop(); newCompanyDialog(); }
    });
  } });
}
function newCompanyDialog() {
  const m = modal({ title: 'Criar outra empresa', size: 'sm', body: `<form id="ncf" class="stack"><label class="field"><span>Nome da empresa</span><input class="input" name="name" required maxlength="120"></label><p class="hint">Você será o proprietário. Os dados das empresas ficam totalmente separados.</p></form>`,
    actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="ncf">Criar</button>' });
  m.el.querySelector('form').onsubmit = async e => {
    e.preventDefault();
    try { await post('/api/auth/companies', { name: e.target.name.value }); m.close(); location.hash = '#/onboarding'; await refresh(); } catch (x) { toastError(x); }
  };
}

// Três risquinhos (ao lado do perfil): ações rápidas, aula em vídeo da área e tudo que não é módulo do dia a dia
const MORE = ['modulos', 'universo', 'academia-bout', 'profissionais-bout', 'parceiros-pro', 'live-bout', 'minha-agenda', 'marca', 'admin'];
function openMore(anchor) {
  const av = $('#avBtn'), hasAv = av && !av.hidden, hasQa = quickActions().length > 0;
  const links = MORE.map(routeBy).filter(r => r && routeOk(r));
  popover(anchor, `<div class="pop-h pop-hx">Mais<button class="icon-btn" type="button" data-px aria-label="Fechar" title="Fechar">${icon('x')}</button></div>
    ${hasQa ? `<button class="pop-item" type="button" data-mq>${icon('plus')}Ações rápidas</button>` : ''}
    ${hasAv ? `<button class="pop-item" type="button" data-mav>${icon('video')}${esc(av.title)}</button>` : ''}
    ${(hasQa || hasAv) && links.length ? '<div class="pop-sep"></div>' : ''}
    ${links.map(r => `<a class="pop-item" href="#/${r.path}">${icon(r.icon)}<span class="grow">${esc(label(r))}</span>${r.path === 'universo' && S.boot.liveNow ? '<span class="live-dot" title="Live acontecendo agora" aria-label="Live acontecendo agora"></span>' : ''}</a>`).join('')}`, { onMount: p => {
    p.classList.add('pop-more');
    p.addEventListener('click', e => {
      if (e.target.closest('[data-px]')) { closePop(); anchor.focus(); return; }
      if (e.target.closest('[data-mq]')) { closePop(); openQuick(anchor); return; }
      if (e.target.closest('[data-mav]')) { closePop(); openAreaVideo(parseHash().path); return; }
      if (e.target.closest('a')) closePop();
    });
  } });
}

function openMe(anchor) {
  const u = S.boot.user;
  popover(anchor, `<div class="pop-item" style="pointer-events:none"><span class="avatar">${esc(initials(u.name))}</span><span class="grow"><b>${esc(u.name)}</b><small>${esc(u.email)}</small></span></div><div class="pop-sep"></div>
    <a class="pop-item" href="#/configuracoes">${icon('settings')}Configurações</a>
    <a class="pop-item" href="#/configuracoes/seguranca">${icon('shield')}Senha e segurança</a>
    ${can('settings.appearance') ? `<a class="pop-item" href="#/configuracoes/aparencia">${icon('palette')}Aparência e identidade</a>` : ''}
    <a class="pop-item" href="#/ajuda">${icon('help-circle')}Central de ajuda</a><div class="pop-sep"></div>
    <button class="pop-item" id="outBtn">${icon('log-out')}Sair</button>`, { onMount: p => {
    p.addEventListener('click', e => { if (e.target.closest('a')) closePop(); });
    p.querySelector('#outBtn').onclick = () => { closePop(); logout(); };
  } });
}

export async function logout() {
  try { await post('/api/auth/logout'); } catch (_) {}
  window.dispatchEvent(new CustomEvent('bout:logout'));
}

async function openNotifications(anchor) {
  const p = popover(anchor, `<div class="ntf-h"><b>Notificações</b><button class="btn ghost sm" id="nAll">Marcar todas como lidas</button></div><div id="nList">${skeleton(3)}</div>`);
  p.classList.add('ntf');
  const draw = list => {
    $('#nList', p).innerHTML = list.length ? list.map(n => `<a class="ntf-i ${n.read_at ? '' : 'unread'}" href="${esc(n.link || '#/meu-dia')}" data-n="${n.id}"><span class="grow"><b>${esc(n.title)}</b><span>${esc(n.body || '')}</span></span><time>${fmtRel(n.created_at)}</time></a>`).join('')
      : empty('bell', 'Nenhuma notificação', 'Avisos sobre tarefas e equipe aparecem aqui.');
  };
  try { draw(await get('/notifications')); } catch (e) { $('#nList', p).innerHTML = errorBox(e, false); }
  $('#nAll', p).onclick = async () => { try { await post('/notifications/read', { all: true }); S.boot.unread = 0; const d = $('#bellBtn .dot'); d && d.remove(); draw(await get('/notifications')); } catch (x) { toastError(x); } };
  p.addEventListener('click', e => {
    const a = e.target.closest('[data-n]'); if (!a) return;
    post('/notifications/read', { ids: [a.dataset.n] }).then(() => { if (S.boot.unread) S.boot.unread--; const d = $('#bellBtn .dot'); if (d) { if (S.boot.unread) d.textContent = S.boot.unread; else d.remove(); } }).catch(() => {});
    closePop();
  });
}

/* ---------- ações rápidas ---------- */
function quickActions() {
  const L = [];
  if (moduleActive('customers') && can('customers.manage')) L.push({ k: 'customer', t: 'Cadastrar cliente', ic: 'users', run: async () => (await import('./pages/clientes.js')).openCustomerForm(API) });
  if (moduleActive('tasks') && can('tasks.manage')) L.push({ k: 'task', t: 'Criar tarefa', ic: 'check-square', run: async () => (await import('./pages/tarefas.js')).openTaskForm(API) });
  if (moduleActive('pdv') && can('pdv.sell')) L.push({ k: 'sale', t: 'Nova venda (PDV)', ic: 'scan-barcode', run: () => { location.hash = '#/pdv'; } });
  if (moduleActive('projects') && can('projects.manage')) L.push({ k: 'project', t: 'Novo projeto', ic: 'folder-kanban', run: async () => (await import('./pages/projetos.js')).openProjectForm(API, null, () => { location.hash = '#/projetos'; }) });
  if (moduleActive('people') && can('people.manage')) L.push({ k: 'employee', t: 'Cadastrar colaborador', ic: 'id-card', run: async () => (await import('./pages/pessoas.js')).openEmployee(API, null, () => { location.hash = '#/pessoas'; }) });
  if (moduleActive('inbox') && can('inbox.reply')) L.push({ k: 'ibx', t: 'Registrar atendimento', ic: 'inbox', run: () => { location.hash = '#/atendimento?novo=1'; } });
  if (moduleActive('accounting') && can('accounting.manage')) L.push({ k: 'acc', t: 'Enviar documento ao contador', ic: 'calculator', run: () => { location.hash = '#/contabil?aba=arquivos'; } });
  if (moduleActive('legal') && can('legal.manage')) L.push({ k: 'lgl', t: 'Nova solicitação jurídica', ic: 'scale', run: () => { location.hash = '#/juridico?novo=1'; } });
  if (moduleActive('documents') && can('documents.manage')) L.push({ k: 'doc', t: 'Novo documento', ic: 'file-text', run: () => { location.hash = '#/documentos?novo=1'; } });
  if (moduleActive('barber') && can('barber.operate')) L.push({ k: 'brb', t: 'Novo atendimento na barbearia', ic: 'scissors', run: () => { location.hash = '#/barbearia?novo=1'; } });
  if (moduleActive('pet') && can('pet.manage')) L.push({ k: 'pet', t: 'Novo atendimento pet', ic: 'paw-print', run: () => { location.hash = '#/pet?novo=1'; } });
  if (moduleActive('restaurant') && can('restaurant.order')) L.push({ k: 'rst', t: 'Nova comanda', ic: 'utensils', run: () => { location.hash = '#/restaurante?nova=1'; } });
  if (moduleActive('operations') && can('operations.manage')) L.push({ k: 'os', t: 'Nova ordem de serviço', ic: 'wrench', run: async () => (await import('./pages/os.js')).openNewOrder(API) });
  if (moduleActive('commerce') && can('commerce.manage')) L.push({ k: 'cmo', t: 'Lançar pedido online', ic: 'shopping-bag', run: () => { location.hash = '#/vendas-online?novo=1'; } });
  if (moduleActive('stock') && can('stock.manage')) L.push({ k: 'product', t: 'Cadastrar produto', ic: 'package', run: async () => (await import('./pages/estoque.js')).openProductForm(API) });
  if (moduleActive('crm') && can('crm.manage')) L.push({ k: 'deal', t: 'Nova negociação', ic: 'kanban', run: async () => (await import('./pages/crm.js')).openDealForm(API, {}) });
  if (moduleActive('schedule') && can('schedule.manage')) L.push({ k: 'appt', t: 'Novo agendamento', ic: 'calendar', run: async () => (await import('./pages/agenda.js')).openApptForm(API, {}) });
  if (moduleActive('finance') && can('finance.manage')) {
    L.push({ k: 'expense', t: 'Lançar despesa', ic: 'arrow-up-right', run: async () => (await import('./pages/financeiro.js')).openEntryForm(API, { kind: 'expense' }) });
    L.push({ k: 'income', t: 'Lançar receita', ic: 'arrow-down-right', run: async () => (await import('./pages/financeiro.js')).openEntryForm(API, { kind: 'income' }) });
  }
  if (moduleActive('dashboard') && can('dashboard.view')) L.push({ k: 'kpi', t: 'Consultar indicadores', ic: 'bar-chart', run: () => navigate('inicio') });
  return L;
}
function openQuick(anchor, up) {
  const L = quickActions();
  popover(anchor, `<div class="pop-h pop-hx">Ações rápidas<button class="icon-btn" type="button" data-px aria-label="Fechar ações rápidas" title="Fechar">${icon('x')}</button></div>${L.map(a => `<button class="pop-item" data-qa="${a.k}">${icon(a.ic)}${esc(a.t)}</button>`).join('')}
    <div class="pop-sep"></div><a class="pop-item" href="#/modulos">${icon('grid')}<span class="grow">Mais ações chegam com novos módulos<small>Vendas, despesas, agendamentos, propostas e produtos</small></span></a>`, { align: up ? 'left' : 'right', onMount: p => {
    p.addEventListener('click', e => { if (e.target.closest('[data-px]')) { closePop(); anchor.focus(); return; } const b = e.target.closest('[data-qa]'); if (b) { closePop(); L.find(a => a.k === b.dataset.qa).run(); } else if (e.target.closest('a')) closePop(); });
  } });
}

/* ---------- busca universal (Ctrl/⌘ + K) ---------- */
// Palavras que as pessoas usam para procurar cada tela (sem acento). Ex.: "plano" acha Plano e pagamentos e Módulos.
const SEARCH_KW = {
  inicio: 'home painel dashboard indicadores resumo graficos', 'meu-dia': 'hoje dia lembretes pendencias do dia',
  clientes: 'cliente contatos cadastro fregues paciente aluno tutor', tarefas: 'afazeres to do pendencias checklist',
  agenda: 'agendamento agendar horario marcar consulta reserva calendario', crm: 'vendas funil negociacao negocios leads oportunidades pipeline comercial',
  pdv: 'caixa vender venda balcao ponto de venda cupom frente de caixa', projetos: 'projeto cronograma entregas',
  pessoas: 'funcionarios colaboradores rh recursos humanos ferias ponto folha cargos organograma', equipe: 'comissao profissionais ganhos repasse',
  'meu-trabalho': 'comissao ganhos meus atendimentos', barbearia: 'barbeiro corte fila cadeira', estetica: 'beleza procedimentos salao',
  personal: 'treino academia aluno fitness', pet: 'animal banho tosa veterinario', restaurante: 'comanda mesa cardapio cozinha delivery',
  saude: 'clinica consulta paciente prontuario medico psicologo dentista', marketing: 'posts publicacoes redes sociais instagram campanhas',
  os: 'ordem de servico oficina conserto orcamento manutencao', 'vendas-online': 'loja online ecommerce pedidos',
  estoque: 'produtos mercadorias inventario compras fornecedores sku codigo de barras', financeiro: 'dinheiro contas caixa banco despesas receitas boletos lancamentos',
  'fin-caixas': 'banco conta bancaria saldo carteira', 'fin-pagar': 'despesa boleto fornecedor pagamento conta a pagar', 'fin-receber': 'receita cobranca recebimento conta a receber',
  'fin-fluxo': 'fluxo de caixa entradas saidas previsao', 'fin-dre': 'resultado lucro prejuizo demonstrativo', 'fin-contas': 'categorias plano de contas centro de custo',
  atendimento: 'whatsapp instagram direct mensagens conversas inbox chat', automacoes: 'automatico regras gatilhos',
  documentos: 'contratos propostas recibos orcamentos arquivos assinatura', ia: 'inteligencia artificial assistente perguntar',
  modulos: 'monte seu app ligar desligar ativar funcionalidades recursos apps planos', profissoes: 'profissao segmento ramo perfil modelo',
  universo: 'beneficios servicos bout', ajuda: 'suporte duvidas tutorial como fazer faq contato', 'conheca-a-bout': 'sobre empresa bout',
  site: 'pagina site link bio', marca: 'white label logo personalizar', academia: 'cursos aulas videos treinamento',
  consultoria: 'consultor especialista', juridico: 'advogado contrato processo', contabil: 'contador impostos nota fiscal',
  live: 'ao vivo transmissao', admin: 'painel administracao',
};
const SEARCH_SETTINGS = [
  ['empresa', 'Dados da empresa', 'building', 'settings.company', 'cnpj endereco razao social nome da empresa'],
  ['aparencia', 'Aparência e identidade', 'palette', 'settings.appearance', 'cores tema logo modo escuro claro'],
  ['menu', 'Organizar menu', 'sliders', null, 'ordem favoritos menu lateral'],
  ['unidades', 'Unidades', 'map-pin', null, 'filiais lojas enderecos'],
  ['equipe', 'Equipe e convites', 'users', 'team.manage', 'convidar usuarios membros acesso funcionario'],
  ['funcoes', 'Funções e permissões', 'shield', 'roles.manage', 'permissoes cargos acesso'],
  ['integracoes', 'Integrações', 'link', null, 'conectar whatsapp instagram email api'],
  ['automacoes', 'Automações (configurar)', 'workflow', 'automations.view', 'regras automatico'],
  ['seguranca', 'Senha e segurança', 'lock', null, 'senha trocar senha dois fatores 2fa autenticacao'],
  ['plano', 'Plano e pagamentos', 'wallet', 'billing.manage', 'plano assinatura pagamento mensalidade fatura cobranca upgrade trocar cartao'],
  ['auditoria', 'Registro de alterações', 'history', 'audit.view', 'historico log alteracoes quem mudou'],
];
function openCommand() {
  if ($('.cmdk')) return;
  closePop();
  const w = document.createElement('div');
  w.className = 'cmdk';
  w.innerHTML = `<div class="cmdk-box" role="dialog" aria-label="Buscar"><div class="cmdk-in">${icon('search')}<input placeholder="Buscar páginas, clientes, tarefas ou ações…" aria-label="Buscar" autocomplete="off"><kbd>Esc</kbd><button class="icon-btn cmdk-x" type="button" aria-label="Fechar busca" title="Fechar">${icon('x')}</button></div><div class="cmdk-list" role="listbox"></div></div>`;
  document.body.append(w);
  const input = $('input', w), list = $('.cmdk-list', w);
  const prev = document.activeElement;
  const close = () => { w.remove(); prev && prev.focus && prev.focus(); };
  const pages = ROUTES.filter(routeOk).map(r => ({ g: 'Páginas', t: r.hub ? `${label(routeBy(r.hub))} › ${label(r)}` : label(r), k: SEARCH_KW[r.path], ic: r.icon, run: () => navigate(r.path) }));
  // partes de dentro das páginas (abas do Financeiro) também aparecem na busca
  const fin = routeBy('financeiro');
  if (fin && routeOk(fin)) Object.entries(FIN_TITLE).filter(([k]) => k !== 'resumo').forEach(([k, t]) => pages.push({ g: 'Páginas', t: `${label(fin)} › ${t}`, k: SEARCH_KW['fin-' + k], ic: 'wallet', run: () => navigate('financeiro?aba=' + k) }));
  const settings = SEARCH_SETTINGS.filter(s => !s[3] || can(s[3])).map(([k, t, ic, , kw]) => ({ g: 'Configurações', t, k: kw, ic, run: () => navigate('configuracoes/' + k) }));
  const actions = quickActions().map(a => ({ g: 'Ações rápidas', t: a.t, ic: a.ic, run: a.run }));
  let items = [], sel = 0, timer, ctrl;
  const norm = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  // Cada palavra digitada precisa aparecer no nome ou nos sinônimos; plural vira singular ("planos" acha "plano")
  const stem = w => w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w;
  const score = (it, q, words) => { const t = norm(it.t), hay = t + ' ' + norm(it.k || ''); if (!words.every(w => hay.includes(w)) && !textMatch(hay, q)) return -1; return t.startsWith(q) ? 0 : t.includes(q) ? 1 : words.every(w => t.includes(w)) ? 2 : 3; };
  const draw = () => {
    let g = '';
    list.innerHTML = items.length ? items.map((it, i) => { const head = it.g !== g ? `<div class="cmdk-g">${esc(it.g)}</div>` : ''; g = it.g; return `${head}<button class="cmdk-i ${i === sel ? 'sel' : ''}" data-i="${i}" role="option" aria-selected="${i === sel}">${icon(it.ic)}<span>${esc(it.t)}</span>${it.sub ? `<small>${esc(it.sub)}</small>` : ''}</button>`; }).join('')
      : `<div class="empty">${icon('search')}<b>Nada encontrado</b></div>`;
    const s = $('.sel', list); s && s.scrollIntoView({ block: 'nearest' });
  };
  const update = () => {
    const q = norm(input.value.trim()), words = q.split(/\s+/).filter(Boolean).map(stem);
    const local = !q ? [...actions, ...pages, ...settings] : [...actions, ...pages, ...settings].map(it => [score(it, q, words), it]).filter(x => x[0] >= 0).sort((a, b) => a[0] - b[0]).map(x => x[1]);
    items = local; sel = 0; draw();
    clearTimeout(timer);
    if (q.length >= 2) timer = setTimeout(async () => {
      try {
        ctrl && ctrl.abort(); ctrl = new AbortController();
        const r = await get('/search?q=' + encodeURIComponent(input.value.trim()), { signal: ctrl.signal });
        items = [...local, ...r.customers.map(c => ({ g: 'Clientes', t: c.name, sub: c.email || '', ic: 'user', run: () => navigate('clientes?id=' + c.id) })),
          ...r.tasks.map(t => ({ g: 'Tarefas', t: t.title, sub: t.status === 'done' ? 'Concluída' : '', ic: 'check-square', run: () => navigate('tarefas?id=' + t.id) })),
          ...(r.more || []).map(m => ({ g: m.g, t: m.t, sub: m.sub || '', ic: m.ic, run: () => navigate(m.href) }))];
        draw();
      } catch (_) {}
    }, 180);
  };
  input.addEventListener('input', update);
  w.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(items.length - 1, sel + 1); draw(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, sel - 1); draw(); }
    if (e.key === 'Enter' && items[sel]) { e.preventDefault(); const it = items[sel]; close(); it.run(); }
  });
  w.addEventListener('click', e => { if (e.target === w || e.target.closest('.cmdk-x')) return close(); const b = e.target.closest('[data-i]'); if (b) { const it = items[+b.dataset.i]; close(); it.run(); } });
  update(); input.focus();
}

/* ---------- relatórios dentro de cada área ---------- */
// Botão "Relatórios" no topo da página da área (sem aba própria no menu). No Financeiro, os relatórios mudam
// conforme a aba aberta (contas a pagar, caixas e bancos...). Só aparece se a pessoa tem algum relatório da área.
const FIN_REPORTS = { resumo: ['fin_daily', 'fin_categories', 'fin_open', 'fin_units'], caixas: ['fin_daily', 'fin_accounts'], pagar: ['fin_payables', 'fin_open', 'fin_categories'],
  receber: ['fin_receivables', 'fin_open', 'fin_categories'], fluxo: ['fin_daily', 'fin_accounts', 'fin_open'], dre: ['fin_categories', 'fin_units'], contas: ['fin_accounts', 'fin_categories'] };
const FIN_TITLE = { resumo: 'Financeiro', caixas: 'Caixas e bancos', pagar: 'Contas a pagar', receber: 'Contas a receber', fluxo: 'Fluxo de caixa', dre: 'DRE', contas: 'Contas e categorias' };
const AREA_REPORTS = { agenda: ['sch_daily', 'sch_professionals', 'sch_units'], pdv: ['pdv_daily', 'pdv_sellers'], os: ['ops_responsible'], tarefas: ['tasks_people'], 'meu-dia': ['tasks_people'],
  crm: ['crm_owners', 'crm_sources'], marketing: ['mkt_campaigns'] };
let rptBoot = null, rptKeys = null, rptObs = null;
const reportKeys = () => { if (rptBoot !== S.boot) { rptBoot = S.boot; rptKeys = get('/reports/catalog').then(c => new Set(c.reports.map(r => r.key))).catch(() => new Set()); } return rptKeys; };
function areaKeys(path) {
  if (path === 'financeiro') { const b = $('#page .fin-tabs [data-tab].on'), t = (b && b.dataset.tab) || 'resumo'; return [FIN_REPORTS[t] || FIN_REPORTS.resumo, FIN_TITLE[t] || 'Financeiro']; }
  return [AREA_REPORTS[path], label(routeBy(path))];
}
async function areaReports(path, seq) {
  if (rptObs) { rptObs.disconnect(); rptObs = null; }
  if (path !== 'financeiro' && !AREA_REPORTS[path]) return;
  const ok = await reportKeys(); if (seq !== renderSeq) return;
  if (!(path === 'financeiro' ? Object.values(FIN_REPORTS).flat() : AREA_REPORTS[path]).some(k => ok.has(k))) return;
  const place = () => {
    const ph = $('#page .ph'); if (!ph || ph.querySelector('[data-rpt]')) return;
    let act = ph.querySelector(':scope > .actions'); if (!act) { act = document.createElement('div'); act.className = 'actions'; ph.append(act); }
    const b = document.createElement('button'); b.type = 'button'; b.className = 'btn secondary'; b.dataset.rpt = '1'; b.innerHTML = icon('bar-chart') + 'Relatórios';
    b.onclick = async () => { const [keys, title] = areaKeys(path); (await import('./reports-panel.js')).openReports({ keys: keys.filter(k => ok.has(k)), title, company: S.boot.company.name }); };
    act.prepend(b);
  };
  place(); rptObs = new MutationObserver(place); rptObs.observe($('#page'), { childList: true, subtree: true });
}

// Organizar menu (Configurações › Menu): ordem e favoritos de cada pessoa
const nav = { list: () => orderedNav().map(r => ({ path: r.path, title: label(r), icon: r.icon })), prefs: () => navPrefs(), pkg: () => S.boot.pkg, save: async np => { await saveNav(np); renderShell(); markActive(); } };
// Nome do módulo como aparece no menu (ex.: finance → "Financeiro"), respeitando o nome que a empresa escolheu
const menuName = k => { const r = ROUTES.find(x => x.module === k && !x.hub) || ROUTES.find(x => x.module === k); return r ? label(r) : null; };
export const API = { S, can, moduleActive, navigate, refresh, route, label, menuName, logout, api, get, post, put, nav, focus, area };
