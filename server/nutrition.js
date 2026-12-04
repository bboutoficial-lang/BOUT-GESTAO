'use strict';
// Perfil Nutricionista (dentro do BOUT Health): avaliação com medidas, plano alimentar versionado (dias, refeições,
// porções e substituições), publicação (o paciente só vê a versão liberada; as anteriores ficam no histórico
// profissional), PDF conferido refeição por refeição, link do paciente e entrega pelo WhatsApp que pode ser repetida
// sem publicar outra versão. Indicador: pacientes com retorno realizado ÷ pacientes com retorno previsto.
const crypto = require('crypto');
const D = require('./db');
const { fail, readJson, ipOf, rateLimit, send, sendFile, V } = require('./http');
const { can, need } = require('./access');
const audit = require('./audit');
const HC = require('./health-clinical');

const TZ = -3 * 36e5;
const today = () => new Date(Date.now() + TZ).toISOString().slice(0, 10);
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const sha = t => crypto.createHash('sha256').update(t).digest('hex');
const LOG = (ctx, req, action, entity, id, changes) => audit.log({ companyId: ctx.company.id, userId: ctx.user.id, action, entity, entityId: id, changes, ip: ipOf(req) });
const qs = req => new URL(req.url, 'http://x').searchParams;
const PUBLIC_URL = () => (process.env.PUBLIC_URL || '').replace(/\/$/, '');
const KINDS = { weight: ['Peso', 'kg'], height: ['Altura', 'cm'], waist: ['Cintura', 'cm'], hip: ['Quadril', 'cm'], arm: ['Braço', 'cm'], body_fat: ['Gordura corporal', '%'], muscle: ['Massa muscular', 'kg'], bmi: ['IMC', 'kg/m2'], other: ['Outra', 'other'] };
const UNITS = ['kg', 'g', 'cm', 'm', '%', 'kg/m2', 'mmHg', 'mg/dL', 'other'];
const PSTATUS = { draft: 'Rascunho', published: 'Liberado ao paciente', superseded: 'Substituído' };

/* ---------- plano: validação e contagens ---------- */
function readContent(b) {
  const days = Array.isArray(b.days) ? b.days : [];
  if (!days.length) fail(400, 'Inclua ao menos um dia no plano'); if (days.length > 14) fail(400, 'No máximo 14 dias');
  const food = (x, where) => ({ food: V.str(x && x.food, { name: `Alimento (${where})`, required: true, max: 120 }), portion: V.str(x && x.portion, { name: `Porção (${where})`, max: 60 }) });
  const out = days.map((d, i) => {
    const label = V.str(d && d.label, { name: `Nome do dia ${i + 1}`, required: true, max: 40 }), meals = Array.isArray(d.meals) ? d.meals : [];
    if (!meals.length) fail(400, `${label}: inclua ao menos uma refeição`); if (meals.length > 12) fail(400, `${label}: no máximo 12 refeições`);
    return { label, meals: meals.map((m, j) => {
      const name = V.str(m && m.name, { name: `Refeição ${j + 1} de ${label}`, required: true, max: 60 }), where = `${label}, ${name}`;
      const items = (Array.isArray(m.items) ? m.items : []).slice(0, 30).map(x => food(x, where)); if (!items.length) fail(400, `${where}: inclua ao menos um alimento`);
      return { name, time: m.time && /^\d{2}:\d{2}$/.test(m.time) ? m.time : null, items, substitutions: (Array.isArray(m.substitutions) ? m.substitutions : []).slice(0, 30).map(x => food(x, where + ' · substituição')), notes: V.str(m.notes, { name: `Observação (${where})`, max: 300 }) };
    }) };
  });
  return { days: out, guidance: V.str(b.guidance, { name: 'Orientações gerais', max: 3000 }) };
}
const countsOf = c => ({ days: c.days.length, meals: c.days.reduce((a, d) => a + d.meals.length, 0), substitutions: c.days.reduce((a, d) => a + d.meals.reduce((s, m) => s + m.substitutions.length, 0), 0) });
const readVersion = v => HC.dec(v.content_enc, 'nut_plan:' + v.id);
const companyBrand = cid => { const br = D.get('SELECT b.display_name, b.logo_data, t.tokens_light, c.name FROM companies c LEFT JOIN company_branding b ON b.company_id=c.id LEFT JOIN themes t ON t.id=b.theme_id WHERE c.id=?', cid) || {};
  let primary = null; try { primary = JSON.parse(br.tokens_light || '{}').primary || null; } catch (_) {} return { company: br.display_name || br.name, logo: br.logo_data || null, primary }; };

