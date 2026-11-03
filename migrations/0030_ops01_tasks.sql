CREATE TABLE "task_events" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"task_id" varchar NOT NULL,
	"user_id" varchar NOT NULL,
	"kind" text NOT NULL,
	"from_status" text,
	"to_status" text,
	"message" text NOT NULL,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"actor_type" text NOT NULL,
	"actor_id" varchar,
	"actor_label" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tasks" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"number" integer NOT NULL,
	"type" text NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"status_reason" text,
	"priority" text DEFAULT 'normal' NOT NULL,
	"source" text NOT NULL,
	"assignee_type" text,
	"assignee_id" varchar,
	"due_at" timestamp,
	"started_at" timestamp,
	"completed_at" timestamp,
	"property_id" varchar,
	"reservation_id" varchar,
	"ticket_id" varchar,
	"contact_id" varchar,
	"campaign_id" varchar,
	"location" text,
	"latitude" double precision,
	"longitude" double precision,
	"checklist" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"attachments" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_by_type" text NOT NULL,
	"created_by_id" varchar,
	"automation_run_id" varchar,
	"overdue_notified_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "chk_tasks_type" CHECK (type IN ('turnover', 'cleaning', 'maintenance', 'inspection', 'delivery', 'follow_up', 'call', 'meeting', 'support', 'general')),
	CONSTRAINT "chk_tasks_status" CHECK (status IN ('pending', 'accepted', 'in_progress', 'completed', 'delayed', 'blocked', 'cancelled')),
	CONSTRAINT "chk_tasks_priority" CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
	CONSTRAINT "chk_tasks_assignee" CHECK ((assignee_type IS NULL) = (assignee_id IS NULL) AND (assignee_type IS NULL OR assignee_type IN ('user', 'team_member')))
);
--> statement-breakpoint
ALTER TABLE "task_events" ADD CONSTRAINT "task_events_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_events" ADD CONSTRAINT "task_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_property_id_properties_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_reservation_id_reservations_id_fk" FOREIGN KEY ("reservation_id") REFERENCES "public"."reservations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_ticket_id_maintenance_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."maintenance_tickets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_contact_id_global_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."global_contacts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_task_events_task" ON "task_events" USING btree ("task_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_tasks_number" ON "tasks" USING btree ("user_id","number");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_tasks_turnover_reservation" ON "tasks" USING btree ("reservation_id") WHERE type = 'turnover' AND status <> 'cancelled';--> statement-breakpoint
CREATE INDEX "idx_tasks_user_status_due" ON "tasks" USING btree ("user_id","status","due_at");--> statement-breakpoint
CREATE INDEX "idx_tasks_assignee" ON "tasks" USING btree ("user_id","assignee_type","assignee_id");--> statement-breakpoint
CREATE INDEX "idx_tasks_property" ON "tasks" USING btree ("property_id");--> statement-breakpoint
CREATE INDEX "idx_tasks_reservation" ON "tasks" USING btree ("reservation_id");--> statement-breakpoint
CREATE INDEX "idx_tasks_ticket" ON "tasks" USING btree ("ticket_id");--> statement-breakpoint
CREATE INDEX "idx_tasks_contact" ON "tasks" USING btree ("contact_id");--> statement-breakpoint
CREATE INDEX "idx_tasks_campaign" ON "tasks" USING btree ("campaign_id");