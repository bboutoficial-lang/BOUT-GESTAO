-- BOUT Projects: projetos com Kanban, subtarefas, dependências, checklists, comentários, arquivos, recorrência,
-- calendário e histórico. As tarefas de projeto usam a tabela `tasks` (aparecem também em Tarefas e no Meu Dia).

CREATE TABLE prj_projects (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
  description TEXT CHECK (description IS NULL OR length(description) <= 4000),
  customer_id TEXT REFERENCES customers(id),
  owner_user_id TEXT REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('planning','active','paused','done','canceled')),
  color TEXT CHECK (color IS NULL OR color GLOB '#[0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]'),
  start_date TEXT CHECK (start_date IS NULL OR start_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  due_date TEXT CHECK (due_date IS NULL OR due_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  archived_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX prj_projects_company ON prj_projects(company_id, archived_at, status);

-- Tarefas de projeto: colunas novas na tabela existente
ALTER TABLE tasks ADD COLUMN project_id TEXT REFERENCES prj_projects(id);
ALTER TABLE tasks ADD COLUMN parent_task_id TEXT REFERENCES tasks(id);
ALTER TABLE tasks ADD COLUMN position INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tasks ADD COLUMN start_date TEXT;
ALTER TABLE tasks ADD COLUMN recurrence TEXT CHECK (recurrence IS NULL OR recurrence IN ('daily','weekly','monthly'));
ALTER TABLE tasks ADD COLUMN recurrence_until TEXT;
ALTER TABLE tasks ADD COLUMN recurred_from TEXT;
CREATE INDEX tasks_project ON tasks(company_id, project_id, status);
CREATE INDEX tasks_parent ON tasks(parent_task_id);
CREATE UNIQUE INDEX tasks_recurred ON tasks(recurred_from) WHERE recurred_from IS NOT NULL;

-- A tarefa só pode ser concluída depois das que ela depende
CREATE TABLE prj_dependencies (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  depends_on_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  archived_at TEXT,
  created_at TEXT NOT NULL,
  CHECK (task_id <> depends_on_id)
);
CREATE INDEX prj_dependencies_task ON prj_dependencies(task_id);
CREATE INDEX prj_dependencies_company ON prj_dependencies(company_id);
CREATE UNIQUE INDEX prj_dependencies_pair ON prj_dependencies(task_id, depends_on_id) WHERE archived_at IS NULL;

CREATE TABLE prj_checklist (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  text TEXT NOT NULL CHECK (length(text) BETWEEN 1 AND 200),
  done_at TEXT,
  done_by TEXT REFERENCES users(id),
  position INTEGER NOT NULL DEFAULT 0,
  archived_at TEXT
);
CREATE INDEX prj_checklist_task ON prj_checklist(task_id);
CREATE INDEX prj_checklist_company ON prj_checklist(company_id);

CREATE TABLE prj_comments (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users(id),
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 4000),
  archived_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX prj_comments_task ON prj_comments(task_id, created_at);
CREATE INDEX prj_comments_company ON prj_comments(company_id);

CREATE TABLE prj_attachments (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
  mime TEXT NOT NULL CHECK (length(mime) <= 100),
  size INTEGER NOT NULL CHECK (size > 0 AND size <= 3145728),
  data TEXT NOT NULL,
  archived_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX prj_attachments_task ON prj_attachments(task_id);
CREATE INDEX prj_attachments_company ON prj_attachments(company_id);

-- Histórico de projetos e tarefas: nunca é alterado
CREATE TABLE prj_events (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  project_id TEXT REFERENCES prj_projects(id) ON DELETE CASCADE,
  task_id TEXT REFERENCES tasks(id) ON DELETE CASCADE,
  text TEXT NOT NULL CHECK (length(text) <= 1000),
  user_id TEXT REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX prj_events_project ON prj_events(company_id, project_id, created_at);
CREATE INDEX prj_events_task ON prj_events(task_id, created_at);
CREATE TRIGGER prj_events_no_update BEFORE UPDATE ON prj_events BEGIN SELECT RAISE(ABORT, 'prj_events_immutable'); END;

INSERT OR IGNORE INTO permissions (key, module_key, name) SELECT 'projects.view', 'projects', 'Ver projetos' WHERE EXISTS (SELECT 1 FROM modules WHERE key='projects');
INSERT OR IGNORE INTO permissions (key, module_key, name) SELECT 'projects.manage', 'projects', 'Criar projetos e organizar tarefas de projeto' WHERE EXISTS (SELECT 1 FROM modules WHERE key='projects');
INSERT OR IGNORE INTO role_permissions (role_id, permission_key)
  SELECT r.id, p.key FROM roles r JOIN permissions p ON p.key IN ('projects.view','projects.manage') WHERE r.key IN ('manager','sales','professional','marketing') AND r.is_system = 1;
