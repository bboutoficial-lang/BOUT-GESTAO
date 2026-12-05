// Perfil Nutricionista (dentro da Clínica): Painel Hoje, Avaliações (medidas) e Planos alimentares versionados
// (rascunho → conferir PDF → liberar ao paciente), link do paciente e entregas que podem ser repetidas.
import { get, post, put, download } from '../api.js';
import { $, $$, esc, icon, empty, errorBox, skeleton, modal, toast, toastError, busy, opts, badge, fmtDateFull, fmtDateTime, localToday, confirmDialog } from '../ui.js';

const pct = v => (v === null || v === undefined ? '—' : `${v.toLocaleString('pt-BR')}%`);
const KIND = { weight: ['Peso', 'kg'], height: ['Altura', 'cm'], waist: ['Cintura', 'cm'], hip: ['Quadril', 'cm'], arm: ['Braço', 'cm'], body_fat: ['Gordura corporal', '%'], muscle: ['Massa muscular', 'kg'], bmi: ['IMC', 'kg/m2'], other: ['Outra', 'other'] };
const UNITS = ['kg', 'g', 'cm', 'm', '%', 'kg/m2', 'mmHg', 'mg/dL', 'other'];
const VST = { draft: ['Rascunho', 'warning'], published: ['Liberado ao paciente', 'success'], superseded: ['Substituído', 'neutral'] };
const DST = { pending: ['Envio manual pendente', 'warning'], sent: ['Enviado', 'success'], error: ['Erro no envio', 'destructive'] };
const WEEK = ['Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado', 'Domingo'];
const card = (title, body, more = '') => `<section class="card" style="break-inside:avoid;margin-bottom:16px"><div class="card-h"><h3>${title}</h3>${more}</div>${body}</section>`;
const kpi = (l, v, h, attr = '') => `<div class="card kpi${attr ? ' click' : ''}" ${attr}><div class="l">${l}</div><div class="v num" style="font-size:22px">${v}</div><div class="hint">${h}</div></div>`;
const num = v => String(v).replace('.', ',');
const wa = (phone, text) => { const d = String(phone || '').replace(/\D/g, ''); if (d.length < 10) return null; return `https://wa.me/${d.length <= 11 ? '55' + d : d}?text=${encodeURIComponent(text)}`; };

