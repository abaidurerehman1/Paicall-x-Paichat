/**
 * OPS-01: building blocks shared by the Tasks pages and every page a task can be linked to —
 * badges, the status change dialog (asks for a reason when one is required), the new-task dialog
 * and the "Tasks" panel shown on properties, tickets, contacts and campaigns.
 */
import { useState } from "react";
import { Link } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import { AlertTriangle, CheckSquare, Loader2, Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import {
  TASK_PRIORITIES, TASK_PRIORITY_LABEL, TASK_STATUS_LABEL, TASK_TYPES, TASK_TYPE_LABEL,
  isOverdue, needsReason, taskActionLabel, type TaskStatus, type TaskType,
} from "@shared/tasks";
import {
  TASKS, assigneeKey, dueText, fromLocalInput, parseAssigneeKey, personLabel, refreshTasks, taskQuery,
  type Person, type Task, type TaskLink, type TaskList,
} from "./api";

const STATUS_TONE: Record<TaskStatus, "default" | "secondary" | "outline" | "destructive"> = {
  pending: "secondary", accepted: "secondary", in_progress: "default", completed: "outline", delayed: "destructive", blocked: "destructive", cancelled: "outline",
};

export function TaskStatusBadge({ task }: { task: Pick<Task, "status" | "dueAt"> }) {
  const late = isOverdue(task);
  return (
    <span className="inline-flex items-center gap-1">
      <Badge variant={STATUS_TONE[task.status]} className="whitespace-nowrap" data-testid={`status-${task.status}`}>{TASK_STATUS_LABEL[task.status]}</Badge>
      {late && <Badge variant="destructive" className="whitespace-nowrap">Overdue</Badge>}
    </span>
  );
}

export function PriorityBadge({ priority }: { priority: Task["priority"] }) {
  if (priority === "normal") return null;
  return <Badge variant={priority === "urgent" ? "destructive" : priority === "high" ? "default" : "outline"} className="whitespace-nowrap">{TASK_PRIORITY_LABEL[priority]}</Badge>;
}

/** Who can be given tasks (owner and team members). */
export function useAssignees() {
  return useQuery<{ data: Person[] }>({ queryKey: [`${TASKS}/assignees`] }).data?.data ?? [];
}

/** Moves a task to `to`; asks for a reason first when the change needs one. */
export function StatusChangeDialog({ task, to, onClose }: { task: Pick<Task, "id" | "number" | "status" | "title">; to: TaskStatus; onClose: () => void }) {
  const { toast } = useToast();
  const [reason, setReason] = useState("");
  const required = needsReason(task.status, to);
  const save = useMutation({
    mutationFn: async () => (await apiRequest("POST", `${TASKS}/${task.id}/status`, { status: to, reason: reason.trim() || null })).json(),
    onSuccess: () => { refreshTasks(); toast({ title: `#${task.number}: ${TASK_STATUS_LABEL[to]}` }); onClose(); },
    onError: (e) => toast({ title: "Not changed", description: errText(e), variant: "destructive" }),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{taskActionLabel(task.status, to)} #{task.number}?</DialogTitle>
          <DialogDescription>{task.title}</DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label>{required ? "Reason (required)" : "Note (optional)"}</Label>
          <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={to === "delayed" ? "e.g. Guest checked out late" : to === "blocked" ? "e.g. No key at the property" : ""} data-testid="input-status-reason" />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Back</Button>
          <Button onClick={() => save.mutate()} disabled={(required && !reason.trim()) || save.isPending} data-testid="button-confirm-task-status">
            {save.isPending && <Loader2 className="mr-2 h-4 w-4" />}{taskActionLabel(task.status, to)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const NONE = "__none";

/** New task. `link` ties it to the page it is made from (property, ticket, contact…). */
export function NewTaskDialog({ link, defaultType = "general", defaultTitle = "", onClose, onCreated }: {
  link?: TaskLink; defaultType?: TaskType; defaultTitle?: string; onClose: () => void; onCreated?: (t: Task) => void;
}) {
  const { toast } = useToast();
  const people = useAssignees();
  const [f, setF] = useState({ title: defaultTitle, type: defaultType as string, priority: "normal", assignee: "", dueAt: "", description: "", checklist: "" });
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }));
  const save = useMutation({
    mutationFn: async () => (await apiRequest("POST", TASKS, {
      ...link, title: f.title.trim(), type: f.type, priority: f.priority, assignee: parseAssigneeKey(f.assignee), dueAt: fromLocalInput(f.dueAt),
      description: f.description.trim() || null, checklist: f.checklist.split("\n").map((s) => s.trim()).filter(Boolean),
    })).json(),
    onSuccess: (r: { data: Task }) => { refreshTasks(); toast({ title: `Task #${r.data.number} added` }); onCreated?.(r.data); onClose(); },
    onError: (e) => toast({ title: "Not added", description: errText(e), variant: "destructive" }),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>New task</DialogTitle>
          <DialogDescription>{link && Object.values(link).some(Boolean) ? "It will show on this page and in Tasks." : "Assign it to someone and give it a due time."}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5 sm:col-span-2">
            <Label>What needs doing</Label>
            <Input value={f.title} onChange={(e) => set("title", e.target.value)} placeholder="e.g. Call back about the quote" data-testid="input-task-title" />
          </div>
          <div className="space-y-1.5">
            <Label>Type</Label>
            <Select value={f.type} onValueChange={(v) => set("type", v)}>
              <SelectTrigger data-testid="select-task-type"><SelectValue /></SelectTrigger>
              <SelectContent>{TASK_TYPES.map((t) => <SelectItem key={t} value={t}>{TASK_TYPE_LABEL[t]}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Priority</Label>
            <Select value={f.priority} onValueChange={(v) => set("priority", v)}>
              <SelectTrigger data-testid="select-task-priority"><SelectValue /></SelectTrigger>
              <SelectContent>{TASK_PRIORITIES.map((p) => <SelectItem key={p} value={p}>{TASK_PRIORITY_LABEL[p]}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Assign to</Label>
            <Select value={f.assignee || NONE} onValueChange={(v) => set("assignee", v === NONE ? "" : v)}>
              <SelectTrigger data-testid="select-task-assignee"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>Nobody yet</SelectItem>
                {people.map((p) => <SelectItem key={assigneeKey(p)} value={assigneeKey(p)}>{personLabel(p)}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Due</Label>
            <Input type="datetime-local" value={f.dueAt} onChange={(e) => set("dueAt", e.target.value)} data-testid="input-task-due" />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Details</Label>
            <Textarea rows={2} value={f.description} onChange={(e) => set("description", e.target.value)} data-testid="input-task-description" />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Checklist (one item per line, optional)</Label>
            <Textarea rows={3} value={f.checklist} onChange={(e) => set("checklist", e.target.value)} data-testid="input-task-checklist" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={() => save.mutate()} disabled={!f.title.trim() || save.isPending} data-testid="button-save-task">
            {save.isPending && <Loader2 className="mr-2 h-4 w-4" />}Add task
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** One line of a task in a list or panel. */
export function TaskLine({ task, showLinks = false }: { task: Task; showLinks?: boolean }) {
  const done = task.checklist.filter((i) => i.done).length;
  return (
    <Link href={`/app/tasks/${task.id}`} className="block rounded-md border p-2 text-sm hover:bg-muted/50" data-testid={`task-line-${task.number}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">#{task.number} {task.title}</span>
        <span className="ml-auto flex items-center gap-1"><PriorityBadge priority={task.priority} /><TaskStatusBadge task={task} /></span>
      </div>
      <div className="mt-1 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
        <span>{TASK_TYPE_LABEL[task.type]}</span>
        <span>{task.assignee?.name ?? "Unassigned"}</span>
        {task.dueAt && <span>Due {dueText(task.dueAt)}</span>}
        {task.deadlineAt && task.status !== "completed" && task.status !== "cancelled" && <span className="font-medium text-foreground">{task.deadlineLabel ?? "Deadline"} {dueText(task.deadlineAt)}</span>}
        {task.checklist.length > 0 && <span className="inline-flex items-center gap-1"><CheckSquare className="h-3 w-3" />{done}/{task.checklist.length}</span>}
        {showLinks && [task.propertyName, task.contactName, task.ticketNumber ? `Ticket #${task.ticketNumber}` : null, task.campaignName].filter(Boolean).map((x) => <span key={x}>{x}</span>)}
        {(task.status === "delayed" || task.status === "blocked") && task.statusReason && <span className="inline-flex items-center gap-1 text-destructive"><AlertTriangle className="h-3 w-3" />{task.statusReason}</span>}
      </div>
    </Link>
  );
}

/** The "Tasks" panel on a property, reservation, ticket, contact or campaign page. */
export function EntityTasks({ link, title = "Tasks", defaultType = "general", defaultTitle = "", description }: {
  link: TaskLink; title?: string; defaultType?: TaskType; defaultTitle?: string; description?: string;
}) {
  const [adding, setAdding] = useState(false);
  const [showDone, setShowDone] = useState(false);
  const { data, isLoading } = useQuery<{ data: TaskList }>({ queryKey: [taskQuery({ ...link, status: showDone ? "all" : "open", limit: "50" })], refetchOnMount: "always" });
  const rows = data?.data.tasks ?? [];
  return (
    <Card className="space-y-3 p-4" data-testid="entity-tasks">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold">{title}</h2>
        <Button size="sm" variant="outline" onClick={() => setAdding(true)} data-testid="button-add-entity-task"><Plus className="mr-1 h-4 w-4" />Add task</Button>
      </div>
      {description && <p className="text-xs text-muted-foreground">{description}</p>}
      {isLoading ? <Loader2 className="h-4 w-4 text-muted-foreground" /> : !rows.length ? (
        <p className="text-sm text-muted-foreground">{showDone ? "No tasks yet." : "No open tasks."}</p>
      ) : (
        <div className="space-y-2">{rows.map((t) => <TaskLine key={t.id} task={t} />)}</div>
      )}
      <button type="button" className="text-xs underline text-muted-foreground" onClick={() => setShowDone((v) => !v)} data-testid="button-toggle-done-tasks">
        {showDone ? "Only open tasks" : "Show finished tasks too"}
      </button>
      {adding && <NewTaskDialog link={link} defaultType={defaultType} defaultTitle={defaultTitle} onClose={() => setAdding(false)} />}
    </Card>
  );
}
