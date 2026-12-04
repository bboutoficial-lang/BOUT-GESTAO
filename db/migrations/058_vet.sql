-- Perfil Veterinário (sobre o BOUT Pet): prontuário animal por pet (rascunho com revisão → assinado), peso com data,
-- anexos por evento, retornos por animal, identificador do animal (microchip/registro) e link do tutor com os
-- documentos liberados. Conteúdo clínico e anexos criptografados.
ALTER TABLE pet_pets ADD COLUMN identifier TEXT CHECK (identifier IS NULL OR length(identifier) <= 40);

CREATE TABLE vet_records (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  pet_id TEXT NOT NULL REFERENCES pet_pets(id),
  customer_id TEXT NOT NULL REFERENCES customers(id),              -- tutor no momento do registro
  visit_id TEXT REFERENCES pet_visits(id),
  kind TEXT NOT NULL DEFAULT 'consult' CHECK (kind IN ('consult','vaccine','exam','procedure','note')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','signed')),
  content_enc TEXT NOT NULL,
  draft_rev INTEGER NOT NULL DEFAULT 0,
  content_hash TEXT,
  signer_name TEXT,
  signer_council TEXT CHECK (signer_council IS NULL OR length(signer_council) <= 40),
  signed_at TEXT,
  released_at TEXT,                                                 -- liberado ao tutor
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT,
  CHECK (status = 'draft' OR archived_at IS NULL)
);
CREATE INDEX vet_records_pet ON vet_records(company_id, pet_id, created_at);
CREATE INDEX vet_records_status ON vet_records(company_id, status);
CREATE UNIQUE INDEX vet_records_visit ON vet_records(visit_id) WHERE visit_id IS NOT NULL AND archived_at IS NULL;

CREATE TABLE vet_weights (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  pet_id TEXT NOT NULL REFERENCES pet_pets(id),
  date TEXT NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  weight_g INTEGER NOT NULL CHECK (weight_g BETWEEN 1 AND 200000),
  record_id TEXT REFERENCES vet_records(id),
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX vet_weights_pet ON vet_weights(company_id, pet_id, date);

CREATE TABLE vet_attachments (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  pet_id TEXT NOT NULL REFERENCES pet_pets(id),
  record_id TEXT REFERENCES vet_records(id),
  name TEXT CHECK (name IS NULL OR length(name) <= 120),
  data_enc TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  archived_at TEXT
);
CREATE INDEX vet_attachments_pet ON vet_attachments(company_id, pet_id, archived_at);

CREATE TABLE vet_returns (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  pet_id TEXT NOT NULL REFERENCES pet_pets(id),
  record_id TEXT REFERENCES vet_records(id),
  due_date TEXT NOT NULL CHECK (due_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  reason TEXT CHECK (reason IS NULL OR length(reason) <= 200),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','done','canceled')),
  done_at TEXT,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX vet_returns_due ON vet_returns(company_id, status, due_date);
CREATE INDEX vet_returns_pet ON vet_returns(company_id, pet_id);

CREATE TABLE vet_tutor_links (
  customer_id TEXT PRIMARY KEY REFERENCES customers(id),
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  revoked_at TEXT
);
