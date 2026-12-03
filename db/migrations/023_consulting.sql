-- BOUT Consulting: central de consultoria da BOUT para cada empresa cliente. Agenda própria de consultoria
-- (separada da agenda operacional da empresa), reuniões online ou presenciais com ata, diagnóstico empresarial,
-- planejamento estratégico com metas, planos de ação (que podem virar tarefas), entregas dos consultores,
-- mensagens entre a empresa e a equipe BOUT. Os consultores são usuários da equipe BOUT (is_platform_admin).

CREATE TABLE cns_meetings (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('online','in_person')),
  status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','scheduled','done','no_show','canceled')),
  topic TEXT NOT NULL CHECK (length(topic) BETWEEN 1 AND 300),
  preferred TEXT CHECK (preferred IS NULL OR length(preferred) <= 500),          -- datas e horários sugeridos pela empresa
  starts_at TEXT CHECK (starts_at IS NULL OR starts_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]'), -- horário de Brasília
  duration_min INTEGER CHECK (duration_min IS NULL OR duration_min BETWEEN 15 AND 480),
  location TEXT CHECK (location IS NULL OR length(location) <= 300),             -- presencial
  meeting_url TEXT CHECK (meeting_url IS NULL OR length(meeting_url) <= 500),    -- online (link informado pelo consultor)
  consultant_user_id TEXT REFERENCES users(id),
  minutes TEXT CHECK (minutes IS NULL OR length(minutes) <= 20000),              -- ata
  minutes_at TEXT,
  requested_by TEXT REFERENCES users(id),
  cancel_reason TEXT CHECK (cancel_reason IS NULL OR length(cancel_reason) <= 300),
  canceled_by TEXT REFERENCES users(id),
  canceled_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX cns_meetings_company ON cns_meetings(company_id, status, starts_at);
CREATE INDEX cns_meetings_agenda ON cns_meetings(status, starts_at);

CREATE TABLE cns_diagnostics (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published')),
  scores_json TEXT NOT NULL DEFAULT '{}',          -- { area: { score: 0..10, note } }
  summary TEXT CHECK (summary IS NULL OR length(summary) <= 8000),
  strengths TEXT CHECK (strengths IS NULL OR length(strengths) <= 4000),
  weaknesses TEXT CHECK (weaknesses IS NULL OR length(weaknesses) <= 4000),
  opportunities TEXT CHECK (opportunities IS NULL OR length(opportunities) <= 4000),
  threats TEXT CHECK (threats IS NULL OR length(threats) <= 4000),
  recommendations TEXT CHECK (recommendations IS NULL OR length(recommendations) <= 8000),
  created_by TEXT REFERENCES users(id),
  published_at TEXT,
  archived_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX cns_diagnostics_company ON cns_diagnostics(company_id, status, archived_at);

CREATE TABLE cns_plans (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  period_start TEXT NOT NULL CHECK (period_start GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  period_end TEXT NOT NULL CHECK (period_end GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  mission TEXT CHECK (mission IS NULL OR length(mission) <= 2000),
  vision TEXT CHECK (vision IS NULL OR length(vision) <= 2000),
  values_text TEXT CHECK (values_text IS NULL OR length(values_text) <= 2000),
  priorities TEXT CHECK (priorities IS NULL OR length(priorities) <= 6000),
  created_by TEXT REFERENCES users(id),
  archived_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX cns_plans_company ON cns_plans(company_id, archived_at);

CREATE TABLE cns_goals (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  plan_id TEXT REFERENCES cns_plans(id),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 160),
  area TEXT NOT NULL DEFAULT 'management',
  indicator TEXT CHECK (indicator IS NULL OR length(indicator) <= 120),          -- ex.: faturamento mensal (R$)
  baseline REAL,
  target REAL,
  current REAL,
  due_date TEXT CHECK (due_date IS NULL OR due_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','achieved','missed','canceled')),
  owner_user_id TEXT REFERENCES users(id),
  created_by TEXT REFERENCES users(id),
  archived_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX cns_goals_company ON cns_goals(company_id, status, archived_at);

CREATE TABLE cns_actions (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  goal_id TEXT REFERENCES cns_goals(id),
  meeting_id TEXT REFERENCES cns_meetings(id),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 200),                   -- o quê
  why TEXT CHECK (why IS NULL OR length(why) <= 2000),                           -- por quê
  how TEXT CHECK (how IS NULL OR length(how) <= 4000),                           -- como
  owner_user_id TEXT REFERENCES users(id),                                       -- quem
  due_date TEXT CHECK (due_date IS NULL OR due_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'), -- quando
  cost_cents INTEGER CHECK (cost_cents IS NULL OR cost_cents >= 0),              -- quanto
  status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo','doing','done','canceled')),
  task_id TEXT REFERENCES tasks(id),
  done_at TEXT,
  created_by TEXT REFERENCES users(id),
  archived_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX cns_actions_company ON cns_actions(company_id, status, due_date);

CREATE TABLE cns_deliverables (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  meeting_id TEXT REFERENCES cns_meetings(id),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 160),
  kind TEXT NOT NULL DEFAULT 'report' CHECK (kind IN ('report','plan','presentation','spreadsheet','document','other')),
  description TEXT CHECK (description IS NULL OR length(description) <= 20000),
  url TEXT CHECK (url IS NULL OR length(url) <= 500),
  delivered_by TEXT REFERENCES users(id),
  received_at TEXT,
  received_by TEXT REFERENCES users(id),
  archived_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX cns_deliverables_company ON cns_deliverables(company_id, archived_at, created_at);

CREATE TABLE cns_messages (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  from_bout INTEGER NOT NULL CHECK (from_bout IN (0,1)),
  author_user_id TEXT REFERENCES users(id),
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 4000),
  read_at TEXT,                                    -- lida pelo outro lado
  created_at TEXT NOT NULL
);
CREATE INDEX cns_messages_company ON cns_messages(company_id, created_at);
