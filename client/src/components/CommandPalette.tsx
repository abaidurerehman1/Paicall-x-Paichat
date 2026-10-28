import * as React from "react";
import { useLocation } from "wouter";
import { useTranslation } from "react-i18next";
import { LayoutGrid, Sparkles, Zap, BookOpen, Settings } from "lucide-react";
import { CommandMenu, useCommandMenuShortcut, type CommandMenuGroup } from "@/components/ui/command-menu";
import { getAllNavItems } from "@/config/navigation";
import { usePluginStatus } from "@/hooks/use-plugin-status";

interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * Global ⌘K / Ctrl+K command center: jump to any section, or jump straight
 * to a creation flow. Routes render for every authenticated shell regardless
 * of sidebar visibility, so listing the full nav set here doesn't expose
 * anything a permission-filtered sidebar would otherwise hide.
 */
export function CommandPalette({ open, onOpenChange }: CommandPaletteProps) {
  const [, setLocation] = useLocation();
  const { t } = useTranslation();
  const { isEnabled: messagingEnabled } = usePluginStatus("messaging") as { isEnabled: boolean };

  const groups: CommandMenuGroup[] = React.useMemo(() => {
    const navItems = getAllNavItems().filter((item) => !item.when || item.when({ messagingEnabled }));

    return [
      {
        heading: t("commandPalette.create", "Create"),
        items: [
          {
            key: "create-campaign",
            label: t("commandPalette.createCampaign", "Create campaign"),
            icon: Sparkles,
            onSelect: () => setLocation("/app/campaigns"),
          },
          {
            key: "create-agent",
            label: t("commandPalette.createAgent", "Create agent"),
            icon: Sparkles,
            onSelect: () => setLocation("/app/agents"),
          },
          {
            key: "create-flow",
            label: t("commandPalette.createFlow", "Create flow"),
            icon: Zap,
            onSelect: () => setLocation("/app/flows/new"),
          },
        ],
      },
      {
        heading: t("commandPalette.navigate", "Navigate"),
        items: navItems.map((item) => ({
          key: item.key,
          label: t(item.titleKey, item.fallbackTitle),
          icon: item.icon,
          onSelect: () => setLocation(item.url),
        })),
      },
      {
        heading: t("commandPalette.shortcuts", "Shortcuts"),
        items: [
          {
            key: "goto-knowledge-base",
            label: t("commandPalette.openKnowledgeBase", "Open Knowledge Base"),
            icon: BookOpen,
            onSelect: () => setLocation("/app/knowledge-base"),
          },
          {
            key: "goto-settings",
            label: t("commandPalette.openSettings", "Go to Settings"),
            icon: Settings,
            onSelect: () => setLocation("/app/settings"),
          },
          {
            key: "goto-dashboard",
            label: t("commandPalette.openDashboard", "Go to Dashboard"),
            icon: LayoutGrid,
            onSelect: () => setLocation("/app"),
          },
        ],
      },
    ];
  }, [t, setLocation, messagingEnabled]);

  return (
    <CommandMenu
      open={open}
      onOpenChange={onOpenChange}
      groups={groups}
      placeholder={t("commandPalette.placeholder", "Search anything...")}
      emptyLabel={t("commandPalette.empty", "No results found.")}
    />
  );
}

export { useCommandMenuShortcut };
