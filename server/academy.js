'use strict';
// BOUT Academy: plataforma de cursos. Conteúdo da BOUT (mantido pela equipe BOUT, liberado conforme o plano mínimo
// de cada curso) e treinamentos internos de cada empresa (só a equipe dela vê). Videoaulas do YouTube ou Vimeo
// incorporadas, trilhas, categorias, materiais complementares, progresso, histórico, favoritos e avaliações.
// Não há cursos de exemplo: o catálogo mostra apenas o que a BOUT ou a empresa publicar.
const D = require('./db');
const { fail, readJson, ipOf, V } = require('./http');
const { can, need } = require('./access');
const audit = require('./audit');
const { embedUrl } = require('./embed');

const fs = require('fs');
const path = require('path');
const CATEGORIES = { sistema: 'Como usar o BOUT', empreendedorismo: 'Empreendedorismo', estrategia: 'Estratégia', marketing: 'Marketing', vendas: 'Vendas', gestao: 'Gestão', financas: 'Finanças', ecommerce: 'E-commerce', lideranca: 'Liderança', ia: 'Inteligência artificial', produtividade: 'Produtividade', interno: 'Treinamento interno' };
const LEVELS = { basic: 'Básico', intermediate: 'Intermediário', advanced: 'Avançado' };
const PLANS = { start: 'BOUT START', essential: 'BOUT ESSENTIAL', growth: 'BOUT GROWTH', enterprise: 'BOUT ENTERPRISE' };
const RANK = { start: 1, essential: 2, growth: 3, enterprise: 4 };
const IMG = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
const MIME = /^(application\/pdf|image\/(png|jpeg|webp)|application\/(msword|vnd\.openxmlformats-officedocument\.(wordprocessingml\.document|spreadsheetml\.sheet|presentationml\.presentation))|application\/vnd\.ms-(excel|powerpoint)|text\/(plain|csv)|application\/zip)$/;

const planRank = cid => { const s = D.get('SELECT plan_id, status FROM subscriptions WHERE company_id=?', cid); return s && s.status !== 'canceled' ? RANK[s.plan_id] || 0 : 0; };
const isOwnEditor = (ctx, c) => c.owner_company_id === ctx.company.id && can(ctx, 'academy.manage');
// visível no catálogo? bloqueado (plano menor)?
function access(ctx, c) {
  if (!c || c.archived_at) return null;
  if (c.owner_company_id) { if (c.owner_company_id !== ctx.company.id) return null; if (c.status !== 'published' && !isOwnEditor(ctx, c)) return null; return { locked: false }; }
  if (c.status !== 'published') return null;
  return { locked: planRank(ctx.company.id) < RANK[c.min_plan] };
}
/* ---------- vídeos enviados: disco do servidor, em partes (retomável) ---------- */
const VIDEO_MIME = ['video/mp4', 'video/webm', 'video/quicktime'];
const CHUNK = 4 * 1024 * 1024;
const videoDir = () => { const d = path.join(process.env.DATA_DIR || path.join(__dirname, '..', 'data'), 'academy-videos'); fs.mkdirSync(d, { recursive: true }); return d; };
const videoFile = id => path.join(videoDir(), id.replace(/[^a-f0-9-]/g, '') + '.bin');
const maxVideo = () => Math.max(10, Number(process.env.ACADEMY_VIDEO_MAX_MB) || 500) * 1024 * 1024;
const freeBytes = () => { try { const s = fs.statfsSync(videoDir()); return s.bavail * s.bsize; } catch (_) { return null; } };
const fmtMB = b => (b >= 1073741824 ? (b / 1073741824).toFixed(1).replace('.', ',') + ' GB' : Math.round(b / 1048576) + ' MB');
const videoUrl = l => (l.video_id && l.video_ready ? `/api/v1/academy/videos/${l.video_id}/stream` : null);

const courseOf = (ctx, id) => { const c = D.get('SELECT * FROM aca_courses WHERE id=?', id), a = access(ctx, c); if (!a) fail(404, 'Curso não encontrado'); return { c, a }; };
const lessonsOf = cid => D.all(`SELECT l.id, l.position, l.title, l.video_url, l.embed_url, l.body, l.duration_min, l.video_id, v.name AS video_name, v.size AS video_size, (v.status='ready') AS video_ready
  FROM aca_lessons l LEFT JOIN aca_videos v ON v.id=l.video_id AND v.archived_at IS NULL WHERE l.course_id=? AND l.archived_at IS NULL ORDER BY l.position, l.created_at`, cid);
