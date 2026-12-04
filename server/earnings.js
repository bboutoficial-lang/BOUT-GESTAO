'use strict';
// Agenda individual, ganhos por profissional e visão exclusiva da proprietária.
// - Funcionário: Hoje, Minha agenda e Meus ganhos. Só vê os próprios compromissos e o próprio extrato; nunca valores de colegas.
// - Proprietária (função "Proprietário" na empresa): Agenda da equipe e Financeiro da equipe. O cargo (gerente, recepção,
//   contador) ou ser da equipe BOUT não dá essa visão. Ser proprietária da empresa A não vale na empresa B.
// - O cliente pagar (recebimento) e o profissional receber comissão (fechamento) são eventos separados.
// - Comissão: regra por profissional e/ou serviço, com vigência e versão. A versão aplicada fica gravada no lançamento.
//   Gatilho "concluído" apura ao concluir; gatilho "recebido" apura proporcional a cada baixa (inclusive parcial).
//   Arredondamento: apura sempre o acumulado e lança a diferença, então a soma das parcelas fecha o total certo.
// - Repetir o mesmo evento (agenda, baixa, fechamento) não duplica: cada lançamento tem uma chave de evento única.
// - Nada é apagado: lançamento não pago é anulado ('void'); o que já foi fechado ou pago vira ajuste com motivo.
const D = require('./db');
const { fail, readJson, ipOf, V, sendFile } = require('./http');
const { can } = require('./access');
const audit = require('./audit');

