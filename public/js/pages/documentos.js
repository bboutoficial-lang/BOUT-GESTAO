// BOUT Documents: documentos (contratos, propostas, orçamentos, comprovantes, documentos da empresa) com versões,
// prazos, situação e PDF; modelos reutilizáveis com variáveis; arquivos (PDF, imagens, Word, Excel).
// Assinatura eletrônica ainda não está integrada: o PDF é assinado fora e a assinatura é registrada aqui.
import { get, post, put } from '../api.js';
import { $, $$, esc, icon, empty, errorBox, skeleton, drawer, modal, toast, toastError, busy, opts, badge, fmtDateFull, fmtDateTime, confirmDialog } from '../ui.js';

const brl = c => (c === null || c === undefined ? '—' : (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
function parseMoney(v) {
  let s = String(v ?? '').replace(/[R$\s]/g, '').trim(); if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.'); else if ((s.match(/\./g) || []).length > 1) s = s.replace(/\./g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return NaN; const [i, d = ''] = s.split('.'); return Number(i) * 100 + Number((d + '00').slice(0, 2));
}
const moneyVal = c => (c === null || c === undefined ? '' : (c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 }));
const ST = { draft: 'neutral', sent: 'warning', signed: 'success', canceled: 'neutral' };
const LABEL = { sent: 'Marcar como enviado', signed: 'Registrar assinatura', canceled: 'Cancelar documento', draft: 'Voltar para rascunho' };
const changed = () => window.dispatchEvent(new CustomEvent('bout:data'));
const fmtDoc = s => (!s ? '' : s.length === 14 ? s.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') : s.length === 11 ? s.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4') : s);
let SET = null;
const setup = async () => (SET = await get('/documents/setup'));
const dueBadge = d => (d.late ? badge(`Vencido em ${fmtDateFull(d.due_date)}`, 'destructive') : d.due_soon ? badge(`Vence em ${fmtDateFull(d.due_date)}`, 'warning') : d.due_date ? `<span class="hint">${fmtDateFull(d.due_date)}</span>` : '<span class="hint">—</span>');

