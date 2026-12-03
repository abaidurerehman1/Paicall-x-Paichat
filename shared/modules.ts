/**
 * PLT-04: product modules a workspace can switch on or off.
 *
 * Shared by the server (API gate: server/middleware/module-gate.ts) and the client
 * (navigation, page guard, Settings → Business), so both always agree on what a module covers.
 *
 * A module is ON unless the plan does not include it, the owner switched it off, or an admin
 * forced it off. Plans with no module list include every module, and owner switches default to
 * on, so existing accounts keep everything they had.
 *
 * "coming_soon" modules have a switch but nothing to hide yet; their cards (CMP, PRO, HHO,
 * OPS, FIN, DSH) add navKeys / routes / apiPrefixes here when they ship.
 */
export const MODULE_IDS = [
  "calling",
  "chat",
  "messaging",
  "email_campaigns",
  "prospecting",
  "holiday_homes",
  "tasks",
  "finance",
  "assistant",
] as const;

export type ModuleId = (typeof MODULE_IDS)[number];

export type ModuleDefinition = {
  id: ModuleId;
  label: string;
  description: string;
  status: "live" | "coming_soon";
  /** Keys of client/src/config/navigation.tsx items hidden when the module is off. */
  navKeys: string[];
  /** Client routes (prefix match) that show the "module is off" page instead. */
  routes: string[];
  /** Signed-in API paths (prefix match) that answer 403 when the module is off. */
  apiPrefixes: string[];
};

export const MODULES: ModuleDefinition[] = [
  {
    id: "calling",
    label: "AI calling",
    description: "Voice campaigns, call history, phone numbers and inbound call routing.",
    status: "live",
    navKeys: ["calls", "campaigns", "phone-numbers", "incoming-connections"],
    routes: ["/app/calls", "/app/campaigns", "/app/phone-numbers", "/app/incoming-connections"],
    apiPrefixes: [
      "/api/campaigns",
      "/api/calls",
      "/api/phone-numbers",
      "/api/incoming-connections",
      "/api/twilio-connections",
      "/api/plivo/phone-numbers",
      "/api/plivo/incoming-connections",
      "/api/twilio-openai/incoming-connections",
    ],
  },
  {
    id: "chat",
    label: "Website chatbots",
    description: "Chatbots, chat knowledge, chat leads and the website chat widget dashboard.",
    status: "live",
    navKeys: ["chat-chatbots", "chat-knowledge", "chat-analytics", "chat-api-keys", "chat-api-docs"],
    routes: ["/app/chat"],
    apiPrefixes: ["/api/chat-platform"],
  },
  {
    id: "messaging",
    label: "WhatsApp & messaging",
    description: "WhatsApp conversations (in the Inbox) and the email / WhatsApp tools agents use during calls.",
    status: "live",
    // The old Conversations page now opens the Inbox filtered to WhatsApp; it has no menu item of its own.
    navKeys: [],
    routes: ["/app/conversations"],
    apiPrefixes: ["/api/messaging"],
  },
  {
    id: "email_campaigns",
    label: "Email campaigns",
    description: "Bulk email and multi-step sequences.",
    status: "live",
    navKeys: ["email-sending"],
    routes: ["/app/email-sending"],
    apiPrefixes: ["/api/email-sending"],
  },
  {
    id: "prospecting",
    label: "Prospecting",
    description: "Find and reach new leads from approved data sources.",
    status: "live",
    navKeys: ["prospecting"],
    routes: ["/app/prospecting"],
    apiPrefixes: ["/api/prospecting"],
  },
  {
    id: "holiday_homes",
    label: "Holiday homes",
    description: "Properties, reservations, guests, cleaning and maintenance.",
    status: "live",
    navKeys: ["operations-calendar", "properties", "reservations", "maintenance"],
    routes: ["/app/operations", "/app/properties", "/app/reservations", "/app/maintenance"],
    apiPrefixes: ["/api/holiday-homes"],
  },
  {
    id: "tasks",
    label: "Tasks",
    description: "Tasks for staff and field teams: turnovers, visits, follow-ups, with their history.",
    status: "live",
    navKeys: ["tasks", "staff"],
    routes: ["/app/tasks", "/app/staff"],
    apiPrefixes: ["/api/tasks", "/api/staff"],
  },
  {
    id: "finance",
    label: "Finance",
    description: "Quotes, approved expenses, invoices and payments, linked to what they are for.",
    status: "live",
    navKeys: ["finance-ledger", "finance-approvals", "finance-invoices", "finance-reports", "finance-checks"],
    routes: ["/app/finance"],
    apiPrefixes: ["/api/finance"],
  },
  // The dashboard assistant (header button, Ctrl+J). Off: the button and shortcut go and its API answers 403.
  { id: "assistant", label: "AI assistant", description: "Ask questions and give instructions in the dashboard.", status: "live", navKeys: [], routes: [], apiPrefixes: ["/api/assistant"] },
];

