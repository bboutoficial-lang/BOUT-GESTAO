'use strict';
// Cópia de segurança consistente do banco (VACUUM INTO) + arquivo das integrações herdadas, com verificação.
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

function backup(dataDir, keep = Math.max(1, parseInt(process.env.BACKUP_KEEP, 10) || 14)) {
  const src = path.join(dataDir, 'bout-one.db');
  if (!fs.existsSync(src)) throw new Error(`Banco não encontrado em ${src}`);
  const dir = path.join(dataDir, 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const out = path.join(dir, `bout-one-${stamp}.db`);
  const db = new DatabaseSync(src);
  try { db.exec(`VACUUM INTO '${out.replace(/'/g, "''")}'`); } finally { db.close(); }
  const legacy = path.join(dataDir, 'db.json');
  if (fs.existsSync(legacy)) fs.copyFileSync(legacy, path.join(dir, `integracoes-${stamp}.json`));
  // Teste de recuperação: a cópia abre, passa na verificação de integridade e tem as tabelas principais
  const check = new DatabaseSync(out, { readOnly: true });
  let companies;
  try {
    const ok = Object.values(check.prepare('PRAGMA integrity_check').get())[0];
    if (ok !== 'ok') throw new Error('Falha na verificação de integridade da cópia');
    companies = check.prepare('SELECT count(*) n FROM companies').get().n;
  } finally { check.close(); }
  const files = fs.readdirSync(dir).filter(f => f.startsWith('bout-one-')).sort();
  for (const f of files.slice(0, Math.max(0, files.length - keep))) {
    fs.rmSync(path.join(dir, f));
    const j = path.join(dir, f.replace('bout-one-', 'integracoes-').replace('.db', '.json'));
    if (fs.existsSync(j)) fs.rmSync(j);
  }
  return { file: out, companies };
}

module.exports = { backup };
