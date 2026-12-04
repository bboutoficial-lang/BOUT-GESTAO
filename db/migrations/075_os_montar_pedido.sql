-- Montar o pedido das OS: quem cuida da autopeças (papel Estoquista) vê as OS, inclui peças e serviços a partir da
-- anotação do mecânico e marca o pedido como montado. Não abre OS, não executa, não entrega e não cobra.
INSERT OR IGNORE INTO permissions (key, module_key, name) SELECT 'operations.parts', 'operations', 'Montar o pedido das OS (peças e serviços pela anotação do mecânico)' WHERE EXISTS (SELECT 1 FROM modules WHERE key='operations');
INSERT OR IGNORE INTO role_permissions (role_id, permission_key)
  SELECT r.id, p.key FROM roles r JOIN permissions p ON p.key IN ('operations.view','operations.parts') WHERE r.key = 'stock' AND r.is_system = 1;
INSERT OR IGNORE INTO role_permissions (role_id, permission_key)
  SELECT r.id, p.key FROM roles r JOIN permissions p ON p.key IN ('operations.parts') WHERE r.key IN ('owner','admin','manager','finance') AND r.is_system = 1;
