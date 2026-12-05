/**
 * The Airbnb sync and sending, run in the owner's stored session (./airbnb-session.ts wires them into the provider).
 * Each run, after the session check:
 *
 *   inbox          the host inbox (or the guest inbox for a guest-only account): which threads have news
 *   host lists     at most every 30 minutes (and on the first or a full sync), unless the account is guest-only:
 *                  listings    the Listings page (all of it) → Properties: each listing becomes a property once, with
 *                              its name, city, country and photos; afterwards the property is the host's, and later
 *                              syncs only fill fields that are still empty
 *                  bookings    for a host (conversations or listings): the reservation lists → Reservations
 *                              (holiday-homes/pms-import.ts, the same rules as every PMS: double-booking check, change
 *                              events), on the property of their listing
 *   conversations  each thread with news (busiest first, 15 at most): its booking is imported first, then its messages
 *                  go to the Inbox tied to that booking, so the AI knows the guest's stay
 *                  (holiday-homes/guest-messages.ts; only fresh guest messages are answered, never on the first sync or
 *                  a full one: the framework gives a full sync no cursor, so it reads everything again like a first)
 *
 * Sending types the reply into the Airbnb thread, as the owner would.
 */
import type { Page } from "playwright-core";
import { pool } from "../../db";
import type { ProviderContext, SyncResult } from "../types";
import { recordGuestMessage, threadKeyOf, type PmsSent } from "../../holiday-homes/guest-messages";
import { importListing, importReservation, linkedProperties, reservationIdFor } from "../../holiday-homes/pms-import";
import { getProperty, updateProperty } from "../../holiday-homes/properties";
import { AIRBNB, collectData, loadMore, openAndSettle, readPage } from "./airbnb-site";
import {
  counterpartName, parseAirbnbData, toPropertyFields, toReservationImport,
  type AirbnbData, type AirbnbListing, type AirbnbMessage, type AirbnbPropertyFields, type AirbnbReservation, type AirbnbTrip,
} from "./airbnb-data";

export const AIRBNB_SOURCE = "airbnb";

export type AirbnbInbox = "host" | "guest";

/** Stored between runs (integration_connections.sync_cursor). */
export type AirbnbCursor = {
  messagesSince?: string;
  /** Which inbox has this account's conversations; null until one of them has any. */
  inbox?: AirbnbInbox | null;
  /** When the host's lists (listings, reservations) were last read. */
  hostListsAt?: string | null;
  /** The same, as stored before listings were read (kept so a deploy doesn't reread everything at once). */
  reservationsAt?: string | null;
  /** Set while Airbnb's proxy (the tunnel) is unreachable and syncing is paused, so that is logged once, not every run. */
  proxyDown?: boolean;
};

/** Threads opened per run at most (busiest first): keeps each run short and light on Airbnb. */
const MAX_THREADS_PER_SYNC = 15;
/** A guest's message older than this is stored but not answered (it was likely answered on Airbnb already). */
const AUTO_REPLY_MAX_AGE_MS = 6 * 3_600_000;
const HOST_LISTS_EVERY_MS = 30 * 60_000;
/** Listing pages read per run at most (24 listings each). */
const MAX_LISTING_PAGES = 40;
const FIRST_LOOK_BACK_MS = 2 * 86_400_000;
const OVERLAP_MS = 10 * 60_000;

