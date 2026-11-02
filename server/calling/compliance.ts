/**
 * CAL-01 / CAL-02: the compliance check in front of every outbound dial.
 *
 *   checkDial()       one dial (queue engines, test calls, automations). Records the attempt
 *                     when allowed, logs the reason when not. Serialised per number, so two
 *                     campaigns can't both slip under the call cap.
 *   screenContacts()  a whole campaign list before it goes to ElevenLabs batch calling.
 *   assertDialable()  last-line DNC check inside each provider's dial function.
 *
 * Decisions themselves are in decide.ts (pure). Docs: docs/CAL-01-02_CALLING_COMPLIANCE.md.
 */
import type { PoolClient } from "pg";
import { pool } from "../db";
import { locatePhone, isValidTimeZone } from "@shared/phone-timezone";
import { decideDial, type CampaignSchedule, type DialDecision, type DialFacts, type DialPurpose } from "./decide";
import { getWorkspaceCallingContext, type WorkspaceCallingContext } from "./settings";
import type { CallingWindow } from "./window";
import { utcQuery } from "../utils/utc-query";

export type { DialDecision, DialPurpose } from "./decide";

/** Same key as the CRM and the database (gc_phone_key): the last 10 digits. */
export function phoneMatchKey(phone: string | null | undefined): string | null {
  const digits = String(phone ?? "").replace(/\D/g, "");
  return digits.length >= 7 ? digits.slice(-10) : null;
}

export class DialBlockedError extends Error {
  readonly code = "DIAL_BLOCKED";
  constructor(readonly reason: string, message: string) {
    super(message);
    this.name = "DialBlockedError";
  }
}

// ── Country presets (small table, cached briefly) ─────────────────────────────────────

type CountryRule = { name: string; window: CallingWindow };
let countryCache: { at: number; rules: Map<string, CountryRule> } | null = null;

export async function countryRules(): Promise<Map<string, CountryRule>> {
  if (countryCache && Date.now() - countryCache.at < 60_000) return countryCache.rules;
  const { rows } = await utcQuery(pool, `SELECT country, name, days, start_time, end_time, holidays FROM calling_country_rules WHERE enabled`);
  const rules = new Map<string, CountryRule>(rows.map((r: any) => [r.country, {
    name: r.name,
    window: { days: r.days, start: r.start_time, end: r.end_time, holidays: r.holidays ?? [] },
  }]));
  countryCache = { at: Date.now(), rules };
  return rules;
}

export function invalidateCountryRules() {
  countryCache = null;
}

// ── Facts ────────────────────────────────────────────────────────────────────────────

type ContactFacts = { consent: { status?: string; basis?: string } | null; timezone: string | null };

async function dncFor(db: Pick<PoolClient, "query">, userId: string, keys: string[], platform: boolean) {
  const map = new Map<string, { source: string; reason: string | null }>();
  if (!keys.length) return map;
  const { rows } = await utcQuery(db,
    `SELECT DISTINCT ON (match_key) match_key, source, reason, user_id FROM dnc_entries
     WHERE match_key = ANY($2::text[]) AND (user_id = $1 OR ($3 AND user_id IS NULL))
     ORDER BY match_key, user_id NULLS LAST`,
    [userId, keys, platform],
  );
  for (const r of rows) map.set(r.match_key, { source: r.user_id ? r.source : "platform list", reason: r.reason });
  return map;
}

/** Consent and time zone of the people behind these numbers (by global contact id or phone). */
async function contactFactsFor(db: Pick<PoolClient, "query">, userId: string, byId: string[], byKey: string[]) {
  const ids = new Map<string, ContactFacts>();
  const keys = new Map<string, ContactFacts>();
  if (byId.length) {
    const { rows } = await utcQuery(db, `SELECT id, consent -> 'call' AS call, timezone FROM global_contacts WHERE user_id = $1 AND id = ANY($2::varchar[])`, [userId, byId]);
    for (const r of rows) ids.set(r.id, { consent: r.call, timezone: r.timezone });
  }
  if (byKey.length) {
    const { rows } = await utcQuery(db,
      `SELECT i.match_key, g.consent -> 'call' AS call, g.timezone
       FROM global_contact_identities i JOIN global_contacts g ON g.id = i.contact_id
       WHERE i.user_id = $1 AND i.type = 'phone' AND i.match_key = ANY($2::text[])`,
      [userId, byKey],
    );
    for (const r of rows) keys.set(r.match_key, { consent: r.call, timezone: r.timezone });
  }
  return { ids, keys };
}

async function attemptsFor(db: Pick<PoolClient, "query">, userId: string, keys: string[]) {
  const map = new Map<string, Date[]>();
  if (!keys.length) return map;
  const { rows } = await utcQuery(db,
    `SELECT match_key, created_at FROM call_attempts
     WHERE user_id = $1 AND match_key = ANY($2::text[]) AND created_at > now() - interval '7 days'`,
    [userId, keys],
  );
  for (const r of rows) {
    const list = map.get(r.match_key) ?? [];
    list.push(new Date(r.created_at));
    map.set(r.match_key, list);
  }
  return map;
}

