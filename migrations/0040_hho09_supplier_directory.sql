CREATE TABLE "supplier_documents" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"supplier_id" varchar NOT NULL,
	"kind" text NOT NULL,
	"file" jsonb NOT NULL,
	"expires_on" date,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "maintenance_tickets" ADD COLUMN "supplier_rating" integer;--> statement-breakpoint
ALTER TABLE "maintenance_tickets" ADD COLUMN "supplier_rating_note" text;--> statement-breakpoint
ALTER TABLE "suppliers" ADD COLUMN "service_areas" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "suppliers" ADD COLUMN "working_hours" jsonb;--> statement-breakpoint
ALTER TABLE "suppliers" ADD COLUMN "typical_rates" text;--> statement-breakpoint
ALTER TABLE "suppliers" ADD COLUMN "payment_terms" text;--> statement-breakpoint
ALTER TABLE "supplier_documents" ADD CONSTRAINT "supplier_documents_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_documents" ADD CONSTRAINT "supplier_documents_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_supplier_documents_supplier" ON "supplier_documents" USING btree ("supplier_id");--> statement-breakpoint
-- The old free-text service area becomes the list of areas ("Dubai Marina, JBR" → {Dubai Marina, JBR}).
UPDATE "suppliers" SET "service_areas" = (
  SELECT coalesce(array_agg(btrim(a)) FILTER (WHERE btrim(a) <> ''), '{}')
  FROM unnest(regexp_split_to_array("service_area", '[,;/]')) a
) WHERE coalesce(btrim("service_area"), '') <> '';
