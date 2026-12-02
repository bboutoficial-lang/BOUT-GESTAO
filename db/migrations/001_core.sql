-- BOUT ONE · migration 001 · núcleo multiempresa
-- Datas em texto ISO-8601 (UTC). IDs em UUID texto. Valores monetários em centavos (INTEGER).

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  email TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK (email LIKE '%_@_%._%'),
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  email_verified_at TEXT,
  mfa_secret TEXT,
  mfa_enabled_at TEXT,
  is_platform_admin INTEGER NOT NULL DEFAULT 0 CHECK (is_platform_admin IN (0,1)),
  disabled_at TEXT,
  last_login_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE companies (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  segment TEXT,
  employees_range TEXT CHECK (employees_range IS NULL OR employees_range IN ('1','2-5','6-20','21-50','51-200','200+')),
  units_planned INTEGER CHECK (units_planned IS NULL OR units_planned BETWEEN 1 AND 999),
  sells_products INTEGER CHECK (sells_products IS NULL OR sells_products IN (0,1)),
  provides_services INTEGER CHECK (provides_services IS NULL OR provides_services IN (0,1)),
  uses_scheduling INTEGER CHECK (uses_scheduling IS NULL OR uses_scheduling IN (0,1)),
  has_inventory INTEGER CHECK (has_inventory IS NULL OR has_inventory IN (0,1)),
  sells_online INTEGER CHECK (sells_online IS NULL OR sells_online IN (0,1)),
  has_sales_team INTEGER CHECK (has_sales_team IS NULL OR has_sales_team IN (0,1)),
  onboarding_completed_at TEXT,
  require_mfa_admins INTEGER NOT NULL DEFAULT 0 CHECK (require_mfa_admins IN (0,1)),
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE company_goals (
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  goal TEXT NOT NULL,
  PRIMARY KEY (company_id, goal)
);

CREATE TABLE units (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  city TEXT,
  is_primary INTEGER NOT NULL DEFAULT 0 CHECK (is_primary IN (0,1)),
  archived_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (company_id, name)
);
CREATE INDEX units_company ON units(company_id);

-- Catálogo global (mantido pelo código em server/catalog.js)
CREATE TABLE modules (
  key TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  icon TEXT NOT NULL,
  category TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('available','planned')),
  is_core INTEGER NOT NULL DEFAULT 0 CHECK (is_core IN (0,1)),
  always_on INTEGER NOT NULL DEFAULT 0 CHECK (always_on IN (0,1)),
  sort INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE module_features (
  module_key TEXT NOT NULL REFERENCES modules(key) ON DELETE CASCADE,
  feature TEXT NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (module_key, feature)
);

CREATE TABLE module_dependencies (
  module_key TEXT NOT NULL REFERENCES modules(key) ON DELETE CASCADE,
  depends_on TEXT NOT NULL REFERENCES modules(key) ON DELETE CASCADE,
  PRIMARY KEY (module_key, depends_on),
  CHECK (module_key <> depends_on)
);

CREATE TABLE permissions (
  key TEXT PRIMARY KEY,
  module_key TEXT REFERENCES modules(key),
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT ''
);

CREATE TABLE plans (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  price_cents INTEGER CHECK (price_cents IS NULL OR price_cents >= 0),
  currency TEXT NOT NULL DEFAULT 'BRL',
  billing_period TEXT NOT NULL DEFAULT 'month' CHECK (billing_period IN ('month','year','custom')),
  ai_monthly_limit INTEGER,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  sort INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE plan_benefits (
  plan_id TEXT NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
  benefit TEXT NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (plan_id, benefit)
);

CREATE TABLE plan_modules (
  plan_id TEXT NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
  module_key TEXT NOT NULL REFERENCES modules(key) ON DELETE CASCADE,
  PRIMARY KEY (plan_id, module_key)
);

CREATE TABLE subscriptions (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL UNIQUE REFERENCES companies(id) ON DELETE CASCADE,
  plan_id TEXT NOT NULL REFERENCES plans(id),
  status TEXT NOT NULL CHECK (status IN ('manual','trial','active','past_due','canceled')),
  started_at TEXT NOT NULL,
  current_period_end TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Funções e permissões por empresa
CREATE TABLE roles (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  description TEXT NOT NULL DEFAULT '',
  is_system INTEGER NOT NULL DEFAULT 0 CHECK (is_system IN (0,1)),
  created_at TEXT NOT NULL,
  UNIQUE (company_id, key)
);

CREATE TABLE role_permissions (
  role_id TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  permission_key TEXT NOT NULL REFERENCES permissions(key) ON DELETE CASCADE,
  PRIMARY KEY (role_id, permission_key)
);

CREATE TABLE memberships (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_id TEXT NOT NULL REFERENCES roles(id),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (company_id, user_id)
);
CREATE INDEX memberships_user ON memberships(user_id);

CREATE TABLE membership_permissions (
  membership_id TEXT NOT NULL REFERENCES memberships(id) ON DELETE CASCADE,
  permission_key TEXT NOT NULL REFERENCES permissions(key) ON DELETE CASCADE,
  effect TEXT NOT NULL CHECK (effect IN ('grant','deny')),
  PRIMARY KEY (membership_id, permission_key)
);

CREATE TABLE invites (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  email TEXT NOT NULL COLLATE NOCASE,
  role_id TEXT NOT NULL REFERENCES roles(id),
  token_hash TEXT NOT NULL UNIQUE,
  invited_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  accepted_at TEXT,
  revoked_at TEXT
);
CREATE INDEX invites_company ON invites(company_id);

-- Sessões e tokens (armazenados só como hash SHA-256)
CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  active_company_id TEXT REFERENCES companies(id) ON DELETE SET NULL,
  persistent INTEGER NOT NULL DEFAULT 0 CHECK (persistent IN (0,1)),
  ip TEXT,
  user_agent TEXT,
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX sessions_user ON sessions(user_id);

CREATE TABLE auth_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('reset','verify','mfa_ticket')),
  persistent INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT
);

-- Módulos ativos e nomenclatura por empresa
CREATE TABLE company_modules (
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  module_key TEXT NOT NULL REFERENCES modules(key),
  enabled INTEGER NOT NULL CHECK (enabled IN (0,1)),
  changed_at TEXT NOT NULL,
  changed_by TEXT REFERENCES users(id),
  PRIMARY KEY (company_id, module_key)
);

CREATE TABLE module_labels (
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  module_key TEXT NOT NULL REFERENCES modules(key),
  label TEXT NOT NULL CHECK (length(label) BETWEEN 1 AND 40),
  PRIMARY KEY (company_id, module_key)
);

-- Temas e identidade visual
CREATE TABLE themes (
  id TEXT PRIMARY KEY,
  company_id TEXT REFERENCES companies(id) ON DELETE CASCADE, -- NULL = tema predefinido BOUT
  preset_key TEXT UNIQUE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  tokens_light TEXT NOT NULL, -- JSON validado em server/themes.js
  tokens_dark TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX themes_company ON themes(company_id);

CREATE TABLE company_branding (
  company_id TEXT PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
  theme_id TEXT NOT NULL REFERENCES themes(id),
  color_mode TEXT NOT NULL DEFAULT 'auto' CHECK (color_mode IN ('light','dark','auto')),
  display_name TEXT CHECK (display_name IS NULL OR length(display_name) <= 80),
  logo_data TEXT CHECK (logo_data IS NULL OR length(logo_data) <= 400000),
  icon_data TEXT CHECK (icon_data IS NULL OR length(icon_data) <= 200000),
  updated_at TEXT NOT NULL,
  updated_by TEXT REFERENCES users(id)
);

CREATE TABLE user_preferences (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  key TEXT NOT NULL CHECK (key IN ('nav','dashboard')),
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, company_id, key)
);

-- Entidades centrais
CREATE TABLE customers (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  unit_id TEXT REFERENCES units(id),
  kind TEXT NOT NULL DEFAULT 'pf' CHECK (kind IN ('pf','pj')),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  document TEXT,
  email TEXT,
  phone TEXT,
  city TEXT,
  notes TEXT CHECK (notes IS NULL OR length(notes) <= 4000),
  owner_user_id TEXT REFERENCES users(id),
  archived_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX customers_company ON customers(company_id, archived_at, name);
CREATE INDEX customers_created ON customers(company_id, created_at);

CREATE TABLE products (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  sku TEXT,
  price_cents INTEGER NOT NULL DEFAULT 0 CHECK (price_cents >= 0),
  cost_cents INTEGER NOT NULL DEFAULT 0 CHECK (cost_cents >= 0),
  archived_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (company_id, sku)
);

CREATE TABLE services (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  duration_min INTEGER CHECK (duration_min IS NULL OR duration_min > 0),
  price_cents INTEGER NOT NULL DEFAULT 0 CHECK (price_cents >= 0),
  archived_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE tasks (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  unit_id TEXT REFERENCES units(id),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  description TEXT CHECK (description IS NULL OR length(description) <= 4000),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','done','canceled')),
  priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low','medium','high','urgent')),
  due_date TEXT CHECK (due_date IS NULL OR due_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  assignee_user_id TEXT REFERENCES users(id),
  customer_id TEXT REFERENCES customers(id),
  completed_at TEXT,
  archived_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX tasks_company ON tasks(company_id, status, due_date);
CREATE INDEX tasks_assignee ON tasks(company_id, assignee_user_id);

CREATE TABLE events (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  unit_id TEXT REFERENCES units(id),
  title TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'meeting',
  starts_at TEXT NOT NULL,
  ends_at TEXT NOT NULL,
  customer_id TEXT REFERENCES customers(id),
  owner_user_id TEXT REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','confirmed','done','canceled','no_show')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (ends_at > starts_at)
);
CREATE INDEX events_company ON events(company_id, starts_at);

CREATE TABLE user_notes (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 1000),
  done_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX notes_user ON user_notes(company_id, user_id);

CREATE TABLE notifications (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT,
  link TEXT,
  dedupe_key TEXT UNIQUE,
  read_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX notifications_user ON notifications(company_id, user_id, read_at);

CREATE TABLE audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id TEXT REFERENCES companies(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT,
  changes_json TEXT,
  ip TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX audit_company ON audit_logs(company_id, created_at);
