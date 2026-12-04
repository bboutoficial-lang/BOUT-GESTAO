'use strict';
// Perfil Dentista: achado por dente/dentição/face, orçamento versionado com aceite por item, aprovar 2 de 3 agenda só
// os 2, concluir um mantém o vínculo com o dente e deixa o outro pendente, exportação com manifesto (2 faces do mesmo
// dente + 1 anexo) reaberta e validada, indicador aprovado ÷ proposto na mesma safra, papéis e isolamento.
// Dados fictícios só neste teste local.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let S, own, rec, prof, fin, other, RES, CUST, PAT, PLAN, ITEMS, FIND, PHOTO;
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });
const day = (n = 0) => new Date(Date.now() - 3 * 36e5 + n * 864e5).toISOString().slice(0, 10);
async function invite(role, email, name) {
  const roles = (await own.get('/team')).data.roles, inv = await own.post('/invites', { email, roleId: roles.find(r => r.key === role).id });
  const c = client(S.base); await signup(c, name, email, null, { invite: inv.data.link.split('#convite/')[1] }); return c;
}
const uid = async c => (await c.get('/bootstrap')).data.user.id;
const raw = async (c, path) => { const r = await fetch(S.base + '/api/v1' + path, { headers: { cookie: c.cookie() } }); return { status: r.status, type: r.headers.get('content-type'), text: await r.text() }; };

before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'enterprise' });
  own = client(S.base);
  await signup(own, 'Dona Odonto', 'dona@odonto.com', 'Clínica Sorriso (fictícia)');
  for (const m of ['health', 'finance']) assert.equal((await own.post(`/modules/${m}/toggle`, { enabled: true, withDependencies: true })).status, 200);
  rec = await invite('reception', 'rec@odonto.com', 'Recepção');
  prof = await invite('professional', 'dent@odonto.com', 'Dra. Dente');
  fin = await invite('finance', 'fin@odonto.com', 'Financeiro');
  other = client(S.base); await signup(other, 'Outra', 'outra@odonto.com', 'Outra Clínica (fictícia)');
  assert.equal((await other.post('/modules/health/toggle', { enabled: true, withDependencies: true })).status, 200);
  RES = (await own.post('/schedule/resources', { kind: 'professional', name: 'Dra. Dente', user_id: await uid(prof) })).data.id;
  const a = (await rec.post('/schedule/appointments', { resource_id: RES, date: day(-1), time: '09:00', duration_min: 60, force: true, new_customer: { name: 'Paciente Sorriso (fictício)', phone: '11922221111' } })).data.ids[0];
  CUST = (await own.get('/schedule/appointments/' + a)).data.customer_id;
  PAT = (await rec.post('/health/patients', { customer_id: CUST })).data.id;
  await rec.post('/health/sessions', { appointment_id: a, status: 'attended' });
  await rec.post(`/health/patients/${PAT}/consent`, { signer_name: 'Paciente Sorriso', accepted: true });
});
after(() => S && S.stop());

test('dentista registra achados por dente, dentição e face; recepção não altera nem lê o odontograma', async () => {
  assert.equal((await rec.post(`/dental/patients/${PAT}/findings`, { tooth: 16, faces: ['O'], condition: 'caries' })).status, 403);
  assert.equal((await rec.get(`/dental/patients/${PAT}/odontogram`)).status, 403);
  assert.equal((await prof.post(`/dental/patients/${PAT}/findings`, { tooth: 19, condition: 'caries' })).status, 400, 'dente inexistente');
  assert.equal((await prof.post(`/dental/patients/${PAT}/findings`, { tooth: 16, face: 'X', condition: 'caries' })).status, 400, 'face inválida');
  const f = await prof.post(`/dental/patients/${PAT}/findings`, { tooth: 16, faces: ['O', 'M'], condition: 'caries', notes: 'Cárie oclusal e mesial (fictício)' });
  assert.equal(f.status, 200); assert.equal(f.data.ids.length, 2, 'duas faces do mesmo dente');
  assert.equal((await prof.post(`/dental/patients/${PAT}/findings`, { tooth: 55, condition: 'extraction' })).status, 200, 'decíduo');
  assert.equal((await prof.post(`/dental/patients/${PAT}/findings`, { tooth: 36, faces: ['D'], condition: 'fracture' })).status, 200);
  const O = (await prof.get(`/dental/patients/${PAT}/odontogram`)).data;
  assert.equal(O.findings.length, 4);
  const t16 = O.findings.filter(x => x.tooth === 16); assert.deepEqual(t16.map(x => x.face).sort(), ['M', 'O']);
  assert.equal(O.findings.find(x => x.tooth === 55).dentition, 'deciduous'); assert.equal(t16[0].dentition, 'permanent');
  assert.equal(t16[0].notes, 'Cárie oclusal e mesial (fictício)');
  FIND = O.findings;
});

