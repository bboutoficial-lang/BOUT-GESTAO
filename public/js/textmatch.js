// Busca padrão do BOUT na tela (mesma regra de server/textmatch.js): cada palavra pode ser só o começo ("corte cabe"
// acha "Corte de cabelo", "amor gol g4" acha "Amortecedor Gol G4"), sem acento nem maiúscula; números e códigos valem
// no meio ("99999" acha "(14) 99999-0000"); parecidos: 5+ letras aceitam uma letra errada (8+, duas).
const fold = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const STOP = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'o', 'a', 'os', 'as', 'para', 'pra', 'pro', 'com', 'em', 'no', 'na', 'nos', 'nas']);
const words = s => fold(s).split(/[^a-z0-9]+/).filter(Boolean);
function tokens(q) { const all = words(q); if (all.length < 2) return all; const t = all.filter(w => !STOP.has(w)); return t.length ? t : all; }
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
function hit(t, ws, compact) {
  for (const w of ws) if (w.startsWith(t)) return 2;
  if ((t.length >= 3 || /\d/.test(t)) && compact.includes(t)) return 1;
  if (t.length >= 5 && !/^\d+$/.test(t)) {
    const k = t.length >= 8 ? 2 : 1;
    for (const w of ws) { if (w.length < t.length - k) continue; for (let L = t.length - k; L <= t.length + k; L++) if (L > 0 && L <= w.length && lev(t, w.slice(0, L), k) <= k) return 1; }
  }
  return 0;
}
export function textScore(hay, q) {
  const ts = tokens(q); if (!ts.length) return 1;
  const ws = words(hay), compact = ws.join(''); let s = 0;
  for (const t of ts) { const h = hit(t, ws, compact); if (!h) return 0; s += h; }
  return s;
}
export const textMatch = (hay, q) => textScore(hay, q) > 0;
