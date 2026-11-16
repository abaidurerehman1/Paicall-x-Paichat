/**
 * Duplicate leads: finding them and merging them into one.
 *
 * New leads are already de-duplicated on the way in (intake.ts: the same email or phone updates the open lead). Older
 * data can still hold duplicates — e.g. the one-time import of website-chat sign-ups (migration 0047) made one lead per
 * sign-up. These are found and merged here.
 *
 *   duplicateGroups()  open leads of the same person (same contact — PLT-05 links phone and email), two or more each.
 *   mergeLeads()       one transaction: the kept lead gets what it was missing (name, phone, email, company, …, tags,
 *                      custom fields, call counts and flags); everything that pointed at the others now points at it
 *                      (activities, notes, touches, assignments, response attempts, alerts, calls' outcomes, callbacks,
 *                      campaign replies, CRM links); a note on its timeline says what was merged; the others are deleted.
 *                      Rows a lead may have only once (its instant-response run, one alert per rule a day, one CRM link)
 *                      keep the kept lead's and drop the others'.
 */
import { pool } from "../db";
import { InboundError } from "./sources";

const ID = /^[0-9a-f-]{36}$/i;
const CLOSED_STAGES = ["not_interested", "lost", "won", "closed", "converted", "spam"];
const MAX_MERGE = 20;

/** Tables whose lead_id simply moves to the kept lead. */
const MOVE = ["lead_activities", "lead_notes", "lead_touches", "lead_assignments", "lead_response_attempts", "call_outcomes", "callbacks", "campaign_replies"] as const;

export interface DuplicateLead {
  id: string; name: string; email: string | null; phone: string | null; stage: string; sourceLabel: string | null; createdAt: Date;
}
export interface DuplicateGroup { contactId: string; leads: DuplicateLead[] }

const leadName = (r: any) => [r.first_name, r.last_name].filter(Boolean).join(" ") || r.email || r.phone || "Lead";

/** Open leads of the same person, oldest first in each group (the oldest is the suggested one to keep). */
export async function duplicateGroups(userId: string): Promise<DuplicateGroup[]> {
  const { rows } = await pool.query(
    `SELECT l.id, l.first_name, l.last_name, nullif(l.email, '') AS email, nullif(l.phone, '') AS phone, l.stage, l.source_label, l.created_at, l.global_contact_id
     FROM leads l
     WHERE l.user_id = $1 AND l.global_contact_id IS NOT NULL AND NOT (coalesce(l.stage, 'new') = ANY ($2::text[]))
       AND l.global_contact_id IN (
         SELECT global_contact_id FROM leads
         WHERE user_id = $1 AND global_contact_id IS NOT NULL AND NOT (coalesce(stage, 'new') = ANY ($2::text[]))
         GROUP BY global_contact_id HAVING count(*) > 1)
     ORDER BY l.global_contact_id, l.created_at, l.id`, [userId, CLOSED_STAGES]);
  const groups = new Map<string, DuplicateLead[]>();
  for (const r of rows) {
    if (!groups.has(r.global_contact_id)) groups.set(r.global_contact_id, []);
    groups.get(r.global_contact_id)!.push({
      id: r.id, name: leadName(r), email: r.email, phone: r.phone, stage: r.stage ?? "new", sourceLabel: r.source_label, createdAt: r.created_at,
    });
  }
  return [...groups].map(([contactId, leads]) => ({ contactId, leads }));
}

