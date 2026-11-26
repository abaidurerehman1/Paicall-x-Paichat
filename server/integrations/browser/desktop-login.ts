/**
 * Sign-in in a real Chrome window on this computer (instead of the live window streamed into the app), for local use
 * where the app runs on the owner's own machine with a screen. Some sites (Airbnb) refuse sign-ins from the
 * automated, streamed browser; here Chrome is started as a normal browser (its own fresh profile, no automation
 * switches) and the owner signs in in it. Only when they press "I'm signed in" does the server attach to that Chrome
 * (DevTools on 127.0.0.1), check the sign-in with provider.identify() and store the session's cookies encrypted.
 *
 *   BROWSER_LOGIN_MODE  "desktop" | "live". Default: desktop outside production on Windows / macOS (or Linux with a
 *                       display), live everywhere else (servers have no screen).
 */
import { spawn, type ChildProcess } from "child_process";
import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import type { Browser } from "playwright-core";
import type { IntegrationProvider } from "../types";
import { ConnectionBrokenError } from "../types";
import { chromePath } from "./chrome";

const SESSION_TTL_MS = 10 * 60_000;

export function desktopLoginEnabled(): boolean {
  const mode = process.env.BROWSER_LOGIN_MODE;
  if (mode === "desktop") return true;
  if (mode === "live") return false;
  if (process.env.NODE_ENV === "production") return false;
  return process.platform === "win32" || process.platform === "darwin" || !!process.env.DISPLAY;
}

interface DesktopSession {
  id: string;
  userId: string;
  provider: IntegrationProvider;
  proc: ChildProcess;
  dir: string;
  timer: NodeJS.Timeout;
}

const sessions = new Map<string, DesktopSession>();

export const isDesktopSession = (id: string) => sessions.has(id);

async function close(s: DesktopSession) {
  if (!sessions.delete(s.id)) return;
  clearTimeout(s.timer);
  try { s.proc.kill(); } catch { /* already gone */ }
  // Chrome holds its profile files for a moment after exiting.
  for (let i = 0; i < 10; i++) {
    try { fs.rmSync(s.dir, { recursive: true, force: true }); break; } catch { await new Promise((r) => setTimeout(r, 300)); }
  }
}

/** Starts Chrome on the provider's sign-in page in a fresh profile (closing this account's previous window). */
export async function startDesktopLogin(userId: string, provider: IntegrationProvider) {
  const exe = chromePath();
  if (!exe) throw new Error("No Chrome is installed on this computer (set BROWSER_EXECUTABLE_PATH)");
  for (const s of [...sessions.values()]) if (s.userId === userId) await close(s);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-signin-"));
  const proc = spawn(exe, [
    `--user-data-dir=${dir}`,
    "--remote-debugging-address=127.0.0.1",
    "--remote-debugging-port=0", // Chrome picks a free port and writes it to DevToolsActivePort
    "--no-first-run",
    "--no-default-browser-check",
    // Empty at first: a page given at start-up loads while Chrome is still setting up the new profile, and stalls
    // blank until the owner reloads it. The sign-in page is opened once Chrome is ready (openSignInPage).
    "about:blank",
  ], { stdio: "ignore", detached: false });
  const s: DesktopSession = { id: crypto.randomUUID(), userId, provider, proc, dir, timer: setTimeout(() => void close(s), SESSION_TTL_MS) };
  s.timer.unref?.();
  proc.on("exit", () => { if (sessions.get(s.id) === s) void close(s); });
  sessions.set(s.id, s);
  try {
    await openSignInPage(dir, provider.browserSession!.loginUrl);
  } catch (e) {
    await close(s);
    throw e;
  }
  return { sessionId: s.id, mode: "desktop" as const, instructions: provider.browserSession!.instructions ?? null };
}

/** Once Chrome is ready: the sign-in page in a new tab, and the empty start-up tab closed (Chrome's local DevTools). */
async function openSignInPage(dir: string, url: string) {
  const base = `http://127.0.0.1:${await devtoolsPort(dir)}`;
  const pages = async () => ((await (await fetch(`${base}/json/list`)).json()) as Array<{ id: string; type: string }>).filter((t) => t.type === "page");
  const blank = await pages();
  const opened = await fetch(`${base}/json/new?${encodeURIComponent(url)}`, { method: "PUT" });
  if (!opened.ok) throw new Error("Could not open the sign-in page in Chrome");
  for (const t of blank) await fetch(`${base}/json/close/${t.id}`).catch(() => {});
}

async function devtoolsPort(dir: string): Promise<number> {
  const file = path.join(dir, "DevToolsActivePort");
  for (let i = 0; i < 50; i++) {
    try {
      const port = Number(fs.readFileSync(file, "utf8").split("\n")[0]);
      if (port > 0) return port;
    } catch { /* not written yet */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("Could not reach the Chrome window");
}

/**
 * The owner says they've signed in: attach to their Chrome, check with the provider in a tab of its own, and return the
 * session's cookies and storage. null session = not signed in yet (message says what to do); the window stays open.
 */
export async function finishDesktopLogin(id: string, userId: string): Promise<
  { account: { externalAccountId: string; label: string }; providerId: string; storageState: string; done: () => Promise<void> } | { account: null; message: string }
> {
  const s = sessions.get(id);
  if (!s || s.userId !== userId) return { account: null, message: "The Chrome sign-in window was closed. Start again." };
  const { chromium } = await import("playwright-core");
  let browser: Browser | null = null;
  try {
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${await devtoolsPort(s.dir)}`, { timeout: 15_000 });
    const context = browser.contexts()[0];
    if (!context) return { account: null, message: "The Chrome sign-in window has no open page. Start again." };
    const probe = await context.newPage();
    let account;
    try {
      account = await s.provider.browserSession!.identify(probe);
    } finally {
      await probe.close().catch(() => {});
    }
    if (!account) {
      return { account: null, message: `You're not signed in to ${s.provider.name} yet. Finish signing in in the Chrome window (including any code they send), then press "I'm signed in".` };
    }
    const storageState = JSON.stringify(await context.storageState());
    return { account, providerId: s.provider.id, storageState, done: () => close(s) };
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e);
    if (e instanceof ConnectionBrokenError) return { account: null, message: reason };
    return { account: null, message: `Couldn't check your sign-in with ${s.provider.name}: ${reason} Please try again in a moment.` };
  } finally {
    // Only detaches; the owner's Chrome stays open until the session is stored or cancelled.
    await browser?.close().catch(() => {});
  }
}

export async function cancelDesktopLogin(id: string, userId: string) {
  const s = sessions.get(id);
  if (s && s.userId === userId) await close(s);
}

export async function closeAllDesktopLogins() {
  await Promise.all([...sessions.values()].map(close));
}