test('aprovar 2 de 3 agenda só os 2; concluir um preserva o dente e mantém o outro pendente', async () => {
  const f16o = FIND.find(x => x.tooth === 16 && x.face === 'O'), f16m = FIND.find(x => x.tooth === 16 && x.face === 'M'), f36 = FIND.find(x => x.tooth === 36);
  const items = [{ finding_id: f16o.id, procedure: 'Restauração resina (fictício)', price_cents: 25050 }, { finding_id: f16m.id, procedure: 'Restauração resina (fictício)', price_cents: 20000 }, { finding_id: f36.id, procedure: 'Coroa (fictício)', price_cents: 150000 }];
  assert.equal((await rec.post(`/dental/patients/${PAT}/plans`, { title: 'X', items })).status, 403, 'recepção não monta plano');
  const p = await prof.post(`/dental/patients/${PAT}/plans`, { title: 'Plano inicial (fictício)', items });
  assert.equal(p.status, 200); PLAN = p.data.id;
  assert.equal((await rec.post(`/dental/plans/${PLAN}/accept`, { version: 1, approve: [], signer_name: 'Paciente' })).status, 409, 'precisa apresentar antes');
  assert.equal((await prof.post(`/dental/plans/${PLAN}/send`)).status, 200);
  // nova versão depois de apresentado: a 1 fica no histórico e o aceite exige a versão vigente
  items[2].price_cents = 140000;
  assert.equal((await prof.put(`/dental/plans/${PLAN}`, { title: 'Plano inicial (fictício)', items })).data.version, 2);
  assert.equal((await prof.post(`/dental/plans/${PLAN}/send`)).status, 200);
  let P = (await rec.get(`/dental/plans/${PLAN}`)).data;
  assert.equal(P.versions.length, 2); assert.equal(P.current.version, 2); assert.equal(P.current.total_cents, 25050 + 20000 + 140000);
  ITEMS = P.current.items;
  const v1items = P.versions.find(v => v.version === 1).items;
  assert.equal((await rec.post(`/dental/plans/${PLAN}/accept`, { version: 1, approve: [v1items[0].id], signer_name: 'Paciente Sorriso' })).status, 409, 'versão antiga');
  assert.equal((await rec.post(`/dental/plans/${PLAN}/accept`, { version: 2, approve: [v1items[0].id], signer_name: 'Paciente Sorriso' })).status, 400, 'item de outra versão');
  const ac = await rec.post(`/dental/plans/${PLAN}/accept`, { version: 2, approve: [ITEMS[0].id, ITEMS[1].id], signer_name: 'Paciente Sorriso (fictício)' });
  assert.equal(ac.status, 200); assert.equal(ac.data.approved, 2); assert.equal(ac.data.declined, 1);
  assert.equal((await rec.post(`/dental/plans/${PLAN}/accept`, { version: 2, approve: [ITEMS[2].id], signer_name: 'X' })).status, 409, 'não decide duas vezes');
  assert.equal((await rec.post(`/dental/plans/${PLAN}/schedule`, { resource_id: RES, date: day(3), time: '10:00', duration_min: 40, item_ids: [ITEMS[2].id] })).status, 409, 'item não aprovado não entra na agenda');
  const sc = await rec.post(`/dental/plans/${PLAN}/schedule`, { resource_id: RES, date: day(3), time: '10:00', duration_min: 40 });
  assert.equal(sc.status, 200, JSON.stringify(sc.data)); assert.equal(sc.data.appointment_ids.length, 2, 'agenda só os dois aprovados');
  const ap = await Promise.all(sc.data.appointment_ids.map(id => rec.get('/schedule/appointments/' + id).then(r => r.data)));
  assert.deepEqual(ap.map(a => a.starts_at.slice(11, 16)), ['10:00', '10:40']); assert.ok(ap.every(a => a.customer_id === CUST));
  assert.equal((await rec.post(`/dental/plans/${PLAN}/schedule`, { resource_id: RES, date: day(3), time: '10:00' })).status, 409, 'nada mais a agendar');
  P = (await rec.get(`/dental/plans/${PLAN}`)).data;
  assert.deepEqual(P.current.items.map(i => i.status), ['scheduled', 'scheduled', 'declined']);
  // concluir o primeiro
  assert.equal((await rec.post(`/dental/items/${ITEMS[0].id}/done`)).status, 403, 'recepção não conclui procedimento');
  assert.equal((await prof.post(`/dental/items/${ITEMS[2].id}/done`)).status, 409, 'não aprovado não é concluído');
  assert.equal((await prof.post(`/dental/items/${ITEMS[0].id}/done`)).status, 200);
  assert.equal((await prof.post(`/dental/items/${ITEMS[0].id}/done`)).status, 409, 'não conclui duas vezes');
  P = (await rec.get(`/dental/plans/${PLAN}`)).data;
  const done = P.current.items[0], pend = P.current.items[1];
  assert.equal(done.status, 'done'); assert.equal(done.tooth, 16); assert.equal(done.face, 'O'); assert.equal(done.finding_id, ITEMS[0].finding_id, 'vínculo com o dente');
  assert.equal(pend.status, 'scheduled', 'o outro continua pendente'); assert.equal(P.status, 'decided');
  const O = (await prof.get(`/dental/patients/${PAT}/odontogram`)).data;
  assert.equal(O.findings.find(f => f.id === ITEMS[0].finding_id).status, 'treated'); assert.equal(O.findings.find(f => f.id === ITEMS[1].finding_id).status, 'active');
  assert.equal((await rec.get('/schedule/appointments/' + sc.data.appointment_ids[0])).data.status, 'done');
  const T = (await rec.get('/dental/today')).data;
  assert.ok(T.open.some(i => i.id === ITEMS[1].id) && !T.open.some(i => i.id === ITEMS[0].id), 'procedimentos em aberto');
});

