'use strict';
// Perfil Psicólogo: série semanal (remarcar só a terça desta semana preserva as próximas), presença pela recepção,
// honorários pelo financeiro com relatório e recibo sem conteúdo clínico, anotação restrita (só quem escreveu lê),
// PDF das sessões com prévia (intervalo, nº de sessões, páginas) e textos longos com acentos conferidos na primeira e
// última linha, indicador faltas ÷ sessões previstas, isolamento entre empresas. Dados fictícios só neste teste local.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');
const PDF = require('../server/pdf');

let S, own, rec, prof, fin, other, RES, CUST, PAT, APPTS, S1, S2, FEE, PRIV;
const SECRET = 'SEGREDO-CLINICO-SONHO';
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });
const day = (n = 0) => new Date(Date.now() - 3 * 36e5 + n * 864e5).toISOString().slice(0, 10);
const addD = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const wd = d => new Date(d + 'T12:00:00Z').getUTCDay();
const T0 = addD(day(0), 2 - ((wd(day(0)) + 6) % 7) - 1);   // terça desta semana (semana começa na segunda)
async function invite(role, email, name) {
  const roles = (await own.get('/team')).data.roles, inv = await own.post('/invites', { email, roleId: roles.find(r => r.key === role).id });
  const c = client(S.base); await signup(c, name, email, null, { invite: inv.data.link.split('#convite/')[1] }); return c;
}
const uid = async c => (await c.get('/bootstrap')).data.user.id;
const raw = async (c, path) => { const r = await fetch(S.base + '/api/v1' + path, { headers: { cookie: c.cookie() } }); return { status: r.status, type: r.headers.get('content-type'), disp: r.headers.get('content-disposition'), buf: Buffer.from(await r.arrayBuffer()) }; };
const long = n => `Início da sessão ${n}: ação, coração, atenção e emoção. ` + 'O paciente relatou ansiedade antes das provas, dificuldade para dormir e preocupação com a família; trabalhamos respiração e reestruturação cognitiva. '.repeat(12) + `Fim da sessão ${n} — conclusão: manter exercícios diários.`;

before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'enterprise' });
  own = client(S.base);
  await signup(own, 'Dona Psi', 'dona@psi.com', 'Consultório Psi (fictício)');
  for (const m of ['health', 'finance']) assert.equal((await own.post(`/modules/${m}/toggle`, { enabled: true, withDependencies: true })).status, 200);
  rec = await invite('reception', 'rec@psi.com', 'Recepção');
  prof = await invite('professional', 'psi@psi.com', 'Psi. Laura');
  fin = await invite('finance', 'fin@psi.com', 'Financeiro');
  other = client(S.base); await signup(other, 'Outra', 'outra@psi.com', 'Outro Consultório (fictício)');
  assert.equal((await other.post('/modules/health/toggle', { enabled: true, withDependencies: true })).status, 200);
  RES = (await own.post('/schedule/resources', { kind: 'professional', name: 'Psi. Laura', user_id: await uid(prof) })).data.id;
  const r = await rec.post('/schedule/appointments', { resource_id: RES, date: addD(T0, -14), time: '09:00', duration_min: 50, force: true, repeat: { mode: 'weekly', count: 6 }, new_customer: { name: 'Paciente Psi (fictício)', phone: '11944443333' } });
  assert.equal(r.status, 200, JSON.stringify(r.data)); APPTS = r.data.ids;
  CUST = (await own.get('/schedule/appointments/' + APPTS[0])).data.customer_id;
  PAT = (await rec.post('/health/patients', { customer_id: CUST })).data.id;
});
after(() => S && S.stop());

test('série semanal: remarcar só a terça desta semana preserva as próximas terças', async () => {
  const A = async i => (await rec.get('/schedule/appointments/' + APPTS[i])).data;
  assert.equal(wd(T0), 2); for (let i = 0; i < 6; i++) { const a = await A(i); assert.equal(wd(a.starts_at.slice(0, 10)), 2); assert.equal(a.starts_at.slice(0, 10), addD(T0, (i - 2) * 7)); }
  const mv = await rec.put('/schedule/appointments/' + APPTS[2], { date: addD(T0, 1), time: '15:00', duration_min: 50, force: true });
  assert.equal(mv.status, 200, JSON.stringify(mv.data));
  assert.equal((await A(2)).starts_at.slice(0, 16), addD(T0, 1) + 'T15:00');
  for (const i of [3, 4, 5]) { const a = await A(i); assert.equal(a.starts_at.slice(0, 16), addD(T0, (i - 2) * 7) + 'T09:00', 'as próximas terças continuam'); }
  assert.equal((await A(1)).starts_at.slice(0, 16), addD(T0, -7) + 'T09:00', 'a anterior também');
});