/* ---------- Painel Hoje ---------- */
export async function nutritionToday(box, ctx) {
  const { S, st, go } = ctx, T = await get('/nutrition/today'), I = T.indicator, redo = () => nutritionToday(box, ctx);
  const open = pid => { st.nPat = pid; go(S.can.clinical ? 'planos-alim' : 'pacientes'); };
  box.innerHTML = `<div class="grid g4" style="margin-bottom:16px">
      ${kpi('Retornos realizados ÷ previstos', I.expected ? pct(I.pct) : '<span class="nb">sem base no período</span>', I.expected ? `${I.done} de ${I.expected} paciente(s) · ${fmtDateFull(I.from)} a ${fmtDateFull(I.to)}` : 'Nenhum retorno previsto no mês', 'data-ri tabindex="0" role="button"')}
      ${kpi('Avaliações de hoje', T.visits.length, `${T.visits.filter(v => v.evaluated).length} já avaliada(s)`)}
      ${kpi('Planos aguardando liberação', T.drafts.length, 'Rascunhos ainda não liberados ao paciente')}
      ${kpi('Entregas pendentes', T.deliveries.length, 'Planos liberados ainda não entregues')}</div>
    <div style="columns:2 320px;column-gap:16px">
    ${card('Avaliações de hoje', T.visits.length ? T.visits.map(v => `<div class="hc-rec"><b>${v.starts_at.slice(11, 16)}</b> · <b>${esc(v.patient)}</b><br><span class="hint">${esc(v.title || 'Consulta')} · ${esc(v.professional)}</span>
        <div class="row" style="gap:8px;align-items:center;margin-top:6px">${badge(v.evaluated ? 'Avaliado' : v.status === 'done' ? 'Atendido' : 'Agendado', v.evaluated ? 'success' : 'neutral')}<span class="grow"></span>${S.can.clinical && v.patient_id ? `<button class="btn secondary sm" data-op="${v.patient_id}">${icon('lock')}Abrir ficha</button>` : ''}</div></div>`).join('') : '<p class="hint">Nenhuma consulta hoje.</p>')}
    ${card('Planos aguardando liberação', T.drafts.length ? T.drafts.map(d => `<div class="hc-rec"><b>${esc(d.patient)}</b> · ${esc(d.title)} <span class="hint">· versão ${d.version} · ${d.days} dia(s), ${d.meals} refeição(ões) · editado ${fmtDateTime(d.updated_at)}</span>
        ${S.can.clinical ? `<div class="row" style="margin-top:6px"><span class="grow"></span><button class="btn primary sm" data-op="${d.patient_id}">Conferir e liberar</button></div>` : ''}</div>`).join('') : '<p class="hint">Nenhum rascunho.</p>')}
    ${card('Entregas pendentes', T.deliveries.length ? T.deliveries.map(d => `<div class="hc-rec"><b>${esc(d.patient)}</b> · ${esc(d.title)} v${d.version}<br><span class="hint">${esc(d.last_error || '')} · ${d.attempts} tentativa(s)</span>
        <div class="row" style="gap:8px;align-items:center;margin-top:6px">${badge(...DST[d.status])}<span class="grow"></span><button class="btn secondary sm" data-rt="${d.id}">Tentar de novo</button><button class="btn secondary sm" data-lk="${d.patient_id}">${icon('link')}Link</button></div></div>`).join('') : '<p class="hint">Nenhuma entrega pendente.</p>')}
    ${card('Retornos', T.returns.length ? `<div class="list">${T.returns.map(x => `<div><span class="t1"><a href="javascript:void 0" data-p="${x.patient_id}"><b>${esc(x.patient)}</b></a> · ${fmtDateFull(x.due_date)}${x.reason ? `<br><span class="hint">${esc(x.reason)}</span>` : ''}</span>${badge(x.late ? 'Atrasado' : 'Pendente', x.late ? 'destructive' : 'warning')}</div>`).join('')}</div>` : '<p class="hint">Nenhum retorno nos próximos 7 dias.</p>', '<button class="btn secondary sm" data-go="retornos">Ver retornos</button>')}</div>
    <p class="hint">Retornos realizados ÷ previstos = pacientes com retorno marcado como realizado ÷ pacientes com retorno previsto no período. Toque no indicador para mudar o período e ver os pacientes.</p>`;
  $$('[data-op]', box).forEach(b => b.onclick = () => open(b.dataset.op));
  $$('[data-p]', box).forEach(a => a.onclick = () => ctx.openPatient(ctx.app, a.dataset.p, redo));
  $$('[data-go]', box).forEach(b => b.onclick = () => { st.rst = 'pending'; go(b.dataset.go); });
  $$('[data-rt]', box).forEach(b => b.onclick = async () => { busy(b, true); try { const d = await post(`/nutrition/deliveries/${b.dataset.rt}/retry`); toast(d.status === 'sent' ? 'Plano enviado ao paciente' : d.last_error || 'Ainda pendente', { tone: d.status === 'sent' ? undefined : 'error' }); redo(); } catch (x) { toastError(x); } finally { busy(b, false); } });
  $$('[data-lk]', box).forEach(b => b.onclick = () => linkModal(b.dataset.lk));
  const ri = $('[data-ri]', box); if (ri) { const o = () => returnsModal(ctx); ri.onclick = o; ri.onkeydown = e => { if (e.key === 'Enter') o(); }; }
}
async function returnsModal(ctx) {
  let units = []; try { const u = await get('/units'); units = (Array.isArray(u) ? u : []).filter(x => !x.archived_at); } catch (_) { units = []; }
  const t = localToday(), m = modal({ title: 'Retornos realizados ÷ previstos', size: 'lg', body: `<div class="toolbar"><input class="input" type="date" id="r1" value="${t.slice(0, 8)}01" style="width:auto"><span class="hint">até</span><input class="input" type="date" id="r2" value="${t}" style="width:auto">
      ${units.length > 1 ? `<select class="select" id="ru" style="width:auto">${opts([['', 'Todas as unidades'], ...units.map(u => [u.id, u.name])], '')}</select>` : ''}</div><div id="rB">${skeleton(3)}</div>`, actions: '<button class="btn primary" data-close>Fechar</button>' });
  const load = async () => { const u = $('#ru', m.el);
    try { const r = await get(`/nutrition/returns?from=${$('#r1', m.el).value}&to=${$('#r2', m.el).value}${u && u.value ? '&unit=' + u.value : ''}`);
      $('#rB', m.el).innerHTML = `<p style="margin-bottom:8px"><b class="num" style="font-size:20px">${r.expected ? pct(r.pct) : '<span class="nb">sem base no período</span>'}</b> <span class="hint">· ${r.done} de ${r.expected} paciente(s)</span></p>
        ${r.rows.length ? `<div class="list">${r.rows.map(x => `<div><span class="t1"><a href="javascript:void 0" data-p="${x.patient_id}"><b>${esc(x.patient)}</b></a><br><span class="hint">${x.returns} retorno(s) previsto(s) · ${fmtDateFull(x.first_due)}${x.last_due !== x.first_due ? ' a ' + fmtDateFull(x.last_due) : ''}</span></span>${badge(x.done ? 'Realizado' : 'Não realizado', x.done ? 'success' : 'warning')}</div>`).join('')}</div>` : '<p class="hint">Nenhum retorno previsto no período.</p>'}`;
      $$('[data-p]', m.el).forEach(a => a.onclick = () => { m.close(); ctx.openPatient(ctx.app, a.dataset.p); });
    } catch (x) { $('#rB', m.el).innerHTML = errorBox(x, false); } };
  ['#r1', '#r2', '#ru'].forEach(s => { const e = $(s, m.el); if (e) e.onchange = load; }); load();
}
async function linkModal(patientId) {
  let r; try { r = await post(`/nutrition/patients/${patientId}/link`, {}); } catch (x) { return toastError(x); }
  const w = wa(r.phone, `Olá, ${String(r.name).split(' ')[0]}! Seu plano alimentar está aqui: ${r.link}`);
  const m = modal({ title: 'Link do paciente', body: `<p class="hint">O paciente abre só a versão liberada do plano e baixa o PDF. Gerar um novo link desativa o anterior.</p><div class="callout" style="margin-top:8px;word-break:break-all">${esc(r.link)}</div>`,
    actions: `<button class="btn secondary" data-rot>Gerar novo link</button><button class="btn secondary" data-cp>Copiar</button>${w ? `<a class="btn primary" target="_blank" rel="noopener" href="${w}">Abrir no WhatsApp</a>` : ''}` });
  $('[data-cp]', m.el).onclick = async () => { try { await navigator.clipboard.writeText(r.link); toast('Link copiado'); } catch (_) { toast('Copie o link manualmente'); } };
  $('[data-rot]', m.el).onclick = async () => { if (!await confirmDialog({ title: 'Gerar novo link', message: 'O link atual deixa de abrir. Envie o novo ao paciente.', confirm: 'Gerar' })) return; try { await post(`/nutrition/patients/${patientId}/link`, { rotate: true }); m.close(); linkModal(patientId); } catch (x) { toastError(x); } };
}

