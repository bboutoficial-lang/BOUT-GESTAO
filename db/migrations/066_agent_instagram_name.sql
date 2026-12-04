-- Funcionário IA com outro nome no Instagram (ex.: Bianca no WhatsApp e Julia no Direct). Vazio: usa o mesmo nome.
ALTER TABLE agent_settings ADD COLUMN instagram_name TEXT CHECK (instagram_name IS NULL OR length(instagram_name) BETWEEN 2 AND 40);
