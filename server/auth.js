'use strict';
// Autenticação: cadastro, login, "manter conectado", MFA (TOTP), recuperação de senha, verificação de e-mail,
// convites e troca de empresa. Senhas com scrypt; sessões e tokens guardados só como hash.
const crypto = require('crypto');
const D = require('./db');
const { fail, send, readJson, cookies, ipOf, rateLimit, V } = require('./http');
const { createCompany } = require('./seed');
const totp = require('./totp');
const mail = require('./mail');
const audit = require('./audit');
const captcha = require('./captcha');

const COOKIE = 'bout_one';
const LONG_DAYS = 30, SHORT_HOURS = 12;
const sha = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const token = () => crypto.randomBytes(32).toString('base64url');
const hashPw = (pw, salt) => crypto.scryptSync(String(pw), salt, 64).toString('hex');
const pwOk = (pw, u) => { const a = Buffer.from(hashPw(pw, u.password_salt), 'hex'), b = Buffer.from(u.password_hash, 'hex'); return a.length === b.length && crypto.timingSafeEqual(a, b); };
const newPw = pw => { const salt = crypto.randomBytes(16).toString('hex'); return { salt, hash: hashPw(pw, salt) }; };
const env = () => ({ PUBLIC_URL: (process.env.PUBLIC_URL || '').replace(/\/$/, ''), APP_KEY: process.env.APP_KEY || '' });

const anyUser = () => !!D.get('SELECT 1 FROM users LIMIT 1');
// Cadastro público de empresas aberto por padrão (tela de login mostra "Criar conta"); ALLOW_SIGNUP=0 fecha
const signupOpen = () => process.env.ALLOW_SIGNUP !== '0' || !anyUser();
const firstAccess = () => !anyUser();

function pubUser(u) {
  return { id: u.id, name: u.name, email: u.email, emailVerified: !!u.email_verified_at, mfa: !!u.mfa_enabled_at, platformAdmin: !!u.is_platform_admin };
}
const userCompanies = userId => D.all(`SELECT c.id, c.name, r.name AS role, r.key AS role_key, c.onboarding_completed_at IS NOT NULL AS onboarded
  FROM memberships m JOIN companies c ON c.id = m.company_id JOIN roles r ON r.id = m.role_id
  WHERE m.user_id=? AND m.status='active' AND c.archived_at IS NULL ORDER BY c.name`, userId);

