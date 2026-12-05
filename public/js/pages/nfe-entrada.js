// Estoque · NF de entrada: importar o XML da NF-e do fornecedor, conferir cada item (ligar a um produto, cadastrar novo
// ou ignorar) e dar entrada no estoque com o custo da nota; opcionalmente as duplicatas viram contas a pagar.
import { get, post, put } from '../api.js';
import { listView, printList } from '../listview.js';
import { $, $$, esc, icon, empty, drawer, modal, toast, toastError, busy, opts, badge, fmtDateFull, fmtDateTime, confirmDialog } from '../ui.js';

const brl = c => (c === null || c === undefined ? '—' : (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
const qty = (q, u = '') => `${(q / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 3 })}${u ? ' ' + u : ''}`;
const fmtDoc = s => (!s ? '' : s.length === 14 ? s.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') : s.length === 11 ? s.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4') : s);
const readText = file => new Promise((res, rej) => { if (file.size > 2 * 1024 * 1024) return rej(new Error(`${file.name}: maior que 2 MB`)); const r = new FileReader(); r.onerror = () => rej(new Error('Não foi possível ler o arquivo')); r.onload = () => res(String(r.result)); r.readAsText(file); });
const TONE = { pending: 'warning', received: 'success', canceled: 'neutral' };
const BY = { supplier_code: 'código do fornecedor', barcode: 'código de barras', sku: 'SKU', manual: 'escolhido' };

export function nfeEntryPanel(box, S, onChanged) {
  box.innerHTML = '<div id="lvb"></div>';
  const host = $('#lvb', box), st = { status: 'pending' };
  const LV = listView(host, {
    filters: [{ id: 'status', label: 'Situação', type: 'radio', options: [['pending', 'Aguardando entrada'], ['received', 'Entrada feita'], ['canceled', 'Canceladas'], ['all', 'Todas']], def: 'pending' }],
    search: { id: 'q', placeholder: 'Fornecedor, CNPJ ou nº da NF' },
    state: st,
    top: S.can.purchase ? `<button class="btn primary sm" id="nfeImp">${icon('upload')}Importar XML da NF</button>` : '',
    load: async L => {
      const all = (await get('/stock/nfe')).rows, q = (L.q || '').trim().toLowerCase();
      const rows = all.filter(r => (L.status === 'all' || r.status === L.status) && (!q || `${r.supplier_name} ${r.supplier_doc} ${r.number}`.toLowerCase().includes(q)));
      const html = rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>NF</th><th>Fornecedor</th><th class="hm">Emissão</th><th class="r hm">Itens</th><th class="r">Total</th><th>Situação</th></tr></thead><tbody>
        ${rows.map(r => `<tr class="click" data-nfe="${r.id}" tabindex="0"><td class="num" style="white-space:nowrap">${esc(r.number)}${r.series ? `<div class="hint">série ${esc(r.series)}</div>` : ''}</td><td>${esc(r.supplier_name || '—')}<div class="hint">${fmtDoc(r.supplier_doc)}</div></td>
          <td class="sub hm">${r.issue_date ? fmtDateFull(r.issue_date) : '—'}</td><td class="r num hm">${r.items}${r.status === 'pending' && r.unmatched ? ` <span class="dn">(${r.unmatched} sem produto)</span>` : ''}</td><td class="r num">${brl(r.total_cents)}</td>
          <td>${badge(r.status_label, TONE[r.status])}${r.payables_created ? ' ' + badge('A pagar lançado', 'success') : ''}</td></tr>`).join('')}</tbody></table></div>`
        : empty('receipt', all.length ? 'Nenhuma NF aqui' : 'Nenhuma NF de entrada ainda', all.length ? 'Mude a situação ou a busca.' : 'Importe o XML que o fornecedor enviou: os itens entram no estoque com o custo da nota.', S.can.purchase && !all.length ? `<button class="btn primary" id="nfeImp2">${icon('upload')}Importar XML da NF</button>` : '');
      return { html, rows: [], info: [['Aguardando entrada', all.filter(r => r.status === 'pending').length], ['Valor aguardando', brl(all.filter(r => r.status === 'pending').reduce((a, r) => a + r.total_cents, 0))], ['Entradas feitas', all.filter(r => r.status === 'received').length]] };
    },
    tools: [{ label: 'Imprimir lista', icon: 'printer', run: () => printList('NF de entrada', host) }],
  });
  host.addEventListener('click', e => {
    if (e.target.closest('#nfeImp, #nfeImp2')) return openImport(S, id => { LV.reload(); if (id) openEntry(S, id, () => { LV.reload(); onChanged && onChanged(); }); });
    const tr = e.target.closest('[data-nfe]'); if (tr) openEntry(S, tr.dataset.nfe, () => { LV.reload(); onChanged && onChanged(); });
  });
  host.addEventListener('keydown', e => { const tr = e.key === 'Enter' && e.target.closest('[data-nfe]'); if (tr) tr.click(); });
  LV.reload();
  return LV;
}

function openImport(S, onDone) {
  const units = S.units_list || [];
  const m = modal({ title: 'Importar NF de entrada', body: `<div class="stack">
      <label class="fin-drop">${icon('upload')}<span>Escolha o XML da NF-e do fornecedor (um ou vários). Os itens vêm com quantidade e custo; você confere e dá entrada.</span><input type="file" id="neX" hidden accept=".xml,text/xml,application/xml" multiple></label>
      ${units.length > 1 ? `<label class="field"><span>Entrada na unidade</span><select class="select" id="neU">${opts(units.map(u => [u.id, u.name]), units[0].id)}</select></label>` : ''}
      <div id="neL"></div></div>`, actions: '<button class="btn secondary" data-close>Fechar</button>' });
  $('#neX', m.el).onchange = async e => {
    const L = $('#neL', m.el), out = []; let first = null, ok = 0; L.innerHTML = '<p class="hint">Lendo…</p>';
    for (const file of [...e.target.files].slice(0, 20)) {
      try { const r = await post('/stock/nfe', { xml: await readText(file), unit_id: $('#neU', m.el) ? $('#neU', m.el).value : null }); first = first || r.id; ok++; out.push(`<div class="callout">${icon(r.already ? 'info' : 'check')}<span><b>${esc(file.name)}</b>: ${r.already ? 'esta NF já estava importada' : 'importada'}</span></div>`); }
      catch (x) { out.push(`<div class="callout warning">${icon('alert-triangle')}<span><b>${esc(file.name)}</b>: ${esc(x.message)}</span></div>`); }
    }
    L.innerHTML = out.join('');
    if (ok === 1 && out.length === 1) { m.close(); onDone(first); } else if (ok) { toast(`${ok} NF importada${ok > 1 ? 's' : ''}`, { tone: 'success' }); onDone(null); }
  };
}

function pickProduct(desc) {
  return new Promise(res => {
    let done = false;
    const m = modal({ title: 'Ligar a um produto', body: `<p class="hint" style="margin:0 0 8px">Item da NF: <b>${esc(desc)}</b></p><input class="input" type="search" id="ppQ" placeholder="Nome, SKU ou código de barras" autocomplete="off"><div id="ppL" class="stack" style="margin-top:8px;max-height:50vh;overflow:auto"></div>`,
      actions: '<button class="btn secondary" data-close>Cancelar</button>' });
    const L = $('#ppL', m.el), q = $('#ppQ', m.el); let tm = null;
    const load = async () => {
      try { const r = await get(`/stock/products?q=${encodeURIComponent(q.value.trim())}&page=1&archived=0`);
        L.innerHTML = r.rows.length ? r.rows.slice(0, 30).map(p => `<button type="button" class="btn ghost" data-pp="${p.id}" style="justify-content:flex-start;text-align:left;width:100%"><span><b style="font-weight:550">${esc(p.name)}</b><span class="hint"> · ${esc(p.sku)}${p.barcode ? ' · ' + esc(p.barcode) : ''} · saldo ${qty(p.available_m, p.unit)}</span></span></button>`).join('') : '<p class="hint">Nenhum produto encontrado.</p>';
      } catch (x) { L.innerHTML = `<p class="dn">${esc(x.message)}</p>`; }
    };
    q.value = desc.split(/\s+/)[0] || ''; q.oninput = () => { clearTimeout(tm); tm = setTimeout(load, 250); }; load(); q.focus(); q.select();
    L.onclick = e => { const b = e.target.closest('[data-pp]'); if (b) { done = true; m.close(); res(b.dataset.pp); } };
    m.el.addEventListener('close', () => { if (!done) res(null); });
  });
}

export async function openEntry(S, id, onChanged) {
  let e;
  try { e = await get(`/stock/nfe/${id}`); } catch (x) { return toastError(x); }
  const units = S.units_list || [];
  const d = drawer({ title: `NF de entrada nº ${e.number}`, body: '<div id="neB"></div>', footer: '<div id="neF" class="row" style="gap:8px;justify-content:flex-end;flex-wrap:wrap;width:100%"></div>' });
  const B = $('#neB', d.el), F = $('#neF', d.el);
  const draw = () => {
    const pend = e.status === 'pending' && S.can.purchase && S.can.manage;
    const sum = e.items.filter(i => i.action !== 'ignore').reduce((a, i) => a + i.total_cents, 0);
    B.innerHTML = `<div class="stack">
      <div class="row" style="justify-content:space-between;gap:8px;flex-wrap:wrap"><div><b>${esc(e.supplier_name || '—')}</b> <span class="hint">· ${fmtDoc(e.supplier_doc)}</span>
        <div class="hint">NF ${esc(e.number)}${e.series ? ' série ' + esc(e.series) : ''} · emitida em ${e.issue_date ? fmtDateFull(e.issue_date) : '—'}${e.unit_name && units.length > 1 ? ' · ' + esc(e.unit_name) : ''}</div></div>
        <div style="text-align:right">${badge(e.status_label, TONE[e.status])}<div class="num" style="font-weight:600;margin-top:4px">${brl(e.total_cents)}</div></div></div>
      ${e.status === 'received' ? `<div class="callout success">${icon('check')}<span>Entrada feita em ${fmtDateTime(e.received_at)}.${e.payables_created ? ` ${e.payables_created} conta${e.payables_created > 1 ? 's' : ''} a pagar lançada${e.payables_created > 1 ? 's' : ''}.` : ''}</span></div>` : ''}
      ${e.status === 'canceled' ? `<div class="callout">${icon('x')}<span>Cancelada: ${esc(e.cancel_reason || '')}</span></div>` : ''}
      ${pend && e.unmatched ? `<div class="callout warning">${icon('alert-triangle')}<span>${e.unmatched}  sem produto: ligue a um produto, cadastre ou ignore.</span></div>` : ''}
      <div class="table-wrap"><table class="t"><thead><tr><th>Item da NF</th><th class="r">Total</th><th>No estoque</th></tr></thead><tbody>
      ${e.items.map(i => `<tr${i.action === 'ignore' ? ' class="muted-row"' : ''}><td><b style="font-weight:550">${esc(i.description)}</b><div class="hint"><b class="num">${qty(i.qty_m, i.unit)} × ${brl(i.unit_cost_cents)}</b>${i.supplier_code ? ' · cód. ' + esc(i.supplier_code) : ''}${i.ean ? ' · EAN ' + esc(i.ean) : ''}</div></td>
        <td class="r num" style="white-space:nowrap">${brl(i.total_cents)}</td>
        <td>${i.action === 'ignore' ? '<span class="hint">Ignorado (não entra)</span>' : i.action === 'create' && !i.product_id ? '<span>Cadastrar produto novo</span>' : i.product_id ? `${esc(i.product_name)}<div class="hint">${esc(i.product_sku)}${i.match_by ? ' · ' + BY[i.match_by] : ''}</div>` : '<span class="dn">Sem produto</span>'}
          ${pend ? `<div><select class="select sm" data-act="${i.id}" style="width:auto;margin-top:4px">${opts([['link', i.product_id && i.action === 'link' ? 'Ligado a produto' : 'Ligar a produto…'], ['create', 'Cadastrar novo'], ['ignore', 'Ignorar']], i.action === 'link' && !i.product_id ? '' : i.action)}${i.action === 'link' && !i.product_id ? '<option value="" selected>Escolha…</option>' : ''}</select>${i.action === 'link' && i.product_id ? ` <button class="btn ghost sm" data-chg="${i.id}">Trocar</button>` : ''}</div>` : ''}</td></tr>`).join('')}
      </tbody></table></div>
      <p class="hint" style="margin:0">Entra no estoque: ${brl(sum)} em produtos${e.items.some(i => i.action === 'ignore') ? ' (itens ignorados não entram)' : ''}. O custo de cada item é o da nota, já com desconto, e atualiza o custo médio.</p>
      ${pend ? `<div class="form-grid">
        ${units.length > 1 ? `<label class="field"><span>Entrada na unidade</span><select class="select" id="neU">${opts(units.map(u => [u.id, u.name]), e.unit_id)}</select></label>` : ''}
        ${e.finance ? `<label class="field full row" style="gap:8px;align-items:center"><input type="checkbox" id="neP" ${e.payables_created ? '' : 'checked'}><span>Lançar em contas a pagar ${e.dups.length ? `(${e.dups.length} duplicata${e.dups.length > 1 ? 's' : ''}: ${e.dups.map(x => `${fmtDateFull(x.due_date)} ${brl(x.amount_cents)}`).join(' · ')})` : '(a NF não traz duplicatas: informe o vencimento)'}</span></label>
          <label class="field"><span>Categoria da despesa</span><select class="select" id="neC">${opts([['', 'Sem categoria'], ...e.categories.map(c => [c.id, c.name])], (e.categories.find(c => /fornecedor|compra|mercadoria|peça|estoque/i.test(c.name)) || {}).id || '')}</select></label>
          ${e.dups.length ? '' : '<label class="field"><span>Vencimento</span><input class="input" type="date" id="neD"></label>'}` : ''}</div>` : ''}</div>`;
    F.innerHTML = pend ? `<button class="btn danger-ghost" id="neX">Cancelar NF</button><span class="grow"></span><button class="btn secondary" data-close>Fechar</button><button class="btn primary" id="neGo">${icon('check')}Dar entrada no estoque</button>` : '<button class="btn secondary" data-close>Fechar</button>';
    $$('[data-close]', F).forEach(b => b.onclick = () => d.close());
    const setItem = async (item, body) => { try { e = await put(`/stock/nfe/${e.id}/items/${item}`, body); draw(); } catch (x) { toastError(x); draw(); } };
    $$('[data-act]', B).forEach(s => s.onchange = async () => {
      const it = e.items.find(i => i.id === s.dataset.act);
      if (s.value === 'link') { const pid = await pickProduct(it.description); if (pid) setItem(it.id, { action: 'link', product_id: pid }); else draw(); }
      else if (s.value) setItem(it.id, { action: s.value });
    });
    $$('[data-chg]', B).forEach(b => b.onclick = async () => { const it = e.items.find(i => i.id === b.dataset.chg), pid = await pickProduct(it.description); if (pid) setItem(it.id, { action: 'link', product_id: pid }); });
    if (!pend) return;
    $('#neX', F).onclick = async () => {
      const mm = modal({ title: 'Cancelar NF de entrada', size: 'sm', body: '<form id="ncF" class="form-grid"><label class="field full"><span>Motivo</span><input class="input" name="reason" maxlength="300" required placeholder="Ex.: nota devolvida ao fornecedor"></label><p class="hint full" style="margin:0">Nada entra no estoque. A NF fica no histórico como cancelada.</p></form>',
        actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn danger" form="ncF">Cancelar NF</button>' });
      $('#ncF', mm.el).onsubmit = async ev => { ev.preventDefault(); try { await post(`/stock/nfe/${e.id}/cancel`, { reason: ev.target.reason.value }); mm.close(); d.close(); toast('NF cancelada', { tone: 'success' }); onChanged && onChanged(); } catch (x) { toastError(x); } };
    };
    $('#neGo', F).onclick = async () => {
      if (e.unmatched) return toastError(new Error('Há itens sem produto: ligue, cadastre ou ignore'));
      const pay = !!($('#neP', B) && $('#neP', B).checked), due = $('#neD', B) ? $('#neD', B).value : null;
      if (pay && !e.dups.length && !due) return toastError(new Error('Informe o vencimento da conta a pagar'));
      const nNew = e.items.filter(i => i.action === 'create').length, nIn = e.items.filter(i => i.action !== 'ignore').length;
      if (!(await confirmDialog({ title: 'Dar entrada no estoque?', message: `${nIn}  entra${nIn > 1 ? 'm' : ''} no estoque com o custo da nota${nNew ? `; ${nNew} produto${nNew > 1 ? 's' : ''} novo${nNew > 1 ? 's' : ''} será${nNew > 1 ? 'ão' : ''} cadastrado${nNew > 1 ? 's' : ''} (sem preço de venda: defina depois)` : ''}${pay ? '; as duplicatas viram contas a pagar' : ''}. A entrada fica no histórico e não pode ser desfeita (para devolver, use uma saída).`, confirm: 'Dar entrada' }))) return;
      const btn = $('#neGo', F); busy(btn, true);
      try {
        const r = await post(`/stock/nfe/${e.id}/receive`, { unit_id: $('#neU', B) ? $('#neU', B).value : null, payables: pay, category_id: $('#neC', B) ? $('#neC', B).value || null : null, due_date: due });
        e = r; draw(); onChanged && onChanged();
        toast(`Entrada feita: ${r.moved} ${r.created ? `, ${r.created} produto${r.created === 1 ? '' : 's'} novo${r.created === 1 ? '' : 's'}` : ''}${r.payables ? `, ${r.payables.created} conta${r.payables.created === 1 ? '' : 's'} a pagar` : ''}`, { tone: 'success' });
      } catch (x) { toastError(x); busy(btn, false); }
    };
  };
  draw();
}
