'use strict';
// Perfil Fisioterapeuta: plano de sessões (objetivo funcional, avaliação, sessões contratadas, profissional, evolução
// datada, próxima reavaliação), parcelas confirmadas pelo financeiro sem acesso clínico, recepção remarca sem ler a
// evolução, adendo preserva o original, Painel Hoje com o indicador "planos com reavaliação vencida ÷ planos ativos"
// (sem base no período quando não há plano), exportação por profissional e importação de 10 evoluções (2 no mesmo dia)
// mantendo ids, autoria, ordem e anexos. Isolamento entre empresas. Dados fictícios só neste teste local.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let S, own, rec, prof, fin, other, RES, CUST, PAT, PKG, APPTS, REC1, REC2;
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });
const day = (n = 0) => new Date(Date.now() - 3 * 36e5 + n * 864e5).toISOString().slice(0, 10);
const addD = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
async function invite(role, email, name) {
  const roles = (await own.get('/team')).data.roles, inv = await own.post('/invites', { email, roleId: roles.find(r => r.key === role).id });
  const c = client(S.base); await signup(c, name, email, null, { invite: inv.data.link.split('#convite/')[1] }); return c;
}
const uid = async c => (await c.get('/bootstrap')).data.user.id;

before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'enterprise' });
  own = client(S.base);
  await signup(own, 'Dona Fisio', 'dona@fisio.com', 'Clínica Movimento (fictícia)');
  for (const m of ['health', 'finance']) assert.equal((await own.post(`/modules/${m}/toggle`, { enabled: true, withDependencies: true })).status, 200);
  rec = await invite('reception', 'rec@fisio.com', 'Recepção');
  prof = await invite('professional', 'prof@fisio.com', 'Dra. Fisio');
  fin = await invite('finance', 'fin@fisio.com', 'Financeiro');
  other = client(S.base); await signup(other, 'Outra', 'outra@fisio.com', 'Outra Clínica (fictícia)');
  assert.equal((await other.post('/modules/health/toggle', { enabled: true, withDependencies: true })).status, 200);
  RES = (await own.post('/schedule/resources', { kind: 'professional', name: 'Dra. Fisio', user_id: await uid(prof) })).data.id;
  // 10 sessões semanais: as 3 primeiras já aconteceram, a 4ª é amanhã
  const r = await rec.post('/schedule/appointments', { resource_id: RES, date: day(-20), time: '09:00', duration_min: 50, force: true, repeat: { mode: 'weekly', count: 10 }, new_customer: { name: 'Paciente Teste (fictício)', phone: '11955554444' } });
  assert.equal(r.status, 200, JSON.stringify(r.data)); APPTS = r.data.ids;
  CUST = (await own.get('/schedule/appointments/' + APPTS[0])).data.customer_id;
  PAT = (await rec.post('/health/patients', { customer_id: CUST })).data.id;
});
after(() => S && S.stop());

test('financeiro vende o plano em 3 parcelas e confirma sem acesso clínico', async () => {
  assert.equal((await rec.post(`/health/patients/${PAT}/packages`, { name: 'Plano joelho', total_sessions: 10, price_cents: 100000 })).status, 403, 'recepção não vende');
  const k = await fin.post(`/health/patients/${PAT}/packages`, { name: 'Plano joelho', total_sessions: 10, price_cents: 100000, charge: true, paid: true, installments: 3, due_date: day(0) });
  assert.equal(k.status, 200, JSON.stringify(k.data)); PKG = k.data.id;
  const P = (await fin.get('/health/patients/' + PAT)).data, parts = P.receivables.filter(x => x.description.startsWith('Pacote Plano joelho')).sort((a, b) => a.due_date.localeCompare(b.due_date));
  assert.deepEqual(parts.map(x => x.amount_cents), [33334, 33333, 33333], 'o resto dos centavos vai na 1ª');
  assert.equal(parts.reduce((a, x) => a + x.amount_cents, 0), 100000);
  assert.deepEqual(parts.map(x => !!x.paid_date), [true, false, false], 'só a 1ª entra recebida');
  assert.equal(parts[1].due_date, P.packages[0] && parts[1].due_date); assert.ok(parts[1].due_date > parts[0].due_date && parts[2].due_date > parts[1].due_date, 'vencimentos mensais');
  assert.equal((await fin.post(`/finance/entries/${parts[1].id}/pay`, {})).status, 200, 'financeiro confirma a 2ª parcela');
  assert.equal((await fin.get(`/health/patients/${PAT}/chart`)).status, 403, 'financeiro não abre o prontuário');
  assert.equal((await fin.get(`/health/patients/${PAT}/records/export`)).status, 403);
  assert.equal((await fin.post(`/health/patients/${PAT}/packages`, { name: 'X', total_sessions: 2, price_cents: 100, charge: true, installments: 30 })).status, 400, 'no máximo 24 parcelas');
});

