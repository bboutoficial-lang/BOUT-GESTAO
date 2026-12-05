-- Cadastros · Vendedores: cada pessoa da equipe que vende pode ter comissão própria (senão vale a do PDV), meta de
-- vendas do mês e pode ficar fora da lista de vendedores do caixa sem perder o acesso ao sistema.
CREATE TABLE pdv_sellers (
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  commission_bp INTEGER CHECK (commission_bp IS NULL OR commission_bp BETWEEN 0 AND 10000),   -- NULL = comissão padrão do PDV
  goal_cents INTEGER CHECK (goal_cents IS NULL OR goal_cents >= 0),                             -- meta de vendas do mês
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),                                     -- 0 = não aparece como vendedor no caixa
  updated_at TEXT NOT NULL,
  PRIMARY KEY (company_id, user_id)
);
