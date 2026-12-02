'use strict';
// BOUT Restaurant: cardápio (categorias, itens, adicionais), mesas, comandas de mesa, balcão e delivery próprio,
// itens enviados à cozinha (novo → preparando → pronto → servido), taxa de serviço, desconto, pagamentos divididos com
// troco e fechamento com recebimento no BOUT Finance (uma vez só). Comprovante não fiscal (sem NFC-e).
const D = require('./db');
const { fail, readJson, ipOf, V } = require('./http');
const { can, need } = require('./access');
const audit = require('./audit');

const TZ = -3 * 36e5;
const today = () => new Date(Date.now() + TZ).toISOString().slice(0, 10);
const LOG = (ctx, req, action, entity, id, changes) => audit.log({ companyId: ctx.company.id, userId: ctx.user.id, action, entity, entityId: id, changes, ip: ipOf(req) });
const qs = req => new URL(req.url, 'http://x').searchParams;
const int = (v, name, { min = 0, max = 1e12, def = null } = {}) => { if (v === undefined || v === null || v === '') return def; const n = Number(v); if (!Number.isInteger(n) || n < min || n > max) fail(400, `${name} inválido`); return n; };

const KIND = { table: 'Mesa', counter: 'Balcão', delivery: 'Delivery' };
const KSTATUS = { new: 'Novo', preparing: 'Preparando', ready: 'Pronto', served: 'Servido', canceled: 'Cancelado' };
const KNEXT = { new: ['preparing', 'ready'], preparing: ['ready'], ready: ['served'], served: [], canceled: [] };
const DSTATUS = { received: 'Recebido', preparing: 'Em preparo', out: 'Saiu para entrega', delivered: 'Entregue' };
const METHODS = { cash: 'Dinheiro', pix: 'Pix', credit: 'Crédito', debit: 'Débito', voucher: 'Vale-refeição', other: 'Outro' };

function settings(cid) {
  let s = D.get('SELECT * FROM rst_settings WHERE company_id=?', cid);
  if (!s) { D.run('INSERT OR IGNORE INTO rst_settings (company_id, updated_at) VALUES (?,?)', cid, D.now()); s = D.get('SELECT * FROM rst_settings WHERE company_id=?', cid); }
  return s;
}
const getOrder = (ctx, id) => { const o = D.get('SELECT * FROM rst_orders WHERE id=? AND company_id=?', id, ctx.company.id); if (!o) fail(404, 'Comanda não encontrada'); return o; };
const openOrder = (ctx, id) => { const o = getOrder(ctx, id); if (o.status !== 'open') fail(409, 'Esta comanda já foi encerrada'); return o; };

// Totais calculados sempre pelo servidor
function totals(o) {
  const items = D.all("SELECT qty, unit_cents, addons_cents FROM rst_order_items WHERE order_id=? AND kitchen_status <> 'canceled'", o.id);
  const subtotal = items.reduce((a, i) => a + i.qty * (i.unit_cents + i.addons_cents), 0);
  const service = Math.round(subtotal * o.service_bp / 10000);
  const total = Math.max(0, subtotal + service + o.delivery_fee_cents - o.discount_cents);
  return { subtotal_cents: subtotal, service_cents: service, delivery_fee_cents: o.delivery_fee_cents, discount_cents: o.discount_cents, total_cents: total };
}
function orderFull(ctx, o) {
  const items = D.all('SELECT i.*, u.name AS author FROM rst_order_items i LEFT JOIN users u ON u.id=i.created_by WHERE i.order_id=? ORDER BY i.created_at', o.id)
    .map(i => ({ ...i, addons: i.addons ? JSON.parse(i.addons) : [], line_cents: i.kitchen_status === 'canceled' ? 0 : i.qty * (i.unit_cents + i.addons_cents), status_label: KSTATUS[i.kitchen_status] }));
  return { ...o, kind_label: KIND[o.kind], table: o.table_id ? (D.get('SELECT name FROM rst_tables WHERE id=?', o.table_id) || {}).name : null, delivery_label: o.delivery_status ? DSTATUS[o.delivery_status] : null,
    items, payments: D.all('SELECT * FROM rst_payments WHERE order_id=? ORDER BY created_at', o.id).map(p => ({ ...p, method_label: METHODS[p.method] })),
    ...(o.status === 'open' ? totals(o) : { ...totals(o), total_cents: o.total_cents }) };
}

