'use strict';
// Universo BOUT: central dos serviços da BOUT (Consulting, Academy, Live, Legal e Accounting), "Meus serviços e
// solicitações" e "Benefícios da minha assinatura". Não tem tabela própria nem duplica nada: só lê os registros de
// cada área, da empresa atual, e só do que o plano libera, o módulo está ligado e a pessoa tem permissão de ver.
// Também entrega à Agenda os compromissos BOUT (reuniões de consultoria, jurídico e contábil e lives inscritas).
const D = require('./db');
const { fail } = require('./http');
const { can } = require('./access');
const { PLANS, planModules } = require('./catalog');

const SERVICES = [
  { key: 'consulting', name: 'BOUT Consulting', path: 'consultoria', perm: 'consulting.view', icon: 'handshake', text: 'Consultoria e acompanhamento: reuniões, diagnóstico, metas e planos de ação.' },
  { key: 'academy', name: 'BOUT Academy', path: 'academia', perm: 'academy.view', icon: 'graduation-cap', text: 'Cursos, videoaulas e materiais para você e sua equipe.' },
  { key: 'live', name: 'BOUT Live', path: 'live', perm: 'live.view', icon: 'radio', text: 'Lives, mentorias coletivas, palestras e gravações.' },
  { key: 'legal', name: 'BOUT Legal', path: 'juridico', perm: 'legal.view', icon: 'scale', text: 'Advogados habilitados: solicitações, propostas e documentos com sigilo.' },
  { key: 'accounting', name: 'BOUT Accounting', path: 'contabil', perm: 'accounting.view', icon: 'calculator', text: 'Contadores habilitados: orçamento, documentos e acompanhamento.' },
];
const RANK = { start: 1, essential: 2, growth: 3, enterprise: 4 };
const TZ = -3 * 36e5;
const nowLocal = () => new Date(Date.now() + TZ).toISOString().slice(0, 16);
const addMin = (dt, m) => new Date(Date.parse(dt + ':00Z') + m * 6e4).toISOString().slice(0, 16);
const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));

const minPlan = key => PLANS.find(p => planModules(p.id).includes(key)) || null;
const planOf = cid => { const s = D.get('SELECT s.plan_id, s.status, p.name FROM subscriptions s LEFT JOIN plans p ON p.id=s.plan_id WHERE s.company_id=?', cid); return s && s.status !== 'canceled' ? { id: s.plan_id, name: s.name } : null; };
// ok: pode usar · noperm: a empresa tem, a pessoa não tem permissão · off: está no plano, módulo desligado · plan: outro plano
function stateOf(ctx, s) {
  if (!ctx.modules.inPlan.has(s.key)) return 'plan';
  if (!ctx.modules.active.has(s.key)) return 'off';
  return can(ctx, s.perm) ? 'ok' : 'noperm';
}
const okFor = (ctx, key) => { const s = SERVICES.find(x => x.key === key); return !!s && stateOf(ctx, s) === 'ok'; };
const proName = (svc, id) => id ? (D.get(`SELECT name FROM ${svc === 'legal' ? 'lgl_professionals' : 'acc_professionals'} WHERE id=?`, id) || {}).name || null : null;

function info(ctx, key) {
  const cid = ctx.company.id;
  if (key === 'consulting') { const s = require('./consulting').summary(ctx); return { next: s.next, quota: s.quota, requested: s.requested }; }
  if (key === 'academy') return require('./academy').summary(ctx);
  if (key === 'live') { const s = require('./live').summary(ctx); return { live: s.live && { id: s.live.id, title: s.live.title }, next: s.next && { id: s.next.id, title: s.next.title, starts_at: s.next.starts_at } }; }
  if (key === 'legal') { const s = require('./legal').summary(ctx); return { open: s.open, proposals: s.proposals }; }
  if (key === 'accounting') {
    const l = D.get("SELECT professional_id, status FROM acc_links WHERE company_id=? AND status IN ('pending','active')", cid);
    return { linked: !!(l && l.status === 'active'), pending: !!(l && l.status === 'pending'), professional: l ? proName('accounting', l.professional_id) : null,
      proposals: D.get("SELECT count(*) n FROM acc_proposals WHERE company_id=? AND status='sent'", cid).n };
  }
  return null;
}

