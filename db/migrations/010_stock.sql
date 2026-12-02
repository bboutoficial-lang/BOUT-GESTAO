-- BOUT Stock: produtos (SKU, código de barras, categoria, fornecedor, preço, custo médio), saldo por unidade
-- (disponível, reservado, mínimo), movimentações auditáveis (não podem ser alteradas nem apagadas), compras com
-- recebimento, inventários e transferências entre unidades. Quantidades em milésimos (qty_m) para aceitar kg, litros etc.

CREATE TABLE stk_categories (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  archived_at TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (company_id, name)
);

CREATE TABLE stk_suppliers (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  document TEXT CHECK (document IS NULL OR length(document) <= 30),
  phone TEXT CHECK (phone IS NULL OR length(phone) <= 30),
  email TEXT CHECK (email IS NULL OR length(email) <= 160),
  notes TEXT CHECK (notes IS NULL OR length(notes) <= 2000),
  archived_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX stk_suppliers_company ON stk_suppliers(company_id);

CREATE TABLE stk_products (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
  sku TEXT NOT NULL CHECK (length(sku) BETWEEN 1 AND 60),
  barcode TEXT CHECK (barcode IS NULL OR length(barcode) BETWEEN 4 AND 60),
  category_id TEXT REFERENCES stk_categories(id),
  supplier_id TEXT REFERENCES stk_suppliers(id),
  unit TEXT NOT NULL DEFAULT 'UN' CHECK (unit IN ('UN','KG','G','L','ML','M','CX','PC','PAR','KIT')),
  price_cents INTEGER CHECK (price_cents IS NULL OR price_cents >= 0),
  avg_cost_cents INTEGER NOT NULL DEFAULT 0 CHECK (avg_cost_cents >= 0),       -- custo médio por unidade
  min_qty_m INTEGER NOT NULL DEFAULT 0 CHECK (min_qty_m >= 0),
  notes TEXT CHECK (notes IS NULL OR length(notes) <= 2000),
  archived_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (company_id, sku)
);
CREATE UNIQUE INDEX stk_products_barcode ON stk_products(company_id, barcode) WHERE barcode IS NOT NULL;
CREATE INDEX stk_products_company ON stk_products(company_id, archived_at, name);

CREATE TABLE stk_balances (
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES stk_products(id) ON DELETE CASCADE,
  unit_id TEXT NOT NULL REFERENCES units(id),
  qty_m INTEGER NOT NULL DEFAULT 0,
  reserved_m INTEGER NOT NULL DEFAULT 0 CHECK (reserved_m >= 0),
  PRIMARY KEY (product_id, unit_id)
);
CREATE INDEX stk_balances_company ON stk_balances(company_id, unit_id);

-- Histórico auditável: cada linha registra a variação e o saldo resultante. Nunca é alterado nem apagado.
CREATE TABLE stk_moves (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES stk_products(id),
  unit_id TEXT NOT NULL REFERENCES units(id),
  kind TEXT NOT NULL CHECK (kind IN ('in','out','adjust','purchase','sale','return','loss','transfer_in','transfer_out','inventory')),
  qty_m INTEGER NOT NULL CHECK (qty_m <> 0),
  unit_value_cents INTEGER CHECK (unit_value_cents IS NULL OR unit_value_cents >= 0),  -- custo (entradas) ou valor (saídas)
  balance_after_m INTEGER NOT NULL,
  ref_type TEXT, ref_id TEXT,
  note TEXT CHECK (note IS NULL OR length(note) <= 300),
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX stk_moves_product ON stk_moves(company_id, product_id, created_at);
CREATE INDEX stk_moves_company ON stk_moves(company_id, created_at);
CREATE TRIGGER stk_moves_no_update BEFORE UPDATE ON stk_moves BEGIN SELECT RAISE(ABORT, 'stk_moves_immutable'); END;
CREATE TRIGGER stk_moves_no_delete BEFORE DELETE ON stk_moves WHEN EXISTS (SELECT 1 FROM companies WHERE id = OLD.company_id) BEGIN SELECT RAISE(ABORT, 'stk_moves_immutable'); END;

CREATE TABLE stk_purchases (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  supplier_id TEXT REFERENCES stk_suppliers(id),
  unit_id TEXT NOT NULL REFERENCES units(id),
  status TEXT NOT NULL DEFAULT 'ordered' CHECK (status IN ('draft','ordered','received','canceled')),
  expected_date TEXT CHECK (expected_date IS NULL OR expected_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  freight_cents INTEGER NOT NULL DEFAULT 0 CHECK (freight_cents >= 0),
  notes TEXT CHECK (notes IS NULL OR length(notes) <= 2000),
  received_at TEXT,
  fin_entry_id TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (company_id, number)
);
CREATE INDEX stk_purchases_company ON stk_purchases(company_id, status);
CREATE UNIQUE INDEX stk_purchases_fin ON stk_purchases(fin_entry_id) WHERE fin_entry_id IS NOT NULL;

CREATE TABLE stk_purchase_items (
  id TEXT PRIMARY KEY,
  purchase_id TEXT NOT NULL REFERENCES stk_purchases(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES stk_products(id),
  qty_m INTEGER NOT NULL CHECK (qty_m > 0),
  cost_cents INTEGER NOT NULL CHECK (cost_cents >= 0)
);
CREATE INDEX stk_purchase_items_p ON stk_purchase_items(purchase_id);

CREATE TABLE stk_inventories (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  unit_id TEXT NOT NULL REFERENCES units(id),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed','canceled')),
  note TEXT CHECK (note IS NULL OR length(note) <= 300),
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  closed_at TEXT
);
CREATE INDEX stk_inventories_company ON stk_inventories(company_id, status);

CREATE TABLE stk_inventory_items (
  inventory_id TEXT NOT NULL REFERENCES stk_inventories(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES stk_products(id),
  expected_m INTEGER NOT NULL,
  counted_m INTEGER,
  PRIMARY KEY (inventory_id, product_id)
);

INSERT OR IGNORE INTO permissions (key, module_key, name) SELECT 'stock.view', 'stock', 'Ver produtos, saldos e relatórios de estoque' WHERE EXISTS (SELECT 1 FROM modules WHERE key='stock');
INSERT OR IGNORE INTO permissions (key, module_key, name) SELECT 'stock.manage', 'stock', 'Cadastrar produtos e movimentar estoque' WHERE EXISTS (SELECT 1 FROM modules WHERE key='stock');
INSERT OR IGNORE INTO permissions (key, module_key, name) SELECT 'stock.purchase', 'stock', 'Fornecedores e pedidos de compra' WHERE EXISTS (SELECT 1 FROM modules WHERE key='stock');
INSERT OR IGNORE INTO role_permissions (role_id, permission_key)
  SELECT r.id, p.key FROM roles r JOIN permissions p ON p.key IN ('stock.view','stock.manage','stock.purchase') WHERE r.key = 'stock' AND r.is_system = 1;
INSERT OR IGNORE INTO role_permissions (role_id, permission_key)
  SELECT r.id, p.key FROM roles r JOIN permissions p ON p.key IN ('stock.view','stock.purchase') WHERE r.key = 'manager' AND r.is_system = 1;
