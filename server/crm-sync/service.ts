/**
 * INB-11: two-way sync with an external CRM — HubSpot (server/integrations/providers/hubspot.ts).
 *
 * Every few seconds (CRM_SYNC_MS, default 15 s) for each connected HubSpot account, one instance at a time:
 *   1. pull   contacts changed in HubSpot since the cursor → leads here (new ones through lead intake, source
 *             "External CRM", without an instant response; existing ones updated by the field mapping)
 *   2. push   leads created / changed here → HubSpot contacts (matched by email, then phone), and optionally a deal
 *   3. log    each finished call → a HubSpot call on the contact (outcome, summary, duration, link to the recording);
 *             each conversation's new messages → a note, once the conversation has been quiet for a few minutes
 *
 * crm_links remembers which lead is which contact and a fingerprint of what was last exchanged, so changes are not
 * sent back and forth. When both sides changed since the last sync, the conflict rule decides (shared/crm-sync.ts).
 * Leads updated in the 30 days before connecting are pushed; HubSpot's existing contacts come in only when changed.
 *
 * When HubSpot's record limit is reached (402: no more calls / notes), call and note logging pauses for an hour at a
 * time and the owner is told once; contacts keep syncing. Unlogged calls are picked up again when there is room.
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { getDomain } from "../utils/domain";
import { contextForConnection, markConnectionBroken, writeLog } from "../integrations/service";
import { ConnectionBrokenError, type ProviderContext } from "../integrations/types";
import { HubSpotError, hubspotApi, type RemoteContact } from "../integrations/providers/hubspot";
import { noteProviderError } from "../services/provider-health";
import {
  callActivity, CrmSyncInputError, fromRemote, messagesNote, normalizeCrmSyncSettings, resolveConflict, toRemote, valuesHash,
  type CrmSyncSettings, type LocalLead,
} from "@shared/crm-sync";
import { stageKey } from "@shared/funnel";

const JOB_MS = Math.max(Number(process.env.CRM_SYNC_MS) || 15_000, 1000);
const MESSAGES_SETTLE_MS = Number(process.env.CRM_MESSAGES_SETTLE_MS) || 5 * 60_000;
const CALL_SETTLE_MS = Number(process.env.CRM_CALL_SETTLE_MS) || 2 * 60_000;
const BACKFILL_DAYS = 30;
/** Calls and conversations are logged from up to this far back (a day before connecting, at most a few days). */
const ACTIVITY_LOOKBACK_MS = 3 * 86_400_000;
const PUSH_BATCH = 100;
const PULL_PAGES = 5;
const PULL_OVERLAP_MS = 30_000; // HubSpot's search index lags a few seconds behind writes
const LIVE_CALL = ["pending", "queued", "initiated", "connecting", "ringing", "in-progress", "in_progress", "answered", "active"];
const CALL_TABLES = ["calls", "plivo_calls", "twilio_openai_calls", "sip_calls"];
const SUPPORTED = ["hubspot"];

/** While HubSpot's record limit is reached, calls and notes are tried again only this often. */
const ACTIVITY_PAUSE_MS = Number(process.env.CRM_ACTIVITY_PAUSE_MS) || 60 * 60_000;
/** connection id → until when call / note logging is paused, and why (shown as the sync's last error). */
const activityPaused = new Map<string, { until: number; message: string }>();

export class CrmSyncError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

// ── State and settings ───────────────────────────────────────────────────────────────

export async function ensureSyncState(connectionId: string, userId: string) {
  await utcQuery(pool,
    `INSERT INTO crm_sync_states (connection_id, user_id, settings, pull_cursor, activity_cursor) VALUES ($1, $2, '{}'::jsonb, now(), now())
     ON CONFLICT (connection_id) DO NOTHING`, [connectionId, userId]);
}

async function ownConnection(userId: string, connectionId: string) {
  const { rows } = await utcQuery(pool,
    `SELECT id, provider, status, account_label FROM integration_connections WHERE id = $1 AND user_id = $2 AND provider = ANY ($3::text[])`,
    [connectionId, userId, SUPPORTED]);
  if (!rows[0]) throw new CrmSyncError(404, "CRM connection not found");
  return rows[0];
}

