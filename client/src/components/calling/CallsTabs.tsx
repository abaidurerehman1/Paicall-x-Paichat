/**
 * The Calls section: one menu item, four tabs — History (/app/calls), Live (/app/live-calls), Callbacks & outcomes
 * (/app/callbacks) and Compliance (/app/calling-compliance). Each tab keeps its own address, so bookmarks, notifications and old links still open the right one.
 * The Live tab shows how many calls are on the line now (the same query the Live page uses, so they share the cache).
 */
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { CalendarClock, Phone, Radio, ShieldCheck } from "lucide-react";
import { cn } from "@/lib/utils";

export type CallsTab = "history" | "live" | "callbacks" | "compliance";

export const CALLS_TABS: Array<{ key: CallsTab; label: string; href: string; icon: typeof Phone }> = [
  { key: "history", label: "History", href: "/app/calls", icon: Phone },
  { key: "live", label: "Live", href: "/app/live-calls", icon: Radio },
  { key: "callbacks", label: "Callbacks & outcomes", href: "/app/callbacks", icon: CalendarClock },
  { key: "compliance", label: "Compliance", href: "/app/calling-compliance", icon: ShieldCheck },
];

export function CallsTabs({ active }: { active: CallsTab }) {
  const { data } = useQuery<{ data: { calls: unknown[] } }>({ queryKey: ["/api/live-calls"], refetchInterval: 10_000, retry: false });
  const live = Array.isArray(data?.data?.calls) ? data!.data.calls.length : 0;
  return (
    <nav aria-label="Calls" className="inline-flex h-10 max-w-full items-center overflow-x-auto rounded-md bg-muted p-1 text-muted-foreground" data-testid="calls-tabs">
      {CALLS_TABS.map((tab) => {
        const on = tab.key === active;
        return (
          <Link
            key={tab.key}
            href={tab.href}
            aria-current={on ? "page" : undefined}
            className={cn(
              "inline-flex items-center gap-1.5 whitespace-nowrap rounded-sm px-3 py-1.5 text-sm font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              on ? "bg-background text-foreground shadow-sm" : "hover:text-foreground",
            )}
            data-testid={`calls-tab-${tab.key}`}
          >
            <tab.icon className="h-4 w-4" />
            {tab.label}
            {tab.key === "live" && live > 0 && (
              <span className="ml-0.5 inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-1.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400" data-testid="calls-live-count">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" />
                {live}
              </span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}
