-- BOUT Schedule: agenda profissional com profissionais, salas e equipamentos, serviços com preço e duração,
-- horários de funcionamento, bloqueios/férias/feriados, agendamentos (recorrentes, confirmação, reagendamento,
-- cancelamento, falta), lista de espera e página pública de agendamento.
-- Horários guardados no horário local da empresa (Brasília) no formato AAAA-MM-DDTHH:MM.
-- Conflitos são impedidos no próprio banco (gatilhos abaixo), além da checagem no servidor.

CREATE TABLE sch_resources (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  unit_id TEXT REFERENCES units(id),
  kind TEXT NOT NULL CHECK (kind IN ('professional','room','equipment')),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  user_id TEXT REFERENCES users(id),                       -- profissional ligado a um colaborador (vê a própria agenda)
  color TEXT CHECK (color IS NULL OR color GLOB '#[0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]'),
  public_booking INTEGER NOT NULL DEFAULT 1 CHECK (public_booking IN (0,1)),
  archived_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX sch_resources_company ON sch_resources(company_id, kind);

CREATE TABLE sch_services (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  duration_min INTEGER NOT NULL CHECK (duration_min BETWEEN 5 AND 720),
  price_cents INTEGER CHECK (price_cents IS NULL OR price_cents >= 0),
  description TEXT CHECK (description IS NULL OR length(description) <= 500),
  public_booking INTEGER NOT NULL DEFAULT 1 CHECK (public_booking IN (0,1)),
  archived_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX sch_services_company ON sch_services(company_id);

-- Quais profissionais fazem cada serviço (vazio = todos)
CREATE TABLE sch_service_resources (
  service_id TEXT NOT NULL REFERENCES sch_services(id) ON DELETE CASCADE,
  resource_id TEXT NOT NULL REFERENCES sch_resources(id) ON DELETE CASCADE,
  PRIMARY KEY (service_id, resource_id)
);

-- Horários de funcionamento: resource_id NULL = horário padrão da empresa. Vários intervalos por dia (ex.: pausa do almoço).
CREATE TABLE sch_hours (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  resource_id TEXT REFERENCES sch_resources(id) ON DELETE CASCADE,
  weekday INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 6),     -- 0 = domingo
  start_min INTEGER NOT NULL CHECK (start_min BETWEEN 0 AND 1439),
  end_min INTEGER NOT NULL CHECK (end_min BETWEEN 1 AND 1440),
  CHECK (end_min > start_min)
);
CREATE INDEX sch_hours_company ON sch_hours(company_id, resource_id, weekday);

-- Bloqueios, férias e feriados: resource_id NULL = vale para a empresa toda
CREATE TABLE sch_blocks (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  resource_id TEXT REFERENCES sch_resources(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'block' CHECK (kind IN ('block','vacation','holiday')),
  starts_at TEXT NOT NULL CHECK (starts_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]'),
  ends_at TEXT NOT NULL CHECK (ends_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]'),
  reason TEXT CHECK (reason IS NULL OR length(reason) <= 200),
  archived_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  CHECK (ends_at > starts_at)
);
CREATE INDEX sch_blocks_company ON sch_blocks(company_id, starts_at);

CREATE TABLE sch_appointments (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  unit_id TEXT REFERENCES units(id),
  resource_id TEXT NOT NULL REFERENCES sch_resources(id),     -- profissional
  room_id TEXT REFERENCES sch_resources(id),
  equipment_id TEXT REFERENCES sch_resources(id),
  service_id TEXT REFERENCES sch_services(id),
  customer_id TEXT REFERENCES customers(id),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 160),
  starts_at TEXT NOT NULL CHECK (starts_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]'),
  ends_at TEXT NOT NULL CHECK (ends_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]'),
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','confirmed','done','canceled','no_show')),
  price_cents INTEGER CHECK (price_cents IS NULL OR price_cents >= 0),
  notes TEXT CHECK (notes IS NULL OR length(notes) <= 2000),
  source TEXT NOT NULL DEFAULT 'internal' CHECK (source IN ('internal','public')),
  recurrence_id TEXT,
  rescheduled_from TEXT,
  cancel_reason TEXT CHECK (cancel_reason IS NULL OR length(cancel_reason) <= 300),
  cancel_token_hash TEXT,                                   -- link de cancelamento da página pública
  fin_entry_id TEXT,                                         -- cobrança gerada no BOUT Finance (evita duplicar)
  confirmed_at TEXT,
  canceled_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (ends_at > starts_at),
  CHECK (room_id IS NULL OR room_id <> resource_id),
  CHECK (equipment_id IS NULL OR equipment_id <> resource_id)
);
CREATE INDEX sch_appt_company ON sch_appointments(company_id, starts_at);
CREATE INDEX sch_appt_resource ON sch_appointments(resource_id, starts_at);
CREATE INDEX sch_appt_room ON sch_appointments(room_id, starts_at);
CREATE INDEX sch_appt_equipment ON sch_appointments(equipment_id, starts_at);
CREATE INDEX sch_appt_customer ON sch_appointments(company_id, customer_id);
CREATE UNIQUE INDEX sch_appt_fin ON sch_appointments(fin_entry_id) WHERE fin_entry_id IS NOT NULL;

-- Conflitos impedidos no banco: o mesmo profissional, sala ou equipamento não pode ter dois agendamentos
-- ativos (não cancelados) no mesmo horário. Vale também para gravações simultâneas.
CREATE TRIGGER sch_appt_conflict_ins BEFORE INSERT ON sch_appointments
WHEN NEW.status NOT IN ('canceled') AND EXISTS (
  SELECT 1 FROM sch_appointments a WHERE a.company_id = NEW.company_id AND a.status <> 'canceled'
    AND a.starts_at < NEW.ends_at AND a.ends_at > NEW.starts_at
    AND (a.resource_id = NEW.resource_id
      OR (NEW.room_id IS NOT NULL AND (a.room_id = NEW.room_id))
      OR (NEW.equipment_id IS NOT NULL AND (a.equipment_id = NEW.equipment_id))))
BEGIN SELECT RAISE(ABORT, 'sch_conflict'); END;

CREATE TRIGGER sch_appt_conflict_upd BEFORE UPDATE OF starts_at, ends_at, resource_id, room_id, equipment_id, status ON sch_appointments
WHEN NEW.status NOT IN ('canceled') AND EXISTS (
  SELECT 1 FROM sch_appointments a WHERE a.company_id = NEW.company_id AND a.id <> NEW.id AND a.status <> 'canceled'
    AND a.starts_at < NEW.ends_at AND a.ends_at > NEW.starts_at
    AND (a.resource_id = NEW.resource_id
      OR (NEW.room_id IS NOT NULL AND (a.room_id = NEW.room_id))
      OR (NEW.equipment_id IS NOT NULL AND (a.equipment_id = NEW.equipment_id))))
BEGIN SELECT RAISE(ABORT, 'sch_conflict'); END;

CREATE TABLE sch_waitlist (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  customer_id TEXT REFERENCES customers(id),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  phone TEXT CHECK (phone IS NULL OR length(phone) <= 30),
  service_id TEXT REFERENCES sch_services(id),
  resource_id TEXT REFERENCES sch_resources(id),
  preference TEXT CHECK (preference IS NULL OR length(preference) <= 300),
  status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','scheduled','canceled')),
  appointment_id TEXT REFERENCES sch_appointments(id),
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX sch_waitlist_company ON sch_waitlist(company_id, status);

-- Página pública de agendamento
CREATE TABLE sch_settings (
  company_id TEXT PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
  public_enabled INTEGER NOT NULL DEFAULT 0 CHECK (public_enabled IN (0,1)),
  slug TEXT UNIQUE CHECK (slug IS NULL OR (length(slug) BETWEEN 3 AND 40 AND slug NOT GLOB '*[^a-z0-9-]*')),
  title TEXT CHECK (title IS NULL OR length(title) <= 80),
  intro TEXT CHECK (intro IS NULL OR length(intro) <= 500),
  min_notice_min INTEGER NOT NULL DEFAULT 120 CHECK (min_notice_min BETWEEN 0 AND 20160),
  max_days_ahead INTEGER NOT NULL DEFAULT 30 CHECK (max_days_ahead BETWEEN 1 AND 365),
  slot_step_min INTEGER NOT NULL DEFAULT 30 CHECK (slot_step_min IN (5,10,15,20,30,45,60)),
  auto_confirm INTEGER NOT NULL DEFAULT 0 CHECK (auto_confirm IN (0,1)),
  updated_at TEXT NOT NULL
);

-- Permissões do módulo nas funções já existentes (proprietário e administrador recebem tudo na inicialização)
INSERT OR IGNORE INTO permissions (key, module_key, name) SELECT 'schedule.view', 'schedule', 'Ver a própria agenda' WHERE EXISTS (SELECT 1 FROM modules WHERE key='schedule');
INSERT OR IGNORE INTO permissions (key, module_key, name) SELECT 'schedule.view_all', 'schedule', 'Ver a agenda de todos os profissionais' WHERE EXISTS (SELECT 1 FROM modules WHERE key='schedule');
INSERT OR IGNORE INTO permissions (key, module_key, name) SELECT 'schedule.manage', 'schedule', 'Criar, confirmar, remarcar e cancelar agendamentos' WHERE EXISTS (SELECT 1 FROM modules WHERE key='schedule');
INSERT OR IGNORE INTO permissions (key, module_key, name) SELECT 'schedule.settings', 'schedule', 'Configurar serviços, profissionais, horários e página pública' WHERE EXISTS (SELECT 1 FROM modules WHERE key='schedule');
INSERT OR IGNORE INTO role_permissions (role_id, permission_key)
  SELECT r.id, p.key FROM roles r JOIN permissions p ON p.key IN ('schedule.view','schedule.view_all','schedule.manage') WHERE r.key IN ('manager','reception') AND r.is_system = 1;
INSERT OR IGNORE INTO role_permissions (role_id, permission_key)
  SELECT r.id, p.key FROM roles r JOIN permissions p ON p.key IN ('schedule.view','schedule.manage') WHERE r.key = 'professional' AND r.is_system = 1;
INSERT OR IGNORE INTO role_permissions (role_id, permission_key)
  SELECT r.id, p.key FROM roles r JOIN permissions p ON p.key IN ('schedule.view','schedule.view_all') WHERE r.key = 'sales' AND r.is_system = 1;
