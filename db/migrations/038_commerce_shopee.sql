-- BOUT Commerce · Shopee (e Amazon depois): pedidos sincronizados com a origem certa e anúncios com variações.
-- O SQLite não altera CHECK: cm_orders é recriada com a origem ampliada. Os itens (únicos que apontam para cm_orders)
-- são guardados antes, porque o DROP apaga em cascata, e voltam depois. Tudo dentro da transação da migration.
CREATE TEMP TABLE _cm_items_bkp AS SELECT * FROM cm_order_items;

CREATE TABLE cm_orders_new (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  channel_id TEXT NOT NULL REFERENCES cm_channels(id),
  unit_id TEXT REFERENCES units(id),
  external_id TEXT CHECK (external_id IS NULL OR length(external_id) <= 60),
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','import','mercadolivre','shopee','amazon')),
  customer_name TEXT CHECK (customer_name IS NULL OR length(customer_name) <= 160),
  order_date TEXT NOT NULL CHECK (order_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  status TEXT NOT NULL CHECK (status IN ('pending','paid','shipped','delivered','canceled','returned')),
  items_cents INTEGER NOT NULL DEFAULT 0 CHECK (items_cents >= 0),
  shipping_charged_cents INTEGER NOT NULL DEFAULT 0 CHECK (shipping_charged_cents >= 0),
  discount_cents INTEGER NOT NULL DEFAULT 0 CHECK (discount_cents >= 0),
  commission_cents INTEGER NOT NULL DEFAULT 0 CHECK (commission_cents >= 0),
  fees_cents INTEGER NOT NULL DEFAULT 0 CHECK (fees_cents >= 0),
  shipping_cost_cents INTEGER NOT NULL DEFAULT 0 CHECK (shipping_cost_cents >= 0),
  tax_cents INTEGER NOT NULL DEFAULT 0 CHECK (tax_cents >= 0),
  packaging_cents INTEGER NOT NULL DEFAULT 0 CHECK (packaging_cents >= 0),
  ads_cents INTEGER NOT NULL DEFAULT 0 CHECK (ads_cents >= 0),
  cost_cents INTEGER NOT NULL DEFAULT 0 CHECK (cost_cents >= 0),
  carrier TEXT CHECK (carrier IS NULL OR length(carrier) <= 60),
  tracking_code TEXT CHECK (tracking_code IS NULL OR length(tracking_code) <= 60),
  shipped_at TEXT,
  delivered_at TEXT,
  closed_at TEXT,
  close_reason TEXT CHECK (close_reason IS NULL OR length(close_reason) <= 300),
  restocked INTEGER NOT NULL DEFAULT 0,
  stock_applied INTEGER NOT NULL DEFAULT 0,
  fin_entry_id TEXT REFERENCES fin_entries(id),
  notes TEXT CHECK (notes IS NULL OR length(notes) <= 2000),
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (company_id, number)
);
INSERT INTO cm_orders_new (id, company_id, number, channel_id, unit_id, external_id, source, customer_name, order_date, status, items_cents, shipping_charged_cents, discount_cents,
  commission_cents, fees_cents, shipping_cost_cents, tax_cents, packaging_cents, ads_cents, cost_cents, carrier, tracking_code, shipped_at, delivered_at, closed_at, close_reason,
  restocked, stock_applied, fin_entry_id, notes, created_by, created_at, updated_at)
SELECT id, company_id, number, channel_id, unit_id, external_id, source, customer_name, order_date, status, items_cents, shipping_charged_cents, discount_cents,
  commission_cents, fees_cents, shipping_cost_cents, tax_cents, packaging_cents, ads_cents, cost_cents, carrier, tracking_code, shipped_at, delivered_at, closed_at, close_reason,
  restocked, stock_applied, fin_entry_id, notes, created_by, created_at, updated_at FROM cm_orders;
DROP TABLE cm_orders;
ALTER TABLE cm_orders_new RENAME TO cm_orders;
CREATE INDEX cm_orders_company ON cm_orders(company_id, order_date);
CREATE INDEX cm_orders_status ON cm_orders(company_id, status);
CREATE UNIQUE INDEX cm_orders_ext ON cm_orders(company_id, channel_id, external_id) WHERE external_id IS NOT NULL;

INSERT INTO cm_order_items SELECT * FROM _cm_items_bkp WHERE id NOT IN (SELECT id FROM cm_order_items);
DROP TABLE _cm_items_bkp;

-- anúncio com variações (tamanho/cor) no canal: preço e estoque são por variação, ajustados no próprio canal
ALTER TABLE cm_listings ADD COLUMN ext_variations INTEGER NOT NULL DEFAULT 0 CHECK (ext_variations IN (0,1));
