/**
 * OPS-01: the task engine's vocabulary — types, statuses and the allowed changes between them,
 * priorities, and what a task can be linked to. Shared by the server (which enforces it) and the
 * client (which only offers what is allowed).
 *
 *   pending ─▶ accepted ─▶ in progress ─▶ completed
 *      └──────────┴────────────┴──▶ delayed / blocked / cancelled   (a reason is required)
 *   completed / cancelled can be reopened (with a reason).
 */

export const TASK_TYPES = [
  "turnover", "cleaning", "maintenance", "inspection", "delivery", "follow_up", "call", "meeting", "support", "general",
] as const;
export type TaskType = (typeof TASK_TYPES)[number];

export const TASK_TYPE_LABEL: Record<TaskType, string> = {
  turnover: "Turnover clean",
  cleaning: "Cleaning",
  maintenance: "Maintenance",
  inspection: "Inspection",
  delivery: "Delivery",
  follow_up: "Sales follow-up",
  call: "Call",
  meeting: "Meeting",
  support: "Support",
  general: "General",
};

export const TASK_STATUSES = ["pending", "accepted", "in_progress", "completed", "delayed", "blocked", "cancelled"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const TASK_STATUS_LABEL: Record<TaskStatus, string> = {
  pending: "Pending",
  accepted: "Accepted",
  in_progress: "In progress",
  completed: "Completed",
  delayed: "Delayed",
  blocked: "Blocked",
  cancelled: "Cancelled",
};

/** Still to do (counts as open, can be overdue). */
export const OPEN_STATUSES: readonly TaskStatus[] = ["pending", "accepted", "in_progress", "delayed", "blocked"];
export const isOpen = (s: string) => (OPEN_STATUSES as readonly string[]).includes(s);

export const TASK_TRANSITIONS: Record<TaskStatus, readonly TaskStatus[]> = {
  pending: ["accepted", "in_progress", "completed", "delayed", "blocked", "cancelled"],
  accepted: ["pending", "in_progress", "completed", "delayed", "blocked", "cancelled"],
  in_progress: ["completed", "delayed", "blocked", "cancelled"],
  delayed: ["accepted", "in_progress", "completed", "blocked", "cancelled"],
  blocked: ["pending", "in_progress", "cancelled"],
  completed: ["in_progress"],
  cancelled: ["pending"],
};

export function canMoveTask(from: string, to: string): boolean {
  return (TASK_TRANSITIONS[from as TaskStatus] ?? []).includes(to as TaskStatus);
}

/** Moves that must say why: going on hold or being called off, and reopening. */
export function needsReason(from: string, to: string): boolean {
  return to === "delayed" || to === "blocked" || to === "cancelled" || from === "completed" || from === "cancelled";
}

/** Button wording for each target status (the client shows the allowed ones). */
export const TASK_ACTION_LABEL: Record<TaskStatus, string> = {
  pending: "Back to pending",
  accepted: "Accept",
  in_progress: "Start",
  completed: "Complete",
  delayed: "Delay",
  blocked: "Blocked",
  cancelled: "Cancel",
};

/** The button for moving from → to ("Reopen" for a finished task). */
export function taskActionLabel(from: string, to: TaskStatus) {
  return from === "completed" || from === "cancelled" ? "Reopen" : TASK_ACTION_LABEL[to];
}

export const TASK_PRIORITIES = ["low", "normal", "high", "urgent"] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];
export const TASK_PRIORITY_LABEL: Record<TaskPriority, string> = { low: "Low", normal: "Normal", high: "High", urgent: "Urgent" };

/** Who a task is for: the account owner, a team member (logs in) or field staff (OPS-02, no login). */
export const ASSIGNEE_TYPES = ["user", "team_member", "staff"] as const;
export type AssigneeType = (typeof ASSIGNEE_TYPES)[number];

/** Where a task came from. */
export const TASK_SOURCES = ["user", "automation", "ai", "system"] as const;
export type TaskSource = (typeof TASK_SOURCES)[number];
export const TASK_SOURCE_LABEL: Record<TaskSource, string> = { user: "Added by staff", automation: "From an automation", ai: "Added by the AI", system: "Automatic" };

/** What a task can be linked to; each shows the task on its page. */
export const TASK_LINKS = ["propertyId", "reservationId", "ticketId", "contactId", "campaignId"] as const;
export type TaskLinkKey = (typeof TASK_LINKS)[number];

export type ChecklistItem = { id: string; text: string; done: boolean; doneAt?: string | null; doneBy?: string | null };
export const MAX_CHECKLIST_ITEMS = 50;

/** HHO-06: what an inspector checks after a turnover clean (the property is ready only then). */
export const DEFAULT_INSPECTION_CHECKLIST = [
  "Rooms, kitchen and bathrooms clean",
  "Beds made, fresh towels out",
  "Supplies restocked (toilet paper, soap, coffee)",
  "Nothing broken or missing",
  "Windows and doors locked, AC set for arrival",
];

/** Starting checklist of a turnover clean (editable per account in holiday-home settings). */
export const DEFAULT_TURNOVER_CHECKLIST = [
  "Strip beds and put on fresh linen",
  "Clean and restock the bathroom",
  "Clean the kitchen and empty the dishwasher",
  "Take out the rubbish",
  "Restock toiletries and supplies",
  "Check for damage and report it",
] as const;

export function isOverdue(t: { status: string; dueAt: string | Date | null }, now = new Date()) {
  return isOpen(t.status) && t.dueAt != null && new Date(t.dueAt).getTime() < now.getTime();
}
