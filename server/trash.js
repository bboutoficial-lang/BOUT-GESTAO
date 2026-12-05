'use strict';
// Excluir de vez um item ARQUIVADO (pedido do proprietário 05/12/2026: "onde tem arquivado, a opção de apenas arquivar e
// também de excluir"). Regra de segurança: só sai o que não tem histórico ligado. Qualquer registro que aponte para o
// item (venda, agendamento, lançamento, movimentação…) bloqueia a exclusão e ele continua arquivado; a mensagem diz onde.
// Só os filhos que são configuração do próprio item (horários, vínculos, etapas…) saem junto. Cada exclusão vai para a
// auditoria com os dados do item.
const D = require('./db');
const { fail, readJson, ipOf, V } = require('./http');
const { need } = require('./access');
const audit = require('./audit');
const Bulk = require('./bulk');

// entidade: [tabela, permissão, nome, filhos que saem junto, conferência extra (texto = bloqueia)]
const REG = {
  customer: ['customers', 'customers.manage', 'Cliente'],
  product: ['stk_products', 'stock.manage', 'Produto', ['stk_balances'], id => (D.get('SELECT 1 FROM stk_balances WHERE product_id=? AND (qty_m<>0 OR reserved_m<>0)', id) ? 'tem saldo em estoque' : null)],
  stock_category: ['stk_categories', 'stock.manage', 'Categoria'],
  supplier: ['stk_suppliers', 'stock.purchase', 'Fornecedor'],
  sch_resource: ['sch_resources', 'schedule.settings', 'Cadastro da agenda', ['sch_service_resources', 'sch_hours', 'sch_blocks']],
  sch_service: ['sch_services', 'schedule.settings', 'Serviço', ['sch_service_resources']],
  crm_deal: ['crm_deals', 'crm.manage', 'Negociação', ['crm_activities'], id => (D.get("SELECT 1 FROM crm_deals WHERE id=? AND status='won'", id) ? 'é uma venda ganha' : null)],
  crm_pipeline: ['crm_pipelines', 'crm.settings', 'Funil', ['crm_stages']],
  fin_account: ['fin_accounts', 'finance.manage', 'Conta'],
  fin_category: ['fin_categories', 'finance.manage', 'Categoria'],
  fin_cost_center: ['fin_cost_centers', 'finance.manage', 'Centro de custo'],
  ops_service: ['ops_services', 'operations.manage', 'Serviço'],
  ppl_employee: ['ppl_employees', 'people.manage', 'Colaborador'],
  brb_plan: ['brb_plans', 'barber.settings', 'Plano'],
  cm_channel: ['cm_channels', 'commerce.settings', 'Canal', ['cm_oauth_states']],
  task: ['tasks', 'tasks.manage', 'Tarefa', ['prj_events']],
  project: ['prj_projects', 'projects.manage', 'Projeto', ['prj_events']],
  pet: ['pet_pets', 'pet.manage', 'Pet'],
  pet_service: ['pet_services', 'pet.settings', 'Serviço'],
};
const AREA = [['pdv_', 'vendas do PDV'], ['sch_', 'agenda'], ['fin_', 'financeiro'], ['ops_', 'ordens de serviço'], ['stk_', 'estoque'], ['crm_', 'CRM'], ['cm_', 'vendas on-line'],
  ['hlt_', 'clínica'], ['vet_', 'prontuário veterinário'], ['pet_', 'pet'], ['brb_', 'barbearia'], ['ppl_', 'pessoas'], ['prj_', 'projetos'], ['doc_', 'documentos'], ['mkt_', 'marketing'],
  ['ibx_', 'atendimento'], ['fiscal_', 'notas fiscais'], ['rst_', 'restaurante'], ['ap_', 'autopeças'], ['vt_', 'vestuário'], ['est_', 'estética'], ['fit_', 'personal'], ['com_', 'comissões'],
  ['cns_', 'consultoria'], ['tasks', 'tarefas'], ['customers', 'clientes'], ['events', 'eventos']];
const areaOf = t => (AREA.find(([p]) => t.startsWith(p)) || [, 'outros registros'])[1];

