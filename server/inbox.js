'use strict';
// BOUT Inbox: central de atendimento. Conversas com responsável, status (aberta = aguardando a empresa, pendente =
// aguardando o cliente, resolvida), etiquetas, respostas rápidas, anotações internas, histórico, distribuição
// (manual ou rodízio) e indicadores.
// Canal oficial: WhatsApp Business Cloud API (Meta). Cada empresa conecta o próprio número com as chaves dela
// (token de acesso permanente + app secret, guardados criptografados). Mensagens chegam pelo webhook público
// /api/public/inbox/whatsapp (verificação com WA_VERIFY_TOKEN e assinatura com o app secret do canal).
// Sem canal conectado, a conversa é um REGISTRO manual (telefone, presencial, e-mail externo): nada é enviado
// pelo sistema e a tela deixa isso claro. Instagram Direct: server/instagram.js (login do Instagram).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const D = require('./db');
const { fail, readJson, readBody, ipOf, rateLimit, send, V, HttpError } = require('./http');
const { can, need, companyModules } = require('./access');
const audit = require('./audit');

const ORIGINS = { whatsapp: 'WhatsApp', instagram: 'Instagram', phone: 'Telefone', in_person: 'Presencial', email: 'E-mail (registro)', other: 'Outro' };
const STATUS = { open: 'Aberta', pending: 'Aguardando cliente', resolved: 'Resolvida' };
const TONES = ['neutral', 'accent', 'success', 'warning', 'destructive'];
const WINDOW_MS = 24 * 36e5;                          // janela de atendimento do WhatsApp
const TZ = -3 * 36e5;
const today = () => new Date(Date.now() + TZ).toISOString().slice(0, 10);
const graphBase = () => (process.env.WA_GRAPH_URL || 'https://graph.facebook.com/v21.0').replace(/\/$/, '');
const digits = s => String(s || '').replace(/\D/g, '');

/* ---------- criptografia das chaves do canal (AES-256-GCM, chave derivada de APP_KEY) ---------- */
let KEY = null;
function key() {
  if (KEY) return KEY;
  let base = process.env.APP_KEY ? Buffer.from(process.env.APP_KEY) : null;
  if (!base) {                                        // ambiente local sem APP_KEY: chave aleatória na pasta de dados
    const dir = process.env.DATA_DIR || path.join(__dirname, '..', 'data'), f = path.join(dir, 'inbox.key');
    try { base = fs.readFileSync(f); }
    catch (_) { fs.mkdirSync(dir, { recursive: true }); try { fs.writeFileSync(f, crypto.randomBytes(32), { mode: 0o600, flag: 'wx' }); } catch (e) { if (e.code !== 'EEXIST') throw e; } base = fs.readFileSync(f); }
  }
  return (KEY = Buffer.from(crypto.hkdfSync('sha256', base, 'bout-inbox', 'channel-v1', 32)));
}
function enc(obj, aad) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key(), iv); c.setAAD(Buffer.from(aad));
  const ct = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return 'v1.' + Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64');
}
function dec(s, aad) {
  try {
    const b = Buffer.from(s.slice(3), 'base64'), d = crypto.createDecipheriv('aes-256-gcm', key(), b.subarray(0, 12)); d.setAAD(Buffer.from(aad)); d.setAuthTag(b.subarray(12, 28));
    return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'));
  } catch (_) { return null; }
}
const secretsOf = ch => dec(ch.secret_enc, 'ibx:' + ch.id);

/* ---------- WhatsApp Cloud API ---------- */
async function graph(p, token, opt = {}) {
  let r;
  try { r = await fetch(graphBase() + p, { ...opt, headers: { authorization: `Bearer ${token}`, ...(opt.body ? { 'content-type': 'application/json' } : {}) }, signal: AbortSignal.timeout(15000) }); }
  catch (_) { throw new HttpError(502, 'Não foi possível falar com o WhatsApp (Meta). Tente de novo em instantes.'); }
  let j = {}; try { j = await r.json(); } catch (_) {}
  if (!r.ok) throw new HttpError(502, `WhatsApp recusou: ${String((j.error && (j.error.error_user_msg || j.error.message)) || r.status).slice(0, 200)}`);
  return j;
}
async function sendWhatsApp(ch, to, text) {
  const s = secretsOf(ch); if (!s) throw new HttpError(409, 'As chaves deste canal não abrem mais. Conecte o WhatsApp de novo.');
  const j = await graph(`/${encodeURIComponent(ch.phone_number_id)}/messages`, s.token, { method: 'POST', body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to: digits(to), type: 'text', text: { preview_url: false, body: text } }) });
  return (j.messages && j.messages[0] && j.messages[0].id) || null;
}
// Pergunta com opções para tocar: até 3 opções curtas viram botões; até 10 viram lista ("Ver opções").
// Opção longa demais para a lista vai abreviada no título e inteira na descrição (a resposta volta inteira).
const cut = (s, n) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);
function optionsPayload(text, options) {
  const ops = options.map(o => String(o).replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, 10);
  if (ops.length < 2) return null;
  const body = { text: String(text).slice(0, 1024) };
  if (ops.length <= 3 && ops.every(o => o.length <= 20)) return { type: 'button', body, action: { buttons: ops.map((o, i) => ({ type: 'reply', reply: { id: 'op' + (i + 1), title: o } })) } };
  return { type: 'list', body, action: { button: 'Ver opções', sections: [{ title: 'Opções', rows: ops.map((o, i) => ({ id: 'op' + (i + 1), title: cut(o, 24), ...(o.length > 24 ? { description: cut(o, 72) } : {}) })) }] } };
}
async function sendWhatsAppOptions(ch, to, text, options) {
  const s = secretsOf(ch); if (!s) throw new HttpError(409, 'As chaves deste canal não abrem mais. Conecte o WhatsApp de novo.');
  const interactive = optionsPayload(text, options); if (!interactive) return sendWhatsApp(ch, to, text);
  const j = await graph(`/${encodeURIComponent(ch.phone_number_id)}/messages`, s.token, { method: 'POST', body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to: digits(to), type: 'interactive', interactive }) });
  return (j.messages && j.messages[0] && j.messages[0].id) || null;
}
// Resposta tocada pelo cliente: o título (ou a descrição inteira quando o título foi abreviado)
const pickedReply = it => { const b = it.button_reply, l = it.list_reply; if (b) return b.title; if (!l) return null; return l.description && String(l.title).endsWith('…') ? l.description : l.title; };
// Envio pelo canal da conversa (WhatsApp ou Instagram Direct)
const IG = () => require('./instagram');
const sendText = (ch, to, text) => (ch.kind === 'instagram' ? IG().sendText(ch, to, text) : sendWhatsApp(ch, to, text));
const sendOptions = (ch, to, text, options) => (ch.kind === 'instagram' ? IG().sendOptions(ch, to, text, options) : sendWhatsAppOptions(ch, to, text, options));
const KIND = { whatsapp: 'WhatsApp', instagram: 'Instagram' };

