/**
 * PRO-04: the connectors behind prospecting sources. A source (PRO-01 policy row) is offered for searches only when
 * it is allowed, has a connector and the connector is set up (API key / feed URL). Property feeds: any source with
 * category "licensed_feed" uses the feed connector with its own settings, so several partners can be added.
 */
import { listSources, sourceApiKey, type Source } from "../policy";
import { companiesHouse } from "./companies-house";
import { googlePlaces } from "./google-places";
import { hunter } from "./hunter";
import { propertyFeed } from "./property-feed";
import type { Connector } from "./http";

const BY_KEY: Record<string, Connector> = { google_places: googlePlaces, companies_house: companiesHouse, hunter };

export function connectorFor(source: Pick<Source, "key" | "category">): Connector | null {
  return BY_KEY[source.key] ?? (source.category === "licensed_feed" ? propertyFeed : null);
}

export interface SourceAvailability {
  key: string; name: string; status: string; category: string; regions: string[]; conditions: string | null;
  searchable: boolean; configured: boolean; creditsPerCall: number; creditsPerResult: number;
}

/** Every source with whether it can search now (for the brief's source choice; only "allowed" ones are offered). */
export async function sourceAvailability(): Promise<SourceAvailability[]> {
  const all = await listSources({ allowedOnly: false });
  const out: SourceAvailability[] = [];
  for (const s of all) {
    const c = connectorFor(s);
    const configured = s.key === "user_import" ? true : c ? c.configured(s, await sourceApiKey(s.key)) : false;
    out.push({
      key: s.key, name: s.name, status: s.status, category: s.category, regions: s.regions, conditions: s.conditions,
      searchable: !!c?.search, configured, creditsPerCall: s.creditsPerCall, creditsPerResult: s.creditsPerResult,
    });
  }
  return out;
}

export { googlePlaces, companiesHouse, hunter, propertyFeed };
