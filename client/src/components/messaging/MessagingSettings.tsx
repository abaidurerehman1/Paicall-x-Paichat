/**
 * Settings → Messaging (Messaging plugin): connect WhatsApp through Meta's Cloud API, see
 * approved templates, and manage the email templates agents can send during calls.
 */
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CheckCircle2, Copy, Loader2, Mail, MessageCircle, Pencil, Plus, RefreshCw, Send, Trash2, XCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { DataCard } from "@/components/layout/DataCard";
import { DeleteTemplateButton, NewTemplateButton, WhatsAppAi, WhatsAppSignup, WhatsAppUsage } from "./WhatsAppChannel";
import { SmsChannel } from "./SmsChannel";
import { SocialChannel } from "./SocialChannel";
import { MailboxesCard } from "./MailboxesCard";
import { AiTeamCard } from "./AiTeamCard";
import { EmptyState } from "@/components/layout/EmptyState";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";

type MetaSettings = {
  isActive: boolean;
  connectionType?: "manual" | "embedded";
  phoneNumberId: string | null;
  businessAccountId: string | null;
  hasAccessToken: boolean;
  hasAppSecret: boolean;
  displayPhoneNumber: string | null;
  verifiedName: string | null;
  webhookUrl: string;
  verifyToken: string;
  lastVerifiedAt: string | null;
  lastError: string | null;
};
type Template = { id?: string; name: string; language: string; status: string; category?: string; components: any[] };
type EmailTemplate = { id: string; name: string; subject: string; htmlBody: string; textBody?: string | null; variables: string[] };
type EmailLog = { id: string; templateName: string | null; recipient: string; status: string; error: string | null; createdAt: string };

const SETTINGS_KEY = "/api/messaging/meta-whatsapp/settings";
const TEMPLATES_KEY = "/api/messaging/meta-whatsapp/templates";
const EMAIL_KEY = "/api/messaging/email-templates";
const EMAIL_LOGS_KEY = "/api/messaging/email-logs";

const AUTO_VARIABLES = ["agent_name", "contact_name", "appointment_date", "appointment_time", "service_name", "duration", "appointment_notes"];

function errorMessage(e: unknown) {
  return e instanceof Error ? e.message : "Something went wrong";
}

function bodyText(t: Template) {
  return t.components?.find((c: any) => String(c.type).toUpperCase() === "BODY")?.text ?? "";
}

