-- BOUT Legal: central de solicitações jurídicas. A empresa abre a solicitação; a equipe BOUT encaminha a um
-- profissional habilitado (advogado com OAB) cadastrado na rede; o profissional envia proposta; a empresa contrata
-- (aceite explícito, sem cobrança pelo BOUT: o pagamento é combinado direto com o profissional). Depois: prazos,
-- reuniões, acompanhamento, comunicação privada, arquivos e histórico. O BOUT não presta serviço jurídico.
-- Conteúdo sigiloso (descrição detalhada, mensagens e arquivos) é criptografado (AES-256-GCM, chave de APP_KEY).
CREATE TABLE lgl_professionals (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE REFERENCES users(id),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 2 AND 120),
  oab_number TEXT NOT NULL CHECK (length(oab_number) BETWEEN 1 AND 20),
  oab_uf TEXT NOT NULL CHECK (length(oab_uf) = 2),
  areas_json TEXT NOT NULL DEFAULT '[]',
  bio TEXT CHECK (bio IS NULL OR length(bio) <= 1000),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (oab_uf, oab_number)
);

CREATE TABLE lgl_requests (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 3 AND 160),
  area TEXT NOT NULL,
  urgency TEXT NOT NULL DEFAULT 'normal' CHECK (urgency IN ('low','normal','high')),
  summary TEXT NOT NULL CHECK (length(summary) BETWEEN 10 AND 600),   -- resumo visto pela equipe BOUT para encaminhar
  details_enc TEXT,                                                    -- detalhes sigilosos (só empresa e profissional)
  status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','assigned','proposal','hired','in_progress','waiting_client','closed','canceled')),
  professional_id TEXT REFERENCES lgl_professionals(id),
  hired_at TEXT,
  closed_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (company_id, number)
);
CREATE INDEX lgl_req_company ON lgl_requests(company_id, status);
CREATE INDEX lgl_req_pro ON lgl_requests(professional_id, status);

CREATE TABLE lgl_proposals (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  request_id TEXT NOT NULL REFERENCES lgl_requests(id),
  professional_id TEXT NOT NULL REFERENCES lgl_professionals(id),
  scope TEXT NOT NULL CHECK (length(scope) BETWEEN 10 AND 4000),
  fee_cents INTEGER NOT NULL CHECK (fee_cents >= 0),
  fee_terms TEXT CHECK (fee_terms IS NULL OR length(fee_terms) <= 600),
  valid_until TEXT,
  status TEXT NOT NULL DEFAULT 'sent' CHECK (status IN ('sent','accepted','declined','withdrawn')),
  decided_by TEXT REFERENCES users(id),
  decided_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX lgl_prop_req ON lgl_proposals(company_id, request_id);

-- Prazos e reuniões do caso
CREATE TABLE lgl_events (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  request_id TEXT NOT NULL REFERENCES lgl_requests(id),
  kind TEXT NOT NULL CHECK (kind IN ('deadline','meeting')),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 2 AND 160),
  due_at TEXT NOT NULL,                            -- AAAA-MM-DD (prazo) ou AAAA-MM-DDTHH:MM (reunião, horário de Brasília)
  meeting_url TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','done','canceled')),
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX lgl_ev_company ON lgl_events(company_id, status, due_at);
CREATE INDEX lgl_ev_req ON lgl_events(request_id);

-- Comunicação privada e histórico (eventos) do caso
CREATE TABLE lgl_messages (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  request_id TEXT NOT NULL REFERENCES lgl_requests(id),
  kind TEXT NOT NULL CHECK (kind IN ('message','event')),
  from_pro INTEGER NOT NULL DEFAULT 0 CHECK (from_pro IN (0,1)),
  body_enc TEXT NOT NULL,
  author_user_id TEXT REFERENCES users(id),
  read_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX lgl_msg_req ON lgl_messages(request_id, created_at);
CREATE INDEX lgl_msg_company ON lgl_messages(company_id, from_pro, read_at);

-- Arquivos do caso (até 3 MB, criptografados) e documentos do BOUT Documents vinculados
CREATE TABLE lgl_files (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  request_id TEXT NOT NULL REFERENCES lgl_requests(id),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
  mime TEXT NOT NULL CHECK (length(mime) <= 100),
  size INTEGER NOT NULL CHECK (size > 0 AND size <= 3145728),
  data_enc TEXT NOT NULL,
  from_pro INTEGER NOT NULL DEFAULT 0 CHECK (from_pro IN (0,1)),
  archived_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX lgl_files_req ON lgl_files(company_id, request_id, archived_at);

CREATE TABLE lgl_request_docs (
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  request_id TEXT NOT NULL REFERENCES lgl_requests(id),
  document_id TEXT NOT NULL REFERENCES doc_documents(id),
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  PRIMARY KEY (request_id, document_id)
);
CREATE INDEX lgl_docs_company ON lgl_request_docs(company_id);
