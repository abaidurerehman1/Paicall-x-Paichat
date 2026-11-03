CREATE TABLE "field_staff" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"name" text NOT NULL,
	"role" text DEFAULT 'cleaner' NOT NULL,
	"phone" text,
	"channel" text DEFAULT 'whatsapp' NOT NULL,
	"email" text,
	"languages" text[] DEFAULT '{}'::text[] NOT NULL,
	"skills" text[] DEFAULT '{}'::text[] NOT NULL,
	"areas" text[] DEFAULT '{}'::text[] NOT NULL,
	"working_hours" jsonb,
	"cost_rate" numeric(12, 2),
	"cost_unit" text,
	"notes" text,
	"archived_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "chk_field_staff_channel" CHECK (channel IN ('whatsapp', 'sms'))
);
--> statement-breakpoint
CREATE TABLE "staff_leave" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"staff_id" varchar NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"reason" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "chk_staff_leave_range" CHECK (ends_on >= starts_on)
);
--> statement-breakpoint
CREATE TABLE "task_dispatches" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"task_id" varchar NOT NULL,
	"staff_id" varchar NOT NULL,
	"channel" text NOT NULL,
	"to_address" text NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp NOT NULL,
	"status" text NOT NULL,
	"message_id" varchar,
	"awaiting" text,
	"error" text,
	"sent_at" timestamp,
	"confirmed_at" timestamp,
	"last_reply_at" timestamp,
	"reminded_at" timestamp,
	"escalated_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "tasks" DROP CONSTRAINT "chk_tasks_assignee";--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "task_dispatch" jsonb;--> statement-breakpoint
ALTER TABLE "field_staff" ADD CONSTRAINT "field_staff_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_leave" ADD CONSTRAINT "staff_leave_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_leave" ADD CONSTRAINT "staff_leave_staff_id_field_staff_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."field_staff"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_dispatches" ADD CONSTRAINT "task_dispatches_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_dispatches" ADD CONSTRAINT "task_dispatches_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_dispatches" ADD CONSTRAINT "task_dispatches_staff_id_field_staff_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."field_staff"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_field_staff_user" ON "field_staff" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_field_staff_phone" ON "field_staff" USING btree ("user_id","phone") WHERE archived_at IS NULL AND phone IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_staff_leave_staff" ON "staff_leave" USING btree ("staff_id","starts_on");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_task_dispatches_token" ON "task_dispatches" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "idx_task_dispatches_task" ON "task_dispatches" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "idx_task_dispatches_staff" ON "task_dispatches" USING btree ("staff_id","status");--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "chk_tasks_assignee" CHECK ((assignee_type IS NULL) = (assignee_id IS NULL) AND (assignee_type IS NULL OR assignee_type IN ('user', 'team_member', 'staff')));