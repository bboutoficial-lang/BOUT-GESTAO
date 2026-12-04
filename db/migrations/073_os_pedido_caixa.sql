-- Ordem de serviço completa: catálogo de serviços com preço (ex.: Troca de óleo), pagamentos recebidos na própria OS
-- (caixa: forma de pagamento, conta, estorno sem apagar) e fotos de entrada do veículo/equipamento.

CREATE TABLE ops_services (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
  price_cents INTEGER NOT NULL DEFAULT 0 CHECK (price_cents >= 0 AND price_cents <= 10000000000),
  cost_cents INTEGER NOT NULL DEFAULT 0 CHECK (cost_cents >= 0 AND cost_cents <= 10000000000),
  minutes INTEGER CHECK (minutes IS NULL OR minutes BETWEEN 1 AND 10000),          -- tempo estimado
  archived_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_ops_services_company ON ops_services(company_id, archived_at, name);

ALTER TABLE ops_items ADD COLUMN service_id TEXT REFERENCES ops_services(id);

CREATE TABLE ops_payments (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  order_id TEXT NOT NULL REFERENCES ops_orders(id) ON DELETE CASCADE,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0 AND amount_cents <= 100000000000),
  method TEXT NOT NULL CHECK (method IN ('pix','cash','debit_card','credit_card','transfer','boleto','check','other')),
  paid_date TEXT NOT NULL CHECK (paid_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  account_id TEXT REFERENCES fin_accounts(id),
  fin_entry_id TEXT REFERENCES fin_entries(id),                                   -- lançamento recebido no BOUT Finance
  note TEXT CHECK (note IS NULL OR length(note) <= 200),
  archived_at TEXT,                                                                -- estorno (nunca apaga)
  archive_reason TEXT CHECK (archive_reason IS NULL OR length(archive_reason) <= 300),
  archived_by TEXT REFERENCES users(id),
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX idx_ops_payments_company ON ops_payments(company_id, paid_date);
CREATE INDEX idx_ops_payments_order ON ops_payments(order_id);

ALTER TABLE ops_attachments ADD COLUMN stage TEXT CHECK (stage IS NULL OR stage IN ('entry','service','delivery'));

-- Uso da BOUT IA: também o pedido falado na OS (1 crédito por pedido montado pela IA)
CREATE TABLE ai_usage_v3 (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users(id),
  feature TEXT NOT NULL CHECK (feature IN ('doc_scan','mkt_ideas','agent','os_voice')),
  tokens_in INTEGER, tokens_out INTEGER,
  created_at TEXT NOT NULL
);
INSERT INTO ai_usage_v3 (id, company_id, user_id, feature, tokens_in, tokens_out, created_at) SELECT id, company_id, user_id, feature, tokens_in, tokens_out, created_at FROM ai_usage;
DROP TABLE ai_usage;
ALTER TABLE ai_usage_v3 RENAME TO ai_usage;
CREATE INDEX ai_usage_company ON ai_usage(company_id, created_at);
