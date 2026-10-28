/**
 * Render smoke test for the authenticated-app layout primitives.
 * Rendered to static markup via react-dom/server (no DOM/browser needed)
 * and bundled by scripts/ui-smoke.mjs (which supplies the @ / lucide-react
 * aliases). Asserts each primitive emits its expected content + test hooks.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { PageHeader } from "@/components/layout/PageHeader";
import { StatCard } from "@/components/layout/StatCard";
import { EmptyState } from "@/components/layout/EmptyState";
import { LoadingState, StatCardSkeleton } from "@/components/layout/LoadingState";
import { Phone, Target } from "lucide-react";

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

if (process.exitCode) {
  console.error(`\nUI smoke test FAILED (${passed} assertions passed).`);
} else {
  console.log(`\nUI smoke test PASSED — ${passed} assertions.`);
}
