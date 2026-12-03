'use strict';
// BOUT Legal: central de solicitações jurídicas. O BOUT organiza e dá o canal; quem presta o serviço é o
// profissional habilitado (advogado com OAB ativa) cadastrado pela equipe BOUT. O software não substitui advogado.
// Fluxo: empresa abre a solicitação (resumo para encaminhamento + detalhes sigilosos) → equipe BOUT encaminha a um
// profissional → profissional envia proposta (escopo e honorários) → empresa contrata com aceite explícito (o BOUT
// não cobra; o pagamento é combinado direto com o profissional) → acompanhamento com prazos, reuniões, mensagens
// privadas, arquivos, documentos vinculados e histórico.
// Sigilo: detalhes, mensagens e arquivos são criptografados e só a empresa (legal.view) e o profissional
// responsável veem. A equipe BOUT vê só título, área, urgência, resumo e status para encaminhar.
const D = require('./db');
const { fail, readJson, ipOf, V } = require('./http');
const { can, need, companyModules } = require('./access');
const audit = require('./audit');
const S = require('./seal').sealer('bout-legal');

const AREAS = { trabalhista: 'Trabalhista', tributario: 'Tributário', contratos: 'Contratos', societario: 'Societário', consumidor: 'Consumidor', civel: 'Cível', empresarial: 'Empresarial', lgpd: 'Proteção de dados (LGPD)', marcas: 'Marcas e propriedade intelectual', outro: 'Outro' };
const STATUS = { requested: 'Aguardando encaminhamento', assigned: 'Com profissional (aguardando proposta)', proposal: 'Proposta recebida', hired: 'Contratado', in_progress: 'Em andamento', waiting_client: 'Aguardando a empresa', closed: 'Encerrado', canceled: 'Cancelado' };
const URGENCY = { low: 'Baixa', normal: 'Normal', high: 'Alta' };
const UFS = ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'];
const DISCLAIMER = 'O BOUT Legal é uma ferramenta de organização e comunicação. Ele não presta serviço jurídico e não substitui um advogado: o atendimento é feito por profissionais habilitados na OAB, responsáveis pelo trabalho conforme as regras da profissão.';
const ACTIVE = ['hired', 'in_progress', 'waiting_client'];
const TZ = -3 * 36e5;
const today = () => new Date(Date.now() + TZ).toISOString().slice(0, 10);
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const brl = c => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const MIME = /^(application\/pdf|image\/(png|jpeg|webp)|application\/(msword|vnd\.openxmlformats-officedocument\.(wordprocessingml\.document|spreadsheetml\.sheet))|application\/vnd\.ms-excel|text\/plain)$/;

const proOfUser = uid => D.get('SELECT * FROM lgl_professionals WHERE user_id=? AND active=1', uid);
const reqRow = (id, cid) => D.get('SELECT * FROM lgl_requests WHERE id=? AND company_id=?', id, cid);
const recipients = r => [...new Set([...D.all("SELECT m.user_id FROM memberships m JOIN roles x ON x.id=m.role_id WHERE m.company_id=? AND m.status='active' AND x.key IN ('owner','admin')", r.company_id).map(x => x.user_id), r.created_by].filter(Boolean))]
  .filter(u => D.get("SELECT 1 FROM memberships WHERE company_id=? AND user_id=? AND status='active'", r.company_id, u));
const notify = (r, title, body, key) => { for (const u of recipients(r)) D.run('INSERT OR IGNORE INTO notifications (id, company_id, user_id, kind, title, body, link, dedupe_key, created_at) VALUES (?,?,?,?,?,?,?,?,?)', D.uuid(), r.company_id, u, 'legal', title, body || null, '#/juridico?id=' + r.id, key ? `lgl:${key}:${u}` : null, D.now()); };
const event = (r, uid, fromPro, text) => D.run("INSERT INTO lgl_messages (id, company_id, request_id, kind, from_pro, body_enc, author_user_id, read_at, created_at) VALUES (?,?,?,'event',?,?,?,?,?)", D.uuid(), r.company_id, r.id, fromPro ? 1 : 0, S.enc(text, 'lglmsg:' + r.id), uid, D.now(), D.now());
const setStatus = (r, st, extra = '') => D.run(`UPDATE lgl_requests SET status=?, updated_at=?${extra} WHERE id=?`, st, D.now(), r.id);

