/**
 * DSH-05: "Needs attention" — every decision and problem waiting for a person, across modules, read live
 * from the data (so it is always current, and an item disappears as soon as it is dealt with).
 *
 *   approval          PLT-07 approval requests (AI actions, spending, quote choices)      Approve / Reject
 *   quote_approval    FIN-03 supplier quotes / estimates waiting for approval             Approve
 *   emergency         HHO-07 guest emergencies not yet resolved                           Open
 *   handover          CHT-04 conversations waiting for a person                           Open
 *   guest_message     HHO-05 concierge messages waiting for the host's OK                 Open
 *   overdue_task      OPS tasks past their due time                                       Open
 *   finance_flag      FIN-05 open finance checks                                          Resolve
 *   integration       a connected app that stopped syncing                                Open
 *   hot_lead          hot leads still new (last 14 days)                                  Open
 *   double_booking    overlapping bookings (current and future)                           Open
 *   low_stock         supplies at or below their reorder level, per property             Open
 *
 * A team member sees only what their role lets them read (same path rules as the API).
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { teamMemberMay } from "../plugins/team-management-adapter";

export type AttentionKind =
  | "approval" | "quote_approval" | "emergency" | "handover" | "guest_message" | "overdue_task"
  | "finance_flag" | "integration" | "hot_lead" | "double_booking" | "low_stock";

export type AttentionAction = "approve" | "reject" | "resolve";

export interface AttentionItem {
  kind: AttentionKind;
  id: string;
  title: string;
  detail: string | null;
  link: string;
  severity: "critical" | "high" | "normal";
  at: string | null;
  actions: AttentionAction[];
}

export const ATTENTION_LABEL: Record<AttentionKind, string> = {
  approval: "Approvals",
  quote_approval: "Quotes to approve",
  emergency: "Guest emergencies",
  handover: "Conversations waiting for a person",
  guest_message: "Guest messages to check",
  overdue_task: "Overdue tasks",
  finance_flag: "Finance checks",
  integration: "Integrations",
  hot_lead: "Hot leads",
  double_booking: "Double bookings",
  low_stock: "Low stock",
};

/** The API path whose read permission a team member needs to see the kind. */
const KIND_PATH: Record<AttentionKind, string> = {
  approval: "/api/approvals",
  quote_approval: "/api/finance/approvals",
  emergency: "/api/holiday-homes/tickets", // guest emergencies are maintenance tickets
  handover: "/api/conversations",
  guest_message: "/api/holiday-homes",
  overdue_task: "/api/tasks",
  finance_flag: "/api/finance",
  integration: "/api/integrations",
  hot_lead: "/api/crm",
  double_booking: "/api/holiday-homes",
  low_stock: "/api/holiday-homes",
};

/** Write permission behind each inline action (team members without it only get "Open"). */
const ACTION_ROUTE: Record<AttentionAction, (kind: AttentionKind) => { method: string; path: string }> = {
  approve: (k) => ({ method: "POST", path: k === "quote_approval" ? "/api/finance/approvals/approve" : "/api/approvals/x/decide" }),
  reject: () => ({ method: "POST", path: "/api/approvals/x/decide" }),
  resolve: () => ({ method: "POST", path: "/api/finance/checks/x/resolve" }),
};

const SEVERITY_ORDER = { critical: 0, high: 1, normal: 2 } as const;
const PER_KIND = 25;
const OPEN_TASK = `('pending', 'accepted', 'in_progress', 'delayed', 'blocked')`;
const iso = (d: unknown) => (d instanceof Date ? d.toISOString() : d ? String(d) : null);
const money = (amount: unknown, currency: unknown) =>
  amount == null ? "" : `${Number(amount).toLocaleString("en-US", { maximumFractionDigits: 2 })} ${currency ?? ""}`.trim();

export interface Viewer {
  /** Team member's permissions; null = the account owner (sees everything). */
  permissions: unknown | null;
}

export function canSeeKind(viewer: Viewer, kind: AttentionKind) {
  return !viewer.permissions || teamMemberMay("GET", KIND_PATH[kind], viewer.permissions);
}

function allowedActions(viewer: Viewer, kind: AttentionKind, actions: AttentionAction[]) {
  if (!viewer.permissions) return actions;
  return actions.filter((a) => {
    const r = ACTION_ROUTE[a](kind);
    return teamMemberMay(r.method, r.path, viewer.permissions);
  });
}

type Loader = (userId: string) => Promise<AttentionItem[]>;

