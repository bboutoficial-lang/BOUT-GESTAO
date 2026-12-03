// White Label: marca própria nas páginas públicas, relatórios e documentos, sem "Powered by BOUT".
import { get, put } from '../api.js';
import { $, esc, icon, errorBox, skeleton, toast, toastError, busy, fmtDateTime } from '../ui.js';

export default async function render({ root, app, route }) {
  root.innerHTML = skeleton(5);
  let W; try { W = await get('/white-label'); } catch (e) { root.innerHTML = errorBox(e, false); return; }
  root.innerHTML = `<div class="ph"><div><h2>${esc(app.label(route))}</h2><p>Sua marca no lugar da BOUT nas páginas que os seus clientes veem, nos relatórios e nos documentos.</p></div></div>
    <form id="wF" novalidate><div class="dash">
      <section class="card w2"><div class="card-h">${icon('badge-check')}<h3>Identificação</h3></div>
        <div class="stack">
          <label class="check"><input type="checkbox" name="hide_bout" ${W.hide_bout ? 'checked' : ''}> Remover “Powered by BOUT” das páginas públicas, do menu, dos relatórios e dos documentos</label>
          <div class="list"><div><span class="t1">Nome comercial</span><b>${esc(W.brand.name)}</b></div><div><span class="t1">Logo</span><b>${W.brand.has_logo ? 'enviada' : '<span class="dn">não enviada</span>'}</b></div></div>
          <p class="hint">Logo, nome comercial e cores vêm de <a href="#/configuracoes/aparencia" style="color:var(--primary-text)">Aparência e identidade</a> e já aparecem em todas as páginas públicas.</p>
        </div></section>
      <section class="card w2"><div class="card-h">${icon('globe')}<h3>Rodapé das páginas públicas</h3></div>
        <div class="form-grid">
          <label class="field full"><span>Texto do rodapé</span><input class="input" name="footer_text" maxlength="120" value="${esc(W.footer_text)}" placeholder="Ex.: ${esc(W.brand.name)} · Atendimento de seg. a sáb."></label>
          <label class="field"><span>E-mail de atendimento</span><input class="input" type="email" name="support_email" maxlength="160" value="${esc(W.support_email)}"></label>
          <label class="field"><span>Telefone de atendimento</span><input class="input" name="support_phone" maxlength="30" inputmode="tel" value="${esc(W.support_phone)}"></label>
          <div class="field full"><span>Prévia do rodapé</span><div class="callout" id="pv"></div></div>
        </div>
        ${W.public_pages.length ? `<p class="hint" style="margin-top:10px">Páginas públicas ativas: ${W.public_pages.map(p => `<a href="${esc(p.url)}" target="_blank" rel="noopener" style="color:var(--primary-text)">${esc(p.label)}</a>`).join(' · ')}. Portal do paciente, orçamentos, cardápio e acompanhamento do pet usam os links enviados aos clientes.</p>` : ''}
      </section>
      <section class="card w2"><div class="card-h">${icon('file-text')}<h3>Relatórios e documentos</h3></div>
        <div class="stack">
          <label class="check"><input type="checkbox" name="report_logo" ${W.report_logo ? 'checked' : ''}> Mostrar a logo da empresa no topo dos relatórios e documentos em PDF</label>
          <label class="field"><span>Rodapé dos relatórios e documentos</span><input class="input" name="report_footer" maxlength="160" value="${esc(W.report_footer)}" placeholder="Ex.: ${esc(W.brand.name)} · CNPJ 00.000.000/0001-00"></label>
          <p class="hint">Vale para os PDFs do BOUT Reports e do BOUT Documents quando a identificação BOUT estiver removida.</p>
        </div></section>
      <section class="card w2"><div class="card-h">${icon('link')}<h3>Domínio próprio</h3></div>
        <div class="stack">
          <label class="field"><span>Domínio desejado</span><input class="input" name="custom_domain" maxlength="120" value="${esc(W.custom_domain)}" placeholder="agendamento.suaempresa.com.br"></label>
          <p class="hint">${W.custom_domain ? `Pedido registrado em ${fmtDateTime(W.domain_requested_at)}. ` : ''}A ativação de domínio próprio ainda é feita manualmente pela equipe BOUT: registramos o seu pedido e entramos em contato com as instruções de DNS. Até lá, as páginas continuam em boutbusiness.com.br.</p>
        </div></section>
    </div>
    <div class="row" style="margin-top:16px"><span class="grow"></span><button class="btn primary" id="wS">Salvar</button></div></form>`;
  const f = $('#wF', root);
  const preview = () => {
    const hide = f.hide_bout.checked, parts = [f.footer_text.value.trim(), f.support_email.value.trim(), f.support_phone.value.trim()].filter(Boolean);
    $('#pv', root).innerHTML = hide ? (parts.length ? parts.map(esc).join(' · ') : '<span class="hint">Rodapé vazio</span>') : 'Agendamento online por <b>BOUT Business</b> <span class="hint">(padrão enquanto a identificação BOUT estiver ativa)</span>';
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
