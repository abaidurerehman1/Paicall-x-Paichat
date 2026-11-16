/**
 * CAL-07 / CAL-08: /app/callbacks — callbacks the AI agreed with people, day by day (reschedule, cancel), and call
 * outcomes: the workspace's list (what each one does next), recent outcomes to check or correct, and the AI's accuracy.
 */
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { CalendarClock, Loader2, Plus, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PageHeader } from "@/components/layout/PageHeader";
import { CallsTabs } from "@/components/calling/CallsTabs";
import { EmptyState } from "@/components/layout/EmptyState";
import { DataCard } from "@/components/layout/DataCard";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import { OUTCOME_ACTION_LABEL, OUTCOME_ACTIONS, type OutcomeDef } from "@shared/call-outcomes";

type Callback = {
  id: string; contactName: string; phone: string; agentName: string | null; leadId: string | null; dueAt: string; timezone: string | null; dueText: string;
  reason: string | null; status: string; detail: string | null; requestedBy: string; resultCall: { table: string; id: string } | null;
};
type OutcomeRow = { callTable: string; callId: string; outcome: string; source: string; confidence: number | null; summary: string | null; actions: string[]; contactName: string | null; leadId: string | null; createdAt: string };

const STATUS_VARIANT: Record<string, "default" | "secondary" | "outline" | "destructive"> = {
  scheduled: "default", dialing: "secondary", placed: "outline", cancelled: "outline", failed: "destructive", blocked: "destructive",
};
const refresh = () => queryClient.invalidateQueries({ predicate: (q) => /^\/api\/(callbacks|call-outcomes)/.test(String(q.queryKey[0])) });

export default function CallbacksPage() {
  const [tab, setTab] = useState(() => (new URLSearchParams(window.location.search).get("tab") === "outcomes" ? "outcomes" : "callbacks"));
  return (
    <div className="space-y-6" data-testid="callbacks-page">
      <CallsTabs active="callbacks" />
      <PageHeader title="Callbacks & outcomes" description="Every answered call ends with one outcome; callbacks people asked for are dialled at the agreed time, within calling hours." icon={CalendarClock} />
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="callbacks" data-testid="tab-callbacks">Callbacks</TabsTrigger>
          <TabsTrigger value="outcomes" data-testid="tab-outcomes">Outcomes</TabsTrigger>
        </TabsList>
        <TabsContent value="callbacks" className="mt-4"><CallbackAgenda /></TabsContent>
        <TabsContent value="outcomes" className="mt-4"><Outcomes /></TabsContent>
      </Tabs>
    </div>
  );
}

