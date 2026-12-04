// Ações em massa das listas: validação da seleção e resumo do que foi feito ou pulado.
const { fail } = require('./http');

function ids(v, max = 500) {
  if (!Array.isArray(v) || !v.length) fail(400, 'Selecione ao menos um item');
  if (v.length > max) fail(400, `Selecione no máximo ${max} itens por vez`);
  const out = [...new Set(v.map(x => String(x)))];
  if (out.some(x => !/^[\w-]{1,64}$/.test(x))) fail(400, 'Seleção inválida');
  return out;
}

// Roda fn(id) para cada item; fn devolve true (feito) ou um texto (motivo de ter pulado).
function each(list, fn) {
  const done = [], skipped = [];
  for (const id of list) { const r = fn(id); if (r === true) done.push(id); else skipped.push({ id, reason: r || 'Não foi possível' }); }
  return { done: done.length, skipped };
}

module.exports = { ids, each };
