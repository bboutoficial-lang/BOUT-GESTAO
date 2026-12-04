// Perfil Dentista (dentro da Clínica): Painel Hoje do consultório, odontograma por dente e face, planos de tratamento
// com orçamento versionado, aceite por item, agendamento dos aprovados, conclusão e exportação validável.
import { get, post, put, download } from '../api.js';
import { $, $$, esc, icon, empty, errorBox, skeleton, modal, toast, toastError, busy, opts, badge, fmtDateFull, fmtDateTime, localToday, confirmDialog } from '../ui.js';

const brl = c => (c === null || c === undefined ? '—' : (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
const pct = v => (v === null || v === undefined ? '—' : `${v.toLocaleString('pt-BR')}%`);
function parseMoney(v) {
  let s = String(v ?? '').replace(/[R$\s]/g, '').trim(); if (!s) return 0;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.'); else if ((s.match(/\./g) || []).length > 1) s = s.replace(/\./g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return NaN; const [i, d = ''] = s.split('.'); return Number(i) * 100 + Number((d + '00').slice(0, 2));
}
const FACES = { O: 'Oclusal/incisal', M: 'Mesial', D: 'Distal', V: 'Vestibular', L: 'Lingual/palatina' };
const COND = { caries: 'Cárie', restoration: 'Restauração', fracture: 'Fratura', missing: 'Ausente', endo: 'Tratamento de canal', crown: 'Coroa', implant: 'Implante', extraction: 'Extração indicada', sealant: 'Selante', other: 'Outro' };
const ISL = { proposed: 'proposto', approved: 'aprovado, a agendar', declined: 'não aprovado', scheduled: 'agendado', done: 'concluído', canceled: 'cancelado' };
const ITONE = { proposed: 'neutral', approved: 'warning', declined: 'neutral', scheduled: 'accent', done: 'success', canceled: 'neutral' };
const PSTATUS = { draft: ['Rascunho', 'neutral'], sent: ['Aguardando aceite', 'warning'], decided: ['Em execução', 'accent'], closed: ['Concluído', 'success'], canceled: ['Cancelado', 'neutral'] };
const PERM = [[18, 17, 16, 15, 14, 13, 12, 11], [21, 22, 23, 24, 25, 26, 27, 28], [48, 47, 46, 45, 44, 43, 42, 41], [31, 32, 33, 34, 35, 36, 37, 38]];
const DECI = [[55, 54, 53, 52, 51], [61, 62, 63, 64, 65], [85, 84, 83, 82, 81], [71, 72, 73, 74, 75]];
const where = (t, f) => `${t ? 'dente ' + t : 'geral'}${f ? ' · ' + f : ''}`;

/* ---------- escolha do paciente (compartilhada entre odontograma e planos) ---------- */
async function patientPicker(box, st, onPick) {
  box.innerHTML = `<div class="toolbar"><input class="input" type="search" id="dq" placeholder="Buscar paciente por nome, telefone ou CPF" value="${esc(st.dq || '')}" style="flex:1"><select class="select" id="dp" style="flex:1"></select></div><div id="dB"></div>`;
  const sel = $('#dp', box), load = async () => {
    const r = await get('/health/patients?q=' + encodeURIComponent(st.dq || ''));
    sel.innerHTML = r.rows.length ? opts([['', 'Escolha o paciente'], ...r.rows.map(p => [p.id, p.name + (p.phone ? ' · ' + p.phone : '')])], st.dPat || '') : '<option value="">Nenhum paciente encontrado</option>';
  };
  let tm; $('#dq', box).oninput = e => { clearTimeout(tm); tm = setTimeout(() => { st.dq = e.target.value.trim(); load(); }, 300); };
  sel.onchange = () => { st.dPat = sel.value; onPick($('#dB', box)); };
  await load(); onPick($('#dB', box));
}

/* ---------- Painel Hoje do consultório ---------- */
export async function dentalToday(box, ctx) {
  const { app, S, st, go, openPatient } = ctx, r = await get('/dental/today'), I = r.indicator, hm = s => s.slice(11, 16);
  const card = (title, body, more = '') => `<section class="card" style="break-inside:avoid;margin-bottom:16px"><div class="card-h"><h3>${title}</h3>${more}</div>${body}</section>`;
  const kpi = (l, v, h, attr = '') => `<div class="card kpi${attr ? ' click' : ''}" ${attr}><div class="l">${l}</div><div class="v num" style="font-size:22px">${v}</div><div class="hint">${h}</div></div>`;
  box.innerHTML = `<div class="grid" style="margin-bottom:16px;grid-template-columns:repeat(auto-fit,minmax(min(100%,200px),1fr))">
      ${kpi('Valor aprovado ÷ proposto', I.plans ? pct(I.pct) : 'sem base no período', I.plans ? `${brl(I.approved_cents)} de ${brl(I.proposed_cents)} · ${I.plans} orçamento(s) do mês` : 'Nenhum orçamento apresentado no mês', 'data-ind tabindex="0" role="button"')}
      ${kpi('Cadeira de hoje', r.chair.length, `${r.chair.filter(a => ['scheduled', 'confirmed'].includes(a.status)).length} ainda a atender`)}
      ${kpi('Aprovações pendentes', r.approvals.length, 'Orçamentos apresentados aguardando o paciente')}
      ${kpi('Procedimentos em aberto', r.open.length, `${r.open.filter(i => i.status === 'approved').length} aprovados sem horário`)}</div>
    <div style="columns:2 320px;column-gap:16px">
    ${card('Cadeira de hoje', r.chair.length ? `<div class="list">${r.chair.map(a => `<div><span class="t1"><b>${hm(a.starts_at)}</b> · ${a.patient_id ? `<a href="javascript:void 0" data-p="${a.patient_id}">${esc(a.patient || '—')}</a>` : esc(a.patient || '—')}<br><span class="hint">${esc(a.title || 'Atendimento')} · ${esc(a.professional)}</span></span>${badge(a.status === 'done' ? 'Atendido' : a.status === 'no_show' ? 'Faltou' : a.status === 'confirmed' ? 'Confirmado' : 'Agendado', a.status === 'done' ? 'success' : a.status === 'no_show' ? 'destructive' : 'neutral')}</div>`).join('')}</div>` : '<p class="hint">Nenhum atendimento hoje.</p>')}
    ${card('Aprovações pendentes', r.approvals.length ? `<div class="list">${r.approvals.map(p => `<div><span class="t1"><a href="javascript:void 0" data-pl="${p.patient_id}"><b>${esc(p.patient)}</b></a> · ${esc(p.title)}<br><span class="hint">versão ${p.version} · apresentado ${fmtDateFull(p.sent_on)}</span></span><b class="num">${brl(p.total_cents)}</b></div>`).join('')}</div>` : '<p class="hint">Nenhum orçamento aguardando o paciente.</p>')}
    ${card('Procedimentos em aberto', r.open.length ? `<div class="list">${r.open.map(i => `<div><span class="t1"><a href="javascript:void 0" data-pl="${i.patient_id}"><b>${esc(i.patient)}</b></a> · ${esc(i.procedure)}<br><span class="hint">${where(i.tooth, i.face)}${i.starts_at ? ' · ' + fmtDateTime(i.starts_at) : ''}</span></span>${badge(i.status_label, ITONE[i.status])}</div>`).join('')}</div>` : '<p class="hint">Nenhum procedimento aprovado pendente.</p>')}</div>
    <p class="hint">Aprovado ÷ proposto = valor dos itens aprovados ÷ valor total dos orçamentos apresentados no mesmo período (safra). Toque no indicador para mudar o período e ver os orçamentos de origem.</p>`;
  $$('[data-p]', box).forEach(a => a.onclick = () => openPatient(app, a.dataset.p));
  $$('[data-pl]', box).forEach(a => a.onclick = () => { st.dPat = a.dataset.pl; go('planos'); });
  const ind = $('[data-ind]', box); if (ind) { const open = () => indicatorModal(st, go); ind.onclick = open; ind.onkeydown = e => { if (e.key === 'Enter') open(); }; }
}
async function indicatorModal(st, go) {
  let units = []; try { const u = await get('/units'); units = (Array.isArray(u) ? u : []).filter(x => !x.archived_at); } catch (_) { units = []; }
  const t = localToday(), m = modal({ title: 'Valor aprovado ÷ valor proposto', size: 'lg', body: `<div class="toolbar"><input class="input" type="date" id="i1" value="${t.slice(0, 8)}01" style="width:auto"><span class="hint">até</span><input class="input" type="date" id="i2" value="${t}" style="width:auto">
      ${units.length > 1 ? `<select class="select" id="iu" style="width:auto">${opts([['', 'Todas as unidades'], ...units.map(u => [u.id, u.name])], '')}</select>` : ''}</div><div id="iB">${skeleton(3)}</div>`, actions: '<button class="btn primary" data-close>Fechar</button>' });
  const load = async () => {
    const u = $('#iu', m.el);
    try { const r = await get(`/dental/indicator?from=${$('#i1', m.el).value}&to=${$('#i2', m.el).value}${u && u.value ? '&unit=' + u.value : ''}`);
      $('#iB', m.el).innerHTML = `<p style="margin-bottom:8px"><b class="num" style="font-size:20px">${r.plans ? pct(r.pct) : 'sem base no período'}</b> <span class="hint">· ${brl(r.approved_cents)} aprovados de ${brl(r.proposed_cents)} propostos em ${r.plans} orçamento(s)</span></p>
        ${r.rows.length ? `<div class="list">${r.rows.map(x => `<div><span class="t1"><a href="javascript:void 0" data-pl="${x.patient_id}"><b>${esc(x.patient)}</b></a> · ${esc(x.title)}<br><span class="hint">versão ${x.version} · apresentado ${fmtDateFull(x.sent_on)}${x.undecided ? ' · aguardando decisão' : ''}</span></span><span class="num">${brl(x.approved_cents)} / ${brl(x.proposed_cents)}</span></div>`).join('')}</div>` : '<p class="hint">Nenhum orçamento apresentado no período.</p>'}`;
      $$('[data-pl]', m.el).forEach(a => a.onclick = () => { m.close(); st.dPat = a.dataset.pl; go('planos'); });
    } catch (x) { $('#iB', m.el).innerHTML = errorBox(x, false); }
  };
  ['#i1', '#i2', '#iu'].forEach(s => { const e = $(s, m.el); if (e) e.onchange = load; }); load();
}

/* ---------- odontograma ---------- */
export async function renderOdonto(box, ctx) {
  await patientPicker(box, ctx.st, async el => {
    if (!ctx.st.dPat) { el.innerHTML = empty('grid', 'Escolha o paciente', 'O odontograma registra os achados por dente (numeração FDI), dentição e face.'); return; }
    el.innerHTML = skeleton(4);
    let O; try { O = await get(`/dental/patients/${ctx.st.dPat}/odontogram`); } catch (x) { el.innerHTML = errorBox(x, false); return; }
    drawOdonto(el, O, ctx);
  });
}
function drawOdonto(el, O, ctx) {
  const st = ctx.st, deci = !!st.deci, rows = deci ? DECI : PERM;
  const of = t => O.findings.filter(f => f.tooth === t), it = t => O.items.filter(i => i.tooth === t && ['proposed', 'approved', 'scheduled'].includes(i.status));
  const faceState = (t, f) => { const fs = of(t).filter(x => x.face === f); if (fs.some(x => x.status === 'active')) return it(t).some(i => i.face === f) ? 'plan' : 'active'; return fs.length ? 'treated' : ''; };
  // posição das faces como o dentista vê: vestibular para fora da arcada, mesial voltada para a linha média
  const tooth = t => { const q = Math.floor(t / 10), upper = [1, 2, 5, 6].includes(q), left = [1, 4, 5, 8].includes(q);
    const whole = of(t).some(x => !x.face && x.status === 'active'), cell = f => `<i class="${faceState(t, f)}" title="${FACES[f]}"></i>`;
    const [top, bottom] = upper ? ['V', 'L'] : ['L', 'V'], [l, r] = left ? ['D', 'M'] : ['M', 'D'];
    return `<button class="odo-t${whole ? ' whole' : ''}" data-t="${t}" aria-label="Dente ${t}: ${of(t).length} achado(s)"><b>${t}</b><span class="odo-f"><i class="e"></i>${cell(top)}<i class="e"></i>${cell(l)}${cell('O')}${cell(r)}<i class="e"></i>${cell(bottom)}<i class="e"></i></span></button>`; };
  el.innerHTML = `<section class="card"><div class="card-h"><h3>Odontograma · ${esc(O.patient.name)}</h3><div class="seg"><button data-dn="0" class="${deci ? '' : 'on'}">Permanente</button><button data-dn="1" class="${deci ? 'on' : ''}">Decídua</button></div></div>
      <div class="odo"><div class="odo-row"><span class="odo-half">${rows[0].map(tooth).join('')}</span><span class="odo-half">${rows[1].map(tooth).join('')}</span></div><div class="odo-row"><span class="odo-half">${rows[2].map(tooth).join('')}</span><span class="odo-half">${rows[3].map(tooth).join('')}</span></div></div>
      <div class="odo-legend" style="margin-top:10px"><span class="l-a">Achado</span><span class="l-p">No orçamento</span><span class="l-t">Tratado</span><span>Toque no dente para registrar</span></div></section>
    <section class="card" style="margin-top:16px"><div class="card-h"><h3>Achados</h3><span class="grow"></span><button class="btn secondary sm" id="oEx">${icon('download')}Exportar</button><button class="btn secondary sm" id="oVa">${icon('check-square')}Validar arquivo</button></div>
      ${O.findings.length ? `<div class="list">${O.findings.map(f => `<div><span class="t1"><b>Dente ${f.tooth}</b>${f.face ? ` · ${FACES[f.face]}` : ' · dente inteiro'} · ${esc(COND[f.condition])}${f.notes ? `<br><span class="hint">${esc(f.notes)}</span>` : ''}<br><span class="hint">${esc(f.author || '')} · ${fmtDateTime(f.created_at)}</span></span>${badge(f.status === 'treated' ? 'Tratado' : 'Ativo', f.status === 'treated' ? 'success' : 'destructive')}</div>`).join('')}</div>` : '<p class="hint">Nenhum achado registrado.</p>'}</section>`;
  $$('[data-dn]', el).forEach(b => b.onclick = () => { st.deci = b.dataset.dn === '1'; drawOdonto(el, O, ctx); });
  const reload = async () => { try { drawOdonto(el, await get(`/dental/patients/${st.dPat}/odontogram`), ctx); } catch (x) { toastError(x); } };
  $$('[data-t]', el).forEach(b => b.onclick = () => toothModal(Number(b.dataset.t), O, reload));
  $('#oEx', el).onclick = async ev => { const b = ev.currentTarget; busy(b, true); try { await download(`/dental/patients/${st.dPat}/export`, 'odontograma.json'); toast('Arquivo exportado'); } catch (x) { toastError(x); } finally { busy(b, false); } };
  $('#oVa', el).onclick = validateModal;
}
function toothModal(t, O, reload) {
  const list = O.findings.filter(f => f.tooth === t), items = O.items.filter(i => i.tooth === t);
  const m = modal({ title: `Dente ${t} · ${t >= 51 ? 'decíduo' : 'permanente'}`, body: `
      ${list.length ? `<div class="list" style="margin-bottom:10px">${list.map(f => `<div><span class="t1">${f.face ? FACES[f.face] : 'Dente inteiro'} · ${esc(COND[f.condition])}${f.notes ? `<br><span class="hint">${esc(f.notes)}</span>` : ''}</span>${badge(f.status === 'treated' ? 'Tratado' : 'Ativo', f.status === 'treated' ? 'success' : 'destructive')}${f.mine && f.status === 'active' ? `<button class="icon-btn" data-ar="${f.id}" aria-label="Retirar achado">${icon('trash')}</button>` : ''}</div>`).join('')}</div>` : ''}
      ${items.length ? `<p class="hint" style="margin-bottom:10px">No plano: ${items.map(i => `${esc(i.procedure)} (${i.face ? FACES[i.face] : 'dente inteiro'}, ${ISL[i.status] || i.status})`).join('; ')}</p>` : ''}
      <form id="tF" class="form-grid" novalidate><fieldset class="field full" style="border:0;padding:0;margin:0"><span>Faces</span><div class="chips" style="margin-top:6px">${Object.entries(FACES).map(([k, n]) => `<label class="row" style="gap:6px;align-items:center"><input type="checkbox" name="face" value="${k}"> ${k} · ${n}</label>`).join('')}</div><p class="hint">Sem face marcada = dente inteiro.</p></fieldset>
        <label class="field"><span>Condição *</span><select class="select" name="condition">${opts(Object.entries(COND), 'caries')}</select></label>
        <label class="field full"><span>Observação</span><textarea class="textarea" name="notes" maxlength="2000" rows="2"></textarea></label></form>`,
    actions: '<button class="btn secondary" data-close>Fechar</button><button class="btn primary" data-ok>Registrar achado</button>' });
  $('[data-ok]', m.el).onclick = async ev => { const f = $('#tF', m.el), b = ev.currentTarget, faces = $$('input[name=face]:checked', m.el).map(x => x.value);
    busy(b, true); try { await post(`/dental/patients/${O.patient.id}/findings`, { tooth: t, faces: faces.length ? faces : [null], condition: f.condition.value, notes: f.notes.value }); toast('Achado registrado'); m.close(); reload(); } catch (x) { toastError(x); } finally { busy(b, false); } };
  $$('[data-ar]', m.el).forEach(b => b.onclick = async () => { if (!await confirmDialog({ title: 'Retirar achado', message: 'O achado sai do odontograma (fica no histórico da auditoria).', confirm: 'Retirar', tone: 'destructive' })) return; try { await post(`/dental/findings/${b.dataset.ar}/archive`); m.close(); reload(); } catch (x) { toastError(x); } });
}
function validateModal() {
  const m = modal({ title: 'Validar arquivo exportado', body: `<p class="hint">Confira o arquivo antes de migrar: paciente, contagens (achados, faces, procedimentos, anexos) e integridade de cada anexo.</p><label class="field" style="margin-top:8px"><span>Arquivo *</span><input class="input" type="file" id="vF" accept="application/json,.json"></label><div id="vOut"></div>`,
    actions: '<button class="btn secondary" data-close>Fechar</button><button class="btn primary" data-ok>Validar</button>' });
  $('[data-ok]', m.el).onclick = async ev => { const file = $('#vF', m.el).files[0]; if (!file) return toast('Escolha o arquivo', { tone: 'error' });
    let data; try { data = JSON.parse(await file.text()); } catch (_) { return toast('Arquivo JSON inválido', { tone: 'error' }); }
    const b = ev.currentTarget; busy(b, true);
    try { const r = await post('/dental/export/validate', data);
      $('#vOut', m.el).innerHTML = `<div class="callout" style="margin-top:8px">${r.ok ? badge('Arquivo íntegro', 'success') : badge('Arquivo com divergências', 'destructive')} <b>${esc(r.patient || '')}</b> · ${r.counts.findings} achado(s), ${r.counts.faces} face(s), ${r.counts.items} procedimento(s), ${r.counts.attachments} anexo(s)</div>
        <div class="list" style="margin-top:8px">${r.checks.map(c => `<div><span class="t1">${esc(c.name)}${c.ok ? '' : `<br><span class="hint">esperado ${esc(JSON.stringify(c.expected))} · encontrado ${esc(JSON.stringify(c.found))}</span>`}</span>${badge(c.ok ? 'Confere' : 'Divergente', c.ok ? 'success' : 'destructive')}</div>`).join('')}</div>`;
    } catch (x) { toastError(x); } finally { busy(b, false); } };
}

/* ---------- planos de tratamento ---------- */
export async function renderPlans(box, ctx) {
  await patientPicker(box, ctx.st, async el => {
    if (!ctx.st.dPat) { el.innerHTML = empty('file-text', 'Escolha o paciente', 'O plano de tratamento reúne os procedimentos por dente, o orçamento com versão e o aceite do paciente item a item.'); return; }
    await drawPlans(el, ctx);
  });
}
async function drawPlans(el, ctx) {
  const { S, st } = ctx; el.innerHTML = skeleton(4);
  let R; try { R = await get(`/dental/patients/${st.dPat}/plans`); } catch (x) { el.innerHTML = errorBox(x, false); return; }
  const C = S.can.clinical, M = S.can.manage, redo = () => drawPlans(el, ctx);
  const itemRow = (i, v, pl) => `<div class="hc-rec"><b>${esc(i.procedure)}</b> <span class="hint">· ${where(i.tooth, i.face)}${i.done_at ? ' · concluído ' + fmtDateTime(i.done_at) : ''}</span>
    <div class="row" style="gap:8px;flex-wrap:wrap;align-items:center;margin-top:6px">${badge(i.status_label, ITONE[i.status])}<span class="num">${brl(i.price_cents)}</span><span class="grow"></span>${C && v.version === pl.current_version && ['approved', 'scheduled'].includes(i.status) ? `<button class="btn secondary sm" data-dn="${i.id}">Concluir</button>` : ''}</div></div>`;
  el.innerHTML = `<div class="row" style="gap:6px;margin-bottom:12px">${C ? `<button class="btn primary" id="nPl">${icon('plus')}Novo plano de tratamento</button>` : ''}</div>
    ${R.rows.length ? R.rows.map(pl => { const v = pl.current, [sl, tone] = PSTATUS[pl.status], old = pl.versions.filter(x => x.version !== pl.current_version);
      return `<section class="card" style="margin-bottom:16px"><div class="row" style="gap:8px;flex-wrap:wrap;align-items:center"><h3 style="margin:0">${esc(pl.title)}</h3>${badge(sl, tone)}</div>
        <p class="hint" style="margin:4px 0 6px">Versão ${v.version}${v.sent_at ? ' · apresentada ' + fmtDateTime(v.sent_at) : ' · rascunho'}</p>
        ${v.items.map(i => itemRow(i, v, pl)).join('')}
        <div class="row" style="gap:8px;margin-top:10px;flex-wrap:wrap;align-items:center"><b class="num">Total ${brl(v.total_cents)}</b>${v.signer_name ? `<span class="hint">aceite de ${esc(v.signer_name)} em ${fmtDateTime(v.decided_at)}</span>` : ''}<span class="grow"></span>
          ${C && ['draft', 'sent'].includes(pl.status) ? `<button class="btn secondary sm" data-ed="${pl.id}">${icon('edit')}Editar${pl.status === 'sent' ? ' (nova versão)' : ''}</button>` : ''}
          ${C && pl.status === 'draft' ? `<button class="btn primary sm" data-sd="${pl.id}">Apresentar ao paciente</button>` : ''}
          ${(M || C) && pl.status === 'sent' ? `<button class="btn primary sm" data-ac="${pl.id}">Registrar aceite</button>` : ''}
          ${M && S.can.schedule && v.items.some(i => i.status === 'approved') ? `<button class="btn primary sm" data-sc="${pl.id}">${icon('calendar')}Agendar aprovados</button>` : ''}
          ${C && ['draft', 'sent', 'decided'].includes(pl.status) && !v.items.some(i => ['scheduled', 'done'].includes(i.status)) ? `<button class="btn secondary sm" data-cn="${pl.id}">Cancelar</button>` : ''}</div>
        ${old.length ? `<details class="hc-rec" style="margin-top:8px"><summary>Versões anteriores (${old.length})</summary>${old.map(o => `<p class="hint">Versão ${o.version} · ${brl(o.total_cents)}${o.sent_at ? ' · apresentada ' + fmtDateTime(o.sent_at) : ''}: ${o.items.map(i => `${esc(i.procedure)} (${where(i.tooth, i.face)}) ${brl(i.price_cents)}`).join('; ')}</p>`).join('')}</details>` : ''}</section>`; }).join('')
      : empty('file-text', 'Nenhum plano de tratamento', C ? 'Registre os achados no odontograma e monte o plano com os procedimentos e valores.' : 'O dentista monta o plano; aqui a recepção registra o aceite e agenda os itens aprovados.')}`;
  const find = id => R.rows.find(p => p.id === id);
  const nb = $('#nPl', el); if (nb) nb.onclick = () => planForm(st.dPat, null, redo);
  $$('[data-ed]', el).forEach(b => b.onclick = () => planForm(st.dPat, find(b.dataset.ed), redo));
  $$('[data-sd]', el).forEach(b => b.onclick = async () => { if (!await confirmDialog({ title: 'Apresentar ao paciente', message: 'Esta versão do orçamento fica fixa. Mudanças depois disso criam uma nova versão.', confirm: 'Apresentar' })) return; try { await post(`/dental/plans/${b.dataset.sd}/send`); toast('Orçamento apresentado'); redo(); } catch (x) { toastError(x); } });
  $$('[data-ac]', el).forEach(b => b.onclick = () => acceptForm(find(b.dataset.ac), redo));
  $$('[data-sc]', el).forEach(b => b.onclick = () => scheduleForm(S, find(b.dataset.sc), redo));
  $$('[data-dn]', el).forEach(b => b.onclick = async () => { if (!await confirmDialog({ title: 'Concluir procedimento', message: 'O procedimento fica registrado como concluído no dente e o achado passa a tratado.', confirm: 'Concluir' })) return; try { await post(`/dental/items/${b.dataset.dn}/done`); toast('Procedimento concluído'); redo(); } catch (x) { toastError(x); } });
  $$('[data-cn]', el).forEach(b => b.onclick = () => { const m = modal({ title: 'Cancelar plano', body: '<label class="field"><span>Motivo *</span><input class="input" id="cR" maxlength="300"></label>', actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn primary" data-ok>Cancelar plano</button>' });
    $('[data-ok]', m.el).onclick = async () => { try { await post(`/dental/plans/${b.dataset.cn}/cancel`, { reason: $('#cR', m.el).value }); m.close(); redo(); } catch (x) { toastError(x); } }; });
}
async function planForm(patientId, plan, done) {
  let O; try { O = await get(`/dental/patients/${patientId}/odontogram`); } catch (x) { return toastError(x); }
  const act = O.findings.filter(f => f.status === 'active'), cur = plan ? plan.current.items : [];
  const fRow = f => { const it = cur.find(i => i.finding_id === f.id); return `<div class="row" style="gap:6px;flex-wrap:wrap;align-items:center;margin-bottom:6px"><label class="row" style="gap:6px;align-items:center;min-width:200px"><input type="checkbox" data-f="${f.id}" ${it ? 'checked' : ''}> <b>${f.tooth}${f.face || ''}</b> ${esc(COND[f.condition])}</label>
    <input class="input" data-fp="${f.id}" maxlength="160" placeholder="Procedimento" value="${esc(it ? it.procedure : '')}" style="flex:2;min-width:160px"><input class="input num" data-fv="${f.id}" inputmode="decimal" placeholder="R$" value="${it ? (it.price_cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 }) : ''}" style="width:110px"></div>`; };
  const free = cur.filter(i => !i.finding_id);
  const fr = (i = {}) => `<div class="row fr" style="gap:6px;flex-wrap:wrap;margin-bottom:6px"><input class="input" data-k="tooth" inputmode="numeric" placeholder="Dente" value="${i.tooth || ''}" style="width:80px"><select class="select" data-k="face" style="width:90px">${opts([['', 'Face'], ...Object.keys(FACES).map(k => [k, k])], i.face || '')}</select><input class="input" data-k="procedure" maxlength="160" placeholder="Procedimento (ex.: limpeza)" value="${esc(i.procedure || '')}" style="flex:2;min-width:160px"><input class="input num" data-k="price" inputmode="decimal" placeholder="R$" value="${i.price_cents ? (i.price_cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 }) : ''}" style="width:110px"></div>`;
  const m = modal({ title: plan ? `Editar · ${plan.title}` : 'Novo plano de tratamento', size: 'lg', body: `<label class="field"><span>Título *</span><input class="input" id="pT" maxlength="120" value="${esc(plan ? plan.title : 'Plano de tratamento')}"></label>
      ${plan && plan.status === 'sent' ? '<p class="hint" style="margin-top:6px">Este orçamento já foi apresentado: salvar cria a versão seguinte e a anterior fica no histórico.</p>' : ''}
      <h4 style="margin:14px 0 6px">Achados do odontograma</h4>${act.length ? act.map(fRow).join('') : '<p class="hint">Nenhum achado ativo. Registre no odontograma ou use procedimentos avulsos abaixo.</p>'}
      <h4 style="margin:14px 0 6px">Outros procedimentos</h4><div id="frs">${(free.length ? free : [{}]).map(fr).join('')}</div><button class="btn secondary sm" id="fAdd">${icon('plus')}Linha</button>`,
    actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Salvar</button>' });
  $('#fAdd', m.el).onclick = () => $('#frs', m.el).insertAdjacentHTML('beforeend', fr());
  $('[data-ok]', m.el).onclick = async ev => {
    const items = [];
    for (const c of $$('[data-f]:checked', m.el)) { const id = c.dataset.f, v = parseMoney($(`[data-fv="${id}"]`, m.el).value); if (Number.isNaN(v)) return toast('Valor inválido', { tone: 'error' }); items.push({ finding_id: id, procedure: $(`[data-fp="${id}"]`, m.el).value, price_cents: v }); }
    for (const r of $$('.fr', m.el)) { const g = k => $(`[data-k=${k}]`, r).value.trim(); if (!g('procedure')) continue; const v = parseMoney(g('price')); if (Number.isNaN(v)) return toast('Valor inválido', { tone: 'error' }); items.push({ tooth: g('tooth') || null, face: g('face') || null, procedure: g('procedure'), price_cents: v }); }
    const b = ev.currentTarget; busy(b, true);
    try { if (plan) await put(`/dental/plans/${plan.id}`, { title: $('#pT', m.el).value, items }); else await post(`/dental/patients/${patientId}/plans`, { title: $('#pT', m.el).value, items }); toast('Plano salvo'); m.close(); done(); }
    catch (x) { toastError(x); } finally { busy(b, false); }
  };
}
function acceptForm(pl, done) {
  const v = pl.current;
  const m = modal({ title: `Aceite do paciente · versão ${v.version}`, body: `<p class="hint">Marque os itens que o paciente aprovou nesta versão. Os demais ficam como não aprovados. Só os aprovados podem ser agendados.</p>
      <div class="list" style="margin:8px 0">${v.items.map(i => `<div><label class="row t1" style="gap:8px;align-items:center"><input type="checkbox" data-i="${i.id}"> <span><b>${esc(i.procedure)}</b><br><span class="hint">${where(i.tooth, i.face)}</span></span></label><span class="num">${brl(i.price_cents)}</span></div>`).join('')}</div>
      <p class="hint" id="aSum"></p><label class="field"><span>Nome de quem aceitou *</span><input class="input" id="aN" maxlength="120" placeholder="O paciente ou responsável digita o próprio nome"></label>`,
    actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Registrar aceite</button>' });
  const sum = () => { const ids = $$('[data-i]:checked', m.el).map(x => x.dataset.i); $('#aSum', m.el).textContent = `${ids.length} de ${v.items.length} item(ns) · aprovado ${brl(v.items.filter(i => ids.includes(i.id)).reduce((a, i) => a + i.price_cents, 0))} de ${brl(v.total_cents)}`; };
  $$('[data-i]', m.el).forEach(c => c.onchange = sum); sum();
  $('[data-ok]', m.el).onclick = async ev => { const b = ev.currentTarget; busy(b, true);
    try { const r = await post(`/dental/plans/${pl.id}/accept`, { version: v.version, approve: $$('[data-i]:checked', m.el).map(x => x.dataset.i), signer_name: $('#aN', m.el).value }); toast(`${r.approved} aprovado(s), ${r.declined} não aprovado(s)`); m.close(); done(); }
    catch (x) { toastError(x); } finally { busy(b, false); } };
}
function scheduleForm(S, pl, done) {
  const ok = pl.current.items.filter(i => i.status === 'approved'), profs = S.professionals.filter(p => !p.archived_at);
  const m = modal({ title: 'Agendar procedimentos aprovados', body: `<p class="hint">${ok.length} procedimento(s) aprovado(s) sem horário: ${ok.map(i => esc(i.procedure) + ' (' + where(i.tooth, i.face) + ')').join('; ')}. Eles entram em sequência a partir do horário escolhido.</p>
      <form id="sF" class="form-grid" novalidate style="margin-top:8px"><label class="field"><span>Dentista *</span><select class="select" name="resource_id">${opts(profs.map(p => [p.resource_id, p.name]), (profs[0] || {}).resource_id || '')}</select></label>
      <label class="field"><span>Data *</span><input class="input" type="date" name="date" min="${localToday()}" value="${localToday()}"></label>
      <label class="field"><span>Início *</span><input class="input" type="time" name="time" value="09:00"></label>
      <label class="field"><span>Duração de cada (min)</span><input class="input num" name="dur" inputmode="numeric" value="40"></label></form>`,
    actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Agendar</button>' });
  $('[data-ok]', m.el).onclick = async ev => { const f = $('#sF', m.el), b = ev.currentTarget; busy(b, true);
    try { const r = await post(`/dental/plans/${pl.id}/schedule`, { resource_id: f.resource_id.value, date: f.date.value, time: f.time.value, duration_min: Number(f.dur.value) || 40 }); toast(`${r.appointment_ids.length} procedimento(s) agendado(s)`); m.close(); done(); }
    catch (x) { toastError(x); } finally { busy(b, false); } };
}
