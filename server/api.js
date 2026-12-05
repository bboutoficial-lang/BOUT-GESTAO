'use strict';
// API v1 do BOUT Business. Toda rota passa por: sessão válida → empresa ativa com vínculo ativo → permissão (plano + módulo + função).
// Todas as consultas de dados empresariais filtram por company_id do contexto, nunca por valor vindo do navegador.
const D = require('./db');
const C = require('./catalog');
const { fail, send, readJson, ipOf, V } = require('./http');
const { context, can, need } = require('./access');
const auth = require('./auth');
const audit = require('./audit');
const Bulk = require('./bulk');
const mail = require('./mail');
const { PRESETS, BASE_KEYS, validateBase } = require('../public/js/theme-core.js');
const profiles = require('./profiles');
const Limits = require('./limits');

const routes = [];
const on = (method, pattern, handler) => routes.push({ method, re: new RegExp('^/api/v1' + pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), handler });

const pick = (o, keys) => Object.fromEntries(keys.filter(k => o[k] !== undefined).map(k => [k, o[k]]));
const today = () => new Date().toISOString().slice(0, 10);
const LOG = (ctx, req, action, entity, entityId, changes) => audit.log({ companyId: ctx.company.id, userId: ctx.user.id, action, entity, entityId, changes, ip: ipOf(req) });
const notify = (companyId, userId, n) => D.run('INSERT OR IGNORE INTO notifications (id, company_id, user_id, kind, title, body, link, dedupe_key, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
  D.uuid(), companyId, userId, n.kind, n.title, n.body || null, n.link || null, n.dedupe || null, D.now());
const isMember = (companyId, userId) => !!D.get("SELECT 1 FROM memberships WHERE company_id=? AND user_id=? AND status='active'", companyId, userId);
const labelsOf = cid => Object.fromEntries(D.all('SELECT module_key, label FROM module_labels WHERE company_id=?', cid).map(r => [r.module_key, r.label]));

/* ================= bootstrap ================= */
function themeRow(id) { return D.get('SELECT * FROM themes WHERE id=?', id); }
function brandingOf(cid) {
  const b = D.get('SELECT * FROM company_branding WHERE company_id=?', cid);
  const th = themeRow(b.theme_id) || themeRow('preset:bout-original');
  return { themeId: th.id, themeName: th.name, presetKey: th.preset_key, light: JSON.parse(th.tokens_light), dark: JSON.parse(th.tokens_dark),
    colorMode: b.color_mode, displayName: b.display_name, logo: b.logo_data, icon: b.icon_data };
}
// Quadro "Empresa" dos impressos: nome, razão social, CNPJ/IE e endereço (do emitente fiscal, quando houver), telefone e e-mail
function printCompanyOf(c) {
  const b = D.get('SELECT display_name FROM company_branding WHERE company_id=?', c.id) || {};
  const bp = D.get('SELECT legal_name, cpf_cnpj, email, phone FROM billing_profiles WHERE company_id=?', c.id) || {};
  let em = {}; try { em = JSON.parse((D.get('SELECT emitter_json FROM fiscal_settings WHERE company_id=?', c.id) || {}).emitter_json || '{}') || {}; } catch (_) { em = {}; }
  const city = (D.get('SELECT city FROM units WHERE company_id=? AND archived_at IS NULL ORDER BY is_primary DESC, created_at LIMIT 1', c.id) || {}).city;
  const address = [[em.logradouro, em.numero].filter(Boolean).join(', '), em.complemento, em.bairro, [em.municipio, em.uf].filter(Boolean).join('/'), em.cep ? 'CEP ' + String(em.cep).replace(/^(\d{5})(\d{3})$/, '$1-$2') : ''].filter(Boolean).join(' · ') || city || '';
  return { name: b.display_name || c.name, legal_name: em.razao_social || bp.legal_name || '', document: em.cnpj || bp.cpf_cnpj || '', ie: em.ie || '', phone: em.telefone || bp.phone || '', email: bp.email || '', address };
}
function prefs(ctx, key) {
  const r = D.get('SELECT value_json FROM user_preferences WHERE user_id=? AND company_id=? AND key=?', ctx.user.id, ctx.company.id, key);
  return r ? JSON.parse(r.value_json) : null;
}
function overdueNotifications(ctx) {
  // Gera avisos de tarefas atrasadas (uma vez por tarefa e por dia)
  const t = today();
  for (const task of D.all(`SELECT id, title FROM tasks WHERE company_id=? AND assignee_user_id=? AND status IN ('open','in_progress') AND archived_at IS NULL AND due_date < ? LIMIT 50`, ctx.company.id, ctx.user.id, t))
    notify(ctx.company.id, ctx.user.id, { kind: 'task_overdue', title: 'Tarefa atrasada', body: task.title, link: '#/tarefas', dedupe: `overdue:${task.id}:${t}` });
}

// Pacote da profissão da empresa (principal + segunda profissão): módulos na ordem do perfil e o painel próprio.
// O menu de cada pessoa nasce nessa ordem (ex.: Barbearia → Início, Barbearia, Agenda, Financeiro, Estoque, Clientes).
// Partes de cada módulo que existem para esta empresa (as de uma profissão só aparecem para ela). Sai sem o 4º campo.
function sectionsFor(cid) {
  const keys = new Set(), cp = D.get('SELECT profile_key FROM company_profiles WHERE company_id=?', cid); if (cp) keys.add(cp.profile_key);
  const ans = D.get('SELECT answers_json FROM onboarding_answers WHERE company_id=?', cid); try { const s2 = ans && JSON.parse(ans.answers_json).segment2; if (s2) keys.add(s2); } catch (_) {}
  const ok = c => !c || (c[0] === '!' ? !keys.has(c.slice(1)) : keys.has(c));
  return Object.fromEntries(Object.entries(C.MODULE_SECTIONS).map(([m, L]) => [m, L.filter(s => ok(s[3])).map(s => s.slice(0, 3))]));
}
// Partes de módulo escondidas pela empresa (Monte seu app): { finance: ['dre', ...] }
function hiddenSections(cid) {
  const out = {};
  for (const r of D.all('SELECT module_key, section_key FROM company_module_sections WHERE company_id=? AND enabled=0', cid))
    if ((C.MODULE_SECTIONS[r.module_key] || []).some(s => s[0] === r.section_key)) (out[r.module_key] = out[r.module_key] || []).push(r.section_key);
  return out;
}
function professionPackage(cid) {
  const cp = D.get('SELECT profile_key FROM company_profiles WHERE company_id=?', cid); if (!cp) return null;
  const reg = profiles.registry(), p = reg.find(x => x.key === cp.profile_key); if (!p) return null;
  const ans = D.get('SELECT answers_json FROM onboarding_answers WHERE company_id=?', cid);
  let s2 = null; try { s2 = ans && JSON.parse(ans.answers_json).segment2; } catch (_) {}
  const p2 = s2 && s2 !== p.key ? reg.find(x => x.key === s2) : null;
  return { key: p.key, name: p.name, home_module: p.home_module || null, second: p2 ? p2.name : null,
    modules: [...new Set([...p.modules.map(m => m.key), ...(p2 ? p2.modules.map(m => m.key) : [])])] };
}

on('GET', '/bootstrap', ctx => {
  const base = { user: { ...auth.pubUser(ctx.user), legalPro: require('./legal').isPro(ctx.user.id), accountingPro: require('./accounting').isPro(ctx.user.id), agendaPro: require('./agendas').isPro(ctx.user.id) }, companies: auth.userCompanies(ctx.user.id), canCreateCompany: process.env.ALLOW_SIGNUP === '1' || !!ctx.user.is_platform_admin };
  if (ctx.company && can(ctx, 'live.view')) base.liveNow = require('./live').liveNow(ctx.company.id);
  base.areaVideos = require('./academy').areaVideos();   // aula em vídeo de cada área (botão no topo)
  if (!ctx.company) return base;
  if (can(ctx, 'tasks.view')) overdueNotifications(ctx);
  if (can(ctx, 'my_day.view')) dueReminders(ctx);
  const c = ctx.company;
  const mods = D.all('SELECT key, name, icon, status, always_on FROM modules ORDER BY sort');
  const plan = D.get('SELECT p.id, p.name, s.status FROM subscriptions s JOIN plans p ON p.id=s.plan_id WHERE s.company_id=?', c.id);
  return { ...base,
    company: { id: c.id, name: c.name, segment: c.segment, onboarded: !!c.onboarding_completed_at, requireMfaAdmins: !!c.require_mfa_admins },
    role: { key: ctx.membership.role_key, name: ctx.membership.role_name },
    permissions: [...ctx.perms],
    plan,
    blocked: !!ctx.modules.blocked,
    modules: mods.map(m => ({ key: m.key, name: m.name, icon: m.icon, status: m.status, inPlan: ctx.modules.inPlan.has(m.key), active: ctx.modules.active.has(m.key) })),
    labels: labelsOf(c.id),
    branding: brandingOf(c.id),
    printCompany: printCompanyOf(c),
    whiteLabel: (({ hide_bout, report_logo, report_footer }) => ({ hide_bout, report_logo, report_footer }))(require('./whitelabel').effective(c.id)),
    prefs: { nav: prefs(ctx, 'nav'), dashboard: prefs(ctx, 'dashboard') },
    unread: D.get('SELECT count(*) n FROM notifications WHERE company_id=? AND user_id=? AND read_at IS NULL', c.id, ctx.user.id).n,
    units: D.all('SELECT id, name, is_primary FROM units WHERE company_id=? AND archived_at IS NULL ORDER BY is_primary DESC, name', c.id),
    work: { owner: require('./earnings').isOwner(ctx), professional: require('./earnings').myResources(ctx).length > 0 },
    pkg: professionPackage(c.id),
    hiddenSections: hiddenSections(c.id),
    sections: sectionsFor(c.id),
    mail: mail.configured(),
  };
});

/* ================= onboarding ================= */
// Perfis profissionais: registro navegável com versão e estado (Em desenvolvimento / Disponível)
const FLAG = { s: 'sells_products', v: 'provides_services', a: 'uses_scheduling', e: 'has_inventory', o: 'sells_online', t: 'has_sales_team' };
on('GET', '/onboarding/options', () => ({
  segments: profiles.registry().map(p => { const h = C.SEGMENT_HINTS[p.key] || ['outros', '', '']; return { ...pick(p, ['key', 'name', 'version', 'status', 'home', 'home_module']), area: h[0], keywords: h[1], flags: [...h[2]].map(c => FLAG[c]).filter(Boolean) }; }),
  areas: C.AREAS.map(([key, name]) => ({ key, name })), questions: C.PROFILE_Q,
  team_modes: profiles.TEAM, goals: C.GOALS.map(([key, name]) => ({ key, name })), presets: PRESETS }));
// Respostas do onboarding guiado (perfil da empresa), para a consultoria e a IA usarem depois.
on('GET', '/onboarding/answers', ctx => {
  need(ctx, 'settings.company');
  const r = D.get('SELECT answers_json, updated_at FROM onboarding_answers WHERE company_id=?', ctx.company.id);
  return r ? { ...JSON.parse(r.answers_json), updated_at: r.updated_at } : null;
});

