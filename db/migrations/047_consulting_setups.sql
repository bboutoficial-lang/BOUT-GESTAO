-- Configuração recomendada pela consultoria: o consultor BOUT monta, a partir do diagnóstico, quais módulos a empresa
-- deve usar (e como eles aparecem no menu). A empresa (ou o consultor) aplica com um clique. Nada é apagado:
-- módulos retirados só ficam desativados e tudo continua podendo ser ativado ou desativado na tela Módulos.
-- previous_json guarda a configuração anterior à aplicação para permitir desfazer.
CREATE TABLE cns_setups (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  diagnostic_id TEXT REFERENCES cns_diagnostics(id),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  modules_json TEXT NOT NULL DEFAULT '[]',
  labels_json TEXT NOT NULL DEFAULT '{}',
  note TEXT CHECK (note IS NULL OR length(note) <= 4000),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','sent','applied')),
  previous_json TEXT,
  sent_at TEXT,
  applied_at TEXT,
  applied_by TEXT REFERENCES users(id),
  reverted_at TEXT,
  created_by TEXT REFERENCES users(id),
  archived_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX cns_setups_company ON cns_setups(company_id, status, archived_at);
