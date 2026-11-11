/**
 * PRO-05: web research on company websites (start for websites or for the search's prospects, progress, Stop) and the
 * review queue: facts below the confidence bar wait here, each with the page and the words it came from.
 * PRO-07: the reply-handling policy (what the AI does when prospects answer).
 */
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CheckCircle2, ExternalLink, Loader2, StopCircle, WebResearch, XCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import type { ProspectReplyPolicy } from "@shared/prospect-replies";
import { refreshProspects } from "./ProspectReview";

type Job = {
  id: string; status: string; targets: Array<{ domain: string }>; minConfidence: number; error: string | null; createdAt: string;
  progress: { sites?: number; done?: number; pages?: number; found?: number; added?: number; toReview?: number; skipped?: Array<{ url: string; reason: string }> };
};
type FindingRow = { id: string; prospectName: string | null; domain: string; field: string; value: string; confidence: number; sourceUrl: string; quote: string | null; status: string };

const STATUS: Record<string, string> = { queued: "Waiting", running: "Reading…", completed: "Done", cancelled: "Stopped", failed: "Failed" };

export function ResearchPanel({ searchId }: { searchId?: string }) {
  const { toast } = useToast();
  const q = searchId ? `?searchId=${searchId}` : "";
  const { data: jobs } = useQuery<{ data: Job[] }>({
    queryKey: [`/api/prospecting/research${q}`], staleTime: 0,
    refetchInterval: (x) => ((x.state.data as any)?.data?.some((j: Job) => ["queued", "running"].includes(j.status)) ? 2000 : false),
  });
  const { data: findings } = useQuery<{ data: FindingRow[] }>({ queryKey: [`/api/prospecting/research-findings?status=pending${searchId ? `&searchId=${searchId}` : ""}`], staleTime: 0, refetchInterval: 5000 });
  const [domains, setDomains] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const start = useMutation({
    mutationFn: async (body: Record<string, unknown>) => (await apiRequest("POST", "/api/prospecting/research", { ...body, searchId })).json(),
    onSuccess: () => { setDomains(""); refreshProspects(); toast({ title: "Research started", description: "Only the listed websites are read, politely (robots.txt, a few pages each)." }); },
    onError: (e) => toast({ title: "Not started", description: errText(e), variant: "destructive" }),
  });
  const searchProspects = useQuery<{ data: Array<{ id: string; fields: Record<string, string> }> }>({
    queryKey: [`/api/prospecting/prospects?searchId=${searchId}&pageSize=200&field=website&value=.`], enabled: !!searchId, staleTime: 0,
  });
  const stop = useMutation({
    mutationFn: async (id: string) => (await apiRequest("POST", `/api/prospecting/research/${id}/stop`)).json(),
    onSuccess: () => { refreshProspects(); toast({ title: "Stopped" }); },
    onError: (e) => toast({ title: "Not stopped", description: errText(e), variant: "destructive" }),
  });
  const decide = useMutation({
    mutationFn: async (decision: "accept" | "reject") => (await apiRequest("POST", "/api/prospecting/research-findings/decide", { ids: [...picked], decision })).json(),
    onSuccess: (r, d) => { setPicked(new Set()); refreshProspects(); toast({ title: d === "accept" ? `${r.data.done} added to prospects` : `${r.data.done} rejected`, description: r.data.refused ? `${r.data.refused} refused (opted out or no prospect)` : undefined }); },
    onError: (e) => toast({ title: "Not done", description: errText(e), variant: "destructive" }),
  });
  const withSite = searchProspects.data?.data ?? [];
  const pending = findings?.data ?? [];
  return (
    <div className="space-y-4" data-testid="research-panel">
      <Card className="space-y-3 p-4">
        <div>
          <h3 className="font-semibold">Research company websites</h3>
          <p className="text-sm text-muted-foreground">The AI reads only the websites listed here (home, contact, about and team pages), checks robots.txt before every page, waits between pages, and records the page each fact comes from. Facts it isn't sure about wait for your review.</p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-[280px] flex-1 space-y-1"><Label>Websites (one per line or comma separated)</Label>
            <Textarea rows={2} value={domains} onChange={(e) => setDomains(e.target.value)} placeholder="acme-properties.ae, bayhomes.com" data-testid="input-research-domains" /></div>
          <Button onClick={() => start.mutate({ domains })} disabled={!domains.trim() || start.isPending} data-testid="button-research-domains"><WebResearch className="mr-1 h-4 w-4" />Research these</Button>
          {searchId && <Button variant="outline" onClick={() => start.mutate({ prospectIds: withSite.map((p) => p.id) })} disabled={!withSite.length || start.isPending} data-testid="button-research-search">Research the {withSite.length} prospects with a website</Button>}
        </div>
      </Card>

      {(jobs?.data ?? []).length > 0 && (
        <Card className="space-y-2 p-4" data-testid="research-jobs">
          <h3 className="font-semibold">Jobs</h3>
          {(jobs?.data ?? []).map((j) => (
            <div key={j.id} className="rounded-md border p-2 text-sm" data-testid={`research-job-${j.id}`}>
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={j.status === "failed" ? "destructive" : j.status === "completed" ? "default" : "secondary"} data-testid={`research-status-${j.id}`}>{STATUS[j.status] ?? j.status}</Badge>
                <span className="truncate">{j.targets.map((t) => t.domain).join(", ")}</span>
                <span className="text-xs text-muted-foreground">{j.progress.done ?? 0}/{j.progress.sites ?? j.targets.length} sites · {j.progress.pages ?? 0} pages · {j.progress.added ?? 0} facts added · {j.progress.toReview ?? 0} to review</span>
                {["queued", "running"].includes(j.status) && <Button size="sm" variant="destructive" className="ml-auto" onClick={() => stop.mutate(j.id)} data-testid={`button-stop-research-${j.id}`}><StopCircle className="mr-1 h-4 w-4" />Stop</Button>}
              </div>
              {j.error && <div className="text-xs text-destructive">{j.error}</div>}
              {!!j.progress.skipped?.length && <details className="text-xs text-muted-foreground"><summary>{j.progress.skipped.length} page(s) not read</summary>{j.progress.skipped.slice(0, 20).map((s, i) => <div key={i}>{s.url}: {s.reason}</div>)}</details>}
            </div>
          ))}
        </Card>
      )}

      <Card className="space-y-2 p-4" data-testid="research-review">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-semibold">To review ({pending.length})</h3>
          <span className="flex-1" />
          <Button size="sm" disabled={!picked.size || decide.isPending} onClick={() => decide.mutate("accept")} data-testid="button-accept-findings"><CheckCircle2 className="mr-1 h-4 w-4" />Add to prospect</Button>
          <Button size="sm" variant="outline" disabled={!picked.size || decide.isPending} onClick={() => decide.mutate("reject")} data-testid="button-reject-findings"><XCircle className="mr-1 h-4 w-4" />Reject</Button>
        </div>
        {!pending.length ? <p className="text-sm text-muted-foreground">Nothing waiting. Facts the AI is sure about are added to the prospect directly (with their page).</p> : (
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground"><tr><th className="w-8 p-1" /><th className="p-1">Prospect</th><th className="p-1">Fact</th><th className="p-1">Confidence</th><th className="p-1">Evidence</th></tr></thead>
            <tbody className="divide-y">
              {pending.map((f) => (
                <tr key={f.id} data-testid={`finding-${f.id}`}>
                  <td className="p-1"><Checkbox checked={picked.has(f.id)} onCheckedChange={(v) => { const s = new Set(picked); if (v) s.add(f.id); else s.delete(f.id); setPicked(s); }} data-testid={`pick-finding-${f.id}`} /></td>
                  <td className="p-1">{f.prospectName ?? f.domain}</td>
                  <td className="p-1"><span className="text-muted-foreground">{f.field}:</span> {f.value}</td>
                  <td className="p-1">{f.confidence}%</td>
                  <td className="p-1 text-xs"><a href={f.sourceUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline">{f.sourceUrl.replace(/^https?:\/\//, "").slice(0, 50)}<ExternalLink className="h-3 w-3" /></a>{f.quote && <div className="text-muted-foreground">“{f.quote.slice(0, 120)}”</div>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}

export function ReplyPolicyCard() {
  const { toast } = useToast();
  const { data } = useQuery<{ data: ProspectReplyPolicy }>({ queryKey: ["/api/prospecting/reply-policy"] });
  const [p, setP] = useState<ProspectReplyPolicy | null>(null);
  const v = p ?? data?.data ?? null;
  const save = useMutation({
    mutationFn: async () => (await apiRequest("PUT", "/api/prospecting/reply-policy", v)).json(),
    onSuccess: (r) => { setP(r.data); toast({ title: "Saved" }); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  if (!v) return <Loader2 className="h-5 w-5 animate-spin" />;
  const set = (patch: Partial<ProspectReplyPolicy>) => setP({ ...v, ...patch });
  return (
    <Card className="space-y-4 p-4" data-testid="reply-policy">
      <div>
        <h2 className="font-semibold">Reply handling</h2>
        <p className="text-sm text-muted-foreground">When a prospect answers outreach, the AI reads the reply (interested, question, not now, not interested, unsubscribe, wrong person), updates the prospect, and — as you allow here — offers meeting times from your calendar, answers questions from your knowledge base and books the time they pick. Hot replies always alert you. "Remove me" is honoured forever.</p>
      </div>
      <label className="flex items-center gap-2 text-sm"><Switch checked={v.enabled} onCheckedChange={(x) => set({ enabled: x })} data-testid="switch-reply-enabled" />Let the AI answer prospects' replies</label>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1"><Label>Answer questions from the knowledge base</Label>
          <Select value={v.answerQuestions} onValueChange={(x) => set({ answerQuestions: x as ProspectReplyPolicy["answerQuestions"] })}>
            <SelectTrigger data-testid="select-answer-questions"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="auto">At once</SelectItem><SelectItem value="approval">After I approve each answer</SelectItem><SelectItem value="off">Never (I answer)</SelectItem></SelectContent>
          </Select>
        </div>
        <div className="space-y-1"><Label>Meeting</Label>
          <div className="flex gap-2">
            <Input value={v.meetingTitle} onChange={(e) => set({ meetingTitle: e.target.value })} data-testid="input-meeting-title" />
            <Input type="number" min={15} max={120} className="w-24" value={v.meetingMinutes} onChange={(e) => set({ meetingMinutes: Number(e.target.value) || 30 })} data-testid="input-meeting-minutes" />
          </div>
        </div>
        <label className="flex items-center gap-2 text-sm"><Switch checked={v.offerMeetings} onCheckedChange={(x) => set({ offerMeetings: x })} data-testid="switch-offer-meetings" />Offer 3 free times from my calendar to interested prospects</label>
        <label className="flex items-center gap-2 text-sm"><Switch checked={v.autoBook} onCheckedChange={(x) => set({ autoBook: x })} data-testid="switch-auto-book" />Book the time they pick (it goes on the calendar)</label>
      </div>
      <Button onClick={() => save.mutate()} disabled={save.isPending || !p} data-testid="button-save-reply-policy">Save</Button>
    </Card>
  );
}
