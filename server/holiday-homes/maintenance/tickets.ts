/**
 * HHO-08 core: maintenance tickets — one issue from report to fix, with a timeline.
 *
 *   reported → triaged → quoting → awaiting_approval → scheduled → in_progress → resolved → verified → closed
 *   (+ cancelled from any open status)
 *
 * When a ticket came from a guest's conversation, the guest is told when a technician is booked,
 * when work starts and when it is fixed (HHO-07 "status updates until resolved").
 * Every change is a row in maintenance_ticket_events.
 */
import { z } from "zod";
import { pool } from "../../db";
import { utcQuery } from "../../utils/utc-query";
import { HolidayHomesError } from "../properties";
import { CATEGORY_LABEL, ISSUE_CATEGORIES, URGENCIES, type IssueCategory } from "../issues/classify";
import { sendToGuest } from "../guest-channel";

export const TICKET_STATUSES = ["reported", "triaged", "quoting", "awaiting_approval", "scheduled", "in_progress", "resolved", "verified", "closed", "cancelled"] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];
export const OPEN_STATUSES: TicketStatus[] = ["reported", "triaged", "quoting", "awaiting_approval", "scheduled", "in_progress"];
const FINAL: TicketStatus[] = ["closed", "cancelled"];

/** Who did something on a ticket; `label` is their name at the time (looked up when not given). */
export type Actor = {
  type: "system" | "ai" | "user" | "team_member" | "property_owner" | "staff" | "guest" | "supplier";
  id?: string | null;
  label?: string | null;
};

const ACTOR_FALLBACK: Record<Actor["type"], string> = {
  system: "Automatic", ai: "AI", user: "Owner", team_member: "Team member", property_owner: "Property owner", staff: "Field staff", guest: "Guest", supplier: "Supplier",
};

const ACTOR_NAME_SQL: Partial<Record<Actor["type"], string>> = {
  user: `SELECT coalesce(nullif(name, ''), email) AS n FROM users WHERE id = $1 AND id = $2`,
  team_member: `SELECT coalesce(nullif(btrim(concat_ws(' ', tm.first_name, tm.last_name)), ''), tm.email) AS n FROM team_members tm JOIN teams t ON t.id = tm.team_id WHERE tm.id::text = $1 AND t.user_id = $2`,
  property_owner: `SELECT 'Owner: ' || name AS n FROM property_owners WHERE id = $1 AND user_id = $2`,
  staff: `SELECT name AS n FROM field_staff WHERE id = $1 AND user_id = $2`,
  supplier: `SELECT name AS n FROM suppliers WHERE id = $1 AND user_id = $2`,
};

/** The actor's name for the history ("Aisha Host", "Owner: John Smith", "AI"). */
export async function actorLabel(userId: string, a: Actor): Promise<string> {
  if (a.label) return a.label;
  const sql = ACTOR_NAME_SQL[a.type];
  if (a.id && sql) {
    const { rows } = await utcQuery(pool, sql, [a.id, userId]).catch(() => ({ rows: [] as any[] }));
    if (rows[0]?.n) return rows[0].n as string;
  }
  return ACTOR_FALLBACK[a.type] ?? "Automatic";
}

export function ticketRow(r: any) {
  return {
    id: r.id, number: r.number, propertyId: r.property_id, propertyName: r.property_name ?? null,
    reservationId: r.reservation_id, conversationId: r.conversation_id, guestContactId: r.guest_contact_id, guestName: r.guest_name ?? null,
    category: r.category, urgency: r.urgency, safetyFlags: r.safety_flags ?? [], title: r.title, description: r.description,
    appliance: r.appliance ?? null, photos: r.photos ?? [], status: r.status as TicketStatus,
    supplierId: r.supplier_id, supplierName: r.supplier_name ?? null, scheduledFor: r.scheduled_for, etaNote: r.eta_note,
    source: r.source, supplierRating: (r.supplier_rating ?? null) as number | null, supplierRatingNote: (r.supplier_rating_note ?? null) as string | null,
    files: (r.files ?? []) as Array<{ id: string; name: string; mime: string; size: number; uploadedAt: string; source: string; kind: string }>,
    fixCheckAt: (r.fix_check_at ?? null) as Date | null,
    resolvedAt: r.resolved_at, closedAt: r.closed_at, createdAt: r.created_at, updatedAt: r.updated_at,
  };
}
export type Ticket = ReturnType<typeof ticketRow>;

