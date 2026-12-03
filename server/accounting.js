'use strict';
// BOUT Accounting: central de relacionamento contábil. O BOUT organiza; quem presta o serviço é o contador
// habilitado (CRC ativo) cadastrado pela equipe BOUT. Duas formas de vínculo:
//  1) "Conectar meu contador": a empresa informa o e-mail da conta BOUT do contador da rede; ele aceita.
//  2) "Contratar pela rede BOUT": pedido → equipe BOUT encaminha → contador envia proposta (honorário mensal) →
//     a empresa aceita com confirmação explícita. O BOUT não cobra; o honorário é combinado direto.
// Com o vínculo ativo: documentos enviados, documentos fiscais, guias (com "lançar em contas a pagar"), relatórios,
// calendário de obrigações, solicitações, comunicação privada e histórico. O contador só vê o que é do vínculo dele.
// Encerrar o vínculo é sempre possível e simples (a empresa ou o contador).
const D = require('./db');
const { fail, readJson, ipOf, V } = require('./http');
const { can, need, companyModules } = require('./access');
const audit = require('./audit');
const S = require('./seal').sealer('bout-accounting');

const KINDS = { company_doc: 'Documento da empresa', fiscal_doc: 'Documento fiscal', guide: 'Guia', report: 'Relatório' };
const SPHERES = { federal: 'Federal', estadual: 'Estadual', municipal: 'Municipal', trabalhista: 'Trabalhista', outra: 'Outra' };
const REGIMES = { mei: 'MEI', simples: 'Simples Nacional', presumido: 'Lucro Presumido', real: 'Lucro Real', nao_sei: 'Não sei' };
const TSTATUS = { open: 'Aberta', in_progress: 'Em andamento', done: 'Concluída', canceled: 'Cancelada' };
const HSTATUS = { requested: 'Aguardando encaminhamento', assigned: 'Com contador (aguardando proposta)', proposal: 'Proposta recebida', hired: 'Contratado', canceled: 'Cancelado' };
const UFS = ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'];
const DISCLAIMER = 'O BOUT Accounting organiza a relação com o seu contador. Os serviços contábeis são prestados por profissionais habilitados no CRC, responsáveis pelo trabalho; o BOUT não faz contabilidade nem cobra honorários.';
const MIME = /^(application\/pdf|image\/(png|jpeg|webp)|application\/(msword|vnd\.openxmlformats-officedocument\.(wordprocessingml\.document|spreadsheetml\.sheet))|application\/vnd\.ms-excel|text\/(plain|csv|xml)|application\/xml|application\/zip)$/;
const TZ = -3 * 36e5;
const today = () => new Date(Date.now() + TZ).toISOString().slice(0, 10);
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const nextMonth = d => { const [y, m, dd] = d.split('-').map(Number), last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); return new Date(Date.UTC(y, m, Math.min(dd, last))).toISOString().slice(0, 10); };
const brl = c => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

const proOfUser = uid => D.get('SELECT * FROM acc_professionals WHERE user_id=? AND active=1', uid);
const proPub = p => p && { id: p.id, name: p.name, crc: `CRC/${p.crc_uf} ${p.crc_number}`, firm: p.firm, bio: p.bio };
const activeLink = cid => D.get("SELECT * FROM acc_links WHERE company_id=? AND status='active'", cid);
const owners = cid => D.all("SELECT m.user_id FROM memberships m JOIN roles x ON x.id=m.role_id WHERE m.company_id=? AND m.status='active' AND x.key IN ('owner','admin')", cid).map(x => x.user_id);
const notify = (cid, title, body, link, key) => { for (const u of owners(cid)) D.run('INSERT OR IGNORE INTO notifications (id, company_id, user_id, kind, title, body, link, dedupe_key, created_at) VALUES (?,?,?,?,?,?,?,?,?)', D.uuid(), cid, u, 'accounting', title, body || null, link || '#/contabil', key ? `acc:${key}:${u}` : null, D.now()); };
const event = (cid, linkId, uid, fromPro, text) => D.run("INSERT INTO acc_messages (id, company_id, link_id, kind, from_pro, body_enc, author_user_id, read_at, created_at) VALUES (?,?,?,'event',?,?,?,?,?)", D.uuid(), cid, linkId, fromPro ? 1 : 0, S.enc(text, 'accmsg:' + cid), uid, D.now(), D.now());

/* ---------- escopos ---------- */
function companyScope(ctx, perm) {
  need(ctx, perm); const l = activeLink(ctx.company.id);
  return { cid: ctx.company.id, uid: ctx.user.id, pro: false, link: l, ctx };
}
function proScope(ctx, cid) {
  const p = proOfUser(ctx.user.id); if (!p) fail(403, 'Área exclusiva dos contadores parceiros');
  const l = D.get("SELECT * FROM acc_links WHERE company_id=? AND professional_id=? AND status='active'", cid, p.id); if (!l) fail(404, 'Empresa não encontrada');
  if (!D.get('SELECT 1 FROM companies WHERE id=? AND archived_at IS NULL', cid) || !companyModules(cid).inPlan.has('accounting')) fail(404, 'Empresa não encontrada');
  return { cid, uid: ctx.user.id, pro: true, proRow: p, link: l, ctx };
}
const needLink = X => { if (!X.link) fail(409, 'Conecte ou contrate um contador primeiro'); return X.link; };
const needManage = X => { if (!X.pro && !can(X.ctx, 'accounting.manage')) fail(403, 'Você não tem permissão para esta ação'); };
const linkSql = X => (X.pro ? ' AND link_id=?' : '');
const linkArg = X => (X.pro ? [X.link.id] : []);
const LOG = (X, req, action, entity, id, changes) => audit.log({ companyId: X.cid, userId: X.uid, action, entity, entityId: id, changes: { ...(changes || {}), by_accountant: X.pro || undefined }, ip: ipOf(req) });

