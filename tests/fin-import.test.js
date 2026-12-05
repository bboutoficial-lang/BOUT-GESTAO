'use strict';
// Financeiro · lançar direto da NF-e (XML com duplicatas) e do boleto, e os filtros da lista no padrão Bling.
// XML e boletos fictícios, montados só neste teste local.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let S, own, stockUser;
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });
const nfe = ({ chave = '35261211222333000181550010000172851000172850', n = '17285', dups = [['001', '2026-12-20', '488.03'], ['002', '2027-01-20', '488.03']], total = '976.06', cnpj = '11222333000181' } = {}) =>
  `<?xml version="1.0" encoding="UTF-8"?><nfeProc versao="4.00" xmlns="http://www.portalfiscal.inf.br/nfe"><NFe><infNFe Id="NFe${chave}" versao="4.00">
  <ide><cUF>35</cUF><nNF>${n}</nNF><serie>1</serie><dhEmi>2026-12-05T10:30:00-03:00</dhEmi></ide>
  <emit><CNPJ>${cnpj}</CNPJ><xNome>HAIFER AUTOMOTIVA LTDA (FICTICIA)</xNome><enderEmit><xLgr>Rua Ficticia</xLgr><nro>10</nro><xBairro>Centro</xBairro><xMun>Bauru</xMun><UF>SP</UF><CEP>17010000</CEP></enderEmit></emit>
  <dest><CNPJ>99888777000166</CNPJ><xNome>Auto Pecas Ficticia</xNome></dest>
  <total><ICMSTot><vProd>${total}</vProd><vNF>${total}</vNF></ICMSTot></total>
  ${dups.length ? `<cobr><fat><nFat>${n}</nFat><vLiq>${total}</vLiq></fat>${dups.map(([a, b, c]) => `<dup><nDup>${a}</nDup><dVenc>${b}</dVenc><vDup>${c}</vDup></dup>`).join('')}</cobr>` : ''}
  <pag><detPag><tPag>15</tPag><vPag>${total}</vPag></detPag></pag></infNFe></NFe><protNFe><infProt><chNFe>${chave}</chNFe></infProt></protNFe></nfeProc>`;
// boleto bancário fictício com dígitos verificadores corretos
const mod10 = s => { let sum = 0, w = 2; for (let i = s.length - 1; i >= 0; i--) { let p = Number(s[i]) * w; if (p > 9) p = Math.floor(p / 10) + (p % 10); sum += p; w = w === 2 ? 1 : 2; } return (10 - (sum % 10)) % 10; };
const mod11 = s => { let sum = 0, w = 2; for (let i = s.length - 1; i >= 0; i--) { sum += Number(s[i]) * w; w = w === 9 ? 2 : w + 1; } const r = 11 - (sum % 11); return r === 0 || r === 10 || r === 11 ? 1 : r; };
function boleto(due, cents) {
  const factor = 1000 + Math.round((Date.parse(due + 'T00:00:00Z') - Date.UTC(2025, 1, 22)) / 864e5);
  const free = '1234567890123456789012345', head = '0019', tail = String(factor).padStart(4, '0') + String(cents).padStart(10, '0');
  const bar = head + mod11(head + tail + free) + tail + free;
  const c1 = bar.slice(0, 4) + free.slice(0, 5), c2 = free.slice(5, 15), c3 = free.slice(15, 25);
  return c1 + mod10(c1) + c2 + mod10(c2) + c3 + mod10(c3) + bar[4] + bar.slice(5, 19);
}

before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth' });
  own = client(S.base); await signup(own, 'Dona', 'dona@nf.com', 'Autopeças NF (fictícia)');
  for (const m of ['finance', 'stock']) assert.equal((await own.post(`/modules/${m}/toggle`, { enabled: true, withDependencies: true })).status, 200, m);
  const roles = (await own.get('/team')).data.roles, inv = await own.post('/invites', { email: 'est@nf.com', roleId: roles.find(r => r.key === 'stock').id });
  stockUser = client(S.base); await signup(stockUser, 'Estoquista', 'est@nf.com', null, { invite: inv.data.link.split('#convite/')[1] });
});
after(() => S && S.stop());

