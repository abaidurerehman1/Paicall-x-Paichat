/**
 * INB-03: Lead intake → Sources → Facebook & Instagram lead ads — connect (or reconnect when access expired), the
 * pages and their lead forms, switch a form on (its leads arrive in real time), edit its field mapping, and import
 * recent leads.
 */
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import { LEAD_FIELDS } from "@shared/inbound";

type Question = { key: string; label: string; type: string };
type Form = {
  id: string; formId: string; name: string; metaStatus: string | null; questions: Question[]; enabled: boolean; sourceId: string | null;
  mapping: Record<string, string>; leadsReceived: number; lastLeadAt: string | null; backfilledAt: string | null;
};
type Page = { id: string; pageId: string; name: string; subscribed: boolean; lastError: string | null; forms: Form[] };
type Overview = {
  connections: Array<{ id: string; label: string; status: string; lastError: string | null; tokenExpiresAt: string | null; needsReconnect: boolean }>;
  pages: Page[];
};

const API = "/api/meta-leads";
const NONE = "__none";
const FIELD_LABEL: Record<string, string> = {
  name: "Full name", firstName: "First name", lastName: "Last name", email: "Email", phone: "Phone", company: "Company", message: "Message",
  language: "Language", country: "Country", city: "City", product: "Product / interest", value: "Budget / value",
};
const refresh = () => queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith(API) || String(q.queryKey[0]).startsWith("/api/inbound") });

