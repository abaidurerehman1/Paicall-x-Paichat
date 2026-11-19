/**
 * HHO-04: iCal links (Airbnb, Booking.com, Vrbo …) as a backup source of bookings, for
 * properties not connected through a PMS. Each link is polled every 15 minutes:
 *   - every event becomes a reservation (source "ical", matched on the event UID);
 *   - an event that is no longer in the feed is a cancellation (reservationEvents → cleaning tasks);
 *   - an overlap with another booking of the property is flagged as a possible double booking.
 * iCal carries dates only (no guest name, email or price); a PMS connection (HHO-03) gives the rest.
 */
import { z } from "zod";
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { decrypt, encrypt } from "../integrations/crypto";
import { assertPublicUrl } from "../automations/actions";
import { HolidayHomesError } from "./properties";
import { cancelMissingExternal, upsertExternalReservation } from "./reservations";

export const POLL_MINUTES = 15;
const MAX_BYTES = 5 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 20_000;
const MAX_REDIRECTS = 3;
const RETRY_FAILED_MINUTES = 60;

export type IcalEvent = { uid: string; start: string; end: string; summary: string; description: string; cancelled: boolean };

// ── Parser ────────────────────────────────────────────────────────────────────────────

function unescapeText(v: string) {
  return v.replace(/\\n/gi, "\n").replace(/\\([,;\\])/g, "$1");
}

