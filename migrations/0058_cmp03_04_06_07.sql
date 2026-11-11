CREATE TABLE "message_events" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"automation_id" varchar,
	"run_id" varchar,
	"node_id" text,
	"global_contact_id" varchar,
	"channel" text NOT NULL,
	"type" text NOT NULL,
	"url" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "messaging_campaigns" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"name" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"objective" text,
	"offer" text,
	"audience" jsonb NOT NULL,
	"steps" jsonb NOT NULL,
	"settings" jsonb NOT NULL,
	"schedule_at" timestamp,
	"automation_id" varchar,
	"approval_request_id" varchar,
	"approval_note" text,
	"enrolled" integer DEFAULT 0 NOT NULL,
	"launched_at" timestamp,
	"completed_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "messaging_quota_usage" (
	"user_id" varchar NOT NULL,
	"window" text NOT NULL,
	"window_start" timestamp NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "messaging_quota_usage_user_id_window_window_start_pk" PRIMARY KEY("user_id","window","window_start")
);
--> statement-breakpoint
ALTER TABLE "automations" ADD COLUMN "paused_reason" text;--> statement-breakpoint
ALTER TABLE "automations" ADD COLUMN "review_status" text;--> statement-breakpoint
ALTER TABLE "plans" ADD COLUMN "max_messages_per_hour" integer;--> statement-breakpoint
ALTER TABLE "plans" ADD COLUMN "max_messages_per_day" integer;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "brand_voice" jsonb;--> statement-breakpoint
ALTER TABLE "message_events" ADD CONSTRAINT "message_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messaging_campaigns" ADD CONSTRAINT "messaging_campaigns_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messaging_campaigns" ADD CONSTRAINT "messaging_campaigns_automation_id_automations_id_fk" FOREIGN KEY ("automation_id") REFERENCES "public"."automations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messaging_quota_usage" ADD CONSTRAINT "messaging_quota_usage_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_message_events_run" ON "message_events" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "idx_message_events_step" ON "message_events" USING btree ("automation_id","node_id","type");--> statement-breakpoint
CREATE INDEX "idx_messaging_campaigns_user" ON "messaging_campaigns" USING btree ("user_id","created_at");--> statement-breakpoint
-- CMP-04: a lead moving to another stage is an automation event (the "became customer" stop rule). Same safety as
-- 0011: an AFTER trigger that catches its own errors and only writes when the account has a live automation.
CREATE OR REPLACE FUNCTION auto_trg_lead_stage() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    IF NEW.stage IS DISTINCT FROM OLD.stage THEN
      PERFORM auto_emit(NEW.user_id, 'lead_stage_changed', NEW.global_contact_id,
        jsonb_build_object('leadId', NEW.id, 'stage', NEW.stage, 'previous', OLD.stage, 'campaignId', NEW.campaign_id));
    END IF;
  EXCEPTION WHEN OTHERS THEN RAISE WARNING '[CMP-04] lead stage event failed: %', SQLERRM;
  END;
  RETURN NULL;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS auto_event_lead_stage ON leads;
--> statement-breakpoint
CREATE TRIGGER auto_event_lead_stage AFTER UPDATE OF stage ON leads FOR EACH ROW EXECUTE FUNCTION auto_trg_lead_stage();
