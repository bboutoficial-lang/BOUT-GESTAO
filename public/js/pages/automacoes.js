// BOUT Automations: regras prontas (gatilho → tarefa ou aviso), ativar/desativar/editar, executar agora,
// histórico de execução com reprocessamento de erros e as integrações que já são automáticas nos módulos.
import { get, post, put } from '../api.js';
import { $, $$, esc, icon, empty, errorBox, skeleton, modal, toast, toastError, busy, opts, badge, fmtDateTime, confirmDialog } from '../ui.js';

const ACT = { task: 'Criar tarefa', notify: 'Avisar no sino' };
const TO = { owner: 'Responsável pelo item (vendedor, profissional, quem criou)', managers: 'Donos, administradores e gestores', user: 'Uma pessoa específica' };
const PRI = [['low', 'Baixa'], ['medium', 'Média'], ['high', 'Alta'], ['urgent', 'Urgente']];

export default async function render({ root, app, route }) {
  root.innerHTML = `<div class="ph"><div><h2>${esc(app.label(route))}</h2><p>Quando algo acontecer nos seus módulos, o BOUT cria a tarefa ou avisa a pessoa certa. Roda sozinho a cada hora.</p></div></div>
    <div class="seg fin-tabs" style="margin-bottom:18px"><button data-tab="regras" class="on">${icon('workflow')}Automações</button><button data-tab="hist">${icon('history')}Histórico</button></div><div id="auB">${skeleton(5)}</div>`;
  const box = $('#auB', root); let tab = 'regras', A;
  $$('[data-tab]', root).forEach(b => b.onclick = () => { tab = b.dataset.tab; $$('[data-tab]', root).forEach(x => x.classList.toggle('on', x === b)); show(); });
  async function show() { box.innerHTML = skeleton(5); try { A = await get('/automations'); await (tab === 'regras' ? regras() : hist()); } catch (e) { box.innerHTML = errorBox(e); const r = $('[data-retry]', box); if (r) r.onclick = show; } }

  function regras() {
    const M = A.can.manage, used = new Set(A.rules.map(r => r.trigger_key));
    box.innerHTML = `${A.rules.length ? `<div class="stack" style="margin-bottom:22px">${A.rules.map(r => `<div class="card" style="padding:14px 16px"><div class="row" style="gap:10px;align-items:center;flex-wrap:wrap">
        ${icon('workflow')}<b style="font-weight:600">${esc(r.name)}</b>${badge(r.active ? 'Ativa' : 'Desativada', r.active ? 'success' : 'neutral')}${!r.available ? badge('Módulo desligado', 'warning') : ''}<span class="grow"></span>
        ${M ? `<label class="check" title="Ativar ou desativar"><input type="checkbox" data-on="${r.id}" ${r.active ? 'checked' : ''}> Ativa</label><button class="btn secondary sm" data-run="${r.id}" ${r.active && r.available ? '' : 'disabled'}>Executar agora</button><button class="btn secondary sm" data-ed="${r.id}">Editar</button><button class="btn ghost sm" data-ar="${r.id}" aria-label="Arquivar">${icon('archive')}</button>` : ''}</div>
        <p class="hint" style="margin:8px 0 0">Quando: <b>${esc(r.trigger)}</b>${r.params.n !== undefined ? ` (${esc(String(r.params.n))})` : ''} · Faz: <b>${ACT[r.action]}</b> · Para: ${esc(r.action_cfg.to === 'user' ? (A.users.find(u => u.id === r.action_cfg.user_id) || {}).name || '—' : TO[r.action_cfg.to].split(' (')[0])}
          · ${r.done} execução(ões)${r.errors ? ` · <span class="dn">${r.errors} com erro</span>` : ''} · última verificação ${r.last_run_at ? fmtDateTime(r.last_run_at) : 'ainda não'}</p></div>`).join('')}</div>` : ''}
      <h3 style="font-size:15px;margin:0 0 10px">${A.rules.length ? 'Adicionar automação' : 'Escolha as automações que quer ligar'}</h3>
      <div class="grid g2" style="margin-bottom:22px">${A.triggers.map(t => `<div class="card" style="padding:14px 16px;${t.available ? '' : 'opacity:.6'}"><div class="row" style="gap:8px;align-items:center"><b style="font-weight:600">${esc(t.name)}</b>${used.has(t.key) ? badge('Já criada', 'neutral') : ''}<span class="grow"></span>
        ${M && t.available ? `<button class="btn ${used.has(t.key) ? 'secondary' : 'primary'} sm" data-new="${t.key}">${icon('plus')}${used.has(t.key) ? 'Outra' : 'Ligar'}</button>` : !t.available ? '<span class="hint">ative o módulo</span>' : ''}</div><p class="hint" style="margin:6px 0 0">${esc(t.hint)}</p></div>`).join('')}</div>
      <div class="card" style="padding:14px 16px"><b style="font-weight:600">Já automático nos módulos</b><ul class="hint" style="margin:8px 0 0;padding-left:18px">${A.builtin.map(b => `<li>${esc(b)}</li>`).join('')}</ul></div>`;
    $$('[data-new]', box).forEach(b => b.onclick = () => form(A.triggers.find(t => t.key === b.dataset.new)));
    $$('[data-ed]', box).forEach(b => { const r = A.rules.find(x => x.id === b.dataset.ed); b.onclick = () => form(A.triggers.find(t => t.key === r.trigger_key), r); });
    $$('[data-on]', box).forEach(c => c.onchange = async () => { try { await put('/automations/' + c.dataset.on, { active: c.checked }); toast(c.checked ? 'Automação ativada' : 'Automação desativada', { tone: 'success' }); show(); } catch (x) { c.checked = !c.checked; toastError(x); } });
    $$('[data-run]', box).forEach(b => b.onclick = async ev => { const btn = ev.currentTarget; busy(btn, true); try { const r = await post(`/automations/${b.dataset.run}/run`, {}); toast(r.created || r.errors ? `${r.created} ação(ões) feita(s)${r.errors ? ` · ${r.errors} com erro (veja o histórico)` : ''}` : 'Nada novo para fazer agora', { tone: r.errors ? 'error' : 'success' }); show(); } catch (x) { toastError(x); busy(btn, false); } });
    $$('[data-ar]', box).forEach(b => b.onclick = async () => { if (!await confirmDialog({ title: 'Arquivar automação?', message: 'Ela para de rodar. O histórico de execução continua guardado.', confirm: 'Arquivar' })) return; try { await put('/automations/' + b.dataset.ar, { archive: true }); show(); } catch (x) { toastError(x); } });
  }
  function form(t, r) {
    const c = r ? r.action_cfg : { to: 'owner', priority: 'medium', days: 1 }, action = r ? r.action : t.action;
    const m = modal({ title: r ? 'Editar automação' : `Ligar: ${t.name}`, body: `<form id="aF" class="form-grid" novalidate><p class="hint full" style="margin:0">${esc(t.hint)}</p>
      <label class="field full"><span>Nome</span><input class="input" name="name" maxlength="120" value="${esc(r ? r.name : t.name)}"></label>
      ${t.param ? `<label class="field"><span>${esc(t.param[0])}</span><input class="input num" type="number" name="n" min="${t.param[2]}" max="${t.param[3]}" value="${r && r.params.n !== undefined ? r.params.n : t.param[1]}"></label>` : ''}
      <label class="field"><span>O que fazer</span><select class="select" name="action">${opts(Object.entries(ACT).filter(([k]) => k !== 'task' || A.tasks_active), action)}</select></label>
      <label class="field full"><span>Para quem</span><select class="select" name="to">${opts(Object.entries(TO), c.to)}</select></label>
      <label class="field full" id="aU"><span>Pessoa</span><select class="select" name="user_id">${opts([['', 'Escolha'], ...A.users.map(u => [u.id, u.name])], c.user_id)}</select></label>
      <label class="field" data-tk><span>Prioridade da tarefa</span><select class="select" name="priority">${opts(PRI, c.priority)}</select></label>
      <label class="field" data-tk><span>Prazo da tarefa (dias)</span><input class="input num" type="number" name="days" min="0" max="60" value="${c.days ?? 1}"></label>
      <p class="hint full" style="margin:0">Cada item gera uma ação uma vez só. Se não houver responsável, o aviso vai para donos, administradores e gestores.</p></form>`,
      actions: `<button class="btn secondary" data-close>Voltar</button><button class="btn primary" data-ok>${r ? 'Salvar' : 'Ligar automação'}</button>` });
    const f = $('#aF', m.el), sync = () => { $('#aU', m.el).hidden = f.to.value !== 'user'; $$('[data-tk]', m.el).forEach(x => { x.hidden = f.action.value !== 'task'; }); };
    f.to.onchange = f.action.onchange = sync; sync();
    $('[data-ok]', m.el).onclick = async ev => {
      const btn = ev.currentTarget, b = { trigger_key: t.key, name: f.name.value, action: f.action.value, params: t.param ? { n: Number(f.n.value) } : {}, action_cfg: { to: f.to.value, user_id: f.user_id.value || null, priority: f.priority.value, days: Number(f.days.value) } };
      busy(btn, true); try { r ? await put('/automations/' + r.id, b) : await post('/automations', b); m.close(); toast(r ? 'Automação salva' : 'Automação ligada. Ela roda a cada hora; use "Executar agora" para testar.', { tone: 'success' }); show(); } catch (x) { toastError(x); } finally { busy(btn, false); }
    };
  }
  async function hist() {
    const r = await get('/automations-runs');
    box.innerHTML = r.rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Quando</th><th>Automação</th><th>Item</th><th>Resultado</th><th></th></tr></thead><tbody>
      ${r.rows.map(x => `<tr><td class="hint" style="white-space:nowrap">${fmtDateTime(x.updated_at)}</td><td>${esc(x.rule)}</td><td>${x.link ? `<a href="${esc(x.link)}">${esc(x.subject)}</a>` : esc(x.subject)}</td>
        <td>${x.status === 'done' ? badge(x.result_id ? 'Tarefa criada' : 'Aviso enviado', 'success') : `${badge('Erro', 'destructive')} <span class="hint">${esc(x.detail || '')} · ${x.attempts} tentativa(s)</span>`}</td>
        <td class="r">${x.status === 'error' && A.can.manage && x.attempts < 5 ? `<button class="btn secondary sm" data-rt="${x.id}">Tentar de novo</button>` : ''}</td></tr>`).join('')}</tbody></table></div>`
      : empty('history', 'Nenhuma execução ainda', 'Quando uma automação agir, cada tarefa ou aviso aparece aqui.');
    $$('[data-rt]', box).forEach(b => b.onclick = async ev => { const btn = ev.currentTarget; busy(btn, true); try { await post(`/automations-runs/${b.dataset.rt}/retry`, {}); toast('Reprocessado com sucesso', { tone: 'success' }); hist(); } catch (x) { toastError(x); busy(btn, false); } });
  }
  show();
}
