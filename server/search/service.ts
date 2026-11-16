/**
 * DSH-07: one search box across the modules (Postgres, per account; each kind is a bounded query on the
 * account's own rows). A phone number finds the contact, its leads, calls (every engine) and conversations;
 * "#123" finds tasks, tickets and invoices by number. Team members only get the kinds their role may read.
 *
 * Recent items: what each person opened from search (owner and each team member apart), the last 20.
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { teamMemberMay } from "../plugins/team-management-adapter";
import { parseQuery, isAppLink, SEARCH_KINDS, SEARCH_KIND_LABEL, type ParsedQuery, type SearchKind, type SearchResult } from "@shared/search";

/** The API path whose read permission a team member needs for each kind. */
const KIND_PATH: Record<SearchKind, string> = {
  contact: "/api/contacts",
  lead: "/api/crm",
  call: "/api/calls",
  conversation: "/api/conversations",
  property: "/api/holiday-homes",
  reservation: "/api/holiday-homes",
  task: "/api/tasks",
  ticket: "/api/holiday-homes/tickets",
  invoice: "/api/finance",
  supplier: "/api/holiday-homes/suppliers",
  campaign: "/api/campaigns",
};

export interface Searcher {
  /** Team member's permissions; null = the owner. */
  permissions: unknown | null;
}

export function searchableKinds(who: Searcher): SearchKind[] {
  return SEARCH_KINDS.filter((k) => !who.permissions || teamMemberMay("GET", KIND_PATH[k], who.permissions));
}

const DIGITS = (col: string) => `regexp_replace(coalesce(${col}, ''), '\\D', '', 'g')`;
const name = (first: string, last: string) => `nullif(btrim(concat_ws(' ', ${first}, ${last})), '')`;

type Finder = (userId: string, q: ParsedQuery, limit: number) => Promise<SearchResult[]>;

/**
 * Each finder: $1 = user id, $2 = ILIKE pattern, $3 = phone digits (or ''), $4 = record number (or -1), $5 = limit.
 * Matches on phone digits only when the query looks like a phone number.
 */
