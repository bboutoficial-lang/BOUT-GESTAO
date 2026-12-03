'use strict';
// Profissionais parceiros (jurídico e contábil). O consultor BOUT vincula um profissional a cada empresa
// (advogado com OAB ou contador com CRC, dos cadastros já existentes). Dentro do BOUT ficam só:
// - a agenda de reuniões, com o link que o profissional envia (Google Meet, Zoom, Teams…);
// - os relatórios que o profissional entrega (resumo e link do arquivo).
// O restante do trabalho é combinado e feito fora do site. A empresa vê tudo no botão do topo quando o
// serviço está ativo; sem o serviço ativo, nada aparece.
const D = require('./db');
const { fail, readJson, ipOf, V } = require('./http');
const { can, companyModules } = require('./access');
const audit = require('./audit');

const SVC = {
  legal: { label: 'Jurídico', pro: 'Advogado', module: 'legal', perm: 'legal.view', table: 'lgl_professionals', cred: p => `OAB/${p.oab_uf} ${p.oab_number}` },
  accounting: { label: 'Contábil', pro: 'Contador', module: 'accounting', perm: 'accounting.view', table: 'acc_professionals', cred: p => `CRC/${p.crc_uf} ${p.crc_number}` },
};
const KEYS = Object.keys(SVC);
const nowLocal = () => new Date(Date.now() - 3 * 36e5).toISOString().slice(0, 16);
const when = s => `${s.slice(8, 10)}/${s.slice(5, 7)} às ${s.slice(11, 16)}`;
const URL_RE = /^https:\/\/[^\s<>"'`]+$/i;
const END = "datetime(starts_at, '+' || duration_min || ' minutes')";

const proRow = (svc, id) => (id ? D.get(`SELECT * FROM ${SVC[svc].table} WHERE id=?`, id) : null);
const proPub = (svc, p) => p && { id: p.id, name: p.name, credential: SVC[svc].cred(p) };
const proIdsOf = uid => Object.fromEntries(KEYS.map(s => [s, (D.get(`SELECT id FROM ${SVC[s].table} WHERE user_id=? AND active=1`, uid) || {}).id]).filter(x => x[1]));
const linkOf = (cid, svc) => D.get('SELECT * FROM ptn_links WHERE company_id=? AND service=? AND ended_at IS NULL', cid, svc);
const svcOn = (cid, svc) => companyModules(cid).active.has(SVC[svc].module);
const owners = cid => D.all("SELECT m.user_id FROM memberships m JOIN roles x ON x.id=m.role_id WHERE m.company_id=? AND m.status='active' AND x.key IN ('owner','admin')", cid).map(x => x.user_id);
const notify = (cid, svc, title, body, key) => {
  for (const u of owners(cid)) D.run('INSERT OR IGNORE INTO notifications (id, company_id, user_id, kind, title, body, link, dedupe_key, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
    D.uuid(), cid, u, svc, title, body || null, '#/parceiros', `ptn:${key}:${u}`, D.now());
};
const LOG = (ctx, req, cid, action, entity, id, changes) => audit.log({ companyId: cid, userId: ctx.user.id, action, entity, entityId: id, changes, ip: ipOf(req) });
const readSvc = v => V.oneOf(v, KEYS, 'Serviço');
const readUrl = (v, name) => { const u = V.str(v, { name, max: 500 }); if (u && !URL_RE.test(u)) fail(400, `${name}: use um endereço que comece com https://`); return u || null; };

const meetOut = m => {
  const n = nowLocal(), end = new Date(Date.parse(m.starts_at + ':00Z') + m.duration_min * 6e4).toISOString().slice(0, 16);
  return { id: m.id, title: m.title, starts_at: m.starts_at, duration_min: m.duration_min, meeting_url: m.meeting_url, status: m.status,
    now: m.status === 'scheduled' && m.starts_at <= n && end >= n };
};
const repOut = r => ({ id: r.id, title: r.title, period: r.period, summary: r.summary, url: r.url, created_at: r.created_at });

// O que a empresa (ou o profissional) vê de um serviço
function view(cid, svc, full = true) {
  const l = linkOf(cid, svc), n = nowLocal();
  return {
    service: svc, label: SVC[svc].label, pro_label: SVC[svc].pro,
    professional: l ? proPub(svc, proRow(svc, l.professional_id)) : null,
    upcoming: D.all(`SELECT * FROM ptn_meetings WHERE company_id=? AND service=? AND status='scheduled' AND ${END} >= datetime(?) ORDER BY starts_at LIMIT ?`, cid, svc, n, full ? 50 : 3).map(meetOut),
    past: full ? D.all(`SELECT * FROM ptn_meetings WHERE company_id=? AND service=? AND (status<>'scheduled' OR ${END} < datetime(?)) ORDER BY starts_at DESC LIMIT 30`, cid, svc, n).map(meetOut) : [],
    reports: D.all('SELECT * FROM ptn_reports WHERE company_id=? AND service=? AND archived_at IS NULL ORDER BY created_at DESC, rowid DESC LIMIT ?', cid, svc, full ? 50 : 2).map(repOut),
  };
}
const servicesOf = ctx => KEYS.filter(s => ctx.modules.active.has(SVC[s].module) && can(ctx, SVC[s].perm));

// Card do Início e botão do topo
function summary(ctx) {
  return servicesOf(ctx).map(s => { const v = view(ctx.company.id, s, false); return { service: s, label: v.label, professional: v.professional, next: v.upcoming[0] || null, report: v.reports[0] || null }; });
}

// Profissional: só a empresa vinculada a ele, com o serviço ativo
function proScope(ctx, svc, cid) {
  const pid = proIdsOf(ctx.user.id)[svc]; if (!pid) fail(403, 'Área exclusiva dos profissionais parceiros');
  const l = linkOf(cid, svc);
  if (!l || l.professional_id !== pid || !D.get('SELECT 1 FROM companies WHERE id=? AND archived_at IS NULL', cid)) fail(404, 'Empresa não encontrada entre os seus clientes');
  if (!svcOn(cid, svc)) fail(409, 'O serviço está desligado para esta empresa');
  return { pid, cid, svc };
}
function readMeeting(b, partial) {
  const o = {};
  if (!partial || b.title !== undefined) o.title = V.str(b.title, { name: 'Assunto', min: 2, max: 160, required: true });
  if (!partial || b.starts_at !== undefined) {
    const s = String(b.starts_at || '');
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s) || isNaN(Date.parse(s + ':00Z'))) fail(400, 'Informe a data e a hora da reunião');
    if (s < nowLocal()) fail(400, 'A data da reunião já passou');
    o.starts_at = s;
  }
  if (!partial || b.duration_min !== undefined) {
    const d = b.duration_min === undefined || b.duration_min === '' ? 60 : Number(b.duration_min);
    if (!Number.isInteger(d) || d < 10 || d > 480) fail(400, 'Duração entre 10 minutos e 8 horas');
    o.duration_min = d;
  }
  if (!partial || b.meeting_url !== undefined) o.meeting_url = readUrl(b.meeting_url, 'Link da reunião');
  return o;
}

