// Página pública de agendamento: escolher serviço, profissional, dia e horário; informar nome e WhatsApp; confirmar.
// Também permite cancelar pelo link recebido (#cancelar/<código>).
const slug = location.pathname.split('/').filter(Boolean)[1];
const root = document.getElementById('ag');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const brl = c => (c === null || c === undefined ? '' : (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
const API = '/api/public/agenda/' + slug;
async function call(path, body) {
  let r; try { r = await fetch(path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}); }
  catch (e) { throw new Error('Sem conexão. Verifique a internet e tente de novo.'); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(d.erro || 'Não foi possível concluir.'), { status: r.status });
  return d;
}
const addDays = (d, n) => { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };
const st = { info: null, svc: null, res: '', date: null, time: null, cap: null };

function brand(hex) {
  if (!/^#[0-9a-fA-F]{6}$/.test(hex || '')) return;
  const n = parseInt(hex.slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  document.documentElement.style.setProperty('--brand', hex);
  document.documentElement.style.setProperty('--on-brand', lum > 0.6 ? '#141414' : '#ffffff');
}

async function start() {
  const m = location.hash.match(/^#cancelar\/([\w-]{10,80})$/);
  try { st.info = await call(API); } catch (e) { root.innerHTML = `<div class="ag-step ag-ok"><div class="ic">!</div><h2>Página indisponível</h2><p>${esc(e.message)}</p></div>`; return; }
  const I = st.info;
  brand(I.primary);
  document.title = `Agendar · ${I.title}`;
  const head = `<div class="ag-head">${I.logo && /^data:image\/(png|jpeg|webp|svg\+xml);base64,/.test(I.logo) ? `<img src="${esc(I.logo)}" alt="">` : `<span class="mk">${esc(I.title.trim()[0] || 'B')}</span>`}<h1>${esc(I.title)}</h1></div>`;
  if (m) return cancelView(head, m[1]);
  root.innerHTML = `${head}<p class="ag-intro">${esc(I.intro || 'Escolha o serviço, o dia e o horário que preferir.')}</p>
    ${I.services.length ? `
    <section class="ag-step" id="s1"><h2><span class="n">1</span>Serviço</h2><div class="ag-svcs">${I.services.map(s => `<button type="button" class="ag-svc" data-svc="${esc(s.id)}"><span><b>${esc(s.name)}</b><small>${s.duration_min} min${s.description ? ' · ' + esc(s.description) : ''}</small></span><span class="p">${brl(s.price_cents)}</span></button>`).join('')}</div></section>
    <section class="ag-step dis" id="s2"><h2><span class="n">2</span>Dia e horário</h2><div id="resBox"></div><div class="ag-days" id="days"></div><div id="times"></div></section>
    <section class="ag-step dis" id="s3"><h2><span class="n">3</span>Seus dados</h2><form class="ag-form" id="fm" novalidate>
      <div class="ag-sum" id="sum"></div>
      <label class="ag-f"><span>Nome completo</span><input name="name" autocomplete="name" maxlength="120" required></label>
      <label class="ag-f"><span>WhatsApp com DDD</span><input name="phone" type="tel" autocomplete="tel" inputmode="tel" maxlength="30" placeholder="(11) 99999-9999" required></label>
      <label class="ag-f"><span>E-mail (opcional)</span><input name="email" type="email" autocomplete="email" maxlength="160"></label>
      <label class="ag-f"><span>Observação (opcional)</span><textarea name="notes" maxlength="500"></textarea></label>
      ${I.captcha ? `<div class="ag-f"><span>Verificação: quanto é a conta?</span><div class="ag-cap"><img id="capImg" alt="Conta de verificação"><button type="button" id="capNew" aria-label="Outra conta">↻</button></div><input name="captchaAnswer" inputmode="numeric" maxlength="4" placeholder="Resultado" autocomplete="off"></div>` : ''}
      <div class="ag-err" id="err" hidden></div>
      <button class="ag-btn" id="go">Confirmar agendamento</button></form></section>`
    : '<section class="ag-step"><p>Nenhum serviço disponível para agendamento online no momento.</p></section>'}`;
  root.addEventListener('click', onClick);
  const fm = document.getElementById('fm'); if (fm) fm.onsubmit = book;
  if (I.captcha) { loadCap(); document.getElementById('capNew').onclick = loadCap; }
}
async function loadCap() { try { st.cap = await call('/api/auth/captcha'); document.getElementById('capImg').src = st.cap.image; } catch (_) {} }

function onClick(e) {
  const s = e.target.closest('[data-svc]');
  if (s) {
    st.svc = st.info.services.find(x => x.id === s.dataset.svc); st.time = null; st.res = '';
    root.querySelectorAll('[data-svc]').forEach(b => b.classList.toggle('on', b === s));
    document.getElementById('s2').classList.remove('dis');
    const R = st.svc.resources;
    document.getElementById('resBox').innerHTML = R.length > 1 ? `<label class="ag-f" style="margin-bottom:12px"><span>Profissional</span><select class="ag-sel" id="res"><option value="">Qualquer um disponível</option>${R.map(r => `<option value="${esc(r.id)}">${esc(r.name)}</option>`).join('')}</select></label>` : '';
    const rs = document.getElementById('res'); if (rs) rs.onchange = () => { st.res = rs.value; st.time = null; loadTimes(); };
    days(); document.getElementById('s2').scrollIntoView({ behavior: 'smooth', block: 'start' });
    return;
  }
  const d = e.target.closest('[data-day]');
  if (d) { st.date = d.dataset.day; st.time = null; root.querySelectorAll('[data-day]').forEach(b => b.classList.toggle('on', b === d)); loadTimes(); return; }
  const t = e.target.closest('[data-time]');
  if (t) {
    st.time = t.dataset.time; root.querySelectorAll('[data-time]').forEach(b => b.classList.toggle('on', b === t));
    document.getElementById('s3').classList.remove('dis');
    document.getElementById('sum').innerHTML = `<b>${esc(st.svc.name)}</b> · ${new Date(st.date + 'T12:00:00').toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })} às <b>${esc(st.time)}</b>${st.svc.price_cents ? ' · ' + brl(st.svc.price_cents) : ''}`;
    document.getElementById('s3').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}
function days() {
  const n = Math.min(st.info.max_days_ahead + 1, 60), list = Array.from({ length: n }, (_, i) => addDays(st.info.today, i));
  st.date = st.date && list.includes(st.date) ? st.date : list[0];
  document.getElementById('days').innerHTML = list.map(d => { const x = new Date(d + 'T12:00:00'); return `<button type="button" class="ag-day ${d === st.date ? 'on' : ''}" data-day="${d}"><small>${x.toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '')}</small><b>${x.getDate()}</b><small>${x.toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '')}</small></button>`; }).join('');
  loadTimes();
}
async function loadTimes() {
  const box = document.getElementById('times');
  box.innerHTML = '<div class="ag-load"><i></i><i></i><i></i></div>';
  document.getElementById('s3').classList.add('dis');
  try {
    const r = await call(`${API}/slots?service=${encodeURIComponent(st.svc.id)}&date=${st.date}${st.res ? '&resource=' + encodeURIComponent(st.res) : ''}`);
    box.innerHTML = r.slots.length ? `<div class="ag-times">${r.slots.map(s => `<button type="button" class="ag-time" data-time="${esc(s.time)}">${esc(s.time)}</button>`).join('')}</div>`
      : '<p class="ag-empty">Sem horários livres neste dia. Escolha outro dia.</p>';
  } catch (e) { box.innerHTML = `<p class="ag-empty">${esc(e.message)}</p>`; }
}
async function book(e) {
  e.preventDefault();
  const f = e.target, err = document.getElementById('err'), btn = document.getElementById('go');
  const fail = m => { err.textContent = m; err.hidden = false; };
  err.hidden = true;
  if (!st.time) return fail('Escolha um horário.');
  if (f.name.value.trim().length < 2) return fail('Digite seu nome.');
  if (f.phone.value.replace(/\D/g, '').length < 10) return fail('Digite o WhatsApp com DDD.');
  if (st.info.captcha && !/^-?\d+$/.test((f.captchaAnswer.value || '').trim())) return fail('Responda a conta da verificação.');
  btn.disabled = true; btn.textContent = 'Agendando…';
  try {
    const r = await call(`${API}/book`, { service_id: st.svc.id, resource_id: st.res || null, date: st.date, time: st.time, name: f.name.value, phone: f.phone.value, email: f.email.value || null, notes: f.notes.value || null,
      captchaToken: st.cap && st.cap.token, captchaAnswer: f.captchaAnswer && f.captchaAnswer.value.trim() });
    const link = `${location.origin}/agendar/${slug}#cancelar/${r.cancel_token}`;
    root.innerHTML = `${root.querySelector('.ag-head').outerHTML}<section class="ag-step ag-ok"><div class="ic">✓</div><h2>${r.status === 'confirmed' ? 'Agendamento confirmado!' : 'Pedido de agendamento enviado!'}</h2>
      <p><b>${esc(r.service)}</b> com ${esc(r.professional)}<br>${esc(r.when)}</p>
      <p>${r.status === 'confirmed' ? 'Até lá!' : 'A empresa vai confirmar com você pelo WhatsApp.'}</p>
      <p style="margin-top:18px;font-size:13.5px">Guarde este link caso precise cancelar:</p><div class="ag-link">${esc(link)}</div>
      <button class="ag-btn sec" id="cp" type="button">Copiar link de cancelamento</button></section>`;
    document.getElementById('cp').onclick = () => navigator.clipboard.writeText(link).then(() => { document.getElementById('cp').textContent = 'Link copiado'; }, () => {});
  } catch (x) {
    btn.disabled = false; btn.textContent = 'Confirmar agendamento';
    fail(x.message);
    if (st.info.captcha) { f.captchaAnswer.value = ''; loadCap(); }
    if (x.status === 409) loadTimes();
  }
}
function cancelView(head, token) {
  root.innerHTML = `${head}<section class="ag-step ag-ok"><h2>Cancelar agendamento</h2><p>Quer mesmo cancelar o seu horário? Ele fica livre para outra pessoa.</p><div class="ag-err" id="err" hidden></div>
    <div style="display:grid;gap:10px;margin-top:14px"><button class="ag-btn" id="cx">Sim, cancelar</button><a class="ag-btn sec" style="display:grid;place-items:center;text-decoration:none" href="/agendar/${esc(slug)}">Não, fazer um novo agendamento</a></div></section>`;
  document.getElementById('cx').onclick = async () => {
    const b = document.getElementById('cx'); b.disabled = true;
    try { await call(`${API}/cancel`, { token }); history.replaceState(null, '', location.pathname); root.querySelector('.ag-ok').innerHTML = '<div class="ic">✓</div><h2>Agendamento cancelado</h2><p>Se quiser, faça um novo agendamento quando for melhor para você.</p><a class="ag-btn sec" style="display:grid;place-items:center;text-decoration:none;margin-top:14px" href="/agendar/' + esc(slug) + '">Agendar outro horário</a>'; }
    catch (e) { b.disabled = false; const er = document.getElementById('err'); er.textContent = e.message; er.hidden = false; }
  };
}
start();