export async function getSyncSettings(userId: string, connectionId: string) {
  const c = await ownConnection(userId, connectionId);
  await ensureSyncState(connectionId, userId);
  const { rows } = await utcQuery(pool, `SELECT * FROM crm_sync_states WHERE connection_id = $1`, [connectionId]);
  const s = rows[0];
  const { rows: counts } = await utcQuery(pool,
    `SELECT local_type, count(*)::int AS n FROM crm_links WHERE connection_id = $1 AND remote_id <> '-' GROUP BY 1`, [connectionId]);
  return {
    connection: { id: c.id, provider: c.provider, status: c.status, label: c.account_label },
    settings: normalizeCrmSyncSettings(s.settings),
    status: {
      lastPushAt: s.last_push_at, lastPullAt: s.last_pull_at, lastError: s.last_error,
      linked: Object.fromEntries(counts.map((x) => [x.local_type, x.n])) as Record<string, number>,
    },
  };
}

export async function saveSyncSettings(userId: string, connectionId: string, raw: unknown) {
  await ownConnection(userId, connectionId);
  await ensureSyncState(connectionId, userId);
  const { rows } = await utcQuery(pool, `SELECT settings FROM crm_sync_states WHERE connection_id = $1`, [connectionId]);
  let next: CrmSyncSettings;
  try {
    next = normalizeCrmSyncSettings(raw, normalizeCrmSyncSettings(rows[0]?.settings ?? {}));
  } catch (e) {
    if (e instanceof CrmSyncInputError) throw new CrmSyncError(400, e.message);
    throw e;
  }
  await utcQuery(pool, `UPDATE crm_sync_states SET settings = $2::jsonb, updated_at = now() WHERE connection_id = $1`, [connectionId, JSON.stringify(next)]);
  return getSyncSettings(userId, connectionId);
}

/** Runs one connection's sync now (the "Sync now" button). */
export async function syncNow(userId: string, connectionId: string) {
  await ownConnection(userId, connectionId);
  await ensureSyncState(connectionId, userId);
  const stats = await syncConnection(connectionId);
  if (!stats) throw new CrmSyncError(409, "A sync of this connection is already running, or it is not connected");
  return stats;
}

// ── Leads ────────────────────────────────────────────────────────────────────────────

const leadOf = (l: any): LocalLead => ({
  firstName: l.first_name, lastName: l.last_name, email: l.email, phone: l.phone || null, company: l.company, stage: l.stage,
  sourceLabel: l.source_label, language: l.language, country: l.country, product: l.product, customFields: l.custom_fields,
});

const COLUMN: Record<string, string> = {
  firstName: "first_name", lastName: "last_name", email: "email", phone: "phone", company: "company", stage: "stage",
  sourceLabel: "source_label", language: "language", country: "country", product: "product",
};

/** Writes the CRM's values onto a lead (only the mapped fields it brings). Returns the updated lead. */
async function applyRemote(userId: string, leadId: string, contact: RemoteContact, settings: CrmSyncSettings) {
  const { fields, custom } = fromRemote(contact.properties, settings.mapping);
  const sets: string[] = [];
  const values: unknown[] = [leadId, userId];
  for (const [field, value] of Object.entries(fields)) {
    const col = COLUMN[field];
    if (!col) continue;
    let v: string | null = value ?? null;
    if (field === "stage" && v) v = stageKey(v);
    if (field === "email" && v) v = v.toLowerCase();
    values.push(field === "phone" ? (v ?? "") : v);
    sets.push(`${col} = $${values.length}`);
  }
  if (Object.keys(custom).length) {
    values.push(JSON.stringify(custom));
    sets.push(`custom_fields = coalesce(custom_fields, '{}'::jsonb) || $${values.length}::jsonb`);
  }
  if (!sets.length) {
    const { rows } = await utcQuery(pool, `SELECT * FROM leads WHERE id = $1 AND user_id = $2`, values);
    return rows[0];
  }
  const { rows } = await utcQuery(pool,
    `UPDATE leads SET ${sets.join(", ")}, updated_at = now() AT TIME ZONE 'UTC' WHERE id = $1 AND user_id = $2 RETURNING *`, values);
  return rows[0];
}

