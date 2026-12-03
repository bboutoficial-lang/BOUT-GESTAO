-- BOUT Documents: contratos, propostas, orçamentos, comprovantes e documentos da empresa com controle de versões
-- (cada alteração do texto vira uma versão nova, que não pode ser alterada), modelos reutilizáveis com variáveis,
-- prazos (validade/vencimento), documentos restritos e arquivos (PDF, imagens, Word, Excel) guardados no sistema.
-- Exportação em PDF pelo navegador. Assinatura eletrônica: ainda não integrada (assinatura registrada manualmente).

CREATE TABLE doc_templates (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  kind TEXT NOT NULL DEFAULT 'contract' CHECK (kind IN ('contract','proposal','quote','receipt','company','other')),
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 100000),
  archived_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX doc_templates_company ON doc_templates(company_id, archived_at);

CREATE TABLE doc_documents (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 160),
  kind TEXT NOT NULL DEFAULT 'contract' CHECK (kind IN ('contract','proposal','quote','receipt','company','other')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','sent','signed','canceled')),
  customer_id TEXT REFERENCES customers(id),
  template_id TEXT REFERENCES doc_templates(id),
  due_date TEXT CHECK (due_date IS NULL OR due_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),   -- validade / vencimento / renovação
  value_cents INTEGER CHECK (value_cents IS NULL OR value_cents >= 0),
  restricted INTEGER NOT NULL DEFAULT 0 CHECK (restricted IN (0,1)),          -- só quem criou e quem tem documents.restricted
  version INTEGER NOT NULL DEFAULT 1,
  sent_at TEXT,
  signed_at TEXT,
  signed_note TEXT CHECK (signed_note IS NULL OR length(signed_note) <= 300),  -- quem assinou e como (registro manual)
  canceled_at TEXT,
  cancel_reason TEXT CHECK (cancel_reason IS NULL OR length(cancel_reason) <= 300),
  archived_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (company_id, number)
);
CREATE INDEX doc_documents_company ON doc_documents(company_id, archived_at, status, due_date);

-- Versões do texto: nunca são alteradas
CREATE TABLE doc_versions (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  document_id TEXT NOT NULL REFERENCES doc_documents(id),
  version INTEGER NOT NULL,
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 100000),
  note TEXT CHECK (note IS NULL OR length(note) <= 300),
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  UNIQUE (document_id, version)
);
CREATE INDEX doc_versions_company ON doc_versions(company_id, document_id);

-- Arquivos (base64, até 3 MB): soltos ou ligados a um documento
CREATE TABLE doc_files (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  document_id TEXT REFERENCES doc_documents(id),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
  category TEXT NOT NULL DEFAULT 'other' CHECK (category IN ('contract','proposal','quote','receipt','company','other')),
  mime TEXT NOT NULL CHECK (length(mime) <= 100),
  size INTEGER NOT NULL CHECK (size > 0 AND size <= 3145728),
  data TEXT NOT NULL,
  due_date TEXT CHECK (due_date IS NULL OR due_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  restricted INTEGER NOT NULL DEFAULT 0 CHECK (restricted IN (0,1)),
  archived_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX doc_files_company ON doc_files(company_id, archived_at, document_id);
