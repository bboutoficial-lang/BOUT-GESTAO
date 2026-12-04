'use strict';
// BOUT Health · Prontuário: modelos de anamnese por especialidade, consentimento do paciente (LGPD), anamneses com versão,
// registros de atendimento (evolução) assinados e imutáveis com adendos, fotos antes/depois e link público de anamnese.
// Segurança: todo conteúdo clínico é criptografado (AES-256-GCM, chave derivada de APP_KEY), o acesso exige
// health.clinical (só pacientes que o profissional atendeu ou tem agendados) ou health.clinical_all (todos), toda leitura
// do prontuário vai para a auditoria (sem conteúdo) e nada daqui é lido pela BOUT IA nem pelo painel da plataforma.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const D = require('./db');
const { fail, readJson, ipOf, rateLimit, send, V, HttpError } = require('./http');
const { can, need } = require('./access');
const audit = require('./audit');

const TZ = -3 * 36e5;
const today = () => new Date(Date.now() + TZ).toISOString().slice(0, 10);
const locStamp = s => new Date(Date.parse(s) + TZ).toISOString().slice(0, 16).split('T').map((p, i) => i ? p : p.split('-').reverse().join('/')).join(' ');
const sha = t => crypto.createHash('sha256').update(t).digest('hex');
const LOG = (ctx, req, action, entity, id, changes) => audit.log({ companyId: ctx.company.id, userId: ctx.user.id, action, entity, entityId: id, changes, ip: ipOf(req) });
const PUBLIC_URL = () => (process.env.PUBLIC_URL || '').replace(/\/$/, '');
const IMG = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
const LINK_DAYS = 7;
const TERMS_VERSION = '2026-12';
const terms = company => `Autorizo ${company} a coletar, guardar e usar meus dados de saúde (anamnese, registros de atendimento e fotos) exclusivamente para o meu atendimento, com acesso restrito aos profissionais responsáveis, conforme a Lei Geral de Proteção de Dados (Lei 13.709/2018). Posso pedir acesso, correção ou a revogação desta autorização a qualquer momento; os registros já feitos continuam guardados pelo prazo exigido por lei.`;

/* ---------- criptografia (AES-256-GCM) ---------- */
let KEY = null;
function key() {
  if (KEY) return KEY;
  let base = process.env.APP_KEY ? Buffer.from(process.env.APP_KEY) : null;
  if (!base) {                                    // sem APP_KEY (ambiente local): chave aleatória guardada na pasta de dados
    const dir = process.env.DATA_DIR || path.join(__dirname, '..', 'data'), f = path.join(dir, 'clinical.key');
    try { base = fs.readFileSync(f); }
    catch (_) { fs.mkdirSync(dir, { recursive: true }); try { fs.writeFileSync(f, crypto.randomBytes(32), { mode: 0o600, flag: 'wx' }); } catch (e) { if (e.code !== 'EEXIST') throw e; } base = fs.readFileSync(f); }
  }
  const k = Buffer.from(crypto.hkdfSync('sha256', base, 'bout-health-clinical', 'clinical-v1', 32));
  const fp = crypto.createHmac('sha256', k).update('bout-clinical-fingerprint').digest('hex');
  const row = D.get('SELECT fingerprint FROM hlt_clinical_key WHERE id=1');
  if (!row) D.run('INSERT OR IGNORE INTO hlt_clinical_key (id, fingerprint, created_at) VALUES (1,?,?)', fp, D.now());
  else if (row.fingerprint !== fp) { console.error('[health] chave do prontuário diferente da original (APP_KEY mudou?)'); fail(503, 'Prontuário indisponível: a chave de segurança do servidor mudou. Restaure a APP_KEY original.'); }
  return (KEY = k);
}
function enc(obj, aad) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key(), iv); c.setAAD(Buffer.from(aad));
  const ct = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return 'v1.' + Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64');
}
function dec(s, aad) {
  if (!s) return null;
  try {
    const b = Buffer.from(s.slice(3), 'base64'), d = crypto.createDecipheriv('aes-256-gcm', key(), b.subarray(0, 12)); d.setAAD(Buffer.from(aad)); d.setAuthTag(b.subarray(12, 28));
    return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'));
  } catch (e) { if (e && e.status) throw e; console.error('[health] falha ao abrir conteúdo clínico', aad); return { _error: 'Conteúdo ilegível' }; }
}

/* ---------- modelos de anamnese ---------- */
const SPECIALTIES = { geral: 'Geral', estetica: 'Estética', fisioterapia: 'Fisioterapia', odontologia: 'Odontologia', psicologia: 'Psicologia', nutricao: 'Nutrição', outra: 'Outra' };
const QTYPES = ['text', 'long', 'yesno', 'choice', 'number'];
const q = (id, label, type, extra = {}) => ({ id, label, type, ...extra });
const yn = (id, label) => q(id, label, 'yesno', { detail: true });
const COMMON = { meds: yn('medicamentos', 'Usa algum medicamento contínuo? Se sim, qual?'), allergy: yn('alergias', 'Tem alergia a medicamentos, alimentos ou outras substâncias? Se sim, qual?'),
  disease: yn('doencas', 'Possui alguma doença ou condição de saúde (ex.: diabetes, hipertensão)? Se sim, qual?'), surgery: yn('cirurgias', 'Já fez alguma cirurgia? Se sim, qual e quando?'),
  pregnant: q('gestante', 'Está gestante ou amamentando?', 'choice', { options: ['Não', 'Sim', 'Não se aplica'] }), smoke: q('fuma', 'Fuma?', 'choice', { options: ['Não', 'Sim', 'Ex-fumante'] }),
  alcohol: q('alcool', 'Consome bebida alcoólica?', 'choice', { options: ['Não', 'Socialmente', 'Frequentemente'] }), exercise: q('atividade', 'Pratica atividade física?', 'choice', { options: ['Não', '1 a 2 vezes por semana', '3 vezes ou mais por semana'] }) };
