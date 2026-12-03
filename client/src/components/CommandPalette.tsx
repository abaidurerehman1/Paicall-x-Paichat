import * as React from "react";
import { useLocation } from "wouter";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import {
  LayoutGrid, Sparkles, Zap, BookOpen, Settings, ContactRound, Target, Phone, MessageSquare, Home, CalendarDays, ClipboardList,
  Wrench, Receipt, HardHat, Megaphone, Clock, Loader2,
} from "lucide-react";
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator } from "@/components/ui/command";
import { useCommandMenuShortcut } from "@/components/ui/command-menu";
import { getAllNavItems } from "@/config/navigation";
import { usePluginStatus } from "@/hooks/use-plugin-status";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { askAssistant } from "@/components/dashboard/AssistantPanel";
import type { SearchKind, SearchResult } from "@shared/search";

interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

type Group = { kind: SearchKind; label: string; items: SearchResult[] };
type Recent = SearchResult & { openedAt: string };

const KIND_ICON: Record<SearchKind, React.ComponentType<{ className?: string }>> = {
  contact: ContactRound, lead: Target, call: Phone, conversation: MessageSquare, property: Home, reservation: CalendarDays,
  task: ClipboardList, ticket: Wrench, invoice: Receipt, supplier: HardHat, campaign: Megaphone,
};

