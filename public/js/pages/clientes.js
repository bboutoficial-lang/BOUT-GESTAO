// Clientes: cadastro único compartilhado entre módulos.
import { get, post, put } from '../api.js';
import { $, esc, icon, empty, errorBox, skeleton, drawer, toast, toastError, busy, opts, fmtDateFull, STATUS, confirmDialog } from '../ui.js';
import { addressFields, bindAddressForm } from '../cep.js';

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
    footer: editable ? `${id ? `<button class="btn danger-ghost" id="arch" type="button">${icon('archive')}${c.archived_at ? 'Restaurar' : 'Arquivar'}</button>` : ''}<span class="grow"></span><button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="custF" id="cs">Salvar</button>` : '<button class="btn secondary" data-close>Fechar</button>' });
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
  const ab = $('#arch', d.el);
  if (ab) ab.onclick = async () => {
    if (!c.archived_at && !(await confirmDialog({ title: 'Arquivar cliente?', message: 'O cliente sai das listas, mas o histórico e os vínculos são preservados. Você pode restaurar depois.', confirm: 'Arquivar' }))) return;
    try { await post(`/customers/${id}/archive`, { restore: !!c.archived_at }); d.close(); toast(c.archived_at ? 'Cliente restaurado' : 'Cliente arquivado'); changed(onSaved); }
    catch (x) { toastError(x); }
  };
}

export default async function render({ root, query, app, route }) {
  const { can } = app;
  let page = 1, q = '', archived = false, timer;
  root.innerHTML = `<div class="ph"><div><h2>${esc(app.label(route))}</h2><p>Cadastro único usado por todos os módulos.</p></div>
    <div class="actions">${can('customers.manage') ? `<button class="btn primary" id="new">${icon('plus')}Novo cliente</button>` : ''}</div></div>
    <div class="toolbar"><input class="input" type="search" id="q" placeholder="Buscar por nome, e-mail, telefone ou documento" aria-label="Buscar clientes"><div class="seg"><button data-a="0" class="on">Ativos</button><button data-a="1">Arquivados</button></div></div>
    <div id="list">${skeleton(6)}</div>`;
  async function load() {
    const box = $('#list', root);
    try {
      const r = await get(`/customers?page=${page}&archived=${archived ? 1 : 0}&q=${encodeURIComponent(q)}`);
      if (!r.rows.length) {
        box.innerHTML = q ? empty('search', 'Nenhum cliente encontrado', `Nada corresponde a “${esc(q)}”.`)
          : archived ? empty('archive', 'Nenhum cliente arquivado')
            : empty('users', 'Nenhum cliente ainda', 'Cadastre clientes para usar em tarefas, agenda, vendas e relatórios.', can('customers.manage') ? `<button class="btn primary" data-new>${icon('plus')}Cadastrar primeiro cliente</button>` : '');
        return;
      }
      box.innerHTML = `<div class="table-wrap"><table class="t"><thead><tr><th>Nome</th><th class="hm">Contato</th><th class="hm">Cidade</th><th class="hm">Responsável</th></tr></thead><tbody>
        ${r.rows.map(c => `<tr class="click" data-id="${c.id}" tabindex="0"><td><b style="font-weight:550">${esc(c.name)}</b>${c.kind === 'pj' ? ' <span class="badge">PJ</span>' : ''}<div class="hint">${esc(c.unit || '')}</div></td><td class="sub hm">${esc(c.email || '')}${c.email && c.phone ? '<br>' : ''}${esc(c.phone || '')}</td><td class="sub hm">${c.city ? esc(c.city + (c.state ? '/' + c.state : '')) : '—'}${c.district ? `<div class="hint">${esc(c.district)}</div>` : ''}</td><td class="sub hm">${esc(c.owner || '—')}</td></tr>`).join('')}
        </tbody></table></div>${r.pages > 1 ? `<div class="pager"><span>${r.total} clientes · página ${r.page} de ${r.pages}</span><button class="btn secondary sm" data-pg="-1" ${r.page <= 1 ? 'disabled' : ''}>Anterior</button><button class="btn secondary sm" data-pg="1" ${r.page >= r.pages ? 'disabled' : ''}>Próxima</button></div>` : `<div class="pager">${r.total} cliente${r.total > 1 ? 's' : ''}</div>`}`;
    } catch (e) { box.innerHTML = errorBox(e); $('[data-retry]', box).onclick = load; }
  }
  root.addEventListener('click', e => {
    if (e.target.closest('#new,[data-new]')) openCustomerForm(app);
    const tr = e.target.closest('tr[data-id]'); if (tr) openCustomerForm(app, tr.dataset.id);
    const pg = e.target.closest('[data-pg]'); if (pg) { page += Number(pg.dataset.pg); load(); }
    const a = e.target.closest('[data-a]'); if (a) { archived = a.dataset.a === '1'; page = 1; root.querySelectorAll('[data-a]').forEach(b => b.classList.toggle('on', b === a)); load(); }
  });
  root.addEventListener('keydown', e => { const tr = e.target.closest('tr[data-id]'); if (tr && e.key === 'Enter') openCustomerForm(app, tr.dataset.id); });
  $('#q', root).oninput = e => { clearTimeout(timer); timer = setTimeout(() => { q = e.target.value.trim(); page = 1; load(); }, 250); };
  const onData = () => load(); window.addEventListener('bout:data', onData);
  await load();
  if (query.get('novo') && can('customers.manage')) openCustomerForm(app);
  if (query.get('id')) openCustomerForm(app, query.get('id'));
  return () => window.removeEventListener('bout:data', onData);
}
