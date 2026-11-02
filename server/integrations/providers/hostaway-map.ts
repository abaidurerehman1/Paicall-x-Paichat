/**
 * HHO-03: Hostaway API objects → our properties / reservations / guest messages.
 *
 * Pure functions (unit-tested in server/tests/holiday-homes.test.ts). Field names follow the
 * Hostaway public API v1 (https://api.hostaway.com/documentation). They are kept in this one file
 * so a difference found against a live account is a one-line fix here.
 */
import { isValidTimeZone } from "@shared/phone-timezone";

const str = (v: unknown, max = 5000): string | null => {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s ? s.slice(0, max) : null;
};
const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const int = (v: unknown, min: number, max: number): number | null => {
  const n = num(v);
  return n === null ? null : Math.min(Math.max(Math.round(n), min), max);
};
const ymd = (v: unknown): string | null => {
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(v ?? ""));
  return m ? m[1] : null;
};
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Hostaway gives check-in / check-out as an hour of the day (e.g. 15). */
export function hourToTime(v: unknown): string | null {
  const n = num(v);
  if (n === null || n < 0 || n > 23) return null;
  return `${String(Math.floor(n)).padStart(2, "0")}:00`;
}

export type MappedListing = {
  externalId: string;
  fields: {
    name: string;
    addressLine: string | null; city: string | null; country: string | null; postalCode: string | null;
    latitude: number | null; longitude: number | null; timezone: string | null;
    bedrooms: number | null; bathrooms: number | null; maxGuests: number | null;
    checkInTime: string | null; checkOutTime: string | null;
    wifiName: string | null; wifiPassword: string | null; houseRules: string | null;
    accessDetails: string | null; checkInInstructions: string | null;
    photos: { url: string; caption: string | null }[];
  };
};

