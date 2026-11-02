-- Messaging plugin tables. Safe to run more than once.

-- One row per user and provider. Secrets (access token, app secret) are stored encrypted.
CREATE TABLE IF NOT EXISTS messaging_whatsapp_settings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id VARCHAR NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider VARCHAR(20) NOT NULL DEFAULT 'meta',
  phone_number_id VARCHAR(64),
  business_account_id VARCHAR(64),
  access_token_enc TEXT,
  app_secret_enc TEXT,
  verify_token VARCHAR(128) NOT NULL,
  webhook_token VARCHAR(64) NOT NULL,
  display_phone_number VARCHAR(32),
  verified_name VARCHAR(255),
  api_version VARCHAR(10) NOT NULL DEFAULT 'v21.0',
  is_active BOOLEAN NOT NULL DEFAULT FALSE,
  last_verified_at TIMESTAMPTZ,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT messaging_whatsapp_settings_user_provider UNIQUE (user_id, provider),
  CONSTRAINT messaging_whatsapp_settings_webhook_token UNIQUE (webhook_token)
);

CREATE TABLE IF NOT EXISTS messaging_conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id VARCHAR NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel VARCHAR(20) NOT NULL DEFAULT 'whatsapp',
  contact_phone VARCHAR(32) NOT NULL,
  contact_name VARCHAR(255),
  last_message_at TIMESTAMPTZ,
  last_message_preview TEXT,
  last_inbound_at TIMESTAMPTZ,
  unread_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT messaging_conversations_user_channel_phone UNIQUE (user_id, channel, contact_phone)
);
CREATE INDEX IF NOT EXISTS idx_messaging_conversations_user_last ON messaging_conversations(user_id, last_message_at DESC);

CREATE TABLE IF NOT EXISTS messaging_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES messaging_conversations(id) ON DELETE CASCADE,
  user_id VARCHAR NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  direction VARCHAR(10) NOT NULL,
  sender_type VARCHAR(20) NOT NULL,
  message_type VARCHAR(20) NOT NULL DEFAULT 'text',
  content TEXT,
  template_name VARCHAR(255),
  meta_message_id VARCHAR(255),
  status VARCHAR(20) NOT NULL DEFAULT 'sent',
  error TEXT,
  metadata JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_messaging_messages_conversation ON messaging_messages(conversation_id, created_at);
CREATE INDEX IF NOT EXISTS idx_messaging_messages_meta_id ON messaging_messages(meta_message_id);

CREATE TABLE IF NOT EXISTS messaging_email_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id VARCHAR NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name VARCHAR(255) NOT NULL,
  subject VARCHAR(500) NOT NULL,
  html_body TEXT NOT NULL,
  text_body TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT messaging_email_templates_user_name UNIQUE (user_id, name)
);

CREATE TABLE IF NOT EXISTS messaging_email_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id VARCHAR NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  template_id UUID REFERENCES messaging_email_templates(id) ON DELETE SET NULL,
  template_name VARCHAR(255),
  recipient VARCHAR(320) NOT NULL,
  status VARCHAR(20) NOT NULL,
  error TEXT,
  call_id VARCHAR,
  agent_id VARCHAR,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_messaging_email_logs_user ON messaging_email_logs(user_id, created_at DESC);

-- PLT-05: link conversations to the global contact (function from migrations/0002_global_contacts_linking.sql).
DO $$ BEGIN
  IF to_regprocedure('gc_install_messaging_link()') IS NOT NULL THEN PERFORM gc_install_messaging_link(); END IF;
END $$;

-- PLT-06: mirror WhatsApp threads and agent emails into the unified conversations model
-- (function from migrations/0007_conversations_sync.sql).
DO $$ BEGIN
  IF to_regprocedure('conv_install_messaging_link()') IS NOT NULL THEN PERFORM conv_install_messaging_link(); END IF;
END $$;

-- CHT-01: Embedded Signup, quality rating and the AI that answers (same columns as core migration 0017).
ALTER TABLE messaging_whatsapp_settings ADD COLUMN IF NOT EXISTS connection_type VARCHAR(20) NOT NULL DEFAULT 'manual';
ALTER TABLE messaging_whatsapp_settings ADD COLUMN IF NOT EXISTS quality_rating VARCHAR(20);
ALTER TABLE messaging_whatsapp_settings ADD COLUMN IF NOT EXISTS registration_pin_enc TEXT;
ALTER TABLE messaging_whatsapp_settings ADD COLUMN IF NOT EXISTS ai_enabled BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE messaging_whatsapp_settings ADD COLUMN IF NOT EXISTS ai_chatbot_id VARCHAR;
CREATE INDEX IF NOT EXISTS idx_messaging_whatsapp_settings_phone ON messaging_whatsapp_settings (phone_number_id);
