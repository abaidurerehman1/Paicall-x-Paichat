/**
 * HHO-03: what a PMS adapter (server/integrations/providers/hostaway.ts …) calls to bring its
 * listings and reservations in. Shared by every PMS so the rules are the same:
 *   - a listing is matched to a property through property_external_links; the first sync creates
 *     the property, later syncs update the fields the PMS has (empty PMS values never wipe what the
 *     host entered here);
 *   - reservations go through the common upsert (double-booking check, change events).
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { createProperty, updateProperty } from "./properties";
import { upsertExternalReservation, type ReservationInput } from "./reservations";

export type ListingImport = { externalId: string; fields: Record<string, unknown> & { name: string } };

/** externalId → propertyId for one source in this account. */
export async function linkedProperties(userId: string, source: string): Promise<Map<string, string>> {
  const { rows } = await utcQuery(pool, `SELECT external_id, property_id FROM property_external_links WHERE user_id = $1 AND source = $2`, [userId, source]);
  return new Map(rows.map((r: any) => [r.external_id, r.property_id]));
}

export async function importListing(userId: string, source: string, connectionId: string, listing: ListingImport): Promise<{ propertyId: string; created: boolean }> {
  const present = Object.fromEntries(Object.entries(listing.fields).filter(([, v]) => v !== null && v !== undefined && !(Array.isArray(v) && v.length === 0)));
  const { rows } = await utcQuery(pool,
    `SELECT l.property_id FROM property_external_links l JOIN properties p ON p.id = l.property_id
     WHERE l.user_id = $1 AND l.source = $2 AND l.external_id = $3`,
    [userId, source, listing.externalId]);
  if (rows[0]) {
    await updateProperty(userId, rows[0].property_id, present);
    await utcQuery(pool, `UPDATE property_external_links SET connection_id = $2, last_synced_at = now() WHERE property_id = $1 AND source = $3 AND external_id = $4`,
      [rows[0].property_id, connectionId, source, listing.externalId]);
    return { propertyId: rows[0].property_id, created: false };
  }
  const property = await createProperty(userId, present);
  await utcQuery(pool,
    `INSERT INTO property_external_links (property_id, user_id, source, connection_id, external_id, last_synced_at) VALUES ($1, $2, $3, $4, $5, now())
     ON CONFLICT (user_id, source, external_id) DO UPDATE SET property_id = EXCLUDED.property_id, connection_id = EXCLUDED.connection_id, last_synced_at = now()`,
    [property.id, userId, source, connectionId, listing.externalId]);
  return { propertyId: property.id, created: true };
}

export async function importReservation(userId: string, source: string, connectionId: string, propertyId: string, externalId: string, input: Omit<ReservationInput, "propertyId">) {
  return upsertExternalReservation(userId, { ...input, propertyId, source, sourceRef: connectionId, externalId } as any);
}

/** Our reservation id for a PMS reservation id (to tie a guest's conversation to the booking). */
export async function reservationIdFor(userId: string, source: string, externalId: string | null): Promise<string | null> {
  if (!externalId) return null;
  const { rows } = await utcQuery(pool, `SELECT id FROM reservations WHERE user_id = $1 AND source = $2 AND external_id = $3`, [userId, source, externalId]);
  return rows[0]?.id ?? null;
}
