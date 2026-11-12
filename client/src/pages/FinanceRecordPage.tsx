/**
 * FIN-01: /app/finance/:id — one ledger record: what it is (type, status, amounts, links), what can
 * happen next (approve a quote, add the invoice, record a payment, void), the records it is linked
 * to, its files and its history.
 */
import { useRef, useState } from "react";
import { Link, useRoute } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ChevronLeft, Download, Loader2, Paperclip, Plus, Receipt, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PageHeader } from "@/components/layout/PageHeader";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import {
  ATTACHMENT_TYPES, CATEGORY_LABEL, MAX_ATTACHMENT_MB, PAYMENT_METHOD_LABEL, RECORD_TYPE_LABEL, STATUS_LABEL,
  type FinanceCategory, type RecordType,
} from "@shared/finance";
import { FIN, day, money, openAttachment, refreshFinance, uploadAttachment, type RecordDetail } from "@/components/finance/api";
import { LinkedRecords, RecordDialog, StatusBadge, TypeBadge } from "@/components/finance/RecordParts";

const when = (v: string) => new Date(v).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/** Button wording for a status change. */
const ACTION_LABEL: Record<string, string> = { approved: "Approve", rejected: "Reject", void: "Void", cancelled: "Cancel", confirmed: "Confirm" };
const ADD_LABEL: Partial<Record<RecordType, string>> = { quote: "Add quote", expense: "Approve as expense", invoice: "Add invoice", payment: "Record payment", refund: "Record refund" };

function historyText(action: string, data: Record<string, any>) {
  const [, type, what] = action.split(".");
  const label = RECORD_TYPE_LABEL[type as RecordType] ?? type;
  if (what === "created") return `${label} recorded (${STATUS_LABEL[data.status] ?? data.status})`;
  if (what === "updated") return `Details changed: ${(data.changed ?? []).join(", ")}`;
  if (type === "attachment") return what === "added" ? `File attached: ${data.file}` : `File removed: ${data.file}`;
  const via = data.via === "auto_rule" ? " by the spend rule" : data.via === "approval" ? " by the approver" : "";
  return `${STATUS_LABEL[data.from] ?? data.from ?? ""} → ${STATUS_LABEL[what] ?? what}${via}${data.note ? ` — ${data.note}` : ""}`;
}

