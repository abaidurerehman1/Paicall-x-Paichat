/**
 * FIN-01: /app/finance — the operational finance ledger. Every estimate, quote, approved expense,
 * invoice, payment, refund and revenue, filtered by property, supplier, category, type and date,
 * with totals for what is shown. A record opens on /app/finance/:id.
 */
import { useMemo, useState } from "react";
import { Link, useLocation } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { Loader2, Plus, Receipt, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader } from "@/components/layout/PageHeader";
import { CATEGORY_LABEL, FINANCE_CATEGORIES, RECORD_TYPES, RECORD_TYPE_LABEL, type FinanceCategory } from "@shared/finance";
import { FIN, day, money, type Lookups, type RecordList } from "@/components/finance/api";
import { RecordDialog, StatusBadge, TypeBadge } from "@/components/finance/RecordParts";

type Filters = { propertyId: string; supplierId: string; category: string; type: string; from: string; to: string; q: string; ticketId: string };
const EMPTY: Filters = { propertyId: "", supplierId: "", category: "", type: "", from: "", to: "", q: "", ticketId: "" };
const ALL = "__all";

function initialFilters(): Filters {
  const p = new URLSearchParams(window.location.search);
  return Object.fromEntries(Object.keys(EMPTY).map((k) => [k, p.get(k) ?? ""])) as Filters;
}

