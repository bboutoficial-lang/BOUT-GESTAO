'use strict';
// Ordem de serviço completa: catálogo de serviços com preço, peças da autopeças no pedido, nova OS com cliente novo e
// veículo, fotos de entrada, pagamentos recebidos na OS (caixa) caindo no financeiro, entrega cobrando só o que falta,
// estorno sem apagar, Caixa da OS e pedido falado (sem IA configurada: palavras-chave). Dados fictícios só neste teste.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let S, own, tech, other, P1, SV, OS;
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth' });
  own = client(S.base); await signup(own, 'Pai Oficina', 'pai@oficina.com', 'Oficina e Autopeças (fictícia)');
  for (const k of ['operations', 'stock', 'finance']) assert.equal((await own.post(`/modules/${k}/toggle`, { enabled: true, withDependencies: true })).status, 200, k);
  P1 = (await own.post('/stock/products', { name: 'Óleo 5W30 sintético', sku: 'OL-530', price_cents: 4500, initial_qty_m: 10000, initial_cost_cents: 2500 })).data.id;
  const roles = (await own.get('/team')).data.roles;
  const inv = await own.post('/invites', { email: 'mec@oficina.com', roleId: roles.find(r => r.key === 'professional').id });
  tech = client(S.base); await signup(tech, 'Mecânico', 'mec@oficina.com', null, { invite: inv.data.link.split('#convite/')[1] });
  other = client(S.base); await signup(other, 'Outra', 'outra@oficina.com', 'Outra (fictícia)');
  await other.post('/modules/operations/toggle', { enabled: true, withDependencies: true });
});
after(() => S && S.stop());

test('catálogo de serviços: preço puxado ao incluir, nome sem repetir, busca sem acento acha peça da autopeças', async () => {
  const r = await own.post('/operations/services', { name: 'Troca de óleo', price_cents: 8000, cost_cents: 0, minutes: 40 });
  assert.equal(r.status, 200); SV = r.data.id;
  assert.equal((await own.post('/operations/services', { name: 'TROCA DE OLEO', price_cents: 1 })).status, 409, 'mesmo nome (sem acento/caixa) não repete');
  assert.equal((await own.post('/operations/services', { name: '', price_cents: 1 })).status, 400);
  assert.equal((await tech.post('/operations/services', { name: 'Alinhamento', price_cents: 1 })).status, 200, 'mecânico (operations.manage) cadastra serviço');
  const c = (await own.get('/operations/catalog?q=oleo')).data;
  assert.equal(c.services[0].name, 'Troca de óleo'); assert.equal(c.services[0].price_cents, 8000);
  assert.equal(c.products[0].name, 'Óleo 5W30 sintético'); assert.equal(c.products[0].available_m, 10000);
  assert.equal((await own.get('/operations/catalog?q=OL-5')).data.products.length, 1, 'acha pelo código');
  assert.equal((await other.get('/operations/catalog?q=oleo')).data.services.length, 0, 'outra empresa não vê');
  const list = (await own.get('/operations/services')).data.rows; assert.equal(list.length, 2);
});