function register(on) {
  /* ----- empresa ----- */
  on('GET', '/partners', ctx => {
    const list = servicesOf(ctx); if (!list.length) fail(403, 'Jurídico e contábil não estão liberados para você');
    return { services: list.map(s => view(ctx.company.id, s)), now: nowLocal() };
  });

  /* ----- profissional ----- */
  on('GET', '/partners-pro', ctx => {
    const ids = proIdsOf(ctx.user.id), admin = !!ctx.user.is_platform_admin;
    if (!Object.keys(ids).length && !admin) fail(403, 'Área exclusiva dos profissionais parceiros');
    const clients = [];
    for (const [svc, pid] of Object.entries(ids)) {
      for (const l of D.all('SELECT l.company_id, c.name FROM ptn_links l JOIN companies c ON c.id=l.company_id WHERE l.service=? AND l.professional_id=? AND l.ended_at IS NULL AND c.archived_at IS NULL ORDER BY c.name COLLATE NOCASE', svc, pid))
        clients.push({ company_id: l.company_id, company: l.name, active: svcOn(l.company_id, svc), ...view(l.company_id, svc) });
    }
    const out = { me: Object.fromEntries(Object.entries(ids).map(([s, id]) => [s, proPub(s, proRow(s, id))])), clients, now: nowLocal(), admin };
    if (admin) {
      out.companies = D.all('SELECT id, name FROM companies WHERE archived_at IS NULL ORDER BY name COLLATE NOCASE LIMIT 2000');
      out.professionals = Object.fromEntries(KEYS.map(s => [s, D.all(`SELECT * FROM ${SVC[s].table} WHERE active=1 ORDER BY name COLLATE NOCASE`).map(p => proPub(s, p))]));
      out.links = D.all('SELECT l.id, l.company_id, l.service, l.professional_id, l.created_at, c.name company FROM ptn_links l JOIN companies c ON c.id=l.company_id WHERE l.ended_at IS NULL AND c.archived_at IS NULL ORDER BY c.name COLLATE NOCASE, l.service')
        .map(l => ({ ...l, label: SVC[l.service].label, active: svcOn(l.company_id, l.service), professional: proPub(l.service, proRow(l.service, l.professional_id)) }));
    }
    return out;
  });
  on('POST', '/partners-pro/:svc/:cid/meetings', async (ctx, req, P) => {
    const X = proScope(ctx, readSvc(P.svc), P.cid), o = readMeeting(await readJson(req)), id = D.uuid(), t = D.now();
    D.run("INSERT INTO ptn_meetings (id, company_id, service, professional_id, title, starts_at, duration_min, meeting_url, status, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,'scheduled',?,?,?)",
      id, X.cid, X.svc, X.pid, o.title, o.starts_at, o.duration_min, o.meeting_url, ctx.user.id, t, t);
    notify(X.cid, X.svc, `Reunião marcada · ${SVC[X.svc].label}`, `${o.title} · ${when(o.starts_at)}${o.meeting_url ? ' · o link já está no BOUT' : ''}`, 'm:' + id);
    LOG(ctx, req, X.cid, 'create', 'partner_meeting', id, { service: X.svc, link: !!o.meeting_url });
    return { id };
  });
  on('PUT', '/partners-pro/meetings/:id', async (ctx, req, P) => {
    const m = D.get('SELECT * FROM ptn_meetings WHERE id=?', P.id); if (!m) fail(404, 'Reunião não encontrada');
    const X = proScope(ctx, m.service, m.company_id); if (m.professional_id !== X.pid) fail(404, 'Reunião não encontrada');
    const b = await readJson(req);
    if (b.status !== undefined) {
      const st = V.oneOf(b.status, ['scheduled', 'done', 'canceled'], 'Situação');
      if (m.status === 'canceled' && st !== 'canceled') fail(409, 'Reunião cancelada. Marque uma nova.');
      D.run('UPDATE ptn_meetings SET status=?, updated_at=? WHERE id=?', st, D.now(), m.id);
      if (st === 'canceled' && m.status !== 'canceled') notify(m.company_id, m.service, `Reunião cancelada · ${SVC[m.service].label}`, `${m.title} · ${when(m.starts_at)}`, 'c:' + m.id);
      LOG(ctx, req, m.company_id, 'status', 'partner_meeting', m.id, { status: st }); return { ok: true };
    }
    if (m.status !== 'scheduled') fail(409, 'Só dá para alterar reunião agendada');
    const o = readMeeting(b, true); if (!Object.keys(o).length) fail(400, 'Nada para alterar');
    const n = { ...m, ...o };
    D.run('UPDATE ptn_meetings SET title=?, starts_at=?, duration_min=?, meeting_url=?, updated_at=? WHERE id=?', n.title, n.starts_at, n.duration_min, n.meeting_url, D.now(), m.id);
    if (n.starts_at !== m.starts_at) notify(m.company_id, m.service, `Reunião remarcada · ${SVC[m.service].label}`, `${n.title} · ${when(n.starts_at)}`, `r:${m.id}:${n.starts_at}`);
    else if (n.meeting_url && n.meeting_url !== m.meeting_url) notify(m.company_id, m.service, `Link da reunião enviado · ${SVC[m.service].label}`, `${n.title} · ${when(n.starts_at)}`, `l:${m.id}:${D.now().slice(0, 16)}`);
    LOG(ctx, req, m.company_id, 'update', 'partner_meeting', m.id, { fields: Object.keys(o) }); return { ok: true };
  });
  on('POST', '/partners-pro/:svc/:cid/reports', async (ctx, req, P) => {
    const X = proScope(ctx, readSvc(P.svc), P.cid), b = await readJson(req);
    const o = { title: V.str(b.title, { name: 'Título', min: 2, max: 160, required: true }), period: V.str(b.period, { name: 'Período', max: 40 }), summary: V.str(b.summary, { name: 'Resumo', max: 4000 }), url: readUrl(b.url, 'Link do relatório') };
    if (!o.summary && !o.url) fail(400, 'Escreva o resumo ou informe o link do relatório');
    const id = D.uuid();
    D.run('INSERT INTO ptn_reports (id, company_id, service, professional_id, title, period, summary, url, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)', id, X.cid, X.svc, X.pid, o.title, o.period, o.summary, o.url, ctx.user.id, D.now());
    notify(X.cid, X.svc, `Novo relatório · ${SVC[X.svc].label}`, o.title + (o.period ? ` (${o.period})` : ''), 'r:' + id);
    LOG(ctx, req, X.cid, 'create', 'partner_report', id, { service: X.svc });
    return { id };
  });
  on('POST', '/partners-pro/reports/:id/archive', (ctx, req, P) => {
    const r = D.get('SELECT * FROM ptn_reports WHERE id=? AND archived_at IS NULL', P.id); if (!r) fail(404, 'Relatório não encontrado');
    const X = proScope(ctx, r.service, r.company_id); if (r.professional_id !== X.pid) fail(404, 'Relatório não encontrado');
    D.run('UPDATE ptn_reports SET archived_at=? WHERE id=?', D.now(), r.id);
    LOG(ctx, req, r.company_id, 'archive', 'partner_report', r.id); return { ok: true };
  });

  /* ----- consultor BOUT: vincula o profissional a cada empresa ----- */
  const needAdmin = ctx => { if (!ctx.user.is_platform_admin) fail(403, 'Área exclusiva da equipe BOUT'); };
  on('POST', '/admin/partners/link', async (ctx, req) => {
    needAdmin(ctx); const b = await readJson(req), svc = readSvc(b.service);
    const co = D.get('SELECT id, name FROM companies WHERE id=? AND archived_at IS NULL', String(b.company_id || '')); if (!co) fail(404, 'Empresa não encontrada');
    const p = D.get(`SELECT * FROM ${SVC[svc].table} WHERE id=? AND active=1`, String(b.professional_id || '')); if (!p) fail(400, 'Profissional inválido');
    const cur = linkOf(co.id, svc); if (cur && cur.professional_id === p.id) fail(409, 'Este profissional já atende esta empresa');
    const id = D.uuid(), t = D.now();
    D.tx(() => {
      if (cur) D.run('UPDATE ptn_links SET ended_at=? WHERE id=?', t, cur.id);
      D.run('INSERT INTO ptn_links (id, company_id, service, professional_id, created_by, created_at) VALUES (?,?,?,?,?,?)', id, co.id, svc, p.id, ctx.user.id, t);
    });
    notify(co.id, svc, `${SVC[svc].pro} parceiro · ${SVC[svc].label}`, `${p.name} (${SVC[svc].cred(p)}) vai atender a sua empresa. Reuniões e relatórios aparecem no topo do BOUT.`, 'k:' + id);
    LOG(ctx, req, co.id, 'link', 'partner_link', id, { service: svc, professional: p.id, by_bout: true });
    return { id };
  });
  on('POST', '/admin/partners/unlink', async (ctx, req) => {
    needAdmin(ctx); const b = await readJson(req), svc = readSvc(b.service), cid = String(b.company_id || '');
    const cur = linkOf(cid, svc); if (!cur) fail(404, 'Nenhum profissional vinculado');
    D.run('UPDATE ptn_links SET ended_at=? WHERE id=?', D.now(), cur.id);
    LOG(ctx, req, cid, 'unlink', 'partner_link', cur.id, { service: svc, by_bout: true }); return { ok: true };
  });
}

module.exports = { register, summary, isPro: uid => Object.keys(proIdsOf(uid)).length > 0, SVC };
