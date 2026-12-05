-- fk-off
-- Fiscal: o pedido de venda passa a ser origem de nota (NF-e do pedido). Refaz fiscal_notes só para o CHECK novo da origem;
-- as notas e os eventos (fiscal_events) continuam como estão.
CREATE TABLE fiscal_notes_new (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('nfe','nfce','nfse')),
  environment TEXT NOT NULL CHECK (environment IN ('homologacao','producao')),
  ref TEXT NOT NULL UNIQUE CHECK (length(ref) BETWEEN 8 AND 50),
  origin TEXT NOT NULL CHECK (origin IN ('manual','pdv','os','order')),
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
INSERT INTO fiscal_notes_new SELECT * FROM fiscal_notes;
DROP TABLE fiscal_notes;
ALTER TABLE fiscal_notes_new RENAME TO fiscal_notes;
CREATE INDEX fiscal_notes_company ON fiscal_notes(company_id, created_at);
CREATE INDEX fiscal_notes_pending ON fiscal_notes(status, last_checked_at);
CREATE INDEX fiscal_notes_origin_idx ON fiscal_notes(company_id, origin, origin_id);
CREATE UNIQUE INDEX fiscal_notes_origin_live ON fiscal_notes(company_id, origin, origin_id, kind) WHERE origin_id IS NOT NULL AND status IN ('processing','authorized');
