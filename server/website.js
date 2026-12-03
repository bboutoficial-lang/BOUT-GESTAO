'use strict';
// BOUT Website: página pública da empresa sem programação, em /site/<endereço>.
// Conteúdo: nome, logo e cor (identidade da empresa), chamada, descrição, serviços, produtos (catálogo com foto),
// horários, endereço, contatos, botão de WhatsApp, formulário de contato, pedido de orçamento e link para a
// página de agendamento (BOUT Schedule). Rascunho separado da versão publicada: editar, ver a prévia e publicar.
// Leads: guardados no módulo; com autorização do visitante (LGPD) e a opção ligada, viram negociação no CRM.
// Domínio próprio: apenas guardado para o suporte futuro (não há apontamento automático ainda).
const crypto = require('crypto');
const D = require('./db');
const { fail, readJson, ipOf, rateLimit, send, V, HttpError } = require('./http');
const { can, need, companyModules } = require('./access');
const audit = require('./audit');
const captcha = require('./captcha');

const RESERVED = ['admin', 'api', 'entrar', 'app', 'bout', 'site', 'agendar', 'www', 'suporte', 'ajuda'];
const IMG = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
const nowIso = () => D.now();
const slugOk = s => /^[a-z0-9](?:[a-z0-9-]{1,38})[a-z0-9]$/.test(s) && !RESERVED.includes(s);
const slugify = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'empresa';
const brand = cid => {
  const br = D.get('SELECT b.display_name, b.logo_data, t.tokens_light FROM company_branding b LEFT JOIN themes t ON t.id=b.theme_id WHERE b.company_id=?', cid) || {};
  let primary = null; try { primary = JSON.parse(br.tokens_light || '{}').primary || null; } catch (_) {}
  const co = D.get('SELECT name FROM companies WHERE id=?', cid);
  return { company: br.display_name || (co && co.name) || '', logo: br.logo_data || null, primary };
};

// Valida e normaliza o conteúdo editado (tudo opcional, com limites)
function clean(b) {
  const s = (v, name, max) => V.str(v, { name, max });
  const money = (v, name) => { if (v === undefined || v === null || v === '') return null; const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > 1e11) fail(400, `${name}: valor inválido`); return n; };
  const list = (arr, max, fn) => { if (arr === undefined || arr === null) return []; if (!Array.isArray(arr)) fail(400, 'Lista inválida'); if (arr.length > max) fail(400, `No máximo ${max} itens`); return arr.map(fn).filter(Boolean); };
  const wa = digitsOnly(b.whatsapp); if (wa && (wa.length < 10 || wa.length > 15)) fail(400, 'WhatsApp: informe DDD e número (ex.: 11 99999-0000)');
  const url = (v, name) => { const u = s(v, name, 300); if (u && !/^https:\/\/\S+$/i.test(u)) fail(400, `${name} precisa começar com https://`); return u; };
  const out = {
    title: s(b.title, 'Nome na página', 120), tagline: s(b.tagline, 'Chamada', 160), about: s(b.about, 'Descrição', 3000),
    services: list(b.services, 40, x => { const name = s(x && x.name, 'Serviço', 120); if (!name) return null; return { name, description: s(x.description, 'Descrição do serviço', 400), price_cents: money(x.price_cents, name) }; }),
    products: list(b.products, 40, x => { const name = s(x && x.name, 'Produto', 120); if (!name) return null; const image = x.image || null;
      if (image && (!IMG.test(image) || image.length > 400000)) fail(400, `${name}: foto inválida ou maior que 300 KB`); return { name, description: s(x.description, 'Descrição do produto', 400), price_cents: money(x.price_cents, name), image }; }),
    hours: list(b.hours, 14, x => { const label = s(x && x.label, 'Dias', 40), time = s(x && x.time, 'Horário', 60); return label || time ? { label: label || '', time: time || '' } : null; }),
    address: s(b.address, 'Endereço', 300), map_url: url(b.map_url, 'Link do mapa'), phone: s(b.phone, 'Telefone', 30), email: b.email ? V.email(b.email, false) : null,
    whatsapp: wa || null, whatsapp_text: s(b.whatsapp_text, 'Mensagem do WhatsApp', 200), instagram: s(b.instagram, 'Instagram', 60),
    show_booking: !!b.show_booking, show_contact: b.show_contact !== false, show_quote: !!b.show_quote,
  };
  if (JSON.stringify(out).length > 4e6) fail(413, 'Conteúdo muito grande: reduza as fotos');
  return out;
}
const digitsOnly = v => String(v || '').replace(/\D/g, '');
function siteOf(cid, create) {
  let s = D.get('SELECT * FROM web_sites WHERE company_id=?', cid);
  if (!s && create) {
    const base = slugify(brand(cid).company); let slug = slugOk(base) ? base : ('empresa-' + base).slice(0, 40).replace(/-+$/, ''), i = 2;
    while (D.get('SELECT 1 FROM web_sites WHERE slug=?', slug) || !slugOk(slug)) slug = `${base.slice(0, 34)}-${i++}`.replace(/^-+/, 'e');
    const t = nowIso();
    D.run("INSERT OR IGNORE INTO web_sites (company_id, slug, draft_json, created_at, updated_at) VALUES (?,?,?,?,?)", cid, slug, JSON.stringify({ title: brand(cid).company, show_contact: true }), t, t);
    s = D.get('SELECT * FROM web_sites WHERE company_id=?', cid);
  }
  return s;
}
// Dados que a página pública recebe (conteúdo + identidade + agendamento quando disponível)
function pageData(cid, content) {
  const mods = companyModules(cid).active, b = brand(cid);
  let booking = null;
  if (content.show_booking && mods.has('schedule')) { const st = D.get('SELECT slug, public_enabled FROM sch_settings WHERE company_id=?', cid); if (st && st.slug && st.public_enabled) booking = '/agendar/' + st.slug; }
  return { ...content, footer: require('./whitelabel').footer(cid), company: b.company, logo: b.logo, primary: b.primary, booking, show_booking: !!booking, captcha: captcha.enabled() };
}

