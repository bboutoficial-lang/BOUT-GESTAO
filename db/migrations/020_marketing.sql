-- BOUT Marketing: planejamento estratégico, campanhas, investimento (lançado pela empresa), resultados registrados,
-- calendário editorial com roteiro e aprovação, e atribuição de negócios do CRM a campanhas.
-- Nenhuma métrica é inventada: CPL, CAC, ROAS, ROI e conversão são calculados só com o que foi registrado.

CREATE TABLE mkt_plans (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  period_start TEXT NOT NULL CHECK (period_start GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  period_end TEXT NOT NULL CHECK (period_end GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  objectives TEXT CHECK (objectives IS NULL OR length(objectives) <= 4000),
  audience TEXT CHECK (audience IS NULL OR length(audience) <= 4000),
  positioning TEXT CHECK (positioning IS NULL OR length(positioning) <= 4000),
  channels TEXT CHECK (channels IS NULL OR length(channels) <= 2000),
  budget_cents INTEGER CHECK (budget_cents IS NULL OR budget_cents >= 0),
  target_leads INTEGER CHECK (target_leads IS NULL OR target_leads >= 0),
  target_cpl_cents INTEGER CHECK (target_cpl_cents IS NULL OR target_cpl_cents >= 0),
  target_roas_bp INTEGER CHECK (target_roas_bp IS NULL OR target_roas_bp >= 0),   -- 30000 = ROAS 3,0
  archived_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (period_end >= period_start)
);
CREATE INDEX mkt_plans_company ON mkt_plans(company_id, archived_at, period_start);

CREATE TABLE mkt_campaigns (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  plan_id TEXT REFERENCES mkt_plans(id),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  objective TEXT NOT NULL DEFAULT 'leads' CHECK (objective IN ('awareness','engagement','leads','sales','retention','other')),
  channel TEXT NOT NULL DEFAULT 'instagram' CHECK (channel IN ('instagram','facebook','google','tiktok','linkedin','youtube','whatsapp','email','site','offline','other')),
  status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','active','paused','finished','canceled')),
  start_date TEXT CHECK (start_date IS NULL OR start_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  end_date TEXT CHECK (end_date IS NULL OR end_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  budget_cents INTEGER CHECK (budget_cents IS NULL OR budget_cents >= 0),
  notes TEXT CHECK (notes IS NULL OR length(notes) <= 2000),
  archived_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (company_id, name)
);
CREATE INDEX mkt_campaigns_company ON mkt_campaigns(company_id, archived_at, status);

-- Investimento realmente gasto (lançado pela empresa a partir da plataforma de anúncios ou da nota)
CREATE TABLE mkt_spend (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  campaign_id TEXT NOT NULL REFERENCES mkt_campaigns(id),
  date TEXT NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  notes TEXT CHECK (notes IS NULL OR length(notes) <= 300),
  fin_entry_id TEXT,
  archived_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX mkt_spend_campaign ON mkt_spend(company_id, campaign_id, date);

-- Resultados informados (ex.: relatório da plataforma): alcance, cliques, leads, vendas e receita
CREATE TABLE mkt_results (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  campaign_id TEXT NOT NULL REFERENCES mkt_campaigns(id),
  date TEXT NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  impressions INTEGER CHECK (impressions IS NULL OR impressions >= 0),
  clicks INTEGER CHECK (clicks IS NULL OR clicks >= 0),
  leads INTEGER CHECK (leads IS NULL OR leads >= 0),
  sales INTEGER CHECK (sales IS NULL OR sales >= 0),
  revenue_cents INTEGER CHECK (revenue_cents IS NULL OR revenue_cents >= 0),
  source TEXT CHECK (source IS NULL OR length(source) <= 120),                   -- de onde veio o número
  archived_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX mkt_results_campaign ON mkt_results(company_id, campaign_id, date);

-- Calendário editorial: ideia → roteiro → revisão → aprovado → agendado → publicado
CREATE TABLE mkt_posts (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  campaign_id TEXT REFERENCES mkt_campaigns(id),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 160),
  channel TEXT NOT NULL DEFAULT 'instagram' CHECK (channel IN ('instagram','facebook','google','tiktok','linkedin','youtube','whatsapp','email','site','offline','other')),
  format TEXT NOT NULL DEFAULT 'post' CHECK (format IN ('post','carousel','reels','story','video','article','email','ad','other')),
  planned_at TEXT CHECK (planned_at IS NULL OR planned_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]'),
  script TEXT CHECK (script IS NULL OR length(script) <= 8000),                   -- roteiro
  caption TEXT CHECK (caption IS NULL OR length(caption) <= 4000),                -- legenda
  status TEXT NOT NULL DEFAULT 'idea' CHECK (status IN ('idea','draft','review','approved','scheduled','published','canceled')),
  assignee_user_id TEXT REFERENCES users(id),
  review_note TEXT CHECK (review_note IS NULL OR length(review_note) <= 1000),
  approved_by TEXT REFERENCES users(id),
  approved_at TEXT,
  published_url TEXT CHECK (published_url IS NULL OR length(published_url) <= 500),
  published_at TEXT,
  archived_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX mkt_posts_cal ON mkt_posts(company_id, archived_at, planned_at);

-- Atribuição: negócio do CRM ligado a uma campanha
ALTER TABLE crm_deals ADD COLUMN campaign_id TEXT REFERENCES mkt_campaigns(id);
CREATE INDEX crm_deals_campaign ON crm_deals(company_id, campaign_id);
-- Permissões e funções padrão: syncCatalog (server/seed.js).
