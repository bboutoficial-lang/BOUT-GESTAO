// Tela de login (layout preservado do BOUT Gestão v7) com cadastro, recuperação, convite e MFA.
import { api } from './api.js';

const $ = s => document.querySelector(s);
const el = () => document.getElementById('login');
const TEXT = {
  login: ['Bem-vindo de volta', 'Entre para acessar sua empresa.', 'Entrar'],
  signup: ['Criar conta da empresa', 'Comece com a sua empresa no BOUT Business.', 'Criar conta'],
  setup: ['Primeiro acesso', 'Crie a conta do proprietário deste servidor.', 'Criar conta e entrar'],
  forgot: ['Recuperar senha', 'Enviaremos um link para criar uma nova senha.', 'Enviar link'],
  reset: ['Nova senha', 'Crie uma nova senha para sua conta.', 'Salvar nova senha'],
  'invite-new': ['Aceitar convite', '', 'Criar conta e entrar'],
  'invite-login': ['Aceitar convite', '', 'Entrar e aceitar'],
  mfa: ['Verificação em duas etapas', 'Digite o código de 6 dígitos do seu aplicativo autenticador.', 'Verificar'],
};

let state = { mode: 'login', info: {}, resolve: null };

function setMode(mode, extra = {}) {
  state.mode = mode; Object.assign(state.info, extra);
  const l = el(), [t, s, b] = TEXT[mode];
  l.dataset.mode = mode;
  $('#lgT').textContent = t;
  $('#lgS').textContent = mode.startsWith('invite') ? `Você foi convidado para ${state.info.invite.company} como ${state.info.invite.role}.` : s;
  $('#lgB .lb-t').textContent = b;
  l.querySelectorAll('[data-modes]').forEach(n => { n.hidden = !n.dataset.modes.split(' ').includes(mode); });
  if ((mode === 'signup' || mode === 'setup') && state.info.captcha !== false) loadCaptcha();
  if (state.info.captcha === false) l.querySelector('.lg-cap').hidden = true;
  const pw = l.querySelector('[name=password]');
  pw.autocomplete = ['login', 'invite-login'].includes(mode) ? 'current-password' : 'new-password';
  $('#lgPwL').textContent = mode === 'reset' ? 'Nova senha' : 'Senha';
  const email = l.querySelector('[name=email]');
  email.readOnly = mode.startsWith('invite');
  if (mode.startsWith('invite')) email.value = state.info.invite.email;
  // links alternativos
  const alt = $('#lgAlt'); alt.innerHTML = '';
  const link = (txt, label, to) => { alt.append(txt); const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'lg-link'; btn.textContent = label; btn.onclick = () => { note(''); err(''); setMode(to); }; alt.append(btn); };
  if (mode === 'login' && state.info.signupOpen) link('Ainda não tem conta? ', 'Criar conta da empresa', 'signup');
  if (mode === 'signup') link('Já tem conta? ', 'Entrar', 'login');
  if (['forgot', 'reset', 'mfa'].includes(mode)) link('', 'Voltar para o login', 'login');
  setTimeout(() => { const f = [...l.querySelectorAll('.lg-fields input')].find(i => !i.closest('[hidden]') && !i.readOnly && i.type !== 'checkbox'); try { f && f.focus(); } catch (_) {} }, 350);
}
function err(m) { const c = $('#lgF'); $('#lgE').textContent = m; if (m) { c.classList.remove('shake'); void c.offsetWidth; c.classList.add('shake'); } }
async function loadCaptcha() {
  const f = $('#lgF'); f.captchaAnswer.value = ''; f.captchaToken.value = '';
  if (state.info.captcha === false) return;
  try { const c = await api('/api/auth/captcha'); f.captchaToken.value = c.token; $('#lgCapImg').src = c.image; }
  catch (e) { err('Não foi possível carregar a verificação. Toque em ↻ para tentar de novo.'); }
}
function note(html) { const n = $('#lgN'); n.hidden = !html; n.innerHTML = html; }

export function showLogin({ signupOpen, firstAccess, captcha, hash }) {
  document.body.classList.add('lock');
  document.getElementById('app').hidden = true;
  state.info.signupOpen = signupOpen; state.info.captcha = captcha;
  return new Promise(async resolve => {
    state.resolve = resolve;
    const m = /^#(convite|redefinir|verificar)\/([\w-]+)/.exec(hash || '');
    if (m && m[1] === 'redefinir') { state.info.resetToken = m[2]; return setMode('reset'); }
    if (m && m[1] === 'verificar') {
      try { await api('/api/auth/verify', { method: 'POST', body: { token: m[2] } }); note('<span class="lg-ok">E-mail confirmado.</span> Entre para continuar.'); }
      catch (e) { err(e.message); }
      history.replaceState(null, '', location.pathname);
      return setMode('login');
    }
    if (m && m[1] === 'convite') {
      try {
        const inv = await api('/api/auth/invite?token=' + encodeURIComponent(m[2]));
        state.info.invite = { ...inv, token: m[2] };
        return setMode(inv.hasAccount ? 'invite-login' : 'invite-new');
      } catch (e) { err(e.message); history.replaceState(null, '', location.pathname); }
    }
    if (firstAccess) { note('Ainda não há contas. A primeira conta criada será a do <b>proprietário</b> da plataforma.'); return setMode('setup'); }
    setMode('login');
  });
}

