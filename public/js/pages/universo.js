// Universo BOUT: central dos serviços da BOUT (Consulting, Academy, Live, Legal e Accounting), com
// #/universo/servicos (Meus serviços e solicitações) e #/universo/beneficios (Benefícios da minha assinatura).
// Cada card leva à página que já existe; nada aqui guarda dados próprios. Card bloqueado explica o motivo e
// só vira link quando há algo a fazer (ativar em Módulos ou ver os planos).
import { get } from '../api.js';
import { $, esc, icon, empty, errorBox, skeleton, badge } from '../ui.js';
import { usageHtml } from './plano.js';

const dm = x => x ? `${x.slice(8, 10)}/${x.slice(5, 7)}` : '';
const dmy = x => x ? `${x.slice(8, 10)}/${x.slice(5, 7)}/${x.slice(0, 4)}` : '';
const hm = x => x && x.length > 11 ? x.slice(11, 16) : '';
const brl = c => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const back = '<a class="btn ghost sm" href="#/universo" style="margin-bottom:12px">' + icon('chevron-left') + 'Universo BOUT</a>';

export default async function render({ root, rest, query, app }) {
  const sub = rest && rest[0];
  if (sub === 'servicos') return myServices(root, query);
  if (sub === 'beneficios') return myBenefits(root);
  root.innerHTML = `<div class="ph"><div><h2>Universo BOUT</h2><p>Tudo o que sua empresa precisa para evoluir.</p></div></div><div id="uv">${skeleton(4)}</div>`;
  const box = $('#uv', root);
  try {
    const U = await get('/universe');
    box.innerHTML = `<div class="uv-grid">${U.services.map(s => card(s, U)).join('')}</div>
      <div class="uv-links">
        <a class="uv-link" href="#/universo/servicos"><span class="uv-ic sm">${icon('folder')}</span><span class="grow"><b>Meus serviços e solicitações</b><small>Consultorias, solicitações, orçamentos, documentos e pagamentos</small></span>${icon('arrow-up-right')}</a>
        <a class="uv-link" href="#/universo/beneficios"><span class="uv-ic sm">${icon('badge-check')}</span><span class="grow"><b>Benefícios da minha assinatura</b><small>${U.plan ? esc(U.plan.name) + ' · o' : 'O'} que seu plano inclui em cada serviço</small></span>${icon('arrow-up-right')}</a>
      </div>`;
  } catch (e) { box.innerHTML = errorBox(e); const r = $('[data-retry]', box); if (r) r.onclick = () => render({ root, rest, query, app }); }
}

function card(s, U) {
  const live = s.key === 'live' && U.live_now;
  let status = '', cta = '', href = null;
  if (s.state === 'ok') {
    href = '#/' + s.path; cta = 'Abrir';
    const i = s.info || {};
    if (s.key === 'consulting') status = i.next ? `Próxima reunião: ${dm(i.next.starts_at)} às ${hm(i.next.starts_at)} · ${esc(i.next.mode_label)}` : i.requested ? `${i.requested} pedido(s) aguardando agendamento` : i.quota ? `${esc(i.quota.label)}${i.quota.left != null ? ` · ${i.quota.left} disponível(is)` : ''}` : '';
    if (s.key === 'academy') status = i.continue ? `Continuar: ${esc(i.continue.title)}` : i.started ? `${i.completed} de ${i.started} curso(s) concluído(s)` : 'Comece seu primeiro curso';
    if (s.key === 'live') status = i.live ? `<span class="live-dot"></span><b>Ao vivo agora:</b> ${esc(i.live.title)}` : i.next ? `Próxima: ${esc(i.next.title)} · ${dm(i.next.starts_at)} às ${hm(i.next.starts_at)}` : 'Nenhuma live agendada no momento';
    if (s.key === 'legal') status = i.open ? `${i.open} solicitação(ões) em aberto${i.proposals ? ` · ${i.proposals} proposta(s) para decidir` : ''}` : 'Nenhuma solicitação em aberto';
    if (s.key === 'accounting') status = i.linked ? `Seu contador: ${esc(i.professional || '')}` : i.pending ? 'Aguardando o contador aceitar' : i.proposals ? `${i.proposals} orçamento(s) para decidir` : 'Conecte seu contador ou peça um orçamento';
    if (live) cta = 'Assistir agora';
  } else if (s.state === 'off') {
    status = 'Está no seu plano, mas o módulo está desligado.';
    if (U.can_modules) { href = '#/modulos'; cta = 'Ativar em Módulos'; } else cta = 'Peça ao responsável para ativar';
  } else if (s.state === 'plan') {
    status = `Disponível no plano ${esc(s.min_plan || '')}.`;
    if (U.can_billing) { href = '#/configuracoes/plano'; cta = 'Ver planos'; } else cta = 'Fale com o responsável pela assinatura';
  } else { status = 'Sua empresa tem este serviço, mas seu acesso não foi liberado.'; cta = 'Peça acesso ao responsável'; }
  const inner = `<div class="row" style="gap:12px;align-items:center"><span class="uv-ic">${icon(s.icon)}</span>${live ? '<span class="badge destructive" style="margin-left:auto"><span class="live-dot" style="background:currentColor"></span> AO VIVO</span>' : s.state !== 'ok' ? `<span style="margin-left:auto">${badge(s.state === 'plan' ? (s.min_plan || '').replace('BOUT ', '') : s.state === 'off' ? 'Desligado' : 'Sem acesso', s.state === 'plan' ? 'warning' : 'neutral')}</span>` : ''}</div>
    <h3>${esc(s.name)}</h3><p>${esc(s.text)}</p>${status ? `<span class="uv-st">${status}</span>` : ''}<span class="uv-cta">${esc(cta)}${href ? icon('arrow-up-right') : ''}</span>`;
  return href ? `<a class="uv-card${s.state === 'ok' ? '' : ' dim'}${live ? ' live' : ''}" href="${href}">${inner}</a>` : `<div class="uv-card dim">${inner}</div>`;
}

