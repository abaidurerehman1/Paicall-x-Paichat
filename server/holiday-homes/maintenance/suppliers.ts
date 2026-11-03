/**
 * HHO-09: the supplier directory (plumbers, AC technicians, locksmiths …): company, contact,
 * WhatsApp / phone / email, categories, service areas, hours, call-out fee, typical rates, payment
 * terms, preferred flag, documents (supplier-documents.ts) and performance stats computed from
 * their jobs (supplier-stats.ts). Suppliers are also unified contacts (migration 0027).
 * CSV import: rows parsed by shared/suppliers.ts; an existing supplier (same name, WhatsApp, phone
 * or email) is updated instead of duplicated; blank cells keep what is saved.
 */
import { z } from "zod";
import { pool } from "../../db";
import { utcQuery } from "../../utils/utc-query";
import { HolidayHomesError } from "../properties";
import { SUPPLIER_CATEGORIES, EMPTY_STATS, documentState, parseSupplierRow, type SupplierStats } from "@shared/suppliers";
import { supplierStats } from "./supplier-stats";

const phone = z.string().trim().max(40).regex(/^\+?[0-9 ()-]{7,}$/, "Use a phone number with country code, e.g. +971501234567");
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM");
const blank = <T extends z.ZodTypeAny>(s: T) => s.nullable().optional().or(z.literal("").transform(() => null));

export const supplierInput = z.object({
  name: z.string().trim().min(1).max(200),
  contactName: z.string().trim().max(200).nullable().optional(),
  phone: blank(phone),
  whatsapp: blank(phone),
  email: blank(z.string().trim().email().max(200)),
  categories: z.array(z.enum(SUPPLIER_CATEGORIES)).max(SUPPLIER_CATEGORIES.length).default([]),
  serviceAreas: z.array(z.string().trim().min(1).max(100)).max(30).default([]),
  workingHours: z.object({ days: z.array(z.number().int().min(0).max(6)).min(1).max(7), start: hhmm, end: hhmm })
    .refine((h) => h.start < h.end, { message: "Hours must end after they start" }).nullable().optional(),
  calloutFee: z.number().min(0).max(1e7).nullable().optional(),
  typicalRates: z.string().trim().max(300).nullable().optional(),
  paymentTerms: z.string().trim().max(200).nullable().optional(),
  currency: blank(z.string().trim().regex(/^[A-Za-z]{3}$/, "Currency is a 3-letter code")),
  preferred: z.boolean().default(false),
  notes: z.string().trim().max(2000).nullable().optional(),
}).refine((s) => s.phone || s.whatsapp || s.email, { message: "Add a WhatsApp number, phone or email so jobs can be sent", path: ["whatsapp"] });
export type SupplierInput = z.infer<typeof supplierInput>;

const e164 = (v: string | null | undefined) => (v ? `+${v.replace(/\D/g, "")}` : null);
const uniqueAreas = (areas: string[]) => [...new Map(areas.map((a) => [a.trim().toLowerCase(), a.trim()])).values()].filter(Boolean);

export function supplierRow(r: any) {
  return {
    id: r.id as string, name: r.name as string, contactName: r.contact_name as string | null, phone: r.phone as string | null, whatsapp: r.whatsapp as string | null,
    email: r.email as string | null, categories: (r.categories ?? []) as string[], serviceAreas: (r.service_areas ?? []) as string[],
    workingHours: (r.working_hours ?? null) as { days: number[]; start: string; end: string } | null,
    calloutFee: r.callout_fee == null ? null : Number(r.callout_fee), typicalRates: r.typical_rates as string | null, paymentTerms: r.payment_terms as string | null,
    currency: r.currency as string | null, preferred: r.preferred as boolean, notes: r.notes as string | null, globalContactId: r.global_contact_id as string | null,
    archivedAt: r.archived_at as Date | null, openJobs: Number(r.open_jobs ?? 0), createdAt: r.created_at as Date,
  };
}
export type Supplier = ReturnType<typeof supplierRow>;

const todayIn = (zone: string) => new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(new Date());

