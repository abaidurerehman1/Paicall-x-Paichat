import { describe, expect, it } from "vitest";
import fs from "fs";
import path from "path";
import { airbnbStatus, counterpartName, countryCode, decodeGlobalId, parseAirbnbData, toPropertyFields, toReservationImport } from "../integrations/providers/airbnb-data";

/** Airbnb's real Listings page response (UnifiedListOfListingsQuery, 26 Nov 2026), with ids, name and photos anonymised. */
const realListingsPage = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "airbnb-listings-page.json"), "utf8"));
// A real host thread (an inquiry, 26 Nov 2026), anonymised: its thread query and the reservation panel's header.
const realInquiry = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "airbnb-thread-inquiry.json"), "utf8"));

const gid = (s: string) => Buffer.from(s).toString("base64");
const msg = (id: string, sender: string, body: string, ms: number, extra: Record<string, unknown> = {}) => ({
  __typename: "Message", id: gid(`Message:${id}`), uuid: id, createdAtMs: String(ms),
  account: { __typename: "MessageThreadParticipant", accountId: sender, accountType: "user" },
  hydratedContent: { content: { body } }, ...extra,
});

describe("Airbnb inbox data", () => {
  it("decodes Airbnb's global ids", () => {
    expect(decodeGlobalId(gid("Viewer:1825294460837293374"))).toEqual({ type: "Viewer", raw: "1825294460837293374" });
    expect(decodeGlobalId("not-an-id")).toBeNull();
    expect(decodeGlobalId(42)).toBeNull();
  });

  it("reads the signed-in account, threads, participants and last messages from the inbox list", () => {
    const inbox = {
      data: { node: { __typename: "Viewer", id: gid("Viewer:9001"), messagingInbox: { inboxItems: { edges: [
        { node: { __typename: "MessageThread", id: gid("MessageThread:555"),
          participants: { edges: [
            { node: { __typename: "MessageThreadParticipant", accountId: "9001", displayName: "Host Hana" } },
            { node: { __typename: "MessageThreadParticipant", accountId: "777", displayName: "Guest Gabe" } }] },
          messages: { edges: [{ node: msg("m2", "777", "Is there parking?", 1_700_000_100_000) }] } } },
      ] } } } },
    };
    const d = parseAirbnbData([inbox]);
    expect(d.me).toBe("9001");
    expect(d.threads).toHaveLength(1);
    expect(d.threads[0].id).toBe("555");
    expect(d.threads[0].lastMessageAt?.getTime()).toBe(1_700_000_100_000);
    expect(counterpartName(d.threads[0], d.me)).toBe("Guest Gabe");
    expect(d.messages).toEqual([{ id: "m2", threadId: "555", body: "Is there parking?", senderId: "777", at: new Date(1_700_000_100_000) }]);
  });

  it("collects every message of a thread across several responses, without duplicates", () => {
    const page1 = { data: { threadData: { __typename: "MessageThread", id: gid("MessageThread:555"), messageData: { messages: [
      msg("m1", "9001", "Welcome!", 1_700_000_000_000), msg("m2", "777", "Is there parking?", 1_700_000_100_000)] } } } };
    const page2 = { data: { threadData: { __typename: "MessageThread", id: gid("MessageThread:555"), messageData: { messages: [
      msg("m2", "777", "Is there parking?", 1_700_000_100_000), msg("m3", "777", "  And Wi-Fi?  ", 1_700_000_200)] } } } };
    const d = parseAirbnbData([page1, page2]);
    expect(d.messages.map((m) => m.id)).toEqual(["m1", "m2", "m3"]);
    expect(d.messages[2].body).toBe("And Wi-Fi?");
    expect(d.messages[2].at?.getTime()).toBe(1_700_000_200_000); // seconds are read as seconds
  });

  it("reads other field names Airbnb has used, and skips messages without text", () => {
    const d = parseAirbnbData([{ thread: { __typename: "MessageThread", threadId: "88", messages: [
      { __typename: "Message", messageId: "a", senderId: 5, text: "Hello", createdAt: "2026-11-20T10:00:00Z" },
      { __typename: "Message", messageId: "b", senderId: 5, createdAt: "2026-11-20T10:01:00Z" },
    ] } }]);
    expect(d.threads[0].id).toBe("88");
    expect(d.messages).toEqual([{ id: "a", threadId: "88", body: "Hello", senderId: "5", at: new Date("2026-11-20T10:00:00Z") }]);
  });

  it("finds nothing in unrelated or malformed responses", () => {
    expect(parseAirbnbData([null, "x", { data: { presentation: { header: { title: "Hi" } } } }])).toEqual({ me: null, trip: null, threads: [], messages: [], reservations: [], listings: [] });
  });
});

