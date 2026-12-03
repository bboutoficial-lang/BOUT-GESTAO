-- BOUT Health · Prontuário (estética, clínicas e área da saúde): modelos de anamnese, consentimento do paciente (LGPD,
-- dado sensível), anamneses preenchidas (versões), registros de atendimento (evolução) assinados e imutáveis com adendos,
-- fotos antes/depois e link público de anamnese (uso único).
-- Todo conteúdo clínico fica CRIPTOGRAFADO (AES-256-GCM, colunas *_enc); o banco nunca guarda texto clínico aberto.
-- Acesso: permissões health.clinical (pacientes que o profissional atendeu) e health.clinical_all (todos);
-- cada leitura do prontuário é gravada na auditoria. A BOUT IA e o painel da plataforma não leem estas tabelas.

-- Impressão digital da chave de criptografia (impede gravar com uma chave diferente da original)
CREATE TABLE hlt_clinical_key (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  fingerprint TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE hlt_anamnesis_templates (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  specialty TEXT NOT NULL DEFAULT 'geral' CHECK (specialty IN ('geral','estetica','fisioterapia','odontologia','psicologia','nutricao','outra')),
  questions_json TEXT NOT NULL,                                                    -- perguntas do modelo (não é dado do paciente)
  archived_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX hlt_anamnesis_templates_company ON hlt_anamnesis_templates(company_id, archived_at);

-- Consentimento do paciente para tratamento de dados de saúde (registrado antes de preencher)
CREATE TABLE hlt_consents (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  patient_id TEXT NOT NULL REFERENCES hlt_patients(id),
  method TEXT NOT NULL CHECK (method IN ('in_person','link')),
  signer_name TEXT NOT NULL CHECK (length(signer_name) BETWEEN 2 AND 120),          -- nome de quem autorizou (paciente ou responsável)
  terms_version TEXT NOT NULL,
  ip TEXT,
  created_by TEXT REFERENCES users(id),                                            -- nulo quando veio pelo link
  created_at TEXT NOT NULL,
  revoked_at TEXT,
  revoked_by TEXT REFERENCES users(id)
);
CREATE INDEX hlt_consents_patient ON hlt_consents(company_id, patient_id, revoked_at);

CREATE TABLE hlt_anamneses (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  patient_id TEXT NOT NULL REFERENCES hlt_patients(id),
  template_id TEXT REFERENCES hlt_anamnesis_templates(id),
  template_name TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version >= 1),
  source TEXT NOT NULL CHECK (source IN ('professional','link')),
  content_enc TEXT NOT NULL,                                                       -- perguntas + respostas + assinatura (criptografado)
  filled_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX hlt_anamneses_patient ON hlt_anamneses(company_id, patient_id, created_at);

-- Link público para o paciente responder a anamnese antes da consulta (uso único, expira)
CREATE TABLE hlt_anamnesis_links (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  patient_id TEXT NOT NULL REFERENCES hlt_patients(id),
  template_id TEXT NOT NULL REFERENCES hlt_anamnesis_templates(id),
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  anamnesis_id TEXT REFERENCES hlt_anamneses(id),
  canceled_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX hlt_anamnesis_links_patient ON hlt_anamnesis_links(company_id, patient_id);

-- Registro de atendimento (evolução): rascunho editável só pelo autor; depois de assinado não muda (só adendo)
CREATE TABLE hlt_records (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  patient_id TEXT NOT NULL REFERENCES hlt_patients(id),
  professional_id TEXT REFERENCES hlt_professionals(id),
  session_id TEXT REFERENCES hlt_sessions(id),
  date TEXT NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','signed')),
  content_enc TEXT NOT NULL,
  content_hash TEXT,                                                               -- SHA-256 do conteúdo assinado (integridade)
  signer_name TEXT,
  signer_council TEXT,
  signed_at TEXT,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT,                                                                -- só rascunhos podem ser descartados
  CHECK (status = 'draft' OR archived_at IS NULL)
);
CREATE INDEX hlt_records_patient ON hlt_records(company_id, patient_id, date);
CREATE UNIQUE INDEX hlt_records_session ON hlt_records(session_id) WHERE session_id IS NOT NULL AND archived_at IS NULL;

CREATE TABLE hlt_record_addenda (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  record_id TEXT NOT NULL REFERENCES hlt_records(id),
  content_enc TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  signer_name TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX hlt_record_addenda_record ON hlt_record_addenda(company_id, record_id);

-- Fotos do prontuário (antes/depois), criptografadas
CREATE TABLE hlt_clinical_photos (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  patient_id TEXT NOT NULL REFERENCES hlt_patients(id),
  record_id TEXT REFERENCES hlt_records(id),
  kind TEXT NOT NULL DEFAULT 'other' CHECK (kind IN ('before','after','other')),
  caption_enc TEXT,
  photo_enc TEXT NOT NULL,
  taken_on TEXT NOT NULL CHECK (taken_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  archived_at TEXT
);
CREATE INDEX hlt_clinical_photos_patient ON hlt_clinical_photos(company_id, patient_id, archived_at);
