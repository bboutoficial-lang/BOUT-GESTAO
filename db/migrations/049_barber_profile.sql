-- Perfil Barbeiro: cadeira de cada barbeiro, quem chamou o cliente, ordem da fila organizada pelo atendente
-- e regras do clube que o gestor muda valendo a partir do próximo ciclo (mês). Só colunas novas; nada é apagado.
ALTER TABLE brb_barbers ADD COLUMN chair TEXT CHECK (chair IS NULL OR length(chair) BETWEEN 1 AND 40);
ALTER TABLE brb_tickets ADD COLUMN started_by TEXT REFERENCES users(id);
ALTER TABLE brb_tickets ADD COLUMN queue_pos REAL;   -- nulo = ordem de chegada
ALTER TABLE brb_plans ADD COLUMN pending_json TEXT;  -- regras novas (mensalidade, usos, serviços) ainda não vigentes
ALTER TABLE brb_plans ADD COLUMN pending_from TEXT CHECK (pending_from IS NULL OR pending_from GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]');
ALTER TABLE brb_plans ADD COLUMN pending_by TEXT REFERENCES users(id);
CREATE INDEX brb_tickets_queue ON brb_tickets(company_id, day, status);
