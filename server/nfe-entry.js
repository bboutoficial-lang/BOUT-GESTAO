'use strict';
// Estoque · NF de entrada. O XML da NF-e do fornecedor vira uma entrada pendente; cada item é ligado a um produto
// (pelo código do fornecedor já aprendido, código de barras ou SKU), cadastrado na hora ou ignorado. "Dar entrada"
// soma no estoque com o custo da nota (atualiza o custo médio), aprende o código do fornecedor e, se pedido, lança as
// duplicatas em contas a pagar. A mesma NF não entra duas vezes; repetir a entrada não soma de novo.
const D = require('./db');
const { fail, readJson, ipOf, V } = require('./http');
const { can, need } = require('./access');
const audit = require('./audit');
const St = require('./stock');
const FI = () => require('./fin-import');

const UNITS = ['UN', 'KG', 'G', 'L', 'ML', 'M', 'CX', 'PC', 'PAR', 'KIT'];
const UNIT_MAP = { UND: 'UN', UNID: 'UN', UNIDADE: 'UN', UNI: 'UN', PCT: 'PC', PECA: 'PC', 'PÇ': 'PC', PCS: 'PC', LT: 'L', LTS: 'L', LITRO: 'L', KGS: 'KG', JG: 'KIT', JOGO: 'KIT', CJ: 'KIT', CONJ: 'KIT', CXA: 'CX', MT: 'M', MTS: 'M' };
const unitOf = u => { const x = String(u || 'UN').toUpperCase().replace(/[^A-ZÇ]/g, ''); return UNITS.includes(x) ? x : UNIT_MAP[x] || 'UN'; };
const ST = { pending: 'Aguardando entrada', received: 'Entrada feita', canceled: 'Cancelada' };
const LOG = (ctx, req, action, id, changes) => audit.log({ companyId: ctx.company.id, userId: ctx.user.id, action, entity: 'stk_nfe_entry', entityId: id, changes, ip: ipOf(req) });
const getE = (ctx, id) => D.get('SELECT * FROM stk_nfe_entries WHERE id=? AND company_id=?', id, ctx.company.id) || fail(404, 'NF de entrada não encontrada');
const primaryUnit = cid => (D.get('SELECT id FROM units WHERE company_id=? AND archived_at IS NULL ORDER BY is_primary DESC, name LIMIT 1', cid) || {}).id;

function detail(ctx, e) {
  const items = D.all(`SELECT i.*, p.name AS product_name, p.sku AS product_sku, p.unit AS product_unit FROM stk_nfe_items i LEFT JOIN stk_products p ON p.id=i.product_id
    WHERE i.entry_id=? ORDER BY i.position`, e.id);
  const { xml, ...rest } = e, finance = ctx.modules.active.has('finance') && can(ctx, 'finance.manage');
  let dups = []; try { dups = FI().parseNfe(xml).duplicates; } catch (_) { /* XML já validado na importação */ }
  return { ...rest, status_label: ST[e.status], items, unmatched: items.filter(i => i.action === 'link' && !i.product_id).length, dups,
    unit_name: (D.get('SELECT name FROM units WHERE id=?', e.unit_id) || {}).name || null, finance,
    categories: finance ? D.all("SELECT id, name FROM fin_categories WHERE company_id=? AND kind='expense' AND archived_at IS NULL ORDER BY name", ctx.company.id) : [] };
}
// Sugere o produto do item: código do fornecedor aprendido > código de barras > SKU igual ao código do fornecedor
function match(cid, doc, it) {
  if (it.supplier_code) { const m = D.get('SELECT s.product_id FROM stk_supplier_codes s JOIN stk_products p ON p.id=s.product_id WHERE s.company_id=? AND s.supplier_doc=? AND s.supplier_code=? AND p.archived_at IS NULL', cid, doc, it.supplier_code); if (m) return [m.product_id, 'supplier_code']; }
  if (it.ean) { const p = D.get('SELECT id FROM stk_products WHERE company_id=? AND barcode=? AND archived_at IS NULL', cid, it.ean); if (p) return [p.id, 'barcode']; }
  if (it.supplier_code) { const p = D.get('SELECT id FROM stk_products WHERE company_id=? AND sku=? AND archived_at IS NULL', cid, it.supplier_code); if (p) return [p.id, 'sku']; }
  return [null, null];
}

