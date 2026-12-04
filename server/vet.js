'use strict';
// Perfil Veterinário (sobre o BOUT Pet): cada animal tem identidade e histórico próprios, mesmo dividindo tutor.
// Prontuário animal com rascunho protegido (revisão; o rascunho fica preso ao pet certo) e assinatura; peso com data;
// vacina informada pelo veterinário vira dose na carteira com próxima data (lembrete do próprio animal); retorno por
// animal; anexos; exportação por pet com manifesto e contagem de eventos; link do tutor com os documentos liberados.
// Atendente (pet.manage) identifica tutor e pet e faz o check-in; só o veterinário (pet.clinical) lê e assina.
const crypto = require('crypto');
const D = require('./db');
const { fail, readJson, ipOf, rateLimit, send, sendFile, V, HttpError } = require('./http');
const { can, need } = require('./access');
const audit = require('./audit');
const HC = require('./health-clinical');

const TZ = -3 * 36e5;
const today = () => new Date(Date.now() + TZ).toISOString().slice(0, 10);
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const loc = s => new Date(Date.parse(s) + TZ).toISOString().slice(0, 16).replace('T', ' ');
const sha = t => crypto.createHash('sha256').update(t).digest('hex');
const LOG = (ctx, req, action, entity, id, changes) => audit.log({ companyId: ctx.company.id, userId: ctx.user.id, action, entity, entityId: id, changes, ip: ipOf(req) });
const qs = req => new URL(req.url, 'http://x').searchParams;
const PUBLIC_URL = () => (process.env.PUBLIC_URL || '').replace(/\/$/, '');
const FIELDS = [['complaint', 'Queixa / anamnese'], ['exam', 'Exame físico'], ['diagnosis', 'Diagnóstico / suspeita'], ['treatment', 'Tratamento e prescrição'], ['guidance', 'Orientações ao tutor']];
const KINDS = { consult: 'Consulta', vaccine: 'Vacinação', exam: 'Exame', procedure: 'Procedimento', note: 'Anotação' };
const IMG = /^data:(image\/(png|jpeg|webp)|application\/pdf);base64,[A-Za-z0-9+/=]+$/;

const getPet = (ctx, id) => { const p = D.get('SELECT p.*, c.name AS tutor, c.phone AS tutor_phone FROM pet_pets p JOIN customers c ON c.id=p.customer_id WHERE p.id=? AND p.company_id=?', id, ctx.company.id); if (!p) fail(404, 'Pet não encontrado'); return p; };
const getRec = (ctx, id) => { const r = D.get('SELECT * FROM vet_records WHERE id=? AND company_id=?', id, ctx.company.id); if (!r || r.archived_at) fail(404, 'Registro não encontrado'); return r; };
const readLoose = b => { const c = {}; for (const [k, n] of FIELDS) { const v = V.str(b[k], { name: n, max: 5000 }); if (v) c[k] = v; } return c; };
const readFull = b => { const c = readLoose(b); if (!Object.keys(c).length) fail(400, 'Escreva o registro do atendimento'); return c; };
const recOut = (r, uname) => ({ id: r.id, pet_id: r.pet_id, visit_id: r.visit_id, kind: r.kind, kind_label: KINDS[r.kind], status: r.status, rev: r.draft_rev, created_at: r.created_at, updated_at: r.updated_at,
  author: uname(r.created_by), signer_name: r.signer_name, signer_council: r.signer_council, signed_at: r.signed_at, released_at: r.released_at, content: HC.dec(r.content_enc, 'vet:' + r.id) || {} });
const unameF = () => { const m = new Map(); return id => { if (!id) return null; if (!m.has(id)) m.set(id, (D.get('SELECT name FROM users WHERE id=?', id) || {}).name || null); return m.get(id); }; };

