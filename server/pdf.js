'use strict';
// Gerador de PDF de texto, sem dependências: A4, fonte Courier (largura fixa, quebra de linha exata), acentos do
// português pela codificação WinAnsi, rodapé "Página N de M". Antes de emitir, prepare() devolve a prévia: linhas,
// páginas e avisos (caracteres que não existem na fonte, palavras longas quebradas) para validar textos longos.
const W = 595, H = 842, M = 50, SIZE = 10, LEAD = 13, COLS = Math.floor((W - 2 * M) / (SIZE * 0.6)), ROWS = Math.floor((H - 2 * M - 20) / LEAD);
// caracteres do Windows-1252 fora do Latin-1 (aspas curvas, travessão, reticências…)
const CP1252 = { 0x20AC: 0x80, 0x201A: 0x82, 0x0192: 0x83, 0x201E: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87, 0x02C6: 0x88, 0x2030: 0x89, 0x0160: 0x8A, 0x2039: 0x8B, 0x0152: 0x8C,
  0x017D: 0x8E, 0x2018: 0x91, 0x2019: 0x92, 0x201C: 0x93, 0x201D: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x02DC: 0x98, 0x2122: 0x99, 0x0161: 0x9A, 0x203A: 0x9B, 0x0153: 0x9C, 0x017E: 0x9E, 0x0178: 0x9F };
const byte = ch => { const c = ch.codePointAt(0); if (c === 9) return 32; if ((c >= 32 && c < 127) || (c >= 0xA0 && c <= 0xFF)) return c; return CP1252[c] || null; };

// Quebra o texto em linhas de no máximo COLS caracteres (por palavra; palavra maior que a linha é cortada)
function wrap(text, indent = 0) {
  const out = [], width = COLS - indent; let cut = 0;
  for (const para of String(text ?? '').replace(/\r\n?/g, '\n').split('\n')) {
    let line = '';
    for (let word of para.split(/ +/)) {
      while ([...word].length > width) { if (line) { out.push(line); line = ''; } const w = [...word]; out.push(w.slice(0, width).join('')); word = w.slice(width).join(''); cut++; }
      if (!line) line = word; else if ([...line].length + 1 + [...word].length <= width) line += ' ' + word; else { out.push(line); line = word; }
    }
    out.push(line);
  }
  return { lines: out.map(l => ' '.repeat(indent) + l), cut };
}

// blocks: [{ text, bold?, indent?, gap?, keep? }] → prévia com linhas, páginas e avisos
function prepare(blocks) {
  const lines = []; let unsupported = 0, cut = 0; const bad = new Set();
  for (const b of blocks) {
    if (b.gap) lines.push({ text: '' });
    const w = wrap(b.text, b.indent || 0); cut += w.cut;
    for (const l of w.lines) { for (const ch of l) if (byte(ch) === null) { unsupported++; bad.add(ch); } lines.push({ text: l, bold: !!b.bold }); }
  }
  const pages = Math.max(1, Math.ceil(lines.length / ROWS)), warnings = [];
  if (unsupported) warnings.push(`${unsupported} caractere(s) sem equivalente na fonte do PDF (${[...bad].slice(0, 8).join(' ')}) serão trocados por "?"`);
  if (cut) warnings.push(`${cut} palavra(s) maiores que a linha foram quebradas`);
  return { lines, pages, lines_count: lines.length, per_page: ROWS, cols: COLS, warnings };
}

const enc = s => { let o = ''; for (const ch of s) { const b = byte(ch); const c = b === null ? 63 : b; o += c === 40 || c === 41 || c === 92 ? '\\' + String.fromCharCode(c) : c < 32 || c > 126 ? '\\' + c.toString(8).padStart(3, '0') : String.fromCharCode(c); } return o; };

// Monta o PDF (objetos sem compressão: o texto fica legível para conferência e testes)
function render(prep, { title = '', footer = '' } = {}) {
  const pages = [], L = prep.lines;
  for (let p = 0; p < prep.pages; p++) {
    let s = 'BT\n';
    L.slice(p * ROWS, (p + 1) * ROWS).forEach((l, i) => { s += `/${l.bold ? 'F2' : 'F1'} ${SIZE} Tf 1 0 0 1 ${M} ${H - M - SIZE - i * LEAD} Tm (${enc(l.text)}) Tj\n`; });
    const foot = `${footer ? footer + ' · ' : ''}Página ${p + 1} de ${prep.pages}`;
    s += `/F1 8 Tf 1 0 0 1 ${M} ${M - 10} Tm (${enc(foot)}) Tj\nET`;
    pages.push(s);
  }
  const objs = [];                                   // índice + 1 = número do objeto
  const add = s => { objs.push(s); return objs.length; };
  const cat = add(''), tree = add(''), f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>'), f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold /Encoding /WinAnsiEncoding >>');
  const info = add(`<< /Title (${enc(title)}) /Producer (BOUT Business) >>`), kids = [];
  for (const s of pages) {
    const body = Buffer.from(s, 'latin1'), c = add(`<< /Length ${body.length} >>\nstream\n${s}\nendstream`);
    kids.push(add(`<< /Type /Page /Parent ${tree} 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${c} 0 R >>`));
  }
  objs[cat - 1] = `<< /Type /Catalog /Pages ${tree} 0 R >>`;
  objs[tree - 1] = `<< /Type /Pages /Kids [${kids.map(k => k + ' 0 R').join(' ')}] /Count ${kids.length} >>`;
  let out = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n'; const offs = [];
  objs.forEach((o, i) => { offs.push(Buffer.byteLength(out, 'latin1')); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${objs.length + 1} /Root ${cat} 0 R /Info ${info} 0 R >>\nstartxref\n${x}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

// Lê de volta as linhas de texto de um PDF gerado aqui (conferência de primeira/última linha nos testes)
function textOf(buf) {
  const s = buf.toString('latin1'), out = [];
  for (const m of s.matchAll(/\((?:[^()\\]|\\.)*\) Tj/g)) {
    const raw = m[0].slice(1, -4).replace(/\\([0-7]{3}|.)/g, (_, e) => e.length === 3 ? String.fromCharCode(parseInt(e, 8)) : e);
    out.push(Buffer.from(raw, 'latin1').toString('latin1').replace(/[\x80-\x9F]/g, c => { const k = Object.keys(CP1252).find(k => CP1252[k] === c.charCodeAt(0)); return k ? String.fromCodePoint(Number(k)) : c; }));
  }
  return out;
}

module.exports = { prepare, render, textOf, wrap, COLS, ROWS };
