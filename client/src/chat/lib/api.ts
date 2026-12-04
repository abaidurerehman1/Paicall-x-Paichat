/**
 * API client for the chat pages (merged from PaiChat).
 *
 * Same exports as PaiChat's lib/api, backed by PaiCall's sign-in: the short-lived
 * access token is refreshed before each call (ensureValidToken) and once more on a
 * 401. PaiChat paths are mapped to the merged server:
 *   /api/auth/me|profile|roles  → /api/chat-platform/me|profile|roles
 *   /api/auth/change-password   → PaiCall /api/auth/change-password
 *   /api/v1/chat                → unchanged (public API)
 *   /api/<anything else>        → /api/chat-platform/<anything else>
 */
import { AuthStorage } from "@/lib/auth-storage";
import { ensureValidToken, refreshAccessToken } from "@/lib/queryClient";
import { handleUnauthorized, isSignedIn } from "@/lib/session-expired";

export type ApiUser = {
  id: string;
  email: string;
  full_name?: string | null;
  business_name?: string | null;
  onboarding_completed?: boolean;
  created_at?: string;
};

/** HTTP error from the API. Used so auth can tell 401 from network/5xx. */
export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

/** Same origin: the merged server serves both the app and the API. */
export function getApiBase(): string {
  return typeof window !== "undefined" ? window.location.origin.replace(/\/$/, "") : "";
}

/** Current access token (may be about to expire — prefer getFreshToken for requests). */
export function getToken(): string | null {
  return AuthStorage.getToken();
}

/** Access token that is valid for the next request (refreshed if needed). */
export async function getFreshToken(): Promise<string | null> {
  await ensureValidToken();
  return AuthStorage.getToken();
}

export function toChatApiPath(path: string): string {
  if (path.startsWith("/api/v1/")) return path;
  const auth = path.match(/^\/api\/auth\/(me|profile|roles)(\b.*)?$/);
  if (auth) return `/api/chat-platform/${auth[1]}${auth[2] || ""}`;
  if (path.startsWith("/api/auth/")) return path;
  if (path.startsWith("/api/chat-platform/")) return path;
  if (path.startsWith("/api/")) return `/api/chat-platform/${path.slice("/api/".length)}`;
  return path;
}

/** PaiChat's change-password body → PaiCall's. */
function adaptBody(path: string, body: BodyInit | null | undefined): BodyInit | null | undefined {
  if (path !== "/api/auth/change-password" || typeof body !== "string") return body;
  const { current_password, new_password } = JSON.parse(body);
  return JSON.stringify({ currentPassword: current_password, newPassword: new_password });
}

async function parseJson(res: Response) {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(
      (data as { error?: string }).error || res.statusText || "Request failed",
      res.status,
      (data as { code?: string }).code,
    );
  }
  return data;
}

/**
 * fetch() with PaiCall auth: fresh token, cookies for the refresh call, one retry
 * after refreshing on 401. Used by api() and by the pages that stream or upload.
 */
export async function authFetch(url: string, init: RequestInit = {}, withAuth = true): Promise<Response> {
  const send = async () => {
    const headers = new Headers(init.headers || {});
    if (withAuth) {
      const token = await getFreshToken();
      if (token) headers.set("Authorization", `Bearer ${token}`);
    }
    return fetch(url, { ...init, headers, credentials: "include" });
  };
  const wasSignedIn = withAuth && isSignedIn();
  try {
    let res = await send();
    if (withAuth && res.status === 401 && AuthStorage.isAuthenticated() && (await refreshAccessToken())) {
      res = await send();
    }
    if (withAuth && res.status === 401) await handleUnauthorized(url, wasSignedIn);
    return res;
  } catch {
    // fetch only rejects when the request never reached the server.
    throw new Error("Cannot reach the server. Check your connection and try again in a moment.");
  }
}

export async function api<T = any>(
  path: string,
  options: RequestInit & { auth?: boolean; formData?: FormData } = {},
): Promise<T> {
  const { auth, formData, ...init } = options;
  const headers = new Headers(init.headers || {});
  let body = adaptBody(path, init.body);
  if (formData) {
    body = formData;
  } else if (body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const res = await authFetch(`${getApiBase()}${toChatApiPath(path)}`, { ...init, headers, body }, auth !== false);
  return parseJson(res) as Promise<T>;
}

/** Only localhost may show emailed codes in the page. Production must never. */
export function showDevAuthCode() {
  if (typeof window === "undefined") return false;
  return window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1";
}

export const authApi = {
  async me() {
    return api<{ user: ApiUser; roles: string[] }>("/api/auth/me");
  },
  async updateProfile(payload: Partial<ApiUser>) {
    return api<{ user: ApiUser }>("/api/auth/profile", {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
  },
  /** Signs out of the whole platform (PaiCall session). */
  signOut() {
    fetch("/api/auth/logout", { method: "POST", credentials: "include" }).catch(() => {});
    AuthStorage.clearAuth();
  },
};
