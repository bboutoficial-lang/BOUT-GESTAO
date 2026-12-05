'use strict';
// Perfil Mecânico automotivo (sobre o BOUT Operations): entrada do veículo (placa, km, queixa) abre a OS; vistoria em
// linhas confirmadas uma a uma (ficam salvas no servidor; reabrir a OS recupera tudo) com fotos registradas antes do
// envio (a que não chegou fica "pendente de envio"); execução só dos itens autorizados, com horas e técnico; Painel
// Hoje (pátio, aprovações, prontos) e indicador valor aprovado ÷ valor orçado.
// Consultor (operations.manage) registra entrada e vistoria; mecânico executa itens autorizados; caixa
// (operations.close) entrega e cobra o valor autorizado.
const D = require('./db');
const { fail, readJson, ipOf, V } = require('./http');
const { can, need } = require('./access');
const audit = require('./audit');
const Ops = require('./operations');

const TZ = -3 * 36e5;
const today = () => new Date(Date.now() + TZ).toISOString().slice(0, 10);
const LOG = (ctx, req, action, id, changes) => audit.log({ companyId: ctx.company.id, userId: ctx.user.id, action, entity: 'ops_order', entityId: id, changes, ip: ipOf(req) });
const qs = req => new URL(req.url, 'http://x').searchParams;
const plateOf = v => { const p = String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); if (!/^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/.test(p)) fail(400, 'Placa inválida (ex.: ABC1D23 ou ABC1234)'); return p; };
const kmOf = v => { if (v === undefined || v === null || v === '') return null; const n = Number(String(v).replace(/\D/g, '')); if (!Number.isInteger(n) || n < 0 || n > 5e6) fail(400, 'Quilometragem inválida'); return n; };
const IMG = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/;
const SEV = { ok: 'Ok', attention: 'Atenção', urgent: 'Urgente' };

function inspection(ctx, o) {
  const lines = D.all('SELECT l.*, u.name AS author FROM ops_inspection_lines l LEFT JOIN users u ON u.id=l.created_by WHERE l.order_id=? AND l.company_id=? AND l.archived_at IS NULL ORDER BY l.created_at', o.id, ctx.company.id);
  const photos = D.all('SELECT id, line_id, client_ref, name, status, attachment_id, created_at, uploaded_at FROM ops_inspection_photos WHERE order_id=? AND company_id=? ORDER BY created_at', o.id, ctx.company.id);
  return { lines: lines.map(l => ({ id: l.id, client_ref: l.client_ref, area: l.area, finding: l.finding, severity: l.severity, severity_label: SEV[l.severity], author: l.author, created_at: l.created_at, photos: photos.filter(p => p.line_id === l.id) })),
    pending_photos: photos.filter(p => p.status === 'pending').length };
}

/* ---------- indicador: valor aprovado ÷ valor orçado ---------- */
// Base: orçamentos decididos no período (aprovados, mesmo que em parte, ou recusados). Sem decisão: "sem base no período".
function approval(ctx, from, to, unit) {
  const rows = D.all(`SELECT o.id, o.number, o.title, o.equipment, o.status, c.name AS customer, date(COALESCE(o.approved_at, o.rejected_at),'-3 hours') AS decided_on,
      (SELECT COALESCE(sum(i.qty_m * i.price_cents / 1000),0) FROM ops_items i WHERE i.order_id=o.id AND i.archived_at IS NULL) AS quoted_cents,
      (SELECT COALESCE(sum(i.qty_m * i.price_cents / 1000),0) FROM ops_items i WHERE i.order_id=o.id AND i.archived_at IS NULL AND i.approval='approved') AS approved_cents
    FROM ops_orders o JOIN customers c ON c.id=o.customer_id WHERE o.company_id=? AND o.archived_at IS NULL AND COALESCE(o.approved_at, o.rejected_at) IS NOT NULL
      AND date(COALESCE(o.approved_at, o.rejected_at),'-3 hours') BETWEEN ? AND ? ${unit ? 'AND o.unit_id=?' : ''} ORDER BY decided_on DESC`, ctx.company.id, from, to, ...(unit ? [unit] : []))
    .map(r => ({ ...r, quoted_cents: Math.round(r.quoted_cents), approved_cents: r.status === 'rejected' ? 0 : Math.round(r.approved_cents) }));
  const quoted = rows.reduce((a, r) => a + r.quoted_cents, 0), approved = rows.reduce((a, r) => a + r.approved_cents, 0);
  return { from, to, unit, orders: rows.length, quoted_cents: quoted, approved_cents: approved, pct: quoted ? Math.round(approved / quoted * 1000) / 10 : null, rows };
}