test('indicador aprovado ÷ proposto na mesma safra; sem orçamento enviado = sem base', async () => {
  const I = (await rec.get(`/dental/indicator?from=${day(-1)}&to=${day(0)}`)).data;
  assert.equal(I.plans, 1); assert.equal(I.proposed_cents, 185050); assert.equal(I.approved_cents, 45050);
  assert.equal(I.pct, Math.round(45050 / 185050 * 1000) / 10); assert.equal(I.rows[0].id, PLAN);
  assert.equal((await rec.get('/dental/indicator?from=2001-01-01&to=2001-01-31')).data.pct, null, 'sem base no período');
  assert.equal((await other.get('/dental/indicator')).data.plans, 0);
  // plano apresentado e ainda sem decisão aparece em aprovações pendentes
  const p2 = (await prof.post(`/dental/patients/${PAT}/plans`, { title: 'Clareamento (fictício)', items: [{ procedure: 'Clareamento', price_cents: 80000 }] })).data.id;
  await prof.post(`/dental/plans/${p2}/send`);
  const T = (await rec.get('/dental/today')).data; assert.ok(T.approvals.some(a => a.id === p2));
  assert.equal(T.indicator.plans >= 1, true);
});

test('exportação: 2 faces do mesmo dente e 1 anexo; reabrir e validar antes de migrar', async () => {
  PHOTO = (await prof.post(`/health/patients/${PAT}/photos`, { photo: PNG, kind: 'other' })).data.id;
  assert.equal((await rec.get(`/dental/patients/${PAT}/export`)).status, 403, 'recepção não exporta');
  const r = await raw(prof, `/dental/patients/${PAT}/export`);
  assert.equal(r.status, 200); assert.match(r.type, /application\/json/);
  const X = JSON.parse(r.text);   // "reabrir o arquivo"
  assert.equal(X.patient.name, 'Paciente Sorriso (fictício)'); assert.equal(X.manifest.patient.id, PAT);
  const t16 = X.findings.filter(f => f.tooth === 16); assert.deepEqual(t16.map(f => f.face).sort(), ['M', 'O']);
  const procs = X.plans.flatMap(p => p.versions.flatMap(v => v.items)).map(i => i.procedure);
  assert.ok(procs.includes('Restauração resina (fictício)') && procs.includes('Coroa (fictício)'));
  assert.equal(X.attachments.length, 1); assert.equal(X.manifest.counts.attachments, 1); assert.equal(X.attachments[0].data, PNG);
  assert.equal(X.manifest.counts.faces, 3); assert.equal(X.manifest.counts.teeth, 3);
  const V = (await prof.post('/dental/export/validate', X)).data;
  assert.equal(V.ok, true, JSON.stringify(V.checks.filter(c => !c.ok))); assert.equal(V.patient, 'Paciente Sorriso (fictício)');
  // arquivo alterado: a validação aponta o problema
  const bad = JSON.parse(r.text); bad.attachments = []; const B = (await prof.post('/dental/export/validate', bad)).data;
  assert.equal(B.ok, false); assert.ok(B.checks.some(c => !c.ok && c.name === 'Contagem: attachments'));
  const bad2 = JSON.parse(r.text); bad2.findings[0].face = 'V'; assert.equal((await prof.post('/dental/export/validate', bad2)).data.ok, false, 'conteúdo alterado');
  assert.equal((await rec.post('/dental/export/validate', X)).status, 403);
  assert.ok((await own.get('/audit')).data.rows.some(a => a.action === 'clinical_export' && a.entity === 'dnt_odontogram'));
});

