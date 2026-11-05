CREATE TABLE "ai_employees" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"name" text NOT NULL,
	"role" text,
	"department" text,
	"objectives" text,
	"instructions" text DEFAULT '' NOT NULL,
	"tone" text,
	"languages" text[] DEFAULT '{}'::text[] NOT NULL,
	"knowledge_ids" text[] DEFAULT '{}'::text[] NOT NULL,
	"tools" text[] DEFAULT '{}'::text[] NOT NULL,
	"channel_settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"agent_id" varchar,
	"chatbot_id" varchar,
	"incoming_agent_id" varchar,
	"status" text DEFAULT 'active' NOT NULL,
	"origin" text DEFAULT 'created' NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "campaign_replies" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"message_id" varchar NOT NULL,
	"conversation_id" varchar NOT NULL,
	"global_contact_id" varchar,
	"automation_id" varchar,
	"run_id" varchar,
	"channel" text NOT NULL,
	"intent" text,
	"confidence" integer,
	"auto_reply" boolean DEFAULT false NOT NULL,
	"summary" text,
	"lead_id" varchar,
	"actions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"error" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"processed_at" timestamp
);
--> statement-breakpoint
CREATE TABLE "crm_links" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"connection_id" varchar NOT NULL,
	"local_type" text NOT NULL,
	"local_id" varchar NOT NULL,
	"remote_type" text NOT NULL,
	"remote_id" text NOT NULL,
	"pushed_hash" text,
	"remote_updated_at" timestamp,
	"synced_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "crm_sync_states" (
	"connection_id" varchar PRIMARY KEY NOT NULL,
	"user_id" varchar NOT NULL,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"pull_cursor" timestamp,
	"activity_cursor" timestamp,
	"last_push_at" timestamp,
	"last_pull_at" timestamp,
	"last_error" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "reply_settings" jsonb;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "retention_settings" jsonb;--> statement-breakpoint
ALTER TABLE "ai_employees" ADD CONSTRAINT "ai_employees_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_employees" ADD CONSTRAINT "ai_employees_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_employees" ADD CONSTRAINT "ai_employees_chatbot_id_chat_chatbots_id_fk" FOREIGN KEY ("chatbot_id") REFERENCES "public"."chat_chatbots"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_employees" ADD CONSTRAINT "ai_employees_incoming_agent_id_incoming_agents_id_fk" FOREIGN KEY ("incoming_agent_id") REFERENCES "public"."incoming_agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_replies" ADD CONSTRAINT "campaign_replies_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_replies" ADD CONSTRAINT "campaign_replies_message_id_conversation_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."conversation_messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_replies" ADD CONSTRAINT "campaign_replies_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_replies" ADD CONSTRAINT "campaign_replies_global_contact_id_global_contacts_id_fk" FOREIGN KEY ("global_contact_id") REFERENCES "public"."global_contacts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_replies" ADD CONSTRAINT "campaign_replies_automation_id_automations_id_fk" FOREIGN KEY ("automation_id") REFERENCES "public"."automations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_replies" ADD CONSTRAINT "campaign_replies_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_links" ADD CONSTRAINT "crm_links_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_links" ADD CONSTRAINT "crm_links_connection_id_integration_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."integration_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_sync_states" ADD CONSTRAINT "crm_sync_states_connection_id_integration_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."integration_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_sync_states" ADD CONSTRAINT "crm_sync_states_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_ai_employees_user" ON "ai_employees" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_ai_employees_agent" ON "ai_employees" USING btree ("agent_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_ai_employees_chatbot" ON "ai_employees" USING btree ("chatbot_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_ai_employees_incoming" ON "ai_employees" USING btree ("incoming_agent_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_campaign_replies_message" ON "campaign_replies" USING btree ("message_id");--> statement-breakpoint
CREATE INDEX "idx_campaign_replies_user" ON "campaign_replies" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_campaign_replies_pending" ON "campaign_replies" USING btree ("status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_crm_links_local" ON "crm_links" USING btree ("connection_id","local_type","local_id","remote_type");--> statement-breakpoint
CREATE INDEX "idx_crm_links_remote" ON "crm_links" USING btree ("connection_id","remote_type","remote_id");--> statement-breakpoint
CREATE INDEX "idx_calls_agent_created" ON "calls" USING btree ("agent_id","created_at");--> statement-breakpoint
-- AGT-01: every existing voice agent, legacy incoming agent and chatbot becomes an AI employee (its old id kept on
-- the employee). Instructions are taken as they are; nothing is rewritten on the channel rows.
INSERT INTO "ai_employees" ("user_id", "name", "instructions", "languages", "channel_settings", "agent_id", "status", "origin", "created_at")
SELECT a."user_id", a."name", coalesce(a."system_prompt", ''),
       CASE WHEN coalesce(a."language", '') = '' THEN '{}'::text[] ELSE ARRAY[a."language"] END,
       jsonb_build_object('phone', jsonb_build_object('enabled', true)), a."id",
       CASE WHEN a."is_active" IS FALSE THEN 'paused' ELSE 'active' END, 'migrated', coalesce(a."created_at", now())
FROM "agents" a
WHERE NOT EXISTS (SELECT 1 FROM "ai_employees" e WHERE e."agent_id" = a."id");
--> statement-breakpoint
INSERT INTO "ai_employees" ("user_id", "name", "instructions", "languages", "channel_settings", "incoming_agent_id", "status", "origin", "created_at")
SELECT i."user_id", i."name", coalesce(i."system_prompt", ''),
       CASE WHEN coalesce(i."language", '') = '' THEN '{}'::text[] ELSE ARRAY[i."language"] END,
       jsonb_build_object('phone', jsonb_build_object('enabled', true)), i."id",
       CASE WHEN i."is_active" IS FALSE THEN 'paused' ELSE 'active' END, 'migrated', coalesce(i."created_at", now())
FROM "incoming_agents" i
WHERE NOT EXISTS (SELECT 1 FROM "ai_employees" e WHERE e."incoming_agent_id" = i."id");
--> statement-breakpoint
INSERT INTO "ai_employees" ("user_id", "name", "instructions", "knowledge_ids", "tools", "channel_settings", "chatbot_id", "status", "origin", "created_at")
SELECT c."user_id", c."name", coalesce(c."system_prompt", ''),
       coalesce((SELECT array_agg(k."knowledge_id" ORDER BY k."knowledge_id") FROM "chat_chatbot_knowledge" k WHERE k."chatbot_id" = c."id"), '{}'::text[]),
       coalesce((SELECT array_agg(t) FROM "chat_chatbot_settings" s, jsonb_array_elements_text(CASE WHEN jsonb_typeof(s."tools") = 'array' THEN s."tools" ELSE '[]'::jsonb END) t
                 WHERE s."chatbot_id" = c."id"), '{}'::text[]),
       jsonb_build_object('web_chat', jsonb_build_object('enabled', true)), c."id",
       CASE WHEN c."status" IS FALSE THEN 'paused' ELSE 'active' END, 'migrated', coalesce(c."created_at" AT TIME ZONE 'UTC', now())
FROM "chat_chatbots" c
WHERE NOT EXISTS (SELECT 1 FROM "ai_employees" e WHERE e."chatbot_id" = c."id");
