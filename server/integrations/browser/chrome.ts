/**
 * One Chrome for browser-session integrations (types.ts BrowserSessionAuth), started on first use and closed when no
 * window has been open for a while. A normal browser: no fingerprint changes and nothing that hides automation.
 *
 *   BROWSER_EXECUTABLE_PATH  Chrome / Chromium to use (else the usual install locations are tried)
 *   BROWSER_HEADLESS         "false" to run as a visible window (on a Linux server: on Xvfb's virtual screen, DISPLAY);
 *                            default hidden. Without a screen it runs hidden anyway (runHidden).
 *
 * A session can pass a proxy (a client's from the pool, ./proxy-pool.ts, or the platform's own from .env, ./proxy.ts);
 * without one it connects directly. The proxy is set on that one context (the browser itself is never launched with
 * one) and its password is never logged.
 *
 * Every page of a session is fenced: it only navigates to the provider's own sites, and requests to this server's
 * network (localhost, private and link-local addresses) are refused, so the window can't be used to reach them.
 *
 * A session that only reads data (a sync, not the owner's live window) can skip what only people look at: images,
 * fonts and video are never downloaded (dataOnly). Less to fetch through a slow proxy, fewer requests that can hang.
 */
import fs from "fs";
import net from "net";
import os from "os";
import path from "path";
import type { Browser, BrowserContext } from "playwright-core";
import { playwrightProxy, proxyLabel, redact, type ProxyConfig } from "./proxy";

const IDLE_CLOSE_MS = 5 * 60_000;
export const VIEWPORT = { width: 1280, height: 800 } as const;
/** What a dataOnly session doesn't download: only people look at these, a page's data never depends on them. */
const NOT_NEEDED_FOR_DATA = new Set(["image", "media", "font"]);

function candidates(): string[] {
  // Playwright's download folders (Windows, Linux): a development convenience; servers set BROWSER_EXECUTABLE_PATH.
  const playwrightCaches = [path.join(os.homedir(), "AppData", "Local", "ms-playwright"), path.join(os.homedir(), ".cache", "ms-playwright")];
  const build = (d: string) => Number(d.slice("chromium-".length)) || 0;
  const fromCache = playwrightCaches.flatMap((dir) => {
    try {
      return fs.readdirSync(dir).filter((d) => d.startsWith("chromium-")).sort((a, b) => build(b) - build(a))
        .flatMap((d) => [path.join(dir, d, "chrome-win64", "chrome.exe"), path.join(dir, d, "chrome-linux", "chrome"), path.join(dir, d, "chrome-linux64", "chrome")]);
    } catch {
      return [];
    }
  });
  return [
    process.env.BROWSER_EXECUTABLE_PATH ?? "",
    "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    ...fromCache,
  ].filter(Boolean);
}

/** The Chrome to start, or null when none is installed. */
export function chromePath(): string | null {
  return candidates().find((p) => fs.existsSync(p)) ?? null;
}

export const browserAvailable = () => chromePath() !== null;

let warnedNoScreen = false;

/**
 * Hidden unless BROWSER_HEADLESS=false. A visible window needs a screen: on Linux that is DISPLAY (on a server, Xvfb's
 * virtual screen). Without one Chrome can't start at all, so it runs hidden instead and says why once.
 */
export function runHidden(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): boolean {
  if (env.BROWSER_HEADLESS !== "false") return true;
  if (platform !== "linux" || env.DISPLAY) return false;
  if (!warnedNoScreen) {
    warnedNoScreen = true;
    console.warn("[Browser] BROWSER_HEADLESS=false but there is no screen (DISPLAY is not set, e.g. Xvfb isn't running): Chrome runs hidden");
  }
  return true;
}

let browser: Promise<Browser> | null = null;
let open = 0;
let idleTimer: NodeJS.Timeout | null = null;

async function getBrowser(): Promise<Browser> {
  if (!browser) {
    const executablePath = chromePath();
    if (!executablePath) throw new Error("No Chrome is installed on this server (set BROWSER_EXECUTABLE_PATH)");
    const { chromium } = await import("playwright-core");
    browser = chromium.launch({ executablePath, headless: runHidden() })
      .then((b) => { b.on("disconnected", () => { browser = null; }); return b; })
      .catch((e) => { browser = null; throw e; });
  }
  return browser;
}

function scheduleIdleClose() {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = null;
  if (open > 0) return;
  idleTimer = setTimeout(() => {
    const b = browser;
    browser = null;
    if (open === 0) void b?.then((x) => x.close()).catch(() => {});
  }, IDLE_CLOSE_MS);
  idleTimer.unref?.();
}

/** On shutdown: close the browser now (open windows and checks end with it). */
export async function closeBrowser() {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = null;
  const b = browser;
  browser = null;
  await b?.then((x) => x.close()).catch(() => {});
}

/** A site is allowed when it is one of the hosts or a subdomain of one. */
export function hostAllowed(hostname: string, allowed: string[]): boolean {
  const h = hostname.toLowerCase().replace(/\.$/, "");
  return allowed.some((a) => h === a || h.endsWith(`.${a}`));
}

