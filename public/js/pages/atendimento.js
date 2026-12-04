// BOUT Inbox: central de atendimento. Conversas (WhatsApp Business oficial ou registro manual), responsável,
// status, etiquetas, respostas rápidas, anotações internas, histórico do contato, indicadores e configuração
// (conexão do WhatsApp com as chaves da própria empresa, distribuição, etiquetas e respostas rápidas).
import { get, post, put } from '../api.js';
import { $, $$, esc, icon, empty, errorBox, skeleton, modal, toast, toastError, busy, opts, badge, fmtDateTime, fmtRel, confirmDialog, localToday } from '../ui.js';

const ST_TONE = { open: 'warning', pending: 'accent', resolved: 'success' };
const DELIV = { sent: 'enviada', delivered: 'entregue', read: 'lida', failed: 'falhou', recorded: 'registrada (não enviada pelo BOUT)', received: '' };
const TONE_LABEL = { neutral: 'Cinza', accent: 'Destaque', success: 'Verde', warning: 'Amarelo', destructive: 'Vermelho' };
const nl = s => esc(s).replace(/\n/g, '<br>');
const phone = h => (h && /^\d+$/.test(h) ? '+' + h : h || '');
const canal = c => (c.origin === 'instagram' ? 'Instagram' : 'WhatsApp');

