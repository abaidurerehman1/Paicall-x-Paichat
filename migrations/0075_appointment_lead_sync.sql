-- A booking now moves the person's lead to the appointment stage of its pipeline (server/appointments/lead-sync.ts
-- picks up appointments whose lead_synced_at is still null and that are at most 30 days old, so older history is
-- left as it is). No bulk update here: updating old rows would run the appointments' contact-linking trigger on each
-- of them, which fails (and stops the deploy) on rows whose account no longer exists.
ALTER TABLE "appointments" ADD COLUMN "lead_synced_at" timestamp;