/* ---------- escopos: empresa ou profissional responsável ---------- */
function companyScope(ctx, perm, rid) {
  need(ctx, perm); const r = reqRow(rid, ctx.company.id); if (!r) fail(404, 'Solicitação não encontrada');
  return { r, cid: r.company_id, uid: ctx.user.id, pro: false, ctx };
}
function proScope(ctx, rid) {
  const p = proOfUser(ctx.user.id); if (!p) fail(403, 'Área exclusiva dos profissionais jurídicos parceiros');
  const r = D.get('SELECT * FROM lgl_requests WHERE id=? AND professional_id=?', rid, p.id); if (!r) fail(404, 'Solicitação não encontrada');
  if (!D.get('SELECT 1 FROM companies WHERE id=? AND archived_at IS NULL', r.company_id) || !companyModules(r.company_id).inPlan.has('legal')) fail(404, 'Solicitação não encontrada');
  return { r, cid: r.company_id, uid: ctx.user.id, pro: true, proRow: p, ctx };
}
const needManage = X => { if (!X.pro && !can(X.ctx, 'legal.manage')) fail(403, 'Você não tem permissão para esta ação'); };
const needOpen = X => { if (['closed', 'canceled'].includes(X.r.status)) fail(409, 'Solicitação encerrada'); };
const needPro = X => { if (!X.pro) fail(403, 'Só o profissional responsável pode fazer isso'); };
const needCompany = X => { if (X.pro) fail(403, 'Só a empresa pode fazer isso'); };
const LOG = (X, req, action, changes) => audit.log({ companyId: X.cid, userId: X.uid, action, entity: 'legal_request', entityId: X.r.id, changes: { ...(changes || {}), by_professional: X.pro || undefined }, ip: ipOf(req) });

const reqOut = (r, extra = {}) => ({ id: r.id, number: r.number, title: r.title, area: r.area, area_label: AREAS[r.area] || r.area, urgency: r.urgency, urgency_label: URGENCY[r.urgency], summary: r.summary, status: r.status, status_label: STATUS[r.status],
  professional_id: r.professional_id, hired_at: r.hired_at, closed_at: r.closed_at, created_at: r.created_at, updated_at: r.updated_at, ...extra });
const proPub = p => p && { id: p.id, name: p.name, oab: `OAB/${p.oab_uf} ${p.oab_number}`, areas: JSON.parse(p.areas_json || '[]').map(a => AREAS[a] || a), bio: p.bio };

function detail(X) {
  const r = X.r, cid = X.cid;
  D.run('UPDATE lgl_messages SET read_at=? WHERE request_id=? AND from_pro=? AND read_at IS NULL', D.now(), r.id, X.pro ? 0 : 1);
  const creator = r.created_by ? D.get('SELECT name FROM users WHERE id=?', r.created_by) : null, co = D.get('SELECT name FROM companies WHERE id=?', cid);
  return {
    request: reqOut(r, { details: S.dec(r.details_enc, 'lgldet:' + r.id), created_by_name: creator && creator.name, company: co.name }),
    professional: r.professional_id ? proPub(D.get('SELECT * FROM lgl_professionals WHERE id=?', r.professional_id)) : null,
    proposals: D.all('SELECT * FROM lgl_proposals WHERE request_id=? AND company_id=? ORDER BY created_at DESC', r.id, cid).map(p => ({ ...p, decided_by_name: p.decided_by ? (D.get('SELECT name FROM users WHERE id=?', p.decided_by) || {}).name : null })),
    events: D.all("SELECT * FROM lgl_events WHERE request_id=? AND company_id=? AND status<>'canceled' ORDER BY status='open' DESC, due_at", r.id, cid).map(e => ({ ...e, late: e.status === 'open' && e.due_at.slice(0, 10) < today() })),
    messages: D.all('SELECT m.id, m.kind, m.from_pro, m.body_enc, m.created_at, u.name author FROM lgl_messages m LEFT JOIN users u ON u.id=m.author_user_id WHERE m.request_id=? AND m.company_id=? ORDER BY m.created_at, m.rowid LIMIT 2000', r.id, cid)
      .map(m => ({ id: m.id, kind: m.kind, from_pro: !!m.from_pro, author: m.author, created_at: m.created_at, body: S.dec(m.body_enc, 'lglmsg:' + r.id) ?? '[conteúdo ilegível: a chave do servidor mudou]' })),
    files: D.all('SELECT id, name, mime, size, from_pro, created_at FROM lgl_files WHERE request_id=? AND company_id=? AND archived_at IS NULL ORDER BY created_at', r.id, cid),
    docs: D.all('SELECT d.id, d.number, d.title, d.kind, d.status, d.version, x.created_at FROM lgl_request_docs x JOIN doc_documents d ON d.id=x.document_id WHERE x.request_id=? AND x.company_id=? AND d.archived_at IS NULL ORDER BY x.created_at', r.id, cid),
    can: { manage: X.pro || can(X.ctx, 'legal.manage'), pro: X.pro, documents: !X.pro && X.ctx.modules.active.has('documents') && can(X.ctx, 'documents.view') },
    disclaimer: DISCLAIMER,
  };
}