const FINDERS: Record<SearchKind, Finder> = {
  contact: async (userId, q, limit) => (await run(
    `SELECT c.id, coalesce(c.display_name, ${name("c.first_name", "c.last_name")}, c.primary_phone, c.primary_email) AS title,
            concat_ws(' · ', c.primary_phone, c.primary_email, c.company) AS subtitle
     FROM global_contacts c
     WHERE c.user_id = $1 AND c.merged_into_id IS NULL AND (
       c.display_name ILIKE $2 OR ${name("c.first_name", "c.last_name")} ILIKE $2 OR c.company ILIKE $2 OR c.primary_email ILIKE $2
       OR ($3 <> '' AND EXISTS (SELECT 1 FROM global_contact_identities i WHERE i.contact_id = c.id AND i.type = 'phone' AND i.match_key LIKE '%' || $3 || '%')))
     ORDER BY c.last_activity_at DESC NULLS LAST LIMIT $5`, userId, q, limit))
    .map((r) => ({ kind: "contact", id: r.id, title: r.title || "Contact", subtitle: r.subtitle || null, link: `/app/contacts/${r.id}` })),

  lead: async (userId, q, limit) => (await run(
    `SELECT l.id, coalesce(${name("l.first_name", "l.last_name")}, l.phone) AS title, concat_ws(' · ', l.phone, l.email, 'Stage: ' || l.stage) AS subtitle
     FROM leads l
     WHERE l.user_id = $1 AND (${name("l.first_name", "l.last_name")} ILIKE $2 OR l.email ILIKE $2 OR l.company ILIKE $2
       OR ($3 <> '' AND ${DIGITS("l.phone")} LIKE '%' || $3 || '%'))
     ORDER BY l.updated_at DESC LIMIT $5`, userId, q, limit))
    .map((r) => ({ kind: "lead", id: r.id, title: r.title, subtitle: r.subtitle || null, link: `/app/crm?lead=${r.id}` })),

  call: async (userId, q, limit) => {
    if (!q.phoneDigits) return []; // calls are found by number (their content is searched through the contact)
    const part = (table: string, phone: string, owner: string) =>
      `SELECT c.id, ${phone} AS phone, c.status, c.created_at, c.call_direction AS direction, cp.name AS campaign FROM ${table} c
       LEFT JOIN campaigns cp ON cp.id = c.campaign_id
       WHERE ${owner} AND (${DIGITS("c.from_number")} LIKE '%' || $3 || '%' OR ${DIGITS("c.to_number")} LIKE '%' || $3 || '%'${table === "calls" ? ` OR ${DIGITS("c.phone_number")} LIKE '%' || $3 || '%'` : ""})`;
    const rows = await run(
      `SELECT * FROM (
         ${part("calls", "coalesce(c.phone_number, c.to_number, c.from_number)", "(c.user_id = $1 OR cp.user_id = $1)")}
         UNION ALL ${part("plivo_calls", "CASE WHEN c.call_direction = 'incoming' THEN c.from_number ELSE c.to_number END", "c.user_id = $1")}
         UNION ALL ${part("twilio_openai_calls", "CASE WHEN c.call_direction = 'incoming' THEN c.from_number ELSE c.to_number END", "c.user_id = $1")}
       ) x ORDER BY created_at DESC LIMIT $5`, userId, q, limit);
    return rows.map((r) => ({
      kind: "call" as const, id: r.id, title: `${r.direction === "incoming" ? "Call from" : "Call to"} ${r.phone ?? "unknown"}`,
      subtitle: [r.campaign ? `Campaign: ${r.campaign}` : null, `Status: ${r.status}`, r.created_at instanceof Date ? `${r.created_at.toISOString().slice(0, 16).replace("T", " ")} UTC` : null].filter(Boolean).join(" · ") || null,
      link: `/app/calls/${r.id}`,
    }));
  },

  conversation: async (userId, q, limit) => (await run(
    `SELECT c.id, coalesce(c.contact_name, c.contact_address, 'Conversation') AS title, concat_ws(' · ', 'Channel: ' || replace(c.channel, '_', ' '), c.contact_address, 'Last message: ' || c.last_message_preview) AS subtitle
     FROM conversations c
     WHERE c.user_id = $1 AND (c.contact_name ILIKE $2 OR c.contact_address ILIKE $2 OR c.subject ILIKE $2
       OR ($3 <> '' AND ${DIGITS("c.contact_address")} LIKE '%' || $3 || '%'))
     ORDER BY c.last_message_at DESC NULLS LAST LIMIT $5`, userId, q, limit))
    .map((r) => ({ kind: "conversation", id: r.id, title: r.title, subtitle: r.subtitle ? String(r.subtitle).slice(0, 140) : null, link: `/app/inbox?c=${r.id}` })),

  property: async (userId, q, limit) => (await run(
    `SELECT id, name AS title, concat_ws(', ', address_line, city) AS subtitle FROM properties
     WHERE user_id = $1 AND archived_at IS NULL AND (name ILIKE $2 OR address_line ILIKE $2 OR city ILIKE $2)
     ORDER BY name LIMIT $5`, userId, q, limit))
    .map((r) => ({ kind: "property", id: r.id, title: r.title, subtitle: r.subtitle || null, link: `/app/properties/${r.id}` })),

  reservation: async (userId, q, limit) => (await run(
    `SELECT r.id, coalesce(r.guest_name, 'Booking') AS title, concat_ws(' · ', 'Property: ' || p.name, 'Stay: ' || r.check_in::text || ' → ' || r.check_out::text, 'Channel: ' || r.channel) AS subtitle
     FROM reservations r JOIN properties p ON p.id = r.property_id
     WHERE r.user_id = $1 AND r.kind = 'booking' AND (r.guest_name ILIKE $2 OR r.guest_email ILIKE $2 OR r.external_id ILIKE $2
       OR ($3 <> '' AND ${DIGITS("r.guest_phone")} LIKE '%' || $3 || '%'))
     ORDER BY r.check_in DESC LIMIT $5`, userId, q, limit))
    .map((r) => ({ kind: "reservation", id: r.id, title: r.title, subtitle: r.subtitle || null, link: "/app/reservations" })),

  task: async (userId, q, limit) => (await run(
    `SELECT t.id, '#' || t.number || ' ' || t.title AS title, concat_ws(' · ', 'Status: ' || replace(t.status, '_', ' '), 'Property: ' || p.name) AS subtitle
     FROM tasks t LEFT JOIN properties p ON p.id = t.property_id
     WHERE t.user_id = $1 AND (t.title ILIKE $2 OR t.number = $4)
     ORDER BY (t.number = $4) DESC, t.updated_at DESC LIMIT $5`, userId, q, limit))
    .map((r) => ({ kind: "task", id: r.id, title: r.title, subtitle: r.subtitle || null, link: `/app/tasks/${r.id}` })),

  ticket: async (userId, q, limit) => (await run(
    `SELECT t.id, '#' || t.number || ' ' || t.title AS title, concat_ws(' · ', 'Status: ' || replace(t.status, '_', ' '), 'Property: ' || p.name) AS subtitle
     FROM maintenance_tickets t LEFT JOIN properties p ON p.id = t.property_id
     WHERE t.user_id = $1 AND (t.title ILIKE $2 OR t.number = $4)
     ORDER BY (t.number = $4) DESC, t.updated_at DESC LIMIT $5`, userId, q, limit))
    .map((r) => ({ kind: "ticket", id: r.id, title: r.title, subtitle: r.subtitle || null, link: `/app/maintenance/${r.id}` })),

  invoice: async (userId, q, limit) => (await run(
    `SELECT f.id, initcap(replace(f.type, '_', ' ')) || ' #' || f.number || coalesce(' — ' || s.name, '') AS title,
            concat_ws(' · ', 'Ref: ' || f.reference, f.description, 'Total: ' || f.total::text || ' ' || f.currency, 'Status: ' || f.status) AS subtitle
     FROM finance_records f LEFT JOIN suppliers s ON s.id = f.supplier_id
     WHERE f.user_id = $1 AND (f.number = $4 OR f.reference ILIKE $2 OR f.description ILIKE $2 OR s.name ILIKE $2)
     ORDER BY (f.number = $4) DESC, f.record_date DESC NULLS LAST, f.created_at DESC LIMIT $5`, userId, q, limit))
    .map((r) => ({ kind: "invoice", id: r.id, title: r.title, subtitle: r.subtitle ? String(r.subtitle).slice(0, 140) : null, link: `/app/finance/${r.id}` })),

  supplier: async (userId, q, limit) => (await run(
    `SELECT id, name AS title, concat_ws(' · ', 'Contact: ' || contact_name, phone, email) AS subtitle FROM suppliers
     WHERE user_id = $1 AND archived_at IS NULL AND (name ILIKE $2 OR contact_name ILIKE $2 OR email ILIKE $2
       OR ($3 <> '' AND (${DIGITS("phone")} LIKE '%' || $3 || '%' OR ${DIGITS("whatsapp")} LIKE '%' || $3 || '%')))
     ORDER BY name LIMIT $5`, userId, q, limit))
    .map((r) => ({ kind: "supplier", id: r.id, title: r.title, subtitle: r.subtitle || null, link: `/app/maintenance/suppliers/${r.id}` })),

  campaign: async (userId, q, limit) => (await run(
    `SELECT id, name AS title, concat_ws(' · ', status, type) AS subtitle FROM campaigns
     WHERE user_id = $1 AND deleted_at IS NULL AND name ILIKE $2 ORDER BY created_at DESC LIMIT $5`, userId, q, limit))
    .map((r) => ({ kind: "campaign", id: r.id, title: r.title, subtitle: r.subtitle || null, link: `/app/campaigns/${r.id}` })),
};

