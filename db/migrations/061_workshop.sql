-- Perfil Mecânico automotivo (sobre o BOUT Operations): veículo (placa, modelo, km), vistoria por linhas confirmadas
-- com fotos (a foto registrada e ainda não enviada fica pendente e é sinalizada ao reabrir), autorização por item do
-- orçamento (só o aprovado é executado, baixa estoque e é cobrado), execução por item com horas e técnico.
CREATE TABLE ops_vehicles (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  customer_id TEXT NOT NULL REFERENCES customers(id),
  plate TEXT NOT NULL CHECK (length(plate) BETWEEN 5 AND 10),
  model TEXT CHECK (model IS NULL OR length(model) <= 120),
  year INTEGER CHECK (year IS NULL OR year BETWEEN 1900 AND 2100),
  color TEXT CHECK (color IS NULL OR length(color) <= 40),
  last_km INTEGER CHECK (last_km IS NULL OR last_km >= 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT,
  UNIQUE (company_id, plate)
);
CREATE INDEX ops_vehicles_customer ON ops_vehicles(company_id, customer_id);

ALTER TABLE ops_orders ADD COLUMN vehicle_id TEXT REFERENCES ops_vehicles(id);
ALTER TABLE ops_orders ADD COLUMN km INTEGER CHECK (km IS NULL OR km >= 0);

ALTER TABLE ops_items ADD COLUMN approval TEXT NOT NULL DEFAULT 'pending' CHECK (approval IN ('pending','approved','declined'));
ALTER TABLE ops_items ADD COLUMN decided_at TEXT;
ALTER TABLE ops_items ADD COLUMN executed_at TEXT;
ALTER TABLE ops_items ADD COLUMN executed_by TEXT REFERENCES users(id);
ALTER TABLE ops_items ADD COLUMN technician_id TEXT REFERENCES users(id);
ALTER TABLE ops_items ADD COLUMN hours_m INTEGER CHECK (hours_m IS NULL OR hours_m >= 0);
-- orçamentos já aprovados por inteiro antes desta versão: todos os itens ficam autorizados
UPDATE ops_items SET approval='approved', decided_at=(SELECT approved_at FROM ops_orders o WHERE o.id=ops_items.order_id)
  WHERE order_id IN (SELECT id FROM ops_orders WHERE approved_at IS NOT NULL);

CREATE TABLE ops_inspection_lines (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  order_id TEXT NOT NULL REFERENCES ops_orders(id),
  vehicle_id TEXT REFERENCES ops_vehicles(id),
  client_ref TEXT NOT NULL CHECK (length(client_ref) BETWEEN 8 AND 60),
  area TEXT NOT NULL CHECK (length(area) BETWEEN 1 AND 80),
  finding TEXT NOT NULL CHECK (length(finding) BETWEEN 1 AND 1000),
  severity TEXT NOT NULL DEFAULT 'attention' CHECK (severity IN ('ok','attention','urgent')),
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  archived_at TEXT,
  UNIQUE (order_id, client_ref)
);
CREATE INDEX ops_inspection_order ON ops_inspection_lines(company_id, order_id);

CREATE TABLE ops_inspection_photos (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  order_id TEXT NOT NULL REFERENCES ops_orders(id),
  line_id TEXT NOT NULL REFERENCES ops_inspection_lines(id),
  client_ref TEXT NOT NULL CHECK (length(client_ref) BETWEEN 8 AND 60),
  name TEXT CHECK (name IS NULL OR length(name) <= 160),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','uploaded')),
  attachment_id TEXT REFERENCES ops_attachments(id),
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  uploaded_at TEXT,
  UNIQUE (order_id, client_ref)
);

-- Caixa: a função Financeiro passa a ver as OS e a fechar (entregar e cobrar) o valor autorizado
INSERT OR IGNORE INTO role_permissions (role_id, permission_key)
  SELECT r.id, p.key FROM roles r JOIN permissions p ON p.key IN ('operations.view','operations.close') WHERE r.key = 'finance' AND r.is_system = 1;
