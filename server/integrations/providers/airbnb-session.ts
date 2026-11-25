/**
 * Airbnb host account through a browser session (types.ts BrowserSessionAuth): Airbnb gives software only to its
 * approved partners, so the owner signs in on airbnb.com in the live window and we use that session as they would.
 * Off until the platform admin switches it on (Admin → Integrations).
 *
 * Now: connect (live sign-in), and a session check every 6 hours that keeps the session's cookies current and, when
 * Airbnb signed it out or asks to confirm it's them, marks the connection for reconnecting and tells the owner. It does
 * not import Airbnb data: reservations and guest messages come from Hostaway (or an iCal calendar), not this session.
 * Next, once there is a host account and permission to build against it: reading reservations and guest messages into
 * Reservations and the inbox (holiday-homes/pms-import.ts, guest-messages.ts), then sending replies with staff approval.
 *
 * Airbnb's own pages decide what we see; every address and rule we rely on is in airbnbPageState() / AIRBNB below,
 * so a change on their side is a fix in one place.
 */
import type { Page, Response } from "playwright-core";
import type { IntegrationProvider } from "../types";
import { withBrowserSession } from "../browser/session";
import { hostAllowed } from "../browser/chrome";

export const AIRBNB = {
  loginUrl: "https://www.airbnb.com/login",
  /** A page only a signed-in user sees: signed out, Airbnb sends it to the sign-in page instead. */
  signedInCheckUrl: "https://www.airbnb.com/account-settings",
  /** Positive proof that the signed-in-only page really loaded, not just an arbitrary URL or a soft 404. */
  signedInSelector:
    '[data-testid="account-settings"], [data-testid="personal-info"], [data-automation="account-settings"], ' +
    'main h1:has-text("Account settings"), main h1:has-text("Personal info")',
  /** A sign-in form on the page: the session isn't signed in, whatever the address says. */
  signInFormSelector: 'input[type="password"], form[action*="login"], [data-testid="login-pane"], [data-testid="auth-modal"]',
  /** Airbnb's own sites (country versions included): the live window and sessions stay on these. */
  hosts: ["airbnb.com", "airbnb.ae", "airbnb.co.uk", "airbnb.ca", "airbnb.com.au", "airbnb.co.in", "airbnb.de", "airbnb.fr", "airbnb.es", "airbnb.it", "airbnb.com.sa"],
} as const;

export type AirbnbPageState = "signed_in" | "signed_out" | "verification" | "error";

export type AirbnbPageEvidence = {
  /** Main-document response status from the check navigation. */
  status?: number | null;
  /** Whether AIRBNB.signedInSelector was visible on the page after it settled. */
  signedInMarker?: boolean;
  /** Whether a sign-in form (AIRBNB.signInFormSelector) was on the page. Absent = not looked at. */
  signInForm?: boolean;
};

/** Raised when the check itself fails (navigation, timeout, HTTP error, nothing proving the page): retry, not signed out. */
export class AirbnbSessionCheckError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AirbnbSessionCheckError";
  }
}

const ACCOUNT_SETTINGS_PATH = /^\/account-settings(?:\/|$)/;

/**
 * Classifies where a request for the signed-in-only page ended up. A URL alone is never enough: the page must be on
 * an Airbnb host, inside /account-settings, with a non-error response, and either show a known signed-in-only marker
 * or have been checked and show no sign-in form. The marker's selectors haven't been confirmed on Airbnb's live page
 * (wording and markup change by country and over time), so its absence alone doesn't fail the check — a sign-in form
 * does (signed out). Anything else (404, challenge, unrelated page, bad URL, nothing looked at) is a check error.
 */
export function airbnbPageState(url: string, evidence: AirbnbPageEvidence = {}): AirbnbPageState {
  let u: URL;
  try { u = new URL(url); } catch { return "error"; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return "error";
  if (!hostAllowed(u.hostname, [...AIRBNB.hosts])) return "error";
  const p = u.pathname.toLowerCase();
  if (/airlock|challenge|captcha|\/verify|two[-_]?factor|security[-_]check/.test(p)) return "verification";
  if (/^\/(login|signup_login|authenticate|signup|sign_in)(\/|$)/.test(p)) return "signed_out";
  if (evidence.status != null && (evidence.status < 200 || evidence.status >= 300)) return "error";
  if (!ACCOUNT_SETTINGS_PATH.test(p)) return "error";
  if (evidence.signInForm === true) return "signed_out";
  if (evidence.signedInMarker === true || evidence.signInForm === false) return "signed_in";
  return "error";
}

/** Opens the signed-in-only page and classifies the final page, including navigation and check failures. */
export async function checkAirbnbSession(page: Page): Promise<AirbnbPageState> {
  let response: Response | null = null;
  try {
    response = await page.goto(AIRBNB.signedInCheckUrl, { waitUntil: "domcontentloaded", timeout: 30_000 });
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e);
    throw new AirbnbSessionCheckError(`Could not open Airbnb's account check: ${reason}`);
  }
  await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {}); // Airbnb may redirect after loading
  // A page that changed while being inspected proves nothing either way (undefined: not looked at).
  const visible = (selector: string) => page.locator(selector).first().isVisible({ timeout: 5_000 }).catch(() => undefined);
  const signedInMarker = await visible(AIRBNB.signedInSelector);
  const signInForm = signedInMarker ? false : await visible(AIRBNB.signInFormSelector);
  const state = airbnbPageState(page.url(), { status: response?.status() ?? null, signedInMarker, signInForm });
  if (state === "signed_in" && !signedInMarker) {
    // Kept so the marker can be corrected from Airbnb's real page; the session itself is fine.
    console.warn("[Airbnb] account page loaded without the expected signed-in marker; check AIRBNB.signedInSelector");
  }
  return state;
}

export const airbnbSession: IntegrationProvider = {
  id: "airbnb",
  name: "Airbnb",
  description:
    "Your Airbnb host account, signed in through a secure browser window. This connection checks the session only; " +
    "reservations and guest messages come from Hostaway or an iCal calendar, not directly from Airbnb.",
  category: "pms",
  setupHint:
    "Uses the account's own Airbnb sign-in, not an Airbnb partner API. It only verifies that the session still works; " +
    "it does not import Airbnb bookings or messages. Airbnb's terms limit automated use of its site and it may " +
    "ask the owner to sign in again at any time; switch this on only for clients who accept that.",
  browserSession: {
    loginUrl: AIRBNB.loginUrl,
    allowedHosts: [...AIRBNB.hosts],
    instructions:
      "Sign in to your Airbnb host account below with your email or phone, including any code Airbnb sends you. " +
      "Then press \"I'm signed in\". Your password is never stored; only the signed-in session is, encrypted.",
    async identify(page) {
      const state = await checkAirbnbSession(page);
      if (state === "signed_in") return { externalAccountId: "airbnb-host", label: "Airbnb host account" };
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
  /** For now the session check (renews the stored cookies); reading reservations and messages comes next. */
  async sync(ctx) {
    await withBrowserSession(ctx, airbnbSession.browserSession!, async () => undefined);
    return { stats: { sessionChecks: 1 } };
  },
  syncIntervalMinutes: 360,
};
