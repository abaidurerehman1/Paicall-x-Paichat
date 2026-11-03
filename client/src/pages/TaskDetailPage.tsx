/**
 * OPS-01: /app/tasks/:id — one task: move it on (accept, start, complete, delay / block / cancel
 * with a reason), who does it and by when (with suggestions: skill, area, availability — OPS-02),
 * what it is about, its checklist, files, comments, how it was sent to field staff on WhatsApp /
 * SMS and their replies (OPS-03), and the full history (every change with its time and who made it).
 */
import { useRef, useState } from "react";
import { Link, useRoute } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CheckCheck, ChevronLeft, ListChecks, Download, Loader2, MapPin, Paperclip, Plus, Send, Sparkles, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { PageHeader } from "@/components/layout/PageHeader";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import { FILE_TYPES, MAX_FILE_MB } from "@shared/files";
import { TASK_PRIORITIES, TASK_PRIORITY_LABEL, TASK_SOURCE_LABEL, TASK_TYPES, TASK_TYPE_LABEL, taskActionLabel, type TaskStatus } from "@shared/tasks";
import {
  TASKS, assigneeKey, fromLocalInput, openTaskFile, parseAssigneeKey, personLabel, refreshTasks, toLocalInput, uploadTaskFile, when, type Dispatch, type TaskDetail,
} from "@/components/tasks/api";
import { STAFF, type Suggestions } from "@/components/staff/api";
import { isOpen } from "@shared/tasks";
import { PriorityBadge, StatusChangeDialog, TaskStatusBadge, useAssignees } from "@/components/tasks/TaskParts";

const NONE = "__none";
const ACTOR_KIND: Record<string, string> = { system: "automatic", ai: "AI", automation: "automation", team_member: "team", staff: "field staff", user: "owner" };
const DELIVERY: Record<string, string> = { sent: "Sent", delivered: "Delivered", read: "Read", failed: "Failed", received: "Received" };

