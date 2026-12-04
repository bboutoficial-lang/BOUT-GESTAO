// BOUT Live: lives da BOUT para assinantes (ao vivo, próximas, gravações, histórico) e, em #/live-bout, a agenda da
// equipe BOUT (agendar, colar o link da transmissão, iniciar/encerrar de verdade, cancelar e publicar a gravação).
import { get, post, put } from '../api.js';
import { $, $$, esc, icon, empty, errorBox, skeleton, modal, toast, toastError, busy, opts, badge, fmtDateTime, confirmDialog } from '../ui.js';

const dt = x => `${x.slice(8, 10)}/${x.slice(5, 7)}/${x.slice(0, 4)} às ${x.slice(11, 16)}`;
const TONE = { scheduled: 'accent', live: 'destructive', ended: 'neutral', canceled: 'neutral' };
const player = (url, title) => `<div style="position:relative;aspect-ratio:16/9;border-radius:12px;overflow:hidden;background:var(--muted)"><iframe src="${esc(url)}" title="${esc(title)}" style="position:absolute;inset:0;width:100%;height:100%;border:0" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></div>`;

export default async function render({ root, query, app, route }) {
  const BOUT = route.path === 'live-bout';
  root.innerHTML = `<div class="ph"><div><h2>${esc(app.label(route))}</h2><p>${BOUT ? 'Agende as lives, cole o link da transmissão e inicie quando estiver no ar de verdade.' : 'Lives, mentorias coletivas, palestras e workshops da BOUT, com gravações para assistir depois. Inscreva-se para a live entrar na sua Agenda.'}</p></div><div class="row" id="lvAct"></div></div><div id="lvB">${skeleton(5)}</div>`;
  const box = $('#lvB', root);
  const fail = e => { box.innerHTML = errorBox(e); const r = $('[data-retry]', box); if (r) r.onclick = show; };
  async function show() { box.innerHTML = skeleton(5); try { BOUT ? await admin() : await viewer(); } catch (e) { fail(e); } }

  /* ----- assinante ----- */
  async function viewer() {
    const L = await get('/live'), H = await get('/live-history');
    const row = e => `<div class="row" style="gap:10px;align-items:center;padding:10px 0;border-bottom:1px solid var(--border);flex-wrap:wrap">${icon('radio')}<span class="grow"><b style="font-weight:600">${esc(e.title)}</b> <span class="hint">${dt(e.starts_at)}${e.host ? ' · ' + esc(e.host) : ''} · ${e.duration_min} min</span></span>
      ${e.locked ? badge('Plano ' + e.min_plan_label.replace('BOUT ', ''), 'warning') : e.status === 'ended' ? (e.has_recording ? `<button class="btn secondary sm" data-open="${e.id}">${e.seen ? 'Assistir de novo' : 'Assistir gravação'}</button>` : '<span class="hint">gravação em breve</span>') : `${e.status === 'scheduled' ? `<button class="btn ${e.registered ? 'secondary' : 'primary'} sm" data-reg="${e.id}" data-on="${e.registered ? 0 : 1}" aria-pressed="${!!e.registered}">${e.registered ? icon('check') + 'Inscrito' : 'Inscrever-me'}</button> ` : ''}<button class="btn ghost sm" data-open="${e.id}">Detalhes</button>`}</div>`;
    box.innerHTML = `${L.live.length ? L.live.map(e => `<div class="card" style="margin-bottom:16px;border-color:var(--destructive)"><div class="row" style="gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:10px"><span class="badge destructive">● AO VIVO</span><h3 style="margin:0;font-size:17px" class="grow">${esc(e.title)}</h3>${e.host ? `<span class="hint">com ${esc(e.host)}</span>` : ''}</div>
        ${e.locked ? `<p class="hint">${icon('lock')} Esta live faz parte do plano ${esc(e.min_plan_label)}.</p>` : e.embed_url ? player(e.embed_url, e.title) : ''}${e.description ? `<p style="margin:10px 0 0">${esc(e.description)}</p>` : ''}</div>`).join('') : ''}
      <div class="card" style="margin-bottom:16px"><h3 style="font-size:15px;margin:0 0 6px">Próximas lives</h3>${L.upcoming.length ? L.upcoming.map(row).join('') : '<p class="hint" style="margin:0">Nenhuma live agendada no momento. Você recebe um aviso no sino quando a BOUT marcar a próxima.</p>'}</div>
      <div class="card" style="margin-bottom:16px"><h3 style="font-size:15px;margin:0 0 6px">Gravações</h3>${L.recordings.length ? L.recordings.map(row).join('') : '<p class="hint" style="margin:0">As gravações aparecem aqui depois de cada live.</p>'}</div>
      <div class="card"><h3 style="font-size:15px;margin:0 0 6px">Meu histórico</h3>${H.rows.length ? `<div class="list">${H.rows.map(h => `<a href="#" data-open="${h.id}"><span class="t1">${esc(h.title)}</span><span class="hint">${h.kind === 'live' ? 'ao vivo' : 'gravação'}</span><b class="num">${fmtDateTime(h.last_at)}</b></a>`).join('')}</div>` : '<p class="hint" style="margin:0">Você ainda não assistiu a nenhuma live.</p>'}</div>`;
    if (L.live.some(e => !e.locked)) L.live.filter(e => !e.locked).forEach(e => post(`/live/${e.id}/watch`, {}).catch(() => {}));
    $$('[data-open]', box).forEach(b => b.onclick = e => { e.preventDefault(); openEvent(b.dataset.open); });
    $$('[data-reg]', box).forEach(b => b.onclick = async () => { busy(b, true); try { const r = await post(`/live/${b.dataset.reg}/register`, { on: b.dataset.on === '1' }); toast(r.registered ? 'Inscrição feita: a live está na sua Agenda e você recebe os lembretes' : 'Inscrição cancelada', { tone: 'success' }); show(); } catch (x) { toastError(x); busy(b, false); } });
  }
  async function openEvent(id) {
    let e; try { e = await get('/live/' + id); } catch (x) { toastError(x); return; }
    const url = e.embed_url || e.recording_embed;
    modal({ title: e.title, size: 'lg', body: `<div class="chips" style="margin-bottom:10px">${e.status === 'live' ? '<span class="badge destructive">● AO VIVO</span>' : badge(e.status_label, TONE[e.status])}<span class="hint">${dt(e.starts_at)} · ${e.duration_min} min${e.host ? ' · ' + esc(e.host) : ''}</span></div>
        ${e.locked ? `<p class="hint">${icon('lock')} Disponível a partir do plano ${esc(e.min_plan_label)}.</p>` : url ? player(url, e.title) : `<p class="hint">${e.status === 'scheduled' ? 'A transmissão aparece aqui quando a live começar.' : 'A gravação ainda não foi publicada.'}</p>`}
        ${e.description ? `<p style="margin:10px 0 0">${esc(e.description)}</p>` : ''}`, actions: '<button class="btn secondary" data-close>Fechar</button>' });
    if (url && !e.locked) post(`/live/${id}/watch`, {}).catch(() => {});
  }

  /* ----- equipe BOUT ----- */
  async function admin() {
    const A = await get('/admin/live');
    $('#lvAct', root).innerHTML = `<button class="btn primary" id="lvNew">${icon('plus')}Agendar live</button>`; $('#lvNew', root).onclick = () => form(A);
    box.innerHTML = A.rows.length ? `<div class="stack">${A.rows.map(e => `<div class="card" style="padding:14px 16px"><div class="row" style="gap:8px;align-items:center;flex-wrap:wrap">
        ${e.status === 'live' ? '<span class="badge destructive">● AO VIVO</span>' : badge(e.status_label, TONE[e.status])}<b style="font-weight:600" class="grow">${esc(e.title)}</b><span class="hint">${dt(e.starts_at)} · ${e.duration_min} min · ${esc(A.plans[e.min_plan])} · ${e.views} visualização(ões)</span></div>
        <p class="hint" style="margin:6px 0 0">${e.stream_url ? 'Transmissão: ' + esc(e.stream_url) : '<span class="dn">Sem link da transmissão</span>'}${e.recording_url ? ' · Gravação: ' + esc(e.recording_url) : ''}</p>
        <div class="row" style="gap:8px;margin-top:10px;flex-wrap:wrap">
          ${e.status === 'scheduled' ? `<button class="btn primary sm" data-act="start" data-id="${e.id}">Iniciar ao vivo</button><button class="btn secondary sm" data-ed="${e.id}">Editar</button><button class="btn ghost sm" data-act="cancel" data-id="${e.id}">Cancelar live</button>` : ''}
          ${e.status === 'live' ? `<button class="btn danger sm" data-act="end" data-id="${e.id}">Encerrar transmissão</button><button class="btn secondary sm" data-ed="${e.id}">Editar</button>` : ''}
          ${e.status === 'ended' ? `<button class="btn secondary sm" data-rec="${e.id}">${e.recording_url ? 'Trocar gravação' : 'Publicar gravação'}</button>` : ''}</div></div>`).join('')}</div>`
      : empty('radio', 'Nenhuma live agendada', 'Agende a primeira live para os assinantes.');
    $$('[data-ed]', box).forEach(b => b.onclick = () => form(A, A.rows.find(e => e.id === b.dataset.ed)));
    $$('[data-act]', box).forEach(b => b.onclick = async () => {
      const act = b.dataset.act, msg = { start: ['Iniciar ao vivo?', 'Confirme que a transmissão já está no ar no YouTube/Vimeo. Os assinantes recebem o aviso agora.', 'Iniciar'], end: ['Encerrar a transmissão?', 'O indicador "ao vivo" some para todos.', 'Encerrar'], cancel: ['Cancelar a live?', 'Os assinantes recebem um aviso de cancelamento.', 'Cancelar live'] }[act];
      if (!await confirmDialog({ title: msg[0], message: msg[1], confirm: msg[2], tone: act === 'start' ? 'primary' : 'danger' })) return;
      try { await put('/admin/live/' + b.dataset.id, { action: act }); toast('Feito', { tone: 'success' }); show(); } catch (x) { toastError(x); }
    });
    $$('[data-rec]', box).forEach(b => b.onclick = () => {
      const e = A.rows.find(x => x.id === b.dataset.rec);
      const m = modal({ title: 'Gravação da live', body: `<label class="field"><span>Link do vídeo (YouTube ou Vimeo)</span><input class="input" id="rec" maxlength="300" value="${esc(e.recording_url || '')}" placeholder="https://www.youtube.com/watch?v=..."></label>`, actions: '<button class="btn secondary" data-close>Voltar</button><button class="btn primary" data-ok>Salvar</button>' });
      $('[data-ok]', m.el).onclick = async ev => { busy(ev.currentTarget, true); try { await put('/admin/live/' + e.id, { recording_url: $('#rec', m.el).value.trim() }); m.close(); toast('Gravação publicada', { tone: 'success' }); show(); } catch (x) { toastError(x); busy(ev.currentTarget, false); } };
    });
  }
  function form(A, e) {
    const m = modal({ title: e ? 'Editar live' : 'Agendar live', size: 'lg', body: `<form id="lF" class="form-grid" novalidate>
        <label class="field full"><span>Título</span><input class="input" name="title" maxlength="160" value="${esc(e ? e.title : '')}"></label>
        <label class="field"><span>Data e hora (Brasília)</span><input class="input" type="datetime-local" name="starts_at" value="${esc(e ? e.starts_at : '')}"></label>
        <label class="field"><span>Duração (min)</span><input class="input num" type="number" name="duration_min" min="10" max="480" value="${e ? e.duration_min : 60}"></label>
        <label class="field"><span>Apresentador</span><input class="input" name="host" maxlength="120" value="${esc(e && e.host ? e.host : '')}"></label>
        <label class="field"><span>Liberada a partir do plano</span><select class="select" name="min_plan">${opts(Object.entries(A.plans), e ? e.min_plan : 'growth')}</select></label>
        <label class="field full"><span>Link da transmissão (YouTube ou Vimeo; pode colar depois)</span><input class="input" name="stream_url" maxlength="300" value="${esc(e && e.stream_url ? e.stream_url : '')}" placeholder="https://www.youtube.com/live/..."></label>
        <label class="field full"><span>Descrição</span><textarea class="textarea" name="description" rows="3" maxlength="2000">${esc(e && e.description ? e.description : '')}</textarea></label></form>`,
      actions: `<button class="btn secondary" data-close>Voltar</button><button class="btn primary" data-ok>${e ? 'Salvar' : 'Agendar e avisar assinantes'}</button>` });
    $('[data-ok]', m.el).onclick = async ev => { const b = Object.fromEntries(new FormData($('#lF', m.el)).entries()); b.duration_min = Number(b.duration_min); const btn = ev.currentTarget; busy(btn, true);
      try { e ? await put('/admin/live/' + e.id, b) : await post('/admin/live', b); m.close(); toast(e ? 'Live atualizada' : 'Live agendada', { tone: 'success' }); show(); } catch (x) { toastError(x); busy(btn, false); } };
  }

  await show();
  if (!BOUT && query.get('id')) openEvent(query.get('id'));
}