let FK = null;   // tabela → [{ tbl, col }]: quem aponta para ela (exceto SET NULL)
function children(table) {
  if (!FK) {
    FK = new Map();
    for (const r of D.all(`SELECT m.name AS tbl, p."from" AS col, p."table" AS ref, p.on_delete AS od FROM sqlite_master m JOIN pragma_foreign_key_list(m.name) p WHERE m.type='table'`))
      if (r.od !== 'SET NULL') (FK.get(r.ref) || FK.set(r.ref, []).get(r.ref)).push({ tbl: r.tbl, col: r.col });
  }
  return FK.get(table) || [];
}

// Por que não pode excluir (null = pode)
function blockers(ent, id) {
  const [table, , , owned = [], extra] = REG[ent];
  const x = extra && extra(id); if (x) return x;
  const found = new Map();
  for (const c of children(table)) {
    if (owned.includes(c.tbl) || (c.tbl === table && c.col === 'id')) continue;
    const n = D.get(`SELECT count(*) AS n FROM "${c.tbl}" WHERE "${c.col}"=?${c.tbl === table ? ' AND id<>?' : ''}`, id, ...(c.tbl === table ? [id] : [])).n;
    if (n) { const a = areaOf(c.tbl); found.set(a, (found.get(a) || 0) + n); }
  }
  return found.size ? `tem histórico ligado (${[...found].map(([a, n]) => `${n} em ${a}`).join(', ')})` : null;
}

function removeOne(ctx, req, ent, id) {
  const [table, , label] = REG[ent];
  const row = D.get(`SELECT * FROM "${table}" WHERE id=? AND company_id=?`, id, ctx.company.id);
  if (!row) return `${label} não encontrado`;
  if (!row.archived_at) return 'Arquive antes de excluir';
  const why = blockers(ent, id); if (why) return `Não dá para excluir: ${why}. Continua arquivado.`;
  try { D.tx(() => D.run(`DELETE FROM "${table}" WHERE id=? AND company_id=?`, id, ctx.company.id)); }
  catch (e) { if (/FOREIGN KEY/i.test(e.message)) return 'Não dá para excluir: tem histórico ligado. Continua arquivado.'; throw e; }
  const snap = {};   // o que foi excluído fica na auditoria (sem segredos nem textos longos)
  for (const [k, v] of Object.entries(row)) if (v !== null && !/password|token|secret|_enc$|_data$|hash/i.test(k) && String(v).length <= 300) snap[k] = [v, null];
  audit.log({ companyId: ctx.company.id, userId: ctx.user.id, action: 'delete', entity: table, entityId: id, changes: snap, ip: ipOf(req) });
  return true;
}

function register(on) {
  // O que a tela pode oferecer (para não mostrar "Excluir" sem permissão)
  on('GET', '/trash/check/:entity/:id', (ctx, req, P) => {
    const ent = V.oneOf(P.entity, Object.keys(REG), 'Tipo'); need(ctx, REG[ent][1]);
    const row = D.get(`SELECT archived_at FROM "${REG[ent][0]}" WHERE id=? AND company_id=?`, P.id, ctx.company.id) || fail(404, `${REG[ent][2]} não encontrado`);
    const why = row.archived_at ? blockers(ent, P.id) : 'ainda não está arquivado';
    return { can_delete: !why, reason: why };
  });
  on('POST', '/trash/:entity/:id/delete', (ctx, req, P) => {
    const ent = V.oneOf(P.entity, Object.keys(REG), 'Tipo'); need(ctx, REG[ent][1]);
    const r = removeOne(ctx, req, ent, String(P.id));
    if (r !== true) fail(/não encontrad/.test(r) ? 404 : 409, r);
    return { ok: true };
  });
  on('POST', '/trash/:entity/bulk-delete', async (ctx, req, P) => {
    const ent = V.oneOf(P.entity, Object.keys(REG), 'Tipo'); need(ctx, REG[ent][1]);
    const list = Bulk.ids((await readJson(req)).ids, 200);
    return Bulk.each(list, id => removeOne(ctx, req, ent, id));
  });
}

module.exports = { register, REG };
