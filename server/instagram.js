'use strict';
// Instagram Direct no BOUT Inbox: API do Instagram com login do Instagram (conta Profissional: Comercial ou Criador
// de conteúdo; não precisa de Página do Facebook). A empresa clica em "Conectar Instagram", entra na conta dela no
// próprio Instagram e autoriza; o BOUT guarda só o token (criptografado) e renova sozinho antes de vencer (60 dias).
// Servidor: IG_APP_ID e IG_APP_SECRET (Meta for Developers › app › Instagram › Configuração da API com login do
// Instagram). Webhook do app: /api/public/instagram/webhook, com o mesmo token de verificação do WhatsApp
// (WA_VERIFY_TOKEN) e assinatura pela chave secreta do app do Instagram.
const crypto = require('crypto');
const D = require('./db');
const { fail, readBody, ipOf, rateLimit, send, HttpError } = require('./http');
const { need, companyModules } = require('./access');
const audit = require('./audit');
const IB = () => require('./inbox').internals;

const VER = 'v21.0';
const SCOPES = ['instagram_business_basic', 'instagram_business_manage_messages', 'instagram_business_content_publish', 'instagram_business_manage_insights'];
const base = () => (process.env.PUBLIC_URL || '').replace(/\/$/, '');
const cfg = {
  configured: () => !!(process.env.IG_APP_ID && process.env.IG_APP_SECRET),
  graph: () => (process.env.IG_GRAPH_URL || 'https://graph.instagram.com').replace(/\/$/, ''),
  oauth: () => (process.env.IG_OAUTH_URL || 'https://api.instagram.com').replace(/\/$/, ''),
  authorize: () => process.env.IG_AUTHORIZE_URL || 'https://www.instagram.com/oauth/authorize',
  redirect: () => base() + '/api/public/instagram/callback',
  webhook: () => base() + '/api/public/instagram/webhook',
};
const MAX_TEXT = 1000;                                    // limite de uma mensagem no Direct
const DAY = 864e5;

/* ---------- chamadas à API ---------- */
const errOf = j => String((j && j.error && (j.error.error_user_msg || j.error.message)) || (j && j.error_message) || '').slice(0, 200);
async function call(url, opt = {}) {
  let r;
  try { r = await fetch(url, { ...opt, signal: AbortSignal.timeout(15000) }); }
  catch (_) { throw new HttpError(502, 'Não foi possível falar com o Instagram. Tente de novo em instantes.'); }
  let j = {}; try { j = await r.json(); } catch (_) {}
  if (!r.ok || (j && j.error)) throw new HttpError(502, `Instagram recusou: ${errOf(j) || r.status}`);
  return j;
}
// Chamada com o token da conta (Authorization: Bearer)
function api(p, token, opt = {}) {
  const h = { authorization: `Bearer ${token}`, ...(opt.body ? { 'content-type': 'application/json' } : {}) };
  return call(`${cfg.graph()}/${VER}${p}`, { ...opt, headers: h });
}
const secretsOf = ch => IB().secretsOf(ch);
const tokenOf = ch => { const s = secretsOf(ch); if (!s || !s.token) throw new HttpError(409, 'O acesso a este Instagram não abre mais. Conecte o Instagram de novo.'); return s.token; };
const profile = token => api('/me?fields=user_id,username,name,account_type,followers_count,follows_count,media_count', token);

/* ---------- envio (usado pelo Atendimento e pelo funcionário IA) ---------- */
// O Direct não mostra *negrito*: tira os asteriscos. Texto longo vai em partes (até 1.000 letras cada).
const plain = s => String(s).replace(/\*([^*\n]+)\*/g, '$1');
function parts(text) {
  const out = []; let t = plain(text).trim();
  while (t.length > MAX_TEXT) { let i = t.lastIndexOf('\n', MAX_TEXT); if (i < MAX_TEXT / 2) i = t.lastIndexOf(' ', MAX_TEXT); if (i < MAX_TEXT / 2) i = MAX_TEXT; out.push(t.slice(0, i).trim()); t = t.slice(i).trim(); }
  if (t) out.push(t);
  return out;
}
async function sendText(ch, to, text) {
  const token = tokenOf(ch); let id = null;
  for (const p of parts(text)) { const j = await api('/me/messages', token, { method: 'POST', body: JSON.stringify({ recipient: { id: String(to) }, message: { text: p } }) }); id = j.message_id || id; }
  return id;
}
// Respostas rápidas do Direct: até 13 opções com até 20 letras; o "payload" leva a opção inteira de volta
async function sendOptions(ch, to, text, options) {
  const ops = options.map(o => String(o).replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, 13);
  if (ops.length < 2 || ops.some(o => o.length > 20) || plain(text).length > MAX_TEXT) throw new Error('Opções longas: vai a lista numerada');
  const j = await api('/me/messages', tokenOf(ch), { method: 'POST', body: JSON.stringify({ recipient: { id: String(to) }, message: { text: plain(text), quick_replies: ops.map(o => ({ content_type: 'text', title: o, payload: o })) } }) });
  return j.message_id || null;
}

