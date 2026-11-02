/**
 * HHO-02/03/04: pure parts — the iCal reader, Hostaway field mapping, settings defaults.
 * (Database behaviour — double bookings, cancellations, sync — is covered by the e2e run in
 * docs/HHO-02-04_PROPERTIES_AND_BOOKINGS.md.)
 */
import { describe, expect, it, vi } from "vitest";

// settings.ts imports the database pool; these tests only use its pure parts.
vi.mock("../db", () => ({ pool: { query: vi.fn() }, db: {} }));

import { eventKind, eventNote, parseIcal } from "../holiday-homes/ical";
import { hourToTime, mapChannel, mapListing, mapMessage, mapReservation, mapStatus, parseHostawayTime } from "../integrations/providers/hostaway-map";
import { DEFAULT_HOLIDAY_HOMES_SETTINGS, resolveHolidayHomesSettings } from "../holiday-homes/settings";

const AIRBNB = [
  "BEGIN:VCALENDAR",
  "PRODID;X-RICAL-TZSOURCE=TZINFO:-//Airbnb Inc//Hosting Calendar 1.0//EN",
  "VERSION:2.0",
  "BEGIN:VEVENT",
  "DTEND;VALUE=DATE:20261110",
  "DTSTART;VALUE=DATE:20261105",
  "UID:1418fb94e984-abc@airbnb.com",
  "DESCRIPTION:Reservation URL: https://www.airbnb.com/hosting/reservations/details/HMABCD1234\\nPhone Num",
  " ber (Last 4 Digits): 4321",
  "SUMMARY:Reserved",
  "END:VEVENT",
  "BEGIN:VEVENT",
  "DTEND;VALUE=DATE:20261203",
  "DTSTART;VALUE=DATE:20261201",
  "UID:7f3a-blocked@airbnb.com",
  "SUMMARY:Airbnb (Not available)",
  "END:VEVENT",
  "END:VCALENDAR",
].join("\r\n");

describe("iCal reader", () => {
  it("reads Airbnb bookings and blocks, unfolding long lines", () => {
    const events = parseIcal(AIRBNB);
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({ uid: "1418fb94e984-abc@airbnb.com", start: "2026-11-05", end: "2026-11-10", summary: "Reserved", cancelled: false });
    expect(eventKind(events[0])).toBe("booking");
    expect(eventNote(events[0])).toBe("Reservation HMABCD1234, guest phone ends 4321");
    expect(eventKind(events[1])).toBe("block");
    expect(eventNote(events[1])).toBeNull();
  });

  it("handles date-times, a missing end, LF line endings and cancelled events", () => {
    const body = [
      "BEGIN:VCALENDAR", "BEGIN:VEVENT", "UID:a", "DTSTART:20261105T140000Z", "DTEND:20261107T100000Z", "SUMMARY:CLOSED - Not available", "END:VEVENT",
      "BEGIN:VEVENT", "UID:b", "DTSTART;VALUE=DATE:20261201", "END:VEVENT",
      "BEGIN:VEVENT", "UID:c", "DTSTART;VALUE=DATE:20261210", "DTEND;VALUE=DATE:20261212", "STATUS:CANCELLED", "END:VEVENT",
      "BEGIN:VEVENT", "DTSTART;VALUE=DATE:20261210", "END:VEVENT", // no UID: skipped
      "END:VCALENDAR",
    ].join("\n");
    const events = parseIcal(body);
    expect(events.map((e) => e.uid)).toEqual(["a", "b", "c"]);
    expect(events[0]).toMatchObject({ start: "2026-11-05", end: "2026-11-07" });
    expect(eventKind(events[0])).toBe("block");
    expect(events[1]).toMatchObject({ start: "2026-12-01", end: "2026-12-02" }); // one night when DTEND is missing
    expect(events[2].cancelled).toBe(true);
  });

  it("returns nothing for a page that is not a calendar", () => {
    expect(parseIcal("<html>Not found</html>")).toEqual([]);
  });
});