function recommend(ans, ctx) {
  const seg = C.SEGMENTS.find(s => s.key === ans.segment) || C.SEGMENTS.find(s => s.key === 'outro');
  const seg2 = ans.segment2 && C.SEGMENTS.find(s => s.key === ans.segment2);   // segunda profissão: soma os módulos; o tema é o da primeira
  const set = new Set(['customers', 'tasks', 'my_day', ...seg.modules, ...(seg2 ? seg2.modules : [])]);
  if (ans.uses_scheduling) set.add('schedule');
  if (ans.has_inventory) set.add('stock');
  if (ans.sells_products && !ans.sells_online) set.add('pdv');
  if (ans.sells_online) set.add('commerce');
  if (ans.has_sales_team) set.add('crm');
  if (ans.provides_services && !set.has('schedule')) set.add('operations');
  const goals = ans.goals || [];
  if (goals.includes('organizar_financeiro') || goals.includes('reduzir_custos')) set.add('finance');
  if (goals.includes('marketing')) set.add('marketing');
  if (goals.includes('automatizar')) set.add('automations');
  if (goals.includes('gerir_equipe')) set.add('people');
  if (goals.includes('vender_mais')) set.add('crm');
  if (goals.includes('organizar_agenda')) set.add('schedule');
  if (goals.includes('controlar_estoque')) set.add('stock');
  const pf = ans.profile || {};
  if ((pf.channels || []).includes('whatsapp')) set.add('inbox');
  if ((pf.channels || []).some(c => c === 'redes' || c === 'google')) set.add('marketing');
  if ((pf.channels || []).includes('marketplace')) set.add('commerce');
  if ((pf.billing || []).includes('balcao')) set.add('pdv');
  if ((pf.billing || []).includes('contrato')) set.add('documents');
  if ((pf.billing || []).includes('orcamento') && !['health', 'aesthetics', 'pet', 'restaurant'].some(k => set.has(k))) set.add('operations');
  if (ans.team_mode === 'solo') set.delete('people');   // quem trabalha sozinho não precisa da gestão de equipe
  const mods = D.all('SELECT key, name, icon, status, description FROM modules ORDER BY sort');
  // pacote da profissão (vem marcado e aparece primeiro); o resto vem das respostas
  const pkg = new Set([...seg.modules, ...(seg2 ? seg2.modules : [])]);
  return {
    theme: seg.theme, name: seg.name, name2: seg2 ? seg2.name : null,
    modules: mods.filter(m => set.has(m.key)).map(m => ({ ...m, inPlan: ctx.modules.inPlan.has(m.key), pkg: pkg.has(m.key) })).sort((a, b) => b.pkg - a.pkg),
  };
}
function readAnswers(b) {
  const seg = V.oneOf(b.segment, C.SEGMENTS.map(s => s.key), 'Segmento');
  const goals = Array.isArray(b.goals) ? b.goals.filter(g => C.GOALS.some(x => x[0] === g)) : [];
  const team_mode = profiles.readTeam(b.team_mode);
  // até 2 profissões (ex.: autopeças e oficina); a segunda é opcional e não pode repetir a primeira nem ser "outro"
  const s2 = b.segment2 ? V.oneOf(b.segment2, C.SEGMENTS.map(s => s.key), 'Segunda profissão') : null;
  const segment2 = s2 && s2 !== seg && s2 !== 'outro' && seg !== 'outro' ? s2 : null;
  return { segment: seg, segment2, team_mode,
    employees_range: team_mode === 'solo' ? '1' : V.oneOf(b.employees_range, ['1', '2-5', '6-20', '21-50', '51-200', '200+'], 'Número de colaboradores', null),
    units_planned: b.units_planned ? Math.max(1, Math.min(999, parseInt(b.units_planned, 10) || 1)) : null,
    sells_products: V.bool(b.sells_products), provides_services: V.bool(b.provides_services), uses_scheduling: V.bool(b.uses_scheduling),
    has_inventory: V.bool(b.has_inventory), sells_online: V.bool(b.sells_online), has_sales_team: V.bool(b.has_sales_team), goals, profile: readProfile(b.profile) };
}
// Perfil montado nas perguntas guiadas: só valores conhecidos entram.
function readProfile(p) {
  if (!p || typeof p !== 'object') return {};
  const many = (v, k) => (Array.isArray(v) ? [...new Set(v.filter(x => C.PROFILE_Q[k].some(q => q[0] === x)))] : []);
  return { channels: many(p.channels, 'channels'), billing: many(p.billing, 'billing'), pains: many(p.pains, 'pains'),
    where: C.PROFILE_Q.where.some(q => q[0] === p.where) ? p.where : null,
    search: V.str(p.search, { name: 'Profissão digitada', max: 80 }) || null,
    specialty: V.str(p.specialty, { name: 'Especialidade', max: 120 }) || null };
}
on('POST', '/onboarding/recommend', async (ctx, req) => { need(ctx, 'settings.company'); return recommend(readAnswers(await readJson(req)), ctx); });

on('POST', '/onboarding/complete', async (ctx, req) => {
  need(ctx, 'settings.company');
  const b = await readJson(req);
  const a = readAnswers(b);
  const name = V.str(b.name, { name: 'Nome da empresa', required: true, max: 120 });
  const preset = PRESETS.find(p => p.key === b.theme) || PRESETS[0];
  const colorMode = V.oneOf(b.colorMode, ['light', 'dark', 'auto'], 'Tema', preset.mode);
  const wanted = new Set(Array.isArray(b.modules) ? b.modules : []);
  const prof = profiles.registry().find(p => p.key === a.segment);
  if (!prof || prof.status !== 'available') fail(409, 'Esse perfil ainda está em desenvolvimento. Escolha outro ou "Outro segmento".');
  const prof2 = a.segment2 && profiles.registry().find(p => p.key === a.segment2);
  if (a.segment2 && (!prof2 || prof2.status !== 'available')) fail(409, 'A segunda profissão ainda está em desenvolvimento. Escolha outra.');
  D.tx(() => {
    const t = D.now(), cid = ctx.company.id;
    D.run(`UPDATE companies SET name=?, segment=?, employees_range=?, units_planned=?, sells_products=?, provides_services=?, uses_scheduling=?,
      has_inventory=?, sells_online=?, has_sales_team=?, onboarding_completed_at=?, updated_at=? WHERE id=?`,
      name, a.segment, a.employees_range, a.units_planned, a.sells_products, a.provides_services, a.uses_scheduling, a.has_inventory, a.sells_online, a.has_sales_team, t, t, cid);
    D.run('DELETE FROM company_goals WHERE company_id=?', cid);
    for (const g of a.goals) D.run('INSERT INTO company_goals (company_id, goal) VALUES (?,?)', cid, g);
    // Só módulos prontos e incluídos no plano são ativados; dependências entram junto
    const avail = new Set(D.all("SELECT key FROM modules WHERE status='available' AND always_on=0").map(r => r.key).filter(k => ctx.modules.inPlan.has(k)));
    const deps = D.all('SELECT module_key, depends_on FROM module_dependencies');
    for (const k of [...wanted]) for (const d of deps) if (d.module_key === k) wanted.add(d.depends_on);
    for (const k of avail) D.run(`INSERT INTO company_modules (company_id, module_key, enabled, changed_at, changed_by) VALUES (?,?,?,?,?)
      ON CONFLICT(company_id, module_key) DO UPDATE SET enabled=excluded.enabled, changed_at=excluded.changed_at, changed_by=excluded.changed_by`, cid, k, wanted.has(k) ? 1 : 0, t, ctx.user.id);
    D.run('UPDATE company_branding SET theme_id=?, color_mode=?, updated_at=?, updated_by=? WHERE company_id=?', 'preset:' + preset.key, colorMode, t, ctx.user.id, cid);
    LOG(ctx, req, 'complete', 'onboarding', cid, { segment: a.segment, segment2: a.segment2, theme: preset.key, modules: [...wanted].filter(k => avail.has(k)) });
    const ans = JSON.stringify({ segment: a.segment, segment2: a.segment2, team_mode: a.team_mode, employees_range: a.employees_range, units_planned: a.units_planned, goals: a.goals, profile: a.profile,
      flags: Object.fromEntries(Object.values(FLAG).map(k => [k, !!a[k]])) });
    D.run('INSERT INTO onboarding_answers (company_id, answers_json, created_at, updated_at) VALUES (?,?,?,?) ON CONFLICT(company_id) DO UPDATE SET answers_json=excluded.answers_json, updated_at=excluded.updated_at', cid, ans, t, t);
    // Perfil profissional na versão atual: nomes do menu e dados iniciais (os módulos são os escolhidos acima)
    profiles.apply(ctx, req, { key: a.segment, teamMode: a.team_mode, source: 'onboarding', enableModules: false });
    if (a.segment2) profiles.apply(ctx, req, { key: a.segment2, teamMode: a.team_mode, source: 'onboarding', enableModules: false, extra: true });
  });
  return { ok: true };
});

/* ================= empresa e unidades ================= */
on('GET', '/company', ctx => {
  need(ctx, 'settings.company');
  const c = ctx.company;
  return { ...pick(c, ['id', 'name', 'segment', 'employees_range', 'units_planned', 'sells_products', 'provides_services', 'uses_scheduling', 'has_inventory', 'sells_online', 'has_sales_team']),
    require_mfa_admins: !!c.require_mfa_admins, goals: D.all('SELECT goal FROM company_goals WHERE company_id=?', c.id).map(r => r.goal),
    segments: C.SEGMENTS.map(s => pick(s, ['key', 'name'])) };
});
on('PUT', '/company', async (ctx, req) => {
  need(ctx, 'settings.company');
  const b = await readJson(req), c = ctx.company;
  const next = { name: V.str(b.name, { name: 'Nome', required: true, max: 120 }),
    segment: b.segment ? V.oneOf(b.segment, C.SEGMENTS.map(s => s.key), 'Segmento') : c.segment,
    require_mfa_admins: b.require_mfa_admins === undefined ? c.require_mfa_admins : V.bool(b.require_mfa_admins) };
  D.run('UPDATE companies SET name=?, segment=?, require_mfa_admins=?, updated_at=? WHERE id=?', next.name, next.segment, next.require_mfa_admins, D.now(), c.id);
  LOG(ctx, req, 'update', 'company', c.id, audit.diff(c, next));
  return { ok: true };
});

on('GET', '/units', ctx => { need(ctx); return D.all('SELECT id, name, city, is_primary, archived_at FROM units WHERE company_id=? ORDER BY archived_at IS NOT NULL, is_primary DESC, name', ctx.company.id); });
on('POST', '/units', async (ctx, req) => {
  need(ctx, 'units.manage');
  const b = await readJson(req), id = D.uuid();
  const name = V.str(b.name, { name: 'Nome da unidade', required: true, max: 80 });
  if (D.get('SELECT 1 FROM units WHERE company_id=? AND name=?', ctx.company.id, name)) fail(409, 'Já existe uma unidade com esse nome');
  Limits.check(ctx.company.id, 'units');
  D.run('INSERT INTO units (id, company_id, name, city, created_at, updated_at) VALUES (?,?,?,?,?,?)', id, ctx.company.id, name, V.str(b.city, { name: 'Cidade', max: 80 }), D.now(), D.now());
  LOG(ctx, req, 'create', 'unit', id, { name });
  return { id };
});
on('PUT', '/units/:id', async (ctx, req, P) => {
  need(ctx, 'units.manage');
  const u = D.get('SELECT * FROM units WHERE id=? AND company_id=?', P.id, ctx.company.id); if (!u) fail(404, 'Unidade não encontrada');
  const b = await readJson(req);
  const next = { name: V.str(b.name, { name: 'Nome da unidade', required: true, max: 80 }), city: V.str(b.city, { name: 'Cidade', max: 80 }) };
  if (D.get('SELECT 1 FROM units WHERE company_id=? AND name=? AND id<>?', ctx.company.id, next.name, u.id)) fail(409, 'Já existe uma unidade com esse nome');
  let archived = u.archived_at;
  if (b.archived !== undefined) {
    if (b.archived && u.is_primary) fail(400, 'A unidade principal não pode ser arquivada');
    archived = b.archived ? D.now() : null;
    if (!archived && u.archived_at) Limits.check(ctx.company.id, 'units');
  }
  D.run('UPDATE units SET name=?, city=?, archived_at=?, updated_at=? WHERE id=?', next.name, next.city, archived, D.now(), u.id);
  LOG(ctx, req, 'update', 'unit', u.id, audit.diff(u, { ...next, archived_at: archived }));
  return { ok: true };
});

/* ================= módulos e planos ================= */
on('GET', '/modules', ctx => {
  need(ctx);
  const features = D.all('SELECT module_key, feature FROM module_features ORDER BY sort');
  const deps = D.all('SELECT module_key, depends_on FROM module_dependencies');
  const plans = D.all('SELECT pm.module_key, p.name, p.sort FROM plan_modules pm JOIN plans p ON p.id=pm.plan_id ORDER BY p.sort');
  const labels = labelsOf(ctx.company.id), hid = hiddenSections(ctx.company.id), secs = sectionsFor(ctx.company.id);
  return D.all('SELECT * FROM modules ORDER BY sort').map(m => ({
    sections: (secs[m.key] || []).map(([key, name, icon]) => ({ key, name, icon, enabled: !(hid[m.key] || []).includes(key) })),
    key: m.key, name: m.name, label: labels[m.key] || null, description: m.description, icon: m.icon, category: m.category, status: m.status,
    core: !!m.is_core, alwaysOn: !!m.always_on, inPlan: ctx.modules.inPlan.has(m.key), active: ctx.modules.active.has(m.key),
    features: features.filter(f => f.module_key === m.key).map(f => f.feature),
    dependsOn: deps.filter(d => d.module_key === m.key).map(d => d.depends_on),
    requiredBy: deps.filter(d => d.depends_on === m.key).map(d => d.module_key),
    minPlan: (plans.find(p => p.module_key === m.key) || {}).name || null,
  }));
});

on('POST', '/modules/:key/toggle', async (ctx, req, P) => {
  need(ctx, 'modules.manage');
  const b = await readJson(req), enable = !!b.enabled;
  const m = D.get('SELECT * FROM modules WHERE key=?', P.key); if (!m) fail(404, 'Módulo não encontrado');
  if (m.always_on) fail(400, `${m.name} faz parte do núcleo e fica sempre ativo`);
  if (m.status !== 'available') fail(400, `${m.name} ainda está em desenvolvimento e não pode ser ativado`);
  if (enable && !ctx.modules.inPlan.has(m.key)) fail(402, `${m.name} não está incluído no plano atual`);
  const deps = D.all('SELECT * FROM module_dependencies');
  const name = k => (D.get('SELECT name FROM modules WHERE key=?', k) || {}).name || k;
  const changes = [];
  if (enable) {
    const missing = deps.filter(d => d.module_key === m.key && !ctx.modules.active.has(d.depends_on)).map(d => d.depends_on);
    if (missing.length && !b.withDependencies) fail(409, `${m.name} precisa de: ${missing.map(name).join(', ')}`, { missing: missing.map(k => ({ key: k, name: name(k) })) });
    for (const k of missing) {
      const dm = D.get('SELECT * FROM modules WHERE key=?', k);
      if (dm.status !== 'available' || !ctx.modules.inPlan.has(k)) fail(409, `${m.name} depende de ${dm.name}, que não está disponível`);
      changes.push(k);
    }
    changes.push(m.key);
  } else {
    const dependents = deps.filter(d => d.depends_on === m.key && ctx.modules.active.has(d.module_key)).map(d => d.module_key);
    if (dependents.length) fail(409, `Desative antes: ${dependents.map(name).join(', ')}. ${dependents.length > 1 ? 'Eles dependem' : 'Ele depende'} de ${m.name}.`, { dependents: dependents.map(k => ({ key: k, name: name(k) })) });
    changes.push(m.key);
  }
  D.tx(() => {
    for (const k of changes) D.run(`INSERT INTO company_modules (company_id, module_key, enabled, changed_at, changed_by) VALUES (?,?,?,?,?)
      ON CONFLICT(company_id, module_key) DO UPDATE SET enabled=excluded.enabled, changed_at=excluded.changed_at, changed_by=excluded.changed_by`, ctx.company.id, k, enable ? 1 : 0, D.now(), ctx.user.id);
    LOG(ctx, req, enable ? 'enable' : 'disable', 'module', m.key, { modules: changes });
  });
  return { ok: true, changed: changes }; // dados do módulo são sempre preservados
});

