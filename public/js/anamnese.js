// Ficha de anamnese pelo link (sem login): o paciente responde antes da consulta, autoriza o uso dos dados de saúde
// (LGPD) e assina digitando o nome. O link é de uso único; as respostas vão criptografadas para o prontuário.
const token = location.pathname.split('/').filter(Boolean)[1];
const root = document.getElementById('ag');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const API = '/api/public/anamnese/' + token;
function brand(hex) {
  if (!/^#[0-9a-fA-F]{6}$/.test(hex || '')) return;
  const n = parseInt(hex.slice(1), 16), lum = (0.2126 * (n >> 16) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
  document.documentElement.style.setProperty('--brand', hex); document.documentElement.style.setProperty('--on-brand', lum > 0.6 ? '#141414' : '#ffffff');
}
const req = q => (q.required ? ' *' : '');
function field(q) {
  const n = 'q_' + q.id;
  if (q.type === 'long') return `<label class="ag-f"><span>${esc(q.label)}${req(q)}</span><textarea name="${n}" maxlength="4000" style="height:96px;padding:10px 12px"></textarea></label>`;
  if (q.type === 'number') return `<label class="ag-f"><span>${esc(q.label)}${req(q)}</span><input name="${n}" inputmode="decimal" maxlength="12"></label>`;
  if (q.type === 'choice') return `<label class="ag-f"><span>${esc(q.label)}${req(q)}</span><select class="ag-sel" name="${n}"><option value="">Escolha</option>${q.options.map(o => `<option>${esc(o)}</option>`).join('')}</select></label>`;
  if (q.type === 'yesno') return `<div class="ag-f"><span>${esc(q.label)}${req(q)}</span><div style="display:flex;gap:18px"><label style="display:flex;gap:8px;align-items:center"><input type="radio" name="${n}" value="sim">Sim</label><label style="display:flex;gap:8px;align-items:center"><input type="radio" name="${n}" value="nao">Não</label></div>${q.detail ? `<input name="${n}_d" maxlength="500" placeholder="Se sim, qual?">` : ''}</div>`;
  return `<label class="ag-f"><span>${esc(q.label)}${req(q)}</span><input name="${n}" maxlength="500"></label>`;
}
(async () => {
  let I;
  try { const r = await fetch(API), d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.erro || 'Não foi possível abrir a ficha.'); I = d; }
  catch (e) { root.innerHTML = `<div class="ag-step"><h2>Ficha indisponível</h2><p>${esc(e.message)}</p></div>`; return; }
  brand(I.primary); document.title = `${I.company} · Ficha de anamnese`;
  root.innerHTML = `<div class="ag-head">${I.logo ? `<img src="${esc(I.logo)}" alt="">` : `<div class="mk">${esc((I.company || '?')[0])}</div>`}<div><h1>${esc(I.company)}</h1><div class="ag-intro" style="margin:2px 0 0">Olá, ${esc(I.patient)}! Responda antes da sua consulta.</div></div></div>
    <form class="ag-form" id="f" novalidate>
      <div class="ag-step"><h2>${esc(I.template)}</h2><div class="ag-form">${I.questions.map(field).join('')}</div></div>
      <div class="ag-step"><h2>Autorização e assinatura</h2><div class="ag-form">
        ${I.needs_consent ? `<p class="ag-intro" style="margin:0">${esc(I.terms)}</p><label style="display:flex;gap:10px;align-items:flex-start"><input type="checkbox" name="consent" style="margin-top:4px"> Li e autorizo o uso dos meus dados de saúde.</label>` : ''}
        <label style="display:flex;gap:10px;align-items:flex-start"><input type="checkbox" name="truth" style="margin-top:4px"> Declaro que as informações acima são verdadeiras.</label>
        <label class="ag-f"><span>Seu nome completo (assinatura) *</span><input name="signer_name" maxlength="120" autocomplete="name"></label>
        <div id="err"></div><button class="ag-btn" id="ok" type="button">Enviar ficha</button></div></div></form>`;
  const f = root.querySelector('#f'), err = root.querySelector('#err');
  root.querySelector('#ok').onclick = async e => {
    const btn = e.currentTarget, answers = {};
    for (const q of I.questions) {
      const n = 'q_' + q.id;
      if (q.type === 'yesno') { const r = f.querySelector(`[name="${n}"]:checked`); if (r) answers[q.id] = r.value === 'sim' && q.detail ? { value: 'sim', detail: f[n + '_d'].value } : r.value; }
      else if (f[n].value.trim() !== '') answers[q.id] = f[n].value;
    }
    btn.disabled = true; err.innerHTML = '';
    try {
      const r = await fetch(API, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ answers, consent: f.consent ? f.consent.checked : false, truth: f.truth.checked, signer_name: f.signer_name.value }) });
      const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.erro || 'Não foi possível enviar.');
      root.innerHTML = `<div class="ag-step ag-ok"><div class="ic">✓</div><h2 style="justify-content:center">Ficha enviada!</h2><p>Obrigado. ${esc(I.company)} já recebeu suas respostas. Você pode fechar esta página.</p></div>`;
      scrollTo(0, 0);
    } catch (x) { err.innerHTML = `<div class="ag-err">${esc(x.message)}</div>`; btn.disabled = false; }
  };
})();
