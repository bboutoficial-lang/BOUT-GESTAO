'use strict';
// Perfil Lojista de vestuário (sobre o PDV e o BOUT Stock). O modelo é cadastrado uma vez e gera uma variante por
// cor e tamanho (cada uma é um produto do estoque com SKU e código de barras próprios, vendida no PDV). O
// recebimento é em grade: a variante que bate entra no estoque; a divergente fica pendente e o gestor autoriza só
// aquela variante, sem mexer nas demais. A troca devolve uma variante e entrega outra pelo SKU correto; a diferença
// de preço vira suprimento/sangria no caixa (dinheiro) ou lançamento no financeiro (Pix/cartão).
// Vendedor (pdv.sell) vende e troca; estoquista (stock.manage) cadastra e recebe; gestor (stock.approve) autoriza.
const D = require('./db');
const { fail, readJson, ipOf, V } = require('./http');
const { can, need } = require('./access');
const audit = require('./audit');
const St = require('./stock');

const TZ = -3 * 36e5;
const today = () => new Date(Date.now() + TZ).toISOString().slice(0, 10);
const qs = req => new URL(req.url, 'http://x').searchParams;
const LOG = (ctx, req, action, entity, id, changes) => audit.log({ companyId: ctx.company.id, userId: ctx.user.id, action, entity, entityId: id, changes, ip: ipOf(req) });
const fq = q => (q / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
const brl = c => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const SIZE_ORDER = ['RN', 'PP', 'P', 'M', 'G', 'GG', 'XG', 'XGG', 'EG', 'EGG', 'G1', 'G2', 'G3', 'U'];
const sizeKey = s => { const i = SIZE_ORDER.indexOf(String(s).toUpperCase()); return i >= 0 ? i : 100 + (Number(s) || 0); };
const IMG = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/;
const METHODS = { cash: 'Dinheiro', pix: 'Pix', debit: 'Cartão de débito', credit: 'Cartão de crédito', credit_note: 'Vale-troca' };
const skuPart = v => String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10) || 'X';
const needSee = ctx => { if (!ctx.company) fail(403, 'Selecione uma empresa'); if (!can(ctx, 'stock.view') && !can(ctx, 'pdv.sell')) fail(403, 'Você não tem permissão para esta ação'); };
function primaryUnit(cid) { return (D.get('SELECT id FROM units WHERE company_id=? AND archived_at IS NULL ORDER BY is_primary DESC, name LIMIT 1', cid) || {}).id; }
function unitOf(cid, id) { const u = id || primaryUnit(cid); if (!u || !D.get('SELECT 1 FROM units WHERE id=? AND company_id=? AND archived_at IS NULL', u, cid)) fail(400, 'Unidade inválida'); return u; }
function model(ctx, id) { const m = D.get('SELECT * FROM vt_models WHERE id=? AND company_id=?', id, ctx.company.id); if (!m) fail(404, 'Modelo não encontrado'); return m; }
function variant(ctx, id) { const p = D.get('SELECT * FROM stk_products WHERE id=? AND company_id=? AND model_id IS NOT NULL', id, ctx.company.id); if (!p) fail(404, 'Variante não encontrada'); return p; }
const bal = (pid, unit) => { const b = unit ? D.get('SELECT qty_m q, reserved_m r FROM stk_balances WHERE product_id=? AND unit_id=?', pid, unit) : D.get('SELECT COALESCE(sum(qty_m),0) q, COALESCE(sum(reserved_m),0) r FROM stk_balances WHERE product_id=?', pid); return b ? { qty_m: b.q, available_m: b.q - b.r } : { qty_m: 0, available_m: 0 }; };

