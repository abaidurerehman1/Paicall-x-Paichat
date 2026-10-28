/**
 * react-router-dom compatibility layer for the chat pages (merged from PaiChat),
 * built on PaiCall's wouter.
 *
 * The chat code still thinks in PaiChat's URLs (/dashboard/chatbots, /pricing, /).
 * toPlatformPath() maps those to where they live in the merged app, and
 * useLocation() maps back, so page logic that compares pathnames is unchanged.
 */
import { forwardRef, useEffect, type AnchorHTMLAttributes, type ReactNode } from "react";
import {
  useLocation as useWouterLocation,
  useParams as useWouterParams,
  useSearch,
  useSearchParams as useWouterSearchParams,
} from "wouter";

/** PaiChat public pages that now live under /chat (PaiCall owns the bare paths). */
const MARKETING_PAGES = [
  "features", "pricing", "integrations", "changelog", "docs", "api-reference",
  "blog", "community", "about", "careers", "contact", "privacy",
];

export function toPlatformPath(path: string): string {
  if (!path || /^[a-z]+:/i.test(path) || path.startsWith("#")) return path;
  const match = path.match(/^([^?#]*)(.*)$/);
  const pathname = match?.[1] || "/";
  const rest = match?.[2] || "";

  let mapped = pathname;
  if (pathname === "/dashboard/admin") mapped = "/admin/chat";
  else if (pathname === "/dashboard" || pathname.startsWith("/dashboard/")) mapped = "/app/chat" + pathname.slice("/dashboard".length);
  else if (pathname === "/onboarding") mapped = "/app/chat/onboarding";
  else if (pathname === "/forgot-password" || pathname === "/reset-password") mapped = "/login";
  else if (pathname === "/") mapped = "/chat";
  else {
    const first = pathname.split("/")[1];
    if (MARKETING_PAGES.includes(first)) mapped = "/chat" + pathname;
  }
  return mapped + rest;
}

export function toLegacyPath(pathname: string): string {
  if (pathname === "/admin/chat") return "/dashboard/admin";
  if (pathname === "/app/chat/onboarding") return "/onboarding";
  if (pathname === "/app/chat" || pathname.startsWith("/app/chat/")) return "/dashboard" + pathname.slice("/app/chat".length);
  if (pathname === "/chat") return "/";
  if (pathname.startsWith("/chat/")) return pathname.slice("/chat".length);
  return pathname;
}

type To = string | { pathname?: string; search?: string; hash?: string };
type NavigateOptions = { replace?: boolean; state?: unknown };

function resolveTo(to: To): string {
  if (typeof to === "string") return toPlatformPath(to);
  const pathname = to.pathname ?? window.location.pathname;
  const search = to.search ? (to.search.startsWith("?") ? to.search : `?${to.search}`) : "";
  const hash = to.hash ? (to.hash.startsWith("#") ? to.hash : `#${to.hash}`) : "";
  // A pathname given in an object is a PaiChat path too.
  const base = to.pathname !== undefined ? toPlatformPath(pathname) : pathname;
  return base + search + hash;
}

export function useNavigate() {
  const [, setLocation] = useWouterLocation();
  return (to: To | number, options: NavigateOptions = {}) => {
    if (typeof to === "number") {
      window.history.go(to);
      return;
    }
    const target = resolveTo(to);
    const hashIndex = target.indexOf("#");
    if (hashIndex >= 0) {
      // wouter tracks path + search only; keep the hash and tell listeners about it.
      const url = target;
      if (options.replace) window.history.replaceState(options.state ?? null, "", url);
      else window.history.pushState(options.state ?? null, "", url);
      window.dispatchEvent(new PopStateEvent("popstate", { state: options.state ?? null }));
      window.dispatchEvent(new HashChangeEvent("hashchange"));
      return;
    }
    setLocation(target, { replace: options.replace, state: options.state ?? null });
  };
}

export type ChatLocation = { pathname: string; search: string; hash: string; state: unknown; key: string };

export function useLocation(): ChatLocation {
  const [path] = useWouterLocation();
  const search = useSearch();
  const hash = typeof window !== "undefined" ? window.location.hash : "";
  const state = typeof window !== "undefined" ? window.history.state : null;
  return {
    pathname: toLegacyPath(path),
    search: search ? `?${search}` : "",
    hash,
    state,
    key: `${path}?${search}${hash}`,
  };
}

export function useParams<T extends Record<string, string | undefined> = Record<string, string | undefined>>(): T {
  return useWouterParams() as T;
}

export function useSearchParams() {
  return useWouterSearchParams();
}

type LinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> & {
  to: To;
  replace?: boolean;
  state?: unknown;
  children?: ReactNode;
};

export const Link = forwardRef<HTMLAnchorElement, LinkProps>(({ to, replace, state, onClick, target, ...rest }, ref) => {
  const navigate = useNavigate();
  const href = resolveTo(to);
  const external = /^[a-z]+:/i.test(href);
  return (
    <a
      ref={ref}
      href={href}
      target={target}
      onClick={(e) => {
        onClick?.(e);
        if (e.defaultPrevented || external || target === "_blank") return;
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        navigate(to, { replace, state });
      }}
      {...rest}
    />
  );
});
Link.displayName = "Link";

export type NavLinkProps = Omit<LinkProps, "className" | "children"> & {
  className?: string | ((args: { isActive: boolean; isPending: boolean }) => string | undefined);
  end?: boolean;
  children?: ReactNode | ((args: { isActive: boolean; isPending: boolean }) => ReactNode);
};

export const NavLink = forwardRef<HTMLAnchorElement, NavLinkProps>(({ to, end, className, children, ...rest }, ref) => {
  const { pathname } = useLocation();
  const target = typeof to === "string" ? to.split(/[?#]/)[0] : to.pathname || "";
  const isActive = end ? pathname === target : pathname === target || pathname.startsWith(`${target.replace(/\/$/, "")}/`);
  const args = { isActive, isPending: false };
  return (
    <Link ref={ref} to={to} className={typeof className === "function" ? className(args) : className} {...rest}>
      {typeof children === "function" ? children(args) : children}
    </Link>
  );
});
NavLink.displayName = "NavLink";

export function Navigate({ to, replace, state }: { to: To; replace?: boolean; state?: unknown }) {
  const navigate = useNavigate();
  useEffect(() => {
    navigate(to, { replace, state });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}
