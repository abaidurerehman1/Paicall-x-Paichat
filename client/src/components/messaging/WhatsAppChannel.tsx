/**
 * CHT-01: WhatsApp channel settings — connect with Facebook (Embedded Signup), the AI that
 * answers customers, new templates for Meta's review, and monthly message costs.
 */
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Bot, Loader2, MessageCircle, Plus, Trash2, Wallet } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { DataCard } from "@/components/layout/DataCard";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { refreshAiTeams } from "./AiTeamCard";
import { useToast } from "@/hooks/use-toast";
import { useConfirm } from "@/components/ui/confirm";

const SETTINGS_KEY = "/api/messaging/meta-whatsapp/settings";
const errorMessage = (e: unknown) => (e instanceof Error ? e.message.replace(/^\d+:\s*/, "") : "Something went wrong");
const refreshWhatsApp = () => queryClient.invalidateQueries({
  predicate: (q) => { const k = String(q.queryKey[0]); return k.startsWith("/api/messaging") || k.startsWith("/api/whatsapp"); },
});

declare global {
  interface Window { FB?: any; fbAsyncInit?: () => void }
}

function loadFacebookSdk(appId: string, version: string): Promise<any> {
  if (window.FB) return Promise.resolve(window.FB);
  return new Promise((resolve, reject) => {
    window.fbAsyncInit = () => {
      window.FB.init({ appId, autoLogAppEvents: true, xfbml: false, version });
      resolve(window.FB);
    };
    const s = document.createElement("script");
    s.src = "https://connect.facebook.net/en_US/sdk.js";
    s.async = true;
    s.crossOrigin = "anonymous";
    s.onerror = () => reject(new Error("Could not load Facebook"));
    document.body.appendChild(s);
  });
}

