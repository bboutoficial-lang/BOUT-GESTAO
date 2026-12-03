'use strict';
// BOUT Health · Prontuário: modelos de anamnese, consentimento (LGPD), anamnese com versão, link público de uso único,
// registro de atendimento (rascunho → assinado, imutável, adendo), fotos, acesso só para quem atendeu, auditoria,
// criptografia no banco (nenhum texto clínico aberto nos arquivos) e isolamento entre empresas.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startServer, client } = require('./helpers');

let S, own, rec, prof, prof2, fin, other, RES1, CUST, PAT, APPT, SESSION, TPL, REC;
const SECRET = 'DORNOJOELHOSECRETA';
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });
const day = (n = 0) => new Date(Date.now() - 3 * 36e5 + n * 864e5).toISOString().slice(0, 10);
async function invite(role, email, name) {
  const roles = (await own.get('/team')).data.roles, inv = await own.post('/invites', { email, roleId: roles.find(r => r.key === role).id });
  const c = client(S.base); await signup(c, name, email, null, { invite: inv.data.link.split('#convite/')[1] }); return c;
}
const uid = async c => (await c.get('/bootstrap')).data.user.id;

before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'enterprise' });
  own = client(S.base);
  await signup(own, 'Bia Estética', 'bia@hc.com', 'Bia Estética');
  assert.equal((await own.post('/modules/health/toggle', { enabled: true, withDependencies: true })).status, 200);
  rec = await invite('reception', 'rec@hc.com', 'Recepção');
  prof = await invite('professional', 'prof@hc.com', 'Dra. Ana');
  prof2 = await invite('professional', 'prof2@hc.com', 'Dr. Beto');
  fin = await invite('finance', 'fin@hc.com', 'Financeiro');
  other = client(S.base); await signup(other, 'Outro', 'outro@hc.com', 'Outra');
  RES1 = (await own.post('/schedule/resources', { kind: 'professional', name: 'Dra. Ana', user_id: await uid(prof) })).data.id;
  await own.post('/schedule/resources', { kind: 'professional', name: 'Dr. Beto', user_id: await uid(prof2) });
  APPT = (await own.post('/schedule/appointments', { resource_id: RES1, date: day(-1), time: '09:00', duration_min: 60, price_cents: 20000, new_customer: { name: 'Paula Paciente', phone: '11977776666' } })).data.ids[0];
  CUST = (await own.get('/schedule/appointments/' + APPT)).data.customer_id;
  PAT = (await rec.post('/health/patients', { customer_id: CUST })).data.id;
});
after(() => S && S.stop());

test('permissões e modelos de anamnese', async () => {
  const st = (await prof.get('/health/setup')).data.can;
  assert.equal(st.clinical, true); assert.equal(st.clinical_all, false);
  assert.equal((await rec.get('/health/setup')).data.can.clinical, false, 'recepção não tem prontuário');
  const T = (await rec.get('/health/clinical/templates')).data;
  assert.equal(T.rows.length, 6, 'modelos padrão: geral, estética, fisioterapia, odontologia, psicologia, nutrição');
  TPL = T.rows.find(t => t.specialty === 'estetica');
  assert.equal((await rec.post('/health/clinical/templates', { name: 'X', questions: [{ label: 'A', type: 'text' }] })).status, 403, 'recepção não cria modelo');
  assert.equal((await prof.post('/health/clinical/templates', { name: 'Ruim', questions: [{ label: 'Escolha', type: 'choice', options: ['Só uma'] }] })).status, 400);
  const n = await prof.post('/health/clinical/templates', { name: 'Peeling', specialty: 'estetica', questions: [{ label: 'Já fez peeling?', type: 'yesno', detail: true, required: true }, { label: 'Fototipo', type: 'choice', options: ['I', 'II', 'III'] }] });
  assert.equal(n.status, 200);
  assert.equal((await prof.put('/health/clinical/templates/' + n.data.id, { archive: true })).status, 200);
});

test('acesso ao prontuário: só quem atendeu, gestor e dono', async () => {
  assert.equal((await rec.get(`/health/patients/${PAT}/chart`)).status, 403, 'recepção não vê');
  assert.equal((await fin.get(`/health/patients/${PAT}/chart`)).status, 403, 'financeiro não vê');
  assert.equal((await prof2.get(`/health/patients/${PAT}/chart`)).status, 403, 'profissional que não atendeu não vê');
  assert.equal((await other.get(`/health/patients/${PAT}/chart`)).status === 200, false, 'isolamento entre empresas');
  const c = await prof.get(`/health/patients/${PAT}/chart`);
  assert.equal(c.status, 200); assert.equal(c.data.consent, null); assert.equal(c.data.can.professional, true);
  assert.equal((await own.get(`/health/patients/${PAT}/chart`)).status, 200, 'dono vê todos');
});

