// Financeiro · lançar contas a pagar direto da NF-e do fornecedor (XML, com as duplicatas/boletos) e do boleto (código
// de barras ou linha digitável). Também os impressos da lista: recibos e contas agrupadas por fornecedor.
import { post } from '../api.js';
import { $, $$, esc, icon, modal, toast, toastError, busy, opts, fmtDateFull, printLogo, printFooter } from '../ui.js';

const brl = c => (c === null || c === undefined ? '—' : (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
const fmtDoc = s => (!s ? '' : s.length === 14 ? s.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') : s.length === 11 ? s.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4') : s);
const readText = file => new Promise((res, rej) => { if (file.size > 2 * 1024 * 1024) return rej(new Error(`${file.name}: maior que 2 MB`)); const r = new FileReader(); r.onerror = () => rej(new Error('Não foi possível ler o arquivo')); r.onload = () => res(String(r.result)); r.readAsText(file); });

/* ---------- NF-e (XML) → contas a pagar ---------- */
export function openNfImport(S, onDone) {
  const cats = S.categories.filter(c => c.kind === 'expense' && !c.archived_at);
  const m = modal({ title: 'Lançar NF do fornecedor', size: 'lg', body: `<div class="stack">
      <label class="fin-drop">${icon('upload')}<span>Escolha o XML da NF-e (um ou vários). Cada duplicata (boleto) da nota vira uma conta a pagar com o vencimento e o valor dela.</span><input type="file" id="nfX" hidden accept=".xml,text/xml,application/xml" multiple></label>
      <div class="form-grid"><label class="field"><span>Categoria</span><select class="select" id="nfC">${opts([['', 'Sem categoria'], ...cats.map(c => [c.id, c.name])], (cats.find(c => /fornecedor|compra|mercadoria|peça|estoque/i.test(c.name)) || {}).id || '')}</select></label>
        <label class="field"><span>Forma de pagamento</span><select class="select" id="nfM">${opts([['', 'Como está na NF'], ...Object.entries(S.methods)], '')}</select></label></div>
      <div id="nfL"></div></div>`,
    actions: '<button class="btn secondary" data-close>Fechar</button><button class="btn primary" id="nfGo" disabled>Lançar em contas a pagar</button>' });
  const L = $('#nfL', m.el), go = $('#nfGo', m.el); let notes = [];
  const draw = () => {
    L.innerHTML = notes.map((n, k) => n.error ? `<div class="callout warning">${icon('alert-triangle')}<span><b>${esc(n.file)}</b>: ${esc(n.error)}</span></div>` : `<section class="card" style="padding:12px">
      <div class="row" style="justify-content:space-between;gap:8px;flex-wrap:wrap"><div><b>NF nº ${esc(n.p.number)}</b>${n.p.series ? ` <span class="hint">série ${esc(n.p.series)}</span>` : ''} <span class="hint">· emitida em ${fmtDateFull(n.p.issue_date)}</span>
        <div>${esc(n.p.supplier.name)} <span class="hint">· ${fmtDoc(n.p.supplier.document)} · ${n.p.supplier_found ? 'fornecedor já cadastrado' : 'fornecedor novo: será cadastrado'}</span></div></div><b class="num">${brl(n.p.total_cents)}</b></div>
      ${n.p.already_imported ? `<div class="callout" style="margin-top:8px">${icon('info')}<span>Esta NF já foi lançada. Nada será duplicado.</span></div>` : ''}
      ${n.p.dest_mismatch ? `<div class="callout warning" style="margin-top:8px">${icon('alert-triangle')}<span>A NF foi emitida para outro CNPJ (${fmtDoc(n.p.dest_document)}). Confira se é da sua empresa.</span></div>` : ''}
      <div class="table-wrap" style="margin-top:8px"><table class="t"><thead><tr><th>Nº documento</th><th>Vencimento</th><th class="r">Valor</th><th></th></tr></thead><tbody>
        ${n.p.parts.map((x, i) => `<tr><td class="num">${esc(x.document)}</td><td><input class="input" type="date" data-dv="${k}|${i}" value="${esc(x.due_date || '')}" ${x.already ? 'disabled' : ''} style="max-width:170px"></td><td class="r num">${brl(x.amount_cents)}</td><td>${x.already ? '<span class="hint">já lançada</span>' : ''}</td></tr>`).join('')}</tbody></table></div>
      ${n.p.needs_due ? '<p class="hint" style="margin:6px 0 0">A NF não traz duplicatas: informe o vencimento da conta.</p>' : ''}
      ${n.p.sum_cents !== n.p.total_cents ? `<p class="hint" style="margin:6px 0 0">As duplicatas somam ${brl(n.p.sum_cents)} (a nota tem ${brl(n.p.total_cents)}): o que vale é o que o fornecedor vai cobrar.</p>` : ''}</section>`).join('');
    $$('[data-dv]', L).forEach(i => i.onchange = () => { const [k, j] = i.dataset.dv.split('|').map(Number); notes[k].p.parts[j].due_date = i.value; });
    go.disabled = !notes.some(n => n.p && !n.p.already_imported);
  };
  $('#nfX', m.el).onchange = async e => {
    notes = [];
    for (const file of [...e.target.files].slice(0, 20)) {
      try { const xml = await readText(file); notes.push({ file: file.name, xml, p: await post('/finance/nfe/preview', { xml }) }); }
      catch (x) { notes.push({ file: file.name, error: x.message }); }
    }
    draw();
  };
  go.onclick = async () => {
    const todo = notes.filter(n => n.p && !n.p.already_imported);
    if (todo.some(n => n.p.parts.some(x => !x.already && !x.due_date))) return toastError(new Error('Informe o vencimento de todas as contas'));
    busy(go, true); let created = 0;
    try {
      for (const n of todo) { const r = await post('/finance/nfe/import', { xml: n.xml, category_id: $('#nfC', m.el).value || null, payment_method: $('#nfM', m.el).value || null, due_dates: n.p.parts.map(x => x.due_date || null), due_date: n.p.parts[0].due_date || null }); created += r.created; }
      m.close(); toast(`${created} conta${created === 1 ? '' : 's'} a pagar lançada${created === 1 ? '' : 's'} da NF`, { tone: 'success' }); onDone && onDone();
    } catch (x) { toastError(x); busy(go, false); }
  };
}

/* ---------- boleto: código de barras / linha digitável ---------- */
export function readBoleto(onFill) {
  const m = modal({ title: 'Ler boleto', size: 'sm', body: `<form id="blF" class="form-grid"><label class="field full"><span>Linha digitável ou código de barras</span><input class="input" name="code" inputmode="numeric" autocomplete="off" placeholder="Digite ou use o leitor de código de barras" style="font-family:var(--font-mono, monospace)"></label>
      <p class="hint full" style="margin:0">O valor e o vencimento são conferidos pelo dígito do boleto. Conta de consumo (água, luz) traz o valor, mas o vencimento você informa.</p></form>`,
    actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" id="blOk">Preencher</button>' });
  const f = $('#blF', m.el); f.code.focus();
  const run = async () => { const btn = $('#blOk', m.el); busy(btn, true); try { const r = await post('/finance/boleto/parse', { code: f.code.value }); m.close(); onFill(r, f.code.value.replace(/\D/g, '')); } catch (x) { toastError(x); busy(btn, false); } };
  $('#blOk', m.el).onclick = run; f.onsubmit = e => { e.preventDefault(); run(); };
}

/* ---------- impressos ---------- */
const page = (title, body) => { const w = window.open('', '_blank'); if (!w) return toastError(new Error('Permita pop-ups para imprimir'));
  w.document.write(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(title)}</title><style>body{font:13px/1.5 system-ui,sans-serif;color:#111;margin:28px}h1{font-size:18px;margin:0 0 12px}h2{font-size:14px;margin:18px 0 6px}table{width:100%;border-collapse:collapse}td,th{border-bottom:1px solid #ddd;padding:5px 4px;text-align:left}.r{text-align:right}.rc{border:1px solid #999;border-radius:6px;padding:16px;margin-bottom:18px;page-break-inside:avoid}.sig{margin-top:40px;border-top:1px solid #333;width:280px;text-align:center;padding-top:4px}footer{margin-top:24px;color:#777;font-size:11px}</style></head><body>${printLogo()}${body}<footer>${printFooter()}</footer></body></html>`);
  w.document.close(); w.focus(); setTimeout(() => w.print(), 300); };
export function printGrouped(rows, inc) {
  const g = new Map(); for (const r of rows) { const k = r.customer || (inc ? 'Sem cliente' : 'Sem fornecedor'); (g.get(k) || g.set(k, []).get(k)).push(r); }
  page(inc ? 'Contas a receber por cliente' : 'Contas a pagar por fornecedor', `<h1>${inc ? 'Contas a receber agrupadas por cliente' : 'Contas a pagar agrupadas por fornecedor'}</h1>${[...g].map(([k, L]) => `<h2>${esc(k)} · ${brl(L.reduce((a, r) => a + r.amount_cents, 0))}</h2>
    <table><thead><tr><th>Histórico</th><th>Nº documento</th><th>Vencimento</th><th class="r">Valor</th></tr></thead><tbody>${L.map(r => `<tr><td>${esc(r.description)}</td><td>${esc(r.document || '')}</td><td>${fmtDateFull(r.due_date)}</td><td class="r">${brl(r.amount_cents)}</td></tr>`).join('')}</tbody></table>`).join('')}
    <h2>Total geral: ${brl(rows.reduce((a, r) => a + r.amount_cents, 0))}</h2>`);
}
export function printReceipts(rows, company) {
  const paid = rows.filter(r => r.paid_date); if (!paid.length) { toast('Recibo só para contas já pagas ou recebidas', { tone: 'error' }); return false; }
  page('Recibos', paid.map(r => `<div class="rc"><h1>Recibo · ${brl(r.amount_cents)}</h1>
    <p>${r.kind === 'income' ? `Recebemos de <b>${esc(r.customer || '________________')}</b>` : `Pagamos a <b>${esc(r.customer || '________________')}</b>`} a importância de <b>${brl(r.amount_cents)}</b>, referente a ${esc(r.description)}${r.document ? ` (doc. ${esc(r.document)})` : ''}, em ${fmtDateFull(r.paid_date)}.</p>
    <p>${esc(company || '')}</p><div class="sig">${r.kind === 'income' ? esc(company || 'Assinatura') : esc(r.customer || 'Assinatura')}</div></div>`).join(''));
  return true;
}
export { page as printPage };