function timeline(ctx, pet, withData) {
  const cid = ctx.company.id, uname = unameF();
  const records = D.all("SELECT * FROM vet_records WHERE company_id=? AND pet_id=? AND archived_at IS NULL AND (status='signed' OR created_by=?) ORDER BY created_at", cid, pet.id, ctx.user.id).map(r => recOut(r, uname));
  const weights = D.all('SELECT id, date, weight_g, record_id, created_by, created_at FROM vet_weights WHERE company_id=? AND pet_id=? ORDER BY date, created_at', cid, pet.id).map(w => ({ ...w, created_by: undefined, author: uname(w.created_by) }));
  const vaccines = D.all("SELECT id, kind, name, applied_date, next_date, vet, notes, created_at FROM pet_health WHERE company_id=? AND pet_id=? AND archived_at IS NULL ORDER BY applied_date", cid, pet.id);
  const returns = D.all('SELECT id, record_id, due_date, reason, status, done_at, created_at FROM vet_returns WHERE company_id=? AND pet_id=? ORDER BY due_date', cid, pet.id).map(x => ({ ...x, late: x.status === 'pending' && x.due_date < today() }));
  const attachments = D.all('SELECT * FROM vet_attachments WHERE company_id=? AND pet_id=? AND archived_at IS NULL ORDER BY created_at', cid, pet.id).map(a => ({ id: a.id, record_id: a.record_id, name: a.name, sha256: a.sha256, created_at: a.created_at, author: uname(a.created_by), ...(withData ? { data: HC.dec(a.data_enc, 'vet_att:' + a.id) } : {}) }));
  return { records, weights, vaccines, returns, attachments };
}

/* ---------- indicador: retornos em atraso por animal ---------- */
// Base: animais com retorno previsto no período (exceto cancelados). Em atraso: retorno pendente com data já passada.
function lateReturns(ctx, from, to, unit) {
  const rows = D.all(`SELECT x.pet_id, p.name AS pet, p.species, c.name AS tutor, count(*) AS returns, sum(x.status='pending' AND x.due_date < ?) AS late, min(CASE WHEN x.status='pending' AND x.due_date < ? THEN x.due_date END) AS oldest_late
      FROM vet_returns x JOIN pet_pets p ON p.id=x.pet_id JOIN customers c ON c.id=p.customer_id
      WHERE x.company_id=? AND x.status<>'canceled' AND x.due_date BETWEEN ? AND ? ${unit ? 'AND EXISTS (SELECT 1 FROM sch_resources r WHERE r.company_id=x.company_id AND r.user_id=x.created_by AND r.unit_id=?)' : ''}
      GROUP BY x.pet_id ORDER BY late DESC, p.name`, today(), today(), ctx.company.id, from, to, ...(unit ? [unit] : []));
  const late = rows.filter(r => r.late > 0).length;
  return { from, to, unit, animals: rows.length, late_animals: late, pct: rows.length ? Math.round(late / rows.length * 1000) / 10 : null, rows: rows.map(r => ({ ...r, late: r.late || 0 })) };
}

function recordPdf(cid, pet, r, content) {
  const PDF = require('./pdf'), co = (D.get('SELECT c.name, b.display_name FROM companies c LEFT JOIN company_branding b ON b.company_id=c.id WHERE c.id=?', cid) || {});
  const blocks = [{ text: co.display_name || co.name || '', bold: true }, { text: `${KINDS[r.kind]} · ${pet.name} (${pet.species_label || pet.species}${pet.identifier ? ' · ' + pet.identifier : ''})` }, { text: `Tutor: ${pet.tutor} · ${loc(r.signed_at || r.created_at).slice(0, 10).split('-').reverse().join('/')}` }];
  for (const [k, n] of FIELDS) if (content[k]) { blocks.push({ text: n, bold: true, gap: true }); blocks.push({ text: content[k], indent: 2 }); }
  blocks.push({ text: `Assinado por ${r.signer_name}${r.signer_council ? ' (' + r.signer_council + ')' : ''} em ${loc(r.signed_at)}`, gap: true });
  return PDF.render(PDF.prepare(blocks), { title: `${KINDS[r.kind]} · ${pet.name}`, footer: `${pet.name} · ${co.display_name || co.name || ''}` });
}

