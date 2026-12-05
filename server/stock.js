'use strict';
// BOUT Stock: produtos, saldos por unidade (disponível, reservado, mínimo, a receber), movimentações auditáveis,
// compras com recebimento (custo médio e conta a pagar no Finance sem duplicar), inventários, transferências,
// histórico de custos, curva ABC, giro e sugestões de reposição.
const D = require('./db');
const { fail, readJson, ipOf, V } = require('./http');
const { can, need } = require('./access');
const audit = require('./audit');
const Bulk = require('./bulk');

const TZ = -3 * 36e5;
const today = () => new Date(Date.now() + TZ).toISOString().slice(0, 10);
const LOG = (ctx, req, action, entity, id, changes) => audit.log({ companyId: ctx.company.id, userId: ctx.user.id, action, entity, entityId: id, changes, ip: ipOf(req) });
const qs = req => new URL(req.url, 'http://x').searchParams;
const isDate = v => /^\d{4}-\d{2}-\d{2}$/.test(v || '') && !isNaN(Date.parse(v + 'T00:00:00Z'));
const UNITS = ['UN', 'KG', 'G', 'L', 'ML', 'M', 'CX', 'PC', 'PAR', 'KIT'];
const money = (v, name, def = null) => { if (v === undefined || v === null || v === '') return def; const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > 1e10) fail(400, `${name} inválido`); return n; };
// quantidades chegam em milésimos (inteiro). Ex.: 1,5 kg = 1500
const qtyM = (v, name = 'Quantidade', { allowZero = false, allowNeg = false } = {}) => {
  const n = Number(v); if (!Number.isInteger(n)) fail(400, `${name} inválida`);
  if (!allowNeg && n < 0) fail(400, `${name} não pode ser negativa`); if (!allowZero && n === 0) fail(400, `${name} precisa ser maior que zero`);
  if (Math.abs(n) > 1e12) fail(400, `${name} muito alta`); return n;
};
const fmtQ = q => (q / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
const primaryUnit = cid => D.get('SELECT id FROM units WHERE company_id=? AND archived_at IS NULL ORDER BY is_primary DESC, name LIMIT 1', cid).id;
const unitOf = (cid, id) => { const u = id || primaryUnit(cid); if (!D.get('SELECT 1 FROM units WHERE id=? AND company_id=? AND archived_at IS NULL', u, cid)) fail(400, 'Unidade inválida'); return u; };

/* ---------- movimentar (usado também pelo PDV e outros módulos) ---------- */
// qty_m > 0 entra, < 0 sai. Entradas com custo recalculam o custo médio. Saldo negativo só em ajuste/inventário.
function move(ctx, { product_id, unit_id, kind, qty_m, unit_value_cents = null, ref_type = null, ref_id = null, note = null, allowNegative = false }) {
  const cid = ctx.company.id;
  const p = D.get('SELECT * FROM stk_products WHERE id=? AND company_id=?', product_id, cid); if (!p) fail(400, 'Produto inválido');
  D.run('INSERT OR IGNORE INTO stk_balances (company_id, product_id, unit_id, qty_m, reserved_m) VALUES (?,?,?,0,0)', cid, product_id, unit_id);
  const b = D.get('SELECT qty_m FROM stk_balances WHERE product_id=? AND unit_id=?', product_id, unit_id);
  const after = b.qty_m + qty_m;
  if (after < 0 && !allowNegative) fail(409, `Saldo insuficiente de ${p.name}: há ${fmtQ(b.qty_m)} ${p.unit}`);
  if (qty_m > 0 && unit_value_cents !== null && ['in', 'purchase', 'return'].includes(kind)) {
    const total = D.get('SELECT COALESCE(sum(qty_m),0) q FROM stk_balances WHERE product_id=?', product_id).q; // custo médio é da empresa toda
    const avg = total > 0 ? Math.round((total * p.avg_cost_cents + qty_m * unit_value_cents) / (total + qty_m)) : unit_value_cents;
    D.run('UPDATE stk_products SET avg_cost_cents=?, updated_at=? WHERE id=?', Math.max(0, avg), D.now(), product_id);
  }
  D.run('UPDATE stk_balances SET qty_m=? WHERE product_id=? AND unit_id=?', after, product_id, unit_id);
  D.run(`INSERT INTO stk_moves (id, company_id, product_id, unit_id, kind, qty_m, unit_value_cents, balance_after_m, ref_type, ref_id, note, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    D.uuid(), cid, product_id, unit_id, kind, qty_m, unit_value_cents, after, ref_type, ref_id, note, ctx.user ? ctx.user.id : null, D.now());
  return after;
}
function reserve(ctx, product_id, unit_id, delta_m) {
  D.run('INSERT OR IGNORE INTO stk_balances (company_id, product_id, unit_id, qty_m, reserved_m) VALUES (?,?,?,0,0)', ctx.company.id, product_id, unit_id);
  const b = D.get('SELECT qty_m, reserved_m FROM stk_balances WHERE product_id=? AND unit_id=?', product_id, unit_id);
  const r = b.reserved_m + delta_m;
  if (r < 0) fail(409, 'Não há reserva suficiente para liberar');
  if (delta_m > 0 && r > b.qty_m) fail(409, 'Reserva maior que o saldo disponível');
  D.run('UPDATE stk_balances SET reserved_m=? WHERE product_id=? AND unit_id=?', r, product_id, unit_id);
}

/* ---------- consultas ---------- */
const incomingSql = `COALESCE((SELECT sum(i.qty_m) FROM stk_purchase_items i JOIN stk_purchases pu ON pu.id=i.purchase_id WHERE i.product_id=p.id AND pu.status='ordered'),0)`;
// Busca de produtos e peças (regra padrão do BOUT: começo das palavras, códigos e parecidos) sobre nome, SKU, código de
// barras, fabricante, cor, tamanho, códigos equivalentes e aplicação (montadora, modelo, motor). Ano dito ("amor gol g4
// 2001") precisa caber na faixa de uma aplicação que também combine com o veículo dito, ou na faixa escrita no nome
// ("2000/2005"). Devolve [{ id, score, app }] do mais certo para o menos.
const TM = require('./textmatch');
const YEAR = /^(19|20)\d{2}$/;
function nameYears(name) {
  const out = [], re = /(?:^|[^0-9])((?:19|20)?\d{2})\s*(?:\/|-|a|ate|>)\s*((?:19|20)?\d{2})(?![0-9])/g, f = D.fold(name || ''); let m;
  const y = s => { const n = Number(s); return s.length === 2 ? n + (n >= 50 ? 1900 : 2000) : n; };
  while ((m = re.exec(f))) { const a = y(m[1]), b = y(m[2]); if (a >= 1900 && b >= a && b <= 2100) out.push([a, b]); }
  return out;
}
function productSearch(cid, q, { archived = false, limit = 1000 } = {}) {
  const ws = TM.tokens(q), years = ws.filter(w => YEAR.test(w)).map(Number), terms = ws.filter(w => !YEAR.test(w)).join(' ');
  if (!ws.length) return null;
  const apps = `(SELECT group_concat(a.make || ' ' || a.model || ' ' || COALESCE(a.engine,''), ' ') FROM ap_applications a WHERE a.product_id=p.id AND a.archived_at IS NULL)`;
  const refs = `(SELECT group_concat(r.code || ' ' || r.code_norm || ' ' || COALESCE(r.brand,''), ' ') FROM ap_cross_refs r WHERE r.product_id=p.id AND r.archived_at IS NULL)`;
  const cand = D.all(`SELECT p.id, p.name, p.sku, p.barcode, p.manufacturer, p.color, p.size, ${refs} AS refs FROM stk_products p WHERE p.company_id=? AND p.archived_at IS ${archived ? 'NOT ' : ''}NULL
    AND bout_match(p.name || ' ' || p.sku || ' ' || COALESCE(p.barcode,'') || ' ' || COALESCE(p.manufacturer,'') || ' ' || COALESCE(p.color,'') || ' ' || COALESCE(p.size,'') || ' ' || COALESCE(${apps},'') || ' ' || COALESCE(${refs},''), ?) LIMIT ?`, cid, terms, limit);
  if (!cand.length) return [];
  const byP = new Map();
  for (let i = 0; i < cand.length; i += 500) {
    const ids = cand.slice(i, i + 500).map(c => c.id);
    for (const a of D.all(`SELECT product_id, make, model, engine, year_from, year_to, status FROM ap_applications WHERE company_id=? AND archived_at IS NULL AND product_id IN (${ids.map(() => '?').join(',')})`, cid, ...ids)) (byP.get(a.product_id) || byP.set(a.product_id, []).get(a.product_id)).push(a);
  }
  const first = TM.tokens(terms)[0] || '', out = [];
  for (const c of cand) {
    const base = [c.name, c.sku, c.barcode, c.manufacturer, c.color, c.size, c.refs].filter(Boolean).join(' ');
    let best = null;
    // sem aplicação: tudo no cadastro do produto; ano dito precisa estar na faixa do nome (ou escrito no nome)
    const bs = TM.score(base, terms);
    if (bs && years.every(y => nameYears(c.name).some(([a, b]) => y >= a && y <= b) || TM.words(c.name).includes(String(y)))) best = { score: bs, app: null };
    for (const a of byP.get(c.id) || []) {
      if (years.some(y => y < a.year_from || y > a.year_to)) continue;
      const s = TM.score(`${base} ${a.make} ${a.model} ${a.engine || ''}`, terms); if (!s) continue;
      const sc = s + (years.length ? 2 : 0) + (a.status === 'confirmed' ? 2 : 0);
      if (!best || sc > best.score) best = { score: sc, app: { make: a.make, model: a.model, engine: a.engine, year_from: a.year_from, year_to: a.year_to, confirmed: a.status === 'confirmed' } };
    }
    if (!best) continue;
    if (first && TM.words(c.name)[0] && TM.words(c.name)[0].startsWith(first)) best.score += 3;
    out.push({ id: c.id, name: c.name, ...best });
  }
  return out.sort((x, y) => y.score - x.score || x.name.localeCompare(y.name, 'pt-BR'));
}
// Similares: peças de outras marcas com o mesmo código equivalente (original/paralelo/fabricante) das achadas
function similarProducts(cid, ids, limit = 8) {
  if (!ids.length) return [];
  return D.all(`SELECT p2.id, min(r1.product_id) AS similar_of FROM ap_cross_refs r1 JOIN ap_cross_refs r2 ON r2.company_id=r1.company_id AND r2.code_norm=r1.code_norm AND r2.product_id<>r1.product_id AND r2.archived_at IS NULL
      JOIN stk_products p2 ON p2.id=r2.product_id AND p2.archived_at IS NULL WHERE r1.company_id=? AND r1.archived_at IS NULL AND r1.product_id IN (${ids.map(() => '?').join(',')})
      AND p2.id NOT IN (${ids.map(() => '?').join(',')}) GROUP BY p2.id LIMIT ?`, cid, ...ids, ...ids, limit);
}
function productRows(cid, { unit = null, q = '', ids = null, category = null, supplier = null, archived = false, low = false, limit = 50, offset = 0 } = {}) {
  let where = `p.company_id=? AND p.archived_at IS ${archived ? 'NOT ' : ''}NULL`; const args = [cid];
  if (ids) { if (!ids.length) return { total: 0, rows: [] }; where += ` AND p.id IN (${ids.map(() => '?').join(',')})`; args.push(...ids); }
  let rank = null, hits = null;
  if (q) {
    hits = productSearch(cid, q, { archived });
    if (hits) { if (!hits.length) return { total: 0, rows: [], hits: [] }; rank = new Map(hits.map((h, i) => [h.id, i])); where += ` AND p.id IN (${hits.map(() => '?').join(',')})`; args.push(...hits.map(h => h.id)); }
  }
  if (category) { where += ' AND p.category_id=?'; args.push(category); }
  if (supplier) { where += ' AND p.supplier_id=?'; args.push(supplier); }
  const balJoin = unit ? 'AND b.unit_id=?' : '';
  const sel = `SELECT p.*, c.name AS category, s.name AS supplier, COALESCE(sum(b.qty_m),0) AS qty_m, COALESCE(sum(b.reserved_m),0) AS reserved_m, ${incomingSql} AS incoming_m
    FROM stk_products p LEFT JOIN stk_categories c ON c.id=p.category_id LEFT JOIN stk_suppliers s ON s.id=p.supplier_id LEFT JOIN stk_balances b ON b.product_id=p.id ${balJoin}
    WHERE ${where} GROUP BY p.id ${low ? 'HAVING (COALESCE(sum(b.qty_m),0) - COALESCE(sum(b.reserved_m),0)) <= p.min_qty_m AND p.min_qty_m > 0' : ''}`;
  const a = unit ? [unit, ...args] : args;
  if (rank) {   // busca: ordem do mais certo (aplicação que serve, começo do nome) e não alfabética
    const all = D.all(sel, ...a).sort((x, y) => rank.get(x.id) - rank.get(y.id)), H = new Map(hits.map(h => [h.id, h]));
    return { total: all.length, rows: all.slice(offset, offset + limit).map(r => ({ ...r, available_m: r.qty_m - r.reserved_m, fits: H.get(r.id).app })) };
  }
  const total = D.get(`SELECT count(*) n FROM (${sel})`, ...a).n;
  const rows = D.all(`${sel} ORDER BY p.name COLLATE NOCASE LIMIT ? OFFSET ?`, ...a, limit, offset);
  return { total, rows: rows.map(r => ({ ...r, available_m: r.qty_m - r.reserved_m })) };
}
// Curva ABC, giro e reposição no período (saídas = vendas, saídas manuais e perdas)
function analytics(cid, from, to) {
  const days = Math.max(1, Math.round((Date.parse(to) - Date.parse(from)) / 864e5) + 1);
  const outs = D.all(`SELECT m.product_id, -sum(m.qty_m) out_m, -sum(m.qty_m * COALESCE(m.unit_value_cents, p.avg_cost_cents)) / 1000 AS value_cents
    FROM stk_moves m JOIN stk_products p ON p.id=m.product_id WHERE m.company_id=? AND m.kind IN ('sale','out','loss') AND date(m.created_at,'-3 hours') BETWEEN ? AND ? GROUP BY m.product_id`, cid, from, to);
  const prods = productRows(cid, { limit: 100000 }).rows;
  const byId = new Map(outs.map(o => [o.product_id, o]));
  const totalValue = outs.reduce((a, o) => a + Math.max(0, o.value_cents), 0);
  let acc = 0;
  const abc = outs.filter(o => o.value_cents > 0).sort((a, b) => b.value_cents - a.value_cents).map(o => {
    const share = totalValue ? acc / totalValue : 0; acc += o.value_cents; const p = prods.find(x => x.id === o.product_id) || {}; // classe pela fatia acumulada antes do item
    return { product_id: o.product_id, name: p.name, sku: p.sku, unit: p.unit, out_m: o.out_m, value_cents: Math.round(o.value_cents), share_pct: totalValue ? Math.round((o.value_cents / totalValue) * 1000) / 10 : 0, class: share < 0.8 ? 'A' : share < 0.95 ? 'B' : 'C' };
  });
  // Estoque médio aproximado: (saldo no início + saldo atual) / 2, reconstruído pelo histórico
  const turnover = prods.map(p => {
    const o = byId.get(p.id), out_m = o ? o.out_m : 0;
    const since = D.get('SELECT COALESCE(sum(qty_m),0) d FROM stk_moves WHERE company_id=? AND product_id=? AND date(created_at,\'-3 hours\') >= ?', cid, p.id, from).d;
    const start = p.qty_m - since, avg = (start + p.qty_m) / 2;
    const daily = out_m / days;
    return { product_id: p.id, name: p.name, sku: p.sku, unit: p.unit, qty_m: p.qty_m, out_m, turnover: avg > 0 ? Math.round((out_m / avg) * 100) / 100 : null, coverage_days: daily > 0 ? Math.floor(p.available_m / daily) : null };
  }).filter(x => x.out_m > 0 || x.qty_m > 0).sort((a, b) => (b.turnover ?? -1) - (a.turnover ?? -1));
  // Reposição: disponível + a receber abaixo do mínimo, ou cobertura menor que 15 dias
  const restock = prods.map(p => {
    const o = byId.get(p.id), daily = o ? o.out_m / days : 0, projected = p.available_m + p.incoming_m;
    const target = Math.max(p.min_qty_m * 2, Math.ceil(daily * 30));
    const need_ = projected <= p.min_qty_m && p.min_qty_m > 0 || (daily > 0 && projected / daily < 15);
    return need_ ? { product_id: p.id, name: p.name, sku: p.sku, unit: p.unit, available_m: p.available_m, incoming_m: p.incoming_m, min_qty_m: p.min_qty_m, daily_out_m: Math.round(daily), suggested_m: Math.max(0, target - projected), supplier_id: p.supplier_id, supplier: p.supplier, avg_cost_cents: p.avg_cost_cents } : null;
  }).filter(Boolean);
  return { from, to, days, abc, turnover, restock, stock_value_cents: Math.round(prods.reduce((a, p) => a + (p.qty_m > 0 ? p.qty_m * p.avg_cost_cents / 1000 : 0), 0)) };
}

/* ---------- validações ---------- */
function readProduct(ctx, b) {
  const cid = ctx.company.id;
  const o = { name: V.str(b.name, { name: 'Nome', required: true, max: 160 }), sku: V.str(b.sku, { name: 'SKU (código interno)', required: true, max: 60 }),
    barcode: V.str(b.barcode, { name: 'Código de barras', max: 60 }), unit: V.oneOf(b.unit, UNITS, 'Unidade de medida', 'UN'),
    category_id: b.category_id || null, supplier_id: b.supplier_id || null, price_cents: money(b.price_cents, 'Preço de venda'),
    min_qty_m: b.min_qty_m === undefined || b.min_qty_m === null || b.min_qty_m === '' ? 0 : qtyM(b.min_qty_m, 'Estoque mínimo', { allowZero: true }), notes: V.str(b.notes, { name: 'Observações', max: 2000 }) };
  if (o.barcode && !/^[0-9A-Za-z.\-]{4,60}$/.test(o.barcode)) fail(400, 'Código de barras inválido');
  if (o.category_id && !D.get('SELECT 1 FROM stk_categories WHERE id=? AND company_id=?', o.category_id, cid)) fail(400, 'Categoria inválida');
  if (o.supplier_id && !D.get('SELECT 1 FROM stk_suppliers WHERE id=? AND company_id=?', o.supplier_id, cid)) fail(400, 'Fornecedor inválido');
  return o;
}
const PCOLS = ['name', 'sku', 'barcode', 'unit', 'category_id', 'supplier_id', 'price_cents', 'min_qty_m', 'notes'];
// Dados fiscais (NF-e/NFC-e): só os campos enviados são alterados
function readFiscal(b) {
  const o = {}, dg = v => String(v ?? '').replace(/\D/g, '');
  if ('ncm' in b) { const v = dg(b.ncm); if (v && v.length !== 8) fail(400, 'NCM: 8 números'); o.ncm = v || null; }
  if ('cest' in b) { const v = dg(b.cest); if (v && v.length !== 7) fail(400, 'CEST: 7 números'); o.cest = v || null; }
  if ('fiscal_origin' in b) { const v = b.fiscal_origin === '' || b.fiscal_origin === null ? null : Number(b.fiscal_origin); if (v !== null && !(Number.isInteger(v) && v >= 0 && v <= 8)) fail(400, 'Origem da mercadoria inválida'); o.fiscal_origin = v; }
  if ('cfop' in b) { const v = dg(b.cfop); if (v && !/^[5-7]\d{3}$/.test(v)) fail(400, 'CFOP de saída inválido (4 números começando com 5, 6 ou 7)'); o.cfop = v || null; }
  return o;
}
const saveFiscal = (id, f) => { const k = Object.keys(f); if (k.length) D.run(`UPDATE stk_products SET ${k.map(x => x + '=?').join(',')} WHERE id=?`, ...k.map(x => f[x]), id); };
const uniqueErr = e => { if (/UNIQUE.*sku|stk_products\.company_id, stk_products\.sku/.test(e.message)) fail(409, 'Já existe um produto com esse SKU'); if (/barcode/.test(e.message)) fail(409, 'Já existe um produto com esse código de barras'); throw e; };

function register(on) {
  on('GET', '/stock/setup', ctx => {
    need(ctx, 'stock.view');
    const cid = ctx.company.id;
    return { today: today(), units_list: D.all('SELECT id, name, is_primary FROM units WHERE company_id=? AND archived_at IS NULL ORDER BY is_primary DESC, name', cid), measure_units: UNITS,
      categories: D.all('SELECT * FROM stk_categories WHERE company_id=? ORDER BY archived_at IS NOT NULL, name COLLATE NOCASE', cid),
      suppliers: D.all('SELECT * FROM stk_suppliers WHERE company_id=? ORDER BY archived_at IS NOT NULL, name COLLATE NOCASE', cid),
      profile: (D.get('SELECT profile_key FROM company_profiles WHERE company_id=?', cid) || {}).profile_key || null,
      can: { manage: can(ctx, 'stock.manage'), purchase: can(ctx, 'stock.purchase'), counter: can(ctx, 'stock.counter'), approve: can(ctx, 'stock.approve'), finance: can(ctx, 'finance.manage') && ctx.modules.active.has('finance') } };
  });
  for (const [path, table, label] of [['categories', 'stk_categories', 'Categoria'], ['suppliers', 'stk_suppliers', 'Fornecedor']]) {
    const perm = path === 'suppliers' ? 'stock.purchase' : 'stock.manage';
    const read = b => path === 'categories' ? { name: V.str(b.name, { name: 'Nome', required: true, max: 80 }) }
      : { name: V.str(b.name, { name: 'Nome', required: true, max: 120 }), document: V.str(b.document, { name: 'CNPJ/CPF', max: 30 }), phone: V.str(b.phone, { name: 'Telefone', max: 30 }), email: b.email ? V.email(b.email, false) : null, notes: V.str(b.notes, { name: 'Observações', max: 2000 }) };
    on('POST', `/stock/${path}`, async (ctx, req) => {
      need(ctx, perm); const o = read(await readJson(req)), id = D.uuid(), t = D.now(), cols = Object.keys(o);
      try { D.run(`INSERT INTO ${table} (id, company_id, ${cols.join(',')}, created_at${path === 'suppliers' ? ', updated_at' : ''}) VALUES (?,?,${cols.map(() => '?').join(',')},?${path === 'suppliers' ? ',?' : ''})`, id, ctx.company.id, ...cols.map(k => o[k]), t, ...(path === 'suppliers' ? [t] : [])); }
      catch (e) { if (/UNIQUE/.test(e.message)) fail(409, `${label} já existe`); throw e; }
      LOG(ctx, req, 'create', table, id, audit.diff(null, o)); return { id };
    });
    on('PUT', `/stock/${path}/:id`, async (ctx, req, P) => {
      need(ctx, perm); const old = D.get(`SELECT * FROM ${table} WHERE id=? AND company_id=?`, P.id, ctx.company.id); if (!old) fail(404, `${label} não encontrado(a)`);
      const o = read(await readJson(req)), cols = Object.keys(o);
      try { D.run(`UPDATE ${table} SET ${cols.map(k => k + '=?').join(',')}${path === 'suppliers' ? ', updated_at=?' : ''} WHERE id=?`, ...cols.map(k => o[k]), ...(path === 'suppliers' ? [D.now()] : []), old.id); }
      catch (e) { if (/UNIQUE/.test(e.message)) fail(409, `${label} já existe`); throw e; }
      LOG(ctx, req, 'update', table, old.id, audit.diff(old, o)); return { ok: true };
    });
    on('POST', `/stock/${path}/:id/archive`, async (ctx, req, P) => {
      need(ctx, perm); const b = await readJson(req);
      const r = D.run(`UPDATE ${table} SET archived_at=? WHERE id=? AND company_id=?`, b.restore ? null : D.now(), P.id, ctx.company.id); if (!r.changes) fail(404, `${label} não encontrado(a)`);
      LOG(ctx, req, b.restore ? 'restore' : 'archive', table, P.id); return { ok: true };
    });
  }

  /* ----- produtos ----- */
  on('GET', '/stock/products', (ctx, req) => {
    need(ctx, 'stock.view');
    const q = qs(req), page = Math.max(1, parseInt(q.get('page'), 10) || 1), size = q.get('export') === '1' ? 10000 : 50;
    const r = productRows(ctx.company.id, { unit: q.get('unit') || null, q: (q.get('q') || '').trim().slice(0, 80), category: q.get('category') || null, supplier: q.get('supplier') || null, archived: q.get('archived') === '1', low: q.get('low') === '1', limit: size, offset: (page - 1) * size });
    return { ...r, page, pages: Math.max(1, Math.ceil(r.total / size)) };
  });
  on('GET', '/stock/products/:id', (ctx, req, P) => {
    need(ctx, 'stock.view');
    const cid = ctx.company.id, p = D.get('SELECT * FROM stk_products WHERE id=? AND company_id=?', P.id, cid); if (!p) fail(404, 'Produto não encontrado');
    return { ...p, incoming_m: D.get(`SELECT ${incomingSql.replace(/p\.id/g, '?')} v`, p.id).v,
      balances: D.all('SELECT b.unit_id, u.name AS unit_name, b.qty_m, b.reserved_m FROM stk_balances b JOIN units u ON u.id=b.unit_id WHERE b.product_id=? ORDER BY u.is_primary DESC, u.name', p.id),
      moves: D.all('SELECT m.*, u.name AS unit_name, us.name AS user FROM stk_moves m JOIN units u ON u.id=m.unit_id LEFT JOIN users us ON us.id=m.created_by WHERE m.company_id=? AND m.product_id=? ORDER BY m.created_at DESC LIMIT 60', cid, p.id),
      cost_history: D.all("SELECT date(created_at,'-3 hours') AS date, unit_value_cents, qty_m, kind FROM stk_moves WHERE company_id=? AND product_id=? AND qty_m > 0 AND unit_value_cents IS NOT NULL AND kind IN ('in','purchase') ORDER BY created_at DESC LIMIT 20", cid, p.id) };
  });
  on('GET', '/stock/lookup', (ctx, req) => {
    need(ctx, 'stock.view');
    const code = (qs(req).get('code') || '').trim().slice(0, 60); if (!code) fail(400, 'Informe o código');
    const p = D.get('SELECT id FROM stk_products WHERE company_id=? AND archived_at IS NULL AND (barcode=? OR sku=?)', ctx.company.id, code, code);
    if (!p) fail(404, 'Produto não encontrado para esse código');
    return productRows(ctx.company.id, { q: code, limit: 5 }).rows.find(r => r.id === p.id);
  });
  on('POST', '/stock/products', async (ctx, req) => {
    need(ctx, 'stock.manage');
    const b = await readJson(req), o = readProduct(ctx, b), fis = readFiscal(b), id = D.uuid(), t = D.now(), cid = ctx.company.id;
    const initial = b.initial_qty_m ? qtyM(b.initial_qty_m, 'Estoque inicial') : 0, cost = money(b.initial_cost_cents, 'Custo', 0);
    try {
      D.tx(() => {
        D.run(`INSERT INTO stk_products (id, company_id, ${PCOLS.join(',')}, avg_cost_cents, created_at, updated_at) VALUES (?,?,${PCOLS.map(() => '?').join(',')},?,?,?)`, id, cid, ...PCOLS.map(k => o[k]), cost, t, t);
        saveFiscal(id, fis);
        if (initial) move(ctx, { product_id: id, unit_id: unitOf(cid, b.unit_id), kind: 'in', qty_m: initial, unit_value_cents: cost, note: 'Estoque inicial' });
      });
    } catch (e) { uniqueErr(e); }
    LOG(ctx, req, 'create', 'stk_product', id, audit.diff(null, { ...o, ...fis })); return { id };
  });
  on('PUT', '/stock/products/:id', async (ctx, req, P) => {
    need(ctx, 'stock.manage');
    const old = D.get('SELECT * FROM stk_products WHERE id=? AND company_id=?', P.id, ctx.company.id); if (!old) fail(404, 'Produto não encontrado');
    const b = await readJson(req), o = readProduct(ctx, b), fis = readFiscal(b);
    try { D.tx(() => { D.run(`UPDATE stk_products SET ${PCOLS.map(k => k + '=?').join(',')}, updated_at=? WHERE id=?`, ...PCOLS.map(k => o[k]), D.now(), old.id); saveFiscal(old.id, fis); }); } catch (e) { uniqueErr(e); }
    LOG(ctx, req, 'update', 'stk_product', old.id, audit.diff(old, { ...o, ...fis })); return { ok: true };
  });
  // Ações em massa na lista de produtos: arquivar, restaurar, trocar categoria ou fornecedor e reajustar preço (%).
  on('POST', '/stock/products/bulk', async (ctx, req) => {
    need(ctx, 'stock.manage');
    const b = await readJson(req), list = Bulk.ids(b.ids), cid = ctx.company.id;
    const action = V.oneOf(b.action, ['archive', 'restore', 'category', 'supplier', 'price_pct'], 'Ação');
    let ref = null, pct = 0;
    if (action === 'category' && b.category_id) { ref = String(b.category_id); if (!D.get('SELECT 1 FROM stk_categories WHERE id=? AND company_id=? AND archived_at IS NULL', ref, cid)) fail(400, 'Categoria inválida'); }
    if (action === 'supplier' && b.supplier_id) { ref = String(b.supplier_id); if (!D.get('SELECT 1 FROM stk_suppliers WHERE id=? AND company_id=? AND archived_at IS NULL', ref, cid)) fail(400, 'Fornecedor inválido'); }
    if (action === 'price_pct') { pct = Number(b.pct); if (!Number.isFinite(pct) || pct === 0 || pct < -90 || pct > 500) fail(400, 'Reajuste entre -90% e +500%'); }
    return D.tx(() => Bulk.each(list, id => {
      const p = D.get('SELECT id, archived_at, category_id, supplier_id, price_cents FROM stk_products WHERE id=? AND company_id=?', id, cid);
      if (!p) return 'Produto não encontrado';
      if (action === 'archive') { if (p.archived_at) return 'Já arquivado'; D.run('UPDATE stk_products SET archived_at=?, updated_at=? WHERE id=?', D.now(), D.now(), id); LOG(ctx, req, 'archive', 'stk_product', id, { bulk: [null, true] }); }
      else if (action === 'restore') { if (!p.archived_at) return 'Não está arquivado'; D.run('UPDATE stk_products SET archived_at=NULL, updated_at=? WHERE id=?', D.now(), id); LOG(ctx, req, 'restore', 'stk_product', id, { bulk: [null, true] }); }
      else if (action === 'category' || action === 'supplier') {
        const col = action + '_id'; if (p[col] === ref) return 'Já está assim';
        D.run(`UPDATE stk_products SET ${col}=?, updated_at=? WHERE id=?`, ref, D.now(), id); LOG(ctx, req, 'update', 'stk_product', id, { [col]: [p[col], ref], bulk: [null, true] });
      } else {
        if (!p.price_cents) return 'Sem preço de venda';
        const np = Math.max(1, Math.round(p.price_cents * (100 + pct) / 100));
        D.run('UPDATE stk_products SET price_cents=?, updated_at=? WHERE id=?', np, D.now(), id); LOG(ctx, req, 'update', 'stk_product', id, { price_cents: [p.price_cents, np], bulk: [null, true] });
      }
      return true;
    }));
  });
  on('POST', '/stock/products/:id/archive', async (ctx, req, P) => {
    need(ctx, 'stock.manage'); const b = await readJson(req);
    const r = D.run('UPDATE stk_products SET archived_at=?, updated_at=? WHERE id=? AND company_id=?', b.restore ? null : D.now(), D.now(), P.id, ctx.company.id); if (!r.changes) fail(404, 'Produto não encontrado');
    LOG(ctx, req, b.restore ? 'restore' : 'archive', 'stk_product', P.id); return { ok: true };
  });
  on('POST', '/stock/products/:id/reserve', async (ctx, req, P) => {
    need(ctx, 'stock.manage');
    const b = await readJson(req), cid = ctx.company.id;
    if (!D.get('SELECT 1 FROM stk_products WHERE id=? AND company_id=?', P.id, cid)) fail(404, 'Produto não encontrado');
    const u = unitOf(cid, b.unit_id), d = qtyM(b.qty_m, 'Quantidade', { allowNeg: true });
    D.tx(() => reserve(ctx, P.id, u, d));
    LOG(ctx, req, d > 0 ? 'reserve' : 'unreserve', 'stk_product', P.id, { unit_id: [null, u], qty_m: [null, d], note: [null, V.str(b.note, { name: 'Motivo', max: 300 })] }); return { ok: true };
  });

  /* ----- movimentações ----- */
  on('GET', '/stock/moves', (ctx, req) => {
    need(ctx, 'stock.view');
    const q = qs(req), cid = ctx.company.id; let where = 'm.company_id=?'; const a = [cid];
    const k = q.get('kind'); if (k) { where += ' AND m.kind=?'; a.push(k); }
    const u = q.get('unit'); if (u) { where += ' AND m.unit_id=?'; a.push(u); }
    const p = q.get('product'); if (p) { where += ' AND m.product_id=?'; a.push(p); }
    if (isDate(q.get('from'))) { where += ' AND date(m.created_at,\'-3 hours\') >= ?'; a.push(q.get('from')); }
    if (isDate(q.get('to'))) { where += ' AND date(m.created_at,\'-3 hours\') <= ?'; a.push(q.get('to')); }
    const page = Math.max(1, parseInt(q.get('page'), 10) || 1);
    const total = D.get(`SELECT count(*) n FROM stk_moves m WHERE ${where}`, ...a).n;
    return { total, page, pages: Math.max(1, Math.ceil(total / 50)), rows: D.all(`SELECT m.*, p.name AS product, p.sku, p.unit, un.name AS unit_name, us.name AS user FROM stk_moves m JOIN stk_products p ON p.id=m.product_id JOIN units un ON un.id=m.unit_id LEFT JOIN users us ON us.id=m.created_by WHERE ${where} ORDER BY m.created_at DESC LIMIT 50 OFFSET ?`, ...a, (page - 1) * 50) };
  });
  on('POST', '/stock/moves', async (ctx, req) => {
    need(ctx, 'stock.manage');
    const b = await readJson(req), cid = ctx.company.id;
    const kind = V.oneOf(b.kind, ['in', 'out', 'loss', 'adjust', 'return'], 'Tipo');
    const u = unitOf(cid, b.unit_id), note = V.str(b.note, { name: 'Observação', max: 300 });
    if (['adjust', 'loss'].includes(kind) && !note) fail(400, 'Informe o motivo do ajuste ou da perda');
    let q = qtyM(b.qty_m, 'Quantidade', { allowNeg: kind === 'adjust' });
    if (['out', 'loss'].includes(kind)) q = -Math.abs(q);
    const cost = ['in', 'return'].includes(kind) ? money(b.unit_cost_cents, 'Custo unitário') : null;
    const after = D.tx(() => move(ctx, { product_id: b.product_id, unit_id: u, kind, qty_m: q, unit_value_cents: cost, note, allowNegative: kind === 'adjust' }));
    LOG(ctx, req, 'move', 'stk_product', b.product_id, { kind: [null, kind], qty_m: [null, q], unit_id: [null, u] });
    return { balance_m: after };
  });
  on('POST', '/stock/transfers', async (ctx, req) => {
    need(ctx, 'stock.manage');
    const b = await readJson(req), cid = ctx.company.id, from = unitOf(cid, b.from_unit_id), to = unitOf(cid, b.to_unit_id);
    if (from === to) fail(400, 'Escolha unidades diferentes');
    const items = Array.isArray(b.items) ? b.items.slice(0, 200) : fail(400, 'Itens inválidos');
    if (!items.length) fail(400, 'Adicione ao menos um produto');
    const ref = D.uuid(), note = V.str(b.note, { name: 'Observação', max: 300 });
    D.tx(() => { for (const it of items) { const q = qtyM(it.qty_m); move(ctx, { product_id: it.product_id, unit_id: from, kind: 'transfer_out', qty_m: -q, ref_type: 'transfer', ref_id: ref, note }); move(ctx, { product_id: it.product_id, unit_id: to, kind: 'transfer_in', qty_m: q, ref_type: 'transfer', ref_id: ref, note }); } });
    LOG(ctx, req, 'transfer', 'stk_transfer', ref, { from: [null, from], to: [null, to], items: [null, items.length] }); return { id: ref };
  });

  /* ----- compras ----- */
  function readPurchase(ctx, b) {
    const cid = ctx.company.id;
    const items = Array.isArray(b.items) ? b.items.slice(0, 300) : [];
    if (!items.length) fail(400, 'Adicione ao menos um produto');
    const it = items.map((x, i) => { if (!D.get('SELECT 1 FROM stk_products WHERE id=? AND company_id=?', x.product_id, cid)) fail(400, `Produto do item ${i + 1} inválido`); return { product_id: x.product_id, qty_m: qtyM(x.qty_m, `Quantidade do item ${i + 1}`), cost_cents: money(x.cost_cents, `Custo do item ${i + 1}`, 0) }; });
    const supplier_id = b.supplier_id || null; if (supplier_id && !D.get('SELECT 1 FROM stk_suppliers WHERE id=? AND company_id=?', supplier_id, cid)) fail(400, 'Fornecedor inválido');
    return { o: { supplier_id, unit_id: unitOf(cid, b.unit_id), expected_date: V.date(b.expected_date, 'Previsão de entrega'), freight_cents: money(b.freight_cents, 'Frete', 0), notes: V.str(b.notes, { name: 'Observações', max: 2000 }) }, items: it };
  }
  const purchaseTotal = id => D.get('SELECT COALESCE(sum(qty_m*cost_cents/1000),0) v FROM stk_purchase_items WHERE purchase_id=?', id).v;
  on('GET', '/stock/purchases', (ctx, req) => {
    need(ctx, 'stock.view');
    const st = qs(req).get('status') || 'ordered';
    return D.all(`SELECT pu.*, s.name AS supplier, un.name AS unit_name, (SELECT count(*) FROM stk_purchase_items WHERE purchase_id=pu.id) AS items,
      (SELECT COALESCE(sum(qty_m*cost_cents/1000),0) FROM stk_purchase_items WHERE purchase_id=pu.id) + pu.freight_cents AS total_cents
      FROM stk_purchases pu LEFT JOIN stk_suppliers s ON s.id=pu.supplier_id JOIN units un ON un.id=pu.unit_id WHERE pu.company_id=? ${st === 'all' ? '' : 'AND pu.status=?'} ORDER BY pu.number DESC LIMIT 200`, ctx.company.id, ...(st === 'all' ? [] : [st]));
  });
  on('GET', '/stock/purchases/:id', (ctx, req, P) => {
    need(ctx, 'stock.view');
    const p = D.get('SELECT pu.*, s.name AS supplier FROM stk_purchases pu LEFT JOIN stk_suppliers s ON s.id=pu.supplier_id WHERE pu.id=? AND pu.company_id=?', P.id, ctx.company.id); if (!p) fail(404, 'Pedido não encontrado');
    return { ...p, items: D.all('SELECT i.*, pr.name, pr.sku, pr.unit FROM stk_purchase_items i JOIN stk_products pr ON pr.id=i.product_id WHERE i.purchase_id=?', p.id), total_cents: purchaseTotal(p.id) + p.freight_cents };
  });
  on('POST', '/stock/purchases', async (ctx, req) => {
    need(ctx, 'stock.purchase');
    const { o, items } = readPurchase(ctx, await readJson(req)), id = D.uuid(), t = D.now();
    D.tx(() => {
      const n = D.get('SELECT COALESCE(max(number),0)+1 n FROM stk_purchases WHERE company_id=?', ctx.company.id).n;
      D.run('INSERT INTO stk_purchases (id, company_id, number, supplier_id, unit_id, expected_date, freight_cents, notes, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)', id, ctx.company.id, n, o.supplier_id, o.unit_id, o.expected_date, o.freight_cents, o.notes, ctx.user.id, t, t);
      for (const it of items) D.run('INSERT INTO stk_purchase_items (id, purchase_id, product_id, qty_m, cost_cents) VALUES (?,?,?,?,?)', D.uuid(), id, it.product_id, it.qty_m, it.cost_cents);
    });
    LOG(ctx, req, 'create', 'stk_purchase', id, audit.diff(null, o)); return { id };
  });
  on('PUT', '/stock/purchases/:id', async (ctx, req, P) => {
    need(ctx, 'stock.purchase');
    const p = D.get('SELECT * FROM stk_purchases WHERE id=? AND company_id=?', P.id, ctx.company.id); if (!p) fail(404, 'Pedido não encontrado');
    if (p.status !== 'ordered') fail(409, 'Só pedidos em aberto podem ser alterados');
    const { o, items } = readPurchase(ctx, await readJson(req));
    D.tx(() => { D.run('UPDATE stk_purchases SET supplier_id=?, unit_id=?, expected_date=?, freight_cents=?, notes=?, updated_at=? WHERE id=?', o.supplier_id, o.unit_id, o.expected_date, o.freight_cents, o.notes, D.now(), p.id); D.run('DELETE FROM stk_purchase_items WHERE purchase_id=?', p.id); for (const it of items) D.run('INSERT INTO stk_purchase_items (id, purchase_id, product_id, qty_m, cost_cents) VALUES (?,?,?,?,?)', D.uuid(), p.id, it.product_id, it.qty_m, it.cost_cents); });
    LOG(ctx, req, 'update', 'stk_purchase', p.id, audit.diff(p, o)); return { ok: true };
  });
  // Recebimento: entra no estoque (custo com rateio do frete), atualiza custo médio e opcionalmente lança a pagar no Finance
  on('POST', '/stock/purchases/:id/receive', async (ctx, req, P) => {
    need(ctx, 'stock.purchase'); need(ctx, 'stock.manage');
    const p = D.get('SELECT * FROM stk_purchases WHERE id=? AND company_id=?', P.id, ctx.company.id); if (!p) fail(404, 'Pedido não encontrado');
    if (p.status !== 'ordered') fail(409, p.status === 'received' ? 'Este pedido já foi recebido' : 'Pedido cancelado');
    const b = await readJson(req), items = D.all('SELECT i.*, pr.name FROM stk_purchase_items i JOIN stk_products pr ON pr.id=i.product_id WHERE purchase_id=?', p.id);
    const goods = items.reduce((a, i) => a + i.qty_m * i.cost_cents / 1000, 0), total = Math.round(goods) + p.freight_cents;
    let fin = null;
    D.tx(() => {
      const r = D.run("UPDATE stk_purchases SET status='received', received_at=?, updated_at=? WHERE id=? AND status='ordered'", D.now(), D.now(), p.id);
      if (!r.changes) fail(409, 'Este pedido já foi recebido');
      for (const i of items) {
        const share = goods > 0 ? (i.qty_m * i.cost_cents / 1000) / goods : 0, freightUnit = i.qty_m ? Math.round((p.freight_cents * share) / (i.qty_m / 1000)) : 0;
        move(ctx, { product_id: i.product_id, unit_id: p.unit_id, kind: 'purchase', qty_m: i.qty_m, unit_value_cents: i.cost_cents + freightUnit, ref_type: 'purchase', ref_id: p.id, note: `Pedido de compra nº ${p.number}` });
      }
      if (b.payable && can(ctx, 'finance.manage') && ctx.modules.active.has('finance') && total > 0) {
        const F = require('./finance'); F.ensureSetup(ctx);
        const cat = D.get("SELECT id FROM fin_categories WHERE company_id=? AND kind='expense' AND name='Custo das mercadorias vendidas' AND archived_at IS NULL", ctx.company.id);
        const sup = p.supplier_id ? D.get('SELECT name FROM stk_suppliers WHERE id=?', p.supplier_id).name : null;
        fin = D.uuid(); const t = D.now(), due = V.date(b.payable.due_date, 'Vencimento') || today();
        D.run(`INSERT INTO fin_entries (id, company_id, kind, description, amount_cents, due_date, competence_date, category_id, notes, document, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          fin, ctx.company.id, 'expense', `Compra nº ${p.number}${sup ? ' · ' + sup : ''}`.slice(0, 200), total, due, today(), cat ? cat.id : null, 'Gerado pelo estoque', `PC ${p.number}`, ctx.user.id, t, t);
        D.run('UPDATE stk_purchases SET fin_entry_id=? WHERE id=? AND fin_entry_id IS NULL', fin, p.id);
      }
    });
    LOG(ctx, req, 'receive', 'stk_purchase', p.id, { status: ['ordered', 'received'], ...(fin ? { fin_entry_id: [null, fin] } : {}) });
    return { ok: true, fin_entry_id: fin };
  });
  on('POST', '/stock/purchases/:id/cancel', async (ctx, req, P) => {
    need(ctx, 'stock.purchase');
    const r = D.run("UPDATE stk_purchases SET status='canceled', updated_at=? WHERE id=? AND company_id=? AND status='ordered'", D.now(), P.id, ctx.company.id);
    if (!r.changes) fail(409, 'Só pedidos em aberto podem ser cancelados');
    LOG(ctx, req, 'cancel', 'stk_purchase', P.id); return { ok: true };
  });

  /* ----- inventário ----- */
  on('GET', '/stock/inventories', ctx => { need(ctx, 'stock.view'); return D.all('SELECT i.*, u.name AS unit_name, (SELECT count(*) FROM stk_inventory_items WHERE inventory_id=i.id) AS items, (SELECT count(*) FROM stk_inventory_items WHERE inventory_id=i.id AND counted_m IS NOT NULL) AS counted FROM stk_inventories i JOIN units u ON u.id=i.unit_id WHERE i.company_id=? ORDER BY i.created_at DESC LIMIT 50', ctx.company.id); });
  on('POST', '/stock/inventories', async (ctx, req) => {
    need(ctx, 'stock.manage');
    const b = await readJson(req), cid = ctx.company.id, u = unitOf(cid, b.unit_id);
    if (D.get("SELECT 1 FROM stk_inventories WHERE company_id=? AND unit_id=? AND status='open'", cid, u)) fail(409, 'Já existe um inventário aberto nesta unidade');
    const id = D.uuid();
    D.tx(() => {
      D.run('INSERT INTO stk_inventories (id, company_id, unit_id, note, created_by, created_at) VALUES (?,?,?,?,?,?)', id, cid, u, V.str(b.note, { name: 'Observação', max: 300 }), ctx.user.id, D.now());
      for (const p of D.all('SELECT p.id, COALESCE(b.qty_m,0) q FROM stk_products p LEFT JOIN stk_balances b ON b.product_id=p.id AND b.unit_id=? WHERE p.company_id=? AND p.archived_at IS NULL' + (b.category_id ? ' AND p.category_id=?' : ''), u, cid, ...(b.category_id ? [b.category_id] : [])))
        D.run('INSERT INTO stk_inventory_items (inventory_id, product_id, expected_m) VALUES (?,?,?)', id, p.id, p.q);
    });
    LOG(ctx, req, 'create', 'stk_inventory', id, { unit_id: [null, u] }); return { id };
  });
  on('GET', '/stock/inventories/:id', (ctx, req, P) => {
    need(ctx, 'stock.view');
    const i = D.get('SELECT i.*, u.name AS unit_name FROM stk_inventories i JOIN units u ON u.id=i.unit_id WHERE i.id=? AND i.company_id=?', P.id, ctx.company.id); if (!i) fail(404, 'Inventário não encontrado');
    return { ...i, items: D.all('SELECT it.*, p.name, p.sku, p.barcode, p.unit, p.avg_cost_cents FROM stk_inventory_items it JOIN stk_products p ON p.id=it.product_id WHERE it.inventory_id=? ORDER BY p.name COLLATE NOCASE', i.id) };
  });
  on('PUT', '/stock/inventories/:id/count', async (ctx, req, P) => {
    need(ctx, 'stock.manage');
    const i = D.get("SELECT * FROM stk_inventories WHERE id=? AND company_id=? AND status='open'", P.id, ctx.company.id); if (!i) fail(404, 'Inventário aberto não encontrado');
    const b = await readJson(req), counts = Array.isArray(b.counts) ? b.counts.slice(0, 5000) : fail(400, 'Contagens inválidas');
    D.tx(() => { for (const c of counts) D.run('UPDATE stk_inventory_items SET counted_m=? WHERE inventory_id=? AND product_id=?', c.counted_m === null || c.counted_m === '' ? null : qtyM(c.counted_m, 'Contagem', { allowZero: true }), i.id, c.product_id); });
    return { ok: true };
  });
  // Fecha o inventário: diferenças viram ajustes no histórico (saldo atual + diferença contada, para não perder vendas durante a contagem)
  on('POST', '/stock/inventories/:id/close', async (ctx, req, P) => {
    need(ctx, 'stock.manage');
    const i = D.get("SELECT * FROM stk_inventories WHERE id=? AND company_id=? AND status='open'", P.id, ctx.company.id); if (!i) fail(404, 'Inventário aberto não encontrado');
    const b = await readJson(req);
    if (b.cancel) { D.run("UPDATE stk_inventories SET status='canceled', closed_at=? WHERE id=?", D.now(), i.id); LOG(ctx, req, 'cancel', 'stk_inventory', i.id); return { ok: true }; }
    let adjusted = 0;
    D.tx(() => {
      for (const it of D.all('SELECT * FROM stk_inventory_items WHERE inventory_id=? AND counted_m IS NOT NULL', i.id)) {
        const diff = it.counted_m - it.expected_m;
        if (diff) { move(ctx, { product_id: it.product_id, unit_id: i.unit_id, kind: 'inventory', qty_m: diff, ref_type: 'inventory', ref_id: i.id, note: 'Ajuste de inventário', allowNegative: true }); adjusted++; }
      }
      D.run("UPDATE stk_inventories SET status='closed', closed_at=? WHERE id=?", D.now(), i.id);
    });
    LOG(ctx, req, 'close', 'stk_inventory', i.id, { adjusted: [null, adjusted] }); return { ok: true, adjusted };
  });

  /* ----- relatórios ----- */
  on('GET', '/stock/reports', (ctx, req) => {
    need(ctx, 'stock.view');
    const q = qs(req), t = today();
    let from = isDate(q.get('from')) ? q.get('from') : new Date(Date.parse(t) - 89 * 864e5).toISOString().slice(0, 10), to = isDate(q.get('to')) ? q.get('to') : t;
    if (from > to) [from, to] = [to, from];
    return analytics(ctx.company.id, from, to);
  });
}

function dashboardData(ctx) {
  const r = productRows(ctx.company.id, { low: true, limit: 6 });
  const val = analytics(ctx.company.id, today(), today()).stock_value_cents;
  return { low_count: r.total, low: r.rows.map(p => ({ id: p.id, name: p.name, available_m: p.available_m, min_qty_m: p.min_qty_m, unit: p.unit })), stock_value_cents: val };
}

module.exports = { register, move, reserve, productRows, productSearch, similarProducts, analytics, dashboardData, today };