function stats(ctx, ids) {
  const out = new Map(ids.map(i => [i, { lessons: 0, done: 0, minutes: 0, rating: null, ratings: 0, fav: false, last_at: null, completed_at: null }])); if (!ids.length) return out;
  const q = ids.map(() => '?').join(',');
  for (const r of D.all(`SELECT course_id, count(*) n, COALESCE(sum(duration_min),0) m FROM aca_lessons WHERE archived_at IS NULL AND course_id IN (${q}) GROUP BY course_id`, ...ids)) Object.assign(out.get(r.course_id), { lessons: r.n, minutes: r.m });
  for (const r of D.all(`SELECT p.course_id, count(*) n FROM aca_progress p JOIN aca_lessons l ON l.id=p.lesson_id AND l.archived_at IS NULL WHERE p.company_id=? AND p.user_id=? AND p.course_id IN (${q}) GROUP BY p.course_id`, ctx.company.id, ctx.user.id, ...ids)) out.get(r.course_id).done = r.n;
  for (const r of D.all(`SELECT course_id, avg(rating) a, count(*) n FROM aca_reviews WHERE course_id IN (${q}) GROUP BY course_id`, ...ids)) Object.assign(out.get(r.course_id), { rating: Math.round(r.a * 10) / 10, ratings: r.n });
  for (const r of D.all(`SELECT course_id FROM aca_favorites WHERE company_id=? AND user_id=? AND course_id IN (${q})`, ctx.company.id, ctx.user.id, ...ids)) out.get(r.course_id).fav = true;
  for (const r of D.all(`SELECT course_id, last_at, completed_at FROM aca_enrollments WHERE company_id=? AND user_id=? AND course_id IN (${q})`, ctx.company.id, ctx.user.id, ...ids)) Object.assign(out.get(r.course_id), { last_at: r.last_at, completed_at: r.completed_at });
  return out;
}
const pubCourse = (c, s, a) => ({ id: c.id, title: c.title, category: c.category, category_label: CATEGORIES[c.category] || c.category, level_label: LEVELS[c.level], description: c.description, instructor: c.instructor, cover: c.cover,
  own: !!c.owner_company_id, status: c.status, min_plan: c.min_plan, min_plan_label: PLANS[c.min_plan], locked: !!(a && a.locked), guide: !!c.guide_key, profile_key: c.profile_key || null, ...s, pct: s.lessons ? Math.round(s.done / s.lessons * 100) : 0 });
function touch(ctx, courseId, lessonId) {
  const t = D.now();
  D.run('INSERT INTO aca_enrollments (company_id, user_id, course_id, started_at, last_lesson_id, last_at) VALUES (?,?,?,?,?,?) ON CONFLICT(company_id, user_id, course_id) DO UPDATE SET last_lesson_id=COALESCE(excluded.last_lesson_id, last_lesson_id), last_at=excluded.last_at',
    ctx.company.id, ctx.user.id, courseId, t, lessonId, t);
}
function refreshDone(ctx, courseId) {
  const tot = D.get('SELECT count(*) n FROM aca_lessons WHERE course_id=? AND archived_at IS NULL', courseId).n;
  const done = D.get('SELECT count(*) n FROM aca_progress p JOIN aca_lessons l ON l.id=p.lesson_id AND l.archived_at IS NULL WHERE p.company_id=? AND p.user_id=? AND p.course_id=?', ctx.company.id, ctx.user.id, courseId).n;
  D.run('UPDATE aca_enrollments SET completed_at=? WHERE company_id=? AND user_id=? AND course_id=?', tot && done >= tot ? D.now() : null, ctx.company.id, ctx.user.id, courseId);
}

// aulas em vídeo por área (rota do app → vídeo); vai no /bootstrap para o botão do topo aparecer sem outra chamada
const areaVideos = () => Object.fromEntries(D.all("SELECT a.area, a.title, a.duration_min, a.video_id, a.updated_at FROM aca_area_videos a JOIN aca_videos v ON v.id=a.video_id AND v.status='ready' AND v.archived_at IS NULL")
  .map(a => [a.area, { title: a.title, duration_min: a.duration_min, video_id: a.video_id, url: `/api/v1/academy/videos/${a.video_id}/stream`, updated_at: a.updated_at }]));

function summary(ctx) {
  const e = D.all('SELECT e.course_id, e.completed_at, e.last_at, c.title FROM aca_enrollments e JOIN aca_courses c ON c.id=e.course_id WHERE e.company_id=? AND e.user_id=? AND c.archived_at IS NULL ORDER BY e.last_at DESC', ctx.company.id, ctx.user.id);
  const cont = e.find(x => !x.completed_at);
  return { started: e.length, completed: e.filter(x => x.completed_at).length, continue: cont ? { id: cont.course_id, title: cont.title } : null };
}

