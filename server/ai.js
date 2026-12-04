'use strict';
// BOUT IA: perguntas em português respondidas com os dados reais da empresa.
// A IA (Anthropic) nunca acessa o banco diretamente: ela pede "ferramentas" e o servidor executa cada consulta
// com as MESMAS regras do app (empresa ativa, módulo ativo e permissão da pessoa). Contas são feitas pelo servidor.
// Créditos: 1 pergunta respondida = 1 crédito, renovados todo mês conforme o plano (ou limite sob medida da empresa).
const D = require('./db');
const { fail, readJson, ipOf, rateLimit, V } = require('./http');
const { can, need } = require('./access');
const audit = require('./audit');

const cfg = () => ({
  key: process.env.ANTHROPIC_API_KEY || '',
  base: (process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com').replace(/\/$/, ''),
  model: process.env.AI_MODEL || 'claude-haiku-5-5',
});
const configured = () => !!cfg().key;
const FALLBACK_LIMIT = 300; // Enterprise sem limite definido no Painel BOUT
const TZ_OFFSET = -3 * 36e5; // meses contados no horário de Brasília
const localNow = () => new Date(Date.now() + TZ_OFFSET);
const monthStartUtc = () => { const n = localNow(); return new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), 1) - TZ_OFFSET).toISOString(); };
const nextMonthLabel = () => { const n = localNow(); const d = new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth() + 1, 1)); return d.toISOString().slice(0, 10).split('-').reverse().join('/'); };
const today = () => localNow().toISOString().slice(0, 10);

/* ---------- créditos ---------- */
function limitOf(companyId) {
  const c = D.get('SELECT ai_monthly_limit FROM companies WHERE id=?', companyId);
  if (c && c.ai_monthly_limit != null) return c.ai_monthly_limit;
  const p = D.get('SELECT p.id, p.ai_monthly_limit FROM subscriptions s JOIN plans p ON p.id=s.plan_id WHERE s.company_id=?', companyId);
  if (!p) return 0;
  return p.ai_monthly_limit != null ? p.ai_monthly_limit : p.id === 'enterprise' ? FALLBACK_LIMIT : 0;
}
const usedOf = companyId => D.get('SELECT count(*) n FROM ai_messages WHERE company_id=? AND counted=1 AND created_at >= ?', companyId, monthStartUtc()).n
  + D.get('SELECT count(*) n FROM ai_usage WHERE company_id=? AND created_at >= ?', companyId, monthStartUtc()).n;
const credits = companyId => { const limit = limitOf(companyId), used = usedOf(companyId); return { limit, used, left: Math.max(0, limit - used), renews: nextMonthLabel() }; };

/* ---------- calculadora segura (sem eval) ---------- */
function calc(expr) {
  const src = String(expr || '').replace(/,/g, '.').replace(/\s+/g, '');
  if (!src || src.length > 200 || !/^[\d.+\-*/()%^]+$/.test(src)) throw new Error('Expressão inválida: use números e + - * / ( ) % ^');
  let i = 0;
  const peek = () => src[i], eat = ch => { if (src[i] === ch) { i++; return true; } return false; };
  function num() {
    const m = /^\d+(\.\d+)?|^\.\d+/.exec(src.slice(i)); if (!m) throw new Error('Número esperado');
    i += m[0].length; let v = Number(m[0]);
    if (eat('%')) v /= 100; // 10% = 0,1
    return v;
  }
  function atom() {
    if (eat('-')) return -atom();
    if (eat('+')) return atom();
    if (eat('(')) { const v = add(); if (!eat(')')) throw new Error('Parêntese sem fechar'); return v; }
    return num();
  }
  function pow() { const b = atom(); return eat('^') ? Math.pow(b, pow()) : b; }
  function mul() { let v = pow(); for (;;) { if (eat('*')) v *= pow(); else if (eat('/')) { const d = pow(); if (d === 0) throw new Error('Divisão por zero'); v /= d; } else return v; } }
  function add() { let v = mul(); for (;;) { if (eat('+')) v += mul(); else if (eat('-')) v -= mul(); else return v; } }
  const v = add(); if (i !== src.length || peek() !== undefined) throw new Error('Expressão inválida');
  if (!Number.isFinite(v)) throw new Error('Resultado inválido');
  return Math.round(v * 1e6) / 1e6;
}

