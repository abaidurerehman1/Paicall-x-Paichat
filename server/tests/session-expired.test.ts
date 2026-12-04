import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Client logic (client/src/lib/session-expired.ts): an expired login opens the login page instead of leaving the
// page stuck with errors. The stored-login modules are replaced by a small in-memory state.
const h = vi.hoisted(() => ({
  owner: false,
  team: null as null | "user" | "admin",
  /** What the server says about the team session: valid, rejected (token cleared) or unreachable (token kept). */
  teamCheck: "valid" as "valid" | "rejected" | "unreachable",
}));

vi.mock("../../client/src/lib/auth-storage", () => ({
  AuthStorage: {
    isAuthenticated: () => h.owner,
    clearAuth: vi.fn(() => { h.owner = false; return true; }),
  },
}));
vi.mock("../../client/src/lib/team-auth", () => ({
  TeamAuth: {
    isAuthenticated: () => h.team !== null,
    getTeamType: () => h.team,
    clearAuth: vi.fn(() => { h.team = null; return true; }),
    validateSession: vi.fn(async () => {
      if (h.teamCheck === "valid") return { valid: true };
      if (h.teamCheck === "rejected") h.team = null;
      return { valid: false };
    }),
  },
}));

import { handleUnauthorized, isSignedIn, loginPageFor, resetSessionExpiredForTests } from "../../client/src/lib/session-expired";

const assign = vi.fn();
const fetchMock = vi.fn(async () => ({ ok: true }));

function at(pathname: string) {
  (globalThis as any).window = { location: { pathname, assign } };
}

beforeEach(() => {
  h.owner = false; h.team = null; h.teamCheck = "valid";
  assign.mockClear(); fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  resetSessionExpiredForTests();
  at("/app/campaigns");
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete (globalThis as any).window;
});

describe("expired login → login page", () => {
  it("owner: the refresh failed (login cleared) → /login?expired=1, server session ended", async () => {
    const was = (h.owner = true, isSignedIn());
    h.owner = false; // refreshAccessToken cleared it
    await handleUnauthorized("/api/campaigns", was);
    expect(assign).toHaveBeenCalledWith("/login?expired=1");
    expect(fetchMock).toHaveBeenCalledWith("/api/auth/logout", expect.objectContaining({ method: "POST" }));
  });

  it("owner still signed in after a successful refresh: that request was refused, not the login → stays", async () => {
    h.owner = true;
    await handleUnauthorized("/api/settings/password", true);
    expect(assign).not.toHaveBeenCalled();
  });

  it("team member whose session the server rejects → their own login page", async () => {
    h.team = "user"; h.teamCheck = "rejected";
    await handleUnauthorized("/api/campaigns", true);
    expect(assign).toHaveBeenCalledWith("/team/login?expired=1");
    h.team = "admin"; resetSessionExpiredForTests(); assign.mockClear(); at("/admin/users");
    await handleUnauthorized("/api/admin/users", true);
    expect(assign).toHaveBeenCalledWith("/admin/team/login?expired=1");
  });

  it("team session still valid, or the check could not reach the server → stays", async () => {
    h.team = "user"; h.teamCheck = "valid";
    await handleUnauthorized("/api/campaigns", true);
    h.teamCheck = "unreachable";
    await handleUnauthorized("/api/campaigns", true);
    expect(assign).not.toHaveBeenCalled();
  });

  it("signed out before the request, a login / code endpoint, a public page or the login page → nothing", async () => {
    await handleUnauthorized("/api/campaigns", false);
    await handleUnauthorized("/api/auth/login", true);
    await handleUnauthorized("/api/team/auth/verify-otp", true);
    at("/pricing");
    await handleUnauthorized("/api/campaigns", true);
    at("/login");
    await handleUnauthorized("/api/campaigns", true);
    expect(assign).not.toHaveBeenCalled();
  });

  it("many failing requests at once open the login page once", async () => {
    await Promise.all([1, 2, 3].map(() => handleUnauthorized("/api/x", true)));
    expect(assign).toHaveBeenCalledTimes(1);
  });

  it("login pages per kind of login", () => {
    expect(loginPageFor(null)).toBe("/login");
    expect(loginPageFor("user")).toBe("/team/login");
    expect(loginPageFor("admin")).toBe("/admin/team/login");
  });
});
