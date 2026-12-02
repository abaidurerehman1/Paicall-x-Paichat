/**
 * DSH-03: /app/briefing — "What's happening today?": holiday homes (check-ins / check-outs, cleaning and who
 * does it, guest issues, maintenance jobs, quotes, low stock), yesterday's calling results per campaign and
 * what waits for you. Pick another day; schedule the briefing by email / WhatsApp at a set time.
 */
import { useState } from "react";
import { Link } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CalendarClock, Loader2, Send, Sun } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { PageHeader } from "@/components/layout/PageHeader";
import { ApiError, apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import { splitChosenChannels } from "@shared/briefing";
import type {
  Briefing, BriefingChannel, BriefingReadiness, BriefingSchedule, BriefingSendResult, BriefingStay, BriefingTask, BriefingTicket,
} from "@shared/briefing";

const CHANNEL_NAME: Record<BriefingChannel, string> = { email: "Email", whatsapp: "WhatsApp" };
const names = (list: BriefingChannel[]) => list.map((c) => CHANNEL_NAME[c]).join(" and ");

/** A channel that can't send: asked about before sending (see ScheduleCard). */
type SendQuestion = { ready: BriefingChannel[]; notReady: BriefingChannel[]; readiness: BriefingReadiness };

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function Stat({ label, value, href, warn }: { label: string; value: number; href?: string; warn?: boolean }) {
  const body = (
    <div className={`rounded-lg border p-3 ${warn && value > 0 ? "border-amber-500/60" : ""}`}>
      <div className="text-2xl font-semibold" data-testid={`stat-${label.toLowerCase().replace(/\W+/g, "-")}`}>{value}</div>
      <div className="text-xs text-muted-foreground">{label}</div>
    </div>
  );
  return href ? <Link href={href} className="block hover-elevate rounded-lg">{body}</Link> : body;
}

function Stays({ title, rows }: { title: string; rows: BriefingStay[] }) {
  return (
    <div>
      <h3 className="mb-1 text-sm font-semibold">{title} ({rows.length})</h3>
      {!rows.length ? <p className="text-sm text-muted-foreground">None</p> : (
        <ul className="space-y-1 text-sm">{rows.map((s) => <li key={s.id}>{s.guest} — {s.property}{s.time ? ` · ${s.time}` : ""}{s.guests ? ` · ${s.guests} guests` : ""}</li>)}</ul>
      )}
    </div>
  );
}

function Tasks({ rows }: { rows: BriefingTask[] }) {
  if (!rows.length) return <p className="text-sm text-muted-foreground">No cleaning today</p>;
  return (
    <ul className="space-y-1 text-sm">
      {rows.map((t) => (
        <li key={t.id} className="flex flex-wrap items-center gap-2">
          <Link href={`/app/tasks/${t.id}`} className="text-primary hover:underline">#{t.number} {t.title}</Link>
          {t.assignee ? <span className="text-muted-foreground">{t.assignee}</span> : <Badge variant="destructive">Not assigned</Badge>}
          <Badge variant="outline">{t.status.replace(/_/g, " ")}</Badge>
        </li>
      ))}
    </ul>
  );
}

function Tickets({ rows, empty }: { rows: BriefingTicket[]; empty: string }) {
  if (!rows.length) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="space-y-1 text-sm">
      {rows.map((t) => (
        <li key={t.id} className="flex flex-wrap items-center gap-2">
          <Link href={`/app/maintenance/${t.id}`} className="text-primary hover:underline">#{t.number} {t.title}</Link>
          {t.property && <span className="text-muted-foreground">{t.property}</span>}
          {t.supplier && <span className="text-muted-foreground">· {t.supplier}</span>}
          {t.urgency === "emergency" && <Badge variant="destructive">Emergency</Badge>}
        </li>
      ))}
    </ul>
  );
}

/** One line per chosen channel: "Email: sent to …" / "WhatsApp: not sent — <reason>". */
function ChannelResults({ result }: { result: BriefingSendResult }) {
  const lines = Object.values(result.channels ?? {});
  if (!lines.length) return <>{result.errors.join(" ")}</>;
  return <ul className="space-y-1">{lines.map((r) => <li key={r.message} data-testid="briefing-send-channel">{r.message}</li>)}</ul>;
}

