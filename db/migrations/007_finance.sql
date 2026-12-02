-- BOUT Finance: contas (banco, caixa, cartão), categorias, centros de custo, lançamentos (a pagar e a receber),
-- parcelamentos e recorrências, transferências entre contas e metas mensais. Dinheiro sempre em centavos (inteiro).

CREATE TABLE fin_accounts (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  kind TEXT NOT NULL DEFAULT 'bank' CHECK (kind IN ('bank','cash','card','wallet','other')),
  opening_balance_cents INTEGER NOT NULL DEFAULT 0,
  archived_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX fin_accounts_company ON fin_accounts(company_id);

CREATE TABLE fin_categories (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('income','expense')),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  -- despesas: 'variable' (custo variável, entra na margem de contribuição) ou 'fixed' (despesa fixa)
  nature TEXT CHECK (nature IS NULL OR nature IN ('variable','fixed')),
  archived_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (company_id, kind, name)
);
CREATE INDEX fin_categories_company ON fin_categories(company_id, kind);

CREATE TABLE fin_cost_centers (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  archived_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (company_id, name)
);

CREATE TABLE fin_entries (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  unit_id TEXT REFERENCES units(id),
  kind TEXT NOT NULL CHECK (kind IN ('income','expense')),
  description TEXT NOT NULL CHECK (length(description) BETWEEN 1 AND 200),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0 AND amount_cents <= 100000000000),
  due_date TEXT NOT NULL CHECK (due_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  competence_date TEXT NOT NULL CHECK (competence_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  paid_date TEXT CHECK (paid_date IS NULL OR paid_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  account_id TEXT REFERENCES fin_accounts(id),
  category_id TEXT REFERENCES fin_categories(id),
  cost_center_id TEXT REFERENCES fin_cost_centers(id),
  customer_id TEXT REFERENCES customers(id),
  document TEXT CHECK (document IS NULL OR length(document) <= 60),
  notes TEXT CHECK (notes IS NULL OR length(notes) <= 2000),
  group_id TEXT,                                   -- parcelas ou recorrência criadas juntas
  group_kind TEXT CHECK (group_kind IS NULL OR group_kind IN ('installment','recurrence')),
  group_index INTEGER,
  group_total INTEGER,
  import_key TEXT,                                 -- evita importar a mesma linha de planilha duas vezes
  canceled_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (paid_date IS NULL OR account_id IS NOT NULL)
);
CREATE INDEX fin_entries_due ON fin_entries(company_id, due_date);
CREATE INDEX fin_entries_paid ON fin_entries(company_id, paid_date);
CREATE INDEX fin_entries_comp ON fin_entries(company_id, competence_date);
CREATE INDEX fin_entries_group ON fin_entries(company_id, group_id);
CREATE UNIQUE INDEX fin_entries_import ON fin_entries(company_id, import_key) WHERE import_key IS NOT NULL;

CREATE TABLE fin_transfers (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  from_account_id TEXT NOT NULL REFERENCES fin_accounts(id),
  to_account_id TEXT NOT NULL REFERENCES fin_accounts(id),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0 AND amount_cents <= 100000000000),
  date TEXT NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  description TEXT CHECK (description IS NULL OR length(description) <= 200),
  canceled_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  CHECK (from_account_id <> to_account_id)
);
CREATE INDEX fin_transfers_company ON fin_transfers(company_id, date);

CREATE TABLE fin_goals (
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  month TEXT NOT NULL CHECK (month GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]'),
  revenue_goal_cents INTEGER CHECK (revenue_goal_cents IS NULL OR revenue_goal_cents >= 0),
  expense_limit_cents INTEGER CHECK (expense_limit_cents IS NULL OR expense_limit_cents >= 0),
  updated_by TEXT REFERENCES users(id),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (company_id, month)
);

-- Permissões do módulo nas funções "Financeiro" e "Gestor" já existentes (proprietário e administrador recebem tudo na inicialização)
INSERT OR IGNORE INTO permissions (key, module_key, name)
  SELECT 'finance.view', 'finance', 'Ver financeiro e relatórios financeiros' WHERE EXISTS (SELECT 1 FROM modules WHERE key='finance');
INSERT OR IGNORE INTO permissions (key, module_key, name)
  SELECT 'finance.manage', 'finance', 'Lançar, baixar e editar contas a pagar e a receber' WHERE EXISTS (SELECT 1 FROM modules WHERE key='finance');
INSERT OR IGNORE INTO role_permissions (role_id, permission_key)
  SELECT r.id, p.key FROM roles r JOIN permissions p ON p.key IN ('finance.view','finance.manage') WHERE r.key = 'finance' AND r.is_system = 1;
INSERT OR IGNORE INTO role_permissions (role_id, permission_key)
  SELECT r.id, 'finance.view' FROM roles r JOIN permissions p ON p.key = 'finance.view' WHERE r.key = 'manager' AND r.is_system = 1;
