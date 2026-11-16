/**
 * INB-01 / INB-02 / INB-05 / INB-07: /app/crm/inbound — where leads come in and what happens next.
 *   Sources           API, webhook URLs (Zapier, Make, ad platforms), website forms (embed or capture), the chatbot
 *   Instant response  channels per source, in and after business hours, with fallbacks (INB-05)
 *   Routing           sales reps (hours, away, languages, countries, products) and rules; SLA (INB-07)
 */
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Copy, Inbox, Plus, RefreshCw, Trash2, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { PageHeader } from "@/components/layout/PageHeader";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import { AlertsTab, FollowupsTab, QualificationTab, RepAlertFields } from "@/components/inbound/LeadIntakeExtraTabs";
import { FunnelTab } from "@/components/inbound/FunnelTab";
import { MetaLeadAdsCard } from "@/components/inbound/MetaLeadAdsCard";
import { AdLeadSourceSetup } from "@/components/inbound/AdLeadSourceSetup";
import type { PersonAlertPrefs } from "@shared/lead-alerts";
import {
  LEAD_FIELDS, RESPONSE_CHANNELS, SOURCE_KIND_LABEL, type ResponseChannel, type ResponseSettings, type RoutingSettings, type SourceKind,
} from "@shared/inbound";
import { useConfirm } from "@/components/ui/confirm";

const API = "/api/inbound";
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const CHANNEL_LABEL: Record<ResponseChannel, string> = { call: "AI call", whatsapp: "WhatsApp", sms: "SMS", email: "Email" };

/** Built-in sources the AI fills from conversations on these channels (server/chat-tools/registry.ts). */
const MESSAGING_KINDS: SourceKind[] = ["whatsapp", "sms", "messenger"];
/** Sources without a URL of their own (nothing to rotate). */
const NO_URL_KINDS: SourceKind[] = ["chat", "api", "meta_lead_ads", ...MESSAGING_KINDS];

type FormField = { name: string; label: string; type: "text" | "email" | "tel" | "textarea" | "select"; required: boolean; options?: string[] };
type Source = {
  id: string; name: string; kind: SourceKind; token: string; sourceLabel: string; fieldMapping: Record<string, string>;
  formConfig: { title: string; submitLabel: string; successMessage: string; redirectUrl: string | null; fields: FormField[] } | null;
  allowedOrigins: string[]; captcha: { siteKey: string; hasSecret: boolean } | null; enabled: boolean; receivedCount: number; lastReceivedAt: string | null;
};
type Hours = { days: number[]; start: string; end: string };
type Rep = {
  id: string; assigneeType: "user" | "team_member"; assigneeId: string; name: string; email: string | null; active: boolean; away: boolean;
  languages: string[]; countries: string[]; products: string[]; workingHours: Hours | null; maxOpenLeads: number | null; openLeads: number; availableNow: string | null;
  alertSettings: Partial<PersonAlertPrefs> | null; calendarConnectionId: string | null;
};
type Rule = { id: string; name: string; enabled: boolean; strategy: "round_robin" | "least_open"; repIds: string[]; match: Record<string, any> };

const refresh = () => queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith(API) });
const csv = (xs?: string[]) => (xs ?? []).join(", ");
const fromCsv = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);

