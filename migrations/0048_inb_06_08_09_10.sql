CREATE TABLE "appointment_reminders" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"appointment_id" varchar NOT NULL,
	"kind" text NOT NULL,
	"due_at" timestamp NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"channel" text,
	"detail" text,
	"sent_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "lead_alerts" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"lead_id" varchar NOT NULL,
	"rule" text NOT NULL,
	"day" text NOT NULL,
	"rep_id" varchar,
	"summary" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "calendar_connection_id" varchar;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "calendar_event_id" text;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "calendar_synced_at" timestamp;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "calendar_error" text;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "manage_token" text;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "qualification" jsonb;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "qualification_status" text;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "qualification_score" integer;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "qualification_checked_at" timestamp;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "lost_reason" text;--> statement-breakpoint
ALTER TABLE "notification_deliveries" ADD COLUMN "recipient_email" text;--> statement-breakpoint
ALTER TABLE "notification_deliveries" ADD COLUMN "recipient_phone" text;--> statement-breakpoint
ALTER TABLE "notification_deliveries" ADD COLUMN "recipient_member_key" text;--> statement-breakpoint
ALTER TABLE "sales_reps" ADD COLUMN "alert_settings" jsonb;--> statement-breakpoint
ALTER TABLE "sales_reps" ADD COLUMN "calendar_connection_id" varchar;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "lead_qualification_settings" jsonb;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "lead_alert_settings" jsonb;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "scheduling_settings" jsonb;--> statement-breakpoint
ALTER TABLE "appointment_reminders" ADD CONSTRAINT "appointment_reminders_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appointment_reminders" ADD CONSTRAINT "appointment_reminders_appointment_id_appointments_id_fk" FOREIGN KEY ("appointment_id") REFERENCES "public"."appointments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_alerts" ADD CONSTRAINT "lead_alerts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_alerts" ADD CONSTRAINT "lead_alerts_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_appointment_reminders_kind" ON "appointment_reminders" USING btree ("appointment_id","kind");--> statement-breakpoint
CREATE INDEX "idx_appointment_reminders_due" ON "appointment_reminders" USING btree ("status","due_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_lead_alerts_rule_day" ON "lead_alerts" USING btree ("lead_id","rule","day");--> statement-breakpoint
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_manage_token_unique" UNIQUE("manage_token");