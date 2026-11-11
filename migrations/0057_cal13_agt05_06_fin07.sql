CREATE TABLE "agent_test_runs" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"agent_id" varchar NOT NULL,
	"agent_version" integer,
	"scenario_key" text NOT NULL,
	"scenario_name" text NOT NULL,
	"trigger" text DEFAULT 'manual' NOT NULL,
	"status" text DEFAULT 'running' NOT NULL,
	"checks" jsonb,
	"summary" text,
	"transcript" jsonb,
	"tool_calls" jsonb,
	"error" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"finished_at" timestamp
);
--> statement-breakpoint
CREATE TABLE "agent_test_scenarios" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"name" text NOT NULL,
	"persona" text NOT NULL,
	"opening" text,
	"expectations" text[] NOT NULL,
	"expected_tools" text[] DEFAULT '{}'::text[] NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "agent_test_settings" (
	"agent_id" varchar PRIMARY KEY NOT NULL,
	"user_id" varchar NOT NULL,
	"auto_run" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "number_health" (
	"user_id" varchar NOT NULL,
	"phone" text NOT NULL,
	"dialed" integer DEFAULT 0 NOT NULL,
	"answered" integer DEFAULT 0 NOT NULL,
	"average_rate" numeric(5, 4),
	"flagged" boolean DEFAULT false NOT NULL,
	"reason" text,
	"flagged_at" timestamp,
	"cleared_at" timestamp,
	"checked_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "number_health_user_id_phone_pk" PRIMARY KEY("user_id","phone")
);
--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "number_pool" jsonb;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "campaign_cost_settings" jsonb;--> statement-breakpoint
ALTER TABLE "agent_test_runs" ADD CONSTRAINT "agent_test_runs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_test_runs" ADD CONSTRAINT "agent_test_runs_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_test_scenarios" ADD CONSTRAINT "agent_test_scenarios_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_test_settings" ADD CONSTRAINT "agent_test_settings_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_test_settings" ADD CONSTRAINT "agent_test_settings_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "number_health" ADD CONSTRAINT "number_health_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_agent_test_runs_agent" ON "agent_test_runs" USING btree ("agent_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_agent_test_scenarios_user" ON "agent_test_scenarios" USING btree ("user_id");