test('consentimento e anamnese com versão', async () => {
  const answers = { queixa: `Manchas no rosto ${SECRET}`, alergias: { value: 'sim', detail: 'Dipirona' }, gestante: 'Não', tipo_pele: 'Mista' };
  assert.equal((await prof.post(`/health/patients/${PAT}/anamneses`, { template_id: TPL.id, answers })).status, 409, 'sem consentimento');
  assert.equal((await rec.post(`/health/patients/${PAT}/consent`, { signer_name: 'Paula Paciente' })).status, 400, 'precisa confirmar');
  assert.equal((await rec.post(`/health/patients/${PAT}/consent`, { signer_name: 'Paula Paciente', accepted: true })).status, 200, 'recepção registra o consentimento');
  assert.equal((await rec.get('/health/patients/' + PAT)).data.consent_active, true);
  assert.equal((await prof.post(`/health/patients/${PAT}/anamneses`, { template_id: TPL.id, answers: { gestante: 'Não' } })).status, 400, 'pergunta obrigatória');
  assert.equal((await prof.post(`/health/patients/${PAT}/anamneses`, { template_id: TPL.id, answers: { queixa: 'x', gestante: 'Talvez' } })).status, 400, 'opção inválida');
  assert.equal((await prof.post(`/health/patients/${PAT}/anamneses`, { template_id: TPL.id, answers, patient_confirmed_name: 'Paula Paciente' })).status, 200);
  assert.equal((await prof.post(`/health/patients/${PAT}/anamneses`, { template_id: TPL.id, answers })).status, 200);
  const C = (await prof.get(`/health/patients/${PAT}/chart`)).data;
  assert.equal(C.anamneses.length, 2); assert.equal(C.anamneses[0].version, 2); assert.equal(C.anamneses[1].version, 1);
  assert.equal(C.anamneses[1].content.answers.alergias.detail, 'Dipirona'); assert.equal(C.anamneses[1].content.signature.name, 'Paula Paciente');
});

test('registro de atendimento: rascunho, assinatura, imutável e adendo', async () => {
  assert.equal((await rec.post('/health/sessions', { appointment_id: APPT, status: 'attended' })).status, 200);
  const C0 = (await prof.get(`/health/patients/${PAT}/chart`)).data;
  assert.equal(C0.sessions.length, 1, 'sessão realizada sem registro aparece no prontuário'); SESSION = C0.sessions[0].id;
  assert.equal((await prof.post(`/health/patients/${PAT}/records`, { session_id: SESSION })).status, 400, 'registro vazio');
  assert.equal((await prof.post(`/health/patients/${PAT}/records`, { date: day(2), evolution: 'x' })).status, 400, 'data futura');
  const r = await prof.post(`/health/patients/${PAT}/records`, { session_id: SESSION, complaint: 'Manchas', procedure: 'Peeling químico', evolution: `Boa resposta ${SECRET}` });
  assert.equal(r.status, 200); assert.equal(r.data.status, 'draft'); REC = r.data.id;
  assert.equal((await own.get(`/health/patients/${PAT}/chart`)).data.records.length, 0, 'rascunho só o autor vê');
  assert.equal((await own.put('/health/records/' + REC, { evolution: 'outro' })).status, 403, 'só o autor edita o rascunho');
  assert.equal((await prof.put('/health/records/' + REC, { complaint: 'Manchas', procedure: 'Peeling químico', evolution: `Boa resposta ${SECRET}`, guidance: 'Filtro solar', sign: true })).status, 200);
  assert.equal((await prof.put('/health/records/' + REC, { evolution: 'mudei' })).status, 409, 'assinado não muda');
  assert.equal((await prof.put('/health/records/' + REC, { discard: true })).status, 409, 'assinado não é descartado');
  assert.equal((await prof.post(`/health/patients/${PAT}/records`, { session_id: SESSION, evolution: 'dup' })).status, 409, 'um registro por sessão');
  assert.equal((await own.post(`/health/records/${REC}/addenda`, { text: 'Retorno em 30 dias' })).status, 200);
  const C = (await own.get(`/health/patients/${PAT}/chart`)).data, x = C.records[0];
  assert.equal(x.status, 'signed'); assert.equal(x.signer_name, 'Dra. Ana'); assert.equal(x.intact, true); assert.equal(x.content.guidance, 'Filtro solar');
  assert.equal(x.addenda.length, 1); assert.equal(C.sessions.length, 0);
  // profissional que não atendeu segue sem acesso; quem atendeu sem agenda futura continua vendo (tem registro)
  assert.equal((await prof2.post(`/health/records/${REC}/addenda`, { text: 'x' })).status, 403);
});