const SELECT = `SELECT t.*, p.name AS property_name, s.name AS supplier_name, r.guest_name
  FROM maintenance_tickets t JOIN properties p ON p.id = t.property_id
  LEFT JOIN suppliers s ON s.id = t.supplier_id LEFT JOIN reservations r ON r.id = t.reservation_id`;

export async function addEvent(userId: string, ticketId: string, type: string, message: string, data: Record<string, unknown> = {}, actor: Actor = { type: "system" }) {
  await utcQuery(pool,
    `INSERT INTO maintenance_ticket_events (ticket_id, user_id, type, message, data, actor_type, actor_id, actor_label) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [ticketId, userId, type, message.slice(0, 2000), JSON.stringify(data), actor.type, actor.id ?? null, await actorLabel(userId, actor)]);
}

export async function getTicket(userId: string, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new HolidayHomesError(404, "Ticket not found");
  const { rows } = await utcQuery(pool, `${SELECT} WHERE t.id = $1 AND t.user_id = $2`, [id, userId]);
  if (!rows[0]) throw new HolidayHomesError(404, "Ticket not found");
  return ticketRow(rows[0]);
}

export async function ticketTimeline(userId: string, id: string) {
  await getTicket(userId, id);
  const { rows } = await utcQuery(pool,
    `SELECT id, type, message, data, actor_type, actor_id, actor_label, created_at FROM maintenance_ticket_events WHERE ticket_id = $1 ORDER BY created_at, id`, [id]);
  return rows.map((e: any) => ({
    id: e.id as string, type: e.type as string, message: e.message as string, data: (e.data ?? {}) as Record<string, any>,
    actorType: e.actor_type as string, actorId: e.actor_id as string | null,
    actorLabel: (e.actor_label ?? ACTOR_FALLBACK[e.actor_type as Actor["type"]] ?? "Automatic") as string, createdAt: e.created_at as Date,
  }));
}

export async function listTickets(userId: string, f: { status?: string; propertyId?: string; urgency?: string; limit?: number } = {}) {
  const params: unknown[] = [userId];
  const where = ["t.user_id = $1"];
  if (f.status === "open") where.push(`t.status = ANY('{${OPEN_STATUSES.join(",")}}'::text[])`);
  else if (f.status && (TICKET_STATUSES as readonly string[]).includes(f.status)) { params.push(f.status); where.push(`t.status = $${params.length}`); }
  if (f.propertyId) { params.push(f.propertyId); where.push(`t.property_id = $${params.length}`); }
  if (f.urgency && (URGENCIES as readonly string[]).includes(f.urgency)) { params.push(f.urgency); where.push(`t.urgency = $${params.length}`); }
  const limit = Math.min(Math.max(f.limit ?? 200, 1), 500);
  const { rows } = await utcQuery(pool,
    `${SELECT} WHERE ${where.join(" AND ")}
     ORDER BY (t.status = ANY('{${OPEN_STATUSES.join(",")}}'::text[])) DESC, CASE t.urgency WHEN 'emergency' THEN 0 WHEN 'same_day' THEN 1 ELSE 2 END, t.created_at DESC
     LIMIT ${limit}`, params);
  return rows.map(ticketRow);
}

/** HHO-10: called after a ticket is opened (e.g. to ask suppliers for quotes); failures never undo the ticket. */
type CreatedListener = (userId: string, ticket: Ticket) => Promise<unknown>;
const createdListeners: CreatedListener[] = [];
export function onTicketCreated(fn: CreatedListener) {
  createdListeners.push(fn);
}

export type NewTicket = {
  propertyId: string; reservationId?: string | null; conversationId?: string | null; guestContactId?: string | null;
  category: IssueCategory; urgency: (typeof URGENCIES)[number]; safetyFlags?: string[]; title: string; description?: string | null;
  appliance?: Record<string, unknown> | null; photos?: Array<{ url: string; caption?: string | null }>; source: "ai" | "staff";
  status?: "reported" | "triaged";
};

/** Creates a ticket with the next number of the account (retries if two are created at once). */
export async function createTicket(userId: string, t: NewTicket, actor: Actor, eventData: Record<string, unknown> = {}) {
  const { rows: p } = await utcQuery(pool, `SELECT 1 FROM properties WHERE id = $1 AND user_id = $2`, [t.propertyId, userId]);
  if (!p[0]) throw new HolidayHomesError(400, "That property is not in this account");
  for (let attempt = 0; ; attempt++) {
    try {
      const { rows } = await utcQuery(pool,
        `INSERT INTO maintenance_tickets (user_id, number, property_id, reservation_id, conversation_id, guest_contact_id, category, urgency,
                                          safety_flags, title, description, appliance, photos, source, status)
         VALUES ($1::varchar, (SELECT coalesce(max(number), 0) + 1 FROM maintenance_tickets WHERE user_id = $1::varchar), $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
         RETURNING id, number`,
        [userId, t.propertyId, t.reservationId ?? null, t.conversationId ?? null, t.guestContactId ?? null, t.category, t.urgency,
         t.safetyFlags ?? [], t.title.slice(0, 200), t.description?.slice(0, 5000) ?? null, t.appliance ? JSON.stringify(t.appliance) : null,
         JSON.stringify(t.photos ?? []), t.source, t.status ?? "reported"]);
      await addEvent(userId, rows[0].id, "created", `Ticket #${rows[0].number} opened${t.source === "ai" ? " by the AI from the guest's message" : ""}`, eventData, actor);
      const ticket = await getTicket(userId, rows[0].id);
      for (const fn of createdListeners) {
        setImmediate(() => fn(userId, ticket).catch((e) => console.error("[Maintenance] after-create step failed:", e?.message ?? e)));
      }
      return ticket;
    } catch (e: any) {
      if (e?.code === "23505" && attempt < 4) continue; // another ticket took the number
      throw e;
    }
  }
}

