/**
 * INB-01 / INB-05 / INB-07 in the CRM lead drawer: where the lead came from (source, UTM, form, page), its
 * first response (channel, seconds, each channel tried), who has it (and the history), the chat transcript,
 * and "Mark contacted" (stops the SLA timer) / reassign. INB-06 / INB-08 / INB-09: qualification answers, score
 * and status (answers editable), alerts sent, and the lost reason.
 */
import { LeadQualificationBlock } from "./LeadQualificationBlock";
import { Link } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";

type Details = {
  sourceType: string; sourceLabel: string | null; attribution: { utm?: Record<string, string>; formName?: string; pageUrl?: string; referrer?: string; ad?: Record<string, string | boolean> };
  conversationId: string | null; language: string | null; country: string | null; product: string | null; dealValue: number | null;
  firstResponseAt: string | null; firstResponseChannel: string | null; responseSeconds: number | null;
  assignedRepId: string | null; assignedAt: string | null; contactedAt: string | null;
  touches: Array<{ sourceLabel: string; isNew: boolean; at: string }>;
  response: { run: { status: string; flow: string; channels: string[] } | null; attempts: Array<{ channel: string; outcome: string; detail: string | null; at: string }> };
  assignments: Array<{ reason: string; detail: string | null; repName: string | null; at: string }>;
  qualification: { status: string | null; score: number | null; answers: Record<string, { value: string | number | boolean; source: string; evidence?: string | null }>; reasons: string[]; disqualifiedBy: string | null };
  lostReason: string | null;
  alerts: Array<{ rule: string; summary: string; at: string }>;
};

const seconds = (s: number) => (s < 60 ? `${s}s` : s < 3600 ? `${Math.round(s / 60)} min` : `${Math.round(s / 3600)} h`);
const OUTCOME_VARIANT: Record<string, "default" | "secondary" | "destructive" | "outline"> = { sent: "default", skipped: "outline", failed: "destructive", no_answer: "secondary" };

export function LeadInboundPanel({ leadId }: { leadId: string }) {
  const { toast } = useToast();
  const key = `/api/inbound/leads/${leadId}`;
  const { data } = useQuery<{ data: Details }>({ queryKey: [key], staleTime: 0 });
  const { data: reps } = useQuery<{ data: Array<{ id: string; name: string }> }>({ queryKey: ["/api/inbound/reps"] });
  const act = useMutation({
    mutationFn: async (body: { path: string; repId?: string }) => apiRequest("POST", `${key}/${body.path}`, body.repId ? { repId: body.repId } : undefined),
    onSuccess: (_r, v) => { queryClient.invalidateQueries({ queryKey: [key] }); toast({ title: v.path === "contacted" ? "Marked as contacted" : "Lead reassigned" }); },
    onError: (e) => toast({ title: "Not done", description: errText(e), variant: "destructive" }),
  });
  const d = data?.data;
  if (!d) return null;
  const utm = d.attribution.utm ?? {};
  const rep = d.assignments.filter((a) => a.repName).at(-1)?.repName ?? (d.assignedAt ? "Owner" : null);

  return (
    <div className="space-y-3 rounded-lg border p-3 text-sm" data-testid="lead-inbound">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">Source:</span>
        <Badge variant="secondary" data-testid="lead-source">{d.sourceLabel ?? d.sourceType}</Badge>
        {d.attribution.formName && <span className="text-muted-foreground">Form: {d.attribution.formName}</span>}
        {d.conversationId && <Link href={`/app/inbox?c=${d.conversationId}`} className="text-primary underline" data-testid="link-transcript">Chat transcript</Link>}
      </div>
      {Object.keys(utm).length > 0 && (
        <div className="flex flex-wrap gap-1" data-testid="lead-utm">
          {Object.entries(utm).map(([k, v]) => <Badge key={k} variant="outline">utm_{k}: {v}</Badge>)}
        </div>
      )}
      {d.attribution.ad && (
        <div className="flex flex-wrap gap-1" data-testid="lead-ad">
          {d.attribution.ad.test && <Badge variant="destructive">Test lead</Badge>}
          {([["campaignName", "Campaign"], ["campaignId", "Campaign ID"], ["adGroupName", "Ad group"], ["adGroupId", "Ad group ID"], ["adName", "Ad"], ["adId", "Ad ID"], ["formName", "Form"], ["formId", "Form ID"], ["clickId", "Click ID"]] as const)
            .filter(([k]) => d.attribution.ad?.[k]).map(([k, label]) => <Badge key={k} variant="outline">{label}: {String(d.attribution.ad![k])}</Badge>)}
        </div>
      )}
      {d.attribution.pageUrl && <p className="truncate text-xs text-muted-foreground" title={d.attribution.pageUrl}>Page: {d.attribution.pageUrl}</p>}
      {(d.language || d.country || d.product || d.dealValue != null) && (
        <p className="text-xs text-muted-foreground">{[d.language && `Language: ${d.language}`, d.country && `Country: ${d.country}`, d.product && `Product: ${d.product}`, d.dealValue != null && `Value: ${d.dealValue.toLocaleString()}`].filter(Boolean).join(" · ")}</p>
      )}

      <div data-testid="lead-response">
        <span className="font-medium">First response: </span>
        {d.firstResponseAt
          ? <span>{d.firstResponseChannel} after <b>{seconds(d.responseSeconds ?? 0)}</b></span>
          : <span className="text-muted-foreground">{d.response.run ? `in progress (${d.response.run.status.replace(/_/g, " ")})` : "none yet"}</span>}
        {d.response.attempts.length > 0 && (
          <ul className="mt-1 space-y-0.5">
            {d.response.attempts.map((a, i) => (
              <li key={i} className="flex flex-wrap items-center gap-2 text-xs"><Badge variant={OUTCOME_VARIANT[a.outcome] ?? "outline"}>{a.channel}: {a.outcome.replace("_", " ")}</Badge><span className="text-muted-foreground">{a.detail}</span></li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2" data-testid="lead-assignment">
        <span className="font-medium">Assigned to:</span>
        <span>{rep ?? "nobody yet"}</span>
        {d.contactedAt ? <Badge variant="default">Contacted</Badge> : (
          <Button size="sm" variant="outline" onClick={() => act.mutate({ path: "contacted" })} disabled={act.isPending} data-testid="button-mark-contacted">Mark contacted</Button>
        )}
        {(reps?.data.length ?? 0) > 0 && (
          <Select value="" onValueChange={(repId) => act.mutate({ path: "assign", repId })}>
            <SelectTrigger className="h-8 w-40"><SelectValue placeholder="Reassign…" /></SelectTrigger>
            <SelectContent>{reps!.data.map((r) => <SelectItem key={r.id} value={r.id}>{r.name}</SelectItem>)}</SelectContent>
          </Select>
        )}
      </div>
      {d.assignments.length > 0 && (
        <ul className="space-y-0.5 text-xs text-muted-foreground">
          {d.assignments.map((a, i) => <li key={i}>{new Date(a.at).toLocaleString()} · {a.repName ?? "Owner"} · {a.detail}</li>)}
        </ul>
      )}
      <LeadQualificationBlock leadId={leadId} q={d.qualification} lostReason={d.lostReason} alerts={d.alerts} />
      {d.touches.length > 1 && <p className="text-xs text-muted-foreground">Enquired {d.touches.length} times: {d.touches.map((t) => t.sourceLabel).join(", ")}</p>}
    </div>
  );
}
