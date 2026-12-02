-- BOUT PDV: vendas presenciais com caixa (abertura, sangria, suprimento, fechamento), carrinho com descontos
-- (acima do limite só com autorização), várias formas de pagamento, trocas e devoluções, comissões e comprovante
-- não fiscal. Integra estoque (baixa por venda, volta na devolução) e financeiro (recebimentos). Emissão fiscal só
-- por integração autorizada (não incluída).

CREATE TABLE pdv_settings (
  company_id TEXT PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
  max_discount_bp INTEGER NOT NULL DEFAULT 500 CHECK (max_discount_bp BETWEEN 0 AND 10000),   -- desconto sem autorização (500 = 5%)
  commission_bp INTEGER NOT NULL DEFAULT 0 CHECK (commission_bp BETWEEN 0 AND 10000),
  allow_negative_stock INTEGER NOT NULL DEFAULT 0 CHECK (allow_negative_stock IN (0,1)),
  receipt_footer TEXT CHECK (receipt_footer IS NULL OR length(receipt_footer) <= 300),
  methods_json TEXT NOT NULL DEFAULT '{}',   -- por forma de pagamento: conta do financeiro e dias para receber
  updated_at TEXT NOT NULL
);

CREATE TABLE pdv_registers (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  unit_id TEXT NOT NULL REFERENCES units(id),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  opened_by TEXT NOT NULL REFERENCES users(id),
  opened_at TEXT NOT NULL,
  opening_cents INTEGER NOT NULL DEFAULT 0 CHECK (opening_cents >= 0),
  closed_by TEXT REFERENCES users(id),
  closed_at TEXT,
  expected_cents INTEGER,
  counted_cents INTEGER,
  note TEXT CHECK (note IS NULL OR length(note) <= 300)
);
CREATE INDEX pdv_registers_company ON pdv_registers(company_id, status);
CREATE UNIQUE INDEX pdv_registers_one_open ON pdv_registers(company_id, unit_id, opened_by) WHERE status = 'open';

CREATE TABLE pdv_cash_moves (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  register_id TEXT NOT NULL REFERENCES pdv_registers(id),
  kind TEXT NOT NULL CHECK (kind IN ('withdrawal','supply')),   -- sangria / suprimento
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  note TEXT CHECK (note IS NULL OR length(note) <= 300),
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX pdv_cash_moves_reg ON pdv_cash_moves(register_id);

CREATE TABLE pdv_sales (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  unit_id TEXT NOT NULL REFERENCES units(id),
  register_id TEXT NOT NULL REFERENCES pdv_registers(id),
  number INTEGER NOT NULL,
  customer_id TEXT REFERENCES customers(id),
  seller_user_id TEXT REFERENCES users(id),
  subtotal_cents INTEGER NOT NULL CHECK (subtotal_cents >= 0),
  discount_cents INTEGER NOT NULL DEFAULT 0 CHECK (discount_cents >= 0),
  total_cents INTEGER NOT NULL CHECK (total_cents >= 0),
  discount_authorized_by TEXT REFERENCES users(id),
  commission_bp INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed','canceled')),
  cancel_reason TEXT CHECK (cancel_reason IS NULL OR length(cancel_reason) <= 300),
  canceled_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  UNIQUE (company_id, number),
  CHECK (total_cents = subtotal_cents - discount_cents)
);
CREATE INDEX pdv_sales_company ON pdv_sales(company_id, created_at);
CREATE INDEX pdv_sales_register ON pdv_sales(register_id);

CREATE TABLE pdv_sale_items (
  id TEXT PRIMARY KEY,
  sale_id TEXT NOT NULL REFERENCES pdv_sales(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES stk_products(id),
  description TEXT NOT NULL,
  qty_m INTEGER NOT NULL CHECK (qty_m > 0),
  unit_price_cents INTEGER NOT NULL CHECK (unit_price_cents >= 0),
  total_cents INTEGER NOT NULL CHECK (total_cents >= 0),
  returned_m INTEGER NOT NULL DEFAULT 0 CHECK (returned_m >= 0 AND returned_m <= qty_m)
);
CREATE INDEX pdv_sale_items_sale ON pdv_sale_items(sale_id);

CREATE TABLE pdv_payments (
  id TEXT PRIMARY KEY,
  sale_id TEXT NOT NULL REFERENCES pdv_sales(id) ON DELETE CASCADE,
  method TEXT NOT NULL CHECK (method IN ('cash','pix','debit','credit','other')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),     -- valor que fica com a loja (sem o troco)
  received_cents INTEGER NOT NULL CHECK (received_cents >= amount_cents),   -- em dinheiro: o que o cliente entregou
  installments INTEGER NOT NULL DEFAULT 1 CHECK (installments BETWEEN 1 AND 24),
  fin_entry_id TEXT
);
CREATE INDEX pdv_payments_sale ON pdv_payments(sale_id);

CREATE TABLE pdv_returns (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  sale_id TEXT NOT NULL REFERENCES pdv_sales(id),
  register_id TEXT REFERENCES pdv_registers(id),
  kind TEXT NOT NULL CHECK (kind IN ('return','exchange')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
  refund_method TEXT NOT NULL CHECK (refund_method IN ('cash','pix','card','credit_note','none')),
  items_json TEXT NOT NULL,
  note TEXT CHECK (note IS NULL OR length(note) <= 300),
  fin_entry_id TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX pdv_returns_company ON pdv_returns(company_id, created_at);

INSERT OR IGNORE INTO permissions (key, module_key, name) SELECT 'pdv.sell', 'pdv', 'Vender no PDV e operar o próprio caixa' WHERE EXISTS (SELECT 1 FROM modules WHERE key='pdv');
INSERT OR IGNORE INTO permissions (key, module_key, name) SELECT 'pdv.manage', 'pdv', 'Autorizar descontos, cancelar vendas, trocas, relatórios e configurações do PDV' WHERE EXISTS (SELECT 1 FROM modules WHERE key='pdv');
INSERT OR IGNORE INTO role_permissions (role_id, permission_key)
  SELECT r.id, p.key FROM roles r JOIN permissions p ON p.key IN ('pdv.sell','pdv.manage') WHERE r.key = 'manager' AND r.is_system = 1;
INSERT OR IGNORE INTO role_permissions (role_id, permission_key)
  SELECT r.id, p.key FROM roles r JOIN permissions p ON p.key = 'pdv.sell' WHERE r.key IN ('sales','reception') AND r.is_system = 1;