const DEFAULTS = [
  { name: 'Anamnese geral', specialty: 'geral', questions: [q('queixa', 'Qual o motivo da consulta?', 'long', { required: true }), COMMON.disease, COMMON.meds, COMMON.allergy, COMMON.surgery, COMMON.pregnant, COMMON.smoke, COMMON.alcohol, COMMON.exercise, q('familia', 'Histórico de doenças na família', 'long'), q('obs', 'Outras informações que considera importantes', 'long')] },
  { name: 'Anamnese de estética', specialty: 'estetica', questions: [q('queixa', 'O que você deseja melhorar ou tratar?', 'long', { required: true }), yn('procedimentos', 'Já fez procedimentos estéticos? Se sim, quais e quando?'), COMMON.allergy, yn('medicamentos', 'Usa algum medicamento (incluindo anticoagulante, isotretinoína/Roacutan, anticoncepcional)? Se sim, qual?'), COMMON.pregnant, yn('pele', 'Tem alguma doença de pele (ex.: acne, rosácea, melasma, psoríase)? Se sim, qual?'), q('queloide', 'Tem tendência a queloide ou cicatriz alta?', 'yesno'), q('herpes', 'Tem herpes labial recorrente?', 'yesno'), COMMON.disease, q('metal', 'Usa marcapasso ou tem implante metálico?', 'yesno', { detail: true }), q('sol', 'Com que frequência se expõe ao sol?', 'choice', { options: ['Raramente', 'Às vezes', 'Diariamente'] }), q('filtro', 'Usa protetor solar?', 'choice', { options: ['Diariamente', 'Às vezes', 'Não uso'] }), q('tipo_pele', 'Como você considera sua pele?', 'choice', { options: ['Seca', 'Normal', 'Mista', 'Oleosa', 'Não sei'] }), q('expectativa', 'Qual a sua expectativa com o tratamento?', 'long')] },
  { name: 'Anamnese de fisioterapia', specialty: 'fisioterapia', questions: [q('queixa', 'Qual a queixa principal?', 'long', { required: true }), q('local', 'Onde é a dor ou o incômodo?', 'text'), q('dor', 'Intensidade da dor hoje (0 a 10)', 'number'), q('inicio', 'Desde quando sente isso?', 'text'), q('piora', 'O que piora ou melhora?', 'long'), yn('exames', 'Tem exames de imagem (raio-X, ressonância)? Se sim, quais?'), COMMON.surgery, COMMON.disease, COMMON.meds, q('trabalho', 'Profissão e posição de trabalho (sentado, em pé…)', 'text'), COMMON.exercise] },
  { name: 'Anamnese odontológica', specialty: 'odontologia', questions: [q('queixa', 'Qual o motivo da consulta?', 'long', { required: true }), q('ultima', 'Quando foi sua última consulta ao dentista?', 'text'), q('sangramento', 'Sua gengiva sangra ao escovar?', 'yesno'), q('sensibilidade', 'Sente sensibilidade nos dentes?', 'yesno'), yn('dor', 'Está com dor? Se sim, onde?'), yn('anestesia', 'Já teve reação a anestesia? Se sim, qual?'), COMMON.allergy, COMMON.meds, yn('coracao', 'Tem problema cardíaco ou de pressão? Se sim, qual?'), q('diabetes', 'Tem diabetes?', 'yesno'), q('anticoagulante', 'Usa anticoagulante (afina o sangue)?', 'yesno'), COMMON.pregnant, COMMON.smoke, q('escovacao', 'Quantas vezes escova os dentes por dia?', 'choice', { options: ['1 vez', '2 vezes', '3 vezes ou mais'] }), q('fio', 'Usa fio dental?', 'choice', { options: ['Diariamente', 'Às vezes', 'Não uso'] })] },
  { name: 'Anamnese de psicologia', specialty: 'psicologia', questions: [q('motivo', 'O que te trouxe à terapia?', 'long', { required: true }), yn('anterior', 'Já fez acompanhamento psicológico ou psiquiátrico? Se sim, quando?'), yn('medicacao', 'Usa medicação psiquiátrica? Se sim, qual?'), q('sono', 'Como está o seu sono?', 'choice', { options: ['Durmo bem', 'Dificuldade para dormir', 'Acordo durante a noite', 'Durmo demais'] }), q('apetite', 'Como está o seu apetite?', 'choice', { options: ['Normal', 'Diminuído', 'Aumentado'] }), q('apoio', 'Com quem você mora e com quem pode contar?', 'long'), q('expectativa', 'O que espera da terapia?', 'long')] },
  { name: 'Anamnese de nutrição', specialty: 'nutricao', questions: [q('objetivo', 'Qual o seu objetivo?', 'long', { required: true }), q('peso', 'Peso atual (kg)', 'number'), q('altura', 'Altura (cm)', 'number'), COMMON.disease, COMMON.meds, yn('intolerancia', 'Tem alergia ou intolerância alimentar? Se sim, qual?'), q('refeicoes', 'Quantas refeições faz por dia?', 'number'), q('agua', 'Quanto de água bebe por dia?', 'choice', { options: ['Menos de 1 litro', '1 a 2 litros', 'Mais de 2 litros'] }), q('intestino', 'Como funciona o seu intestino?', 'choice', { options: ['Regular', 'Preso', 'Solto'] }), COMMON.exercise, COMMON.alcohol, q('preferencias', 'Alimentos de que gosta e de que não gosta', 'long')] },
];
function ensureTemplates(ctx) {
  const cid = ctx.company.id; if (D.get('SELECT 1 FROM hlt_anamnesis_templates WHERE company_id=? LIMIT 1', cid)) return;
  const t = D.now(); D.tx(() => { for (const x of DEFAULTS) D.run('INSERT INTO hlt_anamnesis_templates (id, company_id, name, specialty, questions_json, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)', D.uuid(), cid, x.name, x.specialty, JSON.stringify(x.questions), ctx.user.id, t, t); });
}
function readQuestions(list) {
  if (!Array.isArray(list) || !list.length) fail(400, 'Adicione pelo menos uma pergunta'); if (list.length > 60) fail(400, 'Máximo de 60 perguntas');
  const ids = new Set();
  return list.map((x, i) => {
    if (!x || typeof x !== 'object') fail(400, 'Pergunta inválida');
    let id = typeof x.id === 'string' && /^[a-z0-9_]{1,30}$/.test(x.id) ? x.id : 'p' + (i + 1); while (ids.has(id)) id += '_'; ids.add(id);
    const o = { id, label: V.str(x.label, { name: `Pergunta ${i + 1}`, required: true, max: 200 }), type: V.oneOf(x.type, QTYPES, `Tipo da pergunta ${i + 1}`) };
    if (o.type === 'choice') {
      const opt = Array.isArray(x.options) ? [...new Set(x.options.map(s => V.str(s, { name: 'Opção', max: 80 })).filter(Boolean))] : [];
      if (opt.length < 2 || opt.length > 12) fail(400, `A pergunta ${i + 1} precisa de 2 a 12 opções`); o.options = opt;
    }
    if (o.type === 'yesno' && x.detail) o.detail = true;
    if (x.required) o.required = true;
    return o;
  });
}
// valida as respostas contra as perguntas do modelo
function readAnswers(questions, ans) {
  if (!ans || typeof ans !== 'object' || Array.isArray(ans)) fail(400, 'Respostas inválidas');
  const out = {};
  for (const x of questions) {
    let v = ans[x.id], det = null;
    if (x.type === 'yesno') { if (v && typeof v === 'object') { det = v.detail; v = v.value; } v = v === '' || v == null ? null : V.oneOf(v, ['sim', 'nao'], x.label); if (v === 'sim' && x.detail) det = V.str(det, { name: x.label, max: 500 }); else det = null; }
    else if (x.type === 'choice') v = v === '' || v == null ? null : V.oneOf(v, x.options, x.label);
    else if (x.type === 'number') { if (v === '' || v == null) v = null; else { const n = Number(String(v).replace(',', '.')); if (!Number.isFinite(n) || Math.abs(n) > 1e6) fail(400, `${x.label}: número inválido`); v = n; } }
    else v = V.str(v, { name: x.label, max: x.type === 'long' ? 4000 : 500 });
    if (x.required && (v === null || v === undefined)) fail(400, `Responda: ${x.label}`);
    if (v !== null && v !== undefined) out[x.id] = det ? { value: v, detail: det } : v;
  }
  return out;
}

