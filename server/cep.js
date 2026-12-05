'use strict';
// Busca de endereço pelo CEP (consulta real, sem chave): ViaCEP e, se ele falhar, BrasilAPI.
// O navegador não fala com os serviços direto (CSP connect-src 'self'): passa por GET /cep/:cep, logado.
// CEP_API_URL (opcional, testes) troca a base do ViaCEP e desliga a reserva.
const { fail, rateLimit } = require('./http');
const { need } = require('./access');

const UF = ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'];
const cache = new Map(); // cep -> { at, v } (endereço ou null = não existe)
const TTL = 24 * 3600e3;

const digits = v => String(v ?? '').replace(/\D/g, '');
const clean = (v, max) => { const s = String(v ?? '').trim(); return s ? s.slice(0, max) : null; };

async function getJson(url) {
  const r = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(6000) });
  if (r.status === 404 || r.status === 400) return { notFound: true };
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}
async function viaCep(base, cep) {
  const j = await getJson(`${base}/ws/${cep}/json/`);
  if (j.notFound || j.erro) return null;
  return { zip: cep, street: clean(j.logradouro, 160), district: clean(j.bairro, 80), city: clean(j.localidade, 80), state: clean(j.uf, 2), ...(/^\d{7}$/.test(String(j.ibge || '')) ? { ibge: String(j.ibge) } : {}) };
}
async function brasilApi(cep) {
  const j = await getJson(`https://brasilapi.com.br/api/cep/v1/${cep}`);
  if (j.notFound) return null;
  return { zip: cep, street: clean(j.street, 160), district: clean(j.neighborhood, 80), city: clean(j.city, 80), state: clean(j.state, 2) };
}

async function lookup(raw) {
  const cep = digits(raw);
  if (cep.length !== 8) fail(400, 'CEP inválido: digite os 8 números');
  const hit = cache.get(cep);
  if (hit && Date.now() - hit.at < TTL) { if (!hit.v) fail(404, 'CEP não encontrado'); return hit.v; }
  const custom = (process.env.CEP_API_URL || '').replace(/\/$/, '');
  let v;
  try { v = await viaCep(custom || 'https://viacep.com.br', cep); }
  catch (e) {
    if (custom) fail(503, 'Busca de CEP indisponível agora. Preencha o endereço à mão.');
    try { v = await brasilApi(cep); } catch (_) { fail(503, 'Busca de CEP indisponível agora. Preencha o endereço à mão.'); }
  }
  if (v && !UF.includes(v.state)) v = null;
  if (cache.size > 5000) cache.clear();
  cache.set(cep, { at: Date.now(), v });
  if (!v) fail(404, 'CEP não encontrado');
  return v;
}

// Validação dos campos de endereço (usada no cadastro de clientes)
function readAddress(b, V) {
  const zip = digits(b.zip);
  if (b.zip && zip.length !== 8) fail(400, 'CEP inválido: digite os 8 números');
  const state = b.state ? String(b.state).trim().toUpperCase() : null;
  if (state && !UF.includes(state)) fail(400, 'UF inválida');
  return { zip: zip || null, street: V.str(b.street, { name: 'Rua', max: 160 }), number: V.str(b.number, { name: 'Número', max: 20 }),
    complement: V.str(b.complement, { name: 'Complemento', max: 80 }), district: V.str(b.district, { name: 'Bairro', max: 80 }), state };
}
// "Rua X, 10 - Apto 2 - Bairro - Cidade/UF - CEP 00000-000" (para documentos e entregas)
function formatAddress(c) {
  if (!c) return '';
  const fz = c.zip ? `CEP ${c.zip.slice(0, 5)}-${c.zip.slice(5)}` : '';
  const line1 = [c.street, c.number].filter(Boolean).join(', ');
  const cityUf = [c.city, c.state].filter(Boolean).join('/');
  return [line1, c.complement, c.district, cityUf, fz].filter(Boolean).join(' - ');
}

function register(on) {
  on('GET', '/cep/:cep', async (ctx, req, P) => {
    need(ctx);
    rateLimit('cep:' + ctx.user.id, 120, 60e3);
    return lookup(P.cep);
  });
}

module.exports = { register, lookup, readAddress, formatAddress, UF };
