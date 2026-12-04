'use strict';
// BOUT Marketing: foto e vídeo de cada publicação e publicação automática no Instagram, no dia e na hora da agenda.
// A mídia fica no disco do servidor (enviada em partes de 4 MB, retomável). A publicação usa a API oficial de
// conteúdo da Meta com o Instagram conectado no Atendimento (permissão de publicar conteúdo). A Meta baixa a mídia por
// um link público com código aleatório (/api/public/midia/...). Sem o Instagram conectado, sem a permissão ou com a
// mídia fora do padrão, a publicação NÃO sai: fica marcada com o motivo e o responsável e os gestores recebem o aviso.
// Nada é dado como publicado sem a resposta da Meta.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const D = require('./db');
const { fail, readJson, ipOf, V, HttpError, SECURITY_HEADERS, send } = require('./http');
const { need } = require('./access');
const audit = require('./audit');

const TZ = -3 * 36e5;                                           // horários da agenda são de Brasília
const localNow = () => new Date(Date.now() + TZ).toISOString().slice(0, 16);
const CHUNK = 4 * 1024 * 1024;
const MIME = { 'image/jpeg': 'image', 'video/mp4': 'video', 'video/quicktime': 'video' };
const EXT = { 'image/jpeg': 'jpg', 'video/mp4': 'mp4', 'video/quicktime': 'mov' };
const MAX_IMAGE = 8 * 1048576;                                  // limite do Instagram para foto
const MAX_FILES = 10;                                           // carrossel do Instagram: até 10
const CAPTION_MAX = 2200;                                       // legenda do Instagram
const AUTO_FORMATS = ['post', 'carousel', 'reels', 'video', 'story'];
const maxVideo = () => Math.max(10, Number(process.env.MKT_VIDEO_MAX_MB) || 300) * 1048576;
const dir = () => { const d = path.join(process.env.DATA_DIR || path.join(__dirname, '..', 'data'), 'marketing-media'); fs.mkdirSync(d, { recursive: true }); return d; };
const fileOf = id => path.join(dir(), String(id).replace(/[^a-f0-9-]/g, '') + '.bin');
const freeBytes = () => { try { const s = fs.statfsSync(dir()); return s.bavail * s.bsize; } catch (_) { return null; } };
const fmtMB = b => (b >= 1073741824 ? (b / 1073741824).toFixed(1).replace('.', ',') + ' GB' : Math.max(1, Math.round(b / 1048576)) + ' MB');
const LOG = (ctx, req, action, entity, id, changes) => audit.log({ companyId: ctx.company.id, userId: ctx.user.id, action, entity, entityId: id, changes, ip: ipOf(req) });
const postOf = (ctx, id) => { const p = D.get('SELECT * FROM mkt_posts WHERE id=? AND company_id=?', id, ctx.company.id); if (!p) fail(404, 'Publicação não encontrada'); return p; };
const mediaRow = (ctx, id) => { const m = D.get('SELECT * FROM mkt_post_media WHERE id=? AND company_id=? AND archived_at IS NULL', id, ctx.company.id); if (!m) fail(404, 'Arquivo não encontrado'); return m; };
const mediaOf = postId => D.all("SELECT * FROM mkt_post_media WHERE post_id=? AND archived_at IS NULL ORDER BY created_at, id", postId);
const pub = m => ({ id: m.id, kind: m.kind, name: m.name, mime: m.mime, size: m.size, received: m.received, status: m.status, created_at: m.created_at });
const editable = p => { if (p.archived_at) fail(409, 'Publicação arquivada'); if (p.status === 'published') fail(409, 'Publicação já publicada não pode ser alterada'); if (p.publish_state === 'processing') fail(409, 'A Meta está processando esta publicação. Aguarde um instante.'); };
// mexer na mídia de uma publicação agendada recomeça a publicação automática (sem erro antigo)
const resetPublish = postId => D.run('UPDATE mkt_posts SET publish_state=NULL, publish_error=NULL, publish_attempts=0, ig_container_id=NULL, publishing_at=NULL, updated_at=? WHERE id=? AND publish_state IS NOT \'processing\'', D.now(), postId);