async function saveLink(c: { connectionId: string; userId: string }, localType: string, localId: string, remoteType: string, remoteId: string,
  pushedHash: string | null, remoteUpdatedAt: Date | null) {
  await utcQuery(pool,
    `INSERT INTO crm_links (user_id, connection_id, local_type, local_id, remote_type, remote_id, pushed_hash, remote_updated_at, synced_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now())
     ON CONFLICT (connection_id, local_type, local_id, remote_type) DO UPDATE SET
       remote_id = EXCLUDED.remote_id, pushed_hash = coalesce(EXCLUDED.pushed_hash, crm_links.pushed_hash),
       remote_updated_at = coalesce(EXCLUDED.remote_updated_at, crm_links.remote_updated_at), synced_at = now()`,
    [c.userId, c.connectionId, localType, localId, remoteType, remoteId, pushedHash, remoteUpdatedAt]);
}

/** The CRM properties a contact's fingerprint covers (what we send), from the CRM's side. */
const remoteSide = (contact: RemoteContact, s: CrmSyncSettings) => {
  const out: Record<string, string | null> = {};
  for (const m of s.mapping) if (m.direction !== "pull") out[m.remote] = contact.properties[m.remote] ?? null;
  return out;
};
const pushedSide = (lead: any, s: CrmSyncSettings) => toRemote(leadOf(lead), s.mapping);

/** Our version wins over the CRM's: send it now (the push only looks at leads changed since their last sync). */
async function sendOurs(ctx: ProviderContext, c: { connectionId: string; userId: string }, leadId: string, contactId: string, s: CrmSyncSettings) {
  const { rows } = await utcQuery(pool, `SELECT * FROM leads WHERE id = $1 AND user_id = $2`, [leadId, c.userId]);
  if (!rows[0]) return;
  const values = pushedSide(rows[0], s);
  const updated = await hubspotApi.updateContact(ctx, contactId, values);
  await saveLink(c, "lead", leadId, "contact", contactId, valuesHash(values), updated.updatedAt);
}

// 1. Pull

async function pull(ctx: ProviderContext, state: any, s: CrmSyncSettings) {
  const link = { connectionId: ctx.connectionId, userId: ctx.userId };
  const properties = s.mapping.map((m) => m.remote);
  let since = new Date((state.pull_cursor ? new Date(state.pull_cursor).getTime() : Date.now()) - PULL_OVERLAP_MS);
  let cursor: Date | null = state.pull_cursor ? new Date(state.pull_cursor) : null;
  let created = 0, updated = 0;
  let after: string | undefined;
  for (let page = 0; page < PULL_PAGES; page++) {
    const { contacts, next } = await hubspotApi.changedContacts(ctx, since, properties, after);
    for (const contact of contacts) {
      if (!cursor || contact.updatedAt > cursor) cursor = contact.updatedAt;
      const r = await pullOne(ctx, link, contact, s);
      if (r === "created") created++;
      if (r === "updated") updated++;
    }
    if (!next) break;
    after = next;
  }
  if (cursor) await utcQuery(pool, `UPDATE crm_sync_states SET pull_cursor = $2, last_pull_at = now(), updated_at = now() WHERE connection_id = $1`, [ctx.connectionId, cursor]);
  return { created, updated };
}

