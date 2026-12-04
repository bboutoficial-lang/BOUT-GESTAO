-- Perfil Comerciante de autopeças (sobre o BOUT Stock): fabricante e prateleira da peça, referências cruzadas
-- (código original, paralelo, do fabricante), aplicação por veículo (marca, modelo, anos, motor, posição, quantidade,
-- fonte e confirmação), pedidos de balcão com reserva por linha (atendida de imediato ou em falta), saldo informado
-- por canal externo para conciliar com o balcão e ajuste de saldo identificado com aprovação do gestor.

ALTER TABLE stk_products ADD COLUMN manufacturer TEXT CHECK (manufacturer IS NULL OR length(manufacturer) <= 80);
ALTER TABLE stk_products ADD COLUMN location TEXT CHECK (location IS NULL OR length(location) <= 60);   -- prateleira / posição física

CREATE TABLE ap_cross_refs (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES stk_products(id),
  code TEXT NOT NULL CHECK (length(code) BETWEEN 1 AND 60),
  code_norm TEXT NOT NULL CHECK (length(code_norm) BETWEEN 1 AND 60),     -- só letras e números, maiúsculas
  kind TEXT NOT NULL DEFAULT 'parallel' CHECK (kind IN ('original','parallel','manufacturer')),
  brand TEXT CHECK (brand IS NULL OR length(brand) <= 80),
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  archived_at TEXT
);
CREATE UNIQUE INDEX ap_cross_refs_u ON ap_cross_refs(company_id, product_id, code_norm) WHERE archived_at IS NULL;
CREATE INDEX ap_cross_refs_code ON ap_cross_refs(company_id, code_norm);

CREATE TABLE ap_applications (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES stk_products(id),
  make TEXT NOT NULL CHECK (length(make) BETWEEN 1 AND 60),
  model TEXT NOT NULL CHECK (length(model) BETWEEN 1 AND 80),
  year_from INTEGER NOT NULL CHECK (year_from BETWEEN 1900 AND 2100),
  year_to INTEGER NOT NULL CHECK (year_to BETWEEN 1900 AND 2100 AND year_to >= year_from),
  engine TEXT CHECK (engine IS NULL OR length(engine) <= 40),
  engine_norm TEXT,
  position TEXT CHECK (position IS NULL OR length(position) <= 60),       -- posição no veículo (ex.: dianteira esquerda)
  qty_m INTEGER NOT NULL DEFAULT 1000 CHECK (qty_m > 0),                  -- quantidade por veículo
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','manufacturer','supplier','licensed')),
  source_note TEXT CHECK (source_note IS NULL OR length(source_note) <= 300),
  status TEXT NOT NULL DEFAULT 'unconfirmed' CHECK (status IN ('unconfirmed','confirmed')),
  confirmed_by TEXT REFERENCES users(id),
  confirmed_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT
);
CREATE INDEX ap_applications_product ON ap_applications(company_id, product_id);
CREATE INDEX ap_applications_vehicle ON ap_applications(company_id, make, model);

-- Arquivo que comprova a aplicação (foto do catálogo, ficha do fabricante)
CREATE TABLE ap_files (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  application_id TEXT NOT NULL REFERENCES ap_applications(id),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  data TEXT NOT NULL,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  archived_at TEXT
);
CREATE INDEX ap_files_app ON ap_files(company_id, application_id);

-- Pedido de balcão (para a oficina ou cliente): rascunho → pendente (reservado, aguardando retirada) → concluído
CREATE TABLE ap_requests (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  unit_id TEXT NOT NULL REFERENCES units(id),
  customer_id TEXT REFERENCES customers(id),
  requester TEXT NOT NULL CHECK (length(requester) BETWEEN 1 AND 120),
  vehicle TEXT CHECK (vehicle IS NULL OR length(vehicle) <= 160),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','pending','done','canceled')),
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  done_at TEXT,
  canceled_at TEXT,
  cancel_reason TEXT CHECK (cancel_reason IS NULL OR length(cancel_reason) <= 300),
  UNIQUE (company_id, number)
);
CREATE INDEX ap_requests_company ON ap_requests(company_id, status, created_at);

