// Cadastros: clientes (cadastro único compartilhado entre módulos) e, com PDV/Estoque ligados, vendedores e produtos.
import { get, post, put } from '../api.js';
import { $, esc, icon, empty, drawer, modal, toast, toastError, busy, opts, fmtDateFull, STATUS, confirmDialog } from '../ui.js';
import { listView, downloadCsv, printList } from '../listview.js';
import { delBtnText, bindDelete, bulkDelete } from '../trash.js';
import { addressFields, bindAddressForm } from '../cep.js';
import { sellersPanel, productsPanel } from './cadastros.js';

let members = null;
const changed = cb => { cb && cb(); window.dispatchEvent(new CustomEvent('bout:data')); };
const loadMembers = async () => (members ||= await get('/members').catch(() => []));

export async function openCustomerForm(app, id = null, onSaved) {
  const { S, can } = app;
  const editable = can('customers.manage');
  let c = { kind: 'pf' };
  const ms = await loadMembers();
  if (id) { try { c = await get('/customers/' + id); } catch (e) { return toastError(e); } }
  const ro = editable ? '' : 'disabled';
  const d = drawer({ title: id ? c.name : 'Novo cliente',
    body: `<form id="custF" class="form-grid" novalidate>
      <label class="field full"><span>Nome *</span><input class="input" name="name" value="${esc(c.name)}" maxlength="120" required ${ro}></label>
      <label class="field"><span>Tipo</span><select class="select" name="kind" ${ro}>${opts([['pf', 'Pessoa física'], ['pj', 'Pessoa jurídica']], c.kind)}</select></label>
      <label class="field"><span>CPF ou CNPJ</span><input class="input" name="document" value="${esc(c.document)}" maxlength="30" ${ro}></label>
      <label class="field"><span>E-mail</span><input class="input" type="email" name="email" value="${esc(c.email)}" maxlength="160" ${ro}></label>
      <label class="field"><span>Telefone</span><input class="input" type="tel" name="phone" value="${esc(c.phone)}" maxlength="30" ${ro}></label>
      ${addressFields(c, ro, esc)}
      <label class="field"><span>Unidade</span><select class="select" name="unit_id" ${ro}>${opts([['', '—'], ...S.boot.units.map(u => [u.id, u.name])], c.unit_id)}</select></label>
      <label class="field"><span>Responsável</span><select class="select" name="owner_user_id" ${ro}>${opts([['', '—'], ...ms.map(m => [m.id, m.name])], c.owner_user_id)}</select></label>
      <label class="field full"><span>Observações</span><textarea class="textarea" name="notes" maxlength="4000" ${ro}>${esc(c.notes)}</textarea></label>
      ${id && c.tasks ? `<div class="full"><div class="field"><span>Tarefas ligadas</span></div>${c.tasks.length ? `<div class="list">${c.tasks.map(t => `<a href="#/tarefas?id=${t.id}" data-close><span class="t1">${esc(t.title)}</span><span class="hint">${STATUS[t.status]}</span></a>`).join('')}</div>` : '<p class="hint">Nenhuma tarefa.</p>'}</div>` : ''}
      ${id ? `<p class="hint full">Cadastrado em ${fmtDateFull(c.created_at)}${c.archived_at ? ' · arquivado' : ''}</p>` : ''}
    </form>`,
    footer: editable ? `${id ? `<button class="btn danger-ghost" id="arch" type="button">${icon('archive')}${c.archived_at ? 'Restaurar' : 'Arquivar'}</button>${c.archived_at ? delBtnText('customer', id, c.name) : ''}` : ''}<span class="grow"></span><button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="custF" id="cs">Salvar</button>` : '<button class="btn secondary" data-close>Fechar</button>' });
  if (!editable) return;
  bindAddressForm($('#custF', d.el));
  $('#custF', d.el).onsubmit = async e => {
    e.preventDefault();
    const btn = $('#cs', d.el), body = Object.fromEntries(new FormData(e.target));
    if (!body.name.trim()) return toast('Digite o nome do cliente', { tone: 'error' });
    busy(btn, true);
    try { id ? await put('/customers/' + id, body) : await post('/customers', body); d.close(); toast(id ? 'Cliente atualizado' : 'Cliente cadastrado', { tone: 'success' }); changed(onSaved); }
    catch (x) { toastError(x); busy(btn, false); }
  };
  bindDelete(d.el, () => { d.close(); changed(onSaved); });
  const ab = $('#arch', d.el);
  if (ab) ab.onclick = async () => {
    if (!c.archived_at && !(await confirmDialog({ title: 'Arquivar cliente?', message: 'O cliente sai das listas, mas o histórico e os vínculos são preservados. Você pode restaurar depois.', confirm: 'Arquivar' }))) return;
    try { await post(`/customers/${id}/archive`, { restore: !!c.archived_at }); d.close(); toast(c.archived_at ? 'Cliente restaurado' : 'Cliente arquivado'); changed(onSaved); }
    catch (x) { toastError(x); }
  };
}

