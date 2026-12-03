import { describe, it, expect, vi } from "vitest";
import { createLookup, isPublicName } from "../utils/dns-resolver";

const call = (lookup: any, host: string, opts?: any) =>
  new Promise<{ err: any; address: any; family: any }>((resolve) => {
    const cb = (err: any, address: any, family: any) => resolve({ err, address, family });
    opts === undefined ? lookup(host, cb) : lookup(host, opts, cb);
  });

describe("Atlas's own address lookups", () => {
  it("only public names go to the public resolvers", () => {
    expect(isPublicName("graph.facebook.com")).toBe(true);
    expect(isPublicName("api.twilio.com.")).toBe(true);
    for (const h of ["localhost", "db", "127.0.0.1", "::1", "printer.local", "svc.internal"]) expect(isPublicName(h)).toBe(false);
  });

  it("answers a public name over IPv4, in both callback shapes, and caches it", async () => {
    const resolve4 = vi.fn(async () => [{ address: "157.240.1.1", ttl: 60 }, { address: "157.240.1.2", ttl: 120 }]);
    const fallback = vi.fn();
    const lookup = createLookup(resolve4, fallback as any);
    expect(await call(lookup, "graph.facebook.com")).toEqual({ err: null, address: "157.240.1.1", family: 4 });
    const all = await call(lookup, "graph.facebook.com", { all: true });
    expect(all.address).toEqual([{ address: "157.240.1.1", family: 4 }, { address: "157.240.1.2", family: 4 }]);
    expect(resolve4).toHaveBeenCalledTimes(1); // second answer came from the cache
    expect(fallback).not.toHaveBeenCalled();
  });

  it("looks the name up again once the cache entry expires (TTL kept between 30 s and 5 min)", async () => {
    let t = 0;
    const resolve4 = vi.fn(async () => [{ address: "1.2.3.4", ttl: 1 }]);
    const lookup = createLookup(resolve4, vi.fn() as any, () => t);
    await call(lookup, "api.openai.com");
    t = 29_000;
    await call(lookup, "api.openai.com");
    expect(resolve4).toHaveBeenCalledTimes(1);
    t = 31_000;
    await call(lookup, "api.openai.com");
    expect(resolve4).toHaveBeenCalledTimes(2);
  });

  it("local names, IPv6 requests and resolver failures use the system lookup as before", async () => {
    const fallback = vi.fn((_h: string, _o: any, cb: any) => (typeof _o === "function" ? _o : cb)(null, "10.0.0.5", 4));
    const failing = createLookup(async () => { throw new Error("ETIMEOUT"); }, fallback as any);
    expect((await call(failing, "api.twilio.com")).address).toBe("10.0.0.5");
    const lookup = createLookup(vi.fn(async () => [{ address: "9.9.9.9", ttl: 60 }]), fallback as any);
    await call(lookup, "localhost");
    await call(lookup, "example.com", { family: 6 });
    expect(fallback).toHaveBeenCalledTimes(3);
  });
});
