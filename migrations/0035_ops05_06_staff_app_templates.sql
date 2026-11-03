CREATE TABLE "staff_client_actions" (
	"client_id" varchar PRIMARY KEY NOT NULL,
	"staff_id" varchar NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "staff_push_subscriptions" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"staff_id" varchar NOT NULL,
	"endpoint" text NOT NULL,
	"p256dh" text NOT NULL,
	"auth" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"last_success_at" timestamp
);
--> statement-breakpoint
CREATE TABLE "task_schedules" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"template_id" varchar NOT NULL,
	"rrule" text NOT NULL,
	"starts_on" date NOT NULL,
	"scope" text NOT NULL,
	"property_ids" text[] DEFAULT '{}'::text[] NOT NULL,
	"contact_ids" text[] DEFAULT '{}'::text[] NOT NULL,
	"lead_days" integer DEFAULT 7 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"last_run_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "chk_task_schedules_scope" CHECK (scope IN ('all_properties', 'properties', 'contacts', 'none'))
);
--> statement-breakpoint
CREATE TABLE "task_templates" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"name" text NOT NULL,
	"type" text NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"priority" text DEFAULT 'normal' NOT NULL,
	"checklist" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"assignee_rule" text DEFAULT 'none' NOT NULL,
	"assignee_type" text,
	"assignee_id" varchar,
	"due_time" text DEFAULT '10:00' NOT NULL,
	"archived_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "chk_task_templates_rule" CHECK (assignee_rule IN ('none', 'fixed', 'best') AND (assignee_rule <> 'fixed' OR assignee_id IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "task_time_entries" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"task_id" varchar NOT NULL,
	"staff_id" varchar NOT NULL,
	"clock_in_at" timestamp NOT NULL,
	"clock_out_at" timestamp,
	"in_latitude" double precision,
	"in_longitude" double precision,
	"out_latitude" double precision,
	"out_longitude" double precision,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "field_staff" ADD COLUMN "app_token_hash" text;--> statement-breakpoint
ALTER TABLE "field_staff" ADD COLUMN "app_token_created_at" timestamp;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "template_id" varchar;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "schedule_id" varchar;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "occurrence_on" date;--> statement-breakpoint
ALTER TABLE "staff_client_actions" ADD CONSTRAINT "staff_client_actions_staff_id_field_staff_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."field_staff"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_push_subscriptions" ADD CONSTRAINT "staff_push_subscriptions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_push_subscriptions" ADD CONSTRAINT "staff_push_subscriptions_staff_id_field_staff_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."field_staff"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_schedules" ADD CONSTRAINT "task_schedules_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_schedules" ADD CONSTRAINT "task_schedules_template_id_task_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."task_templates"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_templates" ADD CONSTRAINT "task_templates_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_time_entries" ADD CONSTRAINT "task_time_entries_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_time_entries" ADD CONSTRAINT "task_time_entries_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_time_entries" ADD CONSTRAINT "task_time_entries_staff_id_field_staff_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."field_staff"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_staff_push_endpoint" ON "staff_push_subscriptions" USING btree ("endpoint");--> statement-breakpoint
CREATE INDEX "idx_staff_push_staff" ON "staff_push_subscriptions" USING btree ("staff_id");--> statement-breakpoint
CREATE INDEX "idx_task_schedules_user" ON "task_schedules" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_task_templates_user" ON "task_templates" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_task_time_entries_task" ON "task_time_entries" USING btree ("task_id","clock_in_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_task_time_entries_open" ON "task_time_entries" USING btree ("task_id","staff_id") WHERE clock_out_at IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_field_staff_app_token" ON "field_staff" USING btree ("app_token_hash") WHERE app_token_hash IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_tasks_schedule_occurrence" ON "tasks" USING btree ("schedule_id","occurrence_on",coalesce("property_id", ''),coalesce("contact_id", '')) WHERE schedule_id IS NOT NULL;