test('presença pela recepção, honorários pelo financeiro, relatório e recibo sem conteúdo clínico', async () => {
  // valor por sessão e responsável financeiro (dados administrativos)
  assert.equal((await rec.put('/health/patients/' + PAT, { session_price_cents: 18000, payer_name: 'Mãe Teste (fictícia)', payer_document: '123.456.789-09', payer_email: 'x' })).status, 400, 'e-mail inválido');
  assert.equal((await rec.put('/health/patients/' + PAT, { session_price_cents: 18000, payer_name: 'Mãe Teste (fictícia)', payer_document: '123.456.789-09', payer_phone: '11933332222' })).status, 200);
  assert.equal((await rec.post('/health/sessions', { appointment_id: APPTS[0], status: 'attended', charge: true })).status, 403, 'recepção não lança honorários');
  const a = await rec.post('/health/sessions', { appointment_id: APPTS[0], status: 'attended' });
  assert.equal(a.status, 200); S1 = a.data.id; assert.equal(a.data.price_cents, 18000, 'valor por sessão do paciente');
  S2 = (await rec.post('/health/sessions', { appointment_id: APPTS[1], status: 'no_show' })).data.id;
  // anotação restrita da psicóloga na sessão
  const pr = await prof.post(`/health/patients/${PAT}/records`, { session_id: S1, evolution: `Relato: ${SECRET}`, private: true, sign: false });
  assert.equal(pr.status, 409, 'sem consentimento não registra');
  await rec.post(`/health/patients/${PAT}/consent`, { signer_name: 'Mãe Teste', accepted: true });
  const p2 = await prof.post(`/health/patients/${PAT}/records`, { session_id: S1, evolution: `Relato: ${SECRET}`, private: true, sign: true });
  assert.equal(p2.status, 200); PRIV = p2.data.id;
  // financeiro lança e confirma
  assert.equal((await rec.post(`/health/sessions/${S1}/charge`, {})).status, 403);
  const ch = await fin.post(`/health/sessions/${S1}/charge`, {});
  assert.equal(ch.status, 200, JSON.stringify(ch.data)); FEE = ch.data.fin_entry_id;
  assert.equal((await fin.post(`/health/sessions/${S1}/charge`, {})).status, 409, 'não lança duas vezes');
  assert.equal((await raw(fin, `/health/fees/${FEE}/receipt`)).status, 409, 'recibo só depois do pagamento');
  const F = (await fin.get(`/health/fees?from=${addD(T0, -30)}&to=${addD(T0, 30)}`)).data;
  const row = F.rows.find(x => x.id === FEE);
  assert.equal(row.amount_cents, 18000); assert.equal(row.payer_name, 'Mãe Teste (fictícia)'); assert.equal(F.open_cents, 18000);
  assert.equal((await fin.post(`/finance/entries/${FEE}/pay`, {})).status, 200);
  const T = (await fin.get('/health/today')).data; assert.ok(Array.isArray(T.fees));
  assert.equal((await rec.get('/health/today')).data.fees, null, 'recepção não vê honorários');
  // relatório financeiro: valor e data, sem conteúdo clínico
  const csv = await raw(fin, `/health/fees/export?from=${addD(T0, -30)}&to=${addD(T0, 30)}`);
  assert.equal(csv.status, 200); assert.match(csv.type, /text\/csv/);
  const txt = csv.buf.toString('utf8');
  assert.ok(txt.includes('180,00') && txt.includes(addD(T0, -14).split('-').reverse().join('/')), 'valor e data');
  assert.ok(txt.includes('Mãe Teste (fictícia)') && txt.includes('Pago'));
  assert.ok(!txt.includes(SECRET) && !txt.includes('Relato'), 'sem conteúdo clínico');
  assert.equal((await raw(rec, `/health/fees/export`)).status, 403);
  // recibo ao responsável financeiro
  const rc = await raw(fin, `/health/fees/${FEE}/receipt`);
  assert.equal(rc.status, 200); assert.equal(rc.type, 'application/pdf'); assert.ok(rc.buf.slice(0, 5).toString() === '%PDF-');
  const lines = PDF.textOf(rc.buf).join('\n');
  assert.ok(lines.includes('RECIBO') && lines.includes('Mãe Teste (fictícia)') && lines.includes('123.456.789-09') && lines.includes('R$ 180,00'), lines);
  assert.ok(lines.includes('Psi. Laura'));
  assert.ok(!lines.includes(SECRET) && !lines.includes('Relato'), 'recibo sem conteúdo clínico');
  assert.equal((await raw(rec, `/health/fees/${FEE}/receipt`)).status, 403, 'recepção não emite recibo');
  // notificações e lembretes não levam o conteúdo da sessão
  for (const c of [own, prof, rec, fin]) assert.ok(!JSON.stringify((await c.get('/notifications')).data).includes(SECRET));
  const ap = JSON.stringify((await rec.get('/schedule/appointments/' + APPTS[0])).data);
  assert.ok(!ap.includes(SECRET), 'agenda sem conteúdo clínico');
});

