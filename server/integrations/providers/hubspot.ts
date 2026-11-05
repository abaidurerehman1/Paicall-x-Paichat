/**
 * INB-11: HubSpot as an external CRM (PLT-08 provider). Connecting it starts the two-way sync in
 * server/crm-sync/service.ts (every few seconds, not the framework's scheduled sync).
 *
 * Admin setup: a HubSpot public app (developers.hubspot.com) → Auth: redirect URL <APP_URL>/api/integrations/oauth/callback,
 * scopes crm.objects.contacts.read, crm.objects.contacts.write, crm.objects.deals.read, crm.objects.deals.write
 * (calls and notes are logged with the contacts scopes); HUBSPOT_CLIENT_ID / HUBSPOT_CLIENT_SECRET or the admin's
 * Integrations settings.
 */
import type { IntegrationProvider, ProviderContext } from "../types";
import { ConnectionBrokenError } from "../types";

const base = () => ((process.env.NODE_ENV !== "production" && process.env.HUBSPOT_API_BASE) || "https://api.hubapi.com").replace(/\/+$/, "");

export class HubSpotError extends Error {
  constructor(public status: number, message: string, public body?: any) { super(message); }
}

async function call(ctx: ProviderContext, method: string, path: string, body?: unknown): Promise<any> {
  const res = await ctx.authorizedFetch(`${base()}${path}`, {
    method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data: any = await res.json().catch(() => ({}));
  if (res.status === 401 || res.status === 403) {
    // A missing scope is as broken as a revoked token: the owner must reconnect.
    throw new ConnectionBrokenError(`HubSpot refused access (${res.status}): ${data?.message ?? "reconnect HubSpot"}`);
  }
  if (!res.ok) throw new HubSpotError(res.status, `HubSpot ${method} ${path.split("?")[0]} failed (${res.status}): ${String(data?.message ?? "").slice(0, 300)}`, data);
  return data;
}

export interface RemoteContact { id: string; properties: Record<string, string | null>; updatedAt: Date }
const contactOf = (c: any): RemoteContact => ({ id: String(c.id), properties: c.properties ?? {}, updatedAt: new Date(c.updatedAt ?? c.properties?.lastmodifieddate ?? Date.now()) });

// HubSpot-defined association types (v4): call → contact, note → contact, deal → contact.
const ASSOC = { call: 194, note: 202, deal: 3 } as const;
const assoc = (contactId: string, type: number) => [{ to: { id: contactId }, types: [{ associationCategory: "HUBSPOT_DEFINED", associationTypeId: type }] }];

export const hubspotApi = {
  async findContact(ctx: ProviderContext, by: { email?: string | null; phone?: string | null }, properties: string[]): Promise<RemoteContact | null> {
    for (const [prop, value] of [["email", by.email], ["phone", by.phone], ["mobilephone", by.phone]] as const) {
      if (!value) continue;
      const data = await call(ctx, "POST", "/crm/v3/objects/contacts/search", {
        filterGroups: [{ filters: [{ propertyName: prop, operator: "EQ", value }] }], properties, limit: 1,
      });
      if (data?.results?.[0]) return contactOf(data.results[0]);
    }
    return null;
  },

  async createContact(ctx: ProviderContext, properties: Record<string, string>): Promise<RemoteContact> {
    try {
      return contactOf(await call(ctx, "POST", "/crm/v3/objects/contacts", { properties }));
    } catch (e) {
      // Same email already in HubSpot ("Contact already exists. Existing ID: 123"): update that one.
      const existing = e instanceof HubSpotError && e.status === 409 ? /Existing ID:\s*(\d+)/i.exec(String(e.body?.message ?? ""))?.[1] : null;
      if (!existing) throw e;
      return hubspotApi.updateContact(ctx, existing, properties);
    }
  },

  async updateContact(ctx: ProviderContext, id: string, properties: Record<string, string>): Promise<RemoteContact> {
    return contactOf(await call(ctx, "PATCH", `/crm/v3/objects/contacts/${encodeURIComponent(id)}`, { properties }));
  },

  /** Contacts changed at or after `since`, oldest first (HubSpot's search: at most 100 per page, 10,000 per query). */
  async changedContacts(ctx: ProviderContext, since: Date, properties: string[], after?: string): Promise<{ contacts: RemoteContact[]; next: string | null }> {
    const data = await call(ctx, "POST", "/crm/v3/objects/contacts/search", {
      filterGroups: [{ filters: [{ propertyName: "lastmodifieddate", operator: "GTE", value: String(since.getTime()) }] }],
      sorts: [{ propertyName: "lastmodifieddate", direction: "ASCENDING" }],
      properties: [...new Set([...properties, "lastmodifieddate"])], limit: 100, ...(after ? { after } : {}),
    });
    return { contacts: (data?.results ?? []).map(contactOf), next: data?.paging?.next?.after ?? null };
  },

  async logCall(ctx: ProviderContext, contactId: string, c: { at: Date; title: string; body: string; direction: string; durationSeconds: number | null; from?: string | null; to?: string | null }) {
    const data = await call(ctx, "POST", "/crm/v3/objects/calls", {
      properties: {
        hs_timestamp: c.at.toISOString(), hs_call_title: c.title, hs_call_body: c.body, hs_call_status: "COMPLETED",
        hs_call_direction: c.direction === "inbound" ? "INBOUND" : "OUTBOUND",
        ...(c.durationSeconds ? { hs_call_duration: String(Math.round(c.durationSeconds * 1000)) } : {}),
        ...(c.from ? { hs_call_from_number: c.from } : {}), ...(c.to ? { hs_call_to_number: c.to } : {}),
      },
      associations: assoc(contactId, ASSOC.call),
    });
    return String(data.id);
  },

  async addNote(ctx: ProviderContext, contactId: string, at: Date, body: string) {
    const data = await call(ctx, "POST", "/crm/v3/objects/notes", { properties: { hs_timestamp: at.toISOString(), hs_note_body: body }, associations: assoc(contactId, ASSOC.note) });
    return String(data.id);
  },

  async upsertDeal(ctx: ProviderContext, dealId: string | null, contactId: string, properties: Record<string, string>) {
    if (dealId) {
      try {
        return String((await call(ctx, "PATCH", `/crm/v3/objects/deals/${encodeURIComponent(dealId)}`, { properties })).id);
      } catch (e) {
        if (!(e instanceof HubSpotError && e.status === 404)) throw e; // deleted in HubSpot: create it again
      }
    }
    return String((await call(ctx, "POST", "/crm/v3/objects/deals", { properties, associations: assoc(contactId, ASSOC.deal) })).id);
  },
};

export const hubspot: IntegrationProvider = {
  id: "hubspot",
  name: "HubSpot CRM",
  description: "Two-way sync of leads and HubSpot contacts, and every call (outcome, summary, recording link) and conversation logged on the contact.",
  category: "crm",
  setupHint: "HubSpot developer account → create an app → Auth: add the redirect URL and the scopes crm.objects.contacts.read/write and crm.objects.deals.read/write.",
  oauth: {
    authorizeUrl: "https://app.hubspot.com/oauth/authorize",
    tokenUrl: "https://api.hubapi.com/oauth/v1/token",
    scopes: ["oauth", "crm.objects.contacts.read", "crm.objects.contacts.write", "crm.objects.deals.read", "crm.objects.deals.write"],
    clientIdEnv: "HUBSPOT_CLIENT_ID",
    clientSecretEnv: "HUBSPOT_CLIENT_SECRET",
  },
  async getAccountInfo(ctx) {
    const token = await ctx.getAccessToken();
    const res = await fetch(`${base()}/oauth/v1/access-tokens/${encodeURIComponent(token)}`, { signal: AbortSignal.timeout(15_000) });
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok || !data.hub_id) throw new Error(`HubSpot account lookup failed (${res.status})`);
    return { externalAccountId: String(data.hub_id), label: data.hub_domain ? `${data.hub_domain} (${data.user ?? "HubSpot"})` : `HubSpot ${data.hub_id}` };
  },
  async onConnected(ctx) {
    const { ensureSyncState } = await import("../../crm-sync/service");
    await ensureSyncState(ctx.connectionId, ctx.userId);
  },
};
