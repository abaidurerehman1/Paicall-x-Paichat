/**
 * HHO-17 on Properties → Owners: the owner's private portal link (make, send, revoke) and their
 * monthly statement (view the totals, download the PDF).
 */
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Copy, Download, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { downloadPrivateFile } from "@/lib/private-files";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import { HH, type Owner } from "@/components/holiday-homes/shared";

export type StatementSection = {
  currency: string; revenue: number; fee: number; expenseTotal: number; net: number;
  bookings: Array<{ recordId: string; label: string; date: string; gross: number | null; net: number; propertyName: string | null }>;
  expenses: Array<{ recordId: string; date: string; description: string; supplierName: string | null; propertyName: string | null; amount: number; files: Array<{ recordId: string; id: string; name: string }> }>;
};
export type Statement = { month: string; business: string; owner: { name: string }; properties: Array<{ id: string; name: string }>; sections: StatementSection[] };

const fmt = (n: number, c: string) => `${c} ${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const lastMonth = () => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); return d.toISOString().slice(0, 7); };

/** The statement's totals per currency (shared with the owner portal). */
export function StatementSummary({ s }: { s: Statement }) {
  if (!s.sections.length) return <p className="text-sm text-muted-foreground" data-testid="statement-empty">No bookings or expenses in {s.month}.</p>;
  return (
    <div className="space-y-3" data-testid="statement-summary">
      {s.sections.map((x) => (
        <table key={x.currency} className="w-full text-sm">
          <tbody>
            <tr><td>Revenue ({x.bookings.length} booking{x.bookings.length === 1 ? "" : "s"})</td><td className="text-right">{fmt(x.revenue, x.currency)}</td></tr>
            <tr><td>Management fee</td><td className="text-right">− {fmt(x.fee, x.currency)}</td></tr>
            <tr><td>Expenses ({x.expenses.length})</td><td className="text-right">− {fmt(x.expenseTotal, x.currency)}</td></tr>
            <tr className="font-semibold border-t"><td className="pt-1">Net payout</td><td className="pt-1 text-right" data-testid={`statement-net-${x.currency}`}>{fmt(x.net, x.currency)}</td></tr>
          </tbody>
        </table>
      ))}
    </div>
  );
}

export function OwnerStatementDialog({ owner, onClose }: { owner: Owner; onClose: () => void }) {
  const { toast } = useToast();
  const [month, setMonth] = useState(lastMonth());
  const { data, isFetching } = useQuery<{ data: Statement }>({ queryKey: [`${HH}/owners/${owner.id}/statements/${month}`], enabled: /^\d{4}-\d{2}$/.test(month) });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>{owner.name}: statement</DialogTitle><DialogDescription>Bookings, your fee, expenses with invoices and the net payout, from the ledger.</DialogDescription></DialogHeader>
        <div className="space-y-1.5"><Label>Month</Label><Input type="month" value={month} onChange={(e) => setMonth(e.target.value)} data-testid="input-statement-month" /></div>
        {isFetching || !data ? <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /> : <StatementSummary s={data.data} />}
        <DialogFooter>
          <Button variant="outline" onClick={() => downloadPrivateFile(`${HH}/owners/${owner.id}/statements/${month}/pdf`, `statement-${owner.name}-${month}.pdf`).catch((e) => toast({ title: "Not downloaded", description: errText(e), variant: "destructive" }))}
            data-testid="button-statement-pdf"><Download className="h-4 w-4 mr-2" />PDF</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function OwnerPortalDialog({ owner, onClose }: { owner: Owner; onClose: () => void }) {
  const { toast } = useToast();
  const [link, setLink] = useState<string | null>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: [`${HH}/owners`] });
  const make = useMutation({
    mutationFn: async (send: boolean) => (await apiRequest("POST", `${HH}/owners/${owner.id}/portal-link`, { send })).json(),
    onSuccess: (r: { data: { link: string; sent: string[] } }, send) => {
      setLink(r.data.link);
      refresh();
      toast({ title: "New portal link made", description: send ? (r.data.sent.length ? `Sent by ${r.data.sent.join(" and ")}.` : "It could not be sent — copy it instead.") : "The old link no longer works." });
    },
    onError: (e) => toast({ title: "Not made", description: errText(e), variant: "destructive" }),
  });
  const revoke = useMutation({
    mutationFn: async () => (await apiRequest("DELETE", `${HH}/owners/${owner.id}/portal-link`)).json(),
    onSuccess: () => { setLink(null); refresh(); toast({ title: "Portal link revoked" }); },
    onError: (e) => toast({ title: "Not revoked", description: errText(e), variant: "destructive" }),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{owner.name}: owner portal</DialogTitle>
          <DialogDescription>A private link, read-only: their properties only — bookings, repairs, expenses with invoices, monthly statements, and approvals waiting for them.</DialogDescription>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          {owner.portalLinkCreatedAt ? `Link made ${new Date(owner.portalLinkCreatedAt).toLocaleDateString()}${owner.portalLastSeenAt ? `, last opened ${new Date(owner.portalLastSeenAt).toLocaleString()}` : ", not opened yet"}.` : "No link yet."}
        </p>
        {link && (
          <div className="flex gap-2">
            <Input readOnly value={link} data-testid="input-portal-link" />
            <Button size="icon" variant="outline" aria-label="Copy" onClick={() => navigator.clipboard.writeText(link).then(() => toast({ title: "Copied" }))}><Copy className="h-4 w-4" /></Button>
          </div>
        )}
        <DialogFooter className="gap-2 flex-wrap">
          {owner.portalLinkCreatedAt && <Button variant="ghost" className="text-destructive" onClick={() => revoke.mutate()} disabled={revoke.isPending}>Revoke</Button>}
          <Button variant="outline" onClick={() => make.mutate(false)} disabled={make.isPending} data-testid="button-portal-link">{owner.portalLinkCreatedAt ? "New link" : "Make link"}</Button>
          <Button onClick={() => make.mutate(true)} disabled={make.isPending || !(owner.email || owner.phone)}>Make and send</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