/* ---------- PDF do plano e conferência (todas as refeições chegaram?) ---------- */
function planPdf(cid, patientName, v, c) {
  const PDF = require('./pdf'), blocks = [{ text: companyBrand(cid).company || '', bold: true }, { text: `Plano alimentar · ${patientName}` }, { text: `${v.title} · versão ${v.version}${v.published_at ? ` · liberado em ${new Date(Date.parse(v.published_at) + TZ).toISOString().slice(0, 10).split('-').reverse().join('/')}` : ' · rascunho (não liberado)'}` }];
  for (const d of c.days) {
    blocks.push({ text: d.label.toUpperCase(), bold: true, gap: true });
    for (const m of d.meals) {
      blocks.push({ text: `${m.name}${m.time ? ' · ' + m.time : ''}`, bold: true, indent: 2 });
      for (const it of m.items) blocks.push({ text: `- ${it.food}${it.portion ? ' (' + it.portion + ')' : ''}`, indent: 4 });
      if (m.substitutions.length) { blocks.push({ text: 'Substituições:', indent: 4 }); for (const s of m.substitutions) blocks.push({ text: `* ${s.food}${s.portion ? ' (' + s.portion + ')' : ''}`, indent: 6 }); }
      if (m.notes) blocks.push({ text: `Obs.: ${m.notes}`, indent: 4 });
    }
  }
  if (c.guidance) { blocks.push({ text: 'Orientações gerais', bold: true, gap: true }); blocks.push({ text: c.guidance, indent: 2 }); }
  const prep = PDF.prepare(blocks), buf = PDF.render(prep, { title: `Plano alimentar · ${patientName}`, footer: `${patientName} · ${v.title} v${v.version}` });
  // conferência: lê o texto do PDF gerado e procura cada dia, refeição e substituição
  const lines = PDF.textOf(buf).map(l => l.trim()), has = t => lines.some(l => l.includes(t));
  const check = c.days.map(d => ({ day: d.label, found: has(d.label.toUpperCase()), meals: d.meals.map(m => ({ meal: m.name, found: has(m.name), items: m.items.filter(it => has('- ' + it.food)).length + '/' + m.items.length, substitutions: m.substitutions.filter(s => has('* ' + s.food)).length + '/' + m.substitutions.length,
    ok: has(m.name) && m.items.every(it => has('- ' + it.food)) && m.substitutions.every(s => has('* ' + s.food)) })) }));
  const expected = countsOf(c), found = { days: check.filter(d => d.found).length, meals: check.reduce((a, d) => a + d.meals.filter(m => m.ok).length, 0), substitutions: c.days.reduce((a, d) => a + d.meals.reduce((s, m) => s + m.substitutions.filter(x => has('* ' + x.food)).length, 0), 0) };
  return { buf, report: { ok: check.every(d => d.found && d.meals.every(m => m.ok)), pages: prep.pages, warnings: prep.warnings, expected, found, check } };
}

