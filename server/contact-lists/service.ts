/**
 * CAL-04: contact lists and segments, and a campaign's audience.
 *
 *   Lists      static lists of people (added from the Contacts page or by an import, CAL-03) and segments: saved
 *              filters evaluated whenever they are used, so "interested, not booked, last 30 days" is always current.
 *   Audience   a campaign calls the people of its included lists minus those of its excluded lists. The audience
 *              is applied when the campaign starts (and on "Refresh audience"): new people become campaign contacts;
 *              excluded people who haven't been called yet are taken out. One list can feed many campaigns.
 *   Sequences  an automation can enroll a list (server/automations/service.ts enrollContacts { listId }).
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { callingCodeOf } from "@shared/phone-timezone";
import {
  describeFilter, EMPTY_FILTER, normalizeAudience, normalizeFilter, SegmentInputError, type Audience, type SegmentFilter,
} from "@shared/segments";

export class ListError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const ID = /^[0-9a-f-]{36}$/i;
const parse = <T>(fn: () => T): T => {
  try {
    return fn();
  } catch (e) {
    if (e instanceof SegmentInputError) throw new ListError(400, e.message);
    throw e;
  }
};

// ── Segment filter → SQL ─────────────────────────────────────────────────────────────

/** WHERE conditions on global_contacts c for a filter; params continue after `start`. */
export function filterSql(f: SegmentFilter, start: number): { where: string[]; params: unknown[] } {
  const where: string[] = [];
  const params: unknown[] = [];
  const p = (v: unknown) => { params.push(v); return `$${start + params.length}`; };
  if (f.hasPhone) where.push(`coalesce(c.primary_phone, '') <> ''`);
  if (f.tagsAny.length) where.push(`c.tags && ${p(f.tagsAny)}::text[]`);
  if (f.tagsNone.length) where.push(`NOT (coalesce(c.tags, '{}') && ${p(f.tagsNone)}::text[])`);
  if (f.sources.length) where.push(`c.source = ANY (${p(f.sources)}::text[])`);
  if (f.leadStages.length) {
    where.push(`(SELECT l.stage FROM leads l WHERE l.user_id = c.user_id AND l.global_contact_id = c.id ORDER BY l.updated_at DESC LIMIT 1) = ANY (${p(f.leadStages)}::text[])`);
  }
  if (f.lastOutcomes.length) {
    where.push(`(SELECT o.outcome FROM call_outcomes o WHERE o.user_id = c.user_id AND o.global_contact_id = c.id AND o.outcome IS NOT NULL
                 ORDER BY o.created_at DESC LIMIT 1) = ANY (${p(f.lastOutcomes)}::text[])`);
  }
  const window = f.activeWithinDays ? `(now() AT TIME ZONE 'UTC') - make_interval(days => ${p(f.activeWithinDays)})` : null;
  if (window) where.push(`c.last_activity_at >= ${window}`);
  if (f.booked !== null) {
    const booked = `EXISTS (SELECT 1 FROM appointments a WHERE a.user_id = c.user_id AND a.global_contact_id = c.id
                     AND coalesce(a.status, '') NOT IN ('cancelled', 'canceled')${window ? ` AND a.created_at >= ${window}` : ""})`;
    where.push(f.booked ? booked : `NOT ${booked}`);
  }
  if (f.notCalledWithinDays) {
    where.push(`NOT EXISTS (SELECT 1 FROM conversation_messages m JOIN conversations cv ON cv.id = m.conversation_id
                 WHERE cv.user_id = c.user_id AND cv.global_contact_id = c.id AND m.kind = 'call'
                   AND m.occurred_at >= (now() AT TIME ZONE 'UTC') - make_interval(days => ${p(f.notCalledWithinDays)}))`);
  }
  if (f.countries.length) {
    const prefixes = f.countries.map((cc) => callingCodeOf(cc)).filter((x): x is string => !!x);
    where.push(prefixes.length
      ? `regexp_replace(coalesce(c.primary_phone, ''), '\\D', '', 'g') ~ ${p(`^(${prefixes.join("|")})`)}`
      : "false");
  }
  for (const cf of f.customFields) {
    if (cf.op === "exists") where.push(`coalesce(c.custom_fields ->> ${p(cf.key)}, '') <> ''`);
    else if (cf.op === "contains") where.push(`(c.custom_fields ->> ${p(cf.key)}) ILIKE '%' || ${p(cf.value)} || '%'`);
    else where.push(`lower(c.custom_fields ->> ${p(cf.key)}) = lower(${p(cf.value)})`);
  }
  return { where, params };
}

// ── Lists ────────────────────────────────────────────────────────────────────────────

async function own(userId: string, id: string) {
  if (!ID.test(id)) throw new ListError(404, "List not found");
  const { rows } = await utcQuery(pool, `SELECT * FROM contact_lists WHERE id = $1 AND user_id = $2`, [id, userId]);
  if (!rows[0]) throw new ListError(404, "List not found");
  return rows[0];
}

