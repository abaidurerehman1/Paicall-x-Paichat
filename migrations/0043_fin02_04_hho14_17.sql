CREATE TABLE "finance_documents" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"source" text NOT NULL,
	"sender" text,
	"file" jsonb NOT NULL,
	"status" text DEFAULT 'processing' NOT NULL,
	"extracted" jsonb,
	"confidence" real,
	"issues" text[] DEFAULT '{}'::text[] NOT NULL,
	"supplier_id" varchar,
	"ticket_id" varchar,
	"expense_id" varchar,
	"record_id" varchar,
	"error" text,
	"reviewed_by" varchar,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "finance_scheduled_sends" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"kind" text NOT NULL,
	"ref" text DEFAULT '' NOT NULL,
	"period" text NOT NULL,
	"result" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "lock_access_codes" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"lock_id" varchar NOT NULL,
	"kind" text NOT NULL,
	"reservation_id" varchar,
	"ticket_id" varchar,
	"supplier_request_id" varchar,
	"label" text NOT NULL,
	"code_enc" text NOT NULL,
	"external_code_id" text,
	"starts_at" timestamp NOT NULL,
	"ends_at" timestamp NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"error" text,
	"revoked_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "lock_events" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lock_id" varchar NOT NULL,
	"user_id" varchar NOT NULL,
	"type" text NOT NULL,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "smart_locks" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"property_id" varchar NOT NULL,
	"provider" text NOT NULL,
	"name" text NOT NULL,
	"external_id" text,
	"credentials_enc" text,
	"battery_level" integer,
	"online" boolean DEFAULT true NOT NULL,
	"battery_task_id" varchar,
	"last_event_at" timestamp,
	"archived_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "property_owners" ADD COLUMN "portal_token_hash" text;--> statement-breakpoint
ALTER TABLE "property_owners" ADD COLUMN "portal_link_created_at" timestamp;--> statement-breakpoint
ALTER TABLE "property_owners" ADD COLUMN "portal_last_seen_at" timestamp;--> statement-breakpoint
ALTER TABLE "property_owners" ADD COLUMN "statement_email" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "finance_inbox_token" text;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "finance_report_schedule" jsonb;--> statement-breakpoint
ALTER TABLE "finance_documents" ADD CONSTRAINT "finance_documents_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_documents" ADD CONSTRAINT "finance_documents_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_documents" ADD CONSTRAINT "finance_documents_ticket_id_maintenance_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."maintenance_tickets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_documents" ADD CONSTRAINT "finance_documents_expense_id_finance_records_id_fk" FOREIGN KEY ("expense_id") REFERENCES "public"."finance_records"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_documents" ADD CONSTRAINT "finance_documents_record_id_finance_records_id_fk" FOREIGN KEY ("record_id") REFERENCES "public"."finance_records"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_scheduled_sends" ADD CONSTRAINT "finance_scheduled_sends_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lock_access_codes" ADD CONSTRAINT "lock_access_codes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lock_access_codes" ADD CONSTRAINT "lock_access_codes_lock_id_smart_locks_id_fk" FOREIGN KEY ("lock_id") REFERENCES "public"."smart_locks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lock_access_codes" ADD CONSTRAINT "lock_access_codes_reservation_id_reservations_id_fk" FOREIGN KEY ("reservation_id") REFERENCES "public"."reservations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lock_access_codes" ADD CONSTRAINT "lock_access_codes_ticket_id_maintenance_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."maintenance_tickets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lock_events" ADD CONSTRAINT "lock_events_lock_id_smart_locks_id_fk" FOREIGN KEY ("lock_id") REFERENCES "public"."smart_locks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lock_events" ADD CONSTRAINT "lock_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "smart_locks" ADD CONSTRAINT "smart_locks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "smart_locks" ADD CONSTRAINT "smart_locks_property_id_properties_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_finance_documents_user_status" ON "finance_documents" USING btree ("user_id","status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_finance_scheduled_sends" ON "finance_scheduled_sends" USING btree ("user_id","kind","ref","period");--> statement-breakpoint
CREATE INDEX "idx_lock_access_codes_lock" ON "lock_access_codes" USING btree ("lock_id","status");--> statement-breakpoint
CREATE INDEX "idx_lock_access_codes_reservation" ON "lock_access_codes" USING btree ("reservation_id");--> statement-breakpoint
CREATE INDEX "idx_lock_access_codes_ticket" ON "lock_access_codes" USING btree ("ticket_id");--> statement-breakpoint
CREATE INDEX "idx_lock_events_lock" ON "lock_events" USING btree ("lock_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_smart_locks_property" ON "smart_locks" USING btree ("property_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_finance_records_booking_revenue" ON "finance_records" USING btree ("reservation_id") WHERE type = 'revenue' AND status = 'recorded' AND category = 'booking_income';--> statement-breakpoint
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_finance_inbox_token_unique" UNIQUE("finance_inbox_token");