test('fotos antes/depois', async () => {
  assert.equal((await prof.post(`/health/patients/${PAT}/photos`, { photo: 'data:text/html;base64,AAAA' })).status, 400);
  const f = await prof.post(`/health/patients/${PAT}/photos`, { photo: PNG, kind: 'before', caption: 'Rosto', record_id: REC });
  assert.equal(f.status, 200);
  assert.equal((await prof.get('/health/photos/' + f.data.id)).data.photo, PNG);
  assert.equal((await rec.get('/health/photos/' + f.data.id)).status, 403);
  assert.equal((await prof2.post(`/health/photos/${f.data.id}/archive`)).status, 403);
  const C = (await prof.get(`/health/patients/${PAT}/chart`)).data;
  assert.equal(C.photos.length, 1); assert.equal(C.photos[0].caption, 'Rosto'); assert.equal(C.photos[0].record_id, REC);
});

test('anamnese pelo link: consentimento, assinatura e uso único', async () => {
  assert.equal((await rec.post(`/health/patients/${PAT}/consent`, { revoke: true })).status, 200);
  assert.equal((await prof.post(`/health/patients/${PAT}/records`, { evolution: 'x' })).status, 409, 'sem consentimento ativo bloqueia novos registros');
  const l = await rec.post(`/health/patients/${PAT}/anamnesis-link`, { template_id: TPL.id });
  assert.equal(l.status, 200); const token = l.data.link.split('/anamnese/')[1];
  assert.equal((await fetch(`${S.base}/anamnese/${token}`)).status, 200, 'página pública');
  const g = await (await fetch(`${S.base}/api/public/anamnese/${token}`)).json();
  assert.equal(g.patient, 'Paula'); assert.equal(g.needs_consent, true); assert.ok(g.questions.length > 5);
  assert.equal(JSON.stringify(g).includes(SECRET), false, 'link não mostra respostas anteriores');
  const send = body => fetch(`${S.base}/api/public/anamnese/${token}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const answers = { queixa: 'Linhas de expressão', gestante: 'Não' };
  assert.equal((await send({ answers, truth: true, signer_name: 'Paula Paciente' })).status, 400, 'precisa autorizar');
  assert.equal((await send({ answers, consent: true, signer_name: 'Paula Paciente' })).status, 400, 'precisa declarar verdade');
  assert.equal((await send({ answers, consent: true, truth: true, signer_name: 'Paula Paciente' })).status, 200);
  assert.equal((await send({ answers, consent: true, truth: true, signer_name: 'Paula Paciente' })).status, 410, 'uso único');
  const C = (await prof.get(`/health/patients/${PAT}/chart`)).data;
  assert.equal(C.consent.method, 'link'); assert.equal(C.anamneses[0].source, 'link'); assert.equal(C.anamneses[0].version, 3);
  assert.equal(C.anamneses[0].content.signature.name, 'Paula Paciente'); assert.equal(C.links.length, 0);
  // link cancelado não abre
  const l2 = (await rec.post(`/health/patients/${PAT}/anamnesis-link`, { template_id: TPL.id })).data;
  assert.equal((await rec.post(`/health/anamnesis-links/${l2.id}/cancel`)).status, 200);
  assert.equal((await fetch(`${S.base}/api/public/anamnese/${l2.link.split('/anamnese/')[1]}`)).status, 404);
});

test('auditoria, ficha administrativa sem conteúdo clínico e criptografia no banco', async () => {
  const adm = (await rec.get('/health/patients/' + PAT)).data;
  assert.equal(JSON.stringify(adm).includes(SECRET), false);
  assert.equal(adm.history.some(h => /^clinical/.test(h.entity)), false, 'histórico administrativo não lista o prontuário');
  const logs = (await own.get('/audit')).data;
  const rows = logs.rows || logs.items || logs;
  assert.ok(JSON.stringify(rows).includes('clinical_view'), 'leitura do prontuário auditada');
  assert.equal(JSON.stringify(rows).includes(SECRET), false, 'auditoria sem conteúdo clínico');
  // nenhum arquivo do banco (inclusive o WAL) contém o texto clínico aberto
  for (const f of fs.readdirSync(S.dir)) { const p = path.join(S.dir, f); if (fs.statSync(p).isFile()) assert.equal(fs.readFileSync(p).includes(SECRET), false, f); }
  // a BOUT IA não lê o prontuário
  const ai = fs.readFileSync(path.join(__dirname, '..', 'server', 'ai.js'), 'utf8');
  assert.equal(/hlt_records|hlt_anamneses|hlt_clinical|health-clinical/.test(ai), false);
});
