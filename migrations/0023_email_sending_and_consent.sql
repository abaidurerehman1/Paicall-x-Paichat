CREATE TABLE "bulk_email_messages" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"domain_id" varchar,
	"provider_message_id" text,
	"from_address" text NOT NULL,
	"to_address" text NOT NULL,
	"subject" text NOT NULL,
	"category" text DEFAULT 'marketing' NOT NULL,
	"status" text NOT NULL,
	"error" text,
	"reference" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "consent_events" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"global_contact_id" varchar,
	"channel" text NOT NULL,
	"address" text NOT NULL,
	"match_key" text NOT NULL,
	"status" text NOT NULL,
	"method" text NOT NULL,
	"source" text,
	"proof" text,
	"ip" text,
	"user_agent" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "email_domain_usage" (
	"domain_id" varchar NOT NULL,
	"window" text NOT NULL,
	"window_start" timestamp NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "email_domain_usage_domain_id_window_window_start_pk" PRIMARY KEY("domain_id","window","window_start")
);
--> statement-breakpoint
CREATE TABLE "email_sending_domains" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"domain" text NOT NULL,
	"provider" text DEFAULT 'resend' NOT NULL,
	"provider_domain_id" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"records" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"tracking_subdomain" text,
	"from_name" text,
	"from_local_part" text DEFAULT 'hello' NOT NULL,
	"max_per_minute" integer DEFAULT 60 NOT NULL,
	"last_checked_at" timestamp,
	"verified_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "messaging_suppressions" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"channel" text NOT NULL,
	"address" text NOT NULL,
	"match_key" text NOT NULL,
	"scope" text DEFAULT 'all' NOT NULL,
	"reason" text NOT NULL,
	"source" text,
	"detail" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "messaging_consent" jsonb;--> statement-breakpoint
ALTER TABLE "bulk_email_messages" ADD CONSTRAINT "bulk_email_messages_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bulk_email_messages" ADD CONSTRAINT "bulk_email_messages_domain_id_email_sending_domains_id_fk" FOREIGN KEY ("domain_id") REFERENCES "public"."email_sending_domains"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consent_events" ADD CONSTRAINT "consent_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consent_events" ADD CONSTRAINT "consent_events_global_contact_id_global_contacts_id_fk" FOREIGN KEY ("global_contact_id") REFERENCES "public"."global_contacts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_domain_usage" ADD CONSTRAINT "email_domain_usage_domain_id_email_sending_domains_id_fk" FOREIGN KEY ("domain_id") REFERENCES "public"."email_sending_domains"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_sending_domains" ADD CONSTRAINT "email_sending_domains_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messaging_suppressions" ADD CONSTRAINT "messaging_suppressions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_bulk_email_messages_provider" ON "bulk_email_messages" USING btree ("provider_message_id");--> statement-breakpoint
CREATE INDEX "idx_bulk_email_messages_user" ON "bulk_email_messages" USING btree ("user_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_consent_events_contact" ON "consent_events" USING btree ("global_contact_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_consent_events_key" ON "consent_events" USING btree ("user_id","match_key","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_email_sending_domains_domain" ON "email_sending_domains" USING btree ("domain");--> statement-breakpoint
CREATE INDEX "idx_email_sending_domains_user" ON "email_sending_domains" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_messaging_suppressions_key" ON "messaging_suppressions" USING btree ("user_id","channel","match_key");--> statement-breakpoint
CREATE INDEX "idx_messaging_suppressions_lookup" ON "messaging_suppressions" USING btree ("user_id","match_key");