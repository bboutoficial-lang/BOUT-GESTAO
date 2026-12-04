'use strict';
// BOUT Reports: relatórios financeiros, comerciais, operacionais, de marketing, por unidade e por profissional,
// calculados na hora a partir dos módulos ativos (cada relatório exige o módulo e a permissão de origem).
// Comparação com o período anterior de mesmo tamanho, relatórios personalizados salvos e exportação PDF/Excel
// (feitas no navegador). Nenhum número é inventado: sem dados, o relatório vem vazio.
const D = require('./db');
const { fail, readJson, ipOf, V } = require('./http');
const { can, need } = require('./access');
const audit = require('./audit');

const TZ = -3 * 36e5;
const today = () => new Date(Date.now() + TZ).toISOString().slice(0, 10);
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const qs = req => new URL(req.url, 'http://x').searchParams;
const isDate = v => /^\d{4}-\d{2}-\d{2}$/.test(v || '') && !isNaN(Date.parse(v + 'T00:00:00Z'));
const LOG = (ctx, req, action, id, changes) => audit.log({ companyId: ctx.company.id, userId: ctx.user.id, action, entity: 'report', entityId: id, changes, ip: ipOf(req) });
const pct = (a, b) => (b ? Math.round(a / b * 1000) / 10 : null);
const NOUNIT = '(sem unidade)';
const br = d => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '');
// Lista de contas a pagar ou a receber com vencimento no período (para baixar o relatório do dia na própria aba)
function bills(cid, kind, f, t) {
  const late = today();
  return D.all(`SELECT e.id, e.due_date, e.description, e.amount_cents, e.paid_date, COALESCE(c.name,'Sem categoria') category FROM fin_entries e LEFT JOIN fin_categories c ON c.id=e.category_id
    WHERE e.company_id=? AND e.kind=? AND e.canceled_at IS NULL AND e.due_date BETWEEN ? AND ? ORDER BY e.due_date, e.description LIMIT 3000`, cid, kind, f, t)
    .map(e => ({ key: e.id, due: br(e.due_date), description: e.description, category: e.category, amount: e.amount_cents,
      status: e.paid_date ? `${kind === 'income' ? 'Recebida' : 'Paga'} em ${br(e.paid_date)}` : e.due_date < late ? 'Atrasada' : 'Em aberto' }));
}

