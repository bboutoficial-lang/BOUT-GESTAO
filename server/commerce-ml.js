'use strict';
// BOUT Commerce · Mercado Livre direto do BOUT (API oficial, conta do vendedor conectada por OAuth):
// importar anúncios, publicar anúncio com fotos, enviar preço/situação/estoque, estoque automático e perguntas.
// Nada é simulado: sem as chaves da BOUT ou sem a conta conectada, as rotas recusam com a explicação.
const D = require('./db');
const { fail, readJson, rateLimit, V } = require('./http');
const { need } = require('./access');

let K = null; // internos do commerce.js (ML, accessToken, chanOf, LOG), entregues no register
const c100 = v => Math.round((Number(v) || 0) * 100);
const FROM_ML = { active: 'active', paused: 'paused' };
const TYPES = { gold_special: 'Clássico', gold_pro: 'Premium' };

// saldo disponível do produto (todas as unidades, menos o reservado), em unidades inteiras
const qtyOf = (cid, pid) => Math.max(0, Math.floor(D.get('SELECT COALESCE(sum(qty_m - reserved_m),0) q FROM stk_balances WHERE company_id=? AND product_id=?', cid, pid).q / 1000));
const skuOf = it => String(it.seller_custom_field || ((it.attributes || []).find(a => a.id === 'SELLER_SKU') || {}).value_name || '').trim().slice(0, 60) || null;

function mlChannel(ctx, id) {
  const ch = K.chanOf(ctx, id);
  if (ch.kind !== 'mercadolivre') fail(400, 'Este canal não é do Mercado Livre');
  if (!K.ML.configured()) fail(409, 'A integração com o Mercado Livre ainda não foi configurada pela BOUT.');
  if (!ch.token_enc || !ch.ext_user_id) fail(409, 'Conecte a conta do Mercado Livre primeiro (aba Canais).');
  return ch;
}
function listingOf(ctx, id) {
  const l = D.get('SELECT * FROM cm_listings WHERE id=? AND company_id=? AND archived_at IS NULL', id, ctx.company.id); if (!l) fail(404, 'Anúncio não encontrado');
  return l;
}
const pushErr = (l, e) => D.run('UPDATE cm_listings SET last_push_error=?, updated_at=? WHERE id=?', String(e.message).slice(0, 300), D.now(), l.id);

/* importar anúncios da conta (liga pelo código do anúncio ou pelo SKU; cria o produto no estoque se pedido) */
async function importListings(ctx, ch, createProducts) {
  const cid = ctx.company.id, token = await K.accessToken(ch), ids = [];
  for (let off = 0; off < 1000; off += 50) {
    const r = await K.ML.call(`/users/${encodeURIComponent(ch.ext_user_id)}/items/search?limit=50&offset=${off}`, { token });
    const L = Array.isArray(r.results) ? r.results : []; ids.push(...L); if (L.length < 50) break;
  }
  let created = 0, updated = 0, products = 0; const unmatched = [];
  for (let i = 0; i < ids.length; i += 20) {
    const arr = await K.ML.call(`/items?ids=${ids.slice(i, i + 20).map(x => encodeURIComponent(x)).join(',')}`, { token });
    for (const x of Array.isArray(arr) ? arr : []) {
      const it = x && x.code === 200 ? x.body : null; if (!it || !it.id) continue;
      const ext = String(it.id).slice(0, 60), title = String(it.title || ext).slice(0, 160), price = c100(it.price), sku = skuOf(it);
      const status = FROM_ML[it.status] || 'closed', link = it.permalink ? String(it.permalink).slice(0, 300) : null, est = String(it.status || '').slice(0, 30) || null;
      D.tx(() => {
        const ex = D.get('SELECT id FROM cm_listings WHERE company_id=? AND channel_id=? AND external_id=?', cid, ch.id, ext);
        if (ex) {
          D.run('UPDATE cm_listings SET title=?, price_cents=CASE WHEN ?>0 THEN ? ELSE price_cents END, status=?, permalink=?, ext_status=?, archived_at=NULL, updated_at=? WHERE id=?', title, price, price, status, link, est, D.now(), ex.id);
          updated++; return;
        }
        let p = sku ? D.get('SELECT id FROM stk_products WHERE company_id=? AND sku=? AND archived_at IS NULL', cid, sku) : null;
        if (!p && createProducts) {
          const psku = sku || ext;
          if (!D.get('SELECT 1 FROM stk_products WHERE company_id=? AND sku=?', cid, psku)) {
            p = { id: D.uuid() }; const t = D.now();
            D.run("INSERT INTO stk_products (id, company_id, name, sku, unit, price_cents, avg_cost_cents, notes, created_at, updated_at) VALUES (?,?,?,?,'UN',?,0,?,?,?)", p.id, cid, title, psku, price || null, 'Criado ao importar do Mercado Livre: informe o custo e dê entrada no estoque', t, t);
            products++;
          }
        }
        if (!p || price <= 0) { unmatched.push({ id: ext, title, sku }); return; }
        const t = D.now();
        D.run('INSERT INTO cm_listings (id, company_id, channel_id, product_id, title, external_id, price_cents, status, permalink, ext_status, sync_stock, pushed_qty, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,0,?,?,?)',
          D.uuid(), cid, ch.id, p.id, title, ext, price, status, link, est, Number.isInteger(it.available_quantity) ? it.available_quantity : null, t, t);
        created++;
      });
    }
  }
  return { found: ids.length, created, updated, products_created: products, unmatched: unmatched.slice(0, 50), unmatched_total: unmatched.length };
}

