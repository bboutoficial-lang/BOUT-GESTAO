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
  root.innerHTML = `<div class="ph"><div><h2>${esc(app.label(route))}</h2><p>${PRO ? 'Marque as reuniões com o link (Google Meet, Zoom ou Teams) e envie os relatórios. Seus horários de atendimento ficam em Minha agenda.' : 'Escolha o consultor, o contador ou o advogado, marque um horário livre na agenda dele e entre na reunião por aqui.'}</p></div><div class="row" id="ptAct"></div></div><div id="ptB">${skeleton(4)}</div>`;
  const box = $('#ptB', root);
  async function show() { box.innerHTML = skeleton(4); try { PRO ? await pro() : await company(); } catch (e) { box.innerHTML = errorBox(e); const r = $('[data-retry]', box); if (r) r.onclick = show; } }

  /* ----- empresa: escolhe o profissional e marca na agenda dele ----- */
  async function company() {
    const A = await get('/agendas'), R = A.kinds.some(k => k.kind !== 'consulting') ? await get('/partners') : { services: [] };
    const ICON = { consulting: 'handshake', legal: 'scale', accounting: 'calculator' };
    box.innerHTML = `<div class="stack">${A.kinds.map(k => {
      const s = R.services.find(x => x.service === k.kind), up = k.kind === 'consulting' ? A.consulting.map(m => ({ ...m, title: m.title + (m.professional ? ` · ${m.professional}` : '') })) : s ? s.upcoming : [];
      const cancel = m => (k.can_book ? `<button class="btn ghost sm" data-cx="${k.kind}|${m.id}">Cancelar</button>` : '');
      return `<div class="card"><div class="row" style="gap:10px;align-items:center;flex-wrap:wrap">${icon(ICON[k.kind])}<h3 style="margin:0;font-size:16px" class="grow">${esc(k.label)}</h3>
          ${k.chosen ? `<span class="hint">${esc(k.chosen.name)} · ${esc(k.chosen.credential)}</span>` : ''}
          ${k.can_book ? `<button class="btn primary sm" data-book="${k.kind}">${icon('calendar')}Marcar reunião</button>` : ''}</div>
        ${!k.chosen ? `<p class="hint" style="margin:8px 0 0">Escolha o ${esc(k.pro_label.toLowerCase())} e um horário livre na agenda dele. O link da reunião aparece aqui e no botão do topo.</p>` : ''}
        ${section('Próximas reuniões', up.map(m => meetRow(m, m.status === 'scheduled' ? cancel(m) : '')).join(''), 'Nenhuma reunião marcada.')}
        ${s ? section('Relatórios', s.reports.map(r => repRow(r)).join(''), 'Nenhum relatório enviado ainda.') : ''}
        ${s && s.past.length ? section('Reuniões anteriores', s.past.map(m => meetRow(m)).join('')) : ''}</div>`;
    }).join('')}</div>`;
    $$('[data-book]', box).forEach(b => b.onclick = () => bookFlow(A.kinds.find(k => k.kind === b.dataset.book)));
    $$('[data-cx]', box).forEach(b => b.onclick = async () => {
      const [kind, id] = b.dataset.cx.split('|');
      if (!await confirmDialog({ title: 'Cancelar a reunião?', message: 'O profissional recebe um aviso e o horário fica livre de novo.', confirm: 'Cancelar reunião', tone: 'danger' })) return;
      try { await post(kind === 'consulting' ? `/consulting/meetings/${id}/cancel` : `/partners/meetings/${id}/cancel`, {}); toast('Reunião cancelada', { tone: 'success' }); show(); } catch (x) { toastError(x); }
    });
    const want = new URLSearchParams(location.hash.split('?')[1] || '').get('marcar'), wk = want && A.kinds.find(k => k.kind === want && k.can_book);
    if (wk) { history.replaceState(null, '', '#/parceiros'); bookFlow(wk); }
  }
  // 1) escolher o profissional  2) escolher o dia e o horário livre  3) assunto e confirmar
  function bookFlow(k) {
    const md = modal({ title: `Marcar reunião · ${k.label}`, size: 'lg', body: `<div id="bkB">${skeleton(3)}</div>`, actions: '<button class="btn secondary" data-close>Fechar</button>' });
    const B = $('#bkB', md.el);
    async function pick() {
      try {
        const L = await get(`/agendas/${k.kind}/professionals`);
        B.innerHTML = L.rows.length ? `<p class="hint" style="margin:0 0 10px">Escolha com quem você quer falar.</p><div class="stack" style="gap:8px">${L.rows.map(p => `<button class="card" data-pro="${esc(p.id)}" ${p.open ? '' : 'disabled'} style="text-align:left;cursor:${p.open ? 'pointer' : 'default'};opacity:${p.open ? 1 : 0.6};display:block;width:100%">
            <div class="row" style="gap:8px;align-items:center;flex-wrap:wrap"><b style="font-weight:600" class="grow">${esc(p.name)}</b>${p.id === L.chosen ? badge('Atende sua empresa', 'accent') : ''}${p.open ? badge(`Reuniões de ${p.slot_min} min`, 'neutral') : badge('Sem horários abertos', 'neutral')}</div>
            <div class="hint">${esc(p.credential)}</div>${p.bio ? `<p class="hint" style="margin:6px 0 0">${esc(p.bio)}</p>` : ''}</button>`).join('')}</div>`
          : empty('briefcase', `Nenhum ${k.pro_label.toLowerCase()} disponível`, 'A BOUT está cadastrando os profissionais. Volte em breve.');
        $$('[data-pro]', B).forEach(b => b.onclick = () => days(L.rows.find(p => p.id === b.dataset.pro)));
      } catch (x) { B.innerHTML = errorBox(x); }
    }
    async function days(p, from) {
      B.innerHTML = skeleton(3);
      try {
        const S = await get(`/agendas/${k.kind}/${p.id}/slots${from ? '?from=' + from : ''}`), any = S.days.some(d => d.slots.length);
        B.innerHTML = `<div class="row" style="gap:8px;align-items:center;margin-bottom:10px;flex-wrap:wrap"><button class="btn ghost sm" id="bkBack">${icon('chevron-left')}Profissionais</button><b class="grow">${esc(p.name)}</b>
            <button class="btn secondary sm" id="bkPrev" ${S.prev ? '' : 'disabled'} aria-label="Semana anterior">‹</button><button class="btn secondary sm" id="bkNext" aria-label="Próxima semana" ${S.last_day && S.next > S.last_day ? 'disabled' : ''}>›</button></div>
          ${any ? `<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(120px,1fr));gap:8px">${S.days.map(d => `<div class="card" style="padding:8px"><div class="hint" style="font-weight:600;margin-bottom:6px">${esc(d.weekday.slice(0, 3))} ${d.date.slice(8, 10)}/${d.date.slice(5, 7)}</div>
              ${d.slots.length ? `<div class="stack" style="gap:4px">${d.slots.map(t => `<button class="btn secondary sm" data-slot="${d.date}T${t}">${t}</button>`).join('')}</div>` : '<span class="hint">—</span>'}</div>`).join('')}</div>`
            : `<p class="hint" style="margin:8px 0">Nenhum horário livre nesta semana. Veja a próxima.</p>`}
          <p class="hint" style="margin:10px 0 0">Horário de Brasília · reuniões de ${S.slot_min} min.</p>`;
        $('#bkBack', B).onclick = pick;
        $('#bkPrev', B).onclick = () => S.prev && days(p, S.prev);
        $('#bkNext', B).onclick = () => days(p, S.next);
        $$('[data-slot]', B).forEach(b => b.onclick = () => confirmStep(p, b.dataset.slot, S));
      } catch (x) { B.innerHTML = errorBox(x); }
    }
    function confirmStep(p, at, S) {
      B.innerHTML = `<div class="stack"><div class="callout">${icon('calendar')}<div><b>${esc(p.name)}</b><br>${dt(at)} · ${S.slot_min} min${S.meeting_url ? ' · online, o link aparece aqui depois de marcar' : ''}</div></div>
        <label class="field"><span>Assunto da reunião *</span><input class="input" id="bkT" maxlength="160" placeholder="Ex.: Revisar impostos do mês"></label>
        <div class="row" style="gap:8px"><button class="btn secondary" id="bkBack2">Escolher outro horário</button><span class="grow"></span><button class="btn primary" id="bkGo">Marcar reunião</button></div></div>`;
      $('#bkT', B).focus();
      $('#bkBack2', B).onclick = () => days(p, at.slice(0, 10));
      $('#bkGo', B).onclick = async ev => {
        const topic = $('#bkT', B).value.trim(); if (topic.length < 2) return toastError(new Error('Escreva o assunto da reunião'));
        busy(ev.currentTarget, true);
        try { await post(`/agendas/${k.kind}/${p.id}/book`, { starts_at: at, topic }); md.close(); toast(`Reunião marcada com ${p.name} · ${dt(at)}`, { tone: 'success' }); show(); }
        catch (x) { toastError(x); busy(ev.currentTarget, false); if (x.status === 409) days(p, at.slice(0, 10)); }
      };
    }
    pick();
  }

  /* ----- profissional e consultor BOUT ----- */
  async function pro() {
    const R = await get('/partners-pro'), C = R.admin ? await get('/admin/consultants') : null;
    const clients = R.clients.map((c, i) => `<div class="card"><div class="row" style="gap:10px;align-items:center;flex-wrap:wrap">${icon(c.service === 'legal' ? 'scale' : 'calculator')}<h3 style="margin:0;font-size:16px" class="grow">${esc(c.company)} <span class="hint">· ${esc(c.label)}</span></h3>
        ${c.active ? `<button class="btn primary sm" data-meet="${i}">${icon('plus')}Marcar reunião</button><button class="btn secondary sm" data-rep="${i}">${icon('file-text')}Enviar relatório</button>` : badge('Serviço desligado na empresa', 'warning')}</div>
      ${section('Próximas reuniões', c.upcoming.map(m => meetRow(m, c.active ? `<button class="btn ghost sm" data-edit="${i}|${m.id}">Editar ou enviar link</button><button class="btn ghost sm" data-st="${m.id}|done">Realizada</button><button class="btn ghost sm" data-st="${m.id}|canceled">Cancelar</button>` : '')).join(''), 'Nenhuma reunião marcada.')}
      ${section('Relatórios enviados', c.reports.map(r => repRow(r, c.active ? `<button class="btn ghost sm" data-arc="${r.id}">Arquivar</button>` : '')).join(''), 'Nenhum relatório enviado.')}</div>`).join('');
    box.innerHTML = `${R.admin ? consBox(C) + adminBox(R) : ''}${R.clients.length ? `<div class="stack">${clients}</div>` : R.admin ? '' : empty('briefcase', 'Nenhuma empresa vinculada ainda', 'A BOUT vincula você às empresas que vai atender.')}`;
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
    if (R.admin) { wireAdmin(R); wireCons(C); }
  }

  /* ----- equipe BOUT: consultores que os clientes podem escolher ----- */
  function consBox(C) {
    return `<div class="card" style="margin-bottom:16px"><div class="row" style="gap:10px;align-items:center;flex-wrap:wrap"><h3 style="font-size:15px;margin:0" class="grow">Consultores</h3><button class="btn primary sm" id="cNew">${icon('plus')}Cadastrar consultor</button></div>
      <p class="hint" style="margin:4px 0 10px">O consultor cria a conta BOUT dele, você cadastra pelo e-mail e ele define os horários em Minha agenda. Os clientes da consultoria escolhem entre os consultores ativos.</p>
      ${C.rows.length ? C.rows.map(c => `<div class="row" style="gap:10px;align-items:center;padding:8px 0;border-bottom:1px solid var(--border);flex-wrap:wrap"><span class="grow"><b style="font-weight:600">${esc(c.name)}</b> <span class="hint">· ${esc(c.headline || 'Consultor BOUT')} · ${esc(c.email)}</span></span>
          ${!c.active ? badge('Inativo', 'neutral') : c.open ? badge('Agenda aberta', 'success') : badge('Sem horários', 'warning')}
          <button class="btn ghost sm" data-cedit="${esc(c.id)}">${icon('edit')}Editar</button><button class="btn ghost sm" data-ctog="${esc(c.id)}">${c.active ? 'Desativar' : 'Ativar'}</button></div>`).join('')
        : '<p class="hint" style="margin:0">Nenhum consultor cadastrado.</p>'}</div>`;
  }
  function wireCons(C) {
    const form = c => {
      const md = modal({ title: c ? 'Editar consultor' : 'Cadastrar consultor', body: `<div class="stack">
        ${c ? '' : '<label class="field"><span>E-mail da conta BOUT do consultor *</span><input class="input" id="cE" type="email" maxlength="200" placeholder="consultor@email.com"></label>'}
        <label class="field"><span>Nome que o cliente vê *</span><input class="input" id="cN" maxlength="120" value="${esc(c ? c.name : '')}"></label>
        <label class="field"><span>Especialidade</span><input class="input" id="cH" maxlength="120" value="${esc(c && c.headline ? c.headline : '')}" placeholder="Ex.: Finanças e precificação"></label>
        <label class="field"><span>Sobre</span><textarea class="input" id="cB" rows="4" maxlength="1000" placeholder="Experiência e como ajuda as empresas">${esc(c && c.bio ? c.bio : '')}</textarea></label></div>`,
        actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn primary" data-ok>Salvar</button>' });
      $('[data-ok]', md.el).onclick = async ev => {
        const b = { name: $('#cN', md.el).value.trim(), headline: $('#cH', md.el).value.trim(), bio: $('#cB', md.el).value.trim() };
        busy(ev.currentTarget, true);
        try { c ? await put('/admin/consultants/' + c.id, b) : await post('/admin/consultants', { ...b, email: $('#cE', md.el).value.trim() }); md.close(); toast(c ? 'Consultor atualizado' : 'Consultor cadastrado', { tone: 'success' }); show(); }
        catch (x) { toastError(x); busy(ev.currentTarget, false); }
      };
    };
    $('#cNew', box).onclick = () => form();
    $$('[data-cedit]', box).forEach(b => b.onclick = () => form(C.rows.find(c => c.id === b.dataset.cedit)));
    $$('[data-ctog]', box).forEach(b => b.onclick = async () => {
      const c = C.rows.find(x => x.id === b.dataset.ctog);
      if (c.active && !await confirmDialog({ title: 'Desativar o consultor?', message: 'Ele some da lista de escolha dos clientes. As reuniões já marcadas continuam.', confirm: 'Desativar', tone: 'danger' })) return;
      try { await put('/admin/consultants/' + c.id, { name: c.name, headline: c.headline, bio: c.bio, active: !c.active }); toast(c.active ? 'Consultor desativado' : 'Consultor ativado', { tone: 'success' }); show(); } catch (x) { toastError(x); }
    });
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
      <p class="hint" style="margin:0 0 10px">Cadastre advogados em BOUT Legal · Profissional e contadores em BOUT Accounting · Contador. Normalmente o próprio cliente escolhe ao marcar a primeira reunião; use aqui só para vincular manualmente.</p>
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
