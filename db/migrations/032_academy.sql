-- BOUT Academy: cursos, videoaulas (YouTube/Vimeo incorporados), trilhas, categorias, materiais, progresso,
-- histórico, favoritos, avaliações e controle de acesso.
-- Dois tipos de conteúdo: da BOUT (owner_company_id NULL, mantido pela equipe BOUT, liberado conforme o plano mínimo)
-- e treinamentos internos de cada empresa (owner_company_id = empresa, só a equipe dela vê).
CREATE TABLE aca_courses (
  id TEXT PRIMARY KEY,
  owner_company_id TEXT REFERENCES companies(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 3 AND 160),
  category TEXT NOT NULL,
  level TEXT NOT NULL DEFAULT 'basic' CHECK (level IN ('basic','intermediate','advanced')),
  description TEXT CHECK (description IS NULL OR length(description) <= 4000),
  instructor TEXT CHECK (instructor IS NULL OR length(instructor) <= 120),
  cover TEXT CHECK (cover IS NULL OR length(cover) <= 400000),
  min_plan TEXT NOT NULL DEFAULT 'start' CHECK (min_plan IN ('start','essential','growth','enterprise')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published')),
  published_at TEXT,
  archived_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX aca_courses_owner ON aca_courses(owner_company_id, status, archived_at);

CREATE TABLE aca_lessons (
  id TEXT PRIMARY KEY,
  course_id TEXT NOT NULL REFERENCES aca_courses(id),
  position INTEGER NOT NULL DEFAULT 0,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 2 AND 160),
  video_url TEXT CHECK (video_url IS NULL OR length(video_url) <= 300),
  embed_url TEXT,
  body TEXT CHECK (body IS NULL OR length(body) <= 20000),
  duration_min INTEGER CHECK (duration_min IS NULL OR duration_min BETWEEN 1 AND 600),
  archived_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX aca_lessons_course ON aca_lessons(course_id, archived_at, position);

CREATE TABLE aca_materials (
  id TEXT PRIMARY KEY,
  course_id TEXT NOT NULL REFERENCES aca_courses(id),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
  mime TEXT NOT NULL CHECK (length(mime) <= 100),
  size INTEGER NOT NULL CHECK (size > 0 AND size <= 3145728),
  data TEXT NOT NULL,
  archived_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX aca_materials_course ON aca_materials(course_id, archived_at);

CREATE TABLE aca_tracks (
  id TEXT PRIMARY KEY,
  owner_company_id TEXT REFERENCES companies(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 3 AND 160),
  description TEXT CHECK (description IS NULL OR length(description) <= 2000),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published')),
  archived_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX aca_tracks_owner ON aca_tracks(owner_company_id, status, archived_at);
CREATE TABLE aca_track_courses (
  track_id TEXT NOT NULL REFERENCES aca_tracks(id),
  course_id TEXT NOT NULL REFERENCES aca_courses(id),
  position INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (track_id, course_id)
);

-- Progresso por pessoa e empresa (a mesma pessoa em duas empresas tem históricos separados)
CREATE TABLE aca_progress (
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lesson_id TEXT NOT NULL REFERENCES aca_lessons(id),
  course_id TEXT NOT NULL REFERENCES aca_courses(id),
  completed_at TEXT NOT NULL,
  PRIMARY KEY (company_id, user_id, lesson_id)
);
CREATE INDEX aca_progress_course ON aca_progress(company_id, course_id);
CREATE TABLE aca_enrollments (
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  course_id TEXT NOT NULL REFERENCES aca_courses(id),
  started_at TEXT NOT NULL,
  last_lesson_id TEXT,
  last_at TEXT NOT NULL,
  completed_at TEXT,
  PRIMARY KEY (company_id, user_id, course_id)
);
CREATE INDEX aca_enroll_company ON aca_enrollments(company_id, course_id);
CREATE TABLE aca_favorites (
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  course_id TEXT NOT NULL REFERENCES aca_courses(id),
  created_at TEXT NOT NULL,
  PRIMARY KEY (company_id, user_id, course_id)
);
CREATE TABLE aca_reviews (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  course_id TEXT NOT NULL REFERENCES aca_courses(id),
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment TEXT CHECK (comment IS NULL OR length(comment) <= 1000),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (user_id, course_id)
);
CREATE INDEX aca_reviews_course ON aca_reviews(course_id);