/* ---------- apoio ---------- */
const notify = (cid, uid, n) => D.run('INSERT OR IGNORE INTO notifications (id, company_id, user_id, kind, title, body, link, dedupe_key, created_at) VALUES (?,?,?,?,?,?,?,?,?)', D.uuid(), cid, uid, 'inbox', n.title, n.body || null, n.link || null, n.dedupe || null, D.now());
const activeMember = (cid, uid) => !!uid && !!D.get("SELECT 1 FROM memberships WHERE company_id=? AND user_id=? AND status='active'", cid, uid);
const managers = cid => D.all("SELECT m.user_id FROM memberships m JOIN roles r ON r.id=m.role_id WHERE m.company_id=? AND m.status='active' AND r.key IN ('owner','admin','manager')", cid).map(r => r.user_id);
const settingsOf = cid => D.get('SELECT * FROM ibx_settings WHERE company_id=?', cid) || { company_id: cid, distribution: 'manual', agents_json: '[]', last_agent_user_id: null };
const addMsg = (cid, conv, m) => {
  const id = D.uuid(), t = m.at || D.now();
  D.run('INSERT INTO ibx_messages (id, company_id, conversation_id, direction, body, author_user_id, external_id, delivery, error, by_ai, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    id, cid, conv, m.direction, String(m.body).slice(0, 4096), m.author || null, m.external_id || null, m.delivery || 'none', m.error || null, m.by_ai ? 1 : 0, t);
  return id;
};
const event = (cid, conv, uid, text) => addMsg(cid, conv, { direction: 'event', body: text, author: uid });
const preview = s => String(s).replace(/\s+/g, ' ').slice(0, 120);
// Próximo atendente do rodízio (só quem continua ativo na empresa)
function nextAgent(cid) {
  const s = settingsOf(cid); if (s.distribution !== 'round_robin') return null;
  const list = JSON.parse(s.agents_json || '[]').filter(u => activeMember(cid, u)); if (!list.length) return null;
  const i = list.indexOf(s.last_agent_user_id), u = list[(i + 1) % list.length];
  D.run('UPDATE ibx_settings SET last_agent_user_id=? WHERE company_id=?', u, cid);
  return u;
}
// Cliente com o mesmo telefone (últimos 10 dígitos) ou e-mail
function matchCustomer(cid, handle) {
  if (!handle) return null;
  if (handle.includes('@')) { const c = D.get('SELECT id FROM customers WHERE company_id=? AND archived_at IS NULL AND lower(email)=?', cid, handle.toLowerCase()); return c ? c.id : null; }
  const d = digits(handle).slice(-10); if (d.length < 8) return null;
  const c = D.all('SELECT id, phone FROM customers WHERE company_id=? AND archived_at IS NULL AND phone IS NOT NULL', cid).find(x => digits(x.phone).slice(-10) === d);
  return c ? c.id : null;
}
function warnNew(cid, conv, who, text) {
  const to = conv.assignee_user_id && activeMember(cid, conv.assignee_user_id) ? [conv.assignee_user_id] : managers(cid);
  const hour = new Date().toISOString().slice(0, 13);
  for (const u of to) notify(cid, u, { title: `Nova mensagem de ${who}`, body: preview(text), link: '#/atendimento?c=' + conv.id, dedupe: `ibx:${conv.id}:${u}:${hour}` });
}

/* ---------- webhook público do WhatsApp ---------- */
function receive(ch, value, contacts) {
  const cid = ch.company_id;
  if (!companyModules(cid).active.has('inbox')) return;
  const touched = new Set();                         // conversas com mensagem nova: o funcionário IA responde depois
  for (const m of value.messages || []) {
    if (!m || !m.from || !m.id) continue;
    if (D.get('SELECT 1 FROM ibx_messages WHERE company_id=? AND external_id=?', cid, m.id)) continue; // reenvio da Meta
    const handle = digits(m.from), prof = (contacts.find(c => c.wa_id === m.from) || {}).profile || {};
    const name = String(prof.name || '+' + handle).slice(0, 120);
    const T = { text: () => (m.text || {}).body, image: () => `[imagem]${(m.image || {}).caption ? ' ' + m.image.caption : ''}`, video: () => `[vídeo]${(m.video || {}).caption ? ' ' + m.video.caption : ''}`,
      audio: () => '[áudio]', document: () => `[documento]${(m.document || {}).filename ? ' ' + m.document.filename : ''}`, sticker: () => '[figurinha]',
      location: () => `[localização] ${(m.location || {}).name || ''} ${(m.location || {}).latitude || ''},${(m.location || {}).longitude || ''}`.trim(),
      button: () => (m.button || {}).text, interactive: () => pickedReply(m.interactive || {}), reaction: () => `[reação] ${(m.reaction || {}).emoji || ''}` };
    const body = ((T[m.type] || (() => `[${m.type || 'mensagem'}] (abra o WhatsApp para ver)`))() || `[${m.type}]`).slice(0, 4096);
    const at = m.timestamp && /^\d+$/.test(m.timestamp) ? new Date(Number(m.timestamp) * 1000).toISOString() : D.now();
    D.tx(() => {
      let conv = D.get("SELECT * FROM ibx_conversations WHERE company_id=? AND channel_id=? AND contact_handle=? AND archived_at IS NULL AND status<>'resolved' ORDER BY last_message_at DESC LIMIT 1", cid, ch.id, handle);
      const t = D.now();
      if (!conv) {
        const id = D.uuid(), assignee = nextAgent(cid);
        D.run("INSERT INTO ibx_conversations (id, company_id, channel_id, origin, contact_name, contact_handle, customer_id, assignee_user_id, status, unread, last_message_at, last_inbound_at, last_preview, created_at, updated_at) VALUES (?,?,?,'whatsapp',?,?,?,?,'open',0,?,?,?,?,?)",
          id, cid, ch.id, name, handle, matchCustomer(cid, handle), assignee, at, at, preview(body), t, t);
        conv = D.get('SELECT * FROM ibx_conversations WHERE id=?', id);
        if (assignee) event(cid, id, null, `Distribuída automaticamente (rodízio)`);
      }
      addMsg(cid, conv.id, { direction: 'in', body, external_id: m.id, delivery: 'received', at });
      // Cliente respondeu: o follow-up marcado não é mais necessário
      D.run("UPDATE ibx_conversations SET status='open', unread=unread+1, last_message_at=?, last_inbound_at=?, last_preview=?, contact_name=CASE WHEN contact_name LIKE '+%' THEN ? ELSE contact_name END, followup_at=NULL, updated_at=? WHERE id=?",
        at, at, preview(body), name, t, conv.id);
      // Com o funcionário IA atendendo, a equipe só é avisada quando ele passar a conversa para uma pessoa
      if (conv.ai_paused || !require('./agent').activeFor(cid)) warnNew(cid, conv, name, body);
      touched.add(conv.id);
    });
  }
  for (const id of touched) require('./agent').onInbound(cid, id);
  const ORDER = { sent: 1, delivered: 2, read: 3 };
  for (const s of value.statuses || []) {
    if (!s || !s.id) continue;
    const msg = D.get("SELECT id, delivery FROM ibx_messages WHERE company_id=? AND external_id=? AND direction='out'", cid, s.id); if (!msg) continue;
    if (s.status === 'failed') { const e = ((s.errors || [])[0] || {}); D.run("UPDATE ibx_messages SET delivery='failed', error=? WHERE id=?", String(e.title || e.message || 'Falha na entrega').slice(0, 300), msg.id); }
    else if (ORDER[s.status] && ORDER[s.status] > (ORDER[msg.delivery] || 0)) D.run('UPDATE ibx_messages SET delivery=? WHERE id=?', s.status, msg.id);
  }
}
async function webhook(req, res) {
  if (req.method === 'GET') {                         // verificação do endereço pela Meta
    const q = Object.fromEntries(new URL(req.url, 'http://x').searchParams), tok = process.env.WA_VERIFY_TOKEN || '';
    const ok = q['hub.mode'] === 'subscribe' && tok && typeof q['hub.verify_token'] === 'string' && q['hub.verify_token'].length === tok.length && crypto.timingSafeEqual(Buffer.from(q['hub.verify_token']), Buffer.from(tok));
    res.writeHead(ok ? 200 : 403, { 'content-type': 'text/plain' }); return res.end(ok ? String(q['hub.challenge'] || '') : 'forbidden');
  }
  if (req.method !== 'POST') return send(res, 405, { erro: 'Método não permitido' });
  rateLimit('ibxhook:' + ipOf(req), 600, 6e4);
  const raw = await readBody(req, 1e6);
  let b; try { b = JSON.parse(raw || '{}'); } catch (_) { return send(res, 400, { erro: 'JSON inválido' }); }
  const sig = String(req.headers['x-hub-signature-256'] || '');
  for (const en of b.entry || []) for (const c of en.changes || []) {
    const v = c && c.value; if (!v || !v.metadata || !v.metadata.phone_number_id) continue;
    const ch = D.get("SELECT * FROM ibx_channels WHERE kind='whatsapp' AND phone_number_id=? AND archived_at IS NULL", String(v.metadata.phone_number_id)); if (!ch) continue;
    const s = secretsOf(ch); if (!s || !s.app_secret) continue;
    const exp = 'sha256=' + crypto.createHmac('sha256', s.app_secret).update(raw).digest('hex');
    if (sig.length !== exp.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(exp))) { console.error('[inbox] assinatura inválida para o canal', ch.id); continue; }
    try { receive(ch, v, v.contacts || []); } catch (e) { console.error('[inbox] webhook', e.message); }
  }
  return send(res, 200, { ok: true });
}

