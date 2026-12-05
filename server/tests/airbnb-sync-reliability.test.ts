import { EventEmitter } from "events";
import type { Page } from "playwright-core";
import { describe, expect, it, vi } from "vitest";

vi.mock("../db", () => ({ db: {}, pool: { query: vi.fn(async () => ({ rows: [] })) } }));

import { isNetworkFailure } from "../integrations/browser/chrome";
import { asTemporaryWhenNetwork } from "../integrations/browser/session";
import { AIRBNB_PAGE_NOT_LOADED, checkAirbnbSession, collectData, gotoWithRetry, pageLoaded, withDataSettled } from "../integrations/providers/airbnb-site";
import { failureBreaksConnection } from "../integrations/service";
import { SyncTimeoutError } from "../integrations/time-limit";
import { ConnectionBrokenError, TemporarySyncError } from "../integrations/types";

const DATA_URL = "https://www.airbnb.ae/api/v3/ViaductInboxData";

/** A page that emits Playwright's request events and whose waits really pass (in short real time). */
function eventPage(url = "https://www.airbnb.ae/hosting/messages") {
  const events = new EventEmitter();
  let closed = false;
  const page = {
    url: () => url,
    on: (name: string, fn: (...a: unknown[]) => void) => events.on(name, fn),
    off: (name: string, fn: (...a: unknown[]) => void) => events.off(name, fn),
    isClosed: () => closed,
    waitForTimeout: (ms: number) => new Promise((r) => setTimeout(r, ms)),
    goto: vi.fn(async () => ({ status: () => 200 })),
  };
  return { page: page as unknown as Page, raw: page, emit: (name: string, arg: unknown) => events.emit(name, arg), close: () => { closed = true; } };
}

const request = (url: string) => ({ url: () => url });

describe("which failures are the network's", () => {
  it("recognises Chrome's network errors, Playwright timeouts and a browser that closed underneath", () => {
    expect(isNetworkFailure(new Error("page.goto: net::ERR_TIMED_OUT at https://www.airbnb.com/account-settings"))).toBe(true);
    expect(isNetworkFailure(new Error("page.goto: net::ERR_NETWORK_CHANGED at https://www.airbnb.com/hosting/messages"))).toBe(true);
    expect(isNetworkFailure(new Error("page.goto: Timeout 45000ms exceeded."))).toBe(true);
    expect(isNetworkFailure(Object.assign(new Error("waiting failed"), { name: "TimeoutError" }))).toBe(true);
    expect(isNetworkFailure(new Error("browser.newContext: Error setting storage state:\nTarget page, context or browser has been closed"))).toBe(true);
  });

  it("leaves everything else alone", () => {
    expect(isNetworkFailure(new Error("Airbnb's signed-in check did not complete"))).toBe(false);
    expect(isNetworkFailure(new Error("duplicate key value violates unique constraint"))).toBe(false);
    expect(isNetworkFailure("net::ERR_TIMED_OUT")).toBe(false); // not an Error
  });

  it("turns a network failure into a temporary one, keeping its message and cause", () => {
    const original = new Error("page.goto: net::ERR_TIMED_OUT at https://www.airbnb.com/account-settings");
    const result = asTemporaryWhenNetwork(original);
    expect(result).toBeInstanceOf(TemporarySyncError);
    expect((result as Error).message).toBe(original.message);
    expect((result as Error).cause).toBe(original);
  });

  it("never turns a signed-out session into a temporary failure", () => {
    const signedOut = new ConnectionBrokenError("Airbnb signed this session out. Reconnect Airbnb and sign in again.");
    expect(asTemporaryWhenNetwork(signedOut)).toBe(signedOut);
    const other = new Error("Airbnb's signed-in check did not complete");
    expect(asTemporaryWhenNetwork(other)).toBe(other);
  });
});

describe("when a failed sync marks the connection broken", () => {
  it("at once when the provider says the connection is broken", () => {
    expect(failureBreaksConnection(new ConnectionBrokenError("signed out"), 1)).toBe(true);
  });

  it("after five ordinary failures in a row, not before", () => {
    expect(failureBreaksConnection(new Error("unexpected page"), 4)).toBe(false);
    expect(failureBreaksConnection(new Error("unexpected page"), 5)).toBe(true);
  });

  it("never for a network failure or a run past its time limit, however many", () => {
    expect(failureBreaksConnection(new TemporarySyncError("net::ERR_NETWORK_CHANGED"), 50)).toBe(false);
    expect(failureBreaksConnection(new SyncTimeoutError("took too long"), 50)).toBe(false);
  });
});

