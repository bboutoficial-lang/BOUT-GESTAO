'use strict';
// Perfil Médico de consultório: check-in pela recepção, fila, médico abre o encontro, rascunho com revisão (salvamento
// automático protegido; a conexão cai e a versão antiga não sobrescreve a nova), conclusão uma vez só (sessão e
// retorno únicos), recepção não abre a anotação por URL, financeiro só os lançamentos, mediana de espera, importação
// de agenda com conferência por dia, isolamento entre empresas. Dados fictícios só neste teste local.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let S, own, rec, doc, fin, other, RES, A1, A2, E1, E2, R1, P1, P2;
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });
const day = (n = 0) => new Date(Date.now() - 3 * 36e5 + n * 864e5).toISOString().slice(0, 10);
async function invite(role, email, name) {
  const roles = (await own.get('/team')).data.roles, inv = await own.post('/invites', { email, roleId: roles.find(r => r.key === role).id });
  const c = client(S.base); await signup(c, name, email, null, { invite: inv.data.link.split('#convite/')[1] }); return c;
}
const uid = async c => (await c.get('/bootstrap')).data.user.id;
const post = (c, path, body, key) => fetch(S.base + '/api/v1' + path, { method: 'POST', headers: { cookie: c.cookie(), 'content-type': 'application/json', ...(key ? { 'idempotency-key': key } : {}) }, body: JSON.stringify(body || {}) }).then(async r => ({ status: r.status, data: await r.json() }));

before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'enterprise' });
  own = client(S.base);
  await signup(own, 'Dona Clínica', 'dona@med.com', 'Consultório Saúde (fictício)');
  for (const m of ['health', 'finance']) assert.equal((await own.post(`/modules/${m}/toggle`, { enabled: true, withDependencies: true })).status, 200);
  rec = await invite('reception', 'rec@med.com', 'Recepção');
  doc = await invite('professional', 'doc@med.com', 'Dr. Clínico');
  fin = await invite('finance', 'fin@med.com', 'Financeiro');
  other = client(S.base); await signup(other, 'Outra', 'outra@med.com', 'Outro Consultório (fictício)');
  assert.equal((await other.post('/modules/health/toggle', { enabled: true, withDependencies: true })).status, 200);
  RES = (await own.post('/schedule/resources', { kind: 'professional', name: 'Dr. Clínico', user_id: await uid(doc) })).data.id;
  A1 = (await rec.post('/schedule/appointments', { resource_id: RES, date: day(0), time: '08:00', duration_min: 30, force: true, price_cents: 30000, new_customer: { name: 'Paciente Um (fictício)', phone: '11911110001' } })).data.ids[0];
  A2 = (await rec.post('/schedule/appointments', { resource_id: RES, date: day(0), time: '08:30', duration_min: 30, force: true, price_cents: 30000, new_customer: { name: 'Paciente Dois (fictício)', phone: '11911110002' } })).data.ids[0];
});
after(() => S && S.stop());

test('recepção faz check-in; dois pacientes na fila abrem históricos distintos; recepção não abre a anotação por URL', async () => {
  assert.equal((await fin.post('/health/encounters/checkin', { appointment_id: A1 })).status, 403, 'financeiro não faz check-in');
  const c1 = await rec.post('/health/encounters/checkin', { appointment_id: A1, modality: 'in_person' });
  assert.equal(c1.status, 200, JSON.stringify(c1.data)); E1 = c1.data.id; P1 = c1.data.patient_id;
  assert.equal((await rec.post('/health/encounters/checkin', { appointment_id: A1 })).status, 409, 'chegada duplicada');
  const c2 = await rec.post('/health/encounters/checkin', { appointment_id: A2, modality: 'telehealth' }); E2 = c2.data.id; P2 = c2.data.patient_id;
  let Q = (await rec.get('/health/encounters')).data;
  assert.equal(Q.rows.length, 2); assert.deepEqual(Q.rows.map(r => r.status), ['waiting', 'waiting']); assert.equal(Q.pending.length, 0, 'agenda do dia toda com chegada');
  for (const c of [rec, own]) for (const P of [P1, P2]) await c.post(`/health/patients/${P}/consent`, { signer_name: 'Paciente', accepted: true });
  assert.equal((await rec.post(`/health/encounters/${E1}/start`)).status, 403, 'recepção não abre o encontro');
  const s1 = await doc.post(`/health/encounters/${E1}/start`); assert.equal(s1.status, 200, JSON.stringify(s1.data)); R1 = s1.data.record_id;
  assert.equal((await doc.post(`/health/encounters/${E1}/start`)).data.record_id, R1, 'abrir de novo devolve o mesmo atendimento');
  const s2 = await doc.post(`/health/encounters/${E2}/start`); assert.equal(s2.status, 200);
  await doc.put('/health/records/' + R1, { autosave: true, rev: 0, complaint: 'Dor de cabeça (fictício) PACIENTE-UM' });
  await doc.put('/health/records/' + s2.data.record_id, { autosave: true, rev: 0, complaint: 'Tosse (fictício) PACIENTE-DOIS' });
  const H1 = JSON.stringify((await doc.get(`/health/patients/${P1}/chart`)).data), H2 = JSON.stringify((await doc.get(`/health/patients/${P2}/chart`)).data);
  assert.ok(H1.includes('PACIENTE-UM') && !H1.includes('PACIENTE-DOIS')); assert.ok(H2.includes('PACIENTE-DOIS') && !H2.includes('PACIENTE-UM'));
  // recepção: fila e atendimento sem conteúdo; prontuário e rascunho negados por URL
  const E = (await rec.get('/health/encounters/' + E1)).data; assert.equal(E.status, 'in_progress'); assert.ok(!JSON.stringify(E).includes('PACIENTE-UM'));
  assert.equal((await rec.get(`/health/patients/${P1}/chart`)).status, 403);
  assert.equal((await rec.get(`/health/encounters/${E1}/record`)).status, 403);
  assert.equal((await rec.put('/health/records/' + R1, { complaint: 'x' })).status, 403);
  assert.equal((await fin.get(`/health/encounters/${E1}/record`)).status, 403, 'financeiro não lê');
  Q = (await rec.get('/health/encounters')).data; assert.ok(!JSON.stringify(Q).includes('PACIENTE'));
  assert.ok(Q.rows.every(r => r.wait_min !== null));
});

