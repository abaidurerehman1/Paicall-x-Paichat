import { describe, expect, it, vi } from "vitest";

// Browser-session integrations: the fence around the server's browser, the live window's input, Airbnb's sign-in pages.
vi.mock("../db", () => ({ db: {}, pool: { query: vi.fn(async () => ({ rows: [] })) } }));

import { hostAllowed, isInternalHost } from "../integrations/browser/chrome";
import { parseLiveInput } from "../integrations/browser/live-login";
import { AIRBNB, airbnbPageState, airbnbSession } from "../integrations/providers/airbnb-session";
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

describe("Airbnb sign-in pages", () => {
  it("tells signed in, signed out and Airbnb's checks apart", () => {
    expect(airbnbPageState("https://www.airbnb.com/account-settings")).toBe("signed_in");
    expect(airbnbPageState("https://www.airbnb.ae/account-settings/personal-info")).toBe("signed_in");
    expect(airbnbPageState("https://www.airbnb.com/login?redirect_url=%2Faccount-settings")).toBe("signed_out");
    expect(airbnbPageState("https://www.airbnb.com/signup_login")).toBe("signed_out");
    expect(airbnbPageState("https://www.airbnb.com/airlock?al_id=123")).toBe("verification");
    expect(airbnbPageState("not a url")).toBe("signed_out");
  });

  it("is a browser-session provider that is off until the platform admin switches it on", async () => {
    expect(airbnbSession.browserSession?.loginUrl).toBe(AIRBNB.loginUrl);
    expect(airbnbSession.oauth ?? airbnbSession.credentials).toBeUndefined();
    expect((await platformCredentials(airbnbSession)).enabled).toBe(false);
  });
});
