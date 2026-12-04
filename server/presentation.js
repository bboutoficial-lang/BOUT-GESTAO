'use strict';
// Apresentação da BOUT (/apresentacao): história, expansão e segmentos atendidos.
// - Os perfis vêm do catálogo lançado (perfis disponíveis, sem "Outro segmento"): o número é sempre o real.
// - O agrupamento em segmentos é só visual. O oficial é o da equipe BOUT; cada pessoa logada pode ter o seu
//   ("minha seleção"), em presentation_user_layouts (usuário + empresa). Nada disso muda módulos, permissões ou perfis.
const D = require('./db');
const { fail, readJson, send, ipOf, rateLimit } = require('./http');
const { need } = require('./access');
const audit = require('./audit');

const GOAL = { profiles: 90, label: 'maio de 2027' };
const OTHER = 'outro';
const UNSORTED = 'Perfis a classificar';
// Nome de exibição de cada perfil (a identidade é a chave do catálogo)
const DISPLAY = { clinica: 'Médico de consultório', fisioterapia: 'Fisioterapeuta', odontologia: 'Dentista', psicologia: 'Psicólogo', nutricao: 'Nutricionista',
  estetica: 'Esteticista', barbearia: 'Barbeiro', academia: 'Academia', personal: 'Personal trainer', comercio: 'Comércio físico', vestuario: 'Lojista de vestuário',
  ecommerce: 'E-commerce', autopecas: 'Comerciante de autopeças', oficina: 'Mecânico automotivo', petshop: 'Pet shop', veterinaria: 'Veterinário',
  restaurante: 'Restaurante, bar ou lanchonete', agencia: 'Agência de marketing', consultoria: 'Consultoria', contabil: 'Escritório contábil', juridico: 'Escritório jurídico',
  servicos: 'Prestador de serviços' };
// Agrupamento padrão, na ordem em que os segmentos aparecem
const DEFAULT = [
  ['Medicina', ['clinica']], ['Fisioterapia', ['fisioterapia']], ['Odontologia', ['odontologia']], ['Psicologia', ['psicologia']], ['Nutrição', ['nutricao']],
  ['Beleza e estética', ['estetica', 'barbearia']], ['Academias e treinamento físico', ['academia', 'personal']],
  ['Comércio e e-commerce', ['comercio', 'vestuario', 'ecommerce']], ['Autopeças', ['autopecas']], ['Oficina mecânica', ['oficina']],
  ['Pet e veterinária', ['petshop', 'veterinaria']], ['Alimentação', ['restaurante']],
  ['Serviços profissionais', ['agencia', 'consultoria', 'contabil', 'juridico', 'servicos']],
];
const DEFAULT_GROUPS = Object.fromEntries(DEFAULT.flatMap(([g, ks]) => ks.map(k => [k, g])));
const DEFAULT_ORDER = DEFAULT.map(([g]) => g);

// Nome de grupo: espaços juntos, até 60 letras; comparação sem acento, maiúscula ou espaço sobrando
const cleanName = v => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, 60);
const nameKey = v => cleanName(v).normalize('NFD').replace(/[̀-ͯ]/g, '').toLocaleLowerCase('pt-BR');

function catalog() {
  const reg = require('./profiles').registry();
  return reg.filter(p => p.status === 'available' && p.key !== OTHER).map(p => ({ key: p.key, name: DISPLAY[p.key] || p.name }));
}

// Valida um agrupamento recebido: só perfis do catálogo, grupos com nome, mesma grafia para o mesmo grupo
function sanitize(input, keys, { allowHidden }) {
  const src = input && typeof input === 'object' ? input : {};
  const groups = {}, canon = new Map(), order = [];
  const g0 = src.groups && typeof src.groups === 'object' ? src.groups : {};
  for (const k of keys) {
    if (!(k in g0)) continue;
    const n = cleanName(g0[k]); if (!n) fail(400, 'Todo perfil precisa de um segmento com nome');
    const key = nameKey(n); if (!canon.has(key)) canon.set(key, n);
    groups[k] = canon.get(key);
  }
  for (const g of Array.isArray(src.order) ? src.order.slice(0, 200) : []) { const c = canon.get(nameKey(g)); if (c && !order.includes(c)) order.push(c); }
  const hidden = allowHidden && Array.isArray(src.hidden) ? [...new Set(src.hidden.filter(k => keys.includes(k)))] : [];
  return { groups, order, hidden };
}

function officialRow() { const r = D.get("SELECT layout_json, updated_at FROM presentation_layout WHERE id='official'"); return r ? { ...JSON.parse(r.layout_json), updated_at: r.updated_at } : null; }
function userLayout(ctx) { const r = D.get('SELECT layout_json FROM presentation_user_layouts WHERE user_id=? AND company_id=?', ctx.user.id, ctx.company.id); return r ? JSON.parse(r.layout_json) : null; }

// Junta padrão + oficial (+ o da pessoa): todo perfil do catálogo aparece uma vez, em um grupo
function resolve(profiles, official, mine) {
  const groups = {}, order = [];
  for (const p of profiles) groups[p.key] = (mine && mine.groups[p.key]) || (official && official.groups[p.key]) || DEFAULT_GROUPS[p.key] || UNSORTED;
  for (const g of [...((mine && mine.order) || []), ...((official && official.order) || []), ...DEFAULT_ORDER]) if (!order.includes(g)) order.push(g);
  return { groups, order, hidden: (mine && mine.hidden) || [] };
}