const LOADERS: Record<AttentionKind, Loader> = {
  approval: async (userId) => {
    const { rows } = await utcQuery(pool,
      `SELECT id, title, reason, amount, currency, options, created_at FROM approval_requests
       WHERE user_id = $1 AND status = 'pending' ORDER BY created_at LIMIT ${PER_KIND}`, [userId]);
    return rows.map((r) => {
      const hasOptions = Array.isArray(r.options) && r.options.length > 0;
      return {
        kind: "approval" as const, id: r.id, title: r.title,
        detail: [r.reason, money(r.amount, r.currency), hasOptions ? `${r.options.length} options to choose from` : ""].filter(Boolean).join(" · ") || null,
        link: `/app/approvals?id=${r.id}`, severity: "high" as const, at: iso(r.created_at),
        // Choosing between options happens on the approvals page.
        actions: hasOptions ? [] : (["approve", "reject"] as AttentionAction[]),
      };
    });
  },
  quote_approval: async (userId) => {
    const { rows } = await utcQuery(pool,
      `SELECT f.id, f.number, f.type, f.description, f.total, f.currency, f.created_at, s.name AS supplier
       FROM finance_records f LEFT JOIN suppliers s ON s.id = f.supplier_id
       WHERE f.user_id = $1 AND f.type IN ('quote', 'estimate') AND f.status = 'open' AND f.direction = 'cost'
       ORDER BY f.created_at LIMIT ${PER_KIND}`, [userId]);
    return rows.map((r) => ({
      kind: "quote_approval" as const, id: r.id, title: `${r.type === "quote" ? "Quote" : "Estimate"} #${r.number}${r.supplier ? ` from ${r.supplier}` : ""}`,
      detail: [r.description, money(r.total, r.currency)].filter(Boolean).join(" · ") || null,
      link: `/app/finance/${r.id}`, severity: "high" as const, at: iso(r.created_at), actions: ["approve"] as AttentionAction[],
    }));
  },
  emergency: async (userId) => {
    const { rows } = await utcQuery(pool,
      `SELECT t.id, t.number, t.title, t.status, t.created_at, p.name AS property FROM maintenance_tickets t LEFT JOIN properties p ON p.id = t.property_id
       WHERE t.user_id = $1 AND t.urgency = 'emergency' AND t.status NOT IN ('resolved', 'verified', 'closed', 'cancelled')
       ORDER BY t.created_at LIMIT ${PER_KIND}`, [userId]);
    return rows.map((r) => ({
      kind: "emergency" as const, id: r.id, title: `Emergency #${r.number}: ${r.title}`, detail: [r.property, `status ${String(r.status).replace(/_/g, " ")}`].filter(Boolean).join(" · "),
      link: `/app/maintenance/${r.id}`, severity: "critical" as const, at: iso(r.created_at), actions: [],
    }));
  },
  handover: async (userId) => {
    const { rows } = await utcQuery(pool,
      `SELECT id, contact_name, contact_address, channel, handover_at, handover_reason, last_message_preview FROM conversations
       WHERE user_id = $1 AND handover_at IS NOT NULL AND status <> 'closed' ORDER BY handover_at LIMIT ${PER_KIND}`, [userId]);
    return rows.map((r) => ({
      kind: "handover" as const, id: r.id, title: `${r.contact_name || r.contact_address || "A customer"} is waiting for a person`,
      detail: [r.channel, r.handover_reason ? String(r.handover_reason).replace(/_/g, " ") : null, r.last_message_preview].filter(Boolean).join(" · ") || null,
      link: `/app/inbox?c=${r.id}`, severity: "high" as const, at: iso(r.handover_at), actions: [],
    }));
  },
  guest_message: async (userId) => {
    const { rows } = await utcQuery(pool,
      `SELECT o.id, o.kind, o.body, o.created_at, r.guest_name FROM guest_message_outbox o LEFT JOIN reservations r ON r.id = o.reservation_id
       WHERE o.user_id = $1 AND o.status = 'pending_approval' ORDER BY o.created_at LIMIT ${PER_KIND}`, [userId]);
    return rows.map((r) => ({
      kind: "guest_message" as const, id: r.id, title: `Message to ${r.guest_name ?? "a guest"} waiting for your OK`,
      detail: String(r.body ?? "").slice(0, 160) || null, link: "/app/properties?tab=concierge", severity: "normal" as const, at: iso(r.created_at), actions: [],
    }));
  },
  overdue_task: async (userId) => {
    const { rows } = await utcQuery(pool,
      `SELECT id, number, title, due_at, priority FROM tasks
       WHERE user_id = $1 AND status IN ${OPEN_TASK} AND due_at < (now() AT TIME ZONE 'UTC') ORDER BY due_at LIMIT ${PER_KIND}`, [userId]);
    return rows.map((r) => ({
      kind: "overdue_task" as const, id: r.id, title: `#${r.number} ${r.title}`, detail: `Was due ${iso(r.due_at)?.slice(0, 16).replace("T", " ")} UTC`,
      link: `/app/tasks/${r.id}`, severity: (r.priority === "urgent" ? "high" : "normal") as AttentionItem["severity"], at: iso(r.due_at), actions: [],
    }));
  },
  finance_flag: async (userId) => {
    const { rows } = await utcQuery(pool,
      `SELECT id, title, detail, link, amount, currency, first_seen_at FROM finance_flags
       WHERE user_id = $1 AND status = 'open' ORDER BY first_seen_at LIMIT ${PER_KIND}`, [userId]);
    return rows.map((r) => ({
      kind: "finance_flag" as const, id: r.id, title: r.title, detail: [r.detail, money(r.amount, r.currency)].filter(Boolean).join(" · ") || null,
      link: r.link || "/app/finance/checks", severity: "normal" as const, at: iso(r.first_seen_at), actions: ["resolve"] as AttentionAction[],
    }));
  },
  integration: async (userId) => {
    const { rows } = await utcQuery(pool,
      `SELECT id, provider, account_label, last_error, updated_at FROM integration_connections WHERE user_id = $1 AND status = 'error' ORDER BY updated_at LIMIT ${PER_KIND}`, [userId]);
    return rows.map((r) => ({
      kind: "integration" as const, id: r.id, title: `${r.account_label || r.provider} stopped syncing`, detail: r.last_error ? String(r.last_error).slice(0, 200) : null,
      link: "/app/integrations", severity: "high" as const, at: iso(r.updated_at), actions: [],
    }));
  },
  hot_lead: async (userId) => {
    const { rows } = await utcQuery(pool,
      `SELECT id, first_name, last_name, phone, ai_next_action, created_at FROM leads
       WHERE user_id = $1 AND ai_category = 'hot' AND stage IN ('new', 'hot') AND created_at > (now() AT TIME ZONE 'UTC') - interval '14 days'
       ORDER BY created_at DESC LIMIT ${PER_KIND}`, [userId]);
    return rows.map((r) => ({
      kind: "hot_lead" as const, id: r.id, title: `Hot lead: ${[r.first_name, r.last_name].filter(Boolean).join(" ") || r.phone}`,
      detail: r.ai_next_action ? String(r.ai_next_action).slice(0, 200) : r.phone, link: `/app/crm?lead=${r.id}`, severity: "high" as const, at: iso(r.created_at), actions: [],
    }));
  },
  double_booking: async (userId) => {
    const { rows } = await utcQuery(pool,
      `SELECT r.id, r.guest_name, r.check_in, r.check_out, r.created_at, p.name AS property FROM reservations r JOIN properties p ON p.id = r.property_id
       WHERE r.user_id = $1 AND r.conflict_with_id IS NOT NULL AND r.status <> 'cancelled' AND r.check_out >= CURRENT_DATE
       ORDER BY r.check_in LIMIT ${PER_KIND}`, [userId]);
    return rows.map((r) => ({
      kind: "double_booking" as const, id: r.id, title: `Double booking at ${r.property}`, detail: `${r.guest_name ?? "Booking"}: ${r.check_in} – ${r.check_out}`,
      link: "/app/reservations", severity: "high" as const, at: iso(r.created_at), actions: [],
    }));
  },
  low_stock: async (userId) => {
    const { rows } = await utcQuery(pool,
      `SELECT p.id, p.name, count(*)::int AS n, string_agg(s.name, ', ' ORDER BY s.name) AS items, max(s.updated_at) AS at
       FROM property_supplies s JOIN properties p ON p.id = s.property_id
       WHERE s.user_id = $1 AND s.archived_at IS NULL AND s.on_hand <= s.reorder_level
       GROUP BY p.id, p.name ORDER BY p.name LIMIT ${PER_KIND}`, [userId]);
    return rows.map((r) => ({
      kind: "low_stock" as const, id: r.id, title: `${r.n} suppl${r.n === 1 ? "y" : "ies"} low at ${r.name}`, detail: String(r.items).slice(0, 200),
      link: `/app/properties/${r.id}`, severity: "normal" as const, at: iso(r.at), actions: [],
    }));
  },
};

export const ATTENTION_KINDS = Object.keys(LOADERS) as AttentionKind[];

/** Everything waiting for this viewer, most urgent first, with a count per kind. */
export async function attentionList(userId: string, viewer: Viewer) {
  const kinds = ATTENTION_KINDS.filter((k) => canSeeKind(viewer, k));
  const results = await Promise.all(kinds.map(async (k) => {
    try {
      return await LOADERS[k](userId);
    } catch (e) {
      // One module failing (e.g. not installed) must not hide the rest.
      console.error(`[Attention] ${k} failed:`, e);
      return [];
    }
  }));
  const items = results.flat().map((i) => ({ ...i, actions: allowedActions(viewer, i.kind, i.actions) }));
  items.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || String(a.at ?? "").localeCompare(String(b.at ?? "")));
  const counts = Object.fromEntries(kinds.map((k, i) => [k, results[i].length])) as Partial<Record<AttentionKind, number>>;
  return { items, counts, total: items.length, critical: items.filter((i) => i.severity === "critical").length };
}
