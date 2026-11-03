/**
 * OPS-01: /app/tasks/:id — one task: move it on (accept, start, complete, delay / block / cancel
 * with a reason), who does it and by when, what it is about, its checklist, files, comments and
 * full history (every change with its time and who made it).
 */
import { useRef, useState } from "react";
import { Link, useRoute } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ChevronLeft, ListChecks, Download, Loader2, MapPin, Paperclip, Plus, Trash2 } from "lucide-react";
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
  TASKS, assigneeKey, fromLocalInput, openTaskFile, parseAssigneeKey, refreshTasks, toLocalInput, uploadTaskFile, when, type TaskDetail,
} from "@/components/tasks/api";
import { PriorityBadge, StatusChangeDialog, TaskStatusBadge, useAssignees } from "@/components/tasks/TaskParts";

const NONE = "__none";
const ACTOR_KIND: Record<string, string> = { system: "automatic", ai: "AI", automation: "automation", team_member: "team", user: "owner" };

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
  const { data, isLoading, error } = useQuery<{ data: TaskDetail }>({ queryKey: [`${TASKS}/${id}`], enabled: Boolean(id), refetchOnMount: "always" });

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
  const { task: t, history, nextStatuses } = data.data;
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
                    {people.map((p) => <SelectItem key={assigneeKey(p)} value={assigneeKey(p)}>{p.name}{p.type === "user" ? " (owner)" : ""}</SelectItem>)}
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
                <li key={h.id} className={`border-l-2 pl-3 text-sm ${h.kind === "comment" ? "border-primary" : "border-muted"}`} data-testid={`history-${h.kind}`}>
                  <div className="text-xs text-muted-foreground">{when(h.createdAt)} · {h.actorLabel ?? h.actorType}{h.actorType !== "user" ? ` (${ACTOR_KIND[h.actorType] ?? h.actorType})` : ""}</div>
                  <div className="whitespace-pre-wrap">{h.message}</div>
                </li>
              ))}
            </ol>
          </Card>
        </div>

        <div className="space-y-6">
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
