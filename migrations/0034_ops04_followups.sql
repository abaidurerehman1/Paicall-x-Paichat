CREATE TABLE "task_followups" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"task_id" varchar NOT NULL,
	"kind" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "deadline_at" timestamp;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "deadline_label" text;--> statement-breakpoint
ALTER TABLE "task_followups" ADD CONSTRAINT "task_followups_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_task_followups_kind" ON "task_followups" USING btree ("task_id","kind");