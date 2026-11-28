/**
 * Airbnb account through a browser session (types.ts BrowserSessionAuth): Airbnb gives software only to its approved
 * partners, so the owner signs in on airbnb.com and we use that session as they would. Off until the platform admin
 * switches it on (Admin → Integrations). Airbnb's terms limit automated use of its site; see docs/PLT-08_INTEGRATIONS.md.
 *
 *   connect   live sign-in (or a real Chrome window locally, browser/desktop-login.ts); the session is stored encrypted
 *   sync      every AIRBNB_SYNC_MINUTES (default 5): the session check (signed out / "confirm it's you" → reconnect, the
 *             owner is told; Airbnb's access quota → stop), then bookings and messages (./airbnb-sync.ts)
 *   send      replies from the Inbox or the AI are typed into the Airbnb thread (./airbnb-sync.ts)
 *   proxy     all of it goes through the client's own proxy from the pool (browser/proxy-pool.ts), else AIRBNB_PROXY
 *             (./airbnb-site.ts airbnbProxyId); while that proxy (a tunnel) is down, syncing pauses without counting as
 *             failures, and sign-in and replies say why
 *
 * Airbnb's pages and checks: ./airbnb-site.ts. Its data: ./airbnb-data.ts.
 */
import { pool } from "../../db";
import { ConnectionBrokenError, type IntegrationProvider, type ProviderContext } from "../types";
import { withBrowserSession } from "../browser/session";
import { proxyProblem } from "../browser/proxy";
import { proxyForConnection } from "../browser/proxy-pool";
import { registerPmsSender } from "../../holiday-homes/guest-messages";
import {
  AIRBNB, AIRBNB_QUOTA_MESSAGE, AIRBNB_TEST_BASE, AirbnbSessionCheckError, airbnbPageState, airbnbProxyId,
  checkAirbnbSession, sessionUsableHere,
} from "./airbnb-site";
import { AIRBNB_SOURCE, runAirbnbSync, sendAirbnbReply, type AirbnbCursor } from "./airbnb-sync";

export { AIRBNB, AIRBNB_QUOTA_MESSAGE, AirbnbSessionCheckError, airbnbPageState, checkAirbnbSession } from "./airbnb-site";
export type { AirbnbPageEvidence, AirbnbPageState } from "./airbnb-site";

export const airbnbSession: IntegrationProvider = {
  id: AIRBNB_SOURCE,
  name: "Airbnb",
  description:
    "Your Airbnb account, signed in through a secure browser window. Guest messages arrive in the Inbox and bookings " +
    "in Reservations every few minutes; replies from the Inbox or the AI are sent back on Airbnb.",
  category: "pms",
  setupHint:
    "Uses the account's own Airbnb sign-in, not an Airbnb partner API: bookings and messages are read from, and replies " +
    "sent through, Airbnb's website in the stored session. Airbnb's terms limit automated use of its site; it may ask the " +
    "owner to sign in again or restrict the account at any time. Switch this on only for clients who accept that.",
  browserSession: {
    loginUrl: AIRBNB.loginUrl,
    allowedHosts: [...AIRBNB.hosts],
    // Read on every use, so the setting applies without a code change.
    get proxyId() {
      return airbnbProxyId();
    },
    instructions:
      "Sign in to your Airbnb host account below with your email or phone, including any code Airbnb sends you. " +
      "Then press \"I'm signed in\". Your password is never stored; only the signed-in session is, encrypted.",
    async identify(page) {
      const state = await checkAirbnbSession(page);
      if (state === "signed_in") return { externalAccountId: "airbnb-host", label: "Airbnb host account" };
      if (state === "quota") throw new ConnectionBrokenError(AIRBNB_QUOTA_MESSAGE); // marks broken: next_sync_at cleared, no retries
      if (state === "error") throw new AirbnbSessionCheckError("Airbnb's signed-in check did not complete; the connection will be retried.");
      return null;
    },
    signedOutReason(page) {
      const state = airbnbPageState(page.url());
      if (state === "verification") return "Airbnb wants to confirm it's you. Reconnect Airbnb and complete their check in the sign-in window.";
      if (state === "error") return "Airbnb's session check did not finish. It will be retried; reconnect if it keeps happening.";
      return "Airbnb signed this session out. Reconnect Airbnb and sign in again.";
    },
  },
  async getAccountInfo(ctx) {
    return { externalAccountId: ctx.externalAccountId, label: "Airbnb host account" };
  },
  async sync(ctx, mode, cursor) {
    if (!(await usableHere(ctx))) return { cursor, quiet: true };
    const last = cursor as AirbnbCursor | null;
    // The tunnel is open only while the computer providing it is on: a pause, not a failure (failures would end in
    // "needs attention" and stop syncing overnight). Said once in the logs; the next run after it reopens catches up.
    const proxy = await proxyForConnection(ctx.connectionId, airbnbProxyId());
    const problem = await proxyProblem(proxy);
    if (problem) {
      if (!last?.proxyDown) await ctx.log("warn", "proxy.down", `${problem} Syncing is paused until it is back.`);
      return { cursor: { ...last, proxyDown: true } satisfies AirbnbCursor, quiet: true };
    }
    if (last?.proxyDown) await ctx.log("info", "proxy.up", "The tunnel to Airbnb is open again: syncing resumed.");
    return withBrowserSession(ctx, airbnbSession.browserSession!, (page) => runAirbnbSync(ctx, page, mode, last), proxy);
  },
  syncIntervalMinutes: Math.max(2, Number(process.env.AIRBNB_SYNC_MINUTES) || 5),
};

/** Tests point at a fake Airbnb site: connections signed in to the real one are left alone (airbnb-site.ts). */
async function usableHere(ctx: ProviderContext): Promise<boolean> {
  return !AIRBNB_TEST_BASE || sessionUsableHere(await ctx.getAccessToken());
}

// Replies from the Inbox or the AI go into the Airbnb thread through the stored session.
registerPmsSender(AIRBNB_SOURCE, async (connectionId, threadId, text) => {
  const { contextForConnection } = await import("../service");
  const ctx = await contextForConnection(connectionId);
  if (!ctx) throw new Error("The Airbnb connection is not active");
  if (!(await usableHere(ctx))) throw new Error("This Airbnb connection is not for the test site");
  const proxy = await proxyForConnection(connectionId, airbnbProxyId());
  const problem = await proxyProblem(proxy);
  if (problem) throw new Error(`${problem} The reply was not sent.`);
  const { rows } = await pool.query(`SELECT sync_cursor FROM integration_connections WHERE id = $1`, [connectionId]);
  const inbox = (rows[0]?.sync_cursor as AirbnbCursor | null)?.inbox === "guest" ? "guest" : "host";
  return withBrowserSession(ctx, airbnbSession.browserSession!, (page) => sendAirbnbReply(page, inbox, threadId, text), proxy);
});
