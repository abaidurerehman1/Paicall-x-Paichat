CREATE TABLE "global_contact_identities" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"contact_id" varchar NOT NULL,
	"user_id" varchar NOT NULL,
	"type" text NOT NULL,
	"value" text NOT NULL,
	"match_key" text NOT NULL,
	"is_primary" boolean DEFAULT false NOT NULL,
	"source" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "uq_global_contact_identities_user_type_key" UNIQUE("user_id","type","match_key")
);
--> statement-breakpoint
CREATE TABLE "global_contact_merges" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"kept_contact_id" varchar NOT NULL,
	"merged_contact_id" varchar NOT NULL,
	"merged_snapshot" jsonb NOT NULL,
	"moved_counts" jsonb NOT NULL,
	"merged_by_user_id" varchar,
	"merged_by_member_id" uuid,
	"reason" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "global_contacts" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"display_name" text,
	"first_name" text,
	"last_name" text,
	"company" text,
	"primary_phone" text,
	"primary_email" text,
	"tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"custom_fields" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"consent" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"owner_member_id" uuid,
	"source" text,
	"merged_into_id" varchar,
	"last_activity_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "global_contact_id" varchar;--> statement-breakpoint
ALTER TABLE "calls" ADD COLUMN "global_contact_id" varchar;--> statement-breakpoint
ALTER TABLE "chat_leads" ADD COLUMN "phone" text;--> statement-breakpoint
ALTER TABLE "chat_leads" ADD COLUMN "session_id" text;--> statement-breakpoint
ALTER TABLE "chat_leads" ADD COLUMN "global_contact_id" varchar;--> statement-breakpoint
ALTER TABLE "contacts" ADD COLUMN "global_contact_id" varchar;--> statement-breakpoint
ALTER TABLE "form_submissions" ADD COLUMN "global_contact_id" varchar;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "global_contact_id" varchar;--> statement-breakpoint
ALTER TABLE "plivo_calls" ADD COLUMN "global_contact_id" varchar;--> statement-breakpoint
ALTER TABLE "sip_calls" ADD COLUMN "global_contact_id" varchar;--> statement-breakpoint
ALTER TABLE "twilio_openai_calls" ADD COLUMN "global_contact_id" varchar;--> statement-breakpoint
ALTER TABLE "global_contact_identities" ADD CONSTRAINT "global_contact_identities_contact_id_global_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."global_contacts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "global_contact_identities" ADD CONSTRAINT "global_contact_identities_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "global_contact_merges" ADD CONSTRAINT "global_contact_merges_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "global_contact_merges" ADD CONSTRAINT "global_contact_merges_kept_contact_id_global_contacts_id_fk" FOREIGN KEY ("kept_contact_id") REFERENCES "public"."global_contacts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "global_contacts" ADD CONSTRAINT "global_contacts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "global_contacts" ADD CONSTRAINT "global_contacts_owner_member_id_team_members_id_fk" FOREIGN KEY ("owner_member_id") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "global_contacts" ADD CONSTRAINT "global_contacts_merged_into_id_global_contacts_id_fk" FOREIGN KEY ("merged_into_id") REFERENCES "public"."global_contacts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_global_contact_identities_contact" ON "global_contact_identities" USING btree ("contact_id");--> statement-breakpoint
CREATE INDEX "idx_global_contact_merges_user" ON "global_contact_merges" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_global_contact_merges_kept" ON "global_contact_merges" USING btree ("kept_contact_id");--> statement-breakpoint
CREATE INDEX "idx_global_contacts_user_activity" ON "global_contacts" USING btree ("user_id","last_activity_at");--> statement-breakpoint
CREATE INDEX "idx_global_contacts_merged_into" ON "global_contacts" USING btree ("merged_into_id");--> statement-breakpoint
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_global_contact_id_global_contacts_id_fk" FOREIGN KEY ("global_contact_id") REFERENCES "public"."global_contacts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calls" ADD CONSTRAINT "calls_global_contact_id_global_contacts_id_fk" FOREIGN KEY ("global_contact_id") REFERENCES "public"."global_contacts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_leads" ADD CONSTRAINT "chat_leads_global_contact_id_global_contacts_id_fk" FOREIGN KEY ("global_contact_id") REFERENCES "public"."global_contacts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_global_contact_id_global_contacts_id_fk" FOREIGN KEY ("global_contact_id") REFERENCES "public"."global_contacts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_submissions" ADD CONSTRAINT "form_submissions_global_contact_id_global_contacts_id_fk" FOREIGN KEY ("global_contact_id") REFERENCES "public"."global_contacts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_global_contact_id_global_contacts_id_fk" FOREIGN KEY ("global_contact_id") REFERENCES "public"."global_contacts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plivo_calls" ADD CONSTRAINT "plivo_calls_global_contact_id_global_contacts_id_fk" FOREIGN KEY ("global_contact_id") REFERENCES "public"."global_contacts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sip_calls" ADD CONSTRAINT "sip_calls_global_contact_id_global_contacts_id_fk" FOREIGN KEY ("global_contact_id") REFERENCES "public"."global_contacts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "twilio_openai_calls" ADD CONSTRAINT "twilio_openai_calls_global_contact_id_global_contacts_id_fk" FOREIGN KEY ("global_contact_id") REFERENCES "public"."global_contacts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_appointments_global_contact_id" ON "appointments" USING btree ("global_contact_id");--> statement-breakpoint
CREATE INDEX "idx_calls_global_contact_id" ON "calls" USING btree ("global_contact_id");--> statement-breakpoint
CREATE INDEX "idx_chat_leads_global_contact_id" ON "chat_leads" USING btree ("global_contact_id");--> statement-breakpoint
CREATE INDEX "idx_contacts_global_contact_id" ON "contacts" USING btree ("global_contact_id");--> statement-breakpoint
CREATE INDEX "idx_form_submissions_global_contact_id" ON "form_submissions" USING btree ("global_contact_id");--> statement-breakpoint
CREATE INDEX "idx_leads_global_contact_id" ON "leads" USING btree ("global_contact_id");--> statement-breakpoint
CREATE INDEX "idx_plivo_calls_global_contact_id" ON "plivo_calls" USING btree ("global_contact_id");--> statement-breakpoint
CREATE INDEX "idx_sip_calls_global_contact_id" ON "sip_calls" USING btree ("global_contact_id");--> statement-breakpoint
CREATE INDEX "idx_twilio_openai_calls_global_contact_id" ON "twilio_openai_calls" USING btree ("global_contact_id");