/* ---------- consultas ---------- */
const convOf = (ctx, id) => { const c = D.get('SELECT * FROM ibx_conversations WHERE id=? AND company_id=? AND archived_at IS NULL', id, ctx.company.id); if (!c) fail(404, 'Conversa não encontrada'); return c; };
const tagsOf = ids => {
  const out = new Map(ids.map(i => [i, []])); if (!ids.length) return out;
  for (const r of D.all(`SELECT ct.conversation_id, t.id, t.name, t.tone FROM ibx_conversation_tags ct JOIN ibx_tags t ON t.id=ct.tag_id WHERE t.archived_at IS NULL AND ct.conversation_id IN (${ids.map(() => '?').join(',')}) ORDER BY t.name`, ...ids)) out.get(r.conversation_id).push({ id: r.id, name: r.name, tone: r.tone });
  return out;
};
const pubChannel = c => ({ id: c.id, kind: c.kind, name: c.name, phone_number_id: c.phone_number_id, waba_id: c.waba_id, display_phone: c.display_phone, status: c.status, last_error: c.last_error, created_at: c.created_at });
const windowOpen = c => !!c.last_inbound_at && Date.now() - Date.parse(c.last_inbound_at) < WINDOW_MS;
const shape = c => ({ ...c, origin_label: ORIGINS[c.origin], status_label: STATUS[c.status], channel_name: c.channel_name || null,
  can_send: !!c.channel_id && c.channel_status === 'active' && windowOpen(c), window_ends_at: c.last_inbound_at ? new Date(Date.parse(c.last_inbound_at) + WINDOW_MS).toISOString() : null });