export function mapListing(l: any): MappedListing | null {
  if (!l || l.id === undefined || l.id === null) return null;
  const country = str(l.countryCode, 2)?.toUpperCase() ?? null;
  const lat = num(l.lat);
  const lng = num(l.lng);
  const zone = str(l.timeZoneName, 64);
  const access = [str(l.doorSecurityCode, 500) ? `Door code: ${str(l.doorSecurityCode, 500)}` : null, str(l.keyPickup, 1500)].filter(Boolean).join("\n");
  const photos = Array.isArray(l.listingImages)
    ? l.listingImages
        .filter((i: any) => typeof i?.url === "string" && /^https?:\/\//.test(i.url))
        .sort((a: any, b: any) => (num(a.sortOrder) ?? 0) - (num(b.sortOrder) ?? 0))
        .slice(0, 30)
        .map((i: any) => ({ url: String(i.url).slice(0, 2000), caption: str(i.caption ?? i.airbnbCaption, 200) }))
    : [];
  return {
    externalId: String(l.id),
    fields: {
      name: str(l.internalListingName, 200) ?? str(l.name, 200) ?? `Listing ${l.id}`,
      addressLine: str(l.street, 300) ?? str(l.address, 300),
      city: str(l.city, 120),
      country: country && /^[A-Z]{2}$/.test(country) ? country : null,
      postalCode: str(l.zipcode, 40),
      latitude: lat !== null && Math.abs(lat) <= 90 && lat !== 0 ? lat : null,
      longitude: lng !== null && Math.abs(lng) <= 180 && lng !== 0 ? lng : null,
      timezone: zone && isValidTimeZone(zone) ? zone : null,
      bedrooms: int(l.bedroomsNumber, 0, 100),
      bathrooms: num(l.bathroomsNumber) === null ? null : Math.min(Math.max(num(l.bathroomsNumber)!, 0), 100),
      maxGuests: int(l.personCapacity, 1, 500),
      checkInTime: hourToTime(l.checkInTimeStart),
      checkOutTime: hourToTime(l.checkOutTime),
      wifiName: str(l.wifiUsername, 120),
      wifiPassword: str(l.wifiPassword, 200),
      houseRules: str(l.houseRules),
      accessDetails: access || null,
      checkInInstructions: str(l.specialInstruction),
      photos,
    },
  };
}

/** Hostaway channelName → our channel. */
export function mapChannel(channelName: unknown): "airbnb" | "booking_com" | "vrbo" | "direct" | "other" {
  const c = String(channelName ?? "").toLowerCase();
  if (c.includes("airbnb")) return "airbnb";
  if (c.includes("booking")) return c.includes("engine") ? "direct" : "booking_com";
  if (c.includes("vrbo") || c.includes("homeaway") || c.includes("expedia")) return "vrbo";
  if (c === "direct" || c.includes("website") || c.includes("manual")) return "direct";
  return "other";
}

/** Hostaway reservation status → ours. Unknown statuses are treated as pending (visible, not lost). */
export function mapStatus(status: unknown): { status: "inquiry" | "pending" | "confirmed" | "cancelled"; kind: "booking" | "block" } {
  const s = String(status ?? "").trim();
  if (s === "ownerStay") return { status: "confirmed", kind: "block" };
  if (["new", "modified", "confirmed"].includes(s)) return { status: "confirmed", kind: "booking" };
  if (["cancelled", "declined", "expired", "inquiryDenied", "inquiryTimedout", "inquiryNotPossible"].includes(s)) return { status: "cancelled", kind: "booking" };
  if (s === "inquiry") return { status: "inquiry", kind: "booking" };
  return { status: "pending", kind: "booking" }; // pending, awaitingPayment, inquiryPreapproved, unknown
}

export type MappedReservation = {
  externalId: string;
  listingExternalId: string;
  input: {
    channel: ReturnType<typeof mapChannel>; kind: "booking" | "block"; status: ReturnType<typeof mapStatus>["status"];
    guestName: string | null; guestEmail: string | null; guestPhone: string | null; guestsCount: number | null;
    checkIn: string; checkOut: string; totalAmount: number | null; payoutAmount: number | null; currency: string | null; notes: string | null;
  };
};

export function mapReservation(r: any): MappedReservation | null {
  const checkIn = ymd(r?.arrivalDate);
  const checkOut = ymd(r?.departureDate);
  if (!r || r.id == null || r.listingMapId == null || !checkIn || !checkOut || checkOut <= checkIn) return null;
  const { status, kind } = mapStatus(r.status);
  const email = str(r.guestEmail, 200);
  const total = num(r.totalPrice);
  const payout = num(r.airbnbExpectedPayoutAmount) ?? num(r.hostPayout);
  const currency = str(r.currency, 3)?.toUpperCase() ?? null;
  const code = str(r.channelReservationId ?? r.reservationId, 100);
  return {
    externalId: String(r.id),
    listingExternalId: String(r.listingMapId),
    input: {
      channel: mapChannel(r.channelName), kind, status,
      guestName: str(r.guestName, 200) ?? ([str(r.guestFirstName, 100), str(r.guestLastName, 100)].filter(Boolean).join(" ") || null),
      guestEmail: email && EMAIL.test(email) ? email : null,
      guestPhone: str(r.phone, 40),
      guestsCount: int(r.numberOfGuests ?? r.adults, 0, 500),
      checkIn, checkOut,
      totalAmount: total !== null && total >= 0 ? total : null,
      payoutAmount: payout !== null && payout >= 0 ? payout : null,
      currency: currency && /^[A-Z]{3}$/.test(currency) ? currency : null,
      notes: code ? `${mapChannel(r.channelName) === "airbnb" ? "Airbnb" : "Channel"} code ${code}` : null,
    },
  };
}

/** Hostaway writes times as "YYYY-MM-DD HH:MM:SS" (UTC). */
export function parseHostawayTime(v: unknown): Date | null {
  const s = String(v ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(s)) return null;
  const d = new Date(`${s.replace(" ", "T")}${/[zZ]|[+-]\d{2}:?\d{2}$/.test(s) ? "" : "Z"}`);
  return Number.isNaN(d.getTime()) ? null : d;
}

export type MappedMessage = {
  externalId: string; conversationId: string; reservationExternalId: string | null;
  inbound: boolean; body: string; at: Date | null;
};

export function mapMessage(m: any): MappedMessage | null {
  if (!m || m.id == null || m.conversationId == null) return null;
  const body = str(m.body, 4000);
  if (!body) return null;
  return {
    externalId: String(m.id),
    conversationId: String(m.conversationId),
    reservationExternalId: m.reservationId != null ? String(m.reservationId) : null,
    inbound: m.isIncoming === 1 || m.isIncoming === true || m.isIncoming === "1",
    body,
    at: parseHostawayTime(m.date ?? m.insertedOn),
  };
}
