/**
 * What we rely on from Airbnb's website, in one place: its addresses, how to tell a signed-in session from a signed-out
 * one, and how to open a page and keep the data it loads. When Airbnb changes its site, the fix belongs here (pages and
 * checks) or in ./airbnb-data.ts (the data itself).
 */
import type { Page, Response } from "playwright-core";
import { hostAllowed } from "../browser/chrome";
import { getProxy, proxyLabel, proxyReachable } from "../browser/proxy";

/**
 * AIRBNB_BASE_URL (never in production) points everything at a fake Airbnb site for the e2e suite
 * (tests/e2e/airbnb-sync-e2e.mjs); its host joins the allowed hosts.
 */
export const AIRBNB_TEST_BASE = process.env.NODE_ENV !== "production" ? process.env.AIRBNB_BASE_URL?.replace(/\/+$/, "") || null : null;
const BASE = AIRBNB_TEST_BASE ?? "https://www.airbnb.com";
const REAL_HOSTS = ["airbnb.com", "airbnb.ae", "airbnb.co.uk", "airbnb.ca", "airbnb.com.au", "airbnb.co.in", "airbnb.de", "airbnb.fr", "airbnb.es", "airbnb.it", "airbnb.com.sa"];

export const AIRBNB = {
  base: BASE,
  loginUrl: `${BASE}/login`,
  /** A page only a signed-in user sees: signed out, Airbnb sends it to the sign-in page instead. */
  signedInCheckUrl: `${BASE}/account-settings`,
  /** The host inbox; a guest-only account's conversations are in the guest inbox. A thread is <inbox>/<thread id>. */
  hostInboxPath: "/hosting/messages",
  guestInboxPath: "/guest/messages",
  /** The host's Listings page (confirmed against a real host account: it loads UnifiedListOfListingsQuery, 24 a page). */
  listingsPath: "/hosting/listings",
  /**
   * The host's reservation lists (upcoming, checked in, cancelled). Not yet confirmed against a real host account: a
   * list that doesn't open (redirect or error) just adds nothing, and bookings still arrive from their conversations.
   */
  reservationPaths: ["/hosting/reservations/upcoming", "/hosting/reservations/currently-hosting", "/hosting/reservations/canceled"],
  /** Positive proof that the signed-in-only page really loaded, not just an arbitrary URL or a soft 404. */
  signedInSelector:
    '[data-testid="account-settings-container"], [data-testid="account-settings"], [data-testid="personal-info"], ' +
    '[data-automation="account-settings"], main h1:has-text("Account settings"), main h1:has-text("Personal info"), h1:text-is("Account")',
  /** A sign-in form on the account page: the session is signed out, whatever the address says. */
  signInFormSelector: 'input[type="password"], form[action*="login"], [data-testid="login-pane"], [data-testid="auth-modal"]',
  /**
   * The message box of an open thread and its Send button (confirmed on a real host thread, 26 Nov 2026: the box is
   * div#message_input, data-testid "messaging-composebar", contenteditable="plaintext-only"; the button is
   * data-testid "messaging_compose_bar_send_button", "Send"). Exact names only: the button next to it is "Send quick
   * reply", and the page also has a search box.
   */
  composerSelector: '[data-testid="messaging-composebar"], #message_input, [role="textbox"][contenteditable]:not([contenteditable="false"]), textarea',
  sendButtonSelector: '[data-testid="messaging_compose_bar_send_button"], button[aria-label="Send" i]',
  /** Airbnb's own sites (country versions included): the live window and sessions stay on these. */
  hosts: AIRBNB_TEST_BASE ? [...REAL_HOSTS, new URL(AIRBNB_TEST_BASE).hostname] : REAL_HOSTS,
};

/**
 * Pointed at the fake Airbnb site (tests share the database with development): only sessions signed in to that site
 * are used; ones signed in to the real Airbnb are left alone. Always true outside tests.
 */
