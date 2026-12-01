/**
 * PRO-06: outreach sequences for prospects. A prospect campaign is a CMP-03 messaging campaign whose audience is the
 * approved prospects of a search (messaging_campaigns.prospect_search_id), run by the automation engine (PLT-09) and
 * the channel services, so consent, suppressions, send windows, caps and stop rules all apply as for any campaign.
 *
 *   enrollDueProspects  every minute, for each running prospect campaign: up to its daily cap of new prospects a day
 *                       (in the workspace's time zone) are started: only "approved" ones; an opted-out one is skipped
 *                       (PRO-01 list); one blocked on every channel the sequence uses (CMP-02 consent / suppression) or
 *                       with no email / phone for it is skipped with the reason. Each becomes (or is matched to) a CRM
 *                       contact with the prospect's fields as custom fields and a personal opening line ("intro").
 *   Stop                pausing the campaign stops every pending step at once (paused automations' runs wait).
 *   onContactEvent      a reply (not an automatic one), a booking, an unsubscribe or a won deal of a contacted prospect:
 *                       its sequence stops, the status changes, and a reply or booking notifies the owner.
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { DEFAULT_DAILY_CAP, PROSPECT_TOKEN_FIELDS, templateIntro } from "@shared/prospecting";
import { MESSAGE_STEPS, type CampaignStep } from "@shared/messaging-campaigns";
import { findSuppression, suppress } from "./suppression";
import { identifiersOfField, matchHashesOf, type Identifier } from "./identity";
import { addEvent, stopProspectRuns } from "./records";
import { aiJson } from "./ai";

import { openAiKey } from "../services/platform-keys";
const channelsOf = (steps: CampaignStep[]) => ({
  email: steps.some((s) => s.type === "email"),
  phone: steps.some((s) => s.type === "sms" || s.type === "whatsapp" || s.type === "call"),
});

// ── Audience (builder, checks, preview) ──────────────────────────────────────────────

export async function prospectAudience(userId: string, searchId: string, steps: CampaignStep[], campaignId?: string) {
  const need = channelsOf(steps);
  const { rows } = await utcQuery(pool,
    `SELECT count(*) FILTER (WHERE p.status = 'approved')::int AS approved,
            count(*) FILTER (WHERE p.status = 'approved' AND p.fields ? 'email')::int AS with_email,
            count(*) FILTER (WHERE p.status = 'approved' AND p.fields ? 'phone')::int AS with_phone,
            count(*) FILTER (WHERE p.status = 'approved' AND (($2::boolean AND p.fields ? 'email') OR ($3::boolean AND p.fields ? 'phone')))::int AS reachable,
            count(*) FILTER (WHERE p.status IN ('new', 'reviewed'))::int AS to_review,
            count(*)::int AS total
     FROM prospect_search_members m JOIN prospects p ON p.id = m.prospect_id WHERE m.search_id = $1 AND p.user_id = $4`,
    [searchId, need.email, need.phone, userId]);
  const enrolled = campaignId
    ? (await utcQuery(pool, `SELECT status, count(*)::int AS n FROM prospect_enrollments WHERE campaign_id = $1 GROUP BY 1`, [campaignId])).rows
    : [];
  const { rows: s } = await utcQuery(pool, `SELECT name FROM prospect_searches WHERE id = $1`, [searchId]);
  const r = rows[0];
  return {
    searchId, searchName: s[0]?.name ?? null, total: r.total, approved: r.approved, toReview: r.to_review, reachable: r.reachable,
    withEmail: r.with_email, withPhone: r.with_phone,
    enrolled: enrolled.find((x: any) => x.status === "enrolled")?.n ?? 0, skipped: enrolled.find((x: any) => x.status === "skipped")?.n ?? 0,
  };
}

function contactShape(p: { id: string; kind: string; display_name: string; fields: Record<string, string> }, intro: string) {
  const f = p.fields ?? {};
  const personName = f.name ?? (p.kind === "person" ? p.display_name : null);
  const [firstName, ...rest] = (personName ?? "").split(/\s+/).filter(Boolean);
  const customFields: Record<string, string> = {};
  for (const k of PROSPECT_TOKEN_FIELDS) if (f[k]) customFields[k] = f[k];
  if (intro) customFields.intro = intro;
  return {
    firstName: firstName ?? null, lastName: rest.join(" ") || null, name: personName ?? f.company ?? p.display_name,
    company: f.company ?? (p.kind === "company" ? p.display_name : null), email: f.email ?? null, phone: f.phone ?? null, customFields,
  };
}

/** The run context a message would get for a prospect (preview before they are contacted). */
export async function prospectPreviewContext(userId: string, searchId: string, prospectId?: unknown) {
  const { rows } = await utcQuery(pool,
    `SELECT p.id, p.kind, p.display_name, p.fields FROM prospect_search_members m JOIN prospects p ON p.id = m.prospect_id
     WHERE m.search_id = $1 AND p.user_id = $2 AND ($3::varchar IS NULL OR p.id = $3)
     ORDER BY (p.status = 'approved') DESC, p.score DESC NULLS LAST LIMIT 1`,
    [searchId, userId, typeof prospectId === "string" && /^[0-9a-f-]{36}$/i.test(prospectId) ? prospectId : null]);
  const p = rows[0];
  if (!p) return null;
  const c = contactShape(p, templateIntro(p.fields ?? {}));
  return {
    prospectId: p.id as string,
    contact: { id: p.id, name: c.name, firstName: c.firstName, lastName: c.lastName, email: c.email, phone: c.phone, company: c.company, tags: ["prospect"], customFields: c.customFields, consent: {}, timezone: null },
    lead: null,
  };
}

