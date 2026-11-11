/**
 * PRO-04: Hunter, the B2B data provider (chosen for this card: business emails by company domain, a public API and a
 * DPA). Two uses:
 *   search   Discover: companies matching the brief ("software companies in London") with their domain.
 *   enrich   Domain Search: the business email addresses Hunter knows for a company's domain; the best one (a named
 *            person with a role, else the company's general address) is added to the prospect.
 * Under review until the admin allows it (contract / DPA). Docs: https://hunter.io/api-documentation/v2
 */
import { businessQuery } from "@shared/prospecting";
import type { Source } from "../policy";
import type { CaptureInput } from "../records";
import { baseUrl, failOn, type Connector, type ConnectorContext } from "./http";

const base = () => baseUrl("HUNTER_API_BASE", "https://api.hunter.io");
const PAGE = 100;

export const hunter: Connector = {
  key: "hunter",
  label: "Hunter",
  configured: (_s: Source, apiKey) => !!apiKey,
  async *search(ctx: ConnectorContext) {
    let total = 0;
    for (let offset = 0; total < ctx.limit; offset += PAGE) {
      const asked = Math.min(PAGE, ctx.limit - total);
      const res = await ctx.request(`${base()}/v2/discover?api_key=${encodeURIComponent(ctx.apiKey ?? "")}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: businessQuery(ctx.criteria), limit: asked, offset }),
      });
      await failOn(res, ctx.source.name);
      const j: any = await res.json();
      const items: any[] = Array.isArray(j.data) ? j.data : [];
      const page: CaptureInput[] = items.filter((x) => typeof x?.domain === "string" && x.domain).map((x) => ({
        sourceKey: ctx.source.key, sourceRecordId: x.domain, sourceUrl: `https://hunter.io/search/${encodeURIComponent(x.domain)}`, kind: "company" as const,
        fields: { company: x.organization || x.domain, website: x.domain, industry: ctx.criteria.category ?? undefined, area: ctx.criteria.locations[0] },
      }));
      if (page.length) yield page;
      total += page.length;
      if (items.length < asked) break;
    }
  },
};

export interface FoundEmail { email: string; name: string | null; title: string | null; phone: string | null; confidence: number; personal: boolean }

/** The business emails Hunter has for a domain, best first (a named person with a role, then by confidence). */
export async function domainSearch(ctx: Pick<ConnectorContext, "request" | "apiKey" | "source">, domain: string): Promise<{ organization: string | null; emails: FoundEmail[] }> {
  const res = await ctx.request(`${base()}/v2/domain-search?domain=${encodeURIComponent(domain)}&limit=10&api_key=${encodeURIComponent(ctx.apiKey ?? "")}`);
  await failOn(res, ctx.source.name);
  const d: any = (await res.json())?.data ?? {};
  const emails: FoundEmail[] = (Array.isArray(d.emails) ? d.emails : []).filter((e: any) => typeof e?.value === "string").map((e: any) => ({
    email: e.value, name: [e.first_name, e.last_name].filter(Boolean).join(" ") || null, title: e.position ?? null, phone: e.phone_number ?? null,
    confidence: Number(e.confidence) || 0, personal: e.type === "personal",
  }));
  emails.sort((a, b) => Number(!!(b.personal && b.title)) - Number(!!(a.personal && a.title)) || b.confidence - a.confidence);
  return { organization: d.organization ?? null, emails };
}
