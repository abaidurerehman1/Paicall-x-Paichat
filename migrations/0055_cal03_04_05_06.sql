CREATE TABLE "campaign_call_results" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"campaign_id" varchar NOT NULL,
	"contact_id" varchar NOT NULL,
	"call_table" text NOT NULL,
	"call_id" varchar NOT NULL,
	"attempt" integer NOT NULL,
	"result" text NOT NULL,
	"call_started_at" timestamp,
	"decision" text NOT NULL,
	"retry_at" timestamp,
	"detail" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "contact_imports" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"file_name" text NOT NULL,
	"sheets" jsonb NOT NULL,
	"settings" jsonb,
	"status" text DEFAULT 'uploaded' NOT NULL,
	"report" jsonb,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"imported_at" timestamp
);
--> statement-breakpoint
CREATE TABLE "contact_list_members" (
	"list_id" varchar NOT NULL,
	"global_contact_id" varchar NOT NULL,
	"added_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "contact_list_members_list_id_global_contact_id_pk" PRIMARY KEY("list_id","global_contact_id")
);
--> statement-breakpoint
CREATE TABLE "contact_lists" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"kind" text DEFAULT 'static' NOT NULL,
	"filter" jsonb,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "import_mappings" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"header_key" text NOT NULL,
	"headers" text[] NOT NULL,
	"mapping" jsonb NOT NULL,
	"default_country" text,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "dial_rules" jsonb;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "dial_status" text;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "audience" jsonb;--> statement-breakpoint
ALTER TABLE "contacts" ADD COLUMN "attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "contacts" ADD COLUMN "last_attempt_at" timestamp;--> statement-breakpoint
ALTER TABLE "contacts" ADD COLUMN "last_result" text;--> statement-breakpoint
ALTER TABLE "plans" ADD COLUMN "max_concurrent_calls" integer;--> statement-breakpoint
ALTER TABLE "plans" ADD COLUMN "max_calls_per_day" integer;--> statement-breakpoint
ALTER TABLE "campaign_call_results" ADD CONSTRAINT "campaign_call_results_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_call_results" ADD CONSTRAINT "campaign_call_results_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_call_results" ADD CONSTRAINT "campaign_call_results_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contact_imports" ADD CONSTRAINT "contact_imports_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contact_list_members" ADD CONSTRAINT "contact_list_members_list_id_contact_lists_id_fk" FOREIGN KEY ("list_id") REFERENCES "public"."contact_lists"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contact_list_members" ADD CONSTRAINT "contact_list_members_global_contact_id_global_contacts_id_fk" FOREIGN KEY ("global_contact_id") REFERENCES "public"."global_contacts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contact_lists" ADD CONSTRAINT "contact_lists_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_mappings" ADD CONSTRAINT "import_mappings_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_campaign_call_results_call" ON "campaign_call_results" USING btree ("call_table","call_id");--> statement-breakpoint
CREATE INDEX "idx_campaign_call_results_contact" ON "campaign_call_results" USING btree ("contact_id","attempt");--> statement-breakpoint
CREATE INDEX "idx_campaign_call_results_campaign" ON "campaign_call_results" USING btree ("campaign_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_contact_imports_user" ON "contact_imports" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_contact_list_members_contact" ON "contact_list_members" USING btree ("global_contact_id");--> statement-breakpoint
CREATE INDEX "idx_contact_lists_user" ON "contact_lists" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_import_mappings_headers" ON "import_mappings" USING btree ("user_id","header_key");