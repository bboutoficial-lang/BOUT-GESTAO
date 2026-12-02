-- BOUT CRM: funis e etapas personalizáveis, negociações (leads e clientes), histórico de contatos, follow-ups,
-- propostas/orçamentos/contratos com itens, metas comerciais, comissões e motivos de perda.

CREATE TABLE crm_pipelines (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  sort INTEGER NOT NULL DEFAULT 0,
  archived_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX crm_pipelines_company ON crm_pipelines(company_id);

CREATE TABLE crm_stages (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  pipeline_id TEXT NOT NULL REFERENCES crm_pipelines(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  kind TEXT NOT NULL DEFAULT 'open' CHECK (kind IN ('open','won','lost')),
  probability INTEGER NOT NULL DEFAULT 0 CHECK (probability BETWEEN 0 AND 100),
  sort INTEGER NOT NULL DEFAULT 0,
  archived_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX crm_stages_pipeline ON crm_stages(company_id, pipeline_id, sort);

CREATE TABLE crm_deals (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  unit_id TEXT REFERENCES units(id),
  pipeline_id TEXT NOT NULL REFERENCES crm_pipelines(id),
  stage_id TEXT NOT NULL REFERENCES crm_stages(id),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 160),
  value_cents INTEGER NOT NULL DEFAULT 0 CHECK (value_cents >= 0 AND value_cents <= 100000000000),
  customer_id TEXT REFERENCES customers(id),
  lead_name TEXT CHECK (lead_name IS NULL OR length(lead_name) <= 120),
  lead_company TEXT CHECK (lead_company IS NULL OR length(lead_company) <= 120),
  lead_phone TEXT CHECK (lead_phone IS NULL OR length(lead_phone) <= 30),
  lead_email TEXT CHECK (lead_email IS NULL OR length(lead_email) <= 160),
  source TEXT CHECK (source IS NULL OR length(source) <= 60),
  owner_user_id TEXT REFERENCES users(id),
  expected_close TEXT CHECK (expected_close IS NULL OR expected_close GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  next_followup TEXT CHECK (next_followup IS NULL OR next_followup GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','won','lost')),
  won_at TEXT,
  lost_at TEXT,
  lost_reason TEXT CHECK (lost_reason IS NULL OR length(lost_reason) <= 160),
  commission_bp INTEGER CHECK (commission_bp IS NULL OR commission_bp BETWEEN 0 AND 10000),   -- comissão em centésimos de % (500 = 5%)
  notes TEXT CHECK (notes IS NULL OR length(notes) <= 4000),
  position INTEGER NOT NULL DEFAULT 0,
  fin_entry_id TEXT,
  archived_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (customer_id IS NOT NULL OR lead_name IS NOT NULL)
);
CREATE INDEX crm_deals_board ON crm_deals(company_id, pipeline_id, stage_id, position);
CREATE INDEX crm_deals_owner ON crm_deals(company_id, owner_user_id, status);
CREATE INDEX crm_deals_followup ON crm_deals(company_id, next_followup);
CREATE INDEX crm_deals_closed ON crm_deals(company_id, status, won_at);
CREATE UNIQUE INDEX crm_deals_fin ON crm_deals(fin_entry_id) WHERE fin_entry_id IS NOT NULL;

CREATE TABLE crm_activities (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  deal_id TEXT NOT NULL REFERENCES crm_deals(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('note','call','whatsapp','email','meeting','followup','stage','won','lost','proposal','reopen')),
  body TEXT CHECK (body IS NULL OR length(body) <= 4000),
  due_date TEXT CHECK (due_date IS NULL OR due_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  done_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX crm_activities_deal ON crm_activities(company_id, deal_id, created_at);
CREATE INDEX crm_activities_due ON crm_activities(company_id, kind, done_at, due_date);

CREATE TABLE crm_proposals (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  deal_id TEXT NOT NULL REFERENCES crm_deals(id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  kind TEXT NOT NULL DEFAULT 'proposal' CHECK (kind IN ('proposal','quote','contract')),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 160),
  discount_cents INTEGER NOT NULL DEFAULT 0 CHECK (discount_cents >= 0),
  valid_until TEXT CHECK (valid_until IS NULL OR valid_until GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  terms TEXT CHECK (terms IS NULL OR length(terms) <= 20000),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','sent','accepted','rejected')),
  archived_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (company_id, number)
);
CREATE INDEX crm_proposals_deal ON crm_proposals(company_id, deal_id);

CREATE TABLE crm_proposal_items (
  id TEXT PRIMARY KEY,
  proposal_id TEXT NOT NULL REFERENCES crm_proposals(id) ON DELETE CASCADE,
  description TEXT NOT NULL CHECK (length(description) BETWEEN 1 AND 300),
  quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 1000000),
  unit_cents INTEGER NOT NULL CHECK (unit_cents >= 0 AND unit_cents <= 10000000000),
  sort INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX crm_proposal_items_p ON crm_proposal_items(proposal_id, sort);

-- Metas comerciais por mês: user_id NULL = meta da equipe
CREATE TABLE crm_goals (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users(id),
  month TEXT NOT NULL CHECK (month GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]'),
  target_cents INTEGER NOT NULL CHECK (target_cents >= 0),
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX crm_goals_uq ON crm_goals(company_id, month, COALESCE(user_id, ''));

INSERT OR IGNORE INTO permissions (key, module_key, name) SELECT 'crm.view', 'crm', 'Ver as próprias negociações' WHERE EXISTS (SELECT 1 FROM modules WHERE key='crm');
INSERT OR IGNORE INTO permissions (key, module_key, name) SELECT 'crm.view_all', 'crm', 'Ver negociações de toda a equipe' WHERE EXISTS (SELECT 1 FROM modules WHERE key='crm');
INSERT OR IGNORE INTO permissions (key, module_key, name) SELECT 'crm.manage', 'crm', 'Criar e mover negociações, propostas e follow-ups' WHERE EXISTS (SELECT 1 FROM modules WHERE key='crm');
INSERT OR IGNORE INTO permissions (key, module_key, name) SELECT 'crm.settings', 'crm', 'Configurar funis, etapas e metas comerciais' WHERE EXISTS (SELECT 1 FROM modules WHERE key='crm');
INSERT OR IGNORE INTO role_permissions (role_id, permission_key)
  SELECT r.id, p.key FROM roles r JOIN permissions p ON p.key IN ('crm.view','crm.view_all','crm.manage','crm.settings') WHERE r.key = 'manager' AND r.is_system = 1;
INSERT OR IGNORE INTO role_permissions (role_id, permission_key)
  SELECT r.id, p.key FROM roles r JOIN permissions p ON p.key IN ('crm.view','crm.manage') WHERE r.key = 'sales' AND r.is_system = 1;
INSERT OR IGNORE INTO role_permissions (role_id, permission_key)
  SELECT r.id, p.key FROM roles r JOIN permissions p ON p.key IN ('crm.view','crm.view_all') WHERE r.key = 'marketing' AND r.is_system = 1;
