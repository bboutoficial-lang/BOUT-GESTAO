-- Perfil Nutricionista: avaliação com medidas (valor, unidade, data, autor), plano alimentar versionado (refeições,
-- porções e substituições; criptografado), publicação (o paciente só vê a versão liberada; as anteriores ficam no
-- histórico profissional), link do paciente e entregas que podem ser repetidas sem publicar outra versão.

CREATE TABLE nut_evaluations (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  patient_id TEXT NOT NULL REFERENCES hlt_patients(id),
  date TEXT NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  notes_enc TEXT,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  archived_at TEXT
);
CREATE INDEX nut_evaluations_patient ON nut_evaluations(company_id, patient_id, date);
CREATE TABLE nut_measures (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  evaluation_id TEXT NOT NULL REFERENCES nut_evaluations(id),
  patient_id TEXT NOT NULL REFERENCES hlt_patients(id),
  kind TEXT NOT NULL CHECK (kind IN ('weight','height','waist','hip','arm','body_fat','muscle','bmi','other')),
  label TEXT CHECK (label IS NULL OR length(label) <= 60),
  value REAL NOT NULL CHECK (value >= 0 AND value < 100000),
  unit TEXT NOT NULL CHECK (unit IN ('kg','g','cm','m','%','kg/m2','mmHg','mg/dL','other')),
  date TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX nut_measures_patient ON nut_measures(company_id, patient_id, kind, date);

CREATE TABLE nut_plan_versions (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  patient_id TEXT NOT NULL REFERENCES hlt_patients(id),
  version INTEGER NOT NULL,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','superseded')),
  content_enc TEXT NOT NULL,
  days INTEGER NOT NULL DEFAULT 0,
  meals INTEGER NOT NULL DEFAULT 0,
  substitutions INTEGER NOT NULL DEFAULT 0,
  published_at TEXT,
  published_by TEXT REFERENCES users(id),
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (patient_id, version)
);
CREATE UNIQUE INDEX nut_plan_one_published ON nut_plan_versions(patient_id) WHERE status = 'published';
CREATE UNIQUE INDEX nut_plan_one_draft ON nut_plan_versions(patient_id) WHERE status = 'draft';
CREATE INDEX nut_plan_status ON nut_plan_versions(company_id, status);

-- link individual do paciente para o plano liberado (o código fica cifrado para poder ser reenviado)
CREATE TABLE nut_links (
  patient_id TEXT PRIMARY KEY REFERENCES hlt_patients(id),
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  token_enc TEXT NOT NULL,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  revoked_at TEXT
);

CREATE TABLE nut_deliveries (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  version_id TEXT NOT NULL REFERENCES nut_plan_versions(id),
  patient_id TEXT NOT NULL REFERENCES hlt_patients(id),
  channel TEXT NOT NULL CHECK (channel IN ('whatsapp','manual')),
  to_phone TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending','sent','error')),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT CHECK (last_error IS NULL OR length(last_error) <= 300),
  message_id TEXT,
  sent_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX nut_deliveries_version ON nut_deliveries(version_id);
CREATE INDEX nut_deliveries_status ON nut_deliveries(company_id, status);
