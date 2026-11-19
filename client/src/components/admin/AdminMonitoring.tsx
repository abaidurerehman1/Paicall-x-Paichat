/**
 * PLT-13: Admin → Monitoring. Health metrics with 24 h trends, grouped server and browser errors,
 * and the alert rules (thresholds editable) with their history. docs/PLT-13_OBSERVABILITY.md.
 */
import { Fragment, useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { errText } from "@/components/calling/api";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";

const BASE = "/api/admin/monitoring";

type Point = { t: string; v: number };
interface Overview {
  release: string;
  latest: Record<string, Point | undefined>;
  series: Record<string, Point[]>;
  firing: Array<{ rule: string; message: string; started_at: string }>;
}
interface ErrorGroup {
  fingerprint: string; source: "server" | "client"; message: string; route: string | null; release: string | null;
  count: number; users: number; first_seen: string; last_seen: string;
}
interface ErrorEvent {
  id: string; message: string; stack: string | null; route: string | null; method: string | null; status: number | null;
  user_id: string | null; correlation_id: string | null; release: string | null; user_agent: string | null; created_at: string;
}
interface RuleSettings { enabled: boolean; threshold: number; minVolume?: number }
interface Rule { id: string; title: string; thresholdLabel: string; minVolumeLabel: string | null; settings: RuleSettings }
interface AlertRow { id: string; title: string; status: "firing" | "resolved"; message: string; startedAt: string; resolvedAt: string | null }

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : "—");

