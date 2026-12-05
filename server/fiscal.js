'use strict';
// BOUT Fiscal: NF-e, NFC-e e NFS-e por um emissor autorizado (Focus NFe, API v2). Cada empresa usa a própria conta
// da Focus NFe: o certificado digital A1 e o CSC (NFC-e) ficam cadastrados no painel da Focus; aqui ficam o token
// (colado pelo usuário e guardado criptografado), os dados do emitente e os padrões fiscais.
// Fluxo: a nota é gravada como "em processamento" ANTES do envio (referência única), enviada à Focus e atualizada com a
// resposta. NF-e e NFS-e são assíncronas: a situação final vem pela consulta (botão "Atualizar" e rotina a cada 10 min).
// Nada é simulado: sem token conectado, nada é enviado e a tela diz o que falta. Homologação é o ambiente padrão.
// FOCUS_URL_HOMOLOGACAO / FOCUS_URL_PRODUCAO (opcionais, testes) trocam a base da API.
const crypto = require('crypto');
const D = require('./db');
const { fail, readJson, ipOf, rateLimit, V } = require('./http');
const { can, need } = require('./access');
const audit = require('./audit');
const Bulk = require('./bulk');
const { UF } = require('./cep');

const ENVS = { homologacao: 'Homologação (testes, sem valor fiscal)', producao: 'Produção (notas com valor fiscal)' };
const KINDS = { nfe: 'NF-e', nfce: 'NFC-e', nfse: 'NFS-e' };
const KIND_HINT = { nfe: 'Nota de produtos (venda para CPF ou CNPJ, com endereço)', nfce: 'Cupom fiscal eletrônico do balcão (consumidor final)', nfse: 'Nota de serviço da prefeitura' };
const STATUS = { processing: 'Em processamento', authorized: 'Autorizada', error: 'Com erro', canceled: 'Cancelada' };
const ORIGINS = { manual: 'Avulsa', pdv: 'Venda do PDV', os: 'Ordem de serviço', order: 'Pedido de venda' };
const REGIMES = { 1: 'Simples Nacional', 2: 'Simples Nacional (excesso de sublimite)', 3: 'Regime normal' };
const ICMS_SN = { 101: '101 · Tributada com permissão de crédito', 102: '102 · Tributada sem permissão de crédito', 103: '103 · Isenção do ICMS para faixa de receita', 300: '300 · Imune', 400: '400 · Não tributada', 500: '500 · ICMS cobrado anteriormente por ST', 900: '900 · Outros' };
const ICMS_N = { '00': '00 · Tributada integralmente', 40: '40 · Isenta', 41: '41 · Não tributada' };
const PISCOF = { '04': '04 · Monofásica (alíquota zero)', '05': '05 · Substituição tributária', '06': '06 · Alíquota zero', '07': '07 · Isenta', '08': '08 · Sem incidência', '09': '09 · Com suspensão', 49: '49 · Outras operações de saída', 99: '99 · Outras operações' };
const ORIGEM = { 0: '0 · Nacional', 1: '1 · Estrangeira (importação direta)', 2: '2 · Estrangeira (mercado interno)', 3: '3 · Nacional, importação 40% a 70%', 4: '4 · Nacional, processos básicos', 5: '5 · Nacional, importação até 40%', 6: '6 · Estrangeira sem similar (CAMEX), direta', 7: '7 · Estrangeira sem similar (CAMEX), interna', 8: '8 · Nacional, importação acima de 70%' };
const PRESENCA = { 1: 'Presencial', 2: 'Pela internet', 3: 'Por telefone', 4: 'Entrega em domicílio', 9: 'Outros (não presencial)' };
const NAT_NFSE = { 1: 'Tributação no município', 2: 'Tributação fora do município', 3: 'Isenção', 4: 'Imune', 5: 'Exigibilidade suspensa (decisão judicial)', 6: 'Exigibilidade suspensa (procedimento administrativo)' };
const PAYS = { cash: 'Dinheiro', pix: 'Pix', debit: 'Cartão de débito', credit: 'Cartão de crédito', boleto: 'Boleto', other: 'Outros' };
const PAY_CODE = { cash: '01', credit: '03', debit: '04', boleto: '15', pix: '17', other: '99' };
const DEF = { natureza_operacao: 'Venda de mercadoria', cfop_dentro: '5102', cfop_fora: '6102', icms_sn: '102', icms_normal: '00', icms_aliquota: null, icms_origem: 0,
  pis_cst: '07', cofins_cst: '07', presenca: '1', item_lista_servico: '', codigo_tributario_municipio: '', aliquota_iss: null, iss_retido: false, codigo_cnae: '', natureza_nfse: '1' };
const FOCUS_ST = { autorizado: 'authorized', cancelado: 'canceled', erro_autorizacao: 'error', denegado: 'error', processando_autorizacao: 'processing' };

const digits = v => String(v ?? '').replace(/\D/g, '');
const base = env => String(env === 'producao' ? (process.env.FOCUS_URL_PRODUCAO || 'https://api.focusnfe.com.br') : (process.env.FOCUS_URL_HOMOLOGACAO || 'https://homologacao.focusnfe.com.br')).replace(/\/$/, '');
const nowBR = () => new Date(Date.now() - 3 * 36e5).toISOString().slice(0, 19) + '-03:00';
const reais = c => Math.round(c) / 100;
const qs = req => new URL(req.url, 'http://x').searchParams;
const validDoc = d => require('./billing').validDoc(d);
const IB = () => require('./inbox').internals;
const LOG = (ctx, req, action, entity, id, changes) => audit.log({ companyId: ctx.company.id, userId: ctx.user.id, action, entity, entityId: id, changes, ip: ipOf(req) });
const clip = (v, n) => (v === undefined || v === null || v === '' ? null : String(v).slice(0, n));

/* ---------- configuração ---------- */
const row = cid => D.get('SELECT * FROM fiscal_settings WHERE company_id=?', cid);
function settingsOf(cid) {
  const r = row(cid); let emitter = {}, defaults = {};
  try { emitter = r ? JSON.parse(r.emitter_json) : {}; defaults = r ? JSON.parse(r.defaults_json) : {}; } catch (_) {}
  return { row: r, env: r ? r.environment : 'homologacao', emitter, defaults: { ...DEF, ...defaults } };
}
function ensureRow(cid, uid) {
  if (!row(cid)) { const t = D.now(); D.run('INSERT INTO fiscal_settings (company_id, updated_by, created_at, updated_at) VALUES (?,?,?,?)', cid, uid, t, t); }
}
const aad = (cid, env) => `fiscal:${cid}:${env}`;
function tokenOf(cid, env) {
  const r = row(cid), s = r && r[`token_${env}_enc`];
  if (!s) fail(409, `Conecte a Focus NFe (${env === 'producao' ? 'produção' : 'homologação'}) em Fiscal › Configurar.`);
  const t = IB().dec(s, aad(cid, env));
  if (!t || !t.token) fail(409, 'O token da Focus NFe não abre mais. Cole o token de novo em Fiscal › Configurar.');
  return t.token;
}

// O que falta para emitir cada tipo de nota (aparece na tela; a emissão é recusada enquanto faltar algo)
function missing(S, kind) {
  const e = S.emitter, d = S.defaults, m = [];
  if (!(S.row && S.row[`token_${S.env}_enc`])) m.push(`token da Focus NFe (${S.env === 'producao' ? 'produção' : 'homologação'})`);
  if (!e.cnpj) m.push('CNPJ do emitente');
  if (!e.regime) m.push('regime tributário');
  if (kind === 'nfse') {
    if (!e.im) m.push('inscrição municipal');
    if (!e.codigo_municipio) m.push('código IBGE do município');
    if (!d.item_lista_servico) m.push('item da lista de serviços (LC 116)');
  } else {
    if (!e.ie) m.push('inscrição estadual');
    if (!e.uf) m.push('UF do emitente');
    if (e.regime === '3' && d.icms_normal === '00' && (d.icms_aliquota === null || d.icms_aliquota === undefined)) m.push('alíquota de ICMS');
  }
  return m;
}

