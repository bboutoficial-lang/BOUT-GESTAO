-- BOUT ONE · migration 002 · pagamentos (assinatura mensal e cobrança única)

ALTER TABLE subscriptions ADD COLUMN gateway TEXT;
ALTER TABLE subscriptions ADD COLUMN gateway_subscription_id TEXT;
ALTER TABLE subscriptions ADD COLUMN pending_plan_id TEXT REFERENCES plans(id);
ALTER TABLE subscriptions ADD COLUMN canceled_at TEXT;
ALTER TABLE subscriptions ADD COLUMN past_due_since TEXT;
CREATE UNIQUE INDEX subscriptions_gateway ON subscriptions(gateway_subscription_id) WHERE gateway_subscription_id IS NOT NULL;

-- Dados de cobrança da empresa (nunca guardamos dados de cartão)
CREATE TABLE billing_profiles (
  company_id TEXT PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
  legal_name TEXT NOT NULL CHECK (length(legal_name) BETWEEN 2 AND 120),
  cpf_cnpj TEXT NOT NULL CHECK (length(cpf_cnpj) IN (11, 14)),
  email TEXT NOT NULL,
  phone TEXT,
  gateway_customer_id TEXT UNIQUE,
  updated_at TEXT NOT NULL,
  updated_by TEXT REFERENCES users(id)
);

-- Cobranças: mensalidades da assinatura e cobranças únicas
CREATE TABLE charges (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('subscription','one_time')),
  description TEXT NOT NULL CHECK (length(description) BETWEEN 1 AND 300),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','overdue','refunded','canceled')),
  due_date TEXT NOT NULL,
  paid_at TEXT,
  plan_id TEXT REFERENCES plans(id),
  gateway TEXT,
  gateway_payment_id TEXT UNIQUE,
  gateway_subscription_id TEXT,
  invoice_url TEXT,
  last_checked_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX charges_company ON charges(company_id, due_date);
CREATE INDEX charges_open ON charges(status, last_checked_at);

-- Eventos recebidos do gateway (idempotência: o mesmo evento nunca é processado duas vezes)
CREATE TABLE billing_events (
  id TEXT PRIMARY KEY,
  gateway TEXT NOT NULL,
  event TEXT NOT NULL,
  payload TEXT NOT NULL,
  received_at TEXT NOT NULL,
  processed_at TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  error TEXT
);
CREATE INDEX billing_events_pending ON billing_events(processed_at, attempts);

-- Execuções das rotinas automáticas
CREATE TABLE job_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  ok INTEGER,
  detail TEXT
);
CREATE INDEX job_runs_job ON job_runs(job, started_at);