function summary(ctx) {
  const cid = ctx.company.id, n = (w, ...a) => D.get(`SELECT count(*) n FROM lgl_requests WHERE company_id=? AND ${w}`, cid, ...a).n;
  const next = D.get(`SELECT e.title, e.due_at, e.kind, r.number, r.id rid FROM lgl_events e JOIN lgl_requests r ON r.id=e.request_id WHERE e.company_id=? AND e.status='open' AND r.status NOT IN ('closed','canceled') AND substr(e.due_at,1,10) >= ? ORDER BY e.due_at LIMIT 1`, cid, today());
  return { open: n("status NOT IN ('closed','canceled')"), proposals: n("status='proposal'"), waiting_client: n("status='waiting_client'"),
    unread: D.get('SELECT count(*) n FROM lgl_messages WHERE company_id=? AND from_pro=1 AND read_at IS NULL', cid).n,
    deadlines_soon: D.get("SELECT count(*) n FROM lgl_events e JOIN lgl_requests r ON r.id=e.request_id WHERE e.company_id=? AND e.kind='deadline' AND e.status='open' AND r.status NOT IN ('closed','canceled') AND substr(e.due_at,1,10) <= ?", cid, addDays(today(), 3)).n,
    next: next || null };
}

function register(on) {
  /* ----- empresa: lista e abertura ----- */
  on('GET', '/legal', ctx => {
    need(ctx, 'legal.view'); const cid = ctx.company.id;
    const rows = D.all(`SELECT r.*, p.name pro_name, (SELECT count(*) FROM lgl_messages m WHERE m.request_id=r.id AND m.from_pro=1 AND m.read_at IS NULL) unread,
      (SELECT min(e.due_at) FROM lgl_events e WHERE e.request_id=r.id AND e.status='open') next_due FROM lgl_requests r LEFT JOIN lgl_professionals p ON p.id=r.professional_id WHERE r.company_id=? ORDER BY r.status IN ('closed','canceled'), r.updated_at DESC LIMIT 300`, cid)
      .map(r => reqOut(r, { professional: r.pro_name, unread: r.unread, next_due: r.next_due }));
    return { rows, summary: summary(ctx), areas: AREAS, statuses: STATUS, urgency: URGENCY, disclaimer: DISCLAIMER, today: today(),
      professionals: D.get('SELECT count(*) n FROM lgl_professionals WHERE active=1').n, can: { manage: can(ctx, 'legal.manage') } };
  });
  on('POST', '/legal/requests', async (ctx, req) => {
    need(ctx, 'legal.manage'); const cid = ctx.company.id, b = await readJson(req);
    const o = { title: V.str(b.title, { name: 'Título', min: 3, max: 160, required: true }), area: V.oneOf(b.area, Object.keys(AREAS), 'Área'), urgency: V.oneOf(b.urgency, Object.keys(URGENCY), 'Urgência', 'normal'),
      summary: V.str(b.summary, { name: 'Resumo para encaminhamento', min: 10, max: 600, required: true }), details: V.str(b.details, { name: 'Detalhes', max: 20000 }) };
    const id = D.uuid(), t = D.now();
    D.tx(() => {
      const num = D.get('SELECT COALESCE(max(number),0)+1 n FROM lgl_requests WHERE company_id=?', cid).n;
      D.run("INSERT INTO lgl_requests (id, company_id, number, title, area, urgency, summary, details_enc, status, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,'requested',?,?,?)",
        id, cid, num, o.title, o.area, o.urgency, o.summary, o.details ? S.enc(o.details, 'lgldet:' + id) : null, ctx.user.id, t, t);
      event({ id, company_id: cid }, ctx.user.id, false, 'Solicitação aberta. A equipe BOUT vai encaminhar a um profissional habilitado.');
    });
    audit.log({ companyId: cid, userId: ctx.user.id, action: 'create', entity: 'legal_request', entityId: id, changes: { area: o.area }, ip: ipOf(req) });
    return { id };
  });

  /* ----- rotas do caso: empresa (/legal/requests/:rid) e profissional (/legal-pro/requests/:rid) ----- */
  const R = (method, sub, fn, perm = 'legal.view') => {
    on(method, '/legal/requests/:rid' + sub, (ctx, req, P) => fn(companyScope(ctx, perm, P.rid), req, P));
    on(method, '/legal-pro/requests/:rid' + sub, (ctx, req, P) => fn(proScope(ctx, P.rid), req, P));
  };
  R('GET', '', X => detail(X));
  R('POST', '/messages', async (X, req) => {
    needManage(X); needOpen(X); if (!X.r.professional_id) fail(409, 'Aguarde o encaminhamento a um profissional para conversar');
    const body = V.str((await readJson(req)).body, { name: 'Mensagem', max: 8000, required: true }), t = D.now();
    D.run("INSERT INTO lgl_messages (id, company_id, request_id, kind, from_pro, body_enc, author_user_id, created_at) VALUES (?,?,?,'message',?,?,?,?)", D.uuid(), X.cid, X.r.id, X.pro ? 1 : 0, S.enc(body, 'lglmsg:' + X.r.id), X.uid, t);
    D.run('UPDATE lgl_requests SET updated_at=? WHERE id=?', t, X.r.id);
    if (X.pro) notify(X.r, `Mensagem do profissional · solicitação nº ${X.r.number}`, 'Abra o BOUT Legal para ler.', `msg:${X.r.id}:${t.slice(0, 13)}`);
    LOG(X, req, 'message'); return { ok: true };
  });
  R('POST', '/events', async (X, req) => {
    needManage(X); needOpen(X); const b = await readJson(req);
    const kind = V.oneOf(b.kind, ['deadline', 'meeting'], 'Tipo'), title = V.str(b.title, { name: 'Descrição', min: 2, max: 160, required: true });
    const due = String(b.due_at || '');
    if (kind === 'deadline' ? !/^\d{4}-\d{2}-\d{2}$/.test(due) : !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(due)) fail(400, kind === 'deadline' ? 'Informe a data do prazo' : 'Informe a data e a hora da reunião');
    if (isNaN(Date.parse(due.length === 10 ? due + 'T00:00:00Z' : due + ':00Z'))) fail(400, 'Data inválida');
    const link = V.str(b.meeting_url, { name: 'Link da reunião', max: 500 }); if (link && !/^https:\/\/\S+$/i.test(link)) fail(400, 'O link da reunião precisa começar com https://');
    const id = D.uuid(), t = D.now();
    D.run("INSERT INTO lgl_events (id, company_id, request_id, kind, title, due_at, meeting_url, status, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,'open',?,?,?)", id, X.cid, X.r.id, kind, title, due, kind === 'meeting' ? link : null, X.uid, t, t);
    const when = kind === 'deadline' ? `${due.slice(8, 10)}/${due.slice(5, 7)}/${due.slice(0, 4)}` : `${due.slice(8, 10)}/${due.slice(5, 7)} às ${due.slice(11, 16)}`;
    event(X.r, X.uid, X.pro, `${kind === 'deadline' ? 'Prazo' : 'Reunião'} marcado: ${title} (${when})`);
    if (X.pro) notify(X.r, `${kind === 'deadline' ? 'Novo prazo' : 'Reunião marcada'} · solicitação nº ${X.r.number}`, `${title} · ${when}`, 'ev:' + id);
    LOG(X, req, 'event', { kind }); return { id };
  });
  R('PUT', '/events/:eid', async (X, req, P) => {
    needManage(X); const e = D.get('SELECT * FROM lgl_events WHERE id=? AND request_id=? AND company_id=?', P.eid, X.r.id, X.cid); if (!e) fail(404, 'Prazo ou reunião não encontrado');
    const st = V.oneOf((await readJson(req)).status, ['open', 'done', 'canceled'], 'Status');
    D.run('UPDATE lgl_events SET status=?, updated_at=? WHERE id=?', st, D.now(), e.id);
    event(X.r, X.uid, X.pro, `${e.kind === 'deadline' ? 'Prazo' : 'Reunião'} "${e.title}": ${st === 'done' ? 'concluído' : st === 'canceled' ? 'cancelado' : 'reaberto'}`);
    LOG(X, req, 'event_status', { status: st }); return { ok: true };
  });
  R('POST', '/files', async (X, req) => {
    needManage(X); needOpen(X); const b = await readJson(req, 5.5e6);
    const name = V.str(b.name, { name: 'Nome do arquivo', max: 160, required: true }), mime = String(b.mime || '');
    if (!MIME.test(mime)) fail(400, 'Formato não aceito (use PDF, imagem, Word, Excel ou texto)');
    const data = String(b.data || '').replace(/^data:[^,]*,/, ''); if (!/^[A-Za-z0-9+/=]+$/.test(data)) fail(400, 'Arquivo inválido');
    const size = Buffer.from(data, 'base64').length; if (!size) fail(400, 'Arquivo vazio'); if (size > 3145728) fail(413, 'O arquivo pode ter até 3 MB');
    const id = D.uuid();
    D.run('INSERT INTO lgl_files (id, company_id, request_id, name, mime, size, data_enc, from_pro, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)', id, X.cid, X.r.id, name, mime, size, S.enc(data, 'lglfile:' + id), X.pro ? 1 : 0, X.uid, D.now());
    event(X.r, X.uid, X.pro, `Arquivo enviado: ${name}`);
    if (X.pro) notify(X.r, `Arquivo do profissional · solicitação nº ${X.r.number}`, name, 'file:' + id);
    LOG(X, req, 'file', { name }); return { id };
  });
  R('GET', '/files/:fid', (X, req, P) => {
    const f = D.get('SELECT * FROM lgl_files WHERE id=? AND request_id=? AND company_id=? AND archived_at IS NULL', P.fid, X.r.id, X.cid); if (!f) fail(404, 'Arquivo não encontrado');
    const data = S.dec(f.data_enc, 'lglfile:' + f.id); if (data === null) fail(503, 'Arquivo ilegível: a chave de segurança do servidor mudou');
    LOG(X, req, 'file_download', { name: f.name }); return { name: f.name, mime: f.mime, data };
  });
  R('POST', '/status', async (X, req) => {
    needManage(X); const st = V.oneOf((await readJson(req)).status, Object.keys(STATUS), 'Status'), r = X.r;
    if (X.pro) {
      if (!['in_progress', 'waiting_client', 'closed'].includes(st)) fail(400, 'Status inválido');
      if (!ACTIVE.includes(r.status)) fail(409, 'O caso só pode ser movimentado depois da contratação');
    } else {
      if (st !== 'canceled') fail(400, 'A empresa pode apenas cancelar a solicitação');
      needOpen(X);
    }
    D.tx(() => { setStatus(r, st, st === 'closed' || st === 'canceled' ? `, closed_at='${D.now()}'` : ''); event(r, X.uid, X.pro, `Status: ${STATUS[st]}`); });
    if (X.pro) notify(r, `Solicitação nº ${r.number}: ${STATUS[st]}`, r.title, `st:${r.id}:${st}`);
    LOG(X, req, 'status', { status: st }); return { ok: true };
  });

  /* ----- proposta e contratação ----- */
  on('POST', '/legal-pro/requests/:rid/proposals', async (ctx, req, P) => {
    const X = proScope(ctx, P.rid), r = X.r, b = await readJson(req);
    if (!['assigned', 'proposal'].includes(r.status)) fail(409, 'Não é possível enviar proposta nesta etapa');
    const fee = Number(b.fee_cents); if (!Number.isInteger(fee) || fee < 0 || fee > 1e11) fail(400, 'Honorários inválidos');
    const o = { scope: V.str(b.scope, { name: 'Escopo do serviço', min: 10, max: 4000, required: true }), terms: V.str(b.fee_terms, { name: 'Condições de pagamento', max: 600 }), valid: V.date(b.valid_until, 'Validade') };
    if (o.valid && o.valid < today()) fail(400, 'A validade já passou');
    const id = D.uuid();
    D.tx(() => {
      D.run("UPDATE lgl_proposals SET status='withdrawn' WHERE request_id=? AND status='sent'", r.id);
      D.run("INSERT INTO lgl_proposals (id, company_id, request_id, professional_id, scope, fee_cents, fee_terms, valid_until, status, created_at) VALUES (?,?,?,?,?,?,?,?,'sent',?)", id, X.cid, r.id, X.proRow.id, o.scope, fee, o.terms, o.valid, D.now());
      setStatus(r, 'proposal'); event(r, X.uid, true, `Proposta enviada: ${brl(fee)}`);
    });
    notify(r, `Proposta recebida · solicitação nº ${r.number}`, `${X.proRow.name}: ${brl(fee)}. Revise e decida no BOUT Legal.`, 'prop:' + id);
    LOG(X, req, 'proposal', { fee_cents: fee }); return { id };
  });
  on('POST', '/legal/requests/:rid/proposals/:pid/decide', async (ctx, req, P) => {
    const X = companyScope(ctx, 'legal.manage', P.rid), r = X.r, b = await readJson(req);
    const p = D.get("SELECT * FROM lgl_proposals WHERE id=? AND request_id=? AND company_id=? AND status='sent'", P.pid, r.id, X.cid); if (!p) fail(404, 'Proposta não encontrada ou já decidida');
    const dec = V.oneOf(b.decision, ['accept', 'decline'], 'Decisão');
    if (dec === 'accept') {
      if (b.confirm !== true) fail(400, 'Confirme a contratação');
      if (p.valid_until && p.valid_until < today()) fail(409, 'A proposta venceu. Peça uma nova ao profissional.');
      D.tx(() => {
        D.run("UPDATE lgl_proposals SET status='accepted', decided_by=?, decided_at=? WHERE id=?", X.uid, D.now(), p.id);
        setStatus(r, 'hired', `, hired_at='${D.now()}'`);
        event(r, X.uid, false, `Proposta aceita (${brl(p.fee_cents)}). Serviço contratado diretamente com o profissional; o pagamento é combinado com ele, o BOUT não faz cobrança.`);
      });
    } else {
      D.tx(() => { D.run("UPDATE lgl_proposals SET status='declined', decided_by=?, decided_at=? WHERE id=?", X.uid, D.now(), p.id); setStatus(r, 'assigned'); event(r, X.uid, false, 'Proposta recusada'); });
    }
    LOG(X, req, dec === 'accept' ? 'hire' : 'decline', { fee_cents: p.fee_cents }); return { ok: true };
  });

  /* ----- documentos do BOUT Documents vinculados ----- */
  on('POST', '/legal/requests/:rid/docs', async (ctx, req, P) => {
    const X = companyScope(ctx, 'legal.manage', P.rid); needOpen(X); need(ctx, 'documents.view');
    const b = await readJson(req), seesAll = can(ctx, 'documents.restricted');
    const d = D.get(`SELECT id, number, title FROM doc_documents WHERE id=? AND company_id=? AND archived_at IS NULL${seesAll ? '' : ' AND (restricted=0 OR created_by=?)'}`, String(b.document_id || ''), X.cid, ...(seesAll ? [] : [ctx.user.id]));
    if (!d) fail(404, 'Documento não encontrado');
    D.run('INSERT OR IGNORE INTO lgl_request_docs (company_id, request_id, document_id, created_by, created_at) VALUES (?,?,?,?,?)', X.cid, X.r.id, d.id, X.uid, D.now());
    event(X.r, X.uid, false, `Documento vinculado: nº ${d.number} · ${d.title}`);
    LOG(X, req, 'link_document', { document: d.id }); return { ok: true };
  });
  on('POST', '/legal/requests/:rid/docs/:did/remove', (ctx, req, P) => {
    const X = companyScope(ctx, 'legal.manage', P.rid);
    D.run('DELETE FROM lgl_request_docs WHERE request_id=? AND document_id=? AND company_id=?', X.r.id, P.did, X.cid);
    event(X.r, X.uid, false, 'Documento desvinculado'); LOG(X, req, 'unlink_document', { document: P.did }); return { ok: true };
  });
  R('GET', '/docs/:did', (X, req, P) => {
    if (!D.get('SELECT 1 FROM lgl_request_docs WHERE request_id=? AND document_id=? AND company_id=?', X.r.id, P.did, X.cid)) fail(404, 'Documento não vinculado a esta solicitação');
    const d = D.get('SELECT id, number, title, kind, status, version FROM doc_documents WHERE id=? AND company_id=? AND archived_at IS NULL', P.did, X.cid); if (!d) fail(404, 'Documento não encontrado');
    const v = D.get('SELECT body, version, created_at FROM doc_versions WHERE document_id=? AND company_id=? ORDER BY version DESC LIMIT 1', d.id, X.cid);
    LOG(X, req, 'view_document', { document: d.id }); return { ...d, body: v ? v.body : '', version_at: v ? v.created_at : null };
  });

  /* ----- profissional e equipe BOUT ----- */
  on('GET', '/legal-pro', ctx => {
    const p = proOfUser(ctx.user.id), admin = !!ctx.user.is_platform_admin;
    if (!p && !admin) fail(403, 'Área exclusiva dos profissionais jurídicos parceiros');
    const base = `SELECT r.*, c.name company, p.name pro_name FROM lgl_requests r JOIN companies c ON c.id=r.company_id LEFT JOIN lgl_professionals p ON p.id=r.professional_id WHERE c.archived_at IS NULL`;
    const mine = p ? D.all(`${base} AND r.professional_id=? ORDER BY r.status IN ('closed','canceled'), r.updated_at DESC LIMIT 300`, p.id)
      .map(r => reqOut(r, { company: r.company, unread: D.get('SELECT count(*) n FROM lgl_messages WHERE request_id=? AND from_pro=0 AND kind=\'message\' AND read_at IS NULL', r.id).n,
        next_due: (D.get("SELECT min(due_at) v FROM lgl_events WHERE request_id=? AND status='open'", r.id) || {}).v })) : [];
    // Equipe BOUT: só dados de encaminhamento (sem detalhes, mensagens nem arquivos)
    const queue = admin ? D.all(`${base} ORDER BY r.status='requested' DESC, r.created_at DESC LIMIT 300`).map(r => reqOut(r, { company: r.company, professional: r.pro_name })) : [];
    return { me: proPub(p), admin, areas: AREAS, statuses: STATUS, urgency: URGENCY, ufs: UFS, disclaimer: DISCLAIMER, today: today(), mine, queue,
      professionals: admin ? D.all('SELECT p.*, u.email FROM lgl_professionals p JOIN users u ON u.id=p.user_id ORDER BY p.active DESC, p.name COLLATE NOCASE').map(x => ({ ...proPub(x), active: !!x.active, email: x.email, oab_number: x.oab_number, oab_uf: x.oab_uf, area_keys: JSON.parse(x.areas_json) })) : [] };
  });
  const needAdmin = ctx => { if (!ctx.user.is_platform_admin) fail(403, 'Área exclusiva da equipe BOUT'); };
  const readPro = b => {
    const uf = V.oneOf(String(b.oab_uf || '').toUpperCase(), UFS, 'UF da OAB'), num = V.str(b.oab_number, { name: 'Número da OAB', max: 20, required: true });
    if (!/^[0-9]{1,7}([-.]?[A-Za-z]{1,2})?$/.test(num)) fail(400, 'Número da OAB inválido');
    const areas = (Array.isArray(b.areas) ? b.areas : []).filter(a => AREAS[a]); if (!areas.length) fail(400, 'Escolha ao menos uma área de atuação');
    return { name: V.str(b.name, { name: 'Nome', min: 2, max: 120, required: true }), uf, num: num.toUpperCase(), areas: JSON.stringify([...new Set(areas)]), bio: V.str(b.bio, { name: 'Apresentação', max: 1000 }) };
  };
  on('POST', '/admin/legal/professionals', async (ctx, req) => {
    needAdmin(ctx); const b = await readJson(req), o = readPro(b), email = V.email(b.email);
    const u = D.get('SELECT id FROM users WHERE lower(email)=?', email); if (!u) fail(404, 'Nenhuma conta BOUT com este e-mail. O profissional precisa criar a conta primeiro.');
    if (D.get('SELECT 1 FROM lgl_professionals WHERE user_id=?', u.id)) fail(409, 'Esta conta já é de um profissional cadastrado');
    if (D.get('SELECT 1 FROM lgl_professionals WHERE oab_uf=? AND oab_number=?', o.uf, o.num)) fail(409, 'Esta inscrição na OAB já está cadastrada');
    const id = D.uuid(), t = D.now();
    D.run('INSERT INTO lgl_professionals (id, user_id, name, oab_number, oab_uf, areas_json, bio, active, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,1,?,?,?)', id, u.id, o.name, o.num, o.uf, o.areas, o.bio, ctx.user.id, t, t);
    audit.log({ companyId: null, userId: ctx.user.id, action: 'create', entity: 'legal_professional', entityId: id, changes: { oab: `${o.uf} ${o.num}` }, ip: ipOf(req) });
    return { id };
  });
  on('PUT', '/admin/legal/professionals/:id', async (ctx, req, P) => {
    needAdmin(ctx); const p = D.get('SELECT * FROM lgl_professionals WHERE id=?', P.id); if (!p) fail(404, 'Profissional não encontrado');
    const b = await readJson(req);
    if (b.active !== undefined && Object.keys(b).length === 1) D.run('UPDATE lgl_professionals SET active=?, updated_at=? WHERE id=?', b.active ? 1 : 0, D.now(), p.id);
    else {
      const o = readPro(b);
      if (D.get('SELECT 1 FROM lgl_professionals WHERE oab_uf=? AND oab_number=? AND id<>?', o.uf, o.num, p.id)) fail(409, 'Esta inscrição na OAB já está cadastrada');
      D.run('UPDATE lgl_professionals SET name=?, oab_number=?, oab_uf=?, areas_json=?, bio=?, updated_at=? WHERE id=?', o.name, o.num, o.uf, o.areas, o.bio, D.now(), p.id);
    }
    audit.log({ companyId: null, userId: ctx.user.id, action: 'update', entity: 'legal_professional', entityId: p.id, ip: ipOf(req) }); return { ok: true };
  });
  on('POST', '/admin/legal/requests/:rid/assign', async (ctx, req, P) => {
    needAdmin(ctx); const r = D.get('SELECT * FROM lgl_requests WHERE id=?', P.rid); if (!r) fail(404, 'Solicitação não encontrada');
    if (!['requested', 'assigned', 'proposal'].includes(r.status)) fail(409, 'Só dá para encaminhar antes da contratação');
    const p = D.get('SELECT * FROM lgl_professionals WHERE id=? AND active=1', String((await readJson(req)).professional_id || '')); if (!p) fail(400, 'Profissional inválido');
    D.tx(() => {
      D.run("UPDATE lgl_proposals SET status='withdrawn' WHERE request_id=? AND status='sent'", r.id);
      D.run("UPDATE lgl_requests SET professional_id=?, status='assigned', updated_at=? WHERE id=?", p.id, D.now(), r.id);
      event(r, ctx.user.id, false, `Encaminhada pela equipe BOUT para ${p.name} (OAB/${p.oab_uf} ${p.oab_number})`);
    });
    notify(r, `Solicitação nº ${r.number} encaminhada`, `${p.name} (OAB/${p.oab_uf} ${p.oab_number}) vai analisar e enviar uma proposta.`, `asg:${r.id}:${p.id}`);
    audit.log({ companyId: r.company_id, userId: ctx.user.id, action: 'assign', entity: 'legal_request', entityId: r.id, changes: { professional: p.id, by_bout: true }, ip: ipOf(req) });
    return { ok: true };
  });
}

module.exports = { register, summary, today, AREAS, STATUS, isPro: uid => !!proOfUser(uid) };