/** The people of a list right now (a segment is evaluated now). */
export async function memberIds(userId: string, listId: string): Promise<string[]> {
  const list = await own(userId, listId);
  if (list.kind === "segment") {
    const f = normalizeFilter(list.filter ?? {});
    const { where, params } = filterSql(f, 1);
    const { rows } = await utcQuery(pool,
      `SELECT c.id FROM global_contacts c WHERE c.user_id = $1 AND c.merged_into_id IS NULL ${where.map((w) => `AND ${w}`).join(" ")} LIMIT 100000`,
      [userId, ...params]);
    return rows.map((r) => r.id);
  }
  const { rows } = await utcQuery(pool,
    `SELECT m.global_contact_id AS id FROM contact_list_members m JOIN global_contacts c ON c.id = m.global_contact_id
     WHERE m.list_id = $1 AND c.user_id = $2 AND c.merged_into_id IS NULL`, [listId, userId]);
  return rows.map((r) => r.id);
}

async function count(userId: string, list: any): Promise<number> {
  if (list.kind === "segment") return (await memberIds(userId, list.id)).length;
  const { rows } = await utcQuery(pool, `SELECT count(*)::int AS n FROM contact_list_members WHERE list_id = $1`, [list.id]);
  return rows[0].n;
}

const view = (l: any, n: number) => {
  const filter = l.kind === "segment" ? normalizeFilter(l.filter ?? {}) : null;
  return {
    id: l.id, name: l.name, description: l.description, kind: l.kind, filter, summary: filter ? describeFilter(filter) : null, count: n,
    createdAt: l.created_at, updatedAt: l.updated_at,
  };
};

export async function listLists(userId: string) {
  const { rows } = await utcQuery(pool, `SELECT * FROM contact_lists WHERE user_id = $1 ORDER BY name`, [userId]);
  const out = [];
  for (const l of rows) out.push(view(l, await count(userId, l)));
  return out;
}

export async function getList(userId: string, id: string) {
  const l = await own(userId, id);
  return view(l, await count(userId, l));
}

export async function createList(userId: string, raw: any) {
  const name = String(raw?.name ?? "").trim().slice(0, 120);
  if (!name) throw new ListError(400, "Give the list a name");
  const kind = raw?.kind === "segment" ? "segment" : "static";
  const filter = kind === "segment" ? parse(() => normalizeFilter(raw?.filter)) : null;
  const { rows } = await utcQuery(pool,
    `INSERT INTO contact_lists (user_id, name, description, kind, filter) VALUES ($1, $2, $3, $4, $5::jsonb) RETURNING *`,
    [userId, name, raw?.description ? String(raw.description).slice(0, 500) : null, kind, filter ? JSON.stringify(filter) : null]);
  if (kind === "static" && Array.isArray(raw?.contactIds) && raw.contactIds.length) await addMembers(userId, rows[0].id, raw.contactIds);
  return getList(userId, rows[0].id);
}

export async function updateList(userId: string, id: string, raw: any) {
  const l = await own(userId, id);
  const name = raw?.name === undefined ? l.name : String(raw.name).trim().slice(0, 120) || l.name;
  const filter = l.kind === "segment" && raw?.filter !== undefined ? parse(() => normalizeFilter(raw.filter)) : l.filter;
  await utcQuery(pool, `UPDATE contact_lists SET name = $2, description = $3, filter = $4::jsonb, updated_at = now() WHERE id = $1`,
    [id, name, raw?.description === undefined ? l.description : (raw.description ? String(raw.description).slice(0, 500) : null), filter ? JSON.stringify(filter) : null]);
  return getList(userId, id);
}

export async function deleteList(userId: string, id: string) {
  await own(userId, id);
  await utcQuery(pool, `DELETE FROM contact_lists WHERE id = $1 AND user_id = $2`, [id, userId]);
  // Campaigns (calling and messaging) that used it simply lose that list from their audience.
  for (const table of ["campaigns", "messaging_campaigns"]) {
    await utcQuery(pool,
      `UPDATE ${table} SET audience = jsonb_build_object(
         'include', coalesce((SELECT jsonb_agg(x) FROM jsonb_array_elements_text(audience -> 'include') x WHERE x <> $2), '[]'::jsonb),
         'exclude', coalesce((SELECT jsonb_agg(x) FROM jsonb_array_elements_text(audience -> 'exclude') x WHERE x <> $2), '[]'::jsonb))
       WHERE user_id = $1 AND audience IS NOT NULL AND (audience -> 'include' ? $2 OR audience -> 'exclude' ? $2)`, [userId, id]);
  }
  return { id };
}

