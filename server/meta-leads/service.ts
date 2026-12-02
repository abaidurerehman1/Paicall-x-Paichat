/**
 * INB-03: Facebook / Instagram lead ads → CRM leads in real time.
 *
 *   Connect      Integrations → "Facebook & Instagram lead ads" (Meta login, PLT-08). Right after connecting, the
 *                user token is swapped for a long-lived one and the pages (with their page tokens, encrypted) and
 *                their lead forms are read. Every sync (15 min) refreshes them.
 *   Forms        switched on per form (Lead intake → Sources). A form gets its own lead source, with a field mapping
 *                (form question → lead field) that can be edited; its page is subscribed to the leadgen webhook.
 *   Real time    Meta posts `leadgen` to the app's webhook (POST /api/webhooks/messaging/meta, object "page"); the
 *                lead is read with the page token and goes through intake (INB-01): dedupe, instant response
 *                (INB-05), routing (INB-07), qualification (INB-06).
 *   Catch-up     each sync also reads leads newer than the last one (missed webhooks); "Import recent leads" reads
 *                up to 90 days back. Leads older than 2 hours get no instant response (no "hi!" days later).
 *   Tokens       Meta has no refresh tokens: when access is revoked or the token expired (Graph error 190), the
 *                connection turns red with a reconnect prompt (Integrations and Lead intake).
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { decrypt, encrypt } from "../integrations/crypto";
import { markConnectionBroken, platformCredentials } from "../integrations/service";
import { GRAPH_BASE, graphVersion } from "../whatsapp/config";
import { createMetaFormSource, InboundError } from "../inbound/sources";
import { LEAD_FIELDS } from "@shared/inbound";
import { defaultMapping } from "@shared/meta-leads";

export class MetaTokenError extends Error {}

const LEAD_FIELDS_QUERY = "id,created_time,field_data,ad_id,ad_name,adset_name,campaign_name,form_id,platform,is_organic";
const RESPOND_WITHIN_MS = 2 * 3600_000;

/** A Graph API call with a user or page token. Error 190 (expired / revoked) → MetaTokenError. */
export async function graph(path: string, token: string, init: { method?: string; params?: Record<string, string> } = {}) {
  const url = new URL(`${GRAPH_BASE}/${graphVersion()}/${path.replace(/^\//, "")}`);
  for (const [k, v] of Object.entries(init.params ?? {})) url.searchParams.set(k, v);
  const res = await fetch(url, { method: init.method ?? "GET", headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15_000) });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok || data?.error) {
    const err = data?.error ?? {};
    if (err.code === 190 || res.status === 401) throw new MetaTokenError(err.message || "Facebook access expired or was revoked");
    throw new Error(`Facebook: ${err.error_user_msg || err.message || `HTTP ${res.status}`}`);
  }
  return data;
}

/** All pages of a Graph list (up to `max` pages of results). */
async function graphList(path: string, token: string, params: Record<string, string>, max = 10) {
  const out: any[] = [];
  let after: string | undefined;
  for (let i = 0; i < max; i++) {
    const data = await graph(path, token, { params: { limit: "100", ...params, ...(after ? { after } : {}) } });
    out.push(...(data.data ?? []));
    after = data.paging?.next ? data.paging?.cursors?.after : undefined;
    if (!after) break;
  }
  return out;
}

// ── Pages and forms ──────────────────────────────────────────────────────────────────

const PAGE_FIELDS = "id,name,access_token,instagram_business_account{id,username}";

/** The page IDs a token was granted (Facebook keeps them per permission) that a page list left out. */
export function missingGrantedPageIds(granularScopes: Array<{ scope?: string; target_ids?: string[] }> | undefined, listed: Iterable<string>): string[] {
  const have = new Set(Array.from(listed, String));
  const granted = (granularScopes ?? []).filter((s) => s.scope === "pages_show_list").flatMap((s) => s.target_ids ?? []).map(String);
  return Array.from(new Set(granted)).filter((id) => !have.has(id));
}

/**
 * Pages the person granted that me/accounts doesn't list. A page managed through a Business portfolio (rather than
 * personally) is granted (it is in the token's granular scopes) yet missing from me/accounts, so the connection
 * showed no pages. Those are read one by one. Needs the app's credentials (debug_token); none → none added.
 */
