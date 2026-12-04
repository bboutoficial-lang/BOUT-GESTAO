'use strict';
// Perfil Personal trainer (ficha 10) / BOUT Personal: carga prescrita 20 kg e feita 16 kg ficam guardadas; editar o
// próximo treino (versão nova) preserva o anterior; voltar à data anterior depois de preencher a última série e cair a
// conexão retoma com carga e data corretas, inclusive após novo envio (sem duplicar); link do aluno só no próprio treino;
// papéis (personal publica, recepção só vê) e isolamento entre empresas; indicador concluídos ÷ previstos; perfil.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let S, own, pt, rec, other, ST, ST2, P1, TK, TK2, W_A, W_B, EX_SUPINO, EXEC1;
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });
async function invite(role, email, name) {
  const roles = (await own.get('/team')).data.roles, inv = await own.post('/invites', { email, roleId: roles.find(r => r.key === role).id });
  const c = client(S.base); await signup(c, name, email, null, { invite: inv.data.link.split('#convite/')[1] }); return c;
}
const day = (n = 0) => new Date(Date.now() - 3 * 36e5 + n * 864e5).toISOString().slice(0, 10);
const pub = async (tk, path = '', body, method) => { const r = await fetch(`${S.base}/api/public/treino/${tk}${path}`, { method: method || (body ? 'POST' : 'GET'), headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, data: await r.json().catch(() => null) }; };
const FICHA = load => ({ name: 'Hipertrofia (fictícia)', workouts: [
  { label: 'A', name: 'Superiores', exercises: [{ name: 'Supino reto', sets: 3, reps: '10', load: load, load_unit: 'kg', rest_s: 60 }, { name: 'Remada', sets: 3, reps: '12', load: '30', load_unit: 'kg' }] },
  { label: 'B', name: 'Inferiores', exercises: [{ name: 'Agachamento', sets: 3, reps: '10', load: '40', load_unit: 'kg' }, { name: 'Prancha', sets: 2, reps: '30s', load_unit: 'corporal' }] }] });

before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth' });
  own = client(S.base); await signup(own, 'Dono Studio', 'dono@personal.com', 'Studio Teste (fictício)');
  assert.equal((await own.post('/modules/fitness/toggle', { enabled: true, withDependencies: true })).status, 200);
  pt = await invite('professional', 'pt@personal.com', 'Personal');
  rec = await invite('reception', 'rec@personal.com', 'Recepção');
  other = client(S.base); await signup(other, 'Outro', 'outro@personal.com', 'Outro Studio (fictício)');
});
after(() => S && S.stop());

