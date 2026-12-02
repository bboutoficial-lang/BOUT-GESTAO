// BOUT IA: conversa em português sobre os dados reais da empresa (só o que a pessoa pode ver), com créditos mensais.
import { get, post } from '../api.js';
import { $, esc, icon, empty, errorBox, skeleton, toastError, fmtRel, fmtInt } from '../ui.js';

const TOOL_LABEL = { resumo_empresa: 'resumo da empresa', buscar_clientes: 'clientes', listar_tarefas: 'tarefas', meu_dia: 'Meu Dia', calcular: 'cálculo' };
const SUGGESTIONS = [
  ['tasks', 'Quais tarefas estão atrasadas?'],
  ['my_day', 'O que eu tenho para hoje?'],
  ['customers', 'Quantos clientes novos tivemos este mês?'],
  [null, 'Se eu vendo por R$ 150 e o custo é R$ 90, qual é a minha margem?'],
  [null, 'Como está a empresa este mês?'],
];

// Texto da IA → HTML seguro (escapa tudo e só depois aplica negrito, listas e quebras de linha)
function fmt(text) {
  const lines = esc(text).split('\n');
  let html = '', list = false;
  for (const raw of lines) {
    const l = raw.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
    const m = /^\s*(?:[-*•]|\d+[.)])\s+(.*)$/.exec(l);
    if (m) { if (!list) { html += '<ul>'; list = true; } html += `<li>${m[1]}</li>`; continue; }
    if (list) { html += '</ul>'; list = false; }
    html += l.trim() ? `<p>${l}</p>` : '';
  }
  return html + (list ? '</ul>' : '');
}

export default async function render({ root, app, route }) {
  let S = null, conv = null, msgs = [];
  root.innerHTML = `<div class="ph"><div><h2>${esc(app.label(route))}</h2><p>Pergunte em português. As respostas usam só os dados que você pode ver no BOUT Business, e as contas são feitas pelo sistema.</p></div>
    <div class="actions"><span class="hint" id="cr"></span><button class="btn secondary" id="newC">${icon('plus')}Nova conversa</button></div></div><div id="ai">${skeleton(4)}</div>`;
  const box = $('#ai', root);

  const credLine = c => `${fmtInt(c.left)} de ${fmtInt(c.limit)} perguntas este mês`;
  function paint() {
    $('#cr', root).textContent = S ? credLine(S.credits) : '';
    if (!S.configured) { box.innerHTML = empty('sparkles', 'A BOUT IA ainda não foi configurada', 'A equipe BOUT precisa concluir a ligação com o serviço de IA. Assim que estiver pronta, ela aparece aqui.'); return; }
    const out = S.credits.left <= 0;
    const sugg = SUGGESTIONS.filter(([m]) => !m || app.moduleActive(m)).map(([, q]) => q);
    box.innerHTML = `<div class="ai-wrap">
      <aside class="card ai-side hm"><div class="card-h">${icon('history')}<h3>Conversas</h3></div>
        ${S.conversations.length ? S.conversations.map(c => `<button class="pop-item ai-conv ${conv === c.id ? 'on' : ''}" data-c="${c.id}"><span class="grow" style="text-align:left">${esc(c.title)}</span><span class="hint">${fmtRel(c.updated_at)}</span></button>`).join('') : '<p class="hint">Suas conversas aparecem aqui.</p>'}</aside>
      <section class="card ai-chat">
        <div class="ai-msgs" id="msgs" aria-live="polite">${msgs.length ? msgs.map(m => `<div class="ai-m ${m.role}">${m.role === 'assistant' ? `<span class="ai-av">${icon('sparkles')}</span>` : ''}<div class="ai-b">${m.role === 'assistant' ? fmt(m.content) : `<p>${esc(m.content)}</p>`}${m.tools_used && m.tools_used.length ? `<div class="hint ai-src">Consultou: ${m.tools_used.map(t => TOOL_LABEL[t] || t).join(', ')}</div>` : ''}</div></div>`).join('')
          : `<div class="ai-empty">${icon('sparkles')}<b>Como posso ajudar?</b><div class="ai-sugg">${sugg.map(q => `<button class="chip" data-q="${esc(q)}">${esc(q)}</button>`).join('')}</div></div>`}</div>
        ${out ? `<div class="callout warning">${icon('alert-triangle')}<span>Os créditos da BOUT IA deste mês acabaram. Eles renovam em ${esc(S.credits.renews)}.${app.can('billing.manage') ? ' Planos maiores têm mais perguntas por mês.' : ''}</span>${app.can('billing.manage') ? '<a class="btn secondary sm" href="#/configuracoes/plano">Ver planos</a>' : ''}</div>` : ''}
        <form class="ai-form" id="f"><textarea class="input" name="q" rows="2" maxlength="2000" placeholder="Ex.: quais tarefas vencem esta semana?" ${out ? 'disabled' : ''} required></textarea>
          <button class="btn primary" id="send" ${out ? 'disabled' : ''}>${icon('arrow-up')}<span class="hm">Perguntar</span></button></form>
        <p class="hint" style="margin:0">Cada pergunta respondida usa 1 crédito. Se der erro, nenhum crédito é usado.</p>
      </section></div>`;
    const list = $('#msgs', box); list.scrollTop = list.scrollHeight;
    box.querySelectorAll('[data-c]').forEach(b => b.onclick = () => openConv(b.dataset.c));
    box.querySelectorAll('[data-q]').forEach(b => b.onclick = () => ask(b.dataset.q));
    const f = $('#f', box);
    f.onsubmit = e => { e.preventDefault(); const q = f.q.value.trim(); if (q) ask(q); };
    f.q.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); f.requestSubmit(); } };
    if (!out) f.q.focus();
  }

  async function load() {
    try { S = await get('/ai'); paint(); }
    catch (e) { box.innerHTML = errorBox(e); $('[data-retry]', box).onclick = load; }
  }
  async function openConv(id) {
    try { const c = await get(`/ai/conversations/${id}`); conv = c.id; msgs = c.messages; paint(); } catch (e) { toastError(e); }
  }
  let sending = false;
  async function ask(q) {
    if (sending) return; sending = true; let failed = false;
    msgs = [...msgs, { role: 'user', content: q }];
    paint();
    const list = $('#msgs', box);
    list.insertAdjacentHTML('beforeend', `<div class="ai-m assistant" id="typing"><span class="ai-av">${icon('sparkles')}</span><div class="ai-b"><span class="ai-dots"><i></i><i></i><i></i></span></div></div>`);
    list.scrollTop = list.scrollHeight;
    const f = $('#f', box); f.q.disabled = true; $('#send', box).disabled = true;
    try {
      const r = await post('/ai/ask', { question: q, conversationId: conv || undefined });
      conv = r.conversationId; msgs = [...msgs, r.message]; S.credits = r.credits;
      S = { ...S, conversations: (await get('/ai')).conversations };
    } catch (e) {
      msgs = msgs.slice(0, -1); toastError(e); failed = true;
      if (e.status === 402) { try { S = await get('/ai'); } catch (_) {} }
    }
    sending = false; paint();
    if (failed) { const ta = $('#f textarea', box); if (ta && !ta.disabled) ta.value = q; }
  }
  $('#newC', root).onclick = () => { conv = null; msgs = []; if (S) paint(); };
  load();
}
