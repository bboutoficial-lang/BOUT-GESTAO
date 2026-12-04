// Atendimento › Funcionário IA: liga/desliga, o que a IA sabe e pode fazer, modelos da Meta (para lembretes e
// follow-ups fora das 24 h), teste sem risco, o que fez hoje e conversas esperando uma pessoa.
import { get, post, put } from '../api.js';
import { $, $$, esc, icon, errorBox, skeleton, toast, toastError, busy, badge, opts, fmtDateTime, fmtRel } from '../ui.js';

const TPL = { approved: ['Aprovado', 'success'], pending: ['Em análise na Meta', 'warning'], rejected: ['Recusado', 'destructive'], paused: ['Pausado pela Meta', 'warning'], disabled: ['Desativado pela Meta', 'destructive'], unknown: ['Verificar', 'neutral'] };
const KIND = { reply: ['Respondeu', 'message-circle'], book: ['Marcou horário', 'calendar'], cancel: ['Cancelou horário', 'calendar'], handoff: ['Passou para a equipe', 'user'], followup: ['Follow-up', 'zap'],
  reminder: ['Lembrete de horário', 'clock'], charge: ['Lembrete de pagamento', 'wallet'], summary: ['Resumo ao cliente', 'file-text'], owner_report: ['Resumo do dia', 'bar-chart'], error: ['Erro', 'alert-triangle'] };