async function pullOne(ctx: ProviderContext, c: { connectionId: string; userId: string }, contact: RemoteContact, s: CrmSyncSettings): Promise<"created" | "updated" | "skipped"> {
  const { rows: links } = await utcQuery(pool,
    `SELECT k.*, l.updated_at AS lead_updated_at FROM crm_links k JOIN leads l ON l.id = k.local_id
     WHERE k.connection_id = $1 AND k.remote_type = 'contact' AND k.remote_id = $2 AND k.local_type = 'lead' LIMIT 1`, [c.connectionId, contact.id]);
  const k = links[0];
  if (k) {
    if (k.remote_updated_at && contact.updatedAt.getTime() <= new Date(k.remote_updated_at).getTime()) return "skipped";
    // Our own push coming back (or a change to unmapped properties): nothing to take.
    if (k.pushed_hash && valuesHash(remoteSide(contact, s)) === k.pushed_hash) {
      await utcQuery(pool, `UPDATE crm_links SET remote_updated_at = $2 WHERE id = $1`, [k.id, contact.updatedAt]);
      return "skipped";
    }
    const winner = resolveConflict(s.conflictRule, new Date(k.lead_updated_at), contact.updatedAt, new Date(k.synced_at));
    if (winner === "local") {
      await sendOurs(ctx, c, k.local_id, contact.id, s);
      return "skipped";
    }
    const lead = await applyRemote(c.userId, k.local_id, contact, s);
    await saveLink(c, "lead", k.local_id, "contact", contact.id, valuesHash(pushedSide(lead, s)), contact.updatedAt);
    return "updated";
  }

  const email = contact.properties.email?.trim().toLowerCase() || null;
  const phone = contact.properties.phone?.trim() || contact.properties.mobilephone?.trim() || null;
  if (!email && !phone) return "skipped";
  // A lead we already have (not linked yet): link it, newest values win.
  const { rows: same } = await utcQuery(pool,
    `SELECT * FROM leads WHERE user_id = $1 AND (($2::text IS NOT NULL AND lower(email) = $2) OR ($3::text IS NOT NULL AND gc_phone_key(phone) = gc_phone_key($3)))
       AND NOT EXISTS (SELECT 1 FROM crm_links k WHERE k.connection_id = $4 AND k.local_type = 'lead' AND k.local_id = leads.id AND k.remote_type = 'contact')
     ORDER BY updated_at DESC LIMIT 1`, [c.userId, email, phone, c.connectionId]);
  if (same[0]) {
    const winner = resolveConflict(s.conflictRule, new Date(same[0].updated_at), contact.updatedAt, null);
    if (winner === "local") {
      await sendOurs(ctx, c, same[0].id, contact.id, s);
      return "updated";
    }
    const lead = await applyRemote(c.userId, same[0].id, contact, s);
    await saveLink(c, "lead", lead.id, "contact", contact.id, valuesHash(pushedSide(lead, s)), contact.updatedAt);
    return "updated";
  }
  if (!s.pullContacts) return "skipped";
  const { fields } = fromRemote(contact.properties, s.mapping);
  const [{ builtInSource }, { ingestLead }] = await Promise.all([import("../inbound/sources"), import("../inbound/intake")]);
  const out = await ingestLead(c.userId, await builtInSource(c.userId, "crm_sync"), {
    firstName: fields.firstName ?? undefined, lastName: fields.lastName ?? undefined, email: email ?? undefined, phone: phone ?? undefined,
    company: fields.company ?? undefined, externalId: `hubspot:${contact.id}`,
  }, { respond: false });
  const lead = await applyRemote(c.userId, out.leadId, contact, s);
  await saveLink(c, "lead", out.leadId, "contact", contact.id, valuesHash(pushedSide(lead, s)), contact.updatedAt);
  return "created";
}

// 2. Push

async function push(ctx: ProviderContext, state: any, s: CrmSyncSettings) {
  const c = { connectionId: ctx.connectionId, userId: ctx.userId };
  const from = new Date(new Date(state.created_at).getTime() - BACKFILL_DAYS * 86_400_000);
  const { rows } = await utcQuery(pool,
    `SELECT l.*, k.id AS link_id, k.remote_id, k.pushed_hash, d.remote_id AS deal_id, d.pushed_hash AS deal_hash
     FROM leads l
     LEFT JOIN crm_links k ON k.connection_id = $1 AND k.local_type = 'lead' AND k.local_id = l.id AND k.remote_type = 'contact'
     LEFT JOIN crm_links d ON d.connection_id = $1 AND d.local_type = 'lead' AND d.local_id = l.id AND d.remote_type = 'deal'
     WHERE l.user_id = $2 AND l.updated_at >= $3 AND (k.id IS NULL OR l.updated_at > k.synced_at)
       AND (coalesce(l.email, '') <> '' OR coalesce(l.phone, '') <> '')
     ORDER BY l.updated_at LIMIT $4`, [c.connectionId, c.userId, from, PUSH_BATCH]);
  let sent = 0;
  for (const lead of rows) {
    const values = pushedSide(lead, s);
    const hash = valuesHash(values);
    let contactId: string | null = lead.remote_id ?? null;
    if (contactId && hash === lead.pushed_hash) {
      await utcQuery(pool, `UPDATE crm_links SET synced_at = now() WHERE id = $1`, [lead.link_id]);
    } else {
      let contact: RemoteContact | null = null;
      if (contactId) {
        contact = await hubspotApi.updateContact(ctx, contactId, values).catch((e) => {
          if (e?.status === 404) return null; // deleted in HubSpot: find or create it again
          throw e;
        });
      }
      if (!contact) {
        const found = await hubspotApi.findContact(ctx, { email: lead.email, phone: lead.phone || null }, s.mapping.map((m) => m.remote));
        if (found && resolveConflict(s.conflictRule, new Date(lead.updated_at), found.updatedAt, null) === "remote") {
          // HubSpot has the newer version of this person: take it instead of overwriting it.
          const updated = await applyRemote(c.userId, lead.id, found, s);
          await saveLink(c, "lead", lead.id, "contact", found.id, valuesHash(pushedSide(updated, s)), found.updatedAt);
          continue;
        }
        contact = found ? await hubspotApi.updateContact(ctx, found.id, values) : await hubspotApi.createContact(ctx, values);
      }
      contactId = contact.id;
      await saveLink(c, "lead", lead.id, "contact", contact.id, hash, contact.updatedAt);
      sent++;
    }
    if (s.pushDeals && contactId && Number(lead.deal_value) > 0) {
      const name = [lead.first_name, lead.last_name].filter(Boolean).join(" ") || lead.email || lead.phone;
      const deal: Record<string, string> = {
        dealname: `${name}${lead.product ? ` · ${lead.product}` : ""}`.slice(0, 200), amount: String(Number(lead.deal_value)),
        pipeline: s.dealPipeline, dealstage: s.dealStage,
      };
      const dealHash = valuesHash({ dealname: deal.dealname, amount: deal.amount });
      if (dealHash !== lead.deal_hash) {
        // The stage is set when the deal is created; afterwards it is HubSpot's to move.
        const props = lead.deal_id ? { dealname: deal.dealname, amount: deal.amount } : deal;
        const id = await hubspotApi.upsertDeal(ctx, lead.deal_id ?? null, contactId, props);
        await saveLink(c, "lead", lead.id, "deal", id, dealHash, null);
      }
    }
  }
  await utcQuery(pool, `UPDATE crm_sync_states SET last_push_at = now(), updated_at = now() WHERE connection_id = $1`, [c.connectionId]);
  return { sent };
}

