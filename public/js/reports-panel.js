// Relatórios dentro de cada área (Financeiro, Agenda, PDV, OS, Tarefas, CRM, Marketing): o botão Relatórios da
// página abre este painel só com os relatórios daquela área. Começa no dia de hoje (relatório diário), compara com
// o período anterior e exporta em PDF (impressão) e Excel (.xlsx gerado no navegador). Sem aba própria no menu.
import { get } from './api.js';
import { $, $$, esc, icon, empty, errorBox, skeleton, modal, toast, toastError, opts, fmtDateFull, localToday, printLogo, printFooter } from './ui.js';

const brl = c => (c === null || c === undefined ? '—' : (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
const fmt = (v, type) => (v === null || v === undefined ? '—' : type === 'money' ? brl(v) : type === 'int' ? Number(v).toLocaleString('pt-BR') : type === 'pct' ? `${Number(v).toLocaleString('pt-BR')}%` : String(v));
const PRESETS = [['today', 'Hoje'], ['yesterday', 'Ontem'], ['week', 'Esta semana'], ['month', 'Este mês'], ['last_month', 'Mês passado'], ['30d', 'Últimos 30 dias'], ['year', 'Este ano'], ['custom', 'Personalizado']];
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
function range(p, from, to) {
  const t = localToday(), [y, m] = t.split('-').map(Number);
  if (p === 'today') return [t, t];
  if (p === 'yesterday') { const d = addDays(t, -1); return [d, d]; }
  if (p === 'week') { const wd = (new Date(t + 'T12:00:00Z').getUTCDay() + 6) % 7; return [addDays(t, -wd), t]; }
  if (p === 'last_month') { const a = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 10), b = new Date(Date.UTC(y, m - 1, 0)).toISOString().slice(0, 10); return [a, b]; }
  if (p === '30d') return [addDays(t, -29), t]; if (p === '90d') return [addDays(t, -89), t]; if (p === 'year') return [`${y}-01-01`, t];
  if (p === 'custom' && from && to) return [from, to];
  return [t.slice(0, 8) + '01', t];
}
const delta = (cur, prev, type) => {
  if (prev === null || prev === undefined || type === 'pct') return '';
  if (!prev) return cur ? '<span class="hint"> · novo</span>' : '';
  const d = Math.round((cur - prev) / Math.abs(prev) * 1000) / 10;
  return ` <span class="hint" title="Período anterior: ${esc(fmt(prev, type))}" style="color:var(${d > 0 ? '--success' : d < 0 ? '--destructive' : '--muted-foreground'})">${d > 0 ? '▲' : d < 0 ? '▼' : '='} ${Math.abs(d).toLocaleString('pt-BR')}%</span>`;
};

/* ---------- Excel (.xlsx) sem dependências: planilha simples em um ZIP sem compressão ---------- */
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = b => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function zip(files) {
  const enc = new TextEncoder(), parts = [], central = []; let off = 0;
  for (const [name, text] of files) {
    const n = enc.encode(name), d = enc.encode(text), crc = crc32(d), h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint32(14, crc, true); h.setUint32(18, d.length, true); h.setUint32(22, d.length, true); h.setUint16(26, n.length, true);
    parts.push(new Uint8Array(h.buffer), n, d);
    const c = new DataView(new ArrayBuffer(46)); c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint32(16, crc, true); c.setUint32(20, d.length, true); c.setUint32(24, d.length, true); c.setUint16(28, n.length, true); c.setUint32(42, off, true);
    central.push(new Uint8Array(c.buffer), n); off += 30 + n.length + d.length;
  }
  const size = central.reduce((s, x) => s + x.length, 0), e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, size, true); e.setUint32(16, off, true);
  return new Blob([...parts, ...central, new Uint8Array(e.buffer)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
const x = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const colName = i => { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
function xlsx(title, cols, rows, totals) {
  const cell = (c, r, v, type, bold) => {
    const ref = colName(c) + r, s = bold ? 1 : type === 'money' ? 2 : type === 'pct' ? 3 : 0;
    if (v === null || v === undefined || v === '') return `<c r="${ref}" s="${s}"/>`;
    if (type === 'money') return `<c r="${ref}" s="${bold ? 4 : 2}"><v>${v / 100}</v></c>`;
    if (type === 'int') return `<c r="${ref}" s="${s}"><v>${v}</v></c>`;
    if (type === 'pct') return `<c r="${ref}" s="3"><v>${v / 100}</v></c>`;
    return `<c r="${ref}" s="${s}" t="inlineStr"><is><t>${x(v)}</t></is></c>`;
  };
  const sheetRows = [`<row r="1">${cols.map((c, i) => cell(i, 1, c.label, 'text', true)).join('')}</row>`,
    ...rows.map((r, j) => `<row r="${j + 2}">${cols.map((c, i) => cell(i, j + 2, r[c.k], c.type)).join('')}</row>`),
    `<row r="${rows.length + 2}">${cols.map((c, i) => cell(i, rows.length + 2, i === 0 ? 'Total' : (c.type === 'money' || c.type === 'int') ? totals[c.k] : null, i === 0 ? 'text' : c.type, true)).join('')}</row>`];
  return zip([
    ['[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>'],
    ['_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
    ['xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${x(title.slice(0, 31).replace(/[\\/?*[\]:]/g, ' '))}" sheetId="1" r:id="rId1"/></sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'],
    ['xl/styles.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="&quot;R$&quot; #,##0.00"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="5"><xf/><xf fontId="1" applyFont="1"/><xf numFmtId="164" applyNumberFormat="1"/><xf numFmtId="10" applyNumberFormat="1"/><xf numFmtId="164" fontId="1" applyNumberFormat="1" applyFont="1"/></cellXfs></styleSheet>'],
    ['xl/worksheets/sheet1.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cols>${cols.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${i === 0 ? 34 : 18}" customWidth="1"/>`).join('')}</cols><sheetData>${sheetRows.join('')}</sheetData></worksheet>`],
  ]);
}

function printReport(R, cols, company) {
  const w = window.open('', '_blank'); if (!w) return toastError(new Error('Permita pop-ups para exportar o PDF'));
  w.document.write(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(R.name)}</title><style>body{font:13px/1.5 system-ui,sans-serif;color:#111;margin:32px}h1{font-size:19px;margin:0}.muted{color:#666}
    table{width:100%;border-collapse:collapse;margin-top:16px}th,td{padding:6px 8px;border-bottom:1px solid #ddd;text-align:left}th{font-size:12px;color:#555}td.r,th.r{text-align:right}tfoot td{font-weight:700;border-bottom:0}@media print{body{margin:0}}</style></head><body>
    ${printLogo()}<h1>${esc(R.name)}</h1><div class="muted">${esc(company)} · ${fmtDateFull(R.from)} a ${fmtDateFull(R.to)}${R.prev ? ` · comparado com ${fmtDateFull(R.prev.from)} a ${fmtDateFull(R.prev.to)}` : ''}</div>${R.note ? `<div class="muted">${esc(R.note)}</div>` : ''}
    <table><thead><tr>${cols.map(c => `<th class="${c.type === 'text' ? '' : 'r'}">${esc(c.label)}</th>`).join('')}</tr></thead><tbody>${R.rows.map(r => `<tr>${cols.map(c => `<td class="${c.type === 'text' ? '' : 'r'}">${esc(fmt(r[c.k], c.type))}</td>`).join('')}</tr>`).join('')}</tbody>
    <tfoot><tr>${cols.map((c, i) => `<td class="${i ? 'r' : ''}">${i === 0 ? 'Total' : (c.type === 'money' || c.type === 'int') ? esc(fmt(R.totals[c.k], c.type)) : ''}</td>`).join('')}</tr></tfoot></table>
    <p class="muted" style="margin-top:24px">${printFooter()}</p></body></html>`);
  w.document.close(); w.focus(); setTimeout(() => w.print(), 300);
}

// Abre o painel com os relatórios da área. keys: relatórios da área; title: nome da área (ex.: "Contas a pagar").
export async function openReports({ keys, title, company }) {
  const m = modal({ title: 'Relatórios · ' + title, size: 'lg', body: `<div id="rpW">${skeleton(4)}</div>`, actions: '<button class="btn secondary" data-close>Fechar</button>' });
  const box = $('#rpW', m.el);
  let CAT; try { CAT = await get('/reports/catalog?keys=' + encodeURIComponent(keys.join(','))); } catch (e) { box.innerHTML = errorBox(e, false); return; }
  CAT.reports.sort((a, b) => keys.indexOf(a.key) - keys.indexOf(b.key));   // o relatório principal da aba vem primeiro
  if (!CAT.reports.length) { box.innerHTML = empty('bar-chart', 'Nenhum relatório disponível aqui', 'Os relatórios desta área dependem do módulo ativo e da sua permissão.'); return; }
  const st = { key: CAT.reports[0].key, preset: 'today', from: '', to: '', compare: false };
  async function load() {
    const [f, t] = range(st.preset, st.from, st.to);
    box.innerHTML = `${CAT.reports.length > 1 ? `<div class="seg fin-tabs" style="margin-bottom:12px">${CAT.reports.map(r => `<button type="button" data-rk="${r.key}" class="${r.key === st.key ? 'on' : ''}">${esc(r.name)}</button>`).join('')}</div>` : ''}
      <div class="toolbar" style="flex-wrap:wrap;gap:8px"><select class="select" id="rpP" style="width:auto" aria-label="Período">${opts(PRESETS, st.preset)}</select>
        ${st.preset === 'custom' ? `<label class="fin-inl"><span>De</span><input class="input" type="date" id="rpF" value="${f}"></label><label class="fin-inl"><span>Até</span><input class="input" type="date" id="rpT" value="${t}"></label>` : `<span class="hint">${f === t ? fmtDateFull(f) : `${fmtDateFull(f)} a ${fmtDateFull(t)}`}</span>`}
        <label class="check"><input type="checkbox" id="rpC" ${st.compare ? 'checked' : ''}> Comparar com o período anterior</label><span class="grow"></span>
        <button type="button" class="btn secondary sm" id="rpPdf" disabled>${icon('file-text')}PDF</button><button type="button" class="btn secondary sm" id="rpX" disabled>${icon('download')}Excel</button></div>
      <div id="rpM">${skeleton(4)}</div>`;
    $$('[data-rk]', box).forEach(b => b.onclick = () => { st.key = b.dataset.rk; load(); });
    $('#rpP', box).onchange = e => { st.preset = e.target.value; if (st.preset === 'custom' && !st.from) { st.from = f; st.to = t; } load(); };
    const pf = $('#rpF', box), pt = $('#rpT', box); if (pf) pf.onchange = () => { st.from = pf.value; load(); }; if (pt) pt.onchange = () => { st.to = pt.value; load(); };
    $('#rpC', box).onchange = e => { st.compare = e.target.checked; load(); };
    const M = $('#rpM', box);
    let R; try { R = await get(`/reports/run/${st.key}?from=${f}&to=${t}${st.compare ? '&compare=1' : ''}`); } catch (e) { M.innerHTML = errorBox(e, false); return; }
    const cols = R.cols;
    M.innerHTML = `${R.note ? `<p class="hint" style="margin:0 0 10px">${esc(R.note)}</p>` : ''}${R.prev ? `<p class="hint" style="margin:0 0 8px">Comparando com ${fmtDateFull(R.prev.from)} a ${fmtDateFull(R.prev.to)}.</p>` : ''}
      ${R.rows.length ? `<div class="table-wrap"><table class="t"><thead><tr>${cols.map(c => `<th class="${c.type === 'text' ? '' : 'r'}">${esc(c.label)}</th>`).join('')}</tr></thead><tbody>
        ${R.rows.map(r => `<tr>${cols.map((c, i) => `<td class="${c.type === 'text' ? '' : 'r num'}">${i === 0 ? `<b style="font-weight:550">${esc(fmt(r[c.k], c.type))}</b>` : esc(fmt(r[c.k], c.type))}${R.prev && r.prev && c.type !== 'text' ? delta(r[c.k] || 0, r.prev[c.k], c.type) : ''}</td>`).join('')}</tr>`).join('')}</tbody>
        <tfoot><tr>${cols.map((c, i) => `<td class="${i ? 'r num' : ''}"><b>${i === 0 ? 'Total' : (c.type === 'money' || c.type === 'int') ? esc(fmt(R.totals[c.k], c.type)) : ''}</b>${i && R.prev && (c.type === 'money' || c.type === 'int') ? delta(R.totals[c.k], R.prev.totals[c.k], c.type) : ''}</td>`).join('')}</tr></tfoot></table></div>`
        : empty('bar-chart', st.preset === 'today' ? 'Nada registrado hoje' : 'Sem dados no período', 'Mude o período ou registre movimentações nesta área.')}`;
    const pdf = $('#rpPdf', box), xl = $('#rpX', box);
    pdf.disabled = xl.disabled = !R.rows.length;
    pdf.onclick = () => printReport(R, cols, company || CAT.company);
    xl.onclick = () => { if (!R.rows.length) return toast('Não há dados para exportar', { tone: 'error' }); const a = document.createElement('a'); a.href = URL.createObjectURL(xlsx(R.name, cols, R.rows, R.totals)); a.download = `${R.name.replace(/[^\p{L}\p{N} -]/gu, '').trim()} ${f === t ? f : f + ' a ' + t}.xlsx`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); };
  }
  load();
}
