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
  Radio,
  Gauge,
  Megaphone,
  Palette,
  MessageSquare,
  Target,
  ContactRound,
  Briefcase,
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
  TrendingUp,
  AlertTriangle,
  PhoneOff,
  Binoculars,
  Mail,
  UserX,
  CalendarClock,
  CalendarDays,
  Receipt,
  ListChecks,
  HardHat,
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

const item = (key: string, titleKey: string, fallbackTitle: string, url: string, icon: LucideIcon, extra: Partial<NavItem> = {}): NavItem =>
  ({ key, titleKey, fallbackTitle, url, icon, ...extra });

/**
 * PLT-03: one product. Voice and chat sit side by side in the same sections instead of
 * a separate "Chat" block. Item keys are stable: module gating (shared/modules.ts navKeys)
 * and the mobile bottom bar refer to them.
 */
export const NAV_GROUPS: NavGroup[] = [
  {
    key: "home",
    labelKey: "",
    fallbackLabel: "",
    items: [
      item("dashboard", "nav.home", "Dashboard", "/app", Home),
      item("attention", "nav.attention", "Needs attention", "/app/attention", AlertTriangle),
      item("briefing", "nav.briefing", "Briefing", "/app/briefing", CalendarClock),
    ],
  },
  {
    key: "ai-employees",
    labelKey: "sidebar.aiEmployees",
    fallbackLabel: "AI Employees",
    items: [
      item("ai-employees", "nav.aiEmployeesList", "All employees", "/app/ai-employees", Briefcase),
      item("agent-performance", "nav.agentPerformance", "Performance", "/app/agent-performance", Gauge),
      item("agents", "nav.agents", "Agents", "/app/agents", Bot),
      item("chat-chatbots", "nav.chatbots", "Chatbots", "/app/chat/chatbots", MessagesSquare),
      // AGT-04: one library for voice and chat (the old pages stay reachable by their links).
      item("knowledge-library", "nav.knowledgeLibrary", "Knowledge library", "/app/knowledge", BookOpen),
      item("voices", "nav.voices", "Voices", "/app/voices", Mic),
      item("prompt-templates", "nav.promptTemplates", "Prompt Templates", "/app/prompt-templates", FileText),
      item("tools", "nav.tools", "Tools", "/app/tools", Wrench),
    ],
  },
  {
    key: "conversations",
    labelKey: "sidebar.conversations",
    fallbackLabel: "Conversations",
    items: [
      item("inbox", "nav.inbox", "Inbox", "/app/inbox", Inbox),
      item("conversations", "nav.conversations", "Conversations", "/app/conversations", MessageSquare, { when: (ctx) => ctx.messagingEnabled }),
      item("calls", "nav.calls", "Calls", "/app/calls", Phone),
      item("live-calls", "nav.liveCalls", "Live calls", "/app/live-calls", Radio),
      item("callbacks", "nav.callbacks", "Callbacks & outcomes", "/app/callbacks", CalendarClock),
    ],
  },
  {
    key: "campaigns",
    labelKey: "sidebar.campaigns",
    fallbackLabel: "Campaigns",
    items: [
      item("campaigns", "nav.campaigns", "Campaigns", "/app/campaigns", Target),
      item("messaging-campaigns", "nav.messagingCampaigns", "Messaging campaigns", "/app/messaging-campaigns", Megaphone),
      item("email-designs", "nav.emailDesigns", "Email designs", "/app/email-designs", Palette),
      item("forms", "nav.forms", "Forms", "/app/flows/forms", ClipboardList),
      item("widgets", "nav.widgets", "Widgets", "/app/tools/widgets", Globe),
    ],
  },
  {
    key: "crm",
    labelKey: "sidebar.crm",
    fallbackLabel: "CRM",
    items: [
      item("contacts", "nav.allContacts", "Contacts", "/app/contacts", ContactRound),
      item("leads", "nav.leads", "Leads", "/app/crm", Target),
      item("pipelines", "nav.pipelines", "Pipelines", "/app/crm/pipelines", Workflow),
      item("lead-intake", "nav.leadIntake", "Lead intake", "/app/crm/inbound", Inbox),
      item("chat-leads", "nav.chatLeads", "Chat Leads", "/app/chat/leads", Users),
      item("appointments", "nav.appointments", "Appointments", "/app/flows/appointments", Calendar),
      item("prospecting", "nav.prospecting", "Prospecting", "/app/prospecting", Binoculars),
    ],
  },
  {
    key: "operations",
    labelKey: "sidebar.operations",
    fallbackLabel: "Operations",
    items: [
      item("tasks", "nav.tasks", "Tasks", "/app/tasks", ListChecks),
      item("staff", "nav.staff", "Staff", "/app/staff", HardHat),
      item("operations-calendar", "nav.operationsCalendar", "Operations calendar", "/app/operations", CalendarClock),
      item("properties", "nav.properties", "Properties", "/app/properties", Home),
      item("reservations", "nav.reservations", "Reservations", "/app/reservations", CalendarDays),
      item("maintenance", "nav.maintenance", "Maintenance", "/app/maintenance", Wrench),
      item("analytics", "nav.analytics", "Analytics", "/app/analytics", BarChart3),
      item("chat-home", "nav.chatHome", "Chat Overview", "/app/chat", LayoutDashboard, { exact: true }),
      item("chat-analytics", "nav.chatAnalytics", "Chat Analytics", "/app/chat/analytics", BarChart3),
      item("automations", "nav.automations", "Automations", "/app/automations", Zap),
      item("flows", "nav.flowBuilder", "Flows", "/app/flows", Workflow),
      item("approvals", "nav.approvals", "Approvals", "/app/approvals", ShieldCheck),
      item("webhooks", "nav.webhooks", "Webhooks", "/app/flows/webhooks", Webhook),
    ],
  },
  {
    key: "finance",
    labelKey: "sidebar.finance",
    fallbackLabel: "Finance",
    items: [
      item("finance-ledger", "nav.financeLedger", "Ledger", "/app/finance", Receipt),
      item("finance-approvals", "nav.financeApprovals", "Expense approvals", "/app/finance/approvals", ShieldCheck),
      item("finance-invoices", "nav.financeInvoices", "Invoices", "/app/finance/invoices", FileText),
      item("finance-reports", "nav.financeReports", "Reports", "/app/finance/reports", TrendingUp),
      item("finance-checks", "nav.financeChecks", "Checks", "/app/finance/checks", AlertTriangle),
      item("billing", "nav.billingCredits", "Billing & Credits", "/app/billing", CreditCard),
    ],
  },
  {
    key: "settings",
    labelKey: "sidebar.settingsGroup",
    fallbackLabel: "Settings",
    items: [
      item("settings", "nav.settings", "Settings", "/app/settings", Settings),
      item("integrations", "nav.integrations", "Integrations", "/app/integrations", Plug),
      item("phone-numbers", "nav.phoneNumbers", "Phone Numbers", "/app/phone-numbers", Phone),
      item("calling-compliance", "nav.callingCompliance", "Calling Compliance", "/app/calling-compliance", PhoneOff),
      item("email-sending", "nav.emailSending", "Email Sending", "/app/email-sending", Mail),
      item("messaging-consent", "nav.messagingConsent", "Unsubscribes & Consent", "/app/messaging-consent", UserX),
      item("incoming-connections", "nav.incomingConnections", "Incoming Connections", "/app/incoming-connections", LinkIcon),
      item("chat-settings", "nav.chatSettings", "Chat Settings", "/app/chat/settings", SlidersHorizontal),
      item("chat-api-keys", "nav.chatApiKeys", "Chat API Keys", "/app/chat/api-keys", KeyRound),
      item("chat-api-docs", "nav.chatApiDocs", "Chat API Docs", "/app/chat/api-docs", BookText),
    ],
  },
];

/** Every sidebar item, flattened (command palette, page titles, mobile bar). */
export function getAllNavItems(): NavItem[] {
  return NAV_GROUPS.flatMap((g) => g.items);
}