/* ---------- compromissos BOUT na Agenda ---------- */
// Reuniões de consultoria e de profissionais parceiros (marcadas) e lives em que a pessoa se inscreveu.
function agendaItems(ctx, from, to) {
  if (!ctx.company || !isDate(from) || !isDate(to)) return [];
  const cid = ctx.company.id, a = from + 'T00:00', b = to + 'T23:59', out = [];
  if (okFor(ctx, 'consulting'))
    for (const m of D.all("SELECT id, topic, mode, starts_at, duration_min, location, meeting_url FROM cns_meetings WHERE company_id=? AND status='scheduled' AND starts_at BETWEEN ? AND ? ORDER BY starts_at", cid, a, b))
      out.push({ kind: 'consulting', label: 'BOUT Consulting', title: m.topic || 'Consultoria', starts_at: m.starts_at, ends_at: addMin(m.starts_at, m.duration_min || 60), where: m.mode === 'online' ? 'Online' : m.location || 'Presencial', url: m.meeting_url || null, href: '#/consultoria?aba=reunioes' });
  for (const svc of ['legal', 'accounting']) if (okFor(ctx, svc))
    for (const m of D.all("SELECT id, title, starts_at, duration_min, meeting_url, professional_id FROM ptn_meetings WHERE company_id=? AND service=? AND status='scheduled' AND starts_at BETWEEN ? AND ? ORDER BY starts_at", cid, svc, a, b))
      out.push({ kind: svc, label: svc === 'legal' ? 'BOUT Legal' : 'BOUT Accounting', title: m.title, starts_at: m.starts_at, ends_at: addMin(m.starts_at, m.duration_min || 60), where: proName(svc, m.professional_id) || 'Online', url: m.meeting_url || null, href: '#/parceiros' });
  if (okFor(ctx, 'live'))
    for (const e of D.all(`SELECT e.id, e.title, e.host, e.starts_at, e.duration_min, e.status FROM lv_registrations r JOIN lv_events e ON e.id=r.event_id
        WHERE r.company_id=? AND r.user_id=? AND e.status IN ('scheduled','live') AND e.starts_at BETWEEN ? AND ? ORDER BY e.starts_at`, cid, ctx.user.id, a, b))
      out.push({ kind: 'live', label: 'BOUT Live', title: e.title, starts_at: e.starts_at, ends_at: addMin(e.starts_at, e.duration_min), where: e.status === 'live' ? 'Ao vivo agora' : e.host ? 'Com ' + e.host : 'Online', url: null, href: '#/live?id=' + e.id });
  return out.sort((x, y) => x.starts_at.localeCompare(y.starts_at));
}

/* ---------- Meus serviços e solicitações ---------- */
const MST = { requested: ['Solicitada', 'warning'], scheduled: ['Agendada', 'accent'], done: ['Realizada', 'success'], no_show: ['Ausência', 'neutral'], canceled: ['Cancelada', 'neutral'] };
const LST = { requested: ['Aguardando encaminhamento', 'warning'], assigned: ['Com profissional', 'accent'], proposal: ['Proposta recebida', 'warning'], hired: ['Contratado', 'success'], in_progress: ['Em andamento', 'accent'], waiting_client: ['Aguardando a empresa', 'warning'], closed: ['Encerrada', 'neutral'], canceled: ['Cancelada', 'neutral'] };
const HST = { requested: ['Aguardando encaminhamento', 'warning'], assigned: ['Com contador', 'accent'], proposal: ['Orçamento recebido', 'warning'], hired: ['Contratado', 'success'], canceled: ['Cancelado', 'neutral'] };
const TST = { open: ['Aberta', 'warning'], in_progress: ['Em andamento', 'accent'], done: ['Concluída', 'success'], canceled: ['Cancelada', 'neutral'] };
const PST = { sent: ['Aguardando sua decisão', 'warning'], accepted: ['Aceito', 'success'], declined: ['Recusado', 'neutral'], withdrawn: ['Retirado', 'neutral'] };
const it = (area, title, sub, st, date, href, amount_cents = null, period = null) => ({ area, title, sub: sub || null, status: st ? st[0] : null, tone: st ? st[1] : 'neutral', date: date || null, href, amount_cents, period });