/* ---------- ferramentas (cada uma checa módulo + permissão da pessoa) ---------- */
const taskScope = ctx => (can(ctx, 'tasks.view_all') ? { sql: '', args: [] } : { sql: ' AND (t.assignee_user_id=? OR t.created_by=?)', args: [ctx.user.id, ctx.user.id] });
const TOOLS = [
  { name: 'resumo_empresa', perm: null,
    description: 'Números gerais da empresa: clientes ativos, novos clientes no mês, tarefas abertas, atrasadas e concluídas no mês. Use para perguntas gerais ("como está a empresa?").',
    input_schema: { type: 'object', properties: {} },
    run(ctx) {
      const cid = ctx.company.id, out = { empresa: ctx.company.name, hoje: today() }, m = monthStartUtc();
      if (can(ctx, 'customers.view')) out.clientes = { ativos: D.get('SELECT count(*) n FROM customers WHERE company_id=? AND archived_at IS NULL', cid).n, novos_no_mes: D.get('SELECT count(*) n FROM customers WHERE company_id=? AND created_at >= ?', cid, m).n };
      if (can(ctx, 'tasks.view')) {
        const s = taskScope(ctx), base = `FROM tasks t WHERE t.company_id=? AND t.archived_at IS NULL${s.sql}`, a = [cid, ...s.args];
        out.tarefas = { escopo: can(ctx, 'tasks.view_all') ? 'equipe toda' : 'só as suas',
          abertas: D.get(`SELECT count(*) n ${base} AND t.status IN ('open','in_progress')`, ...a).n,
          atrasadas: D.get(`SELECT count(*) n ${base} AND t.status IN ('open','in_progress') AND t.due_date < ?`, ...a, today()).n,
          concluidas_no_mes: D.get(`SELECT count(*) n ${base} AND t.status='done' AND t.completed_at >= ?`, ...a, m).n };
      }
      return out;
    } },
  { name: 'buscar_clientes', perm: 'customers.view',
    description: 'Lista ou procura clientes por nome, e-mail, telefone ou documento. Sem termo, traz os mais recentes. Também informa o total.',
    input_schema: { type: 'object', properties: { termo: { type: 'string', description: 'Parte do nome, e-mail, telefone ou documento' }, limite: { type: 'integer', minimum: 1, maximum: 20 } } },
    run(ctx, i) {
      const cid = ctx.company.id, lim = Math.min(20, Math.max(1, parseInt(i.limite, 10) || 10)), t = String(i.termo || '').trim().slice(0, 80);
      const where = 'company_id=? AND archived_at IS NULL' + (t ? ' AND (name LIKE ? OR email LIKE ? OR phone LIKE ? OR document LIKE ?)' : '');
      const a = t ? [cid, `%${t}%`, `%${t}%`, `%${t}%`, `%${t}%`] : [cid];
      return { total: D.get(`SELECT count(*) n FROM customers WHERE ${where}`, ...a).n,
        clientes: D.all(`SELECT name AS nome, email, phone AS telefone, date(created_at,'-3 hours') AS cadastrado_em FROM customers WHERE ${where} ORDER BY created_at DESC LIMIT ?`, ...a, lim) };
    } },
  { name: 'listar_tarefas', perm: 'tasks.view',
    description: 'Lista tarefas. filtro: "abertas", "atrasadas", "hoje" (vencem hoje), "semana" (próximos 7 dias), "minhas" (abertas e atribuídas a quem pergunta) ou "concluidas" (concluídas no mês).',
    input_schema: { type: 'object', properties: { filtro: { type: 'string', enum: ['abertas', 'atrasadas', 'hoje', 'semana', 'minhas', 'concluidas'] }, limite: { type: 'integer', minimum: 1, maximum: 30 } }, required: ['filtro'] },
    run(ctx, i) {
      const s = taskScope(ctx), t = today(), lim = Math.min(30, Math.max(1, parseInt(i.limite, 10) || 15));
      let where = `t.company_id=? AND t.archived_at IS NULL${s.sql}`; const a = [ctx.company.id, ...s.args];
      const open = " AND t.status IN ('open','in_progress')";
      const f = i.filtro;
      if (f === 'abertas') where += open;
      else if (f === 'atrasadas') { where += open + ' AND t.due_date < ?'; a.push(t); }
      else if (f === 'hoje') { where += open + ' AND t.due_date = ?'; a.push(t); }
      else if (f === 'semana') { where += open + ' AND t.due_date BETWEEN ? AND ?'; a.push(t, new Date(Date.parse(t) + 6 * 864e5).toISOString().slice(0, 10)); }
      else if (f === 'minhas') { where += open + ' AND t.assignee_user_id=?'; a.push(ctx.user.id); }
      else if (f === 'concluidas') { where += " AND t.status='done' AND t.completed_at >= ?"; a.push(monthStartUtc()); }
      else throw new Error('Filtro inválido');
      return { hoje: t, escopo: can(ctx, 'tasks.view_all') ? 'equipe toda' : 'só as suas', total: D.get(`SELECT count(*) n FROM tasks t WHERE ${where}`, ...a).n,
        tarefas: D.all(`SELECT t.title AS titulo, t.status, t.priority AS prioridade, t.due_date AS prazo, u.name AS responsavel, c.name AS cliente
          FROM tasks t LEFT JOIN users u ON u.id=t.assignee_user_id LEFT JOIN customers c ON c.id=t.customer_id WHERE ${where}
          ORDER BY t.due_date IS NULL, t.due_date LIMIT ?`, ...a, lim) };
    } },
  { name: 'meu_dia', perm: 'my_day.view',
    description: 'O dia de quem pergunta: tarefas atrasadas, que vencem hoje, concluídas hoje e anotações pendentes.',
    input_schema: { type: 'object', properties: {} },
    run(ctx) {
      const cid = ctx.company.id, uid = ctx.user.id, t = today();
      const q = cond => D.all(`SELECT title AS titulo, priority AS prioridade, due_date AS prazo FROM tasks WHERE company_id=? AND assignee_user_id=? AND archived_at IS NULL AND ${cond} LIMIT 20`, cid, uid, t);
      return { hoje: t, atrasadas: q("status IN ('open','in_progress') AND due_date < ?"), vencem_hoje: q("status IN ('open','in_progress') AND due_date = ?"),
        concluidas_hoje: D.get("SELECT count(*) n FROM tasks WHERE company_id=? AND assignee_user_id=? AND status='done' AND date(completed_at,\'-3 hours\')=?", cid, uid, t).n,
        anotacoes_pendentes: D.all('SELECT body AS texto FROM user_notes WHERE company_id=? AND user_id=? AND done_at IS NULL ORDER BY created_at DESC LIMIT 10', cid, uid).map(r => r.texto) };
    } },
  { name: 'financeiro', perm: 'finance.view',
    description: 'Financeiro da empresa (valores em centavos; divida por 100 para reais). Traz, para o mês pedido (AAAA-MM, padrão: mês atual): receitas e despesas previstas, realizadas e pendentes, resultado, saldo das contas, contas vencidas, próximos vencimentos, maiores despesas e DRE gerencial (margem de contribuição e ponto de equilíbrio).',
    input_schema: { type: 'object', properties: { mes: { type: 'string', description: 'Mês no formato AAAA-MM' } } },
    run(ctx, i) {
      const F = require('./finance'), cid = ctx.company.id;
      const mes = /^\d{4}-(0[1-9]|1[0-2])$/.test(i.mes || '') ? i.mes : F.today().slice(0, 7);
      F.ensureSetup(ctx);
      const s = F.monthSummary(cid, mes), contas = F.balances(cid).filter(a => !a.archived_at);
      const lista = (kind, cond) => D.all(`SELECT description AS descricao, amount_cents AS valor_centavos, due_date AS vencimento FROM fin_entries WHERE company_id=? AND kind=? AND canceled_at IS NULL AND paid_date IS NULL AND ${cond} ORDER BY due_date LIMIT 10`, cid, kind, F.today());
      return { mes, hoje: F.today(), receitas: s.income, despesas: s.expense, resultado_realizado_centavos: s.result_realized_cents, resultado_previsto_centavos: s.result_forecast_cents, meta: s.goal,
        saldo_total_centavos: contas.reduce((x, a) => x + a.balance_cents, 0), contas: contas.map(a => ({ nome: a.name, saldo_centavos: a.balance_cents })),
        pagar_vencidas: lista('expense', 'due_date < ?'), receber_atrasados: lista('income', 'due_date < ?'), proximos_pagamentos: lista('expense', 'due_date >= ?'), proximos_recebimentos: lista('income', 'due_date >= ?'),
        dre_competencia: (({ revenue_cents, variable_cents, contribution_margin_cents, contribution_margin_pct, fixed_cents, result_cents, break_even_cents }) => ({ revenue_cents, variable_cents, contribution_margin_cents, contribution_margin_pct, fixed_cents, result_cents, break_even_cents }))(F.dre(cid, s.from, s.to, 'competence')) };
    } },
  { name: 'agenda', perm: 'schedule.view',
    description: 'Agenda (BOUT Schedule): agendamentos de um dia (AAAA-MM-DD, padrão hoje) ou dos próximos 7 dias, com horário, cliente, serviço, profissional e situação; também conta atendidos, faltas e cancelamentos do mês. Respeita se a pessoa só vê a própria agenda.',
    input_schema: { type: 'object', properties: { dia: { type: 'string', description: 'AAAA-MM-DD' }, proximos_7_dias: { type: 'boolean' } } },
    run(ctx, i) {
      const Sc = require('./schedule'), cid = ctx.company.id, hoje = Sc.nowLocal().slice(0, 10);
      const dia = /^\d{4}-\d{2}-\d{2}$/.test(i.dia || '') ? i.dia : hoje;
      const ate = i.proximos_7_dias ? new Date(Date.parse(dia) + 6 * 864e5).toISOString().slice(0, 10) : dia;
      const mine = can(ctx, 'schedule.view_all') ? null : D.all("SELECT id FROM sch_resources WHERE company_id=? AND kind='professional' AND user_id=?", cid, ctx.user.id).map(r => r.id);
      const sc = mine ? ` AND a.resource_id IN (${mine.map(() => '?').join(',') || "''"})` : '';
      const rows = D.all(`SELECT a.starts_at AS inicio, a.ends_at AS fim, a.title AS titulo, a.status, r.name AS profissional, c.name AS cliente, s.name AS servico, a.price_cents AS valor_centavos
        FROM sch_appointments a JOIN sch_resources r ON r.id=a.resource_id LEFT JOIN customers c ON c.id=a.customer_id LEFT JOIN sch_services s ON s.id=a.service_id
        WHERE a.company_id=? AND substr(a.starts_at,1,10) BETWEEN ? AND ?${sc} ORDER BY a.starts_at LIMIT 80`, cid, dia, ate, ...(mine || []));
      const mes = hoje.slice(0, 7);
      const n = st => D.get(`SELECT count(*) n FROM sch_appointments a WHERE a.company_id=? AND substr(a.starts_at,1,7)=? AND a.status=?${sc}`, cid, mes, st, ...(mine || [])).n;
      return { escopo: mine ? 'só a agenda de quem pergunta' : 'todos os profissionais', de: dia, ate, agendamentos: rows, mes_atual: { atendidos: n('done'), faltas: n('no_show'), cancelados: n('canceled') } };
    } },
  { name: 'crm', perm: 'crm.view',
    description: 'Vendas e funil (BOUT CRM), valores em centavos: vendas ganhas e perdidas no período (padrão: mês atual), taxa de conversão, ticket médio, ciclo médio, vendas por origem e por vendedor (com comissão e meta), motivos de perda, valor em aberto por etapa e follow-ups vencidos. Use também para "quais negociações estão paradas" (lista follow-ups).',
    input_schema: { type: 'object', properties: { de: { type: 'string', description: 'AAAA-MM-DD' }, ate: { type: 'string', description: 'AAAA-MM-DD' } } },
    run(ctx, i) {
      const C = require('./crm'), t = C.today();
      const de = /^\d{4}-\d{2}-\d{2}$/.test(i.de || '') ? i.de : t.slice(0, 8) + '01', ate = /^\d{4}-\d{2}-\d{2}$/.test(i.ate || '') ? i.ate : t;
      C.ensureSetup(ctx);
      const r = C.report(ctx, de, ate), dd = C.dashboardData(ctx, de, ate);
      return { ...r, followups_vencidos: dd.followups_overdue, proximos_followups: dd.followups_next };
    } },
  { name: 'estoque', perm: 'stock.view',
    description: 'Estoque (BOUT Stock). Quantidades em milésimos (1000 = 1 unidade/kg/L) e valores em centavos. Busca produtos por nome/SKU/código (termo) com saldo, reservado, disponível, a receber, mínimo, preço e custo médio; sem termo traz os que estão abaixo do mínimo. Inclui valor total do estoque, curva ABC e sugestões de reposição dos últimos 90 dias.',
    input_schema: { type: 'object', properties: { termo: { type: 'string' } } },
    run(ctx, i) {
      const St = require('./stock'), cid = ctx.company.id, t = St.today(), from = new Date(Date.parse(t) - 89 * 864e5).toISOString().slice(0, 10);
      const termo = String(i.termo || '').trim().slice(0, 80);
      const prods = St.productRows(cid, termo ? { q: termo, limit: 20 } : { low: true, limit: 20 }).rows.map(p => ({ nome: p.name, sku: p.sku, unidade: p.unit, saldo_m: p.qty_m, reservado_m: p.reserved_m, disponivel_m: p.available_m, a_receber_m: p.incoming_m, minimo_m: p.min_qty_m, preco_centavos: p.price_cents, custo_medio_centavos: p.avg_cost_cents }));
      const a = St.analytics(cid, from, t);
      return { produtos: prods, filtro: termo ? 'busca' : 'abaixo do mínimo', valor_estoque_centavos: a.stock_value_cents, curva_abc: a.abc.slice(0, 15), reposicao: a.restock.slice(0, 15) };
    } },
  { name: 'ordens_servico', perm: 'operations.view',
    description: 'Ordens de serviço (BOUT Operations), valores em centavos. Sem termo traz o resumo (orçamentos, aguardando aprovação, aprovadas, em execução, concluídas, atrasadas) e as OS abertas; com termo busca por cliente, título, equipamento ou número. Com período (de/ate, AAAA-MM-DD) e permissão, inclui faturamento, custo, margem, ticket médio, tempo médio e taxa de aprovação das OS entregues.',
    input_schema: { type: 'object', properties: { termo: { type: 'string' }, de: { type: 'string' }, ate: { type: 'string' } } },
    run(ctx, i) {
      const O = require('./operations'), termo = String(i.termo || '').trim().slice(0, 80), ok = v => /^\d{4}-\d{2}-\d{2}$/.test(v || '');
      const r = O.listRows(ctx, { status: termo ? 'all' : 'open', q: termo, size: 20 });
      const out = { resumo: O.summary(ctx), ordens: r.rows.map(o => ({ numero: o.number, titulo: o.title, cliente: o.customer, equipamento: o.equipment, situacao: o.status_label, prazo: o.due_date, atrasada: o.late, responsavel: o.assigned, total_centavos: o.total_cents })) };
      if (can(ctx, 'operations.close')) { const ate = ok(i.ate) ? i.ate : O.today(), de = ok(i.de) ? i.de : ate.slice(0, 8) + '01'; out.periodo = O.report(ctx, de, ate); }
      return out;
    } },
  { name: 'projetos', perm: 'projects.view',
    description: 'Projetos (BOUT Projects): situação, responsável, prazo e progresso (tarefas concluídas, total e atrasadas) de cada projeto em aberto; com termo busca por nome do projeto ou cliente e inclui projetos concluídos.',
    input_schema: { type: 'object', properties: { termo: { type: 'string' } } },
    run(ctx, i) {
      const termo = String(i.termo || '').trim().slice(0, 80);
      return { projetos: require('./projects').listProjects(ctx, { status: termo ? 'all' : 'open', q: termo }).slice(0, 20).map(p => ({ nome: p.name, cliente: p.customer, responsavel: p.owner, situacao: p.status_label, prazo: p.due_date, atrasado: p.late, tarefas_total: p.progress.total, tarefas_concluidas: p.progress.done, tarefas_atrasadas: p.progress.late, progresso_pct: p.progress.pct })) };
    } },
  { name: 'equipe', perm: 'people.view',
    description: 'Equipe (BOUT People): colaboradores com cargo, área, gestor direto, situação, vínculo e jornada; metas atuais (individuais e coletivas, com alvo, realizado e % — valores em centavos quando o tipo é money); resumo com treinamentos vencidos e comissões pendentes (centavos). Com termo busca por nome, cargo ou área.',
    input_schema: { type: 'object', properties: { termo: { type: 'string' } } },
    run(ctx, i) {
      const cid = ctx.company.id, t = String(i.termo || '').trim().slice(0, 80), Pp = require('./people'), today = Pp.today();
      const emps = D.all(`SELECT e.name, e.status, e.contract, e.schedule, e.hire_date, p.name AS cargo, p.department AS area, m.name AS gestor FROM ppl_employees e LEFT JOIN ppl_positions p ON p.id=e.position_id LEFT JOIN ppl_employees m ON m.id=e.manager_id
        WHERE e.company_id=? AND e.archived_at IS NULL${t ? ' AND (e.name LIKE ? OR p.name LIKE ? OR p.department LIKE ?)' : ''} ORDER BY e.name LIMIT 40`, cid, ...(t ? [`%${t}%`, `%${t}%`, `%${t}%`] : []));
      const metas = D.all('SELECT g.title, g.unit, g.target_value, g.current_value, g.end_date, e.name AS colaborador FROM ppl_goals g LEFT JOIN ppl_employees e ON e.id=g.employee_id WHERE g.company_id=? AND g.archived_at IS NULL AND g.end_date >= ? LIMIT 30', cid, today)
        .map(g => ({ ...g, colaborador: g.colaborador || 'Coletiva', pct: Math.round(g.current_value / g.target_value * 100) }));
      const s = Pp.summary(ctx);
      return { colaboradores: emps, metas, treinamentos_vencidos: s.trainings_expired, ...(can(ctx, 'people.pay') ? { comissoes_pendentes_centavos: s.commissions_pending_cents } : {}) };
    } },
  { name: 'barbearia', perm: 'barber.view',
    description: 'Barbearia (BOUT Barber): fila e comandas de uma data (padrão hoje) com cliente, barbeiro, situação e total em centavos; com permissão financeira, indicadores do período (faturamento, ticket médio, espera média, ranking por barbeiro, serviços mais vendidos e clube de assinatura); clientes que não voltam há mais de 30 dias.',
    input_schema: { type: 'object', properties: { data: { type: 'string', description: 'AAAA-MM-DD' }, de: { type: 'string', description: 'AAAA-MM-DD' }, ate: { type: 'string', description: 'AAAA-MM-DD' } } },
    run(ctx, i) {
      const cid = ctx.company.id, B = require('./barber'), day = /^\d{4}-\d{2}-\d{2}$/.test(i.data || '') ? i.data : B.today();
      const comandas = D.all(`SELECT t.number AS numero, t.customer_name AS cliente, r.name AS barbeiro, t.status, t.total_cents AS total_centavos FROM brb_tickets t LEFT JOIN brb_barbers b ON b.id=t.barber_id LEFT JOIN sch_resources r ON r.id=b.resource_id
        WHERE t.company_id=? AND t.day=? ORDER BY t.queued_at LIMIT 80`, cid, day).map(t => ({ ...t, situacao: B.STATUS[t.status], status: undefined }));
      const lim = new Date(Date.parse(B.today() + 'T00:00:00Z') - 30 * 864e5).toISOString().slice(0, 10);
      const sumidos = D.all("SELECT c.name AS cliente, max(t.day) AS ultima_visita FROM brb_tickets t JOIN customers c ON c.id=t.customer_id WHERE t.company_id=? AND t.status='closed' GROUP BY c.id HAVING max(t.day) < ? ORDER BY ultima_visita DESC LIMIT 30", cid, lim);
      let indicadores;
      if (can(ctx, 'barber.finance')) { const ate = /^\d{4}-\d{2}-\d{2}$/.test(i.ate || '') ? i.ate : B.today(), de = /^\d{4}-\d{2}-\d{2}$/.test(i.de || '') ? i.de : ate.slice(0, 8) + '01'; indicadores = B.indicators(cid, de, ate); }
      return { data: day, comandas, clientes_sem_voltar_30_dias: sumidos, ...(indicadores ? { indicadores } : {}) };
    } },
  { name: 'pets', perm: 'pet.view',
    description: 'Petshop (BOUT Pet): atendimentos de uma data (padrão hoje) com pet, tutor, serviço, horário, situação e valor em centavos; vacinas/doses vencidas ou que vencem nos próximos 15 dias; com termo busca pets por nome do pet, tutor ou raça (com pacotes ativos e sessões restantes).',
    input_schema: { type: 'object', properties: { data: { type: 'string', description: 'AAAA-MM-DD' }, termo: { type: 'string' } } },
    run(ctx, i) {
      const cid = ctx.company.id, Pt = require('./pet'), day = /^\d{4}-\d{2}-\d{2}$/.test(i.data || '') ? i.data : Pt.today(), t = String(i.termo || '').trim().slice(0, 80);
      const at = D.all(`SELECT v.number, v.title AS servico, substr(v.scheduled_at,12,5) AS hora, v.status, v.price_cents AS valor_centavos, p.name AS pet, c.name AS tutor FROM pet_visits v JOIN pet_pets p ON p.id=v.pet_id JOIN customers c ON c.id=v.customer_id
        WHERE v.company_id=? AND substr(v.scheduled_at,1,10)=? ORDER BY v.scheduled_at LIMIT 60`, cid, day).map(v => ({ ...v, situacao: Pt.STATUS[v.status], status: undefined }));
      const lim = new Date(Date.parse(Pt.today() + 'T00:00:00Z') + 15 * 864e5).toISOString().slice(0, 10);
      const doses = D.all(`SELECT h.kind, h.name AS dose, h.next_date AS proxima, p.name AS pet, c.name AS tutor FROM pet_health h JOIN pet_pets p ON p.id=h.pet_id JOIN customers c ON c.id=p.customer_id
        WHERE h.company_id=? AND h.archived_at IS NULL AND p.archived_at IS NULL AND h.next_date <= ? AND NOT EXISTS (SELECT 1 FROM pet_health n WHERE n.pet_id=h.pet_id AND n.kind=h.kind AND n.name=h.name AND n.archived_at IS NULL AND n.applied_date > h.applied_date) ORDER BY h.next_date LIMIT 40`, cid, lim)
        .map(d => ({ ...d, tipo: Pt.HEALTH[d.kind], kind: undefined, vencida: d.proxima < Pt.today() }));
      const pets = t ? D.all(`SELECT p.name AS pet, p.species, p.breed AS raca, p.allergies AS alergias, c.name AS tutor, c.phone AS telefone,
          (SELECT group_concat(k.name || ': ' || (k.total_sessions-k.used_sessions) || ' sessão(ões) restante(s)', '; ') FROM pet_packages k WHERE k.pet_id=p.id AND k.status='active') AS pacotes
        FROM pet_pets p JOIN customers c ON c.id=p.customer_id WHERE p.company_id=? AND p.archived_at IS NULL AND (p.name LIKE ? OR c.name LIKE ? OR p.breed LIKE ?) LIMIT 20`, cid, `%${t}%`, `%${t}%`, `%${t}%`).map(p => ({ ...p, especie: Pt.SPECIES[p.species], species: undefined })) : undefined;
      return { data: day, atendimentos: at, doses_a_vencer_ou_vencidas: doses, ...(pets ? { pets } : {}) };
    } },
  { name: 'restaurante', perm: 'restaurant.view',
    description: 'Restaurante (BOUT Restaurant), valores em centavos: comandas abertas agora (mesa/balcão/delivery, total parcial, itens pendentes na cozinha) e, para quem fecha contas, faturamento de um período (padrão hoje) com número de comandas, ticket médio, por tipo, por forma de pagamento e itens mais vendidos.',
    input_schema: { type: 'object', properties: { de: { type: 'string', description: 'AAAA-MM-DD' }, ate: { type: 'string', description: 'AAAA-MM-DD' } } },
    run(ctx, i) {
      const R = require('./restaurant'), cid = ctx.company.id, t = R.today(), de = /^\d{4}-\d{2}-\d{2}$/.test(i.de || '') ? i.de : t, ate = /^\d{4}-\d{2}-\d{2}$/.test(i.ate || '') ? i.ate : t;
      const abertas = D.all("SELECT o.number AS comanda, o.kind, t.name AS mesa, o.customer_name AS cliente, (SELECT count(*) FROM rst_order_items i WHERE i.order_id=o.id AND i.kitchen_status IN ('new','preparing')) AS itens_na_cozinha, (SELECT COALESCE(sum(i.qty*(i.unit_cents+i.addons_cents)),0) FROM rst_order_items i WHERE i.order_id=o.id AND i.kitchen_status<>'canceled') AS consumo_centavos FROM rst_orders o LEFT JOIN rst_tables t ON t.id=o.table_id WHERE o.company_id=? AND o.status='open' ORDER BY o.opened_at LIMIT 60", cid)
        .map(o => ({ ...o, tipo: R.KIND[o.kind], kind: undefined }));
      if (!can(ctx, 'restaurant.close')) return { comandas_abertas: abertas };
      const a = [cid, de, ate], base = "FROM rst_orders o WHERE o.company_id=? AND o.status='closed' AND date(o.closed_at,'-3 hours') BETWEEN ? AND ?", tot = D.get(`SELECT count(*) n, COALESCE(sum(total_cents),0) v ${base}`, ...a);
      return { comandas_abertas: abertas, de, ate, comandas_fechadas: tot.n, faturamento_centavos: tot.v, ticket_medio_centavos: tot.n ? Math.round(tot.v / tot.n) : null,
        por_tipo: D.all(`SELECT kind, count(*) comandas, sum(total_cents) centavos ${base} GROUP BY kind`, ...a).map(r => ({ tipo: R.KIND[r.kind], comandas: r.comandas, centavos: r.centavos })),
        por_forma: D.all("SELECT p.method, sum(p.amount_cents) centavos FROM rst_payments p JOIN rst_orders o ON o.id=p.order_id WHERE o.company_id=? AND o.status='closed' AND date(o.closed_at,'-3 hours') BETWEEN ? AND ? GROUP BY p.method", ...a).map(r => ({ forma: R.METHODS[r.method], centavos: r.centavos })),
        mais_vendidos: D.all("SELECT i.name AS item, sum(i.qty) qtd, sum(i.qty*(i.unit_cents+i.addons_cents)) centavos FROM rst_order_items i JOIN rst_orders o ON o.id=i.order_id WHERE o.company_id=? AND o.status='closed' AND i.kitchen_status<>'canceled' AND date(o.closed_at,'-3 hours') BETWEEN ? AND ? GROUP BY i.name ORDER BY centavos DESC LIMIT 10", ...a) };
    } },
  { name: 'clinica', perm: 'health.finance',
    description: 'Clínica (BOUT Health), só números administrativos agregados e sem dados de pacientes: por profissional no período (padrão mês atual) a taxa de ocupação (%), taxa de ausência (%), sessões realizadas, faltas, receita e repasse (centavos); totais; pacientes cadastrados, retornos atrasados e atendimentos ainda sem registro.',
    input_schema: { type: 'object', properties: { de: { type: 'string', description: 'AAAA-MM-DD' }, ate: { type: 'string', description: 'AAAA-MM-DD' } } },
    run(ctx, i) {
      const H = require('./health'), t = H.today(), ate = /^\d{4}-\d{2}-\d{2}$/.test(i.ate || '') ? i.ate : t, de = /^\d{4}-\d{2}-\d{2}$/.test(i.de || '') ? i.de : ate.slice(0, 8) + '01';
      if (de > ate || Date.parse(ate) - Date.parse(de) > 370 * 864e5) return { erro: 'Período inválido (máximo de um ano)' };
      const r = H.indicators(ctx, de, ate), s = H.summary(ctx);
      return { de, ate, profissionais: r.rows.map(p => ({ profissional: p.name, ocupacao_pct: p.occupancy_pct, ausencia_pct: p.absence_pct, sessoes: p.attended, faltas: p.no_show, receita_centavos: p.revenue_cents, repasse_centavos: p.repasse_cents })),
        total: { ocupacao_pct: r.total.occupancy_pct, ausencia_pct: r.total.absence_pct, sessoes: r.total.attended, faltas: r.total.no_show, receita_centavos: r.total.revenue_cents, repasse_centavos: r.total.repasse_cents },
        pacientes_cadastrados: s.patients, retornos_atrasados: s.returns_late, atendimentos_sem_registro: s.to_register };
    } },
  { name: 'marketing', perm: 'marketing.view',
    description: 'Marketing (BOUT Marketing), valores em centavos: indicadores do período (padrão mês atual) por campanha e totais, calculados só com dados registrados (investimento, resultados informados e negócios do CRM ligados à campanha): investimento, leads, vendas, receita, CPL, CAC, ROAS, ROI (%), conversão (%), CTR (%), LTV médio por cliente (Finance); e publicações do calendário (próximos 14 dias, em aprovação e atrasadas). Indicador null = sem dados registrados, nunca estime.',
    input_schema: { type: 'object', properties: { de: { type: 'string', description: 'AAAA-MM-DD' }, ate: { type: 'string', description: 'AAAA-MM-DD' } } },
    run(ctx, i) {
      const Mk = require('./marketing'), cid = ctx.company.id, t = Mk.today(), ate = /^\d{4}-\d{2}-\d{2}$/.test(i.ate || '') ? i.ate : t, de = /^\d{4}-\d{2}-\d{2}$/.test(i.de || '') ? i.de : ate.slice(0, 8) + '01';
      const M = Mk.campaignMetrics(ctx, de, ate), camps = D.all('SELECT id, name, channel, status FROM mkt_campaigns WHERE company_id=? AND archived_at IS NULL', cid).map(c => ({ campanha: c.name, canal: Mk.CHANNELS[c.channel], situacao: c.status, ...M(c.id) }));
      const lim = new Date(Date.parse(t + 'T00:00:00Z') + 14 * 864e5).toISOString().slice(0, 10);
      const posts = D.all("SELECT title AS titulo, channel, status, planned_at AS quando FROM mkt_posts WHERE company_id=? AND archived_at IS NULL AND status NOT IN ('published','canceled') AND (status='review' OR substr(planned_at,1,10) <= ?) ORDER BY planned_at LIMIT 40", cid, lim)
        .map(p => ({ ...p, canal: Mk.CHANNELS[p.channel], situacao: Mk.PSTATUS[p.status], channel: undefined, status: undefined }));
      return { de, ate, total: Mk.sumAll(camps), campanhas: camps.filter(c => c.spend_cents || c.leads || c.sales || c.revenue_cents || c.situacao === 'active'), ltv: Mk.ltv(ctx), publicacoes: posts };
    } },
  { name: 'documentos', perm: 'documents.view',
    description: 'Documentos (BOUT Documents): rascunhos, enviados aguardando assinatura, documentos com prazo vencido e os que vencem nos próximos 30 dias (número, título, tipo e prazo). Não inclui o texto dos documentos.',
    input_schema: { type: 'object', properties: {} },
    run(ctx) { const s = require('./documents').summary(ctx); return { rascunhos: s.drafts, aguardando_assinatura: s.awaiting, prazo_vencido: s.late, vencem_em_30_dias: s.soon.map(d => ({ numero: d.number, titulo: d.title, tipo: d.kind_label, prazo: d.due_date })) }; } },
  { name: 'consultoria', perm: 'consulting.view',
    description: 'Consultoria BOUT (BOUT Consulting): consultorias incluídas no plano e quantas já foram usadas no período, próxima reunião, pedidos aguardando agendamento, metas (progresso, atrasadas), planos de ação (abertos, atrasados, % concluído), entregas e o último diagnóstico publicado (notas de 0 a 10 por área). Não inclui o texto das atas nem das mensagens.',
    input_schema: { type: 'object', properties: { de: { type: 'string', description: 'AAAA-MM-DD' }, ate: { type: 'string', description: 'AAAA-MM-DD' } } },
    run(ctx, i) {
      const Cs = require('./consulting'), t = Cs.today(), ate = /^\d{4}-\d{2}-\d{2}$/.test(i.ate || '') ? i.ate : t, de = /^\d{4}-\d{2}-\d{2}$/.test(i.de || '') ? i.de : ate.slice(0, 8) + '01';
      const r = Cs.report(ctx.company.id, de, ate), s = Cs.summary(ctx);
      return { de, ate, plano: s.quota, proxima_reuniao: s.next ? { quando: s.next.starts_at, formato: s.next.mode_label, assunto: s.next.topic } : null, pedidos_aguardando: s.requested,
        reunioes: { realizadas: r.meetings.done, ausencias: r.meetings.no_show, horas: r.meetings.hours }, metas: r.goals, acoes: r.actions, entregas_no_periodo: r.deliverables,
        diagnostico: r.diagnostic && { titulo: r.diagnostic.title, publicado_em: r.diagnostic.published_at, notas: Object.fromEntries(Object.entries(r.diagnostic.scores).map(([k, v]) => [Cs.AREAS[k], v.score])) } };
    } },
  { name: 'atendimento', perm: 'inbox.view',
    description: 'Central de atendimento (BOUT Inbox): conversas abertas, aguardando cliente, sem responsável, não lidas e resolvidas hoje; no período: conversas, resolvidas, tempo médio de primeira resposta e de resolução (minutos), mensagens recebidas e respondidas, por atendente, por origem (WhatsApp, telefone, presencial…) e por etiqueta. Não inclui o texto das mensagens.',
    input_schema: { type: 'object', properties: { de: { type: 'string', description: 'AAAA-MM-DD' }, ate: { type: 'string', description: 'AAAA-MM-DD' } } },
    run(ctx, i) {
      const Ib = require('./inbox'), t = Ib.today(), ate = /^\d{4}-\d{2}-\d{2}$/.test(i.ate || '') ? i.ate : t, de = /^\d{4}-\d{2}-\d{2}$/.test(i.de || '') ? i.de : ate.slice(0, 8) + '01';
      const s = Ib.summary(ctx), r = Ib.report(ctx.company.id, de, ate);
      return { agora: { abertas: s.open, aguardando_cliente: s.pending, sem_responsavel: s.unassigned, nao_lidas: s.unread, minhas: s.mine, resolvidas_hoje: s.resolved_today, canais_whatsapp_conectados: s.channels },
        periodo: { de, ate, conversas: r.conversations, resolvidas: r.resolved, primeira_resposta_media_min: r.first_response_min, resolucao_media_min: r.resolution_min, mensagens: r.messages,
          por_atendente: r.by_agent.map(a => ({ atendente: a.agent, conversas: a.conversations, resolvidas: a.resolved, primeira_resposta_media_min: a.frt })), por_origem: r.by_origin.map(o => ({ origem: o.label, conversas: o.conversations })), por_etiqueta: r.by_tag.map(x => ({ etiqueta: x.name, conversas: x.conversations })) } };
    } },
  { name: 'juridico', perm: 'legal.view',
    description: 'Solicitações jurídicas (BOUT Legal): abertas, propostas esperando decisão, aguardando a empresa, mensagens não lidas, prazos nos próximos 3 dias e a próxima data (prazo ou reunião). Não inclui o conteúdo sigiloso (detalhes, mensagens, arquivos). Não dê orientação jurídica: indique falar com o profissional responsável.',
    input_schema: { type: 'object', properties: {} },
    run(ctx) { const s = require('./legal').summary(ctx); return { abertas: s.open, propostas_esperando_decisao: s.proposals, aguardando_a_empresa: s.waiting_client, mensagens_nao_lidas: s.unread, prazos_em_3_dias: s.deadlines_soon,
      proxima_data: s.next && { tipo: s.next.kind === 'deadline' ? 'prazo' : 'reunião', descricao: s.next.title, quando: s.next.due_at, solicitacao: s.next.number } }; } },
  { name: 'contabilidade', perm: 'accounting.view',
    description: 'Relação com o contador (BOUT Accounting): se há contador conectado, guias pendentes e vencidas, obrigações nos próximos 7 dias e atrasadas, solicitações abertas, mensagens não lidas e a próxima obrigação. Não inclui o conteúdo de arquivos nem mensagens. Não dê orientação contábil ou tributária definitiva: indique o contador responsável.',
    input_schema: { type: 'object', properties: {} },
    run(ctx) { const s = require('./accounting').summary(ctx); return s.linked ? { contador_conectado: true, guias_pendentes: s.guides_pending, guias_vencidas: s.guides_overdue, obrigacoes_7_dias: s.obligations_soon, obrigacoes_atrasadas: s.obligations_late, solicitacoes_abertas: s.tickets_open, mensagens_nao_lidas: s.unread, proxima_obrigacao: s.next } : { contador_conectado: false, propostas_esperando_decisao: s.proposals }; } },
  { name: 'pagina_da_empresa', perm: 'website.view',
    description: 'Página pública da empresa (BOUT Website): se existe, se está publicada, se há alterações não publicadas, endereço, contatos novos e contatos recebidos nos últimos 30 dias.',
    input_schema: { type: 'object', properties: {} },
    run(ctx) { const s = require('./website').summary(ctx); return { criada: s.exists, publicada: s.published, alteracoes_nao_publicadas: s.changed, endereco: s.slug ? '/site/' + s.slug : null, contatos_novos: s.leads_new, contatos_30_dias: s.leads_30d }; } },
  { name: 'cursos', perm: 'academy.view',
    description: 'Cursos da pessoa no BOUT Academy: quantos começou e concluiu e qual curso continuar. Para conteúdo, sugira abrir a BOUT Academy.',
    input_schema: { type: 'object', properties: {} },
    run(ctx) { const s = require('./academy').summary(ctx); return { cursos_iniciados: s.started, cursos_concluidos: s.completed, continuar: s.continue && s.continue.title }; } },
  { name: 'lives', perm: 'live.view',
    description: 'Lives da BOUT (BOUT Live): se há uma live no ar agora e a próxima live agendada (título, data e hora, apresentador).',
    input_schema: { type: 'object', properties: {} },
    run(ctx) { const s = require('./live').summary(ctx); return { ao_vivo_agora: s.live && { titulo: s.live.title }, proxima: s.next && { titulo: s.next.title, quando: s.next.starts_at, apresentador: s.next.host } }; } },
  { name: 'vendas_online', perm: 'commerce.view',
    description: 'Vendas online e marketplaces (BOUT Commerce), valores em centavos e margens em centésimos de %: pedidos, faturamento, lucro real, margem, ticket médio, custos (comissões, taxas, fretes, impostos, embalagem, publicidade, custo dos produtos), cancelamentos, devoluções, resultado por canal e ranking de produtos. Padrão: últimos 30 dias.',
    input_schema: { type: 'object', properties: { de: { type: 'string', description: 'AAAA-MM-DD' }, ate: { type: 'string', description: 'AAAA-MM-DD' } } },
    run(ctx, i) {
      const t = new Date(Date.now() - 3 * 36e5).toISOString().slice(0, 10), ok = v => /^\d{4}-\d{2}-\d{2}$/.test(v || '');
      const ate = ok(i.ate) ? i.ate : t, de = ok(i.de) ? i.de : new Date(Date.parse(ate + 'T00:00:00Z') - 29 * 864e5).toISOString().slice(0, 10);
      const r = require('./commerce').report(ctx, de, ate), s = require('./commerce').summary(ctx);
      return { de, ate, pedidos: r.orders, faturamento_centavos: r.revenue_cents, lucro_centavos: r.profit_cents, margem_bp: r.margin_bp, ticket_medio_centavos: r.ticket_cents, custos_centavos: r.costs,
        cancelados: r.canceled, devolvidos: r.returned, por_canal: r.by_channel.map(c => ({ canal: c.name, pedidos: c.orders, faturamento_centavos: c.revenue_cents, lucro_centavos: c.profit_cents, margem_bp: c.margin_bp })),
        mais_vendidos: r.ranking.slice(0, 10).map(p => ({ produto: p.name, qtd: p.qty, faturamento_centavos: p.revenue_cents, lucro_centavos: p.profit_cents, margem_bp: p.margin_bp })),
        piores_margens: r.worst_margin.map(p => ({ produto: p.name, margem_bp: p.margin_bp })), agora: { pedidos_para_enviar: s.to_ship, aguardando_pagamento: s.pending_payment, sem_baixa_no_estoque: s.stock_pending } };
    } },
  { name: 'vendas_pdv', perm: 'pdv.manage',
    description: 'Vendas no balcão (BOUT PDV), valores em centavos e quantidades em milésimos: total vendido, número de vendas, ticket médio, descontos, devoluções, vendas por forma de pagamento, por vendedor (com comissão), por dia e produtos mais vendidos no período (padrão: mês atual).',
    input_schema: { type: 'object', properties: { de: { type: 'string', description: 'AAAA-MM-DD' }, ate: { type: 'string', description: 'AAAA-MM-DD' } } },
    run(ctx, i) {
      const t = new Date(Date.now() - 3 * 36e5).toISOString().slice(0, 10);
      const de = /^\d{4}-\d{2}-\d{2}$/.test(i.de || '') ? i.de : t.slice(0, 8) + '01', ate = /^\d{4}-\d{2}-\d{2}$/.test(i.ate || '') ? i.ate : t;
      const cid = ctx.company.id, a = [cid, de, ate], base = "FROM pdv_sales s WHERE s.company_id=? AND s.status='completed' AND date(s.created_at,'-3 hours') BETWEEN ? AND ?";
      const tot = D.get(`SELECT count(*) n, COALESCE(sum(total_cents),0) v, COALESCE(sum(discount_cents),0) d ${base}`, ...a);
      return { de, ate, vendas: tot.n, total_centavos: tot.v, descontos_centavos: tot.d, ticket_medio_centavos: tot.n ? Math.round(tot.v / tot.n) : null,
        por_forma: D.all(`SELECT p.method AS forma, sum(p.amount_cents) AS centavos FROM pdv_payments p JOIN pdv_sales s ON s.id=p.sale_id WHERE s.company_id=? AND s.status='completed' AND date(s.created_at,'-3 hours') BETWEEN ? AND ? GROUP BY p.method`, ...a),
        por_vendedor: D.all(`SELECT u.name AS vendedor, count(*) vendas, sum(s.total_cents) centavos, sum(s.total_cents*s.commission_bp/10000) comissao_centavos FROM pdv_sales s LEFT JOIN users u ON u.id=s.seller_user_id WHERE s.company_id=? AND s.status='completed' AND date(s.created_at,'-3 hours') BETWEEN ? AND ? GROUP BY s.seller_user_id`, ...a),
        mais_vendidos: D.all(`SELECT i.description AS produto, sum(i.qty_m - i.returned_m) qtd_m, sum(i.total_cents) centavos FROM pdv_sale_items i JOIN pdv_sales s ON s.id=i.sale_id WHERE s.company_id=? AND s.status='completed' AND date(s.created_at,'-3 hours') BETWEEN ? AND ? GROUP BY i.product_id ORDER BY centavos DESC LIMIT 10`, ...a) };
    } },
  { name: 'calcular', perm: null,
    description: 'Calcula uma expressão matemática com precisão. SEMPRE use para qualquer conta (somas, médias, porcentagens, margem, lucro, comparações). Aceita + - * / ( ) ^ e % (10% = 0,1). Use ponto ou vírgula como decimal.',
    input_schema: { type: 'object', properties: { expressao: { type: 'string', description: 'Ex.: (1500-900)/1500*100' } }, required: ['expressao'] },
    run(ctx, i) { return { expressao: i.expressao, resultado: calc(i.expressao) }; } },
];
const MODULE_OF = { 'customers.view': 'customers', 'tasks.view': 'tasks', 'my_day.view': 'my_day', 'finance.view': 'finance', 'schedule.view': 'schedule', 'crm.view': 'crm', 'stock.view': 'stock', 'pdv.manage': 'pdv', 'operations.view': 'operations', 'projects.view': 'projects', 'people.view': 'people', 'pet.view': 'pet', 'barber.view': 'barber', 'restaurant.view': 'restaurant', 'health.finance': 'health', 'marketing.view': 'marketing', 'consulting.view': 'consulting', 'documents.view': 'documents', 'inbox.view': 'inbox', 'legal.view': 'legal', 'accounting.view': 'accounting', 'website.view': 'website', 'academy.view': 'academy', 'live.view': 'live', 'commerce.view': 'commerce' };
const toolsFor = ctx => TOOLS.filter(t => !t.perm || (can(ctx, t.perm) && ctx.modules.active.has(MODULE_OF[t.perm])));