const TZ = -3 * 36e5;
const nowLocal = () => new Date(Date.now() + TZ).toISOString().slice(0, 16);
const todayLocal = () => nowLocal().slice(0, 10);
const isDate = v => /^\d{4}-\d{2}-\d{2}$/.test(v || '') && !isNaN(Date.parse(v + 'T00:00:00Z'));
const addDays = (date, n) => new Date(Date.parse(date + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const br = d => (d ? d.slice(0, 10).split('-').reverse().join('/') : '');
const brl = c => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const qs = req => new URL(req.url, 'http://x').searchParams;
const LOG = (ctx, req, action, entity, id, changes) => audit.log({ companyId: ctx.company.id, userId: ctx.user.id, action, entity, entityId: id, changes, ip: ipOf(req) });
const notify = (companyId, userId, n) => D.run('INSERT OR IGNORE INTO notifications (id, company_id, user_id, kind, title, body, link, dedupe_key, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
  D.uuid(), companyId, userId, n.kind, n.title, n.body || null, n.link || null, n.dedupe || null, D.now());
const cents = (v, name, { min = 0, max = 1e11 } = {}) => { const n = Number(v); if (!Number.isInteger(n) || n < min || n > max) fail(400, `${name} inválido`); return n; };

/* ---------- quem vê o quê ---------- */
const isOwner = ctx => !!(ctx.company && ctx.membership && ctx.membership.role_key === 'owner');
function needOwner(ctx) {
  if (!ctx.company) fail(403, 'Selecione uma empresa');
  if (!isOwner(ctx)) fail(403, 'Só a conta proprietária da empresa vê a agenda e os ganhos da equipe');
}
function needMember(ctx) { if (!ctx.company) fail(403, 'Selecione uma empresa'); }
// Profissionais (da agenda) ligados à conta de quem está usando, nesta empresa
const myResources = ctx => D.all("SELECT id, name, unit_id, archived_at FROM sch_resources WHERE company_id=? AND kind='professional' AND user_id=? ORDER BY archived_at IS NOT NULL, name", ctx.company.id, ctx.user.id);
const owners = cid => D.all("SELECT m.user_id FROM memberships m JOIN roles r ON r.id=m.role_id WHERE m.company_id=? AND r.key='owner' AND m.status='active'", cid).map(r => r.user_id);
const userOf = rid => (D.get('SELECT user_id FROM sch_resources WHERE id=?', rid) || {}).user_id;
const inList = ids => ids.map(() => '?').join(',') || "''";

// Nível do plano: 1 = Start/Essential (regra simples, fechamento por profissional), 2 = Growth (regras por serviço,
// divisão de atendimento, fechamento em lote), 3 = Enterprise (comparação de ocupação)
function tier(cid) {
  const s = D.get('SELECT plan_id FROM subscriptions WHERE company_id=?', cid);
  return !s ? 1 : s.plan_id === 'enterprise' ? 3 : s.plan_id === 'growth' ? 2 : 1;
}
const needTier = (cid, n, what) => { if (tier(cid) < n) fail(402, `${what} faz parte do plano ${n === 2 ? 'BOUT GROWTH' : 'BOUT ENTERPRISE'} ou superior.`); };

function settingsOf(cid) {
  return D.get('SELECT staff_book, staff_block FROM com_settings WHERE company_id=?', cid) || { staff_book: 1, staff_block: 1 };
}
// Agenda: funcionário (sem visão de todos) só cria e remarca os próprios se a proprietária liberou
function canStaffBook(ctx) { return isOwner(ctx) || can(ctx, 'schedule.view_all') || !!settingsOf(ctx.company.id).staff_book; }

/* ---------- regras ---------- */
function ruleFor(cid, resourceId, serviceId, date) {
  const rows = D.all(`SELECT * FROM com_rules WHERE company_id=? AND archived_at IS NULL AND valid_from<=? AND (valid_to IS NULL OR valid_to>=?)
    AND (resource_id IS NULL OR resource_id=?) AND (service_id IS NULL OR service_id=?)`, cid, date, date, resourceId, serviceId || '');
  // mais específica primeiro: profissional + serviço, serviço, profissional, todos
  const score = r => (r.resource_id && r.service_id ? 4 : r.service_id ? 3 : r.resource_id ? 2 : 1);
  rows.sort((a, b) => score(b) - score(a) || b.valid_from.localeCompare(a.valid_from) || b.version - a.version);
  return rows[0] || null;
}
const snapOf = r => ({ id: r.id, version: r.version, kind: r.kind, rate_bp: r.rate_bp, fixed_cents: r.fixed_cents, base: r.base, trigger_on: r.trigger_on });
function describe(r) {
  const val = r.kind === 'percent' ? `${(r.rate_bp / 100).toLocaleString('pt-BR')}%` : `${brl(r.fixed_cents)} por serviço`;
  const base = r.kind === 'percent' ? (r.base === 'net' ? ' sobre o valor do serviço menos descontos' : ' sobre o valor cheio do serviço') : '';
  const when = r.trigger_on === 'received' ? ', apurada a cada valor recebido do cliente (proporcional)' : ', apurada quando o serviço é concluído';
  return `${val}${base}${when}.`;
}

/* ---------- apuração ---------- */
// Base de cada participante: frações explícitas; no rateio integral a última parcela leva a sobra do arredondamento
function partBase(item, parts, idx, baseType) {
  const total = baseType === 'gross' ? item.gross_cents : item.gross_cents - item.discount_cents;
  const sum = parts.reduce((a, p) => a + p.share_bp, 0);
  if (item.full_split && sum === 10000 && idx === parts.length - 1) return total - parts.slice(0, -1).reduce((a, p) => a + Math.floor(total * p.share_bp / 10000), 0);
  return item.full_split && sum === 10000 ? Math.floor(total * parts[idx].share_bp / 10000) : Math.round(total * parts[idx].share_bp / 10000);
}
const live = (cid, partId) => D.get("SELECT COALESCE(sum(amount_cents),0) v FROM com_entries WHERE company_id=? AND part_id=? AND status<>'void'", cid, partId).v;
function addEntry(cid, o) {
  if (!o.amount_cents) return null;
  const id = D.uuid(), t = D.now();
  const r = D.run(`INSERT OR IGNORE INTO com_entries (id, company_id, resource_id, ticket_id, item_id, part_id, receipt_id, rule_id, rule_json, kind, ref_date, base_cents, amount_cents, status, reason, event_key, created_by, created_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, id, cid, o.resource_id, o.ticket_id || null, o.item_id || null, o.part_id || null, o.receipt_id || null,
    o.rule ? o.rule.id : null, o.rule ? JSON.stringify(o.rule) : null, o.kind || 'commission', o.ref_date, o.base_cents || 0, o.amount_cents, 'accrued', o.reason || null, o.event_key, o.created_by || null, t, t);
  return r.changes ? id : null;
}
// Anula o que ainda não foi fechado; o que já foi fechado ou pago é corrigido por ajuste (nunca editado)
function voidOpen(cid, where, args, reason) {
  D.run(`UPDATE com_entries SET status='void', reason=COALESCE(reason || ' · ', '') || ?, updated_at=? WHERE company_id=? AND status IN ('accrued','approved') AND closing_id IS NULL AND ${where}`, reason, D.now(), cid, ...args);
}
function partsOfTicket(cid, ticketId) {
  const items = D.all('SELECT * FROM com_items WHERE company_id=? AND ticket_id=? ORDER BY sort', cid, ticketId);
  return items.map(item => ({ item, parts: D.all('SELECT * FROM com_parts WHERE company_id=? AND item_id=? ORDER BY sort', cid, item.id) }));
}
// Regra de uma parcela: a já aplicada (versão gravada) ou a vigente na data do atendimento
function snapFor(cid, ticket, item, part) {
  const e = D.get("SELECT rule_json FROM com_entries WHERE company_id=? AND part_id=? AND kind='commission' AND rule_json IS NOT NULL ORDER BY created_at LIMIT 1", cid, part.id);
  if (e) return JSON.parse(e.rule_json);
  const r = ruleFor(cid, part.resource_id, item.service_id, ticket.date);
  return r ? snapOf(r) : null;
}
const fullOf = (snap, base, part) => (snap.kind === 'percent' ? Math.round(base * snap.rate_bp / 10000) : Math.round(snap.fixed_cents * part.share_bp / 10000));
const validReceipts = (cid, ticketId) => D.all('SELECT * FROM com_receipts WHERE company_id=? AND ticket_id=? AND reversed_at IS NULL ORDER BY received_on, created_at', cid, ticketId);

function accrueTicket(cid, ticketId, userId) {
  const t = D.get('SELECT * FROM com_tickets WHERE id=? AND company_id=?', ticketId, cid);
  if (!t || t.status === 'canceled') return;
  const receipts = validReceipts(cid, t.id);
  for (const { item, parts } of partsOfTicket(cid, t.id)) parts.forEach((part, i) => {
    const snap = snapFor(cid, t, item, part); if (!snap) return;
    const base = partBase(item, parts, i, snap.base), full = fullOf(snap, base, part);
    const common = { resource_id: part.resource_id, ticket_id: t.id, item_id: item.id, part_id: part.id, rule: snap, created_by: userId };
    if (snap.trigger_on === 'done') {
      if (t.status === 'done') addEntry(cid, { ...common, ref_date: t.date, base_cents: base, amount_cents: full - live(cid, part.id), event_key: 'done:' + part.id });
      return;
    }
    // recebido: proporcional ao acumulado recebido do atendimento
    let cum = 0;
    for (const r of receipts) {
      cum += r.amount_cents;
      if (D.get('SELECT 1 FROM com_entries WHERE company_id=? AND event_key=?', cid, `rcv:${r.id}:${part.id}`)) continue;
      const share = t.total_cents ? Math.min(cum, t.total_cents) / t.total_cents : 0;
      addEntry(cid, { ...common, receipt_id: r.id, ref_date: r.received_on, base_cents: Math.round(base * r.amount_cents / (t.total_cents || 1)),
        amount_cents: Math.round(full * share) - live(cid, part.id), event_key: `rcv:${r.id}:${part.id}` });
    }
  });
}
// Leva o total vivo de cada parcela ao valor certo depois de cancelamento ou estorno (ajuste identificado)
function settle(cid, t, keyPrefix, reason, userId) {
  const receipts = validReceipts(cid, t.id);
  const received = Math.min(receipts.reduce((a, r) => a + r.amount_cents, 0), t.total_cents);
  for (const { item, parts } of partsOfTicket(cid, t.id)) parts.forEach((part, i) => {
    const prior = D.get("SELECT rule_json FROM com_entries WHERE company_id=? AND part_id=? AND kind='commission' AND rule_json IS NOT NULL ORDER BY created_at LIMIT 1", cid, part.id);
    if (!prior) return;
    const snap = JSON.parse(prior.rule_json), base = partBase(item, parts, i, snap.base), full = fullOf(snap, base, part);
    const target = t.status === 'canceled' ? 0 : snap.trigger_on === 'done' ? (t.status === 'done' ? full : 0) : Math.round(full * (t.total_cents ? received / t.total_cents : 0));
    addEntry(cid, { resource_id: part.resource_id, ticket_id: t.id, item_id: item.id, part_id: part.id, kind: 'adjustment', ref_date: todayLocal(),
      amount_cents: target - live(cid, part.id), reason, event_key: `${keyPrefix}:${part.id}`, created_by: userId });
  });
}
function cancelTicket(cid, t, reason, userId) {
  if (t.status === 'canceled') return false;
  D.run("UPDATE com_tickets SET status='canceled', canceled_at=?, cancel_reason=?, updated_at=? WHERE id=?", D.now(), reason, D.now(), t.id);
  voidOpen(cid, 'ticket_id=?', [t.id], 'Atendimento cancelado');
  settle(cid, { ...t, status: 'canceled' }, 'cancel:' + t.id, `Atendimento cancelado depois de apurado: ${reason}`, userId);
  return true;
}
function reverseReceipt(cid, r, reason, userId) {
  D.run('UPDATE com_receipts SET reversed_at=?, reverse_reason=? WHERE id=?', D.now(), reason, r.id);
  voidOpen(cid, 'receipt_id=?', [r.id], 'Recebimento estornado');
  const t = D.get('SELECT * FROM com_tickets WHERE id=?', r.ticket_id);
  settle(cid, t, 'rev:' + r.id, `Estorno do recebimento de ${brl(r.amount_cents)} em ${br(r.received_on)}: ${reason}`, userId);
}

/* ---------- integração com a agenda e o financeiro ---------- */
// Agendamento concluído vira atendimento (uma vez só); cancelado, falta ou reaberto cancela o atendimento
function fromAppointment(cid, apptId, userId) {
  const a = D.get('SELECT * FROM sch_appointments WHERE id=? AND company_id=?', apptId, cid); if (!a) return;
  const t = D.get("SELECT * FROM com_tickets WHERE company_id=? AND appointment_id=? AND status<>'canceled'", cid, a.id);
  if (a.status === 'done') {
    if (t) return accrueTicket(cid, t.id, userId);
    const n = D.get('SELECT count(*) n FROM com_tickets WHERE company_id=? AND appointment_id=?', cid, a.id).n;
    const id = D.uuid(), it = D.uuid(), now = D.now(), price = a.price_cents || 0;
    D.tx(() => {
      const r = D.run(`INSERT OR IGNORE INTO com_tickets (id, company_id, unit_id, customer_id, appointment_id, date, status, total_cents, ref, done_at, created_by, created_at, updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, id, cid, a.unit_id, a.customer_id, a.id, a.starts_at.slice(0, 10), 'done', price, n ? `appt:${a.id}#${n + 1}` : 'appt:' + a.id, now, userId, now, now);
      if (!r.changes) return;
      D.run('INSERT INTO com_items (id, company_id, ticket_id, service_id, description, gross_cents, discount_cents, full_split, sort) VALUES (?,?,?,?,?,?,?,?,?)', it, cid, id, a.service_id, a.title.slice(0, 160), price, 0, 1, 0);
      D.run('INSERT INTO com_parts (id, company_id, item_id, resource_id, share_bp, sort) VALUES (?,?,?,?,?,?)', D.uuid(), cid, it, a.resource_id, 10000, 0);
    });
    return accrueTicket(cid, id, userId);
  }
  if (t && ['canceled', 'no_show', 'scheduled', 'confirmed'].includes(a.status))
    cancelTicket(cid, t, a.status === 'no_show' ? 'cliente faltou' : a.status === 'canceled' ? 'agendamento cancelado' : 'agendamento reaberto', userId);
}
// Cobrança da agenda paga no BOUT Finance vira recebimento; título do fechamento pago no Finance confirma o pagamento
function syncFinance(cid) {
  const rows = D.all(`SELECT t.id ticket_id, e.id fin_id, e.amount_cents, e.paid_date, e.canceled_at FROM com_tickets t JOIN sch_appointments a ON a.id=t.appointment_id
    JOIN fin_entries e ON e.id=a.fin_entry_id WHERE t.company_id=? AND t.status<>'canceled'`, cid);
  for (const x of rows) {
    const got = D.get("SELECT * FROM com_receipts WHERE company_id=? AND ticket_id=? AND source='finance' AND reversed_at IS NULL", cid, x.ticket_id);
    const paid = !!x.paid_date && !x.canceled_at;
    if (paid && !got) {
      const n = D.get("SELECT count(*) n FROM com_receipts WHERE company_id=? AND ticket_id=? AND source='finance'", cid, x.ticket_id).n;
      D.run('INSERT OR IGNORE INTO com_receipts (id, company_id, ticket_id, amount_cents, received_on, ref, source, created_at) VALUES (?,?,?,?,?,?,?,?)',
        D.uuid(), cid, x.ticket_id, x.amount_cents, x.paid_date, n ? `fin:${x.fin_id}#${n + 1}` : 'fin:' + x.fin_id, 'finance', D.now());
      accrueTicket(cid, x.ticket_id, null);
    } else if (!paid && got) reverseReceipt(cid, got, 'baixa desfeita no financeiro', null);
  }
  for (const c of D.all("SELECT c.*, e.paid_date FROM com_closings c JOIN fin_entries e ON e.id=c.fin_entry_id WHERE c.company_id=? AND c.status='closed' AND e.paid_date IS NOT NULL", cid))
    markPaid(cid, c, c.paid_date, 'BOUT Financeiro', null);
}
function markPaid(cid, c, paidOn, ref, userId) {
  D.tx(() => {
    const r = D.run("UPDATE com_closings SET status='paid', paid_on=?, paid_ref=?, paid_by=?, updated_at=? WHERE id=? AND status='closed'", paidOn, ref, userId, D.now(), c.id);
    if (!r.changes) return;
    D.run("UPDATE com_entries SET status='paid', updated_at=? WHERE company_id=? AND closing_id=? AND status='approved'", D.now(), cid, c.id);
    const u = userOf(c.resource_id);
    if (u) notify(cid, u, { kind: 'com_paid', title: 'Comissão paga', body: `${brl(c.total_cents)} · pago em ${br(paidOn)}`, link: '#/meu-trabalho?aba=ganhos', dedupe: 'com_paid:' + c.id });
  });
}

