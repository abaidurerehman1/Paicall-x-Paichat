/**
 * HHO-05 on Properties → Concierge: switch the guest concierge on, the scheduled messages (each on
 * / off, when, the template), approval mode and escalation — and the outbox: messages waiting for
 * the host's OK (edit, send, reject), sent and failed ones.
 */
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Loader2, Send } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import { HH } from "@/components/holiday-homes/shared";
import { CONCIERGE_MESSAGES, CONCIERGE_MESSAGE_LABEL, type ConciergeConfig, type ConciergeMessage } from "@shared/concierge";

type OutboxItem = {
  id: string; kind: string; label: string; body: string; status: string; channel: string | null; error: string | null; dueAt: string | null;
  sentAt: string | null; guestName: string | null; propertyName: string | null; createdAt: string;
};

const WHEN: Record<ConciergeMessage, { days?: string; hint: string }> = {
  confirmation: { hint: "As soon as a booking comes in." },
  pre_arrival: { days: "Days before arrival", hint: "At this local time." },
  check_in: { hint: "On the arrival day, with the door code / access details and Wi-Fi." },
  mid_stay: { days: "For stays of at least (nights)", hint: "In the middle of the stay." },
  checkout_reminder: { days: "Days before check-out", hint: "At this local time." },
  review_request: { days: "Days after check-out", hint: "At this local time." },
};
const PLACEHOLDERS = "{guest_name} {property_name} {check_in_date} {check_in_time} {check_out_date} {check_out_time} {address} {access} {door_code} {wifi_name} {wifi_password} {check_in_instructions} {check_out_instructions} {house_rules} {business}";
const TONE: Record<string, "default" | "secondary" | "destructive" | "outline"> = { pending_approval: "secondary", sent: "default", failed: "destructive", rejected: "outline", sending: "secondary" };
const STATUS: Record<string, string> = { pending_approval: "Waiting for you", sent: "Sent", failed: "Not sent", rejected: "Rejected", sending: "Sending" };
const refresh = () => queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith(HH) });