/** "Continue with Facebook": Meta's Embedded Signup popup; the server finishes the connection. */
export function WhatsAppSignup() {
  const { toast } = useToast();
  const { data: cfg } = useQuery<{ data: { appId: string; configId: string; graphVersion: string } | null }>({ queryKey: ["/api/whatsapp/embedded-config"] });
  const { data: settings } = useQuery<{ data: any }>({ queryKey: [SETTINGS_KEY] });
  const [busy, setBusy] = useState(false);
  const s = settings?.data;

  const finish = useMutation({
    mutationFn: async (body: { code: string; phoneNumberId: string; wabaId: string }) => (await apiRequest("POST", "/api/whatsapp/embedded-signup", body)).json(),
    onSuccess: (r) => { refreshWhatsApp(); toast({ title: "WhatsApp connected", description: `${r.data.settings.verifiedName ?? ""} ${r.data.settings.displayPhoneNumber ?? ""}`.trim() }); },
    onError: (e) => toast({ title: "Could not connect", description: errorMessage(e), variant: "destructive" }),
    onSettled: () => setBusy(false),
  });

  const start = async () => {
    if (!cfg?.data) return;
    setBusy(true);
    let session: { phoneNumberId?: string; wabaId?: string } = {};
    const onMessage = (event: MessageEvent) => {
      if (!/facebook\.com$/.test(new URL(event.origin).hostname)) return;
      try {
        const data = typeof event.data === "string" ? JSON.parse(event.data) : event.data;
        if (data?.type === "WA_EMBEDDED_SIGNUP" && data.event === "FINISH") session = { phoneNumberId: data.data?.phone_number_id, wabaId: data.data?.waba_id };
      } catch { /* other messages */ }
    };
    window.addEventListener("message", onMessage);
    try {
      const FB = await loadFacebookSdk(cfg.data.appId, cfg.data.graphVersion);
      FB.login((response: any) => {
        window.removeEventListener("message", onMessage);
        const code = response?.authResponse?.code;
        if (!code || !session.phoneNumberId || !session.wabaId) {
          setBusy(false);
          toast({ title: "Signup not finished", description: "Choose a WhatsApp number in the Facebook window to connect it.", variant: "destructive" });
          return;
        }
        finish.mutate({ code, phoneNumberId: session.phoneNumberId, wabaId: session.wabaId });
      }, { config_id: cfg.data.configId, response_type: "code", override_default_response_type: true, extras: { setup: {}, sessionInfoVersion: "3" } });
    } catch (e) {
      window.removeEventListener("message", onMessage);
      setBusy(false);
      toast({ title: "Could not open Facebook", description: errorMessage(e), variant: "destructive" });
    }
  };

  if (!cfg?.data) return null;
  return (
    <DataCard icon={MessageCircle} title="Connect WhatsApp" description="Use your own WhatsApp Business number: log in with Facebook, pick or create the business and number, done.">
      <div className="flex flex-wrap items-center gap-3" data-testid="wa-signup">
        {s?.isActive && s?.connectionType === "embedded" ? (
          <>
            <Badge>Connected</Badge>
            <span className="text-sm">{s.verifiedName} · {s.displayPhoneNumber}</span>
            {s.qualityRating && <Badge variant={/GREEN|UNFLAGGED|UPGRADE/.test(s.qualityRating) ? "secondary" : "destructive"}>quality: {String(s.qualityRating).toLowerCase()}</Badge>}
            <Button variant="outline" size="sm" onClick={start} disabled={busy}>Connect a different number</Button>
          </>
        ) : (
          <Button onClick={start} disabled={busy} data-testid="button-wa-embedded-signup">
            {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Continue with Facebook
          </Button>
        )}
      </div>
    </DataCard>
  );
}

/** The AI that answers WhatsApp customers (a chatbot and its knowledge base). */
export function WhatsAppAi() {
  const { toast } = useToast();
  const { data } = useQuery<{ data: { enabled: boolean; chatbotId: string | null; connected: boolean } }>({ queryKey: ["/api/whatsapp/ai"] });
  const { data: botsRaw } = useQuery<any>({ queryKey: ["/api/chat-platform/chatbots"] });
  const bots: Array<{ id: string; name: string }> = (Array.isArray(botsRaw) ? botsRaw : botsRaw?.data ?? []).map((b: any) => ({ id: String(b.id), name: String(b.name) }));
  const [enabled, setEnabled] = useState(false);
  const [chatbotId, setChatbotId] = useState("");
  useEffect(() => { if (data?.data) { setEnabled(data.data.enabled); setChatbotId(data.data.chatbotId ?? ""); } }, [data?.data?.enabled, data?.data?.chatbotId]);
  const save = useMutation({
    mutationFn: async () => (await apiRequest("PUT", "/api/whatsapp/ai", { enabled, chatbotId: chatbotId || null })).json(),
    onSuccess: () => { refreshWhatsApp(); refreshAiTeams(); toast({ title: enabled ? "The AI now answers WhatsApp" : "WhatsApp AI switched off" }); },
    onError: (e) => toast({ title: "Not saved", description: errorMessage(e), variant: "destructive" }),
  });
  if (!data?.data?.connected) return null;
  return (
    <DataCard icon={Bot} title="AI replies on WhatsApp" description="Customers get an answer within seconds from your chatbot's knowledge base. Voice notes are transcribed. Asking for a person, STOP and the inbox handover rules all apply.">
      <div className="grid gap-3 sm:grid-cols-[auto_1fr_auto] sm:items-center" data-testid="wa-ai">
        <label className="flex items-center gap-2 text-sm"><Switch checked={enabled} onCheckedChange={setEnabled} data-testid="switch-wa-ai" />AI answers</label>
        <Select value={chatbotId || undefined} onValueChange={setChatbotId}>
          <SelectTrigger data-testid="select-wa-ai-bot"><SelectValue placeholder={bots.length ? "Choose the chatbot (knowledge base)" : "Create a chatbot first"} /></SelectTrigger>
          <SelectContent>{bots.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}</SelectContent>
        </Select>
        <Button onClick={() => save.mutate()} disabled={save.isPending || (enabled && !chatbotId)} data-testid="button-wa-ai-save">Save</Button>
      </div>
    </DataCard>
  );
}

/** Submit a new template to Meta; it appears as "pending" until reviewed (usually minutes). */
export function TemplateCreateDialog({ onClose }: { onClose: () => void }) {
  const { toast } = useToast();
  const [f, setF] = useState({ name: "", category: "UTILITY", language: "en_US", header: "", body: "", footer: "", buttons: "" });
  const vars = [...new Set([...f.body.matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1])))].sort((a, b) => a - b);
  const [examples, setExamples] = useState<Record<number, string>>({});
  const create = useMutation({
    mutationFn: async () => (await apiRequest("POST", "/api/whatsapp/templates", {
      ...f, examples: vars.map((v) => examples[v] ?? ""), buttons: f.buttons.split(",").map((b) => b.trim()).filter(Boolean),
    })).json(),
    onSuccess: () => { refreshWhatsApp(); toast({ title: "Template submitted", description: "Meta usually reviews it within minutes." }); onClose(); },
    onError: (e) => toast({ title: "Not submitted", description: errorMessage(e), variant: "destructive" }),
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[85vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>New WhatsApp template</DialogTitle>
          <DialogDescription>Needed to message people who have not written in the last 24 hours. Use {"{{1}}"}, {"{{2}}"}… for values filled in when sending.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1.5"><Label>Name</Label><Input value={f.name} onChange={set("name")} placeholder="booking_reminder" data-testid="input-tpl-name" /></div>
            <div className="space-y-1.5"><Label>Language</Label><Input value={f.language} onChange={set("language")} placeholder="en_US" /></div>
          </div>
          <div className="space-y-1.5">
            <Label>Category</Label>
            <Select value={f.category} onValueChange={(category) => setF({ ...f, category })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="UTILITY">Utility (bookings, updates)</SelectItem>
                <SelectItem value="MARKETING">Marketing (offers, news)</SelectItem>
                <SelectItem value="AUTHENTICATION">Authentication (codes)</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5"><Label>Header (optional)</Label><Input value={f.header} onChange={set("header")} maxLength={60} /></div>
          <div className="space-y-1.5"><Label>Message</Label><Textarea rows={4} value={f.body} onChange={set("body")} placeholder="Hi {{1}}, your stay on {{2}} is confirmed." data-testid="input-tpl-body" /></div>
          {vars.map((v) => (
            <div key={v} className="space-y-1.5"><Label>Example for {`{{${v}}}`}</Label><Input value={examples[v] ?? ""} onChange={(e) => setExamples({ ...examples, [v]: e.target.value })} data-testid={`input-tpl-example-${v}`} /></div>
          ))}
          <div className="space-y-1.5"><Label>Footer (optional)</Label><Input value={f.footer} onChange={set("footer")} maxLength={60} /></div>
          <div className="space-y-1.5"><Label>Quick-reply buttons (optional, comma separated, up to 3)</Label><Input value={f.buttons} onChange={set("buttons")} placeholder="Confirm, Change date" /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={() => create.mutate()} disabled={create.isPending || !f.name || !f.body} data-testid="button-tpl-submit">Submit for review</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function DeleteTemplateButton({ name }: { name: string }) {
  const confirm = useConfirm();
  const { toast } = useToast();
  const del = useMutation({
    mutationFn: async () => (await apiRequest("DELETE", `/api/whatsapp/templates/${encodeURIComponent(name)}`)).json(),
    onSuccess: () => { refreshWhatsApp(); toast({ title: `Template ${name} deleted` }); },
    onError: (e) => toast({ title: "Not deleted", description: errorMessage(e), variant: "destructive" }),
  });
  return (
    <Button variant="ghost" size="icon" className="h-7 w-7" aria-label={`Delete ${name}`} disabled={del.isPending}
      onClick={async () => { if (await confirm({ title: `Delete the template "${name}"?`, description: "It is deleted in all languages.", confirmLabel: "Delete", destructive: true })) del.mutate(); }}>
      <Trash2 className="h-3.5 w-3.5" />
    </Button>
  );
}

export function NewTemplateButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)} data-testid="button-wa-new-template"><Plus className="mr-1 h-4 w-4" />New template</Button>
      {open && <TemplateCreateDialog onClose={() => setOpen(false)} />}
    </>
  );
}