// 3. Activities

/** The HubSpot contact of a person (through their lead), or null when the lead isn't synced (yet). */
async function contactOfPerson(connectionId: string, userId: string, globalContactId: string | null): Promise<{ remoteId: string | null; hasLead: boolean }> {
  if (!globalContactId) return { remoteId: null, hasLead: false };
  const { rows } = await utcQuery(pool,
    `SELECT l.id, k.remote_id FROM leads l
     LEFT JOIN crm_links k ON k.connection_id = $1 AND k.local_type = 'lead' AND k.local_id = l.id AND k.remote_type = 'contact'
     WHERE l.user_id = $2 AND l.global_contact_id = $3 ORDER BY (k.remote_id IS NOT NULL) DESC, l.updated_at DESC LIMIT 1`,
    [connectionId, userId, globalContactId]);
  return { remoteId: rows[0]?.remote_id ?? null, hasLead: Boolean(rows[0]) };
}

async function agentName(sourceType: string | null, sourceId: string | null): Promise<string | null> {
  if (!sourceType || !sourceId || !CALL_TABLES.includes(sourceType)) return null;
  const { rows } = await pool.query(`SELECT a.name FROM ${sourceType} t JOIN agents a ON a.id = t.agent_id WHERE t.id = $1`, [sourceId]).catch(() => ({ rows: [] as any[] }));
  return rows[0]?.name ?? null;
}

/** Where activity logging looks from: links (not a cursor) say what was logged, so this only bounds the scan. */
const activityFrom = (state: any) =>
  new Date(Math.max(new Date(state.created_at).getTime() - 86_400_000, Date.now() - ACTIVITY_LOOKBACK_MS));