// Monte seu app: ligar/desligar uma parte do módulo (ex.: só Contas a pagar no Financeiro). Pelo menos uma parte fica ligada.
on('PUT', '/modules/:key/sections/:section', async (ctx, req, P) => {
  need(ctx, 'modules.manage');
  const list = sectionsFor(ctx.company.id)[P.key]; if (!list || !list.length) fail(404, 'Este módulo não tem partes para escolher');
  const sec = list.find(s => s[0] === P.section); if (!sec) fail(404, 'Parte não encontrada');
  const b = await readJson(req), enabled = V.bool(b.enabled); if (enabled === null) fail(400, 'Informe se a parte fica ligada');
  const hid = hiddenSections(ctx.company.id)[P.key] || [];
  if (!enabled && list.every(s => s[0] === P.section || hid.includes(s[0]))) fail(409, 'Deixe pelo menos uma parte ligada. Para não usar o módulo, desligue o módulo inteiro.');
  D.tx(() => {
    D.run(`INSERT INTO company_module_sections (company_id, module_key, section_key, enabled, changed_at, changed_by) VALUES (?,?,?,?,?,?)
      ON CONFLICT(company_id, module_key, section_key) DO UPDATE SET enabled=excluded.enabled, changed_at=excluded.changed_at, changed_by=excluded.changed_by`, ctx.company.id, P.key, P.section, enabled, D.now(), ctx.user.id);
    LOG(ctx, req, enabled ? 'enable' : 'disable', 'module_section', `${P.key}.${P.section}`, { module: P.key, section: P.section, enabled: !!enabled });
  });
  return { ok: true, hidden: hiddenSections(ctx.company.id)[P.key] || [] };
});

// Efeito de desligar: registros em aberto do módulo (continuam guardados, mas somem do menu, avisos e lembretes até reativar)
const OPEN_RECORDS = {
  schedule: [["SELECT count(*) n FROM sch_appointments WHERE company_id=? AND status IN ('scheduled','confirmed') AND starts_at >= ?", 'now', 'agendamento(s) futuro(s)']],
  finance: [['SELECT count(*) n FROM fin_entries WHERE company_id=? AND paid_date IS NULL AND canceled_at IS NULL AND kind=\'income\'', null, 'conta(s) a receber em aberto'],
    ['SELECT count(*) n FROM fin_entries WHERE company_id=? AND paid_date IS NULL AND canceled_at IS NULL AND kind=\'expense\'', null, 'conta(s) a pagar em aberto']],
  crm: [["SELECT count(*) n FROM crm_deals WHERE company_id=? AND status='open' AND archived_at IS NULL", null, 'negociação(ões) em andamento']],
  tasks: [["SELECT count(*) n FROM tasks WHERE company_id=? AND status IN ('open','in_progress') AND archived_at IS NULL", null, 'tarefa(s) em aberto']],
  operations: [["SELECT count(*) n FROM ops_orders WHERE company_id=? AND status IN ('quote','awaiting','approved','in_progress','done') AND canceled_at IS NULL AND archived_at IS NULL", null, 'ordem(ns) de serviço em aberto']],
  stock: [["SELECT count(*) n FROM stk_purchases WHERE company_id=? AND status='ordered'", null, 'compra(s) aguardando recebimento']],
  pdv: [["SELECT count(*) n FROM pdv_registers WHERE company_id=? AND status='open'", null, 'caixa(s) aberto(s)']],
  restaurant: [["SELECT count(*) n FROM rst_orders WHERE company_id=? AND status='open'", null, 'comanda(s) aberta(s)']],
  inbox: [["SELECT count(*) n FROM ibx_conversations WHERE company_id=? AND status IN ('open','pending') AND archived_at IS NULL", null, 'conversa(s) em aberto']],
  commerce: [["SELECT count(*) n FROM cm_orders WHERE company_id=? AND status IN ('pending','paid')", null, 'pedido(s) online a enviar']],
  projects: [["SELECT count(*) n FROM prj_projects WHERE company_id=? AND status IN ('planning','active','paused') AND archived_at IS NULL", null, 'projeto(s) em andamento']],
  pet: [["SELECT count(*) n FROM pet_visits WHERE company_id=? AND status IN ('scheduled','checked_in','in_progress','ready')", null, 'atendimento(s) pet em aberto']],
  barber: [["SELECT count(*) n FROM brb_tickets WHERE company_id=? AND status IN ('waiting','in_service')", null, 'atendimento(s) na fila da barbearia']],
  health: [["SELECT count(*) n FROM hlt_returns WHERE company_id=? AND status IN ('pending','scheduled')", null, 'retorno(s) de pacientes pendente(s)']],
  marketing: [["SELECT count(*) n FROM mkt_posts WHERE company_id=? AND status IN ('review','approved','scheduled') AND archived_at IS NULL", null, 'publicação(ões) agendada(s) ou em aprovação']],
};
on('GET', '/modules/:key/impact', (ctx, req, P) => {
  need(ctx, 'modules.manage');
  const m = D.get('SELECT key, name FROM modules WHERE key=?', P.key); if (!m) fail(404, 'Módulo não encontrado');
  const nowL = (() => { const d = new Date(Date.now() - 3 * 3600e3); return d.toISOString().slice(0, 16); })();
  const open = (OPEN_RECORDS[m.key] || []).map(([sql, arg, label]) => ({ label, count: D.get(sql, ctx.company.id, ...(arg === 'now' ? [nowL] : [])).n })).filter(x => x.count > 0);
  const deps = D.all('SELECT module_key FROM module_dependencies WHERE depends_on=?', m.key).map(r => r.module_key).filter(k => ctx.modules.active.has(k));
  return { key: m.key, name: m.name, open, dependents: deps.map(k => ({ key: k, name: (D.get('SELECT name FROM modules WHERE key=?', k) || {}).name || k })) };
});

on('PUT', '/modules/:key/label', async (ctx, req, P) => {
  if (!can(ctx, 'modules.manage') && !can(ctx, 'settings.appearance')) need(ctx, 'modules.manage');
  if (!D.get('SELECT 1 FROM modules WHERE key=?', P.key)) fail(404, 'Módulo não encontrado');
  const b = await readJson(req);
  const label = V.str(b.label, { name: 'Nome', max: 40 });
  if (label) D.run('INSERT INTO module_labels (company_id, module_key, label) VALUES (?,?,?) ON CONFLICT(company_id, module_key) DO UPDATE SET label=excluded.label', ctx.company.id, P.key, label);
  else D.run('DELETE FROM module_labels WHERE company_id=? AND module_key=?', ctx.company.id, P.key);
  LOG(ctx, req, 'rename', 'module', P.key, { label });
  return { ok: true };
});

on('GET', '/plans', ctx => {
  need(ctx);
  const benefits = D.all('SELECT plan_id, benefit FROM plan_benefits ORDER BY sort');
  const current = D.get('SELECT plan_id, status FROM subscriptions WHERE company_id=?', ctx.company.id);
  return { current, usage: Limits.usage(ctx.company.id), plans: D.all('SELECT id, name, price_cents, currency, billing_period FROM plans WHERE active=1 ORDER BY sort')
    .map(p => ({ ...p, limits: Limits.forPlan(p.id), benefits: benefits.filter(b => b.plan_id === p.id).map(b => b.benefit) })) };
});

/* ================= aparência e identidade ================= */
const themeOut = t => ({ id: t.id, name: t.name, presetKey: t.preset_key, custom: !!t.company_id, light: JSON.parse(t.tokens_light), dark: JSON.parse(t.tokens_dark) });
function ownTheme(ctx, id) {
  const t = D.get('SELECT * FROM themes WHERE id=? AND (company_id IS NULL OR company_id=?)', id, ctx.company.id);
  if (!t) fail(404, 'Tema não encontrado');
  return t;
}
function readTheme(b) {
  const light = pick(b.light || {}, BASE_KEYS), dark = pick(b.dark || {}, BASE_KEYS);
  for (const [n, set] of [['claro', light], ['escuro', dark]]) { const e = validateBase(set); if (e) fail(400, `Modo ${n}: ${e}`); }
  return { name: V.str(b.name, { name: 'Nome do tema', required: true, max: 60 }), light, dark };
}

on('GET', '/themes', ctx => { need(ctx); return { themes: D.all('SELECT * FROM themes WHERE company_id IS NULL OR company_id=? ORDER BY company_id IS NOT NULL, created_at', ctx.company.id).map(themeOut), branding: brandingOf(ctx.company.id) }; });

on('POST', '/themes', async (ctx, req) => {
  need(ctx, 'settings.appearance');
  if (D.get('SELECT count(*) n FROM themes WHERE company_id=?', ctx.company.id).n >= 30) fail(400, 'Limite de 30 temas próprios');
  const t = readTheme(await readJson(req)), id = D.uuid();
  D.run('INSERT INTO themes (id, company_id, name, tokens_light, tokens_dark, created_at, updated_at) VALUES (?,?,?,?,?,?,?)', id, ctx.company.id, t.name, JSON.stringify(t.light), JSON.stringify(t.dark), D.now(), D.now());
  LOG(ctx, req, 'create', 'theme', id, { name: t.name });
  return themeOut(D.get('SELECT * FROM themes WHERE id=?', id));
});
on('PUT', '/themes/:id', async (ctx, req, P) => {
  need(ctx, 'settings.appearance');
  const old = ownTheme(ctx, P.id);
  if (!old.company_id) fail(400, 'Temas predefinidos não podem ser alterados. Duplique para personalizar.');
  const t = readTheme(await readJson(req));
  D.run('UPDATE themes SET name=?, tokens_light=?, tokens_dark=?, updated_at=? WHERE id=?', t.name, JSON.stringify(t.light), JSON.stringify(t.dark), D.now(), old.id);
  LOG(ctx, req, 'update', 'theme', old.id, { name: t.name });
  return themeOut(D.get('SELECT * FROM themes WHERE id=?', old.id));
});
on('POST', '/themes/:id/duplicate', async (ctx, req, P) => {
  need(ctx, 'settings.appearance');
  const src = ownTheme(ctx, P.id), id = D.uuid();
  D.run('INSERT INTO themes (id, company_id, name, tokens_light, tokens_dark, created_at, updated_at) VALUES (?,?,?,?,?,?,?)', id, ctx.company.id, (src.name + ' (cópia)').slice(0, 60), src.tokens_light, src.tokens_dark, D.now(), D.now());
  LOG(ctx, req, 'duplicate', 'theme', id, { from: src.id });
  return themeOut(D.get('SELECT * FROM themes WHERE id=?', id));
});
on('DELETE', '/themes/:id', (ctx, req, P) => {
  need(ctx, 'settings.appearance');
  const t = ownTheme(ctx, P.id);
  if (!t.company_id) fail(400, 'Temas predefinidos não podem ser removidos');
  if (D.get('SELECT 1 FROM company_branding WHERE theme_id=?', t.id)) fail(409, 'Este tema está em uso. Escolha outro tema antes de removê-lo.');
  D.run('DELETE FROM themes WHERE id=?', t.id);
  LOG(ctx, req, 'delete', 'theme', t.id, { name: t.name });
  return { ok: true };
});

