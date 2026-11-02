CREATE TABLE "properties" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"owner_id" varchar,
	"name" text NOT NULL,
	"address_line" text,
	"city" text,
	"country" text,
	"postal_code" text,
	"latitude" double precision,
	"longitude" double precision,
	"timezone" text,
	"bedrooms" integer,
	"bathrooms" numeric(4, 1),
	"max_guests" integer,
	"access_method" text,
	"access_details_enc" text,
	"wifi_name" text,
	"wifi_password_enc" text,
	"house_rules" text,
	"check_in_time" text,
	"check_out_time" text,
	"check_in_instructions" text,
	"check_out_instructions" text,
	"parking" text,
	"appliances" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"photos" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"emergency_contacts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"notes" text,
	"status" text DEFAULT 'ready' NOT NULL,
	"status_changed_at" timestamp DEFAULT now() NOT NULL,
	"archived_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "property_external_links" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"property_id" varchar NOT NULL,
	"user_id" varchar NOT NULL,
	"source" text NOT NULL,
	"connection_id" varchar,
	"external_id" text NOT NULL,
	"last_synced_at" timestamp
);
--> statement-breakpoint
CREATE TABLE "property_ical_feeds" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"property_id" varchar NOT NULL,
	"user_id" varchar NOT NULL,
	"channel" text NOT NULL,
	"url_enc" text NOT NULL,
	"url_hint" text NOT NULL,
	"last_polled_at" timestamp,
	"last_status" text,
	"last_error" text,
	"event_count" integer DEFAULT 0 NOT NULL,
	"next_poll_at" timestamp DEFAULT now() NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "property_owners" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"global_contact_id" varchar,
	"name" text NOT NULL,
	"email" text,
	"phone" text,
	"fee_type" text DEFAULT 'percentage' NOT NULL,
	"fee_value" numeric(12, 2) DEFAULT '0' NOT NULL,
	"fee_basis" text DEFAULT 'net' NOT NULL,
	"notes" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reservations" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"property_id" varchar NOT NULL,
	"source" text DEFAULT 'manual' NOT NULL,
	"source_ref" varchar,
	"external_id" text,
	"channel" text DEFAULT 'direct' NOT NULL,
	"kind" text DEFAULT 'booking' NOT NULL,
	"status" text DEFAULT 'confirmed' NOT NULL,
	"guest_contact_id" varchar,
	"guest_name" text,
	"guest_email" text,
	"guest_phone" text,
	"guests_count" integer,
	"check_in" date NOT NULL,
	"check_out" date NOT NULL,
	"total_amount" numeric(12, 2),
	"payout_amount" numeric(12, 2),
	"currency" text,
	"notes" text,
	"conflict_with_id" varchar,
	"cancelled_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "holiday_homes" jsonb;--> statement-breakpoint
ALTER TABLE "properties" ADD CONSTRAINT "properties_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "properties" ADD CONSTRAINT "properties_owner_id_property_owners_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."property_owners"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "property_external_links" ADD CONSTRAINT "property_external_links_property_id_properties_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "property_external_links" ADD CONSTRAINT "property_external_links_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "property_external_links" ADD CONSTRAINT "property_external_links_connection_id_integration_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."integration_connections"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "property_ical_feeds" ADD CONSTRAINT "property_ical_feeds_property_id_properties_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "property_ical_feeds" ADD CONSTRAINT "property_ical_feeds_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "property_owners" ADD CONSTRAINT "property_owners_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "property_owners" ADD CONSTRAINT "property_owners_global_contact_id_global_contacts_id_fk" FOREIGN KEY ("global_contact_id") REFERENCES "public"."global_contacts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_property_id_properties_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_guest_contact_id_global_contacts_id_fk" FOREIGN KEY ("guest_contact_id") REFERENCES "public"."global_contacts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_properties_user" ON "properties" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_property_external_links" ON "property_external_links" USING btree ("user_id","source","external_id");--> statement-breakpoint
CREATE INDEX "idx_property_external_links_property" ON "property_external_links" USING btree ("property_id");--> statement-breakpoint
CREATE INDEX "idx_property_ical_feeds_property" ON "property_ical_feeds" USING btree ("property_id");--> statement-breakpoint
CREATE INDEX "idx_property_ical_feeds_due" ON "property_ical_feeds" USING btree ("next_poll_at");--> statement-breakpoint
CREATE INDEX "idx_property_owners_user" ON "property_owners" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_reservations_external" ON "reservations" USING btree ("user_id","source","external_id") WHERE external_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_reservations_property_dates" ON "reservations" USING btree ("property_id","check_in","check_out");--> statement-breakpoint
CREATE INDEX "idx_reservations_user_dates" ON "reservations" USING btree ("user_id","check_in");