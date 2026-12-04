-- Universo BOUT: inscrição de cada pessoa nas lives da BOUT. A live inscrita aparece na Agenda da empresa
-- (só para quem se inscreveu) e cancelar a inscrição tira de lá. Nada é apagado das lives em si.
CREATE TABLE lv_registrations (
  company_id TEXT NOT NULL REFERENCES companies(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  event_id TEXT NOT NULL REFERENCES lv_events(id),
  created_at TEXT NOT NULL,
  PRIMARY KEY (company_id, user_id, event_id)
);
CREATE INDEX lv_registrations_event ON lv_registrations(event_id);
CREATE INDEX lv_registrations_company ON lv_registrations(company_id, user_id);
