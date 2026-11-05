CREATE TABLE "meta_lead_forms" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"page_row_id" varchar NOT NULL,
	"form_id" text NOT NULL,
	"form_name" text NOT NULL,
	"meta_status" text,
	"questions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"source_id" varchar,
	"leads_received" integer DEFAULT 0 NOT NULL,
	"last_lead_at" timestamp,
	"backfilled_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "meta_lead_pages" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"connection_id" varchar NOT NULL,
	"page_id" text NOT NULL,
	"page_name" text NOT NULL,
	"access_token_enc" text,
	"subscribed" boolean DEFAULT false NOT NULL,
	"last_error" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sms_usage" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"direction" text NOT NULL,
	"provider" text NOT NULL,
	"provider_message_id" text NOT NULL,
	"our_number" text NOT NULL,
	"other_number" text NOT NULL,
	"segments" integer NOT NULL,
	"encoding" text NOT NULL,
	"unit_cost" numeric(10, 5) NOT NULL,
	"cost" numeric(12, 5) NOT NULL,
	"category" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "chat_chatbot_settings" ADD COLUMN "tools" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "lead_funnel_settings" jsonb;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "sms_settings" jsonb;--> statement-breakpoint
ALTER TABLE "meta_lead_forms" ADD CONSTRAINT "meta_lead_forms_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meta_lead_forms" ADD CONSTRAINT "meta_lead_forms_page_row_id_meta_lead_pages_id_fk" FOREIGN KEY ("page_row_id") REFERENCES "public"."meta_lead_pages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meta_lead_forms" ADD CONSTRAINT "meta_lead_forms_source_id_lead_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."lead_sources"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meta_lead_pages" ADD CONSTRAINT "meta_lead_pages_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meta_lead_pages" ADD CONSTRAINT "meta_lead_pages_connection_id_integration_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."integration_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sms_usage" ADD CONSTRAINT "sms_usage_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_meta_lead_forms_user_form" ON "meta_lead_forms" USING btree ("user_id","form_id");--> statement-breakpoint
CREATE INDEX "idx_meta_lead_forms_form" ON "meta_lead_forms" USING btree ("form_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_meta_lead_pages_user_page" ON "meta_lead_pages" USING btree ("user_id","page_id");--> statement-breakpoint
CREATE INDEX "idx_meta_lead_pages_page" ON "meta_lead_pages" USING btree ("page_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_sms_usage_message" ON "sms_usage" USING btree ("provider","provider_message_id");--> statement-breakpoint
CREATE INDEX "idx_sms_usage_user_created" ON "sms_usage" USING btree ("user_id","created_at");