async function grantedPagesNotListed(userToken: string, listedIds: string[]): Promise<any[]> {
  const { getProvider } = await import("../integrations/registry");
  const creds = await platformCredentials(getProvider("meta_lead_ads")!);
  if (!creds.clientId || !creds.clientSecret) return [];
  const appToken = `${creds.clientId}|${creds.clientSecret}`;
  const dbg = await graph("debug_token", appToken, { params: { input_token: userToken, access_token: appToken } });
  const pages: any[] = [];
  for (const id of missingGrantedPageIds(dbg?.data?.granular_scopes, listedIds)) {
    const page = await graph(id, userToken, { params: { fields: PAGE_FIELDS } }).catch((e) => {
      if (e instanceof MetaTokenError) throw e;
      return null; // a page that can't be read is left out, like one Facebook didn't list
    });
    if (page?.id) pages.push(page);
  }
  return pages;
}

/** Reads the connection's pages and their lead forms (called after connecting and on every sync). */
export async function refreshPages(conn: { connectionId: string; userId: string }, userToken: string) {
  const listed = await graphList("me/accounts", userToken, { fields: PAGE_FIELDS });
  const extra = await grantedPagesNotListed(userToken, listed.map((p) => String(p.id))).catch((e) => {
    if (e instanceof MetaTokenError) throw e;
    console.warn(`[Meta leads] Granted pages could not be checked: ${e?.message ?? e}`);
    return [];
  });
  const pages = [...listed, ...extra];
  const seen: string[] = [];
  let forms = 0;
  for (const p of pages) {
    if (!p.id || !p.access_token) continue;
    seen.push(String(p.id));
    const { rows } = await utcQuery(pool,
      `INSERT INTO meta_lead_pages (user_id, connection_id, page_id, page_name, access_token_enc, ig_account_id, ig_username) VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (user_id, page_id) DO UPDATE SET connection_id = EXCLUDED.connection_id, page_name = EXCLUDED.page_name,
         access_token_enc = EXCLUDED.access_token_enc, ig_account_id = EXCLUDED.ig_account_id, ig_username = EXCLUDED.ig_username,
         last_error = NULL, updated_at = now() AT TIME ZONE 'UTC'
       RETURNING id`, [conn.userId, conn.connectionId, String(p.id), String(p.name ?? p.id).slice(0, 200), encrypt(String(p.access_token)),
        p.instagram_business_account?.id ? String(p.instagram_business_account.id) : null, p.instagram_business_account?.username ?? null]);
    const pageRowId = rows[0].id;
    try {
      const list = await graphList(`${p.id}/leadgen_forms`, String(p.access_token), { fields: "id,name,status,questions" });
      for (const f of list) {
        const questions = (f.questions ?? []).map((q: any) => ({ key: String(q.key ?? q.id ?? ""), label: String(q.label ?? q.key ?? ""), type: String(q.type ?? "CUSTOM") }))
          .filter((q: any) => q.key);
        await utcQuery(pool,
          `INSERT INTO meta_lead_forms (user_id, page_row_id, form_id, form_name, meta_status, questions) VALUES ($1, $2, $3, $4, $5, $6::jsonb)
           ON CONFLICT (user_id, form_id) DO UPDATE SET page_row_id = EXCLUDED.page_row_id, form_name = EXCLUDED.form_name,
             meta_status = EXCLUDED.meta_status, questions = EXCLUDED.questions, updated_at = now() AT TIME ZONE 'UTC'`,
          [conn.userId, pageRowId, String(f.id), String(f.name ?? f.id).slice(0, 200), f.status ?? null, JSON.stringify(questions)]);
        forms++;
      }
    } catch (e: any) {
      if (e instanceof MetaTokenError) throw e;
      await utcQuery(pool, `UPDATE meta_lead_pages SET last_error = $2 WHERE id = $1`, [pageRowId, String(e?.message ?? e).slice(0, 500)]);
    }
  }
  // Pages no longer granted: removed (their forms stop; the lead sources and leads stay).
  await utcQuery(pool, `DELETE FROM meta_lead_pages WHERE connection_id = $1 AND NOT (page_id = ANY ($2::text[]))`, [conn.connectionId, seen]);
  return { pages: seen.length, forms };
}

async function pageOfForm(userId: string, formRowId: string) {
  const { rows } = await utcQuery(pool,
    `SELECT f.*, p.page_id, p.page_name, p.access_token_enc, p.connection_id, p.id AS page_row
     FROM meta_lead_forms f JOIN meta_lead_pages p ON p.id = f.page_row_id WHERE f.id = $1 AND f.user_id = $2`, [formRowId, userId]);
  if (!rows[0]) throw new InboundError(404, "Form not found");
  return rows[0];
}

