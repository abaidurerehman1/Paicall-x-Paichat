/**
 * CAL-02: consent records on contacts (global_contacts.consent[channel]).
 * { status, at, source, basis?, proof? } — basis says why calling is allowed.
 */
import type { ConsentBasis, ContactConsent } from "@shared/schema";
import { isValidTimeZone } from "@shared/phone-timezone";
import { utcQuery } from "../utils/utc-query";

export const CONSENT_BASES: ConsentBasis[] = ["opt_in", "existing_customer", "b2b", "other"];

const BASIS_ALIASES: Record<string, ConsentBasis> = {
  opt_in: "opt_in", optin: "opt_in", "opt-in": "opt_in", consent: "opt_in", yes: "opt_in",
  existing_customer: "existing_customer", customer: "existing_customer", "existing customer": "existing_customer",
  b2b: "b2b", business: "b2b",
  other: "other",
};

export function parseBasis(v: unknown): ConsentBasis | null {
  if (typeof v !== "string") return null;
  return BASIS_ALIASES[v.trim().toLowerCase().replace(/\s+/g, " ")] ?? BASIS_ALIASES[v.trim().toLowerCase().replace(/[\s-]+/g, "_")] ?? null;
}

/** A date the user gave (YYYY-MM-DD or ISO) as ISO, or null when it can't be read. */
export function parseConsentDate(v: unknown): string | null {
  if (typeof v !== "string" || !v.trim()) return null;
  const d = new Date(v.trim());
  return Number.isNaN(d.getTime()) || d.getTime() > Date.now() + 86_400_000 ? null : d.toISOString();
}

export class ConsentInputError extends Error {}

/**
 * Validates a consent record from the API. Granted call consent may carry basis / source /
 * date / proof; "at" defaults to now and "source" to "manual".
 */
export function normalizeConsent(value: any, defaults: { source: string }): ContactConsent {
  const status = value?.status;
  if (status !== "granted" && status !== "denied") throw new ConsentInputError("Consent status must be granted or denied");
  const out: ContactConsent = {
    status,
    at: value?.at ? parseConsentDate(String(value.at)) ?? undefined : new Date().toISOString(),
    source: typeof value?.source === "string" && value.source.trim() ? value.source.trim().slice(0, 200) : defaults.source,
  };
  if (value?.at && !out.at) throw new ConsentInputError("Consent date is not a valid date");
  if (value?.basis !== undefined && value.basis !== null && value.basis !== "") {
    const basis = parseBasis(value.basis);
    if (!basis) throw new ConsentInputError(`Consent basis must be one of: ${CONSENT_BASES.join(", ")}`);
    out.basis = basis;
  }
  if (typeof value?.proof === "string" && value.proof.trim()) out.proof = value.proof.trim().slice(0, 1000);
  return out;
}

export function normalizeTimezone(v: unknown): string | null {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v !== "string" || !isValidTimeZone(v.trim())) throw new ConsentInputError("Time zone must be an IANA name such as America/Chicago");
  return v.trim();
}

// ── Contact upload (CSV) ─────────────────────────────────────────────────────────────

/** CSV columns read as compliance data (not custom fields). */
export const COMPLIANCE_COLUMNS = ["consent_basis", "consent_source", "consent_date", "consent_proof", "timezone", "time_zone"];

export type ImportedCompliance = { basis?: string; source?: string; date?: string; proof?: string; timezone?: string };

/** The compliance columns of one CSV row, or null when it has none. */
export function complianceFromRow(row: Record<string, any>): ImportedCompliance | null {
  const get = (k: string) => {
    const v = row[k] ?? row[k.toUpperCase()] ?? row[k.replace(/_(\w)/g, (_, c) => c.toUpperCase())];
    return typeof v === "string" && v.trim() ? v.trim() : undefined;
  };
  const out: ImportedCompliance = {
    basis: get("consent_basis"), source: get("consent_source"), date: get("consent_date"), proof: get("consent_proof"),
    timezone: get("timezone") ?? get("time_zone"),
  };
  return Object.values(out).some(Boolean) ? out : null;
}

const DENIED_VALUES = new Set(["denied", "opted_out", "opt_out", "opt-out", "no", "dnc", "do_not_call"]);

/**
 * Writes uploaded consent / time zones onto the people behind the new campaign contacts.
 * An existing opt-out is never overwritten by an import. Returns how many people were updated
 * and the rows whose values could not be read.
 */
export async function applyImportedCompliance(
  db: Parameters<typeof utcQuery>[0],
  userId: string,
  items: { globalContactId: string | null; data: ImportedCompliance }[],
): Promise<{ updated: number; invalid: string[] }> {
  let updated = 0;
  const invalid: string[] = [];
  for (const { globalContactId, data } of items) {
    if (!globalContactId) continue;
    let consent: ContactConsent | null = null;
    if (data.basis) {
      const denied = DENIED_VALUES.has(data.basis.toLowerCase());
      const basis = denied ? null : parseBasis(data.basis);
      if (!denied && !basis) {
        invalid.push(`consent_basis "${data.basis}"`);
      } else {
        const at = data.date ? parseConsentDate(data.date) : null;
        if (data.date && !at) invalid.push(`consent_date "${data.date}"`);
        consent = {
          status: denied ? "denied" : "granted",
          at: at ?? new Date().toISOString(),
          source: data.source?.slice(0, 200) || "contact upload",
          ...(basis ? { basis } : {}),
          ...(data.proof ? { proof: data.proof.slice(0, 1000) } : {}),
        };
      }
    }
    let timezone: string | null = null;
    if (data.timezone) {
      if (isValidTimeZone(data.timezone)) timezone = data.timezone;
      else invalid.push(`timezone "${data.timezone}"`);
    }
    if (!consent && !timezone) continue;
    const { rows } = await utcQuery(db,
      `UPDATE global_contacts SET
         consent = CASE WHEN $3::jsonb IS NULL OR (consent -> 'call' ->> 'status') = 'denied' THEN consent
                        ELSE jsonb_set(consent, '{call}', $3::jsonb) END,
         timezone = coalesce($4, timezone),
         updated_at = now()
       WHERE id = $1 AND user_id = $2 RETURNING id`,
      [globalContactId, userId, consent ? JSON.stringify(consent) : null, timezone],
    );
    updated += rows.length;
  }
  return { updated, invalid: Array.from(new Set(invalid)).slice(0, 20) };
}
