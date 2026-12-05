'use strict';
// Oficina · do orçamento à OS (roteiro de conferência de 05/12/2026): receber o carro com 4 campos e fotos por último,
// reabrir antes de existir OS, peça R$ 300 + mão de obra R$ 200, aceite total (OS de R$ 500) e só da peça (OS de R$ 300),
// conversão repetida devolve a mesma OS, foto que falhou é recuperada, link de versão antiga não aprova, item pendente
// autorizado depois entra como complemento, isolamento e papéis. Dados fictícios só neste teste local.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let S, own, other, stockUser, PECA;
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });
const IMG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';
const pub = async (path, body) => { const r = await fetch(S.base + path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}); return { status: r.status, data: await r.json().catch(() => null) }; };
async function budget(plate, extra = {}) {
  const r = await own.post('/workshop/budgets', { client_ref: 'ref-' + Math.random().toString(36).slice(2, 12), customer_name: 'Carla Cliente (fictícia)', plate, km: 85000, car: 'Uno 1.0 2014', ...extra });
  assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data;
}
async function items(id) {
  await own.post(`/workshop/budgets/${id}/items`, { kind: 'product', product_id: PECA, qty_m: 1000, price_cents: 30000 });
  const d = (await own.post(`/workshop/budgets/${id}/items`, { kind: 'service', description: 'Mão de obra da troca', qty_m: 1000, price_cents: 20000 })).data;
  return { peca: d.items.find(i => i.kind === 'product').id, mo: d.items.find(i => i.kind === 'service').id, d };
}

before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth' });
  own = client(S.base); await signup(own, 'Dona', 'dona@orc.com', 'Oficina ORC (fictícia)');
  other = client(S.base); await signup(other, 'Outra', 'outra@orc.com', 'Outra ORC (fictícia)');
  for (const m of ['operations', 'stock']) assert.equal((await own.post(`/modules/${m}/toggle`, { enabled: true, withDependencies: true })).status, 200, m);
  assert.equal((await other.post('/modules/operations/toggle', { enabled: true, withDependencies: true })).status, 200);
  PECA = (await own.post('/stock/products', { name: 'Kit embreagem (fictício)', sku: 'KE-1', price_cents: 30000, initial_qty_m: 3000, initial_cost_cents: 15000 })).data.id;
  const roles = (await own.get('/team')).data.roles, inv = await own.post('/invites', { email: 'est@orc.com', roleId: roles.find(r => r.key === 'stock').id });
  stockUser = client(S.base); await signup(stockUser, 'Estoquista', 'est@orc.com', null, { invite: inv.data.link.split('#convite/')[1] });
});
after(() => S && S.stop());

