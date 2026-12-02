// Plano e pagamentos: assinatura mensal, dados de cobrança e faturas (mensalidades e cobranças únicas).
import { get, post, put } from '../api.js';
import { $, esc, icon, empty, toast, toastError, busy, modal, badge, fmtDateFull } from '../ui.js';

export const brl = c => (c == null ? 'Sob consulta' : (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
export const CHARGE = { pending: ['A pagar', 'warning'], paid: ['Pago', 'success'], overdue: ['Em atraso', 'destructive'], refunded: ['Estornado', 'neutral'], canceled: ['Cancelado', 'neutral'] };
const MODES = { card_auto: ['Cartão de crédito automático', 'Você informa o cartão uma vez na página segura do Asaas e as próximas mensalidades são cobradas sozinhas, todo mês.'], manual: ['Pix, boleto ou cartão a cada mês', 'Todo mês chega uma fatura e você escolhe como pagar.'] };
const fmtDoc = d => (d && d.length === 11 ? d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4') : d && d.length === 14 ? d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5') : d || '');

export default async function render({ box, app }) {
  const load = async () => {
    const B = await get('/billing');
    const s = B.subscription || {}, P = B.profile;
    const current = s.pending_plan_id || s.plan_id;
    const st = s.canceled_at ? (s.status === 'canceled' ? ['Cancelada', 'neutral'] : [`Cancelada · acesso até ${fmtDateFull(s.current_period_end)}`, 'warning'])
      : s.status === 'active' ? ['Ativa', 'success'] : s.status === 'past_due' ? ['Em atraso', 'destructive'] : s.pending_plan_id ? ['Aguardando o primeiro pagamento', 'warning'] : ['Gerenciada pela BOUT', 'neutral'];
    box.innerHTML = `<div class="sec"><div class="sec-h"><h3>Plano e pagamentos</h3><p>Mensalidade do plano e cobranças únicas de serviços. O pagamento é feito na página segura do Asaas (Pix, boleto ou cartão); o BOUT Business não guarda dados de cartão.</p></div>
      ${!B.configured ? `<div class="callout">${icon('info')}<span>Os pagamentos ainda não foram configurados neste servidor. Enquanto isso, o plano é ajustado pela equipe BOUT e nenhuma cobrança é gerada pelo app.</span></div>` : B.environment === 'sandbox' ? `<div class="callout warning">${icon('alert-triangle')}<span><b>Ambiente de testes (sandbox).</b> As cobranças geradas aqui não são reais.</span></div>` : ''}
      <section class="card stack"><div class="row"><div class="grow"><span class="hint">Plano atual</span><h3 style="font-size:20px;margin-top:2px">${esc(s.plan || '—')}</h3></div>${badge(st[0], st[1])}</div>
        ${s.current_period_end && !s.canceled_at ? `<p class="hint">Pago até ${fmtDateFull(s.current_period_end)}. A próxima mensalidade é gerada automaticamente.</p>` : ''}
        ${s.status === 'past_due' ? `<div class="callout warning">${icon('alert-triangle')}<span>Há mensalidade em atraso. Pague pela lista de faturas abaixo para manter tudo em dia.</span></div>` : ''}
        ${s.recurring ? `<div class="row" style="flex-wrap:wrap;gap:8px"><span class="hint grow">Forma de cobrança: <b>${MODES[s.payment_mode || 'manual'][0]}</b></span><button class="btn secondary sm" id="modeSub">${icon('credit-card')}${s.payment_mode === 'card_auto' ? 'Pagar por fatura' : 'Ativar cobrança automática no cartão'}</button><button class="btn danger-ghost sm" id="cancelSub">${icon('x')}Cancelar assinatura</button></div>` : ''}</section>
      <section class="card stack"><div class="card-h" style="margin:0">${icon('building')}<h3>Dados de cobrança</h3>${P && P.linked ? '<span class="hint">vinculado ao Asaas</span>' : ''}</div>
        <form id="bp" class="form-grid">
          <label class="field full"><span>Nome ou razão social</span><input class="input" name="legal_name" value="${esc(P && P.legal_name)}" required maxlength="120"></label>
          <label class="field"><span>CPF ou CNPJ</span><input class="input" name="cpf_cnpj" value="${esc(fmtDoc(P && P.cpf_cnpj))}" required inputmode="numeric" maxlength="18"></label>
          <label class="field"><span>Telefone</span><input class="input" name="phone" value="${esc(P && P.phone)}" inputmode="tel" maxlength="20"></label>
          <label class="field full"><span>E-mail para faturas</span><input class="input" type="email" name="email" value="${esc((P && P.email) || app.S.boot.user.email)}" required maxlength="160"></label>
          <div class="full"><button class="btn secondary">Salvar dados</button></div></form></section>
      <section class="stack"><h3 style="font-size:15px">Planos mensais</h3><div class="grid g4">${B.plans.map(p => `<article class="card mod ${current === p.id ? 'on' : ''}"><div class="mod-h"><div class="grow"><b>${esc(p.name)}</b></div>${current === p.id ? badge(s.pending_plan_id ? 'Escolhido' : 'Atual', 'success') : ''}</div>
        <div class="kpi"><div class="v" style="font-size:22px">${brl(p.price_cents)}</div><span class="hint">${p.price_cents == null ? 'condições personalizadas' : 'por mês'}</span></div>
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
    const ms = $('#modeSub', box); if (ms) ms.onclick = () => changeMode(s);
  };

  function subscribe(B, plan) {
    if (!B.profile) return toast('Preencha e salve os dados de cobrança primeiro', { tone: 'error' });
    const change = B.subscription && B.subscription.recurring;
    const m = modal({ title: change ? `Mudar para ${plan.name}` : `Assinar ${plan.name}`, size: 'sm',
      body: `<div class="stack"><div class="kpi"><div class="l">Valor mensal</div><div class="v">${brl(plan.price_cents)}</div></div>
        <p class="muted">${change ? 'O novo valor vale a partir da próxima mensalidade, sem cobrança proporcional agora. Mensalidades em aberto passam para o novo valor.' : 'A primeira mensalidade vence hoje e as próximas são geradas todo mês. O pagamento é feito na página segura do Asaas, e o BOUT Business não guarda dados de cartão. O plano é ativado assim que o pagamento for confirmado.'}</p>
        ${change ? '' : `<fieldset class="stack" style="border:0;padding:0;margin:0"><span class="hint">Como prefere pagar?</span>${Object.entries(MODES).map(([k, [t, d]], i) => `<label class="check" style="align-items:flex-start"><input type="radio" name="mode" value="${k}" ${i === 0 ? 'checked' : ''}><span><b style="font-weight:550">${t}</b>${k === 'card_auto' ? ` ${badge('Recomendado', 'success')}` : ''}<br><span class="hint">${d}</span></span></label>`).join('')}</fieldset>`}
        <label class="check"><input type="checkbox" id="ok">Confirmo a ${change ? 'troca de plano' : 'assinatura mensal'} de ${brl(plan.price_cents)} por mês</label><div id="res"></div></div>`,
      actions: `<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" id="go" disabled>${change ? 'Confirmar troca' : 'Assinar e pagar'}</button>` });
    $('#ok', m.el).onchange = e => { $('#go', m.el).disabled = !e.target.checked; };
    $('#go', m.el).onclick = async () => {
      const b = $('#go', m.el); busy(b, true);
      try {
        const sel = m.el.querySelector('input[name=mode]:checked');
        const r = await post('/billing/subscribe', { planId: plan.id, confirm: true, expectedCents: plan.price_cents, mode: sel ? sel.value : undefined });
        b.hidden = true;
        $('#res', m.el).innerHTML = `<div class="callout accent">${icon('check')}<span>${r.changed ? 'Plano alterado.' : 'Assinatura criada.'} ${r.invoiceUrl ? (sel && sel.value === 'card_auto' ? 'Abra a fatura e informe o cartão; as próximas mensalidades serão cobradas sozinhas:' : 'Abra a fatura para pagar:') : 'A fatura aparece na lista em instantes.'}</span></div>${r.invoiceUrl ? `<a class="btn primary" style="margin-top:10px" href="${esc(r.invoiceUrl)}" target="_blank" rel="noopener">${icon('arrow-up-right')}Pagar agora</a>` : ''}`;
        load(); app.refresh(false);
      } catch (x) { toastError(x); busy(b, false); }
    };
  }

  function changeMode(s) {
    const to = s.payment_mode === 'card_auto' ? 'manual' : 'card_auto';
    const m = modal({ title: to === 'card_auto' ? 'Ativar cobrança automática no cartão?' : 'Voltar a pagar por fatura?', size: 'sm',
      body: `<div class="stack"><p class="muted">${MODES[to][1]} ${to === 'card_auto' ? 'Na próxima fatura em aberto, informe o cartão na página do Asaas.' : 'O cartão deixa de ser cobrado automaticamente.'} Nenhuma cobrança extra é gerada.</p><label class="check"><input type="checkbox" id="ok">Confirmo a troca para "${MODES[to][0]}"</label><div id="res"></div></div>`,
      actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn primary" id="go" disabled>Confirmar</button>' });
    $('#ok', m.el).onchange = e => { $('#go', m.el).disabled = !e.target.checked; };
    $('#go', m.el).onclick = async () => { const b = $('#go', m.el); busy(b, true);
      try {
        const r = await put('/billing/payment-mode', { mode: to, confirm: true }); b.hidden = true;
        $('#res', m.el).innerHTML = `<div class="callout accent">${icon('check')}<span>Forma de cobrança alterada.${to === 'card_auto' && r.invoiceUrl ? ' Abra a fatura em aberto e informe o cartão:' : ''}</span></div>${to === 'card_auto' && r.invoiceUrl ? `<a class="btn primary" style="margin-top:10px" href="${esc(r.invoiceUrl)}" target="_blank" rel="noopener">${icon('arrow-up-right')}Abrir fatura</a>` : ''}`;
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
