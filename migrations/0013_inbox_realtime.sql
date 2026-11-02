-- CHT-05: realtime inbox.
--   * Every change to a conversation or its messages is announced with pg_notify('inbox_events'):
--     each app instance LISTENs and pushes it to the open inboxes of that account
--     (server/inbox/realtime.ts). Payload: {"u": user_id, "c": conversation_id, "m": message_id, "k": kind}.
--   * A new customer message wakes a snoozed conversation.
--   * Website chat: staff replies are chat_messages with sources [{"type":"staff"}]; they count as
--     staff, not AI, in the conversation (conv_sync_chat_message from 0007, extended).
-- Safety: AFTER triggers that catch their own errors; NOTIFY is delivered on commit only.

CREATE OR REPLACE FUNCTION inbox_trg_message() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    IF TG_OP = 'INSERT' AND NEW.direction = 'inbound' THEN
      UPDATE conversations SET snoozed_until = NULL WHERE id = NEW.conversation_id AND snoozed_until IS NOT NULL;
    END IF;
    PERFORM pg_notify('inbox_events', json_build_object(
      'u', NEW.user_id, 'c', NEW.conversation_id, 'm', NEW.id,
      'k', CASE WHEN TG_OP = 'INSERT' THEN 'message' ELSE 'message_update' END)::text);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING '[CHT-05] inbox notify failed: %', SQLERRM;
  END;
  RETURN NULL;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS inbox_notify_messages ON conversation_messages;
--> statement-breakpoint
CREATE TRIGGER inbox_notify_messages AFTER INSERT OR UPDATE ON conversation_messages FOR EACH ROW EXECUTE FUNCTION inbox_trg_message();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION inbox_trg_conversation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    -- Message inserts already announce themselves; here only changes people make
    -- (status, assignee, handling, snooze, read) and new conversations.
    IF TG_OP = 'INSERT'
       OR OLD.status IS DISTINCT FROM NEW.status OR OLD.assignee_id IS DISTINCT FROM NEW.assignee_id
       OR OLD.handled_by IS DISTINCT FROM NEW.handled_by OR OLD.snoozed_until IS DISTINCT FROM NEW.snoozed_until
       OR OLD.unread_count IS DISTINCT FROM NEW.unread_count OR OLD.global_contact_id IS DISTINCT FROM NEW.global_contact_id THEN
      PERFORM pg_notify('inbox_events', json_build_object('u', NEW.user_id, 'c', NEW.id, 'k', 'conversation')::text);
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING '[CHT-05] inbox notify failed: %', SQLERRM;
  END;
  RETURN NULL;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS inbox_notify_conversations ON conversations;
--> statement-breakpoint
CREATE TRIGGER inbox_notify_conversations AFTER INSERT OR UPDATE ON conversations FOR EACH ROW EXECUTE FUNCTION inbox_trg_conversation();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION conv_sync_chat_message(r jsonb) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  v_role text := r ->> 'role';
  v_staff boolean := coalesce(r -> 'sources', '[]'::jsonb) @> '[{"type": "staff"}]'::jsonb;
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
    CASE WHEN v_role = 'user' THEN 'contact' WHEN v_role = 'assistant' AND v_staff THEN 'staff' WHEN v_role = 'assistant' THEN 'ai' ELSE 'system' END,
    CASE WHEN v_role = 'assistant' AND v_staff THEN r -> 'sources' -> 0 ->> 'senderId' WHEN v_role = 'assistant' THEN r ->> 'chatbot_id' END,
    'text', r ->> 'content', '[]'::jsonb, NULL, 'chat', NULL, NULL, NULL,
    jsonb_strip_nulls(jsonb_build_object('sessionId', r ->> 'session_id',
      'senderName', CASE WHEN v_staff THEN r -> 'sources' -> 0 ->> 'name' END,
      'memberId', CASE WHEN v_staff THEN r -> 'sources' -> 0 ->> 'memberId' END)),
    'chat_message', r ->> 'id', v_at);
END $$;