function CallbackAgenda() {
  const { toast } = useToast();
  const [status, setStatus] = useState("scheduled");
  const { data, isLoading } = useQuery<{ data: Callback[] }>({ queryKey: [status === "all" ? "/api/callbacks" : `/api/callbacks?status=${status}`], staleTime: 0, refetchInterval: 15_000 });
  const [moving, setMoving] = useState<{ id: string; when: string } | null>(null);
  const change = useMutation({
    mutationFn: async (v: { id: string; body: Record<string, unknown> }) => (await apiRequest("PATCH", `/api/callbacks/${v.id}`, v.body)).json(),
    onSuccess: (_r, v) => { refresh(); setMoving(null); toast({ title: v.body.cancel ? "Callback cancelled" : "Callback moved" }); },
    onError: (e) => toast({ title: "Not changed", description: errText(e), variant: "destructive" }),
  });
  const byDay = useMemo(() => {
    const m = new Map<string, Callback[]>();
    for (const c of data?.data ?? []) {
      const day = new Date(c.dueAt).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
      m.set(day, [...(m.get(day) ?? []), c]);
    }
    return [...m.entries()];
  }, [data?.data]);

  return (
    <div className="space-y-4">
      <Select value={status} onValueChange={setStatus}>
        <SelectTrigger className="w-[200px]" data-testid="select-callback-status"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="scheduled">Upcoming</SelectItem><SelectItem value="placed">Placed</SelectItem>
          <SelectItem value="blocked">Not allowed</SelectItem><SelectItem value="cancelled">Cancelled</SelectItem><SelectItem value="all">All</SelectItem>
        </SelectContent>
      </Select>
      {isLoading ? <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /> : !byDay.length ? (
        <EmptyState icon={CalendarClock} title="No callbacks" description="When someone says “call me tomorrow at 3”, the agent schedules it and it appears here." />
      ) : byDay.map(([day, list]) => (
        <div key={day} className="space-y-2" data-testid="callback-day">
          <div className="text-sm font-semibold text-muted-foreground">{day}</div>
          {list.map((c) => (
            <Card key={c.id} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center" data-testid={`callback-${c.id}`}>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{c.dueText}</span>
                  <span>{c.contactName}</span>
                  <span className="text-xs text-muted-foreground">{c.phone}{c.timezone ? ` · their time (${c.timezone})` : ""}</span>
                  <Badge variant={STATUS_VARIANT[c.status] ?? "outline"} data-testid="callback-status">{c.status}</Badge>
                </div>
                <div className="text-xs text-muted-foreground">
                  {c.agentName ? `${c.agentName} calls` : "No agent"}{c.reason ? ` · ${c.reason}` : ""}{c.detail ? ` · ${c.detail}` : ""}
                  {c.leadId && <> · <Link href={`/app/crm?lead=${c.leadId}`} className="underline">lead</Link></>}
                </div>
              </div>
              {["scheduled", "blocked", "failed"].includes(c.status) && (
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  {moving?.id === c.id ? (
                    <>
                      <Input className="w-48" autoFocus value={moving.when} onChange={(e) => setMoving({ id: c.id, when: e.target.value })} placeholder="tomorrow 4pm" data-testid="input-callback-when" />
                      <Button size="sm" onClick={() => change.mutate({ id: c.id, body: { when: moving.when } })} disabled={!moving.when.trim()} data-testid="button-callback-move">Move</Button>
                    </>
                  ) : <Button size="sm" variant="outline" onClick={() => setMoving({ id: c.id, when: "" })} data-testid="button-callback-reschedule">Reschedule</Button>}
                  <Button size="sm" variant="ghost" onClick={() => change.mutate({ id: c.id, body: { cancel: true } })} data-testid="button-callback-cancel">Cancel</Button>
                </div>
              )}
            </Card>
          ))}
        </div>
      ))}
    </div>
  );
}

