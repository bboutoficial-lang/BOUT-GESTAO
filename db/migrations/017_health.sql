-- BOUT Health (administrativo): pacientes (extensão do cliente), profissionais (ligados à agenda do BOUT Schedule) com
-- percentual de repasse, pacotes de sessões, sessões realizadas/faltas, retornos, repasses pagos pelo Finance e portal
-- individual do paciente (link). NÃO guarda dados clínicos: prontuário, evolução, exames e documentos clínicos ficam
-- para uma fase futura, condicionada a validação jurídica, profissional, técnica e de segurança.

CREATE TABLE hlt_patients (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  customer_id TEXT NOT NULL REFERENCES customers(id),
  birth_date TEXT CHECK (birth_date IS NULL OR birth_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  insurance TEXT CHECK (insurance IS NULL OR length(insurance) <= 80),            -- convênio ou "Particular"
  insurance_number TEXT CHECK (insurance_number IS NULL OR length(insurance_number) <= 40),
  emergency_name TEXT CHECK (emergency_name IS NULL OR length(emergency_name) <= 120),
  emergency_phone TEXT CHECK (emergency_phone IS NULL OR length(emergency_phone) <= 30),
  admin_notes TEXT CHECK (admin_notes IS NULL OR length(admin_notes) <= 1000),      -- só observações administrativas
  portal_token_hash TEXT,
  portal_created_at TEXT,
  archived_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (company_id, customer_id)
);
CREATE UNIQUE INDEX hlt_patients_portal ON hlt_patients(portal_token_hash) WHERE portal_token_hash IS NOT NULL;

CREATE TABLE hlt_professionals (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  resource_id TEXT NOT NULL REFERENCES sch_resources(id),                          -- agenda do profissional
  specialty TEXT CHECK (specialty IS NULL OR length(specialty) <= 80),
  council TEXT CHECK (council IS NULL OR length(council) <= 40),                   -- registro no conselho (ex.: CRM-SP 12345)
  repasse_bp INTEGER NOT NULL DEFAULT 0 CHECK (repasse_bp BETWEEN 0 AND 10000),
  archived_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (company_id, resource_id)
);

CREATE TABLE hlt_packages (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  patient_id TEXT NOT NULL REFERENCES hlt_patients(id),
  professional_id TEXT REFERENCES hlt_professionals(id),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  total_sessions INTEGER NOT NULL CHECK (total_sessions BETWEEN 1 AND 500),
  used_sessions INTEGER NOT NULL DEFAULT 0 CHECK (used_sessions >= 0),
  price_cents INTEGER NOT NULL DEFAULT 0 CHECK (price_cents >= 0),
  valid_until TEXT CHECK (valid_until IS NULL OR valid_until GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','finished','canceled')),
  fin_entry_id TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  CHECK (used_sessions <= total_sessions)
);
CREATE INDEX hlt_packages_patient ON hlt_packages(company_id, patient_id, status);

-- Repasses pagos (lote por profissional); cada sessão entra em um só lote
CREATE TABLE hlt_payouts (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  professional_id TEXT NOT NULL REFERENCES hlt_professionals(id),
  until_date TEXT NOT NULL CHECK (until_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  sessions INTEGER NOT NULL CHECK (sessions > 0),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  fin_entry_id TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX hlt_payouts_prof ON hlt_payouts(company_id, professional_id, created_at);

-- Sessões: atendimento realizado ou falta, de um agendamento (uma vez só) ou avulso
CREATE TABLE hlt_sessions (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  patient_id TEXT NOT NULL REFERENCES hlt_patients(id),
  professional_id TEXT NOT NULL REFERENCES hlt_professionals(id),
  appointment_id TEXT REFERENCES sch_appointments(id),
  package_id TEXT REFERENCES hlt_packages(id),
  date TEXT NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  status TEXT NOT NULL CHECK (status IN ('attended','no_show')),
  price_cents INTEGER NOT NULL DEFAULT 0 CHECK (price_cents >= 0),
  repasse_cents INTEGER NOT NULL DEFAULT 0 CHECK (repasse_cents >= 0),
  payout_id TEXT REFERENCES hlt_payouts(id),
  fin_entry_id TEXT,
  admin_notes TEXT CHECK (admin_notes IS NULL OR length(admin_notes) <= 500),
  canceled_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX hlt_sessions_appt ON hlt_sessions(appointment_id) WHERE appointment_id IS NOT NULL AND canceled_at IS NULL;
CREATE INDEX hlt_sessions_company ON hlt_sessions(company_id, date);
CREATE INDEX hlt_sessions_patient ON hlt_sessions(company_id, patient_id, date);

CREATE TABLE hlt_returns (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  patient_id TEXT NOT NULL REFERENCES hlt_patients(id),
  professional_id TEXT REFERENCES hlt_professionals(id),
  due_date TEXT NOT NULL CHECK (due_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  reason TEXT CHECK (reason IS NULL OR length(reason) <= 200),                     -- administrativo (ex.: "retorno de 30 dias")
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','scheduled','done','canceled')),
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX hlt_returns_due ON hlt_returns(company_id, status, due_date);
-- Permissões e funções padrão: syncCatalog (server/seed.js).