async function logCalls(ctx: ProviderContext, state: any) {
  const c = { connectionId: ctx.connectionId, userId: ctx.userId };
  const from = activityFrom(state);
  const { rows } = await utcQuery(pool,
    `SELECT m.id, m.conversation_id, m.direction, m.delivery_status, m.body, m.metadata, m.occurred_at, m.source_type, m.source_id, cv.global_contact_id,
            cv.contact_address
     FROM conversation_messages m JOIN conversations cv ON cv.id = m.conversation_id
     WHERE m.user_id = $1 AND m.kind = 'call' AND m.occurred_at >= $2 AND NOT (coalesce(m.delivery_status, 'pending') = ANY ($3::text[]))
       AND (m.metadata ? 'classification' OR m.updated_at < (now() AT TIME ZONE 'UTC') - make_interval(secs => $4))
       AND NOT EXISTS (SELECT 1 FROM crm_links k WHERE k.connection_id = $5 AND k.local_type = 'call' AND k.local_id = m.id)
     ORDER BY m.occurred_at LIMIT 50`, [c.userId, from, LIVE_CALL, CALL_SETTLE_MS / 1000, c.connectionId]);
  let logged = 0;
  for (const m of rows) {
    const who = await contactOfPerson(c.connectionId, c.userId, m.global_contact_id);
    if (!who.remoteId) {
      // No lead for this caller: nothing to log it on. A lead waiting for its first push is tried again.
      if (!who.hasLead) await saveLink(c, "call", m.id, "call", "-", null, null);
      continue;
    }
    const meta = m.metadata ?? {};
    const label = String(meta.label ?? "");
    const link = m.source_type === "calls" ? `${getDomain().replace(/\/+$/, "")}/app/calls/${m.source_id}` : `${getDomain().replace(/\/+$/, "")}/app/inbox?c=${m.conversation_id}`;
    const a = callActivity({
      direction: m.direction, status: m.delivery_status, outcome: meta.classification ?? null,
      summary: m.body && m.body !== label ? m.body : null, durationSeconds: meta.durationSeconds ?? null,
      agentName: await agentName(m.source_type, m.source_id), link,
    });
    const id = await hubspotApi.logCall(ctx, who.remoteId, { at: new Date(m.occurred_at), title: a.title, body: a.body, direction: m.direction, durationSeconds: meta.durationSeconds ?? null });
    await saveLink(c, "call", m.id, "call", id, null, null);
    logged++;
  }
  return { logged };
}

async function logMessages(ctx: ProviderContext, state: any) {
  const c = { connectionId: ctx.connectionId, userId: ctx.userId };
  const from = activityFrom(state);
  // Conversations with new messages since the last note that have been quiet for a while.
  const { rows: convs } = await utcQuery(pool,
    `SELECT cv.id, cv.channel, cv.global_contact_id, k.remote_updated_at AS noted_until
     FROM conversations cv
     LEFT JOIN crm_links k ON k.connection_id = $1 AND k.local_type = 'conversation' AND k.local_id = cv.id AND k.remote_type = 'note'
     WHERE cv.user_id = $2 AND cv.channel <> 'call' AND cv.global_contact_id IS NOT NULL
       AND cv.last_message_at > greatest($3::timestamp, coalesce(k.remote_updated_at, $3::timestamp))
       AND cv.last_message_at < (now() AT TIME ZONE 'UTC') - make_interval(secs => $4)
     ORDER BY cv.last_message_at LIMIT 20`, [c.connectionId, c.userId, from, MESSAGES_SETTLE_MS / 1000]);
  let notes = 0;
  for (const cv of convs) {
    const since = cv.noted_until ? new Date(cv.noted_until) : new Date(from);
    const { rows: msgs } = await utcQuery(pool,
      `SELECT direction, sender_type, body, occurred_at FROM conversation_messages
       WHERE conversation_id = $1 AND occurred_at > $2 AND direction IN ('inbound', 'outbound') AND kind NOT IN ('call', 'draft')
         AND body IS NOT NULL AND coalesce(metadata ->> 'autoReply', '') <> 'true'
       ORDER BY occurred_at, id LIMIT 200`, [cv.id, since]);
    const until = msgs.length ? new Date(msgs[msgs.length - 1].occurred_at) : new Date();
    const who = await contactOfPerson(c.connectionId, c.userId, cv.global_contact_id);
    if (!who.remoteId) {
      if (!who.hasLead) await saveLink(c, "conversation", cv.id, "note", "-", null, until);
      continue;
    }
    if (msgs.length) {
      const body = messagesNote(cv.channel, `${getDomain().replace(/\/+$/, "")}/app/inbox?c=${cv.id}`,
        msgs.map((m) => ({ direction: m.direction, senderType: m.sender_type, body: String(m.body), at: new Date(m.occurred_at) })));
      await hubspotApi.addNote(ctx, who.remoteId, until, body);
      notes++;
    }
    await saveLink(c, "conversation", cv.id, "note", "noted", null, until);
  }
  return { notes };
}

/**
 * Logs calls and conversation notes, unless HubSpot's record limit paused that. Returns the pause message while
 * paused (kept as the sync's last error), else null. Any other error is thrown as before.
 */
