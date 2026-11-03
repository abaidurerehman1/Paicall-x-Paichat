/**
 * OPS-02 / OPS-03: /app/staff — who does the work. Field staff (cleaners, technicians… a name and
 * a WhatsApp number are enough), their availability (working days, leave, tasks per day), the
 * office team (people who log in) and how tasks are sent to staff on WhatsApp / SMS.
 */
import { useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Archive, ChevronLeft, ChevronRight, Copy, HardHat, Loader2, Pencil, Plus, RotateCcw, Smartphone } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { PageHeader } from "@/components/layout/PageHeader";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import { DEFAULT_WORKING_HOURS, STAFF_ROLES, STAFF_ROLE_LABEL, STAFF_SKILLS, STAFF_SKILL_LABEL, type StaffRole, type StaffSkill } from "@shared/staff";
import { STAFF, WEEKDAYS, refreshStaff, type Availability, type DispatchSettings, type FieldStaff } from "@/components/staff/api";
import { TASKS, type Person } from "@/components/tasks/api";

const list = (v: string) => v.split(",").map((x) => x.trim()).filter(Boolean);

type Draft = {
  name: string; phone: string; channel: "whatsapp" | "sms"; role: string; skills: string[]; areas: string; languages: string;
  limitHours: boolean; days: number[]; start: string; end: string; costRate: string; costUnit: string; notes: string;
};
const blank: Draft = {
  name: "", phone: "", channel: "whatsapp", role: "cleaner", skills: ["cleaning"], areas: "", languages: "",
  limitHours: false, days: [...DEFAULT_WORKING_HOURS.days], start: DEFAULT_WORKING_HOURS.start, end: DEFAULT_WORKING_HOURS.end, costRate: "", costUnit: "hour", notes: "",
};
const fromStaff = (s: FieldStaff): Draft => ({
  name: s.name, phone: s.phone ?? "", channel: s.channel, role: s.role, skills: s.skills, areas: s.areas.join(", "), languages: s.languages.join(", "),
  limitHours: Boolean(s.workingHours), days: s.workingHours?.days ?? [...DEFAULT_WORKING_HOURS.days], start: s.workingHours?.start ?? DEFAULT_WORKING_HOURS.start,
  end: s.workingHours?.end ?? DEFAULT_WORKING_HOURS.end, costRate: s.costRate == null ? "" : String(s.costRate), costUnit: s.costUnit ?? "hour", notes: s.notes ?? "",
});