/** Adds people to a static list (only this workspace's contacts). */
export async function addMembers(userId: string, listId: string, contactIds: unknown) {
  const l = await own(userId, listId);
  if (l.kind !== "static") throw new ListError(409, "A segment's people come from its filter");
  const ids = Array.isArray(contactIds) ? contactIds.filter((x): x is string => typeof x === "string" && ID.test(x)).slice(0, 100_000) : [];
  if (!ids.length) throw new ListError(400, "Choose contacts");
  const { rowCount } = await utcQuery(pool,
    `INSERT INTO contact_list_members (list_id, global_contact_id)
     SELECT $1, c.id FROM global_contacts c WHERE c.user_id = $2 AND c.id = ANY ($3::varchar[]) ON CONFLICT DO NOTHING`, [listId, userId, ids]);
  await utcQuery(pool, `UPDATE contact_lists SET updated_at = now() WHERE id = $1`, [listId]);
  return { added: rowCount ?? 0 };
}

export async function removeMembers(userId: string, listId: string, contactIds: unknown) {
  const l = await own(userId, listId);
  if (l.kind !== "static") throw new ListError(409, "A segment's people come from its filter");
  const ids = Array.isArray(contactIds) ? contactIds.filter((x): x is string => typeof x === "string" && ID.test(x)) : [];
  const { rowCount } = await utcQuery(pool, `DELETE FROM contact_list_members WHERE list_id = $1 AND global_contact_id = ANY ($2::varchar[])`, [listId, ids]);
  return { removed: rowCount ?? 0 };
}

/** How many people a filter matches now, with a few names (the segment editor's live count). */
export async function previewFilter(userId: string, raw: unknown) {
  const f = parse(() => normalizeFilter(raw));
  const { where, params } = filterSql(f, 1);
  const cond = where.map((w) => `AND ${w}`).join(" ");
  const [{ rows: n }, { rows: sample }] = await Promise.all([
    utcQuery(pool, `SELECT count(*)::int AS n FROM global_contacts c WHERE c.user_id = $1 AND c.merged_into_id IS NULL ${cond}`, [userId, ...params]),
    utcQuery(pool, `SELECT c.id, coalesce(c.display_name, nullif(concat_ws(' ', c.first_name, c.last_name), ''), c.primary_phone) AS name
                    FROM global_contacts c WHERE c.user_id = $1 AND c.merged_into_id IS NULL ${cond} ORDER BY c.last_activity_at DESC NULLS LAST LIMIT 5`, [userId, ...params]),
  ]);
  return { count: n[0].n, sample: sample.map((s) => ({ id: s.id, name: s.name })), summary: describeFilter(f) };
}