function Outcomes() {
  const { toast } = useToast();
  const { data: settings } = useQuery<{ data: OutcomeDef[] }>({ queryKey: ["/api/call-outcomes/settings"], staleTime: 0 });
  const { data: accuracy } = useQuery<{ data: { aiDecided: number; correctedByStaff: number; accuracy: number | null } }>({ queryKey: ["/api/call-outcomes/accuracy"], staleTime: 0 });
  const { data: recent } = useQuery<{ data: OutcomeRow[] }>({ queryKey: ["/api/call-outcomes?limit=50"], staleTime: 0 });
  const [list, setList] = useState<OutcomeDef[] | null>(null);
  useEffect(() => { if (settings?.data) setList(settings.data); }, [settings?.data]);
  const save = useMutation({
    mutationFn: async () => (await apiRequest("PUT", "/api/call-outcomes/settings", { outcomes: list })).json(),
    onSuccess: () => { refresh(); toast({ title: "Outcomes saved" }); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  const correct = useMutation({
    mutationFn: async (v: { row: OutcomeRow; outcome: string }) => (await apiRequest("PATCH", `/api/call-outcomes/${v.row.callTable}/${v.row.callId}`, { outcome: v.outcome })).json(),
    onSuccess: () => { refresh(); toast({ title: "Outcome corrected" }); },
    onError: (e) => toast({ title: "Not changed", description: errText(e), variant: "destructive" }),
  });
  const label = (k: string) => settings?.data.find((o) => o.key === k)?.label ?? k.replace(/_/g, " ");
  const a = accuracy?.data;

  return (
    <div className="space-y-4">
      <DataCard title="Outcome list" description="What the AI picks from at the end of every answered call, and what each one does next.">
        <div className="space-y-2" data-testid="outcome-list">
          {(list ?? []).map((o, i) => (
            <div key={o.key} className="grid gap-2 rounded-md border p-2 sm:grid-cols-[1fr_1.2fr_1fr_auto] sm:items-center" data-testid={`outcome-def-${o.key}`}>
              <Input value={o.label} onChange={(e) => setList(list!.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} />
              <Select value={o.action} onValueChange={(v) => setList(list!.map((x, j) => (j === i ? { ...x, action: v as OutcomeDef["action"] } : x)))}
                disabled={o.builtIn && (o.action === "dnc" || o.action === "callback")}>
                <SelectTrigger data-testid="select-outcome-action"><SelectValue /></SelectTrigger>
                <SelectContent>{OUTCOME_ACTIONS.map((x) => <SelectItem key={x} value={x}>{OUTCOME_ACTION_LABEL[x]}</SelectItem>)}</SelectContent>
              </Select>
              <Input value={o.leadStage ?? ""} onChange={(e) => setList(list!.map((x, j) => (j === i ? { ...x, leadStage: e.target.value || null } : x)))} placeholder="Lead stage (optional)" />
              <Button size="icon" variant="ghost" aria-label="Remove" disabled={o.builtIn} onClick={() => setList(list!.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button>
            </div>
          ))}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" data-testid="button-add-outcome" onClick={() => {
              const label = window.prompt("Name of the new outcome (e.g. Voicemail left)")?.trim();
              if (label) setList([...(list ?? []), { key: label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 40) || "custom", label, description: label, action: "none", leadStage: null, builtIn: false }]);
            }}><Plus className="mr-1 h-4 w-4" />Outcome</Button>
            <Button size="sm" onClick={() => save.mutate()} disabled={save.isPending} data-testid="button-save-outcomes">Save</Button>
          </div>
        </div>
      </DataCard>
      <DataCard title="Recent outcomes" description={a?.accuracy != null ? `AI accuracy: ${a.accuracy}% (${a.aiDecided - a.correctedByStaff} of ${a.aiDecided} kept by your team, last 90 days)` : "Correct an outcome when the AI got it wrong; that is how the accuracy is measured."}>
        <div className="divide-y text-sm" data-testid="recent-outcomes">
          {(recent?.data ?? []).map((r) => (
            <div key={`${r.callTable}:${r.callId}`} className="flex flex-col gap-1 py-2 sm:flex-row sm:items-center sm:gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2"><span className="font-medium">{r.contactName ?? "Caller"}</span><Badge variant="outline">{label(r.outcome)}</Badge>
                  <span className="text-xs text-muted-foreground">{r.source === "agent" ? "set by the agent" : r.source === "ai" ? `AI ${r.confidence ?? ""}%` : r.source} · {new Date(r.createdAt).toLocaleString()}</span></div>
                {r.summary && <div className="text-xs text-muted-foreground">{r.summary}</div>}
                {r.actions?.length > 0 && <div className="text-xs text-muted-foreground">{r.actions.join(" · ")}</div>}
              </div>
              <Select value={r.outcome} onValueChange={(v) => correct.mutate({ row: r, outcome: v })}>
                <SelectTrigger className="h-8 w-[190px]" data-testid="select-correct-outcome"><SelectValue /></SelectTrigger>
                <SelectContent>{(settings?.data ?? []).map((o) => <SelectItem key={o.key} value={o.key}>{o.label}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          ))}
          {!recent?.data.length && <p className="py-2 text-muted-foreground">No outcomes yet.</p>}
        </div>
      </DataCard>
    </div>
  );
}