/** Every finder gets the same five parameters; the CTE types them all, so a finder may leave some unused. */
const PARAMS = `WITH _params AS (SELECT $1::text AS user_id, $2::text AS pattern, $3::text AS digits, $4::int AS number, $5::int AS max_rows) `;

async function run(sql: string, userId: string, q: ParsedQuery, limit: number): Promise<any[]> {
  const { rows } = await utcQuery(pool, PARAMS + sql, [userId, q.like, q.phoneDigits ?? "", q.number ?? -1, limit]);
  return rows;
}

export interface SearchGroup { kind: SearchKind; label: string; items: SearchResult[] }

/** Results grouped by kind (only kinds with results), at most `perKind` each. */
export async function search(userId: string, raw: string, who: Searcher, opts: { perKind?: number; kinds?: SearchKind[] } = {}): Promise<{ query: string; groups: SearchGroup[] }> {
  const q = parseQuery(raw);
  if (!q) return { query: String(raw ?? "").trim(), groups: [] };
  const perKind = Math.min(Math.max(opts.perKind ?? 5, 1), 20);
  const kinds = searchableKinds(who).filter((k) => !opts.kinds || opts.kinds.includes(k));
  const results = await Promise.all(kinds.map(async (k) => {
    try {
      return await FINDERS[k](userId, q, perKind);
    } catch (e) {
      console.error(`[Search] ${k} failed:`, e);
      return [];
    }
  }));
  return {
    query: q.text,
    groups: kinds.map((k, i) => ({ kind: k, label: SEARCH_KIND_LABEL[k], items: results[i] })).filter((g) => g.items.length),
  };
}

