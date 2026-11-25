CREATE TABLE "instagram_accounts" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"connection_id" varchar NOT NULL,
	"ig_user_id" text NOT NULL,
	"username" text,
	"messaging_enabled" boolean DEFAULT true NOT NULL,
	"subscribed" boolean DEFAULT false NOT NULL,
	"last_error" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "instagram_accounts" ADD CONSTRAINT "instagram_accounts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "instagram_accounts" ADD CONSTRAINT "instagram_accounts_connection_id_integration_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."integration_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_instagram_accounts_user_ig" ON "instagram_accounts" USING btree ("user_id","ig_user_id");--> statement-breakpoint
CREATE INDEX "idx_instagram_accounts_ig" ON "instagram_accounts" USING btree ("ig_user_id");