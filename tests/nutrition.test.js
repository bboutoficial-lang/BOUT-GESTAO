'use strict';
// Perfil Nutricionista: avaliação com medidas, plano versionado (paciente vê só a versão liberada; publicar a segunda
// mantém a primeira no histórico), PDF de 7 dias com substituições na última refeição conferido, entrega que falha e é
// repetida sem publicar outra versão, indicador de retornos, papéis e isolamento. WhatsApp é um servidor falso local.
// Dados fictícios só neste teste local.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { startServer, client } = require('./helpers');
const PDF = require('../server/pdf');

const TOKEN = 'EAAG' + 'n'.repeat(40), SECRET = 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6', PHONE_ID = '5550009991', WABA = '771100';
const G = { sent: [], fail: false };
let S, GS, own, rec, nut, other, RES, PAT, V1, V2, LINK, DL;
const listen = h => new Promise(res => { const s = http.createServer(h); s.listen(0, () => res(s)); s.unref(); });
const body = req => new Promise(r => { let b = ''; req.on('data', c => { b += c; }); req.on('end', () => r(b)); });
async function graph(req, r) {
  const b = await body(req); r.setHeader('content-type', 'application/json');
  if (req.method === 'GET' && req.url.startsWith(`/${PHONE_ID}?`)) return r.end(JSON.stringify({ verified_name: 'Nutri', display_phone_number: '+55 11 90000-0000' }));
  if (req.method === 'POST' && req.url === `/${WABA}/subscribed_apps`) return r.end(JSON.stringify({ success: true }));
  if (req.method === 'POST' && req.url === `/${PHONE_ID}/messages`) {
    if (G.fail) { r.statusCode = 400; return r.end(JSON.stringify({ error: { message: 'Re-engagement message: fora da janela de 24h' } })); }
    G.sent.push(JSON.parse(b)); return r.end(JSON.stringify({ messages: [{ id: 'wamid.N' + G.sent.length }] }));
  }
  r.statusCode = 404; r.end('{}');
}
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });
const day = (n = 0) => new Date(Date.now() - 3 * 36e5 + n * 864e5).toISOString().slice(0, 10);
async function invite(role, email, name) {
  const roles = (await own.get('/team')).data.roles, inv = await own.post('/invites', { email, roleId: roles.find(r => r.key === role).id });
  const c = client(S.base); await signup(c, name, email, null, { invite: inv.data.link.split('#convite/')[1] }); return c;
}
const uid = async c => (await c.get('/bootstrap')).data.user.id;
const pub = async p => { const r = await fetch(S.base + p); return { status: r.status, type: r.headers.get('content-type'), buf: Buffer.from(await r.arrayBuffer()) }; };
const WEEK = ['Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado', 'Domingo'];
const plan = (tag, subsLast = true) => ({ title: `Plano ${tag} (fictício)`, guidance: 'Beber água ao longo do dia.', days: WEEK.map((d, i) => ({ label: d, meals: [
  { name: 'Café da manhã', time: '07:00', items: [{ food: `Pão integral ${tag}`, portion: '2 fatias' }, { food: 'Café sem açúcar', portion: '1 xícara' }] },
  { name: 'Almoço', time: '12:00', items: [{ food: 'Arroz integral', portion: '4 colheres' }, { food: 'Feijão', portion: '1 concha' }] },
  { name: 'Ceia', time: '21:00', items: [{ food: `Iogurte natural dia ${i + 1}`, portion: '1 pote' }], substitutions: subsLast ? [{ food: `Leite desnatado dia ${i + 1}`, portion: '200 ml' }, { food: 'Kefir', portion: '170 g' }] : [] }] })) });

