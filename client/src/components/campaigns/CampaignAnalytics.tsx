/**
 * CAL-11 on a campaign's Analytics tab: the funnel (dialed → connected → over 30 s → interested → appointment),
 * cost per result, the best hours (weekday × hour heatmap), breakdowns, the call-by-call CSV the numbers come
 * from, campaigns side by side, and the scheduled email report.
 */
import { useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { BarChart3, Clock, Download, Loader2, Mail, TrendingUp } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DataCard } from "@/components/layout/DataCard";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import { CALL_RESULT_LABEL, type CallResult } from "@shared/campaign-dialing";
import type { BreakdownKind, BreakdownRow, Costs, Funnel, HeatCell } from "@shared/campaign-analytics";

type Analytics = {
  zone: string; funnel: Funnel; costs: Costs; live: number;
  breakdowns: Record<BreakdownKind, BreakdownRow[]>; heatmap: HeatCell[]; bestHours: Array<{ hour: number; dialed: number; connected: number; rate: number }>;
};

const STAGES: Array<{ key: keyof Funnel; label: string; hint: string }> = [
  { key: "dialed", label: "Dialed", hint: "Every call the campaign placed" },
  { key: "connected", label: "Connected", hint: "Answered by a person (not voicemail, busy, no answer or failed)" },
  { key: "conversations", label: "Conversation > 30 s", hint: "Connected and longer than 30 seconds" },
  { key: "interested", label: "Interested", hint: "Outcome 'Interested' or 'Appointment booked'" },
  { key: "appointments", label: "Appointment", hint: "An appointment was booked on the call" },
];
const BREAKDOWN_LABEL: Record<BreakdownKind, string> = { outcome: "Outcome", hour: "Hour of day", day: "Day", agent: "Agent", variant: "A/B variant", callerId: "Caller ID" };
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const OUTCOME_LABEL: Record<string, string> = {
  interested: "Interested", appointment_booked: "Appointment booked", callback_requested: "Call back later", needs_follow_up: "Needs human follow-up",
  not_interested: "Not interested", wrong_number: "Wrong number", do_not_call: "Do not call", live: "Live now",
};
const label = (kind: BreakdownKind, r: BreakdownRow) => (kind === "outcome" ? OUTCOME_LABEL[r.label] ?? CALL_RESULT_LABEL[r.label as CallResult] ?? r.label : r.label);
const fmt = (n: number | null, suffix = "") => (n === null ? "—" : `${n.toLocaleString("en-US")}${suffix}`);
const hh = (h: number) => `${String(h).padStart(2, "0")}:00`;

