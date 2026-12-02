-- BOUT IA: disponível em todos os planos, com créditos (perguntas) por mês conforme o plano.
-- START 30 · ESSENTIAL 100 · GROWTH 300 · ENTERPRISE sob medida (definido por empresa no Painel BOUT).
UPDATE plans SET ai_monthly_limit = 30 WHERE id = 'start';
UPDATE plans SET ai_monthly_limit = 100 WHERE id = 'essential';
UPDATE plans SET ai_monthly_limit = 300 WHERE id = 'growth';
UPDATE plans SET ai_monthly_limit = NULL WHERE id = 'enterprise';
INSERT OR IGNORE INTO plan_modules (plan_id, module_key) SELECT id, 'intelligence' FROM plans;

-- Limite sob medida por empresa (Enterprise ou ajuste comercial). NULL = usa o limite do plano.
ALTER TABLE companies ADD COLUMN ai_monthly_limit INTEGER CHECK (ai_monthly_limit IS NULL OR ai_monthly_limit BETWEEN 0 AND 100000);

-- Ativa a BOUT IA nas empresas existentes (cada empresa pode desligar em Módulos)
INSERT OR IGNORE INTO company_modules (company_id, module_key, enabled, changed_at)
  SELECT id, 'intelligence', 1, strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM companies;

CREATE TABLE ai_conversations (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  archived_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_ai_conv_company_user ON ai_conversations(company_id, user_id, updated_at);

CREATE TABLE ai_messages (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  conversation_id TEXT NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id),
  role TEXT NOT NULL CHECK (role IN ('user','assistant')),
  content TEXT NOT NULL,
  counted INTEGER NOT NULL DEFAULT 0 CHECK (counted IN (0,1)),   -- 1 = consumiu um crédito (pergunta respondida)
  tools_used TEXT,                                                -- consultas feitas pela IA (JSON), para transparência
  tokens_in INTEGER, tokens_out INTEGER,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_ai_msg_conv ON ai_messages(conversation_id, created_at);
CREATE INDEX idx_ai_msg_usage ON ai_messages(company_id, counted, created_at);

-- Benefícios exibidos nos planos (página pública e Plano e pagamentos)
UPDATE plan_benefits SET benefit = 'BOUT IA: 100 perguntas por mês' WHERE plan_id = 'essential' AND benefit = 'Inteligência artificial com limites';
UPDATE plan_benefits SET benefit = 'BOUT IA: 300 perguntas por mês' WHERE plan_id = 'growth' AND benefit = 'Inteligência artificial com limites superiores';
INSERT INTO plan_benefits (plan_id, benefit, sort)
  SELECT 'start', 'BOUT IA: 30 perguntas por mês', 2 WHERE EXISTS (SELECT 1 FROM plan_benefits WHERE plan_id = 'start')
    AND NOT EXISTS (SELECT 1 FROM plan_benefits WHERE plan_id = 'start' AND benefit LIKE 'BOUT IA%');
INSERT INTO plan_benefits (plan_id, benefit, sort)
  SELECT 'enterprise', 'BOUT IA com créditos sob medida', 3 WHERE EXISTS (SELECT 1 FROM plan_benefits WHERE plan_id = 'enterprise')
    AND NOT EXISTS (SELECT 1 FROM plan_benefits WHERE plan_id = 'enterprise' AND benefit LIKE 'BOUT IA%');
