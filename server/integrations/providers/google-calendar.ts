/**
 * Google Calendar: busy times and booking events (INB-10), on the integrations framework (PLT-08).
 *
 * Admin setup: Google Cloud Console → APIs & Services → enable "Google Calendar API" →
 * Credentials → OAuth client ID (Web application) → Authorized redirect URI:
 * <APP_URL>/api/integrations/oauth/callback. Put the client id / secret in Admin → Integrations
 * (or GOOGLE_OAUTH_CLIENT_ID / GOOGLE_OAUTH_CLIENT_SECRET).
 *
 * Calendar (INB-10): free/busy of the primary calendar; each appointment becomes an event (tagged with the
 * appointment id); its changes in Google (moved, deleted) come back on sync. Accounts connected before INB-10 only
 * granted read access: reconnect them to book into the calendar.
 *
 * Sync: full = events from 30 days ago onward; incremental = changes since the last sync
 * (Google syncToken). A 410 from Google means the token expired: the next run is full. Each sync also checks the
 * calendar events of upcoming appointments (two-way).
 */
import { ConnectionBrokenError, type CalendarEventInput, type IntegrationProvider, type ProviderContext, type SyncResult } from "../types";

/** GOOGLE_CALENDAR_API_BASE: development / tests only. */
const API = () => (process.env.NODE_ENV !== "production" && process.env.GOOGLE_CALENDAR_API_BASE) || "https://www.googleapis.com/calendar/v3";

async function json(res: Response) {
  const text = await res.text();
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    return { raw: text.slice(0, 300) };
  }
}

async function call(ctx: ProviderContext, path: string, init?: RequestInit) {
  const res = await ctx.authorizedFetch(`${API()}${path}`, { ...init, headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) } });
  const data = await json(res);
  if (res.status === 401 || res.status === 403) {
    throw new ConnectionBrokenError(`Google refused access (${res.status}): ${data?.error?.message || "reconnect the account"}`);
  }
  return { res, data };
}

const body = (e: CalendarEventInput) => JSON.stringify({
  summary: e.title,
  description: e.description,
  start: { dateTime: e.start.toISOString() },
  end: { dateTime: e.end.toISOString() },
  ...(e.attendeeEmail ? { attendees: [{ email: e.attendeeEmail }] } : {}),
  extendedProperties: { private: { paicallAppointmentId: e.appointmentId } },
});

export const googleCalendar: IntegrationProvider = {
  id: "google_calendar",
  name: "Google Calendar",
  description: "Busy times for booking, and appointments added to your Google Calendar (two-way).",
  category: "calendar",
  setupHint: "Google Cloud Console → enable Google Calendar API → OAuth client ID (Web application).",
  oauth: {
    authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenUrl: "https://oauth2.googleapis.com/token",
    revokeUrl: "https://oauth2.googleapis.com/revoke",
    scopes: ["openid", "email", "https://www.googleapis.com/auth/calendar.readonly", "https://www.googleapis.com/auth/calendar.events"],
    // offline + consent: Google only returns a refresh token this way
    authorizeParams: { access_type: "offline", prompt: "consent", include_granted_scopes: "true" },
    clientIdEnv: "GOOGLE_OAUTH_CLIENT_ID",
    clientSecretEnv: "GOOGLE_OAUTH_CLIENT_SECRET",
  },
  syncIntervalMinutes: 15,

  async getAccountInfo(ctx) {
    const res = await ctx.authorizedFetch(process.env.NODE_ENV !== "production" && process.env.GOOGLE_USERINFO_URL || "https://openidconnect.googleapis.com/v1/userinfo");
    const data = await json(res);
    if (!res.ok || !data.sub) throw new Error(`Google userinfo failed (${res.status})`);
    return { externalAccountId: String(data.sub), label: data.email || "Google account" };
  },

  async sync(ctx, mode, cursor): Promise<SyncResult> {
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
      const res = await ctx.authorizedFetch(`${API()}/calendars/primary/events?${q.toString()}`);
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
    // INB-10: appointments whose event was moved or deleted in Google.
    const { reconcileCalendar } = await import("../../scheduling/calendar");
    const changed = await reconcileCalendar(ctx, googleCalendar);
    return { cursor: nextSyncToken ? { syncToken: nextSyncToken } : cursor, stats: { events, cancelled, appointmentsUpdated: changed } };
  },

  calendar: {
    async freeBusy(ctx, from, to) {
      const { res, data } = await call(ctx, "/freeBusy", { method: "POST", body: JSON.stringify({ timeMin: from.toISOString(), timeMax: to.toISOString(), items: [{ id: "primary" }] }) });
      if (!res.ok) throw new Error(`Google free/busy error ${res.status}: ${data?.error?.message || "unknown"}`);
      const cal = data?.calendars?.primary ?? Object.values(data?.calendars ?? {})[0] as any;
      if (cal?.errors?.length) throw new Error(`Google free/busy: ${cal.errors[0]?.reason ?? "error"}`);
      return (cal?.busy ?? []).map((b: { start: string; end: string }) => ({ start: new Date(b.start), end: new Date(b.end) }));
    },
    async createEvent(ctx, e) {
      const { res, data } = await call(ctx, "/calendars/primary/events?sendUpdates=all", { method: "POST", body: body(e) });
      if (!res.ok || !data.id) throw new Error(`Google event not created (${res.status}): ${data?.error?.message || "unknown"}`);
      return String(data.id);
    },
    async updateEvent(ctx, id, e) {
      const { res, data } = await call(ctx, `/calendars/primary/events/${encodeURIComponent(id)}?sendUpdates=all`, { method: "PATCH", body: body(e) });
      if (!res.ok) throw new Error(`Google event not updated (${res.status}): ${data?.error?.message || "unknown"}`);
    },
    async deleteEvent(ctx, id) {
      const { res, data } = await call(ctx, `/calendars/primary/events/${encodeURIComponent(id)}?sendUpdates=all`, { method: "DELETE" });
      if (!res.ok && res.status !== 404 && res.status !== 410) throw new Error(`Google event not deleted (${res.status}): ${data?.error?.message || "unknown"}`);
    },
    async getEvent(ctx, id) {
      const { res, data } = await call(ctx, `/calendars/primary/events/${encodeURIComponent(id)}`);
      if (res.status === 404 || res.status === 410) return null;
      if (!res.ok) throw new Error(`Google event lookup failed (${res.status})`);
      return { start: new Date(data.start?.dateTime ?? data.start?.date), end: new Date(data.end?.dateTime ?? data.end?.date), cancelled: data.status === "cancelled" };
    },
  },
};