test('nova OS com cliente novo, veículo, pedido (serviço do catálogo + peça do estoque) e título automático', async () => {
  const r = await own.post('/operations/orders', { new_customer: { name: 'Cliente Novo (fictício)', phone: '(11) 90000-0000' }, reported: 'Barulho no motor\nOutros detalhes',
    vehicle: { plate: 'abc-1d23', model: 'Gol 1.0', year: 2015, color: 'Prata', km: '85.400' },
    items: [{ kind: 'service', service_id: SV }, { kind: 'product', product_id: P1, qty_m: 4000 }] });
  assert.equal(r.status, 200, JSON.stringify(r.data)); OS = r.data.id; assert.ok(r.data.customer_id && r.data.vehicle_id);
  const o = (await own.get('/operations/orders/' + OS)).data;
  assert.equal(o.title, 'Barulho no motor'); assert.equal(o.customer.name, 'Cliente Novo (fictício)');
  assert.equal(o.vehicle.plate, 'ABC1D23'); assert.equal(o.km, 85400); assert.equal(o.equipment, 'Gol 1.0 · ABC1D23');
  const sv = o.items.find(i => i.kind === 'service'); assert.equal(sv.description, 'Troca de óleo'); assert.equal(sv.price_cents, 8000); assert.equal(sv.service_id, SV);
  const pr = o.items.find(i => i.kind === 'product'); assert.equal(pr.price_cents, 4500); assert.equal(pr.available_m, 10000);
  assert.equal(o.totals.total_cents, 8000 + 4 * 4500); assert.deepEqual(o.cash, { total_cents: 26000, paid_cents: 0, balance_cents: 26000 });
  // mesma placa depois: o cliente vem do veículo; km menor pede confirmação
  const again = await own.post('/operations/orders', { vehicle: { plate: 'ABC1D23', km: 80000 }, title: 'Retorno' });
  assert.equal(again.status, 409); assert.equal(again.data.km_lower, true);
  const ok = await own.post('/operations/orders', { vehicle: { plate: 'ABC1D23', km: 80000 }, title: 'Retorno', force: true });
  assert.equal(ok.status, 200); assert.equal(ok.data.customer_id, r.data.customer_id);
  assert.equal((await own.post('/operations/orders', { vehicle: { plate: 'XX' }, new_customer: { name: 'X' } })).status, 400, 'placa inválida');
});

test('veículo na aba e fotos de entrada', async () => {
  const id = (await own.post('/operations/orders', { new_customer: { name: 'Sem carro ainda' }, title: 'Diagnóstico' })).data.id;
  assert.equal((await own.put(`/operations/orders/${id}/vehicle`, { plate: 'BRA2E19', model: 'Onix', km: 1000 })).status, 200);
  assert.equal((await own.get('/operations/orders/' + id)).data.vehicle.plate, 'BRA2E19');
  const ph = await own.post(`/operations/orders/${OS}/attachments`, { name: 'frente.png', mime: 'image/png', data: PNG, stage: 'entry' });
  assert.equal(ph.status, 200);
  assert.equal((await own.post(`/operations/orders/${OS}/attachments`, { name: 'x.png', mime: 'image/png', data: PNG, stage: 'qualquer' })).status, 400);
  const a = (await own.get('/operations/orders/' + OS)).data.attachments; assert.equal(a[0].stage, 'entry'); assert.equal(a[0].user, 'Pai Oficina');
});

test('pagamento na OS cai no financeiro; entrega cobra só o que falta; estorno não apaga', async () => {
  assert.equal((await tech.post(`/operations/orders/${OS}/payments`, { amount_cents: 100, method: 'pix' })).status, 403, 'mecânico não recebe');
  const p1 = await own.post(`/operations/orders/${OS}/payments`, { amount_cents: 10000, method: 'pix', note: 'Sinal' });
  assert.equal(p1.status, 200); assert.deepEqual(p1.data.cash, { total_cents: 26000, paid_cents: 10000, balance_cents: 16000 });
  assert.equal((await own.post(`/operations/orders/${OS}/payments`, { amount_cents: 99999, method: 'pix' })).status, 409, 'não passa do que falta');
  assert.equal((await own.post(`/operations/orders/${OS}/payments`, { amount_cents: 100, method: 'bitcoin' })).status, 400);
  const fe = (await own.get('/finance/entries?status=all&q=OS')).data.rows;
  assert.equal(fe.length, 1); assert.equal(fe[0].amount_cents, 10000); assert.ok(fe[0].paid_date, 'entrou recebido no caixa');
  // aprova, executa, conclui (baixa o óleo) e entrega recebendo o resto no dinheiro
  assert.equal((await own.post(`/operations/orders/${OS}/approve`, { how: 'No balcão' })).status, 200);
  assert.equal((await own.post(`/operations/orders/${OS}/status`, { status: 'done' })).status, 200);
  assert.equal((await own.get('/operations/catalog?q=oleo')).data.products[0].available_m, 6000, '4 litros saíram do estoque da autopeças');
  const d = await own.post(`/operations/orders/${OS}/status`, { status: 'delivered', pay: { method: 'cash' } });
  assert.equal(d.status, 200); assert.ok(d.data.payment_id);
  let o = (await own.get('/operations/orders/' + OS)).data;
  assert.deepEqual(o.cash, { total_cents: 26000, paid_cents: 26000, balance_cents: 0 }); assert.equal(o.payments.length, 2); assert.equal(o.payments[1].method_label, 'Dinheiro');
  // estorno do sinal: fica registrado e o lançamento é cancelado no financeiro
  assert.equal((await own.post(`/operations/orders/${OS}/payments/${o.payments[0].id}/archive`, {})).status, 400, 'motivo obrigatório');
  assert.equal((await own.post(`/operations/orders/${OS}/payments/${o.payments[0].id}/archive`, { reason: 'Pix devolvido' })).status, 200);
  o = (await own.get('/operations/orders/' + OS)).data;
  assert.equal(o.cash.balance_cents, 10000); assert.ok(o.payments[0].archived_at); assert.equal(o.payments.length, 2);
  const cash = (await own.get('/operations/cash')).data;
  assert.equal(cash.received_cents, 16000); assert.equal(cash.by_method[0].label, 'Dinheiro');
  assert.equal(cash.open[0].id, OS); assert.equal(cash.delivered_open_cents, 10000);
  assert.equal((await tech.get('/operations/cash')).status, 403);
  assert.equal((await other.get('/operations/orders/' + OS)).status, 404);
});

