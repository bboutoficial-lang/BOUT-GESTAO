// BOUT Accounting: relacionamento com o contador.
// #/contabil      → empresa: conectar o próprio contador ou contratar da rede BOUT; documentos, guias, obrigações,
//                   solicitações, relatórios, mensagens e histórico; encerrar o vínculo a qualquer momento.
// #/contabil-pro  → contador (clientes, convites, propostas) e equipe BOUT (encaminhar pedidos, cadastrar contadores).
import { get, post, put } from '../api.js';
import { $, $$, esc, icon, empty, errorBox, skeleton, modal, toast, toastError, busy, opts, badge, fmtDateTime, fmtDateFull, confirmDialog } from '../ui.js';

const brl = c => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const cents = v => { const s = String(v || '').trim().replace(/[R$\s]/g, ''); if (!s) return NaN; const n = Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s); return Number.isFinite(n) ? Math.round(n * 100) : NaN; };
const nl = s => esc(s).replace(/\n/g, '<br>');
const br = d => (d ? d.split('-').reverse().join('/') : '—');
const comp = c => (c ? `${c.slice(5, 7)}/${c.slice(0, 4)}` : '—');
const readFile = f => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(f); });
const TT = { open: 'warning', in_progress: 'accent', done: 'success', canceled: 'neutral' };

