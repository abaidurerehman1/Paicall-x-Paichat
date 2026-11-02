-- CHT-01: WhatsApp Business channel end to end.
--   * Messaging plugin settings get: how the number was connected (manual / Embedded Signup), its
--     quality rating, the registration PIN, and the AI that answers (a chatbot and its knowledge).
--     The plugin creates its tables at startup, possibly after this migration; its own SQL adds
--     the same columns (plugins/messaging/migrations/001_messaging_tables.sql).
--   * New WhatsApp conversations start "handled by AI" when the account switched the AI on,
--     otherwise by staff as before (conv_sync_messaging_conversation from 0007, extended).

DO $$ BEGIN
  IF to_regclass('public.messaging_whatsapp_settings') IS NOT NULL THEN
    ALTER TABLE messaging_whatsapp_settings ADD COLUMN IF NOT EXISTS connection_type VARCHAR(20) NOT NULL DEFAULT 'manual';
    ALTER TABLE messaging_whatsapp_settings ADD COLUMN IF NOT EXISTS quality_rating VARCHAR(20);
    ALTER TABLE messaging_whatsapp_settings ADD COLUMN IF NOT EXISTS registration_pin_enc TEXT;
    ALTER TABLE messaging_whatsapp_settings ADD COLUMN IF NOT EXISTS ai_enabled BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE messaging_whatsapp_settings ADD COLUMN IF NOT EXISTS ai_chatbot_id VARCHAR;
    CREATE INDEX IF NOT EXISTS idx_messaging_whatsapp_settings_phone ON messaging_whatsapp_settings (phone_number_id);
  END IF;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION conv_sync_messaging_conversation(r jsonb) RETURNS varchar LANGUAGE plpgsql AS $$
DECLARE
  v_conv varchar;
  v_ai boolean := false;
BEGIN
  v_conv := conv_upsert(r ->> 'user_id', coalesce(nullif(r ->> 'channel', ''), 'whatsapp'), 'messaging_conversation', r ->> 'id',
                        r ->> 'global_contact_id', r ->> 'contact_name', r ->> 'contact_phone', 'whatsapp_agent', NULL,
                        (r ->> 'created_at')::timestamptz::timestamp);
  BEGIN
    EXECUTE 'SELECT coalesce(bool_or(ai_enabled), false) FROM messaging_whatsapp_settings WHERE user_id = $1' INTO v_ai USING r ->> 'user_id';
  EXCEPTION WHEN undefined_column OR undefined_table THEN
    v_ai := false;
  END;
  UPDATE conversations SET handled_by = CASE WHEN v_ai THEN 'ai' ELSE 'human' END
  WHERE id = v_conv AND message_count = 0 AND handled_by <> CASE WHEN v_ai THEN 'ai' ELSE 'human' END;
  RETURN v_conv;
END $$;
