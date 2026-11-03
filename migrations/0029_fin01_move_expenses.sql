-- FIN-01: the HHO-12 expenses become ledger records, then the old table goes.
-- A booking still waiting for approval is a quote (same id, so its approval request still finds
-- it); a rejected / expired one is a quote with that status; approved / cancelled are expenses.
INSERT INTO "finance_records" (
	"id", "user_id", "number", "type", "direction", "status", "category", "description", "amount", "tax_rate", "tax_amount", "total",
	"currency", "record_date", "property_id", "owner_id", "ticket_id", "supplier_id", "approval_request_id", "approved_via",
	"spend_rule_id", "created_by_type", "created_at", "updated_at"
)
SELECT
	e."id", e."user_id",
	row_number() OVER (PARTITION BY e."user_id" ORDER BY e."created_at", e."id"),
	CASE WHEN e."status" IN ('approved', 'cancelled') THEN 'expense' ELSE 'quote' END,
	'cost', e."status",
	CASE e."category" WHEN 'cleaning' THEN 'cleaning' WHEN 'cleaning_service' THEN 'cleaning' WHEN 'supplies' THEN 'consumables'
		WHEN 'pest' THEN 'maintenance' ELSE 'repairs' END,
	e."description", e."amount", 0, 0, e."amount",
	e."currency", coalesce(e."incurred_on", e."created_at"::date), e."property_id", e."owner_id", e."ticket_id", e."supplier_id",
	e."approval_request_id", e."approved_via", e."spend_rule_id", 'system', e."created_at", e."updated_at"
FROM "expenses" e;
--> statement-breakpoint
DROP TABLE "expenses" CASCADE;
