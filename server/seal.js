'use strict';
// Criptografia de conteúdo sigiloso (AES-256-GCM) com chave derivada de APP_KEY por finalidade.
// Sem APP_KEY (ambiente local), usa uma chave aleatória guardada na pasta de dados.
// IMPORTANTE: trocar a APP_KEY torna o conteúdo já gravado ilegível.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

let BASE = null;
function base() {
  if (BASE) return BASE;
  if (process.env.APP_KEY) return (BASE = Buffer.from(process.env.APP_KEY));
  const dir = process.env.DATA_DIR || path.join(__dirname, '..', 'data'), f = path.join(dir, 'seal.key');
  try { BASE = fs.readFileSync(f); }
  catch (_) { fs.mkdirSync(dir, { recursive: true }); try { fs.writeFileSync(f, crypto.randomBytes(32), { mode: 0o600, flag: 'wx' }); } catch (e) { if (e.code !== 'EEXIST') throw e; } BASE = fs.readFileSync(f); }
  return BASE;
}
// purpose: rótulo da finalidade (ex.: 'bout-legal'); aad: identificador do registro (impede trocar conteúdo entre registros)
function sealer(purpose) {
  let K = null;
  const key = () => K || (K = Buffer.from(crypto.hkdfSync('sha256', base(), purpose, purpose + '-v1', 32)));
  return {
    enc(value, aad) {
      const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key(), iv); c.setAAD(Buffer.from(aad));
      const ct = Buffer.concat([c.update(typeof value === 'string' ? value : JSON.stringify(value), 'utf8'), c.final()]);
      return 'v1.' + Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64');
    },
    dec(s, aad) {
      if (!s) return null;
      try {
        const b = Buffer.from(s.slice(3), 'base64'), d = crypto.createDecipheriv('aes-256-gcm', key(), b.subarray(0, 12)); d.setAAD(Buffer.from(aad)); d.setAuthTag(b.subarray(12, 28));
        return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
      } catch (_) { return null; }
    },
  };
}
module.exports = { sealer };
