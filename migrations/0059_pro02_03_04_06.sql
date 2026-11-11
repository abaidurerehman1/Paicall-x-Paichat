CREATE TABLE "prospect_enrollments" (
	"campaign_id" varchar NOT NULL,
	"prospect_id" varchar NOT NULL,
	"contact_id" varchar,
	"run_id" varchar,
	"status" text DEFAULT 'enrolled' NOT NULL,
	"detail" text,
	"enrolled_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "prospect_enrollments_campaign_id_prospect_id_pk" PRIMARY KEY("campaign_id","prospect_id")
);
--> statement-breakpoint
CREATE TABLE "prospect_events" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"prospect_id" varchar NOT NULL,
	"user_id" varchar NOT NULL,
	"type" text NOT NULL,
	"detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "prospect_search_members" (
	"search_id" varchar NOT NULL,
	"prospect_id" varchar NOT NULL,
	"source_key" text NOT NULL,
	"added_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "prospect_search_members_search_id_prospect_id_pk" PRIMARY KEY("search_id","prospect_id")
);
--> statement-breakpoint
CREATE TABLE "prospect_searches" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"name" text NOT NULL,
	"brief" text,
	"criteria" jsonb NOT NULL,
	"source_keys" text[] DEFAULT '{}'::text[] NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"progress" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"draft" jsonb,
	"error" text,
	"started_at" timestamp,
	"finished_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "prospect_usage" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"search_id" varchar,
	"source_key" text NOT NULL,
	"action" text NOT NULL,
	"calls" integer DEFAULT 0 NOT NULL,
	"results" integer DEFAULT 0 NOT NULL,
	"credits" integer DEFAULT 0 NOT NULL,
	"cost_usd" numeric(12, 4),
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "messaging_campaigns" ADD COLUMN "prospect_search_id" varchar;--> statement-breakpoint
ALTER TABLE "messaging_campaigns" ADD COLUMN "daily_cap" integer;--> statement-breakpoint
ALTER TABLE "prospect_sources" ADD COLUMN "credits_per_call" numeric(10, 3) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "prospect_sources" ADD COLUMN "credits_per_result" numeric(10, 3) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "prospect_sources" ADD COLUMN "cost_per_call_usd" numeric(10, 4);--> statement-breakpoint
ALTER TABLE "prospect_sources" ADD COLUMN "api_key_enc" text;--> statement-breakpoint
ALTER TABLE "prospect_sources" ADD COLUMN "connector_config" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "prospects" ADD COLUMN "fields" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "prospects" ADD COLUMN "dedupe_keys" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "prospects" ADD COLUMN "score" integer;--> statement-breakpoint
ALTER TABLE "prospects" ADD COLUMN "contact_id" varchar;--> statement-breakpoint
ALTER TABLE "prospects" ADD COLUMN "status_changed_at" timestamp;--> statement-breakpoint
ALTER TABLE "prospects" ADD COLUMN "updated_at" timestamp DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "prospect_enrollments" ADD CONSTRAINT "prospect_enrollments_campaign_id_messaging_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."messaging_campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prospect_enrollments" ADD CONSTRAINT "prospect_enrollments_prospect_id_prospects_id_fk" FOREIGN KEY ("prospect_id") REFERENCES "public"."prospects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prospect_enrollments" ADD CONSTRAINT "prospect_enrollments_contact_id_global_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."global_contacts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prospect_events" ADD CONSTRAINT "prospect_events_prospect_id_prospects_id_fk" FOREIGN KEY ("prospect_id") REFERENCES "public"."prospects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prospect_events" ADD CONSTRAINT "prospect_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prospect_search_members" ADD CONSTRAINT "prospect_search_members_search_id_prospect_searches_id_fk" FOREIGN KEY ("search_id") REFERENCES "public"."prospect_searches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prospect_search_members" ADD CONSTRAINT "prospect_search_members_prospect_id_prospects_id_fk" FOREIGN KEY ("prospect_id") REFERENCES "public"."prospects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prospect_searches" ADD CONSTRAINT "prospect_searches_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prospect_usage" ADD CONSTRAINT "prospect_usage_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prospect_usage" ADD CONSTRAINT "prospect_usage_search_id_prospect_searches_id_fk" FOREIGN KEY ("search_id") REFERENCES "public"."prospect_searches"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_prospect_enrollments_day" ON "prospect_enrollments" USING btree ("campaign_id","enrolled_at");--> statement-breakpoint
CREATE INDEX "idx_prospect_enrollments_contact" ON "prospect_enrollments" USING btree ("contact_id");--> statement-breakpoint
CREATE INDEX "idx_prospect_events_prospect" ON "prospect_events" USING btree ("prospect_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_prospect_search_members_prospect" ON "prospect_search_members" USING btree ("prospect_id");--> statement-breakpoint
CREATE INDEX "idx_prospect_searches_user" ON "prospect_searches" USING btree ("user_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_prospect_searches_status" ON "prospect_searches" USING btree ("status");--> statement-breakpoint
CREATE INDEX "idx_prospect_usage_user" ON "prospect_usage" USING btree ("user_id","created_at");--> statement-breakpoint
ALTER TABLE "messaging_campaigns" ADD CONSTRAINT "messaging_campaigns_prospect_search_id_prospect_searches_id_fk" FOREIGN KEY ("prospect_search_id") REFERENCES "public"."prospect_searches"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prospects" ADD CONSTRAINT "prospects_contact_id_global_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."global_contacts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_prospects_user_status" ON "prospects" USING btree ("user_id","status");--> statement-breakpoint
CREATE INDEX "idx_prospects_dedupe" ON "prospects" USING gin ("dedupe_keys");--> statement-breakpoint
CREATE INDEX "idx_prospects_contact" ON "prospects" USING btree ("contact_id") WHERE contact_id IS NOT NULL;--> statement-breakpoint
-- PRO-04: new sources in the matrix (admins' later edits are never overwritten by a re-run). The B2B data partner and
-- the property feed need a contract first, so they start "under review" and are only offered once an admin allows them.
INSERT INTO prospect_sources
  (key, name, category, status, access_method, industries, regions, domains, terms_url, terms_checked_at, robots_note, conditions, field_retention, rate_per_minute, rate_per_day, personal_data, notes)
VALUES
  ('manual_entry', 'Typed in by you', 'user_export', 'allowed',
   'Details a user of the workspace types in or corrects by hand (for example after a phone call or from a business card).',
   '{}', '{}', '{}', NULL, '2026-11-11', 'Not applicable (no crawling).',
   'The person typing confirms the details are business contact details they may use for outreach.',
   '{"*": null}', NULL, NULL, true, 'Source and capture date are the user and the time of the edit.'),
  ('hunter', 'Hunter (B2B email finder)', 'data_partner', 'under_review',
   'Hunter API (Discover companies, Domain Search) with the platform''s API key.',
   '{}', '{}', '{hunter.io,api.hunter.io}', 'https://hunter.io/terms-of-service', '2026-11-11',
   'API only.',
   'Business email addresses only, from public sources Hunter lists. Needs a signed DPA confirming Hunter''s lawful basis and opt-out handling before it is allowed.',
   '{"*": null}', 300, 5000, true, 'Discover (company search) is free; each Domain Search uses one Hunter credit.'),
  ('property_feed', 'Licensed property listings feed', 'licensed_feed', 'under_review',
   'A listings feed or API from an authorised data partner (JSON or CSV), set up by the admin with the partner''s URL and key.',
   '{real_estate}', '{}', '{}', NULL, '2026-11-11',
   'Feed only; portals are never crawled.',
   'Only with a written data agreement that allows outreach to listing owners or agents. Add the partner''s domains to the source so listing links are accepted.',
   '{"*": null}', 60, 2000, true, 'One row per partner feed (copy this row with another key for a second partner).')
ON CONFLICT (key) DO NOTHING;
--> statement-breakpoint
-- PRO-04: default prices. Google Places Text Search (Pro / Enterprise fields) costs about $0.035 per call; Hunter's Domain
-- Search about $0.05 (plan dependent). One credit per paid call; admins change them in Admin → Prospecting.
UPDATE prospect_sources SET credits_per_call = 1, cost_per_call_usd = 0.035 WHERE key = 'google_places';
--> statement-breakpoint
UPDATE prospect_sources SET credits_per_call = 1, cost_per_call_usd = 0.05 WHERE key = 'hunter';
--> statement-breakpoint
UPDATE prospect_sources SET cost_per_call_usd = 0 WHERE key IN ('companies_house', 'user_import', 'manual_entry');
--> statement-breakpoint
-- PRO-02: current values of the prospects captured before this change.
UPDATE prospects p SET fields = coalesce((
  SELECT jsonb_object_agg(x.field, x.value) FROM (
    SELECT DISTINCT ON (d.field) d.field, d.value FROM prospect_data_points d
    WHERE d.prospect_id = p.id AND (d.expires_at IS NULL OR d.expires_at > now())
    ORDER BY d.field, d.captured_at DESC
  ) x), '{}'::jsonb);
