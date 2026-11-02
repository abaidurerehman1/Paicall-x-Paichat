-- CHT-04: human handover.
--   * The first staff message after a handover request stamps handover_events.answered_at
--     (any channel), which feeds the expected-wait estimate shown to the customer.
--   * Website chat: handover notices ("Connecting you to a team member…") are chat_messages with
--     sources [{"type":"handover"}]; in the conversation they are system messages, not AI replies
--     (conv_sync_chat_message from 0013, extended).
-- Safety: AFTER trigger that catches its own errors.

CREATE OR REPLACE FUNCTION handover_trg_answered() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    IF NEW.sender_type = 'staff' AND NEW.direction = 'outbound' THEN
      UPDATE handover_events SET answered_at = NEW.occurred_at
      WHERE conversation_id = NEW.conversation_id AND answered_at IS NULL AND ended_at IS NULL AND requested_at <= NEW.occurred_at;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING '[CHT-04] handover answered stamp failed: %', SQLERRM;
  END;
  RETURN NULL;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS handover_answered ON conversation_messages;
--> statement-breakpoint
CREATE TRIGGER handover_answered AFTER INSERT ON conversation_messages FOR EACH ROW EXECUTE FUNCTION handover_trg_answered();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION conv_sync_chat_message(r jsonb) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  v_role text := r ->> 'role';
  v_kind text := coalesce(r -> 'sources' -> 0 ->> 'type', '');
  v_staff boolean := v_kind = 'staff';
  v_notice boolean := v_kind = 'handover';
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
    CASE WHEN v_role = 'user' THEN 'contact' WHEN v_role = 'assistant' AND v_staff THEN 'staff'
         WHEN v_role = 'assistant' AND v_notice THEN 'system' WHEN v_role = 'assistant' THEN 'ai' ELSE 'system' END,
    CASE WHEN v_role = 'assistant' AND v_staff THEN r -> 'sources' -> 0 ->> 'senderId'
         WHEN v_role = 'assistant' AND NOT v_notice THEN r ->> 'chatbot_id' END,
    'text', r ->> 'content', '[]'::jsonb, NULL, 'chat', NULL, NULL, NULL,
    jsonb_strip_nulls(jsonb_build_object('sessionId', r ->> 'session_id',
      'senderName', CASE WHEN v_staff THEN r -> 'sources' -> 0 ->> 'name' END,
      'memberId', CASE WHEN v_staff THEN r -> 'sources' -> 0 ->> 'memberId' END,
      'handover', CASE WHEN v_notice THEN r -> 'sources' -> 0 ->> 'event' END)),
    'chat_message', r ->> 'id', v_at);
END $$;
