'use strict';
// Grava o catálogo no banco e cria a estrutura inicial de cada empresa.
const D = require('./db');
const C = require('./catalog');
const { PRESETS } = require('../public/js/theme-core.js');

function syncCatalog() {
  D.tx(() => {
    // Módulos que chegam numa versão nova (ainda não existem no banco) entram nos planos e funções padrão já existentes
    const known = new Set(D.all('SELECT key FROM modules').map(r => r.key));
    const fresh = known.size ? C.MODULES.filter(m => !known.has(m.key)).map(m => m.key) : [];
    const knownPerms = new Set(D.all('SELECT key FROM permissions').map(r => r.key));
    const freshPerms = knownPerms.size ? new Set(C.PERMISSIONS.map(x => x[0]).filter(k => !knownPerms.has(k))) : new Set();
    C.MODULES.forEach((m, i) => {
      D.run(`INSERT INTO modules (key,name,description,icon,category,status,is_core,always_on,sort) VALUES (?,?,?,?,?,?,?,?,?)
        ON CONFLICT(key) DO UPDATE SET name=excluded.name, description=excluded.description, icon=excluded.icon, category=excluded.category,
        status=excluded.status, is_core=excluded.is_core, always_on=excluded.always_on, sort=excluded.sort`,
        m.key, m.name, m.description, m.icon, m.category, m.status, m.core ? 1 : 0, m.always ? 1 : 0, i);
    });
    D.run('DELETE FROM module_features'); D.run('DELETE FROM module_dependencies');
    for (const m of C.MODULES) {
      (m.features || []).forEach((f, i) => D.run('INSERT INTO module_features (module_key, feature, sort) VALUES (?,?,?)', m.key, f, i));
      (m.deps || []).forEach(d => D.run('INSERT INTO module_dependencies (module_key, depends_on) VALUES (?,?)', m.key, d));
    }
    for (const [key, mod, name] of C.PERMISSIONS)
      D.run(`INSERT INTO permissions (key, module_key, name) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET module_key=excluded.module_key, name=excluded.name`, key, mod, name);
    for (const p of C.PLANS) {
      // Preço e limites: inseridos só na primeira vez (editáveis depois no painel BOUT)
      D.run('INSERT OR IGNORE INTO plans (id,name,price_cents,ai_monthly_limit,sort) VALUES (?,?,?,?,?)', p.id, p.name, p.price, p.ai, p.sort);
      if (!D.get('SELECT 1 FROM plan_benefits WHERE plan_id=?', p.id))
        p.benefits.forEach((b, i) => D.run('INSERT INTO plan_benefits (plan_id, benefit, sort) VALUES (?,?,?)', p.id, b, i));
      if (!D.get('SELECT 1 FROM plan_modules WHERE plan_id=?', p.id))
        C.planModules(p.id).forEach(k => D.run('INSERT INTO plan_modules (plan_id, module_key) VALUES (?,?)', p.id, k));
    }
    for (const key of fresh) {
      for (const p of C.PLANS) if (C.planModules(p.id).includes(key) && D.get('SELECT 1 FROM plan_modules WHERE plan_id=?', p.id)) D.run('INSERT OR IGNORE INTO plan_modules (plan_id, module_key) VALUES (?,?)', p.id, key);
    }
    for (const r of C.ROLE_TEMPLATES) for (const pk of r.perms.filter(x => freshPerms.has(x)))
      D.run('INSERT OR IGNORE INTO role_permissions (role_id, permission_key) SELECT id, ? FROM roles WHERE key=? AND is_system=1', pk, r.key);
    const t = D.now();
    for (const p of PRESETS) {
      D.run(`INSERT INTO themes (id, company_id, preset_key, name, tokens_light, tokens_dark, created_at, updated_at) VALUES (?,NULL,?,?,?,?,?,?)
        ON CONFLICT(preset_key) DO UPDATE SET name=excluded.name, tokens_light=excluded.tokens_light, tokens_dark=excluded.tokens_dark, updated_at=excluded.updated_at`,
        'preset:' + p.key, p.key, p.name, JSON.stringify(p.light), JSON.stringify(p.dark), t, t);
    }
    // Perfis profissionais: registro atual + cada versão publicada guardada (a primeira gravação de uma versão vale)
    for (const p of C.PROFILES) {
      const def = JSON.stringify({ theme: p.theme, modules: p.modules, labels: p.labels, income: p.income, home: p.home || null, home_module: p.home_module || null });
      D.run(`INSERT INTO profiles (key, name, version, status, definition_json, sort, updated_at) VALUES (?,?,?,?,?,?,?)
        ON CONFLICT(key) DO UPDATE SET name=excluded.name, version=excluded.version, status=excluded.status, definition_json=excluded.definition_json, sort=excluded.sort, updated_at=excluded.updated_at`,
        p.key, p.name, p.version, p.status, def, p.sort, t);
      if (p.status === 'available') D.run('INSERT OR IGNORE INTO profile_versions (profile_key, version, definition_json, published_at) VALUES (?,?,?,?)', p.key, p.version, def, t);
    }
    // BOUT Academy: cursos-guia "como usar o BOUT" por profissão (conteúdo da BOUT). Entram publicados; quando a
    // versão do guia sobe, título e texto das aulas são atualizados sem perder o vídeo já enviado para cada aula.
    // Curso arquivado pela equipe BOUT continua arquivado.
    for (const g of require('./academy-guides').GUIDES) {
      const c = D.get('SELECT * FROM aca_courses WHERE guide_key=?', g.key);
      if (c && (c.archived_at || (c.guide_version || 0) >= g.version)) continue;
      const id = c ? c.id : D.uuid(), desc = g.description.slice(0, 4000);
      if (!c) D.run("INSERT INTO aca_courses (id, owner_company_id, title, category, level, description, instructor, min_plan, status, published_at, created_at, updated_at, guide_key, guide_version, profile_key) VALUES (?,NULL,?,'sistema','basic',?,'Equipe BOUT','start','published',?,?,?,?,?,?)",
        id, g.title, desc, t, t, t, g.key, g.version, g.profile);
      else D.run('UPDATE aca_courses SET title=?, description=?, guide_version=?, profile_key=?, updated_at=? WHERE id=?', g.title, desc, g.version, g.profile, t, id);
      const old = D.all('SELECT id FROM aca_lessons WHERE course_id=? AND archived_at IS NULL ORDER BY position, created_at', id);
      g.lessons.forEach((l, i) => {
        if (old[i]) D.run('UPDATE aca_lessons SET position=?, title=?, body=?, duration_min=?, updated_at=? WHERE id=?', i + 1, l.title, l.body, l.min, t, old[i].id);
        else D.run('INSERT INTO aca_lessons (id, course_id, position, title, body, duration_min, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)', D.uuid(), id, i + 1, l.title, l.body, l.min, t, t);
      });
      for (const o of old.slice(g.lessons.length)) D.run('UPDATE aca_lessons SET archived_at=?, updated_at=? WHERE id=?', t, t, o.id);
    }
    // Funções novas do catálogo chegam às funções de proprietário e administrador já existentes
    D.run(`INSERT OR IGNORE INTO role_permissions (role_id, permission_key)
      SELECT r.id, p.key FROM roles r CROSS JOIN permissions p WHERE r.key IN ('owner','admin') AND r.is_system = 1`);
  });
}

