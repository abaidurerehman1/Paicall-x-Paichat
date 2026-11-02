-- HHO-09 core: suppliers are people/companies in the unified contacts (PLT-05), like owners
-- (migrations/0025). Matched by phone (WhatsApp first) or email, created when new.

CREATE OR REPLACE FUNCTION gc_trg_suppliers() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_phone text := coalesce(NEW.whatsapp, NEW.phone);
BEGIN
  IF v_phone IS NULL AND NEW.email IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND NEW.global_contact_id IS NOT NULL AND NEW.global_contact_id IS NOT DISTINCT FROM OLD.global_contact_id
     AND NEW.phone IS NOT DISTINCT FROM OLD.phone AND NEW.whatsapp IS NOT DISTINCT FROM OLD.whatsapp
     AND NEW.email IS NOT DISTINCT FROM OLD.email THEN RETURN NEW; END IF;
  NEW.global_contact_id := gc_link(NEW.user_id, NEW.global_contact_id, v_phone, NEW.email, NULL, NULL,
    coalesce(NEW.contact_name, NEW.name), NEW.name, 'supplier', true, coalesce(NEW.created_at, now()));
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER gc_link_suppliers BEFORE INSERT OR UPDATE ON suppliers FOR EACH ROW EXECUTE FUNCTION gc_trg_suppliers();
