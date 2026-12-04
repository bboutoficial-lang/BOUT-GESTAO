'use strict';
// Telas: $() devolve um elemento só e $$() devolve a lista. Usar $(...).forEach quebra o clique sem aviso
// (foi o que travou a escolha de profissão no onboarding). Este teste barra o erro em todo o front.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const files = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(d => d.isDirectory() ? files(path.join(dir, d.name)) : d.name.endsWith('.js') ? [path.join(dir, d.name)] : []);

test('nenhuma tela usa $() como lista (forEach, map, filter, length)', () => {
  const bad = [];
  for (const f of files(path.join(__dirname, '..', 'public', 'js'))) {
    fs.readFileSync(f, 'utf8').split(/\r?\n/).forEach((line, i) => {
      if (/(^|[^$\w])\$\((['"`])[^'"`]*\2(\s*,\s*[\w.]+)?\)\.(forEach|map|filter|length)\b/.test(line)) bad.push(`${path.relative(process.cwd(), f)}:${i + 1}`);
    });
  }
  assert.deepEqual(bad, []);
});
