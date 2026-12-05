'use strict';
// BOUT PDV: caixa (abrir, sangria, suprimento, fechar com conferência), venda com carrinho, descontos (acima do limite
// só com autorização de um gestor), várias formas de pagamento com troco, cancelamento, trocas e devoluções,
// comissões e comprovante não fiscal. Baixa no estoque e recebimentos no financeiro dentro da mesma transação.
const crypto = require('crypto');
const D = require('./db');
const { fail, readJson, ipOf, rateLimit, V } = require('./http');
const { can, need, context } = require('./access');
const audit = require('./audit');
const auth = require('./auth');

const TZ = -3 * 36e5;
const today = () => new Date(Date.now() + TZ).toISOString().slice(0, 10);
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const LOG = (ctx, req, action, entity, id, changes) => audit.log({ companyId: ctx.company.id, userId: ctx.user.id, action, entity, entityId: id, changes, ip: ipOf(req) });
const qs = req => new URL(req.url, 'http://x').searchParams;
const isDate = v => /^\d{4}-\d{2}-\d{2}$/.test(v || '') && !isNaN(Date.parse(v + 'T00:00:00Z'));
const cents = (v, name, { allowZero = true } = {}) => { const n = Number(v ?? 0); if (!Number.isInteger(n) || n < 0 || n > 1e10 || (!allowZero && n === 0)) fail(400, `${name} inválido`); return n; };
const METHODS = { cash: 'Dinheiro', pix: 'Pix', debit: 'Cartão de débito', credit: 'Cartão de crédito', other: 'Outro' };
const DEFAULT_DAYS = { cash: 0, pix: 0, debit: 1, credit: 30, other: 0 };

