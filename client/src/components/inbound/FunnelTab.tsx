/**
 * INB-13: Lead intake → Funnel — for any date range: first response time (median / p90), qualification,
 * appointment, conversion and lost rates by lead source, channel, salesperson or AI agent; lost reasons; the trend.
 * Won / lost stages are chosen per account.
 */
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import { FUNNEL_DIMENSIONS, FUNNEL_DIMENSION_LABEL, LOST_REASON_LABEL, rate, type FunnelDimension, type FunnelRow, type FunnelSettings } from "@shared/funnel";

type Report = {
  range: { from: string; to: string; days: number; bucket: "day" | "week"; timezone: string };
  by: FunnelDimension;
  totals: FunnelRow;
  rows: Array<FunnelRow & { lostReasons: Record<string, number> }>;
  trend: FunnelRow[];
  lostReasons: Array<{ reason: string; label: string; count: number }>;
};

const API = "/api/inbound/funnel";
const day = (d: Date) => d.toISOString().slice(0, 10);
const secs = (s: number | null) => (s == null ? "—" : s < 60 ? `${s}s` : s < 3600 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`);
const leadsText = (n: number) => `${n} lead${n === 1 ? "" : "s"}`;
const pct = (part: number, whole: number) => { const r = rate(part, whole); return r == null ? "—" : `${r}%`; };

function Tile({ label, value, hint, testId }: { label: string; value: string; hint?: string; testId?: string }) {
  return (
    <Card className="p-3" data-testid={testId}>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-xl font-semibold tabular-nums">{value}</div>
      {hint && <div className="text-xs text-muted-foreground">{hint}</div>}
    </Card>
  );
}

function StagesSettings({ onDone }: { onDone: () => void }) {
  const { toast } = useToast();
  const { data: stages } = useQuery<{ data: Array<{ key: string; label: string }> }>({ queryKey: [`${API}/stages`], staleTime: 0 });
  const { data } = useQuery<{ data: FunnelSettings }>({ queryKey: [`${API}/settings`], staleTime: 0 });
  const [s, setS] = useState<FunnelSettings | null>(null);
  const cur = s ?? data?.data ?? null;
  const save = useMutation({
    mutationFn: async () => (await apiRequest("PUT", `${API}/settings`, cur)).json(),
    onSuccess: () => { queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith(API) }); toast({ title: "Won / lost stages saved" }); onDone(); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  if (!cur || !stages) return null;
  const toggle = (list: "wonStages" | "lostStages", key: string, on: boolean) => {
    const other = list === "wonStages" ? "lostStages" : "wonStages";
    setS({ ...cur, [list]: on ? [...cur[list], key] : cur[list].filter((k) => k !== key), [other]: cur[other].filter((k) => !on || k !== key) });
  };
  return (
    <Card className="space-y-3 p-4" data-testid="funnel-stages">
      <p className="text-sm text-muted-foreground">Which CRM stages count as won (converted) and as lost. A lead with a lost reason also counts as lost.</p>
      <div className="grid gap-1 sm:grid-cols-[1fr_auto_auto] sm:items-center">
        <span className="text-xs font-medium">Stage</span><span className="text-xs font-medium">Won</span><span className="text-xs font-medium">Lost</span>
        {stages.data.map((st) => (
          <div key={st.key} className="contents">
            <span className="text-sm">{st.label}</span>
            <Checkbox checked={cur.wonStages.includes(st.key)} onCheckedChange={(v) => toggle("wonStages", st.key, Boolean(v))} data-testid={`check-won-${st.key}`} />
            <Checkbox checked={cur.lostStages.includes(st.key)} onCheckedChange={(v) => toggle("lostStages", st.key, Boolean(v))} data-testid={`check-lost-${st.key}`} />
          </div>
        ))}
      </div>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onDone}>Cancel</Button>
        <Button onClick={() => save.mutate()} disabled={save.isPending} data-testid="button-save-funnel-stages">Save</Button>
      </div>
    </Card>
  );
}

export function FunnelTab() {
  const now = new Date();
  const [from, setFrom] = useState(day(new Date(now.getTime() - 29 * 86400_000)));
  const [to, setTo] = useState(day(now));
  const [by, setBy] = useState<FunnelDimension>("source");
  const [editStages, setEditStages] = useState(false);
  const { data, error, isFetching } = useQuery<{ data: Report }>({ queryKey: [`${API}?from=${from}&to=${to}&by=${by}`], staleTime: 0, retry: false });
  const r = data?.data;
  const t = r?.totals;

  return (
    <div className="space-y-4" data-testid="funnel-tab">
      <Card className="flex flex-wrap items-end gap-3 p-4">
        <div className="space-y-1"><Label>From</Label><Input type="date" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} data-testid="input-funnel-from" /></div>
        <div className="space-y-1"><Label>To</Label><Input type="date" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} data-testid="input-funnel-to" /></div>
        <div className="space-y-1">
          <Label>Split by</Label>
          <Select value={by} onValueChange={(v) => setBy(v as FunnelDimension)}>
            <SelectTrigger className="w-52" data-testid="select-funnel-by"><SelectValue /></SelectTrigger>
            <SelectContent>{FUNNEL_DIMENSIONS.map((d) => <SelectItem key={d} value={d}>{FUNNEL_DIMENSION_LABEL[d]}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <Button variant="outline" onClick={() => setEditStages(!editStages)} data-testid="button-funnel-stages">Won / lost stages</Button>
        {r && <span className="ml-auto text-xs text-muted-foreground">{r.range.days} days · {r.range.timezone}{isFetching ? " · updating…" : ""}</span>}
      </Card>
      {editStages && <StagesSettings onDone={() => setEditStages(false)} />}
      {error && <p className="text-sm text-destructive">{errText(error)}</p>}

      {t && (
        <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <Tile label="Leads" value={String(t.leads)} testId="funnel-leads" />
          <Tile label="First response (median)" value={secs(t.medianResponseSeconds)} hint={`p90 ${secs(t.p90ResponseSeconds)} · ${pct(t.responded, t.leads)} answered`} testId="funnel-response" />
          <Tile label="Qualified" value={pct(t.qualified, t.leads)} hint={leadsText(t.qualified)} testId="funnel-qualified" />
          <Tile label="Booked" value={pct(t.booked, t.leads)} hint={leadsText(t.booked)} testId="funnel-booked" />
          <Tile label="Won" value={pct(t.won, t.leads)} hint={leadsText(t.won)} testId="funnel-won" />
          <Tile label="Lost" value={pct(t.lost, t.leads)} hint={leadsText(t.lost)} testId="funnel-lost" />
        </div>
      )}

      {r && (
        <Card className="overflow-x-auto p-0">
          <table className="w-full text-sm" data-testid="funnel-table">
            <thead className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
              <tr>
                <th className="p-2">{FUNNEL_DIMENSION_LABEL[r.by]}</th><th className="p-2 text-right">Leads</th><th className="p-2 text-right">Answered</th>
                <th className="p-2 text-right">Median response</th><th className="p-2 text-right">p90</th><th className="p-2 text-right">Qualified</th>
                <th className="p-2 text-right">Booked</th><th className="p-2 text-right">Won</th><th className="p-2 text-right">Lost</th><th className="p-2">Top lost reason</th>
              </tr>
            </thead>
            <tbody>
              {!r.rows.length && <tr><td colSpan={10} className="p-4 text-center text-muted-foreground">No leads in this period.</td></tr>}
              {r.rows.map((row) => {
                const top = Object.entries(row.lostReasons).sort((a, b) => b[1] - a[1])[0];
                return (
                  <tr key={row.key} className="border-b last:border-0" data-testid={`funnel-row-${row.key}`}>
                    <td className="p-2 font-medium">{row.label}</td>
                    <td className="p-2 text-right tabular-nums">{row.leads}</td>
                    <td className="p-2 text-right tabular-nums">{pct(row.responded, row.leads)}</td>
                    <td className="p-2 text-right tabular-nums">{secs(row.medianResponseSeconds)}</td>
                    <td className="p-2 text-right tabular-nums">{secs(row.p90ResponseSeconds)}</td>
                    <td className="p-2 text-right tabular-nums">{pct(row.qualified, row.leads)}</td>
                    <td className="p-2 text-right tabular-nums">{pct(row.booked, row.leads)}</td>
                    <td className="p-2 text-right tabular-nums">{pct(row.won, row.leads)}</td>
                    <td className="p-2 text-right tabular-nums">{pct(row.lost, row.leads)}</td>
                    <td className="p-2 text-xs">{top ? `${LOST_REASON_LABEL[top[0]] ?? top[0].replace(/_/g, " ")} (${top[1]})` : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      )}

      {r && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card className="p-4" data-testid="funnel-lost-reasons">
            <h3 className="mb-2 font-semibold">Lost reasons</h3>
            {!r.lostReasons.length && <p className="text-sm text-muted-foreground">No lost leads in this period.</p>}
            <ul className="space-y-1 text-sm">
              {r.lostReasons.map((l) => (
                <li key={l.reason} className="flex justify-between gap-2"><span>{l.label}</span><Badge variant="secondary" className="tabular-nums">{l.count}</Badge></li>
              ))}
            </ul>
          </Card>
          <Card className="overflow-x-auto p-4" data-testid="funnel-trend">
            <h3 className="mb-2 font-semibold">Trend ({r.range.bucket === "day" ? "per day" : "per week"})</h3>
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted-foreground"><tr><th>{r.range.bucket === "day" ? "Day" : "Week of"}</th><th className="text-right">Leads</th><th className="text-right">Median response</th><th className="text-right">Qualified</th><th className="text-right">Booked</th><th className="text-right">Won</th></tr></thead>
              <tbody>
                {r.trend.map((p) => (
                  <tr key={p.key}><td>{p.label}</td><td className="text-right tabular-nums">{p.leads}</td><td className="text-right tabular-nums">{secs(p.medianResponseSeconds)}</td>
                    <td className="text-right tabular-nums">{p.qualified}</td><td className="text-right tabular-nums">{p.booked}</td><td className="text-right tabular-nums">{p.won}</td></tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>
      )}
    </div>
  );
}