test('isolamento: outra empresa não acessa registro, anexo, plano nem exportação', async () => {
  assert.notEqual((await other.get(`/dental/patients/${PAT}/odontogram`)).status, 200);
  assert.notEqual((await other.get(`/dental/plans/${PLAN}`)).status, 200);
  assert.notEqual((await other.get('/health/photos/' + PHOTO)).status, 200);
  assert.notEqual((await raw(other, `/dental/patients/${PAT}/export`)).status, 200);
  assert.notEqual((await other.post(`/dental/plans/${PLAN}/accept`, { version: 2, approve: [], signer_name: 'X' })).status, 200);
  assert.notEqual((await other.post(`/dental/items/${ITEMS[1].id}/done`)).status, 200);
  assert.notEqual((await other.post(`/dental/findings/${FIND[0].id}/archive`)).status, 200);
  assert.equal((await fin.get(`/dental/patients/${PAT}/odontogram`)).status, 403, 'financeiro não lê odontograma');
});

test('perfil Dentista v2 abre no Painel Hoje', async () => {
  const c = client(S.base); await signup(c, 'Nova', 'nova@odonto.com', 'Odonto Nova (fictícia)');
  const o = (await c.get('/onboarding/options')).data.segments.find(s => s.key === 'odontologia');
  assert.equal(o.name, 'Dentista'); assert.equal(o.version, 2); assert.equal(o.home, 'saude?aba=hoje');
  assert.equal((await c.post('/onboarding/complete', { name: 'Odonto Nova (fictícia)', segment: 'odontologia', team_mode: 'team', theme: 'clinic-minimal', colorMode: 'light', modules: ['schedule', 'health', 'finance'] })).status, 200);
  assert.equal((await c.get('/health/setup')).data.profile, 'odontologia');
});