export async function runAirbnbSync(ctx: ProviderContext, page: Page, mode: "full" | "incremental", cursor: AirbnbCursor | null): Promise<SyncResult> {
  const startedAt = new Date();
  const first = !cursor?.messagesSince;
  const since = first || mode === "full"
    ? new Date(Date.now() - FIRST_LOOK_BACK_MS)
    : new Date(Date.parse(String(cursor!.messagesSince)) - OVERLAP_MS);

  const inbox = await readInbox(page, cursor?.inbox ?? null);
  const properties = new AirbnbProperties(ctx);
  const bookings = new AirbnbBookings(ctx, properties);

  // The host lists (listings, reservations): not for a guest-only account, and not on every run.
  const listsReadAt = cursor?.hostListsAt ?? cursor?.reservationsAt ?? null;
  const listsDue = inbox.kind !== "guest" && (first || mode === "full" || !listsReadAt || Date.now() - Date.parse(listsReadAt) >= HOST_LISTS_EVERY_MS);
  if (listsDue) {
    const listings = await readListings(page);
    await properties.saveAll(listings);
    // A host, by its conversations or its listings (one who has no guest messages yet still has bookings).
    if (inbox.kind === "host" || listings.length) {
      for (const path of AIRBNB.reservationPaths) {
        for (const r of parseAirbnbData((await readPage(page, path)).bodies).reservations) await bookings.save(r);
      }
    }
  }

  const conversations = await syncConversations(ctx, page, inbox, { bookings, properties }, { since, answer: !first });
  const changed = conversations.stored > 0 || bookings.changed || properties.changed;
  // A run that finds nothing new isn't logged for the owner (quiet): this line in the server log still says what it saw.
  console.info(`[Airbnb] sync ${ctx.connectionId}: ${inbox.kind ?? "no"} inbox, ${inbox.data.threads.length} conversation(s), ` +
    `${conversations.threads} with messages since ${since.toISOString()}, ${conversations.stored} new message(s) stored`);
  return {
    cursor: {
      messagesSince: startedAt.toISOString(),
      inbox: inbox.kind,
      hostListsAt: listsDue ? startedAt.toISOString() : listsReadAt,
    } satisfies AirbnbCursor,
    stats: { threads: conversations.threads, messages: conversations.stored, ...properties.stats, ...bookings.stats },
    quiet: !first && !changed,
  };
}

// ── Inbox ────────────────────────────────────────────────────────────────────────────

type InboxRead = { kind: AirbnbInbox | null; path: string; data: AirbnbData };

/**
 * The inbox page and what it loaded. Airbnb opens the host inbox even for a guest-only account (empty), so until one
 * of them has conversations both are read; the one with conversations is remembered.
 */
async function readInbox(page: Page, known: AirbnbInbox | null): Promise<InboxRead> {
  const read = async (kind: AirbnbInbox): Promise<InboxRead> => {
    const path = kind === "host" ? AIRBNB.hostInboxPath : AIRBNB.guestInboxPath;
    return { kind, path, data: parseAirbnbData((await readPage(page, path)).bodies) };
  };
  if (known) return read(known);
  const host = await read("host");
  if (host.data.threads.length) return host;
  const guest = await read("guest");
  if (guest.data.threads.length) return guest;
  return { ...host, kind: null };
}

// ── Listings → properties ────────────────────────────────────────────────────────────

/**
 * Airbnb listings as properties, for one run. A listing becomes a property the first time it is seen (from the Listings
 * page, or a booking for it). After that the property is the host's: later syncs only fill fields that are still empty
 * (a city, photos), never change what the host set. A listing removed from Airbnb leaves its property here.
 */
class AirbnbProperties {
  readonly stats = { "listings added": 0, "listings completed": 0, "listings skipped": 0 };
  private links: Map<string, string> | null = null;

  constructor(private readonly ctx: ProviderContext) {}

  get changed() {
    return this.stats["listings added"] + this.stats["listings completed"] > 0;
  }

  /** The property already made for an Airbnb listing number, if any (nothing is created). */
  async known(listingId: string): Promise<string | null> {
    this.links ??= await linkedProperties(this.ctx.userId, AIRBNB_SOURCE);
    return this.links.get(listingId) ?? null;
  }

  /** The property for an Airbnb listing number: created when new, gaps filled when known. */
  async forListing(listingId: string, fields: AirbnbPropertyFields): Promise<string> {
    this.links ??= await linkedProperties(this.ctx.userId, AIRBNB_SOURCE);
    const known = this.links.get(listingId);
    if (known) {
      const hasDetails = !!(fields.city || fields.country || fields.photos?.length); // a booking only knows the name
      if (hasDetails && (await this.fillGaps(known, fields))) this.stats["listings completed"]++;
      return known;
    }
    const { propertyId } = await importListing(this.ctx.userId, AIRBNB_SOURCE, this.ctx.connectionId, { externalId: listingId, fields });
    this.links.set(listingId, propertyId);
    this.stats["listings added"]++;
    return propertyId;
  }

