'use strict';
// Estoque · NF de entrada: XML do fornecedor → itens ligados a produtos → entrada com custo, código do fornecedor
// aprendido e duplicatas em contas a pagar. XML fictício, montado só neste teste local.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let S, own, seller;
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });
const det = (i, [code, ean, name, qty, unit, total]) => `<det nItem="${i}"><prod><cProd>${code}</cProd><cEAN>${ean}</cEAN><xProd>${name}</xProd><NCM>87083090</NCM><CFOP>5102</CFOP><uCom>${unit}</uCom><qCom>${qty}</qCom><vUnCom>1</vUnCom><vProd>${total}</vProd></prod></det>`;
const nfe = ({ chave, n, items, total, dups = [] }) =>
  `<?xml version="1.0" encoding="UTF-8"?><nfeProc xmlns="http://www.portalfiscal.inf.br/nfe"><NFe><infNFe Id="NFe${chave}" versao="4.00">
  <ide><nNF>${n}</nNF><serie>1</serie><dhEmi>2026-12-05T10:30:00-03:00</dhEmi></ide>
  <emit><CNPJ>11222333000181</CNPJ><xNome>DISTRIBUIDORA FICTICIA LTDA</xNome><enderEmit><xMun>Bauru</xMun><UF>SP</UF></enderEmit></emit>
  ${items.map((it, i) => det(i + 1, it)).join('')}
  <total><ICMSTot><vNF>${total}</vNF></ICMSTot></total>
  ${dups.length ? `<cobr>${dups.map(([a, b, c]) => `<dup><nDup>${a}</nDup><dVenc>${b}</dVenc><vDup>${c}</vDup></dup>`).join('')}</cobr>` : ''}
  </infNFe></NFe></nfeProc>`;
const NF1 = nfe({ chave: '35261211222333000181550010000500011000500010', n: '50001', total: '300.00', dups: [['001', '2026-12-30', '300.00']],
  items: [['PAST-77', '7891234567895', 'PASTILHA FREIO DIANT FICT', '4', 'JG', '200.00'], ['FIL-10', 'SEM GTIN', 'FILTRO OLEO FICT', '10', 'UND', '80.00'], ['BRINDE', 'SEM GTIN', 'CHAVEIRO BRINDE', '1', 'UN', '20.00']] });

before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth' });
  own = client(S.base); await signup(own, 'Dona', 'dona@nfe-ent.com', 'Autopeças Entrada (fictícia)');
  for (const m of ['finance', 'stock']) assert.equal((await own.post(`/modules/${m}/toggle`, { enabled: true, withDependencies: true })).status, 200, m);
  const roles = (await own.get('/team')).data.roles, inv = await own.post('/invites', { email: 'vend@nfe-ent.com', roleId: roles.find(r => r.key === 'sales').id });
  seller = client(S.base); await signup(seller, 'Vendedor', 'vend@nfe-ent.com', null, { invite: inv.data.link.split('#convite/')[1] });
});
after(() => S && S.stop());