describe("opening an Airbnb page", () => {
  const failingPage = (errors: Error[]) => {
    const goto = vi.fn(async () => {
      const e = errors.shift();
      if (e) throw e;
      return { status: () => 200 };
    });
    const waitForTimeout = vi.fn(async () => {});
    return { page: { goto, waitForTimeout, isClosed: () => false } as unknown as Page, goto, waitForTimeout };
  };

  it("tries again after a network failure and returns the page that loaded", async () => {
    const { page, goto, waitForTimeout } = failingPage([new Error("page.goto: net::ERR_NETWORK_CHANGED")]);
    const response = await gotoWithRetry(page, "https://www.airbnb.com/hosting/messages", 45_000);
    expect(response?.status()).toBe(200);
    expect(goto).toHaveBeenCalledTimes(2);
    expect(waitForTimeout).toHaveBeenCalledTimes(1);
  });

  it("gives up after three tries", async () => {
    const { page, goto } = failingPage([1, 2, 3, 4].map(() => new Error("page.goto: net::ERR_TIMED_OUT")));
    await expect(gotoWithRetry(page, "https://www.airbnb.com/hosting/messages", 45_000)).rejects.toThrow("ERR_TIMED_OUT");
    expect(goto).toHaveBeenCalledTimes(3);
  });

  it("does not retry a failure that isn't the network's", async () => {
    const { page, goto } = failingPage([new Error("Protocol error: invalid URL")]);
    await expect(gotoWithRetry(page, "https://www.airbnb.com/hosting/messages", 45_000)).rejects.toThrow("invalid URL");
    expect(goto).toHaveBeenCalledTimes(1);
  });

  it("does not retry once the page has been closed (the run was stopped)", async () => {
    const goto = vi.fn(async () => { throw new Error("page.goto: Target page, context or browser has been closed"); });
    const page = { goto, waitForTimeout: vi.fn(), isClosed: () => true } as unknown as Page;
    await expect(gotoWithRetry(page, "https://www.airbnb.com/", 45_000)).rejects.toThrow("has been closed");
    expect(goto).toHaveBeenCalledTimes(1);
  });
});

