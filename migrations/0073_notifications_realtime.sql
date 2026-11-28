-- Live notifications: every new, changed (read, dismissed) or deleted notification is announced with
-- pg_notify('notification_events'), so the bell and banner refresh at once instead of polling
-- (server/notifications/realtime.ts). Payload: {"u": user_id}; null user_id = a broadcast to everyone.
-- Identical payloads in one transaction are delivered once (e.g. "mark all as read").
-- Safety: an AFTER trigger that catches its own errors; NOTIFY is delivered on commit only.

CREATE OR REPLACE FUNCTION notifications_trg_notify() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    PERFORM pg_notify('notification_events', json_build_object(
      'u', CASE WHEN TG_OP = 'DELETE' THEN OLD.user_id ELSE NEW.user_id END)::text);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING '[Notifications] notify failed: %', SQLERRM;
  END;
  RETURN NULL;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS notifications_notify ON notifications;
--> statement-breakpoint
CREATE TRIGGER notifications_notify AFTER INSERT OR UPDATE OR DELETE ON notifications FOR EACH ROW EXECUTE FUNCTION notifications_trg_notify();