/* ---------- ficha nutricional: avaliações e planos ---------- */
export async function renderNutri(box, ctx, focus) {
  const { st } = ctx;
  box.innerHTML = `<div class="toolbar"><input class="input" type="search" id="nq" placeholder="Buscar paciente" value="${esc(st.nq || '')}" style="flex:1"><select class="select" id="np" style="flex:1"></select></div><div id="nB"></div>`;
  const sel = $('#np', box), el = $('#nB', box);
  const load = async () => { const r = await get('/health/patients?q=' + encodeURIComponent(st.nq || '')); sel.innerHTML = r.rows.length ? opts([['', 'Escolha o paciente'], ...r.rows.map(p => [p.id, p.name + (p.phone ? ' · ' + p.phone : '')])], st.nPat || '') : '<option value="">Nenhum paciente</option>'; };
  let tm; $('#nq', box).oninput = e => { clearTimeout(tm); tm = setTimeout(() => { st.nq = e.target.value.trim(); load(); }, 300); };
  const show = async () => { if (!st.nPat) { el.innerHTML = empty(focus === 'eval' ? 'activity' : 'file-text', 'Escolha o paciente', focus === 'eval' ? 'Registre as medidas com valor, unidade e data.' : 'Monte o plano alimentar por dia, com refeições, porções e substituições, e libere ao paciente.'); return; } await sheet(el, ctx, focus); };
  sel.onchange = () => { st.nPat = sel.value; show(); };
  await load(); await show();
}
async function sheet(el, ctx, focus) {
  const pid = ctx.st.nPat; el.innerHTML = skeleton(4);
  let N; try { N = await get(`/nutrition/patients/${pid}`); } catch (x) { el.innerHTML = errorBox(x, false); return; }
  const redo = () => sheet(el, ctx, focus), draft = N.versions.find(v => v.status === 'draft'), pubV = N.versions.find(v => v.status === 'published');
  const evals = card(`Avaliações · ${esc(N.patient.name)}`, N.evaluations.length ? N.evaluations.map(e => `<div class="hc-rec"><b>${fmtDateFull(e.date)}</b> <span class="hint">· ${esc(e.author || '')}</span>
      <div class="chips" style="margin-top:6px">${e.measures.map(m => `<span class="badge neutral">${esc(m.kind === 'other' ? m.label : KIND[m.kind][0])}: ${num(m.value)} ${m.unit === 'other' ? '' : esc(m.unit)}</span>`).join('')}</div>${e.notes ? `<p class="hint">${esc(e.notes)}</p>` : ''}</div>`).join('') : '<p class="hint">Nenhuma avaliação registrada.</p>',
    `<button class="btn primary sm" id="nEv">${icon('plus')}Nova avaliação</button>`);
  const verRow = v => { const [t, tone] = VST[v.status];
    return `<div class="hc-rec"><b>${esc(v.title)}</b> · versão ${v.version} ${badge(t, tone)}<br><span class="hint">${v.days} dia(s), ${v.meals} refeição(ões), ${v.substitutions} substituição(ões) · ${v.published_at ? `liberado ${fmtDateTime(v.published_at)} por ${esc(v.published_by || '')}` : `editado ${fmtDateTime(v.updated_at)}`}</span>
      <div class="row" style="gap:6px;flex-wrap:wrap;margin-top:6px"><span class="grow"></span>
        ${v.status === 'draft' ? `<button class="btn secondary sm" data-ed="${v.id}">${icon('edit')}Editar</button><button class="btn secondary sm" data-ds="${v.id}">Descartar</button>` : ''}
        <button class="btn secondary sm" data-ck="${v.id}">${icon('check-square')}Conferir PDF</button><button class="btn secondary sm" data-pdf="${v.id}">${icon('download')}PDF</button>
        ${v.status === 'draft' ? `<button class="btn primary sm" data-pb="${v.id}">Liberar ao paciente</button>` : ''}
        ${v.status === 'published' ? `<button class="btn primary sm" data-dv="${v.id}">Enviar ao paciente</button>` : ''}
        ${v.status !== 'draft' && !draft ? `<button class="btn secondary sm" data-cp="${v.id}">Nova versão a partir desta</button>` : ''}</div></div>`; };
  const plans = card('Plano alimentar', `${!N.versions.length ? '<p class="hint">Nenhum plano ainda.</p>' : ''}
      ${draft ? `<p class="hint" style="margin:0 0 4px">Rascunho (o paciente ainda não vê):</p>${verRow(draft)}` : ''}
      ${pubV ? `<p class="hint" style="margin:10px 0 4px">Versão que o paciente está seguindo:</p>${verRow(pubV)}` : ''}
      ${N.versions.filter(v => v.status === 'superseded').length ? `<details class="hc-rec"><summary>Histórico profissional (${N.versions.filter(v => v.status === 'superseded').length} versão(ões) anterior(es))</summary>${N.versions.filter(v => v.status === 'superseded').map(verRow).join('')}</details>` : ''}
      ${N.deliveries.length ? `<h4 style="margin:12px 0 4px">Entregas</h4>${N.deliveries.map(d => `<div class="hc-rec">Versão ${d.version} · ${d.channel === 'whatsapp' ? 'WhatsApp' : 'manual'} · ${d.attempts} tentativa(s)${d.last_error ? `<br><span class="hint">${esc(d.last_error)}</span>` : ''}
        <div class="row" style="gap:8px;align-items:center;margin-top:6px">${badge(...DST[d.status])}${d.sent_at ? `<span class="hint">${fmtDateTime(d.sent_at)}</span>` : ''}<span class="grow"></span>${d.status !== 'sent' ? `<button class="btn secondary sm" data-rt="${d.id}">Tentar de novo</button>` : ''}</div></div>`).join('')}` : ''}`,
    `${!draft ? `<button class="btn primary sm" id="nNew">${icon('plus')}${N.versions.length ? 'Novo plano' : 'Criar plano'}</button>` : ''}<button class="btn secondary sm" id="nLk">${icon('link')}Link do paciente</button>`);
  el.innerHTML = focus === 'eval' ? evals + plans : plans + evals;
  const ev = $('#nEv', el); if (ev) ev.onclick = () => evalForm(N, redo);
  const nw = $('#nNew', el); if (nw) nw.onclick = () => planEditor(N, null, redo);
  $('#nLk', el).onclick = () => linkModal(pid);
  const find = id => N.versions.find(v => v.id === id);
  $$('[data-ed]', el).forEach(b => b.onclick = () => planEditor(N, find(b.dataset.ed), redo));
  $$('[data-ds]', el).forEach(b => b.onclick = async () => { if (!await confirmDialog({ title: 'Descartar rascunho', message: 'O rascunho é apagado. A versão liberada continua valendo.', confirm: 'Descartar', tone: 'destructive' })) return; try { await post(`/nutrition/plans/${b.dataset.ds}/discard`); redo(); } catch (x) { toastError(x); } });
  $$('[data-ck]', el).forEach(b => b.onclick = () => checkModal(b.dataset.ck));
  $$('[data-pdf]', el).forEach(b => b.onclick = async () => { busy(b, true); try { await download(`/nutrition/plans/${b.dataset.pdf}/pdf`, 'plano.pdf'); } catch (x) { toastError(x); } finally { busy(b, false); } });
  $$('[data-cp]', el).forEach(b => b.onclick = async () => { try { await post(`/nutrition/plans/${b.dataset.cp}/copy`); toast('Nova versão criada como rascunho. Edite e libere quando estiver pronta.'); redo(); } catch (x) { toastError(x); } });
  $$('[data-pb]', el).forEach(b => b.onclick = () => publishModal(find(b.dataset.pb), redo));
  $$('[data-dv]', el).forEach(b => b.onclick = async () => { busy(b, true); try { const d = await post(`/nutrition/plans/${b.dataset.dv}/deliver`); toast(d.status === 'sent' ? 'Plano enviado ao paciente' : d.last_error || 'Entrega pendente', { tone: d.status === 'sent' ? undefined : 'error' }); redo(); } catch (x) { toastError(x); } finally { busy(b, false); } });
  $$('[data-rt]', el).forEach(b => b.onclick = async () => { busy(b, true); try { const d = await post(`/nutrition/deliveries/${b.dataset.rt}/retry`); toast(d.status === 'sent' ? 'Plano enviado ao paciente' : d.last_error || 'Ainda pendente', { tone: d.status === 'sent' ? undefined : 'error' }); redo(); } catch (x) { toastError(x); } finally { busy(b, false); } });
}
function evalForm(N, done) {
  const row = (k = 'weight') => `<div class="row mr" style="gap:6px;flex-wrap:wrap;margin-bottom:6px"><select class="select" data-k="kind" style="width:150px">${opts(Object.entries(KIND).map(([k2, [n]]) => [k2, n]), k)}</select><input class="input" data-k="label" maxlength="60" placeholder="Nome (outra)" style="width:120px"><input class="input num" data-k="value" inputmode="decimal" placeholder="Valor" style="width:90px"><select class="select" data-k="unit" style="width:90px">${opts(UNITS.map(u => [u, u === 'other' ? '—' : u]), KIND[k][1])}</select></div>`;
  const m = modal({ title: 'Nova avaliação', size: 'lg', body: `<label class="field"><span>Data</span><input class="input" type="date" id="eD" max="${N.today}" value="${N.today}" style="width:auto"></label>
      <h4 style="margin:12px 0 6px">Medidas</h4><div id="eM">${['weight', 'height', 'waist'].map(row).join('')}</div><button class="btn secondary sm" id="eAdd">${icon('plus')}Medida</button>
      <label class="field" style="margin-top:10px"><span>Observações</span><textarea class="textarea" id="eN" maxlength="4000" rows="3"></textarea></label>`,
    actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Salvar avaliação</button>' });
  const bindRow = r => { const k = $('[data-k=kind]', r), u = $('[data-k=unit]', r), l = $('[data-k=label]', r); const s = () => { l.hidden = k.value !== 'other'; }; k.onchange = () => { u.value = KIND[k.value][1]; s(); }; s(); };
  $$('.mr', m.el).forEach(bindRow);
  $('#eAdd', m.el).onclick = () => { $('#eM', m.el).insertAdjacentHTML('beforeend', row('other')); bindRow($$('.mr', m.el).pop()); };
  $('[data-ok]', m.el).onclick = async ev => { const measures = $$('.mr', m.el).map(r => ({ kind: $('[data-k=kind]', r).value, label: $('[data-k=label]', r).value, value: $('[data-k=value]', r).value.trim(), unit: $('[data-k=unit]', r).value })).filter(x => x.value !== '');
    const b = ev.currentTarget; busy(b, true);
    try { await post(`/nutrition/patients/${N.patient.id}/evaluations`, { date: $('#eD', m.el).value, measures, notes: $('#eN', m.el).value }); toast('Avaliação salva'); m.close(); done(); } catch (x) { toastError(x); } finally { busy(b, false); } };
}
// Editor do plano: cada refeição com alimentos e substituições, uma por linha ("alimento | porção")
const toLines = list => (list || []).map(x => x.food + (x.portion ? ' | ' + x.portion : '')).join('\n');
const fromLines = s => s.split('\n').map(l => l.trim()).filter(Boolean).map(l => { const [food, ...rest] = l.split('|'); return { food: food.trim(), portion: rest.join('|').trim() || null }; });
function planEditor(N, v, done) {
  const base = v && v.content ? v.content : { days: [{ label: WEEK[0], meals: [{ name: 'Café da manhã', time: '07:00', items: [], substitutions: [] }, { name: 'Almoço', time: '12:00', items: [], substitutions: [] }, { name: 'Jantar', time: '19:00', items: [], substitutions: [] }] }], guidance: '' };
  const mealHtml = (mm = {}) => `<div class="hc-rec meal"><div class="row" style="gap:6px;flex-wrap:wrap"><input class="input" data-m="name" maxlength="60" placeholder="Refeição" value="${esc(mm.name || '')}" style="flex:1;min-width:140px"><input class="input" type="time" data-m="time" value="${esc(mm.time || '')}" style="width:120px"><button class="icon-btn" data-rm-meal aria-label="Remover refeição">${icon('trash')}</button></div>
    <label class="field" style="margin-top:6px"><span>Alimentos (um por linha: alimento | porção)</span><textarea class="textarea" data-m="items" rows="3">${esc(toLines(mm.items))}</textarea></label>
    <label class="field"><span>Substituições (uma por linha)</span><textarea class="textarea" data-m="subs" rows="2">${esc(toLines(mm.substitutions))}</textarea></label>
    <label class="field"><span>Observação</span><input class="input" data-m="notes" maxlength="300" value="${esc(mm.notes || '')}"></label></div>`;
  const dayHtml = (d = {}) => `<details class="card day" open style="margin-bottom:10px"><summary class="row" style="gap:8px;align-items:center;cursor:pointer;flex-wrap:wrap"><input class="input" data-d="label" maxlength="40" value="${esc(d.label || '')}" style="max-width:180px;flex:1;min-width:120px"><span class="grow"></span><button class="btn secondary sm" data-dup>Copiar dia</button><button class="icon-btn" data-rm-day aria-label="Remover dia">${icon('trash')}</button></summary>
    <div class="meals">${(d.meals || []).map(mealHtml).join('')}</div><button class="btn secondary sm" data-add-meal style="margin-top:6px">${icon('plus')}Refeição</button></details>`;
  const m = modal({ title: v ? `Plano · versão ${v.version} (rascunho)` : 'Novo plano alimentar', size: 'lg', body: `<label class="field"><span>Título *</span><input class="input" id="pT" maxlength="120" value="${esc(v ? v.title : 'Plano alimentar')}"></label>
      <div id="pDays" style="margin-top:10px">${base.days.map(dayHtml).join('')}</div><div class="row" style="gap:6px;flex-wrap:wrap"><button class="btn secondary sm" id="pAddDay">${icon('plus')}Dia</button><button class="btn secondary sm" id="pWeek">Completar a semana (copia o último dia)</button></div>
      <label class="field" style="margin-top:10px"><span>Orientações gerais</span><textarea class="textarea" id="pG" maxlength="3000" rows="3">${esc(base.guidance || '')}</textarea></label><p class="hint">Salvar mantém como rascunho: o paciente continua vendo a versão liberada até você liberar esta.</p>`,
    actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Salvar rascunho</button>' });
  const days = $('#pDays', m.el);
  const read = () => ({ title: $('#pT', m.el).value, guidance: $('#pG', m.el).value, days: $$('.day', days).map(d => ({ label: $('[data-d=label]', d).value, meals: $$('.meal', d).map(x => ({ name: $('[data-m=name]', x).value, time: $('[data-m=time]', x).value || null, items: fromLines($('[data-m=items]', x).value), substitutions: fromLines($('[data-m=subs]', x).value), notes: $('[data-m=notes]', x).value })) })) });
  const nextLabel = () => WEEK[$$('.day', days).length % 7];
  days.addEventListener('click', e => {
    const t = e.target.closest('button'); if (!t) return; const d = t.closest('.day');
    if (t.hasAttribute('data-rm-meal')) { e.preventDefault(); t.closest('.meal').remove(); }
    else if (t.hasAttribute('data-add-meal')) { e.preventDefault(); $('.meals', d).insertAdjacentHTML('beforeend', mealHtml()); }
    else if (t.hasAttribute('data-rm-day')) { e.preventDefault(); d.remove(); }
    else if (t.hasAttribute('data-dup')) { e.preventDefault(); const cur = read().days[$$('.day', days).indexOf(d)]; d.insertAdjacentHTML('afterend', dayHtml({ ...cur, label: nextLabel() })); }
  });
  $('#pAddDay', m.el).onclick = () => days.insertAdjacentHTML('beforeend', dayHtml({ label: nextLabel(), meals: [{}] }));
  $('#pWeek', m.el).onclick = () => { const all = read().days, last = all[all.length - 1]; for (let i = all.length; i < 7; i++) days.insertAdjacentHTML('beforeend', dayHtml({ ...last, label: WEEK[i] })); };
  $('[data-ok]', m.el).onclick = async ev => { const b = ev.currentTarget; busy(b, true);
    try { if (v) await put(`/nutrition/plans/${v.id}`, read()); else await post(`/nutrition/patients/${N.patient.id}/plans`, read()); toast('Rascunho salvo'); m.close(); done(); } catch (x) { toastError(x); } finally { busy(b, false); } };
}
async function checkModal(id) {
  let r; try { r = await get(`/nutrition/plans/${id}/pdf?check=1`); } catch (x) { return toastError(x); }
  modal({ title: 'Conferência do PDF', size: 'lg', body: `<div class="callout" style="margin-bottom:10px">${r.ok ? badge('Todas as refeições chegaram ao PDF', 'success') : badge('Faltam itens no PDF', 'destructive')} <span>${r.found.days}/${r.expected.days} dia(s) · ${r.found.meals}/${r.expected.meals} refeição(ões) · ${r.found.substitutions}/${r.expected.substitutions} substituição(ões) · ${r.pages} página(s)</span></div>
      ${r.warnings.length ? `<div class="callout" style="margin-bottom:10px">${r.warnings.map(esc).join('<br>')}</div>` : ''}
      ${r.check.map(d => `<div class="hc-rec"><b>${esc(d.day)}</b> ${badge(d.found ? 'no PDF' : 'faltando', d.found ? 'success' : 'destructive')}<br>${d.meals.map(x => `<span class="hint">${esc(x.meal)}: alimentos ${x.items}, substituições ${x.substitutions}</span> ${x.ok ? '' : badge('faltando', 'destructive')}`).join('<br>')}</div>`).join('')}`,
    actions: '<button class="btn primary" data-close>Fechar</button>' });
}
async function publishModal(v, done) {
  let r; try { r = await get(`/nutrition/plans/${v.id}/pdf?check=1`); } catch (x) { return toastError(x); }
  const m = modal({ title: `Liberar versão ${v.version} ao paciente`, body: `<p>${r.ok ? badge('PDF conferido', 'success') : badge('PDF com itens faltando', 'destructive')} ${r.found.days} dia(s), ${r.found.meals} refeição(ões), ${r.found.substitutions} substituição(ões).</p>
      <p class="hint" style="margin-top:8px">Ao liberar, o paciente passa a ver esta versão pelo link e a versão anterior vai para o histórico profissional.</p>
      <label class="row" style="gap:8px;align-items:center;margin-top:10px"><input type="checkbox" id="pDl" checked> Enviar ao paciente agora (WhatsApp conectado ou envio manual)</label>`,
    actions: `<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok ${r.ok ? '' : 'disabled'}>Liberar</button>` });
  $('[data-ok]', m.el).onclick = async ev => { const b = ev.currentTarget; busy(b, true);
    try { const x = await post(`/nutrition/plans/${v.id}/publish`, { deliver: $('#pDl', m.el).checked }); m.close(); toast(x.delivery ? (x.delivery.status === 'sent' ? 'Plano liberado e enviado' : `Plano liberado. ${x.delivery.last_error || 'Entrega pendente'}`) : 'Plano liberado'); done(); }
    catch (x) { toastError(x); } finally { busy(b, false); } };
}
