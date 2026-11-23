/**
 * Airbnb host account through a browser session (types.ts BrowserSessionAuth): Airbnb gives software only to its
 * approved partners, so the owner signs in on airbnb.com in the live window and we use that session as they would.
 * Off until the platform admin switches it on (Admin → Integrations).
 *
 * Now: connect (live sign-in), and a session check every 6 hours that keeps the session's cookies current and, when
 * Airbnb signed it out or asks to confirm it's them, marks the connection for reconnecting and tells the owner.
 * Next, once there is a host account to build against: reading reservations and guest messages into Reservations and
 * the inbox (holiday-homes/pms-import.ts, guest-messages.ts), then sending replies with staff approval.
 *
 * Airbnb's own pages decide what we see; every address and rule we rely on is in airbnbPageState() / AIRBNB below,
 * so a change on their side is a fix in one place.
 */
import type { Page } from "playwright-core";
import type { IntegrationProvider } from "../types";
import { withBrowserSession } from "../browser/session";

export const AIRBNB = {
  loginUrl: "https://www.airbnb.com/login",
  /** A page only a signed-in user sees: signed out, Airbnb sends it to the sign-in page instead. */
  signedInCheckUrl: "https://www.airbnb.com/account-settings",
  /** Airbnb's own sites (country versions included): the live window and sessions stay on these. */
  hosts: ["airbnb.com", "airbnb.ae", "airbnb.co.uk", "airbnb.ca", "airbnb.com.au", "airbnb.co.in", "airbnb.de", "airbnb.fr", "airbnb.es", "airbnb.it", "airbnb.com.sa"],
} as const;

export type AirbnbPageState = "signed_in" | "signed_out" | "verification";

/** Where a request for the signed-in-only page ended up. */
export function airbnbPageState(url: string): AirbnbPageState {
  let u: URL;
  try { u = new URL(url); } catch { return "signed_out"; }
  const p = u.pathname.toLowerCase();
  if (/airlock|challenge|captcha|\/verify|two[-_]?factor|security[-_]check/.test(p)) return "verification";
  if (/^\/(login|signup_login|authenticate|signup|sign_in)(\/|$)/.test(p)) return "signed_out";
  return "signed_in";
}

async function stateOf(page: Page): Promise<AirbnbPageState> {
  await page.goto(AIRBNB.signedInCheckUrl, { waitUntil: "domcontentloaded", timeout: 30_000 });
  await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {}); // Airbnb may redirect after loading
  return airbnbPageState(page.url());
}

export const airbnbSession: IntegrationProvider = {
  id: "airbnb",
  name: "Airbnb",
  description: "Your Airbnb host account, signed in through a secure browser window: Airbnb reservations and guest messages in Atlas AI.",
  category: "pms",
  setupHint:
    "Uses the account's own Airbnb sign-in, not an Airbnb partner API. Airbnb's terms limit automated use of its site and it may " +
    "ask the owner to sign in again at any time; switch this on only for clients who accept that.",
  browserSession: {
    loginUrl: AIRBNB.loginUrl,
    allowedHosts: [...AIRBNB.hosts],
    instructions:
      "Sign in to your Airbnb host account below with your email or phone, including any code Airbnb sends you. " +
      "Then press \"I'm signed in\". Your password is never stored; only the signed-in session is, encrypted.",
    async identify(page) {
      return (await stateOf(page)) === "signed_in" ? { externalAccountId: "airbnb-host", label: "Airbnb host account" } : null;
    },
    signedOutReason(page) {
      return airbnbPageState(page.url()) === "verification"
        ? "Airbnb wants to confirm it's you. Reconnect Airbnb and complete their check in the sign-in window."
        : "Airbnb signed this session out. Reconnect Airbnb and sign in again.";
    },
  },
  async getAccountInfo(ctx) {
    return { externalAccountId: ctx.externalAccountId, label: "Airbnb host account" };
  },
  /** For now the session check (renews the stored cookies); reading reservations and messages comes next. */
  async sync(ctx) {
    await withBrowserSession(ctx, airbnbSession.browserSession!, async () => undefined);
    return { stats: { sessionChecks: 1 } };
  },
  syncIntervalMinutes: 360,
};