function overview(X) {
  const cid = X.cid, L = linkSql(X), a = linkArg(X), t = today();
  const n = (sql, ...args) => D.get(sql, ...args).n;
  return {
    guides_pending: n(`SELECT count(*) n FROM acc_files WHERE company_id=?${L} AND kind='guide' AND archived_at IS NULL AND paid_at IS NULL`, cid, ...a),
    guides_overdue: n(`SELECT count(*) n FROM acc_files WHERE company_id=?${L} AND kind='guide' AND archived_at IS NULL AND paid_at IS NULL AND due_date < ?`, cid, ...a, t),
    obligations_soon: n(`SELECT count(*) n FROM acc_obligations WHERE company_id=?${L} AND status='open' AND due_date BETWEEN ? AND ?`, cid, ...a, t, addDays(t, 7)),
    obligations_late: n(`SELECT count(*) n FROM acc_obligations WHERE company_id=?${L} AND status='open' AND due_date < ?`, cid, ...a, t),
    tickets_open: n(`SELECT count(*) n FROM acc_tickets WHERE company_id=?${L} AND status IN ('open','in_progress')`, cid, ...a),
    unread: n(`SELECT count(*) n FROM acc_messages WHERE company_id=?${L} AND kind='message' AND from_pro=? AND read_at IS NULL`, cid, ...a, X.pro ? 0 : 1),
  };
}
function summary(ctx) {
  const l = activeLink(ctx.company.id), pend = D.get("SELECT count(*) n FROM acc_proposals WHERE company_id=? AND status='sent'", ctx.company.id).n;
  if (!l) return { linked: false, proposals: pend };
  const o = overview({ cid: ctx.company.id, pro: false });
  const next = D.get("SELECT title, due_date FROM acc_obligations WHERE company_id=? AND status='open' AND due_date >= ? ORDER BY due_date LIMIT 1", ctx.company.id, today());
  return { linked: true, proposals: pend, ...o, next: next || null };
}

