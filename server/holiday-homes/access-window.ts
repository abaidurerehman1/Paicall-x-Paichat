/**
 * When a guest may be told a property's private details: street address, check-in instructions, Wi-Fi, emergency
 * contacts, door or lock codes. One rule for every place that answers guests (the AI, issue triage): a confirmed
 * booking, from shareAccessDays (Holiday homes settings) before check-in until check-out. An inquiry, a pending or
 * cancelled booking, or a stay further away gets the property's public details only.
 */

/** Dates are the property's local YYYY-MM-DD; check-out is the departure day. */
export function inAccessWindow(r: { status: string; check_in: string; check_out: string }, today: string, shareAccessDays: number): boolean {
  if (r.status !== "confirmed") return false;
  const daysToArrival = Math.round((Date.parse(r.check_in) - Date.parse(today)) / 86_400_000);
  return daysToArrival <= shareAccessDays && r.check_out >= today;
}

/** The property's local date today. */
export function localToday(zone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

/** inAccessWindow for a stored reservation (false when there is none). */
export async function accessWindowOpen(userId: string, reservationId: string | null | undefined, shareAccessDays: number): Promise<boolean> {
  if (!reservationId) return false;
  // Loaded here: the rule above is pure and is unit-tested without a database.
  const [{ pool }, { utcQuery }] = await Promise.all([import("../db"), import("../utils/utc-query")]);
  const { rows } = await utcQuery(pool,
    `SELECT r.status, to_char(r.check_in, 'YYYY-MM-DD') AS check_in, to_char(r.check_out, 'YYYY-MM-DD') AS check_out,
            coalesce(p.timezone, 'UTC') AS tz
     FROM reservations r JOIN properties p ON p.id = r.property_id WHERE r.id = $1 AND r.user_id = $2`,
    [reservationId, userId]);
  const r = rows[0];
  return !!r && inAccessWindow(r, localToday(r.tz), shareAccessDays);
}
