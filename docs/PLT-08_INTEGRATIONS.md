# PLT-08 — Integrations hub

One framework for connecting outside services (Google, Microsoft, Meta, PMS, accounting, CRMs). Each provider is **one adapter file**.

## For users

**Integrations** (sidebar → System) lists every provider:
- **Connect** takes you to the provider's login and back.
- **Healthy** (green) or **Needs attention** (red, with the reason and a **Reconnect** button).
- The connected account, connected / last sync / next sync times.
- **Sync now**, **Logs** and **Disconnect** (revokes access at the provider and stops syncing).

When a connection breaks, the owner gets one notification ("Google Calendar needs attention").

## For the platform admin

**Admin → Integrations** has one card per provider. It shows the **redirect URI** to register at the provider, and fields for the Client ID and Client secret (stored encrypted, never shown back), plus "Available to accounts". Credentials can also come from env vars; admin settings win.

### Google Calendar setup

1. https://console.cloud.google.com → create or select a project.
2. APIs & Services → Library → enable **Google Calendar API**.
3. APIs & Services → OAuth consent screen → External. Add the scope `.../auth/calendar.readonly`, and add your Google account as a test user while the app is in testing.
4. Credentials → Create credentials → OAuth client ID → **Web application** → Authorized redirect URI = the redirect URI shown in Admin → Integrations (`<APP_URL>/api/integrations/oauth/callback`).
5. Paste the Client ID and Client secret into Admin → Integrations → Google Calendar → Save.

Google only accepts `https://` redirect URIs, except for `http://localhost`. The server therefore needs its domain with HTTPS before Google can be connected there.

## Browser-session providers (Airbnb)

Airbnb is **not** an API integration. After a platform admin switches it on, the owner signs in manually in a fenced live browser window on airbnb.com; only the signed-in browser state (cookies/local storage) is stored encrypted as the connection. The window stays on Airbnb's own hosts, nothing types or clicks for the owner, and no proxy is configured for Airbnb.