/* ---------- token: troca, longa duração e renovação ---------- */
async function longLived(short) {
  const u = new URL(cfg.graph() + '/access_token');
  u.searchParams.set('grant_type', 'ig_exchange_token'); u.searchParams.set('client_secret', process.env.IG_APP_SECRET); u.searchParams.set('access_token', short);
  return call(u);
}
const expiresAt = j => new Date(Date.now() + (Number(j.expires_in) > 0 ? Number(j.expires_in) * 1000 : 60 * DAY)).toISOString();
function saveToken(ch, token, exp) {
  const s = secretsOf(ch) || {};
  D.run("UPDATE ibx_channels SET secret_enc=?, token_expires_at=?, status='active', last_error=NULL, updated_at=? WHERE id=?", IB().enc({ ...s, token }, 'ibx:' + ch.id), exp, D.now(), ch.id);
}
// Rotina diária: renova tokens com menos de 15 dias (o Instagram só renova tokens com mais de 24 h)
async function refreshAll() {
  if (!cfg.configured()) return 'Instagram não configurado';
  let n = 0, e = 0;
  const lim = new Date(Date.now() + 15 * DAY).toISOString(), old = new Date(Date.now() - DAY).toISOString();
  for (const ch of D.all("SELECT * FROM ibx_channels WHERE kind='instagram' AND archived_at IS NULL AND token_expires_at IS NOT NULL AND token_expires_at < ? AND updated_at < ?", lim, old)) {
    try {
      const u = new URL(cfg.graph() + '/refresh_access_token'); u.searchParams.set('grant_type', 'ig_refresh_token'); u.searchParams.set('access_token', tokenOf(ch));
      const j = await call(u); saveToken(ch, j.access_token, expiresAt(j)); n++;
    } catch (x) {
      e++; D.run("UPDATE ibx_channels SET status='error', last_error=?, updated_at=? WHERE id=?", ('Não renovou o acesso: ' + x.message).slice(0, 300), D.now(), ch.id);
    }
  }
  return `${n} token(s) do Instagram renovado(s)${e ? `, ${e} com erro` : ''}`;
}

