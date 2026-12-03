'use strict';
// Agenda de cada profissional (consultores BOUT, contadores e advogados parceiros).
// - O profissional entra com a própria conta, define os dias e horários de atendimento, a duração da reunião e o link
//   fixo da sala (Meet, Zoom, Teams). Vê todas as reuniões marcadas com ele, de todas as empresas.
// - O cliente escolhe o profissional e marca um horário livre. Jurídico e contábil: escolher o profissional vincula
//   ele à empresa (ptn_links) e a reunião vai para ptn_meetings. Consultoria: a reunião vai para cns_meetings com o
//   consultor escolhido e conta nas consultorias incluídas no plano.
// - Horário livre = dentro do horário de atendimento, com a antecedência mínima, dentro do prazo e sem outra reunião
//   do mesmo profissional (em qualquer empresa ou serviço).
const D = require('./db');
const { fail, readJson, ipOf, V } = require('./http');
const { can } = require('./access');
const audit = require('./audit');

const KIND = {
  consulting: { label: 'Consultoria', pro: 'Consultor', module: 'consulting', view: 'consulting.view', manage: 'consulting.manage', table: 'cns_consultants', cred: p => p.headline || 'Consultor BOUT' },
  accounting: { label: 'Contábil', pro: 'Contador', module: 'accounting', view: 'accounting.view', manage: 'accounting.manage', table: 'acc_professionals', cred: p => `CRC/${p.crc_uf} ${p.crc_number}${p.firm ? ' · ' + p.firm : ''}` },
  legal: { label: 'Jurídico', pro: 'Advogado', module: 'legal', view: 'legal.view', manage: 'legal.manage', table: 'lgl_professionals', cred: p => `OAB/${p.oab_uf} ${p.oab_number}` },
};
const KEYS = Object.keys(KIND);
const WD = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
const TZ = 3 * 36e5;
const nowLocal = () => new Date(Date.now() - TZ).toISOString().slice(0, 16);
const todayLocal = () => nowLocal().slice(0, 10);
const ms = s => Date.parse(s + ':00Z');
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const hhmm = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const toMin = t => { if (!/^\d{2}:\d{2}$/.test(String(t || ''))) return null; const [h, m] = t.split(':').map(Number); return h <= 24 && m < 60 && h * 60 + m <= 1440 ? h * 60 + m : null; };
const when = s => `${s.slice(8, 10)}/${s.slice(5, 7)} às ${s.slice(11, 16)}`;
const URL_RE = /^https:\/\/[^\s<>"'`]+$/i;
const readKind = v => V.oneOf(v, KEYS, 'Serviço');
const LOG = (ctx, req, cid, action, entity, id, changes) => audit.log({ companyId: cid, userId: ctx.user.id, action, entity, entityId: id, changes, ip: ipOf(req) });

/* ---------- profissionais ---------- */
const proById = (kind, id) => (id ? D.get(`SELECT * FROM ${KIND[kind].table} WHERE id=? AND active=1`, String(id)) : null);
const proOfUser = (kind, uid) => D.get(`SELECT * FROM ${KIND[kind].table} WHERE user_id=? AND active=1`, uid);
const rolesOf = uid => KEYS.map(k => [k, proOfUser(k, uid)]).filter(x => x[1]);
const agendaOf = (kind, pid) => D.get('SELECT * FROM pro_agendas WHERE kind=? AND professional_id=?', kind, pid);
const hoursOf = aid => (aid ? D.all('SELECT weekday, start_min, end_min FROM pro_hours WHERE agenda_id=? ORDER BY weekday, start_min', aid) : []);
const proPub = (kind, p) => ({ id: p.id, name: p.name, credential: KIND[kind].cred(p), bio: p.bio || null });

// Reuniões marcadas da pessoa em qualquer serviço (para não marcar duas coisas no mesmo horário)
function busyOf(uid, from, to) {
  const out = [], f = from + 'T00:00', t = to + 'T23:59';
  const c = D.get('SELECT id FROM cns_consultants WHERE user_id=?', uid);
  if (c) for (const m of D.all("SELECT starts_at, duration_min FROM cns_meetings WHERE consultant_user_id=? AND status='scheduled' AND starts_at BETWEEN ? AND ?", uid, addDays(from, -1) + 'T00:00', t)) out.push([ms(m.starts_at), ms(m.starts_at) + (m.duration_min || 60) * 6e4]);
  for (const k of ['legal', 'accounting']) {
    const p = D.get(`SELECT id FROM ${KIND[k].table} WHERE user_id=?`, uid); if (!p) continue;
    for (const m of D.all("SELECT starts_at, duration_min FROM ptn_meetings WHERE service=? AND professional_id=? AND status='scheduled' AND starts_at BETWEEN ? AND ?", k, p.id, addDays(from, -1) + 'T00:00', t)) out.push([ms(m.starts_at), ms(m.starts_at) + m.duration_min * 6e4]);
  }
  return out.filter(b => b[1] > ms(f));
}

// Horários livres de um profissional, dia a dia
function slotsOf(kind, pro, from, days) {
  const ag = agendaOf(kind, pro.id), hours = ag ? hoursOf(ag.id) : [];
  if (!ag || !hours.length) return { configured: false, slot_min: ag ? ag.slot_min : 60, days: [] };
  const to = addDays(from, days - 1), busy = busyOf(pro.user_id, from, to);
  const earliest = ms(nowLocal()) + ag.notice_hours * 36e5, last = addDays(todayLocal(), ag.horizon_days);
  const out = [];
  for (let i = 0; i < days; i++) {
    const d = addDays(from, i); if (d > last) break;
    const wd = new Date(d + 'T12:00:00Z').getUTCDay(), list = [];
    for (const h of hours.filter(x => x.weekday === wd))
      for (let m = h.start_min; m + ag.slot_min <= h.end_min; m += ag.slot_min) {
        const s = `${d}T${hhmm(m)}`, a = ms(s), b = a + ag.slot_min * 6e4;
        if (a < earliest) continue;
        if (busy.some(([x, y]) => a < y && b > x)) continue;
        list.push(hhmm(m));
      }
    out.push({ date: d, weekday: WD[wd], slots: list });
  }
  return { configured: true, slot_min: ag.slot_min, meeting_url: !!ag.meeting_url, last_day: last, days: out };
}

/* ---------- empresa ---------- */
const kindOn = (ctx, kind) => ctx.modules.active.has(KIND[kind].module) && can(ctx, KIND[kind].view);
function needKind(ctx, kind, manage) {
  if (!kindOn(ctx, kind)) fail(403, `${KIND[kind].label} não está liberado para você`);
  if (manage && !can(ctx, KIND[kind].manage)) fail(403, 'Você não tem permissão para marcar reuniões');
}
const linkOf = (cid, kind) => D.get('SELECT * FROM ptn_links WHERE company_id=? AND service=? AND ended_at IS NULL', cid, kind);
function chosenOf(cid, kind) {
  if (kind === 'consulting') {
    const m = D.get("SELECT c.* FROM cns_meetings m JOIN cns_consultants c ON c.user_id=m.consultant_user_id WHERE m.company_id=? AND c.active=1 ORDER BY m.created_at DESC LIMIT 1", cid);
    return m ? m.id : null;
  }
  const l = linkOf(cid, kind); return l ? l.professional_id : null;
}
const owners = cid => D.all("SELECT m.user_id FROM memberships m JOIN roles x ON x.id=m.role_id WHERE m.company_id=? AND m.status='active' AND x.key IN ('owner','admin')", cid).map(x => x.user_id);
const note = (cid, uid, kind, title, body, link, key) => { if (cid && uid) D.run('INSERT OR IGNORE INTO notifications (id, company_id, user_id, kind, title, body, link, dedupe_key, created_at) VALUES (?,?,?,?,?,?,?,?,?)', D.uuid(), cid, uid, kind, title, body || null, link, key, D.now()); };
const homeCompany = uid => (D.get("SELECT company_id FROM memberships WHERE user_id=? AND status='active' ORDER BY created_at LIMIT 1", uid) || {}).company_id;

function register(on) {
  // Serviços com agenda liberados para a pessoa, profissional escolhido e próximas reuniões de consultoria
  on('GET', '/agendas', ctx => {
    const cid = ctx.company.id, kinds = KEYS.filter(k => kindOn(ctx, k));
    if (!kinds.length) fail(403, 'Nenhum serviço com agenda liberado para você');
    return { now: nowLocal(),
      kinds: kinds.map(k => { const p = proById(k, chosenOf(cid, k)); return { kind: k, label: KIND[k].label, pro_label: KIND[k].pro, can_book: can(ctx, KIND[k].manage), chosen: p ? proPub(k, p) : null }; }),
      consulting: kinds.includes('consulting') ? D.all(`SELECT m.id, m.topic AS title, m.starts_at, m.duration_min, m.meeting_url, m.status, c.name AS professional FROM cns_meetings m LEFT JOIN users c ON c.id=m.consultant_user_id
        WHERE m.company_id=? AND m.status='scheduled' AND m.starts_at >= ? ORDER BY m.starts_at LIMIT 20`, cid, addDays(todayLocal(), -1) + 'T00:00') : [] };
  });
  on('GET', '/agendas/:kind/professionals', (ctx, req, P) => {
    const kind = readKind(P.kind); needKind(ctx, kind);
    const chosen = chosenOf(ctx.company.id, kind);
    return { kind, label: KIND[kind].label, pro_label: KIND[kind].pro, chosen,
      rows: D.all(`SELECT * FROM ${KIND[kind].table} WHERE active=1 ORDER BY name COLLATE NOCASE`).map(p => {
        const ag = agendaOf(kind, p.id), open = !!ag && hoursOf(ag.id).length > 0;
        return { ...proPub(kind, p), open, slot_min: ag ? ag.slot_min : null };
      }).sort((a, b) => (b.id === chosen) - (a.id === chosen) || b.open - a.open) };
  });
  on('GET', '/agendas/:kind/:pid/slots', (ctx, req, P) => {
    const kind = readKind(P.kind); needKind(ctx, kind);
    const p = proById(kind, P.pid); if (!p) fail(404, 'Profissional não encontrado');
    const q = new URL(req.url, 'http://x').searchParams, from = V.date(q.get('from') || null, 'Data') || todayLocal();
    const start = from < todayLocal() ? todayLocal() : from;
    return { professional: proPub(kind, p), from: start, prev: start > todayLocal() ? addDays(start, -7) < todayLocal() ? todayLocal() : addDays(start, -7) : null, next: addDays(start, 7), ...slotsOf(kind, p, start, 7) };
  });
  on('POST', '/agendas/:kind/:pid/book', async (ctx, req, P) => {
    const kind = readKind(P.kind); needKind(ctx, kind, true);
    const p = proById(kind, P.pid); if (!p) fail(404, 'Profissional não encontrado');
    const b = await readJson(req), s = String(b.starts_at || ''), cid = ctx.company.id;
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s) || isNaN(ms(s))) fail(400, 'Escolha um horário');
    const topic = V.str(b.topic, { name: 'Assunto', min: 2, max: 160, required: true });
    const ag = agendaOf(kind, p.id);
    let id;
    D.tx(() => {
      const free = slotsOf(kind, p, s.slice(0, 10), 1);
      if (!free.days.length || !free.days[0].slots.includes(s.slice(11, 16))) fail(409, 'Este horário não está mais livre. Escolha outro.');
      const t = D.now(); id = D.uuid();
      if (kind === 'consulting') {
        const q = require('./consulting').quota(cid);
        if (q.n !== null && q.used >= q.n) fail(409, `Seu plano inclui ${q.label.toLowerCase()} e elas já foram usadas neste período. Fale com o consultor para combinar uma reunião extra.`);
        D.run(`INSERT INTO cns_meetings (id, company_id, mode, status, topic, starts_at, duration_min, meeting_url, consultant_user_id, requested_by, created_at, updated_at)
          VALUES (?,?,'online','scheduled',?,?,?,?,?,?,?,?)`, id, cid, topic, s, ag.slot_min, ag.meeting_url, p.user_id, ctx.user.id, t, t);
      } else {
        const cur = linkOf(cid, kind);
        if (!cur || cur.professional_id !== p.id) {
          if (cur) D.run('UPDATE ptn_links SET ended_at=? WHERE id=?', t, cur.id);
          D.run('INSERT INTO ptn_links (id, company_id, service, professional_id, created_by, created_at) VALUES (?,?,?,?,?,?)', D.uuid(), cid, kind, p.id, ctx.user.id, t);
        }
        D.run("INSERT INTO ptn_meetings (id, company_id, service, professional_id, title, starts_at, duration_min, meeting_url, status, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,'scheduled',?,?,?)",
          id, cid, kind, p.id, topic, s, ag.slot_min, ag.meeting_url, ctx.user.id, t, t);
      }
    });
    note(homeCompany(p.user_id), p.user_id, 'agenda', `Nova reunião · ${KIND[kind].label}`, `${ctx.company.name}: ${topic} · ${when(s)}`, '#/minha-agenda', 'agd:' + id);
    for (const u of owners(cid)) if (u !== ctx.user.id) note(cid, u, 'agenda', `Reunião marcada · ${KIND[kind].label}`, `${p.name} · ${topic} · ${when(s)}`, kind === 'consulting' ? '#/parceiros' : '#/parceiros', `agdc:${id}:${u}`);
    LOG(ctx, req, cid, 'book', kind === 'consulting' ? 'consulting_meeting' : 'partner_meeting', id, { service: kind, professional: p.id, starts_at: s });
    return { id, starts_at: s, duration_min: ag.slot_min, meeting_url: ag.meeting_url || null };
  });
  // A empresa cancela uma reunião de jurídico/contábil (consultoria usa /consulting/meetings/:id/cancel)
  on('POST', '/partners/meetings/:id/cancel', async (ctx, req, P) => {
    const m = D.get("SELECT * FROM ptn_meetings WHERE id=? AND company_id=?", P.id, ctx.company.id); if (!m) fail(404, 'Reunião não encontrada');
    needKind(ctx, m.service, true);
    if (m.status !== 'scheduled') fail(409, 'Esta reunião não pode ser cancelada');
    const reason = V.str((await readJson(req)).reason, { name: 'Motivo', max: 300 });
    D.run("UPDATE ptn_meetings SET status='canceled', updated_at=? WHERE id=?", D.now(), m.id);
    const p = D.get(`SELECT user_id FROM ${KIND[m.service].table} WHERE id=?`, m.professional_id);
    if (p) note(homeCompany(p.user_id), p.user_id, 'agenda', `Reunião cancelada pelo cliente · ${KIND[m.service].label}`, `${ctx.company.name}: ${m.title} · ${when(m.starts_at)}${reason ? ' · ' + reason : ''}`, '#/minha-agenda', 'agdx:' + m.id);
    LOG(ctx, req, ctx.company.id, 'cancel', 'partner_meeting', m.id, { reason }); return { ok: true };
  });

  /* ----- profissional: minha agenda ----- */
  const myRoles = ctx => { const r = rolesOf(ctx.user.id); if (!r.length) fail(403, 'Área exclusiva de consultores, contadores e advogados parceiros'); return r; };
  on('GET', '/my-agenda', ctx => {
    const roles = myRoles(ctx), from = addDays(todayLocal(), -1) + 'T00:00', up = [];
    for (const [k, p] of roles) {
      if (k === 'consulting') for (const m of D.all("SELECT m.id, m.topic, m.starts_at, m.duration_min, m.meeting_url, m.status, co.name company FROM cns_meetings m JOIN companies co ON co.id=m.company_id WHERE m.consultant_user_id=? AND m.status='scheduled' AND m.starts_at >= ? ORDER BY m.starts_at LIMIT 200", ctx.user.id, from))
        up.push({ kind: k, label: KIND[k].label, id: m.id, title: m.topic, starts_at: m.starts_at, duration_min: m.duration_min || 60, meeting_url: m.meeting_url, company: m.company });
      else for (const m of D.all("SELECT m.id, m.title, m.starts_at, m.duration_min, m.meeting_url, co.name company FROM ptn_meetings m JOIN companies co ON co.id=m.company_id WHERE m.service=? AND m.professional_id=? AND m.status='scheduled' AND m.starts_at >= ? ORDER BY m.starts_at LIMIT 200", k, p.id, from))
        up.push({ kind: k, label: KIND[k].label, ...m });
    }
    up.sort((a, b) => a.starts_at.localeCompare(b.starts_at));
    return { now: nowLocal(), weekdays: WD, upcoming: up,
      roles: roles.map(([k, p]) => { const ag = agendaOf(k, p.id);
        return { kind: k, label: KIND[k].label, pro_label: KIND[k].pro, professional: proPub(k, p),
          agenda: ag ? { meeting_url: ag.meeting_url, slot_min: ag.slot_min, notice_hours: ag.notice_hours, horizon_days: ag.horizon_days } : null,
          hours: hoursOf(ag && ag.id).map(h => ({ weekday: h.weekday, start: hhmm(h.start_min), end: hhmm(h.end_min) })) }; }) };
  });
  on('PUT', '/my-agenda/:kind', async (ctx, req, P) => {
    const kind = readKind(P.kind), p = proOfUser(kind, ctx.user.id); if (!p) fail(403, 'Você não é ' + KIND[kind].pro.toLowerCase() + ' cadastrado na BOUT');
    const b = await readJson(req);
    const url = V.str(b.meeting_url, { name: 'Link da reunião', max: 500 }); if (url && !URL_RE.test(url)) fail(400, 'Link da reunião: use um endereço que comece com https://');
    const num = (v, name, min, max, def) => { if (v === undefined || v === null || v === '') return def; const n = Number(v); if (!Number.isInteger(n) || n < min || n > max) fail(400, `${name}: entre ${min} e ${max}`); return n; };
    const slot = num(b.slot_min, 'Duração da reunião (min)', 15, 240, 60), notice = num(b.notice_hours, 'Antecedência mínima (horas)', 0, 168, 12), horizon = num(b.horizon_days, 'Marcar até (dias)', 1, 90, 30);
    if (!Array.isArray(b.hours) || b.hours.length > 42) fail(400, 'Horários inválidos');
    const hours = b.hours.map(h => { const wd = Number(h.weekday), s = toMin(h.start), e = toMin(h.end);
      if (!Number.isInteger(wd) || wd < 0 || wd > 6 || s === null || e === null) fail(400, 'Horário inválido');
      if (e <= s) fail(400, `${WD[wd]}: o fim precisa ser depois do início`);
      if (e - s < slot) fail(400, `${WD[wd]} ${hhmm(s)}–${hhmm(e)}: cabe menos que uma reunião de ${slot} min`);
      return { wd, s, e }; }).sort((x, y) => x.wd - y.wd || x.s - y.s);
    for (let i = 1; i < hours.length; i++) if (hours[i].wd === hours[i - 1].wd && hours[i].s < hours[i - 1].e) fail(400, `${WD[hours[i].wd]}: horários sobrepostos`);
    const t = D.now();
    D.tx(() => {
      let ag = agendaOf(kind, p.id);
      if (!ag) { D.run('INSERT INTO pro_agendas (id, kind, professional_id, meeting_url, slot_min, notice_hours, horizon_days, updated_at) VALUES (?,?,?,?,?,?,?,?)', D.uuid(), kind, p.id, url, slot, notice, horizon, t); ag = agendaOf(kind, p.id); }
      else D.run('UPDATE pro_agendas SET meeting_url=?, slot_min=?, notice_hours=?, horizon_days=?, updated_at=? WHERE id=?', url, slot, notice, horizon, t, ag.id);
      D.run('DELETE FROM pro_hours WHERE agenda_id=?', ag.id);
      for (const h of hours) D.run('INSERT INTO pro_hours (id, agenda_id, weekday, start_min, end_min) VALUES (?,?,?,?,?)', D.uuid(), ag.id, h.wd, h.s, h.e);
    });
    audit.log({ companyId: null, userId: ctx.user.id, action: 'update', entity: 'pro_agenda', entityId: p.id, changes: { kind, slot_min: slot, windows: hours.length }, ip: ipOf(req) });
    return { ok: true };
  });
  on('POST', '/my-agenda/meetings/:kind/:id/status', async (ctx, req, P) => {
    const kind = readKind(P.kind), p = proOfUser(kind, ctx.user.id); if (!p) fail(403, 'Área exclusiva dos profissionais');
    const b = await readJson(req), st = V.oneOf(b.status, ['done', 'canceled'], 'Situação'), reason = V.str(b.reason, { name: 'Motivo', max: 300 });
    let m;
    if (kind === 'consulting') {
      m = D.get('SELECT * FROM cns_meetings WHERE id=? AND consultant_user_id=?', P.id, ctx.user.id); if (!m) fail(404, 'Reunião não encontrada');
      if (m.status !== 'scheduled') fail(409, 'Esta reunião já foi encerrada');
      if (st === 'canceled') D.run("UPDATE cns_meetings SET status='canceled', cancel_reason=?, canceled_by=?, canceled_at=?, updated_at=? WHERE id=?", reason, ctx.user.id, D.now(), D.now(), m.id);
      else D.run("UPDATE cns_meetings SET status='done', updated_at=? WHERE id=?", D.now(), m.id);
    } else {
      m = D.get('SELECT * FROM ptn_meetings WHERE id=? AND service=? AND professional_id=?', P.id, kind, p.id); if (!m) fail(404, 'Reunião não encontrada');
      if (m.status !== 'scheduled') fail(409, 'Esta reunião já foi encerrada');
      D.run('UPDATE ptn_meetings SET status=?, updated_at=? WHERE id=?', st, D.now(), m.id);
    }
    if (st === 'canceled') for (const u of owners(m.company_id)) note(m.company_id, u, 'agenda', `Reunião cancelada · ${KIND[kind].label}`, `${p.name} · ${m.topic || m.title} · ${when(m.starts_at)}${reason ? ' · ' + reason : ''}`, '#/parceiros', `agdp:${m.id}:${u}`);
    LOG(ctx, req, m.company_id, st === 'canceled' ? 'cancel' : 'done', kind === 'consulting' ? 'consulting_meeting' : 'partner_meeting', m.id, { by_professional: true, reason });
    return { ok: true };
  });

  /* ----- equipe BOUT: cadastro de consultores ----- */
  const needAdmin = ctx => { if (!ctx.user.is_platform_admin) fail(403, 'Área exclusiva da equipe BOUT'); };
  const readCons = b => ({ name: V.str(b.name, { name: 'Nome', min: 2, max: 120, required: true }), headline: V.str(b.headline, { name: 'Especialidade', max: 120 }), bio: V.str(b.bio, { name: 'Sobre', max: 1000 }) });
  on('GET', '/admin/consultants', ctx => { needAdmin(ctx);
    return { rows: D.all('SELECT c.*, u.email FROM cns_consultants c JOIN users u ON u.id=c.user_id ORDER BY c.active DESC, c.name COLLATE NOCASE').map(c => { const ag = agendaOf('consulting', c.id); return { ...c, open: !!ag && hoursOf(ag.id).length > 0 }; }) }; });
  on('POST', '/admin/consultants', async (ctx, req) => {
    needAdmin(ctx); const b = await readJson(req), o = readCons(b), email = V.email(b.email);
    const u = D.get('SELECT id FROM users WHERE lower(email)=?', email); if (!u) fail(404, 'Nenhuma conta BOUT com este e-mail. O consultor precisa criar a conta primeiro.');
    if (D.get('SELECT 1 FROM cns_consultants WHERE user_id=?', u.id)) fail(409, 'Esta conta já é de um consultor cadastrado');
    const id = D.uuid(), t = D.now();
    D.run('INSERT INTO cns_consultants (id, user_id, name, headline, bio, active, created_by, created_at, updated_at) VALUES (?,?,?,?,?,1,?,?,?)', id, u.id, o.name, o.headline, o.bio, ctx.user.id, t, t);
    audit.log({ companyId: null, userId: ctx.user.id, action: 'create', entity: 'consultant', entityId: id, changes: { name: o.name }, ip: ipOf(req) }); return { id };
  });
  on('PUT', '/admin/consultants/:id', async (ctx, req, P) => {
    needAdmin(ctx); const c = D.get('SELECT * FROM cns_consultants WHERE id=?', P.id); if (!c) fail(404, 'Consultor não encontrado');
    const b = await readJson(req), o = readCons(b), active = b.active === undefined ? c.active : (V.bool(b.active) ? 1 : 0);
    D.run('UPDATE cns_consultants SET name=?, headline=?, bio=?, active=?, updated_at=? WHERE id=?', o.name, o.headline, o.bio, active, D.now(), c.id);
    audit.log({ companyId: null, userId: ctx.user.id, action: 'update', entity: 'consultant', entityId: c.id, changes: audit.diff({ name: c.name, active: c.active }, { name: o.name, active }), ip: ipOf(req) }); return { ok: true };
  });
}

const isPro = uid => rolesOf(uid).length > 0;
module.exports = { register, isPro, slotsOf, KIND };
