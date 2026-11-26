/**
 * Tests only (never in production): a browser-session provider for a fake website (tests/e2e/browser-session-e2e.mjs),
 * so the live sign-in window, stored sessions, checks and sign-out handling are tested end to end without a real site.
 * Its /account page shows `data-account="<id>"` when signed in and sends signed-out visitors to /login. The fake site
 * can also make the check fail (500), show an access-quota page, or make the sync's work fail (`data-work-fail`) to
 * test those error paths.
 */
import { ConnectionBrokenError, type IntegrationProvider } from "../types";
import { withBrowserSession } from "../browser/session";

export function createTestBrowserProvider(baseUrl: string): IntegrationProvider {
  const host = new URL(baseUrl).hostname;
  const provider: IntegrationProvider = {
    id: "test_browser",
    name: "Test site",
    description: "A fake website for browser-session tests.",
    category: "other",
    browserSession: {
      loginUrl: `${baseUrl}/login`,
      allowedHosts: [host],
      instructions: "Sign in to the test site.",
      async identify(page) {
        const res = await page.goto(`${baseUrl}/account`, { waitUntil: "domcontentloaded" });
        if (!res || res.status() >= 500) throw new Error(`The test site's account check failed (${res?.status() ?? "no response"})`);
        const text = await page.locator("body").innerText({ timeout: 2_000 }).catch(() => "");
        if (/access quota/i.test(text)) throw new ConnectionBrokenError("The test site has reached its access quota. Retries are paused; reconnect only after the limit is lifted.");
        const id = await page.locator("[data-account]").first().getAttribute("data-account", { timeout: 2_000 }).catch(() => null);
        return id ? { externalAccountId: id, label: `Test account ${id}` } : null;
      },
      signedOutReason(page) {
        return new URL(page.url()).pathname.startsWith("/verify") ? "The test site wants to confirm it's you." : "The test site signed this session out.";
      },
    },
    async getAccountInfo(ctx) {
      return { externalAccountId: ctx.externalAccountId, label: `Test account ${ctx.externalAccountId}` };
    },
    async sync(ctx) {
      await withBrowserSession(ctx, provider.browserSession!, async (page) => {
        if (await page.locator("[data-work-fail]").count()) throw new Error("The fake sync failed on purpose");
      });
      return { stats: { sessionChecks: 1 } };
    },
    syncIntervalMinutes: 360,
  };
  return provider;
}
