/**
 * Using a stored browser session (types.ts BrowserSessionAuth) from a provider's sync: open it, check it is still
 * signed in, run the work, and store the session again (sites renew their cookies as they are used). When the site
 * signed it out or wants the owner to confirm it's them, the connection breaks with that reason: the framework turns
 * it red and tells the owner, who reconnects in the live window. Nothing tries to sign in again on its own.
 */
import type { Page } from "playwright-core";
import { ConnectionBrokenError, type BrowserSessionAuth, type ProviderContext } from "../types";
import { withSessionContext } from "./chrome";

const DEFAULT_SIGNED_OUT = "The site signed this session out. Reconnect and sign in again.";

export async function withBrowserSession<T>(ctx: ProviderContext, auth: BrowserSessionAuth, work: (page: Page) => Promise<T>, proxyId?: string | number): Promise<T> {
  const storageState = await ctx.getAccessToken();
  return withSessionContext({ allowedHosts: auth.allowedHosts, storageState, proxyId: proxyId ?? auth.proxyId }, async (context) => {
    const page = await context.newPage();
    const account = await auth.identify(page);
    if (!account) throw new ConnectionBrokenError(auth.signedOutReason?.(page) ?? DEFAULT_SIGNED_OUT);
    const result = await work(page);
    const { storeAccessToken } = await import("../service"); // loaded here: the service loads the providers
    await storeAccessToken(ctx.connectionId, JSON.stringify(await context.storageState()), null);
    return result;
  });
}