/* ---------- API pública ---------- */
async function publicApi(req, res, p) {
  const ip = ipOf(req);
  try {
    const m = p.match(/^\/api\/public\/site\/([a-z0-9-]{3,40})(\/lead)?$/); if (!m) fail(404, 'Não encontrado');
    rateLimit('pubsite:' + ip, 300, 15 * 6e4);
    const s = D.get('SELECT w.* FROM web_sites w JOIN companies c ON c.id=w.company_id WHERE w.slug=? AND w.published=1 AND c.archived_at IS NULL', m[1]);
    if (!s || !companyModules(s.company_id).active.has('website')) fail(404, 'Página não encontrada');
    if (req.method === 'GET' && !m[2]) return send(res, 200, pageData(s.company_id, JSON.parse(s.published_json || '{}')), { 'cache-control': 'no-cache' });
    if (req.method === 'POST' && m[2]) {
      const origin = req.headers.origin; if (origin && new URL(origin).host !== req.headers.host) fail(403, 'Origem não permitida');
      if (!/application\/json/.test(req.headers['content-type'] || '')) fail(415, 'Use JSON');
      rateLimit('publead:' + ip, 8, 36e5);
      const b = await readJson(req), c = JSON.parse(s.published_json || '{}'), cid = s.company_id;
      const kind = V.oneOf(b.kind, ['contact', 'quote'], 'Tipo');
      if ((kind === 'quote' && !c.show_quote) || (kind === 'contact' && c.show_contact === false)) fail(400, 'Formulário indisponível');
      if (captcha.enabled() && !captcha.check(b.captchaToken, b.captchaAnswer)) fail(400, 'Resposta da verificação incorreta. Responda a nova conta.');
      if (b.website) return send(res, 200, { ok: true });                         // armadilha para robôs
      const name = V.str(b.name, { name: 'Nome', min: 2, max: 120, required: true }), email = b.email ? V.email(b.email, false) : null;
      const phone = V.str(b.phone, { name: 'Telefone', max: 30 }); if (!email && !phone) fail(400, 'Informe e-mail ou telefone para o retorno');
      const message = V.str(b.message, { name: 'Mensagem', max: 2000 }), item = V.str(b.item, { name: 'Item', max: 160 });
      if (kind === 'quote' && !message && !item) fail(400, 'Conte o que você precisa');
      const consent = b.consent === true ? 1 : 0, id = D.uuid(), t = nowIso();
      let deal = null;
      D.tx(() => {
        D.run('INSERT INTO web_leads (id, company_id, kind, name, email, phone, message, item, consent, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)', id, cid, kind, name, email, phone, message, item, consent, t);
        if (consent && s.crm_enabled && companyModules(cid).active.has('crm')) deal = toCrm(cid, { id, kind, name, email, phone, message, item }, null);
      });
      const who = D.all("SELECT m.user_id FROM memberships m JOIN roles x ON x.id=m.role_id WHERE m.company_id=? AND m.status='active' AND x.key IN ('owner','admin','manager','sales')", cid).map(x => x.user_id);
      for (const u of who) D.run('INSERT OR IGNORE INTO notifications (id, company_id, user_id, kind, title, body, link, dedupe_key, created_at) VALUES (?,?,?,?,?,?,?,?,?)', D.uuid(), cid, u, 'website',
        kind === 'quote' ? `Pedido de orçamento pelo site: ${name}` : `Novo contato pelo site: ${name}`, (item ? item + ' · ' : '') + (message || '').slice(0, 120), deal ? '#/crm' : '#/site?aba=contatos', `web:${id}:${u}`, t);
      audit.log({ companyId: cid, action: 'create', entity: 'web_lead', entityId: id, changes: { kind, consent: !!consent, crm: !!deal }, ip: crypto.createHash('sha256').update(ip).digest('hex').slice(0, 16) });
      return send(res, 200, { ok: true });
    }
    fail(405, 'Método não permitido');
  } catch (e) {
    if (e instanceof HttpError) return send(res, e.status, { erro: e.message });
    console.error('[website]', e); return send(res, 500, { erro: 'Erro interno' });
  }
}
function toCrm(cid, l, uid) {
  require('./crm').ensureSetup({ company: { id: cid } });
  const pl = D.get('SELECT id FROM crm_pipelines WHERE company_id=? AND archived_at IS NULL ORDER BY sort, created_at LIMIT 1', cid);
  const st = pl && D.get("SELECT id FROM crm_stages WHERE pipeline_id=? AND kind='open' AND archived_at IS NULL ORDER BY sort LIMIT 1", pl.id); if (!st) return null;
  const id = D.uuid(), t = nowIso(), pos = D.get('SELECT COALESCE(min(position),1)-1 p FROM crm_deals WHERE stage_id=?', st.id).p;
  D.run("INSERT INTO crm_deals (id, company_id, pipeline_id, stage_id, title, value_cents, lead_name, lead_phone, lead_email, source, notes, status, position, created_by, created_at, updated_at) VALUES (?,?,?,?,?,0,?,?,?,'Site',?,'open',?,?,?,?)",
    id, cid, pl.id, st.id, (l.kind === 'quote' ? 'Orçamento: ' : 'Contato do site: ') + (l.item || l.name).slice(0, 140), l.name, l.phone ? l.phone.slice(0, 30) : null, l.email, (l.message || '').slice(0, 4000) || null, pos, uid, t, t);
  D.run('UPDATE web_leads SET crm_deal_id=? WHERE id=?', id, l.id);
  return id;
}

