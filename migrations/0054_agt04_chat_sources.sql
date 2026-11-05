-- AGT-04: website chat answers keep their sources in the Inbox. Same function as 0015 (CHT-04), plus the names of the
-- knowledge documents an AI answer used (chat_messages.sources → conversation_messages.metadata.sources).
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
      'handover', CASE WHEN v_notice THEN r -> 'sources' -> 0 ->> 'event' END,
      -- AGT-04: the knowledge documents the AI answer came from.
      'sources', CASE WHEN v_role = 'assistant' AND NOT v_staff AND NOT v_notice THEN (
        SELECT jsonb_agg(DISTINCT s ->> 'file_name') FROM jsonb_array_elements(CASE WHEN jsonb_typeof(r -> 'sources') = 'array' THEN r -> 'sources' ELSE '[]'::jsonb END) s
        WHERE coalesce(s ->> 'file_name', '') <> '') END)),
    'chat_message', r ->> 'id', v_at);
END $$;