const listSql = `SELECT c.*, u.name assignee, cu.name customer, ch.name channel_name, ch.status channel_status FROM ibx_conversations c LEFT JOIN users u ON u.id=c.assignee_user_id
  LEFT JOIN customers cu ON cu.id=c.customer_id LEFT JOIN ibx_channels ch ON ch.id=c.channel_id WHERE c.company_id=? AND c.archived_at IS NULL`;

function summary(ctx) {
  const cid = ctx.company.id, n = (w, ...a) => D.get(`SELECT count(*) n FROM ibx_conversations WHERE company_id=? AND archived_at IS NULL AND ${w}`, cid, ...a).n;
  return { open: n("status='open'"), pending: n("status='pending'"), unassigned: n("status<>'resolved' AND assignee_user_id IS NULL"), mine: n("status<>'resolved' AND assignee_user_id=?", ctx.user.id),
    unread: n("status<>'resolved' AND unread>0"), resolved_today: n("status='resolved' AND date(resolved_at,'-3 hours')=?", today()),
    channels: D.get("SELECT count(*) n FROM ibx_channels WHERE company_id=? AND archived_at IS NULL AND status='active'", cid).n };
}
// Indicadores do período (datas no horário de Brasília); tempos em minutos
function report(cid, de, ate) {
  const a = [cid, de, ate], P = "c.company_id=? AND c.archived_at IS NULL AND date(c.created_at,'-3 hours') BETWEEN ? AND ?";
  const mins = (x, y) => `(julianday(${x})-julianday(${y}))*1440`;
  const tot = D.get(`SELECT count(*) n, sum(c.status='resolved') resolved, avg(CASE WHEN c.first_response_at IS NOT NULL THEN ${mins('c.first_response_at', 'c.created_at')} END) frt,
    avg(CASE WHEN c.resolved_at IS NOT NULL THEN ${mins('c.resolved_at', 'c.created_at')} END) res FROM ibx_conversations c WHERE ${P}`, ...a);
  const r1 = v => (v === null || v === undefined ? null : Math.round(v));
  return { de, ate, conversations: tot.n, resolved: tot.resolved || 0, first_response_min: r1(tot.frt), resolution_min: r1(tot.res),
    messages: D.get("SELECT sum(direction='in') received, sum(direction='out') answered, sum(direction='note') notes FROM ibx_messages WHERE company_id=? AND date(created_at,'-3 hours') BETWEEN ? AND ?", ...a),
    by_agent: D.all(`SELECT COALESCE(u.name,'Sem responsável') agent, count(*) conversations, sum(c.status='resolved') resolved, avg(CASE WHEN c.first_response_at IS NOT NULL THEN ${mins('c.first_response_at', 'c.created_at')} END) frt
      FROM ibx_conversations c LEFT JOIN users u ON u.id=c.assignee_user_id WHERE ${P} GROUP BY c.assignee_user_id ORDER BY conversations DESC`, ...a).map(x => ({ ...x, resolved: x.resolved || 0, frt: r1(x.frt) })),
    by_origin: D.all(`SELECT c.origin, count(*) conversations FROM ibx_conversations c WHERE ${P} GROUP BY c.origin ORDER BY conversations DESC`, ...a).map(x => ({ ...x, label: ORIGINS[x.origin] })),
    by_tag: D.all(`SELECT t.name, t.tone, count(*) conversations FROM ibx_conversation_tags ct JOIN ibx_tags t ON t.id=ct.tag_id JOIN ibx_conversations c ON c.id=ct.conversation_id WHERE ${P} GROUP BY t.id ORDER BY conversations DESC`, ...a) };
}

