'use strict';
// Apresentação da BOUT (/apresentacao): números a partir do catálogo lançado, agrupamento oficial (só equipe BOUT),
// "minha seleção" por pessoa e as verificações do briefing (juntar/separar segmentos, perfil novo, nomes repetidos).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { startServer, client } = require('./helpers');

let S, admin, ana, bia;
const nk = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const segs = (profiles, l) => new Set(profiles.map(p => nk(l.groups[p.key]))).size;
const page = async () => { const r = await fetch(S.base + '/apresentacao', { headers: { connection: 'close' } }); return { status: r.status, csp: r.headers.get('content-security-policy'), html: await r.text() }; };
const num = (html, id) => html.match(new RegExp(`id="${id}"[^>]*>([^<]*)<`))[1];

before(async () => {
  S = await startServer({ ALLOW_SIGNUP: '1' });
  admin = client(S.base); ana = client(S.base); bia = client(S.base);
  await admin.post('/api/auth/signup', { name: 'Equipe', email: 'eq@apr.com', password: 'SenhaSegura123', companyName: 'BOUT Apr', remember: true });
  await ana.post('/api/auth/signup', { name: 'Ana', email: 'ana@apr.com', password: 'SenhaSegura123', companyName: 'Loja Ana', remember: true });
  await bia.post('/api/auth/signup', { name: 'Bia', email: 'bia@apr.com', password: 'SenhaSegura123', companyName: 'Loja Bia', remember: true });
});
after(() => { S && S.stop(); });

test('página pública: história, números do catálogo e 13 segmentos já no primeiro carregamento', async () => {
  const p = await page();
  assert.equal(p.status, 200);
  assert.match(p.csp, /script-src 'self'/);
  assert.doesNotMatch(p.html, /\{\{\w+\}\}/, 'sem marcador sobrando');
  assert.match(p.html, /Do comércio<br>à gestão\./);
  assert.match(p.html, /Bueno Outlet Unique Trends/);
  assert.equal(num(p.html, 'now'), '22');
  assert.equal(num(p.html, 'currentLabel'), 'perfis em 13 segmentos');
  assert.equal(num(p.html, 'groupTitle'), '13 segmentos atendidos');
  assert.equal(num(p.html, 'progress'), 'Faltam 68 perfis para chegar à meta.');
  assert.match(p.html, /style="width:24\.44%"/);
  assert.match(p.html, /<b>Autopeças<\/b><small>Comerciante de autopeças<\/small>/);
  assert.match(p.html, /<b>Pet e veterinária<\/b><small>Pet shop · Veterinário<\/small>/);
  assert.doesNotMatch(p.html, /<b>Outro/, '"Outros segmentos" fica fora da contagem');
  const r = await fetch(S.base + '/apresentacao.html', { redirect: 'manual', headers: { connection: 'close' } });
  assert.equal(r.status, 302);
  const api = await client(S.base).get('/api/public/apresentacao');
  assert.equal(api.status, 200);
  assert.equal(api.data.profiles.length, 22);
  assert.equal(new Set(api.data.profiles.map(p => p.key)).size, 22, 'cada perfil aparece uma vez');
  assert.equal(segs(api.data.profiles, api.data.official), 13);
  assert.deepEqual(api.data.goal, { profiles: 90, label: 'maio de 2027' });
  assert.equal((await client(S.base).get('/apresentacao')).status, 401, 'a versão com "minha seleção" exige login');
});

