// Plano e pagamentos: assinatura mensal, dados de cobrança e faturas (mensalidades e cobranças únicas).
import { get, post, put } from '../api.js';
import { $, esc, icon, empty, toast, toastError, busy, modal, badge, fmtDateFull } from '../ui.js';

export const brl = c => (c == null ? 'Sob consulta' : (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
export const CHARGE = { pending: ['A pagar', 'warning'], paid: ['Pago', 'success'], overdue: ['Em atraso', 'destructive'], refunded: ['Estornado', 'neutral'], canceled: ['Cancelado', 'neutral'] };
const CYCLE = { monthly: 'Mensal', yearly: 'Anual' };
const lim = n => (n == null ? 'Sem limite' : n.toLocaleString('pt-BR'));
// Limites de um plano (equipe, agenda, unidades e clientes)
export const limitsHtml = list => `<div class="stack" style="gap:4px;margin:4px 0 8px">${(list || []).map(l => `<div class="row" style="justify-content:space-between;gap:8px;font-size:12.5px"><span class="hint">${esc(l.label)}</span><b>${lim(l.max)}</b></div>`).join('')}</div>`;
// Uso da empresa em cada limite do plano atual
export const usageHtml = list => (list && list.some(l => l.max != null) ? `<div class="grid g4" style="gap:10px">${list.map(l => { const full = l.max != null && l.used >= l.max;
  return `<div class="card" style="padding:12px;box-shadow:none"><span class="hint">${esc(l.label)}</span><div style="font-size:18px;font-weight:700;margin-top:2px">${l.used.toLocaleString('pt-BR')}<span class="hint" style="font-size:13px;font-weight:500"> de ${lim(l.max).toLowerCase()}</span></div>${full ? badge(l.used > l.max ? 'Acima do limite' : 'Limite atingido', 'warning') : ''}</div>`; }).join('')}</div>` : '');
const fmtDoc = d => (d && d.length === 11 ? d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4') : d && d.length === 14 ? d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5') : d || '');

export default async function render({ box, app }) {
  const load = async () => {
    const B = await get('/billing');
    const s = B.subscription || {}, P = B.profile;
    const current = s.pending_plan_id || s.plan_id;
    const st = s.canceled_at ? (s.status === 'canceled' ? ['Cancelada', 'neutral'] : [`Cancelada · acesso até ${fmtDateFull(s.current_period_end)}`, 'warning'])
      : s.status === 'active' ? ['Ativa', 'success'] : s.status === 'past_due' ? ['Em atraso', 'destructive'] : s.pending_plan_id ? ['Aguardando o primeiro pagamento', 'warning'] : ['Gerenciada pela BOUT', 'neutral'];
    box.innerHTML = `<div class="sec"><div class="sec-h"><h3>Plano e pagamentos</h3><p>Assinatura do plano no cartão de crédito, com cobrança automática, e cobranças únicas de serviços. O cartão é informado na página segura do Asaas; o BOUT Business não guarda dados de cartão.</p></div>
      ${!B.configured ? `<div class="callout">${icon('info')}<span>Os pagamentos ainda não foram configurados neste servidor. Enquanto isso, o plano é ajustado pela equipe BOUT e nenhuma cobrança é gerada pelo app.</span></div>` : B.environment === 'sandbox' ? `<div class="callout warning">${icon('alert-triangle')}<span><b>Ambiente de testes (sandbox).</b> As cobranças geradas aqui não são reais.</span></div>` : ''}
      <section class="card stack"><div class="row"><div class="grow"><span class="hint">Plano atual</span><h3 style="font-size:20px;margin-top:2px">${esc(s.plan || '—')}</h3></div>${badge(st[0], st[1])}</div>
        ${usageHtml(B.usage)}
        ${s.recurring ? `<p class="hint">Plano ${CYCLE[s.cycle] || 'Mensal'} · ${s.payment_mode === 'card_auto' ? 'cobrança automática no cartão de crédito' : 'pagamento por fatura'}</p>` : ''}
        ${s.current_period_end && !s.canceled_at ? `<p class="hint">Pago até ${fmtDateFull(s.current_period_end)}. ${s.payment_mode === 'card_auto' ? 'A renovação é cobrada automaticamente no cartão; avisamos 10 dias antes.' : 'A próxima fatura é gerada automaticamente; avisamos 10 dias antes.'}</p>` : ''}
        ${B.card_problem ? `<div class="callout warning">${icon('credit-card')}<span class="grow">Não conseguimos cobrar <b>${esc(B.card_problem.description)}</b> no cartão. Atualize o cartão para manter o plano ativo.</span><a class="btn primary sm" href="${esc(B.card_problem.invoice_url)}" target="_blank" rel="noopener">Atualizar cartão</a></div>` : ''}
        ${s.status === 'past_due' ? `<div class="callout warning">${icon('alert-triangle')}<span>Há mensalidade em atraso e o acesso aos módulos está pausado. Pague pela lista de faturas abaixo: assim que o pagamento for confirmado, o acesso é liberado na hora.</span></div>` : ''}
        ${s.recurring ? `<div class="row" style="flex-wrap:wrap;gap:8px">${s.payment_mode !== 'card_auto' ? `<button class="btn secondary sm" id="modeSub">${icon('credit-card')}Passar para cobrança automática no cartão</button>` : ''}<span class="grow"></span><button class="btn danger-ghost sm" id="cancelSub">${icon('x')}Cancelar assinatura</button></div>` : ''}</section>
      <section class="card stack"><div class="card-h" style="margin:0">${icon('building')}<h3>Dados de cobrança</h3>${P && P.linked ? '<span class="hint">vinculado ao Asaas</span>' : ''}</div>
        <form id="bp" class="form-grid">
          <label class="field full"><span>Nome ou razão social</span><input class="input" name="legal_name" value="${esc(P && P.legal_name)}" required maxlength="120"></label>
          <label class="field"><span>CPF ou CNPJ</span><input class="input" name="cpf_cnpj" value="${esc(fmtDoc(P && P.cpf_cnpj))}" required inputmode="numeric" maxlength="18"></label>
          <label class="field"><span>Telefone</span><input class="input" name="phone" value="${esc(P && P.phone)}" inputmode="tel" maxlength="20"></label>
          <label class="field full"><span>E-mail para faturas</span><input class="input" type="email" name="email" value="${esc((P && P.email) || app.S.boot.user.email)}" required maxlength="160"></label>
          <div class="full"><button class="btn secondary">Salvar dados</button></div></form></section>
      <section class="stack"><h3 style="font-size:15px">Planos mensais</h3><div class="grid g4">${B.plans.map(p => `<article class="card mod ${current === p.id ? 'on' : ''}"><div class="mod-h"><div class="grow"><b>${esc(p.name)}</b></div>${current === p.id ? badge(s.pending_plan_id ? 'Escolhido' : 'Atual', 'success') : ''}</div>
        <div class="kpi"><div class="v" style="font-size:22px">${brl(p.price_cents)}</div><span class="hint">${p.price_cents == null ? 'condições personalizadas' : 'por mês'}</span></div>
        ${limitsHtml(p.limits)}
        ${p.annual_cents ? `<div class="callout accent" style="padding:8px 10px;font-size:12.5px">${icon('zap')}<span>Anual: <b>${brl(p.annual_cents)}</b> · ${B.annual_discount_pct}% de desconto (economize ${brl(p.price_cents * 12 - p.annual_cents)})</span></div>` : ''}
        <div class="mod-f">${p.price_cents == null ? '<span class="grow">Fale com a equipe BOUT</span>' : B.configured && current !== p.id ? `<button class="btn ${s.recurring ? 'secondary' : 'primary'} sm" data-plan="${p.id}">${s.recurring ? 'Mudar para este plano' : 'Assinar'}</button>` : ''}</div></article>`).join('')}</div></section>
      <section class="stack"><h3 style="font-size:15px">Faturas</h3>${B.charges.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Descrição</th><th class="hm">Tipo</th><th>Vencimento</th><th class="r">Valor</th><th>Situação</th><th></th></tr></thead><tbody>
        ${B.charges.map(c => `<tr><td>${esc(c.description)}</td><td class="sub hm">${c.kind === 'subscription' ? 'Mensal' : 'Única'}</td><td class="sub">${fmtDateFull(c.due_date)}</td><td class="r num">${brl(c.amount_cents)}</td><td>${badge(...CHARGE[c.status])}</td>
          <td class="r">${c.invoice_url && (c.status === 'pending' || c.status === 'overdue') ? `<a class="btn primary sm" href="${esc(c.invoice_url)}" target="_blank" rel="noopener">Pagar</a>` : c.invoice_url && c.status === 'paid' ? `<a class="btn ghost sm" href="${esc(c.invoice_url)}" target="_blank" rel="noopener">Comprovante</a>` : ''}</td></tr>`).join('')}</tbody></table></div>` : empty('file-text', 'Nenhuma fatura ainda')}</section></div>`;

    $('#bp', box).onsubmit = async e => {
      e.preventDefault(); const b = e.target.querySelector('.btn'); busy(b, true);
      try { await put('/billing/profile', Object.fromEntries(new FormData(e.target))); toast('Dados de cobrança salvos', { tone: 'success' }); load(); }
      catch (x) { toastError(x); } finally { busy(b, false); }
    };
    box.querySelectorAll('[data-plan]').forEach(btn => btn.onclick = () => subscribe(B, B.plans.find(p => p.id === btn.dataset.plan)));
    const cs = $('#cancelSub', box); if (cs) cs.onclick = () => cancel(s);
    const ms = $('#modeSub', box); if (ms) ms.onclick = () => changeMode();
  };

  function subscribe(B, plan) {
    if (!B.profile) return toast('Preencha e salve os dados de cobrança primeiro', { tone: 'error' });
    const change = B.subscription && B.subscription.recurring;
    const save = plan.price_cents * 12 - plan.annual_cents;
    const m = modal({ title: change ? `Mudar para ${plan.name}` : `Assinar ${plan.name}`, size: 'sm',
      body: `<div class="stack">
        ${change ? `<div class="kpi"><div class="l">Valor mensal</div><div class="v">${brl(plan.price_cents)}</div></div><p class="muted">O novo valor vale a partir da próxima mensalidade, sem cobrança proporcional agora.</p>`
          : `<fieldset class="stack" style="border:0;padding:0;margin:0"><span class="hint">Escolha o período</span>
            <label class="check" style="align-items:flex-start"><input type="radio" name="cycle" value="yearly" checked><span><b style="font-weight:550">Anual · ${brl(plan.annual_cents)} por ano</b> ${badge(`${B.annual_discount_pct}% de desconto`, 'success')}<br><span class="hint">Equivale a ${brl(Math.round(plan.annual_cents / 12))} por mês. Você economiza ${brl(save)} no ano.</span></span></label>
            <label class="check" style="align-items:flex-start"><input type="radio" name="cycle" value="monthly"><span><b style="font-weight:550">Mensal · ${brl(plan.price_cents)} por mês</b></span></label></fieldset>
          <p class="muted">Pagamento no <b>cartão de crédito</b>, com cobrança automática a cada renovação. Você informa o cartão na página segura do Asaas, recebe um aviso 10 dias antes de cada renovação e pode cancelar quando quiser. O plano é ativado assim que o pagamento é confirmado.</p>`}
        <label class="check"><input type="checkbox" id="ok"><span id="okT"></span></label><div id="res"></div></div>`,
      actions: `<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" id="go" disabled>${change ? 'Confirmar troca' : 'Assinar no cartão'}</button>` });
    const cyc = () => { const r = m.el.querySelector('input[name=cycle]:checked'); return r ? r.value : 'monthly'; };
    const label = () => { $('#okT', m.el).textContent = change ? `Confirmo a troca de plano para ${brl(plan.price_cents)} por mês` : cyc() === 'yearly' ? `Confirmo a assinatura anual de ${brl(plan.annual_cents)}, renovada automaticamente a cada ano` : `Confirmo a assinatura mensal de ${brl(plan.price_cents)}, renovada automaticamente a cada mês`; };
    label(); m.el.querySelectorAll('input[name=cycle]').forEach(r => r.onchange = () => { label(); $('#ok', m.el).checked = false; $('#go', m.el).disabled = true; });
    $('#ok', m.el).onchange = e => { $('#go', m.el).disabled = !e.target.checked; };
    $('#go', m.el).onclick = async () => {
      const b = $('#go', m.el); busy(b, true);
      const cycle = change ? undefined : cyc();
      try {
        const r = await post('/billing/subscribe', { planId: plan.id, confirm: true, cycle, expectedCents: cycle === 'yearly' ? plan.annual_cents : plan.price_cents });
        b.hidden = true;
        $('#res', m.el).innerHTML = `<div class="callout accent">${icon('check')}<span>${r.changed ? 'Plano alterado.' : 'Assinatura criada.'} ${r.invoiceUrl ? (r.changed ? 'Fatura em aberto:' : 'Abra a fatura e informe o cartão de crédito:') : 'A fatura aparece na lista em instantes.'}</span></div>${r.invoiceUrl ? `<a class="btn primary" style="margin-top:10px" href="${esc(r.invoiceUrl)}" target="_blank" rel="noopener">${icon('credit-card')}${r.changed ? 'Abrir fatura' : 'Informar cartão e pagar'}</a>` : ''}`;
        load(); app.refresh(false);
      } catch (x) { toastError(x); busy(b, false); }
    };
  }

  function changeMode() {
    const m = modal({ title: 'Passar para cobrança automática no cartão?', size: 'sm',
      body: `<div class="stack"><p class="muted">Na próxima fatura em aberto, informe o cartão de crédito na página segura do Asaas. Depois disso, as renovações são cobradas automaticamente, com aviso 10 dias antes. Nenhuma cobrança extra é gerada.</p><label class="check"><input type="checkbox" id="ok">Confirmo a cobrança automática no cartão</label><div id="res"></div></div>`,
      actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn primary" id="go" disabled>Confirmar</button>' });
    $('#ok', m.el).onchange = e => { $('#go', m.el).disabled = !e.target.checked; };
    $('#go', m.el).onclick = async () => { const b = $('#go', m.el); busy(b, true);
      try {
        const r = await put('/billing/payment-mode', { mode: 'card_auto', confirm: true }); b.hidden = true;
        $('#res', m.el).innerHTML = `<div class="callout accent">${icon('check')}<span>Pronto.${r.invoiceUrl ? ' Abra a fatura em aberto e informe o cartão:' : ''}</span></div>${r.invoiceUrl ? `<a class="btn primary" style="margin-top:10px" href="${esc(r.invoiceUrl)}" target="_blank" rel="noopener">${icon('credit-card')}Abrir fatura</a>` : ''}`;
        load();
      } catch (x) { toastError(x); busy(b, false); } };
  }

  async function cancel(s) {
    const m = modal({ title: 'Cancelar assinatura?', size: 'sm', body: `<div class="stack"><p class="muted">Nenhuma nova mensalidade será gerada. ${s.current_period_end ? `Você mantém o acesso até <b>${fmtDateFull(s.current_period_end)}</b>.` : ''} Os dados da empresa ficam guardados.</p><label class="check"><input type="checkbox" id="ok">Quero cancelar a assinatura</label></div>`,
      actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn danger" id="go" disabled>Cancelar assinatura</button>' });
    $('#ok', m.el).onchange = e => { $('#go', m.el).disabled = !e.target.checked; };
    $('#go', m.el).onclick = async () => { try { await post('/billing/cancel', { confirm: true }); m.close(); toast('Assinatura cancelada'); load(); } catch (x) { toastError(x); } };
  }
  await load();
}