// Grade do modelo: cores × tamanhos com saldo, código de barras e (para o estoque) custo
function grid(ctx, m, unit) {
  const showCost = can(ctx, 'stock.view');
  const vs = D.all('SELECT id, sku, barcode, color, size, price_cents, avg_cost_cents, archived_at FROM stk_products WHERE model_id=? AND company_id=? AND archived_at IS NULL', m.id, ctx.company.id)
    .map(v => ({ id: v.id, sku: v.sku, barcode: v.barcode, color: v.color, size: v.size, price_cents: v.price_cents, ...(showCost ? { avg_cost_cents: v.avg_cost_cents } : {}), ...bal(v.id, unit) }));
  const colors = [...new Set(vs.map(v => v.color))].sort((a, b) => a.localeCompare(b, 'pt-BR')), sizes = [...new Set(vs.map(v => v.size))].sort((a, b) => sizeKey(a) - sizeKey(b) || String(a).localeCompare(String(b)));
  return { colors, sizes, variants: vs, total_m: vs.reduce((a, v) => a + v.available_m, 0), rupture: vs.filter(v => v.available_m <= 0).length };
}
function modelOut(ctx, m, unit) {
  const { photo_data, ...rest } = m;
  return { ...rest, cost_cents: can(ctx, 'stock.view') ? m.cost_cents : undefined, has_photo: !!photo_data, ...grid(ctx, m, unit),
    receipts: D.all(`SELECT r.id, r.number, r.status, r.note, r.created_at, u.name AS author, (SELECT count(*) FROM vt_receipt_lines l WHERE l.receipt_id=r.id AND l.status='divergent') AS divergent
      FROM vt_receipts r LEFT JOIN users u ON u.id=r.created_by WHERE r.model_id=? AND r.company_id=? ORDER BY r.created_at DESC LIMIT 20`, m.id, ctx.company.id) };
}
function receiptOut(ctx, r) {
  return { ...r, model: (D.get('SELECT name, ref_code FROM vt_models WHERE id=?', r.model_id) || {}), lines: D.all(`SELECT l.*, p.sku, p.color, p.size, u.name AS resolved_by_name FROM vt_receipt_lines l JOIN stk_products p ON p.id=l.product_id LEFT JOIN users u ON u.id=l.resolved_by
    WHERE l.receipt_id=? ORDER BY p.color, p.size`, r.id).sort((a, b) => a.color.localeCompare(b.color, 'pt-BR') || sizeKey(a.size) - sizeKey(b.size)) };
}

/* ---------- indicador: unidades vendidas por cor e tamanho ---------- */
function soldBy(ctx, from, to, unit, modelId) {
  const cid = ctx.company.id, ua = unit ? [unit] : [], ma = modelId ? [modelId] : [];
  const sales = D.all(`SELECT p.model_id, m.name AS model, p.color, p.size, s.id AS ref_id, s.number, i.qty_m - i.returned_m AS qty_m, date(s.created_at,'-3 hours') AS day FROM pdv_sale_items i JOIN pdv_sales s ON s.id=i.sale_id
      JOIN stk_products p ON p.id=i.product_id JOIN vt_models m ON m.id=p.model_id WHERE s.company_id=? AND s.status='completed' AND date(s.created_at,'-3 hours') BETWEEN ? AND ? ${unit ? 'AND s.unit_id=?' : ''} ${modelId ? 'AND p.model_id=?' : ''}`, cid, from, to, ...ua, ...ma)
    .map(r => ({ ...r, kind: 'sale' }));
  const ex = D.all(`SELECT e.id AS ref_id, e.number, e.qty_m, e.sale_item_id, date(e.created_at,'-3 hours') AS day, pn.model_id AS n_model, pn.color AS n_color, pn.size AS n_size, mn.name AS n_name, pr.model_id AS r_model, pr.color AS r_color, pr.size AS r_size, mr.name AS r_name
      FROM vt_exchanges e JOIN stk_products pn ON pn.id=e.new_product_id JOIN stk_products pr ON pr.id=e.returned_product_id JOIN vt_models mn ON mn.id=pn.model_id JOIN vt_models mr ON mr.id=pr.model_id
      WHERE e.company_id=? AND date(e.created_at,'-3 hours') BETWEEN ? AND ? ${unit ? 'AND e.unit_id=?' : ''}`, cid, from, to, ...ua);
  const rows = [...sales];
  for (const e of ex) {   // troca: a variante entregue conta como vendida; a devolvida, como desfeita
    if (!modelId || e.n_model === modelId) rows.push({ kind: 'exchange', ref_id: e.ref_id, number: e.number, day: e.day, model_id: e.n_model, model: e.n_name, color: e.n_color, size: e.n_size, qty_m: e.qty_m });
    // ligada a uma venda, a devolvida já saiu da venda (devolvido na venda); sem venda ligada, desconta aqui
    if (!e.sale_item_id && (!modelId || e.r_model === modelId)) rows.push({ kind: 'exchange', ref_id: e.ref_id, number: e.number, day: e.day, model_id: e.r_model, model: e.r_name, color: e.r_color, size: e.r_size, qty_m: -e.qty_m });
  }
  const cells = new Map();
  for (const r of rows) { const k = `${r.color}|${r.size}`; const c = cells.get(k) || { color: r.color, size: r.size, units_m: 0, sources: [] }; c.units_m += r.qty_m; c.sources.push({ kind: r.kind, id: r.ref_id, number: r.number, model: r.model, qty_m: r.qty_m, day: r.day }); cells.set(k, c); }
  const list = [...cells.values()].sort((a, b) => a.color.localeCompare(b.color, 'pt-BR') || sizeKey(a.size) - sizeKey(b.size));
  return { from, to, unit, model_id: modelId || null, total_m: list.reduce((a, c) => a + c.units_m, 0), records: rows.length, cells: list, base: rows.length ? null : 'sem base no período' };
}

