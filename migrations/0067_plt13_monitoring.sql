CREATE TABLE "monitoring_alerts" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"rule" text NOT NULL,
	"status" text DEFAULT 'firing' NOT NULL,
	"message" text NOT NULL,
	"value" double precision,
	"threshold" double precision,
	"started_at" timestamp DEFAULT now() NOT NULL,
	"resolved_at" timestamp,
	"notified_at" timestamp
);
--> statement-breakpoint
CREATE TABLE "monitoring_error_events" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source" text NOT NULL,
	"fingerprint" text NOT NULL,
	"message" text NOT NULL,
	"stack" text,
	"route" text,
	"method" text,
	"status" integer,
	"user_id" varchar,
	"correlation_id" text,
	"release" text,
	"user_agent" text,
	"context" jsonb,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "monitoring_metric_samples" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"value" double precision NOT NULL,
	"sampled_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_monitoring_alerts_firing" ON "monitoring_alerts" USING btree ("rule") WHERE status = 'firing';--> statement-breakpoint
CREATE INDEX "idx_monitoring_alerts_started" ON "monitoring_alerts" USING btree ("started_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_monitoring_error_events_group" ON "monitoring_error_events" USING btree ("fingerprint","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_monitoring_error_events_time" ON "monitoring_error_events" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "idx_monitoring_metric_samples_name_time" ON "monitoring_metric_samples" USING btree ("name","sampled_at" DESC NULLS LAST);