describe("Hostaway mapping", () => {
  it("maps a listing, ignoring empty or invalid values", () => {
    const l = mapListing({
      id: 1234, name: "Marina View 2BR", internalListingName: "", street: "12 Marina Walk", city: "Dubai", countryCode: "ae", zipcode: "",
      lat: 25.08, lng: 0, timeZoneName: "Asia/Dubai", bedroomsNumber: 2, bathroomsNumber: 2.5, personCapacity: 4,
      checkInTimeStart: 15, checkOutTime: 11, wifiUsername: "MarinaGuest", wifiPassword: "sea-breeze", doorSecurityCode: "4590",
      keyPickup: "Lockbox left of the door", houseRules: "No parties", listingImages: [{ url: "https://img/2.jpg", sortOrder: 2 }, { url: "https://img/1.jpg", sortOrder: 1, caption: "Living room" }, { url: "ftp://x" }],
    });
    expect(l?.externalId).toBe("1234");
    expect(l?.fields).toMatchObject({
      name: "Marina View 2BR", addressLine: "12 Marina Walk", city: "Dubai", country: "AE", postalCode: null, latitude: 25.08, longitude: null,
      timezone: "Asia/Dubai", bedrooms: 2, bathrooms: 2.5, maxGuests: 4, checkInTime: "15:00", checkOutTime: "11:00",
      wifiName: "MarinaGuest", wifiPassword: "sea-breeze", houseRules: "No parties", accessDetails: "Door code: 4590\nLockbox left of the door",
    });
    expect(l?.fields.photos).toEqual([{ url: "https://img/1.jpg", caption: "Living room" }, { url: "https://img/2.jpg", caption: null }]);
    expect(mapListing({ name: "no id" })).toBeNull();
    expect(mapListing({ id: 1, timeZoneName: "Mars/Base" })?.fields.timezone).toBeNull();
  });

  it("maps reservation statuses and channels", () => {
    expect(mapStatus("new")).toEqual({ status: "confirmed", kind: "booking" });
    expect(mapStatus("modified")).toEqual({ status: "confirmed", kind: "booking" });
    expect(mapStatus("cancelled").status).toBe("cancelled");
    expect(mapStatus("inquiryTimedout").status).toBe("cancelled");
    expect(mapStatus("inquiry").status).toBe("inquiry");
    expect(mapStatus("awaitingPayment").status).toBe("pending");
    expect(mapStatus("somethingNew").status).toBe("pending");
    expect(mapStatus("ownerStay")).toEqual({ status: "confirmed", kind: "block" });
    expect(mapChannel("airbnbOfficial")).toBe("airbnb");
    expect(mapChannel("bookingcom")).toBe("booking_com");
    expect(mapChannel("bookingengine")).toBe("direct");
    expect(mapChannel("homeaway")).toBe("vrbo");
    expect(mapChannel("direct")).toBe("direct");
    expect(mapChannel("expedia")).toBe("vrbo");
    expect(mapChannel("google")).toBe("other");
  });

  it("maps a reservation and rejects unusable ones", () => {
    const r = mapReservation({
      id: 99, listingMapId: 1234, channelName: "airbnbOfficial", status: "new", guestName: "Sara Khan", guestEmail: "not-an-email",
      phone: "+971501234567", numberOfGuests: 3, arrivalDate: "2026-11-05", departureDate: "2026-11-09", totalPrice: 2400.5, currency: "aed",
      airbnbExpectedPayoutAmount: 2100, channelReservationId: "HMXYZ",
    });
    expect(r).toMatchObject({ externalId: "99", listingExternalId: "1234" });
    expect(r?.input).toMatchObject({
      channel: "airbnb", kind: "booking", status: "confirmed", guestName: "Sara Khan", guestEmail: null, guestPhone: "+971501234567",
      guestsCount: 3, checkIn: "2026-11-05", checkOut: "2026-11-09", totalAmount: 2400.5, payoutAmount: 2100, currency: "AED", notes: "Airbnb code HMXYZ",
    });
    expect(mapReservation({ id: 1, listingMapId: 2, arrivalDate: "2026-11-05", departureDate: "2026-11-05" })).toBeNull();
    expect(mapReservation({ id: 1, arrivalDate: "2026-11-05", departureDate: "2026-11-06" })).toBeNull();
    expect(mapReservation({ id: 1, listingMapId: 2, guestFirstName: "Ali", guestLastName: "Raza", arrivalDate: "2026-11-05", departureDate: "2026-11-06" })?.input.guestName).toBe("Ali Raza");
  });

  it("maps messages and Hostaway times (UTC)", () => {
    expect(hourToTime(9)).toBe("09:00");
    expect(hourToTime(24)).toBeNull();
    expect(parseHostawayTime("2026-11-02 08:30:00")?.toISOString()).toBe("2026-11-02T08:30:00.000Z");
    expect(parseHostawayTime("yesterday")).toBeNull();
    expect(mapMessage({ id: 5, conversationId: 7, reservationId: 99, body: " What is the Wi-Fi? ", isIncoming: 1, date: "2026-11-02 08:30:00" })).toMatchObject({
      externalId: "5", conversationId: "7", reservationExternalId: "99", inbound: true, body: "What is the Wi-Fi?",
    });
    expect(mapMessage({ id: 6, conversationId: 7, body: "Hi", isIncoming: 0 })?.inbound).toBe(false);
    expect(mapMessage({ id: 6, conversationId: 7, body: "   " })).toBeNull();
  });
});

describe("holiday-home settings", () => {
  it("falls back to defaults for missing or invalid values", () => {
    expect(resolveHolidayHomesSettings(null)).toEqual(DEFAULT_HOLIDAY_HOMES_SETTINGS);
    expect(resolveHolidayHomesSettings({ aiGuestReplies: { enabled: true } })).toEqual({ aiGuestReplies: { enabled: true, chatbotId: null }, shareAccessDays: 1, issueTriage: { enabled: true, replyToGuest: true } });
    expect(resolveHolidayHomesSettings({ shareAccessDays: 99 })).toEqual(DEFAULT_HOLIDAY_HOMES_SETTINGS);
  });
});
