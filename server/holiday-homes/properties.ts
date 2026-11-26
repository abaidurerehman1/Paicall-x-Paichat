/**
 * HHO-02: properties and their owners.
 *
 * Door / lockbox codes and the Wi-Fi password are stored encrypted (integrations/crypto) and
 * only decrypted for the property page and the guest-messaging knowledge (HHO-05).
 */
import { z } from "zod";
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { decrypt, encrypt } from "../integrations/crypto";
import { isValidTimeZone } from "@shared/phone-timezone";

export class HolidayHomesError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export const PROPERTY_STATUSES = ["occupied", "vacant_dirty", "cleaning", "inspecting", "ready", "blocked", "maintenance"] as const;
export const ACCESS_METHODS = ["lockbox", "smart_lock", "keypad", "key_handover", "concierge", "other"] as const;

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM");
const text = (max: number) => z.string().trim().max(max).nullable().optional();
const appliance = z.object({
  name: z.string().trim().min(1).max(120), brand: text(120), model: text(120), serial: text(120),
  warrantyUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Warranty date is YYYY-MM-DD").nullable().optional(), notes: text(500),
});
const photo = z.object({ url: z.string().trim().url().max(2000), caption: text(200) });
const emergency = z.object({ name: z.string().trim().min(1).max(120), role: text(120), phone: text(40), email: text(200) });

export const propertyInput = z.object({
  name: z.string().trim().min(1).max(200),
  ownerId: z.string().uuid().nullable().optional(),
  addressLine: text(300), city: text(120), country: z.string().trim().regex(/^[A-Za-z]{2}$/, "Country is a 2-letter code").nullable().optional(),
  postalCode: text(40),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  timezone: z.string().trim().refine((v) => isValidTimeZone(v), "Use a time zone such as Asia/Dubai").nullable().optional(),
  bedrooms: z.number().int().min(0).max(100).nullable().optional(),
  bathrooms: z.number().min(0).max(100).nullable().optional(),
  maxGuests: z.number().int().min(1).max(500).nullable().optional(),
  accessMethod: z.enum(ACCESS_METHODS).nullable().optional(),
  accessDetails: text(2000),
  wifiName: text(120),
  wifiPassword: text(200),
  houseRules: text(5000),
  checkInTime: hhmm.nullable().optional(),
  checkOutTime: hhmm.nullable().optional(),
  checkInInstructions: text(5000),
  checkOutInstructions: text(5000),
  parking: text(2000),
  appliances: z.array(appliance).max(200).optional(),
  photos: z.array(photo).max(100).optional(),
  emergencyContacts: z.array(emergency).max(20).optional(),
  notes: text(5000),
});
export type PropertyInput = z.infer<typeof propertyInput>;

const COLUMNS: Record<string, string> = {
  name: "name", ownerId: "owner_id", addressLine: "address_line", city: "city", country: "country", postalCode: "postal_code",
  latitude: "latitude", longitude: "longitude", timezone: "timezone", bedrooms: "bedrooms", bathrooms: "bathrooms", maxGuests: "max_guests",
  accessMethod: "access_method", wifiName: "wifi_name", houseRules: "house_rules", checkInTime: "check_in_time", checkOutTime: "check_out_time",
  checkInInstructions: "check_in_instructions", checkOutInstructions: "check_out_instructions", parking: "parking", notes: "notes",
};
const JSON_COLUMNS: Record<string, string> = { appliances: "appliances", photos: "photos", emergencyContacts: "emergency_contacts" };
const SECRET_COLUMNS: Record<string, string> = { accessDetails: "access_details_enc", wifiPassword: "wifi_password_enc" };

