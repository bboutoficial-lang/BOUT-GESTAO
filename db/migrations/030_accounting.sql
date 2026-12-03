-- BOUT Accounting: central de relacionamento contábil entre a empresa e o contador (profissional habilitado no CRC).
-- A empresa conecta o próprio contador (se ele estiver na rede BOUT) ou contrata um da rede: pede à equipe BOUT,
-- recebe proposta (honorário mensal) e aceita de forma explícita. O BOUT não cobra: o honorário é combinado direto.
-- Com o vínculo ativo: envio de documentos, documentos fiscais, guias, calendário de obrigações, solicitações,
-- relatórios, comunicação privada e histórico. Arquivos e mensagens são criptografados (chave de APP_KEY).
CREATE TABLE acc_professionals (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE REFERENCES users(id),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 2 AND 120),
  crc_number TEXT NOT NULL CHECK (length(crc_number) BETWEEN 1 AND 20),
  crc_uf TEXT NOT NULL CHECK (length(crc_uf) = 2),
  firm TEXT CHECK (firm IS NULL OR length(firm) <= 120),
  bio TEXT CHECK (bio IS NULL OR length(bio) <= 1000),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (crc_uf, crc_number)
);

-- Vínculo empresa ↔ contador (um pendente ou ativo por vez)
CREATE TABLE acc_links (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  professional_id TEXT NOT NULL REFERENCES acc_professionals(id),
  origin TEXT NOT NULL CHECK (origin IN ('invite','network')),
  status TEXT NOT NULL CHECK (status IN ('pending','active','declined','ended')),
  monthly_fee_cents INTEGER CHECK (monthly_fee_cents IS NULL OR monthly_fee_cents >= 0),
  started_at TEXT,
  ended_at TEXT,
  ended_by TEXT REFERENCES users(id),
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX acc_links_company ON acc_links(company_id, status);
CREATE INDEX acc_links_pro ON acc_links(professional_id, status);
CREATE UNIQUE INDEX acc_links_one ON acc_links(company_id) WHERE status IN ('pending','active');

-- Contratação pela rede BOUT: pedido → encaminhamento → proposta → aceite
CREATE TABLE acc_hires (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  regime TEXT NOT NULL CHECK (regime IN ('mei','simples','presumido','real','nao_sei')),
  employees INTEGER NOT NULL DEFAULT 0 CHECK (employees BETWEEN 0 AND 100000),
  notes TEXT CHECK (notes IS NULL OR length(notes) <= 1000),
  status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','assigned','proposal','hired','canceled')),
  professional_id TEXT REFERENCES acc_professionals(id),
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX acc_hires_company ON acc_hires(company_id, status);

CREATE TABLE acc_proposals (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  hire_id TEXT NOT NULL REFERENCES acc_hires(id),
  professional_id TEXT NOT NULL REFERENCES acc_professionals(id),
  scope TEXT NOT NULL CHECK (length(scope) BETWEEN 10 AND 4000),
  monthly_fee_cents INTEGER NOT NULL CHECK (monthly_fee_cents >= 0),
  terms TEXT CHECK (terms IS NULL OR length(terms) <= 600),
  status TEXT NOT NULL DEFAULT 'sent' CHECK (status IN ('sent','accepted','declined','withdrawn')),
  decided_by TEXT REFERENCES users(id),
  decided_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX acc_prop_hire ON acc_proposals(company_id, hire_id);

-- Arquivos: documentos enviados pela empresa, documentos fiscais, guias e relatórios do contador
CREATE TABLE acc_files (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  link_id TEXT NOT NULL REFERENCES acc_links(id),
  kind TEXT NOT NULL CHECK (kind IN ('company_doc','fiscal_doc','guide','report')),
  category TEXT CHECK (category IS NULL OR length(category) <= 60),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
  mime TEXT NOT NULL CHECK (length(mime) <= 100),
  size INTEGER NOT NULL CHECK (size > 0 AND size <= 3145728),
  data_enc TEXT NOT NULL,
  competence TEXT CHECK (competence IS NULL OR competence GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]'),
  due_date TEXT CHECK (due_date IS NULL OR due_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  amount_cents INTEGER CHECK (amount_cents IS NULL OR amount_cents > 0),
  paid_at TEXT,
  paid_by TEXT REFERENCES users(id),
  fin_entry_id TEXT,
  from_pro INTEGER NOT NULL DEFAULT 0 CHECK (from_pro IN (0,1)),
  archived_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX acc_files_company ON acc_files(company_id, link_id, kind, archived_at);

-- Calendário de obrigações (mantido pelo contador)
CREATE TABLE acc_obligations (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  link_id TEXT NOT NULL REFERENCES acc_links(id),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 2 AND 160),
  sphere TEXT NOT NULL CHECK (sphere IN ('federal','estadual','municipal','trabalhista','outra')),
  due_date TEXT NOT NULL CHECK (due_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  monthly INTEGER NOT NULL DEFAULT 0 CHECK (monthly IN (0,1)),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','done','canceled')),
  done_at TEXT,
  notes TEXT CHECK (notes IS NULL OR length(notes) <= 600),
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX acc_obl_company ON acc_obligations(company_id, status, due_date);

-- Solicitações da empresa ao contador
CREATE TABLE acc_tickets (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  link_id TEXT NOT NULL REFERENCES acc_links(id),
  number INTEGER NOT NULL,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 3 AND 160),
  body TEXT CHECK (body IS NULL OR length(body) <= 4000),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','done','canceled')),
  answer TEXT CHECK (answer IS NULL OR length(answer) <= 4000),
  answered_by TEXT REFERENCES users(id),
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (company_id, number)
);
CREATE INDEX acc_tickets_company ON acc_tickets(company_id, status);

-- Comunicação privada e histórico
CREATE TABLE acc_messages (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  link_id TEXT REFERENCES acc_links(id),
  kind TEXT NOT NULL CHECK (kind IN ('message','event')),
  from_pro INTEGER NOT NULL DEFAULT 0 CHECK (from_pro IN (0,1)),
  body_enc TEXT NOT NULL,
  author_user_id TEXT REFERENCES users(id),
  read_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX acc_msg_company ON acc_messages(company_id, link_id, created_at);