function useSave<T>(method: string, url: string, done: string) {
  const { toast } = useToast();
  return useMutation({
    mutationFn: async (body?: T) => (await apiRequest(method, url, body)).json(),
    onSuccess: () => { refresh(); toast({ title: done }); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
}

function CopyBox({ label, value, testId }: { label: string; value: string; testId?: string }) {
  const { toast } = useToast();
  return (
    <div className="space-y-1">
      <Label>{label}</Label>
      <div className="flex gap-2">
        <Textarea readOnly value={value} rows={value.includes("\n") ? Math.min(value.split("\n").length, 8) : 1} className="font-mono text-xs" data-testid={testId} />
        <Button variant="outline" size="icon" onClick={() => { navigator.clipboard?.writeText(value); toast({ title: "Copied" }); }} title="Copy"><Copy className="h-4 w-4" /></Button>
      </div>
    </div>
  );
}

function HoursEditor({ value, onChange }: { value: Hours | null; onChange: (h: Hours) => void }) {
  const h = value ?? { days: [1, 2, 3, 4, 5], start: "09:00", end: "18:00" };
  return (
    <div className="flex flex-wrap items-end gap-3">
      <div className="flex gap-1">
        {DAYS.map((d, i) => (
          <Button key={d} type="button" size="sm" variant={h.days.includes(i) ? "default" : "outline"} className="h-8 w-11 px-0"
            onClick={() => onChange({ ...h, days: h.days.includes(i) ? h.days.filter((x) => x !== i) : [...h.days, i].sort() })}>{d}</Button>
        ))}
      </div>
      <Input type="time" className="w-28" value={h.start} onChange={(e) => onChange({ ...h, start: e.target.value })} />
      <span className="pb-2 text-sm">to</span>
      <Input type="time" className="w-28" value={h.end} onChange={(e) => onChange({ ...h, end: e.target.value })} />
    </div>
  );
}

// ── Sources ──────────────────────────────────────────────────────────────────────────

function SourceDetails({ s }: { s: Source }) {
  const origin = window.location.origin;
  const confirm = useConfirm();
  const [draft, setDraft] = useState<Source>(s);
  useEffect(() => setDraft(s), [s]);
  const save = useSave<Record<string, unknown>>("PATCH", `${API}/sources/${s.id}`, "Source saved");
  const rotate = useSave("POST", `${API}/sources/${s.id}/rotate`, "New URL made — update it where you use it");
  const remove = useSave("DELETE", `${API}/sources/${s.id}`, "Source deleted");
  const [secret, setSecret] = useState("");
  const [siteKey, setSiteKey] = useState(s.captcha?.siteKey ?? "");
  const webhookUrl = `${origin}/api/public/leads/${s.token}`;
  const fields = draft.formConfig?.fields ?? [];
  const setFields = (f: FormField[]) => setDraft({ ...draft, formConfig: { ...draft.formConfig!, fields: f } });

  return (
    <div className="space-y-4 border-t pt-4" data-testid={`source-details-${s.id}`}>
      {s.kind === "webhook" && (
        <>
          <CopyBox label="Webhook URL (POST JSON or form fields)" value={webhookUrl} testId="webhook-url" />
          <CopyBox label="Test it" value={`curl -X POST ${webhookUrl} \\\n  -H "Content-Type: application/json" \\\n  -d '{"name":"Sara Khan","phone":"+971501112222","email":"sara@example.com","utm_source":"facebook","utm_campaign":"spring"}'`} />
        </>
      )}
      {s.kind === "api" && (
        <CopyBox label="API (key with the leads:write scope, Settings → Developer)" value={`curl -X POST ${origin}/api/v1/leads \\\n  -H "Authorization: Bearer YOUR_API_KEY" -H "Content-Type: application/json" \\\n  -d '{"sourceId":"${s.id}","name":"Sara Khan","phone":"+971501112222","utm_source":"google"}'`} />
      )}
      {s.kind === "chat" && <p className="text-sm text-muted-foreground">Leads your website chatbot collects arrive here, linked to the chat transcript.</p>}
      {MESSAGING_KINDS.includes(s.kind) && <p className="text-sm text-muted-foreground">Leads your AI saves in {SOURCE_KIND_LABEL[s.kind]} conversations (the "Capture leads" tool) arrive here, linked to the conversation.</p>}
      {s.kind === "meta_lead_ads" && <p className="text-sm text-muted-foreground">Leads from a Facebook / Instagram lead form. Switch the form and edit its field mapping under Facebook & Instagram lead ads above.</p>}
      {(s.kind === "google_ads" || s.kind === "tiktok_lead_ads" || s.kind === "linkedin_lead_gen") && <AdLeadSourceSetup sourceId={s.id} />}
      {s.kind === "website_form" && (
        <>
          <CopyBox label="Ready-made form: paste where it should appear" testId="embed-code"
            value={`<div data-paicall-form="${s.token}"></div>\n<script src="${origin}/lead-form.js" async></script>`} />
          <CopyBox label="Or capture your own form (field names like name, phone, email, message)"
            value={`<form data-paicall-capture="${s.token}">\n  <input name="name" required> <input name="phone" type="tel" required> <input name="email" type="email">\n  <button>Send</button>\n</form>\n<script src="${origin}/lead-form.js" async></script>`} />
          <div className="space-y-2">
            <Label>Form fields</Label>
            {fields.map((f, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2">
                <Input className="w-32" value={f.name} onChange={(e) => setFields(fields.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} placeholder="name" />
                <Input className="w-40" value={f.label} onChange={(e) => setFields(fields.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} placeholder="Label" />
                <Select value={f.type} onValueChange={(v) => setFields(fields.map((x, j) => (j === i ? { ...x, type: v as FormField["type"] } : x)))}>
                  <SelectTrigger className="w-32"><SelectValue /></SelectTrigger>
                  <SelectContent>{["text", "email", "tel", "textarea", "select"].map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
                </Select>
                {f.type === "select" && <Input className="w-48" placeholder="Options, comma separated" value={csv(f.options)} onChange={(e) => setFields(fields.map((x, j) => (j === i ? { ...x, options: fromCsv(e.target.value) } : x)))} />}
                <label className="flex items-center gap-1 text-sm"><Switch checked={f.required} onCheckedChange={(v) => setFields(fields.map((x, j) => (j === i ? { ...x, required: v } : x)))} />Required</label>
                <Button variant="ghost" size="icon" onClick={() => setFields(fields.filter((_, j) => j !== i))}><X className="h-4 w-4" /></Button>
              </div>
            ))}
            <Button variant="outline" size="sm" onClick={() => setFields([...fields, { name: `field${fields.length + 1}`, label: "New field", type: "text", required: false }])}><Plus className="h-4 w-4 mr-1" />Field</Button>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1"><Label>Title</Label><Input value={draft.formConfig?.title ?? ""} onChange={(e) => setDraft({ ...draft, formConfig: { ...draft.formConfig!, title: e.target.value } })} /></div>
            <div className="space-y-1"><Label>Button</Label><Input value={draft.formConfig?.submitLabel ?? ""} onChange={(e) => setDraft({ ...draft, formConfig: { ...draft.formConfig!, submitLabel: e.target.value } })} /></div>
            <div className="space-y-1"><Label>Thank-you message</Label><Input value={draft.formConfig?.successMessage ?? ""} onChange={(e) => setDraft({ ...draft, formConfig: { ...draft.formConfig!, successMessage: e.target.value } })} /></div>
            <div className="space-y-1"><Label>Then go to (optional, https)</Label><Input value={draft.formConfig?.redirectUrl ?? ""} onChange={(e) => setDraft({ ...draft, formConfig: { ...draft.formConfig!, redirectUrl: e.target.value || null } })} /></div>
          </div>
          <div className="space-y-1">
            <Label>Websites allowed to use it (empty: any; *.example.com for subdomains)</Label>
            <Input value={csv(draft.allowedOrigins)} onChange={(e) => setDraft({ ...draft, allowedOrigins: fromCsv(e.target.value) })} placeholder="example.com, *.example.com" data-testid="input-allowed-origins" />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1"><Label>Captcha: Cloudflare Turnstile site key (optional)</Label><Input value={siteKey} onChange={(e) => setSiteKey(e.target.value)} /></div>
            <div className="space-y-1"><Label>Turnstile secret {s.captcha?.hasSecret ? "(saved — leave empty to keep)" : ""}</Label><Input type="password" value={secret} onChange={(e) => setSecret(e.target.value)} /></div>
          </div>
        </>
      )}
      {(s.kind === "webhook" || s.kind === "api") && (
        <div className="space-y-2">
          <Label>Field mapping (only when the sender uses unusual names; e.g. phone ← data.contact.mobile)</Label>
          {Object.entries(draft.fieldMapping).map(([field, path]) => (
            <div key={field} className="flex items-center gap-2 text-sm">
              <span className="w-28">{field}</span><span>←</span>
              <Input className="w-64" value={path} onChange={(e) => setDraft({ ...draft, fieldMapping: { ...draft.fieldMapping, [field]: e.target.value } })} />
              <Button variant="ghost" size="icon" onClick={() => { const m = { ...draft.fieldMapping }; delete m[field]; setDraft({ ...draft, fieldMapping: m }); }}><X className="h-4 w-4" /></Button>
            </div>
          ))}
          <Select value="" onValueChange={(f) => setDraft({ ...draft, fieldMapping: { ...draft.fieldMapping, [f]: "" } })}>
            <SelectTrigger className="w-56"><SelectValue placeholder="Map a field…" /></SelectTrigger>
            <SelectContent>{LEAD_FIELDS.filter((f) => !(f in draft.fieldMapping)).map((f) => <SelectItem key={f} value={f}>{f}</SelectItem>)}</SelectContent>
          </Select>
        </div>
      )}
      <div className="flex flex-wrap justify-between gap-2">
        <div className="flex gap-2">
          {!NO_URL_KINDS.includes(s.kind) && <Button variant="outline" size="sm" onClick={() => rotate.mutate(undefined)}><RefreshCw className="h-4 w-4 mr-1" />New URL</Button>}
          <Button variant="outline" size="sm" onClick={async () => { if (await confirm({ title: `Delete "${s.name}"?`, description: "Its URL stops working.", confirmLabel: "Delete", destructive: true })) remove.mutate(undefined); }}><Trash2 className="h-4 w-4 mr-1" />Delete</Button>
        </div>
        <Button size="sm" data-testid="button-save-source" onClick={() => save.mutate({
          name: draft.name, sourceLabel: draft.sourceLabel,
          ...(s.kind === "webhook" || s.kind === "api" ? { fieldMapping: Object.fromEntries(Object.entries(draft.fieldMapping).filter(([, v]) => v.trim())) } : {}),
          ...(s.kind === "website_form" ? {
            formConfig: { ...draft.formConfig!, redirectUrl: draft.formConfig?.redirectUrl || null }, allowedOrigins: draft.allowedOrigins,
            ...(siteKey.trim() ? { captcha: { siteKey: siteKey.trim(), ...(secret ? { secret } : {}) } } : s.captcha ? { captcha: null } : {}),
          } : {}),
        })}>Save</Button>
      </div>
    </div>
  );
}

function SourcesTab() {
  const { data } = useQuery<{ data: Source[] }>({ queryKey: [`${API}/sources`], staleTime: 0 });
  const [open, setOpen] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [kind, setKind] = useState<SourceKind>("webhook");
  const create = useSave<{ name: string; kind: SourceKind }>("POST", `${API}/sources`, "Source added");
  const toggle = useMutation({ mutationFn: async (s: Source) => apiRequest("PATCH", `${API}/sources/${s.id}`, { enabled: !s.enabled }), onSuccess: refresh });
  return (
    <div className="space-y-4">
      <MetaLeadAdsCard />
      <Card className="flex flex-wrap items-end gap-3 p-4">
        <div className="space-y-1"><Label>New source</Label><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Facebook ads (Zapier)" className="w-64" data-testid="input-source-name" /></div>
        <Select value={kind} onValueChange={(v) => setKind(v as SourceKind)}>
          <SelectTrigger className="w-44" data-testid="select-source-kind"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="webhook">Webhook URL</SelectItem>
            <SelectItem value="website_form">Website form</SelectItem>
            <SelectItem value="api">API</SelectItem>
            <SelectItem value="google_ads">Google Ads lead forms</SelectItem>
            <SelectItem value="tiktok_lead_ads">TikTok lead ads</SelectItem>
            <SelectItem value="linkedin_lead_gen">LinkedIn lead gen forms</SelectItem>
          </SelectContent>
        </Select>
        <Button disabled={!name.trim() || create.isPending} onClick={() => create.mutate({ name: name.trim(), kind }, { onSuccess: () => setName("") })} data-testid="button-add-source"><Plus className="h-4 w-4 mr-1" />Add</Button>
      </Card>
      {!data?.data.length && <p className="text-sm text-muted-foreground">No sources yet. Website chat leads appear here automatically.</p>}
      {data?.data.map((s) => (
        <Card key={s.id} className="space-y-3 p-4" data-testid={`source-${s.id}`}>
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setOpen(open === s.id ? null : s.id)}>
              <div className="font-medium">{s.name}</div>
              <div className="text-xs text-muted-foreground">{SOURCE_KIND_LABEL[s.kind]} · leads show as “{s.sourceLabel}” · {s.receivedCount} received{s.lastReceivedAt ? `, last ${new Date(s.lastReceivedAt).toLocaleString()}` : ""}</div>
            </button>
            <Switch checked={s.enabled} onCheckedChange={() => toggle.mutate(s)} aria-label="On" />
            <Button variant="outline" size="sm" onClick={() => setOpen(open === s.id ? null : s.id)} data-testid={`button-open-source-${s.id}`}>{open === s.id ? "Close" : "Set up"}</Button>
          </div>
          {open === s.id && <SourceDetails s={s} />}
        </Card>
      ))}
    </div>
  );
}

// ── Instant response ─────────────────────────────────────────────────────────────────

function ChannelOrder({ value, onChange, testId }: { value: ResponseChannel[]; onChange: (v: ResponseChannel[]) => void; testId: string }) {
  const move = (i: number, d: number) => { const v = [...value]; [v[i], v[i + d]] = [v[i + d], v[i]]; onChange(v); };
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid={testId}>
      {value.map((c, i) => (
        <Badge key={c} variant="secondary" className="gap-1 py-1">
          {i + 1}. {CHANNEL_LABEL[c]}
          {i > 0 && <button type="button" onClick={() => move(i, -1)} title="Earlier"><ArrowUp className="h-3 w-3" /></button>}
          {i < value.length - 1 && <button type="button" onClick={() => move(i, 1)} title="Later"><ArrowDown className="h-3 w-3" /></button>}
          <button type="button" onClick={() => onChange(value.filter((x) => x !== c))} title="Remove"><X className="h-3 w-3" /></button>
        </Badge>
      ))}
      {RESPONSE_CHANNELS.filter((c) => !value.includes(c)).map((c) => (
        <Button key={c} type="button" variant="outline" size="sm" className="h-7" onClick={() => onChange([...value, c])}><Plus className="h-3 w-3 mr-1" />{CHANNEL_LABEL[c]}</Button>
      ))}
    </div>
  );
}

function ResponseTab() {
  const { data } = useQuery<{ data: ResponseSettings }>({ queryKey: [`${API}/response`], staleTime: 0 });
  const { data: sources } = useQuery<{ data: Source[] }>({ queryKey: [`${API}/sources`] });
  const { data: campaigns } = useQuery<any>({ queryKey: ["/api/campaigns"] });
  const { data: numbers } = useQuery<any>({ queryKey: ["/api/phone-numbers"] });
  const [d, setD] = useState<ResponseSettings | null>(null);
  const s = d ?? data?.data ?? null;
  const save = useSave<ResponseSettings>("PUT", `${API}/response`, "Instant response saved");
  if (!s) return null;
  const set = (patch: Partial<ResponseSettings>) => setD({ ...s, ...patch });
  const campaignList: Array<{ id: string; name: string }> = (Array.isArray(campaigns) ? campaigns : campaigns?.data ?? campaigns?.campaigns ?? []);
  const numberList: Array<{ id: string; phoneNumber?: string; phone_number?: string }> = (Array.isArray(numbers) ? numbers : numbers?.data ?? []);

  return (
    <div className="space-y-4" data-testid="response-settings">
      <Card className="space-y-4 p-4">
        <label className="flex items-center gap-2 font-medium"><Switch checked={s.enabled} onCheckedChange={(v) => set({ enabled: v })} data-testid="switch-response-enabled" />Answer new leads automatically</label>
        <div className="flex flex-wrap gap-4">
          <div className="space-y-1"><Label>Wait before answering (seconds)</Label><Input type="number" min={0} max={600} className="w-28" value={s.delaySeconds} onChange={(e) => set({ delaySeconds: Number(e.target.value) })} /></div>
          <div className="space-y-1"><Label>Unanswered call → next channel after (min)</Label><Input type="number" min={1} max={60} className="w-28" value={s.noAnswerMinutes} onChange={(e) => set({ noAnswerMinutes: Number(e.target.value) })} /></div>
        </div>
        <div className="space-y-1"><Label>Business hours (workspace time zone)</Label><HoursEditor value={s.businessHours} onChange={(h) => set({ businessHours: h })} /></div>
      </Card>
      <Card className="space-y-3 p-4">
        <h3 className="font-semibold">Channels, in order (the next one is tried when one can't reach the lead)</h3>
        <div className="space-y-1"><Label>In business hours</Label><ChannelOrder testId="channels-in-hours" value={s.defaultRule.inHours} onChange={(v) => set({ defaultRule: { ...s.defaultRule, inHours: v } })} /></div>
        <div className="space-y-1"><Label>After hours</Label><ChannelOrder testId="channels-after-hours" value={s.defaultRule.afterHours} onChange={(v) => set({ defaultRule: { ...s.defaultRule, afterHours: v } })} /></div>
        {s.rules.map((r, i) => (
          <div key={i} className="space-y-2 rounded-lg border p-3">
            <div className="flex items-center justify-between gap-2">
              <Select value={r.sourceIds[0] ?? ""} onValueChange={(v) => set({ rules: s.rules.map((x, j) => (j === i ? { ...x, sourceIds: [v] } : x)) })}>
                <SelectTrigger className="w-64"><SelectValue placeholder="For source…" /></SelectTrigger>
                <SelectContent>{sources?.data.map((src) => <SelectItem key={src.id} value={src.id}>{src.name}</SelectItem>)}</SelectContent>
              </Select>
              <Button variant="ghost" size="icon" onClick={() => set({ rules: s.rules.filter((_, j) => j !== i) })}><Trash2 className="h-4 w-4" /></Button>
            </div>
            <ChannelOrder testId={`rule-${i}-in`} value={r.inHours} onChange={(v) => set({ rules: s.rules.map((x, j) => (j === i ? { ...x, inHours: v } : x)) })} />
            <ChannelOrder testId={`rule-${i}-after`} value={r.afterHours} onChange={(v) => set({ rules: s.rules.map((x, j) => (j === i ? { ...x, afterHours: v } : x)) })} />
          </div>
        ))}
        <Button variant="outline" size="sm" onClick={() => set({ rules: [...s.rules, { sourceIds: [], inHours: ["whatsapp"], afterHours: ["whatsapp"] }] })}><Plus className="h-4 w-4 mr-1" />Different channels for a source</Button>
      </Card>
      <Card className="grid gap-4 p-4 md:grid-cols-2">
        <div className="space-y-2">
          <h3 className="font-semibold">AI call</h3>
          <Label>Campaign whose agent and number call the lead</Label>
          <Select value={s.call.campaignId ?? ""} onValueChange={(v) => set({ call: { campaignId: v || null } })}>
            <SelectTrigger data-testid="select-call-campaign"><SelectValue placeholder="Choose a campaign" /></SelectTrigger>
            <SelectContent>{campaignList.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <h3 className="font-semibold">WhatsApp (approved template)</h3>
          <Input placeholder="Template name" value={s.whatsapp.templateName ?? ""} onChange={(e) => set({ whatsapp: { ...s.whatsapp, templateName: e.target.value || null } })} data-testid="input-wa-template" />
          <Input placeholder="After-hours template (optional)" value={s.whatsapp.afterHoursTemplateName ?? ""} onChange={(e) => set({ whatsapp: { ...s.whatsapp, afterHoursTemplateName: e.target.value || null } })} />
          <div className="flex items-center gap-3">
            <Input className="w-28" value={s.whatsapp.language} onChange={(e) => set({ whatsapp: { ...s.whatsapp, language: e.target.value } })} />
            <label className="flex items-center gap-2 text-sm"><Switch checked={s.whatsapp.includeName} onCheckedChange={(v) => set({ whatsapp: { ...s.whatsapp, includeName: v } })} />Template has {"{{1}}"} = first name</label>
          </div>
        </div>
        <div className="space-y-2">
          <h3 className="font-semibold">SMS</h3>
          <Select value={s.sms.fromPhoneNumberId ?? ""} onValueChange={(v) => set({ sms: { ...s.sms, fromPhoneNumberId: v || null } })}>
            <SelectTrigger><SelectValue placeholder="Sending number" /></SelectTrigger>
            <SelectContent>{numberList.map((n) => <SelectItem key={n.id} value={n.id}>{n.phoneNumber ?? n.phone_number}</SelectItem>)}</SelectContent>
          </Select>
          <Textarea rows={2} value={s.sms.body} onChange={(e) => set({ sms: { ...s.sms, body: e.target.value } })} />
          <Label className="text-xs">After hours</Label>
          <Textarea rows={2} value={s.sms.afterHoursBody} onChange={(e) => set({ sms: { ...s.sms, afterHoursBody: e.target.value } })} />
        </div>
        <div className="space-y-2">
          <h3 className="font-semibold">Email</h3>
          <Input value={s.email.subject} onChange={(e) => set({ email: { ...s.email, subject: e.target.value } })} />
          <Textarea rows={3} value={s.email.body} onChange={(e) => set({ email: { ...s.email, body: e.target.value } })} />
          <Label className="text-xs">After hours</Label>
          <Textarea rows={3} value={s.email.afterHoursBody} onChange={(e) => set({ email: { ...s.email, afterHoursBody: e.target.value } })} />
        </div>
        <p className="text-xs text-muted-foreground md:col-span-2">Messages can use {"{{firstName}}"}, {"{{name}}"} and {"{{company}}"}. Do-not-call lists, opt-outs and calling hours are respected; a call outside the lead's calling hours moves to the next channel.</p>
      </Card>
      <div className="flex justify-end gap-2">
        {d && <Button variant="ghost" onClick={() => setD(null)}>Discard</Button>}
        <Button disabled={!d || save.isPending} onClick={() => save.mutate(s, { onSuccess: () => setD(null) })} data-testid="button-save-response">Save</Button>
      </div>
    </div>
  );
}

// ── Routing ──────────────────────────────────────────────────────────────────────────

function RepCard({ rep }: { rep: Rep }) {
  const [r, setR] = useState(rep);
  useEffect(() => setR(rep), [rep]);
  const save = useSave<Partial<Rep>>("PATCH", `${API}/reps/${rep.id}`, "Rep saved");
  const remove = useSave("DELETE", `${API}/reps/${rep.id}`, "Rep removed");
  return (
    <Card className="space-y-3 p-4" data-testid={`rep-${rep.id}`}>
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="font-medium">{rep.name} {rep.assigneeType === "user" && <Badge variant="outline">Owner</Badge>}</div>
          <div className="text-xs text-muted-foreground">{rep.openLeads} open leads · {rep.availableNow ? `not available now (${rep.availableNow})` : "available now"}</div>
        </div>
        <label className="flex items-center gap-2 text-sm"><Switch checked={r.active} onCheckedChange={(v) => setR({ ...r, active: v })} />Receives leads</label>
        <label className="flex items-center gap-2 text-sm"><Switch checked={r.away} onCheckedChange={(v) => setR({ ...r, away: v })} data-testid="switch-rep-away" />Away</label>
      </div>
      <div className="space-y-1"><Label>Working hours</Label><HoursEditor value={r.workingHours} onChange={(h) => setR({ ...r, workingHours: h })} /></div>
      <div className="grid gap-3 sm:grid-cols-4">
        <div className="space-y-1"><Label>Languages</Label><Input value={csv(r.languages)} onChange={(e) => setR({ ...r, languages: fromCsv(e.target.value) })} placeholder="any" /></div>
        <div className="space-y-1"><Label>Countries</Label><Input value={csv(r.countries)} onChange={(e) => setR({ ...r, countries: fromCsv(e.target.value) })} placeholder="any" /></div>
        <div className="space-y-1"><Label>Products</Label><Input value={csv(r.products)} onChange={(e) => setR({ ...r, products: fromCsv(e.target.value) })} placeholder="any" /></div>
        <div className="space-y-1"><Label>Max open leads</Label><Input type="number" min={1} value={r.maxOpenLeads ?? ""} onChange={(e) => setR({ ...r, maxOpenLeads: e.target.value ? Number(e.target.value) : null })} placeholder="no limit" /></div>
      </div>
      <RepAlertFields value={r.alertSettings} calendarId={r.calendarConnectionId} onChange={(alertSettings, calendarConnectionId) => setR({ ...r, alertSettings, calendarConnectionId })} />
      <div className="flex justify-between">
        <Button variant="ghost" size="sm" onClick={() => remove.mutate(undefined)}><Trash2 className="h-4 w-4 mr-1" />Remove</Button>
        <Button size="sm" onClick={() => save.mutate({
          active: r.active, away: r.away, workingHours: r.workingHours, languages: r.languages, countries: r.countries, products: r.products, maxOpenLeads: r.maxOpenLeads,
          ...(r.alertSettings ? { alertSettings: r.alertSettings } : {}), calendarConnectionId: r.calendarConnectionId,
        })} data-testid="button-save-rep">Save</Button>
      </div>
    </Card>
  );
}

function RuleEditor({ rule, reps, sources, onDone }: { rule: Rule | null; reps: Rep[]; sources: Source[]; onDone: () => void }) {
  const [r, setR] = useState<Rule>(rule ?? { id: "", name: "", enabled: true, strategy: "round_robin", repIds: [], match: {} });
  const save = useSave<Omit<Rule, "id">>(rule ? "PATCH" : "POST", rule ? `${API}/rules/${rule.id}` : `${API}/rules`, "Rule saved");
  const m = r.match ?? {};
  const setM = (patch: Record<string, unknown>) => setR({ ...r, match: { ...m, ...patch } });
  return (
    <Card className="space-y-3 p-4" data-testid="rule-editor">
      <div className="flex flex-wrap gap-3">
        <div className="space-y-1"><Label>Rule name</Label><Input value={r.name} onChange={(e) => setR({ ...r, name: e.target.value })} className="w-56" data-testid="input-rule-name" /></div>
        <div className="space-y-1">
          <Label>How</Label>
          <Select value={r.strategy} onValueChange={(v) => setR({ ...r, strategy: v as Rule["strategy"] })}>
            <SelectTrigger className="w-48"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="round_robin">Round robin</SelectItem><SelectItem value="least_open">Fewest open leads</SelectItem></SelectContent>
          </Select>
        </div>
      </div>
      <div className="space-y-1">
        <Label>Reps</Label>
        <div className="flex flex-wrap gap-2">
          {reps.map((p) => (
            <Button key={p.id} type="button" size="sm" variant={r.repIds.includes(p.id) ? "default" : "outline"} data-testid={`rule-rep-${p.id}`}
              onClick={() => setR({ ...r, repIds: r.repIds.includes(p.id) ? r.repIds.filter((x) => x !== p.id) : [...r.repIds, p.id] })}>{p.name}</Button>
          ))}
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1">
          <Label>Only from source</Label>
          <Select value={m.sourceIds?.[0] ?? "any"} onValueChange={(v) => setM({ sourceIds: v === "any" ? [] : [v] })}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="any">Any source</SelectItem>{sources.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="space-y-1"><Label>Languages</Label><Input value={csv(m.languages)} onChange={(e) => setM({ languages: fromCsv(e.target.value) })} placeholder="any" /></div>
        <div className="space-y-1"><Label>Countries</Label><Input value={csv(m.countries)} onChange={(e) => setM({ countries: fromCsv(e.target.value) })} placeholder="any" /></div>
        <div className="space-y-1"><Label>Products</Label><Input value={csv(m.products)} onChange={(e) => setM({ products: fromCsv(e.target.value) })} placeholder="any" /></div>
        <div className="space-y-1"><Label>Lead value from</Label><Input type="number" min={0} value={m.minValue ?? ""} onChange={(e) => setM({ minValue: e.target.value ? Number(e.target.value) : null })} /></div>
        <div className="space-y-1"><Label>Lead value up to</Label><Input type="number" min={0} value={m.maxValue ?? ""} onChange={(e) => setM({ maxValue: e.target.value ? Number(e.target.value) : null })} /></div>
      </div>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onDone}>Cancel</Button>
        <Button disabled={!r.name.trim() || !r.repIds.length || save.isPending} onClick={() => save.mutate({ name: r.name, enabled: r.enabled, strategy: r.strategy, repIds: r.repIds, match: r.match }, { onSuccess: onDone })} data-testid="button-save-rule">Save rule</Button>
      </div>
    </Card>
  );
}

function RoutingTab() {
  const { data: settingsData } = useQuery<{ data: RoutingSettings }>({ queryKey: [`${API}/routing`], staleTime: 0 });
  const { data: reps } = useQuery<{ data: Rep[] }>({ queryKey: [`${API}/reps`], staleTime: 0 });
  const { data: rules } = useQuery<{ data: Rule[] }>({ queryKey: [`${API}/rules`], staleTime: 0 });
  const { data: sources } = useQuery<{ data: Source[] }>({ queryKey: [`${API}/sources`] });
  const { data: members } = useQuery<Array<{ id: string; name: string; status: string }>>({ queryKey: ["/api/team/members"] });
  const { data: me } = useQuery<{ id: string; name?: string }>({ queryKey: ["/api/auth/me"] });
  const [d, setD] = useState<RoutingSettings | null>(null);
  const [editing, setEditing] = useState<Rule | "new" | null>(null);
  const s = d ?? settingsData?.data ?? null;
  const saveSettings = useSave<RoutingSettings>("PUT", `${API}/routing`, "Routing saved");
  const addRep = useSave<{ assigneeType: string; assigneeId: string }>("POST", `${API}/reps`, "Rep added");
  const reorder = useSave<{ ids: string[] }>("PUT", `${API}/rules/order`, "Order saved");
  const delRule = useMutation({ mutationFn: async (id: string) => apiRequest("DELETE", `${API}/rules/${id}`), onSuccess: refresh });
  const repById = useMemo(() => new Map((reps?.data ?? []).map((r) => [r.id, r])), [reps]);
  const candidates = [
    ...(me ? [{ key: `user:${me.id}`, label: `${me.name ?? "Me"} (owner)` }] : []),
    ...(Array.isArray(members) ? members.filter((m) => m.status === "active").map((m) => ({ key: `team_member:${m.id}`, label: m.name })) : []),
  ].filter((c) => !(reps?.data ?? []).some((r) => `${r.assigneeType}:${r.assigneeId}` === c.key));
  if (!s) return null;
  const ruleList = rules?.data ?? [];
  const move = (i: number, dir: number) => {
    const ids = ruleList.map((r) => r.id);
    [ids[i], ids[i + dir]] = [ids[i + dir], ids[i]];
    reorder.mutate({ ids });
  };

  return (
    <div className="space-y-4" data-testid="routing-settings">
      <Card className="space-y-3 p-4">
        <label className="flex items-center gap-2 font-medium"><Switch checked={s.enabled} onCheckedChange={(v) => setD({ ...s, enabled: v })} data-testid="switch-routing-enabled" />Assign new leads automatically</label>
        <div className="flex flex-wrap gap-4">
          <div className="space-y-1">
            <Label>Assign</Label>
            <Select value={s.assignOn} onValueChange={(v) => setD({ ...s, assignOn: v as RoutingSettings["assignOn"] })}>
              <SelectTrigger className="w-64"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="created">Every new lead</SelectItem><SelectItem value="qualified">Once the AI qualifies it (hot, warm, booked)</SelectItem></SelectContent>
            </Select>
          </div>
          <div className="space-y-1"><Label>Contact within (min, 0 = no SLA)</Label><Input type="number" min={0} className="w-28" value={s.slaMinutes} onChange={(e) => setD({ ...s, slaMinutes: Number(e.target.value) })} data-testid="input-sla" /></div>
          <div className="space-y-1"><Label>Reassign at most</Label><Input type="number" min={0} max={10} className="w-24" value={s.maxReassignments} onChange={(e) => setD({ ...s, maxReassignments: Number(e.target.value) })} /></div>
          <div className="space-y-1">
            <Label>When nobody is on shift</Label>
            <Select value={s.whenNobody} onValueChange={(v) => setD({ ...s, whenNobody: v as RoutingSettings["whenNobody"] })}>
              <SelectTrigger className="w-56"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="wait">Wait for the next rep on shift</SelectItem><SelectItem value="owner">Give it to the owner</SelectItem></SelectContent>
            </Select>
          </div>
        </div>
        <div className="flex justify-end"><Button size="sm" disabled={!d || saveSettings.isPending} onClick={() => saveSettings.mutate(s, { onSuccess: () => setD(null) })} data-testid="button-save-routing">Save</Button></div>
      </Card>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">Sales reps</h3>
        {candidates.length > 0 && (
          <Select value="" onValueChange={(v) => { const [t, id] = v.split(":"); addRep.mutate({ assigneeType: t, assigneeId: id }); }}>
            <SelectTrigger className="w-64" data-testid="select-add-rep"><SelectValue placeholder="Add a rep…" /></SelectTrigger>
            <SelectContent>{candidates.map((c) => <SelectItem key={c.key} value={c.key}>{c.label}</SelectItem>)}</SelectContent>
          </Select>
        )}
      </div>
      {reps?.data.map((r) => <RepCard key={r.id} rep={r} />)}

      <div className="flex items-center justify-between">
        <h3 className="font-semibold">Rules (first match wins)</h3>
        <Button size="sm" variant="outline" onClick={() => setEditing("new")} disabled={!reps?.data.length} data-testid="button-add-rule"><Plus className="h-4 w-4 mr-1" />Rule</Button>
      </div>
      {editing && <RuleEditor rule={editing === "new" ? null : editing} reps={reps?.data ?? []} sources={sources?.data ?? []} onDone={() => setEditing(null)} />}
      {ruleList.map((r, i) => (
        <Card key={r.id} className="flex flex-wrap items-center gap-3 p-3" data-testid={`rule-${r.id}`}>
          <div className="min-w-0 flex-1">
            <div className="font-medium">{i + 1}. {r.name}</div>
            <div className="text-xs text-muted-foreground">
              {r.strategy === "round_robin" ? "Round robin" : "Fewest open leads"} · {r.repIds.map((id) => repById.get(id)?.name ?? "?").join(", ")}
              {[...(r.match.languages ?? []), ...(r.match.countries ?? []), ...(r.match.products ?? [])].length ? ` · ${[...(r.match.languages ?? []), ...(r.match.countries ?? []), ...(r.match.products ?? [])].join(", ")}` : ""}
            </div>
          </div>
          {i > 0 && <Button variant="ghost" size="icon" onClick={() => move(i, -1)}><ArrowUp className="h-4 w-4" /></Button>}
          {i < ruleList.length - 1 && <Button variant="ghost" size="icon" onClick={() => move(i, 1)}><ArrowDown className="h-4 w-4" /></Button>}
          <Button variant="outline" size="sm" onClick={() => setEditing(r)}>Edit</Button>
          <Button variant="ghost" size="icon" onClick={() => delRule.mutate(r.id)}><Trash2 className="h-4 w-4" /></Button>
        </Card>
      ))}
      {!ruleList.length && reps?.data.length ? <p className="text-sm text-muted-foreground">Add a rule to start assigning (e.g. "Everyone", round robin across all reps).</p> : null}
    </div>
  );
}

export default function LeadIntakePage() {
  const tab = new URLSearchParams(window.location.search).get("tab") ?? "sources";
  return (
    <div className="space-y-6">
      <PageHeader icon={Inbox} title="Lead intake" description="Where leads come in, how they are answered in seconds, who gets them, how they are qualified and followed up." />
      <Tabs defaultValue={tab}>
        <TabsList>
          <TabsTrigger value="sources" data-testid="tab-sources">Sources</TabsTrigger>
          <TabsTrigger value="response" data-testid="tab-response">Instant response</TabsTrigger>
          <TabsTrigger value="routing" data-testid="tab-routing">Routing</TabsTrigger>
          <TabsTrigger value="qualification" data-testid="tab-qualification">Qualification</TabsTrigger>
          <TabsTrigger value="alerts" data-testid="tab-alerts">Alerts</TabsTrigger>
          <TabsTrigger value="followups" data-testid="tab-followups">Follow-ups</TabsTrigger>
          <TabsTrigger value="funnel" data-testid="tab-funnel">Funnel</TabsTrigger>
        </TabsList>
        <TabsContent value="sources" className="mt-4"><SourcesTab /></TabsContent>
        <TabsContent value="response" className="mt-4"><ResponseTab /></TabsContent>
        <TabsContent value="routing" className="mt-4"><RoutingTab /></TabsContent>
        <TabsContent value="qualification" className="mt-4"><QualificationTab /></TabsContent>
        <TabsContent value="alerts" className="mt-4"><AlertsTab /></TabsContent>
        <TabsContent value="followups" className="mt-4"><FollowupsTab /></TabsContent>
        <TabsContent value="funnel" className="mt-4"><FunnelTab /></TabsContent>
      </Tabs>
    </div>
  );
}