export function propertyRow(r: any, opts: { secrets?: boolean } = {}) {
  return {
    id: r.id, name: r.name, ownerId: r.owner_id, ownerName: r.owner_name ?? null,
    addressLine: r.address_line, city: r.city, country: r.country, postalCode: r.postal_code,
    latitude: r.latitude, longitude: r.longitude, timezone: r.timezone,
    bedrooms: r.bedrooms, bathrooms: r.bathrooms == null ? null : Number(r.bathrooms), maxGuests: r.max_guests,
    accessMethod: r.access_method,
    accessDetails: opts.secrets ? decrypt(r.access_details_enc) : undefined,
    hasAccessDetails: Boolean(r.access_details_enc),
    wifiName: r.wifi_name,
    wifiPassword: opts.secrets ? decrypt(r.wifi_password_enc) : undefined,
    houseRules: r.house_rules, checkInTime: r.check_in_time, checkOutTime: r.check_out_time,
    checkInInstructions: r.check_in_instructions, checkOutInstructions: r.check_out_instructions, parking: r.parking,
    appliances: r.appliances ?? [], photos: r.photos ?? [], emergencyContacts: r.emergency_contacts ?? [], notes: r.notes,
    status: r.status, statusChangedAt: r.status_changed_at, archivedAt: r.archived_at,
    sources: r.sources ?? [], createdAt: r.created_at, updatedAt: r.updated_at,
  };
}

async function assertOwner(userId: string, ownerId: string | null | undefined) {
  if (!ownerId) return;
  const { rows } = await utcQuery(pool, `SELECT 1 FROM property_owners WHERE id = $1 AND user_id = $2`, [ownerId, userId]);
  if (!rows[0]) throw new HolidayHomesError(400, "That owner is not in this account");
}

function assignments(input: Partial<PropertyInput>) {
  const sets: [string, unknown][] = [];
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined) continue;
    if (COLUMNS[key]) sets.push([COLUMNS[key], key === "country" && typeof value === "string" ? value.toUpperCase() : value]);
    else if (JSON_COLUMNS[key]) sets.push([JSON_COLUMNS[key], JSON.stringify(value)]);
    else if (SECRET_COLUMNS[key]) sets.push([SECRET_COLUMNS[key], value ? encrypt(String(value)) : null]);
  }
  return sets;
}

const SELECT = `SELECT p.*, o.name AS owner_name,
  (SELECT coalesce(json_agg(DISTINCT l.source), '[]') FROM property_external_links l WHERE l.property_id = p.id) AS sources
  FROM properties p LEFT JOIN property_owners o ON o.id = p.owner_id`;

export async function listProperties(userId: string, opts: { includeArchived?: boolean } = {}) {
  const { rows } = await utcQuery(pool, `${SELECT} WHERE p.user_id = $1 ${opts.includeArchived ? "" : "AND p.archived_at IS NULL"} ORDER BY p.name`, [userId]);
  return rows.map((r) => propertyRow(r));
}

export async function getProperty(userId: string, id: string, opts: { secrets?: boolean } = {}) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new HolidayHomesError(404, "Property not found");
  const { rows } = await utcQuery(pool, `${SELECT} WHERE p.id = $1 AND p.user_id = $2`, [id, userId]);
  if (!rows[0]) throw new HolidayHomesError(404, "Property not found");
  return propertyRow(rows[0], opts);
}

export async function createProperty(userId: string, raw: unknown) {
  const input = propertyInput.parse(raw);
  await assertOwner(userId, input.ownerId);
  const sets = assignments(input);
  const cols = ["user_id", ...sets.map(([c]) => c)];
  const { rows } = await utcQuery(pool,
    `INSERT INTO properties (${cols.join(", ")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING id`,
    [userId, ...sets.map(([, v]) => v)]);
  return getProperty(userId, rows[0].id, { secrets: true });
}

export async function updateProperty(userId: string, id: string, raw: unknown) {
  await getProperty(userId, id);
  const input = propertyInput.partial().parse(raw);
  await assertOwner(userId, input.ownerId);
  const sets = assignments(input);
  if (sets.length) {
    await utcQuery(pool,
      `UPDATE properties SET ${sets.map(([c], i) => `${c} = $${i + 3}`).join(", ")}, updated_at = now() WHERE id = $1 AND user_id = $2`,
      [id, userId, ...sets.map(([, v]) => v)]);
  }
  return getProperty(userId, id, { secrets: true });
}

