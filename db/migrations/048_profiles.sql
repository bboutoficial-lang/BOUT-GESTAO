-- Base modular: perfis profissionais com versão, perfil de cada empresa (com histórico) e repetição segura de requisições.
-- Só tabelas novas; nada é apagado. Empresas existentes recebem o perfil do segmento que já escolheram (versão 1).

-- Registro dos perfis (sincronizado do catálogo em server/catalog.js a cada início do servidor)
CREATE TABLE profiles (
  key TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  version INTEGER NOT NULL CHECK (version >= 1),
  status TEXT NOT NULL CHECK (status IN ('planned','available')),
  definition_json TEXT NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

-- Cada versão publicada de cada perfil fica guardada (a empresa sabe com qual versão foi configurada)
CREATE TABLE profile_versions (
  profile_key TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version >= 1),
  definition_json TEXT NOT NULL,
  published_at TEXT NOT NULL,
  PRIMARY KEY (profile_key, version)
);

-- Configuração própria de cada empresa: perfil, versão, solo/equipe e os nomes do menu que o perfil colocou
CREATE TABLE company_profiles (
  company_id TEXT PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
  profile_key TEXT NOT NULL,
  profile_version INTEGER NOT NULL CHECK (profile_version >= 1),
  team_mode TEXT NOT NULL DEFAULT 'team' CHECK (team_mode IN ('solo','team')),
  labels_json TEXT NOT NULL DEFAULT '{}',
  applied_at TEXT NOT NULL,
  applied_by TEXT REFERENCES users(id),
  updated_at TEXT NOT NULL
);

CREATE TABLE company_profile_history (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  profile_key TEXT NOT NULL,
  profile_version INTEGER NOT NULL,
  team_mode TEXT NOT NULL CHECK (team_mode IN ('solo','team')),
  source TEXT NOT NULL CHECK (source IN ('migration','onboarding','change')),
  changes_json TEXT NOT NULL DEFAULT '{}',
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX company_profile_history_company ON company_profile_history(company_id, created_at);

-- Repetição segura: a mesma requisição (mesma chave) enviada de novo devolve o resultado da primeira, sem gravar duas vezes
CREATE TABLE idempotency_keys (
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key TEXT NOT NULL CHECK (length(key) BETWEEN 8 AND 100),
  method TEXT NOT NULL,
  path TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','done')),
  response_json TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (company_id, user_id, key)
);
CREATE INDEX idempotency_keys_created ON idempotency_keys(created_at);

-- Empresas que já existem: mantêm o segmento escolhido, agora como perfil versão 1
INSERT INTO company_profiles (company_id, profile_key, profile_version, team_mode, labels_json, applied_at, applied_by, updated_at)
  SELECT id, segment, 1, CASE WHEN employees_range = '1' THEN 'solo' ELSE 'team' END, '{}', COALESCE(onboarding_completed_at, created_at), NULL, updated_at
  FROM companies WHERE segment IS NOT NULL;
INSERT INTO company_profile_history (id, company_id, profile_key, profile_version, team_mode, source, changes_json, created_by, created_at)
  SELECT lower(hex(randomblob(16))), company_id, profile_key, 1, team_mode, 'migration', '{}', NULL, applied_at FROM company_profiles;
