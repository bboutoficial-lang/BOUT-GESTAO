'use strict';
// BOUT Website: rascunho × publicado, prévia só logado, página pública, formulários com autorização (CRM só com
// consentimento), endereço único, tirar do ar, domínio anotado, permissões e isolamento.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let S, own, other, SLUG;
const signup = (c, name, email, companyName) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true });
const pub = async (path, body) => { const r = await fetch(S.base + path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}); return { status: r.status, data: await r.json().catch(() => null), headers: r.headers }; };

before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth' });
  own = client(S.base); await signup(own, 'Dona', 'dona@ws.com', 'Pinturas Ágil');
  for (const k of ['website', 'crm']) assert.equal((await own.post(`/modules/${k}/toggle`, { enabled: true, withDependencies: true })).status, 200);
  other = client(S.base); await signup(other, 'Outro', 'outro@ws.com', 'Outra WS'); await other.post('/modules/website/toggle', { enabled: true, withDependencies: true });
});
after(() => S && S.stop());

test('editar rascunho, validar, publicar e ver a página pública', async () => {
  const g = (await own.get('/website')).data; SLUG = g.site.slug; assert.equal(SLUG, 'pinturas-agil'); assert.equal(g.site.published, false);
  assert.equal((await pub(`/api/public/site/${SLUG}`)).status, 404, 'não publicada');
  assert.equal((await own.put('/website', { draft: { title: 'X', whatsapp: '123' } })).status, 400, 'WhatsApp inválido');
  assert.equal((await own.put('/website', { draft: { title: 'X', map_url: 'http://inseguro' } })).status, 400);
  assert.equal((await own.put('/website', { draft: { title: 'X', products: [{ name: 'Tinta', image: 'data:text/html;base64,AAAA' }] } })).status, 400);
  assert.equal((await own.post('/website/publish', {})).status, 400, 'sem conteúdo');
  const draft = { title: 'Pinturas Ágil', tagline: 'Pintura sem sujeira', about: 'Pintamos casas e apartamentos desde 2010.', whatsapp: '(11) 98888-7777', whatsapp_text: 'Olá!',
    services: [{ name: 'Pintura de sala', description: 'Até 20 m²', price_cents: 120000 }, { name: 'Textura', price_cents: null }], products: [{ name: 'Kit retoque', price_cents: 4990 }],
    hours: [{ label: 'Seg a Sex', time: '8h às 18h' }], address: 'Rua A, 10 - São Paulo', show_quote: true, show_booking: true };
  assert.equal((await own.put('/website', { draft })).status, 200);
  const pv = (await own.get('/website/preview')).data; assert.equal(pv.preview, true); assert.equal(pv.show_booking, false, 'sem página de agendamento ativa, sem botão');
  assert.equal((await pub('/api/v1/website/preview')).status, 401, 'prévia só logado');
  const p1 = await own.post('/website/publish', {}); assert.equal(p1.status, 200); assert.match(p1.data.url, /\/site\/pinturas-agil$/);
  const pg = await pub(`/api/public/site/${SLUG}`); assert.equal(pg.status, 200); assert.equal(pg.data.services.length, 2); assert.equal(pg.data.whatsapp, '11988887777');
  // rascunho novo não aparece até publicar
  assert.equal((await own.put('/website', { draft: { ...draft, tagline: 'Nova chamada' } })).status, 200);
  assert.equal((await pub(`/api/public/site/${SLUG}`)).data.tagline, 'Pintura sem sujeira');
  assert.equal((await own.get('/website')).data.site.changed, true);
  const html = await fetch(`${S.base}/site/${SLUG}`); assert.equal(html.status, 200); assert.match(await html.text(), /pagina\.js/);
});

test('formulários: lead sem autorização fica fora do CRM; com autorização vira negociação', async () => {
  assert.equal((await pub(`/api/public/site/${SLUG}/lead`, { kind: 'quote', name: 'Ana' })).status, 400, 'precisa de contato');
  const a = await pub(`/api/public/site/${SLUG}/lead`, { kind: 'contact', name: 'Ana Lima', phone: '11 97777-0000', message: 'Quero visita' }); assert.equal(a.status, 200, JSON.stringify(a.data));
  const b = await pub(`/api/public/site/${SLUG}/lead`, { kind: 'quote', name: 'Bruno Reis', email: 'bruno@x.com', item: 'Pintura de sala', message: 'Sala de 18 m²', consent: true }); assert.equal(b.status, 200);
  const leads = (await own.get('/website/leads')).data.rows; assert.equal(leads.length, 2);
  const ana = leads.find(l => l.name === 'Ana Lima'), bru = leads.find(l => l.name === 'Bruno Reis');
  assert.equal(ana.crm_deal_id, null); assert.ok(bru.crm_deal_id);
  const deals = JSON.stringify((await own.get('/crm/board')).data || (await own.get('/crm')).data); assert.ok(deals.includes('Bruno Reis') || deals.includes('Orçamento: Pintura de sala'));
  assert.equal((await own.post(`/website/leads/${ana.id}/crm`, {})).status, 409, 'sem autorização não vai ao CRM');
  assert.equal((await own.put('/website/leads/' + ana.id, { status: 'handled' })).status, 200);
  const n = (await own.get('/notifications')).data; assert.ok(JSON.stringify(n).includes('Pedido de orçamento pelo site'));
  assert.equal((await other.get('/website/leads')).data.rows.length, 0, 'isolamento');
});

test('endereço, domínio anotado, tirar do ar e permissões', async () => {
  const o = (await other.get('/website')).data.site.slug;
  assert.equal((await own.put('/website', { slug: o })).status, 409, 'endereço de outra empresa');
  assert.equal((await own.put('/website', { slug: 'admin' })).status, 400, 'reservado');
  assert.equal((await own.put('/website', { custom_domain: 'nao valido' })).status, 400);
  assert.equal((await own.put('/website', { custom_domain: 'https://www.pinturasagil.com.br/' })).status, 200);
  assert.equal((await own.get('/website')).data.site.custom_domain, 'www.pinturasagil.com.br');
  assert.equal((await own.put('/website', { slug: 'pinturas-agil-sp' })).status, 200);
  assert.equal((await pub('/api/public/site/pinturas-agil')).status, 404);
  assert.equal((await pub('/api/public/site/pinturas-agil-sp')).status, 200);
  assert.equal((await own.post('/website/unpublish', {})).status, 200);
  assert.equal((await pub('/api/public/site/pinturas-agil-sp')).status, 404, 'fora do ar');
  assert.equal((await own.post('/modules/website/toggle', { enabled: false })).status, 200);
  assert.equal((await own.get('/website')).status, 403);
});