export default async function render({ root, query, app, route }) {
  const PRO = route.path === 'contabil-pro';
  root.innerHTML = `<div class="ph"><div><h2>${esc(app.label(route))}</h2><p>${PRO ? 'Empresas que você atende pelo BOUT, convites e pedidos de proposta.' : 'Tudo o que você troca com o seu contador em um lugar: documentos, guias, prazos e conversas.'}</p></div>${PRO ? '' : `<a class="btn secondary" href="#/parceiros?marcar=accounting">${icon('calendar')}Agendar com contador</a>`}</div><div id="acB">${skeleton(5)}</div>`;
  const box = $('#acB', root);
  const disc = d => `<div class="card" style="padding:12px 16px;margin-bottom:16px"><div class="row" style="gap:10px;align-items:flex-start">${icon('calculator')}<span class="hint" style="margin:0">${esc(d)}</span></div></div>`;
  const fail = e => { box.innerHTML = errorBox(e); const r = $('[data-retry]', box); if (r) r.onclick = start; };
  async function start() { box.innerHTML = skeleton(5); try { if (PRO) await proHome(); else await company(); } catch (e) { fail(e); } }

  /* ===== empresa ===== */
  async function company() {
    const A = await get('/accounting'), M = A.can.manage;
    if (A.link && A.link.status === 'active') return workspace('/accounting/w', false, query.get('aba'));
    const pend = A.link && A.link.status === 'pending' ? A.link : null, hire = A.hires[0];
    box.innerHTML = `${disc(A.disclaimer)}
      ${pend ? `<div class="card" style="margin-bottom:16px"><div class="row" style="gap:10px;align-items:center;flex-wrap:wrap">${icon('clock')}<span class="grow">Convite enviado para <b>${esc(pend.professional.name)}</b> <span class="hint">${esc(pend.professional.crc)}</span>. Assim que ele aceitar, a central abre aqui.</span>${M ? '<button class="btn secondary sm" data-endinv>Cancelar convite</button>' : ''}</div></div>` : ''}
      ${hire ? `<div class="card" style="margin-bottom:16px"><div class="row" style="gap:8px;align-items:center;flex-wrap:wrap"><h3 style="font-size:15px;margin:0" class="grow">Contratação pela rede BOUT</h3>${badge(hire.status_label, hire.status === 'proposal' ? 'accent' : 'neutral')}${M ? `<button class="btn ghost sm" data-hcancel="${hire.id}">Cancelar pedido</button>` : ''}</div>
          <p class="hint" style="margin:6px 0 0">${esc(hire.regime_label)} · ${hire.employees} funcionário(s) · pedido em ${fmtDateTime(hire.created_at)}${hire.professional ? ` · contador: <b>${esc(hire.professional.name)}</b> (${esc(hire.professional.crc)}${hire.professional.firm ? ' · ' + esc(hire.professional.firm) : ''})` : ''}</p>
          ${hire.proposals.filter(p => p.status === 'sent').map(p => `<div style="margin-top:12px;padding:12px;border:1px solid var(--border);border-radius:10px"><b class="num" style="font-size:17px">${brl(p.monthly_fee_cents)} por mês</b><p style="margin:6px 0 0">${nl(p.scope)}</p>${p.terms ? `<p class="hint" style="margin:6px 0 0">Condições: ${esc(p.terms)}</p>` : ''}
            ${M ? `<div class="row" style="gap:8px;margin-top:10px"><button class="btn primary sm" data-acc="${p.id}" data-fee="${p.monthly_fee_cents}">Aceitar e contratar</button><button class="btn secondary sm" data-dec="${p.id}">Recusar</button></div><p class="hint" style="margin:6px 0 0">O BOUT não cobra: o honorário é combinado e pago direto ao contador.</p>` : ''}</div>`).join('')}</div>` : ''}
      ${!pend && !hire && M ? `<div class="grid g2">
        <div class="card"><h3 style="font-size:15px;margin:0 0 6px">Conectar o meu contador</h3><p class="hint" style="margin:0 0 12px">Se o seu contador já usa o BOUT, informe o e-mail da conta dele. Ele recebe o convite e aceita.</p>
          <div class="row" style="gap:8px"><input class="input grow" id="cEmail" type="email" placeholder="contador@escritorio.com.br" aria-label="E-mail do contador"><button class="btn primary" data-connect>Convidar</button></div></div>
        <div class="card"><h3 style="font-size:15px;margin:0 0 6px">Contratar um contador da rede BOUT</h3><p class="hint" style="margin:0 0 12px">A equipe BOUT encaminha para um contador habilitado no CRC, que envia a proposta com o honorário mensal.</p>
          <div class="form-grid"><label class="field"><span>Regime tributário</span><select class="select" id="hReg">${opts(Object.entries(A.regimes), 'simples')}</select></label><label class="field"><span>Funcionários</span><input class="input num" id="hEmp" type="number" min="0" value="0"></label>
          <label class="field full"><span>Observações</span><input class="input" id="hNotes" maxlength="1000" placeholder="Ex.: comércio com 2 lojas, emito notas de serviço"></label></div>
          <button class="btn primary" data-hire style="margin-top:12px">Pedir proposta</button></div></div>` : !pend && !hire ? empty('calculator', 'Nenhum contador conectado', 'Peça a um administrador para conectar ou contratar um contador.') : ''}`;
    const reload = () => start();
    const cn = $('[data-connect]', box); if (cn) cn.onclick = async ev => { busy(ev.currentTarget, true); try { await post('/accounting/connect', { email: $('#cEmail', box).value.trim() }); toast('Convite enviado', { tone: 'success' }); reload(); } catch (x) { toastError(x); busy(ev.currentTarget, false); } };
    const hb = $('[data-hire]', box); if (hb) hb.onclick = async ev => { busy(ev.currentTarget, true); try { await post('/accounting/hire', { regime: $('#hReg', box).value, employees: Number($('#hEmp', box).value || 0), notes: $('#hNotes', box).value }); toast('Pedido enviado à equipe BOUT', { tone: 'success' }); reload(); } catch (x) { toastError(x); busy(ev.currentTarget, false); } };
    const ei = $('[data-endinv]', box); if (ei) ei.onclick = async () => { try { await post('/accounting/end', {}); reload(); } catch (x) { toastError(x); } };
    $$('[data-hcancel]', box).forEach(b => b.onclick = async () => { if (!await confirmDialog({ title: 'Cancelar o pedido?', message: 'Você pode fazer um novo pedido depois.', confirm: 'Cancelar pedido' })) return; try { await post(`/accounting/hire/${b.dataset.hcancel}/cancel`, {}); reload(); } catch (x) { toastError(x); } });
    $$('[data-acc]', box).forEach(b => b.onclick = async () => {
      if (!await confirmDialog({ title: 'Contratar este contador?', message: `Honorário de <b>${brl(Number(b.dataset.fee))} por mês</b>, combinado e pago direto ao contador. O BOUT não faz cobrança. Você pode encerrar o vínculo quando quiser.`, confirm: 'Aceitar e contratar' })) return;
      try { await post(`/accounting/proposals/${b.dataset.acc}/decide`, { decision: 'accept', confirm: true }); toast('Contador contratado', { tone: 'success' }); reload(); } catch (x) { toastError(x); }
    });
    $$('[data-dec]', box).forEach(b => b.onclick = async () => { try { await post(`/accounting/proposals/${b.dataset.dec}/decide`, { decision: 'decline' }); toast('Proposta recusada'); reload(); } catch (x) { toastError(x); } });
  }

  /* ===== central (empresa e contador) ===== */
  async function workspace(base, pro, firstTab) {
    const O = await get(base + '/overview'), M = O.can.manage, P = O.link.professional;
    let tab = ['geral', 'arquivos', 'guias', 'obrigacoes', 'solicitacoes', 'mensagens'].includes(firstTab) ? firstTab : 'geral';
    box.innerHTML = `${pro ? `<button class="btn ghost sm" data-back style="margin-bottom:10px">${icon('chevron-left')}Clientes</button>` : ''}
      <div class="card" style="margin-bottom:16px;padding:14px 16px"><div class="row" style="gap:10px;align-items:center;flex-wrap:wrap">${icon(pro ? 'building' : 'badge-check')}
        <span class="grow">${pro ? `<b>${esc(O.company)}</b>` : `<b>${esc(P.name)}</b> <span class="hint">${esc(P.crc)}${P.firm ? ' · ' + esc(P.firm) : ''}</span>`} <span class="hint">· desde ${fmtDateFull(O.link.started_at)}${O.link.monthly_fee_cents !== null ? ` · ${brl(O.link.monthly_fee_cents)}/mês (pago direto ao contador)` : ''}</span></span>
        ${M ? `<button class="btn danger-ghost sm" data-end>Encerrar vínculo</button>` : ''}</div></div>
      <div class="seg fin-tabs" style="margin-bottom:16px">${[['geral', 'Visão geral'], ['arquivos', 'Documentos e relatórios'], ['guias', `Guias${O.guides_pending ? ` (${O.guides_pending})` : ''}`], ['obrigacoes', 'Obrigações'], ['solicitacoes', `Solicitações${O.tickets_open ? ` (${O.tickets_open})` : ''}`], ['mensagens', `Mensagens${O.unread ? ` (${O.unread})` : ''}`]].map(([k, t]) => `<button data-t="${k}" class="${tab === k ? 'on' : ''}">${t}</button>`).join('')}</div>
      <div id="wB"></div>`;
    const W = $('#wB', box), go = () => { W.innerHTML = skeleton(4); ({ geral, arquivos, guias, obrigacoes, solicitacoes, mensagens })[tab]().catch(e => { W.innerHTML = errorBox(e, false); }); };
    $$('[data-t]', box).forEach(b => b.onclick = () => { tab = b.dataset.t; $$('[data-t]', box).forEach(x => x.classList.toggle('on', x === b)); go(); });
    const bk = $('[data-back]', box); if (bk) bk.onclick = () => start();
    const en = $('[data-end]', box); if (en) en.onclick = async () => {
      if (!await confirmDialog({ title: 'Encerrar o vínculo?', message: pro ? 'A empresa é avisada e você perde o acesso aos dados dela.' : 'O contador perde o acesso. Arquivos, guias e histórico continuam guardados para a sua empresa.', confirm: 'Encerrar vínculo', tone: 'danger' })) return;
      try { pro ? await post(`/accounting-pro/links/${O.link.id}/answer`, { action: 'end' }) : await post('/accounting/end', { confirm: true }); toast('Vínculo encerrado'); start(); } catch (x) { toastError(x); }
    };
    const download = async id => { try { const f = await get(`${base}/files/${id}`); const bin = atob(f.data), u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      const url = URL.createObjectURL(new Blob([u8], { type: f.mime })), l = document.createElement('a'); l.href = url; l.download = f.name; document.body.append(l); l.click(); l.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000); } catch (x) { toastError(x); } };
    const fileRow = (f, extra = '') => `<div class="row" style="gap:8px;align-items:center;padding:9px 0;border-bottom:1px solid var(--border);flex-wrap:wrap">${icon('file-text')}<a href="#" data-dl="${f.id}" class="grow" style="min-width:160px"><b style="font-weight:600">${esc(f.name)}</b></a>
      <span class="hint">${esc(f.kind_label)}${f.category ? ' · ' + esc(f.category) : ''}${f.competence ? ' · ' + comp(f.competence) : ''} · ${f.from_pro ? 'do contador' : 'da empresa'} · ${fmtDateTime(f.created_at)}</span>${extra}
      ${M && !!f.from_pro === pro ? `<button class="btn ghost sm" data-ar="${f.id}" aria-label="Retirar arquivo">${icon('archive')}</button>` : ''}</div>`;
    const bindFiles = after => {
      $$('[data-dl]', W).forEach(a => a.onclick = e => { e.preventDefault(); download(a.dataset.dl); });
      $$('[data-ar]', W).forEach(b => b.onclick = async () => { if (!await confirmDialog({ title: 'Retirar este arquivo?', message: 'Ele sai da lista; o registro fica no histórico.', confirm: 'Retirar' })) return; try { await put(`${base}/files/${b.dataset.ar}`, { archive: true }); after(); } catch (x) { toastError(x); } });
    };
    const upload = (kinds, after) => {
      const m = modal({ title: 'Enviar arquivo', body: `<form id="uF" class="form-grid" novalidate>
          <label class="field"><span>Tipo</span><select class="select" name="kind">${opts(kinds.map(k => [k, O.kinds[k]]), kinds[0])}</select></label>
          <label class="field"><span>Competência</span><input class="input" type="month" name="competence"></label>
          <label class="field full"><span>Categoria</span><input class="input" name="category" maxlength="60" placeholder="Ex.: Notas de entrada, Extrato bancário, DAS, Balancete"></label>
          <label class="field" data-g hidden><span>Vencimento da guia</span><input class="input" type="date" name="due_date"></label>
          <label class="field" data-g hidden><span>Valor (R$)</span><input class="input num" name="amount" inputmode="decimal" placeholder="0,00"></label>
          <label class="field full"><span>Arquivo (até 3 MB)</span><input class="input" type="file" name="file" accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.xls,.xlsx,.xml,.csv,.txt,.zip" style="padding-top:8px"></label></form>`,
        actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn primary" data-ok>Enviar</button>' });
      const f = $('#uF', m.el), sync = () => $$('[data-g]', m.el).forEach(x => { x.hidden = f.kind.value !== 'guide'; }); f.kind.onchange = sync; sync();
      $('[data-ok]', m.el).onclick = async ev => {
        const file = f.file.files[0]; if (!file) { toastError({ message: 'Escolha o arquivo' }); return; } if (file.size > 3145728) { toastError({ message: 'O arquivo pode ter até 3 MB' }); return; }
        const g = f.kind.value === 'guide', amt = g ? cents(f.amount.value) : null; if (g && !(amt > 0)) { toastError({ message: 'Informe o valor da guia' }); return; }
        const btn = ev.currentTarget; busy(btn, true);
        try { await post(base + '/files', { kind: f.kind.value, competence: f.competence.value, category: f.category.value, due_date: g ? f.due_date.value : '', amount_cents: amt, name: file.name, mime: file.type || 'application/octet-stream', data: await readFile(file) }); m.close(); toast('Arquivo enviado', { tone: 'success' }); after(); }
        catch (x) { toastError(x); busy(btn, false); }
      };
    };

    async function geral() {
      const [ob, gd, tk] = await Promise.all([get(base + '/obligations'), get(base + '/files?kind=guide'), get(base + '/tickets')]);
      const k = (l, v, cls = '') => `<div class="card" style="padding:14px 16px"><div class="hint">${l}</div><div class="num ${cls}" style="font-size:24px;font-weight:650;margin-top:4px">${v}</div></div>`;
      const nextOb = ob.rows.filter(o => o.status === 'open').slice(0, 6), pend = gd.rows.filter(f => !f.paid_at).slice(0, 6);
      W.innerHTML = `${disc(O.disclaimer)}<div class="grid g4" style="margin-bottom:16px">${k('Guias para pagar', O.guides_pending)}${k('Guias vencidas', O.guides_overdue, O.guides_overdue ? 'dn' : '')}${k('Obrigações em 7 dias', O.obligations_soon)}${k('Solicitações abertas', O.tickets_open)}</div>
        <div class="grid g2"><div class="card"><h3 style="font-size:15px;margin:0 0 8px">Próximas obrigações</h3>${nextOb.length ? `<div class="list">${nextOb.map(o => `<a href="#" data-gt="obrigacoes"><span class="t1">${esc(o.title)}</span><span class="hint">${esc(o.sphere_label)}</span><b class="num ${o.late ? 'dn' : ''}">${br(o.due_date)}</b></a>`).join('')}</div>` : `<p class="hint" style="margin:0">${pro ? 'Monte o calendário na aba Obrigações.' : 'O contador ainda não montou o calendário.'}</p>`}</div>
        <div class="card"><h3 style="font-size:15px;margin:0 0 8px">Guias a pagar</h3>${pend.length ? `<div class="list">${pend.map(f => `<a href="#" data-gt="guias"><span class="t1">${esc(f.category || f.name)}</span><span class="hint">${brl(f.amount_cents)}</span><b class="num ${f.late ? 'dn' : ''}">${br(f.due_date)}</b></a>`).join('')}</div>` : `<p class="hint" style="margin:0">Nenhuma guia pendente.</p>`}
          ${tk.rows.some(t => ['open', 'in_progress'].includes(t.status)) ? `<p class="hint" style="margin:10px 0 0">${tk.rows.filter(t => ['open', 'in_progress'].includes(t.status)).length} solicitação(ões) em aberto.</p>` : ''}</div></div>`;
      $$('[data-gt]', W).forEach(a => a.onclick = e => { e.preventDefault(); $(`[data-t="${a.dataset.gt}"]`, box).click(); });
    }
    async function arquivos() {
      const r = await get(base + '/files'), rows = r.rows.filter(f => f.kind !== 'guide');
      W.innerHTML = `<div class="card"><div class="row" style="gap:8px;align-items:center;margin-bottom:6px"><h3 style="font-size:15px;margin:0" class="grow">Documentos, documentos fiscais e relatórios</h3>${M ? `<button class="btn primary sm" data-up>${icon('upload')}Enviar arquivo</button>` : ''}</div>
        ${rows.length ? rows.map(f => fileRow(f)).join('') : `<p class="hint" style="margin:6px 0 0">${pro ? 'Envie relatórios (balancete, DRE, balanço) e documentos fiscais para a empresa.' : 'Envie notas fiscais, extratos, folha e contratos para o contador. Ficam criptografados.'}</p>`}</div>`;
      const u = $('[data-up]', W); if (u) u.onclick = () => upload(pro ? ['report', 'fiscal_doc'] : ['company_doc', 'fiscal_doc'], arquivos);
      bindFiles(arquivos);
    }
    async function guias() {
      const r = await get(base + '/files?kind=guide');
      W.innerHTML = `<div class="card"><div class="row" style="gap:8px;align-items:center;margin-bottom:6px"><h3 style="font-size:15px;margin:0" class="grow">Guias</h3>${M && pro ? `<button class="btn primary sm" data-up>${icon('upload')}Enviar guia</button>` : ''}</div>
        ${r.rows.length ? r.rows.map(f => fileRow(f, `<b class="num">${brl(f.amount_cents)}</b> <span class="num ${f.late ? 'dn' : 'hint'}">vence ${br(f.due_date)}</span>${f.paid_at ? badge('Paga', 'success') : f.late ? badge('Vencida', 'destructive') : badge('A pagar', 'warning')}
          ${!pro && M ? `<button class="btn secondary sm" data-paid="${f.id}" data-v="${f.paid_at ? 0 : 1}">${f.paid_at ? 'Desmarcar' : 'Marcar como paga'}</button>${O.can.finance ? (f.fin_entry_id ? '<span class="hint">em contas a pagar</span>' : `<button class="btn secondary sm" data-fin="${f.id}">Lançar em contas a pagar</button>`) : ''}` : ''}`)).join('')
          : `<p class="hint" style="margin:6px 0 0">${pro ? 'Envie as guias (DAS, DARF, FGTS, ISS…) com vencimento e valor; a empresa é avisada.' : 'As guias que o contador enviar aparecem aqui com vencimento e valor.'}</p>`}</div>`;
      const u = $('[data-up]', W); if (u) u.onclick = () => upload(['guide'], guias);
      bindFiles(guias);
      $$('[data-paid]', W).forEach(b => b.onclick = async () => { try { await put(`${base}/files/${b.dataset.paid}`, { paid: b.dataset.v === '1' }); guias(); } catch (x) { toastError(x); } });
      $$('[data-fin]', W).forEach(b => b.onclick = async ev => { busy(ev.currentTarget, true); try { await post(`${base}/files/${b.dataset.fin}/finance`, {}); toast('Lançada em Contas a pagar', { tone: 'success' }); guias(); } catch (x) { toastError(x); busy(ev.currentTarget, false); } });
    }
    async function obrigacoes() {
      const r = await get(base + '/obligations');
      W.innerHTML = `<div class="card"><div class="row" style="gap:8px;align-items:center;margin-bottom:6px"><h3 style="font-size:15px;margin:0" class="grow">Calendário de obrigações</h3>${pro ? `<button class="btn primary sm" data-new>${icon('plus')}Nova obrigação</button>` : ''}</div>
        ${r.rows.length ? r.rows.map(o => `<div class="row" style="gap:8px;align-items:center;padding:9px 0;border-bottom:1px solid var(--border);flex-wrap:wrap">${icon('calendar')}<span class="grow"><b style="font-weight:600">${esc(o.title)}</b> <span class="hint">${esc(o.sphere_label)}${o.monthly ? ' · mensal' : ''}${o.notes ? ' · ' + esc(o.notes) : ''}</span></span>
            <b class="num ${o.late ? 'dn' : ''}">${br(o.due_date)}</b>${o.status === 'done' ? badge('Cumprida', 'success') : o.late ? badge('Atrasada', 'destructive') : o.soon ? badge('Esta semana', 'warning') : ''}
            ${pro ? (o.status === 'open' ? `<button class="btn secondary sm" data-ob="${o.id}" data-v="done">Cumprida</button><button class="btn ghost sm" data-ob="${o.id}" data-v="canceled">Cancelar</button>` : `<button class="btn ghost sm" data-ob="${o.id}" data-v="open">Reabrir</button>`) : ''}</div>`).join('')
          : `<p class="hint" style="margin:6px 0 0">${pro ? 'Cadastre as obrigações da empresa (DAS, DCTFWeb, eSocial, ISS…). As mensais se renovam sozinhas ao serem cumpridas.' : 'O contador mantém aqui os vencimentos de impostos e declarações da sua empresa.'}</p>`}</div>`;
      const n = $('[data-new]', W); if (n) n.onclick = () => {
        const m = modal({ title: 'Nova obrigação', body: `<form id="oF" class="form-grid" novalidate><label class="field full"><span>Obrigação</span><input class="input" name="title" maxlength="160" placeholder="Ex.: DAS do Simples Nacional"></label>
            <label class="field"><span>Esfera</span><select class="select" name="sphere">${opts(Object.entries(O.spheres), 'federal')}</select></label><label class="field"><span>Vencimento</span><input class="input" type="date" name="due_date"></label>
            <label class="check full"><input type="checkbox" name="monthly"> Repete todo mês</label><label class="field full"><span>Observação</span><input class="input" name="notes" maxlength="600"></label></form>`,
          actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn primary" data-ok>Salvar</button>' });
        $('[data-ok]', m.el).onclick = async ev => { const f = $('#oF', m.el), btn = ev.currentTarget; busy(btn, true); try { await post(base + '/obligations', { title: f.title.value, sphere: f.sphere.value, due_date: f.due_date.value, monthly: f.monthly.checked, notes: f.notes.value }); m.close(); obrigacoes(); } catch (x) { toastError(x); busy(btn, false); } };
      };
      $$('[data-ob]', W).forEach(b => b.onclick = async () => { try { await put(`${base}/obligations/${b.dataset.ob}`, { status: b.dataset.v }); obrigacoes(); } catch (x) { toastError(x); } });
    }
    async function solicitacoes() {
      const r = await get(base + '/tickets');
      W.innerHTML = `<div class="card"><div class="row" style="gap:8px;align-items:center;margin-bottom:6px"><h3 style="font-size:15px;margin:0" class="grow">Solicitações</h3>${!pro && M ? `<button class="btn primary sm" data-new>${icon('plus')}Nova solicitação</button>` : ''}</div>
        ${r.rows.length ? r.rows.map(t => `<div style="padding:10px 0;border-bottom:1px solid var(--border)"><div class="row" style="gap:8px;align-items:center;flex-wrap:wrap"><b style="font-weight:600" class="grow">nº ${t.number} · ${esc(t.title)}</b>${badge(t.status_label, TT[t.status])}
            ${M && pro && ['open', 'in_progress'].includes(t.status) ? `${t.status === 'open' ? `<button class="btn secondary sm" data-tk="${t.id}" data-v="in_progress">Em andamento</button>` : ''}<button class="btn primary sm" data-ans="${t.id}">Responder e concluir</button>` : ''}
            ${M && !pro && t.status === 'open' ? `<button class="btn ghost sm" data-tk="${t.id}" data-v="canceled">Cancelar</button>` : ''}${M && !pro && t.status === 'done' ? `<button class="btn ghost sm" data-tk="${t.id}" data-v="open">Reabrir</button>` : ''}</div>
            <p class="hint" style="margin:4px 0 0">${esc(t.author || '—')} · ${fmtDateTime(t.created_at)}</p>${t.body ? `<p style="margin:6px 0 0">${nl(t.body)}</p>` : ''}
            ${t.answer ? `<div style="margin-top:8px;padding:10px 12px;border-radius:10px;background:var(--accent-soft)"><span class="hint">Resposta de ${esc(t.answered_by_name || 'contador')}</span><p style="margin:4px 0 0">${nl(t.answer)}</p></div>` : ''}</div>`).join('')
          : `<p class="hint" style="margin:6px 0 0">${pro ? 'As solicitações da empresa aparecem aqui.' : 'Peça ao contador: pró-labore, declarações, certidões, cálculo de férias e rescisão…'}</p>`}</div>`;
      const n = $('[data-new]', W); if (n) n.onclick = () => {
        const m = modal({ title: 'Nova solicitação', body: `<form id="tF" class="form-grid" novalidate><label class="field full"><span>Assunto</span><input class="input" name="title" maxlength="160"></label><label class="field full"><span>Descrição</span><textarea class="textarea" name="body" rows="5" maxlength="4000"></textarea></label></form>`,
          actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn primary" data-ok>Enviar</button>' });
        $('[data-ok]', m.el).onclick = async ev => { const f = $('#tF', m.el), btn = ev.currentTarget; busy(btn, true); try { await post(base + '/tickets', { title: f.title.value, body: f.body.value }); m.close(); toast('Solicitação enviada ao contador', { tone: 'success' }); solicitacoes(); } catch (x) { toastError(x); busy(btn, false); } };
      };
      $$('[data-tk]', W).forEach(b => b.onclick = async () => { try { await put(`${base}/tickets/${b.dataset.tk}`, { status: b.dataset.v }); solicitacoes(); } catch (x) { toastError(x); } });
      $$('[data-ans]', W).forEach(b => b.onclick = () => {
        const m = modal({ title: 'Responder solicitação', body: '<label class="field"><span>Resposta</span><textarea class="textarea" id="ans" rows="6" maxlength="4000"></textarea></label>', actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn primary" data-ok>Concluir</button>' });
        $('[data-ok]', m.el).onclick = async ev => { const btn = ev.currentTarget; busy(btn, true); try { await put(`${base}/tickets/${b.dataset.ans}`, { status: 'done', answer: $('#ans', m.el).value }); m.close(); solicitacoes(); } catch (x) { toastError(x); busy(btn, false); } };
      });
    }
    async function mensagens() {
      const r = await get(base + '/messages');
      W.innerHTML = `<div class="card"><div class="ibx-thr" id="thr" style="min-height:0">${r.rows.length ? r.rows.map(m => m.kind === 'event' ? `<div class="ibx-ev">${esc(m.body)} · ${fmtDateTime(m.created_at)}</div>`
          : `<div class="ibx-b ${m.from_pro === pro ? 'out' : 'in'}"><span class="hint">${esc(m.author || '—')}${m.from_pro ? ' · contador' : ''} · ${fmtDateTime(m.created_at)}</span>${nl(m.body)}</div>`).join('') : empty('mail', 'Nenhuma mensagem ainda')}</div>
        ${M ? `<div class="row" style="gap:8px;margin-top:12px;align-items:flex-end"><label class="field grow" style="margin:0"><textarea class="textarea" id="msg" rows="3" maxlength="8000" aria-label="Mensagem" placeholder="Mensagem privada para ${pro ? 'a empresa' : 'o contador'}"></textarea></label><button class="btn primary" id="snd">Enviar</button></div>` : ''}</div>`;
      const t = $('#thr', W); t.scrollTop = t.scrollHeight;
      const s = $('#snd', W); if (s) s.onclick = async ev => { const body = $('#msg', W).value.trim(); if (!body) return; busy(ev.currentTarget, true); try { await post(base + '/messages', { body }); mensagens(); } catch (x) { toastError(x); busy(ev.currentTarget, false); } };
    }
    go();
  }

  /* ===== contador e equipe BOUT ===== */
  async function proHome(tab) {
    const L = await get('/accounting-pro');
    const T = [...(L.me ? [['cli', 'Clientes']] : []), ...(L.admin ? [['fila', 'Encaminhar'], ['pros', 'Contadores']] : [])];
    tab = tab && T.some(t => t[0] === tab) ? tab : T[0][0];
    box.innerHTML = `${T.length > 1 ? `<div class="seg fin-tabs" style="margin-bottom:16px">${T.map(([k, t]) => `<button data-tab="${k}" class="${tab === k ? 'on' : ''}">${t}</button>`).join('')}</div>` : ''}<div id="pB"></div>`;
    $$('[data-tab]', box).forEach(b => b.onclick = () => proHome(b.dataset.tab).catch(fail));
    const B = $('#pB', box), again = () => proHome(tab).catch(fail);
    if (tab === 'cli') {
      B.innerHTML = `${disc(L.disclaimer)}<p class="hint" style="margin:-6px 0 14px">${icon('badge-check')} ${esc(L.me.name)} · ${esc(L.me.crc)}${L.me.firm ? ' · ' + esc(L.me.firm) : ''}</p>
        ${L.hires.length ? `<div class="card" style="margin-bottom:16px"><h3 style="font-size:15px;margin:0 0 8px">Pedidos de proposta</h3>${L.hires.map(h => `<div class="row" style="gap:8px;align-items:center;padding:8px 0;border-bottom:1px solid var(--border);flex-wrap:wrap"><span class="grow"><b style="font-weight:600">${esc(h.company)}</b> <span class="hint">${esc(h.regime_label)} · ${h.employees} funcionário(s)${h.notes ? ' · ' + esc(h.notes) : ''}</span></span>
            ${h.proposal ? `<span class="hint">proposta enviada: ${brl(h.proposal.monthly_fee_cents)}/mês</span>` : ''}<button class="btn primary sm" data-prop="${h.id}">${h.proposal ? 'Nova proposta' : 'Enviar proposta'}</button></div>`).join('')}</div>` : ''}
        ${L.clients.length ? `<div class="stack">${L.clients.map(c => `<div class="card" style="padding:14px 16px"><div class="row" style="gap:8px;align-items:center;flex-wrap:wrap"><b style="font-weight:600" class="grow">${esc(c.company)}</b>
            ${c.status === 'pending' ? `${badge('Convite', 'accent')}<button class="btn primary sm" data-ans="${c.id}" data-v="accept">Aceitar</button><button class="btn secondary sm" data-ans="${c.id}" data-v="decline">Recusar</button>`
              : `${c.unread ? badge(`${c.unread} mensagem(ns)`, 'destructive') : ''}${c.tickets_open ? badge(`${c.tickets_open} solicitação(ões)`, 'warning') : ''}${c.obligations_week ? badge(`${c.obligations_week} obrigação(ões) até 7 dias`, 'warning') : ''}<button class="btn secondary sm" data-open="${c.company_id}">Abrir</button>`}</div></div>`).join('')}</div>`
          : empty('building', 'Nenhuma empresa ainda', 'Quando uma empresa convidar você ou a BOUT encaminhar um pedido, aparece aqui.')}`;
      $$('[data-ans]', B).forEach(b => b.onclick = async () => { try { await post(`/accounting-pro/links/${b.dataset.ans}/answer`, { action: b.dataset.v }); toast(b.dataset.v === 'accept' ? 'Convite aceito' : 'Convite recusado'); again(); } catch (x) { toastError(x); } });
      $$('[data-open]', B).forEach(b => b.onclick = () => workspace('/accounting-pro/c/' + b.dataset.open, true).catch(fail));
      $$('[data-prop]', B).forEach(b => b.onclick = () => {
        const m = modal({ title: 'Proposta de serviços contábeis', body: `<form id="pF" class="form-grid" novalidate><label class="field full"><span>Escopo</span><textarea class="textarea" name="scope" rows="6" maxlength="4000" placeholder="Contabilidade, fiscal, folha (até X funcionários), obrigações acessórias, o que não está incluído"></textarea></label>
            <label class="field"><span>Honorário mensal (R$)</span><input class="input num" name="fee" inputmode="decimal" placeholder="600,00"></label><label class="field full"><span>Condições</span><input class="input" name="terms" maxlength="600" placeholder="Ex.: vencimento todo dia 10, reajuste anual"></label></form>`,
          actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn primary" data-ok>Enviar proposta</button>' });
        $('[data-ok]', m.el).onclick = async ev => { const f = $('#pF', m.el), fee = cents(f.fee.value); if (!Number.isInteger(fee) || fee < 0) { toastError({ message: 'Informe o honorário mensal' }); return; } const btn = ev.currentTarget; busy(btn, true);
          try { await post(`/accounting-pro/hires/${b.dataset.prop}/proposals`, { scope: f.scope.value, monthly_fee_cents: fee, terms: f.terms.value }); m.close(); toast('Proposta enviada', { tone: 'success' }); again(); } catch (x) { toastError(x); busy(btn, false); } };
      });
    } else if (tab === 'fila') {
      const act = L.professionals.filter(p => p.active);
      B.innerHTML = L.queue.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Empresa</th><th>Pedido</th><th>Status</th><th>Contador</th></tr></thead><tbody>${L.queue.map(h => `<tr><td>${esc(h.company)}</td><td>${esc(h.regime_label)} · ${h.employees} func.<div class="hint">${esc(h.notes || '')}</div><div class="hint">${fmtDateTime(h.created_at)}</div></td><td>${badge(h.status_label, h.status === 'requested' ? 'warning' : 'neutral')}</td>
          <td>${['requested', 'assigned', 'proposal'].includes(h.status) && act.length ? `<select class="select" data-asg="${h.id}" style="height:32px">${opts([['', h.pro_name || 'Escolher…'], ...act.map(p => [p.id, `${p.name} (${p.crc})`])], '')}</select>` : esc(h.pro_name || '—')}</td></tr>`).join('')}</tbody></table></div>${!act.length ? '<p class="hint dn" style="margin-top:12px">Cadastre contadores na aba Contadores para poder encaminhar.</p>' : ''}`
        : empty('calculator', 'Nenhum pedido de contador', 'Os pedidos das empresas aparecem aqui para encaminhamento.');
      $$('[data-asg]', B).forEach(s => s.onchange = async () => { if (!s.value) return; try { await post(`/admin/accounting/hires/${s.dataset.asg}/assign`, { professional_id: s.value }); toast('Pedido encaminhado', { tone: 'success' }); again(); } catch (x) { toastError(x); s.value = ''; } });
    } else {
      B.innerHTML = `<div class="row" style="margin-bottom:12px"><span class="hint grow">Só contadores com registro ativo no CRC. Confira o registro antes de cadastrar.</span><button class="btn primary sm" data-pnew>${icon('plus')}Cadastrar contador</button></div>
        ${L.professionals.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Nome</th><th>CRC</th><th>Escritório</th><th>E-mail da conta</th><th></th></tr></thead><tbody>${L.professionals.map(p => `<tr><td><b style="font-weight:600">${esc(p.name)}</b> ${p.active ? '' : badge('Inativo', 'neutral')}</td><td>${esc(p.crc)}</td><td>${esc(p.firm || '—')}</td><td>${esc(p.email)}</td>
          <td class="r"><button class="btn secondary sm" data-ped="${p.id}">Editar</button><button class="btn ghost sm" data-pon="${p.id}" data-v="${p.active ? 0 : 1}">${p.active ? 'Desativar' : 'Ativar'}</button></td></tr>`).join('')}</tbody></table></div>`
          : empty('badge-check', 'Nenhum contador cadastrado', 'O contador cria a conta no BOUT e você cadastra aqui pelo e-mail dele, com o CRC.')}`;
      const form = p => {
        const m = modal({ title: p ? 'Editar contador' : 'Cadastrar contador', body: `<form id="oF" class="form-grid" novalidate>${p ? '' : '<label class="field full"><span>E-mail da conta BOUT do contador</span><input class="input" type="email" name="email" maxlength="160"></label>'}
            <label class="field full"><span>Nome</span><input class="input" name="name" maxlength="120" value="${esc(p ? p.name : '')}"></label>
            <label class="field"><span>Número do CRC</span><input class="input" name="crc_number" maxlength="20" value="${esc(p ? p.crc_number : '')}"></label><label class="field"><span>UF</span><select class="select" name="crc_uf">${opts(L.ufs.map(u => [u, u]), p ? p.crc_uf : 'SP')}</select></label>
            <label class="field full"><span>Escritório (opcional)</span><input class="input" name="firm" maxlength="120" value="${esc(p && p.firm ? p.firm : '')}"></label><label class="field full"><span>Apresentação (opcional)</span><textarea class="textarea" name="bio" rows="3" maxlength="1000">${esc(p && p.bio ? p.bio : '')}</textarea></label></form>`,
          actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn primary" data-ok>Salvar</button>' });
        $('[data-ok]', m.el).onclick = async ev => { const b = Object.fromEntries(new FormData($('#oF', m.el)).entries()), btn = ev.currentTarget; busy(btn, true);
          try { p ? await put('/admin/accounting/professionals/' + p.id, b) : await post('/admin/accounting/professionals', b); m.close(); toast('Contador salvo', { tone: 'success' }); again(); } catch (x) { toastError(x); busy(btn, false); } };
      };
      $('[data-pnew]', B).onclick = () => form();
      $$('[data-ped]', B).forEach(b => b.onclick = () => form(L.professionals.find(p => p.id === b.dataset.ped)));
      $$('[data-pon]', B).forEach(b => b.onclick = async () => { try { await put('/admin/accounting/professionals/' + b.dataset.pon, { active: b.dataset.v === '1' }); again(); } catch (x) { toastError(x); } });
    }
  }

  await start();
}
