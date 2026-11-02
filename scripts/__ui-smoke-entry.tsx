/**
 * Render smoke test for the authenticated-app layout primitives.
 * Rendered to static markup via react-dom/server (no DOM/browser needed)
 * and bundled by scripts/ui-smoke.mjs (which supplies the @ / lucide-react
 * aliases). Asserts each primitive emits its expected content + test hooks.
 *
 * PLT-03 adds the product-shell checks: the unified sidebar, every sidebar link and redirect
 * target being a registered route, one marketing site, and the Billing plan usage card.
 * scripts/ui-smoke.mjs also compiles the whole client, so every route's page must build.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { PageHeader } from "@/components/layout/PageHeader";
import { StatCard } from "@/components/layout/StatCard";
import { EmptyState } from "@/components/layout/EmptyState";
import { LoadingState, StatCardSkeleton } from "@/components/layout/LoadingState";
import { Phone, Target } from "lucide-react";
import fs from "fs";
import path from "path";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router } from "wouter";
import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import { NAV_GROUPS, getAllNavItems } from "@/config/navigation";
import { PlanUsageCard } from "@/components/billing/PlanUsageCard";
import { legacyRedirectPath, withQuery } from "@shared/legacy-routes";
import { MODULES } from "@shared/modules";

let passed = 0;
function assert(cond: boolean, msg: string) {
  if (cond) {
    passed++;
    console.log("  ok  -", msg);
  } else {
    console.error("  FAIL -", msg);
    process.exitCode = 1;
  }
}

// PageHeader
const ph = renderToStaticMarkup(
  <PageHeader
    title="My Title"
    description="My description"
    icon={Target}
    actions={<button>Primary action</button>}
    testId="page-hdr"
  />,
);
assert(ph.includes("My Title"), "PageHeader renders the title");
assert(ph.includes("My description"), "PageHeader renders the description");
assert(ph.includes('data-testid="page-hdr"'), "PageHeader forwards testId");
assert(ph.includes("Primary action"), "PageHeader renders actions");
assert(ph.includes("<svg"), "PageHeader renders the icon chip");

// StatCard
const sc = renderToStaticMarkup(
  <StatCard
    label="Total Calls"
    value={1234}
    icon={Phone}
    accent="emerald"
    trend={12}
    hint="all time"
    valueTestId="stat-total"
  />,
);
assert(sc.includes("Total Calls"), "StatCard renders the label");
assert(sc.includes("1234"), "StatCard renders the value");
assert(sc.includes('data-testid="stat-total"'), "StatCard forwards valueTestId");
assert(sc.includes("12%"), "StatCard renders the trend");
assert(sc.includes("all time"), "StatCard renders the hint");

// StatCard without optional props (must not throw / must omit trend)
const scMin = renderToStaticMarkup(<StatCard label="Plain" value={0} />);
assert(scMin.includes("Plain") && scMin.includes(">0<"), "StatCard renders with only required props");

// EmptyState
const es = renderToStaticMarkup(
  <EmptyState
    icon={Target}
    title="Nothing here"
    description="No data yet"
    action={<button>Create</button>}
    testId="empty"
  />,
);
assert(es.includes("Nothing here"), "EmptyState renders the title");
assert(es.includes("No data yet"), "EmptyState renders the description");
assert(es.includes("Create"), "EmptyState renders the action");
assert(es.includes('data-testid="empty"'), "EmptyState forwards testId");

// LoadingState
const ls = renderToStaticMarkup(<LoadingState label="Loading data" />);
assert(ls.includes("Loading data"), "LoadingState renders its label");
assert(ls.includes("animate-spin"), "LoadingState renders a spinner");

// StatCardSkeleton
const sk = renderToStaticMarkup(<StatCardSkeleton count={4} />);
assert((sk.match(/animate-pulse/g) || []).length >= 4, "StatCardSkeleton renders the requested count");

// ── PLT-03: one product shell ──────────────────────────────────────────────
// Routes registered in the app (App.tsx + the chat section's own router).
const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), "utf8");
const appSrc = read("client/src/App.tsx");
const chatSrc = read("client/src/chat/ChatApp.tsx");
const routeTags = [...(appSrc + chatSrc).matchAll(/<Route path="([^"]+)"(?: component=\{(\w+)\})?/g)].map((m) => ({ path: m[1], component: m[2] }));
const toRegex = (pattern: string) =>
  new RegExp("^" + pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\/\*$/, "(/.*)?").replace(/:[A-Za-z]+/g, "[^/]+") + "$");
const isRouted = (url: string) => {
  const pathname = url.split(/[?#]/)[0];
  return routeTags.some((r) => toRegex(r.path).test(pathname));
};

// Sidebar: the card's information architecture, voice and chat side by side.
const groupLabels = NAV_GROUPS.filter((g) => g.labelKey).map((g) => g.fallbackLabel);
assert(
  JSON.stringify(groupLabels) === JSON.stringify(["AI Employees", "Conversations", "Campaigns", "CRM", "Operations", "Finance", "Settings"]),
  "sidebar groups follow the unified IA (AI Employees … Settings)",
);
const navItems = getAllNavItems();
const groupOf = (key: string) => NAV_GROUPS.find((g) => g.items.some((i) => i.key === key))?.key;
assert(groupOf("agents") === "ai-employees" && groupOf("chat-chatbots") === "ai-employees", "voice agents and chatbots share AI Employees");
assert(groupOf("inbox") === "conversations" && groupOf("calls") === "conversations", "inbox and calls share Conversations");
assert(!NAV_GROUPS.some((g) => g.key === "chat"), "no separate Chat block in the sidebar");
assert(new Set(navItems.map((i) => i.key)).size === navItems.length, "sidebar item keys are unique");
assert(new Set(navItems.map((i) => i.url)).size === navItems.length, "no sidebar destination is listed twice");
assert(!navItems.some((i) => i.url === "/app/chat/billing"), "no separate chat billing item");
const unrouted = navItems.filter((i) => !isRouted(i.url)).map((i) => i.url);
assert(unrouted.length === 0, `every sidebar link opens a registered route${unrouted.length ? ` (missing: ${unrouted.join(", ")})` : ""}`);
const navKeys = new Set(navItems.map((i) => i.key));
const strayKeys = MODULES.flatMap((m) => m.navKeys).filter((k) => !navKeys.has(k));
assert(strayKeys.length === 0, `module nav keys all exist in the sidebar${strayKeys.length ? ` (unknown: ${strayKeys.join(", ")})` : ""}`);

// Marketing: one site, old URLs redirect.
const legacy: [string, string][] = [
  ["/chat", "/product/chat-agent"],
  ["/chat/features", "/product/chat-agent"],
  ["/chat/pricing", "/pricing"],
  ["/chat/docs/", "/docs"],
  ["/chat/unknown-page", "/product/chat-agent"],
  ["/features", "/product/chat-agent"],
  ["/community", "/resources"],
  ["/dashboard", "/app/chat"],
  ["/dashboard/chatbots", "/app/chat/chatbots"],
  ["/dashboard/billing", "/app/billing?tab=plans"],
  ["/app/chat/billing", "/app/billing?tab=plans"],
  ["/dashboard/admin", "/admin/chat"],
  ["/onboarding", "/app/chat/onboarding"],
  ["/reset-password", "/login"],
];
for (const [from, to] of legacy) assert(legacyRedirectPath(from) === to, `${from} redirects to ${to}`);
for (const current of ["/", "/pricing", "/product/chat-agent", "/app/chat", "/app/billing", "/chatbot/abc", "/docs"]) {
  assert(legacyRedirectPath(current) === null, `${current} is a current page (no redirect)`);
}
assert(withQuery("/app/billing?tab=plans", "?session_id=1") === "/app/billing?tab=plans&session_id=1", "redirects keep the original query");
const unroutedTargets = legacy.map(([, to]) => to).filter((to) => !isRouted(to));
assert(unroutedTargets.length === 0, `every redirect target is a registered page${unroutedTargets.length ? ` (missing: ${unroutedTargets.join(", ")})` : ""}`);
const chatMarketingRoutes = routeTags.filter((r) => (r.path === "/chat" || r.path.startsWith("/chat/")) && r.component !== "LegacyChatRedirect");
assert(chatMarketingRoutes.length === 0, "no /chat copy of the marketing site is routed");
assert(!/ChatMarketing/.test(appSrc + chatSrc), "the old chat marketing entry point is gone");
const publicStart = appSrc.indexOf("function PublicRouter");
const publicRouter = appSrc.slice(publicStart, appSrc.indexOf("</Switch>", publicStart));
const publicPaths = [...publicRouter.matchAll(/<Route path="([^"]+)"/g)].map((m) => m[1]);
const dupes = publicPaths.filter((p, i) => publicPaths.indexOf(p) !== i);
assert(dupes.length === 0, `no public route is registered twice${dupes.length ? ` (${dupes.join(", ")})` : ""}`);

// Billing: one plan, call credits and chat usage together (English fallbacks, cached data).
await i18n.use(initReactI18next).init({ lng: "en", resources: {} });
const qc = new QueryClient({ defaultOptions: { queries: { queryFn: async () => null, staleTime: Infinity } } });
qc.setQueryData(["/api/chat-platform/usage"], {
  data: { plan: "pro", planName: "Pro", limits: { chatbots: 5, messagesPerMonth: 15000, embed: true, api: true }, messagesUsed: 1234, chatbots: 2 },
});
const pu = renderToStaticMarkup(
  <Router ssrPath="/app/billing">
    <QueryClientProvider client={qc}>
      <PlanUsageCard planName="Free" credits={4200} />
    </QueryClientProvider>
  </Router>,
);
assert(pu.includes('data-testid="card-plan-usage"'), "Billing renders the plan usage card");
assert(/data-testid="text-plan-usage-name"[^>]*>Pro</.test(pu), "the card names the one plan resolved by the server");
assert(/data-testid="usage-call-credits-value"[^>]*>4,200</.test(pu), "the card shows call credits");
assert(/data-testid="usage-chat-messages-value"[^>]*>1,234 \/ 15,000</.test(pu), "the card shows chat messages used of the allowance");
assert(/data-testid="usage-chatbots-value"[^>]*>2 \/ 5</.test(pu), "the card shows chatbots used of the allowance");

if (process.exitCode) {
  console.error(`\nUI smoke test FAILED (${passed} assertions passed).`);
} else {
  console.log(`\nUI smoke test PASSED — ${passed} assertions.`);
}
