// BOUT Health · Prontuário do paciente: consentimento (LGPD), anamneses por especialidade (no atendimento ou por link),
// histórico de atendimento com evolução assinada, adendos, fotos antes/depois e impressão. Modelos de anamnese editáveis.
// O conteúdo clínico vem criptografado do banco e só é aberto no servidor para quem tem permissão; cada acesso é auditado.
import { get, post, put, download } from '../api.js';
import { $, $$, esc, icon, errorBox, skeleton, drawer, modal, toast, toastError, busy, opts, badge, fmtDateFull, fmtDateTime, localToday, confirmDialog } from '../ui.js';

const SRC = { professional: 'Preenchida no atendimento', link: 'Respondida pelo paciente (link)' };
const KIND = { before: 'Antes', after: 'Depois', other: 'Foto' };
const FIELDS = [['complaint', 'Queixa / motivo'], ['procedure', 'Procedimento realizado'], ['evolution', 'Evolução'], ['guidance', 'Orientações e conduta']];
const TYPES = { text: 'Resposta curta', long: 'Resposta longa', yesno: 'Sim ou não', choice: 'Escolha', number: 'Número' };
const wa = (phone, text) => { const d = String(phone || '').replace(/\D/g, ''); if (d.length < 10) return null; return `https://wa.me/${d.length <= 11 ? '55' + d : d}?text=${encodeURIComponent(text)}`; };
const nl = s => esc(s).replace(/\n/g, '<br>');

function compress(file) {
  return new Promise((ok, bad) => {
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return bad(new Error('Use uma foto JPG, PNG ou WEBP'));
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => { const k = Math.min(1, 1200 / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url); let q = 0.82, d = c.toDataURL('image/jpeg', q); while (d.length > 440000 && q > 0.4) { q -= 0.1; d = c.toDataURL('image/jpeg', q); } ok(d); };
    img.onerror = () => { URL.revokeObjectURL(url); bad(new Error('Não foi possível ler a foto')); };
    img.src = url;
  });
}

/* ---------- respostas da anamnese ---------- */
function answerText(q, v) {
  if (v === undefined || v === null || v === '') return '<span class="hint">Sem resposta</span>';
  if (q.type === 'yesno') { const o = typeof v === 'object' ? v : { value: v }; return (o.value === 'sim' ? 'Sim' : 'Não') + (o.detail ? ` · ${esc(o.detail)}` : ''); }
  return nl(String(v));
}
const anamnesisHtml = c => !c || c._error ? `<p class="hint">${esc(c && c._error || 'Sem conteúdo')}</p>` : `<dl class="hc-qa">${c.questions.map(q => `<dt>${esc(q.label)}</dt><dd>${answerText(q, c.answers[q.id])}</dd>`).join('')}</dl>
  ${c.notes ? `<p><b>Observações do profissional:</b><br>${nl(c.notes)}</p>` : ''}${c.signature ? `<p class="hint">Confirmado por ${esc(c.signature.name)} · ${fmtDateTime(c.signature.at)}${c.signature.method === 'link' ? ' · pelo link' : ''}</p>` : ''}`;
function questionField(q) {
  const n = 'q_' + q.id, req = q.required ? ' *' : '';
  if (q.type === 'long') return `<label class="field full"><span>${esc(q.label)}${req}</span><textarea class="textarea" name="${n}" maxlength="4000"></textarea></label>`;
  if (q.type === 'number') return `<label class="field"><span>${esc(q.label)}${req}</span><input class="input num" name="${n}" inputmode="decimal"></label>`;
  if (q.type === 'choice') return `<label class="field"><span>${esc(q.label)}${req}</span><select class="select" name="${n}">${opts([['', '—'], ...q.options.map(o => [o, o])], '')}</select></label>`;
  if (q.type === 'yesno') return `<div class="field full"><span>${esc(q.label)}${req}</span><div class="row" style="gap:14px;flex-wrap:wrap"><label class="row" style="gap:6px"><input type="radio" name="${n}" value="sim">Sim</label><label class="row" style="gap:6px"><input type="radio" name="${n}" value="nao">Não</label>${q.detail ? `<input class="input" name="${n}_d" maxlength="500" placeholder="Se sim, qual?" style="flex:1;min-width:180px">` : ''}</div></div>`;
  return `<label class="field full"><span>${esc(q.label)}${req}</span><input class="input" name="${n}" maxlength="500"></label>`;
}
function readAnswers(questions, f) {
  const out = {};
  for (const q of questions) {
    const n = 'q_' + q.id;
    if (q.type === 'yesno') { const r = $(`[name="${n}"]:checked`, f); if (r) out[q.id] = r.value === 'sim' && q.detail ? { value: 'sim', detail: f[n + '_d'].value } : r.value; }
    else if (f[n] && f[n].value.trim() !== '') out[q.id] = f[n].value;
  }
  return out;
}

