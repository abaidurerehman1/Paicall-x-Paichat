/**
 * Reading Airbnb's data: the JSON its own web pages load from /api/… while the sync opens the inbox, each thread and
 * the reservation lists in the owner's session. Airbnb documents none of it and reshapes it now and then, so nothing
 * here depends on one exact path: threads, messages, people and reservations are recognised by their type name (or the
 * type inside Airbnb's base64 global ids, "MessageThread:123") or by their telltale fields, wherever they appear, and
 * each field is read from the few names Airbnb has used for it. When Airbnb changes its data, this file is the one to
 * adjust; everything else works on the types below.
 */

export type AirbnbMessage = {
  id: string;
  threadId: string | null;
  body: string;
  at: Date | null;
  senderId: string | null;
};

export type AirbnbThread = {
  id: string;
  lastMessageAt: Date | null;
  participants: { id: string; name: string | null }[];
  /** The booking this conversation is about, when Airbnb shows it. */
  reservationCode: string | null;
  /** The listing it is about (Airbnb's "stay_listing_ids" tag), also for an inquiry, which has no booking yet. */
  listingId: string | null;
  /** Airbnb's one-line summary of it, e.g. "Inquiry · Nov 27 – 28 · best tent". */
  summary: string | null;
};

/** The trip a guest asks about or booked, as an open thread shows it (dates when Airbnb gives them as dates). */
export type AirbnbTrip = {
  /** Airbnb's own words, e.g. "Inquiry · Nov 27 – 28 (1 night) · 1 guest · $14.34 · best tent". */
  summary: string | null;
  checkIn: string | null;
  checkOut: string | null;
};

export type AirbnbReservationStatus = "inquiry" | "pending" | "confirmed" | "cancelled";

export type AirbnbReservation = {
  /** Airbnb's confirmation code (e.g. HMABC12345): the reservation's id everywhere on Airbnb. */
  code: string;
  listingId: string | null;
  listingName: string | null;
  guestName: string | null;
  guestsCount: number | null;
  checkIn: string;
  checkOut: string;
  status: AirbnbReservationStatus;
  /** What the host earns, when shown. */
  payout: number | null;
  currency: string | null;
  threadId: string | null;
};

/** A place the host lists on Airbnb (stays only: experiences and services are not properties). */
export type AirbnbListing = {
  /** Airbnb's listing number: the same one its bookings name. */
  id: string;
  name: string;
  city: string | null;
  /** ISO 3166 two-letter code. */
  country: string | null;
  photos: { url: string; caption: string | null }[];
  /** Airbnb's own word for it (LISTED, UNLISTED, NEW = still being set up …), as shown on its Listings page. */
  status: string | null;
};

export type AirbnbData = {
  /** The signed-in account (outgoing messages are the ones it sent). */
  me: string | null;
  /** On an open thread's page: the booking or inquiry shown beside it (tripOf). */
  trip: AirbnbTrip | null;
  threads: AirbnbThread[];
  messages: AirbnbMessage[];
  reservations: AirbnbReservation[];
  listings: AirbnbListing[];
};

type Obj = Record<string, any>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const first = (...vs: unknown[]) => vs.find((v) => v !== null && v !== undefined && v !== "");

function text(v: unknown, max = 300): string | null {
  if (typeof v !== "string" && typeof v !== "number") return null;
  const s = String(v).trim();
  return s ? s.slice(0, max) : null;
}

function number(v: unknown): number | null {
  if (v === null || v === undefined || v === "" || typeof v === "boolean") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function ymd(v: unknown): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(isObj(v) ? first(v.date, v.isoDate) ?? "" : v ?? ""));
  return m ? m[1] : null;
}

