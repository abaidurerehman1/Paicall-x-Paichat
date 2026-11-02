-- PLT-09: automation events. Database triggers write the things automations react to into the
-- automation_events outbox; the dispatcher (server/automations/dispatcher.ts) enrolls contacts
-- and applies exit conditions. Existing write paths stay unchanged.
--
-- Safety: AFTER triggers that catch their own errors (a problem here never blocks the
-- original write), and they only write when the account has a live automation.
-- Re-runnable: CREATE OR REPLACE, DROP TRIGGER IF EXISTS.

CREATE OR REPLACE FUNCTION auto_has_live(p_user varchar) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT p_user IS NOT NULL AND EXISTS (SELECT 1 FROM automations WHERE user_id = p_user AND status <> 'draft')
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION auto_emit(p_user varchar, p_type text, p_contact varchar, p_payload jsonb) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF auto_has_live(p_user) THEN
    INSERT INTO automation_events (user_id, type, global_contact_id, payload) VALUES (p_user, p_type, p_contact, jsonb_strip_nulls(p_payload));
  END IF;
END $$;
--> statement-breakpoint
-- Leads
CREATE OR REPLACE FUNCTION auto_trg_lead() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    PERFORM auto_emit(NEW.user_id, 'lead_created', NEW.global_contact_id,
      jsonb_build_object('leadId', NEW.id, 'source', NEW.source_type, 'campaignId', NEW.campaign_id, 'stage', NEW.stage));
  EXCEPTION WHEN OTHERS THEN RAISE WARNING '[PLT-09] lead event failed: %', SQLERRM;
  END;
  RETURN NULL;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS auto_event_leads ON leads;
--> statement-breakpoint
CREATE TRIGGER auto_event_leads AFTER INSERT ON leads FOR EACH ROW EXECUTE FUNCTION auto_trg_lead();
--> statement-breakpoint
-- Forms
CREATE OR REPLACE FUNCTION auto_trg_form() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_user varchar;
BEGIN
  BEGIN
    SELECT user_id INTO v_user FROM forms WHERE id = NEW.form_id;
    PERFORM auto_emit(v_user, 'form_submitted', NEW.global_contact_id,
      jsonb_build_object('formId', NEW.form_id, 'submissionId', NEW.id, 'callId', NEW.call_id));
  EXCEPTION WHEN OTHERS THEN RAISE WARNING '[PLT-09] form event failed: %', SQLERRM;
  END;
  RETURN NULL;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS auto_event_form_submissions ON form_submissions;
--> statement-breakpoint
CREATE TRIGGER auto_event_form_submissions AFTER INSERT ON form_submissions FOR EACH ROW EXECUTE FUNCTION auto_trg_form();
--> statement-breakpoint
-- Messages (any channel, PLT-06) and call outcomes.
--   message_received: a new inbound message.
--   call_completed:   once when a call item reaches a final status (phase "ended"), and again when
--                     its outcome (classification) is first known (phase "classified").
CREATE OR REPLACE FUNCTION auto_trg_message() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  c record;
  v_live text[] := ARRAY['pending', 'queued', 'initiated', 'connecting', 'ringing', 'in-progress', 'in_progress', 'answered', 'active'];
  v_was_final boolean;
  v_is_final boolean;
