CREATE TABLE "contact_memories" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"global_contact_id" varchar NOT NULL,
	"summary" text NOT NULL,
	"last_channel" text,
	"last_message_at" timestamp,
	"message_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mailboxes" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"connection_id" varchar NOT NULL,
	"address" text NOT NULL,
	"display_name" text,
	"reply_mode" text DEFAULT 'draft' NOT NULL,
	"chatbot_id" varchar,
	"signature" text,
	"create_leads" boolean DEFAULT true NOT NULL,
	"source_id" varchar,
	"last_checked_at" timestamp,
	"last_error" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "message_files" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"path" text NOT NULL,
	"name" text NOT NULL,
	"mime" text NOT NULL,
	"size" integer NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "approval_policies" ADD COLUMN "daily_limit" integer;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "visitor_id" text;--> statement-breakpoint
ALTER TABLE "meta_lead_pages" ADD COLUMN "messaging_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "meta_lead_pages" ADD COLUMN "ig_account_id" text;--> statement-breakpoint
ALTER TABLE "meta_lead_pages" ADD COLUMN "ig_username" text;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "memory_settings" jsonb;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "social_settings" jsonb;--> statement-breakpoint
ALTER TABLE "contact_memories" ADD CONSTRAINT "contact_memories_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contact_memories" ADD CONSTRAINT "contact_memories_global_contact_id_global_contacts_id_fk" FOREIGN KEY ("global_contact_id") REFERENCES "public"."global_contacts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mailboxes" ADD CONSTRAINT "mailboxes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mailboxes" ADD CONSTRAINT "mailboxes_connection_id_integration_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."integration_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mailboxes" ADD CONSTRAINT "mailboxes_source_id_lead_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."lead_sources"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_files" ADD CONSTRAINT "message_files_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_contact_memories_contact" ON "contact_memories" USING btree ("user_id","global_contact_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_mailboxes_connection" ON "mailboxes" USING btree ("connection_id");--> statement-breakpoint
CREATE INDEX "idx_message_files_user" ON "message_files" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_conversations_visitor" ON "conversations" USING btree ("user_id","visitor_id");--> statement-breakpoint
CREATE INDEX "idx_meta_lead_pages_ig" ON "meta_lead_pages" USING btree ("ig_account_id");