// ── Enrolment (job) ──────────────────────────────────────────────────────────────────

async function writeIntro(userId: string, p: { kind: string; display_name: string; fields: Record<string, string> }, offer: string | null): Promise<string> {
  const fallback = templateIntro(p.fields ?? {});
  if (!openAiKey()) return fallback;
  try {
    const j = await aiJson(
      `Write ONE short, natural opening sentence (max 25 words) for a cold business email to this prospect, based only on the facts given (their listing, area, company). No greeting, no flattery, no questions, no claims not in the facts. Answer JSON {"intro":"..."}.`,
      { prospect: p.fields, name: p.display_name, offer }, { model: process.env.PROSPECT_INTRO_MODEL || "gpt-4o-mini", maxTokens: 120, temperature: 0.5, timeoutMs: 15_000 });
    const intro = String(j.intro ?? "").replace(/\s+/g, " ").trim();
    return intro && intro.length <= 300 && !/\{\{|https?:/i.test(intro) ? intro : fallback;
  } catch {
    return fallback;
  }
}

/** Start of today in the workspace's time zone, as a UTC timestamp. */
async function dayStart(zone: string | null): Promise<Date> {
  const { rows } = await utcQuery(pool,
    `SELECT (date_trunc('day', now() AT TIME ZONE $1) AT TIME ZONE $1) AS start`, [zone && /^[A-Za-z_]+(\/[A-Za-z0-9_+-]+)*$/.test(zone) ? zone : "UTC"]);
  return new Date(rows[0].start);
}

async function enrollOne(c: any, version: any, steps: CampaignStep[], p: any): Promise<"enrolled" | "skipped" | "taken"> {
  const userId = c.user_id as string;
  // Claim the prospect for this campaign (once ever).
  const claim = await utcQuery(pool,
    `INSERT INTO prospect_enrollments (campaign_id, prospect_id, status) VALUES ($1, $2, 'enrolled') ON CONFLICT DO NOTHING RETURNING prospect_id`, [c.id, p.id]);
  if (!claim.rows[0]) return "taken";
  const skip = async (detail: string) => {
    await utcQuery(pool, `UPDATE prospect_enrollments SET status = 'skipped', detail = $3 WHERE campaign_id = $1 AND prospect_id = $2`, [c.id, p.id, detail]);
    await addEvent(pool, userId, p.id, "skipped", { campaignId: c.id, campaign: c.name, reason: detail });
    return "skipped" as const;
  };
  const f: Record<string, string> = p.fields ?? {};
  // PRO-01: opted out of prospecting (workspace or platform-wide).
  const blocked = await findSuppression(userId, matchHashesOf(["email", "phone", "website"].flatMap((k) => (f[k] ? identifiersOfField(k, f[k]) : []))));
  if (blocked) return skip(`Opted out of prospecting (${blocked.hint})`);
  // CMP-02: consent and suppressions on the channels the sequence uses.
  const need = channelsOf(steps);
  const { precheckRecipients } = await import("../messaging-compliance/precheck");
  const usable: string[] = [];
  const reasons: string[] = [];
  if (need.email && f.email) {
    const r = (await precheckRecipients(userId, "email", [f.email], "marketing"))[0];
    if (r.allowed) usable.push("email"); else reasons.push(`email: ${r.detail}`);
  }
  if (need.phone && f.phone) {
    for (const ch of ["sms", "whatsapp"] as const) {
      if (!steps.some((s) => s.type === ch)) continue;
      const r = (await precheckRecipients(userId, ch, [f.phone], "marketing"))[0];
      if (r.allowed) usable.push(ch); else reasons.push(`${ch}: ${r.detail}`);
    }
    if (steps.some((s) => s.type === "call")) usable.push("call"); // calling rules (DNC, hours) are checked when the call is placed
  }
  if (!usable.length) return skip(reasons.length ? reasons.join("; ") : `No ${need.email ? "email" : ""}${need.email && need.phone ? " or " : ""}${need.phone ? "phone number" : ""} for this sequence`);

  const intro = await writeIntro(userId, p, c.offer);
  const shape = contactShape(p, intro);
  const { rows } = await utcQuery(pool, `SELECT gc_resolve($1, $2, $3, $4, $5, $6, $7, 'prospecting', false) AS id`,
    [userId, shape.phone, shape.email, shape.firstName, shape.lastName, shape.name, shape.company]);
  const contactId = rows[0]?.id as string | null;
  if (!contactId) return skip("Could not create the contact");
  await utcQuery(pool,
    `UPDATE global_contacts SET custom_fields = coalesce(custom_fields, '{}'::jsonb) || $3::jsonb,
       tags = CASE WHEN 'prospect' = ANY (coalesce(tags, '{}')) THEN tags ELSE array_append(coalesce(tags, '{}'), 'prospect') END, updated_at = now()
     WHERE id = $1 AND user_id = $2`, [contactId, userId, JSON.stringify(shape.customFields)]);
  const { enroll } = await import("../automations/engine");
  const runId = await enroll(version, userId, contactId, { type: "manual", source: "prospect_campaign", campaignId: c.id, prospectId: p.id, at: new Date().toISOString() });
  if (!runId) return skip("Already went through this sequence (as a contact)");
  await utcQuery(pool, `UPDATE prospect_enrollments SET contact_id = $3, run_id = $4 WHERE campaign_id = $1 AND prospect_id = $2`, [c.id, p.id, contactId, runId]);
  await utcQuery(pool, `UPDATE prospects SET status = 'contacted', status_changed_at = now(), contact_id = $2, updated_at = now() WHERE id = $1`, [p.id, contactId]);
  await addEvent(pool, userId, p.id, "enrolled", { campaignId: c.id, campaign: c.name, channels: usable });
  return "enrolled";
}

/** Starts today's share of approved prospects in each running prospect campaign; completes finished ones. */
export async function enrollDueProspects(): Promise<number> {
  const { rows: campaigns } = await utcQuery(pool,
    `SELECT c.*, u.timezone, a.published_version_id FROM messaging_campaigns c
     JOIN automations a ON a.id = c.automation_id AND a.status = 'active' JOIN users u ON u.id = c.user_id
     WHERE c.status = 'running' AND c.prospect_search_id IS NOT NULL`);
  if (!campaigns.length) return 0;
  const { loadVersion } = await import("../automations/engine");
  let total = 0;
  for (const c of campaigns) {
    try {
      const version = await loadVersion(c.published_version_id);
      if (!version) continue;
      const since = await dayStart(c.timezone);
      const { rows: today } = await utcQuery(pool,
        `SELECT count(*)::int AS n FROM prospect_enrollments WHERE campaign_id = $1 AND status = 'enrolled' AND enrolled_at >= $2::timestamptz AT TIME ZONE 'UTC'`,
        [c.id, since.toISOString()]);
      let room = (c.daily_cap ?? DEFAULT_DAILY_CAP) - today[0].n;
      const steps = c.steps as CampaignStep[];
      for (let rounds = 0; room > 0 && rounds < 20; rounds++) {
        const { rows: due } = await utcQuery(pool,
          `SELECT p.id, p.kind, p.display_name, p.fields FROM prospect_search_members m JOIN prospects p ON p.id = m.prospect_id
           WHERE m.search_id = $1 AND p.user_id = $2 AND p.status = 'approved'
             AND NOT EXISTS (SELECT 1 FROM prospect_enrollments e WHERE e.campaign_id = $3 AND e.prospect_id = p.id)
           ORDER BY p.score DESC NULLS LAST, m.added_at LIMIT $4`,
          [c.prospect_search_id, c.user_id, c.id, Math.min(room, 200)]);
        if (!due.length) break;
        for (const p of due) {
          if (room <= 0) break;
          const r = await enrollOne(c, version, steps, p);
          if (r === "enrolled") { room--; total++; }
        }
      }
      await utcQuery(pool, `UPDATE messaging_campaigns SET enrolled = (SELECT count(*) FROM prospect_enrollments WHERE campaign_id = $1 AND status = 'enrolled'), updated_at = now() WHERE id = $1`, [c.id]);
      // Finished: nobody approved is waiting and every sequence has ended.
      await utcQuery(pool,
        `UPDATE messaging_campaigns x SET status = 'completed', completed_at = now(), updated_at = now()
         WHERE x.id = $1 AND x.status = 'running' AND x.launched_at < now() - interval '1 minute'
           AND NOT EXISTS (SELECT 1 FROM automation_runs r WHERE r.automation_id = x.automation_id AND r.status IN ('active', 'waiting'))
           AND NOT EXISTS (SELECT 1 FROM prospect_search_members m JOIN prospects p ON p.id = m.prospect_id
                           WHERE m.search_id = x.prospect_search_id AND p.status = 'approved'
                             AND NOT EXISTS (SELECT 1 FROM prospect_enrollments e WHERE e.campaign_id = x.id AND e.prospect_id = p.id))`,
        [c.id]);
    } catch (e: any) {
      console.error(`[Prospecting] enrolment for campaign ${c.id} failed:`, e?.message ?? e);
    }
  }
  return total;
}

// ── Replies, bookings, opt-outs (from the automation event dispatcher) ───────────────

const STATUS_ON: Record<string, { from: string[]; to: string; event: string }> = {
  replied: { from: ["contacted"], to: "replied", event: "replied" },
  booked: { from: ["contacted", "replied", "interested"], to: "meeting_booked", event: "meeting_booked" },
  customer: { from: ["contacted", "replied", "interested", "meeting_booked"], to: "won", event: "won" },
};

export async function onContactEvent(userId: string, contactId: string, type: "replied" | "booked" | "unsubscribed" | "customer", detail: { messageId?: string | null } = {}) {
  const { rows } = await utcQuery(pool,
    `SELECT p.id, p.status, p.display_name, p.fields,
            (SELECT m.search_id FROM prospect_search_members m WHERE m.prospect_id = p.id ORDER BY m.added_at LIMIT 1) AS search_id
     FROM prospects p WHERE p.user_id = $1 AND p.contact_id = $2`, [userId, contactId]);
  if (!rows.length) return;
  // The prospect sequence stops whatever the campaign's stop rules say.
  await stopProspectRuns(userId, [contactId], type === "customer" ? "customer" : type);
  if (type === "unsubscribed") {
    const ids: Identifier[] = rows.flatMap((p: any) => ["email", "phone"].filter((k) => p.fields?.[k]).map((k) => ({ kind: k as "email" | "phone", value: p.fields[k] })));
    if (ids.length) await suppress(userId, ids, { source: "reply", reason: "Unsubscribed from a prospect campaign", keepRecords: true });
    return;
  }
  const rule = STATUS_ON[type];
  const body = detail.messageId
    ? ((await utcQuery(pool, `SELECT body FROM conversation_messages WHERE id = $1 AND user_id = $2`, [detail.messageId, userId])).rows[0]?.body as string | undefined) ?? null
    : null;
  const { NotificationService } = await import("../services/notification-service");
  for (const p of rows) {
    if (!rule.from.includes(p.status)) continue;
    await utcQuery(pool, `UPDATE prospects SET status = $2, status_changed_at = now(), updated_at = now() WHERE id = $1`, [p.id, rule.to]);
    await addEvent(pool, userId, p.id, rule.event, body ? { body: String(body).slice(0, 300) } : {});
    if (type === "replied" || type === "booked") {
      await NotificationService.create({
        userId, type: "prospect_reply", priority: 1,
        title: type === "replied" ? `${p.display_name} replied` : `${p.display_name} booked a meeting`,
        message: type === "replied" ? `Their sequence stopped.${body ? ` "${String(body).replace(/\s+/g, " ").slice(0, 200)}"` : ""}` : "Their sequence stopped. See the calendar for the time.",
        link: p.search_id ? `/app/prospecting/searches/${p.search_id}?prospect=${p.id}` : `/app/prospecting?tab=prospects`,
      }).catch((e: any) => console.warn("[Prospecting] notification failed:", e?.message ?? e));
    }
  }
}
