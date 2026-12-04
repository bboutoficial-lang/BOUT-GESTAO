'use strict';
// Utilitários HTTP compartilhados (sem dependências).

class HttpError extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; }
}
const fail = (status, message, extra) => { throw new HttpError(status, message, extra); };

const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
};

function send(res, status, body, headers = {}) {
  if (res.headersSent) return;
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...SECURITY_HEADERS, ...headers });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
}

// Arquivo para baixar (PDF, CSV): nome sem acentos no cabeçalho e o nome completo codificado (RFC 5987)
function sendFile(res, buf, type, filename) {
  if (res.headersSent) return;
  const ascii = filename.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9._-]+/g, '-');
  res.writeHead(200, { ...SECURITY_HEADERS, 'content-type': type, 'cache-control': 'no-store', 'content-length': buf.length,
    'content-disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}` });
  res.end(buf);
}

function readBody(req, limit = 1.5e6) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > limit) { reject(new HttpError(413, 'Conteúdo muito grande')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}
async function readJson(req, limit) {
  const raw = await readBody(req, limit);
  if (!raw) return {};
  try { const v = JSON.parse(raw); if (v && typeof v === 'object' && !Array.isArray(v)) return v; } catch (_) {}
  fail(400, 'JSON inválido');
}

const cookies = req => Object.fromEntries((req.headers.cookie || '').split(';').map(c => c.trim()).filter(Boolean)
  .map(c => { const i = c.indexOf('='); return [c.slice(0, i), decodeURIComponent(c.slice(i + 1))]; }));
const ipOf = req => String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();

// Limite de requisições em memória (por chave), janela deslizante simples
const buckets = new Map();
function rateLimit(key, max, windowMs) {
  const t = Date.now(); const b = buckets.get(key);
  if (!b || t - b.start > windowMs) { buckets.set(key, { start: t, n: 1 }); return; }
  b.n++;
  if (b.n > max) fail(429, 'Muitas tentativas. Aguarde alguns minutos e tente de novo.');
}
setInterval(() => { const t = Date.now(); for (const [k, b] of buckets) if (t - b.start > 3600e3) buckets.delete(k); }, 600e3).unref();

// Validação simples de entrada
const V = {
  str(v, { name = 'Campo', min = 0, max = 200, required = false } = {}) {
    if (v === undefined || v === null || v === '') { if (required) fail(400, `${name} é obrigatório`); return null; }
    if (typeof v !== 'string' && typeof v !== 'number') fail(400, `${name} inválido`);
    const s = String(v).trim();
    if (required && !s) fail(400, `${name} é obrigatório`);
    if (s.length < min) fail(400, `${name} precisa ter pelo menos ${min} caracteres`);
    if (s.length > max) fail(400, `${name} pode ter no máximo ${max} caracteres`);
    return s || null;
  },
  email(v, required = true) {
    const s = V.str(v, { name: 'E-mail', max: 160, required });
    if (s && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) fail(400, 'Digite um e-mail válido');
    return s ? s.toLowerCase() : null;
  },
  oneOf(v, list, name = 'Valor', fallback) {
    if (v === undefined || v === null || v === '') { if (fallback !== undefined) return fallback; fail(400, `${name} é obrigatório`); }
    if (!list.includes(v)) fail(400, `${name} inválido`);
    return v;
  },
  bool(v) { if (v === undefined || v === null || v === '') return null; return v === true || v === 1 || v === '1' || v === 'true' ? 1 : 0; },
  date(v, name = 'Data') {
    if (v === undefined || v === null || v === '') return null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || isNaN(Date.parse(v + 'T00:00:00Z'))) fail(400, `${name} inválida`);
    return v;
  },
  password(v) {
    if (typeof v !== 'string' || v.length < 8) fail(400, 'A senha precisa ter 8 caracteres ou mais');
    if (v.length > 200) fail(400, 'Senha muito longa');
    return v;
  },
};

module.exports = { HttpError, fail, send, sendFile, readBody, readJson, cookies, ipOf, rateLimit, V, SECURITY_HEADERS };
