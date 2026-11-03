CREATE TABLE "finance_records" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"number" integer NOT NULL,
	"type" text NOT NULL,
	"direction" text NOT NULL,
	"status" text NOT NULL,
	"parent_id" varchar,
	"category" text NOT NULL,
	"description" text NOT NULL,
	"reference" text,
	"amount" numeric(14, 2) NOT NULL,
	"tax_rate" numeric(6, 3) DEFAULT '0' NOT NULL,
	"tax_amount" numeric(14, 2) DEFAULT '0' NOT NULL,
	"total" numeric(14, 2) NOT NULL,
	"currency" text NOT NULL,
	"record_date" date NOT NULL,
	"due_date" date,
	"payment_method" text,
	"property_id" varchar,
	"owner_id" varchar,
	"reservation_id" varchar,
	"contact_id" varchar,
	"ticket_id" varchar,
	"supplier_id" varchar,
	"campaign_id" varchar,
	"task_id" varchar,
	"department" text,
	"approval_request_id" varchar,
	"approved_via" text,
	"spend_rule_id" varchar,
	"attachments" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"notes" text,
	"created_by_type" text NOT NULL,
	"created_by_id" varchar,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "chk_finance_records_type" CHECK (type IN ('estimate', 'quote', 'expense', 'invoice', 'payment', 'refund', 'revenue')),
	CONSTRAINT "chk_finance_records_direction" CHECK (direction IN ('cost', 'income')),
	CONSTRAINT "chk_finance_records_amounts" CHECK (amount >= 0 AND tax_rate >= 0 AND tax_rate <= 100 AND total >= 0)
);
--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "tax_name" text;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "tax_rate" numeric(6, 3) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "finance_records" ADD CONSTRAINT "finance_records_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_records" ADD CONSTRAINT "finance_records_parent_id_finance_records_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."finance_records"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_records" ADD CONSTRAINT "finance_records_property_id_properties_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_records" ADD CONSTRAINT "finance_records_owner_id_property_owners_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."property_owners"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_records" ADD CONSTRAINT "finance_records_reservation_id_reservations_id_fk" FOREIGN KEY ("reservation_id") REFERENCES "public"."reservations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_records" ADD CONSTRAINT "finance_records_contact_id_global_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."global_contacts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_records" ADD CONSTRAINT "finance_records_ticket_id_maintenance_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."maintenance_tickets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_records" ADD CONSTRAINT "finance_records_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_records" ADD CONSTRAINT "finance_records_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_records" ADD CONSTRAINT "finance_records_approval_request_id_approval_requests_id_fk" FOREIGN KEY ("approval_request_id") REFERENCES "public"."approval_requests"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_finance_records_number" ON "finance_records" USING btree ("user_id","number");--> statement-breakpoint
CREATE INDEX "idx_finance_records_user_date" ON "finance_records" USING btree ("user_id","record_date");--> statement-breakpoint
CREATE INDEX "idx_finance_records_parent" ON "finance_records" USING btree ("parent_id");--> statement-breakpoint
CREATE INDEX "idx_finance_records_ticket" ON "finance_records" USING btree ("ticket_id");--> statement-breakpoint
CREATE INDEX "idx_finance_records_property" ON "finance_records" USING btree ("property_id");--> statement-breakpoint
CREATE INDEX "idx_finance_records_supplier" ON "finance_records" USING btree ("supplier_id");