test('carga prescrita 20 kg e feita 16 kg: os dois valores ficam guardados; editar o próximo treino preserva o anterior', async () => {
  assert.equal((await rec.post('/fitness/students', { name: 'X' })).status, 403, 'recepção não cadastra aluno');
  ST = (await pt.post('/fitness/students', { name: 'Aluno Fictício', phone: '11900003333', goal: 'Hipertrofia' })).data.id;
  ST2 = (await pt.post('/fitness/students', { name: 'Outra Aluna Fictícia' })).data.id;
  const p = await pt.post(`/fitness/students/${ST}/plans`, FICHA('20'));
  assert.equal(p.status, 200, JSON.stringify(p.data)); P1 = p.data.id; assert.equal(p.data.version, 1);
  assert.equal((await rec.post(`/fitness/plans/${P1}/publish`, {})).status, 403, 'só o personal publica');
  assert.equal((await pt.post(`/fitness/plans/${P1}/publish`, {})).status, 200);
  assert.equal((await pt.put('/fitness/plans/' + P1, FICHA('25'))).status, 409, 'publicada não muda');
  const plan = (await pt.get('/fitness/plans/' + P1)).data;
  W_A = plan.workouts.find(w => w.label === 'A').id; W_B = plan.workouts.find(w => w.label === 'B').id;
  EX_SUPINO = plan.workouts.find(w => w.label === 'A').exercises.find(e => e.name === 'Supino reto').id;
  assert.equal((await pt.post(`/fitness/students/${ST}/schedule`, { items: [{ date: day(), label: 'A' }, { date: day(-1), label: 'B' }, { date: day(2), label: 'A' }] })).data.created, 3);
  TK = (await pt.post(`/fitness/students/${ST}/link`, {})).data.token;
  // aluno no link: vê a ficha publicada e registra 16 kg na 1ª série do supino
  const g = await pub(TK); assert.equal(g.status, 200); assert.equal(g.data.plan.version, 1); assert.equal(g.data.student, 'Aluno');
  const s1 = await pub(TK, '/sets', { execution_id: crypto.randomUUID(), date: day(), workout_id: W_A, exercise_id: EX_SUPINO, set_no: 1, reps_done: 10, load_done: '16' });
  assert.equal(s1.status, 200, JSON.stringify(s1.data)); EXEC1 = s1.data.execution_id; assert.ok(s1.data.saved_at, 'resposta diz que foi salvo no servidor');
  assert.equal(s1.data.prescribed_load_x100, 2000); assert.equal(s1.data.load_done_x100, 1600);
  assert.equal((await pub(TK, '/finish', { execution_id: EXEC1, notes: 'Pesou no fim' })).status, 200);
  // personal edita o próximo treino: rascunho da versão 2 com 22 kg e publica
  const ed = (await pt.post(`/fitness/plans/${P1}/edit`, {})).data; assert.equal(ed.version, 2);
  const f2 = FICHA('22'); assert.equal((await pt.put('/fitness/plans/' + ed.id, f2)).status, 200);
  assert.equal((await pt.post(`/fitness/plans/${ed.id}/publish`, {})).status, 200);
  const E = (await pt.get('/fitness/executions/' + EXEC1)).data;
  const sup = E.exercises.find(x => x.name === 'Supino reto').done[0];
  assert.equal(E.plan_version, 1, 'execução continua ligada à versão em que foi feita');
  assert.equal(sup.prescribed_load_x100, 2000); assert.equal(sup.load_done_x100, 1600);
  assert.equal(E.status, 'done'); assert.equal(E.source, 'student');
  const v1 = (await pt.get('/fitness/plans/' + P1)).data;
  assert.equal(v1.status, 'replaced'); assert.equal(v1.workouts[0].exercises[0].load_x100, 2000, 'versão anterior guardada como era');
  assert.equal((await pub(TK)).data.plan.version, 2, 'aluno vê a última ficha publicada');
  const fut = (await pt.get(`/fitness/students/${ST}`)).data.schedule.find(s => s.date === day(2));
  assert.ok(fut && fut.label === 'A', 'treino previsto adiante segue na ficha nova');
});

test('volta à data anterior depois da última série e queda de conexão: retoma com carga e data corretas, reenvio não duplica', async () => {
  const plan = (await pub(TK)).data.plan, B = plan.workouts.find(w => w.label === 'B'), agach = B.exercises.find(e => e.name === 'Agachamento');
  const eid = crypto.randomUUID();
  const body = { execution_id: eid, date: day(-1), workout_id: B.id, exercise_id: agach.id, set_no: 3, reps_done: 8, load_done: '42,5' };
  // 1º envio chega ao servidor, a resposta "se perde" e o celular reenvia duas vezes (mesmo id)
  const a = await pub(TK, '/sets', body), b = await pub(TK, '/sets', body), c = await pub(TK, '/sets', body);
  assert.equal(a.status, 200); assert.equal(b.data.execution_id, a.data.execution_id); assert.equal(c.data.execution_id, a.data.execution_id);
  // aluno vai para hoje e volta para ontem
  assert.equal((await pub(TK, `?date=${day()}`)).data.date, day());
  const back = (await pub(TK, `?date=${day(-1)}`)).data;
  assert.equal(back.date, day(-1)); assert.equal(back.executions.length, 1);
  const set3 = back.executions[0].exercises.find(x => x.id === agach.id).done;
  assert.equal(set3.length, 1, 'uma série só, sem duplicar'); assert.equal(set3[0].set_no, 3);
  assert.equal(set3[0].load_done_x100, 4250); assert.equal(set3[0].prescribed_load_x100, 4000); assert.equal(back.executions[0].date, day(-1));
  // corrigir a carga da mesma série atualiza em vez de duplicar
  await pub(TK, '/sets', { ...body, load_done: '45' });
  const again = (await pub(TK, `?date=${day(-1)}`)).data.executions[0].exercises.find(x => x.id === agach.id).done;
  assert.equal(again.length, 1); assert.equal(again[0].load_done_x100, 4500);
  assert.equal((await pub(TK, '/sets', { ...body, date: day(1) })).status, 400, 'dia que ainda não chegou');
});

