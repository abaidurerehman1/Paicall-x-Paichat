/**
 * SSRF guard used before the server fetches a link someone typed (automation webhooks, iCal links): in production
 * only https, and never an internal address. Outside production local addresses stay allowed, so fakes can be used.
 * IP addresses only here, so nothing is looked up on the network.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../db", () => ({ db: {}, pool: {} }));
const { assertPublicUrl } = await import("../automations/actions");

const ENV = process.env.NODE_ENV;
afterEach(() => { process.env.NODE_ENV = ENV; });

describe("assertPublicUrl", () => {
  it("in production refuses internal addresses", async () => {
    process.env.NODE_ENV = "production";
    for (const url of ["https://127.0.0.1/cal.ics", "https://10.1.2.3/", "https://169.254.169.254/latest/meta-data", "https://192.168.1.10/", "https://172.20.0.5/", "https://100.64.0.1/"]) {
      await expect(assertPublicUrl(url), url).rejects.toThrow(/internal addresses/);
    }
  });

  it("in production refuses plain http and other schemes", async () => {
    process.env.NODE_ENV = "production";
    await expect(assertPublicUrl("http://8.8.8.8/cal.ics")).rejects.toThrow(/https/);
    await expect(assertPublicUrl("file:///etc/passwd")).rejects.toThrow(/http/);
  });

  it("in production accepts a public https address", async () => {
    process.env.NODE_ENV = "production";
    await expect(assertPublicUrl("https://8.8.8.8/cal.ics")).resolves.toBeInstanceOf(URL);
  });

  it("outside production allows local addresses (for test fakes)", async () => {
    process.env.NODE_ENV = "development";
    await expect(assertPublicUrl("http://127.0.0.1:7814/x")).resolves.toBeInstanceOf(URL);
  });
});