/* ---------- Meus serviços e solicitações ---------- */
const TABS = [['contracted', 'Serviços contratados', 'badge-check'], ['consulting', 'Consultorias', 'handshake'], ['requests', 'Solicitações', 'inbox'], ['quotes', 'Orçamentos', 'file-text'], ['documents', 'Documentos', 'folder'], ['payments', 'Pagamentos', 'wallet']];
const EMPTY = { contracted: 'Nenhum serviço contratado ainda.', consulting: 'Nenhuma consultoria ainda. Peça uma reunião em BOUT Consulting.', requests: 'Nenhuma solicitação ainda.', quotes: 'Nenhum orçamento ou proposta ainda.', documents: 'Nenhum documento ou relatório entregue ainda.', payments: 'Nenhum valor combinado ainda.' };
async function myServices(root, query) {
  const tab = TABS.some(t => t[0] === query.get('aba')) ? query.get('aba') : 'contracted';
  root.innerHTML = `${back}<div class="ph"><div><h2>Meus serviços e solicitações</h2><p>Tudo o que sua empresa pediu ou contratou na BOUT, em um lugar só. Clique para abrir na área de origem.</p></div></div><div id="ms">${skeleton(5)}</div>`;
  const box = $('#ms', root);
  try {
    const R = await get('/universe/services');
    const rows = R[tab] || [];
    box.innerHTML = `<div class="seg fin-tabs" style="margin-bottom:16px">${TABS.map(([k, t, ic]) => `<a href="#/universo/servicos?aba=${k}" class="${k === tab ? 'on' : ''}">${icon(ic)}${t}${R[k] && R[k].length ? ` <span class="hint">${R[k].length}</span>` : ''}</a>`).join('')}</div>
      ${tab === 'payments' ? `<div class="callout" style="margin-bottom:12px">${icon('info')}<span>A BOUT não cobra por esses serviços. Os honorários são combinados e pagos direto ao profissional; aqui ficam só os valores acordados.</span></div>` : ''}
      ${rows.length ? `<div class="card" style="padding:4px 16px">${rows.map(r => `<a class="uv-row" href="${esc(r.href)}"><span class="grow"><span class="hint">${esc(r.area)}</span><b>${esc(r.title)}</b>${r.sub ? `<small>${esc(r.sub)}</small>` : ''}</span>
          ${r.amount_cents != null ? `<span class="num">${brl(r.amount_cents)}${r.period ? `<span class="hint">/${esc(r.period)}</span>` : ''}</span>` : ''}${r.status ? badge(r.status, r.tone) : ''}<span class="hint num" style="min-width:76px;text-align:right">${dmy(r.date)}</span></a>`).join('')}</div>`
        : empty(TABS.find(t => t[0] === tab)[2], EMPTY[tab])}`;
  } catch (e) { box.innerHTML = errorBox(e, false); }
}

/* ---------- Benefícios da minha assinatura ---------- */
async function myBenefits(root) {
  root.innerHTML = `${back}<div class="ph"><div><h2>Benefícios da minha assinatura</h2><p>O que seu plano inclui em cada serviço da BOUT e quanto você já usou.</p></div></div><div id="mb">${skeleton(5)}</div>`;
  const box = $('#mb', root);
  try {
    const B = await get('/universe/benefits');
    box.innerHTML = `<section class="card" style="margin-bottom:16px"><div class="card-h" style="flex-wrap:wrap;gap:8px">${icon('badge-check')}<h3>${B.plan ? esc(B.plan.name) : 'Sem plano ativo'}</h3><span class="grow"></span>${B.can_billing ? `<a class="btn secondary sm" href="#/configuracoes/plano">${B.next_plan ? 'Conhecer o ' + esc(B.next_plan) : 'Plano e pagamentos'}</a>` : ''}</div>
        ${B.benefits.length ? `<ul class="uv-ben">${B.benefits.map(b => `<li>${icon('check')}<span>${esc(b)}</span></li>`).join('')}</ul>` : '<p class="hint" style="margin:0">Nenhum benefício cadastrado para o plano.</p>'}</section>
      <div class="uv-grid" style="margin-bottom:16px">${B.included.map(s => `<div class="uv-card${s.state === 'ok' ? '' : ' dim'}" style="min-height:0"><div class="row" style="gap:12px;align-items:center"><span class="uv-ic">${icon(s.icon)}</span><h3>${esc(s.name)}</h3></div>
        <span class="uv-st">${s.state === 'plan' ? `Disponível no plano ${esc(s.min_plan || '')}` : esc(s.detail || '')}</span>${s.state === 'off' ? '<span class="hint">Incluído no plano; o módulo está desligado.</span>' : s.state === 'noperm' ? '<span class="hint">Incluído; peça acesso ao responsável.</span>' : ''}</div>`).join('')}</div>
      ${B.usage && B.usage.length ? `<section class="card"><div class="card-h">${icon('pie-chart')}<h3>Uso do plano</h3></div>${usageHtml(B.usage)}</section>` : ''}`;
  } catch (e) { box.innerHTML = errorBox(e, false); }
}