function register(on) {
  /* ----- empresa: vínculo ----- */
  on('GET', '/accounting', ctx => {
    need(ctx, 'accounting.view'); const cid = ctx.company.id, l = D.get("SELECT * FROM acc_links WHERE company_id=? AND status IN ('pending','active')", cid);
    const hires = D.all("SELECT h.*, p.name pro_name FROM acc_hires h LEFT JOIN acc_professionals p ON p.id=h.professional_id WHERE h.company_id=? AND h.status IN ('requested','assigned','proposal') ORDER BY h.created_at DESC", cid)
      .map(h => ({ ...h, status_label: HSTATUS[h.status], regime_label: REGIMES[h.regime],
        proposals: D.all("SELECT * FROM acc_proposals WHERE hire_id=? AND company_id=? AND status IN ('sent','declined') ORDER BY created_at DESC", h.id, cid),
        professional: h.professional_id ? proPub(D.get('SELECT * FROM acc_professionals WHERE id=?', h.professional_id)) : null }));
    return { link: l && { ...l, professional: proPub(D.get('SELECT * FROM acc_professionals WHERE id=?', l.professional_id)) }, hires, summary: summary(ctx),
      kinds: KINDS, spheres: SPHERES, regimes: REGIMES, tstatus: TSTATUS, disclaimer: DISCLAIMER, today: today(),
      can: { manage: can(ctx, 'accounting.manage'), finance: ctx.modules.active.has('finance') && can(ctx, 'finance.manage') } };
  });
  on('POST', '/accounting/connect', async (ctx, req) => {
    need(ctx, 'accounting.manage'); const cid = ctx.company.id, email = V.email((await readJson(req)).email);
    if (D.get("SELECT 1 FROM acc_links WHERE company_id=? AND status IN ('pending','active')", cid)) fail(409, 'Já existe um contador conectado ou um convite pendente');
    const p = D.get('SELECT p.* FROM acc_professionals p JOIN users u ON u.id=p.user_id WHERE lower(u.email)=? AND p.active=1', email);
    if (!p) fail(404, 'Este e-mail não é de um contador da rede BOUT. Peça ao seu contador para criar a conta no BOUT e falar com a equipe BOUT para validar o CRC.');
    const id = D.uuid(), t = D.now();
    D.run("INSERT INTO acc_links (id, company_id, professional_id, origin, status, created_by, created_at, updated_at) VALUES (?,?,?,'invite','pending',?,?,?)", id, cid, p.id, ctx.user.id, t, t);
    event(cid, id, ctx.user.id, false, `Convite enviado para ${p.name} (CRC/${p.crc_uf} ${p.crc_number})`);
    audit.log({ companyId: cid, userId: ctx.user.id, action: 'invite', entity: 'accounting_link', entityId: id, ip: ipOf(req) }); return { id };
  });
  on('POST', '/accounting/end', async (ctx, req) => {
    need(ctx, 'accounting.manage'); const cid = ctx.company.id, b = await readJson(req);
    const l = D.get("SELECT * FROM acc_links WHERE company_id=? AND status IN ('pending','active')", cid); if (!l) fail(404, 'Nenhum contador conectado');
    if (l.status === 'active' && b.confirm !== true) fail(400, 'Confirme o encerramento');
    D.run("UPDATE acc_links SET status='ended', ended_at=?, ended_by=?, updated_at=? WHERE id=?", D.now(), ctx.user.id, D.now(), l.id);
    event(cid, l.id, ctx.user.id, false, l.status === 'pending' ? 'Convite cancelado pela empresa' : 'Vínculo encerrado pela empresa. Arquivos e histórico continuam guardados.');
    audit.log({ companyId: cid, userId: ctx.user.id, action: 'end', entity: 'accounting_link', entityId: l.id, ip: ipOf(req) }); return { ok: true };
  });
  on('POST', '/accounting/hire', async (ctx, req) => {
    need(ctx, 'accounting.manage'); const cid = ctx.company.id, b = await readJson(req);
    if (activeLink(cid)) fail(409, 'Você já tem um contador conectado. Encerre o vínculo antes de contratar outro.');
    if (D.get("SELECT 1 FROM acc_hires WHERE company_id=? AND status IN ('requested','assigned','proposal')", cid)) fail(409, 'Já existe um pedido de contratação em andamento');
    const emp = Number(b.employees ?? 0); if (!Number.isInteger(emp) || emp < 0 || emp > 100000) fail(400, 'Número de funcionários inválido');
    const id = D.uuid(), t = D.now();
    D.run("INSERT INTO acc_hires (id, company_id, regime, employees, notes, status, created_by, created_at, updated_at) VALUES (?,?,?,?,?,'requested',?,?,?)", id, cid, V.oneOf(b.regime, Object.keys(REGIMES), 'Regime tributário'), emp, V.str(b.notes, { name: 'Observações', max: 1000 }), ctx.user.id, t, t);
    audit.log({ companyId: cid, userId: ctx.user.id, action: 'create', entity: 'accounting_hire', entityId: id, ip: ipOf(req) }); return { id };
  });
  on('POST', '/accounting/hire/:id/cancel', (ctx, req, P) => {
    need(ctx, 'accounting.manage'); const h = D.get("SELECT * FROM acc_hires WHERE id=? AND company_id=? AND status IN ('requested','assigned','proposal')", P.id, ctx.company.id); if (!h) fail(404, 'Pedido não encontrado');
    D.tx(() => { D.run("UPDATE acc_hires SET status='canceled', updated_at=? WHERE id=?", D.now(), h.id); D.run("UPDATE acc_proposals SET status='withdrawn' WHERE hire_id=? AND status='sent'", h.id); });
    audit.log({ companyId: ctx.company.id, userId: ctx.user.id, action: 'cancel', entity: 'accounting_hire', entityId: h.id, ip: ipOf(req) }); return { ok: true };
  });
  on('POST', '/accounting/proposals/:pid/decide', async (ctx, req, P) => {
    need(ctx, 'accounting.manage'); const cid = ctx.company.id, b = await readJson(req);
    const p = D.get("SELECT * FROM acc_proposals WHERE id=? AND company_id=? AND status='sent'", P.pid, cid); if (!p) fail(404, 'Proposta não encontrada ou já decidida');
    const h = D.get('SELECT * FROM acc_hires WHERE id=?', p.hire_id), dec = V.oneOf(b.decision, ['accept', 'decline'], 'Decisão');
    if (dec === 'accept') {
      if (b.confirm !== true) fail(400, 'Confirme a contratação');
      if (D.get("SELECT 1 FROM acc_links WHERE company_id=? AND status IN ('pending','active')", cid)) fail(409, 'Encerre o vínculo atual antes de contratar outro contador');
      const id = D.uuid(), t = D.now();
      D.tx(() => {
        D.run("UPDATE acc_proposals SET status='accepted', decided_by=?, decided_at=? WHERE id=?", ctx.user.id, t, p.id);
        D.run("UPDATE acc_hires SET status='hired', updated_at=? WHERE id=?", t, h.id);
        D.run("INSERT INTO acc_links (id, company_id, professional_id, origin, status, monthly_fee_cents, started_at, created_by, created_at, updated_at) VALUES (?,?,?,'network','active',?,?,?,?,?)", id, cid, p.professional_id, p.monthly_fee_cents, t, ctx.user.id, t, t);
        event(cid, id, ctx.user.id, false, `Contador contratado pela rede BOUT (${brl(p.monthly_fee_cents)} por mês). O honorário é combinado e pago direto ao contador; o BOUT não faz cobrança.`);
      });
    } else {
      D.tx(() => { D.run("UPDATE acc_proposals SET status='declined', decided_by=?, decided_at=? WHERE id=?", ctx.user.id, D.now(), p.id); D.run("UPDATE acc_hires SET status='assigned', updated_at=? WHERE id=?", D.now(), h.id); });
    }
    audit.log({ companyId: cid, userId: ctx.user.id, action: dec === 'accept' ? 'hire' : 'decline', entity: 'accounting_proposal', entityId: p.id, changes: { monthly_fee_cents: p.monthly_fee_cents }, ip: ipOf(req) }); return { ok: true };
  });

  /* ----- rotas do vínculo: empresa (/accounting/w) e contador (/accounting-pro/c/:cid) ----- */
  const R = (method, sub, fn, perm = 'accounting.view') => {
    on(method, '/accounting/w' + sub, (ctx, req, P) => fn(companyScope(ctx, perm), req, P));
    on(method, '/accounting-pro/c/:cid' + sub, (ctx, req, P) => fn(proScope(ctx, P.cid), req, P));
  };
  R('GET', '/overview', X => {
    needLink(X); const co = D.get('SELECT name FROM companies WHERE id=?', X.cid);
    return { company: co.name, link: { ...X.link, professional: proPub(D.get('SELECT * FROM acc_professionals WHERE id=?', X.link.professional_id)) }, ...overview(X), pro: X.pro,
      can: { manage: X.pro || can(X.ctx, 'accounting.manage'), finance: !X.pro && X.ctx.modules.active.has('finance') && can(X.ctx, 'finance.manage') },
      kinds: KINDS, spheres: SPHERES, tstatus: TSTATUS, disclaimer: DISCLAIMER, today: today() };
  });
  // Arquivos
  R('GET', '/files', (X, req) => {
    needLink(X); const kind = new URL(req.url, 'http://x').searchParams.get('kind');
    return { rows: D.all(`SELECT f.id, f.kind, f.category, f.name, f.mime, f.size, f.competence, f.due_date, f.amount_cents, f.paid_at, f.fin_entry_id, f.from_pro, f.created_at, u.name author FROM acc_files f LEFT JOIN users u ON u.id=f.created_by
      WHERE f.company_id=? AND f.archived_at IS NULL${X.pro ? ' AND f.link_id=?' : ''}${KINDS[kind] ? ' AND f.kind=?' : ''} ORDER BY COALESCE(f.competence,'') DESC, f.created_at DESC LIMIT 500`, X.cid, ...linkArg(X), ...(KINDS[kind] ? [kind] : []))
      .map(f => ({ ...f, kind_label: KINDS[f.kind], late: f.kind === 'guide' && !f.paid_at && f.due_date && f.due_date < today() })) };
  });
  R('POST', '/files', async (X, req) => {
    const l = needLink(X); needManage(X); const b = await readJson(req, 5.5e6);
    const kind = V.oneOf(b.kind, X.pro ? ['guide', 'report', 'fiscal_doc'] : ['company_doc', 'fiscal_doc'], 'Tipo');
    const name = V.str(b.name, { name: 'Nome do arquivo', max: 160, required: true }), mime = String(b.mime || '');
    if (!MIME.test(mime)) fail(400, 'Formato não aceito (PDF, imagem, Word, Excel, XML, CSV, texto ou ZIP)');
    const data = String(b.data || '').replace(/^data:[^,]*,/, ''); if (!/^[A-Za-z0-9+/=]+$/.test(data)) fail(400, 'Arquivo inválido');
    const size = Buffer.from(data, 'base64').length; if (!size) fail(400, 'Arquivo vazio'); if (size > 3145728) fail(413, 'O arquivo pode ter até 3 MB');
    const comp = b.competence ? String(b.competence) : null; if (comp && !/^\d{4}-(0[1-9]|1[0-2])$/.test(comp)) fail(400, 'Competência inválida (AAAA-MM)');
    let due = null, amount = null;
    if (kind === 'guide') {
      due = V.date(b.due_date, 'Vencimento'); if (!due) fail(400, 'Informe o vencimento da guia');
      amount = Number(b.amount_cents); if (!Number.isInteger(amount) || amount <= 0 || amount > 1e11) fail(400, 'Informe o valor da guia');
    }
    const id = D.uuid();
    D.run('INSERT INTO acc_files (id, company_id, link_id, kind, category, name, mime, size, data_enc, competence, due_date, amount_cents, from_pro, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      id, X.cid, l.id, kind, V.str(b.category, { name: 'Categoria', max: 60 }), name, mime, size, S.enc(data, 'accfile:' + id), comp, due, amount, X.pro ? 1 : 0, X.uid, D.now());
    event(X.cid, l.id, X.uid, X.pro, `${KINDS[kind]} enviado: ${name}${kind === 'guide' ? ` · ${brl(amount)} · vence ${due.split('-').reverse().join('/')}` : ''}`);
    if (X.pro) notify(X.cid, kind === 'guide' ? `Nova guia do contador: ${brl(amount)}` : `Novo ${KINDS[kind].toLowerCase()} do contador`, name, '#/contabil?aba=' + (kind === 'guide' ? 'guias' : 'arquivos'), 'file:' + id);
    LOG(X, req, 'upload', 'accounting_file', id, { kind }); return { id };
  });
  R('GET', '/files/:fid', (X, req, P) => {
    needLink(X); const f = D.get(`SELECT * FROM acc_files WHERE id=? AND company_id=? AND archived_at IS NULL${X.pro ? ' AND link_id=?' : ''}`, P.fid, X.cid, ...linkArg(X)); if (!f) fail(404, 'Arquivo não encontrado');
    const data = S.dec(f.data_enc, 'accfile:' + f.id); if (data === null) fail(503, 'Arquivo ilegível: a chave de segurança do servidor mudou');
    LOG(X, req, 'download', 'accounting_file', f.id); return { name: f.name, mime: f.mime, data };
  });
  R('PUT', '/files/:fid', async (X, req, P) => {
    const l = needLink(X); needManage(X); const b = await readJson(req);
    const f = D.get(`SELECT * FROM acc_files WHERE id=? AND company_id=? AND archived_at IS NULL${X.pro ? ' AND link_id=?' : ''}`, P.fid, X.cid, ...linkArg(X)); if (!f) fail(404, 'Arquivo não encontrado');
    if (b.archive) { if (!!f.from_pro !== X.pro) fail(403, 'Só quem enviou pode arquivar'); D.run('UPDATE acc_files SET archived_at=? WHERE id=?', D.now(), f.id); event(X.cid, l.id, X.uid, X.pro, `Arquivo retirado: ${f.name}`); LOG(X, req, 'archive', 'accounting_file', f.id); return { ok: true }; }
    if (b.paid !== undefined) {
      if (X.pro || f.kind !== 'guide') fail(400, 'Só a empresa marca guias como pagas');
      D.run('UPDATE acc_files SET paid_at=?, paid_by=? WHERE id=?', b.paid ? D.now() : null, b.paid ? X.uid : null, f.id);
      event(X.cid, l.id, X.uid, false, `Guia ${b.paid ? 'marcada como paga' : 'desmarcada como paga'}: ${f.name}`); LOG(X, req, 'paid', 'accounting_file', f.id, { paid: !!b.paid }); return { ok: true };
    }
    fail(400, 'Nada para alterar');
  });
  // Guia → conta a pagar no BOUT Finance (só com o módulo ativo e permissão)
  on('POST', '/accounting/w/files/:fid/finance', (ctx, req, P) => {
    const X = companyScope(ctx, 'accounting.manage'); needLink(X); need(ctx, 'finance.manage');
    const f = D.get("SELECT * FROM acc_files WHERE id=? AND company_id=? AND kind='guide' AND archived_at IS NULL", P.fid, X.cid); if (!f) fail(404, 'Guia não encontrada');
    if (f.fin_entry_id) fail(409, 'Esta guia já está em contas a pagar');
    const id = D.uuid(), t = D.now(), comp = f.competence ? f.competence + '-01' : f.due_date;
    D.tx(() => {
      D.run("INSERT INTO fin_entries (id, company_id, kind, description, amount_cents, due_date, competence_date, document, notes, created_by, created_at, updated_at) VALUES (?,?,'expense',?,?,?,?,?,?,?,?,?)",
        id, X.cid, ('Guia: ' + (f.category || f.name)).slice(0, 200), f.amount_cents, f.due_date, comp, null, 'Lançada pelo BOUT Accounting (guia enviada pelo contador).', X.uid, t, t);
      D.run('UPDATE acc_files SET fin_entry_id=? WHERE id=?', id, f.id);
    });
    LOG(X, req, 'to_finance', 'accounting_file', f.id, { entry: id }); return { entry_id: id };
  });
  // Calendário de obrigações (contador mantém; empresa acompanha)
  R('GET', '/obligations', X => {
    needLink(X); const t = today();
    return { rows: D.all(`SELECT * FROM acc_obligations WHERE company_id=?${linkSql(X)} AND status<>'canceled' ORDER BY status='open' DESC, due_date LIMIT 500`, X.cid, ...linkArg(X))
      .map(o => ({ ...o, sphere_label: SPHERES[o.sphere], late: o.status === 'open' && o.due_date < t, soon: o.status === 'open' && o.due_date >= t && o.due_date <= addDays(t, 7) })) };
  });
  R('POST', '/obligations', async (X, req) => {
    const l = needLink(X); if (!X.pro) fail(403, 'O calendário de obrigações é mantido pelo contador'); const b = await readJson(req);
    const due = V.date(b.due_date, 'Vencimento'); if (!due) fail(400, 'Informe o vencimento');
    const id = D.uuid(), t = D.now(), title = V.str(b.title, { name: 'Obrigação', min: 2, max: 160, required: true });
    D.run("INSERT INTO acc_obligations (id, company_id, link_id, title, sphere, due_date, monthly, status, notes, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,'open',?,?,?,?)",
      id, X.cid, l.id, title, V.oneOf(b.sphere, Object.keys(SPHERES), 'Esfera', 'federal'), due, V.bool(b.monthly) ? 1 : 0, V.str(b.notes, { name: 'Observação', max: 600 }), X.uid, t, t);
    event(X.cid, l.id, X.uid, true, `Obrigação no calendário: ${title} (${due.split('-').reverse().join('/')})`);
    LOG(X, req, 'create', 'accounting_obligation', id); return { id };
  });
  R('PUT', '/obligations/:oid', async (X, req, P) => {
    const l = needLink(X); if (!X.pro) fail(403, 'O calendário de obrigações é mantido pelo contador');
    const o = D.get('SELECT * FROM acc_obligations WHERE id=? AND company_id=? AND link_id=?', P.oid, X.cid, l.id); if (!o) fail(404, 'Obrigação não encontrada');
    const st = V.oneOf((await readJson(req)).status, ['open', 'done', 'canceled'], 'Status'), t = D.now();
    D.tx(() => {
      D.run('UPDATE acc_obligations SET status=?, done_at=?, updated_at=? WHERE id=?', st, st === 'done' ? t : null, t, o.id);
      // obrigação mensal: ao concluir, já agenda a do mês seguinte (uma vez só)
      if (st === 'done' && o.monthly && !D.get("SELECT 1 FROM acc_obligations WHERE company_id=? AND link_id=? AND title=? AND due_date=? AND status<>'canceled'", X.cid, l.id, o.title, nextMonth(o.due_date)))
        D.run("INSERT INTO acc_obligations (id, company_id, link_id, title, sphere, due_date, monthly, status, notes, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,1,'open',?,?,?,?)", D.uuid(), X.cid, l.id, o.title, o.sphere, nextMonth(o.due_date), o.notes, X.uid, t, t);
      event(X.cid, l.id, X.uid, true, `Obrigação "${o.title}": ${st === 'done' ? 'cumprida' : st === 'canceled' ? 'cancelada' : 'reaberta'}`);
    });
    LOG(X, req, 'status', 'accounting_obligation', o.id, { status: st }); return { ok: true };
  });
  // Solicitações ao contador
  R('GET', '/tickets', X => { needLink(X); return { rows: D.all(`SELECT t.*, u.name author, a.name answered_by_name FROM acc_tickets t LEFT JOIN users u ON u.id=t.created_by LEFT JOIN users a ON a.id=t.answered_by WHERE t.company_id=?${X.pro ? ' AND t.link_id=?' : ''} ORDER BY t.status IN ('open','in_progress') DESC, t.updated_at DESC LIMIT 300`, X.cid, ...linkArg(X)).map(t => ({ ...t, status_label: TSTATUS[t.status] })) }; });
  R('POST', '/tickets', async (X, req) => {
    const l = needLink(X); if (X.pro) fail(403, 'Só a empresa abre solicitações'); needManage(X); const b = await readJson(req);
    const id = D.uuid(), t = D.now(), title = V.str(b.title, { name: 'Assunto', min: 3, max: 160, required: true });
    D.tx(() => {
      const num = D.get('SELECT COALESCE(max(number),0)+1 n FROM acc_tickets WHERE company_id=?', X.cid).n;
      D.run("INSERT INTO acc_tickets (id, company_id, link_id, number, title, body, status, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,'open',?,?,?)", id, X.cid, l.id, num, title, V.str(b.body, { name: 'Descrição', max: 4000 }), X.uid, t, t);
      event(X.cid, l.id, X.uid, false, `Solicitação nº ${num} aberta: ${title}`);
    });
    LOG(X, req, 'create', 'accounting_ticket', id); return { id };
  });
  R('PUT', '/tickets/:tid', async (X, req, P) => {
    const l = needLink(X); needManage(X); const b = await readJson(req);
    const tk = D.get(`SELECT * FROM acc_tickets WHERE id=? AND company_id=?${X.pro ? ' AND link_id=?' : ''}`, P.tid, X.cid, ...linkArg(X)); if (!tk) fail(404, 'Solicitação não encontrada');
    const st = V.oneOf(b.status, X.pro ? ['in_progress', 'done'] : ['canceled', 'open'], 'Status'), ans = X.pro ? V.str(b.answer, { name: 'Resposta', max: 4000 }) : null;
    if (X.pro && st === 'done' && !ans && !tk.answer) fail(400, 'Escreva a resposta para concluir');
    D.run(`UPDATE acc_tickets SET status=?, updated_at=?${X.pro && ans ? ', answer=?, answered_by=?' : ''} WHERE id=?`, st, D.now(), ...(X.pro && ans ? [ans, X.uid] : []), tk.id);
    event(X.cid, l.id, X.uid, X.pro, `Solicitação nº ${tk.number}: ${TSTATUS[st]}`);
    if (X.pro && st === 'done') notify(X.cid, `Contador respondeu a solicitação nº ${tk.number}`, tk.title, '#/contabil?aba=solicitacoes', `tk:${tk.id}`);
    LOG(X, req, 'status', 'accounting_ticket', tk.id, { status: st }); return { ok: true };
  });
  // Comunicação privada e histórico
  R('GET', '/messages', X => {
    needLink(X);
    D.run(`UPDATE acc_messages SET read_at=? WHERE company_id=?${linkSql(X)} AND from_pro=? AND read_at IS NULL`, D.now(), X.cid, ...linkArg(X), X.pro ? 0 : 1);
    return { rows: D.all(`SELECT m.id, m.kind, m.from_pro, m.body_enc, m.created_at, u.name author FROM acc_messages m LEFT JOIN users u ON u.id=m.author_user_id WHERE m.company_id=?${X.pro ? ' AND m.link_id=?' : ''} ORDER BY m.created_at, m.rowid LIMIT 3000`, X.cid, ...linkArg(X))
      .map(m => ({ id: m.id, kind: m.kind, from_pro: !!m.from_pro, author: m.author, created_at: m.created_at, body: S.dec(m.body_enc, 'accmsg:' + X.cid) ?? '[conteúdo ilegível: a chave do servidor mudou]' })) };
  });
  R('POST', '/messages', async (X, req) => {
    const l = needLink(X); needManage(X); const body = V.str((await readJson(req)).body, { name: 'Mensagem', max: 8000, required: true }), t = D.now();
    D.run("INSERT INTO acc_messages (id, company_id, link_id, kind, from_pro, body_enc, author_user_id, created_at) VALUES (?,?,?,'message',?,?,?,?)", D.uuid(), X.cid, l.id, X.pro ? 1 : 0, S.enc(body, 'accmsg:' + X.cid), X.uid, t);
    if (X.pro) notify(X.cid, 'Mensagem do contador', 'Abra o BOUT Accounting para ler.', '#/contabil?aba=mensagens', `msg:${X.cid}:${t.slice(0, 13)}`);
    LOG(X, req, 'message', 'accounting_link', l.id); return { ok: true };
  });

  /* ----- contador e equipe BOUT ----- */
  on('GET', '/accounting-pro', ctx => {
    const p = proOfUser(ctx.user.id), admin = !!ctx.user.is_platform_admin;
    if (!p && !admin) fail(403, 'Área exclusiva dos contadores parceiros');
    const t = today();
    const clients = p ? D.all("SELECT l.*, c.name company FROM acc_links l JOIN companies c ON c.id=l.company_id WHERE l.professional_id=? AND l.status IN ('pending','active') AND c.archived_at IS NULL ORDER BY l.status='pending' DESC, c.name COLLATE NOCASE", p.id)
      .map(l => ({ id: l.id, company_id: l.company_id, company: l.company, status: l.status, origin: l.origin, started_at: l.started_at, monthly_fee_cents: l.monthly_fee_cents,
        ...(l.status === 'active' ? overview({ cid: l.company_id, pro: true, link: l }) : {}),
        obligations_week: l.status === 'active' ? D.get("SELECT count(*) n FROM acc_obligations WHERE link_id=? AND status='open' AND due_date <= ?", l.id, addDays(t, 7)).n : 0 })) : [];
    const hires = p ? D.all("SELECT h.*, c.name company FROM acc_hires h JOIN companies c ON c.id=h.company_id WHERE h.professional_id=? AND h.status IN ('assigned','proposal') ORDER BY h.created_at", p.id)
      .map(h => ({ ...h, regime_label: REGIMES[h.regime], status_label: HSTATUS[h.status], proposal: D.get("SELECT * FROM acc_proposals WHERE hire_id=? AND status='sent'", h.id) })) : [];
    const queue = admin ? D.all("SELECT h.id, h.regime, h.employees, h.notes, h.status, h.created_at, c.name company, p.name pro_name FROM acc_hires h JOIN companies c ON c.id=h.company_id LEFT JOIN acc_professionals p ON p.id=h.professional_id WHERE c.archived_at IS NULL ORDER BY h.status='requested' DESC, h.created_at DESC LIMIT 300")
      .map(h => ({ ...h, regime_label: REGIMES[h.regime], status_label: HSTATUS[h.status] })) : [];
    return { me: proPub(p), admin, clients, hires, queue, regimes: REGIMES, ufs: UFS, disclaimer: DISCLAIMER,
      professionals: admin ? D.all('SELECT p.*, u.email FROM acc_professionals p JOIN users u ON u.id=p.user_id ORDER BY p.active DESC, p.name COLLATE NOCASE').map(x => ({ ...proPub(x), active: !!x.active, email: x.email, crc_number: x.crc_number, crc_uf: x.crc_uf })) : [] };
  });
  on('POST', '/accounting-pro/links/:id/answer', async (ctx, req, P) => {
    const p = proOfUser(ctx.user.id); if (!p) fail(403, 'Área exclusiva dos contadores parceiros');
    const l = D.get("SELECT * FROM acc_links WHERE id=? AND professional_id=? AND status IN ('pending','active')", P.id, p.id); if (!l) fail(404, 'Convite não encontrado');
    const act = V.oneOf((await readJson(req)).action, ['accept', 'decline', 'end'], 'Ação'), t = D.now();
    if (act !== 'end' && l.status !== 'pending') fail(409, 'Convite já respondido');
    if (act === 'end' && l.status !== 'active') fail(409, 'Vínculo não está ativo');
    const st = act === 'accept' ? 'active' : act === 'decline' ? 'declined' : 'ended';
    D.run(`UPDATE acc_links SET status=?, updated_at=?${st === 'active' ? ', started_at=?' : ', ended_at=?, ended_by=?'} WHERE id=?`, st, t, ...(st === 'active' ? [t] : [t, ctx.user.id]), l.id);
    event(l.company_id, l.id, ctx.user.id, true, act === 'accept' ? `${p.name} aceitou o convite e agora é o contador da empresa` : act === 'decline' ? `${p.name} recusou o convite` : `${p.name} encerrou o vínculo`);
    notify(l.company_id, act === 'accept' ? 'Contador conectado' : act === 'decline' ? 'Contador recusou o convite' : 'Contador encerrou o vínculo', p.name, '#/contabil', `lnk:${l.id}:${act}`);
    audit.log({ companyId: l.company_id, userId: ctx.user.id, action: act, entity: 'accounting_link', entityId: l.id, changes: { by_accountant: true }, ip: ipOf(req) }); return { ok: true };
  });
  on('POST', '/accounting-pro/hires/:id/proposals', async (ctx, req, P) => {
    const p = proOfUser(ctx.user.id); if (!p) fail(403, 'Área exclusiva dos contadores parceiros');
    const h = D.get("SELECT * FROM acc_hires WHERE id=? AND professional_id=? AND status IN ('assigned','proposal')", P.id, p.id); if (!h) fail(404, 'Pedido não encontrado');
    const b = await readJson(req), fee = Number(b.monthly_fee_cents); if (!Number.isInteger(fee) || fee < 0 || fee > 1e10) fail(400, 'Honorário mensal inválido');
    const scope = V.str(b.scope, { name: 'Escopo do serviço', min: 10, max: 4000, required: true }), terms = V.str(b.terms, { name: 'Condições', max: 600 }), id = D.uuid();
    D.tx(() => {
      D.run("UPDATE acc_proposals SET status='withdrawn' WHERE hire_id=? AND status='sent'", h.id);
      D.run("INSERT INTO acc_proposals (id, company_id, hire_id, professional_id, scope, monthly_fee_cents, terms, status, created_at) VALUES (?,?,?,?,?,?,?,'sent',?)", id, h.company_id, h.id, p.id, scope, fee, terms, D.now());
      D.run("UPDATE acc_hires SET status='proposal', updated_at=? WHERE id=?", D.now(), h.id);
    });
    notify(h.company_id, 'Proposta de contador recebida', `${p.name}: ${brl(fee)} por mês. Revise no BOUT Accounting.`, '#/contabil', 'prop:' + id);
    audit.log({ companyId: h.company_id, userId: ctx.user.id, action: 'proposal', entity: 'accounting_hire', entityId: h.id, changes: { monthly_fee_cents: fee, by_accountant: true }, ip: ipOf(req) }); return { id };
  });
  const needAdmin = ctx => { if (!ctx.user.is_platform_admin) fail(403, 'Área exclusiva da equipe BOUT'); };
  const readPro = b => {
    const uf = V.oneOf(String(b.crc_uf || '').toUpperCase(), UFS, 'UF do CRC'), num = V.str(b.crc_number, { name: 'Número do CRC', max: 20, required: true });
    if (!/^[0-9A-Za-z./-]{3,20}$/.test(num) || (num.match(/\d/g) || []).length < 3) fail(400, 'Número do CRC inválido');
    return { name: V.str(b.name, { name: 'Nome', min: 2, max: 120, required: true }), uf, num: num.toUpperCase(), firm: V.str(b.firm, { name: 'Escritório', max: 120 }), bio: V.str(b.bio, { name: 'Apresentação', max: 1000 }) };
  };
  on('POST', '/admin/accounting/professionals', async (ctx, req) => {
    needAdmin(ctx); const b = await readJson(req), o = readPro(b), email = V.email(b.email);
    const u = D.get('SELECT id FROM users WHERE lower(email)=?', email); if (!u) fail(404, 'Nenhuma conta BOUT com este e-mail. O contador precisa criar a conta primeiro.');
    if (D.get('SELECT 1 FROM acc_professionals WHERE user_id=?', u.id)) fail(409, 'Esta conta já é de um contador cadastrado');
    if (D.get('SELECT 1 FROM acc_professionals WHERE crc_uf=? AND crc_number=?', o.uf, o.num)) fail(409, 'Este registro no CRC já está cadastrado');
    const id = D.uuid(), t = D.now();
    D.run('INSERT INTO acc_professionals (id, user_id, name, crc_number, crc_uf, firm, bio, active, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,1,?,?,?)', id, u.id, o.name, o.num, o.uf, o.firm, o.bio, ctx.user.id, t, t);
    audit.log({ userId: ctx.user.id, action: 'create', entity: 'accounting_professional', entityId: id, changes: { crc: `${o.uf} ${o.num}` }, ip: ipOf(req) }); return { id };
  });
  on('PUT', '/admin/accounting/professionals/:id', async (ctx, req, P) => {
    needAdmin(ctx); const p = D.get('SELECT * FROM acc_professionals WHERE id=?', P.id); if (!p) fail(404, 'Contador não encontrado');
    const b = await readJson(req);
    if (b.active !== undefined && Object.keys(b).length === 1) D.run('UPDATE acc_professionals SET active=?, updated_at=? WHERE id=?', b.active ? 1 : 0, D.now(), p.id);
    else { const o = readPro(b); if (D.get('SELECT 1 FROM acc_professionals WHERE crc_uf=? AND crc_number=? AND id<>?', o.uf, o.num, p.id)) fail(409, 'Este registro no CRC já está cadastrado');
      D.run('UPDATE acc_professionals SET name=?, crc_number=?, crc_uf=?, firm=?, bio=?, updated_at=? WHERE id=?', o.name, o.num, o.uf, o.firm, o.bio, D.now(), p.id); }
    audit.log({ userId: ctx.user.id, action: 'update', entity: 'accounting_professional', entityId: p.id, ip: ipOf(req) }); return { ok: true };
  });
  on('POST', '/admin/accounting/hires/:id/assign', async (ctx, req, P) => {
    needAdmin(ctx); const h = D.get("SELECT * FROM acc_hires WHERE id=? AND status IN ('requested','assigned','proposal')", P.id); if (!h) fail(404, 'Pedido não encontrado');
    const p = D.get('SELECT * FROM acc_professionals WHERE id=? AND active=1', String((await readJson(req)).professional_id || '')); if (!p) fail(400, 'Contador inválido');
    D.tx(() => { D.run("UPDATE acc_proposals SET status='withdrawn' WHERE hire_id=? AND status='sent'", h.id); D.run("UPDATE acc_hires SET professional_id=?, status='assigned', updated_at=? WHERE id=?", p.id, D.now(), h.id); });
    notify(h.company_id, 'Pedido de contador encaminhado', `${p.name} (CRC/${p.crc_uf} ${p.crc_number}) vai enviar uma proposta.`, '#/contabil', `asg:${h.id}:${p.id}`);
    audit.log({ companyId: h.company_id, userId: ctx.user.id, action: 'assign', entity: 'accounting_hire', entityId: h.id, changes: { professional: p.id, by_bout: true }, ip: ipOf(req) }); return { ok: true };
  });
}

module.exports = { register, summary, today, isPro: uid => !!proOfUser(uid) };
