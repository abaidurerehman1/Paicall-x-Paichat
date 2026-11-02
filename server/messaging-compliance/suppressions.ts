/**
 * CMP-02: suppression lists per workspace: per channel (email / sms / whatsapp) and global
 * ("all" channels). When the person chose it (unsubscribe, STOP, spam complaint) it is also a
 * consent event and, for a known person, sets their consent for the channel to "denied", so every
 * older check (automations, WhatsApp sending) agrees at once. Bounces and entries staff add are
 * facts about the address, not consent, and only live on the list.
 *
 * Who may lift a suppression:
 *   - the person themselves: the preference centre (unsubscribes) or START by SMS / WhatsApp (STOP);
 *   - staff: only entries they added by hand or imported. Bounces, complaints, unsubscribes and
 *     STOPs can't be removed by staff.
 */
import Papa from "papaparse";
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { addressFitsChannel, matchKeyOf, normalizeAddress, type Channel, type SuppressionChannel } from "./addresses";
import { recordConsent } from "./consent";

export const SUPPRESSION_REASONS = ["unsubscribe", "stop", "hard_bounce", "complaint", "manual", "import", "preference_centre"] as const;
export type SuppressionReason = (typeof SUPPRESSION_REASONS)[number];
/** Entries staff may remove (they added them). */
const STAFF_REMOVABLE: SuppressionReason[] = ["manual", "import"];
/** Reasons that only stop marketing; the rest stop every message on the channel. */
const MARKETING_ONLY: SuppressionReason[] = ["unsubscribe", "preference_centre"];
/** Reasons that are the person's own choice, recorded as consent withdrawn. */
const PERSON_CHOICE: SuppressionReason[] = ["unsubscribe", "preference_centre", "stop", "complaint"];

export class SuppressionError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export type SuppressInput = {
  channel: SuppressionChannel;
  address: string;
  reason: SuppressionReason;
  source?: string | null;
  detail?: string | null;
  scope?: "marketing" | "all";
};

/**
 * Adds (or strengthens) a suppression. Returns false when it was already in place with the
 * same or a wider scope. Never narrows an existing suppression.
 */
