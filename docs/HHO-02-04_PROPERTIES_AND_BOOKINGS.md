# HHO-02 / HHO-03 / HHO-04 — Properties, bookings, Hostaway and iCal

Module: **Holiday homes** (`holiday_homes`, now live). Pages: `/app/properties`, `/app/properties/:id`, `/app/reservations`.
API: `/api/holiday-homes` (see the header of `server/holiday-homes/routes.ts`).

## HHO-02 — Properties and bookings

| Piece | Where |
|---|---|
| Tables | `property_owners`, `properties`, `property_external_links`, `reservations`, `property_ical_feeds` (migration `0024`). Guests and owners are linked to unified contacts by triggers (migration `0025`). |
| Properties | `server/holiday-homes/properties.ts`: create/update with validation, status, archive. Door/lockbox codes and the Wi-Fi password are encrypted (`integrations/crypto`). Lists never send them; the property page does. |
| Owners | Same file: fee type (percentage / fixed per booking / fixed per month), value, basis (gross / net). |
| Reservations | `server/holiday-homes/reservations.ts`: **one write path for every source** (manual, Hostaway, iCal). |
| Double bookings | Two active guest bookings of one property that overlap are flagged on both (`conflict_with_id`) and the owner gets one notification. Blocks are left out (channels mirror each other's bookings as blocked nights). Cancelling clears the flag. |
| Change events | `reservationEvents` emits `{ userId, reservationId, propertyId, change: created/updated/cancelled }` after every change. **Cleaning tasks (HHO-15 / OPS-01) subscribe here** to create or remove their tasks. |
| Occupancy status | Every 5 minutes (`jobs.ts`): `occupied` from check-in time on arrival day until check-out time on departure day (property time zone), then `vacant_dirty`. Statuses set by hand (blocked, maintenance, cleaning) are left alone. |
| Guest-AI knowledge | `propertyKnowledge()` turns the property into text for the AI; access codes only when allowed. Preview: "What the AI knows" on the property page. |
| Linkable entity | `GET /api/holiday-homes/property-options?ids=…` → `{ type: "property", id, label, status }` for tasks, tickets and expenses (OPS-01, HHO-08, FIN-01) to pick and show a property. |

Manual reservations are edited here. Synced ones (Hostaway, iCal) answer 409 and change at their source.

## HHO-03 — Hostaway

| Piece | Where |
|---|---|
| Adapter | `server/integrations/providers/hostaway.ts` (+ mapping in `hostaway-map.ts`, unit-tested). |
| Connect | The owner enters **Account ID + API key** (Hostaway → Settings → Hostaway API) in Integrations. No platform OAuth app is needed. |
| Framework change (PLT-08) | Providers can now use `credentials` instead of `oauth`: fields stored encrypted and exchanged again when the token expires; `onConnected` / `onDisconnect` hooks. New route `POST /api/integrations/:provider/connect-credentials`. `service.ts` now uses `utcQuery` throughout. |
| Sync (every 5 min) | Listings → properties (first sync creates them; later syncs update fields the PMS has and never wipe what the host added). Reservations from 2 days ago onward, cancellations included → reservations. Recent guest messages → inbox. |
| Live updates | On connect a Hostaway unified webhook is registered (`/api/integrations/webhooks/hostaway`) with HTTP Basic credentials derived per connection. `reservation.created/updated` and `message.received` are applied at once. Disconnect removes it and revokes the token. |
| Guest messages | `server/holiday-homes/guest-messages.ts`. Each Hostaway conversation is one inbox thread on the new channel **`pms`** ("Booking guest"). Staff reply from the inbox; it goes back through Hostaway, so the guest sees it on Airbnb / Booking.com. |
| AI replies | Properties → Guest messages: switch on, choose the chatbot, and choose when codes may be shared (default 1 day before check-in). The AI gets the booking and the property (`runChat` `extraContext`). CHT-04 handover rules apply; a thread handled by staff is never answered by the AI. Messages older than 30 minutes when first seen are stored but not answered. |

**To confirm against a live Hostaway account** (field names follow the public API v1 docs; any difference is a one-line fix in `hostaway-map.ts`): the webhook payload shape (`{ event, data }`), conversation-list fields (`messageReceivedOn`), and message time zone (treated as UTC).

Env: `HOSTAWAY_API_BASE_URL` (tests only; default `https://api.hostaway.com`). `PMS_AI_DEBOUNCE_MS` (default 1500).

## HHO-04 — iCal backup

| Piece | Where |
|---|---|
| Links | Property page → "Calendar links (iCal)". One link per channel (Airbnb, Booking.com, Vrbo, other). The link is encrypted (it holds a secret token); the page shows a masked hint. |
| Reading | `server/holiday-homes/ical.ts`. Read when added, then every 15 minutes (a failing link: hourly). Public web addresses only (SSRF guard), 5 MB limit, 20 s timeout, 3 redirects. |
| Parsing | Own RFC 5545 reader (folded lines, DATE and DATE-TIME, missing DTEND = one night, `STATUS:CANCELLED`). Airbnb "Reserved" = booking, "Not available / Blocked / Closed" = block. Airbnb's reservation code is kept as a note. |
| Cancellations | An event that leaves the feed is cancelled (past stays excepted), which clears double-booking flags and emits `cancelled` for cleaning tasks. Removing a link cancels its upcoming bookings. |
| Errors | Shown on the link: "no longer works (it may have been reset on the channel)", "not an iCal calendar", timeouts. |

iCal carries dates only (no guest name, email or price).

## Airbnb browser-session connection (PLT-08)

The Airbnb integration listed in **Integrations** is a manual browser sign-in, not a data source. It lets the owner connect their Airbnb host account in a fenced window and periodically checks that the session still works. It does **not** import Airbnb reservations or guest messages into this module and does **not** send replies. Airbnb-labeled bookings and messages here come from Hostaway; the iCal feed is the fallback for dates when no PMS is connected.

## Tests

- Unit: `server/tests/holiday-homes.test.ts` (iCal reader, Hostaway mapping, settings): 8 tests. Airbnb page-state and session-check failures: `server/tests/browser-session.test.ts`.
- Browser sessions end to end: `tests/e2e/browser-session-e2e.mjs` uses a local fake site (never Airbnb) to cover the live sign-in window, fence, encrypted session storage, checks, check failures, renewed-cookie preservation, signed-out/verification handling, reconnect, cancel and disconnect.
- A fake Hostaway + iCal + OpenAI end-to-end suite is **not present in this snapshot**; earlier docs claiming 85 such checks are stale. Service: occupancy status and change events, 7 checks. Browser: 17 checks (property form, iCal, calendar, conflict, AI settings, Hostaway dialog, phone width).