test('entrega com saldo a receber gera conta só do que falta', async () => {
  const id = (await own.post('/operations/orders', { new_customer: { name: 'Fiado (fictício)' }, title: 'Alinhamento', items: [{ kind: 'service', description: 'Alinhamento', price_cents: 12000 }] })).data.id;
  await own.post(`/operations/orders/${id}/approve`, { how: 'Telefone' });
  await own.post(`/operations/orders/${id}/payments`, { amount_cents: 2000, method: 'debit_card' });
  await own.post(`/operations/orders/${id}/status`, { status: 'done' });
  const d = await own.post(`/operations/orders/${id}/status`, { status: 'delivered', charge: true, due_date: '2099-01-10' });
  assert.equal(d.status, 200); const o = (await own.get('/operations/orders/' + id)).data;
  assert.equal(o.fin_entry.amount_cents, 10000); assert.equal(o.cash.balance_cents, 10000);
  // receber na OS baixa essa conta a receber (sem lançar duas vezes)
  assert.equal((await own.post(`/operations/orders/${id}/payments`, { amount_cents: 5000, method: 'pix' })).status, 409, 'precisa ser o valor da conta');
  assert.equal((await own.post(`/operations/orders/${id}/payments`, { amount_cents: 10000, method: 'pix' })).status, 200);
  const o2 = (await own.get('/operations/orders/' + id)).data;
  assert.equal(o2.cash.balance_cents, 0); assert.ok(o2.fin_entry.paid_date);
  const fe = (await own.get('/finance/entries?status=all&q=Alinhamento')).data.rows; assert.equal(fe.length, 2, 'sinal + saldo, sem duplicar');
});

test('pedido falado sem IA: palavras-chave montam a OS e ligam ao cadastro', async () => {
  const r = await own.post('/operations/voice', { text: 'Abra um pedido para o cliente Cliente Novo, placa ABC 1D23, veículo Gol, problema barulho na roda, peças 2 óleos 5w30, serviço troca de óleo' });
  assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.source, 'rules');
  assert.equal(r.data.fields.plate, 'ABC1D23'); assert.equal(r.data.fields.problem, 'barulho na roda');
  assert.equal(r.data.match.vehicle.plate, 'ABC1D23'); assert.equal(r.data.match.customer.name, 'Cliente Novo (fictício)');
  const sv = r.data.match.items.find(i => i.kind === 'service'); assert.equal(sv.service_id, SV); assert.equal(sv.price_cents, 8000);
  const pr = r.data.match.items.find(i => i.kind === 'product'); assert.equal(pr.product_id, P1); assert.equal(pr.qty_m, 2000);
  assert.equal((await own.post('/operations/voice', { text: '' })).status, 400);
  assert.equal((await tech.post('/operations/voice', { text: 'cliente x' })).status, 200, 'mecânico pode ditar');
  assert.equal((await other.post('/operations/voice', { text: 'placa ABC1D23 cliente Cliente Novo' })).data.match.vehicle, null, 'outra empresa não acha o veículo');
});

