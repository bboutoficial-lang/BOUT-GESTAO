'use strict';
// Base modular: perfis profissionais com versão, o perfil de cada empresa (solo ou equipe) e o histórico de trocas.
// O perfil configura o menu (módulos e nomes) e os dados iniciais (categorias de receita). Não mexe em permissões:
// só a função (papel) de cada pessoa autoriza ações. Nunca desativa módulos nem apaga dados; nomes que a empresa
// escolheu à mão são preservados.
const D = require('./db');
const { fail, readJson, ipOf, V } = require('./http');
const { can, need, companyModules } = require('./access');
const audit = require('./audit');

const TEAM = { solo: 'Só eu', team: 'Com equipe' };
const LOG = (ctx, req, action, entity, entityId, changes) => audit.log({ companyId: ctx.company.id, userId: ctx.user.id, action, entity, entityId, changes, ip: ipOf(req) });

// Perfil fica disponível só se ele e todos os módulos dele estão prontos
function effectiveStatus(profile, moduleStatus) {
  if (profile.status !== 'available') return 'planned';
  return (profile.modules || []).every(k => moduleStatus[k] === 'available') ? 'available' : 'planned';
}

function registry() {
  const ms = Object.fromEntries(D.all('SELECT key, status FROM modules').map(m => [m.key, m.status]));
  const names = Object.fromEntries(D.all('SELECT key, name FROM modules').map(m => [m.key, m.name]));
  return D.all('SELECT * FROM profiles ORDER BY sort').map(r => {
    const def = JSON.parse(r.definition_json), p = { key: r.key, name: r.name, version: r.version, status: r.status, ...def };
    return { key: p.key, name: p.name, version: p.version, status: effectiveStatus(p, ms), theme: def.theme,
      modules: def.modules.map(k => ({ key: k, name: names[k] || k })), labels: def.labels, income: def.income, home: def.home || null, home_module: def.home_module || null };
  });
}
const profileOf = key => registry().find(p => p.key === key);

function current(cid) {
  const c = D.get('SELECT * FROM company_profiles WHERE company_id=?', cid);
  if (!c) return null;
  const p = D.get('SELECT name, version FROM profiles WHERE key=?', c.profile_key);
  return { key: c.profile_key, name: p ? p.name : c.profile_key, version: c.profile_version, latest_version: p ? p.version : c.profile_version,
    team_mode: c.team_mode, team_label: TEAM[c.team_mode], labels: JSON.parse(c.labels_json || '{}'), applied_at: c.applied_at };
}

// Módulos do perfil + dependências (recursivo)
function withDeps(keys) {
  const deps = D.all('SELECT module_key, depends_on FROM module_dependencies'), out = new Set(keys);
  let grew = true;
  while (grew) { grew = false; for (const d of deps) if (out.has(d.module_key) && !out.has(d.depends_on)) { out.add(d.depends_on); grew = true; } }
  return out;
}