const IMG = /^data:image\/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/;
on('PUT', '/branding', async (ctx, req) => {
  need(ctx, 'settings.appearance');
  const b = await readJson(req, 1.5e6);
  const cur = D.get('SELECT * FROM company_branding WHERE company_id=?', ctx.company.id);
  const next = { theme_id: b.themeId ? ownTheme(ctx, b.themeId).id : cur.theme_id,
    color_mode: V.oneOf(b.colorMode, ['light', 'dark', 'auto'], 'Tema', cur.color_mode),
    display_name: b.displayName !== undefined ? V.str(b.displayName, { name: 'Nome comercial', max: 80 }) : cur.display_name,
    logo_data: cur.logo_data, icon_data: cur.icon_data };
  for (const [k, max, label] of [['logo', 400000, 'O logo'], ['icon', 200000, 'O ícone']]) {
    if (b[k] === undefined) continue;
    if (b[k] === null || b[k] === '') { next[k + '_data'] = null; continue; }
    if (typeof b[k] !== 'string' || !IMG.test(b[k])) fail(400, `${label} precisa ser uma imagem PNG, JPG, WEBP ou SVG`);
    if (b[k].length > max) fail(400, `${label} está muito grande (máximo ${Math.round(max * 0.75 / 1024)} KB)`);
    if (b[k].startsWith('data:image/svg') && /<script|on\w+=|javascript:/i.test(Buffer.from(b[k].split(',')[1], 'base64').toString('utf8'))) fail(400, `${label} em SVG contém código não permitido`);
    next[k + '_data'] = b[k];
  }
  D.run('UPDATE company_branding SET theme_id=?, color_mode=?, display_name=?, logo_data=?, icon_data=?, updated_at=?, updated_by=? WHERE company_id=?',
    next.theme_id, next.color_mode, next.display_name, next.logo_data, next.icon_data, D.now(), ctx.user.id, ctx.company.id);
  LOG(ctx, req, 'update', 'branding', ctx.company.id, { ...audit.diff(cur, next), ...(b.logo !== undefined ? { logo: b.logo ? 'alterado' : 'removido' } : {}), ...(b.icon !== undefined ? { icon: b.icon ? 'alterado' : 'removido' } : {}) });
  return brandingOf(ctx.company.id);
});
on('POST', '/branding/reset', (ctx, req) => {
  need(ctx, 'settings.appearance');
  D.run("UPDATE company_branding SET theme_id='preset:bout-original', color_mode='auto', updated_at=?, updated_by=? WHERE company_id=?", D.now(), ctx.user.id, ctx.company.id);
  LOG(ctx, req, 'reset', 'branding', ctx.company.id);
  return brandingOf(ctx.company.id);
});

/* ================= equipe, convites e funções ================= */
on('GET', '/members', ctx => { need(ctx); return D.all(`SELECT u.id, u.name FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.company_id=? AND m.status='active' ORDER BY u.name`, ctx.company.id); });

on('GET', '/team', ctx => {
  need(ctx, 'team.manage');
  const cid = ctx.company.id;
  return {
    members: D.all(`SELECT m.id, m.status, m.role_id, r.name AS role, r.key AS role_key, u.id AS user_id, u.name, u.email, u.mfa_enabled_at IS NOT NULL AS mfa, u.last_login_at
      FROM memberships m JOIN users u ON u.id=m.user_id JOIN roles r ON r.id=m.role_id WHERE m.company_id=? ORDER BY m.status, u.name`, cid)
      .map(m => ({ ...m, overrides: D.all('SELECT permission_key, effect FROM membership_permissions WHERE membership_id=?', m.id) })),
    invites: D.all(`SELECT i.id, i.email, r.name AS role, i.created_at, i.expires_at FROM invites i JOIN roles r ON r.id=i.role_id
      WHERE i.company_id=? AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > ? ORDER BY i.created_at DESC`, cid, D.now()),
    roles: D.all('SELECT id, key, name FROM roles WHERE company_id=? ORDER BY is_system DESC, name', cid),
    mail: mail.configured(),
  };
});

on('POST', '/invites', async (ctx, req) => {
  need(ctx, 'team.manage');
  const b = await readJson(req);
  const email = V.email(b.email);
  const role = D.get('SELECT * FROM roles WHERE id=? AND company_id=?', String(b.roleId || ''), ctx.company.id); if (!role) fail(400, 'Escolha uma função');
  if (role.key === 'owner' && ctx.membership.role_key !== 'owner') fail(403, 'Só o proprietário pode convidar outro proprietário');
  const ex = D.get('SELECT m.status FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.company_id=? AND u.email=?', ctx.company.id, email);
  if (ex && ex.status === 'active') fail(409, 'Essa pessoa já faz parte da equipe');
  Limits.check(ctx.company.id, 'team', 1, { exceptEmail: email });
  const tk = auth.token(), id = D.uuid();
  D.run("UPDATE invites SET revoked_at=? WHERE company_id=? AND email=? AND accepted_at IS NULL AND revoked_at IS NULL", D.now(), ctx.company.id, email);
  D.run('INSERT INTO invites (id, company_id, email, role_id, token_hash, invited_by, created_at, expires_at) VALUES (?,?,?,?,?,?,?,?)',
    id, ctx.company.id, email, role.id, auth.sha(tk), ctx.user.id, D.now(), new Date(Date.now() + 7 * 864e5).toISOString());
  const origin = (process.env.PUBLIC_URL || `http://${req.headers.host}`).replace(/\/$/, '');
  const link = `${origin}/entrar#convite/${tk}`;
  let emailSent = false;
  if (mail.configured()) emailSent = (await mail.sendMail({ to: email, subject: `Convite para ${ctx.company.name} no BOUT Business`,
    text: `${ctx.user.name} convidou você para entrar na equipe de ${ctx.company.name} no BOUT Business como ${role.name}.\n\nAceite o convite:\n${link}\n\nO convite vale por 7 dias.` }).catch(() => ({}))).sent || false;
  LOG(ctx, req, 'create', 'invite', id, { email, role: role.name });
  return { id, link, emailSent };
});
on('DELETE', '/invites/:id', (ctx, req, P) => {
  need(ctx, 'team.manage');
  const r = D.run('UPDATE invites SET revoked_at=? WHERE id=? AND company_id=? AND accepted_at IS NULL', D.now(), P.id, ctx.company.id);
  if (!r.changes) fail(404, 'Convite não encontrado');
  LOG(ctx, req, 'revoke', 'invite', P.id);
  return { ok: true };
});

on('PUT', '/members/:id', async (ctx, req, P) => {
  need(ctx, 'team.manage');
  const m = D.get('SELECT m.*, r.key AS role_key FROM memberships m JOIN roles r ON r.id=m.role_id WHERE m.id=? AND m.company_id=?', P.id, ctx.company.id);
  if (!m) fail(404, 'Colaborador não encontrado');
  if (m.user_id === ctx.user.id) fail(400, 'Você não pode alterar o seu próprio acesso');
  const b = await readJson(req);
  const iAmOwner = ctx.membership.role_key === 'owner';
  if (m.role_key === 'owner' && !iAmOwner) fail(403, 'Só o proprietário pode alterar outro proprietário');
  const role = b.roleId ? D.get('SELECT * FROM roles WHERE id=? AND company_id=?', b.roleId, ctx.company.id) : D.get('SELECT * FROM roles WHERE id=?', m.role_id);
  if (!role) fail(400, 'Função inválida');
  if (role.key === 'owner' && !iAmOwner) fail(403, 'Só o proprietário pode tornar alguém proprietário');
  const status = V.oneOf(b.status, ['active', 'suspended'], 'Situação', m.status);
  const owners = D.get("SELECT count(*) n FROM memberships m JOIN roles r ON r.id=m.role_id WHERE m.company_id=? AND r.key='owner' AND m.status='active'", ctx.company.id).n;
  if (m.role_key === 'owner' && (role.key !== 'owner' || status !== 'active') && owners <= 1) fail(400, 'A empresa precisa de pelo menos um proprietário ativo');
  if (status === 'active' && m.status !== 'active' && !D.get('SELECT is_platform_admin FROM users WHERE id=?', m.user_id).is_platform_admin) Limits.check(ctx.company.id, 'team', 1, { members: true });
  const validPerms = new Set(D.all('SELECT key FROM permissions').map(r => r.key));
  const overrides = Array.isArray(b.overrides) ? b.overrides.filter(o => validPerms.has(o.permission_key) && ['grant', 'deny'].includes(o.effect)) : null;
  D.tx(() => {
    D.run('UPDATE memberships SET role_id=?, status=?, updated_at=? WHERE id=?', role.id, status, D.now(), m.id);
    if (overrides) {
      D.run('DELETE FROM membership_permissions WHERE membership_id=?', m.id);
      for (const o of overrides) D.run('INSERT INTO membership_permissions (membership_id, permission_key, effect) VALUES (?,?,?)', m.id, o.permission_key, o.effect);
    }
    if (status === 'suspended') D.run('UPDATE sessions SET active_company_id=NULL WHERE user_id=? AND active_company_id=?', m.user_id, ctx.company.id);
    LOG(ctx, req, 'update', 'membership', m.id, { role: role.name, status, ...(overrides ? { overrides } : {}) });
  });
  return { ok: true };
});

on('GET', '/permissions', ctx => { need(ctx); return D.all('SELECT p.key, p.name, p.module_key, m.name AS module_name FROM permissions p LEFT JOIN modules m ON m.key=p.module_key ORDER BY m.sort, p.key'); });
on('GET', '/roles', ctx => {
  need(ctx, 'roles.manage');
  return D.all(`SELECT r.*, (SELECT count(*) FROM memberships m WHERE m.role_id=r.id AND m.status='active') AS members FROM roles r WHERE company_id=? ORDER BY is_system DESC, name`, ctx.company.id)
    .map(r => ({ ...r, permissions: D.all('SELECT permission_key FROM role_permissions WHERE role_id=?', r.id).map(x => x.permission_key) }));
});
function readRole(b) {
  const valid = new Set(D.all('SELECT key FROM permissions').map(r => r.key));
  return { name: V.str(b.name, { name: 'Nome da função', required: true, max: 60 }), description: V.str(b.description, { name: 'Descrição', max: 200 }) || '',
    permissions: Array.isArray(b.permissions) ? [...new Set(b.permissions.filter(p => valid.has(p)))] : [] };
}
on('POST', '/roles', async (ctx, req) => {
  need(ctx, 'roles.manage');
  const r = readRole(await readJson(req)), id = D.uuid();
  const key = 'custom_' + id.slice(0, 8);
  D.tx(() => {
    D.run('INSERT INTO roles (id, company_id, key, name, description, is_system, created_at) VALUES (?,?,?,?,?,0,?)', id, ctx.company.id, key, r.name, r.description, D.now());
    for (const p of r.permissions) D.run('INSERT INTO role_permissions (role_id, permission_key) VALUES (?,?)', id, p);
    LOG(ctx, req, 'create', 'role', id, r);
  });
  return { id };
});
on('PUT', '/roles/:id', async (ctx, req, P) => {
  need(ctx, 'roles.manage');
  const role = D.get('SELECT * FROM roles WHERE id=? AND company_id=?', P.id, ctx.company.id); if (!role) fail(404, 'Função não encontrada');
  if (role.key === 'owner') fail(400, 'A função Proprietário sempre tem acesso total');
  if (role.id === ctx.membership.role_id) fail(400, 'Você não pode alterar a sua própria função');
  const r = readRole(await readJson(req));
  D.tx(() => {
    D.run('UPDATE roles SET name=?, description=? WHERE id=?', r.name, r.description, role.id);
    D.run('DELETE FROM role_permissions WHERE role_id=?', role.id);
    for (const p of r.permissions) D.run('INSERT INTO role_permissions (role_id, permission_key) VALUES (?,?)', role.id, p);
    LOG(ctx, req, 'update', 'role', role.id, r);
  });
  return { ok: true };
});
on('DELETE', '/roles/:id', (ctx, req, P) => {
  need(ctx, 'roles.manage');
  const role = D.get('SELECT * FROM roles WHERE id=? AND company_id=?', P.id, ctx.company.id); if (!role) fail(404, 'Função não encontrada');
  if (role.is_system) fail(400, 'Funções padrão não podem ser removidas');
  if (D.get('SELECT 1 FROM memberships WHERE role_id=?', role.id) || D.get('SELECT 1 FROM invites WHERE role_id=? AND accepted_at IS NULL AND revoked_at IS NULL', role.id)) fail(409, 'Há pessoas ou convites usando esta função');
  D.run('DELETE FROM roles WHERE id=?', role.id);
  LOG(ctx, req, 'delete', 'role', role.id, { name: role.name });
  return { ok: true };
});

