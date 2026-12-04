/**
 * Using a stored browser session (types.ts BrowserSessionAuth) from a provider's sync: open it, check it is still
 * signed in, run the work, and store the session again (sites renew their cookies as they are used). When the site
 * signed it out or wants the owner to confirm it's them, the connection breaks with that reason: the framework turns
 * it red and tells the owner, who reconnects in the live window. Nothing tries to sign in again on its own.
 *
 * A failure because the site or the network couldn't be reached (chrome.ts isNetworkFailure) is a TemporarySyncError:
 * retried, never a reason to mark the connection broken. Nobody looks at these pages, so they load data only (no
 * images, fonts or video).
 */
import type { Page } from "playwright-core";
import { ConnectionBrokenError, TemporarySyncError, type BrowserSessionAuth, type ProviderContext } from "../types";
import { isNetworkFailure, withSessionContext } from "./chrome";
import type { ProxyConfig } from "./proxy";
import { proxyForConnection } from "./proxy-pool";

const DEFAULT_SIGNED_OUT = "The site signed this session out. Reconnect and sign in again.";

/**
 * proxy: the connection's own (pass it when already looked up); by default the client's from the pool, else the
 * provider's .env proxy, else direct, as at sign-in, so the site keeps seeing the same address.
 */
export async function withBrowserSession<T>(ctx: ProviderContext, auth: BrowserSessionAuth, work: (page: Page) => Promise<T>, proxy?: ProxyConfig | null): Promise<T> {
  const storageState = await ctx.getAccessToken();
  const through = proxy !== undefined ? proxy : await proxyForConnection(ctx.connectionId, auth.proxyId);
  try {
    return await useSession(ctx, auth, work, storageState, through);
  } catch (e) {
    throw asTemporaryWhenNetwork(e);
  }
}

/** A network failure becomes a TemporarySyncError with the same message; anything else is passed on unchanged. */
export function asTemporaryWhenNetwork(e: unknown): unknown {
  if (e instanceof ConnectionBrokenError || e instanceof TemporarySyncError || !isNetworkFailure(e)) return e;
  return new TemporarySyncError((e as Error).message, { cause: e });
}

async function useSession<T>(ctx: ProviderContext, auth: BrowserSessionAuth, work: (page: Page) => Promise<T>,
  storageState: string, through: ProxyConfig | null): Promise<T> {
  return withSessionContext({ allowedHosts: auth.allowedHosts, storageState, proxy: through, dataOnly: true }, async (context) => {
    const page = await context.newPage();
    const account = await auth.identify(page);
    if (!account) throw new ConnectionBrokenError(auth.signedOutReason?.(page) ?? DEFAULT_SIGNED_OUT);
    const persist = async () => {
      const { storeAccessToken } = await import("../service"); // loaded here: the service loads the providers
      await storeAccessToken(ctx.connectionId, JSON.stringify(await context.storageState()), null);
    };
    let result: T;
    try {
      result = await work(page);
    } catch (e) {
      // Sites renew cookies as pages are used. A transient failure in work() must not throw those renewed cookies
      // away, but a broken session (or a failure to read/store state) must not mask the original error.
      if (!(e instanceof ConnectionBrokenError)) await persist().catch(() => {});
      throw e;
    }
    await persist();
    return result;
  }, ctx.signal);
}