/** Messages sent this month and what they cost (Meta pricing categories). */
export function WhatsAppUsage() {
  const { data: settings } = useQuery<{ data: any }>({ queryKey: [SETTINGS_KEY] });
  const { data } = useQuery<{ data: { month: string; currency: string; byCategory: Array<{ category: string; messages: number; billable: number; cost: number }>; total: { messages: number; cost: number } } }>({
    queryKey: ["/api/whatsapp/usage"], enabled: Boolean(settings?.data?.isActive),
  });
  if (!settings?.data?.isActive || !data?.data) return null;
  const u = data.data;
  return (
    <DataCard icon={Wallet} title="WhatsApp usage" description={`${u.month}: what Meta charges per delivered message, by category (service replies within 24 hours are free).`}>
      {u.byCategory.length === 0 ? <p className="text-sm text-muted-foreground">No paid messages this month.</p> : (
        <table className="w-full text-sm" data-testid="wa-usage">
          <thead><tr className="text-left text-xs text-muted-foreground"><th className="py-1">Category</th><th>Messages</th><th>Billable</th><th className="text-right">Cost</th></tr></thead>
          <tbody>
            {u.byCategory.map((r) => <tr key={r.category} className="border-t border-border"><td className="py-1 capitalize">{r.category}</td><td>{r.messages}</td><td>{r.billable}</td><td className="text-right">${r.cost.toFixed(4)}</td></tr>)}
            <tr className="border-t border-border font-medium"><td className="py-1">Total</td><td>{u.total.messages}</td><td /><td className="text-right">${u.total.cost.toFixed(4)}</td></tr>
          </tbody>
        </table>
      )}
    </DataCard>
  );
}
