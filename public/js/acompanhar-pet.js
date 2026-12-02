// Acompanhamento do atendimento do pet pelo tutor (sem login): situação, horário e fotos quando fica pronto.
const token = location.pathname.split('/').filter(Boolean)[1];
const root = document.getElementById('ag');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function brand(hex) {
  if (!/^#[0-9a-fA-F]{6}$/.test(hex || '')) return;
  const n = parseInt(hex.slice(1), 16), lum = (0.2126 * (n >> 16) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
  document.documentElement.style.setProperty('--brand', hex); document.documentElement.style.setProperty('--on-brand', lum > 0.6 ? '#141414' : '#ffffff');
}
async function load() {
  let I;
  try { const r = await fetch('/api/public/acompanhar-pet/' + token, { cache: 'no-store' }), d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.erro || 'Link indisponível.'); I = d; }
  catch (e) { root.innerHTML = `<div class="ag-step"><h2>Link indisponível</h2><p>${esc(e.message)}</p></div>`; return; }
  brand(I.primary); document.title = `${I.pet} · ${I.company}`;
  const closed = ['canceled', 'no_show'].includes(I.status), idx = I.steps.findIndex(s => s.key === I.status);
  const d = new Date(I.scheduled_at + ':00');
  root.innerHTML = `<div class="ag-head">${I.logo ? `<img src="${esc(I.logo)}" alt="">` : `<div class="mk">${esc((I.company || '?')[0])}</div>`}<div><h1>${esc(I.company)}</h1><div class="ag-intro" style="margin:2px 0 0">Olá, ${esc(I.tutor)}!</div></div></div>
    <div class="ag-step" style="text-align:center">${I.avatar ? `<img src="${esc(I.avatar)}" alt="" style="width:110px;height:110px;border-radius:50%;object-fit:cover;margin:0 auto 10px;display:block">` : ''}
      <h2 style="justify-content:center;font-size:20px;margin-bottom:4px">${esc(I.pet)}</h2><p style="margin:0;color:var(--muted)">${esc(I.service)} · ${d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} às ${I.scheduled_at.slice(11)}${I.pickup ? ' · leva e traz' : ''}</p></div>
    <div class="ag-step">${closed ? `<p style="margin:0"><b>${esc(I.status_label)}</b>. Fale com o petshop para reagendar.</p>` : I.steps.map((s, i) => `<div style="display:flex;align-items:center;gap:12px;padding:8px 0;${i > idx ? 'opacity:.4' : ''}"><span class="n" style="width:26px;height:26px;border-radius:50%;display:grid;place-items:center;font-size:13px;font-weight:700;background:${i <= idx ? 'var(--brand)' : 'var(--soft)'};color:${i <= idx ? 'var(--on-brand)' : 'var(--muted)'}">${i < idx ? '✓' : i + 1}</span><span style="${i === idx ? 'font-weight:700' : ''}">${esc(s.label)}</span></div>`).join('')}
      ${I.status === 'ready' ? '<p style="margin:10px 0 0"><b>Tudo pronto!</b> Pode vir buscar. 🐾</p>' : ''}</div>
    ${I.photos.length ? `<div class="ag-step"><h2>Fotos</h2><div style="display:grid;grid-template-columns:repeat(2,1fr);gap:8px">${I.photos.map(u => `<a href="${esc(u)}" target="_blank" rel="noopener"><img src="${esc(u)}" alt="" style="width:100%;aspect-ratio:1;object-fit:cover;border-radius:12px"></a>`).join('')}</div></div>` : ''}
    ${!closed && I.status !== 'delivered' ? '<p class="ag-empty">Esta página atualiza sozinha.</p>' : ''}`;
  if (!closed && I.status !== 'delivered') setTimeout(load, 30000);
}
load();