- A check every six hours opens Airbnb's account-settings page. `signed_in` requires a non-error response on that page **and** a known signed-in-only marker; an arbitrary Airbnb URL, 404/500 page or missing marker is not accepted. The positive marker selector is centralized in `AIRBNB.signedInSelector` and should be updated there if Airbnb changes its markup.
- Signed out or "confirm it's you" → **Needs attention** with a reconnect instruction. Timeouts, network errors and failed checks are retried with backoff and are not reported as signed out.
- Airbnb's own **access quota** message ("You have reached your Airbnb access quota…") → **Needs attention** with that reason, one owner notification, and scheduled retries paused (`next_sync_at` cleared). This is treated as an Airbnb-side restriction, never something to route around: reconnect only after Airbnb lifts the limit. No proxy or sign-in automation is used, and the sync never tries to get around this limit.
- **Messages (decided by the business owner, 26 Nov 2026, accepting Airbnb's terms risk):** every `AIRBNB_SYNC_MINUTES` (default 5) the sync runs the session check, then opens the Airbnb inbox in the stored session. Conversations with new messages are opened, and their messages go to the Inbox as `pms` conversations (`holiday-homes/guest-messages.ts`): the first sync imports 2 days without answering, and later guest messages younger than 6 hours are answered by the AI under the usual rules (handover, concierge, approval mode). Replies from the Inbox or the AI are typed into the Airbnb thread and sent. Messages the host writes on Airbnb itself are imported as outgoing and do **not** take the conversation away from the AI. The host inbox is used, or the guest inbox for a guest-only account (whichever has conversations). Confirmed on a real host thread (26 Nov 2026): the guest's name, the listing (so an **inquiry**, which has no booking, is still tied to its property), and the trip shown beside it (Airbnb's words and its dates). For an inquiry the AI is told today's date at the property, the trip, and whether those nights are free in this app's calendar (bookings and blocks; nights blocked only on Airbnb are unknown, so free means "looks available, Airbnb confirms"). Privacy (every guest conversation, `holiday-homes/access-window.ts`): the street address, check-in instructions, Wi-Fi, emergency contacts and access details reach the AI, issue triage and the concierge only for a confirmed stay within the share-access days before check-in; everyone else (an inquiry, a pending booking, a stay further away) gets the public listing facts and "sent to confirmed guests close to check-in". The AI always also gets fixed privacy rules: no personal details of the owner, team, staff or other guests, nothing about other guests' bookings. Replies are typed into Airbnb's editable message box and sent with its Send button only (not "Send quick reply"); a reply whose Airbnb id isn't caught is recognised on import even though Airbnb stores its line breaks differently.
- **Live (within seconds):** `providers/airbnb-live.ts` keeps one Airbnb inbox page open per working Airbnb connection (once its first sync found the inbox), as a host's open inbox tab. When the data that page receives (its own refreshes, or socket updates) shows a new message, `integrations/sync.ts` `syncSoon` makes the sync run at once; a request that arrives while that connection's sync is running runs it once more afterwards. The page is reloaded every `AIRBNB_WATCH_REFRESH_SECONDS` (default 60) and its renewed cookies are kept; a page sent anywhere but the inbox (signed out, a check, a quota) closes and asks for a sync, whose session check tells the owner. `AIRBNB_LIVE_WATCH=false` switches it off; `AIRBNB_WATCH_MAX` (default 10) caps the open pages per server. The regular sync stays as the safety net.
- **Listings → Properties (confirmed against a real host account, 26 Nov 2026):** with the host lists (every 30 minutes, first and full syncs; not for a guest-only account) the Listings page (`/hosting/listings`, Airbnb's `UnifiedListOfListingsQuery`, 24 a page) is read in full: it is scrolled, or "Show more" pressed, until no new listing appears. Every stay listing, also one still being set up or unlisted, becomes a property once (keyed by Airbnb's listing number, the same one its bookings name) with its name (the host's nickname first), city, country (ISO code from Airbnb's "City, Country") and photos (https only, up to 30). Afterwards the property is the host's: later syncs only fill fields that are still empty and never rename or change it; a listing removed on Airbnb leaves its property. Experiences and services are not properties. An account with listings counts as a host, so its reservation lists are read even before any guest has written.
- **Bookings (host accounts):** at most every 30 minutes (and on the first or a full sync) the host's reservation lists (upcoming, currently hosting, cancelled) are read, and each conversation's own booking is read with it on every sync. Bookings go to Reservations through the shared PMS import (`holiday-homes/pms-import.ts`: double-booking check, change events), keyed by Airbnb's confirmation code, with guest name, party size, dates, status and payout. Each Airbnb listing becomes a property once; after that the property is the host's (later syncs don't rename or change it). A conversation's messages are tied to its booking, so the AI answers with the guest's stay and property in mind. Statuses Airbnb doesn't name clearly count as pending. A booking removed from Airbnb's lists without a cancelled status is not changed here.
- **Code layout:** `providers/airbnb-session.ts` (the provider), `airbnb-site.ts` (Airbnb's addresses, the signed-in check, reading pages), `airbnb-data.ts` (reading Airbnb's JSON: threads, messages, people and bookings by type name or telltale fields, wherever they appear), `airbnb-sync.ts` (the sync and sending). Built and tested against a fake Airbnb site (`tests/e2e/airbnb-sync-e2e.mjs`); the data shapes and the reservation list addresses are still to be confirmed against a real host account.
- **Signing in locally:** outside production on a machine with a screen, Connect opens a real Chrome window (`browser/desktop-login.ts`, `BROWSER_LOGIN_MODE=desktop|live`), because Airbnb refused sign-in in the streamed window. Servers use the streamed window.
- **Visible Chrome on a server (Xvfb):** with `BROWSER_HEADLESS=false` Chrome runs as a normal window instead of hidden mode; on a Linux server it needs a virtual screen. Setup (done on the live server 26 Nov 2026):
  1. `sudo apt-get install -y xvfb`
  2. `/etc/systemd/system/xvfb-paicall.service` runs `/usr/bin/Xvfb :99 -screen 0 1920x1080x24 -nolisten tcp` as the app user (`Restart=always`), enabled.
  3. Drop-in `/etc/systemd/system/paicall-merged.service.d/xvfb.conf`: `Wants=` + `After=xvfb-paicall.service` and `Environment=DISPLAY=:99`. Wants, not Requires, so the app keeps running if the screen stops.
  4. `.env`: `BROWSER_HEADLESS=false`; `systemctl daemon-reload` and restart the app.

  Without a screen (no `DISPLAY` on Linux) Chrome runs hidden and the log says why once (`chrome.ts` `runHidden`), so a missing Xvfb never stops the integrations. The owner still signs in through the streamed window in the app. This is not a way around Airbnb's checks: Airbnb can still tell the browser is automated.
- **A proxy per client (Admin → Integrations → Connection addresses):** the platform admin keeps a pool of proxies (`browser_proxies`, `server/integrations/browser/proxy-pool.ts`; dedicated static residential / ISP proxies, one per client account). Each client gets one per browser-session provider and keeps it for good, also after disconnecting, so Airbnb always sees that account at one address. Their first sign-in takes a free one, in their country first (billing country, else where most of their properties are; one whose last check passed first); the admin can also assign one by the client's email, free it, or remove a free one (an assigned proxy can't be removed). The sign-in window, syncs, replies and the live inbox page of that client all go through it, with its username and password (stored encrypted, never sent back); nothing bypasses it. **Check** opens `PROXY_IP_CHECK_URL` (default api.ipify.org) through it in Chrome and shows the address the world sees. While the pool has proxies but none is free, a new client can't connect ("No connection address is free…") instead of going direct; with an empty pool the platform setting below applies. Addresses are taken as `host:port`, `host:port:username:password` or `http://user:pass@host:port` (SOCKS5 only without a password: Chrome can't sign in to one). Tested end to end with a fake proxy (`tests/e2e/browser-proxy-e2e.mjs`).
- **The platform's own proxy (`AIRBNB_PROXY`), for clients without one from the pool:** unset = direct. Set, every Airbnb page goes through that one proxy: the sign-in window, the sync, replies and the live inbox page (not the local real-Chrome sign-in). Always the same one, because Airbnb distrusts a session whose address keeps changing. Values: a proxy provider's address (`host:port:username:password`, e.g. a dedicated UAE ISP proxy), or `tunnel`: a computer's own internet (a home connection, which Airbnb sees as a normal user) through an SSH tunnel that computer opens to the server, `ssh -N -R 1080 -p 2201 <user>@<server>`. That opens a SOCKS proxy on the server's own `127.0.0.1:1080` (`PROXY_TUNNEL_PORT`); sshd keeps it local to the server. The tunnel exists only while that computer is on and connected, so it is checked with a SOCKS greeting before Airbnb is used (an open port alone isn't proof: sshd keeps the port for a while after the computer has gone). While it is down, syncing pauses without counting as failures (one log line, "Syncing is paused…", and one when it resumes; the next run catches up), no live inbox page stays open, the sign-in window says to start the tunnel, and an Inbox reply fails with that reason. An address that can't be read fails the sync loudly instead of going direct. Data-centre proxies don't help with Airbnb; only a residential or ISP one does.
- **Live servers:** Airbnb blocks automated sign-ins and may block data-centre traffic. Hostaway remains the reliable route for client accounts.

## How it works

| Part | Where |
|---|---|
| Adapter contract | `server/integrations/types.ts` (`IntegrationProvider`) |
| Providers | `server/integrations/providers/*.ts`, listed in `registry.ts` |
| OAuth2 + PKCE (S256), single-use 10-minute `state` | `service.ts` `startConnect` / `handleCallback` |
| Tokens encrypted at rest (AES-256-GCM, `INTEGRATIONS_ENCRYPTION_KEY` or `JWT_SECRET`) | `crypto.ts` |
| Refresh 10 minutes before expiry (scheduler), on use within 5 minutes, and once on a 401; one refresh at a time per connection | `service.ts` `getAccessToken`, `sync.ts` |
| Health: red + owner notification on revoked access, invalid refresh token, or 5 failed syncs in a row | `service.ts` `markBroken` |
| Sync: full the first time, then incremental with the adapter's cursor. Backoff 2, 4, 8 … 60 min. Runs on BullMQ when `ENABLE_BULLMQ=true` + Redis, else in-process. Safe with several app instances (claims use `FOR UPDATE SKIP LOCKED`) | `sync.ts`, `service.ts` `runSync` |
| Webhooks `POST /api/integrations/webhooks/<provider>`, verified by the adapter | `routes.ts` |
| Disconnect: revoke at the provider, delete tokens, stop scheduling, remove queued jobs | `service.ts` `disconnect`, `sync.ts` `cancelSyncJobs` |

Tables: `integrations` (admin OAuth app per provider), `integration_connections`, `integration_oauth_states`, `integration_logs` (migration `0005`).

## Adding a provider (one file)

```ts
// server/integrations/providers/microsoft-calendar.ts
import type { IntegrationProvider } from "../types";

export const microsoftCalendar: IntegrationProvider = {
  id: "microsoft_calendar",
  name: "Outlook Calendar",
  description: "…",
  category: "calendar",
  oauth: {
    authorizeUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
    tokenUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
    scopes: ["offline_access", "Calendars.Read", "User.Read"],
    clientIdEnv: "MS_OAUTH_CLIENT_ID",
    clientSecretEnv: "MS_OAUTH_CLIENT_SECRET",
  },
  async getAccountInfo(ctx) {
    const me = await (await ctx.authorizedFetch("https://graph.microsoft.com/v1.0/me")).json();
    return { externalAccountId: me.id, label: me.mail || me.userPrincipalName };
  },
  async sync(ctx, mode, cursor) {
    // read with ctx.authorizedFetch, return { cursor, stats }
    // throw ConnectionBrokenError when access is gone; any other error is retried with backoff
    return { cursor, stats: { events: 0 } };
  },
};
```

Then add it to the `providers` list in `registry.ts`. Everything else is shared: the UI, admin settings, OAuth, encryption, refresh, health, scheduling, logs and revoke.

## Testing

`INTEGRATIONS_TEST_PROVIDER_URL` (outside production only) registers a test provider against a fake OAuth server. The end-to-end run covered connect, PKCE, single-use state, encryption, scheduled sync, refresh before expiry, webhooks, a broken connection with its notification, reconnect, isolation, revoke on disconnect and the admin settings: 35 / 35. Encryption and PKCE have unit tests in `server/tests/integrations-crypto.test.ts`.

`BROWSER_TEST_PROVIDER_URL` (outside production only) registers a fake browser-session provider. `tests/e2e/browser-session-e2e.mjs` uses a local fake website to cover the live window, host fence, encrypted session storage, session checks, check failures, quota hard-stop/paused retries, renewed-cookie preservation, signed-out/verification reasons, reconnect, cancel and disconnect. Real Airbnb is never opened. Airbnb page classification (including the access-quota state) and check-error handling also have unit tests in `server/tests/browser-session.test.ts`.
