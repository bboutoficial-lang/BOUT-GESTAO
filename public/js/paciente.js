// Portal do paciente (sem login): próximos agendamentos, sessões restantes dos pacotes, retornos e pagamentos em aberto.
// Só dados administrativos; nenhum dado clínico é exibido.
const token = location.pathname.split('/').filter(Boolean)[1];
const root = document.getElementById('ag');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const brl = c => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const fd = d => (d ? d.slice(0, 10).split('-').reverse().join('/') : '');
const when = s => { const d = new Date(s + ':00'); return `${d.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit' })} às ${s.slice(11)}`; };
function brand(hex) {
  if (!/^#[0-9a-fA-F]{6}$/.test(hex || '')) return;
  const n = parseInt(hex.slice(1), 16), lum = (0.2126 * (n >> 16) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
  document.documentElement.style.setProperty('--brand', hex); document.documentElement.style.setProperty('--on-brand', lum > 0.6 ? '#141414' : '#ffffff');
}
(async () => {
  let I;
  try { const r = await fetch('/api/public/paciente/' + token), d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.erro || 'Não foi possível abrir o portal.'); I = d; }
  catch (e) { root.innerHTML = `<div class="ag-step"><h2>Portal indisponível</h2><p>${esc(e.message)}</p></div>`; return; }
  brand(I.primary); document.title = `${I.company} · Portal do paciente`;
  root.innerHTML = `<div class="ag-head">${I.logo ? `<img src="${esc(I.logo)}" alt="">` : `<div class="mk">${esc((I.company || '?')[0])}</div>`}<div><h1>${esc(I.company)}</h1><div class="ag-intro" style="margin:2px 0 0">Olá, ${esc(I.patient)}! Este é o seu portal.</div></div></div>
    <div class="ag-step"><h2>Próximos agendamentos</h2>${I.upcoming.length ? I.upcoming.map(a => `<p style="margin:0 0 8px"><b style="text-transform:capitalize">${esc(when(a.starts_at))}</b><br><small>${esc(a.service || 'Atendimento')} · ${esc(a.professional)}${a.status === 'confirmed' ? ' · confirmado' : ''}</small></p>`).join('') : '<p class="ag-empty">Nenhum agendamento marcado.</p>'}</div>
    ${I.packages.length ? `<div class="ag-step"><h2>Seus pacotes</h2>${I.packages.map(k => `<p style="margin:0 0 8px"><b>${esc(k.name)}</b><br><small>${k.total_sessions - k.used_sessions} de ${k.total_sessions} sessões restantes${k.valid_until ? ` · válido até ${fd(k.valid_until)}` : ''}</small></p>`).join('')}</div>` : ''}
    ${I.returns.length ? `<div class="ag-step"><h2>Retornos</h2>${I.returns.map(r => `<p style="margin:0 0 8px"><b>${fd(r.due_date)}</b>${r.reason ? `<br><small>${esc(r.reason)}</small>` : ''}</p>`).join('')}<p class="ag-empty">Fale com a clínica para agendar.</p></div>` : ''}
    ${I.payments.length ? `<div class="ag-step"><h2>Pagamentos em aberto</h2>${I.payments.map(p => `<p style="margin:0 0 8px;display:flex;justify-content:space-between;gap:12px"><span>${esc(p.description)}<br><small>vence ${fd(p.due_date)}</small></span><b>${brl(p.amount_cents)}</b></p>`).join('')}</div>` : ''}
    <p class="ag-empty">Sessões realizadas: ${I.sessions_done}. Informações clínicas não ficam neste portal.</p>`;
})();