function services(ctx) {
  const cid = ctx.company.id, S = { contracted: [], consulting: [], requests: [], quotes: [], documents: [], payments: [] };
  if (okFor(ctx, 'consulting')) {
    for (const m of D.all('SELECT m.*, u.name AS consultant FROM cns_meetings m LEFT JOIN users u ON u.id=m.consultant_user_id WHERE m.company_id=? ORDER BY COALESCE(m.starts_at, m.created_at) DESC LIMIT 40', cid))
      S.consulting.push(it('BOUT Consulting', m.topic || 'Consultoria', [m.mode === 'online' ? 'Online' : 'Presencial', m.consultant].filter(Boolean).join(' · '), MST[m.status], m.starts_at || m.created_at, '#/consultoria?aba=reunioes'));
    for (const d of D.all('SELECT title, kind, received_at, created_at FROM cns_deliverables WHERE company_id=? AND archived_at IS NULL ORDER BY created_at DESC LIMIT 30', cid))
      S.documents.push(it('BOUT Consulting', d.title, 'Entrega da consultoria', d.received_at ? ['Recebida', 'success'] : ['Nova', 'accent'], d.created_at, '#/consultoria?aba=entregas'));
  }
  if (okFor(ctx, 'legal')) {
    for (const r of D.all('SELECT r.id, r.number, r.title, r.status, r.updated_at, p.name pro FROM lgl_requests r LEFT JOIN lgl_professionals p ON p.id=r.professional_id WHERE r.company_id=? ORDER BY r.updated_at DESC LIMIT 40', cid)) {
      const row = it('BOUT Legal', `#${r.number} ${r.title}`, r.pro, LST[r.status], r.updated_at, '#/juridico?id=' + r.id);
      (['hired', 'in_progress', 'waiting_client'].includes(r.status) ? S.contracted : S.requests).push(row);
    }
    for (const p of D.all('SELECT p.fee_cents, p.status, p.created_at, p.decided_at, r.id rid, r.number, r.title, x.name pro FROM lgl_proposals p JOIN lgl_requests r ON r.id=p.request_id LEFT JOIN lgl_professionals x ON x.id=p.professional_id WHERE p.company_id=? ORDER BY p.created_at DESC LIMIT 40', cid)) {
      S.quotes.push(it('BOUT Legal', `Proposta · #${p.number} ${p.title}`, p.pro, PST[p.status], p.created_at, '#/juridico?id=' + p.rid, p.fee_cents));
      if (p.status === 'accepted') S.payments.push(it('BOUT Legal', `Honorário · #${p.number} ${p.title}`, p.pro, ['Combinado com o profissional', 'neutral'], p.decided_at || p.created_at, '#/juridico?id=' + p.rid, p.fee_cents));
    }
  }
  if (okFor(ctx, 'accounting')) {
    for (const l of D.all("SELECT professional_id, status, monthly_fee_cents, started_at, created_at FROM acc_links WHERE company_id=? AND status IN ('pending','active') ORDER BY created_at DESC", cid)) {
      S.contracted.push(it('BOUT Accounting', 'Contabilidade', proName('accounting', l.professional_id), l.status === 'active' ? ['Ativo', 'success'] : ['Aguardando o contador aceitar', 'warning'], l.started_at || l.created_at, '#/contabil', l.monthly_fee_cents, l.monthly_fee_cents != null ? 'mês' : null));
      if (l.status === 'active' && l.monthly_fee_cents != null) S.payments.push(it('BOUT Accounting', 'Honorário mensal', proName('accounting', l.professional_id), ['Combinado com o contador', 'neutral'], l.started_at, '#/contabil', l.monthly_fee_cents, 'mês'));
    }
    for (const h of D.all('SELECT status, regime, created_at FROM acc_hires WHERE company_id=? ORDER BY created_at DESC LIMIT 20', cid))
      S.requests.push(it('BOUT Accounting', 'Contratar contador pela rede BOUT', null, HST[h.status], h.created_at, '#/contabil'));
    for (const t of D.all('SELECT number, title, status, updated_at FROM acc_tickets WHERE company_id=? ORDER BY updated_at DESC LIMIT 40', cid))
      S.requests.push(it('BOUT Accounting', `#${t.number} ${t.title}`, 'Solicitação ao contador', TST[t.status], t.updated_at, '#/contabil'));
    for (const p of D.all('SELECT p.monthly_fee_cents, p.status, p.created_at, x.name pro FROM acc_proposals p LEFT JOIN acc_professionals x ON x.id=p.professional_id WHERE p.company_id=? ORDER BY p.created_at DESC LIMIT 20', cid))
      S.quotes.push(it('BOUT Accounting', 'Orçamento de contabilidade', p.pro, PST[p.status], p.created_at, '#/contabil', p.monthly_fee_cents, 'mês'));
  }
  for (const svc of ['legal', 'accounting']) if (okFor(ctx, svc)) {
    const area = svc === 'legal' ? 'BOUT Legal' : 'BOUT Accounting';
    for (const l of D.all('SELECT professional_id, created_at FROM ptn_links WHERE company_id=? AND service=? AND ended_at IS NULL', cid, svc))
      S.contracted.push(it(area, svc === 'legal' ? 'Advogado parceiro' : 'Contador parceiro', proName(svc, l.professional_id), ['Ativo', 'success'], l.created_at, '#/parceiros'));
    for (const m of D.all('SELECT title, starts_at, status FROM ptn_meetings WHERE company_id=? AND service=? ORDER BY starts_at DESC LIMIT 20', cid, svc))
      S.requests.push(it(area, m.title, 'Reunião com o profissional', m.status === 'scheduled' ? ['Agendada', 'accent'] : m.status === 'done' ? ['Realizada', 'success'] : ['Cancelada', 'neutral'], m.starts_at, '#/parceiros'));
    for (const r of D.all('SELECT title, period, created_at FROM ptn_reports WHERE company_id=? AND service=? AND archived_at IS NULL ORDER BY created_at DESC LIMIT 20', cid, svc))
      S.documents.push(it(area, r.title, r.period ? 'Relatório · ' + r.period : 'Relatório', null, r.created_at, '#/parceiros'));
  }
  for (const k of Object.keys(S)) S[k].sort((x, y) => String(y.date || '').localeCompare(String(x.date || '')));
  return S;
}

