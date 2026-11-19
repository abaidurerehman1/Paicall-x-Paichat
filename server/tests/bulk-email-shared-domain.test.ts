import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// CMP-01: a sending domain that already exists in the platform's email (Resend) account is reused
// instead of created again — by platform admins only — and is never deleted at the provider.

const state = vi.hoisted(() => ({
  role: "admin" as string,
  rows: [] as Array<Record<string, any>>,
  calls: [] as string[],
  providerHas: null as null | { id: string; status: "pending" | "verified" | "failed"; records: any[] },
}));

vi.mock("../db", () => ({
  pool: {
    query: vi.fn(async (config: any) => {
      const text: string = typeof config === "string" ? config : config.text;
      const v: any[] = (typeof config === "string" ? [] : config.values) ?? [];
      if (text.includes("SELECT role FROM users")) return { rows: [{ role: state.role }] };
      if (text.includes("SELECT user_id FROM email_sending_domains WHERE domain")) return { rows: state.rows.filter((r) => r.domain === v[0]) };
      if (text.includes("INSERT INTO email_sending_domains")) {
        const row = {
          id: `d${state.rows.length + 1}`, user_id: v[0], domain: v[1], provider: v[2], provider_domain_id: v[3], provider_domain_shared: v[4],
          status: "pending", records: JSON.parse(v[5]), tracking_subdomain: v[6], from_name: v[7], from_local_part: v[8],
          max_per_minute: 60, last_checked_at: null, verified_at: null, created_at: new Date(),
        };
        state.rows.push(row);
        return { rows: [row] };
      }
      if (text.includes("SELECT * FROM email_sending_domains WHERE id = $1 AND user_id = $2")) return { rows: state.rows.filter((r) => r.id === v[0]) };
      if (text.includes("UPDATE email_sending_domains SET records")) {
        const row = state.rows.find((r) => r.id === v[0])!;
        Object.assign(row, { records: JSON.parse(v[1]), status: v[2], verified_at: v[2] === "verified" ? new Date() : null, last_checked_at: new Date() });
        return { rows: [row] };
      }
      if (text.includes("SELECT provider_domain_id, provider_domain_shared")) return { rows: state.rows.filter((r) => r.id === v[0]) };
      if (text.includes("DELETE FROM email_sending_domains")) { state.rows = state.rows.filter((r) => r.id !== v[0]); return { rows: [] }; }
      throw new Error(`unexpected SQL: ${text.slice(0, 60)}`);
    }),
  },
}));

vi.mock("../bulk-email/provider", async (orig) => {
  const real = await orig<typeof import("../bulk-email/provider")>();
  const fake = {
    name: "resend",
    configured: () => true,
    findDomain: vi.fn(async () => { state.calls.push("find"); return state.providerHas; }),
    createDomain: vi.fn(async () => { state.calls.push("create"); return { id: "new-1", status: "pending", records: [{ purpose: "dkim", type: "TXT", name: "resend._domainkey", value: "p=NEW" }] }; }),
    getDomain: vi.fn(async (id: string) => { state.calls.push(`get:${id}`); return state.providerHas!; }),
    verifyDomain: vi.fn(async (id: string) => { state.calls.push(`verify:${id}`); }),
    deleteDomain: vi.fn(async (id: string) => { state.calls.push(`delete:${id}`); }),
  };
  return { ...real, bulkProvider: () => fake };
});

import { addDomain, deleteDomain, DomainError } from "../bulk-email/domains";
import { resendProvider } from "../bulk-email/provider";

const SYSTEM_DOMAIN = {
  id: "existing-1", status: "verified" as const,
  records: [{ purpose: "dkim", type: "TXT", name: "resend._domainkey", value: "p=SYSTEM" }],
};
// Every record of the reused domain is published (DKIM + DMARC), as for a domain already in use.
const dnsAllPublished = {
  txt: async (name: string) => (name.startsWith("_dmarc.") ? ["v=DMARC1; p=none;"] : ["p=SYSTEM"]),
  mx: async () => [],
  cname: async () => [],
};

