/**
 * What we rely on from Airbnb's website, in one place: its addresses, how to tell a signed-in session from a signed-out
 * one, and how to open a page and keep the data it loads. When Airbnb changes its site, the fix belongs here (pages and
 * checks) or in ./airbnb-data.ts (the data itself).
 */
import type { Page, Request, Response } from "playwright-core";
import { hostAllowed, isNetworkFailure } from "../browser/chrome";
import { TemporarySyncError } from "../types";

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
 * Each client's Airbnb goes through their own proxy from the platform's pool (browser/proxy-pool.ts). AIRBNB_PROXY is
 * the platform's own for a client without one (an empty pool): "tunnel" (a computer's own internet through an SSH
 * tunnel) or a proxy provider's address "host:port:username:password" (browser/proxy.ts); unset = direct. Always the
 * same address per account: Airbnb distrusts a session whose address keeps changing.
 */
export function airbnbProxyId(): string | undefined {
  return process.env.AIRBNB_PROXY?.trim() || undefined;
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

/**
 * How long the account page may take to draw itself after it loaded. Airbnb's pages are built by their scripts after
 * the document arrives: through a proxy on a busy server that took over 10 seconds, and the check read an empty page.
 */
const CHECK_DRAW_TIMEOUT_MS = 30_000;
const CHECK_LOOK_EVERY_MS = 250;

/** The account page didn't load, even after a reload: the network or the proxy, retried, never a broken connection. */
export const AIRBNB_PAGE_NOT_LOADED =
  "Airbnb's account page did not load (a blank page or a dropped connection), also after a reload. The network or the proxy is slow right now; it will be retried.";

/**
 * Opens the signed-in-only page and classifies the final page, including navigation and check failures. A page that
 * didn't load at all (blank, or Chrome's own error page) is opened once more; still not loaded, it is a
 * TemporarySyncError. A page that loaded without the account marker stays "error": that one may be Airbnb's change.
 */
export async function checkAirbnbSession(page: Page): Promise<AirbnbPageState> {
  for (let attempt = 1; ; attempt++) {
    const check = await openCheckPage(page);
    if (check.state !== "error") return check.state;
    await logInconclusiveCheck(page, check.response, check.loaded);
    if (check.loaded) return "error";
    if (attempt >= 2 || page.isClosed()) throw new TemporarySyncError(AIRBNB_PAGE_NOT_LOADED);
  }
}

type CheckPage = { state: AirbnbPageState; response: Response | null; loaded: boolean };

/** One try of the check: open the account page, wait for its answer, classify it. */
async function openCheckPage(page: Page): Promise<CheckPage> {
  let response: Response | null = null;
  try {
    response = await gotoWithRetry(page, AIRBNB.signedInCheckUrl, 30_000);
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e);
    throw new AirbnbSessionCheckError(`Could not open Airbnb's account check: ${reason}`);
  }
  await waitForCheckAnswer(page);
  let pageText = "";
  try { pageText = (await page.locator("body").innerText({ timeout: 5_000 })) ?? ""; } catch { /* page may have navigated again */ }
  // isVisible() looks once, without waiting: the wait is above.
  const signedInMarker = await page.locator(AIRBNB.signedInSelector).first().isVisible().catch(() => false);
  const signInForm = signedInMarker ? false : await page.locator(AIRBNB.signInFormSelector).first().isVisible().catch(() => false);
  const state = airbnbPageState(page.url(), { status: response?.status() ?? null, signedInMarker, signInForm, pageText });
  return { state, response, loaded: pageLoaded(page.url(), pageText) };
}

/**
 * Whether a page loaded at all: not Chrome's own error page ("This site can't be reached", "Your connection was
 * interrupted") and showing some text. Airbnb draws its pages with scripts; when one of them doesn't arrive through
 * the proxy, the page stays an empty shell (seen on live: no headings, only Airbnb's "linaria-injector" style tag).
 */
export function pageLoaded(url: string, pageText: string): boolean {
  return !url.startsWith("chrome-error:") && pageText.trim() !== "";
}