// Aplica o perfil na empresa. enableModules: liga os módulos do perfil que estão no plano (nunca desliga nada).
// extra: segundo perfil da empresa (ex.: autopeças + oficina). Só acrescenta nomes de menu que o principal não definiu
// e as categorias de receita; não troca o perfil principal nem apaga nada dele.
function apply(ctx, req, { key, teamMode, source, enableModules, extra = false }) {
  const p = profileOf(key);
  if (!p) fail(404, 'Perfil não encontrado');
  if (p.status !== 'available') fail(409, `${p.name} ainda está em desenvolvimento`);
  const cid = ctx.company.id, uid = ctx.user.id, t = D.now();
  const prev = D.get('SELECT * FROM company_profiles WHERE company_id=?', cid);
  const prevApplied = prev ? JSON.parse(prev.labels_json || '{}') : {};
  const changes = { enabled: [], labels: {}, labels_kept: [], labels_removed: [], categories: [] };
  D.tx(() => {
    // 1) módulos (só liga; o que a empresa já usa continua como está)
    if (enableModules) {
      const cm = companyModules(cid), avail = new Set(D.all("SELECT key FROM modules WHERE status='available' AND always_on=0").map(r => r.key));
      const want = [...withDeps(p.modules.map(m => m.key))].filter(k => !(teamMode === 'solo' && k === 'people'));
      for (const k of want) {
        if (!avail.has(k) || !cm.inPlan.has(k) || cm.active.has(k)) continue;
        D.run(`INSERT INTO company_modules (company_id, module_key, enabled, changed_at, changed_by) VALUES (?,?,1,?,?)
          ON CONFLICT(company_id, module_key) DO UPDATE SET enabled=1, changed_at=excluded.changed_at, changed_by=excluded.changed_by`, cid, k, t, uid);
        changes.enabled.push(k);
      }
    }
    // 2) nomes no menu: troca só os que o perfil anterior colocou; nome escolhido pela empresa fica
    const own = Object.fromEntries(D.all('SELECT module_key, label FROM module_labels WHERE company_id=?', cid).map(r => [r.module_key, r.label]));
    if (!extra) for (const [m, l] of Object.entries(prevApplied)) if (own[m] === l && !(m in p.labels)) { D.run('DELETE FROM module_labels WHERE company_id=? AND module_key=?', cid, m); changes.labels_removed.push(m); }
    for (const [m, l] of Object.entries(p.labels)) {
      if (own[m] && (extra || own[m] !== prevApplied[m])) { changes.labels_kept.push(m); continue; }
      D.run('INSERT INTO module_labels (company_id, module_key, label) VALUES (?,?,?) ON CONFLICT(company_id, module_key) DO UPDATE SET label=excluded.label', cid, m, l);
      changes.labels[m] = l;
    }
    // 3) dados iniciais: categorias de receita do perfil (só se o Financeiro estiver ativo; nunca duplica)
    if (companyModules(cid).active.has('finance') && p.income.length) {
      require('./finance').ensureSetup(ctx);
      for (const name of p.income) {
        const r = D.run('INSERT OR IGNORE INTO fin_categories (id, company_id, kind, name, nature, created_at, updated_at) VALUES (?,?,?,?,?,?,?)', D.uuid(), cid, 'income', name, null, t, t);
        if (r.changes) changes.categories.push(name);
      }
    }
    if (extra && prev) D.run('UPDATE company_profiles SET labels_json=?, updated_at=? WHERE company_id=?', JSON.stringify({ ...prevApplied, ...changes.labels }), t, cid);
    else {
      D.run(`INSERT INTO company_profiles (company_id, profile_key, profile_version, team_mode, labels_json, applied_at, applied_by, updated_at) VALUES (?,?,?,?,?,?,?,?)
        ON CONFLICT(company_id) DO UPDATE SET profile_key=excluded.profile_key, profile_version=excluded.profile_version, team_mode=excluded.team_mode,
        labels_json=excluded.labels_json, applied_at=excluded.applied_at, applied_by=excluded.applied_by, updated_at=excluded.updated_at`,
        cid, p.key, p.version, teamMode, JSON.stringify(changes.labels), t, uid, t);
      D.run('UPDATE companies SET segment=?, updated_at=? WHERE id=?', p.key, t, cid);
    }
    D.run('INSERT INTO company_profile_history (id, company_id, profile_key, profile_version, team_mode, source, changes_json, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
      D.uuid(), cid, p.key, p.version, teamMode, source, JSON.stringify(changes), uid, t);
    LOG(ctx, req, 'apply_profile', 'company_profile', cid, { profile: p.key, version: p.version, team_mode: teamMode, source, from: prev ? prev.profile_key : null, ...(extra ? { second: true } : {}), ...changes });
  });
  return { profile: p.key, version: p.version, team_mode: teamMode, ...changes };
}

const readTeam = v => V.oneOf(v, Object.keys(TEAM), 'Solo ou equipe', 'team');

function register(on) {
  // Registro navegável dos perfis (estado e versão) + o perfil da empresa e o histórico de trocas
  on('GET', '/profiles', ctx => {
    need(ctx);
    const manage = can(ctx, 'settings.company');
    return { profiles: registry(), team_modes: TEAM, current: current(ctx.company.id), can: { manage },
      history: manage ? D.all(`SELECT h.profile_key, h.profile_version, h.team_mode, h.source, h.changes_json, h.created_at, u.name AS user, p.name AS profile_name
        FROM company_profile_history h LEFT JOIN users u ON u.id=h.created_by LEFT JOIN profiles p ON p.key=h.profile_key
        WHERE h.company_id=? ORDER BY h.created_at DESC LIMIT 30`, ctx.company.id).map(h => ({ ...h, changes: JSON.parse(h.changes_json), changes_json: undefined })) : [] };
  });
  // Trocar de perfil (ou atualizar para a versão nova): liga os módulos do perfil que faltam, sem desligar nada
  on('PUT', '/company/profile', async (ctx, req) => {
    need(ctx, 'settings.company');
    const b = await readJson(req);
    const key = V.str(b.profile, { name: 'Perfil', required: true, max: 40 });
    return apply(ctx, req, { key, teamMode: readTeam(b.team_mode), source: 'change', enableModules: b.enable_modules !== false });
  });
}

module.exports = { register, apply, registry, current, effectiveStatus, readTeam, TEAM };
