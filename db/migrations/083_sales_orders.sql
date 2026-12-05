-- PDV · Pedidos de venda e propostas comerciais (padrão Bling, sem unidade de negócio). A proposta vira pedido; o pedido
-- lança/estorna o estoque e as contas a receber (parcelas) quando a pessoa pede, e pode gerar a NF-e.
CREATE TABLE sal_orders (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('order','quote')),
  number INTEGER NOT NULL,
  customer_id TEXT REFERENCES customers(id),
  seller_user_id TEXT REFERENCES users(id),
  unit_id TEXT REFERENCES units(id),
  issue_date TEXT NOT NULL CHECK (issue_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  expected_date TEXT CHECK (expected_date IS NULL OR expected_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  valid_until TEXT CHECK (valid_until IS NULL OR valid_until GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','attended','approved','rejected','canceled')),
  items_cents INTEGER NOT NULL DEFAULT 0 CHECK (items_cents >= 0),
  discount_cents INTEGER NOT NULL DEFAULT 0 CHECK (discount_cents >= 0),
  freight_cents INTEGER NOT NULL DEFAULT 0 CHECK (freight_cents >= 0),
  total_cents INTEGER NOT NULL DEFAULT 0 CHECK (total_cents >= 0),
  commission_bp INTEGER NOT NULL DEFAULT 0 CHECK (commission_bp BETWEEN 0 AND 10000),
  payment_method TEXT CHECK (payment_method IS NULL OR payment_method IN ('pix','boleto','cash','credit_card','debit_card','transfer','check','other')),
  payment_condition TEXT CHECK (payment_condition IS NULL OR length(payment_condition) <= 60),
  installments_json TEXT NOT NULL DEFAULT '[]' CHECK (length(installments_json) <= 20000),
  category_id TEXT REFERENCES fin_categories(id),
  carrier_name TEXT CHECK (carrier_name IS NULL OR length(carrier_name) <= 120),
  freight_mode TEXT NOT NULL DEFAULT 'none' CHECK (freight_mode IN ('none','sender','recipient')),
  notes TEXT CHECK (notes IS NULL OR length(notes) <= 2000),
  internal_notes TEXT CHECK (internal_notes IS NULL OR length(internal_notes) <= 2000),
  stock_applied_at TEXT,
  fin_applied_at TEXT,
  source_id TEXT REFERENCES sal_orders(id),            -- proposta de onde o pedido veio, ou pedido clonado
  converted_order_id TEXT REFERENCES sal_orders(id),   -- proposta: o pedido gerado
  cancel_reason TEXT CHECK (cancel_reason IS NULL OR length(cancel_reason) <= 300),
  canceled_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (company_id, kind, number)
);
CREATE INDEX sal_orders_company ON sal_orders(company_id, kind, status, issue_date);

CREATE TABLE sal_order_items (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  order_id TEXT NOT NULL REFERENCES sal_orders(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  product_id TEXT NOT NULL REFERENCES stk_products(id),
  description TEXT NOT NULL CHECK (length(description) BETWEEN 1 AND 160),
  unit TEXT CHECK (unit IS NULL OR length(unit) <= 6),
  qty_m INTEGER NOT NULL CHECK (qty_m > 0),
  unit_price_cents INTEGER NOT NULL CHECK (unit_price_cents >= 0),
  discount_cents INTEGER NOT NULL DEFAULT 0 CHECK (discount_cents >= 0),
  total_cents INTEGER NOT NULL CHECK (total_cents >= 0)
);
CREATE INDEX sal_order_items_order ON sal_order_items(order_id, position);

-- Parcelas lançadas em contas a receber (para estornar depois)
CREATE TABLE sal_order_entries (
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  order_id TEXT NOT NULL REFERENCES sal_orders(id) ON DELETE CASCADE,
  entry_id TEXT NOT NULL REFERENCES fin_entries(id),
  PRIMARY KEY (order_id, entry_id)
);
CREATE INDEX sal_order_entries_company ON sal_order_entries(company_id, order_id);
