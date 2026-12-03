/**
 * The Integrations section: one menu item, three tabs — Connections (/app/integrations), Chatbot API keys
 * (/app/chat/api-keys) and Chatbot API docs (/app/chat/api-docs). Each tab keeps its own address, so bookmarks still
 * open the right one. The chatbot API tabs follow the website chatbots module: with it off, Integrations has no tab bar.
 */
import { Link } from "wouter";
import { BookText, KeyRound, Plug } from "lucide-react";
import { cn } from "@/lib/utils";
import { useModules } from "@/hooks/use-modules";

export type IntegrationsTab = "connections" | "api-keys" | "api-docs";

const TABS: Array<{ key: IntegrationsTab; label: string; href: string; icon: typeof Plug; navKey?: string }> = [
  { key: "connections", label: "Connections", href: "/app/integrations", icon: Plug },
  { key: "api-keys", label: "Chatbot API keys", href: "/app/chat/api-keys", icon: KeyRound, navKey: "chat-api-keys" },
  { key: "api-docs", label: "Chatbot API docs", href: "/app/chat/api-docs", icon: BookText, navKey: "chat-api-docs" },
];

export function IntegrationsTabs({ active }: { active: IntegrationsTab }) {
  const { isNavVisible } = useModules();
  const tabs = TABS.filter((t) => !t.navKey || isNavVisible(t.navKey));
  if (tabs.length < 2) return null;
  return (
    <nav aria-label="Integrations" className="inline-flex h-10 max-w-full items-center overflow-x-auto rounded-md bg-muted p-1 text-muted-foreground" data-testid="integrations-tabs">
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
            data-testid={`integrations-tab-${tab.key}`}
          >
            <tab.icon className="h-4 w-4" />
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
