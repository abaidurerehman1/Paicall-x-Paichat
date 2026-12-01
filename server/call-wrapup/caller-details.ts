/**
 * The caller's own details (name, email) said during a call, read from the transcript by the wrap-up and
 * written to the call's contact and lead — only where they are missing, so a name someone typed is never replaced.
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";

export interface CallerDetails {
  firstName: string | null;
  lastName: string | null;
  email: string | null;
}

/** Added to the wrap-up prompt; the answer's "caller" field is read by `parseCallerDetails`. */
export const CALLER_DETAILS_PROMPT =
  "Also give the customer's own details if they clearly said them on the call: " +
  "\"caller\": {\"firstName\": string|null, \"lastName\": string|null, \"email\": string|null}. " +
  "Use null for anything not said; never guess, and never use the agent's or the business's name.";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
// A name: letters (any script), spaces, apostrophes, hyphens and dots; no digits or symbols.
const NAME = /^\p{L}[\p{L}\p{M}' .-]{0,59}$/u;

const cleanName = (v: unknown): string | null => {
  const s = typeof v === "string" ? v.trim().replace(/\s+/g, " ") : "";
  return s && NAME.test(s) ? s : null;
};

const cleanEmail = (v: unknown): string | null => {
  const s = typeof v === "string" ? v.trim().toLowerCase() : "";
  return s.length <= 200 && EMAIL.test(s) ? s : null;
};

/** The caller details in the wrap-up answer (a JSON object, possibly wrapped in text); null fields when absent or invalid. */
export function parseCallerDetails(raw: string): CallerDetails {
  let caller: any = null;
  try {
    caller = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1))?.caller;
  } catch {
    /* no details */
  }
  return { firstName: cleanName(caller?.firstName), lastName: cleanName(caller?.lastName), email: cleanEmail(caller?.email) };
}

/**
 * Puts what the caller said on the call's contact and lead where it is missing: the name when they have
 * none yet, the email when they have none (on the contact as an email identity, which keeps emails unique).
 * Returns what was added, e.g. ["name", "email"].
 */
export async function saveCallerDetails(userId: string, contactId: string | null, leadId: string | null, d: CallerDetails): Promise<string[]> {
  const added = new Set<string>();

  if (contactId && d.firstName) {
    const r = await utcQuery(pool,
      `UPDATE global_contacts SET first_name = $3, last_name = coalesce(last_name, $4), updated_at = now()
       WHERE id = $1 AND user_id = $2 AND coalesce(first_name, '') = '' AND coalesce(display_name, '') = ''`,
      [contactId, userId, d.firstName, d.lastName]);
    if (r.rowCount) added.add("name");
  }
  if (contactId && d.email) {
    const { rows } = await utcQuery(pool, `SELECT primary_email FROM global_contacts WHERE id = $1 AND user_id = $2`, [contactId, userId]);
    if (rows[0] && !rows[0].primary_email) {
      const { addIdentity, GlobalContactError } = await import("../services/global-contacts");
      // Taken by another contact: left alone (merging people is a person's decision).
      const ok = await addIdentity(userId, contactId, { type: "email", value: d.email }, "call").then(() => true, (e) => {
        if (e instanceof GlobalContactError) return false;
        throw e;
      });
      if (ok) added.add("email");
    }
  }

  if (leadId && d.firstName) {
    const r = await utcQuery(pool,
      `UPDATE leads SET first_name = $3, last_name = coalesce(nullif(last_name, ''), $4), updated_at = now() AT TIME ZONE 'UTC'
       WHERE id = $1 AND user_id = $2 AND coalesce(first_name, '') = ''`,
      [leadId, userId, d.firstName, d.lastName]);
    if (r.rowCount) added.add("name");
  }
  if (leadId && d.email) {
    const r = await utcQuery(pool,
      `UPDATE leads SET email = $3, updated_at = now() AT TIME ZONE 'UTC' WHERE id = $1 AND user_id = $2 AND coalesce(email, '') = ''`,
      [leadId, userId, d.email]);
    if (r.rowCount) added.add("email");
  }

  return [...added];
}