const booking = (extra: Record<string, unknown> = {}) => ({
  __typename: "Reservation", confirmationCode: "HMGABE1234", startDate: "2026-12-10", endDate: "2026-12-14", statusString: "accepted",
  guest: { __typename: "ReservationGuest", fullName: "Gabe Guest" }, guestDetails: { numberOfAdults: 2, numberOfChildren: 1 },
  listing: { __typename: "Listing", id: gid("Listing:111"), nickname: "Palm Villa" },
  hostPayout: { amountMicros: "1250500000", currency: "aed" }, ...extra,
});

describe("Airbnb reservations", () => {
  it("reads a booking from a reservation list", () => {
    const d = parseAirbnbData([{ data: { presentation: { reservations: { edges: [{ node: booking() }] } } } }]);
    expect(d.reservations).toEqual([{
      code: "HMGABE1234", listingId: "111", listingName: "Palm Villa", guestName: "Gabe Guest", guestsCount: 3,
      checkIn: "2026-12-10", checkOut: "2026-12-14", status: "confirmed", payout: 1250.5, currency: "AED", threadId: null,
    }]);
  });

  it("ties a thread to the booking it shows, with or without the booking's dates", () => {
    const withDates = parseAirbnbData([{ threadData: { __typename: "MessageThread", id: gid("MessageThread:4242"), reservation: booking() } }]);
    expect(withDates.threads[0].reservationCode).toBe("HMGABE1234");
    expect(withDates.reservations[0].threadId).toBe("4242");
    const codeOnly = parseAirbnbData([{ threadData: { __typename: "MessageThread", id: gid("MessageThread:4243"), header: { confirmationCode: "hmother999" } } }]);
    expect(codeOnly.threads[0].reservationCode).toBe("HMOTHER999");
    expect(codeOnly.reservations).toEqual([]);
  });

  it("merges two sightings of the same booking, the later filling what the first lacked", () => {
    const d = parseAirbnbData([
      { list: [booking({ hostPayout: null, guestDetails: null })] },
      { thread: { __typename: "MessageThread", id: gid("MessageThread:4242"), reservation: booking({ guest: null, numberOfGuests: 4 }) } },
    ]);
    expect(d.reservations).toHaveLength(1);
    // The list had no guest count or payout, nor the conversation; the thread's sighting adds them.
    expect(d.reservations[0]).toMatchObject({ guestName: "Gabe Guest", guestsCount: 4, payout: 1250.5, threadId: "4242" });
  });

  it("skips bookings without dates in order, and codes that aren't confirmation codes", () => {
    expect(parseAirbnbData([[booking({ endDate: "2026-12-10" }), booking({ confirmationCode: "x" }), booking({ startDate: null })]]).reservations).toEqual([]);
  });

  it("maps Airbnb's status words, unknown ones to pending", () => {
    const cases: Array<[string, string]> = [
      ["accepted", "confirmed"], ["CONFIRMED", "confirmed"], ["currently hosting", "confirmed"], ["checked_out", "confirmed"],
      ["pending", "pending"], ["awaiting_payment", "pending"], ["request", "pending"], ["preapproved", "pending"],
      ["inquiry", "inquiry"], ["cancelled_by_guest", "cancelled"], ["canceled", "cancelled"], ["denied", "cancelled"],
      ["expired", "cancelled"], ["something_new", "pending"], ["", "pending"],
    ];
    for (const [word, ours] of cases) expect([word, airbnbStatus(word)]).toEqual([word, ours]);
  });

  it("turns a booking into the app's reservation, placed on its listing", () => {
    const [r] = parseAirbnbData([[booking()]]).reservations;
    expect(toReservationImport(r)).toEqual({
      externalId: "HMGABE1234",
      listing: { externalId: "111", name: "Palm Villa" },
      input: {
        channel: "airbnb", kind: "booking", status: "confirmed", guestName: "Gabe Guest", guestsCount: 3,
        checkIn: "2026-12-10", checkOut: "2026-12-14", payoutAmount: 1250.5, currency: "AED", notes: "Airbnb code HMGABE1234",
      },
    });
    expect(toReservationImport({ ...r, listingId: null })?.listing).toEqual({ externalId: "name:palm villa", name: "Palm Villa" });
    expect(toReservationImport({ ...r, listingId: null, listingName: null })).toBeNull();
    expect(toReservationImport({ ...r, payout: null })?.input.currency).toBeNull();
  });
});

