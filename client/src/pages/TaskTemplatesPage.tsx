/**
 * OPS-06: /app/tasks/templates — standard procedures as templates (checklist, who gets them) and
 * repeating schedules ("every month on the 1st, for every property"), plus "create now" for a
 * group of properties or customers.
 */
import { useEffect, useState } from "react";
import { Link } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Archive, ChevronLeft, Copy, ListChecks, Loader2, Pencil, Play, Plus, Repeat, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { PageHeader } from "@/components/layout/PageHeader";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import { TASK_PRIORITIES, TASK_PRIORITY_LABEL, TASK_TYPES, TASK_TYPE_LABEL } from "@shared/tasks";
import { FREQS, RULE_PRESETS, WEEKDAYS, formatRRule, parseRRule, type Freq, type Weekday } from "@shared/recurrence";
import { TASKS, assigneeKey, parseAssigneeKey, personLabel } from "@/components/tasks/api";
import { useAssignees } from "@/components/tasks/TaskParts";

const T = `${TASKS}/templates`;
const refresh = () => queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith(TASKS) });
const today = () => new Date().toISOString().slice(0, 10);

type Schedule = {
  id: string; rrule: string; description: string; startsOn: string; scope: "all_properties" | "properties" | "contacts" | "none";
  propertyIds: string[]; contactIds: string[]; leadDays: number; active: boolean; tasksMade: number; lastRunAt: string | null;
};
type Template = {
  id: string; name: string; type: string; title: string; description: string | null; priority: string; checklist: string[];
  assigneeRule: "none" | "fixed" | "best"; assignee: { type: string; id: string } | null; dueTime: string; archivedAt: string | null; schedules: Schedule[];
};
type Named = { id: string; name: string };

const SCOPE_LABEL: Record<Schedule["scope"], string> = { all_properties: "Every property", properties: "Chosen properties", contacts: "Chosen customers", none: "Once (no property)" };

function useProperties() {
  return useQuery<{ data: Named[] }>({ queryKey: ["/api/holiday-homes/properties"], retry: false }).data?.data ?? [];
}

/** Properties / customers picker shared by schedules and "create now". */
function TargetPicker({ scope, setScope, propertyIds, setPropertyIds, contactIds, setContactIds, allowNone = true }: {
  scope: Schedule["scope"]; setScope: (s: Schedule["scope"]) => void; propertyIds: string[]; setPropertyIds: (v: string[]) => void;
  contactIds: string[]; setContactIds: (v: string[]) => void; allowNone?: boolean;
}) {
  const properties = useProperties();
  const [search, setSearch] = useState("");
  const { data: people } = useQuery<{ data: Array<{ id: string; displayName: string }> }>({
    queryKey: [`/api/global-contacts?limit=50${search.trim() ? `&search=${encodeURIComponent(search.trim())}` : ""}`], enabled: scope === "contacts",
  });
  const toggle = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  return (
    <div className="space-y-2">
      <Label>For</Label>
      <Select value={scope} onValueChange={(v) => setScope(v as Schedule["scope"])}>
        <SelectTrigger data-testid="select-target-scope"><SelectValue /></SelectTrigger>
        <SelectContent>
          {(Object.keys(SCOPE_LABEL) as Schedule["scope"][]).filter((s) => allowNone || s !== "none").map((s) => <SelectItem key={s} value={s}>{SCOPE_LABEL[s]}</SelectItem>)}
        </SelectContent>
      </Select>
      {scope === "all_properties" && <p className="text-xs text-muted-foreground">{properties.length} properties now; new ones are included automatically, archived ones left out.</p>}
      {scope === "properties" && (
        <div className="max-h-40 space-y-1 overflow-y-auto rounded-md border p-2" data-testid="target-properties">
          {properties.map((p) => <label key={p.id} className="flex items-center gap-2 text-sm"><Checkbox checked={propertyIds.includes(p.id)} onCheckedChange={() => setPropertyIds(toggle(propertyIds, p.id))} />{p.name}</label>)}
          {!properties.length && <p className="text-xs text-muted-foreground">No properties.</p>}
        </div>
      )}
      {scope === "contacts" && (
        <div className="space-y-1 rounded-md border p-2">
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search customers" className="h-8" />
          <div className="max-h-40 space-y-1 overflow-y-auto" data-testid="target-contacts">
            {(people?.data ?? []).map((c) => <label key={c.id} className="flex items-center gap-2 text-sm"><Checkbox checked={contactIds.includes(c.id)} onCheckedChange={() => setContactIds(toggle(contactIds, c.id))} />{c.displayName}</label>)}
          </div>
          {contactIds.length > 0 && <p className="text-xs text-muted-foreground">{contactIds.length} chosen</p>}
        </div>
      )}
    </div>
  );
}

