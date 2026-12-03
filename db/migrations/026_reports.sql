-- BOUT Reports: relatórios personalizados salvos (qual relatório, período, comparação e colunas escolhidas).
-- Os dados vêm sempre dos módulos ativos no momento da consulta; nada é copiado nem guardado aqui.
CREATE TABLE rpt_saved (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  report_key TEXT NOT NULL CHECK (length(report_key) <= 40),
  params_json TEXT NOT NULL DEFAULT '{}',
  shared INTEGER NOT NULL DEFAULT 1 CHECK (shared IN (0,1)),   -- 1 = toda a equipe com acesso ao relatório vê
  archived_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX rpt_saved_company ON rpt_saved(company_id, archived_at);
