CREATE TABLE "dashboard_layouts" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"member_key" text DEFAULT 'owner' NOT NULL,
	"widgets" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "dashboard_layouts" ADD CONSTRAINT "dashboard_layouts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_dashboard_layouts_person" ON "dashboard_layouts" USING btree ("user_id","member_key");--> statement-breakpoint
-- IND-05: the lead-stage event also carries the pipeline and stage, so an automation can start on "moved to Quote
-- sent" in one pipeline. Same safety as 0058: an AFTER trigger that catches its own errors.
CREATE OR REPLACE FUNCTION auto_trg_lead_stage() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    IF NEW.stage IS DISTINCT FROM OLD.stage THEN
      PERFORM auto_emit(NEW.user_id, 'lead_stage_changed', NEW.global_contact_id,
        jsonb_build_object('leadId', NEW.id, 'stage', NEW.stage, 'previous', OLD.stage, 'campaignId', NEW.campaign_id,
          'pipelineId', NEW.pipeline_id, 'stageId', NEW.stage_id));
    END IF;
  EXCEPTION WHEN OTHERS THEN RAISE WARNING '[CMP-04] lead stage event failed: %', SQLERRM;
  END;
  RETURN NULL;
END $$;
