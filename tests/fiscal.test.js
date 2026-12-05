'use strict';
// BOUT Fiscal: token conferido na Focus NFe e guardado criptografado, configuração do emitente, NFC-e (síncrona) da
// venda do PDV, NF-e (assíncrona) avulsa com consulta, carta de correção e cancelamento, NFS-e da OS e avulsa com erro
// e "emitir de novo", arquivos, uma nota válida por venda, papéis e isolamento entre empresas.
// A Focus NFe aqui é um servidor falso local, só deste teste. Dados fictícios só neste teste local.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { startServer, client } = require('./helpers');

const GOOD = 'tokenHomologacaoFicticio123';
const SEEN = [], NOTES = new Map();
let FK, S, own, other, stockUser, PROD, PROD_SEM, CUST_PF, CUST_SEM;
const listen = h => new Promise(res => { const s = http.createServer(h); s.listen(0, () => res(s)); s.unref(); });
const signup = (c, name, email, companyName, extra = {}) => c.post('/api/auth/signup', { name, email, password: 'SenhaSegura123', companyName, remember: true, ...extra });

before(async () => {
  FK = await listen(async (req, res) => {
    let raw = ''; for await (const ch of req) raw += ch;
    const body = raw ? JSON.parse(raw) : null, auth = String(req.headers.authorization || ''), u = new URL(req.url, 'http://x');
    SEEN.push({ method: req.method, path: u.pathname, ref: u.searchParams.get('ref'), auth, body });
    const json = (st, o) => { res.writeHead(st, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (auth !== 'Basic ' + Buffer.from(GOOD + ':').toString('base64')) { res.writeHead(401, { 'content-type': 'text/html' }); return res.end('HTTP Basic: Access denied.'); }
    if (u.pathname.startsWith('/arquivos/')) { res.writeHead(200, { 'content-type': u.pathname.endsWith('.pdf') ? 'application/pdf' : 'application/xml' }); return res.end(u.pathname.endsWith('.pdf') ? '%PDF-1.4 ficticio' : '<nfeProc>ficticio</nfeProc>'); }
    let m;
    if (req.method === 'POST' && (m = u.pathname.match(/^\/v2\/(nfe|nfce|nfse)$/))) {
      const ref = u.searchParams.get('ref'), kind = m[1];
      if (kind === 'nfce') { const r = { status: 'autorizado', status_sefaz: '100', mensagem_sefaz: 'Autorizado o uso da NF-e', chave_nfe: 'NFe35261200000000000191650010000000151000000150', numero: '15', serie: '1', caminho_xml_nota_fiscal: `/arquivos/${ref}.xml`, caminho_danfe: `/arquivos/${ref}.pdf`, qrcode_url: 'https://www.homologacao.nfce.fazenda.sp.gov.br/qrcode?p=ficticio' }; NOTES.set(ref, r); return json(201, { cnpj_emitente: body.cnpj_emitente, ref, ...r }); }
      if (kind === 'nfe') { NOTES.set(ref, { status: 'autorizado', status_sefaz: '100', mensagem_sefaz: 'Autorizado o uso da NF-e', chave_nfe: 'NFe35261200000000000191550010000001011000001010', numero: '101', serie: '1', caminho_xml_nota_fiscal: `/arquivos/${ref}.xml`, caminho_danfe: `/arquivos/${ref}.pdf` }); return json(202, { cnpj_emitente: body.cnpj_emitente, ref, status: 'processando_autorizacao' }); }
      const bad = /ERRO/.test(body.servico.discriminacao);
      NOTES.set(ref, bad ? { status: 'erro_autorizacao', erros: [{ codigo: 'E160', mensagem: 'Inscrição municipal do prestador não confere', correcao: 'Confira a inscrição municipal' }] }
        : { status: 'autorizado', numero: '2026000077', codigo_verificacao: 'AB12CD34', url: 'https://prefeitura.ficticia/nfse?n=77', url_danfse: 'https://prefeitura.ficticia/nfse77.pdf', caminho_xml_nota_fiscal: `/arquivos/${ref}.xml` });
      return json(201, { ref, status: 'processando_autorizacao' });
    }
    if (req.method === 'GET' && (m = u.pathname.match(/^\/v2\/(nfe|nfce|nfse)\/([\w-]+)$/))) { const r = NOTES.get(m[2]); return r ? json(200, { ref: m[2], ...r }) : json(404, { codigo: 'nao_encontrado', mensagem: 'Nota fiscal não encontrada' }); }
    if (req.method === 'POST' && (m = u.pathname.match(/^\/v2\/nfe\/([\w-]+)\/carta_correcao$/))) return json(200, { status: 'autorizado', status_sefaz: '135', mensagem_sefaz: 'Evento registrado', numero_carta_correcao: 1, caminho_xml_carta_correcao: `/arquivos/${m[1]}-cce.xml`, caminho_pdf_carta_correcao: `/arquivos/${m[1]}-cce.pdf` });
    if (req.method === 'DELETE' && (m = u.pathname.match(/^\/v2\/(nfe|nfce|nfse)\/([\w-]+)$/))) { const r = NOTES.get(m[2]); if (!r || r.status !== 'autorizado') return json(422, { codigo: 'nfe_nao_autorizada', mensagem: 'Nota não autorizada' }); r.status = 'cancelado'; return json(200, { status: 'cancelado', status_sefaz: '135', mensagem_sefaz: 'Cancelamento registrado', caminho_xml_cancelamento: `/arquivos/${m[2]}-can.xml` }); }
    json(404, { codigo: 'nao_encontrado', mensagem: 'Rota fictícia não encontrada' });
  });
  const F = `http://localhost:${FK.address().port}`;
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth', FOCUS_URL_HOMOLOGACAO: F, FOCUS_URL_PRODUCAO: F });
  own = client(S.base); await signup(own, 'Dona', 'dona@fiscal.com', 'Loja Fiscal (fictícia)');
  other = client(S.base); await signup(other, 'Outra', 'outra@fiscal.com', 'Outra Loja (fictícia)');
  for (const m of ['fiscal', 'stock', 'pdv', 'operations']) assert.equal((await own.post(`/modules/${m}/toggle`, { enabled: true, withDependencies: true })).status, 200, m);
  assert.equal((await other.post('/modules/fiscal/toggle', { enabled: true, withDependencies: true })).status, 200);
  const roles = (await own.get('/team')).data.roles, inv = await own.post('/invites', { email: 'est@fiscal.com', roleId: roles.find(r => r.key === 'stock').id });
  stockUser = client(S.base); await signup(stockUser, 'Estoquista', 'est@fiscal.com', null, { invite: inv.data.link.split('#convite/')[1] });
  PROD = (await own.post('/stock/products', { name: 'Pastilha de freio (fictícia)', sku: 'PF-01', price_cents: 8990, ncm: '8708.30.90', fiscal_origin: 0, initial_qty_m: 20000, initial_cost_cents: 4000 })).data.id;
  PROD_SEM = (await own.post('/stock/products', { name: 'Brinde sem NCM (fictício)', sku: 'BR-01', price_cents: 1000, initial_qty_m: 5000 })).data.id;
  CUST_PF = (await own.post('/customers', { name: 'Carla Cliente (fictícia)', kind: 'pf', document: '529.982.247-25', email: 'carla@ficticia.com', zip: '01310100', street: 'Avenida Paulista', number: '1000', district: 'Bela Vista', city: 'São Paulo', state: 'SP' })).data.id;
  CUST_SEM = (await own.post('/customers', { name: 'Sem endereço (fictício)', kind: 'pf', document: '52998224725' })).data.id;
});
after(() => { S && S.stop(); FK && FK.close(); });

const emitter = { cnpj: '11.222.333/0001-81', razao_social: 'Loja Fiscal Ficticia LTDA', regime: '1', ie: '123456789', im: '998877', uf: 'SP', codigo_municipio: '3550308', cep: '01310100', logradouro: 'Rua Ficticia', numero: '1', bairro: 'Centro', municipio: 'São Paulo' };

test('configuração: token conferido na Focus, guardado sem aparecer, emitente validado', async () => {
  let st = (await own.get('/fiscal/setup')).data;
  assert.equal(st.environment, 'homologacao', 'começa em homologação');
  assert.ok(st.ready.nfce.some(m => /token/.test(m)), 'sem token não emite');
  assert.equal((await own.post('/fiscal/token', { environment: 'homologacao', token: 'curto' })).status, 400);
  const bad = await own.post('/fiscal/token', { environment: 'homologacao', token: 'tokenErradoFicticio999' });
  assert.equal(bad.status, 400, 'token recusado pela Focus (401) não é salvo'); assert.match(bad.data.erro, /recusou/);
  const ok = await own.post('/fiscal/token', { environment: 'homologacao', token: GOOD });
  assert.equal(ok.status, 200, JSON.stringify(ok.data)); assert.equal(ok.data.hint, GOOD.slice(-4));
  assert.ok(SEEN.some(r => r.method === 'GET' && /^\/v2\/nfe\/bout-teste-/.test(r.path)), 'conferiu numa consulta que não emite nada');
  st = (await own.get('/fiscal/setup')).data;
  assert.equal(st.tokens.homologacao.saved, true); assert.ok(!JSON.stringify(st).includes(GOOD), 'o token não volta para a tela');
  assert.equal((await own.put('/fiscal/settings', { emitter: { ...emitter, cnpj: '11.222.333/0001-82' } })).status, 400, 'CNPJ inválido');
  assert.equal((await own.put('/fiscal/settings', { emitter, defaults: { cfop_dentro: '1102' } })).status, 400, 'CFOP de entrada não serve para venda');
  assert.equal((await own.put('/fiscal/settings', { environment: 'producao', emitter })).status, 400, 'produção pede confirmação');
  assert.equal((await own.put('/fiscal/settings', { emitter, defaults: { item_lista_servico: '14.01', aliquota_iss: '2,5', pis_cst: '49', cofins_cst: '49' } })).status, 200);
  st = (await own.get('/fiscal/setup')).data;
  assert.deepEqual(st.ready, { nfe: [], nfce: [], nfse: [] }, 'tudo pronto para emitir');
  assert.equal(st.defaults.aliquota_iss, 2.5);
  assert.equal((await stockUser.get('/fiscal/setup')).status, 403, 'estoquista não vê o fiscal');
  assert.equal((await stockUser.post('/fiscal/token', { environment: 'homologacao', token: GOOD })).status, 403);
});

test('NFC-e da venda do PDV: autorizada na hora, uma só por venda, arquivo baixado com o token', async () => {
  const reg = (await own.post('/pdv/registers/open', { opening_cents: 10000 })).data.id;
  const sale = (await own.post('/pdv/sales', { register_id: reg, items: [{ product_id: PROD, qty_m: 2000 }], discount_cents: 980, payments: [{ method: 'pix', amount_cents: 17000 }] })).data;
  assert.ok(sale.id, JSON.stringify(sale));
  assert.equal((await own.post('/fiscal/notes', { kind: 'nfse', origin: 'pdv', origin_id: sale.id })).status, 400, 'venda não vira NFS-e');
  const r = await own.post('/fiscal/notes', { kind: 'nfce', origin: 'pdv', origin_id: sale.id });
  assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.status, 'authorized'); assert.equal(r.data.number, '15'); assert.equal(r.data.total_cents, 17000);
  const sent = SEEN.filter(x => x.method === 'POST' && x.path === '/v2/nfce').pop();
  assert.equal(sent.body.cnpj_emitente, '11222333000181');
  assert.equal(sent.body.items[0].codigo_ncm, '87083090'); assert.equal(sent.body.items[0].valor_bruto, 179.8); assert.equal(sent.body.items[0].valor_desconto, 9.8);
  assert.equal(sent.body.items[0].pis_situacao_tributaria, '49'); assert.equal(sent.body.items[0].pis_valor, 0);
  assert.deepEqual(sent.body.formas_pagamento, [{ forma_pagamento: '17', valor_pagamento: 170, tipo_integracao: '2' }], 'Pix = 17');
  assert.equal((await own.post('/fiscal/notes', { kind: 'nfce', origin: 'pdv', origin_id: sale.id })).status, 409, 'a mesma venda não tem duas NFC-e válidas');
  const f = await own.get(`/fiscal/notes/${r.data.id}/file?type=xml`);
  assert.equal(f.status, 200); assert.equal(Buffer.from(f.data.data, 'base64').toString(), '<nfeProc>ficticio</nfeProc>'); assert.match(f.data.name, /^NFC-e-15\.xml$/);
  assert.equal((await other.get('/fiscal/notes/' + r.data.id)).status, 404, 'outra empresa não vê a nota');
  assert.equal((await other.get(`/fiscal/notes/${r.data.id}/file?type=xml`)).status, 404);
  const src = (await own.get('/fiscal/sources?type=pdv')).data.rows.find(x => x.id === sale.id);
  assert.equal(src.notes, 'nfce', 'a venda aparece com a nota já emitida');
});

test('NF-e avulsa: exige NCM e endereço, processa, consulta, carta de correção e cancelamento', async () => {
  const semNcm = await own.post('/fiscal/notes', { kind: 'nfe', origin: 'manual', customer_id: CUST_PF, items: [{ product_id: PROD_SEM, qty_m: 1000, price_cents: 1000 }] });
  assert.equal(semNcm.status, 400); assert.match(semNcm.data.erro, /NCM/);
  const semEnd = await own.post('/fiscal/notes', { kind: 'nfe', origin: 'manual', customer_id: CUST_SEM, items: [{ product_id: PROD, qty_m: 1000, price_cents: 8990 }] });
  assert.equal(semEnd.status, 400); assert.match(semEnd.data.erro, /endereço/);
  const r = await own.post('/fiscal/notes', { kind: 'nfe', origin: 'manual', customer_id: CUST_PF, items: [{ product_id: PROD, qty_m: 3000, price_cents: 8990 }], payment: 'boleto' });
  assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.status, 'processing', 'NF-e é processada depois');
  const sent = SEEN.filter(x => x.method === 'POST' && x.path === '/v2/nfe').pop();
  assert.equal(sent.body.cpf_destinatario, '52998224725'); assert.equal(sent.body.uf_destinatario, 'SP'); assert.equal(sent.body.local_destino, 1);
  assert.equal(sent.body.items[0].cfop, '5102'); assert.equal(sent.body.valor_total, 269.7); assert.equal(sent.body.formas_pagamento[0].forma_pagamento, '15');
  assert.equal((await own.post(`/fiscal/notes/${r.data.id}/cce`, { correcao: 'Correção do texto' })).status, 409, 'carta só depois de autorizada');
  const rf = await own.post(`/fiscal/notes/${r.data.id}/refresh`);
  assert.equal(rf.status, 200); assert.equal(rf.data.status, 'authorized'); assert.equal(rf.data.number, '101'); assert.ok(rf.data.files.pdf);
  assert.equal((await own.post(`/fiscal/notes/${r.data.id}/cce`, { correcao: 'curta' })).status, 400);
  const cc = await own.post(`/fiscal/notes/${r.data.id}/cce`, { correcao: 'Corrige a descrição complementar do produto' });
  assert.equal(cc.status, 200, JSON.stringify(cc.data));
  const det = (await own.get('/fiscal/notes/' + r.data.id)).data, ev = det.events.find(e => e.kind === 'cce');
  assert.ok(ev && ev.has_pdf); assert.equal((await own.get(`/fiscal/notes/${r.data.id}/file?type=cce_pdf&event=${ev.id}`)).data.mime, 'application/pdf');
  assert.equal((await stockUser.post(`/fiscal/notes/${r.data.id}/cancel`, { justificativa: 'Venda desfeita pelo cliente' })).status, 403);
  assert.equal((await own.post(`/fiscal/notes/${r.data.id}/cancel`, { justificativa: 'curta' })).status, 400, 'justificativa de 15 a 255');
  const cn = await own.post(`/fiscal/notes/${r.data.id}/cancel`, { justificativa: 'Venda desfeita a pedido do cliente' });
  assert.equal(cn.status, 200, JSON.stringify(cn.data)); assert.equal(cn.data.status, 'canceled'); assert.ok(cn.data.files.cancel);
  assert.equal((await own.post(`/fiscal/notes/${r.data.id}/cancel`, { justificativa: 'Venda desfeita a pedido do cliente' })).status, 409, 'não cancela duas vezes');
});