export const MODULE_BY_ID: Record<ModuleId, ModuleDefinition> = Object.fromEntries(MODULES.map((m) => [m.id, m])) as Record<ModuleId, ModuleDefinition>;

export function isModuleId(v: unknown): v is ModuleId {
  return typeof v === "string" && (MODULE_IDS as readonly string[]).includes(v);
}

export type ModuleState = {
  id: ModuleId;
  enabled: boolean;
  /** Included in the plan (or forced on by an admin). */
  available: boolean;
  /** Why it is off: not in the plan, switched off by the owner, or forced off by an admin. */
  reason: "plan" | "owner" | "admin" | null;
  adminOverride: "on" | "off" | null;
};

/**
 * The single rule for whether a module is on (used by the server; the client only reads the
 * result). planModules null = the plan includes every module.
 */
export function resolveModuleStates(
  planModules: string[] | null,
  ownerSwitches: Record<string, boolean>,
  adminOverrides: Record<string, "on" | "off">,
): Record<ModuleId, ModuleState> {
  const out = {} as Record<ModuleId, ModuleState>;
  for (const id of MODULE_IDS) {
    const override = adminOverrides?.[id] === "on" || adminOverrides?.[id] === "off" ? adminOverrides[id] : null;
    const inPlan = planModules === null || planModules.includes(id);
    const available = override === "on" ? true : override === "off" ? false : inPlan;
    const ownerOn = ownerSwitches?.[id] !== false;
    let reason: ModuleState["reason"] = null;
    if (override === "off") reason = "admin";
    else if (!available) reason = "plan";
    else if (!ownerOn) reason = "owner";
    out[id] = { id, enabled: reason === null, available, reason, adminOverride: override };
  }
  return out;
}

/** Which module an API path belongs to (live modules only), or null. */
export function moduleForApiPath(path: string): ModuleId | null {
  for (const m of MODULES) {
    for (const p of m.apiPrefixes) if (path === p || path.startsWith(`${p}/`)) return m.id;
  }
  return null;
}

/** Which module a client route belongs to, or null. */
export function moduleForRoute(path: string): ModuleId | null {
  for (const m of MODULES) {
    for (const r of m.routes) if (path === r || path.startsWith(`${r}/`)) return m.id;
  }
  return null;
}

export const INDUSTRIES = [
  { id: "general", label: "General business" },
  { id: "real_estate", label: "Real estate" },
  { id: "holiday_homes", label: "Holiday homes / short-term rentals" },
  { id: "healthcare", label: "Clinic / healthcare" },
  { id: "insurance", label: "Insurance" },
  { id: "financial_services", label: "Financial services" },
  { id: "ecommerce", label: "E-commerce / retail" },
  { id: "automotive", label: "Automotive" },
  { id: "construction", label: "Construction & home services" },
  { id: "education", label: "Education" },
  { id: "hospitality", label: "Hospitality & restaurants" },
  { id: "agency", label: "Marketing / agency" },
  { id: "other", label: "Other" },
] as const;

export const CURRENCIES = ["USD", "EUR", "GBP", "PKR", "INR", "AED", "SAR", "CAD", "AUD", "NGN", "ZAR", "BRL", "MXN", "JPY"] as const;

export const LANGUAGES = [
  { id: "en", label: "English" }, { id: "ar", label: "العربية" }, { id: "de", label: "Deutsch" }, { id: "es", label: "Español" },
  { id: "fr", label: "Français" }, { id: "hi", label: "हिन्दी" }, { id: "it", label: "Italiano" }, { id: "ja", label: "日本語" },
  { id: "pl", label: "Polski" }, { id: "pt", label: "Português" }, { id: "sv", label: "Svenska" }, { id: "ur", label: "اردو" },
] as const;