/** Merges `mergeIds` into `keepId` (all the account's own). Returns the kept lead's id and how many were merged. */
export async function mergeLeads(userId: string, raw: { keepId?: unknown; mergeIds?: unknown }) {
  const keepId = String(raw.keepId ?? "");
  const mergeIds = Array.isArray(raw.mergeIds) ? [...new Set(raw.mergeIds.map((x) => String(x ?? "")))] : [];
  if (!ID.test(keepId)) throw new InboundError(400, "keepId: the lead to keep");
  if (!mergeIds.length || mergeIds.length > MAX_MERGE || mergeIds.some((x) => !ID.test(x))) {
    throw new InboundError(400, `mergeIds: 1 to ${MAX_MERGE} other leads`);
  }
  if (mergeIds.includes(keepId)) throw new InboundError(400, "The lead to keep can't also be merged away");

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const all = [keepId, ...mergeIds];
    const { rows } = await client.query(`SELECT * FROM leads WHERE user_id = $1 AND id = ANY ($2::varchar[]) ORDER BY created_at FOR UPDATE`, [userId, all]);
    if (rows.length !== all.length) throw new InboundError(404, "Lead not found");
    const keep = rows.find((r) => r.id === keepId)!;
    const others = rows.filter((r) => r.id !== keepId);
    const people = new Set(rows.map((r) => r.global_contact_id).filter(Boolean));
    if (people.size > 1) throw new InboundError(409, "These leads are different people (different contacts); only one person's leads can be merged");

    // 1. The kept lead gets what it is missing (from the oldest other lead that has it); custom fields and tags are
    //    combined (the kept lead's values win); counts add up; flags and dates take the strongest (worked out in SQL,
    //    so timestamps never pass through JavaScript time zones).
    const firstOf = (key: string) => [keep, ...others].map((r) => r[key]).find((v) => v !== null && v !== undefined && v !== "") ?? null;
    const customFields = Object.assign({}, ...others.map((o) => o.custom_fields ?? {}), keep.custom_fields ?? {});
    const tags = [...new Set(rows.flatMap((r) => (Array.isArray(r.tags) ? r.tags : [])))];
    await client.query(
      `UPDATE leads k SET
         first_name = $3, last_name = $4, phone = coalesce($5, ''), email = $6, company = $7, language = $8, country = $9, product = $10,
         conversation_id = $11, assigned_rep_id = $12, assigned_user_id = $13, custom_fields = $14::jsonb, tags = $15::text[],
         deal_value = a.deal_value, lead_score = a.lead_score, total_calls = a.total_calls, last_call_at = a.last_call_at,
         has_appointment = a.has_appointment, has_form_submission = a.has_form_submission, has_transfer = a.has_transfer, has_callback = a.has_callback,
         first_response_at = a.first_response_at, contacted_at = a.contacted_at, created_at = a.created_at, updated_at = now() AT TIME ZONE 'UTC'
       FROM (
         SELECT max(deal_value) AS deal_value, max(lead_score) AS lead_score, sum(coalesce(total_calls, 0))::int AS total_calls,
                max(last_call_at) AS last_call_at, min(first_response_at) AS first_response_at, min(contacted_at) AS contacted_at, min(created_at) AS created_at,
                bool_or(coalesce(has_appointment, false)) AS has_appointment, bool_or(coalesce(has_form_submission, false)) AS has_form_submission,
                bool_or(coalesce(has_transfer, false)) AS has_transfer, bool_or(coalesce(has_callback, false)) AS has_callback
         FROM leads WHERE user_id = $2 AND id = ANY ($16::varchar[])
       ) a
       WHERE k.id = $1 AND k.user_id = $2`,
      [keepId, userId, firstOf("first_name"), firstOf("last_name"), firstOf("phone"), firstOf("email"), firstOf("company"), firstOf("language"),
        firstOf("country"), firstOf("product"), firstOf("conversation_id"), firstOf("assigned_rep_id"), firstOf("assigned_user_id"),
        JSON.stringify(customFields), tags, all]);

    // 2. Everything that pointed at the other leads now points at the kept one.
    for (const table of MOVE) {
      await client.query(`UPDATE ${table} SET lead_id = $1 WHERE lead_id = ANY ($2::varchar[])`, [keepId, mergeIds]);
    }
    // Once per lead: the kept lead's own row wins; without one, the oldest of the others is taken over.
    await client.query(
      `UPDATE lead_response_runs SET lead_id = $1
       WHERE id = (SELECT id FROM lead_response_runs WHERE lead_id = ANY ($2::varchar[]) ORDER BY created_at LIMIT 1)
         AND NOT EXISTS (SELECT 1 FROM lead_response_runs WHERE lead_id = $1)`, [keepId, mergeIds]);
    await client.query(`DELETE FROM lead_response_runs WHERE lead_id = ANY ($1::varchar[])`, [mergeIds]);
    await client.query(
      `UPDATE lead_alerts a SET lead_id = $1 WHERE a.lead_id = ANY ($2::varchar[])
         AND NOT EXISTS (SELECT 1 FROM lead_alerts b WHERE b.lead_id = $1 AND b.rule = a.rule AND b.day = a.day)
         AND a.id = (SELECT c.id FROM lead_alerts c WHERE c.lead_id = ANY ($2::varchar[]) AND c.rule = a.rule AND c.day = a.day ORDER BY c.created_at LIMIT 1)`,
      [keepId, mergeIds]);
    await client.query(`DELETE FROM lead_alerts WHERE lead_id = ANY ($1::varchar[])`, [mergeIds]);
    await client.query(
      `UPDATE crm_links l SET local_id = $1 WHERE l.local_type = 'lead' AND l.local_id = ANY ($2::varchar[])
         AND NOT EXISTS (SELECT 1 FROM crm_links k WHERE k.connection_id = l.connection_id AND k.local_type = 'lead' AND k.local_id = $1 AND k.remote_type = l.remote_type)
         AND l.id = (SELECT m.id FROM crm_links m WHERE m.connection_id = l.connection_id AND m.local_type = 'lead' AND m.remote_type = l.remote_type
                       AND m.local_id = ANY ($2::varchar[]) ORDER BY m.id LIMIT 1)`,
      [keepId, mergeIds]);
    await client.query(`DELETE FROM crm_links WHERE local_type = 'lead' AND local_id = ANY ($1::varchar[])`, [mergeIds]);

    // 3. Say so on the kept lead's timeline, then remove the others.
    await client.query(
      `INSERT INTO lead_activities (lead_id, user_id, activity_type, title, description, metadata)
       VALUES ($1, $2, 'merged', $3, $4, $5::jsonb)`,
      [keepId, userId, `Merged ${others.length} duplicate lead${others.length === 1 ? "" : "s"}`,
        others.map((o) => `${leadName(o)} · ${o.source_label ?? o.source_type ?? "lead"} · ${new Date(o.created_at).toISOString().slice(0, 10)}`).join("\n"),
        JSON.stringify({ mergedIds: mergeIds })]);
    await client.query(`DELETE FROM leads WHERE user_id = $1 AND id = ANY ($2::varchar[])`, [userId, mergeIds]);
    await client.query("COMMIT");
    return { keptId: keepId, merged: others.length, name: leadName(keep) };
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}
