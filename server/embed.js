'use strict';
// Converte links de vídeo (YouTube e Vimeo) no endereço de incorporação. Só esses provedores são aceitos e só
// eles estão liberados no CSP (frame-src) do app. Usado pelo BOUT Academy (videoaulas) e BOUT Live.
function embedUrl(raw) {
  let u; try { u = new URL(String(raw || '').trim()); } catch (_) { return null; }
  if (u.protocol !== 'https:') return null;
  const h = u.hostname.replace(/^www\.|^m\./, '');
  let id = null;
  if (h === 'youtu.be') id = u.pathname.slice(1);
  else if (h === 'youtube.com' || h === 'youtube-nocookie.com') {
    if (u.pathname === '/watch') id = u.searchParams.get('v');
    else { const m = u.pathname.match(/^\/(embed|live|shorts)\/([\w-]{6,20})/); if (m) id = m[2]; }
  }
  if (id && /^[\w-]{6,20}$/.test(id)) return { provider: 'youtube', id, url: `https://www.youtube-nocookie.com/embed/${id}?rel=0` };
  if (h === 'vimeo.com' || h === 'player.vimeo.com') { const m = u.pathname.match(/(\d{6,12})/); if (m) return { provider: 'vimeo', id: m[1], url: `https://player.vimeo.com/video/${m[1]}` }; }
  return null;
}
module.exports = { embedUrl };
