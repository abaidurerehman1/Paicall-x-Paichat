/**
 * Microsoft 365 / Outlook calendar (INB-10): busy times for booking and appointments as Outlook events (two-way),
 * on the integrations framework (PLT-08), through Microsoft Graph.
 *
 * Admin setup: Azure portal → App registrations → New registration (accounts in any organizational directory and
 * personal Microsoft accounts) → Redirect URI (Web): <APP_URL>/api/integrations/oauth/callback → Certificates &
 * secrets → new client secret → API permissions (delegated): offline_access, User.Read, Calendars.ReadWrite.
 * Put the client id / secret in Admin → Integrations (or MS_OAUTH_CLIENT_ID / MS_OAUTH_CLIENT_SECRET).
 */
import { ConnectionBrokenError, type CalendarEventInput, type IntegrationProvider, type ProviderContext } from "../types";

/** MS_GRAPH_API_BASE: development / tests only. */
const API = () => (process.env.NODE_ENV !== "production" && process.env.MS_GRAPH_API_BASE) || "https://graph.microsoft.com/v1.0";

async function json(res: Response) {
  const text = await res.text();
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    return { raw: text.slice(0, 300) };
  }
}

async function call(ctx: ProviderContext, path: string, init?: RequestInit) {
  // Times in and out as UTC.
  const res = await ctx.authorizedFetch(`${API()}${path}`, {
    ...init, headers: { "Content-Type": "application/json", Prefer: 'outlook.timezone="UTC"', ...(init?.headers ?? {}) },
  });
  const data = await json(res);
  if (res.status === 401 || res.status === 403) throw new ConnectionBrokenError(`Microsoft refused access (${res.status}): ${data?.error?.message || "reconnect the account"}`);
  return { res, data };
}

const utc = (s: string) => new Date(/[zZ]|[+-]\d\d:\d\d$/.test(s) ? s : `${s}Z`);
const body = (e: CalendarEventInput) => JSON.stringify({
  subject: e.title,
  body: { contentType: "text", content: e.description },
  start: { dateTime: e.start.toISOString().replace("Z", ""), timeZone: "UTC" },
  end: { dateTime: e.end.toISOString().replace("Z", ""), timeZone: "UTC" },
  ...(e.attendeeEmail ? { attendees: [{ emailAddress: { address: e.attendeeEmail }, type: "required" }] } : {}),
  transactionId: e.appointmentId, // idempotent: Graph ignores a second create with the same id
});

export const microsoftCalendar: IntegrationProvider = {
  id: "microsoft_calendar",
  name: "Microsoft 365 / Outlook Calendar",
  description: "Busy times for booking, and appointments added to your Outlook calendar (two-way).",
  category: "calendar",
  setupHint: "Azure portal → App registration → redirect URI → client secret → permissions offline_access, User.Read, Calendars.ReadWrite.",
  oauth: {
    authorizeUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
    tokenUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
    scopes: ["offline_access", "User.Read", "Calendars.ReadWrite"],
    authorizeParams: { prompt: "select_account" },
    clientIdEnv: "MS_OAUTH_CLIENT_ID",
    clientSecretEnv: "MS_OAUTH_CLIENT_SECRET",
  },
  syncIntervalMinutes: 15,

  async getAccountInfo(ctx) {
    const { res, data } = await call(ctx, "/me?$select=id,mail,userPrincipalName");
    if (!res.ok || !data.id) throw new Error(`Microsoft profile failed (${res.status})`);
    return { externalAccountId: String(data.id), label: data.mail || data.userPrincipalName || "Microsoft account" };
  },

  async sync(ctx) {
    // Two-way for bookings: appointments whose Outlook event was moved or deleted.
    const { reconcileCalendar } = await import("../../scheduling/calendar");
    return { cursor: null, stats: { appointmentsUpdated: await reconcileCalendar(ctx, microsoftCalendar) } };
  },

  calendar: {
    async freeBusy(ctx, from, to) {
      const busy: Array<{ start: Date; end: Date }> = [];
      let path: string | null = `/me/calendarView?startDateTime=${encodeURIComponent(from.toISOString())}&endDateTime=${encodeURIComponent(to.toISOString())}&$select=showAs,start,end,isCancelled&$top=200`;
      for (let page = 0; path && page < 10; page++) {
        const { res, data }: { res: Response; data: any } = await call(ctx, path);
        if (!res.ok) throw new Error(`Microsoft calendar error ${res.status}: ${data?.error?.message || "unknown"}`);
        for (const ev of data.value ?? []) {
          if (ev.isCancelled || ev.showAs === "free" || ev.showAs === "workingElsewhere") continue;
          busy.push({ start: utc(ev.start.dateTime), end: utc(ev.end.dateTime) });
        }
        path = data["@odata.nextLink"] ? String(data["@odata.nextLink"]).replace(API(), "") : null;
      }
      return busy;
    },
    async createEvent(ctx, e) {
      const { res, data } = await call(ctx, "/me/events", { method: "POST", body: body(e) });
      if (!res.ok || !data.id) throw new Error(`Outlook event not created (${res.status}): ${data?.error?.message || "unknown"}`);
      return String(data.id);
    },
    async updateEvent(ctx, id, e) {
      const { res, data } = await call(ctx, `/me/events/${encodeURIComponent(id)}`, { method: "PATCH", body: body(e) });
      if (!res.ok) throw new Error(`Outlook event not updated (${res.status}): ${data?.error?.message || "unknown"}`);
    },
    async deleteEvent(ctx, id) {
      const { res, data } = await call(ctx, `/me/events/${encodeURIComponent(id)}`, { method: "DELETE" });
      if (!res.ok && res.status !== 404) throw new Error(`Outlook event not deleted (${res.status}): ${data?.error?.message || "unknown"}`);
    },
    async getEvent(ctx, id) {
      const { res, data } = await call(ctx, `/me/events/${encodeURIComponent(id)}?$select=start,end,isCancelled`);
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`Outlook event lookup failed (${res.status})`);
      return { start: utc(data.start.dateTime), end: utc(data.end.dateTime), cancelled: data.isCancelled === true };
    },
  },
};
