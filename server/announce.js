'use strict';
// Avisos da BOUT para TODOS os assinantes com plano ativo (BOUT Live e BOUT Academy): no sino e por e-mail
// (quando o e-mail está configurado no servidor). Quem tem acesso recebe o convite direto; quem tem plano ativo
// abaixo do mínimo também é avisado, com o plano que libera o conteúdo. Cada pessoa recebe cada aviso uma vez só
// (dedupe na tabela de notificações). Plano ativo: em teste, ativo ou liberado manualmente (atrasado e cancelado não).
const D = require('./db');
const { companyModules } = require('./access');
const mail = require('./mail');

const PLANS = { start: 'BOUT START', essential: 'BOUT ESSENTIAL', growth: 'BOUT GROWTH', enterprise: 'BOUT ENTERPRISE' };
const RANK = { start: 1, essential: 2, growth: 3, enterprise: 4 };

// Pessoas ativas da empresa com a permissão de ver o módulo (pelo papel ou liberada individualmente, sem bloqueio)
const viewers = (cid, perm) => D.all(`SELECT u.id, u.name, u.email FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.company_id=? AND m.status='active' AND u.disabled_at IS NULL AND (
    (EXISTS (SELECT 1 FROM role_permissions rp WHERE rp.role_id=m.role_id AND rp.permission_key=?) AND NOT EXISTS (SELECT 1 FROM membership_permissions x WHERE x.membership_id=m.id AND x.permission_key=? AND x.effect='deny'))
    OR EXISTS (SELECT 1 FROM membership_permissions x WHERE x.membership_id=m.id AND x.permission_key=? AND x.effect='grant'))`, cid, perm, perm, perm);

// o: { module, perm, kind, min_plan, title, body, link, key, upsell }
function announce(o) {
  const t = D.now(), base = (process.env.PUBLIC_URL || '').replace(/\/$/, ''), mails = [];
  let n = 0;
  for (const s of D.all(`SELECT s.company_id, s.plan_id FROM subscriptions s JOIN companies c ON c.id=s.company_id WHERE c.archived_at IS NULL AND s.status IN ('manual','trial','active')`)) {
    if (!companyModules(s.company_id).active.has(o.module)) continue;
    const ok = (RANK[s.plan_id] || 0) >= RANK[o.min_plan || 'start'];
    if (!ok && !o.upsell) continue;                       // ex.: "live cancelada" só interessa a quem teria acesso
    const body = ok ? o.body : `${o.body} · Disponível a partir do plano ${PLANS[o.min_plan]}.`;
    for (const u of viewers(s.company_id, o.perm)) {
      const ins = D.run('INSERT OR IGNORE INTO notifications (id, company_id, user_id, kind, title, body, link, dedupe_key, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
        D.uuid(), s.company_id, u.id, o.kind, o.title, body, o.link, `${o.key}:${s.company_id}:${u.id}`, t).changes;
      if (ins) { n++; if (u.email && !mails.some(m => m.to === u.email)) mails.push({ to: u.email, subject: `BOUT · ${o.title}`, text: `Olá, ${u.name}!\n\n${o.title}\n${body}\n\nAcesse: ${base}/entrar${o.link}\n\nEquipe BOUT` }); }
    }
  }
  // E-mails depois da resposta, um de cada vez (não segura quem clicou em publicar/iniciar)
  if (mails.length && mail.configured()) setImmediate(async () => { for (const m of mails) await mail.sendMail(m).catch(e => console.error('[avisos] e-mail', e.message)); });
  return n;
}

module.exports = { announce, PLANS, RANK };
