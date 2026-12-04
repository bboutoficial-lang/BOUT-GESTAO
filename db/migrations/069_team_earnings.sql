-- Agenda individual, ganhos por profissional e visão exclusiva da proprietária (0.73.0).
-- O funcionário vê só a própria agenda e o próprio extrato; a conta proprietária vê a equipe toda.
-- Pagar a venda (recebimento do cliente) e pagar a comissão (fechamento) são eventos separados.
-- Valores em centavos. Nada é apagado: lançamento anulado fica como 'void' e correções viram ajustes com motivo.

-- O que a proprietária libera para os funcionários na própria agenda
CREATE TABLE com_settings (
  company_id TEXT PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
  staff_book INTEGER NOT NULL DEFAULT 1 CHECK (staff_book IN (0,1)),     -- criar e remarcar compromissos próprios
  staff_block INTEGER NOT NULL DEFAULT 1 CHECK (staff_block IN (0,1)),   -- bloquear horários e lançar disponibilidade própria
  updated_by TEXT REFERENCES users(id),
  updated_at TEXT NOT NULL
);

-- Regras de comissão com vigência. Mudar a regra cria uma versão nova; a versão aplicada fica gravada no lançamento.
CREATE TABLE com_rules (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  resource_id TEXT REFERENCES sch_resources(id),     -- profissional (NULL = todos)
  service_id TEXT REFERENCES sch_services(id),       -- serviço (NULL = qualquer serviço)
  kind TEXT NOT NULL CHECK (kind IN ('percent','fixed')),
  rate_bp INTEGER CHECK (rate_bp IS NULL OR rate_bp BETWEEN 0 AND 10000),          -- % em centésimos (4000 = 40%)
  fixed_cents INTEGER CHECK (fixed_cents IS NULL OR fixed_cents BETWEEN 0 AND 100000000),
  base TEXT NOT NULL DEFAULT 'net' CHECK (base IN ('gross','net')),                -- net = valor do serviço menos descontos
  trigger_on TEXT NOT NULL DEFAULT 'done' CHECK (trigger_on IN ('done','received')),     -- serviço concluído ou valor recebido
  valid_from TEXT NOT NULL CHECK (valid_from GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  valid_to TEXT CHECK (valid_to IS NULL OR valid_to GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  version INTEGER NOT NULL DEFAULT 1,
  previous_id TEXT REFERENCES com_rules(id),
  reason TEXT CHECK (reason IS NULL OR length(reason) <= 300),
  archived_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  CHECK ((kind = 'percent' AND rate_bp IS NOT NULL) OR (kind = 'fixed' AND fixed_cents IS NOT NULL)),
  CHECK (valid_to IS NULL OR valid_to >= valid_from)
);
CREATE INDEX com_rules_company ON com_rules(company_id, resource_id, service_id);

-- Atendimento: o que foi feito para o cliente (vem da agenda ou é lançado pela proprietária)
CREATE TABLE com_tickets (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  unit_id TEXT REFERENCES units(id),
  customer_id TEXT REFERENCES customers(id),
  appointment_id TEXT REFERENCES sch_appointments(id),
  date TEXT NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','done','canceled')),
  total_cents INTEGER NOT NULL DEFAULT 0 CHECK (total_cents >= 0),
  ref TEXT,                                           -- evita duplicar o mesmo evento (ex.: appt:<id>)
  notes TEXT CHECK (notes IS NULL OR length(notes) <= 500),
  done_at TEXT,
  canceled_at TEXT,
  cancel_reason TEXT CHECK (cancel_reason IS NULL OR length(cancel_reason) <= 300),
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX com_tickets_company ON com_tickets(company_id, date);
CREATE UNIQUE INDEX com_tickets_ref ON com_tickets(company_id, ref) WHERE ref IS NOT NULL;

-- Linhas de serviço do atendimento
CREATE TABLE com_items (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  ticket_id TEXT NOT NULL REFERENCES com_tickets(id),
  service_id TEXT REFERENCES sch_services(id),
  description TEXT NOT NULL CHECK (length(description) BETWEEN 1 AND 160),
  gross_cents INTEGER NOT NULL CHECK (gross_cents BETWEEN 0 AND 100000000000),
  discount_cents INTEGER NOT NULL DEFAULT 0 CHECK (discount_cents >= 0),
  full_split INTEGER NOT NULL DEFAULT 1 CHECK (full_split IN (0,1)),   -- rateio integral: as parcelas somam 100%
  sort INTEGER NOT NULL DEFAULT 0,
  CHECK (discount_cents <= gross_cents)
);
CREATE INDEX com_items_ticket ON com_items(company_id, ticket_id);

-- Quem fez cada linha e com qual fração
CREATE TABLE com_parts (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL REFERENCES com_items(id),
  resource_id TEXT NOT NULL REFERENCES sch_resources(id),
  share_bp INTEGER NOT NULL CHECK (share_bp BETWEEN 1 AND 10000),
  role TEXT CHECK (role IS NULL OR length(role) <= 60),
  sort INTEGER NOT NULL DEFAULT 0,
  UNIQUE (item_id, resource_id)
);
CREATE INDEX com_parts_resource ON com_parts(company_id, resource_id);

-- Recebimentos do cliente (baixas, inclusive parciais). Estorno marca reversed_at; nada é apagado.
CREATE TABLE com_receipts (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  ticket_id TEXT NOT NULL REFERENCES com_tickets(id),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  received_on TEXT NOT NULL CHECK (received_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  ref TEXT CHECK (ref IS NULL OR length(ref) <= 120),  -- referência da baixa: repetir a mesma não duplica
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','finance','import')),
  reversed_at TEXT,
  reverse_reason TEXT CHECK (reverse_reason IS NULL OR length(reverse_reason) <= 300),
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX com_receipts_ticket ON com_receipts(company_id, ticket_id);
CREATE UNIQUE INDEX com_receipts_ref ON com_receipts(company_id, ref) WHERE ref IS NOT NULL;

-- Fechamento por profissional; com o BOUT Financeiro gera um único título a pagar
CREATE TABLE com_closings (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  resource_id TEXT NOT NULL REFERENCES sch_resources(id),
  period_from TEXT,
  period_to TEXT NOT NULL CHECK (period_to GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  total_cents INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'closed' CHECK (status IN ('closed','paid')),
  fin_entry_id TEXT REFERENCES fin_entries(id),
  paid_on TEXT CHECK (paid_on IS NULL OR paid_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  paid_ref TEXT CHECK (paid_ref IS NULL OR length(paid_ref) <= 120),
  paid_by TEXT REFERENCES users(id),
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX com_closings_company ON com_closings(company_id, resource_id);
CREATE UNIQUE INDEX com_closings_fin ON com_closings(fin_entry_id) WHERE fin_entry_id IS NOT NULL;

-- Extrato: cada lançamento de comissão ou ajuste. event_key impede duplicar o mesmo evento.
CREATE TABLE com_entries (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  resource_id TEXT NOT NULL REFERENCES sch_resources(id),
  ticket_id TEXT REFERENCES com_tickets(id),
  item_id TEXT REFERENCES com_items(id),
  part_id TEXT REFERENCES com_parts(id),
  receipt_id TEXT REFERENCES com_receipts(id),
  rule_id TEXT REFERENCES com_rules(id),
  rule_json TEXT,                                     -- versão da regra aplicada (taxa, base, gatilho)
  kind TEXT NOT NULL DEFAULT 'commission' CHECK (kind IN ('commission','adjustment')),
  ref_date TEXT NOT NULL CHECK (ref_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  base_cents INTEGER NOT NULL DEFAULT 0,
  amount_cents INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'accrued' CHECK (status IN ('accrued','approved','paid','void')),
  reason TEXT CHECK (reason IS NULL OR length(reason) <= 300),
  event_key TEXT NOT NULL,
  closing_id TEXT REFERENCES com_closings(id),
  approved_by TEXT REFERENCES users(id),
  approved_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX com_entries_resource ON com_entries(company_id, resource_id, status);
CREATE INDEX com_entries_part ON com_entries(company_id, part_id);
CREATE UNIQUE INDEX com_entries_event ON com_entries(company_id, event_key);

-- Contestação do funcionário: apontamento privado para a proprietária (não muda o cálculo)
CREATE TABLE com_disputes (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  resource_id TEXT NOT NULL REFERENCES sch_resources(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  entry_id TEXT REFERENCES com_entries(id),
  message TEXT NOT NULL CHECK (length(message) BETWEEN 3 AND 1000),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','answered')),
  answer TEXT CHECK (answer IS NULL OR length(answer) <= 1000),
  answered_by TEXT REFERENCES users(id),
  answered_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX com_disputes_company ON com_disputes(company_id, status);
