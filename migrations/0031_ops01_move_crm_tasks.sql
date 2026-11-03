-- OPS-01: one task system.
-- 1. Tasks that automations (PLT-09) wrote as CRM lead activities move into the task engine, as
--    sales follow-ups on the lead's contact, keeping status, due time and their overdue flag.
WITH moved AS (
	INSERT INTO "tasks" ("user_id", "number", "type", "title", "description", "status", "priority", "source", "due_at", "contact_id",
		"created_by_type", "automation_run_id", "overdue_notified_at", "completed_at", "created_at", "updated_at")
	SELECT a."user_id",
		coalesce((SELECT max(t."number") FROM "tasks" t WHERE t."user_id" = a."user_id"), 0)
			+ row_number() OVER (PARTITION BY a."user_id" ORDER BY a."created_at", a."id"),
		'follow_up', left(a."title", 300), a."description",
		CASE WHEN a."metadata" ->> 'status' IN ('done', 'completed') THEN 'completed' ELSE 'pending' END,
		'normal',
		CASE WHEN a."metadata" ? 'automationId' THEN 'automation' ELSE 'user' END,
		CASE WHEN a."metadata" ->> 'dueAt' ~ '^\d{4}-\d{2}-\d{2}' THEN ((a."metadata" ->> 'dueAt')::timestamptz AT TIME ZONE 'UTC') END,
		l."global_contact_id",
		CASE WHEN a."metadata" ? 'automationId' THEN 'automation' ELSE 'user' END,
		a."metadata" ->> 'runId',
		CASE WHEN a."metadata" ? 'overdueNotified' THEN now() END,
		CASE WHEN a."metadata" ->> 'status' IN ('done', 'completed') THEN a."created_at" END,
		a."created_at", a."created_at"
	FROM "lead_activities" a JOIN "leads" l ON l."id" = a."lead_id"
	WHERE a."activity_type" = 'task'
	RETURNING "id", "user_id", "source"
)
INSERT INTO "task_events" ("task_id", "user_id", "kind", "to_status", "message", "actor_type")
SELECT "id", "user_id", 'created', 'pending', 'Moved from the CRM lead''s activities', "source" FROM moved;
--> statement-breakpoint
DELETE FROM "lead_activities" WHERE "activity_type" = 'task';
--> statement-breakpoint
-- 2. Existing team roles get the new Tasks section, as new teams do (plugins/team-management/services/permissions.ts).
INSERT INTO "team_permissions" ("role_id", "section", "subsection", "can_create", "can_read", "can_update", "can_delete")
SELECT r."id", 'tasks', 'tasks',
	r."name" IN ('team_admin', 'manager', 'agent'), true, r."name" IN ('team_admin', 'manager', 'agent'), r."name" = 'team_admin'
FROM "team_roles" r
WHERE r."name" IN ('team_admin', 'manager', 'agent', 'viewer')
ON CONFLICT ("role_id", "section", "subsection") DO NOTHING;