export default function FinanceRecordPage() {
  const [, params] = useRoute("/app/finance/:id");
  const id = params?.id ?? "";
  const { toast } = useToast();
  const fileInput = useRef<HTMLInputElement>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [adding, setAdding] = useState<{ parentId: string; type: RecordType } | null>(null);
  const { data, isLoading, error } = useQuery<{ data: RecordDetail }>({ queryKey: [`${FIN}/records/${id}`], enabled: Boolean(id), refetchOnMount: "always" });

  const change = useMutation({
    mutationFn: async (status: string) => (await apiRequest("POST", `${FIN}/records/${id}/status`, { status, note: note.trim() || null })).json(),
    onSuccess: (_r, status) => { refreshFinance(); setConfirm(null); setNote(""); toast({ title: `${ACTION_LABEL[status] ?? status} — done` }); },
    onError: (e) => toast({ title: "Not changed", description: errText(e), variant: "destructive" }),
  });
  const upload = useMutation({
    mutationFn: (file: File) => uploadAttachment(id, file),
    onSuccess: () => { refreshFinance(); toast({ title: "File attached" }); },
    onError: (e) => toast({ title: "Not attached", description: errText(e), variant: "destructive" }),
  });
  const removeFile = useMutation({
    mutationFn: async (fileId: string) => (await apiRequest("DELETE", `${FIN}/records/${id}/attachments/${fileId}`)).json(),
    onSuccess: () => { refreshFinance(); toast({ title: "File removed" }); },
    onError: (e) => toast({ title: "Not removed", description: errText(e), variant: "destructive" }),
  });

  if (isLoading) return <Loader2 className="h-6 w-6 text-muted-foreground" />;
  if (error || !data) return <p className="text-sm text-muted-foreground">This record was not found. <Link href="/app/finance" className="underline">Back to the ledger</Link></p>;
  const { record: r, linked, history, balance, nextStatuses, canAdd } = data.data;
  const parentOf = (pid: string) => linked.find((x) => x.id === pid) ?? (pid === r.id ? r : null);

  const facts: Array<[string, React.ReactNode]> = [
    ["Date", day(r.recordDate)],
    ...(r.dueDate ? [["Due", day(r.dueDate)] as [string, React.ReactNode]] : []),
    ["Category", CATEGORY_LABEL[r.category as FinanceCategory] ?? r.category],
    ["Money", r.direction === "income" ? "Coming in" : "Going out"],
    ...(r.reference ? [["Reference", r.reference] as [string, React.ReactNode]] : []),
    ...(r.paymentMethod ? [["Method", PAYMENT_METHOD_LABEL[r.paymentMethod as keyof typeof PAYMENT_METHOD_LABEL] ?? r.paymentMethod] as [string, React.ReactNode]] : []),
    ...(r.propertyName ? [["Property", r.propertyName] as [string, React.ReactNode]] : []),
    ...(r.ownerName ? [["Owner", r.ownerName] as [string, React.ReactNode]] : []),
    ...(r.supplierName ? [["Supplier", r.supplierName] as [string, React.ReactNode]] : []),
    ...(r.contactName ? [["Customer", r.contactName] as [string, React.ReactNode]] : []),
    ...(r.ticketId ? [["Ticket", <Link key="t" href={`/app/maintenance/${r.ticketId}`} className="underline">#{r.ticketNumber}</Link>] as [string, React.ReactNode]] : []),
    ...(r.department ? [["Department", r.department] as [string, React.ReactNode]] : []),
    ...(r.approvedVia ? [["Approved", r.approvedVia === "auto_rule" ? "Automatically, under the spend limit" : r.approvedVia === "approval" ? "By the approver" : "By staff"] as [string, React.ReactNode]] : []),
  ];

  return (
    <div className="space-y-6">
      <Link href="/app/finance" className="inline-flex items-center text-sm text-muted-foreground hover:text-foreground"><ChevronLeft className="h-4 w-4" />Ledger</Link>
      <PageHeader
        icon={Receipt}
        title={<span className="flex flex-wrap items-center gap-2">#{r.number} {r.description}</span>}
        description={<span className="flex flex-wrap items-center gap-2"><TypeBadge type={r.type} /><StatusBadge record={r} /></span>}
        actions={
          <div className="flex flex-wrap gap-2">
            {canAdd.filter((t) => t !== "expense").map((t) => (
              <Button key={t} variant="outline" onClick={() => setAdding({ parentId: r.id, type: t })} data-testid={`button-add-${t}`}><Plus className="mr-1 h-4 w-4" />{ADD_LABEL[t] ?? RECORD_TYPE_LABEL[t]}</Button>
            ))}
            {nextStatuses.map((s) => (
              <Button key={s} variant={s === "approved" || s === "confirmed" ? "default" : "outline"} onClick={() => setConfirm(s)} data-testid={`button-status-${s}`}>{ACTION_LABEL[s] ?? s}</Button>
            ))}
          </div>
        }
      />

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card className="p-4">
            <div className="grid gap-4 sm:grid-cols-3" data-testid="record-amounts">
              <div><div className="text-xs text-muted-foreground">Before tax</div><div className="text-lg font-semibold">{money(r.amount, r.currency)}</div></div>
              <div><div className="text-xs text-muted-foreground">Tax{r.taxRate ? ` (${r.taxRate}%)` : ""}</div><div className="text-lg font-semibold">{money(r.taxAmount, r.currency)}</div></div>
              <div><div className="text-xs text-muted-foreground">Total</div><div className="text-lg font-semibold" data-testid="record-total">{money(r.total, r.currency)}</div></div>
            </div>
            {r.type === "invoice" && r.direction === "cost" && <AccountingLinks recordId={r.id} />}
            {balance != null && r.type !== "payment" && (
              <p className="mt-3 text-sm" data-testid="record-balance">{balance > 0 ? <>Left to pay: <strong>{money(balance, r.currency)}</strong></> : "Fully paid."}</p>
            )}
            <dl className="mt-4 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
              {facts.map(([k, v]) => <div key={k} className="flex gap-2"><dt className="w-24 shrink-0 text-muted-foreground">{k}</dt><dd>{v}</dd></div>)}
            </dl>
            {r.notes && <p className="mt-4 whitespace-pre-wrap text-sm">{r.notes}</p>}
          </Card>

          <Card className="space-y-3 p-4">
            <h2 className="font-semibold">Linked records</h2>
            <p className="text-xs text-muted-foreground">What this cost went through: quote, approval, invoice and payment.</p>
            <LinkedRecords records={linked} currentId={r.id} onAdd={(parent, type) => setAdding({ parentId: parent.id, type })} />
          </Card>
        </div>

        <div className="space-y-6">
          <Card className="space-y-3 p-4">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold">Files</h2>
              <Button size="sm" variant="outline" onClick={() => fileInput.current?.click()} disabled={upload.isPending} data-testid="button-attach">
                {upload.isPending ? <Loader2 className="mr-1 h-4 w-4" /> : <Paperclip className="mr-1 h-4 w-4" />}Attach
              </Button>
              <input ref={fileInput} type="file" className="hidden" accept={Object.keys(ATTACHMENT_TYPES).join(",")} data-testid="input-attachment"
                onChange={(e) => { const file = e.target.files?.[0]; if (file) upload.mutate(file); e.target.value = ""; }} />
            </div>
            <p className="text-xs text-muted-foreground">Quote, invoice or receipt: PDF, JPEG, PNG or WebP, up to {MAX_ATTACHMENT_MB} MB.</p>
            {!r.attachments.length ? <p className="text-sm text-muted-foreground">No files.</p> : (
              <ul className="space-y-2" data-testid="attachments">
                {r.attachments.map((a) => (
                  <li key={a.id} className="flex items-center gap-2 text-sm">
                    <button type="button" className="flex min-w-0 flex-1 items-center gap-1 text-left hover:underline" data-testid={`attachment-${a.id}`}
                      onClick={() => openAttachment(r.id, a.id).catch((e) => toast({ title: "Not opened", description: errText(e), variant: "destructive" }))}>
                      <Download className="h-4 w-4 shrink-0" /><span className="truncate">{a.name}</span>
                    </button>
                    <span className="text-xs text-muted-foreground">{Math.max(1, Math.round(a.size / 1024))} KB</span>
                    <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => removeFile.mutate(a.id)} aria-label={`Remove ${a.name}`}><Trash2 className="h-4 w-4" /></Button>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card className="space-y-3 p-4">
            <h2 className="font-semibold">History</h2>
            <ol className="space-y-2" data-testid="record-history">
              {history.map((h) => (
                <li key={h.id} className="border-l-2 border-muted pl-3 text-sm">
                  <div className="text-xs text-muted-foreground">{when(h.createdAt)} · {h.actorType === "system" ? "automatic" : h.actorType.replace("_", " ")}</div>
                  <div>{historyText(h.action, h.data ?? {})}</div>
                </li>
              ))}
            </ol>
          </Card>
        </div>
      </div>

      <Dialog open={Boolean(confirm)} onOpenChange={(o) => !o && setConfirm(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{confirm ? `${ACTION_LABEL[confirm] ?? confirm} ${RECORD_TYPE_LABEL[r.type].toLowerCase()} #${r.number}?` : ""}</DialogTitle>
            <DialogDescription>
              {confirm === "approved" ? "An approved expense is recorded for it." : confirm === "void" || confirm === "cancelled" ? "It stays in the ledger, marked so, and no longer counts in totals." : "This is recorded in the history."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label>Note (optional)</Label>
            <Input value={note} onChange={(e) => setNote(e.target.value)} data-testid="input-status-note" />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirm(null)}>Back</Button>
            <Button onClick={() => confirm && change.mutate(confirm)} disabled={change.isPending} data-testid="button-confirm-status">
              {change.isPending && <Loader2 className="mr-2 h-4 w-4" />}{confirm ? ACTION_LABEL[confirm] ?? confirm : ""}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {adding && (
        <RecordDialog
          parent={parentOf(adding.parentId)}
          type={adding.type}
          balance={adding.parentId === r.id ? balance : undefined}
          onClose={() => setAdding(null)}
        />
      )}
    </div>
  );
}

const TOOL_NAME: Record<string, string> = { xero: "Xero", quickbooks: "QuickBooks" };

/** FIN-06: where this supplier invoice went (the bill in Xero / QuickBooks), or why it wasn't sent. */
function AccountingLinks({ recordId }: { recordId: string }) {
  const { data } = useQuery<{ data: Array<{ provider: string; account: string; url: string | null; files: number; error: string | null }> }>({ queryKey: [`/api/finance-sync/records/${recordId}`], retry: false });
  if (!data?.data.length) return null;
  return (
    <ul className="mt-3 space-y-1 text-sm" data-testid="record-accounting">
      {data.data.map((l) => (
        <li key={l.provider + l.account}>
          {TOOL_NAME[l.provider] ?? l.provider} ({l.account}):{" "}
          {l.error ? <span className="text-destructive">not sent: {l.error}</span>
            : l.url ? <a href={l.url} target="_blank" rel="noreferrer" className="text-primary underline">open the bill</a>
            : "sent"}
          {!l.error && l.files ? ` · ${l.files} file(s) attached` : ""}
        </li>
      ))}
    </ul>
  );
}