describe("waiting for a page's data", () => {
  const nothing = async () => {};

  it("ends once Airbnb's data requests have all answered and stayed quiet", async () => {
    const { page, emit } = eventPage();
    const started = Date.now();
    const req = request(DATA_URL);
    const waiting = withDataSettled(page, nothing, { quietMs: 60, maxMs: 2_000 });
    emit("request", req);
    await new Promise((r) => setTimeout(r, 150)); // still open: no end yet
    emit("requestfinished", req);
    await waiting;
    const took = Date.now() - started;
    expect(took).toBeGreaterThanOrEqual(150 + 50);
    expect(took).toBeLessThan(1_000);
  });

  it("also waits for a data request the page started while it was opening", async () => {
    const { page, emit } = eventPage();
    const req = request(DATA_URL);
    let finishedAt = 0;
    setTimeout(() => { finishedAt = Date.now(); emit("requestfinished", req); }, 200);
    await withDataSettled(page, async () => { emit("request", req); return "opened"; }, { quietMs: 30, maxMs: 2_000 })
      .then((result) => expect(result).toBe("opened"));
    expect(finishedAt).toBeGreaterThan(0); // it did not end before that request answered
  });

  it("ignores requests that aren't Airbnb's data (images, other sites)", async () => {
    const { page, emit } = eventPage();
    const started = Date.now();
    const waiting = withDataSettled(page, nothing, { quietMs: 60, maxMs: 2_000 });
    emit("request", request("https://a0.muscache.com/im/pictures/photo.jpg"));
    emit("request", request("https://www.google-analytics.com/api/collect"));
    await waiting;
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it("stops at its limit when a data request never ends (Airbnb's live connections)", async () => {
    const { page, emit } = eventPage();
    const started = Date.now();
    const waiting = withDataSettled(page, nothing, { quietMs: 50, maxMs: 300 });
    emit("request", request(DATA_URL));
    await waiting;
    const took = Date.now() - started;
    expect(took).toBeGreaterThanOrEqual(280);
    expect(took).toBeLessThan(1_000);
  });

  it("stops listening when it ends, also when the action fails", async () => {
    const { page, raw } = eventPage();
    const off = vi.spyOn(raw, "off");
    await withDataSettled(page, nothing, { quietMs: 10, maxMs: 200 });
    expect(off).toHaveBeenCalledTimes(3);
    await expect(withDataSettled(page, async () => { throw new Error("net::ERR_TIMED_OUT"); })).rejects.toThrow("ERR_TIMED_OUT");
    expect(off).toHaveBeenCalledTimes(6);
  });
});

describe("collecting a page's data", () => {
  const response = (url: string, json: () => Promise<unknown>, type = "application/json") =>
    ({ url: () => url, headers: () => ({ "content-type": type }), json });

  it("keeps the answers that arrive and leaves out one that stalls halfway", async () => {
    const { page, emit } = eventPage();
    const bodies = await collectData(page, async () => {
      emit("response", response(DATA_URL, async () => ({ threads: 1 })));
      emit("response", response(DATA_URL, () => new Promise(() => {}))); // a proxy that stopped sending
      emit("response", response("https://a0.muscache.com/api/x", async () => ({ ignored: true }))); // not Airbnb's data
      emit("response", response(DATA_URL, async () => "<html>", "text/html")); // not JSON
    }, 50);
    expect(bodies).toEqual([{ threads: 1 }]);
  });

  it("leaves out an answer that fails to read", async () => {
    const { page, emit } = eventPage();
    const bodies = await collectData(page, async () => {
      emit("response", response(DATA_URL, async () => { throw new Error("Response body is unavailable"); }));
    }, 50);
    expect(bodies).toEqual([]);
  });
});

describe("the signed-in check waits for the page to draw", () => {
  /** An account page whose answer appears after `drawsAfter` looks; each look is recorded. */
  const drawingPage = (url: string, drawsAfter: number) => {
    const looks: string[] = [];
    const page = {
      url: () => url,
      goto: vi.fn(async () => ({ status: () => 200 })),
      isClosed: () => false,
      waitForTimeout: vi.fn(async () => {}),
      locator: vi.fn((selector: string) => ({
        innerText: vi.fn(async () => ""),
        first: () => ({ isVisible: vi.fn(async () => { looks.push(selector); return looks.length > drawsAfter; }) }),
      })),
    };
    return { page: page as unknown as Page, raw: page, looks };
  };

  it("keeps looking until the account page has drawn, then decides", async () => {
    const { page, raw, looks } = drawingPage("https://www.airbnb.ae/account-settings", 3);
    await expect(checkAirbnbSession(page)).resolves.toBe("signed_in");
    expect(raw.waitForTimeout).toHaveBeenCalledTimes(3); // three empty looks before it drew
    expect(looks[0]).toContain('[data-testid="account-settings"]');
    expect(looks[0]).toContain('input[type="password"]');
  });

  it("decides at once on the sign-in page, without waiting for a password box", async () => {
    const { page, raw } = drawingPage("https://www.airbnb.ae/login", Infinity);
    await expect(checkAirbnbSession(page)).resolves.toBe("signed_out");
    expect(raw.waitForTimeout).not.toHaveBeenCalled();
  });
});

describe("an account page that didn't load", () => {
  /** Each open of the account page shows the next of `opens`: its address, text and whether the marker is there. */
  const pageShowing = (opens: { url?: string; text: string; marker?: boolean }[]) => {
    let current = -1;
    const now = () => opens[Math.min(current, opens.length - 1)];
    const goto = vi.fn(async () => { current++; return { status: () => 200 }; });
    const page = {
      url: () => now().url ?? "https://www.airbnb.ae/account-settings",
      goto,
      isClosed: () => false,
      waitForTimeout: vi.fn(async () => {}),
      evaluate: vi.fn(async () => ({ h1: [], testIds: [] })),
      locator: vi.fn((selector: string) => ({
        innerText: vi.fn(async () => now().text),
        first: () => ({ isVisible: vi.fn(async () => selector !== "body" && !!now().marker && !selector.includes("password")) }),
      })),
    } as unknown as Page;
    return { page, goto };
  };
  const quiet = () => vi.spyOn(console, "warn").mockImplementation(() => {});

  it("is a page with no text, or Chrome's own error page", () => {
    expect(pageLoaded("https://www.airbnb.ae/account-settings", "")).toBe(false);
    expect(pageLoaded("https://www.airbnb.ae/account-settings", "  \n ")).toBe(false);
    expect(pageLoaded("chrome-error://chromewebdata/", "Your connection was interrupted")).toBe(false);
    expect(pageLoaded("https://www.airbnb.ae/account-settings", "Account settings")).toBe(true);
  });

  it("is opened once more, and counts when it loads then", async () => {
    quiet();
    const { page, goto } = pageShowing([{ text: "" }, { text: "Account settings", marker: true }]);
    await expect(checkAirbnbSession(page)).resolves.toBe("signed_in");
    expect(goto).toHaveBeenCalledTimes(2);
  });

  it("still not loaded after that, is a temporary failure (retried, never breaks the connection)", async () => {
    quiet();
    const { page, goto } = pageShowing([{ text: "" }, { url: "chrome-error://chromewebdata/", text: "Your connection was interrupted" }]);
    const check = checkAirbnbSession(page);
    await expect(check).rejects.toBeInstanceOf(TemporarySyncError);
    await expect(check).rejects.toThrow(AIRBNB_PAGE_NOT_LOADED);
    expect(goto).toHaveBeenCalledTimes(2);
    expect(failureBreaksConnection(new TemporarySyncError(AIRBNB_PAGE_NOT_LOADED), 99)).toBe(false);
  });

  it("is told apart from a page that loaded without the account marker (maybe Airbnb's change): no reload, a check error", async () => {
    quiet();
    const { page, goto } = pageShowing([{ text: "Something new from Airbnb" }]);
    await expect(checkAirbnbSession(page)).resolves.toBe("error");
    expect(goto).toHaveBeenCalledTimes(1);
  });
});