/** Per supplier: documents that are expired / expiring within 30 days (for warnings). */
async function documentAlerts(userId: string) {
  const { rows } = await utcQuery(pool,
    `SELECT d.supplier_id, d.kind, d.expires_on::text AS expires_on, coalesce(u.timezone, 'UTC') AS zone
     FROM supplier_documents d JOIN users u ON u.id = d.user_id WHERE d.user_id = $1 AND d.expires_on IS NOT NULL`, [userId]);
  const out = new Map<string, Array<{ kind: string; expiresOn: string; state: "expired" | "expiring" }>>();
  for (const r of rows) {
    const state = documentState(r.expires_on, todayIn(r.zone));
    if (state !== "expired" && state !== "expiring") continue;
    out.set(r.supplier_id, [...(out.get(r.supplier_id) ?? []), { kind: r.kind, expiresOn: r.expires_on, state }]);
  }
  return out;
}

export type SupplierWithStats = Supplier & { stats: SupplierStats; documentAlerts: Array<{ kind: string; expiresOn: string; state: "expired" | "expiring" }> };

export async function listSuppliers(userId: string, f: { category?: string; includeArchived?: boolean } = {}): Promise<SupplierWithStats[]> {
  const params: unknown[] = [userId];
  let where = "s.user_id = $1";
  if (!f.includeArchived) where += " AND s.archived_at IS NULL";
  if (f.category) { params.push(f.category); where += ` AND $${params.length} = ANY(s.categories)`; }
  const [{ rows }, stats, alerts] = await Promise.all([
    utcQuery(pool,
      `SELECT s.*, (SELECT count(*)::int FROM maintenance_tickets t WHERE t.supplier_id = s.id AND t.status IN ('scheduled', 'in_progress')) AS open_jobs
       FROM suppliers s WHERE ${where} ORDER BY s.preferred DESC, s.name`, params),
    supplierStats(userId),
    documentAlerts(userId),
  ]);
  return rows.map((r) => ({ ...supplierRow(r), stats: stats.get(r.id) ?? EMPTY_STATS, documentAlerts: alerts.get(r.id) ?? [] }));
}

export async function getSupplier(userId: string, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new HolidayHomesError(404, "Supplier not found");
  const { rows } = await utcQuery(pool,
    `SELECT s.*, (SELECT count(*)::int FROM maintenance_tickets t WHERE t.supplier_id = s.id AND t.status IN ('scheduled', 'in_progress')) AS open_jobs
     FROM suppliers s WHERE s.id = $1 AND s.user_id = $2`, [id, userId]);
  if (!rows[0]) throw new HolidayHomesError(404, "Supplier not found");
  return supplierRow(rows[0]);
}

/** One supplier with stats, document warnings and their recent jobs (the supplier page). */
export async function supplierDetail(userId: string, id: string) {
  const s = await getSupplier(userId, id);
  const [stats, alerts, { rows: jobs }] = await Promise.all([
    supplierStats(userId, id),
    documentAlerts(userId),
    utcQuery(pool,
      `SELECT t.id, t.number, t.title, t.status, t.urgency, t.supplier_rating, t.created_at, t.resolved_at, p.name AS property_name
       FROM maintenance_tickets t JOIN properties p ON p.id = t.property_id WHERE t.user_id = $1 AND t.supplier_id = $2 ORDER BY t.created_at DESC LIMIT 50`, [userId, id]),
  ]);
  return {
    ...s, stats: stats.get(id) ?? EMPTY_STATS, documentAlerts: alerts.get(id) ?? [],
    jobs: jobs.map((j) => ({ id: j.id, number: j.number, title: j.title, status: j.status, urgency: j.urgency, rating: j.supplier_rating, propertyName: j.property_name, createdAt: j.created_at, resolvedAt: j.resolved_at })),
  };
}

function columns(s: SupplierInput) {
  return [s.name, s.contactName ?? null, e164(s.phone), e164(s.whatsapp), s.email?.toLowerCase() ?? null, s.categories, uniqueAreas(s.serviceAreas),
    s.workingHours ? JSON.stringify(s.workingHours) : null, s.calloutFee ?? null, s.typicalRates ?? null, s.paymentTerms ?? null,
    s.currency?.toUpperCase() ?? null, s.preferred, s.notes ?? null];
}