/** OPS-02: who suits this task, with why; one tap assigns. */
function SuggestionsCard({ taskId, onAssign, current }: { taskId: string; onAssign: (a: { type: string; id: string }) => void; current: string }) {
  const { data, isLoading } = useQuery<{ data: Suggestions }>({ queryKey: [`${STAFF}/suggestions?taskId=${taskId}`], refetchOnMount: "always" });
  const top = (data?.data.suggestions ?? []).filter((s) => s.type === "staff").slice(0, 4);
  return (
    <Card className="space-y-3 p-4" data-testid="assign-suggestions">
      <h2 className="flex items-center gap-2 font-semibold"><Sparkles className="h-4 w-4" />Suggested</h2>
      {isLoading ? <Loader2 className="h-4 w-4 text-muted-foreground" /> : !top.length ? (
        <p className="text-sm text-muted-foreground">No field staff yet. <Link href="/app/staff" className="underline">Add staff</Link></p>
      ) : (
        <ul className="space-y-2">
          {top.map((s, i) => (
            <li key={s.id} className="rounded-md border p-2 text-sm" data-testid={`suggestion-${i}`}>
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium">{s.name}</span>
                {assigneeKey(s) === current ? <Badge variant="secondary">Assigned</Badge>
                  : <Button size="sm" variant="outline" className="h-7" onClick={() => onAssign({ type: s.type, id: s.id })} data-testid={`button-assign-suggestion-${i}`}>Assign</Button>}
              </div>
              <div className="mt-1 flex flex-wrap gap-1 text-xs">
                <Badge variant={s.reasons.skillOk ? "outline" : "destructive"}>{s.reasons.skill}</Badge>
                {s.reasons.area && <Badge variant={s.reasons.areaOk ? "outline" : "destructive"}>{s.reasons.area}</Badge>}
                <Badge variant={s.reasons.available ? "outline" : "destructive"}>{s.reasons.availability}</Badge>
                {s.reasons.tasksThatDay > 0 && <Badge variant="outline">{s.reasons.tasksThatDay} task(s) that day</Badge>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** OPS-03: how the task reached field staff, delivery / read, confirmation; send again. */
function DispatchCard({ taskId, dispatch, canSend }: { taskId: string; dispatch: Dispatch | null; canSend: boolean }) {
  const { toast } = useToast();
  const send = useMutation({
    mutationFn: async () => (await apiRequest("POST", `${TASKS}/${taskId}/dispatch`)).json(),
    onSuccess: () => { refreshTasks(); toast({ title: "Sent again" }); },
    onError: (e) => toast({ title: "Not sent", description: errText(e), variant: "destructive" }),
  });
  return (
    <Card className="space-y-2 p-4" data-testid="task-dispatch">
      <h2 className="flex items-center gap-2 font-semibold"><Send className="h-4 w-4" />Sent to staff</h2>
      {!dispatch ? <p className="text-sm text-muted-foreground">Not sent yet.</p> : (
        <div className="space-y-1 text-sm">
          <div>{dispatch.staffName} · {dispatch.channel === "sms" ? "SMS" : "WhatsApp"} {dispatch.to}</div>
          {dispatch.status === "failed" ? <div className="text-destructive" data-testid="dispatch-error">Not sent: {dispatch.error}</div> : (
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              {dispatch.delivery && <span className="inline-flex items-center gap-1" data-testid="dispatch-delivery"><CheckCheck className="h-3.5 w-3.5" />{DELIVERY[dispatch.delivery] ?? dispatch.delivery}</span>}
              {dispatch.sentAt && <span>sent {when(dispatch.sentAt)}</span>}
              {dispatch.confirmedAt ? <span>· confirmed {when(dispatch.confirmedAt)}</span> : dispatch.status === "sent" && <span>· not confirmed yet</span>}
              {dispatch.remindedAt && <span>· reminded</span>}
            </div>
          )}
        </div>
      )}
      {canSend && (
        <Button size="sm" variant="outline" onClick={() => send.mutate()} disabled={send.isPending} data-testid="button-send-again">
          {send.isPending && <Loader2 className="mr-1 h-4 w-4" />}{dispatch ? "Send again" : "Send"}
        </Button>
      )}
    </Card>
  );
}

export default function TaskDetailPage() {
  const [, params] = useRoute("/app/tasks/:id");
  const id = params?.id ?? "";
  const { toast } = useToast();
  const people = useAssignees();
  const fileInput = useRef<HTMLInputElement>(null);
  const [moving, setMoving] = useState<TaskStatus | null>(null);
  const [comment, setComment] = useState("");
  const [newItem, setNewItem] = useState("");
  const [due, setDue] = useState<string | null>(null);
  // Staff replies (WhatsApp / SMS / their link) and the send result arrive at any time: keep the page fresh.
  const { data, isLoading, error } = useQuery<{ data: TaskDetail }>({ queryKey: [`${TASKS}/${id}`], enabled: Boolean(id), refetchOnMount: "always", refetchInterval: 10_000 });

  const fail = (title: string) => (e: unknown) => toast({ title, description: errText(e), variant: "destructive" });
  const patch = useMutation({
    mutationFn: async (body: Record<string, unknown>) => (await apiRequest("PATCH", `${TASKS}/${id}`, body)).json(),
    onSuccess: () => { refreshTasks(); setDue(null); toast({ title: "Saved" }); },
    onError: fail("Not saved"),
  });
  const addComment = useMutation({
    mutationFn: async () => (await apiRequest("POST", `${TASKS}/${id}/comments`, { text: comment.trim() })).json(),
    onSuccess: () => { refreshTasks(); setComment(""); },
    onError: fail("Not added"),
  });
  const tick = useMutation({
    mutationFn: async ({ itemId, done }: { itemId: string; done: boolean }) => (await apiRequest("PATCH", `${TASKS}/${id}/checklist/${itemId}`, { done })).json(),
    onSuccess: () => refreshTasks(),
    onError: fail("Not changed"),
  });
  const addItem = useMutation({
    mutationFn: async () => (await apiRequest("POST", `${TASKS}/${id}/checklist`, { text: newItem.trim() })).json(),
    onSuccess: () => { refreshTasks(); setNewItem(""); },
    onError: fail("Not added"),
  });
  const removeItem = useMutation({
    mutationFn: async (itemId: string) => (await apiRequest("DELETE", `${TASKS}/${id}/checklist/${itemId}`)).json(),
    onSuccess: () => refreshTasks(),
    onError: fail("Not removed"),
  });
  const upload = useMutation({
    mutationFn: (file: File) => uploadTaskFile(id, file),
    onSuccess: () => { refreshTasks(); toast({ title: "File attached" }); },
    onError: fail("Not attached"),
  });
  const removeFile = useMutation({
    mutationFn: async (fileId: string) => (await apiRequest("DELETE", `${TASKS}/${id}/attachments/${fileId}`)).json(),
    onSuccess: () => refreshTasks(),
    onError: fail("Not removed"),
  });

  if (isLoading) return <Loader2 className="h-6 w-6 text-muted-foreground" />;
  if (error || !data) return <p className="text-sm text-muted-foreground">This task was not found. <Link href="/app/tasks" className="underline">Back to tasks</Link></p>;
  const { task: t, history, nextStatuses, dispatch, timeEntries } = data.data;
  const minutesOnSite = timeEntries.reduce((s, e) => s + (e.minutes ?? 0), 0);
  const done = t.checklist.filter((i) => i.done).length;

  const links: Array<[string, React.ReactNode]> = [
    ...(t.propertyId ? [["Property", <Link key="p" href={`/app/properties/${t.propertyId}`} className="underline">{t.propertyName}</Link>] as [string, React.ReactNode]] : []),
    ...(t.reservation ? [["Booking", `${t.reservation.guestName ?? "Guest"} · ${t.reservation.checkIn} → ${t.reservation.checkOut}`] as [string, React.ReactNode]] : []),
    ...(t.ticketId ? [["Ticket", <Link key="t" href={`/app/maintenance/${t.ticketId}`} className="underline">#{t.ticketNumber}</Link>] as [string, React.ReactNode]] : []),
    ...(t.contactId ? [["Contact", <Link key="c" href={`/app/contacts/${t.contactId}`} className="underline">{t.contactName ?? "Contact"}</Link>] as [string, React.ReactNode]] : []),
    ...(t.campaignId ? [["Campaign", <Link key="cp" href={`/app/campaigns/${t.campaignId}`} className="underline">{t.campaignName ?? "Campaign"}</Link>] as [string, React.ReactNode]] : []),
  ];

  return (
    <div className="space-y-6">
      <Link href="/app/tasks" className="inline-flex items-center text-sm text-muted-foreground hover:text-foreground"><ChevronLeft className="h-4 w-4" />Tasks</Link>
      <PageHeader
        icon={ListChecks}
        title={`#${t.number} ${t.title}`}
        description={<span className="flex flex-wrap items-center gap-2"><TaskStatusBadge task={t} /><PriorityBadge priority={t.priority} /><span>{TASK_TYPE_LABEL[t.type]} · {TASK_SOURCE_LABEL[t.source]}</span></span>}
        actions={
          <div className="flex flex-wrap gap-2">
            {nextStatuses.map((s) => (
              <Button key={s} variant={s === "completed" || s === "in_progress" || s === "accepted" ? "default" : "outline"} onClick={() => setMoving(s)} data-testid={`button-task-${s}`}>
                {taskActionLabel(t.status, s)}
              </Button>
            ))}
          </div>
        }
      />
      {(t.status === "delayed" || t.status === "blocked" || t.status === "cancelled") && t.statusReason && (
        <Card className="border-destructive/40 bg-destructive/5 p-3 text-sm" data-testid="task-status-reason">Reason: {t.statusReason}</Card>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card className="space-y-4 p-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>Assigned to</Label>
                <Select value={assigneeKey(t.assignee) || NONE} onValueChange={(v) => patch.mutate({ assignee: v === NONE ? null : parseAssigneeKey(v) })}>
                  <SelectTrigger data-testid="select-detail-assignee"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>Nobody</SelectItem>
                    {people.map((p) => <SelectItem key={assigneeKey(p)} value={assigneeKey(p)}>{personLabel(p)}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Due</Label>
                <div className="flex gap-2">
                  <Input type="datetime-local" value={due ?? toLocalInput(t.dueAt)} onChange={(e) => setDue(e.target.value)} data-testid="input-detail-due" />
                  {due !== null && <Button variant="outline" onClick={() => patch.mutate({ dueAt: fromLocalInput(due) })} data-testid="button-save-due">Save</Button>}
                </div>
              </div>
              <div className="space-y-1.5">
                <Label>Priority</Label>
                <Select value={t.priority} onValueChange={(v) => patch.mutate({ priority: v })}>
                  <SelectTrigger data-testid="select-detail-priority"><SelectValue /></SelectTrigger>
                  <SelectContent>{TASK_PRIORITIES.map((p) => <SelectItem key={p} value={p}>{TASK_PRIORITY_LABEL[p]}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Type</Label>
                <Select value={t.type} onValueChange={(v) => patch.mutate({ type: v })}>
                  <SelectTrigger data-testid="select-detail-type"><SelectValue /></SelectTrigger>
                  <SelectContent>{TASK_TYPES.map((x) => <SelectItem key={x} value={x}>{TASK_TYPE_LABEL[x]}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            </div>
            {t.description && <p className="whitespace-pre-wrap text-sm" data-testid="task-description">{t.description}</p>}
            {(links.length > 0 || t.location) && (
              <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2" data-testid="task-links">
                {links.map(([k, v]) => <div key={k} className="flex gap-2"><dt className="w-20 shrink-0 text-muted-foreground">{k}</dt><dd>{v}</dd></div>)}
                {t.location && <div className="flex gap-2 sm:col-span-2"><dt className="w-20 shrink-0 text-muted-foreground">Where</dt><dd className="inline-flex items-center gap-1"><MapPin className="h-3.5 w-3.5" />{t.location}</dd></div>}
              </dl>
            )}
            {t.deadlineAt && (
              <p className="text-sm" data-testid="task-deadline"><span className="text-muted-foreground">Hard deadline: </span>{t.deadlineLabel ?? "Deadline"} {when(t.deadlineAt)}
                <span className="text-xs text-muted-foreground"> — priority rises as it nears; you are alerted if it is not finished in time</span></p>
            )}
            <p className="text-xs text-muted-foreground">
              Created {when(t.createdAt)}{t.startedAt ? ` · started ${when(t.startedAt)}` : ""}{t.completedAt ? ` · completed ${when(t.completedAt)}` : ""}
            </p>
          </Card>

          <Card className="space-y-3 p-4">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold">Checklist</h2>
              {t.checklist.length > 0 && <Badge variant="outline" data-testid="checklist-progress">{done}/{t.checklist.length} done</Badge>}
            </div>
            <ul className="space-y-2" data-testid="task-checklist">
              {t.checklist.map((i) => (
                <li key={i.id} className="flex items-start gap-2 text-sm">
                  <Checkbox checked={i.done} onCheckedChange={(v) => tick.mutate({ itemId: i.id, done: v === true })} className="mt-0.5" data-testid={`check-${i.id}`} aria-label={i.text} />
                  <span className="flex-1">
                    <span className={i.done ? "text-muted-foreground line-through" : ""}>{i.text}</span>
                    {i.done && i.doneBy && <span className="ml-1 text-xs text-muted-foreground">({i.doneBy})</span>}
                  </span>
                  <button type="button" onClick={() => removeItem.mutate(i.id)} className="text-muted-foreground hover:text-foreground" aria-label={`Remove ${i.text}`}><Trash2 className="h-3.5 w-3.5" /></button>
                </li>
              ))}
            </ul>
            <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (newItem.trim()) addItem.mutate(); }}>
              <Input value={newItem} onChange={(e) => setNewItem(e.target.value)} placeholder="Add an item" data-testid="input-checklist-item" />
              <Button type="submit" variant="outline" disabled={!newItem.trim() || addItem.isPending}><Plus className="h-4 w-4" /></Button>
            </form>
          </Card>

          <Card className="space-y-3 p-4">
            <h2 className="font-semibold">History and comments</h2>
            <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); if (comment.trim()) addComment.mutate(); }}>
              <Textarea rows={2} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Add a comment" data-testid="input-task-comment" />
              <div className="flex justify-end"><Button type="submit" variant="outline" disabled={!comment.trim() || addComment.isPending} data-testid="button-add-comment">Comment</Button></div>
            </form>
            <ol className="space-y-3" data-testid="task-history">
              {history.map((h) => (
                <li key={h.id} className={`border-l-2 pl-3 text-sm ${h.kind === "comment" ? "border-primary" : h.kind === "staff_reply" ? "border-emerald-500 bg-emerald-500/5" : h.kind === "escalation" ? "border-amber-500 bg-amber-500/5" : "border-muted"}`} data-testid={`history-${h.kind}`}>
                  <div className="text-xs text-muted-foreground">{when(h.createdAt)} · {h.actorLabel ?? h.actorType}{h.actorType !== "user" ? ` (${ACTOR_KIND[h.actorType] ?? h.actorType})` : ""}</div>
                  <div className="whitespace-pre-wrap">{h.message}</div>
                </li>
              ))}
            </ol>
          </Card>
        </div>

        <div className="space-y-6">
          {t.assignee?.type === "staff" && <DispatchCard taskId={t.id} dispatch={dispatch} canSend={isOpen(t.status)} />}
          {timeEntries.length > 0 && (
            <Card className="space-y-2 p-4" data-testid="task-time">
              <h2 className="font-semibold">Time on site</h2>
              <ul className="space-y-1 text-sm">
                {timeEntries.map((e) => (
                  <li key={e.id} data-testid="time-entry">
                    {e.staffName}: in {when(e.clockInAt)}{e.clockOutAt ? ` · out ${when(e.clockOutAt)} · ${e.minutes} min` : " · still on site"}
                    {e.inLocation && <a className="ml-1 text-xs underline" target="_blank" rel="noreferrer" href={`https://www.google.com/maps?q=${e.inLocation.latitude},${e.inLocation.longitude}`}>where</a>}
                  </li>
                ))}
              </ul>
              {minutesOnSite > 0 && <p className="text-xs text-muted-foreground">Total {minutesOnSite >= 60 ? `${Math.floor(minutesOnSite / 60)} h ` : ""}{minutesOnSite % 60} min</p>}
            </Card>
          )}
          {isOpen(t.status) && <SuggestionsCard taskId={t.id} current={assigneeKey(t.assignee)} onAssign={(a) => patch.mutate({ assignee: a })} />}
          <Card className="space-y-3 p-4">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold">Files</h2>
              <Button size="sm" variant="outline" onClick={() => fileInput.current?.click()} disabled={upload.isPending} data-testid="button-task-attach">
                {upload.isPending ? <Loader2 className="mr-1 h-4 w-4" /> : <Paperclip className="mr-1 h-4 w-4" />}Attach
              </Button>
              <input ref={fileInput} type="file" className="hidden" accept={Object.keys(FILE_TYPES).join(",")} data-testid="input-task-file"
                onChange={(e) => { const file = e.target.files?.[0]; if (file) upload.mutate(file); e.target.value = ""; }} />
            </div>
            <p className="text-xs text-muted-foreground">Photos of the finished work, delivery notes: PDF, JPEG, PNG or WebP, up to {MAX_FILE_MB} MB.</p>
            {!t.attachments.length ? <p className="text-sm text-muted-foreground">No files.</p> : (
              <ul className="space-y-2" data-testid="task-files">
                {t.attachments.map((a) => (
                  <li key={a.id} className="flex items-center gap-2 text-sm">
                    <button type="button" className="flex min-w-0 flex-1 items-center gap-1 text-left hover:underline" data-testid={`task-file-${a.id}`}
                      onClick={() => openTaskFile(t.id, a.id).catch(fail("Not opened"))}>
                      <Download className="h-4 w-4 shrink-0" /><span className="truncate">{a.name}</span>
                    </button>
                    <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => removeFile.mutate(a.id)} aria-label={`Remove ${a.name}`}><Trash2 className="h-4 w-4" /></Button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>

      {moving && <StatusChangeDialog task={t} to={moving} onClose={() => setMoving(null)} />}
    </div>
  );
}
