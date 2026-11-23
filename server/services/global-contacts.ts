/**
 * PLT-05: one contact record per person, across campaigns, CRM, chat, calls, appointments,
 * forms and WhatsApp.
 *
 * Linking happens in the database (migrations/0002_global_contacts_linking.sql: triggers call
 * gc_link / gc_resolve, merges go through gc_merge), so this service only reads, edits and
 * merges. Everything is scoped to the account owner (userId).
 */
import { pool } from "../db";
import { normalizeConsent, normalizeTimezone, ConsentInputError } from "../calling/consent";

export class GlobalContactError extends Error {
  constructor(public status: number, message: string, public details?: Record<string, unknown>) {
    super(message);
  }
}

const ID = /^[0-9a-f-]{36}$/i;
const IDENTITY_TYPES = ["phone", "email", "instagram", "facebook", "other"] as const;
const CONSENT_CHANNELS = ["call", "sms", "whatsapp", "email"] as const;

/** Linked tables that may not exist (plugin tables) are checked once per process. */
const tableExists = new Map<string, boolean>();
async function hasTable(name: string): Promise<boolean> {
  if (!tableExists.has(name)) {
    const { rows } = await pool.query(
      `SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 AND column_name = 'global_contact_id') AS ok`,
      [name],
    );
    tableExists.set(name, rows[0].ok);
  }
  return tableExists.get(name)!;
}

