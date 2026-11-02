-- HHO-02: guests and owners are people in the unified contacts (PLT-05).
-- Same rule as the other tables (migrations/0002): matched by phone (last 10 digits) or email,
-- created when new. Only when there is a phone or email: iCal bookings have no guest details.

CREATE OR REPLACE FUNCTION gc_trg_reservations() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.guest_phone IS NULL AND NEW.guest_email IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND NEW.guest_contact_id IS NOT NULL AND NEW.guest_contact_id IS NOT DISTINCT FROM OLD.guest_contact_id
     AND NEW.guest_phone IS NOT DISTINCT FROM OLD.guest_phone AND NEW.guest_email IS NOT DISTINCT FROM OLD.guest_email THEN RETURN NEW; END IF;
  NEW.guest_contact_id := gc_link(NEW.user_id, NEW.guest_contact_id, NEW.guest_phone, NEW.guest_email, NULL, NULL,
    NEW.guest_name, NULL, 'booking', true, coalesce(NEW.created_at, now()));
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER gc_link_reservations BEFORE INSERT OR UPDATE ON reservations FOR EACH ROW EXECUTE FUNCTION gc_trg_reservations();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION gc_trg_property_owners() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.phone IS NULL AND NEW.email IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND NEW.global_contact_id IS NOT NULL AND NEW.global_contact_id IS NOT DISTINCT FROM OLD.global_contact_id
     AND NEW.phone IS NOT DISTINCT FROM OLD.phone AND NEW.email IS NOT DISTINCT FROM OLD.email THEN RETURN NEW; END IF;
  NEW.global_contact_id := gc_link(NEW.user_id, NEW.global_contact_id, NEW.phone, NEW.email, NULL, NULL,
    NEW.name, NULL, 'owner', true, coalesce(NEW.created_at, now()));
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER gc_link_property_owners BEFORE INSERT OR UPDATE ON property_owners FOR EACH ROW EXECUTE FUNCTION gc_trg_property_owners();