export default async function render({ root, query, app, route }) {
  const st = { tab: ['conversas', 'ia', 'indicadores', 'configurar'].includes(query.get('aba')) ? query.get('aba') : 'conversas', status: '', who: ['mine', 'unassigned'].includes(query.get('quem')) ? query.get('quem') : '', tag: '', q: '', cur: query.get('c') || null, mode: 'reply' };
  let A;
  // Volta do login do Instagram
  if (query.get('ig')) { toast('Instagram conectado: @' + query.get('ig'), { tone: 'success' }); history.replaceState(null, '', '#/atendimento?aba=configurar'); }
  else if (query.get('ig_erro')) { toast(query.get('ig_erro'), { tone: 'error', timeout: 9000 }); history.replaceState(null, '', '#/atendimento?aba=configurar'); }
  // Volta do login do WhatsApp Business
  if (query.get('wa')) { toast('WhatsApp conectado: ' + query.get('wa'), { tone: 'success' }); history.replaceState(null, '', '#/atendimento?aba=configurar'); }
  else if (query.get('wa_erro')) { toast(query.get('wa_erro'), { tone: 'error', timeout: 9000 }); history.replaceState(null, '', '#/atendimento?aba=configurar'); }
  root.innerHTML = `<div class="ph"><div><h2>${esc(app.label(route))}</h2><p>Todas as conversas com clientes em um lugar: WhatsApp oficial, Direct do Instagram e atendimentos por telefone, presencial ou e-mail.</p></div><div class="row" style="gap:8px" id="ibxAct"></div></div>
    <div class="seg fin-tabs" style="margin-bottom:18px" id="ibxTabs"></div><div id="ibxB">${skeleton(6)}</div>`;
  const box = $('#ibxB', root);
  async function load() { A = await get('/inbox'); }
  function tabs() {
    const T = [['conversas', 'inbox', 'Conversas'], ['ia', 'sparkles', 'Funcionário IA'], ['indicadores', 'bar-chart', 'Indicadores'], ...(A.can.manage ? [['configurar', 'settings', 'Configurar']] : [])];
    $('#ibxTabs', root).innerHTML = T.map(([k, ic, t]) => `<button data-tab="${k}" class="${st.tab === k ? 'on' : ''}">${icon(ic)}${t}</button>`).join('');
    $$('[data-tab]', root).forEach(b => b.onclick = () => { st.tab = b.dataset.tab; tabs(); show(); });
    $('#ibxAct', root).innerHTML = A.can.reply ? `<button class="btn primary" id="ibxNew">${icon('plus')}Registrar atendimento</button>` : '';
    const n = $('#ibxNew', root); if (n) n.onclick = newConv;
  }
  async function show() {
    box.innerHTML = skeleton(6);
    try { await load(); tabs(); await ({ conversas, ia, indicadores, configurar })[st.tab](); }
    catch (e) { box.innerHTML = errorBox(e); const r = $('[data-retry]', box); if (r) r.onclick = show; }
  }

  /* ----- funcionário IA (WhatsApp) ----- */
  async function ia() {
    const m = await import('./atendimento-ia.js');
    await m.default({ box, can: A.can, onGoConfig: A.can.manage ? () => { st.tab = 'configurar'; tabs(); show(); } : null });
  }

  /* ----- conversas ----- */
  async function conversas() {
    const active = A.channels.filter(c => c.status === 'active');
    box.innerHTML = `${!active.length ? `<div class="card" style="padding:12px 16px;margin-bottom:14px"><div class="row" style="gap:10px;align-items:center;flex-wrap:wrap">${icon('info')}<span class="grow">WhatsApp ainda não conectado: por enquanto, registre aqui os atendimentos feitos por telefone, presencial ou e-mail. Nada é enviado ao cliente pelo BOUT.</span>${A.can.manage ? '<button class="btn secondary sm" data-go-cfg>Conectar WhatsApp</button>' : ''}</div></div>` : ''}
      <div class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:12px;align-items:center">
        <div class="seg" id="fSt">${[['', 'Em andamento'], ['open', 'Aguardando resposta'], ['pending', 'Aguardando cliente'], ['resolved', 'Resolvidas'], ['all', 'Todas']].map(([k, t]) => `<button data-st="${k}" class="${st.status === k ? 'on' : ''}">${t}</button>`).join('')}</div>
        <select class="select" id="fWho" style="width:auto">${opts([['', 'Todos os responsáveis'], ['mine', 'Comigo'], ['unassigned', 'Sem responsável']], st.who)}</select>
        ${A.tags.length ? `<select class="select" id="fTag" style="width:auto">${opts([['', 'Todas as etiquetas'], ...A.tags.map(t => [t.id, t.name])], st.tag)}</select>` : ''}
        <input class="input grow" id="fQ" style="min-width:180px" placeholder="Buscar por nome, telefone ou assunto" value="${esc(st.q)}" aria-label="Buscar">
      </div>
      <div class="ibx"><div class="card ibx-list" id="cList">${skeleton(5)}</div><div class="card" id="cView" style="padding:16px"></div></div>`;
    const cfg = $('[data-go-cfg]', box); if (cfg) cfg.onclick = () => { st.tab = 'configurar'; tabs(); show(); };
    $$('[data-st]', box).forEach(b => b.onclick = () => { st.status = b.dataset.st; $$('[data-st]', box).forEach(x => x.classList.toggle('on', x === b)); list(); });
    $('#fWho', box).onchange = e => { st.who = e.target.value; list(); };
    const ft = $('#fTag', box); if (ft) ft.onchange = e => { st.tag = e.target.value; list(); };
    let tm; $('#fQ', box).oninput = e => { clearTimeout(tm); tm = setTimeout(() => { st.q = e.target.value.trim(); list(); }, 300); };
    await list();
    if (st.cur) open(st.cur); else viewEmpty();
  }
  const viewEmpty = () => { const v = $('#cView', box); if (v) v.innerHTML = empty('inbox', 'Escolha uma conversa', 'As mensagens novas do WhatsApp e do Instagram aparecem aqui sozinhas. Outros atendimentos podem ser registrados no botão "Registrar atendimento".'); };
  async function list(silent) {
    const L = $('#cList', box); if (!L) return;
    const p = new URLSearchParams(); if (st.status) p.set('status', st.status); if (st.who) p.set('who', st.who); if (st.tag) p.set('tag', st.tag); if (st.q) p.set('q', st.q);
    try {
      const r = await get('/inbox/conversations?' + p);
      L.innerHTML = r.rows.length ? r.rows.map(c => `<button class="ibx-it ${c.id === st.cur ? 'on' : ''}" data-c="${c.id}"><span class="t1"><span class="grow" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(c.contact_name)}</span>${c.unread ? badge(String(c.unread), 'destructive') : ''}<span class="hint" style="font-weight:400">${fmtRel(c.last_message_at)}</span></span>
          <p>${c.origin === 'whatsapp' ? '' : c.origin === 'instagram' ? icon('instagram') + ' ' : `[${esc(c.origin_label)}] `}${esc(c.last_preview || c.subject || '')}</p>
          <div class="chips" style="margin-top:6px">${badge(c.status_label, ST_TONE[c.status])}${c.assignee ? `<span class="hint" style="display:inline-flex;gap:4px;align-items:center">${icon('user')}${esc(c.assignee)}</span>` : '<span class="hint dn">sem responsável</span>'}${c.tags.map(t => badge(t.name, t.tone)).join('')}</div></button>`).join('')
        : empty('inbox', st.status === 'resolved' ? 'Nenhuma conversa resolvida' : 'Nenhuma conversa aqui', 'Mude os filtros ou registre um atendimento.');
      $$('[data-c]', L).forEach(b => b.onclick = () => open(b.dataset.c));
    } catch (e) { if (!silent) L.innerHTML = errorBox(e, false); }
  }

  async function open(id) {
    st.cur = id; $$('[data-c]', box).forEach(x => x.classList.toggle('on', x.dataset.c === id));
    const v = $('#cView', box); if (!v) return;
    let r; try { r = await get('/inbox/conversations/' + id); } catch (e) { v.innerHTML = errorBox(e, false); return; }
    const c = r.conversation, R = A.can.reply, wa = !!c.channel_id, mine = c.assignee_user_id === app.S.boot.user.id;
    v.innerHTML = `<div>
        <div><h3 style="margin:0;font-size:17px">${esc(c.contact_name)}</h3>
          <p class="hint" style="margin:4px 0 0">${esc(c.origin_label)}${c.channel_name ? ' · ' + esc(c.channel_name) : ''}${c.contact_handle && c.origin !== 'instagram' ? ' · ' + esc(phone(c.contact_handle)) : ''}${c.subject ? ' · ' + esc(c.subject) : ''}${c.customer ? ` · cliente: <a href="#/clientes?id=${c.customer_id}">${esc(c.customer)}</a>` : ''}</p>
          <div class="chips" style="margin-top:8px">${badge(c.status_label, ST_TONE[c.status])}${wa && A.agent ? (c.ai_paused ? badge('IA pausada', 'neutral') : badge('IA atendendo', 'success')) : ''}${c.tags.map(t => badge(t.name, t.tone)).join('')}</div>
          ${wa && A.agent && c.ai_paused && c.ai_note ? `<p class="hint" style="margin:6px 0 0">${icon('sparkles')} ${esc(c.ai_note)}</p>` : ''}</div>
        ${R ? `<div class="row" style="gap:6px;flex-wrap:wrap;margin-top:12px">
          ${!mine ? `<button class="btn secondary sm" data-take>${icon('user')}Assumir</button>` : ''}
          ${wa && A.agent ? `<button class="btn secondary sm" data-ai="${c.ai_paused ? 0 : 1}">${icon('sparkles')}${c.ai_paused ? 'Devolver para a IA' : 'Pausar IA'}</button>` : ''}
          <select class="select" data-as style="width:auto;height:32px" aria-label="Responsável">${opts([['', 'Sem responsável'], ...A.users.map(u => [u.id, u.name])], c.assignee_user_id)}</select>
          <select class="select" data-stt style="width:auto;height:32px" aria-label="Status">${opts(Object.entries(A.statuses), c.status)}</select>
          ${A.tags.length ? `<button class="btn secondary sm" data-tags>${icon('layers')}Etiquetas</button>` : ''}
          ${A.can.customers ? `<button class="btn secondary sm" data-cust>${icon('users')}${c.customer_id ? 'Trocar cliente' : 'Vincular cliente'}</button>` : ''}
          <button class="btn ghost sm" data-arch aria-label="Arquivar conversa">${icon('archive')}</button></div>` : ''}</div>
      ${!wa ? `<p class="hint" style="margin:12px 0 0">${icon('info')} Atendimento registrado manualmente: as respostas ficam só no histórico, o BOUT não envia nada ao cliente.</p>`
        : c.channel_status !== 'active' ? `<p class="hint dn" style="margin:12px 0 0">${icon('alert-triangle')} O ${canal(c)} desta conversa está desconectado. Conecte de novo em Configurar para responder.</p>`
        : !c.can_send ? `<p class="hint dn" style="margin:12px 0 0">${icon('clock')} Já passaram 24 horas da última mensagem do cliente. Pelas regras do ${canal(c)}, só dá para responder quando ele escrever de novo.</p>`
        : `<p class="hint" style="margin:12px 0 0">${icon('clock')} Pode responder pelo ${canal(c)} até ${fmtDateTime(c.window_ends_at)}.</p>`}
      <div class="ibx-thr" id="thr" style="margin-top:12px">${r.messages.map(m => m.direction === 'event' ? `<div class="ibx-ev">${esc(m.body)} · ${fmtDateTime(m.created_at)}</div>`
        : `<div class="ibx-b ${m.direction}"><span class="hint">${m.direction === 'note' ? `${icon('sticky-note')} Anotação interna de ${esc(m.author || '—')}` : m.direction === 'in' ? esc(c.contact_name) + (m.delivery === 'recorded' ? ' (registrado por ' + esc(m.author || '—') + ')' : '') : m.by_ai ? `${icon('sparkles')} Funcionário IA` : esc(m.author || '—')} · ${fmtDateTime(m.created_at)}${m.direction === 'out' && DELIV[m.delivery] ? ` · <span class="${m.delivery === 'failed' ? 'dn' : ''}">${DELIV[m.delivery]}${m.error ? ': ' + esc(m.error) : ''}</span>` : ''}</span>${nl(m.body)}</div>`).join('')}</div>
      ${R ? `<div style="margin-top:12px"><div class="row" style="gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:8px">
          <div class="seg" id="mode"><button data-m="reply" class="${st.mode === 'reply' ? 'on' : ''}">${icon('mail')}${wa ? 'Responder' : 'Registrar resposta'}</button><button data-m="note" class="${st.mode === 'note' ? 'on' : ''}">${icon('sticky-note')}Anotação interna</button></div>
          ${A.quick_replies.length ? `<select class="select" id="qr" style="width:auto;height:32px" aria-label="Resposta rápida">${opts([['', 'Resposta rápida…'], ...A.quick_replies.map(q => [q.id, '/' + q.shortcut])], '')}</select>` : ''}</div>
        <div class="row" style="gap:8px;align-items:flex-end"><label class="field grow" style="margin:0"><textarea class="textarea" id="msg" rows="3" maxlength="4000" aria-label="Mensagem"></textarea></label><button class="btn primary" id="snd"></button></div></div>` : ''}
      ${r.history.length ? `<div style="margin-top:16px"><b style="font-size:13.5px">Outros atendimentos deste contato</b><div class="list" style="margin-top:6px">${r.history.map(h => `<a href="#" data-h="${h.id}"><span class="t1">${esc(h.subject || h.last_preview || 'Atendimento')}</span><span class="hint">${esc(h.status_label)}</span><b class="num">${fmtDateTime(h.created_at)}</b></a>`).join('')}</div></div>` : ''}`;
    const thr = $('#thr', v); thr.scrollTop = thr.scrollHeight;
    $$('[data-h]', v).forEach(a => a.onclick = e => { e.preventDefault(); open(a.dataset.h); });
    if (c.unread) list(true);
    if (!R) return;
    const upd = async (b, msg) => { try { await put('/inbox/conversations/' + c.id, b); if (msg) toast(msg, { tone: 'success' }); await open(c.id); list(true); } catch (x) { toastError(x); } };
    const aib = $('[data-ai]', v); if (aib) aib.onclick = async () => {
      const paused = aib.dataset.ai === '1';
      try { await put(`/inbox/conversations/${c.id}/ai`, { paused }); toast(paused ? 'Funcionário IA pausado nesta conversa' : 'Conversa devolvida para o funcionário IA', { tone: 'success' }); await open(c.id); list(true); } catch (x) { toastError(x); }
    };
    const tk = $('[data-take]', v); if (tk) tk.onclick = () => upd({ assignee_user_id: app.S.boot.user.id }, 'Você assumiu o atendimento');
    $('[data-as]', v).onchange = e => upd({ assignee_user_id: e.target.value || null }, 'Responsável alterado');
    $('[data-stt]', v).onchange = e => upd({ status: e.target.value }, e.target.value === 'resolved' ? 'Atendimento resolvido' : 'Status alterado');
    $('[data-arch]', v).onclick = async () => { if (!await confirmDialog({ title: 'Arquivar conversa?', message: 'Ela sai da central. O histórico continua guardado.', confirm: 'Arquivar' })) return; await upd({ archive: true }, 'Conversa arquivada'); st.cur = null; viewEmpty(); };
    const tg = $('[data-tags]', v); if (tg) tg.onclick = () => {
      const on = new Set(c.tags.map(t => t.id));
      const m = modal({ title: 'Etiquetas', body: `<div class="stack">${A.tags.map(t => `<label class="check"><input type="checkbox" value="${t.id}" ${on.has(t.id) ? 'checked' : ''}> ${badge(t.name, t.tone)}</label>`).join('')}</div>`,
        actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn primary" data-ok>Salvar</button>' });
      $('[data-ok]', m.el).onclick = async () => { await upd({ tags: $$('input:checked', m.el).map(i => i.value) }); m.close(); };
    };
    const cu = $('[data-cust]', v); if (cu) cu.onclick = () => pickCustomer(c, id2 => upd({ customer_id: id2 }, id2 ? 'Cliente vinculado' : 'Vínculo removido'));
    const msg = $('#msg', v), snd = $('#snd', v);
    const mode = () => {
      const note = st.mode === 'note', blocked = !note && wa && !c.can_send;
      snd.textContent = note ? 'Salvar anotação' : wa ? 'Enviar pelo ' + canal(c) : 'Registrar resposta';
      msg.placeholder = note ? 'Só a equipe vê. O cliente não recebe.' : wa ? 'Mensagem para o cliente' : 'O que foi respondido ao cliente (fica só registrado)';
      snd.disabled = blocked; msg.disabled = blocked;
      $$('[data-m]', v).forEach(x => x.classList.toggle('on', x.dataset.m === st.mode));
    };
    $$('[data-m]', v).forEach(b => b.onclick = () => { st.mode = b.dataset.m; mode(); });
    mode();
    const q = $('#qr', v); if (q) q.onchange = () => { const it = A.quick_replies.find(x => x.id === q.value); if (it) { msg.value = (msg.value ? msg.value + '\n' : '') + it.body; msg.focus(); } q.value = ''; };
    msg.onkeydown = e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) snd.click(); };
    snd.onclick = async ev => {
      const btn = ev.currentTarget, body = msg.value.trim(); if (!body) return;
      busy(btn, true);
      try { await post(`/inbox/conversations/${c.id}/messages`, { kind: st.mode, body }); msg.value = ''; await open(c.id); list(true); }
      catch (x) { toastError(x); busy(btn, false); }
    };
  }

  function pickCustomer(c, done) {
    const m = modal({ title: 'Vincular a um cliente', body: `<input class="input" id="cq" placeholder="Buscar cliente por nome, telefone ou e-mail" value="${esc(c.contact_handle && !c.contact_handle.includes('@') ? c.contact_handle.slice(-8) : c.contact_handle || '')}"><div class="list" id="cr" style="margin-top:10px"></div>`,
      actions: `${c.customer_id ? '<button class="btn ghost" data-un>Remover vínculo</button>' : ''}<button class="btn secondary" data-close>Voltar</button>` });
    const srch = async () => { try { const r = await get('/customers?q=' + encodeURIComponent($('#cq', m.el).value.trim())); $('#cr', m.el).innerHTML = r.rows.length ? r.rows.map(x => `<a href="#" data-pk="${x.id}"><span class="t1">${esc(x.name)}</span><span class="hint">${esc(x.phone || x.email || '')}</span></a>`).join('') : empty('users', 'Nenhum cliente encontrado', 'Cadastre o cliente em Clientes e volte aqui.'); $$('[data-pk]', m.el).forEach(a => a.onclick = e => { e.preventDefault(); m.close(); done(a.dataset.pk); }); } catch (x) { toastError(x); } };
    let tm; $('#cq', m.el).oninput = () => { clearTimeout(tm); tm = setTimeout(srch, 300); }; srch();
    const un = $('[data-un]', m.el); if (un) un.onclick = () => { m.close(); done(null); };
  }

  function newConv() {
    const m = modal({ title: 'Registrar atendimento', body: `<form id="nF" class="form-grid" novalidate>
        <p class="hint full" style="margin:0">Para atendimentos feitos por telefone, presencial ou e-mail. Fica no histórico da central; o BOUT não envia nada ao cliente. Conversas do WhatsApp chegam sozinhas quando o número está conectado.</p>
        <label class="field"><span>Origem</span><select class="select" name="origin">${opts([['phone', 'Telefone'], ['in_person', 'Presencial'], ['email', 'E-mail (registro)'], ['other', 'Outro']], 'phone')}</select></label>
        <label class="field"><span>Responsável</span><select class="select" name="assignee_user_id">${opts([['', A.settings.distribution === 'round_robin' ? 'Rodízio automático' : 'Eu mesmo'], ...A.users.map(u => [u.id, u.name])], '')}</select></label>
        <label class="field"><span>Nome do contato</span><input class="input" name="contact_name" maxlength="120" required></label>
        <label class="field"><span>Telefone ou e-mail</span><input class="input" name="contact_handle" maxlength="160"></label>
        <label class="field full"><span>Assunto</span><input class="input" name="subject" maxlength="160"></label>
        <label class="field full"><span>O que o cliente pediu</span><textarea class="textarea" name="body" maxlength="4000" rows="4" required></textarea></label></form>`,
      actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn primary" data-ok>Registrar</button>' });
    const f = $('#nF', m.el);
    $('[data-ok]', m.el).onclick = async ev => {
      const btn = ev.currentTarget; busy(btn, true);
      try { const r = await post('/inbox/conversations', Object.fromEntries(new FormData(f).entries())); m.close(); toast('Atendimento registrado', { tone: 'success' }); st.tab = 'conversas'; st.cur = r.id; st.status = ''; tabs(); show(); }
      catch (x) { toastError(x); busy(btn, false); }
    };
  }

  /* ----- indicadores ----- */
  async function indicadores() {
    const t = localToday(); st.de = st.de || t.slice(0, 8) + '01'; st.ate = st.ate || t;
    const r = await get(`/inbox/report?de=${st.de}&ate=${st.ate}`), S = A.summary;
    const mm = v => (v === null ? '—' : v < 60 ? `${v} min` : v < 1440 ? `${Math.floor(v / 60)} h ${v % 60} min` : `${Math.round(v / 144) / 10} dias`);
    const k = (l, v, d = '') => `<div class="card" style="padding:14px 16px"><div class="hint">${l}</div><div class="num" style="font-size:24px;font-weight:650;margin-top:4px">${v}</div>${d ? `<div class="hint" style="margin-top:2px">${d}</div>` : ''}</div>`;
    const tbl = (head, rows) => rows.length ? `<div class="table-wrap"><table class="t"><thead><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>` : empty('bar-chart', 'Sem dados no período');
    box.innerHTML = `<div class="grid g4" style="margin-bottom:16px">${k('Aguardando resposta', S.open)}${k('Aguardando cliente', S.pending)}${k('Sem responsável', S.unassigned)}${k('Resolvidas hoje', S.resolved_today)}</div>
      <div class="row" style="gap:8px;align-items:flex-end;flex-wrap:wrap;margin-bottom:14px"><label class="field" style="margin:0"><span>De</span><input class="input" type="date" id="rDe" value="${st.de}"></label><label class="field" style="margin:0"><span>Até</span><input class="input" type="date" id="rAte" value="${st.ate}"></label><button class="btn secondary" id="rGo">Atualizar</button></div>
      <div class="grid g4" style="margin-bottom:16px">${k('Conversas no período', r.conversations, `${r.resolved} resolvida(s)`)}${k('Primeira resposta (média)', mm(r.first_response_min))}${k('Tempo até resolver (média)', mm(r.resolution_min))}${k('Mensagens', (r.messages.received || 0) + ' recebidas', `${r.messages.answered || 0} respostas · ${r.messages.notes || 0} anotações`)}</div>
      <div class="stack">
        <div class="card"><h3 style="font-size:15px;margin:0 0 10px">Por atendente</h3>${tbl(['Atendente', 'Conversas', 'Resolvidas', 'Primeira resposta'], r.by_agent.map(a => `<tr><td>${esc(a.agent)}</td><td class="num">${a.conversations}</td><td class="num">${a.resolved}</td><td class="num">${mm(a.frt)}</td></tr>`))}</div>
        <div class="card"><h3 style="font-size:15px;margin:0 0 10px">Por origem e etiqueta</h3>${tbl(['Origem', 'Conversas'], r.by_origin.map(o => `<tr><td>${esc(o.label)}</td><td class="num">${o.conversations}</td></tr>`))}
          ${r.by_tag.length ? `<div class="chips" style="margin-top:12px">${r.by_tag.map(x => `${badge(x.name, x.tone)}<span class="num hint">${x.conversations}</span>`).join(' ')}</div>` : ''}</div></div>`;
    $('#rGo', box).onclick = () => { const de = $('#rDe', box).value, ate = $('#rAte', box).value; if (!de || !ate) return; st.de = de; st.ate = ate; indicadores().catch(toastError); };
  }

  /* ----- configurar ----- */
  async function configurar() {
    const S = A.settings, ag = new Set(S.agents), WA = A.channels.filter(c => c.kind === 'whatsapp'), IGC = A.channels.filter(c => c.kind === 'instagram'), IGS = A.instagram, WAL = A.whatsapp_login || {};
    box.innerHTML = `<div class="stack">
      <div class="card"><div class="row" style="gap:10px;align-items:center;flex-wrap:wrap"><h3 style="font-size:15px;margin:0" class="grow">WhatsApp Business oficial</h3>
          ${WAL.configured ? `<button class="btn primary sm" data-wal>${icon('message-circle')}${WA.length ? 'Conectar outro número' : 'Entrar com o Facebook'}</button>` : ''}<button class="btn ${WAL.configured ? 'secondary' : 'primary'} sm" data-wa>${icon('plus')}${WAL.configured ? 'Colar os dados do número' : 'Conectar número'}</button></div>
        <p class="hint" style="margin:6px 0 12px">${WAL.configured ? 'Clique em <b>Entrar com o Facebook</b>, entre na conta da empresa e escolha a conta do WhatsApp Business e o número: o BOUT conecta sozinho e liga o recebimento das mensagens. Nenhuma senha passa pelo BOUT.' : 'Usa a API oficial da Meta (WhatsApp Cloud API) com o número e as chaves da sua empresa.'} As chaves ficam guardadas criptografadas e ninguém consegue vê-las depois.</p>
        ${WA.length ? `<div class="list">${WA.map(c => `<div class="row" style="gap:8px;align-items:center;flex-wrap:wrap;padding:8px 0;border-bottom:1px solid var(--border)">${icon('inbox')}<b class="grow" style="font-weight:600">${esc(c.name)} <span class="hint">${esc(c.display_phone || '')}</span></b>
            ${badge(c.status === 'active' ? 'Conectado' : 'Com erro', c.status === 'active' ? 'success' : 'destructive')}${c.last_error ? `<span class="hint dn">${esc(c.last_error)}</span>` : ''}
            <button class="btn secondary sm" data-test="${c.id}">Testar</button><button class="btn secondary sm" data-key="${c.id}">Editar</button><button class="btn ghost sm" data-off="${c.id}">Desconectar</button></div>`).join('')}</div>`
          : empty('inbox', 'Nenhum número conectado', 'Conecte o WhatsApp Business para receber e responder mensagens aqui.')}
        <details style="margin-top:12px"><summary style="cursor:pointer;font-weight:600">Como conectar (passo a passo)</summary><ol class="hint" style="margin:8px 0 0;padding-left:18px;line-height:1.7">
          <li>No <b>Meta for Developers</b>, crie um aplicativo do tipo Empresa e adicione o produto <b>WhatsApp</b> com o número da empresa.</li>
          <li>Em WhatsApp › Configuração da API, copie a <b>Identificação do número de telefone</b> e a <b>Identificação da conta do WhatsApp Business</b>.</li>
          <li>No Gerenciador de Negócios, crie um <b>usuário do sistema</b> e gere um <b>token permanente</b> com as permissões whatsapp_business_messaging e whatsapp_business_management.</li>
          <li>Em Configurações do app › Básico, copie a <b>Chave secreta do aplicativo</b>.</li>
          <li>Em WhatsApp › Configuração › Webhook, cole o endereço <code>${esc(A.webhook.url)}</code>, o token de verificação da BOUT e assine o campo <b>messages</b>.${A.webhook.verify_token_set ? '' : ' <span class="dn">O token de verificação ainda não está configurado no servidor (WA_VERIFY_TOKEN).</span>'}</li>
          <li>Clique em <b>Conectar número</b> aqui e cole os dados. O BOUT confere com a Meta antes de salvar.</li></ol></details></div>
      <div class="card"><div class="row" style="gap:10px;align-items:center;flex-wrap:wrap"><h3 style="font-size:15px;margin:0" class="grow">Instagram Direct</h3>${IGS.configured && !IGC.length ? `<button class="btn primary sm" data-ig>${icon('instagram')}Conectar Instagram</button>` : ''}</div>
        <p class="hint" style="margin:6px 0 12px">As mensagens do Direct chegam aqui e o funcionário IA responde, como no WhatsApp. A conta precisa ser <b>Profissional</b> (Comercial ou Criador de conteúdo). Você entra com o Facebook ou o Instagram e escolhe a conta da empresa; o BOUT não vê a sua senha.</p>
        ${IGC.length ? `<div class="list">${IGC.map(c => `<div class="row" style="gap:8px;align-items:center;flex-wrap:wrap;padding:8px 0;border-bottom:1px solid var(--border)">${icon('instagram')}<b class="grow" style="font-weight:600">${esc(c.display_phone || c.name)}</b>
            ${badge(c.status === 'active' ? 'Conectado' : 'Com erro', c.status === 'active' ? 'success' : 'destructive')}${c.last_error ? `<span class="hint dn">${esc(c.last_error)}</span>` : ''}
            <button class="btn secondary sm" data-test="${c.id}">Testar</button><button class="btn secondary sm" data-ig>Conectar de novo</button><button class="btn ghost sm" data-off="${c.id}">Desconectar</button></div>`).join('')}</div>`
          : IGS.configured ? empty('instagram', 'Nenhum Instagram conectado', 'Clique em Conectar Instagram e entre na conta da empresa.')
          : `<p class="hint" style="margin:0">${icon('info')} A conexão com o Instagram está sendo ativada pela BOUT. Assim que estiver pronta, o botão <b>Conectar Instagram</b> aparece aqui.</p>`}</div>
      <div class="card"><h3 style="font-size:15px;margin:0 0 6px">Distribuição das conversas novas</h3><p class="hint" style="margin:0 0 10px">No rodízio, cada conversa nova vai para o próximo atendente da lista. No manual, fica sem responsável até alguém assumir.</p>
        <div class="row" style="gap:16px;flex-wrap:wrap;margin-bottom:10px"><label class="check"><input type="radio" name="dist" value="manual" ${S.distribution === 'manual' ? 'checked' : ''}> Manual</label><label class="check"><input type="radio" name="dist" value="round_robin" ${S.distribution === 'round_robin' ? 'checked' : ''}> Rodízio entre atendentes</label></div>
        <div class="chips" id="agents">${A.users.map(u => `<label class="check" style="margin-right:12px"><input type="checkbox" value="${u.id}" ${ag.has(u.id) ? 'checked' : ''}> ${esc(u.name)}</label>`).join('')}</div>
        <button class="btn primary sm" id="saveDist" style="margin-top:12px">Salvar distribuição</button></div>
      <div class="card"><div class="row" style="gap:10px;align-items:center"><h3 style="font-size:15px;margin:0" class="grow">Etiquetas</h3><button class="btn secondary sm" data-tag-new>${icon('plus')}Nova etiqueta</button></div>
        ${A.tags.length ? `<div class="chips" style="margin-top:10px">${A.tags.map(t => `<button class="btn ghost sm" data-tag="${t.id}" title="Editar">${badge(t.name, t.tone)}</button>`).join('')}</div>` : `<p class="hint" style="margin:8px 0 0">Ex.: Orçamento, Reclamação, Pós-venda. Servem para filtrar e medir os atendimentos.</p>`}</div>
      <div class="card"><div class="row" style="gap:10px;align-items:center"><h3 style="font-size:15px;margin:0" class="grow">Respostas rápidas</h3><button class="btn secondary sm" data-qr-new>${icon('plus')}Nova resposta</button></div>
        ${A.quick_replies.length ? `<div class="list" style="margin-top:8px">${A.quick_replies.map(q => `<a href="#" data-qr="${q.id}"><span class="t1">/${esc(q.shortcut)}</span><span class="hint" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(q.body)}</span></a>`).join('')}</div>` : `<p class="hint" style="margin:8px 0 0">Textos prontos para inserir na conversa (horário de funcionamento, endereço, formas de pagamento…).</p>`}</div></div>`;
    $('[data-wa]', box).onclick = () => waForm();
    const wal = $('[data-wal]', box); if (wal) wal.onclick = async ev => { const btn = ev.currentTarget; busy(btn, true); try { const r = await post('/inbox/whatsapp/connect', {}); location.href = r.url; } catch (x) { toastError(x); busy(btn, false); } };
    $$('[data-ig]', box).forEach(b => b.onclick = async ev => { const btn = ev.currentTarget; busy(btn, true); try { const r = await post('/inbox/instagram/connect', {}); location.href = r.url; } catch (x) { toastError(x); busy(btn, false); } });
    $$('[data-key]', box).forEach(b => b.onclick = () => waForm(A.channels.find(c => c.id === b.dataset.key)));
    $$('[data-test]', box).forEach(b => b.onclick = async ev => { const btn = ev.currentTarget; busy(btn, true); try { const r = await put('/inbox/channels/' + b.dataset.test, { test: true }); toast('Conexão funcionando: ' + r.display_phone, { tone: 'success' }); } catch (x) { toastError(x); } show(); });
    $$('[data-off]', box).forEach(b => b.onclick = async () => { if (!await confirmDialog({ title: 'Desconectar este número?', message: 'O BOUT para de receber e enviar mensagens por ele. As conversas e o histórico continuam guardados.', confirm: 'Desconectar', tone: 'danger' })) return; try { await put('/inbox/channels/' + b.dataset.off, { archive: true }); toast('Número desconectado'); show(); } catch (x) { toastError(x); } });
    $('#saveDist', box).onclick = async ev => { const btn = ev.currentTarget; busy(btn, true); try { await put('/inbox/settings', { distribution: $('input[name=dist]:checked', box).value, agents: $$('#agents input:checked', box).map(i => i.value) }); toast('Distribuição salva', { tone: 'success' }); show(); } catch (x) { toastError(x); busy(btn, false); } };
    $('[data-tag-new]', box).onclick = () => tagForm();
    $$('[data-tag]', box).forEach(b => b.onclick = () => tagForm(A.tags.find(t => t.id === b.dataset.tag)));
    $('[data-qr-new]', box).onclick = () => qrForm();
    $$('[data-qr]', box).forEach(a => a.onclick = e => { e.preventDefault(); qrForm(A.quick_replies.find(q => q.id === a.dataset.qr)); });
  }
  function waForm(ch) {
    const keep = ch ? ' placeholder="Em branco, mantém a atual"' : '';
    const m = modal({ title: ch ? `Editar canal: ${ch.name}` : 'Conectar WhatsApp Business', body: `<form id="wF" class="form-grid" novalidate autocomplete="off">
        <p class="hint full" style="margin:0">${ch ? 'Para trocar de número (ex.: do número de teste para o oficial), informe as novas identificações. Deixe as chaves em branco para manter as já salvas.' : 'Cole os dados do painel da Meta (veja o passo a passo em Configurar).'} Depois de salvas, as chaves não aparecem mais na tela.</p>
        <label class="field"><span>Nome do canal</span><input class="input" name="name" maxlength="80" value="${esc(ch ? ch.name : 'WhatsApp')}"></label>
        <label class="field"><span>Identificação do número de telefone</span><input class="input num" name="phone_number_id" inputmode="numeric" maxlength="40" value="${esc(ch ? ch.phone_number_id : '')}"></label>
        <label class="field full"><span>Identificação da conta do WhatsApp Business (opcional)</span><input class="input num" name="waba_id" inputmode="numeric" maxlength="40" value="${esc(ch && ch.waba_id ? ch.waba_id : '')}"></label>
        <label class="field full"><span>Token de acesso permanente</span><input class="input" type="password" name="access_token" maxlength="1000" autocomplete="new-password"${keep}></label>
        <label class="field full"><span>Chave secreta do aplicativo (App Secret)</span><input class="input" type="password" name="app_secret" maxlength="200" autocomplete="new-password"${keep}></label></form>`,
      actions: `<button class="btn secondary" data-close>Voltar</button><button class="btn primary" data-ok>${ch ? 'Salvar' : 'Conectar'}</button>` });
    const f = $('#wF', m.el);
    $('[data-ok]', m.el).onclick = async ev => {
      const btn = ev.currentTarget, b = Object.fromEntries(new FormData(f).entries()); busy(btn, true);
      try { const r = ch ? await put('/inbox/channels/' + ch.id, b) : await post('/inbox/channels', b); m.close(); toast('WhatsApp conectado: ' + r.display_phone, { tone: 'success' }); show(); }
      catch (x) { toastError(x); busy(btn, false); }
    };
  }
  function tagForm(t) {
    const m = modal({ title: t ? 'Editar etiqueta' : 'Nova etiqueta', body: `<form id="tF" class="form-grid" novalidate><label class="field"><span>Nome</span><input class="input" name="name" maxlength="40" value="${esc(t ? t.name : '')}"></label>
        <label class="field"><span>Cor</span><select class="select" name="tone">${opts(A.tones.map(k => [k, TONE_LABEL[k] || k]), t ? t.tone : 'neutral')}</select></label></form>`,
      actions: `${t ? '<button class="btn ghost" data-ar>Arquivar</button>' : ''}<button class="btn secondary" data-close>Voltar</button><button class="btn primary" data-ok>Salvar</button>` });
    const f = $('#tF', m.el), done = () => { m.close(); show(); };
    $('[data-ok]', m.el).onclick = async ev => { const btn = ev.currentTarget; busy(btn, true); try { const b = { name: f.name.value, tone: f.tone.value }; t ? await put('/inbox/tags/' + t.id, b) : await post('/inbox/tags', b); done(); } catch (x) { toastError(x); busy(btn, false); } };
    const ar = $('[data-ar]', m.el); if (ar) ar.onclick = async () => { try { await put('/inbox/tags/' + t.id, { archive: true }); done(); } catch (x) { toastError(x); } };
  }
  function qrForm(q) {
    const m = modal({ title: q ? 'Editar resposta rápida' : 'Nova resposta rápida', body: `<form id="qF" class="form-grid" novalidate><label class="field full"><span>Atalho</span><input class="input" name="shortcut" maxlength="30" placeholder="horario" value="${esc(q ? q.shortcut : '')}"></label>
        <label class="field full"><span>Texto</span><textarea class="textarea" name="body" maxlength="2000" rows="5">${esc(q ? q.body : '')}</textarea></label></form>`,
      actions: `${q ? '<button class="btn ghost" data-ar>Arquivar</button>' : ''}<button class="btn secondary" data-close>Voltar</button><button class="btn primary" data-ok>Salvar</button>` });
    const f = $('#qF', m.el), done = () => { m.close(); show(); };
    $('[data-ok]', m.el).onclick = async ev => { const btn = ev.currentTarget; busy(btn, true); try { const b = { shortcut: f.shortcut.value.replace(/^\//, ''), body: f.body.value }; q ? await put('/inbox/quick-replies/' + q.id, b) : await post('/inbox/quick-replies', b); done(); } catch (x) { toastError(x); busy(btn, false); } };
    const ar = $('[data-ar]', m.el); if (ar) ar.onclick = async () => { try { await put('/inbox/quick-replies/' + q.id, { archive: true }); done(); } catch (x) { toastError(x); } };
  }

  // Atualiza a lista e a conversa aberta a cada 20 s enquanto a página está na tela (mensagens novas do WhatsApp)
  const timer = setInterval(() => {
    if (!document.body.contains(root) || !location.hash.startsWith('#/atendimento')) { clearInterval(timer); return; }
    if (st.tab !== 'conversas' || document.querySelector('.modal-backdrop, dialog[open]')) return;
    const typing = $('#msg', box); if (typing && typing.value) { list(true); return; }
    list(true); if (st.cur) open(st.cur);
  }, 20000);
  await show();
  if (query.get('novo') === '1' && A && A.can.reply) newConv();
}