// Veículo da OS: novo ou já cadastrado pela placa (nova OS, pedido falado e aba Veículo usam o mesmo caminho).
// Quilometragem menor que a última registrada pede confirmação (force).
const vehicleByPlate = (cid, plate) => D.get('SELECT * FROM ops_vehicles WHERE company_id=? AND plate=?', cid, plateOf(plate));
function upsertVehicle(ctx, customerId, b, force) {
  const cid = ctx.company.id, plate = plateOf(b.plate), km = kmOf(b.km), t = D.now();
  const model = V.str(b.model, { name: 'Veículo', max: 120 }), color = V.str(b.color, { name: 'Cor', max: 40 }), year = b.year ? Number(b.year) : null;
  if (year !== null && !(Number.isInteger(year) && year >= 1900 && year <= 2100)) fail(400, 'Ano inválido');
  let v = D.get('SELECT * FROM ops_vehicles WHERE company_id=? AND plate=?', cid, plate);
  if (v && km !== null && v.last_km !== null && km < v.last_km && !force) fail(409, `A quilometragem informada (${km}) é menor que a última registrada (${v.last_km}). Confira ou confirme.`, { km_lower: true });
  if (!v) { const id = D.uuid(); D.run('INSERT INTO ops_vehicles (id, company_id, customer_id, plate, model, year, color, last_km, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)', id, cid, customerId, plate, model, year, color, km, t, t); v = D.get('SELECT * FROM ops_vehicles WHERE id=?', id); }
  else { D.run('UPDATE ops_vehicles SET customer_id=?, model=COALESCE(?, model), year=COALESCE(?, year), color=COALESCE(?, color), last_km=COALESCE(?, last_km), updated_at=? WHERE id=?', customerId, model, year, color, km, t, v.id); v = D.get('SELECT * FROM ops_vehicles WHERE id=?', v.id); }
  return { vehicle: v, km };
}

