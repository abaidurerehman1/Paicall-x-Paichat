import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createRotator, getProxy, listProxies, playwrightProxy, proxyLabel, redact, rotationEnabled } from "../integrations/browser/proxy";

const KEYS = Array.from({ length: 10 }, (_, i) => `WEB_SHARE_PROXY_${i + 1}`);
const PASS = "not-a-real-password-xyz";
const original = new Map<string, string | undefined>();

const spec = (i: number) => `198.51.100.${i}:60${String(i).padStart(2, "0")}:user${i}:${PASS}`;

beforeEach(() => {
  for (const key of [...KEYS, "PROXY_ROTATION_ENABLED"]) original.set(key, process.env[key]);
  for (const key of KEYS) delete process.env[key];
  delete process.env.PROXY_ROTATION_ENABLED;
});

afterEach(() => {
  for (const [key, value] of original) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  original.clear();
});

describe("Webshare proxy configuration", () => {
  it("reads all ten endpoints in order", () => {
    for (let i = 1; i <= 10; i++) process.env[KEYS[i - 1]] = spec(i);
    expect(listProxies().map((p) => p.id)).toEqual(["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"]);
    expect(listProxies()[0]).toMatchObject({
      host: "198.51.100.1", port: 6001, server: "http://198.51.100.1:6001", username: "user1", password: PASS,
    });
  });

  it("skips unconfigured slots and reports a missing one without leaking credentials", () => {
    process.env.WEB_SHARE_PROXY_1 = spec(1);
    expect(listProxies().map((p) => p.id)).toEqual(["1"]);
    expect(() => getProxy(3)).toThrow(/not configured/);
  });

  it("makes a label and a Playwright object but never puts credentials in the label", () => {
    process.env.WEB_SHARE_PROXY_1 = spec(1);
    const proxy = getProxy("webshare-1");
    expect(proxyLabel(proxy)).toBe("webshare-1 (198.51.100.1:6001)");
    expect(proxyLabel(proxy)).not.toContain(PASS);
    expect(proxyLabel(proxy)).not.toContain("user1");
    expect(playwrightProxy(proxy)).toEqual({ server: "http://198.51.100.1:6001", username: "user1", password: PASS });
  });

  it("redacts configured passwords and generic user:pass@host forms", () => {
    process.env.WEB_SHARE_PROXY_1 = spec(1);
    expect(redact(`failed at http://user1:${PASS}@198.51.100.1:6001 with ${PASS}`)).not.toContain(PASS);
    expect(redact(new Error(`boom ${PASS}`))).not.toContain(PASS);
    expect(redact("http://alice:another-secret@example.com")).toBe("http://alice:***@example.com");
  });

  it("rejects a malformed endpoint without echoing its password", () => {
    process.env.WEB_SHARE_PROXY_1 = `bad-spec:${PASS}`;
    try {
      expect(() => getProxy(1)).toThrow(/host:port:username:password/);
    } catch (e) {
      expect(redact(e)).not.toContain(PASS);
    }
  });

  it("rotates only when a caller explicitly uses the rotator", () => {
    expect(rotationEnabled()).toBe(false);
    process.env.PROXY_ROTATION_ENABLED = "true";
    expect(rotationEnabled()).toBe(true);
    process.env.WEB_SHARE_PROXY_1 = spec(1);
    process.env.WEB_SHARE_PROXY_2 = spec(2);
    const next = createRotator(["1", "2"]);
    expect([next().id, next().id, next().id]).toEqual(["1", "2", "1"]);
  });
});
