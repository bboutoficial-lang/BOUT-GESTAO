-- Apresentação da BOUT (/apresentacao): agrupamento dos perfis em segmentos. É só visual: não muda módulos,
-- permissões nem o catálogo. O oficial é definido pela equipe BOUT; cada pessoa pode ter o seu ("minha seleção"),
-- no escopo usuário + empresa.
CREATE TABLE presentation_layout (
  id TEXT PRIMARY KEY CHECK (id = 'official'),
  layout_json TEXT NOT NULL CHECK (length(layout_json) <= 40000),
  updated_by TEXT REFERENCES users(id),
  updated_at TEXT NOT NULL
);
CREATE TABLE presentation_user_layouts (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  layout_json TEXT NOT NULL CHECK (length(layout_json) <= 40000),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, company_id)
);
CREATE INDEX idx_presentation_user_layouts_company ON presentation_user_layouts(company_id);
