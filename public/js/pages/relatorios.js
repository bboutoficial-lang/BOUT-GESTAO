// BOUT Reports: relatórios dos módulos ativos (financeiro, comercial, operacional, marketing, por unidade e
// por profissional), com períodos prontos, comparação com o período anterior, escolha de colunas,
// relatórios personalizados salvos e exportação em PDF (impressão) e Excel (.xlsx gerado no navegador).
import { get, post, put } from '../api.js';
import { $, $$, esc, icon, empty, errorBox, skeleton, modal, toast, toastError, busy, opts, badge, fmtDateFull, localToday, confirmDialog } from '../ui.js';

const brl = c => (c === null || c === undefined ? '—' : (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
const fmt = (v, type) => (v === null || v === undefined ? '—' : type === 'money' ? brl(v) : type === 'int' ? Number(v).toLocaleString('pt-BR') : type === 'pct' ? `${Number(v).toLocaleString('pt-BR')}%` : String(v));
const PRESETS = [['month', 'Este mês'], ['last_month', 'Mês passado'], ['30d', 'Últimos 30 dias'], ['90d', 'Últimos 90 dias'], ['year', 'Este ano'], ['custom', 'Personalizado']];
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
function range(p, from, to) {
  const t = localToday(), [y, m] = t.split('-').map(Number);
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
    <h1>${esc(R.name)}</h1><div class="muted">${esc(company)} · ${fmtDateFull(R.from)} a ${fmtDateFull(R.to)}${R.prev ? ` · comparado com ${fmtDateFull(R.prev.from)} a ${fmtDateFull(R.prev.to)}` : ''}</div>${R.note ? `<div class="muted">${esc(R.note)}</div>` : ''}
    <table><thead><tr>${cols.map(c => `<th class="${c.type === 'text' ? '' : 'r'}">${esc(c.label)}</th>`).join('')}</tr></thead><tbody>${R.rows.map(r => `<tr>${cols.map(c => `<td class="${c.type === 'text' ? '' : 'r'}">${esc(fmt(r[c.k], c.type))}</td>`).join('')}</tr>`).join('')}</tbody>
    <tfoot><tr>${cols.map((c, i) => `<td class="${i ? 'r' : ''}">${i === 0 ? 'Total' : (c.type === 'money' || c.type === 'int') ? esc(fmt(R.totals[c.k], c.type)) : ''}</td>`).join('')}</tr></tfoot></table>
    <p class="muted" style="margin-top:24px">Gerado no BOUT Business em ${new Date().toLocaleString('pt-BR')}</p></body></html>`);
  w.document.close(); w.focus(); setTimeout(() => w.print(), 300);
}

export default async function render({ root, query, app, route }) {
  let CAT; try { CAT = await get('/reports/catalog'); } catch (e) { root.innerHTML = errorBox(e, false); return; }
  const st = { key: CAT.reports.some(r => r.key === query.get('r')) ? query.get('r') : (CAT.reports[0] || {}).key, preset: 'month', from: '', to: '', compare: false, cols: null, saved: null };
  root.innerHTML = `<div class="ph"><div><h2>${esc(app.label(route))}</h2><p>Relatórios com os dados reais dos módulos ativos. Compare períodos e exporte em PDF ou Excel.</p></div></div><div id="rpB"></div>`;
  const box = $('#rpB', root);
  if (!CAT.reports.length) { box.innerHTML = empty('bar-chart', 'Nenhum relatório disponível', 'Os relatórios aparecem conforme os módulos ativos (Finance, CRM, Agenda, PDV, OS, Tarefas, Marketing) e as suas permissões.'); return; }
  const groups = [...new Set(CAT.reports.map(r => r.group))];
  function layout() {
    box.innerHTML = `<div style="display:grid;grid-template-columns:minmax(200px,250px) 1fr;gap:16px;align-items:start" class="rp-grid">
      <nav class="card" style="padding:10px">${CAT.saved.length ? `<p class="hint" style="margin:4px 6px"><b>Personalizados</b></p>${CAT.saved.map(s => `<a href="javascript:void 0" class="rp-item ${st.saved && st.saved.id === s.id ? 'on' : ''}" data-sv="${s.id}">${icon('star')}${esc(s.name)}</a>`).join('')}` : ''}
        ${groups.map(g => `<p class="hint" style="margin:10px 6px 4px"><b>${esc(g)}</b></p>${CAT.reports.filter(r => r.group === g).map(r => `<a href="javascript:void 0" class="rp-item ${!st.saved && st.key === r.key ? 'on' : ''}" data-rk="${r.key}">${esc(r.name)}</a>`).join('')}`).join('')}
        ${CAT.unavailable_groups.length ? `<p class="hint" style="margin:12px 6px 4px">Sem acesso agora: ${CAT.unavailable_groups.map(esc).join(', ')} (módulo desligado ou sem permissão).</p>` : ''}</nav>
      <section id="rpM">${skeleton(5)}</section></div>`;
    $$('[data-rk]', box).forEach(a => a.onclick = () => { st.key = a.dataset.rk; st.saved = null; st.cols = null; layout(); });
    $$('[data-sv]', box).forEach(a => a.onclick = () => { const s = CAT.saved.find(x => x.id === a.dataset.sv); st.saved = s; st.key = s.report_key; st.preset = s.params.preset; st.from = s.params.from || ''; st.to = s.params.to || ''; st.compare = !!s.params.compare; st.cols = s.params.cols; layout(); });
    load();
  }
  async function load() {
    const M = $('#rpM', box), [f, t] = range(st.preset, st.from, st.to);
    let R; try { R = await get(`/reports/run/${st.key}?from=${f}&to=${t}${st.compare ? '&compare=1' : ''}`); } catch (e) { M.innerHTML = errorBox(e); const r = $('[data-retry]', M); if (r) r.onclick = load; return; }
    const cols = R.cols.filter((c, i) => i === 0 || !st.cols || st.cols.includes(c.k));
    history.replaceState(null, '', `#/${route.path}?r=${st.key}`);
    M.innerHTML = `<div class="card"><div class="card-h">${icon('bar-chart')}<h3>${esc(st.saved ? st.saved.name : R.name)}</h3>${st.saved ? `<span class="hint">${esc(R.name)}</span>` : ''}</div>
      ${R.note ? `<p class="hint" style="margin:0 0 10px">${esc(R.note)}</p>` : ''}
      <div class="toolbar" style="flex-wrap:wrap;gap:8px"><select class="select" id="rpP" style="width:auto" aria-label="Período">${opts(PRESETS, st.preset)}</select>
        ${st.preset === 'custom' ? `<label class="fin-inl"><span>De</span><input class="input" type="date" id="rpF" value="${f}"></label><label class="fin-inl"><span>Até</span><input class="input" type="date" id="rpT" value="${t}"></label>` : `<span class="hint">${fmtDateFull(f)} a ${fmtDateFull(t)}</span>`}
        <label class="check"><input type="checkbox" id="rpC" ${st.compare ? 'checked' : ''}> Comparar com o período anterior</label><span class="grow"></span>
        <button class="btn secondary sm" id="rpCols">${icon('sliders')}Colunas</button><button class="btn secondary sm" id="rpPdf">${icon('file-text')}PDF</button><button class="btn secondary sm" id="rpX">${icon('upload')}Excel</button>
        ${CAT.can.save ? `<button class="btn primary sm" id="rpS">${icon('star')}${st.saved && st.saved.mine ? 'Atualizar personalizado' : 'Salvar como personalizado'}</button>` : ''}</div>
      ${R.prev ? `<p class="hint" style="margin:0 0 8px">Comparando com ${fmtDateFull(R.prev.from)} a ${fmtDateFull(R.prev.to)}.</p>` : ''}
      ${R.rows.length ? `<div class="table-wrap"><table class="t"><thead><tr>${cols.map(c => `<th class="${c.type === 'text' ? '' : 'r'}">${esc(c.label)}</th>`).join('')}</tr></thead><tbody>
        ${R.rows.map(r => `<tr>${cols.map((c, i) => `<td class="${c.type === 'text' ? '' : 'r num'}">${i === 0 ? `<b style="font-weight:550">${esc(fmt(r[c.k], c.type))}</b>` : esc(fmt(r[c.k], c.type))}${R.prev && r.prev && c.type !== 'text' ? delta(r[c.k] || 0, r.prev[c.k], c.type) : ''}</td>`).join('')}</tr>`).join('')}</tbody>
        <tfoot><tr>${cols.map((c, i) => `<td class="${i ? 'r num' : ''}"><b>${i === 0 ? 'Total' : (c.type === 'money' || c.type === 'int') ? esc(fmt(R.totals[c.k], c.type)) : ''}</b>${i && R.prev && (c.type === 'money' || c.type === 'int') ? delta(R.totals[c.k], R.prev.totals[c.k], c.type) : ''}</td>`).join('')}</tr></tfoot></table></div>`
      : empty('bar-chart', 'Sem dados no período', 'Nada foi registrado neste período. Mude o período ou registre movimentações no módulo de origem.')}
      ${st.saved && st.saved.mine ? '<p style="margin:12px 0 0"><button class="btn ghost sm" id="rpA">' + icon('archive') + 'Arquivar este personalizado</button></p>' : ''}</div>`;
    $('#rpP', M).onchange = e => { st.preset = e.target.value; if (st.preset === 'custom' && !st.from) { st.from = f; st.to = t; } load(); };
    const pf = $('#rpF', M), pt = $('#rpT', M); if (pf) pf.onchange = () => { st.from = pf.value; load(); }; if (pt) pt.onchange = () => { st.to = pt.value; load(); };
    $('#rpC', M).onchange = e => { st.compare = e.target.checked; load(); };
    $('#rpPdf', M).onclick = () => printReport(R, cols, CAT.company);
    $('#rpX', M).onclick = () => { if (!R.rows.length) return toast('Não há dados para exportar', { tone: 'error' }); const a = document.createElement('a'); a.href = URL.createObjectURL(xlsx(R.name, cols, R.rows, R.totals)); a.download = `${R.name.replace(/[^\p{L}\p{N} -]/gu, '').trim()} ${f} a ${t}.xlsx`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 3000); };
    $('#rpCols', M).onclick = () => {
      const m = modal({ title: 'Colunas do relatório', size: 'sm', body: `<div class="stack">${R.cols.map((c, i) => `<label class="check"><input type="checkbox" value="${c.k}" ${i === 0 ? 'checked disabled' : !st.cols || st.cols.includes(c.k) ? 'checked' : ''}> ${esc(c.label)}</label>`).join('')}</div>`, actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn primary" data-ok>Aplicar</button>' });
      $('[data-ok]', m.el).onclick = () => { st.cols = $$('input:checked', m.el).map(i => i.value); m.close(); load(); };
    };
    const sv = $('#rpS', M); if (sv) sv.onclick = () => {
      const upd = st.saved && st.saved.mine;
      const m = modal({ title: upd ? 'Atualizar relatório personalizado' : 'Salvar relatório personalizado', size: 'sm', body: `<form id="svF" class="stack"><label class="field"><span>Nome *</span><input class="input" name="name" maxlength="80" value="${esc(upd ? st.saved.name : R.name)}"></label>
        <label class="check"><input type="checkbox" name="shared" ${!upd || st.saved.shared ? 'checked' : ''}> Visível para a equipe (quem tem acesso a este relatório)</label><p class="hint" style="margin:0">Guarda o relatório, o período (${esc(PRESETS.find(p => p[0] === st.preset)[1].toLowerCase())}), a comparação e as colunas escolhidas.</p></form>`,
        actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn primary" data-ok>Salvar</button>' });
      $('[data-ok]', m.el).onclick = async ev => {
        const btn = ev.currentTarget, g = $('#svF', m.el), b = { name: g.name.value, report_key: st.key, shared: g.shared.checked, params: { preset: st.preset, from: st.from, to: st.to, compare: st.compare, cols: st.cols } };
        busy(btn, true); try { const r = upd ? await put('/reports/saved/' + st.saved.id, b) : await post('/reports/saved', b); m.close(); toast('Relatório salvo', { tone: 'success' }); CAT = await get('/reports/catalog'); st.saved = CAT.saved.find(s => s.id === (upd ? st.saved.id : r.id)) || null; layout(); } catch (x2) { toastError(x2); } finally { busy(btn, false); }
      };
    };
    const ar = $('#rpA', M); if (ar) ar.onclick = async () => { if (!await confirmDialog({ title: 'Arquivar relatório personalizado', message: 'Ele sai da lista. Os dados dos módulos não mudam.', confirm: 'Arquivar' })) return; try { await put('/reports/saved/' + st.saved.id, { archive: true }); CAT = await get('/reports/catalog'); st.saved = null; layout(); } catch (x2) { toastError(x2); } };
  }
  layout();
}