  /** Every listing on the host's Listings page. A listing Airbnb's data can't place is logged, not fatal. */
  async saveAll(listings: AirbnbListing[]) {
    for (const l of listings) {
      try {
        await this.forListing(l.id, toPropertyFields(l));
      } catch (e: any) {
        this.stats["listings skipped"]++;
        await this.ctx.log("warn", "listing.skipped", `Airbnb listing ${l.id} (${l.name}) not imported: ${e?.message ?? e}`);
      }
    }
  }

  /** Sets the fields the property doesn't have yet; true when something was added. */
  private async fillGaps(propertyId: string, fields: AirbnbPropertyFields): Promise<boolean> {
    const current = await getProperty(this.ctx.userId, propertyId);
    const gaps: Partial<AirbnbPropertyFields> = {};
    if (!current.city && fields.city) gaps.city = fields.city;
    if (!current.country && fields.country) gaps.country = fields.country;
    if (!current.photos?.length && fields.photos?.length) gaps.photos = fields.photos;
    if (!Object.keys(gaps).length) return false;
    await updateProperty(this.ctx.userId, propertyId, gaps);
    return true;
  }
}

/**
 * The host's Listings page, every page of it: Airbnb loads 24 at a time and more as the page is scrolled (or a "Show
 * more" button pressed), so it is scrolled until no new listing appears. [] when the account has no Listings page.
 */
async function readListings(page: Page): Promise<AirbnbListing[]> {
  const opened = await readPage(page, AIRBNB.listingsPath);
  if (!opened.reached) return [];
  const found = new Map(parseAirbnbData(opened.bodies).listings.map((l) => [l.id, l]));
  // One listener for every scroll, so a slow answer to one scroll still counts when it lands during the next; and a
  // slow answer would look like the end of the list, so it ends only after two tries in a row bring nothing new.
  const add = (bodies: unknown[]) => {
    for (const l of parseAirbnbData(bodies).listings) if (!found.has(l.id)) found.set(l.id, l);
  };
  add(await collectData(page, async (soFar) => {
    for (let i = 0, emptyTries = 0; i < MAX_LISTING_PAGES && emptyTries < 2; i++) {
      const before = found.size;
      await loadMore(page);
      add(soFar);
      emptyTries = found.size > before ? 0 : emptyTries + 1;
    }
  }));
  return [...found.values()];
}

// ── Bookings ─────────────────────────────────────────────────────────────────────────

/** Saves Airbnb reservations for one run, each once, on the property of their listing. */
class AirbnbBookings {
  readonly stats = { "bookings added": 0, "bookings changed": 0, "bookings skipped": 0 };
  private saved = new Map<string, string>();

  constructor(private readonly ctx: ProviderContext, private readonly properties: AirbnbProperties) {}

  get changed() {
    return this.stats["bookings added"] + this.stats["bookings changed"] > 0;
  }

  /** Our reservation id for a confirmation code: saved in this run, or from an earlier one. */
  async idFor(code: string | null): Promise<string | null> {
    if (!code) return null;
    return this.saved.get(code) ?? reservationIdFor(this.ctx.userId, AIRBNB_SOURCE, code);
  }

  async save(r: AirbnbReservation): Promise<string | null> {
    if (this.saved.has(r.code)) return this.saved.get(r.code)!;
    const mapped = toReservationImport(r);
    if (!mapped) {
      this.stats["bookings skipped"]++;
      await this.ctx.log("warn", "reservation.skipped", `Airbnb booking ${r.code} not imported: Airbnb didn't say which listing it is for`);
      return null;
    }
    try {
      const propertyId = await this.properties.forListing(mapped.listing.externalId, { name: mapped.listing.name });
      const { id, change } = await importReservation(this.ctx.userId, AIRBNB_SOURCE, this.ctx.connectionId, propertyId, mapped.externalId, mapped.input);
      if (change === "created") this.stats["bookings added"]++;
      else if (change !== "unchanged") this.stats["bookings changed"]++;
      this.saved.set(r.code, id);
      return id;
    } catch (e: any) {
      this.stats["bookings skipped"]++;
      await this.ctx.log("warn", "reservation.skipped", `Airbnb booking ${r.code} not imported: ${e?.message ?? e}`);
      return null;
    }
  }
}

