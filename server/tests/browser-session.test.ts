import type { Page } from "playwright-core";
import { describe, expect, it, vi } from "vitest";

// Browser-session integrations: the fence around the server's browser, the live window's input, Airbnb's sign-in pages.
vi.mock("../db", () => ({ db: {}, pool: { query: vi.fn(async () => ({ rows: [] })) } }));

import { hostAllowed, isInternalHost } from "../integrations/browser/chrome";
import { parseLiveInput } from "../integrations/browser/live-login";
import { liveSender } from "../integrations/browser/realtime";
import { AIRBNB, AirbnbSessionCheckError, airbnbPageState, airbnbSession } from "../integrations/providers/airbnb-session";
import { platformCredentials } from "../integrations/service";

describe("the browser's fence", () => {
  it("pages stay on the provider's own sites (subdomains included, look-alikes not)", () => {
    const allowed = [...AIRBNB.hosts];
    expect(hostAllowed("www.airbnb.com", allowed)).toBe(true);
    expect(hostAllowed("airbnb.ae", allowed)).toBe(true);
    expect(hostAllowed("WWW.AIRBNB.COM.", allowed)).toBe(true);
    expect(hostAllowed("airbnb.com.evil.example", allowed)).toBe(false);
    expect(hostAllowed("notairbnb.com", allowed)).toBe(false);
    expect(hostAllowed("accounts.google.com", allowed)).toBe(false);
  });

  it("this server's network is never reachable", () => {
    for (const h of ["localhost", "app.localhost", "127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "[::1]", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "db.internal", "printer.local"]) {
      expect(isInternalHost(h), h).toBe(true);
    }
    for (const h of ["www.airbnb.com", "8.8.8.8", "172.32.0.1", "a0.muscache.com", "2606:4700::1111"]) expect(isInternalHost(h), h).toBe(false);
  });
});

describe("the live window's input", () => {
  it("accepts clicks inside the frame, typing, a few keys and scrolling", () => {
    expect(parseLiveInput({ type: "click", x: 0.5, y: 0.25 })).toEqual({ type: "click", x: 0.5, y: 0.25 });
    expect(parseLiveInput({ type: "type", text: "host@example.com" })).toEqual({ type: "type", text: "host@example.com" });
    expect(parseLiveInput({ type: "key", key: "Enter" })).toEqual({ type: "key", key: "Enter" });
    expect(parseLiveInput({ type: "scroll", dy: 99999 })).toEqual({ type: "scroll", dy: 2000 });
  });

  it("refuses anything else", () => {
    for (const bad of [null, "click", { type: "click", x: 2, y: 0 }, { type: "click", x: "0.5", y: 0.5 }, { type: "type", text: "" }, { type: "type", text: "x".repeat(201) },
      { type: "key", key: "Control+A" }, { type: "key", key: "F12" }, { type: "navigate", url: "http://127.0.0.1" }, { type: "scroll", dy: Number.NaN }]) {
      expect(parseLiveInput(bad), JSON.stringify(bad)).toBeNull();
    }
  });
});

describe("the live picture on a slow connection", () => {
  const frame = (n: number) => ({ type: "frame" as const, data: `f${n}`, width: 1280, height: 800 });
  const fakeSocket = () => {
    const sent: string[] = [];
    const ws = { readyState: 1, bufferedAmount: 0, send: (d: string) => void sent.push(JSON.parse(d).data ?? JSON.parse(d).type), close: vi.fn() };
    return { ws, sent };
  };

  it("sends frames straight away while the connection keeps up", () => {
    const { ws, sent } = fakeSocket();
    const s = liveSender(ws as never);
    s.send(frame(1));
    s.send(frame(2));
    expect(sent).toEqual(["f1", "f2"]);
  });

  it("while it's busy, only the newest frame waits and is sent once it frees up", () => {
    vi.useFakeTimers();
    try {
      const { ws, sent } = fakeSocket();
      const s = liveSender(ws as never);
      ws.bufferedAmount = 1_000_000;
      for (let n = 1; n <= 5; n++) s.send(frame(n));
      vi.advanceTimersByTime(200);
      expect(sent).toEqual([]);
      ws.bufferedAmount = 0;
      vi.advanceTimersByTime(100);
      expect(sent).toEqual(["f5"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("notices go at once; closing drops a waiting frame", () => {
    vi.useFakeTimers();
    try {
      const { ws, sent } = fakeSocket();
      const s = liveSender(ws as never);
      ws.bufferedAmount = 1_000_000;
      s.send(frame(1));
      s.send({ type: "notice", message: "hi" });
      s.send({ type: "closed", reason: "finished" });
      vi.advanceTimersByTime(500);
      expect(sent).toEqual(["notice", "closed"]);
      expect(ws.close).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("Airbnb sign-in pages", () => {
  const proof = { status: 200, signedInMarker: true };

  it("only calls the account page signed in when it has positive proof", () => {
    expect(airbnbPageState("https://www.airbnb.com/account-settings", proof)).toBe("signed_in");
    expect(airbnbPageState("https://www.airbnb.ae/account-settings/personal-info", proof)).toBe("signed_in");
  });

  it("never marks an arbitrary, error or foreign page as signed in", () => {
    expect(airbnbPageState("https://www.airbnb.com/account-settings")).toBe("error");
    expect(airbnbPageState("https://www.airbnb.com/account-settings", { status: 200, signedInMarker: false })).toBe("error");
    expect(airbnbPageState("https://www.airbnb.com/account-settings", { status: 404, signedInMarker: true })).toBe("error");
    expect(airbnbPageState("https://www.airbnb.com/account-settings", { status: 404, signInForm: false })).toBe("error");
    expect(airbnbPageState("https://www.airbnb.com/rooms/123", { status: 200, signInForm: false })).toBe("error");
    expect(airbnbPageState("https://www.airbnb.com/", proof)).toBe("error");
    expect(airbnbPageState("https://www.airbnb.com/rooms/123", proof)).toBe("error");
    expect(airbnbPageState("https://airbnb.com.evil.example/account-settings", proof)).toBe("error");
    expect(airbnbPageState("not a url")).toBe("error");
  });

  it("doesn't depend on the unconfirmed marker alone: the account page without a sign-in form is signed in", () => {
    // The marker's selectors aren't confirmed on Airbnb's live page (they vary by country and change): its absence
    // alone mustn't fail every check, but a sign-in form on the account page means signed out.
    expect(airbnbPageState("https://www.airbnb.ae/account-settings", { status: 200, signedInMarker: false, signInForm: false })).toBe("signed_in");
    expect(airbnbPageState("https://www.airbnb.com/account-settings", { status: 200, signedInMarker: false, signInForm: true })).toBe("signed_out");
  });

  it("still tells signed out, Airbnb's checks and the account page apart", () => {
    expect(airbnbPageState("https://www.airbnb.com/login?redirect_url=%2Faccount-settings")).toBe("signed_out");
    expect(airbnbPageState("https://www.airbnb.com/signup_login")).toBe("signed_out");
    expect(airbnbPageState("https://www.airbnb.com/airlock?al_id=123")).toBe("verification");
    expect(airbnbPageState("https://www.airbnb.com/verify-email")).toBe("verification");
  });

  it("is a browser-session provider that is off until the platform admin switches it on", async () => {
    expect(airbnbSession.browserSession?.loginUrl).toBe(AIRBNB.loginUrl);
    expect(airbnbSession.oauth ?? airbnbSession.credentials).toBeUndefined();
    expect((await platformCredentials(airbnbSession)).enabled).toBe(false);
  });
});

describe("Airbnb session check failures", () => {
  const fakePage = (o: { url?: string; status?: number; gotoError?: boolean; marker?: boolean; signInForm?: boolean; inspectFails?: boolean }) => ({
    url: () => o.url ?? "https://www.airbnb.com/account-settings",
    goto: vi.fn(async () => {
      if (o.gotoError) throw new Error("net::ERR_TIMED_OUT");
      return { status: () => o.status ?? 200 };
    }),
    waitForLoadState: vi.fn(async () => {}),
    locator: vi.fn((selector: string) => ({
      first: () => ({
        isVisible: vi.fn(async () => {
          if (o.inspectFails) throw new Error("Execution context was destroyed");
          return selector === AIRBNB.signedInSelector ? o.marker ?? false : o.signInForm ?? false;
        }),
      }),
    })),
  }) as unknown as Page;

  const identify = airbnbSession.browserSession!.identify;

  it("classifies a navigation timeout as a check error, not signed out", async () => {
    await expect(identify(fakePage({ gotoError: true }))).rejects.toBeInstanceOf(AirbnbSessionCheckError);
  });

  it("classifies an HTTP error page as a check error, not signed out", async () => {
    await expect(identify(fakePage({ status: 404 }))).rejects.toBeInstanceOf(AirbnbSessionCheckError);
  });

  it("returns the account with the signed-in marker, or on the account page with no sign-in form", async () => {
    const account = { externalAccountId: "airbnb-host", label: "Airbnb host account" };
    await expect(identify(fakePage({ marker: true }))).resolves.toEqual(account);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(identify(fakePage({ marker: false, signInForm: false }))).resolves.toEqual(account);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("without the expected signed-in marker"));
    warn.mockRestore();
  });

  it("a sign-in form on the account page is signed out; a page that couldn't be inspected is a check error", async () => {
    await expect(identify(fakePage({ marker: false, signInForm: true }))).resolves.toBeNull();
    await expect(identify(fakePage({ inspectFails: true }))).rejects.toBeInstanceOf(AirbnbSessionCheckError);
  });

  it("returns null only for signed-out or verification pages", async () => {
    await expect(identify(fakePage({ url: "https://www.airbnb.com/login" }))).resolves.toBeNull();
    await expect(identify(fakePage({ url: "https://www.airbnb.com/airlock" }))).resolves.toBeNull();
  });
});
