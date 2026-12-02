-- BOUT People: colaboradores, cargos (funções e responsabilidades), organograma (gestor direto), jornada e disponibilidade,
-- metas individuais e coletivas, comissões e repasses (pagamento vira despesa no Finance), reuniões individuais,
-- feedbacks, treinamentos, histórico de entregas e indicadores (calculados das tarefas e metas).

CREATE TABLE ppl_positions (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  department TEXT CHECK (department IS NULL OR length(department) <= 80),
  description TEXT CHECK (description IS NULL OR length(description) <= 2000),
  responsibilities TEXT CHECK (responsibilities IS NULL OR length(responsibilities) <= 4000),
  archived_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (company_id, name)
);

CREATE TABLE ppl_employees (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  user_id TEXT REFERENCES users(id),                                        -- acesso ao sistema (opcional)
  position_id TEXT REFERENCES ppl_positions(id),
  manager_id TEXT REFERENCES ppl_employees(id),                             -- organograma
  unit_id TEXT REFERENCES units(id),
  email TEXT CHECK (email IS NULL OR length(email) <= 160),
  phone TEXT CHECK (phone IS NULL OR length(phone) <= 30),
  hire_date TEXT CHECK (hire_date IS NULL OR hire_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','vacation','leave','terminated')),
  contract TEXT CHECK (contract IS NULL OR contract IN ('clt','pj','intern','freelancer','partner','other')),
  weekly_hours INTEGER CHECK (weekly_hours IS NULL OR weekly_hours BETWEEN 0 AND 80),
  schedule TEXT CHECK (schedule IS NULL OR length(schedule) <= 500),        -- jornada
  availability TEXT CHECK (availability IS NULL OR length(availability) <= 500),
  commission_bp INTEGER NOT NULL DEFAULT 0 CHECK (commission_bp BETWEEN 0 AND 10000),  -- % em centésimos (500 = 5%)
  notes TEXT CHECK (notes IS NULL OR length(notes) <= 4000),
  archived_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX ppl_employees_company ON ppl_employees(company_id, archived_at, status);
CREATE UNIQUE INDEX ppl_employees_user ON ppl_employees(company_id, user_id) WHERE user_id IS NOT NULL AND archived_at IS NULL;

-- Metas: employee_id nulo = meta coletiva. Valores inteiros (em centavos quando unit='money')
CREATE TABLE ppl_goals (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  employee_id TEXT REFERENCES ppl_employees(id),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 160),
  unit TEXT NOT NULL DEFAULT 'number' CHECK (unit IN ('number','money','percent')),
  target_value INTEGER NOT NULL CHECK (target_value > 0),
  current_value INTEGER NOT NULL DEFAULT 0 CHECK (current_value >= 0),
  start_date TEXT NOT NULL CHECK (start_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  end_date TEXT NOT NULL CHECK (end_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  archived_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (end_date >= start_date)
);
CREATE INDEX ppl_goals_company ON ppl_goals(company_id, end_date);

-- Comissões e repasses; ao pagar gera despesa paga no Finance (uma vez só)
CREATE TABLE ppl_commissions (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  employee_id TEXT NOT NULL REFERENCES ppl_employees(id),
  kind TEXT NOT NULL DEFAULT 'commission' CHECK (kind IN ('commission','transfer','bonus')),
  description TEXT NOT NULL CHECK (length(description) BETWEEN 1 AND 200),
  reference_date TEXT NOT NULL CHECK (reference_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  base_cents INTEGER CHECK (base_cents IS NULL OR base_cents >= 0),
  rate_bp INTEGER CHECK (rate_bp IS NULL OR rate_bp BETWEEN 0 AND 10000),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','canceled')),
  paid_at TEXT,
  fin_entry_id TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX ppl_commissions_company ON ppl_commissions(company_id, status, reference_date);
CREATE UNIQUE INDEX ppl_commissions_fin ON ppl_commissions(fin_entry_id) WHERE fin_entry_id IS NOT NULL;

-- Reuniões individuais, feedbacks e treinamentos
CREATE TABLE ppl_meetings (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  employee_id TEXT NOT NULL REFERENCES ppl_employees(id),
  date TEXT NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  notes TEXT CHECK (notes IS NULL OR length(notes) <= 4000),
  next_steps TEXT CHECK (next_steps IS NULL OR length(next_steps) <= 2000),
  archived_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX ppl_meetings_emp ON ppl_meetings(company_id, employee_id, date);

CREATE TABLE ppl_feedbacks (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  employee_id TEXT NOT NULL REFERENCES ppl_employees(id),
  kind TEXT NOT NULL CHECK (kind IN ('positive','constructive','neutral')),
  text TEXT NOT NULL CHECK (length(text) BETWEEN 1 AND 2000),
  archived_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX ppl_feedbacks_emp ON ppl_feedbacks(company_id, employee_id, created_at);

CREATE TABLE ppl_trainings (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  employee_id TEXT NOT NULL REFERENCES ppl_employees(id),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 160),
  provider TEXT CHECK (provider IS NULL OR length(provider) <= 120),
  hours INTEGER CHECK (hours IS NULL OR hours BETWEEN 0 AND 10000),
  completed_date TEXT CHECK (completed_date IS NULL OR completed_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  expires_date TEXT CHECK (expires_date IS NULL OR expires_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  archived_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX ppl_trainings_emp ON ppl_trainings(company_id, employee_id);

INSERT OR IGNORE INTO permissions (key, module_key, name) SELECT 'people.view', 'people', 'Ver colaboradores, organograma e metas' WHERE EXISTS (SELECT 1 FROM modules WHERE key='people');
INSERT OR IGNORE INTO permissions (key, module_key, name) SELECT 'people.manage', 'people', 'Gerir colaboradores, metas, feedbacks, reuniões e treinamentos' WHERE EXISTS (SELECT 1 FROM modules WHERE key='people');
INSERT OR IGNORE INTO permissions (key, module_key, name) SELECT 'people.pay', 'people', 'Lançar e pagar comissões e repasses' WHERE EXISTS (SELECT 1 FROM modules WHERE key='people');
INSERT OR IGNORE INTO role_permissions (role_id, permission_key)
  SELECT r.id, p.key FROM roles r JOIN permissions p ON p.key IN ('people.view','people.manage') WHERE r.key = 'manager' AND r.is_system = 1;
INSERT OR IGNORE INTO role_permissions (role_id, permission_key)
  SELECT r.id, p.key FROM roles r JOIN permissions p ON p.key IN ('people.view','people.pay') WHERE r.key = 'finance' AND r.is_system = 1;