/* ================= clientes ================= */
const CUST_FIELDS = ['kind', 'name', 'document', 'email', 'phone', 'zip', 'street', 'number', 'complement', 'district', 'city', 'state', 'notes', 'unit_id', 'owner_user_id'];
function readCustomer(ctx, b) {
  const o = { kind: V.oneOf(b.kind, ['pf', 'pj'], 'Tipo', 'pf'), name: V.str(b.name, { name: 'Nome', required: true, max: 120 }),
    document: V.str(b.document, { name: 'Documento', max: 30 }), email: b.email ? V.email(b.email, false) : null,
    phone: V.str(b.phone, { name: 'Telefone', max: 30 }), ...require('./cep').readAddress(b, V), city: V.str(b.city, { name: 'Cidade', max: 80 }), notes: V.str(b.notes, { name: 'Observações', max: 4000 }),
    unit_id: b.unit_id || null, owner_user_id: b.owner_user_id || null };
  if (o.unit_id && !D.get('SELECT 1 FROM units WHERE id=? AND company_id=?', o.unit_id, ctx.company.id)) fail(400, 'Unidade inválida');
  if (o.owner_user_id && !isMember(ctx.company.id, o.owner_user_id)) fail(400, 'Responsável inválido');
  return o;
}
on('GET', '/customers', (ctx, req) => {
  need(ctx, 'customers.view');
  const q = new URL(req.url, 'http://x').searchParams;
  const term = (q.get('q') || '').trim().slice(0, 80), archived = q.get('archived') === '1';
  const page = Math.max(1, parseInt(q.get('page'), 10) || 1), size = 25;
  let where = `c.company_id=? AND c.archived_at IS ${archived ? 'NOT ' : ''}NULL` + (term ? ' AND ' + D.matchSql('c.name', 'c.email', 'c.phone', 'c.document', 'c.city') : '');
  const args = [ctx.company.id, ...(term ? [term] : [])];
  const kind = q.get('kind'); if (kind === 'pf' || kind === 'pj') { where += ' AND c.kind=?'; args.push(kind); }
  const owner = q.get('owner'); if (owner === 'none') where += ' AND c.owner_user_id IS NULL'; else if (owner) { where += ' AND c.owner_user_id=?'; args.push(owner); }
  const city = (q.get('city') || '').trim().slice(0, 80); if (city) { where += ' AND ' + D.matchSql('c.city'); args.push(city); }
  const unit = q.get('unit'); if (unit) { where += ' AND c.unit_id=?'; args.push(unit); }
  const total = D.get(`SELECT count(*) n FROM customers c WHERE ${where}`, ...args).n;
  const rows = D.all(`SELECT c.id, c.kind, c.name, c.email, c.phone, c.city, c.state, c.district, c.created_at, c.archived_at, u.name AS owner, un.name AS unit
    FROM customers c LEFT JOIN users u ON u.id=c.owner_user_id LEFT JOIN units un ON un.id=c.unit_id WHERE ${where} ORDER BY c.name COLLATE NOCASE LIMIT ? OFFSET ?`, ...args, size, (page - 1) * size);
  return { rows, total, page, pages: Math.max(1, Math.ceil(total / size)) };
});
on('GET', '/customers/:id', (ctx, req, P) => {
  need(ctx, 'customers.view');
  const c = D.get('SELECT * FROM customers WHERE id=? AND company_id=?', P.id, ctx.company.id); if (!c) fail(404, 'Cliente não encontrado');
  const tasks = can(ctx, 'tasks.view') ? D.all(`SELECT id, title, status, due_date FROM tasks WHERE company_id=? AND customer_id=? AND archived_at IS NULL ${can(ctx, 'tasks.view_all') ? '' : 'AND (assignee_user_id=? OR created_by=?)'} ORDER BY created_at DESC LIMIT 20`,
    ctx.company.id, c.id, ...(can(ctx, 'tasks.view_all') ? [] : [ctx.user.id, ctx.user.id])) : [];
  return { ...c, tasks };
});
on('POST', '/customers', async (ctx, req) => {
  need(ctx, 'customers.manage');
  const o = readCustomer(ctx, await readJson(req)), id = D.uuid(), t = D.now();
  Limits.check(ctx.company.id, 'customers');
  D.run(`INSERT INTO customers (id, company_id, ${CUST_FIELDS.join(',')}, created_by, created_at, updated_at) VALUES (?,?,${CUST_FIELDS.map(() => '?').join(',')},?,?,?)`,
    id, ctx.company.id, ...CUST_FIELDS.map(k => o[k]), ctx.user.id, t, t);
  LOG(ctx, req, 'create', 'customer', id, audit.diff(null, o));
  return { id };
});
on('PUT', '/customers/:id', async (ctx, req, P) => {
  need(ctx, 'customers.manage');
  const old = D.get('SELECT * FROM customers WHERE id=? AND company_id=?', P.id, ctx.company.id); if (!old) fail(404, 'Cliente não encontrado');
  const o = readCustomer(ctx, await readJson(req));
  D.run(`UPDATE customers SET ${CUST_FIELDS.map(k => k + '=?').join(',')}, updated_at=? WHERE id=?`, ...CUST_FIELDS.map(k => o[k]), D.now(), old.id);
  LOG(ctx, req, 'update', 'customer', old.id, audit.diff(old, o));
  return { ok: true };
});
// Ações em massa na lista de clientes: arquivar, restaurar e trocar o responsável.
on('POST', '/customers/bulk', async (ctx, req) => {
  need(ctx, 'customers.manage');
  const b = await readJson(req), list = Bulk.ids(b.ids), cid = ctx.company.id;
  const action = V.oneOf(b.action, ['archive', 'restore', 'owner'], 'Ação');
  let owner = null;
  if (action === 'restore') Limits.check(cid, 'customers', D.get(`SELECT count(*) n FROM customers WHERE company_id=? AND archived_at IS NOT NULL AND id IN (${list.map(() => '?').join(',') || "''"})`, cid, ...list).n);
  if (action === 'owner' && b.owner_user_id) { owner = String(b.owner_user_id); if (!D.get("SELECT 1 FROM memberships WHERE company_id=? AND user_id=? AND status='active'", cid, owner)) fail(400, 'Responsável inválido'); }
  return D.tx(() => Bulk.each(list, id => {
    const c = D.get('SELECT id, archived_at, owner_user_id FROM customers WHERE id=? AND company_id=?', id, cid);
    if (!c) return 'Cliente não encontrado';
    if (action === 'archive') { if (c.archived_at) return 'Já arquivado'; D.run('UPDATE customers SET archived_at=?, updated_at=? WHERE id=?', D.now(), D.now(), id); LOG(ctx, req, 'archive', 'customer', id, { bulk: [null, true] }); }
    else if (action === 'restore') { if (!c.archived_at) return 'Não está arquivado'; D.run('UPDATE customers SET archived_at=NULL, updated_at=? WHERE id=?', D.now(), id); LOG(ctx, req, 'restore', 'customer', id, { bulk: [null, true] }); }
    else { if (c.owner_user_id === owner) return 'Já tem esse responsável'; D.run('UPDATE customers SET owner_user_id=?, updated_at=? WHERE id=?', owner, D.now(), id); LOG(ctx, req, 'update', 'customer', id, { owner_user_id: [c.owner_user_id, owner], bulk: [null, true] }); }
    return true;
  }));
});
on('POST', '/customers/:id/archive', async (ctx, req, P) => {
  need(ctx, 'customers.manage');
  const b = await readJson(req);
  if (b.restore && D.get('SELECT 1 FROM customers WHERE id=? AND company_id=? AND archived_at IS NOT NULL', P.id, ctx.company.id)) Limits.check(ctx.company.id, 'customers');
  const r = D.run('UPDATE customers SET archived_at=?, updated_at=? WHERE id=? AND company_id=?', b.restore ? null : D.now(), D.now(), P.id, ctx.company.id);
  if (!r.changes) fail(404, 'Cliente não encontrado');
  LOG(ctx, req, b.restore ? 'restore' : 'archive', 'customer', P.id);
  return { ok: true };
});

