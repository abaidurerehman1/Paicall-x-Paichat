import { describe, expect, it, vi } from "vitest";

vi.mock("../db", () => ({ db: {}, pool: { query: vi.fn(async () => ({ rows: [] })) } }));

import { actorPath, apify, findContacts, pickEmails, placeProspect, searchInput } from "../prospecting/connectors/apify";
import { normalizeCriteria } from "@shared/prospecting";

const source = { key: "apify", name: "Apify" } as any;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

/** A fake Apify behind ctx.request: answers by URL and records every call (with whether it is billed). */
function fakeApify(routes: Array<[RegExp, (url: string, init: any) => Response]>) {
  const calls: Array<{ url: string; method: string; billed: boolean; auth: string | null; body: any }> = [];
  const request = async (url: string, init: any = {}) => {
    calls.push({ url, method: init.method ?? "GET", billed: init.billed !== false, auth: init.headers?.Authorization ?? null, body: init.body ? JSON.parse(init.body) : null });
    const hit = routes.find(([re]) => re.test(url));
    if (!hit) throw new Error(`unexpected ${url}`);
    return hit[1](url, init);
  };
  return { calls, request };
}

describe("Apify: emails worth keeping", () => {
  it("company-domain addresses first, a person's before a shared one; junk and duplicates dropped", () => {
    expect(pickEmails([
      "info@acme.ae", "Jane.Doe@acme.ae", "noreply@acme.ae", "logo@2x.png", "partner@other.com", "mailto:sales@acme.ae", "JANE.DOE@acme.ae", "not-an-email", 42,
    ], "acme.ae")).toEqual(["jane.doe@acme.ae", "info@acme.ae", "sales@acme.ae", "partner@other.com"]);
    expect(pickEmails(["a@shop.acme.ae"], "acme.ae")).toEqual(["a@shop.acme.ae"]);
    expect(pickEmails(undefined, null)).toEqual([]);
  });
});

describe("Apify: settings", () => {
  it("an actor as written on apify.com (user/name) becomes the API's user~name; anything odd falls back", () => {
    expect(actorPath("someone/my-scraper", "a/b")).toBe("someone~my-scraper");
    expect(actorPath("someone~my-scraper", "a/b")).toBe("someone~my-scraper");
    expect(actorPath("https://evil.example/x", "a/b")).toBe("a~b");
    expect(actorPath(undefined, "compass/crawler-google-places")).toBe("compass~crawler-google-places");
  });

  it("the Google Maps search: what, where, how many; no reviews or images; emails unless switched off", () => {
    const c = normalizeCriteria({ target: "businesses", category: "dentists", locations: ["Dubai Marina"], country: "AE" });
    expect(searchInput(c, "Dubai Marina", 40, {})).toMatchObject({
      searchStringsArray: ["dentists"], locationQuery: "Dubai Marina", countryCode: "ae", maxCrawledPlacesPerSearch: 40,
      skipClosedPlaces: true, scrapeContacts: true, maxReviews: 0, maxImages: 0,
    });
    expect(searchInput(c, "", 10, { emailsInSearch: false })).not.toHaveProperty("locationQuery");
    expect(searchInput(c, "", 10, { emailsInSearch: false }).scrapeContacts).toBe(false);
  });

  it("a place becomes a company prospect with its own name, domain, best email and where it came from", () => {
    const c = normalizeCriteria({ target: "businesses", category: "dentists" });
    expect(placeProspect({
      title: " Smile Clinic ", website: "https://www.smile.ae/contact", emails: ["info@smile.ae", "dr.sara@smile.ae"], phone: "+971 4 000 0000",
      address: "Marina Walk, Dubai", city: "Dubai", countryCode: "AE", categoryName: "Dental clinic", placeId: "ChIJ1", url: "https://www.google.com/maps/place/?q=place_id:ChIJ1",
    }, "apify", c, "Dubai Marina")).toEqual({
      sourceKey: "apify", sourceRecordId: "ChIJ1", sourceUrl: "https://www.google.com/maps/place/?q=place_id:ChIJ1", kind: "company",
      fields: {
        company: "Smile Clinic", website: "smile.ae", email: "dr.sara@smile.ae", phone: "+971 4 000 0000", address: "Marina Walk, Dubai",
        city: "Dubai", country: "AE", industry: "Dental clinic", area: "Dubai Marina",
      },
    });
    expect(placeProspect({ title: "" }, "apify", c, "")).toBeNull();
  });
});