test('após 3 sessões em plano de 10 restam 7; recepção remarca a 4ª sem ler a evolução; adendo preserva o original', async () => {
  assert.equal((await rec.post(`/health/patients/${PAT}/consent`, { signer_name: 'Paciente Teste', accepted: true })).status, 200);
  for (let i = 0; i < 3; i++) assert.equal((await rec.post('/health/sessions', { appointment_id: APPTS[i], status: 'attended', package_id: PKG })).status, 200);
  // objetivo funcional e reavaliação: só o profissional
  assert.equal((await rec.put(`/health/packages/${PKG}/plan`, { goal: 'x' })).status, 403, 'recepção não edita o plano clínico');
  assert.equal((await prof.put(`/health/packages/${PKG}/plan`, { goal: 'Subir escadas sem dor em 6 semanas', reeval_every_days: 30 })).status, 200);
  assert.equal((await prof.put(`/health/packages/${PKG}/plan`, { reeval_every_days: 3 })).status, 400);
  // avaliação inicial + 2 evoluções, ligadas às sessões (o plano vem da sessão)
  let C = (await prof.get(`/health/patients/${PAT}/chart`)).data;
  const ss = C.sessions.slice().sort((a, b) => a.date.localeCompare(b.date));
  assert.equal(ss.length, 3);
  const r1 = await prof.post(`/health/patients/${PAT}/records`, { session_id: ss[0].id, kind: 'evaluation', complaint: 'Dor no joelho ao subir escadas', evolution: 'Avaliação inicial: flexão 90°', sign: true });
  assert.equal(r1.status, 200); REC1 = r1.data.id;
  REC2 = (await prof.post(`/health/patients/${PAT}/records`, { session_id: ss[1].id, evolution: 'Flexão 100°, menos dor', sign: true })).data.id;
  assert.equal((await prof.post(`/health/patients/${PAT}/records`, { session_id: ss[2].id, evolution: 'Flexão 105°', sign: true })).status, 200);
  assert.equal((await prof.post(`/health/patients/${PAT}/records`, { evolution: 'x', kind: 'outro' })).status, 400, 'tipo inválido');
  C = (await prof.get(`/health/patients/${PAT}/chart`)).data;
  const plan = C.plans.find(k => k.id === PKG);
  assert.equal(plan.used_sessions, 3); assert.equal(plan.remaining, 7, 'restam 7');
  assert.equal(plan.goal, 'Subir escadas sem dor em 6 semanas');
  assert.equal(plan.reeval_due, addD(ss[0].date, 30), 'a avaliação marca a próxima reavaliação');
  const recs = C.records.filter(r => r.package_id === PKG);
  assert.equal(recs.length, 3); assert.deepEqual(recs.map(r => r.kind).sort(), ['evaluation', 'evolution', 'evolution']);
  assert.ok(recs.every(r => r.seq > 0) && new Set(recs.map(r => r.seq)).size === 3, 'ordem própria por paciente');
  // recepção: vê o plano administrativo (sessões), não vê objetivo nem evolução
  const RP = (await rec.get('/health/patients/' + PAT)).data, pk = RP.packages.find(k => k.id === PKG);
  assert.equal(pk.total_sessions - pk.used_sessions, 7);
  assert.equal(pk.goal_enc, undefined); assert.equal(pk.goal, undefined);
  assert.ok(!JSON.stringify(RP).includes('Flexão') && !JSON.stringify(RP).includes('Subir escadas'), 'nada clínico para a recepção');
  assert.equal((await rec.get(`/health/patients/${PAT}/chart`)).status, 403);
  // recepção remarca a 4ª sessão; as seguintes não mudam
  const before5 = (await rec.get('/schedule/appointments/' + APPTS[4])).data.starts_at;
  const mv = await rec.put('/schedule/appointments/' + APPTS[3], { date: day(2), time: '10:00', duration_min: 50, force: true });
  assert.equal(mv.status, 200, JSON.stringify(mv.data)); assert.equal(mv.data.moved, true);
  assert.equal((await rec.get('/schedule/appointments/' + APPTS[3])).data.starts_at.slice(0, 16), day(2) + 'T10:00');
  assert.equal((await rec.get('/schedule/appointments/' + APPTS[4])).data.starts_at, before5, 'a 5ª continua igual');
  // adendo: o original assinado continua íntegro
  assert.equal((await prof.put('/health/records/' + REC2, { evolution: 'mudado' })).status, 409, 'assinado não muda');
  assert.equal((await prof.post(`/health/records/${REC2}/addenda`, { text: 'Correção: flexão 98°' })).status, 200);
  const R2 = (await prof.get(`/health/patients/${PAT}/chart`)).data.records.find(r => r.id === REC2);
  assert.equal(R2.content.evolution, 'Flexão 100°, menos dor'); assert.equal(R2.intact, true); assert.equal(R2.addenda.length, 1);
});

