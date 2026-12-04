// Configurações: empresa, aparência, unidades, equipe, funções, segurança e auditoria.
import { get, post, put, del } from '../api.js';
import { $, esc, icon, empty, errorBox, skeleton, toast, toastError, busy, opts, modal, confirmDialog, badge, fmtDateTime, fmtRel } from '../ui.js';

const SECTIONS = [
  ['empresa', 'Empresa', 'building', 'settings.company'],
  ['aparencia', 'Aparência e identidade', 'palette', 'settings.appearance'],
  ['menu', 'Menu', 'sliders', null],
  ['unidades', 'Unidades', 'map-pin', null],
  ['equipe', 'Equipe e convites', 'users', 'team.manage'],
  ['funcoes', 'Funções e permissões', 'shield', 'roles.manage'],
  ['integracoes', 'Integrações', 'link', null],
  ['automacoes', 'Automações', 'workflow', 'automations.view'],
  ['seguranca', 'Senha e segurança', 'lock', null],
  ['plano', 'Plano e pagamentos', 'wallet', 'billing.manage'],
  ['auditoria', 'Registro de alterações', 'history', 'audit.view'],
];

export default async function render({ root, rest, app }) {
  const { can } = app;
  const list = SECTIONS.filter(s => !s[3] || can(s[3]));
  const cur = list.find(s => s[0] === rest[0]) ? rest[0] : list[0][0];
  root.innerHTML = `<div class="ph"><div><h2>Configurações</h2><p>${esc(app.S.boot.company.name)}</p></div></div>
    <div class="settings"><nav class="snav" aria-label="Seções">${list.map(([k, t, ic]) => `<a href="#/configuracoes/${k}" class="${k === cur ? 'on' : ''}" ${k === cur ? 'aria-current="page"' : ''}>${icon(ic)}${t}</a>`).join('')}</nav><div id="sec">${skeleton(4)}</div></div>`;
  const box = $('#sec', root);
  const ctx = { box, app };
  try {
    if (cur === 'aparencia') return await (await import('./aparencia.js')).default(ctx);
    if (cur === 'plano') return await (await import('./plano.js')).default(ctx);
    if (cur === 'automacoes') return await (await import('./automacoes.js')).default({ root: box, app, route: { path: 'automacoes', title: 'Automações', module: 'automations' } });
    return await ({ empresa, unidades, equipe, funcoes, seguranca, auditoria, integracoes, menu })[cur](ctx);
  } catch (e) { box.innerHTML = errorBox(e, false); }
}

const head = (t, p) => `<div class="sec-h"><h3>${t}</h3>${p ? `<p>${p}</p>` : ''}</div>`;

/* ---------- menu: ordem e favoritos (de cada pessoa) ---------- */
async function menu({ box, app }) {
  const draw = focus => {
    const L = app.nav.list(), p = app.nav.prefs();
    const pk = app.nav.pkg();
    box.innerHTML = `${head('Menu', pk ? `Seu menu já vem montado para ${esc(pk.name)}${pk.second ? ' e ' + esc(pk.second) : ''}. Mude a ordem e marque favoritos como preferir: vale só para você.` : 'Organize a ordem do menu lateral e marque seus favoritos. Vale só para você.')}
      ${p.order.length ? `<div class="row" style="margin-bottom:10px"><button class="btn" type="button" id="navReset">${icon('history')}${pk ? 'Voltar ao menu da profissão' : 'Voltar à ordem padrão'}</button></div>` : ''}
      ${L.length ? `<div class="card" style="padding:4px 16px">${L.map((r, i) => { const fav = p.favorites.includes(r.path); return `<div class="row" style="gap:8px;align-items:center;padding:8px 0;${i ? 'border-top:1px solid var(--border)' : ''}">${icon(r.icon)}<span class="grow">${esc(r.title)}</span>
        <button class="icon-btn" data-fav="${r.path}" aria-pressed="${fav}" aria-label="${fav ? 'Remover dos favoritos' : 'Adicionar aos favoritos'}: ${esc(r.title)}" title="${fav ? 'Remover dos favoritos' : 'Favoritar'}" style="${fav ? 'color:var(--primary-text)' : ''}">${icon('star')}</button>
        <button class="icon-btn" data-mv="${i}|-1" ${i === 0 ? 'disabled' : ''} aria-label="Subir ${esc(r.title)}">${icon('arrow-up')}</button>
        <button class="icon-btn" data-mv="${i}|1" ${i === L.length - 1 ? 'disabled' : ''} aria-label="Descer ${esc(r.title)}" style="transform:rotate(180deg)">${icon('arrow-up')}</button></div>`; }).join('')}</div>` : empty('grid', 'Nenhum item no menu')}
      <p class="hint" style="margin-top:10px">Módulos, Universo BOUT e Academy ficam no botão de três risquinhos no topo; Configurações e Central de ajuda, no menu do seu perfil.</p>`;
    const rs = box.querySelector('#navReset'); if (rs) rs.onclick = async () => { await app.nav.save({ ...app.nav.prefs(), order: [] }); draw(); };
    box.querySelectorAll('[data-fav]').forEach(b => b.onclick = async () => { const np = app.nav.prefs(), k = b.dataset.fav; await app.nav.save({ ...np, favorites: np.favorites.includes(k) ? np.favorites.filter(x => x !== k) : [...np.favorites, k] }); draw(`[data-fav="${k}"]`); });
    box.querySelectorAll('[data-mv]').forEach(b => b.onclick = async () => { const [i, d] = b.dataset.mv.split('|').map(Number), order = L.map(r => r.path), j = i + d; if (j < 0 || j >= order.length) return; [order[i], order[j]] = [order[j], order[i]]; await app.nav.save({ ...app.nav.prefs(), order }); draw(`[data-mv="${j}|${d}"]`); });
    const f = focus && box.querySelector(focus); if (f && !f.disabled) f.focus();
  };
  draw();
}

