import * as React from "react";
import { useLocation } from "wouter";
import { useTranslation } from "react-i18next";
import {
  Settings,
  CreditCard,
  HelpCircle,
  LogOut,
  User,
  Building2,
} from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export interface UserMenuProps {
  name: string;
  subtitle?: string;
  avatarClassName?: string;
  settingsHref?: string;
  billingHref?: string;
  workspaceLabel?: string;
  onLogout: () => void;
  testId?: string;
}

/** Polished account dropdown shown in the topbar of every authenticated shell. */
export function UserMenu({
  name,
  subtitle,
  avatarClassName,
  settingsHref = "/app/settings",
  billingHref,
  workspaceLabel,
  onLogout,
  testId = "button-header-user-menu",
}: UserMenuProps) {
  const [, setLocation] = useLocation();
  const { t } = useTranslation();
  const initial = (name?.charAt(0) || "U").toUpperCase();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="flex items-center gap-2 rounded-lg px-1.5 py-1 hover-elevate active-elevate-2"
          data-testid={testId}
        >
          <Avatar className="h-7 w-7">
            <AvatarFallback className={avatarClassName ?? "bg-primary text-primary-foreground text-xs font-medium"}>
              {initial}
            </AvatarFallback>
          </Avatar>
          <span className="hidden max-w-[9rem] truncate text-sm font-medium text-foreground sm:inline">
            {name}
          </span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel className="font-normal">
          <div className="flex flex-col gap-0.5">
            <span className="truncate text-sm font-medium">{name}</span>
            {subtitle && <span className="truncate text-xs text-muted-foreground">{subtitle}</span>}
          </div>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => setLocation(settingsHref)} data-testid="menu-item-profile">
          <User className="h-4 w-4" />
          <span>{t("userMenu.profile", "Profile")}</span>
        </DropdownMenuItem>
        {workspaceLabel && (
          <DropdownMenuItem disabled data-testid="menu-item-workspace">
            <Building2 className="h-4 w-4" />
            <span className="truncate">{workspaceLabel}</span>
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onClick={() => setLocation(settingsHref)} data-testid="menu-item-settings">
          <Settings className="h-4 w-4" />
          <span>{t("nav.settings", "Settings")}</span>
        </DropdownMenuItem>
        {billingHref && (
          <DropdownMenuItem onClick={() => setLocation(billingHref)} data-testid="menu-item-billing">
            <CreditCard className="h-4 w-4" />
            <span>{t("nav.billingCredits", "Billing & Credits")}</span>
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onClick={() => window.open(`mailto:support@${  window.location.hostname}`, "_blank")}
          data-testid="menu-item-help"
        >
          <HelpCircle className="h-4 w-4" />
          <span>{t("userMenu.help", "Help & Support")}</span>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onClick={onLogout}
          className="text-destructive focus:text-destructive"
          data-testid="menu-item-logout"
        >
          <LogOut className="h-4 w-4" />
          <span>{t("auth.logout", "Log out")}</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
