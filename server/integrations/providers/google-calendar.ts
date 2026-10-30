/**
 * Google Calendar (read-only): the first real provider on the integrations framework.
 *
 * Admin setup: Google Cloud Console → APIs & Services → enable "Google Calendar API" →
 * Credentials → OAuth client ID (Web application) → Authorized redirect URI:
 * <APP_URL>/api/integrations/oauth/callback. Put the client id / secret in Admin → Integrations
 * (or GOOGLE_OAUTH_CLIENT_ID / GOOGLE_OAUTH_CLIENT_SECRET).
 *
 * Sync: full = events from 30 days ago onward; incremental = changes since the last sync
 * (Google syncToken). A 410 from Google means the token expired: the next run is full.
 */
import { ConnectionBrokenError, type IntegrationProvider } from "../types";

const API = "https://www.googleapis.com/calendar/v3";

async function json(res: Response) {
  const text = await res.text();
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    return { raw: text.slice(0, 300) };
  }
}

export const googleCalendar: IntegrationProvider = {
  id: "google_calendar",
  name: "Google Calendar",
  description: "Read your Google Calendar so agents and scheduling can see busy times and bookings.",
  category: "calendar",
  setupHint: "Google Cloud Console → enable Google Calendar API → OAuth client ID (Web application).",
  oauth: {
    authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenUrl: "https://oauth2.googleapis.com/token",
    revokeUrl: "https://oauth2.googleapis.com/revoke",
    scopes: ["openid", "email", "https://www.googleapis.com/auth/calendar.readonly"],
    // offline + consent: Google only returns a refresh token this way
    authorizeParams: { access_type: "offline", prompt: "consent", include_granted_scopes: "true" },
    clientIdEnv: "GOOGLE_OAUTH_CLIENT_ID",
    clientSecretEnv: "GOOGLE_OAUTH_CLIENT_SECRET",
  },
  syncIntervalMinutes: 15,

  async getAccountInfo(ctx) {
    const res = await ctx.authorizedFetch("https://openidconnect.googleapis.com/v1/userinfo");
    const data = await json(res);
    if (!res.ok || !data.sub) throw new Error(`Google userinfo failed (${res.status})`);
    return { externalAccountId: String(data.sub), label: data.email || "Google account" };
  },

  async sync(ctx, mode, cursor) {
    const syncToken = mode === "incremental" && typeof cursor?.syncToken === "string" ? cursor.syncToken : null;
    let pageToken: string | undefined;
    let events = 0;
    let cancelled = 0;
    let nextSyncToken: string | undefined;
    for (let page = 0; page < 50; page++) {
      const q = new URLSearchParams({ maxResults: "250", singleEvents: "true" });
      if (syncToken) q.set("syncToken", syncToken);
      else q.set("timeMin", new Date(Date.now() - 30 * 86400_000).toISOString());
      if (pageToken) q.set("pageToken", pageToken);
      const res = await ctx.authorizedFetch(`${API}/calendars/primary/events?${q.toString()}`);
      if (res.status === 410) {
        await ctx.log("warn", "sync.reset", "Google asked for a full re-sync (sync token expired)");
        return { cursor: null, stats: { events: 0, cancelled: 0 } }; // next run is full
      }
      const data = await json(res);
      if (res.status === 401 || res.status === 403) {
        throw new ConnectionBrokenError(`Google refused access (${res.status}): ${data?.error?.message || "reconnect the account"}`);
      }
      if (!res.ok) throw new Error(`Google Calendar error ${res.status}: ${data?.error?.message || "unknown"}`);
      for (const item of data.items || []) {
        if (item.status === "cancelled") cancelled++;
        else events++;
      }
      pageToken = data.nextPageToken;
      nextSyncToken = data.nextSyncToken ?? nextSyncToken;
      if (!pageToken) break;
    }
    return { cursor: nextSyncToken ? { syncToken: nextSyncToken } : cursor, stats: { events, cancelled } };
  },
};
