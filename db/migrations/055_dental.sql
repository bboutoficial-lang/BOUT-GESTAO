-- Perfil Dentista: odontograma (achado por dente, dentição e face), plano de tratamento com orçamento versionado,
-- aceite por item (amarrado à versão), agendamento só dos itens aprovados e execução com vínculo ao dente.
-- Observação do achado é conteúdo clínico (criptografada); dente, face, procedimento e valor são administrativos.

CREATE TABLE dnt_findings (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  patient_id TEXT NOT NULL REFERENCES hlt_patients(id),
  tooth INTEGER NOT NULL CHECK ((tooth BETWEEN 11 AND 18) OR (tooth BETWEEN 21 AND 28) OR (tooth BETWEEN 31 AND 38) OR (tooth BETWEEN 41 AND 48)
    OR (tooth BETWEEN 51 AND 55) OR (tooth BETWEEN 61 AND 65) OR (tooth BETWEEN 71 AND 75) OR (tooth BETWEEN 81 AND 85)),
  dentition TEXT NOT NULL CHECK (dentition IN ('permanent','deciduous')),
  face TEXT CHECK (face IS NULL OR face IN ('O','M','D','V','L')),          -- nulo = dente inteiro
  condition TEXT NOT NULL CHECK (condition IN ('caries','restoration','fracture','missing','endo','crown','implant','extraction','sealant','other')),
  notes_enc TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','treated')),
  treated_item_id TEXT,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT
);
CREATE INDEX dnt_findings_patient ON dnt_findings(company_id, patient_id, tooth);

CREATE TABLE dnt_plans (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  patient_id TEXT NOT NULL REFERENCES hlt_patients(id),
  professional_id TEXT REFERENCES hlt_professionals(id),
  unit_id TEXT REFERENCES units(id),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','sent','decided','closed','canceled')),
  current_version INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX dnt_plans_patient ON dnt_plans(company_id, patient_id);
CREATE INDEX dnt_plans_status ON dnt_plans(company_id, status);

-- Cada versão do orçamento é imutável depois de enviada; editar cria a próxima versão
CREATE TABLE dnt_plan_versions (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  plan_id TEXT NOT NULL REFERENCES dnt_plans(id),
  version INTEGER NOT NULL,
  total_cents INTEGER NOT NULL DEFAULT 0 CHECK (total_cents >= 0),
  sent_at TEXT,                                   -- safra do orçamento (indicador aprovado ÷ proposto)
  decided_at TEXT,
  signer_name TEXT CHECK (signer_name IS NULL OR length(signer_name) <= 120),
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  UNIQUE (plan_id, version)
);
CREATE INDEX dnt_versions_sent ON dnt_plan_versions(company_id, sent_at);

CREATE TABLE dnt_plan_items (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  plan_id TEXT NOT NULL REFERENCES dnt_plans(id),
  version_id TEXT NOT NULL REFERENCES dnt_plan_versions(id),
  patient_id TEXT NOT NULL REFERENCES hlt_patients(id),
  finding_id TEXT REFERENCES dnt_findings(id),
  tooth INTEGER,
  face TEXT CHECK (face IS NULL OR face IN ('O','M','D','V','L')),
  procedure TEXT NOT NULL CHECK (length(procedure) BETWEEN 1 AND 160),
  price_cents INTEGER NOT NULL DEFAULT 0 CHECK (price_cents >= 0),
  sort INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','approved','declined','scheduled','done','canceled')),
  decided_at TEXT,
  appointment_id TEXT REFERENCES sch_appointments(id),
  done_at TEXT,
  done_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX dnt_items_version ON dnt_plan_items(version_id);
CREATE INDEX dnt_items_status ON dnt_plan_items(company_id, status);
CREATE INDEX dnt_items_patient ON dnt_plan_items(company_id, patient_id, tooth);