// ── Recent items ─────────────────────────────────────────────────────────────────────

const KEEP_RECENT = 20;

export async function recentItems(userId: string, memberKey: string, who: Searcher) {
  const kinds = new Set(searchableKinds(who));
  const { rows } = await utcQuery(pool,
    `SELECT kind, record_id, title, subtitle, link, opened_at FROM search_recent WHERE user_id = $1 AND member_key = $2 ORDER BY opened_at DESC LIMIT ${KEEP_RECENT}`,
    [userId, memberKey]);
  return rows.filter((r) => kinds.has(r.kind)).map((r) => ({ kind: r.kind as SearchKind, id: r.record_id, title: r.title, subtitle: r.subtitle, link: r.link, openedAt: r.opened_at }));
}

export async function rememberItem(userId: string, memberKey: string, raw: any) {
  const kind = raw?.kind;
  if (!(SEARCH_KINDS as readonly string[]).includes(kind)) throw Object.assign(new Error("Unknown kind"), { status: 400 });
  const id = String(raw?.id ?? "").slice(0, 100);
  const title = String(raw?.title ?? "").trim().slice(0, 200);
  if (!id || !title || !isAppLink(raw?.link)) throw Object.assign(new Error("id, title and an /app link are required"), { status: 400 });
  await utcQuery(pool,
    `INSERT INTO search_recent (user_id, member_key, kind, record_id, title, subtitle, link) VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (user_id, member_key, kind, record_id) DO UPDATE SET title = EXCLUDED.title, subtitle = EXCLUDED.subtitle, link = EXCLUDED.link, opened_at = now() AT TIME ZONE 'UTC'`,
    [userId, memberKey, kind, id, title, raw?.subtitle ? String(raw.subtitle).slice(0, 300) : null, raw.link]);
  await utcQuery(pool,
    `DELETE FROM search_recent WHERE user_id = $1 AND member_key = $2 AND id NOT IN (
       SELECT id FROM search_recent WHERE user_id = $1 AND member_key = $2 ORDER BY opened_at DESC LIMIT ${KEEP_RECENT})`, [userId, memberKey]);
}

export async function clearRecent(userId: string, memberKey: string) {
  await utcQuery(pool, `DELETE FROM search_recent WHERE user_id = $1 AND member_key = $2`, [userId, memberKey]);
}