BEGIN
  BEGIN
    SELECT channel, global_contact_id INTO c FROM conversations WHERE id = NEW.conversation_id;
    IF NEW.kind = 'call' THEN
      v_is_final := NEW.delivery_status IS NOT NULL AND NOT (NEW.delivery_status = ANY (v_live));
      v_was_final := TG_OP = 'UPDATE' AND OLD.delivery_status IS NOT NULL AND NOT (OLD.delivery_status = ANY (v_live));
      IF v_is_final AND NOT v_was_final THEN
        PERFORM auto_emit(NEW.user_id, 'call_completed', c.global_contact_id, jsonb_build_object(
          'phase', 'ended', 'callId', NEW.source_id, 'callTable', NEW.source_type, 'status', NEW.delivery_status,
          'direction', NEW.direction, 'outcome', NEW.metadata ->> 'classification', 'durationSeconds', NEW.metadata -> 'durationSeconds'));
      END IF;
      IF v_is_final AND TG_OP = 'UPDATE' AND v_was_final
         AND OLD.metadata ->> 'classification' IS NULL AND NEW.metadata ->> 'classification' IS NOT NULL THEN
        PERFORM auto_emit(NEW.user_id, 'call_completed', c.global_contact_id, jsonb_build_object(
          'phase', 'classified', 'callId', NEW.source_id, 'callTable', NEW.source_type, 'status', NEW.delivery_status,
          'direction', NEW.direction, 'outcome', NEW.metadata ->> 'classification'));
      END IF;
    ELSIF TG_OP = 'INSERT' AND NEW.direction = 'inbound' THEN
      PERFORM auto_emit(NEW.user_id, 'message_received', c.global_contact_id, jsonb_build_object(
        'channel', c.channel, 'conversationId', NEW.conversation_id, 'messageId', NEW.id, 'text', left(NEW.body, 500)));
    END IF;
  EXCEPTION WHEN OTHERS THEN RAISE WARNING '[PLT-09] message event failed: %', SQLERRM;
  END;
  RETURN NULL;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS auto_event_conversation_messages ON conversation_messages;
--> statement-breakpoint
CREATE TRIGGER auto_event_conversation_messages AFTER INSERT OR UPDATE ON conversation_messages FOR EACH ROW EXECUTE FUNCTION auto_trg_message();
--> statement-breakpoint
-- Bookings
CREATE OR REPLACE FUNCTION auto_trg_appointment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    IF TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM NEW.status THEN
      PERFORM auto_emit(NEW.user_id, 'booking', NEW.global_contact_id, jsonb_build_object(
        'event', CASE WHEN TG_OP = 'INSERT' THEN 'created' ELSE NEW.status END,
        'appointmentId', NEW.id, 'date', NEW.appointment_date, 'time', NEW.appointment_time, 'service', NEW.service_name));
    END IF;
  EXCEPTION WHEN OTHERS THEN RAISE WARNING '[PLT-09] booking event failed: %', SQLERRM;
  END;
  RETURN NULL;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS auto_event_appointments ON appointments;
--> statement-breakpoint
CREATE TRIGGER auto_event_appointments AFTER INSERT OR UPDATE ON appointments FOR EACH ROW EXECUTE FUNCTION auto_trg_appointment();
--> statement-breakpoint
-- Unsubscribes: a channel's consent turns "denied", or the tag "unsubscribed" is added.
CREATE OR REPLACE FUNCTION auto_trg_contact() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_key text;
BEGIN
  BEGIN
    FOR v_key IN SELECT jsonb_object_keys(NEW.consent) LOOP
      IF (NEW.consent -> v_key ->> 'status') = 'denied' AND (OLD.consent -> v_key ->> 'status') IS DISTINCT FROM 'denied' THEN
        PERFORM auto_emit(NEW.user_id, 'unsubscribed', NEW.id, jsonb_build_object('channel', v_key));
      END IF;
    END LOOP;
    IF 'unsubscribed' = ANY (NEW.tags) AND NOT ('unsubscribed' = ANY (OLD.tags)) THEN
      PERFORM auto_emit(NEW.user_id, 'unsubscribed', NEW.id, jsonb_build_object('channel', 'all'));
    END IF;
  EXCEPTION WHEN OTHERS THEN RAISE WARNING '[PLT-09] contact event failed: %', SQLERRM;
  END;
  RETURN NULL;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS auto_event_global_contacts ON global_contacts;
--> statement-breakpoint
CREATE TRIGGER auto_event_global_contacts AFTER UPDATE OF consent, tags ON global_contacts
  FOR EACH ROW EXECUTE FUNCTION auto_trg_contact();
