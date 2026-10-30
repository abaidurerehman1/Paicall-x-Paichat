-- PLT-06: keep the unified conversations model in step with every channel table, in the
-- database itself, so every write path (voice engines, chat widget, WhatsApp plugin, API,
-- MCP, raw SQL) is covered without touching that code.
--
--   calls, twilio_openai_calls, plivo_calls, sip_calls, widget_call_sessions
--       → one conversation per call (channel "call"), one "call" item with summary,
--         transcript and recording
--   chat_messages (per chatbot + session; owner test sessions "dash_*" are skipped)
--       → channel "web_chat"; the contact comes from the chat lead of that session
--   messaging_conversations / messaging_messages → channel from the row (whatsapp)
--   messaging_email_logs → channel "email", one thread per recipient address
--
-- Safety: every trigger is AFTER and catches its own errors (RAISE WARNING), so a problem
-- here can never block or roll back the original write.
-- Re-runnable: CREATE OR REPLACE, DROP TRIGGER IF EXISTS, upserts keyed by source.

-- ── Core writers (also used by server/services/conversations.ts) ──────────────────────
CREATE OR REPLACE FUNCTION conv_upsert(
  p_user varchar, p_channel text, p_source_type text, p_source_id text, p_gc varchar,
  p_name text, p_address text, p_agent_type text, p_agent_id varchar, p_at timestamp
) RETURNS varchar LANGUAGE plpgsql AS $$
DECLARE
  v_id varchar;
  v_at timestamp := coalesce(p_at, now()::timestamp);
BEGIN
  INSERT INTO conversations AS c (user_id, channel, source_type, source_id, global_contact_id, contact_name,
                                  contact_address, agent_type, agent_id, last_message_at, created_at, updated_at)
  VALUES (p_user, p_channel, p_source_type, p_source_id, p_gc, nullif(btrim(p_name), ''), nullif(btrim(p_address), ''),
          p_agent_type, p_agent_id, v_at, v_at, now())
  ON CONFLICT (user_id, source_type, source_id) DO UPDATE SET
    global_contact_id = coalesce(EXCLUDED.global_contact_id, c.global_contact_id),
    contact_name = coalesce(EXCLUDED.contact_name, c.contact_name),
    contact_address = coalesce(c.contact_address, EXCLUDED.contact_address),
    agent_type = coalesce(c.agent_type, EXCLUDED.agent_type),
    agent_id = coalesce(c.agent_id, EXCLUDED.agent_id),
    updated_at = now()
  RETURNING id INTO v_id;

  IF p_gc IS NOT NULL THEN
    INSERT INTO conversation_participants (conversation_id, type, ref_id) VALUES (v_id, 'contact', p_gc) ON CONFLICT DO NOTHING;
  END IF;
  IF p_agent_id IS NOT NULL THEN
    INSERT INTO conversation_participants (conversation_id, type, ref_id) VALUES (v_id, 'ai_agent', p_agent_id) ON CONFLICT DO NOTHING;
  END IF;
  RETURN v_id;
END $$;
--> statement-breakpoint
-- Adds a message once per source row (later calls update it: delivery status, transcript...).
-- Only a new message moves the conversation: counters, preview, status.
--   inbound  → "waiting_staff" when a human handles it, otherwise "open" (AI replies)
--   outbound → "waiting_customer"
--   a staff message switches the conversation to human handling and assigns that user
-- Older messages (backfill, late webhooks) never change status or preview; the first message always does.
CREATE OR REPLACE FUNCTION conv_add_message(
  p_conv varchar, p_user varchar, p_direction text, p_sender_type text, p_sender_id varchar, p_kind text,
  p_body text, p_attachments jsonb, p_transcript jsonb, p_provider text, p_provider_message_id text,
  p_status text, p_error text, p_metadata jsonb, p_source_type text, p_source_id text, p_at timestamp
) RETURNS varchar LANGUAGE plpgsql AS $$
DECLARE
  v_id varchar;
  v_at timestamp := coalesce(p_at, now()::timestamp);
  v_transcript jsonb := CASE WHEN p_transcript IS NULL OR jsonb_typeof(p_transcript) = 'null' THEN NULL ELSE p_transcript END;
  v_attachments jsonb := CASE WHEN jsonb_typeof(p_attachments) = 'array' THEN p_attachments ELSE '[]'::jsonb END;