function register(on) {
  const LOG = (ctx, req, action, entity, id, changes) => audit.log({ companyId: ctx.company.id, userId: ctx.user.id, action, entity, entityId: id, changes, ip: ipOf(req) });
  const qs = req => Object.fromEntries(new URL(req.url, 'http://x').searchParams);
  const members = cid => D.all("SELECT u.id, u.name FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.company_id=? AND m.status='active' ORDER BY u.name COLLATE NOCASE", cid);

  on('GET', '/inbox', ctx => {
    need(ctx, 'inbox.view'); const cid = ctx.company.id, s = settingsOf(cid);
    return { summary: summary(ctx), origins: ORIGINS, statuses: STATUS, tones: TONES,
      channels: D.all('SELECT * FROM ibx_channels WHERE company_id=? AND archived_at IS NULL ORDER BY created_at', cid).map(pubChannel),
      tags: D.all('SELECT id, name, tone FROM ibx_tags WHERE company_id=? AND archived_at IS NULL ORDER BY name COLLATE NOCASE', cid),
      quick_replies: D.all('SELECT id, shortcut, body FROM ibx_quick_replies WHERE company_id=? AND archived_at IS NULL ORDER BY shortcut COLLATE NOCASE', cid),
      settings: { distribution: s.distribution, agents: JSON.parse(s.agents_json || '[]') }, users: members(cid),
      webhook: { url: `${(process.env.PUBLIC_URL || '').replace(/\/$/, '')}/api/public/inbox/whatsapp`, verify_token_set: !!process.env.WA_VERIFY_TOKEN },
      instagram: IG().status(), whatsapp_login: require('./whatsapp-login').status(),
      agent: require('./agent').activeFor(cid),
      can: { reply: can(ctx, 'inbox.reply'), manage: can(ctx, 'inbox.manage'), customers: can(ctx, 'customers.view') } };
  });

  on('GET', '/inbox/conversations', (ctx, req) => {
    need(ctx, 'inbox.view'); const cid = ctx.company.id, q = qs(req), w = [], a = [cid];
    if (q.status && STATUS[q.status]) { w.push('c.status=?'); a.push(q.status); } else if (q.status !== 'all') w.push("c.status<>'resolved'");
    if (q.who === 'mine') { w.push('c.assignee_user_id=?'); a.push(ctx.user.id); } else if (q.who === 'unassigned') w.push('c.assignee_user_id IS NULL');
    if (q.tag) { w.push('EXISTS (SELECT 1 FROM ibx_conversation_tags ct WHERE ct.conversation_id=c.id AND ct.tag_id=?)'); a.push(q.tag); }
    if (q.q) { const s = '%' + String(q.q).slice(0, 60).replace(/[%_]/g, '') + '%'; w.push('(c.contact_name LIKE ? OR c.contact_handle LIKE ? OR c.subject LIKE ?)'); a.push(s, s, s); }
    const rows = D.all(`${listSql}${w.length ? ' AND ' + w.join(' AND ') : ''} ORDER BY c.last_message_at DESC LIMIT 300`, ...a), T = tagsOf(rows.map(r => r.id));
    return { rows: rows.map(r => ({ ...shape(r), tags: T.get(r.id) })) };
  });

  on('GET', '/inbox/conversations/:id', (ctx, req, P) => {
    need(ctx, 'inbox.view'); const c = convOf(ctx, P.id);
    if (c.unread && can(ctx, 'inbox.reply')) D.run('UPDATE ibx_conversations SET unread=0 WHERE id=?', c.id);
    const row = D.get(listSql + ' AND c.id=?', ctx.company.id, c.id);
    return { conversation: { ...shape(row), tags: tagsOf([c.id]).get(c.id) },
      messages: D.all('SELECT m.id, m.direction, m.body, m.delivery, m.error, m.by_ai, m.created_at, u.name author FROM ibx_messages m LEFT JOIN users u ON u.id=m.author_user_id WHERE m.conversation_id=? AND m.company_id=? ORDER BY m.created_at, m.rowid LIMIT 2000', c.id, ctx.company.id),
      history: D.all("SELECT id, status, subject, last_preview, created_at FROM ibx_conversations WHERE company_id=? AND archived_at IS NULL AND id<>? AND ((customer_id IS NOT NULL AND customer_id=?) OR (contact_handle IS NOT NULL AND contact_handle=?)) ORDER BY created_at DESC LIMIT 20",
        ctx.company.id, c.id, c.customer_id, c.contact_handle).map(h => ({ ...h, status_label: STATUS[h.status] })) };
  });

  // Registro manual de atendimento (telefone, presencial, e-mail recebido fora do sistema)
  on('POST', '/inbox/conversations', async (ctx, req) => {
    need(ctx, 'inbox.reply'); const cid = ctx.company.id, b = await readJson(req);
    const origin = V.oneOf(b.origin, ['phone', 'in_person', 'email', 'other'], 'Origem');
    const name = V.str(b.contact_name, { name: 'Nome do contato', max: 120, required: true });
    let handle = V.str(b.contact_handle, { name: 'Telefone ou e-mail', max: 160 });
    if (handle && !handle.includes('@')) handle = digits(handle) || null;
    let customer = b.customer_id || null;
    if (customer && !D.get('SELECT 1 FROM customers WHERE id=? AND company_id=? AND archived_at IS NULL', customer, cid)) fail(400, 'Cliente não encontrado');
    if (!customer) customer = matchCustomer(cid, handle);
    const subject = V.str(b.subject, { name: 'Assunto', max: 160 }), body = V.str(b.body, { name: 'O que o cliente pediu', max: 4000, required: true });
    let assignee = b.assignee_user_id || null; if (assignee && !activeMember(cid, assignee)) fail(400, 'Responsável inválido');
    const id = D.uuid(), t = D.now();
    D.tx(() => {
      if (!assignee) assignee = nextAgent(cid) || ctx.user.id;
      D.run("INSERT INTO ibx_conversations (id, company_id, channel_id, origin, contact_name, contact_handle, customer_id, subject, assignee_user_id, status, last_message_at, last_preview, created_by, created_at, updated_at) VALUES (?,?,NULL,?,?,?,?,?,?,'open',?,?,?,?,?)",
        id, cid, origin, name, handle, customer, subject, assignee, t, preview(body), ctx.user.id, t, t);
      addMsg(cid, id, { direction: 'in', body, author: ctx.user.id, delivery: 'recorded', at: t });
      if (assignee !== ctx.user.id) notify(cid, assignee, { title: 'Novo atendimento para você', body: `${name}${subject ? ' · ' + subject : ''}`, link: '#/atendimento?c=' + id, dedupe: 'ibx:new:' + id });
    });
    LOG(ctx, req, 'create', 'inbox_conversation', id, { origin }); return { id };
  });

  on('PUT', '/inbox/conversations/:id', async (ctx, req, P) => {
    need(ctx, 'inbox.reply'); const cid = ctx.company.id, c = convOf(ctx, P.id), b = await readJson(req), t = D.now(), ch = {};
    D.tx(() => {
      if (b.status !== undefined && b.status !== c.status) {
        const s = V.oneOf(b.status, Object.keys(STATUS), 'Status');
        D.run('UPDATE ibx_conversations SET status=?, resolved_at=?, updated_at=? WHERE id=?', s, s === 'resolved' ? t : null, t, c.id);
        event(cid, c.id, ctx.user.id, `Status: ${STATUS[s]}`); ch.status = s;
      }
      if (b.assignee_user_id !== undefined && (b.assignee_user_id || null) !== c.assignee_user_id) {
        const u = b.assignee_user_id || null; if (u && !activeMember(cid, u)) fail(400, 'Responsável inválido');
        D.run('UPDATE ibx_conversations SET assignee_user_id=?, updated_at=? WHERE id=?', u, t, c.id);
        const nm = u ? D.get('SELECT name FROM users WHERE id=?', u).name : null;
        event(cid, c.id, ctx.user.id, u ? (u === ctx.user.id ? `${nm} assumiu o atendimento` : `Transferida para ${nm}`) : 'Sem responsável');
        if (u && u !== ctx.user.id) notify(cid, u, { title: 'Atendimento transferido para você', body: c.contact_name, link: '#/atendimento?c=' + c.id, dedupe: `ibx:tr:${c.id}:${t}` });
        ch.assignee = u;
      }
      if (b.customer_id !== undefined) {
        const cu = b.customer_id || null; if (cu && !D.get('SELECT 1 FROM customers WHERE id=? AND company_id=? AND archived_at IS NULL', cu, cid)) fail(400, 'Cliente não encontrado');
        D.run('UPDATE ibx_conversations SET customer_id=?, updated_at=? WHERE id=?', cu, t, c.id); ch.customer = cu;
      }
      if (b.subject !== undefined) { D.run('UPDATE ibx_conversations SET subject=?, updated_at=? WHERE id=?', V.str(b.subject, { name: 'Assunto', max: 160 }), t, c.id); ch.subject = 1; }
      if (b.contact_name !== undefined) { D.run('UPDATE ibx_conversations SET contact_name=?, updated_at=? WHERE id=?', V.str(b.contact_name, { name: 'Nome do contato', max: 120, required: true }), t, c.id); ch.contact = 1; }
      if (Array.isArray(b.tags)) {
        const ids = [...new Set(b.tags.map(String))].slice(0, 20);
        for (const tg of ids) if (!D.get('SELECT 1 FROM ibx_tags WHERE id=? AND company_id=? AND archived_at IS NULL', tg, cid)) fail(400, 'Etiqueta não encontrada');
        D.run('DELETE FROM ibx_conversation_tags WHERE conversation_id=?', c.id);
        for (const tg of ids) D.run('INSERT INTO ibx_conversation_tags (company_id, conversation_id, tag_id) VALUES (?,?,?)', cid, c.id, tg);
        ch.tags = ids.length;
      }
      if (b.archive) { D.run('UPDATE ibx_conversations SET archived_at=?, updated_at=? WHERE id=?', t, t, c.id); ch.archive = 1; }
    });
    LOG(ctx, req, 'update', 'inbox_conversation', c.id, ch); return { ok: true };
  });

  // Resposta ao cliente (WhatsApp de verdade ou registro manual) ou anotação interna
  on('POST', '/inbox/conversations/:id/messages', async (ctx, req, P) => {
    need(ctx, 'inbox.reply'); const cid = ctx.company.id, c = convOf(ctx, P.id), b = await readJson(req), t = D.now();
    const kind = V.oneOf(b.kind, ['reply', 'note'], 'Tipo', 'reply'), body = V.str(b.body, { name: 'Mensagem', max: kind === 'reply' && c.channel_id ? 4096 : 4000, required: true });
    if (kind === 'note') { const id = addMsg(cid, c.id, { direction: 'note', body, author: ctx.user.id }); D.run('UPDATE ibx_conversations SET updated_at=? WHERE id=?', t, c.id); LOG(ctx, req, 'note', 'inbox_conversation', c.id); return { id }; }
    let delivery = 'recorded', external = null;
    if (c.channel_id) {
      const ch = D.get('SELECT * FROM ibx_channels WHERE id=? AND company_id=?', c.channel_id, cid);
      const k = KIND[(ch && ch.kind) || 'whatsapp'];
      if (!ch || ch.archived_at || ch.status !== 'active') fail(409, `O canal do ${k} desta conversa está desconectado. Conecte de novo em Atendimento › Configurar.`);
      if (!windowOpen(c)) fail(409, `Já passaram 24 horas da última mensagem do cliente. Pelas regras do ${k}, só é possível responder depois que ele escrever de novo.`);
      external = await sendText(ch, c.contact_handle, body); delivery = 'sent';
    }
    const id = D.tx(() => {
      const mid = addMsg(cid, c.id, { direction: 'out', body, author: ctx.user.id, external_id: external, delivery });
      D.run(`UPDATE ibx_conversations SET status=CASE WHEN status='resolved' THEN status ELSE 'pending' END, first_response_at=COALESCE(first_response_at, ?), assignee_user_id=COALESCE(assignee_user_id, ?), unread=0, last_message_at=?, last_preview=?, updated_at=? WHERE id=?`,
        t, ctx.user.id, t, preview(body), t, c.id);
      // Uma pessoa respondeu pelo canal: o funcionário IA para nesta conversa (dá para devolver depois)
      if (c.channel_id && !c.ai_paused && require('./agent').activeFor(cid)) {
        D.run("UPDATE ibx_conversations SET ai_paused=1, ai_note=?, ai_paused_by='human', ai_paused_at=? WHERE id=?", `${ctx.user.name} assumiu a conversa`, D.now(), c.id);
        event(cid, c.id, ctx.user.id, `Funcionário IA pausado: ${ctx.user.name} assumiu a conversa`);
      }
      return mid;
    });
    LOG(ctx, req, 'reply', 'inbox_conversation', c.id, { delivery }); return { id, delivery };
  });

  /* ----- canais (WhatsApp Business Cloud API) ----- */
  const chOf = (ctx, id) => { const c = D.get('SELECT * FROM ibx_channels WHERE id=? AND company_id=? AND archived_at IS NULL', id, ctx.company.id); if (!c) fail(404, 'Canal não encontrado'); return c; };
  // cur: chaves já salvas do canal; campo de chave em branco mantém a atual
  const readKeys = (b, cur) => {
    const phone = V.str(b.phone_number_id, { name: 'Identificação do número de telefone', max: 40, required: true });
    if (!/^\d{5,40}$/.test(phone)) fail(400, 'Identificação do número de telefone: só números (copie do painel da Meta)');
    const waba = V.str(b.waba_id, { name: 'Identificação da conta do WhatsApp Business', max: 40 }); if (waba && !/^\d{5,40}$/.test(waba)) fail(400, 'Identificação da conta do WhatsApp Business: só números');
    const token = V.str(b.access_token, { name: 'Token de acesso', max: 1000, required: !cur }) || cur.token, secret = V.str(b.app_secret, { name: 'Chave secreta do aplicativo (App Secret)', max: 200, required: !cur }) || cur.app_secret;
    if (/\s/.test(token) || token.length < 20) fail(400, 'Token de acesso inválido');
    if (!/^[A-Za-z0-9]{16,200}$/.test(secret)) fail(400, 'Chave secreta do aplicativo inválida');
    return { phone, waba, token, secret };
  };
  const check = async (phone, token) => { const j = await graph(`/${encodeURIComponent(phone)}?fields=display_phone_number,verified_name`, token); return `${j.verified_name || 'WhatsApp'}${j.display_phone_number ? ' · ' + j.display_phone_number : ''}`; };
  // liga o envio das mensagens recebidas da conta (WABA) para o webhook do app; sem isso a Meta não avisa o BOUT
  const subscribe = async (waba, token) => {
    if (!waba) return;
    try { await graph(`/${encodeURIComponent(waba)}/subscribed_apps`, token, { method: 'POST' }); }
    catch (e) { throw new HttpError(502, 'A Meta não ligou o recebimento de mensagens desta conta. ' + String(e.message).replace(/^WhatsApp recusou: /, 'Motivo: ')); }
  };
  on('POST', '/inbox/channels', async (ctx, req) => {
    need(ctx, 'inbox.manage'); const cid = ctx.company.id, b = await readJson(req), k = readKeys(b);
    const name = V.str(b.name, { name: 'Nome do canal', max: 80 }) || 'WhatsApp';
    if (D.get('SELECT 1 FROM ibx_channels WHERE phone_number_id=? AND archived_at IS NULL', k.phone)) fail(409, 'Este número já está conectado ao BOUT');
    const display = await check(k.phone, k.token); await subscribe(k.waba, k.token); const id = D.uuid(), t = D.now();
    D.run("INSERT INTO ibx_channels (id, company_id, kind, name, phone_number_id, waba_id, display_phone, secret_enc, status, created_by, created_at, updated_at) VALUES (?,?,'whatsapp',?,?,?,?,?,'active',?,?,?)",
      id, cid, name, k.phone, k.waba, display, enc({ token: k.token, app_secret: k.secret }, 'ibx:' + id), ctx.user.id, t, t);
    LOG(ctx, req, 'create', 'inbox_channel', id, { phone_number_id: k.phone }); return { id, display_phone: display };
  });
  on('PUT', '/inbox/channels/:id', async (ctx, req, P) => {
    need(ctx, 'inbox.manage'); const c = chOf(ctx, P.id), b = await readJson(req), t = D.now();
    if (b.archive) { D.run("UPDATE ibx_channels SET archived_at=?, status='disconnected', updated_at=? WHERE id=?", t, t, c.id); LOG(ctx, req, 'archive', 'inbox_channel', c.id); return { ok: true }; }
    if (c.kind === 'instagram') {
      if (!b.test) fail(400, 'Para trocar a conta do Instagram, desconecte e clique em Conectar Instagram de novo.');
      try { const d = await IG().check(c); D.run("UPDATE ibx_channels SET status='active', last_error=NULL, display_phone=?, updated_at=? WHERE id=?", d, t, c.id); return { ok: true, display_phone: d }; }
      catch (e) { D.run("UPDATE ibx_channels SET status='error', last_error=?, updated_at=? WHERE id=?", String(e.message).slice(0, 300), t, c.id); throw e; }
    }
    if (b.test) {
      const s = secretsOf(c); if (!s) fail(409, 'As chaves deste canal não abrem mais. Informe as chaves de novo.');
      try { const d = await check(c.phone_number_id, s.token); await subscribe(c.waba_id, s.token); D.run("UPDATE ibx_channels SET status='active', last_error=NULL, display_phone=?, updated_at=? WHERE id=?", d, t, c.id); return { ok: true, display_phone: d }; }
      catch (e) { D.run("UPDATE ibx_channels SET status='error', last_error=?, updated_at=? WHERE id=?", String(e.message).slice(0, 300), t, c.id); throw e; }
    }
    // editar: pode trocar o número (ex.: do número de teste para o oficial) e manter as chaves salvas deixando-as em branco
    const cur = (b.access_token && b.app_secret) ? null : secretsOf(c);
    if (!(b.access_token && b.app_secret) && !cur) fail(409, 'As chaves deste canal não abrem mais. Informe o token e a chave secreta de novo.');
    const k = readKeys({ ...b, phone_number_id: b.phone_number_id || c.phone_number_id }, cur);
    if (k.phone !== c.phone_number_id && D.get('SELECT 1 FROM ibx_channels WHERE phone_number_id=? AND archived_at IS NULL AND id<>?', k.phone, c.id)) fail(409, 'Este número já está conectado ao BOUT');
    const display = await check(k.phone, k.token); await subscribe(k.waba, k.token);
    D.run("UPDATE ibx_channels SET name=COALESCE(?, name), phone_number_id=?, waba_id=?, display_phone=?, secret_enc=?, status='active', last_error=NULL, updated_at=? WHERE id=?",
      V.str(b.name, { name: 'Nome do canal', max: 80 }), k.phone, k.waba, display, enc({ token: k.token, app_secret: k.secret }, 'ibx:' + c.id), t, c.id);
    LOG(ctx, req, 'update', 'inbox_channel', c.id, k.phone !== c.phone_number_id ? { phone_number_id: k.phone } : undefined); return { ok: true, display_phone: display };
  });

  /* ----- etiquetas, respostas rápidas e distribuição ----- */
  on('POST', '/inbox/tags', async (ctx, req) => {
    need(ctx, 'inbox.manage'); const b = await readJson(req), name = V.str(b.name, { name: 'Etiqueta', max: 40, required: true });
    if (D.all('SELECT name FROM ibx_tags WHERE company_id=? AND archived_at IS NULL', ctx.company.id).some(x => x.name.toLocaleLowerCase('pt-BR') === name.toLocaleLowerCase('pt-BR'))) fail(409, 'Já existe uma etiqueta com esse nome');
    const id = D.uuid(); D.run('INSERT INTO ibx_tags (id, company_id, name, tone, created_at) VALUES (?,?,?,?,?)', id, ctx.company.id, name, V.oneOf(b.tone, TONES, 'Cor', 'neutral'), D.now());
    LOG(ctx, req, 'create', 'inbox_tag', id); return { id };
  });
  on('PUT', '/inbox/tags/:id', async (ctx, req, P) => {
    need(ctx, 'inbox.manage'); const tg = D.get('SELECT * FROM ibx_tags WHERE id=? AND company_id=? AND archived_at IS NULL', P.id, ctx.company.id); if (!tg) fail(404, 'Etiqueta não encontrada');
    const b = await readJson(req);
    if (b.archive) D.run('UPDATE ibx_tags SET archived_at=? WHERE id=?', D.now(), tg.id);
    else D.run('UPDATE ibx_tags SET name=?, tone=? WHERE id=?', V.str(b.name, { name: 'Etiqueta', max: 40, required: true }), V.oneOf(b.tone, TONES, 'Cor', tg.tone), tg.id);
    LOG(ctx, req, b.archive ? 'archive' : 'update', 'inbox_tag', tg.id); return { ok: true };
  });
  on('POST', '/inbox/quick-replies', async (ctx, req) => {
    need(ctx, 'inbox.manage'); const b = await readJson(req), id = D.uuid(), t = D.now();
    D.run('INSERT INTO ibx_quick_replies (id, company_id, shortcut, body, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?)', id, ctx.company.id,
      V.str(b.shortcut, { name: 'Atalho', max: 30, required: true }), V.str(b.body, { name: 'Texto', max: 2000, required: true }), ctx.user.id, t, t);
    LOG(ctx, req, 'create', 'inbox_quick_reply', id); return { id };
  });
  on('PUT', '/inbox/quick-replies/:id', async (ctx, req, P) => {
    need(ctx, 'inbox.manage'); const q = D.get('SELECT * FROM ibx_quick_replies WHERE id=? AND company_id=? AND archived_at IS NULL', P.id, ctx.company.id); if (!q) fail(404, 'Resposta rápida não encontrada');
    const b = await readJson(req), t = D.now();
    if (b.archive) D.run('UPDATE ibx_quick_replies SET archived_at=?, updated_at=? WHERE id=?', t, t, q.id);
    else D.run('UPDATE ibx_quick_replies SET shortcut=?, body=?, updated_at=? WHERE id=?', V.str(b.shortcut, { name: 'Atalho', max: 30, required: true }), V.str(b.body, { name: 'Texto', max: 2000, required: true }), t, q.id);
    LOG(ctx, req, b.archive ? 'archive' : 'update', 'inbox_quick_reply', q.id); return { ok: true };
  });
  on('PUT', '/inbox/settings', async (ctx, req) => {
    need(ctx, 'inbox.manage'); const cid = ctx.company.id, b = await readJson(req);
    const dist = V.oneOf(b.distribution, ['manual', 'round_robin'], 'Distribuição');
    const agents = [...new Set((Array.isArray(b.agents) ? b.agents : []).map(String))].slice(0, 100);
    for (const u of agents) if (!activeMember(cid, u)) fail(400, 'Atendente inválido');
    if (dist === 'round_robin' && !agents.length) fail(400, 'Escolha pelo menos um atendente para o rodízio');
    D.run('INSERT INTO ibx_settings (company_id, distribution, agents_json, updated_at) VALUES (?,?,?,?) ON CONFLICT(company_id) DO UPDATE SET distribution=excluded.distribution, agents_json=excluded.agents_json, updated_at=excluded.updated_at',
      cid, dist, JSON.stringify(agents), D.now());
    LOG(ctx, req, 'settings', 'inbox', cid, { distribution: dist, agents: agents.length }); return { ok: true };
  });
  on('GET', '/inbox/report', (ctx, req) => {
    need(ctx, 'inbox.view'); const q = qs(req), ate = V.date(q.ate, 'Até') || today(), de = V.date(q.de, 'De') || ate.slice(0, 8) + '01';
    if (de > ate) fail(400, 'A data inicial é depois da final');
    return report(ctx.company.id, de, ate);
  });
}

// Peças usadas pelo funcionário IA (server/agent.js)
const internals = { graph, sendWhatsApp, sendWhatsAppOptions, sendText, sendOptions, enc, dec, nextAgent, secretsOf,addMsg, event, windowOpen, preview, digits, matchCustomer, notify, managers, activeMember, warnNew };
module.exports = { register, webhook, summary, report, today, ORIGINS, STATUS, internals };