/* ---------- conectar (OAuth) ---------- */
function connectUrl(ctx) {
  if (!cfg.configured()) fail(409, 'A conexão com o Instagram ainda não foi ativada no servidor da BOUT.');
  const state = crypto.randomBytes(24).toString('hex');
  D.run('DELETE FROM ig_oauth_states WHERE created_at < ?', new Date(Date.now() - 15 * 6e4).toISOString());
  D.run('INSERT INTO ig_oauth_states (state, company_id, user_id, created_at) VALUES (?,?,?,?)', state, ctx.company.id, ctx.user.id, D.now());
  const u = new URL(cfg.authorize());
  u.searchParams.set('enable_fb_login', '0'); u.searchParams.set('force_authentication', '1');
  u.searchParams.set('client_id', process.env.IG_APP_ID); u.searchParams.set('redirect_uri', cfg.redirect());
  u.searchParams.set('response_type', 'code'); u.searchParams.set('scope', SCOPES.join(',')); u.searchParams.set('state', state);
  return u.toString();
}
async function callback(req, res) {
  rateLimit('igcb:' + ipOf(req), 30, 6e4);
  const q = new URL(req.url, 'http://x').searchParams;
  const back = (k, v) => { res.writeHead(302, { location: `/entrar#/atendimento?aba=configurar&${k}=${encodeURIComponent(v)}` }); res.end(); };
  const st = q.get('state') && D.get('SELECT * FROM ig_oauth_states WHERE state=?', String(q.get('state')));
  if (st) D.run('DELETE FROM ig_oauth_states WHERE state=?', st.state);
  if (!st || Date.now() - Date.parse(st.created_at) > 15 * 6e4) return back('ig_erro', 'Sessão expirada. Clique em Conectar Instagram de novo.');
  const code = String(q.get('code') || '').replace(/#_$/, '');
  if (!code) return back('ig_erro', q.get('error_description') || 'O Instagram não autorizou a conexão.');
  try {
    const form = new URLSearchParams({ client_id: process.env.IG_APP_ID, client_secret: process.env.IG_APP_SECRET, grant_type: 'authorization_code', redirect_uri: cfg.redirect(), code });
    const t = await call(cfg.oauth() + '/oauth/access_token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form.toString() });
    const short = t.access_token || (t.data && t.data[0] && t.data[0].access_token);
    if (!short) throw new Error('O Instagram não devolveu o acesso.');
    const L = await longLived(short), me = await profile(L.access_token);
    const igId = String(me.user_id || me.id || ''), user = String(me.username || '');
    if (!/^\d{3,40}$/.test(igId)) throw new Error('O Instagram não informou a conta.');
    if (me.account_type && !['BUSINESS', 'MEDIA_CREATOR'].includes(String(me.account_type).toUpperCase())) throw new Error('A conta precisa ser Profissional (Comercial ou Criador de conteúdo).');
    const other = D.get('SELECT id, company_id FROM ibx_channels WHERE phone_number_id=? AND archived_at IS NULL', igId);
    if (other && other.company_id !== st.company_id) return back('ig_erro', 'Esse Instagram já está conectado em outra empresa.');
    // Liga o aviso das mensagens do Direct para o webhook do app
    await api(`/me/subscribed_apps?subscribed_fields=messages`, L.access_token, { method: 'POST' });
    const t0 = D.now(), exp = expiresAt(L), display = '@' + user;
    let id = other && other.id;
    if (id) {
      D.run("UPDATE ibx_channels SET display_phone=?, status='active', last_error=NULL, updated_at=? WHERE id=?", display, t0, id);
      saveToken(D.get('SELECT * FROM ibx_channels WHERE id=?', id), L.access_token, exp);
    } else {
      id = D.uuid();
      D.run("INSERT INTO ibx_channels (id, company_id, kind, name, phone_number_id, display_phone, secret_enc, status, created_by, created_at, updated_at, token_expires_at) VALUES (?,?,'instagram','Instagram',?,?,?,'active',?,?,?,?)",
        id, st.company_id, igId, display, IB().enc({ token: L.access_token }, 'ibx:' + id), st.user_id, t0, t0, exp);
    }
    audit.log({ companyId: st.company_id, userId: st.user_id, action: 'inbox.instagram_connect', entity: 'inbox_channel', entityId: id, changes: { account: display }, ip: ipOf(req) });
    return back('ig', user);
  } catch (e) { return back('ig_erro', String(e.message).replace(/^Instagram recusou: /, 'O Instagram recusou: ')); }
}

/* ---------- webhook (Direct) ---------- */
const ATT = { image: '[imagem]', video: '[vídeo]', audio: '[áudio]', file: '[arquivo]', share: '[post compartilhado]', story_mention: '[mencionou você no story]', ig_reel: '[reel compartilhado]', reel: '[reel compartilhado]' };
function bodyOf(m) {
  if (m.is_deleted) return '[mensagem apagada pelo cliente]';
  if (m.quick_reply && m.quick_reply.payload) return String(m.quick_reply.payload);
  const att = (m.attachments || []).map(a => ATT[a.type] || '[anexo]');
  const story = m.reply_to && m.reply_to.story ? '[resposta ao seu story] ' : '';
  const txt = [story + (m.text || ''), ...att].map(s => s.trim()).filter(Boolean).join(' ');
  return (txt || (m.is_unsupported ? '[mensagem que o Instagram não mostra aqui] (abra o Instagram para ver)' : '[mensagem]')).slice(0, 4096);
}
// Nome do cliente: @usuário pela API (só funciona para quem mandou mensagem para a conta)
async function nameOf(ch, igsid) {
  try { const j = await api(`/${encodeURIComponent(igsid)}?fields=name,username`, tokenOf(ch)); return j.username ? `${j.name ? j.name + ' ' : ''}(@${j.username})`.trim() : j.name || null; }
  catch (_) { return null; }
}
async function receive(ch, ev) {
  const cid = ch.company_id, I = IB(), m = ev.message; if (!m || !m.mid) return null;
  if (!companyModules(cid).active.has('inbox')) return null;
  if (D.get('SELECT 1 FROM ibx_messages WHERE company_id=? AND external_id=?', cid, m.mid)) return null;     // repetido
  const at = Number(ev.timestamp) > 0 ? new Date(Number(ev.timestamp)).toISOString() : D.now();
  if (m.is_echo) return echo(ch, ev, at);
  const handle = String((ev.sender || {}).id || ''); if (!/^\d{3,40}$/.test(handle) || handle === ch.phone_number_id) return null;
  const body = bodyOf(m);
  const open = D.get("SELECT * FROM ibx_conversations WHERE company_id=? AND channel_id=? AND contact_handle=? AND archived_at IS NULL AND status<>'resolved' ORDER BY last_message_at DESC LIMIT 1", cid, ch.id, handle);
  const known = open || D.get('SELECT contact_name FROM ibx_conversations WHERE company_id=? AND channel_id=? AND contact_handle=? ORDER BY created_at DESC LIMIT 1', cid, ch.id, handle);
  const name = (known && known.contact_name !== 'Cliente do Instagram' && known.contact_name) || (await nameOf(ch, handle)) || 'Cliente do Instagram';
  let convId = null;
  D.tx(() => {
    if (D.get('SELECT 1 FROM ibx_messages WHERE company_id=? AND external_id=?', cid, m.mid)) return;
    let conv = D.get("SELECT * FROM ibx_conversations WHERE company_id=? AND channel_id=? AND contact_handle=? AND archived_at IS NULL AND status<>'resolved' ORDER BY last_message_at DESC LIMIT 1", cid, ch.id, handle);
    const t = D.now();
    if (!conv) {
      const id = D.uuid(), assignee = I.nextAgent(cid);
      D.run("INSERT INTO ibx_conversations (id, company_id, channel_id, origin, contact_name, contact_handle, assignee_user_id, status, unread, last_message_at, last_inbound_at, last_preview, created_at, updated_at) VALUES (?,?,?,'instagram',?,?,?,'open',0,?,?,?,?,?)",
        id, cid, ch.id, String(name).slice(0, 120), handle, assignee, at, at, I.preview(body), t, t);
      conv = D.get('SELECT * FROM ibx_conversations WHERE id=?', id);
      if (assignee) I.event(cid, id, null, 'Distribuída automaticamente (rodízio)');
    }
    I.addMsg(cid, conv.id, { direction: 'in', body, external_id: m.mid, delivery: 'received', at });
    D.run("UPDATE ibx_conversations SET status='open', unread=unread+1, last_message_at=?, last_inbound_at=?, last_preview=?, contact_name=CASE WHEN contact_name='Cliente do Instagram' THEN ? ELSE contact_name END, followup_at=NULL, updated_at=? WHERE id=?",
      at, at, I.preview(body), String(name).slice(0, 120), t, conv.id);
    if (conv.ai_paused || !require('./agent').activeFor(cid)) I.warnNew(cid, conv, name, body);
    convId = conv.id;
  });
  if (convId) require('./agent').onInbound(cid, convId);
  return convId;
}
// Mensagem que a própria conta mandou. As do BOUT já estão gravadas; as escritas no app do Instagram entram no
// histórico e, como uma pessoa assumiu, o funcionário IA para nesta conversa. Espera alguns segundos: o aviso da
// Meta pode chegar antes de o BOUT gravar a mensagem que ele mesmo enviou.
const echoDelay = () => { const n = Number(process.env.IG_ECHO_DELAY_MS); return Number.isFinite(n) && n >= 0 && process.env.IG_ECHO_DELAY_MS !== undefined ? n : 8000; };
function echo(ch, ev, at) {
  const run = () => {
    const cid = ch.company_id, I = IB(), m = ev.message, to = String((ev.recipient || {}).id || '');
    if (D.get('SELECT 1 FROM ibx_messages WHERE company_id=? AND external_id=?', cid, m.mid)) return;
    const conv = D.get("SELECT * FROM ibx_conversations WHERE company_id=? AND channel_id=? AND contact_handle=? AND archived_at IS NULL ORDER BY last_message_at DESC LIMIT 1", cid, ch.id, to);
    if (!conv) return;
    const body = bodyOf(m);
    D.tx(() => {
      I.addMsg(cid, conv.id, { direction: 'out', body, external_id: m.mid, delivery: 'sent', at });
      D.run("UPDATE ibx_conversations SET status=CASE WHEN status='resolved' THEN status ELSE 'pending' END, first_response_at=COALESCE(first_response_at, ?), unread=0, last_message_at=?, last_preview=?, updated_at=? WHERE id=?", at, at, I.preview(body), D.now(), conv.id);
      if (!conv.ai_paused && require('./agent').activeFor(cid)) {
        D.run("UPDATE ibx_conversations SET ai_paused=1, ai_note='Respondida pelo app do Instagram' WHERE id=?", conv.id);
        I.event(cid, conv.id, null, 'Funcionário IA pausado: alguém respondeu pelo app do Instagram');
      }
    });
  };
  const d = echoDelay(); if (!d) run(); else setTimeout(() => { try { run(); } catch (e) { console.error('[instagram] eco', e.message); } }, d).unref();
  return null;
}
async function webhook(req, res) {
  if (req.method === 'GET') {
    const q = Object.fromEntries(new URL(req.url, 'http://x').searchParams), tok = process.env.WA_VERIFY_TOKEN || '';
    const ok = q['hub.mode'] === 'subscribe' && tok && typeof q['hub.verify_token'] === 'string' && q['hub.verify_token'].length === tok.length && crypto.timingSafeEqual(Buffer.from(q['hub.verify_token']), Buffer.from(tok));
    res.writeHead(ok ? 200 : 403, { 'content-type': 'text/plain' }); return res.end(ok ? String(q['hub.challenge'] || '') : 'forbidden');
  }
  if (req.method !== 'POST') return send(res, 405, { erro: 'Método não permitido' });
  rateLimit('ighook:' + ipOf(req), 600, 6e4);
  const raw = await readBody(req, 1e6), secret = process.env.IG_APP_SECRET || '';
  const sig = String(req.headers['x-hub-signature-256'] || ''), exp = 'sha256=' + crypto.createHmac('sha256', secret).update(raw).digest('hex');
  if (!secret || sig.length !== exp.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(exp))) return send(res, 401, { erro: 'Assinatura inválida' });
  let b; try { b = JSON.parse(raw || '{}'); } catch (_) { return send(res, 400, { erro: 'JSON inválido' }); }
  if (b.object !== 'instagram') return send(res, 200, { ok: true });
  for (const en of b.entry || []) {
    const ch = D.get("SELECT * FROM ibx_channels WHERE kind='instagram' AND phone_number_id=? AND archived_at IS NULL", String(en.id || '')); if (!ch) continue;
    for (const ev of en.messaging || []) { try { await receive(ch, ev); } catch (e) { console.error('[instagram] webhook', e.message); } }
  }
  return send(res, 200, { ok: true });
}
async function publicApi(req, res, p) {
  if (p === '/api/public/instagram/callback' && req.method === 'GET') return callback(req, res);
  if (p === '/api/public/instagram/webhook') return webhook(req, res);
  return send(res, 404, { erro: 'Não encontrado' });
}

/* ---------- rotas do app ---------- */
function register(on) {
  on('POST', '/inbox/instagram/connect', ctx => { need(ctx, 'inbox.manage'); return { url: connectUrl(ctx) }; });
}
// Conferência do canal (botão "Testar"): lê o perfil com o token salvo
async function check(ch) { const me = await profile(tokenOf(ch)); return '@' + (me.username || ch.display_phone || ''); }

const status = () => ({ configured: cfg.configured(), webhook: cfg.webhook(), redirect: cfg.redirect() });
module.exports = { register, publicApi, sendText, sendOptions, refreshAll, check, status, api, tokenOf, cfg, internals: { bodyOf, parts, receive } };