function zonesFor(phone: string, contactTz: string | null, ws: WorkspaceCallingContext) {
  const loc = locatePhone(phone, ws.country);
  if (contactTz && isValidTimeZone(contactTz)) return { zones: [contactTz], country: loc.country };
  return { zones: loc.zones, country: loc.country };
}

// ── Logging ──────────────────────────────────────────────────────────────────────────

export type DialTarget = {
  phone: string;
  campaignId?: string | null;
  contactId?: string | null;
  globalContactId?: string | null;
};

async function logDecision(db: Pick<PoolClient, "query">, userId: string, purpose: DialPurpose, t: DialTarget, d: Exclude<DialDecision, { allowed: true }>) {
  await utcQuery(db,
    `INSERT INTO call_compliance_events (user_id, phone, decision, reason, detail, purpose, campaign_id, contact_id, retry_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [userId, t.phone, d.decision, d.reason, d.detail, purpose, t.campaignId ?? null, t.contactId ?? null, d.decision === "deferred" ? d.retryAt : null],
  );
  console.log(`[Calling compliance] ${d.decision} ${t.phone} (${purpose}${t.campaignId ? ` campaign ${t.campaignId}` : ""}): ${d.detail}`);
}

// ── One dial ─────────────────────────────────────────────────────────────────────────

export type DialRequest = DialTarget & {
  userId: string;
  purpose: DialPurpose;
  campaign?: CampaignSchedule | null;
  now?: Date;
};

/**
 * Decide, and record the outcome: an allowed dial is counted for the call cap; a blocked or
 * deferred one is logged with its reason. Call right before dialing.
 */
export async function checkDial(req: DialRequest): Promise<DialDecision> {
  const ws = await getWorkspaceCallingContext(req.userId);
  const key = phoneMatchKey(req.phone);
  const rules = await countryRules();
  const client = await pool.connect();
  try {
    await utcQuery(client, "BEGIN");
    if (key) await utcQuery(client, `SELECT pg_advisory_xact_lock(hashtext($1))`, [`dial:${req.userId}:${key}`]);
    const keys = key ? [key] : [];
    const [dnc, people, attempts] = await Promise.all([
      dncFor(client, req.userId, keys, ws.rules.platformDnc),
      contactFactsFor(client, req.userId, req.globalContactId ? [req.globalContactId] : [], req.globalContactId ? [] : keys),
      attemptsFor(client, req.userId, keys),
    ]);
    const person = (req.globalContactId ? people.ids.get(req.globalContactId) : key ? people.keys.get(key) : undefined) ?? null;
    const { zones, country } = zonesFor(req.phone, person?.timezone ?? null, ws);
    const decision = decideDial({
      purpose: req.purpose,
      now: req.now ?? new Date(),
      rules: ws.rules,
      dnc: key ? dnc.get(key) ?? null : null,
      consent: person?.consent ?? null,
      recentAttempts: key ? attempts.get(key) ?? [] : [],
      contactZones: zones,
      country,
      countryRule: country ? rules.get(country) ?? null : null,
      campaign: req.campaign ?? null,
    });
    if (decision.allowed) {
      // Test calls are exempt from the cap, so they aren't counted towards it either.
      if (key && req.purpose !== "test") {
        await utcQuery(client,
          `INSERT INTO call_attempts (user_id, match_key, purpose, campaign_id, contact_id) VALUES ($1, $2, $3, $4, $5)`,
          [req.userId, key, req.purpose, req.campaignId ?? null, req.contactId ?? null],
        );
      }
    } else {
      await logDecision(client, req.userId, req.purpose, req, decision);
    }
    await utcQuery(client, "COMMIT");
    return decision;
  } catch (err) {
    await utcQuery(client, "ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

// ── A campaign list (ElevenLabs batch calling) ─────────────────────────────────────

export type ScreenableContact = { id: string; phone: string; globalContactId?: string | null };
export type ScreenResult<T> = {
  dial: T[];
  blocked: { contact: T; reason: string; detail: string }[];
  deferred: { contact: T; reason: string; detail: string; retryAt: Date }[];
};

/**
 * Screens a campaign's contacts in bulk. Allowed contacts are counted as attempts (the batch
 * dials them); blocked contacts are marked "skipped"; deferred ones get contacts.next_call_at.
 * All outcomes are logged. Contacts already skipped are left out.
 */
export async function screenContacts<T extends ScreenableContact>(
  userId: string,
  campaign: CampaignSchedule & { id: string },
  contacts: T[],
  now = new Date(),
): Promise<ScreenResult<T>> {
  const result: ScreenResult<T> = { dial: [], blocked: [], deferred: [] };
  if (!contacts.length) return result;
  const ws = await getWorkspaceCallingContext(userId);
  const rules = await countryRules();
  const keys = Array.from(new Set(contacts.map((c) => phoneMatchKey(c.phone)).filter((k): k is string => !!k)));
  const gcIds = Array.from(new Set(contacts.map((c) => c.globalContactId).filter((v): v is string => !!v)));

  const client = await pool.connect();
  try {
    await utcQuery(client, "BEGIN");
    const [dnc, people, attempts] = await Promise.all([
      dncFor(client, userId, keys, ws.rules.platformDnc),
      contactFactsFor(client, userId, gcIds, keys),
      attemptsFor(client, userId, keys),
    ]);
    const counted = new Map<string, Date[]>(); // attempts added in this batch (same number twice)
    const attemptRows: [string, string][] = [];
    for (const c of contacts) {
      const key = phoneMatchKey(c.phone);
      const person = (c.globalContactId ? people.ids.get(c.globalContactId) : undefined) ?? (key ? people.keys.get(key) : undefined) ?? null;
      const { zones, country } = zonesFor(c.phone, person?.timezone ?? null, ws);
      const facts: DialFacts = {
        purpose: "campaign",
        now,
        rules: ws.rules,
        dnc: key ? dnc.get(key) ?? null : null,
        consent: person?.consent ?? null,
        recentAttempts: key ? [...(attempts.get(key) ?? []), ...(counted.get(key) ?? [])] : [],
        contactZones: zones,
        country,
        countryRule: country ? rules.get(country) ?? null : null,
        campaign,
      };
      const d = decideDial(facts);
      const target = { phone: c.phone, campaignId: campaign.id, contactId: c.id };
      if (d.allowed) {
        result.dial.push(c);
        if (key) {
          counted.set(key, [...(counted.get(key) ?? []), now]);
          attemptRows.push([key, c.id]);
        }
        continue;
      }
      await logDecision(client, userId, "campaign", target, d);
      if (d.decision === "blocked") result.blocked.push({ contact: c, reason: d.reason, detail: d.detail });
      else result.deferred.push({ contact: c, reason: d.reason, detail: d.detail, retryAt: d.retryAt });
    }

    if (attemptRows.length) {
      await utcQuery(client,
        `INSERT INTO call_attempts (user_id, match_key, purpose, campaign_id, contact_id)
         SELECT $1, k, 'campaign', $2, c FROM unnest($3::text[], $4::varchar[]) AS t(k, c)`,
        [userId, campaign.id, attemptRows.map((r) => r[0]), attemptRows.map((r) => r[1])],
      );
    }
    if (result.blocked.length) {
      await utcQuery(client, `UPDATE contacts SET status = 'skipped', next_call_at = NULL WHERE id = ANY($1::varchar[])`, [result.blocked.map((b) => b.contact.id)]);
    }
    for (const d of result.deferred) {
      await utcQuery(client, `UPDATE contacts SET next_call_at = $2 WHERE id = $1`, [d.contact.id, d.retryAt]);
    }
    if (result.dial.length) {
      await utcQuery(client, `UPDATE contacts SET next_call_at = NULL WHERE id = ANY($1::varchar[]) AND next_call_at IS NOT NULL`, [result.dial.map((c) => c.id)]);
    }
    await utcQuery(client, "COMMIT");
    return result;
  } catch (err) {
    await utcQuery(client, "ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

// ── Last line: inside each provider's dial function ─────────────────────────────────

/**
 * Throws DialBlockedError when the number is on the DNC list. Every function that places an
 * outbound call runs this first, whatever called it.
 */
export async function assertDialable(userId: string | null | undefined, phone: string): Promise<void> {
  const key = phoneMatchKey(phone);
  if (!key) return;
  const platform = userId ? (await getWorkspaceCallingContext(userId)).rules.platformDnc : true;
  const { rows } = await utcQuery(pool,
    `SELECT source, reason FROM dnc_entries WHERE match_key = $2 AND (user_id = $1 OR ($3 AND user_id IS NULL)) LIMIT 1`,
    [userId ?? null, key, platform],
  );
  if (rows[0]) {
    throw new DialBlockedError("dnc", `${phone} is on the do-not-call list (${rows[0].source}). The call was not placed.`);
  }
}

/** Campaign fields the checks need. */
export function scheduleOf(c: Partial<CampaignSchedule> & Record<string, any>): CampaignSchedule {
  return {
    scheduleEnabled: Boolean(c.scheduleEnabled),
    scheduleDays: c.scheduleDays ?? null,
    scheduleTimeStart: c.scheduleTimeStart ?? null,
    scheduleTimeEnd: c.scheduleTimeEnd ?? null,
    scheduleTimezone: c.scheduleTimezone ?? null,
  };
}