function register(on) {
  on('GET', '/restaurant/setup', ctx => {
    need(ctx, 'restaurant.view'); const cid = ctx.company.id;
    return { today: today(), kinds: KIND, kitchen_statuses: KSTATUS, delivery_statuses: DSTATUS, methods: METHODS, settings: settings(cid),
      categories: D.all('SELECT * FROM rst_categories WHERE company_id=? ORDER BY archived_at IS NOT NULL, sort, name COLLATE NOCASE', cid),
      items: D.all('SELECT * FROM rst_items WHERE company_id=? ORDER BY archived_at IS NOT NULL, name COLLATE NOCASE', cid),
      addons: D.all('SELECT * FROM rst_addons WHERE company_id=? ORDER BY archived_at IS NOT NULL, name COLLATE NOCASE', cid),
      tables: D.all('SELECT * FROM rst_tables WHERE company_id=? ORDER BY archived_at IS NOT NULL, length(name), name', cid),
      accounts: ctx.modules.active.has('finance') ? D.all('SELECT id, name FROM fin_accounts WHERE company_id=? AND archived_at IS NULL ORDER BY name', cid) : [],
      can: { order: can(ctx, 'restaurant.order'), kitchen: can(ctx, 'restaurant.kitchen'), close: can(ctx, 'restaurant.close'), settings: can(ctx, 'restaurant.settings'), finance: ctx.modules.active.has('finance') } };
  });

  /* ----- configurações e cardápio ----- */
  on('PUT', '/restaurant/settings', async (ctx, req) => {
    need(ctx, 'restaurant.settings'); const old = settings(ctx.company.id), b = await readJson(req);
    const o = { service_bp: int(b.service_bp, 'Taxa de serviço', { max: 3000, def: old.service_bp }), delivery_fee_cents: int(b.delivery_fee_cents, 'Taxa de entrega', { def: old.delivery_fee_cents }) };
    D.run('UPDATE rst_settings SET service_bp=?, delivery_fee_cents=?, updated_at=? WHERE company_id=?', o.service_bp, o.delivery_fee_cents, D.now(), ctx.company.id);
    LOG(ctx, req, 'update', 'rst_settings', ctx.company.id, audit.diff(old, o)); return { ok: true };
  });
  const simple = (path, table, entity, read, label) => {
    on('POST', `/restaurant/${path}`, async (ctx, req) => {
      need(ctx, 'restaurant.settings'); const o = read(ctx, await readJson(req)), id = D.uuid(), cols = Object.keys(o), t = D.now(), upd = table === 'rst_items' ? ', updated_at' : '';
      try { D.run(`INSERT INTO ${table} (id, company_id, ${cols.join(',')}, created_at${upd}) VALUES (?,?,${cols.map(() => '?').join(',')},?${upd ? ',?' : ''})`, id, ctx.company.id, ...cols.map(k => o[k]), t, ...(upd ? [t] : [])); }
      catch (e) { if (/UNIQUE/.test(e.message)) fail(409, `Já existe ${label} com esse nome`); throw e; }
      LOG(ctx, req, 'create', entity, id, audit.diff(null, o)); return { id };
    });
    on('PUT', `/restaurant/${path}/:id`, async (ctx, req, P) => {
      need(ctx, 'restaurant.settings'); const old = D.get(`SELECT * FROM ${table} WHERE id=? AND company_id=?`, P.id, ctx.company.id); if (!old) fail(404, 'Registro não encontrado');
      const b = await readJson(req), upd = table === 'rst_items' ? ', updated_at=?' : '', ua = upd ? [D.now()] : [];
      if (b.archive !== undefined) { D.run(`UPDATE ${table} SET archived_at=?${upd} WHERE id=?`, b.archive ? D.now() : null, ...ua, old.id); LOG(ctx, req, b.archive ? 'archive' : 'restore', entity, old.id); return { ok: true }; }
      const o = read(ctx, { ...old, ...b }), cols = Object.keys(o);
      try { D.run(`UPDATE ${table} SET ${cols.map(k => k + '=?').join(',')}${upd} WHERE id=?`, ...cols.map(k => o[k]), ...ua, old.id); }
      catch (e) { if (/UNIQUE/.test(e.message)) fail(409, `Já existe ${label} com esse nome`); throw e; }
      LOG(ctx, req, 'update', entity, old.id, audit.diff(old, o)); return { ok: true };
    });
  };
  simple('categories', 'rst_categories', 'rst_category', (ctx, b) => ({ name: V.str(b.name, { name: 'Categoria', required: true, max: 80 }), sort: int(b.sort, 'Ordem', { max: 999, def: 0 }) }), 'uma categoria');
  simple('items', 'rst_items', 'rst_item', (ctx, b) => {
    const o = { category_id: b.category_id || null, name: V.str(b.name, { name: 'Item', required: true, max: 120 }), description: V.str(b.description, { name: 'Descrição', max: 500 }),
      price_cents: int(b.price_cents, 'Preço'), kitchen: V.bool(b.kitchen) ?? 1, available: V.bool(b.available) ?? 1 };
    if (o.price_cents === null) fail(400, 'Informe o preço');
    if (o.category_id && !D.get('SELECT 1 FROM rst_categories WHERE id=? AND company_id=?', o.category_id, ctx.company.id)) fail(400, 'Categoria inválida');
    return o;
  }, 'um item');
  simple('addons', 'rst_addons', 'rst_addon', (ctx, b) => ({ name: V.str(b.name, { name: 'Adicional', required: true, max: 80 }), price_cents: int(b.price_cents, 'Preço', { def: 0 }) }), 'um adicional');
  simple('tables', 'rst_tables', 'rst_table', (ctx, b) => ({ name: V.str(b.name, { name: 'Mesa', required: true, max: 40 }), seats: int(b.seats, 'Lugares', { min: 1, max: 100 }) }), 'uma mesa');

  /* ----- salão: mesas e comandas abertas ----- */
  on('GET', '/restaurant/floor', ctx => {
    need(ctx, 'restaurant.view'); const cid = ctx.company.id;
    const open = D.all("SELECT * FROM rst_orders WHERE company_id=? AND status='open' ORDER BY opened_at", cid).map(o => {
      const t = totals(o), k = D.get("SELECT sum(kitchen_status='ready') ready, sum(kitchen_status IN ('new','preparing')) pending FROM rst_order_items WHERE order_id=?", o.id);
      return { ...o, kind_label: KIND[o.kind], delivery_label: o.delivery_status ? DSTATUS[o.delivery_status] : null, total_cents: t.total_cents, ready: k.ready || 0, pending: k.pending || 0 };
    });
    return { tables: D.all('SELECT * FROM rst_tables WHERE company_id=? AND archived_at IS NULL ORDER BY length(name), name', cid).map(t => ({ ...t, order: open.find(o => o.table_id === t.id) || null })),
      orders: open };
  });
  on('POST', '/restaurant/orders', async (ctx, req) => {
    need(ctx, 'restaurant.order'); const cid = ctx.company.id, b = await readJson(req), st = settings(cid);
    const kind = V.oneOf(b.kind, Object.keys(KIND), 'Tipo', 'table');
    const o = { kind, table_id: null, customer_id: null, customer_name: V.str(b.customer_name, { name: 'Nome', max: 120 }), customer_phone: V.str(b.customer_phone, { name: 'Telefone', max: 30 }),
      address: V.str(b.address, { name: 'Endereço', max: 300 }), people: int(b.people, 'Pessoas', { min: 1, max: 100 }), notes: V.str(b.notes, { name: 'Observações', max: 1000 }),
      service_bp: kind === 'table' ? st.service_bp : 0, delivery_fee_cents: kind === 'delivery' ? int(b.delivery_fee_cents, 'Taxa de entrega', { def: st.delivery_fee_cents }) : 0, delivery_status: kind === 'delivery' ? 'received' : null };
    if (kind === 'table') {
      const t = b.table_id && D.get('SELECT * FROM rst_tables WHERE id=? AND company_id=? AND archived_at IS NULL', b.table_id, cid); if (!t) fail(400, 'Escolha a mesa'); o.table_id = t.id;
    }
    if (kind === 'delivery' && (!o.customer_name || !o.address)) fail(400, 'Informe o nome e o endereço da entrega');
    if (b.customer_id) { if (!D.get('SELECT 1 FROM customers WHERE id=? AND company_id=?', b.customer_id, cid)) fail(400, 'Cliente inválido'); o.customer_id = b.customer_id; }
    const id = D.uuid(), cols = Object.keys(o);
    const number = D.tx(() => {
      const n = (D.get('SELECT max(number) n FROM rst_orders WHERE company_id=?', cid).n || 0) + 1;
      try { D.run(`INSERT INTO rst_orders (id, company_id, number, ${cols.join(',')}, opened_by, opened_at) VALUES (?,?,?,${cols.map(() => '?').join(',')},?,?)`, id, cid, n, ...cols.map(k => o[k]), ctx.user.id, D.now()); }
      catch (e) { if (/UNIQUE/.test(e.message)) fail(409, 'Esta mesa já tem uma comanda aberta'); throw e; }
      return n;
    });
    LOG(ctx, req, 'open', 'rst_order', id, audit.diff(null, o)); return { id, number };
  });
  on('GET', '/restaurant/orders/:id', (ctx, req, P) => { need(ctx, 'restaurant.view'); return orderFull(ctx, getOrder(ctx, P.id)); });
  on('PUT', '/restaurant/orders/:id', async (ctx, req, P) => {
    need(ctx, 'restaurant.order'); const o = openOrder(ctx, P.id), b = await readJson(req), cid = ctx.company.id, ch = {};
    if (b.table_id !== undefined && o.kind === 'table') {   // trocar de mesa
      const t = D.get('SELECT id FROM rst_tables WHERE id=? AND company_id=? AND archived_at IS NULL', b.table_id, cid); if (!t) fail(400, 'Mesa inválida');
      try { D.run('UPDATE rst_orders SET table_id=? WHERE id=?', t.id, o.id); } catch (e) { if (/UNIQUE/.test(e.message)) fail(409, 'A mesa de destino já tem comanda aberta'); throw e; }
      ch.table_id = [o.table_id, t.id];
    }
    if (b.people !== undefined) { const v = int(b.people, 'Pessoas', { min: 1, max: 100 }); D.run('UPDATE rst_orders SET people=? WHERE id=?', v, o.id); ch.people = [o.people, v]; }
    if (b.notes !== undefined) { const v = V.str(b.notes, { name: 'Observações', max: 1000 }); D.run('UPDATE rst_orders SET notes=? WHERE id=?', v, o.id); ch.notes = [o.notes, v]; }
    if (b.service_bp !== undefined) { need(ctx, 'restaurant.close'); const v = int(b.service_bp, 'Taxa de serviço', { max: 3000, def: 0 }); D.run('UPDATE rst_orders SET service_bp=? WHERE id=?', v, o.id); ch.service_bp = [o.service_bp, v]; }
    if (b.discount_cents !== undefined) { need(ctx, 'restaurant.close'); const v = int(b.discount_cents, 'Desconto', { def: 0 }); D.run('UPDATE rst_orders SET discount_cents=? WHERE id=?', v, o.id); ch.discount_cents = [o.discount_cents, v]; }
    if (b.delivery_status !== undefined && o.kind === 'delivery') { const v = V.oneOf(b.delivery_status, Object.keys(DSTATUS), 'Situação da entrega'); D.run('UPDATE rst_orders SET delivery_status=? WHERE id=?', v, o.id); ch.delivery_status = [o.delivery_status, v]; }
    const after = D.get('SELECT * FROM rst_orders WHERE id=?', o.id); if (after.discount_cents > totals({ ...after, discount_cents: 0 }).total_cents) { D.run('UPDATE rst_orders SET discount_cents=? WHERE id=?', o.discount_cents, o.id); fail(400, 'O desconto não pode passar do total'); }
    LOG(ctx, req, 'update', 'rst_order', o.id, ch); return orderFull(ctx, D.get('SELECT * FROM rst_orders WHERE id=?', o.id));
  });

  /* ----- itens da comanda ----- */
  on('POST', '/restaurant/orders/:id/items', async (ctx, req, P) => {
    need(ctx, 'restaurant.order'); const o = openOrder(ctx, P.id), cid = ctx.company.id, b = await readJson(req);
    const list = Array.isArray(b.items) ? b.items : [b]; if (!list.length || list.length > 50) fail(400, 'Informe os itens');
    const rows = list.map(x => {
      const it = D.get('SELECT * FROM rst_items WHERE id=? AND company_id=? AND archived_at IS NULL', x.item_id, cid); if (!it) fail(400, 'Item do cardápio inválido'); if (!it.available) fail(409, `"${it.name}" está em falta`);
      const ad = (Array.isArray(x.addon_ids) ? x.addon_ids : []).slice(0, 20).map(a => { const r = D.get('SELECT name, price_cents FROM rst_addons WHERE id=? AND company_id=? AND archived_at IS NULL', a, cid); if (!r) fail(400, 'Adicional inválido'); return r; });
      return { item_id: it.id, name: it.name, qty: int(x.qty, 'Quantidade', { min: 1, max: 999, def: 1 }), unit_cents: it.price_cents, addons: ad.length ? JSON.stringify(ad) : null, addons_cents: ad.reduce((a, r) => a + r.price_cents, 0),
        notes: V.str(x.notes, { name: 'Observação', max: 300 }), kitchen: it.kitchen, kitchen_status: it.kitchen ? 'new' : 'served' };
    });
    const ids = [];
    D.tx(() => {
      for (const r of rows) {
        const id = D.uuid(), t = D.now(); ids.push(id);
        D.run('INSERT INTO rst_order_items (id, company_id, order_id, item_id, name, qty, unit_cents, addons, addons_cents, notes, kitchen, kitchen_status, created_by, created_at, served_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
          id, cid, o.id, r.item_id, r.name, r.qty, r.unit_cents, r.addons, r.addons_cents, r.notes, r.kitchen, r.kitchen_status, ctx.user.id, t, r.kitchen ? null : t);
      }
      if (o.kind === 'delivery' && o.delivery_status === 'received' && rows.some(r => r.kitchen)) D.run("UPDATE rst_orders SET delivery_status='preparing' WHERE id=?", o.id);
    });
    LOG(ctx, req, 'add_items', 'rst_order', o.id, { items: rows.map(r => `${r.qty}x ${r.name}`).join(', ') }); return { ids };
  });
  on('POST', '/restaurant/order-items/:id/cancel', async (ctx, req, P) => {
    need(ctx, 'restaurant.close'); const i = D.get('SELECT * FROM rst_order_items WHERE id=? AND company_id=?', P.id, ctx.company.id); if (!i) fail(404, 'Item não encontrado');
    openOrder(ctx, i.order_id); if (i.kitchen_status === 'canceled') fail(409, 'Item já cancelado');
    const reason = V.str((await readJson(req)).reason, { name: 'Motivo', required: true, max: 300 });
    D.run("UPDATE rst_order_items SET kitchen_status='canceled', cancel_reason=? WHERE id=?", reason, i.id);
    LOG(ctx, req, 'cancel_item', 'rst_order', i.order_id, { item: `${i.qty}x ${i.name}`, motivo: reason }); return { ok: true };
  });

  /* ----- cozinha ----- */
  on('GET', '/restaurant/kitchen', ctx => {
    need(ctx, 'restaurant.view');
    return { rows: D.all(`SELECT i.id, i.name, i.qty, i.addons, i.notes, i.kitchen_status, i.created_at, o.number, o.kind, o.customer_name, t.name AS table_name
      FROM rst_order_items i JOIN rst_orders o ON o.id=i.order_id LEFT JOIN rst_tables t ON t.id=o.table_id
      WHERE i.company_id=? AND i.kitchen=1 AND i.kitchen_status IN ('new','preparing','ready') AND o.status='open' ORDER BY i.created_at LIMIT 300`, ctx.company.id)
      .map(i => ({ ...i, addons: i.addons ? JSON.parse(i.addons) : [], where: i.kind === 'table' ? `Mesa ${i.table_name}` : `${KIND[i.kind]}${i.customer_name ? ' · ' + i.customer_name : ''}` })) };
  });
  on('POST', '/restaurant/order-items/:id/status', async (ctx, req, P) => {
    const b = await readJson(req), to = V.oneOf(b.status, Object.keys(KSTATUS), 'Situação');
    need(ctx, to === 'served' ? 'restaurant.order' : 'restaurant.kitchen');
    const i = D.get('SELECT * FROM rst_order_items WHERE id=? AND company_id=?', P.id, ctx.company.id); if (!i) fail(404, 'Item não encontrado');
    openOrder(ctx, i.order_id);
    if (!KNEXT[i.kitchen_status].includes(to)) fail(409, `Não é possível passar de "${KSTATUS[i.kitchen_status]}" para "${KSTATUS[to]}"`);
    D.run('UPDATE rst_order_items SET kitchen_status=?, ready_at=COALESCE(ready_at, ?), served_at=? WHERE id=?', to, to === 'ready' ? D.now() : null, to === 'served' ? D.now() : null, i.id);
    return { ok: true };
  });

  /* ----- fechamento e cancelamento ----- */
  on('POST', '/restaurant/orders/:id/close', async (ctx, req, P) => {
    need(ctx, 'restaurant.close'); const o = openOrder(ctx, P.id), cid = ctx.company.id, b = await readJson(req), T = totals(o);
    if (D.get("SELECT 1 FROM rst_order_items WHERE order_id=? AND kitchen_status IN ('new','preparing') LIMIT 1", o.id) && !b.force) fail(409, 'Ainda há itens em preparo na cozinha. Confirme para fechar assim mesmo.', { pending: true });
    if (!T.total_cents) fail(400, 'A comanda está sem valor. Cancele em vez de fechar.');
    const pays = (Array.isArray(b.payments) ? b.payments : []).slice(0, 10).map(p => ({ method: V.oneOf(p.method, Object.keys(METHODS), 'Forma de pagamento'), amount_cents: int(p.amount_cents, 'Valor pago', { min: 1 }) }));
    if (!pays.length || pays.some(p => !p.amount_cents)) fail(400, 'Informe o pagamento');
    const paid = pays.reduce((a, p) => a + p.amount_cents, 0), cash = pays.filter(p => p.method === 'cash').reduce((a, p) => a + p.amount_cents, 0);
    if (paid < T.total_cents) fail(400, 'O valor pago é menor que o total');
    const change = paid - T.total_cents; if (change > cash) fail(400, 'Troco só é possível em dinheiro');
    let fin = null;
    D.tx(() => {
      for (const p of pays) D.run('INSERT INTO rst_payments (id, company_id, order_id, method, amount_cents, created_by, created_at) VALUES (?,?,?,?,?,?,?)', D.uuid(), cid, o.id, p.method, p.amount_cents, ctx.user.id, D.now());
      if (ctx.modules.active.has('finance') && b.finance !== false) {
        const F = require('./finance'); F.ensureSetup(ctx);
        let acc = b.account_id && D.get('SELECT id FROM fin_accounts WHERE id=? AND company_id=? AND archived_at IS NULL', b.account_id, cid) ? b.account_id : null;
        if (!acc) acc = (D.get("SELECT id FROM fin_accounts WHERE company_id=? AND archived_at IS NULL ORDER BY kind='cash' DESC, created_at LIMIT 1", cid) || {}).id || null;
        const cat = D.get("SELECT id FROM fin_categories WHERE company_id=? AND kind='income' AND (name LIKE 'Venda%' OR name='Prestação de serviços') AND archived_at IS NULL ORDER BY name LIKE 'Venda%' DESC LIMIT 1", cid);
        const where = o.kind === 'table' ? `Mesa ${(D.get('SELECT name FROM rst_tables WHERE id=?', o.table_id) || {}).name}` : KIND[o.kind];
        fin = D.uuid(); const t = D.now();
        D.run(`INSERT INTO fin_entries (id, company_id, kind, description, amount_cents, due_date, competence_date, paid_date, account_id, category_id, customer_id, document, notes, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          fin, cid, 'income', `Restaurante · ${where} · comanda nº ${o.number}`.slice(0, 200), T.total_cents, today(), today(), today(), acc, cat ? cat.id : null, o.customer_id, `Comanda ${o.number}`,
          ('Gerado pelo BOUT Restaurant · ' + pays.map(p => `${METHODS[p.method]} ${(p.amount_cents / 100).toFixed(2).replace('.', ',')}`).join(' + ')).slice(0, 2000), ctx.user.id, t, t);
      }
      D.run("UPDATE rst_orders SET status='closed', total_cents=?, change_cents=?, fin_entry_id=?, closed_by=?, closed_at=?, delivery_status=CASE WHEN kind='delivery' THEN 'delivered' ELSE delivery_status END WHERE id=? AND status='open'", T.total_cents, change, fin, ctx.user.id, D.now(), o.id);
      D.run("UPDATE rst_order_items SET kitchen_status='served', served_at=COALESCE(served_at, ?) WHERE order_id=? AND kitchen_status IN ('new','preparing','ready')", D.now(), o.id);
    });
    LOG(ctx, req, 'close', 'rst_order', o.id, { total_cents: T.total_cents, pagamentos: pays }); return { ok: true, total_cents: T.total_cents, change_cents: change, fin_entry_id: fin };
  });
  on('POST', '/restaurant/orders/:id/cancel', async (ctx, req, P) => {
    need(ctx, 'restaurant.close'); const o = openOrder(ctx, P.id), reason = V.str((await readJson(req)).reason, { name: 'Motivo', required: true, max: 300 });
    D.run("UPDATE rst_orders SET status='canceled', cancel_reason=?, closed_by=?, closed_at=? WHERE id=?", reason, ctx.user.id, D.now(), o.id);
    LOG(ctx, req, 'cancel', 'rst_order', o.id, { motivo: reason }); return { ok: true };
  });

  /* ----- histórico e relatório do dia ----- */
  on('GET', '/restaurant/history', (ctx, req) => {
    need(ctx, 'restaurant.close'); const q = qs(req), to = V.date(q.get('to'), 'Até') || today(), from = V.date(q.get('from'), 'De') || to;
    const base = "FROM rst_orders o WHERE o.company_id=? AND o.status='closed' AND date(o.closed_at,'-3 hours') BETWEEN ? AND ?", a = [ctx.company.id, from, to];
    const sum = D.get(`SELECT count(*) n, COALESCE(sum(total_cents),0) v ${base}`, ...a);
    return { from, to, orders: sum.n, total_cents: sum.v, ticket_cents: sum.n ? Math.round(sum.v / sum.n) : null,
      by_kind: D.all(`SELECT kind, count(*) n, sum(total_cents) v ${base} GROUP BY kind`, ...a).map(r => ({ ...r, label: KIND[r.kind] })),
      by_method: D.all(`SELECT p.method, sum(p.amount_cents) v FROM rst_payments p JOIN rst_orders o ON o.id=p.order_id WHERE o.company_id=? AND o.status='closed' AND date(o.closed_at,'-3 hours') BETWEEN ? AND ? GROUP BY p.method`, ...a).map(r => ({ ...r, label: METHODS[r.method] })),
      top_items: D.all(`SELECT i.name, sum(i.qty) qty, sum(i.qty*(i.unit_cents+i.addons_cents)) v FROM rst_order_items i JOIN rst_orders o ON o.id=i.order_id WHERE o.company_id=? AND o.status='closed' AND i.kitchen_status <> 'canceled' AND date(o.closed_at,'-3 hours') BETWEEN ? AND ? GROUP BY i.name ORDER BY v DESC LIMIT 10`, ...a),
      rows: D.all(`SELECT o.id, o.number, o.kind, o.customer_name, o.total_cents, o.status, o.closed_at, o.cancel_reason, t.name AS table_name FROM rst_orders o LEFT JOIN rst_tables t ON t.id=o.table_id
        WHERE o.company_id=? AND o.status IN ('closed','canceled') AND date(o.closed_at,'-3 hours') BETWEEN ? AND ? ORDER BY o.closed_at DESC LIMIT 300`, ...a).map(r => ({ ...r, kind_label: KIND[r.kind] })) };
  });
}

function summary(ctx) {
  const cid = ctx.company.id, t = today();
  const s = D.get("SELECT count(*) n, COALESCE(sum(total_cents),0) v FROM rst_orders WHERE company_id=? AND status='closed' AND date(closed_at,'-3 hours')=?", cid, t);
  return { open: D.get("SELECT count(*) n FROM rst_orders WHERE company_id=? AND status='open'", cid).n, closed_today: s.n, revenue_today_cents: s.v,
    kitchen_pending: D.get("SELECT count(*) n FROM rst_order_items i JOIN rst_orders o ON o.id=i.order_id WHERE i.company_id=? AND o.status='open' AND i.kitchen_status IN ('new','preparing')", cid).n };
}
module.exports = { register, summary, today, KIND, METHODS };
