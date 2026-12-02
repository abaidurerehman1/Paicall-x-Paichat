/**
 * Facebook & Instagram lead ads (INB-03) on the integrations framework (PLT-08). The work is in
 * server/meta-leads/service.ts; this adapter connects, keeps the pages / forms list fresh and catches up on leads.
 *
 * Admin setup (Meta app — the same app as WhatsApp works):
 *   1. Facebook Login for Business → Valid OAuth redirect URI: <APP_URL>/api/integrations/oauth/callback
 *   2. Permissions (App Review for live use): pages_show_list, pages_read_engagement, pages_manage_metadata,
 *      pages_manage_ads, leads_retrieval
 *   3. Webhooks → Page → callback <APP_URL>/api/webhooks/messaging/meta (same verify token as WhatsApp),
 *      subscribe to the `leadgen` field
 *   4. META_APP_ID / META_APP_SECRET (or Admin → Integrations)
 *   5. Each page: Meta Business Suite → Leads access → give this app access (CRM access) to the page's leads.
 *
 * Meta issues no refresh token: the login is swapped for a long-lived (≈60 day) token; when it lapses or access is
 * revoked, the connection turns red and asks to reconnect (leads already flowing keep using the page tokens).
 */
import { ConnectionBrokenError, type IntegrationProvider, type SyncResult } from "../types";
import { GRAPH_BASE, graphVersion } from "../../whatsapp/config";

const v = graphVersion();

export const metaLeadAds: IntegrationProvider = {
  id: "meta_lead_ads",
  name: "Facebook & Instagram",
  description: "Recommended if you have a Facebook Page. Lead ads arrive in the CRM in real time; Messenger and the Page's Instagram DMs are answered by your AI in the Inbox.",
  category: "ads",
  setupHint: "Meta app → Facebook Login redirect URI + Page webhook (leadgen) → META_APP_ID / META_APP_SECRET.",
  oauth: {
    authorizeUrl: `https://www.facebook.com/${v}/dialog/oauth`,
    tokenUrl: `${GRAPH_BASE}/${v}/oauth/access_token`,
    // Lead ads (INB-03) and Messenger / Instagram DMs (CHT-03). Accounts connected before CHT-03 reconnect to allow DMs.
    scopes: ["pages_show_list", "pages_read_engagement", "pages_manage_metadata", "pages_manage_ads", "leads_retrieval",
      "pages_messaging", "instagram_basic", "instagram_manage_messages"],
    clientIdEnv: "META_APP_ID",
    clientSecretEnv: "META_APP_SECRET",
  },
  syncIntervalMinutes: 15,

  async getAccountInfo(ctx) {
    const { graph } = await import("../../meta-leads/service");
    const me = await graph("me", await ctx.getAccessToken(), { params: { fields: "id,name" } });
    return { externalAccountId: String(me.id), label: me.name ? `${me.name} (Facebook)` : "Facebook account" };
  },

  async onConnected(ctx) {
    const [{ graph, refreshPages }, { platformCredentials, storeAccessToken }, { getProvider }] = await Promise.all([
      import("../../meta-leads/service"), import("../service"), import("../registry"),
    ]);
    // Short-lived (hours) → long-lived (≈60 days) user token.
    const creds = await platformCredentials(getProvider("meta_lead_ads")!);
    const long = await graph("oauth/access_token", await ctx.getAccessToken(), {
      params: { grant_type: "fb_exchange_token", client_id: creds.clientId ?? "", client_secret: creds.clientSecret ?? "", fb_exchange_token: await ctx.getAccessToken() },
    });
    if (long?.access_token) {
      await storeAccessToken(ctx.connectionId, long.access_token, long.expires_in ? new Date(Date.now() + Number(long.expires_in) * 1000) : null);
    }
    const r = await refreshPages({ connectionId: ctx.connectionId, userId: ctx.userId }, long?.access_token ?? (await ctx.getAccessToken()));
    await ctx.log("info", "pages", `${r.pages} page(s), ${r.forms} lead form(s) found`);
  },

  async onDisconnect(ctx) {
    const [{ graph }, { pool }, { decrypt }] = await Promise.all([import("../../meta-leads/service"), import("../../db"), import("../crypto")]);
    const { rows } = await pool.query(`SELECT page_id, access_token_enc FROM meta_lead_pages WHERE connection_id = $1 AND subscribed`, [ctx.connectionId]);
    for (const p of rows) {
      const token = decrypt(p.access_token_enc);
      if (token) await graph(`${p.page_id}/subscribed_apps`, token, { method: "DELETE" }).catch(() => {});
    }
    await pool.query(`DELETE FROM meta_lead_pages WHERE connection_id = $1`, [ctx.connectionId]);
  },

  async sync(ctx): Promise<SyncResult> {
    const { refreshPages, catchUp, MetaTokenError } = await import("../../meta-leads/service");
    try {
      const pages = await refreshPages({ connectionId: ctx.connectionId, userId: ctx.userId }, await ctx.getAccessToken());
      const caughtUp = await catchUp(ctx.connectionId);
      if (caughtUp) await ctx.log("info", "leads.catch_up", `${caughtUp} lead(s) the webhook had not delivered were added`);
      return { cursor: { at: new Date().toISOString() }, stats: { ...pages, leadsCaughtUp: caughtUp } };
    } catch (e) {
      if (e instanceof MetaTokenError) throw new ConnectionBrokenError(`Facebook access expired or was revoked: ${e.message}. Reconnect to keep receiving lead ads.`);
      throw e;
    }
  },
};
