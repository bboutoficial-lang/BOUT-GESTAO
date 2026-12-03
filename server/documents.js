'use strict';
// BOUT Documents: contratos, propostas, orçamentos, comprovantes e documentos empresariais.
// - Texto com controle de versões: cada alteração cria uma versão nova (as anteriores nunca mudam).
// - Modelos reutilizáveis com variáveis ({{cliente.nome}}, {{empresa.cnpj}}…) preenchidas ao criar o documento.
// - Prazos (validade, vencimento, renovação), situação (rascunho, enviado, assinado, cancelado) e documentos restritos.
// - Arquivos (PDF, imagens, Word, Excel, texto) de até 3 MB, soltos ou ligados a um documento.
// - Exportação em PDF pelo navegador. Assinatura eletrônica ainda NÃO está integrada: a assinatura é registrada à mão.
const D = require('./db');
const { fail, readJson, ipOf, V } = require('./http');
const { can, need } = require('./access');
const audit = require('./audit');

const TZ = -3 * 36e5;
const today = () => new Date(Date.now() + TZ).toISOString().slice(0, 10);
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const qs = req => new URL(req.url, 'http://x').searchParams;
const LOG = (ctx, req, action, entity, id, changes) => audit.log({ companyId: ctx.company.id, userId: ctx.user.id, action, entity, entityId: id, changes, ip: ipOf(req) });
const int = (v, name, { min = 0, max = 1e12 } = {}) => { if (v === undefined || v === null || v === '') return null; const n = Number(v); if (!Number.isInteger(n) || n < min || n > max) fail(400, `${name} inválido`); return n; };

const KINDS = { contract: 'Contrato', proposal: 'Proposta', quote: 'Orçamento', receipt: 'Comprovante', company: 'Documento da empresa', other: 'Outro' };
const STATUS = { draft: 'Rascunho', sent: 'Enviado', signed: 'Assinado', canceled: 'Cancelado' };
const NEXT = { draft: ['sent', 'signed', 'canceled'], sent: ['draft', 'signed', 'canceled'], signed: [], canceled: [] };
const MAX_FILE = 3 * 1024 * 1024;
const MIMES = /^(image\/(png|jpeg|webp|gif)|application\/pdf|text\/plain|application\/(msword|vnd\.openxmlformats-officedocument\.(wordprocessingml\.document|spreadsheetml\.sheet))|application\/vnd\.ms-excel)$/;
const VARS = [['empresa.nome', 'Nome da empresa'], ['empresa.razao_social', 'Razão social'], ['empresa.cnpj', 'CNPJ/CPF da empresa'], ['empresa.email', 'E-mail da empresa'], ['empresa.telefone', 'Telefone da empresa'],
  ['cliente.nome', 'Nome do cliente'], ['cliente.documento', 'CPF/CNPJ do cliente'], ['cliente.email', 'E-mail do cliente'], ['cliente.telefone', 'Telefone do cliente'], ['cliente.cidade', 'Cidade do cliente'],
  ['cliente.endereco', 'Endereço completo do cliente'], ['cliente.cep', 'CEP do cliente'],
  ['documento.numero', 'Número do documento'], ['documento.titulo', 'Título do documento'], ['documento.valor', 'Valor'], ['documento.prazo', 'Prazo / validade'], ['data.hoje', 'Data de hoje']];

const brl = c => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const br = d => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '');
const fmtDoc = s => (!s ? '' : s.length === 14 ? s.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') : s.length === 11 ? s.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4') : s);