test('Painel Hoje e indicador de reavaliação vencida (sem base quando não há plano)', async () => {
  const empty = (await other.get('/health/today')).data;
  assert.equal(empty.indicator.active, 0); assert.equal(empty.indicator.pct, null, 'sem base no período');
  let T = (await prof.get('/health/today')).data;
  assert.equal(T.indicator.active, 1); assert.equal(T.indicator.late, 0); assert.equal(T.indicator.pct, 0);
  assert.equal(T.scope, 'mine'); assert.ok(Array.isArray(T.pending_records));
  assert.equal((await prof.put(`/health/packages/${PKG}/plan`, { reeval_due: day(-1) })).status, 200);
  T = (await rec.get('/health/today')).data;
  assert.equal(T.pending_records, null, 'recepção não vê evolução pendente');
  assert.equal(T.indicator.late, 1); assert.equal(T.indicator.pct, 100);
  assert.equal(T.reeval_late.length, 1); assert.equal(T.reeval_late[0].remaining, 7);
  assert.ok(!JSON.stringify(T).includes('Subir escadas'), 'painel sem conteúdo clínico');
  // sessão realizada sem evolução aparece como pendente para a profissional
  assert.equal((await rec.post('/health/sessions', { patient_id: PAT, professional_id: (await own.get('/health/setup')).data.professionals.find(p => p.resource_id === RES).id, date: day(0), status: 'attended' })).status, 200);
  T = (await prof.get('/health/today')).data;
  assert.equal(T.pending_records.length, 1); assert.equal(T.pending_records[0].patient_id, PAT);
  // reavaliação registrada renova a data e tira o plano do indicador
  assert.equal((await prof.post(`/health/patients/${PAT}/records`, { session_id: T.pending_records[0].session_id, kind: 'reevaluation', evolution: 'Reavaliação: flexão 115°', sign: true })).status, 200);
  T = (await prof.get('/health/today')).data;
  assert.equal(T.indicator.late, 0); assert.equal(T.pending_records.length, 0);
  // isolamento
  assert.equal((await other.put(`/health/packages/${PKG}/plan`, { goal: 'x' })).status, 404);
  assert.equal((await other.get('/health/today')).data.reeval_late.length, 0);
});

test('exportação da evolução pelo profissional: ordem, autoria, adendos e manifesto', async () => {
  assert.equal((await rec.get(`/health/patients/${PAT}/records/export`)).status, 403, 'recepção não exporta');
  assert.notEqual((await other.get(`/health/patients/${PAT}/records/export`)).status, 200, 'outra empresa não exporta');
  const E = (await prof.get(`/health/patients/${PAT}/records/export`)).data;
  assert.equal(E.manifest.records, 4); assert.equal(E.manifest.addenda, 1); assert.equal(E.manifest.exported_by, 'Dra. Fisio');
  assert.deepEqual(E.records.map(r => r.date), E.records.map(r => r.date).slice().sort(), 'ordem por data');
  assert.equal(E.records[0].id, REC1); assert.equal(E.records[0].kind, 'evaluation');
  assert.ok(E.records.every(r => r.author === 'Dra. Fisio' && r.signer_name === 'Dra. Fisio'));
  assert.equal(E.records.find(r => r.id === REC2).addenda[0].text, 'Correção: flexão 98°');
  assert.ok((await own.get('/audit')).data.rows.some(a => a.action === 'clinical_export'), 'exportação auditada');
});

