'use strict';
// Financeiro · lançar contas a pagar direto da nota fiscal e do boleto.
// - XML da NF-e do fornecedor: lê emitente (CNPJ), número, emissão e as duplicatas (vencimento e valor de cada boleto).
//   Cada duplicata vira uma conta a pagar ("Ref. a NF nº 017285", documento "017285/02"), com o fornecedor achado pelo
//   CNPJ (ou cadastrado). A mesma NF importada de novo não duplica (chave de acesso + parcela).
// - Código de barras / linha digitável do boleto: valor e vencimento conferidos pelo dígito verificador.
// Leitura feita aqui, sem serviço externo e sem IA.
const D = require('./db');
const { fail, readJson, ipOf, V } = require('./http');
const { need } = require('./access');
const audit = require('./audit');

const METHODS = ['pix', 'boleto', 'cash', 'credit_card', 'debit_card', 'transfer', 'check', 'other'];
const digits = v => String(v ?? '').replace(/\D/g, '');
const dec = s => String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (m, n) => String.fromCharCode(Number(n))).replace(/&amp;/g, '&');
const re = tag => new RegExp(`<(?:\\w+:)?${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:\\w+:)?${tag}>`, 'g');
const block = (x, tag) => { if (!x) return null; const m = re(tag).exec(x); return m ? m[1] : null; };
const blocks = (x, tag) => (x ? [...x.matchAll(re(tag))].map(m => m[1]) : []);
const val = (x, tag) => { const b = block(x, tag); return b === null ? null : dec(b.trim()); };
const cents = (v, name) => { const n = Number(String(v ?? '').replace(',', '.')); if (!Number.isFinite(n) || n <= 0 || n > 1e9) fail(400, `${name} inválido na NF`); return Math.round(n * 100); };
const dateOf = v => { const s = String(v || '').slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null; };
const TZ = -3 * 36e5;
const today = () => new Date(Date.now() + TZ).toISOString().slice(0, 10);

/* ---------- NF-e ---------- */
function parseNfe(xml) {
  const x = String(xml || '');
  if (x.length > 2e6) fail(413, 'XML grande demais (máximo 2 MB)');
  const inf = block(x, 'infNFe'); if (!inf) fail(400, 'Este arquivo não é o XML de uma NF-e (procure o arquivo .xml que o fornecedor enviou)');
  const chave = ((/<(?:\w+:)?infNFe[^>]*\sId="NFe(\d{44})"/.exec(x) || [])[1]) || digits(val(x, 'chNFe')).slice(0, 44);
  if (!/^\d{44}$/.test(chave)) fail(400, 'Chave de acesso da NF-e não encontrada no XML');
  const ide = block(inf, 'ide'), emit = block(inf, 'emit'), dest = block(inf, 'dest'), ender = block(emit, 'enderEmit');
  const nNF = digits(val(ide, 'nNF')); if (!nNF) fail(400, 'Número da NF não encontrado no XML');
  const issue = dateOf(val(ide, 'dhEmi') || val(ide, 'dEmi')); if (!issue) fail(400, 'Data de emissão não encontrada no XML');
  const cnpj = digits(val(emit, 'CNPJ') || val(emit, 'CPF')); if (![11, 14].includes(cnpj.length)) fail(400, 'CNPJ do fornecedor não encontrado no XML');
  const total = cents(val(block(inf, 'ICMSTot'), 'vNF') || val(inf, 'vNF'), 'Valor total');
  const dups = blocks(block(inf, 'cobr'), 'dup').map((d, i) => ({ number: val(d, 'nDup') || String(i + 1).padStart(3, '0'), due_date: dateOf(val(d, 'dVenc')), amount_cents: cents(val(d, 'vDup'), 'Valor da duplicata') }));
  if (dups.some(d => !d.due_date)) fail(400, 'Duplicata sem vencimento no XML');
  const tPag = blocks(block(inf, 'pag'), 'detPag').map(p => val(p, 'tPag'));
  return { chave, number: nNF, series: val(ide, 'serie'), issue_date: issue, total_cents: total,
    supplier: { document: cnpj, name: (val(emit, 'xNome') || 'Fornecedor').slice(0, 120), trade_name: val(emit, 'xFant'), city: val(ender, 'xMun'), state: (val(ender, 'UF') || '').slice(0, 2) || null,
      zip: digits(val(ender, 'CEP')).slice(0, 8) || null, phone: digits(val(ender, 'fone')).slice(0, 20) || null, street: val(ender, 'xLgr'), number: val(ender, 'nro'), district: val(ender, 'xBairro') },
    dest_document: digits(val(dest, 'CNPJ') || val(dest, 'CPF')), duplicates: dups, boleto: tPag.includes('15') || !!dups.length };
}
function parseItems(xml) {
  const inf = block(String(xml || ''), 'infNFe'); if (!inf) fail(400, 'Este arquivo não é o XML de uma NF-e');
  return blocks(inf, 'det').map((d, i) => { const p = block(d, 'prod') || '';
    const q = Number(String(val(p, 'qCom') || '0').replace(',', '.')), vProd = Number(String(val(p, 'vProd') || '0').replace(',', '.')), vDesc = Number(String(val(p, 'vDesc') || '0').replace(',', '.'));
    if (!(q > 0)) fail(400, `Item ${i + 1} da NF sem quantidade`);
    const qty_m = Math.round(q * 1000), total = Math.max(0, Math.round((vProd - vDesc) * 100)), ean = digits(val(p, 'cEAN'));
    return { position: i + 1, supplier_code: (val(p, 'cProd') || '').slice(0, 60) || null, ean: /^\d{8,14}$/.test(ean) ? ean : null, description: (val(p, 'xProd') || `Item ${i + 1}`).slice(0, 160),
      ncm: digits(val(p, 'NCM')).slice(0, 8) || null, cfop: digits(val(p, 'CFOP')).slice(0, 4) || null, unit: (val(p, 'uCom') || 'UN').toUpperCase().slice(0, 6), qty_m, total_cents: total, unit_cost_cents: Math.round(total * 1000 / qty_m) };
  });
}
function companyDocs(cid) {
  const out = new Set(); const bp = D.get('SELECT cpf_cnpj FROM billing_profiles WHERE company_id=?', cid); if (bp && bp.cpf_cnpj) out.add(digits(bp.cpf_cnpj));
  const fs = D.get('SELECT emitter_json FROM fiscal_settings WHERE company_id=?', cid); if (fs) { try { const e = JSON.parse(fs.emitter_json); if (e.cnpj) out.add(digits(e.cnpj)); } catch (_) {} }
  return out;
}
const supplierByDoc = (cid, doc) => D.get("SELECT id, name FROM customers WHERE company_id=? AND replace(replace(replace(replace(COALESCE(document,''),'.',''),'-',''),'/',''),' ','')=? ORDER BY archived_at IS NOT NULL, created_at LIMIT 1", cid, doc);
const docNo = (n, i) => `${n.padStart(6, '0')}/${String(i + 1).padStart(2, '0')}`;

