// Ponto de entrada: decide entre a tela de login e o aplicativo.
import { api } from './api.js';
import { initLogin, showLogin } from './login.js';
import { applyDefault } from './theme.js';
import { startApp, stopApp } from './app.js';
import { toast } from './ui.js';

applyDefault();
initLogin();

async function boot() {
  const hash = location.hash;
  if (/^#redefinir\//.test(hash)) { await showLogin({ hash }); return boot(); }
  let me;
  try { me = await api('/api/auth/me'); }
  catch (e) {
    if (e.status === 401) { await showLogin({ ...e.data, hash }); return boot(); }
    document.body.classList.remove('lock');
    const app = document.getElementById('app'); app.hidden = false;
    app.innerHTML = `<div class="ob"><div class="empty error"><b>Não foi possível conectar ao servidor</b><p>${e.message}</p><button class="btn secondary" id="rt">Tentar de novo</button></div></div>`;
    document.getElementById('rt').onclick = () => location.reload();
    return;
  }
  // Links recebidos por e-mail com a sessão já aberta
  const m = /^#(convite|verificar)\/([\w-]+)/.exec(hash);
  if (m) {
    history.replaceState(null, '', location.pathname);
    try {
      if (m[1] === 'convite') { await api('/api/auth/invite/accept', { method: 'POST', body: { token: m[2] } }); toast('Convite aceito. Bem-vindo à equipe!', { tone: 'success' }); }
      else { await api('/api/auth/verify', { method: 'POST', body: { token: m[2] } }); toast('E-mail confirmado', { tone: 'success' }); }
    } catch (x) { toast(x.message, { tone: 'error' }); }
  }
  document.body.classList.remove('lock');
  startApp(me);
}

window.addEventListener('bout:logout', () => {
  if (document.body.classList.contains('lock')) return; // já está na tela de login
  document.body.classList.add('lock');
  stopApp(); applyDefault(); boot();
});

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

boot();
