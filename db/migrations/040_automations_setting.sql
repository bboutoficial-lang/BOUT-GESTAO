-- Automações viram configuração do app (sempre ativas): entram em todos os planos já existentes.
-- Em banco novo os planos ainda não existem aqui; o catálogo já inclui as automações desde o Start.
INSERT OR IGNORE INTO plan_modules (plan_id, module_key) SELECT id, 'automations' FROM plans WHERE EXISTS (SELECT 1 FROM modules WHERE key='automations');
