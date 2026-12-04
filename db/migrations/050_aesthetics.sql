-- BOUT Estética (perfil Esteticista): avaliação → proposta com sessões → pacote. Saldo operacional (sessões) separado
-- do saldo financeiro (pagamentos). Cada sessão ocupa profissional, sala e equipamento na Agenda. Imagens só com
-- autorização por finalidade. Importação conferida (contagem por tipo, motivo da falha, reprocessar só o rejeitado).

CREATE TABLE est_evaluations (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  customer_id TEXT NOT NULL REFERENCES customers(id),
  professional_id TEXT REFERENCES sch_resources(id),
  complaint TEXT CHECK (complaint IS NULL OR length(complaint) <= 2000),        -- queixa principal
  findings TEXT CHECK (findings IS NULL OR length(findings) <= 4000),            -- avaliação do profissional
  suggestion TEXT CHECK (suggestion IS NULL OR length(suggestion) <= 2000),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','done')),
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_by TEXT REFERENCES users(id),
  updated_at TEXT NOT NULL,
  archived_at TEXT
);
CREATE INDEX est_evaluations_company ON est_evaluations(company_id, customer_id, archived_at);

CREATE TABLE est_packages (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  customer_id TEXT NOT NULL REFERENCES customers(id),
  evaluation_id TEXT REFERENCES est_evaluations(id),
  service_id TEXT REFERENCES sch_services(id),
  procedure TEXT NOT NULL CHECK (length(procedure) BETWEEN 1 AND 120),
  total_sessions INTEGER NOT NULL CHECK (total_sessions BETWEEN 1 AND 200),
  price_cents INTEGER NOT NULL DEFAULT 0 CHECK (price_cents >= 0),
  room_id TEXT REFERENCES sch_resources(id),
  equipment_id TEXT REFERENCES sch_resources(id),
  valid_until TEXT CHECK (valid_until IS NULL OR valid_until GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  status TEXT NOT NULL DEFAULT 'proposal' CHECK (status IN ('proposal','active','finished','canceled')),
  origin TEXT NOT NULL DEFAULT 'manual' CHECK (origin IN ('manual','import')),
  accepted_at TEXT,
  canceled_at TEXT,
  cancel_reason TEXT CHECK (cancel_reason IS NULL OR length(cancel_reason) <= 300),
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX est_packages_company ON est_packages(company_id, status, valid_until);
CREATE INDEX est_packages_customer ON est_packages(company_id, customer_id);

-- Sessões do pacote: agendada (ocupa a Agenda), realizada (baixa no saldo operacional) ou cancelada
CREATE TABLE est_sessions (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  package_id TEXT NOT NULL REFERENCES est_packages(id),
  appointment_id TEXT REFERENCES sch_appointments(id),
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','done','canceled')),
  origin TEXT NOT NULL DEFAULT 'manual' CHECK (origin IN ('manual','import')),
  done_on TEXT CHECK (done_on IS NULL OR done_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  done_by TEXT REFERENCES users(id),
  notes TEXT CHECK (notes IS NULL OR length(notes) <= 1000),
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX est_sessions_package ON est_sessions(company_id, package_id, status);
CREATE UNIQUE INDEX est_sessions_appt ON est_sessions(appointment_id) WHERE appointment_id IS NOT NULL;

-- Pagamentos do pacote (saldo financeiro); o lançamento no Financeiro é opcional (se o módulo estiver ativo)
CREATE TABLE est_payments (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  package_id TEXT NOT NULL REFERENCES est_packages(id),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  method TEXT NOT NULL CHECK (method IN ('cash','pix','debit','credit','other')),
  paid_on TEXT NOT NULL CHECK (paid_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  origin TEXT NOT NULL DEFAULT 'manual' CHECK (origin IN ('manual','import')),
  fin_entry_id TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX est_payments_package ON est_payments(company_id, package_id);

-- Autorização de uso de imagem por finalidade (acompanhamento, divulgação, ensino); revogável
CREATE TABLE est_image_consents (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  customer_id TEXT NOT NULL REFERENCES customers(id),
  purpose TEXT NOT NULL CHECK (purpose IN ('tracking','marketing','education')),
  granted_by_name TEXT NOT NULL CHECK (length(granted_by_name) BETWEEN 2 AND 120),
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  revoked_at TEXT,
  revoked_by TEXT REFERENCES users(id)
);
CREATE INDEX est_image_consents_customer ON est_image_consents(company_id, customer_id, purpose, revoked_at);

CREATE TABLE est_images (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  customer_id TEXT NOT NULL REFERENCES customers(id),
  package_id TEXT REFERENCES est_packages(id),
  session_id TEXT REFERENCES est_sessions(id),
  purpose TEXT NOT NULL CHECK (purpose IN ('tracking','marketing','education')),
  name TEXT CHECK (name IS NULL OR length(name) <= 160),
  mime TEXT NOT NULL CHECK (mime IN ('image/png','image/jpeg','image/webp')),
  size INTEGER NOT NULL CHECK (size > 0),
  data TEXT NOT NULL,
  taken_on TEXT NOT NULL CHECK (taken_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  origin TEXT NOT NULL DEFAULT 'manual' CHECK (origin IN ('manual','import')),
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  archived_at TEXT
);
CREATE INDEX est_images_customer ON est_images(company_id, customer_id, archived_at);

-- Importação conferida: cada linha vira um item com situação (ok/erro), motivo e o que foi criado
CREATE TABLE est_imports (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'review' CHECK (status IN ('review','released')),
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  released_at TEXT,
  released_by TEXT REFERENCES users(id)
);
CREATE INDEX est_imports_company ON est_imports(company_id, created_at);
CREATE TABLE est_import_items (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  import_id TEXT NOT NULL REFERENCES est_imports(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('package','session','image')),
  ref TEXT CHECK (ref IS NULL OR length(ref) <= 160),               -- identificação da linha (ref do pacote, data da sessão, nome do arquivo)
  parent_ref TEXT CHECK (parent_ref IS NULL OR length(parent_ref) <= 160),   -- pacote de referência (sessões e imagens)
  status TEXT NOT NULL CHECK (status IN ('ok','error')),
  error TEXT CHECK (error IS NULL OR length(error) <= 300),
  created_id TEXT,
  attempts INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);
CREATE INDEX est_import_items_import ON est_import_items(company_id, import_id, kind, status);
