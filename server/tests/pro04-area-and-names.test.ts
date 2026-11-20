import { describe, expect, it, vi } from "vitest";

// PRO-04: Google Places results must be inside the area asked for, and names are fetched live (never stored).
vi.mock("../db", () => ({ db: {}, pool: { query: vi.fn(async () => ({ rows: [] })) } }));

import { addressMatchesArea, joinAreasWithCity, normalizeCriteria, parseAreas } from "@shared/prospecting";
import { googlePlaces, placeName } from "../prospecting/connectors/google-places";
import { isPlaceholderName, PLACEHOLDER_NAME_SQL } from "../prospecting/records";
import { liveNames } from "../prospecting/searches";
import { pool } from "../db";

describe("area matching", () => {
  it("Gulberg 3 means Gulberg 3 (written III, 3 or -III), not Gulberg 2 or DHA", () => {
    expect(addressMatchesArea("Gulberg 3, Lahore", "Main Boulevard, Gulberg III, Lahore, 54660, Pakistan")).toBe(true);
    expect(addressMatchesArea("Lahore Gulberg 3", "12 MM Alam Rd, Gulberg-III, Lahore")).toBe(true);
    expect(addressMatchesArea("gulberg iii", "Block C3 Gulberg 3, Lahore")).toBe(true);
    // Real Google listing: III typed with the letter L; "Block L" itself stays a letter.
    expect(addressMatchesArea("Gulberg 3", "58 L, Near Kalma Chowk Flyover, Block L Gulberg lll, Lahore, 54660")).toBe(true);
    expect(addressMatchesArea("Block L", "Block L Gulberg lll, Lahore")).toBe(true);
    expect(addressMatchesArea("Gulberg 3", "Block P Gulberg ll, Lahore")).toBe(false);
    expect(addressMatchesArea("Gulberg 3, Lahore", "Block T Gulberg 2, Lahore, 54650, Pakistan")).toBe(false);
    expect(addressMatchesArea("Gulberg 3, Lahore", "Phase 5 DHA, Lahore")).toBe(false);
  });

  it("a number stays with its word: a house number 3 does not make an address Gulberg 3", () => {
    expect(addressMatchesArea("Gulberg 3", "House 3, Gulberg 2, Lahore")).toBe(false);
  });

  it("Phase V equals Phase 5, and every word of the area must be there", () => {
    expect(addressMatchesArea("DHA Phase 5, Lahore", "Sector C, DHA Phase V, Lahore")).toBe(true);
    expect(addressMatchesArea("DHA Phase 5, Lahore", "DHA Phase 5, Karachi")).toBe(false);
  });

  it("a wider area matches all of it; filler words and country codes are not required", () => {
    expect(addressMatchesArea("Gulberg", "Gulberg 2, Lahore")).toBe(true);
    expect(addressMatchesArea("near Gulberg 3 PK", "Gulberg III, Lahore, Pakistan")).toBe(true);
    expect(addressMatchesArea("Dubai Marina, AE", "Marina Walk, Dubai Marina, Dubai, United Arab Emirates")).toBe(true);
    expect(addressMatchesArea("", "anything")).toBe(true);
  });

  it("ignores case, accents and punctuation", () => {
    expect(addressMatchesArea("São Paulo", "Av. Paulista, SAO PAULO - SP, Brazil")).toBe(true);
  });
});

describe("a location is one place", () => {
  it("a comma stays inside the place; ; or new lines separate places", () => {
    expect(parseAreas("Gulberg 3, Lahore")).toEqual(["Gulberg 3, Lahore"]);
    expect(parseAreas("Gulberg 3, Lahore; DHA Phase 5, Lahore\n Dubai Marina ;")).toEqual(["Gulberg 3, Lahore", "DHA Phase 5, Lahore", "Dubai Marina"]);
    expect(normalizeCriteria({ locations: "Gulberg 3, Lahore" }).locations).toEqual(["Gulberg 3, Lahore"]);
  });

  it("an area split from its city gets the city back, so the whole city is not searched", () => {
    expect(joinAreasWithCity(["Gulberg 3", "Lahore"])).toEqual(["Gulberg 3, Lahore"]);
    expect(joinAreasWithCity(["Gulberg 3", "DHA Phase 5, Lahore", "lahore"])).toEqual(["Gulberg 3, lahore", "DHA Phase 5, Lahore"]);
    expect(joinAreasWithCity(["Business Bay", "Dubai"])).toEqual(["Business Bay, Dubai"]);
  });

  it("cities on their own, or two cities with areas, stay as they are", () => {
    expect(joinAreasWithCity(["Dubai", "Abu Dhabi"])).toEqual(["Dubai", "Abu Dhabi"]);
    expect(joinAreasWithCity(["Lahore"])).toEqual(["Lahore"]);
    expect(joinAreasWithCity(["Gulberg 3", "Lahore", "Karachi"])).toEqual(["Gulberg 3", "Lahore", "Karachi"]);
    expect(joinAreasWithCity(["Gulberg 3, Lahore"])).toEqual(["Gulberg 3, Lahore"]);
  });
});

