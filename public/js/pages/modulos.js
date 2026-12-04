// BOUT Modules: central de funcionalidades (loja interna).
// Aqui ficam só os módulos que servem a qualquer profissão (Agenda, Documentos, Projetos, Automações, Relatórios...).
// Os de cada profissão (Saúde, Barbearia, Estética, Personal, Pet, Restaurante) vêm com o perfil da empresa.
import { get, post, put } from '../api.js';
import { $, esc, icon, empty, errorBox, skeleton, toast, toastError, confirmDialog, modal, badge, fmtDateTime } from '../ui.js';
import { limitsHtml, usageHtml } from './plano.js';

const brl = c => (c == null ? 'Sob consulta' : (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));

export default async function render({ root, app }) {
  const { can } = app;
  let tab = 'all', mods = [];
  root.innerHTML = `<div class="ph"><div><h2>Módulos</h2><p>Recursos que servem a qualquer profissão. Ative só o que a sua empresa usa: ao desativar, os dados ficam guardados e voltam quando reativar.</p></div><a class="btn secondary" href="#/profissoes">${icon('layers')}Profissões</a></div>
    <div class="toolbar"><div class="seg" role="group" aria-label="Filtro">${[['all', 'Todos'], ['active', 'Ativos'], ['available', 'Disponíveis'], ['planned', 'Em desenvolvimento'], ['plans', 'Planos']].map(([k, t]) => `<button data-t="${k}" class="${k === tab ? 'on' : ''}">${t}</button>`).join('')}</div></div>
    <div class="callout" style="margin-bottom:16px">${icon('info')}<span>Os recursos da sua profissão (por exemplo Saúde, Barbearia, Estética, Personal, Pet e Restaurante) já vêm com o perfil da empresa. Para ver o que vem em cada profissão, tirar o que não usa ou pegar de outras profissões, abra <a href="#/profissoes" style="color:var(--primary-text);font-weight:600">Profissões</a>.</span></div>
    <div id="rec"></div><div id="box">${skeleton(4)}</div>`;

  // Configuração do app recomendada pela consultoria BOUT (montada no painel BOUT): a empresa vê aqui, aplica ou volta à anterior.
  // Aplicar ativa o recomendado e desativa o resto sem apagar dados; depois tudo continua podendo ser ligado ou desligado abaixo.
  const names = L => L.map(m => esc(m.name)).join(', ');
  async function rec() {
    const el = $('#rec', root);
    if (!el || !can('consulting.view') || !can('modules.manage')) return;
    let r; try { r = await get('/consulting/setups'); } catch (_) { el.innerHTML = ''; return; }
    const L = r.rows.filter(s => s.status === 'sent' || s.can_revert);
    el.innerHTML = L.map(s => {
      const p = s.preview, changes = p.enable.length + p.disable.length;
      return `<div class="card" style="margin-bottom:14px"><div class="card-h">${icon('sliders')}<h3>Configuração recomendada pela consultoria BOUT</h3>${badge(s.status_label, s.status === 'applied' ? 'success' : 'accent')}</div>
        <p style="margin:0 0 6px"><b>${esc(s.title)}</b></p>${s.note ? `<p class="hint" style="margin:0 0 8px;white-space:pre-line">${esc(s.note)}</p>` : ''}
        ${s.status === 'sent' ? `<div class="callout" style="margin-bottom:10px">${icon('info')}<div>${changes ? `Ao aplicar: ${p.enable.length ? `<b>ativa</b> ${names(p.enable)}` : ''}${p.enable.length && p.disable.length ? '; ' : ''}${p.disable.length ? `<b>desativa</b> ${names(p.disable)} (os dados ficam guardados)` : ''}.` : 'Seu app já está igual a esta recomendação.'}${p.out_of_plan.length ? ` <b>Fora do seu plano</b>: ${names(p.out_of_plan)}. Esses não são ativados e nada é cobrado.` : ''} O plano e a mensalidade não mudam.</div></div>` : ''}
        <div class="row" style="gap:8px;flex-wrap:wrap;align-items:center"><span class="hint grow">${s.status === 'applied' ? `Aplicada em ${fmtDateTime(s.applied_at)}${s.applied_by_name ? ' por ' + esc(s.applied_by_name) : ''}. Ajuste qualquer módulo abaixo quando quiser.` : 'Depois de aplicar, qualquer módulo continua podendo ser ativado ou desativado abaixo.'}</span>
          ${s.can_revert ? `<button class="btn secondary sm" data-srv="${s.id}">${icon('rotate-ccw')}Voltar à configuração anterior</button>` : ''}
          ${s.status === 'sent' && changes ? `<button class="btn primary sm" data-sap="${s.id}">Aplicar configuração</button>` : ''}</div></div>`;
    }).join('');
    el.querySelectorAll('[data-sap]').forEach(b => b.onclick = async () => {
      const p = L.find(x => x.id === b.dataset.sap).preview;
      const msg = `${p.enable.length ? `<b>Ativa:</b> ${names(p.enable)}<br>` : ''}${p.disable.length ? `<b>Desativa:</b> ${names(p.disable)}<br>` : ''}<br>Os dados dos módulos desativados ficam guardados. Dá para voltar à configuração anterior ou mudar qualquer módulo aqui.`;
      if (!await confirmDialog({ title: 'Aplicar configuração?', message: msg, confirm: 'Aplicar' })) return;
      b.disabled = true;
      try { await post(`/consulting/setups/${b.dataset.sap}/apply`, {}); toast('Configuração aplicada', { tone: 'success' }); await app.refresh(false); await load(); rec(); } catch (x) { toastError(x); b.disabled = false; }
    });
    el.querySelectorAll('[data-srv]').forEach(b => b.onclick = async () => {
      if (!await confirmDialog({ title: 'Voltar à configuração anterior?', message: 'Os módulos e nomes do menu voltam a ficar como estavam antes de aplicar esta recomendação. Nenhum dado é apagado.', confirm: 'Voltar' })) return;
      b.disabled = true;
      try { await post(`/consulting/setups/${b.dataset.srv}/revert`, {}); toast('Configuração anterior restaurada', { tone: 'success' }); await app.refresh(false); await load(); rec(); } catch (x) { toastError(x); b.disabled = false; }
    });
  }

  const statusBadge = m => m.alwaysOn ? badge('Sempre ativo', 'neutral') : m.active ? badge('Ativo', 'success') : m.status === 'planned' ? badge('Em desenvolvimento', 'muted') : !m.inPlan ? badge('Fora do plano', 'warning') : badge('Disponível', 'accent');
  const nameOf = k => (mods.find(m => m.key === k) || {}).name || k;

  function card(m) {
    const toggle = m.status === 'available' && !m.alwaysOn && can('modules.manage') && (m.inPlan || m.active);
    return `<article class="card mod ${m.active ? 'on' : ''}">
      <div class="mod-h"><span class="mod-ic">${icon(m.icon)}</span><div class="grow"><b>${esc(m.label || m.name)}</b>${m.label ? `<span class="hint">${esc(m.name)}</span>` : `<span class="hint">${esc(m.category)}</span>`}</div>${statusBadge(m)}</div>
      <p>${esc(m.description)}</p>
      <ul>${m.features.map(f => `<li>${esc(f)}</li>`).join('')}</ul>
      ${m.dependsOn.length ? `<div class="chips"><span class="hint">Depende de:</span>${m.dependsOn.map(k => badge(nameOf(k))).join('')}</div>` : ''}
      ${m.requiredBy.length ? `<div class="chips"><span class="hint">Usado por:</span>${m.requiredBy.slice(0, 4).map(k => badge(nameOf(k))).join('')}${m.requiredBy.length > 4 ? `<span class="badge" title="${esc(m.requiredBy.slice(4).map(nameOf).join(', '))}">+${m.requiredBy.length - 4}</span>` : ''}</div>` : ''}
      <div class="mod-f"><span class="grow">${m.minPlan ? `A partir do ${esc(m.minPlan)}` : ''}</span>
        ${can('modules.manage') || can('settings.appearance') ? `<button class="btn ghost sm" data-rename="${m.key}" title="Renomear no menu">${icon('edit')}Nome</button>` : ''}
        ${toggle ? `<label class="switch" title="${m.active ? 'Desativar' : 'Ativar'}"><input type="checkbox" data-toggle="${m.key}" ${m.active ? 'checked' : ''} aria-label="${m.active ? 'Desativar' : 'Ativar'} ${esc(m.name)}"><i></i></label>` : ''}
      </div></article>`;
  }

  async function plans() {
    const box = $('#box', root);
    try {
      const r = await get('/plans');
      const use = usageHtml(r.usage);
      box.innerHTML = `${use ? `<section class="card stack" style="margin-bottom:16px"><div class="card-h" style="margin:0">${icon('activity')}<h3>Uso do seu plano</h3></div>${use}</section>` : ''}<div class="grid g4">${r.plans.map(p => `<article class="card mod ${r.current && r.current.plan_id === p.id ? 'on' : ''}"><div class="mod-h"><div class="grow"><b>${esc(p.name)}</b><span class="hint">${p.price_cents == null ? 'Valor personalizado' : 'por mês'}</span></div>${r.current && r.current.plan_id === p.id ? badge('Seu plano', 'success') : ''}</div>
        <div class="kpi"><div class="v" style="font-size:22px">${brl(p.price_cents)}</div></div>${limitsHtml(p.limits)}<ul>${p.benefits.map(b => `<li>${esc(b)}</li>`).join('')}</ul></article>`).join('')}</div>
        <div class="callout" style="margin-top:16px">${icon('info')}<span>${can('billing.manage') ? 'Assine, troque de plano e veja as faturas em <a href="#/configuracoes/plano" style="color:var(--primary-text);font-weight:600">Configurações › Plano e pagamentos</a>.' : 'O plano é gerenciado pelo responsável financeiro da empresa.'} Nenhuma cobrança é feita sem confirmação.</span></div>`;
    } catch (e) { box.innerHTML = errorBox(e); $('[data-retry]', box).onclick = plans; }
  }

  async function load() {
    if (tab === 'plans') return plans();
    const box = $('#box', root);
    try {
      mods = await get('/modules');
      // os módulos da profissão (categoria Segmentos) vêm com o perfil da empresa e não aparecem aqui
      const L = mods.filter(m => m.category !== 'Segmentos').filter(m => tab === 'all' || (tab === 'active' && m.active) || (tab === 'available' && m.status === 'available' && !m.active && m.inPlan) || (tab === 'planned' && m.status === 'planned'));
      if (!L.length) { box.innerHTML = empty('grid', tab === 'available' ? 'Todos os módulos disponíveis já estão ativos' : 'Nenhum módulo aqui'); return; }
      const cats = [...new Set(L.map(m => m.category))];
      box.innerHTML = cats.map(c => `<h3 style="font-size:13px;color:var(--muted-foreground);font-weight:600;margin:6px 0 10px">${esc(c)}</h3><div class="mods" style="margin-bottom:22px">${L.filter(m => m.category === c).map(card).join('')}</div>`).join('');
    } catch (e) { box.innerHTML = errorBox(e); $('[data-retry]', box).onclick = load; }
  }

  async function toggle(input) {
    const key = input.dataset.toggle, enable = input.checked, m = mods.find(x => x.key === key);
    input.disabled = true;
    try {
      if (!enable) {
        // Efeito de desligar: o que está em aberto neste módulo e quais módulos dependem dele
        const imp = await get(`/modules/${key}/impact`).catch(() => ({ open: [], dependents: [] }));
        const open = imp.open.length ? `<br><br><b>Em aberto agora:</b><br>${imp.open.map(x => `· ${x.count} ${esc(x.label)}`).join('<br>')}<br>Esses registros ficam guardados, mas somem das telas, dos avisos e dos lembretes até você reativar.` : '';
        const deps = imp.dependents.length ? `<br><br><b>Desative antes:</b> ${imp.dependents.map(d => esc(d.name)).join(', ')} (dependem deste módulo).` : '';
        if (!(await confirmDialog({ title: `Desativar ${esc(m.label || m.name)}?`, message: `A aba, os atalhos e os indicadores somem do menu. <b>Os dados, históricos e compromissos ficam guardados</b> e voltam ao reativar.${open}${deps}`, confirm: 'Desativar', tone: 'danger' }))) { input.checked = true; return; }
      }
      try { await post(`/modules/${key}/toggle`, { enabled: enable }); }
      catch (e) {
        if (e.status === 409 && e.data && e.data.missing) {
          const ok = await confirmDialog({ title: 'Ativar dependências?', message: `${esc(m.name)} precisa de ${e.data.missing.map(x => `<b>${esc(x.name)}</b>`).join(', ')}. Ativar tudo junto?`, confirm: 'Ativar tudo' });
          if (!ok) { input.checked = false; return; }
          await post(`/modules/${key}/toggle`, { enabled: true, withDependencies: true });
        } else throw e;
      }
      toast(enable ? `${m.name} ativado` : `${m.name} desativado. Dados preservados.`, { tone: 'success' });
      await app.refresh(false); await load(); rec();
    } catch (e) { input.checked = !enable; toastError(e); }
    finally { input.disabled = false; }
  }

  function rename(key) {
    const m = mods.find(x => x.key === key);
    const d = modal({ title: 'Nome no menu', size: 'sm', body: `<form id="rf" class="stack"><label class="field"><span>Como ${esc(m.name)} aparece para a sua equipe</span><input class="input" name="label" value="${esc(m.label || '')}" placeholder="${esc(m.name)}" maxlength="40"></label><p class="hint">Deixe vazio para usar o nome padrão. Ex.: “Pacientes” em vez de “Clientes”.</p></form>`,
      actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="rf">Salvar</button>' });
    $('#rf', d.el).onsubmit = async e => { e.preventDefault(); try { await put(`/modules/${key}/label`, { label: e.target.label.value }); d.close(); toast('Nome atualizado', { tone: 'success' }); await app.refresh(false); load(); } catch (x) { toastError(x); } };
  }

  root.addEventListener('change', e => { const t = e.target.closest('[data-toggle]'); if (t) toggle(t); });
  root.addEventListener('click', e => {
    const t = e.target.closest('[data-t]'); if (t) { tab = t.dataset.t; root.querySelectorAll('[data-t]').forEach(b => b.classList.toggle('on', b === t)); load(); }
    const r = e.target.closest('[data-rename]'); if (r) rename(r.dataset.rename);
  });
  rec();
  await load();
}
