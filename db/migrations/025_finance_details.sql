-- BOUT Finance · detalhes no padrão de contas a pagar, contas a receber e caixas e bancos:
-- emissão, forma de pagamento, juros mensal e multa (informativos, sobre o valor original), vendedor,
-- nº no banco, conferência com o extrato (conciliação manual) e anexos dos lançamentos.
ALTER TABLE fin_entries ADD COLUMN issue_date TEXT CHECK (issue_date IS NULL OR issue_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]');
ALTER TABLE fin_entries ADD COLUMN payment_method TEXT CHECK (payment_method IS NULL OR payment_method IN ('pix','boleto','cash','credit_card','debit_card','transfer','check','other'));
ALTER TABLE fin_entries ADD COLUMN interest_bp INTEGER CHECK (interest_bp IS NULL OR interest_bp BETWEEN 0 AND 10000);   -- juros ao mês (centésimos de %)
ALTER TABLE fin_entries ADD COLUMN fine_bp INTEGER CHECK (fine_bp IS NULL OR fine_bp BETWEEN 0 AND 10000);           -- multa (centésimos de %)
ALTER TABLE fin_entries ADD COLUMN seller_user_id TEXT REFERENCES users(id);
ALTER TABLE fin_entries ADD COLUMN bank_ref TEXT CHECK (bank_ref IS NULL OR length(bank_ref) <= 60);
ALTER TABLE fin_entries ADD COLUMN reconciled_at TEXT;
ALTER TABLE fin_entries ADD COLUMN reconciled_by TEXT REFERENCES users(id);

CREATE TABLE fin_attachments (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  entry_id TEXT NOT NULL REFERENCES fin_entries(id),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
  mime TEXT NOT NULL CHECK (length(mime) <= 100),
  size INTEGER NOT NULL CHECK (size > 0 AND size <= 3145728),
  data TEXT NOT NULL,
  archived_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX fin_attachments_entry ON fin_attachments(company_id, entry_id);
