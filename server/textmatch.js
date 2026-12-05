'use strict';
// Busca padrão do BOUT (todas as profissões e abas com pesquisa). Mesma regra em public/js/textmatch.js.
// - cada palavra digitada pode ser só o começo de uma palavra do texto: "amor gol g4" acha "Amortecedor Gol G4",
//   "past fre" acha "Pastilha de freio"; sem diferença de acento e maiúscula;
// - números e códigos valem também no meio, sem pontuação: "5w30" acha "5W-30", "99999" acha "(14) 99999-0000";
// - parecidos: palavra de 5 letras ou mais aceita uma letra trocada, faltando ou sobrando ("amortecdor"); de 8 ou
//   mais, até duas;
// - "de", "da", "pra"... são ignorados quando há outras palavras.
const fold = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const STOP = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'o', 'a', 'os', 'as', 'para', 'pra', 'pro', 'com', 'em', 'no', 'na', 'nos', 'nas']);
const words = s => fold(s).split(/[^a-z0-9]+/).filter(Boolean);

function tokens(q) {
  const all = words(q); if (all.length < 2) return all;
  const t = all.filter(w => !STOP.has(w)); return t.length ? t : all;
}
// distância de edição com teto (para no meio quando passa do limite)
function lev(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]; let best = i;
    for (let j = 1; j <= b.length; j++) { cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); if (cur[j] < best) best = cur[j]; }
    if (best > max) return max + 1; prev = cur;
  }
  return prev[b.length];
}
// 2 = começo de palavra, 1 = no meio (números/códigos) ou parecido, 0 = não achou
function hit(t, ws, compact) {
  for (const w of ws) if (w.startsWith(t)) return 2;
  if ((t.length >= 3 || /\d/.test(t)) && compact.includes(t)) return 1;
  if (t.length >= 5 && !/^\d+$/.test(t)) {
    const k = t.length >= 8 ? 2 : 1;
    for (const w of ws) { if (w.length < t.length - k) continue; for (let L = t.length - k; L <= t.length + k; L++) if (L > 0 && L <= w.length && lev(t, w.slice(0, L), k) <= k) return 1; }
  }
  return 0;
}
// pontuação: 0 = não serve; maior = mais certo (para ordenar)
function score(hay, q) {
  const ts = tokens(q); if (!ts.length) return 1;
  const ws = words(hay), compact = ws.join(''); let s = 0;
  for (const t of ts) { const h = hit(t, ws, compact); if (!h) return 0; s += h; }
  return s;
}
const match = (hay, q) => score(hay, q) > 0;
// trecho SQL: bout_match(col1 || ' ' || col2 ..., ?) — passe o termo digitado como argumento
const sql = (...cols) => `bout_match(${cols.map(c => `COALESCE(${c},'')`).join(" || ' ' || ")}, ?)`;

module.exports = { fold, words, tokens, score, match, sql, lev };
