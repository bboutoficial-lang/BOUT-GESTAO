-- Oficina: orçamento antes da OS. Recebe o carro (cliente, placa, km, carro e fotos da chegada), monta itens e valores,
-- vai para autorização (link presa à versão ou aceite presencial) e só depois gera a OS, uma única vez, com as linhas
-- autorizadas. Número próprio por empresa (não consome número de OS). Nada é apagado.
CREATE TABLE ops_budgets (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  unit_id TEXT REFERENCES units(id),
  number INTEGER NOT NULL,
  client_ref TEXT CHECK (client_ref IS NULL OR length(client_ref) BETWEEN 8 AND 60),
  customer_id TEXT NOT NULL REFERENCES customers(id),
  vehicle_id TEXT REFERENCES ops_vehicles(id),
  plate TEXT CHECK (plate IS NULL OR length(plate) BETWEEN 5 AND 10),
  car TEXT CHECK (car IS NULL OR length(car) <= 120),
  km INTEGER CHECK (km IS NULL OR km >= 0),
  km_previous INTEGER CHECK (km_previous IS NULL OR km_previous >= 0),
  reported TEXT CHECK (reported IS NULL OR length(reported) <= 4000),
  due_date TEXT CHECK (due_date IS NULL OR due_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  valid_until TEXT CHECK (valid_until IS NULL OR valid_until GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  discount_cents INTEGER NOT NULL DEFAULT 0 CHECK (discount_cents >= 0),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','awaiting','approved','rejected','canceled')),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  approval_token_hash TEXT,
  token_version INTEGER,
  sent_at TEXT,
  sent_channel TEXT CHECK (sent_channel IS NULL OR sent_channel IN ('link','whatsapp')),
  decided_at TEXT,
  decided_name TEXT CHECK (decided_name IS NULL OR length(decided_name) <= 120),
  decided_via TEXT CHECK (decided_via IS NULL OR decided_via IN ('link','presencial','telefone','whatsapp','outro')),
  decided_version INTEGER,
  approved_total_cents INTEGER,
  reject_reason TEXT CHECK (reject_reason IS NULL OR length(reject_reason) <= 500),
  order_id TEXT REFERENCES ops_orders(id),
  converted_at TEXT,
  converted_by TEXT REFERENCES users(id),
  cancel_reason TEXT CHECK (cancel_reason IS NULL OR length(cancel_reason) <= 300),
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT,
  UNIQUE (company_id, number)
);
CREATE INDEX ops_budgets_company ON ops_budgets(company_id, status, created_at);
CREATE INDEX ops_budgets_plate ON ops_budgets(company_id, plate);
CREATE UNIQUE INDEX ops_budgets_ref ON ops_budgets(company_id, client_ref) WHERE client_ref IS NOT NULL;
-- vínculo único orçamento → OS: dois cliques, duas pessoas ou nova tentativa devolvem a mesma OS
CREATE UNIQUE INDEX ops_budgets_order ON ops_budgets(company_id, order_id) WHERE order_id IS NOT NULL;
CREATE UNIQUE INDEX ops_budgets_token ON ops_budgets(approval_token_hash) WHERE approval_token_hash IS NOT NULL;

CREATE TABLE ops_budget_items (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  budget_id TEXT NOT NULL REFERENCES ops_budgets(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('service','product')),
  product_id TEXT REFERENCES stk_products(id),
  service_id TEXT REFERENCES ops_services(id),
  description TEXT NOT NULL CHECK (length(description) BETWEEN 1 AND 200),
  qty_m INTEGER NOT NULL CHECK (qty_m > 0),
  price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
  cost_cents INTEGER NOT NULL DEFAULT 0 CHECK (cost_cents >= 0),
  approval TEXT NOT NULL DEFAULT 'pending' CHECK (approval IN ('pending','approved','declined')),
  decided_at TEXT,
  order_item_id TEXT REFERENCES ops_items(id),
  position INTEGER NOT NULL DEFAULT 0,
  archived_at TEXT
);
CREATE INDEX ops_budget_items_budget ON ops_budget_items(budget_id);

-- Fotos da chegada: registradas antes do envio (a que não chegou fica pendente e pode ser enviada de novo)
CREATE TABLE ops_budget_photos (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  budget_id TEXT NOT NULL REFERENCES ops_budgets(id) ON DELETE CASCADE,
  client_ref TEXT NOT NULL CHECK (length(client_ref) BETWEEN 8 AND 60),
  stage TEXT NOT NULL DEFAULT 'arrival' CHECK (stage IN ('arrival')),
  name TEXT CHECK (name IS NULL OR length(name) <= 160),
  mime TEXT CHECK (mime IS NULL OR length(mime) <= 40),
  size INTEGER CHECK (size IS NULL OR (size > 0 AND size <= 3145728)),
  data TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','uploaded')),
  attachment_id TEXT REFERENCES ops_attachments(id),
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  uploaded_at TEXT,
  archived_at TEXT,
  UNIQUE (budget_id, client_ref)
);
CREATE INDEX ops_budget_photos_budget ON ops_budget_photos(budget_id);

-- Histórico: criação, versões, envio, decisões (com o retrato dos itens) e conversão. Nunca é alterado.
CREATE TABLE ops_budget_events (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  budget_id TEXT NOT NULL REFERENCES ops_budgets(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (length(kind) <= 30),
  text TEXT NOT NULL CHECK (length(text) <= 1000),
  version INTEGER,
  data_json TEXT CHECK (data_json IS NULL OR length(data_json) <= 20000),
  user_id TEXT REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX ops_budget_events_budget ON ops_budget_events(budget_id, created_at);

ALTER TABLE ops_orders ADD COLUMN budget_id TEXT REFERENCES ops_budgets(id);
