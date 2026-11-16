/**
 * INB-01 / INB-02: one way in for every inbound lead (API, webhook, website form, chatbot).
 *
 *   1. The payload is read into a lead (shared/inbound.ts normalizeLead: usual field names, the source's mapping,
 *      UTM from fields or the page URL).
 *   2. Duplicates: the same sender id (externalId) or an open lead of the same person (phone / email) is updated —
 *      missing details filled in, the submission kept as a touch — instead of a second lead. The contact is always
 *      the one person (PLT-05 links phone / email in the database).
 *   3. A new lead fires "lead created" for automations (PLT-09, database trigger), gets its instant response
 *      (INB-05) and is routed to a sales rep (INB-07). A repeat only gets a response if nobody answered it today.
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { CRMStorage } from "../storage/crm-storage";
import { NotificationService } from "../services/notification-service";
import { normalizeLead, type NormalizedLead, type SourceKind } from "@shared/inbound";
import type { LeadSource } from "./sources";

/** Stages after which a lead is finished: a new enquiry from the same person is a new lead. */
const CLOSED_STAGES = ["not_interested", "lost", "won", "closed", "converted", "spam"];
const REOPEN_DAYS = 90;
const MAX_PAYLOAD = 8_000;

export interface IntakeResult {
  leadId: string;
  created: boolean;
  contactId: string | null;
}

/** The raw payload as kept on the touch (trimmed, without spam / captcha fields). */
function keepPayload(raw: unknown) {
  const text = JSON.stringify(raw ?? {});
  if (text.length <= MAX_PAYLOAD) return raw as Record<string, unknown>;
  return { truncated: true, preview: text.slice(0, MAX_PAYLOAD) };
}

/**
 * The person's open lead, from any channel: the same phone (any format) or email, not finished (CLOSED_STAGES) and
 * not older than REOPEN_DAYS. Every way a lead comes in uses it — forms, chat, ads, API, and calls
 * (server/engines/crm/lead-processor.service.ts) — so one person is one lead.
 */
export async function findOpenLeadOfPerson(userId: string, phone: string | null | undefined, email: string | null | undefined) {
  const p = phone && phone.replace(/\D/g, "").length >= 7 ? phone : null;
  const e = email && email.includes("@") ? email.trim().toLowerCase() : null;
  if (!p && !e) return null;
  const { rows } = await utcQuery(pool,
    `SELECT * FROM leads WHERE user_id = $1 AND NOT (coalesce(stage, 'new') = ANY ($4::text[]))
       AND created_at > (now() AT TIME ZONE 'UTC') - make_interval(days => ${REOPEN_DAYS})
       AND (($2::text IS NOT NULL AND gc_phone_key(phone) = gc_phone_key($2)) OR ($3::text IS NOT NULL AND lower(email) = $3))
     ORDER BY created_at DESC LIMIT 1`,
    [userId, p, e, CLOSED_STAGES]);
  return rows[0] ?? null;
}

async function findExisting(userId: string, lead: NormalizedLead, sourceId: string, kind: SourceKind) {
  if (lead.externalId) {
    const { rows } = await utcQuery(pool, `SELECT * FROM leads WHERE user_id = $1 AND external_ref = $2`, [userId, `${kind}:${sourceId}:${lead.externalId}`]);
    if (rows[0]) return rows[0];
  }
  return findOpenLeadOfPerson(userId, lead.phone, lead.email);
}

/**
 * opts.respond = false: no instant response (e.g. leads imported hours later, INB-03 backfill).
 * opts.receivedAt: when the lead really came in (imported leads keep their time for the funnel report).
 */