// ── Conversations ────────────────────────────────────────────────────────────────────

async function syncConversations(ctx: ProviderContext, page: Page, inbox: InboxRead,
  { bookings, properties }: { bookings: AirbnbBookings; properties: AirbnbProperties }, o: { since: Date; answer: boolean }) {
  const due = inbox.data.threads
    .filter((t) => !t.lastMessageAt || t.lastMessageAt >= o.since)
    .sort((a, b) => (b.lastMessageAt?.getTime() ?? 0) - (a.lastMessageAt?.getTime() ?? 0))
    .slice(0, MAX_THREADS_PER_SYNC);
  let stored = 0;
  for (const listed of due) {
    const detail = parseAirbnbData((await readPage(page, `${inbox.path}/${encodeURIComponent(listed.id)}`)).bodies);
    const me = detail.me ?? inbox.data.me;
    const thread = detail.threads.find((t) => t.id === listed.id) ?? listed;
    // The booking first, so the messages (and the AI) are tied to it.
    for (const r of detail.reservations) await bookings.save(r);
    const reservationId = await bookings.idFor(thread.reservationCode ?? listed.reservationCode);
    const guestName = counterpartName(thread, me) ?? counterpartName(listed, me);
    // Without a booking yet (an inquiry), the listing still says which property it is, and Airbnb's summary what trip.
    const listingId = thread.listingId ?? listed.listingId;
    const about = {
      propertyId: reservationId || !listingId ? null : await properties.known(listingId),
      trip: reservationId ? null : detail.trip ?? summaryOnly(thread.summary ?? listed.summary),
    };
    const messages = detail.messages
      .filter((m) => (m.threadId ?? listed.id) === listed.id && (!m.at || m.at >= o.since))
      .sort((a, b) => (a.at?.getTime() ?? 0) - (b.at?.getTime() ?? 0));
    for (const m of messages) {
      try {
        if (await storeMessage(ctx, listed.id, m, { me, guestName, reservationId, ...about, answer: o.answer })) stored++;
      } catch (e: any) {
        await ctx.log("warn", "message.skipped", `Airbnb message ${m.id} not stored: ${e?.message ?? e}`);
      }
    }
  }
  return { threads: due.length, stored };
}

/** A trip known only from the inbox's one-line summary (the thread page's panel didn't load). */
const summaryOnly = (summary: string | null): AirbnbTrip | null => (summary ? { summary, checkIn: null, checkOut: null } : null);

async function storeMessage(ctx: ProviderContext, threadId: string, m: AirbnbMessage,
  o: { me: string | null; guestName: string | null; reservationId: string | null; propertyId: string | null; trip: AirbnbTrip | null; answer: boolean }): Promise<boolean> {
  const threadKey = threadKeyOf(AIRBNB_SOURCE, ctx.connectionId, threadId);
  const outbound = !!o.me && m.senderId === o.me;
  // A reply sent from the app whose Airbnb id wasn't caught when sending: the same text is already in the thread.
  if (outbound && (await alreadySent(ctx.userId, threadKey, m.body))) return false;
  // A staff message normally hands the conversation to people (the AI stops). A message the host wrote on Airbnb
  // itself (often an automated or scheduled one) is only a record here: it keeps the conversation with whoever had it.
  const handledBefore = outbound ? await handledBy(ctx.userId, threadKey) : null;
  const fresh = m.at ? Date.now() - m.at.getTime() < AUTO_REPLY_MAX_AGE_MS : true;
  const r = await recordGuestMessage({
    userId: ctx.userId, provider: AIRBNB_SOURCE, connectionId: ctx.connectionId, pmsConversationId: threadId, pmsMessageId: m.id,
    direction: outbound ? "outbound" : "inbound", body: m.body, at: m.at ?? undefined,
    guestName: o.guestName, reservationId: o.reservationId, propertyId: o.propertyId, trip: o.trip, allowAutoReply: o.answer && fresh,
  });
  if (outbound && r.isNew && handledBefore !== "human") {
    await pool.query(`UPDATE conversations SET handled_by = 'ai' WHERE id = $1 AND handled_by = 'human'`, [r.conversationId]);
  }
  return r.isNew;
}

