// Envio de vídeo da BOUT Academy em partes de 4 MB: se a internet cair, pergunta ao servidor o que já chegou e
// continua dali. base = '/academy/edit' (empresa) ou '/admin/academy' (equipe BOUT). Devolve o id do vídeo pronto.
import { get, post } from './api.js';

export const VIDEO_ACCEPT = 'video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov';
export const mb = n => (n >= 1073741824 ? (n / 1073741824).toFixed(1).replace('.', ',') + ' GB' : Math.round(n / 1048576) + ' MB');
export async function uploadVideo(base, file, onProgress = () => {}) {
  const type = file.type || ({ mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime' })[(file.name.split('.').pop() || '').toLowerCase()] || '';
  const v = await post(`${base}/videos`, { name: file.name.slice(0, 160), mime: type, size: file.size });
  let at = 0, fails = 0; onProgress(0, file.size, false);
  while (at < file.size) {
    try {
      const r = await fetch(`/api/v1${base}/videos/${v.id}/chunk?offset=${at}`, { method: 'PUT', credentials: 'same-origin', headers: { 'content-type': 'application/octet-stream', 'x-bout-upload': '1' }, body: file.slice(at, at + v.chunk) });
      const j = await r.json().catch(() => ({}));
      if (r.status === 409 && typeof j.received === 'number') { at = j.received; continue; }
      if (!r.ok) throw Object.assign(new Error(j.erro || 'Falha no envio'), { status: r.status });
      at = j.received; fails = 0; onProgress(at, file.size, false);
    } catch (x) {
      if (x.status) throw x;
      if (++fails > 8) throw new Error('Sem conexão. Escolha o mesmo arquivo de novo mais tarde para enviar outra vez.');
      onProgress(at, file.size, true); await new Promise(res => setTimeout(res, 3000));
      try { at = (await get(`${base}/videos/${v.id}`)).received; } catch (_) { /* tenta de novo */ }
    }
  }
  return v.id;
}
