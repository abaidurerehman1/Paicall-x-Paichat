/**
 * FIN-01: building blocks shared by the ledger, the record page and the ticket page — type and
 * status badges, the linked-records chain, and the dialog that adds a record (optionally
 * following another one: quote → expense → invoice → payment → refund).
 */
import { useEffect, useState } from "react";
import { Link } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Loader2, Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import {
  CATEGORY_LABEL, FINANCE_CATEGORIES, PAYMENT_METHODS, PAYMENT_METHOD_LABEL, RECORD_TYPE_LABEL, STATUS_LABEL, TAXABLE_TYPES,
  canFollow, computeTotals, isDead, type RecordType,
} from "@shared/finance";
import { FIN, asTree, isOverdue, money, refreshFinance, type FinanceRecord, type Lookups } from "./api";

const TYPE_STYLE: Record<RecordType, string> = {
  estimate: "bg-slate-100 text-slate-700 border-slate-300 dark:bg-slate-800 dark:text-slate-200",
  quote: "bg-sky-100 text-sky-800 border-sky-300 dark:bg-sky-950 dark:text-sky-200",
  expense: "bg-violet-100 text-violet-800 border-violet-300 dark:bg-violet-950 dark:text-violet-200",
  invoice: "bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950 dark:text-amber-200",
  payment: "bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950 dark:text-emerald-200",
  refund: "bg-rose-100 text-rose-800 border-rose-300 dark:bg-rose-950 dark:text-rose-200",
  revenue: "bg-teal-100 text-teal-800 border-teal-300 dark:bg-teal-950 dark:text-teal-200",
};

export function TypeBadge({ type }: { type: RecordType }) {
  return <Badge variant="outline" className={`whitespace-nowrap ${TYPE_STYLE[type]}`} data-testid={`type-${type}`}>{RECORD_TYPE_LABEL[type]}</Badge>;
}

export function StatusBadge({ record }: { record: Pick<FinanceRecord, "type" | "status" | "dueDate"> }) {
  const overdue = isOverdue(record);
  const tone = overdue ? "destructive" : isDead(record.status) ? "outline" : ["paid", "confirmed", "approved", "recorded"].includes(record.status) ? "default" : "secondary";
  return <Badge variant={tone} className="whitespace-nowrap">{overdue ? "Overdue" : STATUS_LABEL[record.status] ?? record.status}</Badge>;
}