function MappingDialog({ form, onClose }: { form: Form; onClose: () => void }) {
  const { toast } = useToast();
  // question key → lead field (the UI's view of the mapping lead field → question key)
  const [byQuestion, setByQuestion] = useState<Record<string, string>>(
    Object.fromEntries(Object.entries(form.mapping).map(([field, key]) => [key, field])),
  );
  const save = useMutation({
    mutationFn: async () => {
      const mapping: Record<string, string> = {};
      for (const [key, field] of Object.entries(byQuestion)) if (field && field !== NONE) mapping[field] = key;
      return (await apiRequest("PUT", `${API}/forms/${form.id}/mapping`, mapping)).json();
    },
    onSuccess: () => { refresh(); toast({ title: "Field mapping saved" }); onClose(); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  const used = new Set(Object.values(byQuestion));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Field mapping: {form.name}</DialogTitle>
          <DialogDescription>Which lead field each form question fills. Questions left unmapped are kept as custom fields on the lead.</DialogDescription>
        </DialogHeader>
        <div className="space-y-2" data-testid="meta-mapping">
          {form.questions.map((q) => (
            <div key={q.key} className="grid grid-cols-2 items-center gap-2 text-sm">
              <span>{q.label} <span className="text-xs text-muted-foreground">({q.key})</span></span>
              <Select value={byQuestion[q.key] ?? NONE} onValueChange={(v) => setByQuestion({ ...byQuestion, [q.key]: v })}>
                <SelectTrigger data-testid={`select-map-${q.key}`}><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>Custom field</SelectItem>
                  {LEAD_FIELDS.filter((f) => FIELD_LABEL[f] && (!used.has(f) || byQuestion[q.key] === f)).map((f) => <SelectItem key={f} value={f}>{FIELD_LABEL[f]}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          ))}
          {!form.questions.length && <p className="text-sm text-muted-foreground">This form has no questions listed by Facebook.</p>}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={() => save.mutate()} disabled={save.isPending} data-testid="button-save-meta-mapping">Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function FormRow({ form }: { form: Form }) {
  const { toast } = useToast();
  const [mapping, setMapping] = useState(false);
  const [days, setDays] = useState(7);
  const toggle = useMutation({
    mutationFn: async (enabled: boolean) => (await apiRequest("PUT", `${API}/forms/${form.id}`, { enabled })).json(),
    onSuccess: (_r, enabled) => { refresh(); toast({ title: enabled ? "Form switched on: new leads arrive in real time" : "Form switched off" }); },
    onError: (e) => { refresh(); toast({ title: "Not changed", description: errText(e), variant: "destructive" }); },
  });
  const importLeads = useMutation({
    mutationFn: async () => (await apiRequest("POST", `${API}/forms/${form.id}/import`, { days })).json(),
    onSuccess: (r) => { refresh(); toast({ title: `${r.data.created} new lead(s) imported`, description: `${r.data.read} found in the last ${days} days. Older leads get no instant reply.` }); },
    onError: (e) => toast({ title: "Not imported", description: errText(e), variant: "destructive" }),
  });
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-md border p-2 text-sm" data-testid={`meta-form-${form.formId}`}>
      <Switch checked={form.enabled} disabled={toggle.isPending} onCheckedChange={(v) => toggle.mutate(v)} data-testid={`switch-meta-form-${form.formId}`} />
      <div className="min-w-0 flex-1">
        <div className="font-medium">{form.name} {form.metaStatus && form.metaStatus !== "ACTIVE" && <Badge variant="outline">{form.metaStatus.toLowerCase()}</Badge>}</div>
        <div className="text-xs text-muted-foreground">{form.leadsReceived} lead(s){form.lastLeadAt ? ` · last ${new Date(form.lastLeadAt).toLocaleString()}` : ""}</div>
      </div>
      {form.enabled && (
        <>
          <Button size="sm" variant="outline" onClick={() => setMapping(true)} data-testid={`button-meta-mapping-${form.formId}`}>Field mapping</Button>
          <div className="flex items-center gap-1">
            <Input type="number" min={1} max={90} className="h-8 w-16" value={days} onChange={(e) => setDays(Number(e.target.value))} />
            <Button size="sm" variant="outline" disabled={importLeads.isPending} onClick={() => importLeads.mutate()} data-testid={`button-meta-import-${form.formId}`}>Import last {days} days</Button>
          </div>
        </>
      )}
      {mapping && <MappingDialog form={form} onClose={() => setMapping(false)} />}
    </div>
  );
}

export function MetaLeadAdsCard() {
  const { toast } = useToast();
  const { data } = useQuery<{ data: Overview }>({ queryKey: [API], staleTime: 0 });
  const connect = useMutation({
    mutationFn: async () => (await apiRequest("POST", "/api/integrations/meta_lead_ads/connect")).json(),
    onSuccess: (r: { data: { authorizeUrl: string } }) => { window.location.href = r.data.authorizeUrl; },
    onError: (e) => toast({ title: "Cannot connect", description: errText(e), variant: "destructive" }),
  });
  const reload = useMutation({
    mutationFn: async () => (await apiRequest("POST", `${API}/refresh`)).json(),
    onSuccess: () => { refresh(); toast({ title: "Pages and forms updated" }); },
    onError: (e) => { refresh(); toast({ title: "Not updated", description: errText(e), variant: "destructive" }); },
  });
  const o = data?.data;
  const broken = o?.connections.find((c) => c.needsReconnect);
  const connected = o?.connections.some((c) => c.status === "connected");

  return (
    <Card className="space-y-3 p-4" data-testid="meta-lead-ads">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-semibold">Facebook & Instagram lead ads</h3>
          <p className="text-sm text-muted-foreground">Leads from your lead forms arrive here in real time and get your instant response.</p>
        </div>
        <div className="flex gap-2">
          {connected && <Button size="sm" variant="outline" onClick={() => reload.mutate()} disabled={reload.isPending} data-testid="button-meta-refresh"><RefreshCw className="h-4 w-4 mr-1" />Refresh forms</Button>}
          {!connected && !broken && <Button size="sm" onClick={() => connect.mutate()} disabled={connect.isPending} data-testid="button-meta-connect">Connect Facebook</Button>}
        </div>
      </div>
      {broken && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm" data-testid="meta-reconnect">
          <span className="flex items-center gap-2"><AlertTriangle className="h-4 w-4 text-destructive" />Facebook access for {broken.label} expired or was revoked. Reconnect to keep receiving leads.</span>
          <Button size="sm" onClick={() => connect.mutate()} disabled={connect.isPending} data-testid="button-meta-reconnect">Reconnect Facebook</Button>
        </div>
      )}
      {o?.pages.map((p) => (
        <div key={p.id} className="space-y-2" data-testid={`meta-page-${p.pageId}`}>
          <div className="flex items-center gap-2 text-sm font-medium">
            {p.name}
            {p.subscribed && <Badge variant="secondary">Receiving leads</Badge>}
            {p.lastError && <span className="text-xs font-normal text-destructive">{p.lastError}</span>}
          </div>
          {!p.forms.length && <p className="text-xs text-muted-foreground">No lead forms on this page.</p>}
          {p.forms.map((f) => <FormRow key={f.id} form={f} />)}
        </div>
      ))}
      {connected && !o?.pages.length && <p className="text-sm text-muted-foreground">No pages found. Make sure you chose your pages when connecting, then Refresh forms.</p>}
    </Card>
  );
}