export function sessionUsableHere(storageState: string): boolean {
  if (!AIRBNB_TEST_BASE) return true;
  const testHost = new URL(AIRBNB_TEST_BASE).hostname;
  try {
    const state = JSON.parse(storageState);
    return (state.cookies ?? []).some((c: { domain?: string }) => hostAllowed(String(c.domain ?? "").replace(/^\./, ""), [testHost]));
  } catch {
    return false;
  }
}

// ── The way to Airbnb ────────────────────────────────────────────────────────────────

/**
 * AIRBNB_PROXY: the one proxy every Airbnb page goes through (sign-in, sync, replies, the live inbox page), or unset for
 * a direct connection. "tunnel" = a computer's own internet through an SSH tunnel (browser/proxy.ts), or a Webshare id
 * 1..10. Always the same one: Airbnb distrusts a session whose address keeps changing.
 */
export function airbnbProxyId(): string | undefined {
  return process.env.AIRBNB_PROXY?.trim() || undefined;
}

/** null when Airbnb can be reached now; otherwise why not (the tunnel isn't open), for the owner and the logs. */
export async function airbnbProxyProblem(): Promise<string | null> {
  const id = airbnbProxyId();
  if (!id) return null;
  const proxy = getProxy(id);
  if (await proxyReachable(proxy)) return null;
  return `Airbnb is reached through the tunnel ${proxyLabel(proxy)}, which isn't open. Start the tunnel on the computer that provides it.`;
}

// ── Is the session signed in? ────────────────────────────────────────────────────────

export type AirbnbPageState = "signed_in" | "signed_out" | "verification" | "quota" | "error";

export type AirbnbPageEvidence = {
  /** Main-document response status from the check navigation. */
  status?: number | null;
  /** Whether AIRBNB.signedInSelector was visible on the page after it settled. */
  signedInMarker?: boolean;
  /** Whether a sign-in form (AIRBNB.signInFormSelector) was visible instead of the marker. */
  signInForm?: boolean;
  /** Visible page text, used only to recognise Airbnb's own access-quota error. */
  pageText?: string | null;
};

/** Shown when Airbnb reports an access quota: stop retrying and wait for Airbnb to lift it. */
export const AIRBNB_QUOTA_MESSAGE =
  "Airbnb has reached its access quota. Retries are paused; contact Airbnb support and reconnect only after the limit is lifted.";

const ACCESS_QUOTA = /you have reached your airbnb access quota|airbnb access quota|access quota/i;

/** Raised when the check itself fails (navigation, timeout, HTTP error, no positive marker): retry, not signed out. */
export class AirbnbSessionCheckError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AirbnbSessionCheckError";
  }
}

const ACCOUNT_SETTINGS_PATH = /^\/account-settings(?:\/|$)/;

/**
 * Classifies where a request for the signed-in-only page ended up. A URL alone is never enough: the page must be on
 * an Airbnb host, inside /account-settings, have a non-error response and show a known signed-in-only marker; a sign-in
 * form there instead means signed out (reconnect), not a failed check. Airbnb's
 * own access-quota message is recognised first; anything else (404, challenge, unrelated page, bad URL) is not treated as
 * a healthy session.
 */
