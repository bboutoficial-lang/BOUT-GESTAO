// Dashboard personalizável: indicadores calculados a partir dos dados cadastrados.
import { get, put } from '../api.js';
import { $, esc, icon, fmtInt, fmtDate, empty, errorBox, skeleton, modal, toast, toastError, busy, localToday, PRIORITY, badge } from '../ui.js';
const brl = c => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

const FUT = (mod, name) => ({ locked: true, module: mod, moduleName: name });
const FIN = { module: 'finance', moduleName: 'BOUT Finance', fperm: 'finance.view' };
const CRM = { module: 'crm', moduleName: 'BOUT CRM', fperm: 'crm.view' };
const CARDS = {
  customers_total: { t: 'Clientes ativos', ic: 'users', perm: 'customers.view', size: 1 },
  customers_new: { t: 'Novos clientes', ic: 'trending-up', perm: 'customers.view', size: 1 },
  tasks_open: { t: 'Tarefas abertas', ic: 'check-square', perm: 'tasks.view', size: 1 },
  tasks_overdue: { t: 'Tarefas atrasadas', ic: 'alert-triangle', perm: 'tasks.view', size: 1 },
  tasks_done: { t: 'Tarefas concluídas', ic: 'check', perm: 'tasks.view', size: 1 },
  customers_chart: { t: 'Novos clientes no período', ic: 'bar-chart', perm: 'customers.view', size: 2 },
  recommendations: { t: 'Recomendações', ic: 'sparkles', size: 2 },
  tasks_upcoming: { t: 'Próximos prazos', ic: 'clock', perm: 'tasks.view', size: 2 },
  tasks_priority: { t: 'Tarefas por prioridade', ic: 'layers', perm: 'tasks.view', size: 2 },
  revenue: { t: 'Faturamento', ic: 'dollar-sign', size: 1, ...FIN },
  net_profit: { t: 'Lucro líquido', ic: 'wallet', size: 1, ...FIN },
  margin: { t: 'Margem de lucro', ic: 'pie-chart', size: 1, ...FIN },
  cash_flow: { t: 'Fluxo de caixa', ic: 'activity', size: 2, ...FIN },
  payables: { t: 'Contas a pagar', ic: 'arrow-up-right', size: 1, ...FIN },
  receivables: { t: 'Contas a receber', ic: 'arrow-down-right', size: 1, ...FIN },
  sales: { t: 'Vendas (CRM)', ic: 'shopping-bag', size: 1, ...CRM },
  conversion: { t: 'Taxa de conversão', ic: 'target', size: 1, ...CRM },
  goals: { t: 'Meta de vendas do mês', ic: 'target', size: 2, ...CRM },
  followups: { t: 'Follow-ups', ic: 'bell', size: 2, ...CRM },
  appointments: { t: 'Próximos agendamentos', ic: 'calendar', size: 2, module: 'schedule', moduleName: 'BOUT Schedule', fperm: 'schedule.view' },
  projects: { t: 'Projetos', ic: 'folder-kanban', size: 2, module: 'projects', moduleName: 'BOUT Projects', fperm: 'projects.view' },
  people: { t: 'Equipe', ic: 'id-card', size: 1, module: 'people', moduleName: 'BOUT People', fperm: 'people.view' },
  barber: { t: 'Barbearia hoje', ic: 'scissors', size: 1, module: 'barber', moduleName: 'BOUT Barber', fperm: 'barber.view' },
  pet: { t: 'Pet hoje', ic: 'paw-print', size: 1, module: 'pet', moduleName: 'BOUT Pet', fperm: 'pet.view' },
  restaurant: { t: 'Restaurante hoje', ic: 'utensils', size: 1, module: 'restaurant', moduleName: 'BOUT Restaurant', fperm: 'restaurant.view' },
  health: { t: 'Clínica', ic: 'heart-pulse', size: 1, module: 'health', moduleName: 'BOUT Health', fperm: 'health.view' },
  marketing: { t: 'Marketing', ic: 'megaphone', size: 1, module: 'marketing', moduleName: 'BOUT Marketing', fperm: 'marketing.view' },
  documents: { t: 'Documentos', ic: 'file-text', size: 2, module: 'documents', moduleName: 'BOUT Documents', fperm: 'documents.view' },
  commerce: { t: 'Vendas online', ic: 'shopping-bag', size: 1, module: 'commerce', moduleName: 'BOUT Commerce', fperm: 'commerce.view' },
  live: { t: 'Lives BOUT', ic: 'radio', size: 1, module: 'live', moduleName: 'BOUT Live', fperm: 'live.view' },
  academy: { t: 'Cursos', ic: 'graduation-cap', size: 1, module: 'academy', moduleName: 'BOUT Academy', fperm: 'academy.view' },
  website: { t: 'Página da empresa', ic: 'globe', size: 1, module: 'website', moduleName: 'BOUT Website', fperm: 'website.view' },
  accounting: { t: 'Contabilidade', ic: 'calculator', size: 1, module: 'accounting', moduleName: 'BOUT Accounting', fperm: 'accounting.view' },
  legal: { t: 'Jurídico', ic: 'scale', size: 1, module: 'legal', moduleName: 'BOUT Legal', fperm: 'legal.view' },
  inbox: { t: 'Atendimento', ic: 'inbox', size: 1, module: 'inbox', moduleName: 'BOUT Inbox', fperm: 'inbox.view' },
  consulting: { t: 'Prioridades da consultoria', ic: 'target', size: 2, module: 'consulting', moduleName: 'BOUT Consulting', fperm: 'consulting.view' },
  service_orders: { t: 'Ordens de serviço', ic: 'wrench', size: 2, module: 'operations', moduleName: 'BOUT Operations', fperm: 'operations.view' },
  stock_low: { t: 'Estoque abaixo do mínimo', ic: 'package', size: 2, module: 'stock', moduleName: 'BOUT Stock', fperm: 'stock.view' },
  kpis: { t: 'Indicadores de desempenho', ic: 'bar-chart', size: 2, ...FUT('reports', 'BOUT Reports') },
};
const DEFAULT = ['customers_total', 'customers_new', 'tasks_open', 'tasks_overdue', 'customers_chart', 'recommendations', 'tasks_upcoming', 'tasks_priority'];
const PRESETS = [['7d', '7 dias'], ['30d', '30 dias'], ['90d', '90 dias'], ['month', 'Este mês'], ['last_month', 'Mês passado'], ['year', 'Este ano'], ['custom', 'Personalizado']];

