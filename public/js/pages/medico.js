// Perfil Médico de consultório (dentro da Clínica): Painel Hoje, Recepção (check-in, fila e importação de agenda com
// conferência por dia) e Atendimentos (registro com salvamento automático protegido e conclusão única).
import { get, post, put } from '../api.js';
import { $, $$, esc, icon, empty, errorBox, skeleton, modal, toast, toastError, busy, opts, badge, fmtDateFull, fmtDateTime, localToday, confirmDialog } from '../ui.js';

const hm = s => (s ? new Date(s).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '—');
const hms = s => new Date(s).toLocaleTimeString('pt-BR');
const minTxt = m => (m === null || m === undefined ? '—' : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`);
const ST = { waiting: ['Aguardando', 'warning'], in_progress: ['Em atendimento', 'accent'], done: ['Concluído', 'success'], canceled: ['Cancelado', 'neutral'] };
const MOD = { in_person: 'Presencial', telehealth: 'Teleconsulta', home: 'Domiciliar' };
const FIELDS = [['complaint', 'Queixa / motivo'], ['procedure', 'Exame e procedimentos'], ['evolution', 'Evolução / hipótese'], ['guidance', 'Conduta e orientações']];
const card = (title, body, more = '') => `<section class="card" style="break-inside:avoid;margin-bottom:16px"><div class="card-h"><h3>${title}</h3>${more}</div>${body}</section>`;
const kpi = (l, v, h, attr = '') => `<div class="card kpi${attr ? ' click' : ''}" ${attr}><div class="l">${l}</div><div class="v num" style="font-size:22px">${v}</div><div class="hint">${h}</div></div>`;
const encRow = (e, S, extra = '') => { const [t, tone] = ST[e.status];
  return `<div class="hc-rec"><b>${esc(e.patient)}</b> <span class="hint">· chegou ${hm(e.arrived_at)}${e.scheduled_at ? ` (marcado ${e.scheduled_at.slice(11, 16)})` : ''}</span><br><span class="hint">${esc(e.professional)} · ${MOD[e.modality]}${e.wait_min !== null ? ` · espera ${minTxt(e.wait_min)}` : ''}</span>
    <div class="row" style="gap:8px;flex-wrap:wrap;align-items:center;margin-top:6px">${badge(t, tone)}<span class="grow"></span>
    ${S.can.clinical && e.status === 'waiting' ? `<button class="btn primary sm" data-st="${e.id}">${icon('lock')}Abrir atendimento</button>` : ''}${S.can.clinical && e.status === 'in_progress' ? `<button class="btn primary sm" data-op="${e.id}">${icon('edit')}Continuar</button>` : ''}${extra}</div></div>`; };

function bindEnc(box, ctx, redo) {
  $$('[data-st]', box).forEach(b => b.onclick = async () => { busy(b, true); try { await post(`/health/encounters/${b.dataset.st}/start`); encounterEditor(b.dataset.st, ctx, redo); } catch (x) { toastError(x); } finally { busy(b, false); } });
  $$('[data-op]', box).forEach(b => b.onclick = () => encounterEditor(b.dataset.op, ctx, redo));
  $$('[data-cx]', box).forEach(b => b.onclick = () => { const m = modal({ title: 'Cancelar chegada', body: '<label class="field"><span>Motivo *</span><input class="input" id="cxR" maxlength="300" placeholder="Ex.: registrada por engano"></label>', actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn primary" data-ok>Cancelar chegada</button>' });
    $('[data-ok]', m.el).onclick = async () => { try { await post(`/health/encounters/${b.dataset.cx}/cancel`, { reason: $('#cxR', m.el).value }); m.close(); redo(); } catch (x) { toastError(x); } }; });
  $$('[data-ci]', box).forEach(b => b.onclick = async () => { busy(b, true); try { await post('/health/encounters/checkin', { appointment_id: b.dataset.ci, modality: b.dataset.mod || 'in_person' }); toast('Chegada registrada'); redo(); } catch (x) { toastError(x); } finally { busy(b, false); } });
}

/* ---------- Painel Hoje ---------- */
export async function medicalToday(box, ctx) {
  const { S, st, go } = ctx, t = localToday();
  const [Q, W, T] = await Promise.all([get('/health/encounters'), get(`/health/wait?from=${t.slice(0, 8)}01&to=${t}`), get('/health/today')]);
  const wait = Q.rows.filter(e => e.status === 'waiting'), open = Q.rows.filter(e => e.status === 'in_progress');
  box.innerHTML = `<div class="grid" style="margin-bottom:16px;grid-template-columns:repeat(auto-fit,minmax(min(100%,200px),1fr))">
      ${kpi('Mediana da chegada ao início', W.count ? minTxt(W.median_min) : 'sem base no período', W.count ? `${W.count} atendimento(s) · ${fmtDateFull(W.from)} a ${fmtDateFull(W.to)}` : 'Nenhum atendimento iniciado no mês', 'data-wt tabindex="0" role="button"')}
      ${kpi('Fila de chegada', wait.length, wait.length ? `maior espera ${minTxt(Math.max(...wait.map(e => e.wait_min || 0)))}` : 'Ninguém aguardando')}
      ${kpi('Consultas abertas', open.length, 'Em atendimento agora')}
      ${kpi('Retornos previstos', T.returns.length, 'Pendentes nos próximos 7 dias')}</div>
    <div style="columns:2 320px;column-gap:16px">
    ${card('Fila de chegada', wait.length ? `<div>${wait.map(e => encRow(e, S, S.can.manage ? `<button class="icon-btn" data-cx="${e.id}" aria-label="Cancelar chegada">${icon('trash')}</button>` : '')).join('')}</div>` : '<p class="hint">Ninguém aguardando.</p>', S.can.manage ? `<button class="btn secondary sm" data-go="recepcao">${icon('users')}Recepção</button>` : '')}
    ${card('Consultas abertas', open.length ? `<div>${open.map(e => encRow(e, S)).join('')}</div>` : '<p class="hint">Nenhuma consulta aberta.</p>', S.can.clinical ? `<button class="btn secondary sm" data-go="atendimentos">${icon('activity')}Atendimentos</button>` : '')}
    ${Q.pending && Q.pending.length ? card('Agendados ainda sem chegada', `<div>${Q.pending.map(a => `<div class="hc-rec"><b>${a.starts_at.slice(11, 16)}</b> · <b>${esc(a.patient)}</b><br><span class="hint">${esc(a.professional)}</span><div class="row" style="margin-top:6px"><span class="grow"></span><button class="btn secondary sm" data-ci="${a.id}">Chegou</button></div></div>`).join('')}</div>`) : ''}
    ${card('Retornos previstos', T.returns.length ? `<div class="list">${T.returns.map(x => `<div><span class="t1"><a href="javascript:void 0" data-p="${x.patient_id}"><b>${esc(x.patient)}</b></a> · ${fmtDateFull(x.due_date)}${x.reason ? `<br><span class="hint">${esc(x.reason)}</span>` : ''}</span>${badge(x.late ? 'Atrasado' : 'Pendente', x.late ? 'destructive' : 'warning')}</div>`).join('')}</div>` : '<p class="hint">Nenhum retorno nos próximos 7 dias.</p>', '<button class="btn secondary sm" data-go="retornos">Ver retornos</button>')}</div>
    <p class="hint">Espera = minutos da chegada (check-in da recepção) ao início do atendimento pelo médico; mediana do mês até hoje. Toque no indicador para mudar o período e ver os atendimentos de origem.</p>`;
  const redo = () => medicalToday(box, ctx);
  bindEnc(box, ctx, redo);
  $$('[data-go]', box).forEach(b => b.onclick = () => { if (b.dataset.go === 'retornos') st.rst = 'pending'; go(b.dataset.go); });
  $$('[data-p]', box).forEach(a => a.onclick = () => ctx.openPatient(ctx.app, a.dataset.p, redo));
  const w = $('[data-wt]', box); if (w) { const open2 = () => waitModal(); w.onclick = open2; w.onkeydown = e => { if (e.key === 'Enter') open2(); }; }
}
async function waitModal() {
  let units = []; try { const u = await get('/units'); units = (Array.isArray(u) ? u : []).filter(x => !x.archived_at); } catch (_) { units = []; }
  const t = localToday(), m = modal({ title: 'Mediana de minutos da chegada ao início', size: 'lg', body: `<div class="toolbar"><input class="input" type="date" id="w1" value="${t.slice(0, 8)}01" style="width:auto"><span class="hint">até</span><input class="input" type="date" id="w2" value="${t}" style="width:auto">
      ${units.length > 1 ? `<select class="select" id="wu" style="width:auto">${opts([['', 'Todas as unidades'], ...units.map(u => [u.id, u.name])], '')}</select>` : ''}</div><div id="wB">${skeleton(3)}</div>`, actions: '<button class="btn primary" data-close>Fechar</button>' });
  const load = async () => { const u = $('#wu', m.el);
    try { const r = await get(`/health/wait?from=${$('#w1', m.el).value}&to=${$('#w2', m.el).value}${u && u.value ? '&unit=' + u.value : ''}`);
      $('#wB', m.el).innerHTML = `<p style="margin-bottom:8px"><b class="num" style="font-size:20px">${r.count ? minTxt(r.median_min) : 'sem base no período'}</b> <span class="hint">· ${r.count} atendimento(s) iniciado(s)</span></p>
        ${r.rows.length ? `<div class="list">${r.rows.map(e => `<div><span class="t1"><b>${esc(e.patient)}</b> · ${fmtDateFull(e.arrived_at.slice(0, 10))}<br><span class="hint">chegou ${hm(e.arrived_at)} · início ${hm(e.started_at)} · ${esc(e.professional)}${e.unit ? ' · ' + esc(e.unit) : ''}</span></span><b class="num">${minTxt(e.wait_min)}</b></div>`).join('')}</div>` : '<p class="hint">Nenhum atendimento no período.</p>'}`;
    } catch (x) { $('#wB', m.el).innerHTML = errorBox(x, false); } };
  ['#w1', '#w2', '#wu'].forEach(s => { const e = $(s, m.el); if (e) e.onchange = load; }); load();
}

/* ---------- Recepção ---------- */
export async function renderRecepcao(box, ctx) {
  const { S } = ctx, Q = await get('/health/encounters'), I = S.can.schedule ? await get('/schedule/imports').catch(() => ({ rows: [] })) : { rows: [] };
  const redo = () => renderRecepcao(box, ctx);
  box.innerHTML = `<div class="row" style="gap:6px;margin-bottom:12px;flex-wrap:wrap">${S.can.manage ? `<button class="btn primary" id="rWalk">${icon('plus')}Chegada sem agendamento</button>` : ''}${S.can.schedule ? `<button class="btn secondary" id="rImp">${icon('upload')}Importar agenda</button>` : ''}</div>
    <div style="columns:2 320px;column-gap:16px">
    ${Q.pending ? card('Agendados hoje · registrar chegada', Q.pending.length ? `<div>${Q.pending.map(a => `<div class="hc-rec"><b>${a.starts_at.slice(11, 16)}</b> · <b>${esc(a.patient)}</b><br><span class="hint">${esc(a.title || 'Consulta')} · ${esc(a.professional)}</span>
          <div class="row" style="gap:8px;flex-wrap:wrap;align-items:center;margin-top:6px"><select class="select" data-md="${a.id}" style="width:auto">${opts(Object.entries(MOD), 'in_person')}</select><span class="grow"></span><button class="btn primary sm" data-ci="${a.id}">Chegou</button></div></div>`).join('')}</div>` : '<p class="hint">Todos os agendados de hoje já chegaram (ou não há agenda).</p>') : ''}
    ${card('Fila do dia', Q.rows.length ? `<div>${Q.rows.map(e => encRow(e, S, S.can.manage && e.status === 'waiting' ? `<button class="icon-btn" data-cx="${e.id}" aria-label="Cancelar chegada">${icon('trash')}</button>` : '')).join('')}</div>` : '<p class="hint">Nenhuma chegada registrada hoje.</p>')}
    ${I.rows.length ? card('Agendas importadas', `<div class="list">${I.rows.map(b => `<div><span class="t1"><b>${esc(b.source_name || 'Importação')}</b> · ${fmtDateTime(b.created_at)}<br><span class="hint">${b.rows_total} linha(s)${b.errors ? ` · ${b.errors} com erro` : ''}</span></span>${badge(b.errors ? 'Com pendências' : 'Conferir', b.errors ? 'destructive' : 'neutral')}<button class="btn secondary sm" data-ck="${b.id}">Conferência por dia</button></div>`).join('')}</div>`) : ''}</div>`;
  $$('[data-md]', box).forEach(s => s.onchange = () => { const b = $(`[data-ci="${s.dataset.md}"]`, box); if (b) b.dataset.mod = s.value; });
  bindEnc(box, ctx, redo);
  const wk = $('#rWalk', box); if (wk) wk.onclick = () => walkIn(S, redo);
  const im = $('#rImp', box); if (im) im.onclick = () => importModal(redo);
  $$('[data-ck]', box).forEach(b => b.onclick = () => checkModal(b.dataset.ck, redo));
}
async function walkIn(S, done) {
  const profs = S.professionals.filter(p => !p.archived_at);
  const m = modal({ title: 'Chegada sem agendamento', body: `<form id="wF" class="form-grid" novalidate><label class="field full"><span>Paciente *</span><input class="input" type="search" id="wq" placeholder="Buscar por nome, telefone ou CPF"><select class="select" name="patient_id" style="margin-top:6px"></select></label>
      <label class="field"><span>Profissional *</span><select class="select" name="professional_id">${opts(profs.map(p => [p.id, p.name]), (profs[0] || {}).id || '')}</select></label>
      <label class="field"><span>Modalidade</span><select class="select" name="modality">${opts(Object.entries(MOD), 'in_person')}</select></label></form>`,
    actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Registrar chegada</button>' });
  const f = $('#wF', m.el), load = async q => { const r = await get('/health/patients?q=' + encodeURIComponent(q || '')); f.patient_id.innerHTML = r.rows.length ? opts(r.rows.map(p => [p.id, p.name + (p.phone ? ' · ' + p.phone : '')]), '') : '<option value="">Nenhum paciente</option>'; };
  let tm; $('#wq', m.el).oninput = e => { clearTimeout(tm); tm = setTimeout(() => load(e.target.value.trim()), 250); }; load('');
  $('[data-ok]', m.el).onclick = async ev => { const b = ev.currentTarget; busy(b, true);
    try { await post('/health/encounters/checkin', { patient_id: f.patient_id.value, professional_id: f.professional_id.value, modality: f.modality.value }); toast('Chegada registrada'); m.close(); done(); } catch (x) { toastError(x); } finally { busy(b, false); } };
}
// Arquivo CSV (referência;data;hora;duração;profissional;paciente;telefone) ou JSON { rows: [...] }
function parseAgenda(text) {
  const s = text.trim(); if (s.startsWith('{') || s.startsWith('[')) { const j = JSON.parse(s); return Array.isArray(j) ? j : j.rows || []; }
  const lines = s.split(/\r?\n/).filter(l => l.trim()), sep = (lines[0].match(/;/g) || []).length >= (lines[0].match(/,/g) || []).length ? ';' : ',';
  const head = lines[0].split(sep).map(h => h.trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''));
  const col = (...n) => head.findIndex(h => n.includes(h));
  const ix = { ref: col('referencia', 'ref', 'id', 'codigo'), date: col('data', 'date'), time: col('hora', 'horario', 'time'), dur: col('duracao', 'minutos', 'duration'), prof: col('profissional', 'medico', 'professional'), pat: col('paciente', 'nome', 'patient'), tel: col('telefone', 'celular', 'phone') };
  if (ix.date < 0 || ix.time < 0 || ix.prof < 0 || ix.pat < 0) throw new Error('O cabeçalho precisa ter: data, hora, profissional e paciente');
  return lines.slice(1).map(l => { const c = l.split(sep).map(x => x.trim()), d = c[ix.date] || '', iso = /^\d{2}\/\d{2}\/\d{4}$/.test(d) ? d.split('/').reverse().join('-') : d;
    return { external_ref: ix.ref >= 0 ? c[ix.ref] : null, date: iso, time: (c[ix.time] || '').slice(0, 5), duration_min: ix.dur >= 0 ? Number(c[ix.dur]) || 30 : 30, professional: c[ix.prof], patient_name: c[ix.pat], phone: ix.tel >= 0 ? c[ix.tel] : null }; });
}
function importModal(done) {
  const m = modal({ title: 'Importar agenda', body: `<p class="hint">Arquivo CSV com cabeçalho <b>referencia;data;hora;duracao;profissional;paciente;telefone</b> (data dd/mm/aaaa ou aaaa-mm-dd) ou JSON. O profissional precisa existir na Agenda com o mesmo nome. Pacientes são encontrados pelo telefone ou nome, ou criados. Reimportar a mesma referência não duplica.</p>
      <label class="field" style="margin-top:8px"><span>Origem</span><input class="input" id="iS" maxlength="80" placeholder="Ex.: sistema anterior"></label>
      <label class="field" style="margin-top:8px"><span>Arquivo *</span><input class="input" type="file" id="iF" accept=".csv,.txt,.json,text/csv,application/json"></label><div id="iO"></div>`,
    actions: '<button class="btn secondary" data-close>Fechar</button><button class="btn primary" data-ok>Importar</button>' });
  $('[data-ok]', m.el).onclick = async ev => { const file = $('#iF', m.el).files[0]; if (!file) return toast('Escolha o arquivo', { tone: 'error' });
    let rows; try { rows = parseAgenda(await file.text()); } catch (x) { return toast(x.message || 'Arquivo inválido', { tone: 'error' }); }
    if (!rows.length) return toast('Nenhuma linha no arquivo', { tone: 'error' });
    const b = ev.currentTarget; busy(b, true);
    try { const r = await post('/schedule/import', { rows, source_name: $('#iS', m.el).value }); m.close(); toast(`${r.imported} importado(s), ${r.skipped} já existia(m), ${r.error} com erro`); done(); checkModal(r.id, done); }
    catch (x) { toastError(x); } finally { busy(b, false); } };
}
async function checkModal(id, done) {
  const m = modal({ title: 'Conferência da agenda importada', size: 'lg', body: `<div id="kB">${skeleton(4)}</div>`, actions: '<button class="btn primary" data-close>Fechar</button>' });
  const load = async () => {
    try { const K = await get(`/schedule/import/${id}/check`);
      $('#kB', m.el).innerHTML = `<div class="callout" style="margin-bottom:10px">${K.ok ? badge('Tudo confere', 'success') : badge('Há dias com divergência', 'destructive')} <span>${esc(K.source_name || 'Importação')} · ${K.rows_total} linha(s)</span></div>
        <div class="table-wrap"><table class="t"><thead><tr><th>Dia</th><th>No arquivo</th><th>Importadas</th><th class="hm">Já existiam</th><th>Com erro</th><th>Na agenda</th><th></th></tr></thead><tbody>
        ${K.days.map(d => `<tr><td>${d.date ? fmtDateFull(d.date) : 'sem data'}</td><td class="num">${d.in_file}</td><td class="num">${d.imported}</td><td class="num hm">${d.skipped}</td><td class="num">${d.errors}</td><td class="num">${d.in_agenda}</td><td>${badge(d.ok ? 'Confere' : 'Conferir', d.ok ? 'success' : 'destructive')}</td></tr>`).join('')}</tbody></table></div>
        ${K.problems.length ? `<h4 style="margin:14px 0 6px">Linhas para corrigir</h4><div class="list">${K.problems.map(p => `<div><span class="t1"><b>Linha ${p.line}</b> · ${p.date ? fmtDateFull(p.date) : 'sem data'} ${esc(p.time || '')} · ${esc(p.data.patient_name || '')}<br><span class="hint">${esc(p.error)}</span></span>
            ${p.error.startsWith('Agendamento removido') ? '' : `<input class="input" data-rp="${p.id}" value="${esc(p.data.professional || '')}" placeholder="Profissional" style="width:160px"><button class="btn secondary sm" data-rt="${p.id}">Tentar de novo</button>`}</div>`).join('')}</div>` : ''}`;
      $$('[data-rt]', m.el).forEach(b => b.onclick = async () => { busy(b, true);
        try { const r = await post(`/schedule/import/${id}/rows/${b.dataset.rt}/retry`, { row: { professional: $(`[data-rp="${b.dataset.rt}"]`, m.el).value } }); toast(r.status === 'imported' ? 'Linha importada' : r.error || 'Ainda com erro', { tone: r.status === 'imported' ? undefined : 'error' }); load(); done && done(); }
        catch (x) { toastError(x); } finally { busy(b, false); } });
    } catch (x) { $('#kB', m.el).innerHTML = errorBox(x, false); }
  };
  load();
}

/* ---------- Atendimentos ---------- */
export async function renderAtendimentos(box, ctx) {
  const { S } = ctx, Q = await get('/health/encounters'), redo = () => renderAtendimentos(box, ctx);
  const groups = [['in_progress', 'Em atendimento'], ['waiting', 'Aguardando'], ['done', 'Concluídos hoje']];
  box.innerHTML = groups.map(([k, n]) => { const list = Q.rows.filter(e => e.status === k); return card(`${n} (${list.length})`, list.length ? `<div>${list.map(e => encRow(e, S)).join('')}</div>` : '<p class="hint">Nenhum.</p>'); }).join('')
    || empty('activity', 'Nenhum atendimento', 'A recepção registra a chegada e o paciente aparece aqui.');
  bindEnc(box, ctx, redo);
}

// Editor do atendimento: salvamento automático com revisão; queda de conexão mostra o último salvamento e tenta de novo;
// conflito (outro aparelho salvou depois) não sobrescreve: mostra as duas versões para escolher
const pendingLocal = new Map();
async function encounterEditor(encId, ctx, after) {
  let E, R, H; try { [E, R] = await Promise.all([get('/health/encounters/' + encId), get(`/health/encounters/${encId}/record`)]); H = await get(`/health/patients/${E.patient_id}/chart`); } catch (x) { return toastError(x); }
  const local = pendingLocal.get(R.record_id), c = local ? local.content : R.content || {};
  let rev = R.rev, savedAt = R.saved_at, dirty = !!local, saving = false, timer = null, offlineSince = local ? local.since : null, closed = false;
  const past = H.records.filter(r => r.status === 'signed').slice(0, 5);
  const m = modal({ title: `Atendimento · ${E.patient}`, size: 'lg', body: `<p class="hint">${MOD[E.modality]} · chegou ${hm(E.arrived_at)} · início ${hm(E.started_at)} · espera ${minTxt(E.wait_min)}</p>
      ${local ? '<div class="callout" style="margin:8px 0">Rascunho recuperado: havia alterações ainda não salvas neste aparelho. Elas serão salvas agora.</div>' : ''}
      ${past.length ? `<details class="hc-rec"><summary>Histórico do paciente (${past.length} último(s) registro(s))</summary>${past.map(r => `<p><b>${fmtDateFull(r.date)}</b> <span class="hint">· ${esc(r.signer_name || '')}</span><br>${esc(Object.values(r.content || {}).join(' · ')).slice(0, 400)}</p>`).join('')}</details>` : '<p class="hint">Primeiro registro deste paciente.</p>'}
      <form id="eF" class="form-grid" novalidate style="margin-top:8px">${FIELDS.map(([k, n]) => `<label class="field full"><span>${n}</span><textarea class="textarea" name="${k}" maxlength="5000" rows="${k === 'evolution' ? 5 : 3}">${esc(c[k] || '')}</textarea></label>`).join('')}
        <label class="field"><span>Retorno em (dias)</span><input class="input num" name="ret" inputmode="numeric" placeholder="Opcional"></label></form>
      <p class="hint" id="eSt" aria-live="polite"></p>`,
    actions: '<button class="btn secondary" data-close>Fechar (fica salvo)</button><button class="btn primary" data-ok>Concluir consulta</button>' });
  const f = $('#eF', m.el), stEl = $('#eSt', m.el), content = () => Object.fromEntries(FIELDS.map(([k]) => [k, f[k].value]));
  const status = () => { stEl.innerHTML = offlineSince ? `${badge('Sem conexão', 'destructive')} Alterações desde ${hms(offlineSince)} ainda não salvas; tentando de novo. Último salvamento: ${savedAt ? hms(savedAt) : '—'}.`
    : saving ? 'Salvando…' : dirty ? 'Alterações não salvas…' : `${badge('Rascunho salvo', 'success')} Último salvamento às ${hms(savedAt)} (versão ${rev}). Só você vê este rascunho.`; };
  const save = async () => {
    if (saving || !dirty || closed && !pendingLocal.has(R.record_id)) return; saving = true; status();
    const body = content();
    try { const r = await put('/health/records/' + R.record_id, { ...body, autosave: true, rev }); rev = r.rev; savedAt = r.saved_at; dirty = false; offlineSince = null; pendingLocal.delete(R.record_id); }
    catch (x) {
      if (x.status === 409 && x.data && x.data.conflict) { saving = false; return conflict(x.data, body); }
      if (x.status === 0) { offlineSince = offlineSince || new Date().toISOString(); pendingLocal.set(R.record_id, { content: body, since: offlineSince }); clearTimeout(timer); timer = setTimeout(save, 5000); }
      else toastError(x);
    } finally { saving = false; status(); }
  };
  const conflict = (srv, mine) => {
    const k = modal({ title: 'O rascunho mudou em outro lugar', size: 'lg', body: `<p class="hint">Outra janela ou aparelho salvou este atendimento às ${hms(srv.saved_at)} (versão ${srv.rev}). Escolha qual texto continua.</p>
        <div class="grid g2" style="margin-top:8px"><div class="card"><h4>Versão salva</h4>${FIELDS.map(([fk, n]) => srv.content && srv.content[fk] ? `<p><b>${n}</b><br>${esc(srv.content[fk])}</p>` : '').join('') || '<p class="hint">vazio</p>'}</div>
        <div class="card"><h4>Esta tela</h4>${FIELDS.map(([fk, n]) => mine[fk] ? `<p><b>${n}</b><br>${esc(mine[fk])}</p>` : '').join('') || '<p class="hint">vazio</p>'}</div></div>`,
      actions: '<button class="btn secondary" data-srv>Usar a versão salva</button><button class="btn primary" data-mine>Manter esta tela</button>' });
    $('[data-srv]', k.el).onclick = () => { FIELDS.forEach(([fk]) => { f[fk].value = (srv.content || {})[fk] || ''; }); rev = srv.rev; savedAt = srv.saved_at; dirty = false; pendingLocal.delete(R.record_id); k.close(); status(); };
    $('[data-mine]', k.el).onclick = () => { rev = srv.rev; dirty = true; k.close(); save(); };
  };
  f.addEventListener('input', () => { dirty = true; status(); clearTimeout(timer); timer = setTimeout(save, 1500); });
  window.addEventListener('online', () => { if (dirty) save(); });
  status(); if (dirty) save();
  m.el.addEventListener('close', () => { closed = true; });
  $('[data-ok]', m.el).onclick = async ev => {
    if (!await confirmDialog({ title: 'Concluir consulta', message: 'O registro é assinado e não pode mais ser alterado (correções entram como adendo).', confirm: 'Concluir' })) return;
    const b = ev.currentTarget; busy(b, true); clearTimeout(timer);
    try { const r = await post(`/health/encounters/${encId}/finish`, { ...content(), rev, return_days: f.ret.value || null }); pendingLocal.delete(R.record_id); closed = true; toast(r.already ? 'Esta consulta já estava concluída' : 'Consulta concluída'); m.close(); after && after(); }
    catch (x) { if (x.status === 409) { const fresh = await get(`/health/encounters/${encId}/record`).catch(() => null); if (fresh && fresh.status === 'draft') conflict({ rev: fresh.rev, saved_at: fresh.saved_at, content: fresh.content }, content()); else toastError(x); } else toastError(x); }
    finally { busy(b, false); } };
}