/* ---------- entrega ao paciente (WhatsApp conectado ou envio manual) ---------- */
function linkFor(ctx, patientId, rotate) {
  const cid = ctx.company.id; let l = D.get('SELECT * FROM nut_links WHERE patient_id=? AND company_id=? AND revoked_at IS NULL', patientId, cid);
  if (l && !rotate) return `${PUBLIC_URL()}/plano/${HC.dec(l.token_enc, 'nut_link:' + patientId).t}`;
  const token = crypto.randomBytes(24).toString('base64url'), t = D.now();
  D.run('INSERT INTO nut_links (patient_id, company_id, token_hash, token_enc, created_by, created_at) VALUES (?,?,?,?,?,?) ON CONFLICT(patient_id) DO UPDATE SET token_hash=excluded.token_hash, token_enc=excluded.token_enc, created_by=excluded.created_by, created_at=excluded.created_at, revoked_at=NULL',
    patientId, cid, sha(token), HC.enc({ t: token }, 'nut_link:' + patientId), ctx.user.id, t);
  return `${PUBLIC_URL()}/plano/${token}`;
}
async function attempt(ctx, dl) {
  const cid = ctx.company.id, v = D.get('SELECT * FROM nut_plan_versions WHERE id=?', dl.version_id), t = D.now();
  if (v.status !== 'published') { D.run("UPDATE nut_deliveries SET status='error', last_error=?, updated_at=? WHERE id=?", 'Esta versão foi substituída. Envie a versão liberada atual.', t, dl.id); return; }
  const p = D.get('SELECT c.name, c.phone FROM hlt_patients hp JOIN customers c ON c.id=hp.customer_id WHERE hp.id=?', dl.patient_id);
  const ch = ctx.modules.active.has('inbox') ? D.get("SELECT * FROM ibx_channels WHERE company_id=? AND kind='whatsapp' AND archived_at IS NULL ORDER BY created_at LIMIT 1", cid) : null;
  const text = `Olá, ${String(p.name).split(' ')[0]}! Seu plano alimentar (${v.title}, versão ${v.version}) está liberado: ${linkFor(ctx, dl.patient_id)}`;
  D.run('UPDATE nut_deliveries SET attempts=attempts+1, updated_at=? WHERE id=?', t, dl.id);
  if (!ch || !p.phone) { D.run("UPDATE nut_deliveries SET channel='manual', status='pending', last_error=?, updated_at=? WHERE id=?", !p.phone ? 'Paciente sem telefone. Copie o link e envie.' : 'WhatsApp não conectado: envio manual (copie o link ou abra no WhatsApp).', t, dl.id); return; }
  try {
    const mid = await require('./inbox').internals.sendWhatsApp(ch, p.phone, text);
    D.run("UPDATE nut_deliveries SET channel='whatsapp', to_phone=?, status='sent', message_id=?, last_error=NULL, sent_at=?, updated_at=? WHERE id=?", p.phone, mid, D.now(), D.now(), dl.id);
  } catch (e) { D.run("UPDATE nut_deliveries SET channel='whatsapp', to_phone=?, status='error', last_error=?, updated_at=? WHERE id=?", p.phone, String(e.message || 'Falha no envio').slice(0, 300), D.now(), dl.id); }
}
const dlOut = d => ({ id: d.id, version_id: d.version_id, version: d.version, channel: d.channel, status: d.status, attempts: d.attempts, last_error: d.last_error, sent_at: d.sent_at, created_at: d.created_at, updated_at: d.updated_at });

/* ---------- indicador: pacientes com retorno realizado ÷ pacientes com retorno previsto ---------- */
function returnsStats(ctx, from, to, unit) {
  const rows = D.all(`SELECT x.patient_id, c.name AS patient, max(x.status='done') AS done, min(x.due_date) AS first_due, max(x.due_date) AS last_due, count(*) AS returns
      FROM hlt_returns x JOIN hlt_patients p ON p.id=x.patient_id JOIN customers c ON c.id=p.customer_id LEFT JOIN hlt_professionals h ON h.id=x.professional_id LEFT JOIN sch_resources r ON r.id=h.resource_id
      WHERE x.company_id=? AND x.status<>'canceled' AND x.due_date BETWEEN ? AND ? ${unit ? 'AND r.unit_id=?' : ''} GROUP BY x.patient_id ORDER BY c.name`, ctx.company.id, from, to, ...(unit ? [unit] : []));
  const done = rows.filter(r => r.done).length;
  return { from, to, unit, expected: rows.length, done, pct: rows.length ? Math.round(done / rows.length * 1000) / 10 : null, rows: rows.map(r => ({ ...r, done: !!r.done })) };
}