before(async () => {
  GS = await listen(graph);
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'enterprise', WA_GRAPH_URL: `http://localhost:${GS.address().port}`, WA_VERIFY_TOKEN: 'v' });
  own = client(S.base);
  await signup(own, 'Dona Nutri', 'dona@nutri.com', 'Nutri Vida (fictícia)');
  for (const m of ['health', 'finance', 'inbox']) assert.equal((await own.post(`/modules/${m}/toggle`, { enabled: true, withDependencies: true })).status, 200);
  rec = await invite('reception', 'rec@nutri.com', 'Recepção');
  nut = await invite('professional', 'nut@nutri.com', 'Nutri. Ana');
  other = client(S.base); await signup(other, 'Outra', 'outra@nutri.com', 'Outra Nutri (fictícia)');
  assert.equal((await other.post('/modules/health/toggle', { enabled: true, withDependencies: true })).status, 200);
  RES = (await own.post('/schedule/resources', { kind: 'professional', name: 'Nutri. Ana', user_id: await uid(nut) })).data.id;
  const a = (await rec.post('/schedule/appointments', { resource_id: RES, date: day(0), time: '22:00', duration_min: 30, force: true, new_customer: { name: 'Paciente Nutri (fictício)', phone: '11988887777' } })).data.ids[0];
  PAT = (await rec.post('/health/patients', { customer_id: (await own.get('/schedule/appointments/' + a)).data.customer_id })).data.id;
  await rec.post(`/health/patients/${PAT}/consent`, { signer_name: 'Paciente Nutri', accepted: true });
});
after(() => { S && S.stop(); GS && GS.close(); });

test('avaliação com medidas (valor, unidade, data, autor); recepção não lê', async () => {
  assert.equal((await rec.post(`/nutrition/patients/${PAT}/evaluations`, { measures: [{ kind: 'weight', value: 70 }] })).status, 403);
  assert.equal((await nut.post(`/nutrition/patients/${PAT}/evaluations`, { measures: [{ kind: 'weight', value: 'abc' }] })).status, 400);
  const e = await nut.post(`/nutrition/patients/${PAT}/evaluations`, { date: day(0), measures: [{ kind: 'weight', value: '72,4' }, { kind: 'height', value: 168 }, { kind: 'waist', value: 82 }, { kind: 'other', label: 'Glicemia', value: 92, unit: 'mg/dL' }], notes: 'Relata fome à noite (fictício)' });
  assert.equal(e.status, 200, JSON.stringify(e.data));
  const N = (await nut.get(`/nutrition/patients/${PAT}`)).data, ev = N.evaluations[0];
  assert.equal(ev.measures.length, 4); assert.deepEqual(ev.measures[0], { kind: 'weight', label: null, value: 72.4, unit: 'kg' }); assert.equal(ev.measures[3].unit, 'mg/dL');
  assert.equal(ev.author, 'Nutri. Ana'); assert.equal(ev.date, day(0)); assert.equal(ev.notes, 'Relata fome à noite (fictício)');
  assert.equal((await rec.get(`/nutrition/patients/${PAT}`)).status, 403);
});