function register(on) {
  /* ----- ficha do animal (veterinário) ----- */
  on('GET', '/vet/pets/:id', (ctx, req, P) => {
    need(ctx, 'pet.clinical'); const p = getPet(ctx, P.id), cid = ctx.company.id;
    const T = timeline(ctx, p, false);
    LOG(ctx, req, 'view', 'vet_chart', p.id);
    return { pet: { id: p.id, name: p.name, species: p.species, breed: p.breed, sex: p.sex, birth_date: p.birth_date, identifier: p.identifier, weight_g: p.weight_g, allergies: p.allergies, tutor: p.tutor, tutor_phone: p.tutor_phone, customer_id: p.customer_id },
      siblings: D.all('SELECT id, name, species FROM pet_pets WHERE company_id=? AND customer_id=? AND id<>? AND archived_at IS NULL ORDER BY name', cid, p.customer_id, p.id), kinds: KINDS, fields: FIELDS, today: today(), ...T };
  });
  on('PUT', '/vet/pets/:id/identity', async (ctx, req, P) => {
    need(ctx, 'pet.manage'); const p = getPet(ctx, P.id), id = V.str((await readJson(req)).identifier, { name: 'Identificador', max: 40 });
    D.run('UPDATE pet_pets SET identifier=?, updated_at=? WHERE id=?', id, D.now(), p.id); LOG(ctx, req, 'update', 'pet_pet', p.id, { identificador: [p.identifier, id] }); return { ok: true };
  });
  on('POST', '/vet/pets/:id/weights', async (ctx, req, P) => {
    if (!can(ctx, 'pet.clinical')) need(ctx, 'pet.manage');
    const p = getPet(ctx, P.id), b = await readJson(req), date = V.date(b.date, 'Data') || today(); if (date > today()) fail(400, 'Data futura');
    const g = Math.round(Number(String(b.weight_kg ?? '').replace(',', '.')) * 1000); if (!(g >= 1 && g <= 200000)) fail(400, 'Peso inválido (até 200 kg)');
    const id = D.uuid(); D.run('INSERT INTO vet_weights (id, company_id, pet_id, date, weight_g, record_id, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)', id, ctx.company.id, p.id, date, g, b.record_id || null, ctx.user.id, D.now());
    if (!D.get('SELECT 1 FROM vet_weights WHERE pet_id=? AND date > ?', p.id, date)) D.run('UPDATE pet_pets SET weight_g=?, updated_at=? WHERE id=?', g, D.now(), p.id);
    LOG(ctx, req, 'create', 'vet_weight', id, { pet: p.id, peso_g: g, data: date }); return { id };
  });

  /* ----- prontuário: rascunho protegido e assinatura ----- */
  on('POST', '/vet/pets/:id/records', async (ctx, req, P) => {
    need(ctx, 'pet.clinical'); const p = getPet(ctx, P.id), b = await readJson(req), cid = ctx.company.id;
    const kind = V.oneOf(b.kind, Object.keys(KINDS), 'Tipo', 'consult');
    let visit = null; if (b.visit_id) { visit = D.get('SELECT * FROM pet_visits WHERE id=? AND company_id=?', b.visit_id, cid); if (!visit || visit.pet_id !== p.id) fail(400, 'Atendimento de outro animal'); }
    if (visit) { const ex = D.get("SELECT * FROM vet_records WHERE visit_id=? AND archived_at IS NULL", visit.id); if (ex) return { id: ex.id, rev: ex.draft_rev, status: ex.status, already: true }; }
    const id = D.uuid(), t = D.now();
    try { D.run('INSERT INTO vet_records (id, company_id, pet_id, customer_id, visit_id, kind, content_enc, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)', id, cid, p.id, p.customer_id, visit ? visit.id : null, kind, HC.enc(readLoose(b), 'vet:' + id), ctx.user.id, t, t); }
    catch (e) { if (/UNIQUE/.test(e.message)) fail(409, 'Este atendimento já tem registro'); throw e; }
    if (visit && ['scheduled', 'checked_in'].includes(visit.status)) D.run("UPDATE pet_visits SET status='in_progress', updated_at=? WHERE id=?", t, visit.id);
    LOG(ctx, req, 'create', 'vet_record', id, { pet: p.id, tipo: kind }); return { id, rev: 0, status: 'draft' };
  });
  on('GET', '/vet/records/:id', (ctx, req, P) => {
    need(ctx, 'pet.clinical'); const r = getRec(ctx, P.id); if (r.status === 'draft' && r.created_by !== ctx.user.id) fail(403, 'O rascunho é de quem está atendendo');
    return { ...recOut(r, unameF()), pet: (({ id, name }) => ({ id, name }))(getPet(ctx, r.pet_id)) };
  });
  // Salvamento do rascunho: revisão evita sobrescrever versão mais nova; pet_id confirma que o texto é deste animal
  on('PUT', '/vet/records/:id', async (ctx, req, P) => {
    need(ctx, 'pet.clinical'); const r = getRec(ctx, P.id), b = await readJson(req);
    if (r.status !== 'draft') fail(409, 'Registro assinado não muda. Use um novo registro.');
    if (r.created_by !== ctx.user.id) fail(403, 'Só quem escreveu o rascunho pode alterá-lo');
    if (b.pet_id && b.pet_id !== r.pet_id) fail(409, 'Este rascunho é de outro animal. Abra o prontuário do pet correto.');
    if (b.rev !== undefined && b.rev !== null && Number(b.rev) !== r.draft_rev)
      throw new HttpError(409, 'Este rascunho foi salvo em outro lugar depois da sua última versão.', { conflict: true, rev: r.draft_rev, saved_at: r.updated_at, pet_id: r.pet_id, content: HC.dec(r.content_enc, 'vet:' + r.id) });
    if (b.discard) { D.run('UPDATE vet_records SET archived_at=?, updated_at=? WHERE id=?', D.now(), D.now(), r.id); LOG(ctx, req, 'discard', 'vet_record', r.id, { pet: r.pet_id }); return { ok: true }; }
    const content = readLoose(b), t = D.now(), kind = b.kind ? V.oneOf(b.kind, Object.keys(KINDS), 'Tipo') : r.kind;
    const x = D.run("UPDATE vet_records SET content_enc=?, kind=?, draft_rev=draft_rev+1, updated_at=? WHERE id=? AND status='draft' AND draft_rev=?", HC.enc(content, 'vet:' + r.id), kind, t, r.id, r.draft_rev);
    if (!x.changes) fail(409, 'O rascunho mudou enquanto você salvava. Abra de novo para conferir.');
    return { ok: true, rev: r.draft_rev + 1, saved_at: t, pet_id: r.pet_id };
  });
  // Assinar (uma vez só): opcionalmente programa retorno e registra a vacina com a próxima dose (lembrete do animal)
  on('POST', '/vet/records/:id/sign', async (ctx, req, P) => {
    need(ctx, 'pet.clinical'); const r = getRec(ctx, P.id), b = await readJson(req), cid = ctx.company.id;
    if (r.status === 'signed') return { ok: true, already: true };
    if (r.created_by !== ctx.user.id) fail(403, 'Só quem escreveu assina');
    if (b.pet_id && b.pet_id !== r.pet_id) fail(409, 'Este registro é de outro animal');
    if (b.rev !== undefined && b.rev !== null && Number(b.rev) !== r.draft_rev) fail(409, 'O rascunho mudou em outro lugar. Confira antes de assinar.');
    const hasText = FIELDS.some(([k]) => b[k] !== undefined), content = readFull(hasText ? b : (HC.dec(r.content_enc, 'vet:' + r.id) || {}));
    const vac = b.vaccine && b.vaccine.name ? { name: V.str(b.vaccine.name, { name: 'Vacina', required: true, max: 120 }), next: V.date(b.vaccine.next_date, 'Próxima dose'), applied: V.date(b.vaccine.applied_date, 'Aplicação') || today() } : null;
    if (vac && vac.next && vac.next <= vac.applied) fail(400, 'A próxima dose precisa ser depois da aplicação');
    const ret = b.return_days ? (() => { const n = Number(b.return_days); if (!Number.isInteger(n) || n < 1 || n > 730) fail(400, 'Retorno entre 1 e 730 dias'); return n; })() : null;
    const me = D.get('SELECT name FROM users WHERE id=?', ctx.user.id), council = V.str(b.council, { name: 'Registro (CRMV)', max: 40 }), t = D.now(); let out;
    D.tx(() => {
      const x = D.run("UPDATE vet_records SET status='signed', content_enc=?, content_hash=?, signer_name=?, signer_council=?, signed_at=?, released_at=?, updated_at=? WHERE id=? AND status='draft'",
        HC.enc(content, 'vet:' + r.id), sha(JSON.stringify({ pet: r.pet_id, content })), me.name, council, t, b.release ? t : null, t, r.id);
      if (!x.changes) { out = { ok: true, already: true }; return; }
      let vid = null, rid = null;
      if (vac) { vid = D.uuid(); D.run("INSERT INTO pet_health (id, company_id, pet_id, kind, name, applied_date, next_date, vet, notes, created_by, created_at) VALUES (?,?,?,'vaccine',?,?,?,?,?,?,?)", vid, cid, r.pet_id, vac.name, vac.applied, vac.next, me.name + (council ? ' · ' + council : ''), 'Informada no prontuário', ctx.user.id, t); }
      if (ret) { rid = D.uuid(); D.run('INSERT INTO vet_returns (id, company_id, pet_id, record_id, due_date, reason, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)', rid, cid, r.pet_id, r.id, addDays(today(), ret), V.str(b.return_reason, { name: 'Motivo', max: 200 }) || `Retorno de ${ret} dias`, ctx.user.id, t, t); }
      if (r.visit_id) D.run("UPDATE pet_visits SET status='ready', updated_at=? WHERE id=? AND status IN ('checked_in','in_progress')", t, r.visit_id);
      out = { ok: true, already: false, vaccine_id: vid, return_id: rid };
    });
    if (!out.already) LOG(ctx, req, 'sign', 'vet_record', r.id, { pet: r.pet_id, vacina: vac ? vac.name : null, retorno_dias: ret });
    return out;
  });
  on('POST', '/vet/records/:id/release', async (ctx, req, P) => {
    need(ctx, 'pet.clinical'); const r = getRec(ctx, P.id); if (r.status !== 'signed') fail(409, 'Só registros assinados podem ser liberados ao tutor');
    const on = (await readJson(req)).release !== false;
    D.run('UPDATE vet_records SET released_at=?, updated_at=? WHERE id=?', on ? D.now() : null, D.now(), r.id); LOG(ctx, req, on ? 'release' : 'unrelease', 'vet_record', r.id); return { ok: true };
  });
  on('POST', '/vet/pets/:id/attachments', async (ctx, req, P) => {
    need(ctx, 'pet.clinical'); const p = getPet(ctx, P.id), b = await readJson(req, 2.5e6), cid = ctx.company.id;
    if (typeof b.data !== 'string' || !IMG.test(b.data) || b.data.length > 2e6) fail(400, 'Anexo inválido (imagem ou PDF até ~1,5 MB)');
    if (b.record_id && !D.get('SELECT 1 FROM vet_records WHERE id=? AND pet_id=? AND company_id=?', b.record_id, p.id, cid)) fail(400, 'Registro de outro animal');
    const id = D.uuid(); D.run('INSERT INTO vet_attachments (id, company_id, pet_id, record_id, name, data_enc, sha256, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)', id, cid, p.id, b.record_id || null, V.str(b.name, { name: 'Nome', max: 120 }), HC.enc(b.data, 'vet_att:' + id), sha(b.data), ctx.user.id, D.now());
    LOG(ctx, req, 'create', 'vet_attachment', id, { pet: p.id }); return { id };
  });
  on('GET', '/vet/attachments/:id', (ctx, req, P) => {
    need(ctx, 'pet.clinical'); const a = D.get('SELECT * FROM vet_attachments WHERE id=? AND company_id=? AND archived_at IS NULL', P.id, ctx.company.id); if (!a) fail(404, 'Anexo não encontrado');
    LOG(ctx, req, 'view', 'vet_attachment', a.id); return { id: a.id, name: a.name, data: HC.dec(a.data_enc, 'vet_att:' + a.id) };
  });
  on('POST', '/vet/returns/:id/status', async (ctx, req, P) => {
    if (!can(ctx, 'pet.clinical')) need(ctx, 'pet.manage');
    const x = D.get('SELECT * FROM vet_returns WHERE id=? AND company_id=?', P.id, ctx.company.id); if (!x) fail(404, 'Retorno não encontrado');
    const to = V.oneOf((await readJson(req)).status, ['pending', 'done', 'canceled'], 'Situação');
    D.run('UPDATE vet_returns SET status=?, done_at=?, updated_at=? WHERE id=?', to, to === 'done' ? D.now() : null, D.now(), x.id); LOG(ctx, req, 'status_' + to, 'vet_return', x.id); return { ok: true };
  });

  /* ----- exportação por pet (eventos, anexos e contagens) ----- */
  on('GET', '/vet/pets/:id/export', (ctx, req, P, res) => {
    need(ctx, 'pet.clinical'); const p = getPet(ctx, P.id), T = timeline(ctx, p, true);
    const records = T.records.filter(r => r.status === 'signed');
    const counts = { events: records.length + T.weights.length + T.vaccines.length + T.returns.length, records: records.length, weights: T.weights.length, vaccines: T.vaccines.length, returns: T.returns.length, attachments: T.attachments.length };
    const data = { pet: { id: p.id, name: p.name, species: p.species, breed: p.breed, sex: p.sex, birth_date: p.birth_date, identifier: p.identifier, tutor: p.tutor }, records, weights: T.weights, vaccines: T.vaccines, returns: T.returns, attachments: T.attachments };
    const manifest = { format: 'bout-vet-v1', company: (D.get('SELECT name FROM companies WHERE id=?', ctx.company.id) || {}).name, exported_at: D.now(), exported_by: (D.get('SELECT name FROM users WHERE id=?', ctx.user.id) || {}).name, pet: { id: p.id, name: p.name }, counts,
      attachments: T.attachments.map(a => ({ id: a.id, sha256: a.sha256 })), digest: sha(JSON.stringify({ ...data, attachments: data.attachments.map(a => ({ ...a, data: undefined })) })) };
    LOG(ctx, req, 'clinical_export', 'vet_chart', p.id, counts);
    sendFile(res, Buffer.from(JSON.stringify({ manifest, ...data }, null, 1), 'utf8'), 'application/json; charset=utf-8', `prontuario-${p.name}-${today()}.json`);
  });

  /* ----- link do tutor ----- */
  on('POST', '/vet/tutors/:id/link', async (ctx, req, P) => {
    need(ctx, 'pet.manage'); const c = D.get('SELECT id, name, phone FROM customers WHERE id=? AND company_id=?', P.id, ctx.company.id); if (!c) fail(404, 'Tutor não encontrado');
    const b = await readJson(req), t = D.now();
    if (b.revoke) { D.run('UPDATE vet_tutor_links SET revoked_at=? WHERE customer_id=? AND company_id=?', t, c.id, ctx.company.id); LOG(ctx, req, 'revoke', 'vet_tutor_link', c.id); return { ok: true }; }
    const token = crypto.randomBytes(24).toString('base64url');
    D.run('INSERT INTO vet_tutor_links (customer_id, company_id, token_hash, created_by, created_at) VALUES (?,?,?,?,?) ON CONFLICT(customer_id) DO UPDATE SET token_hash=excluded.token_hash, created_by=excluded.created_by, created_at=excluded.created_at, revoked_at=NULL', c.id, ctx.company.id, sha(token), ctx.user.id, t);
    LOG(ctx, req, 'create', 'vet_tutor_link', c.id); return { link: `${PUBLIC_URL()}/tutor/${token}`, phone: c.phone, name: c.name };
  });

  /* ----- Painel Hoje e indicador ----- */
  on('GET', '/vet/today', ctx => {
    need(ctx, 'pet.view'); const cid = ctx.company.id, t = today(), clin = can(ctx, 'pet.clinical');
    const visits = D.all(`SELECT v.id, v.number, v.title, v.scheduled_at, v.status, v.pet_id, p.name AS pet, p.species, c.name AS tutor, (SELECT r.id FROM vet_records r WHERE r.visit_id=v.id AND r.archived_at IS NULL) AS record_id,
        (SELECT r.status FROM vet_records r WHERE r.visit_id=v.id AND r.archived_at IS NULL) AS record_status
      FROM pet_visits v JOIN pet_pets p ON p.id=v.pet_id JOIN customers c ON c.id=v.customer_id WHERE v.company_id=? AND substr(v.scheduled_at,1,10)=? AND v.status NOT IN ('canceled') ORDER BY v.scheduled_at LIMIT 80`, cid, t);
    const returns = D.all(`SELECT x.id, x.due_date, x.reason, x.pet_id, p.name AS pet, c.name AS tutor, c.phone FROM vet_returns x JOIN pet_pets p ON p.id=x.pet_id JOIN customers c ON c.id=p.customer_id
      WHERE x.company_id=? AND x.status='pending' AND x.due_date <= ? ORDER BY x.due_date LIMIT 60`, cid, addDays(t, 7)).map(x => ({ ...x, late: x.due_date < t }));
    const drafts = D.all(`SELECT r.id, r.pet_id, r.kind, r.updated_at, r.draft_rev, p.name AS pet, c.name AS tutor, u.name AS author FROM vet_records r JOIN pet_pets p ON p.id=r.pet_id JOIN customers c ON c.id=r.customer_id JOIN users u ON u.id=r.created_by
      WHERE r.company_id=? AND r.status='draft' AND r.archived_at IS NULL ${clin ? '' : 'AND 0'} ORDER BY r.created_by=? DESC, r.updated_at DESC LIMIT 50`, cid, ctx.user.id).map(d => ({ ...d, mine: d.author === (D.get('SELECT name FROM users WHERE id=?', ctx.user.id) || {}).name, kind_label: KINDS[d.kind] }));
    const vaccines = D.all(`SELECT h.id, h.name, h.next_date, h.pet_id, p.name AS pet, c.name AS tutor, c.phone FROM pet_health h JOIN pet_pets p ON p.id=h.pet_id JOIN customers c ON c.id=p.customer_id
      WHERE h.company_id=? AND h.archived_at IS NULL AND h.kind='vaccine' AND h.next_date IS NOT NULL AND h.next_date <= ? AND p.archived_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM pet_health n WHERE n.pet_id=h.pet_id AND n.kind=h.kind AND n.name=h.name AND n.archived_at IS NULL AND n.applied_date > h.applied_date) ORDER BY h.next_date LIMIT 60`, cid, addDays(t, 15));
    return { today: t, visits, returns, drafts: clin ? drafts : null, drafts_count: D.get("SELECT count(*) n FROM vet_records WHERE company_id=? AND status='draft' AND archived_at IS NULL", cid).n, vaccines, indicator: lateReturns(ctx, t.slice(0, 8) + '01', t, null) };
  });
  on('GET', '/vet/late-returns', (ctx, req) => {
    need(ctx, 'pet.view'); const q = qs(req), to = V.date(q.get('to'), 'Até') || today(), from = V.date(q.get('from'), 'De') || to.slice(0, 8) + '01';
    if (from > to) fail(400, 'Período inválido'); if (Date.parse(to) - Date.parse(from) > 370 * 864e5) fail(400, 'Período muito longo (máximo de um ano)');
    const unit = q.get('unit') ? (D.get('SELECT id FROM units WHERE id=? AND company_id=?', q.get('unit'), ctx.company.id) || fail(400, 'Unidade inválida')).id : null;
    return lateReturns(ctx, from, to, unit);
  });
}

