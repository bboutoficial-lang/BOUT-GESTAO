-- BOUT Operations: ordens de serviço (OS) para oficinas, assistências técnicas e prestadores de serviços.
-- Orçamento com serviços e produtos, aprovação do cliente (link público ou registro interno), responsável, prazo,
-- checklist, custos internos, fotos e anexos, status e histórico que não pode ser alterado.
-- Ao concluir, produtos do estoque baixam no BOUT Stock; ao entregar, pode gerar conta a receber no BOUT Finance.

CREATE TABLE ops_orders (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  unit_id TEXT REFERENCES units(id),
  number INTEGER NOT NULL,
  customer_id TEXT NOT NULL REFERENCES customers(id),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 160),
  equipment TEXT CHECK (equipment IS NULL OR length(equipment) <= 200),          -- veículo, aparelho, local...
  reported TEXT CHECK (reported IS NULL OR length(reported) <= 4000),             -- problema relatado pelo cliente
  diagnosis TEXT CHECK (diagnosis IS NULL OR length(diagnosis) <= 4000),
  internal_notes TEXT CHECK (internal_notes IS NULL OR length(internal_notes) <= 4000),
  status TEXT NOT NULL DEFAULT 'quote' CHECK (status IN ('quote','awaiting','approved','rejected','in_progress','done','delivered','canceled')),
  assigned_to TEXT REFERENCES users(id),
  due_date TEXT CHECK (due_date IS NULL OR due_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  quote_valid_until TEXT CHECK (quote_valid_until IS NULL OR quote_valid_until GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  discount_cents INTEGER NOT NULL DEFAULT 0 CHECK (discount_cents >= 0),
  approval_token_hash TEXT,
  approval_sent_at TEXT,
  approved_at TEXT,
  approved_name TEXT CHECK (approved_name IS NULL OR length(approved_name) <= 120),
  approved_via TEXT CHECK (approved_via IS NULL OR approved_via IN ('link','internal')),
  approved_total_cents INTEGER,
  rejected_at TEXT,
  reject_reason TEXT CHECK (reject_reason IS NULL OR length(reject_reason) <= 500),
  started_at TEXT,
  done_at TEXT,
  delivered_at TEXT,
  canceled_at TEXT,
  cancel_reason TEXT CHECK (cancel_reason IS NULL OR length(cancel_reason) <= 500),
  stock_applied_at TEXT,
  fin_entry_id TEXT,
  archived_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (company_id, number)
);
CREATE INDEX ops_orders_company ON ops_orders(company_id, status, archived_at);
CREATE INDEX ops_orders_customer ON ops_orders(company_id, customer_id);
CREATE INDEX ops_orders_assigned ON ops_orders(company_id, assigned_to);
CREATE UNIQUE INDEX ops_orders_token ON ops_orders(approval_token_hash) WHERE approval_token_hash IS NOT NULL;
CREATE UNIQUE INDEX ops_orders_fin ON ops_orders(fin_entry_id) WHERE fin_entry_id IS NOT NULL;

-- Serviços e produtos do orçamento. Quantidade em milésimos; preço e custo por unidade em centavos.
CREATE TABLE ops_items (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  order_id TEXT NOT NULL REFERENCES ops_orders(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('service','product')),
  product_id TEXT REFERENCES stk_products(id),
  description TEXT NOT NULL CHECK (length(description) BETWEEN 1 AND 200),
  qty_m INTEGER NOT NULL CHECK (qty_m > 0),
  price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
  cost_cents INTEGER NOT NULL DEFAULT 0 CHECK (cost_cents >= 0),
  position INTEGER NOT NULL DEFAULT 0,
  archived_at TEXT
);
CREATE INDEX ops_items_order ON ops_items(order_id);
CREATE INDEX ops_items_company ON ops_items(company_id);

-- Custos internos (terceiros, deslocamento, peças compradas fora do estoque)
CREATE TABLE ops_costs (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  order_id TEXT NOT NULL REFERENCES ops_orders(id) ON DELETE CASCADE,
  description TEXT NOT NULL CHECK (length(description) BETWEEN 1 AND 200),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  archived_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX ops_costs_order ON ops_costs(order_id);
CREATE INDEX ops_costs_company ON ops_costs(company_id);

CREATE TABLE ops_checklist (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  order_id TEXT NOT NULL REFERENCES ops_orders(id) ON DELETE CASCADE,
  text TEXT NOT NULL CHECK (length(text) BETWEEN 1 AND 200),
  done_at TEXT,
  done_by TEXT REFERENCES users(id),
  position INTEGER NOT NULL DEFAULT 0,
  archived_at TEXT
);
CREATE INDEX ops_checklist_order ON ops_checklist(order_id);
CREATE INDEX ops_checklist_company ON ops_checklist(company_id);

-- Fotos e anexos (conteúdo em base64, até 3 MB cada)
CREATE TABLE ops_attachments (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  order_id TEXT NOT NULL REFERENCES ops_orders(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
  mime TEXT NOT NULL CHECK (length(mime) <= 100),
  size INTEGER NOT NULL CHECK (size > 0 AND size <= 3145728),
  data TEXT NOT NULL,
  is_public INTEGER NOT NULL DEFAULT 0,                                            -- aparece no link do cliente
  archived_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX ops_attachments_order ON ops_attachments(order_id);
CREATE INDEX ops_attachments_company ON ops_attachments(company_id);

-- Histórico da OS: nunca é alterado nem apagado
CREATE TABLE ops_events (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  order_id TEXT NOT NULL REFERENCES ops_orders(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (length(kind) <= 40),
  text TEXT NOT NULL CHECK (length(text) <= 1000),
  user_id TEXT REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX ops_events_order ON ops_events(order_id, created_at);
CREATE INDEX ops_events_company ON ops_events(company_id);
CREATE TRIGGER ops_events_no_update BEFORE UPDATE ON ops_events BEGIN SELECT RAISE(ABORT, 'ops_events_immutable'); END;

INSERT OR IGNORE INTO permissions (key, module_key, name) SELECT 'operations.view', 'operations', 'Ver ordens de serviço' WHERE EXISTS (SELECT 1 FROM modules WHERE key='operations');
INSERT OR IGNORE INTO permissions (key, module_key, name) SELECT 'operations.manage', 'operations', 'Criar e executar ordens de serviço' WHERE EXISTS (SELECT 1 FROM modules WHERE key='operations');
INSERT OR IGNORE INTO permissions (key, module_key, name) SELECT 'operations.close', 'operations', 'Cancelar, entregar e cobrar ordens de serviço' WHERE EXISTS (SELECT 1 FROM modules WHERE key='operations');
INSERT OR IGNORE INTO role_permissions (role_id, permission_key)
  SELECT r.id, p.key FROM roles r JOIN permissions p ON p.key IN ('operations.view','operations.manage','operations.close') WHERE r.key = 'manager' AND r.is_system = 1;
INSERT OR IGNORE INTO role_permissions (role_id, permission_key)
  SELECT r.id, p.key FROM roles r JOIN permissions p ON p.key IN ('operations.view','operations.manage') WHERE r.key IN ('reception','professional') AND r.is_system = 1;
