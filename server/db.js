'use strict';
// Banco de dados: SQLite nativo do Node (node:sqlite), sem dependências externas.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');

const MIGRATIONS_DIR = path.join(__dirname, '..', 'db', 'migrations');

let db = null;
const TM = require('./textmatch');
const fold = s => (s === null || s === undefined ? null : String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase());

function open(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  db = new DatabaseSync(path.join(dataDir, 'bout-one.db'));
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  // bout_fold(texto): minúsculas e sem acento, para buscar "oleo" e achar "Óleo" (o LIKE do SQLite só ignora caixa em ASCII)
  db.function('bout_fold', { deterministic: true }, fold);
  // bout_match(texto, busca): busca padrão do BOUT (começo das palavras, códigos e parecidos) — server/textmatch.js
  db.function('bout_match', { deterministic: true }, (h, q) => (TM.match(h, q) ? 1 : 0));
  migrate();
  return db;
}

function migrate() {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
  const done = new Set(db.prepare('SELECT version FROM schema_migrations').all().map(r => r.version));
  const files = fs.readdirSync(MIGRATIONS_DIR).filter(f => /^\d+_.+\.sql$/.test(f)).sort();
  for (const f of files) {
    const version = f.replace(/\.sql$/, '');
    if (done.has(version)) continue;
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, f), 'utf8');
    // "-- fk-off" na 1ª linha: refaz tabelas com filhos (CHECK novo) sem apagar os filhos; antes de gravar confere
    // que a migration não deixou nenhuma chave estrangeira quebrada a mais do que já havia
    const fkOff = /^-- fk-off/.test(sql), broken = () => db.prepare('PRAGMA foreign_key_check').all().length;
    if (fkOff) db.exec('PRAGMA foreign_keys = OFF');
    try {
      const pre = fkOff ? broken() : 0;
      tx(() => {
        db.exec(sql);
        if (fkOff && broken() > pre) throw new Error(`${version}: chaves estrangeiras quebradas`);
        db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(version, now());
      });
    } finally { if (fkOff) db.exec('PRAGMA foreign_keys = ON'); }
    console.log(`[db] migration aplicada: ${version}`);
  }
}

// Transação simples (SQLite é síncrono aqui, então não há intercalação dentro do mesmo processo).
let depth = 0;
function tx(fn) {
  if (depth > 0) return fn();
  depth++;
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { try { db.exec('ROLLBACK'); } catch (_) {} throw e; }
  finally { depth--; }
}

const now = () => new Date().toISOString();
const uuid = () => crypto.randomUUID();
const get = (sql, ...a) => db.prepare(sql).get(...a) || null;
const all = (sql, ...a) => db.prepare(sql).all(...a);
const run = (sql, ...a) => db.prepare(sql).run(...a);

module.exports = { open, tx, now, uuid, get, all, run, fold, match: TM.match, score: TM.score, matchSql: TM.sql, raw: () => db };
