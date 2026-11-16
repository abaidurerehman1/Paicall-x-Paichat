/**
 * Permission catalog for user teams and the mapping used to enforce it.
 *
 * Shape everywhere (DB rows team_permissions, /api/team/auth/me, client sidebars):
 *   permissions[section][subsection] = { canCreate, canRead, canUpdate, canDelete }
 *
 * Section ids match client/src/components/TeamMemberSidebar.tsx (USER_SECTION_ROUTES).
 */

export type Action = "canCreate" | "canRead" | "canUpdate" | "canDelete";
export type PermissionFlags = Record<Action, boolean>;
export type PermissionMap = Record<string, Record<string, PermissionFlags>>;

export const USER_SECTIONS: { id: string; label: string; subsections: { id: string; label: string }[] }[] = [
  { id: "dashboard", label: "Dashboard", subsections: [{ id: "dashboard", label: "Dashboard" }] },
  { id: "campaigns", label: "Campaigns", subsections: [{ id: "campaigns", label: "Campaigns" }] },
  {
    id: "agents",
    label: "Agents",
    subsections: [
      { id: "agents", label: "Agents" },
      { id: "flow_builder", label: "Flow automation (forms, appointments)" },
      { id: "prompt_templates", label: "Prompt templates" },
      { id: "voices", label: "Voices" },
    ],
  },
  { id: "knowledge_base", label: "Knowledge Base", subsections: [{ id: "knowledge_base", label: "Knowledge Base" }] },
  { id: "templates", label: "Flow Builder", subsections: [{ id: "flows", label: "Flows" }] },
  { id: "contacts", label: "Contacts", subsections: [{ id: "contacts", label: "Contacts" }] },
  { id: "crm", label: "CRM", subsections: [{ id: "crm", label: "CRM / leads" }] },
  { id: "calls", label: "Calls", subsections: [{ id: "calls", label: "Calls" }] },
  { id: "messaging", label: "Messaging", subsections: [{ id: "conversations", label: "Conversations" }] },
  { id: "analytics", label: "Analytics", subsections: [{ id: "analytics", label: "Analytics" }] },
  { id: "website_widget", label: "Website Widget", subsections: [{ id: "widgets", label: "Widgets" }] },
  { id: "webhooks", label: "Webhooks", subsections: [{ id: "webhooks", label: "Webhooks" }] },
  {
    id: "phone_numbers",
    label: "Phone Numbers",
    subsections: [
      { id: "phone_numbers", label: "Phone numbers" },
      { id: "incoming_connections", label: "Incoming connections" },
    ],
  },
  { id: "billing", label: "Billing & Credits", subsections: [{ id: "billing", label: "Billing & credits" }] },
  { id: "api_keys", label: "API Keys", subsections: [{ id: "api_keys", label: "API keys" }] },
  { id: "approvals", label: "Approvals", subsections: [{ id: "approvals", label: "Approve or reject AI actions" }] },
  { id: "automations", label: "Automations", subsections: [{ id: "automations", label: "Automations" }] },
  { id: "tasks", label: "Tasks", subsections: [{ id: "tasks", label: "Tasks (see, create, update)" }] },
  // Business data a role must be given explicitly: without these rows a team member sees none of it.
  { id: "finance", label: "Finance", subsections: [{ id: "finance", label: "Ledger, invoices, reports, checks & accounting sync" }] },
  {
    id: "holiday_homes",
    label: "Holiday homes",
    subsections: [
      { id: "properties", label: "Properties, owners, reservations, guests & supplies" },
      { id: "maintenance", label: "Maintenance tickets, suppliers & spend rules" },
    ],
  },
  { id: "prospecting", label: "Prospecting", subsections: [{ id: "prospecting", label: "Prospect searches, research & outreach" }] },
  { id: "settings", label: "Settings", subsections: [{ id: "settings", label: "Settings" }] },
  { id: "team", label: "Team Management", subsections: [{ id: "members", label: "Members & roles" }] },
];

