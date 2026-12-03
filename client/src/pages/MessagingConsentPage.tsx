/**
 * CMP-02: Unsubscribes & consent. Suppression lists (all channels, email, SMS, WhatsApp) with
 * import / export, and the workspace's consent settings.
 */
import { useEffect, useRef, useState } from "react";
import { useSearch, useLocation } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Download, Loader2, Plus, Search, ShieldCheck, Trash2, Upload, UserX } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PageHeader } from "@/components/layout/PageHeader";
import { EmailSetupTabs } from "@/components/EmailSetupTabs";
import { EmptyState } from "@/components/layout/EmptyState";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { downloadCsv, errText, uploadCsv } from "@/components/calling/api";
import { useConfirm } from "@/components/ui/confirm";

type Suppression = { id: string; channel: string; address: string; scope: string; reason: string; source: string | null; detail: string | null; createdAt: string; removable: boolean };
type Settings = { requireOptIn: { email: boolean; sms: boolean; whatsapp: boolean }; doubleOptInEmail: boolean };

const BASE = "/api/messaging-compliance";
const CHANNEL_LABEL: Record<string, string> = { all: "All channels", email: "Email", sms: "SMS", whatsapp: "WhatsApp" };
export const REASON_LABEL: Record<string, string> = {
  unsubscribe: "Unsubscribed", preference_centre: "Unsubscribed (preferences)", stop: "Replied STOP", hard_bounce: "Hard bounce",
  complaint: "Spam complaint", manual: "Added by staff", import: "Imported",
};

