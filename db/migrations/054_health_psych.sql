-- Perfil Psicólogo: valor por sessão e responsável financeiro no paciente (dados administrativos, sem conteúdo
-- clínico); anotação restrita no registro (só quem escreveu lê, nem a visão geral do prontuário).
ALTER TABLE hlt_patients ADD COLUMN session_price_cents INTEGER CHECK (session_price_cents IS NULL OR session_price_cents >= 0);
ALTER TABLE hlt_patients ADD COLUMN payer_name TEXT CHECK (payer_name IS NULL OR length(payer_name) <= 120);
ALTER TABLE hlt_patients ADD COLUMN payer_document TEXT CHECK (payer_document IS NULL OR length(payer_document) <= 20);
ALTER TABLE hlt_patients ADD COLUMN payer_phone TEXT CHECK (payer_phone IS NULL OR length(payer_phone) <= 30);
ALTER TABLE hlt_patients ADD COLUMN payer_email TEXT CHECK (payer_email IS NULL OR length(payer_email) <= 160);
ALTER TABLE hlt_records ADD COLUMN private INTEGER NOT NULL DEFAULT 0 CHECK (private IN (0,1));