/* ---------- o que precisa para publicar sozinho ---------- */
// Forma da publicação no Instagram: foto, carrossel (só fotos), reels (vídeo) ou story (foto ou vídeo)
function shape(p, media) {
  if (p.format === 'story') return 'story';
  if (p.format === 'carousel') return 'carousel';
  if (p.format === 'reels' || p.format === 'video' || (media[0] && media[0].kind === 'video')) return 'reels';
  return 'image';
}
function problem(p, media, ch) {
  if (p.channel !== 'instagram') return 'A publicação automática é só para o canal Instagram.';
  if (!AUTO_FORMATS.includes(p.format)) return 'Este formato não é publicado sozinho no Instagram. Use Post, Carrossel, Reels, Vídeo ou Story.';
  if (!p.planned_at) return 'Defina a data e a hora da publicação.';
  if (!ch) return 'Conecte o Instagram da empresa em Atendimento › Configurar para publicar sozinho.';
  if ((p.caption || '').length > CAPTION_MAX) return `A legenda do Instagram pode ter até ${CAPTION_MAX} letras.`;
  if (media.some(m => m.status !== 'ready')) return 'Espere terminar o envio da foto ou do vídeo.';
  if (!media.length) return p.format === 'reels' || p.format === 'video' ? 'Anexe o vídeo da publicação.' : 'Anexe a foto ou o vídeo da publicação.';
  const s = shape(p, media), videos = media.filter(m => m.kind === 'video').length;
  if (s === 'carousel') { if (media.length < 2) return 'O carrossel precisa de 2 a 10 fotos.'; if (videos) return 'Por enquanto o carrossel publicado sozinho aceita só fotos.'; return null; }
  if (media.length > 1) return s === 'reels' ? 'O Reels leva um vídeo só.' : 'Esta publicação leva um arquivo só. Para várias fotos, use o formato Carrossel.';
  if (s === 'reels' && !videos) return 'O Reels precisa de um vídeo (MP4 ou MOV).';
  return null;
}
const igChannel = cid => require('./instagram').igChannel(cid);
// Conferência ao agendar ou ao ligar a publicação automática numa publicação agendada
function assertReady(cid, p) { const why = problem(p, mediaOf(p.id), igChannel(cid)); if (why) fail(400, why); }

/* ---------- avisos ---------- */
function warn(p, title, body, key) {
  const users = new Set(D.all("SELECT m.user_id FROM memberships m JOIN roles r ON r.id=m.role_id WHERE m.company_id=? AND m.status='active' AND r.key IN ('owner','admin','manager')", p.company_id).map(r => r.user_id));
  if (p.assignee_user_id && D.get("SELECT 1 FROM memberships WHERE company_id=? AND user_id=? AND status='active'", p.company_id, p.assignee_user_id)) users.add(p.assignee_user_id);
  for (const u of users) D.run('INSERT OR IGNORE INTO notifications (id, company_id, user_id, kind, title, body, link, dedupe_key, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
    D.uuid(), p.company_id, u, 'marketing', title, body, '#/marketing', `mkt:${key}:${p.id}:${u}`, D.now());
}

