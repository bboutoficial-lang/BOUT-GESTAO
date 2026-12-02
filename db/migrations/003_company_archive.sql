-- Arquivar empresa (Painel BOUT): a empresa some das listas, dos números e do acesso dos membros.
-- Nada é apagado; pode ser restaurada.
ALTER TABLE companies ADD COLUMN archived_at TEXT;
CREATE INDEX idx_companies_archived ON companies(archived_at);