export async function suppress(userId: string, s: SuppressInput, opts: { ip?: string | null; userAgent?: string | null } = {}): Promise<boolean> {
  const address = normalizeAddress(s.channel, s.address);
  if (!address || !addressFitsChannel(s.channel, address)) throw new SuppressionError(400, `"${s.address}" is not a valid ${s.channel === "email" ? "email address" : s.channel === "all" ? "email or phone" : "phone number"}`);
  const scope = s.scope ?? (MARKETING_ONLY.includes(s.reason) ? "marketing" : "all");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await utcQuery(client,
      `INSERT INTO messaging_suppressions (user_id, channel, address, match_key, scope, reason, source, detail)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (user_id, channel, match_key) DO UPDATE SET
         scope = 'all', reason = EXCLUDED.reason, source = EXCLUDED.source, detail = EXCLUDED.detail, created_at = now()
         WHERE messaging_suppressions.scope = 'marketing' AND EXCLUDED.scope = 'all'
       RETURNING id`,
      [userId, s.channel, address, matchKeyOf(address), scope, s.reason, s.source?.slice(0, 300) ?? null, s.detail?.slice(0, 500) ?? null],
    );
    const changed = rows.length > 0;
    if (changed && PERSON_CHOICE.includes(s.reason)) {
      const channels: Channel[] = s.channel === "all"
        ? (address.includes("@") ? ["email"] : ["sms", "whatsapp"])
        : [s.channel];
      for (const channel of channels) {
        await recordConsent(client, userId, {
          channel, address, status: "denied", method: s.reason, source: s.source ?? null, proof: s.detail ?? null, ip: opts.ip, userAgent: opts.userAgent,
        });
      }
    }
    await client.query("COMMIT");
    return changed;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Lifts suppressions of an address on a channel because the person asked (preference centre,
 * START). Bounces and complaints stay: they describe the address, not a choice.
 */
export async function resubscribe(userId: string, channel: Channel, rawAddress: string, how: { method: "resubscribe" | "start" | "confirmed"; source: string; proof?: string | null; ip?: string | null; userAgent?: string | null }) {
  const address = normalizeAddress(channel, rawAddress);
  if (!address) throw new SuppressionError(400, "Invalid address");
  const lifts: SuppressionReason[] = how.method === "start" ? ["stop", "unsubscribe", "preference_centre"] : ["unsubscribe", "preference_centre", "stop"];
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rowCount } = await utcQuery(client,
      `DELETE FROM messaging_suppressions WHERE user_id = $1 AND channel = $2 AND match_key = $3 AND reason = ANY($4::text[])`,
      [userId, channel, matchKeyOf(address), lifts],
    );
    await recordConsent(client, userId, { channel, address, status: "granted", method: how.method, source: how.source, proof: how.proof, ip: how.ip, userAgent: how.userAgent });
    await client.query("COMMIT");
    return (rowCount ?? 0) > 0;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** Staff removal: only entries staff added (manual / import). */
export async function removeSuppression(userId: string, id: string, by: string) {
  const { rows } = await utcQuery(pool, `SELECT * FROM messaging_suppressions WHERE id = $1 AND user_id = $2`, [id, userId]);
  const row = rows[0];
  if (!row) throw new SuppressionError(404, "Not found");
  if (!STAFF_REMOVABLE.includes(row.reason)) {
    throw new SuppressionError(403, "Unsubscribes, STOP replies, bounces and complaints can't be removed by staff. The person can resubscribe through the preference centre or by texting START.");
  }
  await utcQuery(pool, `DELETE FROM messaging_suppressions WHERE id = $1`, [id]);
  console.log(`[Messaging compliance] ${by} removed ${row.channel} suppression of ${row.address} (${row.reason})`);
}

function suppressionRow(r: any) {
  return { id: r.id, channel: r.channel, address: r.address, scope: r.scope, reason: r.reason, source: r.source, detail: r.detail, createdAt: r.created_at, removable: STAFF_REMOVABLE.includes(r.reason) };
}

export async function listSuppressions(userId: string, opts: { channel?: string; search?: string; page?: number; pageSize?: number }) {
  const pageSize = Math.min(Math.max(opts.pageSize ?? 50, 1), 200);
  const page = Math.max(opts.page ?? 1, 1);
  const params: unknown[] = [userId];
  let filter = "";
  if (opts.channel && opts.channel !== "any") { params.push(opts.channel); filter += ` AND channel = $${params.length}`; }
  if (opts.search?.trim()) { params.push(`%${opts.search.trim().toLowerCase()}%`); filter += ` AND (lower(address) LIKE $${params.length} OR match_key LIKE $${params.length})`; }
  const [list, count] = await Promise.all([
    utcQuery(pool, `SELECT * FROM messaging_suppressions WHERE user_id = $1${filter} ORDER BY created_at DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`, params),
    utcQuery(pool, `SELECT count(*)::int AS n FROM messaging_suppressions WHERE user_id = $1${filter}`, params),
  ]);
  return { data: list.rows.map(suppressionRow), total: count.rows[0].n, page, pageSize };
}

/** CSV with columns address (or email / phone), optional channel (email, sms, whatsapp, all) and reason. */
export async function importSuppressions(userId: string, csv: string, defaultChannel: SuppressionChannel, by: string) {
  const parsed = Papa.parse<Record<string, string>>(csv.replace(/^﻿/, ""), { header: true, skipEmptyLines: true, transformHeader: (h) => h.trim().toLowerCase() });
  if (parsed.data.length > 100_000) throw new SuppressionError(400, "The file has more than 100,000 rows. Split it into smaller files.");
  const result = { added: 0, alreadySuppressed: 0, invalid: 0, total: parsed.data.length };
  for (const row of parsed.data) {
    const address = row.address || row.email || row.phone || row.number || Object.values(row)[0] || "";
    const channelRaw = (row.channel || "").trim().toLowerCase();
    const channel = (["email", "sms", "whatsapp", "all"].includes(channelRaw) ? channelRaw : defaultChannel) as SuppressionChannel;
    try {
      const added = await suppress(userId, { channel, address, reason: "import", source: `Imported by ${by}`, detail: row.reason || null });
      if (added) result.added++; else result.alreadySuppressed++;
    } catch (err) {
      if (err instanceof SuppressionError) result.invalid++;
      else throw err;
    }
  }
  return result;
}

export async function exportSuppressions(userId: string): Promise<string> {
  const { rows } = await utcQuery(pool, `SELECT channel, address, scope, reason, source, detail, created_at FROM messaging_suppressions WHERE user_id = $1 ORDER BY created_at`, [userId]);
  return Papa.unparse({
    fields: ["channel", "address", "scope", "reason", "source", "detail", "added_at"],
    data: rows.map((r: any) => [r.channel, r.address, r.scope, r.reason, r.source ?? "", r.detail ?? "", new Date(r.created_at).toISOString()]),
  });
}
