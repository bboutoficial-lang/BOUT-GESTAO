// Conheça a BOUT: a apresentação dentro do app (história, expansão e segmentos atendidos).
// Os números vêm do catálogo lançado; os segmentos seguem "minha seleção" da pessoa ou o oficial.
// Editar e compartilhar ficam na página pública /apresentacao.
import { get } from '../api.js';
import { esc, icon, toast, skeleton, errorBox } from '../ui.js';

const HISTORY = [
  ['2023 • A origem', 'A Bueno Outlet Unique Trends nasceu como marca de roupas. Foi daí que veio o nome BOUT.'],
  ['2026 • A retomada', 'Em setembro, a BOUT retomou suas atividades e reuniu e-commerce, consultoria empresarial e marketing na mesma operação.'],
  ['Hoje • O sistema', 'Com o BOUT Empresarial, cada negócio organiza o trabalho de acordo com sua atividade. Na oficina, o atendimento começa pelo veículo. Na consultoria, começa pela reunião com o cliente.'],
];
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const nkey = v => String(v).replace(/\s+/g, ' ').trim().normalize('NFD').replace(/[̀-ͯ]/g, '').toLocaleLowerCase('pt-BR');

function view(d) {
  const l = d.mine || d.official, hidden = new Set(l.hidden || []), all = new Set(), vis = new Map();
  for (const p of d.profiles) {
    const g = l.groups[p.key]; all.add(nkey(g));
    if (hidden.has(p.key)) continue;
    if (!vis.has(g)) vis.set(g, []); vis.get(g).push(p.name);
  }
  const ix = g => { const i = l.order.indexOf(g); return i < 0 ? l.order.length : i; };
  const n = d.profiles.length;
  return { n, segs: all.size, list: [...vis].sort((a, b) => ix(a[0]) - ix(b[0]) || a[0].localeCompare(b[0], 'pt-BR')), partial: hidden.size > 0, shown: n - hidden.size, left: Math.max(0, d.goal.profiles - n) };
}

export default async function render({ root }) {
  root.innerHTML = `<div class="ph"><div><h2>Conheça a BOUT</h2><p>De onde viemos, quem atendemos hoje e a nossa meta de expansão.</p></div>
    <div class="actions"><a class="btn secondary" href="/apresentacao" target="_blank" rel="noopener">${icon('edit')}Editar segmentos</a><button class="btn primary" type="button" id="cbLink">${icon('link')}Copiar link da apresentação</button></div></div>
    <div id="cbB">${skeleton(5)}</div>`;
  root.querySelector('#cbLink').onclick = () => navigator.clipboard.writeText(location.origin + '/apresentacao').then(() => toast('Link copiado', { tone: 'success' }), () => toast('Não foi possível copiar. O endereço é ' + location.origin + '/apresentacao'));
  const box = root.querySelector('#cbB');
  let d;
  try { d = await get('/apresentacao'); }
  catch (e) { box.innerHTML = errorBox(e); box.querySelector('[data-retry]').onclick = () => render({ root }); return; }
  const v = view(d), pct = Math.min(100, v.n / d.goal.profiles * 100);
  box.innerHTML = `
    <section class="card" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,280px),1fr));padding:0;overflow:hidden;margin-bottom:16px">
      <div style="padding:clamp(20px,4vw,40px)"><div class="hint" style="text-transform:uppercase;letter-spacing:.12em;font-weight:700">Nossa história</div>
        <h3 style="font-size:clamp(30px,4.4vw,52px);line-height:1;letter-spacing:-.05em;margin:14px 0">Do comércio<br>à gestão.</h3>
        <p style="color:var(--muted-foreground);max-width:560px;margin:0">A BOUT começou vendendo roupas. Hoje, levamos a experiência do balcão, do e-commerce e do atendimento a clientes para a consultoria, o marketing e o desenvolvimento de sistemas.</p></div>
      <div style="background:var(--primary);display:grid;place-items:center;min-height:200px"><img src="/img/bout-simbolo.webp" alt="Símbolo da BOUT" style="width:100%;max-width:320px;height:auto"></div>
    </section>
    <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr));margin-bottom:16px">
      ${HISTORY.map(([t, p]) => `<section class="card"><b style="font-size:15px">${esc(t)}</b><p class="hint" style="font-size:13.5px;margin:6px 0 0">${esc(p)}</p></section>`).join('')}
    </div>
    <section class="card" style="margin-bottom:16px"><div class="card-h">${icon('trending-up')}<h3>Nossa expansão</h3></div>
      <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(min(100%,200px),1fr))">
        <div class="kpi"><div class="l">Hoje</div><div class="v num">${v.n}</div><div class="d">${v.n === 1 ? 'perfil' : 'perfis'} em ${plural(v.segs, 'segmento', 'segmentos')}</div></div>
        <div class="kpi"><div class="l">Meta • ${esc(d.goal.label)}</div><div class="v num">${d.goal.profiles}</div><div class="d">perfis profissionais e de negócios</div></div></div>
      <div role="progressbar" aria-label="Progresso até a meta" aria-valuemin="0" aria-valuemax="${d.goal.profiles}" aria-valuenow="${v.n}" style="height:8px;border-radius:5px;background:var(--muted);overflow:hidden;margin:16px 0 8px"><i style="display:block;height:100%;width:${pct.toFixed(2)}%;background:${v.left ? 'var(--foreground)' : 'var(--primary)'}"></i></div>
      <p class="hint" style="font-size:13.5px;margin:0">${v.left ? `${v.left === 1 ? 'Falta 1 perfil' : `Faltam ${v.left} perfis`} para chegar à meta.` : `Meta de ${d.goal.profiles} perfis alcançada.`}</p>
    </section>
    <section class="card"><div class="card-h">${icon('grid')}<h3>${plural(v.list.length, 'segmento atendido', 'segmentos atendidos')}</h3>${v.partial ? `<span class="badge">Minha seleção: ${plural(v.shown, 'perfil', 'perfis')} de ${v.n}</span>` : ''}</div>
      <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(min(100%,230px),1fr));gap:0 20px">
        ${v.list.map(([g, ns]) => `<div style="padding:12px 0;border-top:1px solid var(--border)"><b style="font-weight:600">${esc(g)}</b><div class="hint" style="font-size:13.5px;margin-top:3px">${esc(ns.join(' · '))}</div></div>`).join('')}
      </div>
      <p class="hint" style="margin:12px 0 0">Também há a opção “Outros segmentos” para quem precisa de uma configuração geral.</p>
    </section>`;
}
