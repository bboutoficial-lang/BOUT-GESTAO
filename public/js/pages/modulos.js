// Monte seu app: página simples para ligar só o que a empresa usa, inclusive partes de um módulo
// (ex.: no Financeiro, só Contas a pagar). Primeiro vem o pacote da profissão; depois o resto, por assunto.
// Desligar nunca apaga dados. O que está fora do plano e o que ainda está em desenvolvimento fica recolhido no fim.
import { get, post, put } from '../api.js';
import { $, esc, icon, errorBox, skeleton, toast, toastError, confirmDialog, modal, badge, fmtDateTime , textMatch } from '../ui.js';
import { limitsHtml, usageHtml } from './plano.js';

const brl = c => (c == null ? 'Sob consulta' : (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export default async function render({ root, app }) {
  const { can } = app;
  const manage = can('modules.manage');
  let mods = [], view = 'app', q = '';
  root.innerHTML = `<div class="ph"><div><h2>Monte seu app</h2><p>Ligue só o que você usa. Desligou? Some do menu, mas nada é apagado: volta igual quando religar.</p></div>
    <div class="actions"><button class="btn secondary" type="button" id="mbPlans">${icon('wallet')}Planos</button></div></div>
    <div id="rec"></div><div id="box">${skeleton(4)}</div>`;

  // Configuração do app recomendada pela consultoria BOUT (montada no painel BOUT): a empresa vê aqui, aplica ou volta à anterior.
  const names = L => L.map(m => esc(m.name)).join(', ');
  async function rec() {
    const el = $('#rec', root);
    if (!el || !can('consulting.view') || !manage) return;
    let r; try { r = await get('/consulting/setups'); } catch (_) { el.innerHTML = ''; return; }
    const L = r.rows.filter(s => s.status === 'sent' || s.can_revert);
    el.innerHTML = L.map(s => {
      const p = s.preview, changes = p.enable.length + p.disable.length;
      return `<div class="card" style="margin-bottom:14px"><div class="card-h">${icon('sliders')}<h3>Configuração recomendada pela consultoria BOUT</h3>${badge(s.status_label, s.status === 'applied' ? 'success' : 'accent')}</div>
        <p style="margin:0 0 6px"><b>${esc(s.title)}</b></p>${s.note ? `<p class="hint" style="margin:0 0 8px;white-space:pre-line">${esc(s.note)}</p>` : ''}
        ${s.status === 'sent' ? `<div class="callout" style="margin-bottom:10px">${icon('info')}<div>${changes ? `Ao aplicar: ${p.enable.length ? `<b>liga</b> ${names(p.enable)}` : ''}${p.enable.length && p.disable.length ? '; ' : ''}${p.disable.length ? `<b>desliga</b> ${names(p.disable)} (os dados ficam guardados)` : ''}.` : 'Seu app já está igual a esta recomendação.'}${p.out_of_plan.length ? ` <b>Fora do seu plano</b>: ${names(p.out_of_plan)}. Esses não são ligados e nada é cobrado.` : ''} O plano e a mensalidade não mudam.</div></div>` : ''}
        <div class="row" style="gap:8px;flex-wrap:wrap;align-items:center"><span class="hint grow">${s.status === 'applied' ? `Aplicada em ${fmtDateTime(s.applied_at)}${s.applied_by_name ? ' por ' + esc(s.applied_by_name) : ''}. Ajuste o que quiser abaixo.` : 'Depois de aplicar, tudo continua podendo ser ligado ou desligado abaixo.'}</span>
          ${s.can_revert ? `<button class="btn secondary sm" data-srv="${s.id}">${icon('rotate-ccw')}Voltar à configuração anterior</button>` : ''}
          ${s.status === 'sent' && changes ? `<button class="btn primary sm" data-sap="${s.id}">Aplicar configuração</button>` : ''}</div></div>`;
    }).join('');
    el.querySelectorAll('[data-sap]').forEach(b => b.onclick = async () => {
      const p = L.find(x => x.id === b.dataset.sap).preview;
      const msg = `${p.enable.length ? `<b>Liga:</b> ${names(p.enable)}<br>` : ''}${p.disable.length ? `<b>Desliga:</b> ${names(p.disable)}<br>` : ''}<br>Os dados do que for desligado ficam guardados. Dá para voltar à configuração anterior ou mudar tudo aqui.`;
      if (!await confirmDialog({ title: 'Aplicar configuração?', message: msg, confirm: 'Aplicar' })) return;
      b.disabled = true;
      try { await post(`/consulting/setups/${b.dataset.sap}/apply`, {}); toast('Configuração aplicada', { tone: 'success' }); await app.refresh(false); await load(); rec(); } catch (x) { toastError(x); b.disabled = false; }
    });
    el.querySelectorAll('[data-srv]').forEach(b => b.onclick = async () => {
      if (!await confirmDialog({ title: 'Voltar à configuração anterior?', message: 'O que estava ligado e os nomes do menu voltam a ficar como antes de aplicar esta recomendação. Nenhum dado é apagado.', confirm: 'Voltar' })) return;
      b.disabled = true;
      try { await post(`/consulting/setups/${b.dataset.srv}/revert`, {}); toast('Configuração anterior restaurada', { tone: 'success' }); await app.refresh(false); await load(); rec(); } catch (x) { toastError(x); b.disabled = false; }
    });
  }

  // nome do menu (Agenda, Financeiro...) em vez do nome do produto (BOUT Schedule, BOUT Finance)
  const title = m => m.label || (app.menuName && app.menuName(m.key)) || m.name;
  // Uma linha por recurso: ícone, nome, uma frase e o botão de ligar. Ligado e com partes: as partes aparecem embaixo.
  function row(m) {
    const sw = manage && m.status === 'available' && !m.alwaysOn && (m.inPlan || m.active);
    const parts = m.active && m.sections && m.sections.length ? `<div class="mb-parts" role="group" aria-label="Partes de ${esc(title(m))}"><span class="hint">Usar:</span>${m.sections.map(s => `<button type="button" class="mb-part ${s.enabled ? 'on' : ''}" data-part="${m.key}|${s.key}" aria-pressed="${s.enabled}" ${manage ? '' : 'disabled'}>${icon(s.enabled ? 'check' : s.icon)}${esc(s.name)}</button>`).join('')}</div>` : '';
    return `<div class="mb-item ${m.active ? 'on' : ''}"><div class="mb-row">
      <span class="mb-ic">${icon(m.icon)}</span>
      <span class="mb-t"><b>${esc(title(m))}</b><small>${esc(m.description)}</small></span>
      ${manage || can('settings.appearance') ? `<button class="icon-btn mb-ed" type="button" data-rename="${m.key}" aria-label="Mudar o nome de ${esc(title(m))} no menu" title="Mudar o nome no menu">${icon('edit')}</button>` : ''}
      ${sw ? `<label class="switch" title="${m.active ? 'Desligar' : 'Ligar'}"><input type="checkbox" data-toggle="${m.key}" ${m.active ? 'checked' : ''} aria-label="${m.active ? 'Desligar' : 'Ligar'} ${esc(title(m))}"><i></i></label>` : m.active ? badge('Ligado', 'success') : ''}
    </div>${parts}</div>`;
  }
  const group = (t, L, sub = '') => L.length ? `<section class="mb-group"><h3>${t}${sub ? ` <span class="hint">${sub}</span>` : ''}</h3><div class="card mb-list">${L.map(row).join('')}</div></section>` : '';

  function draw() {
    const box = $('#box', root);
    const pk = app.S.boot.pkg, pkKeys = new Set(pk ? pk.modules : []);
    const match = m => !q || textMatch(`${m.name} ${m.label || ''} ${m.description} ${(m.features || []).join(' ')} ${m.category}`, q);
    const usable = mods.filter(m => !m.alwaysOn && m.status === 'available' && (m.inPlan || m.active)).filter(match);
    const mine = usable.filter(m => pkKeys.has(m.key)).sort((a, b) => pk.modules.indexOf(a.key) - pk.modules.indexOf(b.key));
    const rest = usable.filter(m => !pkKeys.has(m.key));
    const general = rest.filter(m => m.category !== 'Segmentos'), otherProf = rest.filter(m => m.category === 'Segmentos');
    const cats = [...new Set(general.map(m => m.category))];
    const outPlan = mods.filter(m => !m.alwaysOn && m.status === 'available' && !m.inPlan && !m.active).filter(match);
    const soon = mods.filter(m => m.status !== 'available').filter(match);
    const core = mods.filter(m => m.alwaysOn);
    box.innerHTML = `<div class="toolbar"><label class="mb-search">${icon('search')}<input class="input" type="search" id="mbQ" value="${esc(q)}" placeholder="Procurar: agenda, estoque, contas a pagar…" aria-label="Procurar recurso"></label>
        <span class="hint">${mods.filter(m => m.active && !m.alwaysOn).length} ligados</span></div>
      ${pk ? group(`Da sua profissão · ${esc(pk.name)}${pk.second ? ' e ' + esc(pk.second) : ''}`, mine, `<a href="#/configuracoes/empresa">trocar ou somar profissão</a>`) : ''}
      ${cats.map(c => group(esc(c), general.filter(m => m.category === c))).join('')}
      ${group('De outras profissões', otherProf, 'pegue o que servir para você')}
      ${!mine.length && !general.length && !otherProf.length ? `<div class="card" style="padding:18px">${q ? 'Nada encontrado com esse nome.' : 'Nenhum recurso para ligar.'}</div>` : ''}
      ${outPlan.length ? `<details class="card mb-more"><summary>${icon('lock')}Fora do seu plano <span class="hint">(${outPlan.length})</span></summary><div class="mb-mini">${outPlan.map(m => `<span>${icon(m.icon)}${esc(title(m))}${m.minPlan ? `<small>a partir do ${esc(m.minPlan)}</small>` : ''}</span>`).join('')}</div><p class="hint" style="margin:10px 0 0">Para usar, troque de plano em <a href="#/configuracoes/plano">Plano e pagamentos</a>. Nada é cobrado sem a sua confirmação.</p></details>` : ''}
      ${soon.length ? `<details class="card mb-more"><summary>${icon('clock')}Em breve <span class="hint">(${soon.length})</span></summary><div class="mb-mini">${soon.map(m => `<span>${icon(m.icon)}${esc(title(m))}</span>`).join('')}</div></details>` : ''}
      ${core.length ? `<p class="hint" style="margin-top:14px">Sempre ligados: ${core.map(m => esc(title(m))).join(', ')}.</p>` : ''}`;
    const qi = $('#mbQ', box);
    qi.oninput = () => { const pos = qi.selectionStart; q = norm(qi.value.trim()); draw(); const n = $('#mbQ', root); n.focus(); n.setSelectionRange(pos, pos); };
  }

  async function plans() {
    const box = $('#box', root);
    box.innerHTML = skeleton(3);
    try {
      const r = await get('/plans');
      const use = usageHtml(r.usage);
      box.innerHTML = `<div class="row" style="margin-bottom:12px"><button class="btn ghost" type="button" id="mbBack">${icon('chevron-left')}Voltar para Monte seu app</button></div>
        ${use ? `<section class="card stack" style="margin-bottom:16px"><div class="card-h" style="margin:0">${icon('activity')}<h3>Uso do seu plano</h3></div>${use}</section>` : ''}<div class="grid g4">${r.plans.map(p => `<article class="card mod ${r.current && r.current.plan_id === p.id ? 'on' : ''}"><div class="mod-h"><div class="grow"><b>${esc(p.name)}</b><span class="hint">${p.price_cents == null ? 'Valor personalizado' : 'por mês'}</span></div>${r.current && r.current.plan_id === p.id ? badge('Seu plano', 'success') : ''}</div>
        <div class="kpi"><div class="v" style="font-size:22px">${brl(p.price_cents)}</div></div>${limitsHtml(p.limits)}<ul>${p.benefits.map(b => `<li>${esc(b)}</li>`).join('')}</ul></article>`).join('')}</div>
        <div class="callout" style="margin-top:16px">${icon('info')}<span>${can('billing.manage') ? 'Assine, troque de plano e veja as faturas em <a href="#/configuracoes/plano" style="color:var(--primary-text);font-weight:600">Configurações › Plano e pagamentos</a>.' : 'O plano é gerenciado pelo responsável financeiro da empresa.'} Nenhuma cobrança é feita sem confirmação.</span></div>`;
    } catch (e) { box.innerHTML = errorBox(e); $('[data-retry]', box).onclick = plans; }
  }

  async function load() {
    if (view === 'plans') return plans();
    const box = $('#box', root);
    try { mods = await get('/modules'); draw(); }
    catch (e) { box.innerHTML = errorBox(e); $('[data-retry]', box).onclick = load; }
  }

  async function toggle(input) {
    const key = input.dataset.toggle, enable = input.checked, m = mods.find(x => x.key === key);
    input.disabled = true;
    try {
      if (!enable) {
        // Efeito de desligar: o que está em aberto e o que depende deste recurso
        const imp = await get(`/modules/${key}/impact`).catch(() => ({ open: [], dependents: [] }));
        const open = imp.open.length ? `<br><br><b>Em aberto agora:</b><br>${imp.open.map(x => `· ${x.count} ${esc(x.label)}`).join('<br>')}<br>Isso fica guardado, mas some das telas, dos avisos e dos lembretes até você religar.` : '';
        const deps = imp.dependents.length ? `<br><br><b>Desligue antes:</b> ${imp.dependents.map(d => esc(d.name)).join(', ')} (usam este recurso).` : '';
        if (!(await confirmDialog({ title: `Desligar ${esc(title(m))}?`, message: `Some do menu, dos atalhos e dos indicadores. <b>Os dados ficam guardados</b> e voltam ao religar.${open}${deps}`, confirm: 'Desligar', tone: 'danger' }))) { input.checked = true; return; }
      }
      let extra = [];
      try { await post(`/modules/${key}/toggle`, { enabled: enable }); }
      catch (e) {
        // Ligar algo que precisa de outro recurso: liga junto, sem perguntar, e avisa
        if (enable && e.status === 409 && e.data && e.data.missing) { await post(`/modules/${key}/toggle`, { enabled: true, withDependencies: true }); extra = e.data.missing.map(x => x.name); }
        else throw e;
      }
      toast(enable ? `${title(m)} ligado${extra.length ? `. Também ligamos: ${extra.join(', ')}` : ''}` : `${title(m)} desligado. Dados guardados.`, { tone: 'success' });
      await app.refresh(false); await load(); rec();
    } catch (e) { input.checked = !enable; toastError(e); }
    finally { input.disabled = false; }
  }

  // Parte do módulo (ex.: Contas a pagar): liga/desliga só aquela aba
  async function part(btn) {
    const [key, sec] = btn.dataset.part.split('|'), on = btn.getAttribute('aria-pressed') !== 'true';
    btn.disabled = true;
    try {
      await put(`/modules/${key}/sections/${sec}`, { enabled: on });
      const m = mods.find(x => x.key === key), s = m.sections.find(x => x.key === sec); s.enabled = on;
      await app.refresh(false); draw();
      const nb = $(`[data-part="${key}|${sec}"]`, root); nb && nb.focus();
    } catch (e) { toastError(e); btn.disabled = false; }
  }

  function rename(key) {
    const m = mods.find(x => x.key === key);
    const d = modal({ title: 'Nome no menu', size: 'sm', body: `<form id="rf" class="stack"><label class="field"><span>Como ${esc(m.name)} aparece para a sua equipe</span><input class="input" name="label" value="${esc(m.label || '')}" placeholder="${esc(m.name)}" maxlength="40"></label><p class="hint">Deixe vazio para usar o nome padrão. Ex.: “Pacientes” em vez de “Clientes”.</p></form>`,
      actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="rf">Salvar</button>' });
    $('#rf', d.el).onsubmit = async e => { e.preventDefault(); try { await put(`/modules/${key}/label`, { label: e.target.label.value }); d.close(); toast('Nome atualizado', { tone: 'success' }); await app.refresh(false); load(); } catch (x) { toastError(x); } };
  }

  root.addEventListener('change', e => { const t = e.target.closest('[data-toggle]'); if (t) toggle(t); });
  root.addEventListener('click', e => {
    const r = e.target.closest('[data-rename]'); if (r) return rename(r.dataset.rename);
    const p = e.target.closest('[data-part]'); if (p) return part(p);
    if (e.target.closest('#mbPlans')) { view = 'plans'; return load(); }
    if (e.target.closest('#mbBack')) { view = 'app'; return load(); }
  });
  rec();
  await load();
}
