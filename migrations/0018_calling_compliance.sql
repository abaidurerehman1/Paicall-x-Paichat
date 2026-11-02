CREATE TABLE "call_attempts" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"match_key" text NOT NULL,
	"purpose" text NOT NULL,
	"campaign_id" varchar,
	"contact_id" varchar,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "call_compliance_events" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"phone" text NOT NULL,
	"decision" text NOT NULL,
	"reason" text NOT NULL,
	"detail" text,
	"purpose" text NOT NULL,
	"campaign_id" varchar,
	"contact_id" varchar,
	"retry_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "calling_country_rules" (
	"country" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"days" integer[] NOT NULL,
	"start_time" text NOT NULL,
	"end_time" text NOT NULL,
	"holidays" text[] DEFAULT '{}'::text[] NOT NULL,
	"notes" text,
	"legal_reviewed" boolean DEFAULT false NOT NULL,
	"reviewed_by" text,
	"reviewed_at" timestamp,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "dnc_entries" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar,
	"phone" text NOT NULL,
	"match_key" text NOT NULL,
	"source" text NOT NULL,
	"reason" text,
	"source_ref" text,
	"created_by_user_id" varchar,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "contacts" ADD COLUMN "next_call_at" timestamp;--> statement-breakpoint
ALTER TABLE "global_contacts" ADD COLUMN "timezone" text;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "calling_rules" jsonb;--> statement-breakpoint
ALTER TABLE "call_attempts" ADD CONSTRAINT "call_attempts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "call_compliance_events" ADD CONSTRAINT "call_compliance_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dnc_entries" ADD CONSTRAINT "dnc_entries_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_call_attempts_user_key" ON "call_attempts" USING btree ("user_id","match_key","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_call_compliance_events_user" ON "call_compliance_events" USING btree ("user_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_call_compliance_events_campaign" ON "call_compliance_events" USING btree ("campaign_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_dnc_entries_scope_key" ON "dnc_entries" USING btree (coalesce("user_id", ''),"match_key");--> statement-breakpoint
CREATE INDEX "idx_dnc_entries_user_created" ON "dnc_entries" USING btree ("user_id","created_at" DESC NULLS LAST);