/* ---------- link do tutor (sem login): só documentos liberados e a carteira de vacinas ---------- */
async function publicApi(req, res, p) {
  const ip = ipOf(req);
  try {
    const m = p.match(/^\/api\/public\/tutor\/([A-Za-z0-9_-]{20,60})(?:\/doc\/([0-9a-f-]{36}))?$/); if (!m) fail(404, 'Não encontrado');
    rateLimit('pubtutor:' + ip, 120, 15 * 6e4); if (req.method !== 'GET') fail(405, 'Método não permitido');
    const l = D.get('SELECT l.*, co.archived_at AS co_arch FROM vet_tutor_links l JOIN companies co ON co.id=l.company_id WHERE l.token_hash=?', sha(m[1]));
    if (!l || l.revoked_at || l.co_arch) fail(404, 'Link inválido ou desativado. Peça um novo à clínica.');
    if (!D.get("SELECT 1 FROM company_modules WHERE company_id=? AND module_key='pet' AND enabled=1", l.company_id)) fail(404, 'Indisponível no momento.');
    const tutor = D.get('SELECT name FROM customers WHERE id=?', l.customer_id);
    if (m[2]) {
      const r = D.get("SELECT r.*, p.name, p.species, p.identifier, c.name AS tutor FROM vet_records r JOIN pet_pets p ON p.id=r.pet_id JOIN customers c ON c.id=p.customer_id WHERE r.id=? AND r.company_id=? AND p.customer_id=? AND r.status='signed' AND r.released_at IS NOT NULL", m[2], l.company_id, l.customer_id);
      if (!r) fail(404, 'Documento não liberado');
      audit.log({ companyId: l.company_id, userId: null, action: 'tutor_pdf', entity: 'vet_record', entityId: r.id, ip });
      return sendFile(res, recordPdf(l.company_id, r, r, HC.dec(r.content_enc, 'vet:' + r.id) || {}), 'application/pdf', `${KINDS[r.kind]}-${r.name}.pdf`);
    }
    const br = D.get('SELECT b.display_name, b.logo_data, t.tokens_light, c.name FROM companies c LEFT JOIN company_branding b ON b.company_id=c.id LEFT JOIN themes t ON t.id=b.theme_id WHERE c.id=?', l.company_id) || {};
    let primary = null; try { primary = JSON.parse(br.tokens_light || '{}').primary || null; } catch (_) {}
    const pets = D.all('SELECT id, name, species, breed, identifier FROM pet_pets WHERE company_id=? AND customer_id=? AND archived_at IS NULL ORDER BY name', l.company_id, l.customer_id).map(pt => ({ ...pt,
      vaccines: D.all("SELECT name, applied_date, next_date FROM pet_health WHERE pet_id=? AND archived_at IS NULL AND kind='vaccine' ORDER BY applied_date DESC LIMIT 30", pt.id),
      documents: D.all("SELECT id, kind, signed_at, released_at, signer_name FROM vet_records WHERE pet_id=? AND status='signed' AND released_at IS NOT NULL ORDER BY signed_at DESC LIMIT 50", pt.id).map(d => ({ ...d, kind_label: KINDS[d.kind] })) }));
    return send(res, 200, { company: br.display_name || br.name, logo: br.logo_data || null, primary, footer: require('./whitelabel').footer(l.company_id), tutor: String(tutor.name).split(' ')[0], pets });
  } catch (e) {
    if (e && e.status) return send(res, e.status, { erro: e.message });
    console.error('[vet public]', e); return send(res, 500, { erro: 'Erro interno' });
  }
}

module.exports = { register, publicApi, lateReturns, KINDS, FIELDS };
