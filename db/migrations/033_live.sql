-- BOUT Live: lives da BOUT para assinantes, liberadas por plano. A transmissão acontece no YouTube ou no Vimeo e é
-- incorporada no app. "Ao vivo" só quando o apresentador inicia a transmissão (nunca automático pelo horário) e
-- expira sozinho se ninguém encerrar. Depois da live, a gravação fica disponível. Histórico de quem assistiu.
CREATE TABLE lv_events (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 3 AND 160),
  description TEXT CHECK (description IS NULL OR length(description) <= 2000),
  host TEXT CHECK (host IS NULL OR length(host) <= 120),
  starts_at TEXT NOT NULL,                       -- AAAA-MM-DDTHH:MM (horário de Brasília)
  duration_min INTEGER NOT NULL DEFAULT 60 CHECK (duration_min BETWEEN 10 AND 480),
  min_plan TEXT NOT NULL DEFAULT 'growth' CHECK (min_plan IN ('start','essential','growth','enterprise')),
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','live','ended','canceled')),
  stream_url TEXT CHECK (stream_url IS NULL OR length(stream_url) <= 300),
  embed_url TEXT,
  recording_url TEXT CHECK (recording_url IS NULL OR length(recording_url) <= 300),
  recording_embed TEXT,
  started_at TEXT,
  ended_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX lv_events_status ON lv_events(status, starts_at);

CREATE TABLE lv_views (
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_id TEXT NOT NULL REFERENCES lv_events(id),
  kind TEXT NOT NULL CHECK (kind IN ('live','recording')),
  first_at TEXT NOT NULL,
  last_at TEXT NOT NULL,
  PRIMARY KEY (company_id, user_id, event_id, kind)
);
CREATE INDEX lv_views_company ON lv_views(company_id, event_id);
