-- BOUT Inbox: central de atendimento (conversas, responsáveis, etiquetas, respostas rápidas, anotações internas,
-- status, distribuição e indicadores). Canal oficial: WhatsApp Business Cloud API (Meta), conectado pela própria
-- empresa com as chaves dela (token guardado criptografado). Sem canal conectado, a conversa é um registro manual
-- (telefone, presencial, e-mail externo): nada é enviado pelo sistema e isso fica explícito na tela.
CREATE TABLE ibx_channels (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('whatsapp')),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  phone_number_id TEXT NOT NULL CHECK (length(phone_number_id) <= 40),
  waba_id TEXT CHECK (waba_id IS NULL OR length(waba_id) <= 40),
  display_phone TEXT,
  secret_enc TEXT NOT NULL,                        -- token de acesso + app secret (AES-256-GCM)
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','error','disconnected')),
  last_error TEXT CHECK (last_error IS NULL OR length(last_error) <= 300),
  archived_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX ibx_channels_company ON ibx_channels(company_id, archived_at);
CREATE UNIQUE INDEX ibx_channels_phone ON ibx_channels(phone_number_id) WHERE archived_at IS NULL;

CREATE TABLE ibx_conversations (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  channel_id TEXT REFERENCES ibx_channels(id),     -- NULL = atendimento registrado manualmente
  origin TEXT NOT NULL CHECK (origin IN ('whatsapp','phone','in_person','email','other')),
  contact_name TEXT NOT NULL CHECK (length(contact_name) BETWEEN 1 AND 120),
  contact_handle TEXT CHECK (contact_handle IS NULL OR length(contact_handle) <= 160), -- telefone (só dígitos) ou e-mail
  customer_id TEXT REFERENCES customers(id),
  subject TEXT CHECK (subject IS NULL OR length(subject) <= 160),
  assignee_user_id TEXT REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','pending','resolved')),
  unread INTEGER NOT NULL DEFAULT 0,
  last_message_at TEXT NOT NULL,
  last_inbound_at TEXT,                            -- janela de 24 h do WhatsApp
  last_preview TEXT,
  first_response_at TEXT,
  resolved_at TEXT,
  archived_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX ibx_conv_company ON ibx_conversations(company_id, status, last_message_at);
CREATE INDEX ibx_conv_assignee ON ibx_conversations(company_id, assignee_user_id, status);
CREATE INDEX ibx_conv_contact ON ibx_conversations(company_id, channel_id, contact_handle);

CREATE TABLE ibx_messages (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  conversation_id TEXT NOT NULL REFERENCES ibx_conversations(id),
  direction TEXT NOT NULL CHECK (direction IN ('in','out','note','event')),
  body TEXT NOT NULL CHECK (length(body) <= 4096),
  author_user_id TEXT REFERENCES users(id),
  external_id TEXT,                                -- id da mensagem no WhatsApp
  delivery TEXT NOT NULL DEFAULT 'none' CHECK (delivery IN ('none','recorded','sent','delivered','read','failed','received')),
  error TEXT CHECK (error IS NULL OR length(error) <= 300),
  created_at TEXT NOT NULL
);
CREATE INDEX ibx_msg_conv ON ibx_messages(conversation_id, created_at);
CREATE INDEX ibx_msg_company ON ibx_messages(company_id, created_at);
CREATE UNIQUE INDEX ibx_msg_external ON ibx_messages(company_id, external_id) WHERE external_id IS NOT NULL;

CREATE TABLE ibx_tags (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 40),
  tone TEXT NOT NULL DEFAULT 'neutral' CHECK (tone IN ('neutral','accent','success','warning','destructive','info')),
  archived_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX ibx_tags_company ON ibx_tags(company_id, archived_at);

CREATE TABLE ibx_conversation_tags (
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  conversation_id TEXT NOT NULL REFERENCES ibx_conversations(id),
  tag_id TEXT NOT NULL REFERENCES ibx_tags(id),
  PRIMARY KEY (conversation_id, tag_id)
);
CREATE INDEX ibx_ctags_company ON ibx_conversation_tags(company_id, tag_id);

CREATE TABLE ibx_quick_replies (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  shortcut TEXT NOT NULL CHECK (length(shortcut) BETWEEN 1 AND 30),
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
  archived_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX ibx_qr_company ON ibx_quick_replies(company_id, archived_at);

-- Distribuição automática das conversas novas: manual (ninguém) ou rodízio entre os atendentes escolhidos
CREATE TABLE ibx_settings (
  company_id TEXT PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
  distribution TEXT NOT NULL DEFAULT 'manual' CHECK (distribution IN ('manual','round_robin')),
  agents_json TEXT NOT NULL DEFAULT '[]',
  last_agent_user_id TEXT,
  updated_at TEXT NOT NULL
);
