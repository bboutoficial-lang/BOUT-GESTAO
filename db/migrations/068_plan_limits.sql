-- Planos 0.72.0: todas as profissões em todos os planos; os módulos mais fortes ficam nos planos de cima.
-- Limites de equipe, agenda, unidades e clientes ficam no catálogo (server/limits.js).
-- Em banco novo os planos ainda não existem aqui: o seed monta tudo a partir do catálogo.

-- Módulos das profissões entram em todos os planos
INSERT OR IGNORE INTO plan_modules (plan_id, module_key)
  SELECT p.id, m.key FROM plans p JOIN modules m
  WHERE m.key IN ('finance','schedule','documents','health','barber','aesthetics','fitness','pet','restaurant','commerce','stock','pdv','operations','people','marketing');

-- Relatórios a partir do Essential; BOUT IA, Automações, Site e Lives a partir do Growth; Jurídico, Contábil e Marca própria só no Enterprise.
-- O que a empresa já ligou fica guardado (company_modules não muda): volta sozinho se ela subir de plano.
DELETE FROM plan_modules WHERE plan_id='start' AND module_key IN ('reports','intelligence','automations','website','live','legal','accounting','white_label');
DELETE FROM plan_modules WHERE plan_id='essential' AND module_key IN ('intelligence','automations','website','live','legal','accounting','white_label');
DELETE FROM plan_modules WHERE plan_id='growth' AND module_key IN ('legal','accounting','white_label');
INSERT OR IGNORE INTO plan_modules (plan_id, module_key) SELECT p.id, m.key FROM plans p JOIN modules m WHERE p.id IN ('essential','growth') AND m.key='reports';
INSERT OR IGNORE INTO plan_modules (plan_id, module_key) SELECT p.id, m.key FROM plans p JOIN modules m WHERE p.id='growth' AND m.key IN ('intelligence','automations','website','live');

-- Benefícios de cada plano no novo formato
DELETE FROM plan_benefits WHERE plan_id IN ('start','essential','growth','enterprise');
INSERT INTO plan_benefits (plan_id, benefit, sort) SELECT 'start', b.benefit, b.sort FROM (
  SELECT 'Todas as profissões, com os módulos de cada uma' benefit, 0 sort UNION ALL SELECT 'Até 2 pessoas na equipe e 1 profissional na agenda', 1
  UNION ALL SELECT '1 unidade e até 300 clientes', 2 UNION ALL SELECT 'Atendimento no WhatsApp e no Instagram', 3
  UNION ALL SELECT 'IA no atendimento: 30 créditos por mês', 4 UNION ALL SELECT 'Consultoria mensal online ou presencial', 5 UNION ALL SELECT 'Duas videoaulas por mês', 6
) b WHERE EXISTS (SELECT 1 FROM plans WHERE id='start');
INSERT INTO plan_benefits (plan_id, benefit, sort) SELECT 'essential', b.benefit, b.sort FROM (
  SELECT 'Benefícios do Start' benefit, 0 sort UNION ALL SELECT 'Até 5 pessoas na equipe e 3 profissionais na agenda', 1
  UNION ALL SELECT '1 unidade e até 2.000 clientes', 2 UNION ALL SELECT 'Relatórios', 3 UNION ALL SELECT 'IA no atendimento: 100 créditos por mês', 4
  UNION ALL SELECT 'Duas consultorias mensais', 5 UNION ALL SELECT 'Seis videoaulas por mês', 6
) b WHERE EXISTS (SELECT 1 FROM plans WHERE id='essential');
INSERT INTO plan_benefits (plan_id, benefit, sort) SELECT 'growth', b.benefit, b.sort FROM (
  SELECT 'Benefícios do Essential' benefit, 0 sort UNION ALL SELECT 'Até 15 pessoas na equipe e 10 profissionais na agenda', 1
  UNION ALL SELECT 'Até 3 unidades e clientes sem limite', 2 UNION ALL SELECT 'BOUT IA e Automações', 3 UNION ALL SELECT 'Site e Lives exclusivas', 4
  UNION ALL SELECT 'IA: 300 créditos por mês', 5 UNION ALL SELECT 'Consultoria estratégica semanal', 6 UNION ALL SELECT 'Academy completa', 7 UNION ALL SELECT 'Atendimento prioritário', 8
) b WHERE EXISTS (SELECT 1 FROM plans WHERE id='growth');
INSERT INTO plan_benefits (plan_id, benefit, sort) SELECT 'enterprise', b.benefit, b.sort FROM (
  SELECT 'Valor e condições personalizados' benefit, 0 sort UNION ALL SELECT 'Equipe, agenda, unidades e clientes sem limite', 1
  UNION ALL SELECT 'Todos os módulos, com Jurídico, Contábil e Marca própria (White Label)', 2 UNION ALL SELECT 'BOUT IA com créditos sob medida', 3
) b WHERE EXISTS (SELECT 1 FROM plans WHERE id='enterprise');