async function download(path: string, name: string) {
  const blob = await (await apiRequest("GET", path)).blob();
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

export function CampaignAnalytics({ campaignId, campaignName }: { campaignId: string; campaignName: string }) {
  const { toast } = useToast();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [kind, setKind] = useState<BreakdownKind>("outcome");
  const [comparing, setComparing] = useState(false);
  const [scheduling, setScheduling] = useState(false);
  const qs = new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}) }).toString();
  const key = `/api/campaigns/${campaignId}/analytics${qs ? `?${qs}` : ""}`;
  const { data, isLoading } = useQuery<{ data: Analytics }>({ queryKey: [key], staleTime: 0, refetchInterval: 30_000 });
  const a = data?.data;

  return (
    <div className="space-y-4" data-testid="campaign-analytics">
      <div className="flex flex-wrap items-end gap-2">
        <div className="space-y-1"><Label className="text-xs">From</Label><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-40" data-testid="input-analytics-from" /></div>
        <div className="space-y-1"><Label className="text-xs">To</Label><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-40" data-testid="input-analytics-to" /></div>
        <div className="ml-auto flex flex-wrap gap-2">
          <Button size="sm" variant="outline" data-testid="button-export-calls"
            onClick={() => download(`/api/campaigns/${campaignId}/analytics/calls.csv${qs ? `?${qs}` : ""}`, `${campaignName}-calls.csv`).catch((e) => toast({ title: "Not downloaded", description: errText(e), variant: "destructive" }))}>
            <Download className="mr-1 h-4 w-4" />Calls (CSV)
          </Button>
          <Button size="sm" variant="outline" onClick={() => setComparing(true)} data-testid="button-compare"><BarChart3 className="mr-1 h-4 w-4" />Compare campaigns</Button>
          <Button size="sm" variant="outline" onClick={() => setScheduling(true)} data-testid="button-email-report"><Mail className="mr-1 h-4 w-4" />Email report</Button>
        </div>
      </div>

      {isLoading || !a ? <div className="flex justify-center p-8"><Loader2 className="h-5 w-5 animate-spin" /></div> : (
        <>
          <div className="grid gap-4 lg:grid-cols-3">
            <DataCard className="lg:col-span-2" icon={TrendingUp} title="Funnel" description={`From the call records${a.live ? ` (${a.live} live now)` : ""}. The CSV has a 0/1 column per stage, so every number can be checked.`}>
              <div className="space-y-2" data-testid="funnel">
                {STAGES.map((s) => {
                  const n = a.funnel[s.key];
                  const pct = a.funnel.dialed ? Math.round((n / a.funnel.dialed) * 1000) / 10 : 0;
                  return (
                    <div key={s.key} title={s.hint} data-testid={`funnel-${s.key}`}>
                      <div className="mb-1 flex justify-between text-sm"><span>{s.label}</span><span className="font-medium">{n.toLocaleString("en-US")} <span className="text-xs text-muted-foreground">({pct}%)</span></span></div>
                      <div className="h-2 rounded bg-muted"><div className="h-2 rounded bg-primary" style={{ width: `${Math.max(pct, n ? 1 : 0)}%` }} /></div>
                    </div>
                  );
                })}
              </div>
            </DataCard>
            <DataCard title="Cost" description="Credits charged for the campaign's calls.">
              <dl className="grid grid-cols-2 gap-3 text-sm" data-testid="costs">
                <div><dt className="text-xs text-muted-foreground">Credits spent</dt><dd className="text-lg font-semibold">{fmt(a.costs.credits)}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Per connected call</dt><dd className="text-lg font-semibold">{fmt(a.costs.perConnected)}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Per interested lead</dt><dd className="text-lg font-semibold">{fmt(a.costs.perInterested)}</dd></div>
                <div data-testid="cost-per-appointment"><dt className="text-xs text-muted-foreground">Per appointment</dt><dd className="text-lg font-semibold">{fmt(a.costs.perAppointment)}</dd></div>
              </dl>
            </DataCard>
          </div>

          <DataCard icon={Clock} title="Best hours to call" description={`Share of calls answered by a person, by weekday and hour (${a.zone}).`}>
            <div className="space-y-3">
              <div className="flex flex-wrap gap-2 text-sm" data-testid="best-hours">
                {a.bestHours.length ? a.bestHours.map((h, i) => (
                  <Badge key={h.hour} variant={i === 0 ? "default" : "outline"}>{hh(h.hour)}–{hh((h.hour + 1) % 24)} · {h.rate}% answered ({h.connected}/{h.dialed})</Badge>
                )) : <span className="text-muted-foreground">Needs more calls (at least 5 in an hour).</span>}
              </div>
              <Heatmap cells={a.heatmap} />
            </div>
          </DataCard>

          <DataCard title="Breakdown" actions={
            <Select value={kind} onValueChange={(v) => setKind(v as BreakdownKind)}>
              <SelectTrigger className="w-44" data-testid="select-breakdown"><SelectValue /></SelectTrigger>
              <SelectContent>{(Object.keys(BREAKDOWN_LABEL) as BreakdownKind[]).map((k) => <SelectItem key={k} value={k}>{BREAKDOWN_LABEL[k]}</SelectItem>)}</SelectContent>
            </Select>
          }>
            <div className="overflow-x-auto">
              <table className="w-full text-sm" data-testid="breakdown-table">
                <thead className="text-left text-xs text-muted-foreground">
                  <tr><th className="p-2">{BREAKDOWN_LABEL[kind]}</th><th className="p-2 text-right">Dialed</th><th className="p-2 text-right">Connected</th><th className="p-2 text-right">Interested</th><th className="p-2 text-right">Appointments</th><th className="p-2 text-right">Credits</th></tr>
                </thead>
                <tbody className="divide-y">
                  {a.breakdowns[kind].map((r) => (
                    <tr key={r.key}>
                      <td className="p-2">{label(kind, r)}</td>
                      <td className="p-2 text-right">{r.dialed}</td>
                      <td className="p-2 text-right">{r.connected} <span className="text-xs text-muted-foreground">{fmt(r.connectRate, "%")}</span></td>
                      <td className="p-2 text-right">{r.interested} <span className="text-xs text-muted-foreground">{fmt(r.interestRate, "%")}</span></td>
                      <td className="p-2 text-right">{r.appointments}</td>
                      <td className="p-2 text-right">{r.credits}</td>
                    </tr>
                  ))}
                  {!a.breakdowns[kind].length && <tr><td colSpan={6} className="p-3 text-muted-foreground">No calls yet.</td></tr>}
                </tbody>
              </table>
            </div>
          </DataCard>
        </>
      )}
      {comparing && <CompareDialog campaignId={campaignId} onClose={() => setComparing(false)} />}
      {scheduling && <ScheduleDialog onClose={() => setScheduling(false)} />}
    </div>
  );
}

