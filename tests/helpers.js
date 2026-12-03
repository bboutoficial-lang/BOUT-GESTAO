'use strict';
// Utilitários dos testes: sobe um servidor real com banco temporário e um cliente HTTP com cookie.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');

async function startServer(env = {}, setup) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bout-one-'));
  if (setup) setup(dir);
  // porta aleatória; se outra suíte (rodando em paralelo) já usa a porta, tenta outra
  let port, proc, out = '';
  for (let attempt = 0; attempt < 6; attempt++) {
    port = 20000 + Math.floor(Math.random() * 40000); out = '';
    proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server.js'], { cwd: ROOT, env: { ...process.env, DATA_DIR: dir, PORT: String(port), PUBLIC_URL: `http://localhost:${port}`, APP_KEY: '', ALLOW_SIGNUP: '0', RESEND_API_KEY: '', JOBS_ENABLED: '0', ASAAS_API_KEY: '', ASAAS_WEBHOOK_TOKEN: '', CAPTCHA: 'off', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    proc.stdout.on('data', d => { out += d; }); proc.stderr.on('data', d => { out += d; });
    proc.unref(); proc.stdout.unref(); proc.stderr.unref(); // não segura o processo de teste
    // até 20 s: com muitas migrations e suítes em paralelo a subida pode demorar
    for (let i = 0; i < 200; i++) { if (out.includes('BOUT Business em') || out.includes('EADDRINUSE')) break; await new Promise(r => setTimeout(r, 100)); }
    if (out.includes('BOUT Business em')) break;
    proc.kill('SIGKILL');
    if (!out.includes('EADDRINUSE')) break;
  }
  if (!out.includes('BOUT Business em')) throw new Error('servidor não subiu: ' + out);
  return { base: `http://localhost:${port}`, dir, stop: () => { proc.stdout.destroy(); proc.stderr.destroy(); proc.kill('SIGKILL'); try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* Windows: o banco pode seguir preso por instantes; a pasta temporária fica para o sistema limpar */ } }, log: () => out };
}

function client(base) {
  let cookie = '';
  async function call(method, p, body, headers = {}) {
    const r = await fetch(base + (p.startsWith('/api/') ? p : '/api/v1' + p), { method, headers: { connection: 'close', ...(cookie ? { cookie } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers }, body: body !== undefined ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0].endsWith('=') ? '' : sc.split(';')[0];
    let data = null; try { data = await r.json(); } catch (_) {}
    return { status: r.status, data };
  }
  return { cookie: () => cookie, get: p => call('GET', p), post: (p, b = {}, h) => call('POST', p, b, h), put: (p, b = {}) => call('PUT', p, b), del: p => call('DELETE', p), raw: call };
}
module.exports = { startServer, client };