test('importa 10 evoluções (2 no mesmo dia) com ids, autoria, ordem e anexos; reimportar não duplica', async () => {
  const appt = (await own.post('/schedule/appointments', { resource_id: RES, date: day(-1), time: '15:00', duration_min: 50, force: true, new_customer: { name: 'Paciente Migrado (fictício)' } })).data.ids[0];
  const cust = (await own.get('/schedule/appointments/' + appt)).data.customer_id, P2 = (await own.post('/health/patients', { customer_id: cust })).data.id;
  const list = Array.from({ length: 10 }, (_, i) => ({ external_ref: `OLD-${i + 1}`, date: day(-60 + (i < 5 ? i * 5 : (i - 1) * 5)), author_name: i % 2 ? 'Dr. Antigo' : 'Dra. Anterior',
    text: `Evolução importada ${i + 1}`, ...(i === 2 ? { attachments: [{ data: PNG, name: 'raio-x.png' }, { data: PNG }] } : i === 5 ? { attachments: [{ data: PNG }] } : {}) }));
  assert.equal(list[4].date, list[5].date, 'dois registros no mesmo dia');
  assert.equal((await own.post(`/health/patients/${P2}/records/import`, { records: list })).status, 409, 'precisa de consentimento');
  await own.post(`/health/patients/${P2}/consent`, { signer_name: 'Paciente Migrado', accepted: true });
  assert.equal((await rec.post(`/health/patients/${P2}/records/import`, { records: list })).status, 403, 'recepção não importa');
  const bad = [...list, { external_ref: 'OLD-X', date: day(5), author_name: 'X', text: 'futuro' }];
  const r = (await own.post(`/health/patients/${P2}/records/import`, { records: bad })).data;
  assert.equal(r.imported, 10); assert.equal(r.attachments, 3); assert.equal(r.errors.length, 1); assert.equal(r.errors[0].ref, 'OLD-X');
  const again = (await own.post(`/health/patients/${P2}/records/import`, { records: list })).data;
  assert.equal(again.imported, 0); assert.equal(again.skipped, 10, 'reimportar não duplica');
  const C = (await own.get(`/health/patients/${P2}/chart`)).data, recs = C.records.filter(x => x.origin === 'import');
  assert.equal(recs.length, 10); assert.equal(new Set(recs.map(x => x.id)).size, 10, 'ids distintos');
  assert.ok(recs.every(x => x.status === 'signed' && x.intact === true));
  const byRef = n => recs.find(x => x.content.evolution === `Evolução importada ${n}`);
  assert.equal(byRef(1).signer_name, 'Dra. Anterior'); assert.equal(byRef(2).signer_name, 'Dr. Antigo', 'autoria original');
  assert.ok(byRef(5).seq < byRef(6).seq, 'mesmo dia: mantém a ordem do arquivo');
  assert.equal(C.photos.filter(f => f.record_id === byRef(3).id).length, 2); assert.equal(C.photos.filter(f => f.record_id === byRef(6).id).length, 1);
  const E = (await own.get(`/health/patients/${P2}/records/export`)).data;
  assert.equal(E.manifest.records, 10); assert.equal(E.manifest.attachments, 3);
  assert.deepEqual(E.records.map(x => x.external_ref), list.map(x => x.external_ref), 'exporta na mesma ordem importada');
  assert.equal((await other.post(`/health/patients/${P2}/records/import`, { records: list })).status === 200, false, 'isolamento');
});

test('perfil Fisioterapeuta v2 abre no Painel Hoje do Health', async () => {
  const c = client(S.base); await signup(c, 'Novo', 'novo@fisio.com', 'Fisio Nova (fictícia)');
  const o = (await c.get('/onboarding/options')).data.segments.find(s => s.key === 'fisioterapia');
  assert.equal(o.name, 'Fisioterapeuta'); assert.equal(o.version, 2); assert.equal(o.status, 'available'); assert.equal(o.home, 'saude?aba=hoje'); assert.equal(o.home_module, 'health');
  const done = await c.post('/onboarding/complete', { name: 'Fisio Nova (fictícia)', segment: 'fisioterapia', theme: 'clinic-minimal', colorMode: 'light', modules: ['schedule', 'health', 'finance'] });
  assert.equal(done.status, 200, JSON.stringify(done.data));
  const P = (await c.get('/profiles')).data.current;
  assert.equal(P.key, 'fisioterapia'); assert.equal(P.version, 2);
});
