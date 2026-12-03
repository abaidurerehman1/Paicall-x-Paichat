/**
 * HHO-02 / HHO-04: types and labels shared by the Properties and Reservations pages
 * (API: /api/holiday-homes, server/holiday-homes/routes.ts).
 */
export const HH = "/api/holiday-homes";

export type Appliance = { name: string; brand?: string | null; model?: string | null; serial?: string | null; warrantyUntil?: string | null; notes?: string | null };
export type Photo = { url: string; caption?: string | null };
export type EmergencyContact = { name: string; role?: string | null; phone?: string | null; email?: string | null };

export type Property = {
  id: string; name: string; ownerId: string | null; ownerName: string | null;
  addressLine: string | null; city: string | null; country: string | null; postalCode: string | null;
  latitude: number | null; longitude: number | null; timezone: string | null;
  bedrooms: number | null; bathrooms: number | null; maxGuests: number | null;
  accessMethod: string | null; accessDetails?: string | null; hasAccessDetails: boolean;
  wifiName: string | null; wifiPassword?: string | null;
  houseRules: string | null; checkInTime: string | null; checkOutTime: string | null;
  checkInInstructions: string | null; checkOutInstructions: string | null; parking: string | null;
  appliances: Appliance[]; photos: Photo[]; emergencyContacts: EmergencyContact[]; notes: string | null;
  status: string; statusChangedAt: string; archivedAt: string | null; sources: string[]; updatedAt: string;
};

export type Owner = {
  id: string; name: string; email: string | null; phone: string | null; feeType: string; feeValue: number; feeBasis: string;
  notes: string | null; propertyCount: number;
  /** HHO-17: monthly statement by email; when the portal link was made and last opened. */
  statementEmail: boolean; portalLinkCreatedAt: string | null; portalLastSeenAt: string | null;
};

export type Reservation = {
  id: string; propertyId: string; propertyName: string | null; source: string; channel: string; kind: "booking" | "block"; status: string;
  guestName: string | null; guestEmail: string | null; guestPhone: string | null; guestsCount: number | null;
  checkIn: string; checkOut: string; arrivalTime: string | null; departureTime: string | null; nights: number; totalAmount: number | null; payoutAmount: number | null; currency: string | null;
  notes: string | null; conflictWithId: string | null; cancelledAt: string | null;
};

export type IcalFeed = {
  id: string; channel: string; urlHint: string; lastPolledAt: string | null; lastStatus: string | null; lastError: string | null;
  eventCount: number; nextPollAt: string;
};

export const STATUS: Record<string, { label: string; tone: "default" | "secondary" | "destructive" | "outline" }> = {
  ready: { label: "Ready", tone: "default" },
  occupied: { label: "Occupied", tone: "secondary" },
  vacant_dirty: { label: "Needs cleaning", tone: "destructive" },
  cleaning: { label: "Cleaning", tone: "outline" },
  inspecting: { label: "Inspecting", tone: "outline" },
  blocked: { label: "Blocked", tone: "outline" },
  maintenance: { label: "Maintenance", tone: "destructive" },
};

export const ACCESS_METHOD: Record<string, string> = {
  lockbox: "Lockbox", smart_lock: "Smart lock", keypad: "Keypad", key_handover: "Key handover", concierge: "Concierge / reception", other: "Other",
};

export const CHANNEL: Record<string, string> = {
  airbnb: "Airbnb", booking_com: "Booking.com", vrbo: "Vrbo", direct: "Direct", other: "Other",
};

/**
 * The channels offered for new bookings: Airbnb and direct. Booking.com, Vrbo and Other are hidden from the pickers;
 * a booking that already has one (e.g. from the PMS) still shows and keeps it.
 */
export const SHOWN_CHANNELS = ["airbnb", "direct"] as const;
export const channelOptions = (current?: string) =>
  [...new Set([...SHOWN_CHANNELS, ...(current && CHANNEL[current] ? [current] : [])])].map((k) => [k, CHANNEL[k]] as const);

export const SOURCE: Record<string, string> = { manual: "Added here", hostaway: "Hostaway", ical: "iCal link" };

export const RES_STATUS: Record<string, string> = { inquiry: "Inquiry", pending: "Pending", confirmed: "Confirmed", cancelled: "Cancelled" };

/** "12 Mar" style, from a YYYY-MM-DD calendar date (no time-zone shift). */
export function day(d: string) {
  const [y, m, dd] = d.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, dd)).toLocaleDateString(undefined, { day: "numeric", month: "short", timeZone: "UTC" });
}

export function addDays(d: string, n: number) {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
}

export function todayLocal() {
  const n = new Date();
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, "0")}-${String(n.getDate()).padStart(2, "0")}`;
}

export function money(amount: number | null, currency: string | null) {
  if (amount === null) return null;
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency: currency || "USD", maximumFractionDigits: 0 }).format(amount);
  } catch {
    return `${amount} ${currency ?? ""}`.trim();
  }
}