function SuppressionsTab() {
  const confirm = useConfirm();
  const { toast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [channel, setChannel] = useState("any");
  const [search, setSearch] = useState("");
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ channel: "email", address: "", detail: "" });
  const url = `${BASE}/suppressions?channel=${channel}${search.trim() ? `&search=${encodeURIComponent(search.trim())}` : ""}`;
  const { data, isLoading } = useQuery<{ data: Suppression[]; total: number }>({ queryKey: [url], staleTime: 0 });
  const refresh = () => queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith(`${BASE}/suppressions`) });

  const add = useMutation({
    mutationFn: async () => (await apiRequest("POST", `${BASE}/suppressions`, form)).json(),
    onSuccess: () => { refresh(); setAdding(false); setForm({ channel: "email", address: "", detail: "" }); toast({ title: "Added to the suppression list" }); },
    onError: (e) => toast({ title: "Not added", description: errText(e), variant: "destructive" }),
  });
  const remove = useMutation({
    mutationFn: async (id: string) => (await apiRequest("DELETE", `${BASE}/suppressions/${id}`)).json(),
    onSuccess: () => { refresh(); toast({ title: "Removed" }); },
    onError: (e) => toast({ title: "Not removed", description: errText(e), variant: "destructive" }),
  });
  const importFile = useMutation({
    mutationFn: (file: File) => uploadCsv<{ data: { added: number; alreadySuppressed: number; invalid: number } }>(`${BASE}/suppressions/import?channel=${channel === "any" ? "all" : channel}`, file),
    onSuccess: ({ data: r }) => { refresh(); toast({ title: `${r.added} added`, description: [r.alreadySuppressed && `${r.alreadySuppressed} already listed`, r.invalid && `${r.invalid} unreadable`].filter(Boolean).join(", ") || undefined }); },
    onError: (e) => toast({ title: "Import failed", description: errText(e), variant: "destructive" }),
  });
  const exportList = useMutation({ mutationFn: () => downloadCsv(`${BASE}/suppressions/export`, "suppressions.csv") });

  const rows = data?.data ?? [];
  return (
    <Card className="p-4 space-y-4" data-testid="panel-suppressions">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold">Suppression lists</h2>
          <p className="text-sm text-muted-foreground">Nothing marketing is ever sent to these addresses. STOP replies, bounces and spam complaints also stop transactional messages on that channel.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden" data-testid="input-suppression-file"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) importFile.mutate(f); e.target.value = ""; }} />
          <Button variant="outline" onClick={() => fileRef.current?.click()} disabled={importFile.isPending}><Upload className="h-4 w-4 mr-2" />Import</Button>
          <Button variant="outline" onClick={() => exportList.mutate()} data-testid="button-suppression-export"><Download className="h-4 w-4 mr-2" />Export</Button>
          <Button onClick={() => setAdding(true)} data-testid="button-suppression-add"><Plus className="h-4 w-4 mr-2" />Add</Button>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Select value={channel} onValueChange={setChannel}>
          <SelectTrigger className="w-[170px]" data-testid="select-suppression-channel"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="any">Every list</SelectItem>
            {Object.entries(CHANNEL_LABEL).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
          </SelectContent>
        </Select>
        <div className="relative flex-1 max-w-sm">
          <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-9" placeholder="Search email or phone" value={search} onChange={(e) => setSearch(e.target.value)} data-testid="input-suppression-search" />
        </div>
      </div>
      {isLoading ? <div className="py-8 flex justify-center"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        : rows.length === 0 ? <EmptyState icon={UserX} title="Nobody suppressed" description="Unsubscribes, STOP replies, bounces and complaints are added here automatically." />
        : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader><TableRow><TableHead>Address</TableHead><TableHead>List</TableHead><TableHead>Reason</TableHead><TableHead>Stops</TableHead><TableHead>Added</TableHead><TableHead className="w-12" /></TableRow></TableHeader>
              <TableBody>
                {rows.map((s) => (
                  <TableRow key={s.id} data-testid={`row-suppression-${s.id}`}>
                    <TableCell className="font-mono text-sm">{s.address}</TableCell>
                    <TableCell className="text-sm">{CHANNEL_LABEL[s.channel] ?? s.channel}</TableCell>
                    <TableCell><Badge variant="secondary">{REASON_LABEL[s.reason] ?? s.reason}</Badge>{(s.source || s.detail) && <div className="text-xs text-muted-foreground mt-1">{[s.source, s.detail].filter(Boolean).join(" · ")}</div>}</TableCell>
                    <TableCell className="text-sm">{s.scope === "all" ? "All messages" : "Marketing"}</TableCell>
                    <TableCell className="text-sm whitespace-nowrap">{new Date(s.createdAt).toLocaleString()}</TableCell>
                    <TableCell>{s.removable && <Button variant="ghost" size="icon" aria-label="Remove" onClick={async () => (await confirm({ title: `Remove ${s.address} from the list?`, confirmLabel: "Remove", destructive: true })) && remove.mutate(s.id)}><Trash2 className="h-4 w-4" /></Button>}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      {data && data.total > 0 && <div className="text-sm text-muted-foreground" data-testid="text-suppression-total">{data.total.toLocaleString()} entr{data.total === 1 ? "y" : "ies"}</div>}

      <Dialog open={adding} onOpenChange={setAdding}>
        <DialogContent>
          <DialogHeader><DialogTitle>Add to a suppression list</DialogTitle><DialogDescription>Stops every message on that channel. Staff-added entries can be removed later.</DialogDescription></DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1"><Label>List</Label>
              <Select value={form.channel} onValueChange={(v) => setForm({ ...form, channel: v })}>
                <SelectTrigger data-testid="select-add-channel"><SelectValue /></SelectTrigger>
                <SelectContent>{Object.entries(CHANNEL_LABEL).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-1"><Label htmlFor="sp-address">Email or phone</Label><Input id="sp-address" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} data-testid="input-suppression-address" /></div>
            <div className="space-y-1"><Label htmlFor="sp-detail">Note</Label><Input id="sp-detail" value={form.detail} onChange={(e) => setForm({ ...form, detail: e.target.value })} /></div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAdding(false)}>Cancel</Button>
            <Button onClick={() => add.mutate()} disabled={!form.address.trim() || add.isPending} data-testid="button-suppression-save">Add</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

function SettingsTab() {
  const { toast } = useToast();
  const { data } = useQuery<{ data: Settings }>({ queryKey: [`${BASE}/settings`], staleTime: 0 });
  const [s, setS] = useState<Settings | null>(null);
  useEffect(() => { if (data?.data) setS(data.data); }, [data?.data]);
  const save = useMutation({
    mutationFn: async (v: Settings) => (await apiRequest("PUT", `${BASE}/settings`, v)).json(),
    onSuccess: (res) => { queryClient.setQueryData([`${BASE}/settings`], res); toast({ title: "Consent settings saved" }); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  if (!s) return <Card className="p-8 flex justify-center"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></Card>;
  return (
    <Card className="p-4 space-y-4" data-testid="panel-consent-settings">
      <div>
        <h2 className="font-semibold">Consent</h2>
        <p className="text-sm text-muted-foreground">Opt-outs are always honoured. Here you choose whether marketing also needs a recorded opt-in.</p>
      </div>
      {(["email", "sms", "whatsapp"] as const).map((c) => (
        <div key={c} className="flex items-center justify-between gap-3 border-b pb-3">
          <div>
            <div className="font-medium text-sm">Require opt-in for {CHANNEL_LABEL[c]} marketing</div>
            <p className="text-sm text-muted-foreground">Only contacts with recorded consent get marketing {CHANNEL_LABEL[c]}.{c !== "email" ? " Recommended (TCPA, UAE PDPL)." : ""}</p>
          </div>
          <Switch checked={s.requireOptIn[c]} onCheckedChange={(v) => setS({ ...s, requireOptIn: { ...s.requireOptIn, [c]: v } })} data-testid={`switch-optin-${c}`} />
        </div>
      ))}
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="font-medium text-sm">Double opt-in for email</div>
          <p className="text-sm text-muted-foreground">New email consent counts only after the person clicks the link in a confirmation email.</p>
        </div>
        <Switch checked={s.doubleOptInEmail} onCheckedChange={(v) => setS({ ...s, doubleOptInEmail: v })} data-testid="switch-double-optin" />
      </div>
      <div className="flex justify-end"><Button onClick={() => save.mutate(s)} disabled={save.isPending} data-testid="button-save-consent-settings">Save</Button></div>
    </Card>
  );
}

const TABS = ["suppressions", "settings"] as const;

export default function MessagingConsentPage() {
  const search = useSearch();
  const [, setLocation] = useLocation();
  const requested = new URLSearchParams(search).get("tab");
  const tab = TABS.includes(requested as any) ? requested! : "suppressions";
  return (
    <div className="space-y-6">
      <EmailSetupTabs active="consent" />
      <PageHeader title="Unsubscribes & consent" description="Who may get marketing, on which channel, and the proof." icon={ShieldCheck} />
      <Tabs value={tab} onValueChange={(v) => setLocation(`/app/messaging-consent?tab=${v}`)}>
        <TabsList>
          <TabsTrigger value="suppressions" data-testid="tab-suppressions">Suppression lists</TabsTrigger>
          <TabsTrigger value="settings" data-testid="tab-consent-settings">Consent settings</TabsTrigger>
        </TabsList>
        <TabsContent value="suppressions" className="mt-4"><SuppressionsTab /></TabsContent>
        <TabsContent value="settings" className="mt-4"><SettingsTab /></TabsContent>
      </Tabs>
    </div>
  );
}
