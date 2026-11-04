CREATE TABLE "maintenance_quote_rounds" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"ticket_id" varchar NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"deadline_at" timestamp NOT NULL,
	"time_window" text,
	"closed_at" timestamp,
	"close_reason" text,
	"recommended_request_id" varchar,
	"recommendation_reason" text,
	"approval_request_id" varchar,
	"created_by_type" text DEFAULT 'system' NOT NULL,
	"created_by_id" varchar,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "maintenance_supplier_requests" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"ticket_id" varchar NOT NULL,
	"round_id" varchar,
	"supplier_id" varchar NOT NULL,
	"status" text DEFAULT 'sent' NOT NULL,
	"channel" text,
	"to_address" text,
	"token_hash" text NOT NULL,
	"error" text,
	"sent_at" timestamp,
	"reminded_at" timestamp,
	"replied_at" timestamp,
	"amount" numeric(12, 2),
	"currency" text,
	"earliest_at" timestamp,
	"earliest_text" text,
	"inclusions" text,
	"warranty" text,
	"valid_until" date,
	"quote_notes" text,
	"read_by" text,
	"quote_id" varchar,
	"booked_at" timestamp,
	"confirmed_at" timestamp,
	"visit_reminded_at" timestamp,
	"completed_at" timestamp,
	"final_amount" numeric(12, 2),
	"invoice_id" varchar,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "maintenance_tickets" ADD COLUMN "files" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "maintenance_tickets" ADD COLUMN "fix_check_at" timestamp;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "bulk_approve_limit" numeric(12, 2);--> statement-breakpoint
ALTER TABLE "maintenance_quote_rounds" ADD CONSTRAINT "maintenance_quote_rounds_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_quote_rounds" ADD CONSTRAINT "maintenance_quote_rounds_ticket_id_maintenance_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."maintenance_tickets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_supplier_requests" ADD CONSTRAINT "maintenance_supplier_requests_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_supplier_requests" ADD CONSTRAINT "maintenance_supplier_requests_ticket_id_maintenance_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."maintenance_tickets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_supplier_requests" ADD CONSTRAINT "maintenance_supplier_requests_round_id_maintenance_quote_rounds_id_fk" FOREIGN KEY ("round_id") REFERENCES "public"."maintenance_quote_rounds"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_supplier_requests" ADD CONSTRAINT "maintenance_supplier_requests_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_supplier_requests" ADD CONSTRAINT "maintenance_supplier_requests_quote_id_finance_records_id_fk" FOREIGN KEY ("quote_id") REFERENCES "public"."finance_records"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_supplier_requests" ADD CONSTRAINT "maintenance_supplier_requests_invoice_id_finance_records_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."finance_records"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_maintenance_quote_rounds_ticket" ON "maintenance_quote_rounds" USING btree ("ticket_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_maintenance_quote_rounds_open" ON "maintenance_quote_rounds" USING btree ("ticket_id") WHERE status = 'open';--> statement-breakpoint
CREATE INDEX "idx_maintenance_quote_rounds_deadline" ON "maintenance_quote_rounds" USING btree ("deadline_at") WHERE status = 'open';--> statement-breakpoint
CREATE INDEX "idx_maintenance_supplier_requests_ticket" ON "maintenance_supplier_requests" USING btree ("ticket_id");--> statement-breakpoint
CREATE INDEX "idx_maintenance_supplier_requests_round" ON "maintenance_supplier_requests" USING btree ("round_id");--> statement-breakpoint
CREATE INDEX "idx_maintenance_supplier_requests_supplier" ON "maintenance_supplier_requests" USING btree ("supplier_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_maintenance_supplier_requests_token" ON "maintenance_supplier_requests" USING btree ("token_hash");