-- Linha do pedido: reservada (atendida de imediato), em falta (sem saldo: item identificado, nada reservado),
-- entregue ou liberada. client_ref (gerado no aparelho) torna o envio repetível sem reservar duas vezes.
CREATE TABLE ap_request_lines (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  request_id TEXT NOT NULL REFERENCES ap_requests(id),
  client_ref TEXT NOT NULL CHECK (length(client_ref) BETWEEN 8 AND 60),
  product_id TEXT NOT NULL REFERENCES stk_products(id),
  application_id TEXT REFERENCES ap_applications(id),
  qty_m INTEGER NOT NULL CHECK (qty_m > 0),
  price_cents INTEGER NOT NULL DEFAULT 0 CHECK (price_cents >= 0),
  status TEXT NOT NULL CHECK (status IN ('reserved','missing','delivered','released')),
  immediate INTEGER NOT NULL DEFAULT 0 CHECK (immediate IN (0,1)),
  error TEXT CHECK (error IS NULL OR length(error) <= 300),
  located_at TEXT,
  located_by TEXT REFERENCES users(id),
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (request_id, client_ref)
);
CREATE INDEX ap_request_lines_company ON ap_request_lines(company_id, created_at);
CREATE INDEX ap_request_lines_request ON ap_request_lines(request_id);

-- Saldo que o canal externo informa (sem integração configurada: origem manual, identificada)
CREATE TABLE ap_channel_stock (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES stk_products(id),
  channel TEXT NOT NULL CHECK (length(channel) BETWEEN 1 AND 60),
  qty_m INTEGER NOT NULL CHECK (qty_m >= 0),
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','integration')),
  informed_by TEXT REFERENCES users(id),
  informed_at TEXT NOT NULL,
  UNIQUE (company_id, product_id, channel)
);

-- Ajuste de saldo identificado: o estoquista registra a contagem; o gestor aprova (vira movimentação de ajuste)
CREATE TABLE ap_adjustments (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES stk_products(id),
  unit_id TEXT NOT NULL REFERENCES units(id),
  system_m INTEGER NOT NULL,
  counted_m INTEGER NOT NULL CHECK (counted_m >= 0),
  reason TEXT NOT NULL CHECK (length(reason) BETWEEN 1 AND 300),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  requested_by TEXT REFERENCES users(id),
  requested_at TEXT NOT NULL,
  decided_by TEXT REFERENCES users(id),
  decided_at TEXT,
  decision_note TEXT CHECK (decision_note IS NULL OR length(decision_note) <= 300)
);
CREATE INDEX ap_adjustments_company ON ap_adjustments(company_id, status);

INSERT OR IGNORE INTO permissions (key, module_key, name) SELECT 'stock.counter', 'stock', 'Balcão: consultar aplicação, reservar e entregar peças' WHERE EXISTS (SELECT 1 FROM modules WHERE key='stock');
INSERT OR IGNORE INTO permissions (key, module_key, name) SELECT 'stock.approve', 'stock', 'Aprovar ajuste de saldo identificado' WHERE EXISTS (SELECT 1 FROM modules WHERE key='stock');
-- Balconista (recepção e comercial) consulta e reserva sem ver custo (só stock.counter); estoquista confere e conta; gestor aprova ajuste
INSERT OR IGNORE INTO role_permissions (role_id, permission_key)
  SELECT r.id, p.key FROM roles r JOIN permissions p ON p.key IN ('stock.counter') WHERE r.key IN ('reception','sales') AND r.is_system = 1;
INSERT OR IGNORE INTO role_permissions (role_id, permission_key)
  SELECT r.id, p.key FROM roles r JOIN permissions p ON p.key IN ('stock.counter') WHERE r.key = 'stock' AND r.is_system = 1;
INSERT OR IGNORE INTO role_permissions (role_id, permission_key)
  SELECT r.id, p.key FROM roles r JOIN permissions p ON p.key IN ('stock.counter','stock.approve') WHERE r.key IN ('manager','owner','admin') AND r.is_system = 1;