export async function setPropertyStatus(userId: string, id: string, status: string) {
  if (!(PROPERTY_STATUSES as readonly string[]).includes(status)) throw new HolidayHomesError(400, `Status must be one of: ${PROPERTY_STATUSES.join(", ")}`);
  if (status === "ready") {
    // HHO-06: ready only once the clean is completed and inspected — not while either is still open.
    const { rows } = await utcQuery(pool,
      `SELECT number, type FROM tasks WHERE user_id = $1 AND property_id = $2 AND status IN ('pending', 'accepted', 'in_progress', 'delayed', 'blocked')
         AND (type = 'inspection' AND reservation_id IS NOT NULL OR type = 'turnover' AND due_at <= (now() AT TIME ZONE 'UTC'))
       ORDER BY due_at LIMIT 1`, [userId, id]);
    if (rows[0]) throw new HolidayHomesError(409, `Not ready yet: ${rows[0].type === "inspection" ? "inspection" : "turnover clean"} task #${rows[0].number} is still open. Complete it (or cancel it) first.`);
  }
  const { rowCount } = await utcQuery(pool,
    `UPDATE properties SET status = $3, status_changed_at = now(), updated_at = now() WHERE id = $1 AND user_id = $2 AND status <> $3`,
    [id, userId, status]);
  if (!rowCount) await getProperty(userId, id); // 404 when it isn't theirs
  return getProperty(userId, id);
}

/** Archived properties keep their history but leave lists, pickers and syncs. */
export async function archiveProperty(userId: string, id: string, archived: boolean) {
  await getProperty(userId, id);
  await utcQuery(pool, `UPDATE properties SET archived_at = ${archived ? "now()" : "NULL"}, updated_at = now() WHERE id = $1`, [id]);
  return getProperty(userId, id);
}

/**
 * Properties as linkable entities for other modules (tasks, tickets, expenses: OPS-01, HHO-08,
 * FIN-01): id, label and status, for pickers and for resolving a stored link.
 */
export async function propertyOptions(userId: string, ids?: string[]) {
  const { rows } = await utcQuery(pool,
    `SELECT id, name, city, status FROM properties WHERE user_id = $1 AND (archived_at IS NULL OR id = ANY($2::varchar[]))
       AND ($3::boolean = false OR id = ANY($2::varchar[])) ORDER BY name`,
    [userId, ids ?? [], Boolean(ids)]);
  return rows.map((r: any) => ({ type: "property" as const, id: r.id, label: r.city ? `${r.name} (${r.city})` : r.name, status: r.status }));
}

/**
 * How much of a property the guest-messaging AI may know (HHO-05):
 *   public  what a listing shows anyone: name, city, rooms, guests, check-in/out times, parking, house rules,
 *           appliances. For an inquiry, a booking that hasn't started its check-in window, or anyone else.
 *   stay    also the private details: street address, check-in/out instructions, Wi-Fi, emergency contacts and
 *           access details. Only for a confirmed guest close to check-in (and the owner's own preview).
 */
export type KnowledgeLevel = "public" | "stay";

/** Said in place of the private details at the public level, so the AI can answer "when do I get them?". */
const PRIVATE_LATER = "The street address, check-in instructions, Wi-Fi and access details are sent to confirmed guests close to check-in.";

