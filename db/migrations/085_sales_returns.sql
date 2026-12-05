-- PDV · Logística reversa: devolução de itens de um pedido de venda, do pedido do cliente até o reembolso.
-- Solicitada → em trânsito (código de postagem/rastreio) → recebida (volta ao estoque se a pessoa marcar) → finalizada
-- (reembolso lançado em contas a pagar, se houver). Não devolve mais do que foi vendido.
CREATE TABLE sal_returns (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  order_id TEXT NOT NULL REFERENCES sal_orders(id),
  customer_id TEXT REFERENCES customers(id),
  reason TEXT NOT NULL CHECK (length(reason) BETWEEN 1 AND 300),
  status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','in_transit','received','finished','canceled')),
  carrier TEXT CHECK (carrier IS NULL OR length(carrier) <= 120),
  tracking_code TEXT CHECK (tracking_code IS NULL OR length(tracking_code) <= 60),
  total_cents INTEGER NOT NULL DEFAULT 0 CHECK (total_cents >= 0),
  restocked INTEGER NOT NULL DEFAULT 0 CHECK (restocked IN (0,1)),
  refund_method TEXT CHECK (refund_method IS NULL OR refund_method IN ('none','pix','transfer','cash','credit_card','credit_note')),
  refund_cents INTEGER CHECK (refund_cents IS NULL OR refund_cents >= 0),
  fin_entry_id TEXT REFERENCES fin_entries(id),
  notes TEXT CHECK (notes IS NULL OR length(notes) <= 2000),
  cancel_reason TEXT CHECK (cancel_reason IS NULL OR length(cancel_reason) <= 300),
  shipped_at TEXT,
  received_at TEXT,
  finished_at TEXT,
  canceled_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (company_id, number)
);
CREATE INDEX sal_returns_company ON sal_returns(company_id, status, created_at);
CREATE INDEX sal_returns_order ON sal_returns(order_id);

CREATE TABLE sal_return_items (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  return_id TEXT NOT NULL REFERENCES sal_returns(id) ON DELETE CASCADE,
  order_item_id TEXT NOT NULL REFERENCES sal_order_items(id),
  product_id TEXT NOT NULL REFERENCES stk_products(id),
  description TEXT NOT NULL CHECK (length(description) BETWEEN 1 AND 160),
  qty_m INTEGER NOT NULL CHECK (qty_m > 0),
  unit_price_cents INTEGER NOT NULL CHECK (unit_price_cents >= 0),
  total_cents INTEGER NOT NULL CHECK (total_cents >= 0)
);
CREATE INDEX sal_return_items_return ON sal_return_items(return_id);