export default async function render({ root, query, app, route }) {
  const { can, S: AS } = app;
  const MG = can('customers.manage'), ms = await loadMembers();
  const custLabel = (AS.boot && AS.boot.labels && AS.boot.labels.customers) || 'Clientes';
  const TABS = [['clientes', custLabel, 'users'], ...(app.moduleActive('pdv') && can('pdv.manage') ? [['vendedores', 'Vendedores', 'id-card']] : []), ...(app.moduleActive('stock') && can('stock.view') ? [['produtos', 'Produtos', 'package']] : [])];
  const st = { tab: TABS.some(t => t[0] === query.get('aba')) ? query.get('aba') : 'clientes' };
  root.innerHTML = `<div class="ph"><div><h2>${esc(app.label(route))}</h2><p>${TABS.length > 1 ? 'Cadastro único usado por todos os módulos: ' + TABS.map(t => t[1].toLowerCase()).join(', ') + '.' : 'Cadastro único usado por todos os módulos.'}</p></div>
    <div class="actions" id="cdAct"></div></div>${TABS.length > 1 ? `<div class="seg fin-tabs" style="margin-bottom:18px">${TABS.map(([k, t, ic]) => `<button data-cdtab="${k}" class="${k === st.tab ? 'on' : ''}">${icon(ic)}${esc(t)}</button>`).join('')}</div>` : ''}<div id="list"></div>`;
  const acts = () => { $('#cdAct', root).innerHTML = st.tab === 'clientes' && MG ? `<button class="btn primary" id="new">${icon('plus')}Novo ${custLabel === 'Clientes' ? 'cliente' : 'cadastro'}</button>` : ''; };
  acts();
  const units = (AS.boot && AS.boot.units) || [];
  const bulk = async (ids, action, extra = {}) => {
    const r = await post('/customers/bulk', { ids, action, ...extra });
    return `${r.done} cliente${r.done === 1 ? '' : 's'} atualizado${r.done === 1 ? '' : 's'}${r.skipped.length ? ` · ${r.skipped.length} pulado${r.skipped.length > 1 ? 's' : ''} (${r.skipped[0].reason})` : ''}`;
  };
  let LV = null;
  const mountClientes = () => listView($('#list', root), {
    filters: [
      { id: 'archived', label: 'Situação', type: 'radio', options: [['0', 'Ativos'], ['1', 'Arquivados']], def: '0' },
      { id: 'kind', label: 'Tipo', type: 'radio', options: [['', 'Todos'], ['pf', 'Pessoa física'], ['pj', 'Pessoa jurídica']], def: '' },
      { id: 'owner', label: 'Responsável', type: 'select', options: [['', 'Todos'], ['none', 'Sem responsável'], ...ms.map(m => [m.id, m.name])], def: '' },
      { id: 'city', label: 'Cidade', type: 'text', placeholder: 'Digite a cidade', def: '' },
      ...(units.length > 1 ? [{ id: 'unit', label: 'Unidade', type: 'select', options: [['', 'Todas'], ...units.map(u => [u.id, u.name])], def: '' }] : []),
    ],
    search: { id: 'q', placeholder: 'Buscar por nome, e-mail, telefone ou documento' },
    state: { page: 1 },
    top: '',
    load: async L => {
      const r = await get(`/customers?page=${L.page}&archived=${L.archived}&q=${encodeURIComponent(L.q)}&kind=${L.kind}&owner=${L.owner}&city=${encodeURIComponent(L.city)}&unit=${L.unit || ''}`);
      const filtered = L.q || L.kind || L.owner || L.city || L.unit;
      const html = !r.rows.length ? (filtered ? empty('search', 'Nenhum cliente encontrado', 'Mude a busca ou os filtros para ver outros clientes.')
          : L.archived === '1' ? empty('archive', 'Nenhum cliente arquivado')
            : empty('users', 'Nenhum cliente ainda', 'Cadastre clientes para usar em tarefas, agenda, vendas e relatórios.', MG ? `<button class="btn primary" data-new>${icon('plus')}Cadastrar primeiro cliente</button>` : ''))
        : `<div class="table-wrap"><table class="t"><thead><tr><th>Nome</th><th class="hm">Contato</th><th class="hm">Cidade</th><th class="hm">Responsável</th></tr></thead><tbody>
        ${r.rows.map(c => `<tr class="click" data-id="${c.id}" tabindex="0"><td><b style="font-weight:550">${esc(c.name)}</b>${c.kind === 'pj' ? ' <span class="badge">PJ</span>' : ''}<div class="hint">${esc(c.unit || '')}</div></td><td class="sub hm">${esc(c.email || '')}${c.email && c.phone ? '<br>' : ''}${esc(c.phone || '')}</td><td class="sub hm">${c.city ? esc(c.city + (c.state ? '/' + c.state : '')) : '—'}${c.district ? `<div class="hint">${esc(c.district)}</div>` : ''}</td><td class="sub hm">${esc(c.owner || '—')}</td></tr>`).join('')}
        </tbody></table></div>${r.pages > 1 ? `<div class="pager"><span>Página ${r.page} de ${r.pages}</span><button class="btn secondary sm" data-pg="-1" ${r.page <= 1 ? 'disabled' : ''}>Anterior</button><button class="btn secondary sm" data-pg="1" ${r.page >= r.pages ? 'disabled' : ''}>Próxima</button></div>` : ''}`;
      return { html, rows: r.rows, info: [[L.archived === '1' ? 'Clientes arquivados' : 'Clientes na lista', r.total], ['Com e-mail nesta página', r.rows.filter(c => c.email).length], ['Com telefone nesta página', r.rows.filter(c => c.phone).length]] };
    },
    actions: MG ? [
      { label: 'Trocar responsável', icon: 'user', run: async ids => {
        const owner = await new Promise(res => {
          const m = modal({ title: 'Trocar responsável', body: `<form id="ow" class="form-grid"><label class="field full"><span>Responsável por ${ids.length} cliente${ids.length > 1 ? 's' : ''}</span><select class="select" name="o">${opts([['', 'Sem responsável'], ...ms.map(x => [x.id, x.name])], '')}</select></label></form>`,
            actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="ow">Salvar</button>' });
          let ok = false; $('#ow', m.el).onsubmit = ev => { ev.preventDefault(); ok = true; const v = ev.target.o.value; m.close(); res(v); };
          m.el.addEventListener('close', () => { if (!ok) res(null); });
        });
        if (owner === null) return false;
        return bulk(ids, 'owner', { owner_user_id: owner || null });
      } },
      { label: 'Arquivar', icon: 'archive', tone: 'danger', when: c => !c.archived_at, confirm: n => `${n} cliente${n > 1 ? 's saem' : ' sai'} das listas. O histórico e os vínculos são preservados e dá para restaurar depois.`, run: ids => bulk(ids, 'archive') },
      { label: 'Restaurar', icon: 'rotate-ccw', when: c => !!c.archived_at, run: ids => bulk(ids, 'restore') },
        bulkDelete('customer', 'cliente'),
    ] : [],
    tools: [
      { label: 'Exportar CSV da página', icon: 'download', run: () => { const rs = LV.rows(); if (!rs.length) return toast('Nada para exportar', { tone: 'error' }); downloadCsv(`clientes-${new Date().toISOString().slice(0, 10)}.csv`, ['Nome', 'Tipo', 'E-mail', 'Telefone', 'Cidade', 'UF', 'Bairro', 'Responsável', 'Unidade'], rs.map(c => [c.name, c.kind === 'pj' ? 'PJ' : 'PF', c.email, c.phone, c.city, c.state, c.district, c.owner, c.unit])); } },
      { label: 'Imprimir lista', icon: 'printer', run: () => printList('Clientes', $('#list', root)) },
    ],
  });
  const show = () => {
    if (LV) LV.destroy();
    const fresh = document.createElement('div'); fresh.id = 'list'; $('#list', root).replaceWith(fresh);
    root.querySelectorAll('[data-cdtab]').forEach(b => b.classList.toggle('on', b.dataset.cdtab === st.tab));
    history.replaceState(null, '', `#/${route.path}${st.tab === 'clientes' ? '' : '?aba=' + st.tab}`);
    acts();
    LV = st.tab === 'vendedores' ? sellersPanel(fresh) : st.tab === 'produtos' ? productsPanel(fresh, app) : mountClientes();
    return LV;
  };
  root.addEventListener('click', e => {
    const tb = e.target.closest('[data-cdtab]'); if (tb) { if (tb.dataset.cdtab !== st.tab) { st.tab = tb.dataset.cdtab; const r = show(); if (st.tab === 'clientes') r.reload(); } return; }
    if (st.tab !== 'clientes') return;
    if (e.target.closest('#new,[data-new]')) return openCustomerForm(app);
    const pg = e.target.closest('[data-pg]'); if (pg) { LV.S.page += Number(pg.dataset.pg); return LV.reload(); }
    const tr = e.target.closest('tr[data-id]'); if (tr) openCustomerForm(app, tr.dataset.id);
  });
  root.addEventListener('keydown', e => { if (st.tab !== 'clientes') return; const tr = e.target.closest('tr[data-id]'); if (tr && e.key === 'Enter' && !e.target.closest('.lv-ck')) openCustomerForm(app, tr.dataset.id); });
  const onData = () => LV && LV.reload({ keep: true }); window.addEventListener('bout:data', onData);
  show(); if (st.tab === 'clientes') await LV.reload();
  if (query.get('novo') && MG) openCustomerForm(app);
  if (query.get('id')) openCustomerForm(app, query.get('id'));
  return () => { window.removeEventListener('bout:data', onData); if (LV) LV.destroy(); };
}
