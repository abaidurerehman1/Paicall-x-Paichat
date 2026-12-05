/**
 * Near-instant Airbnb messages. Airbnb doesn't tell anyone outside when a guest writes, but its own inbox page keeps
 * itself current, so for each connected Airbnb account one inbox page stays open in the stored session, as a host's
 * open inbox tab would. When the data that page receives shows a new message, the connection's sync runs at once
 * (integrations/sync.ts syncSoon), which imports it and lets the AI answer; the sync does all the work, this only says
 * "now". The page is also reloaded every AIRBNB_WATCH_REFRESH_SECONDS (default 60) in case an update was missed, and
 * the regular sync every few minutes stays as the safety net.
 *
 *   AIRBNB_LIVE_WATCH                 "false" switches this off (the regular sync alone then)
 *   AIRBNB_WATCH_REFRESH_SECONDS      reload interval of the open page (default 60, at least 15)
 *   AIRBNB_WATCH_MAX                  open pages per server at most (default 10; others rely on the regular sync)
 *   AIRBNB_WATCH_RECONCILE_SECONDS    how often watchers are started / stopped to match the connections (default 30)
 *
 * Only working connections whose inbox is known (after their first sync) are watched. A page that ends up anywhere but
 * the inbox (signed out, "confirm it's you", Airbnb's access quota) stops its watcher and asks for a sync, whose session
 * check reports it to the owner; nothing here signs in or retries on its own. Each page goes through its client's
 * proxy like the rest of their Airbnb (browser/proxy-pool.ts); while that proxy (a tunnel) is down, that client's page
 * isn't kept open and reopens once it is back.
 */
import type { BrowserContext, Page, Response } from "playwright-core";
import { pool } from "../../db";
import { browserAvailable, hostAllowed, openSessionContext } from "../browser/chrome";
import { AIRBNB, airbnbProxyId, openAndSettle, readEmbeddedData, sessionUsableHere } from "./airbnb-site";
import { proxyProblem, type ProxyConfig } from "../browser/proxy";
import { proxyForConnection } from "../browser/proxy-pool";
import { parseAirbnbData } from "./airbnb-data";
import type { AirbnbInbox } from "./airbnb-sync";

const seconds = (name: string, fallback: number, min: number) => Math.max(min, Number(process.env[name]) || fallback) * 1000;
const REFRESH_MS = seconds("AIRBNB_WATCH_REFRESH_SECONDS", 60, 15);
const RECONCILE_MS = seconds("AIRBNB_WATCH_RECONCILE_SECONDS", 30, 1);
const MAX_WATCHERS = Math.max(1, Number(process.env.AIRBNB_WATCH_MAX) || 10);
/** Guests often send several lines at once: one sync for them. */
const DEBOUNCE_MS = 1_500;
/** Reloads failing in a row before the watcher gives up (the next reconcile starts a fresh one). */
const MAX_FAILURES = 3;

/** One open Airbnb inbox page for one connection. */
class InboxWatcher {
  private context: BrowserContext | null = null;
  private page: Page | null = null;
  private refreshTimer: NodeJS.Timeout | null = null;
  private debounceTimer: NodeJS.Timeout | null = null;
  private watching = false;
  private stopped = false;
  private failures = 0;
  /** What the page has shown so far: message ids, and each thread's latest message time. */
  private seenMessages = new Set<string>();
  private threadLatest = new Map<string, number>();

  constructor(readonly connectionId: string, readonly inbox: AirbnbInbox, private readonly onStop: () => void) {}

  private get path() {
    return this.inbox === "guest" ? AIRBNB.guestInboxPath : AIRBNB.hostInboxPath;
  }

  async start(storageState: string, proxy: ProxyConfig | null) {
    // Only its data is read (nobody looks at this page): no images, fonts or video.
    this.context = await openSessionContext({ allowedHosts: AIRBNB.hosts, storageState, proxy, dataOnly: true });
    this.page = await this.context.newPage();
    this.page.on("response", (r) => void this.onResponse(r));
    // Airbnb may push updates over a socket: anything in them that reads as messages counts too.
    this.page.on("websocket", (ws) => ws.on("framereceived", (f) => this.onFrame(f.payload)));
    // What the first load shows is the starting point: only what comes after it is news.
    if (!(await this.load())) return;
    this.watching = true;
    this.refreshTimer = setInterval(() => void this.refresh(), REFRESH_MS);
    this.refreshTimer.unref?.();
  }

  async stop() {
    if (this.stopped) return;
    this.stopped = true;
    if (this.refreshTimer) clearInterval(this.refreshTimer);
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    await this.context?.close().catch(() => {});
    this.onStop();
  }

  /** Opens (or reopens) the inbox. false when Airbnb sent the page elsewhere: the watcher has stopped. */
  private async load(): Promise<boolean> {
    await openAndSettle(this.page!, this.path);
    if (new URL(this.page!.url()).pathname.startsWith(this.path)) {
      // The conversations may be built into the page instead of loaded from Airbnb's API (airbnb-site.ts).
      for (const body of await readEmbeddedData(this.page!)) this.observe(body);
      return true;
    }
    // Signed out, a check to complete, or a quota page: the sync's session check tells the owner what it is.
    await this.stop();
    await requestSync(this.connectionId);
    return false;
  }