function payload(ctx) {
  const profiles = catalog(), official = officialRow(), mine = ctx ? userLayout(ctx) : null;
  return { goal: GOAL, profiles, official: resolve(profiles, official, null), mine: mine ? resolve(profiles, official, mine) : null,
    other_option: 'Outros segmentos', updated_at: official ? official.updated_at : null };
}

// Números e lista como a página mostra (o navegador refaz a mesma conta em public/js/apresentacao.js)
function view(profiles, layout) {
  const n = profiles.length, hidden = new Set(layout.hidden || []), all = new Map(), vis = new Map();
  for (const p of profiles) {
    const g = layout.groups[p.key] || UNSORTED;
    all.set(nameKey(g), g);
    if (hidden.has(p.key)) continue;
    if (!vis.has(g)) vis.set(g, []);
    vis.get(g).push(p.name);
  }
  const ix = g => { const i = layout.order.indexOf(g); return i < 0 ? layout.order.length : i; };
  const list = [...vis].sort(([a], [b]) => ix(a) - ix(b) || a.localeCompare(b, 'pt-BR'));
  const left = Math.max(0, GOAL.profiles - n);
  return { n, segs: all.size, list, partial: hidden.size > 0, shown: n - hidden.size, width: Math.min(100, (n / GOAL.profiles) * 100), left };
}
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
// Página pública já com os números e os segmentos oficiais (aparece completa no primeiro carregamento)
function pageHtml(tpl) {
  const data = payload(null), v = view(data.profiles, data.official);
  const T = {
    now: String(v.n), current: `${v.n === 1 ? 'perfil' : 'perfis'} em ${plural(v.segs, 'segmento', 'segmentos')}`, width: v.width.toFixed(2),
    progress: v.left ? `${v.left === 1 ? 'Falta 1 perfil' : `Faltam ${v.left} perfis`} para chegar à meta.` : `Meta de ${GOAL.profiles} perfis alcançada.`,
    goal: String(GOAL.profiles), goalLabel: esc(GOAL.label), groupTitle: `${plural(v.list.length, 'segmento atendido', 'segmentos atendidos')}`,
    list: v.list.map(([g, ns]) => `<li><b>${esc(g)}</b><small>${esc(ns.join(' · '))}</small></li>`).join(''),
    seed: JSON.stringify(data).replace(/</g, '\\u003c'),
  };
  return tpl.replace(/\{\{(\w+)\}\}/g, (m, k) => (k in T ? T[k] : m));
}

async function publicApi(req, res, p) {
  try {
    if (p !== '/api/public/apresentacao') fail(404, 'Não encontrado');
    rateLimit('pubapres:' + ipOf(req), 120, 15 * 6e4);
    if (req.method !== 'GET') fail(405, 'Método não permitido');
    return send(res, 200, payload(null));
  } catch (e) { return send(res, e.status || 500, { erro: e.status ? e.message : 'Erro interno' }); }
}

function register(on) {
  const LOG = (ctx, req, action, changes) => audit.log({ companyId: ctx.company.id, userId: ctx.user.id, action, entity: 'presentation', entityId: 'official', changes, ip: ipOf(req) });
  // Para quem está logado: o oficial, o da pessoa e se ela pode mudar o oficial
  on('GET', '/apresentacao', ctx => { need(ctx); return { ...payload(ctx), can_official: !!ctx.user.is_platform_admin }; });
  // Minha seleção (só desta pessoa nesta empresa). layout null volta ao oficial.
  on('PUT', '/apresentacao/minha', async (ctx, req) => {
    need(ctx);
    const b = await readJson(req, 40000), keys = catalog().map(p => p.key);
    if (b.layout === null) { D.run('DELETE FROM presentation_user_layouts WHERE user_id=? AND company_id=?', ctx.user.id, ctx.company.id); return payload(ctx); }
    const v = sanitize(b.layout, keys, { allowHidden: true });
    if (v.hidden.length >= keys.length) fail(400, 'Deixe pelo menos um perfil visível');
    D.run(`INSERT INTO presentation_user_layouts (user_id, company_id, layout_json, updated_at) VALUES (?,?,?,?)
      ON CONFLICT(user_id, company_id) DO UPDATE SET layout_json=excluded.layout_json, updated_at=excluded.updated_at`, ctx.user.id, ctx.company.id, JSON.stringify(v), D.now());
    return payload(ctx);
  });
  // Agrupamento oficial: só a equipe BOUT. Não esconde perfis (o progresso conta o catálogo lançado).
  on('PUT', '/apresentacao/oficial', async (ctx, req) => {
    need(ctx);
    if (!ctx.user.is_platform_admin) fail(403, 'Só a equipe BOUT muda a apresentação oficial');
    const b = await readJson(req, 40000), profiles = catalog(), v = sanitize(b.layout, profiles.map(p => p.key), { allowHidden: false });
    const before = resolve(profiles, officialRow(), null).groups;
    D.run(`INSERT INTO presentation_layout (id, layout_json, updated_by, updated_at) VALUES ('official',?,?,?)
      ON CONFLICT(id) DO UPDATE SET layout_json=excluded.layout_json, updated_by=excluded.updated_by, updated_at=excluded.updated_at`, JSON.stringify({ groups: v.groups, order: v.order }), ctx.user.id, D.now());
    const after = resolve(profiles, officialRow(), null).groups, moved = Object.keys(after).filter(k => after[k] !== before[k]).map(k => `${k}: ${before[k]} → ${after[k]}`);
    LOG(ctx, req, 'update', { moved });
    return payload(ctx);
  });
}

module.exports = { register, publicApi, pageHtml, view, catalog, resolve, sanitize, DEFAULT_GROUPS, GOAL };
