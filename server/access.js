'use strict';
// Controle de acesso: plano contratado + módulo ativo na empresa + permissão individual (+ autorização por registro nas rotas).
const D = require('./db');
const { fail } = require('./http');

function companyModules(companyId) {
  const sub = D.get('SELECT plan_id, status FROM subscriptions WHERE company_id=?', companyId);
  const inPlan = new Set(sub && sub.status !== 'canceled' ? D.all('SELECT module_key FROM plan_modules WHERE plan_id=?', sub.plan_id).map(r => r.module_key) : []);
  const mods = D.all('SELECT key, status, always_on FROM modules');
  const enabledRows = new Map(D.all('SELECT module_key, enabled FROM company_modules WHERE company_id=?', companyId).map(r => [r.module_key, r.enabled]));
  const active = new Set();
  // Mensalidade em atraso: os módulos ficam pausados até o pagamento ser confirmado (configurações e plano continuam abertos)
  const blocked = !!sub && sub.status === 'past_due';
  if (blocked) return { plan: sub, inPlan, active, blocked };
  for (const m of mods) {
    if (m.status !== 'available' || !inPlan.has(m.key)) continue;
    if (m.always_on || enabledRows.get(m.key) === 1) active.add(m.key);
  }
  return { plan: sub, inPlan, active, blocked: false };
}

function memberPermissions(membership) {
  const perms = new Set(D.all('SELECT permission_key FROM role_permissions WHERE role_id=?', membership.role_id).map(r => r.permission_key));
  for (const o of D.all('SELECT permission_key, effect FROM membership_permissions WHERE membership_id=?', membership.id)) {
    if (o.effect === 'grant') perms.add(o.permission_key); else perms.delete(o.permission_key);
  }
  return perms;
}

const PERM_MODULE = () => new Map(D.all('SELECT key, module_key FROM permissions').map(r => [r.key, r.module_key]));

// Monta o contexto da requisição para a empresa ativa da sessão (sempre revalidado no banco)
function context(user, companyId) {
  if (!companyId) return { user, company: null };
  const membership = D.get(`SELECT m.*, r.key AS role_key, r.name AS role_name FROM memberships m JOIN roles r ON r.id = m.role_id
    WHERE m.company_id=? AND m.user_id=? AND m.status='active'`, companyId, user.id);
  if (!membership) return { user, company: null };
  const company = D.get('SELECT * FROM companies WHERE id=? AND archived_at IS NULL', companyId);
  if (!company) return { user, company: null };
  const mods = companyModules(companyId);
  const permMod = PERM_MODULE();
  const raw = memberPermissions(membership);
  // Permissão de módulo só vale se o módulo estiver ativo (plano + ativação)
  const perms = new Set([...raw].filter(p => { const m = permMod.get(p); return m === null || m === undefined || mods.active.has(m); }));
  return { user, company, membership, perms, modules: mods };
}

const can = (ctx, perm) => !!(ctx.perms && ctx.perms.has(perm));
function need(ctx, ...perms) {
  if (!ctx.company) fail(403, 'Selecione uma empresa');
  for (const p of perms) if (!can(ctx, p)) fail(403, 'Você não tem permissão para esta ação');
}
const privileged = ctx => !!ctx.membership && ['owner', 'admin'].includes(ctx.membership.role_key);

module.exports = { context, can, need, companyModules, privileged };
