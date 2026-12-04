'use strict';
// Instagram Direct no BOUT Inbox: API do Instagram com LOGIN UNIFICADO da Meta (Login do Facebook para Empresas com
// uma configuração "compatível com login do Instagram"; não precisa de Página do Facebook). A empresa clica em
// "Conectar Instagram", entra com o Facebook ou o Instagram e escolhe a conta Profissional; o BOUT recebe um token de
// usuário do sistema da empresa (não vence) e guarda criptografado. Tudo passa por graph.facebook.com.
// Servidor: META_APP_ID e META_APP_SECRET (app da Meta; IG_APP_ID/IG_APP_SECRET substituem se existirem) e
// IG_CONFIG_ID (ID da configuração do login unificado). Webhook do app: /api/public/instagram/webhook, token de
// verificação = WA_VERIFY_TOKEN, assinatura pela chave secreta do app.
const crypto = require('crypto');
const D = require('./db');
const { fail, readBody, ipOf, rateLimit, send, HttpError } = require('./http');
const { need, can, companyModules } = require('./access');
const audit = require('./audit');
const IB = () => require('./inbox').internals;

const VER = 'v21.0';
const base = () => (process.env.PUBLIC_URL || '').replace(/\/$/, '');
const appId = () => (process.env.IG_APP_ID || process.env.META_APP_ID || '').trim();
const appSecret = () => (process.env.IG_APP_SECRET || process.env.META_APP_SECRET || '').trim(); // colado no painel com espaço ou quebra de linha
const cfg = {
  configured: () => !!(appId() && appSecret() && process.env.IG_CONFIG_ID),
  graph: () => (process.env.IG_GRAPH_URL || 'https://graph.facebook.com').replace(/\/$/, ''),
  authorize: () => process.env.IG_AUTHORIZE_URL || 'https://www.facebook.com/dialog/oauth',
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
// Chamada com o token da empresa (Authorization: Bearer)
function api(p, token, opt = {}) {
  const h = { authorization: `Bearer ${token}`, ...(opt.body ? { 'content-type': 'application/json' } : {}) };
  return call(`${cfg.graph()}/${VER}${p}`, { ...opt, headers: h });
}
const secretsOf = ch => IB().secretsOf(ch);
const tokenOf = ch => { const s = secretsOf(ch); if (!s || !s.token) throw new HttpError(409, 'O acesso a este Instagram não abre mais. Conecte o Instagram de novo.'); return s.token; };
const profile = (igId, token) => api(`/${encodeURIComponent(igId)}?fields=id,username,name,followers_count,follows_count,media_count`, token);

/* ---------- envio (usado pelo Atendimento e pelo funcionário IA) ---------- */
// O Direct não mostra *negrito*: tira os asteriscos. Texto longo vai em partes (até 1.000 letras cada).
const plain = s => String(s).replace(/\*([^*\n]+)\*/g, '$1');
function parts(text) {
  const out = []; let t = plain(text).trim();
  while (t.length > MAX_TEXT) { let i = t.lastIndexOf('\n', MAX_TEXT); if (i < MAX_TEXT / 2) i = t.lastIndexOf(' ', MAX_TEXT); if (i < MAX_TEXT / 2) i = MAX_TEXT; out.push(t.slice(0, i).trim()); t = t.slice(i).trim(); }
  if (t) out.push(t);
  return out;
}
const msgPath = ch => `/${encodeURIComponent(ch.phone_number_id)}/messages`;
async function sendText(ch, to, text) {
  const token = tokenOf(ch); let id = null;
  for (const p of parts(text)) { const j = await api(msgPath(ch), token, { method: 'POST', body: JSON.stringify({ recipient: { id: String(to) }, message: { text: p } }) }); id = j.message_id || id; }
  return id;
}
// Respostas rápidas do Direct: até 13 opções com até 20 letras; o "payload" leva a opção inteira de volta
async function sendOptions(ch, to, text, options) {
  const ops = options.map(o => String(o).replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, 13);
  if (ops.length < 2 || ops.some(o => o.length > 20) || plain(text).length > MAX_TEXT) throw new Error('Opções longas: vai a lista numerada');
  const j = await api(msgPath(ch), tokenOf(ch), { method: 'POST', body: JSON.stringify({ recipient: { id: String(to) }, message: { text: plain(text), quick_replies: ops.map(o => ({ content_type: 'text', title: o, payload: o })) } }) });
  return j.message_id || null;
}

/* ---------- validade do acesso ---------- */
// O token do login unificado (usuário do sistema) normalmente não vence. Se a Meta mandar validade, a rotina diária
// avisa a equipe 10 dias antes para conectar de novo (não existe renovação automática para esse tipo de token).
const expiresAt = j => (Number(j.expires_in) > 0 ? new Date(Date.now() + Number(j.expires_in) * 1000).toISOString() : null);
async function refreshAll() {
  let n = 0;
  const lim = new Date(Date.now() + 10 * DAY).toISOString(), day = new Date().toISOString().slice(0, 10);
  for (const ch of D.all("SELECT * FROM ibx_channels WHERE kind='instagram' AND archived_at IS NULL AND token_expires_at IS NOT NULL AND token_expires_at < ?", lim)) {
    const late = ch.token_expires_at < new Date().toISOString();
    if (late && ch.status === 'active') D.run("UPDATE ibx_channels SET status='error', last_error='O acesso ao Instagram venceu. Conecte de novo.', updated_at=? WHERE id=?", D.now(), ch.id);
    for (const u of IB().managers(ch.company_id)) IB().notify(ch.company_id, u, { title: late ? 'O acesso ao Instagram venceu' : 'O acesso ao Instagram vence em breve', body: `${ch.display_phone || 'Instagram'}: em Atendimento › Configurar, clique em "Conectar de novo".`, link: '#/atendimento?aba=configurar', dedupe: `igexp:${ch.id}:${day}:${u}` });
    n++;
  }
  return `${n} Instagram(s) com acesso perto de vencer`;
}

/* ---------- conectar (login unificado) ---------- */
function connectUrl(ctx) {
  if (!cfg.configured()) fail(409, 'A conexão com o Instagram ainda não foi ativada no servidor da BOUT.');
  const state = crypto.randomBytes(24).toString('hex');
  D.run('DELETE FROM ig_oauth_states WHERE created_at < ?', new Date(Date.now() - 15 * 6e4).toISOString());
  D.run('INSERT INTO ig_oauth_states (state, company_id, user_id, created_at) VALUES (?,?,?,?)', state, ctx.company.id, ctx.user.id, D.now());
  const u = new URL(cfg.authorize());
  for (const [k, v] of Object.entries({ client_id: appId(), config_id: process.env.IG_CONFIG_ID, redirect_uri: cfg.redirect(), response_type: 'code', override_default_response_type: 'true', state, prompt: 'login' })) u.searchParams.set(k, v);
  return u.toString();
}
async function callback(req, res) {
  rateLimit('igcb:' + ipOf(req), 30, 6e4);
  const q = new URL(req.url, 'http://x').searchParams;
  const back = (k, v) => { res.writeHead(302, { location: `/entrar#/atendimento?aba=configurar&${k}=${encodeURIComponent(v)}` }); res.end(); };
  const st = q.get('state') && !String(q.get('state')).startsWith('wa:') && D.get('SELECT * FROM ig_oauth_states WHERE state=?', String(q.get('state')));   // estados "wa:" são do login do WhatsApp
  if (st) D.run('DELETE FROM ig_oauth_states WHERE state=?', st.state);
  if (!st || Date.now() - Date.parse(st.created_at) > 15 * 6e4) return back('ig_erro', 'Sessão expirada. Clique em Conectar Instagram de novo.');
  const code = String(q.get('code') || '').replace(/#_$/, '');
  if (!code) return back('ig_erro', q.get('error_description') || q.get('error_message') || 'A conexão com o Instagram não foi autorizada.');
  try {
    const u = new URL(`${cfg.graph()}/${VER}/oauth/access_token`);
    for (const [k, v] of Object.entries({ client_id: appId(), client_secret: appSecret(), redirect_uri: cfg.redirect(), code })) u.searchParams.set(k, v);
    const t = await call(u); if (!t.access_token) throw new Error('A Meta não devolveu o acesso.');
    const accs = ((await api('/me/assigned_instagram_accounts?fields=id,username', t.access_token)).data || []).filter(a => /^\d{3,40}$/.test(String(a.id)));
    if (!accs.length) throw new Error('Nenhuma conta do Instagram foi escolhida. Conecte de novo e marque a conta Profissional da empresa.');
    const taken = accs.find(a => { const o = D.get('SELECT company_id FROM ibx_channels WHERE phone_number_id=? AND archived_at IS NULL', String(a.id)); return o && o.company_id !== st.company_id; });
    if (taken) return back('ig_erro', `O Instagram @${taken.username || taken.id} já está conectado em outra empresa.`);
    const exp = expiresAt(t), names = [];
    for (const a of accs) {
      const igId = String(a.id), display = '@' + (a.username || igId);
      // Liga o aviso das mensagens do Direct desta conta para o webhook do app
      await api(`/${igId}/subscribed_apps?subscribed_fields=messages`, t.access_token, { method: 'POST' });
      const cur = D.get('SELECT id FROM ibx_channels WHERE phone_number_id=? AND archived_at IS NULL', igId), t0 = D.now();
      const id = cur ? cur.id : D.uuid(), sec = IB().enc({ token: t.access_token }, 'ibx:' + id);
      if (cur) D.run("UPDATE ibx_channels SET display_phone=?, secret_enc=?, token_expires_at=?, status='active', last_error=NULL, updated_at=? WHERE id=?", display, sec, exp, t0, id);
      else D.run("INSERT INTO ibx_channels (id, company_id, kind, name, phone_number_id, display_phone, secret_enc, status, created_by, created_at, updated_at, token_expires_at) VALUES (?,?,'instagram','Instagram',?,?,?,'active',?,?,?,?)",
        id, st.company_id, igId, display, sec, st.user_id, t0, t0, exp);
      audit.log({ companyId: st.company_id, userId: st.user_id, action: 'inbox.instagram_connect', entity: 'inbox_channel', entityId: id, changes: { account: display }, ip: ipOf(req) });
      names.push(a.username || igId);
    }
    return back('ig', names.join(', @'));
  } catch (e) { return back('ig_erro', String(e.message).replace(/^Instagram recusou: /, 'A Meta recusou: ')); }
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
        D.run("UPDATE ibx_conversations SET ai_paused=1, ai_note='Respondida pelo app do Instagram', ai_paused_by='human', ai_paused_at=? WHERE id=?", D.now(), conv.id);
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
  const raw = await readBody(req, 1e6), secret = appSecret();
  const sig = String(req.headers['x-hub-signature-256'] || ''), exp = 'sha256=' + crypto.createHmac('sha256', secret).update(raw).digest('hex');
  // Registros de diagnóstico (sem conteúdo das mensagens): mostram no painel do servidor o que a Meta entregou
  if (!secret || sig.length !== exp.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(exp))) { console.warn('[instagram] webhook recusado: assinatura inválida (confira META_APP_SECRET)'); return send(res, 401, { erro: 'Assinatura inválida' }); }
  let b; try { b = JSON.parse(raw || '{}'); } catch (_) { return send(res, 400, { erro: 'JSON inválido' }); }
  if (b.object !== 'instagram') { console.warn('[instagram] webhook ignorado: object=' + String(b.object).slice(0, 40)); return send(res, 200, { ok: true }); }
  for (const en of b.entry || []) {
    const ch = D.get("SELECT * FROM ibx_channels WHERE kind='instagram' AND phone_number_id=? AND archived_at IS NULL", String(en.id || ''));
    console.log('[instagram] webhook conta=' + String(en.id || '').slice(0, 40) + (ch ? '' : ' (não conectada)') + ' eventos=' + (en.messaging || []).length + (en.changes ? ' changes=' + en.changes.map(c => c.field).join(',').slice(0, 80) : ''));
    if (!ch) continue;
    for (const ev of en.messaging || []) { try { await receive(ch, ev); } catch (e) { console.error('[instagram] webhook', e.message); } }
  }
  return send(res, 200, { ok: true });
}
async function publicApi(req, res, p) {
  if (p === '/api/public/instagram/callback' && req.method === 'GET') return callback(req, res);
  if (p === '/api/public/instagram/webhook') return webhook(req, res);
  return send(res, 404, { erro: 'Não encontrado' });
}

/* ---------- métricas do perfil (BOUT Marketing) ---------- */
// Números lidos da API da Meta com o token do canal conectado no Atendimento. Perfil e publicações usam a permissão
// básica; alcance, visitas e interações dos últimos 30 dias precisam da permissão de estatísticas: sem ela, ficam
// vazios com o motivo. Nada é estimado. Guardado 10 minutos por canal para não gastar o limite de chamadas da Meta.
const METRICS_TTL = 10 * 6e4, mcache = new Map();
const INSIGHTS = ['reach', 'accounts_engaged', 'total_interactions', 'profile_views', 'website_clicks'];
const igChannel = cid => D.get("SELECT * FROM ibx_channels WHERE company_id=? AND kind='instagram' AND archived_at IS NULL AND status='active' ORDER BY updated_at DESC", cid);
async function metrics(ch) {
  const token = tokenOf(ch), id = encodeURIComponent(ch.phone_number_id);
  const p = await api(`/${id}?fields=id,username,name,biography,website,followers_count,follows_count,media_count`, token);
  const media = ((await api(`/${id}/media?fields=id,caption,media_type,media_product_type,permalink,timestamp,like_count,comments_count&limit=12`, token)).data || []).map(m => ({
    id: String(m.id), type: m.media_product_type === 'REELS' ? 'reels' : String(m.media_type || '').toLowerCase(), caption: String(m.caption || '').slice(0, 140), permalink: /^https:\/\/(www\.)?instagram\.com\//.test(m.permalink || '') ? m.permalink : null,
    timestamp: m.timestamp || null, likes: Number.isInteger(m.like_count) ? m.like_count : null, comments: Number.isInteger(m.comments_count) ? m.comments_count : null }));
  const counted = media.filter(m => m.likes !== null && m.comments !== null);
  const avg = counted.length ? counted.reduce((a, m) => a + m.likes + m.comments, 0) / counted.length : null;
  const engagement = avg !== null && p.followers_count ? Math.round(avg / p.followers_count * 10000) / 100 : null;
  const until = Math.floor(Date.now() / 1000), since = until - 30 * 86400;
  let insights = null, insights_error = null;
  try {
    const r = await api(`/${id}/insights?metric=${INSIGHTS.join(',')}&period=day&metric_type=total_value&since=${since}&until=${until}`, token);
    insights = Object.fromEntries((r.data || []).filter(x => INSIGHTS.includes(x.name)).map(x => [x.name, Number.isFinite(Number(x.total_value && x.total_value.value)) ? Number(x.total_value.value) : null]));
  } catch (e) { insights_error = 'A Meta não liberou as estatísticas desta conta (alcance, visitas e interações). Conecte o Instagram de novo em Atendimento › Configurar e aceite a permissão de estatísticas.'; }
  return { connected: true, account: { id: String(p.id || ch.phone_number_id), username: p.username || String(ch.display_phone || '').replace(/^@/, ''), name: p.name || null, biography: p.biography || null, website: p.website || null,
    followers: p.followers_count ?? null, follows: p.follows_count ?? null, media_count: p.media_count ?? null },
    posts: { sample: counted.length, avg_interactions: avg === null ? null : Math.round(avg * 10) / 10, engagement_pct: engagement, likes: counted.reduce((a, m) => a + m.likes, 0), comments: counted.reduce((a, m) => a + m.comments, 0) },
    media, insights, insights_error, period_days: 30, fetched_at: new Date().toISOString() };
}

/* ---------- rotas do app ---------- */
function register(on) {
  on('POST', '/inbox/instagram/connect', ctx => { need(ctx, 'inbox.manage'); return { url: connectUrl(ctx) }; });
  on('GET', '/marketing/instagram', async (ctx, req) => {
    need(ctx, 'marketing.view');
    const ch = igChannel(ctx.company.id);
    if (!ch) return { connected: false, can_connect: can(ctx, 'inbox.manage') };
    const refresh = new URL(req.url, 'http://x').searchParams.get('atualizar') === '1', hit = mcache.get(ch.id);
    if (hit && !refresh && Date.now() - hit.at < METRICS_TTL && hit.token === ch.updated_at) return { ...hit.data, cached: true };
    const data = await metrics(ch);
    mcache.set(ch.id, { at: Date.now(), token: ch.updated_at, data });
    return { ...data, cached: false };
  });
}
// Conferência do canal (botão "Testar"): lê o perfil com o token salvo
async function check(ch) { const me = await profile(ch.phone_number_id, tokenOf(ch)); return '@' + (me.username || String(ch.display_phone || '').replace(/^@/, '')); }

const status = () => ({ configured: cfg.configured(), webhook: cfg.webhook(), redirect: cfg.redirect() });
module.exports = { register, publicApi, sendText, sendOptions, refreshAll, check, status, api, tokenOf, cfg, igChannel, internals: { bodyOf, parts, receive } };
