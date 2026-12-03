-- Profissionais parceiros (jurídico e contábil): o consultor BOUT vincula um profissional a cada empresa; dentro do
-- BOUT ficam só a agenda de reuniões (com o link que o profissional envia, ex.: Google Meet) e os relatórios.
-- O restante do trabalho é feito fora do site. Profissionais vêm dos cadastros já existentes (OAB e CRC).
CREATE TABLE ptn_links (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id),
  service TEXT NOT NULL CHECK (service IN ('legal','accounting')),
  professional_id TEXT NOT NULL,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  ended_at TEXT
);
CREATE UNIQUE INDEX ptn_links_active ON ptn_links(company_id, service) WHERE ended_at IS NULL;
CREATE INDEX ptn_links_pro ON ptn_links(service, professional_id);

CREATE TABLE ptn_meetings (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id),
  service TEXT NOT NULL CHECK (service IN ('legal','accounting')),
  professional_id TEXT NOT NULL,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 2 AND 160),
  starts_at TEXT NOT NULL,
  duration_min INTEGER NOT NULL DEFAULT 60 CHECK (duration_min BETWEEN 10 AND 480),
  meeting_url TEXT CHECK (meeting_url IS NULL OR length(meeting_url) <= 500),
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','done','canceled')),
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX ptn_meetings_company ON ptn_meetings(company_id, service, starts_at);
CREATE INDEX ptn_meetings_pro ON ptn_meetings(professional_id, starts_at);

CREATE TABLE ptn_reports (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id),
  service TEXT NOT NULL CHECK (service IN ('legal','accounting')),
  professional_id TEXT NOT NULL,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 2 AND 160),
  period TEXT CHECK (period IS NULL OR length(period) <= 40),
  summary TEXT CHECK (summary IS NULL OR length(summary) <= 4000),
  url TEXT CHECK (url IS NULL OR length(url) <= 500),
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  archived_at TEXT
);
CREATE INDEX ptn_reports_company ON ptn_reports(company_id, service, created_at);
