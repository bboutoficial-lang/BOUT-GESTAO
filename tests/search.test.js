'use strict';
// Busca padrão do BOUT em todas as abas: começo das palavras ("amor gol g4", "corte cabe"), 3 letras, sem acento,
// códigos e telefones no meio, parecidos (uma letra errada), peça pelo veículo e ano da aplicação e similares
// (mesmo código equivalente). Dados fictícios.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');
const TM = require('../server/textmatch');

let S, own, other, AMG4, AMUNO, AMPAR, PAST;
const signup = (c, name, email, companyName) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true });
const names = r => r.data.rows.map(x => x.name);

test('regra da busca: começo das palavras, 3 letras, acento, códigos, telefone e parecidos', () => {
  assert.ok(TM.match('Amortecedor dianteiro Gol G4 (fictício)', 'amor gol g4'));
  assert.ok(TM.match('Corte de cabelo masculino', 'corte cabe'));
  assert.ok(TM.match('Amortecedor dianteiro', 'amo'), '3 letras já buscam');
  assert.ok(TM.match('João da Silva', 'joa sil'));
  assert.ok(TM.match('Óleo 5W-30 sintético', 'oleo 5w30'));
  assert.ok(TM.match('(14) 99999-0000', '99999'));
  assert.ok(TM.match('Amortecedor dianteiro', 'amortecdor'), 'uma letra faltando');
  assert.ok(TM.match('Pastilha de freio', 'pastilia freio'), 'uma letra trocada');
  assert.ok(!TM.match('Corte de cabelo', 'barba'));
  assert.ok(!TM.match('Amortecedor Gol G4', 'amor uno'));
  assert.ok(TM.score('Amortecedor', 'amor') > TM.score('Amortecedor', 'amortecdor'), 'exato vale mais que parecido');
});

before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth' });
  own = client(S.base); await signup(own, 'Dono', 'dono@busca.com', 'Busca Peças (fictícia)');
  other = client(S.base); await signup(other, 'Outra', 'outra@busca.com', 'Outra Loja (fictícia)');
  for (const m of ['stock', 'pdv', 'operations']) assert.equal((await own.post(`/modules/${m}/toggle`, { enabled: true, withDependencies: true })).status, 200, m);
  await other.post('/modules/stock/toggle', { enabled: true, withDependencies: true });
  const prod = async (name, sku) => (await own.post('/stock/products', { name, sku, price_cents: 25000, initial_qty_m: 4000 })).data.id;
  AMG4 = await prod('Amortecedor dianteiro (fictício)', 'AM-G4');
  AMUNO = await prod('Amortecedor dianteiro Uno (fictício)', 'AM-UNO');
  AMPAR = await prod('Amortecedor paralelo marca B (fictício)', 'AM-PB');
  PAST = await prod('Pastilha de freio dianteira 2000/2005 (fictícia)', 'PF-05');
  const app = (id, b) => own.post(`/parts/products/${id}/applications`, { confirmed: true, ...b });
  assert.equal((await app(AMG4, { make: 'Volkswagen', model: 'Gol G4', year_from: 2000, year_to: 2005 })).status, 200);
  assert.equal((await app(AMUNO, { make: 'Fiat', model: 'Uno', year_from: 2010, year_to: 2015 })).status, 200);
  await own.post(`/parts/products/${AMG4}/refs`, { code: 'OR-77.100', kind: 'original' });
  await own.post(`/parts/products/${AMPAR}/refs`, { code: 'OR-77.100', kind: 'parallel', brand: 'Marca B (fictícia)' });
  await own.post('/customers', { name: 'João da Silva (fictício)', phone: '14999990000' });
  await own.post('/operations/services', { name: 'Corte de cabelo (fictício)', price_cents: 4000 });
});
after(() => S && S.stop());

test('peça pelo nome curto, veículo e ano da aplicação', async () => {
  assert.deepEqual(names(await own.get('/stock/products?q=' + encodeURIComponent('amor gol g4 2001'))), ['Amortecedor dianteiro (fictício)']);
  assert.deepEqual(names(await own.get('/stock/products?q=' + encodeURIComponent('amor gol g4 2010'))), [], 'ano fora da aplicação');
  assert.deepEqual(names(await own.get('/stock/products?q=' + encodeURIComponent('amor uno'))), ['Amortecedor dianteiro Uno (fictício)']);
  assert.equal((await own.get('/stock/products?q=amo')).data.rows.length, 3, '3 letras acham os três amortecedores');
  assert.deepEqual(names(await own.get('/stock/products?q=' + encodeURIComponent('pastilha 2003'))), ['Pastilha de freio dianteira 2000/2005 (fictícia)'], 'ano na faixa escrita no nome');
  assert.deepEqual(names(await own.get('/stock/products?q=amortecdor%20uno')), ['Amortecedor dianteiro Uno (fictício)'], 'parecido');
  const r = (await own.get('/stock/products?q=' + encodeURIComponent('amor gol g4 2001'))).data.rows[0];
  assert.equal(r.fits.model, 'Gol G4'); assert.equal(r.fits.confirmed, true);
  assert.equal((await other.get('/stock/products?q=amor')).data.rows.length, 0, 'outra empresa não vê');
});

test('similares (mesmo código equivalente) no PDV, na OS e no balcão', async () => {
  const pdv = (await own.get('/pdv/products?q=' + encodeURIComponent('amor gol g4 2001'))).data.rows;
  assert.equal(pdv[0].id, AMG4); const sim = pdv.find(x => x.id === AMPAR);
  assert.ok(sim, 'o paralelo aparece como similar'); assert.equal(sim.similar_of, 'Amortecedor dianteiro (fictício)');
  const os = (await own.get('/operations/catalog?kind=product&q=' + encodeURIComponent('amor gol g4'))).data.products;
  assert.equal(os[0].id, AMG4); assert.ok(os.some(x => x.id === AMPAR && x.similar_of));
  const bal = (await own.get('/parts/search?code=' + encodeURIComponent('amor gol g4 2001'))).data;
  assert.deepEqual(bal.rows.map(x => x.id), [AMG4]); assert.deepEqual(bal.similar.map(x => x.id), [AMPAR]);
  assert.deepEqual((await own.get('/parts/search?code=OR-77.100')).data.rows.map(x => x.id).sort(), [AMG4, AMPAR].sort(), 'código continua valendo');
});

test('clientes e serviços com a mesma regra', async () => {
  assert.ok((await own.get('/customers?q=' + encodeURIComponent('joa sil'))).data.rows.some(c => c.name === 'João da Silva (fictício)'));
  assert.ok((await own.get('/customers?q=99999')).data.rows.some(c => c.name === 'João da Silva (fictício)'), 'pelo telefone');
  assert.deepEqual((await own.get('/operations/catalog?kind=service&q=' + encodeURIComponent('corte cabe'))).data.services.map(s => s.name), ['Corte de cabelo (fictício)']);
  assert.equal((await own.get('/search?q=' + encodeURIComponent('joa sil'))).data.customers.length, 1, 'busca geral do topo');
});
