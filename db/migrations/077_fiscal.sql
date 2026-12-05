-- BOUT Fiscal: NF-e, NFC-e e NFS-e emitidas por um emissor autorizado (Focus NFe), com a conta e o token de cada empresa.
-- O token fica criptografado (AES-256-GCM, chave derivada de APP_KEY). Notas nunca são apagadas: só mudam de situação.

CREATE TABLE fiscal_settings (
  company_id TEXT PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
  provider TEXT NOT NULL DEFAULT 'focusnfe' CHECK (provider IN ('focusnfe')),
  environment TEXT NOT NULL DEFAULT 'homologacao' CHECK (environment IN ('homologacao','producao')),
  token_homologacao_enc TEXT,
  token_producao_enc TEXT,
  token_homologacao_hint TEXT CHECK (token_homologacao_hint IS NULL OR length(token_homologacao_hint) <= 8),
  token_producao_hint TEXT CHECK (token_producao_hint IS NULL OR length(token_producao_hint) <= 8),
  verified_homologacao_at TEXT,
  verified_producao_at TEXT,
  emitter_json TEXT NOT NULL DEFAULT '{}' CHECK (length(emitter_json) <= 8000),
  defaults_json TEXT NOT NULL DEFAULT '{}' CHECK (length(defaults_json) <= 8000),
  updated_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE fiscal_notes (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('nfe','nfce','nfse')),
  environment TEXT NOT NULL CHECK (environment IN ('homologacao','producao')),
  ref TEXT NOT NULL UNIQUE CHECK (length(ref) BETWEEN 8 AND 50),
  origin TEXT NOT NULL CHECK (origin IN ('manual','pdv','os')),
  origin_id TEXT,
  origin_label TEXT CHECK (origin_label IS NULL OR length(origin_label) <= 80),
  customer_id TEXT REFERENCES customers(id),
  recipient_name TEXT CHECK (recipient_name IS NULL OR length(recipient_name) <= 160),
  recipient_doc TEXT CHECK (recipient_doc IS NULL OR length(recipient_doc) IN (11,14)),
  total_cents INTEGER NOT NULL CHECK (total_cents >= 0),
  status TEXT NOT NULL CHECK (status IN ('processing','authorized','error','canceled')),
  number TEXT CHECK (number IS NULL OR length(number) <= 20),
  series TEXT CHECK (series IS NULL OR length(series) <= 10),
  access_key TEXT CHECK (access_key IS NULL OR length(access_key) <= 60),
  verification_code TEXT CHECK (verification_code IS NULL OR length(verification_code) <= 60),
  sefaz_status TEXT CHECK (sefaz_status IS NULL OR length(sefaz_status) <= 10),
  message TEXT CHECK (message IS NULL OR length(message) <= 2000),
  xml_path TEXT CHECK (xml_path IS NULL OR length(xml_path) <= 500),
  pdf_path TEXT CHECK (pdf_path IS NULL OR length(pdf_path) <= 500),
  cancel_xml_path TEXT CHECK (cancel_xml_path IS NULL OR length(cancel_xml_path) <= 500),
  public_url TEXT CHECK (public_url IS NULL OR length(public_url) <= 500),
  qrcode_url TEXT CHECK (qrcode_url IS NULL OR length(qrcode_url) <= 1000),
  payload_json TEXT NOT NULL CHECK (length(payload_json) <= 200000),
  cancel_reason TEXT CHECK (cancel_reason IS NULL OR length(cancel_reason) <= 255),
  canceled_at TEXT,
  authorized_at TEXT,
  last_checked_at TEXT,
  check_attempts INTEGER NOT NULL DEFAULT 0,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX fiscal_notes_company ON fiscal_notes(company_id, created_at);
CREATE INDEX fiscal_notes_pending ON fiscal_notes(status, last_checked_at);
CREATE INDEX fiscal_notes_origin_idx ON fiscal_notes(company_id, origin, origin_id);
-- Uma venda/OS não tem duas notas válidas do mesmo tipo (nota com erro ou cancelada libera emitir de novo)
CREATE UNIQUE INDEX fiscal_notes_origin_live ON fiscal_notes(company_id, origin, origin_id, kind) WHERE origin_id IS NOT NULL AND status IN ('processing','authorized');

-- Histórico de cada nota: emissão, consultas que mudaram a situação, cancelamento e cartas de correção.
CREATE TABLE fiscal_events (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  note_id TEXT NOT NULL REFERENCES fiscal_notes(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('emit','status','cancel','cce','error')),
  status TEXT CHECK (status IS NULL OR length(status) <= 40),
  text TEXT CHECK (text IS NULL OR length(text) <= 2000),
  number INTEGER,
  xml_path TEXT CHECK (xml_path IS NULL OR length(xml_path) <= 500),
  pdf_path TEXT CHECK (pdf_path IS NULL OR length(pdf_path) <= 500),
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX fiscal_events_note ON fiscal_events(note_id, created_at);
CREATE INDEX fiscal_events_company ON fiscal_events(company_id);

-- Dados fiscais do produto (NF-e e NFC-e). CFOP vazio = o padrão da configuração fiscal.
ALTER TABLE stk_products ADD COLUMN ncm TEXT CHECK (ncm IS NULL OR ncm GLOB '[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]');
ALTER TABLE stk_products ADD COLUMN cest TEXT CHECK (cest IS NULL OR cest GLOB '[0-9][0-9][0-9][0-9][0-9][0-9][0-9]');
ALTER TABLE stk_products ADD COLUMN fiscal_origin INTEGER CHECK (fiscal_origin IS NULL OR fiscal_origin BETWEEN 0 AND 8);
ALTER TABLE stk_products ADD COLUMN cfop TEXT CHECK (cfop IS NULL OR cfop GLOB '[1-7][0-9][0-9][0-9]');