/**
 * Waits until the page answers the check: it shows the account page or a sign-in form, or its address is a sign-in or
 * "confirm it's you" page (Airbnb's sign-in page asks for a phone or email first, no password box yet). A page that
 * does neither in time (an error page, one still drawing) is classified as it stands.
 */
async function waitForCheckAnswer(page: Page) {
  const answer = page.locator(`${AIRBNB.signedInSelector}, ${AIRBNB.signInFormSelector}`).first();
  for (let look = 0; look < CHECK_DRAW_TIMEOUT_MS / CHECK_LOOK_EVERY_MS && !page.isClosed(); look++) {
    const byAddress = airbnbPageState(page.url());
    if (byAddress === "signed_out" || byAddress === "verification") return;
    if (await answer.isVisible().catch(() => false)) return;
    await page.waitForTimeout(CHECK_LOOK_EVERY_MS);
  }
}

/** Airbnb may have changed its markup: logs what the page showed (headings, test ids, no page text). */
async function logInconclusiveCheck(page: Page, response: Response | null, loaded: boolean) {
  let seen: Record<string, unknown> | null = null;
  try {
    seen = await page.evaluate(() => ({
      h1: [...document.querySelectorAll("h1, h2")].slice(0, 6).map((h) => (h.textContent ?? "").trim().slice(0, 60)),
      testIds: [...new Set([...document.querySelectorAll("[data-testid]")].map((e) => e.getAttribute("data-testid")))].slice(0, 25),
    }));
  } catch { /* diagnostics only */ }
  console.warn("[Airbnb] signed-in check inconclusive", JSON.stringify({ url: page.url().split("?")[0], status: response?.status() ?? null, loaded, ...seen }));
}

// ── Reading pages ────────────────────────────────────────────────────────────────────

/** Tries of one page before the sync gives up on it, and the pauses between them. */
const NAVIGATION_RETRY_PAUSES_MS = [2_000, 5_000];

/**
 * page.goto, tried again when the network failed (a proxy that dropped or stalled, Chrome's "network changed"): a page
 * that loads on its second try is an ordinary moment on a shared proxy, not a failed sync. Any other failure, and a
 * page that has been closed (the run was stopped), is thrown at once.
 */
export async function gotoWithRetry(page: Page, url: string, timeout: number): Promise<Response | null> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await page.goto(url, { waitUntil: "domcontentloaded", timeout });
    } catch (e) {
      if (attempt >= NAVIGATION_RETRY_PAUSES_MS.length || page.isClosed() || !isNetworkFailure(e)) throw e;
      await page.waitForTimeout(NAVIGATION_RETRY_PAUSES_MS[attempt]);
    }
  }
}

/** A request to Airbnb's own data API (the JSON its pages load: messages, listings, reservations). */
function isAirbnbData(url: string): boolean {
  try {
    const u = new URL(url);
    return hostAllowed(u.hostname, AIRBNB.hosts) && u.pathname.startsWith("/api/");
  } catch {
    return false;
  }
}

const DATA_LOOK_EVERY_MS = 250;

/**
 * Runs `action` (opening a page, asking for more of a list) and then waits until the page has its data: no request to
 * Airbnb's data API still open and none started or answered for quietMs, or maxMs at most. Requests are followed from
 * before the action, so one it started is waited for too. The browser's own "network idle" never comes on Airbnb (it
 * keeps live connections open, so every wait ran to its full timeout); its data requests do settle once the page has
 * what it shows.
 */
export async function withDataSettled<T>(page: Page, action: () => Promise<T>, { quietMs = 2_500, maxMs = 20_000 } = {}): Promise<T> {
  const open = new Set<Request>();
  let lastActivity = Date.now();
  const started = (r: Request) => { if (isAirbnbData(r.url())) { open.add(r); lastActivity = Date.now(); } };
  const ended = (r: Request) => { if (open.delete(r)) lastActivity = Date.now(); };
  page.on("request", started);
  page.on("requestfinished", ended);
  page.on("requestfailed", ended);
  try {
    const result = await action();
    lastActivity = Math.max(lastActivity, Date.now());
    const deadline = Date.now() + maxMs;
    for (let look = 0; look <= maxMs / DATA_LOOK_EVERY_MS && !page.isClosed(); look++) {
      const now = Date.now();
      if (now >= deadline || (open.size === 0 && now - lastActivity >= quietMs)) break;
      await page.waitForTimeout(Math.min(DATA_LOOK_EVERY_MS, deadline - now));
    }
    return result;
  } finally {
    page.off("request", started);
    page.off("requestfinished", ended);
    page.off("requestfailed", ended);
  }
}

