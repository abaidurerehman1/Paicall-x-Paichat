/**
 * FIN-04: /app/finance/reports — revenue, costs and profit from the ledger for any date range,
 * grouped by property / month / owner / supplier / category / department / campaign / customer
 * (up to three). Each row opens the records behind it, so totals can be checked. Export to CSV or
 * Excel; the report can be emailed monthly.
 */
import { useMemo, useState } from "react";
import { Link } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Download, Loader2, TrendingUp, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { PageHeader } from "@/components/layout/PageHeader";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { downloadPrivateFile } from "@/lib/private-files";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import { FIN, money, type Lookups } from "@/components/finance/api";
import { DIMENSION_LABEL, REPORT_DIMENSIONS, type ReportDimension, type ReportEntry, type ReportRow, type ReportTotals } from "@shared/finance-reports";

type Report = { from: string; to: string; groupBy: ReportDimension[]; rows: ReportRow[]; totals: ReportTotals; entries: number };
type Schedule = { enabled: boolean; recipients: string[]; groupBy: ReportDimension[] };

const NONE = "__none";
const iso = (d: Date) => d.toISOString().slice(0, 10);
function yearToDate() {
  const now = new Date();
  return { from: `${now.getFullYear()}-01-01`, to: iso(new Date(now.getFullYear(), now.getMonth() + 1, 0)) };
}

function ScheduleCard() {
  const { toast } = useToast();
  const { data } = useQuery<{ data: Schedule }>({ queryKey: [`${FIN}/reports/schedule`] });
  const [draft, setDraft] = useState<{ enabled: boolean; recipients: string } | null>(null);
  const d = draft ?? (data ? { enabled: data.data.enabled, recipients: data.data.recipients.join(", ") } : null);
  const recipients = (d?.recipients ?? "").split(/[,\s]+/).map((x) => x.trim()).filter(Boolean);
  const save = useMutation({
    mutationFn: async () => (await apiRequest("PUT", `${FIN}/reports/schedule`, { enabled: d!.enabled, recipients, groupBy: ["property", "month"] })).json(),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: [`${FIN}/reports/schedule`] }); setDraft(null); toast({ title: "Monthly report email saved" }); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  if (!d) return null;
  return (
    <Card className="p-4 space-y-3" data-testid="report-schedule">
      <div>
        <h2 className="font-semibold">Monthly email</h2>
        <p className="text-xs text-muted-foreground">On the 1st, last month's profit per property is emailed as an Excel file.</p>
      </div>
      <label className="flex items-center gap-2 text-sm"><Switch checked={d.enabled} onCheckedChange={(v) => setDraft({ ...d, enabled: v })} data-testid="switch-report-email" />Send it every month</label>
      <div className="space-y-1"><Label>To</Label><Input value={d.recipients} onChange={(e) => setDraft({ ...d, recipients: e.target.value })} placeholder="you@example.com, accountant@example.com" data-testid="input-report-recipients" /></div>
      <div className="flex justify-end"><Button size="sm" onClick={() => save.mutate()} disabled={!draft || save.isPending} data-testid="button-save-schedule">Save</Button></div>
    </Card>
  );
}

