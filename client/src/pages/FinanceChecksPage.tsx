/**
 * FIN-05: /app/finance/checks — financial problems found automatically: jobs done without an
 * invoice, possible duplicate invoices, overdue invoices, invoices that differ from the approved
 * cost, budgets exceeded. Each links to the record; resolve or dismiss it with a note. Settings:
 * how many days before "no invoice" is flagged, the duplicate window, the daily digest, budgets.
 */
import { useEffect, useState } from "react";
import { Link } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, Loader2, RefreshCw, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PageHeader } from "@/components/layout/PageHeader";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import { FIN, money, type Lookups } from "@/components/finance/api";
import { CATEGORY_LABEL, FINANCE_CATEGORIES } from "@shared/finance";
import type { CheckSettings } from "@shared/finance-checks";

type Flag = {
  id: string; rule: string; ruleLabel: string; recordId: string | null; link: string; title: string; detail: string | null; amount: number | null; currency: string | null;
  status: string; note: string | null; autoResolved: boolean; resolvedAt: string | null; firstSeenAt: string;
};
type Budget = { id: string; propertyId: string | null; propertyName: string | null; category: string | null; monthlyAmount: number; currency: string };
const ALL = "__all";
const refresh = () => queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith(`${FIN}/checks`) });

function SettingsCard() {
  const { toast } = useToast();
  const { data } = useQuery<{ data: CheckSettings }>({ queryKey: [`${FIN}/checks/settings`] });
  const [d, setD] = useState<CheckSettings | null>(null);
  const s = d ?? data?.data ?? null;
  const save = useMutation({
    mutationFn: async () => (await apiRequest("PUT", `${FIN}/checks/settings`, s)).json(),
    onSuccess: () => { refresh(); setD(null); toast({ title: "Check settings saved" }); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  if (!s) return null;
  return (
    <Card className="p-4 space-y-3" data-testid="check-settings">
      <h2 className="font-semibold">Rules</h2>
      <div className="flex flex-wrap gap-4">
        <div className="space-y-1"><Label>Flag a finished job with no invoice after (days)</Label><Input type="number" min={1} className="w-28" value={s.missingInvoiceDays} onChange={(e) => setD({ ...s, missingInvoiceDays: Number(e.target.value) })} data-testid="input-missing-days" /></div>
        <div className="space-y-1"><Label>Same amount counts as a duplicate within (days)</Label><Input type="number" min={0} className="w-28" value={s.duplicateWindowDays} onChange={(e) => setD({ ...s, duplicateWindowDays: Number(e.target.value) })} /></div>
      </div>
      <label className="flex items-center gap-2 text-sm"><Switch checked={s.digest} onCheckedChange={(v) => setD({ ...s, digest: v })} />Daily digest (notification and email) when something is open</label>
      <div className="flex justify-end"><Button size="sm" onClick={() => save.mutate()} disabled={!d || save.isPending} data-testid="button-save-check-settings">Save</Button></div>
    </Card>
  );
}

function BudgetsCard() {
  const { toast } = useToast();
  const { data } = useQuery<{ data: Budget[] }>({ queryKey: [`${FIN}/checks/budgets`] });
  const { data: lookups } = useQuery<{ data: Lookups }>({ queryKey: [`${FIN}/lookups`] });
  const [f, setF] = useState({ propertyId: "", category: "", amount: "" });
  const add = useMutation({
    mutationFn: async () => (await apiRequest("POST", `${FIN}/checks/budgets`, { propertyId: f.propertyId || null, category: f.category || null, monthlyAmount: Number(f.amount) })).json(),
    onSuccess: () => { refresh(); setF({ propertyId: "", category: "", amount: "" }); toast({ title: "Budget added" }); },
    onError: (e) => toast({ title: "Not added", description: errText(e), variant: "destructive" }),
  });
  const remove = useMutation({
    mutationFn: async (id: string) => (await apiRequest("DELETE", `${FIN}/checks/budgets/${id}`)).json(),
    onSuccess: () => { refresh(); toast({ title: "Budget removed" }); },
  });
  return (
    <Card className="p-4 space-y-3" data-testid="budgets">
      <div><h2 className="font-semibold">Monthly budgets</h2><p className="text-xs text-muted-foreground">This month's costs above a budget are flagged.</p></div>
      {(data?.data ?? []).map((b) => (
        <div key={b.id} className="flex items-center justify-between gap-2 text-sm" data-testid={`budget-${b.id}`}>
          <span>{b.propertyName ?? "All properties"}{b.category ? ` · ${CATEGORY_LABEL[b.category as keyof typeof CATEGORY_LABEL] ?? b.category}` : ""}: <span className="font-medium">{money(b.monthlyAmount, b.currency)}</span> / month</span>
          <Button size="icon" variant="ghost" aria-label="Remove budget" onClick={() => remove.mutate(b.id)}><Trash2 className="h-4 w-4" /></Button>
        </div>
      ))}
      <div className="flex flex-wrap items-end gap-2">
        <Select value={f.propertyId || ALL} onValueChange={(v) => setF({ ...f, propertyId: v === ALL ? "" : v })}>
          <SelectTrigger className="w-44" data-testid="select-budget-property"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value={ALL}>All properties</SelectItem>{(lookups?.data.properties ?? []).map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
        </Select>
        <Select value={f.category || ALL} onValueChange={(v) => setF({ ...f, category: v === ALL ? "" : v })}>
          <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value={ALL}>All categories</SelectItem>{FINANCE_CATEGORIES.map((c) => <SelectItem key={c} value={c}>{CATEGORY_LABEL[c]}</SelectItem>)}</SelectContent>
        </Select>
        <Input type="number" min={1} className="w-32" placeholder="Per month" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} data-testid="input-budget-amount" />
        <Button size="sm" onClick={() => add.mutate()} disabled={!(Number(f.amount) > 0) || add.isPending} data-testid="button-add-budget">Add</Button>
      </div>
    </Card>
  );
}

export default function FinanceChecksPage() {
  const { toast } = useToast();
  const [status, setStatus] = useState("open");
  const [deciding, setDeciding] = useState<{ flag: Flag; outcome: "resolve" | "dismiss" } | null>(null);
  const [note, setNote] = useState("");
  const { data, isLoading } = useQuery<{ data: { flags: Flag[]; counts: Record<string, number> } }>({ queryKey: [`${FIN}/checks?status=${status}`], refetchOnMount: "always" });
  const run = useMutation({
    mutationFn: async () => (await apiRequest("POST", `${FIN}/checks/run`, {})).json(),
    onSuccess: (r: { data: { opened: number; open: number } }) => { refresh(); toast({ title: r.data.opened ? `${r.data.opened} new` : "Checked", description: `${r.data.open} open.` }); },
    onError: (e) => toast({ title: "Not checked", description: errText(e), variant: "destructive" }),
  });
  useEffect(() => { run.mutate(); }, []);
  const decide = useMutation({
    mutationFn: async () => (await apiRequest("POST", `${FIN}/checks/${deciding!.flag.id}/${deciding!.outcome}`, { note })).json(),
    onSuccess: () => { refresh(); setDeciding(null); setNote(""); toast({ title: deciding?.outcome === "resolve" ? "Resolved" : "Dismissed" }); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  const reopen = useMutation({
    mutationFn: async (id: string) => (await apiRequest("POST", `${FIN}/checks/${id}/reopen`, {})).json(),
    onSuccess: () => { refresh(); toast({ title: "Reopened" }); },
  });
  const flags = data?.data.flags ?? [];
  const counts = data?.data.counts ?? {};

  return (
    <div className="space-y-6">
      <PageHeader icon={AlertTriangle} title="Finance checks" description="Problems found automatically every hour: missing invoices, duplicates, overdue invoices, invoices that differ from the approved cost, budgets exceeded."
        actions={<Button variant="outline" onClick={() => run.mutate()} disabled={run.isPending} data-testid="button-run-checks"><RefreshCw className={`h-4 w-4 mr-2 ${run.isPending ? "animate-spin" : ""}`} />Check now</Button>} />
      <Tabs value={status} onValueChange={setStatus}>
        <TabsList>
          <TabsTrigger value="open" data-testid="tab-flags-open">Open{counts.open ? ` (${counts.open})` : ""}</TabsTrigger>
          <TabsTrigger value="resolved" data-testid="tab-flags-resolved">Resolved</TabsTrigger>
          <TabsTrigger value="dismissed" data-testid="tab-flags-dismissed">Dismissed</TabsTrigger>
        </TabsList>
      </Tabs>
      <Card className="p-4">
        {isLoading ? <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /> : !flags.length ? (
          <p className="text-sm text-muted-foreground" data-testid="flags-empty"><CheckCircle2 className="inline h-4 w-4 mr-1 text-green-600" />{status === "open" ? "Nothing needs a look." : "None."}</p>
        ) : (
          <ul className="divide-y" data-testid="flags-list">
            {flags.map((f) => (
              <li key={f.id} className="py-3 flex flex-wrap items-start justify-between gap-3" data-testid={`flag-${f.id}`}>
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2"><Badge variant="outline">{f.ruleLabel}</Badge><Link href={f.link} className="font-medium hover:underline" data-testid={`flag-link-${f.id}`}>{f.title}</Link></div>
                  {f.detail && <p className="text-sm text-muted-foreground">{f.detail}</p>}
                  {f.note && <p className="text-xs">Note: {f.note}</p>}
                </div>
                <div className="flex gap-2">
                  {f.status === "open" ? (
                    <>
                      <Button size="sm" onClick={() => setDeciding({ flag: f, outcome: "resolve" })} data-testid={`button-resolve-${f.id}`}>Resolve</Button>
                      <Button size="sm" variant="outline" onClick={() => setDeciding({ flag: f, outcome: "dismiss" })} data-testid={`button-dismiss-${f.id}`}>Dismiss</Button>
                    </>
                  ) : <Button size="sm" variant="ghost" onClick={() => reopen.mutate(f.id)}>Reopen</Button>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <div className="grid gap-4 lg:grid-cols-2"><SettingsCard /><BudgetsCard /></div>

      <Dialog open={Boolean(deciding)} onOpenChange={(o) => !o && setDeciding(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{deciding?.outcome === "resolve" ? "Resolve" : "Dismiss"}: {deciding?.flag.title}</DialogTitle>
            <DialogDescription>{deciding?.outcome === "resolve" ? "Fixed? Add a note if useful." : "Not a problem? Say why — it stays dismissed."}</DialogDescription>
          </DialogHeader>
          <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder={deciding?.outcome === "resolve" ? "e.g. Invoice requested from the supplier" : "e.g. Two separate visits"} data-testid="input-flag-note" />
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeciding(null)}>Cancel</Button>
            <Button onClick={() => decide.mutate()} disabled={decide.isPending || (deciding?.outcome === "dismiss" && !note.trim())} data-testid="button-confirm-flag">{deciding?.outcome === "resolve" ? "Resolve" : "Dismiss"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