function useDebounced<T>(value: T, ms: number) {
  const [v, setV] = React.useState(value);
  React.useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/**
 * Global ⌘K / Ctrl+K command center: search every record (DSH-07: contacts, leads, calls by phone number,
 * conversations, properties, bookings, tasks, tickets, invoices, suppliers, campaigns — only what the
 * person's role may see), jump back to recently opened records, go to any section or a creation flow, or
 * hand the question to the assistant.
 */
export function CommandPalette({ open, onOpenChange }: CommandPaletteProps) {
  const [, setLocation] = useLocation();
  const { t } = useTranslation();
  const { isEnabled: messagingEnabled } = usePluginStatus("messaging") as { isEnabled: boolean };
  const [query, setQuery] = React.useState("");
  const q = useDebounced(query.trim(), 200);

  React.useEffect(() => { if (!open) setQuery(""); }, [open]);

  const { data: results, isFetching } = useQuery<{ data: { query: string; groups: Group[] } }>({
    queryKey: [`/api/search?q=${encodeURIComponent(q)}`],
    enabled: open && q.length >= 2,
    staleTime: 15_000,
    placeholderData: (prev) => prev,
  });
  const { data: recent } = useQuery<{ data: Recent[] }>({ queryKey: ["/api/search/recent"], enabled: open && !query.trim() });

  const go = (url: string) => {
    setLocation(url);
    onOpenChange(false);
  };
  const openResult = (r: SearchResult) => {
    // Remembered for "Recent" (best effort).
    apiRequest("POST", "/api/search/recent", { kind: r.kind, id: r.id, title: r.title, subtitle: r.subtitle, link: r.link })
      .then(() => queryClient.invalidateQueries({ queryKey: ["/api/search/recent"] }))
      .catch(() => {});
    go(r.link);
  };

  const staticGroups = React.useMemo(() => {
    // Every menu item counts as shown here, so an item standing in for a hidden one (and listed as its tab) isn't repeated.
    const navItems = getAllNavItems().filter((item) => !item.when || item.when({ messagingEnabled, isNavVisible: () => true }));
    return [
      {
        heading: t("commandPalette.create", "Create"),
        items: [
          { key: "create-campaign", label: t("commandPalette.createCampaign", "Create campaign"), icon: Sparkles, url: "/app/campaigns" },
          { key: "create-agent", label: t("commandPalette.createAgent", "Create agent"), icon: Sparkles, url: "/app/agents" },
          { key: "create-flow", label: t("commandPalette.createFlow", "Create flow"), icon: Zap, url: "/app/flows/new" },
        ],
      },
      {
        heading: t("commandPalette.navigate", "Navigate"),
        // A menu item's tabs (e.g. Calls → Live calls) are listed by name too, so they can still be found here.
        items: navItems.flatMap((item) => [
          { key: item.key, label: t(item.titleKey, item.fallbackTitle), icon: item.icon, url: item.url },
          ...(item.tabs ?? []).map((tab) => ({ key: tab.key, label: t(tab.titleKey, tab.fallbackTitle), icon: item.icon, url: tab.url })),
        ]),
      },
      {
        heading: t("commandPalette.shortcuts", "Shortcuts"),
        items: [
          { key: "goto-knowledge-base", label: t("commandPalette.openKnowledgeBase", "Open Knowledge Base"), icon: BookOpen, url: "/app/knowledge-base" },
          { key: "goto-settings", label: t("commandPalette.openSettings", "Go to Settings"), icon: Settings, url: "/app/settings" },
          { key: "goto-dashboard", label: t("commandPalette.openDashboard", "Go to Dashboard"), icon: LayoutGrid, url: "/app" },
        ],
      },
    ];
  }, [t, messagingEnabled]);

  // Results come from the server, so the list is filtered here, not by cmdk.
  const needle = query.trim().toLowerCase();
  const shownStatic = staticGroups
    .map((g) => ({ ...g, items: needle ? g.items.filter((i) => i.label.toLowerCase().includes(needle)) : g.items }))
    .filter((g) => g.items.length);
  const groups = needle.length >= 2 ? results?.data.groups ?? [] : [];
  const recentItems = !needle ? recent?.data ?? [] : [];

  return (
    <CommandDialog open={open} onOpenChange={onOpenChange} commandProps={{ shouldFilter: false }}>
      <CommandInput
        placeholder={t("commandPalette.placeholder", "Search anything...")}
        value={query}
        onValueChange={setQuery}
        data-testid="input-global-search"
      />
      <CommandList className="max-h-[420px]">
        <CommandEmpty>
          {isFetching ? <span className="inline-flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" />Searching…</span> : t("commandPalette.empty", "No results found.")}
        </CommandEmpty>

        {recentItems.length > 0 && (
          <CommandGroup heading="Recent">
            {recentItems.slice(0, 8).map((r) => (
              <CommandItem key={`recent-${r.kind}-${r.id}`} value={`recent-${r.kind}-${r.id}`} onSelect={() => openResult(r)} data-testid="search-recent-item">
                <Clock className="h-4 w-4" />
                <span className="truncate">{r.title}</span>
                {r.subtitle && <span className="ml-2 truncate text-xs text-muted-foreground">{r.subtitle}</span>}
              </CommandItem>
            ))}
          </CommandGroup>
        )}

        {groups.map((g) => {
          const Icon = KIND_ICON[g.kind] ?? Sparkles;
          return (
            <CommandGroup key={g.kind} heading={g.label} data-testid={`search-group-${g.kind}`}>
              {g.items.map((r) => (
                <CommandItem key={`${r.kind}-${r.id}`} value={`${r.kind}-${r.id}`} onSelect={() => openResult(r)} data-testid={`search-result-${r.kind}`}>
                  <Icon className="h-4 w-4" />
                  <div className="min-w-0">
                    <div className="truncate">{r.title}</div>
                    {r.subtitle && <div className="truncate text-xs text-muted-foreground">{r.subtitle}</div>}
                  </div>
                </CommandItem>
              ))}
            </CommandGroup>
          );
        })}

        {needle.length >= 2 && (
          <CommandGroup heading="Assistant">
            <CommandItem value="ask-assistant" onSelect={() => { onOpenChange(false); askAssistant(query.trim()); }} data-testid="search-ask-assistant">
              <Sparkles className="h-4 w-4" />
              <span className="truncate">Ask the assistant: “{query.trim()}”</span>
            </CommandItem>
          </CommandGroup>
        )}

        {shownStatic.map((group, i) => (
          <React.Fragment key={group.heading}>
            {(i > 0 || groups.length > 0 || recentItems.length > 0) && <CommandSeparator />}
            <CommandGroup heading={group.heading}>
              {group.items.map((item) => (
                <CommandItem key={item.key} value={`nav-${item.key}`} onSelect={() => go(item.url)}>
                  <item.icon className="h-4 w-4" />
                  <span>{item.label}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </React.Fragment>
        ))}
      </CommandList>
    </CommandDialog>
  );
}

export { useCommandMenuShortcut };
