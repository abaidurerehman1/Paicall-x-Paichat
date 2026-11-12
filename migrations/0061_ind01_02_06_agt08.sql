CREATE TABLE "custom_field_defs" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"entity" text NOT NULL,
	"key" text NOT NULL,
	"label" text NOT NULL,
	"label_ar" text,
	"type" text NOT NULL,
	"options" text[] DEFAULT '{}'::text[] NOT NULL,
	"currency" text,
	"required" boolean DEFAULT false NOT NULL,
	"ai_visible" boolean DEFAULT true NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "industry_pack_installs" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"pack_key" text NOT NULL,
	"language" text NOT NULL,
	"created" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"tests" jsonb,
	"installed_at" timestamp DEFAULT now() NOT NULL,
	"tested_at" timestamp
);
--> statement-breakpoint
CREATE TABLE "pipelines" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"name" text NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "usage_events" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"kind" text NOT NULL,
	"quantity" numeric(14, 3) NOT NULL,
	"credits" integer DEFAULT 0 NOT NULL,
	"overage" boolean DEFAULT false NOT NULL,
	"ref" text,
	"meta" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "lead_stages" ADD COLUMN "pipeline_id" varchar;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "pipeline_id" varchar;--> statement-breakpoint
ALTER TABLE "maintenance_tickets" ADD COLUMN "custom_fields" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "plans" ADD COLUMN "usage_limits" jsonb;--> statement-breakpoint
ALTER TABLE "properties" ADD COLUMN "custom_fields" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "custom_fields" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "onboarding" jsonb;--> statement-breakpoint
ALTER TABLE "custom_field_defs" ADD CONSTRAINT "custom_field_defs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "industry_pack_installs" ADD CONSTRAINT "industry_pack_installs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pipelines" ADD CONSTRAINT "pipelines_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usage_events" ADD CONSTRAINT "usage_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_custom_field_defs_key" ON "custom_field_defs" USING btree ("user_id","entity","key");--> statement-breakpoint
CREATE INDEX "idx_industry_pack_installs_user" ON "industry_pack_installs" USING btree ("user_id","installed_at");--> statement-breakpoint
CREATE INDEX "idx_pipelines_user" ON "pipelines" USING btree ("user_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_pipelines_default" ON "pipelines" USING btree ("user_id") WHERE is_default;--> statement-breakpoint
CREATE INDEX "idx_usage_events_user_kind" ON "usage_events" USING btree ("user_id","kind","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_usage_events_ref" ON "usage_events" USING btree ("user_id","kind","ref") WHERE ref IS NOT NULL;--> statement-breakpoint
ALTER TABLE "lead_stages" ADD CONSTRAINT "lead_stages_pipeline_id_pipelines_id_fk" FOREIGN KEY ("pipeline_id") REFERENCES "public"."pipelines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_pipeline_id_pipelines_id_fk" FOREIGN KEY ("pipeline_id") REFERENCES "public"."pipelines"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
-- IND-02: every account with stages gets a default pipeline holding its current stages and leads (nothing changes for them).
INSERT INTO pipelines (user_id, name, is_default, position)
SELECT DISTINCT s.user_id, 'Sales pipeline', true, 0 FROM lead_stages s
WHERE NOT EXISTS (SELECT 1 FROM pipelines p WHERE p.user_id = s.user_id AND p.is_default);
--> statement-breakpoint
UPDATE lead_stages s SET pipeline_id = p.id FROM pipelines p WHERE p.user_id = s.user_id AND p.is_default AND s.pipeline_id IS NULL;
--> statement-breakpoint
UPDATE leads l SET pipeline_id = p.id FROM pipelines p WHERE p.user_id = l.user_id AND p.is_default AND l.pipeline_id IS NULL;
