// BOUT Fiscal: notas fiscais (NF-e, NFC-e e NFS-e) emitidas pela Focus NFe com a conta da própria empresa.
// Lista no padrão (filtros, seleção, barra lateral), emissão a partir da venda do PDV, da OS ou avulsa, e configuração
// (token colado pelo usuário, emitente e padrões fiscais). Homologação é o ambiente padrão: notas sem valor fiscal.
import { get, post, put } from '../api.js';
import { $, $$, esc, icon, empty, errorBox, skeleton, drawer, modal, toast, toastError, busy, opts, badge, fmtDateFull, fmtDateTime, confirmDialog } from '../ui.js';
import { listView, downloadCsv, printList } from '../listview.js';

const brl = c => (c === null || c === undefined ? '—' : (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
const TONE = { processing: 'warning', authorized: 'success', error: 'destructive', canceled: 'neutral' };
const day = n => new Date(Date.now() - 3 * 36e5 + n * 864e5).toISOString().slice(0, 10);
const fmtDoc = s => (!s ? '' : s.length === 14 ? s.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') : s.length === 11 ? s.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4') : s);
function parseMoney(v) {
  let s = String(v ?? '').replace(/[R$\s]/g, '').trim(); if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.'); else if ((s.match(/\./g) || []).length > 1) s = s.replace(/\./g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return NaN; const [i, d = ''] = s.split('.'); return Number(i) * 100 + Number((d + '00').slice(0, 2));
}
const qtyM = v => { const n = Number(String(v ?? '').replace(',', '.')); return Number.isFinite(n) && n > 0 ? Math.round(n * 1000) : NaN; };
const moneyVal = c => (c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 });
let SET = null;

