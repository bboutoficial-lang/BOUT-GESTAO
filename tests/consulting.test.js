'use strict';
// BOUT Consulting: pedido de reunião dentro do que o plano inclui, agenda e ata pelo consultor BOUT, cancelamento,
// diagnóstico (rascunho invisível para a empresa), planejamento e metas, plano de ação que vira tarefa,
// entregas, mensagens, relatório, histórico, permissões e isolamento entre empresas.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let S, bout, own, mgr, rec, other, CID, BASE, M1;
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });
const day = (n = 0) => new Date(Date.now() - 3 * 36e5 + n * 864e5).toISOString().slice(0, 10);
async function invite(role, email, name) {
  const roles = (await own.get('/team')).data.roles, inv = await own.post('/invites', { email, roleId: roles.find(r => r.key === role).id });
  const c = client(S.base); await signup(c, name, email, null, { invite: inv.data.link.split('#convite/')[1] }); return c;
}
before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth' });
  bout = client(S.base); await signup(bout, 'Consultor BOUT', 'consultor@bout.com', 'BOUT');   // primeiro usuário = equipe BOUT
  own = client(S.base); await signup(own, 'Dona Cliente', 'dona@cli.com', 'Cliente Ltda');
  CID = (await own.get('/api/auth/me')).data.activeCompanyId; BASE = `/admin/consulting/c/${CID}`;
  mgr = await invite('manager', 'gestor@cli.com', 'Gestor');
  rec = await invite('reception', 'rec@cli.com', 'Recepção');
  assert.equal((await bout.put(`/admin/companies/${CID}/plan`, { planId: 'start' })).status, 200);
  assert.equal((await own.post('/modules/consulting/toggle', { enabled: true, withDependencies: true })).status, 200);
  other = client(S.base); await signup(other, 'Outro', 'outro@x.com', 'Outra');
});
after(() => S && S.stop());

test('pedido de reunião respeita o que o plano inclui e não cobra nada', async () => {
  const s = (await own.get('/consulting/setup')).data;
  assert.equal(s.quota.n, 1); assert.equal(s.quota.per, 'month'); assert.equal(s.quota.used, 0);
  assert.equal((await rec.get('/consulting/setup')).status, 403, 'recepção não vê a consultoria');
  assert.equal((await own.post('/consulting/meetings', { mode: 'online' })).status, 400, 'assunto obrigatório');
  const r = await mgr.post('/consulting/meetings', { mode: 'online', topic: 'Fluxo de caixa', preferred: 'terça à tarde' });
  assert.equal(r.status, 200); M1 = r.data.id;
  const again = await own.post('/consulting/meetings', { mode: 'in_person', topic: 'Outra' });
  assert.equal(again.status, 409); assert.match(again.data.erro, /Mensagens/);
  assert.equal((await own.get('/consulting/setup')).data.quota.left, 0);
  assert.equal((await other.get('/consulting/meetings/' + M1)).status === 200, false, 'isolamento');
  assert.equal((await own.get('/admin/consulting/overview')).status, 403, 'só equipe BOUT');
  assert.equal((await own.get(BASE + '/meetings')).status, 403);
});

test('consultor agenda, conclui com ata; empresa cancela', async () => {
  const ov = (await bout.get('/admin/consulting/overview')).data, c = ov.companies.find(x => x.id === CID);
  assert.equal(c.requested, 1); assert.ok(ov.agenda.some(m => m.id === M1 && m.status === 'requested'));
  assert.equal((await bout.put(`${BASE}/meetings/${M1}/schedule`, { starts_at: day(2) + 'T10:00', meeting_url: 'http://meet.x' })).status, 400, 'link só https');
  assert.equal((await bout.put(`${BASE}/meetings/${M1}/schedule`, { starts_at: day(2) + 'T10:00', meeting_url: 'https://meet.google.com/abc-defg-hij' })).status, 200);
  assert.equal((await bout.post(`${BASE}/meetings/${M1}/finish`, { status: 'done' })).status, 400, 'ainda não aconteceu');
  assert.equal((await bout.put(`${BASE}/meetings/${M1}/schedule`, { starts_at: day(-1) + 'T10:00', duration_min: 90, meeting_url: 'https://meet.google.com/abc-defg-hij' })).status, 200);
  assert.equal((await own.post(`/consulting/meetings/${M1}/finish`, { status: 'done' })).status, 403, 'só o consultor conclui');
  assert.equal((await bout.post(`${BASE}/meetings/${M1}/finish`, { status: 'done', minutes: 'Decidimos separar contas PF e PJ.' })).status, 200);
  const m = (await own.get('/consulting/meetings/' + M1)).data;
  assert.equal(m.status, 'done'); assert.match(m.minutes, /PF e PJ/); assert.equal(m.consultant, 'Consultor BOUT');
  assert.equal((await own.post(`/consulting/meetings/${M1}/cancel`, {})).status, 409);
  // reunião extra agendada pelo consultor (sem cobrança) e cancelada pela empresa
  const x = await bout.post(`${BASE}/meetings`, { mode: 'in_person', topic: 'Visita', starts_at: day(5) + 'T14:00', location: 'Rua A, 10' });
  assert.equal(x.status, 200);
  assert.equal((await bout.post(`${BASE}/meetings`, { mode: 'in_person', topic: 'Sem endereço', starts_at: day(5) + 'T14:00' })).status, 400);
  assert.equal((await mgr.post(`/consulting/meetings/${x.data.id}/cancel`, { reason: 'Imprevisto' })).status, 200);
  assert.equal((await own.get('/consulting/meetings/' + x.data.id)).data.status, 'canceled');
});