function preview(ctx, xml) {
  const n = parseNfe(xml), cid = ctx.company.id, sup = supplierByDoc(cid, n.supplier.document), mine = companyDocs(cid);
  const done = D.all('SELECT import_key FROM fin_entries WHERE company_id=? AND import_key LIKE ?', cid, `nfe:${n.chave}:%`).map(r => r.import_key);
  const parts = (n.duplicates.length ? n.duplicates : [{ number: '001', due_date: null, amount_cents: n.total_cents }]).map((d, i) => ({ ...d, index: i + 1, document: docNo(n.number, i), already: done.includes(`nfe:${n.chave}:${i + 1}`) }));
  return { ...n, parts, supplier_id: sup ? sup.id : null, supplier_found: sup ? sup.name : null, needs_due: !n.duplicates.length,
    dest_mismatch: !!(n.dest_document && mine.size && !mine.has(n.dest_document)), already_imported: parts.every(p => p.already), sum_cents: parts.reduce((a, p) => a + p.amount_cents, 0) };
}

/* ---------- boleto ---------- */
function mod10(s) { let sum = 0, w = 2; for (let i = s.length - 1; i >= 0; i--) { let p = Number(s[i]) * w; if (p > 9) p = Math.floor(p / 10) + (p % 10); sum += p; w = w === 2 ? 1 : 2; } const r = (10 - (sum % 10)) % 10; return r; }
function mod11Bank(s) { let sum = 0, w = 2; for (let i = s.length - 1; i >= 0; i--) { sum += Number(s[i]) * w; w = w === 9 ? 2 : w + 1; } const r = 11 - (sum % 11); return r === 0 || r === 10 || r === 11 ? 1 : r; }
function dueFromFactor(f) {
  if (!f) return null;
  const a = new Date(Date.UTC(1997, 9, 7) + f * 864e5), b = f >= 1000 ? new Date(Date.UTC(2025, 1, 22) + (f - 1000) * 864e5) : null;
  const now = Date.now(); const pick = !b ? a : Math.abs(b - now) < Math.abs(a - now) ? b : a;   // fator recomeçou em 22/02/2025
  return pick.toISOString().slice(0, 10);
}
function parseBoleto(raw) {
  const d = digits(raw);
  if (d.length === 47 || d.length === 44 && d[0] !== '8') {
    const bar = d.length === 44 ? d : d.slice(0, 4) + d[32] + d.slice(33, 47) + d.slice(4, 9) + d.slice(10, 20) + d.slice(21, 31);
    if (d.length === 47) { const c = [d.slice(0, 9), d.slice(10, 20), d.slice(21, 31)], v = [d[9], d[20], d[31]]; if (c.some((x, i) => String(mod10(x)) !== v[i])) fail(400, 'Linha digitável com dígito errado: confira os números'); }
    if (String(mod11Bank(bar.slice(0, 4) + bar.slice(5))) !== bar[4]) fail(400, 'Código do boleto inválido: confira os números');
    const value = Number(bar.slice(9, 19)), factor = Number(bar.slice(5, 9));
    return { kind: 'bank', bank_code: bar.slice(0, 3), barcode: bar, value_cents: value || null, due_date: dueFromFactor(factor) };
  }
  if ((d.length === 48 || d.length === 44) && d[0] === '8') {
    const bar = d.length === 44 ? d : [0, 12, 24, 36].map(i => d.slice(i, i + 11)).join('');
    const real = ['6', '8'].includes(bar[2]);
    return { kind: 'utility', bank_code: null, barcode: bar, value_cents: real ? Number(bar.slice(4, 15)) || null : null, due_date: null };
  }
  fail(400, 'Digite os 47 números da linha digitável (ou os 48 de conta de consumo)');
}