test('receber o carro: 4 campos, fotos por último, reabrir antes da OS e recuperar a foto que falhou', async () => {
  assert.equal((await own.post('/workshop/budgets', { customer_name: 'X', plate: 'ABC1D23' })).status, 400, 'nome curto');
  assert.equal((await own.post('/workshop/budgets', { customer_name: 'Carla', plate: 'xx' })).status, 400, 'placa inválida');
  const ref = 'ref-fixa-0001';
  const a = await own.post('/workshop/budgets', { client_ref: ref, customer_name: 'Carla Cliente (fictícia)', plate: 'abc-1d23', km: '85.000', car: 'Uno 1.0 2014' });
  assert.equal(a.status, 200); assert.equal(a.data.number, 1);
  const again = (await own.post('/workshop/budgets', { client_ref: ref, customer_name: 'Carla Cliente (fictícia)', plate: 'ABC1D23' })).data;
  assert.equal(again.id, a.data.id, 'a mesma referência do aparelho não cria outro orçamento');
  assert.equal((await own.post(`/workshop/budgets/${a.data.id}/photos`, { photos: [{ client_ref: 'foto-0001', name: 'frente.jpg' }, { client_ref: 'foto-0002', name: 'lateral.jpg' }] })).data.registered, 2);
  assert.equal((await own.post(`/workshop/budgets/${a.data.id}/photos/foto-0001`, { data: IMG })).status, 200);
  // a segunda falhou no envio: ao reabrir, os dados e a foto enviada estão lá e a pendente aparece para reenviar
  let d = (await own.get('/workshop/budgets/' + a.data.id)).data;
  assert.equal(d.customer.name, 'Carla Cliente (fictícia)'); assert.equal(d.plate, 'ABC1D23'); assert.equal(d.km, 85000); assert.equal(d.car, 'Uno 1.0 2014');
  assert.equal(d.photos.length, 2); assert.equal(d.pending_photos, 1); assert.equal(d.order, null, 'ainda não existe OS');
  assert.equal((await own.post(`/workshop/budgets/${a.data.id}/photos/foto-0002`, { data: IMG })).status, 200);
  assert.equal((await own.post(`/workshop/budgets/${a.data.id}/photos/foto-0002`, { data: IMG })).data.already, true, 'reenviar não duplica');
  d = (await own.get('/workshop/budgets/' + a.data.id)).data; assert.equal(d.pending_photos, 0);
  assert.ok((await own.get(`/workshop/budgets/${a.data.id}/photos/${d.photos[0].id}`)).data.data, 'a foto abre');
  // km menor que a última leitura é sinalizado para conferência; mesmo nome não une cliente
  const low = await budget('ABC1D23', { km: 80000, use_vehicle_owner: true });
  assert.equal(low.km_lower, true); assert.equal(low.km_previous, 85000);
  assert.equal((await own.get('/workshop/budgets/' + low.id)).data.customer.id, d.customer.id, 'placa já cadastrada: usa o cliente do veículo quando confirmado');
  const homonimo = await budget('XYZ9A87');
  assert.notEqual((await own.get('/workshop/budgets/' + homonimo.id)).data.customer.id, d.customer.id, 'mesmo nome não une clientes');
  assert.equal((await stockUser.post('/workshop/budgets', { customer_name: 'Teste', plate: 'ABC1D23' })).status, 403, 'estoquista não abre orçamento');
  assert.equal((await other.get('/workshop/budgets/' + a.data.id)).status, 404, 'outra oficina não vê');
});

test('peça R$ 300 + mão de obra R$ 200: aceite pelo link gera uma única OS de R$ 500 com placa, km e fotos', async () => {
  const b = await budget('DEF2G34'); const { d } = await items(b.id);
  assert.equal(d.totals.total_cents, 50000); assert.equal(d.status, 'draft');
  await own.post(`/workshop/budgets/${b.id}/photos/foto-chegada-01`, { data: IMG, name: 'chegada.png' });
  assert.equal((await own.post(`/workshop/budgets/${b.id}/convert`)).status, 409, 'sem autorização não vira OS');
  assert.equal((await own.post(`/workshop/budgets/${b.id}/send`, { channel: 'whatsapp' })).status, 400, 'WhatsApp pede o telefone');
  const s = (await own.post(`/workshop/budgets/${b.id}/send`, { channel: 'whatsapp', phone: '(11) 99999-0000' })).data;
  assert.ok(s.whatsapp.startsWith('https://wa.me/5511999990000')); const token = s.link.split('/orc/')[1];
  assert.equal((await own.get('/workshop/budgets/' + b.id)).data.status, 'awaiting', 'gerar link não é aprovação');
  const v = await pub('/api/public/orc/' + token); assert.equal(v.status, 200); assert.equal(v.data.total_cents, 50000); assert.equal(v.data.title, 'Orçamento nº ' + b.number);
  assert.equal((await pub(`/api/public/orc/${token}/approve`, { name: 'Carla', accept: false })).status, 400);
  const ap = await pub(`/api/public/orc/${token}/approve`, { name: 'Carla Cliente', accept: true });
  assert.equal(ap.status, 200); assert.equal(ap.data.status, 'approved'); assert.equal(ap.data.approved_cents, 50000);
  const c1 = await own.post(`/workshop/budgets/${b.id}/convert`), c2 = await own.post(`/workshop/budgets/${b.id}/convert`);
  assert.equal(c1.status, 200); assert.equal(c2.data.order_id, c1.data.order_id, 'repetir devolve a mesma OS'); assert.equal(c2.data.already, true);
  const o = (await own.get('/operations/orders/' + c1.data.order_id)).data;
  assert.equal(o.status, 'approved'); assert.equal(o.totals.approved_cents, 50000); assert.equal(o.items.length, 2); assert.equal(o.km, 85000);
  assert.equal(o.vehicle.plate, 'DEF2G34'); assert.equal(o.budget_id, b.id);
  assert.ok(o.attachments.some(x => x.stage === 'entry' && /Chegada/.test(x.name)), 'fotos da chegada na OS');
  assert.ok(o.events.some(e => new RegExp(`orçamento nº ${b.number}`).test(e.text)), 'a OS mostra a origem');
  const bd = (await own.get('/workshop/budgets/' + b.id)).data; assert.equal(bd.order.number, c1.data.number, 'o orçamento mostra o número da OS');
  assert.equal((await own.post(`/workshop/budgets/${b.id}/items`, { kind: 'service', description: 'Extra', price_cents: 100 })).status, 409, 'depois da OS o orçamento não muda');
});

