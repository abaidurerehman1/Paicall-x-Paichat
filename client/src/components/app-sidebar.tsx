import { Settings, ChevronsUpDown, LogOut, Coins, Shield, CreditCard, MessagesSquare } from "lucide-react";
import { useModules } from "@/hooks/use-modules";
import { usePluginStatus } from "@/hooks/use-plugin-status";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarHeader,
  SidebarFooter,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import { Link, useLocation } from "wouter";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useBranding } from "@/components/BrandingProvider";
import { preloadOnIntent } from "@/lib/page-preload";
import { AuthStorage } from "@/lib/auth-storage";
import { isTabOf, NAV_GROUPS, type NavItem } from "@/config/navigation";

interface User {
  id: string;
  name: string;
  email: string;
  role?: string;
  credits?: number;
  planType?: string;
}

export function AppSidebar() {
  const [location, setLocation] = useLocation();
  const { t } = useTranslation();
  const { branding, currentLogo, showLogo, showFavicon } = useBranding();
  const { setOpenMobile, isMobile } = useSidebar();
  const { isEnabled: isMessagingEnabled } = usePluginStatus("messaging") as { isEnabled: boolean };
  const { isNavVisible } = useModules();

  const handleNavClick = () => {
    if (isMobile) {
      setOpenMobile(false);
    }
  };

  const renderNavItem = (item: NavItem) => {
    if (item.headerOnly) return null;
    if (item.when && !item.when({ messagingEnabled: isMessagingEnabled, isNavVisible })) return null;
    if (!isNavVisible(item.key)) return null;
    const isActive = location === item.url || (!item.exact && item.url !== "/app" && location.startsWith(`${item.url}/`)) || isTabOf(item, location);
    const title = t(item.titleKey, item.fallbackTitle);
    return (
      <SidebarMenuItem key={item.key}>
        <SidebarMenuButton
          asChild
          isActive={isActive}
          tooltip={title}
          data-testid={`link-${item.key}`}
        >
          <Link href={item.url} onClick={handleNavClick} {...preloadOnIntent(item.url)}>
            <item.icon className="h-4 w-4" />
            <span>{title}</span>
          </Link>
        </SidebarMenuButton>
      </SidebarMenuItem>
    );
  };

  // Fetch current user data including credits - ONLY from server, no localStorage fallback
  const { data: user, isLoading: userLoading } = useQuery<User>({
    queryKey: ["/api/auth/me"],
  });

  // If no user data from server, don't render (security: prevents localStorage spoofing)
  if (userLoading || !user) {
    return null;
  }

  const userName = user.name || "User";
  const userInitial = userName.charAt(0).toUpperCase() || "U";

  // Check if user is on any paid plan (not just "pro")
  const isPaidPlan = user.planType && user.planType !== "free";

  // Format plan name for display (capitalize first letter)
  const planDisplayName = user.planType
    ? user.planType.charAt(0).toUpperCase() + user.planType.slice(1)
    : "Free";

  // Credits from user data
  const remainingCredits = user.credits || 0;

  const handleLogout = () => {
    // Logout request clears the HttpOnly refresh token cookie on the server
    fetch("/api/auth/logout", {
      method: "POST",
      credentials: "include",
    }).catch(() => {});
    AuthStorage.clearAuth();
    window.location.href = "/";
  };

  return (
    <div className="dark contents">
    <Sidebar collapsible="icon">
      {/* Header with responsive logo */}
      <SidebarHeader className="px-3 py-3 border-b border-sidebar-border">
        {/* When expanded: Logo on left, toggle on right */}
        <div className="flex items-center justify-between gap-2 group-data-[collapsible=icon]:hidden">
          {showLogo && (
            <img
              src={currentLogo!}
              alt={branding.app_name}
              className="h-10 w-auto max-w-[170px] object-contain"
            />
          )}
          <SidebarTrigger
            className="h-6 w-6 shrink-0"
            data-testid="button-sidebar-toggle"
          />
        </div>
        {/* When collapsed: Favicon + toggle stacked */}
        <div className="hidden group-data-[collapsible=icon]:flex flex-col items-center gap-2">
          {showFavicon && (
            <img
              src={branding.favicon_url!}
              alt={branding.app_name}
              className="h-6 w-6 object-contain"
            />
          )}
          <SidebarTrigger
            className="h-5 w-5 shrink-0"
            data-testid="button-sidebar-toggle-collapsed"
          />
        </div>
      </SidebarHeader>

      <SidebarContent className="group-data-[collapsible=icon]:px-0 px-2 py-1">
        {NAV_GROUPS.map((group) => {
          const visibleItems = group.items.filter(
            (item) => (!item.when || item.when({ messagingEnabled: isMessagingEnabled, isNavVisible })) && isNavVisible(item.key)
          );
          if (visibleItems.length === 0) return null;
          return (
            <SidebarGroup key={group.key} data-testid={`nav-group-${group.key}`}>
              {group.labelKey && (
                <SidebarGroupLabel className="px-3 text-[11px] font-medium uppercase tracking-[0.08em] text-muted-foreground/70">
                  {t(group.labelKey, group.fallbackLabel)}
                </SidebarGroupLabel>
              )}
              <SidebarGroupContent>
                <SidebarMenu>{visibleItems.map(renderNavItem)}</SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          );
        })}

        {/* Admin - Show for admins only */}
        {user.role === "admin" && (
          <SidebarGroup>
            <SidebarGroupLabel className="px-3 text-[11px] font-medium uppercase tracking-[0.08em] text-muted-foreground/70">{t("nav.administration")}</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                <SidebarMenuItem>
                  <SidebarMenuButton
                    asChild
                    isActive={location === "/admin"}
                    tooltip={t("nav.adminDashboard")}
                    data-testid="link-admin-dashboard"
                  >
                    <Link href="/admin" onClick={handleNavClick}>
                      <Shield className="h-4 w-4" />
                      <span>{t("nav.adminDashboard")}</span>
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton
                    asChild
                    isActive={location === "/admin/chat"}
                    tooltip={t("nav.chatAdmin", "Chat Admin")}
                    data-testid="link-admin-chat"
                  >
                    <Link href="/admin/chat" onClick={handleNavClick}>
                      <MessagesSquare className="h-4 w-4" />
                      <span>{t("nav.chatAdmin", "Chat Admin")}</span>
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        )}

        {/* Credit status — clean, accent-led card */}
        <div className="mx-2 my-2 group-data-[collapsible=icon]:hidden">
          <div className="rounded-xl border border-sidebar-border bg-black/[0.02] dark:bg-white/[0.03] p-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-indigo-500/15 text-indigo-300">
                  <Coins className="h-4 w-4" />
                </div>
                <span className="truncate text-sm font-medium text-sidebar-foreground">{t("sidebar.credits")}</span>
              </div>
              {isPaidPlan ? (
                <span
                  className="inline-flex max-w-[110px] shrink-0 items-center truncate rounded-full border border-indigo-400/30 bg-indigo-500/15 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-indigo-200"
                  title={planDisplayName}
                >
                  {planDisplayName}
                </span>
              ) : (
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-6 shrink-0 px-2 text-xs font-medium"
                  onClick={() => setLocation("/app/billing?tab=plans")}
                  data-testid="button-upgrade-inline"
                >
                  {t("sidebar.upgrade")}
                </Button>
              )}
            </div>
            <div className="mt-2 text-xl font-semibold tabular-nums text-foreground">
              {remainingCredits.toLocaleString()}
            </div>
          </div>
        </div>
      </SidebarContent>

      {/* Footer */}
      <SidebarFooter className="px-2 py-1.5 border-t border-sidebar-border">
        {/* User Profile Dropdown */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <div
              className="flex items-center gap-2 px-2 py-1.5 rounded-lg hover-elevate cursor-pointer"
              data-testid="button-user-menu"
            >
              <Avatar className="h-7 w-7">
                <AvatarFallback className="bg-primary text-primary-foreground text-xs font-medium">
                  {userInitial}
                </AvatarFallback>
              </Avatar>
              <div className="flex flex-col flex-1 min-w-0">
                <span className="text-xs font-medium text-sidebar-foreground truncate">
                  {userName}
                </span>
                <span className="text-xs text-muted-foreground truncate">{t("sidebar.myWorkspace")}</span>
              </div>
              <ChevronsUpDown className="h-3.5 w-3.5 text-muted-foreground" />
            </div>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-72 p-0">
            {/* Credits summary */}
            <div className="m-2 rounded-xl border border-border bg-black/[0.02] dark:bg-white/[0.03] p-4">
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-indigo-500/15 text-indigo-600 dark:text-indigo-300">
                      <Coins className="h-4 w-4" />
                    </div>
                    <span className="truncate text-sm font-medium">{t("sidebar.credits")}</span>
                  </div>
                  {isPaidPlan ? (
                    <span
                      className="inline-flex max-w-[110px] shrink-0 items-center truncate rounded-full border border-indigo-400/30 bg-indigo-500/15 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-indigo-700 dark:text-indigo-200"
                      title={planDisplayName}
                    >
                      {planDisplayName}
                    </span>
                  ) : (
                    <Button
                      variant="default"
                      size="sm"
                      className="h-7 shrink-0 px-3 text-xs font-semibold"
                      onClick={() => setLocation("/app/billing?tab=plans")}
                      data-testid="button-upgrade-dropdown"
                    >
                      {t("sidebar.upgrade")}
                    </Button>
                  )}
                </div>
                <div className="text-2xl font-semibold tabular-nums">
                  {remainingCredits.toLocaleString()} <span className="text-sm font-normal text-muted-foreground">credits</span>
                </div>
              </div>
            </div>
            <DropdownMenuSeparator />

            {/* Account Settings */}
            <DropdownMenuItem
              onClick={() => setLocation("/app/settings")}
              className="cursor-pointer"
              data-testid="link-account-settings"
            >
              <Settings className="mr-2 h-4 w-4" />
              <span>{t("nav.accountSettings")}</span>
            </DropdownMenuItem>

            <DropdownMenuSeparator />

            {/* Log out */}
            <DropdownMenuItem
              onClick={handleLogout}
              className="cursor-pointer text-destructive focus:text-destructive"
              data-testid="button-logout"
            >
              <LogOut className="mr-2 h-4 w-4" />
              <span>{t("auth.logout")}</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarFooter>
    </Sidebar>
    </div>
  );
}
