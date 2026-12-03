// White Label nas páginas públicas: quando a empresa contratou a marca própria, a API pública devolve "footer"
// e o rodapé "BOUT Business" dá lugar ao texto e ao contato da empresa. Sem "footer", o rodapé padrão continua.
const F = window.fetch.bind(window);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function apply(f) {
  const el = document.querySelector('.ag-foot'); if (!el || !f) return;
  const parts = [f.text ? esc(f.text) : '', f.email ? `<a href="mailto:${esc(f.email)}">${esc(f.email)}</a>` : '', f.phone ? `<a href="tel:${esc(String(f.phone).replace(/[^0-9+]/g, ''))}">${esc(f.phone)}</a>` : ''].filter(Boolean);
  el.innerHTML = parts.join(' · ');
}
window.fetch = async (...a) => {
  const r = await F(...a);
  try {
    const u = typeof a[0] === 'string' ? a[0] : (a[0] && a[0].url) || '';
    if (u.includes('/api/public/') && r.ok && /json/.test(r.headers.get('content-type') || ''))
      r.clone().json().then(d => { if (d && typeof d === 'object' && 'footer' in d) apply(d.footer); }).catch(() => {});
  } catch (_) {}
  return r;
};
