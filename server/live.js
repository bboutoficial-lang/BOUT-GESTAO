'use strict';
// BOUT Live: lives da BOUT para assinantes. A equipe BOUT agenda (com plano mínimo), cola o link da transmissão do
// YouTube/Vimeo e clica em "Iniciar ao vivo" quando começar de verdade: só então aparece o indicador vermelho.
// Nada é simulado: sem início manual não existe "ao vivo", e uma live esquecida aberta expira sozinha
// (horário de início + duração + 2 h). Avisos no sino para quem tem acesso (agendada e quando entra ao vivo),
// gravações depois do fim e histórico de quem assistiu.
const D = require('./db');
const { fail, readJson, ipOf, V } = require('./http');
const { can, need, companyModules } = require('./access');
const audit = require('./audit');
const { embedUrl } = require('./embed');

const PLANS = { start: 'BOUT START', essential: 'BOUT ESSENTIAL', growth: 'BOUT GROWTH', enterprise: 'BOUT ENTERPRISE' };
const RANK = { start: 1, essential: 2, growth: 3, enterprise: 4 };
const STATUS = { scheduled: 'Agendada', live: 'Ao vivo', ended: 'Encerrada', canceled: 'Cancelada' };
const TZ = -3 * 36e5;
const nowLocal = () => new Date(Date.now() + TZ).toISOString().slice(0, 16);
const addMin = (dt, m) => new Date(Date.parse(dt + ':00Z') + m * 6e4).toISOString().slice(0, 16);
const planRank = cid => { const s = D.get('SELECT plan_id, status FROM subscriptions WHERE company_id=?', cid); return s && s.status !== 'canceled' ? RANK[s.plan_id] || 0 : 0; };

// Encerra lives esquecidas abertas (não mantém "ao vivo" falso)
function expire() {
  const loc = iso => new Date(Date.parse(iso) + TZ).toISOString().slice(0, 16);
  for (const e of D.all("SELECT id, starts_at, duration_min, started_at FROM lv_events WHERE status='live'")) {
    const from = e.started_at && loc(e.started_at) > e.starts_at ? loc(e.started_at) : e.starts_at;
    if (nowLocal() > addMin(from, e.duration_min + 120)) D.run("UPDATE lv_events SET status='ended', ended_at=?, updated_at=? WHERE id=? AND status='live'", D.now(), D.now(), e.id);
  }
}
const liveNow = cid => { expire(); const r = planRank(cid); return D.all("SELECT min_plan FROM lv_events WHERE status='live'").some(e => r >= RANK[e.min_plan]); };
const out = (e, rank) => {
  const locked = rank < RANK[e.min_plan];
  return { id: e.id, title: e.title, description: e.description, host: e.host, starts_at: e.starts_at, duration_min: e.duration_min, min_plan: e.min_plan, min_plan_label: PLANS[e.min_plan], status: e.status, status_label: STATUS[e.status],
    started_at: e.started_at, ended_at: e.ended_at, locked, has_recording: !!e.recording_embed,
    ...(locked ? {} : { embed_url: e.status === 'live' ? e.embed_url : null, recording_embed: e.status === 'ended' ? e.recording_embed : null }) };
};
// Avisa no sino (e por e-mail) todos com plano ativo e o módulo ligado (pessoas com live.view). Agendada, 1 hora e
// 30 minutos antes e "ao vivo agora" vão também para quem tem plano abaixo do mínimo (com o plano que libera).
const UPSELL = new Set(['sched', 'h1', 'm30', 'live']);
function notifyEligible(e, title, body, key) {
  return require('./announce').announce({ module: 'live', perm: 'live.view', kind: 'live', min_plan: e.min_plan, title, body, link: '#/live?id=' + e.id, key: `lv:${key}:${e.id}`, upsell: UPSELL.has(key) });
}
// Lembretes antes da live (o servidor confere a cada minuto): "Falta 1 hora" e "Faltam 30 minutos". Só sai o
// aviso que ainda é verdade (live criada 40 min antes não recebe "1 hora"); cada um uma vez só.
function remind() {
  expire(); const n = nowLocal(); let sent = 0;
  for (const e of D.all("SELECT * FROM lv_events WHERE status='scheduled' AND starts_at > ? AND starts_at <= ?", n, addMin(n, 60))) {
    const at = `às ${e.starts_at.slice(11, 16)} (horário de Brasília)${e.host ? ' · com ' + e.host : ''}`;
    if (n <= addMin(e.starts_at, -50) && n < addMin(e.starts_at, -30)) sent += notifyEligible(e, `Falta 1 hora: ${e.title}`, `A live começa ${at}.`, 'h1');
    else if (n >= addMin(e.starts_at, -30) && n <= addMin(e.starts_at, -20)) sent += notifyEligible(e, `Faltam 30 minutos: ${e.title}`, `A live começa ${at}.`, 'm30');
  }
  return sent;
}

