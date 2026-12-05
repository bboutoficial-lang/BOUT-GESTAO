'use strict';
// Rotinas automáticas do BOUT Business. O agendador verifica a cada 10 minutos o que está vencido, com base
// no histórico gravado em job_runs (reiniciar o servidor não duplica execuções).
// Pensado para UMA instância do servidor (o plano atual do Render). Desligue com JOBS_ENABLED=0.
const D = require('./db');
const gw = require('./asaas');
const billing = require('./billing');
const { backup } = require('./backup');
const { fail } = require('./http');
const mail = require('./mail');

let DATA_DIR = null;
const hours = h => h * 36e5;
const today = () => new Date().toISOString().slice(0, 10);

const JOBS = {
  // BOUT Automations: executa as regras ativas de todas as empresas (cada assunto uma vez só)
  // BOUT Commerce: pedidos das contas do Mercado Livre conectadas (só com a integração configurada)
  'commerce-ml-sync': { every: hours(1), async run() { return require('./commerce').syncAll(); } },
  // BOUT Fiscal: confere na Focus NFe as notas ainda em processamento (cobre respostas que não chegaram)
  'fiscal-sync': { every: 10 * 6e4, async run() { return require('./fiscal').syncPending(); } },
  'automations': { every: hours(1), async run() { return require('./automations').runAll(); } },
  // Funcionário IA: follow-ups, lembretes de horário e de pagamento e resumo do dia ao dono (cada um uma vez só)
  'ai-agent': { every: 10 * 6e4, async run() { return require('./agent').runAll(); } },
  // Funcionário IA 24 h (também roda a cada minuto fora desta lista): mensagens sem resposta e volta automática
  'ai-agent-catchup': { every: 10 * 6e4, async run() { const r = require('./agent').catchUp(); return `${r.kicked} retomada(s) e ${r.resumed} volta(s) automática(s)`; } },
  // Instagram: renova o acesso das contas conectadas antes de vencer (60 dias)
  'instagram-tokens': { every: hours(24), async run() { return require('./instagram').refreshAll(); } },
  // BOUT Marketing: publica no Instagram o que foi agendado para publicar sozinho (também conferido a cada minuto)
  'marketing-publish': { every: 10 * 6e4, async run() { return require('./marketing-media').publishDue(); } },
  // BOUT Live: avisos de 1 hora e de 30 minutos antes (também conferidos a cada minuto, fora do histórico)
  'live-reminders': { every: 10 * 6e4, async run() { return `${require('./live').remind()} aviso(s)`; } },
  // Processa eventos de pagamento pendentes e confere no gateway cobranças em aberto (cobre webhooks perdidos)
  'billing-reconcile': { every: hours(1), async run() {
    if (!gw.configured()) return 'pagamentos não configurados';
    let ev = 0, ch = 0;
    for (const e of D.all('SELECT id FROM billing_events WHERE processed_at IS NULL AND attempts < 6 ORDER BY received_at LIMIT 50')) { await billing.processEvent(e.id); ev++; }
    const cutoff = new Date(Date.now() - hours(6)).toISOString();
    for (const c of D.all("SELECT gateway_payment_id FROM charges WHERE gateway_payment_id IS NOT NULL AND status IN ('pending','overdue') AND (last_checked_at IS NULL OR last_checked_at < ?) LIMIT 40", cutoff)) {
      try { billing.applyPayment(await gw.getPayment(c.gateway_payment_id)); ch++; } catch (e) { console.error('[jobs] conciliação', c.gateway_payment_id, e.message); }
    }
    return `${ev} evento(s), ${ch} cobrança(s) conferida(s)`;
  } },
  // Busca as novas mensalidades geradas pelo gateway para assinaturas ativas
  'billing-subscriptions': { every: hours(24), async run() {
    if (!gw.configured()) return 'pagamentos não configurados';
    let n = 0;
    for (const s of D.all('SELECT gateway_subscription_id FROM subscriptions WHERE gateway_subscription_id IS NOT NULL AND canceled_at IS NULL')) {
      try { const r = await gw.subscriptionPayments(s.gateway_subscription_id); for (const p of r.data || []) { billing.applyPayment(p); n++; } } catch (e) { console.error('[jobs] mensalidades', e.message); }
    }
    return `${n} mensalidade(s) sincronizada(s)`;
  } },
  // Encerra assinaturas canceladas ao fim do período pago e lembra mensalidades em atraso
  'subscriptions-lifecycle': { every: hours(6), async run() {
    const ended = D.run("UPDATE subscriptions SET status='canceled', updated_at=? WHERE canceled_at IS NOT NULL AND status IN ('active','past_due') AND current_period_end IS NOT NULL AND current_period_end < ?", D.now(), today()).changes;
    for (const s of D.all("SELECT company_id FROM subscriptions WHERE status='past_due'"))
      billing.notifyBilling(s.company_id, { title: 'Mensalidade em atraso', body: 'O acesso aos módulos está pausado. Pague em Configurações › Plano e pagamentos e tudo volta na hora.', dedupe: `pastdue:${today()}` });
    return `${ended} assinatura(s) encerrada(s)`;
  } },
  // Aviso prévio: 10 dias antes do fim do período do plano (só informa a data; não sugere nada)
  'renewal-notice': { every: hours(6), async run() {
    const local = new Date(Date.now() - hours(3));
    const target = new Date(local.getTime() + hours(24 * 10)).toISOString().slice(0, 10);
    const br = target.split('-').reverse().join('/');
    let n = 0;
    for (const s of D.all(`SELECT s.id, s.company_id, s.current_period_end, s.canceled_at, s.payment_mode, s.cycle, p.name AS plan FROM subscriptions s JOIN plans p ON p.id=s.plan_id
      JOIN companies c ON c.id=s.company_id WHERE c.archived_at IS NULL AND s.status IN ('active','past_due') AND s.current_period_end = ?`, target)) {
      const title = s.canceled_at ? `Seu plano termina em 10 dias` : `Faltam 10 dias para a renovação do seu plano`;
      const body = s.canceled_at ? `O período do ${s.plan} vai até ${br}.`
        : `O período atual do ${s.plan} vai até ${br}.${s.payment_mode === 'card_auto' ? ` A ${s.cycle === 'yearly' ? 'anuidade' : 'mensalidade'} seguinte será cobrada automaticamente no cartão cadastrado.` : ' A próxima fatura será gerada nessa data.'}`;
      const users = D.all(`SELECT DISTINCT u.id, u.name, u.email FROM memberships m JOIN role_permissions rp ON rp.role_id=m.role_id JOIN users u ON u.id=m.user_id
        WHERE m.company_id=? AND m.status='active' AND rp.permission_key='billing.manage' AND u.disabled_at IS NULL`, s.company_id);
      for (const u of users) {
        const ins = D.run('INSERT OR IGNORE INTO notifications (id, company_id, user_id, kind, title, body, link, dedupe_key, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
          D.uuid(), s.company_id, u.id, 'billing', title, body, '#/configuracoes/plano', `renew10:${s.id}:${s.current_period_end}:${u.id}`, D.now()).changes;
        if (ins) { n++; if (mail.configured()) await mail.sendMail({ to: u.email, subject: `BOUT Business · ${title}`, text: `Olá, ${u.name}!\n\n${body}\n\nDetalhes em Configurações › Plano e pagamentos: ${(process.env.PUBLIC_URL || '').replace(/\/$/, '')}/entrar#/configuracoes/plano\n\nEquipe BOUT` }).catch(e => console.error('[jobs] aviso de renovação por e-mail', e.message)); }
      }
    }
    return `${n} aviso(s) de 10 dias`;
  } },
  // Avisa responsáveis sobre tarefas atrasadas (uma vez por tarefa por dia)
  'tasks-overdue': { every: hours(6), async run() {
    const t = today(); let n = 0;
    for (const k of D.all(`SELECT t.id, t.title, t.company_id, t.assignee_user_id FROM tasks t JOIN memberships m ON m.company_id=t.company_id AND m.user_id=t.assignee_user_id AND m.status='active'
      WHERE t.status IN ('open','in_progress') AND t.archived_at IS NULL AND t.due_date < ? LIMIT 2000`, t)) {
      n += D.run('INSERT OR IGNORE INTO notifications (id, company_id, user_id, kind, title, body, link, dedupe_key, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
        D.uuid(), k.company_id, k.assignee_user_id, 'task_overdue', 'Tarefa atrasada', k.title, '#/tarefas', `overdue:${k.id}:${t}`, D.now()).changes;
    }
    return `${n} aviso(s)`;
  } },
  // Cópia de segurança verificada
  backup: { every: hours(24), async run() { const r = backup(DATA_DIR); return `${r.file.split(/[\\/]/).pop()} · ${r.companies} empresa(s)`; } },
  // Limpeza de sessões e tokens vencidos e de históricos antigos
  cleanup: { every: hours(24), async run() {
    const n = D.run('DELETE FROM sessions WHERE expires_at < ?', D.now()).changes
      + D.run('DELETE FROM auth_tokens WHERE expires_at < ?', new Date(Date.now() - hours(24 * 7)).toISOString()).changes
      + D.run('DELETE FROM job_runs WHERE started_at < ?', new Date(Date.now() - hours(24 * 90)).toISOString()).changes
      + D.run('DELETE FROM notifications WHERE read_at IS NOT NULL AND read_at < ?', new Date(Date.now() - hours(24 * 180)).toISOString()).changes
      + D.run('DELETE FROM idempotency_keys WHERE created_at < ?', new Date(Date.now() - hours(24 * 7)).toISOString()).changes;   // chaves de repetição valem 7 dias
    return `${n} registro(s) removido(s)`;
  } },
};

