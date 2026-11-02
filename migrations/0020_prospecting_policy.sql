CREATE TABLE "prospect_blocked_domains" (
	"domain" text PRIMARY KEY NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "prospect_data_points" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"prospect_id" varchar NOT NULL,
	"field" text NOT NULL,
	"value" text NOT NULL,
	"source_key" text NOT NULL,
	"source_url" text,
	"captured_at" timestamp NOT NULL,
	"expires_at" timestamp
);
--> statement-breakpoint
CREATE TABLE "prospect_policy_approvals" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"role" text NOT NULL,
	"name" text NOT NULL,
	"matrix_version" text NOT NULL,
	"note" text,
	"approved_by_user_id" varchar,
	"approved_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "prospect_source_usage" (
	"source_key" text NOT NULL,
	"window" text NOT NULL,
	"window_start" timestamp NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "prospect_source_usage_source_key_window_window_start_pk" PRIMARY KEY("source_key","window","window_start")
);
--> statement-breakpoint
CREATE TABLE "prospect_sources" (
	"key" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"category" text NOT NULL,
	"status" text DEFAULT 'under_review' NOT NULL,
	"access_method" text,
	"industries" text[] DEFAULT '{}'::text[] NOT NULL,
	"regions" text[] DEFAULT '{}'::text[] NOT NULL,
	"domains" text[] DEFAULT '{}'::text[] NOT NULL,
	"terms_url" text,
	"terms_checked_at" date,
	"robots_note" text,
	"conditions" text,
	"field_retention" jsonb DEFAULT '{"*": null}'::jsonb NOT NULL,
	"rate_per_minute" integer,
	"rate_per_day" integer,
	"personal_data" boolean DEFAULT false NOT NULL,
	"notes" text,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "prospect_suppressions" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar,
	"kind" text NOT NULL,
	"value_hash" text NOT NULL,
	"hint" text NOT NULL,
	"source" text NOT NULL,
	"reason" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "prospects" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"kind" text DEFAULT 'company' NOT NULL,
	"display_name" text NOT NULL,
	"source_key" text NOT NULL,
	"source_url" text,
	"source_record_id" text,
	"captured_at" timestamp NOT NULL,
	"status" text DEFAULT 'new' NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "prospect_data_points" ADD CONSTRAINT "prospect_data_points_prospect_id_prospects_id_fk" FOREIGN KEY ("prospect_id") REFERENCES "public"."prospects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prospect_data_points" ADD CONSTRAINT "prospect_data_points_source_key_prospect_sources_key_fk" FOREIGN KEY ("source_key") REFERENCES "public"."prospect_sources"("key") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prospect_suppressions" ADD CONSTRAINT "prospect_suppressions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prospects" ADD CONSTRAINT "prospects_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prospects" ADD CONSTRAINT "prospects_source_key_prospect_sources_key_fk" FOREIGN KEY ("source_key") REFERENCES "public"."prospect_sources"("key") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_prospect_data_points_prospect" ON "prospect_data_points" USING btree ("prospect_id");--> statement-breakpoint
CREATE INDEX "idx_prospect_data_points_expires" ON "prospect_data_points" USING btree ("expires_at") WHERE expires_at IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_prospect_suppressions_scope" ON "prospect_suppressions" USING btree (coalesce("user_id", ''),"kind","value_hash");--> statement-breakpoint
CREATE INDEX "idx_prospect_suppressions_hash" ON "prospect_suppressions" USING btree ("kind","value_hash");--> statement-breakpoint
CREATE INDEX "idx_prospects_user_created" ON "prospects" USING btree ("user_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "uq_prospects_source_record" ON "prospects" USING btree ("user_id","source_key","source_record_id") WHERE source_record_id IS NOT NULL;