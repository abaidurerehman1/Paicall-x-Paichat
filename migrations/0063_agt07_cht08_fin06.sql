CREATE TABLE "finance_sync_links" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"connection_id" varchar NOT NULL,
	"local_type" text NOT NULL,
	"local_id" varchar NOT NULL,
	"remote_id" text,
	"remote_url" text,
	"pushed_hash" text,
	"attachments" text[] DEFAULT '{}'::text[] NOT NULL,
	"last_error" text,
	"synced_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "finance_sync_states" (
	"connection_id" varchar PRIMARY KEY NOT NULL,
	"user_id" varchar NOT NULL,
	"provider" text NOT NULL,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"last_push_at" timestamp,
	"last_run_at" timestamp,
	"last_error" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "agents" ADD COLUMN "language_voices" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "chat_chatbot_settings" ADD COLUMN "widget" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD COLUMN "attachments" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "pronunciations" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "pronunciation_dictionaries" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "finance_sync_links" ADD CONSTRAINT "finance_sync_links_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_sync_links" ADD CONSTRAINT "finance_sync_links_connection_id_integration_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."integration_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_sync_states" ADD CONSTRAINT "finance_sync_states_connection_id_integration_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."integration_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_sync_states" ADD CONSTRAINT "finance_sync_states_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_finance_sync_links_local" ON "finance_sync_links" USING btree ("connection_id","local_type","local_id");--> statement-breakpoint
CREATE INDEX "idx_finance_sync_links_user" ON "finance_sync_links" USING btree ("user_id","local_type","local_id");--> statement-breakpoint
-- CHT-08: a visitor's files reach the conversation (the 0054 function, with the message's attachments instead of none).
CREATE OR REPLACE FUNCTION conv_sync_chat_message(r jsonb) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  v_role text := r ->> 'role';
  v_kind text := coalesce(r -> 'sources' -> 0 ->> 'type', '');
  v_staff boolean := v_kind = 'staff';
  v_notice boolean := v_kind = 'handover';
  v_files jsonb := CASE WHEN jsonb_typeof(r -> 'attachments') = 'array' THEN r -> 'attachments' ELSE '[]'::jsonb END;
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
    CASE WHEN jsonb_array_length(v_files) > 0 THEN 'media' ELSE 'text' END, r ->> 'content', v_files, NULL, 'chat', NULL, NULL, NULL,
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
