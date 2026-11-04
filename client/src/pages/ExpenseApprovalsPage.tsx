/**
 * FIN-03: /app/finance/approvals — expenses by where they stand: needs approval, approved,
 * invoiced, paid (last 30 days). Approve one (choosing an option where there are several) or tick
 * several and approve them at once — each up to the bulk limit the owner sets here; the rest are
 * left for one-by-one approval, with why.
 */
import { useState } from "react";
import { Link } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CheckCircle2, Loader2, ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PageHeader } from "@/components/layout/PageHeader";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import { FIN, money } from "@/components/finance/api";

type NeedsApproval = {
  kind: "request" | "quote"; id: string; title: string; reason: string | null; amount: number; currency: string;
  options: Array<{ id: string; label: string }>; actionLabel: string; expiresAt: string | null; createdAt: string;
  approver: { type: string; id?: string } | null; ticket: { id: string; number: number | null } | null; propertyName: string | null; withinLimit: boolean;
};
type ExpenseCard = {
  id: string; number: number; description: string; amount: number; currency: string; status: string; supplierName: string | null;
  propertyName: string | null; ticket: { id: string; number: number | null } | null; approvedVia: string | null; updatedAt: string;
};
type Board = {
  columns: { needsApproval: NeedsApproval[]; approved: ExpenseCard[]; invoiced: ExpenseCard[]; paid: ExpenseCard[] };
  totals: Record<string, { count: number; byCurrency: Record<string, number> }>;
  bulkApproveLimit: number | null;
};

const refresh = () => queryClient.invalidateQueries({ predicate: (q) => /^\/api\/(finance|approvals|holiday-homes)/.test(String(q.queryKey[0])) });
const when = (v: string) => new Date(v).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
const key = (i: { kind: string; id: string }) => `${i.kind}:${i.id}`;
const VIA: Record<string, string> = { auto_rule: "by the spend rule", approval: "by the approver", staff: "by hand" };

function Total({ t }: { t?: { count: number; byCurrency: Record<string, number> } }) {
  if (!t?.count) return <span className="text-xs text-muted-foreground">None</span>;
  return <span className="text-xs text-muted-foreground">{t.count} · {Object.entries(t.byCurrency).map(([c, a]) => money(a, c)).join(" + ")}</span>;
}

function ExpenseColumn({ title, items, total, testId }: { title: string; items: ExpenseCard[]; total?: Board["totals"][string]; testId: string }) {
  return (
    <Card className="p-3 space-y-2" data-testid={testId}>
      <div><h2 className="font-semibold">{title}</h2><Total t={total} /></div>
      {items.map((e) => (
        <Link key={e.id} href={`/app/finance/${e.id}`} className="block rounded-md border p-2 text-sm hover:bg-muted/50" data-testid={`card-expense-${e.id}`}>
          <div className="flex justify-between gap-2"><span className="font-medium truncate">{e.description}</span><span className="whitespace-nowrap">{money(e.amount, e.currency)}</span></div>
          <div className="text-xs text-muted-foreground">{[e.supplierName, e.propertyName, e.ticket?.number ? `ticket #${e.ticket.number}` : null, e.approvedVia ? `approved ${VIA[e.approvedVia] ?? e.approvedVia}` : null].filter(Boolean).join(" · ")}</div>
        </Link>
      ))}
    </Card>
  );
}

