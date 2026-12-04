// Meu treino (link do aluno, sem login): mostra a última ficha publicada, deixa navegar por data e registrar cada série.
// Cada série é gravada na hora no servidor e mostra "Salvo no servidor às HH:MM". Sem internet, a série fica guardada no
// celular ("Aguardando envio") e é reenviada sozinha; o servidor reconhece o reenvio e não duplica.
const token = location.pathname.split('/').filter(Boolean)[1];
const root = document.getElementById('ag');
const API = '/api/public/treino/' + token;
const QK = 'bout-treino-fila:' + token, EK = 'bout-treino-exec:' + token;
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtD = d => d.split('-').reverse().join('/');
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const hm = s => (s ? new Date(s).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '');
const num = x => (x === null || x === undefined ? '' : String(x / 100).replace('.', ','));
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); }));
const queue = { get: () => { try { return JSON.parse(localStorage.getItem(QK) || '[]'); } catch (_) { return []; } }, set: q => localStorage.setItem(QK, JSON.stringify(q)) };
// id estável da execução por data e treino (o mesmo id é reenviado depois de cair a internet)
const execId = (date, w) => { const m = JSON.parse(localStorage.getItem(EK) || '{}'), k = date + '|' + w; if (!m[k]) { m[k] = uuid(); localStorage.setItem(EK, JSON.stringify(m)); } return m[k]; };
function brand(hex) {
  if (!/^#[0-9a-fA-F]{6}$/.test(hex || '')) return;
  const n = parseInt(hex.slice(1), 16), lum = (0.2126 * (n >> 16) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
  document.documentElement.style.setProperty('--brand', hex); document.documentElement.style.setProperty('--on-brand', lum > 0.6 ? '#141414' : '#ffffff');
}

let I = null, date = null, wid = null, flushing = false;
const key = b => `${b.date}|${b.workout_id}|${b.exercise_id}|${b.set_no}`;
async function send(path, body) {
  const r = await fetch(API + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({})); if (!r.ok) { const e = new Error(d.erro || 'Não foi possível salvar'); e.status = r.status; throw e; } return d;
}
// envia o que ficou pendente, na ordem; erro de validação sai da fila com o aviso, falta de internet fica para depois
async function flush() {
  if (flushing) return; flushing = true;
  try {
    let q = queue.get();
    while (q.length) {
      const it = q[0];
      try { const r = await send('/sets', it.body); markSaved(it.body, r.saved_at); }
      catch (e) { if (!e.status) { for (const x of queue.get()) { const s = stEl(x.body); if (s && x.body.date === date) { s.className = 'tr-st wait'; s.textContent = 'Aguardando envio (guardado neste celular)'; } } break; } markError(it.body, e.message); }
      q = queue.get().filter(x => x.key !== it.key); queue.set(q);
    }
  } finally { flushing = false; banner(); }
}
function banner() { const q = queue.get(), el = document.getElementById('tq'); if (el) { el.hidden = !q.length; el.textContent = `${q.length} série(s) aguardando envio. Elas ficam guardadas neste celular e são enviadas assim que a internet voltar.`; } }
const stEl = b => document.querySelector(`[data-st="${b.exercise_id}|${b.set_no}"]`);
function markSaved(b, at) { if (b.date !== date) return; const s = stEl(b); if (s) { s.className = 'tr-st'; s.textContent = `Salvo no servidor às ${hm(at)}`; } const bt = document.querySelector(`[data-sv="${b.exercise_id}|${b.set_no}"]`); if (bt) bt.classList.add('ok'); }
function markError(b, msg) { if (b.date !== date) return; const s = stEl(b); if (s) { s.className = 'tr-st wait'; s.textContent = `Não salvo: ${msg}`; } const bt = document.querySelector(`[data-sv="${b.exercise_id}|${b.set_no}"]`); if (bt) bt.classList.remove('ok'); }

async function load() {
  try { const r = await fetch(`${API}?date=${date || ''}`), d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.erro || 'Não foi possível abrir o treino.'); I = d; }
  catch (e) { root.innerHTML = `<div class="ag-step"><h2>Treino indisponível</h2><p>${esc(e.message)}</p><button class="ag-btn sec" id="rt">Tentar de novo</button></div>`; document.getElementById('rt').onclick = () => location.reload(); return; }
  brand(I.primary); document.title = `${I.company} · Meu treino`; date = I.date;
  draw();
}
function draw() {
  const exec = I.executions.find(e => e.workout_id === wid) || null;
  const plan = I.plan;
  // treinos do dia: o previsto para a data, os já executados e os da ficha atual
  const tabs = []; const add = (id, label) => { if (id && !tabs.some(t => t.id === id)) tabs.push({ id, label }); };
  I.executions.forEach(e => add(e.workout_id, e.workout_label));
  I.schedule.filter(s => s.date === date).forEach(s => add(s.workout_id, s.label));
  (plan ? plan.workouts : []).forEach(w => add(w.id, w.label));
  if (!wid || !tabs.some(t => t.id === wid)) wid = (I.schedule.find(s => s.date === date) || I.executions[0] || tabs[0] || {}).workout_id || (tabs[0] || {}).id;
  const ex = I.executions.find(e => e.workout_id === wid);
  const list = ex ? ex.exercises : ((plan && plan.workouts.find(w => w.id === wid)) || { exercises: [] }).exercises.map(e => ({ ...e, done: [] }));
  const pend = new Map(queue.get().filter(q => q.body.date === date && q.body.workout_id === wid).map(q => [`${q.body.exercise_id}|${q.body.set_no}`, q.body]));
  const planned = I.schedule.find(s => s.date === date && s.workout_id === wid);
  root.innerHTML = `<div class="ag-head">${I.logo ? `<img src="${esc(I.logo)}" alt="">` : `<div class="mk">${esc((I.company || '?')[0])}</div>`}<div><h1>${esc(I.company)}</h1><div class="ag-intro" style="margin:2px 0 0">Olá, ${esc(I.student)}! ${plan ? `Ficha: ${esc(plan.name)} · versão ${plan.version}` : 'Seu personal ainda não publicou a ficha.'}</div></div></div>
    <div class="tr-q" id="tq" hidden></div>
    <div class="tr-bar"><button type="button" id="dp" aria-label="Dia anterior">‹</button><input type="date" id="dd" value="${date}" max="${I.today}"><button type="button" id="dn" aria-label="Próximo dia" ${date >= I.today ? 'disabled' : ''}>›</button>${date !== I.today ? '<button type="button" id="dh">Hoje</button>' : ''}</div>
    ${tabs.length ? `<div class="tr-tabs">${tabs.map(t => `<button type="button" data-w="${t.id}" class="${t.id === wid ? 'on' : ''}">Treino ${esc(t.label)}</button>`).join('')}</div>` : ''}
    <p class="ag-intro" style="margin:0 0 12px">${fmtD(date)}${planned ? ' · treino previsto' : ''}${ex ? ` · ${ex.status === 'done' ? 'concluído' : 'em andamento'} (ficha versão ${ex.plan_version})` : ''}</p>
    ${list.length ? list.map(e => `<div class="ag-step tr-ex"><h3>${esc(e.name)}</h3><div class="pr">Prescrito: ${e.sets} × ${esc(e.reps)} · ${esc(e.load_label)}${e.rest_s ? ` · descanso ${e.rest_s}s` : ''}${e.notes ? ` · ${esc(e.notes)}` : ''}</div>
      <div class="tr-head"><span>Série</span><span>Repetições</span><span>Carga (${esc(I.units[e.load_unit] || e.load_unit)})</span><span></span></div>
      ${Array.from({ length: e.sets }, (_, i) => { const n = i + 1, d = e.done.find(x => x.set_no === n), p = pend.get(`${e.id}|${n}`);
        const reps = p ? p.reps_done : d ? d.reps_done : '', ld = p ? p.load_done : d ? num(d.load_done_x100) : num(e.load_x100);
        return `<div class="tr-set"><span class="n">${n}</span><input inputmode="numeric" data-r="${e.id}|${n}" value="${esc(reps ?? '')}" placeholder="${esc(e.reps)}" aria-label="Repetições da série ${n}">
          <input inputmode="decimal" data-l="${e.id}|${n}" value="${esc(ld ?? '')}" placeholder="${esc(num(e.load_x100))}" aria-label="Carga da série ${n}" ${e.load_unit === 'corporal' ? 'disabled' : ''}>
          <button type="button" data-sv="${e.id}|${n}" class="${d && !p ? 'ok' : ''}" aria-label="Salvar série ${n}">✓</button>
          <span class="tr-st ${p ? 'wait' : ''}" data-st="${e.id}|${n}">${p ? 'Aguardando envio (guardado neste celular)' : d ? `Salvo no servidor às ${hm(d.saved_at)}${d.prescribed_load_x100 !== null && d.load_done_x100 !== null && d.load_done_x100 !== d.prescribed_load_x100 ? ` · prescrito ${esc(d.prescribed_label)}` : ''}` : ''}</span></div>`; }).join('')}</div>`).join('')
      : `<div class="ag-step"><h2>Nada para este dia</h2><p class="ag-intro">${plan ? 'Escolha um treino acima.' : 'Quando o seu personal publicar a ficha, ela aparece aqui.'}</p></div>`}
    ${list.length && !(ex && ex.status === 'done') ? '<textarea id="obs" maxlength="1000" placeholder="Como foi o treino? (opcional)" style="width:100%;height:70px;border-radius:10px;border:1px solid var(--line);background:var(--card);color:var(--fg);padding:10px;margin-bottom:10px"></textarea><button class="ag-btn" id="fin">Concluir treino</button>' : ''}
    ${ex && ex.status === 'done' ? '<div class="ag-ok"><b>Treino concluído.</b><br>Seu personal já recebeu.</div>' : ''}`;
  banner();
  const go = d => { date = d; wid = null; root.innerHTML = '<div class="ag-load"><i></i><i></i><i></i></div>'; load(); };
  document.getElementById('dp').onclick = () => go(addDays(date, -1));
  document.getElementById('dn').onclick = () => { if (date < I.today) go(addDays(date, 1)); };
  const dh = document.getElementById('dh'); if (dh) dh.onclick = () => go(I.today);
  document.getElementById('dd').onchange = e => { if (e.target.value && e.target.value <= I.today) go(e.target.value); };
  root.querySelectorAll('[data-w]').forEach(b => b.onclick = () => { wid = b.dataset.w; draw(); });
  root.querySelectorAll('[data-sv]').forEach(b => b.onclick = () => {
    const [eid, n] = b.dataset.sv.split('|'), r = root.querySelector(`[data-r="${eid}|${n}"]`).value.trim(), l = root.querySelector(`[data-l="${eid}|${n}"]`).value.trim();
    const body = { execution_id: (ex && ex.id) || execId(date, wid), date, workout_id: wid, exercise_id: eid, set_no: Number(n), reps_done: r === '' ? null : r, load_done: l === '' ? null : l };
    const q = queue.get().filter(x => x.key !== key(body)); q.push({ key: key(body), body }); queue.set(q);
    const s = stEl(body); if (s) { s.className = 'tr-st wait'; s.textContent = 'Enviando…'; } b.classList.remove('ok');
    flush();
  });
  const fin = document.getElementById('fin'); if (fin) fin.onclick = async () => {
    if (queue.get().length) { await flush(); if (queue.get().length) return alert('Ainda há séries aguardando envio. Conecte-se à internet e tente de novo.'); }
    fin.disabled = true;
    try { await send('/finish', { execution_id: (ex && ex.id) || execId(date, wid), date, workout_id: wid, notes: (document.getElementById('obs') || {}).value }); load(); }
    catch (e) { alert(e.message); fin.disabled = false; }
  };
}
window.addEventListener('online', flush);
setInterval(() => { if (queue.get().length) flush(); }, 15000);
load().then(flush);