const NONE: PermissionFlags = { canCreate: false, canRead: false, canUpdate: false, canDelete: false };
const READ: PermissionFlags = { canCreate: false, canRead: true, canUpdate: false, canDelete: false };
const WRITE: PermissionFlags = { canCreate: true, canRead: true, canUpdate: true, canDelete: false };
const FULL: PermissionFlags = { canCreate: true, canRead: true, canUpdate: true, canDelete: true };

export function emptyPermissions(): PermissionMap {
  const map: PermissionMap = {};
  for (const s of USER_SECTIONS) {
    map[s.id] = {};
    for (const sub of s.subsections) map[s.id][sub.id] = { ...NONE };
  }
  return map;
}

function build(level: (sectionId: string) => PermissionFlags): PermissionMap {
  const map = emptyPermissions();
  for (const s of USER_SECTIONS) for (const sub of s.subsections) map[s.id][sub.id] = { ...level(s.id) };
  return map;
}

/** Roles created for every new team. is_system roles cannot be renamed or deleted. */
export const DEFAULT_ROLES: { name: string; displayName: string; description: string; isDefault: boolean; permissions: PermissionMap }[] = [
  {
    name: "team_admin",
    displayName: "Team Admin",
    description: "Everything the account owner can do, including managing the team",
    isDefault: false,
    permissions: build(() => FULL),
  },
  {
    name: "manager",
    displayName: "Manager",
    description: "Create and edit agents, campaigns, contacts and flows; view billing; no team or API keys",
    isDefault: false,
    permissions: build((id) => (["team", "api_keys"].includes(id) ? NONE : ["billing", "settings"].includes(id) ? READ : WRITE)),
  },
  {
    name: "agent",
    displayName: "Agent",
    description: "Work the CRM, contacts and tasks, view calls, campaigns and analytics",
    isDefault: true,
    permissions: build((id) =>
      ["crm", "contacts", "tasks"].includes(id) ? WRITE : ["dashboard", "campaigns", "calls", "analytics", "messaging"].includes(id) ? READ : NONE,
    ),
  },
  {
    name: "viewer",
    displayName: "Viewer",
    description: "Read-only access to everything except billing, API keys, settings and the team",
    isDefault: false,
    permissions: build((id) => (["billing", "api_keys", "settings", "team"].includes(id) ? NONE : READ)),
  },
];

/** Keep only known sections/subsections and coerce flags to booleans. */
export function sanitizePermissions(input: any): PermissionMap {
  const map = emptyPermissions();
  if (!input || typeof input !== "object") return map;
  for (const s of USER_SECTIONS) {
    for (const sub of s.subsections) {
      const v = input?.[s.id]?.[sub.id];
      if (!v) continue;
      map[s.id][sub.id] = {
        canCreate: v.canCreate === true,
        canRead: v.canRead === true || v.canCreate === true || v.canUpdate === true || v.canDelete === true,
        canUpdate: v.canUpdate === true,
        canDelete: v.canDelete === true,
      };
    }
  }
  return map;
}

export function rowsToPermissionMap(rows: { section: string; subsection: string; can_create: boolean; can_read: boolean; can_update: boolean; can_delete: boolean }[]): PermissionMap {
  const map = emptyPermissions();
  for (const r of rows) {
    if (!map[r.section]) map[r.section] = {};
    map[r.section][r.subsection] = {
      canCreate: r.can_create,
      canRead: r.can_read,
      canUpdate: r.can_update,
      canDelete: r.can_delete,
    };
  }
  return map;
}

// ── Enforcement ──────────────────────────────────────────────────────────────

/**
 * API path prefix → section/subsection. First match wins, so list longer prefixes first.
 * Paths not listed: team members may read (GET) but not change anything.
 */