/** YYYYMMDD or YYYYMMDDTHHMMSS(Z) → YYYY-MM-DD (the calendar date as written). */
function icalDate(v: string): string | null {
  const m = /^(\d{4})(\d{2})(\d{2})/.exec(v.trim());
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

function addDays(date: string, days: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Minimal RFC 5545 reader for booking feeds: unfolds lines, reads VEVENTs (UID, DTSTART, DTEND,
 * SUMMARY, DESCRIPTION, STATUS). Events without a UID or start date are skipped.
 */
export function parseIcal(body: string): IcalEvent[] {
  const lines = body.replace(/\r\n|\r/g, "\n").replace(/\n[ \t]/g, "").split("\n");
  const events: IcalEvent[] = [];
  let cur: Record<string, string> | null = null;
  for (const line of lines) {
    if (line === "BEGIN:VEVENT") { cur = {}; continue; }
    if (line === "END:VEVENT") {
      if (cur) {
        const start = icalDate(cur.DTSTART ?? "");
        let end = icalDate(cur.DTEND ?? "");
        if (start && cur.UID) {
          if (!end || end <= start) end = addDays(start, 1);
          events.push({
            uid: cur.UID.trim(), start, end,
            summary: unescapeText(cur.SUMMARY ?? "").trim(), description: unescapeText(cur.DESCRIPTION ?? "").trim(),
            cancelled: (cur.STATUS ?? "").trim().toUpperCase() === "CANCELLED",
          });
        }
      }
      cur = null;
      continue;
    }
    if (!cur) continue;
    const colon = line.indexOf(":");
    if (colon < 1) continue;
    const name = line.slice(0, colon).split(";")[0].toUpperCase();
    if (!(name in cur)) cur[name] = line.slice(colon + 1);
  }
  return events;
}

/**
 * Booking or owner block. Airbnb writes "Reserved" for guest bookings and "Airbnb (Not available)"
 * for blocked nights; other channels mostly write "Not available" / "Blocked" / "Closed" for both,
 * so those are kept as blocks (dates still occupied, no guest stay assumed).
 */
export function eventKind(e: IcalEvent): "booking" | "block" {
  const s = e.summary.toLowerCase();
  if (/not available|unavailable|blocked|closed/.test(s)) return "block";
  return "booking";
}

/** Airbnb puts the reservation link in the description; keep the code as a note for staff. */
export function eventNote(e: IcalEvent): string | null {
  const code = /reservations\/details\/([A-Z0-9]+)/i.exec(e.description)?.[1];
  const last4 = /Last 4 Digits\)?:\s*(\d{4})/i.exec(e.description)?.[1];
  const parts = [code ? `Reservation ${code}` : null, last4 ? `guest phone ends ${last4}` : null].filter(Boolean);
  return parts.length ? parts.join(", ") : null;
}

// ── Feeds ─────────────────────────────────────────────────────────────────────────────

export const ICAL_CHANNELS = ["airbnb", "booking_com", "vrbo", "other"] as const;
export const feedInput = z.object({
  channel: z.enum(ICAL_CHANNELS),
  url: z.string().trim().min(10).max(2000).transform((v) => v.replace(/^webcal:\/\//i, "https://")).pipe(z.string().url("Paste the full iCal link (https://…)")),
});

function urlHint(raw: string) {
  const u = new URL(raw);
  const path = u.pathname.length > 18 ? `${u.pathname.slice(0, 12)}…${u.pathname.slice(-4)}` : u.pathname;
  return `${u.host}${path}`;
}

function feedRow(r: any) {
  return {
    id: r.id, propertyId: r.property_id, channel: r.channel, urlHint: r.url_hint, lastPolledAt: r.last_polled_at,
    lastStatus: r.last_status, lastError: r.last_error, eventCount: r.event_count, nextPollAt: r.next_poll_at, createdAt: r.created_at,
  };
}

export async function listFeeds(userId: string, propertyId: string) {
  const { rows } = await utcQuery(pool, `SELECT * FROM property_ical_feeds WHERE user_id = $1 AND property_id = $2 ORDER BY created_at`, [userId, propertyId]);
  return rows.map(feedRow);
}

/** Adds a link and reads it straight away, so a wrong link shows up while the host is still there. */
export async function addFeed(userId: string, propertyId: string, raw: unknown) {
  const input = feedInput.parse(raw);
  const { rows: p } = await utcQuery(pool, `SELECT 1 FROM properties WHERE id = $1 AND user_id = $2`, [propertyId, userId]);
  if (!p[0]) throw new HolidayHomesError(404, "Property not found");
  try { await assertPublicUrl(input.url); } catch { throw new HolidayHomesError(400, "That link can't be used. Paste the iCal export link from the channel."); }
  const { rows: existing } = await utcQuery(pool, `SELECT url_enc FROM property_ical_feeds WHERE user_id = $1`, [userId]);
  if (existing.some((r: any) => decrypt(r.url_enc) === input.url)) throw new HolidayHomesError(409, "This link is already added");
  const { rows } = await utcQuery(pool,
    `INSERT INTO property_ical_feeds (user_id, property_id, channel, url_enc, url_hint) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [userId, propertyId, input.channel, encrypt(input.url), urlHint(input.url)]);
  await pollFeed(rows[0].id);
  const { rows: out } = await utcQuery(pool, `SELECT * FROM property_ical_feeds WHERE id = $1`, [rows[0].id]);
  return feedRow(out[0]);
}

/** Removing a link also removes the future bookings that came only from it. */
export async function removeFeed(userId: string, feedId: string) {
  const { rows } = await utcQuery(pool, `DELETE FROM property_ical_feeds WHERE id = $1 AND user_id = $2 RETURNING id`, [feedId, userId]);
  if (!rows[0]) throw new HolidayHomesError(404, "iCal link not found");
  const today = new Date().toISOString().slice(0, 10);
  await cancelMissingExternal(userId, "ical", feedId, [], { fromDate: today });
}

export async function refreshFeedNow(userId: string, feedId: string) {
  const { rows } = await utcQuery(pool, `SELECT id FROM property_ical_feeds WHERE id = $1 AND user_id = $2`, [feedId, userId]);
  if (!rows[0]) throw new HolidayHomesError(404, "iCal link not found");
  await pollFeed(feedId);
  const { rows: out } = await utcQuery(pool, `SELECT * FROM property_ical_feeds WHERE id = $1`, [feedId]);
  return feedRow(out[0]);
}

async function fetchIcal(raw: string): Promise<string> {
  let url = raw;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    await assertPublicUrl(url);
    const res = await fetch(url, {
      redirect: "manual", signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: { Accept: "text/calendar, text/plain;q=0.9, */*;q=0.1", "User-Agent": "AtlasAI-Calendar/1.0" },
    });
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      url = new URL(res.headers.get("location")!, url).toString();
      continue;
    }
    if (!res.ok) throw new Error(res.status === 404 || res.status === 410 ? "The link no longer works (it may have been reset on the channel)" : `The channel answered ${res.status}`);
    if (Number(res.headers.get("content-length") ?? 0) > MAX_BYTES) throw new Error("The calendar is too large");
    const reader = res.body?.getReader();
    if (!reader) throw new Error("Empty answer");
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MAX_BYTES) { await reader.cancel(); throw new Error("The calendar is too large"); }
      chunks.push(value);
    }
    const body = Buffer.concat(chunks).toString("utf-8");
    if (!body.includes("BEGIN:VCALENDAR")) throw new Error("That link is not an iCal calendar");
    return body;
  }
  throw new Error("Too many redirects");
}

/** Reads one feed and brings its reservations in step. Never throws: errors are stored on the feed. */
export async function pollFeed(feedId: string): Promise<{ ok: boolean; events?: number; cancelled?: number; error?: string }> {
  const { rows } = await utcQuery(pool, `SELECT f.*, p.archived_at FROM property_ical_feeds f JOIN properties p ON p.id = f.property_id WHERE f.id = $1`, [feedId]);
  const feed = rows[0];
  if (!feed) return { ok: false, error: "not found" };
  try {
    const url = decrypt(feed.url_enc);
    if (!url) throw new Error("The link could not be read; add it again");
    const events = parseIcal(await fetchIcal(url));
    const channel = feed.channel === "other" ? "other" : feed.channel;
    const keep: string[] = [];
    for (const e of events) {
      if (e.cancelled) continue;
      keep.push(e.uid);
      await upsertExternalReservation(feed.user_id, {
        propertyId: feed.property_id, channel, kind: eventKind(e), status: "confirmed",
        checkIn: e.start, checkOut: e.end, notes: eventNote(e),
        source: "ical", sourceRef: feed.id, externalId: `${feed.id}:${e.uid}`,
      } as any);
    }
    // Feeds list current and future stays; past stays dropping out of the feed are not cancellations.
    const today = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    const cancelled = await cancelMissingExternal(feed.user_id, "ical", feed.id, keep.map((uid) => `${feed.id}:${uid}`), { fromDate: today });
    await utcQuery(pool,
      `UPDATE property_ical_feeds SET last_polled_at = now(), last_status = 'ok', last_error = NULL, event_count = $2,
         next_poll_at = now() + make_interval(mins => $3::int) WHERE id = $1`,
      [feed.id, keep.length, POLL_MINUTES]);
    return { ok: true, events: keep.length, cancelled };
  } catch (e: any) {
    const message = e?.name === "TimeoutError" ? "The channel did not answer in time" : String(e?.message ?? e).slice(0, 300);
    // A link that keeps failing is retried hourly instead of every 15 minutes.
    await utcQuery(pool,
      `UPDATE property_ical_feeds SET last_polled_at = now(), last_status = 'failed', last_error = $2,
         next_poll_at = now() + make_interval(mins => CASE WHEN last_status = 'failed' THEN $4::int ELSE $3::int END)
       WHERE id = $1`,
      [feed.id, message, POLL_MINUTES, RETRY_FAILED_MINUTES]);
    return { ok: false, error: message };
  }
}

let poller: NodeJS.Timeout | null = null;
let running = false;

/** Polls due feeds once a minute (each feed every 15 minutes). */
export function startIcalPoller() {
  if (poller) return;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const { rows } = await utcQuery(pool,
        `UPDATE property_ical_feeds SET next_poll_at = now() + interval '10 minutes'
         WHERE id IN (SELECT f.id FROM property_ical_feeds f JOIN properties p ON p.id = f.property_id
                      WHERE f.next_poll_at <= now() AND p.archived_at IS NULL ORDER BY f.next_poll_at LIMIT 25 FOR UPDATE OF f SKIP LOCKED)
         RETURNING id`);
      for (const r of rows) await pollFeed(r.id);
    } catch (e: any) {
      console.error("[iCal] poll failed:", e?.message ?? e);
    } finally {
      running = false;
    }
  };
  setTimeout(tick, 20_000).unref?.();
  poller = setInterval(tick, 60_000);
  poller.unref?.();
}
