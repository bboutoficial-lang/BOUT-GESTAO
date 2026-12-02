'use strict';
// Registro de alterações (auditoria). Nunca guarda senhas, tokens ou segredos.
const D = require('./db');

const HIDDEN = /password|salt|secret|token|logo_data|icon_data|photo_data/i;
function diff(before, after) {
  const out = {};
  for (const k of Object.keys(after || {})) {
    if (HIDDEN.test(k)) continue;
    const a = before ? before[k] : undefined, b = after[k];
    if (JSON.stringify(a) !== JSON.stringify(b)) out[k] = before ? [a ?? null, b ?? null] : b;
  }
  return out;
}

function log({ companyId = null, userId = null, action, entity, entityId = null, changes = null, ip = null }) {
  D.run('INSERT INTO audit_logs (company_id, user_id, action, entity, entity_id, changes_json, ip, created_at) VALUES (?,?,?,?,?,?,?,?)',
    companyId, userId, action, entity, entityId, changes && Object.keys(changes).length ? JSON.stringify(changes) : null, ip, D.now());
}

module.exports = { log, diff };