async function logActivity(ctx: ProviderContext, state: any, s: CrmSyncSettings, stats: Record<string, number>): Promise<string | null> {
  if (!s.logCalls && !s.logMessages) return null;
  const pause = activityPaused.get(ctx.connectionId);
  if (pause && Date.now() < pause.until) return pause.message;
  try {
    if (s.logCalls) stats.calls = (await logCalls(ctx, state)).logged;
    if (s.logMessages) stats.notes = (await logMessages(ctx, state)).notes;
    activityPaused.delete(ctx.connectionId);
    return null;
  } catch (e) {
    const problem = e instanceof HubSpotError
      ? noteProviderError("hubspot", { status: e.status, message: e.message, body: e.body }, { userId: ctx.userId, link: "/app/integrations" })
      : null;
    if (problem?.kind !== "limit_reached") throw e;
    const message = `${problem.detail} ${problem.action}`;
    activityPaused.set(ctx.connectionId, { until: Date.now() + ACTIVITY_PAUSE_MS, message });
    return message;
  }
}

// ── The job ──────────────────────────────────────────────────────────────────────────

/** One connection's sync; null when another instance holds it or it isn't connected. */
async function syncConnection(connectionId: string): Promise<Record<string, number> | null> {
  const lock = await pool.connect();
  try {
    const { rows: got } = await lock.query(`SELECT pg_try_advisory_lock(hashtext('crm-sync:' || $1)) AS ok`, [connectionId]);
    if (!got[0]?.ok) return null;
    try {
      const ctx = await contextForConnection(connectionId);
      if (!ctx) return null;
      const { rows } = await utcQuery(pool, `SELECT * FROM crm_sync_states WHERE connection_id = $1`, [connectionId]);
      const state = rows[0];
      if (!state) return null;
      const s = normalizeCrmSyncSettings(state.settings);
      if (!s.enabled) return {};
      const started = new Date();
      const stats: Record<string, number> = {};
      try {
        const p = await pull(ctx, state, s);
        Object.assign(stats, { pulledNew: p.created, pulledUpdated: p.updated });
        if (s.pushLeads) stats.pushed = (await push(ctx, state, s)).sent;
        const paused = await logActivity(ctx, state, s, stats);
        await utcQuery(pool, `UPDATE crm_sync_states SET activity_cursor = $2, last_error = $3, updated_at = now() WHERE connection_id = $1`, [connectionId, started, paused]);
        if (paused && state.last_error !== paused) await writeLog({ id: connectionId, user_id: ctx.userId, provider: "hubspot" }, "warn", "crm.failed", paused);
        if (!paused && state.last_error) await writeLog({ id: connectionId, user_id: ctx.userId, provider: "hubspot" }, "info", "crm.recovered", "CRM sync works again");
        const moved = Object.entries(stats).filter(([, v]) => v > 0);
        if (moved.length) await writeLog({ id: connectionId, user_id: ctx.userId, provider: "hubspot" }, "info", "crm.sync", `Synced: ${moved.map(([k, v]) => `${v} ${k}`).join(", ")}`, stats);
        return stats;
      } catch (e: any) {
        const message = String(e?.message ?? e).slice(0, 1000);
        if (e instanceof ConnectionBrokenError) await markConnectionBroken(connectionId, message);
        if (state.last_error !== message) await writeLog({ id: connectionId, user_id: ctx.userId, provider: "hubspot" }, "warn", "crm.failed", `CRM sync failed: ${message}`);
        await utcQuery(pool, `UPDATE crm_sync_states SET last_error = $2, updated_at = now() WHERE connection_id = $1`, [connectionId, message]);
        throw e;
      }
    } finally {
      await lock.query(`SELECT pg_advisory_unlock(hashtext('crm-sync:' || $1))`, [connectionId]).catch(() => {});
    }
  } finally {
    lock.release();
  }
}

export async function runCrmSyncJob() {
  const { rows } = await utcQuery(pool,
    `SELECT ic.id, ic.user_id FROM integration_connections ic WHERE ic.provider = ANY ($1::text[]) AND ic.status = 'connected'`, [SUPPORTED]);
  for (const r of rows) {
    await ensureSyncState(r.id, r.user_id);
    await syncConnection(r.id).catch((e) => console.warn(`[CRM sync ${r.id}]`, e?.message ?? e));
  }
}

let started = false;
export function startCrmSyncJob() {
  if (started) return;
  started = true;
  let running = false;
  setInterval(async () => {
    if (running) return;
    running = true;
    try { await runCrmSyncJob(); } catch (e) { console.error("[CRM sync]", e); } finally { running = false; }
  }, JOB_MS).unref?.();
}
