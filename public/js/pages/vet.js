// Perfil Veterinário (dentro do BOUT Pet): Painel Hoje e Prontuário animal (linha do tempo por pet, registro com
// salvamento automático preso ao animal, assinatura com vacina e retorno, peso, anexos, exportação e link do tutor).
import { get, post, put, download } from '../api.js';
import { $, $$, esc, icon, empty, errorBox, skeleton, modal, toast, toastError, busy, opts, badge, fmtDateFull, fmtDateTime, localToday, confirmDialog } from '../ui.js';

const pct = v => (v === null || v === undefined ? '—' : `${v.toLocaleString('pt-BR')}%`);
const kg = g => (g ? (g / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 2 }) + ' kg' : '—');
const hms = s => new Date(s).toLocaleTimeString('pt-BR');
const SP = { dog: 'Cachorro', cat: 'Gato', bird: 'Ave', rodent: 'Roedor', reptile: 'Réptil', other: 'Outro' };
const card = (title, body, more = '') => `<section class="card" style="break-inside:avoid;margin-bottom:16px"><div class="card-h"><h3>${title}</h3>${more}</div>${body}</section>`;
const kpi = (l, v, h, attr = '') => `<div class="card kpi${attr ? ' click' : ''}" ${attr}><div class="l">${l}</div><div class="v num" style="font-size:22px">${v}</div><div class="hint">${h}</div></div>`;
const wa = (phone, text) => { const d = String(phone || '').replace(/\D/g, ''); if (d.length < 10) return null; return `https://wa.me/${d.length <= 11 ? '55' + d : d}?text=${encodeURIComponent(text)}`; };
const VS = { scheduled: ['Agendado', 'neutral'], checked_in: ['Chegou', 'warning'], in_progress: ['Em atendimento', 'accent'], ready: ['Pronto', 'success'], delivered: ['Entregue', 'success'], no_show: ['Não veio', 'destructive'] };