function rangeOf(preset, custom) {
  const t = localToday(), d = new Date(t + 'T12:00:00'), iso = x => x.toISOString().slice(0, 10);
  const minus = n => { const x = new Date(d); x.setDate(x.getDate() - n + 1); return iso(x); };
  if (preset === '7d') return [minus(7), t];
  if (preset === '90d') return [minus(90), t];
  if (preset === 'month') return [t.slice(0, 8) + '01', t];
  if (preset === 'last_month') { const a = new Date(d.getFullYear(), d.getMonth() - 1, 1, 12), b = new Date(d.getFullYear(), d.getMonth(), 0, 12); return [iso(a), iso(b)]; }
  if (preset === 'year') return [t.slice(0, 4) + '-01-01', t];
  if (preset === 'custom' && custom) return custom;
  return [minus(30), t];
}

export default async function render({ root, app }) {
  const { S, can, moduleActive } = app;
  const pref = Object.assign({ cards: null, preset: '30d' }, S.boot.prefs.dashboard || {});
  let custom = null, data = null, editing = false;
  // Cards de módulo: bloqueados (sem valor estimado) até o módulo estar ativo e a pessoa ter permissão
  for (const c of Object.values(CARDS)) if (c.fperm) c.locked = !(moduleActive(c.module) && can(c.fperm));
  const visible = id => { const c = CARDS[id]; return c && (!c.perm || can(c.perm)); };
  const finOn = moduleActive('finance') && can('finance.view');
  const schOn = moduleActive('schedule') && can('schedule.view');
  const crmOn = moduleActive('crm') && can('crm.view'), stkOn = moduleActive('stock') && can('stock.view');
  const defaults = [...(schOn ? ['appointments'] : []), ...(crmOn ? ['sales', 'conversion', 'followups'] : []), ...(finOn ? ['revenue', 'net_profit', 'payables', 'receivables', 'cash_flow'] : []), ...(stkOn ? ['stock_low'] : []), ...(moduleActive('commerce') && can('commerce.view') ? ['commerce'] : []), ...(moduleActive('operations') && can('operations.view') ? ['service_orders'] : []), ...(moduleActive('projects') && can('projects.view') ? ['projects'] : []), ...(moduleActive('people') && can('people.view') ? ['people'] : []), ...(moduleActive('barber') && can('barber.view') ? ['barber'] : []), ...(moduleActive('pet') && can('pet.view') ? ['pet'] : []), ...(moduleActive('restaurant') && can('restaurant.view') ? ['restaurant'] : []), ...(moduleActive('health') && can('health.view') ? ['health'] : []), ...(moduleActive('marketing') && can('marketing.view') ? ['marketing'] : []), ...(moduleActive('documents') && can('documents.view') ? ['documents'] : []), ...(moduleActive('consulting') && can('consulting.view') ? ['consulting'] : []), ...(moduleActive('inbox') && can('inbox.view') ? ['inbox'] : []), ...(moduleActive('legal') && can('legal.view') ? ['legal'] : []), ...(moduleActive('accounting') && can('accounting.view') ? ['accounting'] : []), ...(moduleActive('website') && can('website.view') ? ['website'] : []), ...DEFAULT];
  // As prioridades da consultoria ficam sempre no topo do Início (não dá para tirar: é o que o consultor pediu para seguir)
  const cnsOn = moduleActive('consulting') && can('consulting.view');
  const cards = () => { const l = (pref.cards && pref.cards.length ? pref.cards : defaults).filter(id => visible(id) && id !== 'consulting'); return cnsOn ? ['consulting', ...l] : l; };
  const save = async () => { try { S.boot.prefs.dashboard = await put('/preferences/dashboard', { cards: pref.cards || [], preset: pref.preset }); } catch (e) { toastError(e); } };
  const hour = new Date().getHours();
  const hello = hour < 12 ? 'Bom dia' : hour < 18 ? 'Boa tarde' : 'Boa noite';

  root.innerHTML = `<div class="ph"><div><p class="greet">${new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })}</p><h2>${hello}, ${esc(S.boot.user.name.split(' ')[0])}</h2></div>
    <div class="actions"><div class="seg" id="per" role="group" aria-label="Período">${PRESETS.map(([k, t]) => `<button data-p="${k}" class="${pref.preset === k ? 'on' : ''}">${t}</button>`).join('')}</div>
    <button class="btn secondary" id="edit">${icon('sliders')}Personalizar</button></div></div>
    <div id="cust" class="toolbar" ${pref.preset === 'custom' ? '' : 'hidden'}><label class="field"><span>De</span><input type="date" class="input" id="dFrom"></label><label class="field"><span>Até</span><input type="date" class="input" id="dTo"></label></div>
    <div id="editBar" class="callout accent" hidden style="margin-bottom:14px">${icon('sliders')}<span class="grow">Use as setas para reorganizar e o × para remover. Suas escolhas valem só para você.</span><button class="btn secondary sm" id="add">${icon('plus')}Adicionar card</button><button class="btn primary sm" id="doneEdit">Concluir</button></div>
    <div id="dash">${skeleton(4)}</div>`;

  const cmp = (a, b, f = fmtInt) => {
    if (!b && !a) return '<span>sem variação</span>';
    if (!b) return `<span class="up">${icon('arrow-up-right')}novo</span><span>vs período anterior</span>`;
    const p = Math.round(((a - b) / b) * 100);
    return `<span class="${p >= 0 ? 'up' : 'dn'}">${icon(p >= 0 ? 'arrow-up-right' : 'arrow-down-right')}${Math.abs(p)}%</span><span>vs período anterior (${f(b)})</span>`;
  };
  const kpi = (c, v, d) => `<div class="l">${icon(c.ic)}${esc(c.t)}</div><div class="v">${v}</div><div class="d">${d}</div>`;

  function body(id) {
    const c = CARDS[id], D = data.data, P = data.period;
    if (c.locked) {
      const m = S.boot.modules.find(x => x.key === c.module);
      return `<div class="l">${icon(c.ic)}${esc(c.t)}</div><div class="empty" style="padding:18px 4px">${icon('lock')}<p>Calculado pelo <b>${esc(c.moduleName)}</b>, ${m && m.status === 'planned' ? 'em desenvolvimento' : m && m.active ? 'sem permissão para o seu usuário' : 'que não está ativo'}. Nenhum valor é estimado.</p></div>`;
    }
    const tl = D.tasks && D.tasks.scope === 'mine' ? ' (suas)' : '';
    switch (id) {
      case 'customers_total': return kpi(c, fmtInt(D.customers.total), '<span>cadastrados e não arquivados</span>');
      case 'customers_new': return kpi(c, fmtInt(D.customers.newInPeriod), cmp(D.customers.newInPeriod, D.customers.newPrev));
      case 'tasks_open': return kpi({ ...c, t: c.t + tl }, fmtInt(D.tasks.open), '<span>abertas ou em andamento</span>');
      case 'tasks_overdue': return kpi({ ...c, t: c.t + tl }, `<span class="${D.tasks.overdue ? 'dn' : ''}">${fmtInt(D.tasks.overdue)}</span>`, D.tasks.overdue ? '<a href="#/tarefas?filtro=overdue" style="color:var(--primary-text)">ver atrasadas</a>' : '<span>nenhuma em atraso</span>');
      case 'tasks_done': return kpi({ ...c, t: c.t + tl }, fmtInt(D.tasks.doneInPeriod), cmp(D.tasks.doneInPeriod, D.tasks.donePrev));
      case 'customers_chart': {
        const s = D.customers.series, mx = Math.max(1, ...s.map(x => x.v)), step = Math.max(1, Math.ceil(s.length / 6));
        const total = s.reduce((a, x) => a + x.v, 0);
        return `<div class="card-h">${icon(c.ic)}<h3>${esc(c.t)}</h3><span class="hint">por ${D.customers.bucket === 'day' ? 'dia' : 'semana'}</span></div>
          ${total ? `<div class="bars" role="img" aria-label="Novos clientes por ${D.customers.bucket === 'day' ? 'dia' : 'semana'}: ${total} no total">${s.map((x, i) => `<div title="${fmtDate(x.d)}: ${x.v}"><i class="${x.v ? '' : 'zero'}" style="height:${(x.v / mx) * 100}%"></i><small>${i % step === 0 ? fmtDate(x.d) : '&nbsp;'}</small></div>`).join('')}</div>`
            : empty('bar-chart', 'Sem novos clientes neste período', `Entre ${fmtDate(P.from)} e ${fmtDate(P.to)}.`)}`;
      }
      case 'recommendations': return `<div class="card-h">${icon(c.ic)}<h3>${esc(c.t)}</h3><span class="hint">por regras, sem IA</span></div>
        ${D.recommendations.length ? D.recommendations.map(r => `<a class="rec ${r.tone}" href="${esc(r.link)}">${icon(r.tone === 'warning' ? 'alert-triangle' : r.tone === 'success' ? 'check' : 'info')}<span><b>${esc(r.title)}</b><span>${esc(r.body)}</span></span></a>`).join('')
          : empty('check', 'Tudo em ordem', 'Nenhuma recomendação para os dados atuais.')}`;
      case 'tasks_upcoming': return `<div class="card-h">${icon(c.ic)}<h3>${esc(c.t)}${tl}</h3><a class="hint" href="#/tarefas">ver todas</a></div>
        ${D.tasks.upcoming.length ? `<div class="list">${D.tasks.upcoming.map(t => `<a href="#/tarefas?id=${t.id}"><span class="t1">${esc(t.title)}</span>${t.priority === 'urgent' || t.priority === 'high' ? badge(PRIORITY[t.priority][0], PRIORITY[t.priority][1]) : ''}<span class="hint">${fmtDate(t.due_date)}</span></a>`).join('')}</div>`
          : empty('clock', 'Nenhum prazo pela frente', 'Tarefas com prazo aparecem aqui.')}`;
      case 'revenue': return kpi(c, `<span class="num">${brl(D.finance.revenue_cents)}</span>`, cmp(D.finance.revenue_cents, D.finance.revenue_prev_cents, brl));
      case 'net_profit': return kpi(c, `<span class="num ${D.finance.profit_cents < 0 ? 'dn' : ''}">${brl(D.finance.profit_cents)}</span>`, `<span>recebido menos pago no período</span>`);
      case 'margin': return kpi(c, D.finance.margin_pct === null ? '—' : `<span class="num">${D.finance.margin_pct.toLocaleString('pt-BR')}%</span>`, `<span>${D.finance.margin_pct === null ? 'sem receitas no período' : 'lucro sobre o recebido'}</span>`);
      case 'payables': return kpi(c, `<span class="num">${brl(D.finance.payables_cents)}</span>`, D.finance.payables_overdue_count ? `<a class="dn" href="#/financeiro?aba=lancamentos&tipo=expense&status=overdue">${D.finance.payables_overdue_count} vencida${D.finance.payables_overdue_count > 1 ? 's' : ''} (${brl(D.finance.payables_overdue_cents)})</a>` : `<span>${D.finance.payables_count} em aberto, nenhuma vencida</span>`);
      case 'receivables': return kpi(c, `<span class="num">${brl(D.finance.receivables_cents)}</span>`, D.finance.receivables_overdue_count ? `<a class="dn" href="#/financeiro?aba=lancamentos&tipo=income&status=overdue">${D.finance.receivables_overdue_count} em atraso (${brl(D.finance.receivables_overdue_cents)})</a>` : `<span>${D.finance.receivables_count} em aberto, nenhum atrasado</span>`);
      case 'cash_flow': {
        const s = D.finance.cashflow, mx = Math.max(1, ...s.map(x => Math.max(x.in, x.out))), step = Math.max(1, Math.ceil(s.length / 6));
        const lb = k => (k.length === 7 ? new Date(k + '-15T12:00:00').toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '') : fmtDate(k));
        return `<div class="card-h">${icon(c.ic)}<h3>${esc(c.t)}</h3><a class="hint" href="#/financeiro?aba=fluxo">detalhes</a></div>
          ${s.some(x => x.in || x.out) ? `<div class="cf-chart sm" role="img" aria-label="Entradas e saídas realizadas no período">${s.map((x, i) => `<div title="${lb(x.k)} · entradas ${brl(x.in)} · saídas ${brl(x.out)}"><span class="pair"><span class="col in"><i style="height:${(x.in / mx) * 100}%"></i></span><span class="col out"><i style="height:${(x.out / mx) * 100}%"></i></span></span><small>${i % step === 0 ? lb(x.k) : '&nbsp;'}</small></div>`).join('')}</div>`
            : empty('activity', 'Sem entradas ou saídas no período', `Entre ${fmtDate(P.from)} e ${fmtDate(P.to)}.`)}`;
      }
      case 'projects': {
        const K = D.projects;
        return `<div class="card-h">${icon(c.ic)}<h3>${esc(c.t)}</h3>${K.late_tasks ? `<span class="badge destructive">${K.late_tasks} atrasada${K.late_tasks > 1 ? 's' : ''}</span>` : ''}<a class="hint" href="#/projetos">ver todos</a></div>
          ${K.projects.length ? `<div class="list">${K.projects.map(p => `<a href="#/projetos?id=${p.id}"><span class="t1">${esc(p.name)}</span><span class="hint ${p.late ? 'dn' : ''}">${p.due_date ? fmtDate(p.due_date) : ''}</span><b class="num">${p.pct}%</b></a>`).join('')}</div>` : empty('folder-kanban', 'Nenhum projeto em andamento', 'Crie projetos e acompanhe o progresso aqui.')}`;
      }
      case 'people': {
        const K = D.people, n = Object.entries(K.employees).filter(([k]) => k !== 'terminated').reduce((a, [, v]) => a + v, 0);
        return kpi(c, `<span class="num">${n}</span>`, `<span>${K.goals_done}/${K.goals_active} metas atingidas${K.trainings_expired ? ` · <span class="dn">${K.trainings_expired} treinamento(s) vencido(s)</span>` : ''}</span>`);
      }
      case 'pet': {
        const K = D.pet, T = K.today, n = Object.entries(T).filter(([k]) => !['canceled', 'no_show'].includes(k)).reduce((a, [, v]) => a + v, 0);
        return kpi(c, `<span class="num">${n}</span>`, `<span>${T.delivered || 0} entregue(s) · ${(T.ready || 0)} pronto(s)${K.doses_overdue ? ` · <span class="dn">${K.doses_overdue} dose(s) vencida(s)</span>` : ''}</span>`);
      }
      case 'barber': {
        const K = D.barber;
        return kpi(c, `<span class="num">${K.waiting}</span>`, `<span>aguardando · ${K.in_service} em atendimento · ${K.closed_today} atendido(s) hoje${K.revenue_today_cents ? ` · ${(K.revenue_today_cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}` : ''}${K.club_active ? ` · ${K.club_active} no clube` : ''}</span>`);
      }
      case 'restaurant': {
        const K = D.restaurant;
        return kpi(c, `<span class="num">${K.open}</span>`, `<span>comanda(s) aberta(s) · ${K.closed_today} fechada(s) hoje${K.revenue_today_cents ? ` · ${(K.revenue_today_cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}` : ''}${K.kitchen_pending ? ` · ${K.kitchen_pending} na cozinha` : ''}</span>`);
      }
      case 'health': {
        const K = D.health;
        return kpi(c, `<span class="num">${K.patients}</span>`, `<span>paciente(s)${K.to_register ? ` · <span class="dn">${K.to_register} sem registro</span>` : ''}${K.returns_late ? ` · <span class="dn">${K.returns_late} retorno(s) atrasado(s)</span>` : ''}${K.packages_ending ? ` · ${K.packages_ending} pacote(s) acabando` : ''}</span>`);
      }
      case 'marketing': {
        const K = D.marketing;
        return kpi(c, `<span class="num">${K.week}</span>`, `<span>publicação(ões) nos próximos 7 dias${K.review ? ` · ${K.review} em aprovação` : ''}${K.late ? ` · <span class="dn">${K.late} atrasada(s)</span>` : ''} · ${K.active_campaigns} campanha(s) ativa(s)</span>`);
      }
      case 'documents': {
        const K = D.documents, br = d => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
        return `<div class="card-h">${icon(c.ic)}<h3>${esc(c.t)}</h3>${K.late ? `<span class="badge destructive">${K.late} vencido${K.late > 1 ? 's' : ''}</span>` : ''}<a class="hint" href="#/documentos">ver todos</a></div>
          <div class="chips" style="margin-bottom:8px"><span class="badge neutral">${K.drafts} rascunho${K.drafts === 1 ? '' : 's'}</span><span class="badge warning">${K.awaiting} aguardando assinatura</span></div>
          ${K.soon.length ? `<div class="list">${K.soon.map(d => `<a href="#/documentos?id=${d.id}"><span class="t1">nº ${d.number} · ${esc(d.title)}</span><span class="hint">${esc(d.kind_label)}</span><b class="num">${br(d.due_date)}</b></a>`).join('')}</div>` : empty('file-text', 'Nenhum prazo nos próximos 30 dias')}`;
      }
      case 'commerce': {
        const K = D.commerce, m = K.month;
        return kpi(c, `<span class="num">${brl(m.profit_cents)}</span>`, `<span>lucro no mês · ${m.orders} pedido(s)${m.margin_bp !== null ? ` · margem ${(m.margin_bp / 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%` : ''}${K.to_ship ? ` · <a href="#/vendas-online?aba=pedidos">${K.to_ship} para enviar</a>` : ''}${K.stock_pending ? ` · <span class="dn">${K.stock_pending} sem baixa no estoque</span>` : ''}</span>`);
      }
      case 'live': {
        const K = D.live, dt = x => `${x.slice(8, 10)}/${x.slice(5, 7)} às ${x.slice(11, 16)}`;
        if (K.live) return kpi(c, '<span class="badge destructive">AO VIVO</span>', `<span><a href="#/live?id=${K.live.id}">${esc(K.live.title)}</a></span>`);
        return kpi(c, K.next ? `<span class="num">${dt(K.next.starts_at)}</span>` : '<span>—</span>', `<span>${K.next ? esc(K.next.title) : 'nenhuma live agendada'} · <a href="#/live">gravações</a></span>`);
      }
      case 'academy': {
        const K = D.academy;
        return kpi(c, `<span class="num">${K.completed}</span>`, `<span>curso(s) concluído(s) de ${K.started} iniciado(s)${K.continue ? ` · <a href="#/academia">continuar ${esc(K.continue.title)}</a>` : ' · <a href="#/academia">ver cursos</a>'}</span>`);
      }
      case 'website': {
        const K = D.website;
        return kpi(c, `<span class="num">${K.leads_30d}</span>`, `<span>contato(s) em 30 dias${K.leads_new ? ` · <a href="#/site?aba=contatos">${K.leads_new} novo(s)</a>` : ''} · ${K.published ? (K.changed ? '<span class="dn">alterações não publicadas</span>' : 'página no ar') : '<a href="#/site">página fora do ar</a>'}</span>`);
      }
      case 'accounting': {
        const K = D.accounting;
        if (!K.linked) return kpi(c, '<span>—</span>', `<span>${K.proposals ? '<a href="#/contabil">proposta de contador para decidir</a>' : '<a href="#/contabil">conecte ou contrate um contador</a>'}</span>`);
        return kpi(c, `<span class="num">${K.guides_pending}</span>`, `<span>guia(s) para pagar${K.guides_overdue ? ` · <span class="dn">${K.guides_overdue} vencida(s)</span>` : ''}${K.next ? ` · próxima obrigação ${K.next.due_date.slice(8, 10)}/${K.next.due_date.slice(5, 7)}` : ''}${K.unread ? ` · ${K.unread} mensagem(ns)` : ''}${K.tickets_open ? ` · ${K.tickets_open} solicitação(ões) aberta(s)` : ''}</span>`);
      }
      case 'legal': {
        const K = D.legal, n = K.next, dt = x => x.length > 10 ? `${x.slice(8, 10)}/${x.slice(5, 7)} às ${x.slice(11, 16)}` : `${x.slice(8, 10)}/${x.slice(5, 7)}`;
        return kpi(c, `<span class="num">${K.open}</span>`, `<span>solicitaç${K.open === 1 ? 'ão aberta' : 'ões abertas'}${K.proposals ? ` · <a href="#/juridico">${K.proposals} proposta(s) para decidir</a>` : ''}${K.unread ? ` · ${K.unread} mensagem(ns) nova(s)` : ''}${n ? ` · ${n.kind === 'deadline' ? 'prazo' : 'reunião'} ${dt(n.due_at)}` : ''}${K.deadlines_soon ? ` · <span class="dn">${K.deadlines_soon} prazo(s) em 3 dias</span>` : ''}</span>`);
      }
      case 'inbox': {
        const K = D.inbox;
        return kpi(c, `<span class="num">${K.open + K.pending}</span>`, `<span>${K.open} aguardando resposta · ${K.pending} aguardando cliente${K.unassigned ? ` · <span class="dn">${K.unassigned} sem responsável</span>` : ''}${K.mine ? ` · <a href="#/atendimento?quem=mine">${K.mine} com você</a>` : ''}</span>`);
      }
      case 'consulting': {
        // A consultoria é conduzida pela BOUT; aqui a empresa vê o que o consultor priorizou e marca o andamento.
        const K = D.consulting, n = K.next, dt = x => `${x.slice(8, 10)}/${x.slice(5, 7)} às ${x.slice(11, 16)}`, t = localToday(), M = can('consulting.manage');
        return `<div class="card-h">${icon(c.ic)}<h3>${esc(c.t)}</h3>${K.actions_late ? `<span class="badge destructive">${K.actions_late} atrasada${K.actions_late > 1 ? 's' : ''}</span>` : ''}${K.done_week ? `<span class="hint" style="margin-left:auto">${K.done_week} concluída${K.done_week > 1 ? 's' : ''} na semana</span>` : ''}</div>
          ${K.priorities.length ? `<div class="list">${K.priorities.map(a => `<div><span class="t1">${esc(a.title)}${a.how ? `<span class="hint"> · ${esc(a.how.length > 90 ? a.how.slice(0, 90) + '…' : a.how)}</span>` : ''}</span>${a.due_date ? `<span class="hint ${a.late ? 'dn' : ''}">${a.due_date === t ? 'hoje' : fmtDate(a.due_date)}</span>` : ''}${M ? `<span class="seg" role="group" aria-label="Andamento">${a.status === 'todo' ? `<button data-cact="${a.id}|doing">Começar</button>` : badge('Fazendo', 'accent')}<button data-cact="${a.id}|done">${icon('check')}Feito</button></span>` : badge(a.status_label, a.status === 'doing' ? 'accent' : 'neutral')}</div>`).join('')}</div>`
            : empty('check', 'Nenhuma prioridade em aberto', 'As próximas prioridades definidas pelo consultor BOUT aparecem aqui.')}
          ${n ? `<p class="hint" style="margin-top:8px">${icon('calendar')} Próxima reunião com o consultor: ${dt(n.starts_at)} (${esc(n.mode_label.toLowerCase())})${n.meeting_url ? ` · <a href="${esc(n.meeting_url)}" target="_blank" rel="noopener">entrar</a>` : ''}</p>` : ''}`;
      }
      case 'service_orders': {
        const K = D.operations;
        return `<div class="card-h">${icon(c.ic)}<h3>${esc(c.t)}</h3>${K.late ? `<span class="badge destructive">${K.late} atrasada${K.late > 1 ? 's' : ''}</span>` : ''}<a class="hint" href="#/os">ver todas</a></div>
          <div class="chips" style="margin-bottom:8px"><span class="badge neutral">${K.quote} orçamento${K.quote === 1 ? '' : 's'}</span><span class="badge warning">${K.awaiting} aguardando</span><span class="badge accent">${K.approved + K.in_progress} em execução</span><span class="badge success">${K.done} concluída${K.done === 1 ? '' : 's'}</span></div>
          ${K.next.length ? `<div class="list">${K.next.map(o => `<a href="#/os"><span class="t1">nº ${o.number} · ${esc(o.title)}</span><span class="hint">${esc(o.customer)}</span><b class="num ${o.late ? 'dn' : ''}">${o.due_date ? fmtDate(o.due_date) : '—'}</b></a>`).join('')}</div>` : empty('wrench', 'Nenhuma OS em execução', 'As OS aprovadas aparecem aqui com o prazo.')}`;
      }
      case 'stock_low': {
        const K = D.stock, f = q => (q / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
        return `<div class="card-h">${icon(c.ic)}<h3>${esc(c.t)}</h3>${K.low_count ? `<span class="badge warning">${K.low_count}</span>` : ''}<a class="hint" href="#/estoque?aba=relatorios">reposição</a></div>
          ${K.low.length ? `<div class="list">${K.low.map(p => `<a href="#/estoque?id=${p.id}"><span class="t1">${esc(p.name)}</span><span class="hint">mín. ${f(p.min_qty_m)}</span><b class="num dn">${f(p.available_m)} ${esc(p.unit)}</b></a>`).join('')}</div>` : empty('check', 'Tudo acima do mínimo')}
          <p class="hint" style="margin-top:8px">Valor em estoque: ${brl(K.stock_value_cents)}</p>`;
      }
      case 'sales': return kpi(c, `<span class="num">${brl(D.crm.won_cents)}</span>`, `<span>${D.crm.won_count} venda${D.crm.won_count === 1 ? '' : 's'} fechada${D.crm.won_count === 1 ? '' : 's'}${D.crm.scope === 'mine' ? ' (suas)' : ''}</span>`);
      case 'conversion': return kpi(c, D.crm.conversion_pct === null ? '—' : `<span class="num">${D.crm.conversion_pct.toLocaleString('pt-BR')}%</span>`, `<span>${D.crm.won_count} ganhas × ${D.crm.lost_count} perdidas</span>`);
      case 'goals': {
        const g = D.crm.goal, p = g.target_cents ? Math.min(100, Math.round((g.won_cents / g.target_cents) * 100)) : 0;
        return `<div class="card-h">${icon(c.ic)}<h3>${esc(c.t)}</h3><a class="hint" href="#/crm?aba=relatorios">relatórios</a></div>
          ${g.target_cents ? `<div class="v num" style="font-size:26px;font-weight:650">${p}%</div><div class="prio" style="margin-top:8px"><div style="grid-template-columns:1fr"><span class="bar"><i style="width:${p}%;background:var(--success)"></i></span></div></div><p class="hint" style="margin-top:6px">${brl(g.won_cents)} de ${brl(g.target_cents)}</p>`
            : empty('target', 'Sem meta definida para o mês', 'Defina em CRM › Configurar.')}`;
      }
      case 'followups': {
        const F = D.crm, t = localToday();
        return `<div class="card-h">${icon(c.ic)}<h3>${esc(c.t)}</h3>${F.followups_overdue ? `<span class="badge destructive">${F.followups_overdue} vencido${F.followups_overdue > 1 ? 's' : ''}</span>` : ''}<a class="hint" href="#/crm?aba=followups">ver todos</a></div>
          ${F.followups_next.length ? `<div class="list">${F.followups_next.map(f => `<a href="#/crm?id=${f.id}"><span class="t1">${esc(f.title)}<span class="hint"> · ${esc(f.contact || '')}</span></span><span class="hint ${f.due_date < t ? 'dn' : ''}">${f.due_date === t ? 'hoje' : fmtDate(f.due_date)}</span></a>`).join('')}</div>` : empty('bell', 'Nenhum follow-up pendente')}`;
      }
      case 'appointments': {
        const A = D.schedule, ST = { scheduled: ['Agendado', 'neutral'], confirmed: ['Confirmado', 'success'] };
        return `<div class="card-h">${icon(c.ic)}<h3>${esc(c.t)}${A.scope === 'mine' ? ' (seus)' : ''}</h3><a class="hint" href="#/agenda">abrir agenda</a></div>
          ${A.next.length ? `<div class="list">${A.next.map(a => `<a href="#/agenda?id=${a.id}"><b class="num">${fmtDate(a.starts_at.slice(0, 10))} ${a.starts_at.slice(11)}</b><span class="t1">${esc(a.customer || a.title)}<span class="hint"> · ${esc(A.scope === 'mine' ? a.title : a.resource)}</span></span>${badge(...ST[a.status])}</a>`).join('')}</div>`
            : empty('calendar', 'Nenhum agendamento pela frente')}
          <p class="hint" style="margin-top:8px">No período: ${A.done} atendido${A.done === 1 ? '' : 's'} · ${A.no_show} falta${A.no_show === 1 ? '' : 's'} · ${A.canceled} cancelado${A.canceled === 1 ? '' : 's'}</p>`;
      }
      case 'tasks_priority': {
        const by = Object.fromEntries(D.tasks.byPriority.map(r => [r.priority, r.n])), mx = Math.max(1, ...Object.values(by));
        return `<div class="card-h">${icon(c.ic)}<h3>${esc(c.t)}${tl}</h3><span class="hint">abertas</span></div>
          ${D.tasks.open ? `<div class="prio">${['urgent', 'high', 'medium', 'low'].map(k => `<div><span>${PRIORITY[k][0]}</span><span class="bar"><i style="width:${((by[k] || 0) / mx) * 100}%"></i></span><b class="num">${by[k] || 0}</b></div>`).join('')}</div>`
            : empty('check-square', 'Nenhuma tarefa aberta')}`;
      }
    }
    return '';
  }

  function draw() {
    const list = cards();
    const box = $('#dash', root);
    if (!list.length) { box.innerHTML = empty('layout-dashboard', 'Seu dashboard está vazio', 'Adicione cards para acompanhar seus indicadores.', '<button class="btn primary" id="add2">Adicionar card</button>'); $('#add2', root).onclick = library; return; }
    box.className = 'dash' + (editing ? ' editing' : '');
    // Sem buracos na grade: com número ímpar de cards grandes, o último ocupa a largura toda; os cards pequenos que
    // sobram na última linha (fora de grupos de 4) se alargam para completar a linha.
    const small = list.filter(id => CARDS[id].size !== 2), big = list.filter(id => CARDS[id].size === 2), fit = {};
    if (big.length % 2) fit[big[big.length - 1]] = 'w4';
    const r = small.length % 4, tail = r ? small.slice(-r) : [];
    if (r === 1) fit[tail[0]] = 'fill4'; else if (r === 2) tail.forEach(id => { fit[id] = 'fill2'; }); else if (r === 3) fit[tail[2]] = 'fill2';
    box.innerHTML = list.map((id, i) => {
      const c = CARDS[id];
      return `<section class="card dcard ${c.size === 2 ? 'w2' : ''} ${fit[id] || ''} ${c.size === 1 && !c.locked ? 'kpi' : ''} ${c.locked ? 'locked kpi' : ''}" data-id="${id}">
        ${id === 'consulting' ? '' : `<div class="tools"><button class="icon-btn" data-mv="${i}|-1" aria-label="Mover para trás">${icon('chevron-left')}</button><button class="icon-btn" data-mv="${i}|1" aria-label="Mover para frente">${icon('chevron-right')}</button><button class="icon-btn" data-rm="${id}" aria-label="Remover card">${icon('x')}</button></div>`}
        ${body(id)}</section>`;
    }).join('');
  }

  async function load() {
    const [from, to] = rangeOf(pref.preset, custom);
    $('#dFrom', root).value = from; $('#dTo', root).value = to;
    try { data = await get(`/dashboard?from=${from}&to=${to}`); draw(); }
    catch (e) { $('#dash', root).innerHTML = errorBox(e); $('#dash [data-retry]', root).onclick = load; }
  }

  function library() {
    const cur = new Set(cards());
    const ids = Object.keys(CARDS).filter(id => visible(id) && id !== 'consulting');
    const m = modal({ title: 'Adicionar ou remover cards', size: 'lg',
      body: `<div class="lib">${ids.map(id => { const c = CARDS[id]; return `<label class="${c.locked ? 'dis' : ''}"><input type="checkbox" class="cb" value="${id}" ${cur.has(id) ? 'checked' : ''}>${icon(c.ic)}<span class="grow">${esc(c.t)}${c.locked ? `<small>Depende do ${esc(c.moduleName)}. Mostra estado vazio até o módulo estar ativo.</small>` : ''}</span></label>`; }).join('')}</div>`,
      actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" id="libOk">Aplicar</button>' });
    $('#libOk', m.el).onclick = () => {
      const chosen = [...m.el.querySelectorAll('input:checked')].map(i => i.value);
      pref.cards = [...cards().filter(id => chosen.includes(id)), ...chosen.filter(id => !cur.has(id))];
      m.close(); save(); draw();
    };
  }

  root.addEventListener('click', async e => {
    const ca = e.target.closest('[data-cact]');
    if (ca) {
      const [id, status] = ca.dataset.cact.split('|'); busy(ca, true);
      try { await put('/consulting/actions/' + id, { status }); toast(status === 'done' ? 'Prioridade concluída' : 'Prioridade em andamento', { tone: 'success' }); await load(); } catch (x) { toastError(x); busy(ca, false); }
      return;
    }
    const p = e.target.closest('[data-p]');
    if (p) { pref.preset = p.dataset.p; root.querySelectorAll('[data-p]').forEach(b => b.classList.toggle('on', b === p)); $('#cust', root).hidden = pref.preset !== 'custom'; if (pref.preset !== 'custom') custom = null; save(); load(); }
    const mv = e.target.closest('[data-mv]');
    if (mv) { const [i, d] = mv.dataset.mv.split('|').map(Number), L = cards(), j = i + d; if (j >= 0 && j < L.length) { [L[i], L[j]] = [L[j], L[i]]; pref.cards = L; save(); draw(); } }
    const rm = e.target.closest('[data-rm]');
    if (rm) { pref.cards = cards().filter(x => x !== rm.dataset.rm); save(); draw(); }
  });
  $('#edit', root).onclick = () => { editing = !editing; $('#editBar', root).hidden = !editing; draw(); };
  $('#doneEdit', root).onclick = () => { editing = false; $('#editBar', root).hidden = true; draw(); };
  $('#add', root).onclick = library;
  const onDate = () => { const a = $('#dFrom', root).value, b = $('#dTo', root).value; if (a && b) { custom = [a, b]; load(); } };
  $('#dFrom', root).onchange = onDate; $('#dTo', root).onchange = onDate;
  load();
}