function systemPrompt(ctx, tools) {
  const mods = [...ctx.modules.active].join(', ');
  return `Você é a BOUT IA, assistente do BOUT Business (sistema de gestão da BOUT Marketing & Consulting).
Responda sempre em português do Brasil, de forma curta, clara e prática, para alguém que não é técnico.
Empresa: ${ctx.company.name}. Pessoa: ${ctx.user.name} (${ctx.membership.role_name}). Hoje é ${today().split('-').reverse().join('/')} (horário de Brasília).
Módulos ativos: ${mods || 'nenhum'}. Ferramentas que você pode usar: ${tools.map(t => t.name).join(', ')}.
Regras:
- Use SOMENTE dados obtidos pelas ferramentas. Nunca invente números, nomes, datas ou valores.
- Para QUALQUER conta, use a ferramenta "calcular" e mostre o resultado dela.
- Se a pergunta for sobre algo que ainda não existe no app (por exemplo, um módulo que não aparece nas ferramentas) ou que a pessoa não tem permissão de ver, diga isso com honestidade e explique o que você consegue responder hoje.
- Você só consulta e explica. Não diga que criou, alterou ou apagou nada.
- Valores em reais no formato R$ 1.234,56. Datas no formato dd/mm/aaaa.`;
}

async function anthropic(body) {
  const c = cfg();
  let r;
  try {
    r = await fetch(c.base + '/v1/messages', { method: 'POST', headers: { 'x-api-key': c.key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' }, body: JSON.stringify({ model: c.model, max_tokens: 1024, ...body }), signal: AbortSignal.timeout(60000) });
  } catch (e) { fail(502, 'A BOUT IA não respondeu agora. Tente de novo em instantes (nenhum crédito foi usado).'); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) { console.error('[ai]', r.status, data.error && data.error.message); fail(502, 'A BOUT IA está indisponível no momento. Nenhum crédito foi usado.'); }
  return data;
}

// Executa a conversa com ferramentas (máx. 6 rodadas). Retorna texto final, ferramentas usadas e tokens.
async function answer(ctx, history, question) {
  const tools = toolsFor(ctx);
  const messages = [...history, { role: 'user', content: question }];
  const used = []; let tin = 0, tout = 0;
  for (let round = 0; round < 6; round++) {
    const res = await anthropic({ system: systemPrompt(ctx, tools), tools: tools.map(({ name, description, input_schema }) => ({ name, description, input_schema })), messages });
    tin += (res.usage && res.usage.input_tokens) || 0; tout += (res.usage && res.usage.output_tokens) || 0;
    const content = Array.isArray(res.content) ? res.content : [];
    const calls = content.filter(b => b.type === 'tool_use');
    if (res.stop_reason !== 'tool_use' || !calls.length) {
      const text = content.filter(b => b.type === 'text').map(b => b.text).join('\n').trim();
      if (!text) fail(502, 'A BOUT IA não conseguiu responder. Nenhum crédito foi usado.');
      return { text: text.slice(0, 8000), used, tin, tout };
    }
    messages.push({ role: 'assistant', content });
    const results = calls.map(call => {
      const tool = tools.find(t => t.name === call.name);
      let out, isError = false;
      try { if (!tool) throw new Error('Ferramenta não disponível para esta pessoa'); out = tool.run(ctx, call.input || {}); used.push(call.name); }
      catch (e) { out = { erro: e.message }; isError = true; }
      return { type: 'tool_result', tool_use_id: call.id, content: JSON.stringify(out).slice(0, 20000), ...(isError ? { is_error: true } : {}) };
    });
    messages.push({ role: 'user', content: results });
  }
  fail(502, 'A pergunta ficou complexa demais. Tente dividir em partes (nenhum crédito foi usado).');
}

/* ---------- leitura de documento (foto ou PDF) ---------- */
// Lê o arquivo e devolve os campos para o formulário. Gasta 1 crédito só quando a leitura dá certo.
const SCAN_TOOL = { name: 'dados_do_documento', description: 'Registra os dados lidos do documento. Deixe vazio o que não estiver escrito nele.',
  input_schema: { type: 'object', properties: {
    titulo: { type: 'string', description: 'Tipo e assunto curto, ex.: "Nota fiscal de serviço", "Contrato de locação", "Boleto de energia"' },
    categoria: { type: 'string', enum: ['contract', 'proposal', 'quote', 'receipt', 'company', 'other'], description: 'contract=contrato; proposal=proposta; quote=orçamento; receipt=comprovante, recibo, nota fiscal, boleto pago; company=documento da empresa (alvará, contrato social, certidão); other=outro' },
    data_documento: { type: 'string', description: 'Data de emissão ou assinatura, AAAA-MM-DD' },
    vencimento: { type: 'string', description: 'Data de vencimento/validade, AAAA-MM-DD' },
    emitente: { type: 'string', description: 'Quem emitiu ou a outra parte (nome da empresa ou pessoa)' },
    numero: { type: 'string', description: 'Número do documento (nota, contrato, boleto)' },
    valor_centavos: { type: 'integer', description: 'Valor total em centavos (R$ 1.234,56 = 123456)' },
    resumo: { type: 'string', description: 'Resumo objetivo em até 3 frases, em português' } }, required: ['titulo', 'categoria'] } };
const SCAN_MIMES = /^(image\/(png|jpeg|webp|gif)|application\/pdf)$/;
const isoDate = s => (typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s)) ? s : null);
// Usos da IA fora do chat (leitura de documento, ideias de conteúdo): 1 crédito por resultado entregue.
function checkCredits(ctx, what) {
  const cr = credits(ctx.company.id);
  if (cr.left <= 0) fail(402, cr.limit ? `Os créditos da BOUT IA deste mês acabaram (${cr.limit}). Eles renovam em ${cr.renews}.` : `Seu plano não inclui créditos da BOUT IA para ${what}.`);
}
function spendCredit(ctx, feature, res) {
  D.tx(() => {
    if (usedOf(ctx.company.id) >= limitOf(ctx.company.id)) fail(402, 'Os créditos da BOUT IA deste mês acabaram.');
    D.run('INSERT INTO ai_usage (id, company_id, user_id, feature, tokens_in, tokens_out, created_at) VALUES (?,?,?,?,?,?,?)', D.uuid(), ctx.company.id, ctx.user.id, feature,
      (res.usage && res.usage.input_tokens) || 0, (res.usage && res.usage.output_tokens) || 0, D.now());
  });
}
// Funcionário IA: 1 crédito por conversa atendida no dia (sem pessoa logada). Devolve false se acabaram.
function spendAgent(companyId, tin, tout) {
  return D.tx(() => {
    if (usedOf(companyId) >= limitOf(companyId)) return false;
    D.run("INSERT INTO ai_usage (id, company_id, user_id, feature, tokens_in, tokens_out, created_at) VALUES (?,?,NULL,'agent',?,?,?)", D.uuid(), companyId, tin || 0, tout || 0, D.now());
    return true;
  });
}
const toolInput = res => { const u = (Array.isArray(res.content) ? res.content : []).find(b => b.type === 'tool_use'); return u && u.input && typeof u.input === 'object' ? u.input : null; };

async function scanDocument(ctx, mime, data) {
  if (!configured()) fail(503, 'A leitura automática usa a BOUT IA, que ainda não foi configurada neste servidor. Preencha os dados à mão.');
  if (!SCAN_MIMES.test(mime)) fail(400, 'Para ler automaticamente, envie uma foto (JPG, PNG, WEBP) ou um PDF');
  rateLimit('scan:' + ctx.user.id, 10, 6e4);
  checkCredits(ctx, 'a leitura automática');
  const file = mime === 'application/pdf' ? { type: 'document', source: { type: 'base64', media_type: mime, data } } : { type: 'image', source: { type: 'base64', media_type: mime, data } };
  const res = await anthropic({ max_tokens: 800, tools: [SCAN_TOOL], tool_choice: { type: 'tool', name: SCAN_TOOL.name },
    system: `Você lê documentos de empresas brasileiras (notas fiscais, boletos, contratos, recibos, alvarás, certidões). Hoje é ${today()}. Copie só o que está escrito no documento; não invente dados. Se a imagem não for um documento ou estiver ilegível, use titulo "Ilegível".`,
    messages: [{ role: 'user', content: [file, { type: 'text', text: 'Leia este documento e registre os dados.' }] }] });
  const i = toolInput(res);
  if (!i) fail(502, 'Não foi possível ler o documento. Nenhum crédito foi usado.');
  const s = (v, n) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : null);
  if (/^ileg[ií]vel$/i.test(String(i.titulo || '').trim())) fail(422, 'Não deu para ler o documento. Tire outra foto com boa luz, de frente e sem cortar as bordas. Nenhum crédito foi usado.');
  const v = Number(i.valor_centavos);
  const out = { title: s(i.titulo, 160), category: ['contract', 'proposal', 'quote', 'receipt', 'company', 'other'].includes(i.categoria) ? i.categoria : 'other',
    doc_date: isoDate(i.data_documento), due_date: isoDate(i.vencimento), party: s(i.emitente, 160), ref_number: s(i.numero, 60),
    amount_cents: Number.isInteger(v) && v >= 0 && v < 1e13 ? v : null, summary: s(i.resumo, 1000) };
  spendCredit(ctx, 'doc_scan', res);
  return { fields: out, credits: credits(ctx.company.id) };
}

