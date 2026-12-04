-- BOUT Personal (perfil Personal trainer): alunos, fichas A/B com versão, datas previstas e execução registrada pelo
-- aluno (pelo link dele) ou pelo personal. Prescrição e execução ficam lado a lado e nunca se sobrescrevem: cada série
-- executada guarda a carga prescrita e a carga feita. Publicar uma nova versão não altera o que já foi executado.

CREATE TABLE fit_students (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  customer_id TEXT NOT NULL REFERENCES customers(id),
  trainer_user_id TEXT REFERENCES users(id),
  goal TEXT CHECK (goal IS NULL OR length(goal) <= 300),
  notes TEXT CHECK (notes IS NULL OR length(notes) <= 2000),
  token_hash TEXT UNIQUE,                         -- link do aluno (só o hash fica guardado)
  token_created_at TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused')),
  archived_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (company_id, customer_id)
);
CREATE INDEX fit_students_company ON fit_students(company_id, archived_at);

-- Ficha: cada publicação é uma versão imutável; editar cria um rascunho novo a partir da versão publicada
CREATE TABLE fit_plans (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  student_id TEXT NOT NULL REFERENCES fit_students(id),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  version INTEGER NOT NULL CHECK (version >= 1),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','replaced','archived')),
  based_on TEXT REFERENCES fit_plans(id),
  notes TEXT CHECK (notes IS NULL OR length(notes) <= 2000),
  published_at TEXT,
  published_by TEXT REFERENCES users(id),
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX fit_plans_student ON fit_plans(company_id, student_id, status);

CREATE TABLE fit_workouts (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  plan_id TEXT NOT NULL REFERENCES fit_plans(id) ON DELETE CASCADE,
  label TEXT NOT NULL CHECK (length(label) BETWEEN 1 AND 10),      -- A, B, C…
  name TEXT CHECK (name IS NULL OR length(name) <= 80),
  sort INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX fit_workouts_plan ON fit_workouts(plan_id, sort);

CREATE TABLE fit_exercises (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  workout_id TEXT NOT NULL REFERENCES fit_workouts(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  sets INTEGER NOT NULL CHECK (sets BETWEEN 1 AND 20),
  reps TEXT NOT NULL CHECK (length(reps) BETWEEN 1 AND 20),        -- "12", "10-12", "30s"
  load_x100 INTEGER CHECK (load_x100 IS NULL OR load_x100 >= 0),   -- carga × 100 (20 kg = 2000)
  load_unit TEXT NOT NULL DEFAULT 'kg' CHECK (load_unit IN ('kg','lb','placa','corporal')),
  rest_s INTEGER CHECK (rest_s IS NULL OR rest_s BETWEEN 0 AND 900),
  notes TEXT CHECK (notes IS NULL OR length(notes) <= 300),
  sort INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX fit_exercises_workout ON fit_exercises(workout_id, sort);

-- Treinos previstos (data e treino da ficha); a base do indicador concluídos ÷ previstos
CREATE TABLE fit_schedule (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  student_id TEXT NOT NULL REFERENCES fit_students(id),
  plan_id TEXT NOT NULL REFERENCES fit_plans(id),
  workout_id TEXT NOT NULL REFERENCES fit_workouts(id),
  date TEXT NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','done','canceled')),
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  UNIQUE (student_id, date, workout_id)
);
CREATE INDEX fit_schedule_company ON fit_schedule(company_id, date, status);

-- Execução de um treino num dia. O id pode vir do celular do aluno (reenvio não duplica)
CREATE TABLE fit_executions (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  student_id TEXT NOT NULL REFERENCES fit_students(id),
  plan_id TEXT NOT NULL REFERENCES fit_plans(id),
  plan_version INTEGER NOT NULL,
  workout_id TEXT NOT NULL REFERENCES fit_workouts(id),
  schedule_id TEXT REFERENCES fit_schedule(id),
  date TEXT NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  status TEXT NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress','done')),
  source TEXT NOT NULL CHECK (source IN ('student','trainer')),
  notes TEXT CHECK (notes IS NULL OR length(notes) <= 1000),
  started_at TEXT NOT NULL,
  finished_at TEXT,
  updated_at TEXT NOT NULL,
  UNIQUE (student_id, date, workout_id)
);
CREATE INDEX fit_executions_company ON fit_executions(company_id, date, status);

-- Cada série executada: prescrito e feito lado a lado (a carga feita nunca apaga a prescrita)
CREATE TABLE fit_execution_sets (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  execution_id TEXT NOT NULL REFERENCES fit_executions(id) ON DELETE CASCADE,
  exercise_id TEXT NOT NULL REFERENCES fit_exercises(id),
  set_no INTEGER NOT NULL CHECK (set_no BETWEEN 1 AND 20),
  prescribed_reps TEXT,
  prescribed_load_x100 INTEGER,
  load_unit TEXT NOT NULL,
  reps_done INTEGER CHECK (reps_done IS NULL OR reps_done BETWEEN 0 AND 500),
  load_done_x100 INTEGER CHECK (load_done_x100 IS NULL OR load_done_x100 >= 0),
  done INTEGER NOT NULL DEFAULT 1 CHECK (done IN (0,1)),
  note TEXT CHECK (note IS NULL OR length(note) <= 300),
  saved_at TEXT NOT NULL,
  UNIQUE (execution_id, exercise_id, set_no)
);
CREATE INDEX fit_execution_sets_exec ON fit_execution_sets(execution_id);
