-- Sala de arquivo virtual: cada arquivo guarda a data do documento (para relatórios por período) e os dados lidos
-- dele (título, quem emitiu, número, valor, resumo). A leitura automática de foto/PDF usa a BOUT IA e gasta créditos.
ALTER TABLE doc_files ADD COLUMN doc_date TEXT CHECK (doc_date IS NULL OR doc_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]');
ALTER TABLE doc_files ADD COLUMN title TEXT CHECK (title IS NULL OR length(title) <= 160);
ALTER TABLE doc_files ADD COLUMN party TEXT CHECK (party IS NULL OR length(party) <= 160);          -- quem emitiu / a outra parte
ALTER TABLE doc_files ADD COLUMN ref_number TEXT CHECK (ref_number IS NULL OR length(ref_number) <= 60);
ALTER TABLE doc_files ADD COLUMN amount_cents INTEGER CHECK (amount_cents IS NULL OR amount_cents >= 0);
ALTER TABLE doc_files ADD COLUMN summary TEXT CHECK (summary IS NULL OR length(summary) <= 1000);
ALTER TABLE doc_files ADD COLUMN scanned INTEGER NOT NULL DEFAULT 0 CHECK (scanned IN (0,1));        -- 1 = dados lidos pela IA
CREATE INDEX doc_files_date ON doc_files(company_id, doc_date);

-- Uso da BOUT IA fora do chat (leitura de documento, ideias e roteiros do Marketing): conta crédito do mês como uma pergunta
CREATE TABLE ai_usage (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id),
  feature TEXT NOT NULL CHECK (feature IN ('doc_scan','mkt_ideas')),
  tokens_in INTEGER, tokens_out INTEGER,
  created_at TEXT NOT NULL
);
CREATE INDEX ai_usage_company ON ai_usage(company_id, created_at);
