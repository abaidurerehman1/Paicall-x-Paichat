import { useEffect, useMemo, useState } from "react";
import { useLocation } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Zap, HelpCircle, Sparkles, AlertTriangle } from "lucide-react";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { Button } from "@/components/ui/button";
import { Breadcrumbs } from "@/components/layout/Breadcrumbs";
import { UserMenu } from "@/components/layout/UserMenu";
import { useBranding } from "@/components/BrandingProvider";
import { NotificationBell } from "@/components/NotificationBell";
import { HeaderBannerNotifications } from "@/components/HeaderBannerNotifications";
import { CommandPalette, useCommandMenuShortcut } from "@/components/CommandPalette";
import { AssistantPanel, useAssistantShortcut } from "@/components/dashboard/AssistantPanel";
import { getAllNavItems, isTabOf } from "@/config/navigation";
import { AuthStorage } from "@/lib/auth-storage";
import { TeamAuth } from "@/lib/team-auth";
import { useModules } from "@/hooks/use-modules";

interface AppHeaderProps {
  /** Show the in-app notification controls (user/admin shells only). */
  showNotifications?: boolean;
  /** Which auth session backs the account menu. */
  variant?: "user" | "team-member" | "admin-team-member";
}

interface RegularUser {
  id: string;
  name: string;
  email: string;
  role?: string;
}

interface TeamAuthResponse {
  member: { id: string; email: string; firstName?: string; lastName?: string; role?: { name: string } };
  team: { id: string; name: string; type: "user" | "admin" };
}

function usePageTitle() {
  const [location] = useLocation();
  const { t } = useTranslation();

  return useMemo(() => {
    if (location === "/admin" || location.startsWith("/admin/dashboard")) {
      return t("nav.adminDashboard", "Admin Dashboard");
    }
    if (location.startsWith("/admin/campaigns/")) {
      return t("nav.campaigns", "AI Calling Campaigns");
    }

    const items = getAllNavItems();
    // Prefer the longest matching url so detail/sub-routes resolve to their
    // parent section (e.g. /app/campaigns/123 -> "Campaigns").
    const match = items
      .filter((item) => location === item.url || location.startsWith(`${item.url}/`) || isTabOf(item, location))
      .sort((a, b) => b.url.length - a.url.length)[0];

    return match ? t(match.titleKey, match.fallbackTitle) : t("nav.home", "Dashboard");
  }, [location, t]);
}

function useAccountMenu(variant: "user" | "team-member" | "admin-team-member") {
  const [, setLocation] = useLocation();

  const regularUserQuery = useQuery<RegularUser>({
    queryKey: ["/api/auth/me"],
    enabled: variant === "user",
  });

  const teamAuthQuery = useQuery<TeamAuthResponse>({
    queryKey: variant === "team-member" ? ["/api/team/auth/me"] : ["/api/admin/team/auth/me"],
    queryFn: async () => {
      const token = TeamAuth.getToken();
      if (!token) throw new Error("No token");
      const endpoint = variant === "team-member" ? "/api/team/auth/me" : "/api/admin/team/auth/me";
      const response = await fetch(endpoint, { headers: { Authorization: `Bearer ${token}` } });
      if (!response.ok) throw new Error("Failed to fetch team auth");
      return response.json();
    },
    enabled: variant !== "user",
  });

  if (variant === "user") {
    const user = regularUserQuery.data;
    if (!user) return null;
    return {
      name: user.name || "User",
      subtitle: user.email,
      billingHref: "/app/billing",
      onLogout: () => {
        fetch("/api/auth/logout", { method: "POST", credentials: "include" }).catch(() => {});
        AuthStorage.clearAuth();
        window.location.href = "/";
      },
    };
  }

  const authData = teamAuthQuery.data;
  if (!authData) return null;
  const { member, team } = authData;
  const name = member.firstName && member.lastName ? `${member.firstName} ${member.lastName}` : member.email;
  const loginPath = variant === "team-member" ? "/team/login" : "/admin/team/login";

  return {
    name,
    subtitle: member.role?.name || (variant === "team-member" ? "Team Member" : "Admin Team Member"),
    workspaceLabel: team.name,
    billingHref: variant === "team-member" ? "/app/billing" : undefined,
    settingsHref: variant === "team-member" ? "/app/settings" : undefined,
    onLogout: () => {
      TeamAuth.clearAuth();
      setLocation(loginPath);
    },
  };
}

/** DSH-05: how many things wait for a person (red when one is critical). Polled every minute. */
function AttentionButton() {
  const [, setLocation] = useLocation();
  const { data } = useQuery<{ data: { total: number; critical: number } }>({ queryKey: ["/api/attention"], refetchInterval: 60_000 });
  const total = data?.data.total ?? 0;
  const critical = data?.data.critical ?? 0;
  return (
    <Button variant="ghost" size="icon" className="relative" onClick={() => setLocation("/app/attention")} title={`Needs attention${total ? ` (${total})` : ""}`}
      aria-label={`Needs attention${total ? `: ${total} waiting` : ""}`} data-testid="button-attention">
      <AlertTriangle className="h-5 w-5" />
      {total > 0 && (
        <span className={`absolute -right-0.5 -top-0.5 min-w-[18px] rounded-full px-1 text-[10px] font-semibold leading-[18px] text-white ${critical ? "bg-destructive" : "bg-amber-500"}`} data-testid="badge-attention">
          {total > 99 ? "99+" : total}
        </span>
      )}
    </Button>
  );
}

