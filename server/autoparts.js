'use strict';
// Perfil Comerciante de autopeças (sobre o BOUT Stock). Três verificações separadas no balcão: código equivalente
// (referência cruzada), aplicação confirmada (veículo, anos, motor) e saldo disponível na unidade. A peça só é
// reservada depois de localizada na prateleira; sem saldo, a linha fica "em falta" (item identificado, nada reservado).
// O saldo que cada canal externo anuncia é informado à mão (sem integração configurada) e conciliado com o balcão.
// Balconista (stock.counter) consulta e reserva; estoquista (stock.manage) cadastra aplicação e conta; gestor
// (stock.approve) aprova o ajuste de saldo identificado.
const D = require('./db');
const { fail, readJson, ipOf, V } = require('./http');
const { can, need } = require('./access');
const audit = require('./audit');
const St = require('./stock');

const TZ = -3 * 36e5;
const today = () => new Date(Date.now() + TZ).toISOString().slice(0, 10);
const qs = req => new URL(req.url, 'http://x').searchParams;
const LOG = (ctx, req, action, entity, id, changes) => audit.log({ companyId: ctx.company.id, userId: ctx.user.id, action, entity, entityId: id, changes, ip: ipOf(req) });
// Balcão sem acesso ao estoque completo (stock.counter) também consulta: nunca vê custo
const needSee = ctx => { if (!ctx.company) fail(403, 'Selecione uma empresa'); if (!can(ctx, 'stock.view') && !can(ctx, 'stock.counter')) fail(403, 'Você não tem permissão para esta ação'); };
const norm = v => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const fq = q => (q / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
const SRC = { manual: 'Cadastro manual', manufacturer: 'Catálogo do fabricante', supplier: 'Informação do fornecedor', licensed: 'Catálogo licenciado' };
const KIND = { original: 'Original (montadora)', parallel: 'Paralelo', manufacturer: 'Código do fabricante' };
const RST = { draft: 'Rascunho', pending: 'Pendente (reservado)', done: 'Concluído', canceled: 'Cancelado' };
const LST = { reserved: 'Reservada', missing: 'Em falta', delivered: 'Entregue', released: 'Liberada' };
const PAY = { now: 'Recebido na entrega', later: 'A prazo (conta a receber)', none: 'Sem cobrança' };
const PAYM = { pix: 'Pix', cash: 'Dinheiro', debit_card: 'Cartão de débito', credit_card: 'Cartão de crédito', boleto: 'Boleto', transfer: 'Transferência', other: 'Outro' };
const FILE = /^data:(image\/(?:png|jpeg|webp)|application\/pdf);base64,([A-Za-z0-9+/=]+)$/;

function primaryUnit(cid) { return (D.get('SELECT id FROM units WHERE company_id=? AND archived_at IS NULL ORDER BY is_primary DESC, name LIMIT 1', cid) || {}).id; }
function unitOf(cid, id) { const u = id || primaryUnit(cid); if (!u || !D.get('SELECT 1 FROM units WHERE id=? AND company_id=? AND archived_at IS NULL', u, cid)) fail(400, 'Unidade inválida'); return u; }
function product(ctx, id) { const p = D.get('SELECT * FROM stk_products WHERE id=? AND company_id=?', id, ctx.company.id); if (!p) fail(404, 'Peça não encontrada'); return p; }
function balance(pid, unit) { const b = D.get('SELECT qty_m, reserved_m FROM stk_balances WHERE product_id=? AND unit_id=?', pid, unit) || { qty_m: 0, reserved_m: 0 }; return { qty_m: b.qty_m, reserved_m: b.reserved_m, available_m: b.qty_m - b.reserved_m }; }
function totalBalance(pid) { const b = D.get('SELECT COALESCE(sum(qty_m),0) q, COALESCE(sum(reserved_m),0) r FROM stk_balances WHERE product_id=?', pid); return { qty_m: b.q, reserved_m: b.r, available_m: b.q - b.r }; }

/* ---------- conciliação balcão × canal ---------- */
// Divergência: o canal anuncia quantidade diferente do disponível no balcão (saldo − reservas). Canal acima do
// disponível é o risco de vender o que não existe; abaixo, venda perdida.
function divergences(cid, productId = null) {
  return D.all(`SELECT c.*, p.name, p.sku, p.unit, u.name AS informed_by_name FROM ap_channel_stock c JOIN stk_products p ON p.id=c.product_id LEFT JOIN users u ON u.id=c.informed_by
      WHERE c.company_id=? ${productId ? 'AND c.product_id=?' : ''} AND p.archived_at IS NULL ORDER BY p.name, c.channel`, cid, ...(productId ? [productId] : []))
    .map(c => { const b = totalBalance(c.product_id), diff = c.qty_m - b.available_m;
      return { id: c.id, product_id: c.product_id, sku: c.sku, name: c.name, channel: c.channel, channel_m: c.qty_m, available_m: b.available_m, reserved_m: b.reserved_m, diff_m: diff,
        source: c.source, source_label: c.source === 'manual' ? 'Informado manualmente (integração não configurada)' : 'Integração', informed_at: c.informed_at, informed_by: c.informed_by_name,
        fix: diff > 0 ? `Atualize o anúncio no ${c.channel} para ${fq(Math.max(0, b.available_m))} ${c.unit}: o balcão só tem ${fq(Math.max(0, b.available_m))} disponível${b.reserved_m ? ` (${fq(b.reserved_m)} reservada)` : ''}. Se a prateleira tiver mais, registre a contagem para o gestor aprovar.`
          : `O ${c.channel} anuncia menos que o disponível: atualize o anúncio para ${fq(b.available_m)} ${c.unit} ou confira a contagem física.` }; })
    .filter(d => d.diff_m !== 0);
}

/* ---------- busca no balcão ---------- */
// Código: SKU, código de barras ou referência cruzada (original/paralelo). Veículo: só aplicações CONFIRMADAS
// entram como "serve"; as não confirmadas aparecem à parte, para conferência.
function search(ctx, { code, make, model, year, engine, unit }) {
  const cid = ctx.company.id, c = norm(code), args = [cid]; let where = 'p.company_id=? AND p.archived_at IS NULL';
  if (c) { where += ` AND (upper(replace(replace(replace(p.sku,'-',''),'.',''),' ','')) LIKE ? OR p.barcode=? OR EXISTS (SELECT 1 FROM ap_cross_refs r WHERE r.product_id=p.id AND r.archived_at IS NULL AND r.code_norm LIKE ?))`; args.push(c + '%', String(code || '').trim(), c + '%'); }
  const veh = !!(make || model || year || engine);
  const appWhere = [], appArgs = [];
  if (make) { appWhere.push('a.make LIKE ?'); appArgs.push(`%${make}%`); }
  if (model) { appWhere.push('a.model LIKE ?'); appArgs.push(`%${model}%`); }
  if (year) { appWhere.push('? BETWEEN a.year_from AND a.year_to'); appArgs.push(year); }
  if (engine) { appWhere.push('a.engine_norm = ?'); appArgs.push(norm(engine)); }
  const appCond = appWhere.length ? ' AND ' + appWhere.join(' AND ') : '';
  if (veh) { where += ` AND EXISTS (SELECT 1 FROM ap_applications a WHERE a.product_id=p.id AND a.archived_at IS NULL${appCond})`; args.push(...appArgs); }
  if (!c && !veh) return { rows: [], vehicle: false };
  let rows = D.all(`SELECT p.id, p.name, p.sku, p.unit, p.price_cents, p.manufacturer, p.location FROM stk_products p WHERE ${where} ORDER BY p.name LIMIT 60`, ...args);
  // não era código: busca padrão do BOUT pelo texto ("amor gol g4 2001" = amortecedor do Gol G4 que serve em 2001)
  if (!rows.length && c && /[a-z]{3}/i.test(String(code))) {
    const hits = (St.productSearch(cid, code, { limit: 400 }) || []).slice(0, 60);
    const vw = veh ? ` AND EXISTS (SELECT 1 FROM ap_applications a WHERE a.product_id=p.id AND a.archived_at IS NULL${appCond})` : '';
    const got = hits.length ? D.all(`SELECT p.id, p.name, p.sku, p.unit, p.price_cents, p.manufacturer, p.location FROM stk_products p WHERE p.id IN (${hits.map(() => '?').join(',')})${vw}`, ...hits.map(h => h.id), ...(veh ? appArgs : [])) : [];
    const pos = new Map(hits.map((h, i) => [h.id, i])); rows = got.sort((a, b) => pos.get(a.id) - pos.get(b.id));
  }
  const u = unit || primaryUnit(cid), divs = divergences(cid);
  const similar = St.similarProducts(cid, rows.map(r => r.id), 10).map(s => { const p = D.get('SELECT id, name, sku, unit, price_cents, manufacturer, location FROM stk_products WHERE id=?', s.id); return { ...p, ...balance(p.id, u), similar_of: (rows.find(r => r.id === s.similar_of) || {}).name || '' }; });
  const out = rows.map(p => {
    const apps = D.all(`SELECT a.* FROM ap_applications a WHERE a.product_id=? AND a.archived_at IS NULL${veh ? appCond : ''} ORDER BY a.make, a.model, a.year_from`, p.id, ...(veh ? appArgs : [])).map(appOut);
    return { ...p, ...balance(p.id, u), refs: D.all('SELECT code, kind, brand FROM ap_cross_refs WHERE product_id=? AND archived_at IS NULL ORDER BY kind, code', p.id),
      fits: apps.filter(a => a.status === 'confirmed'), to_confirm: apps.filter(a => a.status !== 'confirmed'), divergences: divs.filter(d => d.product_id === p.id) };
  });
  // com filtro de veículo, só "serve" quem tem aplicação confirmada; as demais ficam como "a confirmar"
  return { vehicle: veh, rows: veh ? out.filter(r => r.fits.length) : out, unconfirmed: veh ? out.filter(r => !r.fits.length).map(r => ({ id: r.id, name: r.name, sku: r.sku, to_confirm: r.to_confirm })) : [], similar };
}
function appOut(a) { return { id: a.id, product_id: a.product_id, make: a.make, model: a.model, year_from: a.year_from, year_to: a.year_to, engine: a.engine, position: a.position, qty_m: a.qty_m,
  source: a.source, source_label: SRC[a.source], source_note: a.source_note, status: a.status, confirmed_at: a.confirmed_at,
  files: D.all('SELECT id, name, mime, size FROM ap_files WHERE application_id=? AND archived_at IS NULL', a.id) }; }

/* ---------- pedidos de balcão ---------- */
function getRequest(ctx, id) { const r = D.get('SELECT * FROM ap_requests WHERE id=? AND company_id=?', id, ctx.company.id); if (!r) fail(404, 'Pedido não encontrado'); return r; }
function requestOut(ctx, r) {
  const lines = D.all(`SELECT l.*, p.name, p.sku, p.unit, p.location, u.name AS located_by_name FROM ap_request_lines l JOIN stk_products p ON p.id=l.product_id LEFT JOIN users u ON u.id=l.located_by
    WHERE l.request_id=? ORDER BY l.created_at, l.rowid`, r.id).map(l => ({ ...l, status_label: LST[l.status] }));
  const live = lines.filter(l => l.status !== 'released' && l.status !== 'missing');
  return { ...r, status_label: RST[r.status], payment_label: r.payment ? PAY[r.payment] : null, method_label: r.payment_method ? PAYM[r.payment_method] : null, unit_name: (D.get('SELECT name FROM units WHERE id=?', r.unit_id) || {}).name, lines,
    total_cents: live.reduce((a, l) => a + Math.round(l.qty_m * l.price_cents / 1000), 0), missing: lines.filter(l => l.status === 'missing').length };
}
function refreshStatus(r) {
  if (['done', 'canceled'].includes(r.status)) return;
  const n = D.get("SELECT count(*) n FROM ap_request_lines WHERE request_id=? AND status='reserved'", r.id).n;
  D.run('UPDATE ap_requests SET status=?, updated_at=? WHERE id=?', n ? 'pending' : 'draft', D.now(), r.id);
}

/* ---------- indicador: linhas atendidas de imediato ÷ solicitadas ---------- */
function indicator(ctx, from, to, unit) {
  const rows = D.all(`SELECT l.id, l.qty_m, l.status, l.immediate, l.error, date(l.created_at,'-3 hours') AS day, r.id AS request_id, r.number, r.requester, p.name, p.sku
      FROM ap_request_lines l JOIN ap_requests r ON r.id=l.request_id JOIN stk_products p ON p.id=l.product_id
      WHERE l.company_id=? AND date(l.created_at,'-3 hours') BETWEEN ? AND ? ${unit ? 'AND r.unit_id=?' : ''} ORDER BY l.created_at DESC`, ctx.company.id, from, to, ...(unit ? [unit] : []));
  const served = rows.filter(r => r.immediate).length;
  return { from, to, unit, requested: rows.length, served, pct: rows.length ? Math.round(served / rows.length * 1000) / 10 : null, rows: rows.slice(0, 300) };
}
function period(req) {
  const q = qs(req), to = V.date(q.get('to'), 'Até') || today(), from = V.date(q.get('from'), 'De') || to.slice(0, 8) + '01';
  if (from > to) fail(400, 'Período inválido'); if (Date.parse(to) - Date.parse(from) > 370 * 864e5) fail(400, 'Período muito longo (máximo de um ano)');
  return { from, to, q };
}

function register(on) {
  on('GET', '/parts/setup', ctx => {
    needSee(ctx); const cid = ctx.company.id;
    return { today: today(), profile: (D.get('SELECT profile_key FROM company_profiles WHERE company_id=?', cid) || {}).profile_key || null,
      units: D.all('SELECT id, name FROM units WHERE company_id=? AND archived_at IS NULL ORDER BY is_primary DESC, name', cid), sources: SRC, kinds: KIND,
      channels: D.all('SELECT DISTINCT channel FROM ap_channel_stock WHERE company_id=? ORDER BY channel', cid).map(r => r.channel),
      can: { counter: can(ctx, 'stock.counter'), manage: can(ctx, 'stock.manage'), approve: can(ctx, 'stock.approve'), purchase: can(ctx, 'stock.purchase'),
        os: ctx.modules.active.has('operations') && (can(ctx, 'operations.manage') || can(ctx, 'operations.parts')), fiscal: ctx.modules.active.has('fiscal') && can(ctx, 'fiscal.emit') },
      finance: ctx.modules.active.has('finance'), pay: PAY, methods: PAYM,
      accounts: ctx.modules.active.has('finance') ? D.all('SELECT id, name, kind FROM fin_accounts WHERE company_id=? AND archived_at IS NULL ORDER BY kind=\'cash\' DESC, name', cid) : [] };
  });

  /* ----- busca e ficha da peça ----- */
  on('GET', '/parts/search', (ctx, req) => {
    needSee(ctx); const q = qs(req), year = q.get('year') ? Number(q.get('year')) : null;
    if (year !== null && !(Number.isInteger(year) && year >= 1900 && year <= 2100)) fail(400, 'Ano inválido');
    const unit = q.get('unit') ? unitOf(ctx.company.id, q.get('unit')) : null;
    return search(ctx, { code: (q.get('code') || '').slice(0, 60), make: (q.get('make') || '').trim().slice(0, 60), model: (q.get('model') || '').trim().slice(0, 80), year, engine: (q.get('engine') || '').slice(0, 40), unit });
  });
  on('GET', '/parts/products/:id', (ctx, req, P) => {
    needSee(ctx); const p = product(ctx, P.id), cid = ctx.company.id;
    return { ...p, avg_cost_cents: can(ctx, 'stock.view') ? p.avg_cost_cents : undefined, ...totalBalance(p.id), balances: D.all('SELECT b.unit_id, u.name AS unit_name, b.qty_m, b.reserved_m FROM stk_balances b JOIN units u ON u.id=b.unit_id WHERE b.product_id=?', p.id),
      refs: D.all('SELECT r.id, r.code, r.kind, r.brand, r.created_at, u.name AS author FROM ap_cross_refs r LEFT JOIN users u ON u.id=r.created_by WHERE r.product_id=? AND r.archived_at IS NULL ORDER BY r.kind, r.code', p.id).map(r => ({ ...r, kind_label: KIND[r.kind] })),
      applications: D.all('SELECT * FROM ap_applications WHERE product_id=? AND company_id=? AND archived_at IS NULL ORDER BY make, model, year_from', p.id, cid).map(appOut),
      channels: D.all('SELECT c.*, u.name AS informed_by_name FROM ap_channel_stock c LEFT JOIN users u ON u.id=c.informed_by WHERE c.product_id=? AND c.company_id=? ORDER BY c.channel', p.id, cid),
      divergences: divergences(cid, p.id),
      adjustments: D.all("SELECT a.*, u.name AS requested_by_name FROM ap_adjustments a LEFT JOIN users u ON u.id=a.requested_by WHERE a.product_id=? AND a.company_id=? ORDER BY a.requested_at DESC LIMIT 20", p.id, cid) };
  });
  on('PUT', '/parts/products/:id/info', async (ctx, req, P) => {
    need(ctx, 'stock.manage'); const p = product(ctx, P.id), b = await readJson(req);
    const manufacturer = V.str(b.manufacturer, { name: 'Fabricante', max: 80 }), location = V.str(b.location, { name: 'Prateleira', max: 60 });
    D.run('UPDATE stk_products SET manufacturer=?, location=?, updated_at=? WHERE id=?', manufacturer, location, D.now(), p.id);
    LOG(ctx, req, 'part_info', 'stk_product', p.id, { fabricante: [p.manufacturer, manufacturer], prateleira: [p.location, location] }); return { ok: true };
  });
  on('POST', '/parts/products/:id/refs', async (ctx, req, P) => {
    need(ctx, 'stock.manage'); const p = product(ctx, P.id), b = await readJson(req);
    const code = V.str(b.code, { name: 'Código', required: true, max: 60 }), n = norm(code); if (!n) fail(400, 'Código inválido');
    if (D.get('SELECT 1 FROM ap_cross_refs WHERE product_id=? AND code_norm=? AND archived_at IS NULL', p.id, n)) fail(409, 'Este código já está na peça');
    const id = D.uuid();
    D.run('INSERT INTO ap_cross_refs (id, company_id, product_id, code, code_norm, kind, brand, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)', id, ctx.company.id, p.id, code, n,
      V.oneOf(b.kind, Object.keys(KIND), 'Tipo de código', 'parallel'), V.str(b.brand, { name: 'Marca', max: 80 }), ctx.user.id, D.now());
    LOG(ctx, req, 'cross_ref_add', 'stk_product', p.id, { codigo: [null, code] }); return { id };
  });
  on('POST', '/parts/refs/:id/archive', (ctx, req, P) => {
    need(ctx, 'stock.manage'); const r = D.get('SELECT * FROM ap_cross_refs WHERE id=? AND company_id=? AND archived_at IS NULL', P.id, ctx.company.id); if (!r) fail(404, 'Código não encontrado');
    D.run('UPDATE ap_cross_refs SET archived_at=? WHERE id=?', D.now(), r.id); LOG(ctx, req, 'cross_ref_archive', 'stk_product', r.product_id, { codigo: [r.code, null] }); return { ok: true };
  });

  /* ----- aplicação por veículo ----- */
  on('POST', '/parts/products/:id/applications', async (ctx, req, P) => {
    need(ctx, 'stock.manage'); const p = product(ctx, P.id), b = await readJson(req, 4.5e6);
    const yf = Number(b.year_from), yt = Number(b.year_to || b.year_from);
    if (!(Number.isInteger(yf) && Number.isInteger(yt) && yf >= 1900 && yt <= 2100 && yt >= yf)) fail(400, 'Anos inválidos (ano inicial até ano final)');
    const qty = b.qty_m === undefined || b.qty_m === null ? 1000 : Number(b.qty_m); if (!(Number.isInteger(qty) && qty > 0)) fail(400, 'Quantidade por veículo inválida');
    const engine = V.str(b.engine, { name: 'Motor', max: 40 }), source = V.oneOf(b.source, Object.keys(SRC), 'Fonte da aplicação', 'manual');
    let file = null; if (b.file && b.file.data) { const m = FILE.exec(String(b.file.data)); if (!m) fail(400, 'Arquivo inválido (JPG, PNG, WEBP ou PDF)'); const size = Buffer.byteLength(m[2], 'base64'); if (size > 3 * 1024 * 1024) fail(413, 'Arquivo maior que 3 MB'); file = { name: V.str(b.file.name, { name: 'Nome do arquivo', max: 160 }) || 'comprovante', mime: m[1], size, data: m[2] }; }
    const id = D.uuid(), t = D.now();
    D.tx(() => {
      D.run(`INSERT INTO ap_applications (id, company_id, product_id, make, model, year_from, year_to, engine, engine_norm, position, qty_m, source, source_note, status, confirmed_by, confirmed_at, created_by, created_at, updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, id, ctx.company.id, p.id, V.str(b.make, { name: 'Marca do veículo', required: true, max: 60 }), V.str(b.model, { name: 'Modelo', required: true, max: 80 }), yf, yt,
        engine, engine ? norm(engine) : null, V.str(b.position, { name: 'Posição', max: 60 }), qty, source, V.str(b.source_note, { name: 'Detalhe da fonte', max: 300 }),
        b.confirmed ? 'confirmed' : 'unconfirmed', b.confirmed ? ctx.user.id : null, b.confirmed ? t : null, ctx.user.id, t, t);
      if (file) D.run('INSERT INTO ap_files (id, company_id, application_id, name, mime, size, data, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)', D.uuid(), ctx.company.id, id, file.name, file.mime, file.size, file.data, ctx.user.id, t);
    });
    LOG(ctx, req, 'application_add', 'stk_product', p.id, { aplicacao: [null, `${b.make} ${b.model} ${yf}-${yt} ${engine || ''}`.trim()], fonte: [null, source], confirmada: [null, !!b.confirmed] }); return { id };
  });
  on('POST', '/parts/applications/:id/confirm', async (ctx, req, P) => {
    need(ctx, 'stock.manage'); const a = D.get('SELECT * FROM ap_applications WHERE id=? AND company_id=? AND archived_at IS NULL', P.id, ctx.company.id); if (!a) fail(404, 'Aplicação não encontrada');
    const b = await readJson(req), ok = b.confirmed !== false, t = D.now();
    D.run('UPDATE ap_applications SET status=?, confirmed_by=?, confirmed_at=?, source_note=COALESCE(?, source_note), updated_at=? WHERE id=?', ok ? 'confirmed' : 'unconfirmed', ok ? ctx.user.id : null, ok ? t : null, V.str(b.source_note, { name: 'Detalhe da fonte', max: 300 }), t, a.id);
    LOG(ctx, req, ok ? 'application_confirm' : 'application_unconfirm', 'stk_product', a.product_id, { aplicacao: [a.status, ok ? 'confirmed' : 'unconfirmed'] }); return { ok: true };
  });
  on('POST', '/parts/applications/:id/archive', (ctx, req, P) => {
    need(ctx, 'stock.manage'); const a = D.get('SELECT * FROM ap_applications WHERE id=? AND company_id=? AND archived_at IS NULL', P.id, ctx.company.id); if (!a) fail(404, 'Aplicação não encontrada');
    D.run('UPDATE ap_applications SET archived_at=?, updated_at=? WHERE id=?', D.now(), D.now(), a.id); LOG(ctx, req, 'application_archive', 'stk_product', a.product_id, { aplicacao: [`${a.make} ${a.model}`, null] }); return { ok: true };
  });
  on('GET', '/parts/files/:id', (ctx, req, P) => {
    needSee(ctx); const f = D.get('SELECT id, name, mime, size, data FROM ap_files WHERE id=? AND company_id=? AND archived_at IS NULL', P.id, ctx.company.id); if (!f) fail(404, 'Arquivo não encontrado');
    LOG(ctx, req, 'file_view', 'ap_file', f.id); return f;
  });

  /* ----- pedidos de balcão e reserva ----- */
  on('GET', '/parts/requests', (ctx, req) => {
    needSee(ctx); const st = qs(req).get('status') || 'open', a = [ctx.company.id];
    let w = 'r.company_id=?'; if (st === 'open') w += " AND r.status IN ('draft','pending')"; else if (RST[st]) { w += ' AND r.status=?'; a.push(st); }
    return { rows: D.all(`SELECT r.*, (SELECT count(*) FROM ap_request_lines l WHERE l.request_id=r.id AND l.status='reserved') AS reserved, (SELECT count(*) FROM ap_request_lines l WHERE l.request_id=r.id AND l.status='missing') AS missing,
      (SELECT count(*) FROM ap_request_lines l WHERE l.request_id=r.id) AS lines FROM ap_requests r WHERE ${w} ORDER BY r.created_at DESC LIMIT 200`, ...a).map(r => ({ ...r, status_label: RST[r.status] })) };
  });
  on('POST', '/parts/requests', async (ctx, req) => {
    need(ctx, 'stock.counter'); const b = await readJson(req), cid = ctx.company.id;
    const customer = b.customer_id ? (D.get('SELECT id, name FROM customers WHERE id=? AND company_id=?', b.customer_id, cid) || fail(400, 'Cliente inválido')) : null;
    const requester = V.str(b.requester, { name: 'Para quem é (oficina ou cliente)', max: 120 }) || (customer && customer.name); if (!requester) fail(400, 'Informe para quem é o pedido (oficina ou cliente)');
    const id = D.uuid(), t = D.now(); let number;
    D.tx(() => { number = D.get('SELECT COALESCE(max(number),0)+1 n FROM ap_requests WHERE company_id=?', cid).n;
      D.run('INSERT INTO ap_requests (id, company_id, number, unit_id, customer_id, requester, vehicle, status, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)', id, cid, number, unitOf(cid, b.unit_id), customer ? customer.id : null, requester, V.str(b.vehicle, { name: 'Veículo', max: 160 }), 'draft', ctx.user.id, t, t); });
    LOG(ctx, req, 'request_create', 'ap_request', id, { numero: [null, number] }); return { id, number };
  });
  on('GET', '/parts/requests/:id', (ctx, req, P) => { needSee(ctx); return requestOut(ctx, getRequest(ctx, P.id)); });
  // Incluir peça: exige a prateleira conferida (quando a peça tem posição cadastrada). Com saldo → reservada
  // (atendida de imediato); sem saldo → "em falta" com o motivo. Repetir com a mesma referência não reserva de novo.
  on('POST', '/parts/requests/:id/lines', async (ctx, req, P) => {
    need(ctx, 'stock.counter'); const r = getRequest(ctx, P.id); if (['done', 'canceled'].includes(r.status)) fail(409, 'Pedido encerrado');
    const b = await readJson(req), ref = V.str(b.client_ref, { name: 'Referência', required: true, min: 8, max: 60 });
    const ex = D.get('SELECT id FROM ap_request_lines WHERE request_id=? AND client_ref=?', r.id, ref); if (ex) { const el = D.get('SELECT status, error FROM ap_request_lines WHERE id=?', ex.id); return { line_id: ex.id, line_status: el.status, line_error: el.error, already: true, request: requestOut(ctx, r) }; }
    const p = product(ctx, b.product_id); if (p.archived_at) fail(400, 'Peça arquivada');
    const qty = Number(b.qty_m || 1000); if (!(Number.isInteger(qty) && qty > 0 && qty <= 1e9)) fail(400, 'Quantidade inválida');
    if (p.location && !b.located) fail(400, `Confirme que a peça foi localizada na prateleira ${p.location} antes de reservar`);
    const app = b.application_id ? (D.get('SELECT id FROM ap_applications WHERE id=? AND product_id=? AND company_id=?', b.application_id, p.id, ctx.company.id) || fail(400, 'Aplicação inválida')) : null;
    const id = D.uuid(), t = D.now(); let status, error = null;
    D.tx(() => {
      const bal = balance(p.id, r.unit_id);
      if (bal.available_m >= qty) { St.reserve(ctx, p.id, r.unit_id, qty); status = 'reserved'; }
      else { status = 'missing'; error = `Sem saldo disponível: pedido ${fq(qty)} ${p.unit}, disponível ${fq(Math.max(0, bal.available_m))}${bal.reserved_m ? ` (${fq(bal.reserved_m)} já reservada)` : ''}`; }
      D.run(`INSERT INTO ap_request_lines (id, company_id, request_id, client_ref, product_id, application_id, qty_m, price_cents, status, immediate, error, located_at, located_by, created_by, created_at, updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, id, ctx.company.id, r.id, ref, p.id, app ? app.id : null, qty, p.price_cents || 0, status, status === 'reserved' ? 1 : 0, error,
        b.located ? t : null, b.located ? ctx.user.id : null, ctx.user.id, t, t);
      refreshStatus(r);
    });
    LOG(ctx, req, status === 'reserved' ? 'line_reserve' : 'line_missing', 'ap_request', r.id, { peca: [null, p.sku], quantidade: [null, qty] });
    return { line_id: id, line_status: status, line_error: error, divergences: divergences(ctx.company.id, p.id), request: requestOut(ctx, getRequest(ctx, r.id)) };
  });
  on('POST', '/parts/lines/:id/release', (ctx, req, P) => {
    need(ctx, 'stock.counter'); const l = D.get('SELECT * FROM ap_request_lines WHERE id=? AND company_id=?', P.id, ctx.company.id); if (!l) fail(404, 'Linha não encontrada');
    const r = getRequest(ctx, l.request_id); if (l.status !== 'reserved') return { ok: true, already: true };
    D.tx(() => { St.reserve(ctx, l.product_id, r.unit_id, -l.qty_m); D.run("UPDATE ap_request_lines SET status='released', updated_at=? WHERE id=?", D.now(), l.id); refreshStatus(r); });
    LOG(ctx, req, 'line_release', 'ap_request', r.id); return { ok: true };
  });
  // Entregar: as linhas reservadas saem do estoque (venda) e o dinheiro entra no financeiro (recebido agora ou a prazo;
  // "sem cobrança" para garantia ou uso interno). Repetir não baixa nem lança duas vezes.
  on('POST', '/parts/requests/:id/deliver', async (ctx, req, P) => {
    need(ctx, 'stock.counter'); const r = getRequest(ctx, P.id); if (r.status === 'done') return { ok: true, already: true };
    if (r.status === 'canceled') fail(409, 'Pedido cancelado');
    const b = await readJson(req);
    const lines = D.all("SELECT l.*, p.price_cents AS p_price FROM ap_request_lines l JOIN stk_products p ON p.id=l.product_id WHERE l.request_id=? AND l.status='reserved'", r.id);
    if (!lines.length) fail(409, 'Nenhuma peça reservada para entregar');
    const total = lines.reduce((a, l) => a + Math.round(l.qty_m * l.price_cents / 1000), 0), fin = ctx.modules.active.has('finance');
    const pay = fin && total > 0 ? V.oneOf(b.payment, Object.keys(PAY), 'Como foi pago (recebido, a prazo ou sem cobrança)') : 'none';
    const method = pay === 'now' ? V.oneOf(b.method, Object.keys(PAYM), 'Forma de pagamento') : pay === 'later' ? (b.method ? V.oneOf(b.method, Object.keys(PAYM), 'Forma de pagamento') : 'boleto') : null;
    const due = pay === 'later' ? V.date(b.due_date, 'Vencimento') : null;
    if (pay === 'later' && !due) fail(400, 'Informe o vencimento da conta a receber');
    if (pay === 'later' && due < today()) fail(400, 'O vencimento não pode ser no passado');
    let acc = null;
    if (pay === 'now' && b.account_id) { acc = (D.get('SELECT id FROM fin_accounts WHERE id=? AND company_id=? AND archived_at IS NULL', b.account_id, ctx.company.id) || fail(400, 'Conta inválida')).id; }
    let feId = null;
    D.tx(() => {
      for (const l of lines) { St.reserve(ctx, l.product_id, r.unit_id, -l.qty_m); St.move(ctx, { product_id: l.product_id, unit_id: r.unit_id, kind: 'sale', qty_m: -l.qty_m, unit_value_cents: l.price_cents, ref_type: 'ap_request', ref_id: r.id, note: `Balcão · pedido nº ${r.number}` });
        D.run("UPDATE ap_request_lines SET status='delivered', updated_at=? WHERE id=?", D.now(), l.id); }
      if (pay !== 'none') {
        require('./finance').ensureSetup(ctx); const cid = ctx.company.id, t = D.now(), dt = today();
        if (pay === 'now' && !acc) acc = (D.get("SELECT id FROM fin_accounts WHERE company_id=? AND archived_at IS NULL ORDER BY kind='cash' DESC, created_at LIMIT 1", cid) || {}).id || null;
        const cat = D.get("SELECT id FROM fin_categories WHERE company_id=? AND kind='income' AND name='Vendas de produtos' AND archived_at IS NULL", cid);
        feId = D.uuid();
        D.run(`INSERT INTO fin_entries (id, company_id, unit_id, kind, description, amount_cents, due_date, competence_date, paid_date, account_id, category_id, customer_id, document, notes, payment_method, created_by, created_at, updated_at)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, feId, cid, r.unit_id, 'income', `Balcão · pedido nº ${r.number} · ${r.requester}`.slice(0, 200), total, pay === 'now' ? dt : due, dt, pay === 'now' ? dt : null,
          acc, cat ? cat.id : null, r.customer_id, `Balcão ${r.number}`, 'Gerado pelo balcão de peças', method, ctx.user.id, t, t);
      }
      D.run("UPDATE ap_requests SET status='done', done_at=?, total_cents=?, payment=?, payment_method=?, fin_entry_id=?, updated_at=? WHERE id=?", D.now(), total, pay, method, feId, D.now(), r.id);
    });
    LOG(ctx, req, 'request_deliver', 'ap_request', r.id, { linhas: [null, lines.length], total_cents: [null, total], pagamento: [null, PAY[pay]] }); return { ok: true, delivered: lines.length, total_cents: total, payment: pay, fin_entry_id: feId };
  });
  on('POST', '/parts/requests/:id/cancel', async (ctx, req, P) => {
    need(ctx, 'stock.counter'); const r = getRequest(ctx, P.id); if (r.status === 'canceled') return { ok: true, already: true }; if (r.status === 'done') fail(409, 'Pedido já entregue');
    const b = await readJson(req), reason = V.str(b.reason, { name: 'Motivo', required: true, max: 300 });
    D.tx(() => { for (const l of D.all("SELECT * FROM ap_request_lines WHERE request_id=? AND status='reserved'", r.id)) { St.reserve(ctx, l.product_id, r.unit_id, -l.qty_m); D.run("UPDATE ap_request_lines SET status='released', updated_at=? WHERE id=?", D.now(), l.id); }
      D.run("UPDATE ap_requests SET status='canceled', canceled_at=?, cancel_reason=?, updated_at=? WHERE id=?", D.now(), reason, D.now(), r.id); });
    LOG(ctx, req, 'request_cancel', 'ap_request', r.id, { motivo: [null, reason] }); return { ok: true };
  });

  /* ----- saldo dos canais e conciliação ----- */
  on('POST', '/parts/products/:id/channel-stock', async (ctx, req, P) => {
    need(ctx, 'stock.manage'); const p = product(ctx, P.id), b = await readJson(req);
    const channel = V.str(b.channel, { name: 'Canal', required: true, max: 60 }), qty = Number(b.qty_m); if (!(Number.isInteger(qty) && qty >= 0 && qty <= 1e9)) fail(400, 'Quantidade inválida');
    const old = D.get('SELECT qty_m FROM ap_channel_stock WHERE company_id=? AND product_id=? AND channel=?', ctx.company.id, p.id, channel);
    D.run(`INSERT INTO ap_channel_stock (id, company_id, product_id, channel, qty_m, source, informed_by, informed_at) VALUES (?,?,?,?,?,'manual',?,?)
      ON CONFLICT(company_id, product_id, channel) DO UPDATE SET qty_m=excluded.qty_m, source='manual', informed_by=excluded.informed_by, informed_at=excluded.informed_at`, D.uuid(), ctx.company.id, p.id, channel, qty, ctx.user.id, D.now());
    LOG(ctx, req, 'channel_stock', 'stk_product', p.id, { canal: [null, channel], saldo_canal: [old ? old.qty_m : null, qty] }); return { ok: true, divergences: divergences(ctx.company.id, p.id) };
  });
  on('GET', '/parts/divergences', ctx => { needSee(ctx); return { rows: divergences(ctx.company.id) }; });

  /* ----- ajuste de saldo identificado ----- */
  on('GET', '/parts/adjustments', (ctx, req) => {
    need(ctx, 'stock.view'); const st = qs(req).get('status') || 'pending';
    return { rows: D.all(`SELECT a.*, p.name, p.sku, p.unit, u.name AS requested_by_name, un.name AS unit_name FROM ap_adjustments a JOIN stk_products p ON p.id=a.product_id LEFT JOIN users u ON u.id=a.requested_by JOIN units un ON un.id=a.unit_id
      WHERE a.company_id=? ${st === 'all' ? '' : 'AND a.status=?'} ORDER BY a.requested_at DESC LIMIT 200`, ctx.company.id, ...(st === 'all' ? [] : [st])) };
  });
  on('POST', '/parts/adjustments', async (ctx, req) => {
    need(ctx, 'stock.manage'); const b = await readJson(req), p = product(ctx, b.product_id), unit = unitOf(ctx.company.id, b.unit_id);
    const counted = Number(b.counted_m); if (!(Number.isInteger(counted) && counted >= 0 && counted <= 1e9)) fail(400, 'Contagem inválida');
    const reason = V.str(b.reason, { name: 'Motivo', required: true, max: 300 }), bal = balance(p.id, unit);
    if (counted === bal.qty_m) fail(409, 'A contagem é igual ao saldo do sistema: não há ajuste');
    if (D.get("SELECT 1 FROM ap_adjustments WHERE product_id=? AND unit_id=? AND status='pending'", p.id, unit)) fail(409, 'Já existe um ajuste pendente desta peça nesta unidade');
    const id = D.uuid(); D.run('INSERT INTO ap_adjustments (id, company_id, product_id, unit_id, system_m, counted_m, reason, requested_by, requested_at) VALUES (?,?,?,?,?,?,?,?,?)', id, ctx.company.id, p.id, unit, bal.qty_m, counted, reason, ctx.user.id, D.now());
    LOG(ctx, req, 'adjust_request', 'stk_product', p.id, { sistema: [null, bal.qty_m], contado: [null, counted] }); return { id };
  });
  on('POST', '/parts/adjustments/:id/decide', async (ctx, req, P) => {
    need(ctx, 'stock.approve'); const a = D.get('SELECT * FROM ap_adjustments WHERE id=? AND company_id=?', P.id, ctx.company.id); if (!a) fail(404, 'Ajuste não encontrado');
    if (a.status !== 'pending') return { ok: true, already: true, status: a.status };
    const b = await readJson(req), ok = b.approve === true, note = V.str(b.note, { name: 'Observação', max: 300 }); if (!ok && !note) fail(400, 'Conte por que o ajuste foi recusado');
    D.tx(() => {
      if (ok) { const bal = balance(a.product_id, a.unit_id), diff = a.counted_m - bal.qty_m;
        if (a.counted_m < bal.reserved_m) fail(409, `A contagem (${fq(a.counted_m)}) fica abaixo do que está reservado (${fq(bal.reserved_m)}). Libere reservas antes.`);
        if (diff) St.move(ctx, { product_id: a.product_id, unit_id: a.unit_id, kind: 'adjust', qty_m: diff, ref_type: 'ap_adjustment', ref_id: a.id, note: `Ajuste aprovado: ${a.reason}`.slice(0, 300), allowNegative: true }); }
      D.run('UPDATE ap_adjustments SET status=?, decided_by=?, decided_at=?, decision_note=? WHERE id=?', ok ? 'approved' : 'rejected', ctx.user.id, D.now(), note, a.id);
    });
    LOG(ctx, req, ok ? 'adjust_approve' : 'adjust_reject', 'stk_product', a.product_id, { contado: [a.system_m, a.counted_m] }); return { ok: true };
  });

  /* ----- Painel Hoje e indicador ----- */
  on('GET', '/parts/today', ctx => {
    needSee(ctx); const cid = ctx.company.id, t = today();
    const reservations = D.all(`SELECT r.id, r.number, r.requester, r.vehicle, r.status, r.created_at, (SELECT count(*) FROM ap_request_lines l WHERE l.request_id=r.id AND l.status='reserved') AS reserved,
      (SELECT count(*) FROM ap_request_lines l WHERE l.request_id=r.id AND l.status='missing') AS missing FROM ap_requests r WHERE r.company_id=? AND r.status IN ('draft','pending') ORDER BY r.created_at`, cid).map(r => ({ ...r, status_label: RST[r.status] }));
    const low = St.productRows(cid, { low: true, limit: 50 }).rows.map(p => ({ id: p.id, name: p.name, sku: p.sku, unit: p.unit, available_m: p.available_m, min_qty_m: p.min_qty_m, incoming_m: p.incoming_m, reason: 'Abaixo do mínimo' }));
    const missing = D.all(`SELECT p.id, p.name, p.sku, p.unit, count(*) AS times, sum(l.qty_m) AS qty_m FROM ap_request_lines l JOIN stk_products p ON p.id=l.product_id
      WHERE l.company_id=? AND l.status='missing' AND date(l.created_at,'-3 hours') >= date(?, '-30 days') GROUP BY p.id ORDER BY times DESC LIMIT 30`, cid, t);
    return { today: t, reservations, replenish: low, missing, divergences: divergences(cid),
      adjustments: D.all("SELECT a.id, a.system_m, a.counted_m, a.reason, a.requested_at, p.name, p.sku FROM ap_adjustments a JOIN stk_products p ON p.id=a.product_id WHERE a.company_id=? AND a.status='pending' ORDER BY a.requested_at", cid),
      indicator: indicator(ctx, t.slice(0, 8) + '01', t, null) };
  });
  on('GET', '/parts/indicator', (ctx, req) => {
    needSee(ctx); const { from, to, q } = period(req);
    const unit = q.get('unit') ? unitOf(ctx.company.id, q.get('unit')) : null; return indicator(ctx, from, to, unit);
  });
}

module.exports = { register, divergences };
