CREATE TABLE "call_transfers" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"engine" text NOT NULL,
	"call_table" text NOT NULL,
	"call_id" varchar NOT NULL,
	"call_key" text NOT NULL,
	"campaign_id" varchar,
	"prospect_name" text,
	"prospect_phone" text,
	"from_number" text NOT NULL,
	"summary" text NOT NULL,
	"token" text NOT NULL,
	"status" text DEFAULT 'ringing' NOT NULL,
	"reps" jsonb NOT NULL,
	"accepted_rep_id" varchar,
	"requested_by" text DEFAULT 'ai' NOT NULL,
	"callback_id" varchar,
	"detail" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"connected_at" timestamp,
	"ended_at" timestamp
);
--> statement-breakpoint
CREATE TABLE "campaign_report_sends" (
	"user_id" varchar NOT NULL,
	"period" text NOT NULL,
	"result" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "campaign_report_sends_user_id_period_pk" PRIMARY KEY("user_id","period")
);
--> statement-breakpoint
CREATE TABLE "campaign_variants" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"campaign_id" varchar NOT NULL,
	"name" text NOT NULL,
	"agent_id" varchar NOT NULL,
	"first_message" text,
	"instructions" text,
	"weight" integer DEFAULT 50 NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "contacts" ADD COLUMN "variant_id" varchar;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "campaign_report_schedule" jsonb;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "live_call_settings" jsonb;--> statement-breakpoint
ALTER TABLE "call_transfers" ADD CONSTRAINT "call_transfers_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_report_sends" ADD CONSTRAINT "campaign_report_sends_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_variants" ADD CONSTRAINT "campaign_variants_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_variants" ADD CONSTRAINT "campaign_variants_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_variants" ADD CONSTRAINT "campaign_variants_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_call_transfers_call" ON "call_transfers" USING btree ("call_table","call_id");--> statement-breakpoint
CREATE INDEX "idx_call_transfers_user" ON "call_transfers" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_campaign_variants_campaign" ON "campaign_variants" USING btree ("campaign_id");--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_variant_id_campaign_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."campaign_variants"("id") ON DELETE set null ON UPDATE no action;