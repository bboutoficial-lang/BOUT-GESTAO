// Cliente HTTP do BOUT Business
export class ApiError extends Error {
  constructor(status, message, data) { super(message); this.status = status; this.data = data; }
}

// Cada envio (POST) leva uma chave de repetição: se a rede cair no meio, o app reenvia uma vez com a mesma chave
// e o servidor devolve o resultado do primeiro envio, sem gravar duas vezes.
const newKey = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
export async function api(path, { method = 'GET', body, signal } = {}) {
  let r;
  const url = path.startsWith('/api/') ? path : '/api/v1' + path, idem = method === 'POST' && url.startsWith('/api/v1/');
  const headers = { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(idem ? { 'idempotency-key': newKey() } : {}) };
  const send = () => fetch(url, { method, signal, credentials: 'same-origin', headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  try { r = await send(); }
  catch (e) {
    if (e.name === 'AbortError') throw e;
    if (idem) { await new Promise(res => setTimeout(res, 800)); try { r = await send(); } catch (_) { /* segue para o aviso */ } }
    if (!r) throw new ApiError(0, 'Sem conexão com o servidor. Verifique a internet e tente de novo.');
  }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (r.status === 401 && !path.startsWith('/api/auth/')) window.dispatchEvent(new CustomEvent('bout:logout'));
    throw new ApiError(r.status, data.erro || 'Não foi possível concluir a ação', data);
  }
  return data;
}

// Baixa um arquivo gerado pelo servidor (PDF, CSV) com o nome que ele informar
export async function download(path, fallbackName = 'arquivo') {
  let r; try { r = await fetch('/api/v1' + path, { credentials: 'same-origin' }); } catch (_) { throw new ApiError(0, 'Sem conexão com o servidor. Verifique a internet e tente de novo.'); }
  if (!r.ok) { const data = await r.json().catch(() => ({})); throw new ApiError(r.status, data.erro || 'Não foi possível gerar o arquivo', data); }
  const cd = r.headers.get('content-disposition') || '', m = cd.match(/filename\*=UTF-8''([^;]+)/), name = m ? decodeURIComponent(m[1]) : fallbackName;
  const a = document.createElement('a'); a.href = URL.createObjectURL(await r.blob()); a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000); return name;
}

export const get = (p, o) => api(p, o);
export const post = (p, body = {}) => api(p, { method: 'POST', body });
export const put = (p, body = {}) => api(p, { method: 'PUT', body });
export const del = p => api(p, { method: 'DELETE' });
