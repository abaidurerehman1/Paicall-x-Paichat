/**
 * PRO-02 statuses, de-duplication keys and next action; PRO-03 the brief → criteria rules, source choice and the draft
 * sequence; PRO-04 listing filters, feed mapping and SIC codes. Pure (shared/prospecting.ts).
 */
import { describe, expect, it } from "vitest";
import {
  canSetStatus, chooseSources, dedupeKeysOf, describeCriteria, draftSteps, fallbackDraft, listingMatches, mapFeedItem, nextAction,
  normalizeCompany, normalizeCriteria, normalizeDraft, parseAmount, parseBriefRules, sicCodesFor, templateIntro, type SourceOption,
} from "@shared/prospecting";

describe("PRO-03 brief → criteria (rules)", () => {
  it("reads the card's example brief correctly", () => {
    const { criteria, intent } = parseBriefRules("Find 1-bedroom apartments for rent in Business Bay and prepare a campaign offering owners our holiday-home management");
    expect(criteria).toMatchObject({
      target: "property_owners", locations: ["Business Bay"], country: "AE", propertyType: "apartment",
      bedroomsMin: 1, bedroomsMax: 1, listingType: "rent", priceMin: null, priceMax: null,
    });
    expect(intent.offer).toBe("our holiday-home management");
    expect(intent.objective).toMatch(/holiday-home management/);
    expect(describeCriteria(criteria)).toBe("Property owners · Business Bay (AE) · apartment · 1 bedroom · for rent");
  });

  it("reads prices, studios, sale and business categories", () => {
    const a = parseBriefRules("2-3 bedroom villas for sale in Dubai Hills under AED 5M").criteria;
    expect(a).toMatchObject({ propertyType: "villa", bedroomsMin: 2, bedroomsMax: 3, listingType: "sale", priceMax: 5_000_000, currency: "AED", country: "AE" });
    expect(parseBriefRules("Studios to rent in JVC between 40k and 60k").criteria).toMatchObject({ bedroomsMin: 0, bedroomsMax: 0, priceMin: 40_000, priceMax: 60_000, listingType: "rent" });
    const b = parseBriefRules("Find dentists in London and offer them our AI receptionist").criteria;
    expect(b).toMatchObject({ target: "businesses", category: "dentists", locations: ["London"], country: "GB" });
    expect(parseBriefRules("Find 50 software companies in Manchester").criteria).toMatchObject({ target: "companies", limit: 50, country: "GB" });
  });

  it("normalises criteria from the AI or the form", () => {
    const c = normalizeCriteria({ target: "x", locations: "Marina; JLT", country: "ae", bedroomsMin: 3, bedroomsMax: 1, priceMin: "2M", limit: 9999, currency: "aed" });
    expect(c).toMatchObject({ target: "businesses", locations: ["Marina", "JLT"], country: "AE", bedroomsMin: 1, bedroomsMax: 3, priceMin: 2_000_000, limit: 500, currency: "AED" });
    expect(parseAmount("1.5 million")).toBe(1_500_000);
    expect(parseAmount("AED 120,000")).toBe(120_000);
  });
});

