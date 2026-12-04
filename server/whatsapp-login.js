'use strict';
// WhatsApp Business pelo LOGIN da Meta (cadastro incorporado / Login do Facebook para Empresas), no Atendimento.
// A empresa clica em "Entrar com o Facebook", entra na conta e escolhe a conta do WhatsApp Business e o número; o BOUT
// recebe o acesso, liga o recebimento de mensagens (subscribed_apps) e cria o canal sozinho, sem colar chaves.
// Servidor: META_APP_ID, META_APP_SECRET e WA_CONFIG_ID (ou META_CONFIG_ID): ID da configuração do cadastro
// incorporado do WhatsApp no app da Meta. Retorno do login: /api/public/inbox/whatsapp-login.
// O webhook continua o do Atendimento (/api/public/inbox/whatsapp), conferido pela chave secreta do app.
const crypto = require('crypto');
const D = require('./db');
const { fail, ipOf, rateLimit, HttpError } = require('./http');
const audit = require('./audit');
const IB = () => require('./inbox').internals;

const base = () => (process.env.PUBLIC_URL || '').replace(/\/$/, '');
const graphBase = () => (process.env.WA_GRAPH_URL || 'https://graph.facebook.com/v21.0').replace(/\/$/, '');
const cfg = {
  appId: () => process.env.META_APP_ID || '',
  secret: () => process.env.META_APP_SECRET || '',
  configId: () => process.env.WA_CONFIG_ID || process.env.META_CONFIG_ID || '',
  configured: () => !!(process.env.META_APP_ID && process.env.META_APP_SECRET && (process.env.WA_CONFIG_ID || process.env.META_CONFIG_ID)),
  authorize: () => process.env.WA_AUTHORIZE_URL || 'https://www.facebook.com/v21.0/dialog/oauth',
  redirect: () => base() + '/api/public/inbox/whatsapp-login',
};
const status = () => ({ configured: cfg.configured() });

async function get(url, token) {
  let r;
  try { r = await fetch(url, { headers: token ? { authorization: `Bearer ${token}` } : {}, signal: AbortSignal.timeout(15000) }); }
  catch (_) { throw new HttpError(502, 'Não foi possível falar com a Meta. Tente de novo em instantes.'); }
  let j = {}; try { j = await r.json(); } catch (_) {}
  if (!r.ok || j.error) throw new HttpError(502, `A Meta recusou: ${String((j.error && (j.error.error_user_msg || j.error.message)) || r.status).slice(0, 200)}`);
  return j;
}

// Endereço do login (estado de uso único, 15 minutos, ligado à empresa e a quem clicou)
function connectUrl(ctx) {
  if (!cfg.configured()) fail(409, 'O login do WhatsApp ainda não foi ativado no servidor da BOUT. Por enquanto, conecte colando os dados do número.');
  const state = 'wa:' + crypto.randomBytes(24).toString('hex');
  D.run('DELETE FROM ig_oauth_states WHERE created_at < ?', new Date(Date.now() - 15 * 6e4).toISOString());
  D.run('INSERT INTO ig_oauth_states (state, company_id, user_id, created_at) VALUES (?,?,?,?)', state, ctx.company.id, ctx.user.id, D.now());
  const u = new URL(cfg.authorize());
  for (const [k, v] of Object.entries({ client_id: cfg.appId(), config_id: cfg.configId(), redirect_uri: cfg.redirect(), response_type: 'code', override_default_response_type: 'true', state,
    extras: JSON.stringify({ setup: {}, featureType: '', sessionInfoVersion: '3' }) })) u.searchParams.set(k, v);
  return u.toString();
}