/* ---------- Benefícios da minha assinatura ---------- */
function benefits(ctx) {
  const cid = ctx.company.id, plan = planOf(cid), rank = plan ? RANK[plan.id] || 0 : 0;
  const included = SERVICES.map(s => {
    const st = stateOf(ctx, s), mp = minPlan(s.key);
    let detail = null;
    if (st !== 'plan') {
      if (s.key === 'consulting') { const q = require('./consulting').quota(cid); detail = q.n != null ? `${q.label} · ${q.used} usada(s) no período` : q.label; }
      if (s.key === 'academy') detail = `${D.get("SELECT count(*) n FROM aca_courses WHERE owner_company_id IS NULL AND status='published' AND archived_at IS NULL").n} curso(s) da BOUT no catálogo`;
      if (s.key === 'live') detail = `${D.all("SELECT min_plan FROM lv_events WHERE status IN ('scheduled','live') AND starts_at >= ?", nowLocal().slice(0, 10) + 'T00:00').filter(e => rank >= RANK[e.min_plan]).length} live(s) agendada(s) liberada(s) para o seu plano`;
      if (s.key === 'legal' || s.key === 'accounting') detail = 'Acesso à rede de profissionais habilitados. Os honorários são combinados direto com o profissional.';
    }
    return { key: s.key, name: s.name, icon: s.icon, state: st, min_plan: mp && mp.name, detail, path: s.path };
  });
  const next = plan ? PLANS.find(p => (RANK[p.id] || 0) === rank + 1) : null;
  return { plan, benefits: plan ? D.all('SELECT benefit FROM plan_benefits WHERE plan_id=? ORDER BY sort', plan.id).map(b => b.benefit) : [], included,
    usage: require('./limits').usage(cid), next_plan: next ? next.name : null, can_billing: can(ctx, 'billing.manage') };
}

function register(on) {
  on('GET', '/universe', ctx => {
    if (!ctx.company) fail(400, 'Escolha uma empresa');
    const plan = planOf(ctx.company.id);
    return { plan, can_modules: can(ctx, 'modules.manage'), can_billing: can(ctx, 'billing.manage'),
      live_now: okFor(ctx, 'live') && require('./live').liveNow(ctx.company.id),
      services: SERVICES.map(s => { const state = stateOf(ctx, s), mp = minPlan(s.key); return { ...s, state, min_plan: mp && mp.name, info: state === 'ok' ? info(ctx, s.key) : null }; }) };
  });
  on('GET', '/universe/services', ctx => { if (!ctx.company) fail(400, 'Escolha uma empresa'); return services(ctx); });
  on('GET', '/universe/benefits', ctx => { if (!ctx.company) fail(400, 'Escolha uma empresa'); return benefits(ctx); });
}

module.exports = { register, agendaItems, SERVICES };
