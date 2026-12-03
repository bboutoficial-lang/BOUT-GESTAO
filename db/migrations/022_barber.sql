-- BOUT Barber (barbearias): barbeiros ligados à agenda (BOUT Schedule) com comissão, fila do dia (cliente que chega sem
-- horário ou agendamento que chegou), comanda com serviços, produtos do BOUT Stock, desconto, gorjeta e pagamento dividido
-- (recebimento no BOUT Finance), clube de assinatura (planos mensais com cortes inclusos e cobrança gerada no Finance),
-- comissões pagas pelo Finance e clientes que não voltam.

CREATE TABLE brb_barbers (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  resource_id TEXT NOT NULL REFERENCES sch_resources(id),                    -- agenda do barbeiro
  service_bp INTEGER NOT NULL DEFAULT 0 CHECK (service_bp BETWEEN 0 AND 10000),   -- comissão em serviços (centésimos de %)
  product_bp INTEGER NOT NULL DEFAULT 0 CHECK (product_bp BETWEEN 0 AND 10000),   -- comissão em produtos
  archived_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (company_id, resource_id)
);

-- Clube de assinatura
CREATE TABLE brb_plans (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  price_cents INTEGER NOT NULL CHECK (price_cents > 0),
  uses_per_month INTEGER CHECK (uses_per_month IS NULL OR uses_per_month BETWEEN 1 AND 60),  -- nulo = ilimitado
  service_ids_json TEXT NOT NULL DEFAULT '[]',                                -- serviços da agenda inclusos
  archived_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX brb_plans_company ON brb_plans(company_id, archived_at);

CREATE TABLE brb_subscriptions (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  customer_id TEXT NOT NULL REFERENCES customers(id),
  plan_id TEXT NOT NULL REFERENCES brb_plans(id),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','canceled')),
  started_on TEXT NOT NULL CHECK (started_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  canceled_at TEXT,
  cancel_reason TEXT CHECK (cancel_reason IS NULL OR length(cancel_reason) <= 300),
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX brb_subscriptions_company ON brb_subscriptions(company_id, status);
CREATE UNIQUE INDEX brb_subscriptions_active ON brb_subscriptions(company_id, customer_id) WHERE status = 'active';

-- Cobrança mensal do clube (gerada pela barbearia no Finance; uma por assinatura e mês)
CREATE TABLE brb_subscription_charges (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  subscription_id TEXT NOT NULL REFERENCES brb_subscriptions(id),
  month TEXT NOT NULL CHECK (month GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]'),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  fin_entry_id TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  UNIQUE (subscription_id, month)
);
CREATE INDEX brb_subscription_charges_company ON brb_subscription_charges(company_id, month);

-- Comissões pagas (lote por barbeiro)
CREATE TABLE brb_payouts (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  barber_id TEXT NOT NULL REFERENCES brb_barbers(id),
  until_date TEXT NOT NULL CHECK (until_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  items INTEGER NOT NULL CHECK (items > 0),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  fin_entry_id TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX brb_payouts_barber ON brb_payouts(company_id, barber_id, created_at);

-- Comanda (atendimento): entra na fila, é atendida e fechada
CREATE TABLE brb_tickets (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  customer_id TEXT REFERENCES customers(id),
  customer_name TEXT NOT NULL CHECK (length(customer_name) BETWEEN 1 AND 120),
  barber_id TEXT REFERENCES brb_barbers(id),                                   -- nulo = primeiro barbeiro livre
  appointment_id TEXT REFERENCES sch_appointments(id),
  subscription_id TEXT REFERENCES brb_subscriptions(id),
  status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','in_service','closed','canceled')),
  day TEXT NOT NULL CHECK (day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),   -- dia de Brasília
  subtotal_cents INTEGER NOT NULL DEFAULT 0 CHECK (subtotal_cents >= 0),
  discount_cents INTEGER NOT NULL DEFAULT 0 CHECK (discount_cents >= 0),
  tip_cents INTEGER NOT NULL DEFAULT 0 CHECK (tip_cents >= 0),
  total_cents INTEGER NOT NULL DEFAULT 0 CHECK (total_cents >= 0),
  tip_payout_id TEXT REFERENCES brb_payouts(id),                               -- gorjeta vai para o barbeiro
  notes TEXT CHECK (notes IS NULL OR length(notes) <= 500),
  cancel_reason TEXT CHECK (cancel_reason IS NULL OR length(cancel_reason) <= 300),
  queued_at TEXT NOT NULL,
  started_at TEXT,
  closed_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (company_id, number)
);
CREATE INDEX brb_tickets_day ON brb_tickets(company_id, day, status);
CREATE INDEX brb_tickets_customer ON brb_tickets(company_id, customer_id, closed_at);
CREATE UNIQUE INDEX brb_tickets_appt ON brb_tickets(appointment_id) WHERE appointment_id IS NOT NULL AND status <> 'canceled';

CREATE TABLE brb_ticket_items (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  ticket_id TEXT NOT NULL REFERENCES brb_tickets(id),
  kind TEXT NOT NULL CHECK (kind IN ('service','product')),
  service_id TEXT REFERENCES sch_services(id),
  product_id TEXT REFERENCES stk_products(id),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  qty INTEGER NOT NULL DEFAULT 1 CHECK (qty BETWEEN 1 AND 99),
  unit_price_cents INTEGER NOT NULL CHECK (unit_price_cents >= 0),
  total_cents INTEGER NOT NULL CHECK (total_cents >= 0),                      -- 0 quando coberto pelo clube
  covered INTEGER NOT NULL DEFAULT 0 CHECK (covered IN (0,1)),
  barber_id TEXT REFERENCES brb_barbers(id),
  commission_cents INTEGER NOT NULL DEFAULT 0 CHECK (commission_cents >= 0),  -- gravada no fechamento
  payout_id TEXT REFERENCES brb_payouts(id),
  created_at TEXT NOT NULL
);
CREATE INDEX brb_ticket_items_ticket ON brb_ticket_items(company_id, ticket_id);
CREATE INDEX brb_ticket_items_barber ON brb_ticket_items(company_id, barber_id, payout_id);

CREATE TABLE brb_payments (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  ticket_id TEXT NOT NULL REFERENCES brb_tickets(id),
  method TEXT NOT NULL CHECK (method IN ('cash','pix','debit','credit','other')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  fin_entry_id TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX brb_payments_ticket ON brb_payments(company_id, ticket_id);
-- Permissões e funções padrão: syncCatalog (server/seed.js).