  private async refresh() {
    if (this.stopped) return;
    try {
      if (!(await this.load())) return;
      this.failures = 0;
      await this.keepSession();
    } catch (e) {
      if (++this.failures >= MAX_FAILURES) {
        console.warn(`[Airbnb] inbox watcher for ${this.connectionId} stopped after ${MAX_FAILURES} failed reloads:`, e instanceof Error ? e.message : e);
        await this.stop();
      }
    }
  }

  /** Sites renew their cookies as pages are used: keep the renewed, still signed-in session. */
  private async keepSession() {
    const state = JSON.stringify(await this.context!.storageState());
    const { storeAccessToken } = await import("../service");
    await storeAccessToken(this.connectionId, state, null);
  }

  private async onResponse(r: Response) {
    let u: URL;
    try { u = new URL(r.url()); } catch { return; }
    if (!hostAllowed(u.hostname, AIRBNB.hosts) || !u.pathname.startsWith("/api/")) return;
    if (!(r.headers()["content-type"] ?? "").includes("json")) return;
    const body = await r.json().catch(() => null);
    if (body) this.observe(body);
  }

  private onFrame(payload: string | Buffer) {
    try { this.observe(JSON.parse(String(payload))); } catch { /* not JSON */ }
  }

  /** Notes what the page shows; anything new after the first load asks for a sync. */
  private observe(body: unknown) {
    const data = parseAirbnbData([body]);
    let news = false;
    for (const m of data.messages) {
      if (this.seenMessages.has(m.id)) continue;
      this.seenMessages.add(m.id);
      news = true;
    }
    for (const t of data.threads) {
      const latest = t.lastMessageAt?.getTime() ?? 0;
      const known = this.threadLatest.get(t.id);
      if (known !== undefined && latest <= known) continue;
      this.threadLatest.set(t.id, Math.max(latest, known ?? 0));
      news = true;
    }
    if (news && this.watching && !this.stopped) this.syncSoon();
  }

  private syncSoon() {
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    this.debounceTimer = setTimeout(() => void requestSync(this.connectionId), DEBOUNCE_MS);
  }
}

async function requestSync(connectionId: string) {
  const { syncSoon } = await import("../sync");
  await syncSoon(connectionId).catch((e) => console.warn("[Airbnb] could not start a sync:", e?.message ?? e));
}

// ── Keeping one watcher per working connection ──────────────────────────────────────

const watchers = new Map<string, InboxWatcher>();
let timer: NodeJS.Timeout | null = null;
let reconciling = false;

/** Working Airbnb connections whose inbox is known, while the platform has Airbnb switched on. */
async function wantedConnections(): Promise<Map<string, AirbnbInbox>> {
  const { rows } = await pool.query(
    `SELECT c.id, c.sync_cursor->>'inbox' AS inbox FROM integration_connections c
     JOIN integrations i ON i.provider = c.provider AND i.enabled
     WHERE c.provider = 'airbnb' AND c.status = 'connected' AND c.sync_cursor->>'inbox' IN ('host', 'guest')
     ORDER BY c.connected_at LIMIT $1`,
    [MAX_WATCHERS]);
  return new Map(rows.map((r: any) => [r.id, r.inbox as AirbnbInbox]));
}

async function reconcile() {
  if (reconciling) return;
  reconciling = true;
  try {
    const wanted = browserAvailable() ? await wantedConnections() : new Map<string, AirbnbInbox>();
    for (const [id, w] of watchers) if (wanted.get(id) !== w.inbox) await w.stop();
    for (const [id, inbox] of wanted) {
      if (watchers.has(id)) continue;
      // That client's address; while it can't be reached (their tunnel is closed), no page until it is back.
      const proxy = await proxyForConnection(id, airbnbProxyId());
      if (await proxyProblem(proxy)) continue;
      const { getAccessToken } = await import("../service");
      const state = await getAccessToken(id).catch(() => null);
      if (!state || !sessionUsableHere(state)) continue;
      const w = new InboxWatcher(id, inbox, () => { if (watchers.get(id) === w) watchers.delete(id); });
      watchers.set(id, w);
      w.start(state, proxy).catch(async (e) => {
        console.warn(`[Airbnb] inbox watcher for ${id} did not start:`, e instanceof Error ? e.message : e);
        await w.stop();
      });
    }
  } catch (e) {
    console.error("[Airbnb] inbox watchers could not be updated:", e);
  } finally {
    reconciling = false;
  }
}

export function startAirbnbLiveWatch() {
  if (timer || process.env.AIRBNB_LIVE_WATCH === "false") return;
  timer = setInterval(() => void reconcile(), RECONCILE_MS);
  timer.unref?.();
  setTimeout(() => void reconcile(), Math.min(RECONCILE_MS, 5_000)).unref?.();
}

export async function stopAirbnbLiveWatch() {
  if (timer) clearInterval(timer);
  timer = null;
  await Promise.all([...watchers.values()].map((w) => w.stop()));
}

/** For tests and the admin: which connections have an open inbox page. */
export const watchedConnections = () => [...watchers.keys()];
