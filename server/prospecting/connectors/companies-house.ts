/**
 * PRO-04: Companies House (UK company register). Active companies by area and industry (SIC codes), from the
 * Advanced Company Search. API key as the HTTP basic-auth user name. Official limit 600 requests per 5 minutes.
 *
 * Docs: https://developer-specs.company-information.service.gov.uk/companies-house-public-data-api/reference/search/advanced-company-search
 */
import { sicCodesFor } from "@shared/prospecting";
import type { Source } from "../policy";
import type { CaptureInput } from "../records";
import { baseUrl, failOn, type Connector, type ConnectorContext } from "./http";

const base = () => baseUrl("COMPANIES_HOUSE_API_BASE", "https://api.company-information.service.gov.uk");
const PAGE = 100;

export const companiesHouse: Connector = {
  key: "companies_house",
  label: "Companies House",
  configured: (_s: Source, apiKey) => !!apiKey,
  async *search(ctx: ConnectorContext) {
    const c = ctx.criteria;
    const sic = sicCodesFor(c);
    const auth = `Basic ${Buffer.from(`${ctx.apiKey ?? ""}:`).toString("base64")}`;
    const areas = c.locations.length ? c.locations : [""];
    let total = 0;
    for (const area of areas) {
      for (let start = 0; total < ctx.limit; start += PAGE) {
        const q = new URLSearchParams({ company_status: "active", size: String(PAGE), start_index: String(start) });
        if (area) q.set("location", area);
        if (sic.length) q.set("sic_codes", sic.join(","));
        else if (c.category || c.keywords.length) q.set("company_name_includes", (c.category || c.keywords[0])!.slice(0, 100));
        const res = await ctx.request(`${base()}/advanced-search/companies?${q}`, { headers: { Authorization: auth, Accept: "application/json" } });
        if (res.status === 404) break; // no (more) matches
        await failOn(res, ctx.source.name);
        const j: any = await res.json();
        const items: any[] = Array.isArray(j.items) ? j.items : [];
        const page: CaptureInput[] = items.filter((x) => x?.company_number && x?.company_name).map((x) => {
          const a = x.registered_office_address ?? {};
          return {
            sourceKey: ctx.source.key, sourceRecordId: String(x.company_number), kind: "company" as const,
            sourceUrl: `https://find-and-update.company-information.service.gov.uk/company/${encodeURIComponent(x.company_number)}`,
            fields: {
              company: String(x.company_name), company_number: String(x.company_number),
              address: [a.address_line_1, a.address_line_2, a.postal_code].filter(Boolean).join(", ") || undefined,
              city: a.locality ?? undefined, area: area || a.locality || undefined, country: "GB",
              industry: Array.isArray(x.sic_codes) && x.sic_codes.length ? `SIC ${x.sic_codes.join(", ")}` : undefined,
            },
          };
        });
        if (page.length) yield page.slice(0, ctx.limit - total);
        total += page.length;
        const hits = Number(j.hits ?? 0);
        if (items.length < PAGE || start + PAGE >= hits) break;
      }
      if (total >= ctx.limit) return;
    }
  },
};