/** localhost and private / link-local / unique-local addresses: never reachable from a session's page. */
export function isInternalHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal")) return true;
  if (net.isIPv4(h)) {
    const [a, b] = h.split(".").map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  if (net.isIPv6(h)) return h === "::1" || h === "::" || /^f[cd]/.test(h) || /^fe[89ab]/.test(h) || h.startsWith("::ffff:");
  return false;
}

/**
 * A browser context for one session (the stored cookies and local storage, if any), fenced to the provider's sites.
 * Close it when done; the browser itself closes after a while with nothing open.
 */
export async function openSessionContext(opts: {
  allowedHosts: string[];
  storageState?: string | null;
  locale?: string;
  timezoneId?: string;
  /** The proxy this session goes through; absent or null = direct connection. */
  proxy?: ProxyConfig | null;
  /** A page outside the allowed sites was refused (the tab stays where it was). */
  onBlockedPage?: (host: string) => void;
  /** Only reading data, nobody looks at the page: images, fonts and video are not downloaded. */
  dataOnly?: boolean;
}): Promise<BrowserContext> {
  const b = await getBrowser();
  const proxy = opts.proxy ? playwrightProxy(opts.proxy) : undefined;
  let context: BrowserContext;
  try {
    context = await b.newContext({
      viewport: VIEWPORT,
      reducedMotion: "reduce", // as a user with that setting: pages skip animations (less drawing, fewer live frames)
      locale: opts.locale ?? "en-US",
      ...(opts.timezoneId ? { timezoneId: opts.timezoneId } : {}),
      ...(opts.storageState ? { storageState: JSON.parse(opts.storageState) } : {}),
      ...(proxy ? { proxy } : {}),
    });
  } catch (e) {
    // Never the password, should Playwright echo the proxy settings.
    const secret = opts.proxy?.password;
    const text = secret ? redact(e).split(secret).join("***") : redact(e);
    throw new Error(`Could not open browser context${opts.proxy ? ` with proxy ${proxyLabel(opts.proxy)}` : ""}: ${text}`);
  }
  open++;
  if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
  context.on("close", () => { open = Math.max(0, open - 1); scheduleIdleClose(); });
  await context.route("**/*", (route) => {
    const req = route.request();
    let url: URL;
    try { url = new URL(req.url()); } catch { return route.abort(); }
    if (url.protocol === "data:" || url.protocol === "blob:") return route.continue();
    if (!/^(https?|wss?):$/.test(url.protocol)) return route.abort();
    const allowed = hostAllowed(url.hostname, opts.allowedHosts);
    const page = req.isNavigationRequest() && isMainFrame(req);
    // Internal addresses: never, except a test provider's own local site outside production.
    // Pages (not their images, scripts …) stay on the provider's own sites.
    const refused = (isInternalHost(url.hostname) && !(allowed && process.env.NODE_ENV !== "production")) || (page && !allowed);
    if (refused) {
      if (!page) return route.abort("blockedbyclient");
      // A refused page answers "204 No Content": the tab stays on the page it was on (an abort would show an error page).
      opts.onBlockedPage?.(url.hostname);
      return route.fulfill({ status: 204, body: "" });
    }
    if (opts.dataOnly && NOT_NEEDED_FOR_DATA.has(req.resourceType())) return route.abort("blockedbyclient");
    return route.continue();
  });
  return context;
}

/**
 * A browser failure that says the site or the network couldn't be reached, not that anything is wrong with the
 * session: Chrome's network errors (net::ERR_TIMED_OUT, net::ERR_NETWORK_CHANGED …), Playwright's timeouts, and a
 * page or browser that closed underneath (Chrome crashed or was stopped).
 */
export function isNetworkFailure(e: unknown): boolean {
  if (!(e instanceof Error)) return false;
  if (e.name === "TimeoutError") return true;
  return /net::ERR_[A-Z_]+|Timeout \d+ms exceeded|Target page, context or browser has been closed|Target closed|Browser has been closed/.test(e.message);
}

function isMainFrame(req: import("playwright-core").Request): boolean {
  try {
    const frame = req.frame();
    return frame === frame.page().mainFrame();
  } catch {
    return false; // service worker requests have no frame
  }
}

/**
 * Runs fn with a fenced context and always closes it. With a signal (a sync's time limit), the context is also closed
 * as soon as the signal aborts: every page call still waiting then fails, so fn stops instead of hanging on.
 */
export async function withSessionContext<T>(
  opts: Parameters<typeof openSessionContext>[0],
  fn: (context: BrowserContext) => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  signal?.throwIfAborted();
  const context = await openSessionContext(opts);
  const close = () => void context.close().catch(() => {});
  signal?.addEventListener("abort", close, { once: true });
  try {
    signal?.throwIfAborted(); // aborted while the context was opening
    return await fn(context);
  } finally {
    signal?.removeEventListener("abort", close);
    await context.close().catch(() => {});
  }
}
