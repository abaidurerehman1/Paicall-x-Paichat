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
- **Scope:** this connection verifies and renews the manual Airbnb session only. It does **not** import reservations or guest messages and does **not** send replies. Hostaway (or an iCal calendar) remains the source for Airbnb-labeled bookings and messages.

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

`BROWSER_TEST_PROVIDER_URL` (outside production only) registers a fake browser-session provider. `tests/e2e/browser-session-e2e.mjs` uses a local fake website to cover the live window, host fence, encrypted session storage, session checks, check failures, renewed-cookie preservation, signed-out/verification reasons, reconnect, cancel and disconnect. Real Airbnb is never opened. Airbnb page classification and check-error handling also have unit tests in `server/tests/browser-session.test.ts`.
