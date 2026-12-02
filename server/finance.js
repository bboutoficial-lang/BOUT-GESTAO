'use strict';
// BOUT Finance: contas a pagar e a receber, contas bancárias/caixa/cartão, categorias, centros de custo,
// parcelamentos, recorrências, transferências, metas, fluxo de caixa (realizado + projetado) e DRE gerencial.
// Regras: dinheiro em centavos; nada é apagado (lançamento cancelado fica no histórico); tudo filtrado por empresa.
const crypto = require('crypto');
const D = require('./db');
const { fail, readJson, ipOf, V } = require('./http');
const { can, need } = require('./access');
const audit = require('./audit');

const TZ = -3 * 36e5;
const today = () => new Date(Date.now() + TZ).toISOString().slice(0, 10);
const LOG = (ctx, req, action, entity, id, changes) => audit.log({ companyId: ctx.company.id, userId: ctx.user.id, action, entity, entityId: id, changes, ip: ipOf(req) });
const qs = req => new URL(req.url, 'http://x').searchParams;
const isDate = v => /^\d{4}-\d{2}-\d{2}$/.test(v || '') && !isNaN(Date.parse(v + 'T00:00:00Z'));
const isMonth = v => /^\d{4}-(0[1-9]|1[0-2])$/.test(v || '');
const monthRange = m => { const [y, mo] = m.split('-').map(Number); const last = new Date(Date.UTC(y, mo, 0)).getUTCDate(); return [`${m}-01`, `${m}-${String(last).padStart(2, '0')}`]; };
// Soma meses mantendo o dia (31/01 + 1 mês = 28 ou 29/02)
function addMonths(date, n) {
  const [y, m, d] = date.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(d, last));
  return t.toISOString().slice(0, 10);
}
const addDays = (date, n) => new Date(Date.parse(date + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);

function cents(v, name = 'Valor', { allowZero = false, allowNegative = false } = {}) {
  if (v === undefined || v === null || v === '') fail(400, `${name} é obrigatório`);
  const n = typeof v === 'number' ? v : Number(String(v).trim());
  if (!Number.isInteger(n)) fail(400, `${name} inválido`);
  if (!allowNegative && n < 0) fail(400, `${name} não pode ser negativo`);
  if (!allowZero && n === 0) fail(400, `${name} precisa ser maior que zero`);
  if (Math.abs(n) > 100000000000) fail(400, `${name} muito alto`);
  return n;
}
const optDate = (v, name) => (v === undefined || v === null || v === '' ? null : V.date(v, name));

/* ---------- estrutura padrão (criada na primeira vez que a empresa usa o módulo) ---------- */
const DEFAULT_CATEGORIES = [
  ['income', 'Vendas de produtos', null], ['income', 'Prestação de serviços', null], ['income', 'Outras receitas', null],
  ['expense', 'Custo das mercadorias vendidas', 'variable'], ['expense', 'Impostos sobre vendas', 'variable'], ['expense', 'Comissões', 'variable'],
  ['expense', 'Taxas de cartão e marketplaces', 'variable'], ['expense', 'Fretes e entregas', 'variable'],
  ['expense', 'Aluguel', 'fixed'], ['expense', 'Salários e encargos', 'fixed'], ['expense', 'Pró-labore', 'fixed'],
  ['expense', 'Energia, água e internet', 'fixed'], ['expense', 'Marketing e anúncios', 'fixed'], ['expense', 'Softwares e sistemas', 'fixed'],
  ['expense', 'Contabilidade', 'fixed'], ['expense', 'Outras despesas', 'fixed'],
];
function ensureSetup(ctx) {
  const cid = ctx.company.id;
  if (D.get('SELECT 1 FROM fin_accounts WHERE company_id=? LIMIT 1', cid) && D.get('SELECT 1 FROM fin_categories WHERE company_id=? LIMIT 1', cid)) return;
  D.tx(() => {
    const t = D.now();
    if (!D.get('SELECT 1 FROM fin_accounts WHERE company_id=? LIMIT 1', cid))
      D.run('INSERT INTO fin_accounts (id, company_id, name, kind, opening_balance_cents, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)', D.uuid(), cid, 'Caixa', 'cash', 0, ctx.user.id, t, t);
    if (!D.get('SELECT 1 FROM fin_categories WHERE company_id=? LIMIT 1', cid))
      for (const [kind, name, nature] of DEFAULT_CATEGORIES)
        D.run('INSERT OR IGNORE INTO fin_categories (id, company_id, kind, name, nature, created_at, updated_at) VALUES (?,?,?,?,?,?,?)', D.uuid(), cid, kind, name, nature, t, t);
  });
}

/* ---------- consultas ---------- */
const STATUS_SQL = `CASE WHEN e.canceled_at IS NOT NULL THEN 'canceled' WHEN e.paid_date IS NOT NULL THEN 'paid' WHEN e.due_date < ? THEN 'overdue' ELSE 'pending' END`;
function balances(cid, until = null) {
  const cond = until ? ' AND paid_date <= ?' : '', tcond = until ? ' AND date <= ?' : '';
  const ua = until ? [until] : [];
  return D.all(`SELECT a.id, a.name, a.kind, a.opening_balance_cents, a.archived_at,
      a.opening_balance_cents
      + COALESCE((SELECT sum(CASE kind WHEN 'income' THEN amount_cents ELSE -amount_cents END) FROM fin_entries WHERE company_id=a.company_id AND account_id=a.id AND paid_date IS NOT NULL AND canceled_at IS NULL${cond}),0)
      - COALESCE((SELECT sum(amount_cents) FROM fin_transfers WHERE company_id=a.company_id AND from_account_id=a.id AND canceled_at IS NULL${tcond}),0)
      + COALESCE((SELECT sum(amount_cents) FROM fin_transfers WHERE company_id=a.company_id AND to_account_id=a.id AND canceled_at IS NULL${tcond}),0) AS balance_cents
    FROM fin_accounts a WHERE a.company_id=? ORDER BY a.archived_at IS NOT NULL, a.name COLLATE NOCASE`, ...ua, ...ua, ...ua, cid);
}
function monthSummary(cid, month) {
  const [a, b] = monthRange(month), t = today();
  const sum = (sql, ...args) => D.get(`SELECT COALESCE(sum(amount_cents),0) v, count(*) n FROM fin_entries WHERE company_id=? AND canceled_at IS NULL AND ${sql}`, cid, ...args);
  const side = kind => ({
    forecast_cents: sum('kind=? AND due_date BETWEEN ? AND ?', kind, a, b).v,                 // previsto (vencimento no mês)
    realized_cents: sum('kind=? AND paid_date BETWEEN ? AND ?', kind, a, b).v,                // realizado (pago/recebido no mês)
    pending_cents: sum('kind=? AND paid_date IS NULL AND due_date BETWEEN ? AND ?', kind, a, b).v,
    overdue: sum('kind=? AND paid_date IS NULL AND due_date < ?', kind, t),                   // vencidos (qualquer mês)
  });
  const income = side('income'), expense = side('expense');
  income.overdue_cents = income.overdue.v; income.overdue_count = income.overdue.n; delete income.overdue;
  expense.overdue_cents = expense.overdue.v; expense.overdue_count = expense.overdue.n; delete expense.overdue;
  const goal = D.get('SELECT revenue_goal_cents, expense_limit_cents FROM fin_goals WHERE company_id=? AND month=?', cid, month);
  return { month, from: a, to: b, today: t, income, expense,
    result_realized_cents: income.realized_cents - expense.realized_cents,
    result_forecast_cents: income.forecast_cents - expense.forecast_cents,
    goal: goal || { revenue_goal_cents: null, expense_limit_cents: null } };
}
function dre(cid, from, to, basis) {
  const col = basis === 'cash' ? 'e.paid_date' : 'e.competence_date';
  const rows = D.all(`SELECT e.kind, c.id AS category_id, COALESCE(c.name, 'Sem categoria') AS category, c.nature, sum(e.amount_cents) v
    FROM fin_entries e LEFT JOIN fin_categories c ON c.id=e.category_id
    WHERE e.company_id=? AND e.canceled_at IS NULL AND ${col} BETWEEN ? AND ?
    GROUP BY e.kind, c.id ORDER BY v DESC`, cid, from, to);
  const pick = f => rows.filter(f).map(r => ({ category_id: r.category_id, category: r.category, cents: r.v }));
  const income = pick(r => r.kind === 'income'), variable = pick(r => r.kind === 'expense' && r.nature === 'variable'), fixed = pick(r => r.kind === 'expense' && r.nature !== 'variable');
  const tot = l => l.reduce((s, x) => s + x.cents, 0);
  const revenue = tot(income), varc = tot(variable), fixc = tot(fixed), mc = revenue - varc, result = mc - fixc;
  // Ponto de equilíbrio: faturamento necessário para cobrir as despesas fixas com a margem de contribuição atual
  const mcRatio = revenue > 0 ? mc / revenue : null;
  return { from, to, basis, income, variable, fixed, revenue_cents: revenue, variable_cents: varc, contribution_margin_cents: mc,
    contribution_margin_pct: revenue > 0 ? Math.round((mc / revenue) * 10000) / 100 : null, fixed_cents: fixc, result_cents: result,
    result_pct: revenue > 0 ? Math.round((result / revenue) * 10000) / 100 : null,
    break_even_cents: mcRatio && mcRatio > 0 ? Math.round(fixc / mcRatio) : null };
}
function cashflow(cid, from, to, group) {
  const t = today();
  const key = group === 'month' ? 'substr(d,1,7)' : 'd';
  // realizado: pagamentos/recebimentos efetivos; projetado: em aberto pela data de vencimento (atrasados contam em "hoje")
  const real = D.all(`SELECT ${key} k, sum(CASE kind WHEN 'income' THEN v ELSE 0 END) inc, sum(CASE kind WHEN 'expense' THEN v ELSE 0 END) exp FROM
    (SELECT paid_date d, kind, amount_cents v FROM fin_entries WHERE company_id=? AND canceled_at IS NULL AND paid_date BETWEEN ? AND ?) GROUP BY k`, cid, from, to);
  const proj = D.all(`SELECT ${key} k, sum(CASE kind WHEN 'income' THEN v ELSE 0 END) inc, sum(CASE kind WHEN 'expense' THEN v ELSE 0 END) exp FROM
    (SELECT CASE WHEN due_date < ? THEN ? ELSE due_date END d, kind, amount_cents v FROM fin_entries WHERE company_id=? AND canceled_at IS NULL AND paid_date IS NULL) WHERE d BETWEEN ? AND ? GROUP BY k`, t, t, cid, from, to);
  const R = new Map(real.map(r => [r.k, r])), P = new Map(proj.map(r => [r.k, r]));
  let startBalance = balances(cid, addDays(from, -1)).reduce((s, a) => s + a.balance_cents, 0);
  // Período no futuro: o que está em aberto antes do início (inclusive atrasados) já entra no saldo inicial projetado
  if (from > t) startBalance += D.get(`SELECT COALESCE(sum(CASE kind WHEN 'income' THEN amount_cents ELSE -amount_cents END),0) v FROM fin_entries
    WHERE company_id=? AND canceled_at IS NULL AND paid_date IS NULL AND due_date < ?`, cid, from).v;
  const keys = [];
  if (group === 'month') { for (let m = from.slice(0, 7); m <= to.slice(0, 7); m = addMonths(m + '-01', 1).slice(0, 7)) keys.push(m); }
  else for (let d = from; d <= to; d = addDays(d, 1)) keys.push(d);
  let bal = startBalance;
  const rows = keys.map(k => {
    const r = R.get(k) || { inc: 0, exp: 0 }, p = P.get(k) || { inc: 0, exp: 0 };
    bal += r.inc - r.exp + p.inc - p.exp;
    return { key: k, income_cents: r.inc, expense_cents: r.exp, projected_income_cents: p.inc, projected_expense_cents: p.exp, balance_cents: bal };
  });
  return { from, to, group, today: t, start_balance_cents: startBalance, rows };
}

/* ---------- validações ---------- */
function own(table, id, cid, label) {
  if (!id) return null;
  if (!D.get(`SELECT 1 FROM ${table} WHERE id=? AND company_id=?`, id, cid)) fail(400, `${label} inválido(a)`);
  return id;
}
function readEntry(ctx, b, old) {
  const cid = ctx.company.id;
  const o = {
    kind: V.oneOf(b.kind, ['income', 'expense'], 'Tipo', old && old.kind),
    description: V.str(b.description, { name: 'Descrição', required: true, max: 200 }),
    amount_cents: cents(b.amount_cents, 'Valor'),
    due_date: V.date(b.due_date, 'Vencimento') || fail(400, 'Vencimento é obrigatório'),
    competence_date: optDate(b.competence_date, 'Competência'),
    account_id: own('fin_accounts', b.account_id || null, cid, 'Conta'),
    category_id: own('fin_categories', b.category_id || null, cid, 'Categoria'),
    cost_center_id: own('fin_cost_centers', b.cost_center_id || null, cid, 'Centro de custo'),
    customer_id: own('customers', b.customer_id || null, cid, 'Cliente'),
    unit_id: own('units', b.unit_id || null, cid, 'Unidade'),
    document: V.str(b.document, { name: 'Documento', max: 60 }),
    notes: V.str(b.notes, { name: 'Observações', max: 2000 }),
  };
  if (!o.competence_date) o.competence_date = o.due_date;
  if (o.category_id) { const c = D.get('SELECT kind FROM fin_categories WHERE id=?', o.category_id); if (c.kind !== o.kind) fail(400, 'A categoria não combina com o tipo do lançamento'); }
  return o;
}
function readPayment(ctx, b, entry) {
  const paid_date = V.date(b.paid_date, 'Data do pagamento') || today();
  const account_id = own('fin_accounts', b.account_id || entry.account_id || null, ctx.company.id, 'Conta');
  if (!account_id) fail(400, 'Escolha a conta em que o dinheiro entrou ou saiu');
  return { paid_date, account_id };
}
const ENTRY_COLS = ['kind', 'description', 'amount_cents', 'due_date', 'competence_date', 'account_id', 'category_id', 'cost_center_id', 'customer_id', 'unit_id', 'document', 'notes'];
function insertEntry(ctx, o, extra = {}) {
  const id = D.uuid(), t = D.now(), row = { ...o, paid_date: null, group_id: null, group_kind: null, group_index: null, group_total: null, import_key: null, ...extra };
  const cols = [...ENTRY_COLS, 'paid_date', 'group_id', 'group_kind', 'group_index', 'group_total', 'import_key'];
  D.run(`INSERT INTO fin_entries (id, company_id, ${cols.join(',')}, created_by, created_at, updated_at) VALUES (?,?,${cols.map(() => '?').join(',')},?,?,?)`,
    id, ctx.company.id, ...cols.map(k => row[k] ?? null), ctx.user.id, t, t);
  return id;
}
function loadEntry(ctx, id) {
  const e = D.get('SELECT * FROM fin_entries WHERE id=? AND company_id=?', id, ctx.company.id);
  if (!e) fail(404, 'Lançamento não encontrado');
  return e;
}

/* ---------- cadastros simples (contas, categorias, centros de custo) ---------- */
function simpleCrud(on, path, table, label, read) {
  on('POST', `/finance/${path}`, async (ctx, req) => {
    need(ctx, 'finance.manage'); ensureSetup(ctx);
    const o = read(await readJson(req)), id = D.uuid(), t = D.now(), cols = Object.keys(o);
    try { D.run(`INSERT INTO ${table} (id, company_id, ${cols.join(',')}, created_at, updated_at) VALUES (?,?,${cols.map(() => '?').join(',')},?,?)`, id, ctx.company.id, ...cols.map(k => o[k]), t, t); }
    catch (e) { if (/UNIQUE/.test(e.message)) fail(409, `Já existe ${label} com esse nome`); throw e; }
    LOG(ctx, req, 'create', table, id, audit.diff(null, o));
    return { id };
  });
  on('PUT', `/finance/${path}/:id`, async (ctx, req, P) => {
    need(ctx, 'finance.manage');
    const old = D.get(`SELECT * FROM ${table} WHERE id=? AND company_id=?`, P.id, ctx.company.id); if (!old) fail(404, 'Registro não encontrado');
    const o = read(await readJson(req), old), cols = Object.keys(o);
    try { D.run(`UPDATE ${table} SET ${cols.map(k => k + '=?').join(',')}, updated_at=? WHERE id=?`, ...cols.map(k => o[k]), D.now(), old.id); }
    catch (e) { if (/UNIQUE/.test(e.message)) fail(409, `Já existe ${label} com esse nome`); throw e; }
    LOG(ctx, req, 'update', table, old.id, audit.diff(old, o));
    return { ok: true };
  });
  on('POST', `/finance/${path}/:id/archive`, async (ctx, req, P) => {
    need(ctx, 'finance.manage');
    const b = await readJson(req);
    const r = D.run(`UPDATE ${table} SET archived_at=?, updated_at=? WHERE id=? AND company_id=?`, b.restore ? null : D.now(), D.now(), P.id, ctx.company.id);
    if (!r.changes) fail(404, 'Registro não encontrado');
    LOG(ctx, req, b.restore ? 'restore' : 'archive', table, P.id);
    return { ok: true };
  });
}

function register(on) {
  simpleCrud(on, 'accounts', 'fin_accounts', 'uma conta', (b, old) => ({
    name: V.str(b.name, { name: 'Nome da conta', required: true, max: 80 }),
    kind: V.oneOf(b.kind, ['bank', 'cash', 'card', 'wallet', 'other'], 'Tipo de conta', old ? old.kind : 'bank'),
    opening_balance_cents: cents(b.opening_balance_cents ?? 0, 'Saldo inicial', { allowZero: true, allowNegative: true }),
  }));
  simpleCrud(on, 'categories', 'fin_categories', 'uma categoria', (b, old) => {
    const kind = old ? old.kind : V.oneOf(b.kind, ['income', 'expense'], 'Tipo');
    return { kind, name: V.str(b.name, { name: 'Nome da categoria', required: true, max: 80 }),
      nature: kind === 'expense' ? V.oneOf(b.nature, ['variable', 'fixed'], 'Natureza', old ? old.nature || 'fixed' : 'fixed') : null };
  });
  simpleCrud(on, 'cost-centers', 'fin_cost_centers', 'um centro de custo', b => ({ name: V.str(b.name, { name: 'Nome do centro de custo', required: true, max: 80 }) }));

  on('GET', '/finance/setup', ctx => {
    need(ctx, 'finance.view'); ensureSetup(ctx);
    const cid = ctx.company.id;
    return { today: today(), accounts: balances(cid),
      categories: D.all('SELECT id, kind, name, nature, archived_at FROM fin_categories WHERE company_id=? ORDER BY kind, archived_at IS NOT NULL, name COLLATE NOCASE', cid),
      cost_centers: D.all('SELECT id, name, archived_at FROM fin_cost_centers WHERE company_id=? ORDER BY archived_at IS NOT NULL, name COLLATE NOCASE', cid),
      transfers: D.all(`SELECT t.id, t.amount_cents, t.date, t.description, t.canceled_at, fa.name AS from_name, ta.name AS to_name FROM fin_transfers t
        JOIN fin_accounts fa ON fa.id=t.from_account_id JOIN fin_accounts ta ON ta.id=t.to_account_id WHERE t.company_id=? ORDER BY t.date DESC, t.created_at DESC LIMIT 30`, cid),
      can_manage: can(ctx, 'finance.manage') };
  });

  /* ----- lançamentos ----- */
  on('GET', '/finance/entries', (ctx, req) => {
    need(ctx, 'finance.view');
    const q = qs(req), t = today(), cid = ctx.company.id;
    let where = 'e.company_id=?'; const args = [cid];
    const kind = q.get('kind'); if (kind === 'income' || kind === 'expense') { where += ' AND e.kind=?'; args.push(kind); }
    const st = q.get('status') || 'open';
    if (st === 'open') where += ' AND e.canceled_at IS NULL AND e.paid_date IS NULL';
    else if (st === 'overdue') { where += ' AND e.canceled_at IS NULL AND e.paid_date IS NULL AND e.due_date < ?'; args.push(t); }
    else if (st === 'paid') where += ' AND e.canceled_at IS NULL AND e.paid_date IS NOT NULL';
    else if (st === 'canceled') where += ' AND e.canceled_at IS NOT NULL';
    else if (st === 'all') where += ' AND e.canceled_at IS NULL';
    else fail(400, 'Filtro inválido');
    const dateCol = st === 'paid' ? 'e.paid_date' : 'e.due_date';
    const from = q.get('from'), to = q.get('to');
    if (from) { if (!isDate(from)) fail(400, 'Data inicial inválida'); where += ` AND ${dateCol} >= ?`; args.push(from); }
    if (to) { if (!isDate(to)) fail(400, 'Data final inválida'); where += ` AND ${dateCol} <= ?`; args.push(to); }
    for (const [p, col] of [['account', 'account_id'], ['category', 'category_id'], ['cost_center', 'cost_center_id'], ['customer', 'customer_id']]) {
      const v = q.get(p); if (v) { where += ` AND e.${col}=?`; args.push(v); }
    }
    const term = (q.get('q') || '').trim().slice(0, 80);
    if (term) { where += ' AND (e.description LIKE ? OR e.document LIKE ? OR cu.name LIKE ?)'; args.push(`%${term}%`, `%${term}%`, `%${term}%`); }
    const exportAll = q.get('export') === '1';
    const page = Math.max(1, parseInt(q.get('page'), 10) || 1), size = exportAll ? 5000 : 50;
    const from_ = `FROM fin_entries e LEFT JOIN customers cu ON cu.id=e.customer_id WHERE ${where}`;
    const tot = D.get(`SELECT count(*) n, COALESCE(sum(CASE e.kind WHEN 'income' THEN e.amount_cents ELSE 0 END),0) inc, COALESCE(sum(CASE e.kind WHEN 'expense' THEN e.amount_cents ELSE 0 END),0) exp ${from_}`, ...args);
    const rows = D.all(`SELECT e.id, e.kind, e.description, e.amount_cents, e.due_date, e.competence_date, e.paid_date, e.document, e.notes, e.group_kind, e.group_index, e.group_total,
        e.account_id, e.category_id, e.cost_center_id, e.customer_id, e.canceled_at, ${STATUS_SQL} AS status,
        a.name AS account, c.name AS category, cc.name AS cost_center, cu.name AS customer
      FROM fin_entries e LEFT JOIN fin_accounts a ON a.id=e.account_id LEFT JOIN fin_categories c ON c.id=e.category_id
      LEFT JOIN fin_cost_centers cc ON cc.id=e.cost_center_id LEFT JOIN customers cu ON cu.id=e.customer_id
      WHERE ${where} ORDER BY ${st === 'paid' ? 'e.paid_date DESC' : 'e.due_date'}, e.created_at LIMIT ? OFFSET ?`, t, ...args, size, (page - 1) * size);
    return { rows, total: tot.n, income_cents: tot.inc, expense_cents: tot.exp, page, pages: Math.max(1, Math.ceil(tot.n / size)), today: t };
  });
  on('GET', '/finance/entries/:id', (ctx, req, P) => {
    need(ctx, 'finance.view');
    const e = loadEntry(ctx, P.id);
    const group = e.group_id ? D.all(`SELECT id, group_index, amount_cents, due_date, paid_date, canceled_at FROM fin_entries WHERE company_id=? AND group_id=? ORDER BY group_index`, ctx.company.id, e.group_id) : [];
    return { ...e, status: e.canceled_at ? 'canceled' : e.paid_date ? 'paid' : e.due_date < today() ? 'overdue' : 'pending', group };
  });
  on('POST', '/finance/entries', async (ctx, req) => {
    need(ctx, 'finance.manage'); ensureSetup(ctx);
    const b = await readJson(req), o = readEntry(ctx, b);
    const repeat = b.repeat && b.repeat.mode ? { mode: V.oneOf(b.repeat.mode, ['installments', 'monthly'], 'Repetição'), count: parseInt(b.repeat.count, 10) } : null;
    if (repeat && !(repeat.count >= 2 && repeat.count <= 120)) fail(400, 'Quantidade de parcelas/repetições entre 2 e 120');
    const pay = b.paid ? readPayment(ctx, b, o) : null;
    const ids = D.tx(() => {
      if (!repeat) {
        const id = insertEntry(ctx, { ...o, ...(pay ? { account_id: pay.account_id } : {}) }, pay ? { paid_date: pay.paid_date } : {});
        return [id];
      }
      // Parcelado: divide o total (centavos restantes vão na 1ª parcela). Mensal: repete o mesmo valor.
      const n = repeat.count, gid = D.uuid(), out = [];
      const base = repeat.mode === 'installments' ? Math.floor(o.amount_cents / n) : o.amount_cents;
      if (base <= 0) fail(400, 'Valor pequeno demais para essa quantidade de parcelas');
      const rest = repeat.mode === 'installments' ? o.amount_cents - base * n : 0;
      for (let i = 0; i < n; i++) {
        const desc = repeat.mode === 'installments' ? `${o.description} (${i + 1}/${n})`.slice(0, 200) : o.description;
        const first = i === 0 && pay;
        out.push(insertEntry(ctx, { ...o, description: desc, amount_cents: base + (i === 0 ? rest : 0), due_date: addMonths(o.due_date, i), competence_date: addMonths(o.competence_date, i), ...(first ? { account_id: pay.account_id } : {}) },
          { group_id: gid, group_kind: repeat.mode === 'installments' ? 'installment' : 'recurrence', group_index: i + 1, group_total: n, ...(first ? { paid_date: pay.paid_date } : {}) }));
      }
      return out;
    });
    LOG(ctx, req, 'create', 'fin_entry', ids[0], { ...audit.diff(null, o), ...(repeat ? { repeat: [null, `${repeat.mode} x${repeat.count}`] } : {}) });
    return { ids };
  });
  on('PUT', '/finance/entries/:id', async (ctx, req, P) => {
    need(ctx, 'finance.manage');
    const old = loadEntry(ctx, P.id);
    if (old.canceled_at) fail(409, 'Lançamento cancelado. Restaure antes de editar.');
    const b = await readJson(req), o = readEntry(ctx, { ...b, kind: old.kind }, old);
    if (old.paid_date && !o.account_id) fail(400, 'Lançamento pago precisa de uma conta');
    D.run(`UPDATE fin_entries SET ${ENTRY_COLS.map(k => k + '=?').join(',')}, updated_at=? WHERE id=?`, ...ENTRY_COLS.map(k => o[k]), D.now(), old.id);
    LOG(ctx, req, 'update', 'fin_entry', old.id, audit.diff(old, o));
    return { ok: true };
  });
  on('POST', '/finance/entries/:id/pay', async (ctx, req, P) => {
    need(ctx, 'finance.manage');
    const e = loadEntry(ctx, P.id);
    if (e.canceled_at) fail(409, 'Lançamento cancelado');
    if (e.paid_date) fail(409, e.kind === 'income' ? 'Este valor já foi recebido' : 'Esta conta já foi paga');
    const p = readPayment(ctx, await readJson(req), e);
    D.run('UPDATE fin_entries SET paid_date=?, account_id=?, updated_at=? WHERE id=? AND paid_date IS NULL', p.paid_date, p.account_id, D.now(), e.id);
    LOG(ctx, req, 'pay', 'fin_entry', e.id, { paid_date: [null, p.paid_date], account_id: [e.account_id, p.account_id] });
    return { ok: true };
  });
  on('POST', '/finance/entries/:id/unpay', async (ctx, req, P) => {
    need(ctx, 'finance.manage');
    const e = loadEntry(ctx, P.id);
    if (!e.paid_date) fail(409, 'Este lançamento está em aberto');
    D.run('UPDATE fin_entries SET paid_date=NULL, updated_at=? WHERE id=?', D.now(), e.id);
    LOG(ctx, req, 'unpay', 'fin_entry', e.id, { paid_date: [e.paid_date, null] });
    return { ok: true };
  });
  on('POST', '/finance/entries/:id/cancel', async (ctx, req, P) => {
    need(ctx, 'finance.manage');
    const e = loadEntry(ctx, P.id), b = await readJson(req);
    const scope = V.oneOf(b.scope, ['one', 'open_in_group'], 'Abrangência', 'one');
    if (b.restore) {
      D.run('UPDATE fin_entries SET canceled_at=NULL, updated_at=? WHERE id=?', D.now(), e.id);
      LOG(ctx, req, 'restore', 'fin_entry', e.id); return { ok: true, count: 1 };
    }
    if (e.paid_date) fail(409, 'Desfaça o pagamento antes de cancelar');
    let n;
    if (scope === 'open_in_group' && e.group_id)
      n = D.run('UPDATE fin_entries SET canceled_at=?, updated_at=? WHERE company_id=? AND group_id=? AND group_index>=? AND paid_date IS NULL AND canceled_at IS NULL', D.now(), D.now(), ctx.company.id, e.group_id, e.group_index).changes;
    else n = D.run('UPDATE fin_entries SET canceled_at=?, updated_at=? WHERE id=?', D.now(), D.now(), e.id).changes;
    LOG(ctx, req, 'cancel', 'fin_entry', e.id, { scope: [null, scope], count: [null, n] });
    return { ok: true, count: n };
  });

  /* ----- importação de planilha (CSV lido no navegador; o servidor valida e evita duplicados) ----- */
  on('POST', '/finance/import', async (ctx, req) => {
    need(ctx, 'finance.manage'); ensureSetup(ctx);
    const b = await readJson(req, 2_000_000), cid = ctx.company.id;
    const rows = Array.isArray(b.rows) ? b.rows : fail(400, 'Nenhuma linha recebida');
    if (rows.length > 2000) fail(400, 'Importe no máximo 2.000 linhas por vez');
    const account_id = own('fin_accounts', b.account_id || null, cid, 'Conta');
    const cats = new Map(D.all('SELECT id, kind, lower(name) n FROM fin_categories WHERE company_id=? AND archived_at IS NULL', cid).map(c => [c.kind + ':' + c.n, c.id]));
    const errors = []; let created = 0, duplicates = 0;
    D.tx(() => {
      rows.forEach((r, i) => {
        try {
          const kind = V.oneOf(r.kind, ['income', 'expense'], 'Tipo');
          const o = { kind, description: V.str(r.description, { name: 'Descrição', required: true, max: 200 }), amount_cents: cents(r.amount_cents, 'Valor'),
            due_date: V.date(r.date, 'Data') || fail(400, 'Data é obrigatória'), account_id,
            category_id: r.category ? cats.get(kind + ':' + String(r.category).trim().toLowerCase()) || null : null,
            cost_center_id: null, customer_id: null, unit_id: null, document: V.str(r.document, { name: 'Documento', max: 60 }), notes: null };
          o.competence_date = o.due_date;
          const paid = !!r.paid;
          if (paid && !account_id) fail(400, 'Escolha a conta para importar lançamentos já pagos');
          const key = crypto.createHash('sha256').update([kind, o.due_date, o.amount_cents, o.description.toLowerCase(), o.document || ''].join('|')).digest('base64url').slice(0, 32);
          if (D.get('SELECT 1 FROM fin_entries WHERE company_id=? AND import_key=?', cid, key)) { duplicates++; return; }
          insertEntry(ctx, o, { import_key: key, paid_date: paid ? o.due_date : null });
          created++;
        } catch (e) { if (errors.length < 50) errors.push({ line: i + 1, error: e.message }); }
      });
    });
    LOG(ctx, req, 'import', 'fin_entry', null, { created: [null, created], duplicates: [null, duplicates], errors: [null, errors.length] });
    return { created, duplicates, errors };
  });

  /* ----- transferências entre contas ----- */
  on('POST', '/finance/transfers', async (ctx, req) => {
    need(ctx, 'finance.manage');
    const b = await readJson(req), cid = ctx.company.id;
    const o = { from_account_id: own('fin_accounts', b.from_account_id, cid, 'Conta de origem') || fail(400, 'Escolha a conta de origem'),
      to_account_id: own('fin_accounts', b.to_account_id, cid, 'Conta de destino') || fail(400, 'Escolha a conta de destino'),
      amount_cents: cents(b.amount_cents, 'Valor'), date: V.date(b.date, 'Data') || today(), description: V.str(b.description, { name: 'Descrição', max: 200 }) };
    if (o.from_account_id === o.to_account_id) fail(400, 'Escolha contas diferentes');
    const id = D.uuid();
    D.run('INSERT INTO fin_transfers (id, company_id, from_account_id, to_account_id, amount_cents, date, description, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
      id, cid, o.from_account_id, o.to_account_id, o.amount_cents, o.date, o.description, ctx.user.id, D.now());
    LOG(ctx, req, 'create', 'fin_transfer', id, audit.diff(null, o));
    return { id };
  });
  on('POST', '/finance/transfers/:id/cancel', async (ctx, req, P) => {
    need(ctx, 'finance.manage');
    const b = await readJson(req);
    const r = D.run('UPDATE fin_transfers SET canceled_at=? WHERE id=? AND company_id=?', b.restore ? null : D.now(), P.id, ctx.company.id);
    if (!r.changes) fail(404, 'Transferência não encontrada');
    LOG(ctx, req, b.restore ? 'restore' : 'cancel', 'fin_transfer', P.id);
    return { ok: true };
  });

  /* ----- relatórios ----- */
  on('GET', '/finance/summary', (ctx, req) => {
    need(ctx, 'finance.view'); ensureSetup(ctx);
    const q = qs(req), month = q.get('month') || today().slice(0, 7), cid = ctx.company.id, t = today();
    if (!isMonth(month)) fail(400, 'Mês inválido');
    const s = monthSummary(cid, month);
    const accounts = balances(cid).filter(a => !a.archived_at);
    s.balance_cents = accounts.reduce((x, a) => x + a.balance_cents, 0);
    s.accounts = accounts;
    const list = (kind, cond, order, ...a) => D.all(`SELECT e.id, e.description, e.amount_cents, e.due_date, cu.name AS customer FROM fin_entries e LEFT JOIN customers cu ON cu.id=e.customer_id
      WHERE e.company_id=? AND e.kind=? AND e.canceled_at IS NULL AND e.paid_date IS NULL AND ${cond} ORDER BY ${order} LIMIT 6`, cid, kind, ...a);
    s.next_payables = list('expense', 'e.due_date >= ?', 'e.due_date', t);
    s.next_receivables = list('income', 'e.due_date >= ?', 'e.due_date', t);
    s.overdue_payables = list('expense', 'e.due_date < ?', 'e.due_date', t);
    s.overdue_receivables = list('income', 'e.due_date < ?', 'e.due_date', t);
    const [a, b2] = monthRange(month);
    s.top_expenses = D.all(`SELECT COALESCE(c.name,'Sem categoria') AS category, sum(e.amount_cents) cents FROM fin_entries e LEFT JOIN fin_categories c ON c.id=e.category_id
      WHERE e.company_id=? AND e.kind='expense' AND e.canceled_at IS NULL AND e.competence_date BETWEEN ? AND ? GROUP BY c.id ORDER BY cents DESC LIMIT 6`, cid, a, b2);
    return s;
  });
  on('GET', '/finance/cashflow', (ctx, req) => {
    need(ctx, 'finance.view');
    const q = qs(req), t = today();
    const group = V.oneOf(q.get('group') || 'day', ['day', 'month'], 'Agrupamento');
    let from = q.get('from') || (group === 'day' ? t.slice(0, 8) + '01' : t.slice(0, 5) + '01-01');
    let to = q.get('to') || (group === 'day' ? monthRange(t.slice(0, 7))[1] : t.slice(0, 5) + '12-31');
    if (!isDate(from) || !isDate(to)) fail(400, 'Período inválido');
    if (from > to) [from, to] = [to, from];
    if (group === 'day' && Date.parse(to) - Date.parse(from) > 186 * 864e5) fail(400, 'Por dia, escolha até 6 meses');
    if (Date.parse(to) - Date.parse(from) > 3660 * 864e5) fail(400, 'Período muito longo');
    return cashflow(ctx.company.id, from, to, group);
  });
  on('GET', '/finance/dre', (ctx, req) => {
    need(ctx, 'finance.view');
    const q = qs(req), t = today();
    let from = q.get('from') || t.slice(0, 8) + '01', to = q.get('to') || monthRange(t.slice(0, 7))[1];
    if (!isDate(from) || !isDate(to)) fail(400, 'Período inválido');
    if (from > to) [from, to] = [to, from];
    const basis = V.oneOf(q.get('basis') || 'competence', ['competence', 'cash'], 'Regime');
    return dre(ctx.company.id, from, to, basis);
  });
  on('PUT', '/finance/goals', async (ctx, req) => {
    need(ctx, 'finance.manage');
    const b = await readJson(req);
    if (!isMonth(b.month)) fail(400, 'Mês inválido');
    const opt = (v, n) => (v === null || v === undefined || v === '' ? null : cents(v, n, { allowZero: true }));
    const o = { revenue_goal_cents: opt(b.revenue_goal_cents, 'Meta de faturamento'), expense_limit_cents: opt(b.expense_limit_cents, 'Limite de despesas') };
    D.run(`INSERT INTO fin_goals (company_id, month, revenue_goal_cents, expense_limit_cents, updated_by, updated_at) VALUES (?,?,?,?,?,?)
      ON CONFLICT(company_id, month) DO UPDATE SET revenue_goal_cents=excluded.revenue_goal_cents, expense_limit_cents=excluded.expense_limit_cents, updated_by=excluded.updated_by, updated_at=excluded.updated_at`,
      ctx.company.id, b.month, o.revenue_goal_cents, o.expense_limit_cents, ctx.user.id, D.now());
    LOG(ctx, req, 'update', 'fin_goal', b.month, audit.diff(null, o));
    return { ok: true };
  });
}

// Dados para o dashboard (período escolhido) e para a BOUT IA
function dashboardData(cid, from, to, prevFrom, prevTo) {
  const t = today();
  const sum = (sql, ...a) => D.get(`SELECT COALESCE(sum(amount_cents),0) v, count(*) n FROM fin_entries WHERE company_id=? AND canceled_at IS NULL AND ${sql}`, cid, ...a);
  const realized = (kind, a, b) => sum('kind=? AND paid_date BETWEEN ? AND ?', kind, a, b).v;
  const inc = realized('income', from, to), exp = realized('expense', from, to);
  const pay = sum("kind='expense' AND paid_date IS NULL"), payOver = sum("kind='expense' AND paid_date IS NULL AND due_date < ?", t);
  const rec = sum("kind='income' AND paid_date IS NULL"), recOver = sum("kind='income' AND paid_date IS NULL AND due_date < ?", t);
  const days = Math.round((Date.parse(to) - Date.parse(from)) / 864e5) + 1;
  const cf = cashflow(cid, from, to, days > 92 ? 'month' : 'day');
  return { revenue_cents: inc, revenue_prev_cents: realized('income', prevFrom, prevTo), expense_cents: exp,
    profit_cents: inc - exp, profit_prev_cents: realized('income', prevFrom, prevTo) - realized('expense', prevFrom, prevTo),
    margin_pct: inc > 0 ? Math.round(((inc - exp) / inc) * 1000) / 10 : null,
    payables_cents: pay.v, payables_count: pay.n, payables_overdue_cents: payOver.v, payables_overdue_count: payOver.n,
    receivables_cents: rec.v, receivables_count: rec.n, receivables_overdue_cents: recOver.v, receivables_overdue_count: recOver.n,
    cashflow: cf.rows.map(r => ({ k: r.key, in: r.income_cents, out: r.expense_cents })), cashflow_group: cf.group };
}

module.exports = { register, ensureSetup, monthSummary, balances, dre, cashflow, dashboardData, addMonths, today };
