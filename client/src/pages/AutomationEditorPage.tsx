/**
 * PLT-09: one automation — build it, set its rules, enroll contacts, and follow every contact's run.
 * Saving keeps a draft; Activate validates and publishes a version (contacts already inside keep
 * the version they started with).
 */
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, useRoute } from "wouter";
import { ArrowLeft, Loader2, Pause, Play, Save, UserPlus, Workflow } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { EmptyState } from "@/components/layout/EmptyState";
import { ApiError, apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { AutomationBuilder, type FlowGraph } from "@/components/automations/AutomationBuilder";
import type { TriggerType } from "@/components/automations/catalog";
import { STATUS_VARIANT, type AutomationSummary } from "./AutomationsPage";

type Settings = {
  quietHours: { enabled: boolean; start: string; end: string; days: number[] };
  exitOn: Array<"replied" | "unsubscribed" | "booked" | "customer" | "lost">;
  maxSteps: number;
  reenroll: "never" | "after_finish";
};
type Automation = AutomationSummary & { graph: FlowGraph; settings: Settings };
type Run = { id: string; status: string; stepsTaken: number; exitReason: string | null; startedAt: string; finishedAt: string | null; nextRunAt: string; contact: { id: string; name: string }; version: number };
type RunDetail = Run & { currentStep: string | null; steps: Array<{ id: string; label: string; type: string; status: string; message: string | null; startedAt: string; finishedAt: string | null }> };

const DEFAULT_SETTINGS: Settings = { quietHours: { enabled: true, start: "09:00", end: "20:00", days: [0, 1, 2, 3, 4, 5, 6] }, exitOn: ["replied", "unsubscribed", "booked", "customer"], maxSteps: 50, reenroll: "never" };
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const RUN_VARIANT: Record<string, "default" | "secondary" | "outline" | "destructive"> = { active: "default", waiting: "outline", completed: "secondary", exited: "secondary", failed: "destructive", cancelled: "destructive" };
const STEP_VARIANT: Record<string, "default" | "secondary" | "outline" | "destructive"> = { ok: "secondary", running: "default", waiting: "outline", deferred: "outline", skipped: "outline", failed: "destructive", interrupted: "destructive", exited: "destructive" };
const errText = (e: unknown) => (e instanceof Error ? e.message.replace(/^\d+:\s*/, "") : "Something went wrong");

/** Server answers 400 with { error, nodeId } when activation finds a problem (ApiError keeps the body in .data). */
function parseApiError(e: unknown): { message: string; nodeId?: string } {
  const data = e instanceof ApiError ? e.data : null;
  return { message: data?.error ?? (e instanceof Error ? e.message : "Something went wrong"), nodeId: data?.nodeId ?? undefined };
}

function SettingsTab({ value, onChange }: { value: Settings; onChange: (s: Settings) => void }) {
  const q = value.quietHours;
  const setQ = (patch: Partial<Settings["quietHours"]>) => onChange({ ...value, quietHours: { ...q, ...patch } });
  const toggleExit = (k: Settings["exitOn"][number]) => onChange({ ...value, exitOn: value.exitOn.includes(k) ? value.exitOn.filter((x) => x !== k) : [...value.exitOn, k] });
  return (
    <div className="grid gap-4 lg:grid-cols-2" data-testid="automation-settings">
      <Card className="space-y-4 p-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="font-medium">Allowed hours</h3>
            <p className="text-sm text-muted-foreground">Calls and messages only go out in this window, in the contact's time zone (or your business time zone). Outside it they wait.</p>
          </div>
          <Switch checked={q.enabled} onCheckedChange={(enabled) => setQ({ enabled })} aria-label="Use allowed hours" data-testid="switch-quiet-hours" />
        </div>
        {q.enabled && (
          <>
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1.5"><Label>From</Label><Input type="time" value={q.start} onChange={(e) => setQ({ start: e.target.value })} data-testid="input-hours-start" /></div>
              <div className="space-y-1.5"><Label>Until</Label><Input type="time" value={q.end} onChange={(e) => setQ({ end: e.target.value })} data-testid="input-hours-end" /></div>
            </div>
            <div className="flex flex-wrap gap-3">
              {DAYS.map((d, i) => (
                <label key={d} className="flex items-center gap-1 text-sm">
                  <Checkbox checked={q.days.includes(i)} onCheckedChange={() => setQ({ days: q.days.includes(i) ? q.days.filter((x) => x !== i) : [...q.days, i].sort() })} />{d}
                </label>
              ))}
            </div>
          </>
        )}
      </Card>
      <Card className="space-y-4 p-4">
        <div>
          <h3 className="font-medium">Stop for a contact when they…</h3>
          <div className="mt-2 flex flex-wrap gap-4">
            {([["replied", "reply"], ["unsubscribed", "unsubscribe"], ["booked", "book an appointment"], ["customer", "become a customer (won stage)"], ["lost", "are lost (lost stage)"]] as const).map(([k, l]) => (
              <label key={k} className="flex items-center gap-2 text-sm"><Checkbox checked={value.exitOn.includes(k)} onCheckedChange={() => toggleExit(k)} data-testid={`check-exit-${k}`} />{l}</label>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1.5">
            <Label>Most steps per contact</Label>
            <Input type="number" min={1} max={500} value={value.maxSteps} onChange={(e) => onChange({ ...value, maxSteps: Math.min(500, Math.max(1, Number(e.target.value) || 1)) })} />
          </div>
          <div className="space-y-1.5">
            <Label>Can a contact start again?</Label>
            <Select value={value.reenroll} onValueChange={(v) => onChange({ ...value, reenroll: v as Settings["reenroll"] })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="never">Only once</SelectItem><SelectItem value="after_finish">Yes, after finishing</SelectItem></SelectContent>
            </Select>
          </div>
        </div>
      </Card>
    </div>
  );
}

function RunLog({ runId, onClose }: { runId: string; onClose: () => void }) {
  const { toast } = useToast();
  const { data } = useQuery<{ data: RunDetail }>({ queryKey: [`/api/automations/runs/${runId}`], refetchInterval: 5000 });
  const cancel = useMutation({
    mutationFn: async () => (await apiRequest("POST", `/api/automations/runs/${runId}/cancel`)).json(),
    onSuccess: () => { queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith("/api/automations") }); toast({ title: "Stopped" }); },
    onError: (e) => toast({ title: "Not done", description: errText(e), variant: "destructive" }),
  });
  const r = data?.data;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{r ? r.contact.name : "Run"}</DialogTitle>
          <DialogDescription>
            {r ? <>Status <b>{r.status}</b>{r.exitReason ? ` (${r.exitReason})` : ""} · started {new Date(r.startedAt).toLocaleString()}
              {["active", "waiting"].includes(r.status) && r.currentStep ? ` · next: ${r.currentStep} at ${new Date(r.nextRunAt).toLocaleString()}` : ""}</> : "Loading…"}
          </DialogDescription>
        </DialogHeader>
        {r && (
          <ol className="space-y-2" data-testid="run-log">
            {r.steps.map((s) => (
              <li key={s.id} className="flex flex-col gap-1 rounded-md border border-border p-2 text-sm sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <span className="font-medium">{s.label}</span>
                  {s.message && <p className="text-xs text-muted-foreground">{s.message}</p>}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Badge variant={STEP_VARIANT[s.status] ?? "outline"}>{s.status}</Badge>
                  <span className="text-xs text-muted-foreground">{new Date(s.finishedAt ?? s.startedAt).toLocaleString()}</span>
                </div>
              </li>
            ))}
          </ol>
        )}
        <DialogFooter>
          {r && ["active", "waiting"].includes(r.status) && <Button variant="outline" onClick={() => cancel.mutate()} disabled={cancel.isPending}>Stop for this contact</Button>}
          <Button onClick={onClose}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RunsTab({ automationId }: { automationId: string }) {
  const [status, setStatus] = useState("all");
  const [open, setOpen] = useState<string | null>(null);
  const { data, isLoading } = useQuery<{ data: Run[] }>({ queryKey: [`/api/automations/${automationId}/runs?status=${status}&limit=100`], refetchInterval: 10_000 });
  const runs = data?.data ?? [];
  return (
    <div className="space-y-3">
      <Select value={status} onValueChange={setStatus}>
        <SelectTrigger className="w-[180px]"><SelectValue /></SelectTrigger>
        <SelectContent>{[["all", "All"], ["live", "In progress"], ["completed", "Completed"], ["exited", "Stopped"], ["failed", "Failed"]].map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent>
      </Select>
      {isLoading ? <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /> : !runs.length ? (
        <EmptyState icon={Workflow} title="No contacts yet" description="Contacts appear here when the trigger fires or you enroll them." />
      ) : (
        <Card className="divide-y divide-border" data-testid="list-runs">
          {runs.map((r) => (
            <button key={r.id} className="flex w-full flex-col gap-1 p-3 text-left text-sm hover:bg-muted/40 sm:flex-row sm:items-center sm:justify-between" onClick={() => setOpen(r.id)} data-testid={`run-${r.id}`}>
              <span className="font-medium">{r.contact.name}</span>
              <span className="flex items-center gap-2">
                <Badge variant={RUN_VARIANT[r.status] ?? "outline"}>{r.status}{r.exitReason ? ` · ${r.exitReason}` : ""}</Badge>
                <span className="text-xs text-muted-foreground">{r.stepsTaken} steps · {new Date(r.startedAt).toLocaleString()}</span>
              </span>
            </button>
          ))}
        </Card>
      )}
      {open && <RunLog runId={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function EnrollDialog({ automationId, onClose }: { automationId: string; onClose: () => void }) {
  const { toast } = useToast();
  const [who, setWho] = useState<"tag" | "all">("tag");
  const [tag, setTag] = useState("");
  const enroll = useMutation({
    mutationFn: async () => (await apiRequest("POST", `/api/automations/${automationId}/enroll`, who === "all" ? { all: true } : { tag })).json(),
    onSuccess: (r) => {
      queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith("/api/automations") });
      toast({ title: `${r.data.enrolled} contact(s) enrolled` });
      onClose();
    },
    onError: (e) => toast({ title: "Not done", description: parseApiError(e).message, variant: "destructive" }),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Enroll contacts</DialogTitle>
          <DialogDescription>They start at the first step now. Contacts already in it are not added twice.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <Select value={who} onValueChange={(v) => setWho(v as "tag" | "all")}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="tag">Contacts with a tag</SelectItem><SelectItem value="all">All contacts</SelectItem></SelectContent>
          </Select>
          {who === "tag" && <Input value={tag} onChange={(e) => setTag(e.target.value)} placeholder="Tag, e.g. webinar-2026" data-testid="input-enroll-tag" />}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={() => enroll.mutate()} disabled={enroll.isPending || (who === "tag" && !tag.trim())} data-testid="button-confirm-enroll">Enroll</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function AutomationEditorPage() {
  const [, params] = useRoute("/app/automations/:id");
  const id = params?.id ?? "";
  const { toast } = useToast();
  const { data, isLoading } = useQuery<{ data: Automation }>({ queryKey: [`/api/automations/${id}`], enabled: Boolean(id) });
  const a = data?.data;
  const [name, setName] = useState("");
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const draft = useRef<{ graph: FlowGraph; trigger: { type: TriggerType; config: any } } | null>(null);
  const [dirty, setDirty] = useState(false);
  const [problem, setProblem] = useState<{ message: string; nodeId?: string } | null>(null);
  const [enrolling, setEnrolling] = useState(false);

  useEffect(() => {
    if (a && !draft.current) {
      setName(a.name);
      setSettings({ ...DEFAULT_SETTINGS, ...(a.settings ?? {}), quietHours: { ...DEFAULT_SETTINGS.quietHours, ...(a.settings?.quietHours ?? {}) } });
      draft.current = { graph: a.graph, trigger: a.trigger };
    }
  }, [a]);

  const refresh = () => queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith("/api/automations") });
  const saveDraft = async () => {
    const r = await apiRequest("PATCH", `/api/automations/${id}`, { name, settings, graph: draft.current?.graph, trigger: draft.current?.trigger });
    setDirty(false);
    return r.json();
  };
  const save = useMutation({
    mutationFn: saveDraft,
    onSuccess: () => { refresh(); toast({ title: "Saved" }); },
    onError: (e) => toast({ title: "Could not save", description: parseApiError(e).message, variant: "destructive" }),
  });
  const activate = useMutation({
    mutationFn: async () => { await saveDraft(); return (await apiRequest("POST", `/api/automations/${id}/activate`)).json(); },
    onSuccess: () => { setProblem(null); refresh(); toast({ title: "Automation is live" }); },
    onError: (e) => { const p = parseApiError(e); setProblem(p); toast({ title: "Not activated", description: p.message, variant: "destructive" }); },
  });
  const pause = useMutation({
    mutationFn: async () => (await apiRequest("POST", `/api/automations/${id}/pause`)).json(),
    onSuccess: () => { refresh(); toast({ title: "Paused: contacts hold their place" }); },
  });

  if (isLoading || !a || !draft.current) return <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />;
  return (
    <div className="space-y-4" data-testid="automation-editor">
      <Link href="/app/automations" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline"><ArrowLeft className="h-4 w-4" /> Automations</Link>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <Input value={name} onChange={(e) => { setName(e.target.value); setDirty(true); }} className="max-w-md text-lg font-semibold" data-testid="input-automation-name" />
          <Badge variant={STATUS_VARIANT[a.status]}>{a.status}{a.publishedVersion ? ` · v${a.publishedVersion}` : ""}</Badge>
          {dirty && a.status === "active" && <span className="text-xs text-muted-foreground">Unpublished changes</span>}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => save.mutate()} disabled={save.isPending} data-testid="button-save-automation"><Save className="mr-2 h-4 w-4" />Save draft</Button>
          {a.status === "active" && <Button variant="outline" onClick={() => setEnrolling(true)} data-testid="button-enroll"><UserPlus className="mr-2 h-4 w-4" />Enroll</Button>}
          {a.status === "active" && <Button variant="outline" onClick={() => pause.mutate()}><Pause className="mr-2 h-4 w-4" />Pause</Button>}
          <Button onClick={() => activate.mutate()} disabled={activate.isPending} data-testid="button-activate">
            {activate.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Play className="mr-2 h-4 w-4" />}{a.status === "active" ? "Publish changes" : "Activate"}
          </Button>
        </div>
      </div>
      {problem && <div className="rounded-md border border-destructive/50 bg-destructive/10 p-3 text-sm" data-testid="automation-problem">{problem.message}</div>}
      <Tabs defaultValue="builder">
        <TabsList>
          <TabsTrigger value="builder">Builder</TabsTrigger>
          <TabsTrigger value="settings" data-testid="tab-automation-settings">Rules</TabsTrigger>
          <TabsTrigger value="runs" data-testid="tab-automation-runs">Contacts &amp; log</TabsTrigger>
        </TabsList>
        <TabsContent value="builder" className="mt-4">
          <AutomationBuilder
            graph={draft.current.graph}
            trigger={draft.current.trigger}
            problemNodeId={problem?.nodeId ?? null}
            onChange={(graph, trigger) => {
              const next = { graph, trigger };
              if (JSON.stringify(next) !== JSON.stringify(draft.current)) setDirty(true);
              draft.current = next;
            }}
          />
        </TabsContent>
        <TabsContent value="settings" className="mt-4"><SettingsTab value={settings} onChange={(s) => { setSettings(s); setDirty(true); }} /></TabsContent>
        <TabsContent value="runs" className="mt-4"><RunsTab automationId={id} /></TabsContent>
      </Tabs>
      {enrolling && <EnrollDialog automationId={id} onClose={() => setEnrolling(false)} />}
    </div>
  );
}