describe("Airbnb listings", () => {
  it("reads a listing from Airbnb's real Listings page response", () => {
    const d = parseAirbnbData([realListingsPage]);
    expect(d.listings).toHaveLength(1);
    const [l] = d.listings;
    expect(l).toMatchObject({ id: "1000000000000000001", name: "Hillside Tent", city: "Lahore", country: "PK", status: "NEW" });
    expect(l.photos.map((p) => p.url)).toEqual([1, 2, 3, 4, 5].map((n) => `https://a0.muscache.com/im/pictures/hosting/Hosting-1000000000000000001/original/photo-${n}.jpeg`));
    // Nothing else on that page reads as a thread, message or booking.
    expect([d.threads, d.messages, d.reservations]).toEqual([[], [], []]);
  });

  it("uses the host's nickname first, and skips experiences, services and listings without a name", () => {
    const stay = (id: string, extra: Record<string, unknown>) => ({ __typename: "StaySupplyListing", id: gid(`StaySupplyListing:${id}`), ...extra });
    const d = parseAirbnbData([{ edges: [
      { node: stay("1", { nameOrPlaceholderName: "Sunny loft in the old town", descriptions: { nickname: "Loft 3B" } }) },
      { node: { __typename: "ExperienceSupplyListing", id: gid("ExperienceSupplyListing:2"), nameOrPlaceholderName: "Cooking class" } },
      { node: { __typename: "ServiceSupplyListing", id: gid("ServiceSupplyListing:3"), name: "Massage" } },
      { node: stay("4", { nameOrPlaceholderName: "" }) },
    ] }]);
    expect(d.listings.map((l) => [l.id, l.name])).toEqual([["1", "Loft 3B"]]);
  });

  it("merges a listing seen on two pages, keeping the fuller details", () => {
    const base = { __typename: "StaySupplyListing", id: gid("StaySupplyListing:9"), nameOrPlaceholderName: "Villa" };
    const d = parseAirbnbData([[base], [{ ...base, location: { smartLocation: "Dubai, United Arab Emirates" }, media: { mediaCollection: { media: [{ uri: "https://a0.muscache.com/x.jpg" }] } } }]]);
    expect(d.listings).toEqual([{ id: "9", name: "Villa", city: "Dubai", country: "AE", status: null, photos: [{ url: "https://a0.muscache.com/x.jpg", caption: null }] }]);
  });

  it("keeps only https photos, once each, at most 30", () => {
    const media = [{ uri: "http://insecure/a.jpg" }, { uri: "https://a0.muscache.com/a.jpg", caption: "Pool" }, { uri: "https://a0.muscache.com/a.jpg" },
      ...Array.from({ length: 40 }, (_, i) => ({ uri: `https://a0.muscache.com/p${i}.jpg` }))];
    const [l] = parseAirbnbData([{ __typename: "StaySupplyListing", id: gid("StaySupplyListing:5"), name: "Many photos", media: { mediaCollection: { media } } }]).listings;
    expect(l.photos).toHaveLength(30);
    expect(l.photos[0]).toEqual({ url: "https://a0.muscache.com/a.jpg", caption: "Pool" });
  });

  it("turns country names and codes into ISO codes", () => {
    expect([countryCode("Pakistan"), countryCode("United Arab Emirates"), countryCode("ae"), countryCode("Atlantis"), countryCode(null)]).toEqual(["PK", "AE", "AE", null, null]);
  });

  it("gives the property its name, place and photos", () => {
    const [l] = parseAirbnbData([realListingsPage]).listings;
    expect(toPropertyFields(l)).toEqual({ name: "Hillside Tent", city: "Lahore", country: "PK", photos: l.photos });
  });
});

describe("a real Airbnb host thread (an inquiry, no booking yet)", () => {
  const d = parseAirbnbData([realInquiry.thread, realInquiry.reservationHeader]);
  const thread = d.threads.find((t) => t.id === "3000000001");

  it("reads the thread, its message and who sent it", () => {
    expect(thread).toBeTruthy();
    expect(d.messages).toEqual([expect.objectContaining({ body: "Whats the price?", senderId: "1000000000000000011", threadId: "3000000001" })]);
  });

  it("knows the guest's name (enrichedParticipantInfo) and tells the guest from the host", () => {
    expect(thread!.participants).toEqual(expect.arrayContaining([
      { id: "1000000000000000011", name: "Sam Guest" },
      { id: "1000000000000000022", name: "Alex" },
    ]));
    expect(counterpartName(thread, "1000000000000000022")).toBe("Sam Guest");
  });

  it("ties the conversation to its listing (the stay_listing_ids tag) though there is no booking", () => {
    expect(thread!.listingId).toBe("1000000000000000001");
    expect(thread!.reservationCode).toBeNull();
    expect(d.reservations).toEqual([]);
  });

  it("has Airbnb's own summary of the trip asked about, with the price from the reservation panel (its thin spaces made plain)", () => {
    expect(thread!.summary).toBe("Inquiry · Nov 27 – 28 · Hillside Tent");
    expect(d.trip?.summary).toBe("Inquiry · Nov 27 – 28 (1 night) · 1 guest · $14.34 · Hillside Tent");
  });

  it("has the trip's dates as dates (only the panel's actions carry them: the Special offer button)", () => {
    expect(d.trip).toMatchObject({ checkIn: "2026-11-27", checkOut: "2026-11-28" });
  });
});