// Preenche as variáveis do modelo. O que não tiver dado fica com uma linha para preencher à mão (nada é inventado).
function fill(ctx, body, d) {
  const co = ctx.company, bp = D.get('SELECT legal_name, cpf_cnpj, email, phone FROM billing_profiles WHERE company_id=?', co.id) || {};
  const cu = d.customer_id ? D.get('SELECT name, document, email, phone, zip, street, number, complement, district, city, state FROM customers WHERE id=? AND company_id=?', d.customer_id, co.id) || {} : {};
  const val = { 'empresa.nome': co.name, 'empresa.razao_social': bp.legal_name, 'empresa.cnpj': fmtDoc(bp.cpf_cnpj), 'empresa.email': bp.email, 'empresa.telefone': bp.phone,
    'cliente.nome': cu.name, 'cliente.documento': cu.document, 'cliente.email': cu.email, 'cliente.telefone': cu.phone, 'cliente.cidade': cu.city,
    'cliente.endereco': require('./cep').formatAddress(cu), 'cliente.cep': cu.zip ? `${cu.zip.slice(0, 5)}-${cu.zip.slice(5)}` : '',
    'documento.numero': d.number ? String(d.number) : '', 'documento.titulo': d.title, 'documento.valor': d.value_cents != null ? brl(d.value_cents) : '', 'documento.prazo': br(d.due_date), 'data.hoje': br(today()) };
  return body.replace(/\{\{\s*([a-z_]+\.[a-z_]+)\s*\}\}/g, (m, k) => (k in val ? (val[k] || '________________') : m));
}

/* ---------- visibilidade de restritos ---------- */
const seesRestricted = ctx => can(ctx, 'documents.restricted');
const visSql = (ctx, a = 'd') => (seesRestricted(ctx) ? '' : ` AND (${a}.restricted=0 OR ${a}.created_by=?)`);
const visArgs = ctx => (seesRestricted(ctx) ? [] : [ctx.user.id]);
function getDoc(ctx, id) {
  const d = D.get(`SELECT d.* FROM doc_documents d WHERE d.id=? AND d.company_id=?${visSql(ctx)}`, id, ctx.company.id, ...visArgs(ctx));
  if (!d) fail(404, 'Documento não encontrado'); return d;
}
const custOk = (ctx, id) => { if (id && !D.get('SELECT 1 FROM customers WHERE id=? AND company_id=?', id, ctx.company.id)) fail(400, 'Cliente inválido'); return id || null; };
const restrictedOk = (ctx, v, owner) => { const r = V.bool(v) ? 1 : 0; if (r && !seesRestricted(ctx) && owner && owner !== ctx.user.id) fail(403, 'Só quem criou pode restringir este documento'); return r; };
const late = d => !!d.due_date && d.due_date < today() && !['canceled'].includes(d.status) && !(d.kind === 'proposal' && d.status === 'signed');
const docOut = d => ({ ...d, kind_label: KINDS[d.kind], status_label: STATUS[d.status], late: late(d), due_soon: !!d.due_date && d.due_date >= today() && d.due_date <= addDays(today(), 7) && d.status !== 'canceled' });

