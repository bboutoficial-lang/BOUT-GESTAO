// Agendamento online de banho, tosa e outros serviços do petshop (sem login).
const slug = location.pathname.split('/').filter(Boolean)[1];
const root = document.getElementById('ag');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const brl = c => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const opts = (L, v) => L.map(([k, t]) => `<option value="${esc(k)}"${String(k) === String(v ?? '') ? ' selected' : ''}>${esc(t)}</option>`).join('');
function brand(hex) {
  if (!/^#[0-9a-fA-F]{6}$/.test(hex || '')) return;
  const n = parseInt(hex.slice(1), 16), lum = (0.2126 * (n >> 16) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
  document.documentElement.style.setProperty('--brand', hex); document.documentElement.style.setProperty('--on-brand', lum > 0.6 ? '#141414' : '#ffffff');
}
const api = async (path, body) => {
  const r = await fetch(`/api/public/petshop/${slug}${path}`, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
  const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.erro || 'Não foi possível concluir. Tente de novo.'); return d;
};
let I; const st = { svc: null, date: null, time: null };
function render() {
  const svc = I.services.find(s => s.id === st.svc);
  root.innerHTML = `<div class="ag-head">${I.logo ? `<img src="${esc(I.logo)}" alt="">` : `<div class="mk">${esc((I.company || '?')[0])}</div>`}<div><h1>${esc(I.company)}</h1><div class="ag-intro" style="margin:2px 0 0">Agende banho, tosa e outros serviços</div></div></div>
    ${I.notice ? `<p class="ag-intro">${esc(I.notice)}</p>` : ''}
    <div class="ag-step"><h2><span class="n">1</span>Serviço</h2><div class="ag-svcs">${I.services.map(s => `<button class="ag-svc${s.id === st.svc ? ' on' : ''}" data-s="${s.id}"><span><b>${esc(s.name)}</b><small>${esc(s.kind_label)} · ${s.duration_min} min</small></span><span class="p">${s.price_cents ? brl(s.price_cents) : ''}</span></button>`).join('') || '<p class="ag-empty">Nenhum serviço disponível.</p>'}</div></div>
    <div class="ag-step${svc ? '' : ' dis'}"><h2><span class="n">2</span>Dia e horário</h2><div class="ag-days">${I.days.map(d => { const x = new Date(d + 'T12:00:00'); return `<button class="ag-day${d === st.date ? ' on' : ''}" data-d="${d}"><small>${x.toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '')}</small><b>${x.getDate()}</b><small>${x.toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '')}</small></button>`; }).join('')}</div><div id="times"></div></div>
    <div class="ag-step${st.time ? '' : ' dis'}"><h2><span class="n">3</span>Seus dados</h2><form class="ag-form" id="f" novalidate>
      <label class="ag-f"><span>Seu nome *</span><input name="name" maxlength="120" autocomplete="name"></label>
      <label class="ag-f"><span>WhatsApp com DDD *</span><input name="phone" inputmode="tel" maxlength="20" autocomplete="tel"></label>
      <label class="ag-f"><span>Nome do pet *</span><input name="pet_name" maxlength="80"></label>
      <label class="ag-f"><span>Espécie</span><select class="ag-sel" name="species">${opts(Object.entries(I.species), 'dog')}</select></label>
      <label class="ag-f"><span>Porte</span><select class="ag-sel" name="size">${opts([['', 'Não sei'], ...Object.entries(I.sizes)], '')}</select></label>
      <label class="ag-f"><span>Observações</span><textarea name="notes" maxlength="500" placeholder="Ex.: alergias, se é medroso, tipo de tosa"></textarea></label>
      <label style="display:flex;gap:10px;align-items:center"><input type="checkbox" name="pickup"> Quero leva e traz (o petshop confirma)</label>
      ${svc && st.time ? `<div class="ag-sum">${esc(svc.name)} · ${new Date(st.date + 'T12:00:00').toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit' })} às ${st.time}${svc.price_cents ? ` · ${brl(svc.price_cents)}` : ''}</div>` : ''}
      <div id="err"></div><button class="ag-btn" id="ok" type="button">Confirmar agendamento</button></form></div>`;
  root.querySelectorAll('[data-s]').forEach(b => b.onclick = () => { st.svc = b.dataset.s; st.time = null; render(); if (st.date) times(); });
  root.querySelectorAll('[data-d]').forEach(b => b.onclick = () => { st.date = b.dataset.d; st.time = null; render(); times(); });
  const f = root.querySelector('#f'), err = root.querySelector('#err');
  root.querySelector('#ok').onclick = async e => {
    e.currentTarget.disabled = true; err.innerHTML = '';
    try {
      const r = await api('/agendar', { service_id: st.svc, date: st.date, time: st.time, name: f.name.value, phone: f.phone.value, pet_name: f.pet_name.value, species: f.species.value, size: f.size.value || null, notes: f.notes.value, pickup: f.pickup.checked });
      root.innerHTML = `<div class="ag-step ag-ok"><div class="ic">✓</div><h2 style="justify-content:center">Agendado!</h2><p>Agendamento nº ${r.number}. Guarde o link para acompanhar o atendimento:</p><a class="ag-btn" style="display:grid;place-items:center;text-decoration:none" href="${esc(r.track_url)}">Acompanhar o atendimento</a></div>`;
    } catch (x) { err.innerHTML = `<div class="ag-err">${esc(x.message)}</div>`; e.currentTarget.disabled = false; if (/ocupado/.test(x.message)) times(); }
  };
  if (st.date && svc) times(true);
}
async function times(keep) {
  const box = root.querySelector('#times'); if (!box || !st.svc || !st.date) return;
  if (!keep) box.innerHTML = '<p class="ag-empty">Carregando horários…</p>';
  try {
    const r = await api(`/horarios?servico=${st.svc}&data=${st.date}`);
    box.innerHTML = r.times.length ? `<div class="ag-times">${r.times.map(t => `<button class="ag-time${t === st.time ? ' on' : ''}" data-t="${t}">${t}</button>`).join('')}</div>` : '<p class="ag-empty">Sem horários livres neste dia. Escolha outro.</p>';
    box.querySelectorAll('[data-t]').forEach(b => b.onclick = () => { st.time = b.dataset.t; render(); });
  } catch (x) { box.innerHTML = `<div class="ag-err">${esc(x.message)}</div>`; }
}
(async () => {
  try { I = await api(''); } catch (e) { root.innerHTML = `<div class="ag-step"><h2>Agendamento indisponível</h2><p>${esc(e.message)}</p></div>`; return; }
  brand(I.primary); document.title = `${I.company} · Agendar`; render();
})();
