-- BOUT Website: página pública da empresa sem programação (/site/<endereço>). Rascunho e versão publicada
-- separados (editar e ver a prévia antes de publicar). Contatos e pedidos de orçamento da página viram leads; com a
-- autorização do visitante e a opção ligada, entram no CRM. Domínio próprio: só guardado (suporte futuro).
CREATE TABLE web_sites (
  company_id TEXT PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
  slug TEXT NOT NULL UNIQUE CHECK (length(slug) BETWEEN 3 AND 40 AND slug NOT GLOB '*[^a-z0-9-]*'),
  draft_json TEXT NOT NULL DEFAULT '{}',
  published_json TEXT,
  published INTEGER NOT NULL DEFAULT 0 CHECK (published IN (0,1)),
  published_at TEXT,
  published_by TEXT REFERENCES users(id),
  crm_enabled INTEGER NOT NULL DEFAULT 1 CHECK (crm_enabled IN (0,1)),
  custom_domain TEXT CHECK (custom_domain IS NULL OR length(custom_domain) <= 253),
  updated_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE web_leads (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('contact','quote')),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 2 AND 120),
  email TEXT CHECK (email IS NULL OR length(email) <= 160),
  phone TEXT CHECK (phone IS NULL OR length(phone) <= 30),
  message TEXT CHECK (message IS NULL OR length(message) <= 2000),
  item TEXT CHECK (item IS NULL OR length(item) <= 160),           -- serviço ou produto escolhido no orçamento
  consent INTEGER NOT NULL DEFAULT 0 CHECK (consent IN (0,1)),     -- autorizou o uso dos dados para contato comercial
  crm_deal_id TEXT,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','handled')),
  archived_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX web_leads_company ON web_leads(company_id, archived_at, status, created_at);
