-- BOUT Pet: foto do pet, fotos do atendimento, link para o tutor acompanhar e agendamento online de banho e tosa.
ALTER TABLE pet_pets ADD COLUMN photo_data TEXT;
ALTER TABLE pet_visits ADD COLUMN track_token TEXT;                 -- link de acompanhamento enviado ao tutor
ALTER TABLE pet_visits ADD COLUMN source TEXT NOT NULL DEFAULT 'staff' CHECK (source IN ('staff','online'));
CREATE UNIQUE INDEX pet_visits_track ON pet_visits(track_token) WHERE track_token IS NOT NULL;

CREATE TABLE pet_visit_photos (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  visit_id TEXT NOT NULL REFERENCES pet_visits(id),
  photo_data TEXT NOT NULL,
  archived_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX pet_visit_photos_visit ON pet_visit_photos(visit_id, archived_at);

CREATE TABLE pet_settings (
  company_id TEXT PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
  online_enabled INTEGER NOT NULL DEFAULT 0 CHECK (online_enabled IN (0,1)),
  slug TEXT UNIQUE CHECK (slug IS NULL OR (length(slug) BETWEEN 3 AND 40 AND slug NOT GLOB '*[^a-z0-9-]*')),
  slot_min INTEGER NOT NULL DEFAULT 30 CHECK (slot_min IN (15,20,30,45,60,90,120)),
  capacity INTEGER NOT NULL DEFAULT 2 CHECK (capacity BETWEEN 1 AND 50),       -- atendimentos ao mesmo tempo
  min_notice_min INTEGER NOT NULL DEFAULT 120 CHECK (min_notice_min BETWEEN 0 AND 10080),
  hours TEXT NOT NULL DEFAULT '{"1":[["08:00","18:00"]],"2":[["08:00","18:00"]],"3":[["08:00","18:00"]],"4":[["08:00","18:00"]],"5":[["08:00","18:00"]],"6":[["08:00","13:00"]]}',
  notice TEXT CHECK (notice IS NULL OR length(notice) <= 500),
  updated_at TEXT NOT NULL
);
