/**
 * DSH-01: the command dashboard's widgets — what each shows, the page it opens, the module it belongs to, and the
 * default layout per industry. A person's own layout (order, which are shown) is validated here too. Pure.
 */
import type { ModuleId } from "./modules";

export const WIDGET_IDS = [
  "attention", "pipeline", "campaigns", "appointments", "conversations", "ai_employees", "tasks", "approvals",
  "arrivals", "cleaning", "issues", "quotes", "expenses", "calls",
] as const;
export type WidgetId = (typeof WIDGET_IDS)[number];

export interface WidgetInfo {
  title: string;
  description: string;
  /** The page with the details. */
  link: string;
  /** Hidden when this module is off (null = always available). */
  module: ModuleId | null;
  /** Grid width: 1 = one column, 2 = two columns on wide screens. */
  span: 1 | 2;
}

export const WIDGETS: Record<WidgetId, WidgetInfo> = {
  attention: { title: "Needs attention", description: "Approvals, emergencies, handovers, overdue tasks and alerts waiting for a person", link: "/app/attention", module: null, span: 2 },
  pipeline: { title: "Pipeline", description: "Leads per stage in each pipeline, new leads and deals won", link: "/app/crm/pipelines", module: null, span: 2 },
  campaigns: { title: "Campaign performance", description: "Messaging campaigns and AI calling results (last 7 days)", link: "/app/messaging-campaigns", module: "messaging", span: 1 },
  appointments: { title: "Appointments", description: "Today's and the next 7 days' appointments and viewings", link: "/app/flows/appointments", module: null, span: 1 },
  conversations: { title: "Conversations", description: "Conversations waiting for a person and unread messages", link: "/app/inbox", module: "chat", span: 1 },
  ai_employees: { title: "AI employees", description: "What each AI employee handled in the last 7 days", link: "/app/agent-performance", module: null, span: 1 },
  tasks: { title: "Tasks", description: "Tasks due today and overdue", link: "/app/tasks", module: "tasks", span: 1 },
  approvals: { title: "Pending approvals", description: "Actions and expenses waiting for approval", link: "/app/approvals", module: null, span: 1 },
  arrivals: { title: "Today's arrivals & departures", description: "Check-ins and check-outs today", link: "/app/operations", module: "holiday_homes", span: 2 },
  cleaning: { title: "Cleaning status", description: "Today's turnovers and cleans, and who is on them", link: "/app/operations", module: "holiday_homes", span: 1 },
  issues: { title: "Guest issues", description: "New and open issues, emergencies and today's maintenance", link: "/app/maintenance", module: "holiday_homes", span: 1 },
  quotes: { title: "Suppliers & quotes", description: "Open supplier quote requests and quotes to approve", link: "/app/maintenance", module: "holiday_homes", span: 1 },
  expenses: { title: "Expenses", description: "Expenses to approve and yesterday's spend", link: "/app/finance/approvals", module: "finance", span: 1 },
  calls: { title: "AI calls", description: "Calls placed and their results (last 7 days)", link: "/app/calls", module: "calling", span: 1 },
};

/** Industries grouped by the dashboard they start with (the workspace's industry from the business profile). */
const LAYOUTS: Record<"holiday_homes" | "real_estate" | "construction" | "default", WidgetId[]> = {
  holiday_homes: ["arrivals", "cleaning", "issues", "approvals", "attention", "tasks", "conversations", "quotes", "expenses", "ai_employees"],
  real_estate: ["pipeline", "campaigns", "appointments", "attention", "conversations", "ai_employees", "tasks", "approvals", "calls"],
  construction: ["pipeline", "appointments", "tasks", "attention", "campaigns", "conversations", "approvals", "ai_employees"],
  default: ["attention", "pipeline", "conversations", "appointments", "campaigns", "ai_employees", "tasks", "approvals", "calls"],
};

const INDUSTRY_LAYOUT: Record<string, keyof typeof LAYOUTS> = {
  holiday_homes: "holiday_homes", hospitality: "holiday_homes", real_estate: "real_estate", construction: "construction",
};

export const MAX_WIDGETS = WIDGET_IDS.length;

/** A widget is available when its module is on. */
export const available = (id: WidgetId, enabled: ReadonlySet<string>) => {
  const m = WIDGETS[id].module;
  return m === null || enabled.has(m);
};

/** The default layout for an industry, without widgets of modules that are off. */
export function defaultLayout(industry: string | null | undefined, enabled: ReadonlySet<string>): WidgetId[] {
  return LAYOUTS[INDUSTRY_LAYOUT[industry ?? ""] ?? "default"].filter((id) => available(id, enabled));
}

export class LayoutInputError extends Error {}

/** A saved layout: known widgets, each once, in the chosen order. */
export function normalizeLayout(raw: unknown): WidgetId[] {
  const list = raw && typeof raw === "object" && Array.isArray((raw as any).widgets) ? (raw as any).widgets : raw;
  if (!Array.isArray(list)) throw new LayoutInputError("widgets: a list of widget names");
  const out: WidgetId[] = [];
  for (const w of list) {
    if (!(WIDGET_IDS as readonly string[]).includes(String(w))) throw new LayoutInputError(`Unknown widget "${String(w).slice(0, 40)}"`);
    if (!out.includes(w as WidgetId)) out.push(w as WidgetId);
  }
  return out.slice(0, MAX_WIDGETS);
}