function register(on) {
  on('GET', '/apparel/setup', ctx => {
    needSee(ctx); const cid = ctx.company.id;
    return { today: today(), profile: (D.get('SELECT profile_key FROM company_profiles WHERE company_id=?', cid) || {}).profile_key || null, methods: METHODS,
      units: D.all('SELECT id, name FROM units WHERE company_id=? AND archived_at IS NULL ORDER BY is_primary DESC, name', cid),
      can: { sell: can(ctx, 'pdv.sell'), stock: can(ctx, 'stock.manage'), approve: can(ctx, 'stock.approve'), cost: can(ctx, 'stock.view') } };
  });

  /* ----- modelos e grade ----- */
  on('GET', '/apparel/models', (ctx, req) => {
    needSee(ctx); const q = (qs(req).get('q') || '').trim().slice(0, 60), a = [ctx.company.id];
    let w = 'company_id=? AND archived_at IS NULL'; if (q) { w += ' AND (name LIKE ? OR ref_code LIKE ? OR category LIKE ?)'; a.push(`%${q}%`, `%${q}%`, `%${q}%`); }
    return { rows: D.all(`SELECT * FROM vt_models WHERE ${w} ORDER BY name COLLATE NOCASE LIMIT 200`, ...a).map(m => { const g = grid(ctx, m, null); return { id: m.id, name: m.name, ref_code: m.ref_code, category: m.category, price_cents: m.price_cents, colors: g.colors, sizes: g.sizes, variants: g.variants.length, total_m: g.total_m, rupture: g.rupture }; }) };
  });
  // Cadastrar o modelo uma vez: cores × tamanhos viram variantes (SKU REF-COR-TAM); códigos de barras opcionais por variante
  on('POST', '/apparel/models', async (ctx, req) => {
    need(ctx, 'stock.manage'); const b = await readJson(req, 4.5e6), cid = ctx.company.id;
    const name = V.str(b.name, { name: 'Modelo', required: true, max: 120 }), ref = V.str(b.ref_code, { name: 'Referência', required: true, max: 30 }).toUpperCase();
    if (D.get('SELECT 1 FROM vt_models WHERE company_id=? AND ref_code=?', cid, ref)) fail(409, 'Já existe um modelo com esta referência');
    const price = Number(b.price_cents), cost = Number(b.cost_cents || 0); if (!(Number.isInteger(price) && price >= 0) || !(Number.isInteger(cost) && cost >= 0)) fail(400, 'Preço ou custo inválido');
    const colors = [...new Set((Array.isArray(b.colors) ? b.colors : []).map(c => V.str(c, { name: 'Cor', max: 40 })).filter(Boolean))].slice(0, 30);
    const sizes = [...new Set((Array.isArray(b.sizes) ? b.sizes : []).map(s => V.str(s, { name: 'Tamanho', max: 12 })).filter(Boolean).map(s => s.toUpperCase()))].slice(0, 30);
    if (!colors.length || !sizes.length) fail(400, 'Informe ao menos uma cor e um tamanho');
    const barcodes = b.barcodes && typeof b.barcodes === 'object' ? b.barcodes : {};
    let photo = null; if (b.photo) { const m = IMG.exec(String(b.photo)); if (!m) fail(400, 'Foto inválida (JPG, PNG ou WEBP)'); if (Buffer.byteLength(m[2], 'base64') > 2 * 1024 * 1024) fail(413, 'Foto maior que 2 MB'); photo = { mime: m[1], data: m[2] }; }
    const id = D.uuid(), t = D.now(); let n = 0;
    D.tx(() => {
      D.run('INSERT INTO vt_models (id, company_id, name, ref_code, category, price_cents, cost_cents, photo_mime, photo_data, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)', id, cid, name, ref, V.str(b.category, { name: 'Categoria', max: 60 }), price, cost, photo && photo.mime, photo && photo.data, ctx.user.id, t, t);
      for (const c of colors) for (const s of sizes) {
        const sku = `${skuPart(ref)}-${skuPart(c)}-${skuPart(s)}`.slice(0, 60), bc = barcodes[`${c}|${s}`] ? V.str(barcodes[`${c}|${s}`], { name: 'Código de barras', min: 4, max: 60 }) : null;
        if (D.get('SELECT 1 FROM stk_products WHERE company_id=? AND sku=?', cid, sku)) fail(409, `SKU ${sku} já existe no estoque`);
        if (bc && D.get('SELECT 1 FROM stk_products WHERE company_id=? AND barcode=?', cid, bc)) fail(409, `Código de barras ${bc} já usado`);
        D.run(`INSERT INTO stk_products (id, company_id, name, sku, barcode, unit, price_cents, avg_cost_cents, min_qty_m, model_id, color, size, created_at, updated_at) VALUES (?,?,?,?,?,'UN',?,?,0,?,?,?,?,?)`,
          D.uuid(), cid, `${name} ${c} ${s}`.slice(0, 160), sku, bc, price, cost, id, c, s, t, t); n++;
      }
    });
    LOG(ctx, req, 'model_create', 'vt_model', id, { modelo: [null, name], variantes: [null, n] }); return { id, variants: n };
  });
  on('GET', '/apparel/models/:id', (ctx, req, P) => { needSee(ctx); const u = qs(req).get('unit'); return modelOut(ctx, model(ctx, P.id), u ? unitOf(ctx.company.id, u) : null); });
  on('GET', '/apparel/models/:id/photo', (ctx, req, P) => { needSee(ctx); const m = model(ctx, P.id); if (!m.photo_data) fail(404, 'Modelo sem foto'); return { mime: m.photo_mime, data: m.photo_data }; });
  on('POST', '/apparel/models/:id/variants', async (ctx, req, P) => {
    need(ctx, 'stock.manage'); const m = model(ctx, P.id), b = await readJson(req), cid = ctx.company.id;
    const c = V.str(b.color, { name: 'Cor', required: true, max: 40 }), s = V.str(b.size, { name: 'Tamanho', required: true, max: 12 }).toUpperCase();
    if (D.get('SELECT 1 FROM stk_products WHERE model_id=? AND color=? AND size=?', m.id, c, s)) fail(409, 'Esta cor e tamanho já existem no modelo');
    const sku = `${skuPart(m.ref_code)}-${skuPart(c)}-${skuPart(s)}`.slice(0, 60); if (D.get('SELECT 1 FROM stk_products WHERE company_id=? AND sku=?', cid, sku)) fail(409, `SKU ${sku} já existe no estoque`);
    const bc = V.str(b.barcode, { name: 'Código de barras', min: 4, max: 60 }); if (bc && D.get('SELECT 1 FROM stk_products WHERE company_id=? AND barcode=?', cid, bc)) fail(409, 'Código de barras já usado');
    const id = D.uuid(), t = D.now();
    D.run(`INSERT INTO stk_products (id, company_id, name, sku, barcode, unit, price_cents, avg_cost_cents, min_qty_m, model_id, color, size, created_at, updated_at) VALUES (?,?,?,?,?,'UN',?,?,0,?,?,?,?,?)`, id, cid, `${m.name} ${c} ${s}`.slice(0, 160), sku, bc, m.price_cents, m.cost_cents, m.id, c, s, t, t);
    LOG(ctx, req, 'variant_add', 'vt_model', m.id, { variante: [null, `${c} ${s}`] }); return { id, sku };
  });
  on('PUT', '/apparel/variants/:id', async (ctx, req, P) => {
    need(ctx, 'stock.manage'); const v = variant(ctx, P.id), b = await readJson(req);
    const bc = V.str(b.barcode, { name: 'Código de barras', min: 4, max: 60 }); if (bc && D.get('SELECT 1 FROM stk_products WHERE company_id=? AND barcode=? AND id<>?', ctx.company.id, bc, v.id)) fail(409, 'Código de barras já usado');
    const price = b.price_cents === undefined ? v.price_cents : Number(b.price_cents); if (!(Number.isInteger(price) && price >= 0)) fail(400, 'Preço inválido');
    D.run('UPDATE stk_products SET barcode=?, price_cents=?, updated_at=? WHERE id=?', bc, price, D.now(), v.id);
    LOG(ctx, req, 'variant_update', 'stk_product', v.id, { codigo: [v.barcode, bc], preco: [v.price_cents, price] }); return { ok: true };
  });

  /* ----- recebimento em grade ----- */
  on('POST', '/apparel/receipts', async (ctx, req) => {
    need(ctx, 'stock.manage'); const b = await readJson(req), cid = ctx.company.id, m = model(ctx, b.model_id), unit = unitOf(cid, b.unit_id);
    const ref = V.str(b.client_ref, { name: 'Referência', required: true, min: 8, max: 60 });
    const ex = D.get('SELECT * FROM vt_receipts WHERE company_id=? AND client_ref=?', cid, ref); if (ex) return { already: true, ...receiptOut(ctx, ex) };
    const lines = (Array.isArray(b.lines) ? b.lines : []).slice(0, 400).map((l, i) => {
      const v = variant(ctx, l.product_id); if (v.model_id !== m.id) fail(400, `Linha ${i + 1}: variante de outro modelo`);
      const e = Number(l.expected_m), c = Number(l.counted_m); if (!(Number.isInteger(e) && e >= 0 && Number.isInteger(c) && c >= 0)) fail(400, `Linha ${i + 1}: quantidade inválida`);
      return { v, e, c };
    }).filter(l => l.e || l.c);
    if (!lines.length) fail(400, 'Informe as quantidades recebidas');
    if (new Set(lines.map(l => l.v.id)).size !== lines.length) fail(400, 'Variante repetida no recebimento');
    const id = D.uuid(), t = D.now(), div = lines.filter(l => l.c !== l.e).length; let number;
    D.tx(() => {
      number = D.get('SELECT COALESCE(max(number),0)+1 n FROM vt_receipts WHERE company_id=?', cid).n;
      D.run('INSERT INTO vt_receipts (id, company_id, number, model_id, unit_id, client_ref, note, status, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)', id, cid, number, m.id, unit, ref, V.str(b.note, { name: 'Observação', max: 300 }), div ? 'divergent' : 'done', ctx.user.id, t, t);
      for (const l of lines) {
        const ok = l.c === l.e;
        if (ok && l.c) St.move(ctx, { product_id: l.v.id, unit_id: unit, kind: 'purchase', qty_m: l.c, unit_value_cents: m.cost_cents || null, ref_type: 'vt_receipt', ref_id: id, note: `Recebimento em grade nº ${number}` });
        D.run('INSERT INTO vt_receipt_lines (id, company_id, receipt_id, product_id, expected_m, counted_m, status, applied_m) VALUES (?,?,?,?,?,?,?,?)', D.uuid(), cid, id, l.v.id, l.e, l.c, ok ? 'ok' : 'divergent', ok ? l.c : 0);
      }
    });
    LOG(ctx, req, 'receipt', 'vt_receipt', id, { modelo: [null, m.ref_code], divergentes: [null, div] }); return receiptOut(ctx, D.get('SELECT * FROM vt_receipts WHERE id=?', id));
  });
  on('GET', '/apparel/receipts/:id', (ctx, req, P) => {
    needSee(ctx); const r = D.get('SELECT * FROM vt_receipts WHERE id=? AND company_id=?', P.id, ctx.company.id); if (!r) fail(404, 'Recebimento não encontrado'); return receiptOut(ctx, r);
  });
  // Gestor autoriza a quantidade de UMA variante divergente: só ela entra no estoque; as demais ficam como estão.
  // Repetir não lança de novo.
  on('POST', '/apparel/receipt-lines/:id/resolve', async (ctx, req, P) => {
    need(ctx, 'stock.approve'); const l = D.get('SELECT * FROM vt_receipt_lines WHERE id=? AND company_id=?', P.id, ctx.company.id); if (!l) fail(404, 'Linha não encontrada');
    if (l.status !== 'divergent') return { already: true, ...receiptOut(ctx, D.get('SELECT * FROM vt_receipts WHERE id=?', l.receipt_id)) };
    const b = await readJson(req), qty = Number(b.qty_m); if (!(Number.isInteger(qty) && qty >= 0 && qty <= 1e9)) fail(400, 'Quantidade inválida');
    const note = V.str(b.note, { name: 'Motivo', required: true, max: 300 }), r = D.get('SELECT * FROM vt_receipts WHERE id=?', l.receipt_id), m = D.get('SELECT cost_cents FROM vt_models WHERE id=?', r.model_id);
    D.tx(() => {
      if (qty) St.move(ctx, { product_id: l.product_id, unit_id: r.unit_id, kind: 'purchase', qty_m: qty, unit_value_cents: m.cost_cents || null, ref_type: 'vt_receipt', ref_id: r.id, note: `Divergência autorizada · recebimento nº ${r.number}: ${note}`.slice(0, 300) });
      const ch = D.run("UPDATE vt_receipt_lines SET status='corrected', applied_m=?, resolved_by=?, resolved_at=?, resolve_note=? WHERE id=? AND status='divergent'", qty, ctx.user.id, D.now(), note, l.id); if (!ch.changes) fail(409, 'Linha já corrigida');
      if (!D.get("SELECT 1 FROM vt_receipt_lines WHERE receipt_id=? AND status='divergent'", r.id)) D.run("UPDATE vt_receipts SET status='done', updated_at=? WHERE id=?", D.now(), r.id);
    });
    LOG(ctx, req, 'receipt_resolve', 'vt_receipt', r.id, { variante: [null, l.product_id], esperado: [l.expected_m, qty], contado: [null, l.counted_m] });
    return receiptOut(ctx, D.get('SELECT * FROM vt_receipts WHERE id=?', r.id));
  });

  /* ----- troca pelo SKU correto ----- */
  on('GET', '/apparel/exchanges', (ctx, req) => {
    need(ctx, 'pdv.sell'); const q = qs(req), from = V.date(q.get('from'), 'De') || today(), to = V.date(q.get('to'), 'Até') || today(), all = can(ctx, 'pdv.manage');
    return { from, to, rows: D.all(`SELECT e.*, pr.sku AS returned_sku, pr.color AS returned_color, pr.size AS returned_size, pn.sku AS new_sku, pn.color AS new_color, pn.size AS new_size, m.name AS model, u.name AS author, s.number AS sale_number
      FROM vt_exchanges e JOIN stk_products pr ON pr.id=e.returned_product_id JOIN stk_products pn ON pn.id=e.new_product_id LEFT JOIN vt_models m ON m.id=pn.model_id LEFT JOIN users u ON u.id=e.created_by LEFT JOIN pdv_sales s ON s.id=e.sale_id
      WHERE e.company_id=? AND date(e.created_at,'-3 hours') BETWEEN ? AND ? ${all ? '' : 'AND e.created_by=?'} ORDER BY e.created_at DESC LIMIT 300`, ctx.company.id, from, to, ...(all ? [] : [ctx.user.id])) };
  });
  on('POST', '/apparel/exchanges', async (ctx, req) => {
    need(ctx, 'pdv.sell'); const b = await readJson(req), cid = ctx.company.id;
    const ref = V.str(b.client_ref, { name: 'Referência', required: true, min: 8, max: 60 });
    const ex = D.get('SELECT * FROM vt_exchanges WHERE company_id=? AND client_ref=?', cid, ref); if (ex) return { already: true, id: ex.id, number: ex.number, diff_cents: ex.diff_cents };
    const reg = D.get("SELECT * FROM pdv_registers WHERE company_id=? AND opened_by=? AND status='open' ORDER BY opened_at DESC LIMIT 1", cid, ctx.user.id); if (!reg) fail(409, 'Abra o seu caixa para registrar a troca');
    const back = variant(ctx, b.returned_product_id), out = variant(ctx, b.new_product_id); if (back.id === out.id) fail(400, 'Escolha uma variante diferente da devolvida');
    const qty = Number(b.qty_m || 1000); if (!(Number.isInteger(qty) && qty > 0 && qty <= 1e7)) fail(400, 'Quantidade inválida');
    const reason = V.str(b.reason, { name: 'Motivo da troca', required: true, max: 300 });
    let sale = null, item = null;
    if (b.sale_number || b.sale_id) {
      sale = D.get("SELECT * FROM pdv_sales WHERE company_id=? AND status='completed' AND " + (b.sale_id ? 'id=?' : 'number=?'), cid, b.sale_id || Number(b.sale_number)); if (!sale) fail(404, 'Venda não encontrada');
      item = D.get('SELECT * FROM pdv_sale_items WHERE sale_id=? AND product_id=? AND qty_m - returned_m >= ?', sale.id, back.id, qty); if (!item) fail(409, `A venda nº ${sale.number} não tem ${back.color} ${back.size} disponível para troca`);
    }
    const backPrice = item ? Math.round(item.total_cents / item.qty_m * 1000 * (sale.total_cents / (sale.subtotal_cents || 1))) : (back.price_cents || 0);
    const newPrice = out.price_cents || 0, diff = Math.round((newPrice - backPrice) * qty / 1000);
    const method = diff === 0 ? null : V.oneOf(b.diff_method, Object.keys(METHODS), 'Forma de acerto da diferença');
    if (diff > 0 && method === 'credit_note') fail(400, 'Diferença a pagar: escolha dinheiro, Pix ou cartão');
    const S = St; const id = D.uuid(), t = D.now(); let number, cashMove = null, fin = null;
    D.tx(() => {
      number = D.get('SELECT COALESCE(max(number),0)+1 n FROM vt_exchanges WHERE company_id=?', cid).n;
      S.move(ctx, { product_id: back.id, unit_id: reg.unit_id, kind: 'return', qty_m: qty, ref_type: 'vt_exchange', ref_id: id, note: `Troca nº ${number}: volta ${back.color} ${back.size}` });
      S.move(ctx, { product_id: out.id, unit_id: reg.unit_id, kind: 'sale', qty_m: -qty, unit_value_cents: newPrice, ref_type: 'vt_exchange', ref_id: id, note: `Troca nº ${number}: sai ${out.color} ${out.size}` });
      if (item) D.run('UPDATE pdv_sale_items SET returned_m=returned_m+? WHERE id=?', qty, item.id);
      // diferença em dinheiro: entra (suprimento) ou sai (sangria) do caixa; Pix/cartão: lançamento no financeiro
      if (diff && method === 'cash') { cashMove = D.uuid(); D.run('INSERT INTO pdv_cash_moves (id, company_id, register_id, kind, amount_cents, note, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)', cashMove, cid, reg.id, diff > 0 ? 'supply' : 'withdrawal', Math.abs(diff), `Diferença da troca nº ${number}`, ctx.user.id, t); }
      if (diff && ['pix', 'debit', 'credit'].includes(method) && ctx.modules.active.has('finance')) {
        const F = require('./finance'); F.ensureSetup(ctx);
        const acc = (D.get("SELECT id FROM fin_accounts WHERE company_id=? AND archived_at IS NULL ORDER BY kind='bank' DESC, created_at LIMIT 1", cid) || {}).id;
        fin = D.uuid(); D.run(`INSERT INTO fin_entries (id, company_id, unit_id, kind, description, amount_cents, due_date, competence_date, paid_date, account_id, document, notes, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          fin, cid, reg.unit_id, diff > 0 ? 'income' : 'expense', `Diferença da troca nº ${number} · ${METHODS[method]}`, Math.abs(diff), today(), today(), today(), acc, `Troca ${number}`, 'Gerado pela troca no PDV', ctx.user.id, t, t);
      }
      D.run(`INSERT INTO vt_exchanges (id, company_id, number, unit_id, register_id, client_ref, sale_id, sale_item_id, returned_product_id, new_product_id, qty_m, returned_price_cents, new_price_cents, diff_cents, diff_method, reason, customer, cash_move_id, fin_entry_id, created_by, created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, id, cid, number, reg.unit_id, reg.id, ref, sale ? sale.id : null, item ? item.id : null, back.id, out.id, qty, backPrice, newPrice, diff, method, reason, V.str(b.customer, { name: 'Cliente', max: 120 }), cashMove, fin, ctx.user.id, t);
    });
    LOG(ctx, req, 'exchange', 'vt_exchange', id, { volta: [null, back.sku], sai: [null, out.sku], diferenca: [null, diff] });
    return { id, number, diff_cents: diff, diff_method: method, message: diff > 0 ? `Cliente paga ${brl(diff)}` : diff < 0 ? `Devolver ${brl(-diff)} ao cliente` : 'Sem diferença de preço' };
  });

  /* ----- Painel Hoje e indicador ----- */
  on('GET', '/apparel/today', ctx => {
    needSee(ctx); const cid = ctx.company.id, t = today(), sell = can(ctx, 'pdv.sell');
    const reg = sell ? D.get("SELECT * FROM pdv_registers WHERE company_id=? AND opened_by=? AND status='open' ORDER BY opened_at DESC LIMIT 1", cid, ctx.user.id) : null;
    const shift = reg ? D.get("SELECT count(*) n, COALESCE(sum(total_cents),0) v FROM pdv_sales WHERE register_id=? AND status='completed'", reg.id) : null;
    const day = D.get("SELECT count(*) n, COALESCE(sum(total_cents),0) v FROM pdv_sales WHERE company_id=? AND status='completed' AND date(created_at,'-3 hours')=?", cid, t);
    const variants = D.all(`SELECT p.id, p.sku, p.color, p.size, p.model_id, m.name AS model, m.ref_code FROM stk_products p JOIN vt_models m ON m.id=p.model_id WHERE p.company_id=? AND p.archived_at IS NULL AND m.archived_at IS NULL`, cid).map(v => ({ ...v, ...bal(v.id, null) }));
    const modelTotal = new Map(); for (const v of variants) modelTotal.set(v.model_id, (modelTotal.get(v.model_id) || 0) + Math.max(0, v.available_m));
    const rupture = variants.filter(v => v.available_m <= 0).map(v => ({ ...v, model_has_stock: (modelTotal.get(v.model_id) || 0) > 0 })).sort((a, b) => b.model_has_stock - a.model_has_stock || a.model.localeCompare(b.model, 'pt-BR'));
    const exchanges = D.all(`SELECT e.id, e.number, e.diff_cents, e.reason, e.created_at, pr.color AS rc, pr.size AS rs, pn.color AS nc, pn.size AS ns, m.name AS model FROM vt_exchanges e JOIN stk_products pr ON pr.id=e.returned_product_id JOIN stk_products pn ON pn.id=e.new_product_id LEFT JOIN vt_models m ON m.id=pn.model_id
      WHERE e.company_id=? AND date(e.created_at,'-3 hours')=? ORDER BY e.created_at DESC`, cid, t);
    const divergent = D.all(`SELECT l.id, l.expected_m, l.counted_m, r.id AS receipt_id, r.number, p.color, p.size, m.name AS model, m.id AS model_id FROM vt_receipt_lines l JOIN vt_receipts r ON r.id=l.receipt_id JOIN stk_products p ON p.id=l.product_id JOIN vt_models m ON m.id=r.model_id
      WHERE l.company_id=? AND l.status='divergent' ORDER BY r.created_at`, cid);
    return { today: t, shift: reg ? { register_id: reg.id, opened_at: reg.opened_at, sales: shift.n, total_cents: shift.v } : null, day: { sales: day.n, total_cents: day.v },
      rupture, exchanges, divergent, indicator: soldBy(ctx, t.slice(0, 8) + '01', t, null, null) };
  });
  on('GET', '/apparel/indicator', (ctx, req) => {
    needSee(ctx); const q = qs(req), to = V.date(q.get('to'), 'Até') || today(), from = V.date(q.get('from'), 'De') || to.slice(0, 8) + '01';
    if (from > to) fail(400, 'Período inválido'); if (Date.parse(to) - Date.parse(from) > 370 * 864e5) fail(400, 'Período muito longo (máximo de um ano)');
    const unit = q.get('unit') ? unitOf(ctx.company.id, q.get('unit')) : null, mid = q.get('model') ? model(ctx, q.get('model')).id : null;
    return soldBy(ctx, from, to, unit, mid);
  });
}

module.exports = { register };
