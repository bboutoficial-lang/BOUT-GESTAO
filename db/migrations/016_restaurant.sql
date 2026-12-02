-- BOUT Restaurant: cardápio (categorias, itens, adicionais), mesas, comandas de mesa/balcão/delivery próprio,
-- pedidos enviados à cozinha (novo → preparando → pronto → servido), taxa de serviço, pagamentos divididos e
-- fechamento com recebimento no BOUT Finance. Comprovante não fiscal.

CREATE TABLE rst_settings (
  company_id TEXT PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
  service_bp INTEGER NOT NULL DEFAULT 1000 CHECK (service_bp BETWEEN 0 AND 3000),     -- taxa de serviço das mesas (1000 = 10%)
  delivery_fee_cents INTEGER NOT NULL DEFAULT 0 CHECK (delivery_fee_cents >= 0),
  updated_at TEXT NOT NULL
);

CREATE TABLE rst_categories (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  sort INTEGER NOT NULL DEFAULT 0,
  archived_at TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (company_id, name)
);

CREATE TABLE rst_items (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  category_id TEXT REFERENCES rst_categories(id),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  description TEXT CHECK (description IS NULL OR length(description) <= 500),
  price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
  kitchen INTEGER NOT NULL DEFAULT 1 CHECK (kitchen IN (0,1)),                       -- 0 = sai direto (bebidas)
  available INTEGER NOT NULL DEFAULT 1 CHECK (available IN (0,1)),
  archived_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX rst_items_company ON rst_items(company_id, archived_at, category_id);

CREATE TABLE rst_addons (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  price_cents INTEGER NOT NULL DEFAULT 0 CHECK (price_cents >= 0),
  archived_at TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (company_id, name)
);

CREATE TABLE rst_tables (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 40),
  seats INTEGER CHECK (seats IS NULL OR seats BETWEEN 1 AND 100),
  archived_at TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (company_id, name)
);

CREATE TABLE rst_orders (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('table','counter','delivery')),
  table_id TEXT REFERENCES rst_tables(id),
  customer_id TEXT REFERENCES customers(id),
  customer_name TEXT CHECK (customer_name IS NULL OR length(customer_name) <= 120),
  customer_phone TEXT CHECK (customer_phone IS NULL OR length(customer_phone) <= 30),
  address TEXT CHECK (address IS NULL OR length(address) <= 300),
  people INTEGER CHECK (people IS NULL OR people BETWEEN 1 AND 100),
  service_bp INTEGER NOT NULL DEFAULT 0 CHECK (service_bp BETWEEN 0 AND 3000),
  delivery_fee_cents INTEGER NOT NULL DEFAULT 0 CHECK (delivery_fee_cents >= 0),
  discount_cents INTEGER NOT NULL DEFAULT 0 CHECK (discount_cents >= 0),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed','canceled')),
  delivery_status TEXT CHECK (delivery_status IS NULL OR delivery_status IN ('received','preparing','out','delivered')),
  notes TEXT CHECK (notes IS NULL OR length(notes) <= 1000),
  total_cents INTEGER,                                  -- gravado no fechamento
  change_cents INTEGER,
  cancel_reason TEXT CHECK (cancel_reason IS NULL OR length(cancel_reason) <= 300),
  fin_entry_id TEXT,
  opened_by TEXT REFERENCES users(id),
  closed_by TEXT REFERENCES users(id),
  opened_at TEXT NOT NULL,
  closed_at TEXT,
  UNIQUE (company_id, number)
);
CREATE INDEX rst_orders_company ON rst_orders(company_id, status, opened_at);
CREATE UNIQUE INDEX rst_orders_table_open ON rst_orders(table_id) WHERE status = 'open' AND table_id IS NOT NULL;

CREATE TABLE rst_order_items (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  order_id TEXT NOT NULL REFERENCES rst_orders(id),
  item_id TEXT REFERENCES rst_items(id),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  qty INTEGER NOT NULL CHECK (qty BETWEEN 1 AND 999),
  unit_cents INTEGER NOT NULL CHECK (unit_cents >= 0),
  addons TEXT,                                          -- JSON [{name, price_cents}]
  addons_cents INTEGER NOT NULL DEFAULT 0 CHECK (addons_cents >= 0),   -- soma por unidade
  notes TEXT CHECK (notes IS NULL OR length(notes) <= 300),
  kitchen INTEGER NOT NULL DEFAULT 1 CHECK (kitchen IN (0,1)),
  kitchen_status TEXT NOT NULL DEFAULT 'new' CHECK (kitchen_status IN ('new','preparing','ready','served','canceled')),
  cancel_reason TEXT CHECK (cancel_reason IS NULL OR length(cancel_reason) <= 300),
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  ready_at TEXT,
  served_at TEXT
);
CREATE INDEX rst_order_items_order ON rst_order_items(order_id);
CREATE INDEX rst_order_items_kitchen ON rst_order_items(company_id, kitchen_status, created_at);

CREATE TABLE rst_payments (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  order_id TEXT NOT NULL REFERENCES rst_orders(id),
  method TEXT NOT NULL CHECK (method IN ('cash','pix','credit','debit','voucher','other')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX rst_payments_order ON rst_payments(order_id);
-- Permissões, planos e funções padrão do módulo são aplicados por syncCatalog (server/seed.js).
