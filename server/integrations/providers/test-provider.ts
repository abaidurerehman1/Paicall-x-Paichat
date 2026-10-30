/**
 * Test-only provider: exercises the whole framework (OAuth, refresh, sync, webhooks, revoke)
 * against a fake OAuth server. Registered only when INTEGRATIONS_TEST_PROVIDER_URL is set and
 * NODE_ENV is not "production" (see registry.ts). Never shown on a real install.
 *
 * The fake server exposes /authorize, /token, /revoke, /me and /items.
 */
import crypto from "crypto";
import { ConnectionBrokenError, type IntegrationProvider } from "../types";
import { findConnectionByExternalId } from "../service";

export function createTestProvider(baseUrl: string): IntegrationProvider {
  return {
    id: "test_provider",
    name: "Test provider",
    description: "Development only: a fake OAuth service for testing the framework.",
    category: "other",
    oauth: {
      authorizeUrl: `${baseUrl}/authorize`,
      tokenUrl: `${baseUrl}/token`,
      revokeUrl: `${baseUrl}/revoke`,
      scopes: ["read"],
      clientIdEnv: "TEST_PROVIDER_CLIENT_ID",
      clientSecretEnv: "TEST_PROVIDER_CLIENT_SECRET",
    },
    syncIntervalMinutes: 1,
    async getAccountInfo(ctx) {
      const res = await ctx.authorizedFetch(`${baseUrl}/me`);
      if (!res.ok) throw new Error(`me failed ${res.status}`);
      const me = await res.json();
      return { externalAccountId: me.id, label: me.email };
    },
    async sync(ctx, mode, cursor) {
      const since = mode === "incremental" ? Number(cursor?.since ?? 0) : 0;
      const res = await ctx.authorizedFetch(`${baseUrl}/items?since=${since}`);
      if (res.status === 403) throw new ConnectionBrokenError("access revoked at the provider");
      if (!res.ok) throw new Error(`items failed ${res.status}`);
      const data = await res.json();
      return { cursor: { since: data.until }, stats: { items: data.items.length } };
    },
    webhook: {
      // HMAC-SHA256 of the raw body with the client secret, hex, in X-Test-Signature
      async verify(req) {
        const secret = process.env.TEST_PROVIDER_CLIENT_SECRET || "";
        const raw = (req as any).rawBody as Buffer | undefined;
        const sig = req.get("x-test-signature") || "";
        if (!raw || !secret) return null;
        const expected = crypto.createHmac("sha256", secret).update(raw).digest("hex");
        if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
        const account = (req.body as any)?.account;
        return typeof account === "string" ? findConnectionByExternalId("test_provider", account) : null;
      },
      async handle(ctx, req) {
        await ctx.log("info", "webhook.received", `Webhook: ${(req.body as any)?.event ?? "event"}`, { body: req.body });
      },
    },
  };
}
