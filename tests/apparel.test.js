'use strict';
// Perfil Lojista de vestuário: modelo cadastrado uma vez com grade de cor e tamanho, recebimento em grade com
// divergência só na azul M (corrigida sem mexer nas outras variantes), venda pela combinação, troca azul M → azul G
// com diferença de preço no caixa, indicador unidades vendidas por cor e tamanho, papéis e isolamento.
// Dados fictícios só neste teste local.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let S, own, vend, est, ger, other, MODEL, V = {}, REG, SALE;
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });
const ref = () => 'ref-' + Math.random().toString(36).slice(2, 14);
async function invite(role, email, name) {
  const roles = (await own.get('/team')).data.roles, inv = await own.post('/invites', { email, roleId: roles.find(r => r.key === role).id });
  const c = client(S.base); await signup(c, name, email, null, { invite: inv.data.link.split('#convite/')[1] }); return c;
}
const avail = async id => (await own.get(`/stock/products/${id}`)).data.balances.reduce((a, b) => a + b.qty_m - b.reserved_m, 0) / 1000;

before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth' });
  own = client(S.base); await signup(own, 'Dona Loja', 'dona@vt.com', 'Loja de Roupas Teste (fictícia)');
  assert.equal((await own.post('/onboarding/complete', { name: 'Loja de Roupas Teste (fictícia)', segment: 'vestuario', team_mode: 'team', theme: 'bout-original', colorMode: 'light', modules: ['pdv', 'stock', 'finance'] })).status, 200);
  vend = await invite('sales', 'vend@vt.com', 'Vendedora');
  est = await invite('stock', 'est@vt.com', 'Estoquista');
  ger = await invite('manager', 'ger@vt.com', 'Gestor');
  other = client(S.base); await signup(other, 'Outra', 'outra@vt.com', 'Outra Loja (fictícia)');
  await other.post('/modules/stock/toggle', { enabled: true, withDependencies: true });
});
after(() => S && S.stop());

test('perfil Lojista de vestuário abre no painel Hoje do PDV', async () => {
  const pr = (await own.get('/profiles')).data;
  assert.equal(pr.current.key, 'vestuario'); assert.equal(pr.profiles.find(p => p.key === 'vestuario').home, 'pdv?aba=hoje');
  assert.equal((await vend.get('/apparel/setup')).data.profile, 'vestuario');
});

test('cadastrar o modelo uma vez gera a grade; recebimento com divergência só na azul M', async () => {
  assert.equal((await vend.post('/apparel/models', { name: 'X', ref_code: 'X', price_cents: 1, colors: ['A'], sizes: ['M'] })).status, 403, 'vendedor não cadastra modelo');
  const m = await est.post('/apparel/models', { name: 'Camiseta básica (fictícia)', ref_code: 'cam01', category: 'Camisetas', price_cents: 5990, cost_cents: 2500, colors: ['Azul', 'Preta'], sizes: ['M', 'G'], barcodes: { 'Azul|M': '7890000000101' }, photo: PNG });
  assert.equal(m.status, 200, JSON.stringify(m.data)); assert.equal(m.data.variants, 4); MODEL = m.data.id;
  const g = (await est.get('/apparel/models/' + MODEL)).data;
  assert.deepEqual(g.colors, ['Azul', 'Preta']); assert.deepEqual(g.sizes, ['M', 'G']);
  for (const v of g.variants) V[`${v.color} ${v.size}`] = v.id;
  assert.equal(g.variants.find(v => v.id === V['Azul M']).barcode, '7890000000101');
  assert.equal(g.variants.find(v => v.id === V['Azul M']).sku, 'CAM01-AZUL-M');
  // PDV acha a variante pelo código de barras
  assert.equal((await vend.get('/pdv/lookup?code=7890000000101')).data.id, V['Azul M']);

  const cr = ref();
  const lines = [['Azul M', 5, 4], ['Azul G', 5, 5], ['Preta M', 5, 5], ['Preta G', 3, 3]].map(([k, e, c]) => ({ product_id: V[k], expected_m: e * 1000, counted_m: c * 1000 }));
  const r = await est.post('/apparel/receipts', { model_id: MODEL, client_ref: cr, lines, note: 'NF 123 (fictícia)' });
  assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.status, 'divergent');
  assert.equal(r.data.lines.filter(l => l.status === 'divergent').length, 1);
  assert.equal((await est.post('/apparel/receipts', { model_id: MODEL, client_ref: cr, lines })).data.already, true, 'repetir não lança de novo');
  assert.equal(await avail(V['Azul M']), 0, 'divergente não entra antes da autorização');
  assert.equal(await avail(V['Azul G']), 5); assert.equal(await avail(V['Preta M']), 5); assert.equal(await avail(V['Preta G']), 3);

  // corrigir só a azul M: o estoquista não autoriza; o gestor autoriza a quantidade conferida
  const line = r.data.lines.find(l => l.status === 'divergent');
  assert.equal((await est.post(`/apparel/receipt-lines/${line.id}/resolve`, { qty_m: 4000, note: 'Faltou 1 na caixa' })).status, 403);
  const fx = await ger.post(`/apparel/receipt-lines/${line.id}/resolve`, { qty_m: 4000, note: 'Faltou 1 na caixa (fictício)' });
  assert.equal(fx.status, 200, JSON.stringify(fx.data)); assert.equal(fx.data.status, 'done');
  assert.equal((await ger.post(`/apparel/receipt-lines/${line.id}/resolve`, { qty_m: 4000, note: 'x' })).data.already, true);
  assert.equal(await avail(V['Azul M']), 4, 'azul M corrigida');
  assert.equal(await avail(V['Azul G']), 5, 'azul G conservou o saldo'); assert.equal(await avail(V['Preta M']), 5); assert.equal(await avail(V['Preta G']), 3);
});