function Sparkline({ points }: { points: Point[] }) {
  if (points.length < 2) return <div className="h-8" />;
  const values = points.map((p) => p.v);
  const max = Math.max(...values, 1);
  const step = 100 / (points.length - 1);
  const d = values.map((v, i) => `${i ? "L" : "M"}${(i * step).toFixed(1)},${(30 - (v / max) * 28).toFixed(1)}`).join(" ");
  return (
    <svg viewBox="0 0 100 30" preserveAspectRatio="none" className="h-8 w-full text-primary" aria-hidden="true">
      <path d={d} fill="none" stroke="currentColor" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

const TILES: Array<{ metric: string; label: string; unit?: string; hint: string }> = [
  { metric: "calls.failure_rate_15m", label: "Call failure rate", unit: "%", hint: "finished calls that failed, last 15 min" },
  { metric: "messages.failure_rate_15m", label: "Message failures", unit: "%", hint: "outbound messages that failed, last 15 min" },
  { metric: "webhooks.failed_15m", label: "Webhook failures", hint: "failed outgoing webhook deliveries, last 15 min" },
  { metric: "queue.automations_overdue", label: "Overdue automation runs", hint: "more than 5 min late" },
  { metric: "queue.campaign_jobs_pending", label: "Pending campaign calls", hint: "waiting to be dialled" },
  { metric: "queue.notifications_overdue", label: "Overdue notifications", hint: "more than 5 min late" },
  { metric: "errors.server_5m", label: "Server errors", hint: "last 5 min" },
  { metric: "errors.client_5m", label: "Browser errors", hint: "last 5 min" },
];

function OverviewTab() {
  const { data, isLoading } = useQuery<{ data: Overview }>({ queryKey: [`${BASE}/overview`], refetchInterval: 60_000 });
  if (isLoading || !data) return <Skeleton className="h-64 w-full" />;
  const o = data.data;
  const providers = Object.keys(o.latest).filter((k) => k.endsWith(".requests_1m")).map((k) => k.split(".")[1]);
  return (
    <div className="space-y-4">
      {o.firing.length > 0 && (
        <Card className="border-destructive" data-testid="card-firing-alerts">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-destructive"><AlertTriangle className="h-5 w-5" /> {o.firing.length} alert{o.firing.length === 1 ? "" : "s"} firing</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1 text-sm">
            {o.firing.map((a) => <div key={a.rule}><strong>{a.rule}</strong> since {when(a.started_at)}: {a.message}</div>)}
          </CardContent>
        </Card>
      )}
      {Object.keys(o.latest).length === 0 && (
        <p className="text-sm text-muted-foreground">No metrics yet: the first sample is taken a minute after the server starts.</p>
      )}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {TILES.map((t) => (
          <Card key={t.metric} data-testid={`tile-${t.metric}`}>
            <CardHeader className="pb-1">
              <CardDescription>{t.label}</CardDescription>
              <CardTitle className="text-2xl">{o.latest[t.metric] ? `${o.latest[t.metric]!.v}${t.unit ?? ""}` : "—"}</CardTitle>
            </CardHeader>
            <CardContent>
              <Sparkline points={o.series[t.metric] ?? []} />
              <p className="text-xs text-muted-foreground">{t.hint}</p>
            </CardContent>
          </Card>
        ))}
      </div>
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Providers (last minute)</CardTitle>
          <CardDescription>Time to response of calls to AI and telephony providers. Release {o.release}.</CardDescription>
        </CardHeader>
        <CardContent>
          {providers.length === 0 ? <p className="text-sm text-muted-foreground">No provider calls in the last minute.</p> : (
            <Table>
              <TableHeader><TableRow><TableHead>Provider</TableHead><TableHead>Calls</TableHead><TableHead>Failed</TableHead><TableHead>p95</TableHead><TableHead className="w-40">p95, 24 h</TableHead></TableRow></TableHeader>
              <TableBody>
                {providers.map((p) => (
                  <TableRow key={p} data-testid={`row-provider-${p}`}>
                    <TableCell className="font-medium">{p}</TableCell>
                    <TableCell>{o.latest[`provider.${p}.requests_1m`]?.v ?? 0}</TableCell>
                    <TableCell>{o.latest[`provider.${p}.failures_1m`]?.v ?? 0}</TableCell>
                    <TableCell>{o.latest[`provider.${p}.p95_ms`] ? `${o.latest[`provider.${p}.p95_ms`]!.v} ms` : "—"}</TableCell>
                    <TableCell><Sparkline points={o.series[`provider.${p}.p95_ms`] ?? []} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function ErrorDetails({ fingerprint }: { fingerprint: string }) {
  const { data, isLoading } = useQuery<{ data: ErrorEvent[] }>({ queryKey: [`${BASE}/errors/${fingerprint}`] });
  if (isLoading || !data) return <Skeleton className="h-24 w-full" />;
  return (
    <div className="space-y-3">
      {data.data.slice(0, 5).map((e) => (
        <div key={e.id} className="rounded-md border p-3 text-xs space-y-1" data-testid={`error-event-${e.id}`}>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground">
            <span>{when(e.created_at)}</span>
            {e.method && <span>{e.method} {e.route}</span>}
            {!e.method && e.route && <span>{e.route}</span>}
            {e.status && <span>HTTP {e.status}</span>}
            <span>user {e.user_id ?? "—"}</span>
            <span>request {e.correlation_id ?? "—"}</span>
            <span>release {e.release ?? "—"}</span>
          </div>
          {e.stack && <pre className="whitespace-pre-wrap break-all bg-muted p-2 rounded max-h-48 overflow-auto">{e.stack}</pre>}
        </div>
      ))}
    </div>
  );
}

function ErrorsTab() {
  const [source, setSource] = useState<"" | "server" | "client">("");
  const [open, setOpen] = useState<string | null>(null);
  const url = `${BASE}/errors?days=7${source ? `&source=${source}` : ""}`;
  const { data, isLoading, refetch, isFetching } = useQuery<{ data: ErrorGroup[] }>({ queryKey: [url] });
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0">
        <div>
          <CardTitle className="text-base">Errors, last 7 days</CardTitle>
          <CardDescription>Grouped by message and code location. Click a row for the latest occurrences.</CardDescription>
        </div>
        <div className="flex gap-2">
          {(["", "server", "client"] as const).map((s) => (
            <Button key={s || "all"} size="sm" variant={source === s ? "default" : "outline"} onClick={() => setSource(s)} data-testid={`filter-errors-${s || "all"}`}>
              {s === "" ? "All" : s === "server" ? "Server" : "Browser"}
            </Button>
          ))}
          <Button size="icon" variant="outline" onClick={() => refetch()} aria-label="Refresh" disabled={isFetching}><RefreshCw className="h-4 w-4" /></Button>
        </div>
      </CardHeader>
      <CardContent>
        {isLoading || !data ? <Skeleton className="h-40 w-full" /> : data.data.length === 0 ? (
          <p className="text-sm text-muted-foreground" data-testid="text-no-errors">No errors in this period.</p>
        ) : (
          <Table>
            <TableHeader><TableRow><TableHead className="w-6" /><TableHead>Error</TableHead><TableHead>Where</TableHead><TableHead>Count</TableHead><TableHead>Users</TableHead><TableHead>Last seen</TableHead></TableRow></TableHeader>
            <TableBody>
              {data.data.map((g) => (
                <Fragment key={g.fingerprint}>
                  <TableRow className="cursor-pointer" onClick={() => setOpen(open === g.fingerprint ? null : g.fingerprint)} data-testid={`row-error-${g.fingerprint}`}>
                    <TableCell>{open === g.fingerprint ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}</TableCell>
                    <TableCell className="max-w-md">
                      <Badge variant={g.source === "server" ? "destructive" : "secondary"} className="mr-2">{g.source === "server" ? "Server" : "Browser"}</Badge>
                      <span className="break-words">{g.message}</span>
                    </TableCell>
                    <TableCell className="max-w-xs truncate text-xs text-muted-foreground">{g.route ?? "—"}</TableCell>
                    <TableCell>{g.count}</TableCell>
                    <TableCell>{g.users}</TableCell>
                    <TableCell className="text-xs">{when(g.last_seen)}</TableCell>
                  </TableRow>
                  {open === g.fingerprint && (
                    <TableRow><TableCell colSpan={6}><ErrorDetails fingerprint={g.fingerprint} /></TableCell></TableRow>
                  )}
                </Fragment>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

function RuleCard({ rule }: { rule: Rule }) {
  const { toast } = useToast();
  const [draft, setDraft] = useState<RuleSettings>(rule.settings);
  useEffect(() => setDraft(rule.settings), [rule.settings]);
  const save = useMutation({
    mutationFn: async (s: RuleSettings) => (await apiRequest("PUT", `${BASE}/alerts/rules`, { [rule.id]: s })).json(),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: [`${BASE}/alerts`] }); toast({ title: "Alert rule saved" }); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  const dirty = JSON.stringify(draft) !== JSON.stringify(rule.settings);
  return (
    <Card data-testid={`card-rule-${rule.id}`}>
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
        <CardTitle className="text-base">{rule.title}</CardTitle>
        <Switch checked={draft.enabled} onCheckedChange={(enabled) => setDraft({ ...draft, enabled })} aria-label={`${rule.title} on`} data-testid={`switch-rule-${rule.id}`} />
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        <label className="flex items-center gap-2">
          <Input type="number" min={0} className="w-28" value={draft.threshold} onChange={(e) => setDraft({ ...draft, threshold: Number(e.target.value) })} data-testid={`input-threshold-${rule.id}`} />
          <span className="text-muted-foreground">{rule.thresholdLabel}</span>
        </label>
        {rule.minVolumeLabel && (
          <label className="flex items-center gap-2">
            <Input type="number" min={0} className="w-28" value={draft.minVolume ?? 0} onChange={(e) => setDraft({ ...draft, minVolume: Number(e.target.value) })} data-testid={`input-minvolume-${rule.id}`} />
            <span className="text-muted-foreground">{rule.minVolumeLabel}</span>
          </label>
        )}
        <Button size="sm" disabled={!dirty || save.isPending} onClick={() => save.mutate(draft)} data-testid={`button-save-rule-${rule.id}`}>Save</Button>
      </CardContent>
    </Card>
  );
}

function AlertsTab() {
  const { data, isLoading } = useQuery<{ data: { rules: Rule[]; history: AlertRow[] } }>({ queryKey: [`${BASE}/alerts`] });
  if (isLoading || !data) return <Skeleton className="h-64 w-full" />;
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Rules are checked every minute. An alert is sent when a rule fails two checks in a row, once by email to every
        platform admin and the Admin Email, and once more when it recovers.
      </p>
      <div className="grid gap-3 md:grid-cols-2">{data.data.rules.map((r) => <RuleCard key={r.id} rule={r} />)}</div>
      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">History</CardTitle></CardHeader>
        <CardContent>
          {data.data.history.length === 0 ? <p className="text-sm text-muted-foreground" data-testid="text-no-alerts">No alerts yet.</p> : (
            <Table>
              <TableHeader><TableRow><TableHead>Alert</TableHead><TableHead>Status</TableHead><TableHead>Started</TableHead><TableHead>Resolved</TableHead><TableHead>Details</TableHead></TableRow></TableHeader>
              <TableBody>
                {data.data.history.map((a) => (
                  <TableRow key={a.id} data-testid={`row-alert-${a.id}`}>
                    <TableCell className="font-medium">{a.title}</TableCell>
                    <TableCell>{a.status === "firing"
                      ? <Badge variant="destructive"><AlertTriangle className="mr-1 h-3 w-3" />Firing</Badge>
                      : <Badge variant="secondary"><CheckCircle2 className="mr-1 h-3 w-3" />Resolved</Badge>}</TableCell>
                    <TableCell className="text-xs">{when(a.startedAt)}</TableCell>
                    <TableCell className="text-xs">{when(a.resolvedAt)}</TableCell>
                    <TableCell className="text-xs">{a.message}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export function AdminMonitoring() {
  return (
    <Tabs defaultValue="overview" className="space-y-4">
      <TabsList>
        <TabsTrigger value="overview" data-testid="tab-monitoring-overview">Overview</TabsTrigger>
        <TabsTrigger value="errors" data-testid="tab-monitoring-errors">Errors</TabsTrigger>
        <TabsTrigger value="alerts" data-testid="tab-monitoring-alerts">Alerts</TabsTrigger>
      </TabsList>
      <TabsContent value="overview"><OverviewTab /></TabsContent>
      <TabsContent value="errors"><ErrorsTab /></TabsContent>
      <TabsContent value="alerts"><AlertsTab /></TabsContent>
    </Tabs>
  );
}
