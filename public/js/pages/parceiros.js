// Jurídico e contábil com profissional parceiro: dentro do BOUT ficam só a agenda (com o link da reunião que o
// profissional envia) e os relatórios. #/parceiros: a empresa. #/parceiros-pro: o profissional (marca reuniões, envia
// o link e os relatórios) e o consultor BOUT (vincula o profissional a cada empresa).
import { get, post, put } from '../api.js';
import { $, $$, esc, icon, empty, errorBox, skeleton, modal, toast, toastError, busy, badge, confirmDialog } from '../ui.js';

const dt = x => `${x.slice(8, 10)}/${x.slice(5, 7)}/${x.slice(0, 4)} às ${x.slice(11, 16)}`;
const ST = { scheduled: ['Agendada', 'accent'], done: ['Realizada', 'success'], canceled: ['Cancelada', 'neutral'] };
const ext = (url, label, cls = 'btn primary sm') => `<a class="${cls}" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${icon('external-link')}${label}</a>`;

const meetRow = (m, tools = '') => `<div class="row" style="gap:10px;align-items:center;padding:10px 0;border-bottom:1px solid var(--border);flex-wrap:wrap">${icon('video')}
  <span class="grow"><b style="font-weight:600">${esc(m.title)}</b> <span class="hint">${dt(m.starts_at)} · ${m.duration_min} min</span></span>
  ${m.now ? '<span class="badge destructive">AGORA</span>' : m.status !== 'scheduled' ? badge(...ST[m.status]) : ''}
  ${m.status === 'scheduled' ? (m.meeting_url ? ext(m.meeting_url, 'Entrar na reunião') : '<span class="hint">link ainda não enviado</span>') : ''}${tools}</div>`;
const repRow = (r, tools = '') => `<div style="padding:10px 0;border-bottom:1px solid var(--border)"><div class="row" style="gap:10px;align-items:center;flex-wrap:wrap">${icon('file-text')}
  <span class="grow"><b style="font-weight:600">${esc(r.title)}</b>${r.period ? ` <span class="hint">${esc(r.period)}</span>` : ''} <span class="hint">· ${r.created_at.slice(8, 10)}/${r.created_at.slice(5, 7)}/${r.created_at.slice(0, 4)}</span></span>
  ${r.url ? ext(r.url, 'Abrir relatório', 'btn secondary sm') : ''}${tools}</div>${r.summary ? `<p style="margin:6px 0 0;white-space:pre-wrap">${esc(r.summary)}</p>` : ''}</div>`;
const section = (title, inner, emptyText) => `<h3 style="font-size:14px;margin:14px 0 2px">${title}</h3>${inner || `<p class="hint" style="margin:4px 0 0">${emptyText}</p>`}`;