/* ---------- ideias e roteiros de vídeo a partir do CRM (BOUT Marketing) ---------- */
const IDEAS_TOOL = { name: 'ideias_de_conteudo', description: 'Registra as ideias de conteúdo com roteiro pronto para gravar.',
  input_schema: { type: 'object', properties: { ideias: { type: 'array', minItems: 1, maxItems: 5, items: { type: 'object', properties: {
    titulo: { type: 'string', description: 'Nome curto da ideia' },
    formato: { type: 'string', enum: ['reels', 'video', 'story', 'carousel', 'post'] },
    canal: { type: 'string', enum: ['instagram', 'tiktok', 'youtube', 'facebook', 'linkedin', 'whatsapp'] },
    por_que: { type: 'string', description: 'Qual dado do CRM motivou a ideia (1 frase)' },
    gancho: { type: 'string', description: 'Frase dos primeiros 3 segundos' },
    roteiro: { type: 'string', description: 'Roteiro por cenas, com o que mostrar e o que falar, e duração aproximada' },
    legenda: { type: 'string', description: 'Legenda com chamada para ação' } }, required: ['titulo', 'formato', 'canal', 'por_que', 'gancho', 'roteiro', 'legenda'] } } }, required: ['ideias'] } };
async function contentIdeas(ctx, insights, opts) {
  if (!configured()) fail(503, 'As ideias com IA usam a BOUT IA, que ainda não foi configurada neste servidor.');
  rateLimit('ideas:' + ctx.user.id, 6, 6e4);
  checkCredits(ctx, 'ideias de conteúdo');
  const res = await anthropic({ max_tokens: 4000, tools: [IDEAS_TOOL], tool_choice: { type: 'tool', name: IDEAS_TOOL.name },
    system: `Você é estrategista de conteúdo para pequenas empresas brasileiras. Crie ideias de vídeo curtas, práticas e fáceis de gravar com celular, em português do Brasil.
Baseie cada ideia nos dados reais do CRM da empresa (o que mais vende, de onde vêm os clientes, por que negócios são perdidos, dúvidas e objeções). Não invente números, depoimentos ou resultados; se faltar dado, faça ideias que ajudem a vender o que a empresa já vende.
Cada roteiro: gancho forte, 3 a 6 cenas com o que mostrar e o que falar, e chamada para ação. Hoje é ${today()}.`,
    messages: [{ role: 'user', content: `Empresa: ${ctx.company.name}${ctx.company.segment ? ` (segmento: ${ctx.company.segment})` : ''}.
Dados do CRM (últimos 90 dias):\n${JSON.stringify(insights)}\n
Quero ${opts.count} ideias${opts.focus ? ` com foco em: ${opts.focus}` : ''}${opts.channel ? `, para ${opts.channel}` : ''}${opts.format ? `, no formato ${opts.format}` : ''}.` }] });
  const i = toolInput(res), list = i && Array.isArray(i.ideias) ? i.ideias : [];
  const s = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
  const ideas = list.slice(0, 5).map(x => ({ title: s(x.titulo, 160), format: ['reels', 'video', 'story', 'carousel', 'post'].includes(x.formato) ? x.formato : 'reels',
    channel: ['instagram', 'tiktok', 'youtube', 'facebook', 'linkedin', 'whatsapp'].includes(x.canal) ? x.canal : 'instagram', why: s(x.por_que, 400), hook: s(x.gancho, 300),
    script: s(x.roteiro, 6000), caption: s(x.legenda, 2000) })).filter(x => x.title && x.script);
  if (!ideas.length) fail(502, 'A BOUT IA não conseguiu criar as ideias agora. Nenhum crédito foi usado.');
  spendCredit(ctx, 'mkt_ideas', res);
  return { ideas, credits: credits(ctx.company.id) };
}