export async function ingestLead(userId: string, source: LeadSource, raw: unknown,
  opts: { conversationId?: string | null; externalRef?: string; respond?: boolean; receivedAt?: Date | null } = {}): Promise<IntakeResult> {
  const lead = normalizeLead(raw, source.fieldMapping);
  const existing = await findExisting(userId, lead, source.id, source.kind);
  const custom = { ...lead.customFields, ...(lead.message ? { message: lead.message } : {}), ...(lead.city ? { city: lead.city } : {}) };
  const externalRef = opts.externalRef ?? (lead.externalId ? `${source.kind}:${source.id}:${lead.externalId}` : null);
  let row: any;

  if (existing) {
    // Fill what was missing; keep the first source and attribution (first touch). Contact linking follows phone / email.
    const { rows } = await utcQuery(pool,
      `UPDATE leads SET
         first_name = coalesce(first_name, $3), last_name = coalesce(last_name, $4),
         phone = CASE WHEN coalesce(phone, '') = '' THEN coalesce($5, '') ELSE phone END, email = coalesce(email, $6),
         company = coalesce(company, $7), language = coalesce(language, $8), country = coalesce(country, $9),
         product = coalesce(product, $10), deal_value = coalesce(deal_value, $11),
         custom_fields = coalesce(custom_fields, '{}'::jsonb) || $12::jsonb,
         conversation_id = coalesce(conversation_id, $13), updated_at = now() AT TIME ZONE 'UTC'
       WHERE id = $1 AND user_id = $2 RETURNING *`,
      [existing.id, userId, lead.firstName, lead.lastName, lead.phone, lead.email, lead.company, lead.language, lead.country,
        lead.product, lead.value, JSON.stringify(custom), opts.conversationId ?? null]);
    row = rows[0];
  } else {
    const { rows } = await utcQuery(pool,
      `INSERT INTO leads (user_id, source_type, source_id, source_label, attribution, external_ref, first_name, last_name, phone, email, company,
         language, country, product, deal_value, custom_fields, conversation_id, stage, total_calls, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, coalesce($9, ''), $10, $11, $12, $13, $14, $15, $16, $17, 'new', 0,
               coalesce($18::timestamptz AT TIME ZONE 'UTC', now() AT TIME ZONE 'UTC'))
       ON CONFLICT (user_id, external_ref) DO NOTHING RETURNING *`,
      [userId, source.kind, source.id, source.sourceLabel, JSON.stringify(lead.attribution), externalRef, lead.firstName, lead.lastName,
        lead.phone, lead.email, lead.company, lead.language, lead.country, lead.product, lead.value, JSON.stringify(custom), opts.conversationId ?? null,
        opts.receivedAt ?? null]);
    row = rows[0];
    if (!row && externalRef) {
      // The same sender id arrived twice at the same moment: the other request created it.
      const { rows: again } = await utcQuery(pool, `SELECT * FROM leads WHERE user_id = $1 AND external_ref = $2`, [userId, externalRef]);
      return { leadId: again[0].id, created: false, contactId: again[0].global_contact_id };
    }
  }

  const created = !existing;
  await utcQuery(pool,
    `INSERT INTO lead_touches (user_id, lead_id, source_id, source_label, attribution, payload, is_new) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [userId, row.id, source.id, source.sourceLabel, JSON.stringify(lead.attribution), JSON.stringify(keepPayload(raw)), created]);
  await utcQuery(pool,
    `UPDATE lead_sources SET received_count = received_count + 1, last_received_at = now() AT TIME ZONE 'UTC' WHERE id = $1`, [source.id]);
  await CRMStorage.createActivity({
    userId, leadId: row.id, activityType: "inbound",
    title: created ? `New lead from ${source.sourceLabel}` : `Enquired again via ${source.sourceLabel}`,
    description: lead.message ? lead.message.slice(0, 500) : null,
    metadata: { sourceId: source.id, attribution: lead.attribution } as any,
  }).catch((e) => console.warn("[Inbound] activity not recorded:", e?.message ?? e));

  const name = [row.first_name, row.last_name].filter(Boolean).join(" ") || row.phone || row.email;
  if (created) {
    await NotificationService.create({
      userId, type: "new_lead", title: `New lead: ${name}`.slice(0, 200),
      message: [source.sourceLabel, lead.attribution.utm?.campaign, lead.message].filter(Boolean).join(" · ").slice(0, 500) || source.sourceLabel,
      link: `/app/crm?lead=${row.id}`,
    }).catch(() => {});
  }

  // Loaded lazily: both import this module's neighbours.
  const [{ startResponse }, { onLeadCreated }] = await Promise.all([import("./response"), import("./routing")]);
  if (opts.respond !== false) await startResponse(userId, row.id, { repeat: !created }).catch((e) => console.error("[Inbound] instant response not started:", e));
  if (created) await onLeadCreated(userId, row.id).catch((e) => console.error("[Inbound] routing failed:", e));
  return { leadId: row.id, created, contactId: row.global_contact_id ?? null };
}
