-- BOUT Academy: vídeo enviado direto para a aula (upload em partes, retomável, guardado no disco do servidor) e
-- cursos-guia "como usar o BOUT" mantidos pela BOUT, um por perfil profissional (atualizados pela versão do guia).
CREATE TABLE aca_videos (
  id TEXT PRIMARY KEY,
  owner_company_id TEXT REFERENCES companies(id) ON DELETE CASCADE,    -- nulo = vídeo da BOUT
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
  mime TEXT NOT NULL CHECK (mime IN ('video/mp4','video/webm','video/quicktime')),
  size INTEGER NOT NULL CHECK (size > 0),
  received INTEGER NOT NULL DEFAULT 0 CHECK (received >= 0 AND received <= size),
  status TEXT NOT NULL DEFAULT 'uploading' CHECK (status IN ('uploading','ready')),
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT
);
CREATE INDEX aca_videos_owner ON aca_videos(owner_company_id, status, archived_at);

ALTER TABLE aca_lessons ADD COLUMN video_id TEXT REFERENCES aca_videos(id);
ALTER TABLE aca_courses ADD COLUMN guide_key TEXT;
ALTER TABLE aca_courses ADD COLUMN guide_version INTEGER;
ALTER TABLE aca_courses ADD COLUMN profile_key TEXT;
CREATE UNIQUE INDEX aca_courses_guide ON aca_courses(guide_key) WHERE guide_key IS NOT NULL;
