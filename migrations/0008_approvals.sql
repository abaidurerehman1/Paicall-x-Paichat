CREATE TABLE "approval_policies" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"action_key" text NOT NULL,
	"agent_id" varchar,
	"mode" text NOT NULL,
	"auto_approve_below" numeric(14, 2),
	"approvers" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"escalate_after_minutes" integer DEFAULT 60 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "approval_requests" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"action_key" text NOT NULL,
	"agent_id" varchar,
	"requested_by_type" text NOT NULL,
	"requested_by_id" varchar,
	"title" text NOT NULL,
	"reason" text,
	"options" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"amount" numeric(14, 2),
	"currency" text,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"entity_type" text,
	"entity_id" varchar,
	"status" text DEFAULT 'pending' NOT NULL,
	"chosen_option" text,
	"decided_by_type" text,
	"decided_by_id" varchar,
	"decided_via" text,
	"decision_note" text,
	"decided_at" timestamp,
	"approvers" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"approver_index" integer DEFAULT 0 NOT NULL,
	"escalate_after_minutes" integer DEFAULT 60 NOT NULL,
	"expires_at" timestamp NOT NULL,
	"token_hash" text NOT NULL,
	"result" jsonb,
	"error" text,
	"executed_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "approval_requests_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "audit_log" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"actor_type" text NOT NULL,
	"actor_id" varchar,
	"actor_label" text,
	"action" text NOT NULL,
	"outcome" text NOT NULL,
	"entity_type" text,
	"entity_id" varchar,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "approval_whatsapp" text;--> statement-breakpoint
ALTER TABLE "approval_policies" ADD CONSTRAINT "approval_policies_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_approval_policies_scope" ON "approval_policies" USING btree ("user_id","action_key",coalesce("agent_id", ''));--> statement-breakpoint
CREATE INDEX "idx_approval_requests_user_status" ON "approval_requests" USING btree ("user_id","status","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_approval_requests_pending_expiry" ON "approval_requests" USING btree ("expires_at") WHERE status = 'pending';--> statement-breakpoint
CREATE INDEX "idx_approval_requests_to_run" ON "approval_requests" USING btree ("decided_at") WHERE status IN ('approved', 'executing');--> statement-breakpoint
CREATE INDEX "idx_audit_log_user_created" ON "audit_log" USING btree ("user_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_audit_log_entity" ON "audit_log" USING btree ("entity_type","entity_id");