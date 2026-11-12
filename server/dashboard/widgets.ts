/**
 * DSH-01: the command dashboard — each person's layout and the data of the widgets in it.
 *
 * Data comes from what the rest of the app already computes (the DSH-03 briefing, the DSH-05 attention list, AGT-05
 * agent performance, the briefing's calling performance, pipelines, conversations), loaded once per request and shared
 * by the widgets that need it. Widgets load in parallel; each has its own time limit and error, so one slow or broken
 * source never blocks the page. A team member sees only widgets whose pages their role may open.
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { teamMemberMay } from "../plugins/team-management-adapter";
import { ASSIGNEE_NAME_SQL } from "../tasks/service";
import { addDays, todayIn, zonedToUtc } from "../utils/zoned-time";
import { available, defaultLayout, normalizeLayout, WIDGET_IDS, WIDGETS, type WidgetId } from "@shared/dashboard-widgets";
import type { Briefing } from "@shared/briefing";

export interface Viewer { userId: string; memberId: string | null; permissions: unknown | null }

/** The API a widget reads, for team-member permissions (the same rule as the page it links to). */
const WIDGET_API: Record<WidgetId, string | null> = {
  attention: null, // filtered item by item by the attention list itself
  pipeline: "/api/crm/leads", campaigns: "/api/messaging-campaigns", appointments: "/api/flow-automation/appointments",
  conversations: "/api/conversations", ai_employees: "/api/ai-employees", tasks: "/api/tasks", approvals: "/api/approvals",
  arrivals: "/api/holiday-homes/operations", cleaning: "/api/holiday-homes/operations", issues: "/api/holiday-homes/tickets",
  quotes: "/api/holiday-homes/tickets", expenses: "/api/finance/approvals", calls: "/api/calls",
};

const WIDGET_TIMEOUT_MS = Number(process.env.DASHBOARD_WIDGET_TIMEOUT_MS) || 4_000;

async function enabledModules(userId: string): Promise<Set<string>> {
  const { getModuleStates } = await import("../services/workspace");
  const states = await getModuleStates(userId);
  return new Set(Object.values(states).filter((s: any) => s.enabled).map((s: any) => s.id as string));
}

const mayOpen = (viewer: Viewer, id: WidgetId) => !viewer.permissions || !WIDGET_API[id] || teamMemberMay("GET", WIDGET_API[id]!, viewer.permissions);

/** The widgets this person may use (module on, role allowed), and the modules that are on. */
async function usable(viewer: Viewer): Promise<{ ids: WidgetId[]; enabled: Set<string> }> {
  const enabled = await enabledModules(viewer.userId);
  return { ids: WIDGET_IDS.filter((id) => available(id, enabled) && mayOpen(viewer, id)), enabled };
}

const memberKey = (viewer: Viewer) => viewer.memberId ?? "owner";

/** The person's layout: saved, else the default for the workspace's industry (only widgets they can use). */
export async function getLayout(viewer: Viewer) {
  const { getWorkspaceSettings } = await import("../services/workspace");
  const [{ rows }, { ids, enabled }, settings] = await Promise.all([
    utcQuery(pool, `SELECT widgets FROM dashboard_layouts WHERE user_id = $1 AND member_key = $2`, [viewer.userId, memberKey(viewer)]),
    usable(viewer),
    getWorkspaceSettings(viewer.userId),
  ]);
  const industry = settings.industry ?? null;
  const allowed = new Set(ids);
  // A saved layout loses widgets whose module was switched off since (they come back when it is on again).
  let saved: WidgetId[] | null = null;
  try { saved = rows[0] ? normalizeLayout(rows[0].widgets).filter((w) => allowed.has(w)) : null; } catch { saved = null; }
  return {
    widgets: saved ?? defaultLayout(industry, enabled).filter((w) => allowed.has(w)),
    custom: saved !== null,
    industry,
    available: ids.map((id) => ({ id, ...WIDGETS[id] })),
  };
}

export async function saveLayout(viewer: Viewer, raw: unknown) {
  const allowed = new Set((await usable(viewer)).ids);
  const widgets = normalizeLayout(raw).filter((w) => allowed.has(w));
  await utcQuery(pool,
    `INSERT INTO dashboard_layouts (user_id, member_key, widgets) VALUES ($1, $2, $3::jsonb)
     ON CONFLICT (user_id, member_key) DO UPDATE SET widgets = EXCLUDED.widgets, updated_at = now()`,
    [viewer.userId, memberKey(viewer), JSON.stringify(widgets)]);
  return getLayout(viewer);
}