test('oficial: só a equipe BOUT muda; juntar autopeças e oficina dá 12 segmentos e separar volta a 13', async () => {
  const me = await admin.get('/apresentacao');
  assert.equal(me.data.can_official, true);
  assert.equal((await ana.get('/apresentacao')).data.can_official, false);
  const base = me.data.official;
  const merged = { ...base, groups: { ...base.groups, autopecas: 'Centro automotivo', oficina: '  centro   AUTOMOTIVO ' } };
  assert.equal((await ana.put('/apresentacao/oficial', { layout: merged })).status, 403);
  const r = await admin.put('/apresentacao/oficial', { layout: merged });
  assert.equal(r.status, 200);
  assert.equal(r.data.official.groups.autopecas, 'Centro automotivo');
  assert.equal(r.data.official.groups.oficina, 'Centro automotivo', 'mesmo nome com espaço ou maiúscula diferente é o mesmo segmento');
  assert.equal(segs(r.data.profiles, r.data.official), 12);
  let p = await page();
  assert.equal(num(p.html, 'now'), '22'); assert.equal(num(p.html, 'currentLabel'), 'perfis em 12 segmentos');
  assert.match(p.html, /<b>Centro automotivo<\/b><small>Comerciante de autopeças · Mecânico automotivo<\/small>/);
  const back = await admin.put('/apresentacao/oficial', { layout: { ...base, groups: { ...base.groups, autopecas: 'Autopeças', oficina: 'Oficina mecânica' } } });
  assert.equal(segs(back.data.profiles, back.data.official), 13);
  p = await page(); assert.equal(num(p.html, 'currentLabel'), 'perfis em 13 segmentos');
  // o oficial não esconde perfis e não aceita segmento sem nome
  assert.equal((await admin.put('/apresentacao/oficial', { layout: { ...base, groups: { ...base.groups, clinica: '   ' } } })).status, 400);
  const db = new DatabaseSync(path.join(S.dir, 'bout-one.db'));
  try { assert.ok(db.prepare("SELECT count(*) n FROM audit_logs WHERE entity='presentation'").get().n >= 2, 'mudança no oficial fica na auditoria'); } finally { db.close(); }
});

test('minha seleção: a mudança da Ana não muda a da Bia nem o oficial; esconder perfis não muda o progresso', async () => {
  const off = (await ana.get('/apresentacao')).data.official;
  const split = { groups: { ...off.groups, petshop: 'Pet shop', veterinaria: 'Veterinária' }, order: off.order, hidden: [] };
  const r = await ana.put('/apresentacao/minha', { layout: split });
  assert.equal(r.status, 200);
  assert.equal(segs(r.data.profiles, r.data.mine), 14);
  assert.equal(r.data.profiles.length, 22);
  const b = (await bia.get('/apresentacao')).data;
  assert.equal(b.mine, null, 'a Bia continua no oficial');
  assert.equal(segs(b.profiles, b.official), 13);
  assert.equal(num((await page()).html, 'currentLabel'), 'perfis em 13 segmentos', 'a página pública segue o oficial');
  // seleção parcial: perfis escondidos ficam só para a Ana; o catálogo continua com 22
  const part = await ana.put('/apresentacao/minha', { layout: { ...split, hidden: ['academia', 'personal', 'nao-existe'] } });
  assert.deepEqual(part.data.mine.hidden, ['academia', 'personal']);
  assert.equal(part.data.profiles.length, 22);
  assert.equal((await ana.put('/apresentacao/minha', { layout: { ...split, hidden: part.data.profiles.map(p => p.key) } })).status, 400);
  // voltar ao oficial
  const reset = await ana.put('/apresentacao/minha', { layout: null });
  assert.equal(reset.data.mine, null);
});

test('perfil novo lançado entra na conta: 23 perfis, 13 segmentos e faltam 67', async () => {
  const db = new DatabaseSync(path.join(S.dir, 'bout-one.db'));
  try {
    db.prepare("INSERT INTO profiles (key, name, version, status, definition_json, sort, updated_at) VALUES ('teste_novo', 'Ótica', 1, 'available', ?, 999, ?)")
      .run(JSON.stringify({ modules: [], labels: {}, income: [], theme: null }), new Date().toISOString());
    db.prepare("INSERT INTO profiles (key, name, version, status, definition_json, sort, updated_at) VALUES ('teste_plan', 'Planejado', 1, 'planned', ?, 1000, ?)")
      .run(JSON.stringify({ modules: [], labels: {}, income: [], theme: null }), new Date().toISOString());
  } finally { db.close(); }
  const me = (await admin.get('/apresentacao')).data;
  assert.equal(me.profiles.length, 23, 'perfil só planejado não entra');
  assert.equal(me.official.groups.teste_novo, 'Perfis a classificar');
  const r = await admin.put('/apresentacao/oficial', { layout: { ...me.official, groups: { ...me.official.groups, teste_novo: 'comércio e E-COMMERCE' } } });
  assert.equal(r.data.official.groups.teste_novo, 'Comércio e e-commerce');
  assert.equal(segs(r.data.profiles, r.data.official), 13);
  const p = await page();
  assert.equal(num(p.html, 'now'), '23');
  assert.equal(num(p.html, 'currentLabel'), 'perfis em 13 segmentos');
  assert.equal(num(p.html, 'progress'), 'Faltam 67 perfis para chegar à meta.');
  assert.match(p.html, /Comércio físico · Lojista de vestuário · E-commerce · Ótica/);
});