function register(on) {
  const LOG = (ctx, req, action, entity, id, changes) => audit.log({ companyId: ctx.company ? ctx.company.id : null, userId: ctx.user.id, action, entity, entityId: id, changes, ip: ipOf(req) });

  /* ----- aluno ----- */
  on('GET', '/academy', ctx => {
    need(ctx, 'academy.view'); const cid = ctx.company.id;
    const rows = D.all('SELECT * FROM aca_courses WHERE archived_at IS NULL AND (owner_company_id IS NULL OR owner_company_id=?) ORDER BY published_at DESC, created_at DESC', cid)
      .map(c => ({ c, a: access(ctx, c) })).filter(x => x.a);
    // guias "como usar o BOUT": o do perfil da empresa e o geral vêm primeiro; os das outras profissões ficam na categoria
    const prof = (D.get('SELECT profile_key FROM company_profiles WHERE company_id=?', cid) || {}).profile_key || null;
    const st = stats(ctx, rows.map(x => x.c.id)), courses = rows.map(x => ({ ...pubCourse(x.c, st.get(x.c.id), x.a), for_profile: !!(x.c.guide_key && (x.c.profile_key === prof || !x.c.profile_key)), other_profile: !!(x.c.guide_key && x.c.profile_key && x.c.profile_key !== prof) }))
      .sort((a, b) => (b.for_profile - a.for_profile) || (b.profile_key ? 1 : 0) - (a.profile_key ? 1 : 0)), ids = new Set(courses.map(c => c.id));
    const tracks = D.all("SELECT * FROM aca_tracks WHERE archived_at IS NULL AND (owner_company_id IS NULL OR owner_company_id=?) AND (status='published' OR (owner_company_id=? AND ?)) ORDER BY created_at DESC", cid, cid, can(ctx, 'academy.manage') ? 1 : 0)
      .map(t => ({ id: t.id, title: t.title, description: t.description, own: !!t.owner_company_id, status: t.status,
        courses: D.all('SELECT course_id FROM aca_track_courses WHERE track_id=? ORDER BY position', t.id).map(r => r.course_id).filter(i => ids.has(i)) })).filter(t => t.courses.length);
    return { categories: CATEGORIES, courses, tracks, profile: prof, summary: summary(ctx), can: { manage: can(ctx, 'academy.manage'), team: can(ctx, 'academy.manage') } };
  });
  on('GET', '/academy/courses/:id', (ctx, req, P) => {
    need(ctx, 'academy.view'); const { c, a } = courseOf(ctx, P.id), s = stats(ctx, [c.id]).get(c.id);
    const done = new Set(D.all('SELECT lesson_id FROM aca_progress WHERE company_id=? AND user_id=? AND course_id=?', ctx.company.id, ctx.user.id, c.id).map(r => r.lesson_id));
    const last = D.get('SELECT last_lesson_id FROM aca_enrollments WHERE company_id=? AND user_id=? AND course_id=?', ctx.company.id, ctx.user.id, c.id);
    return { course: pubCourse(c, s, a), last_lesson_id: last ? last.last_lesson_id : null,
      lessons: lessonsOf(c.id).map(l => ({ id: l.id, title: l.title, duration_min: l.duration_min, done: done.has(l.id), ...(a.locked ? {} : { embed_url: l.embed_url, video: videoUrl(l), body: l.body }) })),
      materials: a.locked ? [] : D.all('SELECT id, name, mime, size FROM aca_materials WHERE course_id=? AND archived_at IS NULL ORDER BY created_at', c.id),
      reviews: D.all('SELECT r.rating, r.comment, r.updated_at, u.name FROM aca_reviews r JOIN users u ON u.id=r.user_id WHERE r.course_id=? ORDER BY r.updated_at DESC LIMIT 50', c.id),
      my_review: D.get('SELECT rating, comment FROM aca_reviews WHERE user_id=? AND course_id=?', ctx.user.id, c.id) };
  });
  const lessonFor = (ctx, id) => {
    const l = D.get('SELECT * FROM aca_lessons WHERE id=? AND archived_at IS NULL', id); if (!l) fail(404, 'Aula não encontrada');
    const { c, a } = courseOf(ctx, l.course_id); if (a.locked) fail(403, `Este curso faz parte do plano ${PLANS[c.min_plan]}`); return { l, c };
  };
  on('POST', '/academy/lessons/:id/open', (ctx, req, P) => { need(ctx, 'academy.view'); const { l, c } = lessonFor(ctx, P.id); touch(ctx, c.id, l.id); return { ok: true }; });
  on('POST', '/academy/lessons/:id/complete', async (ctx, req, P) => {
    need(ctx, 'academy.view'); const { l, c } = lessonFor(ctx, P.id), b = await readJson(req);
    D.tx(() => {
      touch(ctx, c.id, l.id);
      if (b.done === false) D.run('DELETE FROM aca_progress WHERE company_id=? AND user_id=? AND lesson_id=?', ctx.company.id, ctx.user.id, l.id);
      else D.run('INSERT OR IGNORE INTO aca_progress (company_id, user_id, lesson_id, course_id, completed_at) VALUES (?,?,?,?,?)', ctx.company.id, ctx.user.id, l.id, c.id, D.now());
      refreshDone(ctx, c.id);
    });
    return { ok: true, course: stats(ctx, [c.id]).get(c.id) };
  });
  on('POST', '/academy/courses/:id/favorite', async (ctx, req, P) => {
    need(ctx, 'academy.view'); const { c } = courseOf(ctx, P.id), on_ = (await readJson(req)).on !== false;
    if (on_) D.run('INSERT OR IGNORE INTO aca_favorites (company_id, user_id, course_id, created_at) VALUES (?,?,?,?)', ctx.company.id, ctx.user.id, c.id, D.now());
    else D.run('DELETE FROM aca_favorites WHERE company_id=? AND user_id=? AND course_id=?', ctx.company.id, ctx.user.id, c.id);
    return { ok: true };
  });
  on('POST', '/academy/courses/:id/review', async (ctx, req, P) => {
    need(ctx, 'academy.view'); const { c, a } = courseOf(ctx, P.id), b = await readJson(req);
    if (a.locked) fail(403, 'Faça o curso antes de avaliar');
    if (!D.get('SELECT 1 FROM aca_progress WHERE company_id=? AND user_id=? AND course_id=?', ctx.company.id, ctx.user.id, c.id)) fail(409, 'Conclua pelo menos uma aula antes de avaliar');
    const rating = Number(b.rating); if (!Number.isInteger(rating) || rating < 1 || rating > 5) fail(400, 'Dê uma nota de 1 a 5');
    const comment = V.str(b.comment, { name: 'Comentário', max: 1000 }), t = D.now();
    D.run('INSERT INTO aca_reviews (id, company_id, user_id, course_id, rating, comment, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(user_id, course_id) DO UPDATE SET rating=excluded.rating, comment=excluded.comment, updated_at=excluded.updated_at',
      D.uuid(), ctx.company.id, ctx.user.id, c.id, rating, comment, t, t);
    LOG(ctx, req, 'review', 'academy_course', c.id, { rating }); return { ok: true };
  });
  on('GET', '/academy/materials/:id', (ctx, req, P) => {
    need(ctx, 'academy.view'); const m = D.get('SELECT * FROM aca_materials WHERE id=? AND archived_at IS NULL', P.id); if (!m) fail(404, 'Material não encontrado');
    const { a } = courseOf(ctx, m.course_id); if (a.locked) fail(403, 'Material disponível em outro plano');
    return { name: m.name, mime: m.mime, data: m.data };
  });
  // Vídeo enviado: só quem pode assistir a uma aula que usa o vídeo (ou quem edita); aceita Range (avançar/voltar)
  on('GET', '/academy/videos/:id/stream', (ctx, req, P, res) => {
    need(ctx); const v = D.get("SELECT * FROM aca_videos WHERE id=? AND status='ready' AND archived_at IS NULL", P.id); if (!v) fail(404, 'Vídeo não encontrado');
    // aula em vídeo de uma área do sistema: qualquer pessoa logada assiste (é ajuda de uso, da BOUT)
    const area = !v.owner_company_id && D.get('SELECT 1 FROM aca_area_videos WHERE video_id=?', v.id);
    const editor = (v.owner_company_id === ctx.company.id && can(ctx, 'academy.manage')) || (!v.owner_company_id && ctx.user.is_platform_admin);
    if (!editor && !area) {
      need(ctx, 'academy.view');
      const ok = D.all('SELECT course_id FROM aca_lessons WHERE video_id=? AND archived_at IS NULL', v.id).some(l => { const c = D.get('SELECT * FROM aca_courses WHERE id=?', l.course_id), a = access(ctx, c); return a && !a.locked; });
      if (!ok) fail(404, 'Vídeo não encontrado');
    }
    const file = videoFile(v.id); let size; try { size = fs.statSync(file).size; } catch (_) { fail(404, 'Arquivo do vídeo não encontrado no servidor'); }
    const { SECURITY_HEADERS } = require('./http'), m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    const base = { ...SECURITY_HEADERS, 'content-type': v.mime, 'accept-ranges': 'bytes', 'cache-control': 'private, max-age=3600' };
    if (m && (m[1] || m[2])) {
      let start = m[1] ? Number(m[1]) : size - Number(m[2]), end = m[1] && m[2] ? Number(m[2]) : size - 1; end = Math.min(end, size - 1);
      if (start > end || start >= size) { res.writeHead(416, { ...base, 'content-range': `bytes */${size}` }); return res.end(); }
      res.writeHead(206, { ...base, 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': end - start + 1 }); fs.createReadStream(file, { start, end }).pipe(res);
    } else { res.writeHead(200, { ...base, 'content-length': size }); fs.createReadStream(file).pipe(res); }
  });
  /* ----- aula em vídeo de cada área do sistema ----- */
  on('GET', '/academy/area-videos', ctx => { need(ctx); return { rows: areaVideos() }; });
  on('PUT', '/admin/academy/area-videos/:area', async (ctx, req, P) => {
    if (!ctx.user.is_platform_admin) fail(403, 'Área exclusiva da equipe BOUT');
    const area = String(P.area || ''); if (!/^[a-z0-9-]{2,40}$/.test(area)) fail(400, 'Área inválida');
    const b = await readJson(req), t = D.now();
    if (!b.video_id) { D.run('DELETE FROM aca_area_videos WHERE area=?', area); LOG(ctx, req, 'remove', 'academy_area_video', area); return { ok: true }; }
    const v = D.get('SELECT * FROM aca_videos WHERE id=? AND owner_company_id IS NULL AND archived_at IS NULL', b.video_id); if (!v) fail(400, 'Vídeo enviado não encontrado'); if (v.status !== 'ready') fail(409, 'O envio do vídeo ainda não terminou');
    const title = V.str(b.title, { name: 'Título da aula', min: 2, max: 160, required: true });
    const dur = b.duration_min === undefined || b.duration_min === null || b.duration_min === '' ? null : Number(b.duration_min); if (dur !== null && (!Number.isInteger(dur) || dur < 1 || dur > 600)) fail(400, 'Duração inválida (1 a 600 minutos)');
    D.run('INSERT INTO aca_area_videos (area, video_id, title, duration_min, updated_by, updated_at) VALUES (?,?,?,?,?,?) ON CONFLICT(area) DO UPDATE SET video_id=excluded.video_id, title=excluded.title, duration_min=excluded.duration_min, updated_by=excluded.updated_by, updated_at=excluded.updated_at',
      area, v.id, title, dur, ctx.user.id, t);
    LOG(ctx, req, 'update', 'academy_area_video', area, { video: v.id, titulo: title }); return { ok: true };
  });
  on('GET', '/academy/history', ctx => {
    need(ctx, 'academy.view');
    return { rows: D.all(`SELECT e.course_id, e.started_at, e.last_at, e.completed_at, c.title, l.title last_lesson FROM aca_enrollments e JOIN aca_courses c ON c.id=e.course_id LEFT JOIN aca_lessons l ON l.id=e.last_lesson_id
      WHERE e.company_id=? AND e.user_id=? AND c.archived_at IS NULL ORDER BY e.last_at DESC LIMIT 200`, ctx.company.id, ctx.user.id) };
  });
  on('GET', '/academy/team', ctx => {
    need(ctx, 'academy.manage');
    return { rows: D.all(`SELECT u.name, c.title, e.started_at, e.last_at, e.completed_at, (SELECT count(*) FROM aca_progress p WHERE p.company_id=e.company_id AND p.user_id=e.user_id AND p.course_id=e.course_id) done,
      (SELECT count(*) FROM aca_lessons l WHERE l.course_id=e.course_id AND l.archived_at IS NULL) lessons FROM aca_enrollments e JOIN users u ON u.id=e.user_id JOIN aca_courses c ON c.id=e.course_id
      JOIN memberships m ON m.company_id=e.company_id AND m.user_id=e.user_id AND m.status='active' WHERE e.company_id=? AND c.archived_at IS NULL ORDER BY e.last_at DESC LIMIT 500`, ctx.company.id) };
  });

  /* ----- edição: empresa (/academy/edit) e equipe BOUT (/admin/academy) ----- */
  const E = (method, sub, fn) => {
    on(method, '/academy/edit' + sub, (ctx, req, P) => { need(ctx, 'academy.manage'); return fn({ owner: ctx.company.id, ctx, bout: false }, req, P); });
    on(method, '/admin/academy' + sub, (ctx, req, P) => { if (!ctx.user.is_platform_admin) fail(403, 'Área exclusiva da equipe BOUT'); return fn({ owner: null, ctx, bout: true }, req, P); });
  };
  const ownSql = X => (X.owner ? 'owner_company_id=?' : 'owner_company_id IS NULL');
  const ownArg = X => (X.owner ? [X.owner] : []);
  const myCourse = (X, id) => { const c = D.get(`SELECT * FROM aca_courses WHERE id=? AND ${ownSql(X)} AND archived_at IS NULL`, id, ...ownArg(X)); if (!c) fail(404, 'Curso não encontrado'); return c; };
  const ELOG = (X, req, action, entity, id, ch) => audit.log({ companyId: X.owner, userId: X.ctx.user.id, action, entity, entityId: id, changes: { ...(ch || {}), by_bout: X.bout || undefined }, ip: ipOf(req) });
  E('GET', '/courses', X => ({
    categories: CATEGORIES, levels: LEVELS, plans: PLANS,
    courses: D.all(`SELECT c.*, (SELECT count(*) FROM aca_lessons l WHERE l.course_id=c.id AND l.archived_at IS NULL) lessons FROM aca_courses c WHERE ${ownSql(X)} AND archived_at IS NULL ORDER BY updated_at DESC`, ...ownArg(X))
      .map(c => ({ ...c, category_label: CATEGORIES[c.category], cover: undefined, has_cover: !!c.cover })),
    tracks: D.all(`SELECT * FROM aca_tracks WHERE ${ownSql(X)} AND archived_at IS NULL ORDER BY updated_at DESC`, ...ownArg(X)).map(t => ({ ...t, courses: D.all('SELECT course_id FROM aca_track_courses WHERE track_id=? ORDER BY position', t.id).map(r => r.course_id) })),
  }));
  const readCourse = (X, b) => {
    const cover = b.cover || null; if (cover && (!IMG.test(cover) || cover.length > 400000)) fail(400, 'Capa inválida ou maior que 300 KB');
    return { title: V.str(b.title, { name: 'Título', min: 3, max: 160, required: true }), category: V.oneOf(X.bout ? b.category : (b.category || 'interno'), Object.keys(CATEGORIES), 'Categoria'),
      level: V.oneOf(b.level, Object.keys(LEVELS), 'Nível', 'basic'), description: V.str(b.description, { name: 'Descrição', max: 4000 }), instructor: V.str(b.instructor, { name: 'Instrutor', max: 120 }), cover,
      min_plan: X.bout ? V.oneOf(b.min_plan, Object.keys(PLANS), 'Plano mínimo', 'start') : 'start' };
  };
  E('POST', '/courses', async (X, req) => {
    const o = readCourse(X, await readJson(req, 1e6)), id = D.uuid(), t = D.now();
    D.run("INSERT INTO aca_courses (id, owner_company_id, title, category, level, description, instructor, cover, min_plan, status, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,'draft',?,?,?)",
      id, X.owner, o.title, o.category, o.level, o.description, o.instructor, o.cover, o.min_plan, X.ctx.user.id, t, t);
    ELOG(X, req, 'create', 'academy_course', id); return { id };
  });
  E('GET', '/courses/:id', (X, req, P) => { const c = myCourse(X, P.id); return { course: c, lessons: lessonsOf(c.id), materials: D.all('SELECT id, name, mime, size FROM aca_materials WHERE course_id=? AND archived_at IS NULL ORDER BY created_at', c.id) }; });
  E('PUT', '/courses/:id', async (X, req, P) => {
    const c = myCourse(X, P.id), b = await readJson(req, 1e6), t = D.now();
    if (b.archive) { D.run('UPDATE aca_courses SET archived_at=?, updated_at=? WHERE id=?', t, t, c.id); ELOG(X, req, 'archive', 'academy_course', c.id); return { ok: true }; }
    if (b.status !== undefined && Object.keys(b).length === 1) {
      const st = V.oneOf(b.status, ['draft', 'published'], 'Status');
      if (st === 'published' && !D.get('SELECT 1 FROM aca_lessons WHERE course_id=? AND archived_at IS NULL', c.id)) fail(400, 'Cadastre pelo menos uma aula antes de publicar');
      D.run('UPDATE aca_courses SET status=?, published_at=COALESCE(published_at, ?), updated_at=? WHERE id=?', st, st === 'published' ? t : null, t, c.id); ELOG(X, req, st === 'published' ? 'publish' : 'unpublish', 'academy_course', c.id);
      // Curso novo da BOUT (primeira publicação): aviso no sino e por e-mail para todos com plano ativo
      if (st === 'published' && X.bout && !c.published_at) require('./announce').announce({ module: 'academy', perm: 'academy.view', kind: 'academy', min_plan: c.min_plan, upsell: true,
        title: `Curso novo no Academy: ${c.title}`, body: `${c.instructor ? 'Com ' + c.instructor + '. ' : ''}Já disponível na BOUT Academy.`, link: '#/academia', key: `aca:new:${c.id}` });
      return { ok: true };
    }
    const o = readCourse(X, { ...b, cover: b.cover === undefined ? c.cover : b.cover });
    D.run('UPDATE aca_courses SET title=?, category=?, level=?, description=?, instructor=?, cover=?, min_plan=?, updated_at=? WHERE id=?', o.title, o.category, o.level, o.description, o.instructor, o.cover, o.min_plan, t, c.id);
    ELOG(X, req, 'update', 'academy_course', c.id); return { ok: true };
  });
  // Aula: vídeo enviado (video_id, pronto e do mesmo dono) ou link do YouTube/Vimeo, e/ou texto
  const readLesson = (X, b) => {
    let vid = null;
    if (b.video_id) { const v = D.get(`SELECT * FROM aca_videos WHERE id=? AND ${ownSql(X)} AND archived_at IS NULL`, b.video_id, ...ownArg(X)); if (!v) fail(400, 'Vídeo enviado não encontrado'); if (v.status !== 'ready') fail(409, 'O envio do vídeo ainda não terminou'); vid = v.id; }
    const video = vid ? null : V.str(b.video_url, { name: 'Link do vídeo', max: 300 }), emb = video ? embedUrl(video) : null;
    if (video && !emb) fail(400, 'Use um link do YouTube ou do Vimeo (https://)');
    const body = V.str(b.body, { name: 'Texto da aula', max: 20000 }); if (!video && !vid && !body) fail(400, 'A aula precisa de vídeo ou texto');
    const dur = b.duration_min === undefined || b.duration_min === null || b.duration_min === '' ? null : Number(b.duration_min); if (dur !== null && (!Number.isInteger(dur) || dur < 1 || dur > 600)) fail(400, 'Duração inválida (1 a 600 minutos)');
    return { title: V.str(b.title, { name: 'Título da aula', min: 2, max: 160, required: true }), video, embed: emb ? emb.url : null, body, dur, vid };
  };

  /* ----- envio de vídeo (em partes de 4 MB, retomável) ----- */
  E('POST', '/videos', async (X, req) => {
    const b = await readJson(req), name = V.str(b.name, { name: 'Nome do vídeo', required: true, max: 160 }), mime = String(b.mime || '').toLowerCase(), size = Number(b.size);
    if (!VIDEO_MIME.includes(mime)) fail(400, 'Formato de vídeo não aceito (MP4, WebM ou MOV)');
    if (!Number.isInteger(size) || size < 1) fail(400, 'Tamanho do vídeo inválido');
    if (size > maxVideo()) fail(413, `O vídeo pode ter até ${fmtMB(maxVideo())}. Comprima o vídeo ou use um link do YouTube/Vimeo.`);
    const free = freeBytes(); if (free !== null && free - size < 200 * 1048576) fail(507, `Sem espaço no servidor para este vídeo (livre: ${fmtMB(Math.max(0, free))}). Aumente o disco no Render ou use um link do YouTube/Vimeo.`);
    const id = D.uuid(), t = D.now(); fs.writeFileSync(videoFile(id), Buffer.alloc(0));
    D.run('INSERT INTO aca_videos (id, owner_company_id, name, mime, size, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)', id, X.owner, name, mime, size, X.ctx.user.id, t, t);
    ELOG(X, req, 'create', 'academy_video', id, { tamanho: size }); return { id, chunk: CHUNK, received: 0, size };
  });
  E('GET', '/videos/:vid', (X, req, P) => { const v = D.get(`SELECT id, name, mime, size, received, status FROM aca_videos WHERE id=? AND ${ownSql(X)} AND archived_at IS NULL`, P.vid, ...ownArg(X)); if (!v) fail(404, 'Vídeo não encontrado'); return { ...v, chunk: CHUNK }; });
  E('GET', '/storage', () => { const free = freeBytes(); return { free, free_label: free === null ? null : fmtMB(free), max: maxVideo(), max_label: fmtMB(maxVideo()) }; });
  // Parte do vídeo: corpo binário (application/octet-stream) com o deslocamento; fora de ordem devolve 409 com o que já chegou
  E('PUT', '/videos/:vid/chunk', async (X, req, P) => {
    const v = D.get(`SELECT * FROM aca_videos WHERE id=? AND ${ownSql(X)} AND archived_at IS NULL`, P.vid, ...ownArg(X)); if (!v) fail(404, 'Vídeo não encontrado');
    if (v.status === 'ready') return { received: v.size, size: v.size, status: 'ready' };
    const off = Number(new URL(req.url, 'http://x').searchParams.get('offset'));
    if (off !== v.received) { const { HttpError } = require('./http'); throw new HttpError(409, 'Parte fora de ordem: continue de onde parou', { received: v.received }); }
    const buf = await new Promise((ok, no) => { const parts = []; let n = 0; req.on('data', c => { n += c.length; if (n > CHUNK * 2) { no(Object.assign(new Error('Parte grande demais'), { status: 413 })); req.destroy(); } else parts.push(c); }); req.on('end', () => ok(Buffer.concat(parts))); req.on('error', no); })
      .catch(e => fail(e.status || 400, e.message));
    if (!buf.length) fail(400, 'Parte vazia'); if (off + buf.length > v.size) fail(400, 'O arquivo enviado é maior que o informado');
    // grava no arquivo primeiro; só depois marca como recebido (se cair no meio, a parte é reenviada)
    const fd = fs.openSync(videoFile(v.id), 'r+'); try { fs.writeSync(fd, buf, 0, buf.length, off); } finally { fs.closeSync(fd); }
    const r = D.run('UPDATE aca_videos SET received=?, status=?, updated_at=? WHERE id=? AND received=?', off + buf.length, off + buf.length === v.size ? 'ready' : 'uploading', D.now(), v.id, off);
    if (!r.changes) { const { HttpError } = require('./http'); throw new HttpError(409, 'Outra parte chegou antes', { received: D.get('SELECT received FROM aca_videos WHERE id=?', v.id).received }); }
    if (off + buf.length === v.size) ELOG(X, req, 'upload', 'academy_video', v.id, { tamanho: v.size });
    return { received: off + buf.length, size: v.size, status: off + buf.length === v.size ? 'ready' : 'uploading' };
  });

  E('POST', '/courses/:id/lessons', async (X, req, P) => {
    const c = myCourse(X, P.id), o = readLesson(X, await readJson(req)), id = D.uuid(), t = D.now();
    const pos = D.get('SELECT COALESCE(max(position),0)+1 p FROM aca_lessons WHERE course_id=?', c.id).p;
    D.run('INSERT INTO aca_lessons (id, course_id, position, title, video_url, embed_url, body, duration_min, video_id, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)', id, c.id, pos, o.title, o.video, o.embed, o.body, o.dur, o.vid, t, t);
    D.run('UPDATE aca_courses SET updated_at=? WHERE id=?', t, c.id); ELOG(X, req, 'create', 'academy_lesson', id); return { id };
  });
  E('PUT', '/lessons/:lid', async (X, req, P) => {
    const l = D.get('SELECT * FROM aca_lessons WHERE id=? AND archived_at IS NULL', P.lid); if (!l) fail(404, 'Aula não encontrada'); myCourse(X, l.course_id);
    const b = await readJson(req), t = D.now();
    if (b.archive) D.run('UPDATE aca_lessons SET archived_at=?, updated_at=? WHERE id=?', t, t, l.id);
    else if (b.move) {
      const sib = D.get(`SELECT id, position FROM aca_lessons WHERE course_id=? AND archived_at IS NULL AND position ${b.move === 'up' ? '<' : '>'} ? ORDER BY position ${b.move === 'up' ? 'DESC' : 'ASC'} LIMIT 1`, l.course_id, l.position);
      if (sib) D.tx(() => { D.run('UPDATE aca_lessons SET position=? WHERE id=?', sib.position, l.id); D.run('UPDATE aca_lessons SET position=? WHERE id=?', l.position, sib.id); });
    } else { const o = readLesson(X, b); D.run('UPDATE aca_lessons SET title=?, video_url=?, embed_url=?, body=?, duration_min=?, video_id=?, updated_at=? WHERE id=?', o.title, o.video, o.embed, o.body, o.dur, o.vid, t, l.id); }
    ELOG(X, req, b.archive ? 'archive' : 'update', 'academy_lesson', l.id); return { ok: true };
  });
  E('POST', '/courses/:id/materials', async (X, req, P) => {
    const c = myCourse(X, P.id), b = await readJson(req, 5.5e6), name = V.str(b.name, { name: 'Nome do arquivo', max: 160, required: true }), mime = String(b.mime || '');
    if (!MIME.test(mime)) fail(400, 'Formato não aceito (PDF, imagem, Word, Excel, PowerPoint, texto, CSV ou ZIP)');
    const data = String(b.data || '').replace(/^data:[^,]*,/, ''); if (!/^[A-Za-z0-9+/=]+$/.test(data)) fail(400, 'Arquivo inválido');
    const size = Buffer.from(data, 'base64').length; if (!size) fail(400, 'Arquivo vazio'); if (size > 3145728) fail(413, 'O arquivo pode ter até 3 MB');
    const id = D.uuid(); D.run('INSERT INTO aca_materials (id, course_id, name, mime, size, data, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)', id, c.id, name, mime, size, data, X.ctx.user.id, D.now());
    ELOG(X, req, 'create', 'academy_material', id); return { id };
  });
  E('PUT', '/materials/:mid', (X, req, P) => {
    const m = D.get('SELECT * FROM aca_materials WHERE id=? AND archived_at IS NULL', P.mid); if (!m) fail(404, 'Material não encontrado'); myCourse(X, m.course_id);
    D.run('UPDATE aca_materials SET archived_at=? WHERE id=?', D.now(), m.id); ELOG(X, req, 'archive', 'academy_material', m.id); return { ok: true };
  });
  const readTrack = (X, b) => {
    const ids = [...new Set((Array.isArray(b.courses) ? b.courses : []).map(String))].slice(0, 50);
    for (const i of ids) myCourse(X, i);
    return { title: V.str(b.title, { name: 'Título da trilha', min: 3, max: 160, required: true }), description: V.str(b.description, { name: 'Descrição', max: 2000 }), status: V.oneOf(b.status, ['draft', 'published'], 'Status', 'draft'), ids };
  };
  const setCourses = (tid, ids) => { D.run('DELETE FROM aca_track_courses WHERE track_id=?', tid); ids.forEach((c, i) => D.run('INSERT INTO aca_track_courses (track_id, course_id, position) VALUES (?,?,?)', tid, c, i)); };
  E('POST', '/tracks', async (X, req) => {
    const o = readTrack(X, await readJson(req)), id = D.uuid(), t = D.now();
    if (o.status === 'published' && !o.ids.length) fail(400, 'Inclua cursos antes de publicar a trilha');
    D.tx(() => { D.run('INSERT INTO aca_tracks (id, owner_company_id, title, description, status, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)', id, X.owner, o.title, o.description, o.status, X.ctx.user.id, t, t); setCourses(id, o.ids); });
    ELOG(X, req, 'create', 'academy_track', id); return { id };
  });
  E('PUT', '/tracks/:id', async (X, req, P) => {
    const tr = D.get(`SELECT * FROM aca_tracks WHERE id=? AND ${ownSql(X)} AND archived_at IS NULL`, P.id, ...ownArg(X)); if (!tr) fail(404, 'Trilha não encontrada');
    const b = await readJson(req), t = D.now();
    if (b.archive) { D.run('UPDATE aca_tracks SET archived_at=?, updated_at=? WHERE id=?', t, t, tr.id); ELOG(X, req, 'archive', 'academy_track', tr.id); return { ok: true }; }
    const o = readTrack(X, b); if (o.status === 'published' && !o.ids.length) fail(400, 'Inclua cursos antes de publicar a trilha');
    D.tx(() => { D.run('UPDATE aca_tracks SET title=?, description=?, status=?, updated_at=? WHERE id=?', o.title, o.description, o.status, t, tr.id); setCourses(tr.id, o.ids); });
    ELOG(X, req, 'update', 'academy_track', tr.id); return { ok: true };
  });
}

module.exports = { register, summary, CATEGORIES, areaVideos };