export function airbnbPageState(url: string, evidence: AirbnbPageEvidence = {}): AirbnbPageState {
  let u: URL;
  try { u = new URL(url); } catch { return "error"; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return "error";
  if (!hostAllowed(u.hostname, AIRBNB.hosts)) return "error";
  if (evidence.pageText && ACCESS_QUOTA.test(evidence.pageText)) return "quota";
  const p = u.pathname.toLowerCase();
  if (/airlock|challenge|captcha|\/verify|two[-_]?factor|security[-_]check/.test(p)) return "verification";
  if (/^\/(login|signup_login|authenticate|signup|sign_in)(\/|$)/.test(p)) return "signed_out";
  if (evidence.status != null && (evidence.status < 200 || evidence.status >= 300)) return "error";
  if (!ACCOUNT_SETTINGS_PATH.test(p)) return "error";
  if (evidence.signedInMarker === true) return "signed_in";
  return evidence.signInForm === true ? "signed_out" : "error";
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
  let pageText = "";
  try { pageText = (await page.locator("body").innerText({ timeout: 5_000 })) ?? ""; } catch { /* page may have navigated again */ }
  let signedInMarker = false;
  try {
    signedInMarker = await page.locator(AIRBNB.signedInSelector).first().isVisible({ timeout: 5_000 });
  } catch {
    // A page that changed while being inspected has not positively proved it is the account page.
  }
  const signInForm = signedInMarker
    ? false
    : await page.locator(AIRBNB.signInFormSelector).first().isVisible({ timeout: 5_000 }).catch(() => false);
  const state = airbnbPageState(page.url(), { status: response?.status() ?? null, signedInMarker, signInForm, pageText });
  if (state === "error") await logInconclusiveCheck(page, response);
  return state;
}

/** Airbnb may have changed its markup: logs what the page showed (headings, test ids, no page text). */
async function logInconclusiveCheck(page: Page, response: Response | null) {
  let seen: Record<string, unknown> | null = null;
  try {
    seen = await page.evaluate(() => ({
      h1: [...document.querySelectorAll("h1, h2")].slice(0, 6).map((h) => (h.textContent ?? "").trim().slice(0, 60)),
      testIds: [...new Set([...document.querySelectorAll("[data-testid]")].map((e) => e.getAttribute("data-testid")))].slice(0, 25),
    }));
  } catch { /* diagnostics only */ }
  console.warn("[Airbnb] signed-in check inconclusive", JSON.stringify({ url: page.url().split("?")[0], status: response?.status() ?? null, ...seen }));
}

// ── Reading pages ────────────────────────────────────────────────────────────────────

/** Opens an Airbnb page and waits for it to load its data (Airbnb keeps some requests open, so not forever). */
export async function openAndSettle(page: Page, path: string) {
  await page.goto(`${AIRBNB.base}${path}`, { waitUntil: "domcontentloaded", timeout: 45_000 });
  await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
  await page.waitForTimeout(1_000);
}

/**
 * Runs `work` and returns the JSON Airbnb's page loaded from its own data API meanwhile. `work` gets that list as it
 * grows, for reading in steps (each step sees what has arrived so far).
 */
export async function collectData(page: Page, work: (soFar: unknown[]) => Promise<void>): Promise<unknown[]> {
  const bodies: unknown[] = [];
  const pending: Promise<void>[] = [];
  const onResponse = (r: Response) => {
    let u: URL;
    try { u = new URL(r.url()); } catch { return; }
    if (!hostAllowed(u.hostname, AIRBNB.hosts) || !u.pathname.startsWith("/api/")) return;
    if (!(r.headers()["content-type"] ?? "").includes("json")) return;
    pending.push(r.json().then((b) => { bodies.push(b); }, () => {}));
  };
  page.on("response", onResponse);
  try {
    await work(bodies);
  } finally {
    page.off("response", onResponse);
  }
  await Promise.all(pending);
  return bodies;
}

/**
 * Asks a long list for its next part, as a person would: presses a "Show more" button when there is one, else scrolls
 * to the end; then waits for what that loads.
 */
export async function loadMore(page: Page) {
  const button = page.getByRole("button", { name: /^(show|load) more/i }).first();
  if (await button.isVisible({ timeout: 500 }).catch(() => false)) await button.click().catch(() => {});
  else await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight)).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
  await page.waitForTimeout(500);
}

/** Opens a page and returns its data, or nothing when Airbnb sent us elsewhere (a page this account can't use). */
export async function readPage(page: Page, path: string): Promise<{ reached: boolean; bodies: unknown[] }> {
  const bodies = await collectData(page, () => openAndSettle(page, path));
  const reached = new URL(page.url()).pathname.startsWith(path);
  return { reached, bodies: reached ? bodies : [] };
}