const ROUTE_SECTIONS: { prefix: string; section: string; subsection: string }[] = [
  { prefix: "/api/team", section: "team", subsection: "members" },
  { prefix: "/api/dashboard", section: "dashboard", subsection: "dashboard" },
  // DSH-03: the briefing is part of the dashboard; its schedule is a setting
  { prefix: "/api/briefing/schedule", section: "settings", subsection: "settings" },
  { prefix: "/api/briefing", section: "dashboard", subsection: "dashboard" },
  // DSH-05: notification channels are account settings (turning push on in one's own browser is not, see below)
  { prefix: "/api/notification-settings", section: "settings", subsection: "settings" },
  { prefix: "/api/campaigns", section: "campaigns", subsection: "campaigns" },
  { prefix: "/api/flow-automation", section: "agents", subsection: "flow_builder" },
  { prefix: "/api/prompt-templates", section: "agents", subsection: "prompt_templates" },
  { prefix: "/api/voices", section: "agents", subsection: "voices" },
  { prefix: "/api/audio", section: "agents", subsection: "voices" },
  { prefix: "/api/elevenlabs/voices", section: "agents", subsection: "voices" },
  { prefix: "/api/elevenlabs/shared-voices", section: "agents", subsection: "voices" },
  { prefix: "/api/elevenlabs/synced-voices", section: "agents", subsection: "voices" },
  { prefix: "/api/elevenlabs", section: "agents", subsection: "agents" },
  { prefix: "/api/agents", section: "agents", subsection: "agents" },
  { prefix: "/api/tools", section: "agents", subsection: "agents" },
  { prefix: "/api/knowledge-base", section: "knowledge_base", subsection: "knowledge_base" },
  { prefix: "/api/rag-knowledge", section: "knowledge_base", subsection: "knowledge_base" },
  { prefix: "/api/flows", section: "templates", subsection: "flows" },
  { prefix: "/api/contacts", section: "contacts", subsection: "contacts" },
  { prefix: "/api/global-contacts", section: "contacts", subsection: "contacts" },
  { prefix: "/api/crm", section: "crm", subsection: "crm" },
  { prefix: "/api/inbound", section: "crm", subsection: "crm" }, // INB-01/02/05/07: lead sources, instant response, routing
  { prefix: "/api/scheduling", section: "agents", subsection: "flow_builder" }, // INB-10: with appointments
  { prefix: "/api/calls", section: "calls", subsection: "calls" },
  { prefix: "/api/messaging", section: "messaging", subsection: "conversations" },
  { prefix: "/api/whatsapp", section: "messaging", subsection: "conversations" },
  { prefix: "/api/sms", section: "messaging", subsection: "conversations" }, // CHT-02
  { prefix: "/api/social", section: "messaging", subsection: "conversations" }, // CHT-03
  { prefix: "/api/mailboxes", section: "messaging", subsection: "conversations" }, // INB-12
  { prefix: "/api/meta-leads", section: "crm", subsection: "crm" }, // INB-03
  { prefix: "/api/conversations", section: "messaging", subsection: "conversations" },
  { prefix: "/api/approvals/policies", section: "settings", subsection: "settings" },
  { prefix: "/api/approvals/settings", section: "settings", subsection: "settings" },
  { prefix: "/api/approvals", section: "approvals", subsection: "approvals" },
  { prefix: "/api/finance/approvals/settings", section: "settings", subsection: "settings" },
  { prefix: "/api/finance/approvals", section: "approvals", subsection: "approvals" }, // FIN-03: approving expenses
  { prefix: "/api/finance", section: "finance", subsection: "finance" }, // FIN-01/02/04/05: ledger, invoices, reports, checks
  { prefix: "/api/finance-sync", section: "finance", subsection: "finance" }, // FIN-06: Xero / QuickBooks / Sheets
  { prefix: "/api/holiday-homes/tickets", section: "holiday_homes", subsection: "maintenance" }, // HHO-07/08/10/11/13
  { prefix: "/api/holiday-homes/suppliers", section: "holiday_homes", subsection: "maintenance" }, // HHO-09
  { prefix: "/api/holiday-homes/spend-rules", section: "holiday_homes", subsection: "maintenance" }, // HHO-12
  { prefix: "/api/holiday-homes", section: "holiday_homes", subsection: "properties" }, // HHO-02/04/05/06/14/16/17
  { prefix: "/api/prospecting", section: "prospecting", subsection: "prospecting" }, // PRO-01…07
  { prefix: "/api/automations", section: "automations", subsection: "automations" },
  { prefix: "/api/tasks", section: "tasks", subsection: "tasks" },
  { prefix: "/api/staff", section: "tasks", subsection: "tasks" },
  { prefix: "/api/analytics", section: "analytics", subsection: "analytics" },
  { prefix: "/api/widgets", section: "website_widget", subsection: "widgets" },
  { prefix: "/api/widgets-limits", section: "website_widget", subsection: "widgets" },
  { prefix: "/api/widgets-stats", section: "website_widget", subsection: "widgets" },
  { prefix: "/api/webhooks", section: "webhooks", subsection: "webhooks" },
  { prefix: "/api/incoming-connections", section: "phone_numbers", subsection: "incoming_connections" },
  { prefix: "/api/twilio-openai/incoming-connections", section: "phone_numbers", subsection: "incoming_connections" },
  { prefix: "/api/plivo/incoming-connections", section: "phone_numbers", subsection: "incoming_connections" },
  { prefix: "/api/phone-numbers", section: "phone_numbers", subsection: "phone_numbers" },
  { prefix: "/api/twilio-connections", section: "phone_numbers", subsection: "phone_numbers" },
  { prefix: "/api/plivo/phone-numbers", section: "phone_numbers", subsection: "phone_numbers" },
  { prefix: "/api/sip", section: "phone_numbers", subsection: "phone_numbers" },
  { prefix: "/api/twilio-countries", section: "phone_numbers", subsection: "phone_numbers" },
  { prefix: "/api/openai/voices", section: "agents", subsection: "voices" },
  { prefix: "/api/twilio-openai", section: "agents", subsection: "agents" },
  { prefix: "/api/plivo/openai", section: "agents", subsection: "agents" },
  { prefix: "/api/plivo-elevenlabs", section: "agents", subsection: "agents" },
  { prefix: "/api/twilio", section: "phone_numbers", subsection: "phone_numbers" },
  { prefix: "/api/plivo", section: "phone_numbers", subsection: "phone_numbers" },
  { prefix: "/api/kyc", section: "phone_numbers", subsection: "phone_numbers" },
  { prefix: "/api/subscriptions", section: "billing", subsection: "billing" },
  { prefix: "/api/user-subscription", section: "billing", subsection: "billing" },
  { prefix: "/api/credit-transactions", section: "billing", subsection: "billing" },
  { prefix: "/api/credits", section: "billing", subsection: "billing" },
  { prefix: "/api/transactions", section: "billing", subsection: "billing" },
  { prefix: "/api/invoices", section: "billing", subsection: "billing" },
  { prefix: "/api/billing-profile", section: "billing", subsection: "billing" },
  { prefix: "/api/refunds", section: "billing", subsection: "billing" },
  { prefix: "/api/stripe", section: "billing", subsection: "billing" },
  { prefix: "/api/razorpay", section: "billing", subsection: "billing" },
  { prefix: "/api/paypal", section: "billing", subsection: "billing" },
  { prefix: "/api/paystack", section: "billing", subsection: "billing" },
  { prefix: "/api/mercadopago", section: "billing", subsection: "billing" },
  { prefix: "/api/user/api-keys", section: "api_keys", subsection: "api_keys" },
  { prefix: "/api/settings", section: "settings", subsection: "settings" },
  { prefix: "/api/workspace", section: "settings", subsection: "settings" },
  { prefix: "/api/integrations", section: "settings", subsection: "settings" },
  { prefix: "/api/user", section: "settings", subsection: "settings" },
];