test('venda pela combinação e troca azul M → azul G com diferença no caixa', async () => {
  REG = (await vend.post('/pdv/registers/open', { opening_cents: 10000 })).data.id;
  const s = await vend.post('/pdv/sales', { register_id: REG, items: [{ product_id: V['Azul M'], qty_m: 1000 }], payments: [{ method: 'cash', amount_cents: 5990 }] });
  assert.equal(s.status, 200, JSON.stringify(s.data)); SALE = s.data.number;
  assert.equal(await avail(V['Azul M']), 3);
  // a G custa mais: R$ 69,90
  assert.equal((await est.put(`/apparel/variants/${V['Azul G']}`, { barcode: '7890000000102', price_cents: 6990 })).status, 200);
  assert.equal((await est.post('/apparel/exchanges', { client_ref: ref(), returned_product_id: V['Azul M'], new_product_id: V['Azul G'], reason: 'x' })).status, 403, 'estoquista não opera o PDV');
  const before = (await vend.get('/pdv/state')).data.register.expected_cash_cents;
  const cr = ref();
  const ex = await vend.post('/apparel/exchanges', { client_ref: cr, sale_number: SALE, returned_product_id: V['Azul M'], new_product_id: V['Azul G'], reason: 'Ficou apertada (fictício)', diff_method: 'cash' });
  assert.equal(ex.status, 200, JSON.stringify(ex.data)); assert.equal(ex.data.diff_cents, 1000);
  assert.equal((await vend.post('/apparel/exchanges', { client_ref: cr, sale_number: SALE, returned_product_id: V['Azul M'], new_product_id: V['Azul G'], reason: 'x', diff_method: 'cash' })).data.already, true, 'repetir não troca duas vezes');
  assert.equal(await avail(V['Azul M']), 4, 'repõe uma M'); assert.equal(await avail(V['Azul G']), 4, 'baixa uma G');
  assert.equal(await avail(V['Preta M']), 5, 'outras cores intactas');
  const after = (await vend.get('/pdv/state')).data.register.expected_cash_cents;
  assert.equal(after - before, 1000, 'diferença de preço entra no caixa');
  // a venda já não tem M para trocar de novo
  assert.equal((await vend.post('/apparel/exchanges', { client_ref: ref(), sale_number: SALE, returned_product_id: V['Azul M'], new_product_id: V['Preta M'], reason: 'x', diff_method: 'cash' })).status, 409);
  // diferença a pagar não pode ser vale-troca
  assert.equal((await vend.post('/apparel/exchanges', { client_ref: ref(), returned_product_id: V['Azul M'], new_product_id: V['Azul G'], reason: 'x', diff_method: 'credit_note' })).status, 400);
});

test('indicador unidades vendidas por cor e tamanho e painel Hoje', async () => {
  const t = (await vend.get('/apparel/today')).data;
  const cell = (c, s) => t.indicator.cells.find(x => x.color === c && x.size === s);
  assert.equal(cell('Azul G', 'G'), undefined);
  assert.equal(cell('Azul', 'G').units_m, 1000, 'a troca conta a G como vendida');
  assert.equal(cell('Azul', 'M').units_m, 0, 'a M voltou');
  assert.equal(t.indicator.total_m, 1000);
  assert.ok(cell('Azul', 'G').sources.some(s => s.kind === 'exchange'));
  assert.equal(t.shift.sales, 1); assert.equal(t.exchanges.length, 1);
  const old = (await vend.get('/apparel/indicator?from=2020-01-01&to=2020-01-31')).data; assert.equal(old.base, 'sem base no período'); assert.equal(old.cells.length, 0);
  // ruptura: variante nova sem saldo aparece mesmo com o modelo tendo saldo
  const nv = await est.post(`/apparel/models/${MODEL}/variants`, { color: 'Branca', size: 'P' }); assert.equal(nv.status, 200);
  const r = (await vend.get('/apparel/today')).data.rupture.find(x => x.id === nv.data.id);
  assert.ok(r); assert.equal(r.model_has_stock, true);
});

test('isolamento entre empresas e papéis', async () => {
  const g = (await vend.get('/apparel/models/' + MODEL)).data;
  assert.equal(g.cost_cents, undefined, 'vendedor não vê custo'); assert.equal(g.variants[0].avg_cost_cents, undefined);
  assert.ok((await est.get('/apparel/models/' + MODEL)).data.cost_cents > 0);
  assert.equal((await vend.get(`/apparel/models/${MODEL}/photo`)).status, 200);
  assert.equal((await other.get(`/apparel/models/${MODEL}/photo`)).status, 404, 'foto (anexo) de outra empresa');
  assert.equal((await other.get('/apparel/models/' + MODEL)).status, 404);
  assert.equal((await other.put(`/apparel/variants/${V['Azul M']}`, { price_cents: 1 })).status, 404);
  const rid = (await est.get('/apparel/models/' + MODEL)).data.receipts[0].id;
  assert.equal((await other.get('/apparel/receipts/' + rid)).status, 404);
  assert.equal((await vend.post('/apparel/receipts', { model_id: MODEL, client_ref: ref(), lines: [] })).status, 403, 'vendedor não recebe mercadoria');
  assert.equal((await other.get('/apparel/models')).data.rows.length, 0);
  assert.ok((await own.get('/audit')).data.rows.some(a => a.action === 'receipt_resolve'));
});
