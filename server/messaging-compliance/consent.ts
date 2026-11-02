/**
 * CMP-02: consent records per channel, and the workspace's consent settings.
 *
 * consent_events is the history (the proof); global_contacts.consent[channel] is the current
 * state other parts of the product already read (automations, WhatsApp sending, calls).
 */
import { z } from "zod";
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { matchKeyOf, type Channel } from "./addresses";

// ── Settings ─────────────────────────────────────────────────────────────────────────

export const consentSettingsSchema = z.object({
  /** Marketing on this channel needs recorded consent (granted), not just "no opt-out". */
  requireOptIn: z.object({ email: z.boolean(), sms: z.boolean(), whatsapp: z.boolean() }),
  /** Email sign-ups are confirmed by a link in an email before they count as consent. */
  doubleOptInEmail: z.boolean(),
});
export type ConsentSettings = z.infer<typeof consentSettingsSchema>;

export const DEFAULT_CONSENT_SETTINGS: ConsentSettings = {
  requireOptIn: { email: false, sms: false, whatsapp: false },
  doubleOptInEmail: false,
};

export function resolveConsentSettings(stored: unknown): ConsentSettings {
  const s = (stored && typeof stored === "object" ? stored : {}) as any;
  const parsed = consentSettingsSchema.safeParse({
    ...DEFAULT_CONSENT_SETTINGS,
    ...s,
    requireOptIn: { ...DEFAULT_CONSENT_SETTINGS.requireOptIn, ...(s.requireOptIn ?? {}) },
  });
  return parsed.success ? parsed.data : DEFAULT_CONSENT_SETTINGS;
}

export async function getConsentSettings(userId: string): Promise<ConsentSettings> {
  const { rows } = await utcQuery(pool, `SELECT messaging_consent FROM workspaces WHERE user_id = $1`, [userId]);
  return resolveConsentSettings(rows[0]?.messaging_consent);
}

export async function saveConsentSettings(userId: string, input: unknown): Promise<ConsentSettings> {
  const valid = consentSettingsSchema.parse(input);
  await utcQuery(pool,
    `INSERT INTO workspaces (user_id, messaging_consent) VALUES ($1, $2::jsonb)
     ON CONFLICT (user_id) DO UPDATE SET messaging_consent = EXCLUDED.messaging_consent, updated_at = now()`,
    [userId, JSON.stringify(valid)],
  );
  return valid;
}

// ── Contacts ─────────────────────────────────────────────────────────────────────────

type Db = Parameters<typeof utcQuery>[0];

/** The person (global contact) an address belongs to in this workspace, if any. */
export async function contactForAddress(db: Db, userId: string, address: string): Promise<string | null> {
  const type = address.includes("@") ? "email" : "phone";
  const { rows } = await utcQuery(db,
    `SELECT contact_id FROM global_contact_identities WHERE user_id = $1 AND type = $2 AND match_key = $3 LIMIT 1`,
    [userId, type, matchKeyOf(address)],
  );
  return rows[0]?.contact_id ?? null;
}

export type ConsentInput = {
  channel: Channel;
  address: string; // normalised
  status: "granted" | "denied" | "pending";
  method: string;
  source?: string | null;
  proof?: string | null;
  ip?: string | null;
  userAgent?: string | null;
  globalContactId?: string | null;
};

/**
 * Records a consent change: an event (the proof) and, when the address belongs to a known
 * person and the change is final (granted / denied), their current consent for the channel.
 */
export async function recordConsent(db: Db, userId: string, c: ConsentInput): Promise<void> {
  const contactId = c.globalContactId ?? (await contactForAddress(db, userId, c.address));
  await utcQuery(db,
    `INSERT INTO consent_events (user_id, global_contact_id, channel, address, match_key, status, method, source, proof, ip, user_agent)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [userId, contactId, c.channel, c.address, matchKeyOf(c.address), c.status, c.method, c.source?.slice(0, 300) ?? null,
     c.proof?.slice(0, 1000) ?? null, c.ip?.slice(0, 64) ?? null, c.userAgent?.slice(0, 300) ?? null],
  );
  if (contactId && c.status !== "pending") {
    const snapshot = {
      status: c.status, at: new Date().toISOString(), source: c.source || c.method,
      ...(c.proof ? { proof: c.proof.slice(0, 1000) } : {}), ...(c.status === "granted" ? { method: c.method } : {}),
    };
    await utcQuery(db,
      `UPDATE global_contacts SET consent = jsonb_set(consent, ARRAY[$2::text], $3::jsonb), updated_at = now() WHERE id = $1`,
      [contactId, c.channel, JSON.stringify(snapshot)],
    );
  }
}

/** Current consent of an address on a channel (from the person's record), or null when unknown. */
export async function currentConsent(userId: string, channel: Channel, address: string): Promise<string | null> {
  const contactId = await contactForAddress(pool, userId, address);
  if (!contactId) return null;
  const { rows } = await utcQuery(pool, `SELECT consent -> $2 ->> 'status' AS status FROM global_contacts WHERE id = $1`, [contactId, channel]);
  return rows[0]?.status ?? null;
}

/** All consent history and suppressions for a person (their emails and phones), for export. */
export async function consentProof(userId: string, contactId: string) {
  const { rows: contact } = await utcQuery(pool, `SELECT id, display_name, first_name, last_name, consent FROM global_contacts WHERE id = $1 AND user_id = $2`, [contactId, userId]);
  if (!contact[0]) return null;
  const { rows: ids } = await utcQuery(pool, `SELECT type, value, match_key FROM global_contact_identities WHERE contact_id = $1 AND type IN ('email', 'phone')`, [contactId]);
  const keys = ids.map((i: any) => i.match_key);
  const [events, suppressions] = await Promise.all([
    utcQuery(pool,
      `SELECT channel, address, status, method, source, proof, ip, user_agent, created_at FROM consent_events
       WHERE user_id = $1 AND (global_contact_id = $2 OR match_key = ANY($3::text[])) ORDER BY created_at`,
      [userId, contactId, keys]),
    utcQuery(pool,
      `SELECT channel, address, scope, reason, source, detail, created_at FROM messaging_suppressions
       WHERE user_id = $1 AND match_key = ANY($2::text[]) ORDER BY created_at`,
      [userId, keys]),
  ]);
  const c = contact[0];
  return {
    contact: { id: c.id, name: c.display_name || [c.first_name, c.last_name].filter(Boolean).join(" ") || null, addresses: ids.map((i: any) => ({ type: i.type, value: i.value })) },
    currentConsent: c.consent ?? {},
    events: events.rows.map((e: any) => ({
      channel: e.channel, address: e.address, status: e.status, method: e.method, source: e.source, proof: e.proof,
      ip: e.ip, userAgent: e.user_agent, at: e.created_at,
    })),
    suppressions: suppressions.rows.map((s: any) => ({ channel: s.channel, address: s.address, scope: s.scope, reason: s.reason, source: s.source, detail: s.detail, at: s.created_at })),
  };
}
