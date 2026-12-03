-- Funcionário IA: menu de atendimento (uma opção por linha) mostrado como botões/lista no WhatsApp
ALTER TABLE agent_settings ADD COLUMN menu TEXT CHECK (menu IS NULL OR length(menu) <= 1000);
