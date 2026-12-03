// Painel BOUT (somente administradores da plataforma): empresas, planos, cobranças únicas, receita e rotinas.
// Não mostra dados operacionais das empresas (clientes, tarefas etc.).
import { get, post, put } from '../api.js';
import { $, esc, icon, empty, errorBox, skeleton, toast, toastError, busy, modal, badge, opts, fmtDateFull, fmtRel, localToday } from '../ui.js';
import { brl, CHARGE } from './plano.js';

const SUB = { manual: ['Manual', 'neutral'], trial: ['Teste', 'neutral'], active: ['Ativa', 'success'], past_due: ['Em atraso', 'destructive'], canceled: ['Cancelada', 'neutral'] };
const parseMoney = v => { const n = Number(String(v).replace(/[^\d,.-]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')); return Number.isFinite(n) ? Math.round(n * 100) : NaN; };

export default async function render({ root, app }) {
  if (!app.S.boot.user.platformAdmin) { root.innerHTML = empty('lock', 'Área exclusiva da equipe BOUT'); return; }
  root.innerHTML = `<div class="ph"><div><h2>Painel BOUT</h2><p>Empresas, assinaturas, cobranças e rotinas automáticas. Sem acesso aos dados operacionais dos clientes.</p></div></div><div id="adm">${skeleton(5)}</div>`;
  const box = $('#adm', root);
  async function load() {
    try {
      const [O, J, WD] = await Promise.all([get('/admin/overview'), get('/admin/jobs'), get('/admin/white-label/domains')]);
      const M = O.metrics;
      box.innerHTML = `${!O.configured ? `<div class="callout" style="margin-bottom:16px">${icon('info')}<span>Gateway de pagamento não configurado (ASAAS_API_KEY). Planos podem ser definidos manualmente; cobranças únicas ficam indisponíveis.</span></div>` : O.environment === 'sandbox' ? `<div class="callout warning" style="margin-bottom:16px">${icon('alert-triangle')}<span>Asaas em <b>sandbox</b>: cobranças de teste.</span></div>` : ''}
        <div class="grid g3" style="margin-bottom:16px">
          ${[['Empresas', M.companies, 'building'], ['Assinaturas pagantes', M.paying, 'check'], ['MRR', brl(M.mrr_cents), 'trending-up'], ['ARR', brl(M.arr_cents), 'bar-chart'], ['Em atraso', M.past_due, 'alert-triangle'], ['Cobranças únicas no mês', brl(M.one_time_month_cents), 'dollar-sign']]
            .map(([l, v, ic]) => `<section class="card kpi"><div class="l">${icon(ic)}${l}</div><div class="v">${esc(v)}</div></section>`).join('')}</div>
        <div class="table-wrap"><table class="t"><thead><tr><th>Empresa</th><th>Plano</th><th>Situação</th><th class="hm">Pessoas</th><th class="hm">Desde</th><th></th></tr></thead><tbody>
        ${O.companies.map(c => `<tr><td><b style="font-weight:550">${esc(c.name)}</b><div class="hint">${c.has_profile ? 'dados de cobrança ok' : 'sem dados de cobrança'}${c.recurring ? ' · recorrente' : ''} · IA ${c.ai.used}/${c.ai.limit}${c.ai_custom != null ? ' (sob medida)' : ''}</div></td><td>${esc(c.plan)}</td><td>${badge(...(SUB[c.status] || [c.status]))}</td><td class="sub hm">${c.members}</td><td class="sub hm">${fmtDateFull(c.created_at)}</td>
          <td class="r" style="white-space:nowrap"><button class="btn ghost sm" data-plan="${c.id}">Plano</button><button class="btn ghost sm" data-ch="${c.id}">Cobranças</button><button class="btn ghost sm" data-ai="${c.id}">Créditos IA</button><button class="btn ghost sm" data-arc="${c.id}" ${c.recurring ? 'disabled title="Cancele a assinatura recorrente antes de arquivar"' : ''}>Arquivar</button>${O.configured ? `<button class="btn secondary sm" data-one="${c.id}" ${c.has_profile ? '' : 'disabled title="A empresa precisa preencher os dados de cobrança"'}>Cobrança única</button>` : ''}</td></tr>`).join('')}
        </tbody></table></div>
        ${O.archived && O.archived.length ? `<details style="margin-top:12px"><summary class="sub" style="cursor:pointer">Empresas arquivadas (${O.archived.length})</summary><div class="table-wrap" style="margin-top:8px"><table class="t"><tbody>
          ${O.archived.map(c => `<tr><td><b style="font-weight:550">${esc(c.name)}</b><div class="hint">arquivada ${fmtRel(c.archived_at)} · ${esc(c.plan)}</div></td><td class="r"><button class="btn ghost sm" data-res="${c.id}">Restaurar</button></td></tr>`).join('')}
        </tbody></table></div></details>` : ''}
        ${WD.rows.length ? `<h3 style="font-size:15px;margin:26px 0 10px">Domínios próprios pedidos (White Label)</h3><p class="hint" style="margin-bottom:8px">Ativação manual: apontar o DNS e configurar o domínio no Render.</p>
          <div class="table-wrap"><table class="t"><thead><tr><th>Empresa</th><th>Domínio</th><th class="hm">Pedido em</th></tr></thead><tbody>${WD.rows.map(d => `<tr><td>${esc(d.company)}</td><td><b style="font-weight:550">${esc(d.custom_domain)}</b></td><td class="sub hm">${fmtRel(d.domain_requested_at)}</td></tr>`).join('')}</tbody></table></div>` : ''}
        <h3 style="font-size:15px;margin:26px 0 10px">Rotinas automáticas</h3>
        <div class="table-wrap"><table class="t"><thead><tr><th>Rotina</th><th class="hm">Frequência</th><th>Última execução</th><th class="hm">Resultado</th><th></th></tr></thead><tbody>
        ${J.map(j => `<tr><td><b style="font-weight:550">${esc(j.name)}</b></td><td class="sub hm">a cada ${j.every_hours} h</td><td class="sub">${j.last ? fmtRel(j.last.started_at) : 'ainda não executou'} ${j.last ? badge(j.last.ok ? 'ok' : 'falhou', j.last.ok ? 'success' : 'destructive') : ''}</td><td class="sub hm">${esc(j.last ? j.last.detail || '' : '')}</td><td class="r"><button class="btn ghost sm" data-run="${j.name}">Executar agora</button></td></tr>`).join('')}
        </tbody></table></div>`;
      box.querySelectorAll('[data-plan]').forEach(b => b.onclick = () => setPlan(O, O.companies.find(c => c.id === b.dataset.plan)));
      box.querySelectorAll('[data-one]').forEach(b => b.onclick = () => oneTime(O.companies.find(c => c.id === b.dataset.one)));
      box.querySelectorAll('[data-ch]').forEach(b => b.onclick = () => charges(O.companies.find(c => c.id === b.dataset.ch)));
      box.querySelectorAll('[data-ai]').forEach(b => b.onclick = () => aiLimit(O.companies.find(c => c.id === b.dataset.ai)));
      box.querySelectorAll('[data-arc]').forEach(b => b.onclick = () => archive(O.companies.find(c => c.id === b.dataset.arc)));
      box.querySelectorAll('[data-res]').forEach(b => b.onclick = async () => { busy(b, true); try { await post(`/admin/companies/${b.dataset.res}/archive`, { restore: true }); toast('Empresa restaurada', { tone: 'success' }); load(); } catch (x) { toastError(x); busy(b, false); } });
      box.querySelectorAll('[data-run]').forEach(b => b.onclick = async () => { busy(b, true); try { const r = await post(`/admin/jobs/${b.dataset.run}/run`); toast(r.ok ? `Concluída: ${r.detail || 'ok'}` : `Falhou: ${r.detail}`, { tone: r.ok ? 'success' : 'error' }); load(); } catch (x) { toastError(x); busy(b, false); } });
    } catch (e) { box.innerHTML = errorBox(e); $('[data-retry]', box).onclick = load; }
  }
  function aiLimit(c) {
    const m = modal({ title: `Créditos da BOUT IA · ${c.name}`, size: 'sm', body: `<form id="af" class="stack"><p class="muted">Usadas este mês: <b>${c.ai.used}</b> de <b>${c.ai.limit}</b> perguntas (${esc(c.plan)}).</p>
      <label class="field"><span>Perguntas por mês (sob medida)</span><input class="input" name="limit" inputmode="numeric" value="${c.ai_custom != null ? c.ai_custom : ''}" placeholder="Vazio = limite do plano"></label>
      <p class="hint">Use para o Enterprise ou acertos comerciais. Deixe vazio para voltar ao limite do plano.</p></form>`,
      actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="af">Salvar</button>' });
    $('#af', m.el).onsubmit = async e => { e.preventDefault(); const v = e.target.limit.value.trim();
      try { await put(`/admin/companies/${c.id}/ai-limit`, { limit: v === '' ? null : Number(v) }); m.close(); toast('Créditos atualizados', { tone: 'success' }); load(); } catch (x) { toastError(x); } };
  }
  function archive(c) {
    const m = modal({ title: `Arquivar ${c.name}?`, size: 'sm', body: `<div class="stack"><p class="muted">A empresa sai das listas e dos números do Painel, e os membros deixam de acessá-la. <b>Nenhum dado é apagado</b>: dá para restaurar depois em "Empresas arquivadas".</p><label class="check"><input type="checkbox" id="ok">Quero arquivar esta empresa</label></div>`,
      actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn danger" id="go" disabled>Arquivar</button>' });
    $('#ok', m.el).onchange = e => { $('#go', m.el).disabled = !e.target.checked; };
    $('#go', m.el).onclick = async () => { const b = $('#go', m.el); busy(b, true);
      try { await post(`/admin/companies/${c.id}/archive`, { confirm: true }); m.close(); toast('Empresa arquivada', { tone: 'success' }); await app.refresh(false); load(); } catch (x) { toastError(x); busy(b, false); } };
  }
  function setPlan(O, c) {
    const m = modal({ title: `Plano de ${c.name}`, size: 'sm', body: `<form id="pf" class="stack"><label class="field"><span>Plano (definido manualmente, sem cobrança)</span><select class="select" name="planId">${opts(O.plans.map(p => [p.id, `${p.name} · ${brl(p.price_cents)}`]), c.plan_id)}</select></label>${c.recurring ? '<p class="hint">Esta empresa tem assinatura recorrente no cartão. O acesso muda na hora; a mensalidade nunca sobe por aqui (sem cobrança extra sem o aceite da empresa) e só baixa se o novo plano mensal for mais barato. Para cobrar um plano mais caro, a empresa troca em Plano e pagamentos.</p>' : '<p class="hint">Use para Enterprise, cortesias ou acertos. Para cobrar, a empresa assina em Plano e pagamentos.</p>'}</form>`,
      actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="pf">Salvar</button>' });
    $('#pf', m.el).onsubmit = async e => { e.preventDefault(); try { const r = await put(`/admin/companies/${c.id}/plan`, { planId: e.target.planId.value }); m.close(); toast(r.price_lowered ? 'Plano atualizado e mensalidade reduzida no Asaas' : 'Plano atualizado', { tone: 'success' }); load(); } catch (x) { toastError(x); } };
  }
  function oneTime(c) {
    const m = modal({ title: `Cobrança única · ${c.name}`, body: `<form id="of" class="stack"><label class="field"><span>Descrição</span><input class="input" name="description" required maxlength="300" placeholder="Ex.: Implantação e treinamento da equipe"></label>
      <div class="form-grid"><label class="field"><span>Valor (R$)</span><input class="input" name="amount" required inputmode="decimal" placeholder="0,00"></label><label class="field"><span>Vencimento</span><input class="input" type="date" name="dueDate" value="${localToday()}" min="${localToday()}" required></label></div>
      <label class="check"><input type="checkbox" name="ok" required>Confirmo que a empresa concordou com esta cobrança</label><p class="hint">A empresa recebe um aviso e paga na página segura do Asaas (Pix, boleto ou cartão).</p></form>`,
      actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="of" id="ob">Gerar cobrança</button>' });
    $('#of', m.el).onsubmit = async e => {
      e.preventDefault(); const f = e.target, cents = parseMoney(f.amount.value);
      if (!Number.isFinite(cents) || cents < 500) return toast('Valor mínimo de R$ 5,00', { tone: 'error' });
      const b = $('#ob', m.el); busy(b, true);
      try { await post(`/admin/companies/${c.id}/charges`, { description: f.description.value, amountCents: cents, dueDate: f.dueDate.value, confirm: f.ok.checked }); m.close(); toast(`Cobrança de ${brl(cents)} gerada`, { tone: 'success' }); load(); }
      catch (x) { toastError(x); busy(b, false); }
    };
  }
  async function charges(c) {
    const m = modal({ title: `Cobranças · ${c.name}`, size: 'lg', body: skeleton(3) });
    try {
      const r = await get(`/admin/companies/${c.id}/charges`);
      $('.modal-b', m.el).innerHTML = r.charges.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Descrição</th><th>Vencimento</th><th class="r">Valor</th><th>Situação</th></tr></thead><tbody>${r.charges.map(x => `<tr><td>${esc(x.description)}<div class="hint">${x.kind === 'subscription' ? 'Mensal' : 'Única'}</div></td><td class="sub">${fmtDateFull(x.due_date)}</td><td class="r num">${brl(x.amount_cents)}</td><td>${badge(...CHARGE[x.status])}</td></tr>`).join('')}</tbody></table></div>` : empty('file-text', 'Nenhuma cobrança');
    } catch (e) { $('.modal-b', m.el).innerHTML = errorBox(e, false); }
  }
  await load();
}
