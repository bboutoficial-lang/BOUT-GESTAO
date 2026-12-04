-- Relatórios em todos os planos e sempre ativos: cada área (Financeiro, Agenda, PDV, OS, Tarefas...) tem o próprio
-- botão Relatórios, com relatório do dia. Não existe mais a aba Relatórios no menu. Nenhum dado muda;
-- os relatórios personalizados salvos (rpt_saved) ficam guardados.
INSERT OR IGNORE INTO plan_modules (plan_id, module_key) SELECT p.id, m.key FROM plans p JOIN modules m WHERE m.key='reports';
UPDATE modules SET always_on=1, is_core=1 WHERE key='reports';

DELETE FROM plan_benefits WHERE plan_id='essential' AND benefit='Relatórios';
INSERT INTO plan_benefits (plan_id, benefit, sort)
  SELECT 'start', 'Relatórios em cada área, com relatório do dia', 7
  WHERE EXISTS (SELECT 1 FROM plans WHERE id='start')
    AND NOT EXISTS (SELECT 1 FROM plan_benefits WHERE plan_id='start' AND benefit='Relatórios em cada área, com relatório do dia');
