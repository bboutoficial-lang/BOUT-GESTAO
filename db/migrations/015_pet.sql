-- BOUT Pet: pets ligados ao tutor (cliente), serviços (banho, tosa, consulta, creche, hotel), atendimentos do dia
-- (agendado → chegou → em atendimento → pronto → entregue), carteira de vacinas/vermífugos/antipulgas com próximas doses,
-- pacotes de banho (sessões usadas e restantes) e cobrança no BOUT Finance.

CREATE TABLE pet_pets (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  customer_id TEXT NOT NULL REFERENCES customers(id),                       -- tutor
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  species TEXT NOT NULL DEFAULT 'dog' CHECK (species IN ('dog','cat','bird','rodent','reptile','other')),
  breed TEXT CHECK (breed IS NULL OR length(breed) <= 80),
  size TEXT CHECK (size IS NULL OR size IN ('mini','small','medium','large','giant')),
  sex TEXT CHECK (sex IS NULL OR sex IN ('m','f')),
  birth_date TEXT CHECK (birth_date IS NULL OR birth_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  weight_g INTEGER CHECK (weight_g IS NULL OR weight_g BETWEEN 1 AND 200000),
  coat TEXT CHECK (coat IS NULL OR length(coat) <= 80),
  neutered INTEGER CHECK (neutered IS NULL OR neutered IN (0,1)),
  allergies TEXT CHECK (allergies IS NULL OR length(allergies) <= 1000),
  temperament TEXT CHECK (temperament IS NULL OR length(temperament) <= 500),
  notes TEXT CHECK (notes IS NULL OR length(notes) <= 4000),
  archived_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX pet_pets_company ON pet_pets(company_id, archived_at, name);
CREATE INDEX pet_pets_tutor ON pet_pets(company_id, customer_id);

CREATE TABLE pet_services (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  kind TEXT NOT NULL DEFAULT 'bath' CHECK (kind IN ('bath','grooming','bath_grooming','vet','daycare','hotel','other')),
  price_cents INTEGER NOT NULL DEFAULT 0 CHECK (price_cents >= 0),
  duration_min INTEGER NOT NULL DEFAULT 60 CHECK (duration_min BETWEEN 5 AND 1440),
  archived_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (company_id, name)
);

-- Pacotes: sessões compradas; cada atendimento entregue com o pacote consome uma sessão
CREATE TABLE pet_packages (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  pet_id TEXT NOT NULL REFERENCES pet_pets(id),
  service_id TEXT REFERENCES pet_services(id),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  total_sessions INTEGER NOT NULL CHECK (total_sessions BETWEEN 1 AND 365),
  used_sessions INTEGER NOT NULL DEFAULT 0 CHECK (used_sessions >= 0),
  price_cents INTEGER NOT NULL DEFAULT 0 CHECK (price_cents >= 0),
  valid_until TEXT CHECK (valid_until IS NULL OR valid_until GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','finished','canceled')),
  fin_entry_id TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  CHECK (used_sessions <= total_sessions)
);
CREATE INDEX pet_packages_pet ON pet_packages(company_id, pet_id, status);

CREATE TABLE pet_visits (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  pet_id TEXT NOT NULL REFERENCES pet_pets(id),
  customer_id TEXT NOT NULL REFERENCES customers(id),
  service_id TEXT REFERENCES pet_services(id),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  scheduled_at TEXT NOT NULL CHECK (scheduled_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]'),
  professional_user_id TEXT REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','checked_in','in_progress','ready','delivered','canceled','no_show')),
  price_cents INTEGER NOT NULL DEFAULT 0 CHECK (price_cents >= 0),
  package_id TEXT REFERENCES pet_packages(id),
  pickup INTEGER NOT NULL DEFAULT 0 CHECK (pickup IN (0,1)),                -- leva e traz
  notes TEXT CHECK (notes IS NULL OR length(notes) <= 2000),
  fin_entry_id TEXT,
  delivered_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (company_id, number)
);
CREATE INDEX pet_visits_day ON pet_visits(company_id, scheduled_at);
CREATE INDEX pet_visits_pet ON pet_visits(company_id, pet_id, scheduled_at);

-- Carteira de saúde: vacinas, vermífugos, antipulgas e exames, com próxima dose
CREATE TABLE pet_health (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  pet_id TEXT NOT NULL REFERENCES pet_pets(id),
  kind TEXT NOT NULL CHECK (kind IN ('vaccine','dewormer','antiflea','exam','other')),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  applied_date TEXT NOT NULL CHECK (applied_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  next_date TEXT CHECK (next_date IS NULL OR next_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  vet TEXT CHECK (vet IS NULL OR length(vet) <= 120),
  notes TEXT CHECK (notes IS NULL OR length(notes) <= 1000),
  reminded_at TEXT,
  archived_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX pet_health_next ON pet_health(company_id, archived_at, next_date);
CREATE INDEX pet_health_pet ON pet_health(company_id, pet_id);

-- Permissões, planos e funções padrão do módulo novo são aplicados por syncCatalog (server/seed.js).