function StaffDialog({ staff, onClose }: { staff: FieldStaff | null; onClose: () => void }) {
  const { toast } = useToast();
  const [d, setD] = useState<Draft>(staff ? fromStaff(staff) : blank);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));
  const save = useMutation({
    mutationFn: async () => {
      const body = {
        name: d.name.trim(), phone: d.phone.trim() || null, channel: d.channel, role: d.role, skills: d.skills, areas: list(d.areas), languages: list(d.languages),
        workingHours: d.limitHours ? { days: d.days, start: d.start, end: d.end } : null,
        costRate: d.costRate === "" ? null : Number(d.costRate), costUnit: d.costRate === "" ? null : d.costUnit, notes: d.notes.trim() || null,
      };
      return (await apiRequest(staff ? "PUT" : "POST", staff ? `${STAFF}/${staff.id}` : STAFF, body)).json();
    },
    onSuccess: () => { refreshStaff(); toast({ title: staff ? "Saved" : `${d.name.trim()} added` }); onClose(); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  const toggle = <T,>(arr: T[], v: T) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{staff ? `Edit ${staff.name}` : "Add field staff"}</DialogTitle>
          <DialogDescription>A name and a WhatsApp number are enough: tasks reach them on WhatsApp, no app or login needed.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5"><Label>Name</Label><Input value={d.name} onChange={(e) => set("name", e.target.value)} data-testid="input-staff-name" /></div>
          <div className="space-y-1.5"><Label>WhatsApp / phone</Label><Input value={d.phone} onChange={(e) => set("phone", e.target.value)} placeholder="+971 50 123 4567" data-testid="input-staff-phone" /></div>
          <div className="space-y-1.5">
            <Label>Role</Label>
            <Select value={d.role} onValueChange={(v) => set("role", v)}>
              <SelectTrigger data-testid="select-staff-role"><SelectValue /></SelectTrigger>
              <SelectContent>{STAFF_ROLES.map((r) => <SelectItem key={r} value={r}>{STAFF_ROLE_LABEL[r]}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Send tasks by</Label>
            <Select value={d.channel} onValueChange={(v) => set("channel", v as Draft["channel"])}>
              <SelectTrigger data-testid="select-staff-channel"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="whatsapp">WhatsApp</SelectItem><SelectItem value="sms">SMS</SelectItem></SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Skills</Label>
            <div className="flex flex-wrap gap-x-4 gap-y-2" data-testid="staff-skills">
              {STAFF_SKILLS.map((k) => (
                <label key={k} className="flex items-center gap-1.5 text-sm"><Checkbox checked={d.skills.includes(k)} onCheckedChange={() => set("skills", toggle(d.skills, k))} />{STAFF_SKILL_LABEL[k]}</label>
              ))}
            </div>
          </div>
          <div className="space-y-1.5"><Label>Areas (comma separated)</Label><Input value={d.areas} onChange={(e) => set("areas", e.target.value)} placeholder="Dubai Marina, JLT" data-testid="input-staff-areas" /></div>
          <div className="space-y-1.5"><Label>Languages</Label><Input value={d.languages} onChange={(e) => set("languages", e.target.value)} placeholder="English, Urdu" /></div>
          <div className="space-y-2 sm:col-span-2 rounded-md border p-3">
            <label className="flex items-center gap-2 text-sm"><Switch checked={d.limitHours} onCheckedChange={(v) => set("limitHours", v)} data-testid="switch-staff-hours" />Set working days and hours</label>
            {d.limitHours && (
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex gap-1">
                  {WEEKDAYS.map((w, i) => (
                    <Button key={w} type="button" size="sm" variant={d.days.includes(i) ? "default" : "outline"} className="h-8 px-2" onClick={() => set("days", toggle(d.days, i).sort())} data-testid={`day-${i}`}>{w}</Button>
                  ))}
                </div>
                <Input type="time" className="w-[110px]" value={d.start} onChange={(e) => set("start", e.target.value)} aria-label="Start" />
                <span className="text-sm text-muted-foreground">to</span>
                <Input type="time" className="w-[110px]" value={d.end} onChange={(e) => set("end", e.target.value)} aria-label="End" />
              </div>
            )}
          </div>
          <div className="space-y-1.5">
            <Label>Cost rate (optional)</Label>
            <div className="flex gap-2">
              <Input type="number" min={0} value={d.costRate} onChange={(e) => set("costRate", e.target.value)} />
              <Select value={d.costUnit} onValueChange={(v) => set("costUnit", v)}>
                <SelectTrigger className="w-[110px]"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="hour">per hour</SelectItem><SelectItem value="job">per job</SelectItem></SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-1.5 sm:col-span-2"><Label>Notes</Label><Textarea rows={2} value={d.notes} onChange={(e) => set("notes", e.target.value)} /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={() => save.mutate()} disabled={!d.name.trim() || save.isPending} data-testid="button-save-staff">
            {save.isPending && <Loader2 className="mr-2 h-4 w-4" />}{staff ? "Save" : "Add"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** OPS-05: a personal staff-app link (a new one stops the old), shown once to copy and / or sent to them. */
function AppLinkDialog({ staff, onClose }: { staff: FieldStaff; onClose: () => void }) {
  const { toast } = useToast();
  const [link, setLink] = useState<string | null>(null);
  const make = useMutation({
    mutationFn: async (send: boolean) => (await apiRequest("POST", `${STAFF}/${staff.id}/app-link`, { send })).json(),
    onSuccess: (r: { data: { link: string; sent: boolean } }) => { setLink(r.data.link); if (r.data.sent) toast({ title: `Sent to ${staff.name}` }); },
    onError: (e) => toast({ title: "No link made", description: errText(e), variant: "destructive" }),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Task app for {staff.name}</DialogTitle>
          <DialogDescription>
            Their own link: today's tasks, directions, checklists, photos and clock in / out, also with a weak signal. They open it on their phone and add it
            to the home screen. No login or app store. A new link stops the previous one.
          </DialogDescription>
        </DialogHeader>
        {link ? (
          <div className="flex gap-2">
            <Input readOnly value={link} data-testid="app-link-value" onFocus={(e) => e.target.select()} />
            <Button variant="outline" size="icon" aria-label="Copy" onClick={() => navigator.clipboard?.writeText(link).then(() => toast({ title: "Link copied" }))}><Copy className="h-4 w-4" /></Button>
          </div>
        ) : <p className="text-sm text-muted-foreground">The link is shown once here; you can always make a new one.</p>}
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => make.mutate(false)} disabled={make.isPending} data-testid="button-make-app-link">Make link</Button>
          <Button onClick={() => make.mutate(true)} disabled={make.isPending || !staff.phone} data-testid="button-send-app-link">
            {make.isPending && <Loader2 className="mr-2 h-4 w-4" />}Send it to them
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function StaffTab() {
  const { toast } = useToast();
  const [showArchived, setShowArchived] = useState(false);
  const [editing, setEditing] = useState<FieldStaff | "new" | null>(null);
  const [appFor, setAppFor] = useState<FieldStaff | null>(null);
  const { data, isLoading } = useQuery<{ data: FieldStaff[] }>({ queryKey: [`${STAFF}${showArchived ? "?archived=1" : ""}`] });
  const archive = useMutation({
    mutationFn: async ({ id, archived }: { id: string; archived: boolean }) => (await apiRequest("POST", `${STAFF}/${id}/archive`, { archived })).json(),
    onSuccess: () => refreshStaff(),
    onError: (e) => toast({ title: "Not changed", description: errText(e), variant: "destructive" }),
  });
  const rows = data?.data ?? [];
  return (
    <Card className="space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-semibold">Field staff</h2>
          <p className="text-sm text-muted-foreground">People who do the work and may never log in. Tasks reach them on WhatsApp (or SMS).</p>
        </div>
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-2 text-sm"><Switch checked={showArchived} onCheckedChange={setShowArchived} />Archived too</label>
          <Button onClick={() => setEditing("new")} data-testid="button-add-staff"><Plus className="mr-2 h-4 w-4" />Add staff</Button>
        </div>
      </div>
      {isLoading ? <Loader2 className="h-5 w-5 text-muted-foreground" /> : !rows.length ? (
        <p className="text-sm text-muted-foreground">No field staff yet. Add your first cleaner with just a name and a WhatsApp number.</p>
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader><TableRow><TableHead>Name</TableHead><TableHead>Phone</TableHead><TableHead>Skills</TableHead><TableHead>Areas</TableHead><TableHead>Open tasks</TableHead><TableHead /></TableRow></TableHeader>
            <TableBody>
              {rows.map((s) => (
                <TableRow key={s.id} className={s.archivedAt ? "opacity-60" : ""} data-testid={`row-staff-${s.id}`}>
                  <TableCell><div className="font-medium">{s.name}</div><div className="text-xs text-muted-foreground">{STAFF_ROLE_LABEL[s.role as StaffRole] ?? s.role}</div></TableCell>
                  <TableCell className="whitespace-nowrap text-sm">{s.phone ?? "—"}<div className="text-xs text-muted-foreground">{s.channel === "sms" ? "SMS" : "WhatsApp"}</div></TableCell>
                  <TableCell className="text-sm">{s.skills.map((k) => STAFF_SKILL_LABEL[k as StaffSkill] ?? k).join(", ") || "—"}</TableCell>
                  <TableCell className="text-sm">{s.areas.join(", ") || "Anywhere"}</TableCell>
                  <TableCell>{s.openTasks > 0 ? <Link href={`/app/tasks?who=all`} className="underline">{s.openTasks}</Link> : "0"}</TableCell>
                  <TableCell className="whitespace-nowrap text-right">
                    {!s.archivedAt && <Button size="icon" variant="ghost" onClick={() => setAppFor(s)} aria-label={`App link for ${s.name}`} data-testid={`button-app-link-${s.id}`}><Smartphone className="h-4 w-4" /></Button>}
                    <Button size="icon" variant="ghost" onClick={() => setEditing(s)} aria-label={`Edit ${s.name}`}><Pencil className="h-4 w-4" /></Button>
                    <Button size="icon" variant="ghost" onClick={() => archive.mutate({ id: s.id, archived: !s.archivedAt })} aria-label={s.archivedAt ? `Restore ${s.name}` : `Archive ${s.name}`}>
                      {s.archivedAt ? <RotateCcw className="h-4 w-4" /> : <Archive className="h-4 w-4" />}
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {editing && <StaffDialog staff={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
      {appFor && <AppLinkDialog staff={appFor} onClose={() => setAppFor(null)} />}
    </Card>
  );
}

const iso = (d: Date) => d.toISOString().slice(0, 10);

function AvailabilityTab() {
  const { toast } = useToast();
  const [from, setFrom] = useState(() => iso(new Date()));
  const [leave, setLeave] = useState<{ staffId: string; name: string; startsOn: string; endsOn: string; reason: string } | null>(null);
  const { data, isLoading } = useQuery<{ data: Availability }>({ queryKey: [`${STAFF}/availability?from=${from}&days=7`], refetchOnMount: "always" });
  const shift = (days: number) => setFrom(iso(new Date(Date.parse(`${from}T00:00:00Z`) + days * 86_400_000)));
  const addLeave = useMutation({
    mutationFn: async () => (await apiRequest("POST", `${STAFF}/${leave!.staffId}/leave`, { startsOn: leave!.startsOn, endsOn: leave!.endsOn, reason: leave!.reason.trim() || null })).json(),
    onSuccess: () => { refreshStaff(); setLeave(null); toast({ title: "Leave added" }); },
    onError: (e) => toast({ title: "Not added", description: errText(e), variant: "destructive" }),
  });
  const removeLeave = useMutation({
    mutationFn: async (id: string) => (await apiRequest("DELETE", `${STAFF}/leave/${id}`)).json(),
    onSuccess: () => { refreshStaff(); toast({ title: "Leave removed" }); },
  });
  const a = data?.data;
  return (
    <Card className="space-y-3 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto font-semibold">Availability</h2>
        <Button size="icon" variant="outline" onClick={() => shift(-7)} aria-label="Previous week"><ChevronLeft className="h-4 w-4" /></Button>
        <Input type="date" className="w-[160px]" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} />
        <Button size="icon" variant="outline" onClick={() => shift(7)} aria-label="Next week"><ChevronRight className="h-4 w-4" /></Button>
      </div>
      <p className="text-xs text-muted-foreground">Click a working day to add leave; click a leave day to remove it. The number is that day's open tasks.</p>
      {isLoading || !a ? <Loader2 className="h-5 w-5 text-muted-foreground" /> : !a.staff.length ? <p className="text-sm text-muted-foreground">Add field staff first.</p> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm" data-testid="availability-grid">
            <thead><tr><th className="p-1 text-left font-medium">Person</th>{a.dates.map((d) => <th key={d} className="p-1 font-medium">{new Date(`${d}T12:00:00Z`).toLocaleDateString(undefined, { weekday: "short", day: "numeric" })}</th>)}</tr></thead>
            <tbody>
              {a.staff.map((s) => (
                <tr key={s.id} className="border-t">
                  <td className="p-1 font-medium">{s.name}</td>
                  {s.days.map((d) => (
                    <td key={d.date} className="p-1">
                      <button type="button" data-testid={`avail-${s.id}-${d.date}`}
                        className={`w-full rounded px-1 py-2 text-xs ${d.state === "leave" ? "bg-destructive/15 text-destructive" : d.state === "off" ? "bg-muted text-muted-foreground" : "bg-emerald-500/15"}`}
                        title={d.reason ?? undefined}
                        onClick={() => d.state === "leave" ? d.leaveId && removeLeave.mutate(d.leaveId) : setLeave({ staffId: s.id, name: s.name, startsOn: d.date, endsOn: d.date, reason: "" })}>
                        {d.state === "leave" ? "Leave" : d.state === "off" ? "Off" : "Working"}{d.tasks > 0 ? ` · ${d.tasks}` : ""}
                      </button>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Dialog open={Boolean(leave)} onOpenChange={(o) => !o && setLeave(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Leave for {leave?.name}</DialogTitle><DialogDescription>They are not suggested for tasks on these days.</DialogDescription></DialogHeader>
          {leave && (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5"><Label>From</Label><Input type="date" value={leave.startsOn} onChange={(e) => setLeave({ ...leave, startsOn: e.target.value })} /></div>
              <div className="space-y-1.5"><Label>To</Label><Input type="date" value={leave.endsOn} onChange={(e) => setLeave({ ...leave, endsOn: e.target.value })} data-testid="input-leave-to" /></div>
              <div className="space-y-1.5 sm:col-span-2"><Label>Reason (optional)</Label><Input value={leave.reason} onChange={(e) => setLeave({ ...leave, reason: e.target.value })} placeholder="Holiday" /></div>
            </div>
          )}
          <DialogFooter><Button variant="outline" onClick={() => setLeave(null)}>Cancel</Button><Button onClick={() => addLeave.mutate()} disabled={addLeave.isPending} data-testid="button-save-leave">Add leave</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

function OfficeTab() {
  const { data } = useQuery<{ data: Person[] }>({ queryKey: [`${TASKS}/assignees`] });
  const office = (data?.data ?? []).filter((p) => p.type !== "staff");
  return (
    <Card className="space-y-3 p-4">
      <div>
        <h2 className="font-semibold">Office team</h2>
        <p className="text-sm text-muted-foreground">People who log in. Their roles and permissions are managed in <Link href="/app/settings?tab=team" className="underline">Settings → Team</Link>.</p>
      </div>
      <ul className="divide-y text-sm" data-testid="office-team">
        {office.map((p) => <li key={`${p.type}:${p.id}`} className="flex justify-between py-2"><span>{p.name}</span><span className="text-muted-foreground">{p.type === "user" ? "Account owner" : p.email}</span></li>)}
      </ul>
    </Card>
  );
}

function DispatchTab() {
  const { toast } = useToast();
  const { data } = useQuery<{ data: DispatchSettings }>({ queryKey: [`${STAFF}/settings`] });
  const { data: numbers } = useQuery<{ data: Array<{ id: string; phoneNumber: string; name: string | null }> }>({ queryKey: [`${STAFF}/sms-numbers`] });
  const [s, setS] = useState<DispatchSettings | null>(null);
  const [remind, setRemind] = useState("");
  useEffect(() => { if (data?.data) { setS(data.data); setRemind(data.data.remindBeforeMinutes.join(", ")); } }, [data?.data]);
  const save = useMutation({
    mutationFn: async () => (await apiRequest("PUT", `${STAFF}/settings`, {
      ...s, remindBeforeMinutes: remind.split(",").map((x) => Number(x.trim())).filter((x) => Number.isFinite(x) && x > 0),
    })).json(),
    onSuccess: () => { refreshStaff(); toast({ title: "Dispatch settings saved" }); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  if (!s) return <Loader2 className="h-5 w-5 text-muted-foreground" />;
  const set = <K extends keyof DispatchSettings>(k: K, v: DispatchSettings[K]) => setS({ ...s, [k]: v });
  return (
    <Card className="max-w-2xl space-y-4 p-4">
      <div>
        <h2 className="font-semibold">Sending tasks to staff and following them up</h2>
        <p className="text-sm text-muted-foreground">
          When a task is given to field staff they get it on WhatsApp with Accept / Start / Done buttons and a private link for the checklist and photos.
          They can also just reply ("running 30 min late", "stuck, no key"); every reply is kept on the task.
        </p>
      </div>
      <label className="flex items-center gap-2 text-sm"><Switch checked={s.enabled} onCheckedChange={(v) => set("enabled", v)} data-testid="switch-dispatch" />Send tasks to field staff</label>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label>WhatsApp template (outside the 24-hour window)</Label>
          <Input value={s.whatsappTemplate?.name ?? ""} placeholder="e.g. staff_task" data-testid="input-dispatch-template"
            onChange={(e) => set("whatsappTemplate", e.target.value.trim() ? { name: e.target.value.trim(), language: s.whatsappTemplate?.language ?? "en_US" } : null)} />
          <p className="text-xs text-muted-foreground">An approved template with 4 body values: name, task, when, link. WhatsApp only allows templates to reach someone who has not written to you in 24 hours.</p>
        </div>
        <div className="space-y-1.5">
          <Label>Template language</Label>
          <Input value={s.whatsappTemplate?.language ?? "en_US"} disabled={!s.whatsappTemplate} onChange={(e) => s.whatsappTemplate && set("whatsappTemplate", { ...s.whatsappTemplate, language: e.target.value })} />
        </div>
        <div className="space-y-1.5">
          <Label>SMS number (fallback, or for SMS staff)</Label>
          <Select value={s.smsFromPhoneNumberId ?? "none"} onValueChange={(v) => set("smsFromPhoneNumberId", v === "none" ? null : v)}>
            <SelectTrigger data-testid="select-dispatch-sms"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="none">No SMS</SelectItem>
              {(numbers?.data ?? []).map((n) => <SelectItem key={n.id} value={n.id}>{n.phoneNumber}{n.name ? ` (${n.name})` : ""}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label>Must be accepted within (minutes)</Label>
          <Input type="number" min={0} value={s.confirmWithinMinutes} onChange={(e) => set("confirmWithinMinutes", Number(e.target.value) || 0)} data-testid="input-dispatch-confirm" />
          <p className="text-xs text-muted-foreground">A reminder half-way; then the task goes to the next suitable person (or the coordinator). 0 = no limit.</p>
        </div>
        <div className="space-y-1.5">
          <Label>Remind before the due time (minutes, comma separated)</Label>
          <Input value={remind} onChange={(e) => setRemind(e.target.value)} placeholder="1440, 60" data-testid="input-dispatch-remind" />
          <p className="text-xs text-muted-foreground">E.g. 1440, 60 = a day before and an hour before. Empty = no reminders.</p>
        </div>
        <div className="space-y-1.5">
          <Label>Alert when overdue by (minutes)</Label>
          <Input type="number" min={0} value={s.overdueGraceMinutes} onChange={(e) => set("overdueGraceMinutes", Number(e.target.value) || 0)} data-testid="input-dispatch-overdue" />
          <p className="text-xs text-muted-foreground">The coordinator gets the task with the best alternative staff.</p>
        </div>
        <div className="space-y-1.5">
          <Label>Alert before a hard deadline (minutes)</Label>
          <Input type="number" min={0} value={s.deadlineAlertMinutes} onChange={(e) => set("deadlineAlertMinutes", Number(e.target.value) || 0)} data-testid="input-dispatch-deadline" />
          <p className="text-xs text-muted-foreground">E.g. 120: a turnover not finished 2 hours before the next guests arrive.</p>
        </div>
        <label className="flex items-center gap-2 text-sm sm:col-span-2">
          <Switch checked={s.autoReassign} onCheckedChange={(v) => set("autoReassign", v)} data-testid="switch-auto-reassign" />
          Not accepted in time, or declined: offer it to the next suitable person (skill, area, available)
        </label>
        <div className="space-y-1.5 sm:col-span-2">
          <Label>Coordinator's WhatsApp (problems, declines, no confirmation)</Label>
          <Input value={s.coordinatorPhone ?? ""} onChange={(e) => set("coordinatorPhone", e.target.value.trim() || null)} placeholder="Empty: your approvals number, and the app" data-testid="input-dispatch-coordinator" />
        </div>
      </div>
      <div className="flex justify-end">
        <Button onClick={() => save.mutate()} disabled={save.isPending} data-testid="button-save-dispatch">{save.isPending && <Loader2 className="mr-2 h-4 w-4" />}Save</Button>
      </div>
    </Card>
  );
}

export default function StaffPage() {
  const tab = useMemo(() => new URLSearchParams(window.location.search).get("tab") ?? "staff", []);
  return (
    <div className="space-y-6">
      <PageHeader icon={HardHat} title="Staff" description="Who does the work: field staff (no login needed), their availability, the office team, and how tasks reach them." />
      <Tabs defaultValue={tab}>
        <TabsList>
          <TabsTrigger value="staff" data-testid="tab-field-staff">Field staff</TabsTrigger>
          <TabsTrigger value="availability" data-testid="tab-availability">Availability</TabsTrigger>
          <TabsTrigger value="office" data-testid="tab-office">Office team</TabsTrigger>
          <TabsTrigger value="dispatch" data-testid="tab-dispatch">Dispatch</TabsTrigger>
        </TabsList>
        <TabsContent value="staff" className="mt-4"><StaffTab /></TabsContent>
        <TabsContent value="availability" className="mt-4"><AvailabilityTab /></TabsContent>
        <TabsContent value="office" className="mt-4"><OfficeTab /></TabsContent>
        <TabsContent value="dispatch" className="mt-4"><DispatchTab /></TabsContent>
      </Tabs>
    </div>
  );
}