async function write(userId: string, id: string | null, s: SupplierInput) {
  const { rows } = id
    ? await utcQuery(pool,
        `UPDATE suppliers SET name = $3, contact_name = $4, phone = $5, whatsapp = $6, email = $7, categories = $8, service_areas = $9, working_hours = $10::jsonb,
           callout_fee = $11, typical_rates = $12, payment_terms = $13, currency = $14, preferred = $15, notes = $16, updated_at = now()
         WHERE id = $1 AND user_id = $2 RETURNING id`, [id, userId, ...columns(s)])
    : await utcQuery(pool,
        `INSERT INTO suppliers (user_id, name, contact_name, phone, whatsapp, email, categories, service_areas, working_hours, callout_fee, typical_rates,
                                payment_terms, currency, preferred, notes)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11, $12, $13, $14, $15) RETURNING id`, [userId, ...columns(s)]);
  if (!rows[0]) throw new HolidayHomesError(404, "Supplier not found");
  return rows[0].id as string;
}

export async function saveSupplier(userId: string, id: string | null, raw: unknown) {
  return getSupplier(userId, await write(userId, id, supplierInput.parse(raw)));
}

export async function archiveSupplier(userId: string, id: string, archived: boolean) {
  const { rowCount } = await utcQuery(pool, `UPDATE suppliers SET archived_at = ${archived ? "now()" : "NULL"}, updated_at = now() WHERE id = $1 AND user_id = $2`, [id, userId]);
  if (!rowCount) throw new HolidayHomesError(404, "Supplier not found");
  return getSupplier(userId, id);
}

// ── CSV import ───────────────────────────────────────────────────────────────────────

const importInput = z.object({ rows: z.array(z.record(z.string(), z.string())).min(1).max(1000), dryRun: z.boolean().default(false) });
const digits = (v: string | null | undefined) => (v ?? "").replace(/\D/g, "");

export type ImportResult = { row: number; name: string | null; action: "create" | "update" | "skip"; error?: string };

/** Imports CSV rows (already split into objects by the page). dryRun = check only. */
export async function importSuppliers(userId: string, raw: unknown) {
  const { rows, dryRun } = importInput.parse(raw);
  const existing = (await utcQuery(pool, `SELECT * FROM suppliers WHERE user_id = $1`, [userId])).rows.map(supplierRow);
  const results: ImportResult[] = [];
  const seen = new Set<string>();
  for (const [i, row] of rows.entries()) {
    const n = i + 2; // header is row 1
    const parsed = parseSupplierRow(row);
    if ("error" in parsed) { results.push({ row: n, name: row.name ?? row.Name ?? null, action: "skip", error: parsed.error }); continue; }
    const key = String(parsed.input.name).toLowerCase();
    if (seen.has(key)) { results.push({ row: n, name: String(parsed.input.name), action: "skip", error: "Same company twice in the file" }); continue; }
    seen.add(key);
    const match = existing.find((s) => s.name.toLowerCase() === key
      || [parsed.input.whatsapp, parsed.input.phone].some((p) => digits(p as string) && [s.whatsapp, s.phone].some((q) => digits(q) && digits(q).slice(-9) === digits(p as string).slice(-9)))
      || (parsed.input.email && s.email === String(parsed.input.email).toLowerCase()));
    // Blank cells keep what is saved; lists (categories, areas) are added to.
    const merged = match ? {
      ...match, ...Object.fromEntries(Object.entries(parsed.input).filter(([, v]) => v != null && !(Array.isArray(v) && !v.length))),
      categories: [...new Set([...match.categories, ...(parsed.input.categories as string[])])],
      serviceAreas: uniqueAreas([...match.serviceAreas, ...(parsed.input.serviceAreas as string[])]),
      preferred: match.preferred || Boolean(parsed.input.preferred),
    } : parsed.input;
    const checked = supplierInput.safeParse(merged);
    if (!checked.success) { results.push({ row: n, name: String(parsed.input.name), action: "skip", error: checked.error.errors.map((e) => e.message).join("; ") }); continue; }
    if (!dryRun) await write(userId, match?.id ?? null, checked.data);
    results.push({ row: n, name: checked.data.name, action: match ? "update" : "create" });
  }
  const count = (a: ImportResult["action"]) => results.filter((r) => r.action === a).length;
  return { dryRun, created: count("create"), updated: count("update"), skipped: count("skip"), results };
}
