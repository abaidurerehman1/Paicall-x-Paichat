/** OPS-01: client types and helpers for the task engine (rules: shared/tasks.ts). */
import { queryClient } from "@/lib/queryClient";
import { openPrivateFile, uploadPrivateFile, type StoredFile } from "@/lib/private-files";
import type { AssigneeType, ChecklistItem, TaskLinkKey, TaskSource, TaskStatus, TaskType } from "@shared/tasks";

export const TASKS = "/api/tasks";

export type Assignee = { type: AssigneeType; id: string; name: string | null };
export type Person = { type: AssigneeType; id: string; name: string; email: string | null; role?: string | null };

/** "Sam (cleaner)", "Aisha (owner)" — for assignee pickers. */
export const personLabel = (p: Person) => `${p.name}${p.type === "user" ? " (owner)" : p.type === "staff" ? ` (${p.role ?? "field staff"})` : ""}`;

/** OPS-03: the task's latest send to field staff. */
export type Dispatch = {
  id: string; staffName: string; channel: string; to: string; status: string; delivery: string | null; error: string | null;
  sentAt: string | null; confirmedAt: string | null; lastReplyAt: string | null; remindedAt: string | null; escalatedAt: string | null;
};

export type Task = {
  id: string; number: number; type: TaskType; title: string; description: string | null; status: TaskStatus; statusReason: string | null;
  priority: "low" | "normal" | "high" | "urgent"; source: TaskSource; assignee: Assignee | null;
  dueAt: string | null; deadlineAt: string | null; deadlineLabel: string | null; startedAt: string | null; completedAt: string | null;
  propertyId: string | null; propertyName: string | null; reservationId: string | null; reservation: { checkIn: string; checkOut: string; guestName: string | null } | null;
  ticketId: string | null; ticketNumber: number | null; contactId: string | null; contactName: string | null; campaignId: string | null; campaignName: string | null;
  location: string | null; checklist: ChecklistItem[]; attachments: StoredFile[]; createdByType: string; createdAt: string; updatedAt: string;
};

export type TaskEvent = {
  id: string; kind: string; fromStatus: string | null; toStatus: string | null; message: string; data: Record<string, any>;
  actorType: string; actorLabel: string | null; createdAt: string;
};

/** OPS-05: time on site from the staff app. */
export type TimeEntry = { id: string; staffName: string; clockInAt: string; clockOutAt: string | null; minutes: number | null; inLocation: { latitude: number; longitude: number } | null };
export type TaskDetail = { task: Task; history: TaskEvent[]; nextStatuses: TaskStatus[]; dispatch: Dispatch | null; timeEntries: TimeEntry[] };
export type TaskList = { tasks: Task[]; hasMore: boolean };

/** What a task is linked to, when it is made from another page. */
export type TaskLink = Partial<Record<TaskLinkKey, string>>;

export const when = (v: string) => new Date(v).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
export const dueText = (v: string) => new Date(v).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** "2026-11-03T14:30" for a datetime-local input, in the viewer's time zone. */
export function toLocalInput(v: string | null) {
  if (!v) return "";
  const d = new Date(v);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
export const fromLocalInput = (v: string) => (v ? new Date(v).toISOString() : null);

export const assigneeKey = (a: { type: string; id: string } | null) => (a ? `${a.type}:${a.id}` : "");
export function parseAssigneeKey(v: string) {
  if (!v) return null;
  const [type, id] = v.split(":");
  return { type: type as AssigneeType, id };
}

/** Refreshes every task query, and the pages that show tasks (tickets, properties, contacts…). */
export const refreshTasks = () => queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith(TASKS) });

export const uploadTaskFile = (taskId: string, file: File) => uploadPrivateFile(`${TASKS}/${taskId}/attachments`, file);
export const openTaskFile = (taskId: string, fileId: string) => openPrivateFile(`${TASKS}/${taskId}/attachments/${fileId}`);

/** Query string for the task list. */
export function taskQuery(params: Record<string, string | undefined>) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) p.set(k, v);
  return `${TASKS}?${p.toString()}`;
}
