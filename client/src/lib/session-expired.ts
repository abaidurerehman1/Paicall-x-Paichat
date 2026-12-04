/**
 * When the login has expired, go to the login page instead of leaving a page that only shows errors.
 *
 * The route guards check the login once, when a page opens. Afterwards an expired session (refresh token gone,
 * inactivity timeout, team session revoked) only made each request fail with 401 and the page stayed as it was.
 * The request helpers (queryClient.ts, chat/lib/api.ts) call handleUnauthorized() after a 401 they could not
 * recover from by refreshing; this confirms the session is really gone and then opens the right login page.
 *
 * Not treated as expired: requests made while signed out, the login / refresh endpoints themselves, a 401 that
 * comes back although the session is still valid (that request was refused, not the login), and a network failure
 * while checking a team session.
 */
import { AuthStorage } from "./auth-storage";
import { TeamAuth } from "./team-auth";

/** Login, sign-up, refresh, password reset and code endpoints answer 401 for a wrong password or code. */
const AUTH_FLOW = /\/auth\/(login|logout|register|signup|refresh|forgot|reset|verify|otp|send-otp|google|magic)/i;

/** Pages that need a login. Elsewhere (public pages, the login pages) nothing is redirected. */
const SIGNED_IN_AREA = /^\/(app|admin|team)(\/|$)/;
const LOGIN_PAGES = ["/login", "/team/login", "/admin/team/login"];

/** Whether anyone is signed in on this browser: read before a request, passed back to handleUnauthorized(). */
export const isSignedIn = () => AuthStorage.isAuthenticated() || TeamAuth.isAuthenticated();

export function loginPageFor(teamType: "user" | "admin" | null): string {
  if (teamType === "admin") return "/admin/team/login";
  if (teamType === "user") return "/team/login";
  return "/login";
}

let redirecting = false;

/** Clears the stored login and opens the login page (a full page load, so no cached data of the old session stays). */
export function sessionExpired(teamType: "user" | "admin" | null = TeamAuth.isAuthenticated() ? TeamAuth.getTeamType() ?? "user" : null) {
  if (redirecting || typeof window === "undefined") return;
  const path = window.location.pathname;
  if (!SIGNED_IN_AREA.test(path) || LOGIN_PAGES.includes(path)) return;
  redirecting = true;
  if (teamType) {
    TeamAuth.clearAuth();
  } else {
    AuthStorage.clearAuth();
    // Ends the server session too (clears the HttpOnly refresh cookie); the page change doesn't wait for it.
    fetch("/api/auth/logout", { method: "POST", credentials: "include", keepalive: true }).catch(() => {});
  }
  window.location.assign(`${loginPageFor(teamType)}?expired=1`);
}

/**
 * After a 401 the caller could not recover from: open the login page when the session is really gone.
 * `wasSignedIn` is isSignedIn() from before the request (the refresh may have cleared the login since).
 */
export async function handleUnauthorized(url: string, wasSignedIn: boolean): Promise<void> {
  if (!wasSignedIn || AUTH_FLOW.test(url)) return;
  if (TeamAuth.isAuthenticated()) {
    const teamType = TeamAuth.getTeamType() ?? "user";
    const { valid } = await TeamAuth.validateSession();
    // validateSession clears the token only when the server rejects it; a network failure keeps it.
    if (valid || TeamAuth.isAuthenticated()) return;
    sessionExpired(teamType);
    return;
  }
  // The owner's login survives a successful refresh: then this request was refused, not the session.
  if (AuthStorage.isAuthenticated()) return;
  sessionExpired(null);
}

/** Tests only. */
export function resetSessionExpiredForTests() {
  redirecting = false;
}
