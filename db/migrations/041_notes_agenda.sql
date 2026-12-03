-- Meu Dia: anotação rápida com dia e hora (lembrete no sino) e, se a pessoa quiser, o horário bloqueado na Agenda.
ALTER TABLE user_notes ADD COLUMN remind_at TEXT CHECK (remind_at IS NULL OR remind_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]');
ALTER TABLE user_notes ADD COLUMN notified_at TEXT;
ALTER TABLE user_notes ADD COLUMN block_id TEXT;
CREATE INDEX notes_remind ON user_notes(company_id, user_id, remind_at);
