/**
 * The Analytics section: one menu item, two tabs — Calls (/app/analytics) and Chats (/app/chat/analytics, the
 * chatbots' report). Each tab keeps its own address, so bookmarks and old links still open the right one. The Chats tab
 * shows only when the chat module is on for the account.
 */
import { Link } from "wouter";
import { MessageSquare, Phone } from "lucide-react";
import { cn } from "@/lib/utils";
import { useModules } from "@/hooks/use-modules";

export type AnalyticsTab = "calls" | "chats";

const TABS: Array<{ key: AnalyticsTab; label: string; href: string; icon: typeof Phone; navKey?: string }> = [
  { key: "calls", label: "Calls", href: "/app/analytics", icon: Phone },
  { key: "chats", label: "Chats", href: "/app/chat/analytics", icon: MessageSquare, navKey: "chat-analytics" },
];

export function AnalyticsTabs({ active }: { active: AnalyticsTab }) {
  const { isNavVisible } = useModules();
  const tabs = TABS.filter((t) => !t.navKey || isNavVisible(t.navKey));
  if (tabs.length < 2) return null;
  return (
    <nav aria-label="Analytics" className="inline-flex h-10 max-w-full items-center overflow-x-auto rounded-md bg-muted p-1 text-muted-foreground" data-testid="analytics-tabs">
      {tabs.map((tab) => {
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
            data-testid={`analytics-tab-${tab.key}`}
          >
            <tab.icon className="h-4 w-4" />
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
