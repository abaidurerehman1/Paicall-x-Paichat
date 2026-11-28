/**
 * The app's start-up requests, started by an inline script in index.html as soon as the HTML arrives, so they run
 * while the JavaScript downloads instead of in waves after it (each wave is a round trip to the server).
 *
 * The app takes each response once, through takePrefetched(), from the place that would otherwise fetch it
 * (getQueryFn). A response is used only when it succeeded, was made with the login the app is about to use, and
 * is fresh (taken within MAX_AGE_MS of the page starting); anything else is fetched again normally, so token
 * refresh, errors and team-member logins behave exactly as without this.
 */

type BootPrefetch = {
  /** The Authorization header the requests were made with (null: none). */
  auth: string | null;
  /** Date.now() when the requests started. */
  started: number;
  /** URL → the response, or null when the request failed. */
  requests: Record<string, Promise<Response | null>>;
};

declare global {
  interface Window {
    __bootPrefetch?: BootPrefetch;
  }
}

/** Start-up data older than this is not used: it is fetched again. */
const MAX_AGE_MS = 15_000;

/**
 * The response the page already requested for `url` with `authHeader`, or null (then fetch it as usual). Each
 * response is handed out once.
 */
export async function takePrefetched(url: string, authHeader: string | null): Promise<Response | null> {
  const boot = typeof window === "undefined" ? undefined : window.__bootPrefetch;
  const pending = boot?.requests[url];
  if (!boot || !pending) return null;
  delete boot.requests[url];
  if (boot.auth !== authHeader || Date.now() - boot.started > MAX_AGE_MS) return null;
  const res = await pending;
  return res?.ok ? res : null;
}
