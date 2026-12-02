-- A booking now moves the person's lead to the appointment stage of its pipeline (server/appointments/lead-sync.ts
-- picks up appointments whose lead_synced_at is still null). Bookings of the last 30 days are picked up once this
-- ships; older ones are marked as done so history is left as it is.
ALTER TABLE "appointments" ADD COLUMN "lead_synced_at" timestamp;
--> statement-breakpoint
UPDATE "appointments" SET "lead_synced_at" = now() WHERE "created_at" < now() - interval '30 days';
