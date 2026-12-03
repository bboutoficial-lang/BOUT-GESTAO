// BOUT Documents: documentos (contratos, propostas, orçamentos, comprovantes, documentos da empresa) com versões,
// prazos, situação e PDF; modelos reutilizáveis com variáveis; arquivos (PDF, imagens, Word, Excel).
// Assinatura eletrônica ainda não está integrada: o PDF é assinado fora e a assinatura é registrada aqui.
import { get, post, put } from '../api.js';
import { $, $$, esc, icon, empty, errorBox, skeleton, drawer, modal, toast, toastError, busy, opts, badge, fmtDateFull, fmtDateTime, confirmDialog , printLogo, printFooter } from '../ui.js';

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
    <header><div>${printLogo()}<h1>${esc(co.name || '')}</h1>${co.legal_name ? `<div class="muted">${esc(co.legal_name)}${co.cpf_cnpj ? ' · ' + esc(fmtDoc(co.cpf_cnpj)) : ''}</div>` : ''}</div>
      <div style="text-align:right"><b>${esc(d.kind_label)} nº ${d.number}</b><div class="muted">Versão ${version}${d.due_date ? ` · Prazo: ${fmtDateFull(d.due_date)}` : ''}${d.value_cents != null ? ` · Valor: ${brl(d.value_cents)}` : ''}</div></div></header>
    <h2 style="font-size:17px;margin:0 0 14px">${esc(d.title)}</h2><pre>${esc(body)}</pre>
    ${d.kind === 'contract' || d.kind === 'proposal' ? `<div class="sign"><div>${esc(co.legal_name || co.name || '')}</div><div>${esc(cu ? cu.name : 'Contratante')}${cu && cu.document ? '<br>' + esc(cu.document) : ''}</div></div>` : ''}
    ${d.status === 'signed' ? `<p class="muted" style="margin-top:20px">Assinatura registrada em ${fmtDateFull(d.signed_at)}: ${esc(d.signed_note || '')}</p>` : ''}
    <footer>${printFooter()}</footer></body></html>`);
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

/* ---------- sala de arquivo: escanear, enviar, editar e relatório ---------- */
const localToday = () => new Date(Date.now() - 3 * 36e5).toISOString().slice(0, 10);
function period(k) {
  const t = localToday(), y = t.slice(0, 4), m = Number(t.slice(5, 7)), last = new Date(Date.UTC(Number(y), m - 1, 0)).toISOString().slice(0, 10);
  if (k === 'month') return { from: t.slice(0, 8) + '01', to: t };
  if (k === 'last') return { from: last.slice(0, 8) + '01', to: last };
  if (k === 'year') return { from: y + '-01-01', to: t };
  if (k === 'custom') return {};
  return { from: '', to: '' };
}
// Abre a câmera do celular (scan) ou o seletor de arquivos
function pickFile(scan, cb) {
  const i = document.createElement('input'); i.type = 'file';
  i.accept = scan ? 'image/*,application/pdf' : '.pdf,.jpg,.jpeg,.png,.webp,.doc,.docx,.xls,.xlsx,.txt';
  if (scan) i.setAttribute('capture', 'environment');
  i.onchange = () => { if (i.files[0]) cb(i.files[0]); }; i.click();
}
// Foto: reduz para caber em 3 MB e ficar legível (lado maior até 2000 px, JPEG). PDF e outros: lê como está.
function prepFile(file) {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size < 900 * 1024) return readFile(file).then(r => ({ ...r, name: file.name }));
  return new Promise((res, rej) => {
    const fr = new FileReader(); fr.onerror = () => rej(new Error('Não foi possível ler a foto'));
    fr.onload = () => { const img = new Image(); img.onerror = () => rej(new Error('Formato de foto não suportado. Envie JPG ou PNG'));
      img.onload = () => { const k = Math.min(1, 2000 / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); let q = 0.85, url = c.toDataURL('image/jpeg', q);
        while (url.length * 0.75 > 2.9 * 1024 * 1024 && q > 0.4) { q -= 0.15; url = c.toDataURL('image/jpeg', q); }
        res({ data: url.split(',')[1], mime: 'image/jpeg', name: file.name.replace(/\.\w+$/, '') + '.jpg' }); };
      img.src = String(fr.result); };
    fr.readAsDataURL(file);
  });
}
const canScan = mime => /^(image\/(png|jpeg|webp|gif)|application\/pdf)$/.test(mime);
// Formulário único: novo arquivo (enviado ou escaneado) ou edição dos dados de um arquivo guardado
async function fileForm({ S, file, row, scan, onDone }) {
  let F = null;
  if (file) { try { F = await prepFile(file); } catch (x) { return toastError(x); } }
  const v = row || { category: 'company', doc_date: localToday() };
  const m = modal({ title: row ? 'Dados do arquivo' : scan ? 'Documento escaneado' : 'Enviar arquivo', size: 'lg', body: `<div class="stack">
    ${F && F.mime.startsWith('image/') ? `<img src="data:${F.mime};base64,${F.data}" alt="Prévia do documento" style="max-height:220px;max-width:100%;object-fit:contain;border-radius:var(--radius);border:1px solid var(--border);align-self:center">` : ''}
    <div id="scSt"></div>
    <form id="uF" class="form-grid" novalidate>
      <label class="field full"><span>Título</span><input class="input" name="title" maxlength="160" value="${esc(v.title || '')}" placeholder="Ex.: Nota fiscal de serviço, Alvará de funcionamento"></label>
      <label class="field"><span>Categoria</span><select class="select" name="category">${opts(Object.entries(S.kinds), v.category)}</select></label>
      <label class="field"><span>Data do documento *</span><input class="input" type="date" name="doc_date" value="${esc(v.doc_date || v.date || '')}"></label>
      <label class="field"><span>Emitente / outra parte</span><input class="input" name="party" maxlength="160" value="${esc(v.party || '')}"></label>
      <label class="field"><span>Número</span><input class="input" name="ref_number" maxlength="60" value="${esc(v.ref_number || '')}"></label>
      <label class="field"><span>Valor</span><input class="input" name="value" inputmode="decimal" placeholder="R$ 0,00" value="${esc(moneyVal(v.amount_cents))}"></label>
      <label class="field"><span>Vencimento / validade</span><input class="input" type="date" name="due_date" value="${esc(v.due_date || '')}"></label>
      <label class="field full"><span>Resumo</span><textarea class="textarea" name="summary" rows="3" maxlength="1000">${esc(v.summary || '')}</textarea></label>
      <label class="field full"><span>Nome do arquivo</span><input class="input" name="name" maxlength="160" value="${esc(row ? row.name : F ? F.name.slice(0, 160) : '')}"></label>
      ${row ? '' : '<label class="check full"><input type="checkbox" name="restricted"> Restrito: só eu e quem tem permissão para documentos restritos veem</label>'}
    </form></div>`,
    actions: `${F && canScan(F.mime) && !scan ? `<button class="btn secondary" id="scGo">${icon('sparkles')}Ler automaticamente</button>` : ''}<span class="grow"></span><button class="btn secondary" data-close>Voltar</button><button class="btn primary" data-ok>${row ? 'Salvar' : 'Guardar no arquivo'}</button>` });
  const g = $('#uF', m.el), stEl = $('#scSt', m.el); let scanned = false;
  async function read() {
    if (!S.scan || !S.scan.ready) { stEl.innerHTML = `<div class="callout">${icon('info')}<div>A leitura automática usa a BOUT IA, que ainda não está ligada neste servidor. Preencha os dados abaixo.</div></div>`; return; }
    stEl.innerHTML = `<div class="callout">${icon('sparkles')}<div>Lendo o documento… isso leva alguns segundos.</div></div>`; g.inert = true;
    try {
      const r = await post('/documents-scan', { mime: F.mime, data: F.data }), x = r.fields; scanned = true;
      const set = (k, val) => { if (val !== null && val !== undefined && val !== '') g[k].value = val; };
      set('title', x.title); set('category', x.category); set('doc_date', x.doc_date); set('party', x.party); set('ref_number', x.ref_number); set('due_date', x.due_date); set('summary', x.summary);
      if (x.amount_cents != null) g.value.value = moneyVal(x.amount_cents);
      if (x.title) g.name.value = `${x.title}${x.doc_date ? ' ' + x.doc_date : ''}`.replace(/[\\/:*?"<>|]+/g, ' ').slice(0, 150) + (F.mime === 'application/pdf' ? '.pdf' : '.jpg');
      if (S.scan) S.scan.left = r.credits.left;
      stEl.innerHTML = `<div class="callout">${icon('check')}<div>Pronto! Confira os dados e guarde. <span class="hint">${r.credits.left} leitura${r.credits.left === 1 ? '' : 's'}/pergunta${r.credits.left === 1 ? '' : 's'} da BOUT IA restante${r.credits.left === 1 ? '' : 's'} no mês.</span></div></div>`;
    } catch (x) { stEl.innerHTML = `<div class="callout">${icon('info')}<div>${esc(x.message || 'Não foi possível ler o documento')} Você pode preencher à mão.</div></div>`; }
    finally { g.inert = false; }
  }
  const go = $('#scGo', m.el); if (go) go.onclick = () => { go.remove(); read(); };
  if (scan && F) { if (canScan(F.mime)) read(); else stEl.innerHTML = `<div class="callout">${icon('info')}<div>Este tipo de arquivo não pode ser lido automaticamente. Preencha os dados.</div></div>`; }
  $('[data-ok]', m.el).onclick = async ev => {
    const btn = ev.currentTarget, val = parseMoney(g.value.value); if (Number.isNaN(val)) return toastError(new Error('Valor inválido'));
    if (!g.doc_date.value) return toastError(new Error('Informe a data do documento: é por ela que o arquivo é organizado'));
    const b = { name: g.name.value.trim() || (F && F.name) || 'documento', title: g.title.value, category: g.category.value, doc_date: g.doc_date.value, party: g.party.value, ref_number: g.ref_number.value,
      amount_cents: val, due_date: g.due_date.value || null, summary: g.summary.value };
    busy(btn, true);
    try {
      if (row) await put('/documents-files/' + row.id, b);
      else await post('/documents-files', { ...b, mime: F.mime, data: F.data, restricted: g.restricted.checked, scanned });
      m.close(); toast(row ? 'Dados salvos' : 'Guardado no arquivo', { tone: 'success' }); onDone && onDone();
    } catch (x) { toastError(x); } finally { busy(btn, false); }
  };
}
// Relatório do período: lista para imprimir ou salvar em PDF
function printArchive(r, st, S) {
  const w = window.open('', '_blank'); if (!w) return toastError(new Error('Permita pop-ups para gerar o relatório'));
  const per = st.from || st.to ? `${st.from ? fmtDateFull(st.from) : 'início'} a ${st.to ? fmtDateFull(st.to) : 'hoje'}` : 'Todas as datas';
  w.document.write(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Relatório de documentos · ${esc(per)}</title><style>body{font:13px/1.5 system-ui,sans-serif;color:#111;margin:32px}h1{font-size:18px;margin:8px 0 2px}.muted{color:#666;font-size:12px}
    table{width:100%;border-collapse:collapse;margin-top:16px}th,td{text-align:left;padding:6px 8px;border-bottom:1px solid #ddd;vertical-align:top}th{font-size:11px;text-transform:uppercase;color:#666}.r{text-align:right}footer{margin-top:28px;color:#888;font-size:11px}@media print{body{margin:0}}</style></head><body>
    ${printLogo()}<h1>Relatório de documentos</h1><div class="muted">Período: ${esc(per)}${st.cat ? ` · Categoria: ${esc(S.kinds[st.cat])}` : ''}${st.fq ? ` · Busca: "${esc(st.fq)}"` : ''} · Gerado em ${fmtDateFull(localToday())}</div>
    <table><thead><tr><th>Data</th><th>Documento</th><th>Categoria</th><th>Emitente / parte</th><th>Nº</th><th>Vencimento</th><th class="r">Valor</th></tr></thead><tbody>
    ${r.rows.map(f => `<tr><td>${fmtDateFull(f.date)}</td><td><b>${esc(f.title || f.name)}</b>${f.summary ? `<div class="muted">${esc(f.summary)}</div>` : ''}</td><td>${esc(f.category_label)}</td><td>${esc(f.party || '—')}</td><td>${esc(f.ref_number || '—')}</td><td>${f.due_date ? fmtDateFull(f.due_date) : '—'}</td><td class="r">${f.amount_cents != null ? brl(f.amount_cents) : '—'}</td></tr>`).join('')}
    </tbody><tfoot><tr><th colspan="6">${r.total.count} documento(s)</th><th class="r">${brl(r.total.amount_cents)}</th></tr></tfoot></table>
    <footer>${printFooter()}</footer></body></html>`);
  w.document.close(); w.focus(); setTimeout(() => w.print(), 300);
}