function ScheduleCard() {
  const { toast } = useToast();
  const { data } = useQuery<{ data: BriefingSchedule }>({ queryKey: ["/api/briefing/schedule"] });
  const [draft, setDraft] = useState<BriefingSchedule | null>(null);
  const [question, setQuestion] = useState<SendQuestion | null>(null);
  const [checking, setChecking] = useState(false);
  const s = draft ?? data?.data ?? null;
  const save = useMutation({
    mutationFn: async () => (await apiRequest("PUT", "/api/briefing/schedule", s)).json(),
    onSuccess: () => { setDraft(null); queryClient.invalidateQueries({ queryKey: ["/api/briefing/schedule"] }); toast({ title: "Briefing schedule saved" }); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  // Sends exactly what's on screen: unsaved changes are saved first (the server sends with the saved settings).
  // `only`: send on these of the chosen channels this time ("continue with email only").
  const sendNow = useMutation({
    mutationFn: async (only?: BriefingChannel[]) => {
      if (draft) {
        await apiRequest("PUT", "/api/briefing/schedule", draft);
        setDraft(null);
        queryClient.invalidateQueries({ queryKey: ["/api/briefing/schedule"] });
      }
      return (await apiRequest("POST", "/api/briefing/schedule/send", only ? { only } : undefined)).json() as Promise<{ data: BriefingSendResult }>;
    },
    onSuccess: (r) => {
      const partly = r.data.errors.length > 0;
      toast({ title: partly ? "Briefing partly sent" : "Briefing sent", description: <ChannelResults result={r.data} />, ...(partly ? { variant: "destructive" as const } : {}) });
    },
    // Nothing sent: the 400 still says per channel why; any other error shows the server's own message.
    onError: (e) => {
      const result: BriefingSendResult | undefined = e instanceof ApiError ? e.data?.data : undefined;
      toast({ title: "Briefing not sent", description: result?.channels ? <ChannelResults result={result} /> : errText(e), variant: "destructive" });
    },
  });
  // Checks the chosen channels first: one that can't send (WhatsApp not connected, no address) is asked about
  // ("continue with email only?") instead of failing after the click. If the check itself fails, the send goes
  // ahead and its result says per channel what happened.
  const startSend = async () => {
    if (!s) return;
    setChecking(true);
    try {
      const readiness = ((await (await apiRequest("GET", "/api/briefing/schedule/readiness")).json()) as { data: BriefingReadiness }).data;
      const split = splitChosenChannels(s.channels, readiness);
      if (split.notReady.length) return setQuestion({ ...split, readiness });
    } catch {
      /* the send reports per channel */
    } finally {
      setChecking(false);
    }
    sendNow.mutate(undefined);
  };

  if (!s) return null;
  const noChannel = !s.channels.email && !s.channels.whatsapp;
  const settingsTab = question?.notReady.includes("whatsapp") && question.readiness.whatsapp.reason?.includes("Messaging") ? "messaging" : "notifications";
  return (
    <Card className="space-y-3 p-4" data-testid="briefing-schedule">
      <div className="flex items-center gap-2"><CalendarClock className="h-4 w-4" /><h2 className="font-semibold">Morning briefing</h2></div>
      <label className="flex items-center gap-2 text-sm"><Switch checked={s.enabled} onCheckedChange={(v) => setDraft({ ...s, enabled: v })} data-testid="switch-briefing-enabled" />Send me this briefing automatically</label>
      <div className="flex flex-wrap items-end gap-4">
        <div className="space-y-1"><Label>At</Label><Input type="time" className="w-32" value={s.time} onChange={(e) => setDraft({ ...s, time: e.target.value })} data-testid="input-briefing-time" /></div>
        <div className="space-y-1">
          <Label>On</Label>
          <div className="flex gap-1">
            {DAYS.map((d, i) => (
              <Button key={d} type="button" size="sm" variant={s.days.includes(i) ? "default" : "outline"} className="h-8 w-11 px-0"
                onClick={() => setDraft({ ...s, days: s.days.includes(i) ? s.days.filter((x) => x !== i) : [...s.days, i].sort() })}>{d}</Button>
            ))}
          </div>
        </div>
      </div>
      <div className="flex flex-wrap gap-4 text-sm">
        <label className="flex items-center gap-2"><Switch checked={s.channels.email} onCheckedChange={(v) => setDraft({ ...s, channels: { ...s.channels, email: v } })} data-testid="switch-briefing-email" />Email</label>
        <label className="flex items-center gap-2"><Switch checked={s.channels.whatsapp} onCheckedChange={(v) => setDraft({ ...s, channels: { ...s.channels, whatsapp: v } })} data-testid="switch-briefing-whatsapp" />WhatsApp</label>
      </div>
      <p className="text-xs text-muted-foreground">Sent to the alert email / phone in Settings → Notifications (or your account email and approvals WhatsApp number).</p>
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={startSend} disabled={checking || sendNow.isPending || save.isPending || noChannel}
          title={noChannel ? "Turn on email or WhatsApp" : undefined} data-testid="button-briefing-send">
          {checking || sendNow.isPending ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Send className="h-4 w-4 mr-2" />}{draft ? "Save & send now" : "Send now"}
        </Button>
        <Button onClick={() => save.mutate()} disabled={!draft || save.isPending} data-testid="button-briefing-save">Save</Button>
      </div>

      <AlertDialog open={!!question} onOpenChange={(open) => !open && setQuestion(null)}>
        <AlertDialogContent data-testid="dialog-briefing-channel-question">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {question && `${names(question.notReady)} ${question.notReady.length > 1 ? "aren't" : "isn't"} ready`}
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2">
                <ul className="list-disc pl-5">
                  {question?.notReady.map((c) => <li key={c}>{CHANNEL_NAME[c]}: {question.readiness[c].reason}</li>)}
                </ul>
                <p>
                  {question?.ready.length
                    ? `Would you like to send the briefing by ${names(question.ready).toLowerCase()} only?`
                    : "The briefing can't be sent yet. Set it up first, then send again."}
                </p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="button-briefing-question-cancel">{question?.ready.length ? "Cancel" : "Close"}</AlertDialogCancel>
            {question?.ready.length ? (
              <AlertDialogAction onClick={() => { const only = question.ready; setQuestion(null); sendNow.mutate(only); }} data-testid="button-briefing-send-ready-only">
                Send by {names(question.ready).toLowerCase()} only
              </AlertDialogAction>
            ) : (
              <AlertDialogAction asChild>
                <Link href={`/app/settings?tab=${settingsTab}`} data-testid="link-briefing-setup">Open settings</Link>
              </AlertDialogAction>
            )}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

export default function BriefingPage() {
  const [date, setDate] = useState("");
  const { data, isLoading } = useQuery<{ data: Briefing & { text: string } }>({ queryKey: [date ? `/api/briefing?date=${date}` : "/api/briefing"], staleTime: 60_000, refetchOnMount: true });
  const b = data?.data;
  const h = b?.holidayHomes;
  const s = b?.sales;
  const w = b?.work;

  return (
    <div className="space-y-6" data-testid="briefing-page">
      <PageHeader icon={Sun} title="Briefing" description={b ? `What's happening on ${b.date} (${b.timezone}).` : "What's happening today."}
        actions={<Input type="date" className="w-44" value={date || b?.date || ""} onChange={(e) => setDate(e.target.value)} data-testid="input-briefing-date" />} />

      {isLoading || !b || !w ? <div className="flex justify-center p-10"><Loader2 className="h-5 w-5 animate-spin" /></div> : (
        <>
          <Card className="p-4">
            <h2 className="mb-3 font-semibold">Waiting for you</h2>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
              <Stat label="Approvals" value={w.pendingApprovals} href="/app/approvals" warn />
              <Stat label="Expenses to approve" value={w.expensesToApprove} href="/app/finance/approvals" warn />
              <Stat label="Overdue tasks" value={w.overdueTasks} href="/app/attention" warn />
              <Stat label="Tasks due today" value={w.tasksDueToday} href="/app/tasks" />
              <Stat label="Conversations waiting" value={w.conversationsWaiting} href="/app/inbox" warn />
              <Stat label="Finance checks" value={w.financeFlagsOpen} href="/app/finance/checks" warn />
            </div>
            {w.expensesYesterday.count > 0 && (
              <p className="mt-3 text-sm text-muted-foreground">Expenses recorded yesterday: {w.expensesYesterday.count} ({w.expensesYesterday.totals.map((t) => `${t.amount.toLocaleString()} ${t.currency}`).join(", ")})</p>
            )}
          </Card>

          {h && (
            <Card className="space-y-4 p-4" data-testid="briefing-holiday-homes">
              <h2 className="font-semibold">Holiday homes</h2>
              <div className="grid gap-4 md:grid-cols-2">
                <Stays title="Check-ins" rows={h.checkIns} />
                <Stays title="Check-outs" rows={h.checkOuts} />
              </div>
              <div>
                <h3 className="mb-1 text-sm font-semibold">Cleaning today ({h.cleaning.length}){h.unassignedCleaning > 0 && <span className="text-destructive"> · {h.unassignedCleaning} not assigned</span>}</h3>
                <Tasks rows={h.cleaning} />
              </div>
              <div className="grid gap-4 md:grid-cols-2">
                <div>
                  <h3 className="mb-1 text-sm font-semibold">New guest issues ({h.newIssues.length}) · {h.openIssues} open{h.emergencies > 0 && <span className="text-destructive"> · {h.emergencies} emergency</span>}</h3>
                  <Tickets rows={h.newIssues} empty="No new issues since yesterday" />
                </div>
                <div>
                  <h3 className="mb-1 text-sm font-semibold">Maintenance jobs today ({h.maintenanceToday.length})</h3>
                  <Tickets rows={h.maintenanceToday} empty="No jobs booked today" />
                </div>
              </div>
              <p className="text-sm text-muted-foreground">Supplier quotes being collected: {h.quoteRoundsOpen} · Properties low on supplies: {h.lowStockProperties}</p>
            </Card>
          )}

          {s && (
            <Card className="space-y-3 p-4" data-testid="briefing-sales">
              <h2 className="font-semibold">Calling — {s.period.label}</h2>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
                <Stat label="Calls" value={s.totals.calls} />
                <Stat label="Connected" value={s.totals.connected} />
                <Stat label="Interested" value={s.totals.interested} />
                <Stat label="Appointments" value={s.totals.appointments} />
                <Stat label="Follow-ups needed" value={s.totals.followUps} />
                <Stat label="Need a person" value={s.totals.needsHuman} href="/app/crm" warn />
                <Stat label="New leads" value={s.newLeads} href="/app/crm" />
              </div>
              {s.campaigns.length > 0 && (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="text-left text-muted-foreground"><tr><th className="py-1 pr-3 font-medium">Campaign</th><th className="px-2 font-medium">Calls</th><th className="px-2 font-medium">Connected</th><th className="px-2 font-medium">Interested</th><th className="px-2 font-medium">Appointments</th><th className="px-2 font-medium">Follow-ups</th></tr></thead>
                    <tbody>{s.campaigns.map((c) => (
                      <tr key={c.campaignId} className="border-t"><td className="py-1 pr-3"><Link href={`/app/campaigns/${c.campaignId}`} className="text-primary hover:underline">{c.name}</Link></td><td className="px-2">{c.calls}</td><td className="px-2">{c.connected}</td><td className="px-2">{c.interested}</td><td className="px-2">{c.appointments}</td><td className="px-2">{c.followUps}</td></tr>
                    ))}</tbody>
                  </table>
                </div>
              )}
              {!s.campaigns.length && <p className="text-sm text-muted-foreground">No campaign calls on that day.</p>}
            </Card>
          )}
        </>
      )}

      <ScheduleCard />
    </div>
  );
}
