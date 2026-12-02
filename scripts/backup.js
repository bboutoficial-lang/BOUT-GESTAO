'use strict';
// Uso: npm run backup  (mantém as BACKUP_KEEP cópias mais recentes em DATA_DIR/backups; padrão 14)
const path = require('path');
const { backup } = require('../server/backup');
try {
  const r = backup(process.env.DATA_DIR || path.join(__dirname, '..', 'data'));
  console.log(`Cópia criada e verificada: ${r.file} (${r.companies} empresa(s))`);
} catch (e) { console.error(e.message); process.exit(1); }