test('importa o XML, sugere o produto pelo código de barras e dá entrada com o custo da nota', async () => {
  const past = (await own.post('/stock/products', { name: 'Pastilha dianteira', sku: 'P-001', barcode: '7891234567895', unit: 'KIT', price_cents: 9000 })).data.id;
  assert.ok(past);
  assert.equal((await seller.post('/stock/nfe', { xml: NF1 })).status, 403, 'vendedor não importa NF de entrada');
  assert.equal((await own.post('/stock/nfe', { xml: '<html>nada</html>' })).status, 400);
  const imp = (await own.post('/stock/nfe', { xml: NF1 })).data; assert.equal(imp.already, false);
  assert.equal((await own.post('/stock/nfe', { xml: NF1 })).data.id, imp.id, 'a mesma NF não entra duas vezes');
  let e = (await own.get(`/stock/nfe/${imp.id}`)).data;
  assert.equal(e.status, 'pending'); assert.equal(e.items.length, 3); assert.equal(e.xml, undefined);
  const [a, b, c] = e.items;
  assert.equal(a.product_id, past); assert.equal(a.match_by, 'barcode'); assert.equal(a.qty_m, 4000); assert.equal(a.unit_cost_cents, 5000);
  assert.equal(b.action, 'create'); assert.equal(b.unit_cost_cents, 800);
  // ignora o brinde; ligar sem produto é recusado
  assert.equal((await own.put(`/stock/nfe/${imp.id}/items/${c.id}`, { action: 'link' })).status, 400);
  e = (await own.put(`/stock/nfe/${imp.id}/items/${c.id}`, { action: 'ignore' })).data; assert.equal(e.items[2].action, 'ignore');
  const r = (await own.post(`/stock/nfe/${imp.id}/receive`, { payables: true })).data;
  assert.equal(r.moved, 2); assert.equal(r.created, 1); assert.equal(r.status, 'received'); assert.equal(r.payables.created, 1);
  const p = (await own.get(`/stock/products/${past}`)).data;
  assert.equal(p.balances[0].qty_m, 4000); assert.equal(p.avg_cost_cents, 5000); assert.equal(p.moves[0].kind, 'purchase');
  const novo = (await own.get(`/stock/products/${r.items[1].product_id}`)).data;
  assert.equal(novo.name, 'FILTRO OLEO FICT'); assert.equal(novo.sku, 'FIL-10'); assert.equal(novo.unit, 'UN'); assert.equal(novo.balances[0].qty_m, 10000); assert.equal(novo.ncm, '87083090');
  // repetir a entrada não soma de novo
  assert.equal((await own.post(`/stock/nfe/${imp.id}/receive`, {})).data.already, true);
  assert.equal((await own.get(`/stock/products/${past}`)).data.balances[0].qty_m, 4000);
  const L = (await own.get('/finance/entries?kind=expense&status=open')).data.rows.filter(x => x.description === 'Ref. a NF nº 050001');
  assert.equal(L.length, 1); assert.equal(L[0].amount_cents, 30000);
  assert.equal((await own.put(`/stock/nfe/${imp.id}/items/${c.id}`, { action: 'create' })).status, 409);
  assert.equal((await own.post(`/stock/nfe/${imp.id}/cancel`, { reason: 'x' })).status, 409);
});

test('a próxima NF do mesmo fornecedor já reconhece o código aprendido; cancelar pede motivo', async () => {
  const xml = nfe({ chave: '35261211222333000181550010000500021000500020', n: '50002', total: '40.00', items: [['FIL-10', 'SEM GTIN', 'FILTRO OLEO FICT', '5', 'UND', '40.00']] });
  const imp = (await own.post('/stock/nfe', { xml })).data, e = (await own.get(`/stock/nfe/${imp.id}`)).data;
  assert.equal(e.items[0].match_by, 'supplier_code'); assert.equal(e.items[0].action, 'link');
  assert.equal((await own.post(`/stock/nfe/${imp.id}/cancel`, {})).status, 400);
  assert.equal((await own.post(`/stock/nfe/${imp.id}/cancel`, { reason: 'Nota devolvida ao fornecedor' })).data.ok, true);
  assert.equal((await own.post(`/stock/nfe/${imp.id}/receive`, {})).status, 409);
  const list = (await own.get('/stock/nfe')).data.rows; assert.equal(list.length, 2); assert.equal(list.find(x => x.id === imp.id).status_label, 'Cancelada');
});

test('busca de produto ignora acento (para ligar "OLEO" da NF ao "Óleo" cadastrado)', async () => {
  await own.post('/stock/products', { name: 'Óleo 5W30 sintético', sku: 'OL-5W30', unit: 'L' });
  const names = (await own.get('/stock/products?q=oleo&page=1')).data.rows.map(p => p.name);
  assert.ok(names.includes('Óleo 5W30 sintético') && names.includes('FILTRO OLEO FICT'), names.join(','));
});
