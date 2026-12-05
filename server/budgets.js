'use strict';
// Oficina · orçamento antes da OS (atualização "Do orçamento à ordem de serviço", 05/12/2026).
// 1) Receber o carro: nome do cliente, placa, km de entrada e carro; fotos da chegada por último (registradas antes do
//    envio: a que não chegou fica pendente e pode ser enviada de novo). Nada de unir cliente só pelo nome.
// 2) Montar itens e valores (rascunho), enviar para autorização (link preso à versão; WhatsApp pede o telefone) ou
//    registrar o aceite presencial/telefone com quem autorizou. Cada decisão guarda o retrato da versão.
// 3) Gerar OS só depois do aceite, uma única vez (transação + vínculo único orçamento → OS), com as linhas autorizadas,
//    cliente, veículo, placa, km e as fotos da chegada. Item aprovado depois entra como complemento na mesma OS.
// Rascunho, envio e recusa não iniciam execução nem cobrança. A entrada direta de OS continua igual.
const crypto = require('crypto');
const D = require('./db');
const { fail, readJson, ipOf, rateLimit, send, V } = require('./http');
const { can, need } = require('./access');
const audit = require('./audit');

const Ops = () => require('./operations');
const W = () => require('./workshop');
const STATUS = { draft: 'Rascunho', awaiting: 'Aguardando resposta', approved: 'Autorizado', rejected: 'Recusado', canceled: 'Cancelado' };
const VIA = { link: 'Link do cliente', presencial: 'Presencial', telefone: 'Telefone', whatsapp: 'WhatsApp', outro: 'Outro' };
const OS_EDITABLE = ['quote', 'awaiting', 'approved', 'rejected', 'in_progress'];
const TZ = -3 * 36e5;
const today = () => new Date(Date.now() + TZ).toISOString().slice(0, 10);
const sha = t => crypto.createHash('sha256').update(t).digest('hex');
const qs = req => new URL(req.url, 'http://x').searchParams;
const LOG = (ctx, req, action, id, changes) => audit.log({ companyId: ctx.company.id, userId: ctx.user.id, action, entity: 'ops_budget', entityId: id, changes, ip: ipOf(req) });
const IMG = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/;
const line = i => Math.round(i.qty_m * i.price_cents / 1000);
const brlS = c => 'R$ ' + (c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const kmOf = v => { if (v === undefined || v === null || v === '') return null; const n = Number(String(v).replace(/\D/g, '')); if (!Number.isInteger(n) || n < 0 || n > 5e6) fail(400, 'Quilometragem inválida'); return n; };

function ev(ctx, b, kind, text, data, userId) {
  D.run('INSERT INTO ops_budget_events (id, company_id, budget_id, kind, text, version, data_json, user_id, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
    D.uuid(), b.company_id, b.id, kind, String(text).slice(0, 1000), b.version, data ? JSON.stringify(data).slice(0, 20000) : null, userId === undefined ? (ctx.user ? ctx.user.id : null) : userId, D.now());
}
const getB = (ctx, id) => D.get('SELECT * FROM ops_budgets WHERE id=? AND company_id=?', id, ctx.company.id) || fail(404, 'Orçamento não encontrado');
const fresh = id => D.get('SELECT * FROM ops_budgets WHERE id=?', id);
const items = id => D.all('SELECT * FROM ops_budget_items WHERE budget_id=? AND archived_at IS NULL ORDER BY position, rowid', id);
function totals(b, its = items(b.id)) {
  const gross = its.reduce((a, i) => a + line(i), 0), ok = its.filter(i => i.approval === 'approved'), okGross = ok.reduce((a, i) => a + line(i), 0);
  const decided = its.some(i => i.approval !== 'pending');
  return { services_cents: its.filter(i => i.kind === 'service').reduce((a, i) => a + line(i), 0), products_cents: its.filter(i => i.kind === 'product').reduce((a, i) => a + line(i), 0),
    discount_cents: b.discount_cents, total_cents: Math.max(0, gross - b.discount_cents), approved_cents: decided ? Math.max(0, okGross - (okGross ? b.discount_cents : 0)) : null,
    pending: its.filter(i => i.approval === 'pending').length, approved: ok.length, declined: its.filter(i => i.approval === 'declined').length, count: its.length };
}
const snapshot = (b, its) => ({ version: b.version, items: its.map(i => ({ id: i.id, kind: i.kind, description: i.description, qty_m: i.qty_m, price_cents: i.price_cents, approval: i.approval })), totals: totals(b, its) });

function detail(ctx, b) {
  const its = items(b.id), c = D.get('SELECT id, name, phone, email, document FROM customers WHERE id=?', b.customer_id) || {};
  const o = b.order_id ? D.get('SELECT id, number, status FROM ops_orders WHERE id=?', b.order_id) : null;
  const photos = D.all('SELECT id, client_ref, stage, name, mime, size, status, created_at, uploaded_at, attachment_id FROM ops_budget_photos WHERE budget_id=? AND archived_at IS NULL ORDER BY created_at, rowid', b.id);
  const { approval_token_hash, ...rest } = b; void approval_token_hash;
  const T = totals(b, its), open = !b.order_id && ['draft', 'awaiting', 'rejected', 'approved'].includes(b.status);
  return { ...rest, status_label: STATUS[b.status], via_label: b.decided_via ? VIA[b.decided_via] : null, customer: c, items: its, photos, pending_photos: photos.filter(p => p.status === 'pending').length, totals: T,
    km_lower: b.km !== null && b.km_previous !== null && b.km < b.km_previous, has_link: !!b.approval_token_hash && b.token_version === b.version,
    order: o ? { ...o, status_label: Ops().STATUS[o.status] } : null,
    events: D.all('SELECT e.kind, e.text, e.version, e.created_at, u.name AS user FROM ops_budget_events e LEFT JOIN users u ON u.id=e.user_id WHERE e.budget_id=? ORDER BY e.created_at, e.rowid', b.id),
    can: { edit: open && can(ctx, 'operations.manage'), send: open && b.status !== 'approved' && can(ctx, 'operations.manage') && T.count > 0, decide: can(ctx, 'operations.manage') && (open || (!!b.order_id && T.pending > 0)),
      convert: !b.order_id && b.status === 'approved' && can(ctx, 'operations.manage') } };
}

// Mudou item ou valor depois de enviar/decidir: volta a rascunho numa versão nova; o link antigo deixa de valer.
function newVersion(ctx, b, why) {
  if (b.order_id) fail(409, `Este orçamento já virou a OS nº ${(D.get('SELECT number FROM ops_orders WHERE id=?', b.order_id) || {}).number}. Para mudar, faça um orçamento complementar na OS.`);
  if (b.status === 'draft') return b;
  if (b.status === 'canceled') fail(409, 'Orçamento cancelado');
  D.run(`UPDATE ops_budgets SET status='draft', version=version+1, approval_token_hash=NULL, token_version=NULL, decided_at=NULL, decided_name=NULL, decided_via=NULL, decided_version=NULL,
    approved_total_cents=NULL, reject_reason=NULL, updated_at=? WHERE id=?`, D.now(), b.id);
  D.run("UPDATE ops_budget_items SET approval='pending', decided_at=NULL WHERE budget_id=?", b.id);
  const nb = fresh(b.id); ev(ctx, nb, 'version', `Versão ${nb.version}: ${why}. O link anterior deixou de valer.`); return nb;
}

// Gera a OS (dentro de transação). Repetir devolve a mesma OS.
function convert(ctx, b0) {
  const b = fresh(b0.id);
  if (b.order_id) { const o = D.get('SELECT id, number FROM ops_orders WHERE id=?', b.order_id); return { order_id: o.id, number: o.number, already: true }; }
  if (b.status !== 'approved') fail(409, 'Gere a OS depois da autorização do cliente');
  const its = items(b.id), ok = its.filter(i => i.approval === 'approved'); if (!ok.length) fail(409, 'Nenhum item autorizado');
  const cid = b.company_id, id = D.uuid(), t = D.now(), okGross = ok.reduce((a, i) => a + line(i), 0);
  const number = D.get('SELECT COALESCE(max(number),0)+1 n FROM ops_orders WHERE company_id=?', cid).n;
  const title = (String(b.reported || '').split('\n')[0].slice(0, 80).trim()) || `Orçamento nº ${b.number}${b.plate ? ' · ' + b.plate : ''}`;
  D.run(`INSERT INTO ops_orders (id, company_id, unit_id, number, customer_id, title, equipment, reported, assigned_to, due_date, discount_cents, vehicle_id, km, status, approved_at, approved_name, approved_via, approved_total_cents, budget_id, created_by, created_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?, 'approved', ?,?,?,?,?,?,?,?)`, id, cid, b.unit_id, number, b.customer_id, title.slice(0, 160), [b.car, b.plate].filter(Boolean).join(' · ').slice(0, 200) || null, b.reported,
    ctx.user ? ctx.user.id : null, b.due_date, Math.min(b.discount_cents, okGross), b.vehicle_id, b.km, b.decided_at || t, b.decided_name, b.decided_via === 'link' ? 'link' : 'internal', b.approved_total_cents, b.id, ctx.user ? ctx.user.id : null, t, t);
  ok.forEach((i, n) => { const oi = D.uuid();
    D.run("INSERT INTO ops_items (id, company_id, order_id, kind, product_id, service_id, description, qty_m, price_cents, cost_cents, position, approval, decided_at) VALUES (?,?,?,?,?,?,?,?,?,?,?, 'approved', ?)", oi, cid, id, i.kind, i.product_id, i.service_id, i.description, i.qty_m, i.price_cents, i.cost_cents, n, i.decided_at || t);
    D.run('UPDATE ops_budget_items SET order_item_id=? WHERE id=?', oi, i.id); });
  // fotos da chegada já enviadas viram anexos da OS (estágio "entrada"); as pendentes entram quando chegarem
  for (const p of D.all("SELECT * FROM ops_budget_photos WHERE budget_id=? AND status='uploaded' AND archived_at IS NULL AND attachment_id IS NULL", b.id)) copyPhoto(ctx, b.id, id, p);
  const r = D.run('UPDATE ops_budgets SET order_id=?, converted_at=?, converted_by=?, updated_at=? WHERE id=? AND order_id IS NULL', id, t, ctx.user ? ctx.user.id : null, t, b.id);
  if (!r.changes) fail(409, 'O orçamento acabou de ser convertido por outra pessoa. Atualize a tela.');
  const ctxC = { company: { id: cid }, user: ctx.user };
  Ops().event(ctxC, id, 'created', `OS nº ${number} gerada do orçamento nº ${b.number} (versão ${b.decided_version || b.version})${b.plate ? ` · veículo ${b.plate}` : ''}${b.km !== null ? ` · ${b.km.toLocaleString('pt-BR')} km na entrada` : ''}`);
  Ops().event(ctxC, id, 'status', `Autorizado por ${b.decided_name || '—'} (${VIA[b.decided_via] || '—'}) · ${ok.length} item(ns), ${brlS(b.approved_total_cents || 0)}${its.length > ok.length ? ` · ${its.length - ok.length} não autorizado(s) ficam no orçamento` : ''}`);
  ev(ctx, fresh(b.id), 'converted', `OS nº ${number} gerada com ${ok.length} item(ns) autorizado(s)`, { order_id: id, number });
  return { order_id: id, number, already: false };
}
function copyPhoto(ctx, budgetId, orderId, p) {
  const aid = D.uuid();
  D.run("INSERT INTO ops_attachments (id, company_id, order_id, name, mime, size, data, is_public, stage, created_by, created_at) VALUES (?,?,?,?,?,?,?,0,'entry',?,?)",
    aid, p.company_id, orderId, `Chegada · ${p.name || 'foto'}`.slice(0, 160), p.mime, p.size, p.data, p.created_by, p.uploaded_at || D.now());
  D.run('UPDATE ops_budget_photos SET attachment_id=? WHERE id=?', aid, p.id);
}

// Aprovação (link ou equipe). approve = itens autorizados; keep = itens que continuam pendentes; o resto é recusado.
function decide(ctx, b, approve, keep, who, via, ip) {
  const its = items(b.id), ids = its.map(i => i.id), t = D.now();
  const okIds = [...new Set(approve || [])], keepIds = [...new Set(keep || [])];
  if ([...okIds, ...keepIds].some(x => !ids.includes(x))) fail(400, 'Item que não pertence a este orçamento');
  if (b.order_id) {
    // depois da OS: só os pendentes podem ser decididos; os autorizados entram como complemento na mesma OS
    const pend = its.filter(i => i.approval === 'pending').map(i => i.id);
    if (okIds.some(x => !pend.includes(x))) fail(409, 'Só itens ainda pendentes podem ser autorizados depois da OS');
    if (!okIds.length) fail(400, 'Marque o item autorizado');
    const o = D.get('SELECT * FROM ops_orders WHERE id=?', b.order_id);
    if (!OS_EDITABLE.includes(o.status)) fail(409, `A OS nº ${o.number} já está "${Ops().STATUS[o.status]}": faça um orçamento complementar na própria OS`);
    const pos = D.get('SELECT COALESCE(max(position),0) p FROM ops_items WHERE order_id=?', o.id).p; let added = 0;
    for (const i of its.filter(x => okIds.includes(x.id))) { const oi = D.uuid();
      D.run("INSERT INTO ops_items (id, company_id, order_id, kind, product_id, service_id, description, qty_m, price_cents, cost_cents, position, approval, decided_at) VALUES (?,?,?,?,?,?,?,?,?,?,?, 'approved', ?)", oi, b.company_id, o.id, i.kind, i.product_id, i.service_id, i.description, i.qty_m, i.price_cents, i.cost_cents, pos + (++added), t);
      D.run("UPDATE ops_budget_items SET approval='approved', decided_at=?, order_item_id=? WHERE id=?", t, oi, i.id); }
    const extra = its.filter(x => okIds.includes(x.id)).reduce((a, i) => a + line(i), 0);
    D.run('UPDATE ops_orders SET approved_total_cents=COALESCE(approved_total_cents,0)+?, updated_at=? WHERE id=?', extra, t, o.id);
    D.run('UPDATE ops_budgets SET approved_total_cents=COALESCE(approved_total_cents,0)+?, updated_at=? WHERE id=?', extra, t, b.id);
    Ops().event({ company: { id: b.company_id }, user: ctx.user }, o.id, 'status', `Complemento autorizado do orçamento nº ${b.number} (${who}, ${VIA[via]}): ${added} item(ns), ${brlS(extra)}`);
    const nb = fresh(b.id); ev(ctx, nb, 'complement', `Complemento autorizado por ${who} (${VIA[via]}): ${added} item(ns), ${brlS(extra)} · entrou na OS nº ${o.number}`, snapshot(nb, items(b.id)));
    return { complement: added, order_id: o.id };
  }
  if (!['draft', 'awaiting', 'rejected'].includes(b.status)) fail(409, b.status === 'approved' ? 'Este orçamento já foi autorizado' : 'Este orçamento não pode receber autorização');
  if (!its.length) fail(400, 'Inclua os itens do orçamento');
  if (!okIds.length) fail(400, 'Marque ao menos um item autorizado (ou registre a recusa)');
  for (const i of its) D.run('UPDATE ops_budget_items SET approval=?, decided_at=? WHERE id=?', okIds.includes(i.id) ? 'approved' : keepIds.includes(i.id) ? 'pending' : 'declined', okIds.includes(i.id) || !keepIds.includes(i.id) ? t : null, i.id);
  const tt = totals(b, items(b.id));
  D.run("UPDATE ops_budgets SET status='approved', decided_at=?, decided_name=?, decided_via=?, decided_version=version, approved_total_cents=?, reject_reason=NULL, updated_at=? WHERE id=?", t, who, via, tt.approved_cents, t, b.id);
  const nb = fresh(b.id);
  ev(ctx, nb, 'decision', `Autorizado por ${who} (${VIA[via]}${ip ? `, IP ${ip}` : ''}) · versão ${nb.version} · ${tt.approved} item(ns) autorizado(s)${tt.declined ? `, ${tt.declined} recusado(s)` : ''}${tt.pending ? `, ${tt.pending} pendente(s)` : ''} · ${brlS(tt.approved_cents)}`, snapshot(nb, items(b.id)));
  return { approved: tt.approved, declined: tt.declined, pending: tt.pending, approved_cents: tt.approved_cents };
}

/* ---------- lista ---------- */
function list(ctx, { status, q, page }) {
  const cid = ctx.company.id, w = ['b.company_id=?', 'b.archived_at IS NULL'], a = [cid];
  if (status === 'open') w.push("b.order_id IS NULL AND b.status IN ('draft','awaiting','approved')");
  else if (status === 'converted') w.push('b.order_id IS NOT NULL');
  else if (STATUS[status]) { w.push('b.status=?'); a.push(status); if (status === 'approved') w.push('b.order_id IS NULL'); }
  if (q) { const l = `%${q}%`; w.push("(CAST(b.number AS TEXT)=? OR b.plate LIKE ? OR b.car LIKE ? OR c.name LIKE ? OR c.phone LIKE ?)"); a.push(q, `%${q.toUpperCase().replace(/[^A-Z0-9]/g, '')}%`, l, l, l); }
  const where = w.join(' AND '), size = 30, total = D.get(`SELECT count(*) n FROM ops_budgets b JOIN customers c ON c.id=b.customer_id WHERE ${where}`, ...a).n;
  const rows = D.all(`SELECT b.id, b.number, b.status, b.plate, b.car, b.km, b.created_at, b.updated_at, b.order_id, b.approved_total_cents, b.discount_cents, c.name AS customer,
      (SELECT number FROM ops_orders o WHERE o.id=b.order_id) AS order_number,
      (SELECT COALESCE(sum(i.qty_m * i.price_cents / 1000),0) FROM ops_budget_items i WHERE i.budget_id=b.id AND i.archived_at IS NULL) AS gross,
      (SELECT count(*) FROM ops_budget_photos p WHERE p.budget_id=b.id AND p.archived_at IS NULL AND p.status='uploaded') AS photos,
      (SELECT count(*) FROM ops_budget_photos p WHERE p.budget_id=b.id AND p.archived_at IS NULL AND p.status='pending') AS pending_photos
    FROM ops_budgets b JOIN customers c ON c.id=b.customer_id WHERE ${where} ORDER BY b.updated_at DESC LIMIT ? OFFSET ?`, ...a, size, (page - 1) * size)
    .map(r => ({ ...r, status_label: r.order_id ? `OS nº ${r.order_number}` : STATUS[r.status], total_cents: Math.max(0, Math.round(r.gross) - r.discount_cents) }));
  return { rows, total, page, pages: Math.max(1, Math.ceil(total / size)) };
}

function register(on) {
  on('GET', '/workshop/budgets', (ctx, req) => {
    need(ctx, 'operations.view'); const q = qs(req);
    return list(ctx, { status: q.get('status') || 'open', q: (q.get('q') || '').trim().slice(0, 60), page: Math.max(1, parseInt(q.get('page'), 10) || 1) });
  });
  on('GET', '/workshop/budgets/:id', (ctx, req, P) => { need(ctx, 'operations.view'); return detail(ctx, getB(ctx, P.id)); });

  // 1) Receber o carro: nome, placa, km e carro. A mesma referência do aparelho não cria dois orçamentos.
  on('POST', '/workshop/budgets', async (ctx, req) => {
    need(ctx, 'operations.manage');
    const b = await readJson(req), cid = ctx.company.id, ref = b.client_ref ? V.str(b.client_ref, { name: 'Referência', min: 8, max: 60 }) : null;
    if (ref) { const ex = D.get('SELECT id, number FROM ops_budgets WHERE company_id=? AND client_ref=?', cid, ref); if (ex) return { id: ex.id, number: ex.number, already: true }; }
    const plate = W().plateOf(b.plate), km = kmOf(b.km), car = V.str(b.car, { name: 'Carro', max: 120 });
    const veh = W().vehicleByPlate(cid, plate);
    let customer = null, newName = null;
    if (b.customer_id) customer = (D.get('SELECT id FROM customers WHERE id=? AND company_id=?', b.customer_id, cid) || fail(400, 'Cliente inválido')).id;
    else if (veh && b.use_vehicle_owner) customer = veh.customer_id;
    else newName = V.str(b.customer_name, { name: 'Nome do cliente', required: true, min: 2, max: 120 });
    const prev = veh && veh.last_km !== null ? veh.last_km : null, t = D.now(), id = D.uuid(); let number, vid;
    D.tx(() => {
      if (newName) { customer = D.uuid(); D.run('INSERT INTO customers (id, company_id, name, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?)', customer, cid, newName, ctx.user.id, t, t); }
      if (veh) { vid = veh.id; D.run('UPDATE ops_vehicles SET customer_id=?, model=COALESCE(model, ?), last_km=CASE WHEN ? IS NOT NULL AND (last_km IS NULL OR ? > last_km) THEN ? ELSE last_km END, updated_at=? WHERE id=?', customer, car, km, km, km, t, veh.id); }
      else { vid = D.uuid(); D.run('INSERT INTO ops_vehicles (id, company_id, customer_id, plate, model, last_km, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)', vid, cid, customer, plate, car, km, t, t); }
      number = D.get('SELECT COALESCE(max(number),0)+1 n FROM ops_budgets WHERE company_id=?', cid).n;
      D.run(`INSERT INTO ops_budgets (id, company_id, unit_id, number, client_ref, customer_id, vehicle_id, plate, car, km, km_previous, status, created_by, created_at, updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?, 'draft', ?,?,?)`, id, cid, b.unit_id || null, number, ref, customer, vid, plate, car, km, prev, ctx.user.id, t, t);
      ev(ctx, fresh(id), 'created', `Orçamento nº ${number} aberto · ${plate}${car ? ' · ' + car : ''}${km !== null ? ` · ${km.toLocaleString('pt-BR')} km` : ''}${km !== null && prev !== null && km < prev ? ` (menor que a última leitura, ${prev.toLocaleString('pt-BR')} km: conferir)` : ''}${newName ? ' · cliente novo' : ''}`);
    });
    LOG(ctx, req, 'create', id, { numero: [null, number], placa: [null, plate], km: [null, km] });
    return { id, number, km_lower: km !== null && prev !== null && km < prev, km_previous: prev };
  });

  on('PUT', '/workshop/budgets/:id', async (ctx, req, P) => {
    need(ctx, 'operations.manage'); let bb = getB(ctx, P.id); const b = await readJson(req);
    if (bb.order_id) fail(409, 'Este orçamento já virou OS');
    const f = {};
    if ('car' in b) f.car = V.str(b.car, { name: 'Carro', max: 120 });
    if ('km' in b) f.km = kmOf(b.km);
    if ('reported' in b) f.reported = V.str(b.reported, { name: 'Queixa do cliente', max: 4000 });
    if ('due_date' in b) f.due_date = V.date(b.due_date, 'Prazo');
    if ('valid_until' in b) f.valid_until = V.date(b.valid_until, 'Validade');
    if ('discount_cents' in b) { const n = Number(b.discount_cents || 0); if (!Number.isInteger(n) || n < 0 || n > 1e10) fail(400, 'Desconto inválido'); f.discount_cents = n; }
    const k = Object.keys(f); if (!k.length) return { ok: true };
    D.tx(() => { if (('discount_cents' in f && f.discount_cents !== bb.discount_cents) || 'due_date' in f && f.due_date !== bb.due_date) bb = newVersion(ctx, bb, 'valores ou prazo alterados');
      D.run(`UPDATE ops_budgets SET ${k.map(x => x + '=?').join(',')}, updated_at=? WHERE id=?`, ...k.map(x => f[x]), D.now(), bb.id); });
    LOG(ctx, req, 'update', bb.id, audit.diff(bb, f)); return detail(ctx, fresh(bb.id));
  });

  /* ----- itens ----- */
  on('POST', '/workshop/budgets/:id/items', async (ctx, req, P) => {
    need(ctx, 'operations.manage'); const bb = getB(ctx, P.id), it = Ops().readItem(ctx, await readJson(req));
    if (D.get('SELECT count(*) n FROM ops_budget_items WHERE budget_id=? AND archived_at IS NULL', bb.id).n >= 200) fail(400, 'No máximo 200 itens');
    D.tx(() => { const b2 = newVersion(ctx, bb, 'item incluído'); const pos = D.get('SELECT COALESCE(max(position),0)+1 p FROM ops_budget_items WHERE budget_id=?', b2.id).p;
      D.run('INSERT INTO ops_budget_items (id, company_id, budget_id, kind, product_id, service_id, description, qty_m, price_cents, cost_cents, position) VALUES (?,?,?,?,?,?,?,?,?,?,?)', D.uuid(), ctx.company.id, b2.id, it.kind, it.product_id, it.service_id, it.description, it.qty_m, it.price_cents, it.cost_cents, pos);
      D.run('UPDATE ops_budgets SET updated_at=? WHERE id=?', D.now(), b2.id); });
    LOG(ctx, req, 'item_add', bb.id, { item: [null, it.description], valor: [null, line(it)] }); return detail(ctx, fresh(bb.id));
  });
  on('PUT', '/workshop/budgets/:id/items/:item', async (ctx, req, P) => {
    need(ctx, 'operations.manage'); const bb = getB(ctx, P.id), b = await readJson(req);
    const i = D.get('SELECT * FROM ops_budget_items WHERE id=? AND budget_id=? AND archived_at IS NULL', P.item, bb.id) || fail(404, 'Item não encontrado');
    const qty = b.qty_m === undefined ? i.qty_m : Number(b.qty_m), price = b.price_cents === undefined ? i.price_cents : Number(b.price_cents);
    if (!Number.isInteger(qty) || qty <= 0 || qty > 1e12) fail(400, 'Quantidade inválida'); if (!Number.isInteger(price) || price < 0 || price > 1e10) fail(400, 'Preço inválido');
    const desc = b.description === undefined ? i.description : V.str(b.description, { name: 'Descrição', required: true, max: 200 });
    if (qty === i.qty_m && price === i.price_cents && desc === i.description) return detail(ctx, bb);
    D.tx(() => { newVersion(ctx, bb, 'item alterado'); D.run('UPDATE ops_budget_items SET qty_m=?, price_cents=?, description=? WHERE id=?', qty, price, desc, i.id); D.run('UPDATE ops_budgets SET updated_at=? WHERE id=?', D.now(), bb.id); });
    LOG(ctx, req, 'item_update', bb.id, { item: [i.description, desc], valor: [line(i), Math.round(qty * price / 1000)] }); return detail(ctx, fresh(bb.id));
  });
  on('POST', '/workshop/budgets/:id/items/:item/archive', (ctx, req, P) => {
    need(ctx, 'operations.manage'); const bb = getB(ctx, P.id);
    const i = D.get('SELECT * FROM ops_budget_items WHERE id=? AND budget_id=? AND archived_at IS NULL', P.item, bb.id) || fail(404, 'Item não encontrado');
    D.tx(() => { newVersion(ctx, bb, 'item retirado'); D.run('UPDATE ops_budget_items SET archived_at=? WHERE id=?', D.now(), i.id); D.run('UPDATE ops_budgets SET updated_at=? WHERE id=?', D.now(), bb.id); });
    LOG(ctx, req, 'item_remove', bb.id, { item: [i.description, null] }); return detail(ctx, fresh(bb.id));
  });

  /* ----- fotos da chegada ----- */
  on('POST', '/workshop/budgets/:id/photos', async (ctx, req, P) => {
    need(ctx, 'operations.manage'); const bb = getB(ctx, P.id), b = await readJson(req);
    const list_ = Array.isArray(b.photos) ? b.photos.slice(0, 30) : [];
    if (D.get('SELECT count(*) n FROM ops_budget_photos WHERE budget_id=? AND archived_at IS NULL', bb.id).n + list_.length > 40) fail(400, 'No máximo 40 fotos por orçamento');
    const t = D.now(); let n = 0;
    for (const p of list_) { const ref = V.str(p.client_ref, { name: 'Referência da foto', required: true, min: 8, max: 60 });
      const r = D.run("INSERT OR IGNORE INTO ops_budget_photos (id, company_id, budget_id, client_ref, name, status, created_by, created_at) VALUES (?,?,?,?,?, 'pending', ?, ?)", D.uuid(), ctx.company.id, bb.id, ref, V.str(p.name, { name: 'Nome', max: 160 }), ctx.user.id, t); n += r.changes; }
    return { ok: true, registered: n };
  });
  // Envia (ou reenvia) uma foto. Repetir a mesma foto não duplica; com a OS já gerada, a foto vai para ela também.
  on('POST', '/workshop/budgets/:id/photos/:ref', async (ctx, req, P) => {
    need(ctx, 'operations.manage'); const bb = getB(ctx, P.id), b = await readJson(req, 5e6), ref = String(P.ref || '');
    if (ref.length < 8 || ref.length > 60) fail(400, 'Referência da foto inválida');
    const m = IMG.exec(String(b.data || '')); if (!m) fail(400, 'Foto inválida (JPG, PNG ou WEBP)');
    const size = Buffer.byteLength(m[2], 'base64'); if (size > 3 * 1024 * 1024) fail(413, 'Foto maior que 3 MB');
    let p = D.get('SELECT * FROM ops_budget_photos WHERE budget_id=? AND client_ref=?', bb.id, ref);
    if (p && p.status === 'uploaded') return { ok: true, already: true, id: p.id };
    const t = D.now();
    D.tx(() => {
      if (!p) { D.run("INSERT INTO ops_budget_photos (id, company_id, budget_id, client_ref, name, status, created_by, created_at) VALUES (?,?,?,?,?, 'pending', ?, ?)", D.uuid(), ctx.company.id, bb.id, ref, V.str(b.name, { name: 'Nome', max: 160 }) || 'foto', ctx.user.id, t); p = D.get('SELECT * FROM ops_budget_photos WHERE budget_id=? AND client_ref=?', bb.id, ref); }
      D.run("UPDATE ops_budget_photos SET mime=?, size=?, data=?, status='uploaded', uploaded_at=? WHERE id=?", `image/${m[1]}`, size, m[2], t, p.id);
      const cur = fresh(bb.id); if (cur.order_id) copyPhoto(ctx, bb.id, cur.order_id, D.get('SELECT * FROM ops_budget_photos WHERE id=?', p.id));
    });
    return { ok: true, id: p.id };
  });
  on('GET', '/workshop/budgets/:id/photos/:pid', (ctx, req, P) => {
    need(ctx, 'operations.view'); const bb = getB(ctx, P.id);
    return D.get("SELECT id, name, mime, data FROM ops_budget_photos WHERE id=? AND budget_id=? AND status='uploaded' AND archived_at IS NULL", P.pid, bb.id) || fail(404, 'Foto não encontrada');
  });
  on('POST', '/workshop/budgets/:id/photos/:pid/archive', (ctx, req, P) => {
    need(ctx, 'operations.manage'); const bb = getB(ctx, P.id); if (bb.order_id) fail(409, 'Com a OS gerada, retire a foto pela OS');
    const r = D.run('UPDATE ops_budget_photos SET archived_at=? WHERE id=? AND budget_id=? AND archived_at IS NULL', D.now(), P.pid, bb.id); if (!r.changes) fail(404, 'Foto não encontrada');
    LOG(ctx, req, 'photo_remove', bb.id); return { ok: true };
  });

  /* ----- autorização ----- */
  on('POST', '/workshop/budgets/:id/send', async (ctx, req, P) => {
    need(ctx, 'operations.manage'); const bb = getB(ctx, P.id), b = await readJson(req);
    if (bb.order_id) fail(409, 'Este orçamento já virou OS'); if (!['draft', 'awaiting', 'rejected'].includes(bb.status)) fail(409, 'Este orçamento já foi decidido');
    const its = items(bb.id); if (!its.length) fail(400, 'Inclua os itens antes de enviar'); if (its.some(i => !i.price_cents)) fail(400, 'Defina o valor de todos os itens antes de enviar');
    const channel = V.oneOf(b.channel || 'link', ['link', 'whatsapp'], 'Canal');
    const c = D.get('SELECT id, name, phone FROM customers WHERE id=?', bb.customer_id);
    let phone = String(c.phone || '').replace(/\D/g, '');
    if (channel === 'whatsapp' && b.phone) { phone = String(b.phone).replace(/\D/g, ''); if (phone.length < 10 || phone.length > 13) fail(400, 'WhatsApp inválido (DDD + número)'); D.run('UPDATE customers SET phone=?, updated_at=? WHERE id=?', String(b.phone).trim().slice(0, 30), D.now(), c.id); }
    if (channel === 'whatsapp' && phone.length < 10) fail(400, 'Informe o WhatsApp do cliente para enviar por lá');
    const token = crypto.randomBytes(24).toString('base64url'), t = D.now();
    D.tx(() => {
      D.run("UPDATE ops_budgets SET status='awaiting', approval_token_hash=?, token_version=version, sent_at=?, sent_channel=?, reject_reason=NULL, updated_at=? WHERE id=?", sha(token), t, channel, t, bb.id);
      D.run("UPDATE ops_budget_items SET approval='pending', decided_at=NULL WHERE budget_id=?", bb.id);
      ev(ctx, fresh(bb.id), 'sent', `Versão ${bb.version} enviada para autorização (${channel === 'whatsapp' ? 'WhatsApp' : 'link'}) · ${brlS(totals(bb, its).total_cents)}. Gerar o link não é aprovação.`, snapshot(bb, its));
    });
    LOG(ctx, req, 'send', bb.id, { canal: [null, channel], versao: [null, bb.version] });
    const link = `${(process.env.PUBLIC_URL || '').replace(/\/$/, '')}/orc/${token}`;
    const wa = phone.length >= 10 ? `https://wa.me/${phone.length <= 11 ? '55' + phone : phone}?text=${encodeURIComponent(`Olá, ${c.name}! Segue o orçamento nº ${bb.number}${bb.plate ? ` do veículo ${bb.plate}` : ''} para sua autorização: ${link}`)}` : null;
    return { link, whatsapp: wa };
  });
  // Aceite presencial/telefone (quem autorizou e como) e, se pedido, gera a OS na mesma ação
  on('POST', '/workshop/budgets/:id/decide', async (ctx, req, P) => {
    need(ctx, 'operations.manage'); const bb = getB(ctx, P.id), b = await readJson(req);
    const who = V.str(b.who, { name: 'Quem autorizou', required: true, min: 2, max: 120 }), via = V.oneOf(b.via || 'presencial', ['presencial', 'telefone', 'whatsapp', 'outro'], 'Como autorizou');
    let r, conv = null;
    D.tx(() => { r = decide(ctx, bb, b.approve, b.keep, who, via, null); if (b.generate && !bb.order_id) conv = convert(ctx, fresh(bb.id)); });
    LOG(ctx, req, 'decide', bb.id, { quem: [null, who], como: [null, via], ...(conv ? { os: [null, conv.number] } : {}) });
    return { ...r, order: conv, budget: detail(ctx, fresh(bb.id)) };
  });
  on('POST', '/workshop/budgets/:id/reject', async (ctx, req, P) => {
    need(ctx, 'operations.manage'); const bb = getB(ctx, P.id), b = await readJson(req);
    if (bb.order_id) fail(409, 'Este orçamento já virou OS'); if (!['draft', 'awaiting'].includes(bb.status)) fail(409, 'Este orçamento não está aguardando resposta');
    const who = V.str(b.who, { name: 'Quem recusou', required: true, min: 2, max: 120 }), via = V.oneOf(b.via || 'presencial', ['presencial', 'telefone', 'whatsapp', 'outro'], 'Como'), reason = V.str(b.reason, { name: 'Motivo', max: 500 });
    D.tx(() => { const t = D.now(); D.run("UPDATE ops_budget_items SET approval='declined', decided_at=? WHERE budget_id=? AND archived_at IS NULL", t, bb.id);
      D.run("UPDATE ops_budgets SET status='rejected', decided_at=?, decided_name=?, decided_via=?, decided_version=version, approved_total_cents=0, reject_reason=?, approval_token_hash=NULL, updated_at=? WHERE id=?", t, who, via, reason, t, bb.id);
      const nb = fresh(bb.id); ev(ctx, nb, 'rejected', `Recusado por ${who} (${VIA[via]})${reason ? ': ' + reason : ''}`, snapshot(nb, items(bb.id))); });
    LOG(ctx, req, 'reject', bb.id, { motivo: [null, reason] }); return detail(ctx, fresh(bb.id));
  });
  on('POST', '/workshop/budgets/:id/convert', (ctx, req, P) => {
    need(ctx, 'operations.manage'); const bb = getB(ctx, P.id); let r;
    D.tx(() => { r = convert(ctx, bb); });
    if (!r.already) LOG(ctx, req, 'convert', bb.id, { os: [null, r.number] });
    return r;
  });
  on('POST', '/workshop/budgets/:id/cancel', async (ctx, req, P) => {
    need(ctx, 'operations.manage'); const bb = getB(ctx, P.id), b = await readJson(req);
    if (bb.order_id) fail(409, 'Este orçamento já virou OS: cancele pela OS'); if (bb.status === 'canceled') return detail(ctx, bb);
    const reason = V.str(b.reason, { name: 'Motivo', required: true, max: 300 });
    D.tx(() => { D.run("UPDATE ops_budgets SET status='canceled', cancel_reason=?, approval_token_hash=NULL, updated_at=? WHERE id=?", reason, D.now(), bb.id); ev(ctx, fresh(bb.id), 'canceled', `Cancelado: ${reason}`); });
    LOG(ctx, req, 'cancel', bb.id, { motivo: [null, reason] }); return detail(ctx, fresh(bb.id));
  });
}

/* ---------- link público (sem login): mesma página do orçamento da OS ---------- */
function byToken(token) {
  if (!/^[A-Za-z0-9_-]{20,60}$/.test(token || '')) fail(404, 'Link inválido ou expirado');
  const b = D.get('SELECT b.*, c.name AS company FROM ops_budgets b JOIN companies c ON c.id=b.company_id WHERE b.approval_token_hash=? AND c.archived_at IS NULL', sha(token));
  if (!b || b.token_version !== b.version) fail(404, 'Link inválido ou de uma versão antiga. Peça um novo link à oficina.');
  if (!require('./access').companyModules(b.company_id).active.has('operations')) fail(404, 'Link indisponível');
  return b;
}
function pubView(b) {
  const br = D.get('SELECT b.display_name, b.logo_data, t.tokens_light FROM company_branding b LEFT JOIN themes t ON t.id=b.theme_id WHERE b.company_id=?', b.company_id) || {};
  let primary = null; try { primary = JSON.parse(br.tokens_light || '{}').primary || null; } catch (_) {}
  const its = items(b.id), T = totals(b, its), c = D.get('SELECT name FROM customers WHERE id=?', b.customer_id) || {};
  return { kind: 'budget', footer: require('./whitelabel').footer(b.company_id), company: br.display_name || b.company, logo: br.logo_data || null, primary, number: b.number, title: `Orçamento nº ${b.number}`,
    equipment: [b.car, b.plate].filter(Boolean).join(' · ') || null, reported: b.reported, diagnosis: null, customer: c.name, status: b.status, due_date: b.due_date, quote_valid_until: b.valid_until,
    expired: !!(b.valid_until && b.valid_until < today()), items: its.map(i => ({ id: i.id, kind: i.kind, description: i.description, qty_m: i.qty_m, price_cents: i.price_cents, approval: i.approval })),
    approved_cents: T.approved_cents, photos: [], services_cents: T.services_cents, products_cents: T.products_cents, discount_cents: T.discount_cents, total_cents: T.total_cents };
}
async function publicApi(req, res, p) {
  const ip = ipOf(req);
  try {
    const m = p.match(/^\/api\/public\/orc\/([A-Za-z0-9_-]{20,60})(\/approve|\/reject)?$/); if (!m) fail(404, 'Não encontrado');
    rateLimit('puborc:' + ip, 120, 15 * 6e4);
    const b = byToken(m[1]);
    if (req.method === 'GET' && !m[2]) return send(res, 200, pubView(b));
    if (req.method !== 'POST' || !m[2]) fail(405, 'Método não permitido');
    rateLimit('puborc-act:' + ip, 20, 15 * 6e4);
    if (b.status !== 'awaiting') fail(409, 'Este orçamento não está mais aguardando resposta');
    if (b.valid_until && b.valid_until < today()) fail(409, 'Este orçamento venceu. Peça um novo à oficina.');
    const body = await readJson(req), ctx = { company: { id: b.company_id }, user: null };
    const name = V.str(body.name, { name: 'Seu nome', required: true, min: 2, max: 120 });
    if (m[2] === '/approve') {
      if (!body.accept) fail(400, 'Confirme que leu e autoriza o orçamento');
      D.tx(() => decide(ctx, b, Array.isArray(body.items) ? body.items : items(b.id).map(i => i.id), [], name, 'link', ip));
      audit.log({ companyId: b.company_id, userId: null, action: 'approve_link', entity: 'ops_budget', entityId: b.id, changes: { autorizado_por: [null, name], versao: [null, b.version] }, ip });
    } else {
      const reason = V.str(body.reason, { name: 'Motivo', max: 500 });
      D.tx(() => { const t = D.now(); D.run("UPDATE ops_budget_items SET approval='declined', decided_at=? WHERE budget_id=? AND archived_at IS NULL", t, b.id);
        D.run("UPDATE ops_budgets SET status='rejected', decided_at=?, decided_name=?, decided_via='link', decided_version=version, approved_total_cents=0, reject_reason=?, updated_at=? WHERE id=?", t, name, reason, t, b.id);
        const nb = fresh(b.id); ev(ctx, nb, 'rejected', `Cliente recusou pelo link (${name}, IP ${ip})${reason ? ': ' + reason : ''}`, snapshot(nb, items(b.id)), null); });
      audit.log({ companyId: b.company_id, userId: null, action: 'reject_link', entity: 'ops_budget', entityId: b.id, changes: { motivo: [null, reason] }, ip });
    }
    return send(res, 200, pubView(D.get('SELECT b.*, c.name AS company FROM ops_budgets b JOIN companies c ON c.id=b.company_id WHERE b.id=?', b.id)));
  } catch (e) {
    if (e && e.status) return send(res, e.status, { erro: e.message });
    console.error(e); return send(res, 500, { erro: 'Erro inesperado' });
  }
}

module.exports = { register, publicApi, STATUS };
