'use strict';
// Limites de cada plano: pessoas na equipe, profissionais na agenda, unidades e clientes cadastrados.
// Só barram o que é novo (convidar, cadastrar, reativar ou restaurar). Quem já passou do limite não perde nada:
// nada é apagado nem arquivado, apenas não dá para acrescentar até trocar de plano ou arquivar algo.
// Atendimento (WhatsApp e Instagram), agenda online e vendas criam clientes sem travar, para nenhum cliente se perder.
const D = require('./db');
const C = require('./catalog');
const { fail } = require('./http');

const KINDS = {
  team: { label: 'Pessoas na equipe', one: 'pessoa na equipe', many: 'pessoas na equipe' },
  professionals: { label: 'Profissionais na agenda', one: 'profissional na agenda', many: 'profissionais na agenda' },
  units: { label: 'Unidades', one: 'unidade', many: 'unidades' },
  customers: { label: 'Clientes cadastrados', one: 'cliente cadastrado', many: 'clientes cadastrados' },
};

// Equipe: colaboradores ativos (a equipe BOUT não conta) + convites ainda válidos
function count(cid, kind, o = {}) {
  if (kind === 'team') {
    const members = D.get(`SELECT count(*) n FROM memberships m JOIN users u ON u.id=m.user_id
      WHERE m.company_id=? AND m.status='active' AND u.is_platform_admin=0 AND m.user_id<>?`, cid, o.exceptUser || '').n;
    if (o.members) return members;
    return members + D.get(`SELECT count(*) n FROM invites WHERE company_id=? AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > ? AND lower(email)<>?`,
      cid, D.now(), (o.exceptEmail || '').toLowerCase()).n;
  }
  if (kind === 'professionals') return D.get("SELECT count(*) n FROM sch_resources WHERE company_id=? AND kind='professional' AND archived_at IS NULL", cid).n;
  if (kind === 'units') return D.get('SELECT count(*) n FROM units WHERE company_id=? AND archived_at IS NULL', cid).n;
  if (kind === 'customers') return D.get('SELECT count(*) n FROM customers WHERE company_id=? AND archived_at IS NULL', cid).n;
  throw new Error('limite desconhecido: ' + kind);
}

// Plano da empresa e os limites dele (null = sem limite). Empresa sem assinatura: sem limites.
function planOf(cid) {
  const sub = D.get('SELECT plan_id FROM subscriptions WHERE company_id=?', cid);
  const p = sub && C.PLANS.find(x => x.id === sub.plan_id);
  if (!p) return null;
  return { id: p.id, name: (D.get('SELECT name FROM plans WHERE id=?', p.id) || p).name, limits: p.limits || {} };
}

// Barra a inclusão de `add` itens se passar do limite do plano
function check(cid, kind, add = 1, o = {}) {
  const p = planOf(cid); if (!p) return;
  const max = p.limits[kind]; if (max == null) return;
  if (count(cid, kind, o) + add <= max) return;
  const k = KINDS[kind];
  fail(402, `O plano ${p.name} permite até ${max.toLocaleString('pt-BR')} ${max === 1 ? k.one : k.many}. Para incluir mais, troque de plano em Configurações › Plano e pagamentos${kind === 'team' ? ' ou suspenda o acesso de alguém' : ' ou arquive o que não usa mais'}.`, { limit: kind, max });
}

// Limites de um plano para mostrar na tela
const listOf = limits => Object.keys(KINDS).map(k => ({ key: k, label: KINDS[k].label, max: limits && limits[k] != null ? limits[k] : null }));
const forPlan = id => listOf((C.PLANS.find(p => p.id === id) || {}).limits);

// Uso atual da empresa em cada limite do plano dela
function usage(cid) {
  const p = planOf(cid);
  return listOf(p && p.limits).map(l => ({ ...l, used: count(cid, l.key) }));
}

module.exports = { check, count, usage, forPlan, KINDS };