function register(on) {
  /* ----- ficha nutricional (nutricionista) ----- */
  on('GET', '/nutrition/patients/:id', (ctx, req, P) => {
    const p = HC.chartAccess(ctx, P.id), cid = ctx.company.id, uname = id => (D.get('SELECT name FROM users WHERE id=?', id) || {}).name || null;
    const evaluations = D.all('SELECT * FROM nut_evaluations WHERE company_id=? AND patient_id=? AND archived_at IS NULL ORDER BY date DESC, created_at DESC', cid, p.id).map(e => ({ id: e.id, date: e.date, author: uname(e.created_by), created_at: e.created_at,
      notes: e.notes_enc ? (HC.dec(e.notes_enc, 'nut_eval:' + e.id) || {}).text || null : null, measures: D.all('SELECT kind, label, value, unit FROM nut_measures WHERE evaluation_id=? ORDER BY rowid', e.id) }));
    const versions = D.all('SELECT * FROM nut_plan_versions WHERE company_id=? AND patient_id=? ORDER BY version DESC', cid, p.id).map(v => ({ id: v.id, version: v.version, title: v.title, status: v.status, status_label: PSTATUS[v.status],
      days: v.days, meals: v.meals, substitutions: v.substitutions, published_at: v.published_at, published_by: uname(v.published_by), author: uname(v.created_by), updated_at: v.updated_at, content: readVersion(v) }));
    const deliveries = D.all('SELECT d.*, v.version FROM nut_deliveries d JOIN nut_plan_versions v ON v.id=d.version_id WHERE d.company_id=? AND d.patient_id=? ORDER BY d.created_at DESC LIMIT 20', cid, p.id).map(dlOut);
    const link = D.get('SELECT created_at FROM nut_links WHERE patient_id=? AND company_id=? AND revoked_at IS NULL', p.id, cid);
    LOG(ctx, req, 'view', 'nut_chart', p.id);
    return { patient: { id: p.id, name: p.name, phone: p.phone }, kinds: KINDS, units: UNITS, evaluations, versions, deliveries, link_active: !!link, today: today() };
  });
  on('POST', '/nutrition/patients/:id/evaluations', async (ctx, req, P) => {
    const p = HC.chartAccess(ctx, P.id), b = await readJson(req), cid = ctx.company.id; HC.needConsent(ctx, p);
    const date = V.date(b.date, 'Data') || today(); if (date > today()) fail(400, 'Data futura');
    const ms = (Array.isArray(b.measures) ? b.measures : []).slice(0, 40).map((m, i) => {
      const kind = V.oneOf(m.kind, Object.keys(KINDS), `Medida ${i + 1}`), value = Number(String(m.value ?? '').replace(',', '.'));
      if (!Number.isFinite(value) || value < 0 || value >= 100000) fail(400, `Valor inválido na medida ${i + 1}`);
      return { kind, label: kind === 'other' ? V.str(m.label, { name: `Nome da medida ${i + 1}`, required: true, max: 60 }) : null, value, unit: V.oneOf(m.unit || KINDS[kind][1], UNITS, `Unidade da medida ${i + 1}`) };
    });
    const notes = V.str(b.notes, { name: 'Observações', max: 4000 }); if (!ms.length && !notes) fail(400, 'Registre ao menos uma medida ou observação');
    const id = D.uuid(), t = D.now();
    D.tx(() => {
      D.run('INSERT INTO nut_evaluations (id, company_id, patient_id, date, notes_enc, created_by, created_at) VALUES (?,?,?,?,?,?,?)', id, cid, p.id, date, notes ? HC.enc({ text: notes }, 'nut_eval:' + id) : null, ctx.user.id, t);
      for (const m of ms) D.run('INSERT INTO nut_measures (id, company_id, evaluation_id, patient_id, kind, label, value, unit, date, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)', D.uuid(), cid, id, p.id, m.kind, m.label, m.value, m.unit, date, ctx.user.id, t);
    });
    LOG(ctx, req, 'create', 'nut_evaluation', id, { paciente: p.id, medidas: ms.length }); return { id };
  });

  /* ----- plano alimentar versionado ----- */
  on('POST', '/nutrition/patients/:id/plans', async (ctx, req, P) => {
    const p = HC.chartAccess(ctx, P.id), b = await readJson(req), cid = ctx.company.id; HC.needConsent(ctx, p);
    if (D.get("SELECT 1 FROM nut_plan_versions WHERE patient_id=? AND status='draft'", p.id)) fail(409, 'Já existe um plano em rascunho para este paciente. Continue o rascunho.');
    const title = V.str(b.title, { name: 'Título do plano', required: true, max: 120 }), c = readContent(b), n = countsOf(c), id = D.uuid(), t = D.now();
    D.tx(() => {
      const version = (D.get('SELECT max(version) v FROM nut_plan_versions WHERE patient_id=?', p.id).v || 0) + 1;
      D.run("INSERT INTO nut_plan_versions (id, company_id, patient_id, version, title, status, content_enc, days, meals, substitutions, created_by, created_at, updated_at) VALUES (?,?,?,?,?,'draft',?,?,?,?,?,?,?)",
        id, cid, p.id, version, title, HC.enc(c, 'nut_plan:' + id), n.days, n.meals, n.substitutions, ctx.user.id, t, t);
    });
    LOG(ctx, req, 'create', 'nut_plan', id, { paciente: p.id, ...n }); return { id, version: D.get('SELECT version FROM nut_plan_versions WHERE id=?', id).version };
  });
  const getVersion = (ctx, id) => { const v = D.get('SELECT * FROM nut_plan_versions WHERE id=? AND company_id=?', id, ctx.company.id); if (!v) fail(404, 'Plano não encontrado'); HC.chartAccess(ctx, v.patient_id); return v; };
  on('PUT', '/nutrition/plans/:id', async (ctx, req, P) => {
    const v = getVersion(ctx, P.id); if (v.status !== 'draft') fail(409, 'Versão liberada não muda. Crie uma nova versão a partir dela.');
    const b = await readJson(req), title = V.str(b.title, { name: 'Título do plano', required: true, max: 120 }), c = readContent(b), n = countsOf(c);
    D.run("UPDATE nut_plan_versions SET title=?, content_enc=?, days=?, meals=?, substitutions=?, updated_at=? WHERE id=? AND status='draft'", title, HC.enc(c, 'nut_plan:' + v.id), n.days, n.meals, n.substitutions, D.now(), v.id);
    LOG(ctx, req, 'update', 'nut_plan', v.id, n); return { ok: true };
  });
  on('POST', '/nutrition/plans/:id/discard', (ctx, req, P) => {
    const v = getVersion(ctx, P.id); if (v.status !== 'draft') fail(409, 'Só rascunhos podem ser descartados');
    D.run("DELETE FROM nut_plan_versions WHERE id=? AND status='draft'", v.id); LOG(ctx, req, 'discard', 'nut_plan', v.id, { versao: v.version }); return { ok: true };
  });
  // Libera ao paciente: a versão liberada anterior fica no histórico profissional ("substituída")
  on('POST', '/nutrition/plans/:id/publish', async (ctx, req, P) => {
    const v = getVersion(ctx, P.id), b = await readJson(req);
    if (v.status === 'published') return { ok: true, already: true };
    if (v.status !== 'draft') fail(409, 'Versão substituída não volta a ser liberada. Crie uma nova versão.');
    const { report } = planPdf(ctx.company.id, D.get('SELECT c.name FROM hlt_patients p JOIN customers c ON c.id=p.customer_id WHERE p.id=?', v.patient_id).name, v, readVersion(v));
    if (!report.ok) fail(409, 'O PDF não trouxe todas as refeições. Confira o plano antes de liberar.');
    const t = D.now();
    D.tx(() => {
      D.run("UPDATE nut_plan_versions SET status='superseded', updated_at=? WHERE patient_id=? AND status='published'", t, v.patient_id);
      D.run("UPDATE nut_plan_versions SET status='published', published_at=?, published_by=?, updated_at=? WHERE id=? AND status='draft'", t, ctx.user.id, t, v.id);
    });
    LOG(ctx, req, 'publish', 'nut_plan', v.id, { versao: v.version });
    let delivery = null;
    if (b.deliver) { const id = D.uuid(); D.run("INSERT INTO nut_deliveries (id, company_id, version_id, patient_id, channel, status, created_by, created_at, updated_at) VALUES (?,?,?,?,'whatsapp','pending',?,?,?)", id, ctx.company.id, v.id, v.patient_id, ctx.user.id, t, t);
      await attempt(ctx, D.get('SELECT * FROM nut_deliveries WHERE id=?', id)); delivery = dlOut({ ...D.get('SELECT * FROM nut_deliveries WHERE id=?', id), version: v.version }); }
    return { ok: true, delivery };
  });
  // Nova versão a partir de uma existente (o rascunho nasce com o conteúdo dela)
  on('POST', '/nutrition/plans/:id/copy', (ctx, req, P) => {
    const v = getVersion(ctx, P.id); if (D.get("SELECT 1 FROM nut_plan_versions WHERE patient_id=? AND status='draft'", v.patient_id)) fail(409, 'Já existe um rascunho para este paciente');
    const id = D.uuid(), t = D.now(), c = readVersion(v);
    D.tx(() => { const version = (D.get('SELECT max(version) v FROM nut_plan_versions WHERE patient_id=?', v.patient_id).v || 0) + 1;
      D.run("INSERT INTO nut_plan_versions (id, company_id, patient_id, version, title, status, content_enc, days, meals, substitutions, created_by, created_at, updated_at) VALUES (?,?,?,?,?,'draft',?,?,?,?,?,?,?)",
        id, ctx.company.id, v.patient_id, version, v.title, HC.enc(c, 'nut_plan:' + id), v.days, v.meals, v.substitutions, ctx.user.id, t, t); });
    LOG(ctx, req, 'copy', 'nut_plan', id, { de: v.version }); return { id };
  });
  on('GET', '/nutrition/plans/:id/pdf', (ctx, req, P, res) => {
    const v = getVersion(ctx, P.id), name = D.get('SELECT c.name FROM hlt_patients p JOIN customers c ON c.id=p.customer_id WHERE p.id=?', v.patient_id).name, out = planPdf(ctx.company.id, name, v, readVersion(v));
    if (qs(req).get('check') === '1') return out.report;
    LOG(ctx, req, 'clinical_pdf', 'nut_plan', v.id, { versao: v.version, paginas: out.report.pages });
    sendFile(res, out.buf, 'application/pdf', `plano-alimentar-${name}-v${v.version}.pdf`);
  });

  /* ----- link do paciente e entrega ----- */
  on('POST', '/nutrition/patients/:id/link', async (ctx, req, P) => {
    if (!can(ctx, 'health.manage')) HC.chartAccess(ctx, P.id);
    const p = D.get('SELECT hp.id, c.phone, c.name FROM hlt_patients hp JOIN customers c ON c.id=hp.customer_id WHERE hp.id=? AND hp.company_id=?', P.id, ctx.company.id); if (!p) fail(404, 'Paciente não encontrado');
    const b = await readJson(req);
    if (b.revoke) { D.run('UPDATE nut_links SET revoked_at=? WHERE patient_id=? AND company_id=?', D.now(), p.id, ctx.company.id); LOG(ctx, req, 'revoke', 'nut_link', p.id); return { ok: true }; }
    const link = linkFor(ctx, p.id, !!b.rotate); LOG(ctx, req, b.rotate ? 'rotate' : 'view', 'nut_link', p.id); return { link, phone: p.phone, name: p.name };
  });
  on('POST', '/nutrition/plans/:id/deliver', async (ctx, req, P) => {
    if (!can(ctx, 'health.manage')) need(ctx, 'health.clinical');
    const v = D.get('SELECT * FROM nut_plan_versions WHERE id=? AND company_id=?', P.id, ctx.company.id); if (!v) fail(404, 'Plano não encontrado');
    if (v.status !== 'published') fail(409, 'Só a versão liberada é entregue ao paciente');
    const open = D.get("SELECT * FROM nut_deliveries WHERE version_id=? AND status IN ('pending','error') ORDER BY created_at DESC LIMIT 1", v.id);
    const t = D.now(), id = open ? open.id : D.uuid();
    if (!open) D.run("INSERT INTO nut_deliveries (id, company_id, version_id, patient_id, channel, status, created_by, created_at, updated_at) VALUES (?,?,?,?,'whatsapp','pending',?,?,?)", id, ctx.company.id, v.id, v.patient_id, ctx.user.id, t, t);
    await attempt(ctx, D.get('SELECT * FROM nut_deliveries WHERE id=?', id));
    const d = dlOut({ ...D.get('SELECT * FROM nut_deliveries WHERE id=?', id), version: v.version }); LOG(ctx, req, 'deliver', 'nut_plan', v.id, { status: d.status, tentativas: d.attempts }); return d;
  });
  // Repetir uma entrega pendente ou com erro: mesma versão, nenhuma publicação nova
  on('POST', '/nutrition/deliveries/:id/retry', async (ctx, req, P) => {
    if (!can(ctx, 'health.manage')) need(ctx, 'health.clinical');
    const dl = D.get('SELECT * FROM nut_deliveries WHERE id=? AND company_id=?', P.id, ctx.company.id); if (!dl) fail(404, 'Entrega não encontrada');
    if (dl.status === 'sent') return { ...dlOut({ ...dl, version: D.get('SELECT version FROM nut_plan_versions WHERE id=?', dl.version_id).version }), already: true };
    await attempt(ctx, dl);
    const d = dlOut({ ...D.get('SELECT * FROM nut_deliveries WHERE id=?', dl.id), version: D.get('SELECT version FROM nut_plan_versions WHERE id=?', dl.version_id).version });
    LOG(ctx, req, 'deliver_retry', 'nut_delivery', dl.id, { status: d.status, tentativas: d.attempts }); return d;
  });

  /* ----- Painel Hoje e indicador ----- */
  on('GET', '/nutrition/today', ctx => {
    need(ctx, 'health.view'); const cid = ctx.company.id, t = today();
    const visits = D.all(`SELECT a.id, a.starts_at, a.status, a.title, c.name AS patient, r.name AS professional, (SELECT p.id FROM hlt_patients p WHERE p.company_id=a.company_id AND p.customer_id=a.customer_id) AS patient_id
        FROM sch_appointments a JOIN sch_resources r ON r.id=a.resource_id JOIN customers c ON c.id=a.customer_id WHERE a.company_id=? AND a.status<>'canceled' AND substr(a.starts_at,1,10)=? ORDER BY a.starts_at LIMIT 80`, cid, t)
      .map(a => ({ ...a, evaluated: !!(a.patient_id && D.get('SELECT 1 FROM nut_evaluations WHERE patient_id=? AND date=? AND archived_at IS NULL', a.patient_id, t)) }));
    const returns = D.all(`SELECT x.id, x.due_date, x.reason, x.patient_id, c.name AS patient FROM hlt_returns x JOIN hlt_patients p ON p.id=x.patient_id JOIN customers c ON c.id=p.customer_id
        WHERE x.company_id=? AND x.status='pending' AND x.due_date <= ? ORDER BY x.due_date LIMIT 50`, cid, addDays(t, 7)).map(x => ({ ...x, late: x.due_date < t }));
    const drafts = D.all(`SELECT v.id, v.version, v.title, v.updated_at, v.patient_id, c.name AS patient, v.days, v.meals FROM nut_plan_versions v JOIN hlt_patients p ON p.id=v.patient_id JOIN customers c ON c.id=p.customer_id
        WHERE v.company_id=? AND v.status='draft' ORDER BY v.updated_at LIMIT 50`, cid);
    const pending = D.all(`SELECT d.id, d.status, d.last_error, d.attempts, d.patient_id, c.name AS patient, v.version, v.title FROM nut_deliveries d JOIN nut_plan_versions v ON v.id=d.version_id JOIN hlt_patients p ON p.id=d.patient_id JOIN customers c ON c.id=p.customer_id
        WHERE d.company_id=? AND d.status IN ('pending','error') AND v.status='published' ORDER BY d.updated_at DESC LIMIT 50`, cid);
    return { today: t, visits, returns, drafts, deliveries: pending, indicator: returnsStats(ctx, t.slice(0, 8) + '01', t, null) };
  });
  on('GET', '/nutrition/returns', (ctx, req) => {
    need(ctx, 'health.view'); const q = qs(req), to = V.date(q.get('to'), 'Até') || today(), from = V.date(q.get('from'), 'De') || to.slice(0, 8) + '01';
    if (from > to) fail(400, 'Período inválido'); if (Date.parse(to) - Date.parse(from) > 370 * 864e5) fail(400, 'Período muito longo (máximo de um ano)');
    const unit = q.get('unit') ? (D.get('SELECT id FROM units WHERE id=? AND company_id=?', q.get('unit'), ctx.company.id) || fail(400, 'Unidade inválida')).id : null;
    return returnsStats(ctx, from, to, unit);
  });
}