/* ---------- Painel Hoje ---------- */
export async function vetToday(box, ctx) {
  const { S, st, go } = ctx, T = await get('/vet/today'), I = T.indicator, redo = () => vetToday(box, ctx);
  const openPet = (pid, rid) => { st.vPet = pid; st.vRec = rid || null; go('prontuario'); };
  box.innerHTML = `<div class="grid g4" style="margin-bottom:16px">
      ${kpi('Retornos em atraso por animal', I.animals ? pct(I.pct) : '<span class="nb">sem base no período</span>', I.animals ? `${I.late_animals} de ${I.animals} animal(is) com retorno no mês` : 'Nenhum retorno previsto no mês', 'data-li tabindex="0" role="button"')}
      ${kpi('Consultas do dia', T.visits.length, `${T.visits.filter(v => ['scheduled', 'checked_in'].includes(v.status)).length} aguardando`)}
      ${kpi('Registros em rascunho', T.drafts ? T.drafts.length : T.drafts_count, T.drafts ? 'Ainda não assinados' : 'Com os veterinários')}
      ${kpi('Vacinas a vencer', T.vaccines.length, 'Próximos 15 dias e vencidas')}</div>
    <div style="columns:2 320px;column-gap:16px">
    ${card('Consultas do dia', T.visits.length ? T.visits.map(v => { const [t, tone] = VS[v.status] || ['—', 'neutral'];
      return `<div class="hc-rec"><b>${v.scheduled_at.slice(11, 16)}</b> · <b>${esc(v.pet)}</b> <span class="hint">(${esc(SP[v.species] || '')}) · ${esc(v.tutor)}</span><br><span class="hint">${esc(v.title)}</span>
        <div class="row" style="gap:8px;align-items:center;margin-top:6px">${badge(t, tone)}${v.record_status ? badge(v.record_status === 'signed' ? 'Registro assinado' : 'Rascunho', v.record_status === 'signed' ? 'success' : 'warning') : ''}<span class="grow"></span>
        ${S.can.clinical && ['checked_in', 'in_progress'].includes(v.status) ? `<button class="btn primary sm" data-at="${v.id}" data-pet="${v.pet_id}">${icon('lock')}${v.record_id ? 'Continuar' : 'Atender'}</button>` : ''}</div></div>`; }).join('') : '<p class="hint">Nenhuma consulta hoje.</p>', `<button class="btn secondary sm" data-go="atend">${icon('calendar')}Atendimentos</button>`)}
    ${T.drafts ? card('Registros em rascunho', T.drafts.length ? T.drafts.map(d => `<div class="hc-rec"><b>${esc(d.pet)}</b> · ${esc(d.kind_label)} <span class="hint">· ${esc(d.tutor)} · ${esc(d.author)} · salvo ${fmtDateTime(d.updated_at)} (versão ${d.draft_rev})</span>
        ${d.mine ? `<div class="row" style="margin-top:6px"><span class="grow"></span><button class="btn secondary sm" data-dr="${d.id}" data-pet="${d.pet_id}">${icon('edit')}Continuar</button></div>` : ''}</div>`).join('') : '<p class="hint">Nenhum rascunho.</p>') : ''}
    ${card('Retornos', T.returns.length ? `<div class="list">${T.returns.map(x => `<div><span class="t1"><a href="javascript:void 0" data-pp="${x.pet_id}"><b>${esc(x.pet)}</b></a> · ${fmtDateFull(x.due_date)}<br><span class="hint">${esc(x.tutor)}${x.reason ? ' · ' + esc(x.reason) : ''}</span></span>${badge(x.late ? 'Atrasado' : 'Pendente', x.late ? 'destructive' : 'warning')}</div>`).join('')}</div>` : '<p class="hint">Nenhum retorno nos próximos 7 dias.</p>')}
    ${card('Vacinas a vencer', T.vaccines.length ? `<div class="list">${T.vaccines.map(v => { const w = wa(v.phone, `Olá! A vacina ${v.name} de ${v.pet} vence em ${fmtDateFull(v.next_date)}. Vamos agendar?`);
      return `<div><span class="t1"><a href="javascript:void 0" data-pp="${v.pet_id}"><b>${esc(v.pet)}</b></a> · ${esc(v.name)}<br><span class="hint">${esc(v.tutor)} · ${fmtDateFull(v.next_date)}</span></span>${badge(v.next_date < T.today ? 'Vencida' : 'A vencer', v.next_date < T.today ? 'destructive' : 'warning')}${w ? `<a class="btn secondary sm" target="_blank" rel="noopener" href="${w}">Avisar</a>` : ''}</div>`; }).join('')}</div>` : '<p class="hint">Nenhuma vacina a vencer.</p>')}</div>
    <p class="hint">Retornos em atraso por animal = animais com retorno pendente já vencido ÷ animais com retorno previsto no período. Toque no indicador para mudar o período e ver os animais.</p>`;
  $$('[data-go]', box).forEach(b => b.onclick = () => go(b.dataset.go));
  $$('[data-pp]', box).forEach(a => a.onclick = () => openPet(a.dataset.pp));
  $$('[data-dr]', box).forEach(b => b.onclick = () => openPet(b.dataset.pet, b.dataset.dr));
  $$('[data-at]', box).forEach(b => b.onclick = async () => { busy(b, true); try { const r = await post(`/vet/pets/${b.dataset.pet}/records`, { visit_id: b.dataset.at }); openPet(b.dataset.pet, r.id); } catch (x) { toastError(x); } finally { busy(b, false); } });
  const li = $('[data-li]', box); if (li) { const o = () => lateModal(openPet); li.onclick = o; li.onkeydown = e => { if (e.key === 'Enter') o(); }; }
}
async function lateModal(openPet) {
  let units = []; try { const u = await get('/units'); units = (Array.isArray(u) ? u : []).filter(x => !x.archived_at); } catch (_) { units = []; }
  const t = localToday(), m = modal({ title: 'Retornos em atraso por animal', size: 'lg', body: `<div class="toolbar"><input class="input" type="date" id="l1" value="${t.slice(0, 8)}01" style="width:auto"><span class="hint">até</span><input class="input" type="date" id="l2" value="${t}" style="width:auto">
      ${units.length > 1 ? `<select class="select" id="lu" style="width:auto">${opts([['', 'Todas as unidades'], ...units.map(u => [u.id, u.name])], '')}</select>` : ''}</div><div id="lB">${skeleton(3)}</div>`, actions: '<button class="btn primary" data-close>Fechar</button>' });
  const load = async () => { const u = $('#lu', m.el);
    try { const r = await get(`/vet/late-returns?from=${$('#l1', m.el).value}&to=${$('#l2', m.el).value}${u && u.value ? '&unit=' + u.value : ''}`);
      $('#lB', m.el).innerHTML = `<p style="margin-bottom:8px"><b class="num" style="font-size:20px">${r.animals ? pct(r.pct) : '<span class="nb">sem base no período</span>'}</b> <span class="hint">· ${r.late_animals} de ${r.animals} animal(is)</span></p>
        ${r.rows.length ? `<div class="list">${r.rows.map(x => `<div><span class="t1"><a href="javascript:void 0" data-pp="${x.pet_id}"><b>${esc(x.pet)}</b></a> <span class="hint">· ${esc(x.tutor)}</span><br><span class="hint">${x.returns} retorno(s) no período${x.oldest_late ? ' · atrasado desde ' + fmtDateFull(x.oldest_late) : ''}</span></span>${badge(x.late ? `${x.late} em atraso` : 'Em dia', x.late ? 'destructive' : 'success')}</div>`).join('')}</div>` : '<p class="hint">Nenhum retorno previsto no período.</p>'}`;
      $$('[data-pp]', m.el).forEach(a => a.onclick = () => { m.close(); openPet(a.dataset.pp); });
    } catch (x) { $('#lB', m.el).innerHTML = errorBox(x, false); } };
  ['#l1', '#l2', '#lu'].forEach(s => { const e = $(s, m.el); if (e) e.onchange = load; }); load();
}

