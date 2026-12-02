'use strict';
// Captcha próprio (sem serviço externo): uma conta simples desenhada em SVG com ruído.
// O desafio é assinado com HMAC (sem guardar estado), expira em 10 minutos e só pode ser usado uma vez.
const crypto = require('crypto');

const SECRET = process.env.APP_KEY || crypto.randomBytes(32).toString('hex');
const TTL = 10 * 6e4;
const used = new Map(); // nonce -> expiração (uso único)
const enabled = () => process.env.CAPTCHA !== 'off';

const sign = (answer, exp, nonce) => crypto.createHmac('sha256', SECRET).update(`captcha.${answer}.${exp}.${nonce}`).digest('base64url');
const rnd = (a, b) => a + crypto.randomInt(b - a + 1);

function svg(text) {
  const W = 180, H = 56;
  let out = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">`;
  for (let i = 0; i < 6; i++) out += `<path d="M${rnd(0, W)} ${rnd(0, H)} Q${rnd(0, W)} ${rnd(0, H)} ${rnd(0, W)} ${rnd(0, H)}" stroke="hsl(${rnd(0, 360)},60%,60%)" stroke-opacity=".45" stroke-width="${rnd(1, 2)}" fill="none"/>`;
  [...text].forEach((ch, i) => {
    const x = 16 + i * 21, y = rnd(34, 42);
    out += `<text x="${x}" y="${y}" transform="rotate(${rnd(-18, 18)} ${x} ${y})" font-family="monospace" font-size="${rnd(24, 30)}" font-weight="700" fill="hsl(${rnd(40, 60)},100%,${rnd(55, 75)}%)">${ch}</text>`;
  });
  for (let i = 0; i < 30; i++) out += `<circle cx="${rnd(0, W)}" cy="${rnd(0, H)}" r="1" fill="#fff" fill-opacity=".35"/>`;
  return out + '</svg>';
}

function issue() {
  const a = rnd(2, 9), b = rnd(10, 30), plus = crypto.randomInt(2) === 0;
  const x = b, y = a;
  const answer = plus ? x + y : x - y;
  const exp = Date.now() + TTL, nonce = crypto.randomBytes(9).toString('base64url');
  const token = `${exp}.${nonce}.${sign(answer, exp, nonce)}`;
  return { token, image: 'data:image/svg+xml;base64,' + Buffer.from(svg(`${x}${plus ? '+' : '-'}${y}=?`)).toString('base64') };
}

// Retorna true se a resposta está certa. Consome o desafio (certo ou errado), para não permitir tentativas repetidas.
function check(token, answer) {
  if (!enabled()) return true;
  const [exp, nonce, sig] = String(token || '').split('.');
  if (!exp || !nonce || !sig || Number(exp) < Date.now() || used.has(nonce)) return false;
  used.set(nonce, Number(exp));
  for (const [n, e] of used) if (e < Date.now()) used.delete(n);
  const n = String(answer || '').trim();
  if (!/^-?\d{1,3}$/.test(n)) return false;
  const good = sign(Number(n), exp, nonce);
  return good.length === sig.length && crypto.timingSafeEqual(Buffer.from(good), Buffer.from(sig));
}

module.exports = { issue, check, enabled };