/* ---------- publicação no Instagram ---------- */
class Stop extends Error {}
const friendly = msg => {
  const m = String(msg || '').replace(/^Instagram recusou: /, '');
  if (/permission|\(#10\)|\(#200\)|not authorized|permiss/i.test(m)) return 'A Meta ainda não liberou a publicação de conteúdo para esta conta. Conecte o Instagram de novo em Atendimento › Configurar e aceite a permissão de publicar conteúdo.';
  if (/aspect ratio|proporç/i.test(m)) return 'A Meta recusou a proporção da foto ou do vídeo. Use 4:5, 1:1 ou 1,91:1 no feed e 9:16 no Reels e no Story.';
  return ('A Meta recusou: ' + m).slice(0, 380);
};
let running = false;
async function publishOne(id) {
  const stale = new Date(Date.now() - 10 * 6e4).toISOString();
  const lock = D.run("UPDATE mkt_posts SET publishing_at=? WHERE id=? AND status='scheduled' AND auto_publish=1 AND archived_at IS NULL AND (publish_state IS NULL OR publish_state='processing') AND (publishing_at IS NULL OR publishing_at < ?)", D.now(), id, stale);
  if (!lock.changes) return 'ocupada';
  const p = D.get('SELECT * FROM mkt_posts WHERE id=?', id);
  const release = () => D.run('UPDATE mkt_posts SET publishing_at=NULL WHERE id=?', p.id);
  try {
    const IG = require('./instagram'), ch = igChannel(p.company_id), media = mediaOf(p.id);
    const why = problem(p, media, ch); if (why) throw new Stop(why);
    const base = (process.env.PUBLIC_URL || '').replace(/\/$/, ''); if (!/^https?:\/\//.test(base)) throw new Stop('O endereço público do servidor não está configurado: a Meta precisa dele para baixar a mídia.');
    const token = IG.tokenOf(ch), ig = encodeURIComponent(ch.phone_number_id);
    const url = m => `${base}/api/public/midia/${m.token}.${EXT[m.mime]}`;
    const POST = (p2, body) => IG.api(p2, token, { method: 'POST', body: JSON.stringify(body) });
    let container = p.ig_container_id;
    if (!container) {
      const cap = p.caption ? p.caption : undefined, s = shape(p, media);
      let body;
      if (s === 'carousel') {
        const children = [];
        for (const m of media) children.push(String((await POST(`/${ig}/media`, { is_carousel_item: true, image_url: url(m) })).id));
        body = { media_type: 'CAROUSEL', children: children.join(','), caption: cap };
      } else if (s === 'story') body = { media_type: 'STORIES', ...(media[0].kind === 'video' ? { video_url: url(media[0]) } : { image_url: url(media[0]) }) };
      else if (s === 'reels') body = { media_type: 'REELS', video_url: url(media[0]), caption: cap, share_to_feed: true };
      else body = { image_url: url(media[0]), caption: cap };
      container = String((await POST(`/${ig}/media`, body)).id || '');
      if (!/^\d{1,40}$/.test(container)) throw new Stop('A Meta não devolveu a publicação preparada.');
      D.run("UPDATE mkt_posts SET ig_container_id=?, publish_state='processing', updated_at=? WHERE id=?", container, D.now(), p.id);
    }
    // vídeo: a Meta processa antes de publicar; enquanto isso, confere de novo no próximo minuto
    const st = await IG.api(`/${encodeURIComponent(container)}?fields=status_code`, token);
    if (st.status_code === 'IN_PROGRESS') { release(); return 'processando'; }
    if (st.status_code && !['FINISHED', 'PUBLISHED'].includes(st.status_code)) {
      D.run('UPDATE mkt_posts SET ig_container_id=NULL WHERE id=?', p.id);
      throw new Stop(st.status_code === 'EXPIRED' ? 'A preparação na Meta venceu (24 horas). Clique em "Tentar de novo".' : 'A Meta não aceitou a mídia (formato, tamanho, duração ou proporção fora do padrão do Instagram).');
    }
    const done = await POST(`/${ig}/media_publish`, { creation_id: container });
    let link = null;
    try { const m = await IG.api(`/${encodeURIComponent(done.id)}?fields=permalink`, token); if (/^https:\/\/(www\.)?instagram\.com\//.test(m.permalink || '')) link = m.permalink; } catch (_) { /* publicado; só sem o link */ }
    D.run("UPDATE mkt_posts SET status='published', published_at=?, published_url=?, publish_state=NULL, publish_error=NULL, publishing_at=NULL, updated_at=? WHERE id=?", D.now(), link, D.now(), p.id);
    audit.log({ companyId: p.company_id, action: 'status_published', entity: 'mkt_post', entityId: p.id, changes: { status: ['scheduled', 'published'], via: 'Instagram (automático)', instagram_id: String(done.id || '') } });
    warn(p, 'Publicado no Instagram', `"${p.title}" saiu no horário agendado.`, 'ok');
    return 'publicada';
  } catch (e) {
    const transient = !(e instanceof Stop) && !(e instanceof HttpError && (e.status === 409 || /recusou/.test(e.message)));
    const attempts = p.publish_attempts + 1, msg = e instanceof Stop ? e.message : transient ? 'Não foi possível falar com o Instagram.' : friendly(e.message);
    if (transient && attempts < 3) { D.run('UPDATE mkt_posts SET publish_attempts=?, publishing_at=NULL WHERE id=?', attempts, p.id); return 'nova tentativa'; }
    D.run("UPDATE mkt_posts SET publish_state='error', publish_error=?, publish_attempts=?, publishing_at=NULL, updated_at=? WHERE id=?", msg.slice(0, 400), attempts, D.now(), p.id);
    audit.log({ companyId: p.company_id, action: 'publish_error', entity: 'mkt_post', entityId: p.id, changes: { motivo: msg.slice(0, 200) } });
    warn(p, 'A publicação não saiu no Instagram', `"${p.title}": ${msg}`, 'err' + attempts);
    return 'erro';
  }
}
// Roda a cada minuto: publicações agendadas para publicar sozinhas cujo horário chegou (e vídeos em processamento)
async function publishDue() {
  if (running) return 'em andamento'; running = true;
  try {
    const out = {};
    for (const r of D.all("SELECT id FROM mkt_posts WHERE status='scheduled' AND auto_publish=1 AND archived_at IS NULL AND planned_at <= ? AND (publish_state IS NULL OR publish_state='processing') ORDER BY planned_at LIMIT 20", localNow())) {
      const k = await publishOne(r.id); out[k] = (out[k] || 0) + 1;
    }
    return Object.entries(out).map(([k, n]) => `${n} ${k}`).join(', ') || 'nada no horário';
  } finally { running = false; }
}

/* ---------- arquivo: envio, leitura e link público ---------- */
function stream(req, res, m, extra = {}) {
  const file = fileOf(m.id); let size; try { size = fs.statSync(file).size; } catch (_) { fail(404, 'Arquivo não encontrado no servidor'); }
  const r = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || ''), base = { ...SECURITY_HEADERS, 'content-type': m.mime, 'accept-ranges': 'bytes', ...extra };
  if (r && (r[1] || r[2])) {
    let start = r[1] ? Number(r[1]) : size - Number(r[2]), end = r[1] && r[2] ? Number(r[2]) : size - 1; end = Math.min(end, size - 1);
    if (start > end || start >= size) { res.writeHead(416, { ...base, 'content-range': `bytes */${size}` }); return res.end(); }
    res.writeHead(206, { ...base, 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': end - start + 1 }); fs.createReadStream(file, { start, end }).pipe(res);
  } else { res.writeHead(200, { ...base, 'content-length': size }); fs.createReadStream(file).pipe(res); }
}
// confere o começo do arquivo: JPEG de verdade ou vídeo MP4/MOV (caixa "ftyp")
function looksRight(m) {
  const fd = fs.openSync(fileOf(m.id), 'r'), b = Buffer.alloc(12);
  try { fs.readSync(fd, b, 0, 12, 0); } finally { fs.closeSync(fd); }
  return m.kind === 'image' ? b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff : b.toString('latin1', 4, 8) === 'ftyp';
}
async function publicApi(req, res, p) {
  const m = /^\/api\/public\/midia\/([a-f0-9]{48})\.(jpg|mp4|mov)$/.exec(p);
  if (!m || !['GET', 'HEAD'].includes(req.method)) return send(res, 404, { erro: 'Não encontrado' });
  const row = D.get("SELECT f.* FROM mkt_post_media f JOIN mkt_posts p ON p.id=f.post_id WHERE f.token=? AND f.archived_at IS NULL AND f.status='ready' AND p.archived_at IS NULL", m[1]);
  if (!row || EXT[row.mime] !== m[2]) return send(res, 404, { erro: 'Não encontrado' });
  try { return stream(req, res, row, { 'cache-control': 'private, max-age=600', 'x-robots-tag': 'noindex' }); } catch (e) { return send(res, e.status || 404, { erro: e.message }); }
}

/* ---------- rotas ---------- */
function register(on) {
  on('GET', '/marketing/posts/:id/media', (ctx, req, P) => { need(ctx, 'marketing.view'); const p = postOf(ctx, P.id); return { rows: mediaOf(p.id).map(pub), max_video: maxVideo(), max_video_label: fmtMB(maxVideo()) }; });
  on('POST', '/marketing/posts/:id/media', async (ctx, req, P) => {
    need(ctx, 'marketing.manage'); const p = postOf(ctx, P.id); editable(p);
    const b = await readJson(req), name = V.str(b.name, { name: 'Nome do arquivo', required: true, max: 160 }), mime = String(b.mime || '').toLowerCase(), size = Number(b.size);
    if (!MIME[mime]) fail(400, 'Envie foto (JPG) ou vídeo (MP4 ou MOV)');
    if (!Number.isInteger(size) || size < 1) fail(400, 'Tamanho do arquivo inválido');
    const kind = MIME[mime], lim = kind === 'image' ? MAX_IMAGE : maxVideo();
    if (size > lim) fail(413, kind === 'image' ? 'A foto pode ter até 8 MB.' : `O vídeo pode ter até ${fmtMB(lim)}. Comprima o vídeo e envie de novo.`);
    if (D.get('SELECT count(*) n FROM mkt_post_media WHERE post_id=? AND archived_at IS NULL', p.id).n >= MAX_FILES) fail(409, `Até ${MAX_FILES} arquivos por publicação`);
    const free = freeBytes(); if (free !== null && free - size < 200 * 1048576) fail(507, `Sem espaço no servidor para este arquivo (livre: ${fmtMB(Math.max(0, free))}).`);
    const id = D.uuid(), t = D.now(); fs.writeFileSync(fileOf(id), Buffer.alloc(0));
    D.run('INSERT INTO mkt_post_media (id, company_id, post_id, kind, name, mime, size, token, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
      id, ctx.company.id, p.id, kind, name, mime, size, crypto.randomBytes(24).toString('hex'), ctx.user.id, t, t);
    LOG(ctx, req, 'media_add', 'mkt_post', p.id, { arquivo: [null, name] }); return { id, chunk: CHUNK, received: 0, size };
  });
  on('GET', '/marketing/media/:mid', (ctx, req, P) => { need(ctx, 'marketing.view'); return { ...pub(mediaRow(ctx, P.mid)), chunk: CHUNK }; });
  // Parte do arquivo: corpo binário com o deslocamento; fora de ordem devolve 409 com o que já chegou
  on('PUT', '/marketing/media/:mid/chunk', async (ctx, req, P) => {
    need(ctx, 'marketing.manage'); const m = mediaRow(ctx, P.mid);
    if (m.status === 'ready') return { received: m.size, size: m.size, status: 'ready' };
    const off = Number(new URL(req.url, 'http://x').searchParams.get('offset'));
    if (off !== m.received) throw new HttpError(409, 'Parte fora de ordem: continue de onde parou', { received: m.received });
    const buf = await new Promise((ok, no) => { const parts = []; let n = 0; req.on('data', c => { n += c.length; if (n > CHUNK * 2) { no(Object.assign(new Error('Parte grande demais'), { status: 413 })); req.destroy(); } else parts.push(c); }); req.on('end', () => ok(Buffer.concat(parts))); req.on('error', no); })
      .catch(e => fail(e.status || 400, e.message));
    if (!buf.length) fail(400, 'Parte vazia'); if (off + buf.length > m.size) fail(400, 'O arquivo enviado é maior que o informado');
    const fd = fs.openSync(fileOf(m.id), 'r+'); try { fs.writeSync(fd, buf, 0, buf.length, off); } finally { fs.closeSync(fd); }
    const end = off + buf.length === m.size;
    const r = D.run('UPDATE mkt_post_media SET received=?, updated_at=? WHERE id=? AND received=?', off + buf.length, D.now(), m.id, off);
    if (!r.changes) throw new HttpError(409, 'Outra parte chegou antes', { received: D.get('SELECT received FROM mkt_post_media WHERE id=?', m.id).received });
    if (end) {
      if (!looksRight(m)) { D.run('UPDATE mkt_post_media SET archived_at=? WHERE id=?', D.now(), m.id); fail(400, m.kind === 'image' ? 'O arquivo não é uma foto JPG válida.' : 'O arquivo não é um vídeo MP4 ou MOV válido.'); }
      D.run("UPDATE mkt_post_media SET status='ready', updated_at=? WHERE id=?", D.now(), m.id); resetPublish(m.post_id);
      LOG(ctx, req, 'media_upload', 'mkt_post', m.post_id, { arquivo: m.name, tamanho: m.size });
    }
    return { received: off + buf.length, size: m.size, status: end ? 'ready' : 'uploading' };
  });
  on('GET', '/marketing/media/:mid/file', (ctx, req, P, res) => {
    need(ctx, 'marketing.view'); const m = mediaRow(ctx, P.mid); if (m.status !== 'ready') fail(409, 'O envio deste arquivo não terminou');
    stream(req, res, m, { 'cache-control': 'private, max-age=3600' });
  });
  on('POST', '/marketing/media/:mid/archive', (ctx, req, P) => {
    need(ctx, 'marketing.manage'); const m = mediaRow(ctx, P.mid); editable(postOf(ctx, m.post_id));
    D.run('UPDATE mkt_post_media SET archived_at=?, updated_at=? WHERE id=?', D.now(), D.now(), m.id); resetPublish(m.post_id);
    LOG(ctx, req, 'media_archive', 'mkt_post', m.post_id, { arquivo: [m.name, null] }); return { ok: true };
  });
  // Publicação que deu erro: confere de novo e publica já (se o horário passou) ou deixa na fila
  on('POST', '/marketing/posts/:id/publish-retry', async (ctx, req, P) => {
    need(ctx, 'marketing.manage'); const p = postOf(ctx, P.id);
    if (p.status !== 'scheduled' || !p.auto_publish) fail(409, 'Só publicações agendadas para publicar sozinhas');
    if (p.publish_state === 'processing') fail(409, 'A Meta está processando esta publicação. Aguarde um instante.');
    assertReady(ctx.company.id, p);
    D.run('UPDATE mkt_posts SET publish_state=NULL, publish_error=NULL, publish_attempts=0, ig_container_id=NULL, publishing_at=NULL, updated_at=? WHERE id=?', D.now(), p.id);
    LOG(ctx, req, 'publish_retry', 'mkt_post', p.id);
    const result = p.planned_at <= localNow() ? await publishOne(p.id) : 'agendada';
    const now = D.get('SELECT status, publish_state, publish_error, published_url FROM mkt_posts WHERE id=?', p.id);
    return { result, ...now };
  });
}

module.exports = { register, publicApi, publishDue, publishOne, assertReady, resetPublish, problem, mediaOf, AUTO_FORMATS };