/* ---------- app (editor) ---------- */
function register(on) {
  const LOG = (ctx, req, action, entity, id, changes) => audit.log({ companyId: ctx.company.id, userId: ctx.user.id, action, entity, entityId: id, changes, ip: ipOf(req) });
  const base = () => (process.env.PUBLIC_URL || '').replace(/\/$/, '');
  on('GET', '/website', ctx => {
    need(ctx, 'website.view'); const cid = ctx.company.id, s = siteOf(cid, can(ctx, 'website.manage'));
    const sch = ctx.modules.active.has('schedule') ? D.get('SELECT slug FROM sch_settings WHERE company_id=? AND public_enabled=1', cid) : null;
    return { site: s && { slug: s.slug, draft: JSON.parse(s.draft_json || '{}'), published: !!s.published, published_at: s.published_at, crm_enabled: !!s.crm_enabled, custom_domain: s.custom_domain,
        changed: s.published_json !== null && s.published_json !== s.draft_json, url: `${base()}/site/${s.slug}` },
      brand: brand(cid), booking_available: !!(sch && sch.slug), crm_active: ctx.modules.active.has('crm'),
      leads_new: D.get("SELECT count(*) n FROM web_leads WHERE company_id=? AND status='new' AND archived_at IS NULL", cid).n,
      can: { manage: can(ctx, 'website.manage') } };
  });
  on('PUT', '/website', async (ctx, req) => {
    need(ctx, 'website.manage'); const cid = ctx.company.id, s = siteOf(cid, true), b = await readJson(req, 6e6), t = nowIso(), ch = {};
    if (b.draft !== undefined) { D.run('UPDATE web_sites SET draft_json=?, updated_by=?, updated_at=? WHERE company_id=?', JSON.stringify(clean(b.draft || {})), ctx.user.id, t, cid); ch.draft = 1; }
    if (b.slug !== undefined && b.slug !== s.slug) {
      const slug = String(b.slug || '').trim().toLowerCase(); if (!slugOk(slug)) fail(400, 'Endereço inválido: 3 a 40 letras minúsculas, números e hífens (alguns nomes são reservados)');
      if (D.get('SELECT 1 FROM web_sites WHERE slug=? AND company_id<>?', slug, cid)) fail(409, 'Esse endereço já está em uso por outra empresa');
      D.run('UPDATE web_sites SET slug=?, updated_at=? WHERE company_id=?', slug, t, cid); ch.slug = slug;
    }
    if (b.crm_enabled !== undefined) { D.run('UPDATE web_sites SET crm_enabled=?, updated_at=? WHERE company_id=?', b.crm_enabled ? 1 : 0, t, cid); ch.crm_enabled = !!b.crm_enabled; }
    if (b.custom_domain !== undefined) {
      const d = b.custom_domain ? String(b.custom_domain).trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/$/, '') : null;
      if (d && (!/^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/.test(d) || /boutbusiness\.com\.br$/.test(d))) fail(400, 'Domínio inválido (ex.: www.suaempresa.com.br)');
      D.run('UPDATE web_sites SET custom_domain=?, updated_at=? WHERE company_id=?', d, t, cid); ch.custom_domain = d;
    }
    LOG(ctx, req, 'update', 'website', cid, ch); return { ok: true };
  });
  on('GET', '/website/preview', ctx => { need(ctx, 'website.view'); const s = siteOf(ctx.company.id, false); if (!s) fail(404, 'Página ainda não criada'); return { ...pageData(ctx.company.id, JSON.parse(s.draft_json || '{}')), preview: true, slug: s.slug }; });
  on('POST', '/website/publish', async (ctx, req) => {
    need(ctx, 'website.manage'); const s = siteOf(ctx.company.id, true), d = JSON.parse(s.draft_json || '{}');
    if (!d.title) fail(400, 'Preencha o nome da página antes de publicar');
    if (!d.about && !(d.services || []).length && !(d.products || []).length) fail(400, 'Escreva a descrição ou cadastre serviços ou produtos antes de publicar');
    if (!d.whatsapp && !d.phone && !d.email && d.show_contact === false && !d.show_quote) fail(400, 'Informe pelo menos uma forma de contato antes de publicar');
    const t = nowIso(); D.run('UPDATE web_sites SET published_json=draft_json, published=1, published_at=?, published_by=?, updated_at=? WHERE company_id=?', t, ctx.user.id, t, ctx.company.id);
    LOG(ctx, req, 'publish', 'website', ctx.company.id); return { ok: true, url: `${base()}/site/${s.slug}` };
  });
  on('POST', '/website/unpublish', (ctx, req) => {
    need(ctx, 'website.manage'); D.run('UPDATE web_sites SET published=0, updated_at=? WHERE company_id=?', nowIso(), ctx.company.id);
    LOG(ctx, req, 'unpublish', 'website', ctx.company.id); return { ok: true };
  });
  on('GET', '/website/leads', (ctx, req) => {
    need(ctx, 'website.view'); const st = new URL(req.url, 'http://x').searchParams.get('status');
    return { rows: D.all(`SELECT * FROM web_leads WHERE company_id=? AND archived_at IS NULL${st === 'new' || st === 'handled' ? ' AND status=?' : ''} ORDER BY created_at DESC LIMIT 500`, ctx.company.id, ...(st === 'new' || st === 'handled' ? [st] : [])) };
  });
  on('PUT', '/website/leads/:id', async (ctx, req, P) => {
    need(ctx, 'website.manage'); const l = D.get('SELECT * FROM web_leads WHERE id=? AND company_id=? AND archived_at IS NULL', P.id, ctx.company.id); if (!l) fail(404, 'Contato não encontrado');
    const b = await readJson(req);
    if (b.archive) D.run('UPDATE web_leads SET archived_at=? WHERE id=?', nowIso(), l.id);
    else D.run('UPDATE web_leads SET status=? WHERE id=?', V.oneOf(b.status, ['new', 'handled'], 'Status'), l.id);
    LOG(ctx, req, b.archive ? 'archive' : 'status', 'web_lead', l.id); return { ok: true };
  });
  on('POST', '/website/leads/:id/crm', (ctx, req, P) => {
    need(ctx, 'website.manage', 'crm.manage'); const l = D.get('SELECT * FROM web_leads WHERE id=? AND company_id=? AND archived_at IS NULL', P.id, ctx.company.id); if (!l) fail(404, 'Contato não encontrado');
    if (!l.consent) fail(409, 'O visitante não autorizou o uso dos dados para contato comercial. Responda só ao que ele pediu.');
    if (l.crm_deal_id) fail(409, 'Este contato já está no CRM');
    const id = D.tx(() => toCrm(ctx.company.id, l, ctx.user.id)); if (!id) fail(409, 'Configure o funil do CRM primeiro');
    LOG(ctx, req, 'to_crm', 'web_lead', l.id, { deal: id }); return { deal_id: id };
  });
}
function summary(ctx) {
  const s = D.get('SELECT slug, published, published_json, draft_json FROM web_sites WHERE company_id=?', ctx.company.id);
  return { exists: !!s, published: !!(s && s.published), changed: !!(s && s.published_json !== null && s.published_json !== s.draft_json), slug: s ? s.slug : null,
    leads_new: D.get("SELECT count(*) n FROM web_leads WHERE company_id=? AND status='new' AND archived_at IS NULL", ctx.company.id).n,
    leads_30d: D.get("SELECT count(*) n FROM web_leads WHERE company_id=? AND created_at >= ?", ctx.company.id, new Date(Date.now() - 30 * 864e5).toISOString()).n };
}

module.exports = { register, publicApi, summary };