export const staffTicketInput = z.object({
  propertyId: z.string().uuid(),
  reservationId: z.string().uuid().nullable().optional(),
  category: z.enum(ISSUE_CATEGORIES),
  urgency: z.enum(URGENCIES),
  title: z.string().trim().min(3).max(200),
  description: z.string().trim().max(5000).nullable().optional(),
});

export async function createStaffTicket(userId: string, raw: unknown, actor: Actor) {
  const t = staffTicketInput.parse(raw);
  if (t.reservationId) {
    const { rows } = await utcQuery(pool, `SELECT 1 FROM reservations WHERE id = $1 AND user_id = $2 AND property_id = $3`, [t.reservationId, userId, t.propertyId]);
    if (!rows[0]) throw new HolidayHomesError(400, "That reservation is not for this property");
  }
  return createTicket(userId, { ...t, source: "staff" }, actor);
}

const label = (t: Ticket) => (t.appliance && typeof (t.appliance as any).name === "string" ? (t.appliance as any).name : CATEGORY_LABEL[t.category as IssueCategory] ?? "issue");

/** What the guest is told at each step (null = nothing to say). */
export function guestUpdateText(t: Ticket, status: TicketStatus): string | null {
  const what = label(t);
  if (status === "scheduled") {
    return `Update on the ${what} problem: a technician is booked${t.etaNote ? ` — ${t.etaNote}` : ""}.${t.etaNote ? " If that time doesn't suit you, just reply here." : " We'll keep you posted."}`;
  }
  if (status === "in_progress") return `The technician is working on the ${what} now.`;
  if (status === "resolved") return `The ${what} problem should be fixed now. Please let us know if anything is still not right.`;
  if (status === "cancelled") return `We've closed the report about the ${what}. If it is still a problem, just reply here.`;
  return null;
}

/** Tells the guest (when the ticket came from a conversation); a failure is logged on the ticket, never thrown. */
export async function updateGuest(userId: string, t: Ticket, text: string, actor: Actor = { type: "system" }) {
  if (!t.conversationId) return false;
  try {
    await sendToGuest(userId, t.conversationId, text, { sender: "system", metadata: { ticketId: t.id } });
    await addEvent(userId, t.id, "guest_update", text, {}, actor);
    return true;
  } catch (e: any) {
    await addEvent(userId, t.id, "alert", `The guest could not be updated: ${e?.message ?? e}`, {}, actor);
    return false;
  }
}

export const statusInput = z.object({
  status: z.enum(TICKET_STATUSES),
  etaNote: z.string().trim().max(200).nullable().optional(),
  scheduledFor: z.string().datetime({ offset: true }).nullable().optional(),
  note: z.string().trim().max(2000).nullable().optional(),
  notifyGuest: z.boolean().default(true),
});

export const statusLabel = (status: string) => status.replace(/_/g, " ");

export type StatusChange = {
  note?: string | null; etaNote?: string | null; scheduledFor?: string | null; supplierId?: string | null;
  /** Only when the ticket is in one of these statuses (otherwise nothing changes: changed = false). */
  onlyFrom?: TicketStatus[];
  data?: Record<string, unknown>;
};

/**
 * HHO-08: the one way a ticket's status changes — from the app, a supplier booking, an approval or
 * its expiry. Each change is a "status" event with from / to and who or what made it.
 */
