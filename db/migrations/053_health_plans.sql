-- Perfil Fisioterapeuta: plano de sessões com objetivo funcional (criptografado, só para quem tem acesso clínico) e
-- próxima reavaliação; registros com tipo (avaliação, evolução, reavaliação), origem (manual ou importado), ordem e
-- referência do sistema de origem (importar de novo não duplica). Só colunas novas; nada é apagado.
ALTER TABLE hlt_packages ADD COLUMN goal_enc TEXT;
ALTER TABLE hlt_packages ADD COLUMN reeval_due TEXT CHECK (reeval_due IS NULL OR reeval_due GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]');
ALTER TABLE hlt_packages ADD COLUMN reeval_every_days INTEGER CHECK (reeval_every_days IS NULL OR reeval_every_days BETWEEN 7 AND 365);
ALTER TABLE hlt_records ADD COLUMN kind TEXT NOT NULL DEFAULT 'evolution' CHECK (kind IN ('evaluation','evolution','reevaluation'));
ALTER TABLE hlt_records ADD COLUMN origin TEXT NOT NULL DEFAULT 'manual' CHECK (origin IN ('manual','import'));
ALTER TABLE hlt_records ADD COLUMN external_ref TEXT CHECK (external_ref IS NULL OR length(external_ref) <= 120);
ALTER TABLE hlt_records ADD COLUMN seq INTEGER;
ALTER TABLE hlt_records ADD COLUMN package_id TEXT REFERENCES hlt_packages(id);
CREATE UNIQUE INDEX hlt_records_extref ON hlt_records(patient_id, external_ref) WHERE external_ref IS NOT NULL;
CREATE INDEX hlt_packages_reeval ON hlt_packages(company_id, status, reeval_due);
