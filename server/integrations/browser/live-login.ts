/**
 * The live sign-in window for browser-session providers (types.ts BrowserSessionAuth). The owner signs in on the
 * provider's own site, in a real browser on this server shown inside the app; they complete every step themselves
 * (password, codes, checks). Nothing is typed or clicked for them.
 *
 *   start    a fenced context (./chrome.ts) on the provider's sign-in page; one window per account, a few per server;
 *            closed after 10 minutes
 *   frames   the page as JPEG frames (Chrome's screencast) to the owner's socket (./realtime.ts): scaled down, at most
 *            10 a second (Chrome makes the next one only after the last is acknowledged), so a small server and a
 *            slow connection keep up
 *   input    clicks, typing, a few keys and scrolling from the owner, applied to the page
 *   finish   provider.identify(): signed in → the session is stored (connectWithBrowserSession); not yet → keep going
 *   cancel   closes the window; nothing is stored
 */
import crypto from "crypto";
import type { BrowserContext, CDPSession, Page } from "playwright-core";
import { getProvider } from "../registry";
import { connectWithBrowserSession, IntegrationError, platformCredentials } from "../service";
import { ConnectionBrokenError } from "../types";
import { openSessionContext, VIEWPORT } from "./chrome";
import { cancelDesktopLogin, closeAllDesktopLogins, desktopLoginEnabled, finishDesktopLogin, isDesktopSession, startDesktopLogin } from "./desktop-login";
import { proxyProblem } from "./proxy";
import { ProxyPoolError, proxyForSignIn } from "./proxy-pool";

const SESSION_TTL_MS = 10 * 60_000;
const MAX_WINDOWS = 3;
/**
 * The live picture: 70% of the page and well compressed (clicks are fractions, so the size doesn't matter). Small
 * frames keep clicks feeling quick on a small server, where encoding competes with the page for the CPU.
 */