function register(on) {
  /* ----- entrada de veículos ----- */
  on('GET', '/workshop/vehicles', (ctx, req) => {
    need(ctx, 'operations.view'); const q = (qs(req).get('q') || '').trim().slice(0, 40), a = [ctx.company.id]; let w = 'v.company_id=? AND v.archived_at IS NULL';
    if (q) { w += ' AND (v.plate LIKE ? OR v.model LIKE ? OR c.name LIKE ?)'; a.push(`%${q.toUpperCase().replace(/[^A-Z0-9]/g, '')}%`, `%${q}%`, `%${q}%`); }
    return { rows: D.all(`SELECT v.*, c.name AS customer, c.phone, (SELECT count(*) FROM ops_orders o WHERE o.vehicle_id=v.id) AS orders,
        (SELECT o.id FROM ops_orders o WHERE o.vehicle_id=v.id AND o.status NOT IN ('delivered','canceled') AND o.archived_at IS NULL ORDER BY o.created_at DESC LIMIT 1) AS open_order_id
      FROM ops_vehicles v JOIN customers c ON c.id=v.customer_id WHERE ${w} ORDER BY v.updated_at DESC LIMIT 200`, ...a) };
  });
  // Registrar a entrada: veículo (novo ou já cadastrado pela placa), quilometragem e queixa → abre a OS
  on('POST', '/workshop/entries', async (ctx, req) => {
    need(ctx, 'operations.manage'); const b = await readJson(req), cid = ctx.company.id, plate = plateOf(b.plate), km = kmOf(b.km);
    const complaint = V.str(b.complaint, { name: 'Queixa do cliente', required: true, max: 4000 });
    let v = D.get('SELECT * FROM ops_vehicles WHERE company_id=? AND plate=?', cid, plate);
    if (v && km !== null && v.last_km !== null && km < v.last_km && !b.force) fail(409, `A quilometragem informada (${km}) é menor que a última registrada (${v.last_km}). Confira ou confirme.`);
    let customer = b.customer_id || (v && v.customer_id) || null;
    const t = D.now(), id = D.uuid(); let number;
    D.tx(() => {
      if (!customer && b.new_customer && b.new_customer.name) {
        customer = D.uuid(); D.run('INSERT INTO customers (id, company_id, name, phone, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?)', customer, cid, V.str(b.new_customer.name, { name: 'Nome do cliente', required: true, max: 120 }), V.str(b.new_customer.phone, { name: 'Telefone', max: 30 }), ctx.user.id, t, t);
      }
      if (!customer || !D.get('SELECT 1 FROM customers WHERE id=? AND company_id=?', customer, cid)) fail(400, 'Escolha ou cadastre o cliente');
      const model = V.str(b.model, { name: 'Veículo', max: 120 }), year = b.year ? Number(b.year) : null; if (year !== null && !(Number.isInteger(year) && year >= 1900 && year <= 2100)) fail(400, 'Ano inválido');
      if (!v) { const vid = D.uuid(); D.run('INSERT INTO ops_vehicles (id, company_id, customer_id, plate, model, year, color, last_km, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)', vid, cid, customer, plate, model, year, V.str(b.color, { name: 'Cor', max: 40 }), km, t, t); v = D.get('SELECT * FROM ops_vehicles WHERE id=?', vid); }
      else D.run('UPDATE ops_vehicles SET customer_id=?, model=COALESCE(?, model), year=COALESCE(?, year), last_km=COALESCE(?, last_km), updated_at=? WHERE id=?', customer, model, year, km, t, v.id);
      number = D.get('SELECT COALESCE(max(number),0)+1 n FROM ops_orders WHERE company_id=?', cid).n;
      const unit = (D.get('SELECT id FROM units WHERE company_id=? AND archived_at IS NULL ORDER BY is_primary DESC, name LIMIT 1', cid) || {}).id || null;
      const equip = `${model || v.model || 'Veículo'} · ${plate}`.slice(0, 200);
      D.run("INSERT INTO ops_orders (id, company_id, number, customer_id, title, equipment, reported, unit_id, vehicle_id, km, status, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,'quote',?,?,?)",
        id, cid, number, customer, `Entrada · ${plate}`, equip, complaint, unit, v.id, km, ctx.user.id, t, t);
      Ops.event(ctx, id, 'created', `Entrada do veículo ${plate}${km !== null ? ` · ${km.toLocaleString('pt-BR')} km` : ''} · OS nº ${number} aberta`);
    });
    LOG(ctx, req, 'vehicle_entry', id, { placa: plate, km }); return { id, number, vehicle_id: v.id };
  });

  /* ----- vistoria: linhas confirmadas e fotos ----- */
  on('GET', '/workshop/orders/:id/inspection', (ctx, req, P) => { need(ctx, 'operations.view'); return inspection(ctx, Ops.getOrder(ctx, P.id)); });
  // Confirmar uma linha (idempotente pela referência gerada no aparelho): fica gravada mesmo que a aba feche depois.
  // As fotos são registradas junto como "pendentes"; cada uma vira "enviada" quando o arquivo chega.
  on('POST', '/workshop/orders/:id/inspection/lines', async (ctx, req, P) => {
    need(ctx, 'operations.manage'); const o = Ops.getOrder(ctx, P.id); if (['delivered', 'canceled'].includes(o.status)) fail(409, 'OS encerrada');
    const b = await readJson(req), ref = V.str(b.client_ref, { name: 'Referência', required: true, min: 8, max: 60 });
    const ex = D.get('SELECT * FROM ops_inspection_lines WHERE order_id=? AND client_ref=?', o.id, ref);
    const photos = (Array.isArray(b.photos) ? b.photos : []).slice(0, 10).map(p => ({ ref: V.str(p.client_ref, { name: 'Referência da foto', required: true, min: 8, max: 60 }), name: V.str(p.name, { name: 'Nome da foto', max: 160 }) }));
    const t = D.now(); let id = ex ? ex.id : D.uuid();
    D.tx(() => {
      if (!ex) D.run('INSERT INTO ops_inspection_lines (id, company_id, order_id, vehicle_id, client_ref, area, finding, severity, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)', id, ctx.company.id, o.id, o.vehicle_id, ref,
        V.str(b.area, { name: 'Item vistoriado', required: true, max: 80 }), V.str(b.finding, { name: 'Constatação', required: true, max: 1000 }), V.oneOf(b.severity, Object.keys(SEV), 'Gravidade', 'attention'), ctx.user.id, t);
      for (const p of photos) D.run('INSERT OR IGNORE INTO ops_inspection_photos (id, company_id, order_id, line_id, client_ref, name, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)', D.uuid(), ctx.company.id, o.id, id, p.ref, p.name, ctx.user.id, t);
      if (!ex) Ops.event(ctx, o.id, 'inspection', `Vistoria: ${b.area} · ${SEV[b.severity] || 'Atenção'}`);
    });
    if (!ex) LOG(ctx, req, 'inspection_line', o.id, { item: b.area }); return { id, already: !!ex, ...inspection(ctx, o) };
  });
  on('POST', '/workshop/orders/:id/inspection/photos/:ref', async (ctx, req, P) => {
    need(ctx, 'operations.manage'); const o = Ops.getOrder(ctx, P.id);
    const p = D.get('SELECT * FROM ops_inspection_photos WHERE order_id=? AND client_ref=? AND company_id=?', o.id, P.ref, ctx.company.id); if (!p) fail(404, 'Foto não registrada nesta vistoria');
    if (p.status === 'uploaded') return { ok: true, already: true };
    const b = await readJson(req, 4.5e6), m = IMG.exec(String(b.data || '')); if (!m) fail(400, 'Foto inválida (JPG, PNG ou WEBP)');
    const size = Buffer.byteLength(m[2], 'base64'); if (size > 3 * 1024 * 1024) fail(413, 'Foto maior que 3 MB');
    const aid = D.uuid(), t = D.now();
    D.tx(() => {
      D.run('INSERT INTO ops_attachments (id, company_id, order_id, name, mime, size, data, is_public, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)', aid, ctx.company.id, o.id, (p.name || 'vistoria.jpg').slice(0, 160), 'image/' + m[1], size, m[2], b.is_public ? 1 : 0, ctx.user.id, t);
      const r = D.run("UPDATE ops_inspection_photos SET status='uploaded', attachment_id=?, uploaded_at=? WHERE id=? AND status='pending'", aid, t, p.id); if (!r.changes) fail(409, 'Foto já enviada');
    });
    LOG(ctx, req, 'inspection_photo', o.id); return { ok: true };
  });

  /* ----- execução por item (só autorizados) ----- */
  on('POST', '/workshop/orders/:id/items/:item/execute', async (ctx, req, P) => {
    need(ctx, 'operations.manage'); const o = Ops.getOrder(ctx, P.id);
    if (!['approved', 'in_progress'].includes(o.status)) fail(409, 'A OS precisa estar aprovada para executar');
    const it = D.get('SELECT * FROM ops_items WHERE id=? AND order_id=? AND archived_at IS NULL', P.item, o.id); if (!it) fail(404, 'Item não encontrado');
    if (it.approval !== 'approved') fail(409, 'Este item não foi autorizado pelo cliente');
    const b = await readJson(req), undo = b.done === false;
    const hours = b.hours === undefined || b.hours === null || b.hours === '' ? null : Math.round(Number(String(b.hours).replace(',', '.')) * 1000); if (hours !== null && !(hours >= 0 && hours <= 1e6)) fail(400, 'Horas inválidas');
    const tech = b.technician_id || ctx.user.id; if (!D.get("SELECT 1 FROM memberships WHERE company_id=? AND user_id=? AND status='active'", ctx.company.id, tech)) fail(400, 'Técnico inválido');
    D.tx(() => {
      // conclusão direta (sem cronômetro) também marca a tarefa como concluída no pátio
      D.run('UPDATE ops_items SET executed_at=?, executed_by=?, technician_id=?, hours_m=?, work_state=?, run_since=NULL WHERE id=?', undo ? null : D.now(), undo ? null : ctx.user.id, undo ? null : tech, undo ? null : hours, undo ? (it.active_ms > 0 ? 'paused' : 'todo') : 'done', it.id);
      if (!undo && o.status === 'approved') D.run("UPDATE ops_orders SET status='in_progress', started_at=COALESCE(started_at, ?), updated_at=? WHERE id=?", D.now(), D.now(), o.id);
      Ops.event(ctx, o.id, 'item', `${undo ? 'Execução desfeita' : 'Executado'}: ${it.description}${hours ? ` · ${(hours / 1000).toLocaleString('pt-BR')} h` : ''}`);
    });
    LOG(ctx, req, undo ? 'item_unexecute' : 'item_execute', o.id, { item: it.description }); return { ok: true };
  });

  /* ----- Painel Hoje e indicador ----- */
  on('GET', '/workshop/today', ctx => {
    need(ctx, 'operations.view'); const cid = ctx.company.id, t = today();
    const row = r => ({ ...r, status_label: Ops.STATUS[r.status], approved_cents: Ops.totals(r.id, r.discount_cents).approved_cents, total_cents: Ops.totals(r.id, r.discount_cents).total_cents });
    const sel = `SELECT o.id, o.number, o.title, o.equipment, o.status, o.discount_cents, o.km, o.created_at, o.approval_sent_at, o.done_at, c.name AS customer, v.plate, v.model,
        (SELECT count(*) FROM ops_inspection_photos p WHERE p.order_id=o.id AND p.status='pending') AS pending_photos FROM ops_orders o JOIN customers c ON c.id=o.customer_id LEFT JOIN ops_vehicles v ON v.id=o.vehicle_id`;
    const yard = D.all(`${sel} WHERE o.company_id=? AND o.archived_at IS NULL AND o.status IN ('quote','awaiting','approved','rejected','in_progress','done') ORDER BY o.created_at`, cid).map(row);
    return { today: t, yard, approvals: yard.filter(o => o.status === 'awaiting'), ready: yard.filter(o => o.status === 'done'), indicator: approval(ctx, t.slice(0, 8) + '01', t, null) };
  });
  on('GET', '/workshop/indicator', (ctx, req) => {
    need(ctx, 'operations.view'); const q = qs(req), to = V.date(q.get('to'), 'Até') || today(), from = V.date(q.get('from'), 'De') || to.slice(0, 8) + '01';
    if (from > to) fail(400, 'Período inválido'); if (Date.parse(to) - Date.parse(from) > 370 * 864e5) fail(400, 'Período muito longo (máximo de um ano)');
    const unit = q.get('unit') ? (D.get('SELECT id FROM units WHERE id=? AND company_id=?', q.get('unit'), ctx.company.id) || fail(400, 'Unidade inválida')).id : null;
    return approval(ctx, from, to, unit);
  });
}

module.exports = { register, upsertVehicle, vehicleByPlate, plateOf };
