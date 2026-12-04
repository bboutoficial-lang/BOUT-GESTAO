-- Perfil Lojista de vestuário (sobre o PDV e o BOUT Stock): modelo cadastrado uma vez com variantes por cor e
-- tamanho (cada variante é um produto do estoque, com SKU e código de barras próprios), recebimento em grade com
-- divergência por variante (corrigida uma a uma, com autorização do gestor) e troca pelo SKU correto com ajuste
-- da diferença de preço no caixa.

CREATE TABLE vt_models (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  ref_code TEXT NOT NULL CHECK (length(ref_code) BETWEEN 1 AND 30),
  category TEXT CHECK (category IS NULL OR length(category) <= 60),
  price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
  cost_cents INTEGER NOT NULL DEFAULT 0 CHECK (cost_cents >= 0),
  photo_mime TEXT,
  photo_data TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT,
  UNIQUE (company_id, ref_code)
);
CREATE INDEX vt_models_company ON vt_models(company_id, archived_at, name);

ALTER TABLE stk_products ADD COLUMN model_id TEXT REFERENCES vt_models(id);
ALTER TABLE stk_products ADD COLUMN color TEXT CHECK (color IS NULL OR length(color) <= 40);
ALTER TABLE stk_products ADD COLUMN size TEXT CHECK (size IS NULL OR length(size) <= 12);
CREATE UNIQUE INDEX stk_products_variant ON stk_products(model_id, color, size) WHERE model_id IS NOT NULL;

-- Recebimento em grade: linha igual ao esperado entra no estoque; linha divergente fica pendente até o gestor
-- autorizar a quantidade daquela variante (as demais não são tocadas)
CREATE TABLE vt_receipts (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  model_id TEXT NOT NULL REFERENCES vt_models(id),
  unit_id TEXT NOT NULL REFERENCES units(id),
  client_ref TEXT NOT NULL CHECK (length(client_ref) BETWEEN 8 AND 60),
  note TEXT CHECK (note IS NULL OR length(note) <= 300),
  status TEXT NOT NULL CHECK (status IN ('done','divergent')),
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (company_id, number),
  UNIQUE (company_id, client_ref)
);
CREATE INDEX vt_receipts_company ON vt_receipts(company_id, status);

CREATE TABLE vt_receipt_lines (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  receipt_id TEXT NOT NULL REFERENCES vt_receipts(id),
  product_id TEXT NOT NULL REFERENCES stk_products(id),
  expected_m INTEGER NOT NULL CHECK (expected_m >= 0),
  counted_m INTEGER NOT NULL CHECK (counted_m >= 0),
  status TEXT NOT NULL CHECK (status IN ('ok','divergent','corrected')),
  applied_m INTEGER NOT NULL DEFAULT 0,
  resolved_by TEXT REFERENCES users(id),
  resolved_at TEXT,
  resolve_note TEXT CHECK (resolve_note IS NULL OR length(resolve_note) <= 300),
  UNIQUE (receipt_id, product_id)
);
CREATE INDEX vt_receipt_lines_company ON vt_receipt_lines(company_id, status);

-- Troca pelo SKU correto: uma variante volta, outra sai; a diferença de preço entra (ou sai) do caixa
CREATE TABLE vt_exchanges (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  unit_id TEXT NOT NULL REFERENCES units(id),
  register_id TEXT NOT NULL REFERENCES pdv_registers(id),
  client_ref TEXT NOT NULL CHECK (length(client_ref) BETWEEN 8 AND 60),
  sale_id TEXT REFERENCES pdv_sales(id),
  sale_item_id TEXT REFERENCES pdv_sale_items(id),
  returned_product_id TEXT NOT NULL REFERENCES stk_products(id),
  new_product_id TEXT NOT NULL REFERENCES stk_products(id),
  qty_m INTEGER NOT NULL CHECK (qty_m > 0),
  returned_price_cents INTEGER NOT NULL CHECK (returned_price_cents >= 0),
  new_price_cents INTEGER NOT NULL CHECK (new_price_cents >= 0),
  diff_cents INTEGER NOT NULL,                     -- > 0 cliente paga; < 0 loja devolve
  diff_method TEXT CHECK (diff_method IS NULL OR diff_method IN ('cash','pix','debit','credit','credit_note')),
  reason TEXT NOT NULL CHECK (length(reason) BETWEEN 1 AND 300),
  customer TEXT CHECK (customer IS NULL OR length(customer) <= 120),
  cash_move_id TEXT REFERENCES pdv_cash_moves(id),
  fin_entry_id TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  UNIQUE (company_id, number),
  UNIQUE (company_id, client_ref)
);
CREATE INDEX vt_exchanges_company ON vt_exchanges(company_id, created_at);