export default async function renderAgent({ box, can, onGoConfig }) {
  let G, chat = [];
  async function show() {
    box.innerHTML = skeleton(6);
    try { G = await get('/agent'); draw(); } catch (e) { box.innerHTML = errorBox(e); const r = $('[data-retry]', box); if (r) r.onclick = show; }
  }
  const sw = (name, on, label, hint, disabled) => `<label class="row" style="gap:12px;align-items:flex-start;padding:10px 0;border-bottom:1px solid var(--border);cursor:pointer">
      <span class="switch" style="margin-top:2px"><input type="checkbox" name="${name}" ${on ? 'checked' : ''} ${disabled ? 'disabled' : ''}><i></i></span>
      <span class="grow"><b style="font-weight:600">${label}</b>${hint ? `<br><span class="hint">${hint}</span>` : ''}</span></label>`;

  function draw() {
    const s = G.settings, M = can.manage, warn = [];
    if (!G.configured) warn.push('A BOUT IA ainda não foi configurada neste servidor. Fale com a equipe BOUT.');
    if (!G.channel) warn.push('Conecte o WhatsApp oficial em Configurar para o funcionário IA atender.');
    if (G.credits.limit === 0) warn.push('Seu plano não inclui créditos da BOUT IA.');
    const approved = G.templates.filter(t => t.status === 'approved').length;
    const k = (label, v, ic) => `<div class="card kpi" style="padding:14px"><div class="l">${icon(ic)}${label}</div><div class="v num">${v}</div></div>`;
    box.innerHTML = `<div class="stack">
      <div class="card"><div class="row" style="gap:12px;align-items:center;flex-wrap:wrap">${icon('sparkles')}
        <div class="grow"><h3 style="margin:0;font-size:16px">${esc(s.name)} · funcionário IA</h3>
          <p class="hint" style="margin:4px 0 0">Atende seus clientes no WhatsApp e no Instagram 24 horas: responde dúvidas, marca horários, envia resumos, lembretes e follow-ups, e chama uma pessoa quando precisa.</p></div>
        ${s.enabled ? badge('Atendendo', 'success') : badge('Desligado', 'neutral')}
        ${M ? `<button class="btn ${s.enabled ? 'secondary' : 'primary'}" id="agOn" ${!s.enabled && warn.length ? 'disabled' : ''}>${s.enabled ? 'Desligar' : 'Ligar funcionário IA'}</button>` : ''}</div>
        ${warn.length ? `<div style="margin-top:10px">${warn.map(w => `<p class="hint dn" style="margin:4px 0">${icon('alert-triangle')} ${esc(w)}${w.includes('Configurar') && onGoConfig ? ' <a href="#" data-cfg>Abrir Configurar</a>' : ''}</p>`).join('')}</div>` : ''}
        ${s.enabled ? `<p class="hint" style="margin:10px 0 0">${icon('check')} <b>Ligado 24 horas</b>: ele roda no servidor da BOUT e responde mesmo com o app, o celular e o computador desligados. Mensagens que chegarem durante uma atualização do sistema são respondidas assim que ele volta (em até 1 minuto).${s.resume_after_min ? ` Se a equipe assumir uma conversa e o cliente ficar ${s.resume_after_min >= 60 ? s.resume_after_min / 60 + ' h' : s.resume_after_min + ' min'} sem resposta, ele volta a atender.` : ''}</p>` : ''}
        <p class="hint" style="margin:10px 0 0">Créditos da BOUT IA: <b class="num">${G.credits.left}</b> de ${G.credits.limit} neste mês (renovam em ${esc(G.credits.renews)}). Cada conversa atendida no dia usa 1 crédito. Sem crédito, as conversas vão para a equipe.</p></div>

      <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px">
        ${k('Conversas hoje', G.today.convs, 'message-circle')}${k('Horários marcados', G.today.booked, 'calendar')}${k('Follow-ups', G.today.followups, 'zap')}
        ${k('Lembretes', G.today.reminders + G.today.charges, 'clock')}${k('Passadas p/ equipe', G.today.handoffs, 'user')}</div>

      ${G.waiting.length ? `<div class="card"><h3 style="font-size:15px;margin:0 0 6px">Esperando uma pessoa</h3>${G.waiting.map(w => `<a class="row" href="#/atendimento?c=${esc(w.id)}" style="gap:10px;align-items:center;padding:8px 0;border-bottom:1px solid var(--border);color:inherit;text-decoration:none">${icon('user')}<span class="grow"><b style="font-weight:600">${esc(w.contact_name)}</b> <span class="hint">· ${esc(w.ai_note || '')}</span></span><span class="hint">${fmtRel(w.last_message_at)}</span></a>`).join('')}</div>` : ''}

      ${M ? `<form class="card" id="agF"><h3 style="font-size:15px;margin:0 0 10px">Como ele atende</h3>
        <div class="row" style="gap:10px;flex-wrap:wrap">
          <label class="field" style="width:220px"><span>Nome no WhatsApp</span><input class="input" name="name" maxlength="40" value="${esc(s.name)}"></label>
          <label class="field" style="width:220px"><span>Nome no Instagram</span><input class="input" name="instagram_name" maxlength="40" value="${esc(s.instagram_name || '')}" placeholder="${esc(s.name)}" title="Vazio: usa o mesmo nome do WhatsApp"></label>
          <label class="field" style="width:240px"><span>Jeito de falar</span><select class="select" name="tone">${opts([['friendly', 'Simpático e acolhedor'], ['formal', 'Educado e profissional'], ['casual', 'Descontraído']], s.tone)}</select></label></div>
        <label class="field"><span>O que ele precisa saber sobre a sua empresa</span><textarea class="textarea" name="knowledge" rows="8" maxlength="8000" placeholder="Endereço e como chegar&#10;O que vocês fazem e o que NÃO fazem&#10;Formas de pagamento, entrega, garantia, trocas&#10;Perguntas que os clientes sempre fazem, com a resposta">${esc(s.knowledge || '')}</textarea></label>
        <p class="hint" style="margin:-4px 0 10px">Ele só responde com o que está escrito aqui e com os dados do sistema (serviços, preços e horários livres da Agenda). O que não souber, passa para a equipe.</p>
        <label class="field"><span>Menu de atendimento (uma opção por linha)</span><textarea class="textarea" name="menu" rows="4" maxlength="400" placeholder="Agendar apresentação&#10;Conhecer planos e preços&#10;Tirar dúvidas&#10;Falar com uma pessoa">${esc(s.menu || '')}</textarea></label>
        <p class="hint" style="margin:-4px 0 10px">No começo da conversa o cliente recebe essas opções para tocar no WhatsApp e ele segue o atendimento passo a passo (serviço, horário, confirmação), sempre com opções. De 2 a 10 opções, até 24 letras cada. Em branco, ele atende sem menu.</p>
        <label class="field"><span>Como pagar (vai nos lembretes de pagamento)</span><input class="input" name="payment_info" maxlength="300" value="${esc(s.payment_info || '')}" placeholder="Ex.: Pix pelo CNPJ 00.000.000/0001-00 ou link de pagamento"></label>
        <label class="field"><span>Quando a equipe assumir uma conversa e não responder o cliente</span><select class="select" name="resume_after_min">${opts([['', 'A IA só volta quando alguém devolver'], ['15', 'A IA volta a atender depois de 15 minutos'], ['30', 'A IA volta a atender depois de 30 minutos'], ['60', 'A IA volta a atender depois de 1 hora'], ['120', 'A IA volta a atender depois de 2 horas']], s.resume_after_min ? String(s.resume_after_min) : '')}</select></label>
        <p class="hint" style="margin:-4px 0 10px">Quando alguém da equipe responde, a IA pausa naquela conversa. Com a volta automática, se o cliente escrever de novo e ninguém responder no tempo escolhido (à noite, por exemplo), ela volta a atender. O botão "Pausar IA" da conversa continua valendo até alguém devolver.</p>
        <h3 style="font-size:15px;margin:16px 0 0">O que ele pode fazer</h3>
        ${sw('can_book', s.can_book, 'Marcar e cancelar horários na Agenda', G.modules.schedule ? 'Só serviços e profissionais liberados para agendamento online, com a antecedência e o prazo da Agenda.' : 'Ative o módulo Agenda para usar.', !G.modules.schedule)}
        ${sw('can_charges', s.can_charges, 'Informar cobranças em aberto do cliente', G.modules.finance ? 'Contas a receber do próprio cliente, com a forma de pagamento acima.' : 'Ative o Financeiro para usar.', !G.modules.finance)}
        ${sw('send_summary', s.send_summary, 'Enviar resumo ao cliente', 'No fim do atendimento, o cliente recebe o que foi combinado: horário, valores e próximos passos.')}
        ${sw('followups', s.followups, 'Fazer follow-up', 'Quando o cliente fica de pensar, ele marca um retorno e chama de novo no dia certo (até 3 vezes).')}
        ${sw('reminders', s.reminders, 'Lembrar o cliente antes do horário', `<span class="row" style="gap:6px;align-items:center;margin-top:4px">Enviar <input class="input num" name="reminder_hours" type="number" min="1" max="72" value="${s.reminder_hours}" style="width:72px;height:30px"> horas antes</span>`)}
        ${sw('charge_reminders', s.charge_reminders, 'Lembrar pagamento no vencimento', 'Contas a receber que vencem hoje ou amanhã, com a forma de pagamento acima.', !G.modules.finance)}
        ${sw('daily_report', s.daily_report, 'Resumo do dia para o dono', `<span class="row" style="gap:6px;align-items:center;margin-top:4px;flex-wrap:wrap">às <select class="select" name="report_hour" style="width:90px;height:30px">${opts(Array.from({ length: 18 }, (_, i) => [i + 6, `${i + 6}h`]), s.report_hour)}</select> no sino e no WhatsApp <input class="input" name="owner_phone" maxlength="20" placeholder="(11) 99999-0000" value="${esc(s.owner_phone ? s.owner_phone.replace(/^55/, '') : '')}" style="width:160px;height:30px"></span>`)}
        <div class="row" style="margin-top:14px"><span class="grow"></span><button class="btn primary" type="submit">Salvar</button></div></form>` : ''}

      <div class="card"><div class="row" style="gap:10px;align-items:center;flex-wrap:wrap"><h3 style="font-size:15px;margin:0" class="grow">Modelos de mensagem da Meta</h3>
          ${M && G.channel ? `${G.channel.waba ? `<button class="btn secondary sm" id="agSync">${icon('rotate-ccw')}Atualizar situação</button>` : ''}<button class="btn primary sm" id="agSub" ${G.channel.waba ? '' : 'disabled'}>${icon('zap')}Enviar para aprovação</button>` : ''}</div>
        <p class="hint" style="margin:6px 0 10px">Pelas regras do WhatsApp, quem não mandou mensagem nas últimas 24 horas só pode receber modelos aprovados pela Meta. Eles são usados nos lembretes, follow-ups e no resumo do dia. <b>A Meta cobra cada mensagem de modelo na conta da sua empresa</b>, não na BOUT. Dentro das 24 horas, a mensagem vai como texto normal, sem esse custo.
          ${G.channel && !G.channel.waba ? ' Para enviar os modelos, informe a Identificação da conta do WhatsApp Business no canal (Configurar).' : ''} ${approved < 4 ? `Enquanto um modelo não for aprovado, essa mensagem só sai para quem falou com você nas últimas 24 horas.` : ''}</p>
        ${G.templates.map(t => `<div style="padding:8px 0;border-bottom:1px solid var(--border)"><div class="row" style="gap:8px;align-items:center;flex-wrap:wrap"><b style="font-weight:600" class="grow">${esc(t.label)}</b>${t.status ? badge(...TPL[t.status]) : badge('Não enviado', 'neutral')}</div>
          <p class="hint" style="margin:4px 0 0">${esc(t.text)}</p>${t.reason ? `<p class="hint dn" style="margin:4px 0 0">Motivo: ${esc(t.reason)}</p>` : ''}</div>`).join('')}</div>

      ${M && G.configured ? `<div class="card"><div class="row" style="gap:10px;align-items:center"><h3 style="font-size:15px;margin:0" class="grow">Testar sem risco</h3><button class="btn ghost sm" id="tNew">Nova conversa</button></div>
        <p class="hint" style="margin:6px 0 10px">Escreva como se fosse um cliente. Nada é marcado, cancelado ou enviado. Cada resposta usa 1 crédito.</p>
        <div class="ibx-thr" id="tThr" style="max-height:320px">${chatHtml()}</div>
        <div class="row" style="gap:8px;margin-top:10px;align-items:flex-end"><label class="field grow" style="margin:0"><textarea class="textarea" id="tMsg" rows="2" maxlength="2000" placeholder="Ex.: Oi, quanto custa o corte? Tem horário amanhã?" aria-label="Mensagem de teste"></textarea></label><button class="btn primary" id="tSend">Enviar</button></div></div>` : ''}

      <div class="card"><h3 style="font-size:15px;margin:0 0 6px">O que ele fez</h3>${G.actions.length ? G.actions.map(a => { const [t, ic] = KIND[a.kind] || [a.kind, 'info'];
        return `<div class="row" style="gap:10px;align-items:center;padding:8px 0;border-bottom:1px solid var(--border)">${icon(ic)}<span class="grow"><b style="font-weight:600">${t}</b>${a.detail ? ` <span class="hint">· ${esc(a.detail)}</span>` : ''}</span>${a.conversation_id ? `<a class="btn ghost sm" href="#/atendimento?c=${esc(a.conversation_id)}">Ver</a>` : ''}<span class="hint">${fmtDateTime(a.created_at)}</span></div>`; }).join('')
        : '<p class="hint" style="margin:0">Nada ainda. Quando ele atender, tudo aparece aqui.</p>'}</div></div>`;
    wire();
  }
  function chatHtml() {
    const lastBot = chat.length - 1;
    return chat.length ? chat.map((m, i) => `<div class="ibx-b ${m.role === 'user' ? 'in' : 'out'}"><span class="hint">${m.role === 'user' ? 'Cliente (teste)' : esc(G.settings.name)}</span>${esc(m.content).replace(/\n/g, '<br>')}${m.flags ? `<div class="chips" style="margin-top:6px">${m.flags}</div>` : ''}${m.options && m.options.length ? `<div class="row" style="gap:6px;flex-wrap:wrap;margin-top:8px">${m.options.map(o => `<button class="btn secondary sm" type="button" data-op="${esc(o)}" ${i === lastBot ? '' : 'disabled'}>${esc(o)}</button>`).join('')}</div>` : ''}</div>`).join('')
      : '<p class="hint" style="margin:8px">A conversa de teste aparece aqui.</p>';
  }
  function wire() {
    const cfg = $('[data-cfg]', box); if (cfg) cfg.onclick = e => { e.preventDefault(); onGoConfig(); };
    const on = $('#agOn', box); if (on) on.onclick = async ev => {
      busy(ev.currentTarget, true);
      try { await put('/agent/settings', { enabled: !G.settings.enabled }); toast(G.settings.enabled ? 'Funcionário IA desligado' : 'Funcionário IA ligado: ele já responde as novas mensagens do WhatsApp', { tone: 'success' }); show(); }
      catch (x) { toastError(x); busy(ev.currentTarget, false); }
    };
    const f = $('#agF', box); if (f) f.onsubmit = async ev => {
      ev.preventDefault(); const btn = $('button[type=submit]', f), v = n => f.elements[n];
      const body = { name: v('name').value.trim(), instagram_name: v('instagram_name').value.trim(), tone: v('tone').value, knowledge: v('knowledge').value.trim(), menu: v('menu').value.trim(), payment_info: v('payment_info').value.trim(), reminder_hours: Number(v('reminder_hours').value), report_hour: Number(v('report_hour').value), owner_phone: v('owner_phone').value.trim(), resume_after_min: v('resume_after_min').value ? Number(v('resume_after_min').value) : 0 };
      for (const k of ['can_book', 'can_charges', 'send_summary', 'followups', 'reminders', 'charge_reminders', 'daily_report']) body[k] = v(k).checked;
      busy(btn, true);
      try { await put('/agent/settings', body); toast('Funcionário IA salvo', { tone: 'success' }); show(); } catch (x) { toastError(x); busy(btn, false); }
    };
    const sub = $('#agSub', box); if (sub) sub.onclick = async ev => {
      busy(ev.currentTarget, true);
      try { const r = await post('/agent/templates/submit'); toast(r.errors && r.errors.length ? `Alguns modelos não foram enviados: ${r.errors[0]}` : 'Modelos enviados. A Meta costuma analisar em algumas horas.', { tone: r.errors && r.errors.length ? 'error' : 'success' }); show(); }
      catch (x) { toastError(x); busy(ev.currentTarget, false); }
    };
    const sy = $('#agSync', box); if (sy) sy.onclick = async ev => { busy(ev.currentTarget, true); try { await post('/agent/templates/sync'); toast('Situação atualizada', { tone: 'success' }); show(); } catch (x) { toastError(x); busy(ev.currentTarget, false); } };
    const tNew = $('#tNew', box); if (tNew) tNew.onclick = () => { chat = []; $('#tThr', box).innerHTML = chatHtml(); };
    const tSend = $('#tSend', box); if (tSend) tSend.onclick = async ev => {
      const msg = $('#tMsg', box), text = msg.value.trim(); if (!text) return;
      chat.push({ role: 'user', content: text }); msg.value = ''; const thr = $('#tThr', box); thr.innerHTML = chatHtml(); thr.scrollTop = thr.scrollHeight;
      busy(ev.currentTarget, true);
      try {
        const r = await post('/agent/test', { messages: chat.slice(-20).map(m => ({ role: m.role, content: m.content })) });
        const fl = [r.flags.handoff ? badge('Passaria para a equipe: ' + r.flags.handoff, 'warning') : '', r.flags.summary ? badge('Enviaria o resumo e encerraria', 'success') : '', r.flags.followup ? badge(`Follow-up em ${r.flags.followup.em}`, 'accent') : ''].join('');
        chat.push({ role: 'assistant', content: r.reply || '(sem resposta)', flags: fl, options: r.options || [] }); G.credits = r.credits;
      } catch (x) { chat.pop(); msg.value = text; toastError(x); }
      busy(ev.currentTarget, false); thr.innerHTML = chatHtml(); thr.scrollTop = thr.scrollHeight;
    };
    // Tocar numa opção da conversa de teste = o cliente escolher no WhatsApp
    const tThr = $('#tThr', box); if (tThr) tThr.onclick = ev => { const b = ev.target.closest('[data-op]'); if (!b || b.disabled || tSend.disabled) return; $('#tMsg', box).value = b.dataset.op; tSend.click(); };
    const tMsg = $('#tMsg', box); if (tMsg) tMsg.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); tSend.click(); } };
  }
  await show();
}
