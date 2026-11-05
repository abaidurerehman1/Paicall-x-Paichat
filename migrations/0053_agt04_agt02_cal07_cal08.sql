CREATE TABLE "ai_employee_versions" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"employee_id" varchar NOT NULL,
	"user_id" varchar NOT NULL,
	"version" integer NOT NULL,
	"snapshot" jsonb NOT NULL,
	"created_by" varchar,
	"note" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "call_outcomes" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"call_table" text NOT NULL,
	"call_id" varchar NOT NULL,
	"message_id" varchar,
	"campaign_id" varchar,
	"agent_id" varchar,
	"global_contact_id" varchar,
	"lead_id" varchar,
	"outcome" text,
	"source" text,
	"confidence" integer,
	"note" text,
	"summary" text,
	"actions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"wrapped_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "callbacks" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"global_contact_id" varchar,
	"lead_id" varchar,
	"agent_id" varchar,
	"phone" text NOT NULL,
	"timezone" text,
	"due_at" timestamp NOT NULL,
	"reason" text,
	"summary" text,
	"source_call_table" text,
	"source_call_id" varchar,
	"requested_at" timestamp DEFAULT now() NOT NULL,
	"requested_by" text DEFAULT 'agent' NOT NULL,
	"status" text DEFAULT 'scheduled' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"result_call_table" text,
	"result_call_id" varchar,
	"detail" text,
	"locked_until" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ai_employees" ADD COLUMN "playbook" jsonb;--> statement-breakpoint
ALTER TABLE "chat_knowledge_base" ADD COLUMN "kind" text DEFAULT 'document' NOT NULL;--> statement-breakpoint
ALTER TABLE "chat_knowledge_base" ADD COLUMN "structured" jsonb;--> statement-breakpoint
ALTER TABLE "chat_knowledge_base" ADD COLUMN "source_url" text;--> statement-breakpoint
ALTER TABLE "chat_knowledge_base" ADD COLUMN "refresh" text DEFAULT 'off' NOT NULL;--> statement-breakpoint
ALTER TABLE "chat_knowledge_base" ADD COLUMN "refreshed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "chat_knowledge_base" ADD COLUMN "content_hash" text;--> statement-breakpoint
ALTER TABLE "chat_knowledge_base" ADD COLUMN "legacy_voice_id" varchar;--> statement-breakpoint
ALTER TABLE "chat_knowledge_base" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "last_call_outcome" text;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "call_outcomes" jsonb;--> statement-breakpoint
ALTER TABLE "ai_employee_versions" ADD CONSTRAINT "ai_employee_versions_employee_id_ai_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."ai_employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_employee_versions" ADD CONSTRAINT "ai_employee_versions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "call_outcomes" ADD CONSTRAINT "call_outcomes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "call_outcomes" ADD CONSTRAINT "call_outcomes_message_id_conversation_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."conversation_messages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "call_outcomes" ADD CONSTRAINT "call_outcomes_global_contact_id_global_contacts_id_fk" FOREIGN KEY ("global_contact_id") REFERENCES "public"."global_contacts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "call_outcomes" ADD CONSTRAINT "call_outcomes_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "callbacks" ADD CONSTRAINT "callbacks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "callbacks" ADD CONSTRAINT "callbacks_global_contact_id_global_contacts_id_fk" FOREIGN KEY ("global_contact_id") REFERENCES "public"."global_contacts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "callbacks" ADD CONSTRAINT "callbacks_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "callbacks" ADD CONSTRAINT "callbacks_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_ai_employee_versions" ON "ai_employee_versions" USING btree ("employee_id","version");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_call_outcomes_call" ON "call_outcomes" USING btree ("call_table","call_id");--> statement-breakpoint
CREATE INDEX "idx_call_outcomes_user" ON "call_outcomes" USING btree ("user_id","outcome","created_at");--> statement-breakpoint
CREATE INDEX "idx_call_outcomes_campaign" ON "call_outcomes" USING btree ("campaign_id","outcome");--> statement-breakpoint
CREATE INDEX "idx_callbacks_due" ON "callbacks" USING btree ("status","due_at");--> statement-breakpoint
CREATE INDEX "idx_callbacks_user" ON "callbacks" USING btree ("user_id","due_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_callbacks_source_call" ON "callbacks" USING btree ("source_call_table","source_call_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_chat_knowledge_legacy_voice" ON "chat_knowledge_base" USING btree ("legacy_voice_id");--> statement-breakpoint
-- AGT-04: the voice library joins the shared one. Each knowledge_base row becomes a library item (legacy_voice_id
-- keeps the link, so agents' existing knowledge lists keep answering); its chunks and embeddings are copied
-- (same model, text-embedding-3-small at 1536 dimensions), so nothing is embedded again. Items without chunks but with
-- text are left "pending" and indexed by the library job; ElevenLabs-only files (no text here) stay in the old table.
INSERT INTO "chat_knowledge_base" ("user_id", "file_name", "file_type", "file_url", "source_content", "status", "kind", "source_url", "legacy_voice_id", "created_at", "updated_at")
SELECT kb."user_id", coalesce(nullif(kb."title", ''), 'Knowledge'), coalesce(kb."type", 'text'), kb."file_url", kb."content",
       CASE WHEN EXISTS (SELECT 1 FROM "knowledge_chunks" kc WHERE kc."knowledge_base_id" = kb."id" AND jsonb_typeof(kc."embedding") = 'array' AND jsonb_array_length(kc."embedding") = 1536)
            THEN 'ready' ELSE 'pending' END,
       CASE WHEN kb."type" = 'url' THEN 'website' WHEN kb."type" = 'text' THEN 'text' ELSE 'document' END,
       kb."url", kb."id", kb."created_at" AT TIME ZONE 'UTC', now()
FROM "knowledge_base" kb
WHERE (coalesce(kb."content", '') <> '' OR EXISTS (SELECT 1 FROM "knowledge_chunks" kc WHERE kc."knowledge_base_id" = kb."id"))
  AND NOT EXISTS (SELECT 1 FROM "chat_knowledge_base" c WHERE c."legacy_voice_id" = kb."id");
--> statement-breakpoint
INSERT INTO "chat_knowledge_chunks" ("knowledge_id", "user_id", "content", "chunk_index", "token_count", "embedding")
SELECT c."id", kc."user_id", kc."chunk_text", kc."chunk_index", kc."token_count", (kc."embedding")::text::vector
FROM "knowledge_chunks" kc JOIN "chat_knowledge_base" c ON c."legacy_voice_id" = kc."knowledge_base_id"
WHERE jsonb_typeof(kc."embedding") = 'array' AND jsonb_array_length(kc."embedding") = 1536
  AND NOT EXISTS (SELECT 1 FROM "chat_knowledge_chunks" x WHERE x."knowledge_id" = c."id");