export async function propertyKnowledge(userId: string, propertyId: string, level: KnowledgeLevel): Promise<string> {
  const p = await getProperty(userId, propertyId, { secrets: true });
  const line = (label: string, value: unknown) => (value === null || value === undefined || value === "" ? null : `${label}: ${value}`);
  const appliances = p.appliances.length
    ? `Appliances:\n${p.appliances.map((a: any) => `- ${a.name}${a.brand ? ` (${[a.brand, a.model].filter(Boolean).join(" ")})` : ""}${a.notes ? `: ${a.notes}` : ""}`).join("\n")}`
    : null;
  const publicFacts = [
    `Property: ${p.name}`,
    line("Location", [p.city, p.country].filter(Boolean).join(", ")),
    line("Bedrooms", p.bedrooms), line("Bathrooms", p.bathrooms), line("Maximum guests", p.maxGuests),
    line("Check-in time", p.checkInTime), line("Check-out time", p.checkOutTime),
    line("Parking", p.parking), line("House rules", p.houseRules),
    appliances,
  ];
  if (level === "public") return [...publicFacts, PRIVATE_LATER].filter(Boolean).join("\n");
  const stayFacts = [
    line("Address", [p.addressLine, p.city, p.postalCode, p.country].filter(Boolean).join(", ")),
    line("Check-in instructions", p.checkInInstructions), line("Check-out instructions", p.checkOutInstructions),
    line("Wi-Fi network", p.wifiName), line("Wi-Fi password", p.wifiPassword),
    p.emergencyContacts.length ? `Emergency contacts:\n${p.emergencyContacts.map((c: any) => `- ${c.name}${c.role ? ` (${c.role})` : ""}${c.phone ? `: ${c.phone}` : ""}`).join("\n")}` : null,
    line(`Access (${p.accessMethod ?? "details"})`, p.accessDetails),
  ];
  return [...publicFacts, ...stayFacts].filter(Boolean).join("\n");
}

// ── Owners ───────────────────────────────────────────────────────────────────────────

export const ownerInput = z.object({
  name: z.string().trim().min(1).max(200),
  email: z.string().trim().email().max(200).nullable().optional(),
  phone: z.string().trim().max(40).nullable().optional(),
  feeType: z.enum(["percentage", "fixed_per_booking", "fixed_monthly"]).default("percentage"),
  feeValue: z.number().min(0).max(1_000_000).default(0),
  feeBasis: z.enum(["gross", "net"]).default("net"),
  notes: text(2000),
  /** HHO-17: email the monthly statement (PDF) to the owner on the 1st. */
  statementEmail: z.boolean().optional(), // left out: kept as it is
}).refine((o) => o.feeType !== "percentage" || o.feeValue <= 100, { message: "A percentage fee is at most 100", path: ["feeValue"] });

function ownerRow(r: any) {
  return {
    id: r.id, name: r.name, email: r.email, phone: r.phone, globalContactId: r.global_contact_id,
    feeType: r.fee_type, feeValue: Number(r.fee_value), feeBasis: r.fee_basis, notes: r.notes,
    statementEmail: Boolean(r.statement_email), portalLinkCreatedAt: r.portal_token_hash ? r.portal_link_created_at : null, portalLastSeenAt: r.portal_last_seen_at ?? null,
    propertyCount: r.property_count ?? 0, createdAt: r.created_at,
  };
}

export async function listOwners(userId: string) {
  const { rows } = await utcQuery(pool,
    `SELECT o.*, (SELECT count(*)::int FROM properties p WHERE p.owner_id = o.id AND p.archived_at IS NULL) AS property_count
     FROM property_owners o WHERE o.user_id = $1 ORDER BY o.name`, [userId]);
  return rows.map(ownerRow);
}

export async function saveOwner(userId: string, id: string | null, raw: unknown) {
  const o = ownerInput.parse(raw);
  const params = [o.name, o.email ?? null, o.phone ?? null, o.feeType, o.feeValue, o.feeBasis, o.notes ?? null, o.statementEmail ?? null];
  const { rows } = id
    ? await utcQuery(pool,
        `UPDATE property_owners SET name = $3, email = $4, phone = $5, fee_type = $6, fee_value = $7, fee_basis = $8, notes = $9, statement_email = coalesce($10, statement_email), updated_at = now()
         WHERE id = $1 AND user_id = $2 RETURNING *`, [id, userId, ...params])
    : await utcQuery(pool,
        `INSERT INTO property_owners (user_id, name, email, phone, fee_type, fee_value, fee_basis, notes, statement_email) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, coalesce($9, false)) RETURNING *`,
        [userId, ...params]);
  if (!rows[0]) throw new HolidayHomesError(404, "Owner not found");
  return ownerRow(rows[0]);
}

export async function deleteOwner(userId: string, id: string) {
  const { rowCount } = await utcQuery(pool, `DELETE FROM property_owners WHERE id = $1 AND user_id = $2`, [id, userId]);
  if (!rowCount) throw new HolidayHomesError(404, "Owner not found");
}