/* envia preço, situação e (se ligado) estoque de um anúncio */
async function pushListing(ctx, ch, l, token) {
  const body = { price: l.price_cents / 100 }, qty = l.sync_stock ? qtyOf(ctx.company.id, l.product_id) : null;
  if (qty !== null) body.available_quantity = qty;
  if (l.status === 'active' && (qty === null || qty > 0)) body.status = 'active'; else if (l.status !== 'active') body.status = 'paused';
  try {
    const r = await K.ML.call(`/items/${encodeURIComponent(l.external_id)}`, { token, method: 'PUT', json: body });
    D.run('UPDATE cm_listings SET pushed_qty=COALESCE(?, pushed_qty), ext_status=COALESCE(?, ext_status), permalink=COALESCE(?, permalink), last_push_at=?, last_push_error=NULL, updated_at=? WHERE id=?',
      qty, r.status ? String(r.status).slice(0, 30) : null, r.permalink ? String(r.permalink).slice(0, 300) : null, D.now(), D.now(), l.id);
    return { qty };
  } catch (e) { pushErr(l, e); throw e; }
}
/* estoque automático: só anúncios com "estoque automático" ligado e saldo diferente do último enviado */
async function pushStock(ctx, ch, token) {
  const cid = ctx.company.id; let pushed = 0, errors = 0;
  token = token || await K.accessToken(ch);
  for (const l of D.all("SELECT * FROM cm_listings WHERE company_id=? AND channel_id=? AND external_id IS NOT NULL AND archived_at IS NULL AND sync_stock=1 AND status<>'closed'", cid, ch.id)) {
    const q = qtyOf(cid, l.product_id); if (q === l.pushed_qty) continue;
    try { await K.ML.call(`/items/${encodeURIComponent(l.external_id)}`, { token, method: 'PUT', json: { available_quantity: q } }); D.run('UPDATE cm_listings SET pushed_qty=?, last_push_at=?, last_push_error=NULL WHERE id=?', q, D.now(), l.id); pushed++; }
    catch (e) { pushErr(l, e); errors++; }
  }
  return { pushed, errors };
}

