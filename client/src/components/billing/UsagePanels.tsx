/**
 * IND-06:
 *   UsageTab           Billing → Usage: this month's use of each kind against the plan, what happens over it, overage
 *                      charged, and the latest usage records; an upgrade prompt when an allowance is used up
 *   PlanUsageLimits    Admin → Billing → Plans: each plan's monthly allowances, rule and overage price per kind
 */
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { AlertTriangle, Gauge, Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import { LIMIT_RULE_LABEL, LIMIT_RULES, USAGE_KIND_INFO, USAGE_KINDS, type LimitRule, type UsageKind, type UsageLimits } from "@shared/usage";

type KindRow = { kind: UsageKind; label: string; unit: string; per: number; note: string; used: number; included: number | null; rule: LimitRule; overageCredits: number; creditsCharged: number; percent: number | null; over: boolean };
type Summary = { plan: string | null; periodStart: string; credits: number; kinds: KindRow[]; recent: Array<{ kind: UsageKind; quantity: number; credits: number; overage: boolean; at: string }> };

const n = (v: number) => Math.round(v).toLocaleString("en-US");

export function UsageTab() {
  const { data, isLoading } = useQuery<{ data: Summary }>({ queryKey: ["/api/usage"], staleTime: 0 });
  if (isLoading || !data) return <Loader2 className="h-5 w-5 animate-spin" />;
  const s = data.data;
  const over = s.kinds.filter((k) => k.over);
  return (
    <div className="space-y-4" data-testid="usage-tab">
      {over.length > 0 && (
        <Card className="flex flex-wrap items-center gap-3 border-amber-500/50 bg-amber-500/10 p-4 text-sm" data-testid="usage-upgrade">
          <AlertTriangle className="h-5 w-5 text-amber-600" />
          <span className="flex-1">Your plan's allowance is used up for {over.map((k) => k.label).join(", ")}. {over.some((k) => k.rule === "block") ? "Those actions are stopped until next month or an upgrade." : "Extra use continues as your plan allows."}</span>
          <Link href="/app/billing?tab=plans"><Button size="sm" data-testid="button-upgrade">See plans</Button></Link>
        </Card>
      )}
      <Card className="space-y-4 p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="flex items-center gap-2 font-semibold"><Gauge className="h-5 w-5" />Usage this month</h2>
          <span className="text-sm text-muted-foreground">Since {s.periodStart} · plan {s.plan ?? "—"} · {n(s.credits)} credits</span>
        </div>
        <div className="grid gap-3 md:grid-cols-2" data-testid="usage-kinds">
          {s.kinds.map((k) => (
            <div key={k.kind} className="space-y-1 rounded-md border p-3 text-sm" data-testid={`usage-${k.kind}`}>
              <div className="flex items-center justify-between font-medium">{k.label}
                {k.over && <Badge variant={k.rule === "block" ? "destructive" : "secondary"}>{k.rule === "block" ? "Limit reached" : k.rule === "overage" ? "Over (charged)" : "Over"}</Badge>}
              </div>
              <div data-testid={`usage-used-${k.kind}`}>{n(k.used)} {k.unit}{k.included !== null ? ` of ${n(k.included)}` : " (no limit)"}</div>
              {k.percent !== null && <Progress value={k.percent} />}
              <div className="text-xs text-muted-foreground">
                {k.included === null ? k.note : k.rule === "overage" ? `Over the allowance: ${k.overageCredits} credit(s) per ${k.per === 1 ? k.unit.replace(/s$/, "") : `${n(k.per)} ${k.unit}`}` : LIMIT_RULE_LABEL[k.rule]}
                {k.creditsCharged ? ` · ${n(k.creditsCharged)} credits charged this month` : ""}
              </div>
            </div>
          ))}
        </div>
      </Card>
      <Card className="p-4">
        <h3 className="mb-2 font-semibold">Latest usage</h3>
        {!s.recent.length ? <p className="text-sm text-muted-foreground">Nothing yet this month.</p> : (
          <table className="w-full text-sm" data-testid="usage-recent">
            <thead className="text-left text-xs text-muted-foreground"><tr><th className="p-1">When</th><th className="p-1">What</th><th className="p-1 text-right">Amount</th><th className="p-1 text-right">Credits</th></tr></thead>
            <tbody className="divide-y">{s.recent.map((r, i) => <tr key={i}><td className="p-1">{new Date(r.at).toLocaleString()}</td><td className="p-1">{USAGE_KIND_INFO[r.kind]?.label ?? r.kind}{r.overage ? " (over plan)" : ""}</td><td className="p-1 text-right">{n(r.quantity)} {USAGE_KIND_INFO[r.kind]?.unit}</td><td className="p-1 text-right">{r.credits || ""}</td></tr>)}</tbody>
          </table>
        )}
      </Card>
    </div>
  );
}

type Plan = { id: string; name: string; displayName?: string };
type Row = { included: string; rule: LimitRule; overageCredits: string };

export function PlanUsageLimits() {
  const { toast } = useToast();
  const { data: plans } = useQuery<any>({ queryKey: ["/api/admin/plans"] });
  const list: Plan[] = Array.isArray(plans) ? plans : plans?.data ?? plans?.plans ?? [];
  const [planId, setPlanId] = useState("");
  const { data } = useQuery<{ data: { limits: UsageLimits } }>({ queryKey: [`/api/admin/usage-limits/${planId}`], enabled: !!planId });
  const [rows, setRows] = useState<Record<string, Row>>({});
  useEffect(() => {
    if (!data) return;
    setRows(Object.fromEntries(USAGE_KINDS.map((k) => {
      const l = data.data.limits[k];
      return [k, { included: l?.included === null || l?.included === undefined ? "" : String(l.included), rule: l?.rule ?? "block", overageCredits: l?.overageCredits ? String(l.overageCredits) : "" }];
    })));
  }, [data]);
  const save = useMutation({
    mutationFn: async () => {
      const limits = Object.fromEntries(Object.entries(rows).filter(([, r]) => r.included.trim() !== "").map(([k, r]) => [k, { included: Number(r.included), rule: r.rule, overageCredits: Number(r.overageCredits) || 0 }]));
      return (await apiRequest("PUT", `/api/admin/usage-limits/${planId}`, { limits })).json();
    },
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: [`/api/admin/usage-limits/${planId}`] }); toast({ title: "Allowances saved" }); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  return (
    <Card className="space-y-3 p-4" data-testid="plan-usage-limits">
      <div>
        <h3 className="font-semibold">Usage allowances per plan</h3>
        <p className="text-sm text-muted-foreground">Monthly allowance per kind and what happens over it: stop, charge credits per unit (overage; also the per-property price of the Holiday-home Ops add-on), or allow and ask to upgrade. Empty = unlimited.</p>
      </div>
      <Select value={planId} onValueChange={setPlanId}>
        <SelectTrigger className="w-64" data-testid="select-usage-plan"><SelectValue placeholder="Choose a plan" /></SelectTrigger>
        <SelectContent>{list.map((p) => <SelectItem key={p.id} value={p.id}>{p.displayName ?? p.name}</SelectItem>)}</SelectContent>
      </Select>
      {planId && data && (
        <>
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground"><tr><th className="p-1">Kind</th><th className="p-1">Included a month</th><th className="p-1">Over the allowance</th><th className="p-1">Credits per unit</th></tr></thead>
            <tbody className="divide-y">
              {USAGE_KINDS.map((k) => {
                const r = rows[k] ?? { included: "", rule: "block" as LimitRule, overageCredits: "" };
                const set = (p: Partial<Row>) => setRows({ ...rows, [k]: { ...r, ...p } });
                return (
                  <tr key={k} data-testid={`limit-${k}`}>
                    <td className="p-1">{USAGE_KIND_INFO[k].label}<div className="text-xs text-muted-foreground">{USAGE_KIND_INFO[k].unit}</div></td>
                    <td className="p-1"><Input className="h-8 w-32" value={r.included} onChange={(e) => set({ included: e.target.value })} placeholder="unlimited" data-testid={`limit-included-${k}`} /></td>
                    <td className="p-1">
                      <Select value={r.rule} onValueChange={(v) => set({ rule: v as LimitRule })}><SelectTrigger className="h-8 w-52" data-testid={`limit-rule-${k}`}><SelectValue /></SelectTrigger>
                        <SelectContent>{LIMIT_RULES.map((x) => <SelectItem key={x} value={x}>{LIMIT_RULE_LABEL[x]}</SelectItem>)}</SelectContent></Select>
                    </td>
                    <td className="p-1">{r.rule === "overage" && <Input className="h-8 w-28" value={r.overageCredits} onChange={(e) => set({ overageCredits: e.target.value })} placeholder={USAGE_KIND_INFO[k].per > 1 ? `per ${USAGE_KIND_INFO[k].per.toLocaleString()}` : "per unit"} data-testid={`limit-credits-${k}`} />}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <Button onClick={() => save.mutate()} disabled={save.isPending} data-testid="button-save-limits">Save</Button>
        </>
      )}
    </Card>
  );
}