test('anotação restrita: só a psicóloga lê; nem a visão geral, nem a recepção, nem o financeiro', async () => {
  const mine = (await prof.get(`/health/patients/${PAT}/chart`)).data.records.find(r => r.id === PRIV);
  assert.equal(mine.private, true); assert.match(mine.content.evolution, new RegExp(SECRET));
  const Cown = (await own.get(`/health/patients/${PAT}/chart`)).data;
  assert.equal(Cown.records.find(r => r.id === PRIV), undefined, 'dono (visão geral) não lê a anotação restrita');
  assert.ok(!JSON.stringify(Cown).includes(SECRET));
  assert.equal((await own.post(`/health/records/${PRIV}/addenda`, { text: 'x' })).status, 404);
  assert.ok(!JSON.stringify((await own.get(`/health/patients/${PAT}/records/export`)).data).includes(SECRET));
  assert.equal((await rec.get(`/health/patients/${PAT}/chart`)).status, 403);
  assert.equal((await fin.get(`/health/patients/${PAT}/chart`)).status, 403);
  assert.ok(!JSON.stringify((await rec.get('/health/patients/' + PAT)).data).includes(SECRET));
});

test('PDF: prévia com intervalo, sessões e páginas; 3 sessões longas com acentos conferidas na 1ª e última linha', async () => {
  const dates = [day(-6), day(-4), day(-2)], texts = [1, 2, 3].map(long);
  for (let i = 0; i < 3; i++) assert.equal((await prof.post(`/health/patients/${PAT}/records`, { date: dates[i], evolution: texts[i], sign: true })).status, 200);
  const from = day(-7), to = day(-1);
  const pv = (await prof.get(`/health/patients/${PAT}/records/pdf?from=${from}&to=${to}&preview=1`)).data;
  assert.equal(pv.from, from); assert.equal(pv.to, to); assert.equal(pv.sessions, 3); assert.ok(pv.pages >= 1); assert.deepEqual(pv.warnings, []);
  texts.forEach((t, i) => {
    const w = PDF.wrap(t, 2).lines.map(l => l.trim());
    assert.equal(pv.items[i].date, dates[i]); assert.equal(pv.items[i].first, w[0], 'primeira linha'); assert.equal(pv.items[i].last, w[w.length - 1], 'última linha');
    assert.ok(pv.items[i].first.startsWith(`Início da sessão ${i + 1}: ação, coração`)); assert.ok(pv.items[i].last.endsWith('manter exercícios diários.'));
  });
  const f = await raw(prof, `/health/patients/${PAT}/records/pdf?from=${from}&to=${to}`);
  assert.equal(f.status, 200); assert.equal(f.type, 'application/pdf'); assert.match(f.disp, /attachment/);
  const L = PDF.textOf(f.buf).map(l => l.trim());
  for (const it of pv.items) { assert.ok(L.includes(it.first), 'primeira linha no PDF: ' + it.first); assert.ok(L.includes(it.last), 'última linha no PDF: ' + it.last); }
  assert.ok(L.includes(`Sessão 1 de 3 · ${dates[0].split('-').reverse().join('/')} · Evolução`));
  assert.ok(L.some(l => l.endsWith(`Página ${pv.pages} de ${pv.pages}`)), 'paginação');
  assert.ok(L.join(' ').includes('3 sessão(ões)'));
  // texto com caractere fora da fonte: a prévia avisa antes de emitir
  await prof.post(`/health/patients/${PAT}/records`, { date: day(-1), evolution: 'Paciente trouxe desenho 🙂', sign: true });
  assert.equal((await prof.get(`/health/patients/${PAT}/records/pdf?from=${day(-1)}&to=${day(-1)}&preview=1`)).data.warnings.length, 1);
  // o dono emite o PDF sem a anotação restrita; recepção e financeiro não emitem
  const o = await raw(own, `/health/patients/${PAT}/records/pdf`);
  assert.equal(o.status, 200); assert.ok(!PDF.textOf(o.buf).join(' ').includes(SECRET));
  assert.ok(PDF.textOf((await raw(prof, `/health/patients/${PAT}/records/pdf`)).buf).join(' ').includes(SECRET), 'a autora vê a própria anotação');
  assert.equal((await raw(rec, `/health/patients/${PAT}/records/pdf?preview=1`)).status, 403);
  assert.equal((await raw(fin, `/health/patients/${PAT}/records/pdf`)).status, 403);
  assert.equal((await prof.get(`/health/patients/${PAT}/records/pdf?from=2001-01-01&to=2001-01-02&preview=1`)).status, 404, 'intervalo sem sessões');
  assert.ok((await own.get('/audit')).data.rows.some(a => a.action === 'clinical_pdf'));
});

