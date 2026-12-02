'use strict';
// BOUT Stock: produtos, saldo e custo médio, histórico imutável, saída sem saldo barrada, reserva, transferência,
// compra com recebimento (frete rateado e conta a pagar uma vez), inventário, ABC, giro e reposição.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { startServer, client } = require('./helpers');

let S, own, units, P1, P2;
const signup = (c, name, email, companyName) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true });
before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth' });
  own = client(S.base);
  await signup(own, 'Edu Estoque', 'edu@stk.com', 'Auto Peças Edu');
  for (const k of ['stock', 'finance']) assert.equal((await own.post(`/modules/${k}/toggle`, { enabled: true })).status, 200, k);
  await own.post('/units', { name: 'Filial Centro' });
  units = (await own.get('/stock/setup')).data.units_list;
});
after(() => S && S.stop());

test('produto com estoque inicial, SKU e código de barras únicos, busca por código', async () => {
  const sup = (await own.post('/stock/suppliers', { name: 'Distribuidora Sul' })).data.id;
  const cat = (await own.post('/stock/categories', { name: 'Filtros' })).data.id;
  const r = await own.post('/stock/products', { name: 'Filtro de óleo', sku: 'FO-01', barcode: '7891234567890', unit: 'UN', price_cents: 3500, min_qty_m: 5000, category_id: cat, supplier_id: sup, initial_qty_m: 10000, initial_cost_cents: 2000 });
  assert.equal(r.status, 200); P1 = r.data.id;
  assert.equal((await own.post('/stock/products', { name: 'X', sku: 'FO-01' })).status, 409, 'SKU único');
  assert.equal((await own.post('/stock/products', { name: 'X', sku: 'X1', barcode: '7891234567890' })).status, 409, 'código de barras único');
  P2 = (await own.post('/stock/products', { name: 'Óleo 5W30', sku: 'OL-530', unit: 'L', price_cents: 4500, initial_qty_m: 20500, initial_cost_cents: 3000 })).data.id;
  const lk = (await own.get('/stock/lookup?code=7891234567890')).data;
  assert.equal(lk.id, P1); assert.equal(lk.qty_m, 10000); assert.equal(lk.available_m, 10000);
});

test('entradas recalculam custo médio; saída sem saldo é barrada; histórico não pode ser alterado', async () => {
  assert.equal((await own.post('/stock/moves', { kind: 'in', product_id: P1, qty_m: 10000, unit_cost_cents: 3000 })).status, 200);
  let p = (await own.get('/stock/products/' + P1)).data;
  assert.equal(p.avg_cost_cents, 2500, '(10×20 + 10×30)/20');
  const out = await own.post('/stock/moves', { kind: 'out', product_id: P1, qty_m: 25000 });
  assert.equal(out.status, 409); assert.match(out.data.erro, /Saldo insuficiente/);
  assert.equal((await own.post('/stock/moves', { kind: 'loss', product_id: P1, qty_m: 1000 })).status, 400, 'perda exige motivo');
  assert.equal((await own.post('/stock/moves', { kind: 'loss', product_id: P1, qty_m: 1000, note: 'Avaria' })).status, 200);
  p = (await own.get('/stock/products/' + P1)).data;
  assert.equal(p.balances[0].qty_m, 19000); assert.equal(p.moves[0].balance_after_m, 19000);
  const db = new DatabaseSync(path.join(S.dir, 'bout-one.db'));
  assert.throws(() => db.prepare('UPDATE stk_moves SET qty_m=1').run(), /immutable/);
  assert.throws(() => db.prepare('DELETE FROM stk_moves').run(), /immutable/);
  db.close();
});

test('reserva reduz o disponível; transferência entre unidades', async () => {
  assert.equal((await own.post(`/stock/products/${P1}/reserve`, { qty_m: 4000 })).status, 200);
  assert.equal((await own.post(`/stock/products/${P1}/reserve`, { qty_m: 100000 })).status, 409);
  let row = (await own.get('/stock/products?q=FO-01')).data.rows[0];
  assert.equal(row.reserved_m, 4000); assert.equal(row.available_m, 15000);
  await own.post(`/stock/products/${P1}/reserve`, { qty_m: -4000 });
  const [main, filial] = units;
  assert.equal((await own.post('/stock/transfers', { from_unit_id: main.id, to_unit_id: filial.id, items: [{ product_id: P1, qty_m: 6000 }] })).status, 200);
  const bal = (await own.get('/stock/products/' + P1)).data.balances;
  assert.equal(bal.find(b => b.unit_id === main.id).qty_m, 13000); assert.equal(bal.find(b => b.unit_id === filial.id).qty_m, 6000);
  assert.equal((await own.get('/stock/products?q=FO-01&unit=' + filial.id)).data.rows[0].qty_m, 6000);
});