/* ---------- rotas ---------- */
function register(on) {
  const convOf = (ctx, id) => { const c = D.get('SELECT * FROM ai_conversations WHERE id=? AND company_id=? AND user_id=? AND archived_at IS NULL', id, ctx.company.id, ctx.user.id); if (!c) fail(404, 'Conversa não encontrada'); return c; };

  on('GET', '/ai', ctx => {
    need(ctx, 'ai.use');
    return { configured: configured(), credits: credits(ctx.company.id), tools: toolsFor(ctx).map(t => t.name),
      conversations: D.all('SELECT id, title, updated_at FROM ai_conversations WHERE company_id=? AND user_id=? AND archived_at IS NULL ORDER BY updated_at DESC LIMIT 30', ctx.company.id, ctx.user.id) };
  });
  on('GET', '/ai/conversations/:id', (ctx, req, P) => {
    need(ctx, 'ai.use');
    const c = convOf(ctx, P.id);
    return { id: c.id, title: c.title, messages: D.all('SELECT id, role, content, tools_used, created_at FROM ai_messages WHERE conversation_id=? ORDER BY created_at, rowid', c.id)
      .map(m => ({ ...m, tools_used: m.tools_used ? JSON.parse(m.tools_used) : [] })) };
  });
  on('POST', '/ai/conversations/:id/archive', (ctx, req, P) => {
    need(ctx, 'ai.use');
    const c = convOf(ctx, P.id);
    D.run('UPDATE ai_conversations SET archived_at=?, updated_at=? WHERE id=?', D.now(), D.now(), c.id);
    return { ok: true };
  });
  on('POST', '/ai/ask', async (ctx, req) => {
    need(ctx, 'ai.use');
    if (!configured()) fail(503, 'A BOUT IA ainda não foi configurada neste servidor.');
    rateLimit('ai:' + ctx.user.id, 20, 6e4);
    const b = await readJson(req);
    const question = V.str(b.question, { name: 'Pergunta', required: true, min: 2, max: 2000 });
    const cr = credits(ctx.company.id);
    if (cr.left <= 0) fail(402, `Os créditos da BOUT IA deste mês acabaram (${cr.limit} perguntas). Eles renovam em ${cr.renews}.`);
    const conv = b.conversationId ? convOf(ctx, String(b.conversationId)) : null;
    const history = conv ? D.all('SELECT role, content FROM ai_messages WHERE conversation_id=? ORDER BY created_at DESC, rowid DESC LIMIT 10', conv.id).reverse().map(m => ({ role: m.role, content: m.content })) : [];
    const r = await answer(ctx, history, question);
    // Grava só depois da resposta: o crédito é consumido apenas por pergunta respondida
    const out = D.tx(() => {
      if (usedOf(ctx.company.id) >= limitOf(ctx.company.id)) fail(402, 'Os créditos da BOUT IA deste mês acabaram.');
      const t = D.now(); let cid = conv && conv.id;
      if (!cid) { cid = D.uuid(); D.run('INSERT INTO ai_conversations (id, company_id, user_id, title, created_at, updated_at) VALUES (?,?,?,?,?,?)', cid, ctx.company.id, ctx.user.id, question.replace(/\s+/g, ' ').slice(0, 80), t, t); }
      else D.run('UPDATE ai_conversations SET updated_at=? WHERE id=?', t, cid);
      D.run('INSERT INTO ai_messages (id, company_id, conversation_id, user_id, role, content, counted, created_at) VALUES (?,?,?,?,?,?,1,?)', D.uuid(), ctx.company.id, cid, ctx.user.id, 'user', question, t);
      const aid = D.uuid();
      D.run('INSERT INTO ai_messages (id, company_id, conversation_id, user_id, role, content, counted, tools_used, tokens_in, tokens_out, created_at) VALUES (?,?,?,?,?,?,0,?,?,?,?)',
        aid, ctx.company.id, cid, ctx.user.id, 'assistant', r.text, JSON.stringify([...new Set(r.used)]), r.tin, r.tout, new Date(Date.now() + 1).toISOString());
      return { conversationId: cid, message: { id: aid, role: 'assistant', content: r.text, tools_used: [...new Set(r.used)] } };
    });
    return { ...out, credits: credits(ctx.company.id) };
  });

  // Painel BOUT: créditos sob medida por empresa (Enterprise ou ajuste comercial)
  on('PUT', '/admin/companies/:id/ai-limit', async (ctx, req, P) => {
    if (!ctx.user.is_platform_admin) fail(403, 'Área exclusiva da equipe BOUT');
    const co = D.get('SELECT id, ai_monthly_limit FROM companies WHERE id=?', P.id); if (!co) fail(404, 'Empresa não encontrada');
    const b = await readJson(req);
    let v = null;
    if (b.limit !== null && b.limit !== '' && b.limit !== undefined) { v = Number(b.limit); if (!Number.isInteger(v) || v < 0 || v > 100000) fail(400, 'Informe um número de perguntas entre 0 e 100.000, ou deixe vazio para usar o do plano'); }
    D.run('UPDATE companies SET ai_monthly_limit=?, updated_at=? WHERE id=?', v, D.now(), co.id);
    audit.log({ companyId: co.id, userId: ctx.user.id, action: 'ai_limit', entity: 'company', entityId: co.id, ip: ipOf(req), changes: { ai_monthly_limit: [co.ai_monthly_limit, v] } });
    return { ok: true, credits: credits(co.id) };
  });
}

module.exports = { register, credits, calc, configured, scanDocument, contentIdeas, anthropic, spendAgent, checkCredits, spendCredit, toolInput };
