-- BOUT Automations: regras "quando acontecer X, fazer Y" sobre os dados dos módulos ativos.
-- A regra varre os dados (a cada hora e quando pedido) e cada assunto (negócio, produto, agendamento…) gera no
-- máximo uma execução por chave de duplicidade. Erros ficam no histórico e podem ser reprocessados (até 5 tentativas).
CREATE TABLE aut_rules (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  trigger_key TEXT NOT NULL CHECK (length(trigger_key) <= 40),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  params_json TEXT NOT NULL DEFAULT '{}',          -- condição (ex.: dias, horas, sessões restantes)
  action TEXT NOT NULL CHECK (action IN ('task','notify')),
  action_json TEXT NOT NULL DEFAULT '{}',          -- para quem, prioridade, prazo da tarefa
  last_run_at TEXT,
  archived_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX aut_rules_company ON aut_rules(company_id, active, archived_at);

CREATE TABLE aut_runs (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  rule_id TEXT NOT NULL REFERENCES aut_rules(id),
  dedupe_key TEXT NOT NULL,
  subject TEXT NOT NULL CHECK (length(subject) <= 300),
  link TEXT,
  status TEXT NOT NULL CHECK (status IN ('done','error')),
  detail TEXT CHECK (detail IS NULL OR length(detail) <= 300),
  result_id TEXT,                                  -- tarefa criada, quando a ação é tarefa
  attempts INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (rule_id, dedupe_key)
);
CREATE INDEX aut_runs_company ON aut_runs(company_id, created_at);
