-- Agenda de cada profissional: consultores BOUT, contadores e advogados parceiros. Cada um tem login, define os
-- próprios horários de atendimento e o link da reunião; o cliente escolhe o profissional e marca um horário livre.
-- As reuniões continuam em cns_meetings (consultoria) e ptn_meetings (jurídico e contábil).

-- Consultores que o cliente pode escolher (cadastrados pela equipe BOUT; cada um com a própria conta)
CREATE TABLE cns_consultants (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE REFERENCES users(id),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 2 AND 120),
  headline TEXT CHECK (headline IS NULL OR length(headline) <= 120),      -- especialidade, ex.: "Finanças e precificação"
  bio TEXT CHECK (bio IS NULL OR length(bio) <= 1000),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Configuração da agenda de cada profissional (kind + id do cadastro dele)
CREATE TABLE pro_agendas (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('consulting','legal','accounting')),
  professional_id TEXT NOT NULL,
  meeting_url TEXT CHECK (meeting_url IS NULL OR length(meeting_url) <= 500),  -- link fixo da sala (Meet, Zoom, Teams)
  slot_min INTEGER NOT NULL DEFAULT 60 CHECK (slot_min BETWEEN 15 AND 240),     -- duração de cada reunião
  notice_hours INTEGER NOT NULL DEFAULT 12 CHECK (notice_hours BETWEEN 0 AND 168), -- antecedência mínima para marcar
  horizon_days INTEGER NOT NULL DEFAULT 30 CHECK (horizon_days BETWEEN 1 AND 90), -- até quantos dias à frente
  updated_at TEXT NOT NULL,
  UNIQUE (kind, professional_id)
);

-- Horários de atendimento por dia da semana (0 = domingo), em minutos do dia, horário de Brasília
CREATE TABLE pro_hours (
  id TEXT PRIMARY KEY,
  agenda_id TEXT NOT NULL REFERENCES pro_agendas(id) ON DELETE CASCADE,
  weekday INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  start_min INTEGER NOT NULL CHECK (start_min BETWEEN 0 AND 1439),
  end_min INTEGER NOT NULL CHECK (end_min BETWEEN 1 AND 1440),
  CHECK (end_min > start_min)
);
CREATE INDEX pro_hours_agenda ON pro_hours(agenda_id, weekday);
CREATE INDEX cns_meetings_consultant ON cns_meetings(consultant_user_id, status, starts_at);