/* ---------- consentimento (usado também pela recepção na ficha do paciente) ---------- */
export function openConsent(patientId, name, terms, done) {
  const m = modal({ title: 'Consentimento do paciente', body: `<div class="callout">${esc(terms)}</div>
    <form id="cF" class="form-grid" novalidate style="margin-top:12px"><label class="field full"><span>Nome de quem autorizou (paciente ou responsável) *</span><input class="input" name="signer_name" maxlength="120" value="${esc(name)}"></label>
    <label class="row full" style="gap:8px"><input type="checkbox" name="accepted">O paciente leu (ou ouviu) o texto acima e autorizou.</label></form>`,
    actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Registrar consentimento</button>' });
  $('[data-ok]', m.el).onclick = async ev => { const btn = ev.currentTarget;
    const f = $('#cF', m.el); busy(btn, true);
    try { await post(`/health/patients/${patientId}/consent`, { signer_name: f.signer_name.value, accepted: f.accepted.checked }); toast('Consentimento registrado'); m.close(); done && done(); }
    catch (x) { toastError(x); } finally { busy(btn, false); }
  };
}

/* ---------- link de anamnese (recepção ou profissional) ---------- */
export async function openAnamnesisLink(patientId, done) {
  let T; try { T = await get('/health/clinical/templates'); } catch (x) { return toastError(x); }
  const act = T.rows.filter(t => !t.archived_at);
  const m = modal({ title: 'Enviar anamnese por link', body: `<p class="hint">O paciente responde pelo celular antes da consulta. O link vale ${7} dias e só pode ser usado uma vez; as respostas vão direto para o prontuário (a recepção não vê).</p>
    <label class="field" style="margin-top:10px"><span>Modelo</span><select class="select" id="lT">${opts(act.map(t => [t.id, t.name]), act[0] && act[0].id)}</select></label><div id="lOut"></div>`,
    actions: '<button class="btn secondary" data-close>Fechar</button><button class="btn primary" data-ok>Gerar link</button>' });
  $('[data-ok]', m.el).onclick = async ev => { const btn = ev.currentTarget;
    busy(btn, true);
    try {
      const r = await post(`/health/patients/${patientId}/anamnesis-link`, { template_id: $('#lT', m.el).value }), w = wa(r.phone, `Olá, ${r.name.split(' ')[0]}! Para agilizar seu atendimento, responda sua ficha de anamnese por este link: ${r.link}`);
      $('#lOut', m.el).innerHTML = `<div class="callout" style="margin-top:10px;word-break:break-all">${esc(r.link)}</div><div class="row" style="gap:6px;margin-top:6px"><button class="btn secondary sm" id="lCp">${icon('copy')}Copiar</button>${w ? `<a class="btn primary sm" target="_blank" rel="noopener" href="${w}">Enviar no WhatsApp</a>` : ''}</div><p class="hint">Envie agora: o link não é exibido de novo.</p>`;
      $('#lCp', m.el).onclick = async () => { try { await navigator.clipboard.writeText(r.link); toast('Link copiado'); } catch (_) { toast('Copie o link manualmente'); } };
      btn.remove(); done && done();
    } catch (x) { toastError(x); busy(btn, false); }
  };
}

/* ---------- impressão ---------- */
async function printChart(patientId) {
  const w = window.open('', '_blank', 'width=820,height=900'); if (!w) return toast('Permita pop-ups para imprimir', { tone: 'error' });
  let C; try { C = await get(`/health/patients/${patientId}/chart?print=1`); } catch (x) { w.close(); return toastError(x); }
  const signed = C.records.filter(r => r.status === 'signed');
  w.document.write(`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>Prontuário · ${esc(C.patient.name)}</title><style>
    body{font:13px/1.5 system-ui,sans-serif;color:#111;margin:28px}h1{font-size:18px;margin:0}h2{font-size:15px;margin:22px 0 6px;border-bottom:1px solid #ccc;padding-bottom:4px}h3{font-size:13px;margin:14px 0 4px}
    dt{font-weight:600;margin-top:6px}dd{margin:0 0 0 12px}.h{color:#555;font-size:12px}.rec{margin-bottom:14px;page-break-inside:avoid}footer{margin-top:28px;font-size:11px;color:#555;border-top:1px solid #ccc;padding-top:6px}</style></head><body>
    <h1>${esc(C.company)} · Prontuário</h1><p class="h">Paciente: <b>${esc(C.patient.name)}</b>${C.patient.birth_date ? ` · nascimento ${fmtDateFull(C.patient.birth_date)}` : ''} · impresso em ${new Date().toLocaleString('pt-BR')}</p>
    <p class="h">Consentimento: ${C.consent ? `${esc(C.consent.signer_name)} em ${fmtDateTime(C.consent.created_at)}` : 'não registrado'}</p>
    <h2>Anamneses</h2>${C.anamneses.map(a => `<div class="rec"><h3>${esc(a.template_name)} · versão ${a.version} · ${fmtDateTime(a.created_at)}</h3>${anamnesisHtml(a.content).replace(/class="hint"/g, 'class="h"')}</div>`).join('') || '<p class="h">Nenhuma.</p>'}
    <h2>Histórico de atendimento</h2>${signed.map(r => `<div class="rec"><h3>${fmtDateFull(r.date)}${r.professional ? ' · ' + esc(r.professional) : ''}</h3>${FIELDS.filter(([k]) => r.content && r.content[k]).map(([k, n]) => `<p><b>${n}:</b><br>${nl(r.content[k])}</p>`).join('')}
      <p class="h">Assinado eletronicamente por ${esc(r.signer_name)}${r.signer_council ? ` (${esc(r.signer_council)})` : ''} em ${fmtDateTime(r.signed_at)}</p>${r.addenda.map(a => `<p><b>Adendo</b> · ${esc(a.signer_name)} · ${fmtDateTime(a.created_at)}<br>${nl(a.text)}</p>`).join('')}</div>`).join('') || '<p class="h">Nenhum registro assinado.</p>'}
    <footer>Documento confidencial: contém dados de saúde protegidos pela LGPD (Lei 13.709/2018). Rascunhos e fotos não são impressos.</footer></body></html>`);
  w.document.close(); w.focus(); setTimeout(() => w.print(), 300);
}

/* ---------- prontuário ---------- */
export async function openChart(app, patientId, onChange) {
  const d = drawer({ title: 'Prontuário', body: skeleton(6) });
  $('.drawer', d.el).classList.add('wide');
  const body = $('.drawer-b', d.el);
  const reload = async () => {
    let C; try { C = await get(`/health/patients/${patientId}/chart`); } catch (x) { body.innerHTML = errorBox(x); const r = $('[data-retry]', body); if (r) r.onclick = reload; return; }
    $('.drawer-h h2', d.el).textContent = 'Prontuário · ' + C.patient.name;
    const photosOf = id => C.photos.filter(f => f.record_id === id);
    const thumbs = list => list.length ? `<div class="hc-photos">${list.map(f => `<button class="hc-ph" data-ph="${f.id}" title="${esc(f.caption || KIND[f.kind])}"><span class="hint">${icon('lock')}Carregando…</span></button>`).join('')}</div>` : '';
    body.innerHTML = `<div class="stack">
      <div class="callout">${icon('lock')} Dados de saúde criptografados. Cada acesso a este prontuário fica registrado na auditoria.</div>
      <section class="card"><div class="card-h"><h3>Consentimento (LGPD)</h3></div>
        <div class="row" style="gap:8px;flex-wrap:wrap">${C.consent ? `${badge('Autorizado', 'success')}<span class="hint">${esc(C.consent.signer_name)} · ${fmtDateTime(C.consent.created_at)} · ${C.consent.method === 'link' ? 'pelo link' : 'presencial'}</span><span class="grow"></span><button class="btn secondary sm" id="cRv">Revogar</button>`
          : `${badge('Pendente', 'warning')}<span class="hint">Registre antes de preencher anamnese, atendimentos ou fotos.</span><span class="grow"></span><button class="btn primary sm" id="cOk">Registrar consentimento</button>`}</div></section>
      <div class="row" style="gap:6px;flex-wrap:wrap">
        <button class="btn primary sm" id="aRec">${icon('plus')}Registrar atendimento</button><button class="btn secondary sm" id="aAn">${icon('file-text')}Preencher anamnese</button>
        <button class="btn secondary sm" id="aLk">${icon('link')}Anamnese por link</button><button class="btn secondary sm" id="aPh">${icon('upload')}Adicionar foto</button><button class="btn secondary sm" id="aPr">${icon('file-text')}Imprimir</button>
        <button class="btn secondary sm" id="aPdf">${icon('file-text')}PDF das sessões</button><button class="btn secondary sm" id="aEx">${icon('download')}Exportar evolução</button><button class="btn secondary sm" id="aIm">${icon('upload')}Importar histórico</button></div>
      ${C.plans.length ? `<section class="card"><div class="card-h"><h3>Plano de sessões</h3></div>${C.plans.map(k => `<div class="hc-rec">
          <div class="row" style="gap:8px;flex-wrap:wrap"><b>${esc(k.name)}</b>${k.status === 'finished' ? badge('Concluído', 'neutral') : k.reeval_late ? badge('Reavaliação vencida', 'destructive') : badge('Ativo', 'success')}<span class="grow"></span><button class="btn secondary sm" data-pl="${k.id}">${icon('edit')}Plano</button></div>
          <p>${k.used_sessions} de ${k.total_sessions} sessões · <b>${k.remaining} restante(s)</b></p>
          <p><b>Objetivo funcional</b><br>${k.goal ? nl(k.goal) : '<span class="hint">Não definido</span>'}</p>
          <p class="hint">${k.reeval_due ? `Próxima reavaliação: ${fmtDateFull(k.reeval_due)}` : 'Reavaliação não marcada'}${k.reeval_every_days ? ` · a cada ${k.reeval_every_days} dias` : ''}</p></div>`).join('')}</section>` : ''}
      ${C.sessions.length ? `<section class="card"><div class="card-h"><h3>Sessões sem registro de atendimento</h3></div><div class="list">${C.sessions.map(s => `<div><span class="t1">${fmtDateFull(s.date)} · ${esc(s.professional)}</span><button class="btn secondary sm" data-ss="${s.id}">Registrar</button></div>`).join('')}</div></section>` : ''}
      ${C.links.length ? `<section class="card"><div class="card-h"><h3>Anamneses aguardando o paciente</h3></div><div class="list">${C.links.map(l => `<div><span class="t1">${esc(l.template_name)}<br><span class="hint">enviado ${fmtDateTime(l.created_at)} · vale até ${fmtDateTime(l.expires_at)}</span></span><button class="btn secondary sm" data-lc="${l.id}">Cancelar link</button></div>`).join('')}</div></section>` : ''}
      <section class="card"><div class="card-h"><h3>Histórico de atendimento</h3></div>
        ${C.records.map(r => `<div class="hc-rec"><div class="row" style="gap:8px;flex-wrap:wrap"><b>${fmtDateFull(r.date)}</b>${badge(RKIND[r.kind] || 'Evolução', r.kind === 'evolution' ? 'neutral' : 'accent')}${r.origin === 'import' ? badge('Importado', 'neutral') : ''}${r.private ? badge('Restrita · só você lê', 'warning') : ''}<span class="hint">${esc(r.origin === 'import' ? r.signer_name || '' : r.professional || r.author || '')}${r.package_id ? ` · ${esc((C.plans.find(k => k.id === r.package_id) || {}).name || '')}` : ''}</span><span class="grow"></span>
            ${r.status === 'draft' ? badge('Rascunho (só você vê)', 'warning') : r.intact === false ? badge('Conteúdo não confere com a assinatura', 'destructive') : badge('Assinado', 'success')}</div>
          ${r.content && r.content._error ? `<p class="hint">${esc(r.content._error)}</p>` : FIELDS.filter(([k]) => r.content && r.content[k]).map(([k, n]) => `<p><b>${n}</b><br>${nl(r.content[k])}</p>`).join('')}
          ${r.status === 'signed' ? `<p class="hint">Assinado por ${esc(r.signer_name)}${r.signer_council ? ` (${esc(r.signer_council)})` : ''} · ${fmtDateTime(r.signed_at)}</p>` : ''}
          ${r.addenda.map(a => `<div class="hc-add"><b>Adendo</b> · <span class="hint">${esc(a.signer_name)} · ${fmtDateTime(a.created_at)}</span><br>${nl(a.text)}</div>`).join('')}
          ${thumbs(photosOf(r.id))}
          <div class="row" style="gap:6px;margin-top:6px">${r.status === 'draft' && r.mine ? `<button class="btn secondary sm" data-re="${r.id}">${icon('edit')}Continuar e assinar</button><button class="btn secondary sm" data-rd="${r.id}">Descartar</button>` : ''}${r.status === 'signed' ? `<button class="btn secondary sm" data-ad="${r.id}">${icon('plus')}Adendo</button>` : ''}</div></div>`).join('') || '<p class="hint">Nenhum atendimento registrado.</p>'}</section>
      <section class="card"><div class="card-h"><h3>Anamneses</h3></div>
        ${C.anamneses.map(a => `<details class="hc-rec"><summary>${esc(a.template_name)} · versão ${a.version} · ${fmtDateTime(a.created_at)} <span class="hint">· ${SRC[a.source]}${a.filled_by ? ' · ' + esc(a.filled_by) : ''}</span></summary>${anamnesisHtml(a.content)}</details>`).join('') || '<p class="hint">Nenhuma anamnese.</p>'}</section>
      <section class="card"><div class="card-h"><h3>Fotos</h3></div>${C.photos.length ? thumbs(C.photos) : '<p class="hint">Nenhuma foto.</p>'}</section></div>`;
    const done = () => { reload(); onChange && onChange(); };
    const cOk = $('#cOk', body); if (cOk) cOk.onclick = () => openConsent(patientId, C.patient.name, C.terms, done);
    const cRv = $('#cRv', body); if (cRv) cRv.onclick = async () => { if (!await confirmDialog({ title: 'Revogar consentimento', message: 'Novos registros ficam bloqueados até um novo consentimento. Os registros já feitos continuam guardados pelo prazo legal.', confirm: 'Revogar', tone: 'destructive' })) return; try { await post(`/health/patients/${patientId}/consent`, { revoke: true }); done(); } catch (x) { toastError(x); } };
    $('#aRec', body).onclick = () => recordForm(C, null, null, done);
    $('#aAn', body).onclick = () => anamnesisForm(C, done);
    $('#aLk', body).onclick = () => openAnamnesisLink(patientId, reload);
    $('#aPh', body).onclick = () => photoForm(C, done);
    $('#aPr', body).onclick = () => printChart(patientId);
    $('#aEx', body).onclick = async ev => { const btn = ev.currentTarget; busy(btn, true);
      try { const r = await get(`/health/patients/${patientId}/records/export`), a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([JSON.stringify(r, null, 2)], { type: 'application/json' })); a.download = `evolucao-${C.patient.name.replace(/[^\p{L}\p{N}]+/gu, '-')}-${C.today}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
        toast(`${r.manifest.records} registro(s) exportado(s)`); } catch (x) { toastError(x); } finally { busy(btn, false); } };
    $('#aIm', body).onclick = () => importForm(C, done);
    $('#aPdf', body).onclick = () => pdfForm(C);
    $$('[data-pl]', body).forEach(b => b.onclick = () => planForm(C.plans.find(k => k.id === b.dataset.pl), done));
    $$('[data-ss]', body).forEach(b => b.onclick = () => recordForm(C, null, b.dataset.ss, done));
    $$('[data-re]', body).forEach(b => b.onclick = () => recordForm(C, C.records.find(r => r.id === b.dataset.re), null, done));
    $$('[data-rd]', body).forEach(b => b.onclick = async () => { if (!await confirmDialog({ title: 'Descartar rascunho', message: 'O rascunho deixa de aparecer no prontuário.', confirm: 'Descartar', tone: 'destructive' })) return; try { await put('/health/records/' + b.dataset.rd, { discard: true }); done(); } catch (x) { toastError(x); } });
    $$('[data-ad]', body).forEach(b => b.onclick = () => {
      const m = modal({ title: 'Adendo ao atendimento', body: '<p class="hint">O registro assinado não muda. O adendo fica abaixo dele, com seu nome e a data.</p><label class="field" style="margin-top:8px"><span>Texto *</span><textarea class="textarea" id="adT" maxlength="4000" rows="5"></textarea></label>', actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Salvar adendo</button>' });
      $('[data-ok]', m.el).onclick = async ev => { const btn = ev.currentTarget; busy(btn, true); try { await post(`/health/records/${b.dataset.ad}/addenda`, { text: $('#adT', m.el).value }); m.close(); done(); } catch (x) { toastError(x); } finally { busy(btn, false); } };
    });
    $$('[data-lc]', body).forEach(b => b.onclick = async () => { try { await post(`/health/anamnesis-links/${b.dataset.lc}/cancel`); reload(); } catch (x) { toastError(x); } });
    // fotos: carregadas uma a uma (cada visualização também é auditada)
    const seen = new Map();
    for (const el of $$('[data-ph]', body)) {
      const id = el.dataset.ph, f = C.photos.find(x => x.id === id);
      try { if (!seen.has(id)) seen.set(id, (await get('/health/photos/' + id)).photo); el.innerHTML = `<img src="${esc(seen.get(id))}" alt=""><span class="hint">${KIND[f.kind]} · ${fmtDateFull(f.taken_on)}</span>`; }
      catch (_) { el.innerHTML = '<span class="hint">Foto indisponível</span>'; }
      el.onclick = () => {
        if (!seen.get(id)) return;
        const m = modal({ title: `${KIND[f.kind]} · ${fmtDateFull(f.taken_on)}`, size: 'lg', body: `<img src="${esc(seen.get(id))}" alt="" style="width:100%;border-radius:var(--radius)">${f.caption ? `<p>${esc(f.caption)}</p>` : ''}`,
          actions: `${f.mine || C.can.all ? '<button class="btn secondary" data-arch>Retirar do prontuário</button>' : ''}<button class="btn primary" data-close>Fechar</button>` });
        const a = $('[data-arch]', m.el); if (a) a.onclick = async () => { try { await post(`/health/photos/${id}/archive`); m.close(); done(); } catch (x) { toastError(x); } };
      };
    }
  };
  reload();
}

const RKIND = { evaluation: 'Avaliação', evolution: 'Evolução', reevaluation: 'Reavaliação' };

function planForm(k, done) {
  const m = modal({ title: 'Plano de sessões · ' + k.name, body: `<form id="plF" class="form-grid" novalidate>
      <p class="hint full">${k.used_sessions} de ${k.total_sessions} sessões realizadas · ${k.remaining} restante(s). Sessões e valor são definidos na venda do pacote.</p>
      <label class="field full"><span>Objetivo funcional</span><textarea class="textarea" name="goal" maxlength="1000" rows="3" placeholder="Ex.: subir escadas sem dor em 6 semanas">${esc(k.goal || '')}</textarea></label>
      <label class="field"><span>Próxima reavaliação</span><input class="input" type="date" name="reeval_due" value="${esc(k.reeval_due || '')}"></label>
      <label class="field"><span>Reavaliar a cada (dias)</span><input class="input num" name="every" inputmode="numeric" value="${k.reeval_every_days || ''}" placeholder="Ex.: 30"></label>
      <p class="hint full">Ao registrar uma avaliação ou reavaliação neste plano, a próxima data é recalculada pelo intervalo.</p></form>`,
    actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Salvar</button>' });
  $('[data-ok]', m.el).onclick = async ev => { const f = $('#plF', m.el), btn = ev.currentTarget; busy(btn, true);
    try { await put(`/health/packages/${k.id}/plan`, { goal: f.goal.value, reeval_due: f.reeval_due.value || null, reeval_every_days: f.every.value.trim() || null }); toast('Plano salvo'); m.close(); done(); }
    catch (x) { toastError(x); } finally { busy(btn, false); } };
}

// Importa histórico de outro sistema: JSON com { records: [{ external_ref, date, author_name, text, kind?, attachments?: [{ data, name }] }] }
// (o mesmo formato que "Exportar evolução" gera também é aceito). Reimportar o mesmo arquivo não duplica.
function importForm(C, done) {
  const m = modal({ title: 'Importar histórico', body: `<p class="hint">Arquivo JSON com os registros (data, autor, texto, referência do sistema de origem e anexos de imagem). Cada registro entra assinado com o autor original, na ordem do arquivo. Registros com a mesma referência já importada são ignorados.</p>
      <label class="field" style="margin-top:8px"><span>Arquivo *</span><input class="input" type="file" id="imF" accept="application/json,.json"></label><div id="imOut"></div>`,
    actions: '<button class="btn secondary" data-close>Fechar</button><button class="btn primary" data-ok>Importar</button>' });
  $('[data-ok]', m.el).onclick = async ev => {
    const file = $('#imF', m.el).files[0]; if (!file) return toast('Escolha o arquivo', { tone: 'error' });
    let data; try { data = JSON.parse(await file.text()); } catch (_) { return toast('Arquivo JSON inválido', { tone: 'error' }); }
    const list = (Array.isArray(data) ? data : data.records || []).map(r => r.content && !r.text ? { external_ref: r.external_ref || r.id, date: r.date, author_name: r.author || r.signer_name, kind: r.kind, ...r.content } : r);
    const btn = ev.currentTarget; busy(btn, true);
    try { const r = await post(`/health/patients/${C.patient.id}/records/import`, { records: list });
      $('#imOut', m.el).innerHTML = `<div class="callout" style="margin-top:8px">${r.imported} importado(s) · ${r.skipped} já existia(m) · ${r.attachments} anexo(s)${r.errors.length ? `<br>${r.errors.length} com erro: ${r.errors.slice(0, 5).map(e => esc(`${e.ref || '#' + (e.index + 1)}: ${e.error}`)).join('; ')}` : ''}</div>`;
      done(); } catch (x) { toastError(x); } finally { busy(btn, false); }
  };
}

// PDF das sessões: escolha o intervalo, veja a prévia (nº de sessões, páginas, 1ª e última linha de cada sessão,
// avisos de texto) e só então emita
function pdfForm(C) {
  const signed = C.records.filter(r => r.status === 'signed').map(r => r.date).sort(), first = signed[0] || C.today;
  const m = modal({ title: 'PDF das sessões', size: 'lg', body: `<div class="toolbar"><input class="input" type="date" id="p1" value="${first}" max="${C.today}" style="width:auto"><span class="hint">até</span><input class="input" type="date" id="p2" value="${C.today}" max="${C.today}" style="width:auto"></div><div id="pB">${skeleton(3)}</div>`,
    actions: '<button class="btn secondary" data-close>Fechar</button><button class="btn primary" data-ok disabled>Emitir PDF</button>' });
  const ok = $('[data-ok]', m.el), q = () => `from=${$('#p1', m.el).value}&to=${$('#p2', m.el).value}`;
  const load = async () => {
    ok.disabled = true; $('#pB', m.el).innerHTML = skeleton(3);
    try { const r = await get(`/health/patients/${C.patient.id}/records/pdf?${q()}&preview=1`);
      $('#pB', m.el).innerHTML = `<div class="callout" style="margin-bottom:10px"><b>${fmtDateFull(r.from)} a ${fmtDateFull(r.to)}</b> · ${r.sessions} sessão(ões) · ${r.pages} página(s)</div>
        ${r.warnings.length ? `<div class="callout" style="margin-bottom:10px;border-color:var(--warning)">${r.warnings.map(w => esc(w)).join('<br>')}</div>` : ''}
        ${r.items.map(it => `<div class="hc-rec"><p><b>Sessão ${it.n}</b> · ${fmtDateFull(it.date)} <span class="hint">· página ${it.page} · ${it.lines} linha(s)</span></p>
          <p style="word-break:break-word"><span class="hint">Começa:</span> ${esc(it.first)}</p><p style="word-break:break-word"><span class="hint">Termina:</span> ${esc(it.last)}</p></div>`).join('')}`;
      ok.disabled = false;
    } catch (x) { $('#pB', m.el).innerHTML = `<p class="hint">${esc(x.message)}</p>`; }
  };
  ['#p1', '#p2'].forEach(s => { $(s, m.el).onchange = load; }); load();
  ok.onclick = async () => { busy(ok, true); try { await download(`/health/patients/${C.patient.id}/records/pdf?${q()}`, 'sessoes.pdf'); toast('PDF emitido'); } catch (x) { toastError(x); } finally { busy(ok, false); } };
}

function recordForm(C, rec, sessionId, done) {
  const c = rec ? rec.content || {} : {}, active = (C.plans || []).filter(k => k.status === 'active');
  const sess = rec ? '' : `<label class="field"><span>Sessão</span><select class="select" name="session_id">${opts([['', 'Atendimento avulso'], ...C.sessions.map(s => [s.id, `${fmtDateFull(s.date)} · ${s.professional}`])], sessionId || '')}</select></label>
      <label class="field"><span>Data</span><input class="input" type="date" name="date" max="${C.today}" value="${C.today}"></label>
      <label class="field"><span>Tipo</span><select class="select" name="kind">${opts(Object.entries(RKIND), C.records.some(r => r.status === 'signed') ? 'evolution' : 'evaluation')}</select></label>
      ${active.length ? `<label class="field"><span>Plano de sessões</span><select class="select" name="package_id">${opts([['', 'Nenhum'], ...active.map(k => [k.id, `${k.name} · ${k.remaining} restante(s)`])], active[0].id)}</select></label>` : ''}
      <label class="field full row" style="gap:8px;align-items:center"><input type="checkbox" name="private"><span>Anotação restrita: só eu leio (fica fora de cobrança, recibo, lembrete e da visão geral do prontuário)</span></label>`;
  const m = modal({ title: rec ? 'Continuar registro' : 'Registrar atendimento', size: 'lg', body: `<form id="rcF" class="form-grid" novalidate>${sess}
      ${FIELDS.map(([k, n]) => `<label class="field full"><span>${n}</span><textarea class="textarea" name="${k}" maxlength="5000" rows="${k === 'evolution' ? 5 : 3}">${esc(c[k] || '')}</textarea></label>`).join('')}
      <p class="hint full">Depois de assinado, o registro não pode ser alterado nem apagado; correções entram como adendo.</p></form>`,
    actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn secondary" data-draft>Salvar rascunho</button><button class="btn primary" data-sign>Assinar</button>' });
  const f = $('#rcF', m.el);
  if (f.session_id) { const s = () => { f.date.disabled = !!f.session_id.value; }; f.session_id.onchange = s; s(); }
  const save = sign => async ev => { const btn = ev.currentTarget;
    const b = Object.fromEntries(FIELDS.map(([k]) => [k, f[k].value])); b.sign = sign;
    if (!rec) { b.session_id = f.session_id.value || null; b.date = f.session_id.value ? null : f.date.value || null; b.kind = f.kind.value; if (f.package_id) b.package_id = f.package_id.value || null; b.private = f.private.checked; }
    if (sign && !await confirmDialog({ title: 'Assinar registro', message: 'Confirma a assinatura? Depois disso o texto não pode ser alterado.', confirm: 'Assinar' })) return;
    busy(btn, true);
    try { if (rec) await put('/health/records/' + rec.id, b); else await post(`/health/patients/${C.patient.id}/records`, b); toast(sign ? 'Atendimento assinado' : 'Rascunho salvo'); m.close(); done(); }
    catch (x) { toastError(x); } finally { busy(btn, false); }
  };
  $('[data-draft]', m.el).onclick = save(false); $('[data-sign]', m.el).onclick = save(true);
}

async function anamnesisForm(C, done) {
  let T; try { T = await get('/health/clinical/templates'); } catch (x) { return toastError(x); }
  const act = T.rows.filter(t => !t.archived_at); if (!act.length) return toast('Crie um modelo de anamnese na aba Anamnese', { tone: 'error' });
  const m = modal({ title: 'Preencher anamnese', size: 'lg', body: `<label class="field"><span>Modelo</span><select class="select" id="aT">${opts(act.map(t => [t.id, `${t.name} · ${T.specialties[t.specialty]}`]), act[0].id)}</select></label><form id="aF" class="form-grid" novalidate style="margin-top:10px"></form>`,
    actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Salvar anamnese</button>' });
  const f = $('#aF', m.el), sel = $('#aT', m.el);
  const draw = () => { const t = act.find(x => x.id === sel.value); f.innerHTML = t.questions.map(questionField).join('') + `<label class="field full"><span>Observações do profissional</span><textarea class="textarea" name="notes" maxlength="4000"></textarea></label>
    <label class="field full"><span>Confirmação do paciente (nome completo, opcional)</span><input class="input" name="patient_confirmed_name" maxlength="120" placeholder="O paciente confere e digita o próprio nome"></label>`; };
  sel.onchange = draw; draw();
  $('[data-ok]', m.el).onclick = async ev => { const btn = ev.currentTarget;
    const t = act.find(x => x.id === sel.value); busy(btn, true);
    try { await post(`/health/patients/${C.patient.id}/anamneses`, { template_id: t.id, answers: readAnswers(t.questions, f), notes: f.notes.value, patient_confirmed_name: f.patient_confirmed_name.value }); toast('Anamnese salva'); m.close(); done(); }
    catch (x) { toastError(x); } finally { busy(btn, false); }
  };
}

function photoForm(C, done) {
  const m = modal({ title: 'Adicionar foto', body: `<form id="pF" class="form-grid" novalidate>
      <label class="field full"><span>Foto *</span><input class="input" type="file" name="file" accept="image/png,image/jpeg,image/webp"></label>
      <label class="field"><span>Tipo</span><select class="select" name="kind">${opts(Object.entries(KIND), 'before')}</select></label>
      <label class="field"><span>Data</span><input class="input" type="date" name="taken_on" max="${C.today}" value="${C.today}"></label>
      <label class="field full"><span>Atendimento</span><select class="select" name="record_id">${opts([['', 'Nenhum'], ...C.records.filter(r => r.status === 'signed' || r.mine).map(r => [r.id, `${fmtDateFull(r.date)}${r.status === 'draft' ? ' (rascunho)' : ''}`])], '')}</select></label>
      <label class="field full"><span>Legenda</span><input class="input" name="caption" maxlength="200" placeholder="Ex.: região tratada, 1ª sessão"></label></form>`,
    actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Salvar foto</button>' });
  $('[data-ok]', m.el).onclick = async ev => { const btn = ev.currentTarget;
    const f = $('#pF', m.el), file = f.file.files[0]; if (!file) return toast('Escolha a foto', { tone: 'error' });
    busy(btn, true);
    try { await post(`/health/patients/${C.patient.id}/photos`, { photo: await compress(file), kind: f.kind.value, taken_on: f.taken_on.value || null, record_id: f.record_id.value || null, caption: f.caption.value }); toast('Foto salva'); m.close(); done(); }
    catch (x) { toastError(x); } finally { busy(btn, false); }
  };
}

/* ---------- modelos de anamnese (aba Anamnese) ---------- */
export async function renderTemplates(box) {
  const T = await get('/health/clinical/templates');
  box.innerHTML = `<div class="toolbar"><p class="hint" style="flex:1">Modelos usados no atendimento e no link enviado ao paciente. Editar um modelo não muda anamneses já preenchidas.</p><button class="btn primary" id="tNew">${icon('plus')}Novo modelo</button></div>
    <div class="table-wrap"><table class="t"><thead><tr><th>Modelo</th><th>Especialidade</th><th>Perguntas</th><th></th></tr></thead><tbody>${T.rows.map(t => `<tr class="click" data-t="${t.id}"><td><b style="font-weight:550">${esc(t.name)}</b></td><td>${esc(T.specialties[t.specialty])}</td><td class="num">${t.questions.length}</td><td>${t.archived_at ? badge('Arquivado', 'neutral') : ''}</td></tr>`).join('')}</tbody></table></div>`;
  $('#tNew', box).onclick = () => editTemplate(T, null, () => renderTemplates(box));
  $$('[data-t]', box).forEach(tr => tr.onclick = () => editTemplate(T, T.rows.find(t => t.id === tr.dataset.t), () => renderTemplates(box)));
}
function editTemplate(T, tpl, done) {
  let Q = tpl ? tpl.questions.map(q => ({ ...q })) : [{ label: 'Qual o motivo da consulta?', type: 'long', required: true }];
  const m = modal({ title: tpl ? 'Editar modelo' : 'Novo modelo', size: 'lg', body: `<form id="tF" class="form-grid" novalidate>
      <label class="field"><span>Nome *</span><input class="input" name="name" maxlength="80" value="${esc(tpl ? tpl.name : '')}"></label>
      <label class="field"><span>Especialidade</span><select class="select" name="specialty">${opts(Object.entries(T.specialties), tpl ? tpl.specialty : 'geral')}</select></label></form>
      <div id="tQ" class="stack" style="margin-top:12px"></div><button class="btn secondary sm" id="tAdd" style="margin-top:8px">${icon('plus')}Adicionar pergunta</button>`,
    actions: `${tpl ? `<button class="btn secondary" data-arch>${tpl.archived_at ? 'Restaurar' : 'Arquivar'}</button><span class="grow"></span>` : ''}<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Salvar</button>` });
  const qb = $('#tQ', m.el);
  const sync = () => $$('[data-q]', qb).forEach(r => { const q = Q[+r.dataset.q]; q.label = $('[data-l]', r).value; q.type = $('[data-ty]', r).value; q.required = $('[data-rq]', r).checked; const o = $('[data-o]', r); if (o) q.options = o.value.split(';').map(s => s.trim()).filter(Boolean); const dt = $('[data-dt]', r); if (dt) q.detail = dt.checked; });
  const draw = () => {
    qb.innerHTML = Q.map((q, i) => `<div class="card" data-q="${i}" style="padding:10px"><div class="row" style="gap:6px;flex-wrap:wrap"><input class="input" data-l maxlength="200" value="${esc(q.label)}" placeholder="Pergunta" style="flex:2;min-width:200px"><select class="select" data-ty style="width:auto">${opts(Object.entries(TYPES), q.type)}</select>
      <button class="icon-btn" data-up="${i}" aria-label="Subir">${icon('chevron-up')}</button><button class="icon-btn" data-dn="${i}" aria-label="Descer">${icon('chevron-down')}</button><button class="icon-btn" data-rm="${i}" aria-label="Remover">${icon('trash')}</button></div>
      ${q.type === 'choice' ? `<input class="input" data-o style="margin-top:6px" value="${esc((q.options || []).join('; '))}" placeholder="Opções separadas por ponto e vírgula (ex.: Não; Sim; Às vezes)">` : ''}
      <div class="row" style="gap:14px;margin-top:6px"><label class="row" style="gap:6px"><input type="checkbox" data-rq ${q.required ? 'checked' : ''}>Obrigatória</label>${q.type === 'yesno' ? `<label class="row" style="gap:6px"><input type="checkbox" data-dt ${q.detail ? 'checked' : ''}>Pedir detalhe quando "sim"</label>` : ''}</div></div>`).join('');
    $$('[data-ty]', qb).forEach(s => s.onchange = () => { sync(); draw(); });
    $$('[data-rm]', qb).forEach(b => b.onclick = () => { sync(); Q.splice(+b.dataset.rm, 1); draw(); });
    $$('[data-up]', qb).forEach(b => b.onclick = () => { sync(); const i = +b.dataset.up; if (i > 0) [Q[i - 1], Q[i]] = [Q[i], Q[i - 1]]; draw(); });
    $$('[data-dn]', qb).forEach(b => b.onclick = () => { sync(); const i = +b.dataset.dn; if (i < Q.length - 1) [Q[i + 1], Q[i]] = [Q[i], Q[i + 1]]; draw(); });
  };
  draw();
  $('#tAdd', m.el).onclick = () => { sync(); Q.push({ label: '', type: 'text' }); draw(); };
  const ar = $('[data-arch]', m.el); if (ar) ar.onclick = async () => { try { await put('/health/clinical/templates/' + tpl.id, { archive: !tpl.archived_at }); m.close(); done(); } catch (x) { toastError(x); } };
  $('[data-ok]', m.el).onclick = async ev => { const btn = ev.currentTarget;
    sync(); const f = $('#tF', m.el), b = { name: f.name.value, specialty: f.specialty.value, questions: Q }; busy(btn, true);
    try { if (tpl) await put('/health/clinical/templates/' + tpl.id, b); else await post('/health/clinical/templates', b); toast('Modelo salvo'); m.close(); done(); }
    catch (x) { toastError(x); } finally { busy(btn, false); }
  };
}