function createRoles(companyId) {
  const t = D.now(); const ids = {};
  for (const r of C.ROLE_TEMPLATES) {
    const id = D.uuid(); ids[r.key] = id;
    D.run('INSERT INTO roles (id, company_id, key, name, description, is_system, created_at) VALUES (?,?,?,?,?,1,?)', id, companyId, r.key, r.name, r.description, t);
    for (const p of r.perms) D.run('INSERT INTO role_permissions (role_id, permission_key) VALUES (?,?)', id, p);
  }
  return ids;
}

const DEFAULT_PLAN = () => (C.PLANS.some(p => p.id === process.env.DEFAULT_PLAN) ? process.env.DEFAULT_PLAN : 'start');

function createCompany({ name, ownerId, planId }) {
  return D.tx(() => {
    const t = D.now(), id = D.uuid();
    D.run('INSERT INTO companies (id, name, created_by, created_at, updated_at) VALUES (?,?,?,?,?)', id, name, ownerId, t, t);
    const roles = createRoles(id);
    D.run('INSERT INTO memberships (id, company_id, user_id, role_id, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?)', D.uuid(), id, ownerId, roles.owner, 'active', t, t);
    D.run('INSERT INTO units (id, company_id, name, is_primary, created_at, updated_at) VALUES (?,?,?,1,?,?)', D.uuid(), id, 'Unidade principal', t, t);
    D.run('INSERT INTO subscriptions (id, company_id, plan_id, status, started_at, created_at, updated_at) VALUES (?,?,?,?,?,?,?)', D.uuid(), id, planId || DEFAULT_PLAN(), 'manual', t, t, t);
    D.run('INSERT INTO company_branding (company_id, theme_id, color_mode, updated_at, updated_by) VALUES (?,?,?,?,?)', id, 'preset:bout-original', 'auto', t, ownerId);
    for (const m of D.all("SELECT key FROM modules WHERE is_core = 1 AND always_on = 0 AND status = 'available'"))
      D.run('INSERT INTO company_modules (company_id, module_key, enabled, changed_at, changed_by) VALUES (?,?,1,?,?)', id, m.key, t, ownerId);
    D.run('INSERT INTO audit_logs (company_id, user_id, action, entity, entity_id, created_at) VALUES (?,?,?,?,?,?)', id, ownerId, 'create', 'company', id, t);
    return id;
  });
}

// Migra as contas do BOUT Gestão v7 (data/db.json) para o banco novo, preservando as senhas (mesmo scrypt).
function migrateLegacyUsers(legacyUsers) {
  if (!Array.isArray(legacyUsers) || !legacyUsers.length) return 0;
  if (D.get('SELECT 1 FROM users LIMIT 1')) return 0;
  const owner = legacyUsers.find(u => u.papel === 'dono') || legacyUsers[0];
  let n = 0;
  D.tx(() => {
    const t = D.now(); const ids = {};
    for (const u of legacyUsers) {
      if (!u.email || !u.hash || !u.salt) continue;
      const id = D.uuid(); ids[u.email] = id;
      D.run('INSERT INTO users (id, name, email, password_hash, password_salt, created_at, updated_at) VALUES (?,?,?,?,?,?,?)',
        id, String(u.nome || u.email).slice(0, 80), u.email, u.hash, u.salt, new Date(u.t || Date.now()).toISOString(), t);
      n++;
    }
    if (!ids[owner.email]) return;
    const cid = createCompany({ name: 'Minha empresa', ownerId: ids[owner.email] });
    const roleAdmin = D.get("SELECT id FROM roles WHERE company_id=? AND key='admin'", cid).id;
    for (const u of legacyUsers) if (u !== owner && ids[u.email])
      D.run('INSERT INTO memberships (id, company_id, user_id, role_id, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?)', D.uuid(), cid, ids[u.email], roleAdmin, 'active', t, t);
  });
  console.log(`[migração] ${n} conta(s) do BOUT Gestão v7 migrada(s) para o BOUT Business`);
  return n;
}

module.exports = { syncCatalog, createCompany, migrateLegacyUsers };