test('pedido de compra: a receber, recebimento com frete rateado, conta a pagar uma vez', async () => {
  const pc = await own.post('/stock/purchases', { items: [{ product_id: P1, qty_m: 10000, cost_cents: 2200 }, { product_id: P2, qty_m: 10000, cost_cents: 2800 }], freight_cents: 10000 });
  assert.equal(pc.status, 200);
  assert.equal((await own.get('/stock/products?q=FO-01')).data.rows[0].incoming_m, 10000, 'estoque a receber');
  const rc = await own.post(`/stock/purchases/${pc.data.id}/receive`, { payable: { due_date: '2026-12-30' } });
  assert.equal(rc.status, 200); assert.ok(rc.data.fin_entry_id);
  assert.equal((await own.post(`/stock/purchases/${pc.data.id}/receive`, {})).status, 409, 'não recebe duas vezes');
  const fe = (await own.get('/finance/entries/' + rc.data.fin_entry_id)).data;
  assert.equal(fe.amount_cents, 22000 + 28000 + 10000); assert.equal(fe.kind, 'expense');
  const p = (await own.get('/stock/products/' + P1)).data;
  // frete rateado pelo valor: 22000/50000 × 10000 = 4400 ÷ 10 un = 440 por unidade → custo de entrada 2640
  assert.equal(p.cost_history[0].unit_value_cents, 2640);
  assert.equal((await own.get('/stock/products?q=FO-01')).data.rows[0].incoming_m, 0);
});

test('inventário ajusta diferenças pelo histórico', async () => {
  const main = units[0];
  const inv = (await own.post('/stock/inventories', { unit_id: main.id })).data.id;
  assert.equal((await own.post('/stock/inventories', { unit_id: main.id })).status, 409, 'um aberto por unidade');
  const it = (await own.get('/stock/inventories/' + inv)).data.items.find(x => x.product_id === P1);
  await own.put(`/stock/inventories/${inv}/count`, { counts: [{ product_id: P1, counted_m: it.expected_m - 2000 }] });
  const c = await own.post(`/stock/inventories/${inv}/close`, {});
  assert.equal(c.data.adjusted, 1);
  const p = (await own.get('/stock/products/' + P1)).data;
  assert.equal(p.moves[0].kind, 'inventory'); assert.equal(p.moves[0].qty_m, -2000);
});

test('ABC, giro, reposição, dashboard e isolamento', async () => {
  await own.post('/stock/moves', { kind: 'out', product_id: P2, qty_m: 25000, note: 'Uso na oficina' });
  await own.post('/stock/moves', { kind: 'out', product_id: P1, qty_m: 1000 });
  const r = (await own.get('/stock/reports')).data;
  assert.equal(r.abc[0].product_id, P2, 'maior valor de saída primeiro'); assert.equal(r.abc[0].class, 'A');
  assert.ok(r.turnover.find(x => x.product_id === P2).turnover > 0);
  const T = new Date(Date.now() - 3 * 36e5).toISOString().slice(0, 10);
  const today = (await own.get(`/stock/reports?from=${T}&to=${T}`)).data;
  assert.ok(today.restock.some(x => x.product_id === P2), 'saída forte hoje: óleo com cobertura baixa entra na reposição');
  assert.ok(today.restock.find(x => x.product_id === P2).suggested_m > 0);
  assert.ok(r.stock_value_cents > 0);
  const d = (await own.get('/dashboard')).data;
  assert.equal(typeof d.data.stock.low_count, 'number');
  const other = client(S.base); await signup(other, 'O', 'o@stk.com', 'Outra');
  await other.post('/modules/stock/toggle', { enabled: true });
  assert.equal((await other.get('/stock/products/' + P1)).status, 404, 'outra empresa não vê o produto');
  assert.equal((await other.get('/stock/products')).data.total, 0);
});
