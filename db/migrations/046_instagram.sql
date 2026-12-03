-- fk-off
-- Instagram Direct no BOUT Inbox (API do Instagram com login do Instagram, conta Profissional).
-- Canal 'instagram': phone_number_id guarda o ID da conta do Instagram, display_phone o @usuário,
-- secret_enc o token de longa duração (renovado sozinho) e token_expires_at quando ele vence.
-- Conversa 'instagram': contact_handle é o ID do cliente no Instagram (IGSID), nunca um telefone.
-- As tabelas são refeitas só para trocar o CHECK; os filhos (conversas, mensagens, modelos) continuam iguais.
CREATE TABLE ibx_channels_new (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('whatsapp','instagram')),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  phone_number_id TEXT NOT NULL CHECK (length(phone_number_id) <= 40),
  waba_id TEXT CHECK (waba_id IS NULL OR length(waba_id) <= 40),
  display_phone TEXT,
  secret_enc TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','error','disconnected')),
  last_error TEXT CHECK (last_error IS NULL OR length(last_error) <= 300),
  archived_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  token_expires_at TEXT
);
INSERT INTO ibx_channels_new (id, company_id, kind, name, phone_number_id, waba_id, display_phone, secret_enc, status, last_error, archived_at, created_by, created_at, updated_at)
  SELECT id, company_id, kind, name, phone_number_id, waba_id, display_phone, secret_enc, status, last_error, archived_at, created_by, created_at, updated_at FROM ibx_channels;
DROP TABLE ibx_channels;
ALTER TABLE ibx_channels_new RENAME TO ibx_channels;
CREATE INDEX ibx_channels_company ON ibx_channels(company_id, archived_at);
CREATE UNIQUE INDEX ibx_channels_phone ON ibx_channels(phone_number_id) WHERE archived_at IS NULL;

CREATE TABLE ibx_conversations_new (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  channel_id TEXT REFERENCES ibx_channels(id),
  origin TEXT NOT NULL CHECK (origin IN ('whatsapp','instagram','phone','in_person','email','other')),
  contact_name TEXT NOT NULL CHECK (length(contact_name) BETWEEN 1 AND 120),
  contact_handle TEXT CHECK (contact_handle IS NULL OR length(contact_handle) <= 160),
  customer_id TEXT REFERENCES customers(id),
  subject TEXT CHECK (subject IS NULL OR length(subject) <= 160),
  assignee_user_id TEXT REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','pending','resolved')),
  unread INTEGER NOT NULL DEFAULT 0,
  last_message_at TEXT NOT NULL,
  last_inbound_at TEXT,
  last_preview TEXT,
  first_response_at TEXT,
  resolved_at TEXT,
  archived_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  ai_paused INTEGER NOT NULL DEFAULT 0 CHECK (ai_paused IN (0,1)),
  ai_note TEXT CHECK (ai_note IS NULL OR length(ai_note) <= 300),
  ai_day TEXT,
  followup_at TEXT,
  followup_topic TEXT CHECK (followup_topic IS NULL OR length(followup_topic) <= 120),
  followups_sent INTEGER NOT NULL DEFAULT 0
);
INSERT INTO ibx_conversations_new (id, company_id, channel_id, origin, contact_name, contact_handle, customer_id, subject, assignee_user_id, status, unread, last_message_at, last_inbound_at, last_preview, first_response_at, resolved_at, archived_at, created_by, created_at, updated_at, ai_paused, ai_note, ai_day, followup_at, followup_topic, followups_sent)
  SELECT id, company_id, channel_id, origin, contact_name, contact_handle, customer_id, subject, assignee_user_id, status, unread, last_message_at, last_inbound_at, last_preview, first_response_at, resolved_at, archived_at, created_by, created_at, updated_at, ai_paused, ai_note, ai_day, followup_at, followup_topic, followups_sent FROM ibx_conversations;
DROP TABLE ibx_conversations;
ALTER TABLE ibx_conversations_new RENAME TO ibx_conversations;
CREATE INDEX ibx_conv_company ON ibx_conversations(company_id, status, last_message_at);
CREATE INDEX ibx_conv_assignee ON ibx_conversations(company_id, assignee_user_id, status);
CREATE INDEX ibx_conv_contact ON ibx_conversations(company_id, channel_id, contact_handle);
CREATE INDEX ibx_conv_followup ON ibx_conversations(company_id, followup_at) WHERE followup_at IS NOT NULL;

-- Login do Instagram: o "state" do OAuth amarra o retorno à empresa e à pessoa que pediu (uso único, 15 min)
CREATE TABLE ig_oauth_states (
  state TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX ig_oauth_states_company ON ig_oauth_states(company_id);
