CREATE TABLE "task_assignments" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"task_id" varchar NOT NULL,
	"assignee_type" text NOT NULL,
	"assignee_id" varchar NOT NULL,
	"assigned_at" timestamp DEFAULT now() NOT NULL,
	"accepted_at" timestamp,
	"accept_missed_at" timestamp,
	"ended_at" timestamp,
	"end_reason" text
);
--> statement-breakpoint
ALTER TABLE "task_assignments" ADD CONSTRAINT "task_assignments_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_assignments" ADD CONSTRAINT "task_assignments_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_task_assignments_user" ON "task_assignments" USING btree ("user_id","assigned_at");--> statement-breakpoint
CREATE INDEX "idx_task_assignments_person" ON "task_assignments" USING btree ("user_id","assignee_type","assignee_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_task_assignments_open" ON "task_assignments" USING btree ("task_id") WHERE ended_at IS NULL;--> statement-breakpoint
-- Backfill: the current assignee of every task gets an open stint, from their latest assignment
-- (or the task's creation) and accepted at the first move to accepted / in progress / completed.
INSERT INTO "task_assignments" ("user_id", "task_id", "assignee_type", "assignee_id", "assigned_at", "accepted_at")
SELECT t.user_id, t.id, t.assignee_type, t.assignee_id, a.at,
       (SELECT min(e.created_at) FROM task_events e
        WHERE e.task_id = t.id AND e.kind = 'status' AND e.to_status IN ('accepted', 'in_progress', 'completed') AND e.created_at >= a.at)
FROM tasks t
CROSS JOIN LATERAL (
  SELECT coalesce((SELECT max(e.created_at) FROM task_events e
                   WHERE e.task_id = t.id AND e.kind = 'assigned' AND e.data->'to'->>'type' = t.assignee_type AND e.data->'to'->>'id' = t.assignee_id),
                  t.created_at) AS at
) a
WHERE t.assignee_type IS NOT NULL AND t.assignee_id IS NOT NULL;