test('paciente só vê a versão liberada; publicar a segunda mantém a primeira no histórico', async () => {
  assert.equal((await rec.post(`/nutrition/patients/${PAT}/plans`, plan('A'))).status, 403, 'recepção não edita plano');
  V1 = (await nut.post(`/nutrition/patients/${PAT}/plans`, plan('A'))).data.id;
  assert.equal((await nut.post(`/nutrition/patients/${PAT}/plans`, plan('X'))).status, 409, 'um rascunho por vez');
  assert.equal((await nut.post(`/nutrition/plans/${V1}/publish`, {})).status, 200);
  LINK = (await rec.post(`/nutrition/patients/${PAT}/link`, {})).data.link; const tk = LINK.split('/plano/')[1];
  // segunda versão em rascunho: o paciente continua vendo a primeira
  V2 = (await nut.post(`/nutrition/plans/${V1}/copy`)).data.id;
  const p2 = plan('B'); assert.equal((await nut.put(`/nutrition/plans/${V2}`, p2)).status, 200);
  assert.equal((await nut.put(`/nutrition/plans/${V1}`, plan('Z'))).status, 409, 'versão liberada não muda');
  let P = JSON.parse((await pub('/api/public/plano/' + tk)).buf.toString());
  assert.equal(P.plan.version, 1); assert.equal(P.plan.days[0].meals[0].items[0].food, 'Pão integral A'); assert.ok(!JSON.stringify(P).includes('Pão integral B'), 'rascunho invisível ao paciente');
  assert.equal((await pub(`/plano/${tk}`)).status, 200, 'página do paciente');
  // publicar a segunda: o paciente passa a ver a v2; a v1 fica no histórico profissional
  assert.equal((await nut.post(`/nutrition/plans/${V2}/publish`, {})).status, 200);
  assert.equal((await nut.post(`/nutrition/plans/${V2}/publish`, {})).data.already, true, 'publicar de novo não duplica');
  P = JSON.parse((await pub('/api/public/plano/' + tk)).buf.toString()); assert.equal(P.plan.version, 2); assert.equal(P.plan.days[0].meals[0].items[0].food, 'Pão integral B');
  const N = (await nut.get(`/nutrition/patients/${PAT}`)).data;
  assert.deepEqual(N.versions.map(v => [v.version, v.status]), [[2, 'published'], [1, 'superseded']]); assert.equal(N.versions[1].content.days[0].meals[0].items[0].food, 'Pão integral A');
  assert.ok(N.versions[0].published_by === 'Nutri. Ana' && N.versions[0].published_at, 'autor e data de publicação');
  assert.equal((await nut.post(`/nutrition/plans/${V1}/publish`, {})).status, 409, 'versão substituída não volta');
});

test('PDF de 7 dias com substituições na última refeição; entrega com erro repetida sem publicar outra versão', async () => {
  const K = (await nut.get(`/nutrition/plans/${V2}/pdf?check=1`)).data;
  assert.equal(K.ok, true); assert.deepEqual(K.expected, { days: 7, meals: 21, substitutions: 14 }); assert.deepEqual(K.found, K.expected);
  const r = await fetch(S.base + `/api/v1/nutrition/plans/${V2}/pdf`, { headers: { cookie: nut.cookie() } }), L = PDF.textOf(Buffer.from(await r.arrayBuffer())).map(l => l.trim());
  for (const d of WEEK) assert.ok(L.includes(d.toUpperCase()), 'dia ' + d);
  for (let i = 1; i <= 7; i++) assert.ok(L.includes(`* Leite desnatado dia ${i} (200 ml)`), 'substituição do dia ' + i);
  assert.ok(L.filter(l => l === 'Ceia · 21:00').length === 7, 'última refeição nos 7 dias');
  const pp = await pub(`/api/public/plano/${LINK.split('/plano/')[1]}/pdf`); assert.equal(pp.status, 200); assert.equal(pp.type, 'application/pdf');
  assert.ok(PDF.textOf(pp.buf).join('\n').includes('versão 2'), 'paciente baixa a versão liberada');
  // sem WhatsApp conectado: entrega fica pendente (manual) e mostra o motivo
  let d = (await nut.post(`/nutrition/plans/${V2}/deliver`)).data;
  assert.equal(d.status, 'pending'); assert.equal(d.channel, 'manual'); assert.match(d.last_error, /WhatsApp não conectado/); DL = d.id;
  // conecta o WhatsApp; a Meta recusa (fora da janela) → erro identificado
  assert.equal((await own.post('/inbox/channels', { name: 'Nutri', phone_number_id: PHONE_ID, waba_id: WABA, access_token: TOKEN, app_secret: SECRET })).status, 200);
  G.fail = true; d = (await rec.post(`/nutrition/deliveries/${DL}/retry`)).data;
  assert.equal(d.status, 'error'); assert.match(d.last_error, /janela de 24h/); assert.equal(d.attempts, 2);
  // repetir: envia a mesma versão, sem publicar outra
  G.fail = false; d = (await rec.post(`/nutrition/deliveries/${DL}/retry`)).data;
  assert.equal(d.status, 'sent'); assert.equal(d.version, 2); assert.equal(d.attempts, 3); assert.equal(G.sent.length, 1);
  assert.match(G.sent[0].text.body, /versão 2/); assert.ok(G.sent[0].text.body.includes(LINK.split('/plano/')[1]), 'mensagem leva o link do plano');
  assert.equal((await rec.post(`/nutrition/deliveries/${DL}/retry`)).data.already, true, 'enviada não reenvia');
  const N = (await nut.get(`/nutrition/patients/${PAT}`)).data; assert.equal(N.versions.length, 2, 'nenhuma versão nova');
  assert.equal(N.deliveries.length, 1);
});