beforeEach(() => {
  state.role = "admin";
  state.rows = [];
  state.calls = [];
  state.providerHas = null;
});

describe("adding a sending domain that already exists in the email account", () => {
  it("a platform admin reuses it: nothing is created, it is marked shared and checked at once", async () => {
    state.providerHas = SYSTEM_DOMAIN;
    const d = await addDomain("admin-1", { domain: "atlasaipro.cloud", fromName: "Atlas AI" }, dnsAllPublished);
    expect(state.calls).not.toContain("create");
    expect(state.calls).toContain("verify:existing-1");
    expect(d.sharedWithPlatform).toBe(true);
    expect(d.status).toBe("verified");
    expect(state.rows[0].provider_domain_id).toBe("existing-1");
  });

  it("anyone else is refused, and nothing is stored or created", async () => {
    state.providerHas = SYSTEM_DOMAIN;
    state.role = "user";
    const err = await addDomain("customer-1", { domain: "atlasaipro.cloud" }, dnsAllPublished).catch((e) => e);
    expect(err).toBeInstanceOf(DomainError);
    expect(err.status).toBe(409);
    expect(err.message).toContain("mail.atlasaipro.cloud");
    expect(state.rows).toHaveLength(0);
    expect(state.calls).not.toContain("create");
  });

  it("a new domain is still created, not shared, and waits for its DNS records", async () => {
    const d = await addDomain("customer-1", { domain: "mail.clinic.test" }, dnsAllPublished);
    expect(state.calls).toEqual(["find", "create"]);
    expect(d.sharedWithPlatform).toBe(false);
    expect(d.status).toBe("pending");
  });
});

describe("removing a sending domain", () => {
  it("a shared one is kept in the email account (system email keeps working)", async () => {
    state.providerHas = SYSTEM_DOMAIN;
    const d = await addDomain("admin-1", { domain: "atlasaipro.cloud" }, dnsAllPublished);
    await deleteDomain("admin-1", d.id);
    expect(state.calls.filter((c) => c.startsWith("delete:"))).toEqual([]);
    expect(state.rows).toHaveLength(0);
  });

  it("one the app created is deleted at the provider too, as before", async () => {
    const d = await addDomain("customer-1", { domain: "mail.clinic.test" }, dnsAllPublished);
    await deleteDomain("customer-1", d.id);
    expect(state.calls).toContain("delete:new-1");
  });
});

describe("Resend: finding a domain by name", () => {
  const original = globalThis.fetch;
  afterEach(() => { globalThis.fetch = original; });

  it("looks through every page, ignores case, and returns the domain with its records", async () => {
    process.env.BULK_EMAIL_API_KEY = "test-key";
    const seen: string[] = [];
    globalThis.fetch = vi.fn(async (url: any) => {
      const u = String(url);
      seen.push(u.replace("https://api.resend.com", ""));
      const body = u.includes("/domains/d-150")
        ? { id: "d-150", name: "AtlasAIPro.cloud", status: "verified", records: [{ record: "DKIM", type: "TXT", name: "resend._domainkey", value: "p=X", status: "verified" }] }
        : u.includes("after=d-100")
          ? { data: [{ id: "d-150", name: "AtlasAIPro.cloud" }], has_more: false }
          : { data: Array.from({ length: 100 }, (_, i) => ({ id: `d-${i + 1}`, name: `other${i}.test` })), has_more: true };
      return new Response(JSON.stringify(body), { status: 200 });
    }) as any;
    const d = await resendProvider.findDomain("atlasaipro.cloud");
    expect(d).toMatchObject({ id: "d-150", status: "verified" });
    expect(d!.records[0]).toMatchObject({ purpose: "dkim", value: "p=X" });
    expect(seen).toEqual(["/domains?limit=100", "/domains?limit=100&after=d-100", "/domains/d-150"]);
  });

  it("returns null when the account does not have it", async () => {
    process.env.BULK_EMAIL_API_KEY = "test-key";
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ data: [{ id: "a", name: "x.test" }], has_more: false }), { status: 200 })) as any;
    expect(await resendProvider.findDomain("atlasaipro.cloud")).toBeNull();
  });
});