function TemplateDialog({ template, onClose }: { template: Template | null; onClose: () => void }) {
  const { toast } = useToast();
  const people = useAssignees();
  const [f, setF] = useState({
    name: template?.name ?? "", type: template?.type ?? "maintenance", title: template?.title ?? "", description: template?.description ?? "",
    priority: template?.priority ?? "normal", checklist: (template?.checklist ?? []).join("\n"), assigneeRule: template?.assigneeRule ?? "best",
    assignee: assigneeKey(template?.assignee ?? null), dueTime: template?.dueTime ?? "10:00",
  });
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }));
  const save = useMutation({
    mutationFn: async () => (await apiRequest(template ? "PUT" : "POST", template ? `${T}/${template.id}` : T, {
      name: f.name.trim(), type: f.type, title: f.title.trim(), description: f.description.trim() || null, priority: f.priority,
      checklist: f.checklist.split("\n").map((x) => x.trim()).filter(Boolean), assigneeRule: f.assigneeRule,
      assignee: f.assigneeRule === "fixed" ? parseAssigneeKey(f.assignee) : null, dueTime: f.dueTime,
    })).json(),
    onSuccess: () => { refresh(); toast({ title: "Template saved" }); onClose(); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{template ? "Edit template" : "New template"}</DialogTitle>
          <DialogDescription>A standard procedure. Use {"{property}"} or {"{customer}"} in the title, e.g. "AC service: {"{property}"}".</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5 sm:col-span-2"><Label>Template name</Label><Input value={f.name} onChange={(e) => set("name", e.target.value)} placeholder="Monthly AC service" data-testid="input-template-name" /></div>
          <div className="space-y-1.5 sm:col-span-2"><Label>Task title</Label><Input value={f.title} onChange={(e) => set("title", e.target.value)} placeholder="AC service: {property}" data-testid="input-template-title" /></div>
          <div className="space-y-1.5">
            <Label>Type</Label>
            <Select value={f.type} onValueChange={(v) => set("type", v)}>
              <SelectTrigger data-testid="select-template-type"><SelectValue /></SelectTrigger>
              <SelectContent>{TASK_TYPES.map((t) => <SelectItem key={t} value={t}>{TASK_TYPE_LABEL[t]}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Priority</Label>
            <Select value={f.priority} onValueChange={(v) => set("priority", v)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{TASK_PRIORITIES.map((p) => <SelectItem key={p} value={p}>{TASK_PRIORITY_LABEL[p]}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Who gets it</Label>
            <Select value={f.assigneeRule} onValueChange={(v) => set("assigneeRule", v)}>
              <SelectTrigger data-testid="select-template-rule"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="best">The best available staff (skill, area)</SelectItem>
                <SelectItem value="fixed">Always the same person</SelectItem>
                <SelectItem value="none">Nobody (assign later)</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5"><Label>Due at (local time)</Label><Input type="time" value={f.dueTime} onChange={(e) => set("dueTime", e.target.value)} data-testid="input-template-time" /></div>
          {f.assigneeRule === "fixed" && (
            <div className="space-y-1.5 sm:col-span-2">
              <Label>Person</Label>
              <Select value={f.assignee || "none"} onValueChange={(v) => set("assignee", v === "none" ? "" : v)}>
                <SelectTrigger data-testid="select-template-person"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Choose</SelectItem>
                  {people.map((p) => <SelectItem key={assigneeKey(p)} value={assigneeKey(p)}>{personLabel(p)}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="space-y-1.5 sm:col-span-2"><Label>Details</Label><Textarea rows={2} value={f.description} onChange={(e) => set("description", e.target.value)} /></div>
          <div className="space-y-1.5 sm:col-span-2"><Label>Checklist (one item per line)</Label><Textarea rows={5} value={f.checklist} onChange={(e) => set("checklist", e.target.value)} placeholder={"Clean the filters\nCheck the gas pressure\nTest cooling"} data-testid="input-template-checklist" /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={() => save.mutate()} disabled={!f.name.trim() || !f.title.trim() || (f.assigneeRule === "fixed" && !f.assignee) || save.isPending} data-testid="button-save-template">
            {save.isPending && <Loader2 className="mr-2 h-4 w-4" />}Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Repeat rule editor: presets or frequency, interval, weekdays / day of month, end. */
function RuleEditor({ rrule, setRrule, startsOn }: { rrule: string; setRrule: (v: string) => void; startsOn: string }) {
  const parsed = (() => { try { return parseRRule(rrule); } catch { return null; } })();
  const [custom, setCustom] = useState(() => !RULE_PRESETS.some((p) => p.rrule === rrule));
  const { data: preview } = useQuery<{ data: { description: string; next: string[] } }>({
    queryKey: [`${T}/preview`, rrule, startsOn],
    queryFn: async () => (await apiRequest("POST", `${T}/preview`, { rrule, startsOn })).json(),
    enabled: Boolean(parsed && startsOn),
    retry: false,
  });
  const update = (patch: Partial<NonNullable<typeof parsed>>) => parsed && setRrule(formatRRule({ ...parsed, ...patch }));
  return (
    <div className="space-y-2">
      <Label>Repeats</Label>
      <Select value={custom ? "custom" : rrule} onValueChange={(v) => { if (v === "custom") setCustom(true); else { setCustom(false); setRrule(v); } }}>
        <SelectTrigger data-testid="select-repeat"><SelectValue /></SelectTrigger>
        <SelectContent>
          {RULE_PRESETS.map((p) => <SelectItem key={p.rrule} value={p.rrule}>{p.label}</SelectItem>)}
          <SelectItem value="custom">Custom…</SelectItem>
        </SelectContent>
      </Select>
      {custom && parsed && (
        <div className="space-y-2 rounded-md border p-2">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            Every <Input type="number" min={1} max={366} className="h-8 w-16" value={parsed.interval} onChange={(e) => update({ interval: Math.max(1, Number(e.target.value) || 1) })} />
            <Select value={parsed.freq} onValueChange={(v) => setRrule(formatRRule({ freq: v as Freq, interval: parsed.interval }))}>
              <SelectTrigger className="h-8 w-[120px]"><SelectValue /></SelectTrigger>
              <SelectContent>{FREQS.map((x) => <SelectItem key={x} value={x}>{{ DAILY: "day(s)", WEEKLY: "week(s)", MONTHLY: "month(s)", YEARLY: "year(s)" }[x]}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          {parsed.freq === "WEEKLY" && (
            <div className="flex flex-wrap gap-1">
              {(["MO", "TU", "WE", "TH", "FR", "SA", "SU"] as Weekday[]).map((d) => (
                <Button key={d} type="button" size="sm" className="h-8 px-2" variant={parsed.byDay?.includes(d) ? "default" : "outline"}
                  onClick={() => { const days = parsed.byDay ?? []; const next = days.includes(d) ? days.filter((x) => x !== d) : [...days, d]; update({ byDay: next.length ? WEEKDAYS.filter((w) => next.includes(w)) : undefined }); }}>{d}</Button>
              ))}
            </div>
          )}
          {parsed.freq === "MONTHLY" && (
            <div className="flex items-center gap-2 text-sm">On day
              <Input className="h-8 w-20" value={(parsed.byMonthDay ?? []).join(",")} placeholder="1 or -1" onChange={(e) => {
                const days = e.target.value.split(",").map((x) => Number(x.trim())).filter((x) => Number.isInteger(x) && x !== 0 && x >= -31 && x <= 31);
                update({ byMonthDay: days.length ? days : undefined });
              }} data-testid="input-month-day" />
              <span className="text-xs text-muted-foreground">-1 = last day</span>
            </div>
          )}
          <div className="flex items-center gap-2 text-sm">Until <Input type="date" className="h-8 w-[160px]" value={parsed.until ?? ""} onChange={(e) => update({ until: e.target.value || undefined, count: undefined })} /></div>
        </div>
      )}
      {preview?.data && <p className="text-xs text-muted-foreground" data-testid="repeat-preview">{preview.data.description}. Next: {preview.data.next.join(", ") || "none"}</p>}
    </div>
  );
}

function ScheduleDialog({ template, schedule, onClose }: { template: Template; schedule: Schedule | null; onClose: () => void }) {
  const { toast } = useToast();
  const [rrule, setRrule] = useState(schedule?.rrule ?? "FREQ=MONTHLY;BYMONTHDAY=1");
  const [startsOn, setStartsOn] = useState(schedule?.startsOn ?? today());
  const [scope, setScope] = useState<Schedule["scope"]>(schedule?.scope ?? "all_properties");
  const [propertyIds, setPropertyIds] = useState<string[]>(schedule?.propertyIds ?? []);
  const [contactIds, setContactIds] = useState<string[]>(schedule?.contactIds ?? []);
  const [leadDays, setLeadDays] = useState(String(schedule?.leadDays ?? 7));
  const [active, setActive] = useState(schedule?.active ?? true);
  const save = useMutation({
    mutationFn: async () => (await apiRequest(schedule ? "PUT" : "POST", schedule ? `${T}/schedules/${schedule.id}` : `${T}/${template.id}/schedules`, {
      rrule, startsOn, scope, propertyIds, contactIds, leadDays: Number(leadDays) || 0, active,
    })).json(),
    onSuccess: (r: { data: Schedule }) => { refresh(); toast({ title: "Repeat saved", description: r.data.tasksMade ? `${r.data.tasksMade} task(s) made so far` : "Tasks are made ahead of each date" }); onClose(); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Repeat "{template.name}"</DialogTitle>
          <DialogDescription>Tasks are made automatically ahead of each date, once per property or customer.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <RuleEditor rrule={rrule} setRrule={setRrule} startsOn={startsOn} />
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5"><Label>Starting</Label><Input type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} data-testid="input-schedule-start" /></div>
            <div className="space-y-1.5"><Label>Make tasks this many days ahead</Label><Input type="number" min={0} max={90} value={leadDays} onChange={(e) => setLeadDays(e.target.value)} data-testid="input-schedule-lead" /></div>
          </div>
          <TargetPicker scope={scope} setScope={setScope} propertyIds={propertyIds} setPropertyIds={setPropertyIds} contactIds={contactIds} setContactIds={setContactIds} />
          <label className="flex items-center gap-2 text-sm"><Switch checked={active} onCheckedChange={setActive} />Active</label>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={() => save.mutate()} disabled={save.isPending} data-testid="button-save-schedule">{save.isPending && <Loader2 className="mr-2 h-4 w-4" />}Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CreateNowDialog({ template, onClose }: { template: Template; onClose: () => void }) {
  const { toast } = useToast();
  const [scope, setScope] = useState<Schedule["scope"]>("all_properties");
  const [propertyIds, setPropertyIds] = useState<string[]>([]);
  const [contactIds, setContactIds] = useState<string[]>([]);
  const [date, setDate] = useState(today());
  const create = useMutation({
    mutationFn: async () => (await apiRequest("POST", `${T}/${template.id}/create`, { scope, propertyIds, contactIds, date })).json(),
    onSuccess: (r: { data: { created: number } }) => { refresh(); toast({ title: `${r.data.created} task(s) created` }); onClose(); },
    onError: (e) => toast({ title: "Not created", description: errText(e), variant: "destructive" }),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>Create from "{template.name}"</DialogTitle><DialogDescription>One task per property or customer, now.</DialogDescription></DialogHeader>
        <div className="space-y-3">
          <TargetPicker scope={scope} setScope={setScope} propertyIds={propertyIds} setPropertyIds={setPropertyIds} contactIds={contactIds} setContactIds={setContactIds} />
          <div className="space-y-1.5"><Label>Due on</Label><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} data-testid="input-create-date" /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={() => create.mutate()} disabled={create.isPending} data-testid="button-create-now">{create.isPending && <Loader2 className="mr-2 h-4 w-4" />}Create</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function TaskTemplatesPage() {
  const { toast } = useToast();
  const [showArchived, setShowArchived] = useState(false);
  const { data, isLoading } = useQuery<{ data: Template[] }>({ queryKey: [`${T}${showArchived ? "?archived=1" : ""}`], refetchOnMount: "always" });
  const [editing, setEditing] = useState<Template | "new" | null>(null);
  const [repeat, setRepeat] = useState<{ template: Template; schedule: Schedule | null } | null>(null);
  const [createFor, setCreateFor] = useState<Template | null>(null);
  const archive = useMutation({
    mutationFn: async ({ id, archived }: { id: string; archived: boolean }) => (await apiRequest("POST", `${T}/${id}/archive`, { archived })).json(),
    onSuccess: () => refresh(),
    onError: (e) => toast({ title: "Not changed", description: errText(e), variant: "destructive" }),
  });
  const removeSchedule = useMutation({
    mutationFn: async (id: string) => (await apiRequest("DELETE", `${T}/schedules/${id}`)).json(),
    onSuccess: () => { refresh(); toast({ title: "Repeat removed", description: "Tasks already made stay." }); },
  });
  useEffect(() => { document.title = "Task templates"; }, []);
  const rows = data?.data ?? [];
  return (
    <div className="space-y-6">
      <Link href="/app/tasks" className="inline-flex items-center text-sm text-muted-foreground hover:text-foreground"><ChevronLeft className="h-4 w-4" />Tasks</Link>
      <PageHeader icon={Repeat} title="Templates and repeating tasks"
        description="Standard procedures with their checklist and who does them, repeated automatically (e.g. a monthly AC service for every property)."
        actions={<Button onClick={() => setEditing("new")} data-testid="button-new-template"><Plus className="mr-2 h-4 w-4" />New template</Button>} />
      <label className="flex items-center gap-2 text-sm"><Switch checked={showArchived} onCheckedChange={setShowArchived} />Archived too</label>
      {isLoading ? <Loader2 className="h-5 w-5 text-muted-foreground" /> : !rows.length ? (
        <Card className="p-6 text-sm text-muted-foreground">No templates yet. Make one for work you repeat — "Monthly AC service", "Weekly pool clean", "Quarterly inspection" — and let it repeat for every property.</Card>
      ) : (
        <div className="space-y-4">
          {rows.map((t) => (
            <Card key={t.id} className={`space-y-3 p-4 ${t.archivedAt ? "opacity-60" : ""}`} data-testid={`template-${t.id}`}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2 font-semibold"><ListChecks className="h-4 w-4" />{t.name}</div>
                  <div className="text-sm text-muted-foreground">
                    "{t.title}" · {TASK_TYPE_LABEL[t.type as keyof typeof TASK_TYPE_LABEL] ?? t.type} · due {t.dueTime} · {t.checklist.length} checklist item(s) ·{" "}
                    {t.assigneeRule === "best" ? "best available staff" : t.assigneeRule === "fixed" ? "fixed person" : "unassigned"}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  {!t.archivedAt && <Button size="sm" variant="outline" onClick={() => setRepeat({ template: t, schedule: null })} data-testid={`button-repeat-${t.id}`}><Repeat className="mr-1 h-4 w-4" />Repeat</Button>}
                  {!t.archivedAt && <Button size="sm" variant="outline" onClick={() => setCreateFor(t)} data-testid={`button-create-from-${t.id}`}><Play className="mr-1 h-4 w-4" />Create now</Button>}
                  <Button size="sm" variant="ghost" onClick={() => setEditing(t)} aria-label="Edit"><Pencil className="h-4 w-4" /></Button>
                  <Button size="sm" variant="ghost" onClick={() => archive.mutate({ id: t.id, archived: !t.archivedAt })} aria-label={t.archivedAt ? "Restore" : "Archive"}>{t.archivedAt ? <Copy className="h-4 w-4" /> : <Archive className="h-4 w-4" />}</Button>
                </div>
              </div>
              {t.schedules.length > 0 && (
                <ul className="space-y-1">
                  {t.schedules.map((s) => (
                    <li key={s.id} className="flex flex-wrap items-center gap-2 rounded-md border p-2 text-sm" data-testid={`schedule-${s.id}`}>
                      <Repeat className="h-4 w-4 text-muted-foreground" />
                      <span className="font-medium">{s.description}</span>
                      <span className="text-muted-foreground">· {SCOPE_LABEL[s.scope]}{s.scope === "properties" ? ` (${s.propertyIds.length})` : s.scope === "contacts" ? ` (${s.contactIds.length})` : ""} · from {s.startsOn} · {s.leadDays} days ahead</span>
                      {!s.active && <Badge variant="outline">Paused</Badge>}
                      <Badge variant="secondary" data-testid={`schedule-made-${s.id}`}>{s.tasksMade} made</Badge>
                      <span className="ml-auto flex gap-1">
                        <Button size="sm" variant="ghost" onClick={() => setRepeat({ template: t, schedule: s })} aria-label="Edit repeat"><Pencil className="h-4 w-4" /></Button>
                        <Button size="sm" variant="ghost" onClick={() => removeSchedule.mutate(s.id)} aria-label="Remove repeat"><Trash2 className="h-4 w-4" /></Button>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          ))}
        </div>
      )}
      {editing && <TemplateDialog template={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
      {repeat && <ScheduleDialog template={repeat.template} schedule={repeat.schedule} onClose={() => setRepeat(null)} />}
      {createFor && <CreateNowDialog template={createFor} onClose={() => setCreateFor(null)} />}
    </div>
  );
}