function summary(ctx) {
  expire(); const r = planRank(ctx.company.id), n = nowLocal();
  const live = D.all("SELECT * FROM lv_events WHERE status='live' ORDER BY started_at DESC").map(e => out(e, r)).filter(e => !e.locked);
  const next = D.all("SELECT * FROM lv_events WHERE status='scheduled' AND starts_at >= ? ORDER BY starts_at LIMIT 10", addMin(n, -60)).map(e => out(e, r)).filter(e => !e.locked)[0] || null;
  return { live: live[0] || null, next };
}

function register(on) {
  on('GET', '/live', ctx => {
    need(ctx, 'live.view'); expire(); const r = planRank(ctx.company.id), n = nowLocal();
    const all = D.all("SELECT * FROM lv_events WHERE status<>'canceled' ORDER BY starts_at DESC LIMIT 300").map(e => out(e, r));
    const seen = new Set(D.all('SELECT event_id FROM lv_views WHERE company_id=? AND user_id=?', ctx.company.id, ctx.user.id).map(x => x.event_id));
    const reg = new Set(D.all('SELECT event_id FROM lv_registrations WHERE company_id=? AND user_id=?', ctx.company.id, ctx.user.id).map(x => x.event_id));
    return { live: all.filter(e => e.status === 'live').map(e => ({ ...e, registered: reg.has(e.id) })), upcoming: all.filter(e => e.status === 'scheduled' && e.starts_at >= addMin(n, -180)).reverse().map(e => ({ ...e, registered: reg.has(e.id) })),
      recordings: all.filter(e => e.status === 'ended').map(e => ({ ...e, seen: seen.has(e.id) })), plans: PLANS, now: n };
  });
  on('GET', '/live/:id', (ctx, req, P) => {
    need(ctx, 'live.view'); expire(); const e = D.get("SELECT * FROM lv_events WHERE id=? AND status<>'canceled'", P.id); if (!e) fail(404, 'Live não encontrada');
    return out(e, planRank(ctx.company.id));
  });
  on('POST', '/live/:id/watch', (ctx, req, P) => {
    need(ctx, 'live.view'); expire(); const e = D.get('SELECT * FROM lv_events WHERE id=?', P.id); if (!e) fail(404, 'Live não encontrada');
    if (planRank(ctx.company.id) < RANK[e.min_plan]) fail(403, `Disponível a partir do plano ${PLANS[e.min_plan]}`);
    const kind = e.status === 'live' ? 'live' : e.status === 'ended' && e.recording_embed ? 'recording' : null; if (!kind) fail(409, 'Esta live não está no ar nem tem gravação');
    const t = D.now();
    D.run('INSERT INTO lv_views (company_id, user_id, event_id, kind, first_at, last_at) VALUES (?,?,?,?,?,?) ON CONFLICT(company_id, user_id, event_id, kind) DO UPDATE SET last_at=excluded.last_at', ctx.company.id, ctx.user.id, e.id, kind, t, t);
    return { ok: true };
  });
  // Inscrição na live: a live entra na Agenda de quem se inscreveu (Universo BOUT). Repetir não duplica.
  on('POST', '/live/:id/register', async (ctx, req, P) => {
    need(ctx, 'live.view'); expire(); const b = await readJson(req), on_ = V.bool(b.on !== false);
    const e = D.get("SELECT * FROM lv_events WHERE id=? AND status IN ('scheduled','live')", P.id); if (!e) fail(404, 'Live não encontrada ou já encerrada');
    if (planRank(ctx.company.id) < RANK[e.min_plan]) fail(403, `Disponível a partir do plano ${PLANS[e.min_plan]}`);
    const r = on_ ? D.run('INSERT OR IGNORE INTO lv_registrations (company_id, user_id, event_id, created_at) VALUES (?,?,?,?)', ctx.company.id, ctx.user.id, e.id, D.now())
      : D.run('DELETE FROM lv_registrations WHERE company_id=? AND user_id=? AND event_id=?', ctx.company.id, ctx.user.id, e.id);
    if (r.changes) audit.log({ companyId: ctx.company.id, userId: ctx.user.id, action: on_ ? 'register' : 'unregister', entity: 'lv_event', entityId: e.id, changes: null, ip: ipOf(req) });
    return { registered: !!on_ };
  });
  on('GET', '/live-history', ctx => {
    need(ctx, 'live.view');
    return { rows: D.all('SELECT v.kind, v.first_at, v.last_at, e.id, e.title, e.starts_at FROM lv_views v JOIN lv_events e ON e.id=v.event_id WHERE v.company_id=? AND v.user_id=? ORDER BY v.last_at DESC LIMIT 200', ctx.company.id, ctx.user.id) };
  });

  /* ----- equipe BOUT ----- */
  const needAdmin = ctx => { if (!ctx.user.is_platform_admin) fail(403, 'Área exclusiva da equipe BOUT'); };
  const LOG = (ctx, req, action, id, ch) => audit.log({ userId: ctx.user.id, action, entity: 'live_event', entityId: id, changes: ch, ip: ipOf(req) });
  on('GET', '/admin/live', ctx => {
    needAdmin(ctx); expire();
    return { plans: PLANS, now: nowLocal(), rows: D.all('SELECT e.*, (SELECT count(*) FROM lv_views v WHERE v.event_id=e.id) views FROM lv_events e ORDER BY e.starts_at DESC LIMIT 300').map(e => ({ ...e, status_label: STATUS[e.status] })) };
  });
  const readEvent = b => {
    const st = String(b.starts_at || ''); if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(st) || isNaN(Date.parse(st + ':00Z'))) fail(400, 'Informe a data e a hora');
    const dur = Number(b.duration_min ?? 60); if (!Number.isInteger(dur) || dur < 10 || dur > 480) fail(400, 'Duração entre 10 e 480 minutos');
    const stream = V.str(b.stream_url, { name: 'Link da transmissão', max: 300 }), emb = stream ? embedUrl(stream) : null; if (stream && !emb) fail(400, 'Use o link da live no YouTube ou no Vimeo (https://)');
    return { title: V.str(b.title, { name: 'Título', min: 3, max: 160, required: true }), description: V.str(b.description, { name: 'Descrição', max: 2000 }), host: V.str(b.host, { name: 'Apresentador', max: 120 }),
      starts_at: st, dur, min_plan: V.oneOf(b.min_plan, Object.keys(PLANS), 'Plano mínimo', 'growth'), stream, embed: emb ? emb.url : null };
  };
  on('POST', '/admin/live', async (ctx, req) => {
    needAdmin(ctx); const o = readEvent(await readJson(req)), id = D.uuid(), t = D.now();
    if (o.starts_at < nowLocal()) fail(400, 'O horário já passou');
    D.run("INSERT INTO lv_events (id, title, description, host, starts_at, duration_min, min_plan, status, stream_url, embed_url, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,'scheduled',?,?,?,?,?)",
      id, o.title, o.description, o.host, o.starts_at, o.dur, o.min_plan, o.stream, o.embed, ctx.user.id, t, t);
    const e = D.get('SELECT * FROM lv_events WHERE id=?', id), br = `${o.starts_at.slice(8, 10)}/${o.starts_at.slice(5, 7)} às ${o.starts_at.slice(11, 16)}`;
    notifyEligible(e, `Live agendada: ${o.title}`, `${br}${o.host ? ' · com ' + o.host : ''}`, 'sched');
    LOG(ctx, req, 'create', id); return { id };
  });
  on('PUT', '/admin/live/:id', async (ctx, req, P) => {
    needAdmin(ctx); expire(); const e = D.get('SELECT * FROM lv_events WHERE id=?', P.id); if (!e) fail(404, 'Live não encontrada');
    const b = await readJson(req), t = D.now();
    if (b.action === 'start') {
      if (e.status !== 'scheduled') fail(409, 'Só lives agendadas podem ser iniciadas');
      if (!e.embed_url) fail(400, 'Cole o link da transmissão (YouTube ou Vimeo) antes de iniciar');
      D.run("UPDATE lv_events SET status='live', started_at=?, updated_at=? WHERE id=?", t, t, e.id);
      notifyEligible(e, `Ao vivo agora: ${e.title}`, e.host ? 'com ' + e.host : 'Entre para assistir', 'live');
      LOG(ctx, req, 'start', e.id); return { ok: true };
    }
    if (b.action === 'end') { if (e.status !== 'live') fail(409, 'A live não está no ar'); D.run("UPDATE lv_events SET status='ended', ended_at=?, updated_at=? WHERE id=?", t, t, e.id); LOG(ctx, req, 'end', e.id); return { ok: true }; }
    if (b.action === 'cancel') { if (!['scheduled'].includes(e.status)) fail(409, 'Só lives agendadas podem ser canceladas'); D.run("UPDATE lv_events SET status='canceled', updated_at=? WHERE id=?", t, e.id);
      notifyEligible(e, `Live cancelada: ${e.title}`, 'A live agendada não vai acontecer.', 'cancel'); LOG(ctx, req, 'cancel', e.id); return { ok: true }; }
    if (b.recording_url !== undefined) {
      if (e.status !== 'ended') fail(409, 'A gravação entra depois que a live termina');
      const rec = V.str(b.recording_url, { name: 'Link da gravação', max: 300 }), emb = rec ? embedUrl(rec) : null; if (rec && !emb) fail(400, 'Use o link do vídeo no YouTube ou no Vimeo (https://)');
      D.run('UPDATE lv_events SET recording_url=?, recording_embed=?, updated_at=? WHERE id=?', rec, emb ? emb.url : null, t, e.id);
      if (emb && !e.recording_embed) notifyEligible(e, `Gravação disponível: ${e.title}`, 'Assista quando quiser.', 'rec');
      LOG(ctx, req, 'recording', e.id); return { ok: true };
    }
    if (!['scheduled', 'live'].includes(e.status)) fail(409, 'Live encerrada não pode ser editada (só a gravação)');
    const o = readEvent(b);
    D.run('UPDATE lv_events SET title=?, description=?, host=?, starts_at=?, duration_min=?, min_plan=?, stream_url=?, embed_url=?, updated_at=? WHERE id=?', o.title, o.description, o.host, o.starts_at, o.dur, o.min_plan, o.stream, o.embed, t, e.id);
    LOG(ctx, req, 'update', e.id); return { ok: true };
  });
}

module.exports = { register, summary, liveNow, expire, remind };
