/**
 * PRO-04: Google Maps Platform, Places API (New). Businesses by category and area.
 *
 * The policy (PRO-01) only lets us keep the place ID and, for 30 days, the location. The search also asks for the
 * address, used only while the search runs to drop places outside the area that was asked for (a text query treats
 * the area as a hint, so "Gulberg 3" also returns Gulberg 2 and DHA); it is not stored, and it is in the same price
 * tier as the location already requested. Name, address, phone and website are fetched live when someone looks at
 * the prospect (placeDetails, placeName) and are never stored. To contact a business, its email or phone comes from
 * another source (Find emails with the B2B provider, or typed in by the user).
 *
 * Docs: https://developers.google.com/maps/documentation/places/web-service/text-search
 */
import { addressMatchesArea, businessQuery } from "@shared/prospecting";
import type { Source } from "../policy";
import type { CaptureInput } from "../records";
import { baseUrl, failOn, type Connector, type ConnectorContext } from "./http";

const base = () => baseUrl("GOOGLE_PLACES_API_BASE", "https://places.googleapis.com");
const placeUrl = (id: string) => `https://www.google.com/maps/place/?q=place_id:${encodeURIComponent(id)}`;

export const googlePlaces: Connector = {
  key: "google_places",
  label: "Google Places",
  configured: (_s: Source, apiKey) => !!apiKey,
  async *search(ctx: ConnectorContext) {
    const c = ctx.criteria;
    // One text query per area (Google returns at most 60 places per query).
    const areas = c.locations.length ? c.locations : [""];
    let total = 0;
    for (const area of areas) {
      const textQuery = businessQuery({ ...c, locations: area ? [area] : [] });
      let pageToken: string | undefined;
      do {
        const res = await ctx.request(`${base()}/v1/places:searchText`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json", "X-Goog-Api-Key": ctx.apiKey ?? "",
            "X-Goog-FieldMask": "places.id,places.location,places.formattedAddress,places.addressComponents,nextPageToken",
          },
          body: JSON.stringify({ textQuery, pageSize: 20, ...(pageToken ? { pageToken } : {}), ...(c.country ? { regionCode: c.country.toLowerCase() } : {}) }),
        });
        await failOn(res, ctx.source.name);
        const j: any = await res.json();
        const inArea = (p: any) => !area || addressMatchesArea(area, placeAddressText(p));
        const page: CaptureInput[] = (Array.isArray(j.places) ? j.places : []).filter((p: any) => typeof p?.id === "string" && inArea(p)).map((p: any) => ({
          sourceKey: ctx.source.key, sourceRecordId: p.id, sourceUrl: placeUrl(p.id), kind: "company" as const,
          fields: {
            place_id: p.id,
            lat: p.location?.latitude !== undefined ? String(p.location.latitude) : undefined,
            lng: p.location?.longitude !== undefined ? String(p.location.longitude) : undefined,
          },
        }));
        if (page.length) yield page.slice(0, ctx.limit - total);
        total += page.length;
        pageToken = typeof j.nextPageToken === "string" && j.nextPageToken ? j.nextPageToken : undefined;
      } while (pageToken && total < ctx.limit);
      if (total >= ctx.limit) return;
    }
  },
};

/** All the place's address text: the formatted address and every component's name (sublocality, neighbourhood …). */
function placeAddressText(p: any): string {
  const parts: string[] = [];
  if (typeof p?.formattedAddress === "string") parts.push(p.formattedAddress);
  for (const c of Array.isArray(p?.addressComponents) ? p.addressComponents : []) {
    if (typeof c?.longText === "string") parts.push(c.longText);
    if (typeof c?.shortText === "string") parts.push(c.shortText);
  }
  return parts.join(", ");
}

/** A place's name only, live (shown in the prospect list, never stored). */
export async function placeName(ctx: Pick<ConnectorContext, "request" | "apiKey" | "source">, placeId: string): Promise<string | null> {
  const res = await ctx.request(`${base()}/v1/places/${encodeURIComponent(placeId)}`, {
    headers: { "X-Goog-Api-Key": ctx.apiKey ?? "", "X-Goog-FieldMask": "id,displayName" },
  });
  await failOn(res, ctx.source.name);
  const p: any = await res.json();
  return typeof p?.displayName?.text === "string" ? p.displayName.text : null;
}

/** Live details of a place (shown, never stored). */
export async function placeDetails(ctx: Pick<ConnectorContext, "request" | "apiKey" | "source">, placeId: string) {
  const res = await ctx.request(`${base()}/v1/places/${encodeURIComponent(placeId)}`, {
    headers: {
      "X-Goog-Api-Key": ctx.apiKey ?? "",
      "X-Goog-FieldMask": "id,displayName,formattedAddress,nationalPhoneNumber,internationalPhoneNumber,websiteUri,googleMapsUri,rating,userRatingCount,primaryTypeDisplayName,businessStatus",
    },
  });
  await failOn(res, ctx.source.name);
  const p: any = await res.json();
  return {
    name: p.displayName?.text ?? null, address: p.formattedAddress ?? null, phone: p.internationalPhoneNumber ?? p.nationalPhoneNumber ?? null,
    website: p.websiteUri ?? null, mapsUrl: p.googleMapsUri ?? placeUrl(placeId), rating: p.rating ?? null, ratings: p.userRatingCount ?? null,
    category: p.primaryTypeDisplayName?.text ?? null, businessStatus: p.businessStatus ?? null,
    attribution: "Google Maps", stored: false,
  };
}