/**
 * The address of an Airbnb page on the site the session is already on: Airbnb sends each visitor to their country's
 * site (airbnb.ae through a UAE address), so asking that site directly saves a redirect on every page.
 */
function airbnbUrl(page: Page, path: string): string {
  try {
    const u = new URL(page.url());
    if (u.hostname === new URL(AIRBNB.base).hostname || AIRBNB.hosts.some((h) => u.hostname === `www.${h}`)) return `${u.origin}${path}`;
  } catch { /* a blank or unparsable page: the default site */ }
  return `${AIRBNB.base}${path}`;
}

/** Opens an Airbnb page and waits until it has loaded its data. */
export async function openAndSettle(page: Page, path: string) {
  await withDataSettled(page, () => gotoWithRetry(page, airbnbUrl(page, path), 45_000));
}

/**
 * How long one data answer may take to arrive in full. Without a limit, one answer that stalls halfway (a proxy that
 * stops sending) would keep the sync waiting for ever; past it, that answer is left out and the rest is read.
 */
const DATA_BODY_TIMEOUT_MS = 15_000;

/** The promise's value, or `fallback` once ms have passed without one (or if it fails). */
async function within<T, F>(promise: Promise<T>, ms: number, fallback: F): Promise<T | F> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<F>((resolve) => { timer = setTimeout(() => resolve(fallback), ms); });
  try {
    return await Promise.race([promise.catch(() => fallback), late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Runs `work` and returns the JSON Airbnb's page loaded from its own data API meanwhile. `work` gets that list as it
 * grows, for reading in steps (each step sees what has arrived so far).
 */
export async function collectData(page: Page, work: (soFar: unknown[]) => Promise<void>, bodyTimeoutMs = DATA_BODY_TIMEOUT_MS): Promise<unknown[]> {
  const bodies: unknown[] = [];
  const pending: Promise<void>[] = [];
  const missing = Symbol("missing");
  const onResponse = (r: Response) => {
    if (!isAirbnbData(r.url())) return;
    if (!(r.headers()["content-type"] ?? "").includes("json")) return;
    pending.push(within(r.json(), bodyTimeoutMs, missing).then((b) => { if (b !== missing) bodies.push(b); }));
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
  await withDataSettled(page, async () => {
    if (await button.isVisible().catch(() => false)) await button.click().catch(() => {});
    else await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight)).catch(() => {});
  }, { quietMs: 1_500, maxMs: 8_000 });
}

/** Opens a page and returns its data, or nothing when Airbnb sent us elsewhere (a page this account can't use). */
export async function readPage(page: Page, path: string): Promise<{ reached: boolean; bodies: unknown[] }> {
  const loaded = await collectData(page, () => openAndSettle(page, path));
  const reached = new URL(page.url()).pathname.startsWith(path);
  if (!reached) return { reached, bodies: [] };
  return { reached, bodies: [...loaded, ...(await readEmbeddedData(page))] };
}

/** Airbnb's own blocks of page data: <script id="data-deferred-state-0" type="application/json">. */
const EMBEDDED_DATA_SELECTOR = 'script[id^="data-deferred-state"][type="application/json"]';

/**
 * The data Airbnb built into the page itself. Airbnb often sends a page with its data already inside (its
 * "niobeClientData": the same answers its data API gives, keyed by query) and then never asks the API for them, so
 * reading only the API's answers can see an inbox with no conversations at all. A block that isn't JSON is skipped.
 */
export async function readEmbeddedData(page: Page): Promise<unknown[]> {
  const blocks = await page.locator(EMBEDDED_DATA_SELECTOR).allTextContents().catch(() => [] as string[]);
  return blocks.flatMap((text) => {
    try {
      return [JSON.parse(text) as unknown];
    } catch {
      return [];
    }
  });
}