const C = (k, label, type = 'text') => ({ k, label, type });
// Cada relatório: grupo, módulo, permissão, colunas (a primeira é a chave da linha) e função de cálculo
const REPORTS = [
  { key: 'fin_categories', group: 'Financeiro', name: 'Receitas e despesas por categoria', module: 'finance', perm: 'finance.view', note: 'Por competência, sem lançamentos cancelados.',
    cols: [C('category', 'Categoria'), C('kind', 'Tipo'), C('count', 'Lançamentos', 'int'), C('amount', 'Valor', 'money'), C('share', '% do tipo', 'pct')],
    run(cid, f, t) {
      const r = D.all(`SELECT COALESCE(c.name,'Sem categoria') category, e.kind, count(*) count, sum(e.amount_cents) amount FROM fin_entries e LEFT JOIN fin_categories c ON c.id=e.category_id
        WHERE e.company_id=? AND e.canceled_at IS NULL AND e.competence_date BETWEEN ? AND ? GROUP BY e.kind, e.category_id ORDER BY e.kind DESC, amount DESC`, cid, f, t);
      const tot = { income: 0, expense: 0 }; r.forEach(x => { tot[x.kind] += x.amount; });
      return r.map(x => ({ ...x, key: x.kind + ':' + x.category, share: pct(x.amount, tot[x.kind]), kind: x.kind === 'income' ? 'Receita' : 'Despesa' }));
    } },
  { key: 'fin_accounts', group: 'Financeiro', name: 'Entradas e saídas por conta', module: 'finance', perm: 'finance.view', note: 'Valores efetivamente pagos e recebidos no período (transferências não entram).',
    cols: [C('account', 'Conta'), C('income', 'Entradas', 'money'), C('expense', 'Saídas', 'money'), C('net', 'Resultado', 'money')],
    run(cid, f, t) {
      return D.all(`SELECT COALESCE(a.name,'(sem conta)') account, sum(CASE e.kind WHEN 'income' THEN e.amount_cents ELSE 0 END) income, sum(CASE e.kind WHEN 'expense' THEN e.amount_cents ELSE 0 END) expense
        FROM fin_entries e LEFT JOIN fin_accounts a ON a.id=e.account_id WHERE e.company_id=? AND e.canceled_at IS NULL AND e.paid_date BETWEEN ? AND ? GROUP BY e.account_id ORDER BY account`, cid, f, t)
        .map(x => ({ ...x, key: x.account, net: x.income - x.expense }));
    } },
  { key: 'fin_open', group: 'Financeiro', name: 'Contas a pagar e a receber por vencimento', module: 'finance', perm: 'finance.view', note: 'Em aberto com vencimento no período; atrasadas = vencimento antes de hoje.',
    cols: [C('kind', 'Tipo'), C('count', 'Contas', 'int'), C('amount', 'Valor em aberto', 'money'), C('late_count', 'Atrasadas', 'int'), C('late', 'Valor atrasado', 'money')],
    run(cid, f, t) {
      return D.all(`SELECT e.kind, count(*) count, sum(e.amount_cents) amount, sum(CASE WHEN e.due_date < ? THEN 1 ELSE 0 END) late_count, sum(CASE WHEN e.due_date < ? THEN e.amount_cents ELSE 0 END) late
        FROM fin_entries e WHERE e.company_id=? AND e.canceled_at IS NULL AND e.paid_date IS NULL AND e.due_date BETWEEN ? AND ? GROUP BY e.kind ORDER BY e.kind DESC`, today(), today(), cid, f, t)
        .map(x => ({ ...x, key: x.kind, kind: x.kind === 'income' ? 'A receber' : 'A pagar' }));
    } },
  { key: 'fin_units', group: 'Por unidade', name: 'Resultado por unidade', module: 'finance', perm: 'finance.view', note: 'Por competência. Lançamentos sem unidade aparecem separados.',
    cols: [C('unit', 'Unidade'), C('income', 'Receitas', 'money'), C('expense', 'Despesas', 'money'), C('net', 'Resultado', 'money'), C('margin', 'Margem', 'pct')],
    run(cid, f, t) {
      return D.all(`SELECT COALESCE(u.name,'${NOUNIT}') unit, sum(CASE e.kind WHEN 'income' THEN e.amount_cents ELSE 0 END) income, sum(CASE e.kind WHEN 'expense' THEN e.amount_cents ELSE 0 END) expense
        FROM fin_entries e LEFT JOIN units u ON u.id=e.unit_id WHERE e.company_id=? AND e.canceled_at IS NULL AND e.competence_date BETWEEN ? AND ? GROUP BY e.unit_id ORDER BY unit`, cid, f, t)
        .map(x => ({ ...x, key: x.unit, net: x.income - x.expense, margin: pct(x.income - x.expense, x.income) }));
    } },
  { key: 'crm_owners', group: 'Comercial', name: 'Vendas por vendedor (CRM)', module: 'crm', perm: 'crm.view_all', note: 'Negócios criados, ganhos e perdidos no período.',
    cols: [C('owner', 'Vendedor'), C('created', 'Novos negócios', 'int'), C('won', 'Ganhos', 'int'), C('lost', 'Perdidos', 'int'), C('won_value', 'Valor ganho', 'money'), C('conversion', 'Conversão', 'pct'), C('ticket', 'Ticket médio', 'money')],
    run(cid, f, t) {
      const m = new Map(), get = (id, name) => { if (!m.has(id)) m.set(id, { key: id || '-', owner: name || '(sem vendedor)', created: 0, won: 0, lost: 0, won_value: 0 }); return m.get(id); };
      for (const r of D.all("SELECT d.owner_user_id id, u.name, count(*) n FROM crm_deals d LEFT JOIN users u ON u.id=d.owner_user_id WHERE d.company_id=? AND date(d.created_at,'-3 hours') BETWEEN ? AND ? GROUP BY d.owner_user_id", cid, f, t)) get(r.id, r.name).created = r.n;
      for (const r of D.all("SELECT d.owner_user_id id, u.name, count(*) n, sum(d.value_cents) v FROM crm_deals d LEFT JOIN users u ON u.id=d.owner_user_id WHERE d.company_id=? AND d.status='won' AND substr(d.won_at,1,10) BETWEEN ? AND ? GROUP BY d.owner_user_id", cid, f, t)) { const o = get(r.id, r.name); o.won = r.n; o.won_value = r.v; }
      for (const r of D.all("SELECT d.owner_user_id id, u.name, count(*) n FROM crm_deals d LEFT JOIN users u ON u.id=d.owner_user_id WHERE d.company_id=? AND d.status='lost' AND substr(d.lost_at,1,10) BETWEEN ? AND ? GROUP BY d.owner_user_id", cid, f, t)) get(r.id, r.name).lost = r.n;
      return [...m.values()].map(o => ({ ...o, conversion: pct(o.won, o.won + o.lost), ticket: o.won ? Math.round(o.won_value / o.won) : null })).sort((a, b) => b.won_value - a.won_value);
    } },
  { key: 'crm_sources', group: 'Comercial', name: 'Negócios por origem', module: 'crm', perm: 'crm.view_all', note: 'Origem informada no negócio (ex.: Instagram, indicação).',
    cols: [C('source', 'Origem'), C('created', 'Negócios', 'int'), C('won', 'Ganhos', 'int'), C('won_value', 'Valor ganho', 'money'), C('conversion', 'Conversão', 'pct')],
    run(cid, f, t) {
      return D.all(`SELECT COALESCE(NULLIF(source,''),'(sem origem)') source, count(*) created, sum(status='won') won, sum(status='lost') lost, sum(CASE WHEN status='won' THEN value_cents ELSE 0 END) won_value
        FROM crm_deals WHERE company_id=? AND date(created_at,'-3 hours') BETWEEN ? AND ? GROUP BY 1 ORDER BY created DESC`, cid, f, t).map(x => ({ ...x, key: x.source, conversion: pct(x.won, x.won + x.lost) }));
    } },
  { key: 'pdv_sellers', group: 'Comercial', name: 'Vendas no balcão por vendedor (PDV)', module: 'pdv', perm: 'pdv.manage', note: 'Vendas concluídas no PDV.',
    cols: [C('seller', 'Vendedor'), C('sales', 'Vendas', 'int'), C('total', 'Total vendido', 'money'), C('ticket', 'Ticket médio', 'money'), C('discount', 'Descontos', 'money'), C('commission', 'Comissão', 'money')],
    run(cid, f, t) {
      return D.all(`SELECT s.seller_user_id id, COALESCE(u.name,'(sem vendedor)') seller, count(*) sales, sum(s.total_cents) total, sum(s.discount_cents) discount, sum(s.total_cents*COALESCE(s.commission_bp,0)/10000) commission
        FROM pdv_sales s LEFT JOIN users u ON u.id=s.seller_user_id WHERE s.company_id=? AND s.status='completed' AND date(s.created_at,'-3 hours') BETWEEN ? AND ? GROUP BY s.seller_user_id ORDER BY total DESC`, cid, f, t)
        .map(x => ({ ...x, key: x.id || '-', ticket: x.sales ? Math.round(x.total / x.sales) : null }));
    } },
  { key: 'sch_professionals', group: 'Por profissional', name: 'Atendimentos por profissional (Agenda)', module: 'schedule', perm: 'schedule.view_all', note: 'Agendamentos do período por situação; receita = preço dos realizados.',
    cols: [C('professional', 'Profissional'), C('total', 'Agendados', 'int'), C('done', 'Realizados', 'int'), C('no_show', 'Faltas', 'int'), C('canceled', 'Cancelados', 'int'), C('absence', 'Taxa de falta', 'pct'), C('revenue', 'Receita', 'money')],
    run(cid, f, t) {
      return D.all(`SELECT r.id, r.name professional, count(*) total, sum(a.status='done') done, sum(a.status='no_show') no_show, sum(a.status='canceled') canceled, sum(CASE WHEN a.status='done' THEN COALESCE(a.price_cents,0) ELSE 0 END) revenue
        FROM sch_appointments a JOIN sch_resources r ON r.id=a.resource_id WHERE a.company_id=? AND substr(a.starts_at,1,10) BETWEEN ? AND ? GROUP BY r.id ORDER BY done DESC, professional`, cid, f, t)
        .map(x => ({ ...x, key: x.id, absence: pct(x.no_show, x.done + x.no_show) }));
    } },
  { key: 'sch_units', group: 'Por unidade', name: 'Atendimentos por unidade (Agenda)', module: 'schedule', perm: 'schedule.view_all', note: 'Agendamentos do período por unidade.',
    cols: [C('unit', 'Unidade'), C('total', 'Agendados', 'int'), C('done', 'Realizados', 'int'), C('no_show', 'Faltas', 'int'), C('revenue', 'Receita', 'money')],
    run(cid, f, t) {
      return D.all(`SELECT COALESCE(u.name,'${NOUNIT}') unit, count(*) total, sum(a.status='done') done, sum(a.status='no_show') no_show, sum(CASE WHEN a.status='done' THEN COALESCE(a.price_cents,0) ELSE 0 END) revenue
        FROM sch_appointments a LEFT JOIN units u ON u.id=a.unit_id WHERE a.company_id=? AND substr(a.starts_at,1,10) BETWEEN ? AND ? GROUP BY a.unit_id ORDER BY unit`, cid, f, t).map(x => ({ ...x, key: x.unit }));
    } },
  { key: 'ops_responsible', group: 'Operacional', name: 'Ordens de serviço por responsável', module: 'operations', perm: 'operations.view', note: 'OS abertas no período; prazo estourado = não entregue com prazo antes de hoje.',
    cols: [C('person', 'Responsável'), C('opened', 'Abertas', 'int'), C('done', 'Concluídas/entregues', 'int'), C('canceled', 'Canceladas', 'int'), C('late', 'Com prazo estourado', 'int'), C('approved', 'Valor aprovado', 'money')],
    run(cid, f, t) {
      return D.all(`SELECT o.assigned_to id, COALESCE(u.name,'(sem responsável)') person, count(*) opened, sum(o.status IN ('done','delivered')) done, sum(o.status='canceled') canceled,
          sum(o.status NOT IN ('done','delivered','canceled','rejected') AND o.due_date < ?) late, sum(COALESCE(o.approved_total_cents,0)) approved
        FROM ops_orders o LEFT JOIN users u ON u.id=o.assigned_to WHERE o.company_id=? AND o.archived_at IS NULL AND date(o.created_at,'-3 hours') BETWEEN ? AND ? GROUP BY o.assigned_to ORDER BY opened DESC`, today(), cid, f, t).map(x => ({ ...x, key: x.id || '-' }));
    } },
  { key: 'tasks_people', group: 'Operacional', name: 'Tarefas por pessoa', module: 'tasks', perm: 'tasks.view_all', note: 'Concluídas no período e situação atual das abertas.',
    cols: [C('person', 'Pessoa'), C('done', 'Concluídas no período', 'int'), C('open', 'Abertas agora', 'int'), C('late', 'Atrasadas agora', 'int')],
    run(cid, f, t) {
      return D.all(`SELECT t.assignee_user_id id, COALESCE(u.name,'(sem responsável)') person, sum(t.status='done' AND date(t.completed_at,'-3 hours') BETWEEN ? AND ?) done,
          sum(t.status IN ('open','in_progress')) open, sum(t.status IN ('open','in_progress') AND t.due_date < ?) late
        FROM tasks t LEFT JOIN users u ON u.id=t.assignee_user_id WHERE t.company_id=? AND t.archived_at IS NULL GROUP BY t.assignee_user_id ORDER BY done DESC`, f, t, today(), cid)
        .filter(x => x.done || x.open).map(x => ({ ...x, key: x.id || '-' }));
    } },
  { key: 'mkt_campaigns', group: 'Marketing', name: 'Resultados por campanha', module: 'marketing', perm: 'marketing.view', note: 'Só investimento, resultados e negócios registrados.',
    cols: [C('campaign', 'Campanha'), C('spend', 'Investimento', 'money'), C('leads', 'Leads', 'int'), C('cpl', 'CPL', 'money'), C('sales', 'Vendas', 'int'), C('revenue', 'Receita', 'money'), C('roi', 'ROI', 'pct')],
    run(cid, f, t, ctx) {
      const M = require('./marketing').campaignMetrics(ctx, f, t);
      return D.all('SELECT id, name FROM mkt_campaigns WHERE company_id=? AND archived_at IS NULL ORDER BY name', cid).map(c => { const m = M(c.id); return { key: c.id, campaign: c.name, spend: m.spend_cents, leads: m.leads, cpl: m.cpl_cents, sales: m.sales, revenue: m.revenue_cents, roi: m.roi_pct }; })
        .filter(x => x.spend || x.leads || x.sales || x.revenue);
    } },
  // Relatórios do dia (ou de cada dia do período) e listas de contas: usados dentro de cada área
  { key: 'fin_daily', group: 'Financeiro', name: 'Movimento diário (caixas e bancos)', module: 'finance', perm: 'finance.view', note: 'Recebido e pago em cada dia, pela data do pagamento. Sem lançamentos cancelados.',
    cols: [C('day', 'Dia'), C('income', 'Entradas', 'money'), C('expense', 'Saídas', 'money'), C('net', 'Saldo do dia', 'money'), C('count', 'Lançamentos', 'int')],
    run(cid, f, t) {
      return D.all(`SELECT e.paid_date d, sum(CASE e.kind WHEN 'income' THEN e.amount_cents ELSE 0 END) income, sum(CASE e.kind WHEN 'expense' THEN e.amount_cents ELSE 0 END) expense, count(*) count
        FROM fin_entries e WHERE e.company_id=? AND e.canceled_at IS NULL AND e.paid_date BETWEEN ? AND ? GROUP BY e.paid_date ORDER BY e.paid_date`, cid, f, t)
        .map(x => ({ key: x.d, day: br(x.d), income: x.income, expense: x.expense, net: x.income - x.expense, count: x.count }));
    } },
  { key: 'fin_payables', group: 'Financeiro', name: 'Contas a pagar', module: 'finance', perm: 'finance.view', note: 'Contas com vencimento no período: pagas, em aberto e atrasadas.',
    cols: [C('due', 'Vencimento'), C('description', 'Descrição'), C('category', 'Categoria'), C('amount', 'Valor', 'money'), C('status', 'Situação')], run: (cid, f, t) => bills(cid, 'expense', f, t) },
  { key: 'fin_receivables', group: 'Financeiro', name: 'Contas a receber', module: 'finance', perm: 'finance.view', note: 'Contas com vencimento no período: recebidas, em aberto e atrasadas.',
    cols: [C('due', 'Vencimento'), C('description', 'Descrição'), C('category', 'Categoria'), C('amount', 'Valor', 'money'), C('status', 'Situação')], run: (cid, f, t) => bills(cid, 'income', f, t) },
  { key: 'sch_daily', group: 'Agenda', name: 'Agenda por dia', module: 'schedule', perm: 'schedule.view_all', note: 'Agendamentos de cada dia por situação; receita = preço dos realizados.',
    cols: [C('day', 'Dia'), C('total', 'Agendados', 'int'), C('done', 'Realizados', 'int'), C('no_show', 'Faltas', 'int'), C('canceled', 'Cancelados', 'int'), C('revenue', 'Receita', 'money')],
    run(cid, f, t) {
      return D.all(`SELECT substr(a.starts_at,1,10) d, count(*) total, sum(a.status='done') done, sum(a.status='no_show') no_show, sum(a.status='canceled') canceled, sum(CASE WHEN a.status='done' THEN COALESCE(a.price_cents,0) ELSE 0 END) revenue
        FROM sch_appointments a WHERE a.company_id=? AND substr(a.starts_at,1,10) BETWEEN ? AND ? GROUP BY d ORDER BY d`, cid, f, t).map(x => ({ ...x, key: x.d, day: br(x.d) }));
    } },
  { key: 'pdv_daily', group: 'Comercial', name: 'Vendas por dia (PDV)', module: 'pdv', perm: 'pdv.manage', note: 'Vendas concluídas no PDV em cada dia.',
    cols: [C('day', 'Dia'), C('sales', 'Vendas', 'int'), C('total', 'Total vendido', 'money'), C('ticket', 'Ticket médio', 'money'), C('discount', 'Descontos', 'money')],
    run(cid, f, t) {
      return D.all(`SELECT date(s.created_at,'-3 hours') d, count(*) sales, sum(s.total_cents) total, sum(s.discount_cents) discount FROM pdv_sales s
        WHERE s.company_id=? AND s.status='completed' AND date(s.created_at,'-3 hours') BETWEEN ? AND ? GROUP BY d ORDER BY d`, cid, f, t)
        .map(x => ({ ...x, key: x.d, day: br(x.d), ticket: x.sales ? Math.round(x.total / x.sales) : null }));
    } },
];
const BY = Object.fromEntries(REPORTS.map(r => [r.key, r]));
const allowed = (ctx, r) => ctx.modules.active.has(r.module) && can(ctx, r.perm);