/* ---------- integrações: conexão direta pelo login oficial de cada serviço ---------- */
const PFS = [['mercadolivre', 'ml', 'Mercado Livre', 'ml_configured', 'shopping-bag'], ['shopee', 'shopee', 'Shopee', 'shopee_configured', 'shopping-bag'], ['amazon', 'amazon', 'Amazon', 'amazon_configured', 'shopping-bag']];
async function integracoes({ box, app }) {
  const { can, moduleActive } = app;
  const C = moduleActive('commerce') && can('commerce.view') ? await get('/commerce/setup') : null;
  const I = moduleActive('inbox') && can('inbox.view') ? await get('/inbox').catch(() => null) : null;
  const row = (ic, name, desc, status, actions = '') => `<div class="row" style="gap:12px;align-items:center;padding:12px 0;border-bottom:1px solid var(--border);flex-wrap:wrap">${icon(ic)}
    <span class="grow" style="min-width:200px"><b style="font-weight:600">${name}</b><small class="hint" style="display:block">${desc}</small></span>${status}${actions}</div>`;
  const off = mod => `${badge(mod + ' desligado', 'neutral')}<a class="btn secondary sm" href="#/modulos">Ligar em Módulos</a>`;
  const shop = ([kind, slug, label, conf, ic]) => {
    if (!C) return row(ic, label, 'Pedidos, anúncios e estoque sincronizados com o BOUT.', off('Vendas online'));
    if (!C[conf]) return row(ic, label, 'Pedidos, anúncios e estoque sincronizados com o BOUT.', badge('Aguardando liberação da BOUT', 'neutral'));
    const chs = C.channels.filter(c => c.kind === kind && !c.archived_at), ch = chs.find(c => c.integration.connected) || chs[0];
    if (ch && ch.integration.connected) return row(ic, label, `Conta ${esc(ch.integration.account || '')}${ch.integration.last_sync_at ? ` · sincronizado ${fmtRel(ch.integration.last_sync_at)}` : ''}${ch.integration.last_error ? ` · <span class="dn">${esc(ch.integration.last_error)}</span>` : ''}`,
      badge('Conectado', 'success'), `${can('commerce.manage') ? `<button class="btn secondary sm" data-isync="${ch.id}|${slug}">Sincronizar agora</button>` : ''}${can('commerce.settings') ? `<button class="btn ghost sm" data-ioff="${ch.id}|${slug}|${label}">Desconectar</button>` : ''}`);
    return row(ic, label, 'Clique em Conectar: o site abre, você entra na sua conta e autoriza. Volta pronto.', badge('Não conectado', 'warning'),
      can('commerce.settings') ? `<button class="btn primary sm" data-ion="${kind}|${slug}|${label}|${ch ? ch.id : ''}">Conectar</button>` : '');
  };
  // situação real dos canais do Atendimento (WhatsApp e Instagram Direct), com o erro do canal quando houver
  const chan = kind => (I && I.channels || []).filter(c => (c.kind || 'whatsapp') === kind);
  const chRow = (ic, name, desc, kind, ready = true) => {
    if (!I) return row(ic, name, desc, off('Atendimento'));
    const L = chan(kind), ch = L.find(c => c.status === 'active') || L[0], ok = ch && ch.status === 'active';
    if (!ok && !ready) return row(ic, name, desc, badge('Aguardando liberação da BOUT', 'neutral'));
    return row(ic, name, ok ? `${kind === 'instagram' ? 'Conta' : 'Número'} ${esc(ch.display_phone || ch.name || '')}` : ch && ch.last_error ? `<span class="dn">${esc(ch.last_error)}</span>` : desc,
      ok ? badge('Conectado', 'success') : badge(ch ? 'Com problema' : 'Não conectado', 'warning'), `<a class="btn ${ok ? 'secondary' : 'primary'} sm" href="#/atendimento?aba=configurar">${ok ? 'Gerenciar' : ch ? 'Ver o problema' : 'Conectar'}</a>`);
  };
  const wa = () => chRow('message-circle', 'WhatsApp Business', 'Conversas do WhatsApp no Atendimento do BOUT.', 'whatsapp')
    + chRow('instagram', 'Instagram Direct', 'Mensagens do Direct no Atendimento do BOUT, com o Funcionário IA.', 'instagram', !!(I && I.instagram && I.instagram.configured));
  const soon = (ic, name, desc) => row(ic, name, desc, badge('Em desenvolvimento', 'neutral'));
  box.innerHTML = `<div class="sec">${head('Integrações', 'Ligue o BOUT direto às suas contas. Você autoriza no próprio site do serviço; nenhuma senha passa pelo BOUT.')}
    <div class="card"><h3 style="font-size:15px;margin:0 0 2px">Lojas e marketplaces</h3>${PFS.map(shop).join('')}</div>
    <div class="card" style="margin-top:16px"><h3 style="font-size:15px;margin:0 0 2px">Mensagens</h3>${wa()}</div>
    <div class="card" style="margin-top:16px"><h3 style="font-size:15px;margin:0 0 2px">Próximas conexões diretas</h3>
      ${soon('megaphone', 'Publicar no Instagram e no Facebook', 'Publicar as campanhas do Marketing direto nas redes e ver os resultados.')}
      ${soon('utensils', 'iFood', 'Pedidos do iFood entrando no BOUT com baixa no estoque e no financeiro.')}
      ${soon('utensils', '99Food', 'Pedidos da 99Food entrando no BOUT.')}</div></div>`;
  box.onclick = async e => {
    const t = e.target.closest('[data-ion],[data-isync],[data-ioff]'); if (!t) return;
    if (t.dataset.ion) {
      const [kind, slug, label, chId] = t.dataset.ion.split('|'); busy(t, true);
      try { const id = chId || (await post('/commerce/channels', { kind, name: label })).id; location.href = (await post(`/commerce/channels/${id}/${slug}/connect`, {})).url; }
      catch (x) { toastError(x); busy(t, false); }
    } else if (t.dataset.isync) {
      const [id, slug] = t.dataset.isync.split('|'); busy(t, true);
      try { const r = await post(`/commerce/channels/${id}/${slug}/sync`, {}); toast(`${r.created} pedido(s) novo(s), ${r.updated} atualizado(s)`, { tone: 'success' }); integracoes({ box, app }); }
      catch (x) { toastError(x); busy(t, false); }
    } else {
      const [id, slug, label] = t.dataset.ioff.split('|');
      if (!await confirmDialog({ title: `Desconectar ${label}?`, message: 'Os pedidos já trazidos continuam no BOUT. Novos pedidos deixam de chegar até você conectar de novo.', confirm: 'Desconectar', tone: 'danger' })) return;
      try { await post(`/commerce/channels/${id}/${slug}/disconnect`, {}); toast(`${label} desconectado`, { tone: 'success' }); integracoes({ box, app }); } catch (x) { toastError(x); }
    }
  };
}