export default async function render({ root, app, route }) {
  const PRO = route.path === 'parceiros-pro';
  root.innerHTML = `<div class="ph"><div><h2>${esc(app.label(route))}</h2><p>${PRO ? 'Marque as reuniões com o link (Google Meet, Zoom ou Teams) e envie os relatórios. O restante do trabalho é feito fora do BOUT.' : 'Reuniões e relatórios do seu profissional parceiro. O restante do atendimento é combinado direto com ele.'}</p></div><div class="row" id="ptAct"></div></div><div id="ptB">${skeleton(4)}</div>`;
  const box = $('#ptB', root);
  async function show() { box.innerHTML = skeleton(4); try { PRO ? await pro() : await company(); } catch (e) { box.innerHTML = errorBox(e); const r = $('[data-retry]', box); if (r) r.onclick = show; } }

  /* ----- empresa ----- */
  async function company() {
    const R = await get('/partners');
    box.innerHTML = `<div class="stack">${R.services.map(s => `<div class="card"><div class="row" style="gap:10px;align-items:center;flex-wrap:wrap">${icon(s.service === 'legal' ? 'scale' : 'calculator')}<h3 style="margin:0;font-size:16px" class="grow">${esc(s.label)}</h3>
        ${s.professional ? `<span class="hint">${esc(s.professional.name)} · ${esc(s.professional.credential)}</span>` : ''}</div>
      ${s.professional ? '' : `<p class="hint" style="margin:8px 0 0">A BOUT vai indicar o ${s.pro_label.toLowerCase()} que atende a sua empresa. As reuniões e os relatórios aparecem aqui.</p>`}
      ${section('Próximas reuniões', s.upcoming.map(m => meetRow(m)).join(''), 'Nenhuma reunião marcada. Você recebe um aviso no sino quando o profissional marcar.')}
      ${section('Relatórios', s.reports.map(r => repRow(r)).join(''), 'Nenhum relatório enviado ainda.')}
      ${s.past.length ? section('Reuniões anteriores', s.past.map(m => meetRow(m)).join('')) : ''}</div>`).join('')}</div>`;
  }

  /* ----- profissional e consultor BOUT ----- */
  async function pro() {
    const R = await get('/partners-pro');
    const clients = R.clients.map((c, i) => `<div class="card"><div class="row" style="gap:10px;align-items:center;flex-wrap:wrap">${icon(c.service === 'legal' ? 'scale' : 'calculator')}<h3 style="margin:0;font-size:16px" class="grow">${esc(c.company)} <span class="hint">· ${esc(c.label)}</span></h3>
        ${c.active ? `<button class="btn primary sm" data-meet="${i}">${icon('plus')}Marcar reunião</button><button class="btn secondary sm" data-rep="${i}">${icon('file-text')}Enviar relatório</button>` : badge('Serviço desligado na empresa', 'warning')}</div>
      ${section('Próximas reuniões', c.upcoming.map(m => meetRow(m, c.active ? `<button class="btn ghost sm" data-edit="${i}|${m.id}">Editar ou enviar link</button><button class="btn ghost sm" data-st="${m.id}|done">Realizada</button><button class="btn ghost sm" data-st="${m.id}|canceled">Cancelar</button>` : '')).join(''), 'Nenhuma reunião marcada.')}
      ${section('Relatórios enviados', c.reports.map(r => repRow(r, c.active ? `<button class="btn ghost sm" data-arc="${r.id}">Arquivar</button>` : '')).join(''), 'Nenhum relatório enviado.')}</div>`).join('');
    box.innerHTML = `${R.admin ? adminBox(R) : ''}${R.clients.length ? `<div class="stack">${clients}</div>` : R.admin ? '' : empty('briefcase', 'Nenhuma empresa vinculada ainda', 'A BOUT vincula você às empresas que vai atender.')}`;
    $$('[data-meet]', box).forEach(b => b.onclick = () => meetForm(R.clients[b.dataset.meet]));
    $$('[data-edit]', box).forEach(b => b.onclick = () => { const [i, id] = b.dataset.edit.split('|'); meetForm(R.clients[i], R.clients[i].upcoming.find(m => m.id === id)); });
    $$('[data-rep]', box).forEach(b => b.onclick = () => repForm(R.clients[b.dataset.rep]));
    $$('[data-st]', box).forEach(b => b.onclick = async () => {
      const [id, st] = b.dataset.st.split('|');
      if (st === 'canceled' && !await confirmDialog({ title: 'Cancelar a reunião?', message: 'A empresa recebe um aviso de cancelamento.', confirm: 'Cancelar reunião', tone: 'danger' })) return;
      try { await put('/partners-pro/meetings/' + id, { status: st }); toast(st === 'done' ? 'Reunião marcada como realizada' : 'Reunião cancelada', { tone: 'success' }); show(); } catch (x) { toastError(x); }
    });
    $$('[data-arc]', box).forEach(b => b.onclick = async () => {
      if (!await confirmDialog({ title: 'Arquivar o relatório?', message: 'Ele deixa de aparecer para a empresa.', confirm: 'Arquivar', tone: 'danger' })) return;
      try { await post(`/partners-pro/reports/${b.dataset.arc}/archive`, {}); toast('Relatório arquivado', { tone: 'success' }); show(); } catch (x) { toastError(x); }
    });
    if (R.admin) wireAdmin(R);
  }

  function meetForm(c, m) {
    const md = modal({ title: m ? 'Editar reunião' : `Marcar reunião · ${c.company}`, body: `<div class="stack">
      <label class="field"><span>Assunto</span><input class="input" id="mT" maxlength="160" value="${esc(m ? m.title : '')}" placeholder="Ex.: Fechamento do mês"></label>
      <div class="row" style="gap:10px;flex-wrap:wrap"><label class="field grow"><span>Data e hora</span><input class="input" type="datetime-local" id="mS" value="${esc(m ? m.starts_at : '')}"></label>
      <label class="field" style="width:140px"><span>Duração (min)</span><input class="input" type="number" min="10" max="480" step="5" id="mD" value="${m ? m.duration_min : 60}"></label></div>
      <label class="field"><span>Link da reunião (Google Meet, Zoom, Teams)</span><input class="input" id="mU" maxlength="500" value="${esc(m && m.meeting_url ? m.meeting_url : '')}" placeholder="https://meet.google.com/..."></label>
      <p class="hint" style="margin:0">A empresa recebe um aviso e entra pelo botão do topo do BOUT. Dá para enviar o link depois.</p></div>`,
      actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn primary" data-ok>Salvar</button>' });
    $('[data-ok]', md.el).onclick = async ev => {
      const b = { title: $('#mT', md.el).value.trim(), starts_at: $('#mS', md.el).value, duration_min: Number($('#mD', md.el).value), meeting_url: $('#mU', md.el).value.trim() };
      if (m && b.starts_at === m.starts_at) delete b.starts_at;
      busy(ev.currentTarget, true);
      try { m ? await put('/partners-pro/meetings/' + m.id, b) : await post(`/partners-pro/${c.service}/${c.company_id}/meetings`, b); md.close(); toast(m ? 'Reunião atualizada' : 'Reunião marcada', { tone: 'success' }); show(); }
      catch (x) { toastError(x); busy(ev.currentTarget, false); }
    };
  }
  function repForm(c) {
    const md = modal({ title: `Enviar relatório · ${c.company}`, body: `<div class="stack">
      <label class="field"><span>Título</span><input class="input" id="rT" maxlength="160" placeholder="Ex.: Relatório contábil de novembro"></label>
      <label class="field"><span>Período (opcional)</span><input class="input" id="rP" maxlength="40" placeholder="Ex.: 11/2026"></label>
      <label class="field"><span>Resumo</span><textarea class="input" id="rS" rows="5" maxlength="4000" placeholder="O que a empresa precisa saber e fazer"></textarea></label>
      <label class="field"><span>Link do arquivo (opcional)</span><input class="input" id="rU" maxlength="500" placeholder="https://drive.google.com/..."></label></div>`,
      actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn primary" data-ok>Enviar</button>' });
    $('[data-ok]', md.el).onclick = async ev => {
      busy(ev.currentTarget, true);
      try { await post(`/partners-pro/${c.service}/${c.company_id}/reports`, { title: $('#rT', md.el).value.trim(), period: $('#rP', md.el).value.trim(), summary: $('#rS', md.el).value.trim(), url: $('#rU', md.el).value.trim() }); md.close(); toast('Relatório enviado', { tone: 'success' }); show(); }
      catch (x) { toastError(x); busy(ev.currentTarget, false); }
    };
  }

  /* ----- consultor BOUT: quem atende cada empresa ----- */
  function adminBox(R) {
    const pros = s => R.professionals[s].map(p => `<option value="${esc(p.id)}">${esc(p.name)} · ${esc(p.credential)}</option>`).join('');
    return `<div class="card" style="margin-bottom:16px"><h3 style="font-size:15px;margin:0 0 4px">Vincular profissional a uma empresa</h3>
      <p class="hint" style="margin:0 0 10px">Cadastre advogados em BOUT Legal · Profissional e contadores em BOUT Accounting · Contador. A empresa precisa estar com o serviço ativo para ver.</p>
      <div class="row" style="gap:8px;flex-wrap:wrap;align-items:flex-end">
        <label class="field grow" style="min-width:200px"><span>Empresa</span><select class="input" id="aC"><option value="">Escolha</option>${R.companies.map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}</select></label>
        <label class="field"><span>Serviço</span><select class="input" id="aS"><option value="legal">Jurídico</option><option value="accounting">Contábil</option></select></label>
        <label class="field grow" style="min-width:200px"><span>Profissional</span><select class="input" id="aP" data-legal="${esc(pros('legal'))}" data-accounting="${esc(pros('accounting'))}">${pros('legal')}</select></label>
        <button class="btn primary" id="aGo">Vincular</button></div>
      ${R.links.length ? `<div style="margin-top:12px">${R.links.map(l => `<div class="row" style="gap:10px;align-items:center;padding:8px 0;border-bottom:1px solid var(--border);flex-wrap:wrap"><span class="grow"><b style="font-weight:600">${esc(l.company)}</b> <span class="hint">· ${esc(l.label)} · ${esc(l.professional ? l.professional.name : '')}</span></span>${l.active ? '' : badge('Serviço desligado', 'warning')}<button class="btn ghost sm" data-un="${esc(l.company_id)}|${l.service}">Desvincular</button></div>`).join('')}</div>` : ''}</div>`;
  }
  function wireAdmin() {
    const sel = $('#aP', box);
    $('#aS', box).onchange = e => { sel.innerHTML = sel.dataset[e.target.value] || ''; };
    $('#aGo', box).onclick = async ev => {
      busy(ev.currentTarget, true);
      try { await post('/admin/partners/link', { company_id: $('#aC', box).value, service: $('#aS', box).value, professional_id: sel.value }); toast('Profissional vinculado', { tone: 'success' }); show(); }
      catch (x) { toastError(x); busy(ev.currentTarget, false); }
    };
    $$('[data-un]', box).forEach(b => b.onclick = async () => {
      const [cid, s] = b.dataset.un.split('|');
      if (!await confirmDialog({ title: 'Desvincular o profissional?', message: 'Ele deixa de ver esta empresa. O histórico de reuniões e relatórios continua para a empresa.', confirm: 'Desvincular', tone: 'danger' })) return;
      try { await post('/admin/partners/unlink', { company_id: cid, service: s }); toast('Profissional desvinculado', { tone: 'success' }); show(); } catch (x) { toastError(x); }
    });
  }

  await show();
}
