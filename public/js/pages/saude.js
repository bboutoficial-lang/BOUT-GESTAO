// BOUT Health: atendimentos a registrar, pacientes, retornos, repasses, indicadores e profissionais (administrativo).
// O prontuário (anamnese, histórico de atendimento e fotos) fica em ./prontuario.js, só para quem tem health.clinical.
import { get, post, put, download } from '../api.js';
import { $, $$, esc, icon, empty, errorBox, skeleton, drawer, modal, toast, toastError, busy, opts, badge, fmtDateFull, fmtDateTime, localToday, confirmDialog } from '../ui.js';

const brl = c => (c === null || c === undefined ? '—' : (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
function parseMoney(v) {
  let s = String(v ?? '').replace(/[R$\s]/g, '').trim(); if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.'); else if ((s.match(/\./g) || []).length > 1) s = s.replace(/\./g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return NaN; const [i, d = ''] = s.split('.'); return Number(i) * 100 + Number((d + '00').slice(0, 2));
}
const moneyVal = c => (c === null || c === undefined ? '' : (c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 }));
const pctVal = bp => (bp / 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 });
const parsePct = v => { const s = String(v ?? '').trim().replace(',', '.'); if (!s) return 0; const n = Number(s); return Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n * 100) : NaN; };
const pct = v => (v === null || v === undefined ? '—' : `${v.toLocaleString('pt-BR')}%`);
const wa = (phone, text) => { const d = String(phone || '').replace(/\D/g, ''); if (d.length < 10) return null; return `https://wa.me/${d.length <= 11 ? '55' + d : d}?text=${encodeURIComponent(text)}`; };
const RT = { pending: 'warning', scheduled: 'accent', done: 'success', canceled: 'neutral' };
const ACTION = { create: 'Cadastro', update: 'Alteração', archive: 'Arquivamento', restore: 'Restauração', cancel: 'Cancelamento/estorno', portal_link: 'Link do portal gerado', portal_revoke: 'Link do portal desativado', status_scheduled: 'Retorno agendado', status_done: 'Retorno realizado', status_canceled: 'Retorno cancelado', status_pending: 'Retorno reaberto', pay: 'Repasse pago' };
const ENT = { hlt_patient: 'paciente', hlt_session: 'sessão', hlt_package: 'pacote', hlt_return: 'retorno' };
const changed = () => window.dispatchEvent(new CustomEvent('bout:data'));
const NOTE = '<div class="callout" style="margin-bottom:14px">As observações desta tela são administrativas. Anamnese, histórico de atendimento e fotos ficam no prontuário do paciente (criptografado, só para os profissionais com acesso).</div>';
let SET = null;
async function setup(force) { if (!SET || force) SET = await get('/health/setup'); return SET; }