export const pageToken = (row: { access_token_enc: string | null }) => {
  const t = decrypt(row.access_token_enc);
  if (!t) throw new MetaTokenError("The page's access is missing; reconnect Facebook");
  return t;
};

/**
 * The page's webhook subscription follows what is switched on: leadgen for lead forms (INB-03), messages for
 * Messenger / Instagram DMs (CHT-03). Nothing on → unsubscribed.
 */
export async function syncPageSubscription(pageRowId: string) {
  const { rows } = await utcQuery(pool,
    `SELECT p.id, p.page_id, p.access_token_enc, p.messaging_enabled,
            EXISTS (SELECT 1 FROM meta_lead_forms f WHERE f.page_row_id = p.id AND f.enabled) AS has_forms
     FROM meta_lead_pages p WHERE p.id = $1`, [pageRowId]);
  const p = rows[0];
  if (!p) return;
  const fields = [...(p.has_forms ? ["leadgen"] : []), ...(p.messaging_enabled ? ["messages", "messaging_postbacks"] : [])];
  if (fields.length) {
    await graph(`${p.page_id}/subscribed_apps`, pageToken(p), { method: "POST", params: { subscribed_fields: fields.join(",") } });
  } else {
    await graph(`${p.page_id}/subscribed_apps`, pageToken(p), { method: "DELETE" }).catch(() => {});
  }
  await utcQuery(pool, `UPDATE meta_lead_pages SET subscribed = $2, last_error = NULL WHERE id = $1`, [p.id, fields.length > 0]);
}

/** Token trouble on a page → the connection needs reconnecting (red in Integrations, prompt in Lead intake). */
export async function tokenFailed(connectionId: string, pageRowId: string, e: unknown) {
  const msg = e instanceof Error ? e.message : String(e);
  await utcQuery(pool, `UPDATE meta_lead_pages SET last_error = $2 WHERE id = $1`, [pageRowId, msg.slice(0, 500)]);
  await markConnectionBroken(connectionId, `Facebook access expired or was revoked (${msg}). Reconnect to keep receiving lead ads.`);
}

/** Switches a form on (its lead source is created and its page subscribed to leadgen) or off. */
export async function setFormEnabled(userId: string, formRowId: string, enabled: boolean) {
  const f = await pageOfForm(userId, formRowId);
  try {
    if (enabled) {
      if (!f.source_id) {
        const source = await createMetaFormSource(userId, f.form_name, defaultMapping(f.questions ?? []));
        await utcQuery(pool, `UPDATE meta_lead_forms SET source_id = $2 WHERE id = $1`, [f.id, source.id]);
      } else {
        await utcQuery(pool, `UPDATE lead_sources SET enabled = true WHERE id = $1`, [f.source_id]);
      }
      // Leads from now on come in by webhook; earlier ones only through "Import recent leads".
      await utcQuery(pool, `UPDATE meta_lead_forms SET enabled = true, backfilled_at = coalesce(backfilled_at, now() AT TIME ZONE 'UTC'), updated_at = now() AT TIME ZONE 'UTC' WHERE id = $1`, [f.id]);
      await syncPageSubscription(f.page_row);
    } else {
      await utcQuery(pool, `UPDATE meta_lead_forms SET enabled = false, updated_at = now() AT TIME ZONE 'UTC' WHERE id = $1`, [f.id]);
      if (f.source_id) await utcQuery(pool, `UPDATE lead_sources SET enabled = false WHERE id = $1`, [f.source_id]);
      // Messages keep the page subscribed when DMs are on.
      await syncPageSubscription(f.page_row);
    }
  } catch (e) {
    if (e instanceof MetaTokenError) {
      await tokenFailed(f.connection_id, f.page_row, e);
      throw new InboundError(409, "Facebook access expired or was revoked. Reconnect Facebook in Integrations.");
    }
    throw new InboundError(502, e instanceof Error ? e.message : String(e));
  }
  return { enabled };
}

