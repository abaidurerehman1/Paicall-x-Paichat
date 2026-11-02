/**
 * HHO-09 core: the supplier directory (plumbers, AC technicians, locksmiths …). Suppliers are
 * also unified contacts (migration 0027). Performance stats, documents and CSV import come with HHO-09.
 */
import { z } from "zod";
import { pool } from "../../db";
import { utcQuery } from "../../utils/utc-query";
import { HolidayHomesError } from "../properties";
import { ISSUE_CATEGORIES } from "../issues/classify";

const phone = z.string().trim().max(40).regex(/^\+?[0-9 ()-]{7,}$/, "Use a phone number with country code, e.g. +971501234567");
export const supplierInput = z.object({
  name: z.string().trim().min(1).max(200),
  contactName: z.string().trim().max(200).nullable().optional(),
  phone: phone.nullable().optional().or(z.literal("").transform(() => null)),
  whatsapp: phone.nullable().optional().or(z.literal("").transform(() => null)),
  email: z.string().trim().email().max(200).nullable().optional().or(z.literal("").transform(() => null)),
  categories: z.array(z.enum(ISSUE_CATEGORIES)).max(ISSUE_CATEGORIES.length).default([]),
  serviceArea: z.string().trim().max(300).nullable().optional(),
  calloutFee: z.number().min(0).max(1e7).nullable().optional(),
  currency: z.string().trim().regex(/^[A-Za-z]{3}$/, "Currency is a 3-letter code").nullable().optional(),
  preferred: z.boolean().default(false),
  notes: z.string().trim().max(2000).nullable().optional(),
}).refine((s) => s.phone || s.whatsapp || s.email, { message: "Add a WhatsApp number, phone or email so jobs can be sent", path: ["whatsapp"] });

const e164 = (v: string | null | undefined) => (v ? `+${v.replace(/\D/g, "")}` : null);

export function supplierRow(r: any) {
  return {
    id: r.id, name: r.name, contactName: r.contact_name, phone: r.phone, whatsapp: r.whatsapp, email: r.email, categories: r.categories ?? [],
    serviceArea: r.service_area, calloutFee: r.callout_fee == null ? null : Number(r.callout_fee), currency: r.currency, preferred: r.preferred,
    notes: r.notes, globalContactId: r.global_contact_id, archivedAt: r.archived_at, openJobs: r.open_jobs ?? 0, createdAt: r.created_at,
  };
}
export type Supplier = ReturnType<typeof supplierRow>;

export async function listSuppliers(userId: string, f: { category?: string; includeArchived?: boolean } = {}) {
  const params: unknown[] = [userId];
  let where = "s.user_id = $1";
  if (!f.includeArchived) where += " AND s.archived_at IS NULL";
  if (f.category) { params.push(f.category); where += ` AND $${params.length} = ANY(s.categories)`; }
  const { rows } = await utcQuery(pool,
    `SELECT s.*, (SELECT count(*)::int FROM maintenance_tickets t WHERE t.supplier_id = s.id AND t.status IN ('scheduled', 'in_progress')) AS open_jobs
     FROM suppliers s WHERE ${where} ORDER BY s.preferred DESC, s.name`, params);
  return rows.map(supplierRow);
}

export async function getSupplier(userId: string, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new HolidayHomesError(404, "Supplier not found");
  const { rows } = await utcQuery(pool, `SELECT * FROM suppliers WHERE id = $1 AND user_id = $2`, [id, userId]);
  if (!rows[0]) throw new HolidayHomesError(404, "Supplier not found");
  return supplierRow(rows[0]);
}

export async function saveSupplier(userId: string, id: string | null, raw: unknown) {
  const s = supplierInput.parse(raw);
  const params = [s.name, s.contactName ?? null, e164(s.phone), e164(s.whatsapp), s.email?.toLowerCase() ?? null, s.categories, s.serviceArea ?? null,
    s.calloutFee ?? null, s.currency?.toUpperCase() ?? null, s.preferred, s.notes ?? null];
  const { rows } = id
    ? await utcQuery(pool,
        `UPDATE suppliers SET name = $3, contact_name = $4, phone = $5, whatsapp = $6, email = $7, categories = $8, service_area = $9,
           callout_fee = $10, currency = $11, preferred = $12, notes = $13, updated_at = now() WHERE id = $1 AND user_id = $2 RETURNING id`,
        [id, userId, ...params])
    : await utcQuery(pool,
        `INSERT INTO suppliers (user_id, name, contact_name, phone, whatsapp, email, categories, service_area, callout_fee, currency, preferred, notes)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`, [userId, ...params]);
  if (!rows[0]) throw new HolidayHomesError(404, "Supplier not found");
  return getSupplier(userId, rows[0].id);
}

export async function archiveSupplier(userId: string, id: string, archived: boolean) {
  const { rowCount } = await utcQuery(pool, `UPDATE suppliers SET archived_at = ${archived ? "now()" : "NULL"}, updated_at = now() WHERE id = $1 AND user_id = $2`, [id, userId]);
  if (!rowCount) throw new HolidayHomesError(404, "Supplier not found");
  return getSupplier(userId, id);
}