export default function FinanceReportsPage() {
  const { toast } = useToast();
  const [range, setRange] = useState(yearToDate());
  const [dims, setDims] = useState<ReportDimension[]>(["property", "month"]);
  const [filters, setFilters] = useState<{ propertyId: string; ownerId: string }>({ propertyId: "", ownerId: "" });
  const [drill, setDrill] = useState<ReportRow | null>(null);
  const params = useMemo(() => {
    const p = new URLSearchParams({ from: range.from, to: range.to, groupBy: dims.join(",") });
    if (filters.propertyId) p.set("propertyId", filters.propertyId);
    if (filters.ownerId) p.set("ownerId", filters.ownerId);
    return p;
  }, [range, dims, filters]);
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(range.from) && /^\d{4}-\d{2}-\d{2}$/.test(range.to) && range.from <= range.to;
  const { data, isLoading, error } = useQuery<{ data: Report }>({ queryKey: [`${FIN}/reports?${params}`], enabled: valid, refetchOnMount: "always" });
  const { data: lookups } = useQuery<{ data: Lookups }>({ queryKey: [`${FIN}/lookups`] });
  const drillParams = useMemo(() => {
    if (!drill) return null;
    const p = new URLSearchParams(params);
    for (const d of dims) p.set(`key_${d}`, drill.keys[d]?.id ?? "");
    p.set("currency", drill.currency);
    return p;
  }, [drill, params, dims]);
  const { data: entries } = useQuery<{ data: ReportEntry[] }>({ queryKey: [`${FIN}/reports/entries?${drillParams}`], enabled: Boolean(drillParams) });
  const r = data?.data;
  const exportAs = (format: "csv" | "xlsx") =>
    downloadPrivateFile(`${FIN}/reports/export?${params}&format=${format}`, `finance-report-${range.from}-to-${range.to}.${format}`)
      .catch((e) => toast({ title: "Not exported", description: errText(e), variant: "destructive" }));

  return (
    <div className="space-y-6">
      <PageHeader icon={TrendingUp} title="Reports" description="Revenue, costs and profit from the ledger — by property, month, owner, supplier, category and more." actions={
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => exportAs("csv")} disabled={!r} data-testid="button-export-csv"><Download className="h-4 w-4 mr-2" />CSV</Button>
          <Button variant="outline" onClick={() => exportAs("xlsx")} disabled={!r} data-testid="button-export-xlsx"><Download className="h-4 w-4 mr-2" />Excel</Button>
        </div>
      } />

      <Card className="p-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4" data-testid="report-filters">
        <div className="space-y-1"><Label>From</Label><Input type="date" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} data-testid="input-report-from" /></div>
        <div className="space-y-1"><Label>To</Label><Input type="date" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} data-testid="input-report-to" /></div>
        <div className="space-y-1">
          <Label>Property</Label>
          <Select value={filters.propertyId || NONE} onValueChange={(v) => setFilters({ ...filters, propertyId: v === NONE ? "" : v })}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value={NONE}>All properties</SelectItem>{(lookups?.data.properties ?? []).map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label>Owner</Label>
          <Select value={filters.ownerId || NONE} onValueChange={(v) => setFilters({ ...filters, ownerId: v === NONE ? "" : v })}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value={NONE}>All owners</SelectItem>{(lookups?.data.owners ?? []).map((o) => <SelectItem key={o.id} value={o.id}>{o.name}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="space-y-1 sm:col-span-2 lg:col-span-4">
          <Label>Group by</Label>
          <div className="flex flex-wrap items-center gap-2" data-testid="report-groupby">
            {dims.map((d, i) => (
              <span key={d} className="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-sm">
                {i > 0 && <span className="text-muted-foreground">then</span>}{DIMENSION_LABEL[d]}
                {dims.length > 1 && <button type="button" aria-label={`Remove ${DIMENSION_LABEL[d]}`} onClick={() => setDims(dims.filter((x) => x !== d))}><X className="h-3 w-3" /></button>}
              </span>
            ))}
            {dims.length < 3 && (
              <Select value="" onValueChange={(v) => setDims([...dims, v as ReportDimension])}>
                <SelectTrigger className="h-8 w-[160px]" data-testid="select-add-dimension"><SelectValue placeholder="Add…" /></SelectTrigger>
                <SelectContent>{REPORT_DIMENSIONS.filter((d) => !dims.includes(d)).map((d) => <SelectItem key={d} value={d}>{DIMENSION_LABEL[d]}</SelectItem>)}</SelectContent>
              </Select>
            )}
          </div>
        </div>
      </Card>

      <Card className="p-4 space-y-3">
        {!valid ? <p className="text-sm text-destructive">Choose a valid date range.</p> : isLoading || !r ? (
          error ? <p className="text-sm text-destructive">{errText(error)}</p> : <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        ) : (
          <>
            <div className="flex flex-wrap gap-4" data-testid="report-totals">
              {r.totals.length === 0 && <p className="text-sm text-muted-foreground">No revenue or costs in this period.</p>}
              {r.totals.map((t) => (
                <div key={t.currency} className="text-sm">
                  <span className="text-muted-foreground">Revenue</span> {money(t.revenue, t.currency)} · <span className="text-muted-foreground">Costs</span> {money(t.cost, t.currency)} ·{" "}
                  <span className="font-semibold">Profit {money(t.profit, t.currency)}</span>
                </div>
              ))}
            </div>
            {r.rows.length > 0 && (
              <div className="overflow-x-auto -mx-4 px-4">
                <table className="w-full min-w-[560px] text-sm" data-testid="report-table">
                  <thead><tr className="text-left text-xs text-muted-foreground border-b">
                    {r.groupBy.map((d) => <th key={d} className="py-2 pr-3 font-medium">{DIMENSION_LABEL[d]}</th>)}
                    <th className="py-2 pr-3 font-medium text-right">Revenue</th><th className="py-2 pr-3 font-medium text-right">Costs</th><th className="py-2 pr-3 font-medium text-right">Profit</th><th className="py-2 font-medium text-right">Records</th>
                  </tr></thead>
                  <tbody>
                    {r.rows.map((row, i) => (
                      <tr key={i} className="border-b last:border-0 hover:bg-muted/50 cursor-pointer" onClick={() => setDrill(row)} data-testid={`report-row-${i}`}>
                        {r.groupBy.map((d) => <td key={d} className="py-2 pr-3">{row.keys[d]?.label}</td>)}
                        <td className="py-2 pr-3 text-right whitespace-nowrap">{money(row.revenue, row.currency)}</td>
                        <td className="py-2 pr-3 text-right whitespace-nowrap">{money(row.cost, row.currency)}</td>
                        <td className={`py-2 pr-3 text-right whitespace-nowrap font-medium ${row.profit < 0 ? "text-destructive" : ""}`}>{money(row.profit, row.currency)}</td>
                        <td className="py-2 text-right underline">{row.count}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="text-xs text-muted-foreground">Revenue: bookings and income invoices, minus refunds. Costs: approved expenses at their invoiced amount, and bills. By record date; amounts include tax. Click a row to see its records.</p>
          </>
        )}
      </Card>

      <ScheduleCard />

      <Dialog open={Boolean(drill)} onOpenChange={(o) => !o && setDrill(null)}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{drill ? r?.groupBy.map((d) => drill.keys[d]?.label).join(" · ") : ""}</DialogTitle>
            <DialogDescription>The records behind this row. They add up to its totals.</DialogDescription>
          </DialogHeader>
          {!entries ? <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /> : (
            <div className="max-h-[60vh] overflow-y-auto">
              <table className="w-full text-sm" data-testid="drill-table">
                <tbody>
                  {entries.data.map((e) => (
                    <tr key={e.recordId} className="border-b last:border-0">
                      <td className="py-1.5 pr-2 whitespace-nowrap text-muted-foreground">{e.date}</td>
                      <td className="py-1.5 pr-2"><Link href={`/app/finance/${e.recordId}`} className="hover:underline">#{e.number} {e.description}</Link></td>
                      <td className={`py-1.5 text-right whitespace-nowrap ${e.kind === "cost" ? "text-destructive" : ""}`}>{e.kind === "cost" ? "−" : ""}{money(Math.abs(e.amount), e.currency)}{e.amount < 0 ? " (refund)" : ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