describe("PRO-03 / PRO-04 source choice", () => {
  const sources: SourceOption[] = [
    { key: "google_places", name: "Google Places", status: "allowed", category: "official_api", regions: [], configured: true },
    { key: "companies_house", name: "Companies House", status: "allowed", category: "public_registry", regions: ["GB"], configured: true },
    { key: "hunter", name: "Hunter", status: "under_review", category: "data_partner", regions: [], configured: true },
    { key: "property_feed", name: "Listings feed", status: "allowed", category: "licensed_feed", regions: [], configured: false },
    { key: "user_import", name: "Your own lists", status: "allowed", category: "user_export", regions: [], configured: true },
  ];
  it("offers the licensed feed for property owners, and says why it can't be used yet", () => {
    const out = chooseSources(parseBriefRules("1-bedroom apartments for rent in Business Bay").criteria, sources);
    const feed = out.find((s) => s.key === "property_feed")!;
    expect(feed.available).toBe(false);
    expect(feed.reason).toMatch(/hasn't connected/);
    expect(out.find((s) => s.key === "user_import")!.available).toBe(true);
  });
  it("never recommends a source under review, and respects regions", () => {
    const out = chooseSources(normalizeCriteria({ target: "companies", country: "AE", category: "software" }), sources);
    expect(out.find((s) => s.key === "hunter")).toMatchObject({ available: false, recommended: false });
    expect(out.find((s) => s.key === "companies_house")).toMatchObject({ available: false });
    expect(out[0]).toMatchObject({ key: "google_places", available: true });
  });
  it("maps categories to UK SIC codes", () => {
    expect(sicCodesFor({ category: "dentists", keywords: [], propertyType: null, target: "businesses" })).toEqual(["86230"]);
    expect(sicCodesFor({ category: null, keywords: [], propertyType: "apartment", target: "property_owners" })).toContain("68209");
  });
});

describe("PRO-02 de-duplication and statuses", () => {
  it("builds keys from email, phone, listing ID and (for companies) name and website", () => {
    const k = dedupeKeysOf("company", { company: "Palm Homes L.L.C.", website: "https://www.palmhomes.ae/about", email: "Info@PalmHomes.ae", phone: "+971 50 123 4567", listing_id: "BB-1" }, "feed");
    expect(k).toEqual(expect.arrayContaining(["c:palm homes", "d:palmhomes.ae", "e:info@palmhomes.ae", "p:1501234567", "l:feed:bb-1"]));
    expect(dedupeKeysOf("person", { name: "Sara", company: "Acme" })).toEqual([]);
    expect(normalizeCompany("Acme Trading LLC")).toBe(normalizeCompany("ACME llc"));
  });
  it("only lets review statuses be set before outreach, and never after an opt-out", () => {
    expect(canSetStatus("new", "approved")).toBe(true);
    expect(canSetStatus("approved", "rejected")).toBe(true);
    expect(canSetStatus("new", "contacted")).toBe(false);
    expect(canSetStatus("contacted", "approved")).toBe(false);
    expect(canSetStatus("replied", "won")).toBe(true);
    expect(canSetStatus("opted_out", "approved")).toBe(false);
  });
  it("says what happens next", () => {
    expect(nextAction("approved", false, null)).toMatch(/Add an email/);
    expect(nextAction("contacted", true, { status: "waiting", nextRunAt: "2026-11-12T09:00:00Z", nextStep: "3. AI call" })).toBe("3. AI call · 2026-11-12T09:00:00Z");
  });
});

describe("PRO-04 listings feed", () => {
  const c = parseBriefRules("1-bedroom apartments for rent in Business Bay under AED 120k").criteria;
  const listing = { area: "Business Bay, Dubai", property_type: "Apartment", bedrooms: "1", listing_type: "Rent", price: "95000" };
  it("filters by area, type, bedrooms, rent / sale and price", () => {
    expect(listingMatches(listing, c)).toBe(true);
    expect(listingMatches({ ...listing, bedrooms: "2" }, c)).toBe(false);
    expect(listingMatches({ ...listing, listing_type: "Sale" }, c)).toBe(false);
    expect(listingMatches({ ...listing, price: "150000" }, c)).toBe(false);
    expect(listingMatches({ ...listing, area: "Dubai Marina" }, c)).toBe(false);
    expect(listingMatches({ ...listing, property_type: "Villa" }, c)).toBe(false);
  });
  it("maps partner fields with the admin's mapping", () => {
    expect(mapFeedItem({ ref: "BB-7", community: { name: "Business Bay" }, beds: 1, owner: { phone: "+971500000001" } },
      { listing_id: "ref", area: "community.name", bedrooms: "beds", phone: "owner.phone" }))
      .toEqual({ listing_id: "BB-7", area: "Business Bay", bedrooms: "1", phone: "+971500000001" });
  });
});

describe("PRO-03 / PRO-06 draft campaign", () => {
  const { criteria, intent } = parseBriefRules("Find 1-bedroom apartments for rent in Business Bay and prepare a campaign offering owners our holiday-home management");
  const d = fallbackDraft(criteria, intent, "Palm Homes");
  it("drafts an agent, script, proposal and messages without inventing facts", () => {
    expect(d.agent.persona).toMatch(/AI assistant/);
    expect(d.agent.script).toMatch(/holiday-home management/);
    expect(d.messages.firstEmail.body).toMatch(/\{\{contact\.customFields\.intro\|/);
    expect(d.dailyCap).toBe(50);
  });
  it("builds Day 0 email → Day 1 WhatsApp → Day 3 call → Day 7 email", () => {
    const steps = draftSteps(d, { callCampaignId: "00000000-0000-0000-0000-000000000001", whatsappTemplate: "intro_offer" });
    expect(steps.map((s) => s.type)).toEqual(["email", "wait", "whatsapp", "wait", "call", "wait", "email"]);
    expect(steps.filter((s) => s.type === "wait").map((s) => s.days)).toEqual([1, 2, 4]);
    expect(draftSteps({ ...d, channels: ["email", "sms"] }).map((s) => s.type)).toEqual(["email", "wait", "sms", "wait", "email"]);
  });
  it("keeps edits within limits", () => {
    expect(normalizeDraft({ dailyCap: 5000, channels: ["email", "fax"] }, d)).toMatchObject({ dailyCap: 1000, channels: ["email"] });
  });
  it("writes a plain opening line from the prospect's own details", () => {
    expect(templateIntro({ bedrooms: "1", property_type: "apartment", area: "Business Bay", listing_type: "Rent" })).toBe("I saw your 1-bedroom apartment in Business Bay listed for rent.");
  });
});