test('NFS-e: da OS concluída (autorizada) e avulsa com erro da prefeitura, emitida de novo', async () => {
  const os = (await own.post('/operations/orders', { customer_id: CUST_PF, title: 'Revisão (fictícia)', items: [{ kind: 'service', description: 'Mão de obra da revisão', price_cents: 30000 }, { kind: 'product', product_id: PROD, description: 'Pastilha', qty_m: 1000, price_cents: 8990 }] })).data.id;
  assert.equal((await own.post('/fiscal/notes', { kind: 'nfse', origin: 'os', origin_id: os })).status, 409, 'OS em orçamento ainda não gera NFS-e');
  assert.equal((await own.post(`/operations/orders/${os}/approve`, { how: 'Por telefone (fictício)' })).status, 200);
  assert.equal((await own.post(`/operations/orders/${os}/status`, { status: 'in_progress' })).status, 200);
  const dn = await own.post(`/operations/orders/${os}/status`, { status: 'done' }); assert.equal(dn.status, 200, JSON.stringify(dn.data));
  const r = await own.post('/fiscal/notes', { kind: 'nfse', origin: 'os', origin_id: os });
  assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.status, 'processing'); assert.equal(r.data.total_cents, 30000, 'só os serviços entram na NFS-e');
  const sent = SEEN.filter(x => x.method === 'POST' && x.path === '/v2/nfse').pop().body;
  assert.equal(sent.prestador.inscricao_municipal, '998877'); assert.equal(sent.tomador.cpf, '52998224725'); assert.equal(sent.servico.item_lista_servico, '14.01'); assert.equal(sent.servico.aliquota, 2.5); assert.equal(sent.optante_simples_nacional, true);
  assert.match(sent.servico.discriminacao, /Mão de obra da revisão/); assert.doesNotMatch(sent.servico.discriminacao, /Pastilha/);
  const rf = (await own.post(`/fiscal/notes/${r.data.id}/refresh`)).data;
  assert.equal(rf.status, 'authorized'); assert.equal(rf.verification_code, 'AB12CD34');
  const pdf = await own.get(`/fiscal/notes/${r.data.id}/file?type=pdf`); assert.equal(pdf.data.url, 'https://prefeitura.ficticia/nfse77.pdf', 'arquivo da prefeitura abre direto, sem passar o token');

  const bad = await own.post('/fiscal/notes', { kind: 'nfse', origin: 'manual', customer_id: CUST_PF, description: 'Consultoria ERRO de teste', value_cents: 50000 });
  assert.equal(bad.status, 200);
  const er = (await own.post(`/fiscal/notes/${bad.data.id}/refresh`)).data;
  assert.equal(er.status, 'error'); assert.match(er.message, /Inscrição municipal do prestador não confere/); assert.match(er.message, /Confira a inscrição municipal/);
  const again = await own.post(`/fiscal/notes/${bad.data.id}/retry`);
  assert.equal(again.status, 200); assert.notEqual(again.data.id, bad.data.id, 'emitir de novo cria outra nota (referência nova)');
  assert.equal((await own.post(`/fiscal/notes/${rf.id}/retry`)).status, 409, 'só nota com erro é emitida de novo');

  const L = (await own.get('/fiscal/notes?kind=nfse')).data;
  assert.equal(L.totals.count, 3); assert.equal(L.totals.errors, 1); assert.equal(L.totals.authorized, 1);
  const bk = (await own.post('/fiscal/notes/bulk', { ids: [again.data.id, 'nao-existe'], action: 'refresh' })).data;
  assert.equal(bk.done, 1); assert.equal(bk.skipped[0].reason, 'Nota não encontrada');
  assert.equal((await other.get('/fiscal/notes')).data.totals.count, 0, 'a outra empresa não vê as notas');
});