/* ================= tarefas ================= */
function taskScope(ctx) {
  if (can(ctx, 'tasks.view_all')) return { sql: '', args: [] };
  return { sql: ' AND (t.assignee_user_id=? OR t.created_by=?)', args: [ctx.user.id, ctx.user.id] };
}
function loadTask(ctx, id) {
  const s = taskScope(ctx);
  const t = D.get(`SELECT t.* FROM tasks t WHERE t.id=? AND t.company_id=?${s.sql}`, id, ctx.company.id, ...s.args);
  if (!t) fail(404, 'Tarefa não encontrada');
  return t;
}
function readTask(ctx, b, old) {
  const o = { title: V.str(b.title, { name: 'Título', required: true, max: 200 }), description: V.str(b.description, { name: 'Descrição', max: 4000 }),
    priority: V.oneOf(b.priority, ['low', 'medium', 'high', 'urgent'], 'Prioridade', 'medium'),
    status: V.oneOf(b.status, ['open', 'in_progress', 'done', 'canceled'], 'Situação', old ? old.status : 'open'),
    due_date: V.date(b.due_date, 'Prazo'), assignee_user_id: b.assignee_user_id || null, customer_id: b.customer_id || null, unit_id: b.unit_id || null };
  if (o.assignee_user_id && !isMember(ctx.company.id, o.assignee_user_id)) fail(400, 'Responsável inválido');
  if (o.customer_id && !D.get('SELECT 1 FROM customers WHERE id=? AND company_id=?', o.customer_id, ctx.company.id)) fail(400, 'Cliente inválido');
  if (o.unit_id && !D.get('SELECT 1 FROM units WHERE id=? AND company_id=?', o.unit_id, ctx.company.id)) fail(400, 'Unidade inválida');
  return o;
}
on('GET', '/tasks', (ctx, req) => {
  need(ctx, 'tasks.view');
  const q = new URL(req.url, 'http://x').searchParams, s = taskScope(ctx);
  const filter = q.get('filter') || 'open', t = today();
  let where = `t.company_id=? AND t.archived_at IS NULL${s.sql}`; const args = [ctx.company.id, ...s.args];
  if (filter === 'open') where += " AND t.status IN ('open','in_progress')";
  if (filter === 'mine') { where += " AND t.status IN ('open','in_progress') AND t.assignee_user_id=?"; args.push(ctx.user.id); }
  if (filter === 'overdue') { where += " AND t.status IN ('open','in_progress') AND t.due_date < ?"; args.push(t); }
  if (filter === 'done') where += " AND t.status = 'done'";
  const term = (q.get('q') || '').trim().slice(0, 80); if (term) { where += ' AND ' + D.matchSql('t.title'); args.push(term); }
  const page = Math.max(1, parseInt(q.get('page'), 10) || 1), size = 30;
  const total = D.get(`SELECT count(*) n FROM tasks t WHERE ${where}`, ...args).n;
  const rows = D.all(`SELECT t.id, t.title, t.status, t.priority, t.due_date, t.completed_at, t.assignee_user_id, t.customer_id, u.name AS assignee, c.name AS customer
    FROM tasks t LEFT JOIN users u ON u.id=t.assignee_user_id LEFT JOIN customers c ON c.id=t.customer_id WHERE ${where}
    ORDER BY ${filter === 'done' ? 't.completed_at DESC' : "t.due_date IS NULL, t.due_date, CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END"} LIMIT ? OFFSET ?`, ...args, size, (page - 1) * size);
  return { rows, total, page, pages: Math.max(1, Math.ceil(total / size)), today: t };
});
on('GET', '/tasks/:id', (ctx, req, P) => { need(ctx, 'tasks.view'); return loadTask(ctx, P.id); });
on('POST', '/tasks', async (ctx, req) => {
  need(ctx, 'tasks.manage');
  const o = readTask(ctx, await readJson(req)), id = D.uuid(), t = D.now();
  if (!o.assignee_user_id) o.assignee_user_id = ctx.user.id;
  D.run(`INSERT INTO tasks (id, company_id, title, description, priority, status, due_date, assignee_user_id, customer_id, unit_id, completed_at, created_by, created_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, id, ctx.company.id, o.title, o.description, o.priority, o.status, o.due_date, o.assignee_user_id, o.customer_id, o.unit_id, o.status === 'done' ? t : null, ctx.user.id, t, t);
  if (o.assignee_user_id !== ctx.user.id) notify(ctx.company.id, o.assignee_user_id, { kind: 'task_assigned', title: 'Nova tarefa para você', body: `${ctx.user.name}: ${o.title}`, link: '#/tarefas' });
  LOG(ctx, req, 'create', 'task', id, audit.diff(null, o));
  return { id };
});
on('PUT', '/tasks/:id', async (ctx, req, P) => {
  need(ctx, 'tasks.manage');
  const old = loadTask(ctx, P.id);
  const o = readTask(ctx, await readJson(req), old);
  const completed = o.status === 'done' ? (old.completed_at || D.now()) : null, PJ = require('./projects'), finishing = o.status === 'done' && old.status !== 'done';
  if (finishing) PJ.beforeDone(ctx, old);
  D.tx(() => {
    D.run('UPDATE tasks SET title=?, description=?, priority=?, status=?, due_date=?, assignee_user_id=?, customer_id=?, unit_id=?, completed_at=?, updated_at=? WHERE id=?',
      o.title, o.description, o.priority, o.status, o.due_date, o.assignee_user_id, o.customer_id, o.unit_id, completed, D.now(), old.id);
    if (finishing) PJ.afterDone(ctx, { ...old, ...o });
  });
  if (o.assignee_user_id && o.assignee_user_id !== old.assignee_user_id && o.assignee_user_id !== ctx.user.id)
    notify(ctx.company.id, o.assignee_user_id, { kind: 'task_assigned', title: 'Tarefa atribuída a você', body: `${ctx.user.name}: ${o.title}`, link: '#/tarefas' });
  LOG(ctx, req, 'update', 'task', old.id, audit.diff(old, o));
  return { ok: true };
});
on('POST', '/tasks/:id/complete', async (ctx, req, P) => {
  need(ctx, 'tasks.view');
  const old = loadTask(ctx, P.id);
  // Quem é responsável pode concluir a própria tarefa mesmo sem permissão de edição
  if (!can(ctx, 'tasks.manage') && old.assignee_user_id !== ctx.user.id) fail(403, 'Você não tem permissão para esta ação');
  const b = await readJson(req), done = b.done !== false, PJ = require('./projects');
  if (done && old.status !== 'done') PJ.beforeDone(ctx, old); // dependências de projeto
  D.tx(() => {
    D.run('UPDATE tasks SET status=?, completed_at=?, updated_at=? WHERE id=?', done ? 'done' : 'open', done ? D.now() : null, D.now(), old.id);
    if (done && old.status !== 'done') PJ.afterDone(ctx, old); // próxima ocorrência de tarefa recorrente
  });
  LOG(ctx, req, done ? 'complete' : 'reopen', 'task', old.id);
  return { ok: true };
});
on('POST', '/tasks/:id/archive', (ctx, req, P) => {
  need(ctx, 'tasks.manage');
  const old = loadTask(ctx, P.id);
  D.run('UPDATE tasks SET archived_at=?, updated_at=? WHERE id=?', D.now(), D.now(), old.id);
  LOG(ctx, req, 'archive', 'task', old.id);
  return { ok: true };
});

/* ================= Meu Dia, anotações e notificações ================= */
on('GET', '/my-day', ctx => {
  need(ctx, 'my_day.view');
  const t = today(), cid = ctx.company.id, uid = ctx.user.id;
  overdueNotifications(ctx); dueReminders(ctx);
  const q = cond => D.all(`SELECT t.id, t.title, t.priority, t.due_date, t.status, c.name AS customer FROM tasks t LEFT JOIN customers c ON c.id=t.customer_id
    WHERE t.company_id=? AND t.assignee_user_id=? AND t.archived_at IS NULL AND ${cond} ORDER BY CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END, t.title LIMIT 50`, cid, uid, t);
  return {
    today: t,
    overdue: q("t.status IN ('open','in_progress') AND t.due_date < ?"),
    dueToday: q("t.status IN ('open','in_progress') AND t.due_date = ?"),
    doneToday: D.all("SELECT id, title FROM tasks WHERE company_id=? AND assignee_user_id=? AND status='done' AND date(completed_at,\'-3 hours\')=? ORDER BY completed_at DESC LIMIT 20", cid, uid, t),
    priority: D.all(`SELECT id, title, priority, due_date FROM tasks WHERE company_id=? AND assignee_user_id=? AND archived_at IS NULL AND status IN ('open','in_progress')
      AND priority IN ('high','urgent') AND (due_date IS NULL OR due_date > ?) ORDER BY due_date IS NULL, due_date LIMIT 10`, cid, uid, t),
    notes: D.all('SELECT id, body, done_at, created_at, remind_at, block_id FROM user_notes WHERE company_id=? AND user_id=? ORDER BY done_at IS NOT NULL, remind_at IS NULL, remind_at, created_at DESC LIMIT 80', cid, uid),
    agenda: myAgenda(ctx, t),
    can_block: !!agendaResource(ctx),
    notifications: D.all('SELECT id, kind, title, body, link, created_at FROM notifications WHERE company_id=? AND user_id=? AND read_at IS NULL ORDER BY created_at DESC LIMIT 10', cid, uid),
  };
});
// Agenda do dia da pessoa: atendimentos dela (BOUT Schedule) e as anotações com horário
const localNowMin = () => new Date(Date.now() - 3 * 36e5).toISOString().slice(0, 16);
function agendaResource(ctx) {
  if (!ctx.modules.active.has('schedule') || !can(ctx, 'schedule.view')) return null;
  require('./schedule').ensureSetup(ctx);   // Agenda recém-ligada já vem com o profissional da pessoa
  return D.get("SELECT id FROM sch_resources WHERE company_id=? AND kind='professional' AND user_id=? AND archived_at IS NULL", ctx.company.id, ctx.user.id);
}
function myAgenda(ctx, day) {
  const cid = ctx.company.id, uid = ctx.user.id, out = [];
  if (ctx.modules.active.has('schedule') && can(ctx, 'schedule.view'))
    for (const a of D.all(`SELECT a.id, a.title, a.starts_at, a.ends_at, a.status, c.name customer FROM sch_appointments a JOIN sch_resources r ON r.id=a.resource_id LEFT JOIN customers c ON c.id=a.customer_id
      WHERE a.company_id=? AND r.user_id=? AND substr(a.starts_at,1,10)=? AND a.status NOT IN ('canceled') ORDER BY a.starts_at LIMIT 50`, cid, uid, day))
      out.push({ kind: 'appointment', id: a.id, title: a.title + (a.customer ? ' · ' + a.customer : ''), starts_at: a.starts_at, ends_at: a.ends_at, status: a.status });
  for (const n of D.all('SELECT id, body, remind_at, done_at, block_id FROM user_notes WHERE company_id=? AND user_id=? AND substr(remind_at,1,10)=? ORDER BY remind_at', cid, uid, day))
    out.push({ kind: 'note', id: n.id, title: n.body, starts_at: n.remind_at, done: !!n.done_at, blocked: !!n.block_id });
  return out.sort((a, b) => a.starts_at.localeCompare(b.starts_at));
}
// Lembretes das anotações com horário: avisa no sino quando chega a hora (uma vez)
function dueReminders(ctx) {
  if (!ctx.company || !ctx.user) return;
  const rows = D.all('SELECT id, body, remind_at FROM user_notes WHERE company_id=? AND user_id=? AND remind_at IS NOT NULL AND remind_at <= ? AND notified_at IS NULL AND done_at IS NULL LIMIT 20', ctx.company.id, ctx.user.id, localNowMin());
  for (const n of rows) {
    D.run('INSERT OR IGNORE INTO notifications (id, company_id, user_id, kind, title, body, link, dedupe_key, created_at) VALUES (?,?,?,?,?,?,?,?,?)', D.uuid(), ctx.company.id, ctx.user.id, 'note', `Lembrete · ${n.remind_at.slice(11, 16)}`, n.body.slice(0, 300), '#/meu-dia', 'note:' + n.id, D.now());
    D.run('UPDATE user_notes SET notified_at=? WHERE id=?', D.now(), n.id);
  }
}
const readRemind = v => {
  if (v === undefined || v === null || v === '') return null;
  const s = String(v); if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s) || isNaN(Date.parse(s + ':00Z'))) fail(400, 'Data e hora do lembrete inválidas');
  return s;
};
const addMinLocal = (s, m) => new Date(Date.parse(s + ':00Z') + m * 6e4).toISOString().slice(0, 16);
function blockAgenda(ctx, body, at, minutes) {
  const r = agendaResource(ctx); if (!r) fail(400, 'Para marcar na Agenda, o BOUT Schedule precisa estar ativo e você precisa ser um profissional da agenda');
  const id = D.uuid();
  D.run("INSERT INTO sch_blocks (id, company_id, resource_id, kind, starts_at, ends_at, reason, created_by, created_at) VALUES (?,?,?,'block',?,?,?,?,?)", id, ctx.company.id, r.id, at, addMinLocal(at, minutes), body.slice(0, 200), ctx.user.id, D.now());
  return id;
}
const unblock = (ctx, bid) => { if (bid) D.run('UPDATE sch_blocks SET archived_at=? WHERE id=? AND company_id=? AND archived_at IS NULL', D.now(), bid, ctx.company.id); };
on('POST', '/notes', async (ctx, req) => {
  need(ctx, 'my_day.view');
  const b = await readJson(req), id = D.uuid(), body = V.str(b.body, { name: 'Anotação', required: true, max: 1000 }), at = readRemind(b.remind_at);
  const minutes = b.duration_min === undefined || b.duration_min === '' ? 30 : Number(b.duration_min);
  if (!Number.isInteger(minutes) || minutes < 5 || minutes > 720) fail(400, 'Duração entre 5 minutos e 12 horas');
  if (b.agenda && !at) fail(400, 'Escolha o dia e a hora para marcar na Agenda');
  D.tx(() => {
    const blockId = b.agenda ? blockAgenda(ctx, body, at, minutes) : null;
    D.run('INSERT INTO user_notes (id, company_id, user_id, body, remind_at, block_id, created_at) VALUES (?,?,?,?,?,?,?)', id, ctx.company.id, ctx.user.id, body, at, blockId, D.now());
  });
  return { id };
});
on('PUT', '/notes/:id', async (ctx, req, P) => {
  need(ctx, 'my_day.view');
  const b = await readJson(req), n = D.get('SELECT * FROM user_notes WHERE id=? AND company_id=? AND user_id=?', P.id, ctx.company.id, ctx.user.id);
  if (!n) fail(404, 'Anotação não encontrada');
  if (b.remind_at !== undefined) {
    const at = readRemind(b.remind_at);
    D.tx(() => { unblock(ctx, n.block_id); D.run('UPDATE user_notes SET remind_at=?, notified_at=NULL, block_id=NULL WHERE id=?', at, n.id); });
    return { ok: true };
  }
  D.run('UPDATE user_notes SET done_at=? WHERE id=?', b.done ? D.now() : null, n.id);
  return { ok: true };
});
on('DELETE', '/notes/:id', (ctx, req, P) => {
  need(ctx, 'my_day.view');
  const n = D.get('SELECT * FROM user_notes WHERE id=? AND company_id=? AND user_id=?', P.id, ctx.company.id, ctx.user.id);
  if (!n) fail(404, 'Anotação não encontrada');
  D.tx(() => { unblock(ctx, n.block_id); D.run('DELETE FROM user_notes WHERE id=?', n.id); });
  return { ok: true };
});
on('GET', '/notifications', ctx => {
  need(ctx); if (can(ctx, 'my_day.view')) dueReminders(ctx);
  return D.all('SELECT id, kind, title, body, link, read_at, created_at FROM notifications WHERE company_id=? AND user_id=? ORDER BY created_at DESC LIMIT 40', ctx.company.id, ctx.user.id);
});
on('POST', '/notifications/read', async (ctx, req) => {
  need(ctx);
  const b = await readJson(req);
  if (b.all) D.run('UPDATE notifications SET read_at=? WHERE company_id=? AND user_id=? AND read_at IS NULL', D.now(), ctx.company.id, ctx.user.id);
  else for (const id of (Array.isArray(b.ids) ? b.ids : []).slice(0, 100)) D.run('UPDATE notifications SET read_at=? WHERE id=? AND company_id=? AND user_id=?', D.now(), id, ctx.company.id, ctx.user.id);
  return { ok: true };
});

/* ================= dashboard ================= */
const CARD_IDS = ['customers_total', 'customers_new', 'tasks_open', 'tasks_overdue', 'tasks_done', 'customers_chart', 'tasks_priority', 'tasks_upcoming', 'recommendations',
  'revenue', 'net_profit', 'margin', 'cash_flow', 'sales', 'goals', 'conversion', 'payables', 'receivables', 'appointments', 'followups', 'kpis', 'stock_low', 'service_orders', 'projects', 'people', 'pet', 'restaurant', 'health', 'marketing', 'barber', 'consulting', 'documents', 'inbox', 'legal', 'accounting', 'website', 'academy', 'live', 'commerce'];

function period(q) {
  const parse = v => (/^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v : null);
  let to = parse(q.get('to')) || today(), from = parse(q.get('from'));
  if (!from) { const d = new Date(to + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - 29); from = d.toISOString().slice(0, 10); }
  if (from > to) [from, to] = [to, from];
  const days = Math.round((Date.parse(to) - Date.parse(from)) / 864e5) + 1;
  if (days > 3660) fail(400, 'Período muito longo');
  const pTo = new Date(Date.parse(from) - 864e5).toISOString().slice(0, 10);
  const pFrom = new Date(Date.parse(from) - days * 864e5).toISOString().slice(0, 10);
  return { from, to, days, prevFrom: pFrom, prevTo: pTo };
}
on('GET', '/dashboard', (ctx, req) => {
  need(ctx, 'dashboard.view');
  const q = new URL(req.url, 'http://x').searchParams, P = period(q), cid = ctx.company.id;
  const inRange = (col, a, b) => `date(${col},'-3 hours') BETWEEN '${a}' AND '${b}'`; // datas validadas acima (AAAA-MM-DD)
  const out = { period: P, data: {} };
  if (can(ctx, 'customers.view')) {
    const n = (a, b) => D.get(`SELECT count(*) n FROM customers WHERE company_id=? AND ${inRange('created_at', a, b)}`, cid).n;
    out.data.customers = { total: D.get('SELECT count(*) n FROM customers WHERE company_id=? AND archived_at IS NULL', cid).n, newInPeriod: n(P.from, P.to), newPrev: n(P.prevFrom, P.prevTo) };
    // série por semana (ou por dia em períodos curtos)
    const byDay = P.days <= 31;
    const rows = D.all(`SELECT date(created_at,'-3 hours') d, count(*) n FROM customers WHERE company_id=? AND ${inRange('created_at', P.from, P.to)} GROUP BY d`, cid);
    const map = new Map(rows.map(r => [r.d, r.n])); const series = [];
    for (let t = Date.parse(P.from); t <= Date.parse(P.to); t += (byDay ? 1 : 7) * 864e5) {
      let v = 0; for (let i = 0; i < (byDay ? 1 : 7); i++) { const d = new Date(t + i * 864e5).toISOString().slice(0, 10); if (d <= P.to) v += map.get(d) || 0; }
      series.push({ d: new Date(t).toISOString().slice(0, 10), v });
    }
    out.data.customers.series = series; out.data.customers.bucket = byDay ? 'day' : 'week';
  }
  if (can(ctx, 'tasks.view')) {
    const s = taskScope(ctx), base = `FROM tasks t WHERE t.company_id=? AND t.archived_at IS NULL${s.sql}`, a = [cid, ...s.args], t = today();
    const done = (x, y) => D.get(`SELECT count(*) n ${base} AND t.status='done' AND ${inRange('t.completed_at', x, y)}`, ...a).n;
    out.data.tasks = {
      scope: can(ctx, 'tasks.view_all') ? 'team' : 'mine',
      open: D.get(`SELECT count(*) n ${base} AND t.status IN ('open','in_progress')`, ...a).n,
      overdue: D.get(`SELECT count(*) n ${base} AND t.status IN ('open','in_progress') AND t.due_date < ?`, ...a, t).n,
      doneInPeriod: done(P.from, P.to), donePrev: done(P.prevFrom, P.prevTo),
      byPriority: D.all(`SELECT t.priority, count(*) n ${base} AND t.status IN ('open','in_progress') GROUP BY t.priority`, ...a),
      upcoming: D.all(`SELECT t.id, t.title, t.due_date, t.priority, u.name AS assignee FROM tasks t LEFT JOIN users u ON u.id=t.assignee_user_id
        WHERE t.company_id=? AND t.archived_at IS NULL${s.sql} AND t.status IN ('open','in_progress') AND t.due_date >= ? ORDER BY t.due_date LIMIT 6`, ...a, t),
    };
  }
  if (can(ctx, 'schedule.view')) {
    const mine = can(ctx, 'schedule.view_all') ? null : D.all("SELECT id FROM sch_resources WHERE company_id=? AND kind='professional' AND user_id=?", cid, ctx.user.id).map(r => r.id);
    const now = require('./schedule').nowLocal(), scopeSql = mine ? ` AND a.resource_id IN (${mine.map(() => '?').join(',') || "''"})` : '';
    const cnt = (a, b, st) => D.get(`SELECT count(*) n FROM sch_appointments a WHERE a.company_id=? AND substr(a.starts_at,1,10) BETWEEN ? AND ? AND a.status IN (${st})${scopeSql}`, cid, a, b, ...(mine || [])).n;
    out.data.schedule = { scope: mine ? 'mine' : 'all', done: cnt(P.from, P.to, "'done'"), no_show: cnt(P.from, P.to, "'no_show'"), canceled: cnt(P.from, P.to, "'canceled'"),
      next: D.all(`SELECT a.id, a.title, a.starts_at, a.status, r.name AS resource, c.name AS customer FROM sch_appointments a JOIN sch_resources r ON r.id=a.resource_id LEFT JOIN customers c ON c.id=a.customer_id
        WHERE a.company_id=? AND a.status IN ('scheduled','confirmed') AND a.ends_at >= ?${scopeSql} ORDER BY a.starts_at LIMIT 6`, cid, now, ...(mine || [])) };
  }
  if (can(ctx, 'stock.view')) out.data.stock = require('./stock').dashboardData(ctx);
  if (can(ctx, 'people.view')) out.data.people = require('./people').summary(ctx);
  if (can(ctx, 'pet.view')) out.data.pet = require('./pet').summary(ctx);
  if (can(ctx, 'barber.view')) out.data.barber = require('./barber').summary(ctx);
  if (can(ctx, 'restaurant.view')) out.data.restaurant = require('./restaurant').summary(ctx);
  if (can(ctx, 'health.view')) out.data.health = require('./health').summary(ctx);
  if (can(ctx, 'marketing.view')) out.data.marketing = require('./marketing').summary(ctx);
  if (can(ctx, 'documents.view')) out.data.documents = require('./documents').summary(ctx);
  if (can(ctx, 'consulting.view')) out.data.consulting = require('./consulting').summary(ctx);
  if (can(ctx, 'inbox.view')) out.data.inbox = require('./inbox').summary(ctx);
  { const pt = require('./partners').summary(ctx); if (pt.length) out.data.partners = pt; }
  if (can(ctx, 'website.view')) out.data.website = require('./website').summary(ctx);
  if (can(ctx, 'academy.view')) out.data.academy = require('./academy').summary(ctx);
  if (can(ctx, 'live.view')) out.data.live = require('./live').summary(ctx);
  if (can(ctx, 'commerce.view')) out.data.commerce = require('./commerce').summary(ctx);
  if (can(ctx, 'projects.view')) out.data.projects = require('./projects').dashboardData(ctx);
  if (can(ctx, 'operations.view')) out.data.operations = require('./operations').dashboardData(ctx);
  if (can(ctx, 'crm.view')) out.data.crm = require('./crm').dashboardData(ctx, P.from, P.to);
  if (can(ctx, 'finance.view')) out.data.finance = require('./finance').dashboardData(cid, P.from, P.to, P.prevFrom, P.prevTo);
  // Recomendações por regras (sem IA): explícitas e baseadas apenas nos dados existentes
  const rec = [];
  const dt = out.data.tasks, dc = out.data.customers;
  const df = out.data.finance;
  if (df && df.payables_overdue_count) rec.push({ tone: 'warning', title: `${df.payables_overdue_count} conta${df.payables_overdue_count > 1 ? 's' : ''} a pagar vencida${df.payables_overdue_count > 1 ? 's' : ''}`, body: 'Pague ou renegocie para evitar juros.', link: '#/financeiro?aba=lancamentos&tipo=expense&status=overdue' });
  if (df && df.receivables_overdue_count) rec.push({ tone: 'warning', title: `${df.receivables_overdue_count} recebimento${df.receivables_overdue_count > 1 ? 's' : ''} em atraso`, body: 'Cobre os clientes ou registre o recebimento.', link: '#/financeiro?aba=lancamentos&tipo=income&status=overdue' });
  const dst = out.data.stock;
  if (dst && dst.low_count) rec.push({ tone: 'warning', title: `${dst.low_count} produto${dst.low_count > 1 ? 's' : ''} abaixo do estoque mínimo`, body: 'Veja as sugestões de reposição e faça o pedido de compra.', link: '#/estoque?aba=relatorios' });
  const dpp = out.data.people;
  if (dpp && dpp.trainings_expired) rec.push({ tone: 'warning', title: `${dpp.trainings_expired} treinamento${dpp.trainings_expired > 1 ? 's' : ''} vencido${dpp.trainings_expired > 1 ? 's' : ''}`, body: 'Renove as certificações da equipe.', link: '#/pessoas' });
  const dpt = out.data.pet;
  if (dpt && dpt.doses_overdue) rec.push({ tone: 'warning', title: `${dpt.doses_overdue} vacina${dpt.doses_overdue > 1 ? 's' : ''} ou dose${dpt.doses_overdue > 1 ? 's' : ''} de pet vencida${dpt.doses_overdue > 1 ? 's' : ''}`, body: 'Avise os tutores pelo WhatsApp e agende a aplicação.', link: '#/pet?aba=lembretes' });
  const dbb = out.data.barber;
  if (dbb && dbb.waiting >= 3) rec.push({ tone: 'accent', title: `${dbb.waiting} clientes aguardando na barbearia`, body: 'Distribua entre os barbeiros livres.', link: '#/barbearia' });
  const dhl = out.data.health;
  if (dhl && dhl.to_register) rec.push({ tone: 'warning', title: `${dhl.to_register} atendimento${dhl.to_register > 1 ? 's' : ''} da clínica sem registro`, body: 'Registre a sessão ou a falta para manter pacotes, repasses e indicadores corretos.', link: '#/saude?aba=registrar' });
  if (dhl && dhl.returns_late) rec.push({ tone: 'warning', title: `${dhl.returns_late} retorno${dhl.returns_late > 1 ? 's' : ''} de paciente atrasado${dhl.returns_late > 1 ? 's' : ''}`, body: 'Entre em contato e agende.', link: '#/saude?aba=retornos' });
  const ddc = out.data.documents;
  if (ddc && ddc.late) rec.push({ tone: 'warning', title: `${ddc.late} documento${ddc.late > 1 ? 's' : ''} com prazo vencido`, body: 'Renove, assine ou cancele para manter os documentos em dia.', link: '#/documentos?prazo=late' });
  const dcm = out.data.commerce;
  if (dcm && dcm.to_ship) rec.push({ tone: 'warning', title: `${dcm.to_ship} pedido(s) online para enviar`, body: 'Pedidos pagos aguardando expedição.', link: '#/vendas-online?aba=pedidos' });
  if (dcm && dcm.stock_pending) rec.push({ tone: 'warning', title: `${dcm.stock_pending} pedido(s) online sem baixa no estoque`, body: 'Faltou saldo ou o item não está ligado a um produto.', link: '#/vendas-online?aba=pedidos' });
  const dlv = out.data.live;
  if (dlv && dlv.live) rec.push({ tone: 'warning', title: `Ao vivo agora: ${dlv.live.title}`, body: 'A live da BOUT está no ar. Entre para assistir.', link: '#/live?id=' + dlv.live.id });
  const dws = out.data.website;
  if (dws && dws.leads_new) rec.push({ tone: 'accent', title: `${dws.leads_new} contato${dws.leads_new > 1 ? 's' : ''} novo${dws.leads_new > 1 ? 's' : ''} pela página da empresa`, body: 'Responda enquanto o interesse está alto.', link: '#/site?aba=contatos' });
  if (dws && dws.changed && can(ctx, 'website.manage')) rec.push({ tone: 'info', title: 'A página da empresa tem alterações não publicadas', body: 'Veja a prévia e publique.', link: '#/site' });
  for (const p of out.data.partners || []) {
    const n = p.next, today = new Date(Date.now() - 3 * 36e5).toISOString().slice(0, 10);
    if (n && (n.now || n.starts_at.slice(0, 10) === today)) rec.push({ tone: n.now ? 'warning' : 'info', title: `${n.now ? 'Reunião agora' : 'Reunião hoje às ' + n.starts_at.slice(11, 16)} · ${p.label}: ${n.title}`, body: n.meeting_url ? 'O link da reunião está no botão do topo.' : 'O profissional ainda vai enviar o link.', link: '#/parceiros' });
  }
  const dib = out.data.inbox;
  if (dib && dib.unassigned) rec.push({ tone: 'warning', title: `${dib.unassigned} atendimento${dib.unassigned > 1 ? 's' : ''} sem responsável`, body: 'Assuma ou distribua para o cliente não ficar sem resposta.', link: '#/atendimento?quem=unassigned' });
  const dcs = out.data.consulting;
  if (dcs && dcs.actions_late) rec.push({ tone: 'warning', title: `${dcs.actions_late} prioridade${dcs.actions_late > 1 ? 's' : ''} da consultoria atrasada${dcs.actions_late > 1 ? 's' : ''}`, body: 'Veja no card "Prioridades da consultoria" e atualize o andamento.', link: '#/inicio' });
  const dmk = out.data.marketing;
  if (dmk && dmk.review && can(ctx, 'marketing.approve')) rec.push({ tone: 'accent', title: `${dmk.review} publicaç${dmk.review > 1 ? 'ões' : 'ão'} esperando aprovação`, body: 'Aprove ou peça ajustes para não atrasar o calendário.', link: '#/marketing?aba=calendario' });
  if (dmk && dmk.late) rec.push({ tone: 'warning', title: `${dmk.late} publicaç${dmk.late > 1 ? 'ões' : 'ão'} atrasada${dmk.late > 1 ? 's' : ''} no calendário`, body: 'A data passou e ainda não foi publicada.', link: '#/marketing?aba=calendario' });
  const dpj = out.data.projects;
  if (dpj && dpj.late_tasks) rec.push({ tone: 'warning', title: `${dpj.late_tasks} tarefa${dpj.late_tasks > 1 ? 's' : ''} de projeto atrasada${dpj.late_tasks > 1 ? 's' : ''}`, body: 'Reveja prazos ou responsáveis no Kanban.', link: '#/projetos' });
  const dop = out.data.operations;
  if (dop && dop.late) rec.push({ tone: 'warning', title: `${dop.late} ordem${dop.late > 1 ? 'ns' : ''} de serviço com prazo vencido`, body: 'Ajuste o prazo ou avise o cliente.', link: '#/os?status=late' });
  if (dop && dop.awaiting) rec.push({ tone: 'info', title: `${dop.awaiting} orçamento${dop.awaiting > 1 ? 's' : ''} aguardando aprovação`, body: 'Lembre o cliente de responder pelo link.', link: '#/os?status=awaiting' });
  const dcr = out.data.crm;
  if (dcr && dcr.followups_overdue) rec.push({ tone: 'warning', title: `${dcr.followups_overdue} follow-up${dcr.followups_overdue > 1 ? 's' : ''} vencido${dcr.followups_overdue > 1 ? 's' : ''} no CRM`, body: 'Retome o contato antes que o cliente esfrie.', link: '#/crm?aba=followups' });
  if (dt && dt.overdue) rec.push({ tone: 'warning', title: `${dt.overdue} tarefa${dt.overdue > 1 ? 's' : ''} atrasada${dt.overdue > 1 ? 's' : ''}`, body: 'Revise prazos ou redistribua responsáveis.', link: '#/tarefas?filtro=overdue' });
  if (dc && dc.total === 0) rec.push({ tone: 'info', title: 'Cadastre seus primeiros clientes', body: 'Eles serão usados por CRM, agenda, vendas e relatórios.', link: '#/clientes?novo=1' });
  if (dc && dc.newPrev > 0 && dc.newInPeriod < dc.newPrev) rec.push({ tone: 'info', title: 'Menos clientes novos que no período anterior', body: `${dc.newInPeriod} agora contra ${dc.newPrev} antes.`, link: '#/clientes' });
  if (dt && dt.open === 0 && dc && dc.total > 0) rec.push({ tone: 'success', title: 'Nenhuma tarefa aberta', body: 'Crie tarefas de acompanhamento para seus clientes.', link: '#/tarefas?novo=1' });
  if (ctx.membership.role_key === 'owner' && ctx.company.require_mfa_admins === 0 && !ctx.user.mfa_enabled_at) rec.push({ tone: 'info', title: 'Ative a verificação em duas etapas', body: 'Proteja a conta do proprietário com um código no celular.', link: '#/configuracoes/seguranca' });
  out.data.recommendations = rec;
  out.cards = CARD_IDS;
  return out;
});

/* ================= preferências ================= */
on('GET', '/preferences/:key', (ctx, req, P) => { need(ctx); V.oneOf(P.key, ['nav', 'dashboard'], 'Preferência'); return prefs(ctx, P.key) || {}; });
on('PUT', '/preferences/:key', async (ctx, req, P) => {
  need(ctx);
  const key = V.oneOf(P.key, ['nav', 'dashboard'], 'Preferência'), b = await readJson(req, 20000);
  const strArr = (v, max = 60) => (Array.isArray(v) ? v.filter(x => typeof x === 'string' && x.length <= 40).slice(0, max) : []);
  let val;
  if (key === 'nav') val = { favorites: strArr(b.favorites, 12), order: strArr(b.order), collapsed: !!b.collapsed };
  else val = { cards: strArr(b.cards, 40).filter(c => CARD_IDS.includes(c)), preset: ['7d', '30d', '90d', 'month', 'last_month', 'year', 'custom'].includes(b.preset) ? b.preset : '30d' };
  D.run(`INSERT INTO user_preferences (user_id, company_id, key, value_json, updated_at) VALUES (?,?,?,?,?)
    ON CONFLICT(user_id, company_id, key) DO UPDATE SET value_json=excluded.value_json, updated_at=excluded.updated_at`, ctx.user.id, ctx.company.id, key, JSON.stringify(val), D.now());
  return val;
});

/* ================= busca universal ================= */
on('GET', '/search', (ctx, req) => {
  need(ctx);
  const term = (new URL(req.url, 'http://x').searchParams.get('q') || '').trim().slice(0, 80);
  if (term.length < 2) return { customers: [], tasks: [], more: [] };
  const like = `%${term}%`, out = { customers: [], tasks: [], more: [] }, cid = ctx.company.id;
  if (can(ctx, 'customers.view')) out.customers = D.all('SELECT id, name, email FROM customers WHERE company_id=? AND archived_at IS NULL AND ' + D.matchSql('name', 'email', 'phone', 'document') + ' ORDER BY name LIMIT 6', ctx.company.id, term);
  if (can(ctx, 'tasks.view')) { const s = taskScope(ctx); out.tasks = D.all(`SELECT t.id, t.title, t.status FROM tasks t WHERE t.company_id=? AND t.archived_at IS NULL${s.sql} AND ${D.matchSql('t.title')} ORDER BY t.updated_at DESC LIMIT 6`, ctx.company.id, ...s.args, term); }
  // Busca em tudo que a pessoa pode ver (a permissão já considera o módulo ligado): produtos, fornecedores, lançamentos, negociações, OS, projetos, documentos e pessoas
  const add = (g, ic, rows, fn) => rows.forEach(r => out.more.push({ g, ic, ...fn(r) }));
  if (can(ctx, 'stock.view')) {
    add('Produtos', 'package', D.all('SELECT id, name, sku FROM stk_products WHERE company_id=? AND archived_at IS NULL AND ' + D.matchSql('name', 'sku', 'barcode') + ' ORDER BY name LIMIT 5', cid, term), r => ({ t: r.name, sub: r.sku, href: 'estoque?id=' + r.id }));
    add('Fornecedores', 'building', D.all('SELECT id, name, phone FROM stk_suppliers WHERE company_id=? AND archived_at IS NULL AND ' + D.matchSql('name', 'document', 'email') + ' ORDER BY name LIMIT 5', cid, term), r => ({ t: r.name, sub: r.phone || '', href: 'estoque' }));
  }
  if (can(ctx, 'finance.view')) add('Financeiro', 'wallet', D.all('SELECT id, kind, description, due_date, paid_date FROM fin_entries WHERE company_id=? AND canceled_at IS NULL AND ' + D.matchSql('description', 'document') + ' ORDER BY due_date DESC LIMIT 5', cid, term),
    r => ({ t: r.description, sub: `${r.kind === 'income' ? 'A receber' : 'A pagar'} · ${r.paid_date ? 'pago' : 'vence ' + r.due_date.split('-').reverse().join('/')}`, href: 'financeiro?aba=' + (r.kind === 'income' ? 'receber' : 'pagar') }));
  if (can(ctx, 'crm.view')) add('Negociações', 'kanban', D.all('SELECT id, title, lead_name FROM crm_deals WHERE company_id=? AND archived_at IS NULL AND ' + D.matchSql('title', 'lead_name', 'lead_company') + ' ORDER BY updated_at DESC LIMIT 5', cid, term), r => ({ t: r.title, sub: r.lead_name || '', href: 'crm?id=' + r.id }));
  if (can(ctx, 'operations.view')) add('Ordens de serviço', 'wrench', D.all('SELECT id, number, title FROM ops_orders WHERE company_id=? AND archived_at IS NULL AND (' + D.matchSql('title', 'equipment') + ' OR CAST(number AS TEXT)=?) ORDER BY number DESC LIMIT 5', cid, term, term), r => ({ t: `OS ${r.number} · ${r.title}`, href: 'os' }));
  if (can(ctx, 'projects.view')) add('Projetos', 'folder-kanban', D.all('SELECT id, name FROM prj_projects WHERE company_id=? AND archived_at IS NULL AND ' + D.matchSql('name') + ' ORDER BY name LIMIT 5', cid, term), r => ({ t: r.name, href: 'projetos?id=' + r.id }));
  if (can(ctx, 'documents.view')) { const own = can(ctx, 'documents.restricted'); add('Documentos', 'file-text', D.all(`SELECT id, number, title FROM doc_documents WHERE company_id=? AND archived_at IS NULL AND ${D.matchSql('title')}${own ? '' : ' AND (restricted=0 OR created_by=?)'} ORDER BY updated_at DESC LIMIT 5`, cid, term, ...(own ? [] : [ctx.user.id])), r => ({ t: r.title, sub: 'Nº ' + r.number, href: 'documentos?id=' + r.id })); }
  if (can(ctx, 'people.view')) add('Pessoas', 'id-card', D.all('SELECT id, name FROM ppl_employees WHERE company_id=? AND archived_at IS NULL AND ' + D.matchSql('name', 'email') + ' ORDER BY name LIMIT 5', cid, term), r => ({ t: r.name, href: 'pessoas' }));
  return out;
});

/* ================= auditoria ================= */
on('GET', '/audit', (ctx, req) => {
  need(ctx, 'audit.view');
  const page = Math.max(1, parseInt(new URL(req.url, 'http://x').searchParams.get('page'), 10) || 1), size = 40;
  const total = D.get('SELECT count(*) n FROM audit_logs WHERE company_id=?', ctx.company.id).n;
  const rows = D.all(`SELECT a.id, a.action, a.entity, a.entity_id, a.changes_json, a.created_at, u.name AS user FROM audit_logs a LEFT JOIN users u ON u.id=a.user_id
    WHERE a.company_id=? ORDER BY a.id DESC LIMIT ? OFFSET ?`, ctx.company.id, size, (page - 1) * size);
  return { rows: rows.map(r => ({ ...r, changes: r.changes_json ? JSON.parse(r.changes_json) : null, changes_json: undefined })), total, page, pages: Math.max(1, Math.ceil(total / size)) };
});

/* ================= pagamentos e Painel BOUT ================= */
require('./billing').register(on);
require('./jobs').register(on);
require('./ai').register(on);
require('./finance').register(on);
require('./schedule').register(on);
require('./crm').register(on);
require('./stock').register(on);
require('./pdv').register(on);
require('./operations').register(on);
require('./projects').register(on);
require('./people').register(on);
require('./pet').register(on);
require('./barber').register(on);
require('./aesthetics').register(on);
require('./fitness').register(on);
require('./whatsapp-login').register(on);
require('./restaurant').register(on);
require('./health').register(on);
require('./health-clinical').register(on);
require('./dental').register(on);
require('./encounters').register(on);
require('./nutrition').register(on);
require('./vet').register(on);
require('./workshop').register(on);
require('./autoparts').register(on);
require('./fiscal').register(on);
require('./trash').register(on);
require('./budgets').register(on);
require('./yard').register(on);
require('./fin-import').register(on);
require('./nfe-entry').register(on);
require('./sales-orders').register(on);
require('./sales-returns').register(on);
require('./apparel').register(on);
require('./marketing').register(on);
require('./consulting').register(on);
require('./documents').register(on);
require('./reports').register(on);
require('./automations').register(on);
require('./inbox').register(on);
require('./instagram').register(on);
require('./agent').register(on);
require('./legal').register(on);
require('./accounting').register(on);
require('./partners').register(on);
require('./agendas').register(on);
require('./website').register(on);
require('./academy').register(on);
require('./live').register(on);
require('./universe').register(on);
// TV do topo: o que está no ar, a próxima live e o curso para continuar (só do que a empresa tem e a pessoa pode ver)
on('GET', '/tv', ctx => {
  const aca = ctx.modules.active.has('academy') && can(ctx, 'academy.view'), lv = ctx.modules.active.has('live') && can(ctx, 'live.view');
  if (!aca && !lv) fail(403, 'Cursos e lives não estão liberados para você');
  const L = lv ? require('./live').summary(ctx) : null, A = aca ? require('./academy').summary(ctx) : null;
  return { academy: aca, live: lv, live_now: L && L.live ? { id: L.live.id, title: L.live.title } : null, live_next: L && L.next ? { id: L.next.id, title: L.next.title, starts_at: L.next.starts_at } : null,
    continue: A && A.continue, started: A ? A.started : 0, completed: A ? A.completed : 0 };
});
require('./commerce').register(on);
require('./whitelabel').register(on);
require('./cep').register(on);
profiles.register(on);
require('./presentation').register(on);
require('./earnings').register(on);

/* ================= despacho ================= */
async function handle(req, res, p) {
  const s = auth.session(req);
  if (!s) fail(401, 'Faça login para continuar');
  for (const r of routes) {
    if (r.method !== req.method) continue;
    const m = p.match(r.re); if (!m) continue;
    let ctx = context(s.user, s.active_company_id);
    if (!ctx.company) {
      // Sem empresa ativa (vínculo removido, suspenso ou empresa arquivada): abre a próxima empresa disponível da pessoa
      const next = D.get(`SELECT m.company_id FROM memberships m JOIN companies c ON c.id=m.company_id
        WHERE m.user_id=? AND m.status='active' AND c.archived_at IS NULL ORDER BY c.name LIMIT 1`, s.user.id);
      D.run('UPDATE sessions SET active_company_id=? WHERE id=?', next ? next.company_id : null, s.id);
      if (next) ctx = context(s.user, next.company_id);
    }
    const params = Object.fromEntries(Object.entries(m.groups || {}).map(([k, v]) => [k, decodeURIComponent(v)]));
    // Repetição segura: com o cabeçalho Idempotency-Key, a mesma requisição enviada de novo (rede instável, clique duplo,
    // reenvio) devolve o resultado da primeira e não grava duas vezes (venda, baixa, movimento de estoque, lançamento…)
    const ik = req.method !== 'GET' && ctx.company ? String(req.headers['idempotency-key'] || '').trim() : '';
    if (ik) {
      if (ik.length < 8 || ik.length > 100) fail(400, 'Idempotency-Key deve ter de 8 a 100 caracteres');
      const key = [ctx.company.id, ctx.user.id, ik];
      const ins = D.run("INSERT OR IGNORE INTO idempotency_keys (company_id, user_id, key, method, path, status, created_at) VALUES (?,?,?,?,?,'pending',?)", ...key, req.method, p, D.now());
      if (!ins.changes) {
        const prev = D.get('SELECT * FROM idempotency_keys WHERE company_id=? AND user_id=? AND key=?', ...key);
        if (prev.method !== req.method || prev.path !== p) fail(409, 'Esta chave de repetição já foi usada em outra operação');
        if (prev.status === 'pending') fail(409, 'Esta operação ainda está sendo processada. Aguarde um instante.');
        if (!prev.response_json) fail(409, 'Esta operação já foi concluída. Atualize a tela.');
        return send(res, 200, prev.response_json, { 'idempotent-replay': 'true' });
      }
      let out;
      try { out = await r.handler(ctx, req, params, res); }
      catch (e) { D.run('DELETE FROM idempotency_keys WHERE company_id=? AND user_id=? AND key=?', ...key); throw e; }   // falhou: pode tentar de novo
      const body = JSON.stringify(out === undefined ? { ok: true } : out);
      // resposta grande (arquivo, foto) não é guardada: a repetição só avisa que já foi feita
      D.run("UPDATE idempotency_keys SET status='done', response_json=? WHERE company_id=? AND user_id=? AND key=?", body.length <= 256e3 ? body : null, ...key);
      return send(res, 200, body);
    }
    const out = await r.handler(ctx, req, params, res);
    return send(res, 200, out === undefined ? { ok: true } : out);
  }
  fail(404, 'Rota não encontrada');
}

module.exports = { handle };
