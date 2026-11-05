/**
 * INB-11: Integrations → HubSpot → Sync settings — what syncs, the field mapping, the conflict rule and the
 * activity log (calls, messages), with the sync's status and "Sync now".
 */
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Plus, RefreshCw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import {
  CONFLICT_RULE_LABEL, CONFLICT_RULES, LOCAL_CRM_FIELD_LABEL, LOCAL_CRM_FIELDS, type CrmSyncSettings, type FieldMapping, type SyncDirection,
} from "@shared/crm-sync";

type State = {
  connection: { id: string; label: string | null };
  settings: CrmSyncSettings;
  status: { lastPushAt: string | null; lastPullAt: string | null; lastError: string | null; linked: Record<string, number> };
};

const DIRECTION_LABEL: Record<SyncDirection, string> = { both: "Both ways", push: "To the CRM only", pull: "From the CRM only" };
const when = (v: string | null) => (v ? new Date(v).toLocaleString() : "not yet");

export function CrmSyncDialog({ connectionId, onClose }: { connectionId: string; onClose: () => void }) {
  const { toast } = useToast();
  const key = `/api/crm-sync/${connectionId}`;
  const { data } = useQuery<{ data: State }>({ queryKey: [key], staleTime: 0, refetchInterval: 15_000 });
  const [s, setS] = useState<CrmSyncSettings | null>(null);
  useEffect(() => { if (data?.data && !s) setS(data.data.settings); }, [data?.data, s]);
  const save = useMutation({
    mutationFn: async () => (await apiRequest("PUT", key, s)).json(),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: [key] }); toast({ title: "Sync settings saved" }); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  const syncNow = useMutation({
    mutationFn: async () => (await apiRequest("POST", `${key}/sync`)).json(),
    onSuccess: (r: { data: Record<string, number> }) => {
      queryClient.invalidateQueries({ queryKey: [key] });
      const moved = Object.entries(r.data ?? {}).filter(([, v]) => v > 0).map(([k, v]) => `${v} ${k}`);
      toast({ title: "Synced", description: moved.length ? moved.join(", ") : "Everything was already up to date." });
    },
    onError: (e) => toast({ title: "Sync failed", description: errText(e), variant: "destructive" }),
  });
  const st = data?.data.status;
  const setRow = (i: number, p: Partial<FieldMapping>) => s && setS({ ...s, mapping: s.mapping.map((m, j) => (j === i ? { ...m, ...p } : m)) });
  const locals = [...LOCAL_CRM_FIELDS] as string[];

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto" data-testid="crm-sync-dialog">
        <DialogHeader>
          <DialogTitle>HubSpot sync: {data?.data.connection.label ?? "…"}</DialogTitle>
          <DialogDescription>Leads and HubSpot contacts are kept the same both ways (checked every few seconds); calls and conversations are logged on the contact.</DialogDescription>
        </DialogHeader>
        {st && (
          <div className="grid gap-1 rounded-md border p-3 text-xs text-muted-foreground sm:grid-cols-2" data-testid="crm-sync-status">
            <span>Last sent to HubSpot: {when(st.lastPushAt)}</span>
            <span>Last read from HubSpot: {when(st.lastPullAt)}</span>
            <span>Linked: {st.linked.lead ?? 0} leads · {st.linked.call ?? 0} calls · {st.linked.conversation ?? 0} conversations</span>
            {st.lastError && <span className="text-destructive sm:col-span-2">{st.lastError}</span>}
          </div>
        )}
        {s && (
          <div className="space-y-4 text-sm">
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="flex items-center gap-2"><Switch checked={s.enabled} onCheckedChange={(v) => setS({ ...s, enabled: v })} data-testid="switch-crm-enabled" />Sync on</label>
              <label className="flex items-center gap-2"><Switch checked={s.pushLeads} onCheckedChange={(v) => setS({ ...s, pushLeads: v })} />Send leads to HubSpot</label>
              <label className="flex items-center gap-2"><Switch checked={s.pullContacts} onCheckedChange={(v) => setS({ ...s, pullContacts: v })} />New HubSpot contacts become leads</label>
              <label className="flex items-center gap-2"><Switch checked={s.logCalls} onCheckedChange={(v) => setS({ ...s, logCalls: v })} data-testid="switch-crm-calls" />Log calls (outcome, summary, recording link)</label>
              <label className="flex items-center gap-2"><Switch checked={s.logMessages} onCheckedChange={(v) => setS({ ...s, logMessages: v })} />Log conversations as notes</label>
              <label className="flex items-center gap-2"><Switch checked={s.pushDeals} onCheckedChange={(v) => setS({ ...s, pushDeals: v })} />Leads with a deal value get a deal</label>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">When both sides changed:</span>
              <Select value={s.conflictRule} onValueChange={(v) => setS({ ...s, conflictRule: v as CrmSyncSettings["conflictRule"] })}>
                <SelectTrigger className="w-[230px]" data-testid="select-conflict-rule"><SelectValue /></SelectTrigger>
                <SelectContent>{CONFLICT_RULES.map((r) => <SelectItem key={r} value={r}>{CONFLICT_RULE_LABEL[r]}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-2" data-testid="crm-mapping">
              <div className="font-medium">Field mapping</div>
              {s.mapping.map((m, i) => (
                <div key={i} className="grid grid-cols-[1fr_1fr_auto] gap-2 sm:grid-cols-[1fr_1fr_170px_auto]">
                  <Select value={m.local} onValueChange={(v) => setRow(i, { local: v as FieldMapping["local"] })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {locals.map((f) => <SelectItem key={f} value={f}>{LOCAL_CRM_FIELD_LABEL[f as keyof typeof LOCAL_CRM_FIELD_LABEL]}</SelectItem>)}
                      {m.local.startsWith("custom:") && <SelectItem value={m.local}>Custom: {m.local.slice(7)}</SelectItem>}
                    </SelectContent>
                  </Select>
                  <Input value={m.remote} onChange={(e) => setRow(i, { remote: e.target.value })} placeholder="HubSpot property (internal name)" data-testid={`input-remote-${i}`} />
                  <Select value={m.direction} onValueChange={(v) => setRow(i, { direction: v as SyncDirection })}>
                    <SelectTrigger className="col-span-2 sm:col-span-1"><SelectValue /></SelectTrigger>
                    <SelectContent>{(["both", "push", "pull"] as SyncDirection[]).map((d) => <SelectItem key={d} value={d}>{DIRECTION_LABEL[d]}</SelectItem>)}</SelectContent>
                  </Select>
                  <Button variant="ghost" size="icon" aria-label="Remove" onClick={() => setS({ ...s, mapping: s.mapping.filter((_, j) => j !== i) })}><Trash2 className="h-4 w-4" /></Button>
                </div>
              ))}
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" onClick={() => setS({ ...s, mapping: [...s.mapping, { local: "company", remote: "", direction: "both" }] })} data-testid="button-add-mapping"><Plus className="mr-1 h-4 w-4" />Add field</Button>
                <Button variant="outline" size="sm" onClick={() => {
                  const k = window.prompt("Custom field key (as on the lead, e.g. budget)")?.trim();
                  if (k) setS({ ...s, mapping: [...s.mapping, { local: `custom:${k}` as FieldMapping["local"], remote: k.toLowerCase().replace(/[^a-z0-9_]/g, "_"), direction: "both" }] });
                }}><Plus className="mr-1 h-4 w-4" />Add custom field</Button>
              </div>
              <p className="text-xs text-muted-foreground">Contacts are matched by email, then phone. HubSpot shows a property's internal name in Settings → Properties.</p>
            </div>
          </div>
        )}
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => syncNow.mutate()} disabled={syncNow.isPending} data-testid="button-crm-sync-now">
            <RefreshCw className={`mr-1 h-4 w-4 ${syncNow.isPending ? "animate-spin" : ""}`} />Sync now
          </Button>
          <Button onClick={() => save.mutate()} disabled={!s || save.isPending} data-testid="button-crm-save">Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