function CopyField({ label, value, testId }: { label: string; value: string; testId: string }) {
  const { toast } = useToast();
  return (
    <div className="space-y-1">
      <Label className="text-xs text-muted-foreground">{label}</Label>
      <div className="flex gap-2">
        <Input readOnly value={value} className="font-mono text-xs" data-testid={testId} />
        <Button
          type="button"
          variant="outline"
          size="icon"
          onClick={() => navigator.clipboard?.writeText(value).then(() => toast({ title: `${label} copied` }), () => {})}
          aria-label={`Copy ${label}`}
        >
          <Copy className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}

// ── WhatsApp connection ──────────────────────────────────────────────────────

function WhatsAppConnection() {
  const { toast } = useToast();
  const { data, isLoading } = useQuery<{ success: boolean; data: MetaSettings | null }>({ queryKey: [SETTINGS_KEY] });
  const settings = data?.data ?? null;
  const [phoneNumberId, setPhoneNumberId] = useState("");
  const [businessAccountId, setBusinessAccountId] = useState("");
  const [accessToken, setAccessToken] = useState("");
  const [appSecret, setAppSecret] = useState("");
  const [isActive, setIsActive] = useState(true);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);

  useEffect(() => {
    if (!settings) return;
    setPhoneNumberId(settings.phoneNumberId ?? "");
    setBusinessAccountId(settings.businessAccountId ?? "");
    setIsActive(settings.isActive);
  }, [settings?.phoneNumberId, settings?.businessAccountId, settings?.isActive]);

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: [SETTINGS_KEY] });
    queryClient.invalidateQueries({ queryKey: [TEMPLATES_KEY] });
    queryClient.invalidateQueries({ queryKey: ["/api/messaging/status"] });
  };

  const save = useMutation({
    mutationFn: async () => {
      const body: Record<string, unknown> = { phoneNumberId, businessAccountId, isActive };
      if (accessToken) body.accessToken = accessToken;
      if (appSecret) body.appSecret = appSecret;
      return (await apiRequest("PUT", SETTINGS_KEY, body)).json();
    },
    onSuccess: (res: { data: MetaSettings }) => {
      setAccessToken("");
      setAppSecret("");
      refresh();
      toast({ title: res.data.isActive ? "WhatsApp connected" : "Saved (switched off)", description: res.data.verifiedName ? `${res.data.verifiedName} · ${res.data.displayPhoneNumber}` : undefined });
    },
    onError: (e) => toast({ title: "Could not connect", description: errorMessage(e), variant: "destructive" }),
  });

  const test = useMutation({
    mutationFn: async () => (await apiRequest("POST", "/api/messaging/meta-whatsapp/test")).json(),
    onSuccess: (res: any) => {
      refresh();
      toast({ title: "Connection works", description: `${res.data.verifiedName ?? ""} ${res.data.displayPhoneNumber ?? ""}`.trim() });
    },
    onError: (e) => {
      refresh();
      toast({ title: "Connection failed", description: errorMessage(e), variant: "destructive" });
    },
  });

  const disconnect = useMutation({
    mutationFn: async () => apiRequest("DELETE", SETTINGS_KEY),
    onSuccess: () => {
      setConfirmDisconnect(false);
      setPhoneNumberId("");
      setBusinessAccountId("");
      refresh();
      toast({ title: "WhatsApp disconnected" });
    },
    onError: (e) => toast({ title: "Could not disconnect", description: errorMessage(e), variant: "destructive" }),
  });

  const isHttps = settings?.webhookUrl?.startsWith("https://");

  return (
    <DataCard
      icon={MessageCircle}
      title="WhatsApp (Meta Cloud API)"
      description="Lets agents send WhatsApp templates during calls and shows replies in Conversations."
      actions={
        settings?.isActive ? (
          <Badge className="gap-1" data-testid="badge-whatsapp-status"><CheckCircle2 className="h-3.5 w-3.5" /> Connected</Badge>
        ) : (
          <Badge variant="secondary" className="gap-1" data-testid="badge-whatsapp-status"><XCircle className="h-3.5 w-3.5" /> Not connected</Badge>
        )
      }
    >
      {isLoading ? (
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      ) : (
        <div className="space-y-5">
          {settings?.isActive && settings.verifiedName && (
            <p className="text-sm">
              Sending as <span className="font-medium">{settings.verifiedName}</span> ({settings.displayPhoneNumber})
            </p>
          )}
          {settings?.lastError && <p className="text-sm text-destructive">Last error: {settings.lastError}</p>}

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="wa-phone-id">Phone number ID</Label>
              <Input id="wa-phone-id" inputMode="numeric" value={phoneNumberId} onChange={(e) => setPhoneNumberId(e.target.value.trim())} placeholder="e.g. 123456789012345" data-testid="input-wa-phone-number-id" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="wa-waba-id">WhatsApp Business account ID</Label>
              <Input id="wa-waba-id" inputMode="numeric" value={businessAccountId} onChange={(e) => setBusinessAccountId(e.target.value.trim())} placeholder="Needed to list templates" data-testid="input-wa-business-account-id" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="wa-token">Access token</Label>
              <Input id="wa-token" type="password" autoComplete="off" value={accessToken} onChange={(e) => setAccessToken(e.target.value)} placeholder={settings?.hasAccessToken ? "Saved — leave empty to keep" : "Paste the access token"} data-testid="input-wa-access-token" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="wa-secret">App secret <span className="text-muted-foreground">(recommended)</span></Label>
              <Input id="wa-secret" type="password" autoComplete="off" value={appSecret} onChange={(e) => setAppSecret(e.target.value)} placeholder={settings?.hasAppSecret ? "Saved — leave empty to keep" : "Checks that webhooks really come from Meta"} data-testid="input-wa-app-secret" />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="flex items-center gap-2 text-sm">
              <Switch checked={isActive} onCheckedChange={setIsActive} data-testid="switch-wa-active" />
              Active
            </label>
            <div className="flex flex-wrap gap-2">
              {settings && (
                <>
                  <Button variant="ghost" onClick={() => setConfirmDisconnect(true)} className="text-destructive">Disconnect</Button>
                  <Button variant="outline" onClick={() => test.mutate()} disabled={test.isPending || !settings.hasAccessToken} data-testid="button-wa-test">
                    {test.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                    Test connection
                  </Button>
                </>
              )}
              <Button onClick={() => save.mutate()} disabled={save.isPending || !phoneNumberId} data-testid="button-wa-save">
                {save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {settings ? "Save" : "Save & connect"}
              </Button>
            </div>
          </div>

          {settings && settings.connectionType !== "embedded" && (
            <div className="space-y-3 rounded-lg border border-border bg-muted/30 p-4">
              <p className="text-sm font-medium">Receive replies (Meta → WhatsApp → Configuration → Webhook)</p>
              <CopyField label="Callback URL" value={settings.webhookUrl} testId="text-wa-webhook-url" />
              <CopyField label="Verify token" value={settings.verifyToken} testId="text-wa-verify-token" />
              <p className="text-xs text-muted-foreground">Paste both into Meta, click Verify and save, then subscribe to the <code>messages</code> field.</p>
              {!isHttps && (
                <p className="text-xs text-amber-600 dark:text-amber-400">
                  Meta only accepts https:// callback URLs. Sending works now; receiving replies needs this server on a domain with HTTPS.
                </p>
              )}
            </div>
          )}

          {!settings && (
            <p className="text-xs text-muted-foreground">
              Find these in developers.facebook.com → your app → WhatsApp → API Setup. Meta's free test number is fine for trying it out.
            </p>
          )}
        </div>
      )}

      <Dialog open={confirmDisconnect} onOpenChange={setConfirmDisconnect}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Disconnect WhatsApp?</DialogTitle>
            <DialogDescription>Agents stop sending WhatsApp messages and replies stop arriving. Past conversations are kept.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmDisconnect(false)}>Cancel</Button>
            <Button variant="destructive" onClick={() => disconnect.mutate()} disabled={disconnect.isPending}>Disconnect</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </DataCard>
  );
}

