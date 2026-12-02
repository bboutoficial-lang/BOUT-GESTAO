// BOUT Business · service worker (rede primeiro; cache só como reserva offline do app, nunca da API)
const C = 'bout-one-v2';
const SHELL = ['entrar', 'css/app.css', 'css/login.css', 'js/main.js', 'js/app.js', 'js/api.js', 'js/ui.js', 'js/theme.js', 'js/theme-core.js', 'js/login.js', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(C).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== C).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/')) return;
  e.respondWith(fetch(e.request).then(r => { if (r.ok) { const k = r.clone(); caches.open(C).then(c => c.put(e.request, k)); } return r; }).catch(() => caches.match(e.request)));
});