BEGIN
  INSERT INTO conversation_messages (conversation_id, user_id, direction, sender_type, sender_id, kind, body, attachments,
                                     transcript, provider, provider_message_id, delivery_status, error, metadata,
                                     source_type, source_id, occurred_at)
  VALUES (p_conv, p_user, p_direction, p_sender_type, p_sender_id, coalesce(p_kind, 'text'), p_body, v_attachments,
          v_transcript, p_provider, p_provider_message_id, p_status, p_error, coalesce(p_metadata, '{}'::jsonb),
          p_source_type, p_source_id, v_at)
  ON CONFLICT (source_type, source_id) DO NOTHING
  RETURNING id INTO v_id;

  IF v_id IS NULL THEN
    UPDATE conversation_messages SET
      body = coalesce(p_body, body),
      attachments = CASE WHEN v_attachments = '[]'::jsonb THEN attachments ELSE v_attachments END,
      transcript = coalesce(v_transcript, transcript),
      provider_message_id = coalesce(p_provider_message_id, provider_message_id),
      delivery_status = coalesce(p_status, delivery_status),
      error = coalesce(p_error, error),
      metadata = metadata || coalesce(p_metadata, '{}'::jsonb),
      updated_at = now()
    WHERE source_type = p_source_type AND source_id = p_source_id
    RETURNING id INTO v_id;
    RETURN v_id;
  END IF;

  -- "Newest" = the first message of the thread, or not older than the latest one so far.
  UPDATE conversations SET
    message_count = message_count + 1,
    unread_count = unread_count + CASE WHEN p_direction = 'inbound' THEN 1 ELSE 0 END,
    last_message_preview = CASE WHEN message_count = 0 OR v_at >= last_message_at THEN left(coalesce(p_body, ''), 200) ELSE last_message_preview END,
    last_direction = CASE WHEN message_count = 0 OR v_at >= last_message_at THEN p_direction ELSE last_direction END,
    status = CASE
      WHEN channel = 'call' OR (message_count > 0 AND v_at < last_message_at) THEN status
      WHEN p_direction = 'inbound' THEN CASE WHEN handled_by = 'human' THEN 'waiting_staff' ELSE 'open' END
      WHEN p_direction = 'outbound' THEN 'waiting_customer'
      ELSE status END,
    closed_at = CASE
      WHEN channel = 'call' OR (message_count > 0 AND v_at < last_message_at) OR p_direction NOT IN ('inbound', 'outbound') THEN closed_at
      ELSE NULL END,
    handled_by = CASE WHEN p_sender_type = 'staff' THEN 'human' ELSE handled_by END,
    assignee_type = CASE WHEN p_sender_type = 'staff' AND assignee_id IS NULL AND p_sender_id IS NOT NULL THEN 'user' ELSE assignee_type END,
    assignee_id = CASE WHEN p_sender_type = 'staff' AND assignee_id IS NULL AND p_sender_id IS NOT NULL THEN p_sender_id ELSE assignee_id END,
    last_message_at = CASE WHEN message_count = 0 THEN v_at ELSE greatest(last_message_at, v_at) END,
    updated_at = now()
  WHERE id = p_conv;

  IF p_sender_type = 'staff' AND p_sender_id IS NOT NULL THEN
    INSERT INTO conversation_participants (conversation_id, type, ref_id) VALUES (p_conv, 'staff', p_sender_id) ON CONFLICT DO NOTHING;
  END IF;
  RETURN v_id;