test('conexão cai durante a evolução: rascunho protegido recuperado e consulta concluída uma vez', async () => {
  let r = await doc.get(`/health/encounters/${E1}/record`); assert.equal(r.data.rev, 1); assert.equal(r.data.status, 'draft');
  // aparelho A salva rev 1 → 2
  let s = await doc.put('/health/records/' + R1, { autosave: true, rev: 1, complaint: 'Dor de cabeça (fictício) PACIENTE-UM', evolution: 'Versão do aparelho A' });
  assert.equal(s.status, 200); assert.equal(s.data.rev, 2); assert.ok(s.data.saved_at, 'informa o último salvamento');
  // a conexão do aparelho B caiu com a rev 1: ao voltar, não sobrescreve; recebe a versão do servidor para recuperar
  s = await doc.put('/health/records/' + R1, { autosave: true, rev: 1, evolution: 'Versão antiga do aparelho B' });
  assert.equal(s.status, 409); assert.equal(s.data.conflict, true); assert.equal(s.data.rev, 2); assert.equal(s.data.content.evolution, 'Versão do aparelho A');
  // recarregar a página: o rascunho volta do servidor (só para quem está atendendo)
  r = await doc.get(`/health/encounters/${E1}/record`); assert.equal(r.data.content.evolution, 'Versão do aparelho A');
  assert.equal((await own.get(`/health/encounters/${E1}/record`)).status, 403, 'nem o gestor lê o rascunho de outro');
  // concluir: a primeira tentativa "perde" a resposta e o app reenvia com a mesma chave; depois um clique repetido
  const body = { rev: 2, complaint: 'Dor de cabeça (fictício) PACIENTE-UM', evolution: 'Conduta final (fictício)', return_days: 30 };
  assert.equal((await doc.post(`/health/encounters/${E1}/finish`, { ...body, rev: 1 })).status, 409, 'revisão antiga não conclui');
  const f1 = await post(doc, `/health/encounters/${E1}/finish`, body, 'chave-fin-0001'), f2 = await post(doc, `/health/encounters/${E1}/finish`, body, 'chave-fin-0001'), f3 = await post(doc, `/health/encounters/${E1}/finish`, body, 'chave-fin-0002');
  assert.equal(f1.status, 200); assert.equal(f1.data.already, false); assert.deepEqual(f2.data, f1.data, 'mesma chave = mesma resposta');
  assert.equal(f3.data.already, true); assert.equal(f3.data.record_id, f1.data.record_id);
  const C = (await doc.get(`/health/patients/${P1}/chart`)).data;
  assert.equal(C.records.filter(x => x.status === 'signed').length, 1, 'um registro assinado'); assert.equal(C.records[0].content.evolution, 'Conduta final (fictício)');
  const P = (await rec.get('/health/patients/' + P1)).data;
  assert.equal(P.sessions.length, 1, 'uma sessão'); assert.equal(P.returns.length, 1, 'um retorno'); assert.equal(P.sessions[0].price_cents, 30000);
  assert.equal((await rec.get('/schedule/appointments/' + A1)).data.status, 'done');
  assert.equal((await doc.put('/health/records/' + R1, { evolution: 'depois' })).status, 409, 'assinado não muda');
  assert.equal((await rec.get('/health/encounters/' + E1)).data.status, 'done');
});

