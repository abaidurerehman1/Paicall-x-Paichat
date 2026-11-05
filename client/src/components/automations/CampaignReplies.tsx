/**
 * CMP-05: Automations → Replies — replies to campaigns with what the AI made of them and what was done, and the
 * rules (which replies become leads, in which stage, alerts, unsubscribes).
 */
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { MessageSquareReply, Settings2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { DataCard } from "@/components/layout/DataCard";
import { EmptyState } from "@/components/layout/EmptyState";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import { REPLY_INTENTS, REPLY_INTENT_LABEL, type ReplyIntent, type ReplySettings } from "@shared/replies";

type Reply = {
  id: string; channel: string; intent: ReplyIntent | null; confidence: number | null; autoReply: boolean; summary: string | null; actions: string[];
  status: string; error: string | null; createdAt: string; leadId: string | null; conversationId: string; automationId: string | null;
  automationName: string | null; text: string; contactName: string | null;
};

const KEY = "/api/replies";
const INTENT_VARIANT: Partial<Record<ReplyIntent, "default" | "secondary" | "destructive" | "outline">> = {
  interested: "default", question: "secondary", not_interested: "destructive", unsubscribe: "destructive",
};
const POSITIVE_CHOICES: ReplyIntent[] = ["interested", "question", "not_now"];
const refresh = () => queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith(KEY) });

function StageSelect({ value, onChange, stages, allowNone, testId }: { value: string | null; onChange: (v: string | null) => void; stages: Array<{ key: string; name: string }>; allowNone?: boolean; testId: string }) {
  return (
    <Select value={value ?? "none"} onValueChange={(v) => onChange(v === "none" ? null : v)}>
      <SelectTrigger className="w-[190px]" data-testid={testId}><SelectValue /></SelectTrigger>
      <SelectContent>
        {allowNone && <SelectItem value="none">Leave the stage</SelectItem>}
        {stages.map((s) => <SelectItem key={s.key} value={s.key}>{s.name}</SelectItem>)}
        {value && !stages.some((s) => s.key === value) && <SelectItem value={value}>{value.replace(/_/g, " ")}</SelectItem>}
      </SelectContent>
    </Select>
  );
}