function register(on) {
  on('GET', '/stock/nfe', ctx => {
    need(ctx, 'stock.view');
    return { rows: D.all(`SELECT e.id, e.number, e.series, e.issue_date, e.supplier_name, e.supplier_doc, e.total_cents, e.status, e.created_at, e.received_at, e.payables_created,
        (SELECT count(*) FROM stk_nfe_items i WHERE i.entry_id=e.id) AS items, (SELECT count(*) FROM stk_nfe_items i WHERE i.entry_id=e.id AND i.action='link' AND i.product_id IS NULL) AS unmatched
      FROM stk_nfe_entries e WHERE e.company_id=? ORDER BY e.created_at DESC LIMIT 300`, ctx.company.id).map(r => ({ ...r, status_label: ST[r.status] })) };
  });
  on('GET', '/stock/nfe/:id', (ctx, req, P) => { need(ctx, 'stock.view'); return detail(ctx, getE(ctx, P.id)); });

  // Importar o XML: cria a entrada pendente com os itens já sugeridos. A mesma NF devolve a entrada que já existe.
  on('POST', '/stock/nfe', async (ctx, req) => {
    need(ctx, 'stock.purchase'); const b = await readJson(req, 2.5e6), cid = ctx.company.id;
    const n = FI().parseNfe(b.xml), items = FI().parseItems(b.xml);
    if (!items.length) fail(400, 'A NF não tem itens');
    const ex = D.get('SELECT id FROM stk_nfe_entries WHERE company_id=? AND chave=?', cid, n.chave); if (ex) return { id: ex.id, already: true };
    const unit = b.unit_id ? (D.get('SELECT id FROM units WHERE id=? AND company_id=? AND archived_at IS NULL', b.unit_id, cid) || fail(400, 'Unidade inválida')).id : primaryUnit(cid);
    const id = D.uuid(), t = D.now(), s = n.supplier;
    D.tx(() => {
      let sup = D.get("SELECT id FROM stk_suppliers WHERE company_id=? AND replace(replace(replace(COALESCE(document,''),'.',''),'-',''),'/','')=? ORDER BY archived_at IS NOT NULL LIMIT 1", cid, s.document);
      if (!sup) { sup = { id: D.uuid() }; D.run('INSERT INTO stk_suppliers (id, company_id, name, document, phone, notes, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)', sup.id, cid, s.name.slice(0, 120), s.document, s.phone, 'Cadastrado pela NF de entrada', t, t); }
      D.run(`INSERT INTO stk_nfe_entries (id, company_id, chave, number, series, issue_date, supplier_id, supplier_name, supplier_doc, total_cents, unit_id, status, xml, created_by, created_at, updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?, 'pending', ?,?,?,?)`, id, cid, n.chave, n.number, n.series, n.issue_date, sup.id, s.name.slice(0, 160), s.document, n.total_cents, unit, String(b.xml), ctx.user.id, t, t);
      for (const it of items) { const [pid, by] = match(cid, s.document, it);
        D.run(`INSERT INTO stk_nfe_items (id, company_id, entry_id, position, supplier_code, ean, description, ncm, cfop, unit, qty_m, unit_cost_cents, total_cents, product_id, action, match_by)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, D.uuid(), cid, id, it.position, it.supplier_code, it.ean, it.description, it.ncm, it.cfop, it.unit, it.qty_m, it.unit_cost_cents, it.total_cents, pid, pid ? 'link' : 'create', by); }
    });
    LOG(ctx, req, 'import', id, { nf: [null, n.number], fornecedor: [null, s.name], itens: [null, items.length] });
    return { id, already: false };
  });

  // Ligar o item a um produto, cadastrar novo ou ignorar
  on('PUT', '/stock/nfe/:id/items/:item', async (ctx, req, P) => {
    need(ctx, 'stock.purchase'); const e = getE(ctx, P.id); if (e.status !== 'pending') fail(409, 'Esta NF já teve a entrada feita');
    const it = D.get('SELECT * FROM stk_nfe_items WHERE id=? AND entry_id=?', P.item, e.id) || fail(404, 'Item não encontrado'), b = await readJson(req);
    const action = V.oneOf(b.action, ['link', 'create', 'ignore'], 'O que fazer com o item');
    let pid = null; if (action === 'link') pid = (D.get('SELECT id FROM stk_products WHERE id=? AND company_id=? AND archived_at IS NULL', b.product_id, ctx.company.id) || fail(400, 'Escolha o produto')).id;
    D.run("UPDATE stk_nfe_items SET action=?, product_id=?, match_by=CASE WHEN ? IS NULL THEN NULL ELSE 'manual' END WHERE id=?", action, pid, pid, it.id);
    return detail(ctx, getE(ctx, e.id));
  });

  // Dar entrada: soma no estoque com o custo da NF; cadastra os produtos novos; lança as duplicatas se pedido
  on('POST', '/stock/nfe/:id/receive', async (ctx, req, P) => {
    need(ctx, 'stock.purchase'); need(ctx, 'stock.manage'); const e = getE(ctx, P.id), b = await readJson(req), cid = ctx.company.id;
    if (e.status === 'received') return { ok: true, already: true, ...detail(ctx, e) };
    if (e.status !== 'pending') fail(409, 'NF cancelada');
    const items = D.all('SELECT * FROM stk_nfe_items WHERE entry_id=? ORDER BY position', e.id);
    const miss = items.filter(i => i.action === 'link' && !i.product_id); if (miss.length) fail(400, `Ligue a um produto, cadastre ou ignore: ${miss.map(i => i.description).slice(0, 3).join(', ')}`);
    if (!items.some(i => i.action !== 'ignore')) fail(400, 'Todos os itens estão ignorados');
    const unit = b.unit_id ? (D.get('SELECT id FROM units WHERE id=? AND company_id=? AND archived_at IS NULL', b.unit_id, cid) || fail(400, 'Unidade inválida')).id : e.unit_id || primaryUnit(cid);
    const t = D.now(); let created = 0, moved = 0;
    D.tx(() => {
      for (const i of items) {
        if (i.action === 'ignore') continue;
        let pid = i.product_id;
        if (i.action === 'create') {
          let sku = (i.supplier_code || `NF${e.number}-${i.position}`).slice(0, 60);
          if (D.get('SELECT 1 FROM stk_products WHERE company_id=? AND sku=?', cid, sku)) sku = `${sku.slice(0, 50)}-${e.number}`.slice(0, 60);
          if (D.get('SELECT 1 FROM stk_products WHERE company_id=? AND sku=?', cid, sku)) sku = `${sku.slice(0, 50)}-${i.position}`;
          const bar = i.ean && !D.get('SELECT 1 FROM stk_products WHERE company_id=? AND barcode=?', cid, i.ean) ? i.ean : null;
          pid = D.uuid();
          D.run('INSERT INTO stk_products (id, company_id, name, sku, barcode, supplier_id, unit, price_cents, avg_cost_cents, ncm, notes, created_at, updated_at) VALUES (?,?,?,?,?,?,?,NULL,0,?,?,?,?)',
            pid, cid, i.description.slice(0, 160), sku, bar, e.supplier_id, unitOf(i.unit), i.ncm && /^\d{8}$/.test(i.ncm) ? i.ncm : null, `Cadastrado pela NF de entrada nº ${e.number}`, t, t);
          D.run("UPDATE stk_nfe_items SET product_id=?, match_by='manual' WHERE id=?", pid, i.id); created++;
        }
        St.move(ctx, { product_id: pid, unit_id: unit, kind: 'purchase', qty_m: i.qty_m, unit_value_cents: i.unit_cost_cents, ref_type: 'nfe_entry', ref_id: e.id, note: `NF de entrada nº ${e.number} · ${e.supplier_name || ''}`.slice(0, 300) });
        if (i.supplier_code && e.supplier_doc) D.run('INSERT INTO stk_supplier_codes (company_id, supplier_doc, supplier_code, product_id, updated_at) VALUES (?,?,?,?,?) ON CONFLICT(company_id, supplier_doc, supplier_code) DO UPDATE SET product_id=excluded.product_id, updated_at=excluded.updated_at', cid, e.supplier_doc, i.supplier_code, pid, t);
        moved++;
      }
      D.run("UPDATE stk_nfe_entries SET status='received', received_at=?, received_by=?, unit_id=?, updated_at=? WHERE id=?", t, ctx.user.id, unit, t, e.id);
    });
    let payables = null;
    if (b.payables && ctx.modules.active.has('finance') && can(ctx, 'finance.manage')) {
      payables = FI().importPayables(ctx, req, e.xml, { category_id: b.category_id || null, due_dates: b.due_dates, due_date: b.due_date });
      D.run('UPDATE stk_nfe_entries SET payables_created=? WHERE id=?', payables.created + payables.skipped, e.id);
    }
    LOG(ctx, req, 'receive', e.id, { itens: [null, moved], produtos_novos: [null, created], contas_a_pagar: [null, payables ? payables.created : 0] });
    return { ok: true, moved, created, payables, ...detail(ctx, getE(ctx, e.id)) };
  });
  on('POST', '/stock/nfe/:id/cancel', async (ctx, req, P) => {
    need(ctx, 'stock.purchase'); const e = getE(ctx, P.id), b = await readJson(req);
    if (e.status === 'received') fail(409, 'A entrada já foi feita: para devolver, use uma saída no estoque');
    const reason = V.str(b.reason, { name: 'Motivo', required: true, max: 300 });
    D.run("UPDATE stk_nfe_entries SET status='canceled', cancel_reason=?, updated_at=? WHERE id=?", reason, D.now(), e.id); LOG(ctx, req, 'cancel', e.id, { motivo: [null, reason] });
    return { ok: true };
  });
}

module.exports = { register };
