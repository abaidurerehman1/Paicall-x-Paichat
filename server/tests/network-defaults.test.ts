import dns from "node:dns";
import net from "node:net";
import { afterAll, describe, expect, it } from "vitest";

const saved = { order: dns.getDefaultResultOrder(), family: net.getDefaultAutoSelectFamily() };
afterAll(() => {
  dns.setDefaultResultOrder(saved.order as "ipv4first" | "verbatim");
  net.setDefaultAutoSelectFamily(saved.family);
});

describe("outgoing connections: IPv4 first, no IPv6/IPv4 race", () => {
  it("applies IPv4-first lookups and turns off the 250 ms family race", async () => {
    const { applyNetworkDefaults } = await import("../utils/network-defaults");
    dns.setDefaultResultOrder("verbatim");
    net.setDefaultAutoSelectFamily(true);
    expect(applyNetworkDefaults({})).toBe(true);
    expect(dns.getDefaultResultOrder()).toBe("ipv4first");
    expect(net.getDefaultAutoSelectFamily()).toBe(false);
  });

  it("NETWORK_FAMILY=auto keeps Node's defaults", async () => {
    const { applyNetworkDefaults } = await import("../utils/network-defaults");
    dns.setDefaultResultOrder("verbatim");
    net.setDefaultAutoSelectFamily(true);
    expect(applyNetworkDefaults({ NETWORK_FAMILY: "auto" })).toBe(false);
    expect(dns.getDefaultResultOrder()).toBe("verbatim");
    expect(net.getDefaultAutoSelectFamily()).toBe(true);
  });
});