const SCREENCAST = { format: "jpeg", quality: 40, maxWidth: 896, maxHeight: 560, everyNthFrame: 1 } as const;
const MIN_FRAME_MS = 100;
const KEYS = new Set(["Enter", "Tab", "Backspace", "Delete", "Escape", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End"]);

export type LiveMessage =
  | { type: "frame"; data: string; width: number; height: number }
  | { type: "notice"; message: string }
  | { type: "closed"; reason: "finished" | "cancelled" | "timeout" | "error" };

export type LiveInput =
  | { type: "click"; x: number; y: number } // fractions of the frame, 0..1
  | { type: "type"; text: string }
  | { type: "key"; key: string }
  | { type: "scroll"; dy: number };

interface LiveSession {
  id: string;
  userId: string;
  providerId: string;
  context: BrowserContext;
  page: Page;
  cdp: CDPSession;
  listeners: Set<(m: LiveMessage) => void>;
  lastFrame: Extract<LiveMessage, { type: "frame" }> | null;
  timer: NodeJS.Timeout;
  busy: Promise<unknown>;
  /** While finish() opens its own check tab (not a pop-up to close). */
  checking: boolean;
}

const sessions = new Map<string, LiveSession>();

function emit(s: LiveSession, m: LiveMessage) {
  if (m.type === "frame") s.lastFrame = m;
  for (const l of s.listeners) {
    try { l(m); } catch { /* a closed socket */ }
  }
}

async function close(s: LiveSession, reason: Extract<LiveMessage, { type: "closed" }>["reason"]) {
  if (!sessions.delete(s.id)) return;
  clearTimeout(s.timer);
  emit(s, { type: "closed", reason });
  s.listeners.clear();
  await s.context.close().catch(() => {});
}

function owned(sessionId: string, userId: string): LiveSession {
  const s = sessions.get(sessionId);
  if (!s || s.userId !== userId) throw new IntegrationError(404, "This sign-in window has closed. Start again.", "LIVE_LOGIN_GONE");
  return s;
}

/** Opens the provider's sign-in page in a new live window (closing this account's previous one). */
export async function startLiveLogin(userId: string, providerId: string): Promise<{ sessionId: string; mode: "live" | "desktop"; width?: number; height?: number; instructions: string | null }> {
  const p = getProvider(providerId);
  if (!p?.browserSession) throw new IntegrationError(404, "Unknown provider", "UNKNOWN_PROVIDER");
  const creds = await platformCredentials(p);
  if (!creds.enabled) throw new IntegrationError(403, `${p.name} is switched off by the platform admin`, "PROVIDER_DISABLED");
  if (!creds.configured) throw new IntegrationError(503, "The browser for signing in isn't installed on this server", "BROWSER_MISSING");
  // On a computer with a screen (local use): a real Chrome window the owner signs in to, not the streamed one.
  // The test provider's fake site always uses the streamed window (the e2e suite drives it).
  if (desktopLoginEnabled() && providerId !== "test_browser") return startDesktopLogin(userId, p);
  for (const s of [...sessions.values()]) if (s.userId === userId) await close(s, "cancelled");
  if (sessions.size >= MAX_WINDOWS) throw new IntegrationError(429, "Too many sign-in windows are open right now. Try again in a few minutes.", "LIVE_LOGIN_BUSY");

  const auth = p.browserSession;
  // The client's own address for this provider (taken from the pool on their first sign-in), else the platform's.
  let proxy;
  try {
    proxy = await proxyForSignIn(userId, providerId, auth.proxyId);
  } catch (e) {
    if (e instanceof ProxyPoolError) throw new IntegrationError(e.status, e.message, "PROXY_POOL_FULL");
    throw e;
  }
  // A tunnel that isn't open would show Chrome's own error page in the window: say what to do instead.
  const problem = await proxyProblem(proxy);
  if (problem) throw new IntegrationError(503, `${problem} Then connect ${p.name} again.`, "PROXY_UNREACHABLE");
  let notify = (_host: string) => {};
  const context = await openSessionContext({ allowedHosts: auth.allowedHosts, proxy, onBlockedPage: (host) => notify(host) });
  try {
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    const s: LiveSession = {
      id: crypto.randomUUID(), userId, providerId, context, page, cdp, listeners: new Set(), lastFrame: null, busy: Promise.resolve(), checking: false,
      timer: setTimeout(() => void close(s, "timeout"), SESSION_TTL_MS),
    };
    s.timer.unref?.();
    notify = (host) => emit(s, { type: "notice", message: `Only ${p.name}'s own pages open here (${host} was not opened).` });
    sessions.set(s.id, s);
    let lastAck = 0;
    cdp.on("Page.screencastFrame", (f: any) => {
      emit(s, { type: "frame", data: f.data, width: f.metadata?.deviceWidth ?? VIEWPORT.width, height: f.metadata?.deviceHeight ?? VIEWPORT.height });
      // Acknowledging asks Chrome for the next frame: spaced out, so busy pages (animations) don't flood the socket.
      const wait = Math.max(0, lastAck + MIN_FRAME_MS - Date.now());
      setTimeout(() => {
        lastAck = Date.now();
        cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {});
      }, wait);
    });
    // Pop-ups (e.g. "Continue with Google") would open where the owner can't see them.
    context.on("page", (popup) => {
      if (popup === page || s.checking) return;
      void popup.close().catch(() => {});
      emit(s, { type: "notice", message: "Pop-up windows can't be shown here: sign in with your email or phone instead." });
    });
    page.on("close", () => void close(s, "error"));
    await cdp.send("Page.startScreencast", SCREENCAST);
    await page.goto(auth.loginUrl, { waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => {
      emit(s, { type: "notice", message: "The sign-in page is slow to load; it may still appear." });
    });
    return { sessionId: s.id, mode: "live", width: VIEWPORT.width, height: VIEWPORT.height, instructions: auth.instructions ?? null };
  } catch (e) {
    await context.close().catch(() => {});
    throw e;
  }
}

/** The owner's socket listens to a window (the last frame is sent at once). Returns the unsubscribe function. */
export function watchLiveLogin(sessionId: string, userId: string, listener: (m: LiveMessage) => void): () => void {
  const s = owned(sessionId, userId);
  s.listeners.add(listener);
  if (s.lastFrame) listener(s.lastFrame);
  return () => { s.listeners.delete(listener); };
}

/** Validates one input from the browser; null when it isn't a supported, well-formed input. */
export function parseLiveInput(raw: unknown): LiveInput | null {
  const m = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
  if (!m) return null;
  const frac = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1 ? v : null);
  if (m.type === "click") {
    const x = frac(m.x), y = frac(m.y);
    return x === null || y === null ? null : { type: "click", x, y };
  }
  if (m.type === "type") return typeof m.text === "string" && m.text.length > 0 && m.text.length <= 200 ? { type: "type", text: m.text } : null;
  if (m.type === "key") return typeof m.key === "string" && KEYS.has(m.key) ? { type: "key", key: m.key } : null;
  if (m.type === "scroll") return typeof m.dy === "number" && Number.isFinite(m.dy) ? { type: "scroll", dy: Math.max(-2000, Math.min(2000, m.dy)) } : null;
  return null;
}

/** Applies the owner's input to the page, one at a time in order. */
export function applyLiveInput(sessionId: string, userId: string, input: LiveInput): Promise<void> {
  const s = owned(sessionId, userId);
  const run = async () => {
    const { page } = s;
    if (input.type === "click") await page.mouse.click(Math.round(input.x * VIEWPORT.width), Math.round(input.y * VIEWPORT.height));
    else if (input.type === "type") await page.keyboard.type(input.text);
    else if (input.type === "key") await page.keyboard.press(input.key);
    else await page.mouse.wheel(0, input.dy);
  };
  const next = s.busy.then(run, run);
  s.busy = next.catch(() => {});
  return next.catch(() => {});
}

/** The owner says they've signed in: checked with the provider; when signed in, the session is stored. */
export async function finishLiveLogin(sessionId: string, userId: string): Promise<{ connected: true; connection: unknown } | { connected: false; message: string }> {
  if (isDesktopSession(sessionId)) {
    const r = await finishDesktopLogin(sessionId, userId);
    if (!r.account) return { connected: false, message: r.message };
    const connection = await connectWithBrowserSession(userId, r.providerId, { storageState: r.storageState, account: r.account });
    await r.done();
    return { connected: true, connection };
  }
  const s = owned(sessionId, userId);
  const p = getProvider(s.providerId)!;
  await s.busy;
  // Checked in a tab of its own, so the owner's page (perhaps half way through a code) stays as it is.
  s.checking = true;
  let account;
  try {
    const probe = await s.context.newPage();
    try {
      account = await p.browserSession!.identify(probe);
    } finally {
      await probe.close().catch(() => {});
    }
  } catch (e) {
    // A failed check (timeout, network error, provider error) is not the same as "not signed in yet": say so, and
    // leave the window open so the owner can press the button again. A provider-side hard stop (such as Airbnb's
    // access quota) is different: give the owner that exact reason instead of telling them to retry immediately.
    const reason = e instanceof Error ? e.message : String(e);
    if (e instanceof ConnectionBrokenError) return { connected: false, message: reason };
    return { connected: false, message: `Couldn't check your sign-in with ${p.name}: ${reason} Please try again in a moment.` };
  } finally {
    s.checking = false;
  }
  if (!account) return { connected: false, message: `You're not signed in to ${p.name} yet. Finish signing in (including any code they send), then press "I'm signed in".` };
  const storageState = JSON.stringify(await s.context.storageState());
  const connection = await connectWithBrowserSession(userId, s.providerId, { storageState, account });
  await close(s, "finished");
  return { connected: true, connection };
}

export async function cancelLiveLogin(sessionId: string, userId: string) {
  if (isDesktopSession(sessionId)) return cancelDesktopLogin(sessionId, userId);
  const s = sessions.get(sessionId);
  if (s && s.userId === userId) await close(s, "cancelled");
}

/** For shutdown and tests. */
export async function closeAllLiveLogins() {
  await closeAllDesktopLogins();
  await Promise.all([...sessions.values()].map((s) => close(s, "cancelled")));
}
