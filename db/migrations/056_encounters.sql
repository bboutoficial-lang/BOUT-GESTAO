-- Perfil Médico de consultório: atendimento (encontro) separado em chegada, início e encerramento, para medir a
-- espera sem expor conteúdo clínico; rascunho do registro com revisão (salvamento automático protegido contra
-- sobrescrita); importação de agenda com conferência por dia.

CREATE TABLE hlt_encounters (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  patient_id TEXT NOT NULL REFERENCES hlt_patients(id),
  professional_id TEXT NOT NULL REFERENCES hlt_professionals(id),
  appointment_id TEXT REFERENCES sch_appointments(id),
  unit_id TEXT REFERENCES units(id),
  modality TEXT NOT NULL DEFAULT 'in_person' CHECK (modality IN ('in_person','telehealth','home')),
  status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','in_progress','done','canceled')),
  arrived_at TEXT NOT NULL,
  arrived_by TEXT REFERENCES users(id),
  started_at TEXT,
  started_by TEXT REFERENCES users(id),
  ended_at TEXT,
  ended_by TEXT REFERENCES users(id),
  record_id TEXT REFERENCES hlt_records(id),
  session_id TEXT REFERENCES hlt_sessions(id),
  return_id TEXT REFERENCES hlt_returns(id),
  cancel_reason TEXT CHECK (cancel_reason IS NULL OR length(cancel_reason) <= 300),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX hlt_encounters_appt ON hlt_encounters(appointment_id) WHERE appointment_id IS NOT NULL AND status <> 'canceled';
CREATE INDEX hlt_encounters_day ON hlt_encounters(company_id, arrived_at);
CREATE INDEX hlt_encounters_patient ON hlt_encounters(company_id, patient_id);

ALTER TABLE hlt_records ADD COLUMN draft_rev INTEGER NOT NULL DEFAULT 0;
ALTER TABLE hlt_records ADD COLUMN encounter_id TEXT REFERENCES hlt_encounters(id);

-- Importação de agenda: cada linha guarda a referência do sistema de origem (reimportar não duplica) e o resultado
CREATE TABLE sch_import_batches (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  source_name TEXT CHECK (source_name IS NULL OR length(source_name) <= 80),
  rows_total INTEGER NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX sch_import_batches_company ON sch_import_batches(company_id, created_at);
CREATE TABLE sch_import_rows (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  batch_id TEXT NOT NULL REFERENCES sch_import_batches(id),
  line INTEGER NOT NULL,
  external_ref TEXT CHECK (external_ref IS NULL OR length(external_ref) <= 120),
  date TEXT,
  time TEXT,
  data_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('imported','skipped','error')),
  error TEXT CHECK (error IS NULL OR length(error) <= 300),
  appointment_id TEXT REFERENCES sch_appointments(id),
  updated_at TEXT NOT NULL
);
CREATE INDEX sch_import_rows_batch ON sch_import_rows(batch_id, date);
CREATE UNIQUE INDEX sch_import_rows_ref ON sch_import_rows(company_id, external_ref) WHERE external_ref IS NOT NULL AND status = 'imported';