function toDate(v: unknown): Date | null {
  if (v == null || v === "") return null;
  const n = typeof v === "number" ? v : /^\d+$/.test(String(v)) ? Number(v) : NaN;
  const d = Number.isFinite(n) ? new Date(n < 1e12 ? n * 1000 : n) : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Airbnb's global ids are base64 of "Type:rawId". */
export function decodeGlobalId(id: unknown): { type: string; raw: string } | null {
  if (typeof id !== "string" || id.length < 8 || !/^[A-Za-z0-9+/=_-]+$/.test(id)) return null;
  let decoded: string;
  try { decoded = Buffer.from(id, "base64").toString("utf8"); } catch { return null; }
  const m = /^([A-Za-z][A-Za-z0-9]*):(.+)$/.exec(decoded);
  return m && /^[\x20-\x7e]+$/.test(m[2]) ? { type: m[1], raw: m[2] } : null;
}

function typeOf(o: Obj): string | null {
  if (typeof o.__typename === "string") return o.__typename;
  return decodeGlobalId(o.id)?.type ?? null;
}

/** The plain id: from the first of `keys` that is set, else the (decoded) `id`. */
function idOf(o: Obj, keys: string[]): string | null {
  for (const k of keys) if (o[k] != null && o[k] !== "") return String(o[k]);
  if (o.id == null || o.id === "") return null;
  return decodeGlobalId(o.id)?.raw ?? String(o.id);
}

// ── Messages and threads ─────────────────────────────────────────────────────────────

const MESSAGE_TYPES = /^(Message|MessagingMessage|ThreadMessage|StandardMessage)$/;
const THREAD_TYPES = /^(MessageThread|MessagingThread|Thread)$/;

function messageBody(o: Obj): string | null {
  const s = [
    o.hydratedContent?.content?.body, o.hydratedContent?.content?.text, o.content?.body, o.content?.text,
    o.contentBody, o.text, typeof o.body === "string" ? o.body : null, typeof o.message === "string" ? o.message : null,
  ].find((c) => typeof c === "string" && c.trim());
  return s ? String(s).trim() : null;
}

function senderOf(o: Obj): string | null {
  const a = o.account ?? o.sender ?? o.author ?? null;
  const v = (isObj(a) ? first(a.accountId, a.userId, a.id != null ? decodeGlobalId(a.id)?.raw ?? a.id : null) : null)
    ?? first(o.accountId, o.senderId, o.authorId, o.userId);
  return v == null ? null : String(v);
}

function asMessage(o: Obj, threadId: string | null): AirbnbMessage | null {
  const t = typeOf(o);
  const looksLike = (t && MESSAGE_TYPES.test(t)) || (!t && (o.createdAtMs != null || o.createdAt != null) && messageBody(o) != null && senderOf(o) != null);
  if (!looksLike) return null;
  const body = messageBody(o);
  const id = idOf(o, ["messageId", "uuid", "rawId"]);
  if (!body || !id) return null;
  return {
    id, body, senderId: senderOf(o),
    threadId: o.threadId != null ? String(o.threadId) : threadId,
    at: toDate(first(o.createdAtMs, o.createdAt, o.sentAtMs, o.sentAt, o.updatedAtMs)),
  };
}

function participant(o: Obj): { id: string; name: string | null } | null {
  const id = first(o.accountId, o.userId, typeOf(o) === "User" ? idOf(o, ["rawId"]) : null);
  if (id == null) return null;
  // A real thread's participant keeps the name in enrichedParticipantInfo (confirmed 26 Nov 2026).
  const info = isObj(o.enrichedParticipantInfo) ? o.enrichedParticipantInfo : {};
  return { id: String(id), name: text(first(info.name, o.displayName, o.preferredName, o.firstName, o.name, o.smartName), 200) };
}

/** Airbnb's display text with its typographic spaces (thin, no-break: "Nov 27 – 28") as plain ones. */
function plainText(v: unknown, max: number): string | null {
  const t = text(v, max);
  return t ? t.replace(/[\u00a0\u2000-\u200a\u202f\u205f\u3000]/g, " ").replace(/[\u200b-\u200d\ufeff]/g, "") : null;
}

/** The listing a thread is about, from its tags: { userThreadTagName: "stay_listing_ids", additionalValues: [id] }. */
function threadListingId(o: Obj): string | null {
  const tags = Array.isArray(o.userThreadTags) ? o.userThreadTags : [];
  const tag = tags.find((t: unknown) => isObj(t) && t.userThreadTagName === "stay_listing_ids");
  const id = Array.isArray(tag?.additionalValues) ? tag.additionalValues[0] : null;
  return id != null && /^\d+$/.test(String(id)) ? String(id) : null;
}

/**
 * The booking or inquiry an open thread page shows beside the conversation: HostReservationDetailsQuery's header
 * section (confirmed 26 Nov 2026). Its words, e.g. "Inquiry · Nov 27 – 28 (1 night) · 1 guest · $14.34 · best tent",
 * and its dates, which only its actions carry as dates (the "Special offer" button: checkInDate / checkOutDate).
 */
function tripOf(section: Obj): AirbnbTrip | null {
  if (typeOf(section) !== "HrdHeaderSection") return null;
  const d = isObj(section.reservationDetails) ? section.reservationDetails : {};
  const words = [d.reservationStatus, d.tripDatesAndNightsCountText, d.guestCountAndPriceText, d.listingDescription]
    .map((v) => plainText(v, 120)).filter(Boolean);
  const dates = findDates(section.callsToAction, 0);
  if (!words.length && !dates) return null;
  return { summary: words.length ? words.join(" · ") : null, checkIn: dates?.checkIn ?? null, checkOut: dates?.checkOut ?? null };
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

function findDates(v: unknown, depth: number): { checkIn: string; checkOut: string } | null {
  if (depth > 12) return null;
  if (Array.isArray(v)) {
    for (const x of v) {
      const found = findDates(x, depth + 1);
      if (found) return found;
    }
    return null;
  }
  if (!isObj(v)) return null;
  if (ISO_DAY.test(String(v.checkInDate)) && ISO_DAY.test(String(v.checkOutDate)) && v.checkInDate < v.checkOutDate) {
    return { checkIn: v.checkInDate, checkOut: v.checkOutDate };
  }
  for (const k of Object.keys(v)) {
    const found = findDates(v[k], depth + 1);
    if (found) return found;
  }
  return null;
}

function addParticipant(thread: AirbnbThread, p: { id: string; name: string | null }) {
  const known = thread.participants.find((x) => x.id === p.id);
  if (!known) thread.participants.push(p);
  else if (!known.name && p.name) known.name = p.name;
}

// ── Reservations ─────────────────────────────────────────────────────────────────────

const CONFIRMATION_CODE = /^[A-Z0-9]{6,14}$/;

function confirmationCode(o: Obj): string | null {
  const c = text(first(o.confirmationCode, o.confirmation_code, o.reservationConfirmationCode, o.reservationCode), 20)?.toUpperCase();
  return c && CONFIRMATION_CODE.test(c) ? c : null;
}

/** Airbnb's many status words → ours. Unknown statuses count as pending: visible, never silently confirmed or lost. */
export function airbnbStatus(v: unknown): AirbnbReservationStatus {
  const s = String(v ?? "").toLowerCase().replace(/[^a-z]+/g, "_");
  if (/cancel|denied|declined|expired|withdrawn|timed_?out|not_possible|rejected/.test(s)) return "cancelled";
  if (/inquiry|enquiry/.test(s)) return "inquiry";
  if (/pending|request|awaiting|preapprov/.test(s)) return "pending";
  if (/accept|confirm|upcoming|current|checked|checking|complete|reserved|arriving|hosting|past/.test(s)) return "confirmed";
  return "pending";
}

function money(o: Obj): { amount: number | null; currency: string | null } {
  const m = first(o.hostPayout, o.expectedPayout, o.payout, o.earnings, o.totalPayout, o.hostEarnings);
  if (m == null) return { amount: null, currency: null };
  if (!isObj(m)) return { amount: number(m), currency: null };
  const micros = number(m.amountMicros);
  const amount = micros !== null ? micros / 1e6 : number(m.amount);
  const currency = text(first(m.currency, o.currency), 3)?.toUpperCase() ?? null;
  return { amount: amount !== null && amount >= 0 ? Math.round(amount * 100) / 100 : null, currency: currency && /^[A-Z]{3}$/.test(currency) ? currency : null };
}

function guestOf(o: Obj): { name: string | null; count: number | null } {
  const g = first(o.guest, o.primaryGuest, o.booker);
  const full = isObj(g)
    ? text(first(g.fullName, g.displayName, [g.firstName, g.lastName].filter(Boolean).join(" "), g.name), 200)
    : null;
  const name = full ?? text(first(o.guestName, o.guestFullName, o.guestFirstName), 200);
  const d = isObj(o.guestDetails) ? o.guestDetails : null;
  const fromDetails = d ? (number(d.numberOfAdults) ?? 0) + (number(d.numberOfChildren) ?? 0) : null;
  const count = number(first(o.numberOfGuests, o.guestCount, o.guestsCount, typeof o.guests === "number" ? o.guests : null)) ?? (fromDetails || null);
  return { name, count: count !== null && count >= 0 && count <= 500 ? Math.round(count) : null };
}

function listingOf(o: Obj): { id: string | null; name: string | null } {
  const l = isObj(o.listing) ? o.listing : isObj(o.hostingListing) ? o.hostingListing : null;
  const id = first(o.listingId, o.hostingId, l ? first(l.listingId, l.id != null ? decodeGlobalId(l.id)?.raw ?? l.id : null) : null);
  const name = text(first(o.listingName, o.listingNickname, l?.nickname, l?.name, l?.title), 200);
  return { id: id == null ? null : String(id), name };
}

function asReservation(o: Obj, threadId: string | null): AirbnbReservation | null {
  const code = confirmationCode(o);
  if (!code) return null;
  const checkIn = ymd(first(o.checkIn, o.checkInDate, o.checkinDate, o.startDate, o.start_date, o.checkin));
  const checkOut = ymd(first(o.checkOut, o.checkOutDate, o.checkoutDate, o.endDate, o.end_date, o.checkout));
  if (!checkIn || !checkOut || checkOut <= checkIn) return null;
  const listing = listingOf(o);
  const guest = guestOf(o);
  const { amount, currency } = money(o);
  return {
    code, checkIn, checkOut, threadId,
    listingId: listing.id, listingName: listing.name,
    guestName: guest.name, guestsCount: guest.count,
    status: airbnbStatus(first(o.status, o.statusString, o.reservationStatus, o.userFacingStatus, o.statusKey)),
    payout: amount, currency,
  };
}

/** The same booking seen twice (list and thread): later sightings fill what earlier ones lacked. */
function mergeReservation(a: AirbnbReservation, b: AirbnbReservation): AirbnbReservation {
  const out = { ...a };
  for (const [k, v] of Object.entries(b) as [keyof AirbnbReservation, unknown][]) {
    if (v !== null && v !== undefined && (out[k] === null || out[k] === undefined)) (out as any)[k] = v;
  }
  return out;
}

// ── Listings ─────────────────────────────────────────────────────────────────────────

const LISTING_TYPES = /^(StaySupplyListing|StayListing|Listing|HostingListing)$/;
const MAX_LISTING_PHOTOS = 30;

/** Country name → ISO code ("Pakistan" → "PK"), from the region names Node knows. */
const COUNTRY_CODES: Map<string, string> = (() => {
  const names = new Intl.DisplayNames(["en"], { type: "region" });
  const codes = new Map<string, string>();
  for (let a = 65; a <= 90; a++) {
    for (let b = 65; b <= 90; b++) {
      const code = String.fromCharCode(a, b);
      try {
        const name = names.of(code);
        if (name && name !== code) codes.set(name.toLowerCase(), code);
      } catch { /* not a region */ }
    }
  }
  return codes;
})();

export function countryCode(v: unknown): string | null {
  const s = text(v, 80);
  if (!s) return null;
  if (/^[A-Za-z]{2}$/.test(s)) return s.toUpperCase();
  return COUNTRY_CODES.get(s.toLowerCase()) ?? null;
}

/** "Lahore, Pakistan" → city and country (Airbnb's smartLocation), or the separate fields when Airbnb gives them. */
function placeOf(o: Obj): { city: string | null; country: string | null } {
  const loc = isObj(o.location) ? o.location : o;
  const smart = text(first(loc.smartLocation, loc.localizedLocation), 200);
  const parts = smart ? smart.split(",").map((p) => p.trim()).filter(Boolean) : [];
  const city = text(first(loc.city, loc.localizedCity, parts.length > 1 ? parts[0] : null), 120);
  const country = countryCode(first(loc.countryCode, loc.country, parts.length > 1 ? parts[parts.length - 1] : null));
  return { city, country };
}

function photosOf(o: Obj): { url: string; caption: string | null }[] {
  const raw = first(o.media?.mediaCollection?.media, o.photos, o.pictures, o.listingPhotos);
  if (!Array.isArray(raw)) return [];
  const out: { url: string; caption: string | null }[] = [];
  for (const p of raw) {
    if (!isObj(p)) continue;
    const url = text(first(p.uri, p.url, p.baseUrl, p.pictureUrl, p.largeUrl), 2000);
    if (!url || !/^https:\/\//.test(url) || out.some((x) => x.url === url)) continue;
    out.push({ url, caption: text(first(p.caption, p.altText), 200) });
    if (out.length >= MAX_LISTING_PHOTOS) break;
  }
  return out;
}

function asListing(o: Obj): AirbnbListing | null {
  const t = typeOf(o);
  if (!t || !LISTING_TYPES.test(t)) return null;
  const id = first(o.listingId, decodeGlobalId(o.id)?.raw, o.id);
  // The host's own nickname for it first (as Hostaway's internal name), else the listing's title.
  const name = text(first(o.descriptions?.nickname, o.nickname, o.nameOrPlaceholderName, o.name, o.title), 200);
  if (id == null || !name) return null;
  const s = isObj(o.statuses) ? o.statuses : {};
  return {
    id: String(id), name, ...placeOf(o), photos: photosOf(o),
    status: text(first(s.listingDisplayStatus, s.availabilityStatus, o.status, o.listingStatus?.displayState?.listOfListingsDisplayState), 40),
  };
}

/** The same listing seen again (a later page, a booking's summary): fill what was missing, keep the fullest photo list. */
function mergeListing(a: AirbnbListing, b: AirbnbListing): AirbnbListing {
  return {
    id: a.id, name: a.name,
    city: a.city ?? b.city, country: a.country ?? b.country, status: a.status ?? b.status,
    photos: b.photos.length > a.photos.length ? b.photos : a.photos,
  };
}

// ── Everything at once ───────────────────────────────────────────────────────────────

/** Everything the given responses say (several responses: later ones add to earlier ones). */
export function parseAirbnbData(responses: unknown[]): AirbnbData {
  let me: string | null = null;
  let trip: AirbnbTrip | null = null;
  const threads = new Map<string, AirbnbThread>();
  const messages = new Map<string, AirbnbMessage>();
  const reservations = new Map<string, AirbnbReservation>();
  const listings = new Map<string, AirbnbListing>();

  const visit = (v: unknown, thread: AirbnbThread | null, depth: number) => {
    if (depth > 40) return;
    if (Array.isArray(v)) { for (const x of v) visit(x, thread, depth + 1); return; }
    if (!isObj(v)) return;
    const t = typeOf(v);
    if (!me && t === "Viewer") me = decodeGlobalId(v.id)?.raw ?? null;
    if (!me && isObj(v.viewer?.user) && v.viewer.user.id != null) me = decodeGlobalId(v.viewer.user.id)?.raw ?? String(v.viewer.user.id);
    trip ??= tripOf(v);

    let current = thread;
    const isThread = !!t && THREAD_TYPES.test(t);
    if (isThread) {
      const id = idOf(v, ["threadId", "rawId"]);
      if (id) {
        current = threads.get(id) ?? { id, lastMessageAt: null, participants: [], reservationCode: null, listingId: null, summary: null };
        threads.set(id, current);
        current.listingId ??= threadListingId(v);
        current.summary ??= plainText(isObj(v.inboxDescription) ? v.inboxDescription.accessibilityText : null, 200);
        const last = toDate(first(v.mostRecentMessageAtMs, v.mostRecentMessageAt, v.lastMessageAt, v.updatedAtMs, v.updatedAt));
        if (last && (!current.lastMessageAt || last > current.lastMessageAt)) current.lastMessageAt = last;
      }
    }

    const message = asMessage(v, current?.id ?? null);
    const listing = message || isThread ? null : asListing(v);
    if (message) {
      messages.set(message.id, message);
      if (current && message.at && (!current.lastMessageAt || message.at > current.lastMessageAt)) current.lastMessageAt = message.at;
    } else if (listing) {
      const seen = listings.get(listing.id);
      listings.set(listing.id, seen ? mergeListing(seen, listing) : listing);
    } else {
      const reservation = asReservation(v, current?.id ?? null);
      if (reservation) {
        const seen = reservations.get(reservation.code);
        reservations.set(reservation.code, seen ? mergeReservation(seen, reservation) : reservation);
      }
      if (current) {
        // A booking shown in the thread (even without its dates) ties the conversation to it.
        const code = reservation?.code ?? confirmationCode(v);
        if (code && !current.reservationCode) current.reservationCode = code;
        const p = isThread || reservation ? null : participant(v);
        if (p) addParticipant(current, p);
      }
    }
    for (const k of Object.keys(v)) if (k !== "__typename") visit(v[k], current, depth + 1);
  };
  for (const r of responses) visit(r, null, 0);
  return { me, trip, threads: [...threads.values()], messages: [...messages.values()], reservations: [...reservations.values()], listings: [...listings.values()] };
}

/** The other person in a thread (the guest, for a host). */
export function counterpartName(thread: AirbnbThread | undefined, me: string | null): string | null {
  if (!thread) return null;
  return thread.participants.find((p) => p.id !== me && p.name)?.name ?? null;
}

// ── Into the app's properties and reservations ───────────────────────────────────────

/** The property fields an Airbnb listing gives (holiday-homes/properties.ts propertyInput). */
export type AirbnbPropertyFields = {
  name: string;
  city?: string | null;
  country?: string | null;
  photos?: { url: string; caption: string | null }[];
};

export function toPropertyFields(l: AirbnbListing): AirbnbPropertyFields {
  return { name: l.name, city: l.city, country: l.country, photos: l.photos };
}

// ── Into the app's reservations ──────────────────────────────────────────────────────

export type AirbnbReservationImport = {
  externalId: string;
  listing: { externalId: string; name: string };
  input: {
    channel: "airbnb"; kind: "booking"; status: AirbnbReservationStatus;
    guestName: string | null; guestsCount: number | null; checkIn: string; checkOut: string;
    payoutAmount: number | null; currency: string | null; notes: string;
  };
};

/**
 * An Airbnb reservation as the app stores it (holiday-homes/pms-import.ts). null when it can't be placed: without a
 * listing id or name there is no property to put it on.
 */
export function toReservationImport(r: AirbnbReservation): AirbnbReservationImport | null {
  const listingExternalId = r.listingId ?? (r.listingName ? `name:${r.listingName.toLowerCase()}` : null);
  if (!listingExternalId) return null;
  return {
    externalId: r.code,
    listing: { externalId: listingExternalId, name: r.listingName ?? `Airbnb listing ${r.listingId}` },
    input: {
      channel: "airbnb", kind: "booking", status: r.status,
      guestName: r.guestName, guestsCount: r.guestsCount, checkIn: r.checkIn, checkOut: r.checkOut,
      payoutAmount: r.payout, currency: r.payout !== null ? r.currency : null,
      notes: `Airbnb code ${r.code}`,
    },
  };
}