test('NF-e com duas duplicatas vira duas contas a pagar; importar de novo não duplica', async () => {
  assert.equal((await own.post('/finance/nfe/preview', { xml: '<html>não é nota</html>' })).status, 400);
  assert.equal((await stockUser.post('/finance/nfe/preview', { xml: nfe() })).status, 403, 'estoquista não lança no financeiro');
  const p = (await own.post('/finance/nfe/preview', { xml: nfe() })).data;
  assert.equal(p.number, '17285'); assert.equal(p.parts.length, 2); assert.equal(p.parts[1].document, '017285/02'); assert.equal(p.supplier_found, null); assert.equal(p.boleto, true);
  const r = (await own.post('/finance/nfe/import', { xml: nfe() })).data;
  assert.equal(r.created, 2);
  const L = (await own.get('/finance/entries?kind=expense&status=open')).data.rows.filter(e => e.description === 'Ref. a NF nº 017285');
  assert.equal(L.length, 2); assert.deepEqual(L.map(e => e.amount_cents), [48803, 48803]); assert.deepEqual(L.map(e => e.due_date), ['2026-12-20', '2027-01-20']);
  assert.equal(L[0].customer, 'HAIFER AUTOMOTIVA LTDA (FICTICIA)'); assert.equal(L[0].payment_method, 'boleto'); assert.equal(L[0].group_total, 2);
  const again = (await own.post('/finance/nfe/import', { xml: nfe() })).data; assert.equal(again.created, 0); assert.equal(again.skipped, 2);
  assert.equal((await own.post('/finance/nfe/preview', { xml: nfe() })).data.already_imported, true);
  // segunda NF do mesmo fornecedor: acha pelo CNPJ (não cadastra de novo)
  const p2 = (await own.post('/finance/nfe/preview', { xml: nfe({ chave: '35261211222333000181550010000175191000175190', n: '17519', dups: [['001', '2026-12-28', '529.57']], total: '529.57' }) })).data;
  assert.equal(p2.supplier_found, 'HAIFER AUTOMOTIVA LTDA (FICTICIA)');
});

test('NF sem duplicata pede o vencimento', async () => {
  const xml = nfe({ chave: '35261211222333000181550010001227641001227640', n: '122764', dups: [], total: '433.00' });
  const p = (await own.post('/finance/nfe/preview', { xml })).data; assert.equal(p.needs_due, true);
  assert.equal((await own.post('/finance/nfe/import', { xml })).status, 400);
  const r = (await own.post('/finance/nfe/import', { xml, due_date: '2026-12-30' })).data; assert.equal(r.created, 1);
});

test('boleto: linha digitável dá valor e vencimento; dígito errado é recusado', async () => {
  const code = boleto('2026-12-20', 48803);
  const r = (await own.post('/finance/boleto/parse', { code })).data;
  assert.equal(r.value_cents, 48803); assert.equal(r.due_date, '2026-12-20'); assert.equal(r.bank_code, '001');
  const bad = code.slice(0, 40) + ((Number(code[40]) + 1) % 10) + code.slice(41);
  assert.equal((await own.post('/finance/boleto/parse', { code: bad })).status, 400);
  assert.equal((await own.post('/finance/boleto/parse', { code: '123' })).status, 400);
});

test('filtros da lista: sem conta financeira, nº documento, valor, tipo e busca por CNPJ', async () => {
  const q = p => own.get('/finance/entries?kind=expense&status=open&' + p).then(r => r.data.rows);
  assert.equal((await q('account=none')).length, 3, 'as contas da NF ainda não têm conta financeira');
  assert.equal((await q('document=017285')).length, 2);
  assert.equal((await q('amount=43300')).length, 1);
  assert.equal((await q('group=installment')).length, 2); assert.equal((await q('group=single')).length, 1);
  assert.equal((await q('q=11.222.333')).length, 3, 'busca pelo CNPJ do fornecedor');
});
