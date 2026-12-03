'use strict';
// White Label: só no plano ENTERPRISE; remove "Powered by BOUT" das páginas públicas (rodapé próprio), do menu e dos
// PDFs; volta sozinho ao padrão se o módulo for desligado; domínio próprio só registrado; permissões e isolamento.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let S, ent, grow, seller, SLUG;
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });
const pub = async p => { const r = await fetch(S.base + p); return { status: r.status, data: await r.json().catch(() => null) }; };

before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'enterprise' });
  ent = client(S.base); await signup(ent, 'Ana', 'ana@wl.com', 'Clínica Ana');
  for (const m of ['website', 'white_label']) assert.equal((await ent.post(`/modules/${m}/toggle`, { enabled: true, withDependencies: true })).status, 200, m);
  await ent.put('/website', { draft: { title: 'Clínica Ana', about: 'Cuidamos de você.' } });
  SLUG = (await ent.post('/website/publish', {})).data.url.split('/site/')[1];
  const roles = (await ent.get('/team')).data.roles;
  const inv = await ent.post('/invites', { email: 'v@wl.com', roleId: roles.find(r => r.key === 'manager').id });
  seller = client(S.base); await signup(seller, 'Gestor', 'v@wl.com', null, { invite: inv.data.link.split('#convite/')[1] });
});
after(() => S && S.stop());

test('fora do ENTERPRISE não ativa', async () => {
  const S2 = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth' });
  try {
    grow = client(S2.base); await signup(grow, 'Gu', 'g@wl.com', 'Loja Growth');
    assert.equal((await grow.post('/modules/white_label/toggle', { enabled: true })).status, 402);
    assert.equal((await grow.get('/white-label')).status, 403);
  } finally { S2.stop(); }
});

test('padrão: identificação BOUT nas páginas públicas', async () => {
  assert.equal((await pub(`/api/public/site/${SLUG}`)).data.footer, null);
  assert.equal((await ent.get('/bootstrap')).data.whiteLabel.hide_bout, false);
});

test('marca própria: rodapé, PDFs, domínio e permissões', async () => {
  assert.equal((await seller.get('/white-label')).status, 403, 'só dono/administrador');
  assert.equal((await ent.put('/white-label', { hide_bout: true, support_email: 'nao-e-email' })).status, 400);
  assert.equal((await ent.put('/white-label', { hide_bout: true, custom_domain: 'x.boutbusiness.com.br' })).status, 400, 'domínio da BOUT não');
  assert.equal((await ent.put('/white-label', { hide_bout: true, custom_domain: 'nada' })).status, 400);
  const r = await ent.put('/white-label', { hide_bout: true, footer_text: 'Clínica Ana · seg a sáb', support_email: 'contato@ana.com', support_phone: '(11) 3333-4444', report_footer: 'CNPJ 00', custom_domain: 'https://agenda.ana.com.br/' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const g = (await ent.get('/white-label')).data; assert.equal(g.custom_domain, 'agenda.ana.com.br'); assert.ok(g.domain_requested_at); assert.equal(g.public_pages[0].url, '/site/' + SLUG);
  assert.deepEqual((await pub(`/api/public/site/${SLUG}`)).data.footer, { text: 'Clínica Ana · seg a sáb', email: 'contato@ana.com', phone: '(11) 3333-4444' });
  const wl = (await ent.get('/bootstrap')).data.whiteLabel; assert.equal(wl.hide_bout, true); assert.equal(wl.report_footer, 'CNPJ 00');
  assert.equal((await seller.get('/bootstrap')).data.whiteLabel.hide_bout, true, 'vale para a equipe toda');
  assert.equal((await ent.get('/admin/white-label/domains')).data.rows[0].custom_domain, 'agenda.ana.com.br', 'equipe BOUT vê o pedido');
  assert.equal((await seller.get('/admin/white-label/domains')).status, 403);
});

test('desligar o módulo devolve a identificação BOUT', async () => {
  assert.equal((await ent.post('/modules/white_label/toggle', { enabled: false })).status, 200);
  assert.equal((await pub(`/api/public/site/${SLUG}`)).data.footer, null);
  assert.equal((await ent.get('/bootstrap')).data.whiteLabel.hide_bout, false);
  assert.equal((await ent.get('/white-label')).status, 403);
  assert.equal((await ent.post('/modules/white_label/toggle', { enabled: true })).status, 200);
  assert.equal((await ent.get('/white-label')).data.footer_text, 'Clínica Ana · seg a sáb', 'configuração preservada');
});