describe("Apify: a run", () => {
  const run = (status: string, extra: object = {}) => json({ data: { id: "run1", status, defaultDatasetId: "ds1", ...extra } });

  it("Find emails: starts the run (billed), follows it (free), reads the results (free), token only in the header", async () => {
    let polls = 0;
    const api = fakeApify([
      [/\/v2\/acts\/vdrmota~contact-info-scraper\/runs\?/, () => run("RUNNING")],
      [/\/v2\/actor-runs\/run1\?waitForFinish=60/, () => run(++polls < 2 ? "RUNNING" : "SUCCEEDED")],
      [/\/v2\/datasets\/ds1\/items/, () => json([
        { originalStartUrl: "https://www.acme.ae", domain: "acme.ae", scrapedUrls: ["https://www.acme.ae/contact"], emails: ["info@acme.ae", "omar@acme.ae"], phones: ["+971 50 111 2222"] },
        { originalStartUrl: "https://acme.ae", domain: "acme.ae", scrapedUrls: ["https://acme.ae/contact"], emails: ["info@acme.ae"], phones: ["+971 50 111 2222"] },
      ])],
    ]);
    const found = await findContacts({ request: api.request as any, apiKey: "tok", source, config: {} }, "acme.ae");
    expect(found).toEqual({ emails: ["omar@acme.ae", "info@acme.ae"], phones: ["+971 50 111 2222"], pageUrl: "https://www.acme.ae", complete: true });
    expect(api.calls.map((c) => [c.method, c.billed])).toEqual([["POST", true], ["GET", false], ["GET", false], ["GET", false]]);
    expect(api.calls.every((c) => c.auth === "Bearer tok" && !c.url.includes("tok"))).toBe(true);
    expect(api.calls[0].url).toMatch(/timeout=120&waitForFinish=60&maxTotalChargeUsd=0\.50/); // Apify accepts no lower cap
    expect(api.calls[0].body).toMatchObject({ startUrls: [{ url: "https://www.acme.ae" }, { url: "https://acme.ae" }], sameDomain: true, maxDepth: 1 });
  });

  it("a run that fails says why; Apify refusing the token says so", async () => {
    const failed = fakeApify([[/\/runs\?/, () => run("FAILED", { statusMessage: "Website unreachable" })]]);
    await expect(findContacts({ request: failed.request as any, apiKey: "tok", source, config: {} }, "acme.ae"))
      .rejects.toThrow(/Apify answered with an error: the run failed \(Website unreachable\)/);
    const refused = fakeApify([[/\/runs\?/, () => json({ error: { type: "user-or-token-not-found", message: "User was not found or authentication token is not valid" } }, 401)]]);
    await expect(findContacts({ request: refused.request as any, apiKey: "bad", source, config: {} }, "acme.ae")).rejects.toThrow(/Apify refused the API key \(401\)/);
  });

  it("a run that doesn't end in time is aborted (nothing keeps running unseen)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const api = fakeApify([
        [/\/runs\?/, () => run("RUNNING")],
        [/\/abort$/, () => run("ABORTING")],
        [/\/v2\/actor-runs\/run1\?/, () => { vi.setSystemTime(Date.now() + 200_000); return run("RUNNING"); }],
      ]);
      await expect(findContacts({ request: api.request as any, apiKey: "tok", source, config: {} }, "acme.ae")).rejects.toThrow(/took too long and was stopped/);
      expect(api.calls.at(-1)).toMatchObject({ method: "POST", billed: false });
      expect(api.calls.at(-1)!.url).toMatch(/\/v2\/actor-runs\/run1\/abort$/);
    } finally {
      vi.useRealTimers();
    }
  });

  it("Find emails: a website only partly read in time keeps what was found, and says it wasn't complete", async () => {
    const api = fakeApify([
      [/\/runs\?/, () => run("TIMED-OUT")],
      [/\/v2\/datasets\/ds1\/items/, () => json([{ originalStartUrl: "https://www.acme.ae", emails: ["omar@acme.ae"], phones: [] }])],
    ]);
    expect(await findContacts({ request: api.request as any, apiKey: "tok", source, config: {} }, "acme.ae"))
      .toEqual({ emails: ["omar@acme.ae"], phones: [], pageUrl: "https://www.acme.ae", complete: false });
  });

  it("search: one run per area (Apify keeps to it, under Google's own names for it), places without a name left out, stops at the limit", async () => {
    const places = (area: string) => [
      { title: `${area} Dental`, address: `1 Street, ${area}, Dubai`, placeId: `${area}-1`, website: "https://a.ae" },
      { title: "", address: "no name", placeId: "x" },
      { title: `${area} Smiles`, address: "Marsa Dubai, Dubai", placeId: `${area}-2` },
    ];
    let area = "";
    const api = fakeApify([
      [/\/v2\/acts\/compass~crawler-google-places\/runs\?/, (_u, init) => { area = JSON.parse(init.body).locationQuery; return run("SUCCEEDED"); }],
      [/\/v2\/datasets\/ds1\/items/, () => json(places(area))],
    ]);
    const criteria = normalizeCriteria({ target: "businesses", category: "dentists", locations: ["Marina", "JLT"], limit: 3 }); // 2 named per area
    const pages: any[][] = [];
    for await (const page of apify.search!({ request: api.request as any, apiKey: "tok", source, config: {}, criteria, limit: 3 } as any)) pages.push(page);
    expect(pages.flat().map((p) => p.fields.company)).toEqual(["Marina Dental", "Marina Smiles", "JLT Dental"]);
    expect(api.calls.filter((c) => c.method === "POST").map((c) => [c.body.locationQuery, c.body.maxCrawledPlacesPerSearch])).toEqual([["Marina", 3], ["JLT", 1]]);
  });
});