/** Shared top bar for every authenticated shell: page title, global search / command palette, and account controls. */
export function AppHeader({ showNotifications = true, variant = "user" }: AppHeaderProps) {
  const { branding, currentLogo } = useBranding();
  const [commandOpen, setCommandOpen] = useState(false);
  const [assistantOpen, setAssistantOpen] = useState(false);
  // DSH-02 / DSH-05: the assistant and "needs attention" are for the business's own people, not the admin team.
  const workspaceShell = variant !== "admin-team-member";
  // The AI assistant module (Settings → Business → Modules) can be switched off.
  const { states: moduleStates } = useModules();
  const assistantOn = workspaceShell && moduleStates.get("assistant")?.enabled !== false;
  const { t } = useTranslation();
  const pageTitle = usePageTitle();
  const accountMenu = useAccountMenu(variant);

  useCommandMenuShortcut(setCommandOpen);
  useAssistantShortcut(setAssistantOpen, assistantOn);

  // Carry the refined authenticated theme to portaled overlays (dialogs,
  // dropdowns, toasts) which render to <body>, outside the shell. The class
  // is removed when the last authenticated shell unmounts (e.g. on logout).
  useEffect(() => {
    document.documentElement.classList.add("app-shell");
    return () => document.documentElement.classList.remove("app-shell");
  }, []);

  return (
    <>
      <header className="dark sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-sidebar-border bg-sidebar px-4 text-sidebar-foreground md:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <SidebarTrigger className="md:hidden" data-testid="button-mobile-menu" />
          <div className="md:hidden">
            {currentLogo ? (
              <img
                src={currentLogo}
                alt={branding.app_name}
                className="h-8 w-auto max-w-[6rem] object-contain sm:h-9 sm:max-w-[150px]"
              />
            ) : (
              <Zap className="h-6 w-6 text-primary" />
            )}
          </div>
          <Breadcrumbs
            segments={[{ label: pageTitle }]}
            className="hidden min-w-0 truncate md:flex"
          />
        </div>

        {/* Search: an icon on phones, the full box from tablet width. */}
        <div className="flex min-w-0 flex-1 justify-end px-1 sm:justify-center sm:px-2">
          <button
            type="button"
            onClick={() => setCommandOpen(true)}
            aria-label={t("commandPalette.placeholder", "Search anything...")}
            className="flex items-center gap-2 rounded-lg border border-border bg-background/60 px-2.5 py-1.5 text-sm text-muted-foreground hover-elevate active-elevate-2 sm:w-full sm:max-w-md sm:px-3"
            data-testid="button-open-command-palette"
          >
            <svg
              className="h-4 w-4 shrink-0"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <circle cx="11" cy="11" r="8" />
              <path d="m21 21-4.3-4.3" />
            </svg>
            <span className="hidden flex-1 truncate text-left sm:block">{t("commandPalette.placeholder", "Search anything...")}</span>
            <kbd className="hidden shrink-0 rounded border border-border bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground sm:inline">
              ⌘K
            </kbd>
          </button>
        </div>

        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          {workspaceShell && (
            <>
              {assistantOn && (
                <Button variant="ghost" size="sm" className="gap-1.5" onClick={() => setAssistantOpen(true)} title="Assistant (Ctrl+J)" data-testid="button-open-assistant">
                  <Sparkles className="h-4 w-4 text-primary" />
                  <span className="hidden lg:inline">Assistant</span>
                </Button>
              )}
              <AttentionButton />
            </>
          )}
          {showNotifications && (
            <>
              <HeaderBannerNotifications />
              <NotificationBell />
            </>
          )}
          {/* On phones Help is in the account menu. */}
          <Button
            variant="ghost"
            size="icon"
            onClick={() => window.open(`mailto:support@${  window.location.hostname}`, "_blank")}
            data-testid="button-help"
            title={t("userMenu.help", "Help & Support")}
            className="hidden sm:inline-flex"
          >
            <HelpCircle className="h-5 w-5" />
          </Button>
          {accountMenu && (
            <UserMenu
              name={accountMenu.name}
              subtitle={accountMenu.subtitle}
              workspaceLabel={accountMenu.workspaceLabel}
              billingHref={accountMenu.billingHref}
              settingsHref={accountMenu.settingsHref}
              onLogout={accountMenu.onLogout}
            />
          )}
        </div>
      </header>
      <CommandPalette open={commandOpen} onOpenChange={setCommandOpen} />
      {assistantOn && <AssistantPanel open={assistantOpen} onOpenChange={setAssistantOpen} />}
    </>
  );
}
