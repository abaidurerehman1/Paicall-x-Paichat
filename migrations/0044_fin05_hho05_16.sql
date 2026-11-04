CREATE TABLE "finance_budgets" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"property_id" varchar,
	"category" text,
	"monthly_amount" numeric(14, 2) NOT NULL,
	"currency" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "finance_flags" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"rule" text NOT NULL,
	"key" text NOT NULL,
	"record_id" varchar,
	"related_ids" text[] DEFAULT '{}'::text[] NOT NULL,
	"link" text NOT NULL,
	"title" text NOT NULL,
	"detail" text,
	"amount" numeric(14, 2),
	"currency" text,
	"status" text DEFAULT 'open' NOT NULL,
	"note" text,
	"auto_resolved" boolean DEFAULT false NOT NULL,
	"resolved_by_type" text,
	"resolved_by_id" varchar,
	"resolved_at" timestamp,
	"first_seen_at" timestamp DEFAULT now() NOT NULL,
	"last_seen_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "guest_message_outbox" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"reservation_id" varchar,
	"conversation_id" varchar,
	"kind" text NOT NULL,
	"body" text NOT NULL,
	"status" text NOT NULL,
	"channel" text,
	"error" text,
	"due_at" timestamp,
	"sent_at" timestamp,
	"decided_by_type" text,
	"decided_by_id" varchar,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "property_supplies" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"property_id" varchar NOT NULL,
	"name" text NOT NULL,
	"category" text DEFAULT 'other' NOT NULL,
	"unit" text,
	"par_level" integer NOT NULL,
	"reorder_level" integer NOT NULL,
	"on_hand" integer DEFAULT 0 NOT NULL,
	"unit_cost" numeric(12, 2),
	"archived_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "supply_movements" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"supply_id" varchar NOT NULL,
	"kind" text NOT NULL,
	"change" integer NOT NULL,
	"on_hand_after" integer NOT NULL,
	"task_id" varchar,
	"finance_record_id" varchar,
	"note" text,
	"actor_type" text NOT NULL,
	"actor_id" varchar,
	"actor_label" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "properties" ADD COLUMN "restock_task_id" varchar;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "finance_check_settings" jsonb;--> statement-breakpoint
ALTER TABLE "finance_budgets" ADD CONSTRAINT "finance_budgets_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_budgets" ADD CONSTRAINT "finance_budgets_property_id_properties_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_flags" ADD CONSTRAINT "finance_flags_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_flags" ADD CONSTRAINT "finance_flags_record_id_finance_records_id_fk" FOREIGN KEY ("record_id") REFERENCES "public"."finance_records"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guest_message_outbox" ADD CONSTRAINT "guest_message_outbox_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guest_message_outbox" ADD CONSTRAINT "guest_message_outbox_reservation_id_reservations_id_fk" FOREIGN KEY ("reservation_id") REFERENCES "public"."reservations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guest_message_outbox" ADD CONSTRAINT "guest_message_outbox_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "property_supplies" ADD CONSTRAINT "property_supplies_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "property_supplies" ADD CONSTRAINT "property_supplies_property_id_properties_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supply_movements" ADD CONSTRAINT "supply_movements_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supply_movements" ADD CONSTRAINT "supply_movements_supply_id_property_supplies_id_fk" FOREIGN KEY ("supply_id") REFERENCES "public"."property_supplies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supply_movements" ADD CONSTRAINT "supply_movements_finance_record_id_finance_records_id_fk" FOREIGN KEY ("finance_record_id") REFERENCES "public"."finance_records"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_finance_budgets_user" ON "finance_budgets" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_finance_flags_key" ON "finance_flags" USING btree ("user_id","key");--> statement-breakpoint
CREATE INDEX "idx_finance_flags_user_status" ON "finance_flags" USING btree ("user_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_guest_message_outbox_kind" ON "guest_message_outbox" USING btree ("reservation_id","kind") WHERE kind <> 'reply';--> statement-breakpoint
CREATE INDEX "idx_guest_message_outbox_user" ON "guest_message_outbox" USING btree ("user_id","status","created_at");--> statement-breakpoint
CREATE INDEX "idx_property_supplies_property" ON "property_supplies" USING btree ("property_id");--> statement-breakpoint
CREATE INDEX "idx_supply_movements_supply" ON "supply_movements" USING btree ("supply_id","created_at");