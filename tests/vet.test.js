'use strict';
// Perfil Veterinário: dois cães do mesmo tutor com históricos separados; vacina de Lua gera lembrete só de Lua;
// check-in pelo atendente, registro e assinatura pelo veterinário; rascunho protegido preso ao pet certo durante queda
// de conexão; exportação por animal com eventos e anexos; retornos em atraso por animal; link do tutor só com
// documentos liberados; papéis e isolamento entre empresas. Dados fictícios só neste teste local.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let S, own, rec, vet, other, TUTOR, LUA, THOR, V1, V2, RL, RT, ATT, TLINK;
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });
const day = (n = 0) => new Date(Date.now() - 3 * 36e5 + n * 864e5).toISOString().slice(0, 10);
async function invite(role, email, name) {
  const roles = (await own.get('/team')).data.roles, inv = await own.post('/invites', { email, roleId: roles.find(r => r.key === role).id });
  const c = client(S.base); await signup(c, name, email, null, { invite: inv.data.link.split('#convite/')[1] }); return c;
}
const pub = async p => { const r = await fetch(S.base + p); return { status: r.status, type: r.headers.get('content-type'), text: await r.text() }; };

before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'enterprise' });
  own = client(S.base);
  await signup(own, 'Dona Vet', 'dona@vet.com', 'Clínica Patas (fictícia)');
  for (const m of ['pet', 'finance', 'schedule']) assert.equal((await own.post(`/modules/${m}/toggle`, { enabled: true, withDependencies: true })).status, 200);
  rec = await invite('reception', 'rec@vet.com', 'Atendente');
  vet = await invite('professional', 'vet@vet.com', 'Dra. Vet');
  other = client(S.base); await signup(other, 'Outra', 'outra@vet.com', 'Outra Clínica (fictícia)');
  assert.equal((await other.post('/modules/pet/toggle', { enabled: true, withDependencies: true })).status, 200);
  TUTOR = (await rec.post('/customers', { name: 'Tutor Teste (fictício)', phone: '11977770000' })).data.id;
  LUA = (await rec.post('/pet/pets', { customer_id: TUTOR, name: 'Lua', species: 'dog', breed: 'SRD' })).data.id;
  THOR = (await rec.post('/pet/pets', { customer_id: TUTOR, name: 'Thor', species: 'dog', breed: 'Labrador' })).data.id;
});
after(() => S && S.stop());

test('check-in pelo atendente; Lua e Thor do mesmo tutor com históricos separados; vacina de Lua só lembra Lua', async () => {
  assert.equal((await rec.put(`/vet/pets/${LUA}/identity`, { identifier: 'CHIP-LUA-001 (fictício)' })).status, 200);
  V1 = (await rec.post('/pet/visits', { pet_id: LUA, title: 'Consulta (fictícia)', scheduled_at: day(0) + 'T09:00' })).data.id;
  V2 = (await rec.post('/pet/visits', { pet_id: THOR, title: 'Consulta (fictícia)', scheduled_at: day(0) + 'T09:30' })).data.id;
  for (const v of [V1, V2]) assert.equal((await rec.post(`/pet/visits/${v}/status`, { status: 'checked_in' })).status, 200);
  // atendente não abre nem cria prontuário
  assert.equal((await rec.post(`/vet/pets/${LUA}/records`, { visit_id: V1 })).status, 403);
  assert.equal((await rec.get(`/vet/pets/${LUA}`)).status, 403);
  assert.equal((await vet.post(`/vet/pets/${THOR}/records`, { visit_id: V1 })).status, 400, 'atendimento de outro animal');
  const r1 = await vet.post(`/vet/pets/${LUA}/records`, { visit_id: V1, complaint: 'Lua: coceira (fictício)' }); assert.equal(r1.status, 200); RL = r1.data.id;
  assert.equal((await vet.post(`/vet/pets/${LUA}/records`, { visit_id: V1 })).data.id, RL, 'reabrir não duplica');
  RT = (await vet.post(`/vet/pets/${THOR}/records`, { visit_id: V2, complaint: 'Thor: check-up (fictício)' })).data.id;
  assert.equal((await rec.get('/pet/visits?date=' + day(0))).data.rows.find(v => v.id === V1).status, 'in_progress');
  assert.equal((await vet.post(`/vet/pets/${LUA}/weights`, { weight_kg: '12,4', date: day(0) })).status, 200);
  assert.equal((await rec.post(`/vet/pets/${THOR}/weights`, { weight_kg: 31 })).status, 200, 'atendente pesa');
  // assinatura com vacina e retorno para Lua
  const sg = await vet.post(`/vet/records/${RL}/sign`, { rev: 0, complaint: 'Lua: coceira (fictício)', diagnosis: 'Dermatite (fictício)', council: 'CRMV-SP 0000', vaccine: { name: 'V10', next_date: day(30) }, return_days: 10, release: true });
  assert.equal(sg.status, 200, JSON.stringify(sg.data)); assert.ok(sg.data.vaccine_id && sg.data.return_id);
  assert.equal((await vet.post(`/vet/records/${RL}/sign`, {})).data.already, true, 'assina uma vez só');
  const L = (await vet.get(`/vet/pets/${LUA}`)).data, T = (await vet.get(`/vet/pets/${THOR}`)).data;
  assert.equal(L.records.length, 1); assert.equal(L.records[0].content.complaint, 'Lua: coceira (fictício)'); assert.equal(L.vaccines.length, 1); assert.equal(L.returns.length, 1); assert.equal(L.weights[0].weight_g, 12400);
  assert.ok(!JSON.stringify(T).includes('Lua: coceira'), 'ficha do Thor sem o histórico da Lua');
  assert.equal(T.vaccines.length, 0, 'Thor sem a vacina da Lua'); assert.equal(T.returns.length, 0); assert.equal(T.weights[0].weight_g, 31000);
  const R = (await rec.get('/pet/reminders?days=60')).data.rows; assert.equal(R.length, 1); assert.equal(R[0].pet_id, LUA);
  assert.equal(L.pet.identifier, 'CHIP-LUA-001 (fictício)'); assert.equal(L.siblings[0].name, 'Thor');
  assert.equal((await rec.get('/pet/visits?date=' + day(0))).data.rows.find(v => v.id === V1).status, 'ready');
});

