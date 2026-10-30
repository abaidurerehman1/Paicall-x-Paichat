CREATE TABLE "workspaces" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"legal_name" text,
	"industry" text DEFAULT 'general' NOT NULL,
	"country" text,
	"currency" text DEFAULT 'USD' NOT NULL,
	"default_language" text DEFAULT 'en' NOT NULL,
	"modules" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"admin_overrides" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "workspaces_user_id_unique" UNIQUE("user_id")
);
--> statement-breakpoint
ALTER TABLE "plans" ADD COLUMN "allowed_modules" text[];--> statement-breakpoint
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- Every existing account gets a business profile. All modules stay on (empty switches) and
-- plans keep allowed_modules NULL (= every module), so nothing disappears for anyone.
INSERT INTO "workspaces" ("user_id", "legal_name", "country", "currency")
SELECT u.id,
       nullif(btrim(u.company), ''),
       CASE WHEN upper(btrim(u.billing_country)) ~ '^[A-Z]{2}$' THEN upper(btrim(u.billing_country)) END,
       coalesce((SELECT CASE WHEN btrim(value::text, '"') ~ '^[A-Z]{3}$' THEN btrim(value::text, '"') END
                 FROM global_settings WHERE key = 'currency_default'), 'USD')
FROM users u
ON CONFLICT ("user_id") DO NOTHING;
