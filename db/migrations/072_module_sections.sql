-- Monte seu app: partes de um módulo que a empresa pode esconder (ex.: no Financeiro, usar só Contas a pagar).
-- Sem linha = parte ligada. Esconder uma parte não apaga nem bloqueia dados: só tira a aba do menu e da tela.
CREATE TABLE company_module_sections (
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  module_key TEXT NOT NULL REFERENCES modules(key),
  section_key TEXT NOT NULL CHECK (length(section_key) BETWEEN 1 AND 40),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
  changed_at TEXT NOT NULL,
  changed_by TEXT REFERENCES users(id),
  PRIMARY KEY (company_id, module_key, section_key)
);
CREATE INDEX company_module_sections_company ON company_module_sections(company_id);
