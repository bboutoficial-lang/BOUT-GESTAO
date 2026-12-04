-- BOUT Academy: aula em vídeo de cada área do sistema (Clínica, Barbearia, Pet, Financeiro…). A equipe BOUT envia o
-- vídeo na própria área (botão "Aula em vídeo" no topo) e todos os clientes que abrem a área assistem.
CREATE TABLE aca_area_videos (
  area TEXT PRIMARY KEY CHECK (length(area) BETWEEN 2 AND 40),
  video_id TEXT NOT NULL REFERENCES aca_videos(id),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 2 AND 160),
  duration_min INTEGER CHECK (duration_min IS NULL OR duration_min BETWEEN 1 AND 600),
  updated_by TEXT REFERENCES users(id),
  updated_at TEXT NOT NULL
);
