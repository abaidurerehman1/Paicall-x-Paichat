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
  LayoutDashboard,
  MessagesSquare,
  FolderOpen,
  Users,
  KeyRound,
  BookText,
  SlidersHorizontal,
  Plug,
  Inbox,
  Zap,
  ShieldCheck,
} from "lucide-react";

export interface NavItem {
  key: string;
  titleKey: string;
  fallbackTitle: string;
  url: string;
  icon: LucideIcon;
  /** Highlight only on this exact URL (for section home pages whose URL prefixes the others). */
  exact?: boolean;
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
  { key: "inbox", titleKey: "nav.inbox", fallbackTitle: "Inbox", url: "/app/inbox", icon: Inbox },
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
  { key: "automations", titleKey: "nav.automations", fallbackTitle: "Automations", url: "/app/automations", icon: Zap },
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
  { key: "integrations", titleKey: "nav.integrations", fallbackTitle: "Integrations", url: "/app/integrations", icon: Plug },
  { key: "approvals", titleKey: "nav.approvals", fallbackTitle: "Approvals", url: "/app/approvals", icon: ShieldCheck },
];

/** Chat platform (merged from PaiChat): chatbots, their knowledge, leads and API. */
export const CHAT_NAV: NavItem[] = [
  { key: "chat-home", titleKey: "nav.chatHome", fallbackTitle: "Chat Overview", url: "/app/chat", icon: LayoutDashboard, exact: true },
  { key: "chat-chatbots", titleKey: "nav.chatbots", fallbackTitle: "Chatbots", url: "/app/chat/chatbots", icon: MessagesSquare },
  { key: "chat-knowledge", titleKey: "nav.chatKnowledge", fallbackTitle: "Chat Knowledge", url: "/app/chat/knowledge", icon: FolderOpen },
  { key: "chat-analytics", titleKey: "nav.chatAnalytics", fallbackTitle: "Chat Analytics", url: "/app/chat/analytics", icon: BarChart3 },
  { key: "chat-leads", titleKey: "nav.chatLeads", fallbackTitle: "Chat Leads", url: "/app/chat/leads", icon: Users },
  { key: "chat-api-keys", titleKey: "nav.chatApiKeys", fallbackTitle: "Chat API Keys", url: "/app/chat/api-keys", icon: KeyRound },
  { key: "chat-api-docs", titleKey: "nav.chatApiDocs", fallbackTitle: "Chat API Docs", url: "/app/chat/api-docs", icon: BookText },
  { key: "chat-plan", titleKey: "nav.chatPlan", fallbackTitle: "Chat Plan & Usage", url: "/app/chat/billing", icon: CreditCard },
  { key: "chat-settings", titleKey: "nav.chatSettings", fallbackTitle: "Chat Settings", url: "/app/chat/settings", icon: SlidersHorizontal },
];

export const NAV_GROUPS: NavGroup[] = [
  { key: "primary", labelKey: "sidebar.primary", fallbackLabel: "Primary", items: PRIMARY_NAV },
  { key: "chat", labelKey: "sidebar.chat", fallbackLabel: "Chat", items: CHAT_NAV },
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
  return [...PRIMARY_NAV, ...CHAT_NAV, ...WORKSPACE_NAV, ...SYSTEM_NAV, ...FOOTER_NAV];
}