test('queda de conexão: o rascunho recuperável continua preso ao pet correto', async () => {
  let s = await vet.put(`/vet/records/${RT}`, { autosave: true, rev: 0, pet_id: THOR, exam: 'Thor: ausculta normal (fictício)' });
  assert.equal(s.status, 200); assert.equal(s.data.rev, 1); assert.equal(s.data.pet_id, THOR); assert.ok(s.data.saved_at);
  s = await vet.put(`/vet/records/${RT}`, { autosave: true, rev: 1, pet_id: LUA, exam: 'texto trocado de animal' });
  assert.equal(s.status, 409, 'texto aberto na ficha da Lua não entra no rascunho do Thor');
  s = await vet.put(`/vet/records/${RT}`, { autosave: true, rev: 0, pet_id: THOR, exam: 'versão antiga' });
  assert.equal(s.status, 409); assert.equal(s.data.conflict, true); assert.equal(s.data.pet_id, THOR); assert.equal(s.data.content.exam, 'Thor: ausculta normal (fictício)');
  const g = (await vet.get(`/vet/records/${RT}`)).data; assert.equal(g.pet.id, THOR); assert.equal(g.status, 'draft'); assert.equal(g.rev, 1);
  assert.equal((await own.get(`/vet/records/${RT}`)).status, 403, 'rascunho só de quem atende');
  const T = (await vet.get('/vet/today')).data; assert.ok(T.drafts.some(d => d.id === RT && d.pet_id === THOR));
  assert.equal((await rec.get('/vet/today')).data.drafts, null, 'atendente vê só a contagem'); assert.ok((await rec.get('/vet/today')).data.drafts_count >= 1);
  assert.equal((await vet.post(`/vet/records/${RT}/sign`, { pet_id: LUA })).status, 409, 'não assina no pet errado');
  assert.equal((await vet.post(`/vet/records/${RT}/sign`, { rev: 1, pet_id: THOR })).status, 200);
});

test('exportação por animal com eventos e anexos', async () => {
  ATT = (await vet.post(`/vet/pets/${LUA}/attachments`, { data: PNG, name: 'Raio-X Lua (fictício)', record_id: RL })).data.id;
  assert.equal((await vet.post(`/vet/pets/${THOR}/attachments`, { data: PNG, record_id: RL })).status, 400, 'anexo em registro de outro animal');
  assert.equal((await rec.get(`/vet/pets/${LUA}/export`)).status, 403);
  const ex = async id => JSON.parse(await (await fetch(S.base + `/api/v1/vet/pets/${id}/export`, { headers: { cookie: vet.cookie() } })).text());
  const XL = await ex(LUA), XT = await ex(THOR);
  assert.equal(XL.pet.name, 'Lua'); assert.equal(XL.pet.tutor, 'Tutor Teste (fictício)'); assert.equal(XL.pet.identifier, 'CHIP-LUA-001 (fictício)');
  assert.deepEqual(XL.manifest.counts, { events: 4, records: 1, weights: 1, vaccines: 1, returns: 1, attachments: 1 });
  assert.equal(XL.attachments[0].data, PNG); assert.equal(XL.manifest.attachments[0].sha256, XL.attachments[0].sha256);
  assert.deepEqual(XT.manifest.counts, { events: 2, records: 1, weights: 1, vaccines: 0, returns: 0, attachments: 0 });
  assert.ok(!JSON.stringify(XT).includes('Lua'), 'exportação do Thor sem dados da Lua');
  assert.ok((await own.get('/audit')).data.rows.some(a => a.action === 'clinical_export' && a.entity === 'vet_chart'));
});

