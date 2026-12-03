'use strict';
// Meu Dia: anotação rápida com dia e hora vira lembrete no sino e, se a pessoa quiser, bloqueia o horário na Agenda.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let S, own, other, RID;
const signup = (c, name, email, companyName) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true });
const at = (min) => new Date(Date.now() - 3 * 36e5 + min * 6e4).toISOString().slice(0, 16);

before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'enterprise' });
  own = client(S.base); await signup(own, 'Dona', 'dona@nt.com', 'Empresa NT');
  other = client(S.base); await signup(other, 'Outro', 'outro@nt.com', 'Outra NT');
});
after(() => S && S.stop());

test('anotação com horário: validação, lembrete no sino uma vez e agenda do dia', async () => {
  assert.equal((await own.post('/notes', { body: 'x', remind_at: '2026-13-40T99:00' })).status, 400);
  assert.equal((await own.post('/notes', { body: 'x', agenda: true })).status, 400, 'agenda pede dia e hora');
  const past = (await own.post('/notes', { body: 'Ligar para o João', remind_at: at(-5) })).data.id;
  const later = (await own.post('/notes', { body: 'Reunião depois', remind_at: at(24 * 60 * 3) })).data.id;
  assert.ok(past && later);
  const D = (await own.get('/my-day')).data;
  assert.equal(D.can_block, false, 'sem Agenda ativa não bloqueia');
  assert.equal(D.notes[0].id, past, 'com horário vêm primeiro, em ordem');
  const N = (await own.get('/notifications')).data;
  const list = N.notifications || N.rows || N;
  assert.equal(list.filter(n => n.kind === 'note').length, 1, 'lembrete vencido avisa uma vez; o futuro não');
  await own.get('/my-day');
  const N2 = (await own.get('/notifications')).data;
  assert.equal((N2.notifications || N2.rows || N2).filter(n => n.kind === 'note').length, 1, 'sem repetir');
  if (D.today === at(-5).slice(0, 10)) assert.ok(D.agenda.some(a => a.kind === 'note' && a.id === past), 'aparece na agenda de hoje');
  assert.equal((await own.put('/notes/' + later, { remind_at: 'amanhã' })).status, 400);
  assert.equal((await own.put('/notes/' + later, { remind_at: null })).status, 200);
  assert.equal((await other.put('/notes/' + past, { done: true })).status, 404, 'isolado entre empresas');
  assert.equal((await other.del('/notes/' + past)).status, 404);
});

test('bloquear o horário na Agenda e desfazer ao remarcar ou apagar', async () => {
  assert.equal((await own.post('/modules/schedule/toggle', { enabled: true, withDependencies: true })).status, 200);
  // Agenda recém-ligada: o Meu Dia já reconhece a dona como profissional, sem precisar abrir a Agenda antes
  assert.equal((await own.get('/my-day')).data.can_block, true);
  const uid = (await own.get('/bootstrap')).data.user.id;
  RID = (await own.get('/schedule/setup')).data.resources.find(r => r.kind === 'professional' && r.user_id === uid).id;
  assert.ok(RID);
  assert.equal((await other.post('/notes', { body: 'Sem agenda', remind_at: at(120), agenda: true })).status, 400, 'sem Agenda ativa não bloqueia');
  const when = at(24 * 60 * 2), day = when.slice(0, 10);
  assert.equal((await own.post('/notes', { body: 'Bloqueio', remind_at: when, agenda: true, duration_min: 3 })).status, 400, 'duração mínima');
  const id = (await own.post('/notes', { body: 'Visita ao fornecedor', remind_at: when, agenda: true, duration_min: 60 })).data.id;
  let A = (await own.get(`/schedule/appointments?from=${day}&to=${day}`)).data;
  const b = A.blocks.find(x => x.reason === 'Visita ao fornecedor');
  assert.ok(b, 'horário bloqueado na agenda'); assert.equal(b.resource_id, RID); assert.equal(b.starts_at, when);
  assert.equal(Date.parse(b.ends_at + ':00Z') - Date.parse(b.starts_at + ':00Z'), 60 * 6e4);
  assert.ok((await own.get('/my-day')).data.notes.find(n => n.id === id).block_id);
  assert.equal((await own.put('/notes/' + id, { remind_at: at(24 * 60 * 4) })).status, 200);
  A = (await own.get(`/schedule/appointments?from=${day}&to=${day}`)).data;
  assert.ok(!A.blocks.some(x => x.reason === 'Visita ao fornecedor'), 'remarcar libera o horário');
  const id2 = (await own.post('/notes', { body: 'Dentista', remind_at: when, agenda: true })).data.id;
  assert.ok((await own.get(`/schedule/appointments?from=${day}&to=${day}`)).data.blocks.some(x => x.reason === 'Dentista'));
  assert.equal((await own.del('/notes/' + id2)).status, 200);
  assert.ok(!(await own.get(`/schedule/appointments?from=${day}&to=${day}`)).data.blocks.some(x => x.reason === 'Dentista'), 'apagar libera o horário');
});
