/**
 * HHO-09: which suppliers may be sent a job — only those that do the ticket's category and serve
 * the property's area (shared/suppliers.ts supplierFits) — best first: no expired documents,
 * preferred, rating, completion, quicker arrival. Each comes with its reasons and warnings
 * (expired / expiring documents, closed now, phone only); the rest come with why they don't fit.
 * Used by the booking dialog, overdue escalations, and the AI (MCP suggest_suppliers, HHO-10).
 */
import { pool } from "../../db";
import { utcQuery } from "../../utils/utc-query";
import { getWorkspaceSettings } from "../../services/workspace";
import { HolidayHomesError } from "../properties";
import { DOCUMENT_KIND_LABEL, SUPPLIER_CATEGORIES, compareSuppliers, openNow, statsReasons, supplierFits, type DocumentKind } from "@shared/suppliers";
import { listSuppliers, type SupplierWithStats } from "./suppliers";

function localNow(zone: string) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", weekday: "short", hour: "2-digit", minute: "2-digit" })
    .formatToParts(new Date()).map((x) => [x.type, x.value]));
  const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday);
  return { date: `${p.year}-${p.month}-${p.day}`, day, time: `${p.hour}:${p.minute}` };
}

export type SupplierMatch = {
  supplier: Pick<SupplierWithStats, "id" | "name" | "contactName" | "whatsapp" | "phone" | "email" | "preferred" | "calloutFee" | "currency" | "typicalRates" | "serviceAreas" | "stats">;
  reasons: string[]; warnings: string[]; openNow: boolean;
};

export async function matchSuppliers(userId: string, q: { category: string; propertyId: string }) {
  if (!(SUPPLIER_CATEGORIES as readonly string[]).includes(q.category)) throw new HolidayHomesError(400, `Unknown category "${q.category}"`);
  const { rows } = await utcQuery(pool, `SELECT id, name, city, address_line, timezone FROM properties WHERE id = $1 AND user_id = $2`, [q.propertyId, userId]);
  if (!rows[0]) throw new HolidayHomesError(404, "Property not found");
  const p = rows[0];
  const zone = p.timezone || (await getWorkspaceSettings(userId)).timezone || "UTC";
  const now = localNow(zone);
  const place = { city: p.city, address: [p.address_line, p.city].filter(Boolean).join(", ") };

  const matches: Array<SupplierMatch & { expired: boolean; _s: SupplierWithStats }> = [];
  const others: Array<{ supplier: { id: string; name: string }; why: string }> = [];
  for (const s of await listSuppliers(userId)) {
    const fit = supplierFits(s, q.category, place);
    if (!fit.fits) { others.push({ supplier: { id: s.id, name: s.name }, why: fit.why }); continue; }
    const open = openNow(s.workingHours, now);
    const warnings = [
      ...s.documentAlerts.map((d) => `${DOCUMENT_KIND_LABEL[d.kind as DocumentKind] ?? d.kind} ${d.state === "expired" ? "expired" : "expires"} ${d.expiresOn}`),
      ...(open.open ? [] : [`Closed now (${open.why})`]),
      ...(!s.whatsapp && !s.email ? ["Phone only: call them to book"] : []),
    ];
    matches.push({
      supplier: {
        id: s.id, name: s.name, contactName: s.contactName, whatsapp: s.whatsapp, phone: s.phone, email: s.email, preferred: s.preferred,
        calloutFee: s.calloutFee, currency: s.currency, typicalRates: s.typicalRates, serviceAreas: s.serviceAreas, stats: s.stats,
      },
      reasons: [...fit.reasons, ...(s.preferred ? ["Preferred"] : []), ...statsReasons(s.stats)],
      warnings, openNow: open.open, expired: s.documentAlerts.some((d) => d.state === "expired"), _s: s,
    });
  }
  matches.sort((a, b) => Number(a.expired) - Number(b.expired) || compareSuppliers(a._s, b._s));
  return {
    category: q.category, property: { id: p.id as string, name: p.name as string, city: p.city as string | null },
    matches: matches.map(({ expired: _e, _s, ...m }) => m), others,
  };
}

/** The best supplier for a ticket's category at its property, or null. */
export async function bestSupplier(userId: string, category: string, propertyId: string) {
  const { matches } = await matchSuppliers(userId, { category, propertyId }).catch(() => ({ matches: [] as SupplierMatch[] }));
  return matches[0] ?? null;
}