/* ---------- acesso ---------- */
const getPatient = (ctx, id) => { const p = D.get('SELECT p.*, c.name, c.phone, c.email FROM hlt_patients p JOIN customers c ON c.id=p.customer_id WHERE p.id=? AND p.company_id=?', id, ctx.company.id); if (!p) fail(404, 'Paciente não encontrado'); return p; };
// profissional da agenda ligado ao usuário ganha o cadastro do Health na primeira vez (como em /health/setup)
const myProfs = ctx => {
  for (const r of D.all("SELECT r.id FROM sch_resources r WHERE r.company_id=? AND r.user_id=? AND r.kind='professional' AND r.archived_at IS NULL AND NOT EXISTS (SELECT 1 FROM hlt_professionals h WHERE h.company_id=r.company_id AND h.resource_id=r.id)", ctx.company.id, ctx.user.id)) {
    const t = D.now(); try { D.run('INSERT INTO hlt_professionals (id, company_id, resource_id, created_at, updated_at) VALUES (?,?,?,?,?)', D.uuid(), ctx.company.id, r.id, t, t); } catch (_) { /* criado em paralelo */ }
  }
  return D.all('SELECT h.id, h.resource_id, h.council FROM hlt_professionals h JOIN sch_resources r ON r.id=h.resource_id WHERE h.company_id=? AND r.user_id=? AND h.archived_at IS NULL AND r.archived_at IS NULL', ctx.company.id, ctx.user.id);
};
function chartAccess(ctx, patientId) {
  need(ctx, 'health.clinical'); const p = getPatient(ctx, patientId);
  if (can(ctx, 'health.clinical_all')) return p;
  const mine = myProfs(ctx), ids = mine.map(m => m.id), res = mine.map(m => m.resource_id), ph = a => a.map(() => '?').join(',');
  const ok = D.get(`SELECT 1 FROM hlt_records WHERE company_id=? AND patient_id=? AND created_by=? LIMIT 1`, ctx.company.id, p.id, ctx.user.id)
    || (mine.length && (D.get(`SELECT 1 FROM hlt_sessions WHERE company_id=? AND patient_id=? AND canceled_at IS NULL AND professional_id IN (${ph(ids)}) LIMIT 1`, ctx.company.id, p.id, ...ids)
      || D.get(`SELECT 1 FROM hlt_records WHERE company_id=? AND patient_id=? AND professional_id IN (${ph(ids)}) LIMIT 1`, ctx.company.id, p.id, ...ids)
      || D.get(`SELECT 1 FROM sch_appointments WHERE company_id=? AND customer_id=? AND status<>'canceled' AND resource_id IN (${ph(res)}) LIMIT 1`, ctx.company.id, p.customer_id, ...res)
      || D.get(`SELECT 1 FROM hlt_encounters WHERE company_id=? AND patient_id=? AND status<>'canceled' AND professional_id IN (${ph(ids)}) LIMIT 1`, ctx.company.id, p.id, ...ids)));
  if (!ok) fail(403, mine.length ? 'Você só vê o prontuário de pacientes que atendeu ou que estão agendados com você.' : 'Seu usuário não está ligado a um profissional da agenda. Peça ao gestor para ligar seu usuário na Agenda ou liberar o acesso a todos os prontuários.');
  return p;
}
const activeConsent = (cid, patientId) => D.get('SELECT * FROM hlt_consents WHERE company_id=? AND patient_id=? AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 1', cid, patientId);
const needConsent = (ctx, p) => { if (!activeConsent(ctx.company.id, p.id)) fail(409, 'Registre antes o consentimento do paciente para o uso dos dados de saúde.'); };
const companyName = cid => { const c = D.get('SELECT c.name, b.display_name FROM companies c LEFT JOIN company_branding b ON b.company_id=c.id WHERE c.id=?', cid); return (c && (c.display_name || c.name)) || 'a clínica'; };

/* ---------- registros de atendimento ---------- */
const FIELDS = [['complaint', 'Queixa / motivo'], ['procedure', 'Procedimento realizado'], ['evolution', 'Evolução'], ['guidance', 'Orientações e conduta']];
function readRecord(b) {
  const c = {}; for (const [k, n] of FIELDS) { const v = V.str(b[k], { name: n, max: 5000 }); if (v) c[k] = v; }
  if (!Object.keys(c).length) fail(400, 'Escreva o registro do atendimento'); return c;
}
// rascunho em andamento: pode ficar vazio (salvamento automático)
function readLoose(b) { const c = {}; for (const [k, n] of FIELDS) { const v = V.str(b[k], { name: n, max: 5000 }); if (v) c[k] = v; } return c; }
const recordHash = (r, content) => sha(JSON.stringify({ patient: r.patient_id, date: r.date, content }));
function sign(ctx, r, content) {
  const me = D.get('SELECT name FROM users WHERE id=?', ctx.user.id), prof = r.professional_id ? D.get('SELECT council FROM hlt_professionals WHERE id=?', r.professional_id) : null;
  D.run("UPDATE hlt_records SET status='signed', content_hash=?, signer_name=?, signer_council=?, signed_at=?, updated_at=? WHERE id=? AND status='draft'", recordHash(r, content), me.name, prof && prof.council || null, D.now(), D.now(), r.id);
}

