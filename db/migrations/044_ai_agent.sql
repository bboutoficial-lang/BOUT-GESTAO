-- Funcionário IA: a BOUT IA atende os clientes da empresa no WhatsApp oficial (Atendimento). Responde com as
-- informações que a empresa escreveu e com os dados reais (serviços, horários livres, agendamentos e cobranças do
-- próprio cliente), marca horários, passa para uma pessoa quando precisa, faz follow-up, lembra horários e
-- cobranças e manda o resumo do dia ao dono. Fora da janela de 24 h do WhatsApp usa só modelos aprovados pela Meta.
CREATE TABLE agent_settings (
  company_id TEXT PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0,1)),
  name TEXT NOT NULL DEFAULT 'Assistente' CHECK (length(name) BETWEEN 2 AND 40),
  tone TEXT NOT NULL DEFAULT 'friendly' CHECK (tone IN ('friendly','formal','casual')),
  knowledge TEXT CHECK (knowledge IS NULL OR length(knowledge) <= 8000),      -- o que a empresa ensina: endereço, políticas, dúvidas comuns
  payment_info TEXT CHECK (payment_info IS NULL OR length(payment_info) <= 300), -- como pagar (chave Pix, link)
  can_book INTEGER NOT NULL DEFAULT 1 CHECK (can_book IN (0,1)),
  can_charges INTEGER NOT NULL DEFAULT 0 CHECK (can_charges IN (0,1)),
  send_summary INTEGER NOT NULL DEFAULT 1 CHECK (send_summary IN (0,1)),
  reminders INTEGER NOT NULL DEFAULT 1 CHECK (reminders IN (0,1)),
  reminder_hours INTEGER NOT NULL DEFAULT 24 CHECK (reminder_hours BETWEEN 1 AND 72),
  followups INTEGER NOT NULL DEFAULT 1 CHECK (followups IN (0,1)),
  charge_reminders INTEGER NOT NULL DEFAULT 0 CHECK (charge_reminders IN (0,1)),
  daily_report INTEGER NOT NULL DEFAULT 1 CHECK (daily_report IN (0,1)),
  report_hour INTEGER NOT NULL DEFAULT 19 CHECK (report_hour BETWEEN 6 AND 23),
  owner_phone TEXT CHECK (owner_phone IS NULL OR (length(owner_phone) BETWEEN 10 AND 15 AND owner_phone NOT GLOB '*[^0-9]*')),
  updated_by TEXT REFERENCES users(id),
  updated_at TEXT NOT NULL
);

-- Conversa: IA pausada (pessoa assumiu ou IA pediu ajuda), dia em que já gastou crédito e follow-up marcado
ALTER TABLE ibx_conversations ADD COLUMN ai_paused INTEGER NOT NULL DEFAULT 0 CHECK (ai_paused IN (0,1));
ALTER TABLE ibx_conversations ADD COLUMN ai_note TEXT CHECK (ai_note IS NULL OR length(ai_note) <= 300);
ALTER TABLE ibx_conversations ADD COLUMN ai_day TEXT;
ALTER TABLE ibx_conversations ADD COLUMN followup_at TEXT;                    -- AAAA-MM-DDTHH:MM (Brasília)
ALTER TABLE ibx_conversations ADD COLUMN followup_topic TEXT CHECK (followup_topic IS NULL OR length(followup_topic) <= 120);
ALTER TABLE ibx_conversations ADD COLUMN followups_sent INTEGER NOT NULL DEFAULT 0;
CREATE INDEX ibx_conv_followup ON ibx_conversations(company_id, followup_at) WHERE followup_at IS NOT NULL;
ALTER TABLE ibx_messages ADD COLUMN by_ai INTEGER NOT NULL DEFAULT 0 CHECK (by_ai IN (0,1));

-- Modelos de mensagem do WhatsApp (enviados para aprovação da Meta pela própria conta da empresa)
CREATE TABLE wa_templates (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  channel_id TEXT NOT NULL REFERENCES ibx_channels(id),
  purpose TEXT NOT NULL CHECK (purpose IN ('reminder','followup','charge','owner_report')),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 512),
  language TEXT NOT NULL DEFAULT 'pt_BR',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','paused','disabled','unknown')),
  reason TEXT CHECK (reason IS NULL OR length(reason) <= 300),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (channel_id, purpose)
);
CREATE INDEX wa_templates_company ON wa_templates(company_id);

-- O que o funcionário IA fez (relatório do dia e histórico); dedupe_key evita lembrete ou cobrança repetidos
CREATE TABLE agent_actions (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  conversation_id TEXT REFERENCES ibx_conversations(id),
  kind TEXT NOT NULL CHECK (kind IN ('reply','book','cancel','handoff','followup','reminder','charge','summary','owner_report','error')),
  detail TEXT CHECK (detail IS NULL OR length(detail) <= 500),
  dedupe_key TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX agent_actions_company ON agent_actions(company_id, created_at);
CREATE UNIQUE INDEX agent_actions_dedupe ON agent_actions(company_id, dedupe_key) WHERE dedupe_key IS NOT NULL;

-- Uso da BOUT IA fora do chat: agora também o funcionário IA (1 crédito por conversa atendida no dia, sem pessoa)
CREATE TABLE ai_usage_v2 (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users(id),
  feature TEXT NOT NULL CHECK (feature IN ('doc_scan','mkt_ideas','agent')),
  tokens_in INTEGER, tokens_out INTEGER,
  created_at TEXT NOT NULL
);
INSERT INTO ai_usage_v2 (id, company_id, user_id, feature, tokens_in, tokens_out, created_at) SELECT id, company_id, user_id, feature, tokens_in, tokens_out, created_at FROM ai_usage;
DROP TABLE ai_usage;
ALTER TABLE ai_usage_v2 RENAME TO ai_usage;
CREATE INDEX ai_usage_company ON ai_usage(company_id, created_at);
