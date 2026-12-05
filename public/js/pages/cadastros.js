// Cadastros: abas Vendedores (equipe que vende no PDV: comissão própria, meta do mês e quem aparece no caixa) e
// Produtos (o mesmo cadastro do Estoque). A aba Clientes continua em clientes.js.
import { get, put } from '../api.js';
import { $, esc, icon, empty, modal, toast, toastError, busy, badge, fmtDateTime , textMatch } from '../ui.js';
import { listView, downloadCsv, printList } from '../listview.js';

const brl = c => (c === null || c === undefined ? '—' : (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
const pct = bp => `${(bp / 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`;
const qty = (q, u = '') => `${(q / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 3 })}${u ? ' ' + u : ''}`;
const toCents = v => { const s = String(v ?? '').trim(); if (!s) return null; const n = Number(s.replace(/[^\d,.-]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')); return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : NaN; };

/* ---------- Vendedores ---------- */
export function sellersPanel(host) {
  let data = { rows: [], default_commission_bp: 0 };
  const LV = listView(host, {
    filters: [{ id: 'sit', label: 'Situação', type: 'radio', options: [['on', 'No caixa'], ['off', 'Fora do caixa'], ['all', 'Todos']], def: 'on' }],
    search: { id: 'q', placeholder: 'Nome ou e-mail' },
    state: {},
    top: '',
    load: async L => {
      data = await get('/pdv/sellers');
      const q = (L.q || '').trim().toLowerCase();
      const rows = data.rows.filter(r => (L.sit === 'all' || (L.sit === 'on' ? r.active && r.status === 'active' : !r.active || r.status !== 'active')) && (!q || textMatch(`${r.name} ${r.email}`, q)));
      const html = rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Vendedor</th><th>Comissão</th><th class="r">Vendas no mês</th><th class="r hm">Comissão no mês</th><th class="hm">Meta do mês</th><th>Situação</th></tr></thead><tbody>
        ${rows.map(r => { const g = r.goal_cents ? Math.min(100, Math.round(r.month_cents * 100 / r.goal_cents)) : null; return `<tr class="click" data-seller="${r.id}" tabindex="0"><td><b style="font-weight:550">${esc(r.name)}</b><div class="hint">${esc(r.role)} · ${esc(r.email)}</div></td>
          <td class="num">${r.commission_bp === null ? `<span class="hint">padrão ${pct(data.default_commission_bp)}</span>` : pct(r.commission_bp)}</td>
          <td class="r num">${brl(r.month_cents)}<div class="hint">${r.month_n} venda${r.month_n === 1 ? '' : 's'}${r.last_sale_at ? ' · última ' + fmtDateTime(r.last_sale_at) : ''}</div></td><td class="r num hm">${brl(r.month_commission_cents)}</td>
          <td class="hm">${g === null ? '<span class="hint">sem meta</span>' : `<div class="num">${g}% de ${brl(r.goal_cents)}</div><div style="height:4px;border-radius:2px;background:var(--border);margin-top:3px"><div style="height:4px;border-radius:2px;width:${g}%;background:${g >= 100 ? 'var(--success)' : 'var(--accent)'}"></div></div>`}</td>
          <td>${r.status !== 'active' ? badge('Acesso suspenso', 'muted') : r.active ? badge('No caixa', 'success') : badge('Fora do caixa', 'neutral')}</td></tr>`; }).join('')}</tbody></table></div>`
        : empty('id-card', 'Nenhum vendedor aqui', data.rows.length ? 'Mude a situação ou a busca.' : 'Os vendedores são as pessoas da sua equipe. Convide em Equipe.');
      LV._rows = rows;
      return { html, rows: [], info: [['Vendedores no caixa', data.rows.filter(r => r.active && r.status === 'active').length], ['Vendido no mês', brl(data.rows.reduce((a, r) => a + r.month_cents, 0))], ['Comissão do mês', brl(data.rows.reduce((a, r) => a + r.month_commission_cents, 0))], ['Comissão padrão', pct(data.default_commission_bp)]] };
    },
    tools: [
      { label: 'Exportar CSV', icon: 'download', run: () => downloadCsv(`vendedores-${new Date().toISOString().slice(0, 10)}.csv`, ['Vendedor', 'E-mail', 'Função', 'Comissão (%)', 'Meta do mês', 'Vendas no mês', 'Valor vendido', 'Comissão no mês', 'No caixa'],
        (LV._rows || []).map(r => [r.name, r.email, r.role, r.commission_bp === null ? '' : r.commission_bp / 100, r.goal_cents === null ? '' : r.goal_cents / 100, r.month_n, r.month_cents / 100, r.month_commission_cents / 100, r.active ? 'Sim' : 'Não'])) },
      { label: 'Imprimir lista', icon: 'printer', run: () => printList('Vendedores', host) },
      { label: 'Convidar pessoa (Equipe)', icon: 'users', run: () => { location.hash = '#/equipe'; } },
    ],
  });
  const edit = id => {
    const r = data.rows.find(x => x.id === id); if (!r) return;
    const m = modal({ title: r.name, size: 'sm', body: `<form id="slF" class="form-grid">
        <label class="field"><span>Comissão própria (%)</span><input class="input num" name="commission_pct" inputmode="decimal" value="${r.commission_bp === null ? '' : (r.commission_bp / 100).toLocaleString('pt-BR')}" placeholder="padrão ${pct(data.default_commission_bp)}"></label>
        <label class="field"><span>Meta de vendas do mês (R$)</span><input class="input num" name="goal" inputmode="decimal" value="${r.goal_cents === null ? '' : (r.goal_cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}" placeholder="sem meta"></label>
        <label class="check full"><input type="checkbox" name="active" ${r.active ? 'checked' : ''}><span>Aparece como vendedor no caixa do PDV</span></label>
        <p class="hint full" style="margin:0">Comissão em branco usa a padrão do PDV. A comissão vale para as vendas feitas daqui em diante; as já feitas mantêm a de quando foram vendidas.</p></form>`,
      actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="slF" id="slS">Salvar</button>' });
    $('#slF', m.el).onsubmit = async e => {
      e.preventDefault(); const f = e.target, goal = toCents(f.goal.value);
      if (Number.isNaN(goal)) return toast('Meta inválida', { tone: 'error' });
      const btn = $('#slS', m.el); busy(btn, true);
      try { await put(`/pdv/sellers/${r.id}`, { commission_pct: f.commission_pct.value.trim() ? f.commission_pct.value.replace(',', '.') : null, goal_cents: goal, active: f.active.checked }); m.close(); toast('Vendedor atualizado', { tone: 'success' }); LV.reload({ keep: true }); }
      catch (x) { toastError(x); busy(btn, false); }
    };
  };
  host.addEventListener('click', e => { const tr = e.target.closest('[data-seller]'); if (tr) edit(tr.dataset.seller); });
  host.addEventListener('keydown', e => { const tr = e.key === 'Enter' && e.target.closest('[data-seller]'); if (tr) edit(tr.dataset.seller); });
  LV.reload();
  return LV;
}

/* ---------- Produtos (cadastro do Estoque) ---------- */
export function productsPanel(host, app) {
  const MG = app.can('stock.manage');
  const open = async (id = null) => (await import('./estoque.js')).openProductForm(app, id, () => LV.reload({ keep: true }));
  const LV = listView(host, {
    filters: [{ id: 'arch', label: 'Situação', type: 'radio', options: [['0', 'Ativos'], ['1', 'Arquivados']], def: '0' }],
    search: { id: 'q', placeholder: 'Nome, SKU ou código de barras' },
    state: { page: 1 },
    top: MG ? `<button class="btn primary sm" id="cdNP">${icon('plus')}Novo produto</button>` : '',
    load: async L => {
      const r = await get(`/stock/products?q=${encodeURIComponent(L.q)}&page=${L.page}&archived=${L.arch}`);
      const html = r.rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Produto</th><th class="hm">Código de barras</th><th class="hm">Unidade</th><th class="r">Preço</th><th class="r">Disponível</th></tr></thead><tbody>
        ${r.rows.map(p => `<tr class="click" data-prod="${p.id}" tabindex="0"><td><b style="font-weight:550">${esc(p.name)}</b><div class="hint">${esc(p.sku)}${p.category ? ' · ' + esc(p.category) : ''}${p.supplier ? ' · ' + esc(p.supplier) : ''}</div></td><td class="sub hm num">${esc(p.barcode || '—')}</td><td class="hm">${esc(p.unit)}</td>
          <td class="r num">${p.price_cents === null ? '<span class="dn">sem preço</span>' : brl(p.price_cents)}</td><td class="r num">${qty(p.available_m, p.unit)}</td></tr>`).join('')}</tbody></table></div>
        ${r.pages > 1 ? `<div class="pager"><span>Página ${r.page} de ${r.pages}</span><button class="btn secondary sm" data-pg="-1" ${r.page <= 1 ? 'disabled' : ''}>Anterior</button><button class="btn secondary sm" data-pg="1" ${r.page >= r.pages ? 'disabled' : ''}>Próxima</button></div>` : ''}`
        : empty('package', L.q || L.arch === '1' ? 'Nenhum produto encontrado' : 'Nenhum produto ainda', L.q ? 'Mude a busca.' : 'Cadastre produtos com SKU, código de barras e preço.', MG && !L.q && L.arch !== '1' ? `<button class="btn primary" id="cdNP2">${icon('plus')}Cadastrar produto</button>` : '');
      return { html, rows: [], info: [['Produtos', r.total], ['Sem preço nesta página', r.rows.filter(p => p.price_cents === null).length]] };
    },
    tools: [{ label: 'Abrir no Estoque', icon: 'package', run: () => { location.hash = '#/estoque?aba=produtos'; } }, { label: 'Imprimir lista', icon: 'printer', run: () => printList('Produtos', host) }],
  });
  host.addEventListener('click', e => {
    if (e.target.closest('#cdNP, #cdNP2')) return open();
    const pg = e.target.closest('[data-pg]'); if (pg) { LV.S.page += Number(pg.dataset.pg); return LV.reload(); }
    const tr = e.target.closest('[data-prod]'); if (tr) open(tr.dataset.prod);
  });
  host.addEventListener('keydown', e => { const tr = e.key === 'Enter' && e.target.closest('[data-prod]'); if (tr) open(tr.dataset.prod); });
  LV.reload();
  return LV;
}
