/**
 * INB-06 / INB-08 / INB-09 on the lead: each qualification criterion with its answer (and where it came from),
 * the score and status the rules computed, staff edits, "Check again", the alerts sent and the lost reason
 * (INB-13: staff record why a lead was lost; INB-09 sets "no response" itself).
 */
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import { ALERT_RULE_LABEL, type AlertRule } from "@shared/lead-alerts";
import type { QualificationSettings } from "@shared/qualification";
import { LOST_REASONS, lostReasonLabel } from "@shared/funnel";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

type Answer = { value: string | number | boolean; source: string; evidence?: string | null };
type Props = {
  leadId: string;
  q: { status: string | null; score: number | null; answers: Record<string, Answer>; reasons: string[]; disqualifiedBy: string | null };
  lostReason: string | null;
  alerts: Array<{ rule: string; summary: string; at: string }>;
};

const STATUS_VARIANT: Record<string, "default" | "secondary" | "destructive" | "outline"> = { qualified: "default", nurture: "secondary", disqualified: "destructive", pending: "outline" };
const show = (v: Answer["value"]) => (typeof v === "boolean" ? (v ? "Yes" : "No") : String(v));

export function LeadQualificationBlock({ leadId, q, lostReason, alerts }: Props) {
  const { toast } = useToast();
  const key = `/api/inbound/leads/${leadId}`;
  const { data: settings } = useQuery<{ data: QualificationSettings }>({ queryKey: ["/api/inbound/qualification"] });
  const [editing, setEditing] = useState<{ key: string; value: string } | null>(null);
  const act = useMutation({
    mutationFn: async (body: { key?: string; value?: string | null }) => (await apiRequest("POST", `${key}/qualification`, body)).json(),
    onSuccess: () => { setEditing(null); queryClient.invalidateQueries({ queryKey: [key] }); toast({ title: "Qualification updated" }); },
    onError: (e) => toast({ title: "Not updated", description: errText(e), variant: "destructive" }),
  });
  const criteria = settings?.data.enabled ? settings.data.criteria : [];
  const lost = useMutation({
    mutationFn: async (reason: string | null) => (await apiRequest("PUT", `${key}/lost-reason`, { reason })).json(),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: [key] }); toast({ title: "Lost reason saved" }); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  const reasons = lostReason && !(LOST_REASONS as readonly string[]).includes(lostReason) ? [...LOST_REASONS, lostReason] : [...LOST_REASONS];

  return (
    <div className="space-y-2 border-t pt-2" data-testid="lead-qualification">
      {criteria.length > 0 && (<>
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">Qualification:</span>
          <Badge variant={STATUS_VARIANT[q.status ?? "pending"] ?? "outline"} data-testid="lead-qualification-status">{q.status ?? "pending"}</Badge>
          {q.score != null && <span data-testid="lead-qualification-score">score {q.score}</span>}
          <Button size="sm" variant="ghost" onClick={() => act.mutate({})} disabled={act.isPending} data-testid="button-recheck-qualification">Check again</Button>
        </div>
        <ul className="space-y-1 text-xs">
          {criteria.map((c) => {
            const a = q.answers[c.key];
            return (
              <li key={c.key} className="flex flex-wrap items-center gap-2" data-testid={`lead-answer-${c.key}`}>
                <span className="w-28 text-muted-foreground">{c.label}</span>
                {editing?.key === c.key ? (<>
                  <Input className="h-7 w-40" value={editing.value} onChange={(e) => setEditing({ key: c.key, value: e.target.value })} data-testid={`input-answer-${c.key}`} />
                  <Button size="sm" variant="outline" className="h-7" onClick={() => act.mutate({ key: c.key, value: editing.value.trim() || null })} disabled={act.isPending} data-testid={`button-save-answer-${c.key}`}>Save</Button>
                  <Button size="sm" variant="ghost" className="h-7" onClick={() => setEditing(null)}>Cancel</Button>
                </>) : (<>
                  <span className="font-medium">{a ? show(a.value) : "—"}</span>
                  {a && <Badge variant="outline" title={a.evidence ?? undefined}>{a.source}</Badge>}
                  <button type="button" className="text-primary underline" onClick={() => setEditing({ key: c.key, value: a ? show(a.value) : "" })}>edit</button>
                </>)}
              </li>
            );
          })}
        </ul>
        {q.disqualifiedBy && <p className="text-xs text-destructive">Disqualified by: {q.disqualifiedBy}</p>}
      </>)}
      {alerts.length > 0 && (
        <div className="flex flex-wrap items-center gap-1 text-xs" data-testid="lead-alerts">
          <span className="font-medium">Alerts:</span>
          {alerts.map((a, i) => <Badge key={i} variant="secondary" title={`${a.summary} · ${new Date(a.at).toLocaleString()}`}>{ALERT_RULE_LABEL[a.rule as AlertRule] ?? a.rule}</Badge>)}
        </div>
      )}
      <div className="flex items-center gap-2 text-xs" data-testid="lead-lost-reason">
        <span className="font-medium">Lost reason:</span>
        <Select value={lostReason ?? "__none"} onValueChange={(v) => lost.mutate(v === "__none" ? null : v)}>
          <SelectTrigger className="h-7 w-48" data-testid="select-lost-reason"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="__none">Not lost / not recorded</SelectItem>
            {reasons.map((r) => <SelectItem key={r} value={r}>{lostReasonLabel(r)}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
    </div>
  );
}
