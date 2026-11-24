/**
 * CHT-02: Settings → Messaging → SMS — AI replies to incoming texts (chatbot), the numbers that receive SMS
 * (connect = point the number's SMS webhook here), sender registration notes per country, and this month's
 * metered usage (messages, segments, cost).
 */
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Bot, MessageSquare, Wallet } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { DataCard } from "@/components/layout/DataCard";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import type { SmsSettings } from "@shared/sms";

type SmsNumber = { id: string; provider: "twilio" | "plivo"; phone: string; name: string | null; status: string | null; sms: boolean };
type NumbersData = { numbers: SmsNumber[]; webhookUrls: { twilio: string; plivo: string }; guidance: Array<{ region: string; note: string }> };
type Usage = { month: string; currency: string; byDirection: Array<{ direction: string; messages: number; segments: number; cost: number }>; total: { messages: number; segments: number; cost: number } };

// The AI employees card shows the SMS main employee, so it reloads too.
const refresh = () => queryClient.invalidateQueries({ predicate: (q) => /^\/api\/(sms|ai-routing)/.test(String(q.queryKey[0])) });

export function SmsChannel() {
  const { toast } = useToast();
  const { data: settings } = useQuery<{ data: SmsSettings }>({ queryKey: ["/api/sms/settings"], staleTime: 0 });
  const { data: numbers } = useQuery<{ data: NumbersData }>({ queryKey: ["/api/sms/numbers"], staleTime: 0 });
  const { data: usage } = useQuery<{ data: Usage }>({ queryKey: ["/api/sms/usage"], staleTime: 0 });
  const { data: botsRaw } = useQuery<any>({ queryKey: ["/api/chat-platform/chatbots"] });
  const bots: Array<{ id: string; name: string }> = (Array.isArray(botsRaw) ? botsRaw : botsRaw?.data ?? []).map((b: any) => ({ id: String(b.id), name: String(b.name) }));
  const [s, setS] = useState<SmsSettings | null>(null);
  useEffect(() => { if (settings?.data) setS(settings.data); }, [settings?.data]);
  const [showGuide, setShowGuide] = useState(false);

  const save = useMutation({
    mutationFn: async () => (await apiRequest("PUT", "/api/sms/settings", s)).json(),
    onSuccess: () => { refresh(); toast({ title: s?.aiEnabled ? "The AI now answers SMS" : "SMS settings saved" }); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  const connect = useMutation({
    mutationFn: async (id: string) => (await apiRequest("POST", `/api/sms/numbers/${id}/connect`)).json(),
    onSuccess: (r) => toast({ title: "Incoming SMS connected", description: `${r.data.phone} now sends texts here.` }),
    onError: (e) => toast({ title: "Not connected", description: errText(e), variant: "destructive" }),
  });
  const list = numbers?.data.numbers ?? [];

  return (
    <div className="space-y-6" data-testid="sms-channel">
      <DataCard icon={Bot} title="SMS conversations" description="Texts to your numbers appear in the Inbox. The AI can answer them (same knowledge, handover and qualification rules as WhatsApp). STOP stops every text to that number at once; START undoes it.">
        {s && (
          <div className="space-y-3" data-testid="sms-ai">
            <div className="grid gap-3 sm:grid-cols-[auto_1fr] sm:items-center">
              <label className="flex items-center gap-2 text-sm"><Switch checked={s.aiEnabled} onCheckedChange={(v) => setS({ ...s, aiEnabled: v })} data-testid="switch-sms-ai" />AI answers</label>
              <Select value={s.chatbotId ?? undefined} onValueChange={(v) => setS({ ...s, chatbotId: v })}>
                <SelectTrigger data-testid="select-sms-bot"><SelectValue placeholder={bots.length ? "Choose the chatbot" : "Create a chatbot first"} /></SelectTrigger>
                <SelectContent>{bots.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1 text-sm">
                <span className="text-muted-foreground">Default sending number (staff replies and new conversations)</span>
                <Select value={s.defaultNumberId ?? "__first"} onValueChange={(v) => setS({ ...s, defaultNumberId: v === "__first" ? null : v })}>
                  <SelectTrigger data-testid="select-sms-default-number"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__first">The first number</SelectItem>
                    {list.map((n) => <SelectItem key={n.id} value={n.id}>{n.phone} ({n.provider})</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1 text-sm">
                <span className="text-muted-foreground">Longest AI reply (segments of 160 characters)</span>
                <Input type="number" min={1} max={10} value={s.maxReplySegments} onChange={(e) => setS({ ...s, maxReplySegments: Number(e.target.value) })} />
              </div>
            </div>
            <div className="flex justify-end"><Button onClick={() => save.mutate()} disabled={save.isPending || (s.aiEnabled && !s.chatbotId)} data-testid="button-sms-save">Save</Button></div>
          </div>
        )}
      </DataCard>

      <DataCard icon={MessageSquare} title="Numbers that receive SMS" description="Connect a number to send its incoming texts here (sets the number's SMS webhook at Twilio / Plivo).">
        <div className="space-y-2" data-testid="sms-numbers">
          {!list.length && <p className="text-sm text-muted-foreground">No phone numbers yet. Buy one in Phone numbers.</p>}
          {list.map((n) => (
            <div key={n.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-2 text-sm" data-testid={`sms-number-${n.id}`}>
              <span className="flex items-center gap-2">
                <span className="font-medium">{n.phone}</span>
                <Badge variant="outline">{n.provider === "twilio" ? "Twilio" : "Plivo"}</Badge>
                {!n.sms && <Badge variant="destructive">No SMS</Badge>}
                {n.name && <span className="text-muted-foreground">{n.name}</span>}
              </span>
              <Button size="sm" variant="outline" disabled={!n.sms || connect.isPending} onClick={() => connect.mutate(n.id)} data-testid={`button-sms-connect-${n.id}`}>Connect incoming SMS</Button>
            </div>
          ))}
          {numbers?.data && (
            <p className="text-xs text-muted-foreground">
              To set it by hand: Twilio → the number → Messaging → "A message comes in" = <code>{numbers.data.webhookUrls.twilio}</code>; Plivo → the number's
              application → Message URL = <code>{numbers.data.webhookUrls.plivo}</code> (POST).
            </p>
          )}
          <button type="button" className="text-xs text-primary underline" onClick={() => setShowGuide(!showGuide)}>{showGuide ? "Hide" : "Show"} sender registration by country</button>
          {showGuide && (
            <ul className="space-y-1 text-xs" data-testid="sms-guidance">
              {numbers?.data.guidance.map((g) => <li key={g.region}><span className="font-medium">{g.region}:</span> {g.note}</li>)}
            </ul>
          )}
        </div>
      </DataCard>

      <DataCard icon={Wallet} title="SMS usage this month" description="Every text sent or received, by segment (160 GSM characters, or 70 with emoji / non-Latin letters), at your rate card.">
        {usage?.data && (
          <div className="flex flex-wrap gap-6 text-sm" data-testid="sms-usage">
            {usage.data.byDirection.map((d) => (
              <div key={d.direction}><div className="text-muted-foreground capitalize">{d.direction}</div><div className="font-medium">{d.messages} texts · {d.segments} segments · ${d.cost.toFixed(4)}</div></div>
            ))}
            <div><div className="text-muted-foreground">Total</div><div className="font-semibold" data-testid="sms-usage-total">${usage.data.total.cost.toFixed(4)}</div></div>
          </div>
        )}
      </DataCard>
    </div>
  );
}