export default function ExpenseApprovalsPage() {
  const { toast } = useToast();
  const { data, isLoading } = useQuery<{ data: Board }>({ queryKey: [`${FIN}/approvals`], refetchInterval: 30_000, refetchOnMount: "always" });
  const [picked, setPicked] = useState<string[]>([]);
  const [options, setOptions] = useState<Record<string, string>>({});
  const [limitDraft, setLimitDraft] = useState<string | null>(null);
  const board = data?.data;

  const approve = useMutation({
    mutationFn: async (i: NeedsApproval) => (await apiRequest("POST", `${FIN}/approvals/approve`, { kind: i.kind, id: i.id, optionId: options[i.id] ?? null })).json(),
    onSuccess: () => { refresh(); toast({ title: "Approved" }); },
    onError: (e) => toast({ title: "Not approved", description: errText(e), variant: "destructive" }),
  });
  const bulk = useMutation({
    mutationFn: async (items: Array<{ kind: string; id: string }>) => (await apiRequest("POST", `${FIN}/approvals/bulk`, { items })).json(),
    onSuccess: (r: { data: { approved: number; skipped: Array<{ reason?: string }> } }) => {
      refresh();
      setPicked([]);
      toast({ title: `${r.data.approved} approved`, description: r.data.skipped.length ? `${r.data.skipped.length} left to approve one by one: ${r.data.skipped.map((s) => s.reason).join("; ")}` : undefined });
    },
    onError: (e) => toast({ title: "Not approved", description: errText(e), variant: "destructive" }),
  });
  const saveLimit = useMutation({
    mutationFn: async () => (await apiRequest("PUT", `${FIN}/approvals/settings`, { bulkApproveLimit: limitDraft?.trim() ? Number(limitDraft) : null })).json(),
    onSuccess: () => { refresh(); setLimitDraft(null); toast({ title: "Bulk limit saved" }); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });

  if (isLoading || !board) return <div className="py-16 flex justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
  const needs = board.columns.needsApproval;
  const selectable = needs.filter((i) => i.withinLimit);
  const pickedItems = needs.filter((i) => picked.includes(key(i)));

  return (
    <div className="space-y-6">
      <PageHeader
        icon={ShieldCheck}
        title="Expense approvals"
        description="Every expense that needs your approval in one place, and where approved ones stand: invoiced, then paid."
      />

      <Card className="p-4 flex flex-wrap items-end gap-3" data-testid="bulk-limit">
        <div className="space-y-1">
          <Label htmlFor="bulk-limit">Approve several at once up to (each)</Label>
          <Input id="bulk-limit" type="number" min={0} className="w-40" placeholder="No limit"
            value={limitDraft ?? (board.bulkApproveLimit == null ? "" : String(board.bulkApproveLimit))} onChange={(e) => setLimitDraft(e.target.value)} data-testid="input-bulk-limit" />
        </div>
        {limitDraft != null && <Button variant="outline" onClick={() => saveLimit.mutate()} disabled={saveLimit.isPending} data-testid="button-save-bulk-limit">Save</Button>}
        <p className="text-xs text-muted-foreground flex-1 min-w-[200px]">Larger amounts stay for one-by-one approval. Each approval is recorded with who approved it.</p>
      </Card>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <Card className="p-3 space-y-2 xl:col-span-1" data-testid="column-needs-approval">
          <div className="flex items-start justify-between gap-2">
            <div><h2 className="font-semibold">Needs approval</h2><Total t={board.totals.needsApproval} /></div>
            {selectable.length > 1 && (
              <Button size="sm" variant="ghost" onClick={() => setPicked(picked.length === selectable.length ? [] : selectable.map(key))} data-testid="button-select-all">
                {picked.length === selectable.length ? "Clear" : "Select all"}
              </Button>
            )}
          </div>
          {!needs.length && <p className="text-sm text-muted-foreground" data-testid="needs-none"><CheckCircle2 className="inline h-4 w-4 mr-1 text-green-600" />Nothing waiting.</p>}
          {needs.map((i) => (
            <div key={key(i)} className="rounded-md border p-2 space-y-2 text-sm" data-testid={`card-approval-${i.id}`}>
              <div className="flex items-start gap-2">
                <Checkbox checked={picked.includes(key(i))} disabled={!i.withinLimit} aria-label="Select"
                  onCheckedChange={(v) => setPicked(v ? [...picked, key(i)] : picked.filter((x) => x !== key(i)))} data-testid={`check-${i.id}`} />
                <div className="min-w-0 flex-1">
                  <div className="flex justify-between gap-2"><span className="font-medium">{i.title}</span></div>
                  <div className="text-xs text-muted-foreground">
                    {[i.actionLabel, i.propertyName, i.expiresAt ? `answer by ${when(i.expiresAt)}` : null].filter(Boolean).join(" · ")}
                    {i.ticket && <> · <Link href={`/app/maintenance/${i.ticket.id}`} className="underline">ticket #{i.ticket.number}</Link></>}
                  </div>
                  {!i.withinLimit && <Badge variant="outline" className="mt-1">Above the bulk limit</Badge>}
                </div>
                <span className="font-semibold whitespace-nowrap">{money(i.amount, i.currency)}</span>
              </div>
              {i.reason && <p className="text-xs whitespace-pre-wrap text-muted-foreground line-clamp-4">{i.reason}</p>}
              <div className="flex gap-2">
                {i.options.length > 1 && (
                  <Select value={options[i.id] ?? i.options[0].id} onValueChange={(v) => setOptions({ ...options, [i.id]: v })}>
                    <SelectTrigger className="h-8 flex-1" data-testid={`select-option-${i.id}`}><SelectValue /></SelectTrigger>
                    <SelectContent>{i.options.map((o, n) => <SelectItem key={o.id} value={o.id}>{o.label}{n === 0 ? " (recommended)" : ""}</SelectItem>)}</SelectContent>
                  </Select>
                )}
                <Button size="sm" onClick={() => approve.mutate(i)} disabled={approve.isPending} data-testid={`button-approve-${i.id}`}>Approve</Button>
                {i.kind === "request" && <Button size="sm" variant="ghost" asChild><Link href={`/app/approvals?id=${i.id}`}>Details</Link></Button>}
              </div>
            </div>
          ))}
          {pickedItems.length > 0 && (
            <Button className="w-full" onClick={() => bulk.mutate(pickedItems.map((i) => ({ kind: i.kind, id: i.id })))} disabled={bulk.isPending} data-testid="button-bulk-approve">
              {bulk.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}Approve {pickedItems.length} selected
            </Button>
          )}
        </Card>
        <ExpenseColumn title="Approved" items={board.columns.approved} total={board.totals.approved} testId="column-approved" />
        <ExpenseColumn title="Invoiced" items={board.columns.invoiced} total={board.totals.invoiced} testId="column-invoiced" />
        <ExpenseColumn title="Paid (30 days)" items={board.columns.paid} total={board.totals.paid} testId="column-paid" />
      </div>
    </div>
  );
}