/* ---------- arquivos ---------- */
async function openFile(id, type, event) {
  try {
    const r = await get(`/fiscal/notes/${id}/file?type=${type}${event ? `&event=${event}` : ''}`);
    if (r.url) { window.open(r.url, '_blank', 'noopener'); return; }
    const bin = Uint8Array.from(atob(r.data), ch => ch.charCodeAt(0)), url = URL.createObjectURL(new Blob([bin], { type: r.mime }));
    if (/pdf|html/.test(r.mime)) { const w = window.open(url, '_blank', 'noopener'); if (!w) toast('Permita pop-ups para abrir o arquivo', { tone: 'error' }); }
    else { const a = document.createElement('a'); a.href = url; a.download = r.name; document.body.appendChild(a); a.click(); a.remove(); }
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (x) { toastError(x); }
}

/* ---------- detalhe da nota ---------- */
export async function openNote(id, onChange) {
  let n; try { n = await get('/fiscal/notes/' + id); } catch (x) { return toastError(x); }
  const title = `${n.kind_label}${n.number ? ` nº ${n.number}` : ''}`;
  const field = (l, v) => (v ? `<div><span class="hint">${l}</span><div style="word-break:break-all">${v}</div></div>` : '');
  const d = drawer({ title, body: `<div class="chips" style="margin-bottom:12px">${badge(n.status_label, TONE[n.status])}${badge(n.env_label, n.environment === 'producao' ? 'accent' : 'neutral')}${badge(n.origin_label || n.origin_name, 'neutral')}</div>
    ${n.message ? `<div class="callout ${n.status === 'error' ? 'warning' : ''}" style="margin-bottom:14px">${icon(n.status === 'error' ? 'alert-triangle' : 'info')}<span>${esc(n.message)}</span></div>` : ''}
    ${n.environment === 'homologacao' ? `<p class="hint" style="margin:0 0 12px">Homologação: nota de teste, sem valor fiscal.</p>` : ''}
    <div class="form-grid" style="gap:12px;margin-bottom:16px">
      ${field('Valor', `<b>${brl(n.total_cents)}</b>`)}${field('Série', esc(n.series || ''))}
      ${field('Destinatário', esc(n.recipient_name || 'Consumidor não identificado') + (n.recipient_doc ? `<div class="hint">${fmtDoc(n.recipient_doc)}</div>` : ''))}
      ${field('Emitida em', fmtDateTime(n.created_at))}${field('Autorizada em', n.authorized_at ? fmtDateTime(n.authorized_at) : '')}${field('Cancelada em', n.canceled_at ? fmtDateTime(n.canceled_at) : '')}
      ${n.access_key ? `<div class="full">${field('Chave de acesso', esc(n.access_key))}</div>` : ''}${field('Código de verificação', esc(n.verification_code || ''))}
      ${n.cancel_reason ? `<div class="full">${field('Motivo do cancelamento', esc(n.cancel_reason))}</div>` : ''}
    </div>
    ${n.items.length ? `<h4 style="margin:0 0 6px">Itens</h4><div class="table-wrap"><table class="t"><thead><tr><th>Descrição</th><th class="r">Qtd.</th><th class="r">Valor</th></tr></thead><tbody>
      ${n.items.map(i => `<tr><td style="white-space:pre-line">${esc(i.description || '')}${i.ncm ? `<div class="hint">NCM ${esc(i.ncm)} · CFOP ${esc(i.cfop || '')}</div>` : i.code ? `<div class="hint">Serviço ${esc(i.code)}</div>` : ''}</td><td class="r num">${esc(String(i.qty ?? '').replace('.', ','))} ${esc(i.unit || '')}</td><td class="r num">${brl(Math.round((i.total || 0) * 100))}</td></tr>`).join('')}</tbody></table></div>` : ''}
    <h4 style="margin:16px 0 6px">Histórico</h4><div>${n.events.map(e => `<div style="padding:8px 0;border-bottom:1px solid var(--border)"><b style="font-weight:550">${esc(e.status || '')}</b> <span class="hint">· ${fmtDateTime(e.created_at)}${e.author ? ' · ' + esc(e.author) : ''}</span>
      ${e.text ? `<div class="hint" style="white-space:pre-line">${esc(e.text)}</div>` : ''}${e.kind === 'cce' ? `<div class="chips" style="margin-top:6px">${e.has_xml ? `<button class="btn secondary sm" data-cce="${e.id}|cce_xml">${icon('download')}XML</button>` : ''}${e.has_pdf ? `<button class="btn secondary sm" data-cce="${e.id}|cce_pdf">${icon('file-text')}PDF</button>` : ''}</div>` : ''}</div>`).join('')}</div>`,
    footer: `<button class="btn secondary sm" id="nRf">${icon('rotate-ccw')}Atualizar</button>
      ${n.files.xml ? `<button class="btn secondary sm" data-file="xml">${icon('download')}XML</button>` : ''}
      ${n.files.pdf ? `<button class="btn secondary sm" data-file="pdf">${icon('file-text')}${n.kind === 'nfse' ? 'DANFSe' : n.kind === 'nfce' ? 'DANFCe' : 'DANFE'}</button>` : ''}
      ${n.files.cancel ? `<button class="btn secondary sm" data-file="cancel">${icon('download')}XML do cancelamento</button>` : ''}
      ${n.public_url ? `<a class="btn secondary sm" href="${esc(n.public_url)}" target="_blank" rel="noopener">${icon('external-link')}Consultar</a>` : ''}
      <span class="grow"></span>
      ${n.can_retry && n.can_emit ? `<button class="btn primary sm" id="nRt">${icon('rotate-ccw')}Emitir de novo</button>` : ''}
      ${n.can_cce && n.can_emit ? `<button class="btn secondary sm" id="nCc">${icon('edit')}Carta de correção</button>` : ''}
      ${n.can_cancel && n.can_cancel_perm ? `<button class="btn danger-ghost sm" id="nCn">${icon('x')}Cancelar nota</button>` : ''}` });
  const el = d.el || document.querySelector('.drawer-wrap:last-child');
  const done = () => { onChange && onChange(); if (d.close) d.close(); else el.querySelector('[data-close]').click(); };
  const reopen = () => { done(); openNote(id, onChange); };
  $$('[data-file]', el).forEach(b => b.onclick = () => openFile(id, b.dataset.file));
  $$('[data-cce]', el).forEach(b => b.onclick = () => { const [ev, t] = b.dataset.cce.split('|'); openFile(id, t, ev); });
  $('#nRf', el).onclick = async e => { busy(e.currentTarget, true); try { const r = await post(`/fiscal/notes/${id}/refresh`); toast(`Situação: ${r.status_label}`, { tone: r.status === 'error' ? 'error' : 'success' }); reopen(); } catch (x) { toastError(x); busy(e.currentTarget, false); } };
  const rt = $('#nRt', el); if (rt) rt.onclick = async e => { busy(e.currentTarget, true); try { const r = await post(`/fiscal/notes/${id}/retry`); afterEmit(r, onChange); done(); } catch (x) { toastError(x); busy(e.currentTarget, false); } };
  const cc = $('#nCc', el); if (cc) cc.onclick = () => textAsk('Carta de correção', 'Descreva a correção (15 a 1000 caracteres). Não corrige valores, impostos, destinatário nem datas.', 1000, 'Enviar carta de correção', async t => { await post(`/fiscal/notes/${id}/cce`, { correcao: t }); toast('Carta de correção registrada', { tone: 'success' }); reopen(); });
  const cn = $('#nCn', el); if (cn) cn.onclick = () => textAsk('Cancelar nota', `${n.kind === 'nfce' ? 'A NFC-e só pode ser cancelada até 30 minutos depois de autorizada. ' : n.kind === 'nfe' ? 'A NF-e pode ser cancelada em até 24 horas na maioria dos estados. ' : ''}Escreva o motivo (15 a 255 caracteres). O cancelamento não pode ser desfeito.`, 255, 'Cancelar nota', async t => { const r = await post(`/fiscal/notes/${id}/cancel`, { justificativa: t }); toast(r.status === 'canceled' ? 'Nota cancelada' : 'Cancelamento enviado', { tone: 'success' }); reopen(); }, 'danger');
}
function textAsk(title, hint, max, label, run, tone = 'primary') {
  modal({ title, body: `<p class="hint" style="margin-top:0">${esc(hint)}</p><textarea class="textarea" id="tA" rows="4" maxlength="${max}"></textarea><div class="hint" id="tN" style="text-align:right">0/${max}</div>`,
    actions: `<button class="btn secondary" data-close>Voltar</button><button class="btn ${tone}" id="tOk">${esc(label)}</button>`,
    onMount: (el, close) => {
      const ta = $('#tA', el); ta.oninput = () => { $('#tN', el).textContent = `${ta.value.length}/${max}`; }; ta.focus();
      $('#tOk', el).onclick = async e => { if (ta.value.trim().length < 15) return toastError(new Error('Escreva ao menos 15 caracteres')); busy(e.currentTarget, true); try { await run(ta.value.trim()); close(); } catch (x) { toastError(x); busy(e.currentTarget, false); } };
    } });
}
function afterEmit(r, onChange) {
  if (r.status === 'authorized') toast(`${r.kind_label}${r.number ? ` nº ${r.number}` : ''} autorizada`, { tone: 'success' });
  else if (r.status === 'error') { toast(`${r.kind_label} com erro: ${r.message || 'confira os dados'}`, { tone: 'error', timeout: 10000 }); }
  else {
    toast(`${r.kind_label} enviada. A situação atualiza em instantes.`, { tone: 'success' });
    // NF-e e NFS-e são processadas depois: confere algumas vezes enquanto a pessoa está na tela
    [4000, 12000, 30000].forEach(ms => setTimeout(async () => { try { const x = await post(`/fiscal/notes/${r.id}/refresh`); if (x.status !== 'processing') { onChange && onChange(); if (ms) toast(`${x.kind_label}${x.number ? ` nº ${x.number}` : ''}: ${x.status_label}`, { tone: x.status === 'error' ? 'error' : 'success' }); } } catch (_) { /* tenta na próxima */ } }, ms));
  }
  onChange && onChange();
}

/* ---------- emitir ---------- */
export async function openEmit(preset = {}, onDone) {
  let S = SET; if (!S) { try { S = SET = await get('/fiscal/setup'); } catch (x) { return toastError(x); } }
  const st = { kind: preset.kind || 'nfce', source: preset.origin || null, origin_id: preset.origin_id || null, customer: preset.customer_id || null, lines: preset.lines || [], q: '' };
  const d = drawer({ title: 'Emitir nota fiscal', body: `<div class="seg" id="eK" style="margin-bottom:12px">${Object.entries(S.enums.kinds).map(([k, t]) => `<button data-k="${k}">${t}</button>`).join('')}</div>
    <p class="hint" id="eH" style="margin:0 0 10px"></p><div id="eW"></div><div class="seg" id="eS" style="margin:6px 0 12px"></div><div id="eB"></div>`,
    footer: `<span class="hint" id="eT"></span><span class="grow"></span><button class="btn primary" id="eGo">Emitir</button>` });
  const el = d.el || document.querySelector('.drawer-wrap:last-child'), close = () => (d.close ? d.close() : el.querySelector('[data-close]').click());
  const SRC = { nfce: [['pdv', 'Venda do PDV'], ['manual', 'Produtos (avulsa)']], nfe: [['pdv', 'Venda do PDV'], ['manual', 'Produtos (avulsa)']], nfse: [['os', 'Ordem de serviço'], ['manual', 'Serviço avulso']] };
  const total = () => st.lines.reduce((a, l) => a + Math.round(l.qty_m * l.price_cents / 1000), 0);
  function paint() {
    $$('#eK [data-k]', el).forEach(b => b.classList.toggle('on', b.dataset.k === st.kind));
    $('#eH', el).textContent = S.enums.kind_hint[st.kind];
    const miss = S.ready[st.kind];
    $('#eW', el).innerHTML = (S.environment === 'homologacao' ? `<div class="callout" style="margin-bottom:10px">${icon('info')}<span>Ambiente de <b>homologação</b>: a nota é de teste e não tem valor fiscal.</span></div>` : '')
      + (miss.length ? `<div class="callout warning" style="margin-bottom:10px">${icon('alert-triangle')}<span>Para emitir ${S.enums.kinds[st.kind]}, complete em <b>Configurar</b>: ${esc(miss.join(', '))}.</span></div>` : '');
    if (!SRC[st.kind].some(s => s[0] === st.source)) { st.source = SRC[st.kind][0][0]; st.origin_id = null; }
    $('#eS', el).innerHTML = SRC[st.kind].map(([k, t]) => `<button data-s="${k}" class="${k === st.source ? 'on' : ''}">${t}</button>`).join('');
    $$('#eS [data-s]', el).forEach(b => b.onclick = () => { st.source = b.dataset.s; st.origin_id = null; paint(); });
    $('#eGo', el).textContent = `Emitir ${S.enums.kinds[st.kind]}`; $('#eGo', el).disabled = !!miss.length;
    body();
  }
  $$('#eK [data-k]', el).forEach(b => b.onclick = () => { st.kind = b.dataset.k; paint(); });

  async function body() {
    const box = $('#eB', el), T = $('#eT', el); T.textContent = '';
    if (st.source === 'pdv' || st.source === 'os') {
      box.innerHTML = `<input class="input" type="search" id="eQ" placeholder="${st.source === 'pdv' ? 'Buscar venda por nº ou cliente' : 'Buscar OS por nº, cliente ou título'}" value="${esc(st.q)}" style="margin-bottom:8px"><div id="eL">${skeleton(4)}</div>`;
      const load = async () => {
        let r; try { r = await get(`/fiscal/sources?type=${st.source}&q=${encodeURIComponent(st.q)}`); } catch (x) { $('#eL', box).innerHTML = errorBox(x, false); return; }
        const used = x => (st.source === 'pdv' ? String(x.notes || '').split(',').includes(st.kind) : !!x.has_note);
        $('#eL', box).innerHTML = r.rows.length ? `<div class="list">${r.rows.map(x => `<label class="check" style="padding:8px 4px;border-bottom:1px solid var(--border);${used(x) ? 'opacity:.55' : ''}"><input type="radio" name="eO" value="${x.id}" ${x.id === st.origin_id ? 'checked' : ''} ${used(x) ? 'disabled' : ''}>
          <span style="flex:1"><b style="font-weight:550">${st.source === 'pdv' ? `Venda nº ${x.number}` : `OS nº ${x.number} · ${esc(x.title)}`}</b><span class="hint"> · ${esc(x.customer || 'Consumidor')} · ${fmtDateFull((x.created_at || x.updated_at).slice(0, 10))}${used(x) ? ' · já tem nota' : ''}</span></span>
          <span class="num">${brl(st.source === 'pdv' ? x.total_cents : x.services_cents)}</span></label>`).join('')}</div>`
          : empty(st.source === 'pdv' ? 'scan-barcode' : 'wrench', st.source === 'pdv' ? 'Nenhuma venda nos últimos 90 dias' : 'Nenhuma OS concluída ou entregue', st.q ? 'Tente outra busca.' : '');
        $$('[name="eO"]', box).forEach(i => i.onchange = () => { st.origin_id = i.value; });
      };
      let tm; $('#eQ', box).oninput = e => { clearTimeout(tm); tm = setTimeout(() => { st.q = e.target.value.trim(); load(); }, 300); };
      return load();
    }
    // avulsa
    const custHtml = `<label class="field full"><span>Cliente${st.kind === 'nfce' ? ' (opcional)' : ' *'}</span><div style="display:flex;gap:8px"><input class="input" type="search" id="cQ" placeholder="Buscar cliente por nome ou CPF/CNPJ"><select class="select" id="cS" style="max-width:55%"><option value="">${st.kind === 'nfce' ? 'Consumidor não identificado' : 'Escolha o cliente'}</option></select></div>
      <span class="hint" id="cH"></span></label>`;
    if (st.kind === 'nfse') {
      box.innerHTML = `<div class="form-grid">${custHtml}<label class="field full"><span>Descrição do serviço *</span><textarea class="textarea" id="sD" rows="5" maxlength="2000" placeholder="O que foi feito, período, referência…"></textarea></label>
        <label class="field"><span>Valor *</span><input class="input" id="sV" inputmode="decimal" placeholder="R$ 0,00"></label></div>`;
      $('#sV', box).oninput = e => { const v = parseMoney(e.target.value); T.textContent = Number.isNaN(v) || v === null ? '' : `Total ${brl(v)}`; };
    } else {
      box.innerHTML = `<div class="form-grid">${custHtml}
        <label class="field full"><span>Adicionar produto</span><input class="input" type="search" id="pQ" placeholder="Buscar produto por nome, SKU ou código de barras"></label><div class="full" id="pR"></div>
        <div class="full" id="pL"></div>
        <label class="field"><span>Desconto</span><input class="input" id="pD" inputmode="decimal" placeholder="R$ 0,00"></label>
        <label class="field"><span>Forma de pagamento</span><select class="select" id="pP">${opts(Object.entries(S.enums.pays), 'pix')}</select></label>
        ${st.kind === 'nfe' ? `<label class="field"><span>Como foi a venda</span><select class="select" id="pPr">${opts(Object.entries(S.enums.presenca), S.defaults.presenca)}</select></label>` : ''}</div>`;
      const lines = () => {
        $('#pL', box).innerHTML = st.lines.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Produto</th><th class="r">Qtd.</th><th class="r">Preço</th><th></th></tr></thead><tbody>${st.lines.map((l, i) => `<tr><td>${esc(l.name)}${l.ncm ? '' : `<div class="hint dn">${icon('alert-triangle')} sem NCM</div>`}</td>
          <td class="r"><input class="input" style="width:80px;text-align:right" data-lq="${i}" value="${String(l.qty_m / 1000).replace('.', ',')}" inputmode="decimal"></td><td class="r"><input class="input" style="width:110px;text-align:right" data-lp="${i}" value="${moneyVal(l.price_cents)}" inputmode="decimal"></td>
          <td><button class="icon-btn" data-lx="${i}" aria-label="Tirar ${esc(l.name)}">${icon('x')}</button></td></tr>`).join('')}</tbody></table></div>` : '<p class="hint" style="margin:0">Nenhum produto ainda.</p>';
        $$('[data-lq]', box).forEach(i => i.onchange = () => { const v = qtyM(i.value); if (Number.isNaN(v)) { toastError(new Error('Quantidade inválida')); i.value = String(st.lines[i.dataset.lq].qty_m / 1000).replace('.', ','); return; } st.lines[i.dataset.lq].qty_m = v; sum(); });
        $$('[data-lp]', box).forEach(i => i.onchange = () => { const v = parseMoney(i.value); if (Number.isNaN(v) || v === null) { toastError(new Error('Preço inválido')); return; } st.lines[i.dataset.lp].price_cents = v; sum(); });
        $$('[data-lx]', box).forEach(b => b.onclick = () => { st.lines.splice(Number(b.dataset.lx), 1); lines(); });
        sum();
      };
      const sum = () => { const dsc = parseMoney($('#pD', box).value) || 0; T.textContent = st.lines.length ? `Total ${brl(Math.max(0, total() - (Number.isNaN(dsc) ? 0 : dsc)))}` : ''; };
      $('#pD', box).oninput = sum;
      let pt; $('#pQ', box).oninput = e => { clearTimeout(pt); pt = setTimeout(async () => {
        const q = e.target.value.trim(), R = $('#pR', box); if (!q) { R.innerHTML = ''; return; }
        try { const r = await get(`/fiscal/sources?type=products&q=${encodeURIComponent(q)}`);
          R.innerHTML = r.rows.length ? `<div class="list">${r.rows.slice(0, 8).map(p => `<a href="javascript:void 0" data-add="${p.id}"><span class="t1">${esc(p.name)} <span class="hint">· ${esc(p.sku)}${p.ncm ? '' : ' · sem NCM'}</span></span><span class="num">${brl(p.price_cents || 0)}</span></a>`).join('')}</div>` : '<p class="hint">Nenhum produto encontrado.</p>';
          $$('[data-add]', R).forEach(a => a.onclick = () => { const p = r.rows.find(x => x.id === a.dataset.add); st.lines.push({ product_id: p.id, name: p.name, ncm: p.ncm, qty_m: 1000, price_cents: p.price_cents || 0 }); R.innerHTML = ''; $('#pQ', box).value = ''; lines(); });
        } catch (x) { R.innerHTML = errorBox(x, false); }
      }, 300); };
      lines();
    }
    // clientes
    const fillCust = async q => {
      try { const r = await get(`/fiscal/sources?type=customers&q=${encodeURIComponent(q || '')}`), sel = $('#cS', box), cur = st.customer;
        sel.innerHTML = `<option value="">${st.kind === 'nfce' ? 'Consumidor não identificado' : 'Escolha o cliente'}</option>` + r.rows.map(c => `<option value="${c.id}" ${c.id === cur ? 'selected' : ''}>${esc(c.name)}${c.document ? ' · ' + esc(fmtDoc(c.document)) : ''}</option>`).join('');
        const hint = () => { const c = r.rows.find(x => x.id === sel.value); $('#cH', box).textContent = !c ? '' : !c.document ? 'Este cliente não tem CPF/CNPJ cadastrado.' : st.kind === 'nfe' && !(c.street && c.zip) ? 'NF-e precisa do endereço completo do cliente.' : ''; };
        sel.onchange = () => { st.customer = sel.value || null; hint(); }; hint();
      } catch (x) { toastError(x); }
    };
    let ct; $('#cQ', box).oninput = e => { clearTimeout(ct); ct = setTimeout(() => fillCust(e.target.value.trim()), 300); };
    fillCust('');
  }

  $('#eGo', el).onclick = async e => {
    const b = { kind: st.kind, origin: st.source === 'manual' ? 'manual' : st.source };
    if (b.origin !== 'manual') { if (!st.origin_id) return toastError(new Error(st.source === 'pdv' ? 'Escolha a venda' : 'Escolha a OS')); b.origin_id = st.origin_id; }
    else {
      b.customer_id = st.customer;
      if (st.kind === 'nfse') { const v = parseMoney($('#sV', el).value); if (!v || Number.isNaN(v)) return toastError(new Error('Informe o valor do serviço')); b.value_cents = v; b.description = $('#sD', el).value; }
      else {
        if (!st.lines.length) return toastError(new Error('Inclua ao menos um produto'));
        const dsc = parseMoney($('#pD', el).value); if (Number.isNaN(dsc)) return toastError(new Error('Desconto inválido'));
        Object.assign(b, { items: st.lines.map(l => ({ product_id: l.product_id, qty_m: l.qty_m, price_cents: l.price_cents })), discount_cents: dsc || 0, payment: $('#pP', el).value });
        const pr = $('#pPr', el); if (pr) b.presenca = pr.value;
      }
    }
    const btn = e.currentTarget; busy(btn, true);
    try { const r = await post('/fiscal/notes', b); close(); afterEmit(r, onDone); if (r.status === 'error') openNote(r.id, onDone); }
    catch (x) { toastError(x); busy(btn, false); }
  };
  paint();
}

/* ---------- página ---------- */
// Lista de notas (também usada no PDV como "Notas fiscais de saída")
export async function notesPanel(box) {
  const S = SET = await get('/fiscal/setup'); let LV = null; const reload = () => LV && LV.reload({ keep: true });
  const anyReady = ['nfe', 'nfce', 'nfse'].some(k => !S.ready[k].length);
  box.innerHTML = `${S.environment === 'homologacao' ? `<div class="callout" style="margin-bottom:14px">${icon('info')}<span>Ambiente de <b>homologação</b>: as notas são de teste e não têm valor fiscal.${S.can.settings ? ' Troque para produção em Configurar quando os testes estiverem certos.' : ''}</span></div>` : ''}
    ${!anyReady ? `<div class="callout warning" style="margin-bottom:14px">${icon('alert-triangle')}<span>Para emitir, conecte a Focus NFe e complete os dados do emitente${S.can.settings ? ' em <b>Configurar</b>' : ' (peça a quem administra a empresa)'}.</span></div>` : ''}<div id="fsl"></div>`;
  LV = listView($('#fsl', box), {
    filters: [
      { id: 'status', label: 'Situação', type: 'radio', options: [['', 'Todas'], ...Object.entries(S.enums.statuses)], def: '' },
      { id: 'kind', label: 'Tipo', type: 'select', options: [['', 'Todos os tipos'], ...Object.entries(S.enums.kinds)], def: '' },
      { id: 'origin', label: 'Origem', type: 'select', options: [['', 'Todas as origens'], ...Object.entries(S.enums.origins)], def: '' },
      { id: 'env', label: 'Ambiente', type: 'select', options: [['', 'Os dois ambientes'], ['producao', 'Produção'], ['homologacao', 'Homologação']], def: '' },
    ],
    search: { id: 'q', placeholder: 'Nº, destinatário, CPF/CNPJ, chave ou origem' },
    period: { from: 'from', to: 'to', label: 'Emitidas', defFrom: day(-30), defTo: day(0) },
    state: { page: 1 },
    amount: n => (n.status === 'authorized' ? n.total_cents : 0),
    load: async L => {
      const p = new URLSearchParams({ page: L.page || 1 }); for (const k of ['status', 'kind', 'origin', 'env', 'q', 'from', 'to']) if (L[k]) p.set(k, L[k]);
      const r = await get('/fiscal/notes?' + p), t = r.totals, filt = L.q || L.status || L.kind || L.origin || L.env;
      const html = r.rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Nota</th><th>Destinatário</th><th>Situação</th><th class="r">Valor</th></tr></thead><tbody>
        ${r.rows.map(n => `<tr class="click" data-id="${n.id}" tabindex="0"><td><b style="font-weight:550">${n.kind_label}${n.number ? ` nº ${esc(n.number)}` : ''}</b><div class="hint">${fmtDateTime(n.created_at)}${n.environment === 'homologacao' ? ' · homologação' : ''}</div></td>
          <td>${esc(n.recipient_name || 'Consumidor não identificado')}<div class="hint">${esc(n.origin_label || 'Avulsa')}</div></td>
          <td>${badge(n.status_label, TONE[n.status])}${n.status === 'error' && n.message ? `<div class="hint dn" style="max-width:320px;white-space:normal">${esc(n.message.slice(0, 140))}</div>` : ''}</td>
          <td class="r num">${brl(n.total_cents)}</td></tr>`).join('')}</tbody></table></div>
        ${r.pages > 1 ? `<div class="pager"><span>Página ${r.page} de ${r.pages}</span><button class="btn secondary sm" data-pg="-1" ${r.page <= 1 ? 'disabled' : ''}>Anterior</button><button class="btn secondary sm" data-pg="1" ${r.page >= r.pages ? 'disabled' : ''}>Próxima</button></div>` : ''}`
        : empty('receipt', filt ? 'Nenhuma nota com esses filtros' : 'Nenhuma nota neste período', S.can.emit ? 'Emita a partir de uma venda do PDV, de uma ordem de serviço ou avulsa.' : '', S.can.emit && !filt ? `<button class="btn primary" id="fE2">${icon('plus')}Emitir nota</button>` : '');
      return { html, rows: r.rows, info: [['Notas', t.count], ['Autorizadas', `${t.authorized} · ${brl(t.authorized_cents)}`], ['Em processamento', t.processing], ['Com erro', t.errors], ['Canceladas', t.canceled]] };
    },
    actions: [{ label: 'Atualizar situação', icon: 'rotate-ccw', when: n => n.status !== 'canceled', run: async ids => {
      const r = await post('/fiscal/notes/bulk', { ids, action: 'refresh' });
      return `${r.done} nota${r.done === 1 ? '' : 's'} conferida${r.done === 1 ? '' : 's'}${r.skipped.length ? ` · ${r.skipped.length} sem resposta (${r.skipped[0].reason})` : ''}`;
    } }],
    tools: [
      { label: 'Exportar CSV da página', icon: 'download', run: () => { const rs = LV.rows(); if (!rs.length) return toast('Nada para exportar', { tone: 'error' }); downloadCsv(`notas-fiscais-${day(0)}.csv`, ['Tipo', 'Número', 'Série', 'Emitida em', 'Ambiente', 'Destinatário', 'Origem', 'Situação', 'Valor'], rs.map(n => [n.kind_label, n.number, n.series, fmtDateTime(n.created_at), n.environment === 'producao' ? 'Produção' : 'Homologação', n.recipient_name, n.origin_label || 'Avulsa', n.status_label, moneyVal(n.total_cents)])); } },
      { label: 'Imprimir lista', icon: 'printer', run: () => printList('Notas fiscais', $('#fsl', box)) },
    ],
  });
  const lvEl = $('#fsl', box);
  lvEl.addEventListener('click', e => {
    const pg = e.target.closest('[data-pg]'); if (pg) { LV.S.page = Math.max(1, (LV.S.page || 1) + Number(pg.dataset.pg)); LV.reload({ keep: true }); return; }
    if (e.target.closest('#fE2')) { openEmit({}, reload); return; }
    const tr = e.target.closest('tr[data-id]'); if (tr && !e.target.closest('input,button,label')) openNote(tr.dataset.id, reload);
  });
  lvEl.addEventListener('keydown', e => { const tr = e.target.closest('tr[data-id]'); if (tr && e.key === 'Enter') openNote(tr.dataset.id, reload); });
  await LV.reload();
  return LV;
}

export default async function render({ root, query, app, route }) {
  let S; try { S = SET = await get('/fiscal/setup'); } catch (e) { root.innerHTML = errorBox(e, false); return; }
  const TABS = [['notas', 'Notas fiscais', 'receipt'], ...(S.can.settings ? [['configurar', 'Configurar', 'settings']] : [])];
  const st = { tab: TABS.some(t => t[0] === query.get('aba')) ? query.get('aba') : 'notas' };
  root.innerHTML = `<div class="ph"><div><h2>${esc(app.label(route))}</h2><p>NF-e, NFC-e e NFS-e pela Focus NFe, com a conta e o certificado da sua empresa.</p></div>
    <div class="actions">${S.can.emit ? `<button class="btn primary" id="fE">${icon('plus')}Emitir nota</button>` : ''}</div></div>
    <div class="seg fin-tabs" style="margin-bottom:18px">${TABS.map(([k, t, ic]) => `<button data-tab="${k}">${icon(ic)}${t}</button>`).join('')}</div><div id="fsB">${skeleton(6)}</div>`;
  const box = $('#fsB', root); let LV = null;
  async function show() {
    $$('[data-tab]', root).forEach(b => b.classList.toggle('on', b.dataset.tab === st.tab));
    history.replaceState(null, '', `#/${route.path}?aba=${st.tab}`);
    if (LV) { LV.destroy(); LV = null; }
    try { S = SET = await get('/fiscal/setup'); await ({ notas, configurar })[st.tab](); } catch (e) { box.innerHTML = errorBox(e); const r = $('[data-retry]', box); if (r) r.onclick = show; }
  }
  const reload = () => (LV ? LV.reload({ keep: true }) : show());
  $$('[data-tab]', root).forEach(b => b.onclick = () => { st.tab = b.dataset.tab; show(); });
  const fE = $('#fE', root); if (fE) fE.onclick = () => openEmit({}, reload);
  // Atalho vindo do PDV ou da OS: #/fiscal?emitir=pdv:<id>:nfce
  const pre = query.get('emitir'); if (pre && S.can.emit) { const [origin, id, kind] = pre.split(':');
    if (['pdv', 'os'].includes(origin) && id) setTimeout(() => openEmit({ origin, origin_id: id, kind: kind || (origin === 'os' ? 'nfse' : 'nfce') }, reload), 50);
    // pedido de balcão das autopeças: abre a nota avulsa com os produtos entregues
    if (origin === 'balcao' && id) get(`/fiscal/sources?type=parts&id=${encodeURIComponent(id)}`).then(r => openEmit({ origin: 'manual', kind: kind === 'nfe' ? 'nfe' : 'nfce', customer_id: r.customer_id, lines: r.lines.map(l => ({ product_id: l.product_id, name: l.name, ncm: l.ncm, qty_m: l.qty_m, price_cents: l.price_cents })) }, reload)).catch(toastError); }

  async function notas() { LV = await notesPanel(box); }
  async function configurar() {
    const E = S.emitter, Df = S.defaults, en = S.enums, sug = S.suggest || {};
    const tokRow = env => { const t = S.tokens[env]; return `<div class="card" style="padding:14px;display:flex;flex-direction:column;gap:8px">
      <div style="display:flex;align-items:center;gap:8px"><b style="font-weight:600">${env === 'producao' ? 'Produção' : 'Homologação'}</b>${t.saved ? badge(`Conectado · final ${esc(t.hint || '')}`, 'success') : badge('Não conectado', 'neutral')}${S.environment === env ? badge('Em uso', 'accent') : ''}</div>
      <span class="hint">${env === 'producao' ? 'Token de produção da empresa no painel da Focus NFe. Notas emitidas aqui têm valor fiscal.' : 'Token de homologação da empresa no painel da Focus NFe, para testar sem valor fiscal.'}${t.verified_at ? ` Conferido em ${fmtDateTime(t.verified_at)}.` : ''}</span>
      <div style="display:flex;gap:8px;flex-wrap:wrap"><input class="input" type="password" autocomplete="off" data-tk="${env}" placeholder="${t.saved ? 'Colar um token novo para trocar' : 'Cole aqui o token'}" style="flex:1 1 220px">
        <button class="btn secondary" data-tks="${env}">${icon('check')}Conferir e salvar</button>${t.saved ? `<button class="btn ghost" data-tkr="${env}">Desconectar</button>` : ''}</div></div>`; };
    const fld = (name, label, val, extra = '') => `<label class="field"><span>${label}</span><input class="input" name="${name}" value="${esc(val ?? '')}" ${extra}></label>`;
    const sel = (name, label, list, val) => `<label class="field"><span>${label}</span><select class="select" name="${name}">${opts(list, val)}</select></label>`;
    const ready = k => (S.ready[k].length ? `<li>${icon('alert-triangle')}<b>${en.kinds[k]}</b>: falta ${esc(S.ready[k].join(', '))}</li>` : `<li>${icon('check')}<b>${en.kinds[k]}</b>: pronta para emitir</li>`);
    box.innerHTML = `<div class="callout accent" style="margin-bottom:16px">${icon('info')}<span>Como funciona: crie a conta da empresa na <b>Focus NFe</b> (emissor autorizado), envie lá o <b>certificado digital A1</b> e, para NFC-e, o <b>CSC</b> da SEFAZ. Depois cole aqui o token da empresa. A Focus NFe cobra o plano dela à parte. Confirme CFOP, CSOSN/CST e alíquotas com o seu contador.</span></div>
      <ul class="hint" style="list-style:none;padding:0;margin:0 0 16px;display:flex;gap:16px;flex-wrap:wrap">${['nfce', 'nfe', 'nfse'].map(ready).join('')}</ul>
      <h3 style="margin:0 0 10px">Conexão com a Focus NFe</h3>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:12px;margin-bottom:22px">${tokRow('homologacao')}${tokRow('producao')}</div>
      <form id="fsF" novalidate>
        <h3 style="margin:0 0 10px">Ambiente</h3>
        <div class="lv-opts" style="display:flex;gap:18px;flex-wrap:wrap;margin-bottom:22px">${Object.entries(en.envs).map(([k, t]) => `<label class="check"><input type="radio" name="environment" value="${k}" ${S.environment === k ? 'checked' : ''}>${esc(t)}</label>`).join('')}</div>
        <h3 style="margin:0 0 10px">Emitente</h3>
        <div class="form-grid" style="margin-bottom:22px">
          ${fld('cnpj', 'CNPJ *', fmtDoc(E.cnpj || sug.cnpj || ''), 'inputmode="numeric"')}${fld('razao_social', 'Razão social', E.razao_social || sug.razao_social || '', 'maxlength="120"')}
          ${fld('nome_fantasia', 'Nome fantasia', E.nome_fantasia, 'maxlength="120"')}${sel('regime', 'Regime tributário *', [['', 'Escolha'], ...Object.entries(en.regimes)], E.regime)}
          ${fld('ie', 'Inscrição estadual (NF-e e NFC-e)', E.ie, 'placeholder="Só números ou ISENTO"')}${fld('im', 'Inscrição municipal (NFS-e)', E.im)}
          ${fld('cep', 'CEP', E.cep ? E.cep.replace(/^(\d{5})(\d{3})$/, '$1-$2') : '', 'inputmode="numeric" id="fCep"')}${fld('logradouro', 'Rua', E.logradouro)}
          ${fld('numero', 'Número', E.numero)}${fld('complemento', 'Complemento', E.complemento)}${fld('bairro', 'Bairro', E.bairro)}${fld('municipio', 'Município', E.municipio)}
          ${sel('uf', 'UF *', [['', '—'], ...en.uf.map(u => [u, u])], E.uf)}${fld('codigo_municipio', 'Código IBGE do município (NFS-e)', E.codigo_municipio, 'inputmode="numeric" maxlength="7" placeholder="Preenchido pelo CEP"')}
          ${fld('telefone', 'Telefone', E.telefone, 'inputmode="tel"')}
        </div>
        <h3 style="margin:0 0 10px">Padrões da NF-e e da NFC-e</h3>
        <div class="form-grid" style="margin-bottom:22px">
          ${fld('natureza_operacao', 'Natureza da operação (NF-e)', Df.natureza_operacao, 'maxlength="60"')}${sel('presenca', 'Como costuma vender (NF-e)', Object.entries(en.presenca), Df.presenca)}
          ${fld('cfop_dentro', 'CFOP dentro do estado', Df.cfop_dentro, 'inputmode="numeric" maxlength="4"')}${fld('cfop_fora', 'CFOP para outro estado', Df.cfop_fora, 'inputmode="numeric" maxlength="4"')}
          ${sel('icms_sn', 'CSOSN (Simples Nacional)', Object.entries(en.icms_sn), Df.icms_sn)}${sel('icms_normal', 'CST do ICMS (regime normal)', Object.entries(en.icms_normal), Df.icms_normal)}
          ${fld('icms_aliquota', 'Alíquota de ICMS % (regime normal, CST 00)', Df.icms_aliquota ?? '', 'inputmode="decimal"')}${sel('icms_origem', 'Origem padrão da mercadoria', Object.entries(en.origem), String(Df.icms_origem))}
          ${sel('pis_cst', 'CST do PIS', Object.entries(en.piscofins), Df.pis_cst)}${sel('cofins_cst', 'CST da COFINS', Object.entries(en.piscofins), Df.cofins_cst)}
        </div>
        <h3 style="margin:0 0 10px">Padrões da NFS-e</h3>
        <div class="form-grid" style="margin-bottom:18px">
          ${fld('item_lista_servico', 'Item da lista de serviços (LC 116) *', Df.item_lista_servico, 'placeholder="Ex.: 14.01"')}${fld('codigo_tributario_municipio', 'Código de tributação do município', Df.codigo_tributario_municipio)}
          ${fld('aliquota_iss', 'Alíquota do ISS %', Df.aliquota_iss ?? '', 'inputmode="decimal" placeholder="Ex.: 2"')}${fld('codigo_cnae', 'CNAE (se a prefeitura pedir)', Df.codigo_cnae, 'inputmode="numeric" maxlength="7"')}
          ${sel('natureza_nfse', 'Natureza da operação', Object.entries(en.nat_nfse), Df.natureza_nfse)}
          <label class="check" style="align-self:end"><input type="checkbox" name="iss_retido" ${Df.iss_retido ? 'checked' : ''}> ISS retido pelo tomador</label>
        </div>
        <div style="display:flex;justify-content:flex-end"><button class="btn primary" id="fsSv">Salvar configuração</button></div>
      </form>`;
    // token: o usuário cola; o servidor confere na Focus antes de guardar
    $$('[data-tks]', box).forEach(b => b.onclick = async () => {
      const env = b.dataset.tks, inp = $(`[data-tk="${env}"]`, box), v = inp.value.trim(); if (!v) return toastError(new Error('Cole o token da Focus NFe'));
      busy(b, true); try { await post('/fiscal/token', { environment: env, token: v }); inp.value = ''; toast('Token conferido na Focus NFe e salvo', { tone: 'success' }); show(); } catch (x) { toastError(x); busy(b, false); }
    });
    $$('[data-tkr]', box).forEach(b => b.onclick = async () => {
      const env = b.dataset.tkr; if (!(await confirmDialog({ title: 'Desconectar a Focus NFe', message: `O token de ${env === 'producao' ? 'produção' : 'homologação'} será apagado do BOUT. As notas já emitidas continuam na lista.`, confirm: 'Desconectar', tone: 'danger' }))) return;
      try { await post('/fiscal/token/remove', { environment: env }); toast('Desconectado'); show(); } catch (x) { toastError(x); }
    });
    const f = $('#fsF', box);
    $('#fCep', box).onchange = async e => {
      const z = e.target.value.replace(/\D/g, ''); if (z.length !== 8) return;
      try { const a = await get('/cep/' + z); if (a.street && !f.logradouro.value) f.logradouro.value = a.street; if (a.district && !f.bairro.value) f.bairro.value = a.district; if (a.city) f.municipio.value = a.city; if (a.state) f.uf.value = a.state; if (a.ibge) f.codigo_municipio.value = a.ibge; }
      catch (x) { toastError(x); }
    };
    $('#fsSv', box).onclick = async ev => {
      ev.preventDefault();
      const v = n => f[n].value, env = f.querySelector('[name="environment"]:checked').value;
      const b = { environment: env,
        emitter: Object.fromEntries(['cnpj', 'razao_social', 'nome_fantasia', 'regime', 'ie', 'im', 'cep', 'logradouro', 'numero', 'complemento', 'bairro', 'municipio', 'uf', 'codigo_municipio', 'telefone'].map(k => [k, v(k)])),
        defaults: { ...Object.fromEntries(['natureza_operacao', 'presenca', 'cfop_dentro', 'cfop_fora', 'icms_sn', 'icms_normal', 'icms_aliquota', 'icms_origem', 'pis_cst', 'cofins_cst', 'item_lista_servico', 'codigo_tributario_municipio', 'aliquota_iss', 'codigo_cnae', 'natureza_nfse'].map(k => [k, v(k)])), iss_retido: f.iss_retido.checked } };
      if (env === 'producao' && S.environment !== 'producao') {
        if (!S.tokens.producao.saved) return toastError(new Error('Conecte o token de produção antes de trocar o ambiente'));
        if (!(await confirmDialog({ title: 'Emitir em produção', message: 'A partir de agora as notas emitidas têm valor fiscal e vão para a SEFAZ e a prefeitura de verdade. Confirme que os testes em homologação deram certo.', confirm: 'Usar produção' }))) return;
        b.confirm_production = true;
      }
      const btn = ev.currentTarget; busy(btn, true);
      try { await put('/fiscal/settings', b); toast('Configuração fiscal salva', { tone: 'success' }); show(); } catch (x) { toastError(x); busy(btn, false); }
    };
  }
  show();
  return () => { if (LV) LV.destroy(); };
}
