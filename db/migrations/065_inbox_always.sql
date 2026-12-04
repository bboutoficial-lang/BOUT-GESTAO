-- Atendimento (BOUT Inbox) passa a vir sempre ativo em todas as empresas: entra em todos os planos já existentes.
-- Em banco novo os planos ainda não existem aqui; o catálogo já inclui o Inbox desde o Start.
INSERT OR IGNORE INTO plan_modules (plan_id, module_key) SELECT id, 'inbox' FROM plans WHERE EXISTS (SELECT 1 FROM modules WHERE key='inbox');