/** The form's field mapping (lead field → form question key), kept on its lead source. */
export async function setFormMapping(userId: string, formRowId: string, raw: unknown) {
  const f = await pageOfForm(userId, formRowId);
  if (!f.source_id) throw new InboundError(400, "Switch the form on first");
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new InboundError(400, "mapping: { leadField: questionKey }");
  const keys = new Set((f.questions ?? []).map((q: any) => q.key));
  const mapping: Record<string, string> = {};
  for (const [field, key] of Object.entries(raw as Record<string, unknown>)) {
    if (!(LEAD_FIELDS as readonly string[]).includes(field)) throw new InboundError(400, `Unknown lead field "${field}"`);
    if (key === null || key === "") continue;
    if (typeof key !== "string" || !keys.has(key)) throw new InboundError(400, `"${String(key)}" is not a question of this form`);
    mapping[field] = key;
  }
  await utcQuery(pool, `UPDATE lead_sources SET field_mapping = $2::jsonb, updated_at = now() AT TIME ZONE 'UTC' WHERE id = $1 AND user_id = $3`,
    [f.source_id, JSON.stringify(mapping), userId]);
  return { mapping };
}

// ── Leads ────────────────────────────────────────────────────────────────────────────

/** One Meta lead into the CRM (deduped by its id; an old one gets no instant response). */
async function ingest(f: any, lead: any): Promise<{ created: boolean }> {
  const [{ getSource }, { ingestLead }] = await Promise.all([import("../inbound/sources"), import("../inbound/intake")]);
  const source = await getSource(f.user_id, f.source_id);
  const at = lead.created_time ? new Date(lead.created_time) : new Date();
  const raw = {
    ...lead,
    utm_source: lead.platform === "ig" ? "instagram" : "facebook",
    utm_medium: lead.is_organic ? "organic" : "paid_social",
    utm_campaign: lead.campaign_name ?? undefined,
    utm_content: lead.ad_name ?? undefined,
    utm_term: lead.adset_name ?? undefined,
    form_name: f.form_name,
  };
  const r = await ingestLead(f.user_id, source, raw, {
    externalRef: `meta_lead:${lead.id}`, receivedAt: Number.isNaN(at.getTime()) ? null : at,
    respond: Date.now() - at.getTime() < RESPOND_WITHIN_MS,
  });
  if (r.created) {
    await utcQuery(pool,
      `UPDATE meta_lead_forms SET leads_received = leads_received + 1, last_lead_at = greatest(coalesce(last_lead_at, $2::timestamptz AT TIME ZONE 'UTC'), $2::timestamptz AT TIME ZONE 'UTC') WHERE id = $1`,
      [f.id, at]);
  }
  return { created: r.created };
}

/** A `leadgen` webhook: every account that switched this form on gets the lead. */
export async function handleLeadgen(change: { page_id?: unknown; form_id?: unknown; leadgen_id?: unknown }) {
  const pageId = String(change.page_id ?? ""), formId = String(change.form_id ?? ""), leadgenId = String(change.leadgen_id ?? "");
  if (!/^\d+$/.test(pageId) || !/^\d+$/.test(formId) || !/^\d+$/.test(leadgenId)) return 0;
  const { rows } = await utcQuery(pool,
    `SELECT f.*, p.page_id, p.access_token_enc, p.connection_id, p.id AS page_row FROM meta_lead_forms f JOIN meta_lead_pages p ON p.id = f.page_row_id
     JOIN integration_connections c ON c.id = p.connection_id JOIN lead_sources s ON s.id = f.source_id AND s.enabled
     WHERE f.form_id = $1 AND p.page_id = $2 AND f.enabled AND c.status <> 'disconnected'`, [formId, pageId]);
  let n = 0;
  for (const f of rows) {
    try {
      const lead = await graph(leadgenId, pageToken(f), { params: { fields: LEAD_FIELDS_QUERY } });
      if ((await ingest(f, lead)).created) n++;
    } catch (e: any) {
      if (e instanceof MetaTokenError) await tokenFailed(f.connection_id, f.page_row, e);
      else console.error(`[Meta lead ads] lead ${leadgenId} not read:`, e?.message ?? e);
    }
  }
  return n;
}

/** Leads of a form created after `since` (newest first from Meta), into the CRM. */
async function importSince(f: any, since: Date) {
  const leads = await graphList(`${f.form_id}/leads`, pageToken(f), {
    fields: LEAD_FIELDS_QUERY,
    filtering: JSON.stringify([{ field: "time_created", operator: "GREATER_THAN", value: Math.floor(since.getTime() / 1000) }]),
  }, 20);
  let created = 0;
  for (const lead of leads.reverse()) if ((await ingest(f, lead)).created) created++;
  return { read: leads.length, created };
}