function register(on) {
  on('POST', '/finance/nfe/preview', async (ctx, req) => { need(ctx, 'finance.manage'); const b = await readJson(req, 2.5e6); return preview(ctx, b.xml); });
  on('POST', '/finance/nfe/import', async (ctx, req) => { need(ctx, 'finance.manage'); const b = await readJson(req, 2.5e6); return importPayables(ctx, req, b.xml, b); });
  on('POST', '/finance/boleto/parse', async (ctx, req) => { need(ctx, 'finance.manage'); const b = await readJson(req); return parseBoleto(b.code); });
}

// Duplicatas da NF → contas a pagar (rota do Financeiro e NF de entrada do Estoque)
function importPayables(ctx, req, xml, b = {}) {
    const cid = ctx.company.id, p = preview(ctx, xml), t = D.now();
    const cat = b.category_id ? (D.get("SELECT id FROM fin_categories WHERE id=? AND company_id=? AND kind='expense'", b.category_id, cid) || fail(400, 'Categoria inválida')).id : null;
    const method = b.payment_method ? V.oneOf(b.payment_method, METHODS, 'Forma de pagamento') : (p.boleto ? 'boleto' : null);
    const parts = p.parts.map(x => ({ ...x }));
    if (p.needs_due) { const due = V.date(b.due_date, 'Vencimento'); if (!due) fail(400, 'A NF não traz duplicatas: informe o vencimento'); parts[0].due_date = due; }
    if (Array.isArray(b.due_dates)) b.due_dates.forEach((v, i) => { const dd = V.date(v, 'Vencimento'); if (dd && parts[i]) parts[i].due_date = dd; });   // vencimento ajustado na prévia
    let supplier = p.supplier_id, created = 0, skipped = 0; const ids = [];
    if (b.customer_id) supplier = (D.get('SELECT id FROM customers WHERE id=? AND company_id=?', b.customer_id, cid) || fail(400, 'Fornecedor inválido')).id;
    require('./finance').ensureSetup(ctx);
    const group = parts.length > 1 ? D.uuid() : null;
    D.tx(() => {
      if (!supplier) { const s = p.supplier; supplier = D.uuid();
        D.run('INSERT INTO customers (id, company_id, kind, name, document, phone, city, state, zip, street, number, district, notes, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
          supplier, cid, s.document.length === 14 ? 'pj' : 'pf', s.name, s.document, s.phone, s.city ? s.city.slice(0, 80) : null, s.state, s.zip && s.zip.length === 8 ? s.zip : null, s.street ? s.street.slice(0, 160) : null, s.number ? s.number.slice(0, 20) : null, s.district ? s.district.slice(0, 80) : null,
          'Cadastrado pela importação da NF-e (fornecedor)', ctx.user.id, t, t); }
      parts.forEach((x, i) => {
        const key = `nfe:${p.chave}:${i + 1}`;
        if (D.get('SELECT 1 FROM fin_entries WHERE company_id=? AND import_key=?', cid, key)) { skipped++; return; }
        const id = D.uuid();
        D.run(`INSERT INTO fin_entries (id, company_id, kind, description, amount_cents, due_date, competence_date, issue_date, payment_method, category_id, customer_id, document, notes, group_id, group_kind, group_index, group_total, import_key, created_by, created_at, updated_at)
          VALUES (?,?, 'expense', ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, id, cid, `Ref. a NF nº ${p.number.padStart(6, '0')}`, x.amount_cents, x.due_date, p.issue_date, p.issue_date, method, cat, supplier, x.document,
          `NF-e ${p.number}${p.series ? ' série ' + p.series : ''} · ${p.supplier.name} · chave ${p.chave}${parts.length > 1 ? ` · duplicata ${x.number} (${i + 1}/${parts.length})` : ''}`.slice(0, 2000),
          group, group ? 'installment' : null, group ? i + 1 : null, group ? parts.length : null, key, ctx.user.id, t, t);
        ids.push(id); created++;
      });
    });
    audit.log({ companyId: cid, userId: ctx.user.id, action: 'import_nfe', entity: 'fin_entry', entityId: ids[0] || null, changes: { nf: [null, p.number], fornecedor: [null, p.supplier.name], parcelas: [null, created], valor: [null, p.sum_cents] }, ip: ipOf(req) });
    return { created, skipped, ids, supplier_id: supplier };
}

module.exports = { register, parseNfe, parseItems, parseBoleto, importPayables };
