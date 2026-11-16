-- Team roles get Finance, Holiday homes (properties / maintenance) and Prospecting sections
-- (plugins/team-management/services/permissions.ts). Before this, those modules had no section and every
-- team member could read them whatever their role.
-- Existing built-in roles get the level they have for the rest of the app, as new teams do:
--   Team Admin: everything · Manager: see, create, edit · Viewer: see · Agent: nothing.
-- Custom roles get nothing: the account owner ticks them on the role.
INSERT INTO "team_permissions" ("role_id", "section", "subsection", "can_create", "can_read", "can_update", "can_delete")
SELECT r."id", s."section", s."subsection",
	r."name" IN ('team_admin', 'manager'), r."name" IN ('team_admin', 'manager', 'viewer'), r."name" IN ('team_admin', 'manager'), r."name" = 'team_admin'
FROM "team_roles" r
CROSS JOIN (VALUES ('finance', 'finance'), ('holiday_homes', 'properties'), ('holiday_homes', 'maintenance'), ('prospecting', 'prospecting')) AS s("section", "subsection")
WHERE r."is_system" = true AND r."name" IN ('team_admin', 'manager', 'agent', 'viewer')
ON CONFLICT ("role_id", "section", "subsection") DO NOTHING;