test('indicador faltas ÷ sessões previstas, Painel Hoje e isolamento entre empresas', async () => {
  const from = addD(T0, -14), to = day(0);
  const A = (await rec.get(`/health/absence?from=${from}&to=${to}`)).data;
  assert.equal(A.missed, 1); assert.ok(A.expected >= 2); assert.equal(A.pct, Math.round(1 / A.expected * 1000) / 10);
  assert.equal(A.rows.length, 1); assert.equal(A.rows[0].patient_id, PAT); assert.equal(A.rows[0].origin, 'agenda');
  const E = (await other.get('/health/absence')).data; assert.equal(E.expected, 0); assert.equal(E.pct, null, 'sem base no período');
  assert.equal((await rec.get('/health/absence?unit=xyz')).status, 400);
  const T = (await prof.get('/health/today')).data;
  assert.ok(T.absence && 'pct' in T.absence); assert.ok(Array.isArray(T.sessions)); assert.ok(Array.isArray(T.returns));
  // outra empresa não acessa registro, anexo, PDF, recibo nem relatório
  assert.notEqual((await other.get(`/health/patients/${PAT}/chart`)).status, 200);
  assert.notEqual((await raw(other, `/health/patients/${PAT}/records/pdf`)).status, 200);
  assert.equal((await raw(other, `/health/fees/${FEE}/receipt`)).status === 200, false);
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const ph = (await prof.post(`/health/patients/${PAT}/photos`, { photo: PNG, record_id: PRIV })).data.id;
  assert.notEqual((await other.get('/health/photos/' + ph)).status, 200, 'anexo de outra empresa');
  assert.equal((await own.get('/health/photos/' + ph)).status, 404, 'anexo da anotação restrita');
  assert.equal((await prof.get('/health/photos/' + ph)).status, 200);
  assert.equal((await other.post(`/health/sessions/${S1}/charge`, {})).status === 200, false);
  const csv = await raw(other, '/health/fees/export');
  assert.ok(!csv.buf.toString('utf8').includes('Paciente Psi'), 'relatório só da própria empresa');
});

test('perfil Psicólogo v2 abre no Painel Hoje com solo ou equipe', async () => {
  const c = client(S.base); await signup(c, 'Nova', 'nova@psi.com', 'Psi Nova (fictícia)');
  const o = (await c.get('/onboarding/options')).data.segments.find(s => s.key === 'psicologia');
  assert.equal(o.name, 'Psicólogo'); assert.equal(o.version, 2); assert.equal(o.home, 'saude?aba=hoje'); assert.equal(o.home_module, 'health');
  const r = await c.post('/onboarding/complete', { name: 'Psi Nova (fictícia)', segment: 'psicologia', team_mode: 'solo', theme: 'clinic-minimal', colorMode: 'light', modules: ['schedule', 'health', 'finance'] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const P = (await c.get('/profiles')).data.current; assert.equal(P.key, 'psicologia'); assert.equal(P.version, 2); assert.equal(P.team_mode, 'solo');
  assert.equal((await c.get('/health/today')).data.profile, 'psicologia');
});