/* publicar um anúncio do BOUT no Mercado Livre */
const DATA_IMG = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/;
async function publish(ctx, req, l, b) {
  const cid = ctx.company.id, ch = mlChannel(ctx, l.channel_id);
  if (l.external_id) fail(409, 'Este anúncio já está ligado a um anúncio do Mercado Livre. Use "Atualizar no Mercado Livre".');
  const p = D.get('SELECT * FROM stk_products WHERE id=? AND company_id=?', l.product_id, cid);
  const category = V.str(b.category_id, { name: 'Categoria', max: 30, required: true }); if (!/^MLB\d+$/.test(category)) fail(400, 'Categoria inválida');
  const type = V.oneOf(b.listing_type, Object.keys(TYPES), 'Tipo de anúncio', 'gold_special'), condition = V.oneOf(b.condition, ['new', 'used'], 'Condição', 'new');
  const desc = V.str(b.description, { name: 'Descrição', max: 50000 }), brand = V.str(b.brand, { name: 'Marca', max: 60 }), model = V.str(b.model, { name: 'Modelo', max: 60 });
  const gtin = V.str(b.gtin, { name: 'Código de barras', max: 20 }) || p.barcode; if (gtin && !/^\d{8,14}$/.test(gtin)) fail(400, 'Código de barras (GTIN) deve ter de 8 a 14 números');
  const pics = Array.isArray(b.pictures) ? b.pictures : []; if (!pics.length || pics.length > 6) fail(400, 'Envie de 1 a 6 fotos');
  const files = pics.map((s, i) => { const m = DATA_IMG.exec(String(s)); if (!m) fail(400, `Foto ${i + 1} inválida (use JPG, PNG ou WEBP)`); const buf = Buffer.from(m[2], 'base64'); if (buf.length > 3e6) fail(400, `Foto ${i + 1} muito grande`); return { type: m[1], buf }; });
  const qty = qtyOf(cid, l.product_id); if (qty < 1) fail(409, `Sem saldo de ${p.name} no estoque. Dê entrada no produto antes de anunciar.`);
  const token = await K.accessToken(ch), warnings = [];
  const pictures = [];
  for (const f of files) {
    const fd = new FormData(); fd.append('file', new Blob([f.buf], { type: f.type }), 'foto.' + f.type.split('/')[1]);
    const r = await K.ML.call('/pictures/items/upload', { token, method: 'POST', body: fd }); if (!r.id) fail(502, 'O Mercado Livre não aceitou a foto');
    pictures.push({ id: r.id });
  }
  const attributes = [{ id: 'SELLER_SKU', value_name: p.sku }, ...(brand ? [{ id: 'BRAND', value_name: brand }] : []), ...(model ? [{ id: 'MODEL', value_name: model }] : []), ...(gtin ? [{ id: 'GTIN', value_name: gtin }] : [])];
  const it = await K.ML.call('/items', { token, method: 'POST', json: { title: l.title.slice(0, 60), category_id: category, price: l.price_cents / 100, currency_id: 'BRL', available_quantity: qty, buying_mode: 'buy_it_now', listing_type_id: type, condition, pictures, attributes } });
  if (!it.id) fail(502, 'O Mercado Livre não devolveu o código do anúncio');
  if (desc) { try { await K.ML.call(`/items/${encodeURIComponent(it.id)}/description`, { token, method: 'POST', json: { plain_text: desc } }); } catch (e) { warnings.push('Anúncio publicado, mas a descrição não entrou: ' + e.message); } }
  D.run('UPDATE cm_listings SET external_id=?, permalink=?, ext_status=?, sync_stock=1, pushed_qty=?, last_push_at=?, last_push_error=NULL, updated_at=? WHERE id=?',
    String(it.id).slice(0, 60), it.permalink ? String(it.permalink).slice(0, 300) : null, String(it.status || 'active').slice(0, 30), qty, D.now(), D.now(), l.id);
  K.LOG(ctx, req, 'commerce.ml_publish', 'cm_listing', l.id, { item: it.id, category, type, qty });
  if (it.title && it.title !== l.title.slice(0, 60)) warnings.push('O Mercado Livre ajustou o título do anúncio.');
  if (l.title.length > 60) warnings.push('O título foi cortado em 60 caracteres (limite do Mercado Livre).');
  return { item_id: it.id, permalink: it.permalink || null, status: it.status || null, warnings };
}