function contactRow(r: any) {
  return {
    id: r.id,
    displayName: r.display_name || [r.first_name, r.last_name].filter(Boolean).join(" ") || r.primary_phone || r.primary_email || "Unknown",
    firstName: r.first_name,
    lastName: r.last_name,
    company: r.company,
    primaryPhone: r.primary_phone,
    primaryEmail: r.primary_email,
    tags: r.tags ?? [],
    customFields: r.custom_fields ?? {},
    consent: r.consent ?? {},
    timezone: r.timezone ?? null,
    ownerMemberId: r.owner_member_id,
    source: r.source,
    mergedIntoId: r.merged_into_id,
    lastActivityAt: r.last_activity_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function identityRow(r: any) {
  return { id: r.id, type: r.type, value: r.value, isPrimary: r.is_primary, source: r.source, createdAt: r.created_at };
}

async function getOwned(userId: string, id: string) {
  if (!ID.test(id)) throw new GlobalContactError(404, "Contact not found");
  const { rows } = await pool.query(`SELECT * FROM global_contacts WHERE id = $1 AND user_id = $2`, [id, userId]);
  if (!rows[0]) throw new GlobalContactError(404, "Contact not found");
  return rows[0];
}

export async function listContacts(userId: string, opts: { search?: string; tag?: string; limit?: number; offset?: number; ids?: string[] | null } = {}) {
  const limit = Math.min(Math.max(Number(opts.limit) || 50, 1), 200);
  const offset = Math.max(Number(opts.offset) || 0, 0);
  const search = opts.search?.trim() || null;
  const digits = search ? search.replace(/\D/g, "") : "";
  const params: unknown[] = [userId, search, digits.length >= 4 ? digits : null, opts.tag || null, limit, offset, opts.ids ?? null];
  const where = `
    c.user_id = $1 AND c.merged_into_id IS NULL
    AND ($2::text IS NULL
         OR c.display_name ILIKE '%' || $2 || '%' OR c.first_name ILIKE '%' || $2 || '%' OR c.last_name ILIKE '%' || $2 || '%'
         OR c.company ILIKE '%' || $2 || '%'
         OR EXISTS (SELECT 1 FROM global_contact_identities i WHERE i.contact_id = c.id
                    AND (i.value ILIKE '%' || $2 || '%' OR ($3::text IS NOT NULL AND i.type = 'phone' AND regexp_replace(i.value, '\\D', '', 'g') LIKE '%' || $3 || '%'))))
    AND ($4::text IS NULL OR $4 = ANY (c.tags))
    AND ($7::varchar[] IS NULL OR c.id = ANY ($7::varchar[]))`;
  const [list, total] = await Promise.all([
    pool.query(
      `SELECT c.*,
              (SELECT coalesce(json_agg(json_build_object('id', i.id, 'type', i.type, 'value', i.value, 'isPrimary', i.is_primary) ORDER BY i.is_primary DESC, i.created_at), '[]')
                 FROM global_contact_identities i WHERE i.contact_id = c.id) AS identities,
              (SELECT count(DISTINCT k.campaign_id)::int FROM contacts k WHERE k.global_contact_id = c.id) AS campaign_count
       FROM global_contacts c WHERE ${where}
       ORDER BY c.last_activity_at DESC NULLS LAST, c.created_at DESC
       LIMIT $5 OFFSET $6`,
      params,
    ),
    pool.query(`SELECT count(*)::int AS n FROM global_contacts c WHERE ${where.replace(/\$7/g, "$5")}`, [...params.slice(0, 4), params[6]]),
  ]);
  return {
    data: list.rows.map((r) => ({ ...contactRow(r), identities: r.identities, campaignCount: r.campaign_count })),
    total: total.rows[0].n as number,
  };
}

/** The contact with its identities, campaigns and per-channel counts. A merged contact returns the one it was merged into. */
export async function getContact(userId: string, id: string) {
  let row = await getOwned(userId, id);
  let redirectedFrom: string | null = null;
  if (row.merged_into_id) {
    const { rows } = await pool.query(`SELECT gc_follow_merge($1) AS id`, [row.id]);
    redirectedFrom = row.id;
    row = await getOwned(userId, rows[0].id);
  }
  const [identities, campaigns, counts] = await Promise.all([
    pool.query(`SELECT * FROM global_contact_identities WHERE contact_id = $1 ORDER BY type, is_primary DESC, created_at`, [row.id]),
    pool.query(
      `SELECT k.id AS campaign_contact_id, k.status, k.created_at, cp.id, cp.name
       FROM contacts k JOIN campaigns cp ON cp.id = k.campaign_id
       WHERE k.global_contact_id = $1 ORDER BY k.created_at DESC`,
      [row.id],
    ),
    pool.query(
      `SELECT
         (SELECT count(*) FROM calls WHERE global_contact_id = $1)
       + (SELECT count(*) FROM twilio_openai_calls WHERE global_contact_id = $1)
       + (SELECT count(*) FROM plivo_calls WHERE global_contact_id = $1)
       + (SELECT count(*) FROM sip_calls WHERE global_contact_id = $1) AS calls,
         (SELECT count(*) FROM leads WHERE global_contact_id = $1) AS leads,
         (SELECT count(*) FROM chat_leads WHERE global_contact_id = $1) AS chats,
         (SELECT count(*) FROM appointments WHERE global_contact_id = $1) AS appointments,
         (SELECT count(*) FROM form_submissions WHERE global_contact_id = $1) AS forms`,
      [row.id],
    ),
  ]);
  const c = counts.rows[0];
  return {
    ...contactRow(row),
    redirectedFrom,
    identities: identities.rows.map(identityRow),
    campaigns: campaigns.rows.map((r) => ({ id: r.id, name: r.name, status: r.status, campaignContactId: r.campaign_contact_id, addedAt: r.created_at })),
    counts: { calls: Number(c.calls), leads: Number(c.leads), chats: Number(c.chats), appointments: Number(c.appointments), forms: Number(c.forms) },
  };
}

export type TimelineEvent = {
  id: string;
  at: string;
  channel: "call" | "chat" | "whatsapp" | "email" | "campaign" | "crm" | "appointment" | "form" | "contact";
  title: string;
  detail?: string | null;
  status?: string | null;
  direction?: string | null;
  link?: string | null;
  meta?: Record<string, unknown>;
};

/** Every interaction with the person, newest first, across all channels. */
export async function getTimeline(userId: string, id: string, opts: { limit?: number } = {}): Promise<TimelineEvent[]> {
  const contact = await getOwned(userId, id);
  const cid = contact.merged_into_id ? (await pool.query(`SELECT gc_follow_merge($1) AS id`, [id])).rows[0].id : contact.id;
  const limit = Math.min(Math.max(Number(opts.limit) || 100, 1), 500);
  const parts: string[] = [
    `SELECT 'campaign:' || k.id, k.created_at::timestamptz, 'campaign', 'Added to campaign "' || cp.name || '"', NULL, k.status, NULL, '/app/campaigns/' || cp.id, NULL::jsonb
       FROM contacts k JOIN campaigns cp ON cp.id = k.campaign_id WHERE k.global_contact_id = $1`,
    `SELECT 'call:' || x.id, x.created_at::timestamptz, 'call', 'Call', left(coalesce(x.ai_summary, x.transcript::text), 300), x.status, x.call_direction, '/app/calls/' || x.id,
            jsonb_build_object('duration', x.duration, 'sentiment', x.sentiment, 'recording', x.recording_url IS NOT NULL, 'engine', coalesce(x.engine_type, 'elevenlabs'))
       FROM calls x WHERE x.global_contact_id = $1`,
    `SELECT 'call:' || x.id, x.created_at::timestamptz, 'call', 'Call (Twilio + OpenAI)', left(coalesce(x.ai_summary, x.transcript::text), 300), x.status, x.call_direction, NULL,
            jsonb_build_object('duration', x.duration, 'sentiment', x.sentiment, 'recording', x.recording_url IS NOT NULL, 'engine', 'twilio-openai')
       FROM twilio_openai_calls x WHERE x.global_contact_id = $1`,
    `SELECT 'call:' || x.id, x.created_at::timestamptz, 'call', 'Call (Plivo)', left(coalesce(x.ai_summary, x.transcript::text), 300), x.status, x.call_direction, NULL,
            jsonb_build_object('duration', x.duration, 'sentiment', x.sentiment, 'recording', x.recording_url IS NOT NULL, 'engine', 'plivo')
       FROM plivo_calls x WHERE x.global_contact_id = $1`,
    `SELECT 'call:' || x.id, x.created_at::timestamptz, 'call', 'Call (SIP)', left(coalesce(x.ai_summary, x.transcript::text), 300), x.status, x.direction, NULL,
            jsonb_build_object('duration', x.duration_seconds, 'sentiment', x.sentiment, 'recording', x.recording_url IS NOT NULL, 'engine', 'sip')
       FROM sip_calls x WHERE x.global_contact_id = $1`,
    `SELECT 'lead:' || l.id, l.created_at::timestamptz, 'crm', 'CRM lead created', l.company, l.stage, NULL, '/app/crm', NULL
       FROM leads l WHERE l.global_contact_id = $1`,
    `SELECT 'lead-activity:' || a.id, a.created_at::timestamptz, 'crm', coalesce(a.title, a.activity_type), a.description, NULL, NULL, '/app/crm', NULL
       FROM lead_activities a JOIN leads l ON l.id = a.lead_id WHERE l.global_contact_id = $1`,
    `SELECT 'lead-note:' || n.id, n.created_at::timestamptz, 'crm', 'Note', left(n.content, 300), NULL, NULL, '/app/crm', NULL
       FROM lead_notes n JOIN leads l ON l.id = n.lead_id WHERE l.global_contact_id = $1`,
    `SELECT 'chat-lead:' || cl.id, cl.created_at, 'chat', 'Left contact details in website chat "' || b.name || '"', NULL, NULL, NULL, NULL, NULL
       FROM chat_leads cl JOIN chat_chatbots b ON b.id = cl.chatbot_id WHERE cl.global_contact_id = $1`,
    // the chat conversation the lead came from, as one event per session
    `SELECT 'chat-session:' || cl.id, min(m.created_at), 'chat', 'Website chat with "' || b.name || '"',
            left((array_agg(m.content ORDER BY m.created_at) FILTER (WHERE m.role = 'user'))[1], 300), NULL, 'inbound', NULL,
            jsonb_build_object('messages', count(m.*), 'lastMessageAt', max(m.created_at), 'sessionId', cl.session_id)
       FROM chat_leads cl JOIN chat_chatbots b ON b.id = cl.chatbot_id
       JOIN chat_messages m ON m.chatbot_id = cl.chatbot_id AND m.session_id = cl.session_id
       WHERE cl.global_contact_id = $1 AND cl.session_id IS NOT NULL
       GROUP BY cl.id, b.name, cl.session_id`,
    `SELECT 'appointment:' || a.id, a.created_at::timestamptz, 'appointment',
            'Appointment ' || a.appointment_date::text || ' ' || left(a.appointment_time::text, 5) || coalesce(' · ' || a.service_name, ''), a.notes, a.status, NULL, '/app/flows/appointments', NULL
       FROM appointments a WHERE a.global_contact_id = $1`,
    `SELECT 'form:' || s.id, s.submitted_at::timestamptz, 'form', 'Form submitted' || coalesce(': ' || f.name, ''), NULL, NULL, NULL, '/app/flows/forms', NULL
       FROM form_submissions s LEFT JOIN forms f ON f.id = s.form_id WHERE s.global_contact_id = $1`,
    `SELECT 'merge:' || g.id, g.created_at::timestamptz, 'contact', 'Merged with another contact', g.reason, NULL, NULL, NULL,
            jsonb_build_object('mergedContactId', g.merged_contact_id, 'moved', g.moved_counts)
       FROM global_contact_merges g WHERE g.kept_contact_id = $1`,
  ];
  if (await hasTable("messaging_conversations")) {
    parts.push(
      `SELECT 'whatsapp:' || mm.id, mm.created_at, 'whatsapp',
              CASE WHEN mm.direction = 'inbound' THEN 'WhatsApp message received' WHEN mm.sender_type = 'agent' THEN 'WhatsApp sent by AI agent' ELSE 'WhatsApp message sent' END,
              left(mm.content, 300), mm.status, mm.direction, '/app/inbox?channel=whatsapp', NULL
         FROM messaging_messages mm JOIN messaging_conversations mc ON mc.id = mm.conversation_id WHERE mc.global_contact_id = $1`,
      `SELECT 'email:' || el.id, el.created_at, 'email', 'Email "' || coalesce(el.template_name, 'template') || '"', el.error, el.status, 'outbound', NULL, NULL
         FROM messaging_email_logs el
         WHERE el.user_id = $2 AND lower(el.recipient) IN (SELECT i.match_key FROM global_contact_identities i WHERE i.contact_id = $1 AND i.type = 'email')`,
    );
  }
  const { rows } = await pool.query(
    `SELECT * FROM (${parts.join("\nUNION ALL\n")}) AS t(id, at, channel, title, detail, status, direction, link, meta)
     ORDER BY at DESC NULLS LAST LIMIT $3`,
    [cid, userId, limit],
  );
  return rows.map((r) => ({
    id: r.id,
    at: r.at,
    channel: r.channel,
    title: r.title,
    detail: r.detail,
    status: r.status,
    direction: r.direction,
    link: r.link,
    meta: r.meta ?? undefined,
  }));
}

function cleanText(v: unknown, max: number): string | null | undefined {
  if (v === undefined) return undefined;
  if (v === null) return null;
  if (typeof v !== "string") throw new GlobalContactError(400, "Invalid value");
  const t = v.trim();
  return t ? t.slice(0, max) : null;
}

export async function updateContact(userId: string, id: string, input: any) {
  const row = await getOwned(userId, id);
  if (row.merged_into_id) throw new GlobalContactError(409, "This contact was merged into another one");
  const sets: string[] = [];
  const params: unknown[] = [row.id];
  const set = (col: string, val: unknown) => {
    params.push(val);
    sets.push(`${col} = $${params.length}`);
  };
  for (const [key, col, max] of [
    ["firstName", "first_name", 100],
    ["lastName", "last_name", 100],
    ["displayName", "display_name", 200],
    ["company", "company", 200],
  ] as const) {
    const v = cleanText(input?.[key], max);
    if (v !== undefined) set(col, v);
  }
  if (input?.tags !== undefined) {
    if (!Array.isArray(input.tags)) throw new GlobalContactError(400, "tags must be a list");
    const tags = [...new Set(input.tags.map((t: unknown) => String(t).trim().toLowerCase()).filter(Boolean))].slice(0, 50) as string[];
    if (tags.some((t) => t.length > 50)) throw new GlobalContactError(400, "A tag can be at most 50 characters");
    set("tags", tags);
  }
  if (input?.customFields !== undefined) {
    if (!input.customFields || typeof input.customFields !== "object" || Array.isArray(input.customFields)) throw new GlobalContactError(400, "customFields must be an object");
    if (JSON.stringify(input.customFields).length > 20000) throw new GlobalContactError(400, "customFields is too large");
    set("custom_fields", JSON.stringify(input.customFields));
  }
  if (input?.consent !== undefined) {
    const consent: Record<string, unknown> = { ...(row.consent ?? {}) };
    for (const [channel, value] of Object.entries(input.consent ?? {})) {
      if (!CONSENT_CHANNELS.includes(channel as any)) throw new GlobalContactError(400, `Unknown consent channel "${channel}"`);
      if (value === null) {
        delete consent[channel];
        continue;
      }
      try {
        consent[channel] = normalizeConsent(value, { source: "manual" }); // CAL-02: basis, source, date, proof
      } catch (err) {
        if (err instanceof ConsentInputError) throw new GlobalContactError(400, err.message);
        throw err;
      }
    }
    set("consent", JSON.stringify(consent));
  }
  if (input?.timezone !== undefined) {
    try {
      set("timezone", normalizeTimezone(input.timezone));
    } catch (err) {
      if (err instanceof ConsentInputError) throw new GlobalContactError(400, err.message);
      throw err;
    }
  }
  if (input?.ownerMemberId !== undefined) {
    if (input.ownerMemberId !== null) {
      const { rows } = await pool.query(
        `SELECT 1 FROM team_members m JOIN teams t ON t.id = m.team_id WHERE m.id = $1 AND t.user_id = $2`,
        [input.ownerMemberId, userId],
      );
      if (!rows[0]) throw new GlobalContactError(400, "Owner must be a member of your team");
    }
    set("owner_member_id", input.ownerMemberId);
  }
  if (sets.length) {
    sets.push("updated_at = now()");
    await pool.query(`UPDATE global_contacts SET ${sets.join(", ")} WHERE id = $1`, params);
  }
  return getContact(userId, row.id);
}

/**
 * Add a phone / email. If it already belongs to another contact, answer 409 with that contact so the UI can offer a
 * merge. `source` records where it came from: typed in by a person ("manual"), or the channel a customer gave it on.
 */
export async function addIdentity(userId: string, id: string, input: { type?: unknown; value?: unknown }, source = "manual") {
  const row = await getOwned(userId, id);
  if (row.merged_into_id) throw new GlobalContactError(409, "This contact was merged into another one");
  const type = String(input?.type || "");
  if (!IDENTITY_TYPES.includes(type as any)) throw new GlobalContactError(400, "Type must be phone, email, instagram, facebook or other");
  const raw = typeof input?.value === "string" ? input.value.trim() : "";
  if (!raw || raw.length > 200) throw new GlobalContactError(400, "Enter a value");
  const { rows: k } = await pool.query(
    `SELECT CASE $1 WHEN 'phone' THEN gc_phone_key($2) WHEN 'email' THEN gc_email_key($2) ELSE lower($2) END AS key,
            CASE $1 WHEN 'phone' THEN gc_phone_value($2) WHEN 'email' THEN gc_email_key($2) ELSE $2 END AS value`,
    [type, raw],
  );
  if (!k[0].key) throw new GlobalContactError(400, type === "phone" ? "Enter a phone number with at least 7 digits" : "Enter a valid email address");
  const { rows: existing } = await pool.query(
    `SELECT i.contact_id FROM global_contact_identities i WHERE i.user_id = $1 AND i.type = $2 AND i.match_key = $3`,
    [userId, type, k[0].key],
  );
  if (existing[0]) {
    if (existing[0].contact_id === row.id) throw new GlobalContactError(409, "This contact already has it");
    throw new GlobalContactError(409, `This ${type} already belongs to another contact. Merge the two contacts instead.`, { contactId: existing[0].contact_id });
  }
  await pool.query(
    `INSERT INTO global_contact_identities (contact_id, user_id, type, value, match_key, is_primary, source)
     VALUES ($1, $2, $3, $4, $5, NOT EXISTS (SELECT 1 FROM global_contact_identities WHERE contact_id = $1 AND type = $3), $6)`,
    [row.id, userId, type, k[0].value, k[0].key, source],
  );
  await refreshPrimary(row.id);
  return getContact(userId, row.id);
}

export async function removeIdentity(userId: string, id: string, identityId: string) {
  const row = await getOwned(userId, id);
  if (!ID.test(identityId)) throw new GlobalContactError(404, "Not found");
  const { rowCount } = await pool.query(`DELETE FROM global_contact_identities WHERE id = $1 AND contact_id = $2`, [identityId, row.id]);
  if (!rowCount) throw new GlobalContactError(404, "Not found");
  await refreshPrimary(row.id);
  return getContact(userId, row.id);
}

async function refreshPrimary(contactId: string) {
  await pool.query(
    `UPDATE global_contact_identities i SET is_primary = (i.id = (
        SELECT j.id FROM global_contact_identities j WHERE j.contact_id = i.contact_id AND j.type = i.type
        ORDER BY j.is_primary DESC, j.created_at LIMIT 1))
     WHERE i.contact_id = $1`,
    [contactId],
  );
  await pool.query(
    `UPDATE global_contacts c SET
       primary_phone = (SELECT value FROM global_contact_identities WHERE contact_id = c.id AND type = 'phone' AND is_primary LIMIT 1),
       primary_email = (SELECT value FROM global_contact_identities WHERE contact_id = c.id AND type = 'email' AND is_primary LIMIT 1),
       updated_at = now()
     WHERE c.id = $1`,
    [contactId],
  );
}

/** Merge `mergeId` into `keepId` (gc_merge: one transaction, audited). Returns the kept contact and the merge record. */
export async function mergeContacts(
  userId: string,
  keepId: string,
  mergeId: string,
  actor: { userId?: string | null; memberId?: string | null },
  reason?: unknown,
) {
  const keep = await getOwned(userId, keepId);
  const merge = await getOwned(userId, mergeId);
  if (keep.id === merge.id) throw new GlobalContactError(400, "Choose two different contacts");
  if (keep.merged_into_id || merge.merged_into_id) throw new GlobalContactError(409, "One of these contacts was already merged");
  const why = typeof reason === "string" ? reason.trim().slice(0, 500) || null : null;
  const { rows } = await pool.query(`SELECT gc_merge($1, $2, $3, $4, $5) AS merge_id`, [
    keep.id,
    merge.id,
    actor.userId ?? null,
    actor.memberId ?? null,
    why,
  ]);
  const record = await pool.query(`SELECT * FROM global_contact_merges WHERE id = $1`, [rows[0].merge_id]);
  return { contact: await getContact(userId, keep.id), merge: mergeRow(record.rows[0]) };
}

function mergeRow(r: any) {
  return {
    id: r.id,
    keptContactId: r.kept_contact_id,
    mergedContactId: r.merged_contact_id,
    mergedName: r.merged_snapshot?.contact?.display_name ?? null,
    movedCounts: r.moved_counts,
    mergedByUserId: r.merged_by_user_id,
    mergedByMemberId: r.merged_by_member_id,
    reason: r.reason,
    createdAt: r.created_at,
  };
}

export async function listMerges(userId: string, contactId?: string) {
  const { rows } = await pool.query(
    `SELECT * FROM global_contact_merges WHERE user_id = $1 AND ($2::text IS NULL OR kept_contact_id = $2 OR merged_contact_id = $2)
     ORDER BY created_at DESC LIMIT 200`,
    [userId, contactId ?? null],
  );
  return rows.map(mergeRow);
}

/** Contacts that look like the same person (same name, or same email name and domain) but have no shared phone / email. */
export async function findDuplicates(userId: string, limit = 50) {
  const { rows } = await pool.query(
    `WITH named AS (
       SELECT id, lower(regexp_replace(coalesce(display_name, concat_ws(' ', first_name, last_name)), '\\s+', ' ', 'g')) AS name_key
       FROM global_contacts WHERE user_id = $1 AND merged_into_id IS NULL
     )
     SELECT name_key, array_agg(id ORDER BY id) AS ids
     FROM named WHERE length(name_key) >= 3 AND name_key NOT IN ('unknown', 'caller', 'customer')
     GROUP BY name_key HAVING count(*) > 1
     ORDER BY count(*) DESC LIMIT $2`,
    [userId, Math.min(Math.max(limit, 1), 200)],
  );
  const groups = [];
  for (const g of rows) {
    const { rows: contacts } = await pool.query(
      `SELECT c.*, (SELECT coalesce(json_agg(json_build_object('type', i.type, 'value', i.value)), '[]') FROM global_contact_identities i WHERE i.contact_id = c.id) AS identities
       FROM global_contacts c WHERE c.id = ANY ($1) ORDER BY c.created_at`,
      [g.ids],
    );
    groups.push({ reason: "Same name", contacts: contacts.map((c) => ({ ...contactRow(c), identities: c.identities })) });
  }
  return groups;
}