END $$;
--> statement-breakpoint
-- ── Calls (all engines) ───────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION conv_sync_call(p_table text, r jsonb) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  v_user varchar := r ->> 'user_id';
  v_dir text := lower(coalesce(r ->> 'call_direction', r ->> 'direction', CASE WHEN p_table = 'widget_call_sessions' THEN 'inbound' END, 'outbound'));
  v_inbound boolean;
  v_status text := lower(coalesce(r ->> 'status', ''));
  v_live boolean;
  v_dur integer := coalesce((r ->> 'duration')::integer, (r ->> 'duration_seconds')::integer);
  v_agent varchar := coalesce(r ->> 'agent_id', r ->> 'incoming_agent_id', r ->> 'widget_id');
  v_at timestamp := coalesce((r ->> 'started_at')::timestamp, (r ->> 'created_at')::timestamp, now()::timestamp);
  v_label text;
  v_body text;
  v_conv varchar;
BEGIN
  IF v_user IS NULL OR r ->> 'id' IS NULL THEN RETURN; END IF;
  v_inbound := v_dir IN ('inbound', 'incoming');
  v_live := v_status IN ('pending', 'queued', 'initiated', 'connecting', 'ringing', 'in-progress', 'in_progress', 'answered', 'active');
  v_label := CASE WHEN p_table = 'widget_call_sessions' THEN 'Website call' WHEN v_inbound THEN 'Inbound call' ELSE 'Outbound call' END
             || CASE WHEN v_status <> '' THEN ' · ' || replace(replace(v_status, '_', ' '), '-', ' ') ELSE '' END
             || CASE WHEN coalesce(v_dur, 0) > 0 THEN ' · ' || (v_dur / 60) || 'm ' || (v_dur % 60) || 's' ELSE '' END;
  v_body := coalesce(nullif(btrim(r ->> 'ai_summary'), ''), v_label);

  v_conv := conv_upsert(
    v_user, 'call', p_table, r ->> 'id', r ->> 'global_contact_id', NULL,
    CASE WHEN p_table = 'widget_call_sessions' THEN r ->> 'visitor_domain'
         WHEN v_inbound THEN coalesce(r ->> 'from_number', r ->> 'phone_number')
         ELSE coalesce(r ->> 'to_number', r ->> 'phone_number') END,
    CASE WHEN p_table = 'widget_call_sessions' THEN 'voice_widget'
         WHEN r ->> 'agent_id' IS NULL AND r ->> 'incoming_agent_id' IS NOT NULL THEN 'incoming_agent'
         ELSE 'voice_agent' END, v_agent, v_at);

  PERFORM conv_add_message(
    v_conv, v_user, CASE WHEN v_inbound THEN 'inbound' ELSE 'outbound' END, CASE WHEN v_inbound THEN 'contact' ELSE 'ai' END,
    v_agent, 'call', v_body,
    CASE WHEN nullif(r ->> 'recording_url', '') IS NOT NULL THEN jsonb_build_array(jsonb_build_object('type', 'recording', 'url', r ->> 'recording_url')) ELSE '[]'::jsonb END,
    r -> 'transcript',
    CASE p_table WHEN 'calls' THEN coalesce(r ->> 'engine_type', 'twilio') WHEN 'twilio_openai_calls' THEN 'twilio'
                 WHEN 'plivo_calls' THEN 'plivo' WHEN 'sip_calls' THEN 'sip' ELSE 'widget' END,
    coalesce(r ->> 'twilio_sid', r ->> 'twilio_call_sid', r ->> 'plivo_call_uuid', r ->> 'external_call_id',
             r ->> 'elevenlabs_conversation_id', r ->> 'openai_session_id'),
    nullif(v_status, ''), NULL,
    jsonb_strip_nulls(jsonb_build_object(
      'label', v_label, 'durationSeconds', v_dur, 'classification', r ->> 'classification', 'sentiment', r ->> 'sentiment',
      'campaignId', r ->> 'campaign_id', 'wasTransferred', (r ->> 'was_transferred')::boolean, 'transferredTo', r ->> 'transferred_to',
      'endedAt', r ->> 'ended_at')),
    p_table, r ->> 'id', v_at);

  UPDATE conversations SET
    status = CASE WHEN v_live THEN 'open' ELSE 'closed' END,
    closed_at = CASE WHEN v_live THEN NULL ELSE coalesce(closed_at, (r ->> 'ended_at')::timestamp, now()::timestamp) END,
    handled_by = CASE WHEN coalesce((r ->> 'was_transferred')::boolean, false) THEN 'human' ELSE handled_by END,
    last_message_preview = left(v_body, 200)
  WHERE id = v_conv;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION conv_trg_call() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    IF TG_OP = 'DELETE' THEN
      IF OLD.user_id IS NOT NULL THEN
        DELETE FROM conversations WHERE user_id = OLD.user_id AND source_type = TG_TABLE_NAME AND source_id = OLD.id::text;
      END IF;
    ELSE
      PERFORM conv_sync_call(TG_TABLE_NAME, to_jsonb(NEW));
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING '[PLT-06] conversation sync failed for %: %', TG_TABLE_NAME, SQLERRM;
  END;
  RETURN NULL;