function done(user) {
  const btn = $('#lgB');
  btn.classList.remove('load'); btn.classList.add('ok');
  setTimeout(() => {
    const l = el(); l.classList.add('out');
    setTimeout(() => { document.body.classList.remove('lock'); l.classList.remove('out'); btn.classList.remove('ok'); btn.disabled = false; $('#lgF').reset(); note(''); }, 680);
    state.resolve && state.resolve(user);
  }, 600);
}

async function submit(e) {
  e.preventDefault();
  const f = e.target, d = Object.fromEntries(new FormData(f)), btn = $('#lgB'), mode = state.mode;
  d.remember = f.remember.checked;
  err('');
  const needEmail = ['login', 'signup', 'setup', 'forgot'].includes(mode);
  if (needEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email || '')) return err('Digite um e-mail válido');
  if (['signup', 'setup', 'invite-new'].includes(mode) && !(d.name || '').trim()) return err('Digite seu nome');
  if (['signup', 'setup'].includes(mode) && !(d.companyName || '').trim()) return err('Digite o nome da empresa');
  if (['signup', 'setup', 'invite-new', 'reset'].includes(mode) && (d.password || '').length < 8) return err('A senha precisa ter 8 caracteres ou mais');
  if (['login', 'invite-login'].includes(mode) && !d.password) return err('Digite a senha');
  if (mode === 'mfa' && !/^\d{6}$/.test(d.code || '')) return err('Digite os 6 números do código');
  if (['signup', 'setup'].includes(mode) && state.info.captcha !== false && !/^-?\d+$/.test((d.captchaAnswer || '').trim())) return err('Responda a conta da verificação');
  btn.classList.add('load'); btn.disabled = true;
  const stop = () => { btn.classList.remove('load'); btn.disabled = false; };
  try {
    const post = (p, body) => api(p, { method: 'POST', body });
    if (mode === 'login' || mode === 'invite-login') {
      const email = mode === 'invite-login' ? state.info.invite.email : d.email;
      const r = await post('/api/auth/login', { email, password: d.password, remember: d.remember });
      if (r.mfa) { stop(); state.info.ticket = r.ticket; f.password.value = ''; return setMode('mfa'); }
      if (mode === 'invite-login') await post('/api/auth/invite/accept', { token: state.info.invite.token });
      if (state.info.invite) history.replaceState(null, '', location.pathname);
      return done(r.user);
    }
    if (mode === 'mfa') {
      const r = await post('/api/auth/mfa', { ticket: state.info.ticket, code: d.code });
      if (state.info.invite) { await post('/api/auth/invite/accept', { token: state.info.invite.token }); history.replaceState(null, '', location.pathname); }
      return done(r.user);
    }
    if (mode === 'signup' || mode === 'setup' || mode === 'invite-new') {
      const r = await post('/api/auth/signup', { name: d.name, email: mode === 'invite-new' ? state.info.invite.email : d.email, password: d.password,
        companyName: d.companyName, captchaToken: d.captchaToken, captchaAnswer: d.captchaAnswer, remember: d.remember, invite: mode === 'invite-new' ? state.info.invite.token : undefined });
      if (mode === 'invite-new') history.replaceState(null, '', location.pathname);
      return done(r.user);
    }
    if (mode === 'forgot') {
      await post('/api/auth/forgot', { email: d.email });
      stop(); note('Se existir uma conta com esse e-mail, enviamos um link para criar uma nova senha. Confira também a caixa de spam.');
      return;
    }
    if (mode === 'reset') {
      await post('/api/auth/reset', { token: state.info.resetToken, password: d.password });
      stop(); history.replaceState(null, '', location.pathname);
      setMode('login'); note('<span class="lg-ok">Senha alterada.</span> Entre com a nova senha.');
      return;
    }
  } catch (x) { stop(); err(x.message); if (['signup', 'setup'].includes(mode)) loadCaptcha(); }
}

export function initLogin() {
  $('#lgF').addEventListener('submit', submit);
  $('#lgEye').onclick = () => { const i = $('#lgF [name=password]'); i.type = i.type === 'password' ? 'text' : 'password'; };
  $('#lgCapNew').onclick = () => loadCaptcha();
  $('#lgForgot').onclick = () => { err(''); note(''); setMode('forgot'); };
  $('#lgF [name=password]').addEventListener('input', e => {
    if (!['signup', 'setup', 'reset', 'invite-new'].includes(state.mode)) return;
    const v = e.target.value, sc = (v.length >= 8) + (v.length >= 12) + /[A-Z]/.test(v) + /\d/.test(v) + /[^A-Za-z0-9]/.test(v);
    const b = $('#lgF .meter b'); b.style.width = sc * 20 + '%'; b.style.background = sc < 2 ? '#ff5c7a' : sc < 4 ? '#ffb020' : '#1fcf7c';
  });
  el().addEventListener('pointermove', e => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const x = e.clientX / innerWidth - 0.5, y = e.clientY / innerHeight - 0.5;
    document.querySelectorAll('#login .fc').forEach((c, i) => { c.style.translate = `${x * (14 + i * 6)}px ${y * (10 + i * 5)}px`; });
    document.querySelector('#login .lg-bg').style.transform = `translate(${x * -18}px,${y * -18}px)`;
  });
  const W = ['clínicas', 'lojas', 'agências', 'oficinas', 'consultorias', 'e-commerces'];
  let i = 0;
  setInterval(() => {
    if (!document.body.classList.contains('lock')) return;
    const r = document.getElementById('lgRot'); if (!r) return;
    r.classList.add('sw'); setTimeout(() => { i = (i + 1) % W.length; r.textContent = W[i]; r.classList.remove('sw'); }, 350);
  }, 2200);
}
