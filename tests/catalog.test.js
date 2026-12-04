'use strict';
// Atualização do catálogo: um módulo novo numa versão nova entra nos planos e nas funções padrão das empresas já existentes.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { DatabaseSync } = require('node:sqlite');
const { startServer, client } = require('./helpers');

test('módulo novo chega aos planos e funções existentes', async () => {
  let S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth' });
  const c = client(S.base);
  await c.post('/api/auth/signup', { name: 'Ana', email: 'ana@cat.com', password: 'SenhaSegura123', companyName: 'Cat', remember: true });
  // simula um banco anterior ao módulo "pet"
  const db = new DatabaseSync(path.join(S.dir, 'bout-one.db'));
  db.exec("DELETE FROM role_permissions WHERE permission_key LIKE 'pet.%'; DELETE FROM permissions WHERE module_key='pet'; DELETE FROM plan_modules WHERE module_key='pet'; DELETE FROM module_features WHERE module_key='pet'; DELETE FROM module_dependencies WHERE module_key='pet'; DELETE FROM modules WHERE key='pet';");
  db.close();
  const saved = fs.mkdtempSync(path.join(os.tmpdir(), 'bout-cat2-'));
  fs.cpSync(S.dir, saved, { recursive: true });
  S.stop();
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth' }, d => fs.cpSync(saved, d, { recursive: true }));
  const db2 = new DatabaseSync(path.join(S.dir, 'bout-one.db'));
  assert.ok(db2.prepare("SELECT 1 FROM plan_modules WHERE plan_id='growth' AND module_key='pet'").get(), 'pet no GROWTH');
  assert.ok(db2.prepare("SELECT 1 FROM plan_modules WHERE plan_id='start' AND module_key='pet'").get(), 'pet também no START (todas as profissões em todos os planos)');
  assert.ok(db2.prepare("SELECT 1 FROM role_permissions rp JOIN roles r ON r.id=rp.role_id WHERE r.key='reception' AND rp.permission_key='pet.manage'").get(), 'recepção recebe pet.manage');
  assert.ok(!db2.prepare("SELECT 1 FROM role_permissions rp JOIN roles r ON r.id=rp.role_id WHERE r.key='reception' AND rp.permission_key='pet.settings'").get());
  assert.ok(db2.prepare("SELECT 1 FROM role_permissions rp JOIN roles r ON r.id=rp.role_id WHERE r.key='owner' AND rp.permission_key='pet.settings'").get());
  db2.close();
  S.stop(); fs.rmSync(saved, { recursive: true, force: true });
});