export async function changeStatus(userId: string, id: string, to: TicketStatus, actor: Actor, opts: StatusChange = {}) {
  const current = await getTicket(userId, id);
  if (opts.onlyFrom && !opts.onlyFrom.includes(current.status)) return { changed: false, from: current.status, ticket: current };
  if (FINAL.includes(current.status) && to !== current.status) throw new HolidayHomesError(409, `This ticket is ${current.status}`);
  const { rowCount } = await utcQuery(pool,
    `UPDATE maintenance_tickets SET status = $3, eta_note = coalesce($4, eta_note), scheduled_for = coalesce($5::timestamptz::timestamp, scheduled_for),
       supplier_id = coalesce($7, supplier_id),
       resolved_at = CASE WHEN $3 IN ('resolved', 'verified', 'closed') THEN coalesce(resolved_at, now())
                          WHEN $3 = 'cancelled' THEN resolved_at ELSE NULL END,
       closed_at = CASE WHEN $3 IN ('closed', 'cancelled') THEN coalesce(closed_at, now()) ELSE NULL END, updated_at = now()
     WHERE id = $1 AND user_id = $2 AND status = $6`,
    [id, userId, to, opts.etaNote ?? null, opts.scheduledFor ?? null, current.status, opts.supplierId ?? null]);
  if (!rowCount) throw new HolidayHomesError(409, "The ticket changed meanwhile. Reload and try again.");
  const ticket = await getTicket(userId, id);
  const changed = to !== current.status;
  if (changed) {
    await addEvent(userId, id, "status", `Status: ${statusLabel(current.status)} → ${statusLabel(to)}${opts.note ? ` — ${opts.note}` : ""}`,
      { ...opts.data, from: current.status, to, etaNote: ticket.etaNote, scheduledFor: ticket.scheduledFor }, actor);
  } else if (opts.note) {
    await addEvent(userId, id, "note", opts.note, {}, actor);
  }
  return { changed, from: current.status, ticket };
}

export async function setTicketStatus(userId: string, id: string, raw: unknown, actor: Actor) {
  const input = statusInput.parse(raw);
  const { changed, ticket } = await changeStatus(userId, id, input.status, actor, { note: input.note, etaNote: input.etaNote, scheduledFor: input.scheduledFor });
  const text = changed && input.notifyGuest ? guestUpdateText(ticket, input.status) : null;
  if (text) await updateGuest(userId, ticket, text, actor);
  return ticket;
}

const ratingInput = z.object({ rating: z.number().int().min(1).max(5), note: z.string().trim().max(500).nullable().optional() });

/** HHO-09: the host rates the supplier's work once the ticket is resolved (feeds the supplier's stats). */
export async function rateSupplier(userId: string, id: string, raw: unknown, actor: Actor) {
  const { rating, note } = ratingInput.parse(raw);
  const t = await getTicket(userId, id);
  if (!t.supplierId) throw new HolidayHomesError(409, "No supplier was booked on this ticket");
  if (!["resolved", "verified", "closed"].includes(t.status)) throw new HolidayHomesError(409, "Rate the supplier once the problem is resolved");
  await utcQuery(pool, `UPDATE maintenance_tickets SET supplier_rating = $3, supplier_rating_note = $4, updated_at = now() WHERE id = $1 AND user_id = $2`,
    [id, userId, rating, note ?? null]);
  await addEvent(userId, id, "rating", `Rated ${t.supplierName ?? "the supplier"} ${"★".repeat(rating)}${"☆".repeat(5 - rating)} (${rating}/5)${note ? ` — ${note}` : ""}`,
    { rating, supplierId: t.supplierId }, actor);
  return getTicket(userId, id);
}

export async function addNote(userId: string, id: string, note: unknown, actor: Actor) {
  const text = typeof note === "string" ? note.trim() : "";
  if (!text) throw new HolidayHomesError(400, "Write a note");
  await getTicket(userId, id);
  await addEvent(userId, id, "note", text.slice(0, 2000), {}, actor);
}

export async function messageGuest(userId: string, id: string, text: unknown, actor: Actor) {
  const body = typeof text === "string" ? text.trim() : "";
  if (!body) throw new HolidayHomesError(400, "Write a message");
  const t = await getTicket(userId, id);
  if (!t.conversationId) throw new HolidayHomesError(409, "This ticket has no guest conversation");
  if (!(await updateGuest(userId, t, body.slice(0, 2000), actor))) throw new HolidayHomesError(502, "The message could not be delivered; see the timeline");
}
