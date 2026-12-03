// Marca própria (White Label): a sua marca no lugar da BOUT no que os SEUS CLIENTES veem.
// A página explica primeiro se vale a pena, mostra o que já está pronto e depois as 3 coisas que dá para ajustar.
import { get, put } from '../api.js';
import { $, esc, icon, errorBox, skeleton, toast, toastError, busy, badge, fmtDateTime } from '../ui.js';

const tick = (ok, label, hint, link) => `<div class="row" style="gap:10px;align-items:flex-start;padding:8px 0;border-bottom:1px solid var(--border)">
  <span style="color:${ok ? 'var(--success)' : 'var(--muted-foreground)'}">${icon(ok ? 'check' : 'info')}</span>
  <span class="grow"><b style="font-weight:550">${label}</b><br><span class="hint">${hint}</span></span>${link ? `<a class="hint" href="${link[0]}" style="color:var(--primary-text);white-space:nowrap">${link[1]}</a>` : ''}</div>`;

export default async function render({ root, app, route }) {
  root.innerHTML = skeleton(5);
  let W; try { W = await get('/white-label'); } catch (e) { root.innerHTML = errorBox(e, false); return; }
  const pages = W.public_pages.length, worth = pages > 0;
  root.innerHTML = `<div class="ph"><div><h2>${esc(app.label(route))}</h2><p>Seus clientes veem a sua marca, e não a da BOUT, nas páginas, nos relatórios e nos documentos que você envia.</p></div></div>
    <section class="card" style="margin-bottom:16px"><div class="card-h">${icon('sparkles')}<h3>Vale a pena para você?</h3>${badge(worth ? 'Vale a pena' : 'Ainda faz pouca diferença', worth ? 'success' : 'neutral')}</div>
      <p style="margin:0 0 8px">${worth
        ? `Você tem <b>${pages} página${pages > 1 ? 's' : ''} pública${pages > 1 ? 's' : ''}</b> que seus clientes abrem (${W.public_pages.map(p => esc(p.label)).join(', ')}). Com a marca própria, elas mostram só o nome e a logo da sua empresa.`
        : 'Hoje nenhum cliente seu abre páginas do sistema (agendamento online, site, cardápio ou portal). A marca própria aparece principalmente nessas páginas, então pode esperar até ligar alguma delas.'}</p>
      <p class="hint" style="margin:0">Também vale se você envia <b>relatórios ou documentos em PDF</b> (contratos, propostas, orçamentos) para clientes. Não muda nada no que só a sua equipe vê.</p></section>
    <form id="wF" novalidate><div class="dash">
      <section class="card w2"><div class="card-h">${icon('check-square')}<h3>O que já está pronto</h3></div>
        ${tick(!!W.brand.name, 'Nome comercial', esc(W.brand.name || 'não definido'), ['#/configuracoes/aparencia', 'alterar'])}
        ${tick(W.brand.has_logo, 'Logo', W.brand.has_logo ? 'Aparece no topo das páginas públicas.' : 'Sem logo, as páginas mostram só o nome.', ['#/configuracoes/aparencia', W.brand.has_logo ? 'trocar' : 'enviar logo'])}
        ${tick(W.hide_bout, 'Selo “Powered by BOUT” removido', W.hide_bout ? 'Seus clientes não veem a BOUT.' : 'Ainda aparece “por BOUT Business” no rodapé.')}
        ${tick(!!(W.support_email || W.support_phone), 'Contato de atendimento no rodapé', W.support_email || W.support_phone ? esc([W.support_email, W.support_phone].filter(Boolean).join(' · ')) : 'Opcional: ajuda o cliente a falar com você.')}
        ${tick(W.report_logo && W.brand.has_logo, 'Logo nos PDFs', W.report_logo && W.brand.has_logo ? 'Relatórios e documentos saem com a sua logo.' : W.report_logo ? 'Ligado, mas falta enviar a logo em Aparência.' : 'Opcional: deixa contratos e relatórios com cara de documento oficial seu.')}
        ${tick(!!W.custom_domain, 'Domínio próprio', W.custom_domain ? `Pedido: ${esc(W.custom_domain)} (${fmtDateTime(W.domain_requested_at)}).` : 'Opcional e o menos importante: só se você divulga as páginas com o seu endereço.')}
      </section>
      <section class="card w2"><div class="card-h">${icon('badge-check')}<h3>1. Tirar a BOUT do que o cliente vê</h3></div>
        <div class="stack">
          <label class="check"><input type="checkbox" name="hide_bout" ${W.hide_bout ? 'checked' : ''}> Remover “Powered by BOUT” das páginas públicas, dos relatórios e dos documentos</label>
          <label class="field"><span>Texto do rodapé</span><input class="input" name="footer_text" maxlength="120" value="${esc(W.footer_text)}" placeholder="Ex.: ${esc(W.brand.name)} · Atendimento de seg. a sáb."></label>
          <div class="form-grid"><label class="field"><span>E-mail de atendimento</span><input class="input" type="email" name="support_email" maxlength="160" value="${esc(W.support_email)}"></label>
            <label class="field"><span>Telefone de atendimento</span><input class="input" name="support_phone" maxlength="30" inputmode="tel" value="${esc(W.support_phone)}"></label></div>
          <div class="field"><span>Como o cliente vê o rodapé</span><div class="callout" id="pv"></div></div>
        </div></section>
      <section class="card w2"><div class="card-h">${icon('file-text')}<h3>2. Sua marca nos PDFs</h3></div>
        <div class="stack">
          <label class="check"><input type="checkbox" name="report_logo" ${W.report_logo ? 'checked' : ''}> Logo da empresa no topo de relatórios e documentos</label>
          <label class="field"><span>Rodapé dos PDFs</span><input class="input" name="report_footer" maxlength="160" value="${esc(W.report_footer)}" placeholder="Ex.: ${esc(W.brand.name)} · CNPJ 00.000.000/0001-00"></label>
          <div class="field"><span>Como fica o PDF</span><div class="callout" id="pvR" style="display:block"></div></div>
          <p class="hint" style="margin:0">Vale quando o selo BOUT está removido (passo 1).</p>
        </div></section>
      <section class="card w2"><div class="card-h">${icon('link')}<h3>3. Domínio próprio <span class="hint">· opcional</span></h3></div>
        <div class="stack">
          <label class="field"><span>Domínio desejado</span><input class="input" name="custom_domain" maxlength="120" value="${esc(W.custom_domain)}" placeholder="agendamento.suaempresa.com.br"></label>
          <p class="hint" style="margin:0">A equipe BOUT ativa o domínio manualmente: registramos o pedido e enviamos as instruções de DNS. Até lá, as páginas continuam no endereço da BOUT.</p>
        </div></section>
    </div>
    <div class="row" style="margin-top:16px"><span class="grow"></span><button class="btn primary" id="wS">Salvar</button></div></form>`;
  const f = $('#wF', root);
  const preview = () => {
    const hide = f.hide_bout.checked, parts = [f.footer_text.value.trim(), f.support_email.value.trim(), f.support_phone.value.trim()].filter(Boolean);
    $('#pv', root).innerHTML = hide ? (parts.length ? parts.map(esc).join(' · ') : `<span class="hint">${esc(W.brand.name)} (sem texto extra)</span>`) : 'Agendamento online por <b>BOUT Business</b>';
    $('#pvR', root).innerHTML = hide
      ? `<div class="row" style="justify-content:space-between"><b>${f.report_logo.checked && W.brand.has_logo ? `${icon('badge-check')} ` : ''}${esc(W.brand.name)}</b><span class="hint">Relatório</span></div><div class="hint" style="margin-top:6px">${esc(f.report_footer.value.trim() || W.brand.name)}</div>`
      : '<div class="hint">Rodapé com “Gerado pelo BOUT Business” enquanto o selo estiver ativo.</div>';
  };
  f.oninput = preview; f.onchange = preview; preview();
  f.onsubmit = async e => {
    e.preventDefault(); const btn = $('#wS', root); busy(btn, true);
    try {
      await put('/white-label', { hide_bout: f.hide_bout.checked, footer_text: f.footer_text.value, support_email: f.support_email.value, support_phone: f.support_phone.value, report_logo: f.report_logo.checked, report_footer: f.report_footer.value, custom_domain: f.custom_domain.value });
      toast('Marca própria salva', { tone: 'success' }); await app.refresh(false); render({ root, app, route });
    } catch (x) { toastError(x); } finally { busy(btn, false); }
  };
}
