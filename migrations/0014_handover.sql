CREATE TABLE "handover_events" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"conversation_id" varchar NOT NULL,
	"reason" text NOT NULL,
	"detail" text,
	"requested_at" timestamp DEFAULT now() NOT NULL,
	"answered_at" timestamp,
	"ended_at" timestamp
);
--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "handover_at" timestamp;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "handover_reason" text;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "handover_settings" jsonb;--> statement-breakpoint
ALTER TABLE "handover_events" ADD CONSTRAINT "handover_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handover_events" ADD CONSTRAINT "handover_events_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_handover_events_open" ON "handover_events" USING btree ("conversation_id") WHERE ended_at IS NULL;--> statement-breakpoint
CREATE INDEX "idx_handover_events_stats" ON "handover_events" USING btree ("user_id","requested_at" DESC NULLS LAST);