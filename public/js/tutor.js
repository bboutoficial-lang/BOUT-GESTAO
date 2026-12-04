// Meus pets (link do tutor, sem login): cada animal com a carteira de vacinas e os documentos que o veterinário liberou.
const token = location.pathname.split('/').filter(Boolean)[1];
const root = document.getElementById('ag');
const API = '/api/public/tutor/' + token;
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtD = s => (s ? (s.length > 10 ? new Date(s).toLocaleDateString('pt-BR') : s.split('-').reverse().join('/')) : '');
const SP = { dog: 'Cachorro', cat: 'Gato', bird: 'Ave', rodent: 'Roedor', reptile: 'Réptil', other: 'Outro' };
function brand(hex) {
  if (!/^#[0-9a-fA-F]{6}$/.test(hex || '')) return;
  const n = parseInt(hex.slice(1), 16), lum = (0.2126 * (n >> 16) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
  document.documentElement.style.setProperty('--brand', hex); document.documentElement.style.setProperty('--on-brand', lum > 0.6 ? '#141414' : '#ffffff');
}
let I = null, sel = 0;
async function load() {
  try { const r = await fetch(API); I = await r.json(); if (!r.ok) throw new Error(I.erro || 'Link indisponível'); }
  catch (e) { root.innerHTML = `<div class="ag-step"><h2>Indisponível</h2><p>${esc(e.message)}</p><button class="ag-btn sec" id="rt">Tentar de novo</button></div>`; document.getElementById('rt').onclick = () => location.reload(); return; }
  brand(I.primary); document.title = `${I.company} · Meus pets`; if (I.footer) document.getElementById('ft').textContent = I.footer;
  draw();
}
function draw() {
  const head = `<div class="ag-head">${I.logo ? `<img src="${esc(I.logo)}" alt="">` : `<div class="mk">${esc((I.company || '?')[0])}</div>`}<div><h1>${esc(I.company)}</h1><div class="ag-intro" style="margin:2px 0 0">Olá, ${esc(I.tutor)}!</div></div></div>`;
  if (!I.pets.length) { root.innerHTML = head + '<div class="ag-step"><h2>Nenhum animal cadastrado</h2></div>'; return; }
  const p = I.pets[sel] || I.pets[0];
  root.innerHTML = `${head}${I.pets.length > 1 ? `<div class="tu-tabs" role="tablist">${I.pets.map((x, i) => `<button role="tab" data-p="${i}" class="${i === sel ? 'on' : ''}" aria-selected="${i === sel}">${esc(x.name)}</button>`).join('')}</div>` : ''}
    <div class="ag-step"><h2>${esc(p.name)}</h2><p class="tu-sub">${esc(SP[p.species] || '')}${p.breed ? ' · ' + esc(p.breed) : ''}${p.identifier ? ' · ' + esc(p.identifier) : ''}</p></div>
    <div class="ag-step"><h2>Vacinas</h2>${p.vaccines.length ? p.vaccines.map(v => `<div class="tu-row"><div><b>${esc(v.name)}</b><div class="tu-sub">aplicada em ${fmtD(v.applied_date)}</div></div><div class="tu-sub">${v.next_date ? 'próxima ' + fmtD(v.next_date) : ''}</div></div>`).join('') : '<p class="tu-sub">Nenhuma vacina registrada.</p>'}</div>
    <div class="ag-step"><h2>Documentos</h2>${p.documents.length ? p.documents.map(d => `<div class="tu-row"><div><b>${esc(d.kind_label)}</b><div class="tu-sub">${fmtD(d.signed_at)} · ${esc(d.signer_name || '')}</div></div><a href="${API}/doc/${d.id}" download>Baixar PDF</a></div>`).join('') : '<p class="tu-sub">Nenhum documento liberado pela clínica.</p>'}</div>`;
  document.querySelectorAll('[data-p]').forEach(b => b.onclick = () => { sel = Number(b.dataset.p); draw(); });
}
load();