function prevPeriod(f, t) { const days = Math.round((Date.parse(t) - Date.parse(f)) / 864e5) + 1; return [addDays(f, -days), addDays(f, -1)]; }
function runReport(ctx, r, f, t, compare) {
  const rows = r.run(ctx.company.id, f, t, ctx), num = r.cols.filter(c => c.type === 'money' || c.type === 'int').map(c => c.k);
  const totals = Object.fromEntries(num.map(k => [k, rows.reduce((s, x) => s + (x[k] || 0), 0)]));
  let prev = null;
  if (compare) {
    const [pf, pt] = prevPeriod(f, t), pr = r.run(ctx.company.id, pf, pt, ctx), pm = new Map(pr.map(x => [x.key, x]));
    for (const x of rows) x.prev = pm.has(x.key) ? Object.fromEntries(num.map(k => [k, pm.get(x.key)[k] || 0])) : null;
    prev = { from: pf, to: pt, totals: Object.fromEntries(num.map(k => [k, pr.reduce((s, x) => s + (x[k] || 0), 0)])) };
  }
  return { key: r.key, name: r.name, group: r.group, note: r.note, from: f, to: t, cols: r.cols, rows, totals, prev };
}

function register(on) {
  on('GET', '/reports/catalog', (ctx, req) => {
    const keys = (qs(req).get('keys') || '').split(',').filter(k => BY[k]), pick = r => !keys.length || keys.includes(r.key);
    const list = REPORTS.filter(r => pick(r) && allowed(ctx, r)).map(r => ({ key: r.key, name: r.name, group: r.group, note: r.note }));
    const saved = D.all('SELECT s.id, s.name, s.report_key, s.params_json, s.shared, s.created_by, u.name AS author FROM rpt_saved s LEFT JOIN users u ON u.id=s.created_by WHERE s.company_id=? AND s.archived_at IS NULL AND (s.shared=1 OR s.created_by=?) ORDER BY s.name COLLATE NOCASE', ctx.company.id, ctx.user.id)
      .filter(s => BY[s.report_key] && allowed(ctx, BY[s.report_key])).map(s => ({ ...s, params: JSON.parse(s.params_json), params_json: undefined, mine: s.created_by === ctx.user.id }));
    const missing = REPORTS.filter(r => pick(r) && !allowed(ctx, r)).map(r => r.group).filter((g, i, a) => a.indexOf(g) === i && !list.some(l => l.group === g));
    return { today: today(), reports: list, saved: keys.length ? saved.filter(s => keys.includes(s.report_key)) : saved, can: { save: can(ctx, 'reports.manage') }, company: ctx.company.name, unavailable_groups: missing };
  });
  on('GET', '/reports/run/:key', (ctx, req, P) => {
    const r = BY[P.key]; if (!r || !allowed(ctx, r)) fail(404, 'Relatório não disponível (módulo desligado ou sem permissão)');
    const q = qs(req), t = isDate(q.get('to')) ? q.get('to') : today(), f = isDate(q.get('from')) ? q.get('from') : t.slice(0, 8) + '01';
    if (t < f) fail(400, 'Período inválido'); if (Date.parse(t) - Date.parse(f) > 3 * 366 * 864e5) fail(400, 'Período máximo de 3 anos');
    return runReport(ctx, r, f, t, q.get('compare') === '1');
  });
  const readSaved = b => {
    const key = V.str(b.report_key, { name: 'Relatório', required: true, max: 40 }); if (!BY[key]) fail(400, 'Relatório inválido');
    const p = b.params && typeof b.params === 'object' ? b.params : {}, preset = V.oneOf(p.preset, ['month', 'last_month', '30d', '90d', 'year', 'custom'], 'Período', 'month');
    const cols = Array.isArray(p.cols) ? p.cols.filter(c => BY[key].cols.some(x => x.k === c)).slice(0, 20) : null;
    const params = { preset, from: preset === 'custom' ? V.date(p.from, 'Início') : null, to: preset === 'custom' ? V.date(p.to, 'Fim') : null, compare: !!p.compare, cols };
    if (preset === 'custom' && (!params.from || !params.to)) fail(400, 'Informe o período');
    return { name: V.str(b.name, { name: 'Nome', required: true, max: 80 }), report_key: key, params_json: JSON.stringify(params), shared: b.shared === false ? 0 : 1 };
  };
  on('POST', '/reports/saved', async (ctx, req) => {
    need(ctx, 'reports.manage'); const o = readSaved(await readJson(req)); if (!allowed(ctx, BY[o.report_key])) fail(403, 'Sem acesso a este relatório');
    const id = D.uuid(), t = D.now();
    D.run('INSERT INTO rpt_saved (id, company_id, name, report_key, params_json, shared, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)', id, ctx.company.id, o.name, o.report_key, o.params_json, o.shared, ctx.user.id, t, t);
    LOG(ctx, req, 'create', id, { name: o.name }); return { id };
  });
  on('PUT', '/reports/saved/:id', async (ctx, req, P) => {
    need(ctx, 'reports.manage'); const s = D.get('SELECT * FROM rpt_saved WHERE id=? AND company_id=? AND archived_at IS NULL', P.id, ctx.company.id); if (!s) fail(404, 'Relatório não encontrado');
    if (s.created_by !== ctx.user.id && !['owner', 'admin'].includes(ctx.membership.role_key)) fail(403, 'Só quem criou pode alterar este relatório');
    const b = await readJson(req);
    if (b.archive) { D.run('UPDATE rpt_saved SET archived_at=?, updated_at=? WHERE id=?', D.now(), D.now(), s.id); LOG(ctx, req, 'archive', s.id); return { ok: true }; }
    const o = readSaved(b);
    D.run('UPDATE rpt_saved SET name=?, report_key=?, params_json=?, shared=?, updated_at=? WHERE id=?', o.name, o.report_key, o.params_json, o.shared, D.now(), s.id);
    LOG(ctx, req, 'update', s.id); return { ok: true };
  });
}

module.exports = { register, REPORTS, runReport, today };