/* ---------- empresa ---------- */
async function empresa({ box, app }) {
  const [c, P] = await Promise.all([get('/company'), get('/profiles')]);
  const cur = P.current, mods = app.S.boot.modules, src = { migration: 'Perfil de antes', onboarding: 'Onboarding', change: 'Troca de perfil' };
  const modName = k => (mods.find(m => m.key === k) || {}).name || k;
  const hist = h => { const x = h.changes || {}, parts = [];
    if ((x.enabled || []).length) parts.push(`ligou ${x.enabled.map(modName).join(', ')}`);
    if (Object.keys(x.labels || {}).length) parts.push(`menu: ${Object.entries(x.labels).map(([k, v]) => `${esc(modName(k))} → ${esc(v)}`).join(', ')}`);
    if ((x.categories || []).length) parts.push(`categorias: ${x.categories.map(esc).join(', ')}`);
    return `<div class="row" style="gap:10px;padding:8px 0;border-bottom:1px solid var(--border);flex-wrap:wrap"><span class="grow" style="min-width:200px"><b style="font-weight:550">${esc(h.profile_name || h.profile_key)}</b> <span class="hint">v${h.profile_version} · ${esc(P.team_modes[h.team_mode])} · ${esc(src[h.source] || h.source)}</span>${parts.length ? `<small class="hint" style="display:block">${parts.join(' · ')}</small>` : ''}</span><span class="hint">${fmtDateTime(h.created_at)}${h.user ? ' · ' + esc(h.user) : ''}</span></div>`; };
  box.innerHTML = `<div class="sec">${head('Dados da empresa', 'Informações gerais usadas em todo o sistema.')}
    <form class="card stack" id="ef"><div class="form-grid">
      <label class="field full"><span>Nome da empresa</span><input class="input" name="name" value="${esc(c.name)}" maxlength="120" required></label>
      <label class="check full"><input type="checkbox" name="require_mfa_admins" ${c.require_mfa_admins ? 'checked' : ''}>Exigir verificação em duas etapas para proprietários e administradores</label>
    </div><div class="row"><button class="btn secondary" type="button" id="reob">${icon('rotate-ccw')}Refazer onboarding</button><button class="btn primary" style="margin-left:auto">Salvar</button></div></form>
    ${head('Perfil profissional', 'O perfil monta o menu (módulos e nomes) e os dados iniciais. Ele não muda o que cada pessoa pode fazer: isso é definido pela função de cada uma.')}
    <form class="card stack" id="pf">
      <p style="margin:0">${cur ? `Atual: <b>${esc(cur.name)}</b> ${badge('versão ' + cur.version, 'neutral')} ${badge(cur.team_label, 'accent')}${cur.latest_version > cur.version ? ` ${badge('versão ' + cur.latest_version + ' disponível', 'warning')}` : ''}` : 'Nenhum perfil escolhido ainda.'}</p>
      <div class="form-grid">
        <label class="field"><span>Perfil</span><select class="select" name="profile">${P.profiles.map(p => `<option value="${esc(p.key)}" ${cur && cur.key === p.key ? 'selected' : ''} ${p.status === 'available' ? '' : 'disabled'}>${esc(p.name)}${p.status === 'available' ? ` (v${p.version})` : ' · em desenvolvimento'}</option>`).join('')}</select></label>
        <label class="field"><span>Você trabalha</span><select class="select" name="team_mode">${opts(Object.entries(P.team_modes), cur ? cur.team_mode : 'team')}</select></label>
        <label class="check full"><input type="checkbox" name="enable_modules" checked>Ligar os módulos do perfil que estão no plano e ainda não estão ativos (nada é desligado)</label>
      </div>
      <p class="hint" id="pfInfo" style="margin:0"></p>
      ${P.can.manage ? '<div class="row"><button class="btn primary" style="margin-left:auto">Aplicar perfil</button></div>' : ''}</form>
    ${P.history.length ? `<div class="card" style="margin-top:16px"><h3 style="font-size:15px;margin:0 0 4px">Histórico do perfil</h3>${P.history.map(hist).join('')}</div>` : ''}</div>`;
  const pf = $('#pf', box), info = () => { const p = P.profiles.find(x => x.key === pf.profile.value); $('#pfInfo', box).innerHTML = p ? `Módulos: ${p.modules.map(m => esc(m.name)).join(', ')}${Object.keys(p.labels).length ? ` · Menu: ${Object.entries(p.labels).map(([k, v]) => `${esc(modName(k))} → ${esc(v)}`).join(', ')}` : ''}${p.income.length ? ` · Categorias de receita: ${p.income.map(esc).join(', ')}` : ''}` : ''; };
  pf.profile.onchange = info; info();
  pf.onsubmit = async e => {
    e.preventDefault(); const b = pf.querySelector('.btn.primary'), p = P.profiles.find(x => x.key === pf.profile.value);
    if (!await confirmDialog({ title: `Aplicar o perfil ${esc(p.name)}?`, message: `O menu e os dados iniciais seguem este perfil (versão ${p.version}). <b>Nenhum módulo é desligado e nenhum dado é apagado</b>; nomes do menu que você mudou à mão continuam. Dá para trocar de novo quando quiser.`, confirm: 'Aplicar' })) return;
    busy(b, true);
    try { const r = await put('/company/profile', { profile: p.key, team_mode: pf.team_mode.value, enable_modules: pf.enable_modules.checked }); toast(`Perfil ${p.name} aplicado${r.enabled.length ? ` · ${r.enabled.length} módulo(s) ligado(s)` : ''}`, { tone: 'success' }); await app.refresh(false); empresa({ box, app }); }
    catch (x) { toastError(x); busy(b, false); }
  };
  $('#ef', box).onsubmit = async e => {
    e.preventDefault(); const f = e.target, b = f.querySelector('.btn.primary'); busy(b, true);
    try { await put('/company', { name: f.name.value, require_mfa_admins: f.require_mfa_admins.checked }); toast('Dados salvos', { tone: 'success' }); await app.refresh(false); }
    catch (x) { toastError(x); } finally { busy(b, false); }
  };
  $('#reob', box).onclick = () => app.navigate('onboarding');
}