test('retornos em atraso por animal (sem base no período) e Painel Hoje', async () => {
  const E = (await rec.get('/vet/late-returns?from=2001-01-01&to=2001-01-31')).data; assert.equal(E.pct, null, 'sem base no período');
  let I = (await rec.get(`/vet/late-returns?from=${day(-30)}&to=${day(30)}`)).data; assert.equal(I.animals, 1); assert.equal(I.late_animals, 0); assert.equal(I.pct, 0);
  // retorno vencido do Thor (programado no passado)
  const rr = await vet.post(`/vet/pets/${THOR}/records`, { kind: 'note', complaint: 'Retorno antigo (fictício)' });
  await vet.post(`/vet/records/${rr.data.id}/sign`, { return_days: 1 });
  const db = new (require('node:sqlite').DatabaseSync)(require('node:path').join(S.dir, 'bout-one.db'));
  db.prepare("UPDATE vet_returns SET due_date=? WHERE pet_id=? AND record_id=?").run(day(-3), THOR, rr.data.id); db.close();
  I = (await rec.get(`/vet/late-returns?from=${day(-30)}&to=${day(30)}`)).data;
  assert.equal(I.animals, 2); assert.equal(I.late_animals, 1); assert.equal(I.pct, 50); assert.equal(I.rows[0].pet_id, THOR); assert.equal(I.rows[0].oldest_late, day(-3));
  const T = (await rec.get('/vet/today')).data; assert.ok(T.returns.some(x => x.pet_id === THOR && x.late)); assert.ok(T.visits.length >= 2); assert.ok(T.vaccines.length === 0 || T.vaccines.every(v => v.pet_id === LUA));
});

test('link do tutor: só documentos liberados; papéis e isolamento', async () => {
  const lk = await rec.post(`/vet/tutors/${TUTOR}/link`, {}); assert.equal(lk.status, 200); TLINK = lk.data.link.split('/tutor/')[1];
  const P = JSON.parse((await pub('/api/public/tutor/' + TLINK)).text);
  const lua = P.pets.find(p => p.name === 'Lua'), thor = P.pets.find(p => p.name === 'Thor');
  assert.equal(lua.documents.length, 1, 'Lua: documento liberado'); assert.equal(thor.documents.length, 0, 'Thor: nada liberado');
  assert.equal(lua.vaccines[0].name, 'V10'); assert.ok(!JSON.stringify(P).includes('Thor: ausculta'), 'sem conteúdo não liberado');
  const doc = await pub(`/api/public/tutor/${TLINK}/doc/${RL}`); assert.equal(doc.status, 200); assert.equal(doc.type, 'application/pdf');
  assert.equal((await pub(`/api/public/tutor/${TLINK}/doc/${RT}`)).status, 404, 'documento não liberado');
  assert.equal((await pub(`/tutor/${TLINK}`)).status, 200);
  // outra empresa
  assert.notEqual((await other.get(`/vet/pets/${LUA}`)).status, 200);
  assert.notEqual((await other.get(`/vet/records/${RL}`)).status, 200);
  assert.notEqual((await other.get(`/vet/attachments/${ATT}`)).status, 200);
  assert.notEqual((await fetch(S.base + `/api/v1/vet/pets/${LUA}/export`, { headers: { cookie: other.cookie() } })).status, 200);
  assert.notEqual((await other.post(`/vet/tutors/${TUTOR}/link`, {})).status, 200);
  assert.equal((await other.get('/vet/today')).data.visits.length, 0);
  assert.equal((await rec.get(`/vet/attachments/${ATT}`)).status, 403, 'atendente não abre anexo');
  await rec.post(`/vet/tutors/${TUTOR}/link`, { revoke: true }); assert.equal((await pub('/api/public/tutor/' + TLINK)).status, 404);
});

test('perfil Veterinário abre no Painel Hoje do BOUT Pet', async () => {
  const c = client(S.base); await signup(c, 'Nova', 'nova@vet.com', 'Vet Nova (fictícia)');
  const o = (await c.get('/onboarding/options')).data.segments.find(s => s.key === 'veterinaria');
  assert.equal(o.name, 'Veterinário'); assert.equal(o.status, 'available'); assert.equal(o.home, 'pet?aba=hoje'); assert.equal(o.home_module, 'pet');
  assert.equal((await c.post('/onboarding/complete', { name: 'Vet Nova (fictícia)', segment: 'veterinaria', team_mode: 'solo', theme: 'clinic-minimal', colorMode: 'light', modules: ['pet', 'schedule', 'finance'] })).status, 200);
  assert.equal((await c.get('/profiles')).data.current.key, 'veterinaria');
  assert.ok((await c.get('/bootstrap')).data.permissions.includes('pet.clinical'), 'dono tem o prontuário animal');
});