/** The records of a ticket or chain, indented by what follows what. */
export function LinkedRecords({ records, currentId, onAdd }: { records: FinanceRecord[]; currentId?: string; onAdd?: (parent: FinanceRecord, type: RecordType) => void }) {
  if (!records.length) return <p className="text-sm text-muted-foreground">None yet.</p>;
  return (
    <ol className="space-y-2" data-testid="linked-records">
      {asTree(records).map(({ record: r, depth }) => {
        // The usual next step only: invoice an approved expense, pay an invoice.
        const next: RecordType[] = r.type === "expense" && r.status === "approved" ? ["invoice"] : r.type === "invoice" && !canFollow(r, "payment") ? ["payment"] : [];
        return (
          <li key={r.id} style={{ paddingLeft: `${Math.min(depth, 4) * 8}px` }} data-testid={`linked-${r.type}-${r.number}`}>
            <div className={`rounded-md border p-2 text-sm ${r.id === currentId ? "border-primary bg-primary/5" : ""} ${isDead(r.status) ? "opacity-60" : ""}`}>
              <div className="flex flex-wrap items-center gap-2">
                <TypeBadge type={r.type} />
                <Link href={`/app/finance/${r.id}`} className="font-medium hover:underline">#{r.number}</Link>
                <StatusBadge record={r} />
                <span className="ml-auto whitespace-nowrap font-medium">{money(r.total, r.currency)}</span>
              </div>
              <div className="mt-1 text-xs text-muted-foreground">
                {[r.supplierName, r.reference, r.approvedVia === "auto_rule" ? "approved by spend rule" : r.approvedVia === "approval" ? "approved by approver" : null].filter(Boolean).join(" · ") || r.description}
              </div>
              {onAdd && next.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {next.map((t) => (
                    <Button key={t} size="sm" variant="outline" className="h-7" onClick={() => onAdd(r, t)} data-testid={`button-add-${t}-${r.number}`}>
                      <Plus className="mr-1 h-3 w-3" />{t === "invoice" ? "Add invoice" : "Record payment"}
                    </Button>
                  ))}
                </div>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

type Draft = {
  type: RecordType; direction: "cost" | "income"; category: string; description: string; amount: string; taxRate: string; recordDate: string;
  dueDate: string; reference: string; paymentMethod: string; propertyId: string; supplierId: string; department: string; notes: string;
};

const today = () => new Date().toISOString().slice(0, 10);
const NONE = "__none";

/**
 * Adds a record. With `parent` it follows that record: links, currency and category are carried
 * on by the server, and the amount defaults to what is left to pay (`balance`).
 */
export function RecordDialog({ parent, type: presetType, balance, defaultTaxRate, onClose, onCreated }: {
  parent?: FinanceRecord | null; type?: RecordType; balance?: number | null; defaultTaxRate?: number;
  onClose: () => void; onCreated?: (r: FinanceRecord) => void;
}) {
  const { toast } = useToast();
  const { data: lookups } = useQuery<{ data: Lookups }>({ queryKey: [`${FIN}/lookups`], enabled: !parent });
  const startType: RecordType = presetType ?? "invoice";
  const paysParent = Boolean(parent) && (startType === "payment" || startType === "refund");
  // What is left to pay / refund, when the caller did not pass it.
  const { data: parentDetail } = useQuery<{ data: { balance: number | null } }>({ queryKey: [`${FIN}/records/${parent?.id}`], enabled: paysParent && balance === undefined });
  const left = balance ?? parentDetail?.data.balance ?? null;
  const startAmount = parent ? (paysParent ? left : parent.amount) : null;
  const [d, setD] = useState<Draft>({
    type: startType, direction: "cost", category: parent?.category ?? "repairs", description: "", amount: startAmount != null ? String(startAmount) : "",
    taxRate: parent && startType !== "payment" ? String(parent.taxRate) : String(defaultTaxRate ?? 0), recordDate: today(), dueDate: "", reference: "",
    paymentMethod: "bank_transfer", propertyId: "", supplierId: "", department: "", notes: "",
  });
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));
  useEffect(() => {
    if (paysParent && left != null) setD((x) => (x.amount === "" ? { ...x, amount: String(left) } : x));
  }, [paysParent, left]);
  const taxable = TAXABLE_TYPES.includes(d.type);
  const isMoneyMove = d.type === "payment" || d.type === "refund";
  const totals = computeTotals(Number(d.amount) || 0, taxable ? Number(d.taxRate) || 0 : 0);

  const save = useMutation({
    mutationFn: async () => {
      const body: Record<string, unknown> = {
        type: d.type, amount: Number(d.amount), recordDate: d.recordDate, notes: d.notes.trim() || null, reference: d.reference.trim() || null,
      };
      if (taxable) body.taxRate = Number(d.taxRate) || 0;
      if (d.type === "invoice" && d.dueDate) body.dueDate = d.dueDate;
      if (isMoneyMove) body.paymentMethod = d.paymentMethod;
      if (d.description.trim()) body.description = d.description.trim();
      if (parent) body.parentId = parent.id;
      else {
        Object.assign(body, { direction: d.direction, category: d.category, propertyId: d.propertyId || null, supplierId: d.supplierId || null, department: d.department.trim() || null });
      }
      return (await apiRequest("POST", `${FIN}/records`, body)).json();
    },
    onSuccess: (res: { data: FinanceRecord }) => {
      refreshFinance();
      toast({ title: `${RECORD_TYPE_LABEL[res.data.type]} #${res.data.number} recorded` });
      onCreated?.(res.data);
      onClose();
    },
    onError: (e) => toast({ title: "Not recorded", description: errText(e), variant: "destructive" }),
  });

  const valid = d.amount !== "" && Number(d.amount) >= 0 && (parent || d.description.trim()) && d.recordDate;
  const types: RecordType[] = parent ? [startType] : ["invoice", "payment", "quote", "estimate", "expense", "revenue"];

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{parent ? `${RECORD_TYPE_LABEL[d.type]} for #${parent.number}` : "New record"}</DialogTitle>
          <DialogDescription>
            {parent ? `Linked to ${RECORD_TYPE_LABEL[parent.type].toLowerCase()} #${parent.number} (${parent.description}).`
              : "Record a cost or income and link it to what it is for."}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          {!parent && (
            <div className="space-y-1.5">
              <Label>Type</Label>
              <Select value={d.type} onValueChange={(v) => setD((x) => ({ ...x, type: v as RecordType, direction: v === "revenue" ? "income" : x.direction, category: v === "revenue" ? "booking_income" : x.category }))}>
                <SelectTrigger data-testid="select-record-type"><SelectValue /></SelectTrigger>
                <SelectContent>{types.map((t) => <SelectItem key={t} value={t}>{RECORD_TYPE_LABEL[t]}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          )}
          {!parent && d.type !== "revenue" && (
            <div className="space-y-1.5">
              <Label>Money</Label>
              <Select value={d.direction} onValueChange={(v) => set("direction", v as Draft["direction"])}>
                <SelectTrigger data-testid="select-record-direction"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="cost">Going out (a cost)</SelectItem>
                  <SelectItem value="income">Coming in (income)</SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}
          {!parent && (
            <div className="space-y-1.5 sm:col-span-2">
              <Label>What for</Label>
              <Input value={d.description} onChange={(e) => set("description", e.target.value)} placeholder="e.g. DEWA electricity, March" data-testid="input-record-description" />
            </div>
          )}
          {!parent && (
            <div className="space-y-1.5">
              <Label>Category</Label>
              <Select value={d.category} onValueChange={(v) => set("category", v)}>
                <SelectTrigger data-testid="select-record-category"><SelectValue /></SelectTrigger>
                <SelectContent>{FINANCE_CATEGORIES.map((c) => <SelectItem key={c} value={c}>{CATEGORY_LABEL[c]}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          )}
          <div className="space-y-1.5">
            <Label>{isMoneyMove ? "Amount paid" : taxable ? "Amount before tax" : "Amount"}</Label>
            <Input type="number" min={0} step="0.01" value={d.amount} onChange={(e) => set("amount", e.target.value)} data-testid="input-record-amount" />
            {parent && isMoneyMove && left != null && <p className="text-xs text-muted-foreground">Left to {d.type === "refund" ? "refund" : "pay"}: {money(left, parent.currency)}</p>}
          </div>
          {taxable && (
            <div className="space-y-1.5">
              <Label>Tax %</Label>
              <Input type="number" min={0} max={100} step="0.001" value={d.taxRate} onChange={(e) => set("taxRate", e.target.value)} data-testid="input-record-tax" />
              {Number(d.taxRate) > 0 && <p className="text-xs text-muted-foreground">Total with tax: {totals.total.toLocaleString(undefined, { minimumFractionDigits: 2 })}</p>}
            </div>
          )}
          <div className="space-y-1.5">
            <Label>{isMoneyMove ? "Paid on" : "Date"}</Label>
            <Input type="date" value={d.recordDate} onChange={(e) => set("recordDate", e.target.value)} data-testid="input-record-date" />
          </div>
          {d.type === "invoice" && (
            <div className="space-y-1.5">
              <Label>Due</Label>
              <Input type="date" value={d.dueDate} onChange={(e) => set("dueDate", e.target.value)} data-testid="input-record-due" />
            </div>
          )}
          {isMoneyMove && (
            <div className="space-y-1.5">
              <Label>Method</Label>
              <Select value={d.paymentMethod} onValueChange={(v) => set("paymentMethod", v)}>
                <SelectTrigger data-testid="select-record-method"><SelectValue /></SelectTrigger>
                <SelectContent>{PAYMENT_METHODS.map((m) => <SelectItem key={m} value={m}>{PAYMENT_METHOD_LABEL[m]}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          )}
          <div className="space-y-1.5">
            <Label>{d.type === "invoice" ? "Invoice number" : isMoneyMove ? "Payment reference" : "Reference"}</Label>
            <Input value={d.reference} onChange={(e) => set("reference", e.target.value)} data-testid="input-record-reference" />
          </div>
          {!parent && (
            <>
              <div className="space-y-1.5">
                <Label>Property</Label>
                <Select value={d.propertyId || NONE} onValueChange={(v) => set("propertyId", v === NONE ? "" : v)}>
                  <SelectTrigger data-testid="select-record-property"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>None</SelectItem>
                    {(lookups?.data.properties ?? []).map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Supplier</Label>
                <Select value={d.supplierId || NONE} onValueChange={(v) => set("supplierId", v === NONE ? "" : v)}>
                  <SelectTrigger data-testid="select-record-supplier"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>None</SelectItem>
                    {(lookups?.data.suppliers ?? []).filter((s) => !s.archived).map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label>Department</Label>
                <Input value={d.department} onChange={(e) => set("department", e.target.value)} placeholder="Optional, e.g. Operations" data-testid="input-record-department" />
              </div>
            </>
          )}
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Notes</Label>
            <Textarea rows={2} value={d.notes} onChange={(e) => set("notes", e.target.value)} data-testid="input-record-notes" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={() => save.mutate()} disabled={!valid || save.isPending} data-testid="button-save-record">
            {save.isPending && <Loader2 className="mr-2 h-4 w-4" />}Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