/* ---------- previsão ---------- */
function forecast(cid, rids) {
  if (!rids.length) return [];
  const out = [];
  for (const a of D.all(`SELECT id, title, starts_at, price_cents, service_id, resource_id FROM sch_appointments WHERE company_id=? AND resource_id IN (${inList(rids)})
    AND status IN ('scheduled','confirmed') AND starts_at >= ? AND price_cents > 0 ORDER BY starts_at LIMIT 200`, cid, ...rids, nowLocal().slice(0, 10) + 'T00:00')) {
    const r = ruleFor(cid, a.resource_id, a.service_id, a.starts_at.slice(0, 10)); if (!r) continue;
    const amount = r.kind === 'percent' ? Math.round(a.price_cents * r.rate_bp / 10000) : r.fixed_cents;
    out.push({ resource_id: a.resource_id, date: a.starts_at.slice(0, 10), time: a.starts_at.slice(11), description: a.title, base_cents: a.price_cents, rule: snapOf(r), amount_cents: amount, origin: 'agenda' });
  }
  // atendimentos por recebimento ainda não recebidos por completo
  for (const p of D.all(`SELECT p.*, i.ticket_id, i.description FROM com_parts p JOIN com_items i ON i.id=p.item_id JOIN com_tickets t ON t.id=i.ticket_id
    WHERE p.company_id=? AND p.resource_id IN (${inList(rids)}) AND t.status<>'canceled' ORDER BY t.date DESC LIMIT 300`, cid, ...rids)) {
    const t = D.get('SELECT * FROM com_tickets WHERE id=?', p.ticket_id), all = partsOfTicket(cid, t.id).find(x => x.item.id === p.item_id);
    const snap = snapFor(cid, t, all.item, p); if (!snap || snap.trigger_on !== 'received') continue;
    const left = fullOf(snap, partBase(all.item, all.parts, all.parts.findIndex(x => x.id === p.id), snap.base), p) - live(cid, p.id);
    if (left > 0) out.push({ resource_id: p.resource_id, date: t.date, description: `${p.description} (falta receber do cliente)`, base_cents: null, rule: snap, amount_cents: left, origin: 'recebimento' });
  }
  return out;
}

/* ---------- extrato ---------- */
const ENTRY_SELECT = `SELECT e.id, e.resource_id, r.name AS professional, e.kind, e.ref_date, e.base_cents, e.amount_cents, e.status, e.reason, e.rule_json, e.closing_id,
  e.ticket_id, i.description AS service, p.share_bp, p.role, cl.status AS closing_status, cl.paid_on, t.date AS service_date
  FROM com_entries e JOIN sch_resources r ON r.id=e.resource_id LEFT JOIN com_items i ON i.id=e.item_id LEFT JOIN com_parts p ON p.id=e.part_id
  LEFT JOIN com_closings cl ON cl.id=e.closing_id LEFT JOIN com_tickets t ON t.id=e.ticket_id`;
