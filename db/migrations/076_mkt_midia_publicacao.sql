-- BOUT Marketing: foto e vídeo de cada publicação (arquivo no disco do servidor, enviado em partes) e publicação
-- automática no Instagram conectado, no dia e na hora da agenda. A agenda individual usa o responsável da publicação.
ALTER TABLE mkt_posts ADD COLUMN auto_publish INTEGER NOT NULL DEFAULT 0 CHECK (auto_publish IN (0,1));
ALTER TABLE mkt_posts ADD COLUMN publish_state TEXT CHECK (publish_state IS NULL OR publish_state IN ('processing','error'));
ALTER TABLE mkt_posts ADD COLUMN publish_error TEXT CHECK (publish_error IS NULL OR length(publish_error) <= 400);
ALTER TABLE mkt_posts ADD COLUMN publish_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE mkt_posts ADD COLUMN ig_container_id TEXT;
ALTER TABLE mkt_posts ADD COLUMN publishing_at TEXT;
CREATE INDEX mkt_posts_due ON mkt_posts(status, auto_publish, planned_at);
CREATE INDEX mkt_posts_assignee ON mkt_posts(company_id, assignee_user_id, planned_at);

CREATE TABLE mkt_post_media (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  post_id TEXT NOT NULL REFERENCES mkt_posts(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('image','video')),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
  mime TEXT NOT NULL CHECK (mime IN ('image/jpeg','video/mp4','video/quicktime')),
  size INTEGER NOT NULL CHECK (size > 0),
  received INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'uploading' CHECK (status IN ('uploading','ready')),
  token TEXT NOT NULL UNIQUE,                                     -- link público para a Meta baixar a mídia
  archived_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX mkt_post_media_post ON mkt_post_media(post_id, archived_at, created_at);
CREATE INDEX mkt_post_media_company ON mkt_post_media(company_id);
