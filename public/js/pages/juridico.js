// BOUT Legal: central de solicitações jurídicas.
// #/juridico      → empresa: abrir solicitação, receber proposta, contratar, acompanhar (prazos, reuniões, mensagens, arquivos, documentos).
// #/juridico-pro  → profissional habilitado (casos encaminhados) e equipe BOUT (encaminhar solicitações e cadastrar profissionais).
import { get, post, put } from '../api.js';
import { $, $$, esc, icon, empty, errorBox, skeleton, modal, toast, toastError, busy, opts, badge, fmtDateTime, fmtDateFull, confirmDialog } from '../ui.js';

const ST_TONE = { requested: 'neutral', assigned: 'neutral', proposal: 'accent', hired: 'success', in_progress: 'success', waiting_client: 'warning', closed: 'neutral', canceled: 'neutral' };
const brl = c => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const cents = v => { const s = String(v || '').trim().replace(/[R$\s]/g, ''); if (!s) return NaN; const n = Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s); return Number.isFinite(n) ? Math.round(n * 100) : NaN; };
const nl = s => esc(s).replace(/\n/g, '<br>');
const when = d => (d && d.length > 10 ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)} às ${d.slice(11, 16)}` : d ? fmtDateFull(d) : '—');
const readFile = f => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(f); });

export default async function render({ root, query, app, route }) {
  const PRO = route.path === 'juridico-pro', API = PRO ? '/legal-pro/requests/' : '/legal/requests/';
  let L, tab = 'casos';
  root.innerHTML = `<div class="ph"><div><h2>${esc(app.label(route))}</h2><p>${PRO ? 'Casos encaminhados pela BOUT para profissionais habilitados.' : 'Peça ajuda jurídica a advogados habilitados, receba a proposta e acompanhe tudo em um lugar.'}</p></div><div class="row" style="gap:8px;flex-wrap:wrap">${PRO ? '' : `<a class="btn secondary" href="#/parceiros?marcar=legal">${icon('calendar')}Agendar com advogado</a>`}<div class="row" id="lgAct"></div></div></div>
    <div id="lgTabs"></div><div id="lgB">${skeleton(5)}</div>`;
  const box = $('#lgB', root);
  const disc = d => `<div class="card" style="padding:12px 16px;margin-bottom:16px"><div class="row" style="gap:10px;align-items:flex-start">${icon('scale')}<span class="hint" style="margin:0">${esc(d)}</span></div></div>`;

  async function show() {
    box.innerHTML = skeleton(5);
    try {
      L = await get(PRO ? '/legal-pro' : '/legal');
      if (PRO) {
        const T = [...(L.me ? [['casos', 'Meus casos']] : []), ...(L.admin ? [['fila', 'Encaminhar'], ['pros', 'Profissionais']] : [])];
        if (!T.some(t => t[0] === tab)) tab = T[0][0];
        $('#lgTabs', root).innerHTML = T.length > 1 ? `<div class="seg fin-tabs" style="margin-bottom:18px">${T.map(([k, t]) => `<button data-tab="${k}" class="${tab === k ? 'on' : ''}">${t}</button>`).join('')}</div>` : '';
        $$('[data-tab]', root).forEach(b => b.onclick = () => { tab = b.dataset.tab; show(); });
        return ({ casos: proCases, fila: queue, pros })[tab]();
      }
      $('#lgAct', root).innerHTML = L.can.manage ? `<button class="btn primary" id="lgNew">${icon('plus')}Nova solicitação</button>` : '';
      const n = $('#lgNew', root); if (n) n.onclick = newReq;
      list();
    } catch (e) { box.innerHTML = errorBox(e); const r = $('[data-retry]', box); if (r) r.onclick = show; }
  }

  /* ----- empresa: lista ----- */
  function list() {
    const S = L.summary;
    box.innerHTML = `${disc(L.disclaimer)}
      ${L.rows.length ? `<div class="stack">${L.rows.map(r => `<a class="card" href="#" data-open="${r.id}" style="padding:14px 16px;display:block;color:inherit;text-decoration:none"><div class="row" style="gap:8px;align-items:center;flex-wrap:wrap">
          <b style="font-weight:600">nº ${r.number} · ${esc(r.title)}</b>${badge(r.status_label, ST_TONE[r.status])}${r.unread ? badge(`${r.unread} nova(s)`, 'destructive') : ''}<span class="grow"></span><span class="hint">${esc(r.area_label)} · urgência ${esc(r.urgency_label.toLowerCase())}</span></div>
          <p class="hint" style="margin:6px 0 0">${r.professional ? `Profissional: ${esc(r.professional)} · ` : ''}${r.next_due ? `próxima data: ${when(r.next_due)} · ` : ''}atualizada ${fmtDateTime(r.updated_at)}</p></a>`).join('')}</div>`
      : empty('scale', 'Nenhuma solicitação ainda', L.professionals ? 'Abra uma solicitação descrevendo o que precisa. A equipe BOUT encaminha a um advogado habilitado da área.' : 'A rede de profissionais está sendo formada. Você já pode abrir a solicitação; ela será encaminhada assim que houver um profissional da área.', L.can.manage ? '<button class="btn primary sm" data-new2>Nova solicitação</button>' : '')}`;
    const n2 = $('[data-new2]', box); if (n2) n2.onclick = newReq;
    $$('[data-open]', box).forEach(a => a.onclick = e => { e.preventDefault(); openReq(a.dataset.open); });
    void S;
  }
  function newReq() {
    const m = modal({ title: 'Nova solicitação jurídica', size: 'lg', body: `<form id="rF" class="form-grid" novalidate>
        <p class="hint full" style="margin:0">${esc(L.disclaimer)}</p>
        <label class="field full"><span>Título</span><input class="input" name="title" maxlength="160" placeholder="Ex.: Revisar contrato com fornecedor"></label>
        <label class="field"><span>Área</span><select class="select" name="area">${opts(Object.entries(L.areas), 'contratos')}</select></label>
        <label class="field"><span>Urgência</span><select class="select" name="urgency">${opts(Object.entries(L.urgency), 'normal')}</select></label>
        <label class="field full"><span>Resumo para encaminhamento</span><textarea class="textarea" name="summary" maxlength="600" rows="3" placeholder="Em poucas linhas, o que você precisa. A equipe BOUT lê só este resumo para escolher o profissional."></textarea></label>
        <label class="field full"><span>Detalhes (sigiloso)</span><textarea class="textarea" name="details" maxlength="20000" rows="6" placeholder="Fatos, datas, valores, partes envolvidas. Só a sua empresa e o profissional responsável veem."></textarea></label></form>`,
      actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn primary" data-ok>Abrir solicitação</button>' });
    $('[data-ok]', m.el).onclick = async ev => {
      const btn = ev.currentTarget; busy(btn, true);
      try { const r = await post('/legal/requests', Object.fromEntries(new FormData($('#rF', m.el)).entries())); m.close(); toast('Solicitação aberta', { tone: 'success' }); await show(); openReq(r.id); }
      catch (x) { toastError(x); busy(btn, false); }
    };
  }

  /* ----- detalhe do caso (empresa e profissional) ----- */
  async function openReq(id) {
    box.innerHTML = skeleton(6);
    let d; try { d = await get(API + id); } catch (e) { box.innerHTML = errorBox(e, false); return; }
    const r = d.request, C = d.can, open = !['closed', 'canceled'].includes(r.status), active = ['hired', 'in_progress', 'waiting_client'].includes(r.status);
    const sentProp = d.proposals.find(p => p.status === 'sent');
    box.innerHTML = `<button class="btn ghost sm" data-back style="margin-bottom:10px">${icon('chevron-left')}Voltar</button>
      <div class="stack">
      <div class="card"><div class="row" style="gap:8px;align-items:center;flex-wrap:wrap"><h3 style="margin:0;font-size:17px" class="grow">nº ${r.number} · ${esc(r.title)}</h3>${badge(r.status_label, ST_TONE[r.status])}</div>
        <p class="hint" style="margin:6px 0 0">${PRO ? `Empresa: <b>${esc(r.company)}</b> · ` : ''}${esc(r.area_label)} · urgência ${esc(r.urgency_label.toLowerCase())} · aberta em ${fmtDateTime(r.created_at)}${r.created_by_name ? ' por ' + esc(r.created_by_name) : ''}</p>
        ${d.professional ? `<p style="margin:10px 0 0">${icon('badge-check')} <b>${esc(d.professional.name)}</b> <span class="hint">${esc(d.professional.oab)} · ${esc(d.professional.areas.join(', '))}</span></p>${d.professional.bio ? `<p class="hint" style="margin:4px 0 0">${esc(d.professional.bio)}</p>` : ''}` : `<p class="hint" style="margin:10px 0 0">${icon('clock')} Aguardando a equipe BOUT encaminhar a um profissional habilitado.</p>`}
        <div style="margin-top:12px"><b style="font-size:13.5px">Resumo</b><p style="margin:4px 0 0">${nl(r.summary)}</p></div>
        ${r.details ? `<div style="margin-top:10px"><b style="font-size:13.5px">Detalhes (sigiloso)</b><p style="margin:4px 0 0">${nl(r.details)}</p></div>` : ''}
        ${C.manage && open ? `<div class="row" style="gap:8px;margin-top:14px;flex-wrap:wrap">
          ${C.pro && active ? `<select class="select" data-st style="width:auto;height:32px" aria-label="Andamento">${opts([['', 'Mudar andamento…'], ['in_progress', 'Em andamento'], ['waiting_client', 'Aguardando a empresa'], ['closed', 'Encerrar caso']], '')}</select>` : ''}
          ${C.pro && ['assigned', 'proposal'].includes(r.status) ? `<button class="btn primary sm" data-prop>${icon('file-text')}${sentProp ? 'Enviar nova proposta' : 'Enviar proposta'}</button>` : ''}
          ${!C.pro ? '<button class="btn danger-ghost sm" data-cancel>Cancelar solicitação</button>' : ''}</div>` : ''}</div>
      ${d.proposals.length ? `<div class="card"><h3 style="font-size:15px;margin:0 0 10px">Propostas</h3><div class="stack">${d.proposals.map(p => `<div style="padding:12px;border:1px solid var(--border);border-radius:10px">
          <div class="row" style="gap:8px;align-items:center;flex-wrap:wrap"><b class="num" style="font-size:17px">${brl(p.fee_cents)}</b>${badge({ sent: 'Aguardando decisão', accepted: 'Aceita', declined: 'Recusada', withdrawn: 'Substituída' }[p.status], { sent: 'accent', accepted: 'success', declined: 'neutral', withdrawn: 'neutral' }[p.status])}<span class="grow"></span><span class="hint">enviada ${fmtDateTime(p.created_at)}${p.valid_until ? ` · válida até ${fmtDateFull(p.valid_until)}` : ''}</span></div>
          <p style="margin:8px 0 0">${nl(p.scope)}</p>${p.fee_terms ? `<p class="hint" style="margin:6px 0 0">Condições: ${esc(p.fee_terms)}</p>` : ''}
          ${p.decided_by_name ? `<p class="hint" style="margin:6px 0 0">Decidida por ${esc(p.decided_by_name)} em ${fmtDateTime(p.decided_at)}</p>` : ''}
          ${!C.pro && C.manage && p.status === 'sent' ? `<div class="row" style="gap:8px;margin-top:10px"><button class="btn primary sm" data-acc="${p.id}">Aceitar e contratar</button><button class="btn secondary sm" data-dec="${p.id}">Recusar</button></div>
            <p class="hint" style="margin:6px 0 0">O BOUT não cobra nada: o pagamento dos honorários é combinado direto com o profissional.</p>` : ''}</div>`).join('')}</div></div>` : ''}
      <div class="card"><h3 style="font-size:15px;margin:0 0 10px">Conversa e histórico</h3>
        <div class="ibx-thr" id="thr" style="min-height:0">${d.messages.map(m => m.kind === 'event' ? `<div class="ibx-ev">${esc(m.body)} · ${fmtDateTime(m.created_at)}</div>`
          : `<div class="ibx-b ${m.from_pro === PRO ? 'out' : 'in'}"><span class="hint">${esc(m.author || '—')}${m.from_pro ? ' · profissional' : ''} · ${fmtDateTime(m.created_at)}</span>${nl(m.body)}</div>`).join('')}</div>
        ${C.manage && open && d.professional ? `<div class="row" style="gap:8px;margin-top:12px;align-items:flex-end"><label class="field grow" style="margin:0"><textarea class="textarea" id="msg" rows="3" maxlength="8000" aria-label="Mensagem" placeholder="Mensagem privada para ${PRO ? 'a empresa' : 'o profissional'}"></textarea></label><button class="btn primary" id="snd">Enviar</button></div>` : ''}</div>
      <div class="card"><div class="row" style="gap:8px;align-items:center"><h3 style="font-size:15px;margin:0" class="grow">Prazos e reuniões</h3>${C.manage && open ? `<button class="btn secondary sm" data-ev>${icon('plus')}Adicionar</button>` : ''}</div>
        ${d.events.length ? `<div class="list" style="margin-top:8px">${d.events.map(e => `<div class="row" style="gap:8px;align-items:center;padding:8px 0;border-bottom:1px solid var(--border);flex-wrap:wrap">${icon(e.kind === 'deadline' ? 'alert-triangle' : 'calendar')}
            <span class="grow"><b style="font-weight:600">${esc(e.title)}</b> <span class="hint">${e.kind === 'deadline' ? 'Prazo' : 'Reunião'} · ${when(e.due_at)}</span>${e.meeting_url ? ` · <a href="${esc(e.meeting_url)}" target="_blank" rel="noopener">entrar</a>` : ''}</span>
            ${e.status === 'done' ? badge('Concluído', 'success') : e.late ? badge('Atrasado', 'destructive') : ''}
            ${C.manage && open ? (e.status === 'open' ? `<button class="btn secondary sm" data-evs="${e.id}" data-v="done">Concluir</button><button class="btn ghost sm" data-evs="${e.id}" data-v="canceled">Cancelar</button>` : `<button class="btn ghost sm" data-evs="${e.id}" data-v="open">Reabrir</button>`) : ''}</div>`).join('')}</div>`
          : `<p class="hint" style="margin:8px 0 0">Nenhum prazo ou reunião marcado.</p>`}</div>
      <div class="card"><div class="row" style="gap:8px;align-items:center;flex-wrap:wrap"><h3 style="font-size:15px;margin:0" class="grow">Arquivos e documentos</h3>
          ${C.manage && open ? `<label class="btn secondary sm" style="cursor:pointer">${icon('upload')}Enviar arquivo<input type="file" id="fUp" hidden accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.xls,.xlsx,.txt"></label>` : ''}
          ${!C.pro && C.manage && C.documents && open ? `<button class="btn secondary sm" data-link>${icon('link')}Vincular documento</button>` : ''}</div>
        ${d.files.length || d.docs.length ? `<div class="list" style="margin-top:8px">${d.files.map(f => `<a href="#" data-f="${f.id}"><span class="t1">${icon('file-text')} ${esc(f.name)}</span><span class="hint">${f.from_pro ? 'do profissional' : 'da empresa'} · ${(f.size / 1024).toFixed(0)} KB · ${fmtDateTime(f.created_at)}</span></a>`).join('')}
            ${d.docs.map(x => `<a href="#" data-doc="${x.id}"><span class="t1">${icon('file-text')} Documento nº ${x.number} · ${esc(x.title)}</span><span class="hint">versão ${x.version}${!C.pro && C.manage && open ? ` · <span data-unlink="${x.id}" class="dn" style="cursor:pointer">desvincular</span>` : ''}</span></a>`).join('')}</div>`
          : `<p class="hint" style="margin:8px 0 0">Arquivos de até 3 MB (PDF, imagem, Word, Excel). Ficam criptografados e só a empresa e o profissional acessam.</p>`}</div>
      </div>`;
    const thr = $('#thr', box); thr.scrollTop = thr.scrollHeight;
    const again = () => openReq(id), act = async (fn, msg) => { try { await fn(); if (msg) toast(msg, { tone: 'success' }); again(); } catch (x) { toastError(x); } };
    $('[data-back]', box).onclick = () => show();
    const st = $('[data-st]', box); if (st) st.onchange = async () => { const v = st.value; if (!v) return; if (v === 'closed' && !await confirmDialog({ title: 'Encerrar o caso?', message: 'A empresa é avisada. Depois de encerrado, o caso fica só para consulta.', confirm: 'Encerrar' })) { st.value = ''; return; } act(() => post(API + id + '/status', { status: v }), 'Andamento atualizado'); };
    const cn = $('[data-cancel]', box); if (cn) cn.onclick = async () => { if (!await confirmDialog({ title: 'Cancelar esta solicitação?', message: 'Ela fica guardada no histórico, mas não pode mais ser movimentada.', confirm: 'Cancelar solicitação', tone: 'danger' })) return; act(() => post(API + id + '/status', { status: 'canceled' }), 'Solicitação cancelada'); };
    $$('[data-acc]', box).forEach(b => b.onclick = async () => {
      const p = d.proposals.find(x => x.id === b.dataset.acc);
      if (!await confirmDialog({ title: 'Contratar este serviço?', message: `Você aceita a proposta de ${esc(d.professional ? d.professional.name : 'profissional')} no valor de <b>${brl(p.fee_cents)}</b>${p.fee_terms ? ` (${esc(p.fee_terms)})` : ''}. O pagamento é combinado direto com o profissional; o BOUT não faz nenhuma cobrança.`, confirm: 'Aceitar e contratar' })) return;
      act(() => post(`${API}${id}/proposals/${p.id}/decide`, { decision: 'accept', confirm: true }), 'Serviço contratado');
    });
    $$('[data-dec]', box).forEach(b => b.onclick = async () => { if (!await confirmDialog({ title: 'Recusar a proposta?', message: 'O profissional pode enviar uma nova proposta.', confirm: 'Recusar' })) return; act(() => post(`${API}${id}/proposals/${b.dataset.dec}/decide`, { decision: 'decline' }), 'Proposta recusada'); });
    const pp = $('[data-prop]', box); if (pp) pp.onclick = () => {
      const m = modal({ title: 'Proposta de serviço', body: `<form id="pF" class="form-grid" novalidate>
          <label class="field full"><span>Escopo do serviço</span><textarea class="textarea" name="scope" rows="6" maxlength="4000" placeholder="O que será feito, entregas e o que não está incluído"></textarea></label>
          <label class="field"><span>Honorários (R$)</span><input class="input num" name="fee" inputmode="decimal" placeholder="1.500,00"></label>
          <label class="field"><span>Válida até</span><input class="input" type="date" name="valid_until"></label>
          <label class="field full"><span>Condições de pagamento</span><input class="input" name="fee_terms" maxlength="600" placeholder="Ex.: 50% na contratação e 50% na entrega, por PIX"></label>
          <p class="hint full" style="margin:0">Respeite as regras da OAB sobre honorários. A empresa decide no BOUT; o pagamento é combinado direto com você.</p></form>`,
        actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn primary" data-ok>Enviar proposta</button>' });
      $('[data-ok]', m.el).onclick = async ev => {
        const f = $('#pF', m.el), fee = cents(f.fee.value); if (!Number.isInteger(fee) || fee < 0) { toastError({ message: 'Informe os honorários' }); return; }
        const btn = ev.currentTarget; busy(btn, true);
        try { await post(API + id + '/proposals', { scope: f.scope.value, fee_cents: fee, fee_terms: f.fee_terms.value, valid_until: f.valid_until.value }); m.close(); toast('Proposta enviada', { tone: 'success' }); again(); }
        catch (x) { toastError(x); busy(btn, false); }
      };
    };
    const snd = $('#snd', box); if (snd) snd.onclick = async ev => { const body = $('#msg', box).value.trim(); if (!body) return; busy(ev.currentTarget, true); act(() => post(API + id + '/messages', { body })); };
    const evb = $('[data-ev]', box); if (evb) evb.onclick = () => {
      const m = modal({ title: 'Prazo ou reunião', body: `<form id="eF" class="form-grid" novalidate>
          <label class="field"><span>Tipo</span><select class="select" name="kind">${opts([['deadline', 'Prazo'], ['meeting', 'Reunião']], 'deadline')}</select></label>
          <label class="field" data-d><span>Data do prazo</span><input class="input" type="date" name="d"></label>
          <label class="field" data-m hidden><span>Data e hora</span><input class="input" type="datetime-local" name="dt"></label>
          <label class="field full"><span>Descrição</span><input class="input" name="title" maxlength="160" placeholder="Ex.: Entregar documentos assinados"></label>
          <label class="field full" data-m hidden><span>Link da reunião (opcional)</span><input class="input" name="meeting_url" maxlength="500" placeholder="https://"></label></form>`,
        actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn primary" data-ok>Salvar</button>' });
      const f = $('#eF', m.el), sync = () => { const mt = f.kind.value === 'meeting'; $$('[data-m]', m.el).forEach(x => { x.hidden = !mt; }); $('[data-d]', m.el).hidden = mt; };
      f.kind.onchange = sync;
      $('[data-ok]', m.el).onclick = async ev => { const btn = ev.currentTarget; busy(btn, true); const mt = f.kind.value === 'meeting';
        try { await post(API + id + '/events', { kind: f.kind.value, title: f.title.value, due_at: mt ? f.dt.value : f.d.value, meeting_url: mt ? f.meeting_url.value : '' }); m.close(); again(); } catch (x) { toastError(x); busy(btn, false); } };
    };
    $$('[data-evs]', box).forEach(b => b.onclick = () => act(() => put(`${API}${id}/events/${b.dataset.evs}`, { status: b.dataset.v })));
    const up = $('#fUp', box); if (up) up.onchange = async () => {
      const f = up.files[0]; if (!f) return; if (f.size > 3145728) { toastError({ message: 'O arquivo pode ter até 3 MB' }); return; }
      try { await post(API + id + '/files', { name: f.name, mime: f.type || 'application/octet-stream', data: await readFile(f) }); toast('Arquivo enviado', { tone: 'success' }); again(); } catch (x) { toastError(x); }
    };
    $$('[data-f]', box).forEach(a => a.onclick = async e => { e.preventDefault(); try { const f = await get(`${API}${id}/files/${a.dataset.f}`); const bin = atob(f.data), u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      const url = URL.createObjectURL(new Blob([u8], { type: f.mime })), l = document.createElement('a'); l.href = url; l.download = f.name; document.body.append(l); l.click(); l.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000); } catch (x) { toastError(x); } });
    $$('[data-doc]', box).forEach(a => a.onclick = async e => {
      e.preventDefault(); const un = e.target.closest('[data-unlink]');
      if (un) { act(() => post(`${API}${id}/docs/${un.dataset.unlink}/remove`, {}), 'Documento desvinculado'); return; }
      try { const x = await get(`${API}${id}/docs/${a.dataset.doc}`); modal({ title: `Documento nº ${x.number} · ${x.title}`, size: 'lg', body: `<p class="hint" style="margin:0 0 10px">Versão ${x.version}${x.version_at ? ' de ' + fmtDateTime(x.version_at) : ''}</p><div style="white-space:pre-wrap">${esc(x.body)}</div>`, actions: '<button class="btn secondary" data-close>Fechar</button>' }); } catch (x) { toastError(x); }
    });
    const lk = $('[data-link]', box); if (lk) lk.onclick = async () => {
      let docs; try { docs = (await get('/documents')).rows; } catch (x) { toastError(x); return; }
      const m = modal({ title: 'Vincular documento', body: docs.length ? `<div class="list">${docs.map(x => `<a href="#" data-pk="${x.id}"><span class="t1">nº ${x.number} · ${esc(x.title)}</span><span class="hint">${esc(x.kind_label || '')}</span></a>`).join('')}</div>` : empty('file-text', 'Nenhum documento', 'Crie o documento no BOUT Documents e volte aqui.'), actions: '<button class="btn secondary" data-close>Voltar</button>' });
      $$('[data-pk]', m.el).forEach(a => a.onclick = e => { e.preventDefault(); m.close(); act(() => post(`${API}${id}/docs`, { document_id: a.dataset.pk }), 'Documento vinculado'); });
    };
  }

  /* ----- profissional ----- */
  function proCases() {
    box.innerHTML = `${disc(L.disclaimer)}<p class="hint" style="margin:-6px 0 14px">${icon('badge-check')} ${esc(L.me.name)} · ${esc(L.me.oab)}</p>
      ${L.mine.length ? `<div class="stack">${L.mine.map(r => `<a class="card" href="#" data-open="${r.id}" style="padding:14px 16px;display:block;color:inherit;text-decoration:none"><div class="row" style="gap:8px;align-items:center;flex-wrap:wrap">
          <b style="font-weight:600">${esc(r.company)} · nº ${r.number} · ${esc(r.title)}</b>${badge(r.status_label, ST_TONE[r.status])}${r.unread ? badge(`${r.unread} nova(s)`, 'destructive') : ''}<span class="grow"></span><span class="hint">${esc(r.area_label)}</span></div>
          <p class="hint" style="margin:6px 0 0">${esc(r.summary)}${r.next_due ? ` · próxima data: ${when(r.next_due)}` : ''}</p></a>`).join('')}</div>`
      : empty('scale', 'Nenhum caso encaminhado ainda', 'Quando a equipe BOUT encaminhar uma solicitação para você, ela aparece aqui.')}`;
    $$('[data-open]', box).forEach(a => a.onclick = e => { e.preventDefault(); openReq(a.dataset.open); });
  }
  /* ----- equipe BOUT: encaminhar ----- */
  function queue() {
    const act = L.professionals.filter(p => p.active);
    box.innerHTML = `<p class="hint" style="margin:0 0 14px">A equipe BOUT vê só título, área, urgência e resumo para encaminhar. Detalhes, mensagens e arquivos ficam entre a empresa e o profissional.</p>
      ${L.queue.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Empresa</th><th>Solicitação</th><th>Área</th><th>Status</th><th>Profissional</th></tr></thead><tbody>${L.queue.map(r => `<tr>
          <td>${esc(r.company)}</td><td><b style="font-weight:600">nº ${r.number} · ${esc(r.title)}</b><div class="hint">${esc(r.summary)}</div><div class="hint">urgência ${esc(r.urgency_label.toLowerCase())} · ${fmtDateTime(r.created_at)}</div></td><td>${esc(r.area_label)}</td><td>${badge(r.status_label, ST_TONE[r.status])}</td>
          <td>${['requested', 'assigned', 'proposal'].includes(r.status) && act.length ? `<select class="select" data-asg="${r.id}" style="height:32px">${opts([['', r.professional ? r.professional : 'Escolher…'], ...act.map(p => [p.id, `${p.name} (${p.areas.join(', ')})`])], '')}</select>` : esc(r.professional || '—')}</td></tr>`).join('')}</tbody></table></div>`
      : empty('scale', 'Nenhuma solicitação', 'As solicitações das empresas aparecem aqui para encaminhamento.')}
      ${!act.length ? `<p class="hint dn" style="margin-top:12px">Cadastre profissionais na aba Profissionais para poder encaminhar.</p>` : ''}`;
    $$('[data-asg]', box).forEach(s => s.onchange = async () => { if (!s.value) return; try { await post(`/admin/legal/requests/${s.dataset.asg}/assign`, { professional_id: s.value }); toast('Solicitação encaminhada', { tone: 'success' }); show(); } catch (x) { toastError(x); s.value = ''; } });
  }
  function pros() {
    box.innerHTML = `<div class="row" style="margin-bottom:12px"><span class="hint grow">Só advogados com inscrição ativa na OAB. Confira a inscrição no Cadastro Nacional dos Advogados antes de cadastrar.</span><button class="btn primary sm" data-pnew>${icon('plus')}Cadastrar profissional</button></div>
      ${L.professionals.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Nome</th><th>OAB</th><th>Áreas</th><th>E-mail da conta</th><th></th></tr></thead><tbody>${L.professionals.map(p => `<tr><td><b style="font-weight:600">${esc(p.name)}</b> ${p.active ? '' : badge('Inativo', 'neutral')}</td><td>${esc(p.oab)}</td><td>${esc(p.areas.join(', '))}</td><td>${esc(p.email)}</td>
          <td class="r"><button class="btn secondary sm" data-ped="${p.id}">Editar</button><button class="btn ghost sm" data-pon="${p.id}" data-v="${p.active ? 0 : 1}">${p.active ? 'Desativar' : 'Ativar'}</button></td></tr>`).join('')}</tbody></table></div>`
      : empty('badge-check', 'Nenhum profissional cadastrado', 'O profissional cria uma conta no BOUT e você cadastra aqui pelo e-mail dele, com a OAB.')}`;
    $('[data-pnew]', box).onclick = () => proForm();
    $$('[data-ped]', box).forEach(b => b.onclick = () => proForm(L.professionals.find(p => p.id === b.dataset.ped)));
    $$('[data-pon]', box).forEach(b => b.onclick = async () => { try { await put('/admin/legal/professionals/' + b.dataset.pon, { active: b.dataset.v === '1' }); show(); } catch (x) { toastError(x); } });
  }
  function proForm(p) {
    const on = new Set(p ? p.area_keys : []);
    const m = modal({ title: p ? 'Editar profissional' : 'Cadastrar profissional', size: 'lg', body: `<form id="oF" class="form-grid" novalidate>
        ${p ? '' : '<label class="field full"><span>E-mail da conta BOUT do profissional</span><input class="input" type="email" name="email" maxlength="160"></label>'}
        <label class="field full"><span>Nome</span><input class="input" name="name" maxlength="120" value="${esc(p ? p.name : '')}"></label>
        <label class="field"><span>Número da OAB</span><input class="input" name="oab_number" maxlength="20" value="${esc(p ? p.oab_number : '')}"></label>
        <label class="field"><span>UF</span><select class="select" name="oab_uf">${opts(L.ufs.map(u => [u, u]), p ? p.oab_uf : 'SP')}</select></label>
        <div class="field full"><span>Áreas de atuação</span><div class="chips">${Object.entries(L.areas).map(([k, t]) => `<label class="check" style="margin-right:12px"><input type="checkbox" value="${k}" ${on.has(k) ? 'checked' : ''}> ${esc(t)}</label>`).join('')}</div></div>
        <label class="field full"><span>Apresentação (opcional)</span><textarea class="textarea" name="bio" maxlength="1000" rows="3">${esc(p && p.bio ? p.bio : '')}</textarea></label></form>`,
      actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn primary" data-ok>Salvar</button>' });
    $('[data-ok]', m.el).onclick = async ev => {
      const f = $('#oF', m.el), b = { ...Object.fromEntries(new FormData(f).entries()), areas: $$('.chips input:checked', m.el).map(i => i.value) }, btn = ev.currentTarget; busy(btn, true);
      try { p ? await put('/admin/legal/professionals/' + p.id, b) : await post('/admin/legal/professionals', b); m.close(); toast('Profissional salvo', { tone: 'success' }); show(); }
      catch (x) { toastError(x); busy(btn, false); }
    };
  }

  await show();
  if (!PRO && query.get('novo') === '1' && L && L.can && L.can.manage) newReq();
  if (query.get('id') && L) openReq(query.get('id'));
}