function settings(ctx) {
  const cid = ctx.company.id;
  let s = D.get('SELECT * FROM pdv_settings WHERE company_id=?', cid);
  if (!s) { D.run('INSERT OR IGNORE INTO pdv_settings (company_id, updated_at) VALUES (?,?)', cid, D.now()); s = D.get('SELECT * FROM pdv_settings WHERE company_id=?', cid); }
  let m = {}; try { m = JSON.parse(s.methods_json || '{}'); } catch (_) {}
  return { ...s, methods: Object.fromEntries(Object.keys(METHODS).map(k => [k, { account_id: (m[k] || {}).account_id || null, days: (m[k] || {}).days ?? DEFAULT_DAYS[k] }])) };
}
function openRegister(ctx, unit_id) {
  return D.get("SELECT * FROM pdv_registers WHERE company_id=? AND opened_by=? AND status='open'" + (unit_id ? ' AND unit_id=?' : '') + ' ORDER BY opened_at DESC LIMIT 1', ctx.company.id, ctx.user.id, ...(unit_id ? [unit_id] : []));
}
function registerSummary(reg) {
  const pay = D.all(`SELECT p.method, COALESCE(sum(p.amount_cents),0) v, count(*) n FROM pdv_payments p JOIN pdv_sales s ON s.id=p.sale_id WHERE s.register_id=? AND s.status='completed' GROUP BY p.method`, reg.id);
  const moves = D.all('SELECT kind, COALESCE(sum(amount_cents),0) v FROM pdv_cash_moves WHERE register_id=? GROUP BY kind', reg.id);
  const refunds = D.get("SELECT COALESCE(sum(amount_cents),0) v FROM pdv_returns WHERE register_id=? AND refund_method='cash'", reg.id).v;
  const sales = D.get("SELECT count(*) n, COALESCE(sum(total_cents),0) v FROM pdv_sales WHERE register_id=? AND status='completed'", reg.id);
  const mv = k => (moves.find(x => x.kind === k) || {}).v || 0, cash = (pay.find(x => x.method === 'cash') || {}).v || 0;
  return { sales_count: sales.n, sales_cents: sales.v, by_method: pay, supply_cents: mv('supply'), withdrawal_cents: mv('withdrawal'), cash_refunds_cents: refunds,
    expected_cash_cents: reg.opening_cents + cash + mv('supply') - mv('withdrawal') - refunds };
}
// Recebimento no financeiro: dinheiro/pix já entram pagos; cartões ficam a receber conforme os dias configurados
function financeFor(ctx, S, sale, pay) {
  if (!ctx.modules.active.has('finance')) return null;
  const F = require('./finance'); F.ensureSetup(ctx);
  const cid = ctx.company.id, cfg = S.methods[pay.method];
  let account = cfg.account_id && D.get('SELECT id FROM fin_accounts WHERE id=? AND company_id=? AND archived_at IS NULL', cfg.account_id, cid) ? cfg.account_id : null;
  if (!account) account = (D.get("SELECT id FROM fin_accounts WHERE company_id=? AND archived_at IS NULL ORDER BY kind='cash' DESC, created_at LIMIT 1", cid) || {}).id;
  const cat = D.get("SELECT id FROM fin_categories WHERE company_id=? AND kind='income' AND name='Vendas de produtos' AND archived_at IS NULL", cid);
  const due = addDays(today(), cfg.days || 0), paid = (cfg.days || 0) === 0;
  const id = D.uuid(), t = D.now();
  D.run(`INSERT INTO fin_entries (id, company_id, unit_id, kind, description, amount_cents, due_date, competence_date, paid_date, account_id, category_id, customer_id, document, notes, created_by, created_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, id, cid, sale.unit_id, 'income', `Venda PDV nº ${sale.number} · ${METHODS[pay.method]}`, pay.amount_cents, due, today(), paid ? today() : null, account, cat ? cat.id : null, sale.customer_id, `PDV ${sale.number}`, 'Gerado pelo PDV', ctx.user.id, t, t);
  return id;
}
function checkAuthorizer(ctx, b) {
  if (can(ctx, 'pdv.manage')) return ctx.user.id;
  const a = b.authorizer || {};
  rateLimit('pdvauth:' + ctx.user.id, 10, 15 * 6e4);
  const u = a.email ? D.get('SELECT * FROM users WHERE lower(email)=?', String(a.email).toLowerCase().trim()) : null;
  if (!u || !u.password_hash || auth.hashPw(String(a.password || ''), u.password_salt) !== u.password_hash) fail(403, 'Desconto acima do limite: peça a autorização de um gestor (e-mail e senha)', { needs_authorization: true });
  const actx = context(u, ctx.company.id);
  if (!actx.company || !can(actx, 'pdv.manage')) fail(403, 'Essa pessoa não pode autorizar descontos nesta empresa', { needs_authorization: true });
  return u.id;
}

function register(on) {
  // Busca de produtos para o caixa: só o que o PDV precisa (nome, preço, saldo), sem exigir acesso ao módulo de estoque.
  const pick = r => ({ id: r.id, name: r.name, sku: r.sku, barcode: r.barcode, unit: r.unit, price_cents: r.price_cents, available_m: r.available_m, ...(r.fits ? { fits: r.fits } : {}), ...(r.similar_of ? { similar_of: r.similar_of } : {}) });
  on('GET', '/pdv/products', (ctx, req) => {
    need(ctx, 'pdv.sell');
    const q = (qs(req).get('q') || '').trim().slice(0, 60), St = require('./stock'), cid = ctx.company.id;
    const rows = St.productRows(cid, { q, limit: 8 }).rows.map(pick);
    // similares (mesmo código equivalente, outra marca) depois dos achados
    const sim = q ? St.similarProducts(cid, rows.map(r => r.id), 6) : [];
    const names = new Map(rows.map(r => [r.id, r.name]));
    const extra = St.productRows(cid, { ids: sim.map(s => s.id), limit: 10 }).rows.map(r => ({ ...pick(r), similar_of: names.get(sim.find(s => s.id === r.id).similar_of) || '' }));
    return { rows: [...rows, ...extra] };
  });
  on('GET', '/pdv/lookup', (ctx, req) => {
    need(ctx, 'pdv.sell');
    const code = (qs(req).get('code') || '').trim().slice(0, 60); if (!code) fail(400, 'Informe o código');
    const p = D.get('SELECT id FROM stk_products WHERE company_id=? AND archived_at IS NULL AND (barcode=? OR sku=?)', ctx.company.id, code, code);
    if (!p) fail(404, 'Produto não encontrado para esse código');
    return pick(require('./stock').productRows(ctx.company.id, { q: code, limit: 5 }).rows.find(r => r.id === p.id));
  });
  on('GET', '/pdv/state', (ctx, req) => {
    need(ctx, 'pdv.sell');
    const S = settings(ctx), unit = qs(req).get('unit') || null, reg = openRegister(ctx, unit);
    return { today: today(), settings: { max_discount_bp: S.max_discount_bp, commission_bp: S.commission_bp, allow_negative_stock: !!S.allow_negative_stock, receipt_footer: S.receipt_footer, methods: S.methods },
      register: reg ? { ...reg, ...registerSummary(reg) } : null, units: D.all('SELECT id, name FROM units WHERE company_id=? AND archived_at IS NULL ORDER BY is_primary DESC, name', ctx.company.id),
      sellers: D.all("SELECT u.id, u.name FROM memberships m JOIN users u ON u.id=m.user_id LEFT JOIN pdv_sellers ps ON ps.company_id=m.company_id AND ps.user_id=m.user_id WHERE m.company_id=? AND m.status='active' AND (COALESCE(ps.active,1)=1 OR u.id=?) ORDER BY u.name", ctx.company.id, ctx.user.id),
      accounts: ctx.modules.active.has('finance') ? D.all('SELECT id, name FROM fin_accounts WHERE company_id=? AND archived_at IS NULL ORDER BY name', ctx.company.id) : [],
      profile: (D.get('SELECT profile_key FROM company_profiles WHERE company_id=?', ctx.company.id) || {}).profile_key || null,
      can: { manage: can(ctx, 'pdv.manage') }, methods: METHODS };
  });
  on('PUT', '/pdv/settings', async (ctx, req) => {
    need(ctx, 'pdv.manage');
    const b = await readJson(req), cid = ctx.company.id, S = settings(ctx);
    const bp = (v, n) => { const x = Math.round(Number(v) * 100); if (!(x >= 0 && x <= 10000)) fail(400, `${n} inválido`); return x; };
    const methods = {};
    for (const k of Object.keys(METHODS)) {
      const m = (b.methods || {})[k] || {}, acc = m.account_id || null, days = parseInt(m.days, 10);
      if (acc && !D.get('SELECT 1 FROM fin_accounts WHERE id=? AND company_id=?', acc, cid)) fail(400, 'Conta inválida');
      methods[k] = { account_id: acc, days: Number.isInteger(days) && days >= 0 && days <= 120 ? days : DEFAULT_DAYS[k] };
    }
    const o = { max_discount_bp: bp(b.max_discount_pct ?? S.max_discount_bp / 100, 'Desconto máximo'), commission_bp: bp(b.commission_pct ?? S.commission_bp / 100, 'Comissão'),
      allow_negative_stock: V.bool(b.allow_negative_stock) ?? 0, receipt_footer: V.str(b.receipt_footer, { name: 'Rodapé', max: 300 }) };
    D.run('UPDATE pdv_settings SET max_discount_bp=?, commission_bp=?, allow_negative_stock=?, receipt_footer=?, methods_json=?, updated_at=? WHERE company_id=?', o.max_discount_bp, o.commission_bp, o.allow_negative_stock, o.receipt_footer, JSON.stringify(methods), D.now(), cid);
    LOG(ctx, req, 'update', 'pdv_settings', cid, audit.diff(S, o)); return { ok: true };
  });

  /* ----- cadastro de vendedores (Cadastros · Vendedores) ----- */
  on('GET', '/pdv/sellers', ctx => {
    need(ctx, 'pdv.manage'); const cid = ctx.company.id, S = settings(ctx), from = today().slice(0, 8) + '01';
    const rows = D.all(`SELECT u.id, u.name, u.email, r.name AS role, m.status, ps.commission_bp, ps.goal_cents, COALESCE(ps.active,1) AS active,
        (SELECT count(*) FROM pdv_sales s WHERE s.company_id=m.company_id AND s.seller_user_id=u.id AND s.status='completed' AND date(s.created_at,'-3 hours') >= ?) AS month_n,
        (SELECT COALESCE(sum(s.total_cents),0) FROM pdv_sales s WHERE s.company_id=m.company_id AND s.seller_user_id=u.id AND s.status='completed' AND date(s.created_at,'-3 hours') >= ?) AS month_cents,
        (SELECT COALESCE(sum(s.total_cents * s.commission_bp / 10000),0) FROM pdv_sales s WHERE s.company_id=m.company_id AND s.seller_user_id=u.id AND s.status='completed' AND date(s.created_at,'-3 hours') >= ?) AS month_commission_cents,
        (SELECT max(s.created_at) FROM pdv_sales s WHERE s.company_id=m.company_id AND s.seller_user_id=u.id AND s.status='completed') AS last_sale_at
      FROM memberships m JOIN users u ON u.id=m.user_id JOIN roles r ON r.id=m.role_id LEFT JOIN pdv_sellers ps ON ps.company_id=m.company_id AND ps.user_id=m.user_id
      WHERE m.company_id=? ORDER BY m.status='active' DESC, COALESCE(ps.active,1) DESC, u.name`, from, from, from, cid);
    return { rows, default_commission_bp: S.commission_bp, month_from: from, can_invite: can(ctx, 'team.manage') };
  });
  on('PUT', '/pdv/sellers/:user', async (ctx, req, P) => {
    need(ctx, 'pdv.manage'); const cid = ctx.company.id, b = await readJson(req);
    if (!D.get('SELECT 1 FROM memberships WHERE company_id=? AND user_id=?', cid, P.user)) fail(404, 'Pessoa não encontrada na equipe');
    const pct = b.commission_pct === null || b.commission_pct === undefined || String(b.commission_pct).trim() === '' ? null : Number(String(b.commission_pct).replace(',', '.'));
    if (pct !== null && !(pct >= 0 && pct <= 100)) fail(400, 'Comissão inválida (0 a 100%)');
    const goal = b.goal_cents === null || b.goal_cents === undefined || b.goal_cents === '' ? null : cents(b.goal_cents, 'Meta');
    const before = D.get('SELECT commission_bp, goal_cents, active FROM pdv_sellers WHERE company_id=? AND user_id=?', cid, P.user) || { commission_bp: null, goal_cents: null, active: 1 };
    const o = { commission_bp: pct === null ? null : Math.round(pct * 100), goal_cents: goal, active: V.bool(b.active) ?? before.active };
    D.run(`INSERT INTO pdv_sellers (company_id, user_id, commission_bp, goal_cents, active, updated_at) VALUES (?,?,?,?,?,?)
      ON CONFLICT(company_id, user_id) DO UPDATE SET commission_bp=excluded.commission_bp, goal_cents=excluded.goal_cents, active=excluded.active, updated_at=excluded.updated_at`, cid, P.user, o.commission_bp, o.goal_cents, o.active, D.now());
    LOG(ctx, req, 'update', 'pdv_seller', P.user, audit.diff(before, o)); return { ok: true };
  });

  /* ----- caixa ----- */
  on('POST', '/pdv/registers/open', async (ctx, req) => {
    need(ctx, 'pdv.sell'); settings(ctx);
    const b = await readJson(req), cid = ctx.company.id;
    const unit = b.unit_id || D.get('SELECT id FROM units WHERE company_id=? AND archived_at IS NULL ORDER BY is_primary DESC LIMIT 1', cid).id;
    if (!D.get('SELECT 1 FROM units WHERE id=? AND company_id=?', unit, cid)) fail(400, 'Unidade inválida');
    if (openRegister(ctx, unit)) fail(409, 'Você já tem um caixa aberto nesta unidade');
    const id = D.uuid(), o = cents(b.opening_cents, 'Fundo de troco');
    D.run('INSERT INTO pdv_registers (id, company_id, unit_id, opened_by, opened_at, opening_cents) VALUES (?,?,?,?,?,?)', id, cid, unit, ctx.user.id, D.now(), o);
    LOG(ctx, req, 'open', 'pdv_register', id, { opening_cents: [null, o] }); return { id };
  });
  on('POST', '/pdv/registers/:id/cash', async (ctx, req, P) => {
    need(ctx, 'pdv.sell');
    const reg = D.get("SELECT * FROM pdv_registers WHERE id=? AND company_id=? AND status='open'", P.id, ctx.company.id); if (!reg) fail(404, 'Caixa aberto não encontrado');
    if (reg.opened_by !== ctx.user.id && !can(ctx, 'pdv.manage')) fail(403, 'Este caixa é de outra pessoa');
    const b = await readJson(req), kind = V.oneOf(b.kind, ['withdrawal', 'supply'], 'Tipo'), amount = cents(b.amount_cents, 'Valor', { allowZero: false });
    if (kind === 'withdrawal' && amount > registerSummary(reg).expected_cash_cents) fail(409, 'Sangria maior que o dinheiro esperado no caixa');
    D.run('INSERT INTO pdv_cash_moves (id, company_id, register_id, kind, amount_cents, note, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)', D.uuid(), ctx.company.id, reg.id, kind, amount, V.str(b.note, { name: 'Observação', max: 300 }), ctx.user.id, D.now());
    LOG(ctx, req, kind, 'pdv_register', reg.id, { amount_cents: [null, amount] }); return { ok: true };
  });
  on('POST', '/pdv/registers/:id/close', async (ctx, req, P) => {
    need(ctx, 'pdv.sell');
    const reg = D.get("SELECT * FROM pdv_registers WHERE id=? AND company_id=? AND status='open'", P.id, ctx.company.id); if (!reg) fail(404, 'Caixa aberto não encontrado');
    if (reg.opened_by !== ctx.user.id && !can(ctx, 'pdv.manage')) fail(403, 'Este caixa é de outra pessoa');
    const b = await readJson(req), counted = cents(b.counted_cents, 'Valor contado'), sum = registerSummary(reg);
    D.run("UPDATE pdv_registers SET status='closed', closed_by=?, closed_at=?, expected_cents=?, counted_cents=?, note=? WHERE id=?", ctx.user.id, D.now(), sum.expected_cash_cents, counted, V.str(b.note, { name: 'Observação', max: 300 }), reg.id);
    LOG(ctx, req, 'close', 'pdv_register', reg.id, { expected_cents: [null, sum.expected_cash_cents], counted_cents: [null, counted] });
    return { ...sum, counted_cents: counted, difference_cents: counted - sum.expected_cash_cents };
  });
  on('GET', '/pdv/registers', (ctx, req) => {
    need(ctx, 'pdv.sell');
    const all = can(ctx, 'pdv.manage');
    return D.all(`SELECT r.*, u.name AS operator, un.name AS unit_name FROM pdv_registers r JOIN users u ON u.id=r.opened_by JOIN units un ON un.id=r.unit_id WHERE r.company_id=? ${all ? '' : 'AND r.opened_by=?'} ORDER BY r.opened_at DESC LIMIT 60`, ctx.company.id, ...(all ? [] : [ctx.user.id]))
      .map(r => ({ ...r, ...registerSummary(r) }));
  });

  /* ----- venda ----- */
  on('POST', '/pdv/sales', async (ctx, req) => {
    need(ctx, 'pdv.sell');
    const b = await readJson(req), cid = ctx.company.id, S = settings(ctx), St = require('./stock');
    const reg = D.get("SELECT * FROM pdv_registers WHERE id=? AND company_id=? AND status='open' AND opened_by=?", b.register_id || '', cid, ctx.user.id);
    if (!reg) fail(409, 'Abra o caixa antes de vender');
    const items = Array.isArray(b.items) ? b.items.slice(0, 300) : []; if (!items.length) fail(400, 'Carrinho vazio');
    const lines = items.map((it, i) => {
      const p = D.get('SELECT * FROM stk_products WHERE id=? AND company_id=? AND archived_at IS NULL', it.product_id, cid); if (!p) fail(400, `Produto do item ${i + 1} inválido`);
      const q = Number(it.qty_m); if (!Number.isInteger(q) || q <= 0 || q > 1e9) fail(400, `Quantidade do item ${i + 1} inválida`);
      const price = it.unit_price_cents === undefined ? p.price_cents : cents(it.unit_price_cents, `Preço do item ${i + 1}`);
      if (price === null) fail(400, `${p.name} não tem preço de venda`);
      const lineDisc = price < (p.price_cents ?? price) ? Math.round(((p.price_cents - price) * q) / 1000) : 0; // preço abaixo do cadastrado conta como desconto
      return { p, q, price, total: Math.round(price * q / 1000), lineDisc };
    });
    const subtotal = lines.reduce((a, l) => a + l.total, 0), discount = cents(b.discount_cents, 'Desconto');
    if (discount > subtotal) fail(400, 'Desconto maior que o total');
    const listTotal = subtotal + lines.reduce((a, l) => a + l.lineDisc, 0), totalDisc = discount + lines.reduce((a, l) => a + l.lineDisc, 0);
    const authorizer = listTotal > 0 && totalDisc * 10000 > listTotal * S.max_discount_bp ? checkAuthorizer(ctx, b) : null;
    const total = subtotal - discount;
    const pays = (Array.isArray(b.payments) ? b.payments.slice(0, 6) : []).map(x => ({ method: V.oneOf(x.method, Object.keys(METHODS), 'Forma de pagamento'), amount_cents: cents(x.amount_cents, 'Valor pago', { allowZero: false }), installments: Math.min(24, Math.max(1, parseInt(x.installments, 10) || 1)) }));
    if (!pays.length && total > 0) fail(400, 'Informe a forma de pagamento');
    const paid = pays.reduce((a, x) => a + x.amount_cents, 0);
    if (paid < total) fail(400, 'Falta pagar ' + ((total - paid) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
    const change = paid - total, cashPaid = pays.filter(x => x.method === 'cash').reduce((a, x) => a + x.amount_cents, 0);
    if (change > cashPaid) fail(400, 'Troco só é possível em dinheiro: o valor em cartão/Pix passa do total');
    let customer_id = b.customer_id || null; if (customer_id && !D.get('SELECT 1 FROM customers WHERE id=? AND company_id=?', customer_id, cid)) fail(400, 'Cliente inválido');
    const seller = b.seller_user_id || ctx.user.id; if (!D.get("SELECT 1 FROM memberships WHERE company_id=? AND user_id=? AND status='active'", cid, seller)) fail(400, 'Vendedor inválido');
    const sp = D.get('SELECT commission_bp, active FROM pdv_sellers WHERE company_id=? AND user_id=?', cid, seller);
    if (sp && !sp.active && seller !== ctx.user.id) fail(400, 'Este vendedor está fora da lista de vendedores');
    const commissionBp = sp && sp.commission_bp !== null ? sp.commission_bp : S.commission_bp;
    const id = D.uuid(), t = D.now();
    const out = D.tx(() => {
      const number = D.get('SELECT COALESCE(max(number),0)+1 n FROM pdv_sales WHERE company_id=?', cid).n;
      D.run(`INSERT INTO pdv_sales (id, company_id, unit_id, register_id, number, customer_id, seller_user_id, subtotal_cents, discount_cents, total_cents, discount_authorized_by, commission_bp, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        id, cid, reg.unit_id, reg.id, number, customer_id, seller, subtotal, discount, total, authorizer, commissionBp, ctx.user.id, t);
      for (const l of lines) {
        D.run('INSERT INTO pdv_sale_items (id, sale_id, product_id, description, qty_m, unit_price_cents, total_cents) VALUES (?,?,?,?,?,?,?)', D.uuid(), id, l.p.id, `${l.p.name} (${l.p.sku})`.slice(0, 200), l.q, l.price, l.total);
        St.move(ctx, { product_id: l.p.id, unit_id: reg.unit_id, kind: 'sale', qty_m: -l.q, unit_value_cents: l.price, ref_type: 'pdv_sale', ref_id: id, note: `Venda PDV nº ${number}`, allowNegative: !!S.allow_negative_stock });
      }
      // o troco sai do dinheiro: a parte em dinheiro que fica com a loja = dinheiro entregue − troco
      const sale = { id, number, unit_id: reg.unit_id, customer_id };
      let remainingChange = change;
      for (const x of pays) {
        let keep = x.amount_cents; if (x.method === 'cash' && remainingChange > 0) { const c = Math.min(remainingChange, keep); keep -= c; remainingChange -= c; }
        if (keep <= 0) continue;
        const pid = D.uuid(), pay = { ...x, amount_cents: keep };
        const fin = financeFor(ctx, S, sale, pay);
        D.run('INSERT INTO pdv_payments (id, sale_id, method, amount_cents, received_cents, installments, fin_entry_id) VALUES (?,?,?,?,?,?,?)', pid, id, x.method, keep, x.amount_cents, x.installments, fin);
      }
      return { id, number, total_cents: total, change_cents: change };
    });
    LOG(ctx, req, 'create', 'pdv_sale', id, { total_cents: [null, total], discount_cents: [null, totalDisc], ...(authorizer ? { authorized_by: [null, authorizer] } : {}) });
    return out;
  });
  on('GET', '/pdv/sales', (ctx, req) => {
    need(ctx, 'pdv.sell');
    const q = qs(req), cid = ctx.company.id, all = can(ctx, 'pdv.manage');
    let where = 's.company_id=?'; const a = [cid];
    if (!all) { where += ' AND (s.created_by=? OR s.seller_user_id=?)'; a.push(ctx.user.id, ctx.user.id); }
    const from = isDate(q.get('from')) ? q.get('from') : today(), to = isDate(q.get('to')) ? q.get('to') : today();
    where += " AND date(s.created_at,'-3 hours') BETWEEN ? AND ?"; a.push(from, to);
    const n = parseInt(q.get('number'), 10); if (n) { where = 's.company_id=? AND s.number=?' + (all ? '' : ' AND (s.created_by=? OR s.seller_user_id=?)'); a.length = 0; a.push(cid, n, ...(all ? [] : [ctx.user.id, ctx.user.id])); }
    return { from, to, rows: D.all(`SELECT s.*, c.name AS customer, u.name AS seller, (SELECT group_concat(method) FROM pdv_payments WHERE sale_id=s.id) AS methods FROM pdv_sales s LEFT JOIN customers c ON c.id=s.customer_id LEFT JOIN users u ON u.id=s.seller_user_id WHERE ${where} ORDER BY s.number DESC LIMIT 300`, ...a) };
  });
  on('GET', '/pdv/sales/:id', (ctx, req, P) => {
    need(ctx, 'pdv.sell');
    const s = D.get(`SELECT s.*, c.name AS customer, c.document AS customer_doc, c.phone AS customer_phone, c.email AS customer_email, u.name AS seller, op.name AS operator, un.name AS unit_name FROM pdv_sales s LEFT JOIN customers c ON c.id=s.customer_id LEFT JOIN users u ON u.id=s.seller_user_id
      LEFT JOIN users op ON op.id=s.created_by JOIN units un ON un.id=s.unit_id WHERE s.id=? AND s.company_id=?`, P.id, ctx.company.id);
    if (!s || (!can(ctx, 'pdv.manage') && s.created_by !== ctx.user.id && s.seller_user_id !== ctx.user.id)) fail(404, 'Venda não encontrada');
    const co = D.get('SELECT c.name, b.display_name, b.logo_data FROM companies c LEFT JOIN company_branding b ON b.company_id=c.id WHERE c.id=?', ctx.company.id);
    const prof = D.get('SELECT legal_name, cpf_cnpj FROM billing_profiles WHERE company_id=?', ctx.company.id);
    return { ...s, items: D.all('SELECT * FROM pdv_sale_items WHERE sale_id=?', s.id), payments: D.all('SELECT method, amount_cents, received_cents, installments FROM pdv_payments WHERE sale_id=?', s.id),
      returns: D.all('SELECT kind, amount_cents, refund_method, items_json, created_at FROM pdv_returns WHERE sale_id=? ORDER BY created_at', s.id).map(r => ({ ...r, items: JSON.parse(r.items_json), items_json: undefined })),
      company: { name: co.display_name || co.name, logo: co.logo_data, legal_name: prof && prof.legal_name, document: prof && prof.cpf_cnpj }, footer: settings(ctx).receipt_footer };
  });
  // Cancelamento (mesmo dia, gestor): devolve tudo ao estoque e cancela/estorna no financeiro
  on('POST', '/pdv/sales/:id/cancel', async (ctx, req, P) => {
    need(ctx, 'pdv.manage');
    const s = D.get('SELECT * FROM pdv_sales WHERE id=? AND company_id=?', P.id, ctx.company.id); if (!s) fail(404, 'Venda não encontrada');
    if (s.status === 'canceled') fail(409, 'Venda já cancelada');
    if (D.get('SELECT 1 FROM pdv_returns WHERE sale_id=?', s.id)) fail(409, 'Venda com troca/devolução não pode ser cancelada');
    const b = await readJson(req), reason = V.str(b.reason, { name: 'Motivo', required: true, max: 300 }), St = require('./stock');
    D.tx(() => {
      D.run("UPDATE pdv_sales SET status='canceled', cancel_reason=?, canceled_at=? WHERE id=?", reason, D.now(), s.id);
      for (const it of D.all('SELECT * FROM pdv_sale_items WHERE sale_id=?', s.id))
        St.move(ctx, { product_id: it.product_id, unit_id: s.unit_id, kind: 'return', qty_m: it.qty_m, ref_type: 'pdv_cancel', ref_id: s.id, note: `Cancelamento da venda nº ${s.number}` });
      for (const p of D.all('SELECT fin_entry_id FROM pdv_payments WHERE sale_id=? AND fin_entry_id IS NOT NULL', s.id))
        D.run('UPDATE fin_entries SET paid_date=NULL, canceled_at=?, notes=?, updated_at=? WHERE id=? AND company_id=?', D.now(), `Venda PDV nº ${s.number} cancelada: ${reason}`.slice(0, 2000), D.now(), p.fin_entry_id, ctx.company.id);
    });
    LOG(ctx, req, 'cancel', 'pdv_sale', s.id, { reason: [null, reason] }); return { ok: true };
  });
  // Troca ou devolução parcial: itens voltam ao estoque; devolução em dinheiro sai do caixa e vira despesa paga no financeiro
  on('POST', '/pdv/sales/:id/return', async (ctx, req, P) => {
    need(ctx, 'pdv.manage');
    const s = D.get("SELECT * FROM pdv_sales WHERE id=? AND company_id=? AND status='completed'", P.id, ctx.company.id); if (!s) fail(404, 'Venda não encontrada');
    const b = await readJson(req), kind = V.oneOf(b.kind, ['return', 'exchange'], 'Tipo'), refund = V.oneOf(b.refund_method, ['cash', 'pix', 'card', 'credit_note', 'none'], 'Forma de devolução', kind === 'exchange' ? 'none' : 'cash');
    const reg = refund === 'cash' ? openRegister(ctx, s.unit_id) : null;
    if (refund === 'cash' && !reg) fail(409, 'Abra o seu caixa para devolver em dinheiro');
    const items = Array.isArray(b.items) ? b.items : []; if (!items.length) fail(400, 'Escolha os itens');
    const St = require('./stock'), lines = [];
    let amount = 0;
    for (const x of items) {
      const it = D.get('SELECT * FROM pdv_sale_items WHERE id=? AND sale_id=?', x.item_id, s.id); if (!it) fail(400, 'Item inválido');
      const q = Number(x.qty_m); if (!Number.isInteger(q) || q <= 0 || q > it.qty_m - it.returned_m) fail(400, `Quantidade inválida para ${it.description}`);
      const value = Math.round(it.total_cents * (q / it.qty_m) * (s.total_cents / (s.subtotal_cents || 1))); // proporcional, já com o desconto da venda
      lines.push({ it, q, value }); amount += value;
    }
    const id = D.uuid(), t = D.now();
    D.tx(() => {
      for (const l of lines) {
        D.run('UPDATE pdv_sale_items SET returned_m=returned_m+? WHERE id=?', l.q, l.it.id);
        St.move(ctx, { product_id: l.it.product_id, unit_id: s.unit_id, kind: 'return', qty_m: l.q, ref_type: 'pdv_return', ref_id: id, note: `${kind === 'exchange' ? 'Troca' : 'Devolução'} da venda nº ${s.number}` });
      }
      let fin = null;
      if (['cash', 'pix', 'card'].includes(refund) && amount > 0 && ctx.modules.active.has('finance')) {
        const F = require('./finance'); F.ensureSetup(ctx);
        const acc = (D.get("SELECT id FROM fin_accounts WHERE company_id=? AND archived_at IS NULL ORDER BY kind='cash' DESC, created_at LIMIT 1", ctx.company.id) || {}).id;
        fin = D.uuid();
        D.run(`INSERT INTO fin_entries (id, company_id, unit_id, kind, description, amount_cents, due_date, competence_date, paid_date, account_id, customer_id, document, notes, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          fin, ctx.company.id, s.unit_id, 'expense', `Devolução venda PDV nº ${s.number}`, amount, today(), today(), today(), acc, s.customer_id, `PDV ${s.number}`, 'Gerado pelo PDV', ctx.user.id, t, t);
      }
      D.run('INSERT INTO pdv_returns (id, company_id, sale_id, register_id, kind, amount_cents, refund_method, items_json, note, fin_entry_id, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
        id, ctx.company.id, s.id, reg ? reg.id : null, kind, amount, refund, JSON.stringify(lines.map(l => ({ item_id: l.it.id, description: l.it.description, qty_m: l.q, value_cents: l.value }))), V.str(b.note, { name: 'Observação', max: 300 }), fin, ctx.user.id, t);
    });
    LOG(ctx, req, kind, 'pdv_sale', s.id, { amount_cents: [null, amount], refund: [null, refund] });
    return { id, amount_cents: amount };
  });

  /* ----- relatórios ----- */
  on('GET', '/pdv/reports', (ctx, req) => {
    need(ctx, 'pdv.manage');
    const q = qs(req), cid = ctx.company.id, t = today();
    let from = isDate(q.get('from')) ? q.get('from') : t.slice(0, 8) + '01', to = isDate(q.get('to')) ? q.get('to') : t;
    if (from > to) [from, to] = [to, from];
    const base = "FROM pdv_sales s WHERE s.company_id=? AND s.status='completed' AND date(s.created_at,'-3 hours') BETWEEN ? AND ?", a = [cid, from, to];
    const tot = D.get(`SELECT count(*) n, COALESCE(sum(total_cents),0) v, COALESCE(sum(discount_cents),0) d ${base}`, ...a);
    const returns = D.get("SELECT COALESCE(sum(amount_cents),0) v FROM pdv_returns WHERE company_id=? AND date(created_at,'-3 hours') BETWEEN ? AND ?", cid, from, to).v;
    return { from, to, count: tot.n, total_cents: tot.v, discount_cents: tot.d, returns_cents: returns, avg_ticket_cents: tot.n ? Math.round(tot.v / tot.n) : null,
      by_method: D.all(`SELECT p.method, count(*) n, sum(p.amount_cents) v FROM pdv_payments p JOIN pdv_sales s ON s.id=p.sale_id WHERE s.company_id=? AND s.status='completed' AND date(s.created_at,'-3 hours') BETWEEN ? AND ? GROUP BY p.method ORDER BY v DESC`, ...a),
      by_seller: D.all(`SELECT s.seller_user_id, u.name AS seller, count(*) n, sum(s.total_cents) v, sum(s.total_cents * s.commission_bp / 10000) commission_cents FROM pdv_sales s LEFT JOIN users u ON u.id=s.seller_user_id WHERE s.company_id=? AND s.status='completed' AND date(s.created_at,'-3 hours') BETWEEN ? AND ? GROUP BY s.seller_user_id ORDER BY v DESC`, ...a),
      top_products: D.all(`SELECT i.product_id, i.description, sum(i.qty_m - i.returned_m) qty_m, sum(i.total_cents) v FROM pdv_sale_items i JOIN pdv_sales s ON s.id=i.sale_id WHERE s.company_id=? AND s.status='completed' AND date(s.created_at,'-3 hours') BETWEEN ? AND ? GROUP BY i.product_id ORDER BY v DESC LIMIT 15`, ...a),
      by_day: D.all(`SELECT date(s.created_at,'-3 hours') d, count(*) n, sum(s.total_cents) v ${base} GROUP BY d ORDER BY d`, ...a) };
  });
}

module.exports = { register, METHODS };
