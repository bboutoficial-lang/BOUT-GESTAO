// Profissões: o que vem em cada profissão e o app personalizado desta empresa.
// Tira da sua profissão o que não usa e pega módulos de outras profissões, só nesta empresa. Usa o mesmo
// liga/desliga de Módulos: nada é apagado, desligar só esconde do menu, e cada mudança fica na auditoria.
import { get, post } from '../api.js';
import { $, $$, esc, icon, errorBox, skeleton, toast, toastError, confirmDialog, badge } from '../ui.js';

export default async function render({ root, app }) {
  const manage = app.can('modules.manage');
  let q = '', P = null, M = null;
  root.innerHTML = `<div class="ph"><div><h2>Profissões</h2><p>Veja o que vem em cada profissão e monte o app desta empresa: tire o que não usa e pegue o que precisar de outras profissões. Vale só para esta empresa e nenhum dado é apagado.</p></div></div>
    <div id="pfB">${skeleton(6)}</div>`;
  const box = $('#pfB', root);

  async function load() {
    try { [P, M] = await Promise.all([get('/profiles'), get('/modules')]); }
    catch (e) { box.innerHTML = errorBox(e); $('[data-retry]', box).onclick = load; return; }
    draw();
  }
  // Monta a tela com os dados já carregados (a busca só redesenha a lista de profissões)
  function draw() {
    const mod = Object.fromEntries(M.map(m => [m.key, m]));
    const cur = P.current && P.profiles.find(p => p.key === P.current.key);
    const profs = P.profiles.filter(p => p.status === 'available');
    const nm = k => (mod[k] ? mod[k].label || mod[k].name : k);
    // um módulo na lista: estado nesta empresa e o botão de tirar ou usar
    const item = (k, mine) => {
      const m = mod[k]; if (!m) return '';
      const st = m.alwaysOn ? badge('Sempre ativo', 'neutral') : m.active ? badge('No seu app', 'success') : !m.inPlan ? badge('Fora do plano', 'warning') : badge(mine ? 'Tirado' : 'Não usa', 'muted');
      const act = manage && !m.alwaysOn && m.status === 'available' && (m.active || m.inPlan)
        ? `<button class="btn ${m.active ? 'ghost' : 'secondary'} sm" data-mod="${esc(k)}" data-on="${m.active ? 1 : 0}">${m.active ? `${icon('eye-off')}Tirar` : `${icon('plus')}${mine ? 'Voltar' : 'Usar'}`}</button>` : '';
      return `<div class="row" style="gap:10px;padding:9px 0;border-top:1px solid var(--border);align-items:center;flex-wrap:wrap">
        <span class="mod-ic" style="flex:none">${icon(m.icon)}</span><span class="grow" style="min-width:150px"><b style="font-weight:600">${esc(nm(k))}</b><span class="hint" style="display:block">${esc(m.description || '')}</span></span>${st}${act}</div>`;
    };
    const keysOf = p => p.modules.map(m => m.key);
    const mineKeys = new Set(cur ? keysOf(cur) : []);
    // pegos de outras profissões: ligados nesta empresa, de alguma profissão, fora da profissão da empresa
    const fromOthers = [...new Set(profs.flatMap(keysOf))].filter(k => !mineKeys.has(k) && mod[k] && mod[k].active && !mod[k].alwaysOn);
    const others = profs.filter(p => !cur || p.key !== cur.key).filter(p => !q || p.name.toLowerCase().includes(q) || p.modules.some(m => nm(m.key).toLowerCase().includes(q)));
    box.innerHTML = `
      <section class="card" style="margin-bottom:16px"><div class="card-h">${icon('briefcase')}<h3>${cur ? `Sua profissão: ${esc(cur.name)}` : 'Sua profissão'}</h3>${cur ? `<span class="hint">versão ${cur.version}</span>` : ''}</div>
        ${cur ? `<p class="hint" style="margin:0 0 6px">O que vem com ${esc(cur.name.toLowerCase())}. Tire o que esta empresa não usa; dá para voltar quando quiser.</p>${keysOf(cur).map(k => item(k, true)).join('')}`
          : `<p class="hint" style="margin:0">A empresa ainda não tem profissão. ${app.can('settings.company') ? 'Escolha em <a href="#/configuracoes/empresa" style="color:var(--primary-text);font-weight:600">Configurações › Empresa</a>.' : 'Peça ao responsável para escolher em Configurações › Empresa.'}</p>`}
        ${fromOthers.length ? `<h3 style="font-size:13px;color:var(--muted-foreground);font-weight:600;margin:16px 0 4px">Pegos de outras profissões</h3>${fromOthers.map(k => item(k, false)).join('')}` : ''}
        ${manage ? '' : '<p class="hint" style="margin:10px 0 0">Só quem gerencia os módulos da empresa pode tirar ou pegar módulos.</p>'}
      </section>
      <div class="toolbar" style="margin-bottom:12px"><h3 style="font-size:15px;margin:0">Todas as profissões</h3><input class="input" id="pfQ" type="search" placeholder="Buscar profissão ou módulo" value="${esc(q)}" aria-label="Buscar profissão ou módulo" style="max-width:280px;margin-left:auto"></div>
      <div class="grid" id="pfAll" style="grid-template-columns:repeat(auto-fill,minmax(min(100%,320px),1fr));align-items:start">
        ${others.map(p => `<section class="card"><div class="card-h">${icon('briefcase')}<h3>${esc(p.name)}</h3><span class="hint">${p.modules.length} ${p.modules.length === 1 ? 'módulo' : 'módulos'}</span></div>${keysOf(p).map(k => item(k, false)).join('')}</section>`).join('') || '<p class="hint">Nenhuma profissão encontrada.</p>'}
      </div>`;
    const qi = $('#pfQ', box);
    qi.oninput = () => { q = qi.value.trim().toLowerCase(); const pos = qi.selectionStart; draw(); const n = $('#pfQ', box); n.focus(); n.setSelectionRange(pos, pos); };
    $$('[data-mod]', box).forEach(b => b.onclick = () => toggle(b.dataset.mod, b.dataset.on !== '1', mod, b));
  }

  async function toggle(key, enable, mod, btn) {
    const m = mod[key], name = m.label || m.name;
    btn.disabled = true;
    try {
      if (!enable) {
        const imp = await get(`/modules/${key}/impact`).catch(() => ({ open: [], dependents: [] }));
        const open = imp.open.length ? `<br><br><b>Em aberto agora:</b><br>${imp.open.map(x => `· ${x.count} ${esc(x.label)}`).join('<br>')}` : '';
        const deps = imp.dependents.length ? `<br><br><b>Tire antes:</b> ${imp.dependents.map(d => esc(d.name)).join(', ')} (dependem deste módulo).` : '';
        if (!(await confirmDialog({ title: `Tirar ${esc(name)} desta empresa?`, message: `A aba e os atalhos somem do menu só nesta empresa. <b>Os dados ficam guardados</b> e voltam ao usar de novo.${open}${deps}`, confirm: 'Tirar', tone: 'danger' }))) return;
      }
      try { await post(`/modules/${key}/toggle`, { enabled: enable }); }
      catch (e) {
        if (!(e.status === 409 && e.data && e.data.missing)) throw e;
        const ok = await confirmDialog({ title: 'Usar junto?', message: `${esc(name)} precisa de ${e.data.missing.map(x => `<b>${esc(x.name)}</b>`).join(', ')}. Ativar tudo junto?`, confirm: 'Ativar tudo' });
        if (!ok) return;
        await post(`/modules/${key}/toggle`, { enabled: true, withDependencies: true });
      }
      toast(enable ? `${name} agora está no app desta empresa` : `${name} saiu do menu desta empresa`, { tone: 'success' });
      await app.refresh(false);
      await load();
    } catch (e) { toastError(e); }
    finally { btn.disabled = false; }
  }

  await load();
}
