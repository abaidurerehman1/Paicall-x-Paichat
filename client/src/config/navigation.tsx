/**
 * Central navigation config for the authenticated app shell.
 *
 * Single source of truth for the primary sidebar's route/icon/label data so
 * it isn't hand-duplicated across AppSidebar, TeamMemberSidebar and the
 * command palette. Team-member sidebars still filter by permission, but map
 * their permitted sections onto these same groups/labels so every shell
 * reads as one system.
 */
import type { LucideIcon } from "lucide-react";
import {
  Home,
  Phone,
  MessageSquare,
  Target,
  ContactRound,
  Bot,
  BarChart3,
  Calendar,
  Workflow,
  ClipboardList,
  Wrench,
  BookOpen,
  Webhook,
  Globe,
  Mic,
  Key,
  FileText,
  Link as LinkIcon,
  Settings,
  CreditCard,
} from "lucide-react";

export interface NavItem {
  key: string;
  titleKey: string;
  fallbackTitle: string;
  url: string;
  icon: LucideIcon;
  /** Only rendered when this returns true (or is omitted). Used for plugin-gated items. */
  when?: (ctx: { messagingEnabled: boolean }) => boolean;
}

export interface NavGroup {
  key: string;
  labelKey: string;
  fallbackLabel: string;
  items: NavItem[];
}

/** Primary product surfaces — the sections used every day. */
export const PRIMARY_NAV: NavItem[] = [
  { key: "dashboard", titleKey: "nav.home", fallbackTitle: "Dashboard", url: "/app", icon: Home },
  { key: "calls", titleKey: "nav.calls", fallbackTitle: "Calls", url: "/app/calls", icon: Phone },
  {
    key: "conversations",
    titleKey: "nav.conversations",
    fallbackTitle: "Conversations",
    url: "/app/conversations",
    icon: MessageSquare,
    when: (ctx) => ctx.messagingEnabled,
  },
  { key: "campaigns", titleKey: "nav.campaigns", fallbackTitle: "Campaigns", url: "/app/campaigns", icon: Target },
  { key: "contacts", titleKey: "nav.allContacts", fallbackTitle: "Contacts", url: "/app/contacts", icon: ContactRound },
  { key: "agents", titleKey: "nav.agents", fallbackTitle: "Agents", url: "/app/agents", icon: Bot },
  { key: "analytics", titleKey: "nav.analytics", fallbackTitle: "Analytics", url: "/app/analytics", icon: BarChart3 },
  { key: "appointments", titleKey: "nav.appointments", fallbackTitle: "Appointments", url: "/app/flows/appointments", icon: Calendar },
  { key: "flows", titleKey: "nav.flowBuilder", fallbackTitle: "Flows", url: "/app/flows", icon: Workflow },
];

/** Things you build/configure with, used less frequently than the primary surfaces. */
export const WORKSPACE_NAV: NavItem[] = [
  { key: "forms", titleKey: "nav.forms", fallbackTitle: "Forms", url: "/app/flows/forms", icon: ClipboardList },
  { key: "tools", titleKey: "nav.tools", fallbackTitle: "Tools", url: "/app/tools", icon: Wrench },
  { key: "knowledge-base", titleKey: "nav.knowledgeBase", fallbackTitle: "Knowledge Base", url: "/app/knowledge-base", icon: BookOpen },
  { key: "webhooks", titleKey: "nav.webhooks", fallbackTitle: "Webhooks", url: "/app/flows/webhooks", icon: Webhook },
  { key: "widgets", titleKey: "nav.widgets", fallbackTitle: "Widgets", url: "/app/tools/widgets", icon: Globe },
];

/** Telephony/platform primitives — set up once, rarely revisited. */
export const SYSTEM_NAV: NavItem[] = [
  { key: "phone-numbers", titleKey: "nav.phoneNumbers", fallbackTitle: "Phone Numbers", url: "/app/phone-numbers", icon: Phone },
  { key: "voices", titleKey: "nav.voices", fallbackTitle: "Voices", url: "/app/voices", icon: Mic },
  { key: "prompt-templates", titleKey: "nav.promptTemplates", fallbackTitle: "Prompt Templates", url: "/app/prompt-templates", icon: FileText },
  { key: "incoming-connections", titleKey: "nav.incomingConnections", fallbackTitle: "Incoming Connections", url: "/app/incoming-connections", icon: LinkIcon },
];

export const NAV_GROUPS: NavGroup[] = [
  { key: "primary", labelKey: "sidebar.primary", fallbackLabel: "Primary", items: PRIMARY_NAV },
  { key: "workspace", labelKey: "sidebar.workspace", fallbackLabel: "Workspace", items: WORKSPACE_NAV },
  { key: "system", labelKey: "sidebar.system", fallbackLabel: "System", items: SYSTEM_NAV },
];

/** Bottom-of-sidebar utility links, rendered outside the scrollable nav groups. */
export const FOOTER_NAV: NavItem[] = [
  { key: "settings", titleKey: "nav.settings", fallbackTitle: "Settings", url: "/app/settings", icon: Settings },
  { key: "billing", titleKey: "nav.billingCredits", fallbackTitle: "Billing & Credits", url: "/app/billing", icon: CreditCard },
];

/** Flattened list (all groups + footer) for the command palette's "Navigate" section. */
export function getAllNavItems(): NavItem[] {
  return [...PRIMARY_NAV, ...WORKSPACE_NAV, ...SYSTEM_NAV, ...FOOTER_NAV];
}
