'use strict';
// White Label: a empresa que contrata o recurso (plano ENTERPRISE) usa a própria marca nas páginas públicas
// (agendamento, portal do paciente, orçamento, cardápio, petshop, página da empresa), nos relatórios e documentos
// em PDF e no menu do app, sem a identificação "Powered by BOUT". Logo, nome comercial e cores vêm da Aparência.
// Domínio próprio: só fica anotado e pedido à BOUT (ativação manual futura) — nada é simulado.
const D = require('./db');
const { fail, readJson, ipOf, V } = require('./http');
const { need, companyModules } = require('./access');
const audit = require('./audit');

const row = cid => D.get('SELECT * FROM wl_settings WHERE company_id=?', cid);
const active = cid => companyModules(cid).active.has('white_label');
// O que vale de verdade: sem o módulo ativo (ou com mensalidade em atraso), a identificação BOUT volta sozinha
function effective(cid) {
  const s = row(cid), on = !!s && active(cid);
  return { active: on, hide_bout: on && !!s.hide_bout, footer_text: on ? s.footer_text : null, support_email: on ? s.support_email : null, support_phone: on ? s.support_phone : null,
    report_logo: on ? !!s.report_logo : false, report_footer: on ? s.report_footer : null };
}
// Rodapé das páginas públicas: null = rodapé padrão BOUT; senão o texto da empresa (pode ser vazio) e o contato
function footer(cid) {
  const e = effective(cid); if (!e.hide_bout) return null;
  return { text: e.footer_text || '', email: e.support_email || null, phone: e.support_phone || null };
}
const DOMAIN = /^(?=.{4,120}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/;

function register(on) {
  on('GET', '/white-label', ctx => {
    need(ctx, 'white_label.manage');
    const s = row(ctx.company.id) || {}, b = D.get('SELECT display_name, logo_data FROM company_branding WHERE company_id=?', ctx.company.id) || {};
    const pub = [];
    const sch = D.get('SELECT slug, public_enabled FROM sch_settings WHERE company_id=?', ctx.company.id); if (sch && sch.slug && sch.public_enabled) pub.push({ label: 'Agendamento online', url: '/agendar/' + sch.slug });
    const web = D.get('SELECT slug, published FROM web_sites WHERE company_id=?', ctx.company.id); if (web && web.slug && web.published) pub.push({ label: 'Página da empresa', url: '/site/' + web.slug });
    return { hide_bout: !!s.hide_bout, footer_text: s.footer_text || '', support_email: s.support_email || '', support_phone: s.support_phone || '', report_logo: s.report_logo === undefined ? true : !!s.report_logo,
      report_footer: s.report_footer || '', custom_domain: s.custom_domain || '', domain_requested_at: s.domain_requested_at || null,
      brand: { name: b.display_name || ctx.company.name, has_logo: !!b.logo_data }, public_pages: pub };
  });
  on('PUT', '/white-label', async (ctx, req) => {
    need(ctx, 'white_label.manage'); const b = await readJson(req), cid = ctx.company.id, cur = row(cid);
    const o = { hide_bout: V.bool(b.hide_bout) ? 1 : 0, footer_text: V.str(b.footer_text, { name: 'Rodapé', max: 120 }), support_email: V.email(b.support_email, false),
      support_phone: V.str(b.support_phone, { name: 'Telefone', max: 30 }), report_logo: V.bool(b.report_logo) === 0 ? 0 : 1, report_footer: V.str(b.report_footer, { name: 'Rodapé dos relatórios', max: 160 }) };
    if (o.support_phone && !/^[0-9()+\-\s.]{8,30}$/.test(o.support_phone)) fail(400, 'Telefone inválido');
    let domain = V.str(b.custom_domain, { name: 'Domínio', max: 120 }); domain = domain ? domain.toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '') : null;
    if (domain && !DOMAIN.test(domain)) fail(400, 'Domínio inválido. Ex.: agendamento.suaempresa.com.br');
    if (domain && /(^|\.)boutbusiness\.com\.br$/.test(domain)) fail(400, 'Use um domínio da sua empresa');
    const requested = domain ? (cur && cur.custom_domain === domain ? cur.domain_requested_at : D.now()) : null;
    D.run(`INSERT INTO wl_settings (company_id, hide_bout, footer_text, support_email, support_phone, report_logo, report_footer, custom_domain, domain_requested_at, updated_by, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(company_id) DO UPDATE SET hide_bout=excluded.hide_bout, footer_text=excluded.footer_text, support_email=excluded.support_email, support_phone=excluded.support_phone, report_logo=excluded.report_logo,
      report_footer=excluded.report_footer, custom_domain=excluded.custom_domain, domain_requested_at=excluded.domain_requested_at, updated_by=excluded.updated_by, updated_at=excluded.updated_at`,
    cid, o.hide_bout, o.footer_text, o.support_email, o.support_phone, o.report_logo, o.report_footer, domain, requested, ctx.user.id, D.now());
    audit.log({ companyId: cid, userId: ctx.user.id, action: 'white_label.update', entity: 'wl_settings', entityId: cid, changes: { ...o, custom_domain: domain }, ip: ipOf(req) });
    return { ok: true };
  });
  // Painel BOUT: pedidos de domínio próprio (para ativar manualmente quando a infraestrutura permitir)
  on('GET', '/admin/white-label/domains', ctx => {
    if (!ctx.user.is_platform_admin) fail(403, 'Acesso restrito à equipe BOUT');
    return { rows: D.all('SELECT w.custom_domain, w.domain_requested_at, c.name company FROM wl_settings w JOIN companies c ON c.id=w.company_id WHERE w.custom_domain IS NOT NULL ORDER BY w.domain_requested_at DESC LIMIT 200') };
  });
}

module.exports = { register, effective, footer };