/** Never available to team members, whatever their role. */
const OWNER_ONLY_PREFIXES = ["/api/admin", "/api/installer", "/api/system", "/api/chat-platform", "/api/diagnostic"];

/** Owner account (login, password, profile, delete account): members may read it, never change it. */
const OWNER_READ_ONLY_PREFIXES = ["/api/auth"];

/**
 * Always allowed for a signed-in team member (their own session, their own notifications view).
 * DSH-02 / DSH-05 / DSH-07: their own assistant chats, the attention list, search and push in their browser —
 * what these return or do is checked per module against the member's role inside.
 */
const TEAM_SELF_PREFIXES = ["/api/team/auth", "/api/notifications", "/api/assistant", "/api/attention", "/api/search", "/api/notification-settings/push"];

function matches(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(`${prefix}/`);
}

export function actionForMethod(method: string): Action {
  switch (method.toUpperCase()) {
    case "GET":
    case "HEAD":
    case "OPTIONS":
      return "canRead";
    case "POST":
      return "canCreate";
    case "PUT":
    case "PATCH":
      return "canUpdate";
    case "DELETE":
      return "canDelete";
    default:
      return "canUpdate";
  }
}

export type AccessDecision = { allowed: boolean; reason?: string; section?: string; subsection?: string; action: Action };