function readFile(file) {
  return new Promise((res, rej) => {
    if (file.size > 3 * 1024 * 1024) return rej(new Error('Arquivo maior que 3 MB'));
    const r = new FileReader(); r.onerror = () => rej(new Error('Não foi possível ler o arquivo'));
    r.onload = () => res({ data: String(r.result).split(',')[1], mime: file.type || 'application/octet-stream' }); r.readAsDataURL(file);
  });
}
async function download(id) {
  try { const a = await get('/documents-files/' + id), bin = Uint8Array.from(atob(a.data), ch => ch.charCodeAt(0)), url = URL.createObjectURL(new Blob([bin], { type: a.mime }));
    const l = document.createElement('a'); l.href = url; l.download = a.name; document.body.appendChild(l); l.click(); l.remove(); setTimeout(() => URL.revokeObjectURL(url), 4000);
  } catch (x) { toastError(x); }
}
// PDF: documento à parte para imprimir ou "Salvar como PDF" (como as propostas do CRM)
function printDoc(d, body, version) {
  const w = window.open('', '_blank'); if (!w) return toastError(new Error('Permita pop-ups para exportar o PDF'));
  const co = d.company || {}, cu = d.customer_doc;
  w.document.write(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(d.kind_label)} nº ${d.number} · ${esc(d.title)}</title><style>body{font:14px/1.6 system-ui,sans-serif;color:#111;margin:40px}
    header{display:flex;justify-content:space-between;gap:20px;border-bottom:1px solid #ddd;padding-bottom:12px;margin-bottom:20px}h1{font-size:20px;margin:0}.muted{color:#666;font-size:12.5px}pre{white-space:pre-wrap;font:inherit;margin:0}
    .sign{display:flex;gap:40px;margin-top:70px}.sign div{flex:1;border-top:1px solid #111;padding-top:6px;text-align:center;font-size:13px}footer{margin-top:40px;color:#888;font-size:11px}@media print{body{margin:0}}</style></head><body>
    <header><div><h1>${esc(co.name || '')}</h1>${co.legal_name ? `<div class="muted">${esc(co.legal_name)}${co.cpf_cnpj ? ' · ' + esc(fmtDoc(co.cpf_cnpj)) : ''}</div>` : ''}</div>
      <div style="text-align:right"><b>${esc(d.kind_label)} nº ${d.number}</b><div class="muted">Versão ${version}${d.due_date ? ` · Prazo: ${fmtDateFull(d.due_date)}` : ''}${d.value_cents != null ? ` · Valor: ${brl(d.value_cents)}` : ''}</div></div></header>
    <h2 style="font-size:17px;margin:0 0 14px">${esc(d.title)}</h2><pre>${esc(body)}</pre>
    ${d.kind === 'contract' || d.kind === 'proposal' ? `<div class="sign"><div>${esc(co.legal_name || co.name || '')}</div><div>${esc(cu ? cu.name : 'Contratante')}${cu && cu.document ? '<br>' + esc(cu.document) : ''}</div></div>` : ''}
    ${d.status === 'signed' ? `<p class="muted" style="margin-top:20px">Assinatura registrada em ${fmtDateFull(d.signed_at)}: ${esc(d.signed_note || '')}</p>` : ''}
    <footer>Gerado no BOUT Business em ${new Date().toLocaleString('pt-BR')}</footer></body></html>`);
  w.document.close(); w.focus(); setTimeout(() => w.print(), 300);
}
const varsHelp = S => `<details class="full"><summary class="hint" style="cursor:pointer">Variáveis que você pode usar no texto</summary><div class="chips" style="margin-top:8px">${S.vars.map(([k, l]) => `<button type="button" class="badge neutral" data-var="${k}" title="${esc(l)}" style="cursor:pointer;border:0">{{${k}}}</button>`).join('')}</div><p class="hint" style="margin:6px 0 0">Ao criar o documento, as variáveis viram os dados do cliente e da empresa. O que não estiver cadastrado fica com uma linha em branco para preencher.</p></details>`;
const bindVars = (el, ta) => $$('[data-var]', el).forEach(b => b.onclick = () => { const v = `{{${b.dataset.var}}}`, s = ta.selectionStart ?? ta.value.length; ta.value = ta.value.slice(0, s) + v + ta.value.slice(ta.selectionEnd ?? s); ta.focus(); ta.selectionStart = ta.selectionEnd = s + v.length; });

/* ---------- documento ---------- */
function newDoc(onDone, preset = {}) {
  const S = SET;
  const d = drawer({ title: 'Novo documento', body: `<form id="nF" class="form-grid" novalidate>
    <label class="field full"><span>Título *</span><input class="input" name="title" maxlength="160" placeholder="Ex.: Contrato de prestação de serviços" value="${esc(preset.title || '')}"></label>
    <label class="field"><span>Tipo</span><select class="select" name="kind">${opts(Object.entries(S.kinds), preset.kind || 'contract')}</select></label>
    <label class="field"><span>Modelo</span><select class="select" name="template_id">${opts([['', 'Sem modelo (escrever)'], ...S.templates.map(t => [t.id, t.name])], '')}</select></label>
    <label class="field full"><span>Cliente</span><select class="select" name="customer_id">${opts([['', '—'], ...S.customers.map(c => [c.id, c.name])], '')}</select></label>
    <label class="field"><span>Prazo (validade / vencimento)</span><input class="input" type="date" name="due_date"></label>
    <label class="field"><span>Valor</span><input class="input" name="value" inputmode="decimal" placeholder="R$ 0,00"></label>
    <label class="check full"><input type="checkbox" name="restricted"> Restrito: só eu e quem tem permissão para documentos restritos veem</label>
    <label class="field full" id="bodyF"><span>Texto</span><textarea class="textarea" name="body" rows="14" maxlength="100000" placeholder="Escreva o documento aqui, ou escolha um modelo acima."></textarea></label>
    ${varsHelp(S)}</form>`,
    footer: '<span class="grow"></span><button class="btn primary" id="nSv">Criar documento</button>' });
  const f = $('#nF', d.el); bindVars(d.el, f.body);
  f.template_id.onchange = () => { const t = S.templates.find(x => x.id === f.template_id.value); if (t) { f.kind.value = t.kind; f.body.placeholder = 'O texto do modelo será usado. Escreva aqui só se quiser substituí-lo.'; } };
  $('#nSv', d.el).onclick = async ev => {
    const btn = ev.currentTarget, v = parseMoney(f.value.value); if (Number.isNaN(v)) return toastError(new Error('Valor inválido'));
    const b = { title: f.title.value, kind: f.kind.value, template_id: f.template_id.value || null, customer_id: f.customer_id.value || null, due_date: f.due_date.value || null, value_cents: v, restricted: f.restricted.checked, body: f.body.value };
    busy(btn, true); try { const r = await post('/documents', b); d.close(); toast('Documento criado'); changed(); onDone && onDone(); openDoc(r.id, onDone); } catch (x) { toastError(x); } finally { busy(btn, false); }
  };
}
export async function openDoc(id, onDone) {
  if (!SET) await setup();
  let D; try { D = await get('/documents/' + id); } catch (x) { return toastError(x); }
  const S = SET, E = D.can_edit, dis = E ? '' : 'disabled';
  const dr = drawer({ title: `${D.kind_label} nº ${D.number}`, body: `<div class="stack">
    <div class="row" style="gap:6px;flex-wrap:wrap"><button class="btn secondary sm" id="dPdf">${icon('file-text')}Exportar PDF</button>${S.can.manage ? `${S.next[D.status].map(to => `<button class="btn ${to === 'signed' ? 'primary' : 'secondary'} sm" data-to="${to}">${LABEL[to]}</button>`).join('')}<button class="btn secondary sm" id="dDu">${icon('copy')}Duplicar</button><button class="btn ghost sm" id="dAr">${icon('archive')}Arquivar</button>` : ''}</div>
    <div class="row" style="gap:6px;flex-wrap:wrap">${badge(D.status_label, ST[D.status])}${D.late ? badge('Prazo vencido', 'destructive') : D.due_soon ? badge('Prazo próximo', 'warning') : ''}${D.restricted ? badge('Restrito', 'accent') : ''}<span class="hint">versão ${D.version} · por ${esc(D.author || '—')}</span></div>
    ${D.status === 'signed' ? `<div class="callout">${icon('check')}<div>Assinatura registrada em ${fmtDateFull(D.signed_at)}: ${esc(D.signed_note || '')}</div></div>` : ''}
    ${D.status === 'canceled' ? `<div class="callout">${icon('info')}<div>Cancelado em ${fmtDateTime(D.canceled_at)}${D.cancel_reason ? ': ' + esc(D.cancel_reason) : ''}</div></div>` : ''}
    ${['draft', 'sent'].includes(D.status) && ['contract', 'proposal'].includes(D.kind) ? `<p class="hint" style="margin:0">${icon('info')} Assinatura eletrônica ainda não conectada: exporte o PDF, colete a assinatura e registre aqui.</p>` : ''}
    <form id="dF" class="form-grid" novalidate>
      <label class="field full"><span>Título *</span><input class="input" name="title" maxlength="160" value="${esc(D.title)}" ${dis}></label>
      <label class="field"><span>Tipo</span><select class="select" name="kind" ${dis}>${opts(Object.entries(S.kinds), D.kind)}</select></label>
      <label class="field"><span>Cliente</span><select class="select" name="customer_id" ${dis}>${opts([['', '—'], ...S.customers.map(c => [c.id, c.name])], D.customer_id)}</select></label>
      <label class="field"><span>Prazo</span><input class="input" type="date" name="due_date" value="${esc(D.due_date || '')}" ${dis}></label>
      <label class="field"><span>Valor</span><input class="input" name="value" inputmode="decimal" value="${esc(moneyVal(D.value_cents))}" ${dis}></label>
      <label class="check full"><input type="checkbox" name="restricted" ${D.restricted ? 'checked' : ''} ${dis}> Restrito</label>
      <label class="field full"><span>Texto</span><textarea class="textarea" name="body" rows="16" maxlength="100000" ${E ? '' : 'readonly'}>${esc(D.body)}</textarea></label>
      ${E ? `<label class="field full"><span>O que mudou (opcional)</span><input class="input" name="note" maxlength="300" placeholder="Ex.: ajuste no prazo de pagamento"></label>${varsHelp(S)}` : ''}
    </form>
    <div><p class="hint" style="margin:0 0 6px"><b>Versões</b></p><div class="list">${D.versions.map(v => `<a href="javascript:void 0" data-v="${v.version}"><span class="t1">Versão ${v.version}${v.note ? ` · <span class="hint">${esc(v.note)}</span>` : ''}</span><span class="hint">${esc(v.author || '—')} · ${fmtDateTime(v.created_at)}</span></a>`).join('')}</div></div>
    <div><div class="row" style="justify-content:space-between"><p class="hint" style="margin:0"><b>Arquivos</b></p>${S.can.manage ? `<label class="btn secondary sm">${icon('upload')}Anexar<input type="file" id="dUp" hidden accept=".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx,.xls,.xlsx,.txt"></label>` : ''}</div>
      ${D.files.length ? `<div class="list">${D.files.map(f => `<a href="javascript:void 0" data-f="${f.id}"><span class="t1">${icon('file-text')} ${esc(f.name)}</span><span class="hint">${Math.ceil(f.size / 1024)} KB</span></a>`).join('')}</div>` : '<p class="hint" style="margin:6px 0 0">Nenhum arquivo. Anexe a versão assinada, comprovantes ou outros arquivos.</p>'}</div></div>`,
    footer: `<span class="grow"></span>${E ? '<button class="btn primary" id="dSv">Salvar</button>' : '<button class="btn secondary" data-close>Fechar</button>'}` });
  const f = $('#dF', dr.el), refresh = () => { dr.close(); changed(); onDone && onDone(); openDoc(id, onDone); };
  if (E) bindVars(dr.el, f.body);
  $('#dPdf', dr.el).onclick = () => printDoc(D, D.body, D.version);
  const sv = $('#dSv', dr.el); if (sv) sv.onclick = async ev => {
    const btn = ev.currentTarget, v = parseMoney(f.value.value); if (Number.isNaN(v)) return toastError(new Error('Valor inválido'));
    const b = { title: f.title.value, kind: f.kind.value, customer_id: f.customer_id.value || null, due_date: f.due_date.value || null, value_cents: v, restricted: f.restricted.checked, body: f.body.value, note: f.note.value };
    busy(btn, true); try { await put('/documents/' + id, b); toast(f.body.value !== D.body ? `Salvo como versão ${D.version + 1}` : 'Documento salvo'); refresh(); } catch (x) { toastError(x); } finally { busy(btn, false); }
  };
  $$('[data-v]', dr.el).forEach(a => a.onclick = async () => {
    try { const v = await get(`/documents/${id}/versions/${a.dataset.v}`);
      const m = modal({ title: `Versão ${v.version}`, size: 'lg', body: `<p class="hint" style="margin:0 0 8px">${esc(v.author || '—')} · ${fmtDateTime(v.created_at)}${v.note ? ' · ' + esc(v.note) : ''}</p><pre style="white-space:pre-wrap;font:inherit;margin:0;max-height:60vh;overflow:auto">${esc(v.body)}</pre>`,
        actions: '<button class="btn secondary" data-close>Fechar</button><button class="btn primary" data-ok>Exportar esta versão em PDF</button>' });
      $('[data-ok]', m.el).onclick = () => printDoc(D, v.body, v.version);
    } catch (x) { toastError(x); }
  });
  $$('[data-f]', dr.el).forEach(a => a.onclick = () => download(a.dataset.f));
  const up = $('#dUp', dr.el); if (up) up.onchange = async () => { const file = up.files[0]; if (!file) return;
    try { const { data, mime } = await readFile(file); await post('/documents-files', { name: file.name.slice(0, 160), mime, data, document_id: id, category: D.kind }); toast(`${file.name} anexado`); refresh(); } catch (x) { toastError(x); } };
  const du = $('#dDu', dr.el); if (du) du.onclick = async () => { try { const r = await post(`/documents/${id}/duplicate`, {}); toast(`Cópia criada: nº ${r.number}`); dr.close(); changed(); onDone && onDone(); openDoc(r.id, onDone); } catch (x) { toastError(x); } };
  const ar = $('#dAr', dr.el); if (ar) ar.onclick = async () => { if (!await confirmDialog({ title: 'Arquivar documento', message: 'Sai da lista. Fica guardado com todas as versões no histórico.', confirm: 'Arquivar' })) return; try { await post(`/documents/${id}/archive`, {}); dr.close(); changed(); onDone && onDone(); } catch (x) { toastError(x); } };
  $$('[data-to]', dr.el).forEach(b => b.onclick = () => {
    const to = b.dataset.to, go = async body => { try { await post(`/documents/${id}/status`, { status: to, ...body }); toast('Situação atualizada'); refresh(); } catch (x) { toastError(x); } };
    if (to === 'signed') {
      const m = modal({ title: 'Registrar assinatura', body: `<form id="sF" class="form-grid" novalidate><label class="field full"><span>Quem assinou e como *</span><input class="input" name="note" maxlength="300" placeholder="Ex.: João Silva, assinado em papel / pelo gov.br"></label><label class="field"><span>Data</span><input class="input" type="date" name="signed_on" value="${S.today}" max="${S.today}"></label><p class="hint full" style="margin:0">Depois de assinado, o texto não muda mais. Anexe o PDF assinado em Arquivos.</p></form>`,
        actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn primary" data-ok>Registrar</button>' });
      $('[data-ok]', m.el).onclick = async () => { const g = $('#sF', m.el); m.close(); go({ note: g.note.value, signed_on: g.signed_on.value }); };
    } else if (to === 'canceled') {
      const m = modal({ title: 'Cancelar documento', size: 'sm', body: '<label class="field"><span>Motivo (opcional)</span><input class="input" id="rs" maxlength="300"></label>', actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn primary" data-ok>Cancelar documento</button>' });
      $('[data-ok]', m.el).onclick = () => { const r = $('#rs', m.el).value; m.close(); go({ reason: r }); };
    } else go({});
  });
}

/* ---------- página ---------- */
export default async function render({ root, query, app, route }) {
  let S; try { S = await setup(); } catch (e) { root.innerHTML = errorBox(e, false); return; }
  const TABS = [['documentos', 'Documentos', 'file-text'], ['modelos', 'Modelos', 'copy'], ['arquivos', 'Arquivos', 'upload']];
  const st = { tab: TABS.some(t => t[0] === query.get('aba')) ? query.get('aba') : 'documentos', kind: '', status: '', due: ['soon', 'late'].includes(query.get('prazo')) ? query.get('prazo') : '', q: '', cat: '' };
  root.innerHTML = `<div class="ph"><div><h2>${esc(app.label(route))}</h2><p>Contratos, propostas, orçamentos, comprovantes e arquivos, com versões, prazos e PDF.</p></div>
    <div class="actions">${S.can.manage ? `<button class="btn primary" id="nD">${icon('plus')}Novo documento</button>` : ''}</div></div>
    <div class="seg fin-tabs" style="margin-bottom:18px">${TABS.map(([k, t, ic]) => `<button data-tab="${k}">${icon(ic)}${t}</button>`).join('')}</div><div id="dcB">${skeleton(6)}</div>`;
  const box = $('#dcB', root);
  async function show() {
    $$('[data-tab]', root).forEach(b => b.classList.toggle('on', b.dataset.tab === st.tab));
    history.replaceState(null, '', `#/${route.path}?aba=${st.tab}`);
    try { S = await setup(); await ({ documentos, modelos, arquivos })[st.tab](); } catch (e) { box.innerHTML = errorBox(e); const r = $('[data-retry]', box); if (r) r.onclick = show; }
  }
  $$('[data-tab]', root).forEach(b => b.onclick = () => { st.tab = b.dataset.tab; show(); });
  const nD = $('#nD', root); if (nD) nD.onclick = () => newDoc(show);

  async function documentos() {
    const p = new URLSearchParams(); if (st.kind) p.set('kind', st.kind); if (st.status) p.set('status', st.status); if (st.due) p.set('due', st.due); if (st.q) p.set('q', st.q);
    const r = await get('/documents?' + p);
    box.innerHTML = `<div class="toolbar" style="flex-wrap:wrap;gap:8px"><input class="input" id="fQ" placeholder="Buscar por título, cliente ou nº" value="${esc(st.q)}" style="max-width:260px;width:auto;flex:1 1 200px">
      <select class="select" style="width:auto" id="fK" aria-label="Tipo">${opts([['', 'Todos os tipos'], ...Object.entries(S.kinds)], st.kind)}</select>
      <select class="select" style="width:auto" id="fS" aria-label="Situação">${opts([['', 'Todas as situações'], ...Object.entries(S.statuses)], st.status)}</select>
      <select class="select" style="width:auto" id="fD" aria-label="Prazo">${opts([['', 'Qualquer prazo'], ['soon', 'Vencem em 30 dias'], ['late', 'Prazo vencido']], st.due)}</select></div>
      ${r.rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Nº</th><th>Documento</th><th class="hm">Tipo</th><th>Situação</th><th>Prazo</th><th class="hm">Valor</th><th class="hm">Versão</th></tr></thead><tbody>
        ${r.rows.map(d => `<tr class="click" tabindex="0" data-d="${d.id}"><td class="num">${d.number}</td><td><b style="font-weight:550">${esc(d.title)}</b>${d.restricted ? ` ${badge('Restrito', 'accent')}` : ''}<div class="hint">${esc(d.customer || '')}${d.files ? ` · ${d.files} arquivo(s)` : ''}</div></td><td class="hm">${esc(d.kind_label)}</td>
          <td>${badge(d.status_label, ST[d.status])}</td><td>${dueBadge(d)}</td><td class="hm num">${brl(d.value_cents)}</td><td class="hm">v${d.version}</td></tr>`).join('')}</tbody></table></div>`
      : empty('file-text', st.q || st.kind || st.status || st.due ? 'Nenhum documento com esses filtros' : 'Nenhum documento ainda', 'Crie contratos, propostas e orçamentos do zero ou a partir de um modelo.', S.can.manage && !(st.q || st.kind || st.status || st.due) ? `<button class="btn primary" id="nD2">${icon('plus')}Novo documento</button>` : '')}`;
    let tm; $('#fQ', box).oninput = e => { clearTimeout(tm); tm = setTimeout(() => { st.q = e.target.value.trim(); documentos().then(() => { const i = $('#fQ', box); i.focus(); i.selectionStart = i.value.length; }); }, 350); };
    $('#fK', box).onchange = e => { st.kind = e.target.value; documentos(); };
    $('#fS', box).onchange = e => { st.status = e.target.value; documentos(); };
    $('#fD', box).onchange = e => { st.due = e.target.value; documentos(); };
    $$('[data-d]', box).forEach(el => { const go = () => openDoc(el.dataset.d, documentos); el.onclick = go; el.onkeydown = e => { if (e.key === 'Enter') go(); }; });
    const n2 = $('#nD2', box); if (n2) n2.onclick = () => newDoc(documentos);
  }

  async function modelos() {
    const r = await get('/documents-templates');
    box.innerHTML = `<div class="toolbar"><span class="hint">Modelos com variáveis ({{cliente.nome}}, {{empresa.cnpj}}…) viram documentos prontos em um clique.</span><span class="grow"></span>${S.can.manage ? `<button class="btn primary" id="nT">${icon('plus')}Novo modelo</button>` : ''}</div>
      ${r.rows.length ? `<div class="list">${r.rows.map(t => `<a href="javascript:void 0" data-t="${t.id}"><span class="t1"><b style="font-weight:550">${esc(t.name)}</b> <span class="hint">· ${esc(t.kind_label)}</span></span><span class="hint">atualizado ${fmtDateFull(t.updated_at.slice(0, 10))}</span>${S.can.manage ? `<button class="btn secondary sm" data-use="${t.id}">Usar</button>` : ''}</a>`).join('')}</div>`
      : empty('copy', 'Nenhum modelo', 'Crie modelos de contrato, proposta ou recibo para não reescrever tudo a cada vez.')}`;
    const nT = $('#nT', box); if (nT) nT.onclick = () => tplForm();
    $$('[data-t]', box).forEach(a => a.onclick = ev => { if (ev.target.closest('[data-use]')) return; tplForm(r.rows.find(x => x.id === a.dataset.t)); });
    $$('[data-use]', box).forEach(b => b.onclick = ev => { ev.stopPropagation(); const t = r.rows.find(x => x.id === b.dataset.use); newDoc(() => { st.tab = 'documentos'; show(); }, { kind: t.kind }); setTimeout(() => { const s = document.querySelector('#nF [name="template_id"]'); if (s) { s.value = t.id; s.dispatchEvent(new Event('change')); } }, 0); });
  }
  function tplForm(t = { kind: 'contract' }) {
    const E = S.can.manage, dis = E ? '' : 'disabled';
    const d = drawer({ title: t.id ? t.name : 'Novo modelo', body: `<form id="tF" class="form-grid" novalidate>
      <label class="field"><span>Nome *</span><input class="input" name="name" maxlength="120" value="${esc(t.name || '')}" ${dis}></label>
      <label class="field"><span>Tipo</span><select class="select" name="kind" ${dis}>${opts(Object.entries(S.kinds), t.kind)}</select></label>
      <label class="field full"><span>Texto do modelo *</span><textarea class="textarea" name="body" rows="18" maxlength="100000" ${E ? '' : 'readonly'} placeholder="Ex.: CONTRATANTE: {{cliente.nome}}, CPF/CNPJ {{cliente.documento}}…">${esc(t.body || '')}</textarea></label>
      ${E ? varsHelp(S) : ''}</form>`,
      footer: `${t.id && E ? `<button class="btn secondary" id="tAr">${icon('archive')}Arquivar</button>` : ''}<span class="grow"></span>${E ? '<button class="btn primary" id="tSv">Salvar modelo</button>' : '<button class="btn secondary" data-close>Fechar</button>'}` });
    const f = $('#tF', d.el); if (E) bindVars(d.el, f.body);
    const sv = $('#tSv', d.el); if (sv) sv.onclick = async ev => { const btn = ev.currentTarget, b = { name: f.name.value, kind: f.kind.value, body: f.body.value };
      busy(btn, true); try { t.id ? await put('/documents-templates/' + t.id, b) : await post('/documents-templates', b); d.close(); toast('Modelo salvo'); show(); } catch (x) { toastError(x); } finally { busy(btn, false); } };
    const ar = $('#tAr', d.el); if (ar) ar.onclick = async () => { if (!await confirmDialog({ title: 'Arquivar modelo', message: 'O modelo sai da lista. Os documentos já criados com ele não mudam.', confirm: 'Arquivar' })) return; try { await put('/documents-templates/' + t.id, { archive: true }); d.close(); show(); } catch (x) { toastError(x); } };
  }

  async function arquivos() {
    const r = await get('/documents-files' + (st.cat ? '?category=' + st.cat : ''));
    box.innerHTML = `<div class="toolbar" style="flex-wrap:wrap;gap:8px"><select class="select" style="width:auto" id="fC" aria-label="Categoria">${opts([['', 'Todas as categorias'], ...Object.entries(S.kinds)], st.cat)}</select><span class="grow"></span>
      ${S.can.manage ? `<button class="btn primary" id="nF">${icon('upload')}Enviar arquivo</button>` : ''}</div>
      ${r.rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Arquivo</th><th class="hm">Categoria</th><th class="hm">Documento</th><th>Vencimento</th><th class="hm">Enviado</th><th></th></tr></thead><tbody>
        ${r.rows.map(f => `<tr><td><b style="font-weight:550">${esc(f.name)}</b>${f.restricted ? ` ${badge('Restrito', 'accent')}` : ''}<div class="hint">${Math.ceil(f.size / 1024)} KB · ${esc(f.author || '—')}</div></td><td class="hm">${esc(f.category_label)}</td>
          <td class="hm">${f.doc_number ? `<a href="javascript:void 0" data-od="${f.document_id}">nº ${f.doc_number}</a>` : '—'}</td><td>${f.due_date ? (f.late ? badge(`Vencido ${fmtDateFull(f.due_date)}`, 'destructive') : `<span class="hint">${fmtDateFull(f.due_date)}</span>`) : '<span class="hint">—</span>'}</td>
          <td class="hm hint">${fmtDateFull(f.created_at.slice(0, 10))}</td><td class="r" style="white-space:nowrap"><button class="btn secondary sm" data-dl="${f.id}">Baixar</button>${S.can.manage ? `<button class="btn ghost sm" data-fa="${f.id}" aria-label="Arquivar">${icon('archive')}</button>` : ''}</td></tr>`).join('')}</tbody></table></div>`
      : empty('upload', 'Nenhum arquivo', 'Guarde contratos assinados, comprovantes, alvarás e outros documentos da empresa (até 3 MB cada).')}`;
    $('#fC', box).onchange = e => { st.cat = e.target.value; arquivos(); };
    $$('[data-dl]', box).forEach(b => b.onclick = () => download(b.dataset.dl));
    $$('[data-od]', box).forEach(a => a.onclick = () => openDoc(a.dataset.od, arquivos));
    $$('[data-fa]', box).forEach(b => b.onclick = async () => { if (!await confirmDialog({ title: 'Arquivar arquivo', message: 'Sai da lista. Fica guardado no histórico.', confirm: 'Arquivar' })) return; try { await post(`/documents-files/${b.dataset.fa}/archive`, {}); arquivos(); } catch (x) { toastError(x); } });
    const nF = $('#nF', box); if (nF) nF.onclick = () => {
      const m = modal({ title: 'Enviar arquivo', body: `<form id="uF" class="form-grid" novalidate><label class="field full"><span>Arquivo * (PDF, foto, Word, Excel ou texto, até 3 MB)</span><input class="input" type="file" name="file" accept=".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx,.xls,.xlsx,.txt"></label>
        <label class="field"><span>Categoria</span><select class="select" name="category">${opts(Object.entries(S.kinds), 'company')}</select></label><label class="field"><span>Vencimento (opcional)</span><input class="input" type="date" name="due_date"></label>
        <label class="check full"><input type="checkbox" name="restricted"> Restrito</label></form>`, actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn primary" data-ok>Enviar</button>' });
      $('[data-ok]', m.el).onclick = async ev => { const btn = ev.currentTarget, g = $('#uF', m.el), file = g.file.files[0]; if (!file) return toastError(new Error('Escolha um arquivo'));
        busy(btn, true); try { const { data, mime } = await readFile(file); await post('/documents-files', { name: file.name.slice(0, 160), mime, data, category: g.category.value, due_date: g.due_date.value || null, restricted: g.restricted.checked }); m.close(); toast('Arquivo enviado'); arquivos(); } catch (x) { toastError(x); } finally { busy(btn, false); } };
    };
  }

  if (query.get('novo') === '1' && S.can.manage) newDoc(show);
  if (query.get('id')) openDoc(query.get('id'), show);
  show();
}
