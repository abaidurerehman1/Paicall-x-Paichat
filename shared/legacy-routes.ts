/**
 * PLT-03: one product. Old PaiChat URLs and the /chat marketing copy of the site now point to
 * the single PaiCall pages. The server answers these with 301 (server/index.ts) and the
 * client uses the same map for in-app links and client-side navigation, so both agree.
 */

/** Public marketing pages: old path → the one page that remains. */
const MARKETING_REDIRECTS: Record<string, string> = {
  "/chat": "/product/chat-agent",
  "/chat/features": "/product/chat-agent",
  "/features": "/product/chat-agent",
  "/chat/pricing": "/pricing",
  "/chat/integrations": "/integrations",
  "/chat/changelog": "/changelog",
  "/chat/docs": "/docs",
  "/chat/api-reference": "/api-reference",
  "/chat/blog": "/blog",
  "/chat/community": "/resources",
  "/community": "/resources",
  "/chat/about": "/about",
  "/chat/careers": "/careers",
  "/chat/contact": "/contact",
  "/chat/privacy": "/privacy",
};

/**
 * Where a retired URL lives now, or null when the path is current. `pathname` has no query
 * or hash; trailing slashes are ignored.
 */
export function legacyRedirectPath(pathname: string): string | null {
  const p = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  if (MARKETING_REDIRECTS[p]) return MARKETING_REDIRECTS[p];
  if (p.startsWith("/chat/")) return "/product/chat-agent";

  // PaiChat's dashboard (bookmarks, emails, Stripe return links)
  if (p === "/dashboard/billing" || p === "/app/chat/billing") return "/app/billing?tab=plans";
  if (p === "/dashboard/admin") return "/admin/chat";
  if (p === "/dashboard" || p.startsWith("/dashboard/")) return "/app/chat" + p.slice("/dashboard".length);
  if (p === "/onboarding") return "/app/chat/onboarding";
  if (p === "/forgot-password" || p === "/reset-password") return "/login";
  return null;
}

/** Appends the original query string to a target that may already have one. */
export function withQuery(target: string, search: string): string {
  const q = search.replace(/^\?/, "");
  if (!q) return target;
  return target + (target.includes("?") ? "&" : "?") + q;
}