test('pedido falado interpreta: verbo, preço dito, quantidade e relato, sem dizer "peça" ou "serviço"', async () => {
  const r = await own.post('/operations/voice', { text: 'OS pro Cliente Novo placa ABC1D23 gol 2015, troca de óleo 120 reais, preciso de 2 óleos sintéticos, o carro está com barulho na roda' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const sv = r.data.match.items.find(i => i.kind === 'service'); assert.equal(sv.service_id, SV); assert.equal(sv.price_cents, 12000, 'preço falado vale'); assert.equal(sv.price_said, true);
  const pr = r.data.match.items.find(i => i.kind === 'product'); assert.equal(pr.product_id, P1); assert.equal(pr.qty_m, 2000); assert.equal(pr.price_cents, 4500, 'sem preço dito, vem do estoque');
  assert.match(r.data.fields.problem, /barulho na roda/); assert.equal(r.data.fields.year, 2015); assert.equal(r.data.fields.model, 'gol');
  const r2 = (await own.post('/operations/voice', { text: 'trocar a correia dentada cento e cinquenta reais e colocar 4 pneus por 1.200 no total' })).data.match.items;
  assert.deepEqual(r2.map(i => [i.kind, i.description, i.qty_m, i.price_cents, i.found]), [['service', 'Troca de correia dentada', 1000, 15000, false], ['product', 'Pneus', 4000, 30000, false]]);
  const r3 = (await own.post('/operations/voice', { text: 'troca de vela R$ 120, preciso da vela NGK pro Gol' })).data.match.items;
  assert.deepEqual(r3.map(i => [i.kind, i.description, i.price_cents]), [['service', 'Troca de vela', 12000], ['product', 'Vela NGK pro Gol', null]], 'o detalhe do carro fica para quem pede a peça');
});

test('pedido em abas: a busca separa serviços de peças e acha pelo nome em qualquer ordem', async () => {
  const p = (await own.get('/operations/catalog?q=' + encodeURIComponent('oleo sintetico') + '&kind=product')).data;
  assert.equal(p.services.length, 0); assert.ok(p.products.some(x => x.id === P1));
  const sv = (await own.get('/operations/catalog?q=oleo&kind=service')).data;
  assert.equal(sv.products.length, 0); assert.ok(sv.services.some(x => x.id === SV));
  assert.ok((await own.get('/operations/catalog?q=' + encodeURIComponent('troca oleo'))).data.services.some(x => x.id === SV), 'palavras fora de ordem/sem "de"');
});

test('vendas por mecânico: o caixa vê todos; o mecânico, com o próprio login, só as dele', async () => {
  const me = (await tech.get('/operations/setup')).data.me;
  const id = (await own.post('/operations/orders', { new_customer: { name: 'Venda do mecânico (fictício)' }, title: 'Alinhamento', assigned_to: me, items: [{ kind: 'service', service_id: SV, qty_m: 1000, price_cents: 9000 }] })).data.id;
  await own.post(`/operations/orders/${id}/approve`, { how: 'Balcão' }); await own.post(`/operations/orders/${id}/status`, { status: 'done' });
  let t = (await tech.get('/operations/sales')).data; assert.equal(t.scope, 'mine'); assert.deepEqual(t.rows.map(x => x.user_id), [me]);
  assert.equal(t.rows[0].open_orders, 1); assert.equal(t.rows[0].open_cents, 9000);
  assert.equal((await own.post(`/operations/orders/${id}/status`, { status: 'delivered', pay: { method: 'pix' } })).status, 200);
  t = (await tech.get('/operations/sales')).data; assert.equal(t.rows[0].delivered, 1); assert.equal(t.rows[0].revenue_cents, 9000); assert.equal(t.rows[0].services_cents, 9000);
  const all = (await own.get('/operations/sales')).data; assert.equal(all.scope, 'all');
  assert.ok(all.rows.length > 1, 'o caixa vê os outros responsáveis'); assert.equal(all.rows.find(x => x.user_id === me).revenue_cents, 9000);
  assert.equal((await other.get('/operations/sales')).data.rows.some(x => x.user_id === me), false, 'outra empresa não vê');
});

test('entrada direta: OS salva já em execução sem aprovação; o áudio anota na OS aberta e a autopeças monta o pedido', async () => {
  const c = await tech.post('/operations/orders', { new_customer: { name: 'Entrada direta (fictício)', phone: '11 90000-0000' }, vehicle: { plate: 'DIR2A34', model: 'Uno', color: 'Prata' }, no_approval: true });
  assert.equal(c.status, 200, JSON.stringify(c.data));
  let o = (await own.get('/operations/orders/' + c.data.id)).data;
  assert.equal(o.status, 'in_progress', 'sem peça e sem aprovação, já vai para execução'); assert.equal(o.no_approval, 1); assert.equal(o.items.length, 0);
  // depois, pelo áudio: acha a OS aberta pela placa
  const v = (await tech.post('/operations/voice', { text: 'placa DIR2A34 preciso de 1 óleo sintético e troca de óleo 90 reais' })).data;
  assert.deepEqual(v.open_orders.map(x => x.id), [c.data.id]);
  assert.equal((await tech.post('/operations/voice', { text: 'ordem de serviço número ' + c.data.number + ' preciso de vela' })).data.open_orders[0].id, c.data.id, 'acha pelo número dito');
  const items = v.match.items.filter(i => i.found).map(i => ({ kind: i.kind, service_id: i.service_id || null, product_id: i.product_id || null, description: i.description, qty_m: i.qty_m, price_cents: i.price_cents }));
  assert.equal((await tech.post(`/operations/orders/${c.data.id}/voice-note`, { text: '' })).status, 400);
  assert.equal((await tech.post(`/operations/orders/${c.data.id}/voice-note`, { text: 'preciso de 1 óleo sintético e troca de óleo 90 reais', items })).status, 200);
  o = (await own.get('/operations/orders/' + c.data.id)).data;
  assert.equal(o.status, 'in_progress', 'incluir peça não volta para orçamento'); assert.ok(o.items.every(i => i.approval === 'approved'), 'o que entra já vale');
  assert.match(o.reported, /\] preciso de 1 óleo sintético/); assert.ok(o.note_pending_at);
  assert.ok((await own.get('/operations/orders?status=notes')).data.rows.some(x => x.id === c.data.id), 'aparece em "Para montar pedido"');
  assert.equal((await own.get('/operations/setup')).data.summary.notes >= 1, true);
  // autopeças inclui a peça certa (continua em execução) e marca o pedido como montado
  assert.equal((await own.post(`/operations/orders/${c.data.id}/items`, { kind: 'product', product_id: P1, qty_m: 1000 })).status, 200);
  assert.equal((await own.get('/operations/orders/' + c.data.id)).data.status, 'in_progress');
  assert.equal((await own.post(`/operations/orders/${c.data.id}/note-done`, {})).status, 200);
  assert.equal((await own.get('/operations/orders/' + c.data.id)).data.note_pending_at, null);
  assert.equal((await other.post(`/operations/orders/${c.data.id}/voice-note`, { text: 'x' })).status, 404, 'outra empresa não anota');
  // sem a opção, continua como orçamento (quem usa aprovação do cliente não muda)
  const q = await own.post('/operations/orders', { new_customer: { name: 'Com aprovação (fictício)' }, title: 'Orçamento' });
  assert.equal((await own.get('/operations/orders/' + q.data.id)).data.status, 'quote');
});

test('autopeças: "Pôr na OS" só existe com o módulo de OS ligado', async () => {
  assert.equal((await own.get('/parts/setup')).data.can.os, true);
  const id = (await own.post('/operations/orders', { new_customer: { name: 'Balcão (fictício)' }, title: 'Peça do balcão' })).data.id;
  assert.equal((await own.post(`/operations/orders/${id}/items`, { kind: 'product', product_id: P1, qty_m: 1000 })).status, 200, 'peça da autopeças entra no pedido');
  assert.equal((await own.post('/modules/operations/toggle', { enabled: false })).status, 200);
  assert.equal((await own.get('/parts/setup')).data.can.os, false, 'sem OS, a autopeças fica como está');
});