test('aceite presencial só da peça gera OS de R$ 300; mão de obra pendente entra depois como complemento', async () => {
  const b = await budget('GHI3J45'); const { peca, mo } = await items(b.id);
  assert.equal((await own.post(`/workshop/budgets/${b.id}/decide`, { approve: [peca] })).status, 400, 'pede quem autorizou');
  const r = await own.post(`/workshop/budgets/${b.id}/decide`, { approve: [peca], keep: [mo], who: 'Carla Cliente', via: 'presencial', generate: true });
  assert.equal(r.status, 200, JSON.stringify(r.data)); assert.ok(r.data.order.order_id);
  let o = (await own.get('/operations/orders/' + r.data.order.order_id)).data;
  assert.equal(o.totals.approved_cents, 30000, 'a OS inicia em R$ 300'); assert.equal(o.items.length, 1);
  const c = await own.post(`/workshop/budgets/${b.id}/decide`, { approve: [mo], who: 'Carla Cliente', via: 'telefone' });
  assert.equal(c.status, 200, JSON.stringify(c.data)); assert.equal(c.data.complement, 1);
  o = (await own.get('/operations/orders/' + r.data.order.order_id)).data;
  assert.equal(o.items.length, 2); assert.equal(o.totals.approved_cents, 50000, 'complemento autorizado na mesma OS');
  assert.equal((await own.post(`/workshop/budgets/${b.id}/convert`)).data.order_id, r.data.order.order_id, 'continua uma OS só');
  const ev = (await own.get('/workshop/budgets/' + b.id)).data.events.map(e => e.kind);
  assert.ok(ev.includes('decision') && ev.includes('converted') && ev.includes('complement'), 'histórico guarda decisão, conversão e complemento');
});

test('versão nova invalida o link antigo; recusa não gera OS', async () => {
  const b = await budget('JKL4M56'); const { mo } = await items(b.id);
  const tk = (await own.post(`/workshop/budgets/${b.id}/send`, {})).data.link.split('/orc/')[1];
  const d = (await own.put(`/workshop/budgets/${b.id}/items/${mo}`, { price_cents: 25000 })).data;
  assert.equal(d.status, 'draft'); assert.equal(d.version, 2);
  assert.equal((await pub('/api/public/orc/' + tk)).status, 404, 'link da versão antiga não abre');
  assert.equal((await pub(`/api/public/orc/${tk}/approve`, { name: 'Carla', accept: true })).status, 404, 'nem aprova preço novo');
  const tk2 = (await own.post(`/workshop/budgets/${b.id}/send`, {})).data.link.split('/orc/')[1];
  const rj = await pub(`/api/public/orc/${tk2}/reject`, { name: 'Carla', reason: 'Vou pensar' });
  assert.equal(rj.data.status, 'rejected');
  assert.equal((await own.post(`/workshop/budgets/${b.id}/convert`)).status, 409, 'recusado não vira OS');
  const L = (await own.get('/workshop/budgets?status=all')).data;
  assert.ok(L.rows.length >= 4); assert.ok(L.rows.find(x => x.id === b.id).status === 'rejected');
  assert.equal((await own.get('/workshop/budgets?status=converted')).data.rows.length, 2, 'dois orçamentos viraram OS');
});