test('indicador de retornos realizados ÷ previstos e Painel Hoje', async () => {
  const r1 = (await rec.post(`/health/patients/${PAT}/returns`, { due_date: day(0), reason: 'Retorno (fictício)' })).data.id;
  let T = (await rec.get('/nutrition/today')).data;
  assert.equal(T.indicator.expected, 1); assert.equal(T.indicator.done, 0); assert.equal(T.indicator.pct, 0);
  assert.ok(T.returns.some(x => x.id === r1)); assert.ok(T.visits.length >= 1); assert.equal(T.drafts.length, 0);
  await rec.post(`/health/returns/${r1}/status`, { status: 'done' });
  const I = (await rec.get(`/nutrition/returns?from=${day(-1)}&to=${day(1)}`)).data; assert.equal(I.pct, 100); assert.equal(I.rows[0].patient_id, PAT);
  assert.equal((await rec.get('/nutrition/returns?from=2001-01-01&to=2001-01-31')).data.pct, null, 'sem base no período');
  await nut.post(`/nutrition/plans/${V2}/copy`); T = (await rec.get('/nutrition/today')).data;
  assert.equal(T.drafts.length, 1, 'plano aguardando liberação'); assert.ok(!JSON.stringify(T.drafts).includes('Pão integral'), 'sem conteúdo do plano para a recepção');
});

test('isolamento: outra empresa não acessa ficha, plano, PDF nem entrega; link revogado deixa de abrir', async () => {
  assert.notEqual((await other.get(`/nutrition/patients/${PAT}`)).status, 200);
  assert.notEqual((await other.put(`/nutrition/plans/${V2}`, plan('X'))).status, 200);
  assert.notEqual((await fetch(S.base + `/api/v1/nutrition/plans/${V2}/pdf`, { headers: { cookie: other.cookie() } })).status, 200);
  assert.notEqual((await other.post(`/nutrition/deliveries/${DL}/retry`)).status, 200);
  assert.notEqual((await other.post(`/nutrition/patients/${PAT}/link`, {})).status, 200);
  assert.equal((await other.get('/nutrition/today')).data.drafts.length, 0);
  assert.equal((await rec.post(`/nutrition/patients/${PAT}/link`, { revoke: true })).status, 200);
  assert.equal((await pub('/api/public/plano/' + LINK.split('/plano/')[1])).status, 404);
  assert.equal((await pub('/api/public/plano/' + 'x'.repeat(32))).status, 404);
});

test('perfil Nutricionista v2', async () => {
  const c = client(S.base); await signup(c, 'Nova', 'nova@nutri.com', 'Nutri Nova (fictícia)');
  const o = (await c.get('/onboarding/options')).data.segments.find(s => s.key === 'nutricao');
  assert.equal(o.name, 'Nutricionista'); assert.equal(o.version, 2); assert.equal(o.home, 'saude?aba=hoje');
  assert.equal((await c.post('/onboarding/complete', { name: 'Nutri Nova (fictícia)', segment: 'nutricao', team_mode: 'solo', theme: 'clinic-minimal', colorMode: 'light', modules: ['schedule', 'health', 'finance'] })).status, 200);
  assert.equal((await c.get('/health/setup')).data.profile, 'nutricao');
});