/** Back to the industry's default layout. */
export async function resetLayout(viewer: Viewer) {
  await utcQuery(pool, `DELETE FROM dashboard_layouts WHERE user_id = $1 AND member_key = $2`, [viewer.userId, memberKey(viewer)]);
  return getLayout(viewer);
}

// ── Data ─────────────────────────────────────────────────────────────────────────────

/** Sources shared by several widgets, each loaded at most once per request. */
function sources(viewer: Viewer) {
  const memo = new Map<string, Promise<any>>();
  const once = <T>(key: string, fn: () => Promise<T>): Promise<T> => {
    if (!memo.has(key)) memo.set(key, fn());
    return memo.get(key)!;
  };
  return {
    zone: () => once("zone", async () => {
      const { getWorkspaceSettings } = await import("../services/workspace");
      return (await getWorkspaceSettings(viewer.userId)).timezone || "UTC";
    }),
    briefing: () => once<Briefing>("briefing", async () => (await import("./briefing")).briefing(viewer.userId)),
    attention: () => once("attention", async () => (await import("./attention")).attentionList(viewer.userId, { permissions: viewer.permissions })),
  };
}
type Sources = ReturnType<typeof sources>;

const top = <T>(list: T[], n = 5) => list.slice(0, n);

const LOADERS: Record<WidgetId, (v: Viewer, s: Sources) => Promise<unknown>> = {
  attention: async (_v, s) => {
    const a: any = await s.attention();
    return { total: a.total, critical: a.critical, counts: a.counts, items: top(a.items, 6).map((i: any) => ({ title: i.title, detail: i.detail, link: i.link, severity: i.severity, kind: i.kind })) };
  },

  pipeline: async (v) => {
    const { listPipelines, stageKey } = await import("../pipelines/service");
    const pipelines = await listPipelines(v.userId);
    const def = pipelines.find((p) => p.isDefault);
    const [{ rows }, { rows: totals }] = await Promise.all([
      utcQuery(pool,
        `SELECT coalesce(pipeline_id, $2) AS pipeline_id, stage_id, stage, count(*)::int AS n FROM leads WHERE user_id = $1 GROUP BY 1, 2, 3`,
        [v.userId, def?.id ?? null]),
      utcQuery(pool,
        `SELECT count(*) FILTER (WHERE created_at >= (now() AT TIME ZONE 'UTC') - interval '7 days')::int AS new_leads,
                count(*) FILTER (WHERE created_at >= (now() AT TIME ZONE 'UTC') - interval '1 day')::int AS today
         FROM leads WHERE user_id = $1`, [v.userId]),
    ]);
    type Stage = { id: string; name: string; color: string };
    const out = pipelines.map((p) => {
      const stages = p.stages as Stage[];
      const counts = new Map<string, number>(stages.map((s) => [s.id, 0]));
      let total = 0;
      for (const r of rows.filter((x: any) => x.pipeline_id === p.id)) {
        // A lead sits in the stage it points to, else (older leads) the stage whose key matches, else the first stage.
        const stage = stages.find((s) => s.id === r.stage_id) ?? stages.find((s) => stageKey(s.name) === r.stage) ?? stages[0];
        if (stage) counts.set(stage.id, (counts.get(stage.id) ?? 0) + r.n);
        total += r.n;
      }
      return { id: p.id, name: p.name, isDefault: p.isDefault, total, stages: stages.map((s) => ({ id: s.id, name: s.name, color: s.color, count: counts.get(s.id) ?? 0 })) };
    });
    // The pipelines with leads first; at most 4.
    out.sort((a, b) => Number(b.total > 0) - Number(a.total > 0) || Number(b.isDefault) - Number(a.isDefault));
    return { pipelines: out.slice(0, 4), newLeads7d: totals[0]?.new_leads ?? 0, newLeadsToday: totals[0]?.today ?? 0 };
  },

  campaigns: async (v, s) => {
    const zone = await s.zone();
    const today = todayIn(zone);
    const since = zonedToUtc(addDays(today, -6), "00:00", zone);
    const [{ rows: status }, { rows: recent }, calling] = await Promise.all([
      utcQuery(pool, `SELECT status, count(*)::int AS n FROM messaging_campaigns WHERE user_id = $1 GROUP BY status`, [v.userId]),
      utcQuery(pool,
        `SELECT c.id, c.name, c.status, c.enrolled,
                (SELECT count(*) FROM campaign_replies r WHERE r.user_id = c.user_id AND r.automation_id = c.automation_id AND NOT coalesce(r.auto_reply, false))::int AS replies,
                (SELECT count(*) FROM message_events e WHERE e.user_id = c.user_id AND e.automation_id = c.automation_id AND e.type IN ('opened', 'clicked'))::int AS engaged
         FROM messaging_campaigns c WHERE c.user_id = $1 AND c.status <> 'draft' ORDER BY coalesce(c.launched_at, c.created_at) DESC LIMIT 4`, [v.userId]),
      import("./briefing").then((m) => m.campaignPerformance(v.userId, { from: addDays(today, -6), to: today }, zone)).catch(() => null),
    ]);
    const by = Object.fromEntries(status.map((r: any) => [r.status, r.n]));
    return {
      messaging: {
        running: (by.running ?? 0) + (by.scheduled ?? 0), awaitingApproval: by.pending_approval ?? 0, drafts: by.draft ?? 0, finished: by.completed ?? 0,
        recent: recent.map((r: any) => ({ id: r.id, name: r.name, status: r.status, enrolled: r.enrolled ?? 0, replies: r.replies, engaged: r.engaged, link: `/app/messaging-campaigns/${r.id}` })),
      },
      calling: calling && calling.totals.calls > 0 ? { ...calling.totals, since: since.toISOString() } : null,
    };
  },

  appointments: async (v, s) => {
    const zone = await s.zone();
    const today = todayIn(zone);
    const { rows } = await utcQuery(pool,
      `SELECT id, contact_name, service_name, status, to_char(appointment_date, 'YYYY-MM-DD') AS date, to_char(appointment_time, 'HH24:MI') AS time
       FROM appointments WHERE user_id = $1 AND appointment_date >= $2::date AND appointment_date <= $3::date
         AND coalesce(status, '') NOT IN ('cancelled', 'canceled')
       ORDER BY appointment_date, appointment_time LIMIT 200`, [v.userId, today, addDays(today, 7)]);
    return {
      today: rows.filter((r: any) => r.date === today).length, next7: rows.length,
      upcoming: top(rows, 6).map((r: any) => ({ id: r.id, date: r.date, time: r.time, name: r.contact_name, service: r.service_name, status: r.status })),
    };
  },

  conversations: async (v) => {
    const { countsByStatus } = await import("../services/conversations");
    const c = await countsByStatus(v.userId);
    const sum = (k: "count" | "unread") => Object.values(c).reduce((a, x) => a + x[k], 0);
    return { waitingStaff: c.waiting_staff?.count ?? 0, waitingCustomer: c.waiting_customer?.count ?? 0, open: sum("count"), unread: sum("unread") };
  },

  ai_employees: async (v, s) => {
    const zone = await s.zone();
    const today = todayIn(zone);
    const { performance } = await import("../agent-performance/service");
    const p: any = await performance(v.userId, { from: addDays(today, -6), to: today });
    const employees = (p.employees as any[]).map((e) => ({ id: e.id, name: e.name, role: e.role, status: e.status, conversations: e.kpis.conversations, qualified: e.kpis.qualified, appointments: e.kpis.appointments }));
    employees.sort((a, b) => b.conversations - a.conversations);
    return { totals: { conversations: p.totals.conversations, qualified: p.totals.qualified, appointments: p.totals.appointments }, employees: top(employees, 5), count: employees.length };
  },

  tasks: async (v, s) => {
    const zone = await s.zone();
    const today = todayIn(zone);
    const start = zonedToUtc(today, "00:00", zone), end = zonedToUtc(addDays(today, 1), "00:00", zone);
    const { rows } = await utcQuery(pool,
      `SELECT t.id, t.number, t.title, t.status, t.due_at, ${ASSIGNEE_NAME_SQL} AS assignee,
              (t.due_at < (now() AT TIME ZONE 'UTC')) AS overdue
       FROM tasks t WHERE t.user_id = $1 AND t.status IN ('pending', 'accepted', 'in_progress', 'delayed', 'blocked') AND t.due_at < $2::timestamptz::timestamp
       ORDER BY t.due_at LIMIT 200`, [v.userId, end]);
    return {
      overdue: rows.filter((r: any) => r.overdue).length,
      dueToday: rows.filter((r: any) => new Date(r.due_at) >= start).length,
      items: top(rows, 6).map((r: any) => ({ id: r.id, number: r.number, title: r.title, status: r.status, dueAt: r.due_at, assignee: r.assignee, overdue: r.overdue, link: `/app/tasks/${r.id}` })),
    };
  },

  approvals: async (_v, s) => {
    const [b, a] = await Promise.all([s.briefing(), s.attention() as Promise<any>]);
    const items = (a.items as any[]).filter((i) => i.kind === "approval" || i.kind === "quote_approval");
    return { pending: b.work.pendingApprovals, expensesToApprove: b.work.expensesToApprove, items: top(items, 5).map((i) => ({ title: i.title, detail: i.detail, link: i.link })) };
  },

  arrivals: async (_v, s) => {
    const b = await s.briefing();
    return { date: b.date, checkIns: b.holidayHomes?.checkIns ?? [], checkOuts: b.holidayHomes?.checkOuts ?? [] };
  },

  cleaning: async (_v, s) => {
    const b = await s.briefing();
    const tasks = b.holidayHomes?.cleaning ?? [];
    return {
      total: tasks.length, done: tasks.filter((t) => t.status === "completed").length, unassigned: b.holidayHomes?.unassignedCleaning ?? 0,
      tasks: top(tasks, 8),
    };
  },

  issues: async (_v, s) => {
    const b = await s.briefing();
    const h = b.holidayHomes;
    return { open: h?.openIssues ?? 0, emergencies: h?.emergencies ?? 0, newIssues: top(h?.newIssues ?? [], 5), maintenanceToday: top(h?.maintenanceToday ?? [], 5) };
  },

  quotes: async (v, s) => {
    const [b, { rows }] = await Promise.all([
      s.briefing(),
      utcQuery(pool,
        `SELECT t.id, t.number, t.title,
                (SELECT count(*) FROM maintenance_supplier_requests q WHERE q.round_id = r.id)::int AS asked,
                (SELECT count(*) FROM maintenance_supplier_requests q WHERE q.round_id = r.id AND q.status = 'quoted')::int AS quoted
         FROM maintenance_quote_rounds r JOIN maintenance_tickets t ON t.id = r.ticket_id
         WHERE r.user_id = $1 AND r.status = 'open' ORDER BY r.created_at DESC LIMIT 5`, [v.userId]).catch(() => ({ rows: [] as any[] })),
    ]);
    return {
      roundsOpen: b.holidayHomes?.quoteRoundsOpen ?? rows.length,
      rounds: rows.map((r: any) => ({ id: r.id, number: r.number, title: r.title, asked: r.asked, quoted: r.quoted, link: `/app/maintenance/${r.id}` })),
    };
  },

  expenses: async (_v, s) => {
    const b = await s.briefing();
    return { toApprove: b.work.expensesToApprove, yesterday: b.work.expensesYesterday, financeFlagsOpen: b.work.financeFlagsOpen };
  },

  calls: async (v, s) => {
    const zone = await s.zone();
    const today = todayIn(zone);
    const { campaignPerformance } = await import("./briefing");
    const p: any = await campaignPerformance(v.userId, { from: addDays(today, -6), to: today }, zone);
    return { totals: p.totals, campaigns: top((p.campaigns as any[]).filter((c) => c.calls > 0), 4).map((c) => ({ id: c.campaignId, name: c.name, calls: c.calls, connected: c.connected, interested: c.interested, appointments: c.appointments })) };
  },
};

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("timeout")), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

/** The data of the asked widgets (only those this person may use), loaded in parallel. */
export async function widgetData(viewer: Viewer, ids: string[]) {
  const started = Date.now();
  const allowed = new Set((await usable(viewer)).ids);
  const wanted = [...new Set(ids)].filter((id): id is WidgetId => allowed.has(id as WidgetId));
  const s = sources(viewer);
  const entries = await Promise.all(wanted.map(async (id) => {
    try {
      return [id, { data: await withTimeout(LOADERS[id](viewer, s), WIDGET_TIMEOUT_MS) }] as const;
    } catch (e: any) {
      if (e?.message !== "timeout") console.error(`[Dashboard] widget ${id}:`, e?.message ?? e);
      return [id, { error: e?.message === "timeout" ? "Taking too long, try again" : "Couldn't load" }] as const;
    }
  }));
  return { widgets: Object.fromEntries(entries), ms: Date.now() - started };
}