/* ---------- registrar sessão ---------- */
function registerSession(S, a, done, status) {
  const pk = status === 'attended' ? a.packages : [];
  const m = modal({ title: status === 'attended' ? 'Registrar sessão realizada' : 'Registrar falta', body: `<form id="rF" class="form-grid" novalidate>
      <p class="full"><b>${esc(a.patient)}</b> · ${fmtDateTime(a.starts_at)} · ${esc(a.professional)}</p>
      ${pk.length ? `<label class="field full"><span>Usar pacote</span><select class="select" name="package_id">${opts([['', 'Não (sessão avulsa)'], ...pk.map(k => [k.id, `${k.name} · ${k.remaining} restante(s)`])], pk[0].id)}</select></label>` : ''}
      <label class="field"><span>Valor (R$)</span><input class="input num" name="price" inputmode="decimal" value="${status === 'attended' ? esc(moneyVal(a.price_cents)) : ''}" placeholder="${status === 'attended' ? '' : 'Só se cobrar a falta'}"></label>
      ${S.can.finance && S.can.fin_module ? `<label class="field"><span>Financeiro</span><select class="select" name="charge">${opts([['', 'Não lançar'], ['paid', 'Recebido agora'], ['open', 'Fica a receber']], '')}</select></label>` : ''}
      ${status === 'attended' ? `<label class="field"><span>Retorno em (dias)</span><input class="input num" name="return_days" inputmode="numeric" placeholder="Opcional"></label>` : ''}
      <label class="field full"><span>Observação administrativa</span><input class="input" name="admin_notes" maxlength="500" placeholder="Sem informações clínicas"></label></form>`,
    actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Registrar</button>' });
  const f = $('#rF', m.el), sync = () => { if (f.package_id) { f.price.disabled = !!f.package_id.value; if (f.charge) f.charge.disabled = !!f.package_id.value; } };
  if (f.package_id) { f.package_id.onchange = sync; sync(); }
  $('[data-ok]', m.el).onclick = async ev => {
    const price = parseMoney(f.price.value); if (Number.isNaN(price)) return toast('Valor inválido', { tone: 'error' });
    const pkg = f.package_id ? f.package_id.value : '', ch = f.charge && !f.charge.disabled ? f.charge.value : '';
    busy(ev.currentTarget, true);
    try { await post('/health/sessions', { appointment_id: a.id, status, package_id: pkg || null, price_cents: pkg ? null : price, charge: !!ch, paid: ch === 'paid', return_days: f.return_days ? f.return_days.value || null : null, admin_notes: f.admin_notes.value }); toast('Registrado'); m.close(); changed(); done(); }
    catch (x) { toastError(x); } finally { busy(ev.currentTarget, false); }
  };
}

/* ---------- faltas ÷ sessões previstas: período, unidade e as faltas de origem ---------- */
async function absenceModal(app, from0, to0) {
  let units = []; try { const u = await get('/units'); units = (Array.isArray(u) ? u : []).filter(x => !x.archived_at); } catch (_) { units = []; }
  const m = modal({ title: 'Faltas ÷ sessões previstas', size: 'lg', body: `<div class="toolbar"><input class="input" type="date" id="a1" value="${from0}" style="width:auto"><span class="hint">até</span><input class="input" type="date" id="a2" value="${to0}" style="width:auto">
      ${units.length > 1 ? `<select class="select" id="au" style="width:auto">${opts([['', 'Todas as unidades'], ...units.map(u => [u.id, u.name])], '')}</select>` : ''}</div><div id="aB">${skeleton(3)}</div>`,
    actions: '<button class="btn primary" data-close>Fechar</button>' });
  const load = async () => {
    const u = $('#au', m.el), q = `from=${$('#a1', m.el).value}&to=${$('#a2', m.el).value}${u && u.value ? '&unit=' + u.value : ''}`;
    try { const r = await get('/health/absence?' + q);
      $('#aB', m.el).innerHTML = `<p style="margin-bottom:8px"><b class="num" style="font-size:20px">${r.expected ? pct(r.pct) : '<span class="nb">sem base no período</span>'}</b> <span class="hint">· ${r.missed} falta(s) de ${r.expected} sessão(ões) prevista(s) entre ${fmtDateFull(r.from)} e ${fmtDateFull(r.to)}</span></p>
        ${r.rows.length ? `<div class="list">${r.rows.map(x => `<div><span class="t1"><a href="javascript:void 0" data-p="${x.patient_id}"><b>${esc(x.patient)}</b></a> · ${x.origin === 'agenda' ? fmtDateTime(x.starts_at) : fmtDateFull(x.date)}<br><span class="hint">${esc(x.professional)} · ${x.origin === 'agenda' ? 'agenda' : 'sessão avulsa'}</span></span>${badge('Faltou', 'destructive')}</div>`).join('')}</div>` : '<p class="hint">Nenhuma falta no período.</p>'}`;
      $$('[data-p]', m.el).forEach(a => a.onclick = () => { m.close(); openPatient(app, a.dataset.p); });
    } catch (x) { $('#aB', m.el).innerHTML = errorBox(x, false); }
  };
  ['#a1', '#a2', '#au'].forEach(s => { const e = $(s, m.el); if (e) e.onchange = load; }); load();
}

/* ---------- paciente ---------- */
export async function openPatient(app, id, onSaved) {
  const S = await setup(true); let p;
  try { p = await get('/health/patients/' + id); } catch (x) { return toastError(x); }
  const M = S.can.manage, dis = M ? '' : 'disabled';
  const d = drawer({ title: p.name, body: `<div class="stack">
    <form id="hF" class="form-grid" novalidate>
      <label class="field"><span>Nascimento</span><input class="input" type="date" name="birth_date" value="${esc(p.birth_date)}" ${dis}></label>
      <label class="field"><span>Convênio</span><input class="input" name="insurance" maxlength="80" value="${esc(p.insurance)}" placeholder="Particular ou nome do convênio" ${dis}></label>
      <label class="field"><span>Carteirinha</span><input class="input" name="insurance_number" maxlength="40" value="${esc(p.insurance_number)}" ${dis}></label>
      <label class="field"><span>Contato de emergência</span><input class="input" name="emergency_name" maxlength="120" value="${esc(p.emergency_name)}" ${dis}></label>
      <label class="field"><span>Telefone de emergência</span><input class="input" name="emergency_phone" maxlength="30" value="${esc(p.emergency_phone)}" ${dis}></label>
      <label class="field"><span>Valor por sessão (R$)</span><input class="input num" name="session_price" inputmode="decimal" value="${esc(moneyVal(p.session_price_cents))}" placeholder="Usado quando o agendamento não tem valor" ${dis}></label>
      <label class="field"><span>Responsável financeiro</span><input class="input" name="payer_name" maxlength="120" value="${esc(p.payer_name)}" placeholder="Quem paga e recebe o recibo" ${dis}></label>
      <label class="field"><span>CPF/CNPJ do responsável</span><input class="input" name="payer_document" maxlength="20" inputmode="numeric" value="${esc(p.payer_document)}" ${dis}></label>
      <label class="field"><span>Telefone do responsável</span><input class="input" name="payer_phone" maxlength="30" value="${esc(p.payer_phone)}" ${dis}></label>
      <label class="field"><span>E-mail do responsável</span><input class="input" type="email" name="payer_email" maxlength="160" value="${esc(p.payer_email)}" ${dis}></label>
      <label class="field full"><span>Observações administrativas</span><textarea class="textarea" name="admin_notes" maxlength="1000" placeholder="Sem informações clínicas" ${dis}>${esc(p.admin_notes)}</textarea></label>
    </form>
    ${S.can.clinical || M ? `<section class="card"><div class="card-h"><h3>Prontuário</h3></div>
      <p class="hint">Anamnese, histórico de atendimento e fotos. Conteúdo criptografado e visível só para os profissionais com acesso.</p>
      <div class="row" style="gap:6px;margin-top:8px;flex-wrap:wrap">${p.consent_active ? badge('Consentimento registrado', 'success') : badge('Sem consentimento', 'warning')}
        ${S.can.clinical ? `<button class="btn primary sm" id="pCh">${icon('lock')}Abrir prontuário</button>` : ''}<button class="btn secondary sm" id="pAl">${icon('link')}Enviar anamnese</button>
        ${M && !p.consent_active && !S.can.clinical ? '<button class="btn secondary sm" id="pCs">Registrar consentimento</button>' : ''}</div></section>` : ''}
    <section class="card"><div class="card-h"><h3>Portal do paciente</h3></div>
      <p class="hint">Link individual com próximos agendamentos, sessões restantes, retornos e pagamentos em aberto (sem dados clínicos). Gerar de novo desativa o link anterior.</p>
      <div class="row" style="gap:6px;margin-top:8px">${p.portal_active ? badge('Link ativo', 'success') : badge('Sem link', 'neutral')}${M ? `<button class="btn secondary sm" id="pLk">${p.portal_active ? 'Gerar novo link' : 'Gerar link'}</button>${p.portal_active ? '<button class="btn secondary sm" id="pRv">Desativar</button>' : ''}` : ''}</div><div id="pOut"></div></section>
    ${p.upcoming.length ? `<section class="card"><div class="card-h"><h3>Próximos agendamentos</h3></div><div class="list">${p.upcoming.map(a => `<div><span class="t1">${fmtDateTime(a.starts_at)} · ${esc(a.service || 'Atendimento')}</span><span class="hint">${esc(a.professional)}</span></div>`).join('')}</div></section>` : ''}
    <section class="card"><div class="card-h"><h3>Pacotes</h3>${S.can.finance ? `<button class="btn secondary sm" id="pPk">${icon('plus')}Vender pacote</button>` : ''}</div>
      <div class="list">${p.packages.map(k => `<div><span class="t1">${esc(k.name)}${k.professional ? ` <span class="hint">· ${esc(k.professional)}</span>` : ''}<br><span class="hint">${k.used_sessions} usada(s) de ${k.total_sessions}${k.valid_until ? ' · válido até ' + fmtDateFull(k.valid_until) : ''}${k.reeval_due ? ' · reavaliação ' + fmtDateFull(k.reeval_due) : ''}</span></span>${k.reeval_late ? badge('Reavaliação vencida', 'destructive') : ''}${badge(k.status === 'active' ? (k.expired ? 'Vencido' : `${k.remaining} restante(s)`) : k.status === 'finished' ? 'Concluído' : 'Cancelado', k.status === 'active' ? (k.expired ? 'destructive' : 'success') : 'neutral')}${S.can.finance ? `<span class="num hint">${brl(k.price_cents)}</span>` : ''}${k.status === 'active' && S.can.finance ? `<button class="icon-btn" data-kc="${k.id}" aria-label="Cancelar pacote">${icon('trash')}</button>` : ''}</div>`).join('') || '<p class="hint">Nenhum pacote.</p>'}</div></section>
    <section class="card"><div class="card-h"><h3>Retornos</h3>${M ? `<button class="btn secondary sm" id="pRt">${icon('plus')}Marcar retorno</button>` : ''}</div>
      <div class="list">${p.returns.map(x => `<div><span class="t1">${fmtDateFull(x.due_date)}${x.reason ? ` · ${esc(x.reason)}` : ''}${x.professional ? ` <span class="hint">· ${esc(x.professional)}</span>` : ''}</span>${badge(x.late ? 'Atrasado' : x.status_label, x.late ? 'destructive' : RT[x.status])}</div>`).join('') || '<p class="hint">Nenhum retorno.</p>'}</div></section>
    <section class="card"><div class="card-h"><h3>Sessões</h3></div>
      <div class="list">${p.sessions.map(s => `<div><span class="t1">${fmtDateFull(s.date)} · ${esc(s.professional)}${s.admin_notes ? `<br><span class="hint">${esc(s.admin_notes)}</span>` : ''}</span>${s.canceled_at ? badge('Estornada', 'neutral') : badge(s.status === 'attended' ? (s.package_id ? 'Pacote' : 'Realizada') : 'Falta', s.status === 'attended' ? 'success' : 'destructive')}${S.can.finance ? `<span class="num hint">${brl(s.price_cents)}</span>${!s.canceled_at && !s.package_id && !s.fin_entry_id && S.can.fin_module ? `<button class="btn secondary sm" data-fe="${s.id}">Lançar honorários</button>` : ''}${!s.canceled_at ? `<button class="icon-btn" data-sc="${s.id}" aria-label="Estornar">${icon('rotate-ccw')}</button>` : ''}` : ''}</div>`).join('') || '<p class="hint">Nenhuma sessão registrada.</p>'}</div></section>
    ${p.receivables ? `<section class="card"><div class="card-h"><h3>Pagamentos</h3></div><div class="list">${p.receivables.map(r => `<div><span class="t1">${esc(r.description)}<br><span class="hint">vence ${fmtDateFull(r.due_date)}</span></span>${badge(r.paid_date ? 'Pago' : r.due_date < S.today ? 'Atrasado' : 'Em aberto', r.paid_date ? 'success' : r.due_date < S.today ? 'destructive' : 'warning')}<b class="num">${brl(r.amount_cents)}</b>${r.paid_date && /^(Sessão|Falta|Pacote) /.test(r.description) ? `<button class="btn secondary sm" data-rc="${r.id}">${icon('download')}Recibo</button>` : ''}</div>`).join('') || '<p class="hint">Nenhum lançamento.</p>'}</div></section>` : ''}
    <section class="card"><div class="card-h"><h3>Histórico administrativo</h3></div><div class="list">${p.history.map(h => `<div><span class="t1">${esc(ACTION[h.action] || h.action)} · ${esc(ENT[h.entity] || '')}</span><span class="hint">${esc(h.author || '')} · ${fmtDateTime(h.created_at)}</span></div>`).join('') || '<p class="hint">Sem registros.</p>'}</div></section></div>`,
    footer: M ? `<button class="btn secondary" id="pArc">${icon('archive')}Arquivar</button><span class="grow"></span><button class="btn secondary" data-close>Fechar</button><button class="btn primary" id="pSave">Salvar</button>` : '<button class="btn secondary" data-close>Fechar</button>' });
  const reopen = () => { d.close(); changed(); openPatient(app, id, onSaved); };
  const ch = $('#pCh', d.el); if (ch) ch.onclick = async () => (await import('./prontuario.js')).openChart(app, id, () => changed());
  const al = $('#pAl', d.el); if (al) al.onclick = async () => (await import('./prontuario.js')).openAnamnesisLink(id);
  const cs = $('#pCs', d.el); if (cs) cs.onclick = async () => (await import('./prontuario.js')).openConsent(id, p.name, p.consent_terms, reopen);
  const f = $('#hF', d.el), sv = $('#pSave', d.el);
  if (sv) sv.onclick = async ev => { const sp = parseMoney(f.session_price.value); if (Number.isNaN(sp)) return toast('Valor por sessão inválido', { tone: 'error' });
    busy(ev.currentTarget, true); try { await put('/health/patients/' + id, { birth_date: f.birth_date.value || null, insurance: f.insurance.value, insurance_number: f.insurance_number.value, emergency_name: f.emergency_name.value, emergency_phone: f.emergency_phone.value, admin_notes: f.admin_notes.value,
      session_price_cents: sp, payer_name: f.payer_name.value, payer_document: f.payer_document.value, payer_phone: f.payer_phone.value, payer_email: f.payer_email.value }); toast('Paciente salvo'); d.close(); changed(); onSaved && onSaved(); } catch (x) { toastError(x); } finally { busy(ev.currentTarget, false); } };
  const ar = $('#pArc', d.el); if (ar) ar.onclick = async () => { if (!await confirmDialog({ title: 'Arquivar paciente', message: 'Sai da lista e o link do portal é desativado. O histórico fica guardado.', confirm: 'Arquivar' })) return; try { await put('/health/patients/' + id, { archive: true }); d.close(); changed(); onSaved && onSaved(); } catch (x) { toastError(x); } };
  const lk = $('#pLk', d.el);
  if (lk) lk.onclick = async () => {
    try {
      const r = await post(`/health/patients/${id}/portal`), w = wa(r.phone, `Olá, ${p.name.split(' ')[0]}! Este é o seu portal com seus agendamentos e pacotes: ${r.link}`);
      $('#pOut', d.el).innerHTML = `<div class="callout" style="margin-top:8px;word-break:break-all">${esc(r.link)}</div><div class="row" style="gap:6px;margin-top:6px"><button class="btn secondary sm" id="pCp">Copiar</button>${w ? `<a class="btn primary sm" target="_blank" rel="noopener" href="${w}">Enviar no WhatsApp</a>` : ''}</div><p class="hint">Guarde ou envie agora: o link não é exibido de novo.</p>`;
      $('#pCp', d.el).onclick = async () => { try { await navigator.clipboard.writeText(r.link); toast('Link copiado'); } catch (_) { toast('Copie o link manualmente'); } };
    } catch (x) { toastError(x); }
  };
  const rv = $('#pRv', d.el); if (rv) rv.onclick = async () => { try { await post(`/health/patients/${id}/portal`, { revoke: true }); toast('Link desativado'); reopen(); } catch (x) { toastError(x); } };
  const pk = $('#pPk', d.el);
  if (pk) pk.onclick = () => {
    const m = modal({ title: 'Vender pacote', body: `<form id="kF" class="form-grid" novalidate>
      <label class="field full"><span>Pacote *</span><input class="input" name="name" maxlength="120" placeholder="Ex.: 10 sessões de fisioterapia"></label>
      <label class="field"><span>Sessões *</span><input class="input num" name="total" inputmode="numeric" value="10"></label>
      <label class="field"><span>Valor (R$)</span><input class="input num" name="price" inputmode="decimal"></label>
      <label class="field"><span>Profissional</span><select class="select" name="professional_id">${opts([['', 'Qualquer'], ...S.professionals.filter(x => !x.archived_at).map(x => [x.id, x.name])], '')}</select></label>
      <label class="field"><span>Validade</span><input class="input" type="date" name="valid_until"></label>
      ${S.can.fin_module ? `<label class="field full"><span>Financeiro</span><select class="select" name="charge">${opts([['paid', 'Recebido agora'], ['open', 'Fica a receber'], ['', 'Não lançar']], 'paid')}</select></label>
      <label class="field"><span>Parcelas</span><select class="select" name="installments">${opts(Array.from({ length: 12 }, (_, i) => [String(i + 1), i ? `${i + 1}x` : 'À vista']), '1')}</select></label>
      <label class="field"><span>1º vencimento</span><input class="input" type="date" name="due_date" value="${localToday()}"></label>
      <p class="hint full" id="kIn"></p>` : ''}</form>`,
      actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Salvar</button>' });
    const kf = $('#kF', m.el), kIn = $('#kIn', m.el);
    const inst = () => { if (!kIn) return; const n = Number(kf.installments.value), pr = parseMoney(kf.price.value), on = !!kf.charge.value; kf.installments.disabled = kf.due_date.disabled = !on;
      kIn.textContent = on && n > 1 && pr > 0 ? `${n} lançamentos mensais de ${brl(Math.floor(pr / n))}${pr % n ? ` (a 1ª com ${brl(Math.floor(pr / n) + pr % n)})` : ''}. ${kf.charge.value === 'paid' ? 'Só a 1ª entra como recebida; as outras ficam a receber e são confirmadas no financeiro.' : 'Todas ficam a receber e são confirmadas no financeiro.'}` : ''; };
    if (kIn) ['input', 'change'].forEach(e => kf.addEventListener(e, inst));
    $('[data-ok]', m.el).onclick = async ev => {
      const k = kf, price = parseMoney(k.price.value); if (Number.isNaN(price)) return toast('Valor inválido', { tone: 'error' });
      const ch = k.charge ? k.charge.value : '';
      busy(ev.currentTarget, true);
      try { await post(`/health/patients/${id}/packages`, { name: k.name.value, total_sessions: k.total.value, price_cents: price || 0, professional_id: k.professional_id.value || null, valid_until: k.valid_until.value || null, charge: !!ch, paid: ch === 'paid', installments: k.installments ? Number(k.installments.value) : 1, due_date: k.due_date ? k.due_date.value || null : null }); toast('Pacote registrado'); m.close(); reopen(); }
      catch (x) { toastError(x); } finally { busy(ev.currentTarget, false); }
    };
  };
  $$('[data-kc]', d.el).forEach(b => b.onclick = async () => { if (!await confirmDialog({ title: 'Cancelar pacote', message: 'As sessões restantes deixam de poder ser usadas. Se houver devolução de valor, faça no financeiro.', confirm: 'Cancelar pacote', tone: 'destructive' })) return; try { await post(`/health/packages/${b.dataset.kc}/cancel`); reopen(); } catch (x) { toastError(x); } });
  $$('[data-sc]', d.el).forEach(b => b.onclick = () => {
    const m = modal({ title: 'Estornar sessão', body: '<p class="hint">Se for de pacote, a sessão volta para o paciente. Sessões cobradas precisam ser estornadas antes no financeiro; repasses pagos não podem ser desfeitos aqui.</p><label class="field"><span>Motivo *</span><input class="input" id="rsn" maxlength="300"></label>', actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn primary" data-ok>Estornar</button>' });
    $('[data-ok]', m.el).onclick = async () => { try { await post(`/health/sessions/${b.dataset.sc}/cancel`, { reason: $('#rsn', m.el).value }); m.close(); reopen(); } catch (x) { toastError(x); } };
  });
  $$('[data-rc]', d.el).forEach(b => b.onclick = async () => { busy(b, true); try { await download(`/health/fees/${b.dataset.rc}/receipt`, 'recibo.pdf'); } catch (x) { toastError(x); } finally { busy(b, false); } });
  $$('[data-fe]', d.el).forEach(b => b.onclick = () => {
    const s = p.sessions.find(x => x.id === b.dataset.fe);
    const m = modal({ title: 'Lançar honorários', body: `<form id="feF" class="form-grid" novalidate><p class="hint full">${s.status === 'attended' ? 'Sessão' : 'Falta'} de ${fmtDateFull(s.date)} · ${esc(s.professional)}${p.payer_name ? ` · responsável: ${esc(p.payer_name)}` : ''}</p>
        <label class="field"><span>Valor (R$) *</span><input class="input num" name="price" inputmode="decimal" value="${esc(moneyVal(s.price_cents || p.session_price_cents))}"></label>
        <label class="field"><span>Situação</span><select class="select" name="paid">${opts([['', 'Fica a receber'], ['1', 'Recebido agora']], '')}</select></label>
        <label class="field"><span>Vencimento</span><input class="input" type="date" name="due" value="${s.date}"></label></form>`,
      actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Lançar</button>' });
    $('[data-ok]', m.el).onclick = async ev => { const k = $('#feF', m.el), pr = parseMoney(k.price.value); if (!pr || Number.isNaN(pr)) return toast('Informe o valor', { tone: 'error' });
      const btn = ev.currentTarget; busy(btn, true);
      try { await post(`/health/sessions/${s.id}/charge`, { price_cents: pr, paid: !!k.paid.value, due_date: k.due.value || null }); toast('Honorários lançados'); m.close(); reopen(); } catch (x) { toastError(x); } finally { busy(btn, false); } };
  });
  const rt = $('#pRt', d.el);
  if (rt) rt.onclick = () => {
    const m = modal({ title: 'Marcar retorno', body: `<form id="tF" class="form-grid" novalidate><label class="field"><span>Data *</span><input class="input" type="date" name="due_date" min="${localToday()}"></label>
      <label class="field"><span>Profissional</span><select class="select" name="professional_id">${opts([['', '—'], ...S.professionals.filter(x => !x.archived_at).map(x => [x.id, x.name])], '')}</select></label>
      <label class="field full"><span>Motivo administrativo</span><input class="input" name="reason" maxlength="200" placeholder="Ex.: retorno de 30 dias"></label></form>`, actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Salvar</button>' });
    $('[data-ok]', m.el).onclick = async () => { const t = $('#tF', m.el); try { await post(`/health/patients/${id}/returns`, { due_date: t.due_date.value || null, professional_id: t.professional_id.value || null, reason: t.reason.value }); m.close(); reopen(); } catch (x) { toastError(x); } };
  };
}

/* ---------- página ---------- */
export default async function render({ root, query, app, route }) {
  let S; try { S = await setup(true); } catch (e) { root.innerHTML = errorBox(e, false); return; }
  const dental = S.profile === 'odontologia', medical = S.profile === 'clinica', nutri = S.profile === 'nutricao';
  const TABS = [['hoje', 'Hoje', 'sun'], ...(dental ? [...(S.can.clinical ? [['odonto', 'Odontograma', 'grid']] : []), ['planos', 'Planos de tratamento', 'file-text']] : []),
    ...(medical ? [...(S.can.manage ? [['recepcao', 'Recepção', 'users']] : []), ...(S.can.clinical ? [['atendimentos', 'Atendimentos', 'activity']] : [])] : []),
    ...(nutri && S.can.clinical ? [['avaliacoes', 'Avaliações', 'activity'], ['planos-alim', 'Planos alimentares', 'file-text']] : []), ['registrar', nutri ? 'Consultas' : 'A registrar', 'check-square'], ['pacientes', 'Pacientes', 'users'], ['retornos', 'Retornos', 'rotate-ccw'], ...(S.can.finance && S.can.fin_module ? [['honorarios', 'Honorários', 'dollar-sign']] : []), ...(S.can.finance ? [['repasses', 'Repasses', 'dollar-sign'], ['indicadores', 'Indicadores', 'bar-chart']] : []), ['profissionais', 'Profissionais', 'id-card'], ...(S.can.clinical ? [['anamnese', 'Anamnese', 'file-text']] : [])];
  const st = { tab: TABS.some(t => t[0] === query.get('aba')) ? query.get('aba') : 'hoje', q: '', rst: 'pending', from: localToday().slice(0, 8) + '01', to: localToday() };
  root.innerHTML = `<div class="ph"><div><h2>${esc(app.label(route))}</h2><p>Clínica: sessões, prontuário, pacotes, retornos, repasses e indicadores.</p></div>
    <div class="actions">${S.can.manage ? `<button class="btn primary" id="nPt">${icon('plus')}Novo paciente</button>` : ''}</div></div>
    <div class="seg fin-tabs" style="margin-bottom:18px">${TABS.map(([k, t, ic]) => `<button data-tab="${k}">${icon(ic)}${t}</button>`).join('')}</div><div id="hlB">${skeleton(6)}</div>`;
  const box = $('#hlB', root);
  async function show() {
    $$('[data-tab]', root).forEach(b => b.classList.toggle('on', b.dataset.tab === st.tab));
    history.replaceState(null, '', `#/${route.path}?aba=${st.tab}`);
    try { S = await setup(true); await ({ hoje, odonto, planos, recepcao, atendimentos, avaliacoes, 'planos-alim': planosAlim, honorarios, registrar, pacientes, retornos, repasses, indicadores, profissionais, anamnese })[st.tab](); } catch (e) { box.innerHTML = errorBox(e); const r = $('[data-retry]', box); if (r) r.onclick = show; }
  }
  // Dentista: odontograma, planos de tratamento e o Painel Hoje do consultório ficam em ./odonto.js
  const dctx = () => ({ app, S, st, openPatient, go: tab => { st.tab = tab; show(); } });
  async function odonto() { await (await import('./odonto.js')).renderOdonto(box, dctx()); }
  async function planos() { await (await import('./odonto.js')).renderPlans(box, dctx()); }
  // Médico de consultório: recepção (check-in, fila, importação de agenda) e atendimentos ficam em ./medico.js
  async function recepcao() { await (await import('./medico.js')).renderRecepcao(box, dctx()); }
  async function atendimentos() { await (await import('./medico.js')).renderAtendimentos(box, dctx()); }
  // Nutricionista: avaliações e planos alimentares ficam em ./nutri.js
  async function avaliacoes() { await (await import('./nutri.js')).renderNutri(box, dctx(), 'eval'); }
  async function planosAlim() { await (await import('./nutri.js')).renderNutri(box, dctx(), 'plan'); }
  async function hoje() {
    if (dental) return (await import('./odonto.js')).dentalToday(box, dctx());
    if (nutri) return (await import('./nutri.js')).nutritionToday(box, dctx());
    if (medical) return (await import('./medico.js')).medicalToday(box, dctx());
    const r = await get('/health/today'), I = r.indicator, A = r.absence, hm = s => s.slice(11, 16), go = (tab, f) => { if (f) f(); st.tab = tab; show(); };
    const psych = r.profile === 'psicologia', physio = r.profile === 'fisioterapia';
    const chart = async pid => (await import('./prontuario.js')).openChart(app, pid, () => { changed(); hoje(); });
    // colunas que se encaixam (sem buracos quando um quadro é mais alto que o outro)
    const card = (title, body, more = '') => `<section class="card" style="break-inside:avoid;margin-bottom:16px"><div class="card-h"><h3>${title}</h3>${more}</div>${body}</section>`;
    const kpi = (l, v, h, attr = '') => `<div class="card kpi${attr ? ' click' : ''}" ${attr}><div class="l">${l}</div><div class="v num" style="font-size:22px">${v}</div><div class="hint">${h}</div></div>`;
    const PRES = { attended: ['Realizada', 'success'], no_show: ['Faltou', 'destructive'] }, ST = { scheduled: ['Agendada', 'neutral'], confirmed: ['Confirmada', 'success'], done: ['Realizada', 'success'], no_show: ['Faltou', 'destructive'] };
    const kpis = [
      ...(!psych ? [kpi(esc(I.label), I.active ? pct(I.pct) : '<span class="nb">sem base no período</span>', I.active ? `${I.late} de ${I.active} plano(s) ativo(s)` : 'Nenhum plano de sessões ativo')] : []),
      ...(!physio ? [kpi('Faltas ÷ sessões previstas', A.expected ? pct(A.pct) : '<span class="nb">sem base no período</span>', `${A.missed} falta(s) de ${A.expected} prevista(s) · ${fmtDateFull(A.from)} a ${fmtDateFull(A.to)}`, 'data-abs tabindex="0" role="button"')] : []),
      kpi('Sessões de hoje', r.sessions.length, `${r.next.length} ainda a acontecer · ${r.scope === 'mine' ? 'seus pacientes' : 'todos os profissionais'}`),
      r.pending_records ? kpi('Evoluções pendentes', r.pending_records.length, 'Sessões realizadas sem registro (30 dias)') : r.fees ? kpi('Honorários pendentes', r.fees.length, brl(r.fees.reduce((a, f) => a + f.amount_cents, 0)) + ' vencidos ou vencendo hoje') : kpi('Retornos', r.returns.length, 'Pendentes nos próximos 7 dias')];
    box.innerHTML = `<div class="grid${kpis.length === 4 ? ' g4' : ''}" style="margin-bottom:16px${kpis.length === 4 ? '' : ';grid-template-columns:repeat(auto-fit,minmax(min(100%,200px),1fr))'}">${kpis.join('')}</div>
      <div style="columns:2 320px;column-gap:16px">
      ${card('Sessões de hoje', r.sessions.length ? `<div class="list">${r.sessions.map(a => { const [t, tone] = PRES[a.presence] || ST[a.status] || ['Agendada', 'neutral'];
          return `<div><span class="t1"><b>${hm(a.starts_at)}</b> · ${a.patient_id ? `<a href="javascript:void 0" data-p="${a.patient_id}">${esc(a.patient || '—')}</a>` : esc(a.patient || '—')}<br><span class="hint">${esc(a.service || 'Atendimento')} · ${esc(a.professional)}</span></span>${badge(t, tone)}</div>`; }).join('')}</div>` : '<p class="hint">Nenhuma sessão hoje.</p>',
        S.can.manage ? `<button class="btn secondary sm" data-go="registrar">${icon('check-square')}Registrar presença</button>` : '')}
      ${r.pending_records ? card('Evolução pendente', r.pending_records.length ? `<div class="list">${r.pending_records.map(x => `<div><span class="t1"><b>${esc(x.patient)}</b> · ${fmtDateFull(x.date)}<br><span class="hint">${esc(x.professional)}</span></span><button class="btn primary sm" data-ev="${x.patient_id}">${icon('lock')}Registrar</button></div>`).join('')}</div>` : '<p class="hint">Todas as sessões realizadas têm evolução.</p>') : ''}
      ${card('Retornos', r.returns.length ? `<div class="list">${r.returns.map(x => `<div><span class="t1"><a href="javascript:void 0" data-p="${x.patient_id}"><b>${esc(x.patient)}</b></a> · ${fmtDateFull(x.due_date)}${x.reason ? `<br><span class="hint">${esc(x.reason)}</span>` : ''}</span>${badge(x.late ? 'Atrasado' : 'Pendente', x.late ? 'destructive' : 'warning')}</div>`).join('')}</div>` : '<p class="hint">Nenhum retorno pendente nos próximos 7 dias.</p>',
        `<button class="btn secondary sm" data-go="retornos">Ver retornos</button>`)}
      ${r.fees ? card('Honorários pendentes', r.fees.length ? `<div class="list">${r.fees.map(f => `<div><span class="t1"><a href="javascript:void 0" data-p="${f.patient_id}"><b>${esc(f.patient)}</b></a><br><span class="hint">${esc(f.description)} · vence ${fmtDateFull(f.due_date)}</span></span>${badge(f.late ? 'Atrasado' : 'Vence hoje', f.late ? 'destructive' : 'warning')}<b class="num">${brl(f.amount_cents)}</b></div>`).join('')}</div>` : '<p class="hint">Nenhum honorário vencido.</p>',
        `<button class="btn secondary sm" data-go="honorarios">Ver honorários</button>`) : ''}
      ${!psych || r.reeval_late.length ? card('Reavaliações vencidas', r.reeval_late.length ? `<div class="list">${r.reeval_late.map(k => `<div><span class="t1"><a href="javascript:void 0" data-p="${k.patient_id}"><b>${esc(k.patient)}</b></a> · ${esc(k.name)}<br><span class="hint">reavaliar em ${fmtDateFull(k.reeval_due)} · ${k.remaining} sessão(ões) restante(s)</span></span>${badge('Vencida', 'destructive')}${S.can.clinical ? `<button class="btn secondary sm" data-ev="${k.patient_id}">${icon('lock')}Prontuário</button>` : ''}</div>`).join('')}</div>` : '<p class="hint">Nenhuma reavaliação atrasada.</p>') : ''}</div>
      <p class="hint">${!psych ? 'Reavaliação vencida = planos de sessões ativos com a data de reavaliação vencida ÷ planos ativos (marcada no prontuário; renova ao registrar avaliação ou reavaliação). ' : ''}${!physio ? 'Faltas ÷ sessões previstas = agendamentos de pacientes marcados como falta ÷ agendamentos do mês até hoje (mais sessões avulsas). Toque no indicador para ver as faltas.' : ''}</p>`;
    $$('[data-p]', box).forEach(a => a.onclick = () => openPatient(app, a.dataset.p, hoje));
    $$('[data-ev]', box).forEach(b => b.onclick = () => chart(b.dataset.ev));
    $$('[data-go]', box).forEach(b => b.onclick = () => go(b.dataset.go, b.dataset.go === 'retornos' ? () => { st.rst = 'pending'; } : null));
    const ab = $('[data-abs]', box); if (ab) { const open = () => absenceModal(app, st.from, st.to); ab.onclick = open; ab.onkeydown = e => { if (e.key === 'Enter') open(); }; }
  }
  async function honorarios() {
    const f = st.fees || (st.fees = { from: localToday().slice(0, 8) + '01', to: localToday(), status: 'all' }), qs = `from=${f.from}&to=${f.to}&status=${f.status}`;
    const r = await get('/health/fees?' + qs);
    box.innerHTML = `<div class="toolbar"><input class="input" type="date" id="h1" value="${f.from}" style="width:auto"><span class="hint">até</span><input class="input" type="date" id="h2" value="${f.to}" style="width:auto">
        <select class="select" id="hs" style="width:auto">${opts([['all', 'Todos'], ['open', 'Em aberto'], ['paid', 'Pagos']], f.status)}</select><span class="grow"></span><button class="btn secondary" id="hx">${icon('download')}Relatório (CSV)</button></div>
      <div class="grid" style="margin-bottom:16px;grid-template-columns:repeat(auto-fit,minmax(min(100%,200px),1fr))"><div class="card kpi"><div class="l">Total no período</div><div class="v num" style="font-size:22px">${brl(r.total_cents)}</div><div class="hint">${r.rows.length} lançamento(s)</div></div>
        <div class="card kpi"><div class="l">Em aberto</div><div class="v num" style="font-size:22px">${brl(r.open_cents)}</div><div class="hint">${r.rows.filter(x => !x.paid_date).length} a receber</div></div></div>
      ${r.rows.length ? `<div class="list card">${r.rows.map(x => `<div><span class="t1"><a href="javascript:void 0" data-p="${x.patient_id}"><b>${esc(x.patient)}</b></a>${x.payer_name ? ` <span class="hint">· paga: ${esc(x.payer_name)}</span>` : ''}<br><span class="hint">${esc(x.description)} · vence ${fmtDateFull(x.due_date)}${x.paid_date ? ' · pago ' + fmtDateFull(x.paid_date) : ''}</span></span>
          ${badge(x.paid_date ? 'Pago' : x.late ? 'Atrasado' : 'Em aberto', x.paid_date ? 'success' : x.late ? 'destructive' : 'warning')}<b class="num">${brl(x.amount_cents)}</b>
          ${x.paid_date ? `<button class="btn secondary sm" data-rc="${x.id}">${icon('download')}Recibo</button>` : `<button class="btn primary sm" data-py="${x.id}">Confirmar recebimento</button>`}</div>`).join('')}</div>`
        : empty('dollar-sign', 'Nenhum honorário no período', 'Lance os honorários ao registrar a sessão ou na ficha do paciente (Sessões › Lançar honorários).')}
      <p class="hint" style="margin-top:8px">O relatório traz vencimento, pagamento, paciente, responsável financeiro e valor, sem conteúdo clínico. O recibo é emitido só depois do pagamento confirmado, em nome do responsável financeiro.</p>`;
    const ch = () => { f.from = $('#h1', box).value || f.from; f.to = $('#h2', box).value || f.to; f.status = $('#hs', box).value; honorarios(); };
    ['#h1', '#h2', '#hs'].forEach(s => { $(s, box).onchange = ch; });
    $('#hx', box).onclick = async ev => { const b = ev.currentTarget; busy(b, true); try { await download('/health/fees/export?' + qs, 'honorarios.csv'); } catch (x) { toastError(x); } finally { busy(b, false); } };
    $$('[data-rc]', box).forEach(b => b.onclick = async () => { busy(b, true); try { await download(`/health/fees/${b.dataset.rc}/receipt`, 'recibo.pdf'); } catch (x) { toastError(x); } finally { busy(b, false); } });
    $$('[data-py]', box).forEach(b => b.onclick = async () => { const x = r.rows.find(y => y.id === b.dataset.py);
      if (!await confirmDialog({ title: 'Confirmar recebimento', message: `Confirmar ${brl(x.amount_cents)} de ${x.payer_name || x.patient} recebido hoje?`, confirm: 'Confirmar' })) return;
      try { await post(`/finance/entries/${x.id}/pay`, {}); toast('Recebimento confirmado'); honorarios(); } catch (e) { toastError(e); } });
    $$('[data-p]', box).forEach(a => a.onclick = () => openPatient(app, a.dataset.p, honorarios));
  }
  async function registrar() {
    const r = await get('/health/pending'), now = new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 16);
    box.innerHTML = `${NOTE}<p class="hint" style="margin-bottom:10px">Agendamentos dos últimos 14 dias que ainda não foram registrados como sessão realizada ou falta.</p>
      ${r.rows.length ? `<div class="list card">${r.rows.map(a => `<div><span class="t1"><b>${esc(a.patient)}</b> · ${fmtDateTime(a.starts_at)}<br><span class="hint">${esc(a.service || 'Atendimento')} · ${esc(a.professional)}${a.packages.length ? ` · pacote com ${a.packages[0].remaining} sessão(ões)` : ''}</span></span>
        ${a.starts_at > now ? badge('Ainda não aconteceu', 'neutral') : S.can.manage ? `<button class="btn primary sm" data-at="${a.id}">Realizada</button><button class="btn secondary sm" data-ns="${a.id}">Faltou</button>` : ''}</div>`).join('')}</div>`
        : empty('check-square', 'Tudo registrado', S.can.schedule ? 'Os atendimentos da agenda aparecem aqui para registrar sessão ou falta.' : 'Ative o BOUT Schedule para agendar atendimentos.')}`;
    $$('[data-at]', box).forEach(b => b.onclick = () => registerSession(S, r.rows.find(a => a.id === b.dataset.at), registrar, 'attended'));
    $$('[data-ns]', box).forEach(b => b.onclick = () => registerSession(S, r.rows.find(a => a.id === b.dataset.ns), registrar, 'no_show'));
  }
  async function pacientes() {
    const r = await get('/health/patients?q=' + encodeURIComponent(st.q));
    box.innerHTML = `<div class="toolbar"><input class="input" type="search" id="qq" placeholder="Nome, telefone, CPF ou convênio" value="${esc(st.q)}"></div>
      ${r.rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Paciente</th><th class="hm">Convênio</th><th class="hm">Última sessão</th><th>Sessões em pacote</th><th class="hm">Retorno</th></tr></thead><tbody>${r.rows.map(p => `<tr class="click" data-id="${p.id}" tabindex="0"><td><b style="font-weight:550">${esc(p.name)}</b>${p.phone ? `<div class="hint">${esc(p.phone)}</div>` : ''}</td><td class="hm">${esc(p.insurance || '—')}</td><td class="hm">${p.last_session ? fmtDateFull(p.last_session) : '—'}</td><td class="num">${p.sessions_left || '—'}</td><td class="hm">${p.next_return ? badge(fmtDateFull(p.next_return), p.next_return < S.today ? 'destructive' : 'neutral') : '—'}</td></tr>`).join('')}</tbody></table></div>`
        : empty('users', st.q ? 'Nenhum paciente encontrado' : 'Nenhum paciente ainda', 'Pacientes entram aqui ao registrar a primeira sessão ou pelo botão "Novo paciente".')}`;
    let tm; $('#qq', box).oninput = e => { clearTimeout(tm); tm = setTimeout(() => { st.q = e.target.value.trim(); pacientes().then(() => { const i = $('#qq', box); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }); }, 300); };
    $$('tr[data-id]', box).forEach(tr => { const go = () => openPatient(app, tr.dataset.id, show); tr.onclick = go; tr.onkeydown = e => { if (e.key === 'Enter') go(); }; });
  }
  async function retornos() {
    const r = await get('/health/returns?status=' + st.rst);
    box.innerHTML = `<div class="toolbar"><select class="select" id="rs" style="width:auto">${opts([['pending', 'Pendentes'], ['scheduled', 'Agendados'], ['done', 'Realizados'], ['canceled', 'Cancelados'], ['all', 'Todos']], st.rst)}</select></div>
      ${r.rows.length ? `<div class="list card">${r.rows.map(x => { const w = wa(x.phone, `Olá, ${x.patient.split(' ')[0]}! Está na hora do seu retorno${x.professional ? ' com ' + x.professional : ''}. Vamos agendar?`);
        return `<div><span class="t1"><a href="javascript:void 0" data-p="${x.patient_id}"><b>${esc(x.patient)}</b></a> · ${fmtDateFull(x.due_date)}${x.reason ? ` · ${esc(x.reason)}` : ''}<br><span class="hint">${esc(x.professional || '')}</span></span>${badge(x.late ? 'Atrasado' : x.status_label, x.late ? 'destructive' : RT[x.status])}
          ${S.can.manage && x.status === 'pending' ? `${w ? `<a class="btn secondary sm" target="_blank" rel="noopener" href="${w}">WhatsApp</a>` : ''}<button class="btn secondary sm" data-rs="${x.id}" data-to="scheduled">Agendado</button><button class="btn secondary sm" data-rs="${x.id}" data-to="canceled">Cancelar</button>` : ''}
          ${S.can.manage && x.status === 'scheduled' ? `<button class="btn secondary sm" data-rs="${x.id}" data-to="done">Realizado</button>` : ''}</div>`; }).join('')}</div>`
        : empty('rotate-ccw', 'Nenhum retorno', 'Marque retornos ao registrar a sessão ou na ficha do paciente.')}`;
    $('#rs', box).onchange = e => { st.rst = e.target.value; retornos(); };
    $$('[data-rs]', box).forEach(b => b.onclick = async () => { try { await post(`/health/returns/${b.dataset.rs}/status`, { status: b.dataset.to }); retornos(); } catch (x) { toastError(x); } });
    $$('[data-p]', box).forEach(a => a.onclick = () => openPatient(app, a.dataset.p, retornos));
  }
  async function repasses() {
    const r = await get('/health/payouts');
    box.innerHTML = `<section class="card" style="margin-bottom:14px"><div class="card-h"><h3>Repasses a pagar</h3></div>
      <div class="list">${r.pending.map(p => `<div><span class="t1"><b>${esc(p.name)}</b><br><span class="hint">${p.sessions} sessão(ões) · ${pctVal(p.repasse_bp)}%</span></span><b class="num">${brl(p.amount_cents)}</b><button class="btn primary sm" data-pay="${p.id}">Pagar</button></div>`).join('') || '<p class="hint">Nenhum repasse pendente. Defina o percentual de repasse na aba Profissionais.</p>'}</div></section>
      <section class="card"><div class="card-h"><h3>Repasses pagos</h3></div><div class="list">${r.paid.map(p => `<div><span class="t1">${esc(p.name)} <span class="hint">· até ${fmtDateFull(p.until_date)} · ${p.sessions} sessão(ões)</span></span><span class="hint">${fmtDateTime(p.created_at)}</span><b class="num">${brl(p.amount_cents)}</b></div>`).join('') || '<p class="hint">Nenhum.</p>'}</div></section>`;
    $$('[data-pay]', box).forEach(b => b.onclick = async () => {
      const p = r.pending.find(x => x.id === b.dataset.pay);
      if (!await confirmDialog({ title: 'Pagar repasse', message: `Pagar ${brl(p.amount_cents)} para ${p.name} (${p.sessions} sessão(ões))?${S.can.fin_module ? ' A despesa paga será lançada no financeiro.' : ''}`, confirm: 'Pagar' })) return;
      try { await post('/health/payouts', { professional_id: p.id, until: r.until }); toast('Repasse pago'); repasses(); } catch (x) { toastError(x); }
    });
  }
  async function indicadores() {
    const r = await get(`/health/indicators?from=${st.from}&to=${st.to}`), T = r.total;
    box.innerHTML = `<div class="toolbar"><input class="input" type="date" id="f1" value="${st.from}" style="width:auto"><span class="hint">até</span><input class="input" type="date" id="f2" value="${st.to}" style="width:auto"></div>
      <div class="grid g4" style="margin-bottom:14px">${[['Taxa de ocupação', pct(T.occupancy_pct)], ['Taxa de ausência', pct(T.absence_pct)], ['Receita (sessões)', brl(T.revenue_cents)], ['Repasses', brl(T.repasse_cents)]].map(([l, v]) => `<div class="card kpi"><div class="l">${l}</div><div class="v num" style="font-size:22px">${v}</div></div>`).join('')}</div>
      ${r.rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Profissional</th><th>Ocupação</th><th>Ausência</th><th class="hm">Sessões</th><th class="hm">Faltas</th><th>Receita</th><th class="hm">Repasse</th></tr></thead><tbody>${r.rows.map(p => `<tr><td><b style="font-weight:550">${esc(p.name)}</b>${p.specialty ? `<div class="hint">${esc(p.specialty)}</div>` : ''}</td><td class="num">${pct(p.occupancy_pct)}<div class="hint">${Math.round(p.booked_min / 60)}h de ${Math.round(p.available_min / 60)}h</div></td><td class="num">${pct(p.absence_pct)}</td><td class="num hm">${p.attended}</td><td class="num hm">${p.no_show}</td><td class="num">${brl(p.revenue_cents)}</td><td class="num hm">${brl(p.repasse_cents)}</td></tr>`).join('')}</tbody></table></div>` : empty('bar-chart', 'Nenhum profissional', 'Cadastre profissionais na agenda (BOUT Schedule).')}
      <p class="hint" style="margin-top:8px">Ocupação = horas agendadas ÷ horas de expediente (descontando bloqueios, férias e feriados). Ausência = faltas ÷ (sessões + faltas). Receita = sessões realizadas registradas (sessão de pacote vale o preço do pacote dividido pelas sessões).</p>`;
    const ch = () => { const a = $('#f1', box).value, b = $('#f2', box).value; if (a && b) { st.from = a; st.to = b; indicadores(); } };
    $('#f1', box).onchange = ch; $('#f2', box).onchange = ch;
  }
  async function anamnese() { await (await import('./prontuario.js')).renderTemplates(box); }
  async function profissionais() {
    box.innerHTML = `<p class="hint" style="margin-bottom:10px">Os profissionais vêm da agenda (BOUT Schedule). Aqui ficam especialidade, registro no conselho e percentual de repasse.</p>
      ${S.professionals.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Profissional</th><th>Especialidade</th><th class="hm">Registro</th><th>Repasse</th></tr></thead><tbody>${S.professionals.map(p => `<tr${S.can.finance ? ` class="click" data-pf="${p.id}"` : ''}><td><b style="font-weight:550">${esc(p.name)}</b></td><td>${esc(p.specialty || '—')}</td><td class="hm">${esc(p.council || '—')}</td><td class="num">${pctVal(p.repasse_bp)}%</td></tr>`).join('')}</tbody></table></div>`
        : empty('id-card', 'Nenhum profissional', 'Cadastre os profissionais na Agenda.')}`;
    $$('[data-pf]', box).forEach(tr => tr.onclick = () => {
      const p = S.professionals.find(x => x.id === tr.dataset.pf);
      const m = modal({ title: p.name, body: `<form id="fF" class="form-grid" novalidate><label class="field"><span>Especialidade</span><input class="input" name="specialty" maxlength="80" value="${esc(p.specialty)}"></label>
        <label class="field"><span>Registro no conselho</span><input class="input" name="council" maxlength="40" value="${esc(p.council)}" placeholder="Ex.: CRM-SP 12345"></label>
        <label class="field"><span>Repasse (%)</span><input class="input num" name="rep" inputmode="decimal" value="${pctVal(p.repasse_bp)}"></label></form>`, actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Salvar</button>' });
      $('[data-ok]', m.el).onclick = async () => { const f = $('#fF', m.el), r = parsePct(f.rep.value); if (Number.isNaN(r)) return toast('Repasse inválido (0 a 100)', { tone: 'error' }); try { await put('/health/professionals/' + p.id, { specialty: f.specialty.value, council: f.council.value, repasse_bp: r }); m.close(); show(); } catch (x) { toastError(x); } };
    });
  }
  $$('[data-tab]', root).forEach(b => b.onclick = () => { st.tab = b.dataset.tab; show(); });
  const nP = $('#nPt', root);
  if (nP) nP.onclick = async () => {
    const m = modal({ title: 'Novo paciente', body: `<p class="hint">O paciente é um cliente da empresa. Busque o cliente ou cadastre um novo.</p><div class="row" style="gap:6px;margin-top:8px"><input class="input" type="search" id="cq" placeholder="Nome, telefone ou CPF" style="flex:1">${app.can('customers.manage') ? `<button class="btn secondary sm" id="cn">${icon('plus')}Novo cliente</button>` : ''}</div><select class="select" id="cs" style="margin-top:6px"></select>`,
      actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" data-ok>Continuar</button>' });
    const sel = $('#cs', m.el), load = async t => { try { const r = await get('/customers?q=' + encodeURIComponent(t)); sel.innerHTML = r.rows.length ? opts(r.rows.map(c => [c.id, c.name + (c.phone ? ' · ' + c.phone : '')]), '') : '<option value="">Nenhum cliente encontrado</option>'; } catch (x) { toastError(x); } };
    let tm; $('#cq', m.el).oninput = e => { clearTimeout(tm); tm = setTimeout(() => load(e.target.value.trim()), 250); }; load('');
    const cn = $('#cn', m.el); if (cn) cn.onclick = async () => (await import('./clientes.js')).openCustomerForm(app, null, () => load($('#cq', m.el).value.trim()));
    $('[data-ok]', m.el).onclick = async ev => { if (!sel.value) return toast('Escolha o cliente', { tone: 'error' }); busy(ev.currentTarget, true); try { const r = await post('/health/patients', { customer_id: sel.value }); m.close(); changed(); openPatient(app, r.id, show); } catch (x) { toastError(x); } finally { busy(ev.currentTarget, false); } };
  };
  show();
}
