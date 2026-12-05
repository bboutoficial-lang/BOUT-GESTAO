-- Oficina · fila e pátio: boxes, promessa de entrega com histórico (quem mudou e por quê), impedimento da OS e tempo
-- por tarefa (iniciar, pausar com motivo, retomar, concluir). Tempo em pausa não soma horas produtivas.
-- Tudo é opcional: OS antigas continuam como estão (itens já executados ficam "concluídos").
CREATE TABLE ops_boxes (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  kind TEXT NOT NULL DEFAULT 'box' CHECK (kind IN ('box','elevador','vaga','externo')),
  position INTEGER NOT NULL DEFAULT 0,
  archived_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (company_id, name)
);
CREATE INDEX ops_boxes_company ON ops_boxes(company_id, archived_at, position);

ALTER TABLE ops_orders ADD COLUMN box_id TEXT REFERENCES ops_boxes(id);
ALTER TABLE ops_orders ADD COLUMN promised_at TEXT CHECK (promised_at IS NULL OR promised_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]');
ALTER TABLE ops_orders ADD COLUMN block_reason TEXT CHECK (block_reason IS NULL OR block_reason IN ('parts','approval','customer','third_party','tool','other'));
ALTER TABLE ops_orders ADD COLUMN block_note TEXT CHECK (block_note IS NULL OR length(block_note) <= 300);
ALTER TABLE ops_orders ADD COLUMN blocked_at TEXT;
CREATE INDEX ops_orders_box ON ops_orders(company_id, box_id);

-- Promessa de entrega: cada mudança guarda o valor anterior, o novo, o motivo e quem mudou
CREATE TABLE ops_promises (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  order_id TEXT NOT NULL REFERENCES ops_orders(id) ON DELETE CASCADE,
  old_value TEXT,
  new_value TEXT,
  reason TEXT CHECK (reason IS NULL OR length(reason) <= 300),
  user_id TEXT REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX ops_promises_order ON ops_promises(order_id, created_at);

-- Tarefa (item autorizado): situação do trabalho e tempo ativo acumulado
ALTER TABLE ops_items ADD COLUMN work_state TEXT NOT NULL DEFAULT 'todo' CHECK (work_state IN ('todo','doing','paused','done'));
ALTER TABLE ops_items ADD COLUMN work_started_at TEXT;
ALTER TABLE ops_items ADD COLUMN run_since TEXT;
ALTER TABLE ops_items ADD COLUMN active_ms INTEGER NOT NULL DEFAULT 0 CHECK (active_ms >= 0);
ALTER TABLE ops_items ADD COLUMN pause_reason TEXT CHECK (pause_reason IS NULL OR pause_reason IN ('parts','approval','break','other_job','tool','end_of_day','other'));
UPDATE ops_items SET work_state='done' WHERE executed_at IS NOT NULL;

-- Registro de cada início, pausa (com motivo), retomada e conclusão: nunca é alterado
CREATE TABLE ops_item_logs (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  order_id TEXT NOT NULL REFERENCES ops_orders(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL REFERENCES ops_items(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('start','pause','resume','finish','undo')),
  reason TEXT CHECK (reason IS NULL OR length(reason) <= 30),
  note TEXT CHECK (note IS NULL OR length(note) <= 300),
  active_ms INTEGER,
  user_id TEXT REFERENCES users(id),
  at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX ops_item_logs_item ON ops_item_logs(item_id, at);
CREATE INDEX ops_item_logs_company ON ops_item_logs(company_id, user_id, at);
