-- Funcionário IA 24 horas: volta sozinho a atender quando a equipe assumiu (ou pediu ajuda) e não respondeu o cliente
-- dentro do tempo escolhido; e o motivo/horário da pausa para decidir. Pausa manual ("Pausar IA") nunca volta sozinha.
ALTER TABLE agent_settings ADD COLUMN resume_after_min INTEGER CHECK (resume_after_min IS NULL OR resume_after_min BETWEEN 5 AND 1440);
ALTER TABLE ibx_conversations ADD COLUMN ai_paused_by TEXT CHECK (ai_paused_by IS NULL OR ai_paused_by IN ('human','ai','limit','manual'));
ALTER TABLE ibx_conversations ADD COLUMN ai_paused_at TEXT;
-- pausas que já existem: as da equipe contam como "human", as do botão como "manual" e as da IA como "ai"
UPDATE ibx_conversations SET ai_paused_by = CASE WHEN ai_note LIKE 'Pausado por %' THEN 'manual' WHEN ai_note LIKE '% assumiu a conversa' OR ai_note LIKE 'Respondida pelo app%' THEN 'human' WHEN ai_note LIKE '%créditos%' OR ai_note LIKE 'muitas mensagens%' THEN 'limit' ELSE 'ai' END,
  ai_paused_at = COALESCE(updated_at, last_message_at) WHERE ai_paused = 1;