export default function FinancePage() {
  const [, setLocation] = useLocation();
  const [f, setF] = useState<Filters>(initialFilters);
  const [adding, setAdding] = useState(false);
  const set = (k: keyof Filters, v: string) => setF((x) => ({ ...x, [k]: v === ALL ? "" : v }));

  const query = useMemo(() => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(f)) if (v.trim()) p.set(k, v.trim());
    p.set("limit", "200");
    return p.toString();
  }, [f]);
  // Records also change on the server (WhatsApp approvals, bookings), so always load fresh.
  const { data, isLoading } = useQuery<{ data: RecordList }>({ queryKey: [`${FIN}/records?${query}`], refetchOnMount: "always" });
  const { data: lookups } = useQuery<{ data: Lookups }>({ queryKey: [`${FIN}/lookups`] });
  const { data: ws } = useQuery<{ data: { profile: { taxRate: number } } }>({ queryKey: ["/api/workspace"] });
  const rows = data?.data.records ?? [];
  const totals = data?.data.totals ?? [];
  const filtered = Object.values(f).some((v) => v);

  return (
    <div className="space-y-6">
      <PageHeader
        icon={Receipt}
        title="Ledger"
        description="Every cost and income, from quote to approved expense, invoice and payment, linked to the property, supplier or ticket it belongs to."
        actions={<Button onClick={() => setAdding(true)} data-testid="button-new-record"><Plus className="mr-2 h-4 w-4" />New record</Button>}
      />

      <Card className="p-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" data-testid="ledger-filters">
          <div className="space-y-1.5">
            <Label>Property</Label>
            <Select value={f.propertyId || ALL} onValueChange={(v) => set("propertyId", v)}>
              <SelectTrigger data-testid="filter-property"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All properties</SelectItem>
                {(lookups?.data.properties ?? []).map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Supplier</Label>
            <Select value={f.supplierId || ALL} onValueChange={(v) => set("supplierId", v)}>
              <SelectTrigger data-testid="filter-supplier"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All suppliers</SelectItem>
                {(lookups?.data.suppliers ?? []).map((s) => <SelectItem key={s.id} value={s.id}>{s.name}{s.archived ? " (archived)" : ""}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Category</Label>
            <Select value={f.category || ALL} onValueChange={(v) => set("category", v)}>
              <SelectTrigger data-testid="filter-category"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All categories</SelectItem>
                {FINANCE_CATEGORIES.map((c) => <SelectItem key={c} value={c}>{CATEGORY_LABEL[c]}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Type</Label>
            <Select value={f.type || ALL} onValueChange={(v) => set("type", v)}>
              <SelectTrigger data-testid="filter-type"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All types</SelectItem>
                {RECORD_TYPES.map((t) => <SelectItem key={t} value={t}>{RECORD_TYPE_LABEL[t]}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>From</Label>
            <Input type="date" value={f.from} onChange={(e) => set("from", e.target.value)} data-testid="filter-from" />
          </div>
          <div className="space-y-1.5">
            <Label>To</Label>
            <Input type="date" value={f.to} onChange={(e) => set("to", e.target.value)} data-testid="filter-to" />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Search</Label>
            <div className="flex gap-2">
              <Input value={f.q} onChange={(e) => set("q", e.target.value)} placeholder="Description, reference or #number" data-testid="filter-search" />
              {filtered && <Button variant="outline" onClick={() => setF(EMPTY)} data-testid="button-clear-filters"><X className="mr-1 h-4 w-4" />Clear</Button>}
            </div>
          </div>
        </div>
        {f.ticketId && <p className="mt-3 text-sm text-muted-foreground">Showing one ticket's records. <button className="underline" onClick={() => set("ticketId", "")}>Show all</button></p>}
      </Card>

      {totals.length > 0 && (
        <div className="flex flex-wrap gap-2" data-testid="ledger-totals">
          {totals.map((t) => (
            <Card key={`${t.type}-${t.direction}-${t.currency}`} className="px-3 py-2 text-sm">
              <div className="text-xs text-muted-foreground">{RECORD_TYPE_LABEL[t.type]}{t.direction === "income" && t.type !== "revenue" ? " (income)" : ""} · {t.count}</div>
              <div className="font-semibold">{money(t.total, t.currency)}</div>
            </Card>
          ))}
          <p className="w-full text-xs text-muted-foreground">Totals leave out void, rejected, expired and cancelled records.</p>
        </div>
      )}

      <Card className="p-0">
        {isLoading ? (
          <div className="p-6"><Loader2 className="h-5 w-5 text-muted-foreground" /></div>
        ) : !rows.length ? (
          <p className="p-6 text-sm text-muted-foreground">{filtered ? "No records match these filters." : "No records yet. Supplier bookings on maintenance tickets appear here, and you can add bills, invoices and payments yourself."}</p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead><TableHead>#</TableHead><TableHead>Type</TableHead><TableHead>What</TableHead>
                  <TableHead>Supplier</TableHead><TableHead>Category</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Total</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.id} className="cursor-pointer" onClick={() => setLocation(`/app/finance/${r.id}`)} data-testid={`row-record-${r.number}`}>
                    <TableCell className="whitespace-nowrap text-sm">{day(r.recordDate)}</TableCell>
                    <TableCell className="text-sm">
                      <Link href={`/app/finance/${r.id}`} onClick={(e) => e.stopPropagation()} className="hover:underline">#{r.number}</Link>
                    </TableCell>
                    <TableCell><TypeBadge type={r.type} /></TableCell>
                    <TableCell className="text-sm">
                      <div>{r.description}</div>
                      <div className="text-xs text-muted-foreground">
                        {[r.propertyName, r.ticketNumber ? `Ticket #${r.ticketNumber}` : null, r.reference].filter(Boolean).join(" · ")}
                      </div>
                    </TableCell>
                    <TableCell className="text-sm">{r.supplierName ?? "—"}</TableCell>
                    <TableCell className="text-sm">{CATEGORY_LABEL[r.category as FinanceCategory] ?? r.category}</TableCell>
                    <TableCell><StatusBadge record={r} /></TableCell>
                    <TableCell className={`whitespace-nowrap text-right text-sm font-medium ${r.direction === "income" ? "text-emerald-700 dark:text-emerald-400" : ""}`}>
                      {r.direction === "income" ? "+" : ""}{money(r.total, r.currency)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {data?.data.hasMore && <p className="p-3 text-xs text-muted-foreground">Showing the latest 200. Narrow the filters to see older records.</p>}
          </div>
        )}
      </Card>

      {adding && <RecordDialog defaultTaxRate={ws?.data.profile.taxRate} onClose={() => setAdding(false)} onCreated={(r) => setLocation(`/app/finance/${r.id}`)} />}
    </div>
  );
}
