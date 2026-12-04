// Meu plano alimentar (link do paciente, sem login): mostra só a versão liberada pelo nutricionista, dia a dia, com
// refeições, porções e substituições, e baixa o PDF da mesma versão.
const token = location.pathname.split('/').filter(Boolean)[1];
const root = document.getElementById('ag');
const API = '/api/public/plano/' + token;
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtD = s => (s ? new Date(s).toLocaleDateString('pt-BR') : '');
function brand(hex) {
  if (!/^#[0-9a-fA-F]{6}$/.test(hex || '')) return;
  const n = parseInt(hex.slice(1), 16), lum = (0.2126 * (n >> 16) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
  document.documentElement.style.setProperty('--brand', hex); document.documentElement.style.setProperty('--on-brand', lum > 0.6 ? '#141414' : '#ffffff');
}
let I = null, day = 0;
async function load() {
  try { const r = await fetch(API); I = await r.json(); if (!r.ok) throw new Error(I.erro || 'Link indisponível'); }
  catch (e) { root.innerHTML = `<div class="ag-step"><h2>Plano indisponível</h2><p>${esc(e.message)}</p><button class="ag-btn sec" id="rt">Tentar de novo</button></div>`; document.getElementById('rt').onclick = () => location.reload(); return; }
  brand(I.primary); document.title = `${I.company} · Meu plano alimentar`;
  if (I.footer) document.getElementById('ft').innerHTML = esc(I.footer);
  draw();
}
function draw() {
  const P = I.plan, head = `<div class="ag-head">${I.logo ? `<img src="${esc(I.logo)}" alt="">` : `<div class="mk">${esc((I.company || '?')[0])}</div>`}<div><h1>${esc(I.company)}</h1>
    <div class="ag-intro" style="margin:2px 0 0">Olá, ${esc(I.patient)}!</div>${P ? `<p class="pl-ver">${esc(P.title)} · versão ${P.version} · liberado em ${fmtD(P.published_at)}</p>` : ''}</div></div>`;
  if (!P) { root.innerHTML = head + '<div class="ag-step"><h2>Plano ainda não liberado</h2><p class="ag-intro">Quando o seu nutricionista liberar o plano, ele aparece aqui.</p></div>'; return; }
  const d = P.days[day] || P.days[0];
  root.innerHTML = `${head}
    <div class="pl-tabs" role="tablist">${P.days.map((x, i) => `<button role="tab" data-d="${i}" class="${i === day ? 'on' : ''}" aria-selected="${i === day}">${esc(x.label)}</button>`).join('')}</div>
    ${d.meals.map(m => `<div class="ag-step pl-meal"><h3>${esc(m.name)}${m.time ? ` · ${esc(m.time)}` : ''}</h3><ul>${m.items.map(it => `<li>${esc(it.food)}${it.portion ? ` <span class="pl-ver">(${esc(it.portion)})</span>` : ''}</li>`).join('')}</ul>
      ${m.substitutions.length ? `<div class="pl-sub"><b>Pode substituir por:</b><ul>${m.substitutions.map(s => `<li>${esc(s.food)}${s.portion ? ` (${esc(s.portion)})` : ''}</li>`).join('')}</ul></div>` : ''}${m.notes ? `<p class="pl-sub">${esc(m.notes)}</p>` : ''}</div>`).join('')}
    ${P.guidance ? `<div class="ag-step"><h2>Orientações</h2><p class="ag-intro" style="white-space:pre-line">${esc(P.guidance)}</p></div>` : ''}
    <a class="ag-btn" href="${API}/pdf" download style="display:flex;align-items:center;justify-content:center;text-decoration:none">Baixar PDF do plano</a>`;
  document.querySelectorAll('[data-d]').forEach(b => b.onclick = () => { day = Number(b.dataset.d); draw(); window.scrollTo(0, 0); });
}
load();