END $$;
--> statement-breakpoint
DO $$
DECLARE v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['calls', 'twilio_openai_calls', 'plivo_calls', 'sip_calls', 'widget_call_sessions'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS conv_link_%s ON %I', v_table, v_table);
    EXECUTE format('CREATE TRIGGER conv_link_%s AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION conv_trg_call()', v_table, v_table);
  END LOOP;
END $$;
--> statement-breakpoint
-- ── Website / API chat ────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION conv_sync_chat_message(r jsonb) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  v_role text := r ->> 'role';
  v_gc varchar;
  v_name text;
  v_addr text;
  v_conv varchar;
  v_at timestamp := coalesce((r ->> 'created_at')::timestamptz::timestamp, now()::timestamp);
BEGIN
  IF r ->> 'user_id' IS NULL OR r ->> 'session_id' IS NULL OR (r ->> 'session_id') LIKE 'dash\_%' THEN RETURN; END IF;
  SELECT l.global_contact_id, l.name, coalesce(l.email, l.phone) INTO v_gc, v_name, v_addr
  FROM chat_leads l WHERE l.chatbot_id = r ->> 'chatbot_id' AND l.session_id = r ->> 'session_id'
  ORDER BY l.created_at DESC LIMIT 1;

  v_conv := conv_upsert(r ->> 'user_id', 'web_chat', 'chat_session', (r ->> 'chatbot_id') || ':' || (r ->> 'session_id'),
                        v_gc, v_name, v_addr, 'chatbot', r ->> 'chatbot_id', v_at);
  PERFORM conv_add_message(
    v_conv, r ->> 'user_id',
    CASE v_role WHEN 'user' THEN 'inbound' WHEN 'assistant' THEN 'outbound' ELSE 'internal' END,
    CASE v_role WHEN 'user' THEN 'contact' WHEN 'assistant' THEN 'ai' ELSE 'system' END,
    CASE WHEN v_role = 'assistant' THEN r ->> 'chatbot_id' END,
    'text', r ->> 'content', '[]'::jsonb, NULL, 'chat', NULL, NULL, NULL,
    jsonb_strip_nulls(jsonb_build_object('sessionId', r ->> 'session_id')),
    'chat_message', r ->> 'id', v_at);
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION conv_trg_chat_message() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    IF TG_OP = 'DELETE' THEN
      DELETE FROM conversation_messages WHERE source_type = 'chat_message' AND source_id = OLD.id::text;
      DELETE FROM conversations c
      WHERE c.user_id = OLD.user_id AND c.source_type = 'chat_session' AND c.source_id = OLD.chatbot_id || ':' || OLD.session_id
        AND NOT EXISTS (SELECT 1 FROM conversation_messages m WHERE m.conversation_id = c.id);
    ELSE
      PERFORM conv_sync_chat_message(to_jsonb(NEW));
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING '[PLT-06] conversation sync failed for chat_messages: %', SQLERRM;
  END;
  RETURN NULL;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS conv_link_chat_messages ON chat_messages;
--> statement-breakpoint
CREATE TRIGGER conv_link_chat_messages AFTER INSERT OR DELETE ON chat_messages FOR EACH ROW EXECUTE FUNCTION conv_trg_chat_message();
--> statement-breakpoint
-- A lead captured during a chat attaches the person to that chat conversation.
CREATE OR REPLACE FUNCTION conv_trg_chat_lead() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_user varchar;
  v_conv varchar;
BEGIN
  BEGIN
    IF NEW.session_id IS NULL THEN RETURN NULL; END IF;
    SELECT user_id INTO v_user FROM chat_chatbots WHERE id = NEW.chatbot_id;
    UPDATE conversations SET
      global_contact_id = coalesce(NEW.global_contact_id, global_contact_id),
      contact_name = coalesce(nullif(btrim(NEW.name), ''), contact_name),
      contact_address = coalesce(contact_address, NEW.email, NEW.phone),
      updated_at = now()
    WHERE user_id = v_user AND source_type = 'chat_session' AND source_id = NEW.chatbot_id || ':' || NEW.session_id
    RETURNING id INTO v_conv;
    IF v_conv IS NOT NULL AND NEW.global_contact_id IS NOT NULL THEN
      INSERT INTO conversation_participants (conversation_id, type, ref_id) VALUES (v_conv, 'contact', NEW.global_contact_id) ON CONFLICT DO NOTHING;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING '[PLT-06] conversation sync failed for chat_leads: %', SQLERRM;
  END;
  RETURN NULL;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS conv_link_chat_leads ON chat_leads;
--> statement-breakpoint
CREATE TRIGGER conv_link_chat_leads AFTER INSERT OR UPDATE ON chat_leads FOR EACH ROW EXECUTE FUNCTION conv_trg_chat_lead();
--> statement-breakpoint
-- ── Messaging plugin (WhatsApp + agent emails) ────────────────────────────────────────
-- The plugin creates its tables at startup, possibly after this migration; its own
-- migration calls conv_install_messaging_link() again (see plugins/messaging/migrations).
-- WhatsApp has no AI auto-reply yet (agents only send templates during calls), so incoming
-- messages are for staff: new threads start with human handling.
CREATE OR REPLACE FUNCTION conv_sync_messaging_conversation(r jsonb) RETURNS varchar LANGUAGE plpgsql AS $$
DECLARE v_conv varchar;
BEGIN
  v_conv := conv_upsert(r ->> 'user_id', coalesce(nullif(r ->> 'channel', ''), 'whatsapp'), 'messaging_conversation', r ->> 'id',
                        r ->> 'global_contact_id', r ->> 'contact_name', r ->> 'contact_phone', 'whatsapp_agent', NULL,
                        (r ->> 'created_at')::timestamptz::timestamp);
  UPDATE conversations SET handled_by = 'human' WHERE id = v_conv AND message_count = 0 AND handled_by <> 'human';
  RETURN v_conv;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION conv_sync_messaging_message(r jsonb) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  v_conv varchar;
  v_mc jsonb;
  v_sender text := CASE r ->> 'sender_type' WHEN 'contact' THEN 'contact' WHEN 'agent' THEN 'ai' WHEN 'user' THEN 'staff' ELSE 'system' END;
BEGIN
  EXECUTE 'SELECT to_jsonb(c) FROM messaging_conversations c WHERE c.id = $1::uuid' INTO v_mc USING r ->> 'conversation_id';
  IF v_mc IS NULL THEN RETURN; END IF;
  v_conv := conv_sync_messaging_conversation(v_mc);
  PERFORM conv_add_message(
    v_conv, r ->> 'user_id',
    CASE r ->> 'direction' WHEN 'inbound' THEN 'inbound' WHEN 'outbound' THEN 'outbound' ELSE 'internal' END,
    v_sender, CASE WHEN v_sender = 'staff' THEN r ->> 'user_id' END,
    CASE WHEN r ->> 'message_type' IN ('text', 'template') THEN r ->> 'message_type' ELSE coalesce(r ->> 'message_type', 'text') END,
    coalesce(r ->> 'content', 'Template: ' || (r ->> 'template_name')),
    '[]'::jsonb, NULL, 'meta', r ->> 'meta_message_id', r ->> 'status', r ->> 'error',
    jsonb_strip_nulls(jsonb_build_object('template', r ->> 'template_name')) || coalesce(r -> 'metadata', '{}'::jsonb),
    'messaging_message', r ->> 'id', (r ->> 'created_at')::timestamptz::timestamp);
END $$;
--> statement-breakpoint
-- Emails sent by agents: one thread per recipient address (same key the email inbox will use).
CREATE OR REPLACE FUNCTION conv_sync_email_log(r jsonb) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  v_key text := lower(btrim(coalesce(r ->> 'recipient', '')));
  v_gc varchar;
  v_conv varchar;
  v_at timestamp := (r ->> 'created_at')::timestamptz::timestamp;
BEGIN
  IF v_key = '' OR r ->> 'user_id' IS NULL THEN RETURN; END IF;
  SELECT contact_id INTO v_gc FROM global_contact_identities WHERE user_id = r ->> 'user_id' AND type = 'email' AND match_key = v_key;
  v_conv := conv_upsert(r ->> 'user_id', 'email', 'email_address', v_key, v_gc, NULL, v_key,
                        CASE WHEN r ->> 'agent_id' IS NOT NULL THEN 'voice_agent' END, r ->> 'agent_id', v_at);
  PERFORM conv_add_message(
    v_conv, r ->> 'user_id', 'outbound', CASE WHEN r ->> 'agent_id' IS NOT NULL THEN 'ai' ELSE 'system' END, r ->> 'agent_id',
    'email', coalesce('Email: ' || (r ->> 'template_name'), 'Email'), '[]'::jsonb, NULL, 'email', NULL,
    r ->> 'status', r ->> 'error',
    jsonb_strip_nulls(jsonb_build_object('templateId', r ->> 'template_id', 'callId', r ->> 'call_id')),
    'messaging_email_log', r ->> 'id', v_at);
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION conv_trg_messaging() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    IF TG_TABLE_NAME = 'messaging_conversations' THEN
      IF TG_OP = 'DELETE' THEN
        DELETE FROM conversations WHERE user_id = OLD.user_id AND source_type = 'messaging_conversation' AND source_id = OLD.id::text;
      ELSE
        PERFORM conv_sync_messaging_conversation(to_jsonb(NEW));
      END IF;
    ELSIF TG_TABLE_NAME = 'messaging_messages' THEN
      IF TG_OP = 'DELETE' THEN
        DELETE FROM conversation_messages WHERE source_type = 'messaging_message' AND source_id = OLD.id::text;
      ELSE
        PERFORM conv_sync_messaging_message(to_jsonb(NEW));
      END IF;
    ELSIF TG_TABLE_NAME = 'messaging_email_logs' THEN
      IF TG_OP = 'DELETE' THEN
        DELETE FROM conversation_messages WHERE source_type = 'messaging_email_log' AND source_id = OLD.id::text;
      ELSE
        PERFORM conv_sync_email_log(to_jsonb(NEW));
      END IF;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING '[PLT-06] conversation sync failed for %: %', TG_TABLE_NAME, SQLERRM;
  END;
  RETURN NULL;
END $$;
--> statement-breakpoint
-- Installs the triggers and copies existing rows. Safe to call any number of times.
CREATE OR REPLACE FUNCTION conv_install_messaging_link() RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  v_table text;
  r record;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['messaging_conversations', 'messaging_messages', 'messaging_email_logs'] LOOP
    IF to_regclass('public.' || v_table) IS NOT NULL THEN
      EXECUTE format('DROP TRIGGER IF EXISTS conv_link_%s ON %I', v_table, v_table);
      EXECUTE format('CREATE TRIGGER conv_link_%s AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION conv_trg_messaging()', v_table, v_table);
    END IF;
  END LOOP;

  IF to_regclass('public.messaging_messages') IS NOT NULL THEN
    FOR r IN EXECUTE 'SELECT to_jsonb(m) AS j FROM messaging_messages m ORDER BY m.created_at, m.id' LOOP
      BEGIN PERFORM conv_sync_messaging_message(r.j);
      EXCEPTION WHEN OTHERS THEN RAISE WARNING '[PLT-06] backfill messaging_messages %: %', r.j ->> 'id', SQLERRM; END;
    END LOOP;
  END IF;
  IF to_regclass('public.messaging_conversations') IS NOT NULL THEN
    FOR r IN EXECUTE 'SELECT to_jsonb(c) AS j FROM messaging_conversations c' LOOP
      BEGIN PERFORM conv_sync_messaging_conversation(r.j);
      EXCEPTION WHEN OTHERS THEN RAISE WARNING '[PLT-06] backfill messaging_conversations %: %', r.j ->> 'id', SQLERRM; END;
    END LOOP;
  END IF;
  IF to_regclass('public.messaging_email_logs') IS NOT NULL THEN
    FOR r IN EXECUTE 'SELECT to_jsonb(e) AS j FROM messaging_email_logs e ORDER BY e.created_at, e.id' LOOP
      BEGIN PERFORM conv_sync_email_log(r.j);
      EXCEPTION WHEN OTHERS THEN RAISE WARNING '[PLT-06] backfill messaging_email_logs %: %', r.j ->> 'id', SQLERRM; END;
    END LOOP;
  END IF;
END $$;
--> statement-breakpoint
-- ── Contact merges (PLT-05): follow the kept contact ──────────────────────────────────
CREATE OR REPLACE FUNCTION conv_trg_contact_merged() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    UPDATE conversations SET global_contact_id = NEW.merged_into_id, updated_at = now() WHERE global_contact_id = NEW.id;
    INSERT INTO conversation_participants (conversation_id, type, ref_id, display_name, joined_at)
      SELECT conversation_id, 'contact', NEW.merged_into_id, display_name, joined_at
      FROM conversation_participants WHERE type = 'contact' AND ref_id = NEW.id
      ON CONFLICT DO NOTHING;
    DELETE FROM conversation_participants WHERE type = 'contact' AND ref_id = NEW.id;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING '[PLT-06] conversation contact merge failed: %', SQLERRM;
  END;
  RETURN NULL;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS conv_contact_merged ON global_contacts;
--> statement-breakpoint
CREATE TRIGGER conv_contact_merged AFTER UPDATE OF merged_into_id ON global_contacts
  FOR EACH ROW WHEN (NEW.merged_into_id IS NOT NULL AND OLD.merged_into_id IS DISTINCT FROM NEW.merged_into_id)
  EXECUTE FUNCTION conv_trg_contact_merged();
--> statement-breakpoint
-- ── Backfill existing history ─────────────────────────────────────────────────────────
DO $$
DECLARE
  v_table text;
  r record;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['calls', 'twilio_openai_calls', 'plivo_calls', 'sip_calls', 'widget_call_sessions'] LOOP
    FOR r IN EXECUTE format('SELECT to_jsonb(t) AS j FROM %I t WHERE t.user_id IS NOT NULL ORDER BY t.created_at', v_table) LOOP
      BEGIN PERFORM conv_sync_call(v_table, r.j);
      EXCEPTION WHEN OTHERS THEN RAISE WARNING '[PLT-06] backfill % %: %', v_table, r.j ->> 'id', SQLERRM; END;
    END LOOP;
  END LOOP;
  FOR r IN SELECT to_jsonb(m) AS j FROM chat_messages m ORDER BY m.created_at, m.id LOOP
    BEGIN PERFORM conv_sync_chat_message(r.j);
    EXCEPTION WHEN OTHERS THEN RAISE WARNING '[PLT-06] backfill chat_messages %: %', r.j ->> 'id', SQLERRM; END;
  END LOOP;
END $$;
--> statement-breakpoint
SELECT conv_install_messaging_link();
--> statement-breakpoint
-- History is not "new": no unread badges, and finished threads start closed
-- (chats idle for a day, calls stuck in a live state for 6 hours).
UPDATE conversations SET unread_count = 0;
--> statement-breakpoint
UPDATE conversations SET status = 'closed', closed_at = coalesce(closed_at, last_message_at)
WHERE status <> 'closed'
  AND ((channel = 'call' AND last_message_at < now() - interval '6 hours')
    OR (channel <> 'call' AND last_message_at < now() - interval '1 day'));