function register(on) {
  on('GET', '/documents/setup', ctx => {
    need(ctx, 'documents.view'); const cid = ctx.company.id;
    return { today: today(), kinds: KINDS, statuses: STATUS, next: NEXT, vars: VARS,
      templates: D.all('SELECT id, name, kind FROM doc_templates WHERE company_id=? AND archived_at IS NULL ORDER BY name COLLATE NOCASE', cid),
      customers: ctx.modules.active.has('customers') ? D.all('SELECT id, name FROM customers WHERE company_id=? AND archived_at IS NULL ORDER BY name COLLATE NOCASE LIMIT 2000', cid) : [],
      can: { manage: can(ctx, 'documents.manage'), restricted: seesRestricted(ctx) }, esign: { connected: false },
      scan: (() => { const ai = require('./ai'); return ai.configured() ? { ready: true, left: ai.credits(cid).left } : { ready: false, left: 0 }; })() };
  });

  /* ----- documentos ----- */
  on('GET', '/documents', (ctx, req) => {
    need(ctx, 'documents.view'); const q = qs(req), w = ['d.company_id=?', 'd.archived_at IS NULL'], a = [ctx.company.id];
    const kind = q.get('kind'), st = q.get('status'), term = (q.get('q') || '').trim().slice(0, 80), due = q.get('due');
    if (kind && KINDS[kind]) { w.push('d.kind=?'); a.push(kind); }
    if (st && STATUS[st]) { w.push('d.status=?'); a.push(st); }
    if (term) { w.push('(d.title LIKE ? OR c.name LIKE ? OR CAST(d.number AS TEXT)=?)'); a.push(`%${term}%`, `%${term}%`, term); }
    if (due === 'soon') { w.push("d.due_date BETWEEN ? AND ? AND d.status<>'canceled'"); a.push(today(), addDays(today(), 30)); }
    if (due === 'late') { w.push("d.due_date < ? AND d.status<>'canceled'"); a.push(today()); }
    const rows = D.all(`SELECT d.id, d.number, d.title, d.kind, d.status, d.customer_id, d.due_date, d.value_cents, d.restricted, d.version, d.updated_at, c.name AS customer, u.name AS author,
      (SELECT count(*) FROM doc_files f WHERE f.document_id=d.id AND f.archived_at IS NULL) AS files
      FROM doc_documents d LEFT JOIN customers c ON c.id=d.customer_id LEFT JOIN users u ON u.id=d.created_by WHERE ${w.join(' AND ')}${visSql(ctx)} ORDER BY d.updated_at DESC LIMIT 500`, ...a, ...visArgs(ctx));
    return { rows: rows.map(docOut) };
  });
  on('GET', '/documents/:id', (ctx, req, P) => {
    need(ctx, 'documents.view'); const d = getDoc(ctx, P.id), cid = ctx.company.id;
    return { ...docOut(d), customer: d.customer_id ? (D.get('SELECT name FROM customers WHERE id=?', d.customer_id) || {}).name : null, author: (D.get('SELECT name FROM users WHERE id=?', d.created_by) || {}).name,
      body: D.get('SELECT body FROM doc_versions WHERE document_id=? AND version=?', d.id, d.version).body,
      versions: D.all('SELECT v.version, v.note, v.created_at, u.name AS author FROM doc_versions v LEFT JOIN users u ON u.id=v.created_by WHERE v.document_id=? AND v.company_id=? ORDER BY v.version DESC', d.id, cid),
      files: D.all('SELECT id, name, mime, size, created_at FROM doc_files WHERE document_id=? AND company_id=? AND archived_at IS NULL ORDER BY created_at', d.id, cid),
      company: { name: ctx.company.name, ...(D.get('SELECT legal_name, cpf_cnpj FROM billing_profiles WHERE company_id=?', cid) || {}) },
      customer_doc: d.customer_id ? D.get('SELECT name, document FROM customers WHERE id=?', d.customer_id) : null,
      can_edit: can(ctx, 'documents.manage') && ['draft', 'sent'].includes(d.status) };
  });
  on('GET', '/documents/:id/versions/:v', (ctx, req, P) => {
    need(ctx, 'documents.view'); const d = getDoc(ctx, P.id);
    const v = D.get('SELECT v.version, v.body, v.note, v.created_at, u.name AS author FROM doc_versions v LEFT JOIN users u ON u.id=v.created_by WHERE v.document_id=? AND v.version=?', d.id, int(P.v, 'Versão', { min: 1, max: 1e6 }));
    if (!v) fail(404, 'Versão não encontrada'); return v;
  });
  const readMeta = (ctx, b, owner) => ({ title: V.str(b.title, { name: 'Título', required: true, max: 160 }), kind: V.oneOf(b.kind, Object.keys(KINDS), 'Tipo', 'contract'), customer_id: custOk(ctx, V.str(b.customer_id, { max: 60 })),
    due_date: V.date(b.due_date, 'Prazo'), value_cents: int(b.value_cents, 'Valor'), restricted: restrictedOk(ctx, b.restricted, owner) });
  on('POST', '/documents', async (ctx, req) => {
    need(ctx, 'documents.manage'); const b = await readJson(req, 4e5), m = readMeta(ctx, b), cid = ctx.company.id;
    const tpl = V.str(b.template_id, { max: 60 }), t = tpl ? D.get('SELECT * FROM doc_templates WHERE id=? AND company_id=? AND archived_at IS NULL', tpl, cid) : null;
    if (tpl && !t) fail(400, 'Modelo não encontrado');
    const id = D.uuid(), now = D.now();
    D.tx(() => {
      const number = (D.get('SELECT max(number) n FROM doc_documents WHERE company_id=?', cid).n || 0) + 1;
      let body = V.str(b.body, { name: 'Texto', max: 100000 }) || (t ? t.body : null);
      if (!body) fail(400, 'Escreva o texto do documento ou escolha um modelo');
      body = fill(ctx, body, { ...m, number });
      D.run(`INSERT INTO doc_documents (id, company_id, number, title, kind, customer_id, template_id, due_date, value_cents, restricted, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        id, cid, number, m.title, m.kind, m.customer_id, t ? t.id : null, m.due_date, m.value_cents, m.restricted, ctx.user.id, now, now);
      D.run('INSERT INTO doc_versions (id, company_id, document_id, version, body, note, created_by, created_at) VALUES (?,?,?,1,?,?,?,?)', D.uuid(), cid, id, body, t ? `Criado a partir do modelo "${t.name}"` : 'Primeira versão', ctx.user.id, now);
      LOG(ctx, req, 'create', 'document', id, { title: m.title, number });
    });
    return { id };
  });
  on('PUT', '/documents/:id', async (ctx, req, P) => {
    need(ctx, 'documents.manage'); const d = getDoc(ctx, P.id), b = await readJson(req, 4e5);
    if (!['draft', 'sent'].includes(d.status)) fail(409, `Documento ${STATUS[d.status].toLowerCase()} não pode ser alterado. Duplique para criar um novo.`);
    const m = readMeta(ctx, b, d.created_by), body = V.str(b.body, { name: 'Texto', required: true, max: 100000 }), note = V.str(b.note, { name: 'O que mudou', max: 300 });
    const cur = D.get('SELECT body FROM doc_versions WHERE document_id=? AND version=?', d.id, d.version).body, now = D.now();
    D.tx(() => {
      let version = d.version;
      if (body !== cur) { version++; D.run('INSERT INTO doc_versions (id, company_id, document_id, version, body, note, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)', D.uuid(), ctx.company.id, d.id, version, body, note, ctx.user.id, now); }
      D.run('UPDATE doc_documents SET title=?, kind=?, customer_id=?, due_date=?, value_cents=?, restricted=?, version=?, updated_at=? WHERE id=?', m.title, m.kind, m.customer_id, m.due_date, m.value_cents, m.restricted, version, now, d.id);
      LOG(ctx, req, 'update', 'document', d.id, { version: version !== d.version ? [d.version, version] : undefined, due_date: d.due_date !== m.due_date ? [d.due_date, m.due_date] : undefined });
    });
    return { ok: true };
  });
  on('POST', '/documents/:id/status', async (ctx, req, P) => {
    need(ctx, 'documents.manage'); const d = getDoc(ctx, P.id), b = await readJson(req), to = V.oneOf(b.status, Object.keys(STATUS), 'Situação');
    if (!NEXT[d.status].includes(to)) fail(409, `Não é possível passar de ${STATUS[d.status].toLowerCase()} para ${STATUS[to].toLowerCase()}`);
    const now = D.now();
    if (to === 'signed') {
      const note = V.str(b.note, { name: 'Quem assinou', required: true, max: 300 }), when = V.date(b.signed_on, 'Data da assinatura') || today();
      if (when > today()) fail(400, 'A data da assinatura não pode ser futura');
      D.run("UPDATE doc_documents SET status='signed', signed_at=?, signed_note=?, updated_at=? WHERE id=?", when, note, now, d.id);
    } else if (to === 'canceled') {
      D.run("UPDATE doc_documents SET status='canceled', canceled_at=?, cancel_reason=?, updated_at=? WHERE id=?", now, V.str(b.reason, { name: 'Motivo', max: 300 }), now, d.id);
    } else D.run('UPDATE doc_documents SET status=?, sent_at=?, updated_at=? WHERE id=?', to, to === 'sent' ? now : null, now, d.id);
    LOG(ctx, req, 'status', 'document', d.id, { status: [d.status, to] }); return { ok: true };
  });
  on('POST', '/documents/:id/duplicate', async (ctx, req, P) => {
    need(ctx, 'documents.manage'); const d = getDoc(ctx, P.id), cid = ctx.company.id, id = D.uuid(), now = D.now();
    const body = D.get('SELECT body FROM doc_versions WHERE document_id=? AND version=?', d.id, d.version).body;
    let number;
    D.tx(() => {
      number = (D.get('SELECT max(number) n FROM doc_documents WHERE company_id=?', cid).n || 0) + 1;
      D.run('INSERT INTO doc_documents (id, company_id, number, title, kind, customer_id, template_id, due_date, value_cents, restricted, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
        id, cid, number, (d.title + ' (cópia)').slice(0, 160), d.kind, d.customer_id, d.template_id, null, d.value_cents, d.restricted, ctx.user.id, now, now);
      D.run('INSERT INTO doc_versions (id, company_id, document_id, version, body, note, created_by, created_at) VALUES (?,?,?,1,?,?,?,?)', D.uuid(), cid, id, body, `Cópia do documento nº ${d.number}`, ctx.user.id, now);
      LOG(ctx, req, 'duplicate', 'document', id, { from: d.number });
    });
    return { id, number };
  });
  on('POST', '/documents/:id/archive', (ctx, req, P) => {
    need(ctx, 'documents.manage'); const d = getDoc(ctx, P.id);
    D.run('UPDATE doc_documents SET archived_at=?, updated_at=? WHERE id=?', D.now(), D.now(), d.id);
    LOG(ctx, req, 'archive', 'document', d.id); return { ok: true };
  });

  /* ----- modelos ----- */
  on('GET', '/documents-templates', ctx => { need(ctx, 'documents.view'); return { rows: D.all('SELECT t.*, u.name AS author FROM doc_templates t LEFT JOIN users u ON u.id=t.created_by WHERE t.company_id=? AND t.archived_at IS NULL ORDER BY t.name COLLATE NOCASE', ctx.company.id).map(t => ({ ...t, kind_label: KINDS[t.kind] })) }; });
  // Nome repetido ignorando maiúsculas e acentos (o NOCASE do SQLite só trata letras sem acento)
  const dupName = (ctx, name, except) => { const k = name.toLocaleLowerCase('pt-BR'); return D.all('SELECT id, name FROM doc_templates WHERE company_id=? AND archived_at IS NULL', ctx.company.id).some(t => t.id !== except && t.name.toLocaleLowerCase('pt-BR') === k); };
  const readTpl = b => ({ name: V.str(b.name, { name: 'Nome', required: true, max: 120 }), kind: V.oneOf(b.kind, Object.keys(KINDS), 'Tipo', 'contract'), body: V.str(b.body, { name: 'Texto do modelo', required: true, max: 100000 }) });
  on('POST', '/documents-templates', async (ctx, req) => {
    need(ctx, 'documents.manage'); const o = readTpl(await readJson(req, 4e5)), id = D.uuid(), now = D.now();
    if (dupName(ctx, o.name)) fail(409, 'Já existe um modelo com esse nome');
    D.run('INSERT INTO doc_templates (id, company_id, name, kind, body, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)', id, ctx.company.id, o.name, o.kind, o.body, ctx.user.id, now, now);
    LOG(ctx, req, 'create', 'document_template', id, { name: o.name }); return { id };
  });
  on('PUT', '/documents-templates/:id', async (ctx, req, P) => {
    need(ctx, 'documents.manage'); const t = D.get('SELECT * FROM doc_templates WHERE id=? AND company_id=? AND archived_at IS NULL', P.id, ctx.company.id); if (!t) fail(404, 'Modelo não encontrado');
    const b = await readJson(req, 4e5);
    if (b.archive) { D.run('UPDATE doc_templates SET archived_at=?, updated_at=? WHERE id=?', D.now(), D.now(), t.id); LOG(ctx, req, 'archive', 'document_template', t.id); return { ok: true }; }
    const o = readTpl(b);
    if (dupName(ctx, o.name, t.id)) fail(409, 'Já existe um modelo com esse nome');
    D.run('UPDATE doc_templates SET name=?, kind=?, body=?, updated_at=? WHERE id=?', o.name, o.kind, o.body, D.now(), t.id);
    LOG(ctx, req, 'update', 'document_template', t.id); return { ok: true };
  });

  /* ----- arquivos: sala de arquivo virtual (data do documento, dados lidos, relatório por período) ----- */
  const FDATE = "COALESCE(f.doc_date, date(f.created_at,'-3 hours'))";
  const readFileMeta = b => ({ category: V.oneOf(b.category, Object.keys(KINDS), 'Categoria', 'other'), title: V.str(b.title, { name: 'Título', max: 160 }), party: V.str(b.party, { name: 'Emitente / outra parte', max: 160 }),
    ref_number: V.str(b.ref_number, { name: 'Número', max: 60 }), amount_cents: int(b.amount_cents, 'Valor'), summary: V.str(b.summary, { name: 'Resumo', max: 1000 }),
    doc_date: V.date(b.doc_date, 'Data do documento'), due_date: V.date(b.due_date, 'Vencimento') });
  const readData = b => {
    const data = String(b.data || '').replace(/^data:[^,]*,/, '');
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(data)) fail(400, 'Arquivo inválido');
    const size = Buffer.byteLength(data, 'base64'); if (!size) fail(400, 'Arquivo vazio'); if (size > MAX_FILE) fail(413, 'Arquivo maior que 3 MB');
    return { data, size };
  };
  on('GET', '/documents-files', (ctx, req) => {
    need(ctx, 'documents.view'); const q = qs(req), w = ['f.company_id=?', 'f.archived_at IS NULL'], a = [ctx.company.id], cat = q.get('category');
    const from = V.date(q.get('from') || null, 'Data inicial'), to = V.date(q.get('to') || null, 'Data final'), term = (q.get('q') || '').trim().slice(0, 80);
    if (from && to && to < from) fail(400, 'A data final é antes da inicial');
    if (cat && KINDS[cat]) { w.push('f.category=?'); a.push(cat); }
    if (from) { w.push(`${FDATE} >= ?`); a.push(from); }
    if (to) { w.push(`${FDATE} <= ?`); a.push(to); }
    if (term) { w.push('(f.name LIKE ? OR f.title LIKE ? OR f.party LIKE ? OR f.ref_number LIKE ? OR f.summary LIKE ?)'); a.push(...Array(5).fill(`%${term}%`)); }
    const rows = D.all(`SELECT f.id, f.name, f.category, f.mime, f.size, f.due_date, f.restricted, f.document_id, f.created_at, f.doc_date, f.title, f.party, f.ref_number, f.amount_cents, f.summary, f.scanned, ${FDATE} AS date,
      d.number AS doc_number, d.title AS doc_title, u.name AS author FROM doc_files f
      LEFT JOIN doc_documents d ON d.id=f.document_id LEFT JOIN users u ON u.id=f.created_by WHERE ${w.join(' AND ')}${visSql(ctx, 'f')} ORDER BY ${FDATE} DESC, f.created_at DESC LIMIT 1000`, ...a, ...visArgs(ctx))
      .map(f => ({ ...f, category_label: KINDS[f.category], late: !!f.due_date && f.due_date < today() }));
    return { rows, total: { count: rows.length, amount_cents: rows.reduce((s, f) => s + (f.amount_cents || 0), 0) } };
  });
  on('POST', '/documents-files', async (ctx, req) => {
    need(ctx, 'documents.manage'); const b = await readJson(req, 4.5e6);
    const name = V.str(b.name, { name: 'Nome do arquivo', required: true, max: 160 }), mime = String(b.mime || '');
    if (!MIMES.test(mime)) fail(400, 'Tipo de arquivo não aceito. Envie PDF, foto (JPG, PNG, WEBP), Word, Excel ou texto');
    const { data, size } = readData(b), m = readFileMeta(b);
    const docId = V.str(b.document_id, { max: 60 }); let restricted = restrictedOk(ctx, b.restricted);
    if (docId) { const d = getDoc(ctx, docId); restricted = d.restricted || restricted; }
    const id = D.uuid();
    D.run(`INSERT INTO doc_files (id, company_id, document_id, name, category, mime, size, data, due_date, restricted, created_by, created_at, doc_date, title, party, ref_number, amount_cents, summary, scanned)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, id, ctx.company.id, docId, name, m.category, mime, size, data, m.due_date, restricted, ctx.user.id, D.now(),
      m.doc_date || today(), m.title, m.party, m.ref_number, m.amount_cents, m.summary, V.bool(b.scanned) ? 1 : 0);
    LOG(ctx, req, 'upload', 'document_file', id, { name, document_id: docId || undefined, scanned: V.bool(b.scanned) ? 1 : undefined }); return { id };
  });
  on('PUT', '/documents-files/:id', async (ctx, req, P) => {
    need(ctx, 'documents.manage');
    const f = D.get(`SELECT f.* FROM doc_files f WHERE f.id=? AND f.company_id=? AND f.archived_at IS NULL${visSql(ctx, 'f')}`, P.id, ctx.company.id, ...visArgs(ctx)); if (!f) fail(404, 'Arquivo não encontrado');
    const b = await readJson(req), m = readFileMeta(b), name = V.str(b.name, { name: 'Nome do arquivo', required: true, max: 160 });
    D.run('UPDATE doc_files SET name=?, category=?, title=?, party=?, ref_number=?, amount_cents=?, summary=?, doc_date=?, due_date=? WHERE id=?', name, m.category, m.title, m.party, m.ref_number, m.amount_cents, m.summary, m.doc_date, m.due_date, f.id);
    LOG(ctx, req, 'update', 'document_file', f.id, audit.diff({ name: f.name, category: f.category, doc_date: f.doc_date, due_date: f.due_date, amount_cents: f.amount_cents }, { name, category: m.category, doc_date: m.doc_date, due_date: m.due_date, amount_cents: m.amount_cents }));
    return { ok: true };
  });
  // Escanear: foto ou PDF → dados prontos para conferir e salvar (BOUT IA, 1 crédito por leitura que deu certo)
  on('POST', '/documents-scan', async (ctx, req) => {
    need(ctx, 'documents.manage'); const b = await readJson(req, 4.5e6), { data } = readData(b);
    const r = await require('./ai').scanDocument(ctx, String(b.mime || ''), data);
    LOG(ctx, req, 'scan', 'document_file', null, { category: r.fields.category });
    return r;
  });
  on('GET', '/documents-files/:id', (ctx, req, P) => {
    need(ctx, 'documents.view');
    const f = D.get(`SELECT f.name, f.mime, f.size, f.data FROM doc_files f WHERE f.id=? AND f.company_id=? AND f.archived_at IS NULL${visSql(ctx, 'f')}`, P.id, ctx.company.id, ...visArgs(ctx));
    if (!f) fail(404, 'Arquivo não encontrado'); return f;
  });
  on('POST', '/documents-files/:id/archive', (ctx, req, P) => {
    need(ctx, 'documents.manage');
    const f = D.get(`SELECT f.id FROM doc_files f WHERE f.id=? AND f.company_id=? AND f.archived_at IS NULL${visSql(ctx, 'f')}`, P.id, ctx.company.id, ...visArgs(ctx)); if (!f) fail(404, 'Arquivo não encontrado');
    D.run('UPDATE doc_files SET archived_at=? WHERE id=?', D.now(), f.id); LOG(ctx, req, 'archive', 'document_file', f.id); return { ok: true };
  });
}

// Card do Início e BOUT IA (só títulos e prazos; o texto dos documentos não sai daqui)
function summary(ctx) {
  const cid = ctx.company.id, t = today(), vis = visSql(ctx), va = visArgs(ctx);
  return { drafts: D.get(`SELECT count(*) n FROM doc_documents d WHERE d.company_id=? AND d.archived_at IS NULL AND d.status='draft'${vis}`, cid, ...va).n,
    awaiting: D.get(`SELECT count(*) n FROM doc_documents d WHERE d.company_id=? AND d.archived_at IS NULL AND d.status='sent'${vis}`, cid, ...va).n,
    late: D.get(`SELECT count(*) n FROM doc_documents d WHERE d.company_id=? AND d.archived_at IS NULL AND d.status<>'canceled' AND d.due_date < ?${vis}`, cid, t, ...va).n,
    soon: D.all(`SELECT d.id, d.number, d.title, d.kind, d.due_date FROM doc_documents d WHERE d.company_id=? AND d.archived_at IS NULL AND d.status<>'canceled' AND d.due_date BETWEEN ? AND ?${vis} ORDER BY d.due_date LIMIT 5`, cid, t, addDays(t, 30), ...va).map(d => ({ ...d, kind_label: KINDS[d.kind] })) };
}

module.exports = { register, summary, fill, today, KINDS, STATUS };