function register(on) {
  /* ----- modelos ----- */
  on('GET', '/health/clinical/templates', ctx => {
    if (!can(ctx, 'health.clinical') && !can(ctx, 'health.manage')) need(ctx, 'health.clinical');
    ensureTemplates(ctx);
    return { specialties: SPECIALTIES, types: QTYPES, rows: D.all('SELECT * FROM hlt_anamnesis_templates WHERE company_id=? ORDER BY archived_at IS NOT NULL, name COLLATE NOCASE', ctx.company.id).map(t => ({ ...t, questions_json: undefined, questions: JSON.parse(t.questions_json) })) };
  });
  const readTpl = b => ({ name: V.str(b.name, { name: 'Nome do modelo', required: true, max: 80 }), specialty: V.oneOf(b.specialty, Object.keys(SPECIALTIES), 'Especialidade', 'geral'), questions: readQuestions(b.questions) });
  on('POST', '/health/clinical/templates', async (ctx, req) => {
    need(ctx, 'health.clinical'); const o = readTpl(await readJson(req)), id = D.uuid(), t = D.now();
    D.run('INSERT INTO hlt_anamnesis_templates (id, company_id, name, specialty, questions_json, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)', id, ctx.company.id, o.name, o.specialty, JSON.stringify(o.questions), ctx.user.id, t, t);
    LOG(ctx, req, 'create', 'clinical_template', id, { name: o.name, perguntas: o.questions.length }); return { id };
  });
  on('PUT', '/health/clinical/templates/:id', async (ctx, req, P) => {
    need(ctx, 'health.clinical'); const old = D.get('SELECT * FROM hlt_anamnesis_templates WHERE id=? AND company_id=?', P.id, ctx.company.id); if (!old) fail(404, 'Modelo não encontrado');
    const b = await readJson(req);
    if (b.archive !== undefined) { D.run('UPDATE hlt_anamnesis_templates SET archived_at=?, updated_at=? WHERE id=?', b.archive ? D.now() : null, D.now(), old.id); LOG(ctx, req, b.archive ? 'archive' : 'restore', 'clinical_template', old.id); return { ok: true }; }
    const o = readTpl(b);   // anamneses já preenchidas guardam a cópia das perguntas: editar o modelo não muda o passado
    D.run('UPDATE hlt_anamnesis_templates SET name=?, specialty=?, questions_json=?, updated_at=? WHERE id=?', o.name, o.specialty, JSON.stringify(o.questions), D.now(), old.id);
    LOG(ctx, req, 'update', 'clinical_template', old.id, { name: o.name, perguntas: o.questions.length }); return { ok: true };
  });

  /* ----- prontuário do paciente ----- */
  on('GET', '/health/patients/:id/chart', (ctx, req, P) => {
    const p = chartAccess(ctx, P.id), cid = ctx.company.id, all = can(ctx, 'health.clinical_all'), print = new URL(req.url, 'http://x').searchParams.get('print') === '1';
    const users = new Map(); const uname = id => { if (!id) return null; if (!users.has(id)) users.set(id, (D.get('SELECT name FROM users WHERE id=?', id) || {}).name || null); return users.get(id); };
    const consents = D.all('SELECT id, method, signer_name, terms_version, created_at, revoked_at, created_by FROM hlt_consents WHERE company_id=? AND patient_id=? ORDER BY created_at DESC', cid, p.id).map(c => ({ ...c, created_by: uname(c.created_by) }));
    const anamneses = D.all('SELECT * FROM hlt_anamneses WHERE company_id=? AND patient_id=? ORDER BY created_at DESC', cid, p.id)
      .map(a => ({ id: a.id, template_name: a.template_name, version: a.version, source: a.source, created_at: a.created_at, filled_by: uname(a.filled_by), content: dec(a.content_enc, 'anamnesis:' + a.id) }));
    const records = D.all(`SELECT x.*, r.name AS professional FROM hlt_records x LEFT JOIN hlt_professionals h ON h.id=x.professional_id LEFT JOIN sch_resources r ON r.id=h.resource_id
        WHERE x.company_id=? AND x.patient_id=? AND x.archived_at IS NULL AND (x.status='signed' OR x.created_by=?) AND (x.private=0 OR x.created_by=?) ORDER BY x.date DESC, COALESCE(x.seq, 0) DESC, x.created_at DESC`, cid, p.id, ctx.user.id, ctx.user.id)
      .map(x => ({ id: x.id, date: x.date, status: x.status, session_id: x.session_id, professional: x.professional, author: uname(x.created_by), mine: x.created_by === ctx.user.id,
        kind: x.kind, origin: x.origin, seq: x.seq, package_id: x.package_id, updated_at: x.updated_at, private: !!x.private,
        signer_name: x.signer_name, signer_council: x.signer_council, signed_at: x.signed_at, content: dec(x.content_enc, 'record:' + x.id),
        intact: null,
        addenda: D.all('SELECT * FROM hlt_record_addenda WHERE company_id=? AND record_id=? ORDER BY created_at', cid, x.id).map(a => ({ id: a.id, signer_name: a.signer_name, created_at: a.created_at, text: (dec(a.content_enc, 'addendum:' + a.id) || {}).text })) }));
    // integridade: o conteúdo assinado precisa bater com o hash gravado na assinatura
    for (const r of records) if (r.status === 'signed') { const row = D.get('SELECT content_hash, patient_id, date FROM hlt_records WHERE id=?', r.id); r.intact = row.content_hash === recordHash(row, r.content); }
    const photos = D.all('SELECT id, record_id, kind, caption_enc, taken_on, created_by, created_at FROM hlt_clinical_photos WHERE company_id=? AND patient_id=? AND archived_at IS NULL AND (record_id IS NULL OR record_id NOT IN (SELECT id FROM hlt_records WHERE private=1 AND created_by<>?)) ORDER BY taken_on DESC, created_at DESC', cid, p.id, ctx.user.id)
      .map(f => ({ id: f.id, record_id: f.record_id, kind: f.kind, taken_on: f.taken_on, caption: f.caption_enc ? (dec(f.caption_enc, 'photo_caption:' + f.id) || {}).text : null, mine: f.created_by === ctx.user.id }));
    const sessions = D.all(`SELECT s.id, s.date, r.name AS professional FROM hlt_sessions s JOIN hlt_professionals h ON h.id=s.professional_id JOIN sch_resources r ON r.id=h.resource_id
        WHERE s.company_id=? AND s.patient_id=? AND s.status='attended' AND s.canceled_at IS NULL AND NOT EXISTS (SELECT 1 FROM hlt_records x WHERE x.session_id=s.id AND x.archived_at IS NULL) ORDER BY s.date DESC LIMIT 30`, cid, p.id);
    const links = D.all('SELECT l.id, l.expires_at, l.created_at, t.name AS template_name FROM hlt_anamnesis_links l JOIN hlt_anamnesis_templates t ON t.id=l.template_id WHERE l.company_id=? AND l.patient_id=? AND l.used_at IS NULL AND l.canceled_at IS NULL AND l.expires_at > ? ORDER BY l.created_at DESC', cid, p.id, D.now());
    LOG(ctx, req, print ? 'clinical_print' : 'clinical_view', 'clinical_chart', p.id);
    const mine = myProfs(ctx);
    // planos de sessões com o objetivo funcional (só aqui, no acesso clínico) e a próxima reavaliação
    const plans = D.all("SELECT * FROM hlt_packages WHERE company_id=? AND patient_id=? AND status IN ('active','finished') ORDER BY status='active' DESC, created_at DESC", cid, p.id)
      .map(k => ({ id: k.id, name: k.name, status: k.status, total_sessions: k.total_sessions, used_sessions: k.used_sessions, remaining: k.total_sessions - k.used_sessions, reeval_due: k.reeval_due, reeval_every_days: k.reeval_every_days,
        reeval_late: !!(k.status === 'active' && k.reeval_due && k.reeval_due < today()), goal: k.goal_enc ? (dec(k.goal_enc, 'goal:' + k.id) || {}).text || null : null }));
    return { patient: { id: p.id, name: p.name, birth_date: p.birth_date, phone: p.phone, insurance: p.insurance }, company: companyName(cid), terms: terms(companyName(cid)), terms_version: TERMS_VERSION,
      consent: consents.find(c => !c.revoked_at) || null, consents, anamneses, records, photos, sessions, links, plans, today: today(), can: { all, professional: mine.length > 0 } };
  });

  /* ----- consentimento ----- */
  on('POST', '/health/patients/:id/consent', async (ctx, req, P) => {
    const p = can(ctx, 'health.manage') ? getPatient(ctx, P.id) : chartAccess(ctx, P.id), b = await readJson(req), cid = ctx.company.id;
    if (b.revoke) {
      const c = activeConsent(cid, p.id); if (!c) fail(409, 'Não há consentimento ativo');
      D.run('UPDATE hlt_consents SET revoked_at=?, revoked_by=? WHERE id=?', D.now(), ctx.user.id, c.id); LOG(ctx, req, 'revoke', 'clinical_consent', c.id, { paciente: p.id }); return { ok: true };
    }
    if (activeConsent(cid, p.id)) fail(409, 'O paciente já tem consentimento ativo');
    if (!b.accepted) fail(400, 'Confirme que o paciente leu e autorizou');
    const name = V.str(b.signer_name, { name: 'Nome de quem autorizou', required: true, min: 2, max: 120 }), id = D.uuid();
    D.run('INSERT INTO hlt_consents (id, company_id, patient_id, method, signer_name, terms_version, ip, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)', id, cid, p.id, 'in_person', name, TERMS_VERSION, ipOf(req), ctx.user.id, D.now());
    LOG(ctx, req, 'create', 'clinical_consent', id, { paciente: p.id, metodo: 'presencial' }); return { id };
  });

  /* ----- anamnese ----- */
  on('POST', '/health/patients/:id/anamneses', async (ctx, req, P) => {
    const p = chartAccess(ctx, P.id), b = await readJson(req), cid = ctx.company.id; needConsent(ctx, p);
    const t = D.get('SELECT * FROM hlt_anamnesis_templates WHERE id=? AND company_id=? AND archived_at IS NULL', b.template_id, cid); if (!t) fail(400, 'Escolha o modelo de anamnese');
    const questions = JSON.parse(t.questions_json), answers = readAnswers(questions, b.answers), id = D.uuid();
    const confirmed = V.str(b.patient_confirmed_name, { name: 'Confirmação do paciente', max: 120 });
    D.tx(() => {
      const version = D.get('SELECT COALESCE(max(version),0)+1 v FROM hlt_anamneses WHERE company_id=? AND patient_id=? AND template_name=?', cid, p.id, t.name).v;
      D.run('INSERT INTO hlt_anamneses (id, company_id, patient_id, template_id, template_name, version, source, content_enc, filled_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
        id, cid, p.id, t.id, t.name, version, 'professional', enc({ questions, answers, notes: V.str(b.notes, { name: 'Observações', max: 4000 }), signature: confirmed ? { name: confirmed, at: D.now(), method: 'presencial' } : null }, 'anamnesis:' + id), ctx.user.id, D.now());
    });
    LOG(ctx, req, 'create', 'clinical_anamnesis', id, { paciente: p.id, modelo: t.name }); return { id };
  });
  on('POST', '/health/patients/:id/anamnesis-link', async (ctx, req, P) => {
    const p = can(ctx, 'health.manage') ? getPatient(ctx, P.id) : chartAccess(ctx, P.id), b = await readJson(req), cid = ctx.company.id;
    if (p.archived_at) fail(409, 'Paciente arquivado');
    const t = D.get('SELECT id, name FROM hlt_anamnesis_templates WHERE id=? AND company_id=? AND archived_at IS NULL', b.template_id, cid); if (!t) fail(400, 'Escolha o modelo de anamnese');
    const token = crypto.randomBytes(24).toString('base64url'), id = D.uuid();
    D.run('INSERT INTO hlt_anamnesis_links (id, company_id, patient_id, template_id, token_hash, expires_at, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)', id, cid, p.id, t.id, sha(token), new Date(Date.now() + LINK_DAYS * 864e5).toISOString(), ctx.user.id, D.now());
    LOG(ctx, req, 'create', 'clinical_link', id, { paciente: p.id, modelo: t.name }); return { id, link: `${PUBLIC_URL()}/anamnese/${token}`, phone: p.phone, name: p.name, days: LINK_DAYS };
  });
  on('POST', '/health/anamnesis-links/:id/cancel', (ctx, req, P) => {
    const l = D.get('SELECT * FROM hlt_anamnesis_links WHERE id=? AND company_id=?', P.id, ctx.company.id); if (!l) fail(404, 'Link não encontrado');
    if (!can(ctx, 'health.manage')) chartAccess(ctx, l.patient_id);
    const r = D.run('UPDATE hlt_anamnesis_links SET canceled_at=? WHERE id=? AND used_at IS NULL AND canceled_at IS NULL', D.now(), l.id); if (!r.changes) fail(409, 'Este link já foi usado ou cancelado');
    LOG(ctx, req, 'cancel', 'clinical_link', l.id); return { ok: true };
  });

  /* ----- registros de atendimento (evolução) ----- */
  on('POST', '/health/patients/:id/records', async (ctx, req, P) => {
    const p = chartAccess(ctx, P.id), b = await readJson(req), cid = ctx.company.id; needConsent(ctx, p);
    const content = readRecord(b), mine = myProfs(ctx);
    let date = V.date(b.date, 'Data') || today(), prof = mine.length ? mine[0].id : null, session = null;
    if (b.session_id) {
      session = D.get("SELECT * FROM hlt_sessions WHERE id=? AND company_id=? AND patient_id=? AND status='attended' AND canceled_at IS NULL", b.session_id, cid, p.id); if (!session) fail(400, 'Sessão inválida');
      date = session.date; if (mine.some(m => m.id === session.professional_id)) prof = session.professional_id;
    }
    if (date > today()) fail(400, 'Não é possível registrar atendimento em data futura');
    if (!prof && !can(ctx, 'health.clinical_all')) fail(403, 'Seu usuário não está ligado a um profissional da agenda');
    // tipo do registro e plano de sessões (avaliação e reavaliação marcam a próxima reavaliação do plano)
    const kind = V.oneOf(b.kind, ['evaluation', 'evolution', 'reevaluation'], 'Tipo do registro', 'evolution');
    // plano: o informado, o da sessão ou, se o paciente tem um único plano ativo, esse (package_id null = nenhum)
    const only = D.all("SELECT id FROM hlt_packages WHERE company_id=? AND patient_id=? AND status='active'", cid, p.id);
    const pid = b.package_id || (session && session.package_id) || (b.package_id === undefined && only.length === 1 ? only[0].id : null);
    const pkg = pid ? D.get('SELECT * FROM hlt_packages WHERE id=? AND company_id=? AND patient_id=?', pid, cid, p.id) : null;
    if (b.package_id && !pkg) fail(400, 'Plano de sessões inválido');
    const id = D.uuid(), t = D.now(), r = { id, patient_id: p.id, date, professional_id: prof };
    D.tx(() => {
      const seq = (D.get('SELECT max(seq) s FROM hlt_records WHERE patient_id=?', p.id).s || 0) + 1;
      try { D.run('INSERT INTO hlt_records (id, company_id, patient_id, professional_id, session_id, date, content_enc, created_by, created_at, updated_at, kind, seq, package_id, private) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)', id, cid, p.id, prof, session ? session.id : null, date, enc(content, 'record:' + id), ctx.user.id, t, t, kind, seq, pkg ? pkg.id : null, b.private ? 1 : 0); }
      catch (e) { if (/UNIQUE/.test(e.message)) fail(409, 'Esta sessão já tem registro de atendimento'); throw e; }
      if (b.sign) sign(ctx, r, content);
      if (pkg && kind !== 'evolution' && pkg.reeval_every_days) D.run('UPDATE hlt_packages SET reeval_due=? WHERE id=?', new Date(Date.parse(date + 'T00:00:00Z') + pkg.reeval_every_days * 864e5).toISOString().slice(0, 10), pkg.id);
    });
    LOG(ctx, req, b.sign ? 'sign' : 'create', 'clinical_record', id, { paciente: p.id, data: date }); return { id, status: b.sign ? 'signed' : 'draft' };
  });
  on('PUT', '/health/records/:id', async (ctx, req, P) => {
    need(ctx, 'health.clinical'); const x = D.get('SELECT * FROM hlt_records WHERE id=? AND company_id=? AND archived_at IS NULL', P.id, ctx.company.id); if (!x) fail(404, 'Registro não encontrado');
    chartAccess(ctx, x.patient_id);
    if (x.status !== 'draft') fail(409, 'Registro assinado não pode ser alterado. Use um adendo.');
    if (x.created_by !== ctx.user.id) fail(403, 'Só quem escreveu o rascunho pode alterá-lo');
    const b = await readJson(req);
    if (b.discard) { if (x.encounter_id) fail(409, 'O rascunho de um atendimento em andamento não pode ser descartado'); D.run('UPDATE hlt_records SET archived_at=?, updated_at=? WHERE id=?', D.now(), D.now(), x.id); LOG(ctx, req, 'discard', 'clinical_record', x.id, { paciente: x.patient_id }); return { ok: true }; }
    // Salvamento protegido: quem manda a revisão que tem em mãos não sobrescreve um rascunho mais novo (outra aba,
    // outro aparelho); recebe 409 com a versão do servidor para escolher. O salvamento automático aceita texto vazio.
    if (b.rev !== undefined && b.rev !== null && Number(b.rev) !== x.draft_rev)
      throw Object.assign(new HttpError(409, 'Este rascunho foi salvo em outro lugar depois da sua última versão.'), { extra: { conflict: true, rev: x.draft_rev, saved_at: x.updated_at, content: dec(x.content_enc, 'record:' + x.id) } });
    const content = b.autosave && !b.sign ? readLoose(b) : readRecord(b), t = D.now();
    let rev;
    D.tx(() => {
      const r = D.run("UPDATE hlt_records SET content_enc=?, draft_rev=draft_rev+1, updated_at=? WHERE id=? AND status='draft' AND draft_rev=?", enc(content, 'record:' + x.id), t, x.id, x.draft_rev);
      if (!r.changes) fail(409, 'Este rascunho mudou enquanto você salvava. Abra de novo para conferir.');
      rev = x.draft_rev + 1; if (b.sign) sign(ctx, x, content);
    });
    if (!b.autosave || b.sign) LOG(ctx, req, b.sign ? 'sign' : 'update', 'clinical_record', x.id, { paciente: x.patient_id });
    return { ok: true, status: b.sign ? 'signed' : 'draft', rev, saved_at: t };
  });
  on('POST', '/health/records/:id/addenda', async (ctx, req, P) => {
    need(ctx, 'health.clinical'); const x = D.get('SELECT * FROM hlt_records WHERE id=? AND company_id=? AND archived_at IS NULL', P.id, ctx.company.id); if (!x) fail(404, 'Registro não encontrado');
    chartAccess(ctx, x.patient_id); if (x.private && x.created_by !== ctx.user.id) fail(404, 'Registro não encontrado');
    if (x.status !== 'signed') fail(409, 'Rascunhos são editados diretamente');
    const text = V.str((await readJson(req)).text, { name: 'Adendo', required: true, max: 4000 }), id = D.uuid(), me = D.get('SELECT name FROM users WHERE id=?', ctx.user.id);
    D.run('INSERT INTO hlt_record_addenda (id, company_id, record_id, content_enc, content_hash, signer_name, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)', id, ctx.company.id, x.id, enc({ text }, 'addendum:' + id), sha(x.id + '|' + text), me.name, ctx.user.id, D.now());
    LOG(ctx, req, 'create', 'clinical_addendum', id, { registro: x.id }); return { id };
  });

  /* ----- plano de sessões: objetivo funcional e reavaliação (profissional) ----- */
  on('PUT', '/health/packages/:id/plan', async (ctx, req, P) => {
    need(ctx, 'health.clinical'); const k = D.get('SELECT * FROM hlt_packages WHERE id=? AND company_id=?', P.id, ctx.company.id); if (!k) fail(404, 'Plano não encontrado');
    chartAccess(ctx, k.patient_id); const b = await readJson(req);
    const goal = b.goal === undefined ? undefined : V.str(b.goal, { name: 'Objetivo funcional', max: 1000 });
    const every = b.reeval_every_days === undefined ? k.reeval_every_days : (b.reeval_every_days === null || b.reeval_every_days === '' ? null : (() => { const n = Number(b.reeval_every_days); if (!Number.isInteger(n) || n < 7 || n > 365) fail(400, 'Reavaliação: a cada 7 a 365 dias'); return n; })());
    const due = b.reeval_due === undefined ? k.reeval_due : V.date(b.reeval_due, 'Próxima reavaliação');
    D.run('UPDATE hlt_packages SET goal_enc=?, reeval_every_days=?, reeval_due=? WHERE id=?', goal === undefined ? k.goal_enc : goal ? enc({ text: goal }, 'goal:' + k.id) : null, every, due, k.id);
    LOG(ctx, req, 'plan', 'hlt_package', k.id, { reavaliacao: due, a_cada: every }); return { ok: true };
  });

  /* ----- exportar e importar a evolução (profissional) ----- */
  // Exporta o histórico na ordem dos atendimentos: ids, data, ordem, tipo, origem, autor, assinatura, sessão, conteúdo,
  // adendos e anexos (lista e contagem). O manifesto traz as contagens para conferir antes de migrar.
  on('GET', '/health/patients/:id/records/export', (ctx, req, P) => {
    const p = chartAccess(ctx, P.id), cid = ctx.company.id, uname = id => (D.get('SELECT name FROM users WHERE id=?', id) || {}).name || null;
    const records = D.all("SELECT * FROM hlt_records WHERE company_id=? AND patient_id=? AND archived_at IS NULL AND status='signed' AND (private=0 OR created_by=?) ORDER BY date, COALESCE(seq, 0), created_at", cid, p.id, ctx.user.id).map(x => ({
      id: x.id, seq: x.seq, date: x.date, kind: x.kind, origin: x.origin, external_ref: x.external_ref, author: x.origin === 'import' ? x.signer_name : uname(x.created_by), signer_name: x.signer_name, signer_council: x.signer_council,
      signed_at: x.signed_at, session_id: x.session_id, package_id: x.package_id, content: dec(x.content_enc, 'record:' + x.id),
      addenda: D.all('SELECT id, signer_name, created_at, content_enc FROM hlt_record_addenda WHERE record_id=? ORDER BY created_at', x.id).map(a => ({ id: a.id, signer_name: a.signer_name, created_at: a.created_at, text: (dec(a.content_enc, 'addendum:' + a.id) || {}).text })),
      attachments: D.all('SELECT id, kind, taken_on, created_at FROM hlt_clinical_photos WHERE record_id=? AND archived_at IS NULL ORDER BY created_at', x.id) }));
    LOG(ctx, req, 'clinical_export', 'clinical_chart', p.id, { registros: records.length });
    return { manifest: { patient: { id: p.id, name: p.name }, company: companyName(cid), exported_at: D.now(), exported_by: uname(ctx.user.id), records: records.length,
      attachments: records.reduce((a, r) => a + r.attachments.length, 0), addenda: records.reduce((a, r) => a + r.addenda.length, 0) }, records };
  });
  // Importa histórico de outro sistema: cada registro entra assinado com o autor original, na ordem enviada (inclusive
  // vários no mesmo dia), ligado ao paciente; anexos de imagem viram anexos do registro. Reimportar a mesma referência não duplica.
  on('POST', '/health/patients/:id/records/import', async (ctx, req, P) => {
    const p = chartAccess(ctx, P.id), cid = ctx.company.id; needConsent(ctx, p);
    const b = await readJson(req, 20e6), list = Array.isArray(b.records) ? b.records.slice(0, 2000) : [];
    if (!list.length) fail(400, 'Envie os registros para importar');
    let imported = 0, skipped = 0, attachments = 0; const errors = [];
    list.forEach((x, i) => {
      try {
        D.tx(() => {
          const ref = V.str(x.external_ref, { name: 'Referência', max: 120 }) || null;
          if (ref && D.get('SELECT 1 FROM hlt_records WHERE patient_id=? AND external_ref=?', p.id, ref)) { skipped++; return; }
          const date = V.date(x.date, 'Data') || fail(400, 'Data obrigatória'); if (date > today()) fail(400, 'Data futura');
          const author = V.str(x.author_name, { name: 'Autor', required: true, max: 120 }), content = typeof x.text === 'string' ? readRecord({ evolution: x.text }) : readRecord(x);
          const kind = V.oneOf(x.kind, ['evaluation', 'evolution', 'reevaluation'], 'Tipo', 'evolution'), id = D.uuid(), t = D.now();
          const seq = (D.get('SELECT max(seq) s FROM hlt_records WHERE patient_id=?', p.id).s || 0) + 1, made = x.created_at && !Number.isNaN(Date.parse(x.created_at)) ? new Date(x.created_at).toISOString() : t;
          D.run("INSERT INTO hlt_records (id, company_id, patient_id, professional_id, date, status, content_enc, content_hash, signer_name, signed_at, created_by, created_at, updated_at, kind, origin, external_ref, seq) VALUES (?,?,?,?,?,'signed',?,?,?,?,?,?,?,?,'import',?,?)",
            id, cid, p.id, null, date, enc(content, 'record:' + id), recordHash({ patient_id: p.id, date }, content), author, made, ctx.user.id, made, t, kind, ref, seq);
          for (const a of (Array.isArray(x.attachments) ? x.attachments.slice(0, 20) : [])) {
            if (typeof a.data !== 'string' || !IMG.test(a.data) || a.data.length > 600000) fail(400, `Anexo inválido em ${ref || 'registro ' + (i + 1)}`);
            const fid = D.uuid(); D.run('INSERT INTO hlt_clinical_photos (id, company_id, patient_id, record_id, kind, caption_enc, photo_enc, taken_on, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
              fid, cid, p.id, id, 'other', a.name ? enc({ text: String(a.name).slice(0, 200) }, 'photo_caption:' + fid) : null, enc(a.data, 'photo:' + fid), date, ctx.user.id, t);
            attachments++;
          }
          imported++;
        });
      } catch (e) { errors.push({ index: i, ref: x && x.external_ref || null, error: e.status ? e.message : 'Erro ao gravar' }); }
    });
    LOG(ctx, req, 'clinical_import', 'clinical_chart', p.id, { importados: imported, ignorados: skipped, erros: errors.length, anexos: attachments });
    return { imported, skipped, attachments, errors };
  });

  /* ----- fotos antes/depois ----- */
  on('POST', '/health/patients/:id/photos', async (ctx, req, P) => {
    const p = chartAccess(ctx, P.id), b = await readJson(req), cid = ctx.company.id; needConsent(ctx, p);
    if (typeof b.photo !== 'string' || !IMG.test(b.photo) || b.photo.length > 600000) fail(400, 'Foto inválida (JPG, PNG ou WebP até ~450 KB)');
    const kind = V.oneOf(b.kind, ['before', 'after', 'other'], 'Tipo', 'other'), taken = V.date(b.taken_on, 'Data') || today(), cap = V.str(b.caption, { name: 'Legenda', max: 200 });
    if (taken > today()) fail(400, 'Data da foto inválida');
    if (b.record_id && !D.get('SELECT 1 FROM hlt_records WHERE id=? AND company_id=? AND patient_id=? AND archived_at IS NULL', b.record_id, cid, p.id)) fail(400, 'Registro inválido');
    if (D.get('SELECT count(*) n FROM hlt_clinical_photos WHERE company_id=? AND patient_id=? AND archived_at IS NULL', cid, p.id).n >= 200) fail(409, 'Limite de 200 fotos por paciente');
    const id = D.uuid();
    D.run('INSERT INTO hlt_clinical_photos (id, company_id, patient_id, record_id, kind, caption_enc, photo_enc, taken_on, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
      id, cid, p.id, b.record_id || null, kind, cap ? enc({ text: cap }, 'photo_caption:' + id) : null, enc(b.photo, 'photo:' + id), taken, ctx.user.id, D.now());
    LOG(ctx, req, 'create', 'clinical_photo', id, { paciente: p.id, tipo: kind }); return { id };
  });
  on('GET', '/health/photos/:id', (ctx, req, P) => {
    need(ctx, 'health.clinical'); const f = D.get('SELECT * FROM hlt_clinical_photos WHERE id=? AND company_id=? AND archived_at IS NULL', P.id, ctx.company.id); if (!f) fail(404, 'Foto não encontrada');
    chartAccess(ctx, f.patient_id);
    if (f.record_id && D.get('SELECT 1 FROM hlt_records WHERE id=? AND private=1 AND created_by<>?', f.record_id, ctx.user.id)) fail(404, 'Foto não encontrada');
    LOG(ctx, req, 'view', 'clinical_photo', f.id); return { photo: dec(f.photo_enc, 'photo:' + f.id) };
  });

  /* ----- PDF das sessões: prévia (intervalo, nº de sessões, páginas, avisos) e emissão ----- */
  // Só registros assinados no intervalo; anotações restritas só entram para quem as escreveu. Cada sessão começa com
  // um cabeçalho próprio; a prévia mostra a primeira e a última linha de cada uma para conferir antes de emitir.
  on('GET', '/health/patients/:id/records/pdf', (ctx, req, P, res) => {
    const p = chartAccess(ctx, P.id), cid = ctx.company.id, q = new URL(req.url, 'http://x').searchParams;
    const to = V.date(q.get('to'), 'Até') || today(), from = V.date(q.get('from'), 'De') || '2000-01-01';
    if (from > to) fail(400, 'Intervalo inválido');
    const rows = D.all(`SELECT x.*, r.name AS professional FROM hlt_records x LEFT JOIN hlt_professionals h ON h.id=x.professional_id LEFT JOIN sch_resources r ON r.id=h.resource_id
      WHERE x.company_id=? AND x.patient_id=? AND x.archived_at IS NULL AND x.status='signed' AND (x.private=0 OR x.created_by=?) AND x.date BETWEEN ? AND ? ORDER BY x.date, COALESCE(x.seq, 0), x.created_at`, cid, p.id, ctx.user.id, from, to);
    if (!rows.length) fail(404, 'Nenhuma sessão assinada neste intervalo');
    const PDF = require('./pdf'), br = d => d.split('-').reverse().join('/'), KIND = { evaluation: 'Avaliação', evolution: 'Evolução', reevaluation: 'Reavaliação' };
    const blocks = [{ text: companyName(cid), bold: true }, { text: `Registros de atendimento · ${p.name}` }, { text: `Intervalo: ${br(from === '2000-01-01' ? rows[0].date : from)} a ${br(to)} · ${rows.length} sessão(ões)` },
      { text: 'Documento confidencial: dados de saúde protegidos pela LGPD (Lei 13.709/2018).' }];
    const items = [];
    rows.forEach((x, i) => {
      const c = dec(x.content_enc, 'record:' + x.id) || {}, head = blocks.length, texts = [];
      blocks.push({ text: `Sessão ${i + 1} de ${rows.length} · ${br(x.date)} · ${KIND[x.kind] || 'Evolução'}${x.private ? ' · anotação restrita' : ''}`, bold: true, gap: true });
      for (const [k, n] of FIELDS) if (c[k]) { blocks.push({ text: n, bold: true }); texts.push(blocks.length); blocks.push({ text: c[k], indent: 2 }); }
      blocks.push({ text: `Assinado por ${x.signer_name}${x.signer_council ? ' (' + x.signer_council + ')' : ''} em ${locStamp(x.signed_at)}` });
      for (const a of D.all('SELECT * FROM hlt_record_addenda WHERE record_id=? ORDER BY created_at', x.id)) blocks.push({ text: `Adendo · ${a.signer_name} · ${locStamp(a.created_at)}: ${(dec(a.content_enc, 'addendum:' + a.id) || {}).text || ''}`, indent: 2 });
      items.push({ date: x.date, head, texts });
    });
    const prep = PDF.prepare(blocks);
    // linha inicial de cada bloco no documento → primeira e última linha do texto de cada sessão, e a página em que começa
    let li = 0; const at = [], len = []; blocks.forEach((b, bi) => { li += b.gap ? 1 : 0; at[bi] = li; len[bi] = PDF.wrap(b.text, b.indent || 0).lines.length; li += len[bi]; });
    const line = n => prep.lines[n].text.trim();
    const preview = { from: from === '2000-01-01' ? rows[0].date : from, to, sessions: rows.length, pages: prep.pages, lines: prep.lines_count, warnings: prep.warnings,
      items: items.map((it, n) => { const f = it.texts[0], z = it.texts[it.texts.length - 1];
        return { n: n + 1, date: it.date, page: Math.floor(at[it.head] / prep.per_page) + 1, lines: len.slice(it.head, (items[n + 1] ? items[n + 1].head : blocks.length)).reduce((a, b) => a + b, 0),
          first: f === undefined ? '' : line(at[f]), last: z === undefined ? '' : line(at[z] + len[z] - 1) }; }) };
    if (q.get('preview') === '1') return preview;
    LOG(ctx, req, 'clinical_pdf', 'clinical_chart', p.id, { sessoes: rows.length, de: preview.from, ate: to, paginas: prep.pages });
    require('./http').sendFile(res, PDF.render(prep, { title: `Registros · ${p.name}`, footer: `${p.name} · ${br(preview.from)} a ${br(to)}` }), 'application/pdf', `sessoes-${p.name}-${preview.from}-a-${to}.pdf`);
  });
  on('POST', '/health/photos/:id/archive', (ctx, req, P) => {
    need(ctx, 'health.clinical'); const f = D.get('SELECT * FROM hlt_clinical_photos WHERE id=? AND company_id=? AND archived_at IS NULL', P.id, ctx.company.id); if (!f) fail(404, 'Foto não encontrada');
    chartAccess(ctx, f.patient_id); if (f.created_by !== ctx.user.id && !can(ctx, 'health.clinical_all')) fail(403, 'Só quem enviou a foto ou o gestor pode retirá-la');
    D.run('UPDATE hlt_clinical_photos SET archived_at=? WHERE id=?', D.now(), f.id); LOG(ctx, req, 'archive', 'clinical_photo', f.id, { paciente: f.patient_id }); return { ok: true };
  });
}

