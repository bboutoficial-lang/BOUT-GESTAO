-- Plano anual (10% de desconto) e aviso de cartão recusado.
ALTER TABLE subscriptions ADD COLUMN cycle TEXT NOT NULL DEFAULT 'monthly' CHECK (cycle IN ('monthly','yearly'));
ALTER TABLE charges ADD COLUMN card_refused_at TEXT;
