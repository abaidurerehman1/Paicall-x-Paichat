/**
 * Instagram ("Connect Instagram") on the integrations framework, with Meta's Instagram API with Unified Login: a
 * business shares its Instagram professional accounts by logging in with Instagram (or Facebook) — no Facebook Page
 * or linking needed; their DMs reach the Inbox and the AI like Messenger's. The work is in
 * server/instagram/service.ts. Messenger (and Instagram linked to a Page) keeps using "Facebook & Instagram".
 *
 * Admin setup (the same Meta app as "Facebook & Instagram", owned by a business portfolio):
 *   1. Use cases → Manage messaging & content on Instagram → Customize → API setup with Unified login →
 *      Create new configuration: System-user access token (never expires), asset Instagram account,
 *      permissions instagram_basic + instagram_manage_messages; Redirect URL <APP_URL>/api/integrations/oauth/callback
 *   2. Its Configuration ID → META_INSTAGRAM_CONFIG_ID (the app ID / secret are META_APP_ID / META_APP_SECRET)
 *   3. Configure webhooks on that tab: callback <APP_URL>/api/webhooks/messaging/meta, the same verify token,
 *      field `messages`
 *   4. Advanced Access for the configuration's permissions (App Review, Business Verification) and Live mode to serve
 *      businesses that aren't testers of the app
 *
 * The token is a Business Integration System User token for the client's business portfolio (the connection's
 * account); it doesn't expire. When the business removes the app, the connection turns red: connect again.
 */
import { ConnectionBrokenError, type IntegrationProvider, type SyncResult } from "../types";
import { GRAPH_BASE } from "../../whatsapp/config";

/** Instagram's token errors become the framework's "reconnect" error. */
async function asBroken<T>(fn: () => Promise<T>): Promise<T> {
  const { InstagramTokenError } = await import("../../instagram/service");
  try {
    return await fn();
  } catch (e) {
    if (e instanceof InstagramTokenError) throw new ConnectionBrokenError(`Instagram access was removed: ${e.message}. Connect Instagram again.`);
    throw e;
  }
}

const version = () => process.env.INSTAGRAM_GRAPH_VERSION?.trim() || "v27.0";
const ACCOUNTS_EVERY_MS = 30 * 60_000;

export const instagramLogin: IntegrationProvider = {
  id: "instagram_login",
  name: "Instagram only",
  description: "For an Instagram account without a Facebook Page: its DMs are answered by your AI in the Inbox. If your Instagram is linked to your Page, use Facebook & Instagram instead.",
  category: "other",
  setupHint: "Meta app → Manage messaging & content on Instagram → API setup with Unified login: configuration (system-user token) → META_INSTAGRAM_CONFIG_ID; webhook field `messages`.",
  returnPath: "/app/settings?tab=messaging",
  oauth: {
    // Facebook Login for Business with the Unified Login configuration: it sets the permissions (no scope) and lets
    // the person choose Instagram or Facebook (prompt=login always shows both).
    authorizeUrl: "https://www.facebook.com/dialog/oauth",
    tokenUrl: `${GRAPH_BASE}/${version()}/oauth/access_token`,
    scopes: [],
    authorizeParams: () => ({ config_id: process.env.META_INSTAGRAM_CONFIG_ID?.trim() ?? "", prompt: "login" }),
    clientIdEnv: "META_APP_ID",
    clientSecretEnv: "META_APP_SECRET",
    requiredEnv: ["META_INSTAGRAM_CONFIG_ID"],
    pkce: false,
  },
  // Every minute: DMs the webhook missed (one request per account). The account list and subscriptions: every 30 min.
  syncIntervalSeconds: 60,

  async getAccountInfo(ctx) {
    const { clientBusiness, sharedAccounts } = await import("../../instagram/service");
    const token = await ctx.getAccessToken();
    const [business, accounts] = await asBroken(() => Promise.all([clientBusiness(token), sharedAccounts(token)]));
    if (!accounts.length) throw new Error("No Instagram account was shared. Connect again and choose your Instagram account.");
    const names = accounts.map((a) => (a.username ? `@${a.username}` : a.igUserId));
    return { externalAccountId: business, label: `${names.join(", ")} (Instagram)` };
  },

  async onConnected(ctx) {
    const { saveAccounts } = await import("../../instagram/service");
    const accounts = await saveAccounts({ connectionId: ctx.connectionId, userId: ctx.userId }, await ctx.getAccessToken());
    await ctx.log("info", "accounts", `${accounts.map((a) => `@${a.username ?? a.igUserId}`).join(", ")}: DMs arrive in the Inbox`);
  },

  async onDisconnect(ctx) {
    const [{ igGraph }, { pool }] = await Promise.all([import("../../instagram/service"), import("../../db")]);
    const { rows } = await pool.query(`SELECT ig_user_id FROM instagram_accounts WHERE connection_id = $1 AND subscribed`, [ctx.connectionId]);
    const token = await ctx.getAccessToken();
    for (const a of rows) await igGraph(`${a.ig_user_id}/subscribed_apps`, token, { method: "DELETE" }).catch(() => {});
    await pool.query(`DELETE FROM instagram_accounts WHERE connection_id = $1`, [ctx.connectionId]);
  },

  /**
   * Every minute: takes in DMs the webhook didn't deliver (Meta documents missed notifications for accounts whose
   * linked Page wasn't shared). Every 30 minutes (and on a full sync): the shared accounts and their subscriptions.
   * A minute that found nothing isn't logged.
   */
  async sync(ctx, mode, cursor): Promise<SyncResult> {
    const [{ saveAccounts, missedMessages }, { handleMessagingEntry }] = await Promise.all([import("../../instagram/service"), import("../../social/service")]);
    return asBroken(async () => {
      const token = await ctx.getAccessToken();
      const accountsAt = Date.parse(String(cursor?.accountsAt ?? ""));
      const refreshAccounts = mode === "full" || !(Date.now() - accountsAt < ACCOUNTS_EVERY_MS);
      const accounts = refreshAccounts ? (await saveAccounts({ connectionId: ctx.connectionId, userId: ctx.userId }, token)).length : 0;
      let caughtUp = 0;
      for (const m of await missedMessages(ctx.connectionId, token)) {
        caughtUp += await handleMessagingEntry("instagram", { id: m.igUserId, messaging: m.events });
      }
      if (caughtUp) await ctx.log("info", "messages.catch_up", `${caughtUp} DM(s) the webhook had not delivered were added`);
      return {
        cursor: { accountsAt: refreshAccounts ? new Date().toISOString() : cursor?.accountsAt },
        stats: { ...(refreshAccounts ? { accounts } : {}), messagesCaughtUp: caughtUp },
        quiet: !refreshAccounts && !caughtUp,
      };
    });
  },
};