/* ---------- Prontuário animal ---------- */
export async function renderProntuario(box, ctx) {
  const { st } = ctx;
  box.innerHTML = `<div class="toolbar"><input class="input" type="search" id="vq" placeholder="Buscar pet, tutor ou telefone" value="${esc(st.vq || '')}" style="flex:1"><select class="select" id="vp" style="flex:1"></select></div><div id="vB"></div>`;
  const sel = $('#vp', box), el = $('#vB', box);
  const load = async () => { const r = await get('/pet/pets?q=' + encodeURIComponent(st.vq || '')); sel.innerHTML = r.rows.length ? opts([['', 'Escolha o animal'], ...r.rows.map(p => [p.id, `${p.name} (${p.species_label}) · ${p.tutor}`])], st.vPet || '') : '<option value="">Nenhum pet</option>'; };
  let tm; $('#vq', box).oninput = e => { clearTimeout(tm); tm = setTimeout(() => { st.vq = e.target.value.trim(); load(); }, 300); };
  const show = async () => { if (!st.vPet) { el.innerHTML = empty('paw-print', 'Escolha o animal', 'Cada animal tem o próprio prontuário, mesmo dividindo o tutor.'); return; } await chart(el, ctx); };
  sel.onchange = () => { st.vPet = sel.value; st.vRec = null; show(); };
  await load(); await show();
}
async function chart(el, ctx) {
  const { st } = ctx, pid = st.vPet; el.innerHTML = skeleton(5);
  let C; try { C = await get('/vet/pets/' + pid); } catch (x) { el.innerHTML = errorBox(x, false); return; }
  const P = C.pet, redo = () => chart(el, ctx);
  const ev = [...C.records.map(r => ({ at: r.signed_at || r.updated_at, html: `<div class="hc-rec"><b>${fmtDateTime(r.signed_at || r.updated_at)}</b> ${badge(r.kind_label, 'neutral')} ${r.status === 'signed' ? badge('Assinado', 'success') : badge('Rascunho (só você vê)', 'warning')}${r.released_at ? badge('Liberado ao tutor', 'accent') : ''}
        ${C.fields.filter(([k]) => r.content[k]).map(([k, n]) => `<p><b>${n}</b><br>${esc(r.content[k])}</p>`).join('')}${r.status === 'signed' ? `<p class="hint">Assinado por ${esc(r.signer_name)}${r.signer_council ? ` (${esc(r.signer_council)})` : ''}</p>` : ''}
        <div class="row" style="gap:6px;flex-wrap:wrap"><span class="grow"></span>${r.status === 'draft' ? `<button class="btn primary sm" data-ed="${r.id}">${icon('edit')}Continuar</button>` : `<button class="btn secondary sm" data-rl="${r.id}" data-on="${r.released_at ? 0 : 1}">${r.released_at ? 'Retirar do tutor' : 'Liberar ao tutor'}</button>`}</div></div>` })),
    ...C.weights.map(w => ({ at: w.date + 'T12:00', html: `<div class="hc-rec"><b>${fmtDateFull(w.date)}</b> ${badge('Peso', 'neutral')} ${kg(w.weight_g)} <span class="hint">· ${esc(w.author || '')}</span></div>` })),
    ...C.vaccines.map(v => ({ at: v.applied_date + 'T12:00', html: `<div class="hc-rec"><b>${fmtDateFull(v.applied_date)}</b> ${badge('Vacina', 'accent')} ${esc(v.name)}${v.next_date ? ` <span class="hint">· próxima ${fmtDateFull(v.next_date)}</span>` : ''}${v.vet ? ` <span class="hint">· ${esc(v.vet)}</span>` : ''}</div>` })),
    ...C.attachments.map(a => ({ at: a.created_at, html: `<div class="hc-rec"><b>${fmtDateTime(a.created_at)}</b> ${badge('Anexo', 'neutral')} ${esc(a.name || 'Arquivo')} <button class="btn secondary sm" data-av="${a.id}">Abrir</button></div>` }))].sort((a, b) => b.at.localeCompare(a.at));
  el.innerHTML = `<section class="card" style="margin-bottom:16px"><div class="row" style="gap:8px;flex-wrap:wrap;align-items:center"><h3 style="margin:0">${esc(P.name)}</h3><span class="hint">${esc(SP[P.species] || '')}${P.breed ? ' · ' + esc(P.breed) : ''} · tutor ${esc(P.tutor)}</span></div>
      <p class="hint" style="margin:6px 0">Identificador: <b>${esc(P.identifier || '—')}</b> · peso atual ${kg(P.weight_g)}${P.allergies ? ` · <b>Alergias:</b> ${esc(P.allergies)}` : ''}${C.siblings.length ? ` · mesmo tutor: ${C.siblings.map(s => `<a href="javascript:void 0" data-sb="${s.id}">${esc(s.name)}</a>`).join(', ')}` : ''}</p>
      <div class="row" style="gap:6px;flex-wrap:wrap"><button class="btn primary sm" id="vNew">${icon('plus')}Novo registro</button><button class="btn secondary sm" id="vW">Peso</button><button class="btn secondary sm" id="vA">${icon('upload')}Anexo</button><button class="btn secondary sm" id="vId">Identificador</button><button class="btn secondary sm" id="vEx">${icon('download')}Exportar</button><button class="btn secondary sm" id="vT">${icon('link')}Link do tutor</button></div></section>
    ${C.returns.filter(r => r.status === 'pending').length ? card('Retornos pendentes', C.returns.filter(r => r.status === 'pending').map(r => `<div class="hc-rec"><b>${fmtDateFull(r.due_date)}</b>${r.reason ? ` <span class="hint">· ${esc(r.reason)}</span>` : ''}
      <div class="row" style="gap:8px;align-items:center;margin-top:6px">${badge(r.late ? 'Atrasado' : 'Pendente', r.late ? 'destructive' : 'warning')}<span class="grow"></span><button class="btn secondary sm" data-rd="${r.id}">Realizado</button></div></div>`).join('')) : ''}
    ${card('Linha do tempo', ev.length ? ev.map(e => e.html).join('') : '<p class="hint">Nenhum evento ainda.</p>')}`;
  $$('[data-sb]', el).forEach(a => a.onclick = () => { st.vPet = a.dataset.sb; st.vRec = null; const s = $('#vp'); if (s) s.value = a.dataset.sb; chart(el, ctx); });
  $('#vNew', el).onclick = async () => { try { const r = await post(`/vet/pets/${P.id}/records`, { kind: 'consult' }); editor(r.id, P, C, redo); } catch (x) { toastError(x); } };
  $$('[data-ed]', el).forEach(b => b.onclick = () => editor(b.dataset.ed, P, C, redo));
  $$('[data-rl]', el).forEach(b => b.onclick = async () => { try { await post(`/vet/records/${b.dataset.rl}/release`, { release: b.dataset.on === '1' }); toast(b.dataset.on === '1' ? 'Liberado ao tutor' : 'Retirado do tutor'); redo(); } catch (x) { toastError(x); } });
  $$('[data-rd]', el).forEach(b => b.onclick = async () => { try { await post(`/vet/returns/${b.dataset.rd}/status`, { status: 'done' }); redo(); } catch (x) { toastError(x); } });
  $$('[data-av]', el).forEach(b => b.onclick = async () => { try { const a = await get('/vet/attachments/' + b.dataset.av); modal({ title: a.name || 'Anexo', size: 'lg', body: a.data.startsWith('data:image') ? `<img src="${esc(a.data)}" alt="" style="width:100%;border-radius:var(--radius)">` : `<a class="btn primary" href="${esc(a.data)}" download="${esc(a.name || 'anexo.pdf')}">Baixar PDF</a>`, actions: '<button class="btn primary" data-close>Fechar</button>' }); } catch (x) { toastError(x); } });
  $('#vW', el).onclick = () => { const m = modal({ title: `Peso · ${P.name}`, body: `<form id="wF" class="form-grid" novalidate><label class="field"><span>Peso (kg) *</span><input class="input num" name="kg" inputmode="decimal"></label><label class="field"><span>Data</span><input class="input" type="date" name="date" max="${C.today}" value="${C.today}"></label></form>`, actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Salvar</button>' });
    $('[data-ok]', m.el).onclick = async () => { const f = $('#wF', m.el); try { await post(`/vet/pets/${P.id}/weights`, { weight_kg: f.kg.value, date: f.date.value }); m.close(); redo(); } catch (x) { toastError(x); } }; };
  $('#vA', el).onclick = () => { const m = modal({ title: `Anexo · ${P.name}`, body: `<label class="field"><span>Arquivo (imagem ou PDF) *</span><input class="input" type="file" id="aF" accept="image/png,image/jpeg,image/webp,application/pdf"></label><label class="field" style="margin-top:8px"><span>Nome</span><input class="input" id="aN" maxlength="120"></label>`, actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Anexar</button>' });
    $('[data-ok]', m.el).onclick = async ev2 => { const file = $('#aF', m.el).files[0]; if (!file) return toast('Escolha o arquivo', { tone: 'error' }); if (file.size > 1.4e6) return toast('Arquivo grande demais (até ~1,4 MB)', { tone: 'error' });
      const data = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(file); }), b = ev2.currentTarget; busy(b, true);
      try { await post(`/vet/pets/${P.id}/attachments`, { data, name: $('#aN', m.el).value || file.name }); m.close(); redo(); } catch (x) { toastError(x); } finally { busy(b, false); } }; };
  $('#vId', el).onclick = () => { const m = modal({ title: 'Identificador do animal', body: `<label class="field"><span>Microchip ou registro</span><input class="input" id="iV" maxlength="40" value="${esc(P.identifier || '')}"></label>`, actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Salvar</button>' });
    $('[data-ok]', m.el).onclick = async () => { try { await put(`/vet/pets/${P.id}/identity`, { identifier: $('#iV', m.el).value }); m.close(); redo(); } catch (x) { toastError(x); } }; };
  $('#vEx', el).onclick = async ev2 => { const b = ev2.currentTarget; busy(b, true); try { await download(`/vet/pets/${P.id}/export`, 'prontuario.json'); toast('Prontuário exportado'); } catch (x) { toastError(x); } finally { busy(b, false); } };
  $('#vT', el).onclick = async () => { try { const r = await post(`/vet/tutors/${P.customer_id}/link`, {}), w = wa(r.phone, `Olá, ${String(r.name).split(' ')[0]}! Aqui estão as vacinas e os documentos dos seus pets: ${r.link}`);
    modal({ title: 'Link do tutor', body: `<p class="hint">O tutor vê a carteira de vacinas e só os documentos que você liberar. Gerar de novo desativa o link anterior.</p><div class="callout" style="margin-top:8px;word-break:break-all">${esc(r.link)}</div>`, actions: `<button class="btn secondary" data-close>Fechar</button>${w ? `<a class="btn primary" target="_blank" rel="noopener" href="${w}">Enviar no WhatsApp</a>` : ''}` }); } catch (x) { toastError(x); } };
  if (st.vRec) { const rid = st.vRec; st.vRec = null; if (C.records.some(r => r.id === rid && r.status === 'draft')) editor(rid, P, C, redo); }
}
// Editor do registro: salvamento automático preso ao animal; sem conexão mostra o último salvamento e tenta de novo
async function editor(rid, P, C, done) {
  let R; try { R = await get('/vet/records/' + rid); } catch (x) { return toastError(x); }
  if (R.pet.id !== P.id) return toast('Este rascunho é de outro animal', { tone: 'error' });
  let rev = R.rev, savedAt = R.updated_at, dirty = false, saving = false, timer = null, offline = null;
  const m = modal({ title: `${R.kind_label} · ${P.name}`, size: 'lg', body: `<p class="hint">Rascunho de <b>${esc(P.name)}</b> (${esc(SP[P.species] || '')}, tutor ${esc(P.tutor)}). Só você vê até assinar.</p>
      <form id="rF" class="form-grid" novalidate style="margin-top:8px"><label class="field"><span>Tipo</span><select class="select" name="kind">${opts(Object.entries(C.kinds), R.kind)}</select></label>
      ${C.fields.map(([k, n]) => `<label class="field full"><span>${n}</span><textarea class="textarea" name="${k}" maxlength="5000" rows="${k === 'complaint' || k === 'treatment' ? 3 : 2}">${esc(R.content[k] || '')}</textarea></label>`).join('')}
      <label class="field"><span>Vacina aplicada</span><input class="input" name="vac" maxlength="120" placeholder="Ex.: V10 (opcional)"></label><label class="field"><span>Próxima dose</span><input class="input" type="date" name="vnext" min="${C.today}"></label>
      <label class="field"><span>Retorno em (dias)</span><input class="input num" name="ret" inputmode="numeric" placeholder="Opcional"></label><label class="field"><span>Registro (CRMV)</span><input class="input" name="council" maxlength="40"></label>
      <label class="field full row" style="gap:8px;align-items:center"><input type="checkbox" name="rel"> <span>Liberar este documento ao tutor depois de assinar</span></label></form><p class="hint" id="rSt" aria-live="polite"></p>`,
    actions: '<button class="btn secondary" data-close>Fechar (fica salvo)</button><button class="btn primary" data-ok>Assinar</button>' });
  const f = $('#rF', m.el), stEl = $('#rSt', m.el), body = () => ({ kind: f.kind.value, ...Object.fromEntries(C.fields.map(([k]) => [k, f[k].value])) });
  const status = () => { stEl.innerHTML = offline ? `${badge('Sem conexão', 'destructive')} Alterações desde ${hms(offline)} não salvas; tentando de novo. Último salvamento: ${hms(savedAt)} (rascunho de ${esc(P.name)}).`
    : saving ? 'Salvando…' : dirty ? 'Alterações não salvas…' : `${badge('Rascunho salvo', 'success')} Último salvamento às ${hms(savedAt)} (versão ${rev}) · ${esc(P.name)}`; };
  const save = async () => { if (saving || !dirty) return; saving = true; status();
    try { const r = await put('/vet/records/' + rid, { ...body(), autosave: true, rev, pet_id: P.id }); rev = r.rev; savedAt = r.saved_at; dirty = false; offline = null; }
    catch (x) { if (x.status === 0) { offline = offline || new Date().toISOString(); clearTimeout(timer); timer = setTimeout(save, 5000); }
      else if (x.status === 409 && x.data && x.data.conflict) { const k = await confirmDialog({ title: 'O rascunho mudou em outro lugar', message: `Outra janela salvou este registro de ${P.name} às ${hms(x.data.saved_at)}. Manter o texto desta tela?`, confirm: 'Manter esta tela' }); rev = x.data.rev; if (!k) { C.fields.forEach(([fk]) => { f[fk].value = x.data.content[fk] || ''; }); dirty = false; } }
      else toastError(x); }
    finally { saving = false; status(); if (dirty && !offline) { clearTimeout(timer); timer = setTimeout(save, 1500); } } };
  f.addEventListener('input', () => { dirty = true; status(); clearTimeout(timer); timer = setTimeout(save, 1500); });
  window.addEventListener('online', () => { if (dirty) save(); });
  status();
  $('[data-ok]', m.el).onclick = async ev => { if (!await confirmDialog({ title: 'Assinar registro', message: `Assinar o registro de ${P.name}? Depois disso o texto não muda.`, confirm: 'Assinar' })) return;
    const b = ev.currentTarget; busy(b, true); clearTimeout(timer);
    try { const r = await post(`/vet/records/${rid}/sign`, { ...body(), rev, pet_id: P.id, council: f.council.value, release: f.rel.checked, return_days: f.ret.value || null, vaccine: f.vac.value ? { name: f.vac.value, next_date: f.vnext.value || null } : null });
      toast(r.already ? 'Este registro já estava assinado' : 'Registro assinado'); m.close(); done(); }
    catch (x) { toastError(x); } finally { busy(b, false); } };
}