describe("Google Places search", () => {
  const place = (id: string, address: string) => ({
    id, location: { latitude: 31.5, longitude: 74.3 }, formattedAddress: address,
    addressComponents: [{ longText: address.split(",")[0], shortText: address.split(",")[0] }],
  });

  async function runSearch(locations: string[], places: any[]) {
    const bodies: any[] = [];
    const ctx: any = {
      userId: "u", apiKey: "k", config: {}, limit: 60, meter: {},
      source: { key: "google_places", name: "Google Places" },
      criteria: normalizeCriteria({ category: "hotel", locations, country: "PK" }),
      request: vi.fn(async (_url: string, init: any) => {
        bodies.push({ mask: init.headers["X-Goog-FieldMask"], body: JSON.parse(init.body) });
        return new Response(JSON.stringify({ places }), { status: 200 });
      }),
    };
    const found: any[] = [];
    for await (const page of googlePlaces.search(ctx)) found.push(...page);
    return { found, bodies };
  }

  it("keeps only places inside the area, and stores no address or name", async () => {
    const { found, bodies } = await runSearch(["Gulberg 3, Lahore"], [
      place("in-1", "Gulberg III, Lahore, Pakistan"),
      place("out-2", "Block T Gulberg 2, Lahore, 54650, Pakistan"),
      place("out-dha", "DHA Phase 5, Lahore, Pakistan"),
      place("in-2", "MM Alam Road, Gulberg 3, Lahore"),
    ]);
    expect(found.map((p) => p.sourceRecordId)).toEqual(["in-1", "in-2"]);
    expect(Object.keys(found[0].fields).sort()).toEqual(["lat", "lng", "place_id"]); // nothing else is kept
    expect(bodies[0].mask).toContain("places.formattedAddress");
    expect(bodies[0].body.textQuery).toContain("Gulberg 3, Lahore");
  });

  it("without an area every place is kept", async () => {
    const { found } = await runSearch([], [place("a", "Gulberg III, Lahore"), place("b", "DHA Phase 5, Lahore")]);
    expect(found).toHaveLength(2);
  });

  it("fetches a place's name only, with the cheapest field mask", async () => {
    let mask = "";
    const ctx: any = {
      apiKey: "k", source: { key: "google_places", name: "Google Places" },
      request: vi.fn(async (_url: string, init: any) => {
        mask = init.headers["X-Goog-FieldMask"];
        return new Response(JSON.stringify({ id: "p1", displayName: { text: "Gulberg Luxury apartments" } }), { status: 200 });
      }),
    };
    expect(await placeName(ctx, "p1")).toBe("Gulberg Luxury apartments");
    expect(mask).toBe("id,displayName");
  });
});

describe("Google names in the list (a paid lookup each)", () => {
  it("only a placeholder name needs Google; a name from Hunter, web research or typed in does not", () => {
    expect(isPlaceholderName("Google Places record ChIJ123")).toBe(true);
    expect(isPlaceholderName("Ghar47")).toBe(false);
    expect(isPlaceholderName("Records Hotel")).toBe(false);
  });

  it("looks up only Google places that still have the placeholder name, and nothing when none do", async () => {
    const query = vi.mocked(pool.query);
    query.mockClear();
    const id = "11111111-1111-1111-1111-111111111111";
    expect(await liveNames("u", [id, "not-an-id"])).toEqual({});
    expect(query).toHaveBeenCalledTimes(1);
    const sql = (query.mock.calls[0][0] as any).text as string;
    expect(sql).toContain("fields ? 'place_id'");
    expect(sql).toContain(PLACEHOLDER_NAME_SQL);
    expect((query.mock.calls[0][0] as any).values).toEqual(["u", [id]]);
  });
});
