CREATE TABLE "whatsapp_message_usage" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"meta_message_id" text NOT NULL,
	"category" text,
	"pricing_model" text,
	"billable" boolean DEFAULT true NOT NULL,
	"cost" numeric(12, 5) DEFAULT '0' NOT NULL,
	"currency" text DEFAULT 'USD' NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "whatsapp_message_usage_meta_message_id_unique" UNIQUE("meta_message_id")
);
--> statement-breakpoint
ALTER TABLE "whatsapp_message_usage" ADD CONSTRAINT "whatsapp_message_usage_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_whatsapp_message_usage_user" ON "whatsapp_message_usage" USING btree ("user_id","created_at");