/* ---------- unidades ---------- */
async function unidades({ box, app }) {
  const manage = app.can('units.manage');
  const load = async () => {
    const L = await get('/units');
    box.innerHTML = `<div class="sec"><div class="row">${head('Unidades', 'Filiais, consultórios ou lojas da empresa.')}${manage ? `<button class="btn primary" id="nu" style="margin-left:auto">${icon('plus')}Nova unidade</button>` : ''}</div>
      <div class="table-wrap"><table class="t"><thead><tr><th>Unidade</th><th>Cidade</th><th></th></tr></thead><tbody>${L.map(u => `<tr><td><b style="font-weight:550">${esc(u.name)}</b> ${u.is_primary ? badge('Principal', 'accent') : ''}${u.archived_at ? ' ' + badge('Arquivada') : ''}</td><td class="sub">${esc(u.city || '—')}</td><td class="r">${manage ? `<button class="btn ghost sm" data-eu="${u.id}">Editar</button>` : ''}</td></tr>`).join('')}</tbody></table></div></div>`;
    const form = (u = {}) => {
      const m = modal({ title: u.id ? 'Editar unidade' : 'Nova unidade', size: 'sm', body: `<form id="uf" class="stack"><label class="field"><span>Nome</span><input class="input" name="name" value="${esc(u.name)}" required maxlength="80"></label><label class="field"><span>Cidade</span><input class="input" name="city" value="${esc(u.city)}" maxlength="80"></label>
        ${u.id && !u.is_primary ? `<label class="check"><input type="checkbox" name="archived" ${u.archived_at ? 'checked' : ''}>Arquivada (os dados são preservados)</label>` : ''}</form>`,
        actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="uf">Salvar</button>' });
      $('#uf', m.el).onsubmit = async e => {
        e.preventDefault(); const f = e.target;
        try { const body = { name: f.name.value, city: f.city.value, ...(f.archived ? { archived: f.archived.checked } : {}) }; u.id ? await put('/units/' + u.id, body) : await post('/units', body); m.close(); toast('Unidade salva', { tone: 'success' }); await app.refresh(false); load(); }
        catch (x) { toastError(x); }
      };
    };
    const nu = $('#nu', box); if (nu) nu.onclick = () => form();
    box.querySelectorAll('[data-eu]').forEach(b => b.onclick = () => form(L.find(u => u.id === b.dataset.eu)));
  };
  await load();
}

/* ---------- equipe ---------- */
async function equipe({ box, app }) {
  const me = app.S.boot.user.id;
  const load = async () => {
    const T = await get('/team');
    box.innerHTML = `<div class="sec"><div class="row">${head('Equipe', 'Cada pessoa entra com o próprio e-mail e senha.')}<button class="btn primary" id="inv" style="margin-left:auto">${icon('mail')}Convidar</button></div>
      <div class="table-wrap"><table class="t"><thead><tr><th>Pessoa</th><th>Função</th><th class="hm">Último acesso</th><th></th></tr></thead><tbody>
      ${T.members.map(m => `<tr><td><b style="font-weight:550">${esc(m.name)}</b>${m.user_id === me ? ' <span class="hint">(você)</span>' : ''}<div class="hint">${esc(m.email)}${m.mfa ? ' · 2 etapas' : ''}</div></td><td>${esc(m.role)} ${m.status === 'suspended' ? badge('Suspenso', 'warning') : ''}${m.overrides.length ? ' ' + badge(`${m.overrides.length} ajuste${m.overrides.length > 1 ? 's' : ''}`) : ''}</td><td class="sub hm">${m.last_login_at ? fmtRel(m.last_login_at) : '—'}</td><td class="r">${m.user_id !== me ? `<button class="btn ghost sm" data-m="${m.id}">Gerenciar</button>` : ''}</td></tr>`).join('')}
      </tbody></table></div>
      ${T.invites.length ? `<div class="card"><div class="card-h">${icon('mail')}<h3>Convites pendentes</h3></div><div class="list">${T.invites.map(i => `<div><span class="t1">${esc(i.email)} <span class="hint">· ${esc(i.role)} · expira ${fmtDateTime(i.expires_at)}</span></span><button class="btn danger-ghost sm" data-rv="${i.id}">Cancelar</button></div>`).join('')}</div></div>` : ''}</div>`;

    $('#inv', box).onclick = () => {
      const m = modal({ title: 'Convidar para a equipe', body: `<form id="if" class="stack"><label class="field"><span>E-mail</span><input class="input" type="email" name="email" required maxlength="160"></label><label class="field"><span>Função</span><select class="select" name="roleId">${opts(T.roles.map(r => [r.id, r.name]), (T.roles.find(r => r.key === 'sales') || {}).id)}</select></label>
        <p class="hint">${T.mail ? 'Enviaremos o convite por e-mail. Você também recebe o link para copiar.' : 'O envio de e-mails não está configurado neste servidor: copie o link gerado e envie para a pessoa.'}</p></form><div id="il"></div>`,
        actions: '<button class="btn secondary" data-close>Fechar</button><button class="btn primary" form="if" id="ib">Gerar convite</button>' });
      $('#if', m.el).onsubmit = async e => {
        e.preventDefault(); const b = $('#ib', m.el); busy(b, true);
        try {
          const r = await post('/invites', { email: e.target.email.value, roleId: e.target.roleId.value });
          $('#il', m.el).innerHTML = `<div class="stack" style="margin-top:14px"><div class="callout accent">${icon('check')}<span>${r.emailSent ? 'Convite enviado por e-mail.' : 'Convite criado. Envie o link abaixo (vale por 7 dias):'}</span></div><div class="code" id="lk">${esc(r.link)}</div><button class="btn secondary" id="cp">${icon('copy')}Copiar link</button></div>`;
          $('#cp', m.el).onclick = async () => { try { await navigator.clipboard.writeText(r.link); toast('Link copiado', { tone: 'success' }); } catch (_) { toast('Selecione o link e copie manualmente'); } };
          b.hidden = true; load();
        } catch (x) { toastError(x); busy(b, false); }
      };
    };
    box.querySelectorAll('[data-rv]').forEach(b => b.onclick = async () => { try { await del('/invites/' + b.dataset.rv); toast('Convite cancelado'); load(); } catch (x) { toastError(x); } });
    box.querySelectorAll('[data-m]').forEach(b => b.onclick = () => manage(T, T.members.find(x => x.id === b.dataset.m)));
  };

  async function manage(T, m) {
    const perms = await get('/permissions');
    const ov = Object.fromEntries(m.overrides.map(o => [o.permission_key, o.effect]));
    const groups = [...new Set(perms.map(p => p.module_name || 'Configurações'))];
    const d = modal({ title: m.name, size: 'lg', body: `<form id="mf" class="stack"><div class="form-grid">
      <label class="field"><span>Função</span><select class="select" name="roleId">${opts(T.roles.map(r => [r.id, r.name]), m.role_id)}</select></label>
      <label class="field"><span>Situação</span><select class="select" name="status">${opts([['active', 'Ativo'], ['suspended', 'Suspenso (sem acesso)']], m.status)}</select></label></div>
      <div><div class="field"><span>Permissões individuais (ajustes sobre a função)</span></div><div class="perm-grid">${groups.map(g => `<div class="pg">${esc(g)}</div>${perms.filter(p => (p.module_name || 'Configurações') === g).map(p => `<div class="row" style="justify-content:space-between;gap:12px;padding:4px 0"><span>${esc(p.name)}</span><select class="select" style="width:170px;height:34px" data-ov="${p.key}">${opts([['', 'Conforme a função'], ['grant', 'Permitir'], ['deny', 'Bloquear']], ov[p.key] || '')}</select></div>`).join('')}`).join('')}</div></div></form>`,
      actions: '<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="mf">Salvar</button>' });
    $('#mf', d.el).onsubmit = async e => {
      e.preventDefault();
      const overrides = [...d.el.querySelectorAll('[data-ov]')].filter(s => s.value).map(s => ({ permission_key: s.dataset.ov, effect: s.value }));
      try { await put('/members/' + m.id, { roleId: e.target.roleId.value, status: e.target.status.value, overrides }); d.close(); toast('Acesso atualizado', { tone: 'success' }); load(); }
      catch (x) { toastError(x); }
    };
  }
  await load();
}

/* ---------- funções ---------- */
async function funcoes({ box, app }) {
  const load = async () => {
    const [roles, perms] = await Promise.all([get('/roles'), get('/permissions')]);
    box.innerHTML = `<div class="sec"><div class="row">${head('Funções e permissões', 'Defina o que cada função pode ver e fazer. O acesso final também depende do plano e dos módulos ativos.')}<button class="btn primary" id="nr" style="margin-left:auto">${icon('plus')}Nova função</button></div>
      <div class="table-wrap"><table class="t"><thead><tr><th>Função</th><th class="hm">Permissões</th><th>Pessoas</th><th></th></tr></thead><tbody>${roles.map(r => `<tr><td><b style="font-weight:550">${esc(r.name)}</b>${r.is_system ? '' : ' ' + badge('Personalizada', 'accent')}<div class="hint">${esc(r.description)}</div></td><td class="sub hm">${r.key === 'owner' ? 'Todas' : r.permissions.length}</td><td class="sub">${r.members}</td><td class="r">${r.key !== 'owner' ? `<button class="btn ghost sm" data-r="${r.id}">Editar</button>` : ''}</td></tr>`).join('')}</tbody></table></div></div>`;
    const form = (r = { permissions: [] }) => {
      const groups = [...new Set(perms.map(p => p.module_name || 'Configurações'))];
      const d = modal({ title: r.id ? r.name : 'Nova função', size: 'lg', body: `<form id="rf" class="stack"><div class="form-grid"><label class="field"><span>Nome</span><input class="input" name="name" value="${esc(r.name)}" required maxlength="60"></label><label class="field"><span>Descrição</span><input class="input" name="description" value="${esc(r.description)}" maxlength="200"></label></div>
        <div class="perm-grid">${groups.map(g => `<div class="pg">${esc(g)}</div>${perms.filter(p => (p.module_name || 'Configurações') === g).map(p => `<label class="check"><input type="checkbox" value="${p.key}" ${r.permissions.includes(p.key) ? 'checked' : ''}>${esc(p.name)}</label>`).join('')}`).join('')}</div></form>`,
        actions: `${r.id && !r.is_system ? '<button class="btn danger-ghost" id="rd" style="margin-right:auto">Remover</button>' : ''}<button class="btn secondary" data-close>Cancelar</button><button class="btn primary" form="rf">Salvar</button>` });
      $('#rf', d.el).onsubmit = async e => {
        e.preventDefault();
        const body = { name: e.target.name.value, description: e.target.description.value, permissions: [...d.el.querySelectorAll('.perm-grid input:checked')].map(i => i.value) };
        try { r.id ? await put('/roles/' + r.id, body) : await post('/roles', body); d.close(); toast('Função salva', { tone: 'success' }); load(); } catch (x) { toastError(x); }
      };
      const rd = $('#rd', d.el); if (rd) rd.onclick = async () => { if (!(await confirmDialog({ title: 'Remover função?', message: `A função “${esc(r.name)}” será removida.`, confirm: 'Remover', tone: 'danger' }))) return; try { await del('/roles/' + r.id); d.close(); load(); } catch (x) { toastError(x); } };
    };
    $('#nr', box).onclick = () => form();
    box.querySelectorAll('[data-r]').forEach(b => b.onclick = () => form(roles.find(r => r.id === b.dataset.r)));
  };
  await load();
}

/* ---------- segurança ---------- */
async function seguranca({ box, app }) {
  const u = app.S.boot.user;
  box.innerHTML = `<div class="sec">${head('Senha e segurança', esc(u.email))}
    <form class="card stack" id="ef"><h3 style="font-size:14.5px">E-mail de acesso</h3><div class="form-grid"><label class="field"><span>Novo e-mail</span><input class="input" type="email" name="email" autocomplete="email" required maxlength="160" value="${esc(u.email)}"></label><label class="field"><span>Senha atual</span><input class="input" type="password" name="password" autocomplete="current-password" required></label></div><p class="hint">É o e-mail usado para entrar, recuperar a senha e receber avisos.</p><div><button class="btn secondary">Salvar e-mail</button></div></form>
    <form class="card stack" id="pf"><h3 style="font-size:14.5px">Trocar senha</h3><div class="form-grid"><label class="field"><span>Senha atual</span><input class="input" type="password" name="current" autocomplete="current-password" required></label><label class="field"><span>Nova senha</span><input class="input" type="password" name="next" autocomplete="new-password" minlength="8" required placeholder="8 ou mais caracteres"></label></div><p class="hint">Ao trocar a senha, as outras sessões abertas são encerradas.</p><div><button class="btn primary">Trocar senha</button></div></form>
    <div class="card stack" id="mfa"><div class="row"><h3 style="font-size:14.5px">Verificação em duas etapas</h3>${u.mfa ? badge('Ativa', 'success') : badge('Desativada')}</div>
      <p class="hint">Além da senha, o login pede um código de 6 dígitos gerado no celular (Google Authenticator, Microsoft Authenticator, 1Password e similares).</p>
      <div id="mfaBody"><button class="btn ${u.mfa ? 'danger-ghost' : 'primary'}" id="mfaBtn">${u.mfa ? 'Desativar' : 'Ativar verificação em duas etapas'}</button></div></div></div>`;
  $('#ef', box).onsubmit = async e => {
    e.preventDefault(); const b = e.target.querySelector('.btn'); busy(b, true);
    try { const r = await post('/api/auth/email', { email: e.target.email.value, password: e.target.password.value }); toast(r.verifySent ? 'E-mail alterado. Enviamos um link de confirmação.' : 'E-mail alterado', { tone: 'success' }); await app.refresh(false); seguranca({ box, app }); }
    catch (x) { toastError(x); busy(b, false); }
  };
  $('#pf', box).onsubmit = async e => {
    e.preventDefault(); const b = e.target.querySelector('.btn'); busy(b, true);
    try { await post('/api/auth/password', { current: e.target.current.value, next: e.target.next.value }); e.target.reset(); toast('Senha alterada', { tone: 'success' }); }
    catch (x) { toastError(x); } finally { busy(b, false); }
  };
  $('#mfaBtn', box).onclick = async () => {
    const body = $('#mfaBody', box);
    if (u.mfa) {
      body.innerHTML = `<form class="row" id="mo"><input class="input" name="code" inputmode="numeric" maxlength="6" placeholder="Código atual" style="max-width:160px" required><button class="btn danger">Confirmar desativação</button></form>`;
      $('#mo', box).onsubmit = async e => { e.preventDefault(); try { await post('/api/auth/mfa/disable', { code: e.target.code.value }); toast('Verificação em duas etapas desativada'); await app.refresh(false); seguranca({ box, app }); } catch (x) { toastError(x); } };
      return;
    }
    try {
      const r = await post('/api/auth/mfa/setup');
      body.innerHTML = `<ol class="stack" style="padding-left:18px;margin:0"><li>No aplicativo autenticador, escolha <b>adicionar conta</b> › <b>inserir chave manualmente</b>.</li><li>Use o nome <b>BOUT Business</b> e esta chave:<div class="code" style="margin-top:6px">${esc(r.secret.replace(/(.{4})/g, '$1 ').trim())}</div><p class="hint" style="margin-top:6px">Se o seu aplicativo aceitar link: <a href="${esc(r.uri)}" style="color:var(--primary-text)">abrir no autenticador</a></p></li><li>Digite o código de 6 dígitos que aparecer:<form class="row" id="me" style="margin-top:8px"><input class="input" name="code" inputmode="numeric" maxlength="6" placeholder="000000" style="max-width:140px" required><button class="btn primary">Ativar</button></form></li></ol>`;
      $('#me', box).onsubmit = async e => { e.preventDefault(); try { await post('/api/auth/mfa/enable', { code: e.target.code.value }); toast('Verificação em duas etapas ativada', { tone: 'success' }); await app.refresh(false); seguranca({ box, app }); } catch (x) { toastError(x); } };
    } catch (x) { toastError(x); }
  };
}

/* ---------- auditoria ---------- */
const ACT = { create: 'criou', update: 'alterou', archive: 'arquivou', restore: 'restaurou', delete: 'removeu', enable: 'ativou', disable: 'desativou', rename: 'renomeou', complete: 'concluiu', reopen: 'reabriu', revoke: 'cancelou', accept: 'aceitou', duplicate: 'duplicou', reset: 'restaurou o padrão de' };
const ENT = { customer: 'cliente', task: 'tarefa', unit: 'unidade', company: 'empresa', module: 'módulo', theme: 'tema', branding: 'aparência', invite: 'convite', membership: 'acesso de colaborador', role: 'função', onboarding: 'onboarding' };
async function auditoria({ box }) {
  let page = 1;
  const load = async () => {
    const r = await get('/audit?page=' + page);
    box.innerHTML = `<div class="sec">${head('Registro de alterações', 'Quem mudou o quê e quando. Senhas e chaves nunca são registradas.')}
      ${r.rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Quando</th><th>Quem</th><th>O quê</th><th class="hm">Detalhes</th></tr></thead><tbody>${r.rows.map(a => `<tr><td class="sub" style="white-space:nowrap">${fmtDateTime(a.created_at)}</td><td>${esc(a.user || 'Sistema')}</td><td>${esc(ACT[a.action] || a.action)} ${esc(ENT[a.entity] || a.entity)}</td><td class="sub hm" style="max-width:380px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(a.changes ? JSON.stringify(a.changes) : '')}">${esc(a.changes ? Object.keys(a.changes).join(', ') : '')}</td></tr>`).join('')}</tbody></table></div>
      <div class="pager"><span>Página ${r.page} de ${r.pages}</span><button class="btn secondary sm" data-pg="-1" ${r.page <= 1 ? 'disabled' : ''}>Anterior</button><button class="btn secondary sm" data-pg="1" ${r.page >= r.pages ? 'disabled' : ''}>Próxima</button></div>` : empty('history', 'Nenhuma alteração registrada')}</div>`;
    box.querySelectorAll('[data-pg]').forEach(b => b.onclick = () => { page += Number(b.dataset.pg); load(); });
  };
  await load();
}