function register(on, internals) {
  K = internals;
  on('POST', '/commerce/channels/:id/ml/import-listings', async (ctx, req, P) => {
    need(ctx, 'commerce.manage'); rateLimit('cmimp:' + ctx.company.id, 4, 6e4);
    const ch = mlChannel(ctx, P.id), b = await readJson(req);
    const r = await importListings(ctx, ch, b.create_products !== false);
    K.LOG(ctx, req, 'commerce.ml_import_listings', 'cm_channel', ch.id, { found: r.found, created: r.created, updated: r.updated, products: r.products_created }); return r;
  });
  on('POST', '/commerce/channels/:id/ml/push-stock', async (ctx, req, P) => {
    need(ctx, 'commerce.manage'); rateLimit('cmpush:' + ctx.company.id, 6, 6e4);
    const ch = mlChannel(ctx, P.id), r = await pushStock(ctx, ch);
    K.LOG(ctx, req, 'commerce.ml_push_stock', 'cm_channel', ch.id, r); return r;
  });
  on('GET', '/commerce/channels/:id/ml/categories', async (ctx, req, P) => {
    need(ctx, 'commerce.manage'); const ch = mlChannel(ctx, P.id);
    const q = (new URL(req.url, 'http://x').searchParams.get('q') || '').trim().slice(0, 120); if (q.length < 3) fail(400, 'Digite o título do produto para sugerir a categoria');
    const r = await K.ML.call(`/sites/MLB/domain_discovery/search?limit=6&q=${encodeURIComponent(q)}`, { token: await K.accessToken(ch) });
    return { rows: (Array.isArray(r) ? r : []).filter(x => x.category_id).map(x => ({ id: String(x.category_id), name: String(x.category_name || x.domain_name || x.category_id) })) };
  });
  on('POST', '/commerce/listings/:id/ml/publish', async (ctx, req, P) => {
    need(ctx, 'commerce.manage'); rateLimit('cmpub:' + ctx.company.id, 10, 6e4);
    return publish(ctx, req, listingOf(ctx, P.id), await readJson(req, 12e6));
  });
  on('POST', '/commerce/listings/:id/ml/push', async (ctx, req, P) => {
    need(ctx, 'commerce.manage'); rateLimit('cmpush1:' + ctx.company.id, 30, 6e4);
    const l = listingOf(ctx, P.id), ch = mlChannel(ctx, l.channel_id); if (!l.external_id) fail(409, 'Este anúncio ainda não está no Mercado Livre');
    const r = await pushListing(ctx, ch, l, await K.accessToken(ch));
    K.LOG(ctx, req, 'commerce.ml_push', 'cm_listing', l.id, { price_cents: l.price_cents, status: l.status, qty: r.qty }); return { ok: true, qty: r.qty };
  });
  on('GET', '/commerce/channels/:id/ml/questions', async (ctx, req, P) => {
    need(ctx, 'commerce.view'); const ch = mlChannel(ctx, P.id);
    const r = await K.ML.call(`/questions/search?seller_id=${encodeURIComponent(ch.ext_user_id)}&status=UNANSWERED&api_version=4&sort_fields=date_created&sort_types=DESC&limit=50`, { token: await K.accessToken(ch) });
    return { rows: (Array.isArray(r.questions) ? r.questions : []).map(q => {
      const l = q.item_id ? D.get('SELECT title, permalink FROM cm_listings WHERE company_id=? AND channel_id=? AND external_id=?', ctx.company.id, ch.id, String(q.item_id)) : null;
      return { id: String(q.id), text: String(q.text || '').slice(0, 2000), date: q.date_created || null, item_id: q.item_id ? String(q.item_id) : null, item_title: l ? l.title : null, permalink: l ? l.permalink : null };
    }) };
  });
  on('POST', '/commerce/channels/:id/ml/questions/:qid/answer', async (ctx, req, P) => {
    need(ctx, 'commerce.manage'); rateLimit('cmans:' + ctx.company.id, 30, 6e4);
    const ch = mlChannel(ctx, P.id); if (!/^\d{1,20}$/.test(P.qid)) fail(400, 'Pergunta inválida');
    const text = V.str((await readJson(req)).text, { name: 'Resposta', max: 2000, required: true });
    await K.ML.call('/answers', { token: await K.accessToken(ch), method: 'POST', json: { question_id: Number(P.qid), text } });
    K.LOG(ctx, req, 'commerce.ml_answer', 'cm_channel', ch.id, { question: P.qid }); return { ok: true };
  });
}

module.exports = { register, pushStock, qtyOf, TYPES };