function readEmitter(b) {
  const cnpj = digits(b.cnpj);
  if (cnpj && !(cnpj.length === 14 && validDoc(cnpj))) fail(400, 'CNPJ do emitente inválido');
  let ie = String(b.ie ?? '').trim().toUpperCase();
  if (ie && ie !== 'ISENTO') { ie = digits(ie); if (!/^\d{2,14}$/.test(ie)) fail(400, 'Inscrição estadual inválida (só números, ou ISENTO)'); }
  const im = String(b.im ?? '').replace(/[^0-9A-Za-z]/g, '').slice(0, 20);
  const regime = b.regime ? V.oneOf(String(b.regime), Object.keys(REGIMES), 'Regime tributário') : '';
  const uf = b.uf ? String(b.uf).trim().toUpperCase() : '';
  if (uf && !UF.includes(uf)) fail(400, 'UF do emitente inválida');
  const cm = digits(b.codigo_municipio); if (cm && cm.length !== 7) fail(400, 'Código IBGE do município: 7 números');
  const cep = digits(b.cep); if (cep && cep.length !== 8) fail(400, 'CEP do emitente: 8 números');
  const out = { cnpj, ie, im, regime, uf, codigo_municipio: cm, cep,
    razao_social: V.str(b.razao_social, { name: 'Razão social', max: 120 }) || '', nome_fantasia: V.str(b.nome_fantasia, { name: 'Nome fantasia', max: 120 }) || '',
    logradouro: V.str(b.logradouro, { name: 'Rua', max: 160 }) || '', numero: V.str(b.numero, { name: 'Número', max: 20 }) || '', complemento: V.str(b.complemento, { name: 'Complemento', max: 80 }) || '',
    bairro: V.str(b.bairro, { name: 'Bairro', max: 80 }) || '', municipio: V.str(b.municipio, { name: 'Município', max: 80 }) || '', telefone: digits(b.telefone).slice(0, 14) };
  return out;
}
function readDefaults(b, regime) {
  const d = { ...DEF };
  d.natureza_operacao = V.str(b.natureza_operacao, { name: 'Natureza da operação', max: 60 }) || DEF.natureza_operacao;
  for (const k of ['cfop_dentro', 'cfop_fora']) { const v = digits(b[k]) || DEF[k]; if (!/^[5-7]\d{3}$/.test(v)) fail(400, 'CFOP de saída inválido (4 números começando com 5, 6 ou 7)'); d[k] = v; }
  d.icms_sn = V.oneOf(String(b.icms_sn ?? DEF.icms_sn), Object.keys(ICMS_SN), 'CSOSN (Simples Nacional)');
  d.icms_normal = V.oneOf(String(b.icms_normal ?? DEF.icms_normal).padStart(2, '0'), Object.keys(ICMS_N), 'CST do ICMS');
  d.icms_aliquota = pct(b.icms_aliquota, 'Alíquota de ICMS');
  d.icms_origem = Number(V.oneOf(String(b.icms_origem ?? 0), Object.keys(ORIGEM), 'Origem da mercadoria'));
  d.pis_cst = V.oneOf(String(b.pis_cst ?? DEF.pis_cst).padStart(2, '0'), Object.keys(PISCOF), 'CST do PIS');
  d.cofins_cst = V.oneOf(String(b.cofins_cst ?? DEF.cofins_cst).padStart(2, '0'), Object.keys(PISCOF), 'CST da COFINS');
  d.presenca = V.oneOf(String(b.presenca ?? DEF.presenca), Object.keys(PRESENCA), 'Presença do comprador');
  const item = String(b.item_lista_servico ?? '').trim(); if (item && !/^\d{1,2}\.\d{2}$/.test(item)) fail(400, 'Item da lista de serviços: formato 14.01');
  d.item_lista_servico = item;
  d.codigo_tributario_municipio = String(b.codigo_tributario_municipio ?? '').replace(/[^0-9A-Za-z.\-]/g, '').slice(0, 20);
  d.aliquota_iss = pct(b.aliquota_iss, 'Alíquota do ISS');
  if (d.aliquota_iss !== null && d.aliquota_iss > 5) fail(400, 'Alíquota do ISS acima de 5%');
  d.iss_retido = V.bool(b.iss_retido) === 1;
  const cnae = digits(b.codigo_cnae); if (cnae && cnae.length !== 7) fail(400, 'CNAE: 7 números'); d.codigo_cnae = cnae;
  d.natureza_nfse = V.oneOf(String(b.natureza_nfse ?? DEF.natureza_nfse), Object.keys(NAT_NFSE), 'Natureza da operação (NFS-e)');
  void regime; return d;
}
function pct(v, name) {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(String(v).replace(',', '.'));
  if (!Number.isFinite(n) || n < 0 || n > 100) fail(400, `${name} inválida`);
  return Math.round(n * 100) / 100;
}