async function handledBy(userId: string, threadKey: string): Promise<string | null> {
  const { rows } = await pool.query(`SELECT handled_by FROM conversations WHERE user_id = $1 AND channel = 'pms' AND source_id = $2`, [userId, threadKey]);
  return rows[0]?.handled_by ?? null;
}

/**
 * Whether the app itself sent this text in the thread lately (the reply whose Airbnb id wasn't caught when sending).
 * Compared with spaces and line breaks evened out: Airbnb stores a sent text its own way (a blank line between
 * paragraphs came back as two).
 */
async function alreadySent(userId: string, threadKey: string, body: string): Promise<boolean> {
  const { rows } = await pool.query(
    `SELECT 1 FROM conversation_messages m JOIN conversations c ON c.id = m.conversation_id
     WHERE c.user_id = $1 AND c.channel = 'pms' AND c.source_id = $2 AND m.direction = 'outbound'
       AND regexp_replace(btrim(m.body), '\\s+', ' ', 'g') = regexp_replace(btrim($3), '\\s+', ' ', 'g')
       AND m.occurred_at > now() - interval '2 days' LIMIT 1`,
    [userId, threadKey, body]);
  return rows.length > 0;
}

// ── Sending ──────────────────────────────────────────────────────────────────────────

/**
 * Types a reply into the Airbnb thread and sends it. Returns Airbnb's id and time for the message when its answer
 * shows them (the time on Airbnb's clock, like the guest's messages), else a placeholder id and no time.
 */
export async function sendAirbnbReply(page: Page, inbox: AirbnbInbox, threadId: string, text: string): Promise<PmsSent> {
  const path = inbox === "guest" ? AIRBNB.guestInboxPath : AIRBNB.hostInboxPath;
  await openAndSettle(page, `${path}/${encodeURIComponent(threadId)}`);
  const box = page.locator(AIRBNB.composerSelector).first();
  await box.waitFor({ state: "visible", timeout: 20_000 }).catch(() => {
    throw new Error("Airbnb's message box did not appear in this conversation");
  });
  // Compared with spaces and line breaks evened out (an editable box may show line breaks its own way).
  const even = (s: string) => s.replace(/\s+/g, " ").trim();
  const typed = even(text);
  const boxText = async () => even(await box.inputValue().catch(() => box.innerText().catch(() => "")));
  await box.click();
  // As typed text (input events the page listens to), in a textarea or Airbnb's editable box alike.
  await page.keyboard.insertText(text);
  if ((await boxText()) !== typed) await box.fill(text);
  if ((await boxText()) !== typed) throw new Error("The reply could not be typed into Airbnb's message box");
  const bodies = await collectData(page, async () => {
    const button = page.locator(AIRBNB.sendButtonSelector).first();
    if (await button.isEnabled({ timeout: 3_000 }).catch(() => false)) await button.click();
    else await box.press("Enter");
    // Airbnb answers the send with the new message (and the box empties).
    await page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname.startsWith("/api/"), { timeout: 20_000 }).catch(() => {});
    await page.waitForTimeout(1_000);
  });
  const sent = parseAirbnbData(bodies).messages.filter((m) => m.body === text.trim()).at(-1);
  if (sent) return { id: sent.id, at: sent.at };
  if ((await boxText()) === typed) throw new Error("Airbnb did not accept the message (it is still in the message box)");
  return { id: `sent-${Date.now()}`, at: null };
}