const STATUS_OUT = e => (e.status === 'paid' ? 'paid' : e.status === 'approved' ? 'approved' : e.status === 'accrued' ? 'accrued' : 'void');
const entryOut = e => { const rule = e.rule_json ? JSON.parse(e.rule_json) : null; return { ...e, rule_json: undefined, rule, rate: rule ? (rule.kind === 'percent' ? `${(rule.rate_bp / 100).toLocaleString('pt-BR')}%` : brl(rule.fixed_cents)) : null, state: STATUS_OUT(e) }; };
function period(req) {
  const q = qs(req), to = q.get('to') || todayLocal(), from = q.get('from') || to.slice(0, 8) + '01';
  if (!isDate(from) || !isDate(to) || to < from) fail(400, 'Período inválido');
  if (Date.parse(to) - Date.parse(from) > 400 * 864e5) fail(400, 'Escolha no máximo 13 meses');
  return { from, to };
}
function summary(rows, fc) {
  const s = { forecast_cents: fc.reduce((a, x) => a + x.amount_cents, 0), accrued_cents: 0, approved_cents: 0, paid_cents: 0 };
  for (const e of rows) if (e.status === 'accrued') s.accrued_cents += e.amount_cents; else if (e.status === 'approved') s.approved_cents += e.amount_cents; else if (e.status === 'paid') s.paid_cents += e.amount_cents;
  return s;
}
const csvCell = v => { const s = String(v ?? ''); return /[;"\n\r]/.test(s) || /^[=+\-@]/.test(s) ? `"${s.replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"` : s; };
const STATE_PT = { accrued: 'Apurada · aguardando aprovação', approved: 'Aprovada · a pagar', paid: 'Paga', void: 'Anulada' };
function csv(res, name, rows, withPro) {
  const head = [...(withPro ? ['Profissional'] : []), 'Data', 'Serviço', 'Base (R$)', 'Taxa', 'Valor (R$)', 'Situação', 'Motivo do ajuste'];
  const lines = [head.join(';'), ...rows.map(e => [...(withPro ? [e.professional] : []), br(e.ref_date), e.service || (e.kind === 'adjustment' ? 'Ajuste' : ''), (e.base_cents / 100).toFixed(2).replace('.', ','),
    e.rate || '', (e.amount_cents / 100).toFixed(2).replace('.', ','), STATE_PT[e.state], e.kind === 'adjustment' ? e.reason || '' : ''].map(csvCell).join(';'))];
  sendFile(res, Buffer.from('﻿' + lines.join('\r\n') + '\r\n', 'utf8'), 'text/csv; charset=utf-8', name);
}

/* ---------- leitura dos atendimentos (proprietária) ---------- */
function ticketOut(cid, t) {
  const items = partsOfTicket(cid, t.id).map(({ item, parts }) => ({ ...item, parts: parts.map(p => ({ ...p, professional: (D.get('SELECT name FROM sch_resources WHERE id=?', p.resource_id) || {}).name })) }));
  const receipts = D.all('SELECT id, amount_cents, received_on, ref, source, reversed_at, reverse_reason FROM com_receipts WHERE company_id=? AND ticket_id=? ORDER BY received_on, created_at', cid, t.id);
  return { ...t, customer: t.customer_id ? (D.get('SELECT name FROM customers WHERE id=?', t.customer_id) || {}).name : null, items, receipts,
    received_cents: receipts.filter(r => !r.reversed_at).reduce((a, r) => a + r.amount_cents, 0) };
}
function readItems(ctx, list) {
  const cid = ctx.company.id;
  if (!Array.isArray(list) || !list.length) fail(400, 'Inclua pelo menos um serviço');
  if (list.length > 30) fail(400, 'No máximo 30 serviços por atendimento');
  return list.map((x, i) => {
    const service_id = x.service_id ? (D.get('SELECT id FROM sch_services WHERE id=? AND company_id=?', x.service_id, cid) || fail(400, 'Serviço inválido')).id : null;
    const description = V.str(x.description, { name: 'Serviço', max: 160 }) || (service_id ? D.get('SELECT name FROM sch_services WHERE id=?', service_id).name : fail(400, 'Descreva o serviço'));
    const gross = cents(x.gross_cents, 'Valor do serviço'), discount = cents(x.discount_cents || 0, 'Desconto');
    if (discount > gross) fail(400, 'O desconto não pode passar do valor do serviço');
    const full_split = x.full_split === false || x.full_split === 0 ? 0 : 1;
    const parts = Array.isArray(x.parts) ? x.parts : [];
    if (!parts.length) fail(400, `Escolha quem fez "${description}"`);
    if (parts.length > 1) needTier(cid, 2, 'Dividir um serviço entre profissionais');
    if (parts.length > 10) fail(400, 'No máximo 10 participantes por serviço');
    const seen = new Set();
    const out = parts.map((p, j) => {
      const r = D.get("SELECT id FROM sch_resources WHERE id=? AND company_id=? AND kind='professional'", p.resource_id || '', cid) || fail(400, 'Profissional inválido');
      if (seen.has(r.id)) fail(400, 'O mesmo profissional aparece duas vezes no serviço'); seen.add(r.id);
      const share = parts.length === 1 && p.share_bp == null ? 10000 : cents(p.share_bp, 'Fração do participante', { min: 1, max: 10000 });
      return { resource_id: r.id, share_bp: share, role: V.str(p.role, { name: 'Papel', max: 60 }), sort: j };
    });
    const sum = out.reduce((a, p) => a + p.share_bp, 0);
    if (full_split && sum !== 10000) fail(400, `As frações de "${description}" precisam somar 100% (somam ${(sum / 100).toLocaleString('pt-BR')}%)`);
    if (!full_split && sum > 10000) fail(400, `As frações de "${description}" passam de 100%`);
    return { service_id, description, gross_cents: gross, discount_cents: discount, full_split, sort: i, parts: out };
  });
}

function register(on) {
  /* ===== funcionário: Hoje, Minha agenda, Meus ganhos ===== */
  on('GET', '/me/work', ctx => {
    needMember(ctx);
    const mine = myResources(ctx), st = settingsOf(ctx.company.id);
    return { owner: isOwner(ctx), professional: mine.length > 0, resources: mine, schedule: ctx.modules.active.has('schedule'),
      can: { book: canStaffBook(ctx) && can(ctx, 'schedule.manage'), block: isOwner(ctx) || !!st.staff_block }, today: todayLocal(), now: nowLocal() };
  });
  on('GET', '/me/agenda', (ctx, req) => {
    needMember(ctx);
    const cid = ctx.company.id, rids = myResources(ctx).map(r => r.id), q = qs(req);
    const from = q.get('from') || todayLocal(), to = q.get('to') || from;
    if (!isDate(from) || !isDate(to) || to < from || Date.parse(to) - Date.parse(from) > 31 * 864e5) fail(400, 'Período inválido (até 31 dias)');
    if (!rids.length || !ctx.modules.active.has('schedule')) return { from, to, appointments: [], blocks: [], hours: [], next: null };
    const s = from + 'T00:00', e = addDays(to, 1) + 'T00:00';
    // só os compromissos do próprio profissional; sala e equipamento aparecem só pelo nome, sem dados de quem mais usa
    const appointments = D.all(`SELECT a.id, a.title, a.starts_at, a.ends_at, a.status, a.resource_id, a.price_cents, s.name AS service, u.name AS unit, rm.name AS room, eq.name AS equipment, c.name AS customer, c.phone AS customer_phone
      FROM sch_appointments a LEFT JOIN sch_services s ON s.id=a.service_id LEFT JOIN units u ON u.id=a.unit_id LEFT JOIN sch_resources rm ON rm.id=a.room_id
      LEFT JOIN sch_resources eq ON eq.id=a.equipment_id LEFT JOIN customers c ON c.id=a.customer_id
      WHERE a.company_id=? AND a.resource_id IN (${inList(rids)}) AND a.starts_at < ? AND a.ends_at > ? ORDER BY a.starts_at`, cid, ...rids, e, s);
    const blocks = D.all(`SELECT id, kind, starts_at, ends_at, reason, resource_id FROM sch_blocks WHERE company_id=? AND archived_at IS NULL AND (resource_id IS NULL OR resource_id IN (${inList(rids)}))
      AND starts_at < ? AND ends_at > ? ORDER BY starts_at`, cid, ...rids, e, s);
    const hours = D.all(`SELECT resource_id, weekday, start_min, end_min FROM sch_hours WHERE company_id=? AND (resource_id IN (${inList(rids)}) OR resource_id IS NULL) ORDER BY weekday, start_min`, cid, ...rids);
    const next = D.get(`SELECT a.id, a.title, a.starts_at, a.ends_at FROM sch_appointments a WHERE a.company_id=? AND a.resource_id IN (${inList(rids)}) AND a.status IN ('scheduled','confirmed') AND a.starts_at >= ? ORDER BY a.starts_at LIMIT 1`, cid, ...rids, nowLocal());
    return { from, to, appointments, blocks, hours, next: next || null };
  });
  // Bloqueio e disponibilidade da própria agenda (se a proprietária liberou)
  const ownResource = (ctx, id) => { const mine = myResources(ctx).filter(r => !r.archived_at); const r = id ? mine.find(x => x.id === id) : mine[0]; if (!r) fail(403, 'Você só pode mexer na sua própria agenda'); return r; };
  const needBlock = ctx => { if (!isOwner(ctx) && !settingsOf(ctx.company.id).staff_block) fail(403, 'A proprietária não liberou bloqueios na agenda dos funcionários'); if (!ctx.modules.active.has('schedule')) fail(400, 'A agenda não está ativa nesta empresa'); };
  on('POST', '/me/blocks', async (ctx, req) => {
    needMember(ctx); needBlock(ctx);
    const b = await readJson(req), cid = ctx.company.id, r = ownResource(ctx, b.resource_id);
    if (!isDate(b.date)) fail(400, 'Data inválida');
    const t = x => /^([01]\d|2[0-3]):[0-5]\d$/.test(x || '');
    const end_date = b.end_date && isDate(b.end_date) ? b.end_date : b.date;
    const s = `${b.date}T${t(b.start) ? b.start : '00:00'}`, e = b.end && t(b.end) ? `${end_date}T${b.end}` : addDays(end_date, 1) + 'T00:00';
    if (e <= s) fail(400, 'O fim precisa ser depois do início');
    const kind = V.oneOf(b.kind, ['block', 'vacation'], 'Tipo', 'block'), reason = V.str(b.reason, { name: 'Motivo', max: 200 }), id = D.uuid();
    D.run('INSERT INTO sch_blocks (id, company_id, resource_id, kind, starts_at, ends_at, reason, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)', id, cid, r.id, kind, s, e, reason, ctx.user.id, D.now());
    const clash = D.get("SELECT count(*) n FROM sch_appointments WHERE company_id=? AND resource_id=? AND status IN ('scheduled','confirmed') AND starts_at < ? AND ends_at > ?", cid, r.id, e, s).n;
    LOG(ctx, req, 'create', 'sch_block', id, { resource_id: [null, r.id], starts_at: [null, s], ends_at: [null, e], kind: [null, kind] });
    return { id, appointments_in_period: clash };
  });
  on('POST', '/me/blocks/:id/archive', async (ctx, req, P) => {
    needMember(ctx); needBlock(ctx);
    const rids = myResources(ctx).map(r => r.id);
    const r = D.run(`UPDATE sch_blocks SET archived_at=? WHERE id=? AND company_id=? AND archived_at IS NULL AND resource_id IN (${inList(rids)})`, D.now(), P.id, ctx.company.id, ...rids);
    if (!r.changes) fail(404, 'Bloqueio não encontrado');
    LOG(ctx, req, 'archive', 'sch_block', P.id); return { ok: true };
  });
  on('PUT', '/me/hours', async (ctx, req) => {
    needMember(ctx); needBlock(ctx);
    const b = await readJson(req), cid = ctx.company.id, r = ownResource(ctx, b.resource_id);
    const list = Array.isArray(b.intervals) ? b.intervals.slice(0, 50) : fail(400, 'Horários inválidos');
    const tm = x => { if (x === '24:00') return 1440; if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(x || '')) fail(400, 'Horário inválido'); const [h, m] = x.split(':').map(Number); return h * 60 + m; };
    const rows = list.map(x => { const wd = parseInt(x.weekday, 10); if (!(wd >= 0 && wd <= 6)) fail(400, 'Dia da semana inválido'); const s = tm(x.start), e = tm(x.end); if (e <= s) fail(400, 'O fim precisa ser depois do início'); return { wd, s, e }; });
    for (const a of rows) for (const c of rows) if (a !== c && a.wd === c.wd && a.s < c.e && c.s < a.e) fail(400, 'Há intervalos sobrepostos no mesmo dia');
    D.tx(() => {
      D.run('DELETE FROM sch_hours WHERE company_id=? AND resource_id=?', cid, r.id);
      for (const x of rows) D.run('INSERT INTO sch_hours (id, company_id, resource_id, weekday, start_min, end_min) VALUES (?,?,?,?,?,?)', D.uuid(), cid, r.id, x.wd, x.s, x.e);
    });
    LOG(ctx, req, 'update', 'sch_hours', r.id, { intervals: [null, rows.length], by: [null, 'own'] }); return { ok: true };
  });
  on('GET', '/me/earnings', (ctx, req) => {
    needMember(ctx);
    const cid = ctx.company.id, rids = myResources(ctx).map(r => r.id), f = period(req);
    syncFinance(cid);
    const rows = rids.length ? D.all(`${ENTRY_SELECT} WHERE e.company_id=? AND e.resource_id IN (${inList(rids)}) AND e.status<>'void' AND e.ref_date BETWEEN ? AND ? ORDER BY e.ref_date DESC, e.created_at DESC LIMIT 500`, cid, ...rids, f.from, f.to).map(entryOut) : [];
    const fc = forecast(cid, rids);
    return { ...f, summary: summary(rows, fc), rows, forecast: fc,
      closings: rids.length ? D.all(`SELECT id, period_from, period_to, total_cents, status, paid_on, paid_ref, created_at FROM com_closings WHERE company_id=? AND resource_id IN (${inList(rids)}) ORDER BY created_at DESC LIMIT 24`, cid, ...rids) : [],
      disputes: D.all('SELECT id, entry_id, message, status, answer, answered_at, created_at FROM com_disputes WHERE company_id=? AND user_id=? ORDER BY created_at DESC LIMIT 30', cid, ctx.user.id) };
  });
  on('GET', '/me/earnings/export', (ctx, req, P, res) => {
    needMember(ctx);
    const cid = ctx.company.id, rids = myResources(ctx).map(r => r.id), f = period(req);
    const rows = rids.length ? D.all(`${ENTRY_SELECT} WHERE e.company_id=? AND e.resource_id IN (${inList(rids)}) AND e.status<>'void' AND e.ref_date BETWEEN ? AND ? ORDER BY e.ref_date`, cid, ...rids, f.from, f.to).map(entryOut) : [];
    LOG(ctx, req, 'export', 'com_entries', ctx.user.id, { de: f.from, ate: f.to, linhas: rows.length, escopo: 'meus' });
    csv(res, `meus-ganhos-${f.from}-a-${f.to}.csv`, rows, false);
  });
  on('POST', '/me/disputes', async (ctx, req) => {
    needMember(ctx);
    const b = await readJson(req), cid = ctx.company.id, rids = myResources(ctx).map(r => r.id);
    if (!rids.length) fail(403, 'Sua conta não está ligada a um profissional da agenda');
    const entry = b.entry_id ? D.get(`SELECT id, resource_id FROM com_entries WHERE id=? AND company_id=? AND resource_id IN (${inList(rids)})`, b.entry_id, cid, ...rids) || fail(404, 'Lançamento não encontrado') : null;
    const message = V.str(b.message, { name: 'Mensagem', required: true, min: 3, max: 1000 }), id = D.uuid();
    D.run('INSERT INTO com_disputes (id, company_id, resource_id, user_id, entry_id, message, created_at) VALUES (?,?,?,?,?,?,?)', id, cid, entry ? entry.resource_id : rids[0], ctx.user.id, entry ? entry.id : null, message, D.now());
    for (const u of owners(cid)) if (u !== ctx.user.id) notify(cid, u, { kind: 'com_dispute', title: 'Contestação de comissão', body: `${ctx.user.name}: ${message.slice(0, 120)}`, link: '#/equipe?aba=contestacoes' });
    LOG(ctx, req, 'create', 'com_dispute', id, { entry_id: [null, entry ? entry.id : null] });
    return { id };
  });

  /* ===== proprietária: Agenda da equipe ===== */
  on('GET', '/team/agenda', (ctx, req) => {
    needOwner(ctx);
    const cid = ctx.company.id, q = qs(req), from = q.get('from') || todayLocal(), to = q.get('to') || from;
    if (!isDate(from) || !isDate(to) || to < from || Date.parse(to) - Date.parse(from) > 31 * 864e5) fail(400, 'Período inválido (até 31 dias)');
    const resources = D.all(`SELECT r.id, r.name, r.color, r.unit_id, r.user_id, u.name AS user_name FROM sch_resources r LEFT JOIN users u ON u.id=r.user_id
      WHERE r.company_id=? AND r.kind='professional' AND r.archived_at IS NULL ORDER BY r.name`, cid);
    if (!ctx.modules.active.has('schedule')) return { from, to, resources, appointments: [], blocks: [], hours: [], schedule: false };
    let where = 'a.company_id=? AND a.starts_at < ? AND a.ends_at > ?'; const args = [cid, addDays(to, 1) + 'T00:00', from + 'T00:00'];
    for (const [k, col] of [['resource', 'a.resource_id'], ['unit', 'a.unit_id'], ['service', 'a.service_id']]) if (q.get(k)) { where += ` AND ${col}=?`; args.push(q.get(k)); }
    // visão administrativa: sem observações do atendimento (em perfis clínicos, anotações seguem só no prontuário)
    const appointments = D.all(`SELECT a.id, a.title, a.starts_at, a.ends_at, a.status, a.resource_id, a.unit_id, a.service_id, a.price_cents, s.name AS service, c.name AS customer, rm.name AS room
      FROM sch_appointments a LEFT JOIN sch_services s ON s.id=a.service_id LEFT JOIN customers c ON c.id=a.customer_id LEFT JOIN sch_resources rm ON rm.id=a.room_id
      WHERE ${where} ORDER BY a.starts_at`, ...args);
    const blocks = D.all('SELECT id, kind, starts_at, ends_at, reason, resource_id FROM sch_blocks WHERE company_id=? AND archived_at IS NULL AND starts_at < ? AND ends_at > ? ORDER BY starts_at', cid, addDays(to, 1) + 'T00:00', from + 'T00:00');
    const hours = D.all('SELECT resource_id, weekday, start_min, end_min FROM sch_hours WHERE company_id=? ORDER BY weekday, start_min', cid);
    return { from, to, resources, appointments, blocks, hours, schedule: true,
      units: D.all('SELECT id, name FROM units WHERE company_id=? AND archived_at IS NULL ORDER BY is_primary DESC, name', cid),
      services: D.all('SELECT id, name FROM sch_services WHERE company_id=? AND archived_at IS NULL ORDER BY name', cid) };
  });
  // Redistribuir atendimento futuro (explícito). Atendimento já realizado não muda: ganhos ficam com quem fez.
  on('POST', '/team/agenda/reassign', async (ctx, req) => {
    needOwner(ctx);
    const b = await readJson(req), cid = ctx.company.id;
    const to = D.get("SELECT id, name, user_id FROM sch_resources WHERE id=? AND company_id=? AND kind='professional' AND archived_at IS NULL", b.to_resource_id || '', cid) || fail(400, 'Escolha para quem passar');
    const ids = Array.isArray(b.ids) ? [...new Set(b.ids.map(String))].slice(0, 200) : [];
    if (!ids.length) fail(400, 'Escolha os compromissos');
    const moved = [], skipped = [];
    for (const id of ids) {
      const a = D.get('SELECT * FROM sch_appointments WHERE id=? AND company_id=?', id, cid);
      if (!a) { skipped.push({ id, motivo: 'não encontrado' }); continue; }
      if (!['scheduled', 'confirmed'].includes(a.status) || a.starts_at < nowLocal()) { skipped.push({ id, motivo: 'só compromissos futuros mudam de profissional' }); continue; }
      if (a.resource_id === to.id) { skipped.push({ id, motivo: 'já é desse profissional' }); continue; }
      try { D.run('UPDATE sch_appointments SET resource_id=?, updated_at=? WHERE id=?', to.id, D.now(), a.id); }
      catch (e) { if (/sch_conflict/.test(e.message || '')) { skipped.push({ id, motivo: `${to.name} já tem compromisso nesse horário` }); continue; } throw e; }
      moved.push(a.id);
      LOG(ctx, req, 'reassign', 'sch_appointment', a.id, { resource_id: [a.resource_id, to.id] });
      const from = userOf(a.resource_id), when = `${a.title} · ${br(a.starts_at)} às ${a.starts_at.slice(11)}`;
      if (from && from !== ctx.user.id) notify(cid, from, { kind: 'sch_moved', title: 'Compromisso passado para outra pessoa', body: when, link: '#/meu-trabalho?aba=agenda' });
      if (to.user_id && to.user_id !== ctx.user.id) notify(cid, to.user_id, { kind: 'sch_new', title: 'Novo compromisso na sua agenda', body: when, link: '#/meu-trabalho?aba=agenda' });
    }
    return { moved: moved.length, skipped };
  });
  on('GET', '/team/settings', ctx => { needOwner(ctx); return { ...settingsOf(ctx.company.id), tier: tier(ctx.company.id) }; });
  on('PUT', '/team/settings', async (ctx, req) => {
    needOwner(ctx);
    const b = await readJson(req), cid = ctx.company.id, old = settingsOf(cid);
    const o = { staff_book: V.bool(b.staff_book) ?? old.staff_book, staff_block: V.bool(b.staff_block) ?? old.staff_block };
    D.run(`INSERT INTO com_settings (company_id, staff_book, staff_block, updated_by, updated_at) VALUES (?,?,?,?,?)
      ON CONFLICT(company_id) DO UPDATE SET staff_book=excluded.staff_book, staff_block=excluded.staff_block, updated_by=excluded.updated_by, updated_at=excluded.updated_at`, cid, o.staff_book ? 1 : 0, o.staff_block ? 1 : 0, ctx.user.id, D.now());
    LOG(ctx, req, 'update', 'com_settings', cid, audit.diff(old, o)); return { ok: true };
  });
  // Fila de atribuição: profissionais da agenda sem conta ligada (registros antigos)
  on('GET', '/team/unassigned', ctx => {
    needOwner(ctx); const cid = ctx.company.id;
    return { rows: D.all(`SELECT r.id, r.name, (SELECT count(*) FROM sch_appointments a WHERE a.resource_id=r.id) AS appointments,
        (SELECT count(*) FROM com_parts p WHERE p.resource_id=r.id) AS services FROM sch_resources r WHERE r.company_id=? AND r.kind='professional' AND r.user_id IS NULL AND r.archived_at IS NULL ORDER BY r.name`, cid),
      members: D.all("SELECT u.id, u.name FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.company_id=? AND m.status='active' ORDER BY u.name", cid) };
  });
  on('POST', '/team/unassigned/:id/link', async (ctx, req, P) => {
    needOwner(ctx);
    const b = await readJson(req), cid = ctx.company.id;
    const r = D.get("SELECT * FROM sch_resources WHERE id=? AND company_id=? AND kind='professional' AND user_id IS NULL", P.id, cid) || fail(404, 'Profissional não encontrado na fila');
    if (!D.get("SELECT 1 FROM memberships WHERE company_id=? AND user_id=? AND status='active'", cid, b.user_id || '')) fail(400, 'Escolha uma pessoa da equipe');
    D.run('UPDATE sch_resources SET user_id=?, updated_at=? WHERE id=?', b.user_id, D.now(), r.id);
    LOG(ctx, req, 'link', 'sch_resource', r.id, { user_id: [null, b.user_id] }); return { ok: true };
  });

  /* ===== proprietária: Financeiro da equipe ===== */
  on('GET', '/team/overview', (ctx, req) => {
    needOwner(ctx);
    const cid = ctx.company.id, f = period(req); syncFinance(cid);
    const resources = D.all("SELECT r.id, r.name, r.user_id, u.name AS user_name FROM sch_resources r LEFT JOIN users u ON u.id=r.user_id WHERE r.company_id=? AND r.kind='professional' AND (r.archived_at IS NULL OR EXISTS (SELECT 1 FROM com_entries e WHERE e.resource_id=r.id)) ORDER BY r.name", cid);
    const T = tier(cid);
    const rows = resources.map(r => {
      const appt = D.get(`SELECT count(*) total, sum(status='done') done, sum(status='no_show') no_show, sum(status='canceled') canceled, sum(CASE WHEN status<>'canceled' THEN (julianday(ends_at)-julianday(starts_at))*1440 ELSE 0 END) busy_min
        FROM sch_appointments WHERE company_id=? AND resource_id=? AND starts_at BETWEEN ? AND ?`, cid, r.id, f.from + 'T00:00', f.to + 'T23:59');
      const services = D.get(`SELECT COALESCE(sum(i.gross_cents * p.share_bp / 10000),0) v FROM com_parts p JOIN com_items i ON i.id=p.item_id JOIN com_tickets t ON t.id=i.ticket_id
        WHERE p.company_id=? AND p.resource_id=? AND t.status='done' AND t.date BETWEEN ? AND ?`, cid, r.id, f.from, f.to).v;
      const s = D.get(`SELECT COALESCE(sum(CASE WHEN status='accrued' THEN amount_cents END),0) accrued, COALESCE(sum(CASE WHEN status='approved' THEN amount_cents END),0) approved,
        COALESCE(sum(CASE WHEN status='paid' THEN amount_cents END),0) paid FROM com_entries WHERE company_id=? AND resource_id=? AND status<>'void' AND ref_date BETWEEN ? AND ?`, cid, r.id, f.from, f.to);
      const out = { ...r, appointments: { total: appt.total, done: appt.done || 0, no_show: appt.no_show || 0, canceled: appt.canceled || 0 }, services_cents: Math.round(services),
        accrued_cents: s.accrued, approved_cents: s.approved, paid_cents: s.paid, commission_cents: s.accrued + s.approved + s.paid,
        forecast_cents: forecast(cid, [r.id]).reduce((a, x) => a + x.amount_cents, 0) };
      if (T >= 3 && ctx.modules.active.has('schedule')) { // comparação de ocupação: horas ocupadas / horas de atendimento
        const S = require('./schedule'); let avail = 0;
        for (let d = f.from; d <= f.to && avail < 1e7; d = addDays(d, 1)) avail += S.hoursFor(cid, r.id, new Date(d + 'T12:00:00Z').getUTCDay()).reduce((a, h) => a + h.end_min - h.start_min, 0);
        out.occupancy_pct = avail ? Math.round((appt.busy_min || 0) / avail * 100) : null;
      }
      return out;
    });
    const services = D.get("SELECT COALESCE(sum(total_cents),0) v FROM com_tickets WHERE company_id=? AND status='done' AND date BETWEEN ? AND ?", cid, f.from, f.to).v;
    return { ...f, tier: T, rows, totals: { services_cents: services, commission_cents: rows.reduce((a, r) => a + r.commission_cents, 0), accrued_cents: rows.reduce((a, r) => a + r.accrued_cents, 0),
      approved_cents: rows.reduce((a, r) => a + r.approved_cents, 0), paid_cents: rows.reduce((a, r) => a + r.paid_cents, 0), forecast_cents: rows.reduce((a, r) => a + r.forecast_cents, 0) },
      open_disputes: D.get("SELECT count(*) n FROM com_disputes WHERE company_id=? AND status='open'", cid).n,
      unassigned: D.get("SELECT count(*) n FROM sch_resources WHERE company_id=? AND kind='professional' AND user_id IS NULL AND archived_at IS NULL", cid).n };
  });
  on('GET', '/team/earnings', (ctx, req) => {
    needOwner(ctx);
    const cid = ctx.company.id, f = period(req), q = qs(req); syncFinance(cid);
    let where = "e.company_id=? AND e.ref_date BETWEEN ? AND ? AND e.status<>'void'"; const args = [cid, f.from, f.to];
    if (q.get('resource')) { where += ' AND e.resource_id=?'; args.push(q.get('resource')); }
    if (q.get('status')) { where += ' AND e.status=?'; args.push(V.oneOf(q.get('status'), ['accrued', 'approved', 'paid'], 'Situação')); }
    return { ...f, rows: D.all(`${ENTRY_SELECT} WHERE ${where} ORDER BY e.ref_date DESC, e.created_at DESC LIMIT 1000`, ...args).map(entryOut) };
  });
  on('GET', '/team/earnings/export', (ctx, req, P, res) => {
    needOwner(ctx);
    const cid = ctx.company.id, f = period(req);
    const rows = D.all(`${ENTRY_SELECT} WHERE e.company_id=? AND e.ref_date BETWEEN ? AND ? AND e.status<>'void' ORDER BY r.name, e.ref_date`, cid, f.from, f.to).map(entryOut);
    LOG(ctx, req, 'export', 'com_entries', cid, { de: f.from, ate: f.to, linhas: rows.length, escopo: 'equipe' });
    csv(res, `comissoes-equipe-${f.from}-a-${f.to}.csv`, rows, true);
  });
  on('POST', '/team/earnings/approve', async (ctx, req) => {
    needOwner(ctx);
    const b = await readJson(req), cid = ctx.company.id, ids = Array.isArray(b.ids) ? b.ids.map(String).slice(0, 500) : [];
    if (!ids.length) fail(400, 'Escolha os lançamentos');
    const r = D.run(`UPDATE com_entries SET status='approved', approved_by=?, approved_at=?, updated_at=? WHERE company_id=? AND status='accrued' AND id IN (${inList(ids)})`, ctx.user.id, D.now(), D.now(), cid, ...ids);
    LOG(ctx, req, 'approve', 'com_entries', cid, { count: [null, r.changes] }); return { approved: r.changes };
  });
  on('POST', '/team/earnings/:id/void', async (ctx, req, P) => {
    needOwner(ctx);
    const b = await readJson(req), reason = V.str(b.reason, { name: 'Motivo', required: true, min: 3, max: 200 });
    const r = D.run("UPDATE com_entries SET status='void', reason=COALESCE(reason || ' · ', '') || ?, updated_at=? WHERE id=? AND company_id=? AND status IN ('accrued','approved') AND closing_id IS NULL", 'Anulado: ' + reason, D.now(), P.id, ctx.company.id);
    if (!r.changes) fail(409, 'Só dá para anular lançamento ainda não fechado');
    LOG(ctx, req, 'void', 'com_entry', P.id, { reason: [null, reason] }); return { ok: true };
  });
  on('POST', '/team/adjustments', async (ctx, req) => {
    needOwner(ctx);
    const b = await readJson(req), cid = ctx.company.id;
    const r = D.get("SELECT id FROM sch_resources WHERE id=? AND company_id=? AND kind='professional'", b.resource_id || '', cid) || fail(400, 'Escolha o profissional');
    const amount = cents(b.amount_cents, 'Valor', { min: -1e9, max: 1e9 }); if (!amount) fail(400, 'Informe o valor do ajuste');
    const reason = V.str(b.reason, { name: 'Motivo', required: true, min: 3, max: 300 }), date = b.date && isDate(b.date) ? b.date : todayLocal();
    const id = addEntry(cid, { resource_id: r.id, kind: 'adjustment', ref_date: date, amount_cents: amount, reason, event_key: 'manual:' + D.uuid(), created_by: ctx.user.id });
    LOG(ctx, req, 'create', 'com_adjustment', id, { resource_id: [null, r.id], amount_cents: [null, amount], reason: [null, reason] }); return { id };
  });

  // Regras
  on('GET', '/team/rules', ctx => {
    needOwner(ctx); const cid = ctx.company.id;
    const rows = D.all(`SELECT c.*, r.name AS professional, s.name AS service FROM com_rules c LEFT JOIN sch_resources r ON r.id=c.resource_id LEFT JOIN sch_services s ON s.id=c.service_id
      WHERE c.company_id=? ORDER BY c.archived_at IS NOT NULL, (c.valid_to IS NOT NULL AND c.valid_to < ?), r.name, s.name, c.valid_from DESC`, cid, todayLocal()).map(r => ({ ...r, text: describe(r) }));
    return { rows, tier: tier(cid), today: todayLocal(),
      resources: D.all("SELECT id, name FROM sch_resources WHERE company_id=? AND kind='professional' AND archived_at IS NULL ORDER BY name", cid),
      services: D.all('SELECT id, name, price_cents FROM sch_services WHERE company_id=? AND archived_at IS NULL ORDER BY name', cid) };
  });
  on('POST', '/team/rules', async (ctx, req) => {
    needOwner(ctx);
    const b = await readJson(req), cid = ctx.company.id, today = todayLocal();
    const resource_id = b.resource_id ? (D.get("SELECT id FROM sch_resources WHERE id=? AND company_id=? AND kind='professional'", b.resource_id, cid) || fail(400, 'Profissional inválido')).id : null;
    const service_id = b.service_id ? (D.get('SELECT id FROM sch_services WHERE id=? AND company_id=?', b.service_id, cid) || fail(400, 'Serviço inválido')).id : null;
    if (service_id) needTier(cid, 2, 'Regra por serviço');
    const kind = V.oneOf(b.kind, ['percent', 'fixed'], 'Tipo de comissão');
    const o = { resource_id, service_id, kind, rate_bp: kind === 'percent' ? cents(b.rate_bp, 'Percentual', { min: 0, max: 10000 }) : null,
      fixed_cents: kind === 'fixed' ? cents(b.fixed_cents, 'Valor fixo', { max: 1e8 }) : null, base: V.oneOf(b.base, ['gross', 'net'], 'Base', 'net'),
      trigger_on: V.oneOf(b.trigger_on, ['done', 'received'], 'Gatilho', 'done'), valid_from: b.valid_from && isDate(b.valid_from) ? b.valid_from : today };
    const reason = V.str(b.reason, { name: 'Motivo', max: 300 });
    if (o.valid_from < today && (!reason || reason.length < 5)) fail(400, 'Regra com vigência no passado (alteração retroativa) precisa de motivo');
    // a regra anterior do mesmo alvo termina na véspera; se começava no mesmo dia ou depois, sai de uso (fica no histórico)
    const prev = D.get(`SELECT * FROM com_rules WHERE company_id=? AND archived_at IS NULL AND resource_id IS ? AND service_id IS ? AND (valid_to IS NULL OR valid_to >= ?) ORDER BY valid_from DESC LIMIT 1`, cid, resource_id, service_id, o.valid_from);
    const id = D.uuid();
    D.tx(() => {
      if (prev) {
        if (prev.valid_from < o.valid_from) D.run('UPDATE com_rules SET valid_to=? WHERE id=?', addDays(o.valid_from, -1), prev.id);
        else D.run('UPDATE com_rules SET archived_at=? WHERE id=?', D.now(), prev.id);
      }
      D.run(`INSERT INTO com_rules (id, company_id, resource_id, service_id, kind, rate_bp, fixed_cents, base, trigger_on, valid_from, version, previous_id, reason, created_by, created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, id, cid, resource_id, service_id, kind, o.rate_bp, o.fixed_cents, o.base, o.trigger_on, o.valid_from, prev ? prev.version + 1 : 1, prev ? prev.id : null, reason, ctx.user.id, D.now());
    });
    LOG(ctx, req, 'create', 'com_rule', id, { ...audit.diff(null, o), ...(prev ? { previous: [prev.id, null] } : {}), ...(reason ? { reason: [null, reason] } : {}) });
    // apura o que ainda não tinha regra a partir da vigência (o que já foi apurado mantém a versão aplicada)
    for (const t of D.all("SELECT id FROM com_tickets WHERE company_id=? AND status<>'canceled' AND date >= ? ORDER BY date LIMIT 2000", cid, o.valid_from)) accrueTicket(cid, t.id, ctx.user.id);
    return { id, text: describe(o), version: prev ? prev.version + 1 : 1 };
  });
  on('POST', '/team/rules/:id/archive', async (ctx, req, P) => {
    needOwner(ctx);
    const b = await readJson(req), reason = V.str(b.reason, { name: 'Motivo', max: 300 });
    const r = D.run('UPDATE com_rules SET archived_at=?, reason=COALESCE(?, reason) WHERE id=? AND company_id=? AND archived_at IS NULL', D.now(), reason, P.id, ctx.company.id);
    if (!r.changes) fail(404, 'Regra não encontrada');
    LOG(ctx, req, 'archive', 'com_rule', P.id, reason ? { reason: [null, reason] } : null); return { ok: true };
  });

  // Atendimentos e recebimentos
  on('GET', '/team/tickets', (ctx, req) => {
    needOwner(ctx);
    const cid = ctx.company.id, f = period(req); syncFinance(cid);
    return { ...f, tier: tier(cid), rows: D.all('SELECT * FROM com_tickets WHERE company_id=? AND date BETWEEN ? AND ? ORDER BY date DESC, created_at DESC LIMIT 300', cid, f.from, f.to).map(t => ticketOut(cid, t)),
      resources: D.all("SELECT id, name FROM sch_resources WHERE company_id=? AND kind='professional' AND archived_at IS NULL ORDER BY name", cid),
      services: D.all('SELECT id, name, price_cents FROM sch_services WHERE company_id=? AND archived_at IS NULL ORDER BY name', cid) };
  });
  on('POST', '/team/tickets', async (ctx, req) => {
    needOwner(ctx);
    const b = await readJson(req), cid = ctx.company.id;
    const date = b.date && isDate(b.date) ? b.date : todayLocal(), items = readItems(ctx, b.items);
    const customer_id = b.customer_id ? (D.get('SELECT id FROM customers WHERE id=? AND company_id=?', b.customer_id, cid) || fail(400, 'Cliente inválido')).id : null;
    const status = V.oneOf(b.status, ['open', 'done'], 'Situação', 'done'), total = items.reduce((a, x) => a + x.gross_cents - x.discount_cents, 0);
    const id = D.uuid(), now = D.now();
    D.tx(() => {
      D.run('INSERT INTO com_tickets (id, company_id, customer_id, date, status, total_cents, notes, done_at, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
        id, cid, customer_id, date, status, total, V.str(b.notes, { name: 'Observações', max: 500 }), status === 'done' ? now : null, ctx.user.id, now, now);
      for (const x of items) {
        const it = D.uuid();
        D.run('INSERT INTO com_items (id, company_id, ticket_id, service_id, description, gross_cents, discount_cents, full_split, sort) VALUES (?,?,?,?,?,?,?,?,?)', it, cid, id, x.service_id, x.description, x.gross_cents, x.discount_cents, x.full_split, x.sort);
        for (const p of x.parts) D.run('INSERT INTO com_parts (id, company_id, item_id, resource_id, share_bp, role, sort) VALUES (?,?,?,?,?,?,?)', D.uuid(), cid, it, p.resource_id, p.share_bp, p.role, p.sort);
      }
    });
    accrueTicket(cid, id, ctx.user.id);
    LOG(ctx, req, 'create', 'com_ticket', id, { date: [null, date], total_cents: [null, total], items: [null, items.length] });
    return { id, total_cents: total };
  });
  const loadTicket = (ctx, id) => D.get('SELECT * FROM com_tickets WHERE id=? AND company_id=?', id, ctx.company.id) || fail(404, 'Atendimento não encontrado');
  on('POST', '/team/tickets/:id/done', async (ctx, req, P) => {
    needOwner(ctx); const t = loadTicket(ctx, P.id);
    if (t.status !== 'open') fail(409, 'Só atendimento em aberto pode ser concluído');
    D.run("UPDATE com_tickets SET status='done', done_at=?, updated_at=? WHERE id=?", D.now(), D.now(), t.id);
    accrueTicket(ctx.company.id, t.id, ctx.user.id); LOG(ctx, req, 'done', 'com_ticket', t.id, { status: ['open', 'done'] }); return { ok: true };
  });
  on('POST', '/team/tickets/:id/cancel', async (ctx, req, P) => {
    needOwner(ctx); const t = loadTicket(ctx, P.id), b = await readJson(req);
    const reason = V.str(b.reason, { name: 'Motivo', required: true, min: 3, max: 300 });
    if (!cancelTicket(ctx.company.id, t, reason, ctx.user.id)) fail(409, 'Atendimento já cancelado');
    LOG(ctx, req, 'cancel', 'com_ticket', t.id, { status: [t.status, 'canceled'], reason: [null, reason] }); return { ok: true };
  });
  on('POST', '/team/tickets/:id/receipts', async (ctx, req, P) => {
    needOwner(ctx); const t = loadTicket(ctx, P.id), b = await readJson(req), cid = ctx.company.id;
    if (t.status === 'canceled') fail(409, 'Atendimento cancelado');
    const ref = V.str(b.ref, { name: 'Referência da baixa', max: 120 });
    if (ref) { const ex = D.get('SELECT id, ticket_id FROM com_receipts WHERE company_id=? AND ref=?', cid, ref); if (ex) return { id: ex.id, duplicate: true }; }
    const amount = cents(b.amount_cents, 'Valor recebido', { min: 1 });
    const got = validReceipts(cid, t.id).reduce((a, r) => a + r.amount_cents, 0);
    if (got + amount > t.total_cents) fail(400, `Recebimento maior que o que falta (${brl(Math.max(0, t.total_cents - got))})`);
    const on_ = b.received_on && isDate(b.received_on) ? b.received_on : todayLocal(), id = D.uuid();
    const r = D.run("INSERT OR IGNORE INTO com_receipts (id, company_id, ticket_id, amount_cents, received_on, ref, source, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)", id, cid, t.id, amount, on_, ref, b.source === 'import' ? 'import' : 'manual', ctx.user.id, D.now());
    if (!r.changes) return { id: D.get('SELECT id FROM com_receipts WHERE company_id=? AND ref=?', cid, ref).id, duplicate: true };
    accrueTicket(cid, t.id, ctx.user.id);
    LOG(ctx, req, 'create', 'com_receipt', id, { ticket_id: [null, t.id], amount_cents: [null, amount], received_on: [null, on_], ref: [null, ref] });
    return { id };
  });
  on('POST', '/team/receipts/:id/reverse', async (ctx, req, P) => {
    needOwner(ctx); const b = await readJson(req), cid = ctx.company.id;
    const r = D.get('SELECT * FROM com_receipts WHERE id=? AND company_id=?', P.id, cid) || fail(404, 'Recebimento não encontrado');
    if (r.reversed_at) fail(409, 'Recebimento já estornado');
    const reason = V.str(b.reason, { name: 'Motivo', required: true, min: 3, max: 300 });
    reverseReceipt(cid, r, reason, ctx.user.id);
    LOG(ctx, req, 'reverse', 'com_receipt', r.id, { reason: [null, reason] }); return { ok: true };
  });

  // Fechamento e pagamento (só a proprietária; o funcionário nunca marca a própria comissão como paga)
  on('GET', '/team/closings', ctx => {
    needOwner(ctx); const cid = ctx.company.id; syncFinance(cid);
    return { tier: tier(cid), finance: ctx.modules.active.has('finance'),
      rows: D.all(`SELECT c.*, r.name AS professional, e.paid_date AS fin_paid_date FROM com_closings c JOIN sch_resources r ON r.id=c.resource_id LEFT JOIN fin_entries e ON e.id=c.fin_entry_id
        WHERE c.company_id=? ORDER BY c.created_at DESC LIMIT 100`, cid),
      ready: D.all(`SELECT e.resource_id, r.name AS professional, count(*) n, sum(e.amount_cents) total_cents, min(e.ref_date) first, max(e.ref_date) last FROM com_entries e JOIN sch_resources r ON r.id=e.resource_id
        WHERE e.company_id=? AND e.status='approved' AND e.closing_id IS NULL GROUP BY e.resource_id ORDER BY r.name`, cid),
      accounts: ctx.modules.active.has('finance') ? D.all('SELECT id, name FROM fin_accounts WHERE company_id=? AND archived_at IS NULL ORDER BY name', cid) : [] };
  });
  on('POST', '/team/closings', async (ctx, req) => {
    needOwner(ctx);
    const b = await readJson(req), cid = ctx.company.id, to = b.to && isDate(b.to) ? b.to : todayLocal();
    let rids;
    if (b.all) { needTier(cid, 2, 'Fechar todos os profissionais de uma vez'); rids = D.all("SELECT DISTINCT resource_id FROM com_entries WHERE company_id=? AND status='approved' AND closing_id IS NULL AND ref_date<=?", cid, to).map(r => r.resource_id); }
    else rids = [(D.get("SELECT id FROM sch_resources WHERE id=? AND company_id=? AND kind='professional'", b.resource_id || '', cid) || fail(400, 'Escolha o profissional')).id];
    const fin = ctx.modules.active.has('finance'), made = [];
    for (const rid of rids) {
      const id = D.uuid(), now = D.now(), name = D.get('SELECT name FROM sch_resources WHERE id=?', rid).name;
      const done = D.tx(() => {
        const rows = D.all("SELECT id, amount_cents, ref_date FROM com_entries WHERE company_id=? AND resource_id=? AND status='approved' AND closing_id IS NULL AND ref_date<=?", cid, rid, to);
        if (!rows.length) return null;
        const total = rows.reduce((a, r) => a + r.amount_cents, 0), from = rows.reduce((a, r) => (a < r.ref_date ? a : r.ref_date), rows[0].ref_date);
        let finId = null;
        if (fin && total > 0) {
          require('./finance').ensureSetup(ctx);
          const cat = D.get("SELECT id FROM fin_categories WHERE company_id=? AND kind='expense' AND name='Comissões' AND archived_at IS NULL", cid);
          finId = D.uuid();
          D.run(`INSERT INTO fin_entries (id, company_id, kind, description, amount_cents, due_date, competence_date, category_id, notes, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
            finId, cid, 'expense', `Comissões · ${name} · até ${br(to)}`.slice(0, 200), total, todayLocal(), to, cat ? cat.id : null, 'Gerado pelo fechamento de comissões', ctx.user.id, now, now);
        }
        D.run('INSERT INTO com_closings (id, company_id, resource_id, period_from, period_to, total_cents, fin_entry_id, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)', id, cid, rid, from, to, total, finId, ctx.user.id, now, now);
        D.run(`UPDATE com_entries SET closing_id=?, updated_at=? WHERE id IN (${inList(rows.map(r => r.id))})`, id, now, ...rows.map(r => r.id));
        return { id, resource_id: rid, total_cents: total, fin_entry_id: finId };
      });
      if (done) { made.push(done); LOG(ctx, req, 'create', 'com_closing', id, { resource_id: [null, rid], total_cents: [null, done.total_cents], fin_entry_id: [null, done.fin_entry_id] }); }
    }
    if (!made.length) fail(409, 'Nada aprovado para fechar até essa data');
    return { closings: made };
  });
  on('POST', '/team/closings/:id/pay', async (ctx, req, P) => {
    needOwner(ctx);
    const b = await readJson(req), cid = ctx.company.id;
    const c = D.get('SELECT * FROM com_closings WHERE id=? AND company_id=?', P.id, cid) || fail(404, 'Fechamento não encontrado');
    if (c.status === 'paid') fail(409, 'Este fechamento já está pago');
    const paidOn = b.paid_on && isDate(b.paid_on) ? b.paid_on : todayLocal();
    let ref = V.str(b.ref, { name: 'Referência do pagamento', max: 120 });
    if (c.fin_entry_id) {
      const e = D.get('SELECT * FROM fin_entries WHERE id=?', c.fin_entry_id);
      if (!e.paid_date) {
        const acc = D.get('SELECT id FROM fin_accounts WHERE id=? AND company_id=? AND archived_at IS NULL', b.account_id || '', cid) || fail(400, 'Escolha a conta de onde saiu o pagamento');
        D.run('UPDATE fin_entries SET paid_date=?, account_id=?, updated_at=? WHERE id=? AND paid_date IS NULL', paidOn, acc.id, D.now(), e.id);
      }
      ref = ref || 'BOUT Financeiro';
    } else if (!ref) fail(400, 'Informe a referência do pagamento (ex.: PIX, comprovante)');
    markPaid(cid, c, paidOn, ref, ctx.user.id);
    LOG(ctx, req, 'pay', 'com_closing', c.id, { status: ['closed', 'paid'], paid_on: [null, paidOn], ref: [null, ref] });
    return { ok: true };
  });

  // Contestações
  on('GET', '/team/disputes', ctx => {
    needOwner(ctx);
    return { rows: D.all(`SELECT d.*, r.name AS professional, u.name AS user_name, e.amount_cents, e.ref_date, i.description AS service FROM com_disputes d JOIN sch_resources r ON r.id=d.resource_id
      JOIN users u ON u.id=d.user_id LEFT JOIN com_entries e ON e.id=d.entry_id LEFT JOIN com_items i ON i.id=e.item_id WHERE d.company_id=? ORDER BY d.status='answered', d.created_at DESC LIMIT 100`, ctx.company.id) };
  });
  on('POST', '/team/disputes/:id/answer', async (ctx, req, P) => {
    needOwner(ctx);
    const b = await readJson(req), cid = ctx.company.id, answer = V.str(b.answer, { name: 'Resposta', required: true, min: 2, max: 1000 });
    const d = D.get('SELECT * FROM com_disputes WHERE id=? AND company_id=?', P.id, cid) || fail(404, 'Contestação não encontrada');
    D.run("UPDATE com_disputes SET status='answered', answer=?, answered_by=?, answered_at=? WHERE id=?", answer, ctx.user.id, D.now(), d.id);
    notify(cid, d.user_id, { kind: 'com_dispute', title: 'Sua contestação foi respondida', body: answer.slice(0, 140), link: '#/meu-trabalho?aba=ganhos' });
    LOG(ctx, req, 'answer', 'com_dispute', d.id, { status: [d.status, 'answered'] }); return { ok: true };
  });
}

module.exports = { register, fromAppointment, canStaffBook, isOwner, myResources, accrueTicket, syncFinance, tier };
