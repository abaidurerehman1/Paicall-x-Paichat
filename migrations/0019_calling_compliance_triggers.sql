-- CAL-01 / CAL-02: calling compliance in the database.
--   * Country presets for calling hours (UAE, UK, US). These are starting points ONLY and are
--     marked legal_reviewed = false: the compliance owner must review and sign them off in
--     Admin → Calling rules. They are not legal advice.
--   * A call whose AI classification is "do not call", or where the person asks not to be
--     called again ("stop calling me", "remove me from your list", …), puts the number on the
--     workspace's DNC list and records call consent as denied. AFTER triggers on every call
--     table, so every engine and write path is covered; errors never block the call write.

INSERT INTO calling_country_rules (country, name, days, start_time, end_time, notes) VALUES
  ('US', 'United States', '{0,1,2,3,4,5,6}', '08:00', '21:00',
   'Default from the federal 8am–9pm local-time rule (TCPA / TSR). Several states are stricter (fewer hours, no Sundays or holidays). Needs legal review.'),
  ('GB', 'United Kingdom', '{1,2,3,4,5,6}', '08:00', '21:00',
   'Default: Monday–Saturday 8am–9pm, no Sundays or bank holidays (add them as holidays). Check TPS/CTPS screening and Ofcom guidance. Needs legal review.'),
  ('AE', 'United Arab Emirates', '{0,1,2,3,4,5,6}', '09:00', '18:00',
   'Default: 9am–6pm local time for marketing calls. Check current TDRA / Cabinet rules on telemarketing (licensing, DNCR). Needs legal review.')
ON CONFLICT (country) DO NOTHING;
--> statement-breakpoint
-- What the person (not the agent) said in a transcript. Handles JSON turn lists
-- ([{role, message}] from ElevenLabs) and "User: …" / "Agent: …" text from the other engines.
CREATE OR REPLACE FUNCTION dnc_customer_text(p_transcript jsonb) RETURNS text LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  v_raw text;
  v_json jsonb;
BEGIN
  IF p_transcript IS NULL THEN RETURN NULL; END IF;
  IF jsonb_typeof(p_transcript) = 'array' THEN
    v_json := p_transcript;
  ELSIF jsonb_typeof(p_transcript) = 'string' THEN
    v_raw := p_transcript #>> '{}';
    IF left(ltrim(v_raw), 1) = '[' THEN
      BEGIN
        v_json := v_raw::jsonb;
      EXCEPTION WHEN OTHERS THEN
        v_json := NULL;
      END;
    END IF;
  END IF;

  IF v_json IS NOT NULL AND jsonb_typeof(v_json) = 'array' THEN
    RETURN (SELECT string_agg(coalesce(e ->> 'message', e ->> 'text', e ->> 'content', ''), E'\n')
            FROM jsonb_array_elements(v_json) e
            WHERE jsonb_typeof(e) = 'object' AND lower(coalesce(e ->> 'role', e ->> 'speaker', '')) IN ('user', 'customer', 'caller', 'human', 'contact'));
  END IF;
  IF v_raw IS NULL THEN RETURN NULL; END IF;
  RETURN (SELECT string_agg(regexp_replace(line, '^\s*\w+\s*:\s*', ''), E'\n')
          FROM regexp_split_to_table(v_raw, E'\n') AS line
          WHERE line ~* '^\s*(user|customer|caller|human|contact)\s*:');
END $$;
--> statement-breakpoint
-- True when the person asked not to be called again.
CREATE OR REPLACE FUNCTION dnc_is_opt_out(p_text text) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce(p_text, '') ~* (
    '(stop|quit) (calling|ringing)'
    || '|(don''?t|do not|never) (ever )?(call|ring|phone) (me|us|this number|here)'
    || '|(remove|delete|take) (me|my number|this number|us) (from|off) (your|the|this) ([a-z]+ )?list'
    || '|(put|add) (me|my number|this number|us) (on|to) (your|the) do[ -]?not[ -]?call'
    || '|do[ -]?not[ -]?call (list|registry|register)'
  );
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION dnc_trg_call() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  r jsonb := to_jsonb(NEW);
  v_user varchar := r ->> 'user_id';
  v_inbound boolean := lower(coalesce(r ->> 'call_direction', r ->> 'direction', '')) LIKE 'in%';
  v_phone text;
  v_key text;
  v_source text;
  v_reason text;
BEGIN
  BEGIN
    IF v_user IS NULL THEN RETURN NULL; END IF;
    IF lower(replace(coalesce(r ->> 'classification', ''), ' ', '_')) IN ('do_not_call', 'dnc') THEN
      v_source := 'call_classification';
      v_reason := 'The call was classified as "do not call"';
    ELSIF TG_OP = 'INSERT' OR (r -> 'transcript') IS DISTINCT FROM (to_jsonb(OLD) -> 'transcript') THEN
      IF dnc_is_opt_out(dnc_customer_text(r -> 'transcript')) THEN
        v_source := 'call_transcript';
        v_reason := 'Asked not to be called again during the call';
      END IF;
    END IF;
    IF v_source IS NULL THEN RETURN NULL; END IF;

    v_phone := CASE WHEN v_inbound THEN r ->> 'from_number'
                    ELSE coalesce(nullif(r ->> 'phone_number', ''), r ->> 'to_number') END;
    v_key := gc_phone_key(v_phone);
    IF v_key IS NULL THEN RETURN NULL; END IF;

    INSERT INTO dnc_entries (user_id, phone, match_key, source, reason, source_ref)
    VALUES (v_user, v_phone, v_key, v_source, v_reason, TG_TABLE_NAME || ':' || (r ->> 'id'))
    ON CONFLICT DO NOTHING;

    IF nullif(r ->> 'global_contact_id', '') IS NOT NULL THEN
      UPDATE global_contacts
      SET consent = jsonb_set(consent, '{call}', coalesce(consent -> 'call', '{}'::jsonb)
                      || jsonb_build_object('status', 'denied', 'at', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), 'source', v_source)),
          updated_at = now()
      WHERE id = r ->> 'global_contact_id' AND (consent -> 'call' ->> 'status') IS DISTINCT FROM 'denied';
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING '[CAL-01] DNC from call failed for %: %', TG_TABLE_NAME, SQLERRM;
  END;
  RETURN NULL;
END $$;
--> statement-breakpoint
DO $$
DECLARE v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['calls', 'twilio_openai_calls', 'plivo_calls', 'sip_calls'] LOOP
    IF to_regclass('public.' || v_table) IS NOT NULL THEN
      EXECUTE format('DROP TRIGGER IF EXISTS dnc_from_call_%s ON %I', v_table, v_table);
      EXECUTE format('CREATE TRIGGER dnc_from_call_%s AFTER INSERT OR UPDATE OF classification, transcript ON %I FOR EACH ROW EXECUTE FUNCTION dnc_trg_call()', v_table, v_table);
    END IF;
  END LOOP;
END $$;
