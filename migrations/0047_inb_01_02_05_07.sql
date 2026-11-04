CREATE TABLE "lead_assignments" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"lead_id" varchar NOT NULL,
	"rep_id" varchar,
	"rule_id" varchar,
	"reason" text NOT NULL,
	"detail" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "lead_response_attempts" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" varchar NOT NULL,
	"user_id" varchar NOT NULL,
	"lead_id" varchar NOT NULL,
	"channel" text NOT NULL,
	"outcome" text NOT NULL,
	"detail" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "lead_response_runs" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"lead_id" varchar NOT NULL,
	"flow" text NOT NULL,
	"channels" text[] NOT NULL,
	"step" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"due_at" timestamp NOT NULL,
	"retries" integer DEFAULT 0 NOT NULL,
	"call_id" varchar,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "lead_response_runs_lead_id_unique" UNIQUE("lead_id")
);
--> statement-breakpoint
CREATE TABLE "lead_routing_rules" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"name" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"match" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"strategy" text DEFAULT 'round_robin' NOT NULL,
	"rep_ids" text[] DEFAULT '{}'::text[] NOT NULL,
	"cursor" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "lead_sources" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"token" text NOT NULL,
	"source_label" text NOT NULL,
	"field_mapping" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"form_config" jsonb,
	"allowed_origins" text[] DEFAULT '{}'::text[] NOT NULL,
	"captcha" jsonb,
	"enabled" boolean DEFAULT true NOT NULL,
	"received_count" integer DEFAULT 0 NOT NULL,
	"last_received_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "lead_sources_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "lead_touches" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"lead_id" varchar NOT NULL,
	"source_id" varchar,
	"source_label" text NOT NULL,
	"attribution" jsonb,
	"payload" jsonb,
	"is_new" boolean NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sales_reps" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"assignee_type" text NOT NULL,
	"assignee_id" varchar NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"away" boolean DEFAULT false NOT NULL,
	"languages" text[] DEFAULT '{}'::text[] NOT NULL,
	"countries" text[] DEFAULT '{}'::text[] NOT NULL,
	"products" text[] DEFAULT '{}'::text[] NOT NULL,
	"working_hours" jsonb,
	"max_open_leads" integer,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "source_id" varchar;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "source_label" text;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "attribution" jsonb;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "external_ref" text;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "conversation_id" varchar;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "language" text;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "country" text;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "product" text;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "deal_value" numeric(14, 2);--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "first_response_at" timestamp;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "first_response_channel" text;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "response_seconds" integer;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "assigned_rep_id" varchar;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "assigned_at" timestamp;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "contacted_at" timestamp;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "reassignments" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "lead_response_settings" jsonb;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "lead_routing_settings" jsonb;--> statement-breakpoint
ALTER TABLE "lead_assignments" ADD CONSTRAINT "lead_assignments_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_assignments" ADD CONSTRAINT "lead_assignments_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_response_attempts" ADD CONSTRAINT "lead_response_attempts_run_id_lead_response_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."lead_response_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_response_attempts" ADD CONSTRAINT "lead_response_attempts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_response_attempts" ADD CONSTRAINT "lead_response_attempts_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_response_runs" ADD CONSTRAINT "lead_response_runs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_response_runs" ADD CONSTRAINT "lead_response_runs_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_routing_rules" ADD CONSTRAINT "lead_routing_rules_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_sources" ADD CONSTRAINT "lead_sources_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_touches" ADD CONSTRAINT "lead_touches_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_touches" ADD CONSTRAINT "lead_touches_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_reps" ADD CONSTRAINT "sales_reps_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_lead_assignments_lead" ON "lead_assignments" USING btree ("lead_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_lead_response_attempts_lead" ON "lead_response_attempts" USING btree ("lead_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_lead_response_runs_due" ON "lead_response_runs" USING btree ("status","due_at");--> statement-breakpoint
CREATE INDEX "idx_lead_routing_rules_user" ON "lead_routing_rules" USING btree ("user_id","position");--> statement-breakpoint
CREATE INDEX "idx_lead_sources_user" ON "lead_sources" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_lead_touches_lead" ON "lead_touches" USING btree ("lead_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_sales_reps_person" ON "sales_reps" USING btree ("user_id","assignee_type","assignee_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_leads_external_ref" ON "leads" USING btree ("user_id","external_ref");--> statement-breakpoint
CREATE INDEX "idx_leads_assigned_rep" ON "leads" USING btree ("assigned_rep_id","contacted_at");--> statement-breakpoint
-- INB-02: existing website-chat leads become CRM leads, once (external_ref "chat_lead:<id>"), linked to their
-- chat transcript when it exists. The automation event trigger is paused meanwhile, so old leads do not start
-- automations; contact linking (PLT-05) runs as usual.
ALTER TABLE "leads" DISABLE TRIGGER "auto_event_leads";--> statement-breakpoint
INSERT INTO "leads" ("user_id", "source_type", "source_label", "first_name", "last_name", "phone", "email", "stage", "external_ref", "conversation_id", "attribution", "created_at", "updated_at")
SELECT b.user_id, 'chat', 'Website chat',
       nullif(split_part(btrim(coalesce(l.name, '')), ' ', 1), ''),
       nullif(btrim(substr(btrim(coalesce(l.name, '')), length(split_part(btrim(coalesce(l.name, '')), ' ', 1)) + 1)), ''),
       coalesce(l.phone, ''), l.email, 'new', 'chat_lead:' || l.id,
       (SELECT c.id FROM conversations c WHERE c.user_id = b.user_id AND c.source_type = 'chat_session' AND c.source_id = b.id || ':' || l.session_id LIMIT 1),
       jsonb_build_object('chatbotId', b.id, 'chatbotName', b.name, 'migrated', true),
       l.created_at AT TIME ZONE 'UTC', l.created_at AT TIME ZONE 'UTC'
FROM "chat_leads" l JOIN "chat_chatbots" b ON b.id = l.chatbot_id
WHERE b.user_id IS NOT NULL
ON CONFLICT ("user_id", "external_ref") DO NOTHING;--> statement-breakpoint
ALTER TABLE "leads" ENABLE TRIGGER "auto_event_leads";