/** `path` is the full request path without the query string, e.g. /api/contacts/123. */
export function decideAccess(method: string, path: string, permissions: PermissionMap): AccessDecision {
  const action = actionForMethod(method);
  if (TEAM_SELF_PREFIXES.some((p) => matches(path, p))) return { allowed: true, action };
  if (OWNER_ONLY_PREFIXES.some((p) => matches(path, p))) {
    return { allowed: false, action, reason: "Only the account owner can do this" };
  }
  if (OWNER_READ_ONLY_PREFIXES.some((p) => matches(path, p))) {
    return action === "canRead"
      ? { allowed: true, action }
      : { allowed: false, action, reason: "Only the account owner can change the account" };
  }
  const route = ROUTE_SECTIONS.find((r) => matches(path, r.prefix));
  if (!route) {
    return action === "canRead"
      ? { allowed: true, action }
      : { allowed: false, action, reason: "Team members cannot change this" };
  }
  const flags = permissions?.[route.section]?.[route.subsection];
  const allowed = flags?.[action] === true;
  return { allowed, action, section: route.section, subsection: route.subsection, reason: allowed ? undefined : "Your team role does not allow this" };
}

// ── Admin team: core permissions → admin sidebar keys ───────────────────────

/**
 * Admin team permissions are seeded and enforced by core (seed-all.ts,
 * requireAdminPermission) under ids like users.view_users, billing.plans. The admin
 * team sidebar (AdminTeamMemberSidebar.tsx) reads different ids
 * (user_management.users, …). This maps one onto the other so the sidebar shows
 * exactly what the server allows.
 */
const ADMIN_SIDEBAR_MAP: { section: string; subsection: string; from: { section: string; subsection?: string }[] }[] = [
  { section: "user_management", subsection: "users", from: [{ section: "users" }] },
  { section: "user_management", subsection: "contacts", from: [{ section: "contacts" }] },
  { section: "billing_management", subsection: "plans", from: [{ section: "billing" }] },
  { section: "platform_settings", subsection: "general", from: [{ section: "settings" }] },
  { section: "platform_settings", subsection: "communications", from: [{ section: "communications" }] },
  { section: "api_credentials", subsection: "voice_ai", from: [{ section: "voice_ai" }] },
  { section: "analytics_reports", subsection: "overview", from: [{ section: "users" }, { section: "billing" }, { section: "call_monitoring" }] },
  { section: "analytics_reports", subsection: "calls", from: [{ section: "call_monitoring" }] },
  { section: "analytics_reports", subsection: "batch_jobs", from: [{ section: "batch_jobs" }, { section: "campaigns", subsection: "batch_jobs" }] },
  { section: "plugins", subsection: "plugins", from: [{ section: "settings", subsection: "plugins" }, { section: "settings", subsection: "system_settings" }] },
];

export function adminSidebarPermissions(core: PermissionMap, isSuperAdmin: boolean): PermissionMap {
  const out: PermissionMap = { ...core };
  for (const m of ADMIN_SIDEBAR_MAP) {
    const flags: PermissionFlags = { ...NONE };
    for (const src of m.from) {
      const subs = core[src.section] || {};
      const entries = src.subsection ? [subs[src.subsection]].filter(Boolean) : Object.values(subs);
      for (const f of entries) {
        flags.canCreate ||= f.canCreate;
        flags.canRead ||= f.canRead;
        flags.canUpdate ||= f.canUpdate;
        flags.canDelete ||= f.canDelete;
      }
    }
    out[m.section] = { ...(out[m.section] || {}), [m.subsection]: flags };
  }
  // Admin team management and user-team oversight: super admins only.
  out.admin_team = { members: isSuperAdmin ? { ...FULL } : { ...NONE } };
  out.team_oversight = { teams: isSuperAdmin ? { ...READ } : { ...NONE } };
  return out;
}