// ── WhatsApp templates ───────────────────────────────────────────────────────

function WhatsAppTemplates() {
  const { toast } = useToast();
  const { data: settingsRes } = useQuery<{ data: MetaSettings | null }>({ queryKey: [SETTINGS_KEY] });
  const connected = Boolean(settingsRes?.data?.isActive);
  const { data, isLoading, error, refetch, isFetching } = useQuery<{ data: Template[] }>({
    queryKey: [`${TEMPLATES_KEY}?all=1`],
    enabled: connected,
  });
  const templates = data?.data ?? [];
  const approved = templates.filter((t) => t.status === "APPROVED");
  const [to, setTo] = useState("");
  const [templateName, setTemplateName] = useState("");

  const sendTest = useMutation({
    mutationFn: async () => {
      const t = approved.find((x) => x.name === templateName);
      return (await apiRequest("POST", "/api/messaging/meta-whatsapp/send-test", { to, templateName, language: t?.language })).json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/messaging/conversations"] });
      toast({ title: "Test message sent", description: "It also appears in Conversations." });
    },
    onError: (e) => toast({ title: "Could not send", description: errorMessage(e), variant: "destructive" }),
  });

  if (!connected) return null;

  return (
    <DataCard
      icon={MessageCircle}
      title="WhatsApp templates"
      description="Create a template here (Meta reviews it, usually within minutes) or in Meta's WhatsApp Manager. Only approved ones can be sent."
      actions={
        <div className="flex gap-2">
        <NewTemplateButton />
        <Button
          variant="outline"
          size="sm"
          onClick={async () => {
            await queryClient.fetchQuery({ queryKey: [`${TEMPLATES_KEY}?refresh=1&all=1`], staleTime: 0 }).catch(() => {});
            refetch();
          }}
          disabled={isFetching}
          data-testid="button-wa-refresh-templates"
        >
          <RefreshCw className={`mr-2 h-4 w-4 ${isFetching ? "animate-spin" : ""}`} />
          Refresh
        </Button>
        </div>
      }
    >
      {isLoading ? (
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      ) : error ? (
        <p className="text-sm text-destructive">{errorMessage(error)}</p>
      ) : templates.length === 0 ? (
        <EmptyState icon={MessageCircle} title="No templates yet" description="Create one in Meta's WhatsApp Manager. Meta's test account includes a ready-made hello_world template." />
      ) : (
        <div className="space-y-5">
          <ul className="divide-y divide-border">
            {templates.map((t) => (
              <li key={`${t.name}-${t.language}`} className="py-2" data-testid={`row-wa-template-${t.name}`}>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{t.name}</span>
                  <Badge variant="outline">{t.language}</Badge>
                  <Badge variant={t.status === "APPROVED" ? "default" : "secondary"}>{t.status.toLowerCase()}</Badge>
                  {t.category && <span className="text-xs text-muted-foreground">{t.category.toLowerCase()}</span>}
                  <span className="ml-auto"><DeleteTemplateButton name={t.name} /></span>
                </div>
                {bodyText(t) && <p className="mt-1 whitespace-pre-wrap text-xs text-muted-foreground">{bodyText(t)}</p>}
              </li>
            ))}
          </ul>

          <div className="space-y-3 rounded-lg border border-border p-4">
            <p className="text-sm font-medium">Send a test</p>
            <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto]">
              <Input value={to} onChange={(e) => setTo(e.target.value)} placeholder="+92 300 1234567" data-testid="input-wa-test-phone" />
              <Select value={templateName} onValueChange={setTemplateName}>
                <SelectTrigger data-testid="select-wa-test-template"><SelectValue placeholder="Approved template" /></SelectTrigger>
                <SelectContent>
                  {approved.map((t) => (
                    <SelectItem key={`${t.name}-${t.language}`} value={t.name}>{t.name} ({t.language})</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button onClick={() => sendTest.mutate()} disabled={!to || !templateName || sendTest.isPending} data-testid="button-wa-send-test">
                {sendTest.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}
                Send
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">With Meta's test number, the phone must first be added as a recipient in API Setup. Templates with variables need values, so test with one without variables.</p>
          </div>
        </div>
      )}
    </DataCard>
  );
}

// ── Email templates ──────────────────────────────────────────────────────────

function EmailTemplates() {
  const { toast } = useToast();
  const { data, isLoading } = useQuery<{ data: EmailTemplate[]; emailAvailable: boolean }>({ queryKey: [EMAIL_KEY] });
  const { data: logs } = useQuery<{ data: EmailLog[] }>({ queryKey: [EMAIL_LOGS_KEY] });
  const [editing, setEditing] = useState<EmailTemplate | "new" | null>(null);
  const [testing, setTesting] = useState<EmailTemplate | null>(null);
  const [deleting, setDeleting] = useState<EmailTemplate | null>(null);
  const templates = data?.data ?? [];

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: [EMAIL_KEY] });
    queryClient.invalidateQueries({ queryKey: [EMAIL_LOGS_KEY] });
  };

  const remove = useMutation({
    mutationFn: async (id: string) => apiRequest("DELETE", `${EMAIL_KEY}/${id}`),
    onSuccess: () => {
      setDeleting(null);
      refresh();
      toast({ title: "Template deleted" });
    },
    onError: (e) => toast({ title: "Could not delete", description: errorMessage(e), variant: "destructive" }),
  });

  return (
    <DataCard
      icon={Mail}
      title="Email templates"
      description="Agents can email these to callers during a call, e.g. an appointment confirmation."
      actions={
        <Button size="sm" onClick={() => setEditing("new")} data-testid="button-new-email-template">
          <Plus className="mr-2 h-4 w-4" />
          New template
        </Button>
      }
    >
      {data && !data.emailAvailable && (
        <p className="mb-3 text-sm text-amber-600 dark:text-amber-400">Email sending is not set up on this platform yet. The platform admin configures it in Admin → Communications.</p>
      )}
      {isLoading ? (
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      ) : templates.length === 0 ? (
        <EmptyState icon={Mail} title="No email templates" description="Create one, then switch on Email in an agent's Messaging settings." />
      ) : (
        <ul className="divide-y divide-border">
          {templates.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-2" data-testid={`row-email-template-${t.name}`}>
              <div className="min-w-0">
                <div className="font-medium">{t.name}</div>
                <div className="truncate text-xs text-muted-foreground">{t.subject}</div>
                {t.variables.length > 0 && <div className="mt-1 text-xs text-muted-foreground">Variables: {t.variables.map((v) => `{{${v}}}`).join(", ")}</div>}
              </div>
              <div className="flex gap-1">
                <Button variant="ghost" size="sm" onClick={() => setTesting(t)}><Send className="h-4 w-4" /><span className="sr-only">Send test</span></Button>
                <Button variant="ghost" size="sm" onClick={() => setEditing(t)} data-testid={`button-edit-email-template-${t.name}`}><Pencil className="h-4 w-4" /><span className="sr-only">Edit</span></Button>
                <Button variant="ghost" size="sm" onClick={() => setDeleting(t)}><Trash2 className="h-4 w-4 text-destructive" /><span className="sr-only">Delete</span></Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {(logs?.data?.length ?? 0) > 0 && (
        <div className="mt-5">
          <p className="mb-2 text-sm font-medium">Recently sent</p>
          <ul className="space-y-1 text-xs">
            {logs!.data.slice(0, 8).map((l) => (
              <li key={l.id} className="flex flex-wrap justify-between gap-2">
                <span>
                  <Badge variant={l.status === "sent" ? "outline" : "destructive"} className="mr-2">{l.status}</Badge>
                  {l.templateName} → {l.recipient}
                  {l.error && <span className="text-destructive"> · {l.error}</span>}
                </span>
                <span className="text-muted-foreground">{new Date(l.createdAt).toLocaleString()}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {editing && <EmailTemplateDialog key={editing === "new" ? "new" : editing.id} template={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSaved={refresh} />}
      {testing && <EmailTestDialog template={testing} onClose={() => setTesting(null)} onSent={refresh} />}

      <Dialog open={Boolean(deleting)} onOpenChange={(o) => !o && setDeleting(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete "{deleting?.name}"?</DialogTitle>
            <DialogDescription>Agents set to use this template will no longer be able to send it.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleting(null)}>Cancel</Button>
            <Button variant="destructive" onClick={() => deleting && remove.mutate(deleting.id)} disabled={remove.isPending}>Delete</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </DataCard>
  );
}

function EmailTemplateDialog({ template, onClose, onSaved }: { template: EmailTemplate | null; onClose: () => void; onSaved: () => void }) {
  const { toast } = useToast();
  const [name, setName] = useState(template?.name ?? "");
  const [subject, setSubject] = useState(template?.subject ?? "");
  const [htmlBody, setHtmlBody] = useState(
    template?.htmlBody ??
      "<p>Hi {{contact_name}},</p>\n<p>Your appointment for {{service_name}} is booked for {{appointment_date}} at {{appointment_time}}.</p>\n<p>— {{agent_name}}</p>",
  );
  const [textBody, setTextBody] = useState(template?.textBody ?? "");

  const save = useMutation({
    mutationFn: async () => {
      const body = { name, subject, htmlBody, textBody };
      const res = template ? await apiRequest("PATCH", `${EMAIL_KEY}/${template.id}`, body) : await apiRequest("POST", EMAIL_KEY, body);
      return res.json();
    },
    onSuccess: () => {
      onSaved();
      onClose();
      toast({ title: template ? "Template saved" : "Template created" });
    },
    onError: (e) => toast({ title: "Could not save", description: errorMessage(e), variant: "destructive" }),
  });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{template ? `Edit ${template.name}` : "New email template"}</DialogTitle>
          <DialogDescription>
            Use {"{{variable}}"} placeholders. Filled in automatically during calls: {AUTO_VARIABLES.map((v) => `{{${v}}}`).join(", ")}.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="et-name">Name</Label>
              <Input id="et-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="appointment_confirmation" data-testid="input-email-template-name" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="et-subject">Subject</Label>
              <Input id="et-subject" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Your appointment on {{appointment_date}}" data-testid="input-email-template-subject" />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="et-html">Body (HTML)</Label>
            <Textarea id="et-html" rows={9} className="font-mono text-xs" value={htmlBody} onChange={(e) => setHtmlBody(e.target.value)} data-testid="input-email-template-html" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="et-text">Plain-text version <span className="text-muted-foreground">(optional)</span></Label>
            <Textarea id="et-text" rows={3} value={textBody} onChange={(e) => setTextBody(e.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={() => save.mutate()} disabled={save.isPending || !name.trim() || !subject.trim() || !htmlBody.trim()} data-testid="button-save-email-template">
            {save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function EmailTestDialog({ template, onClose, onSent }: { template: EmailTemplate; onClose: () => void; onSent: () => void }) {
  const { toast } = useToast();
  const [to, setTo] = useState("");
  const [vars, setVars] = useState<Record<string, string>>({});
  const send = useMutation({
    mutationFn: async () => (await apiRequest("POST", `${EMAIL_KEY}/${template.id}/test`, { to, variables: vars })).json(),
    onSuccess: () => {
      onSent();
      onClose();
      toast({ title: "Test email sent", description: to });
    },
    onError: (e) => {
      onSent();
      toast({ title: "Could not send", description: errorMessage(e), variant: "destructive" });
    },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Send a test of "{template.name}"</DialogTitle>
          <DialogDescription>Fill in sample values to see how it looks.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="et-to">Send to</Label>
            <Input id="et-to" type="email" value={to} onChange={(e) => setTo(e.target.value)} placeholder="you@example.com" />
          </div>
          {template.variables.map((v) => (
            <div key={v} className="space-y-1.5">
              <Label className="text-xs">{`{{${v}}}`}</Label>
              <Input value={vars[v] ?? ""} onChange={(e) => setVars({ ...vars, [v]: e.target.value })} />
            </div>
          ))}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={() => send.mutate()} disabled={!to || send.isPending}>
            {send.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Send test
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function MessagingSettings() {
  return (
    <div className="space-y-6" data-testid="messaging-settings">
      <WhatsAppSignup />
      <WhatsAppConnection />
      <WhatsAppAi />
      <WhatsAppTemplates />
      <WhatsAppUsage />
      <SmsChannel />
      <SocialChannel />
      <MailboxesCard />
      <AiTeamCard />
      <EmailTemplates />
    </div>
  );
}
