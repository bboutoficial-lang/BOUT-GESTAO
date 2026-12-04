'use strict';
// Busca universal: acha produtos, lançamentos do financeiro e mais (não só clientes e tarefas), respeitando empresa e permissão.
// A lista de telas/ajustes da busca (front) inclui "Plano e pagamentos" com sinônimos como "plano".
// Dados fictícios só neste teste local.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startServer, client } = require('./helpers');

let S, own, other;
const signup = (c, name, email, companyName) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true });

before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth' });
  own = client(S.base); await signup(own, 'Dona Busca', 'dona@busca.com', 'Loja Busca (fictícia)');
  assert.equal((await own.post('/onboarding/complete', { name: 'Loja Busca (fictícia)', segment: 'autopecas', team_mode: 'team', theme: 'carbon-black', colorMode: 'dark', modules: ['stock', 'finance'] })).status, 200);
  other = client(S.base); await signup(other, 'Outra', 'outra@busca.com', 'Outra Loja (fictícia)');
});
after(() => S && S.stop());

test('busca acha produto e conta a pagar; outra empresa não vê', async () => {
  const p = await own.post('/stock/products', { name: 'Shampoo Girassol (fictício)', sku: 'SG-1', price_cents: 2500 });
  assert.equal(p.status, 200, JSON.stringify(p.data));
  const f = await own.post('/finance/entries', { kind: 'expense', description: 'Aluguel Girassol', amount_cents: 150000, due_date: '2026-12-20' });
  assert.equal(f.status, 200, JSON.stringify(f.data));
  const r = (await own.get('/search?q=girassol')).data;
  const prod = r.more.find(m => m.g === 'Produtos'), fin = r.more.find(m => m.g === 'Financeiro');
  assert.ok(prod && prod.href === 'estoque?id=' + p.data.id, JSON.stringify(r.more));
  assert.ok(fin && fin.href === 'financeiro?aba=pagar' && /A pagar/.test(fin.sub), JSON.stringify(r.more));
  assert.equal((await own.get('/search?q=SG-1')).data.more.filter(m => m.g === 'Produtos').length, 1, 'acha pelo código');
  const o = (await other.get('/search?q=girassol')).data;
  assert.equal(o.more.length + o.customers.length + o.tasks.length, 0, 'isolamento entre empresas');
  assert.deepEqual((await own.get('/search?q=g')).data, { customers: [], tasks: [], more: [] }, 'mínimo de 2 letras');
});

test('busca da tela: "plano" leva a Plano e pagamentos e todo sinônimo aponta para uma tela que existe', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'app.js'), 'utf8');
  assert.match(src, /\['plano', 'Plano e pagamentos', 'wallet', 'billing\.manage', '[^']*\bplano\b/);
  const routes = new Set([...src.matchAll(/\{ path: '([a-z-]+)'/g)].map(m => m[1]));
  const kw = src.slice(src.indexOf('const SEARCH_KW = {'), src.indexOf('const SEARCH_SETTINGS'));
  const keys = [...kw.matchAll(/(?:^|[\s,{])'?([a-z][a-z-]*)'?: '/g)].map(m => m[1]);
  assert.ok(keys.length > 30, 'sinônimos cadastrados');
  for (const k of keys) assert.ok(routes.has(k) || k.startsWith('fin-'), 'sinônimo sem tela: ' + k);
});