test('NF-e do pedido de venda: frete rateado nos itens e somado ao total, uma nota válida por pedido', async () => {
  const o = (await own.post('/sales/orders', { customer_id: CUST_PF, items: [{ product_id: PROD, qty_m: 2000, unit_price_cents: 8990, discount_cents: 0 }], discount_cents: 980, freight_cents: 1500, freight_mode: 'recipient', payment_method: 'pix' })).data;
  assert.ok(o.id, JSON.stringify(o));
  assert.equal((await own.post('/fiscal/notes', { kind: 'nfce', origin: 'order', origin_id: o.id })).status, 400, 'pedido gera NF-e');
  const r = await own.post('/fiscal/notes', { kind: 'nfe', origin: 'order', origin_id: o.id });
  assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.total_cents, 17980 - 980 + 1500);
  const sent = SEEN.filter(x => x.method === 'POST' && x.path === '/v2/nfe').pop();
  assert.equal(sent.body.valor_frete, 15); assert.equal(sent.body.items[0].valor_frete, 15); assert.equal(sent.body.valor_total, 185); assert.equal(sent.body.modalidade_frete, 1);
  assert.deepEqual(sent.body.formas_pagamento.map(f => [f.forma_pagamento, f.valor_pagamento]), [['17', 185]]);
  assert.equal((await own.post('/fiscal/notes', { kind: 'nfe', origin: 'order', origin_id: o.id })).status, 409, 'uma NF-e válida por pedido');
  assert.equal((await own.get(`/sales/orders/${o.id}`)).data.notes_fiscal[0].kind, 'nfe');
});