let running = new Set();
async function runJob(name) {
  const job = JOBS[name]; if (!job) throw new Error('Rotina desconhecida');
  if (running.has(name)) return { skipped: true };
  running.add(name);
  const id = D.run('INSERT INTO job_runs (job, started_at) VALUES (?,?)', name, D.now()).lastInsertRowid;
  try {
    const detail = await job.run();
    D.run('UPDATE job_runs SET finished_at=?, ok=1, detail=? WHERE id=?', D.now(), String(detail || '').slice(0, 300), id);
    return { ok: true, detail };
  } catch (e) {
    D.run('UPDATE job_runs SET finished_at=?, ok=0, detail=? WHERE id=?', D.now(), String(e.message).slice(0, 300), id);
    console.error(`[jobs] ${name} falhou:`, e.message);
    return { ok: false, detail: e.message };
  } finally { running.delete(name); }
}

async function tick() {
  for (const [name, job] of Object.entries(JOBS)) {
    const last = D.get('SELECT started_at FROM job_runs WHERE job=? ORDER BY id DESC LIMIT 1', name);
    if (!last || Date.now() - Date.parse(last.started_at) >= job.every) await runJob(name);
  }
}

function start(dataDir) {
  DATA_DIR = dataDir;
  if (process.env.JOBS_ENABLED === '0') return console.log('[jobs] rotinas automáticas desligadas (JOBS_ENABLED=0)');
  setTimeout(() => tick().catch(e => console.error('[jobs]', e)), 30e3).unref();
  setInterval(() => tick().catch(e => console.error('[jobs]', e)), 10 * 6e4).unref();
  // Funcionário IA 24 h: a cada minuto retoma mensagens de cliente sem resposta e devolve à IA as conversas que a equipe
  // assumiu e deixou sem resposta pelo tempo escolhido (e logo depois de o servidor subir, após uma publicação)
  const agentTick = () => { try { require('./agent').catchUp(); } catch (e) { console.error('[jobs] funcionário IA', e.message); } };
  setTimeout(agentTick, Number(process.env.AGENT_CATCHUP_FIRST_MS || 20e3)).unref();
  setInterval(agentTick, Number(process.env.AGENT_CATCHUP_MS || 6e4)).unref();
  // Lembretes da live precisam de precisão de minuto ("falta 1 hora", "faltam 30 minutos")
  setInterval(() => { try { require('./live').remind(); } catch (e) { console.error('[jobs] lembretes da live', e.message); } }, 6e4).unref();
  // Publicações agendadas no Instagram saem no minuto marcado
  setInterval(() => require('./marketing-media').publishDue().catch(e => console.error('[jobs] publicação no Instagram', e.message)), Number(process.env.MKT_PUBLISH_MS || 6e4)).unref();
}
function init(dataDir) { DATA_DIR = dataDir; }

// Rotas do Painel BOUT para acompanhar e executar rotinas manualmente
function register(on) {
  on('GET', '/admin/jobs', ctx => {
    if (!ctx.user.is_platform_admin) fail(403, 'Área exclusiva da equipe BOUT');
    return Object.keys(JOBS).map(name => ({ name, every_hours: JOBS[name].every / 36e5, last: D.get('SELECT started_at, finished_at, ok, detail FROM job_runs WHERE job=? ORDER BY id DESC LIMIT 1', name) }));
  });
  on('POST', '/admin/jobs/:name/run', async (ctx, req, P) => {
    if (!ctx.user.is_platform_admin) fail(403, 'Área exclusiva da equipe BOUT');
    if (!JOBS[P.name]) fail(404, 'Rotina desconhecida');
    return runJob(P.name);
  });
}

module.exports = { start, init, runJob, register, JOBS };
