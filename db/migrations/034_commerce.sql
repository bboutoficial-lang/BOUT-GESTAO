-- BOUT Commerce: canais de venda (Mercado Livre, Shopee, Amazon, TikTok Shop, loja própria), anúncios ligados aos
-- produtos do estoque, pedidos com custos da venda (comissão, taxas, fretes, impostos, embalagem, publicidade),
-- expedição, cancelamentos e devoluções. Valores em centavos; percentuais em centésimos de % (bp).

CREATE TABLE cm_channels (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('mercadolivre','shopee','amazon','tiktok','own','other')),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  commission_bp INTEGER NOT NULL DEFAULT 0 CHECK (commission_bp BETWEEN 0 AND 10000),
  fixed_fee_cents INTEGER NOT NULL DEFAULT 0 CHECK (fixed_fee_cents BETWEEN 0 AND 100000000),
  tax_bp INTEGER NOT NULL DEFAULT 0 CHECK (tax_bp BETWEEN 0 AND 10000),
  payout_days INTEGER NOT NULL DEFAULT 0 CHECK (payout_days BETWEEN 0 AND 120),
  -- integração real (só Mercado Livre por enquanto), tokens criptografados com chave derivada de APP_KEY
  ext_user_id TEXT,
  ext_account TEXT,
  token_enc TEXT,
  token_expires_at TEXT,
  sync_status TEXT NOT NULL DEFAULT 'none' CHECK (sync_status IN ('none','connected','error')),
  last_sync_at TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT
);
CREATE INDEX cm_channels_company ON cm_channels(company_id);
CREATE UNIQUE INDEX cm_channels_ext ON cm_channels(kind, ext_user_id) WHERE ext_user_id IS NOT NULL AND archived_at IS NULL;

CREATE TABLE cm_listings (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  channel_id TEXT NOT NULL REFERENCES cm_channels(id),
  product_id TEXT NOT NULL REFERENCES stk_products(id),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 160),
  external_id TEXT CHECK (external_id IS NULL OR length(external_id) <= 60),
  price_cents INTEGER NOT NULL CHECK (price_cents > 0 AND price_cents <= 10000000000),
  shipping_cost_cents INTEGER NOT NULL DEFAULT 0 CHECK (shipping_cost_cents >= 0),
  packaging_cents INTEGER NOT NULL DEFAULT 0 CHECK (packaging_cents >= 0),
  ads_cents INTEGER NOT NULL DEFAULT 0 CHECK (ads_cents >= 0),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','closed')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT
);
CREATE INDEX cm_listings_company ON cm_listings(company_id, channel_id);
CREATE INDEX cm_listings_product ON cm_listings(company_id, product_id);

CREATE TABLE cm_orders (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  channel_id TEXT NOT NULL REFERENCES cm_channels(id),
  unit_id TEXT REFERENCES units(id),
  external_id TEXT CHECK (external_id IS NULL OR length(external_id) <= 60),
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','import','mercadolivre')),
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
CREATE INDEX cm_orders_company ON cm_orders(company_id, order_date);
CREATE INDEX cm_orders_status ON cm_orders(company_id, status);
CREATE UNIQUE INDEX cm_orders_ext ON cm_orders(company_id, channel_id, external_id) WHERE external_id IS NOT NULL;

CREATE TABLE cm_order_items (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  order_id TEXT NOT NULL REFERENCES cm_orders(id) ON DELETE CASCADE,
  listing_id TEXT REFERENCES cm_listings(id),
  product_id TEXT REFERENCES stk_products(id),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  sku TEXT CHECK (sku IS NULL OR length(sku) <= 60),
  qty INTEGER NOT NULL CHECK (qty BETWEEN 1 AND 100000),
  unit_price_cents INTEGER NOT NULL CHECK (unit_price_cents >= 0),
  unit_cost_cents INTEGER NOT NULL DEFAULT 0 CHECK (unit_cost_cents >= 0)
);
CREATE INDEX cm_order_items_order ON cm_order_items(order_id);
CREATE INDEX cm_order_items_company ON cm_order_items(company_id, product_id);

-- estado temporário do "Conectar com o Mercado Livre" (OAuth)
CREATE TABLE cm_oauth_states (
  state TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  channel_id TEXT NOT NULL REFERENCES cm_channels(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id),
  expires_at TEXT NOT NULL
);
CREATE INDEX cm_oauth_states_company ON cm_oauth_states(company_id);
