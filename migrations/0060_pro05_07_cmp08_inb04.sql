CREATE TABLE "email_designs" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"name" text NOT NULL,
	"design" jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "prospect_meeting_offers" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"prospect_id" varchar,
	"contact_id" varchar NOT NULL,
	"conversation_id" varchar,
	"channel" text NOT NULL,
	"slots" jsonb NOT NULL,
	"duration_min" integer NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"appointment_id" varchar,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"expires_at" timestamp NOT NULL
);
--> statement-breakpoint
CREATE TABLE "prospect_research_findings" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job_id" varchar NOT NULL,
	"user_id" varchar NOT NULL,
	"prospect_id" varchar,
	"domain" text NOT NULL,
	"field" text NOT NULL,
	"value" text NOT NULL,
	"confidence" integer NOT NULL,
	"source_url" text NOT NULL,
	"quote" text,
	"status" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"decided_at" timestamp
);
--> statement-breakpoint
CREATE TABLE "prospect_research_jobs" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"search_id" varchar,
	"targets" jsonb NOT NULL,
	"min_confidence" integer DEFAULT 80 NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"progress" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"error" text,
	"started_at" timestamp,
	"finished_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "lead_sources" ADD COLUMN "secrets_enc" text;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "brand_kit" jsonb;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "prospect_reply_policy" jsonb;--> statement-breakpoint
ALTER TABLE "email_designs" ADD CONSTRAINT "email_designs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prospect_meeting_offers" ADD CONSTRAINT "prospect_meeting_offers_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prospect_meeting_offers" ADD CONSTRAINT "prospect_meeting_offers_prospect_id_prospects_id_fk" FOREIGN KEY ("prospect_id") REFERENCES "public"."prospects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prospect_research_findings" ADD CONSTRAINT "prospect_research_findings_job_id_prospect_research_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."prospect_research_jobs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prospect_research_findings" ADD CONSTRAINT "prospect_research_findings_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prospect_research_findings" ADD CONSTRAINT "prospect_research_findings_prospect_id_prospects_id_fk" FOREIGN KEY ("prospect_id") REFERENCES "public"."prospects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prospect_research_jobs" ADD CONSTRAINT "prospect_research_jobs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prospect_research_jobs" ADD CONSTRAINT "prospect_research_jobs_search_id_prospect_searches_id_fk" FOREIGN KEY ("search_id") REFERENCES "public"."prospect_searches"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_email_designs_user" ON "email_designs" USING btree ("user_id","updated_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_prospect_meeting_offers_contact" ON "prospect_meeting_offers" USING btree ("user_id","contact_id","status");--> statement-breakpoint
CREATE INDEX "idx_prospect_research_findings_job" ON "prospect_research_findings" USING btree ("job_id");--> statement-breakpoint
CREATE INDEX "idx_prospect_research_findings_review" ON "prospect_research_findings" USING btree ("user_id","status");--> statement-breakpoint
CREATE INDEX "idx_prospect_research_jobs_user" ON "prospect_research_jobs" USING btree ("user_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_prospect_research_jobs_status" ON "prospect_research_jobs" USING btree ("status");