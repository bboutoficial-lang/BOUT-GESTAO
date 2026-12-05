-- Estoque · NF de entrada: o XML da NF-e do fornecedor vira entrada no estoque (custo da nota), com cada item ligado a
-- um produto (pelo código do fornecedor já usado antes, código de barras ou SKU) ou cadastrado na hora. A mesma NF não
-- entra duas vezes. Opcionalmente as duplicatas viram contas a pagar.
CREATE TABLE stk_nfe_entries (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  chave TEXT NOT NULL CHECK (length(chave) = 44),
  number TEXT NOT NULL CHECK (length(number) <= 20),
  series TEXT CHECK (series IS NULL OR length(series) <= 10),
  issue_date TEXT,
  supplier_id TEXT REFERENCES stk_suppliers(id),
  supplier_name TEXT CHECK (supplier_name IS NULL OR length(supplier_name) <= 160),
  supplier_doc TEXT CHECK (supplier_doc IS NULL OR length(supplier_doc) IN (11,14)),
  total_cents INTEGER NOT NULL DEFAULT 0 CHECK (total_cents >= 0),
  unit_id TEXT REFERENCES units(id),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','received','canceled')),
  xml TEXT NOT NULL CHECK (length(xml) <= 2000000),
  payables_created INTEGER NOT NULL DEFAULT 0,
  received_at TEXT,
  received_by TEXT REFERENCES users(id),
  cancel_reason TEXT CHECK (cancel_reason IS NULL OR length(cancel_reason) <= 300),
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (company_id, chave)
);
CREATE INDEX stk_nfe_entries_company ON stk_nfe_entries(company_id, status, created_at);

CREATE TABLE stk_nfe_items (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  entry_id TEXT NOT NULL REFERENCES stk_nfe_entries(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  supplier_code TEXT CHECK (supplier_code IS NULL OR length(supplier_code) <= 60),
  ean TEXT CHECK (ean IS NULL OR length(ean) <= 20),
  description TEXT NOT NULL CHECK (length(description) BETWEEN 1 AND 160),
  ncm TEXT CHECK (ncm IS NULL OR length(ncm) <= 10),
  cfop TEXT CHECK (cfop IS NULL OR length(cfop) <= 4),
  unit TEXT CHECK (unit IS NULL OR length(unit) <= 6),
  qty_m INTEGER NOT NULL CHECK (qty_m > 0),
  unit_cost_cents INTEGER NOT NULL CHECK (unit_cost_cents >= 0),
  total_cents INTEGER NOT NULL CHECK (total_cents >= 0),
  product_id TEXT REFERENCES stk_products(id),
  action TEXT NOT NULL DEFAULT 'link' CHECK (action IN ('link','create','ignore')),
  match_by TEXT CHECK (match_by IS NULL OR match_by IN ('supplier_code','barcode','sku','manual'))
);
CREATE INDEX stk_nfe_items_entry ON stk_nfe_items(entry_id, position);

-- Código do produto no fornecedor → produto da loja (aprendido a cada NF recebida)
CREATE TABLE stk_supplier_codes (
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  supplier_doc TEXT NOT NULL,
  supplier_code TEXT NOT NULL,
  product_id TEXT NOT NULL REFERENCES stk_products(id) ON DELETE CASCADE,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (company_id, supplier_doc, supplier_code)
);