/* ---------- sessões ---------- */
function startSession(res, req, user, persistent) {
  const t = token(), now = Date.now();
  const companies = userCompanies(user.id);
  const exp = new Date(now + (persistent ? LONG_DAYS * 864e5 : SHORT_HOURS * 36e5)).toISOString();
  D.run('INSERT INTO sessions (id, user_id, active_company_id, persistent, ip, user_agent, created_at, last_seen_at, expires_at) VALUES (?,?,?,?,?,?,?,?,?)',
    sha(t), user.id, companies[0] ? companies[0].id : null, persistent ? 1 : 0, ipOf(req), String(req.headers['user-agent'] || '').slice(0, 200), D.now(), D.now(), exp);
  D.run('UPDATE users SET last_login_at=? WHERE id=?', D.now(), user.id);
  D.run("DELETE FROM sessions WHERE expires_at < ?", D.now());
  const secure = env().PUBLIC_URL.startsWith('https') ? '; Secure' : '';
  res.setHeader('set-cookie', `${COOKIE}=${t}; Path=/; HttpOnly; SameSite=Lax${persistent ? `; Max-Age=${LONG_DAYS * 86400}` : ''}${secure}`);
}
function session(req) {
  const t = cookies(req)[COOKIE]; if (!t) return null;
  const s = D.get('SELECT * FROM sessions WHERE id=?', sha(t));
  if (!s || s.expires_at < D.now()) return null;
  const user = D.get('SELECT * FROM users WHERE id=? AND disabled_at IS NULL', s.user_id);
  if (!user) return null;
  if (Date.now() - Date.parse(s.last_seen_at) > 6e4) D.run('UPDATE sessions SET last_seen_at=? WHERE id=?', D.now(), s.id);
  return { ...s, user };
}
function endSession(req, res) {
  const t = cookies(req)[COOKIE]; if (t) D.run('DELETE FROM sessions WHERE id=?', sha(t));
  res.setHeader('set-cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

/* ---------- tokens de uso único ---------- */
function issueToken(userId, kind, minutes, persistent = 0) {
  const t = token();
  D.run('INSERT INTO auth_tokens (id, user_id, kind, persistent, created_at, expires_at) VALUES (?,?,?,?,?,?)', sha(t), userId, kind, persistent ? 1 : 0, D.now(), new Date(Date.now() + minutes * 6e4).toISOString());
  return t;
}
function useToken(t, kind) {
  const row = D.get('SELECT * FROM auth_tokens WHERE id=? AND kind=?', sha(t || ''), kind);
  if (!row || row.used_at || row.expires_at < D.now()) return null;
  D.run('UPDATE auth_tokens SET used_at=? WHERE id=?', D.now(), row.id);
  return row;
}

async function sendVerification(user) {
  if (!mail.configured()) return false;
  const t = issueToken(user.id, 'verify', 60 * 48);
  const r = await mail.sendMail({ to: user.email, subject: 'Confirme seu e-mail no BOUT Business',
    text: `Olá, ${user.name}!\n\nConfirme seu e-mail para concluir o cadastro no BOUT Business:\n${env().PUBLIC_URL}/entrar#verificar/${t}\n\nO link vale por 48 horas.` });
  return r.sent;
}

/* ---------- convites ---------- */
function inviteByToken(t) {
  return D.get(`SELECT i.*, c.name AS company_name, r.name AS role_name FROM invites i JOIN companies c ON c.id=i.company_id JOIN roles r ON r.id=i.role_id
    WHERE i.token_hash=? AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > ?`, sha(t || ''), D.now());
}
function acceptInvite(inv, user) {
  D.tx(() => {
    const ex = D.get('SELECT id FROM memberships WHERE company_id=? AND user_id=?', inv.company_id, user.id);
    if (ex) D.run("UPDATE memberships SET status='active', role_id=?, updated_at=? WHERE id=?", inv.role_id, D.now(), ex.id);
    else D.run('INSERT INTO memberships (id, company_id, user_id, role_id, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?)', D.uuid(), inv.company_id, user.id, inv.role_id, 'active', D.now(), D.now());
    D.run('UPDATE invites SET accepted_at=? WHERE id=?', D.now(), inv.id);
    if (!user.email_verified_at) D.run('UPDATE users SET email_verified_at=? WHERE id=?', D.now(), user.id); // o link chegou ao e-mail convidado
    audit.log({ companyId: inv.company_id, userId: user.id, action: 'accept', entity: 'invite', entityId: inv.id });
    for (const m of D.all(`SELECT m.user_id FROM memberships m JOIN role_permissions rp ON rp.role_id=m.role_id WHERE m.company_id=? AND rp.permission_key='team.manage' AND m.status='active' AND m.user_id<>?`, inv.company_id, user.id))
      D.run('INSERT INTO notifications (id, company_id, user_id, kind, title, body, link, created_at) VALUES (?,?,?,?,?,?,?,?)', D.uuid(), inv.company_id, m.user_id, 'team', 'Novo colaborador', `${user.name} aceitou o convite e entrou na equipe.`, '#/configuracoes/equipe', D.now());
  });
}

/* ---------- rotas ---------- */
async function routes(req, res, p) {
  const ip = ipOf(req);
  const M = req.method;

  if (p === '/api/auth/me' && M === 'GET') {
    const s = session(req);
    if (!s) return send(res, 401, { signupOpen: signupOpen(), firstAccess: firstAccess(), captcha: captcha.enabled(), mail: mail.configured() });
    return send(res, 200, { user: pubUser(s.user), companies: userCompanies(s.user.id), activeCompanyId: s.active_company_id, mail: mail.configured(), canCreateCompany: signupOpen() || !!s.user.is_platform_admin });
  }

  if (p === '/api/auth/captcha' && M === 'GET') {
    rateLimit('captcha:' + ip, 60, 15 * 6e4);
    return send(res, 200, captcha.issue(), { 'cache-control': 'no-store' });
  }

  if (p === '/api/auth/signup' && M === 'POST') {
    rateLimit('signup:' + ip, 10, 36e5);
    const b = await readJson(req);
    const inv = b.invite ? inviteByToken(b.invite) : null;
    if (b.invite && !inv) fail(400, 'Convite inválido ou expirado');
    if (!inv && !signupOpen()) fail(403, 'O cadastro de novas empresas está fechado. Peça um convite.');
    if (!inv && !captcha.check(b.captchaToken, b.captchaAnswer)) fail(400, 'Resposta da verificação incorreta. Tente a nova conta.');
    const name = V.str(b.name, { name: 'Nome', required: true, max: 80 });
    const email = V.email(b.email);
    if (inv && inv.email.toLowerCase() !== email) fail(400, 'Use o mesmo e-mail que recebeu o convite');
    const password = V.password(b.password);
    const companyName = inv ? null : V.str(b.companyName, { name: 'Nome da empresa', required: true, max: 120 });
    if (D.get('SELECT 1 FROM users WHERE email=?', email)) fail(409, 'Este e-mail já tem conta. Entre com sua senha.');
    if (inv) require('./limits').check(inv.company_id, 'team', 1, { members: true });
    const first = !anyUser();
    const { salt, hash } = newPw(password);
    const id = D.uuid(), t = D.now();
    D.run('INSERT INTO users (id, name, email, password_hash, password_salt, is_platform_admin, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)', id, name, email, hash, salt, first ? 1 : 0, t, t);
    const user = D.get('SELECT * FROM users WHERE id=?', id);
    if (inv) acceptInvite(inv, user); else createCompany({ name: companyName, ownerId: id });
    audit.log({ userId: id, action: 'signup', entity: 'user', entityId: id, ip });
    startSession(res, req, user, !!b.remember);
    const verifySent = inv ? false : await sendVerification(user).catch(() => false);
    return send(res, 200, { user: pubUser(D.get('SELECT * FROM users WHERE id=?', id)), verifySent });
  }

  if (p === '/api/auth/login' && M === 'POST') {
    rateLimit('login:' + ip, 12, 15 * 6e4);
    const b = await readJson(req);
    const email = V.email(b.email);
    rateLimit('login-email:' + email, 8, 15 * 6e4);
    const u = D.get('SELECT * FROM users WHERE email=? AND disabled_at IS NULL', email);
    if (!u || !pwOk(String(b.password || ''), u)) { audit.log({ action: 'login_failed', entity: 'auth', entityId: email, ip }); fail(401, 'E-mail ou senha incorretos'); }
    if (u.mfa_enabled_at) return send(res, 200, { mfa: true, ticket: issueToken(u.id, 'mfa_ticket', 5, b.remember ? 1 : 0) });
    startSession(res, req, u, !!b.remember);
    audit.log({ userId: u.id, action: 'login', entity: 'auth', ip });
    return send(res, 200, { user: pubUser(u) });
  }

  if (p === '/api/auth/mfa' && M === 'POST') {
    rateLimit('mfa:' + ip, 10, 15 * 6e4);
    const b = await readJson(req);
    const row = D.get("SELECT * FROM auth_tokens WHERE id=? AND kind='mfa_ticket' AND used_at IS NULL AND expires_at > ?", sha(b.ticket || ''), D.now());
    if (!row) fail(401, 'A verificação expirou. Entre de novo.');
    const u = D.get('SELECT * FROM users WHERE id=?', row.user_id);
    if (!totp.verify(u.mfa_secret, b.code)) fail(401, 'Código incorreto');
    D.run('UPDATE auth_tokens SET used_at=? WHERE id=?', D.now(), row.id);
    startSession(res, req, u, !!row.persistent);
    audit.log({ userId: u.id, action: 'login', entity: 'auth', ip, changes: { mfa: true } });
    return send(res, 200, { user: pubUser(u) });
  }

  if (p === '/api/auth/logout' && M === 'POST') { endSession(req, res); return send(res, 200, { ok: true }); }

  if (p === '/api/auth/forgot' && M === 'POST') {
    rateLimit('forgot:' + ip, 5, 36e5);
    if (!mail.configured()) fail(503, 'A recuperação por e-mail ainda não está configurada neste servidor. Fale com o administrador da sua empresa.');
    const b = await readJson(req); const email = V.email(b.email);
    const u = D.get('SELECT * FROM users WHERE email=? AND disabled_at IS NULL', email);
    if (u) {
      const t = issueToken(u.id, 'reset', 60);
      await mail.sendMail({ to: u.email, subject: 'Redefinir sua senha do BOUT Business',
        text: `Olá, ${u.name}!\n\nPara criar uma nova senha, abra:\n${env().PUBLIC_URL}/entrar#redefinir/${t}\n\nO link vale por 1 hora. Se não foi você, ignore este e-mail.` });
    }
    return send(res, 200, { ok: true }); // mesma resposta exista ou não a conta
  }

  if (p === '/api/auth/reset' && M === 'POST') {
    rateLimit('reset:' + ip, 10, 36e5);
    const b = await readJson(req); const pw = V.password(b.password);
    const row = useToken(b.token, 'reset'); if (!row) fail(400, 'Link inválido ou expirado. Peça um novo.');
    const { salt, hash } = newPw(pw);
    D.run('UPDATE users SET password_hash=?, password_salt=?, updated_at=? WHERE id=?', hash, salt, D.now(), row.user_id);
    D.run('DELETE FROM sessions WHERE user_id=?', row.user_id);
    audit.log({ userId: row.user_id, action: 'password_reset', entity: 'user', entityId: row.user_id, ip });
    return send(res, 200, { ok: true });
  }

  if (p === '/api/auth/verify' && M === 'POST') {
    const b = await readJson(req); const row = useToken(b.token, 'verify');
    if (!row) fail(400, 'Link de verificação inválido ou expirado');
    D.run('UPDATE users SET email_verified_at=? WHERE id=?', D.now(), row.user_id);
    return send(res, 200, { ok: true });
  }

  if (p === '/api/auth/invite' && M === 'GET') {
    const inv = inviteByToken(new URL(req.url, 'http://x').searchParams.get('token'));
    if (!inv) return send(res, 404, { erro: 'Convite inválido ou expirado' });
    return send(res, 200, { email: inv.email, company: inv.company_name, role: inv.role_name, hasAccount: !!D.get('SELECT 1 FROM users WHERE email=?', inv.email) });
  }

  // ---- daqui em diante, precisa estar logado ----
  const s = session(req);
  if (!s) fail(401, 'Faça login para continuar');
  const u = s.user;

  if (p === '/api/auth/verify/resend' && M === 'POST') {
    rateLimit('verify:' + u.id, 3, 36e5);
    if (!mail.configured()) fail(503, 'O envio de e-mails ainda não está configurado neste servidor');
    await sendVerification(u); return send(res, 200, { ok: true });
  }

  if (p === '/api/auth/invite/accept' && M === 'POST') {
    const b = await readJson(req); const inv = inviteByToken(b.token);
    if (!inv) fail(400, 'Convite inválido ou expirado');
    if (inv.email.toLowerCase() !== u.email.toLowerCase()) fail(403, `Este convite é para ${inv.email}. Entre com essa conta.`);
    if (!u.is_platform_admin) require('./limits').check(inv.company_id, 'team', 1, { members: true, exceptUser: u.id });
    acceptInvite(inv, u);
    D.run('UPDATE sessions SET active_company_id=? WHERE id=?', inv.company_id, s.id);
    return send(res, 200, { ok: true, companyId: inv.company_id });
  }

  if (p === '/api/auth/switch' && M === 'POST') {
    const b = await readJson(req);
    if (!D.get("SELECT 1 FROM memberships m JOIN companies c ON c.id=m.company_id WHERE m.company_id=? AND m.user_id=? AND m.status='active' AND c.archived_at IS NULL", String(b.companyId || ''), u.id)) fail(403, 'Você não tem acesso a esta empresa');
    D.run('UPDATE sessions SET active_company_id=? WHERE id=?', b.companyId, s.id);
    return send(res, 200, { ok: true });
  }

  if (p === '/api/auth/companies' && M === 'POST') {
    if (!signupOpen() && !u.is_platform_admin) fail(403, 'A criação de novas empresas está fechada neste servidor');
    const b = await readJson(req);
    const id = createCompany({ name: V.str(b.name, { name: 'Nome da empresa', required: true, max: 120 }), ownerId: u.id });
    D.run('UPDATE sessions SET active_company_id=? WHERE id=?', id, s.id);
    return send(res, 200, { ok: true, companyId: id });
  }

  if (p === '/api/auth/email' && M === 'POST') {
    rateLimit('email:' + u.id, 6, 15 * 6e4);
    const b = await readJson(req);
    if (!pwOk(String(b.password || ''), u)) fail(401, 'Senha atual incorreta');
    const email = V.email(b.email);
    if (email === u.email) fail(400, 'Este já é o seu e-mail');
    if (D.get('SELECT 1 FROM users WHERE email=? AND id<>?', email, u.id)) fail(409, 'Este e-mail já está em uso por outra conta');
    D.run('UPDATE users SET email=?, email_verified_at=NULL, updated_at=? WHERE id=?', email, D.now(), u.id);
    audit.log({ userId: u.id, action: 'change_email', entity: 'user', entityId: u.id, ip, changes: { email: [u.email, email] } });
    const verifySent = await sendVerification(D.get('SELECT * FROM users WHERE id=?', u.id)).catch(() => false);
    return send(res, 200, { ok: true, email, verifySent });
  }

  if (p === '/api/auth/password' && M === 'POST') {
    rateLimit('pw:' + u.id, 8, 15 * 6e4);
    const b = await readJson(req);
    if (!pwOk(String(b.current || ''), u)) fail(401, 'Senha atual incorreta');
    const { salt, hash } = newPw(V.password(b.next));
    D.run('UPDATE users SET password_hash=?, password_salt=?, updated_at=? WHERE id=?', hash, salt, D.now(), u.id);
    D.run('DELETE FROM sessions WHERE user_id=? AND id<>?', u.id, s.id); // encerra as outras sessões
    audit.log({ userId: u.id, action: 'password_change', entity: 'user', entityId: u.id, ip });
    return send(res, 200, { ok: true });
  }

  if (p === '/api/auth/mfa/setup' && M === 'POST') {
    if (u.mfa_enabled_at) fail(400, 'A verificação em duas etapas já está ativa');
    const secret = totp.newSecret();
    D.run('UPDATE users SET mfa_secret=?, updated_at=? WHERE id=?', secret, D.now(), u.id);
    return send(res, 200, { secret, uri: totp.uri(secret, u.email) });
  }
  if (p === '/api/auth/mfa/enable' && M === 'POST') {
    const b = await readJson(req);
    if (!u.mfa_secret || !totp.verify(u.mfa_secret, b.code)) fail(400, 'Código incorreto. Confira o horário do celular e tente de novo.');
    D.run('UPDATE users SET mfa_enabled_at=?, updated_at=? WHERE id=?', D.now(), D.now(), u.id);
    audit.log({ userId: u.id, action: 'mfa_enable', entity: 'user', entityId: u.id, ip });
    return send(res, 200, { ok: true });
  }
  if (p === '/api/auth/mfa/disable' && M === 'POST') {
    const b = await readJson(req);
    if (!u.mfa_enabled_at || !totp.verify(u.mfa_secret, b.code)) fail(400, 'Código incorreto');
    D.run('UPDATE users SET mfa_enabled_at=NULL, mfa_secret=NULL, updated_at=? WHERE id=?', D.now(), u.id);
    audit.log({ userId: u.id, action: 'mfa_disable', entity: 'user', entityId: u.id, ip });
    return send(res, 200, { ok: true });
  }

  fail(404, 'Rota não encontrada');
}

module.exports = { routes, session, hashPw, sha, token, pubUser, userCompanies };