/* ---------- link do paciente (sem login): só a versão liberada ---------- */
async function publicApi(req, res, p) {
  const ip = ipOf(req);
  try {
    const m = p.match(/^\/api\/public\/plano\/([A-Za-z0-9_-]{20,60})(\/pdf)?$/); if (!m) fail(404, 'Não encontrado');
    rateLimit('pubplano:' + ip, 120, 15 * 6e4); if (req.method !== 'GET') fail(405, 'Método não permitido');
    const l = D.get('SELECT l.*, co.archived_at AS co_arch FROM nut_links l JOIN companies co ON co.id=l.company_id WHERE l.token_hash=?', sha(m[1]));
    if (!l || l.revoked_at || l.co_arch) fail(404, 'Link inválido ou desativado. Peça um novo ao seu nutricionista.');
    if (!D.get("SELECT 1 FROM company_modules WHERE company_id=? AND module_key='health' AND enabled=1", l.company_id)) fail(404, 'Indisponível no momento.');
    const pt = D.get('SELECT c.name FROM hlt_patients hp JOIN customers c ON c.id=hp.customer_id WHERE hp.id=? AND hp.archived_at IS NULL', l.patient_id); if (!pt) fail(404, 'Link desativado.');
    const v = D.get("SELECT * FROM nut_plan_versions WHERE patient_id=? AND status='published'", l.patient_id);
    if (m[2]) { if (!v) fail(404, 'Seu nutricionista ainda não liberou o plano.');
      audit.log({ companyId: l.company_id, userId: null, action: 'patient_pdf', entity: 'nut_plan', entityId: v.id, changes: { versao: v.version }, ip });
      return sendFile(res, planPdf(l.company_id, pt.name, v, readVersion(v)).buf, 'application/pdf', `plano-alimentar-v${v.version}.pdf`); }
    const br = companyBrand(l.company_id);
    return send(res, 200, { ...br, footer: require('./whitelabel').footer(l.company_id), patient: String(pt.name).split(' ')[0],
      plan: v ? { title: v.title, version: v.version, published_at: v.published_at, ...readVersion(v) } : null });
  } catch (e) {
    if (e && e.status) return send(res, e.status, { erro: e.message });
    console.error('[nutrition public]', e); return send(res, 500, { erro: 'Erro interno' });
  }
}

module.exports = { register, publicApi, readContent, countsOf };