test('diagnóstico: rascunho só a BOUT vê; publicado não muda', async () => {
  assert.equal((await own.post('/consulting/diagnostics', { title: 'X' })).status, 403);
  assert.equal((await bout.post(`${BASE}/diagnostics`, { title: 'D', scores: { finance: { score: 11 } } })).status, 400);
  const d = (await bout.post(`${BASE}/diagnostics`, { title: 'Diagnóstico inicial', scores: { finance: { score: 4, note: 'Sem fluxo de caixa' }, sales: { score: 7 } }, strengths: 'Atendimento', threats: 'Concorrência' })).data.id;
  assert.equal((await own.get('/consulting/diagnostics')).data.rows.length, 0);
  assert.equal((await bout.post(`${BASE}/diagnostics/${d}/publish`, {})).status, 200);
  const g = (await own.get('/consulting/diagnostics')).data.rows[0];
  assert.equal(g.scores.finance.score, 4); assert.equal(g.status, 'published');
  assert.equal((await bout.put(`${BASE}/diagnostics/${d}`, { title: 'Mudou' })).status, 409);
});

test('planejamento, metas e plano de ação que vira tarefa', async () => {
  assert.equal((await own.post('/consulting/plans', { title: 'P', period_start: day(10), period_end: day(1) })).status, 400);
  const p = (await own.post('/consulting/plans', { title: 'Planejamento', period_start: day(-30), period_end: day(300), mission: 'Servir bem' })).data.id;
  const g = (await mgr.post('/consulting/goals', { title: 'Faturar mais', area: 'finance', plan_id: p, indicator: 'Faturamento mensal (R$)', baseline: 0, target: 100000, current: 25000, due_date: day(-1) })).data.id;
  const G = (await own.get('/consulting/goals')).data.rows.find(x => x.id === g);
  assert.equal(G.progress_pct, 25); assert.equal(G.late, true);
  assert.equal((await rec.post('/consulting/goals', { title: 'X' })).status, 403);
  const a = (await bout.post(`${BASE}/actions`, { title: 'Abrir conta PJ', why: 'Separar finanças', due_date: day(7), cost_cents: 5000, goal_id: g, meeting_id: M1 })).data.id;
  assert.equal((await bout.post(`/consulting/actions/${a}/task`, {})).status, 403, 'consultor não cria tarefa na empresa');
  const t = await own.post(`/consulting/actions/${a}/task`, {});
  assert.equal(t.status, 200);
  assert.ok((await own.get('/tasks?filter=open')).data.rows.some(x => x.id === t.data.task_id && x.title === 'Abrir conta PJ'));
  assert.equal((await own.post(`/consulting/actions/${a}/task`, {})).status, 409);
  assert.equal((await own.put(`/consulting/actions/${a}`, { status: 'done' })).status, 200);
  const A = (await own.get('/consulting/actions')).data.rows.find(x => x.id === a);
  assert.equal(A.status, 'done'); assert.ok(A.done_at);
});

test('entregas, mensagens, relatório, histórico e dashboard', async () => {
  assert.equal((await bout.post(`${BASE}/deliverables`, { title: 'Vazio' })).status, 400);
  const e = (await bout.post(`${BASE}/deliverables`, { title: 'Plano financeiro', kind: 'plan', url: 'https://drive.google.com/x', meeting_id: M1 })).data.id;
  assert.equal((await own.get('/dashboard')).data.data.consulting.new_deliverables, 1);
  assert.equal((await own.post(`/consulting/deliverables/${e}/received`, {})).status, 200);
  assert.ok((await own.get('/consulting/deliverables')).data.rows[0].received_at);

  assert.equal((await own.post('/consulting/messages', { body: 'Bom dia, dúvida sobre o fluxo' })).status, 200);
  assert.equal((await bout.get('/admin/consulting/overview')).data.companies.find(x => x.id === CID).unread, 1);
  assert.equal((await bout.get(BASE + '/messages')).data.rows.length, 1);
  assert.equal((await bout.get('/admin/consulting/overview')).data.companies.find(x => x.id === CID).unread, 0, 'lida');
  await bout.post(BASE + '/messages', { body: 'Bom dia! Vamos ver na próxima.' });
  assert.equal((await own.get('/consulting/setup')).data.unread, 1);
  assert.equal((await rec.post('/consulting/messages', { body: 'x' })).status, 403);

  const r = (await own.get(`/consulting/report?from=${day(-20)}&to=${day(20)}`)).data;
  assert.equal(r.meetings.done, 1); assert.equal(r.meetings.hours, 1.5); assert.equal(r.goals.total, 1); assert.equal(r.actions.completion_pct, 100); assert.equal(r.deliverables, 1);
  assert.equal(r.diagnostic.scores.finance.score, 4);
  const h = (await own.get('/consulting/history')).data.rows;
  assert.ok(h.some(x => x.action === 'minutes' || x.action === 'finish')); assert.ok(h.some(x => x.bout));
  assert.equal((await other.get('/consulting/history')).status, 403, 'outra empresa sem o módulo ativo');
});

test('Início da empresa mostra as prioridades que o consultor definiu', async () => {
  const a = (await bout.post(`${BASE}/actions`, { title: 'Revisar preços', due_date: day(-2) })).data.id;
  let C = (await own.get('/dashboard')).data.data.consulting;
  const p = C.priorities.find(x => x.id === a);
  assert.ok(p, 'prioridade aparece no Início'); assert.equal(p.status, 'todo');
  assert.ok(C.actions_late >= 1);
  assert.equal((await own.put(`/consulting/actions/${a}`, { status: 'done' })).status, 200);
  C = (await own.get('/dashboard')).data.data.consulting;
  assert.ok(!C.priorities.some(x => x.id === a), 'feita sai da lista'); assert.ok(C.done_week >= 1);
});