/** A list's people as CSV (name, phone, email, company, tags). */
export async function exportList(userId: string, listId: string) {
  const ids = await memberIds(userId, listId);
  const { rows } = await utcQuery(pool,
    `SELECT coalesce(display_name, concat_ws(' ', first_name, last_name)) AS name, first_name, last_name, primary_phone, primary_email, company, array_to_string(tags, ';') AS tags
     FROM global_contacts WHERE user_id = $1 AND id = ANY ($2::varchar[]) ORDER BY display_name`, [userId, ids]);
  const cell = (v: unknown) => {
    let s = String(v ?? "");
    if (/^[=+\-@\t\r]/.test(s) && !/^[+-]?\d[\d ().-]*$/.test(s)) s = `'${s}`; // formulas only; "+971…" stays a number
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return ["name,first_name,last_name,phone,email,company,tags", ...rows.map((r) => [r.name, r.first_name, r.last_name, r.primary_phone, r.primary_email, r.company, r.tags].map(cell).join(","))].join("\r\n") + "\r\n";
}

/** Tags many contacts at once (Contacts page bulk action). */
export async function bulkTag(userId: string, contactIds: unknown, tag: unknown, remove = false) {
  const t = String(tag ?? "").trim().toLowerCase().slice(0, 50);
  if (!t) throw new ListError(400, "Give a tag");
  const ids = Array.isArray(contactIds) ? contactIds.filter((x): x is string => typeof x === "string" && ID.test(x)).slice(0, 100_000) : [];
  if (!ids.length) throw new ListError(400, "Choose contacts");
  const { rowCount } = await utcQuery(pool,
    remove
      ? `UPDATE global_contacts SET tags = array_remove(tags, $3), updated_at = now() WHERE user_id = $1 AND id = ANY ($2::varchar[]) AND $3 = ANY (tags)`
      : `UPDATE global_contacts SET tags = array_append(coalesce(tags, '{}'), $3), updated_at = now() WHERE user_id = $1 AND id = ANY ($2::varchar[]) AND NOT ($3 = ANY (coalesce(tags, '{}')))`,
    [userId, ids, t]);
  return { changed: rowCount ?? 0 };
}

// ── Campaign audience ────────────────────────────────────────────────────────────────

export async function getAudience(userId: string, campaignId: string): Promise<Audience> {
  const { rows } = await utcQuery(pool, `SELECT audience FROM campaigns WHERE id = $1 AND user_id = $2`, [campaignId, userId]);
  if (!rows[0]) throw new ListError(404, "Campaign not found");
  return normalizeAudience(rows[0].audience ?? {});
}

export async function saveAudience(userId: string, campaignId: string, raw: unknown) {
  const a = parse(() => normalizeAudience(raw));
  for (const id of [...a.include, ...a.exclude]) await own(userId, id);
  const { rowCount } = await utcQuery(pool, `UPDATE campaigns SET audience = $3::jsonb WHERE id = $1 AND user_id = $2`, [campaignId, userId, JSON.stringify(a)]);
  if (!rowCount) throw new ListError(404, "Campaign not found");
  return { audience: a, ...(await syncAudience(userId, campaignId)) };
}

/**
 * Makes the campaign's contacts match its audience: people of the included lists who aren't contacts yet are added
 * (as "pending"); excluded people who haven't been called are removed. Contacts already called are kept (history).
 */
export async function syncAudience(userId: string, campaignId: string) {
  const a = await getAudience(userId, campaignId);
  if (!a.include.length && !a.exclude.length) return { added: 0, removed: 0 };
  const include = new Set<string>();
  for (const id of a.include) for (const m of await memberIds(userId, id)) include.add(m);
  const exclude = new Set<string>();
  for (const id of a.exclude) for (const m of await memberIds(userId, id)) exclude.add(m);
  const wanted = [...include].filter((x) => !exclude.has(x));
  // The plan's contacts-per-campaign limit applies to lists too.
  const { rows: lim } = await utcQuery(pool,
    `SELECT p.max_contacts_per_campaign AS max, (SELECT count(*)::int FROM contacts WHERE campaign_id = $2) AS have
     FROM users u LEFT JOIN plans p ON p.name = coalesce(u.plan_type, 'free') WHERE u.id = $1`, [userId, campaignId]);
  const max = lim[0]?.max;
  if (max && max > 0 && max < 999_999 && lim[0].have + wanted.length > max) {
    const { rows: fresh } = await utcQuery(pool,
      `SELECT count(*)::int AS n FROM global_contacts c WHERE c.id = ANY ($2::varchar[]) AND NOT EXISTS (SELECT 1 FROM contacts k WHERE k.campaign_id = $1 AND k.global_contact_id = c.id)`,
      [campaignId, wanted]);
    if (lim[0].have + fresh[0].n > max) throw new ListError(403, `Your plan allows ${max} contacts per campaign; this audience would make ${lim[0].have + fresh[0].n}`);
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // Same person = same contact id, or the same phone (they may have been uploaded before).
    const added = wanted.length ? await utcQuery(client,
      `INSERT INTO contacts (campaign_id, first_name, last_name, phone, email, custom_fields, status, global_contact_id)
       SELECT $1::varchar, coalesce(nullif(c.first_name, ''), nullif(c.display_name, ''), 'there'), c.last_name, c.primary_phone, c.primary_email, c.custom_fields, 'pending', c.id
       FROM global_contacts c
       WHERE c.user_id = $2 AND c.id = ANY ($3::varchar[]) AND coalesce(c.primary_phone, '') <> ''
         AND NOT EXISTS (SELECT 1 FROM contacts k WHERE k.campaign_id = $1::varchar
                         AND (k.global_contact_id = c.id OR gc_phone_key(k.phone) = gc_phone_key(c.primary_phone)))`,
      [campaignId, userId, wanted]) : { rowCount: 0 };
    const removed = exclude.size ? await utcQuery(client,
      `DELETE FROM contacts k WHERE k.campaign_id = $1 AND k.attempts = 0 AND k.status = 'pending'
         AND NOT EXISTS (SELECT 1 FROM calls x WHERE x.contact_id = k.id) AND NOT EXISTS (SELECT 1 FROM plivo_calls x WHERE x.contact_id = k.id)
         AND NOT EXISTS (SELECT 1 FROM twilio_openai_calls x WHERE x.contact_id = k.id)
         AND (k.global_contact_id = ANY ($2::varchar[])
              OR gc_phone_key(k.phone) IN (SELECT gc_phone_key(primary_phone) FROM global_contacts WHERE id = ANY ($2::varchar[])))`,
      [campaignId, [...exclude]]) : { rowCount: 0 };
    await client.query(`UPDATE campaigns SET total_contacts = (SELECT count(*) FROM contacts WHERE campaign_id = $1) WHERE id = $1`, [campaignId]);
    await client.query("COMMIT");
    return { added: added.rowCount ?? 0, removed: removed.rowCount ?? 0 };
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

export { EMPTY_FILTER };