/* ---------- Focus NFe ---------- */
async function focus(token, env, method, p, body) {
  let r;
  try {
    r = await fetch(base(env) + p, { method, headers: { authorization: 'Basic ' + Buffer.from(token + ':').toString('base64'), accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(60000) });
  } catch (_) { return { status: 0, data: null }; }
  const text = await r.text(); let data = null; try { data = JSON.parse(text); } catch (_) {}
  return { status: r.status, data };
}
function errText(res) {
  if (res.status === 0) return 'Não foi possível falar com a Focus NFe. Tente de novo em instantes.';
  if (res.status === 401) return 'A Focus NFe recusou o token. Confira o token em Fiscal › Configurar.';
  if (res.status === 429) return 'Muitas consultas à Focus NFe agora. Espere um minuto e tente de novo.';
  const d = res.data || {};
  const errs = Array.isArray(d.erros) ? d.erros.map(e => [e.mensagem, e.campo ? `(${e.campo})` : '', e.correcao ? `· ${e.correcao}` : ''].filter(Boolean).join(' ')).filter(Boolean) : [];
  const msg = [d.mensagem_sefaz || d.mensagem, ...errs].filter(Boolean).join(' · ');
  return (msg || `A Focus NFe respondeu ${res.status}`).slice(0, 1500);
}

/* ---------- notas ---------- */
function event(n, kind, status, text, uid, extra = {}) {
  D.run('INSERT INTO fiscal_events (id, company_id, note_id, kind, status, text, number, xml_path, pdf_path, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    D.uuid(), n.company_id, n.id, kind, clip(status, 40), clip(text, 2000), extra.number ?? null, clip(extra.xml_path, 500), clip(extra.pdf_path, 500), uid || null, D.now());
}
const getNote = (ctx, id) => D.get('SELECT * FROM fiscal_notes WHERE id=? AND company_id=?', id, ctx.company.id) || fail(404, 'Nota não encontrada');

// Aplica a resposta da Focus (emissão ou consulta) na nota
function applyResult(n, d, uid) {
  const st = FOCUS_ST[d.status] || n.status, t = D.now();
  const msg = st === 'error' ? errText({ status: 422, data: d }) : st === 'authorized' || st === 'canceled' ? null : (d.mensagem_sefaz || n.message);
  const f = { number: d.numero != null ? clip(d.numero, 20) : n.number, series: d.serie != null ? clip(d.serie, 10) : n.series,
    access_key: clip(d.chave_nfe, 60) || n.access_key, verification_code: clip(d.codigo_verificacao, 60) || n.verification_code,
    sefaz_status: d.status_sefaz != null ? clip(d.status_sefaz, 10) : n.sefaz_status,
    xml_path: clip(d.caminho_xml_nota_fiscal, 500) || n.xml_path, pdf_path: clip(d.caminho_danfe || d.url_danfse, 500) || n.pdf_path,
    cancel_xml_path: clip(d.caminho_xml_cancelamento, 500) || n.cancel_xml_path, public_url: clip(d.url || d.url_consulta_nf, 500) || n.public_url, qrcode_url: clip(d.qrcode_url, 1000) || n.qrcode_url };
  D.run(`UPDATE fiscal_notes SET status=?, number=?, series=?, access_key=?, verification_code=?, sefaz_status=?, message=?, xml_path=?, pdf_path=?, cancel_xml_path=?, public_url=?, qrcode_url=?,
      authorized_at=CASE WHEN ?='authorized' AND authorized_at IS NULL THEN ? ELSE authorized_at END, canceled_at=CASE WHEN ?='canceled' AND canceled_at IS NULL THEN ? ELSE canceled_at END,
      last_checked_at=?, check_attempts=check_attempts+1, updated_at=? WHERE id=?`,
    st, f.number, f.series, f.access_key, f.verification_code, f.sefaz_status, clip(msg, 2000), f.xml_path, f.pdf_path, f.cancel_xml_path, f.public_url, f.qrcode_url, st, t, st, t, t, t, n.id);
  if (st !== n.status) event(n, st === 'error' ? 'error' : 'status', STATUS[st], msg, uid);
  return D.get('SELECT * FROM fiscal_notes WHERE id=?', n.id);
}
function markError(n, msg, uid) {
  D.run("UPDATE fiscal_notes SET status='error', message=?, last_checked_at=?, updated_at=? WHERE id=?", clip(msg, 2000), D.now(), D.now(), n.id);
  event(n, 'error', STATUS.error, msg, uid); return D.get('SELECT * FROM fiscal_notes WHERE id=?', n.id);
}
function keepWaiting(n, msg) {
  D.run('UPDATE fiscal_notes SET message=?, last_checked_at=?, updated_at=? WHERE id=?', clip(msg, 2000), D.now(), D.now(), n.id);
  return D.get('SELECT * FROM fiscal_notes WHERE id=?', n.id);
}

async function send(n, token, uid) {
  const res = await focus(token, n.environment, 'POST', `/v2/${n.kind}?ref=${encodeURIComponent(n.ref)}`, JSON.parse(n.payload_json));
  if (res.status === 0 || res.status >= 500) return keepWaiting(n, 'Enviada. A Focus NFe ainda não confirmou o recebimento; a situação é conferida automaticamente.');
  if (res.data && res.data.status && res.status < 300) return applyResult(n, res.data, uid);
  if (res.data && res.data.codigo === 'already_processed') return consult(n, token, uid);
  return markError(n, errText(res), uid);
}
async function consult(n, token, uid) {
  const res = await focus(token, n.environment, 'GET', `/v2/${n.kind}/${encodeURIComponent(n.ref)}`);
  if (res.status === 200 && res.data && res.data.status) return applyResult(n, res.data, uid);
  if (res.status === 404 && n.status === 'processing' && Date.now() - Date.parse(n.created_at) > 10 * 6e4)
    return markError(n, 'A Focus NFe não recebeu esta nota. Confira os dados e emita de novo.', uid);
  if (res.status === 404) return keepWaiting(n, 'Aguardando a Focus NFe registrar a nota.');
  D.run('UPDATE fiscal_notes SET last_checked_at=?, check_attempts=check_attempts+1 WHERE id=?', D.now(), n.id);
  fail(res.status === 401 ? 409 : 502, errText(res));
}

/* ---------- montagem das notas ---------- */
const customerOf = (cid, id) => (id ? D.get('SELECT * FROM customers WHERE id=? AND company_id=?', id, cid) || fail(400, 'Cliente inválido') : null);
const docOf = c => { const d = digits(c && c.document); return [11, 14].includes(d.length) && validDoc(d) ? d : null; };
function spread(totals, disc) {
  const sum = totals.reduce((a, b) => a + b, 0); if (!disc || !sum) return totals.map(() => 0);
  let left = disc; return totals.map((t, i) => { if (i === totals.length - 1) return left; const v = Math.floor(disc * t / sum); left -= v; return v; });
}
const PROD_COLS = 'p.id AS product_id, p.sku, p.name, p.unit, p.ncm, p.cest, p.fiscal_origin, p.cfop';
const ADDR = { street: 'rua', number: 'número', district: 'bairro', city: 'cidade', state: 'UF', zip: 'CEP' };

function nfeDest(c) {
  if (!c) fail(400, 'NF-e precisa de um cliente com CPF ou CNPJ e endereço');
  const doc = docOf(c); if (!doc) fail(400, `Cadastre um CPF ou CNPJ válido para ${c.name} antes de emitir a NF-e`);
  const miss = Object.keys(ADDR).filter(k => !c[k]); if (miss.length) fail(400, `Complete o endereço de ${c.name} para a NF-e: ${miss.map(k => ADDR[k]).join(', ')}`);
  const o = { nome_destinatario: c.name.slice(0, 60), [doc.length === 11 ? 'cpf_destinatario' : 'cnpj_destinatario']: doc, indicador_inscricao_estadual_destinatario: 9,
    logradouro_destinatario: c.street, numero_destinatario: c.number, bairro_destinatario: c.district, municipio_destinatario: c.city, uf_destinatario: c.state, cep_destinatario: c.zip, pais_destinatario: 'Brasil' };
  if (c.complement) o.complemento_destinatario = c.complement;
  const ph = digits(c.phone); if (ph.length >= 10 && ph.length <= 14) o.telefone_destinatario = ph;
  if (c.email) o.email_destinatario = c.email;
  return o;
}

function productLine(S, kind, l, i, disc, fora) {
  const d = S.defaults, sn = S.emitter.regime !== '3', p = l.p, str = kind === 'nfce';
  const cst = sn ? d.icms_sn : d.icms_normal, q = l.qty_m / 1000;
  const it = { numero_item: str ? String(i) : i, codigo_produto: p.sku, descricao: p.name.slice(0, 120), cfop: p.cfop || (fora ? d.cfop_fora : d.cfop_dentro), codigo_ncm: p.ncm,
    unidade_comercial: p.unit, quantidade_comercial: q, valor_unitario_comercial: reais(l.unit_cents), valor_bruto: reais(l.gross_cents),
    unidade_tributavel: p.unit, quantidade_tributavel: q, valor_unitario_tributavel: reais(l.unit_cents),
    icms_origem: str ? String(p.fiscal_origin ?? d.icms_origem) : (p.fiscal_origin ?? d.icms_origem), icms_situacao_tributaria: cst,
    pis_situacao_tributaria: d.pis_cst, cofins_situacao_tributaria: d.cofins_cst };
  if (!str) it.inclui_no_total = 1;
  if (p.cest) it.cest = p.cest;
  if (disc) it.valor_desconto = reais(disc);
  if (!sn && cst === '00') { const bc = l.gross_cents - disc; Object.assign(it, { icms_modalidade_base_calculo: 3, icms_base_calculo: reais(bc), icms_aliquota: d.icms_aliquota, icms_valor: reais(Math.round(bc * d.icms_aliquota / 100)) }); }
  if (['49', '99'].includes(d.pis_cst)) Object.assign(it, { pis_base_calculo: 0, pis_aliquota_porcentual: 0, pis_valor: 0 });
  if (['49', '99'].includes(d.cofins_cst)) Object.assign(it, { cofins_base_calculo: 0, cofins_aliquota_porcentual: 0, cofins_valor: 0 });
  return it;
}
function payForms(pays, total) {
  const list = pays && pays.length ? pays : [{ method: 'other', amount_cents: total }];
  return list.map(p => { const f = { forma_pagamento: PAY_CODE[p.method] || '99', valor_pagamento: reais(p.amount_cents) }; if (['03', '04', '17'].includes(f.forma_pagamento)) f.tipo_integracao = '2'; return f; });
}
function productNote(S, kind, lines, discount, customer, pays, presenca) {
  if (!lines.length) fail(400, 'Inclua ao menos um produto');
  const semNcm = [...new Set(lines.filter(l => !l.p.ncm).map(l => l.p.name))];
  if (semNcm.length) fail(400, `Cadastre o NCM no Estoque antes de emitir: ${semNcm.slice(0, 8).join(', ')}${semNcm.length > 8 ? '…' : ''}`);
  const fora = !!(customer && customer.state && S.emitter.uf && customer.state !== S.emitter.uf);
  const grosses = lines.map(l => l.gross_cents), sub = grosses.reduce((a, b) => a + b, 0);
  if (discount > sub) fail(400, 'Desconto maior que o valor dos produtos');
  const discs = spread(grosses, discount), total = sub - discount;
  if (total <= 0) fail(400, 'A nota precisa ter valor');
  const items = lines.map((l, i) => productLine(S, kind, l, i + 1, discs[i], kind === 'nfe' && fora));
  let payload;
  if (kind === 'nfce') {
    payload = { cnpj_emitente: S.emitter.cnpj, data_emissao: nowBR(), natureza_operacao: 'VENDA AO CONSUMIDOR', presenca_comprador: '1', modalidade_frete: '9', local_destino: '1', items, formas_pagamento: payForms(pays, total) };
    const doc = docOf(customer); if (doc) { payload[doc.length === 11 ? 'cpf_destinatario' : 'cnpj_destinatario'] = doc; payload.nome_destinatario = customer.name.slice(0, 60); }
  } else {
    payload = { cnpj_emitente: S.emitter.cnpj, natureza_operacao: S.defaults.natureza_operacao, data_emissao: nowBR(), data_entrada_saida: nowBR(), tipo_documento: 1, finalidade_emissao: 1,
      local_destino: fora ? 2 : 1, consumidor_final: 1, presenca_comprador: Number(presenca || S.defaults.presenca), modalidade_frete: 9, ...nfeDest(customer),
      valor_produtos: reais(sub), valor_desconto: reais(discount), valor_total: reais(total), items, formas_pagamento: payForms(pays, total) };
  }
  return { payload, total_cents: total };
}

async function serviceNote(S, c, grossCents, discCents, text) {
  if (!c) fail(400, 'NFS-e precisa do cliente (tomador) com CPF ou CNPJ');
  const doc = docOf(c); if (!doc) fail(400, `Cadastre um CPF ou CNPJ válido para ${c.name} antes de emitir a NFS-e`);
  if (grossCents - discCents <= 0) fail(400, 'A nota precisa ter valor');
  const e = S.emitter, d = S.defaults;
  const tomador = { [doc.length === 11 ? 'cpf' : 'cnpj']: doc, razao_social: c.name.slice(0, 115) };
  if (c.email) tomador.email = String(c.email).slice(0, 80);
  const ph = digits(c.phone); if (ph.length === 10 || ph.length === 11) tomador.telefone = ph;
  if (c.street && c.zip) {
    const end = { logradouro: c.street.slice(0, 125), numero: (c.number || 'S/N').slice(0, 10), bairro: (c.district || '').slice(0, 60), uf: c.state || undefined, cep: c.zip };
    if (c.complement) end.complemento = c.complement.slice(0, 60);
    try { const a = await require('./cep').lookup(c.zip); if (a && a.ibge) end.codigo_municipio = a.ibge; } catch (_) {}
    tomador.endereco = end;
  }
  const servico = { valor_servicos: reais(grossCents), iss_retido: !!d.iss_retido, item_lista_servico: d.item_lista_servico, discriminacao: text.slice(0, 2000), codigo_municipio: e.codigo_municipio };
  if (d.aliquota_iss !== null && d.aliquota_iss !== undefined) servico.aliquota = d.aliquota_iss;
  if (d.codigo_tributario_municipio) servico.codigo_tributario_municipio = d.codigo_tributario_municipio;
  if (d.codigo_cnae) servico.codigo_cnae = d.codigo_cnae;
  if (discCents) servico.desconto_incondicionado = reais(discCents);
  return { payload: { data_emissao: nowBR(), natureza_operacao: d.natureza_nfse, optante_simples_nacional: e.regime !== '3', prestador: { cnpj: e.cnpj, inscricao_municipal: e.im, codigo_municipio: e.codigo_municipio }, tomador, servico },
    total_cents: grossCents - discCents };
}

// Monta a nota a partir da origem (venda do PDV, OS ou avulsa)
async function build(ctx, S, kind, b) {
  const cid = ctx.company.id, origin = V.oneOf(b.origin, Object.keys(ORIGINS), 'Origem');
  if (origin === 'pdv') {
    if (kind === 'nfse') fail(400, 'Venda do PDV gera NF-e ou NFC-e');
    const s = D.get('SELECT * FROM pdv_sales WHERE id=? AND company_id=?', String(b.origin_id || ''), cid) || fail(404, 'Venda não encontrada');
    if (s.status !== 'completed') fail(409, 'Venda cancelada não gera nota');
    const items = D.all(`SELECT i.qty_m, i.unit_price_cents, i.total_cents, i.returned_m, ${PROD_COLS} FROM pdv_sale_items i JOIN stk_products p ON p.id=i.product_id WHERE i.sale_id=?`, s.id);
    if (items.some(i => i.returned_m > 0)) fail(409, 'Esta venda teve devolução. Emita a nota avulsa só com os produtos que ficaram com o cliente.');
    const customer = customerOf(cid, s.customer_id);
    const lines = items.map(i => ({ p: i, qty_m: i.qty_m, unit_cents: i.unit_price_cents, gross_cents: i.total_cents }));
    const pays = D.all('SELECT method, amount_cents FROM pdv_payments WHERE sale_id=?', s.id);
    return { ...productNote(S, kind, lines, s.discount_cents, customer, pays, '1'), customer, origin, origin_id: s.id, origin_label: `Venda nº ${s.number}` };
  }
  if (origin === 'order') {
    if (kind !== 'nfe') fail(400, 'Pedido de venda gera NF-e');
    const o = D.get("SELECT * FROM sal_orders WHERE id=? AND company_id=? AND kind='order'", String(b.origin_id || ''), cid) || fail(404, 'Pedido não encontrado');
    if (o.status === 'canceled') fail(409, 'Pedido cancelado não gera nota');
    const items = D.all(`SELECT i.qty_m, i.unit_price_cents, i.discount_cents, ${PROD_COLS} FROM sal_order_items i JOIN stk_products p ON p.id=i.product_id WHERE i.order_id=? ORDER BY i.position`, o.id);
    const customer = customerOf(cid, o.customer_id);
    const lines = items.map(i => ({ p: i, qty_m: i.qty_m, unit_cents: i.unit_price_cents, gross_cents: Math.round(i.qty_m * i.unit_price_cents / 1000) }));
    const discount = items.reduce((a, i) => a + i.discount_cents, 0) + o.discount_cents;
    const FM = { pix: 'pix', boleto: 'boleto', cash: 'cash', credit_card: 'credit', debit_card: 'debit' };
    let inst = []; try { inst = JSON.parse(o.installments_json || '[]'); } catch (_) {}
    const pays = (inst.length ? inst : [{ method: o.payment_method, amount_cents: o.total_cents }]).map(x => ({ method: FM[x.method || o.payment_method] || 'other', amount_cents: x.amount_cents }));
    const note = productNote(S, kind, lines, discount, customer, pays, null);
    if (o.freight_cents) {   // frete do pedido: rateado nos itens e somado ao total da nota
      const fr = spread(lines.map(l => l.gross_cents), o.freight_cents);
      note.payload.items.forEach((it, i) => { if (fr[i]) it.valor_frete = reais(fr[i]); });
      note.total_cents += o.freight_cents;
      Object.assign(note.payload, { valor_frete: reais(o.freight_cents), valor_total: reais(note.total_cents), formas_pagamento: payForms(pays, note.total_cents) });
    }
    note.payload.modalidade_frete = o.freight_mode === 'sender' ? 0 : o.freight_mode === 'recipient' ? 1 : 9;
    return { ...note, customer, origin, origin_id: o.id, origin_label: `Pedido de venda nº ${o.number}` };
  }
  if (origin === 'os') {
    if (kind !== 'nfse') fail(400, 'Ordem de serviço gera NFS-e');
    const o = D.get('SELECT * FROM ops_orders WHERE id=? AND company_id=?', String(b.origin_id || ''), cid) || fail(404, 'Ordem de serviço não encontrada');
    if (!['done', 'delivered'].includes(o.status)) fail(409, 'Emita a NFS-e com a OS concluída ou entregue');
    const all = D.all("SELECT kind, description, qty_m, price_cents FROM ops_items WHERE order_id=? AND company_id=? AND archived_at IS NULL AND approval<>'declined' ORDER BY position, rowid", o.id, cid);
    const svc = all.filter(i => i.kind === 'service'); if (!svc.length) fail(409, 'Esta OS não tem serviços para a NFS-e');
    const val = i => Math.round(i.qty_m * i.price_cents / 1000), gross = svc.reduce((a, i) => a + val(i), 0), whole = all.reduce((a, i) => a + val(i), 0);
    const disc = o.discount_cents && whole ? Math.min(gross, Math.round(o.discount_cents * gross / whole)) : 0;
    const br = c => (c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 });
    const text = `OS nº ${o.number} · ${o.title}${o.equipment ? ` · ${o.equipment}` : ''}\n` + svc.map(i => `${i.qty_m === 1000 ? '' : `${(i.qty_m / 1000).toLocaleString('pt-BR')} x `}${i.description}: R$ ${br(val(i))}`).join('\n');
    const customer = customerOf(cid, o.customer_id);
    return { ...(await serviceNote(S, customer, gross, disc, text)), customer, origin, origin_id: o.id, origin_label: `OS nº ${o.number}` };
  }
  // avulsa
  const customer = customerOf(cid, b.customer_id || null);
  if (kind === 'nfse') {
    const text = V.str(b.description, { name: 'Descrição do serviço', required: true, max: 2000 });
    const value = Number(b.value_cents); if (!Number.isInteger(value) || value <= 0 || value > 1e11) fail(400, 'Valor do serviço inválido');
    return { ...(await serviceNote(S, customer, value, 0, text)), customer, origin, origin_id: null, origin_label: null };
  }
  if (!Array.isArray(b.items) || !b.items.length) fail(400, 'Inclua ao menos um produto');
  if (b.items.length > 200) fail(400, 'No máximo 200 produtos por nota');
  const lines = b.items.map(x => {
    const p = D.get(`SELECT ${PROD_COLS} FROM stk_products p WHERE p.id=? AND p.company_id=?`, String(x.product_id || ''), cid) || fail(400, 'Produto inválido');
    const q = Number(x.qty_m), u = Number(x.price_cents);
    if (!Number.isInteger(q) || q <= 0 || q > 1e9) fail(400, `Quantidade inválida em ${p.name}`);
    if (!Number.isInteger(u) || u < 0 || u > 1e10) fail(400, `Preço inválido em ${p.name}`);
    return { p, qty_m: q, unit_cents: u, gross_cents: Math.round(q * u / 1000) };
  });
  const discount = b.discount_cents ? Number(b.discount_cents) : 0; if (!Number.isInteger(discount) || discount < 0) fail(400, 'Desconto inválido');
  const pay = b.payment ? V.oneOf(b.payment, Object.keys(PAYS), 'Forma de pagamento') : 'other';
  const presenca = b.presenca ? V.oneOf(String(b.presenca), Object.keys(PRESENCA), 'Presença do comprador') : null;
  const sub = lines.reduce((a, l) => a + l.gross_cents, 0);
  return { ...productNote(S, kind, lines, discount, customer, [{ method: pay, amount_cents: sub - discount }], presenca), customer, origin, origin_id: null, origin_label: null };
}

async function emit(ctx, req, kind, b, retryOf) {
  const cid = ctx.company.id, S = settingsOf(cid);
  const miss = missing(S, kind); if (miss.length) fail(400, `Antes de emitir, complete em Fiscal › Configurar: ${miss.join(', ')}`);
  const token = tokenOf(cid, S.env);
  const built = retryOf ? retryOf : await build(ctx, S, kind, b);
  const id = D.uuid(), ref = `bout-${kind}-${crypto.randomBytes(9).toString('hex')}`, t = D.now(), c = built.customer;
  if (built.payload.data_emissao) built.payload.data_emissao = nowBR();
  if (built.payload.data_entrada_saida) built.payload.data_entrada_saida = nowBR();
  try {
    D.run(`INSERT INTO fiscal_notes (id, company_id, kind, environment, ref, origin, origin_id, origin_label, customer_id, recipient_name, recipient_doc, total_cents, status, message, payload_json, created_by, created_at, updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?, 'processing', 'Enviando para a Focus NFe', ?,?,?,?)`, id, cid, kind, S.env, ref, built.origin, built.origin_id, built.origin_label,
      c ? c.id : null, c ? c.name.slice(0, 160) : null, docOf(c), built.total_cents, JSON.stringify(built.payload), ctx.user.id, t, t);
  } catch (e) { if (/UNIQUE/.test(e.message) && /fiscal_notes\.origin/.test(e.message)) fail(409, `${built.origin_label} já tem ${KINDS[kind]} emitida ou em processamento`); throw e; }
  const n = D.get('SELECT * FROM fiscal_notes WHERE id=?', id);
  event(n, 'emit', 'Enviada', `${KINDS[kind]} ${ENVS[S.env].split(' (')[0].toLowerCase()}${built.origin_label ? ` · ${built.origin_label}` : ''}`, ctx.user.id);
  LOG(ctx, req, 'emit', 'fiscal_note', id, { kind: [null, kind], environment: [null, S.env], origin: [null, built.origin_label || 'Avulsa'], total_cents: [null, built.total_cents] });
  return send(n, token, ctx.user.id);
}

/* ---------- respostas ---------- */
function pub(n) {
  let items = [];
  try { const p = JSON.parse(n.payload_json); items = p.items ? p.items.map(i => ({ description: i.descricao, qty: i.quantidade_comercial, unit: i.unidade_comercial, total: i.valor_bruto, ncm: i.codigo_ncm, cfop: i.cfop }))
    : p.servico ? [{ description: p.servico.discriminacao, qty: 1, unit: 'SV', total: p.servico.valor_servicos, code: p.servico.item_lista_servico }] : []; } catch (_) {}
  const { payload_json, ...rest } = n; void payload_json;
  return { ...rest, kind_label: KINDS[n.kind], status_label: STATUS[n.status], origin_name: ORIGINS[n.origin], env_label: n.environment === 'producao' ? 'Produção' : 'Homologação', items,
    files: { xml: !!n.xml_path, pdf: !!n.pdf_path, cancel: !!n.cancel_xml_path },
    can_cancel: n.status === 'authorized', can_cce: n.kind === 'nfe' && n.status === 'authorized', can_retry: n.status === 'error' };
}
const brief = n => ({ id: n.id, kind: n.kind, kind_label: KINDS[n.kind], status: n.status, status_label: STATUS[n.status], number: n.number, series: n.series, environment: n.environment,
  origin: n.origin, origin_label: n.origin_label, recipient_name: n.recipient_name, total_cents: n.total_cents, message: n.message, created_at: n.created_at, authorized_at: n.authorized_at });

/* ---------- rotina: confere as notas em processamento (cobre respostas que não chegaram) ---------- */
async function syncPending() {
  const cutoff = new Date(Date.now() - 2 * 6e4).toISOString();
  const list = D.all("SELECT * FROM fiscal_notes WHERE status='processing' AND check_attempts < 200 AND (last_checked_at IS NULL OR last_checked_at < ?) ORDER BY created_at LIMIT 60", cutoff);
  let ok = 0, bad = 0;
  for (const n of list) {
    try { const tk = (() => { const r = row(n.company_id), s = r && r[`token_${n.environment}_enc`]; const v = s && IB().dec(s, aad(n.company_id, n.environment)); return v && v.token; })();
      if (!tk) { D.run('UPDATE fiscal_notes SET last_checked_at=?, check_attempts=check_attempts+1 WHERE id=?', D.now(), n.id); bad++; continue; }
      await consult(n, tk, null); ok++;
    } catch (_) { bad++; }
  }
  return `${ok} nota(s) conferida(s)${bad ? `, ${bad} sem resposta` : ''}`;
}

function register(on) {
  on('GET', '/fiscal/setup', ctx => {
    need(ctx, 'fiscal.view');
    const cid = ctx.company.id, S = settingsOf(cid), r = S.row;
    const bp = D.get('SELECT legal_name, cpf_cnpj FROM billing_profiles WHERE company_id=?', cid);
    const tok = env => ({ saved: !!(r && r[`token_${env}_enc`]), hint: r ? r[`token_${env}_hint`] : null, verified_at: r ? r[`verified_${env}_at`] : null });
    return { provider: 'Focus NFe', environment: S.env, emitter: S.emitter, defaults: S.defaults, tokens: { homologacao: tok('homologacao'), producao: tok('producao') },
      ready: { nfe: missing(S, 'nfe'), nfce: missing(S, 'nfce'), nfse: missing(S, 'nfse') },
      suggest: !S.emitter.cnpj && bp && bp.cpf_cnpj && bp.cpf_cnpj.length === 14 ? { cnpj: bp.cpf_cnpj, razao_social: bp.legal_name } : null,
      enums: { envs: ENVS, kinds: KINDS, kind_hint: KIND_HINT, statuses: STATUS, origins: ORIGINS, regimes: REGIMES, icms_sn: ICMS_SN, icms_normal: ICMS_N, piscofins: PISCOF, origem: ORIGEM, presenca: PRESENCA, nat_nfse: NAT_NFSE, pays: PAYS, uf: UF },
      can: { emit: can(ctx, 'fiscal.emit'), cancel: can(ctx, 'fiscal.cancel'), settings: can(ctx, 'fiscal.settings') } };
  });

  on('PUT', '/fiscal/settings', async (ctx, req) => {
    need(ctx, 'fiscal.settings');
    const b = await readJson(req), cid = ctx.company.id, cur = settingsOf(cid);
    const env = V.oneOf(b.environment || cur.env, Object.keys(ENVS), 'Ambiente');
    if (env === 'producao' && cur.env !== 'producao' && b.confirm_production !== true) fail(400, 'Confirme a troca para produção: as notas passam a ter valor fiscal');
    const emitter = readEmitter(b.emitter || {}), defaults = readDefaults(b.defaults || {}, emitter.regime);
    ensureRow(cid, ctx.user.id);
    D.run('UPDATE fiscal_settings SET environment=?, emitter_json=?, defaults_json=?, updated_by=?, updated_at=? WHERE company_id=?', env, JSON.stringify(emitter), JSON.stringify(defaults), ctx.user.id, D.now(), cid);
    LOG(ctx, req, 'update', 'fiscal_settings', cid, { ...audit.diff(cur.emitter, emitter), ...(env !== cur.env ? { environment: [cur.env, env] } : {}) });
    return { ok: true };
  });

  // Token da Focus NFe: o usuário cola; é conferido na Focus antes de ser guardado (criptografado)
  on('POST', '/fiscal/token', async (ctx, req) => {
    need(ctx, 'fiscal.settings');
    const b = await readJson(req), cid = ctx.company.id, env = V.oneOf(b.environment, Object.keys(ENVS), 'Ambiente');
    const token = String(b.token ?? '').trim();
    if (!/^[A-Za-z0-9_-]{10,120}$/.test(token)) fail(400, 'Token inválido: copie o token da empresa no painel da Focus NFe');
    rateLimit('fiscal-token:' + cid, 10, 60e3);
    const res = await focus(token, env, 'GET', `/v2/nfe/bout-teste-${crypto.randomBytes(6).toString('hex')}`);
    if (res.status === 401) fail(400, `A Focus NFe recusou este token em ${env === 'producao' ? 'produção' : 'homologação'}. Confira se é o token da empresa e do ambiente certo.`);
    if (res.status === 0 || res.status >= 500) fail(502, 'Não foi possível falar com a Focus NFe agora. Tente de novo em instantes.');
    if (res.status === 429) fail(429, errText(res));
    ensureRow(cid, ctx.user.id); const t = D.now();
    D.run(`UPDATE fiscal_settings SET token_${env}_enc=?, token_${env}_hint=?, verified_${env}_at=?, updated_by=?, updated_at=? WHERE company_id=?`, IB().enc({ token }, aad(cid, env)), token.slice(-4), t, ctx.user.id, t, cid);
    LOG(ctx, req, 'connect', 'fiscal_settings', cid, { [`token_${env}`]: [null, 'conectado'] });
    return { ok: true, hint: token.slice(-4), verified_at: t };
  });
  on('POST', '/fiscal/token/remove', async (ctx, req) => {
    need(ctx, 'fiscal.settings');
    const b = await readJson(req), cid = ctx.company.id, env = V.oneOf(b.environment, Object.keys(ENVS), 'Ambiente');
    if (!row(cid)) return { ok: true };
    D.run(`UPDATE fiscal_settings SET token_${env}_enc=NULL, token_${env}_hint=NULL, verified_${env}_at=NULL, updated_by=?, updated_at=? WHERE company_id=?`, ctx.user.id, D.now(), cid);
    LOG(ctx, req, 'disconnect', 'fiscal_settings', cid, { [`token_${env}`]: ['conectado', null] });
    return { ok: true };
  });

  // Origens para emitir: vendas do PDV e OS sem nota válida, produtos e clientes
  on('GET', '/fiscal/sources', (ctx, req) => {
    need(ctx, 'fiscal.emit');
    const cid = ctx.company.id, q = qs(req), type = V.oneOf(q.get('type'), ['pdv', 'os', 'products', 'customers', 'parts'], 'Tipo'), term = (q.get('q') || '').trim().slice(0, 60);
    const like = `%${term}%`;
    if (type === 'pdv') return { rows: D.all(`SELECT s.id, s.number, s.total_cents, s.created_at, c.name AS customer,
        (SELECT group_concat(n.kind) FROM fiscal_notes n WHERE n.company_id=s.company_id AND n.origin='pdv' AND n.origin_id=s.id AND n.status IN ('processing','authorized')) AS notes
      FROM pdv_sales s LEFT JOIN customers c ON c.id=s.customer_id WHERE s.company_id=? AND s.status='completed' AND s.created_at >= ? ${term ? 'AND (CAST(s.number AS TEXT) LIKE ? OR c.name LIKE ?)' : ''}
      ORDER BY s.created_at DESC LIMIT 60`, cid, new Date(Date.now() - 90 * 864e5).toISOString(), ...(term ? [like, like] : [])) };
    if (type === 'os') return { rows: D.all(`SELECT o.id, o.number, o.title, o.status, o.updated_at, c.name AS customer,
        (SELECT COALESCE(sum(i.qty_m * i.price_cents / 1000),0) FROM ops_items i WHERE i.order_id=o.id AND i.archived_at IS NULL AND i.kind='service' AND i.approval<>'declined') AS services_cents,
        (SELECT 1 FROM fiscal_notes n WHERE n.company_id=o.company_id AND n.origin='os' AND n.origin_id=o.id AND n.status IN ('processing','authorized')) AS has_note
      FROM ops_orders o JOIN customers c ON c.id=o.customer_id WHERE o.company_id=? AND o.archived_at IS NULL AND o.status IN ('done','delivered') ${term ? 'AND (CAST(o.number AS TEXT) LIKE ? OR c.name LIKE ? OR o.title LIKE ?)' : ''}
      ORDER BY o.updated_at DESC LIMIT 60`, cid, ...(term ? [like, like, like] : [])).map(r => ({ ...r, services_cents: Math.round(r.services_cents) })) };
    if (type === 'parts') {
      const r = D.get('SELECT * FROM ap_requests WHERE id=? AND company_id=?', String(q.get('id') || ''), cid) || fail(404, 'Pedido de balcão não encontrado');
      const lines = D.all("SELECT l.product_id, l.qty_m, l.price_cents, p.name, p.ncm FROM ap_request_lines l JOIN stk_products p ON p.id=l.product_id WHERE l.request_id=? AND l.status IN ('delivered','reserved') ORDER BY l.created_at, l.rowid", r.id);
      return { number: r.number, requester: r.requester, customer_id: r.customer_id, lines };
    }
    if (type === 'products') return { rows: D.all(`SELECT id, name, sku, unit, price_cents, ncm FROM stk_products WHERE company_id=? AND archived_at IS NULL ${term ? 'AND (name LIKE ? OR sku LIKE ? OR barcode=?)' : ''} ORDER BY name COLLATE NOCASE LIMIT 40`, cid, ...(term ? [like, like, term] : [])) };
    return { rows: D.all(`SELECT id, name, document, city, state, zip, street FROM customers WHERE company_id=? AND archived_at IS NULL ${term ? 'AND (name LIKE ? OR document LIKE ?)' : ''} ORDER BY name COLLATE NOCASE LIMIT 40`, cid, ...(term ? [like, like] : [])) };
  });

  on('GET', '/fiscal/notes', (ctx, req) => {
    need(ctx, 'fiscal.view');
    const cid = ctx.company.id, q = qs(req), w = ['company_id=?'], a = [cid];
    const kind = q.get('kind'), status = q.get('status'), env = q.get('env'), origin = q.get('origin'), term = (q.get('q') || '').trim().slice(0, 60);
    if (kind) { w.push('kind=?'); a.push(V.oneOf(kind, Object.keys(KINDS), 'Tipo')); }
    if (status) { w.push('status=?'); a.push(V.oneOf(status, Object.keys(STATUS), 'Situação')); }
    if (env) { w.push('environment=?'); a.push(V.oneOf(env, Object.keys(ENVS), 'Ambiente')); }
    if (origin) { w.push('origin=?'); a.push(V.oneOf(origin, Object.keys(ORIGINS), 'Origem')); }
    if (q.get('from')) { w.push("date(created_at,'-3 hours') >= ?"); a.push(V.date(q.get('from'), 'De')); }
    if (q.get('to')) { w.push("date(created_at,'-3 hours') <= ?"); a.push(V.date(q.get('to'), 'Até')); }
    if (term) { w.push('(number LIKE ? OR recipient_name LIKE ? OR origin_label LIKE ? OR recipient_doc LIKE ? OR access_key LIKE ?)'); const l = `%${term}%`; a.push(l, l, l, `%${digits(term) || term}%`, `%${digits(term) || term}%`); }
    const where = w.join(' AND '), page = Math.max(1, parseInt(q.get('page'), 10) || 1), size = 50;
    const tot = D.get(`SELECT count(*) AS n, COALESCE(sum(CASE WHEN status='authorized' THEN total_cents END),0) AS authorized_cents, sum(status='authorized') AS authorized,
      sum(status='processing') AS processing, sum(status='error') AS errors, sum(status='canceled') AS canceled FROM fiscal_notes WHERE ${where}`, ...a);
    const rows = D.all(`SELECT * FROM fiscal_notes WHERE ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`, ...a, size, (page - 1) * size).map(brief);
    return { rows, page, pages: Math.max(1, Math.ceil(tot.n / size)), totals: { count: tot.n, authorized: tot.authorized || 0, authorized_cents: tot.authorized_cents, processing: tot.processing || 0, errors: tot.errors || 0, canceled: tot.canceled || 0 } };
  });

  on('GET', '/fiscal/notes/:id', (ctx, req, P) => {
    need(ctx, 'fiscal.view');
    const n = getNote(ctx, P.id);
    const events = D.all('SELECT e.id, e.kind, e.status, e.text, e.number, e.xml_path IS NOT NULL AS has_xml, e.pdf_path IS NOT NULL AS has_pdf, e.created_at, u.name AS author FROM fiscal_events e LEFT JOIN users u ON u.id=e.created_by WHERE e.note_id=? AND e.company_id=? ORDER BY e.created_at, e.rowid', n.id, ctx.company.id);
    return { ...pub(n), events, can_emit: can(ctx, 'fiscal.emit'), can_cancel_perm: can(ctx, 'fiscal.cancel') };
  });

  on('POST', '/fiscal/notes', async (ctx, req) => {
    need(ctx, 'fiscal.emit');
    const b = await readJson(req), kind = V.oneOf(b.kind, Object.keys(KINDS), 'Tipo de nota');
    rateLimit('fiscal-emit:' + ctx.company.id, 60, 60e3);
    return brief(await emit(ctx, req, kind, b));
  });

  // Emitir de novo uma nota com erro: venda/OS são montadas de novo (com os dados corrigidos); avulsa reenvia o mesmo conteúdo
  on('POST', '/fiscal/notes/:id/retry', async (ctx, req, P) => {
    need(ctx, 'fiscal.emit');
    const n = getNote(ctx, P.id); if (n.status !== 'error') fail(409, 'Só notas com erro podem ser emitidas de novo');
    rateLimit('fiscal-emit:' + ctx.company.id, 60, 60e3);
    if (n.origin !== 'manual') return brief(await emit(ctx, req, n.kind, { origin: n.origin, origin_id: n.origin_id }));
    const S = settingsOf(ctx.company.id);
    if (S.env !== n.environment) fail(409, `O ambiente mudou para ${S.env === 'producao' ? 'produção' : 'homologação'}. Emita uma nota nova.`);
    const payload = JSON.parse(n.payload_json); const c = n.customer_id ? customerOf(ctx.company.id, n.customer_id) : null;
    return brief(await emit(ctx, req, n.kind, null, { payload, total_cents: n.total_cents, customer: c, origin: 'manual', origin_id: null, origin_label: null }));
  });

  on('POST', '/fiscal/notes/:id/refresh', async (ctx, req, P) => {
    need(ctx, 'fiscal.view');
    const n = getNote(ctx, P.id); rateLimit('fiscal-refresh:' + ctx.company.id, 90, 60e3);
    return pub(await consult(n, tokenOf(ctx.company.id, n.environment), ctx.user.id));
  });
  on('POST', '/fiscal/notes/bulk', async (ctx, req) => {
    need(ctx, 'fiscal.view');
    const b = await readJson(req), list = Bulk.ids(b.ids, 50); V.oneOf(b.action, ['refresh'], 'Ação');
    rateLimit('fiscal-refresh:' + ctx.company.id, 90, 60e3);
    let done = 0; const skipped = [];
    for (const id of list) {
      const n = D.get('SELECT * FROM fiscal_notes WHERE id=? AND company_id=?', id, ctx.company.id);
      if (!n) { skipped.push({ id, reason: 'Nota não encontrada' }); continue; }
      try { await consult(n, tokenOf(ctx.company.id, n.environment), ctx.user.id); done++; } catch (e) { skipped.push({ id, reason: e.message }); }
    }
    return { done, skipped };
  });

  on('POST', '/fiscal/notes/:id/cancel', async (ctx, req, P) => {
    need(ctx, 'fiscal.cancel');
    const b = await readJson(req), n = getNote(ctx, P.id);
    if (n.status !== 'authorized') fail(409, 'Só notas autorizadas podem ser canceladas');
    const just = V.str(b.justificativa, { name: 'Justificativa', required: true, min: 15, max: 255 });
    const res = await focus(tokenOf(ctx.company.id, n.environment), n.environment, 'DELETE', `/v2/${n.kind}/${encodeURIComponent(n.ref)}`, { justificativa: just });
    const d = res.data || {};
    if (res.status < 300 && d.status === 'cancelado') {
      const t = D.now();
      D.run("UPDATE fiscal_notes SET status='canceled', cancel_reason=?, canceled_at=?, cancel_xml_path=COALESCE(?, cancel_xml_path), sefaz_status=COALESCE(?, sefaz_status), message=NULL, updated_at=? WHERE id=?",
        just, t, clip(d.caminho_xml_cancelamento, 500), clip(d.status_sefaz, 10), t, n.id);
      event(n, 'cancel', 'Cancelada', just, ctx.user.id, { xml_path: d.caminho_xml_cancelamento });
      LOG(ctx, req, 'cancel', 'fiscal_note', n.id, { status: ['authorized', 'canceled'], justificativa: [null, just] });
      return pub(D.get('SELECT * FROM fiscal_notes WHERE id=?', n.id));
    }
    if (res.status < 300 && d.status !== 'erro_cancelamento') {
      D.run('UPDATE fiscal_notes SET cancel_reason=?, message=?, updated_at=? WHERE id=?', just, 'Cancelamento enviado; aguardando a confirmação.', D.now(), n.id);
      event(n, 'cancel', 'Cancelamento enviado', just, ctx.user.id);
      LOG(ctx, req, 'cancel_request', 'fiscal_note', n.id, { justificativa: [null, just] });
      return pub(D.get('SELECT * FROM fiscal_notes WHERE id=?', n.id));
    }
    const msg = errText(res); event(n, 'error', 'Cancelamento recusado', msg, ctx.user.id);
    fail(409, `Cancelamento recusado: ${msg}`);
  });

  on('POST', '/fiscal/notes/:id/cce', async (ctx, req, P) => {
    need(ctx, 'fiscal.emit');
    const b = await readJson(req), n = getNote(ctx, P.id);
    if (n.kind !== 'nfe' || n.status !== 'authorized') fail(409, 'Carta de correção só para NF-e autorizada');
    const text = V.str(b.correcao, { name: 'Correção', required: true, min: 15, max: 1000 });
    const res = await focus(tokenOf(ctx.company.id, n.environment), n.environment, 'POST', `/v2/nfe/${encodeURIComponent(n.ref)}/carta_correcao`, { correcao: text });
    const d = res.data || {};
    if (res.status < 300 && d.status === 'autorizado') {
      event(n, 'cce', `Carta de correção nº ${d.numero_carta_correcao || ''}`.trim(), text, ctx.user.id, { number: Number(d.numero_carta_correcao) || null, xml_path: d.caminho_xml_carta_correcao, pdf_path: d.caminho_pdf_carta_correcao });
      LOG(ctx, req, 'cce', 'fiscal_note', n.id, { correcao: [null, text] });
      return pub(D.get('SELECT * FROM fiscal_notes WHERE id=?', n.id));
    }
    const msg = errText(res); event(n, 'error', 'Carta de correção recusada', msg, ctx.user.id);
    fail(409, `Carta de correção recusada: ${msg}`);
  });

  // Arquivos (XML, DANFE/DANFCe/DANFSe, cancelamento, carta de correção): baixados da Focus com o token da empresa
  on('GET', '/fiscal/notes/:id/file', async (ctx, req, P) => {
    need(ctx, 'fiscal.view');
    const n = getNote(ctx, P.id), q = qs(req), type = V.oneOf(q.get('type'), ['xml', 'pdf', 'cancel', 'cce_xml', 'cce_pdf'], 'Arquivo');
    let p = type === 'xml' ? n.xml_path : type === 'pdf' ? n.pdf_path : type === 'cancel' ? n.cancel_xml_path : null;
    if (type.startsWith('cce')) { const e = D.get("SELECT * FROM fiscal_events WHERE id=? AND note_id=? AND company_id=? AND kind='cce'", String(q.get('event') || ''), n.id, ctx.company.id) || fail(404, 'Carta de correção não encontrada'); p = type === 'cce_xml' ? e.xml_path : e.pdf_path; }
    if (!p) fail(404, 'Arquivo ainda não disponível');
    const host = new URL(base(n.environment)).host;
    if (/^https?:\/\//i.test(p)) { const u = new URL(p); if (u.host !== host) return { url: u.href }; p = u.pathname + u.search; }
    if (!p.startsWith('/')) fail(404, 'Arquivo indisponível');
    let r;
    try { r = await fetch(base(n.environment) + p, { headers: { authorization: 'Basic ' + Buffer.from(tokenOf(ctx.company.id, n.environment) + ':').toString('base64') }, signal: AbortSignal.timeout(30000) }); }
    catch (_) { fail(502, 'Não foi possível baixar o arquivo da Focus NFe agora'); }
    if (!r.ok) fail(502, `A Focus NFe não entregou o arquivo (${r.status})`);
    const buf = Buffer.from(await r.arrayBuffer()); if (buf.length > 8 * 1024 * 1024) fail(502, 'Arquivo grande demais');
    const mime = (r.headers.get('content-type') || 'application/octet-stream').split(';')[0];
    const ext = /pdf/.test(mime) ? 'pdf' : /html/.test(mime) ? 'html' : /xml/.test(mime) || /xml/.test(type) || type === 'cancel' ? 'xml' : 'bin';
    const tag = type === 'cancel' ? '-cancelamento' : type.startsWith('cce') ? '-carta-correcao' : '';
    return { name: `${KINDS[n.kind]}-${n.number || n.ref}${tag}.${ext}`, mime, data: buf.toString('base64') };
  });
}

module.exports = { register, syncPending, KINDS, STATUS };