/** "Import recent leads": the last `days` days (1–90; Meta keeps leads for 90 days). */
export async function backfillForm(userId: string, formRowId: string, days: number) {
  if (!Number.isInteger(days) || days < 1 || days > 90) throw new InboundError(400, "Import 1 to 90 days");
  const f = await pageOfForm(userId, formRowId);
  if (!f.enabled || !f.source_id) throw new InboundError(400, "Switch the form on first");
  try {
    const r = await importSince(f, new Date(Date.now() - days * 86400_000));
    await utcQuery(pool, `UPDATE meta_lead_forms SET backfilled_at = now() AT TIME ZONE 'UTC' WHERE id = $1`, [f.id]);
    return r;
  } catch (e) {
    if (e instanceof MetaTokenError) {
      await tokenFailed(f.connection_id, f.page_row, e);
      throw new InboundError(409, "Facebook access expired or was revoked. Reconnect Facebook in Integrations.");
    }
    throw new InboundError(502, e instanceof Error ? e.message : String(e));
  }
}

/** Sync catch-up: leads a webhook may have missed (newer than the last one received, at most 2 days back). */
export async function catchUp(connectionId: string) {
  const { rows } = await utcQuery(pool,
    `SELECT f.*, p.page_id, p.access_token_enc, p.connection_id, p.id AS page_row FROM meta_lead_forms f JOIN meta_lead_pages p ON p.id = f.page_row_id
     JOIN lead_sources s ON s.id = f.source_id AND s.enabled WHERE p.connection_id = $1 AND f.enabled`, [connectionId]);
  let created = 0;
  for (const f of rows) {
    const floor = Date.now() - 2 * 86400_000;
    const since = new Date(Math.max(floor, new Date(f.last_lead_at ?? f.backfilled_at ?? floor).getTime() - 5 * 60_000));
    try {
      created += (await importSince(f, since)).created;
    } catch (e) {
      if (e instanceof MetaTokenError) throw e;
      await utcQuery(pool, `UPDATE meta_lead_pages SET last_error = $2 WHERE id = $1`, [f.page_row, String((e as Error)?.message ?? e).slice(0, 500)]);
    }
  }
  return created;
}

// ── Overview (Lead intake → Sources) ─────────────────────────────────────────────────

export async function metaOverview(userId: string) {
  const { rows: conns } = await utcQuery(pool,
    `SELECT id, account_label, status, last_error, token_expires_at, last_sync_at FROM integration_connections
     WHERE user_id = $1 AND provider = 'meta_lead_ads' AND status <> 'disconnected' ORDER BY created_at`, [userId]);
  const { rows: forms } = await utcQuery(pool,
    `SELECT f.id, f.form_id, f.form_name, f.meta_status, f.questions, f.enabled, f.source_id, f.leads_received, f.last_lead_at, f.backfilled_at,
            p.id AS page_row_id, p.page_id, p.page_name, p.subscribed, p.last_error, p.connection_id, p.messaging_enabled, p.ig_account_id, p.ig_username, s.field_mapping
     FROM meta_lead_pages p LEFT JOIN meta_lead_forms f ON f.page_row_id = p.id LEFT JOIN lead_sources s ON s.id = f.source_id
     WHERE p.user_id = $1 ORDER BY p.page_name, f.form_name`, [userId]);
  const pages = new Map<string, any>();
  for (const r of forms) {
    const page = pages.get(r.page_row_id) ?? {
      id: r.page_row_id, pageId: r.page_id, name: r.page_name, subscribed: r.subscribed, lastError: r.last_error, connectionId: r.connection_id,
      messagingEnabled: r.messaging_enabled, instagram: r.ig_account_id ? { id: r.ig_account_id, username: r.ig_username } : null, forms: [] as any[],
    };
    if (r.id) {
      page.forms.push({
        id: r.id, formId: r.form_id, name: r.form_name, metaStatus: r.meta_status, questions: r.questions ?? [], enabled: r.enabled,
        sourceId: r.source_id, mapping: r.field_mapping ?? {}, leadsReceived: r.leads_received, lastLeadAt: r.last_lead_at, backfilledAt: r.backfilled_at,
      });
    }
    pages.set(r.page_row_id, page);
  }
  return {
    connections: conns.map((c) => ({
      id: c.id, label: c.account_label, status: c.status, lastError: c.last_error, tokenExpiresAt: c.token_expires_at, lastSyncAt: c.last_sync_at,
      needsReconnect: c.status === "error",
    })),
    pages: [...pages.values()],
  };
}