function ReplyRules() {
  const { toast } = useToast();
  const { data } = useQuery<{ data: ReplySettings }>({ queryKey: [`${KEY}/settings`], staleTime: 0 });
  const { data: stagesRaw } = useQuery<Array<{ name: string }>>({ queryKey: ["/api/crm/stages"] });
  const stages = (stagesRaw ?? []).map((s) => ({ key: s.name.trim().toLowerCase().replace(/\s+/g, "_"), name: s.name }));
  const [s, setS] = useState<ReplySettings | null>(null);
  useEffect(() => { if (data?.data) setS(data.data); }, [data?.data]);
  const save = useMutation({
    mutationFn: async () => (await apiRequest("PUT", `${KEY}/settings`, s)).json(),
    onSuccess: () => { refresh(); toast({ title: "Reply rules saved" }); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  if (!s) return null;
  const set = (p: Partial<ReplySettings>) => setS({ ...s, ...p });
  return (
    <DataCard icon={Settings2} title="Reply rules" description="Replies to a campaign message (email, SMS, WhatsApp, Messenger) are sorted by the AI. Any real reply stops the person's sequence; out-of-office replies don't.">
      <div className="space-y-4" data-testid="reply-rules">
        <label className="flex items-center gap-2 text-sm"><Switch checked={s.enabled} onCheckedChange={(v) => set({ enabled: v })} data-testid="switch-replies" />Sort replies and act on them</label>
        <div className="grid gap-3 text-sm sm:grid-cols-2">
          <div className="space-y-2">
            <div className="font-medium">Positive replies</div>
            <div className="flex flex-wrap gap-3">
              {POSITIVE_CHOICES.map((i) => (
                <label key={i} className="flex items-center gap-2">
                  <Checkbox checked={s.positiveIntents.includes(i)} data-testid={`check-positive-${i}`}
                    onCheckedChange={(v) => set({ positiveIntents: v ? [...s.positiveIntents, i] : s.positiveIntents.filter((x) => x !== i) })} />
                  {REPLY_INTENT_LABEL[i]}
                </label>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">create / update the lead in <StageSelect value={s.positiveStage} onChange={(v) => v && set({ positiveStage: v })} stages={stages} testId="select-positive-stage" /></div>
          </div>
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2"><span className="w-28">Not now</span><StageSelect value={s.notNowStage} onChange={(v) => set({ notNowStage: v })} stages={stages} allowNone testId="select-notnow-stage" /></div>
            <div className="flex flex-wrap items-center gap-2"><span className="w-28">Not interested</span><StageSelect value={s.notInterestedStage} onChange={(v) => set({ notInterestedStage: v })} stages={stages} allowNone testId="select-notinterested-stage" /></div>
            <div className="flex items-center gap-2"><span className="w-28">Look back</span><Input type="number" min={1} max={365} className="w-24" value={s.lookbackDays} onChange={(e) => set({ lookbackDays: Number(e.target.value) })} data-testid="input-lookback" /> days</div>
          </div>
        </div>
        <div className="flex flex-wrap gap-4 text-sm">
          <label className="flex items-center gap-2"><Switch checked={s.notifyOwner} onCheckedChange={(v) => set({ notifyOwner: v })} />Alert me about positive replies and questions</label>
          <label className="flex items-center gap-2"><Switch checked={s.honourUnsubscribe} onCheckedChange={(v) => set({ honourUnsubscribe: v })} />"Remove me" replies unsubscribe the address</label>
        </div>
        <p className="text-xs text-muted-foreground">Answering the person stays with each channel's AI (Settings → Messaging), which also asks your qualification questions.</p>
        <Button onClick={() => save.mutate()} disabled={save.isPending} data-testid="button-save-reply-rules">Save rules</Button>
      </div>
    </DataCard>
  );
}

export function CampaignReplies() {
  const { toast } = useToast();
  const [intent, setIntent] = useState<string>("all");
  const { data } = useQuery<{ data: { replies: Reply[]; counts: Record<string, number> } }>({
    queryKey: [intent === "all" ? KEY : `${KEY}?intent=${intent}`], refetchInterval: 15_000, staleTime: 0,
  });
  const correct = useMutation({
    mutationFn: async (v: { id: string; intent: string }) => (await apiRequest("POST", `${KEY}/${v.id}/intent`, { intent: v.intent })).json(),
    onSuccess: () => { refresh(); toast({ title: "Corrected — the rules run again with this intent" }); },
    onError: (e) => toast({ title: "Not changed", description: errText(e), variant: "destructive" }),
  });
  const replies = data?.data.replies ?? [];
  const counts = data?.data.counts ?? {};

  return (
    <div className="space-y-4" data-testid="campaign-replies">
      <ReplyRules />
      <div className="flex flex-wrap items-center gap-2" data-testid="reply-counts">
        <span className="text-sm text-muted-foreground">Last 30 days:</span>
        {REPLY_INTENTS.filter((i) => counts[i]).map((i) => <Badge key={i} variant="outline" data-testid={`count-${i}`}>{REPLY_INTENT_LABEL[i]} {counts[i]}</Badge>)}
        {!Object.keys(counts).length && <span className="text-sm text-muted-foreground">no replies yet</span>}
        <div className="ml-auto">
          <Select value={intent} onValueChange={setIntent}>
            <SelectTrigger className="w-[170px]" data-testid="select-reply-filter"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All replies</SelectItem>
              {REPLY_INTENTS.map((i) => <SelectItem key={i} value={i}>{REPLY_INTENT_LABEL[i]}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      </div>
      {!replies.length ? (
        <EmptyState icon={MessageSquareReply} title="No replies to campaigns yet" description="When someone answers a message sent by an automation, the reply shows here with what the AI made of it." />
      ) : (
        <div className="grid gap-2" data-testid="list-replies">
          {replies.map((r) => (
            <Card key={r.id} className="space-y-2 p-3" data-testid={`reply-${r.id}`}>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="font-medium">{r.contactName ?? "Unknown"}</span>
                <Badge variant="outline" className="capitalize">{r.channel}</Badge>
                {r.status === "pending" || r.status === "working"
                  ? <Badge variant="secondary">Sorting…</Badge>
                  : <Badge variant={r.intent ? INTENT_VARIANT[r.intent] ?? "outline" : "outline"} data-testid="reply-intent">{r.intent ? REPLY_INTENT_LABEL[r.intent] : "—"}</Badge>}
                {r.autoReply && <Badge variant="outline">Sequence continues</Badge>}
                <span className="text-xs text-muted-foreground">to {r.automationName ?? "a campaign"} · {new Date(r.createdAt).toLocaleString()}</span>
                <div className="ml-auto flex items-center gap-2">
                  <Select value={r.intent ?? undefined} onValueChange={(v) => correct.mutate({ id: r.id, intent: v })}>
                    <SelectTrigger className="h-8 w-[150px]" data-testid="select-correct-intent"><SelectValue placeholder="Correct…" /></SelectTrigger>
                    <SelectContent>{REPLY_INTENTS.map((i) => <SelectItem key={i} value={i}>{REPLY_INTENT_LABEL[i]}</SelectItem>)}</SelectContent>
                  </Select>
                  <Button asChild size="sm" variant="outline"><Link href={`/app/inbox?c=${r.conversationId}`}>Conversation</Link></Button>
                  {r.leadId && <Button asChild size="sm" variant="outline"><Link href={`/app/crm?lead=${r.leadId}`}>Lead</Link></Button>}
                </div>
              </div>
              <p className="line-clamp-2 text-sm text-muted-foreground">{r.summary || r.text}</p>
              {(r.actions?.length > 0 || r.error) && (
                <div className="flex flex-wrap gap-1 text-xs">
                  {r.actions.map((a) => <Badge key={a} variant="secondary">{a}</Badge>)}
                  {r.error && <span className="text-destructive">{r.error}</span>}
                </div>
              )}
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
