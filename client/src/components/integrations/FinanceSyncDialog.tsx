/**
 * FIN-06: Integrations → Xero / QuickBooks / Google Sheets → Sync settings.
 *   Accounting: on / off, from which date, bills as draft or approved, the account for each finance category, attach
 *   invoice files; the latest bills sent (with a link to each in the tool) and any that failed, with why.
 *   Sheets: on / off and the spreadsheet's link.
 */
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ExternalLink, Loader2, RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import { CATEGORY_LABEL, FINANCE_CATEGORIES } from "@shared/finance";
import type { AccountingSettings, SheetSettings } from "@shared/finance-sync";

type Recent = { recordId: string; number: number; total: number; currency: string; status: string; remoteId: string | null; remoteUrl: string | null; files: number; error: string | null; at: string };
type Data = {
  connectionId: string; provider: string; account: string; lastRunAt: string | null; lastPushAt: string | null; lastError: string | null;
  settings: AccountingSettings | SheetSettings; accounts?: Array<{ code: string; name: string }>; accountsError?: string | null; recent?: Recent[];
};

const NONE = "__default";
const when = (d: string | null) => (d ? new Date(d).toLocaleString() : "never");

export function FinanceSyncDialog({ connectionId, onClose }: { connectionId: string; onClose: () => void }) {
  const { toast } = useToast();
  const key = [`/api/finance-sync/${connectionId}`];
  const { data, isLoading } = useQuery<{ data: Data }>({ queryKey: key });
  const d = data?.data;
  const accounting = d && d.provider !== "google_sheets";
  const [form, setForm] = useState<AccountingSettings | SheetSettings | null>(null);
  useEffect(() => { if (d) setForm(d.settings); }, [d]);
  const save = useMutation({
    mutationFn: async () => (await apiRequest("PUT", `/api/finance-sync/${connectionId}`, form)).json(),
    onSuccess: (r) => { queryClient.setQueryData(key, r); toast({ title: "Sync settings saved" }); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  const now = useMutation({
    mutationFn: async () => (await apiRequest("POST", `/api/finance-sync/${connectionId}/sync`)).json(),
    onSuccess: (r) => { queryClient.setQueryData(key, r); toast({ title: "Synced", description: Object.entries(r.data.stats ?? {}).filter(([, v]) => Number(v) > 0).map(([k, v]) => `${v} ${k}`).join(", ") || "Nothing new to send" }); },
    onError: (e) => toast({ title: "Sync failed", description: errText(e), variant: "destructive" }),
  });

  const a = form as AccountingSettings;
  const s = form as SheetSettings;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto" data-testid="finance-sync-dialog">
        <DialogHeader>
          <DialogTitle>{d ? `${d.account}: finance sync` : "Finance sync"}</DialogTitle>
          <DialogDescription>
            {accounting ? "Supplier invoices are sent as bills, with their invoice file, within a minute of being recorded or changed." : "Every finance record is written to your spreadsheet within a minute or two of any change."}
          </DialogDescription>
        </DialogHeader>
        {isLoading || !d || !form ? <Loader2 className="h-5 w-5 animate-spin" /> : (
          <div className="space-y-4 text-sm">
            <label className="flex items-center gap-2"><Switch checked={form.enabled} onCheckedChange={(v) => setForm({ ...form, enabled: v })} data-testid="switch-finance-sync" />Sync is on</label>
            {accounting ? (
              <>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1"><Label>Send invoices recorded from</Label><Input type="date" value={a.fromDate} onChange={(e) => setForm({ ...a, fromDate: e.target.value })} data-testid="input-sync-from" /></div>
                  <div className="space-y-1"><Label>Bills arrive as</Label>
                    <Select value={a.billStatus} onValueChange={(v) => setForm({ ...a, billStatus: v as AccountingSettings["billStatus"] })}>
                      <SelectTrigger data-testid="select-bill-status"><SelectValue /></SelectTrigger>
                      <SelectContent><SelectItem value="draft">Drafts (your accountant approves them)</SelectItem><SelectItem value="authorised">Approved bills</SelectItem></SelectContent>
                    </Select>
                  </div>
                </div>
                <label className="flex items-center gap-2"><Switch checked={a.sendAttachments} onCheckedChange={(v) => setForm({ ...a, sendAttachments: v })} />Attach the invoice files</label>
                <div className="space-y-2">
                  <div className="font-medium">Expense account per category</div>
                  {d.accountsError && <p className="text-destructive">Accounts couldn't be read: {d.accountsError}</p>}
                  <div className="grid gap-2 sm:grid-cols-2">
                    <AccountPick label="Default (any other category)" value={a.defaultAccount} accounts={d.accounts ?? []} onChange={(v) => setForm({ ...a, defaultAccount: v })} testId="account-default" />
                    {FINANCE_CATEGORIES.filter((c) => !/income/.test(c)).map((c) => (
                      <AccountPick key={c} label={CATEGORY_LABEL[c]} value={a.accounts[c] ?? null} accounts={d.accounts ?? []} testId={`account-${c}`}
                        onChange={(v) => { const next = { ...a.accounts }; if (v) next[c] = v; else delete next[c]; setForm({ ...a, accounts: next }); }} />
                    ))}
                  </div>
                </div>
                <div className="space-y-1">
                  <div className="font-medium">Latest bills</div>
                  {!d.recent?.length ? <p className="text-muted-foreground">None sent yet.</p> : (
                    <ul className="divide-y" data-testid="finance-sync-recent">
                      {d.recent.map((r) => (
                        <li key={r.recordId} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                          <span>Invoice #{r.number} · {r.currency} {r.total.toLocaleString()}{r.files ? ` · ${r.files} file(s)` : ""}</span>
                          {r.error ? <Badge variant="destructive" title={r.error}>Not sent: {r.error.slice(0, 60)}</Badge>
                            : r.remoteUrl ? <a href={r.remoteUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary">Open bill <ExternalLink className="h-3 w-3" /></a>
                            : <Badge variant="secondary">{r.status === "void" ? "Voided" : "Sent"}</Badge>}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </>
            ) : (
              <div className="space-y-1">
                <div className="font-medium">Spreadsheet</div>
                {s.spreadsheetUrl ? <a href={s.spreadsheetUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary" data-testid="link-spreadsheet">Open the spreadsheet <ExternalLink className="h-3 w-3" /></a>
                  : <p className="text-muted-foreground">It is created on the first sync.</p>}
                <p className="text-muted-foreground">Last written: {when(d.lastPushAt)}</p>
              </div>
            )}
            <p className="text-xs text-muted-foreground">Last run: {when(d.lastRunAt)}{d.lastError ? ` · ${d.lastError}` : ""}</p>
          </div>
        )}
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => now.mutate()} disabled={now.isPending} data-testid="button-finance-sync-now">
            <RefreshCw className={`mr-1 h-4 w-4 ${now.isPending ? "animate-spin" : ""}`} />Sync now
          </Button>
          <Button onClick={() => save.mutate()} disabled={!form || save.isPending} data-testid="button-save-finance-sync">Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function AccountPick({ label, value, accounts, onChange, testId }: { label: string; value: string | null; accounts: Array<{ code: string; name: string }>; onChange: (v: string | null) => void; testId: string }) {
  return (
    <div className="space-y-1">
      <Label className="text-xs">{label}</Label>
      <Select value={value ?? NONE} onValueChange={(v) => onChange(v === NONE ? null : v)}>
        <SelectTrigger className="h-8" data-testid={testId}><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE}>{label.startsWith("Default") ? "The tool's first expense account" : "Use the default"}</SelectItem>
          {accounts.map((x) => <SelectItem key={x.code} value={x.code}>{x.code} · {x.name}</SelectItem>)}
          {value && !accounts.some((x) => x.code === value) && <SelectItem value={value}>{value}</SelectItem>}
        </SelectContent>
      </Select>
    </div>
  );
}