function Outbox() {
  const { toast } = useToast();
  const [status, setStatus] = useState("waiting");
  const { data } = useQuery<{ data: OutboxItem[] }>({ queryKey: [`${HH}/concierge/outbox${status === "waiting" ? "" : `?status=${status}`}`], refetchInterval: 15_000 });
  const [edits, setEdits] = useState<Record<string, string>>({});
  const send = useMutation({
    mutationFn: async (m: OutboxItem) => (await apiRequest("POST", `${HH}/concierge/outbox/${m.id}/send`, edits[m.id] && edits[m.id] !== m.body ? { body: edits[m.id] } : {})).json(),
    onSuccess: () => { refresh(); toast({ title: "Sent to the guest" }); },
    onError: (e) => toast({ title: "Not sent", description: errText(e), variant: "destructive" }),
  });
  const reject = useMutation({
    mutationFn: async (m: OutboxItem) => (await apiRequest("POST", `${HH}/concierge/outbox/${m.id}/reject`, {})).json(),
    onSuccess: () => { refresh(); toast({ title: "Rejected — not sent" }); },
    onError: (e) => toast({ title: "Not changed", description: errText(e), variant: "destructive" }),
  });
  const items = data?.data ?? [];
  return (
    <Card className="p-4 space-y-3" data-testid="concierge-outbox">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><h2 className="font-semibold">Outbox</h2><p className="text-xs text-muted-foreground">Every message is also in the inbox, in the guest's conversation.</p></div>
        <Tabs value={status} onValueChange={setStatus}>
          <TabsList><TabsTrigger value="waiting" data-testid="tab-outbox-waiting">Waiting</TabsTrigger><TabsTrigger value="sent">Sent</TabsTrigger><TabsTrigger value="all">All</TabsTrigger></TabsList>
        </Tabs>
      </div>
      {!items.length ? <p className="text-sm text-muted-foreground" data-testid="outbox-empty">Nothing here.</p> : (
        <ul className="divide-y">
          {items.map((m) => (
            <li key={m.id} className="py-3 space-y-2" data-testid={`outbox-${m.id}`}>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="font-medium">{m.label}</span><span className="text-muted-foreground">{[m.guestName, m.propertyName, m.channel].filter(Boolean).join(" · ")}</span>
                <Badge variant={TONE[m.status] ?? "outline"}>{STATUS[m.status] ?? m.status}</Badge>
                <span className="text-xs text-muted-foreground">{new Date(m.sentAt ?? m.createdAt).toLocaleString()}</span>
              </div>
              {m.status === "pending_approval" ? (
                <>
                  <Textarea rows={Math.min(8, m.body.split("\n").length + 1)} value={edits[m.id] ?? m.body} onChange={(e) => setEdits({ ...edits, [m.id]: e.target.value })} data-testid={`outbox-body-${m.id}`} />
                  <div className="flex gap-2">
                    <Button size="sm" onClick={() => send.mutate(m)} disabled={send.isPending} data-testid={`button-outbox-send-${m.id}`}><Send className="h-4 w-4 mr-1" />Send</Button>
                    <Button size="sm" variant="ghost" onClick={() => reject.mutate(m)} disabled={reject.isPending}>Reject</Button>
                  </div>
                </>
              ) : (
                <p className="text-sm whitespace-pre-wrap text-muted-foreground">{m.body}</p>
              )}
              {m.error && <p className="text-xs text-destructive">{m.error}</p>}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export function ConciergeTab() {
  const { toast } = useToast();
  const { data } = useQuery<{ data: { concierge: ConciergeConfig } }>({ queryKey: [`${HH}/settings`] });
  const [draft, setDraft] = useState<ConciergeConfig | null>(null);
  const c = draft ?? data?.data.concierge ?? null;
  const save = useMutation({
    mutationFn: async () => (await apiRequest("PUT", `${HH}/settings`, { concierge: c })).json(),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: [`${HH}/settings`] }); setDraft(null); toast({ title: "Concierge saved" }); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  if (!c) return <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />;
  const set = (next: Partial<ConciergeConfig>) => setDraft({ ...c, ...next });
  const setMsg = (k: ConciergeMessage, next: Partial<ConciergeConfig["messages"][ConciergeMessage]>) => set({ messages: { ...c.messages, [k]: { ...c.messages[k], ...next } } });
  return (
    <div className="space-y-4">
      <Card className="p-4 space-y-4" data-testid="concierge-settings">
        <div>
          <h2 className="font-semibold">Guest concierge</h2>
          <p className="text-sm text-muted-foreground">
            The AI keeps guests informed on the channel they use (booking platform, WhatsApp, else email): scheduled messages with each property's details,
            Wi-Fi answers from your property data, and requests you decide (early check-in, discounts …) passed to you — never promised.
          </p>
        </div>
        <div className="space-y-2">
          <label className="flex items-center gap-2 text-sm"><Switch checked={c.enabled} onCheckedChange={(v) => set({ enabled: v })} data-testid="switch-concierge" />Concierge on</label>
          <label className="flex items-start gap-2 text-sm">
            <Switch checked={c.approvalMode} onCheckedChange={(v) => set({ approvalMode: v })} data-testid="switch-approval-mode" />
            <span>Approval mode<span className="block text-xs text-muted-foreground">Scheduled messages and the AI's replies wait in the outbox for your OK. Good while you get to know it.</span></span>
          </label>
          <label className="flex items-start gap-2 text-sm">
            <Switch checked={c.escalate} onCheckedChange={(v) => set({ escalate: v })} />
            <span>Pass requests to me<span className="block text-xs text-muted-foreground">Early check-in, late check-out, discounts, refunds, extra guests, pets, events, date changes: the guest is told you'll reply, and you're alerted.</span></span>
          </label>
        </div>
        <div className="space-y-4">
          {CONCIERGE_MESSAGES.map((k) => (
            <div key={k} className="rounded-md border p-3 space-y-2" data-testid={`concierge-${k}`}>
              <div className="flex flex-wrap items-center gap-3">
                <label className="flex items-center gap-2 text-sm font-medium"><Switch checked={c.messages[k].enabled} onCheckedChange={(v) => setMsg(k, { enabled: v })} />{CONCIERGE_MESSAGE_LABEL[k]}</label>
                {k !== "confirmation" && <Input type="time" className="w-28 h-8" value={c.messages[k].time} onChange={(e) => setMsg(k, { time: e.target.value })} aria-label="Time" />}
                {WHEN[k].days && (
                  <label className="flex items-center gap-1 text-xs text-muted-foreground">{WHEN[k].days}
                    <Input type="number" min={0} max={30} className="w-16 h-8" value={c.messages[k].days} onChange={(e) => setMsg(k, { days: Number(e.target.value) })} />
                  </label>
                )}
                <span className="text-xs text-muted-foreground">{WHEN[k].hint}</span>
              </div>
              <Textarea rows={3} value={c.messages[k].template} onChange={(e) => setMsg(k, { template: e.target.value })} data-testid={`template-${k}`} />
            </div>
          ))}
          <p className="text-xs text-muted-foreground"><Label className="text-xs">Placeholders:</Label> {PLACEHOLDERS}. A line whose details are missing is left out. Messages are translated into the guest's language when they write in another.</p>
        </div>
        <div className="flex justify-end"><Button onClick={() => save.mutate()} disabled={!draft || save.isPending} data-testid="button-save-concierge">{save.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}Save</Button></div>
      </Card>
      <Outbox />
    </div>
  );
}
