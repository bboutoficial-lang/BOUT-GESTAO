-- OS aberta direto na entrada do veículo, já em execução e sem aprovação do cliente (o pedido é montado depois),
-- e a anotação do mecânico que espera alguém montar o pedido (peças e serviços) a partir do relato.
ALTER TABLE ops_orders ADD COLUMN no_approval INTEGER NOT NULL DEFAULT 0 CHECK (no_approval IN (0,1));
ALTER TABLE ops_orders ADD COLUMN note_pending_at TEXT;
CREATE INDEX idx_ops_orders_note ON ops_orders(company_id, note_pending_at);