test('link do aluno só no próprio treino; papéis; isolamento entre empresas', async () => {
  const pl2 = await pt.post(`/fitness/students/${ST2}/plans`, FICHA('10')); await pt.post(`/fitness/plans/${pl2.data.id}/publish`, {});
  const other2 = (await pt.get('/fitness/plans/' + pl2.data.id)).data.workouts[0];
  TK2 = (await pt.post(`/fitness/students/${ST2}/link`, {})).data.token;
  const cur = (await pub(TK)).data.plan;
  assert.equal((await pub(TK, '/sets', { date: day(), workout_id: other2.id, exercise_id: other2.exercises[0].id, set_no: 1, reps_done: 10, load_done: '10' })).status, 404, 'treino de outra aluna');
  assert.equal((await pub(TK2, '/sets', { date: day(), workout_id: cur.workouts[0].id, exercise_id: cur.workouts[0].exercises[0].id, set_no: 1, reps_done: 1 })).status, 404);
  assert.equal((await pub('x'.repeat(32))).status, 404, 'link inválido');
  // link novo invalida o anterior
  const TKn = (await pt.post(`/fitness/students/${ST2}/link`, {})).data.token;
  assert.equal((await pub(TK2)).status, 404); assert.equal((await pub(TKn)).status, 200); TK2 = TKn;
  // papéis
  assert.equal((await rec.get('/fitness/students')).status, 200, 'recepção vê os alunos');
  assert.equal((await rec.post(`/fitness/students/${ST}/link`, {})).status, 403);
  assert.equal((await rec.post(`/fitness/students/${ST}/sets`, { date: day(), workout_id: cur.workouts[0].id, exercise_id: cur.workouts[0].exercises[0].id, set_no: 1 })).status, 403);
  assert.equal((await rec.get('/fitness/indicators')).status, 403);
  // isolamento
  await other.post('/modules/fitness/toggle', { enabled: true, withDependencies: true });
  assert.equal((await other.get('/fitness/students/' + ST)).status, 404);
  assert.equal((await other.get('/fitness/plans/' + P1)).status, 404);
  assert.equal((await other.get('/fitness/executions/' + EXEC1)).status, 404);
  assert.equal((await other.post(`/fitness/students/${ST}/link`, {})).status, 404);
  assert.equal((await other.get('/fitness/students')).data.rows.length, 0);
  // módulo desligado: o link do aluno para de funcionar e volta ao religar
  await own.post('/modules/fitness/toggle', { enabled: false });
  assert.equal((await pub(TK)).status, 404);
  await own.post('/modules/fitness/toggle', { enabled: true });
  assert.equal((await pub(TK)).status, 200);
});

test('painel Hoje e indicador treinos concluídos ÷ previstos; sem previstos = sem base no período', async () => {
  const H = (await rec.get('/fitness/today')).data;
  assert.ok(H.students_today.some(s => s.student_id === ST && s.exec_status === 'done'));
  assert.ok(H.pending.some(p => p.student_id === ST && p.date === day(-1)), 'execução de ontem começada e não concluída');
  const I = (await pt.get(`/fitness/indicators?from=${day(-1)}&to=${day(2)}&student=${ST}`)).data;
  assert.equal(I.planned, 3); assert.equal(I.done, 1); assert.equal(I.ratio, 0.33);
  assert.ok(I.rows.every(r => r.date && r.label));
  assert.equal((await other.get('/fitness/indicators')).data.ratio, null, 'sem base no período');
});

test('perfil Personal trainer: versão, menu "Alunos" e abre no painel Hoje', async () => {
  const o = (await other.get('/onboarding/options')).data.segments.find(s => s.key === 'personal');
  assert.equal(o.name, 'Personal trainer'); assert.equal(o.status, 'available'); assert.equal(o.home_module, 'fitness'); assert.equal(o.version, 1);
  const r = await other.post('/onboarding/complete', { name: 'Outro Studio (fictício)', segment: 'personal', team_mode: 'solo', theme: 'carbon-black', colorMode: 'dark', modules: ['fitness', 'schedule'] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await other.get('/bootstrap')).data.labels.customers, 'Alunos');
  assert.equal((await other.get('/profiles')).data.current.team_mode, 'solo');
});