/* ---------- anamnese pelo link (sem login) ---------- */
async function publicApi(req, res, p) {
  const ip = ipOf(req);
  try {
    const m = p.match(/^\/api\/public\/anamnese\/([A-Za-z0-9_-]{20,60})$/); if (!m) fail(404, 'Não encontrado');
    rateLimit('pubanam:' + ip, 60, 15 * 6e4);
    const l = D.get(`SELECT l.*, c.name AS patient, t.name AS template_name, t.questions_json, t.archived_at AS t_arch, p.archived_at AS p_arch, co.name AS company_name, co.archived_at AS co_arch
      FROM hlt_anamnesis_links l JOIN hlt_patients p ON p.id=l.patient_id JOIN customers c ON c.id=p.customer_id JOIN hlt_anamnesis_templates t ON t.id=l.template_id JOIN companies co ON co.id=l.company_id WHERE l.token_hash=?`, sha(m[1]));
    if (!l || l.canceled_at || l.p_arch || l.co_arch || l.t_arch) fail(404, 'Link inválido ou desativado. Peça um novo à clínica.');
    if (l.used_at) fail(410, 'Esta anamnese já foi respondida. Obrigado!');
    if (l.expires_at < D.now()) fail(410, 'Este link expirou. Peça um novo à clínica.');
    if (!D.get("SELECT 1 FROM company_modules WHERE company_id=? AND module_key='health' AND enabled=1", l.company_id)) fail(404, 'Indisponível no momento.');
    const company = companyName(l.company_id), questions = JSON.parse(l.questions_json);
    if (req.method === 'GET') {
      const br = D.get('SELECT b.logo_data, t.tokens_light FROM company_branding b LEFT JOIN themes t ON t.id=b.theme_id WHERE b.company_id=?', l.company_id) || {};
      let primary = null; try { primary = JSON.parse(br.tokens_light || '{}').primary || null; } catch (_) {}
      return send(res, 200, { footer: require('./whitelabel').footer(l.company_id), company, logo: br.logo_data || null, primary, patient: String(l.patient).split(' ')[0], template: l.template_name, questions, terms: terms(company), needs_consent: !activeConsent(l.company_id, l.patient_id) });
    }
    if (req.method !== 'POST') fail(405, 'Método não permitido');
    rateLimit('pubanam-post:' + ip, 10, 15 * 6e4);
    const b = await readJson(req, 200000), answers = readAnswers(questions, b.answers);
    const name = V.str(b.signer_name, { name: 'Seu nome completo', required: true, min: 5, max: 120 });
    if (!b.truth) fail(400, 'Confirme que as informações são verdadeiras');
    const needs = !activeConsent(l.company_id, l.patient_id); if (needs && !b.consent) fail(400, 'Para enviar, autorize o uso dos seus dados de saúde');
    const id = D.uuid(), t = D.now();
    D.tx(() => {
      if (needs) D.run('INSERT INTO hlt_consents (id, company_id, patient_id, method, signer_name, terms_version, ip, created_at) VALUES (?,?,?,?,?,?,?,?)', D.uuid(), l.company_id, l.patient_id, 'link', name, TERMS_VERSION, ip, t);
      const version = D.get('SELECT COALESCE(max(version),0)+1 v FROM hlt_anamneses WHERE company_id=? AND patient_id=? AND template_name=?', l.company_id, l.patient_id, l.template_name).v;
      D.run('INSERT INTO hlt_anamneses (id, company_id, patient_id, template_id, template_name, version, source, content_enc, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
        id, l.company_id, l.patient_id, l.template_id, l.template_name, version, 'link', enc({ questions, answers, signature: { name, at: t, method: 'link', ip } }, 'anamnesis:' + id), t);
      const r = D.run('UPDATE hlt_anamnesis_links SET used_at=?, anamnesis_id=? WHERE id=? AND used_at IS NULL AND canceled_at IS NULL', t, id, l.id); if (!r.changes) fail(410, 'Esta anamnese já foi respondida.');
    });
    audit.log({ companyId: l.company_id, action: 'create', entity: 'clinical_anamnesis', entityId: id, changes: { paciente: l.patient_id, origem: 'link' }, ip });
    return send(res, 200, { ok: true, company });
  } catch (e) {
    if (e && e.status) return send(res, e.status, { erro: e.message });
    console.error('[health anamnese]', e); return send(res, 500, { erro: 'Erro interno' });
  }
}

module.exports = { register, publicApi, SPECIALTIES, consentTerms: cid => terms(companyName(cid)),
  // usados pelos perfis que estendem o prontuário (Dentista): mesmo acesso, criptografia e consentimento
  chartAccess, needConsent, enc, dec, myProfs, companyName, IMG, recordHash, readRecord, sign, FIELDS };
