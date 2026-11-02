/**
 * CMP-02: the pre-send check. Every marketing / outreach message (bulk email, automation email,
 * SMS and WhatsApp, inbox replies) asks here first.
 *
 *   marketing      blocked by any suppression of the address on the channel (or "all"), by a
 *                  recorded opt-out, and, when the workspace requires opt-in for the channel,
 *                  by missing consent.
 *   transactional  (replies, receipts, reminders the person asked for) blocked only by
 *                  suppressions that stop everything: STOP, hard bounces, complaints, manual.
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { matchKeyOf, normalizeAddress, type Category, type Channel } from "./addresses";
import { getConsentSettings } from "./consent";

export type PrecheckResult =
  | { allowed: true; address: string }
  | { allowed: false; address: string | null; reason: "invalid_address" | "suppressed" | "opted_out" | "no_consent"; detail: string };

const REASON_TEXT: Record<string, string> = {
  unsubscribe: "unsubscribed", preference_centre: "unsubscribed in the preference centre", stop: "replied STOP",
  hard_bounce: "the address bounced", complaint: "marked a message as spam", manual: "on the suppression list", import: "on the suppression list",
};

/** Checks many recipients of one channel at once (a campaign). Order is kept. */
export async function precheckRecipients(userId: string, channel: Channel, rawAddresses: string[], category: Category): Promise<PrecheckResult[]> {
  const normalized = rawAddresses.map((a) => normalizeAddress(channel, a));
  const keys = Array.from(new Set(normalized.filter((a): a is string => !!a).map(matchKeyOf)));
  const identityType = channel === "email" ? "email" : "phone";
  const [settings, sup, consent] = await Promise.all([
    getConsentSettings(userId),
    keys.length
      ? utcQuery(pool,
          `SELECT match_key, scope, reason FROM messaging_suppressions
           WHERE user_id = $1 AND match_key = ANY($2::text[]) AND channel IN ($3, 'all')`,
          [userId, keys, channel])
      : Promise.resolve({ rows: [] as any[] }),
    keys.length
      ? utcQuery(pool,
          `SELECT i.match_key, g.consent -> $3 ->> 'status' AS status
           FROM global_contact_identities i JOIN global_contacts g ON g.id = i.contact_id
           WHERE i.user_id = $1 AND i.type = $4 AND i.match_key = ANY($2::text[])`,
          [userId, keys, channel, identityType])
      : Promise.resolve({ rows: [] as any[] }),
  ]);
  const suppressed = new Map<string, { scope: string; reason: string }[]>();
  for (const r of sup.rows) suppressed.set(r.match_key, [...(suppressed.get(r.match_key) ?? []), r]);
  const consentOf = new Map<string, string | null>(consent.rows.map((r: any) => [r.match_key, r.status]));

  return normalized.map((address, i): PrecheckResult => {
    if (!address) return { allowed: false, address: null, reason: "invalid_address", detail: `"${rawAddresses[i]}" is not a valid ${channel === "email" ? "email address" : "phone number"}` };
    const key = matchKeyOf(address);
    const hit = (suppressed.get(key) ?? []).find((s) => s.scope === "all" || category === "marketing");
    if (hit) return { allowed: false, address, reason: "suppressed", detail: `Suppressed: ${REASON_TEXT[hit.reason] ?? hit.reason}` };
    if (category === "marketing") {
      const status = consentOf.get(key) ?? null;
      if (status === "denied") return { allowed: false, address, reason: "opted_out", detail: `Opted out of ${channel} marketing` };
      if (settings.requireOptIn[channel] && status !== "granted") {
        return { allowed: false, address, reason: "no_consent", detail: `No ${channel} marketing consent recorded (your settings require opt-in)` };
      }
    }
    return { allowed: true, address };
  });
}

export async function precheckRecipient(userId: string, channel: Channel, address: string, category: Category): Promise<PrecheckResult> {
  return (await precheckRecipients(userId, channel, [address], category))[0];
}