async function callback(req, res) {
  rateLimit('wacb:' + ipOf(req), 30, 6e4);
  const q = new URL(req.url, 'http://x').searchParams;
  const back = (k, v) => { res.writeHead(302, { location: `/entrar#/atendimento?aba=configurar&${k}=${encodeURIComponent(v)}` }); res.end(); };
  const sv = String(q.get('state') || '');
  const st = sv.startsWith('wa:') && D.get('SELECT * FROM ig_oauth_states WHERE state=?', sv);
  if (st) D.run('DELETE FROM ig_oauth_states WHERE state=?', st.state);
  if (!st || Date.now() - Date.parse(st.created_at) > 15 * 6e4) return back('wa_erro', 'Sessão expirada. Clique em "Entrar com o Facebook" de novo.');
  const code = String(q.get('code') || '').replace(/#_$/, '');
  if (!code) return back('wa_erro', q.get('error_description') || q.get('error_message') || 'O acesso ao WhatsApp não foi autorizado.');
  try {
    const u = new URL(graphBase() + '/oauth/access_token');
    for (const [k, v] of Object.entries({ client_id: cfg.appId(), client_secret: cfg.secret(), redirect_uri: cfg.redirect(), code })) u.searchParams.set(k, v);
    const t = await get(u.toString()); if (!t.access_token) throw new Error('A Meta não devolveu o acesso.');
    // contas do WhatsApp Business que a empresa autorizou neste login
    const dbg = new URL(graphBase() + '/debug_token'); dbg.searchParams.set('input_token', t.access_token); dbg.searchParams.set('access_token', `${cfg.appId()}|${cfg.secret()}`);
    const scopes = ((await get(dbg.toString())).data || {}).granular_scopes || [];
    const wabas = [...new Set(scopes.filter(s => s.scope === 'whatsapp_business_management' || s.scope === 'whatsapp_business_messaging').flatMap(s => s.target_ids || []))].filter(id => /^\d{5,40}$/.test(String(id)));
    if (!wabas.length) throw new Error('Nenhuma conta do WhatsApp Business foi autorizada. Entre de novo e marque a conta da empresa.');
    const nums = [];
    for (const w of wabas) for (const n of ((await get(`${graphBase()}/${w}/phone_numbers?fields=id,display_phone_number,verified_name`, t.access_token)).data || [])) if (/^\d{5,40}$/.test(String(n.id))) nums.push({ ...n, waba: String(w) });
    if (!nums.length) throw new Error('A conta do WhatsApp Business não tem número cadastrado. Cadastre o número na Meta e entre de novo.');
    const taken = nums.find(n => { const o = D.get('SELECT company_id FROM ibx_channels WHERE phone_number_id=? AND archived_at IS NULL', String(n.id)); return o && o.company_id !== st.company_id; });
    if (taken) return back('wa_erro', `O número ${taken.display_phone_number || taken.id} já está conectado em outra empresa.`);
    const names = [];
    for (const w of [...new Set(nums.map(n => n.waba))]) await IB().graph(`/${encodeURIComponent(w)}/subscribed_apps`, t.access_token, { method: 'POST' });   // liga o recebimento de mensagens
    for (const n of nums) {
      const display = `${n.verified_name || 'WhatsApp'}${n.display_phone_number ? ' · ' + n.display_phone_number : ''}`, t0 = D.now();
      const cur = D.get("SELECT id FROM ibx_channels WHERE phone_number_id=? AND archived_at IS NULL AND kind='whatsapp'", String(n.id));
      const id = cur ? cur.id : D.uuid(), sec = IB().enc({ token: t.access_token, app_secret: cfg.secret() }, 'ibx:' + id);
      if (cur) D.run("UPDATE ibx_channels SET waba_id=?, display_phone=?, secret_enc=?, status='active', last_error=NULL, updated_at=? WHERE id=?", n.waba, display, sec, t0, id);
      else D.run("INSERT INTO ibx_channels (id, company_id, kind, name, phone_number_id, waba_id, display_phone, secret_enc, status, created_by, created_at, updated_at) VALUES (?,?,'whatsapp','WhatsApp',?,?,?,?,'active',?,?,?)",
        id, st.company_id, String(n.id), n.waba, display, sec, st.user_id, t0, t0);
      audit.log({ companyId: st.company_id, userId: st.user_id, action: 'inbox.whatsapp_connect', entity: 'inbox_channel', entityId: id, changes: { numero: display, via: 'login' }, ip: ipOf(req) });
      names.push(n.display_phone_number || display);
    }
    return back('wa', names.join(', '));
  } catch (e) { return back('wa_erro', String(e.message).replace(/^WhatsApp recusou: /, 'A Meta recusou: ')); }
}

function register(on) {
  on('POST', '/inbox/whatsapp/connect', ctx => { require('./access').need(ctx, 'inbox.manage'); return { url: connectUrl(ctx) }; });
}
module.exports = { register, callback, status };
