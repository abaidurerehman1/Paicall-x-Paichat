/**
 * AGT-05: /app/agent-performance — every AI employee side by side for a period (calls and chats): conversations,
 * connection rate, average call length, qualified leads, appointments, conversion, sentiment, escalations and
 * credits; a daily trend per employee; and every number opens the conversations behind it.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Gauge, Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PageHeader } from "@/components/layout/PageHeader";
import { DataCard } from "@/components/layout/DataCard";
import { ChartCard } from "@/components/layout/ChartCard";
import { EmptyState } from "@/components/layout/EmptyState";
import { errText } from "@/components/calling/api";
import type { AgentKpis, ChannelFilter, KpiKey, TrendPoint } from "@shared/agent-performance";

type Row = { id: string; name: string; role: string | null; status: string; agentId: string | null; chatbotId: string | null; kpis: AgentKpis };
type Perf = { period: { from: string; to: string; zone: string }; channel: ChannelFilter; employees: Row[]; totals: AgentKpis };
type Item = { kind: "call" | "chat"; id: string; table: string | null; at: string; who: string | null; channel: string; detail: string; conversationId: string | null };

const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const fmt = (n: number | null, suffix = "") => (n === null ? "—" : `${n.toLocaleString("en-US")}${suffix}`);
const mmss = (s: number | null) => (s === null ? "—" : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`);
const tooltip = { contentStyle: { backgroundColor: "hsl(var(--popover))", border: "1px solid hsl(var(--border))", borderRadius: "8px" }, labelStyle: { color: "hsl(var(--foreground))" } };
const CHANNEL_LABEL: Record<string, string> = { call: "Call", web_chat: "Web chat", whatsapp: "WhatsApp", sms: "SMS", email: "Email", messenger: "Messenger", instagram: "Instagram" };

export default function AgentPerformancePage() {
  const [from, setFrom] = useState(isoDay(new Date(Date.now() - 29 * 86_400_000)));
  const [to, setTo] = useState(isoDay(new Date()));
  const [channel, setChannel] = useState<ChannelFilter>("all");
  const [selected, setSelected] = useState<string | null>(null);
  const [drill, setDrill] = useState<{ employee: Row; kpi: KpiKey; label: string } | null>(null);
  const qs = new URLSearchParams({ from, to, channel }).toString();
  const { data, isLoading } = useQuery<{ data: Perf }>({ queryKey: [`/api/agent-performance?${qs}`] });
  const rows = data?.data.employees ?? [];
  const current = rows.find((r) => r.id === selected) ?? rows[0] ?? null;

  const cell = (r: Row, kpi: KpiKey, value: string, label: string) => (
    <button type="button" className="underline-offset-2 hover:underline disabled:no-underline disabled:opacity-60" disabled={value === "0" || value === "—"}
      onClick={(e) => { e.stopPropagation(); setDrill({ employee: r, kpi, label }); }} data-testid={`kpi-${kpi}-${r.id}`}>{value}</button>
  );

  return (
    <div className="space-y-6 p-6" data-testid="agent-performance-page">
      <PageHeader title="Agent performance" description="Your AI employees side by side: calls and chats, results and cost. Click a number to see the conversations behind it." icon={Gauge} />
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1"><Label className="text-xs">From</Label><Input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} className="w-40" data-testid="input-perf-from" /></div>
        <div className="space-y-1"><Label className="text-xs">To</Label><Input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} className="w-40" data-testid="input-perf-to" /></div>
        <div className="space-y-1"><Label className="text-xs">Channel</Label>
          <Select value={channel} onValueChange={(v) => setChannel(v as ChannelFilter)}>
            <SelectTrigger className="w-40" data-testid="select-perf-channel"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="all">Calls and chats</SelectItem><SelectItem value="voice">Calls</SelectItem><SelectItem value="chat">Chats</SelectItem></SelectContent>
          </Select>
        </div>
        {data && <span className="pb-2 text-xs text-muted-foreground">Days in {data.data.period.zone}</span>}
      </div>

      <DataCard title="AI employees" noPadding>
        {isLoading ? <div className="flex justify-center p-8"><Loader2 className="h-5 w-5 animate-spin" /></div> : !rows.length ? (
          <EmptyState icon={Gauge} title="No AI employees yet" description="Create an agent or chatbot and its numbers appear here." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm" data-testid="performance-table">
              <thead className="text-left text-xs text-muted-foreground">
                <tr>
                  <th className="p-3">AI employee</th><th className="p-3 text-right">Conversations</th><th className="p-3 text-right">Connected</th><th className="p-3 text-right">Avg call</th>
                  <th className="p-3 text-right">Qualified</th><th className="p-3 text-right">Appointments</th><th className="p-3 text-right">Conversion</th>
                  <th className="p-3 text-right">Positive</th><th className="p-3 text-right">Escalations</th><th className="p-3 text-right">Credits</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {rows.map((r) => (
                  <tr key={r.id} onClick={() => setSelected(r.id)} className={`cursor-pointer hover:bg-muted/50 ${current?.id === r.id ? "bg-muted/60" : ""}`} data-testid={`perf-row-${r.id}`}>
                    <td className="p-3"><div className="font-medium">{r.name}</div><div className="text-xs text-muted-foreground">{[r.role, r.agentId && "voice", r.chatbotId && "chat"].filter(Boolean).join(" · ")}</div></td>
                    <td className="p-3 text-right">{cell(r, "conversations", String(r.kpis.conversations), "Conversations")}<div className="text-xs text-muted-foreground">{r.kpis.calls} calls · {r.kpis.chats} chats</div></td>
                    <td className="p-3 text-right">{cell(r, "connected", String(r.kpis.connected), "Connected calls")}<div className="text-xs text-muted-foreground">{fmt(r.kpis.connectionRate, "%")}</div></td>
                    <td className="p-3 text-right font-mono">{mmss(r.kpis.avgDurationSec)}</td>
                    <td className="p-3 text-right">{cell(r, "qualified", String(r.kpis.qualified), "Qualified leads")}</td>
                    <td className="p-3 text-right">{cell(r, "appointments", String(r.kpis.appointments), "Appointments")}</td>
                    <td className="p-3 text-right">{fmt(r.kpis.conversion, "%")}</td>
                    <td className="p-3 text-right">{fmt(r.kpis.sentimentScore, "%")}{r.kpis.withSentiment > r.kpis.positive && <div className="text-xs">{cell(r, "negative", "negative calls", "Negative calls")}</div>}</td>
                    <td className="p-3 text-right">{cell(r, "escalations", String(r.kpis.escalations), "Escalations")}</td>
                    <td className="p-3 text-right">{r.kpis.credits.toLocaleString("en-US")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </DataCard>

      {current && <Trend employee={current} qs={qs} />}
      <p className="text-xs text-muted-foreground">
        Calls use the same records and rules as campaign analytics (connected = answered by a person; qualified = outcome Interested or Appointment booked). Chats count when the AI answered in the period (its chatbot on any channel, or WhatsApp / email its phone agent sent), once per conversation;
        qualified = a lead from the chat qualified. Escalations: transfers, escalations by the AI and chats handed to a person. Positive: share of calls with a positive sentiment (chats have none).
      </p>
      {drill && <Drill drill={drill} qs={qs} onClose={() => setDrill(null)} />}
    </div>
  );
}

function Trend({ employee, qs }: { employee: Row; qs: string }) {
  const { data, isLoading, error } = useQuery<{ data: { points: TrendPoint[] } }>({ queryKey: [`/api/agent-performance/${employee.id}/trend?${qs}`] });
  const points = (data?.data.points ?? []).map((p) => ({ ...p, day: p.day.slice(5) }));
  // An empty or all-zero period says so (and why it can't load) instead of drawing flat lines at 0.
  const emptyLabel = error ? `Couldn't load the daily numbers: ${errText(error)}` : `No activity yet in this period: ${employee.name} had no calls or chats on these days`;
  return (
    <ChartCard title={`${employee.name}: per day`} description="Conversations (calls and chats on every channel), connected calls and appointments."
      isLoading={isLoading} isEmpty={!points.some((p) => p.conversations)} emptyLabel={emptyLabel} height={260}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={points}>
          <CartesianGrid strokeDasharray="3 3" className="stroke-border/50" vertical={false} />
          <XAxis dataKey="day" tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 11 }} />
          <YAxis allowDecimals={false} tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 11 }} />
          <Tooltip {...tooltip} />
          <Legend />
          <Line type="monotone" dataKey="conversations" name="Conversations" stroke="hsl(var(--chart-1))" strokeWidth={2} dot={false} />
          <Line type="monotone" dataKey="connected" name="Connected calls" stroke="hsl(var(--chart-2))" strokeWidth={2} dot={false} />
          <Line type="monotone" dataKey="appointments" name="Appointments" stroke="hsl(var(--chart-3))" strokeWidth={2} dot={false} />
        </LineChart>
      </ResponsiveContainer>
    </ChartCard>
  );
}

function Drill({ drill, qs, onClose }: { drill: { employee: Row; kpi: KpiKey; label: string }; qs: string; onClose: () => void }) {
  const { data, isLoading } = useQuery<{ data: { total: number; items: Item[] } }>({ queryKey: [`/api/agent-performance/${drill.employee.id}/items?${qs}&kpi=${drill.kpi}`] });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-3xl" data-testid="drill-dialog">
        <DialogHeader><DialogTitle>{drill.employee.name}: {drill.label}</DialogTitle><DialogDescription>{data ? `${data.data.total} conversations` : "Loading…"}</DialogDescription></DialogHeader>
        {isLoading ? <Loader2 className="mx-auto h-5 w-5 animate-spin" /> : (
          <div className="max-h-[60vh] divide-y overflow-y-auto text-sm" data-testid="drill-items">
            {(data?.data.items ?? []).map((i) => (
              <div key={`${i.kind}-${i.id}`} className="flex items-center gap-3 py-2">
                <Badge variant="outline">{CHANNEL_LABEL[i.channel] ?? i.channel}</Badge>
                <div className="min-w-0 flex-1"><div className="truncate font-medium">{i.who || "Unknown"}</div><div className="truncate text-xs text-muted-foreground">{i.detail}</div></div>
                <span className="whitespace-nowrap text-xs text-muted-foreground">{new Date(i.at).toLocaleString()}</span>
                {i.conversationId ? <Link href={`/app/inbox?c=${i.conversationId}`} className="text-xs text-primary underline" data-testid="drill-open">Open</Link> : <span className="w-8" />}
              </div>
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