function Heatmap({ cells }: { cells: HeatCell[] }) {
  const max = Math.max(1, ...cells.map((c) => c.dialed));
  return (
    <div className="overflow-x-auto" data-testid="heatmap">
      <table className="border-separate border-spacing-0.5 text-[10px]">
        <thead><tr><th />{Array.from({ length: 24 }, (_, h) => <th key={h} className="w-6 font-normal text-muted-foreground">{h}</th>)}</tr></thead>
        <tbody>
          {[1, 2, 3, 4, 5, 6, 0].map((dow) => (
            <tr key={dow}>
              <td className="pr-1 text-muted-foreground">{DAYS[dow]}</td>
              {Array.from({ length: 24 }, (_, h) => {
                const c = cells[dow * 24 + h];
                const strength = c.rate === null ? 0 : 0.15 + 0.85 * (c.rate / 100);
                return (
                  <td key={h} title={c.dialed ? `${DAYS[dow]} ${hh(h)}: ${c.connected}/${c.dialed} answered (${c.rate}%)` : `${DAYS[dow]} ${hh(h)}: no calls`}
                    className="h-5 w-6 rounded-sm" style={{ background: c.dialed ? `hsl(var(--primary) / ${strength})` : "hsl(var(--muted))", outline: c.dialed === max ? "1px solid hsl(var(--border))" : undefined }} />
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

type CampaignLite = { id: string; name: string; status: string };
type CompareRow = { id: string; name: string; status: string; funnel: Funnel; costs: Costs; connectRate: number | null; interestRate: number | null; appointmentRate: number | null };

function CompareDialog({ campaignId, onClose }: { campaignId: string; onClose: () => void }) {
  const { data: list } = useQuery<CampaignLite[] | { data: CampaignLite[] }>({ queryKey: ["/api/campaigns"] });
  const campaigns = useMemo(() => (Array.isArray(list) ? list : list?.data ?? []), [list]);
  const [ids, setIds] = useState<string[]>([campaignId]);
  const qs = ids.join(",");
  const { data, isFetching } = useQuery<{ data: CompareRow[] }>({ queryKey: [`/api/campaign-analytics/compare?ids=${qs}`], enabled: ids.length > 0 });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-4xl" data-testid="compare-dialog">
        <DialogHeader><DialogTitle>Compare campaigns</DialogTitle><DialogDescription>Up to 10 campaigns side by side, all time.</DialogDescription></DialogHeader>
        <div className="flex max-h-32 flex-wrap gap-3 overflow-y-auto text-sm">
          {campaigns.map((c) => (
            <label key={c.id} className="flex items-center gap-1">
              <Checkbox checked={ids.includes(c.id)} disabled={!ids.includes(c.id) && ids.length >= 10} data-testid={`compare-${c.id}`}
                onCheckedChange={(v) => setIds(v ? [...ids, c.id] : ids.filter((x) => x !== c.id))} />{c.name}
            </label>
          ))}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm" data-testid="compare-table">
            <thead className="text-left text-xs text-muted-foreground">
              <tr><th className="p-2">Campaign</th><th className="p-2 text-right">Dialed</th><th className="p-2 text-right">Connected</th><th className="p-2 text-right">Interested</th><th className="p-2 text-right">Appointments</th><th className="p-2 text-right">Credits</th><th className="p-2 text-right">Credits / appointment</th></tr>
            </thead>
            <tbody className="divide-y">
              {(data?.data ?? []).map((r) => (
                <tr key={r.id}>
                  <td className="p-2 font-medium">{r.name}</td>
                  <td className="p-2 text-right">{r.funnel.dialed}</td>
                  <td className="p-2 text-right">{r.funnel.connected} <span className="text-xs text-muted-foreground">{fmt(r.connectRate, "%")}</span></td>
                  <td className="p-2 text-right">{r.funnel.interested} <span className="text-xs text-muted-foreground">{fmt(r.interestRate, "%")}</span></td>
                  <td className="p-2 text-right">{r.funnel.appointments} <span className="text-xs text-muted-foreground">{fmt(r.appointmentRate, "%")}</span></td>
                  <td className="p-2 text-right">{r.costs.credits}</td>
                  <td className="p-2 text-right">{fmt(r.costs.perAppointment)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {isFetching && <Loader2 className="mx-auto mt-2 h-4 w-4 animate-spin" />}
        </div>
      </DialogContent>
    </Dialog>
  );
}

type Schedule = { enabled: boolean; recipients: string[]; frequency: "daily" | "weekly" };

function ScheduleDialog({ onClose }: { onClose: () => void }) {
  const { toast } = useToast();
  const { data } = useQuery<{ data: Schedule }>({ queryKey: ["/api/campaign-analytics/schedule"] });
  const [s, setS] = useState<Schedule | null>(null);
  const cur = s ?? data?.data ?? null;
  const [emails, setEmails] = useState<string | null>(null);
  const recipients = (emails ?? cur?.recipients.join(", ") ?? "").split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean);
  const save = useMutation({
    mutationFn: async () => (await apiRequest("PUT", "/api/campaign-analytics/schedule", { ...cur, recipients })).json(),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/campaign-analytics/schedule"] }); toast({ title: "Report schedule saved" }); onClose(); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  const sendNow = useMutation({
    mutationFn: async () => {
      await apiRequest("PUT", "/api/campaign-analytics/schedule", { ...cur, recipients });
      return (await apiRequest("POST", "/api/campaign-analytics/schedule/send-now")).json();
    },
    onSuccess: (r) => toast({ title: "Report sent", description: `${r.data.period}: ${r.data.result}` }),
    onError: (e) => toast({ title: "Not sent", description: errText(e), variant: "destructive" }),
  });
  if (!cur) return null;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent data-testid="schedule-dialog">
        <DialogHeader><DialogTitle>Campaign report by email</DialogTitle><DialogDescription>All campaigns with calls in the period: dialed, connected, interested, appointments and cost. Sent at 08:00 your time.</DialogDescription></DialogHeader>
        <div className="space-y-3 text-sm">
          <label className="flex items-center gap-2"><Switch checked={cur.enabled} onCheckedChange={(v) => setS({ ...cur, enabled: v })} data-testid="switch-report-enabled" />Send the report</label>
          <div className="space-y-1"><Label>Every</Label>
            <Select value={cur.frequency} onValueChange={(v) => setS({ ...cur, frequency: v as Schedule["frequency"] })}>
              <SelectTrigger className="w-48" data-testid="select-report-frequency"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="daily">Day (yesterday)</SelectItem><SelectItem value="weekly">Week (Monday, last week)</SelectItem></SelectContent>
            </Select>
          </div>
          <div className="space-y-1"><Label>To (email addresses)</Label><Input value={emails ?? cur.recipients.join(", ")} onChange={(e) => setEmails(e.target.value)} placeholder="sales@company.com, owner@company.com" data-testid="input-report-recipients" /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => sendNow.mutate()} disabled={sendNow.isPending || !recipients.length} data-testid="button-report-send-now">{sendNow.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Send now</Button>
          <Button onClick={() => save.mutate()} disabled={save.isPending} data-testid="button-report-save">Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
