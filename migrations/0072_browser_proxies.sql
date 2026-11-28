CREATE TABLE "browser_proxies" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"label" text NOT NULL,
	"country" text,
	"protocol" text DEFAULT 'http' NOT NULL,
	"host" text NOT NULL,
	"port" integer NOT NULL,
	"username" text,
	"password_enc" text,
	"user_id" varchar,
	"provider" text,
	"assigned_at" timestamp,
	"last_check_at" timestamp,
	"last_check_ip" text,
	"last_check_error" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "uq_browser_proxies_user_provider" UNIQUE("user_id","provider"),
	CONSTRAINT "uq_browser_proxies_endpoint" UNIQUE("host","port","username")
);
--> statement-breakpoint
ALTER TABLE "browser_proxies" ADD CONSTRAINT "browser_proxies_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;