/* ---------- página ---------- */
export default async function render({ root, query, app, route }) {
  let S; try { S = await setup(); } catch (e) { root.innerHTML = errorBox(e, false); return; }
  const TABS = [['documentos', 'Documentos', 'file-text'], ['arquivos', 'Arquivo', 'folder'], ['modelos', 'Modelos', 'copy']];
  const st = { tab: TABS.some(t => t[0] === query.get('aba')) ? query.get('aba') : 'documentos', kind: '', status: '', due: ['soon', 'late'].includes(query.get('prazo')) ? query.get('prazo') : '', q: '', cat: '', per: '', from: '', to: '', fq: '' };
  root.innerHTML = `<div class="ph"><div><h2>${esc(app.label(route))}</h2><p>Escaneie notas, boletos e contratos, guarde tudo por data e crie documentos com versões, prazos e PDF.</p></div>
    <div class="actions">${S.can.manage ? `<button class="btn secondary" id="nScanTop">${icon('camera')}Escanear</button><button class="btn primary" id="nD">${icon('plus')}Novo documento</button>` : ''}</div></div>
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

  // Sala de arquivo: cada arquivo tem data; filtra por período, categoria e texto; relatório do período em PDF
  async function arquivos() {
    const p = new URLSearchParams(); if (st.cat) p.set('category', st.cat); if (st.from) p.set('from', st.from); if (st.to) p.set('to', st.to); if (st.fq) p.set('q', st.fq);
    const r = await get('/documents-files?' + p), filtered = st.cat || st.from || st.to || st.fq;
    box.innerHTML = `<div class="toolbar" style="flex-wrap:wrap;gap:8px"><input class="input" id="fFQ" type="search" placeholder="Buscar por nome, emitente, nº ou resumo" value="${esc(st.fq)}" style="max-width:260px;width:auto;flex:1 1 200px" aria-label="Buscar arquivos">
      <select class="select" style="width:auto" id="fC" aria-label="Categoria">${opts([['', 'Todas as categorias'], ...Object.entries(S.kinds)], st.cat)}</select>
      <select class="select" style="width:auto" id="fP" aria-label="Período">${opts([['', 'Qualquer data'], ['month', 'Este mês'], ['last', 'Mês passado'], ['year', 'Este ano'], ['custom', 'Escolher datas']], st.per)}</select>
      <span id="fDt" class="row" style="gap:6px;${st.per === 'custom' ? '' : 'display:none'}"><input class="input" type="date" id="fFr" value="${esc(st.from)}" aria-label="De" style="width:auto"><span class="hint">até</span><input class="input" type="date" id="fTo" value="${esc(st.to)}" aria-label="Até" style="width:auto"></span>
      <span class="grow"></span><button class="btn secondary" id="fRep" ${r.rows.length ? '' : 'disabled'}>${icon('print')}Relatório</button>
      ${S.can.manage ? `<button class="btn secondary" id="nF">${icon('upload')}Enviar arquivo</button>` : ''}</div>
      ${r.rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Data</th><th>Documento</th><th class="hm">Categoria</th><th class="hm r">Valor</th><th>Vencimento</th><th></th></tr></thead><tbody>
        ${r.rows.map(f => `<tr><td class="num" style="white-space:nowrap">${fmtDateFull(f.date)}</td><td><b style="font-weight:550">${esc(f.title || f.name)}</b>${f.restricted ? ` ${badge('Restrito', 'accent')}` : ''}${f.scanned ? ` <span class="hint" title="Dados lidos automaticamente">${icon('sparkles')}</span>` : ''}
          <div class="hint">${[f.party, f.ref_number ? 'nº ' + f.ref_number : '', f.title ? f.name : '', f.doc_number ? `documento nº ${f.doc_number}` : ''].filter(Boolean).map(esc).join(' · ') || `${Math.ceil(f.size / 1024)} KB · ${esc(f.author || '—')}`}</div></td>
          <td class="hm">${esc(f.category_label)}</td><td class="hm num r">${f.amount_cents != null ? brl(f.amount_cents) : '<span class="hint">—</span>'}</td>
          <td>${f.due_date ? (f.late ? badge(`Vencido ${fmtDateFull(f.due_date)}`, 'destructive') : `<span class="hint">${fmtDateFull(f.due_date)}</span>`) : '<span class="hint">—</span>'}</td>
          <td class="r" style="white-space:nowrap"><button class="btn secondary sm" data-dl="${f.id}">Baixar</button>${S.can.manage ? `<button class="btn ghost sm" data-fe="${f.id}" aria-label="Editar dados">${icon('edit')}</button><button class="btn ghost sm" data-fa="${f.id}" aria-label="Arquivar">${icon('archive')}</button>` : ''}</td></tr>`).join('')}</tbody></table></div>
        <p class="hint" style="margin:10px 2px 0">${r.total.count} arquivo${r.total.count > 1 ? 's' : ''}${r.total.amount_cents ? ` · total ${brl(r.total.amount_cents)}` : ''}${filtered ? ' com esses filtros' : ''}</p>`
      : empty('folder', filtered ? 'Nenhum arquivo com esses filtros' : 'Sua sala de arquivo está vazia', 'Tire foto de notas, boletos, contratos e alvarás: o sistema lê e organiza por data para você puxar relatórios de qualquer período.',
        S.can.manage && !filtered ? `<button class="btn primary" id="nScan2">${icon('camera')}Escanear documento</button>` : '')}`;
    let tm; $('#fFQ', box).oninput = e => { clearTimeout(tm); tm = setTimeout(() => { st.fq = e.target.value.trim(); arquivos().then(() => { const i = $('#fFQ', box); i.focus(); i.selectionStart = i.value.length; }); }, 350); };
    $('#fC', box).onchange = e => { st.cat = e.target.value; arquivos(); };
    $('#fP', box).onchange = e => { st.per = e.target.value; Object.assign(st, period(st.per)); if (st.per === 'custom') { $('#fDt', box).style.display = ''; return; } arquivos(); };
    $('#fFr', box).onchange = e => { st.from = e.target.value; arquivos(); };
    $('#fTo', box).onchange = e => { st.to = e.target.value; arquivos(); };
    $('#fRep', box).onclick = () => printArchive(r, st, S);
    $$('[data-dl]', box).forEach(b => b.onclick = () => download(b.dataset.dl));
    $$('[data-fe]', box).forEach(b => b.onclick = () => fileForm({ S, row: r.rows.find(x => x.id === b.dataset.fe), onDone: arquivos }));
    $$('[data-fa]', box).forEach(b => b.onclick = async () => { if (!await confirmDialog({ title: 'Arquivar arquivo', message: 'Sai da lista. Fica guardado no histórico.', confirm: 'Arquivar' })) return; try { await post(`/documents-files/${b.dataset.fa}/archive`, {}); arquivos(); } catch (x) { toastError(x); } });
    const nF = $('#nF', box); if (nF) nF.onclick = () => pickFile(false, file => fileForm({ S, file, onDone: arquivos }));
    [$('#nScan', box), $('#nScan2', box)].forEach(b => { if (b) b.onclick = () => pickFile(true, file => fileForm({ S, file, scan: true, onDone: arquivos })); });
  }
  const nS = $('#nScanTop', root); if (nS) nS.onclick = () => { st.tab = 'arquivos'; show(); pickFile(true, file => fileForm({ S, file, scan: true, onDone: show })); };

  if (query.get('novo') === '1' && S.can.manage) newDoc(show);
  if (query.get('id')) openDoc(query.get('id'), show);
  show();
}