test('financeiro acompanha a cobrança sem acesso clínico; mediana de espera com período e origem', async () => {
  const sid = (await rec.get('/health/patients/' + P1)).data.sessions[0].id;
  const ch = await fin.post(`/health/sessions/${sid}/charge`, {}); assert.equal(ch.status, 200);
  const F = (await fin.get(`/health/fees?from=${day(-1)}&to=${day(1)}`)).data; assert.equal(F.rows.length, 1); assert.equal(F.rows[0].amount_cents, 30000);
  assert.equal((await fin.get(`/health/patients/${P1}/chart`)).status, 403);
  const W = (await rec.get(`/health/wait?from=${day(0)}&to=${day(0)}`)).data;
  assert.equal(W.count, 2); assert.equal(typeof W.median_min, 'number'); assert.ok(W.rows.every(r => r.arrived_at && r.started_at && !('content' in r)));
  assert.equal((await rec.get('/health/wait?from=2001-01-01&to=2001-01-31')).data.median_min, null, 'sem base no período');
  assert.equal((await other.get('/health/wait')).data.count, 0);
});

test('importação de agenda: conferência por dia, erro identificado, nova tentativa sem duplicar', async () => {
  const rows = [
    { external_ref: 'OLD-1', date: day(5), time: '09:00', duration_min: 30, professional: 'Dr. Clínico', patient_name: 'Importado A (fictício)', phone: '11933330001' },
    { external_ref: 'OLD-2', date: day(5), time: '09:30', duration_min: 30, professional: 'Dr. Clínico', patient_name: 'Importado B (fictício)', phone: '11933330002' },
    { external_ref: 'OLD-3', date: day(6), time: '10:00', duration_min: 30, professional: 'Dra. Inexistente', patient_name: 'Importado C (fictício)' },
    { external_ref: 'OLD-4', date: day(6), time: '10:30', duration_min: 30, professional: 'Dr. Clínico', patient_name: 'Paciente Um (fictício)', phone: '11911110001' }];
  assert.equal((await fin.post('/schedule/import', { rows })).status, 403);
  const I = await rec.post('/schedule/import', { rows, source_name: 'Sistema antigo (fictício)' });
  assert.equal(I.status, 200); assert.equal(I.data.imported, 3); assert.equal(I.data.error, 1);
  let K = (await rec.get(`/schedule/import/${I.data.id}/check`)).data;
  const d5 = K.days.find(d => d.date === day(5)), d6 = K.days.find(d => d.date === day(6));
  assert.deepEqual([d5.in_file, d5.in_agenda, d5.ok], [2, 2, true]); assert.deepEqual([d6.in_file, d6.imported, d6.errors, d6.ok], [2, 1, 1, false]);
  assert.equal(K.problems.length, 1); assert.match(K.problems[0].error, /Dra\. Inexistente/);
  // paciente existente reaproveitado pelo telefone
  assert.equal((await rec.get('/customers?q=Paciente Um')).data.rows.length, 1);
  // corrigir e tentar de novo a linha com erro; reimportar o arquivo não duplica
  const rt = await rec.post(`/schedule/import/${I.data.id}/rows/${K.problems[0].id}/retry`, { row: { professional: 'Dr. Clínico' } });
  assert.equal(rt.data.status, 'imported');
  K = (await rec.get(`/schedule/import/${I.data.id}/check`)).data; assert.equal(K.ok, true);
  const again = (await rec.post('/schedule/import', { rows })).data; assert.equal(again.imported, 0); assert.equal(again.skipped, 4, 'as 4 já estão na agenda (inclusive a corrigida)'); assert.equal(again.error, 0);
  const ag = (await rec.get(`/schedule/appointments?from=${day(5)}&to=${day(6)}`)).data.appointments; assert.equal(ag.length, 4, 'nada duplicado na agenda');
  // apagar da agenda depois: a conferência aponta
  await rec.post(`/schedule/appointments/${ag[0].id}/status`, { status: 'canceled', reason: 'teste' });
  K = (await rec.get(`/schedule/import/${I.data.id}/check`)).data; assert.equal(K.ok, false); assert.equal(K.problems.length, 1);
  assert.equal((await other.get(`/schedule/import/${I.data.id}/check`)).status, 404, 'isolamento');
});

test('isolamento e perfil Médico de consultório v2', async () => {
  assert.equal((await other.get('/health/encounters/' + E1)).status, 404);
  assert.notEqual((await other.post(`/health/encounters/${E2}/start`)).status, 200);
  assert.notEqual((await other.get(`/health/encounters/${E1}/record`)).status, 200);
  assert.equal((await other.get('/health/encounters')).data.rows.length, 0);
  const c = client(S.base); await signup(c, 'Nova', 'nova@med.com', 'Clínica Nova (fictícia)');
  const o = (await c.get('/onboarding/options')).data.segments.find(s => s.key === 'clinica');
  assert.equal(o.name, 'Médico de consultório'); assert.equal(o.version, 2); assert.equal(o.home, 'saude?aba=hoje');
  assert.equal((await c.post('/onboarding/complete', { name: 'Clínica Nova (fictícia)', segment: 'clinica', team_mode: 'solo', theme: 'clinic-minimal', colorMode: 'light', modules: ['schedule', 'health', 'finance'] })).status, 200);
  assert.equal((await c.get('/health/setup')).data.profile, 'clinica');
});
