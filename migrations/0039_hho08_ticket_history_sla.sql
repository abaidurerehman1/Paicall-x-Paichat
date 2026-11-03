CREATE TABLE "maintenance_ticket_escalations" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ticket_id" varchar NOT NULL,
	"kind" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "maintenance_ticket_events" ADD COLUMN "actor_label" text;--> statement-breakpoint
ALTER TABLE "maintenance_ticket_escalations" ADD CONSTRAINT "maintenance_ticket_escalations_ticket_id_maintenance_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."maintenance_tickets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_maintenance_ticket_escalations" ON "maintenance_ticket_escalations" USING btree ("ticket_id","kind");